import { Router } from 'express';
import { z } from 'zod';
import { execute, newId, nextDocNumber, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { assertBranchAccess, assertWarehouseAccess, buildDepartmentScopeSql, requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { postBalancedJournal } from '../finance/finance.service.ts';
import { issueStockFEFOAtomic, receiveStockAtomic } from '../inventory/inventory.service.ts';
import {
  actOnDepartmentAdjustmentAtomic,
  assertClinicalDepartmentAccess,
  authorizeDeptTransferAtomic,
  consumeDepartmentStockAtomic,
  createDeptTransferAtomic,
  dispatchDeptTransferAtomic,
  ensureDepartmentCoaAndSeed,
  getBatchTraceability,
  getDepartmentDashboardData,
  getDepartmentStockWithBatches,
  getEligibleWarehouseBatches,
  getUnifiedBatchExpiryRegistry,
  receiveDeptTransferAtomic,
  receiveFromMainWarehouseAtomic,
  reconcilePhysicalCountAtomic,
  recordDepartmentWastageAtomic,
  requestDepartmentAdjustmentAtomic,
  returnDeptStockToWarehouseAtomic,
  updateDepartmentMinMax,
} from './departments.service.ts';

const router = Router();
router.use(requireAuth);

// 1. Department-specific stock dashboard & alerts
router.get('/dashboard', requirePermission('departments:read'), (req, res, next) => {
  try {
    const departmentId = typeof req.query.departmentId === 'string' && req.query.departmentId ? req.query.departmentId : undefined;
    const branchId = typeof req.query.branchId === 'string' && req.query.branchId ? req.query.branchId : undefined;
    if (branchId) assertBranchAccess(req.auth!, branchId);
    const data = getDepartmentDashboardData(req.auth!, { departmentId, branchId });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// 2. Department stock balances with batch/expiry breakdown & min/max status
router.get('/stock', requirePermission('departments:read'), (req, res, next) => {
  try {
    const departmentId = typeof req.query.departmentId === 'string' ? req.query.departmentId : '';
    if (!departmentId) {
      throw new AppError(400, 'departmentId query parameter is required', 'MISSING_DEPARTMENT_ID');
    }
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    res.json(getDepartmentStockWithBatches(req.auth!, departmentId, search));
  } catch (err) {
    next(err);
  }
});

// 2b. Unified Cross-Store & Department Batch & Expiry Tracking Registry
router.get('/batches', requirePermission('departments:read', 'inventory:read'), (req, res, next) => {
  try {
    const rawScope = typeof req.query.scope === 'string' ? req.query.scope.toUpperCase() : 'ALL';
    const scope = rawScope === 'DEPARTMENTS' || rawScope === 'STORES' ? rawScope : 'ALL';
    const branchId = typeof req.query.branchId === 'string' && req.query.branchId ? req.query.branchId : undefined;
    const departmentId = typeof req.query.departmentId === 'string' && req.query.departmentId ? req.query.departmentId : undefined;
    const warehouseId = typeof req.query.warehouseId === 'string' && req.query.warehouseId ? req.query.warehouseId : undefined;
    const storeType = typeof req.query.storeType === 'string' && req.query.storeType ? req.query.storeType : undefined;
    const expiryStatus = typeof req.query.expiryStatus === 'string' && req.query.expiryStatus ? req.query.expiryStatus : undefined;
    const search = typeof req.query.search === 'string' && req.query.search ? req.query.search : undefined;

    res.json(
      getUnifiedBatchExpiryRegistry(req.auth!, {
        scope,
        branchId,
        departmentId,
        warehouseId,
        storeType,
        expiryStatus,
        search,
      }),
    );
  } catch (err) {
    next(err);
  }
});

// 2c. Lot / Batch Traceability across GRNs, Hospital Stores & Clinical Departments
router.get('/batches/trace', requirePermission('departments:read', 'inventory:read'), (req, res, next) => {
  try {
    const batchNumber = typeof req.query.batchNumber === 'string' ? req.query.batchNumber : '';
    const productId = typeof req.query.productId === 'string' && req.query.productId ? req.query.productId : undefined;
    res.json(getBatchTraceability(req.auth!, batchNumber, productId));
  } catch (err) {
    next(err);
  }
});

// 2d. Eligible non-expired warehouse batches for department receiving selection
router.get('/warehouse-batches', requirePermission('departments:read', 'inventory:read'), (req, res, next) => {
  try {
    const warehouseId = typeof req.query.warehouseId === 'string' ? req.query.warehouseId : '';
    if (!warehouseId) {
      throw new AppError(400, 'warehouseId query parameter is required', 'MISSING_WAREHOUSE_ID');
    }
    const productId = typeof req.query.productId === 'string' && req.query.productId ? req.query.productId : undefined;
    res.json(getEligibleWarehouseBatches(req.auth!, warehouseId, productId));
  } catch (err) {
    next(err);
  }
});

const minMaxSchema = z.object({
  departmentId: z.string().min(3),
  productId: z.string().min(3),
  minStock: z.number().min(0),
  maxStock: z.number().min(0),
  reorderQty: z.number().min(0),
});

router.put('/stock/min-max', requirePermission('departments:write', 'departments:approve'), (req, res, next) => {
  try {
    const body = minMaxSchema.parse(req.body);
    const result = updateDepartmentMinMax({
      auth: req.auth!,
      departmentId: body.departmentId,
      productId: body.productId,
      minStock: body.minStock,
      maxStock: body.maxStock,
      reorderQty: body.reorderQty,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// 3. Receive stock from main warehouse into department sub-store (batch/expiry preserved)
const receiveFromWhSchema = z.object({
  departmentId: z.string().min(3),
  warehouseId: z.string().min(3),
  requisitionId: z.string().min(3).optional(),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(3),
        qty: z.number().positive(),
        requisitionItemId: z.string().min(3).optional(),
        preferredBatchId: z.string().min(3).optional(),
      }),
    )
    .min(1),
});

router.post('/receive-from-warehouse', requirePermission('departments:write', 'departments:issue', 'inventory:write'), (req, res, next) => {
  try {
    const body = receiveFromWhSchema.parse(req.body);
    const result = receiveFromMainWarehouseAtomic({
      auth: req.auth!,
      departmentId: body.departmentId,
      warehouseId: body.warehouseId,
      requisitionId: body.requisitionId,
      notes: body.notes,
      items: body.items,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// 4. Clinical issue & consumption recording (FEFO non-expired batches only)
const consumeSchema = z.object({
  departmentId: z.string().min(3),
  patientOrCaseRef: z.string().min(2).max(160),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(3),
        qty: z.number().positive(),
        batchNumber: z.string().optional(),
      }),
    )
    .min(1),
});

router.post('/consume', requirePermission('departments:write', 'departments:issue'), (req, res, next) => {
  try {
    const body = consumeSchema.parse(req.body);
    const result = consumeDepartmentStockAtomic({
      auth: req.auth!,
      departmentId: body.departmentId,
      patientOrCaseRef: body.patientOrCaseRef,
      notes: body.notes,
      items: body.items,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// 5. Damaged, expired, and wasted stock recording
const wastageSchema = z.object({
  departmentId: z.string().min(3),
  productId: z.string().min(3),
  batchNumber: z.string().min(1),
  wastageType: z.enum(['DAMAGED', 'EXPIRED', 'WASTED']),
  qty: z.number().positive(),
  reason: z.string().min(3).max(300),
});

router.post('/wastage', requirePermission('departments:write', 'departments:approve'), (req, res, next) => {
  try {
    const body = wastageSchema.parse(req.body);
    const result = recordDepartmentWastageAtomic({
      auth: req.auth!,
      departmentId: body.departmentId,
      productId: body.productId,
      batchNumber: body.batchNumber,
      wastageType: body.wastageType,
      qty: body.qty,
      reason: body.reason,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// 6. Stock return to main warehouse (usable non-expired batches)
const returnWhSchema = z.object({
  departmentId: z.string().min(3),
  warehouseId: z.string().min(3),
  productId: z.string().min(3),
  batchNumber: z.string().min(1),
  qty: z.number().positive(),
  reason: z.string().min(2).max(300),
});

router.post('/return-to-warehouse', requirePermission('departments:write', 'inventory:write'), (req, res, next) => {
  try {
    const body = returnWhSchema.parse(req.body);
    const result = returnDeptStockToWarehouseAtomic({
      auth: req.auth!,
      departmentId: body.departmentId,
      warehouseId: body.warehouseId,
      productId: body.productId,
      batchNumber: body.batchNumber,
      qty: body.qty,
      reason: body.reason,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// 7. Department-to-department stock transfers (with authorization gate)
router.get('/transfers', requirePermission('departments:read'), (req, res, next) => {
  try {
    ensureDepartmentCoaAndSeed(req.auth!.organizationId);
    const orgId = req.auth!.organizationId;
    const deptId = typeof req.query.departmentId === 'string' && req.query.departmentId ? req.query.departmentId : undefined;
    if (deptId) assertClinicalDepartmentAccess(req.auth!, deptId);

    const deptScopeFrom = buildDepartmentScopeSql(req.auth!, 'dt.from_department_id');
    const deptScopeTo = buildDepartmentScopeSql(req.auth!, 'dt.to_department_id');
    if (deptScopeFrom.empty) {
      res.json({ transfers: [], items: [] });
      return;
    }

    const transfers = queryAll<{
      id: string;
      from_branch_id: string;
      to_branch_id: string;
      from_department_id: string;
      to_department_id: string;
      from_dept_name: string;
      to_dept_name: string;
      from_branch_name: string;
      to_branch_name: string;
      transfer_number: string;
      status: string;
    }>(
      `SELECT dt.*, fd.name AS from_dept_name, td.name AS to_dept_name,
              fb.name AS from_branch_name, tb.name AS to_branch_name
       FROM department_transfers dt
       JOIN departments fd ON fd.id = dt.from_department_id
       JOIN departments td ON td.id = dt.to_department_id
       JOIN branches fb ON fb.id = dt.from_branch_id
       JOIN branches tb ON tb.id = dt.to_branch_id
       WHERE dt.organization_id = ?
         AND (${deptScopeFrom.clause} OR ${deptScopeTo.clause})
       ORDER BY dt.created_at DESC`,
      [orgId, ...deptScopeFrom.params, ...deptScopeTo.params],
    ).filter((t) => {
      if (!req.auth!.isSuperAdmin && !req.auth!.allowedBranchIds.includes(t.from_branch_id) && !req.auth!.allowedBranchIds.includes(t.to_branch_id)) {
        return false;
      }
      if (deptId && t.from_department_id !== deptId && t.to_department_id !== deptId) return false;
      return true;
    });

    const allowedTransferIds = new Set(transfers.map((t) => t.id));
    const items = queryAll<{ transfer_id: string }>(
      `SELECT dti.*, p.sku, p.name AS product_name, p.issue_uom
       FROM department_transfer_items dti
       JOIN products p ON p.id = dti.product_id
       JOIN department_transfers dt ON dt.id = dti.transfer_id
       WHERE dt.organization_id = ?`,
      [orgId],
    ).filter((i) => allowedTransferIds.has(i.transfer_id));

    res.json({ transfers, items });
  } catch (err) {
    next(err);
  }
});

const createDeptTransferSchema = z.object({
  fromDepartmentId: z.string().min(3),
  toDepartmentId: z.string().min(3),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(3),
        batchNumber: z.string().optional(),
        qty: z.number().positive(),
      }),
    )
    .min(1),
});

router.post('/transfers', requirePermission('departments:write'), (req, res, next) => {
  try {
    const body = createDeptTransferSchema.parse(req.body);
    const result = createDeptTransferAtomic({
      auth: req.auth!,
      fromDepartmentId: body.fromDepartmentId,
      toDepartmentId: body.toDepartmentId,
      notes: body.notes,
      items: body.items,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

const authTransferSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  reason: z.string().optional(),
});

router.post('/transfers/:id/authorize', requirePermission('departments:approve'), (req, res, next) => {
  try {
    const body = authTransferSchema.parse(req.body);
    const result = authorizeDeptTransferAtomic({
      auth: req.auth!,
      transferId: String(req.params.id),
      action: body.action,
      reason: body.reason,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/transfers/:id/dispatch', requirePermission('departments:write', 'departments:issue'), (req, res, next) => {
  try {
    const result = dispatchDeptTransferAtomic({ auth: req.auth!, transferId: String(req.params.id) });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/transfers/:id/receive', requirePermission('departments:write', 'departments:issue'), (req, res, next) => {
  try {
    const result = receiveDeptTransferAtomic({ auth: req.auth!, transferId: String(req.params.id) });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// 8. Stock adjustments with supervisor approval workflow
router.get('/adjustments', requirePermission('departments:read'), (req, res, next) => {
  try {
    ensureDepartmentCoaAndSeed(req.auth!.organizationId);
    const orgId = req.auth!.organizationId;
    const deptId = typeof req.query.departmentId === 'string' && req.query.departmentId ? req.query.departmentId : undefined;
    if (deptId) assertClinicalDepartmentAccess(req.auth!, deptId);

    const deptScope = buildDepartmentScopeSql(req.auth!, 'dsa.department_id');
    if (deptScope.empty) {
      res.json({ adjustments: [] });
      return;
    }

    const adjustments = queryAll<{ branch_id: string; department_id: string }>(
      `SELECT dsa.*, d.name AS department_name, b.name AS branch_name, p.sku, p.name AS product_name, p.issue_uom
       FROM department_stock_adjustments dsa
       JOIN departments d ON d.id = dsa.department_id
       JOIN branches b ON b.id = dsa.branch_id
       JOIN products p ON p.id = dsa.product_id
       WHERE dsa.organization_id = ?
         AND ${deptScope.clause}
       ORDER BY dsa.created_at DESC`,
      [orgId, ...deptScope.params],
    ).filter((a) => {
      if (!req.auth!.isSuperAdmin && !req.auth!.allowedBranchIds.includes(a.branch_id)) return false;
      if (deptId && a.department_id !== deptId) return false;
      return true;
    });

    res.json({ adjustments });
  } catch (err) {
    next(err);
  }
});

const requestAdjSchema = z.object({
  departmentId: z.string().min(3),
  productId: z.string().min(3),
  batchNumber: z.string().min(1),
  expiryDate: z.string().nullable().optional(),
  adjustmentType: z.enum(['INCREASE', 'DECREASE']),
  qty: z.number().positive(),
  reason: z.string().min(3).max(300),
});

router.post('/adjustments', requirePermission('departments:write'), (req, res, next) => {
  try {
    const body = requestAdjSchema.parse(req.body);
    const result = requestDepartmentAdjustmentAtomic({
      auth: req.auth!,
      departmentId: body.departmentId,
      productId: body.productId,
      batchNumber: body.batchNumber,
      expiryDate: body.expiryDate ?? null,
      adjustmentType: body.adjustmentType,
      qty: body.qty,
      reason: body.reason,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

const actAdjSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  rejectionReason: z.string().optional(),
});

router.post('/adjustments/:id/act', requirePermission('departments:approve'), (req, res, next) => {
  try {
    const body = actAdjSchema.parse(req.body);
    const result = actOnDepartmentAdjustmentAtomic({
      auth: req.auth!,
      adjustmentId: String(req.params.id),
      action: body.action,
      rejectionReason: body.rejectionReason,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// 9. Physical stock count & reconciliation
router.get('/counts', requirePermission('departments:read'), (req, res, next) => {
  try {
    ensureDepartmentCoaAndSeed(req.auth!.organizationId);
    const orgId = req.auth!.organizationId;
    const deptId = typeof req.query.departmentId === 'string' && req.query.departmentId ? req.query.departmentId : undefined;
    if (deptId) assertClinicalDepartmentAccess(req.auth!, deptId);

    const deptScope = buildDepartmentScopeSql(req.auth!, 'dsc.department_id');
    if (deptScope.empty) {
      res.json({ counts: [], items: [] });
      return;
    }

    const counts = queryAll<{ id: string; branch_id: string; department_id: string }>(
      `SELECT dsc.*, d.name AS department_name, b.name AS branch_name
       FROM department_stock_counts dsc
       JOIN departments d ON d.id = dsc.department_id
       JOIN branches b ON b.id = dsc.branch_id
       WHERE dsc.organization_id = ?
         AND ${deptScope.clause}
       ORDER BY dsc.counted_at DESC`,
      [orgId, ...deptScope.params],
    ).filter((c) => {
      if (!req.auth!.isSuperAdmin && !req.auth!.allowedBranchIds.includes(c.branch_id)) return false;
      if (deptId && c.department_id !== deptId) return false;
      return true;
    });

    const allowedCountIds = new Set(counts.map((c) => c.id));
    const items = queryAll<{ count_id: string }>(
      `SELECT dsci.*, p.sku, p.name AS product_name, p.issue_uom
       FROM department_stock_count_items dsci
       JOIN products p ON p.id = dsci.product_id
       JOIN department_stock_counts dsc ON dsc.id = dsci.count_id
       WHERE dsc.organization_id = ?`,
      [orgId],
    ).filter((i) => allowedCountIds.has(i.count_id));

    res.json({ counts, items });
  } catch (err) {
    next(err);
  }
});

const countSchema = z.object({
  departmentId: z.string().min(3),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(3),
        batchNumber: z.string().min(1),
        expiryDate: z.string().nullable().optional(),
        countedQty: z.number().min(0),
        notes: z.string().optional(),
      }),
    )
    .min(1),
});

router.post('/counts', requirePermission('departments:write', 'departments:approve'), (req, res, next) => {
  try {
    const body = countSchema.parse(req.body);
    const result = reconcilePhysicalCountAtomic({
      auth: req.auth!,
      departmentId: body.departmentId,
      notes: body.notes,
      items: body.items,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// 10. Department-specific immutable inventory ledger
router.get('/ledger', requirePermission('departments:read'), (req, res, next) => {
  try {
    ensureDepartmentCoaAndSeed(req.auth!.organizationId);
    const orgId = req.auth!.organizationId;
    const deptId = typeof req.query.departmentId === 'string' && req.query.departmentId ? req.query.departmentId : undefined;
    const txType = typeof req.query.txType === 'string' && req.query.txType ? req.query.txType : undefined;
    const productId = typeof req.query.productId === 'string' && req.query.productId ? req.query.productId : undefined;
    const dateFrom = typeof req.query.dateFrom === 'string' && req.query.dateFrom ? req.query.dateFrom : undefined;
    const dateTo = typeof req.query.dateTo === 'string' && req.query.dateTo ? req.query.dateTo : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    if (deptId) assertClinicalDepartmentAccess(req.auth!, deptId);

    const deptScope = buildDepartmentScopeSql(req.auth!, 'dl.department_id');
    if (deptScope.empty) {
      res.json({ entries: [] });
      return;
    }

    const conditions = [`dl.organization_id = ?`, deptScope.clause];
    const params: Array<string> = [orgId, ...deptScope.params];

    if (deptId) {
      conditions.push(`dl.department_id = ?`);
      params.push(deptId);
    }
    if (txType) {
      conditions.push(`dl.tx_type = ?`);
      params.push(txType);
    }
    if (productId) {
      conditions.push(`dl.product_id = ?`);
      params.push(productId);
    }
    if (dateFrom) {
      conditions.push(`substr(dl.created_at, 1, 10) >= ?`);
      params.push(dateFrom);
    }
    if (dateTo) {
      conditions.push(`substr(dl.created_at, 1, 10) <= ?`);
      params.push(dateTo);
    }

    const entries = queryAll<{
      branch_id: string;
      tx_number: string;
      product_name: string;
      sku: string;
      batch_number: string | null;
      reason: string | null;
      patient_or_case_ref: string | null;
      department_name: string;
    }>(
      `SELECT dl.*, d.name AS department_name, d.dept_type, b.name AS branch_name,
              p.sku, p.name AS product_name, p.issue_uom
       FROM department_stock_ledger dl
       JOIN departments d ON d.id = dl.department_id
       JOIN branches b ON b.id = dl.branch_id
       JOIN products p ON p.id = dl.product_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY dl.created_at DESC
       LIMIT 300`,
      params,
    ).filter((e) => {
      if (!req.auth!.isSuperAdmin && !req.auth!.allowedBranchIds.includes(e.branch_id)) return false;
      if (!search) return true;
      return (
        e.tx_number.toLowerCase().includes(search) ||
        e.product_name.toLowerCase().includes(search) ||
        e.sku.toLowerCase().includes(search) ||
        (e.batch_number || '').toLowerCase().includes(search) ||
        (e.reason || '').toLowerCase().includes(search) ||
        (e.patient_or_case_ref || '').toLowerCase().includes(search) ||
        e.department_name.toLowerCase().includes(search)
      );
    });

    res.json({ entries });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Existing Departmental Store Requisitions (preserved + scoped to clinical depts)
// =========================================================================
router.get('/requisitions', requirePermission('departments:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  const deptScope = buildDepartmentScopeSql(req.auth!, 'dr.department_id');
  if (deptScope.empty) {
    res.json({ requisitions: [], items: [] });
    return;
  }

  const requisitions = queryAll<Record<string, unknown>>(
    `SELECT dr.*, d.name AS department_name, d.dept_type, w.name AS warehouse_name, b.name AS branch_name
     FROM department_requisitions dr
     JOIN departments d ON d.id = dr.department_id
     JOIN warehouses w ON w.id = dr.warehouse_id
     JOIN branches b ON b.id = dr.branch_id
     WHERE dr.organization_id = ?
       AND ${deptScope.clause}
       AND UPPER(d.dept_type) NOT IN ('OPTICAL', 'OPTICAL_SHOP', 'OPTICAL_WORKSHOP', 'PHARMACY')
     ORDER BY dr.created_at DESC`,
    [orgId, ...deptScope.params],
  ).filter((r) => {
    if (req.auth!.isSuperAdmin) return true;
    if (!req.auth!.hasOrgWideDepartmentAccess) {
      return req.auth!.allowedDepartmentIds.includes(String(r.department_id));
    }
    return req.auth!.allowedWarehouseIds.includes(String(r.warehouse_id));
  });

  const allowedReqIds = new Set(requisitions.map((r) => String(r.id)));
  const items = queryAll<{ requisition_id: string }>(
    `SELECT dri.*, p.name AS product_name, p.sku, p.issue_uom
     FROM department_requisition_items dri
     JOIN products p ON p.id = dri.product_id
     JOIN department_requisitions dr ON dr.id = dri.requisition_id
     WHERE dr.organization_id = ?`,
    [orgId],
  ).filter((i) => allowedReqIds.has(i.requisition_id));

  res.json({ requisitions, items });
});

const createReqSchema = z.object({
  departmentId: z.string().min(3),
  warehouseId: z.string().min(3),
  notes: z.string().optional(),
  items: z.array(z.object({ productId: z.string().min(3), qty: z.number().positive() })).min(1),
});

router.post('/requisitions', requirePermission('departments:write'), (req, res, next) => {
  try {
    const body = createReqSchema.parse(req.body);
    const { branchId } = assertWarehouseAccess(req.auth!, body.warehouseId);
    const orgId = req.auth!.organizationId;

    const dept = assertClinicalDepartmentAccess(req.auth!, body.departmentId);
    if (dept.branch_id !== branchId) {
      throw new AppError(400, 'Department must belong to the same branch as the issuing warehouse', 'BRANCH_MISMATCH');
    }

    const result = withTransaction(() => {
      const reqId = newId('dreq');
      const reqNumber = nextDocNumber(orgId, branchId, 'DREQ');
      execute(
        `INSERT INTO department_requisitions (id, organization_id, branch_id, department_id, warehouse_id, req_number, status, notes, requested_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'APPROVED', ?, ?, ?)`,
        [reqId, orgId, branchId, body.departmentId, body.warehouseId, reqNumber, body.notes ?? null, req.auth!.userId, nowIso()],
      );
      for (const item of body.items) {
        execute(
          `INSERT INTO department_requisition_items (id, requisition_id, product_id, qty_requested) VALUES (?, ?, ?, ?)`,
          [newId('dreqi'), reqId, item.productId, item.qty],
        );
      }
      return { id: reqId, reqNumber };
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

const issueSchema = z.object({
  items: z.array(z.object({ itemId: z.string().min(3), qtyToIssue: z.number().positive() })).min(1),
});

router.post('/requisitions/:id/issue', requirePermission('departments:issue', 'inventory:write'), (req, res, next) => {
  try {
    const body = issueSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const dr = queryOne<{ id: string; branch_id: string; warehouse_id: string; req_number: string; department_id: string }>(
      `SELECT * FROM department_requisitions WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!dr) throw new AppError(404, 'Department requisition not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, dr.warehouse_id);

    const result = withTransaction(() => {
      const issueLines: Array<{ productId: string; qty: number }> = [];

      for (const l of body.items) {
        const line = queryOne<{ id: string; product_id: string; qty_requested: number; qty_issued: number }>(
          `SELECT * FROM department_requisition_items WHERE id = ? AND requisition_id = ?`,
          [l.itemId, dr.id],
        );
        if (!line) throw new AppError(404, 'Requisition line not found', 'NOT_FOUND');
        if (line.qty_issued + l.qtyToIssue > line.qty_requested + 0.0001) {
          throw new AppError(400, 'Issue quantity exceeds requested quantity', 'OVER_ISSUE');
        }
        execute(`UPDATE department_requisition_items SET qty_issued = qty_issued + ?, qty_consumed = qty_consumed + ? WHERE id = ?`, [
          l.qtyToIssue,
          l.qtyToIssue,
          line.id,
        ]);
        issueLines.push({ productId: line.product_id, qty: l.qtyToIssue });
      }

      const iss = issueStockFEFOAtomic({
        organizationId: orgId,
        branchId: dr.branch_id,
        warehouseId: dr.warehouse_id,
        txType: 'DEPT_ISSUE',
        referenceType: 'DEPARTMENT_REQUISITION',
        referenceId: dr.id,
        notes: `Issued to department requisition ${dr.req_number}`,
        postedBy: req.auth!.userId,
        items: issueLines,
      });

      const all = queryAll<{ qty_requested: number; qty_issued: number }>(
        `SELECT qty_requested, qty_issued FROM department_requisition_items WHERE requisition_id = ?`,
        [dr.id],
      );
      const complete = all.every((x) => x.qty_issued >= x.qty_requested - 0.0001);
      const status = complete ? 'ISSUED' : 'PARTIALLY_ISSUED';
      execute(`UPDATE department_requisitions SET status = ? WHERE id = ?`, [status, dr.id]);

      if (iss.totalCost > 0) {
        postBalancedJournal({
          organizationId: orgId,
          branchId: dr.branch_id,
          sourceModule: 'DEPARTMENT_CONSUMPTION',
          sourceId: dr.id,
          description: `Department Store Issuance ${dr.req_number}`,
          postedBy: req.auth!.userId,
          lines: [
            { accountCode: '5200', debit: iss.totalCost, memo: `Dept Requisition ${dr.req_number}` },
            { accountCode: '1300', credit: iss.totalCost, memo: 'Surgical / Medical inventory issued' },
          ],
        });
      }

      return { status, txNumber: iss.txNumber, totalCost: iss.totalCost };
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

const returnSchema = z.object({
  itemId: z.string().min(3),
  qtyToReturn: z.number().positive(),
});

router.post('/requisitions/:id/return', requirePermission('departments:write', 'inventory:write'), (req, res, next) => {
  try {
    const body = returnSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const dr = queryOne<{ id: string; branch_id: string; warehouse_id: string; req_number: string }>(
      `SELECT * FROM department_requisitions WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!dr) throw new AppError(404, 'Requisition not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, dr.warehouse_id);

    const result = withTransaction(() => {
      const line = queryOne<{ id: string; product_id: string; qty_issued: number; qty_returned: number }>(
        `SELECT * FROM department_requisition_items WHERE id = ? AND requisition_id = ?`,
        [body.itemId, dr.id],
      );
      if (!line) throw new AppError(404, 'Line item not found', 'NOT_FOUND');
      if (line.qty_returned + body.qtyToReturn > line.qty_issued) {
        throw new AppError(400, 'Return exceeds issued quantity', 'OVER_RETURN');
      }

      const prod = queryOne<{ standard_cost: number }>(`SELECT standard_cost FROM products WHERE id = ?`, [line.product_id]);
      const rec = receiveStockAtomic({
        organizationId: orgId,
        branchId: dr.branch_id,
        warehouseId: dr.warehouse_id,
        txType: 'DEPT_RETURN',
        referenceType: 'DEPARTMENT_REQUISITION',
        referenceId: dr.id,
        notes: `Returned from dept requisition ${dr.req_number}`,
        postedBy: req.auth!.userId,
        items: [{ productId: line.product_id, batchNumber: `RET-${dr.req_number}`, qty: body.qtyToReturn, unitCost: prod?.standard_cost || 0 }],
      });

      execute(
        `UPDATE department_requisition_items SET qty_returned = qty_returned + ?, qty_consumed = MAX(0, qty_consumed - ?) WHERE id = ?`,
        [body.qtyToReturn, body.qtyToReturn, line.id],
      );

      if (rec.totalValue > 0) {
        postBalancedJournal({
          organizationId: orgId,
          branchId: dr.branch_id,
          sourceModule: 'DEPARTMENT_RETURN',
          sourceId: dr.id,
          description: `Department Return ${dr.req_number}`,
          postedBy: req.auth!.userId,
          lines: [
            { accountCode: '1300', debit: rec.totalValue, memo: 'Inventory returned to store' },
            { accountCode: '5200', credit: rec.totalValue, memo: 'Dept consumption credit' },
          ],
        });
      }

      return rec;
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
