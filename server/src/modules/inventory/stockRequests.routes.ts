import { Router } from 'express';
import { z } from 'zod';
import {
  execute,
  newId,
  nextDocNumber,
  nowIso,
  queryAll,
  queryOne,
  withTransaction,
} from '../../database/db.ts';
import { recordAudit } from '../../middleware/audit.ts';
import {
  assertBranchAccess,
  assertDepartmentAccess,
  assertWarehouseAccess,
  buildDepartmentScopeSql,
  requireAuth,
  requirePermission,
} from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';

const router = Router();
router.use(requireAuth);

export type StockItemRequestStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'ISSUED' | 'REJECTED';

const READ_PERMS = ['inventory:read', 'warehouses:read', 'departments:read', 'approvals:act'] as const;
const WRITE_PERMS = ['inventory:write', 'departments:write', 'warehouses:write'] as const;
const APPROVE_PERMS = ['inventory:approve', 'departments:approve', 'approvals:act', 'transfers:approve'] as const;
const ISSUE_PERMS = ['inventory:write', 'departments:issue', 'warehouses:write'] as const;

const requestItemSchema = z.object({
  productId: z.string().trim().min(1).optional().nullable(),
  itemCode: z.string().trim().min(1, 'Item code is required').max(64),
  itemDescription: z.string().trim().min(1, 'Item description is required').max(300),
  uom: z.string().trim().min(1, 'UOM is required').max(40),
  qty: z.coerce.number().positive('Quantity must be greater than zero').max(1_000_000),
  unitPrice: z.coerce.number().min(0, 'Unit price cannot be negative').max(100_000_000).optional(),
  notes: z.string().trim().max(300).optional().nullable(),
});

const createRequestSchema = z.object({
  branchId: z.string().trim().min(1).optional(),
  warehouseId: z.string().trim().min(1).optional().nullable(),
  departmentId: z.string().trim().min(1).optional().nullable(),
  departmentName: z.string().trim().min(2, 'Requesting department name is required').max(160).optional(),
  requestDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Request date must be YYYY-MM-DD')
    .optional(),
  notes: z.string().trim().max(1000).optional().nullable(),
  requestedByName: z.string().trim().min(2).max(160).optional(),
  issuedByName: z.string().trim().max(160).optional().nullable(),
  approvedByName: z.string().trim().max(160).optional().nullable(),
  submitImmediately: z.boolean().optional().default(false),
  items: z.array(requestItemSchema).min(1, 'At least one item line is required').max(250),
});

const updateRequestSchema = z.object({
  branchId: z.string().trim().min(1).optional(),
  warehouseId: z.string().trim().min(1).optional().nullable(),
  departmentId: z.string().trim().min(1).optional().nullable(),
  departmentName: z.string().trim().min(2).max(160).optional(),
  requestDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Request date must be YYYY-MM-DD')
    .optional(),
  notes: z.string().trim().max(1000).optional().nullable(),
  requestedByName: z.string().trim().min(2).max(160).optional(),
  issuedByName: z.string().trim().max(160).optional().nullable(),
  approvedByName: z.string().trim().max(160).optional().nullable(),
  items: z.array(requestItemSchema).min(1, 'At least one item line is required').max(250),
});

const rejectSchema = z.object({
  reason: z.string().trim().min(2, 'Rejection reason is required').max(500),
});

const issueSchema = z.object({
  issuedByName: z.string().trim().min(2).max(160).optional(),
  notes: z.string().trim().max(500).optional(),
});

const approveSchema = z.object({
  approvedByName: z.string().trim().min(2).max(160).optional(),
  comments: z.string().trim().max(500).optional(),
});

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function getOrgCurrency(orgId: string): string {
  const row = queryOne<{ currency: string }>(`SELECT currency FROM organizations WHERE id = ?`, [orgId]);
  return row?.currency || 'USD';
}

function ensureStockRequestWorkflow(orgId: string): string {
  const existing = queryOne<{ id: string }>(
    `SELECT id FROM approval_workflows
     WHERE organization_id = ? AND transaction_type = 'STOCK_ITEM_REQUEST' AND is_active = 1
     ORDER BY min_amount ASC LIMIT 1`,
    [orgId],
  );
  if (existing) return existing.id;

  const fallback = queryOne<{ id: string }>(
    `SELECT id FROM approval_workflows
     WHERE organization_id = ? AND transaction_type = 'DEPT_REQUISITION' AND is_active = 1
     ORDER BY min_amount ASC LIMIT 1`,
    [orgId],
  );
  if (fallback) return fallback.id;

  const wfId = newId('wf');
  execute(
    `INSERT INTO approval_workflows (id, organization_id, name, transaction_type, approval_mode, min_amount, stages_json, is_active)
     VALUES (?, ?, ?, 'STOCK_ITEM_REQUEST', 'SEQUENTIAL', 0, ?, 1)`,
    [
      wfId,
      orgId,
      'Store Stock Item Request Approval',
      JSON.stringify([{ stage: 1, roleCode: 'STORE_MANAGER', label: 'Store Manager Approval' }]),
    ],
  );
  return wfId;
}

function resolveLineItems(
  orgId: string,
  warehouseId: string | null,
  rawItems: Array<z.infer<typeof requestItemSchema>>,
) {
  const resolved: Array<{
    lineNo: number;
    productId: string | null;
    itemCode: string;
    itemDescription: string;
    uom: string;
    qty: number;
    unitPrice: number;
    totalPrice: number;
    notes: string | null;
  }> = [];

  let grandTotal = 0;

  rawItems.forEach((raw, idx) => {
    let productId: string | null = null;
    let itemCode = raw.itemCode;
    let itemDescription = raw.itemDescription;
    let uom = raw.uom;
    let unitPrice = raw.unitPrice;

    if (raw.productId) {
      const product = queryOne<{
        id: string;
        product_code: string | null;
        sku: string;
        name: string;
        issue_uom: string;
        standard_cost: number;
        selling_price: number;
      }>(
        `SELECT id, product_code, sku, name, issue_uom, standard_cost, selling_price
         FROM products
         WHERE id = ? AND organization_id = ?`,
        [raw.productId, orgId],
      );
      if (!product) {
        throw new AppError(400, `Product not found for line ${idx + 1}`, 'PRODUCT_NOT_FOUND');
      }
      productId = product.id;
      itemCode = product.product_code || product.sku || raw.itemCode;
      itemDescription = raw.itemDescription || product.name;
      uom = raw.uom || product.issue_uom || 'UNIT';

      if (unitPrice === undefined || Number.isNaN(unitPrice)) {
        let whCost = 0;
        if (warehouseId) {
          const bal = queryOne<{ avg_unit_cost: number }>(
            `SELECT avg_unit_cost FROM stock_balances WHERE warehouse_id = ? AND product_id = ? AND organization_id = ?`,
            [warehouseId, product.id, orgId],
          );
          whCost = bal?.avg_unit_cost || 0;
        }
        unitPrice = whCost > 0 ? whCost : product.standard_cost > 0 ? product.standard_cost : product.selling_price || 0;
      }
    }

    const safeQty = Math.round((raw.qty + Number.EPSILON) * 1000) / 1000;
    const safeUnitPrice = round2(unitPrice ?? 0);
    const totalPrice = round2(safeQty * safeUnitPrice);
    grandTotal = round2(grandTotal + totalPrice);

    resolved.push({
      lineNo: idx + 1,
      productId,
      itemCode,
      itemDescription,
      uom,
      qty: safeQty,
      unitPrice: safeUnitPrice,
      totalPrice,
      notes: raw.notes ?? null,
    });
  });

  return { resolved, grandTotal };
}

function resolveBranchAndDepartment(
  orgId: string,
  auth: NonNullable<Express.Request['auth']>,
  branchIdInput?: string,
  departmentIdInput?: string | null,
  departmentNameInput?: string,
  warehouseIdInput?: string | null,
) {
  let branchId = branchIdInput || '';
  let departmentId: string | null = departmentIdInput || null;
  let departmentName = departmentNameInput || '';
  let warehouseId: string | null = null;

  // Department-scoped users MUST always be strictly associated with an assigned department.
  if (!auth.hasOrgWideDepartmentAccess) {
    if (auth.allowedDepartmentIds.length === 0) {
      throw new AppError(
        403,
        'No department has been assigned to your account. Contact an administrator.',
        'DEPARTMENT_NOT_ASSIGNED',
      );
    }
    if (!departmentId) {
      departmentId = auth.allowedDepartmentIds[0];
    }
    const dept = assertDepartmentAccess(auth, departmentId);
    departmentId = dept.id;
    // Always snapshot authoritative DB department name to prevent spoofing.
    departmentName = dept.name;
    branchId = dept.branchId;
  } else if (departmentId) {
    const dept = assertDepartmentAccess(auth, departmentId);
    departmentId = dept.id;
    departmentName = dept.name;
    if (!branchId) branchId = dept.branchId;
  }

  if (warehouseIdInput) {
    const wh = queryOne<{ id: string; branch_id: string }>(
      `SELECT id, branch_id FROM warehouses WHERE id = ? AND organization_id = ?`,
      [warehouseIdInput, orgId],
    );
    if (!wh) throw new AppError(400, 'Selected warehouse was not found', 'WAREHOUSE_NOT_FOUND');
    // Allow department users to reference an eligible issuing store in their branch
    if (auth.hasOrgWideDepartmentAccess || auth.allowedWarehouseIds.includes(wh.id)) {
      if (auth.hasOrgWideDepartmentAccess) {
        assertWarehouseAccess(auth, wh.id);
      }
      warehouseId = wh.id;
      if (!branchId) branchId = wh.branch_id;
    } else if (wh.branch_id === branchId) {
      warehouseId = wh.id;
    } else {
      throw new AppError(403, 'Selected store does not belong to your branch', 'FORBIDDEN');
    }
  }

  if (!branchId) {
    if (auth.allowedBranchIds.length > 0) {
      branchId = auth.allowedBranchIds[0];
    } else {
      const b = queryOne<{ id: string }>(`SELECT id FROM branches WHERE organization_id = ? ORDER BY is_head_office DESC LIMIT 1`, [orgId]);
      if (!b) throw new AppError(400, 'No branch configured for organization', 'BRANCH_NOT_FOUND');
      branchId = b.id;
    }
  }

  assertBranchAccess(auth, branchId);

  if (!departmentName.trim()) {
    throw new AppError(400, 'Requesting department name is required', 'DEPARTMENT_REQUIRED');
  }

  return { branchId, departmentId, departmentName: departmentName.trim(), warehouseId };
}

function loadFullRequest(id: string, orgId: string): (Record<string, unknown> & { items: Record<string, unknown>[] }) | null {
  const header = queryOne<Record<string, unknown>>(
    `SELECT sir.*,
            b.name AS branch_name,
            b.code AS branch_code,
            w.name AS warehouse_name,
            w.code AS warehouse_code,
            d.code AS department_code,
            (SELECT COUNT(*) FROM stock_item_request_items i WHERE i.request_id = sir.id) AS item_count
     FROM stock_item_requests sir
     JOIN branches b ON b.id = sir.branch_id
     LEFT JOIN warehouses w ON w.id = sir.warehouse_id
     LEFT JOIN departments d ON d.id = sir.department_id
     WHERE sir.id = ? AND sir.organization_id = ?`,
    [id, orgId],
  );
  if (!header) return null;

  const items = queryAll<Record<string, unknown>>(
    `SELECT i.*,
            p.product_code AS current_product_code,
            p.sku AS current_sku
     FROM stock_item_request_items i
     LEFT JOIN products p ON p.id = i.product_id
     WHERE i.request_id = ?
     ORDER BY i.line_no ASC`,
    [id],
  );

  const auditLogs = queryAll<Record<string, unknown>>(
    `SELECT a.id, a.action, a.user_id, u.full_name AS actor_name, a.details_json, a.created_at
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.user_id
     WHERE a.organization_id = ? AND a.entity_type = 'STOCK_ITEM_REQUEST' AND a.entity_id = ?
     ORDER BY a.created_at DESC
     LIMIT 50`,
    [orgId, id],
  );

  return { ...header, items, auditLogs };
}

function createLinkedApprovalRequest(params: {
  orgId: string;
  branchId: string;
  requestId: string;
  requestNumber: string;
  grandTotal: number;
  requestedByUserId: string;
}): string {
  const workflowId = ensureStockRequestWorkflow(params.orgId);
  const approvalId = newId('ar');
  execute(
    `INSERT INTO approval_requests (
       id, organization_id, branch_id, workflow_id, transaction_type,
       reference_id, reference_number, amount, current_stage, status,
       requested_by, created_at
     ) VALUES (?, ?, ?, ?, 'STOCK_ITEM_REQUEST', ?, ?, ?, 1, 'PENDING', ?, ?)`,
    [
      approvalId,
      params.orgId,
      params.branchId,
      workflowId,
      params.requestId,
      params.requestNumber,
      params.grandTotal,
      params.requestedByUserId,
      nowIso(),
    ],
  );
  return approvalId;
}

router.get('/', requirePermission(...READ_PERMS), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const branchId = String(req.query.branchId || '').trim();
    const status = String(req.query.status || '').trim().toUpperCase();
    const departmentId = String(req.query.departmentId || '').trim();
    const search = String(req.query.search || '').trim().toLowerCase();

    if (branchId) assertBranchAccess(req.auth!, branchId);
    if (departmentId) assertDepartmentAccess(req.auth!, departmentId);

    const deptScope = buildDepartmentScopeSql(req.auth!, 'sir.department_id');
    if (deptScope.empty) {
      res.json({ requests: [] });
      return;
    }

    let sql = `
      SELECT sir.*,
             b.name AS branch_name,
             w.name AS warehouse_name,
             d.code AS department_code,
             (SELECT COUNT(*) FROM stock_item_request_items i WHERE i.request_id = sir.id) AS item_count,
             (SELECT COALESCE(SUM(i.qty), 0) FROM stock_item_request_items i WHERE i.request_id = sir.id) AS total_qty
      FROM stock_item_requests sir
      JOIN branches b ON b.id = sir.branch_id
      LEFT JOIN warehouses w ON w.id = sir.warehouse_id
      LEFT JOIN departments d ON d.id = sir.department_id
      WHERE sir.organization_id = ?
        AND ${deptScope.clause}
    `;
    const params: string[] = [orgId, ...deptScope.params];

    // Keep department drafts private until submitted (Super Admin and creator can always view their drafts).
    if (req.auth!.hasOrgWideDepartmentAccess && !req.auth!.isSuperAdmin) {
      sql += ` AND (sir.status != 'DRAFT' OR sir.requested_by_user_id = ?)`;
      params.push(req.auth!.userId);
    }

    if (branchId) {
      sql += ` AND sir.branch_id = ?`;
      params.push(branchId);
    }
    if (status && status !== 'ALL') {
      sql += ` AND sir.status = ?`;
      params.push(status);
    }
    if (departmentId) {
      sql += ` AND sir.department_id = ?`;
      params.push(departmentId);
    }

    sql += ` ORDER BY sir.request_date DESC, sir.created_at DESC`;

    let requests = queryAll<Record<string, unknown>>(sql, params).filter(
      (r) => req.auth!.isSuperAdmin || req.auth!.allowedBranchIds.includes(String(r.branch_id)),
    );

    if (search) {
      requests = requests.filter((r) => {
        const num = String(r.request_number || '').toLowerCase();
        const dept = String(r.department_name || '').toLowerCase();
        const reqBy = String(r.requested_by_name || '').toLowerCase();
        const notes = String(r.notes || '').toLowerCase();
        return num.includes(search) || dept.includes(search) || reqBy.includes(search) || notes.includes(search);
      });
    }

    res.json({ requests });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', requirePermission(...READ_PERMS), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const data = loadFullRequest(String(req.params.id), orgId);
    if (!data) throw new AppError(404, 'Stock item request not found', 'NOT_FOUND');
    assertBranchAccess(req.auth!, String(data.branch_id));
    if (!req.auth!.hasOrgWideDepartmentAccess) {
      if (!data.department_id) {
        throw new AppError(403, 'Department access denied', 'DEPARTMENT_FORBIDDEN');
      }
      assertDepartmentAccess(req.auth!, String(data.department_id));
    } else if (
      !req.auth!.isSuperAdmin &&
      data.status === 'DRAFT' &&
      String(data.requested_by_user_id || '') !== req.auth!.userId
    ) {
      throw new AppError(403, 'Draft requests are private until submitted by the department', 'FORBIDDEN');
    }
    res.json({ request: data });
  } catch (err) {
    next(err);
  }
});

router.post('/', requirePermission(...WRITE_PERMS), (req, res, next) => {
  try {
    const body = createRequestSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const { branchId, departmentId, departmentName, warehouseId } = resolveBranchAndDepartment(
      orgId,
      req.auth!,
      body.branchId,
      body.departmentId,
      body.departmentName,
      body.warehouseId,
    );

    const requestDate = body.requestDate || nowIso().slice(0, 10);
    const currency = getOrgCurrency(orgId);
    const { resolved, grandTotal } = resolveLineItems(orgId, warehouseId, body.items);
    const now = nowIso();
    const initialStatus: StockItemRequestStatus = body.submitImmediately ? 'SUBMITTED' : 'DRAFT';
    const requestedByName = body.requestedByName?.trim() || req.auth!.fullName;

    const createdId = withTransaction(() => {
      const id = newId('sir');
      const requestNumber = nextDocNumber(orgId, branchId, 'SIR');

      execute(
        `INSERT INTO stock_item_requests (
           id, organization_id, branch_id, warehouse_id, department_id, department_name,
           request_number, request_date, status, currency, grand_total, notes,
           requested_by_user_id, requested_by_name, requested_at,
           issued_by_name, approved_by_name, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          orgId,
          branchId,
          warehouseId,
          departmentId,
          departmentName,
          requestNumber,
          requestDate,
          initialStatus,
          currency,
          grandTotal,
          body.notes ?? null,
          req.auth!.userId,
          requestedByName,
          now,
          body.issuedByName ?? null,
          body.approvedByName ?? null,
          now,
          now,
        ],
      );

      for (const item of resolved) {
        execute(
          `INSERT INTO stock_item_request_items (
             id, request_id, line_no, product_id, item_code, item_description,
             uom, qty, unit_price, total_price, notes
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newId('siri'),
            id,
            item.lineNo,
            item.productId,
            item.itemCode,
            item.itemDescription,
            item.uom,
            item.qty,
            item.unitPrice,
            item.totalPrice,
            item.notes,
          ],
        );
      }

      if (initialStatus === 'SUBMITTED') {
        const approvalId = createLinkedApprovalRequest({
          orgId,
          branchId,
          requestId: id,
          requestNumber,
          grandTotal,
          requestedByUserId: req.auth!.userId,
        });
        execute(`UPDATE stock_item_requests SET approval_request_id = ? WHERE id = ?`, [approvalId, id]);
      }

      recordAudit({
        organizationId: orgId,
        branchId,
        userId: req.auth!.userId,
        action: initialStatus === 'SUBMITTED' ? 'STOCK_ITEM_REQUEST_SUBMIT' : 'STOCK_ITEM_REQUEST_CREATE',
        entityType: 'STOCK_ITEM_REQUEST',
        entityId: id,
        details: { requestNumber, departmentName, itemCount: resolved.length, grandTotal },
      });

      return id;
    });

    const full = loadFullRequest(createdId, orgId);
    res.status(201).json({ request: full });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', requirePermission(...WRITE_PERMS), (req, res, next) => {
  try {
    const id = String(req.params.id);
    const orgId = req.auth!.organizationId;
    const existing = queryOne<{
      id: string;
      branch_id: string;
      warehouse_id: string | null;
      department_id: string | null;
      department_name: string;
      status: StockItemRequestStatus;
      request_number: string;
      request_date: string;
      requested_by_name: string;
      approval_request_id: string | null;
    }>(`SELECT * FROM stock_item_requests WHERE id = ? AND organization_id = ?`, [id, orgId]);

    if (!existing) throw new AppError(404, 'Stock item request not found', 'NOT_FOUND');
    assertBranchAccess(req.auth!, existing.branch_id);
    if (!req.auth!.hasOrgWideDepartmentAccess) {
      if (!existing.department_id) {
        throw new AppError(403, 'Department access denied', 'DEPARTMENT_FORBIDDEN');
      }
      assertDepartmentAccess(req.auth!, existing.department_id);
    }

    if (existing.status === 'APPROVED' || existing.status === 'ISSUED') {
      throw new AppError(400, `Cannot edit a request that is already ${existing.status}`, 'REQUEST_LOCKED');
    }

    const body = updateRequestSchema.parse(req.body);
    const { branchId, departmentId, departmentName, warehouseId } = resolveBranchAndDepartment(
      orgId,
      req.auth!,
      body.branchId ?? existing.branch_id,
      body.departmentId !== undefined ? body.departmentId : existing.department_id,
      body.departmentName ?? existing.department_name,
      body.warehouseId !== undefined ? body.warehouseId : existing.warehouse_id,
    );

    const requestDate = body.requestDate ?? existing.request_date;
    const requestedByName = body.requestedByName?.trim() || existing.requested_by_name;
    const { resolved, grandTotal } = resolveLineItems(orgId, warehouseId, body.items);
    const now = nowIso();

    withTransaction(() => {
      execute(
        `UPDATE stock_item_requests
         SET branch_id = ?, warehouse_id = ?, department_id = ?, department_name = ?,
             request_date = ?, grand_total = ?, notes = ?,
             requested_by_name = ?, issued_by_name = ?, approved_by_name = ?,
             updated_at = ?
         WHERE id = ? AND organization_id = ?`,
        [
          branchId,
          warehouseId,
          departmentId,
          departmentName,
          requestDate,
          grandTotal,
          body.notes ?? null,
          requestedByName,
          body.issuedByName ?? null,
          body.approvedByName ?? null,
          now,
          id,
          orgId,
        ],
      );

      execute(`DELETE FROM stock_item_request_items WHERE request_id = ?`, [id]);
      for (const item of resolved) {
        execute(
          `INSERT INTO stock_item_request_items (
             id, request_id, line_no, product_id, item_code, item_description,
             uom, qty, unit_price, total_price, notes
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newId('siri'),
            id,
            item.lineNo,
            item.productId,
            item.itemCode,
            item.itemDescription,
            item.uom,
            item.qty,
            item.unitPrice,
            item.totalPrice,
            item.notes,
          ],
        );
      }

      if (existing.approval_request_id && existing.status === 'SUBMITTED') {
        execute(`UPDATE approval_requests SET amount = ? WHERE id = ? AND status = 'PENDING'`, [
          grandTotal,
          existing.approval_request_id,
        ]);
      }

      recordAudit({
        organizationId: orgId,
        branchId,
        userId: req.auth!.userId,
        action: 'STOCK_ITEM_REQUEST_UPDATE',
        entityType: 'STOCK_ITEM_REQUEST',
        entityId: id,
        details: { requestNumber: existing.request_number, itemCount: resolved.length, grandTotal },
      });
    });

    res.json({ request: loadFullRequest(id, orgId) });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/submit', requirePermission(...WRITE_PERMS), (req, res, next) => {
  try {
    const id = String(req.params.id);
    const orgId = req.auth!.organizationId;
    const existing = queryOne<{
      id: string;
      branch_id: string;
      department_id: string | null;
      request_number: string;
      status: StockItemRequestStatus;
      grand_total: number;
    }>(`SELECT * FROM stock_item_requests WHERE id = ? AND organization_id = ?`, [id, orgId]);

    if (!existing) throw new AppError(404, 'Stock item request not found', 'NOT_FOUND');
    assertBranchAccess(req.auth!, existing.branch_id);
    if (!req.auth!.hasOrgWideDepartmentAccess) {
      if (!existing.department_id) {
        throw new AppError(403, 'Department access denied', 'DEPARTMENT_FORBIDDEN');
      }
      assertDepartmentAccess(req.auth!, existing.department_id);
    }
    if (existing.status !== 'DRAFT' && existing.status !== 'REJECTED') {
      throw new AppError(400, `Only DRAFT or REJECTED requests can be submitted (current: ${existing.status})`, 'INVALID_STATUS');
    }

    const now = nowIso();
    withTransaction(() => {
      const approvalId = createLinkedApprovalRequest({
        orgId,
        branchId: existing.branch_id,
        requestId: id,
        requestNumber: existing.request_number,
        grandTotal: existing.grand_total,
        requestedByUserId: req.auth!.userId,
      });

      execute(
        `UPDATE stock_item_requests
         SET status = 'SUBMITTED', approval_request_id = ?, rejection_reason = NULL,
             requested_at = COALESCE(requested_at, ?), updated_at = ?
         WHERE id = ? AND organization_id = ?`,
        [approvalId, now, now, id, orgId],
      );

      recordAudit({
        organizationId: orgId,
        branchId: existing.branch_id,
        userId: req.auth!.userId,
        action: 'STOCK_ITEM_REQUEST_SUBMIT',
        entityType: 'STOCK_ITEM_REQUEST',
        entityId: id,
        details: { requestNumber: existing.request_number, approvalId },
      });
    });

    res.json({ request: loadFullRequest(id, orgId) });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/approve', requirePermission(...APPROVE_PERMS), (req, res, next) => {
  try {
    const id = String(req.params.id);
    const orgId = req.auth!.organizationId;
    const body = approveSchema.parse(req.body || {});
    const existing = queryOne<{
      id: string;
      branch_id: string;
      department_id: string | null;
      request_number: string;
      status: StockItemRequestStatus;
      approval_request_id: string | null;
      approved_by_name: string | null;
    }>(`SELECT * FROM stock_item_requests WHERE id = ? AND organization_id = ?`, [id, orgId]);

    if (!existing) throw new AppError(404, 'Stock item request not found', 'NOT_FOUND');
    assertBranchAccess(req.auth!, existing.branch_id);
    if (!req.auth!.hasOrgWideDepartmentAccess) {
      if (!existing.department_id) {
        throw new AppError(403, 'Department access denied', 'DEPARTMENT_FORBIDDEN');
      }
      assertDepartmentAccess(req.auth!, existing.department_id);
    }
    if (existing.status !== 'SUBMITTED' && existing.status !== 'DRAFT') {
      throw new AppError(400, `Cannot approve request in status ${existing.status}`, 'INVALID_STATUS');
    }

    const now = nowIso();
    const approverName = body.approvedByName?.trim() || existing.approved_by_name || req.auth!.fullName;

    withTransaction(() => {
      execute(
        `UPDATE stock_item_requests
         SET status = 'APPROVED', approved_by_user_id = ?, approved_by_name = ?, approved_at = ?,
             rejection_reason = NULL, updated_at = ?
         WHERE id = ? AND organization_id = ?`,
        [req.auth!.userId, approverName, now, now, id, orgId],
      );

      if (existing.approval_request_id) {
        execute(
          `UPDATE approval_requests SET status = 'APPROVED' WHERE id = ? AND organization_id = ? AND status = 'PENDING'`,
          [existing.approval_request_id, orgId],
        );
        execute(
          `INSERT INTO approval_actions (id, request_id, stage, user_id, user_name, action, comments, previous_status, new_status, acted_at)
           VALUES (?, ?, 1, ?, ?, 'APPROVED', ?, 'PENDING', 'APPROVED', ?)`,
          [newId('aact'), existing.approval_request_id, req.auth!.userId, req.auth!.fullName, body.comments ?? null, now],
        );
      }

      recordAudit({
        organizationId: orgId,
        branchId: existing.branch_id,
        userId: req.auth!.userId,
        action: 'STOCK_ITEM_REQUEST_APPROVE',
        entityType: 'STOCK_ITEM_REQUEST',
        entityId: id,
        details: { requestNumber: existing.request_number, approverName },
      });
    });

    res.json({ request: loadFullRequest(id, orgId) });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/reject', requirePermission(...APPROVE_PERMS), (req, res, next) => {
  try {
    const id = String(req.params.id);
    const orgId = req.auth!.organizationId;
    const body = rejectSchema.parse(req.body);
    const existing = queryOne<{
      id: string;
      branch_id: string;
      department_id: string | null;
      request_number: string;
      status: StockItemRequestStatus;
      approval_request_id: string | null;
    }>(`SELECT * FROM stock_item_requests WHERE id = ? AND organization_id = ?`, [id, orgId]);

    if (!existing) throw new AppError(404, 'Stock item request not found', 'NOT_FOUND');
    assertBranchAccess(req.auth!, existing.branch_id);
    if (!req.auth!.hasOrgWideDepartmentAccess) {
      if (!existing.department_id) {
        throw new AppError(403, 'Department access denied', 'DEPARTMENT_FORBIDDEN');
      }
      assertDepartmentAccess(req.auth!, existing.department_id);
    }
    if (existing.status !== 'SUBMITTED') {
      throw new AppError(400, `Only SUBMITTED requests can be rejected (current: ${existing.status})`, 'INVALID_STATUS');
    }

    const now = nowIso();
    withTransaction(() => {
      execute(
        `UPDATE stock_item_requests
         SET status = 'REJECTED', rejection_reason = ?, updated_at = ?
         WHERE id = ? AND organization_id = ?`,
        [body.reason, now, id, orgId],
      );

      if (existing.approval_request_id) {
        execute(
          `UPDATE approval_requests SET status = 'REJECTED' WHERE id = ? AND organization_id = ? AND status = 'PENDING'`,
          [existing.approval_request_id, orgId],
        );
        execute(
          `INSERT INTO approval_actions (id, request_id, stage, user_id, user_name, action, comments, previous_status, new_status, acted_at)
           VALUES (?, ?, 1, ?, ?, 'REJECTED', ?, 'PENDING', 'REJECTED', ?)`,
          [newId('aact'), existing.approval_request_id, req.auth!.userId, req.auth!.fullName, body.reason, now],
        );
      }

      recordAudit({
        organizationId: orgId,
        branchId: existing.branch_id,
        userId: req.auth!.userId,
        action: 'STOCK_ITEM_REQUEST_REJECT',
        entityType: 'STOCK_ITEM_REQUEST',
        entityId: id,
        details: { requestNumber: existing.request_number, reason: body.reason },
      });
    });

    res.json({ request: loadFullRequest(id, orgId) });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/issue', requirePermission(...ISSUE_PERMS), (req, res, next) => {
  try {
    const id = String(req.params.id);
    const orgId = req.auth!.organizationId;
    const body = issueSchema.parse(req.body || {});
    const existing = queryOne<{
      id: string;
      branch_id: string;
      department_id: string | null;
      request_number: string;
      status: StockItemRequestStatus;
      issued_by_name: string | null;
      notes: string | null;
    }>(`SELECT * FROM stock_item_requests WHERE id = ? AND organization_id = ?`, [id, orgId]);

    if (!existing) throw new AppError(404, 'Stock item request not found', 'NOT_FOUND');
    assertBranchAccess(req.auth!, existing.branch_id);
    if (!req.auth!.hasOrgWideDepartmentAccess) {
      if (!existing.department_id) {
        throw new AppError(403, 'Department access denied', 'DEPARTMENT_FORBIDDEN');
      }
      assertDepartmentAccess(req.auth!, existing.department_id);
    }
    if (existing.status !== 'APPROVED') {
      throw new AppError(400, `Only APPROVED requests can be marked issued (current: ${existing.status})`, 'INVALID_STATUS');
    }

    const now = nowIso();
    const issuerName = body.issuedByName?.trim() || existing.issued_by_name || req.auth!.fullName;
    const updatedNotes = body.notes ? `${existing.notes ? `${existing.notes}\n` : ''}Issued note: ${body.notes}` : existing.notes;

    withTransaction(() => {
      execute(
        `UPDATE stock_item_requests
         SET status = 'ISSUED', issued_by_user_id = ?, issued_by_name = ?, issued_at = ?,
             notes = ?, updated_at = ?
         WHERE id = ? AND organization_id = ?`,
        [req.auth!.userId, issuerName, now, updatedNotes ?? null, now, id, orgId],
      );

      recordAudit({
        organizationId: orgId,
        branchId: existing.branch_id,
        userId: req.auth!.userId,
        action: 'STOCK_ITEM_REQUEST_ISSUE',
        entityType: 'STOCK_ITEM_REQUEST',
        entityId: id,
        details: { requestNumber: existing.request_number, issuerName },
      });
    });

    res.json({ request: loadFullRequest(id, orgId) });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requirePermission(...WRITE_PERMS), (req, res, next) => {
  try {
    const id = String(req.params.id);
    const orgId = req.auth!.organizationId;
    const existing = queryOne<{
      id: string;
      branch_id: string;
      department_id: string | null;
      request_number: string;
      status: StockItemRequestStatus;
    }>(`SELECT * FROM stock_item_requests WHERE id = ? AND organization_id = ?`, [id, orgId]);

    if (!existing) throw new AppError(404, 'Stock item request not found', 'NOT_FOUND');
    assertBranchAccess(req.auth!, existing.branch_id);
    if (!req.auth!.hasOrgWideDepartmentAccess) {
      if (!existing.department_id) {
        throw new AppError(403, 'Department access denied', 'DEPARTMENT_FORBIDDEN');
      }
      assertDepartmentAccess(req.auth!, existing.department_id);
    }
    if (existing.status !== 'DRAFT') {
      throw new AppError(400, 'Only DRAFT stock item requests can be deleted', 'CANNOT_DELETE');
    }

    withTransaction(() => {
      execute(`DELETE FROM stock_item_requests WHERE id = ? AND organization_id = ?`, [id, orgId]);
      recordAudit({
        organizationId: orgId,
        branchId: existing.branch_id,
        userId: req.auth!.userId,
        action: 'STOCK_ITEM_REQUEST_DELETE',
        entityType: 'STOCK_ITEM_REQUEST',
        entityId: id,
        details: { requestNumber: existing.request_number },
      });
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
