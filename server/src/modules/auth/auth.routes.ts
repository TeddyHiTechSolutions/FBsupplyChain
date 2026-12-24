import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../../config/env.ts';
import { execute, newId, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { seedOphthalmologyHospitalData, seedRolesForOrganization } from '../../database/seedOphthalmology.ts';
import { ensureStandardDepartmentsAndHeads } from '../../database/departmentHeadsSeed.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { loadUserAuthContext, requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { hasPermissionMatch } from '../rbac/permissions.ts';

const router = Router();

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function issueSessionTokens(userId: string, organizationId: string) {
  const accessToken = jwt.sign({ sub: userId, orgId: organizationId, type: 'access' }, env.jwtAccessSecret, {
    expiresIn: '30m',
  });
  const rawRefresh = crypto.randomBytes(40).toString('hex');
  const refreshId = newId('rt');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  execute(
    `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`,
    [refreshId, userId, hashToken(rawRefresh), expiresAt, nowIso()],
  );
  return { accessToken, refreshToken: rawRefresh };
}

function setRefreshCookie(res: import('express').Response, refreshToken: string): void {
  res.cookie('opticare_rt', refreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/api/auth',
  });
}

// 1. Check whether initial admin account has been claimed
router.get('/bootstrap-status', (_req, res) => {
  const countRow = queryOne<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM users`);
  res.json({
    initialized: (countRow?.cnt ?? 0) > 0,
    requiresPasscode: env.adminBootstrapPasscode.length > 0,
  });
});

// 2. First-run Administrator & Hospital Organization setup (locks itself once claimed)
const bootstrapSchema = z.object({
  organizationName: z.string().min(3).max(160),
  organizationCode: z.string().min(2).max(24).regex(/^[A-Z0-9-]+$/),
  currency: z.string().min(3).max(6).default('USD'),
  fullName: z.string().min(2).max(160),
  email: z.string().email(),
  password: z.string().min(8).max(100),
  passcode: z.string().optional(),
  seedSampleHospital: z.boolean().default(true),
});

router.post('/bootstrap', async (req, res, next) => {
  try {
    const body = bootstrapSchema.parse(req.body);
    if (env.adminBootstrapPasscode && body.passcode !== env.adminBootstrapPasscode) {
      throw new AppError(403, 'Invalid administrator bootstrap passcode', 'INVALID_PASSCODE');
    }

    const passwordHash = await bcrypt.hash(body.password, 12);

    const result = withTransaction(() => {
      const existing = queryOne<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM users`);
      if ((existing?.cnt ?? 0) > 0) {
        throw new AppError(409, 'System administrator already initialized', 'ALREADY_INITIALIZED');
      }

      const orgId = newId('org');
      const userId = newId('usr');
      const now = nowIso();

      execute(
        `INSERT INTO organizations (id, code, name, currency, costing_method, status, created_at)
         VALUES (?, ?, ?, ?, 'FEFO_WEIGHTED_AVG', 'ACTIVE', ?)`,
        [orgId, body.organizationCode, body.organizationName, body.currency, now],
      );

      seedRolesForOrganization(orgId);

      execute(
        `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'SUPER_ADMIN', 1, 'ACTIVE', ?)`,
        [userId, orgId, body.email.toLowerCase(), body.fullName, passwordHash, now],
      );

      if (body.seedSampleHospital) {
        seedOphthalmologyHospitalData(orgId, userId);
      } else {
        const bId = newId('br');
        execute(
          `INSERT INTO branches (id, organization_id, code, name, is_head_office, doc_prefix, status, created_at)
           VALUES (?, ?, 'HO-01', 'Head Office', 1, 'HO', 'ACTIVE', ?)`,
          [bId, orgId, now],
        );
        execute(
          `INSERT INTO warehouses (id, organization_id, branch_id, code, name, warehouse_type, status)
           VALUES (?, ?, ?, 'WH-01', 'Central Medical Store', 'MEDICAL_STORE', 'ACTIVE')`,
          [newId('wh'), orgId, bId],
        );
      }
      ensureStandardDepartmentsAndHeads(orgId);

      recordAudit({
        organizationId: orgId,
        userId,
        action: 'SYSTEM_BOOTSTRAP',
        entityType: 'ORGANIZATION',
        entityId: orgId,
        details: { seedSampleHospital: body.seedSampleHospital },
        ipAddress: req.ip,
      });

      return { orgId, userId };
    });

    const tokens = issueSessionTokens(result.userId, result.orgId);
    setRefreshCookie(res, tokens.refreshToken);
    const ctx = loadUserAuthContext(result.userId);

    res.status(201).json({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: ctx,
    });
  } catch (err) {
    next(err);
  }
});

// 3. Login
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post('/login', async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const user = queryOne<{
      id: string;
      organization_id: string;
      password_hash: string;
      status: string;
    }>(`SELECT id, organization_id, password_hash, status FROM users WHERE email = ?`, [
      body.email.toLowerCase(),
    ]);

    if (!user || user.status !== 'ACTIVE') {
      throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const valid = await bcrypt.compare(body.password, user.password_hash);
    if (!valid) {
      throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    }

    execute(`UPDATE users SET last_login_at = ? WHERE id = ?`, [nowIso(), user.id]);
    const tokens = issueSessionTokens(user.id, user.organization_id);
    setRefreshCookie(res, tokens.refreshToken);
    const ctx = loadUserAuthContext(user.id);

    recordAudit({
      organizationId: user.organization_id,
      userId: user.id,
      action: 'USER_LOGIN',
      entityType: 'USER',
      entityId: user.id,
      ipAddress: req.ip,
    });

    res.json({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: ctx,
    });
  } catch (err) {
    next(err);
  }
});

// 4. Refresh Token Rotation
router.post('/refresh', (req, res, next) => {
  try {
    const rawToken =
      (req.cookies?.opticare_rt as string | undefined) ||
      (typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined);

    if (!rawToken) {
      throw new AppError(401, 'Refresh token missing', 'UNAUTHORIZED');
    }

    const tokenHash = hashToken(rawToken);
    const record = queryOne<{
      id: string;
      user_id: string;
      expires_at: string;
      revoked_at: string | null;
    }>(`SELECT id, user_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = ?`, [tokenHash]);

    if (!record || record.revoked_at || new Date(record.expires_at).getTime() < Date.now()) {
      throw new AppError(401, 'Refresh token expired or revoked', 'UNAUTHORIZED');
    }

    const ctx = loadUserAuthContext(record.user_id);
    if (!ctx) {
      throw new AppError(401, 'User inactive', 'UNAUTHORIZED');
    }

    execute(`UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?`, [nowIso(), record.id]);
    const nextTokens = issueSessionTokens(ctx.userId, ctx.organizationId);
    setRefreshCookie(res, nextTokens.refreshToken);

    res.json({
      accessToken: nextTokens.accessToken,
      refreshToken: nextTokens.refreshToken,
      user: ctx,
    });
  } catch (err) {
    next(err);
  }
});

// 5. Logout
router.post('/logout', (req, res) => {
  const rawToken =
    (req.cookies?.opticare_rt as string | undefined) ||
    (typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined);
  if (rawToken) {
    execute(`UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ?`, [nowIso(), hashToken(rawToken)]);
  }
  res.clearCookie('opticare_rt', { path: '/api/auth', httpOnly: true, secure: true, sameSite: 'none', partitioned: true });
  res.json({ ok: true });
});

// 6. Current User Context
router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.auth });
});

// 7. Users & RBAC Management
router.get('/roles', requireAuth, requirePermission('roles:read', 'users:read'), (req, res) => {
  const roles = queryAll(
    `SELECT id, code, name, permissions_json FROM roles WHERE organization_id = ? ORDER BY name`,
    [req.auth!.organizationId],
  );
  res.json({ roles });
});

router.get('/users', requireAuth, requirePermission('users:read', 'roles:read'), (req, res) => {
  const users = queryAll<{
    id: string;
    email: string;
    full_name: string;
    role_code: string;
    is_super_admin: number;
    status: string;
    last_login_at: string | null;
    created_at: string;
  }>(
    `SELECT id, email, full_name, role_code, is_super_admin, status, last_login_at, created_at
     FROM users WHERE organization_id = ? ORDER BY created_at DESC`,
    [req.auth!.organizationId],
  );
  res.json({ users });
});

const createUserSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(2).max(160),
  password: z.string().min(8).max(100),
  roleCode: z.string().min(2).optional(),
  roleIds: z.array(z.string().min(2)).optional(),
  branchIds: z.array(z.string()).default([]),
  warehouseIds: z.array(z.string()).default([]),
  departmentIds: z.array(z.string()).default([]),
});

router.post('/users', requireAuth, requirePermission('users:create', 'users:manage', 'users:write'), async (req, res, next) => {
  try {
    const body = createUserSchema.parse(req.body);
    const orgId = req.auth!.organizationId;

    let assignedRoles: Array<{ id: string; code: string; name: string; permissions_json: string }> = [];
    if (body.roleIds && body.roleIds.length > 0) {
      const uniqueIds = Array.from(new Set(body.roleIds));
      const placeholders = uniqueIds.map(() => '?').join(', ');
      assignedRoles = queryAll<{ id: string; code: string; name: string; permissions_json: string }>(
        `SELECT id, code, name, permissions_json FROM roles WHERE organization_id = ? AND id IN (${placeholders})`,
        [orgId, ...uniqueIds],
      );
      if (assignedRoles.length !== uniqueIds.length) {
        throw new AppError(400, 'One or more selected roles are invalid for this organization', 'INVALID_ROLE');
      }
    } else if (body.roleCode) {
      const roleRow = queryOne<{ id: string; code: string; name: string; permissions_json: string }>(
        `SELECT id, code, name, permissions_json FROM roles WHERE organization_id = ? AND code = ?`,
        [orgId, body.roleCode],
      );
      if (!roleRow) throw new AppError(400, 'Invalid role code', 'INVALID_ROLE');
      assignedRoles = [roleRow];
    } else {
      throw new AppError(400, 'At least one role must be assigned to the staff member', 'INVALID_ROLE');
    }

    const assignsSuperAdmin = assignedRoles.some((r) => r.code === 'SUPER_ADMIN');
    if (assignsSuperAdmin && !req.auth!.isSuperAdmin) {
      throw new AppError(403, 'Only a Super Administrator can assign the Super Administrator role', 'FORBIDDEN');
    }

    // Prevent non-super-admins from assigning any role granting permissions they do not possess
    if (!req.auth!.isSuperAdmin && !req.auth!.permissions.includes('*')) {
      for (const r of assignedRoles) {
        const rp = queryAll<{ permission_code: string }>(
          `SELECT permission_code FROM role_permissions WHERE role_id = ?`,
          [r.id],
        ).map((x) => x.permission_code);
        const rolePerms =
          rp.length > 0
            ? rp
            : (() => {
                try {
                  return JSON.parse(r.permissions_json) as string[];
                } catch {
                  return [];
                }
              })();
        const disallowed = rolePerms.filter(
          (perm) => perm === '*' || !hasPermissionMatch(req.auth!.permissions, perm),
        );
        if (disallowed.length > 0) {
          throw new AppError(
            403,
            `You cannot assign role "${r.name}" because it grants permissions you do not hold`,
            'PRIVILEGE_ESCALATION_BLOCKED',
          );
        }
      }
    }

    const primaryRoleCode = assignedRoles[0].code;
    const passwordHash = await bcrypt.hash(body.password, 12);
    const userId = newId('usr');
    const now = nowIso();

    withTransaction(() => {
      execute(
        `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
        [userId, orgId, body.email.toLowerCase(), body.fullName, passwordHash, primaryRoleCode, assignsSuperAdmin ? 1 : 0, now],
      );

      for (const role of assignedRoles) {
        execute(
          `INSERT OR IGNORE INTO user_roles (user_id, role_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)`,
          [userId, role.id, req.auth!.userId, now],
        );
      }

      for (const bId of body.branchIds) {
        const b = queryOne<{ id: string }>(`SELECT id FROM branches WHERE id = ? AND organization_id = ?`, [bId, orgId]);
        if (!b) throw new AppError(403, 'Invalid branch assignment', 'FORBIDDEN');
        execute(`INSERT OR IGNORE INTO user_branch_access (user_id, branch_id) VALUES (?, ?)`, [userId, bId]);
      }

      for (const wId of body.warehouseIds) {
        const w = queryOne<{ id: string }>(`SELECT id FROM warehouses WHERE id = ? AND organization_id = ?`, [wId, orgId]);
        if (!w) throw new AppError(403, 'Invalid warehouse assignment', 'FORBIDDEN');
        execute(`INSERT OR IGNORE INTO user_warehouse_access (user_id, warehouse_id, can_issue, can_receive) VALUES (?, ?, 1, 1)`, [userId, wId]);
      }

      for (const dId of Array.from(new Set(body.departmentIds))) {
        const d = queryOne<{ id: string }>(`SELECT id FROM departments WHERE id = ? AND organization_id = ?`, [dId, orgId]);
        if (!d) throw new AppError(403, 'Invalid department assignment', 'FORBIDDEN');
        execute(
          `INSERT OR IGNORE INTO user_department_access (user_id, department_id, can_request, can_manage, assigned_by, assigned_at) VALUES (?, ?, 1, 0, ?, ?)`,
          [userId, dId, req.auth!.userId, now],
        );
      }

      recordAudit({
        organizationId: orgId,
        userId: req.auth!.userId,
        action: 'USER_CREATED',
        entityType: 'USER',
        entityId: userId,
        details: {
          roleCodes: assignedRoles.map((r) => r.code),
          email: body.email.toLowerCase(),
        },
        ipAddress: req.ip,
      });
    });

    res.status(201).json({
      id: userId,
      email: body.email.toLowerCase(),
      fullName: body.fullName,
      roleCode: primaryRoleCode,
      roleCodes: assignedRoles.map((r) => r.code),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/audit-logs', requireAuth, requirePermission('audit:read', 'roles:read', 'system_config:read'), (req, res) => {
  const logs = queryAll(
    `SELECT a.*, u.full_name AS actor_name
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.user_id
     WHERE a.organization_id = ?
     ORDER BY a.created_at DESC
     LIMIT 100`,
    [req.auth!.organizationId],
  );
  res.json({ logs });
});

export default router;
