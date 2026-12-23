import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const runtimeAccessSecret = crypto.randomBytes(32).toString('hex');
const runtimeRefreshSecret = crypto.randomBytes(32).toString('hex');

const nodeEnv = process.env.NODE_ENV || 'development';
const rawPort = process.env.APP_PORT || process.env.PORT;
const resolvedPort =
  nodeEnv !== 'production' && (!rawPort || rawPort === '8080') ? 3000 : Number(rawPort || 3000);

export const env = {
  nodeEnv,
  port: resolvedPort,
  sqliteDbPath: process.env.SQLITE_DB_PATH || './data/ophtha_erp.db',
  jwtAccessSecret:
    process.env.JWT_ACCESS_SECRET && process.env.JWT_ACCESS_SECRET.trim().length >= 16
      ? process.env.JWT_ACCESS_SECRET.trim()
      : runtimeAccessSecret,
  jwtRefreshSecret:
    process.env.JWT_REFRESH_SECRET && process.env.JWT_REFRESH_SECRET.trim().length >= 16
      ? process.env.JWT_REFRESH_SECRET.trim()
      : runtimeRefreshSecret,
  adminBootstrapPasscode: (process.env.ADMIN_BOOTSTRAP_PASSCODE || '').trim(),
  appUrl: (process.env.APP_URL || '').trim(),
  mysql: {
    host: (process.env.MYSQL_HOST || '').trim(),
    port: Number((process.env.MYSQL_PORT || '3306').trim()) || 3306,
    database: (process.env.MYSQL_DATABASE_NAME || process.env.MYSQL_NAME || '').trim(),
    user: (process.env.MYSQL_USER || '').trim(),
    password: process.env.MYSQL_PASSWORD || '',
    poolSize: Math.max(1, Math.min(50, Number((process.env.MYSQL_POOL_SIZE || '10').trim()) || 10)),
    ssl: (process.env.MYSQL_SSL || '').trim().toLowerCase() === 'true',
    sslCa: (process.env.MYSQL_SSL_CA || '').trim(),
    sslRejectUnauthorized:
      (process.env.MYSQL_SSL_REJECT_UNAUTHORIZED || 'true').trim().toLowerCase() !== 'false',
  },
};
