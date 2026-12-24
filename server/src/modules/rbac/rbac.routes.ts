import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { execute, newId, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { testMysqlConnection } from '../../database/mysql.ts';
import { seedPermissionsCatalog } from '../../database/seedOphthalmology.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import {
  ALL_GRANULAR_PERMISSION_CODES,
  buildCanonicalPermissions,
  expandLegacyToGranular,
  hasPermissionMatch,
  RBAC_ACTIONS,
  RBAC_MODULES,
} from './permissions.ts';

const router = Router();
router.use(requireAuth);

function getRolePermissions(roleId: string, permissionsJson: string): string[] {
  const norm = queryAll<{ permission_code: string }>(
    `SELECT permission_code FROM role_permissions WHERE role_id = ? ORDER BY permission_code`,
    [roleId],
  ).map((r) => r.permission_code);
  if (norm.length > 0) return norm;
  try {
    return expandLegacyToGranular(JSON.parse(permissionsJson) as string[]);
  } catch {
    return [];
  }
}

function getUserAssignedRoleIds(userId: string, fallbackRoleCode: string, orgId: string): string[] {
  const assigned = queryAll<{ role_id: string }>(
    `SELECT ur.role_id FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND r.organization_id = ?`,
    [userId, orgId],
  ).map((r) => r.role_id);
  if (assigned.length > 0) return assigned;
  const primary = queryOne<{ id: string }>(
    `SELECT id FROM roles WHERE organization_id = ? AND code = ?`,
    [orgId, fallbackRoleCode],
  );
  return primary ? [primary.id] : [];
}

function assertNoPermissionEscalation(auth: NonNullable<Express.Request['auth']>, requestedPerms: string[]): void {
  if (auth.isSuperAdmin || auth.permissions.includes('*')) return;
  const disallowed = requestedPerms.filter((perm) => !hasPermissionMatch(auth.permissions, perm));
  if (disallowed.length > 0) {
    throw new AppError(
      403,
      `You cannot grant permissions you do not hold: ${disallowed.slice(0, 5).join(', ')}`,
      'PRIVILEGE_ESCALATION_BLOCKED',
    );
  }
}

function findAssignedUsersForRole(orgId: string, roleId: string, roleCode: string) {
  return queryAll<{
    id: string;
    email: string;
    full_name: string;
    role_code: string;
    is_super_admin: number;
    status: string;
  }>(
    `SELECT DISTINCT u.id, u.email, u.full_name, u.role_code, u.is_super_admin, u.status
     FROM users u
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     WHERE u.organization_id = ? AND (ur.role_id = ? OR u.role_code = ?)
     ORDER BY u.full_name ASC`,
    [orgId, roleId, roleCode],
  );
}

// 1. Canonical Permission Catalog (20 Modules x 13 Actions)
router.get('/catalog', requirePermission('roles:read', 'users:read'), (_req, res) => {
  seedPermissionsCatalog();
  const permissions = buildCanonicalPermissions();
  res.json({
    modules: RBAC_MODULES,
    actions: RBAC_ACTIONS,
    permissions,
    totalPermissions: permissions.length,
  });
});

// 2. Database Connection Diagnostics (safe metadata only — never returns secrets)
router.get('/db-status', requirePermission('system_config:read', 'roles:read'), async (_req, res) => {
  const status = await testMysqlConnection();
  res.json({
    activeEngine: status.connected ? 'SQLITE_WAL + MYSQL_POOL_CONNECTED' : 'SQLITE_WAL',
    mysql: status,
  });
});

// 3. List all roles in current tenant with permission arrays & assigned staff counts
router.get('/roles', requirePermission('roles:read', 'users:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  seedPermissionsCatalog();

  const roles = queryAll<{
    id: string;
    code: string;
    name: string;
    description: string | null;
    is_system: number;
    permissions_json: string;
    created_at: string | null;
    updated_at: string | null;
  }>(
    `SELECT id, code, name, description, is_system, permissions_json, created_at, updated_at
     FROM roles
     WHERE organization_id = ?
     ORDER BY is_system DESC, CASE WHEN code = 'SUPER_ADMIN' THEN 0 ELSE 1 END, name ASC`,
    [orgId],
  );

  const enriched = roles.map((r) => {
    const perms = getRolePermissions(r.id, r.permissions_json);
    const staffCountRow = queryOne<{ cnt: number }>(
      `SELECT COUNT(DISTINCT u.id) AS cnt
       FROM users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       WHERE u.organization_id = ? AND (ur.role_id = ? OR u.role_code = ?)`,
      [orgId, r.id, r.code],
    );
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description || '',
      isSystem: Boolean(r.is_system) || r.code === 'SUPER_ADMIN',
      permissions: r.code === 'SUPER_ADMIN' ? ['*', ...ALL_GRANULAR_PERMISSION_CODES] : perms,
      grantedCount: r.code === 'SUPER_ADMIN' ? ALL_GRANULAR_PERMISSION_CODES.length : perms.filter((p) => p.includes(':') && p !== '*').length,
      staffCount: staffCountRow?.cnt ?? 0,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });

  res.json({ roles: enriched });
});

// 4. Create new role
const createRoleSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Z0-9_]+$/, 'Role code must contain only uppercase letters, numbers, and underscores'),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional(),
  permissions: z.array(z.string().trim()).default([]),
});

router.post('/roles', requirePermission('roles:create', 'roles:manage'), (req, res, next) => {
  try {
    const body = createRoleSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const exists = queryOne<{ id: string }>(
      `SELECT id FROM roles WHERE organization_id = ? AND UPPER(code) = UPPER(?)`,
      [orgId, body.code],
    );
    if (exists) {
      throw new AppError(409, `Role code "${body.code}" already exists in this organization`, 'ROLE_EXISTS');
    }

    const validSet = new Set(ALL_GRANULAR_PERMISSION_CODES);
    const cleanedPerms = Array.from(new Set(body.permissions.filter((p) => validSet.has(p))));
    assertNoPermissionEscalation(req.auth!, cleanedPerms);
    const id = newId('role');
    const now = nowIso();

    withTransaction(() => {
      execute(
        `INSERT INTO roles (id, organization_id, code, name, description, is_system, permissions_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
        [id, orgId, body.code, body.name, body.description ?? '', JSON.stringify(cleanedPerms), now, now],
      );
      for (const code of cleanedPerms) {
        execute(
          `INSERT OR IGNORE INTO role_permissions (role_id, permission_code, granted_at) VALUES (?, ?, ?)`,
          [id, code, now],
        );
      }

      recordAudit({
        organizationId: orgId,
        userId: req.auth!.userId,
        action: 'ROLE_CREATED',
        entityType: 'ROLE',
        entityId: id,
        details: { code: body.code, name: body.name, permissionCount: cleanedPerms.length },
        ipAddress: req.ip,
      });
    });

    res.status(201).json({
      id,
      code: body.code,
      name: body.name,
      description: body.description ?? '',
      isSystem: false,
      permissions: cleanedPerms,
      grantedCount: cleanedPerms.length,
      staffCount: 0,
    });
  } catch (err) {
    next(err);
  }
});

// 5. Update existing role & permissions
const updateRoleSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional(),
  permissions: z.array(z.string().trim()),
});

router.put('/roles/:id', requirePermission('roles:update', 'roles:manage'), (req, res, next) => {
  try {
    const roleId = String(req.params.id);
    const body = updateRoleSchema.parse(req.body);
    const orgId = req.auth!.organizationId;

    const existing = queryOne<{ id: string; code: string; name: string; is_system: number; permissions_json: string }>(
      `SELECT id, code, name, is_system, permissions_json FROM roles WHERE id = ? AND organization_id = ?`,
      [roleId, orgId],
    );
    if (!existing) throw new AppError(404, 'Role not found', 'NOT_FOUND');

    if (existing.code === 'SUPER_ADMIN') {
      throw new AppError(403, 'Super Administrator role always retains full system access and cannot be restricted', 'SYSTEM_ROLE_LOCKED');
    }

    const oldPerms = new Set(getRolePermissions(existing.id, existing.permissions_json));
    const allowedSet = new Set(ALL_GRANULAR_PERMISSION_CODES);
    const nextPerms = Array.from(new Set(body.permissions.filter((p) => allowedSet.has(p))));
    const nextSet = new Set(nextPerms);

    const added = nextPerms.filter((p) => !oldPerms.has(p));
    const removed = Array.from(oldPerms).filter((p) => !nextSet.has(p) && allowedSet.has(p));
    assertNoPermissionEscalation(req.auth!, added);
    const affectedUsers = findAssignedUsersForRole(orgId, existing.id, existing.code);
    const now = nowIso();

    withTransaction(() => {
      execute(
        `UPDATE roles SET name = ?, description = ?, permissions_json = ?, updated_at = ? WHERE id = ? AND organization_id = ?`,
        [body.name, body.description ?? '', JSON.stringify(nextPerms), now, roleId, orgId],
      );
      execute(`DELETE FROM role_permissions WHERE role_id = ?`, [roleId]);
      for (const code of nextPerms) {
        execute(
          `INSERT INTO role_permissions (role_id, permission_code, granted_at) VALUES (?, ?, ?)`,
          [roleId, code, now],
        );
      }

      recordAudit({
        organizationId: orgId,
        userId: req.auth!.userId,
        action: 'ROLE_PERMISSIONS_UPDATED',
        entityType: 'ROLE',
        entityId: roleId,
        details: {
          code: existing.code,
          name: body.name,
          totalGranted: nextPerms.length,
          affectedUserCount: affectedUsers.length,
          addedCount: added.length,
          removedCount: removed.length,
          addedSample: added.slice(0, 15),
          removedSample: removed.slice(0, 15),
        },
        ipAddress: req.ip,
      });
    });

    res.json({
      id: roleId,
      code: existing.code,
      name: body.name,
      description: body.description ?? '',
      permissions: nextPerms,
      affectedUserCount: affectedUsers.length,
      addedCount: added.length,
      removedCount: removed.length,
    });
  } catch (err) {
    next(err);
  }
});

// 6. Delete role (protected: blocks system-critical roles, self-delete, and last admin; atomically deletes all assigned users & cleans up linked records)
router.delete('/roles/:id', requirePermission('roles:delete', 'roles:manage'), (req, res, next) => {
  try {
    const roleId = String(req.params.id);
    const orgId = req.auth!.organizationId;
    const role = queryOne<{ id: string; code: string; name: string; is_system: number }>(
      `SELECT id, code, name, is_system FROM roles WHERE id = ? AND organization_id = ?`,
      [roleId, orgId],
    );
    if (!role) throw new AppError(404, 'Role not found', 'NOT_FOUND');

    if (role.is_system === 1 || role.code === 'SUPER_ADMIN') {
      throw new AppError(400, `System-critical role "${role.name}" cannot be deleted`, 'SYSTEM_ROLE_PROTECTED');
    }

    let deletedUsers: Array<{ id: string; email: string; fullName: string }> = [];

    withTransaction(() => {
      const assignedUsers = findAssignedUsersForRole(orgId, role.id, role.code);

      if (assignedUsers.some((u) => u.id === req.auth!.userId)) {
        throw new AppError(
          400,
          `Cannot delete "${role.name}" because your own active account is assigned to it. Reassign yourself first.`,
          'SELF_DELETE_BLOCKED',
        );
      }

      const affectedSuperAdmins = assignedUsers.filter((u) => u.is_super_admin === 1);
      if (affectedSuperAdmins.length > 0 && !req.auth!.isSuperAdmin) {
        throw new AppError(
          403,
          `Only a Super Administrator can delete a role assigned to Super Administrator accounts.`,
          'FORBIDDEN',
        );
      }

      if (affectedSuperAdmins.length > 0) {
        const affectedActiveSupers = affectedSuperAdmins.filter((u) => u.status === 'ACTIVE').length;
        const totalActiveSupers =
          queryOne<{ cnt: number }>(
            `SELECT COUNT(*) AS cnt FROM users WHERE organization_id = ? AND is_super_admin = 1 AND status = 'ACTIVE'`,
            [orgId],
          )?.cnt ?? 0;
        if (totalActiveSupers - affectedActiveSupers < 1) {
          throw new AppError(
            400,
            `Cannot delete "${role.name}" because it would remove the last active Super Administrator.`,
            'LAST_ADMIN_PROTECTED',
          );
        }
      }

      const userIds = assignedUsers.map((u) => u.id);
      if (userIds.length > 0) {
        const placeholders = userIds.map(() => '?').join(', ');

        // Clear soft references & non-cascading FKs before deleting users to guarantee zero orphans
        execute(
          `UPDATE departments SET head_user_id = NULL WHERE organization_id = ? AND head_user_id IN (${placeholders})`,
          [orgId, ...userIds],
        );
        execute(
          `UPDATE optical_technicians SET user_id = NULL WHERE organization_id = ? AND user_id IN (${placeholders})`,
          [orgId, ...userIds],
        );
        execute(`DELETE FROM refresh_tokens WHERE user_id IN (${placeholders})`, userIds);
        execute(`DELETE FROM user_branch_access WHERE user_id IN (${placeholders})`, userIds);
        execute(`DELETE FROM user_warehouse_access WHERE user_id IN (${placeholders})`, userIds);
        execute(`DELETE FROM user_department_access WHERE user_id IN (${placeholders})`, userIds);
        execute(`DELETE FROM user_roles WHERE user_id IN (${placeholders})`, userIds);
        execute(
          `DELETE FROM users WHERE organization_id = ? AND id IN (${placeholders})`,
          [orgId, ...userIds],
        );
      }

      execute(`DELETE FROM user_roles WHERE role_id = ?`, [role.id]);
      execute(`DELETE FROM role_permissions WHERE role_id = ?`, [role.id]);
      execute(`DELETE FROM roles WHERE id = ? AND organization_id = ?`, [role.id, orgId]);

      deletedUsers = assignedUsers.map((u) => ({
        id: u.id,
        email: u.email,
        fullName: u.full_name,
      }));

      recordAudit({
        organizationId: orgId,
        userId: req.auth!.userId,
        action: 'ROLE_DELETED',
        entityType: 'ROLE',
        entityId: role.id,
        details: {
          code: role.code,
          name: role.name,
          deletedUserCount: deletedUsers.length,
          deletedUserEmails: deletedUsers.map((u) => u.email),
        },
        ipAddress: req.ip,
      });
    });

    res.json({
      ok: true,
      id: role.id,
      code: role.code,
      name: role.name,
      deletedUserCount: deletedUsers.length,
      deletedUsers,
    });
  } catch (err) {
    next(err);
  }
});

// 7. Staff assigned to a specific role
router.get('/roles/:id/users', requirePermission('roles:read', 'users:read'), (req, res, next) => {
  try {
    const roleId = String(req.params.id);
    const orgId = req.auth!.organizationId;
    const role = queryOne<{ id: string; code: string; name: string }>(
      `SELECT id, code, name FROM roles WHERE id = ? AND organization_id = ?`,
      [roleId, orgId],
    );
    if (!role) throw new AppError(404, 'Role not found', 'NOT_FOUND');

    const staff = queryAll(
      `SELECT DISTINCT u.id, u.email, u.full_name, u.role_code, u.is_super_admin, u.status, u.last_login_at
       FROM users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       WHERE u.organization_id = ? AND (ur.role_id = ? OR u.role_code = ?)
       ORDER BY u.full_name ASC`,
      [orgId, role.id, role.code],
    );
    res.json({ role, staff });
  } catch (err) {
    next(err);
  }
});

// 8. List all staff with ALL assigned roles, branches & warehouses
router.get('/users', requirePermission('users:read', 'roles:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  const users = queryAll<{
    id: string;
    email: string;
    full_name: string;
    password_hash: string;
    role_code: string;
    is_super_admin: number;
    status: string;
    last_login_at: string | null;
    created_at: string;
  }>(
    `SELECT id, email, full_name, password_hash, role_code, is_super_admin, status, last_login_at, created_at
     FROM users WHERE organization_id = ? ORDER BY created_at DESC`,
    [orgId],
  );

  const enriched = users.map((u) => {
    const roleIds = getUserAssignedRoleIds(u.id, u.role_code, orgId);
    const roleDetails = roleIds.length
      ? queryAll<{ id: string; code: string; name: string }>(
          `SELECT id, code, name FROM roles WHERE organization_id = ? AND id IN (${roleIds.map(() => '?').join(',')})`,
          [orgId, ...roleIds],
        )
      : [];
    const branchIds = queryAll<{ branch_id: string }>(
      `SELECT branch_id FROM user_branch_access WHERE user_id = ?`,
      [u.id],
    ).map((b) => b.branch_id);
    const warehouseIds = queryAll<{ warehouse_id: string }>(
      `SELECT warehouse_id FROM user_warehouse_access WHERE user_id = ?`,
      [u.id],
    ).map((w) => w.warehouse_id);
    const departmentIds = queryAll<{ department_id: string }>(
      `SELECT department_id FROM user_department_access WHERE user_id = ?`,
      [u.id],
    ).map((d) => d.department_id);

    const headOfDepartments = queryAll<{ id: string; code: string; name: string }>(
      `SELECT id, code, name FROM departments WHERE organization_id = ? AND head_user_id = ? ORDER BY name ASC`,
      [orgId, u.id],
    );

    const { password_hash, ...safeUser } = u;
    return {
      ...safeUser,
      passwordSet: typeof password_hash === 'string' && password_hash.startsWith('$2'),
      roles: roleDetails,
      roleIds,
      branchIds,
      warehouseIds,
      departmentIds,
      headOfDepartments,
    };
  });

  res.json({ users: enriched });
});

// 9. Assign / update multiple roles & scopes for a staff member
const assignRolesSchema = z.object({
  roleIds: z.array(z.string().min(3)).min(1, 'At least one role must be assigned'),
  branchIds: z.array(z.string()).optional(),
  warehouseIds: z.array(z.string()).optional(),
  departmentIds: z.array(z.string()).optional(),
});

router.put('/users/:id/roles', requirePermission('roles:update', 'roles:manage', 'users:update', 'users:write'), (req, res, next) => {
  try {
    const targetUserId = String(req.params.id);
    const body = assignRolesSchema.parse(req.body);
    const orgId = req.auth!.organizationId;

    const target = queryOne<{ id: string; full_name: string; email: string; role_code: string; is_super_admin: number }>(
      `SELECT id, full_name, email, role_code, is_super_admin FROM users WHERE id = ? AND organization_id = ?`,
      [targetUserId, orgId],
    );
    if (!target) throw new AppError(404, 'Staff member not found', 'NOT_FOUND');

    const uniqueRoleIds = Array.from(new Set(body.roleIds));
    const roleRows = queryAll<{ id: string; code: string; name: string; permissions_json: string }>(
      `SELECT id, code, name, permissions_json FROM roles WHERE organization_id = ? AND id IN (${uniqueRoleIds.map(() => '?').join(',')})`,
      [orgId, ...uniqueRoleIds],
    );
    if (roleRows.length !== uniqueRoleIds.length) {
      throw new AppError(400, 'One or more selected roles are invalid for this organization', 'INVALID_ROLE');
    }

    const willBeSuperAdmin = roleRows.some((r) => r.code === 'SUPER_ADMIN');
    if (willBeSuperAdmin && target.is_super_admin !== 1 && !req.auth!.isSuperAdmin) {
      throw new AppError(403, 'Only a Super Administrator can grant the Super Administrator role', 'FORBIDDEN');
    }
    if (!req.auth!.isSuperAdmin && !req.auth!.permissions.includes('*')) {
      for (const r of roleRows) {
        const rPerms = getRolePermissions(r.id, r.permissions_json);
        assertNoPermissionEscalation(req.auth!, rPerms);
      }
    }
    if (target.is_super_admin === 1 && !willBeSuperAdmin) {
      const superAdminCount = queryOne<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM users WHERE organization_id = ? AND is_super_admin = 1 AND status = 'ACTIVE'`,
        [orgId],
      );
      if ((superAdminCount?.cnt ?? 0) <= 1) {
        throw new AppError(400, 'Cannot remove Super Administrator access from the last active administrator', 'LAST_ADMIN_PROTECTED');
      }
    }

    const now = nowIso();
    const primaryRole = roleRows.find((r) => r.code === 'SUPER_ADMIN') || roleRows[0];

    withTransaction(() => {
      execute(`DELETE FROM user_roles WHERE user_id = ?`, [targetUserId]);
      for (const r of roleRows) {
        execute(
          `INSERT INTO user_roles (user_id, role_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)`,
          [targetUserId, r.id, req.auth!.userId, now],
        );
      }
      execute(
        `UPDATE users SET role_code = ?, is_super_admin = ? WHERE id = ? AND organization_id = ?`,
        [primaryRole.code, willBeSuperAdmin ? 1 : 0, targetUserId, orgId],
      );

      if (body.branchIds) {
        execute(`DELETE FROM user_branch_access WHERE user_id = ?`, [targetUserId]);
        for (const bId of Array.from(new Set(body.branchIds))) {
          const validB = queryOne<{ id: string }>(`SELECT id FROM branches WHERE id = ? AND organization_id = ?`, [bId, orgId]);
          if (validB) {
            execute(`INSERT OR IGNORE INTO user_branch_access (user_id, branch_id) VALUES (?, ?)`, [targetUserId, bId]);
          }
        }
      }

      if (body.warehouseIds) {
        execute(`DELETE FROM user_warehouse_access WHERE user_id = ?`, [targetUserId]);
        for (const wId of Array.from(new Set(body.warehouseIds))) {
          const validW = queryOne<{ id: string }>(`SELECT id FROM warehouses WHERE id = ? AND organization_id = ?`, [wId, orgId]);
          if (validW) {
            execute(`INSERT OR IGNORE INTO user_warehouse_access (user_id, warehouse_id, can_issue, can_receive) VALUES (?, ?, 1, 1)`, [targetUserId, wId]);
          }
        }
      }

      if (body.departmentIds) {
        execute(`DELETE FROM user_department_access WHERE user_id = ?`, [targetUserId]);
        for (const dId of Array.from(new Set(body.departmentIds))) {
          const validD = queryOne<{ id: string }>(`SELECT id FROM departments WHERE id = ? AND organization_id = ?`, [dId, orgId]);
          if (validD) {
            execute(
              `INSERT OR IGNORE INTO user_department_access (user_id, department_id, can_request, can_manage, assigned_by, assigned_at) VALUES (?, ?, 1, 0, ?, ?)`,
              [targetUserId, dId, req.auth!.userId, now],
            );
          }
        }
      }

      recordAudit({
        organizationId: orgId,
        userId: req.auth!.userId,
        action: 'USER_ROLES_UPDATED',
        entityType: 'USER',
        entityId: targetUserId,
        details: {
          email: target.email,
          assignedRoles: roleRows.map((r) => r.code),
          branchCount: body.branchIds?.length,
          warehouseCount: body.warehouseIds?.length,
          departmentCount: body.departmentIds?.length,
        },
        ipAddress: req.ip,
      });
    });

    res.json({
      ok: true,
      userId: targetUserId,
      primaryRoleCode: primaryRole.code,
      roles: roleRows,
    });
  } catch (err) {
    next(err);
  }
});

// 10. Activate / deactivate staff account
router.put('/users/:id/status', requirePermission('users:update', 'users:manage', 'users:write'), (req, res, next) => {
  try {
    const targetUserId = String(req.params.id);
    const body = z.object({ status: z.enum(['ACTIVE', 'INACTIVE']) }).parse(req.body);
    const orgId = req.auth!.organizationId;

    const target = queryOne<{ id: string; email: string; is_super_admin: number }>(
      `SELECT id, email, is_super_admin FROM users WHERE id = ? AND organization_id = ?`,
      [targetUserId, orgId],
    );
    if (!target) throw new AppError(404, 'Staff member not found', 'NOT_FOUND');

    if (target.is_super_admin === 1 && body.status === 'INACTIVE') {
      const superCount = queryOne<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM users WHERE organization_id = ? AND is_super_admin = 1 AND status = 'ACTIVE'`,
        [orgId],
      );
      if ((superCount?.cnt ?? 0) <= 1) {
        throw new AppError(400, 'Cannot deactivate the last active Super Administrator', 'LAST_ADMIN_PROTECTED');
      }
    }

    execute(`UPDATE users SET status = ? WHERE id = ? AND organization_id = ?`, [body.status, targetUserId, orgId]);
    recordAudit({
      organizationId: orgId,
      userId: req.auth!.userId,
      action: body.status === 'ACTIVE' ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      entityType: 'USER',
      entityId: targetUserId,
      details: { email: target.email, status: body.status },
      ipAddress: req.ip,
    });

    res.json({ ok: true, id: targetUserId, status: body.status });
  } catch (err) {
    next(err);
  }
});

// 10b. Edit staff profile (name/email)
router.put('/users/:id', requirePermission('users:update', 'users:manage', 'users:write'), (req, res, next) => {
  try {
    const targetUserId = String(req.params.id);
    const body = z
      .object({
        fullName: z.string().trim().min(2).max(160),
        email: z.string().trim().email(),
      })
      .parse(req.body);
    const orgId = req.auth!.organizationId;

    const target = queryOne<{ id: string; email: string }>(
      `SELECT id, email FROM users WHERE id = ? AND organization_id = ?`,
      [targetUserId, orgId],
    );
    if (!target) throw new AppError(404, 'Staff member not found', 'NOT_FOUND');

    const nextEmail = body.email.toLowerCase();
    if (nextEmail !== target.email.toLowerCase()) {
      const taken = queryOne<{ id: string }>(`SELECT id FROM users WHERE LOWER(email) = ? AND id != ?`, [
        nextEmail,
        targetUserId,
      ]);
      if (taken) {
        throw new AppError(409, `An account with email "${nextEmail}" already exists.`, 'EMAIL_EXISTS');
      }
    }

    execute(`UPDATE users SET full_name = ?, email = ? WHERE id = ? AND organization_id = ?`, [
      body.fullName,
      nextEmail,
      targetUserId,
      orgId,
    ]);
    recordAudit({
      organizationId: orgId,
      userId: req.auth!.userId,
      action: 'USER_UPDATED',
      entityType: 'USER',
      entityId: targetUserId,
      details: { previousEmail: target.email, email: nextEmail, fullName: body.fullName },
      ipAddress: req.ip,
    });
    res.json({ ok: true, id: targetUserId, fullName: body.fullName, email: nextEmail });
  } catch (err) {
    next(err);
  }
});

// 10c. Admin set / reset staff password (revokes active refresh tokens)
router.put('/users/:id/password', requirePermission('users:update', 'users:manage', 'users:write'), async (req, res, next) => {
  try {
    const targetUserId = String(req.params.id);
    const body = z
      .object({
        password: z.string().min(8, 'Password must be at least 8 characters').max(100),
      })
      .parse(req.body);
    const orgId = req.auth!.organizationId;

    const target = queryOne<{ id: string; email: string }>(
      `SELECT id, email FROM users WHERE id = ? AND organization_id = ?`,
      [targetUserId, orgId],
    );
    if (!target) throw new AppError(404, 'Staff member not found', 'NOT_FOUND');

    const passwordHash = await bcrypt.hash(body.password, 12);
    const now = nowIso();
    withTransaction(() => {
      execute(`UPDATE users SET password_hash = ? WHERE id = ? AND organization_id = ?`, [
        passwordHash,
        targetUserId,
        orgId,
      ]);
      execute(`UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`, [
        now,
        targetUserId,
      ]);
      recordAudit({
        organizationId: orgId,
        userId: req.auth!.userId,
        action: 'USER_PASSWORD_RESET',
        entityType: 'USER',
        entityId: targetUserId,
        details: { email: target.email },
        ipAddress: req.ip,
      });
    });

    res.json({ ok: true, id: targetUserId });
  } catch (err) {
    next(err);
  }
});

// 11. RBAC & Security Audit Logs
router.get('/audit-logs', requirePermission('audit:read', 'roles:read', 'system_config:read'), (req, res) => {
  const logs = queryAll(
    `SELECT a.*, u.full_name AS actor_name
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.user_id
     WHERE a.organization_id = ?
     ORDER BY a.created_at DESC
     LIMIT 120`,
    [req.auth!.organizationId],
  );
  res.json({ logs });
});

export default router;
