import { Router } from 'express';
import { queryAll, queryOne } from '../../database/db.ts';
import { assertBranchAccess, assertWarehouseAccess, requireAuth, requirePermission } from '../../middleware/auth.ts';

const router = Router();
router.use(requireAuth);

router.get('/dashboard', requirePermission('dashboard:read', 'reports:read'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const branchId = String(req.query.branchId || '').trim();
    const warehouseId = String(req.query.warehouseId || '').trim();

    if (branchId) assertBranchAccess(req.auth!, branchId);
    if (warehouseId) assertWarehouseAccess(req.auth!, warehouseId);

    const allowedBranches = req.auth!.isSuperAdmin
      ? null
      : req.auth!.allowedBranchIds.length > 0
        ? req.auth!.allowedBranchIds
        : ['__NONE__'];
    const allowedWarehouses = req.auth!.isSuperAdmin
      ? null
      : req.auth!.allowedWarehouseIds.length > 0
        ? req.auth!.allowedWarehouseIds
        : ['__NONE__'];

    const sbConds = ['sb.organization_id = ?'];
    const sbParams: string[] = [orgId];
    if (branchId) {
      sbConds.push('sb.branch_id = ?');
      sbParams.push(branchId);
    } else if (allowedBranches) {
      sbConds.push(`sb.branch_id IN (${allowedBranches.map(() => '?').join(',')})`);
      sbParams.push(...allowedBranches);
    }
    if (warehouseId) {
      sbConds.push('sb.warehouse_id = ?');
      sbParams.push(warehouseId);
    } else if (allowedWarehouses) {
      sbConds.push(`sb.warehouse_id IN (${allowedWarehouses.map(() => '?').join(',')})`);
      sbParams.push(...allowedWarehouses);
    }

    const pbConds = [`pb.organization_id = ?`, `pb.qty_on_hand > 0`, `pb.expiry_date IS NOT NULL`];
    const pbParams: string[] = [orgId];
    if (branchId) {
      pbConds.push('pb.branch_id = ?');
      pbParams.push(branchId);
    } else if (allowedBranches) {
      pbConds.push(`pb.branch_id IN (${allowedBranches.map(() => '?').join(',')})`);
      pbParams.push(...allowedBranches);
    }
    if (warehouseId) {
      pbConds.push('pb.warehouse_id = ?');
      pbParams.push(warehouseId);
    } else if (allowedWarehouses) {
      pbConds.push(`pb.warehouse_id IN (${allowedWarehouses.map(() => '?').join(',')})`);
      pbParams.push(...allowedWarehouses);
    }

    const brConds = ['organization_id = ?'];
    const brParams: string[] = [orgId];
    if (branchId) {
      brConds.push('branch_id = ?');
      brParams.push(branchId);
    } else if (allowedBranches) {
      brConds.push(`branch_id IN (${allowedBranches.map(() => '?').join(',')})`);
      brParams.push(...allowedBranches);
    }

    const kpis = {
      inventoryValuation:
        queryOne<{ val: number }>(
          `SELECT COALESCE(SUM(sb.qty_on_hand * sb.avg_unit_cost), 0) AS val FROM stock_balances sb WHERE ${sbConds.join(' AND ')}`,
          sbParams,
        )?.val ?? 0,
      activeBranches:
        queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM branches WHERE organization_id = ? AND status = 'ACTIVE' ${allowedBranches ? `AND id IN (${allowedBranches.map(() => '?').join(',')})` : ''}`,
          allowedBranches ? [orgId, ...allowedBranches] : [orgId],
        )?.cnt ?? 0,
      activeWarehouses:
        queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM warehouses WHERE organization_id = ? AND status = 'ACTIVE' ${allowedWarehouses ? `AND id IN (${allowedWarehouses.map(() => '?').join(',')})` : ''}`,
          allowedWarehouses ? [orgId, ...allowedWarehouses] : [orgId],
        )?.cnt ?? 0,
      totalProducts:
        queryOne<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM products WHERE organization_id = ? AND status = 'ACTIVE'`, [orgId])?.cnt ?? 0,
      lowStockCount:
        queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM stock_balances sb JOIN products p ON p.id = sb.product_id
           WHERE ${sbConds.join(' AND ')} AND sb.qty_on_hand <= COALESCE(sb.reorder_level, p.reorder_level)`,
          sbParams,
        )?.cnt ?? 0,
      expiringSoonCount:
        queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM product_batches pb
           WHERE ${pbConds.join(' AND ')} AND pb.expiry_date <= date('now', '+90 days')`,
          pbParams,
        )?.cnt ?? 0,
      pendingRequisitions:
        queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM purchase_requisitions WHERE ${brConds.join(' AND ')} AND status NOT IN ('CONVERTED_TO_PO', 'REJECTED')`,
          brParams,
        )?.cnt ?? 0,
      openPurchaseOrders:
        queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM purchase_orders WHERE ${brConds.join(' AND ')} AND status IN ('PENDING_APPROVAL', 'ISSUED', 'PARTIALLY_RECEIVED')`,
          brParams,
        )?.cnt ?? 0,
      inTransitTransfers:
        queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM warehouse_transfers WHERE organization_id = ? AND status IN ('IN_TRANSIT', 'PARTIALLY_RECEIVED')`,
          [orgId],
        )?.cnt ?? 0,
      pharmacySalesTotal:
        queryOne<{ val: number }>(
          `SELECT COALESCE(SUM(total_amount), 0) AS val FROM pharmacy_sales WHERE ${brConds.join(' AND ')} AND status = 'COMPLETED'`,
          brParams,
        )?.val ?? 0,
      opticalSalesTotal:
        queryOne<{ val: number }>(
          `SELECT COALESCE(SUM(total_amount), 0) AS val FROM optical_orders WHERE ${brConds.join(' AND ')}`,
          brParams,
        )?.val ?? 0,
      activeWorkshopJobs:
        queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM workshop_jobs WHERE ${brConds.join(' AND ')} AND stage != 'DELIVERED'`,
          brParams,
        )?.cnt ?? 0,
      supplierPayables:
        queryOne<{ val: number }>(
          `SELECT COALESCE(SUM(total_amount - paid_amount), 0) AS val FROM purchase_invoices WHERE organization_id = ? AND status != 'PAID'`,
          [orgId],
        )?.val ?? 0,
    };

    const lowStockItems = queryAll(
      `SELECT sb.qty_on_hand, COALESCE(sb.reorder_level, p.reorder_level) AS reorder_level, p.name AS product_name, p.sku, p.issue_uom,
              w.name AS warehouse_name, b.name AS branch_name
       FROM stock_balances sb
       JOIN products p ON p.id = sb.product_id
       JOIN warehouses w ON w.id = sb.warehouse_id
       JOIN branches b ON b.id = sb.branch_id
       WHERE ${sbConds.join(' AND ')} AND sb.qty_on_hand <= COALESCE(sb.reorder_level, p.reorder_level)
       ORDER BY sb.qty_on_hand ASC LIMIT 12`,
      sbParams,
    );

    const expiringBatches = queryAll(
      `SELECT pb.batch_number, pb.expiry_date, pb.qty_on_hand, p.name AS product_name, p.sku, w.name AS warehouse_name
       FROM product_batches pb
       JOIN products p ON p.id = pb.product_id
       JOIN warehouses w ON w.id = pb.warehouse_id
       WHERE ${pbConds.join(' AND ')} AND pb.expiry_date <= date('now', '+180 days')
       ORDER BY pb.expiry_date ASC LIMIT 12`,
      pbParams,
    );

    const branchBreakdown = queryAll(
      `SELECT b.id, b.code, b.name,
              COALESCE((SELECT SUM(sb.qty_on_hand * sb.avg_unit_cost) FROM stock_balances sb WHERE sb.branch_id = b.id), 0) AS inventory_value,
              COALESCE((SELECT SUM(ps.total_amount) FROM pharmacy_sales ps WHERE ps.branch_id = b.id AND ps.status = 'COMPLETED'), 0) AS pharmacy_sales,
              COALESCE((SELECT SUM(oo.total_amount) FROM optical_orders oo WHERE oo.branch_id = b.id), 0) AS optical_sales
       FROM branches b
       WHERE b.organization_id = ? ${allowedBranches ? `AND b.id IN (${allowedBranches.map(() => '?').join(',')})` : ''}
       ORDER BY b.is_head_office DESC, b.name`,
      allowedBranches ? [orgId, ...allowedBranches] : [orgId],
    );

    res.json({ kpis, lowStockItems, expiringBatches, branchBreakdown });
  } catch (err) {
    next(err);
  }
});

router.get('/analytics', requirePermission('reports:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  const allowedWarehouses = req.auth!.isSuperAdmin
    ? null
    : req.auth!.allowedWarehouseIds.length > 0
      ? req.auth!.allowedWarehouseIds
      : ['__NONE__'];
  const allowedBranches = req.auth!.isSuperAdmin
    ? null
    : req.auth!.allowedBranchIds.length > 0
      ? req.auth!.allowedBranchIds
      : ['__NONE__'];

  const stockValuationByWarehouse = queryAll(
    `SELECT w.code, w.name AS warehouse_name, w.warehouse_type, b.name AS branch_name,
            COUNT(sb.id) AS sku_count,
            COALESCE(SUM(sb.qty_on_hand), 0) AS total_units,
            COALESCE(SUM(sb.qty_on_hand * sb.avg_unit_cost), 0) AS total_value
     FROM warehouses w
     JOIN branches b ON b.id = w.branch_id
     LEFT JOIN stock_balances sb ON sb.warehouse_id = w.id
     WHERE w.organization_id = ? ${allowedWarehouses ? `AND w.id IN (${allowedWarehouses.map(() => '?').join(',')})` : ''}
     GROUP BY w.id
     ORDER BY total_value DESC`,
    allowedWarehouses ? [orgId, ...allowedWarehouses] : [orgId],
  );

  const supplierSpend = queryAll(
    `SELECT s.code, s.name AS supplier_name, s.rating,
            COUNT(po.id) AS po_count,
            COALESCE(SUM(po.total_amount), 0) AS total_spend
     FROM suppliers s
     LEFT JOIN purchase_orders po ON po.supplier_id = s.id ${allowedBranches ? `AND po.branch_id IN (${allowedBranches.map(() => '?').join(',')})` : ''}
     WHERE s.organization_id = ?
     GROUP BY s.id
     ORDER BY total_spend DESC`,
    allowedBranches ? [...allowedBranches, orgId] : [orgId],
  );

  const workshopPerformance = queryAll(
    `SELECT COALESCE(technician_name, 'Unassigned') AS technician_name,
            COUNT(*) AS total_jobs,
            SUM(CASE WHEN stage = 'DELIVERED' THEN 1 ELSE 0 END) AS delivered_jobs,
            SUM(scrap_qty) AS total_scrap,
            SUM(rework_count) AS total_rework,
            COALESCE(SUM(production_cost), 0) AS total_cost
     FROM workshop_jobs
     WHERE organization_id = ? ${allowedBranches ? `AND branch_id IN (${allowedBranches.map(() => '?').join(',')})` : ''}
     GROUP BY technician_name`,
    allowedBranches ? [orgId, ...allowedBranches] : [orgId],
  );

  res.json({ stockValuationByWarehouse, supplierSpend, workshopPerformance });
});

export default router;
