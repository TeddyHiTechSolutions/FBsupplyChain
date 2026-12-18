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
};
