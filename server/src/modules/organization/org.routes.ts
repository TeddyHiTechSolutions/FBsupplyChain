import { Router } from 'express';
import { z } from 'zod';
import { execute, newId, nowIso, queryAll, queryOne } from '../../database/db.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { assertBranchAccess, requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';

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
  ).filter((d: Record<string, unknown>) => req.auth!.isSuperAdmin || req.auth!.allowedBranchIds.includes(String(d.branch_id)));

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

const createDeptSchema = z.object({
  branchId: z.string().min(3),
  code: z.string().min(2).max(24),
  name: z.string().min(2).max(120),
  deptType: z.string().min(2).max(40),
  costCenterCode: z.string().optional(),
});

router.post('/departments', requirePermission('org:write'), (req, res, next) => {
  try {
    const body = createDeptSchema.parse(req.body);
    assertBranchAccess(req.auth!, body.branchId);
    const id = newId('dept');
    execute(
      `INSERT INTO departments (id, organization_id, branch_id, code, name, dept_type, cost_center_code, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      [id, req.auth!.organizationId, body.branchId, body.code.toUpperCase(), body.name, body.deptType, body.costCenterCode ?? null],
    );
    res.status(201).json({ id, ...body });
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

const updateOrgSchema = z.object({
  name: z.string().min(3).max(160),
  currency: z.string().min(3).max(8),
  costingMethod: z.enum(['FEFO_WEIGHTED_AVG', 'FIFO', 'WEIGHTED_AVG']),
  taxId: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().optional(),
  address: z.string().optional(),
});

router.put('/organization', requirePermission('org:write'), (req, res, next) => {
  try {
    if (!req.auth!.isSuperAdmin) {
      throw new AppError(403, 'Only group administrators can update organization profile', 'FORBIDDEN');
    }
    const body = updateOrgSchema.parse(req.body);
    execute(
      `UPDATE organizations SET name = ?, currency = ?, costing_method = ?, tax_id = ?, phone = ?, email = ?, address = ? WHERE id = ?`,
      [body.name, body.currency, body.costingMethod, body.taxId ?? null, body.phone ?? null, body.email ?? null, body.address ?? null, req.auth!.organizationId],
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
