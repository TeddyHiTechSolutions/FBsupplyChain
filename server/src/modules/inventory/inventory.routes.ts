import { Router } from 'express';
import { z } from 'zod';
import { execute, newId, nextDocNumber, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { assertBranchAccess, assertWarehouseAccess, requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { postBalancedJournal } from '../finance/finance.service.ts';
import { issueStockFEFOAtomic, receiveStockAtomic, reverseStockTransactionAtomic } from './inventory.service.ts';
import stockRequestsRouter from './stockRequests.routes.ts';

const router = Router();
router.use(requireAuth);
router.use('/stock-requests', stockRequestsRouter);

router.get('/balances', requirePermission('inventory:read', 'warehouses:read', 'pharmacy:read', 'optical:read'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const branchId = String(req.query.branchId || '').trim();
    const warehouseId = String(req.query.warehouseId || '').trim();

    if (branchId) assertBranchAccess(req.auth!, branchId);
    if (warehouseId) assertWarehouseAccess(req.auth!, warehouseId);

    let sql = `
      SELECT sb.*, p.sku, p.product_code, p.name AS product_name, p.issue_uom, p.reorder_level AS default_reorder_level,
             p.batch_tracked, p.expiry_tracked, p.selling_price, c.name AS category_name,
             w.name AS warehouse_name, w.code AS warehouse_code, b.name AS branch_name
      FROM stock_balances sb
      JOIN products p ON p.id = sb.product_id
      JOIN product_categories c ON c.id = p.category_id
      JOIN warehouses w ON w.id = sb.warehouse_id
      JOIN branches b ON b.id = sb.branch_id
      WHERE sb.organization_id = ?
    `;
    const params: string[] = [orgId];
    if (branchId) {
      sql += ` AND sb.branch_id = ?`;
      params.push(branchId);
    }
    if (warehouseId) {
      sql += ` AND sb.warehouse_id = ?`;
      params.push(warehouseId);
    }
    sql += ` ORDER BY b.name, w.name, p.name`;

    const balances = queryAll(sql, params).filter(
      (row: Record<string, unknown>) =>
        req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(row.warehouse_id)),
    );

    res.json({ balances });
  } catch (err) {
    next(err);
  }
});

router.get('/batches', requirePermission('inventory:read', 'warehouses:read', 'pharmacy:read', 'optical:read'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const warehouseId = String(req.query.warehouseId || '').trim();
    const branchId = String(req.query.branchId || '').trim();
    const productId = String(req.query.productId || '').trim();
    const expiryStatusFilter = String(req.query.expiryStatus || '').trim().toUpperCase();
    const search = String(req.query.search || '').trim().toLowerCase();

    if (branchId) assertBranchAccess(req.auth!, branchId);
    if (warehouseId) assertWarehouseAccess(req.auth!, warehouseId);

    let sql = `
      SELECT pb.*, p.name AS product_name, p.sku, p.issue_uom, p.batch_tracked, p.expiry_tracked,
             pc.name AS category_name,
             w.name AS warehouse_name, w.code AS warehouse_code, w.warehouse_type,
             b.name AS branch_name
      FROM product_batches pb
      JOIN products p ON p.id = pb.product_id
      LEFT JOIN product_categories pc ON pc.id = p.category_id
      JOIN warehouses w ON w.id = pb.warehouse_id
      JOIN branches b ON b.id = pb.branch_id
      WHERE pb.organization_id = ? AND pb.qty_on_hand > 0
    `;
    const params: string[] = [orgId];
    if (branchId) {
      sql += ` AND pb.branch_id = ?`;
      params.push(branchId);
    }
    if (warehouseId) {
      sql += ` AND pb.warehouse_id = ?`;
      params.push(warehouseId);
    }
    if (productId) {
      sql += ` AND pb.product_id = ?`;
      params.push(productId);
    }
    sql += ` ORDER BY CASE WHEN pb.expiry_date IS NULL THEN 1 ELSE 0 END, pb.expiry_date ASC`;

    const today = nowIso().slice(0, 10);
    const todayMs = new Date(today).getTime();

    const batches = queryAll<{
      id: string;
      warehouse_id: string;
      branch_id: string;
      product_id: string;
      product_name: string;
      sku: string;
      batch_number: string;
      expiry_date: string | null;
      qty_on_hand: number;
      qty_reserved: number;
      unit_cost: number;
    }>(sql, params)
      .filter(
        (row) =>
          req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(row.warehouse_id)),
      )
      .map((row) => {
        const expDate = row.expiry_date ? row.expiry_date.slice(0, 10) : null;
        const daysRemaining = expDate
          ? Math.ceil((new Date(expDate).getTime() - todayMs) / (24 * 60 * 60 * 1000))
          : null;
        let expiryStatus: 'EXPIRED' | 'EXPIRING_30D' | 'EXPIRING_60D' | 'EXPIRING_90D' | 'VALID' | 'NON_EXPIRING' =
          'NON_EXPIRING';
        if (daysRemaining !== null) {
          if (daysRemaining < 0) expiryStatus = 'EXPIRED';
          else if (daysRemaining <= 30) expiryStatus = 'EXPIRING_30D';
          else if (daysRemaining <= 60) expiryStatus = 'EXPIRING_60D';
          else if (daysRemaining <= 90) expiryStatus = 'EXPIRING_90D';
          else expiryStatus = 'VALID';
        }
        return {
          ...row,
          qty_available: Math.max(0, Number((row.qty_on_hand - row.qty_reserved).toFixed(4))),
          days_remaining: daysRemaining,
          expiry_status: expiryStatus,
          is_expired: expiryStatus === 'EXPIRED',
        };
      })
      .filter((row) => {
        if (expiryStatusFilter && expiryStatusFilter !== 'ALL') {
          if (expiryStatusFilter === 'EXPIRING_SOON') {
            if (!['EXPIRING_30D', 'EXPIRING_60D', 'EXPIRING_90D'].includes(row.expiry_status)) return false;
          } else if (row.expiry_status !== expiryStatusFilter) {
            return false;
          }
        }
        if (!search) return true;
        return (
          row.batch_number.toLowerCase().includes(search) ||
          row.product_name.toLowerCase().includes(search) ||
          row.sku.toLowerCase().includes(search)
        );
      });

    res.json({ batches });
  } catch (err) {
    next(err);
  }
});

router.get('/transactions', requirePermission('inventory:read', 'warehouses:read', 'pharmacy:read', 'optical:read'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const warehouseId = String(req.query.warehouseId || '').trim();
    if (warehouseId) assertWarehouseAccess(req.auth!, warehouseId);

    let sql = `
      SELECT st.*, w.name AS warehouse_name, b.name AS branch_name, u.full_name AS actor_name,
             (SELECT COUNT(*) FROM stock_transactions r WHERE r.reversed_tx_id = st.id) AS is_reversed,
             COALESCE((SELECT SUM(ABS(sti.total_value)) FROM stock_transaction_items sti WHERE sti.transaction_id = st.id), 0) AS tx_value
      FROM stock_transactions st
      JOIN warehouses w ON w.id = st.warehouse_id
      JOIN branches b ON b.id = st.branch_id
      LEFT JOIN users u ON u.id = st.posted_by
      WHERE st.organization_id = ?
    `;
    const params: string[] = [orgId];
    if (warehouseId) {
      sql += ` AND st.warehouse_id = ?`;
      params.push(warehouseId);
    }
    sql += ` ORDER BY st.posted_at DESC LIMIT 120`;

    const transactions = queryAll(sql, params).filter(
      (row: Record<string, unknown>) =>
        req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(row.warehouse_id)),
    );

    res.json({ transactions });
  } catch (err) {
    next(err);
  }
});

router.get('/stock-card/:productId', requirePermission('inventory:read', 'warehouses:read', 'pharmacy:read', 'optical:read'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const productId = String(req.params.productId);
    const warehouseId = String(req.query.warehouseId || '').trim();
    if (warehouseId) assertWarehouseAccess(req.auth!, warehouseId);

    let sql = `
      SELECT sti.*, st.tx_number, st.tx_type, st.posted_at, st.notes, w.name AS warehouse_name
      FROM stock_transaction_items sti
      JOIN stock_transactions st ON st.id = sti.transaction_id
      JOIN warehouses w ON w.id = st.warehouse_id
      WHERE st.organization_id = ? AND sti.product_id = ?
    `;
    const params: string[] = [orgId, productId];
    if (warehouseId) {
      sql += ` AND st.warehouse_id = ?`;
      params.push(warehouseId);
    }
    sql += ` ORDER BY st.posted_at DESC`;

    const movements = queryAll(sql, params);
    res.json({ movements });
  } catch (err) {
    next(err);
  }
});

const adjustSchema = z.object({
  warehouseId: z.string().min(3),
  productId: z.string().min(3),
  adjustmentType: z.enum(['INCREASE', 'DAMAGE_WRITEOFF', 'EXPIRED_DISPOSAL', 'COUNT_LOSS']),
  qty: z.number().positive(),
  preferredBatchId: z.string().min(3).optional(),
  batchNumber: z.string().optional(),
  expiryDate: z.string().optional(),
  unitCost: z.number().min(0).optional(),
  reason: z.string().min(3),
});

router.post('/adjust', requirePermission('inventory:write'), (req, res, next) => {
  try {
    const body = adjustSchema.parse(req.body);
    const { branchId } = assertWarehouseAccess(req.auth!, body.warehouseId);
    const orgId = req.auth!.organizationId;

    const result = withTransaction(() => {
      const product = queryOne<{ id: string; name: string; standard_cost: number }>(
        `SELECT id, name, standard_cost FROM products WHERE id = ? AND organization_id = ?`,
        [body.productId, orgId],
      );
      if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

      if (body.adjustmentType === 'INCREASE') {
        const unitCost = body.unitCost ?? product.standard_cost;
        const rec = receiveStockAtomic({
          organizationId: orgId,
          branchId,
          warehouseId: body.warehouseId,
          txType: 'ADJUSTMENT_IN',
          referenceType: 'ADJUSTMENT',
          notes: body.reason,
          postedBy: req.auth!.userId,
          items: [
            {
              productId: body.productId,
              batchNumber: body.batchNumber || `ADJ-${Date.now().toString().slice(-6)}`,
              expiryDate: body.expiryDate ?? null,
              qty: body.qty,
              unitCost,
            },
          ],
        });
        if (rec.totalValue > 0) {
          postBalancedJournal({
            organizationId: orgId,
            branchId,
            sourceModule: 'INVENTORY_ADJUSTMENT',
            sourceId: rec.txId,
            description: `Stock Gain Adjustment ${rec.txNumber}: ${body.reason}`,
            postedBy: req.auth!.userId,
            lines: [
              { accountCode: '1300', debit: rec.totalValue, memo: product.name },
              { accountCode: '5400', credit: rec.totalValue, memo: 'Inventory gain offset' },
            ],
          });
        }
        return rec;
      }

      let resolvedBatchId = body.preferredBatchId;
      if (!resolvedBatchId && body.batchNumber?.trim()) {
        const matched = queryOne<{ id: string }>(
          `SELECT id FROM product_batches WHERE warehouse_id = ? AND product_id = ? AND batch_number = ?`,
          [body.warehouseId, body.productId, body.batchNumber.trim()],
        );
        if (matched) resolvedBatchId = matched.id;
      }

      const iss = issueStockFEFOAtomic({
        organizationId: orgId,
        branchId,
        warehouseId: body.warehouseId,
        txType: body.adjustmentType,
        referenceType: 'ADJUSTMENT',
        notes: body.reason,
        postedBy: req.auth!.userId,
        allowExpiredDisposal: body.adjustmentType === 'EXPIRED_DISPOSAL',
        items: [
          {
            productId: body.productId,
            qty: body.qty,
            preferredBatchId: resolvedBatchId,
            exactBatchRequired: Boolean(resolvedBatchId),
          },
        ],
      });

      if (iss.totalCost > 0) {
        postBalancedJournal({
          organizationId: orgId,
          branchId,
          sourceModule: 'INVENTORY_DISPOSAL',
          sourceId: iss.txId,
          description: `${body.adjustmentType} ${iss.txNumber}: ${body.reason}`,
          postedBy: req.auth!.userId,
          lines: [
            { accountCode: '5400', debit: iss.totalCost, memo: body.reason },
            { accountCode: '1300', credit: iss.totalCost, memo: product.name },
          ],
        });
      }

      recordAudit({
        organizationId: orgId,
        branchId,
        userId: req.auth!.userId,
        action: body.adjustmentType,
        entityType: 'STOCK_TRANSACTION',
        entityId: iss.txId,
        details: { productId: body.productId, qty: body.qty, reason: body.reason },
      });

      return iss;
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

const reverseSchema = z.object({
  reason: z.string().min(3),
});

router.post('/reverse/:txId', requirePermission('inventory:write'), (req, res, next) => {
  try {
    const body = reverseSchema.parse(req.body);
    const tx = queryOne<{ warehouse_id: string }>(`SELECT warehouse_id FROM stock_transactions WHERE id = ? AND organization_id = ?`, [
      String(req.params.txId),
      req.auth!.organizationId,
    ]);
    if (!tx) throw new AppError(404, 'Transaction not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, tx.warehouse_id);

    const rev = reverseStockTransactionAtomic({
      organizationId: req.auth!.organizationId,
      txId: String(req.params.txId),
      reason: body.reason,
      postedBy: req.auth!.userId,
    });
    res.status(201).json(rev);
  } catch (err) {
    next(err);
  }
});

const stockCountSchema = z.object({
  warehouseId: z.string().min(3),
  notes: z.string().optional(),
  items: z.array(z.object({ productId: z.string().min(3), countedQty: z.number().min(0) })).min(1),
});

router.post('/counts', requirePermission('inventory:write'), (req, res, next) => {
  try {
    const body = stockCountSchema.parse(req.body);
    const { branchId } = assertWarehouseAccess(req.auth!, body.warehouseId);
    const orgId = req.auth!.organizationId;

    const result = withTransaction(() => {
      const countId = newId('cnt');
      const countNum = nextDocNumber(orgId, branchId, 'CNT');
      execute(
        `INSERT INTO stock_counts (id, organization_id, branch_id, warehouse_id, count_number, status, notes, counted_by, counted_at)
         VALUES (?, ?, ?, ?, ?, 'POSTED', ?, ?, ?)`,
        [countId, orgId, branchId, body.warehouseId, countNum, body.notes ?? null, req.auth!.userId, nowIso()],
      );

      for (const line of body.items) {
        const bal = queryOne<{ qty_on_hand: number; avg_unit_cost: number }>(
          `SELECT qty_on_hand, avg_unit_cost FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
          [body.warehouseId, line.productId],
        );
        const sysQty = bal?.qty_on_hand ?? 0;
        const unitCost = bal?.avg_unit_cost ?? 0;
        const variance = line.countedQty - sysQty;

        execute(
          `INSERT INTO stock_count_items (id, stock_count_id, product_id, system_qty, counted_qty, variance_qty, unit_cost)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [newId('cnti'), countId, line.productId, sysQty, line.countedQty, variance, unitCost],
        );

        if (variance > 0) {
          receiveStockAtomic({
            organizationId: orgId,
            branchId,
            warehouseId: body.warehouseId,
            txType: 'COUNT_GAIN',
            referenceType: 'STOCK_COUNT',
            referenceId: countId,
            notes: `Stocktake ${countNum} positive variance`,
            postedBy: req.auth!.userId,
            items: [{ productId: line.productId, batchNumber: `CNT-${countNum}`, qty: variance, unitCost }],
          });
        } else if (variance < 0) {
          issueStockFEFOAtomic({
            organizationId: orgId,
            branchId,
            warehouseId: body.warehouseId,
            txType: 'COUNT_LOSS',
            referenceType: 'STOCK_COUNT',
            referenceId: countId,
            notes: `Stocktake ${countNum} shrinkage variance`,
            postedBy: req.auth!.userId,
            items: [{ productId: line.productId, qty: Math.abs(variance) }],
          });
        }
      }

      return { countId, countNum };
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
