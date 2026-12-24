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
import { getCentralMainStoreId } from '../../database/centralStoreSeed.ts';
import { issueStockFEFOAtomic } from './inventory.service.ts';
import { EXCLUDED_DEPT_TYPES, upsertBalanceAndCreditBatchAtomic } from '../departments/departments.service.ts';

const router = Router();
router.use(requireAuth);

export type StockItemRequestStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'ISSUED' | 'REJECTED';

const READ_PERMS = ['stock_requests:read', 'departments:read', 'inventory:read', 'warehouses:read', 'approvals:read', 'approvals:act'] as const;
const WRITE_PERMS = ['stock_requests:create', 'stock_requests:update', 'departments:write', 'inventory:write', 'warehouses:write'] as const;
const DELETE_PERMS = ['stock_requests:delete', 'departments:delete', 'departments:write', 'inventory:write', 'warehouses:write'] as const;
const APPROVE_ONLY_PERMS = ['stock_requests:approve', 'departments:approve', 'inventory:approve', 'approvals:approve', 'approvals:act', 'transfers:approve'] as const;
const REJECT_ONLY_PERMS = ['stock_requests:reject', 'stock_requests:approve', 'departments:reject', 'departments:approve', 'inventory:approve', 'approvals:reject', 'approvals:act', 'transfers:approve'] as const;
const ISSUE_PERMS = ['stock_requests:issue', 'departments:issue', 'inventory:issue', 'inventory:write', 'warehouses:write'] as const;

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

function peekNextSirNumber(orgId: string, branchId: string | null): string {
  const scopeKey = branchId || orgId;
  const existing = queryOne<{ current_val: number }>(
    `SELECT current_val FROM doc_sequences WHERE organization_id = ? AND scope_key = ? AND doc_type = 'SIR'`,
    [orgId, scopeKey],
  );
  let nextVal = (existing?.current_val ?? 0) + 1;

  let branchPrefix = 'ERP';
  if (branchId) {
    const branch = queryOne<{ doc_prefix: string }>(`SELECT doc_prefix FROM branches WHERE id = ?`, [branchId]);
    if (branch?.doc_prefix) branchPrefix = branch.doc_prefix;
  }
  const year = new Date().getUTCFullYear();

  // Ensure preview never shows a number that already exists
  for (let i = 0; i < 50; i += 1) {
    const candidate = `${branchPrefix}-SIR-${year}-${String(nextVal).padStart(5, '0')}`;
    const dup = queryOne<{ id: string }>(
      `SELECT id FROM stock_item_requests WHERE organization_id = ? AND request_number = ?`,
      [orgId, candidate],
    );
    if (!dup) return candidate;
    nextVal += 1;
  }
  return `${branchPrefix}-SIR-${year}-${String(nextVal).padStart(5, '0')}`;
}

function generateUniqueSirNumber(orgId: string, branchId: string): string {
  for (let i = 0; i < 50; i += 1) {
    const candidate = nextDocNumber(orgId, branchId, 'SIR');
    const dup = queryOne<{ id: string }>(
      `SELECT id FROM stock_item_requests WHERE organization_id = ? AND request_number = ?`,
      [orgId, candidate],
    );
    if (!dup) return candidate;
  }
  return nextDocNumber(orgId, branchId, 'SIR');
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

  if (!warehouseId) {
    warehouseId = getCentralMainStoreId(orgId, branchId || null);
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

  const today = nowIso().slice(0, 10);
  const warehouseId = header.warehouse_id ? String(header.warehouse_id) : '';
  const items = queryAll<Record<string, unknown>>(
    `SELECT i.*,
            p.product_code AS current_product_code,
            p.sku AS current_sku,
            c.name AS category_name,
            CASE WHEN i.product_id IS NULL THEN NULL
                 ELSE MAX(0, ROUND(
                   COALESCE(sb.qty_on_hand, 0) - COALESCE(sb.qty_reserved, 0) - COALESCE((
                     SELECT SUM(MAX(0, pb.qty_on_hand - pb.qty_reserved))
                     FROM product_batches pb
                     WHERE pb.warehouse_id = ?
                       AND pb.product_id = i.product_id
                       AND pb.expiry_date IS NOT NULL
                       AND substr(pb.expiry_date, 1, 10) < ?
                   ), 0), 3
                 ))
            END AS available_qty
     FROM stock_item_request_items i
     LEFT JOIN products p ON p.id = i.product_id
     LEFT JOIN product_categories c ON c.id = p.category_id
     LEFT JOIN stock_balances sb
       ON sb.product_id = i.product_id AND sb.organization_id = ? AND sb.warehouse_id = ?
     WHERE i.request_id = ?
     ORDER BY i.line_no ASC`,
    [warehouseId, today, orgId, warehouseId, id],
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

  const approvalActions = header.approval_request_id
    ? queryAll<Record<string, unknown>>(
        `SELECT id, stage, user_id, user_name, action, comments, previous_status, new_status, acted_at
         FROM approval_actions
         WHERE request_id = ?
         ORDER BY acted_at DESC`,
        [String(header.approval_request_id)],
      )
    : [];

  const stockTransactions = queryAll<Record<string, unknown>>(
    `SELECT st.id, st.tx_number, st.tx_type, st.notes, st.posted_at,
            u.full_name AS posted_by_name,
            w.name AS warehouse_name,
            COALESCE((SELECT COUNT(*) FROM stock_transaction_items sti WHERE sti.transaction_id = st.id), 0) AS line_count,
            COALESCE((SELECT SUM(ABS(sti.qty_delta)) FROM stock_transaction_items sti WHERE sti.transaction_id = st.id), 0) AS total_units,
            COALESCE((SELECT SUM(ABS(sti.total_value)) FROM stock_transaction_items sti WHERE sti.transaction_id = st.id), 0) AS total_cost
     FROM stock_transactions st
     LEFT JOIN users u ON u.id = st.posted_by
     LEFT JOIN warehouses w ON w.id = st.warehouse_id
     WHERE st.organization_id = ? AND st.reference_type = 'STOCK_ITEM_REQUEST' AND st.reference_id = ?
     ORDER BY st.posted_at DESC`,
    [orgId, id],
  );

  return { ...header, items, auditLogs, approvalActions, stockTransactions };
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

router.get('/next-number', requirePermission(...READ_PERMS), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    let branchId = String(req.query.branchId || '').trim();
    if (branchId) {
      assertBranchAccess(req.auth!, branchId);
    } else if (req.auth!.allowedBranchIds.length > 0) {
      branchId = req.auth!.allowedBranchIds[0];
    } else {
      const b = queryOne<{ id: string }>(
        `SELECT id FROM branches WHERE organization_id = ? ORDER BY is_head_office DESC LIMIT 1`,
        [orgId],
      );
      branchId = b?.id || '';
    }
    const nextRequestNumber = peekNextSirNumber(orgId, branchId || null);
    res.json({ nextRequestNumber, branchId: branchId || null });
  } catch (err) {
    next(err);
  }
});

router.get('/item-lookup', requirePermission(...READ_PERMS), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const categoryId = String(req.query.categoryId || '').trim();
    const search = String(req.query.search || '').trim();
    const requestedWhId = String(req.query.warehouseId || '').trim();
    const requestedBranchId = String(req.query.branchId || '').trim();
    const limitRaw = Number(req.query.limit ?? 25);
    const offsetRaw = Number(req.query.offset ?? 0);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 50) : 25;
    const offset = Number.isFinite(offsetRaw) ? Math.max(Math.trunc(offsetRaw), 0) : 0;

    if (requestedBranchId) assertBranchAccess(req.auth!, requestedBranchId);

    // Resolve issuing store (defaults to Central Main Store)
    let warehouseId: string | null = null;
    if (requestedWhId) {
      const wh = queryOne<{ id: string; branch_id: string }>(
        `SELECT id, branch_id FROM warehouses WHERE id = ? AND organization_id = ?`,
        [requestedWhId, orgId],
      );
      if (wh && (req.auth!.hasOrgWideDepartmentAccess || req.auth!.allowedWarehouseIds.includes(wh.id) || req.auth!.allowedBranchIds.includes(wh.branch_id))) {
        warehouseId = wh.id;
      }
    }
    if (!warehouseId) {
      warehouseId = getCentralMainStoreId(orgId, requestedBranchId || req.auth!.allowedBranchIds[0] || null);
    }

    const whMeta = warehouseId
      ? queryOne<{ id: string; code: string; name: string }>(`SELECT id, code, name FROM warehouses WHERE id = ?`, [warehouseId])
      : null;

    const today = nowIso().slice(0, 10);
    const whereParts: string[] = [`p.organization_id = ?`, `p.status = 'ACTIVE'`];
    const filterParams: (string | number)[] = [orgId];

    if (categoryId && categoryId !== 'ALL') {
      whereParts.push(`p.category_id = ?`);
      filterParams.push(categoryId);
    }

    // Tokenized search so multi-word queries like "moxi 5ml" match across code, SKU, barcode, name, generic name
    const tokens = search
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 6);
    for (const token of tokens) {
      const like = `%${token}%`;
      whereParts.push(
        `(COALESCE(p.product_code, '') LIKE ? OR p.sku LIKE ? OR COALESCE(p.barcode, '') LIKE ? OR p.name LIKE ? OR COALESCE(p.generic_name, '') LIKE ?)`,
      );
      filterParams.push(like, like, like, like, like);
    }

    const whereSql = whereParts.join(' AND ');

    const countRow = queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt
       FROM products p
       JOIN product_categories c ON c.id = p.category_id
       WHERE ${whereSql}`,
      filterParams,
    );
    const total = countRow?.cnt ?? 0;

    const rows = queryAll<{
      id: string;
      product_code: string | null;
      sku: string;
      name: string;
      generic_name: string | null;
      category_id: string;
      category_name: string;
      issue_uom: string;
      standard_cost: number;
      selling_price: number;
      qty_on_hand: number;
      qty_reserved: number;
      avg_unit_cost: number;
      expired_qty: number;
    }>(
      `SELECT p.id, p.product_code, p.sku, p.name, p.generic_name,
              p.category_id, c.name AS category_name, p.issue_uom,
              p.standard_cost, p.selling_price,
              COALESCE(sb.qty_on_hand, 0) AS qty_on_hand,
              COALESCE(sb.qty_reserved, 0) AS qty_reserved,
              COALESCE(sb.avg_unit_cost, 0) AS avg_unit_cost,
              COALESCE((
                SELECT SUM(MAX(0, pb.qty_on_hand - pb.qty_reserved))
                FROM product_batches pb
                WHERE pb.warehouse_id = ?
                  AND pb.product_id = p.id
                  AND pb.expiry_date IS NOT NULL
                  AND substr(pb.expiry_date, 1, 10) < ?
              ), 0) AS expired_qty
       FROM products p
       JOIN product_categories c ON c.id = p.category_id
       LEFT JOIN stock_balances sb
         ON sb.product_id = p.id AND sb.organization_id = p.organization_id AND sb.warehouse_id = ?
       WHERE ${whereSql}
       ORDER BY
         CASE WHEN ? != '' AND UPPER(COALESCE(p.product_code, p.sku)) = UPPER(?) THEN 0
              WHEN ? != '' AND UPPER(COALESCE(p.product_code, p.sku)) LIKE UPPER(?) THEN 1
              ELSE 2 END,
         c.name ASC,
         p.name ASC
       LIMIT ? OFFSET ?`,
      [
        warehouseId || '',
        today,
        warehouseId || '',
        ...filterParams,
        search,
        search,
        search,
        `${search}%`,
        limit,
        offset,
      ],
    );

    const items = rows.map((r) => {
      const availableQty = Math.max(
        0,
        Number((r.qty_on_hand - r.qty_reserved - r.expired_qty).toFixed(3)),
      );
      const unitPrice =
        r.avg_unit_cost > 0 ? round2(r.avg_unit_cost) : r.standard_cost > 0 ? round2(r.standard_cost) : round2(r.selling_price || 0);
      return {
        id: r.id,
        itemCode: r.product_code || r.sku,
        sku: r.sku,
        name: r.name,
        genericName: r.generic_name,
        categoryId: r.category_id,
        categoryName: r.category_name,
        uom: r.issue_uom || 'UNIT',
        unitPrice,
        qtyOnHand: Number(r.qty_on_hand.toFixed(3)),
        qtyReserved: Number(r.qty_reserved.toFixed(3)),
        expiredQty: Number(r.expired_qty.toFixed(3)),
        availableQty,
      };
    });

    res.json({
      items,
      total,
      limit,
      offset,
      hasMore: offset + items.length < total,
      warehouse: whMeta,
    });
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
      const requestNumber = generateUniqueSirNumber(orgId, branchId);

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

router.post('/:id/approve', requirePermission(...APPROVE_ONLY_PERMS), (req, res, next) => {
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
      throw new AppError(
        403,
        'Only Central Main Store or authorized oversight managers can approve stock item requests',
        'CENTRAL_APPROVAL_REQUIRED',
      );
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

router.post('/:id/reject', requirePermission(...REJECT_ONLY_PERMS), (req, res, next) => {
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
      throw new AppError(
        403,
        'Only Central Main Store or authorized oversight managers can reject stock item requests',
        'CENTRAL_APPROVAL_REQUIRED',
      );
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
      warehouse_id: string | null;
      department_id: string | null;
      department_name: string;
      request_number: string;
      status: StockItemRequestStatus;
      issued_by_name: string | null;
      approved_by_name: string | null;
      notes: string | null;
    }>(`SELECT * FROM stock_item_requests WHERE id = ? AND organization_id = ?`, [id, orgId]);

    if (!existing) throw new AppError(404, 'Stock item request not found', 'NOT_FOUND');
    assertBranchAccess(req.auth!, existing.branch_id);
    if (!req.auth!.hasOrgWideDepartmentAccess) {
      throw new AppError(
        403,
        'Only Central Main Store staff can issue stock against approved requests',
        'CENTRAL_ISSUE_REQUIRED',
      );
    }
    if (existing.status !== 'APPROVED') {
      throw new AppError(400, `Only APPROVED requests can be issued (current: ${existing.status})`, 'INVALID_STATUS');
    }

    const now = nowIso();
    const issuerName = body.issuedByName?.trim() || existing.issued_by_name || req.auth!.fullName;
    const updatedNotes = body.notes ? `${existing.notes ? `${existing.notes}\n` : ''}Issued note: ${body.notes}` : existing.notes;

    const issueSummary = withTransaction(() => {
      const requestItems = queryAll<{
        id: string;
        product_id: string | null;
        item_code: string;
        item_description: string;
        qty: number;
      }>(
        `SELECT id, product_id, item_code, item_description, qty
         FROM stock_item_request_items
         WHERE request_id = ?
         ORDER BY line_no ASC`,
        [id],
      );

      const issueWarehouseId = existing.warehouse_id || getCentralMainStoreId(orgId, existing.branch_id);
      if (issueWarehouseId) {
        assertWarehouseAccess(req.auth!, issueWarehouseId);
      }

      // Aggregate quantities by catalog product_id so duplicate lines deduct cleanly in one FEFO transaction
      const productQtyMap = new Map<string, number>();
      let manualItemCount = 0;
      for (const item of requestItems) {
        if (item.product_id) {
          productQtyMap.set(item.product_id, Number(((productQtyMap.get(item.product_id) || 0) + Number(item.qty)).toFixed(4)));
        } else {
          manualItemCount += 1;
        }
      }

      let stockTxNumber: string | null = null;
      let issuedTotalCost = 0;
      let allocatedBatchCount = 0;
      let deptLedgerCreditedCount = 0;

      if (productQtyMap.size > 0) {
        if (!issueWarehouseId) {
          throw new AppError(400, 'No Central Main Store is configured to issue stock items', 'WAREHOUSE_NOT_FOUND');
        }

        const issueTx = issueStockFEFOAtomic({
          organizationId: orgId,
          branchId: existing.branch_id,
          warehouseId: issueWarehouseId,
          txType: 'STOCK_ITEM_REQUEST_ISSUE',
          referenceType: 'STOCK_ITEM_REQUEST',
          referenceId: id,
          notes: `Issued to ${existing.department_name} against ${existing.request_number}`,
          postedBy: req.auth!.userId,
          items: Array.from(productQtyMap.entries()).map(([productId, qty]) => ({ productId, qty })),
        });

        stockTxNumber = issueTx.txNumber;
        issuedTotalCost = issueTx.totalCost;
        allocatedBatchCount = issueTx.allocatedBatches.length;

        // Credit requesting department sub-store balance, batches, and ledger for tracked departments
        if (existing.department_id) {
          const dept = queryOne<{ id: string; branch_id: string; dept_type: string; name: string }>(
            `SELECT id, branch_id, dept_type, name FROM departments WHERE id = ? AND organization_id = ?`,
            [existing.department_id, orgId],
          );
          if (dept && !EXCLUDED_DEPT_TYPES.has(dept.dept_type.toUpperCase())) {
            for (const alloc of issueTx.allocatedBatches) {
              upsertBalanceAndCreditBatchAtomic({
                organizationId: orgId,
                branchId: dept.branch_id,
                departmentId: dept.id,
                productId: alloc.productId,
                sourceWarehouseId: issueWarehouseId,
                batchNumber: alloc.batchNumber,
                expiryDate: alloc.expiryDate,
                qty: alloc.qty,
                unitCost: alloc.unitCost,
                txNumber: issueTx.txNumber,
                txType: 'RECEIPT_FROM_WH',
                referenceType: 'STOCK_ITEM_REQUEST',
                referenceId: id,
                reason: `Issued from Central Main Store against ${existing.request_number}`,
                performedBy: req.auth!.userId,
                performedByName: issuerName,
                approvedBy: existing.approved_by_name,
              });
              deptLedgerCreditedCount += 1;
            }
          }
        }
      }

      execute(
        `UPDATE stock_item_requests
         SET status = 'ISSUED', warehouse_id = COALESCE(warehouse_id, ?), issued_by_user_id = ?, issued_by_name = ?, issued_at = ?,
             notes = ?, updated_at = ?
         WHERE id = ? AND organization_id = ?`,
        [issueWarehouseId, req.auth!.userId, issuerName, now, updatedNotes ?? null, now, id, orgId],
      );

      recordAudit({
        organizationId: orgId,
        branchId: existing.branch_id,
        userId: req.auth!.userId,
        action: 'STOCK_ITEM_REQUEST_ISSUE',
        entityType: 'STOCK_ITEM_REQUEST',
        entityId: id,
        details: {
          requestNumber: existing.request_number,
          departmentName: existing.department_name,
          warehouseId: issueWarehouseId,
          stockTxNumber,
          issuedTotalCost,
          catalogItemCount: productQtyMap.size,
          manualItemCount,
          allocatedBatchCount,
          deptLedgerCreditedCount,
          issuerName,
        },
      });

      return { stockTxNumber, issuedTotalCost, allocatedBatchCount, deptLedgerCreditedCount, manualItemCount };
    });

    res.json({ request: loadFullRequest(id, orgId), issueSummary });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requirePermission(...DELETE_PERMS), (req, res, next) => {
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
