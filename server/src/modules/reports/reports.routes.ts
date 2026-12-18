import { Router } from 'express';
import { queryAll, queryOne } from '../../database/db.ts';
import { assertBranchAccess, assertWarehouseAccess, requireAuth } from '../../middleware/auth.ts';

const router = Router();
router.use(requireAuth);

router.get('/dashboard', (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const branchId = String(req.query.branchId || '').trim();
    const warehouseId = String(req.query.warehouseId || '').trim();

    if (branchId) assertBranchAccess(req.auth!, branchId);
    if (warehouseId) assertWarehouseAccess(req.auth!, warehouseId);

    const whFilter = warehouseId ? ` AND sb.warehouse_id = '${warehouseId.replace(/'/g, '')}'` : '';
    const brFilter = branchId ? ` AND branch_id = '${branchId.replace(/'/g, '')}'` : '';

    const kpis = {
      inventoryValuation:
        queryOne<{ val: number }>(
          `SELECT COALESCE(SUM(sb.qty_on_hand * sb.avg_unit_cost), 0) AS val FROM stock_balances sb WHERE sb.organization_id = ? ${branchId ? 'AND sb.branch_id = ?' : ''} ${warehouseId ? 'AND sb.warehouse_id = ?' : ''}`,
          [orgId, ...(branchId ? [branchId] : []), ...(warehouseId ? [warehouseId] : [])],
        )?.val ?? 0,
      activeBranches: queryOne<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM branches WHERE organization_id = ? AND status = 'ACTIVE'`, [orgId])?.cnt ?? 0,
      activeWarehouses: queryOne<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM warehouses WHERE organization_id = ? AND status = 'ACTIVE'`, [orgId])?.cnt ?? 0,
      totalProducts: queryOne<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM products WHERE organization_id = ? AND status = 'ACTIVE'`, [orgId])?.cnt ?? 0,
      lowStockCount:
        queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM stock_balances sb JOIN products p ON p.id = sb.product_id
           WHERE sb.organization_id = ? AND sb.qty_on_hand <= COALESCE(sb.reorder_level, p.reorder_level) ${whFilter ? '' : ''}`,
          [orgId],
        )?.cnt ?? 0,
      expiringSoonCount:
        queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM product_batches
           WHERE organization_id = ? AND qty_on_hand > 0 AND expiry_date IS NOT NULL AND expiry_date <= date('now', '+90 days')`,
          [orgId],
        )?.cnt ?? 0,
      pendingRequisitions:
        queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM purchase_requisitions WHERE organization_id = ? AND status NOT IN ('CONVERTED_TO_PO', 'REJECTED')`,
          [orgId],
        )?.cnt ?? 0,
      openPurchaseOrders:
        queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM purchase_orders WHERE organization_id = ? AND status IN ('PENDING_APPROVAL', 'ISSUED', 'PARTIALLY_RECEIVED')`,
          [orgId],
        )?.cnt ?? 0,
      inTransitTransfers:
        queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM warehouse_transfers WHERE organization_id = ? AND status IN ('IN_TRANSIT', 'PARTIALLY_RECEIVED')`,
          [orgId],
        )?.cnt ?? 0,
      pharmacySalesTotal:
        queryOne<{ val: number }>(
          `SELECT COALESCE(SUM(total_amount), 0) AS val FROM pharmacy_sales WHERE organization_id = ? AND status = 'COMPLETED'`,
          [orgId],
        )?.val ?? 0,
      opticalSalesTotal:
        queryOne<{ val: number }>(
          `SELECT COALESCE(SUM(total_amount), 0) AS val FROM optical_orders WHERE organization_id = ?`,
          [orgId],
        )?.val ?? 0,
      activeWorkshopJobs:
        queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM workshop_jobs WHERE organization_id = ? AND stage != 'DELIVERED'`,
          [orgId],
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
       WHERE sb.organization_id = ? AND sb.qty_on_hand <= COALESCE(sb.reorder_level, p.reorder_level)
       ORDER BY sb.qty_on_hand ASC LIMIT 12`,
      [orgId],
    );

    const expiringBatches = queryAll(
      `SELECT pb.batch_number, pb.expiry_date, pb.qty_on_hand, p.name AS product_name, p.sku, w.name AS warehouse_name
       FROM product_batches pb
       JOIN products p ON p.id = pb.product_id
       JOIN warehouses w ON w.id = pb.warehouse_id
       WHERE pb.organization_id = ? AND pb.qty_on_hand > 0 AND pb.expiry_date IS NOT NULL AND pb.expiry_date <= date('now', '+180 days')
       ORDER BY pb.expiry_date ASC LIMIT 12`,
      [orgId],
    );

    const branchBreakdown = queryAll(
      `SELECT b.id, b.code, b.name,
              COALESCE((SELECT SUM(sb.qty_on_hand * sb.avg_unit_cost) FROM stock_balances sb WHERE sb.branch_id = b.id), 0) AS inventory_value,
              COALESCE((SELECT SUM(ps.total_amount) FROM pharmacy_sales ps WHERE ps.branch_id = b.id AND ps.status = 'COMPLETED'), 0) AS pharmacy_sales,
              COALESCE((SELECT SUM(oo.total_amount) FROM optical_orders oo WHERE oo.branch_id = b.id), 0) AS optical_sales
       FROM branches b
       WHERE b.organization_id = ?
       ORDER BY b.is_head_office DESC, b.name`,
      [orgId],
    );

    void brFilter;
    res.json({ kpis, lowStockItems, expiringBatches, branchBreakdown });
  } catch (err) {
    next(err);
  }
});

router.get('/analytics', (req, res) => {
  const orgId = req.auth!.organizationId;
  const stockValuationByWarehouse = queryAll(
    `SELECT w.code, w.name AS warehouse_name, w.warehouse_type, b.name AS branch_name,
            COUNT(sb.id) AS sku_count,
            COALESCE(SUM(sb.qty_on_hand), 0) AS total_units,
            COALESCE(SUM(sb.qty_on_hand * sb.avg_unit_cost), 0) AS total_value
     FROM warehouses w
     JOIN branches b ON b.id = w.branch_id
     LEFT JOIN stock_balances sb ON sb.warehouse_id = w.id
     WHERE w.organization_id = ?
     GROUP BY w.id
     ORDER BY total_value DESC`,
    [orgId],
  );

  const supplierSpend = queryAll(
    `SELECT s.code, s.name AS supplier_name, s.rating,
            COUNT(po.id) AS po_count,
            COALESCE(SUM(po.total_amount), 0) AS total_spend
     FROM suppliers s
     LEFT JOIN purchase_orders po ON po.supplier_id = s.id
     WHERE s.organization_id = ?
     GROUP BY s.id
     ORDER BY total_spend DESC`,
    [orgId],
  );

  const workshopPerformance = queryAll(
    `SELECT COALESCE(technician_name, 'Unassigned') AS technician_name,
            COUNT(*) AS total_jobs,
            SUM(CASE WHEN stage = 'DELIVERED' THEN 1 ELSE 0 END) AS delivered_jobs,
            SUM(scrap_qty) AS total_scrap,
            SUM(rework_count) AS total_rework,
            COALESCE(SUM(production_cost), 0) AS total_cost
     FROM workshop_jobs
     WHERE organization_id = ?
     GROUP BY technician_name`,
    [orgId],
  );

  res.json({ stockValuationByWarehouse, supplierSpend, workshopPerformance });
});

export default router;
