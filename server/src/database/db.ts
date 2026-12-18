import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.ts';
import { applySqliteSchema } from './sqliteSchema.ts';

let dbInstance: DatabaseSync | null = null;
let inTx = false;

export function initDatabase(customPath?: string): DatabaseSync {
  const targetPath = customPath ?? env.sqliteDbPath;
  if (targetPath !== ':memory:') {
    const resolved = path.resolve(targetPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    dbInstance = new DatabaseSync(resolved);
  } else {
    dbInstance = new DatabaseSync(':memory:');
  }

  dbInstance.exec('PRAGMA journal_mode = WAL;');
  dbInstance.exec('PRAGMA foreign_keys = ON;');
  dbInstance.exec('PRAGMA busy_timeout = 5000;');

  applySqliteSchema(dbInstance);
  return dbInstance;
}

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    return initDatabase();
  }
  return dbInstance;
}

export function closeDatabase(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function queryAll<T = Record<string, unknown>>(
  sql: string,
  params: SQLInputValue[] = [],
): T[] {
  const stmt = getDb().prepare(sql);
  return stmt.all(...params) as unknown as T[];
}

export function queryOne<T = Record<string, unknown>>(
  sql: string,
  params: SQLInputValue[] = [],
): T | undefined {
  const stmt = getDb().prepare(sql);
  return stmt.get(...params) as unknown as T | undefined;
}

export function execute(
  sql: string,
  params: SQLInputValue[] = [],
): { changes: number | bigint; lastInsertRowid: number | bigint } {
  const stmt = getDb().prepare(sql);
  return stmt.run(...params);
}

export function withTransaction<T>(fn: () => T): T {
  const db = getDb();
  if (inTx) {
    return fn();
  }
  inTx = true;
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors if already rolled back
    }
    throw err;
  } finally {
    inTx = false;
  }
}

export function nextDocNumber(
  organizationId: string,
  branchId: string | null,
  docType: string,
  prefixOverride?: string,
): string {
  const scopeKey = branchId || organizationId;
  const existing = queryOne<{ current_val: number }>(
    `SELECT current_val FROM doc_sequences WHERE organization_id = ? AND scope_key = ? AND doc_type = ?`,
    [organizationId, scopeKey, docType],
  );

  let nextVal = 1;
  if (existing) {
    nextVal = existing.current_val + 1;
    execute(
      `UPDATE doc_sequences SET current_val = ? WHERE organization_id = ? AND scope_key = ? AND doc_type = ?`,
      [nextVal, organizationId, scopeKey, docType],
    );
  } else {
    execute(
      `INSERT INTO doc_sequences (id, organization_id, scope_key, doc_type, current_val) VALUES (?, ?, ?, ?, ?)`,
      [newId('seq'), organizationId, scopeKey, docType, nextVal],
    );
  }

  let branchPrefix = prefixOverride || 'ERP';
  if (branchId && !prefixOverride) {
    const branch = queryOne<{ doc_prefix: string }>(
      `SELECT doc_prefix FROM branches WHERE id = ?`,
      [branchId],
    );
    if (branch?.doc_prefix) {
      branchPrefix = branch.doc_prefix;
    }
  }
  const year = new Date().getUTCFullYear();
  return `${branchPrefix}-${docType}-${year}-${String(nextVal).padStart(5, '0')}`;
}
