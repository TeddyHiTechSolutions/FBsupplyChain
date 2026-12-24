import { execute, nowIso, queryAll, queryOne, withTransaction } from './db.ts';
import { DEFAULT_ROLES, seedPermissionsCatalog } from './seedOphthalmology.ts';
import { ALL_GRANULAR_PERMISSION_CODES, ROLE_DESCRIPTIONS, SYSTEM_ROLE_CODES } from '../modules/rbac/permissions.ts';

/**
 * One-time idempotent RBAC v2 migration & sync.
 * Ensures the live database has all 20 modules x 13 actions (260 canonical permissions),
 * updates seeded system roles to least-privilege granular defaults once (preserving custom roles
 * and any subsequent administrator edits), and keeps roles.permissions_json strictly aligned
 * with role_permissions.
 */
export function syncRbacV2ForAllOrgs(): void {
  seedPermissionsCatalog();

  execute(
    `CREATE TABLE IF NOT EXISTS system_migrations (
       key TEXT PRIMARY KEY,
       applied_at TEXT NOT NULL
     )`,
  );

  const markerKey = 'rbac_v2_least_privilege_20x13';
  const alreadyApplied = queryOne<{ key: string }>(
    `SELECT key FROM system_migrations WHERE key = ?`,
    [markerKey],
  );

  const orgs = queryAll<{ id: string }>(`SELECT id FROM organizations`);
  const now = nowIso();

  withTransaction(() => {
    for (const org of orgs) {
      const superRole = queryOne<{ id: string }>(
        `SELECT id FROM roles WHERE organization_id = ? AND code = 'SUPER_ADMIN'`,
        [org.id],
      );
      if (superRole) {
        // Ensure SUPER_ADMIN always carries all canonical granular codes + wildcard
        execute(`INSERT OR IGNORE INTO role_permissions (role_id, permission_code, granted_at) VALUES (?, '*', ?)`, [
          superRole.id,
          now,
        ]);
        for (const code of ALL_GRANULAR_PERMISSION_CODES) {
          execute(
            `INSERT OR IGNORE INTO role_permissions (role_id, permission_code, granted_at) VALUES (?, ?, ?)`,
            [superRole.id, code, now],
          );
        }
        execute(`UPDATE roles SET permissions_json = ?, is_system = 1, updated_at = ? WHERE id = ?`, [
          JSON.stringify(['*']),
          now,
          superRole.id,
        ]);
      }

      if (!alreadyApplied) {
        for (const def of DEFAULT_ROLES) {
          if (def.code === 'SUPER_ADMIN') continue;
          const existing = queryOne<{ id: string }>(
            `SELECT id FROM roles WHERE organization_id = ? AND code = ?`,
            [org.id, def.code],
          );
          if (!existing) continue;
          const desc = ROLE_DESCRIPTIONS[def.code] || def.name;
          const isSystem = SYSTEM_ROLE_CODES.has(def.code) ? 1 : 0;

          execute(`DELETE FROM role_permissions WHERE role_id = ?`, [existing.id]);
          for (const code of def.permissions) {
            execute(
              `INSERT OR IGNORE INTO role_permissions (role_id, permission_code, granted_at) VALUES (?, ?, ?)`,
              [existing.id, code, now],
            );
          }
          execute(
            `UPDATE roles SET description = ?, is_system = ?, permissions_json = ?, updated_at = ? WHERE id = ?`,
            [desc, isSystem, JSON.stringify(def.permissions), now, existing.id],
          );
        }
      }
    }

    if (!alreadyApplied) {
      execute(`INSERT OR REPLACE INTO system_migrations (key, applied_at) VALUES (?, ?)`, [markerKey, now]);
    }
  });
}
