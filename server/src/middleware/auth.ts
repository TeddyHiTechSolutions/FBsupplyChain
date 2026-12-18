import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.ts';
import { queryAll, queryOne } from '../database/db.ts';
import { AppError } from './errorHandler.ts';
import { recordAudit } from './audit.ts';

export interface AuthContext {
  userId: string;
  organizationId: string;
  email: string;
  fullName: string;
  roleCode: string;
  isSuperAdmin: boolean;
  permissions: string[];
  allowedBranchIds: string[];
  allowedWarehouseIds: string[];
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

  const isSuperAdmin = Boolean(user.is_super_admin);

  const role = queryOne<{ permissions_json: string }>(
    `SELECT permissions_json FROM roles WHERE organization_id = ? AND code = ?`,
    [user.organization_id, user.role_code],
  );

  const permissions: string[] = isSuperAdmin
    ? ['*']
    : role
      ? (JSON.parse(role.permissions_json) as string[])
      : [];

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

  return {
    userId: user.id,
    organizationId: user.organization_id,
    email: user.email,
    fullName: user.full_name,
    roleCode: user.role_code,
    isSuperAdmin,
    permissions,
    allowedBranchIds,
    allowedWarehouseIds,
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
    const allowed = required.some((perm) => auth.permissions.includes(perm));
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
