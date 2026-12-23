import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { closeMysqlPool, testMysqlConnection } from '../server/src/database/mysql.ts';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function getExpectedTablesFromSchema(): string[] {
  const schemaPath = path.resolve(process.cwd(), 'scripts/mysql_schema.sql');
  if (!fs.existsSync(schemaPath)) return [];
  const sql = fs.readFileSync(schemaPath, 'utf8');
  return Array.from(sql.matchAll(/CREATE TABLE IF NOT EXISTS `([^`]+)`/gi)).map((m) => m[1]);
}

async function main() {
  const status = await testMysqlConnection();
  console.log('MySQL Pool Check:');
  console.log(`  Configured: ${status.configured ? 'Yes' : 'No'}`);
  if (status.host) console.log(`  Target:     ${status.host}:${status.port}/${status.database}`);

  if (!status.connected) {
    console.error(`  Status:     NOT CONNECTED (${status.errorCode || 'ERROR'})`);
    console.error(`  Details:    ${status.message}`);
    process.exitCode = 1;
    return;
  }

  console.log(`  Status:     CONNECTED in ${status.latencyMs} ms`);
  console.log(`  Server:     ${status.serverVersion || 'unknown'}`);
  console.log(`  Tables:     ${status.tableCount ?? 0}`);

  const expected = getExpectedTablesFromSchema();
  if (expected.length > 0) {
    const { getMysqlPool } = await import('../server/src/database/mysql.ts');
    const [rows] = await getMysqlPool().query('SHOW TABLES');
    const existing = new Set(
      (Array.isArray(rows) ? rows : []).map((r) => String(Object.values(r as Record<string, unknown>)[0])),
    );
    const missing = expected.filter((t) => !existing.has(t));
    if (missing.length === 0) {
      console.log(`  Schema:     All ${expected.length} expected tables are present.`);
    } else {
      console.warn(`  Schema:     Missing ${missing.length} table(s): ${missing.slice(0, 15).join(', ')}${missing.length > 15 ? '...' : ''}`);
      console.warn('  Run `npm run db:init:mysql` to create missing tables.');
      process.exitCode = 1;
    }
  }
}

void main().finally(() => closeMysqlPool());
