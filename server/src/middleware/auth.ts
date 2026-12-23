import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.ts';
import { queryAll, queryOne } from '../database/db.ts';
import { AppError } from './errorHandler.ts';
import { recordAudit } from './audit.ts';

import { hasPermissionMatch } from '../modules/rbac/permissions.ts';

export interface AuthContext {
  userId: string;
  organizationId: string;
  email: string;
  fullName: string;
  roleCode: string;
  roleCodes: string[];
  roleNames: string[];
  isSuperAdmin: boolean;
  permissions: string[];
  allowedBranchIds: string[];
  allowedWarehouseIds: string[];
  allowedDepartmentIds: string[];
  hasOrgWideDepartmentAccess: boolean;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

interface JwtAccessPayload {
  sub: string;
  orgId: string;
  type: 'access';
}

export function loadUserAuthContext(userId: string): AuthContext | null {
  const user = queryOne<{
    id: string;
    organization_id: string;
    email: string;
    full_name: string;
    role_code: string;
    is_super_admin: number;
    status: string;
  }>(
    `SELECT id, organization_id, email, full_name, role_code, is_super_admin, status FROM users WHERE id = ?`,
    [userId],
  );

  if (!user || user.status !== 'ACTIVE') {
    return null;
  }

  // Load all assigned roles from user_roles junction table + primary role_code fallback
  const assignedRoles = queryAll<{ id: string; code: string; name: string; permissions_json: string }>(
    `SELECT r.id, r.code, r.name, r.permissions_json
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = ? AND r.organization_id = ?`,
    [user.id, user.organization_id],
  );

  const primaryRole = queryOne<{ id: string; code: string; name: string; permissions_json: string }>(
    `SELECT id, code, name, permissions_json FROM roles WHERE organization_id = ? AND code = ?`,
    [user.organization_id, user.role_code],
  );

  const roleMap = new Map<string, { id: string; code: string; name: string; permissions_json: string }>();
  for (const r of assignedRoles) roleMap.set(r.code, r);
  if (primaryRole && !roleMap.has(primaryRole.code)) {
    roleMap.set(primaryRole.code, primaryRole);
  }

  const allRoles = Array.from(roleMap.values());
  const roleCodes = allRoles.length > 0 ? allRoles.map((r) => r.code) : [user.role_code];
  const roleNames = allRoles.length > 0 ? allRoles.map((r) => r.name) : [user.role_code];
  const isSuperAdmin = Boolean(user.is_super_admin) || roleCodes.includes('SUPER_ADMIN');

  const permSet = new Set<string>();
  if (isSuperAdmin) {
    permSet.add('*');
  } else {
    for (const r of allRoles) {
      try {
        const parsed = JSON.parse(r.permissions_json) as string[];
        for (const p of parsed) permSet.add(p);
      } catch {
        // ignore malformed role JSON
      }
      const normPerms = queryAll<{ permission_code: string }>(
        `SELECT permission_code FROM role_permissions WHERE role_id = ?`,
        [r.id],
      );
      for (const np of normPerms) permSet.add(np.permission_code);
    }
  }
  const permissions = Array.from(permSet);

  let allowedBranchIds: string[];
  let allowedWarehouseIds: string[];

  if (isSuperAdmin) {
    allowedBranchIds = queryAll<{ id: string }>(
      `SELECT id FROM branches WHERE organization_id = ?`,
      [user.organization_id],
    ).map((b) => b.id);
    allowedWarehouseIds = queryAll<{ id: string }>(
      `SELECT id FROM warehouses WHERE organization_id = ?`,
      [user.organization_id],
    ).map((w) => w.id);
  } else {
    allowedBranchIds = queryAll<{ branch_id: string }>(
      `SELECT branch_id FROM user_branch_access WHERE user_id = ?`,
      [user.id],
    ).map((b) => b.branch_id);
    allowedWarehouseIds = queryAll<{ warehouse_id: string }>(
      `SELECT warehouse_id FROM user_warehouse_access WHERE user_id = ?`,
      [user.id],
    ).map((w) => w.warehouse_id);
  }

  const CENTRAL_OVERSIGHT_ROLES = new Set([
    'SUPER_ADMIN',
    'BRANCH_MANAGER',
    'SUPPLY_CHAIN_MGR',
    'STORE_MANAGER',
    'FINANCE_MANAGER',
  ]);
  const CENTRAL_OVERSIGHT_PERMS = ['approvals:act', 'finance:read', 'finance:write', 'warehouses:manage'];

  let allowedDepartmentIds: string[];
  let hasOrgWideDepartmentAccess = false;

  if (isSuperAdmin) {
    allowedDepartmentIds = queryAll<{ id: string }>(
      `SELECT id FROM departments WHERE organization_id = ?`,
      [user.organization_id],
    ).map((d) => d.id);
    hasOrgWideDepartmentAccess = true;
  } else {
    const explicitDeptRows = queryAll<{ department_id: string }>(
      `SELECT uda.department_id
       FROM user_department_access uda
       JOIN departments d ON d.id = uda.department_id
       WHERE uda.user_id = ? AND d.organization_id = ?`,
      [user.id, user.organization_id],
    );

    if (explicitDeptRows.length > 0) {
      // Explicit department assignments strictly confine the user to those departments only.
      allowedDepartmentIds = explicitDeptRows.map((d) => d.department_id);
      hasOrgWideDepartmentAccess = false;
    } else {
      const isCentralRole = roleCodes.some((rc) => CENTRAL_OVERSIGHT_ROLES.has(rc));
      const hasCentralPerm = CENTRAL_OVERSIGHT_PERMS.some((p) => hasPermissionMatch(permissions, p));
      if (isCentralRole || hasCentralPerm) {
        hasOrgWideDepartmentAccess = true;
        allowedDepartmentIds = allowedBranchIds.length
          ? queryAll<{ id: string }>(
              `SELECT id FROM departments WHERE organization_id = ? AND branch_id IN (${allowedBranchIds.map(() => '?').join(',')})`,
              [user.organization_id, ...allowedBranchIds],
            ).map((d) => d.id)
          : [];
      } else {
        // Fail-closed: non-central users with no department assignment cannot access any department records.
        hasOrgWideDepartmentAccess = false;
        allowedDepartmentIds = [];
      }
    }
  }

  return {
    userId: user.id,
    organizationId: user.organization_id,
    email: user.email,
    fullName: user.full_name,
    roleCode: user.role_code,
    roleCodes,
    roleNames,
    isSuperAdmin,
    permissions,
    allowedBranchIds,
    allowedWarehouseIds,
    allowedDepartmentIds,
    hasOrgWideDepartmentAccess,
  };
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    next(new AppError(401, 'Authentication required', 'UNAUTHORIZED'));
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    const decoded = jwt.verify(token, env.jwtAccessSecret) as JwtAccessPayload;
    if (decoded.type !== 'access') {
      next(new AppError(401, 'Invalid token type', 'UNAUTHORIZED'));
      return;
    }
    const ctx = loadUserAuthContext(decoded.sub);
    if (!ctx || ctx.organizationId !== decoded.orgId) {
      next(new AppError(401, 'User session invalid or inactive', 'UNAUTHORIZED'));
      return;
    }
    req.auth = ctx;
    next();
  } catch {
    next(new AppError(401, 'Session expired or invalid token', 'UNAUTHORIZED'));
  }
}

export function requirePermission(...required: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const auth = req.auth;
    if (!auth) {
      next(new AppError(401, 'Authentication required', 'UNAUTHORIZED'));
      return;
    }
    if (auth.isSuperAdmin || auth.permissions.includes('*')) {
      next();
      return;
    }
    const allowed = required.some((perm) => hasPermissionMatch(auth.permissions, perm));
    if (!allowed) {
      recordAudit({
        organizationId: auth.organizationId,
        userId: auth.userId,
        action: 'PERMISSION_DENIED',
        entityType: 'SECURITY',
        details: { required, path: req.originalUrl },
        ipAddress: req.ip,
      });
      next(new AppError(403, 'Insufficient permissions for this operation', 'FORBIDDEN'));
      return;
    }
    next();
  };
}

export function assertBranchAccess(auth: AuthContext, branchId: string): void {
  const branch = queryOne<{ organization_id: string }>(
    `SELECT organization_id FROM branches WHERE id = ?`,
    [branchId],
  );
  if (!branch || branch.organization_id !== auth.organizationId) {
    recordAudit({
      organizationId: auth.organizationId,
      branchId,
      userId: auth.userId,
      action: 'TENANT_ISOLATION_BLOCK',
      entityType: 'BRANCH',
      entityId: branchId,
    });
    throw new AppError(403, 'Cross-tenant or unknown branch access denied', 'FORBIDDEN');
  }
  if (!auth.isSuperAdmin && !auth.allowedBranchIds.includes(branchId)) {
    throw new AppError(403, 'Branch access not granted to user', 'FORBIDDEN');
  }
}

export function assertWarehouseAccess(auth: AuthContext, warehouseId: string): { branchId: string } {
  const wh = queryOne<{ organization_id: string; branch_id: string }>(
    `SELECT organization_id, branch_id FROM warehouses WHERE id = ?`,
    [warehouseId],
  );
  if (!wh || wh.organization_id !== auth.organizationId) {
    recordAudit({
      organizationId: auth.organizationId,
      userId: auth.userId,
      action: 'TENANT_ISOLATION_BLOCK',
      entityType: 'WAREHOUSE',
      entityId: warehouseId,
    });
    throw new AppError(403, 'Cross-tenant or unknown warehouse access denied', 'FORBIDDEN');
  }
  if (!auth.isSuperAdmin && !auth.allowedWarehouseIds.includes(warehouseId)) {
    throw new AppError(403, 'Warehouse access not granted to user', 'FORBIDDEN');
  }
  return { branchId: wh.branch_id };
}

export function assertDepartmentAccess(
  auth: AuthContext,
  departmentId: string,
): { id: string; branchId: string; name: string; code: string; deptType: string } {
  const dept = queryOne<{
    id: string;
    organization_id: string;
    branch_id: string;
    name: string;
    code: string;
    dept_type: string;
  }>(
    `SELECT id, organization_id, branch_id, name, code, dept_type
     FROM departments WHERE id = ?`,
    [departmentId],
  );
  if (!dept || dept.organization_id !== auth.organizationId) {
    recordAudit({
      organizationId: auth.organizationId,
      userId: auth.userId,
      action: 'TENANT_ISOLATION_BLOCK',
      entityType: 'DEPARTMENT',
      entityId: departmentId,
    });
    throw new AppError(403, 'Cross-tenant or unknown department access denied', 'FORBIDDEN');
  }
  assertBranchAccess(auth, dept.branch_id);
  if (!auth.hasOrgWideDepartmentAccess && !auth.allowedDepartmentIds.includes(departmentId)) {
    recordAudit({
      organizationId: auth.organizationId,
      branchId: dept.branch_id,
      userId: auth.userId,
      action: 'DEPARTMENT_ISOLATION_BLOCK',
      entityType: 'DEPARTMENT',
      entityId: departmentId,
      details: { departmentName: dept.name },
    });
    throw new AppError(
      403,
      'Department access denied — you can only access records belonging to your assigned department',
      'DEPARTMENT_FORBIDDEN',
    );
  }
  return {
    id: dept.id,
    branchId: dept.branch_id,
    name: dept.name,
    code: dept.code,
    deptType: dept.dept_type,
  };
}

/**
 * Produces a parameterized SQL predicate enforcing department-level isolation at query level.
 * Returns `{ empty: true }` when a department-scoped user has zero assigned departments (fail-closed).
 */
export function buildDepartmentScopeSql(
  auth: AuthContext,
  columnExpr: string,
): { empty: boolean; clause: string; params: string[] } {
  if (auth.hasOrgWideDepartmentAccess) {
    return { empty: false, clause: '1=1', params: [] };
  }
  if (!auth.allowedDepartmentIds || auth.allowedDepartmentIds.length === 0) {
    return { empty: true, clause: '1=0', params: [] };
  }
  const placeholders = auth.allowedDepartmentIds.map(() => '?').join(',');
  return {
    empty: false,
    clause: `${columnExpr} IN (${placeholders})`,
    params: [...auth.allowedDepartmentIds],
  };
}
