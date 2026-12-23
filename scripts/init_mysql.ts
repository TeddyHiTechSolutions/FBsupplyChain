import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

import { env } from '../server/src/config/env.ts';
import { buildMysqlSslConfig } from '../server/src/database/mysql.ts';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const host = env.mysql.host;
const port = env.mysql.port;
const database = env.mysql.database;
const user = env.mysql.user;
const password = env.mysql.password;
const tls = buildMysqlSslConfig();
const ssl = tls.ssl;

if (!host || !database || !user) {
  console.error('Missing required MySQL settings in .env (MYSQL_HOST, MYSQL_PORT, MYSQL_DATABASE_NAME or MYSQL_NAME, MYSQL_USER, MYSQL_PASSWORD).');
  process.exit(1);
}
if (tls.warning) {
  console.warn(`TLS Warning: ${tls.warning}`);
}

function splitSqlStatements(sql: string): string[] {
  const cleaned = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  const statements: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const prev = i > 0 ? cleaned[i - 1] : '';
    if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') inSingle = !inSingle;
    else if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') inDouble = !inDouble;
    else if (ch === '`' && !inSingle && !inDouble) inBacktick = !inBacktick;

    if (ch === ';' && !inSingle && !inDouble && !inBacktick) {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = '';
    } else {
      current += ch;
    }
  }
  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

async function main() {
  const schemaPath = path.resolve(process.cwd(), 'scripts/mysql_schema.sql');
  const constraintsPath = path.resolve(process.cwd(), 'scripts/mysql_constraints.sql');
  if (!fs.existsSync(schemaPath)) {
    throw new Error(`Schema file not found at ${schemaPath}`);
  }

  const sql = fs.readFileSync(schemaPath, 'utf8');
  const statements = splitSqlStatements(sql);
  const constraintStatements = fs.existsSync(constraintsPath)
    ? splitSqlStatements(fs.readFileSync(constraintsPath, 'utf8'))
    : [];
  console.log(`Connecting to MySQL at ${host}:${port}/${database} as ${user}${tls.sslEnabled ? ' (TLS enabled)' : ''}...`);

  if (!/^[A-Za-z0-9_$-]+$/.test(database)) {
    throw new Error(`Invalid database name "${database}". Only letters, numbers, underscores, hyphens, and $ are allowed.`);
  }

  let conn: mysql.Connection | undefined;
  try {
    try {
      conn = await mysql.createConnection({
        host,
        port,
        database,
        user,
        password,
        multipleStatements: false,
        connectTimeout: 10000,
        ...(ssl ? { ssl } : {}),
      });
    } catch (firstErr: unknown) {
      const fe = firstErr as { errno?: number; code?: string };
      if (fe.errno === 1049 || fe.code === 'ER_BAD_DB_ERROR') {
        conn = await mysql.createConnection({
          host,
          port,
          user,
          password,
          multipleStatements: false,
          connectTimeout: 10000,
          ...(ssl ? { ssl } : {}),
        });
        await conn.query(
          `CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
        );
        await conn.changeUser({ database });
      } else {
        throw firstErr;
      }
    }

    let createdTables = 0;
    let createdIndexes = 0;
    let skippedIndexes = 0;
    let appliedConstraints = 0;
    let skippedConstraints = 0;

    for (const stmt of statements) {
      try {
        await conn.execute(stmt);
        if (/^CREATE\s+TABLE/i.test(stmt)) createdTables += 1;
        else if (/^CREATE\s+(UNIQUE\s+)?INDEX/i.test(stmt)) createdIndexes += 1;
      } catch (err: unknown) {
        const myErr = err as { errno?: number; code?: string; message?: string };
        // Ignore duplicate index errors when re-running against an already-initialized database
        if ((myErr.errno === 1061 || myErr.code === 'ER_DUP_KEYNAME') && /^CREATE\s+(UNIQUE\s+)?INDEX/i.test(stmt)) {
          skippedIndexes += 1;
          continue;
        }
        throw new Error(`Failed SQL statement (${stmt.slice(0, 80)}...): ${myErr.message || String(err)}`);
      }
    }

    for (const stmt of constraintStatements) {
      try {
        await conn.execute(stmt);
        appliedConstraints += 1;
      } catch (err: unknown) {
        const myErr = err as { errno?: number; code?: string; message?: string };
        // Ignore duplicate CHECK constraint errors on re-run (MySQL 3822 / MariaDB 1022 / 1826)
        if (
          myErr.errno === 3822 ||
          myErr.errno === 1022 ||
          myErr.errno === 1826 ||
          myErr.code === 'ER_CHECK_CONSTRAINT_DUP_NAME' ||
          myErr.code === 'ER_FK_DUP_NAME' ||
          myErr.code === 'ER_DUP_KEY'
        ) {
          skippedConstraints += 1;
          continue;
        }
        console.warn(`Skipped constraint statement (${stmt.slice(0, 60)}...): ${myErr.message || String(err)}`);
      }
    }

    const [rows] = await conn.query('SHOW TABLES');
    const totalTables = Array.isArray(rows) ? rows.length : 0;
    console.log(
      `MySQL schema ready. Processed ${createdTables} tables, ${createdIndexes} indexes (${skippedIndexes} existed), ${appliedConstraints} constraint blocks (${skippedConstraints} existed). Total tables in database: ${totalTables}.`,
    );
  } catch (err: unknown) {
    const e = err as { code?: string; message?: string };
    if (e.code === 'ETIMEDOUT' || e.code === 'ECONNREFUSED') {
      console.error(
        `Unable to reach MySQL server at ${host}:${port} (${e.code}). Check outbound port 3306 access and verify your IP is allowlisted in the MySQL host (Remote MySQL / firewall). You can also import scripts/mysql_schema.sql and scripts/mysql_constraints.sql directly in phpMyAdmin or MySQL Workbench.`,
      );
    } else {
      console.error(`MySQL initialization failed: ${e.message || String(err)}`);
    }
    process.exitCode = 1;
  } finally {
    if (conn) await conn.end().catch(() => {});
  }
}

void main();
