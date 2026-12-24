import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { execute, newId, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { assertBranchAccess, requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { hasPermissionMatch } from '../rbac/permissions.ts';

const router = Router();
router.use(requireAuth);

router.get('/summary', (req, res) => {
  const orgId = req.auth!.organizationId;
  const organization = queryOne(`SELECT * FROM organizations WHERE id = ?`, [orgId]);
  const branches = queryAll(
    `SELECT * FROM branches WHERE organization_id = ? ORDER BY is_head_office DESC, name`,
    [orgId],
  ).filter((b: Record<string, unknown>) => req.auth!.isSuperAdmin || req.auth!.allowedBranchIds.includes(String(b.id)));

  const departments = queryAll(
    `SELECT d.*, b.name AS branch_name FROM departments d JOIN branches b ON b.id = d.branch_id WHERE d.organization_id = ? ORDER BY b.name, d.name`,
    [orgId],
  ).filter((d: Record<string, unknown>) => {
    if (req.auth!.isSuperAdmin) return true;
    if (!req.auth!.allowedBranchIds.includes(String(d.branch_id))) return false;
    if (!req.auth!.hasOrgWideDepartmentAccess && !req.auth!.allowedDepartmentIds.includes(String(d.id))) return false;
    return true;
  });

  const businessUnits = queryAll(
    `SELECT bu.*, b.name AS branch_name FROM business_units bu JOIN branches b ON b.id = bu.branch_id WHERE bu.organization_id = ? ORDER BY b.name, bu.name`,
    [orgId],
  ).filter((bu: Record<string, unknown>) => req.auth!.isSuperAdmin || req.auth!.allowedBranchIds.includes(String(bu.branch_id)));

  const warehouses = queryAll(
    `SELECT w.*, b.name AS branch_name, b.code AS branch_code
     FROM warehouses w JOIN branches b ON b.id = w.branch_id
     WHERE w.organization_id = ? ORDER BY b.name, w.name`,
    [orgId],
  ).filter((w: Record<string, unknown>) => req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(w.id)));

  res.json({ organization, branches, departments, businessUnits, warehouses });
});

const createBranchSchema = z.object({
  code: z.string().min(2).max(24),
  name: z.string().min(3).max(160),
  docPrefix: z.string().min(2).max(8),
  isHeadOffice: z.boolean().default(false),
  managerName: z.string().optional(),
  address: z.string().optional(),
  phone: z.string().optional(),
});

router.post('/branches', requirePermission('org:write'), (req, res, next) => {
  try {
    const body = createBranchSchema.parse(req.body);
    const id = newId('br');
    execute(
      `INSERT INTO branches (id, organization_id, code, name, is_head_office, doc_prefix, manager_name, address, phone, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
      [
        id,
        req.auth!.organizationId,
        body.code.toUpperCase(),
        body.name,
        body.isHeadOffice ? 1 : 0,
        body.docPrefix.toUpperCase(),
        body.managerName ?? null,
        body.address ?? null,
        body.phone ?? null,
        nowIso(),
      ],
    );
    recordAudit({
      organizationId: req.auth!.organizationId,
      branchId: id,
      userId: req.auth!.userId,
      action: 'BRANCH_CREATED',
      entityType: 'BRANCH',
      entityId: id,
      details: { code: body.code, name: body.name },
    });
    res.status(201).json({ id, ...body });
  } catch (err) {
    next(err);
  }
});

const DEPT_READ_PERMS = ['system_config:read', 'departments:read', 'stock_requests:read', 'org:read'] as const;
const DEPT_ADMIN_PERMS = [
  'org:write',
  'system_config:manage',
  'system_config:create',
  'system_config:update',
  'system_config:delete',
  'company_settings:manage',
] as const;

interface DepartmentRefCounts {
  stock_request_count: number;
  requisition_count: number;
  stock_balance_count: number;
  stock_batch_count: number;
  stock_ledger_count: number;
  transfer_count: number;
  adjustment_count: number;
  stock_count_count: number;
  assigned_user_count: number;
  total_reference_count: number;
  can_delete: boolean;
}

function getDepartmentRefCounts(orgId: string, deptId: string): DepartmentRefCounts {
  const count = (sql: string, params: string[]) =>
    queryOne<{ cnt: number }>(sql, params)?.cnt ?? 0;

  const stock_request_count = count(
    `SELECT COUNT(*) AS cnt FROM stock_item_requests WHERE organization_id = ? AND department_id = ?`,
    [orgId, deptId],
  );
  const requisition_count = count(
    `SELECT COUNT(*) AS cnt FROM department_requisitions WHERE organization_id = ? AND department_id = ?`,
    [orgId, deptId],
  );
  const stock_balance_count = count(
    `SELECT COUNT(*) AS cnt FROM department_stock_balances WHERE organization_id = ? AND department_id = ?`,
    [orgId, deptId],
  );
  const stock_batch_count = count(
    `SELECT COUNT(*) AS cnt FROM department_stock_batches WHERE organization_id = ? AND department_id = ?`,
    [orgId, deptId],
  );
  const stock_ledger_count = count(
    `SELECT COUNT(*) AS cnt FROM department_stock_ledger WHERE organization_id = ? AND department_id = ?`,
    [orgId, deptId],
  );
  const transfer_count = count(
    `SELECT COUNT(*) AS cnt FROM department_transfers WHERE organization_id = ? AND (from_department_id = ? OR to_department_id = ?)`,
    [orgId, deptId, deptId],
  );
  const adjustment_count = count(
    `SELECT COUNT(*) AS cnt FROM department_stock_adjustments WHERE organization_id = ? AND department_id = ?`,
    [orgId, deptId],
  );
  const stock_count_count = count(
    `SELECT COUNT(*) AS cnt FROM department_stock_counts WHERE organization_id = ? AND department_id = ?`,
    [orgId, deptId],
  );
  const assigned_user_count = count(
    `SELECT COUNT(*) AS cnt FROM user_department_access uda
     JOIN users u ON u.id = uda.user_id
     WHERE u.organization_id = ? AND uda.department_id = ?`,
    [orgId, deptId],
  );

  const total_reference_count =
    stock_request_count +
    requisition_count +
    stock_balance_count +
    stock_batch_count +
    stock_ledger_count +
    transfer_count +
    adjustment_count +
    stock_count_count +
    assigned_user_count;

  return {
    stock_request_count,
    requisition_count,
    stock_balance_count,
    stock_batch_count,
    stock_ledger_count,
    transfer_count,
    adjustment_count,
    stock_count_count,
    assigned_user_count,
    total_reference_count,
    can_delete: total_reference_count === 0,
  };
}

function attachHeadMetadata(orgId: string, row: Record<string, unknown>) {
  const headUserId = typeof row.head_user_id === 'string' && row.head_user_id ? row.head_user_id : null;
  if (!headUserId) {
    return {
      ...row,
      head_user_id: null,
      head_full_name: null,
      head_email: null,
      head_role_code: null,
      head_status: null,
      head_password_set: false,
      head_role_ids: [] as string[],
      head_role_names: [] as string[],
    };
  }
  const head = queryOne<{
    id: string;
    full_name: string;
    email: string;
    role_code: string;
    status: string;
    password_hash: string;
  }>(
    `SELECT id, full_name, email, role_code, status, password_hash FROM users WHERE id = ? AND organization_id = ?`,
    [headUserId, orgId],
  );
  if (!head) {
    return {
      ...row,
      head_user_id: null,
      head_full_name: null,
      head_email: null,
      head_role_code: null,
      head_status: null,
      head_password_set: false,
      head_role_ids: [] as string[],
      head_role_names: [] as string[],
    };
  }
  let roles = queryAll<{ id: string; name: string }>(
    `SELECT r.id, r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND r.organization_id = ? ORDER BY r.name ASC`,
    [head.id, orgId],
  );
  if (roles.length === 0) {
    const fallback = queryOne<{ id: string; name: string }>(
      `SELECT id, name FROM roles WHERE organization_id = ? AND code = ?`,
      [orgId, head.role_code],
    );
    if (fallback) roles = [fallback];
  }
  return {
    ...row,
    head_user_id: head.id,
    head_full_name: head.full_name,
    head_email: head.email,
    head_role_code: head.role_code,
    head_status: head.status,
    head_password_set: typeof head.password_hash === 'string' && head.password_hash.startsWith('$2'),
    head_role_ids: roles.map((r) => r.id),
    head_role_names: roles.map((r) => r.name),
  };
}

function loadEnrichedDepartment(orgId: string, deptId: string) {
  const row = queryOne<Record<string, unknown>>(
    `SELECT d.*, b.name AS branch_name, b.code AS branch_code
     FROM departments d
     JOIN branches b ON b.id = d.branch_id
     WHERE d.id = ? AND d.organization_id = ?`,
    [deptId, orgId],
  );
  if (!row) return null;
  const refs = getDepartmentRefCounts(orgId, deptId);
  return attachHeadMetadata(orgId, { ...row, ...refs });
}

router.get('/departments', requirePermission(...DEPT_READ_PERMS), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const branchId = typeof req.query.branchId === 'string' && req.query.branchId.trim() ? req.query.branchId.trim() : '';
    const status = typeof req.query.status === 'string' && req.query.status.trim() ? req.query.status.trim().toUpperCase() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    if (branchId) assertBranchAccess(req.auth!, branchId);

    const conditions = ['d.organization_id = ?'];
    const params: string[] = [orgId];
    if (branchId) {
      conditions.push('d.branch_id = ?');
      params.push(branchId);
    }
    if (status && status !== 'ALL') {
      conditions.push('UPPER(d.status) = ?');
      params.push(status);
    }

    let rows = queryAll<Record<string, unknown>>(
      `SELECT d.*, b.name AS branch_name, b.code AS branch_code
       FROM departments d
       JOIN branches b ON b.id = d.branch_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY b.is_head_office DESC, b.name ASC, d.name ASC`,
      params,
    ).filter((d) => {
      if (req.auth!.isSuperAdmin) return true;
      if (!req.auth!.allowedBranchIds.includes(String(d.branch_id))) return false;
      if (!req.auth!.hasOrgWideDepartmentAccess && !req.auth!.allowedDepartmentIds.includes(String(d.id))) return false;
      return true;
    });

    if (search) {
      rows = rows.filter((d) => {
        const code = String(d.code || '').toLowerCase();
        const name = String(d.name || '').toLowerCase();
        const type = String(d.dept_type || '').toLowerCase();
        const cc = String(d.cost_center_code || '').toLowerCase();
        const branch = String(d.branch_name || '').toLowerCase();
        return code.includes(search) || name.includes(search) || type.includes(search) || cc.includes(search) || branch.includes(search);
      });
    }

    const departments = rows.map((d) =>
      attachHeadMetadata(orgId, {
        ...d,
        ...getDepartmentRefCounts(orgId, String(d.id)),
      }),
    );

    res.json({ departments });
  } catch (err) {
    next(err);
  }
});

const createDeptSchema = z.object({
  branchId: z.string().trim().min(3, 'Branch is required'),
  code: z
    .string()
    .trim()
    .min(2, 'Department code must be at least 2 characters')
    .max(24, 'Department code must be 24 characters or fewer')
    .regex(/^[A-Za-z0-9_-]+$/, 'Code can only contain letters, numbers, hyphens, and underscores'),
  name: z.string().trim().min(2, 'Department name must be at least 2 characters').max(120),
  deptType: z.string().trim().min(2, 'Department type is required').max(40),
  costCenterCode: z
    .string()
    .trim()
    .max(40)
    .optional()
    .nullable()
    .transform((v) => (v === '' ? null : v ?? null)),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional().default('ACTIVE'),
});

const updateDeptSchema = z.object({
  branchId: z.string().trim().min(3).optional(),
  code: z
    .string()
    .trim()
    .min(2, 'Department code must be at least 2 characters')
    .max(24, 'Department code must be 24 characters or fewer')
    .regex(/^[A-Za-z0-9_-]+$/, 'Code can only contain letters, numbers, hyphens, and underscores'),
  name: z.string().trim().min(2, 'Department name must be at least 2 characters').max(120),
  deptType: z.string().trim().min(2, 'Department type is required').max(40),
  costCenterCode: z
    .string()
    .trim()
    .max(40)
    .optional()
    .nullable()
    .transform((v) => (v === '' ? null : v ?? null)),
  status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
});

router.post('/departments', requirePermission(...DEPT_ADMIN_PERMS), (req, res, next) => {
  try {
    const body = createDeptSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    assertBranchAccess(req.auth!, body.branchId);

    const normalizedCode = body.code.toUpperCase();
    const dup = queryOne<{ id: string }>(
      `SELECT id FROM departments WHERE branch_id = ? AND UPPER(code) = ?`,
      [body.branchId, normalizedCode],
    );
    if (dup) {
      throw new AppError(
        409,
        `Department code "${normalizedCode}" already exists in this branch.`,
        'DUPLICATE_DEPARTMENT_CODE',
      );
    }

    const id = newId('dept');
    execute(
      `INSERT INTO departments (id, organization_id, branch_id, code, name, dept_type, cost_center_code, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, orgId, body.branchId, normalizedCode, body.name, body.deptType.toUpperCase(), body.costCenterCode, body.status],
    );

    recordAudit({
      organizationId: orgId,
      branchId: body.branchId,
      userId: req.auth!.userId,
      action: 'DEPARTMENT_CREATED',
      entityType: 'DEPARTMENT',
      entityId: id,
      details: { code: normalizedCode, name: body.name, deptType: body.deptType.toUpperCase(), status: body.status },
      ipAddress: req.ip,
    });

    const department = loadEnrichedDepartment(orgId, id);
    res.status(201).json({ id, department, ...body, code: normalizedCode });
  } catch (err) {
    next(err);
  }
});

router.put('/departments/:id', requirePermission(...DEPT_ADMIN_PERMS), (req, res, next) => {
  try {
    const id = String(req.params.id);
    const orgId = req.auth!.organizationId;
    const existing = queryOne<{
      id: string;
      branch_id: string;
      code: string;
      name: string;
      dept_type: string;
      cost_center_code: string | null;
      status: string;
    }>(`SELECT * FROM departments WHERE id = ? AND organization_id = ?`, [id, orgId]);

    if (!existing) {
      throw new AppError(404, 'Department not found in your organization', 'DEPT_NOT_FOUND');
    }
    assertBranchAccess(req.auth!, existing.branch_id);

    const body = updateDeptSchema.parse(req.body);
    const targetBranchId = body.branchId || existing.branch_id;
    assertBranchAccess(req.auth!, targetBranchId);

    if (targetBranchId !== existing.branch_id) {
      const refs = getDepartmentRefCounts(orgId, id);
      if (refs.total_reference_count - refs.assigned_user_count > 0) {
        throw new AppError(
          409,
          'Cannot move a department to another branch once it has linked requests, stock balances, or transactions.',
          'DEPARTMENT_BRANCH_LOCKED',
        );
      }
    }

    const normalizedCode = body.code.toUpperCase();
    const dup = queryOne<{ id: string }>(
      `SELECT id FROM departments WHERE branch_id = ? AND UPPER(code) = ? AND id != ?`,
      [targetBranchId, normalizedCode, id],
    );
    if (dup) {
      throw new AppError(
        409,
        `Department code "${normalizedCode}" already exists in this branch.`,
        'DUPLICATE_DEPARTMENT_CODE',
      );
    }

    const normalizedType = body.deptType.toUpperCase();
    const changedFields: string[] = [];
    if (existing.branch_id !== targetBranchId) changedFields.push('branchId');
    if (existing.code !== normalizedCode) changedFields.push('code');
    if (existing.name !== body.name) changedFields.push('name');
    if (existing.dept_type !== normalizedType) changedFields.push('deptType');
    if ((existing.cost_center_code ?? null) !== body.costCenterCode) changedFields.push('costCenterCode');
    if (existing.status !== body.status) changedFields.push('status');

    execute(
      `UPDATE departments
       SET branch_id = ?, code = ?, name = ?, dept_type = ?, cost_center_code = ?, status = ?
       WHERE id = ? AND organization_id = ?`,
      [targetBranchId, normalizedCode, body.name, normalizedType, body.costCenterCode, body.status, id, orgId],
    );

    // Reflect updated department name on DRAFT stock item requests while keeping submitted/approved/issued snapshots immutable.
    if (existing.name !== body.name) {
      execute(
        `UPDATE stock_item_requests
         SET department_name = ?, updated_at = ?
         WHERE organization_id = ? AND department_id = ? AND status = 'DRAFT'`,
        [body.name, nowIso(), orgId, id],
      );
    }

    recordAudit({
      organizationId: orgId,
      branchId: targetBranchId,
      userId: req.auth!.userId,
      action: 'DEPARTMENT_UPDATED',
      entityType: 'DEPARTMENT',
      entityId: id,
      details: { previousName: existing.name, newName: body.name, code: normalizedCode, status: body.status, changedFields },
      ipAddress: req.ip,
    });

    const department = loadEnrichedDepartment(orgId, id);
    res.json({ ok: true, department });
  } catch (err) {
    next(err);
  }
});

router.delete('/departments/:id', requirePermission(...DEPT_ADMIN_PERMS), (req, res, next) => {
  try {
    const id = String(req.params.id);
    const orgId = req.auth!.organizationId;
    const existing = queryOne<{ id: string; branch_id: string; code: string; name: string }>(
      `SELECT id, branch_id, code, name FROM departments WHERE id = ? AND organization_id = ?`,
      [id, orgId],
    );

    if (!existing) {
      throw new AppError(404, 'Department not found in your organization', 'DEPT_NOT_FOUND');
    }
    assertBranchAccess(req.auth!, existing.branch_id);

    const refs = getDepartmentRefCounts(orgId, id);
    if (!refs.can_delete) {
      const reasons: string[] = [];
      if (refs.stock_request_count > 0) reasons.push(`${refs.stock_request_count} stock item request(s)`);
      if (refs.requisition_count > 0) reasons.push(`${refs.requisition_count} department requisition(s)`);
      const invCount =
        refs.stock_balance_count +
        refs.stock_batch_count +
        refs.stock_ledger_count +
        refs.transfer_count +
        refs.adjustment_count +
        refs.stock_count_count;
      if (invCount > 0) reasons.push(`${invCount} inventory/transaction record(s)`);
      if (refs.assigned_user_count > 0) reasons.push(`${refs.assigned_user_count} assigned user(s)`);

      throw new AppError(
        409,
        `Cannot delete "${existing.name}" because it has linked ${reasons.join(', ')}. Set its status to INACTIVE instead to preserve historical records.`,
        'DEPARTMENT_IN_USE',
      );
    }

    execute(`DELETE FROM departments WHERE id = ? AND organization_id = ?`, [id, orgId]);

    recordAudit({
      organizationId: orgId,
      branchId: existing.branch_id,
      userId: req.auth!.userId,
      action: 'DEPARTMENT_DELETED',
      entityType: 'DEPARTMENT',
      entityId: id,
      details: { code: existing.code, name: existing.name },
      ipAddress: req.ip,
    });

    res.json({ ok: true, id });
  } catch (err) {
    next(err);
  }
});

const assignDeptHeadSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('CREATE'),
    fullName: z.string().trim().min(2, 'Full name is required').max(160),
    email: z.string().trim().email('Valid email address is required'),
    password: z.string().min(8, 'Password must be at least 8 characters').max(100),
    roleIds: z.array(z.string().min(2)).optional(),
    warehouseIds: z.array(z.string().min(2)).optional(),
    exclusiveDepartment: z.boolean().optional().default(true),
  }),
  z.object({
    mode: z.literal('ASSIGN'),
    userId: z.string().trim().min(3, 'Please select a user account'),
    fullName: z.string().trim().min(2).max(160).optional(),
    email: z.string().trim().email().optional(),
    password: z.string().min(8, 'Password must be at least 8 characters').max(100).optional(),
    roleIds: z.array(z.string().min(2)).optional(),
    warehouseIds: z.array(z.string().min(2)).optional(),
    exclusiveDepartment: z.boolean().optional().default(true),
  }),
]);

router.put('/departments/:id/head', requirePermission(...DEPT_ADMIN_PERMS), async (req, res, next) => {
  try {
    const deptId = String(req.params.id);
    const orgId = req.auth!.organizationId;
    const dept = queryOne<{
      id: string;
      branch_id: string;
      code: string;
      name: string;
      head_user_id: string | null;
    }>(`SELECT id, branch_id, code, name, head_user_id FROM departments WHERE id = ? AND organization_id = ?`, [
      deptId,
      orgId,
    ]);
    if (!dept) {
      throw new AppError(404, 'Department not found in your organization', 'DEPT_NOT_FOUND');
    }
    assertBranchAccess(req.auth!, dept.branch_id);

    const body = assignDeptHeadSchema.parse(req.body);
    const now = nowIso();

    // Resolve desired roles (default to DEPARTMENT_HEAD if omitted)
    const resolveRoleRows = (roleIds?: string[]) => {
      if (roleIds && roleIds.length > 0) {
        const unique = Array.from(new Set(roleIds));
        const rows = queryAll<{ id: string; code: string; name: string }>(
          `SELECT id, code, name FROM roles WHERE organization_id = ? AND id IN (${unique.map(() => '?').join(',')})`,
          [orgId, ...unique],
        );
        if (rows.length !== unique.length) {
          throw new AppError(400, 'One or more selected roles are invalid for this organization', 'INVALID_ROLE');
        }
        return rows;
      }
      const def = queryOne<{ id: string; code: string; name: string }>(
        `SELECT id, code, name FROM roles WHERE organization_id = ? AND code = 'DEPARTMENT_HEAD'`,
        [orgId],
      );
      if (!def) {
        throw new AppError(400, 'DEPARTMENT_HEAD role is missing; please select at least one role', 'INVALID_ROLE');
      }
      return [def];
    };

    const assertCanAssignRoles = (assigned: Array<{ id: string; code: string; name: string }>) => {
      if (req.auth!.isSuperAdmin || req.auth!.permissions.includes('*')) return;
      for (const r of assigned) {
        const rp = queryAll<{ permission_code: string }>(
          `SELECT permission_code FROM role_permissions WHERE role_id = ?`,
          [r.id],
        ).map((x) => x.permission_code);
        const rolePerms =
          rp.length > 0
            ? rp
            : (() => {
                const row = queryOne<{ permissions_json: string }>(
                  `SELECT permissions_json FROM roles WHERE id = ?`,
                  [r.id],
                );
                try {
                  return row ? (JSON.parse(row.permissions_json) as string[]) : [];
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
    };

    const passwordHash = body.password ? await bcrypt.hash(body.password, 12) : null;

    const assignedUserId = withTransaction(() => {
      let targetUserId: string;
      let previousHeadId = dept.head_user_id;
      let roleRows: Array<{ id: string; code: string; name: string }> = [];

      if (body.mode === 'CREATE') {
        const emailLower = body.email.toLowerCase();
        const emailTaken = queryOne<{ id: string }>(`SELECT id FROM users WHERE LOWER(email) = ?`, [emailLower]);
        if (emailTaken) {
          throw new AppError(409, `An account with email "${emailLower}" already exists.`, 'EMAIL_EXISTS');
        }
        roleRows = resolveRoleRows(body.roleIds);
        const willBeSuperAdmin = roleRows.some((r) => r.code === 'SUPER_ADMIN');
        if (willBeSuperAdmin && !req.auth!.isSuperAdmin) {
          throw new AppError(403, 'Only a Super Administrator can assign the Super Administrator role', 'FORBIDDEN');
        }
        assertCanAssignRoles(roleRows);
        const primaryRole = roleRows.find((r) => r.code === 'DEPARTMENT_HEAD') || roleRows[0];
        targetUserId = newId('usr');
        execute(
          `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
          [targetUserId, orgId, emailLower, body.fullName, passwordHash!, primaryRole.code, willBeSuperAdmin ? 1 : 0, now],
        );
        for (const r of roleRows) {
          execute(
            `INSERT OR IGNORE INTO user_roles (user_id, role_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)`,
            [targetUserId, r.id, req.auth!.userId, now],
          );
        }
      } else {
        const targetUser = queryOne<{ id: string; email: string; full_name: string; is_super_admin: number }>(
          `SELECT id, email, full_name, is_super_admin FROM users WHERE id = ? AND organization_id = ?`,
          [body.userId, orgId],
        );
        if (!targetUser) {
          throw new AppError(404, 'Selected user account not found in your organization', 'USER_NOT_FOUND');
        }
        targetUserId = targetUser.id;

        if (body.email && body.email.toLowerCase() !== targetUser.email.toLowerCase()) {
          const emailTaken = queryOne<{ id: string }>(
            `SELECT id FROM users WHERE LOWER(email) = ? AND id != ?`,
            [body.email.toLowerCase(), targetUserId],
          );
          if (emailTaken) {
            throw new AppError(409, `An account with email "${body.email.toLowerCase()}" already exists.`, 'EMAIL_EXISTS');
          }
          execute(`UPDATE users SET email = ? WHERE id = ? AND organization_id = ?`, [
            body.email.toLowerCase(),
            targetUserId,
            orgId,
          ]);
        }

        if (body.fullName) {
          execute(`UPDATE users SET full_name = ? WHERE id = ? AND organization_id = ?`, [
            body.fullName,
            targetUserId,
            orgId,
          ]);
        }

        if (passwordHash) {
          execute(`UPDATE users SET password_hash = ? WHERE id = ? AND organization_id = ?`, [
            passwordHash,
            targetUserId,
            orgId,
          ]);
          execute(`UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`, [
            now,
            targetUserId,
          ]);
        }

        if (body.roleIds && body.roleIds.length > 0) {
          roleRows = resolveRoleRows(body.roleIds);
          const willBeSuperAdmin = roleRows.some((r) => r.code === 'SUPER_ADMIN');
          if (willBeSuperAdmin && targetUser.is_super_admin !== 1 && !req.auth!.isSuperAdmin) {
            throw new AppError(403, 'Only a Super Administrator can grant the Super Administrator role', 'FORBIDDEN');
          }
          assertCanAssignRoles(roleRows);
          if (targetUser.is_super_admin === 1 && !willBeSuperAdmin) {
            const cnt = queryOne<{ cnt: number }>(
              `SELECT COUNT(*) AS cnt FROM users WHERE organization_id = ? AND is_super_admin = 1 AND status = 'ACTIVE'`,
              [orgId],
            );
            if ((cnt?.cnt ?? 0) <= 1) {
              throw new AppError(400, 'Cannot remove Super Administrator access from the last active administrator', 'LAST_ADMIN_PROTECTED');
            }
          }
          const primaryRole = roleRows.find((r) => r.code === 'DEPARTMENT_HEAD') || roleRows[0];
          execute(`DELETE FROM user_roles WHERE user_id = ?`, [targetUserId]);
          for (const r of roleRows) {
            execute(
              `INSERT INTO user_roles (user_id, role_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)`,
              [targetUserId, r.id, req.auth!.userId, now],
            );
          }
          execute(`UPDATE users SET role_code = ?, is_super_admin = ? WHERE id = ? AND organization_id = ?`, [
            primaryRole.code,
            willBeSuperAdmin ? 1 : 0,
            targetUserId,
            orgId,
          ]);
        }
      }

      // Demote previous head's management flag for this department if replaced
      if (previousHeadId && previousHeadId !== targetUserId) {
        execute(
          `UPDATE user_department_access SET can_manage = 0 WHERE user_id = ? AND department_id = ?`,
          [previousHeadId, deptId],
        );
      }

      // Ensure branch scope includes the department's branch
      execute(`INSERT OR IGNORE INTO user_branch_access (user_id, branch_id) VALUES (?, ?)`, [
        targetUserId,
        dept.branch_id,
      ]);

      // Optional warehouse scope update
      if (body.warehouseIds) {
        execute(`DELETE FROM user_warehouse_access WHERE user_id = ?`, [targetUserId]);
        for (const wId of Array.from(new Set(body.warehouseIds))) {
          const validW = queryOne<{ id: string }>(
            `SELECT id FROM warehouses WHERE id = ? AND organization_id = ?`,
            [wId, orgId],
          );
          if (validW) {
            execute(
              `INSERT OR IGNORE INTO user_warehouse_access (user_id, warehouse_id, can_issue, can_receive) VALUES (?, ?, 1, 1)`,
              [targetUserId, wId],
            );
          }
        }
      }

      // Confine to this department if exclusiveDepartment is enabled
      if (body.exclusiveDepartment) {
        execute(`DELETE FROM user_department_access WHERE user_id = ? AND department_id != ?`, [
          targetUserId,
          deptId,
        ]);
        // Clear head_user_id on any other department previously headed by this user
        execute(
          `UPDATE departments SET head_user_id = NULL WHERE organization_id = ? AND head_user_id = ? AND id != ?`,
          [orgId, targetUserId, deptId],
        );
      }

      execute(
        `INSERT INTO user_department_access (user_id, department_id, can_request, can_manage, assigned_by, assigned_at)
         VALUES (?, ?, 1, 1, ?, ?)
         ON CONFLICT(user_id, department_id) DO UPDATE SET can_request = 1, can_manage = 1, assigned_by = excluded.assigned_by, assigned_at = excluded.assigned_at`,
        [targetUserId, deptId, req.auth!.userId, now],
      );

      execute(`UPDATE departments SET head_user_id = ? WHERE id = ? AND organization_id = ?`, [
        targetUserId,
        deptId,
        orgId,
      ]);

      recordAudit({
        organizationId: orgId,
        branchId: dept.branch_id,
        userId: req.auth!.userId,
        action: 'DEPARTMENT_HEAD_ASSIGNED',
        entityType: 'DEPARTMENT',
        entityId: deptId,
        details: {
          mode: body.mode,
          departmentCode: dept.code,
          departmentName: dept.name,
          headUserId: targetUserId,
          previousHeadId: previousHeadId || null,
          exclusiveDepartment: body.exclusiveDepartment,
          passwordUpdated: Boolean(passwordHash),
          roleCodes: roleRows.length ? roleRows.map((r) => r.code) : undefined,
        },
        ipAddress: req.ip,
      });

      return targetUserId;
    });

    const department = loadEnrichedDepartment(orgId, deptId);
    res.json({ ok: true, headUserId: assignedUserId, department });
  } catch (err) {
    next(err);
  }
});

router.delete('/departments/:id/head', requirePermission(...DEPT_ADMIN_PERMS), (req, res, next) => {
  try {
    const deptId = String(req.params.id);
    const orgId = req.auth!.organizationId;
    const dept = queryOne<{ id: string; branch_id: string; code: string; name: string; head_user_id: string | null }>(
      `SELECT id, branch_id, code, name, head_user_id FROM departments WHERE id = ? AND organization_id = ?`,
      [deptId, orgId],
    );
    if (!dept) {
      throw new AppError(404, 'Department not found in your organization', 'DEPT_NOT_FOUND');
    }
    assertBranchAccess(req.auth!, dept.branch_id);

    withTransaction(() => {
      if (dept.head_user_id) {
        execute(`UPDATE user_department_access SET can_manage = 0 WHERE user_id = ? AND department_id = ?`, [
          dept.head_user_id,
          deptId,
        ]);
      }
      execute(`UPDATE departments SET head_user_id = NULL WHERE id = ? AND organization_id = ?`, [deptId, orgId]);
      recordAudit({
        organizationId: orgId,
        branchId: dept.branch_id,
        userId: req.auth!.userId,
        action: 'DEPARTMENT_HEAD_UNASSIGNED',
        entityType: 'DEPARTMENT',
        entityId: deptId,
        details: { departmentCode: dept.code, previousHeadId: dept.head_user_id },
        ipAddress: req.ip,
      });
    });

    const department = loadEnrichedDepartment(orgId, deptId);
    res.json({ ok: true, department });
  } catch (err) {
    next(err);
  }
});

const createBuSchema = z.object({
  branchId: z.string().min(3),
  code: z.string().min(2).max(24),
  name: z.string().min(2).max(120),
  unitType: z.string().min(2).max(40),
});

router.post('/business-units', requirePermission('org:write'), (req, res, next) => {
  try {
    const body = createBuSchema.parse(req.body);
    assertBranchAccess(req.auth!, body.branchId);
    const id = newId('bu');
    execute(
      `INSERT INTO business_units (id, organization_id, branch_id, code, name, unit_type, status)
       VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      [id, req.auth!.organizationId, body.branchId, body.code.toUpperCase(), body.name, body.unitType],
    );
    res.status(201).json({ id, ...body });
  } catch (err) {
    next(err);
  }
});

const LOGO_DATA_URL_REGEX = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i;
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

function validateLogoDataUrl(val: string | null | undefined): string | null | undefined {
  if (val === undefined) return undefined;
  if (val === null || val.trim() === '') return null;
  const trimmed = val.trim();
  const match = LOGO_DATA_URL_REGEX.exec(trimmed);
  if (!match) {
    throw new AppError(400, 'Logo must be a valid PNG, JPEG, or WebP image (SVG/HTML are not allowed).', 'INVALID_LOGO_FORMAT');
  }
  const base64Body = match[2];
  const byteLength = Buffer.byteLength(base64Body, 'base64');
  if (byteLength > MAX_LOGO_BYTES) {
    throw new AppError(400, 'Logo file size must not exceed 2 MB.', 'LOGO_TOO_LARGE');
  }
  return trimmed;
}

const optionalTrimmed = (max: number) =>
  z.string().trim().max(max).optional().nullable().transform((v) => (v === '' ? null : v ?? null));

const updateOrgSchema = z.object({
  name: z.string().trim().min(2, 'Company name must be at least 2 characters').max(160),
  currency: z.string().trim().min(3).max(8).regex(/^[A-Z]{3,8}$/, 'Currency must be a 3-8 letter ISO code (e.g., USD, ETB)'),
  costingMethod: z.enum(['FEFO_WEIGHTED_AVG', 'FIFO', 'WEIGHTED_AVG']),
  tin: optionalTrimmed(80),
  taxId: optionalTrimmed(80),
  vatNumber: optionalTrimmed(80),
  phone: optionalTrimmed(60),
  email: z
    .string()
    .trim()
    .max(160)
    .optional()
    .nullable()
    .refine((v) => !v || z.string().email().safeParse(v).success, 'Please provide a valid email address')
    .transform((v) => (v === '' ? null : v ?? null)),
  website: z
    .string()
    .trim()
    .max(255)
    .optional()
    .nullable()
    .refine((v) => !v || /^https?:\/\/.+/i.test(v), 'Website must start with http:// or https://')
    .transform((v) => (v === '' ? null : v ?? null)),
  address: optionalTrimmed(400),
  logoDataUrl: z.string().optional().nullable(),
});

router.get('/company-settings', requirePermission('company_settings:read', 'company_settings:manage', 'org:read'), (req, res) => {
  const organization = queryOne(`SELECT * FROM organizations WHERE id = ?`, [req.auth!.organizationId]);
  res.json({ organization });
});

function handleUpdateOrganization(req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) {
  try {
    const body = updateOrgSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const existing = queryOne<Record<string, unknown>>(`SELECT * FROM organizations WHERE id = ?`, [orgId]);
    if (!existing) {
      throw new AppError(404, 'Organization not found', 'NOT_FOUND');
    }

    const validatedLogo = validateLogoDataUrl(body.logoDataUrl);
    const existingLogo = typeof existing.logo_data_url === 'string' ? existing.logo_data_url : null;
    const nextLogo: string | null = validatedLogo === undefined ? existingLogo : validatedLogo;
    const effectiveTin = body.tin ?? body.taxId ?? null;
    const effectiveTaxId = body.taxId ?? body.tin ?? null;
    const now = nowIso();

    execute(
      `UPDATE organizations
       SET name = ?, currency = ?, costing_method = ?, tin = ?, tax_id = ?, vat_number = ?,
           phone = ?, email = ?, website = ?, address = ?, logo_data_url = ?, updated_at = ?
       WHERE id = ?`,
      [
        body.name,
        body.currency.toUpperCase(),
        body.costingMethod,
        effectiveTin,
        effectiveTaxId,
        body.vatNumber,
        body.phone,
        body.email,
        body.website,
        body.address,
        nextLogo,
        now,
        orgId,
      ],
    );

    const changedFields: string[] = [];
    if (existing.name !== body.name) changedFields.push('name');
    if (existing.currency !== body.currency.toUpperCase()) changedFields.push('currency');
    if (existing.costing_method !== body.costingMethod) changedFields.push('costingMethod');
    if ((existing.tin ?? null) !== effectiveTin) changedFields.push('tin');
    if ((existing.vat_number ?? null) !== body.vatNumber) changedFields.push('vatNumber');
    if ((existing.phone ?? null) !== body.phone) changedFields.push('phone');
    if ((existing.email ?? null) !== body.email) changedFields.push('email');
    if ((existing.website ?? null) !== body.website) changedFields.push('website');
    if ((existing.address ?? null) !== body.address) changedFields.push('address');
    if (validatedLogo !== undefined && (existing.logo_data_url ?? null) !== nextLogo) {
      changedFields.push(nextLogo ? 'logoUpdated' : 'logoRemoved');
    }

    recordAudit({
      organizationId: orgId,
      userId: req.auth!.userId,
      action: 'COMPANY_SETTINGS_UPDATED',
      entityType: 'ORGANIZATION',
      entityId: orgId,
      details: {
        changedFields,
        currency: body.currency.toUpperCase(),
        costingMethod: body.costingMethod,
        hasLogo: Boolean(nextLogo),
      },
      ipAddress: req.ip,
    });

    const organization = queryOne(`SELECT * FROM organizations WHERE id = ?`, [orgId]);
    res.json({ ok: true, organization });
  } catch (err) {
    next(err);
  }
}

router.put('/organization', requirePermission('company_settings:update', 'company_settings:manage', 'org:write'), handleUpdateOrganization);
router.put('/company-settings', requirePermission('company_settings:update', 'company_settings:manage', 'org:write'), handleUpdateOrganization);

export default router;
