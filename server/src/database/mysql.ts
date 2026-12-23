import fs from 'node:fs';
import path from 'node:path';
import type { SslOptions } from 'mysql2';
import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import { env } from '../config/env.ts';

let pool: Pool | null = null;

export interface MysqlHealthStatus {
  configured: boolean;
  connected: boolean;
  host?: string;
  port?: number;
  database?: string;
  sslEnabled?: boolean;
  sslCaConfigured?: boolean;
  sslCaFound?: boolean;
  serverVersion?: string;
  tableCount?: number;
  latencyMs?: number;
  errorCode?: string;
  message: string;
}

export function isMysqlConfigured(): boolean {
  return Boolean(env.mysql.host && env.mysql.database && env.mysql.user);
}

export function buildMysqlSslConfig(): {
  ssl?: SslOptions;
  sslEnabled: boolean;
  sslCaConfigured: boolean;
  sslCaFound: boolean;
  warning?: string;
} {
  const requiresCloudTls = env.mysql.host.toLowerCase().endsWith('.tidbcloud.com');
  if (!env.mysql.ssl && !requiresCloudTls) {
    return { sslEnabled: false, sslCaConfigured: false, sslCaFound: false };
  }
  const caPath = env.mysql.sslCa ? path.resolve(process.cwd(), env.mysql.sslCa) : '';
  const sslCaConfigured = Boolean(caPath);
  const sslCaFound = Boolean(caPath && fs.existsSync(caPath));

  if (sslCaConfigured && !sslCaFound) {
    return {
      ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: env.mysql.sslRejectUnauthorized },
      sslEnabled: true,
      sslCaConfigured: true,
      sslCaFound: false,
      warning: `Configured CA certificate file not found at ${env.mysql.sslCa}. Using system trusted CA bundle.`,
    };
  }

  return {
    ssl: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: env.mysql.sslRejectUnauthorized,
      ...(sslCaFound ? { ca: fs.readFileSync(caPath, 'utf8') } : {}),
    },
    sslEnabled: true,
    sslCaConfigured,
    sslCaFound,
  };
}

/**
 * Shared server-side MySQL/MariaDB connection pool.
 * Credentials come exclusively from .env on the Node.js backend and are never exposed to the browser.
 */
export function getMysqlPool(): Pool {
  if (!isMysqlConfigured()) {
    throw new Error(
      'MySQL environment variables (MYSQL_HOST, MYSQL_DATABASE_NAME/MYSQL_NAME, MYSQL_USER) are not configured in .env',
    );
  }
  if (!pool) {
    const tls = buildMysqlSslConfig();
    pool = mysql.createPool({
      host: env.mysql.host,
      port: env.mysql.port,
      database: env.mysql.database,
      user: env.mysql.user,
      password: env.mysql.password,
      waitForConnections: true,
      connectionLimit: env.mysql.poolSize,
      maxIdle: env.mysql.poolSize,
      idleTimeout: 60000,
      queueLimit: 0,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000,
      connectTimeout: 10000,
      multipleStatements: false,
      decimalNumbers: true,
      timezone: 'Z',
      charset: 'utf8mb4',
      ...(tls.ssl ? { ssl: tls.ssl } : {}),
    });
  }
  return pool;
}

type SqlParams = (string | number | boolean | bigint | null | Date | Buffer)[];

export async function mysqlQueryAll<T = Record<string, unknown>>(
  sql: string,
  params: SqlParams = [],
  conn?: PoolConnection,
): Promise<T[]> {
  const executor = conn ?? getMysqlPool();
  const [rows] = await executor.execute<RowDataPacket[]>(sql, params);
  return rows as unknown as T[];
}

export async function mysqlQueryOne<T = Record<string, unknown>>(
  sql: string,
  params: SqlParams = [],
  conn?: PoolConnection,
): Promise<T | undefined> {
  const rows = await mysqlQueryAll<T>(sql, params, conn);
  return rows[0];
}

export async function mysqlExecute(
  sql: string,
  params: SqlParams = [],
  conn?: PoolConnection,
): Promise<{ affectedRows: number; insertId: number }> {
  const executor = conn ?? getMysqlPool();
  const [result] = await executor.execute<ResultSetHeader>(sql, params);
  return {
    affectedRows: result.affectedRows ?? 0,
    insertId: result.insertId ?? 0,
  };
}

export async function mysqlWithTransaction<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await getMysqlPool().getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      // ignore rollback errors
    }
    throw err;
  } finally {
    conn.release();
  }
}

export async function testMysqlConnection(): Promise<MysqlHealthStatus> {
  if (!isMysqlConfigured()) {
    return {
      configured: false,
      connected: false,
      host: env.mysql.host || undefined,
      port: env.mysql.port,
      database: env.mysql.database || undefined,
      message: 'MySQL variables (MYSQL_HOST, MYSQL_DATABASE_NAME/MYSQL_NAME, MYSQL_USER) are not set in .env.',
    };
  }

  const tls = buildMysqlSslConfig();
  const start = Date.now();
  try {
    const activePool = getMysqlPool();
    const [verRows] = await activePool.query<RowDataPacket[]>('SELECT VERSION() AS version');
    const [tblRows] = await activePool.query<RowDataPacket[]>('SHOW TABLES');
    const version = verRows[0]?.version ? String(verRows[0].version) : undefined;
    const tableCount = Array.isArray(tblRows) ? tblRows.length : 0;
    const latencyMs = Date.now() - start;

    return {
      configured: true,
      connected: true,
      host: env.mysql.host,
      port: env.mysql.port,
      database: env.mysql.database,
      sslEnabled: tls.sslEnabled,
      sslCaConfigured: tls.sslCaConfigured,
      sslCaFound: tls.sslCaFound,
      serverVersion: version,
      tableCount,
      latencyMs,
      message: `Connected to MySQL (${version || 'OK'}) with ${tableCount} table(s) available.${tls.warning ? ` Note: ${tls.warning}` : ''}`,
    };
  } catch (err) {
    const e = err as { code?: string; message?: string };
    const code = e.code || 'CONNECTION_ERROR';
    let message = e.message || 'Unable to reach MySQL server.';
    if (code === 'ETIMEDOUT') {
      message = `Connection to ${env.mysql.host}:${env.mysql.port} timed out (ETIMEDOUT). If running in a hosted sandbox that blocks outbound TCP port 3306, this will connect normally from your local machine or hosting server.`;
    } else if (code === 'ECONNREFUSED') {
      message = `Connection to ${env.mysql.host}:${env.mysql.port} was refused (ECONNREFUSED). Confirm the MySQL service is running on that host and port.`;
    } else if (code === 'ER_ACCESS_DENIED_ERROR') {
      message = `Authentication failed for ${env.mysql.host}:${env.mysql.port}/${env.mysql.database}. Check MYSQL_USER and MYSQL_PASSWORD in .env.`;
    }
    if (tls.warning) {
      message = `${message} (${tls.warning})`;
    }
    return {
      configured: true,
      connected: false,
      host: env.mysql.host,
      port: env.mysql.port,
      database: env.mysql.database,
      sslEnabled: tls.sslEnabled,
      sslCaConfigured: tls.sslCaConfigured,
      sslCaFound: tls.sslCaFound,
      latencyMs: Date.now() - start,
      errorCode: code,
      message,
    };
  }
}

export async function closeMysqlPool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
