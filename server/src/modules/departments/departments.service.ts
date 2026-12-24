import { execute, newId, nextDocNumber, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { seedDepartmentInventoryData } from '../../database/seedOphthalmology.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { assertBranchAccess, assertWarehouseAccess, type AuthContext } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { postBalancedJournal } from '../finance/finance.service.ts';
import { isExpiredDate, issueStockFEFOAtomic, receiveStockAtomic } from '../inventory/inventory.service.ts';

export const EXCLUDED_DEPT_TYPES = new Set(['OPTICAL', 'OPTICAL_SHOP', 'OPTICAL_WORKSHOP', 'PHARMACY']);
const EXCLUDED_WH_TYPES = new Set(['OPTICAL_SHOP', 'PHARMACY', 'WORKSHOP']);

export interface DeptRow {
  id: string;
  organization_id: string;
  branch_id: string;
  code: string;
  name: string;
  dept_type: string;
  cost_center_code: string | null;
  status: string;
  branch_name?: string;
}

export type ExpiryStatus =
  | 'EXPIRED'
  | 'EXPIRING_30D'
  | 'EXPIRING_60D'
  | 'EXPIRING_90D'
  | 'VALID'
  | 'NON_EXPIRING';

export function computeBatchExpiryMeta(
  expiryDate: string | null | undefined,
  today: string,
): { is_expired: boolean; days_remaining: number | null; expiry_status: ExpiryStatus } {
  if (!expiryDate) {
    return { is_expired: false, days_remaining: null, expiry_status: 'NON_EXPIRING' };
  }
  const cleanDate = expiryDate.slice(0, 10);
  const diffDays = Math.ceil(
    (new Date(cleanDate).getTime() - new Date(today).getTime()) / (24 * 60 * 60 * 1000),
  );
  if (diffDays < 0) {
    return { is_expired: true, days_remaining: diffDays, expiry_status: 'EXPIRED' };
  }
  if (diffDays <= 30) {
    return { is_expired: false, days_remaining: diffDays, expiry_status: 'EXPIRING_30D' };
  }
  if (diffDays <= 60) {
    return { is_expired: false, days_remaining: diffDays, expiry_status: 'EXPIRING_60D' };
  }
  if (diffDays <= 90) {
    return { is_expired: false, days_remaining: diffDays, expiry_status: 'EXPIRING_90D' };
  }
  return { is_expired: false, days_remaining: diffDays, expiry_status: 'VALID' };
}

export function ensureDepartmentCoaAndSeed(organizationId: string): void {
  seedDepartmentInventoryData(organizationId);
}

export function assertClinicalDepartmentAccess(auth: AuthContext, departmentId: string): DeptRow {
  const dept = queryOne<DeptRow>(
    `SELECT d.*, b.name AS branch_name
     FROM departments d
     JOIN branches b ON b.id = d.branch_id
     WHERE d.id = ? AND d.organization_id = ?`,
    [departmentId, auth.organizationId],
  );
  if (!dept) {
    throw new AppError(404, 'Department not found in your organization', 'DEPT_NOT_FOUND');
  }
  if (EXCLUDED_DEPT_TYPES.has(dept.dept_type.toUpperCase())) {
    throw new AppError(400, 'Optical Shop and Pharmacy use dedicated modules rather than Clinical Department Inventory', 'INVALID_DEPT_SCOPE');
  }
  assertBranchAccess(auth, dept.branch_id);
  if (!auth.hasOrgWideDepartmentAccess && !auth.allowedDepartmentIds.includes(dept.id)) {
    recordAudit({
      organizationId: auth.organizationId,
      branchId: dept.branch_id,
      userId: auth.userId,
      action: 'DEPARTMENT_ISOLATION_BLOCK',
      entityType: 'DEPARTMENT',
      entityId: dept.id,
      details: { departmentName: dept.name },
    });
    throw new AppError(
      403,
      'Department access denied — you can only access records belonging to your assigned department',
      'DEPARTMENT_FORBIDDEN',
    );
  }
  return dept;
}

function assertEligibleBranchWarehouse(auth: AuthContext, warehouseId: string, expectedBranchId: string): { id: string; name: string; branch_id: string; warehouse_type: string } {
  const { branchId } = assertWarehouseAccess(auth, warehouseId);
  if (branchId !== expectedBranchId) {
    throw new AppError(400, 'Warehouse must belong to the same branch as the clinical department', 'BRANCH_MISMATCH');
  }
  const wh = queryOne<{ id: string; name: string; branch_id: string; warehouse_type: string }>(
    `SELECT id, name, branch_id, warehouse_type FROM warehouses WHERE id = ? AND organization_id = ?`,
    [warehouseId, auth.organizationId],
  );
  if (!wh) throw new AppError(404, 'Warehouse not found', 'NOT_FOUND');
  if (EXCLUDED_WH_TYPES.has(wh.warehouse_type.toUpperCase())) {
    throw new AppError(400, 'Please select a Medical, Surgical, or Central Warehouse for clinical department supply', 'INVALID_WAREHOUSE_SCOPE');
  }
  return wh;
}

export function upsertBalanceAndCreditBatchAtomic(params: {
  organizationId: string;
  branchId: string;
  departmentId: string;
  productId: string;
  sourceWarehouseId?: string | null;
  batchNumber: string;
  expiryDate?: string | null;
  qty: number;
  unitCost: number;
  txNumber: string;
  txType: string;
  referenceType?: string;
  referenceId?: string;
  reason?: string;
  performedBy: string;
  performedByName: string;
  approvedBy?: string | null;
  minStock?: number;
  maxStock?: number;
}): { balanceAfter: number; totalValue: number } {
  if (params.qty <= 0) {
    throw new AppError(400, 'Credit quantity must be positive', 'INVALID_QTY');
  }

  const product = queryOne<{ id: string; name: string; expiry_tracked: number; standard_cost: number }>(
    `SELECT id, name, expiry_tracked, standard_cost FROM products WHERE id = ? AND organization_id = ?`,
    [params.productId, params.organizationId],
  );
  if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

  if (product.expiry_tracked && params.expiryDate && isExpiredDate(params.expiryDate)) {
    throw new AppError(400, `Cannot receive expired batch (${params.expiryDate}) for ${product.name}`, 'EXPIRED_STOCK');
  }

  const now = nowIso();
  const batchNum = params.batchNumber.trim() || 'NON-BATCH';
  const unitCost = Number((params.unitCost > 0 ? params.unitCost : product.standard_cost).toFixed(4));

  const existingBatch = queryOne<{ id: string; qty_on_hand: number }>(
    `SELECT id, qty_on_hand FROM department_stock_batches WHERE department_id = ? AND product_id = ? AND batch_number = ?`,
    [params.departmentId, params.productId, batchNum],
  );

  if (existingBatch) {
    execute(
      `UPDATE department_stock_batches
       SET qty_on_hand = qty_on_hand + ?,
           unit_cost = ?,
           expiry_date = COALESCE(?, expiry_date),
           source_warehouse_id = COALESCE(?, source_warehouse_id)
       WHERE id = ?`,
      [params.qty, unitCost, params.expiryDate ?? null, params.sourceWarehouseId ?? null, existingBatch.id],
    );
  } else {
    execute(
      `INSERT INTO department_stock_batches
       (id, organization_id, branch_id, department_id, product_id, source_warehouse_id, batch_number, expiry_date, qty_on_hand, qty_reserved, unit_cost, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [
        newId('dbat'),
        params.organizationId,
        params.branchId,
        params.departmentId,
        params.productId,
        params.sourceWarehouseId ?? null,
        batchNum,
        params.expiryDate ?? null,
        params.qty,
        unitCost,
        now,
      ],
    );
  }

  const existingBal = queryOne<{ id: string; qty_on_hand: number; avg_unit_cost: number; min_stock: number; max_stock: number }>(
    `SELECT id, qty_on_hand, avg_unit_cost, min_stock, max_stock FROM department_stock_balances WHERE department_id = ? AND product_id = ?`,
    [params.departmentId, params.productId],
  );

  let balanceAfter = params.qty;
  if (existingBal) {
    balanceAfter = Number((existingBal.qty_on_hand + params.qty).toFixed(4));
    const newAvg =
      balanceAfter > 0
        ? (existingBal.qty_on_hand * existingBal.avg_unit_cost + params.qty * unitCost) / balanceAfter
        : unitCost;
    execute(
      `UPDATE department_stock_balances
       SET qty_on_hand = ?,
           avg_unit_cost = ?,
           min_stock = COALESCE(?, min_stock),
           max_stock = COALESCE(?, max_stock),
           updated_at = ?
       WHERE id = ?`,
      [
        balanceAfter,
        Number(newAvg.toFixed(4)),
        params.minStock !== undefined ? params.minStock : null,
        params.maxStock !== undefined ? params.maxStock : null,
        now,
        existingBal.id,
      ],
    );
  } else {
    execute(
      `INSERT INTO department_stock_balances
       (id, organization_id, branch_id, department_id, product_id, qty_on_hand, qty_reserved, min_stock, max_stock, reorder_qty, avg_unit_cost, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
      [
        newId('dsb'),
        params.organizationId,
        params.branchId,
        params.departmentId,
        params.productId,
        params.qty,
        params.minStock ?? 0,
        params.maxStock ?? 0,
        params.maxStock && params.minStock ? Math.max(0, params.maxStock - params.minStock) : 0,
        unitCost,
        now,
      ],
    );
  }

  const lineVal = Number((params.qty * unitCost).toFixed(2));
  execute(
    `INSERT INTO department_stock_ledger
     (id, organization_id, branch_id, department_id, product_id, batch_number, expiry_date, tx_number, tx_type, qty_delta, balance_after, unit_cost, total_value, reference_type, reference_id, reason, performed_by, performed_by_name, approved_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      newId('dlgr'),
      params.organizationId,
      params.branchId,
      params.departmentId,
      params.productId,
      batchNum,
      params.expiryDate ?? null,
      params.txNumber,
      params.txType,
      params.qty,
      balanceAfter,
      unitCost,
      lineVal,
      params.referenceType ?? null,
      params.referenceId ?? null,
      params.reason ?? null,
      params.performedBy,
      params.performedByName,
      params.approvedBy ?? null,
      now,
    ],
  );

  return { balanceAfter, totalValue: lineVal };
}

function deductDepartmentFEFOAtomic(params: {
  organizationId: string;
  branchId: string;
  departmentId: string;
  productId: string;
  qty: number;
  preferredBatchNumber?: string | null;
  exactBatchRequired?: boolean;
  allowExpiredDisposal?: boolean;
  txNumber: string;
  txType: string;
  referenceType?: string;
  referenceId?: string;
  patientOrCaseRef?: string | null;
  reason?: string | null;
  performedBy: string;
  performedByName: string;
  approvedBy?: string | null;
}): {
  totalCost: number;
  balanceAfter: number;
  allocatedBatches: Array<{ batchNumber: string; expiryDate: string | null; qty: number; unitCost: number }>;
} {
  if (params.qty <= 0) {
    throw new AppError(400, 'Deduction quantity must be positive', 'INVALID_QTY');
  }

  const product = queryOne<{ id: string; name: string; standard_cost: number }>(
    `SELECT id, name, standard_cost FROM products WHERE id = ? AND organization_id = ?`,
    [params.productId, params.organizationId],
  );
  if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

  const bal = queryOne<{ id: string; qty_on_hand: number; qty_reserved: number; avg_unit_cost: number }>(
    `SELECT id, qty_on_hand, qty_reserved, avg_unit_cost FROM department_stock_balances WHERE department_id = ? AND product_id = ?`,
    [params.departmentId, params.productId],
  );

  const availBal = (bal?.qty_on_hand ?? 0) - (bal?.qty_reserved ?? 0);
  if (!bal || availBal + 0.0001 < params.qty) {
    throw new AppError(
      409,
      `Insufficient department stock for ${product.name}. Available: ${Math.max(0, availBal)}, Requested: ${params.qty}`,
      'INSUFFICIENT_DEPT_STOCK',
    );
  }

  const now = nowIso();
  const today = now.slice(0, 10);

  let batches = queryAll<{
    id: string;
    batch_number: string;
    expiry_date: string | null;
    qty_on_hand: number;
    qty_reserved: number;
    unit_cost: number;
  }>(
    `SELECT id, batch_number, expiry_date, qty_on_hand, qty_reserved, unit_cost
     FROM department_stock_batches
     WHERE department_id = ? AND product_id = ? AND (qty_on_hand - qty_reserved) > 0
     ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date ASC, received_at ASC`,
    [params.departmentId, params.productId],
  );

  if (params.exactBatchRequired && params.preferredBatchNumber) {
    batches = batches.filter((b) => b.batch_number === params.preferredBatchNumber);
  }

  if (!params.allowExpiredDisposal) {
    batches = batches.filter((b) => !b.expiry_date || b.expiry_date.slice(0, 10) >= today);
  }

  if (!params.exactBatchRequired && params.preferredBatchNumber) {
    const idx = batches.findIndex((b) => b.batch_number === params.preferredBatchNumber);
    if (idx > 0) {
      const [picked] = batches.splice(idx, 1);
      batches.unshift(picked);
    }
  }

  const eligibleQty = batches.reduce((s, b) => s + Math.max(0, b.qty_on_hand - b.qty_reserved), 0);
  if (eligibleQty + 0.0001 < params.qty) {
    throw new AppError(
      409,
      params.exactBatchRequired && params.preferredBatchNumber
        ? `Insufficient eligible stock in batch ${params.preferredBatchNumber} for ${product.name}. Eligible: ${eligibleQty}, Requested: ${params.qty}`
        : `Insufficient non-expired FEFO batch stock in department for ${product.name}. Eligible FEFO qty: ${eligibleQty}, Requested: ${params.qty}`,
      'EXPIRED_OR_INSUFFICIENT_DEPT_BATCH',
    );
  }

  let remaining = params.qty;
  let runningBalance = bal.qty_on_hand;
  let totalCost = 0;
  const allocatedBatches: Array<{ batchNumber: string; expiryDate: string | null; qty: number; unitCost: number }> = [];

  for (const b of batches) {
    if (remaining <= 0) break;
    const avail = Math.max(0, b.qty_on_hand - b.qty_reserved);
    if (avail <= 0) continue;
    const take = Math.min(remaining, avail);

    const upd = execute(
      `UPDATE department_stock_batches SET qty_on_hand = qty_on_hand - ? WHERE id = ? AND (qty_on_hand - qty_reserved) >= ?`,
      [take, b.id, take],
    );
    if (upd.changes === 0) {
      throw new AppError(409, `Concurrent department batch update conflict for ${b.batch_number}`, 'CONCURRENCY_CONFLICT');
    }

    const unitCost = Number((b.unit_cost || bal.avg_unit_cost || product.standard_cost).toFixed(4));
    const lineVal = Number((take * unitCost).toFixed(2));
    totalCost += lineVal;
    runningBalance = Number((runningBalance - take).toFixed(4));

    execute(
      `INSERT INTO department_stock_ledger
       (id, organization_id, branch_id, department_id, product_id, batch_number, expiry_date, tx_number, tx_type, qty_delta, balance_after, unit_cost, total_value, reference_type, reference_id, patient_or_case_ref, reason, performed_by, performed_by_name, approved_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId('dlgr'),
        params.organizationId,
        params.branchId,
        params.departmentId,
        params.productId,
        b.batch_number,
        b.expiry_date,
        params.txNumber,
        params.txType,
        -take,
        runningBalance,
        unitCost,
        -lineVal,
        params.referenceType ?? null,
        params.referenceId ?? null,
        params.patientOrCaseRef ?? null,
        params.reason ?? null,
        params.performedBy,
        params.performedByName,
        params.approvedBy ?? null,
        now,
      ],
    );

    allocatedBatches.push({ batchNumber: b.batch_number, expiryDate: b.expiry_date, qty: take, unitCost });
    remaining = Number((remaining - take).toFixed(4));
  }

  const updBal = execute(
    `UPDATE department_stock_balances SET qty_on_hand = qty_on_hand - ?, updated_at = ? WHERE id = ? AND (qty_on_hand - qty_reserved) >= ?`,
    [params.qty, now, bal.id, params.qty],
  );
  if (updBal.changes === 0) {
    throw new AppError(409, `Concurrent department stock balance conflict for ${product.name}`, 'CONCURRENCY_CONFLICT');
  }

  return {
    totalCost: Number(totalCost.toFixed(2)),
    balanceAfter: runningBalance,
    allocatedBatches,
  };
}

export function getDepartmentDashboardData(auth: AuthContext, filters: { departmentId?: string; branchId?: string }) {
  ensureDepartmentCoaAndSeed(auth.organizationId);
  const orgId = auth.organizationId;

  const departments = queryAll<DeptRow>(
    `SELECT d.*, b.name AS branch_name
     FROM departments d
     JOIN branches b ON b.id = d.branch_id
     WHERE d.organization_id = ?
       AND d.status = 'ACTIVE'
       AND UPPER(d.dept_type) NOT IN ('OPTICAL', 'OPTICAL_SHOP', 'OPTICAL_WORKSHOP', 'PHARMACY')
     ORDER BY b.is_head_office DESC, b.name, d.name`,
    [orgId],
  ).filter((d) => {
    if (!auth.isSuperAdmin && !auth.allowedBranchIds.includes(d.branch_id)) return false;
    if (!auth.hasOrgWideDepartmentAccess && !auth.allowedDepartmentIds.includes(d.id)) return false;
    if (filters.branchId && d.branch_id !== filters.branchId) return false;
    return true;
  });

  if (filters.departmentId) {
    assertClinicalDepartmentAccess(auth, filters.departmentId);
  }

  const warehouses = queryAll<{ id: string; branch_id: string; code: string; name: string; warehouse_type: string; branch_name: string }>(
    `SELECT w.id, w.branch_id, w.code, w.name, w.warehouse_type, b.name AS branch_name
     FROM warehouses w
     JOIN branches b ON b.id = w.branch_id
     WHERE w.organization_id = ?
       AND w.status = 'ACTIVE'
       AND UPPER(w.warehouse_type) NOT IN ('OPTICAL_SHOP', 'PHARMACY', 'WORKSHOP')
     ORDER BY b.name, w.name`,
    [orgId],
  ).filter((w) => auth.isSuperAdmin || auth.allowedWarehouseIds.includes(w.id));

  const scopeDeptIds = filters.departmentId
    ? [filters.departmentId]
    : departments.map((d) => d.id);

  if (scopeDeptIds.length === 0) {
    return {
      departments,
      warehouses,
      kpis: {
        skuCount: 0,
        totalUnits: 0,
        totalValuation: 0,
        lowStockCount: 0,
        expiredBatchQty: 0,
        expiringSoonBatchCount: 0,
        pendingTransfersCount: 0,
        pendingAdjustmentsCount: 0,
        monthlyConsumptionValue: 0,
      },
      reorderAlerts: [],
      expiryWatchlist: [],
      recentLedger: [],
    };
  }

  const placeholders = scopeDeptIds.map(() => '?').join(',');
  const today = nowIso().slice(0, 10);
  const plus90 = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const minus30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const balances = queryAll<{
    id: string;
    department_id: string;
    department_name: string;
    branch_id: string;
    branch_name: string;
    product_id: string;
    sku: string;
    product_name: string;
    issue_uom: string;
    qty_on_hand: number;
    min_stock: number;
    max_stock: number;
    reorder_qty: number;
    avg_unit_cost: number;
    standard_cost: number;
  }>(
    `SELECT dsb.*, d.name AS department_name, b.name AS branch_name,
            p.sku, p.name AS product_name, p.issue_uom, p.standard_cost
     FROM department_stock_balances dsb
     JOIN departments d ON d.id = dsb.department_id
     JOIN branches b ON b.id = dsb.branch_id
     JOIN products p ON p.id = dsb.product_id
     WHERE dsb.organization_id = ? AND dsb.department_id IN (${placeholders})
     ORDER BY d.name, p.name`,
    [orgId, ...scopeDeptIds],
  );

  const batches = queryAll<{
    id: string;
    department_id: string;
    department_name: string;
    product_id: string;
    sku: string;
    product_name: string;
    issue_uom: string;
    batch_number: string;
    expiry_date: string | null;
    qty_on_hand: number;
    unit_cost: number;
  }>(
    `SELECT db.*, d.name AS department_name, p.sku, p.name AS product_name, p.issue_uom
     FROM department_stock_batches db
     JOIN departments d ON d.id = db.department_id
     JOIN products p ON p.id = db.product_id
     WHERE db.organization_id = ? AND db.department_id IN (${placeholders}) AND db.qty_on_hand > 0
     ORDER BY CASE WHEN db.expiry_date IS NULL THEN 1 ELSE 0 END, db.expiry_date ASC`,
    [orgId, ...scopeDeptIds],
  );

  // Open requisitions per department + product so alerts show open orders
  const openReqs = queryAll<{ department_id: string; product_id: string; open_qty: number; req_number: string }>(
    `SELECT dr.department_id, dri.product_id,
            SUM(MAX(0, dri.qty_requested - dri.qty_issued)) AS open_qty,
            MAX(dr.req_number) AS req_number
     FROM department_requisitions dr
     JOIN department_requisition_items dri ON dri.requisition_id = dr.id
     WHERE dr.organization_id = ? AND dr.status IN ('APPROVED', 'PARTIALLY_ISSUED')
     GROUP BY dr.department_id, dri.product_id`,
    [orgId],
  );
  const openReqMap = new Map(openReqs.map((r) => [`${r.department_id}::${r.product_id}`, r]));

  const nonExpiredByDeptProd = new Map<string, number>();
  let expiredBatchQty = 0;
  let expiringSoonBatchCount = 0;
  const expiryWatchlist: Array<{
    id: string;
    department_id: string;
    department_name: string;
    product_id: string;
    sku: string;
    product_name: string;
    issue_uom: string;
    batch_number: string;
    expiry_date: string;
    qty_on_hand: number;
    unit_cost: number;
    expiry_state: 'EXPIRED' | 'EXPIRING_SOON';
    days_remaining: number;
  }> = [];

  for (const b of batches) {
    const key = `${b.department_id}::${b.product_id}`;
    const isExp = Boolean(b.expiry_date && b.expiry_date.slice(0, 10) < today);
    if (!isExp) {
      nonExpiredByDeptProd.set(key, (nonExpiredByDeptProd.get(key) || 0) + b.qty_on_hand);
    } else {
      expiredBatchQty += b.qty_on_hand;
    }

    if (b.expiry_date && b.expiry_date.slice(0, 10) <= plus90) {
      const diffDays = Math.ceil((new Date(b.expiry_date.slice(0, 10)).getTime() - new Date(today).getTime()) / (24 * 60 * 60 * 1000));
      if (!isExp) expiringSoonBatchCount += 1;
      expiryWatchlist.push({
        id: b.id,
        department_id: b.department_id,
        department_name: b.department_name,
        product_id: b.product_id,
        sku: b.sku,
        product_name: b.product_name,
        issue_uom: b.issue_uom,
        batch_number: b.batch_number,
        expiry_date: b.expiry_date,
        qty_on_hand: b.qty_on_hand,
        unit_cost: b.unit_cost,
        expiry_state: isExp ? 'EXPIRED' : 'EXPIRING_SOON',
        days_remaining: diffDays,
      });
    }
  }

  let totalUnits = 0;
  let totalValuation = 0;
  const reorderAlerts: Array<{
    department_id: string;
    department_name: string;
    branch_id: string;
    product_id: string;
    sku: string;
    product_name: string;
    issue_uom: string;
    qty_on_hand: number;
    usable_qty: number;
    min_stock: number;
    max_stock: number;
    suggested_replenish_qty: number;
    severity: 'CRITICAL' | 'LOW';
    open_req_number: string | null;
    open_req_qty: number;
  }> = [];

  for (const row of balances) {
    totalUnits += row.qty_on_hand;
    totalValuation += row.qty_on_hand * (row.avg_unit_cost || row.standard_cost);
    const usableQty = nonExpiredByDeptProd.get(`${row.department_id}::${row.product_id}`) ?? 0;

    if (row.min_stock > 0 && usableQty <= row.min_stock) {
      const targetMax = row.max_stock > row.min_stock ? row.max_stock : row.min_stock * 2;
      const suggested = Math.max(row.reorder_qty || 0, Math.ceil(targetMax - usableQty), 1);
      const openReq = openReqMap.get(`${row.department_id}::${row.product_id}`);
      reorderAlerts.push({
        department_id: row.department_id,
        department_name: row.department_name,
        branch_id: row.branch_id,
        product_id: row.product_id,
        sku: row.sku,
        product_name: row.product_name,
        issue_uom: row.issue_uom,
        qty_on_hand: row.qty_on_hand,
        usable_qty: usableQty,
        min_stock: row.min_stock,
        max_stock: row.max_stock,
        suggested_replenish_qty: suggested,
        severity: usableQty <= Math.max(1, Math.floor(row.min_stock * 0.5)) ? 'CRITICAL' : 'LOW',
        open_req_number: openReq && openReq.open_qty > 0 ? openReq.req_number : null,
        open_req_qty: openReq?.open_qty || 0,
      });
    }
  }

  const pendingTransfers = queryOne<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM department_transfers
     WHERE organization_id = ? AND status IN ('PENDING_AUTH', 'AUTHORIZED', 'IN_TRANSIT')
       AND (from_department_id IN (${placeholders}) OR to_department_id IN (${placeholders}))`,
    [orgId, ...scopeDeptIds, ...scopeDeptIds],
  )?.cnt ?? 0;

  const pendingAdjustments = queryOne<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM department_stock_adjustments
     WHERE organization_id = ? AND status = 'PENDING_APPROVAL' AND department_id IN (${placeholders})`,
    [orgId, ...scopeDeptIds],
  )?.cnt ?? 0;

  const consumptionRow = queryOne<{ val: number }>(
    `SELECT COALESCE(SUM(ABS(total_value)), 0) AS val
     FROM department_stock_ledger
     WHERE organization_id = ? AND department_id IN (${placeholders}) AND tx_type = 'CONSUMPTION' AND created_at >= ?`,
    [orgId, ...scopeDeptIds, minus30],
  );

  const recentLedger = queryAll(
    `SELECT dl.*, d.name AS department_name, p.sku, p.name AS product_name, p.issue_uom
     FROM department_stock_ledger dl
     JOIN departments d ON d.id = dl.department_id
     JOIN products p ON p.id = dl.product_id
     WHERE dl.organization_id = ? AND dl.department_id IN (${placeholders})
     ORDER BY dl.created_at DESC
     LIMIT 15`,
    [orgId, ...scopeDeptIds],
  );

  return {
    departments,
    warehouses,
    kpis: {
      skuCount: balances.filter((b) => b.qty_on_hand > 0).length,
      totalUnits: Number(totalUnits.toFixed(2)),
      totalValuation: Number(totalValuation.toFixed(2)),
      lowStockCount: reorderAlerts.length,
      expiredBatchQty: Number(expiredBatchQty.toFixed(2)),
      expiringSoonBatchCount,
      pendingTransfersCount: pendingTransfers,
      pendingAdjustmentsCount: pendingAdjustments,
      monthlyConsumptionValue: Number((consumptionRow?.val ?? 0).toFixed(2)),
    },
    reorderAlerts,
    expiryWatchlist,
    recentLedger,
  };
}

export function getDepartmentStockWithBatches(auth: AuthContext, departmentId: string, search?: string) {
  ensureDepartmentCoaAndSeed(auth.organizationId);
  const dept = assertClinicalDepartmentAccess(auth, departmentId);
  const today = nowIso().slice(0, 10);

  const balances = queryAll<{
    id: string;
    organization_id: string;
    branch_id: string;
    department_id: string;
    product_id: string;
    qty_on_hand: number;
    qty_reserved: number;
    min_stock: number;
    max_stock: number;
    reorder_qty: number;
    avg_unit_cost: number;
    updated_at: string;
    sku: string;
    barcode: string | null;
    product_name: string;
    generic_name: string | null;
    issue_uom: string;
    standard_cost: number;
    category_name: string | null;
  }>(
    `SELECT dsb.*, p.sku, p.barcode, p.name AS product_name, p.generic_name, p.issue_uom, p.standard_cost,
            pc.name AS category_name
     FROM department_stock_balances dsb
     JOIN products p ON p.id = dsb.product_id
     LEFT JOIN product_categories pc ON pc.id = p.category_id
     WHERE dsb.organization_id = ? AND dsb.department_id = ?
     ORDER BY p.name`,
    [auth.organizationId, dept.id],
  );

  const batches = queryAll<{
    id: string;
    product_id: string;
    source_warehouse_id: string | null;
    batch_number: string;
    expiry_date: string | null;
    qty_on_hand: number;
    qty_reserved: number;
    unit_cost: number;
    received_at: string;
    warehouse_name: string | null;
  }>(
    `SELECT db.*, w.name AS warehouse_name
     FROM department_stock_batches db
     LEFT JOIN warehouses w ON w.id = db.source_warehouse_id
     WHERE db.organization_id = ? AND db.department_id = ? AND db.qty_on_hand > 0
     ORDER BY CASE WHEN db.expiry_date IS NULL THEN 1 ELSE 0 END, db.expiry_date ASC, db.received_at ASC`,
    [auth.organizationId, dept.id],
  );

  const q = (search || '').trim().toLowerCase();

  const items = balances
    .filter((b) => {
      if (!q) return true;
      const batchMatch = batches.some(
        (bt) => bt.product_id === b.product_id && bt.batch_number.toLowerCase().includes(q),
      );
      return (
        b.product_name.toLowerCase().includes(q) ||
        b.sku.toLowerCase().includes(q) ||
        (b.barcode || '').toLowerCase().includes(q) ||
        (b.generic_name || '').toLowerCase().includes(q) ||
        batchMatch
      );
    })
    .map((b) => {
      const prodBatches = batches
        .filter((bt) => bt.product_id === b.product_id)
        .map((bt) => {
          const meta = computeBatchExpiryMeta(bt.expiry_date, today);
          return {
            ...bt,
            is_expired: meta.is_expired,
            days_remaining: meta.days_remaining,
            expiry_status: meta.expiry_status,
          };
        });
      const expiredQty = prodBatches.filter((bt) => bt.is_expired).reduce((s, bt) => s + bt.qty_on_hand, 0);
      const usableQty = Math.max(0, b.qty_on_hand - expiredQty);

      let stockStatus: 'CRITICAL' | 'LOW' | 'OVERSTOCK' | 'OK' = 'OK';
      if (b.min_stock > 0 && usableQty <= Math.max(1, Math.floor(b.min_stock * 0.5))) {
        stockStatus = 'CRITICAL';
      } else if (b.min_stock > 0 && usableQty <= b.min_stock) {
        stockStatus = 'LOW';
      } else if (b.max_stock > 0 && b.qty_on_hand > b.max_stock) {
        stockStatus = 'OVERSTOCK';
      }

      return {
        ...b,
        usable_qty: Number(usableQty.toFixed(2)),
        expired_qty: Number(expiredQty.toFixed(2)),
        stock_value: Number((b.qty_on_hand * (b.avg_unit_cost || b.standard_cost)).toFixed(2)),
        stock_status: stockStatus,
        batches: prodBatches,
      };
    });

  return { department: dept, items };
}

export function getEligibleWarehouseBatches(auth: AuthContext, warehouseId: string, productId?: string) {
  assertWarehouseAccess(auth, warehouseId);
  const today = nowIso().slice(0, 10);

  let sql = `
    SELECT pb.id, pb.warehouse_id, pb.product_id, pb.batch_number, pb.expiry_date,
           pb.qty_on_hand, pb.qty_reserved, pb.unit_cost, pb.location_code, pb.received_at,
           p.sku, p.name AS product_name, p.issue_uom, w.name AS warehouse_name
    FROM product_batches pb
    JOIN products p ON p.id = pb.product_id
    JOIN warehouses w ON w.id = pb.warehouse_id
    WHERE pb.organization_id = ? AND pb.warehouse_id = ? AND (pb.qty_on_hand - pb.qty_reserved) > 0
  `;
  const params: string[] = [auth.organizationId, warehouseId];
  if (productId) {
    sql += ` AND pb.product_id = ?`;
    params.push(productId);
  }
  sql += ` ORDER BY CASE WHEN pb.expiry_date IS NULL THEN 1 ELSE 0 END, pb.expiry_date ASC, pb.received_at ASC`;

  const batches = queryAll<{
    id: string;
    warehouse_id: string;
    product_id: string;
    batch_number: string;
    expiry_date: string | null;
    qty_on_hand: number;
    qty_reserved: number;
    unit_cost: number;
    location_code: string | null;
    received_at: string;
    sku: string;
    product_name: string;
    issue_uom: string;
    warehouse_name: string;
  }>(sql, params)
    .map((b) => {
      const meta = computeBatchExpiryMeta(b.expiry_date, today);
      return {
        ...b,
        qty_available: Math.max(0, Number((b.qty_on_hand - b.qty_reserved).toFixed(4))),
        ...meta,
      };
    })
    .filter((b) => !b.is_expired);

  return { batches };
}

export interface UnifiedBatchRecord {
  id: string;
  location_kind: 'DEPARTMENT' | 'WAREHOUSE';
  location_id: string;
  location_code: string;
  location_name: string;
  location_type: string;
  branch_id: string;
  branch_name: string;
  product_id: string;
  sku: string;
  product_name: string;
  category_name: string | null;
  issue_uom: string;
  batch_number: string;
  expiry_date: string | null;
  days_remaining: number | null;
  expiry_status: ExpiryStatus;
  is_expired: boolean;
  qty_on_hand: number;
  qty_reserved: number;
  qty_available: number;
  unit_cost: number;
  total_value: number;
  source_warehouse_name: string | null;
  location_code_bin: string | null;
  received_at: string;
  batch_tracked: number;
  expiry_tracked: number;
}

export function getUnifiedBatchExpiryRegistry(
  auth: AuthContext,
  filters: {
    scope?: 'ALL' | 'DEPARTMENTS' | 'STORES';
    branchId?: string;
    departmentId?: string;
    warehouseId?: string;
    storeType?: string;
    expiryStatus?: string;
    search?: string;
  },
) {
  ensureDepartmentCoaAndSeed(auth.organizationId);
  const orgId = auth.organizationId;
  const today = nowIso().slice(0, 10);

  if (filters.branchId) assertBranchAccess(auth, filters.branchId);
  if (filters.departmentId) assertClinicalDepartmentAccess(auth, filters.departmentId);
  if (filters.warehouseId) assertWarehouseAccess(auth, filters.warehouseId);

  const scope = filters.scope || 'ALL';
  const records: UnifiedBatchRecord[] = [];

  if (scope !== 'STORES' && !filters.warehouseId) {
    const deptSql = `
      SELECT db.id, db.branch_id, db.department_id, db.product_id, db.batch_number, db.expiry_date,
             db.qty_on_hand, db.qty_reserved, db.unit_cost, db.received_at,
             d.code AS dept_code, d.name AS dept_name, d.dept_type,
             b.name AS branch_name,
             p.sku, p.name AS product_name, p.issue_uom, p.batch_tracked, p.expiry_tracked,
             pc.name AS category_name,
             w.name AS source_warehouse_name
      FROM department_stock_batches db
      JOIN departments d ON d.id = db.department_id
      JOIN branches b ON b.id = db.branch_id
      JOIN products p ON p.id = db.product_id
      LEFT JOIN product_categories pc ON pc.id = p.category_id
      LEFT JOIN warehouses w ON w.id = db.source_warehouse_id
      WHERE db.organization_id = ?
        AND db.qty_on_hand > 0
        AND d.status = 'ACTIVE'
        AND UPPER(d.dept_type) NOT IN ('OPTICAL', 'OPTICAL_SHOP', 'OPTICAL_WORKSHOP', 'PHARMACY')
    `;
    const deptRows = queryAll<{
      id: string;
      branch_id: string;
      department_id: string;
      product_id: string;
      batch_number: string;
      expiry_date: string | null;
      qty_on_hand: number;
      qty_reserved: number;
      unit_cost: number;
      received_at: string;
      dept_code: string;
      dept_name: string;
      dept_type: string;
      branch_name: string;
      sku: string;
      product_name: string;
      issue_uom: string;
      batch_tracked: number;
      expiry_tracked: number;
      category_name: string | null;
      source_warehouse_name: string | null;
    }>(deptSql, [orgId]).filter((r) => {
      if (!auth.isSuperAdmin && !auth.allowedBranchIds.includes(r.branch_id)) return false;
      if (!auth.hasOrgWideDepartmentAccess && !auth.allowedDepartmentIds.includes(r.department_id)) return false;
      if (filters.branchId && r.branch_id !== filters.branchId) return false;
      if (filters.departmentId && r.department_id !== filters.departmentId) return false;
      if (filters.storeType && filters.storeType !== 'ALL' && r.dept_type.toUpperCase() !== filters.storeType.toUpperCase()) {
        return false;
      }
      return true;
    });

    for (const r of deptRows) {
      const meta = computeBatchExpiryMeta(r.expiry_date, today);
      const qtyAvailable = Math.max(0, Number((r.qty_on_hand - r.qty_reserved).toFixed(4)));
      records.push({
        id: r.id,
        location_kind: 'DEPARTMENT',
        location_id: r.department_id,
        location_code: r.dept_code,
        location_name: r.dept_name,
        location_type: r.dept_type,
        branch_id: r.branch_id,
        branch_name: r.branch_name,
        product_id: r.product_id,
        sku: r.sku,
        product_name: r.product_name,
        category_name: r.category_name,
        issue_uom: r.issue_uom,
        batch_number: r.batch_number,
        expiry_date: r.expiry_date ? r.expiry_date.slice(0, 10) : null,
        days_remaining: meta.days_remaining,
        expiry_status: meta.expiry_status,
        is_expired: meta.is_expired,
        qty_on_hand: r.qty_on_hand,
        qty_reserved: r.qty_reserved,
        qty_available: qtyAvailable,
        unit_cost: r.unit_cost,
        total_value: Number((r.qty_on_hand * r.unit_cost).toFixed(2)),
        source_warehouse_name: r.source_warehouse_name,
        location_code_bin: null,
        received_at: r.received_at,
        batch_tracked: r.batch_tracked,
        expiry_tracked: r.expiry_tracked,
      });
    }
  }

  if (scope !== 'DEPARTMENTS' && !filters.departmentId) {
    const whSql = `
      SELECT pb.id, pb.branch_id, pb.warehouse_id, pb.product_id, pb.batch_number, pb.expiry_date,
             pb.qty_on_hand, pb.qty_reserved, pb.unit_cost, pb.location_code, pb.received_at,
             w.code AS wh_code, w.name AS wh_name, w.warehouse_type,
             b.name AS branch_name,
             p.sku, p.name AS product_name, p.issue_uom, p.batch_tracked, p.expiry_tracked,
             pc.name AS category_name
      FROM product_batches pb
      JOIN warehouses w ON w.id = pb.warehouse_id
      JOIN branches b ON b.id = pb.branch_id
      JOIN products p ON p.id = pb.product_id
      LEFT JOIN product_categories pc ON pc.id = p.category_id
      WHERE pb.organization_id = ?
        AND pb.qty_on_hand > 0
        AND w.status = 'ACTIVE'
    `;
    const whRows = queryAll<{
      id: string;
      branch_id: string;
      warehouse_id: string;
      product_id: string;
      batch_number: string;
      expiry_date: string | null;
      qty_on_hand: number;
      qty_reserved: number;
      unit_cost: number;
      location_code: string | null;
      received_at: string;
      wh_code: string;
      wh_name: string;
      warehouse_type: string;
      branch_name: string;
      sku: string;
      product_name: string;
      issue_uom: string;
      batch_tracked: number;
      expiry_tracked: number;
      category_name: string | null;
    }>(whSql, [orgId]).filter((r) => {
      if (!auth.isSuperAdmin && !auth.allowedWarehouseIds.includes(r.warehouse_id)) return false;
      if (!auth.isSuperAdmin && !auth.allowedBranchIds.includes(r.branch_id)) return false;
      if (filters.branchId && r.branch_id !== filters.branchId) return false;
      if (filters.warehouseId && r.warehouse_id !== filters.warehouseId) return false;
      if (filters.storeType && filters.storeType !== 'ALL' && r.warehouse_type.toUpperCase() !== filters.storeType.toUpperCase()) {
        return false;
      }
      return true;
    });

    for (const r of whRows) {
      const meta = computeBatchExpiryMeta(r.expiry_date, today);
      const qtyAvailable = Math.max(0, Number((r.qty_on_hand - r.qty_reserved).toFixed(4)));
      records.push({
        id: r.id,
        location_kind: 'WAREHOUSE',
        location_id: r.warehouse_id,
        location_code: r.wh_code,
        location_name: r.wh_name,
        location_type: r.warehouse_type,
        branch_id: r.branch_id,
        branch_name: r.branch_name,
        product_id: r.product_id,
        sku: r.sku,
        product_name: r.product_name,
        category_name: r.category_name,
        issue_uom: r.issue_uom,
        batch_number: r.batch_number,
        expiry_date: r.expiry_date ? r.expiry_date.slice(0, 10) : null,
        days_remaining: meta.days_remaining,
        expiry_status: meta.expiry_status,
        is_expired: meta.is_expired,
        qty_on_hand: r.qty_on_hand,
        qty_reserved: r.qty_reserved,
        qty_available: qtyAvailable,
        unit_cost: r.unit_cost,
        total_value: Number((r.qty_on_hand * r.unit_cost).toFixed(2)),
        source_warehouse_name: null,
        location_code_bin: r.location_code,
        received_at: r.received_at,
        batch_tracked: r.batch_tracked,
        expiry_tracked: r.expiry_tracked,
      });
    }
  }

  const q = (filters.search || '').trim().toLowerCase();
  const searched = records.filter((r) => {
    if (!q) return true;
    return (
      r.batch_number.toLowerCase().includes(q) ||
      r.sku.toLowerCase().includes(q) ||
      r.product_name.toLowerCase().includes(q) ||
      r.location_name.toLowerCase().includes(q) ||
      r.location_code.toLowerCase().includes(q)
    );
  });

  // Compute summary & store breakdown across scoped results before expiry bucket filter
  let totalUnits = 0;
  let totalValuation = 0;
  let expiredCount = 0;
  let expiredQty = 0;
  let expiredValue = 0;
  let expiring30Count = 0;
  let expiring60Count = 0;
  let expiring90Count = 0;
  let validCount = 0;
  let nonExpiringCount = 0;

  const storeMap = new Map<
    string,
    {
      location_kind: 'DEPARTMENT' | 'WAREHOUSE';
      location_id: string;
      location_code: string;
      location_name: string;
      location_type: string;
      branch_name: string;
      batch_count: number;
      total_qty: number;
      expired_count: number;
      expiring_90_count: number;
      valuation: number;
    }
  >();

  for (const r of searched) {
    totalUnits += r.qty_on_hand;
    totalValuation += r.total_value;
    if (r.expiry_status === 'EXPIRED') {
      expiredCount += 1;
      expiredQty += r.qty_on_hand;
      expiredValue += r.total_value;
    } else if (r.expiry_status === 'EXPIRING_30D') {
      expiring30Count += 1;
    } else if (r.expiry_status === 'EXPIRING_60D') {
      expiring60Count += 1;
    } else if (r.expiry_status === 'EXPIRING_90D') {
      expiring90Count += 1;
    } else if (r.expiry_status === 'VALID') {
      validCount += 1;
    } else {
      nonExpiringCount += 1;
    }

    const sKey = `${r.location_kind}:${r.location_id}`;
    const existing = storeMap.get(sKey);
    const isSoon = r.expiry_status === 'EXPIRING_30D' || r.expiry_status === 'EXPIRING_60D' || r.expiry_status === 'EXPIRING_90D';
    if (existing) {
      existing.batch_count += 1;
      existing.total_qty = Number((existing.total_qty + r.qty_on_hand).toFixed(2));
      if (r.is_expired) existing.expired_count += 1;
      if (isSoon) existing.expiring_90_count += 1;
      existing.valuation = Number((existing.valuation + r.total_value).toFixed(2));
    } else {
      storeMap.set(sKey, {
        location_kind: r.location_kind,
        location_id: r.location_id,
        location_code: r.location_code,
        location_name: r.location_name,
        location_type: r.location_type,
        branch_name: r.branch_name,
        batch_count: 1,
        total_qty: Number(r.qty_on_hand.toFixed(2)),
        expired_count: r.is_expired ? 1 : 0,
        expiring_90_count: isSoon ? 1 : 0,
        valuation: Number(r.total_value.toFixed(2)),
      });
    }
  }

  const expiryFilter = (filters.expiryStatus || 'ALL').toUpperCase();
  const filteredBatches = searched
    .filter((r) => {
      if (!expiryFilter || expiryFilter === 'ALL') return true;
      if (expiryFilter === 'EXPIRING_SOON') {
        return ['EXPIRING_30D', 'EXPIRING_60D', 'EXPIRING_90D'].includes(r.expiry_status);
      }
      return r.expiry_status === expiryFilter;
    })
    .sort((a, b) => {
      if (a.expiry_date && b.expiry_date) return a.expiry_date.localeCompare(b.expiry_date);
      if (a.expiry_date && !b.expiry_date) return -1;
      if (!a.expiry_date && b.expiry_date) return 1;
      return a.location_name.localeCompare(b.location_name);
    });

  return {
    summary: {
      totalBatches: searched.length,
      totalUnits: Number(totalUnits.toFixed(2)),
      totalValuation: Number(totalValuation.toFixed(2)),
      expiredCount,
      expiredQty: Number(expiredQty.toFixed(2)),
      expiredValue: Number(expiredValue.toFixed(2)),
      expiring30Count,
      expiring60Count,
      expiring90Count,
      expiringSoonCount: expiring30Count + expiring60Count + expiring90Count,
      validCount,
      nonExpiringCount,
    },
    storeBreakdown: Array.from(storeMap.values()).sort((a, b) =>
      a.location_kind === b.location_kind
        ? a.location_name.localeCompare(b.location_name)
        : a.location_kind === 'WAREHOUSE'
          ? -1
          : 1,
    ),
    batches: filteredBatches,
  };
}

export function getBatchTraceability(auth: AuthContext, batchNumber: string, productId?: string) {
  const cleanBatch = batchNumber.trim();
  if (!cleanBatch) {
    throw new AppError(400, 'batchNumber is required for lot traceability', 'MISSING_BATCH_NUMBER');
  }
  const orgId = auth.organizationId;
  const today = nowIso().slice(0, 10);

  const grnReceipts = queryAll<{
    id: string;
    branch_id: string;
    warehouse_id: string;
    grn_number: string;
    received_at: string;
    supplier_name: string;
    warehouse_name: string;
    sku: string;
    product_name: string;
    batch_number: string;
    expiry_date: string | null;
    qty_received: number;
    unit_cost: number;
  }>(
    `SELECT gri.id, gr.branch_id, gr.warehouse_id, gr.grn_number, gr.received_at,
            s.name AS supplier_name, w.name AS warehouse_name,
            p.sku, p.name AS product_name, gri.batch_number, gri.expiry_date, gri.qty_received, gri.unit_cost
     FROM goods_receipt_items gri
     JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id
     JOIN purchase_orders po ON po.id = gr.purchase_order_id
     JOIN suppliers s ON s.id = po.supplier_id
     JOIN warehouses w ON w.id = gr.warehouse_id
     JOIN products p ON p.id = gri.product_id
     WHERE gr.organization_id = ? AND gri.batch_number = ?
       ${productId ? 'AND gri.product_id = ?' : ''}
     ORDER BY gr.received_at DESC`,
    productId ? [orgId, cleanBatch, productId] : [orgId, cleanBatch],
  ).filter(
    (r) =>
      auth.isSuperAdmin ||
      (auth.allowedBranchIds.includes(r.branch_id) && auth.allowedWarehouseIds.includes(r.warehouse_id)),
  );

  const warehouseBalances = queryAll<{
    id: string;
    branch_id: string;
    warehouse_id: string;
    warehouse_code: string;
    warehouse_name: string;
    warehouse_type: string;
    branch_name: string;
    product_id: string;
    sku: string;
    product_name: string;
    issue_uom: string;
    batch_number: string;
    expiry_date: string | null;
    qty_on_hand: number;
    qty_reserved: number;
    location_code: string | null;
  }>(
    `SELECT pb.id, pb.branch_id, pb.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name, w.warehouse_type,
            b.name AS branch_name, pb.product_id, p.sku, p.name AS product_name, p.issue_uom,
            pb.batch_number, pb.expiry_date, pb.qty_on_hand, pb.qty_reserved, pb.location_code
     FROM product_batches pb
     JOIN warehouses w ON w.id = pb.warehouse_id
     JOIN branches b ON b.id = pb.branch_id
     JOIN products p ON p.id = pb.product_id
     WHERE pb.organization_id = ? AND pb.batch_number = ?
       ${productId ? 'AND pb.product_id = ?' : ''}
     ORDER BY w.name`,
    productId ? [orgId, cleanBatch, productId] : [orgId, cleanBatch],
  )
    .filter(
      (r) =>
        auth.isSuperAdmin ||
        (auth.allowedBranchIds.includes(r.branch_id) && auth.allowedWarehouseIds.includes(r.warehouse_id)),
    )
    .map((r) => ({ ...r, ...computeBatchExpiryMeta(r.expiry_date, today) }));

  const departmentBalances = queryAll<{
    id: string;
    branch_id: string;
    department_id: string;
    dept_code: string;
    department_name: string;
    dept_type: string;
    branch_name: string;
    product_id: string;
    sku: string;
    product_name: string;
    issue_uom: string;
    batch_number: string;
    expiry_date: string | null;
    qty_on_hand: number;
    source_warehouse_name: string | null;
  }>(
    `SELECT db.id, db.branch_id, db.department_id, d.code AS dept_code, d.name AS department_name, d.dept_type,
            b.name AS branch_name, db.product_id, p.sku, p.name AS product_name, p.issue_uom,
            db.batch_number, db.expiry_date, db.qty_on_hand, w.name AS source_warehouse_name
     FROM department_stock_batches db
     JOIN departments d ON d.id = db.department_id
     JOIN branches b ON b.id = db.branch_id
     JOIN products p ON p.id = db.product_id
     LEFT JOIN warehouses w ON w.id = db.source_warehouse_id
     WHERE db.organization_id = ? AND db.batch_number = ?
       AND UPPER(d.dept_type) NOT IN ('OPTICAL', 'OPTICAL_SHOP', 'OPTICAL_WORKSHOP', 'PHARMACY')
       ${productId ? 'AND db.product_id = ?' : ''}
     ORDER BY d.name`,
    productId ? [orgId, cleanBatch, productId] : [orgId, cleanBatch],
  )
    .filter((r) => auth.isSuperAdmin || auth.allowedBranchIds.includes(r.branch_id))
    .map((r) => ({ ...r, ...computeBatchExpiryMeta(r.expiry_date, today) }));

  const warehouseMovements = queryAll<{
    id: string;
    branch_id: string;
    warehouse_id: string;
    tx_number: string;
    tx_type: string;
    notes: string | null;
    posted_at: string;
    warehouse_name: string;
    sku: string;
    product_name: string;
    qty_delta: number;
    actor_name: string | null;
  }>(
    `SELECT sti.id, st.branch_id, st.warehouse_id, st.tx_number, st.tx_type, st.notes, st.posted_at,
            w.name AS warehouse_name, p.sku, p.name AS product_name, sti.qty_delta, u.full_name AS actor_name
     FROM stock_transaction_items sti
     JOIN stock_transactions st ON st.id = sti.transaction_id
     JOIN warehouses w ON w.id = st.warehouse_id
     JOIN products p ON p.id = sti.product_id
     LEFT JOIN users u ON u.id = st.posted_by
     WHERE st.organization_id = ? AND sti.batch_number = ?
       ${productId ? 'AND sti.product_id = ?' : ''}
     ORDER BY st.posted_at DESC
     LIMIT 100`,
    productId ? [orgId, cleanBatch, productId] : [orgId, cleanBatch],
  ).filter(
    (r) =>
      auth.isSuperAdmin ||
      (auth.allowedBranchIds.includes(r.branch_id) && auth.allowedWarehouseIds.includes(r.warehouse_id)),
  );

  const departmentMovements = queryAll<{
    id: string;
    branch_id: string;
    department_id: string;
    tx_number: string;
    tx_type: string;
    department_name: string;
    sku: string;
    product_name: string;
    qty_delta: number;
    balance_after: number;
    expiry_date: string | null;
    patient_or_case_ref: string | null;
    reason: string | null;
    performed_by_name: string;
    created_at: string;
  }>(
    `SELECT dl.id, dl.branch_id, dl.department_id, dl.tx_number, dl.tx_type, d.name AS department_name,
            p.sku, p.name AS product_name, dl.qty_delta, dl.balance_after, dl.expiry_date,
            dl.patient_or_case_ref, dl.reason, dl.performed_by_name, dl.created_at
     FROM department_stock_ledger dl
     JOIN departments d ON d.id = dl.department_id
     JOIN products p ON p.id = dl.product_id
     WHERE dl.organization_id = ? AND dl.batch_number = ?
       ${productId ? 'AND dl.product_id = ?' : ''}
     ORDER BY dl.created_at DESC
     LIMIT 100`,
    productId ? [orgId, cleanBatch, productId] : [orgId, cleanBatch],
  ).filter((r) => auth.isSuperAdmin || auth.allowedBranchIds.includes(r.branch_id));

  return {
    batchNumber: cleanBatch,
    grnReceipts,
    warehouseBalances,
    departmentBalances,
    warehouseMovements,
    departmentMovements,
  };
}

export function updateDepartmentMinMax(params: {
  auth: AuthContext;
  departmentId: string;
  productId: string;
  minStock: number;
  maxStock: number;
  reorderQty: number;
}) {
  ensureDepartmentCoaAndSeed(params.auth.organizationId);
  const dept = assertClinicalDepartmentAccess(params.auth, params.departmentId);
  if (params.minStock < 0 || params.maxStock < params.minStock || params.reorderQty < 0) {
    throw new AppError(400, 'Max stock must be >= Min stock >= 0, and Reorder qty >= 0', 'INVALID_MIN_MAX');
  }

  const product = queryOne<{ id: string; standard_cost: number; name: string }>(
    `SELECT id, standard_cost, name FROM products WHERE id = ? AND organization_id = ?`,
    [params.productId, params.auth.organizationId],
  );
  if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

  const now = nowIso();
  const existing = queryOne<{ id: string }>(
    `SELECT id FROM department_stock_balances WHERE department_id = ? AND product_id = ?`,
    [dept.id, product.id],
  );

  if (existing) {
    execute(
      `UPDATE department_stock_balances SET min_stock = ?, max_stock = ?, reorder_qty = ?, updated_at = ? WHERE id = ?`,
      [params.minStock, params.maxStock, params.reorderQty, now, existing.id],
    );
  } else {
    execute(
      `INSERT INTO department_stock_balances
       (id, organization_id, branch_id, department_id, product_id, qty_on_hand, qty_reserved, min_stock, max_stock, reorder_qty, avg_unit_cost, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)`,
      [newId('dsb'), params.auth.organizationId, dept.branch_id, dept.id, product.id, params.minStock, params.maxStock, params.reorderQty, product.standard_cost, now],
    );
  }

  recordAudit({
    organizationId: params.auth.organizationId,
    branchId: dept.branch_id,
    userId: params.auth.userId,
    action: 'DEPT_MIN_MAX_UPDATED',
    entityType: 'DEPARTMENT_STOCK_BALANCE',
    entityId: `${dept.id}:${product.id}`,
    details: { departmentName: dept.name, productName: product.name, minStock: params.minStock, maxStock: params.maxStock, reorderQty: params.reorderQty },
  });

  return { ok: true };
}

export function receiveFromMainWarehouseAtomic(params: {
  auth: AuthContext;
  departmentId: string;
  warehouseId: string;
  requisitionId?: string;
  notes?: string;
  items: Array<{ productId: string; qty: number; requisitionItemId?: string; preferredBatchId?: string }>;
}) {
  ensureDepartmentCoaAndSeed(params.auth.organizationId);
  const dept = assertClinicalDepartmentAccess(params.auth, params.departmentId);
  const wh = assertEligibleBranchWarehouse(params.auth, params.warehouseId, dept.branch_id);

  return withTransaction(() => {
    const txNumber = nextDocNumber(params.auth.organizationId, dept.branch_id, 'DRCV');

    if (params.requisitionId) {
      const dr = queryOne<{ id: string; department_id: string; warehouse_id: string; req_number: string }>(
        `SELECT id, department_id, warehouse_id, req_number FROM department_requisitions WHERE id = ? AND organization_id = ?`,
        [params.requisitionId, params.auth.organizationId],
      );
      if (!dr) throw new AppError(404, 'Requisition not found', 'NOT_FOUND');
      if (dr.department_id !== dept.id || dr.warehouse_id !== wh.id) {
        throw new AppError(400, 'Requisition department or warehouse mismatch', 'REQ_MISMATCH');
      }
      for (const item of params.items) {
        if (!item.requisitionItemId) continue;
        const line = queryOne<{ id: string; qty_requested: number; qty_issued: number }>(
          `SELECT id, qty_requested, qty_issued FROM department_requisition_items WHERE id = ? AND requisition_id = ?`,
          [item.requisitionItemId, dr.id],
        );
        if (!line) throw new AppError(404, 'Requisition item not found', 'NOT_FOUND');
        if (line.qty_issued + item.qty > line.qty_requested + 0.0001) {
          throw new AppError(400, 'Received quantity exceeds requisition requested quantity', 'OVER_ISSUE');
        }
        execute(`UPDATE department_requisition_items SET qty_issued = qty_issued + ? WHERE id = ?`, [item.qty, line.id]);
      }
      const all = queryAll<{ qty_requested: number; qty_issued: number }>(
        `SELECT qty_requested, qty_issued FROM department_requisition_items WHERE requisition_id = ?`,
        [dr.id],
      );
      const complete = all.every((x) => x.qty_issued >= x.qty_requested - 0.0001);
      execute(`UPDATE department_requisitions SET status = ? WHERE id = ?`, [complete ? 'ISSUED' : 'PARTIALLY_ISSUED', dr.id]);
    }

    const whIssue = issueStockFEFOAtomic({
      organizationId: params.auth.organizationId,
      branchId: dept.branch_id,
      warehouseId: wh.id,
      txType: 'DEPT_ISSUE',
      referenceType: params.requisitionId ? 'DEPARTMENT_REQUISITION' : 'DEPARTMENT_RECEIPT',
      referenceId: params.requisitionId ?? dept.id,
      notes: params.notes || `Issued from ${wh.name} to ${dept.name} sub-store (${txNumber})`,
      postedBy: params.auth.userId,
      items: params.items.map((i) => ({ productId: i.productId, qty: i.qty, preferredBatchId: i.preferredBatchId })),
    });

    for (const alloc of whIssue.allocatedBatches) {
      upsertBalanceAndCreditBatchAtomic({
        organizationId: params.auth.organizationId,
        branchId: dept.branch_id,
        departmentId: dept.id,
        productId: alloc.productId,
        sourceWarehouseId: wh.id,
        batchNumber: alloc.batchNumber,
        expiryDate: alloc.expiryDate,
        qty: alloc.qty,
        unitCost: alloc.unitCost,
        txNumber,
        txType: 'RECEIPT_FROM_WH',
        referenceType: params.requisitionId ? 'DEPARTMENT_REQUISITION' : 'WAREHOUSE_ISSUE',
        referenceId: params.requisitionId ?? whIssue.txId,
        reason: params.notes || `Received from ${wh.name} (${whIssue.txNumber})`,
        performedBy: params.auth.userId,
        performedByName: params.auth.fullName,
      });
    }

    if (whIssue.totalCost > 0) {
      postBalancedJournal({
        organizationId: params.auth.organizationId,
        branchId: dept.branch_id,
        sourceModule: 'DEPARTMENT_RECEIPT',
        sourceId: whIssue.txId,
        description: `Dept Stock Receipt ${txNumber} (${wh.name} -> ${dept.name})`,
        postedBy: params.auth.userId,
        lines: [
          { accountCode: '1330', debit: whIssue.totalCost, memo: `${dept.name} sub-store inventory received` },
          { accountCode: '1300', credit: whIssue.totalCost, memo: `Main warehouse ${wh.name} FEFO issue` },
        ],
      });
    }

    recordAudit({
      organizationId: params.auth.organizationId,
      branchId: dept.branch_id,
      userId: params.auth.userId,
      action: 'DEPT_STOCK_RECEIVED',
      entityType: 'DEPARTMENT',
      entityId: dept.id,
      details: { txNumber, warehouseId: wh.id, whTxNumber: whIssue.txNumber, totalCost: whIssue.totalCost },
    });

    return { txNumber, whTxNumber: whIssue.txNumber, totalCost: whIssue.totalCost, allocatedBatches: whIssue.allocatedBatches };
  });
}

export function consumeDepartmentStockAtomic(params: {
  auth: AuthContext;
  departmentId: string;
  patientOrCaseRef: string;
  notes?: string;
  items: Array<{ productId: string; qty: number; batchNumber?: string }>;
}) {
  ensureDepartmentCoaAndSeed(params.auth.organizationId);
  const dept = assertClinicalDepartmentAccess(params.auth, params.departmentId);

  return withTransaction(() => {
    const txNumber = nextDocNumber(params.auth.organizationId, dept.branch_id, 'DCON');
    let totalCost = 0;
    const allocated: Array<{ productId: string; batchNumber: string; expiryDate: string | null; qty: number; unitCost: number }> = [];

    for (const item of params.items) {
      const ded = deductDepartmentFEFOAtomic({
        organizationId: params.auth.organizationId,
        branchId: dept.branch_id,
        departmentId: dept.id,
        productId: item.productId,
        qty: item.qty,
        preferredBatchNumber: item.batchNumber ?? null,
        exactBatchRequired: Boolean(item.batchNumber),
        allowExpiredDisposal: false,
        txNumber,
        txType: 'CONSUMPTION',
        referenceType: 'CLINICAL_CASE',
        patientOrCaseRef: params.patientOrCaseRef,
        reason: params.notes || `Clinical consumption — ${params.patientOrCaseRef}`,
        performedBy: params.auth.userId,
        performedByName: params.auth.fullName,
      });
      totalCost += ded.totalCost;
      for (const b of ded.allocatedBatches) {
        allocated.push({ productId: item.productId, ...b });
      }
    }

    totalCost = Number(totalCost.toFixed(2));
    if (totalCost > 0) {
      postBalancedJournal({
        organizationId: params.auth.organizationId,
        branchId: dept.branch_id,
        sourceModule: 'DEPARTMENT_CONSUMPTION',
        sourceId: dept.id,
        description: `Clinical Dept Consumption ${txNumber} (${dept.name} · ${params.patientOrCaseRef})`,
        postedBy: params.auth.userId,
        lines: [
          { accountCode: '5200', debit: totalCost, memo: `${dept.name} (${params.patientOrCaseRef})` },
          { accountCode: '1330', credit: totalCost, memo: 'Department sub-store inventory consumed' },
        ],
      });
    }

    recordAudit({
      organizationId: params.auth.organizationId,
      branchId: dept.branch_id,
      userId: params.auth.userId,
      action: 'DEPT_STOCK_CONSUMED',
      entityType: 'DEPARTMENT',
      entityId: dept.id,
      details: { txNumber, patientOrCaseRef: params.patientOrCaseRef, totalCost },
    });

    return { txNumber, totalCost, allocatedBatches: allocated };
  });
}

export function recordDepartmentWastageAtomic(params: {
  auth: AuthContext;
  departmentId: string;
  productId: string;
  batchNumber: string;
  wastageType: 'DAMAGED' | 'EXPIRED' | 'WASTED';
  qty: number;
  reason: string;
}) {
  ensureDepartmentCoaAndSeed(params.auth.organizationId);
  const dept = assertClinicalDepartmentAccess(params.auth, params.departmentId);

  return withTransaction(() => {
    const txNumber = nextDocNumber(params.auth.organizationId, dept.branch_id, 'DWST');
    const ded = deductDepartmentFEFOAtomic({
      organizationId: params.auth.organizationId,
      branchId: dept.branch_id,
      departmentId: dept.id,
      productId: params.productId,
      qty: params.qty,
      preferredBatchNumber: params.batchNumber,
      exactBatchRequired: true,
      allowExpiredDisposal: true,
      txNumber,
      txType: params.wastageType,
      referenceType: 'WASTAGE_DISPOSAL',
      reason: params.reason,
      performedBy: params.auth.userId,
      performedByName: params.auth.fullName,
    });

    if (ded.totalCost > 0) {
      postBalancedJournal({
        organizationId: params.auth.organizationId,
        branchId: dept.branch_id,
        sourceModule: 'DEPARTMENT_WASTAGE',
        sourceId: dept.id,
        description: `${params.wastageType} Write-Off ${txNumber} (${dept.name} · Batch ${params.batchNumber})`,
        postedBy: params.auth.userId,
        lines: [
          { accountCode: '5400', debit: ded.totalCost, memo: `${params.wastageType}: ${params.reason}` },
          { accountCode: '1330', credit: ded.totalCost, memo: `Dept sub-store write-off (${dept.name})` },
        ],
      });
    }

    recordAudit({
      organizationId: params.auth.organizationId,
      branchId: dept.branch_id,
      userId: params.auth.userId,
      action: `DEPT_STOCK_${params.wastageType}`,
      entityType: 'DEPARTMENT',
      entityId: dept.id,
      details: { txNumber, productId: params.productId, batchNumber: params.batchNumber, qty: params.qty, totalCost: ded.totalCost, reason: params.reason },
    });

    return { txNumber, totalCost: ded.totalCost, balanceAfter: ded.balanceAfter };
  });
}

export function returnDeptStockToWarehouseAtomic(params: {
  auth: AuthContext;
  departmentId: string;
  warehouseId: string;
  productId: string;
  batchNumber: string;
  qty: number;
  reason: string;
}) {
  ensureDepartmentCoaAndSeed(params.auth.organizationId);
  const dept = assertClinicalDepartmentAccess(params.auth, params.departmentId);
  const wh = assertEligibleBranchWarehouse(params.auth, params.warehouseId, dept.branch_id);

  return withTransaction(() => {
    const txNumber = nextDocNumber(params.auth.organizationId, dept.branch_id, 'DRET');
    const ded = deductDepartmentFEFOAtomic({
      organizationId: params.auth.organizationId,
      branchId: dept.branch_id,
      departmentId: dept.id,
      productId: params.productId,
      qty: params.qty,
      preferredBatchNumber: params.batchNumber,
      exactBatchRequired: true,
      allowExpiredDisposal: false, // Never return expired stock back into active warehouse shelves
      txNumber,
      txType: 'RETURN_TO_WH',
      referenceType: 'WAREHOUSE_RETURN',
      referenceId: wh.id,
      reason: `Returned to ${wh.name}: ${params.reason}`,
      performedBy: params.auth.userId,
      performedByName: params.auth.fullName,
    });

    const whRec = receiveStockAtomic({
      organizationId: params.auth.organizationId,
      branchId: dept.branch_id,
      warehouseId: wh.id,
      txType: 'DEPT_RETURN',
      referenceType: 'DEPARTMENT',
      referenceId: dept.id,
      notes: `Returned from ${dept.name} (${txNumber}): ${params.reason}`,
      postedBy: params.auth.userId,
      items: ded.allocatedBatches.map((b) => ({
        productId: params.productId,
        batchNumber: b.batchNumber,
        expiryDate: b.expiryDate,
        qty: b.qty,
        unitCost: b.unitCost,
      })),
    });

    if (ded.totalCost > 0) {
      postBalancedJournal({
        organizationId: params.auth.organizationId,
        branchId: dept.branch_id,
        sourceModule: 'DEPARTMENT_RETURN',
        sourceId: whRec.txId,
        description: `Dept Return to Warehouse ${txNumber} (${dept.name} -> ${wh.name})`,
        postedBy: params.auth.userId,
        lines: [
          { accountCode: '1300', debit: ded.totalCost, memo: `Returned to ${wh.name}` },
          { accountCode: '1330', credit: ded.totalCost, memo: `Reduced from ${dept.name} sub-store` },
        ],
      });
    }

    recordAudit({
      organizationId: params.auth.organizationId,
      branchId: dept.branch_id,
      userId: params.auth.userId,
      action: 'DEPT_STOCK_RETURNED_WH',
      entityType: 'DEPARTMENT',
      entityId: dept.id,
      details: { txNumber, warehouseId: wh.id, whTxNumber: whRec.txNumber, batchNumber: params.batchNumber, qty: params.qty, totalCost: ded.totalCost },
    });

    return { txNumber, whTxNumber: whRec.txNumber, totalCost: ded.totalCost };
  });
}

export function createDeptTransferAtomic(params: {
  auth: AuthContext;
  fromDepartmentId: string;
  toDepartmentId: string;
  notes?: string;
  items: Array<{ productId: string; batchNumber?: string; qty: number }>;
}) {
  ensureDepartmentCoaAndSeed(params.auth.organizationId);
  if (params.fromDepartmentId === params.toDepartmentId) {
    throw new AppError(400, 'Source and destination departments must be different', 'SAME_DEPARTMENT');
  }
  const fromDept = assertClinicalDepartmentAccess(params.auth, params.fromDepartmentId);
  const toDept = queryOne<DeptRow>(
    `SELECT d.*, b.name AS branch_name FROM departments d JOIN branches b ON b.id = d.branch_id WHERE d.id = ? AND d.organization_id = ?`,
    [params.toDepartmentId, params.auth.organizationId],
  );
  if (!toDept || EXCLUDED_DEPT_TYPES.has(toDept.dept_type.toUpperCase())) {
    throw new AppError(404, 'Destination clinical department not found', 'DEPT_NOT_FOUND');
  }

  return withTransaction(() => {
    const id = newId('dtrf');
    const transferNumber = nextDocNumber(params.auth.organizationId, fromDept.branch_id, 'DTRF');
    const now = nowIso();

    execute(
      `INSERT INTO department_transfers
       (id, organization_id, transfer_number, from_branch_id, from_department_id, to_branch_id, to_department_id, status, notes, requested_by, requested_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING_AUTH', ?, ?, ?, ?)`,
      [id, params.auth.organizationId, transferNumber, fromDept.branch_id, fromDept.id, toDept.branch_id, toDept.id, params.notes ?? null, params.auth.userId, params.auth.fullName, now],
    );

    for (const item of params.items) {
      const bal = queryOne<{ qty_on_hand: number; avg_unit_cost: number }>(
        `SELECT qty_on_hand, avg_unit_cost FROM department_stock_balances WHERE department_id = ? AND product_id = ?`,
        [fromDept.id, item.productId],
      );
      if (!bal || bal.qty_on_hand < item.qty) {
        throw new AppError(409, `Source department ${fromDept.name} has insufficient stock to request transfer`, 'INSUFFICIENT_DEPT_STOCK');
      }
      const batchRow = item.batchNumber
        ? queryOne<{ expiry_date: string | null; unit_cost: number }>(
            `SELECT expiry_date, unit_cost FROM department_stock_batches WHERE department_id = ? AND product_id = ? AND batch_number = ?`,
            [fromDept.id, item.productId, item.batchNumber],
          )
        : null;

      execute(
        `INSERT INTO department_transfer_items (id, transfer_id, product_id, batch_number, expiry_date, qty_requested, unit_cost)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [newId('dtrfi'), id, item.productId, item.batchNumber ?? null, batchRow?.expiry_date ?? null, item.qty, batchRow?.unit_cost ?? bal.avg_unit_cost ?? 0],
      );
    }

    return { id, transferNumber, status: 'PENDING_AUTH' };
  });
}

export function authorizeDeptTransferAtomic(params: {
  auth: AuthContext;
  transferId: string;
  action: 'APPROVE' | 'REJECT';
  reason?: string;
}) {
  const trf = queryOne<{
    id: string;
    organization_id: string;
    transfer_number: string;
    from_branch_id: string;
    to_branch_id: string;
    status: string;
  }>(`SELECT * FROM department_transfers WHERE id = ? AND organization_id = ?`, [params.transferId, params.auth.organizationId]);
  if (!trf) throw new AppError(404, 'Department transfer not found', 'NOT_FOUND');
  assertBranchAccess(params.auth, trf.from_branch_id);

  if (trf.status !== 'PENDING_AUTH') {
    throw new AppError(409, `Transfer is ${trf.status} and cannot be authorized again`, 'INVALID_STATUS');
  }

  const now = nowIso();
  const nextStatus = params.action === 'APPROVE' ? 'AUTHORIZED' : 'REJECTED';
  execute(
    `UPDATE department_transfers
     SET status = ?, authorized_by = ?, authorized_by_name = ?, authorized_at = ?, rejection_reason = ?
     WHERE id = ?`,
    [nextStatus, params.auth.userId, params.auth.fullName, now, params.action === 'REJECT' ? params.reason || 'Rejected by authorizer' : null, trf.id],
  );

  recordAudit({
    organizationId: params.auth.organizationId,
    branchId: trf.from_branch_id,
    userId: params.auth.userId,
    action: `DEPT_TRANSFER_${nextStatus}`,
    entityType: 'DEPARTMENT_TRANSFER',
    entityId: trf.id,
    details: { transferNumber: trf.transfer_number, reason: params.reason },
  });

  return { id: trf.id, transferNumber: trf.transfer_number, status: nextStatus };
}

export function dispatchDeptTransferAtomic(params: { auth: AuthContext; transferId: string }) {
  return withTransaction(() => {
    const trf = queryOne<{
      id: string;
      organization_id: string;
      transfer_number: string;
      from_branch_id: string;
      from_department_id: string;
      to_branch_id: string;
      to_department_id: string;
      status: string;
      authorized_by_name: string | null;
    }>(`SELECT * FROM department_transfers WHERE id = ? AND organization_id = ?`, [params.transferId, params.auth.organizationId]);
    if (!trf) throw new AppError(404, 'Department transfer not found', 'NOT_FOUND');
    assertClinicalDepartmentAccess(params.auth, trf.from_department_id);

    if (trf.status !== 'AUTHORIZED') {
      throw new AppError(409, 'Department transfer must be AUTHORIZED before dispatch', 'TRANSFER_NOT_AUTHORIZED');
    }

    const items = queryAll<{
      id: string;
      product_id: string;
      batch_number: string | null;
      qty_requested: number;
    }>(`SELECT * FROM department_transfer_items WHERE transfer_id = ?`, [trf.id]);

    for (const item of items) {
      const ded = deductDepartmentFEFOAtomic({
        organizationId: params.auth.organizationId,
        branchId: trf.from_branch_id,
        departmentId: trf.from_department_id,
        productId: item.product_id,
        qty: item.qty_requested,
        preferredBatchNumber: item.batch_number,
        exactBatchRequired: Boolean(item.batch_number),
        allowExpiredDisposal: false,
        txNumber: trf.transfer_number,
        txType: 'TRANSFER_OUT',
        referenceType: 'DEPARTMENT_TRANSFER',
        referenceId: trf.id,
        reason: `Authorized dept transfer ${trf.transfer_number}`,
        performedBy: params.auth.userId,
        performedByName: params.auth.fullName,
        approvedBy: trf.authorized_by_name,
      });

      const firstBatch = ded.allocatedBatches[0];
      if (ded.allocatedBatches.length <= 1) {
        execute(
          `UPDATE department_transfer_items SET qty_dispatched = ?, batch_number = ?, expiry_date = ?, unit_cost = ? WHERE id = ?`,
          [item.qty_requested, firstBatch?.batchNumber ?? item.batch_number ?? 'NON-BATCH', firstBatch?.expiryDate ?? null, firstBatch?.unitCost ?? 0, item.id],
        );
      } else {
        execute(
          `UPDATE department_transfer_items SET qty_requested = ?, qty_dispatched = ?, batch_number = ?, expiry_date = ?, unit_cost = ? WHERE id = ?`,
          [firstBatch.qty, firstBatch.qty, firstBatch.batchNumber, firstBatch.expiryDate, firstBatch.unitCost, item.id],
        );
        for (const extraBatch of ded.allocatedBatches.slice(1)) {
          execute(
            `INSERT INTO department_transfer_items (id, transfer_id, product_id, batch_number, expiry_date, qty_requested, qty_dispatched, qty_received, unit_cost)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
            [newId('dtrfi'), trf.id, item.product_id, extraBatch.batchNumber, extraBatch.expiryDate, extraBatch.qty, extraBatch.qty, extraBatch.unitCost],
          );
        }
      }
    }

    execute(`UPDATE department_transfers SET status = 'IN_TRANSIT', dispatched_at = ? WHERE id = ?`, [nowIso(), trf.id]);
    return { id: trf.id, transferNumber: trf.transfer_number, status: 'IN_TRANSIT' };
  });
}

export function receiveDeptTransferAtomic(params: { auth: AuthContext; transferId: string }) {
  return withTransaction(() => {
    const trf = queryOne<{
      id: string;
      organization_id: string;
      transfer_number: string;
      from_branch_id: string;
      from_department_id: string;
      to_branch_id: string;
      to_department_id: string;
      status: string;
      authorized_by_name: string | null;
    }>(`SELECT * FROM department_transfers WHERE id = ? AND organization_id = ?`, [params.transferId, params.auth.organizationId]);
    if (!trf) throw new AppError(404, 'Department transfer not found', 'NOT_FOUND');
    assertClinicalDepartmentAccess(params.auth, trf.to_department_id);

    if (trf.status !== 'IN_TRANSIT') {
      throw new AppError(409, 'Transfer must be IN_TRANSIT before receiving', 'INVALID_STATUS');
    }

    const items = queryAll<{
      id: string;
      product_id: string;
      batch_number: string | null;
      expiry_date: string | null;
      qty_dispatched: number;
      unit_cost: number;
    }>(`SELECT * FROM department_transfer_items WHERE transfer_id = ?`, [trf.id]);

    for (const item of items) {
      upsertBalanceAndCreditBatchAtomic({
        organizationId: params.auth.organizationId,
        branchId: trf.to_branch_id,
        departmentId: trf.to_department_id,
        productId: item.product_id,
        batchNumber: item.batch_number || 'NON-BATCH',
        expiryDate: item.expiry_date,
        qty: item.qty_dispatched,
        unitCost: item.unit_cost,
        txNumber: trf.transfer_number,
        txType: 'TRANSFER_IN',
        referenceType: 'DEPARTMENT_TRANSFER',
        referenceId: trf.id,
        reason: `Received authorized dept transfer ${trf.transfer_number}`,
        performedBy: params.auth.userId,
        performedByName: params.auth.fullName,
        approvedBy: trf.authorized_by_name,
      });
      execute(`UPDATE department_transfer_items SET qty_received = ? WHERE id = ?`, [item.qty_dispatched, item.id]);
    }

    execute(`UPDATE department_transfers SET status = 'RECEIVED', received_at = ? WHERE id = ?`, [nowIso(), trf.id]);
    return { id: trf.id, transferNumber: trf.transfer_number, status: 'RECEIVED' };
  });
}

export function requestDepartmentAdjustmentAtomic(params: {
  auth: AuthContext;
  departmentId: string;
  productId: string;
  batchNumber: string;
  expiryDate?: string | null;
  adjustmentType: 'INCREASE' | 'DECREASE';
  qty: number;
  reason: string;
}) {
  ensureDepartmentCoaAndSeed(params.auth.organizationId);
  const dept = assertClinicalDepartmentAccess(params.auth, params.departmentId);
  const product = queryOne<{ id: string; standard_cost: number; name: string }>(
    `SELECT id, standard_cost, name FROM products WHERE id = ? AND organization_id = ?`,
    [params.productId, params.auth.organizationId],
  );
  if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

  const batchRow = queryOne<{ qty_on_hand: number; unit_cost: number; expiry_date: string | null }>(
    `SELECT qty_on_hand, unit_cost, expiry_date FROM department_stock_batches WHERE department_id = ? AND product_id = ? AND batch_number = ?`,
    [dept.id, product.id, params.batchNumber],
  );

  if (params.adjustmentType === 'DECREASE') {
    if (!batchRow || batchRow.qty_on_hand < params.qty) {
      throw new AppError(409, `Insufficient quantity in batch ${params.batchNumber} to request decrease of ${params.qty}`, 'INSUFFICIENT_DEPT_STOCK');
    }
  }

  const id = newId('dadj');
  const adjustmentNumber = nextDocNumber(params.auth.organizationId, dept.branch_id, 'DADJ');
  const unitCost = batchRow?.unit_cost || product.standard_cost;

  execute(
    `INSERT INTO department_stock_adjustments
     (id, organization_id, branch_id, department_id, adjustment_number, product_id, batch_number, expiry_date, adjustment_type, qty, unit_cost, reason, status, requested_by, requested_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', ?, ?, ?)`,
    [
      id,
      params.auth.organizationId,
      dept.branch_id,
      dept.id,
      adjustmentNumber,
      product.id,
      params.batchNumber.trim() || 'NON-BATCH',
      params.expiryDate ?? batchRow?.expiry_date ?? null,
      params.adjustmentType,
      params.qty,
      unitCost,
      params.reason,
      params.auth.userId,
      params.auth.fullName,
      nowIso(),
    ],
  );

  return { id, adjustmentNumber, status: 'PENDING_APPROVAL' };
}

export function actOnDepartmentAdjustmentAtomic(params: {
  auth: AuthContext;
  adjustmentId: string;
  action: 'APPROVE' | 'REJECT';
  rejectionReason?: string;
}) {
  return withTransaction(() => {
    const adj = queryOne<{
      id: string;
      organization_id: string;
      branch_id: string;
      department_id: string;
      adjustment_number: string;
      product_id: string;
      batch_number: string;
      expiry_date: string | null;
      adjustment_type: 'INCREASE' | 'DECREASE';
      qty: number;
      unit_cost: number;
      reason: string;
      status: string;
    }>(`SELECT * FROM department_stock_adjustments WHERE id = ? AND organization_id = ?`, [params.adjustmentId, params.auth.organizationId]);
    if (!adj) throw new AppError(404, 'Stock adjustment not found', 'NOT_FOUND');

    assertClinicalDepartmentAccess(params.auth, adj.department_id);
    if (adj.status !== 'PENDING_APPROVAL') {
      throw new AppError(409, `Adjustment is already ${adj.status}`, 'INVALID_STATUS');
    }

    const now = nowIso();
    if (params.action === 'REJECT') {
      execute(
        `UPDATE department_stock_adjustments
         SET status = 'REJECTED', approved_by = ?, approved_by_name = ?, approved_at = ?, rejection_reason = ?
         WHERE id = ?`,
        [params.auth.userId, params.auth.fullName, now, params.rejectionReason || 'Rejected by supervisor', adj.id],
      );
      return { id: adj.id, adjustmentNumber: adj.adjustment_number, status: 'REJECTED' };
    }

    let totalValue = 0;
    if (adj.adjustment_type === 'INCREASE') {
      const cred = upsertBalanceAndCreditBatchAtomic({
        organizationId: adj.organization_id,
        branchId: adj.branch_id,
        departmentId: adj.department_id,
        productId: adj.product_id,
        batchNumber: adj.batch_number,
        expiryDate: adj.expiry_date,
        qty: adj.qty,
        unitCost: adj.unit_cost,
        txNumber: adj.adjustment_number,
        txType: 'ADJUSTMENT_INCREASE',
        referenceType: 'DEPT_ADJUSTMENT',
        referenceId: adj.id,
        reason: adj.reason,
        performedBy: params.auth.userId,
        performedByName: params.auth.fullName,
        approvedBy: params.auth.fullName,
      });
      totalValue = cred.totalValue;
      if (totalValue > 0) {
        postBalancedJournal({
          organizationId: adj.organization_id,
          branchId: adj.branch_id,
          sourceModule: 'DEPARTMENT_ADJUSTMENT',
          sourceId: adj.id,
          description: `Approved Dept Stock Adjustment + ${adj.adjustment_number}`,
          postedBy: params.auth.userId,
          lines: [
            { accountCode: '1330', debit: totalValue, memo: adj.reason },
            { accountCode: '5400', credit: totalValue, memo: 'Inventory adjustment recovery' },
          ],
        });
      }
    } else {
      const ded = deductDepartmentFEFOAtomic({
        organizationId: adj.organization_id,
        branchId: adj.branch_id,
        departmentId: adj.department_id,
        productId: adj.product_id,
        qty: adj.qty,
        preferredBatchNumber: adj.batch_number,
        exactBatchRequired: true,
        allowExpiredDisposal: true,
        txNumber: adj.adjustment_number,
        txType: 'ADJUSTMENT_DECREASE',
        referenceType: 'DEPT_ADJUSTMENT',
        referenceId: adj.id,
        reason: adj.reason,
        performedBy: params.auth.userId,
        performedByName: params.auth.fullName,
        approvedBy: params.auth.fullName,
      });
      totalValue = ded.totalCost;
      if (totalValue > 0) {
        postBalancedJournal({
          organizationId: adj.organization_id,
          branchId: adj.branch_id,
          sourceModule: 'DEPARTMENT_ADJUSTMENT',
          sourceId: adj.id,
          description: `Approved Dept Stock Adjustment - ${adj.adjustment_number}`,
          postedBy: params.auth.userId,
          lines: [
            { accountCode: '5400', debit: totalValue, memo: adj.reason },
            { accountCode: '1330', credit: totalValue, memo: 'Department sub-store adjustment decrease' },
          ],
        });
      }
    }

    execute(
      `UPDATE department_stock_adjustments SET status = 'APPROVED', approved_by = ?, approved_by_name = ?, approved_at = ? WHERE id = ?`,
      [params.auth.userId, params.auth.fullName, now, adj.id],
    );

    recordAudit({
      organizationId: adj.organization_id,
      branchId: adj.branch_id,
      userId: params.auth.userId,
      action: 'DEPT_ADJUSTMENT_APPROVED',
      entityType: 'DEPARTMENT_ADJUSTMENT',
      entityId: adj.id,
      details: { adjustmentNumber: adj.adjustment_number, type: adj.adjustment_type, qty: adj.qty, totalValue },
    });

    return { id: adj.id, adjustmentNumber: adj.adjustment_number, status: 'APPROVED', totalValue };
  });
}

export function reconcilePhysicalCountAtomic(params: {
  auth: AuthContext;
  departmentId: string;
  notes?: string;
  items: Array<{ productId: string; batchNumber: string; expiryDate?: string | null; countedQty: number; notes?: string }>;
}) {
  ensureDepartmentCoaAndSeed(params.auth.organizationId);
  const dept = assertClinicalDepartmentAccess(params.auth, params.departmentId);

  return withTransaction(() => {
    const countId = newId('dcnt');
    const countNumber = nextDocNumber(params.auth.organizationId, dept.branch_id, 'DCNT');
    const now = nowIso();

    execute(
      `INSERT INTO department_stock_counts
       (id, organization_id, branch_id, department_id, count_number, status, notes, counted_by, counted_by_name, reconciled_by, counted_at, reconciled_at)
       VALUES (?, ?, ?, ?, ?, 'RECONCILED', ?, ?, ?, ?, ?, ?)`,
      [countId, params.auth.organizationId, dept.branch_id, dept.id, countNumber, params.notes ?? null, params.auth.userId, params.auth.fullName, params.auth.fullName, now, now],
    );

    let netVarianceValue = 0;
    let varianceLinesCount = 0;

    for (const item of params.items) {
      if (item.countedQty < 0) throw new AppError(400, 'Counted quantity cannot be negative', 'INVALID_QTY');
      const batchRow = queryOne<{ qty_on_hand: number; unit_cost: number; expiry_date: string | null }>(
        `SELECT qty_on_hand, unit_cost, expiry_date FROM department_stock_batches WHERE department_id = ? AND product_id = ? AND batch_number = ?`,
        [dept.id, item.productId, item.batchNumber],
      );
      const prod = queryOne<{ standard_cost: number }>(`SELECT standard_cost FROM products WHERE id = ? AND organization_id = ?`, [
        item.productId,
        params.auth.organizationId,
      ]);
      if (!prod) throw new AppError(404, 'Product not found', 'NOT_FOUND');

      const systemQty = batchRow?.qty_on_hand ?? 0;
      const variance = Number((item.countedQty - systemQty).toFixed(4));
      const unitCost = batchRow?.unit_cost || prod.standard_cost;
      const resolvedExpiry = item.expiryDate !== undefined ? item.expiryDate : (batchRow?.expiry_date ?? null);

      execute(
        `INSERT INTO department_stock_count_items
         (id, count_id, product_id, batch_number, expiry_date, system_qty, counted_qty, variance_qty, unit_cost, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [newId('dcnti'), countId, item.productId, item.batchNumber, resolvedExpiry, systemQty, item.countedQty, variance, unitCost, item.notes ?? null],
      );

      if (Math.abs(variance) < 0.0001) continue;
      varianceLinesCount += 1;

      if (variance > 0) {
        const cred = upsertBalanceAndCreditBatchAtomic({
          organizationId: params.auth.organizationId,
          branchId: dept.branch_id,
          departmentId: dept.id,
          productId: item.productId,
          batchNumber: item.batchNumber,
          expiryDate: resolvedExpiry,
          qty: variance,
          unitCost,
          txNumber: countNumber,
          txType: 'PHYSICAL_COUNT_ADJ',
          referenceType: 'PHYSICAL_COUNT',
          referenceId: countId,
          reason: item.notes || `Physical count surplus (${countNumber})`,
          performedBy: params.auth.userId,
          performedByName: params.auth.fullName,
          approvedBy: params.auth.fullName,
        });
        netVarianceValue += cred.totalValue;
      } else {
        const ded = deductDepartmentFEFOAtomic({
          organizationId: params.auth.organizationId,
          branchId: dept.branch_id,
          departmentId: dept.id,
          productId: item.productId,
          qty: Math.abs(variance),
          preferredBatchNumber: item.batchNumber,
          exactBatchRequired: true,
          allowExpiredDisposal: true,
          txNumber: countNumber,
          txType: 'PHYSICAL_COUNT_ADJ',
          referenceType: 'PHYSICAL_COUNT',
          referenceId: countId,
          reason: item.notes || `Physical count shortage (${countNumber})`,
          performedBy: params.auth.userId,
          performedByName: params.auth.fullName,
          approvedBy: params.auth.fullName,
        });
        netVarianceValue -= ded.totalCost;
      }
    }

    netVarianceValue = Number(netVarianceValue.toFixed(2));
    if (Math.abs(netVarianceValue) >= 0.01) {
      postBalancedJournal({
        organizationId: params.auth.organizationId,
        branchId: dept.branch_id,
        sourceModule: 'DEPARTMENT_PHYSICAL_COUNT',
        sourceId: countId,
        description: `Dept Physical Count Reconciliation ${countNumber} (${dept.name})`,
        postedBy: params.auth.userId,
        lines:
          netVarianceValue > 0
            ? [
                { accountCode: '1330', debit: netVarianceValue, memo: `Physical count surplus (${countNumber})` },
                { accountCode: '5400', credit: netVarianceValue, memo: 'Physical count variance recovery' },
              ]
            : [
                { accountCode: '5400', debit: Math.abs(netVarianceValue), memo: `Physical count shortage (${countNumber})` },
                { accountCode: '1330', credit: Math.abs(netVarianceValue), memo: 'Physical count inventory write-down' },
              ],
      });
    }

    recordAudit({
      organizationId: params.auth.organizationId,
      branchId: dept.branch_id,
      userId: params.auth.userId,
      action: 'DEPT_PHYSICAL_COUNT_RECONCILED',
      entityType: 'DEPARTMENT_STOCK_COUNT',
      entityId: countId,
      details: { countNumber, varianceLinesCount, netVarianceValue },
    });

    return { id: countId, countNumber, varianceLinesCount, netVarianceValue };
  });
}
