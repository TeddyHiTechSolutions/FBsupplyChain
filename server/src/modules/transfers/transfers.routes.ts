import { Router } from 'express';
import { z } from 'zod';
import { execute, newId, nextDocNumber, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { assertWarehouseAccess, requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { issueStockFEFOAtomic, receiveStockAtomic } from '../inventory/inventory.service.ts';
import { hasPermissionMatch } from '../rbac/permissions.ts';

const router = Router();
router.use(requireAuth);

router.get('/', requirePermission('transfers:read', 'warehouses:read', 'inventory:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  const transfers = queryAll(
    `SELECT t.*,
            fw.name AS from_warehouse_name, fb.name AS from_branch_name,
            tw.name AS to_warehouse_name, tb.name AS to_branch_name
     FROM warehouse_transfers t
     JOIN warehouses fw ON fw.id = t.from_warehouse_id
     JOIN branches fb ON fb.id = t.from_branch_id
     JOIN warehouses tw ON tw.id = t.to_warehouse_id
     JOIN branches tb ON tb.id = t.to_branch_id
     WHERE t.organization_id = ?
     ORDER BY t.created_at DESC`,
    [orgId],
  ).filter(
    (t: Record<string, unknown>) =>
      req.auth!.isSuperAdmin ||
      req.auth!.allowedWarehouseIds.includes(String(t.from_warehouse_id)) ||
      req.auth!.allowedWarehouseIds.includes(String(t.to_warehouse_id)),
  );

  const allowedTransferIds = new Set(transfers.map((t: Record<string, unknown>) => String(t.id)));
  const items = queryAll(
    `SELECT wti.*, p.name AS product_name, p.sku, p.issue_uom
     FROM warehouse_transfer_items wti
     JOIN products p ON p.id = wti.product_id
     JOIN warehouse_transfers wt ON wt.id = wti.transfer_id
     WHERE wt.organization_id = ?`,
    [orgId],
  ).filter((item: Record<string, unknown>) => req.auth!.isSuperAdmin || allowedTransferIds.has(String(item.transfer_id)));

  res.json({ transfers, items });
});

const createTransferSchema = z.object({
  fromWarehouseId: z.string().min(3),
  toWarehouseId: z.string().min(3),
  notes: z.string().optional(),
  items: z.array(z.object({ productId: z.string().min(3), qty: z.number().positive() })).min(1),
});

router.post('/', requirePermission('transfers:write'), (req, res, next) => {
  try {
    const body = createTransferSchema.parse(req.body);
    if (body.fromWarehouseId === body.toWarehouseId) {
      throw new AppError(400, 'Source and destination warehouses must differ', 'SAME_WAREHOUSE');
    }
    const { branchId: fromBranchId } = assertWarehouseAccess(req.auth!, body.fromWarehouseId);
    const toWh = queryOne<{ branch_id: string; organization_id: string }>(
      `SELECT branch_id, organization_id FROM warehouses WHERE id = ?`,
      [body.toWarehouseId],
    );
    if (!toWh || toWh.organization_id !== req.auth!.organizationId) {
      throw new AppError(403, 'Invalid destination warehouse', 'FORBIDDEN');
    }

    const result = withTransaction(() => {
      const trId = newId('trf');
      const trNumber = nextDocNumber(req.auth!.organizationId, fromBranchId, 'TRF');
      execute(
        `INSERT INTO warehouse_transfers (id, organization_id, transfer_number, from_branch_id, from_warehouse_id, to_branch_id, to_warehouse_id, status, notes, requested_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', ?, ?, ?)`,
        [trId, req.auth!.organizationId, trNumber, fromBranchId, body.fromWarehouseId, toWh.branch_id, body.toWarehouseId, body.notes ?? null, req.auth!.userId, nowIso()],
      );

      for (const item of body.items) {
        execute(
          `INSERT INTO warehouse_transfer_items (id, transfer_id, product_id, qty_requested) VALUES (?, ?, ?, ?)`,
          [newId('trfi'), trId, item.productId, item.qty],
        );
      }

      return { id: trId, transferNumber: trNumber, status: 'PENDING_APPROVAL' };
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/approve', requirePermission('transfers:approve', 'approvals:act'), (req, res, next) => {
  try {
    const tr = queryOne<{ id: string; status: string; from_warehouse_id: string }>(
      `SELECT id, status, from_warehouse_id FROM warehouse_transfers WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), req.auth!.organizationId],
    );
    if (!tr) throw new AppError(404, 'Transfer not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, tr.from_warehouse_id);
    execute(`UPDATE warehouse_transfers SET status = 'APPROVED', approved_by = ? WHERE id = ?`, [req.auth!.userId, tr.id]);
    res.json({ id: tr.id, status: 'APPROVED' });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/dispatch', requirePermission('transfers:write'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const tr = queryOne<{
      id: string;
      transfer_number: string;
      from_branch_id: string;
      from_warehouse_id: string;
      to_branch_id: string;
      to_warehouse_id: string;
      status: string;
    }>(`SELECT * FROM warehouse_transfers WHERE id = ? AND organization_id = ?`, [String(req.params.id), orgId]);

    if (!tr) throw new AppError(404, 'Transfer not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, tr.from_warehouse_id);
    if (!['APPROVED', 'PENDING_APPROVAL'].includes(tr.status)) {
      throw new AppError(400, `Cannot dispatch transfer in status ${tr.status}`, 'INVALID_STATUS');
    }
    if (
      tr.status === 'PENDING_APPROVAL' &&
      !req.auth!.isSuperAdmin &&
      !hasPermissionMatch(req.auth!.permissions, 'transfers:approve') &&
      !hasPermissionMatch(req.auth!.permissions, 'approvals:act')
    ) {
      throw new AppError(403, 'Transfer must be approved before dispatch', 'APPROVAL_REQUIRED');
    }

    const result = withTransaction(() => {
      const items = queryAll<{ id: string; product_id: string; qty_requested: number }>(
        `SELECT id, product_id, qty_requested FROM warehouse_transfer_items WHERE transfer_id = ?`,
        [tr.id],
      );

      const iss = issueStockFEFOAtomic({
        organizationId: orgId,
        branchId: tr.from_branch_id,
        warehouseId: tr.from_warehouse_id,
        txType: 'TRANSFER_DISPATCH',
        referenceType: 'WAREHOUSE_TRANSFER',
        referenceId: tr.id,
        notes: `Dispatch for transfer ${tr.transfer_number}`,
        postedBy: req.auth!.userId,
        items: items.map((i) => ({ productId: i.product_id, qty: i.qty_requested })),
      });

      for (const item of items) {
        const alloc = iss.allocatedBatches.filter((b) => b.productId === item.product_id);
        const avgCost =
          alloc.length > 0
            ? alloc.reduce((s, b) => s + b.qty * b.unitCost, 0) / alloc.reduce((s, b) => s + b.qty, 0)
            : 0;

        execute(
          `UPDATE warehouse_transfer_items SET qty_dispatched = ?, unit_cost = ? WHERE id = ?`,
          [item.qty_requested, Number(avgCost.toFixed(4)), item.id],
        );

        const destBal = queryOne<{ id: string }>(
          `SELECT id FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
          [tr.to_warehouse_id, item.product_id],
        );
        if (destBal) {
          execute(`UPDATE stock_balances SET qty_in_transit = qty_in_transit + ? WHERE id = ?`, [item.qty_requested, destBal.id]);
        } else {
          execute(
            `INSERT INTO stock_balances (id, organization_id, branch_id, warehouse_id, product_id, qty_on_hand, qty_reserved, qty_in_transit, avg_unit_cost, updated_at)
             VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
            [newId('sb'), orgId, tr.to_branch_id, tr.to_warehouse_id, item.product_id, item.qty_requested, avgCost, nowIso()],
          );
        }
      }

      execute(`UPDATE warehouse_transfers SET status = 'IN_TRANSIT', dispatched_at = ? WHERE id = ?`, [nowIso(), tr.id]);
      recordAudit({
        organizationId: orgId,
        branchId: tr.from_branch_id,
        userId: req.auth!.userId,
        action: 'TRANSFER_DISPATCHED',
        entityType: 'WAREHOUSE_TRANSFER',
        entityId: tr.id,
      });

      return { id: tr.id, status: 'IN_TRANSIT', txNumber: iss.txNumber };
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

const receiveTransferSchema = z.object({
  items: z.array(
    z.object({
      transferItemId: z.string().min(3),
      qtyReceived: z.number().min(0),
      qtyDamaged: z.number().min(0).default(0),
    }),
  ),
});

router.post('/:id/receive', requirePermission('transfers:write'), (req, res, next) => {
  try {
    const body = receiveTransferSchema.parse(req.body);
    const orgId = req.auth!.organizationId;

    const tr = queryOne<{
      id: string;
      transfer_number: string;
      to_branch_id: string;
      to_warehouse_id: string;
      status: string;
    }>(`SELECT * FROM warehouse_transfers WHERE id = ? AND organization_id = ?`, [String(req.params.id), orgId]);

    if (!tr) throw new AppError(404, 'Transfer not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, tr.to_warehouse_id);
    if (!['IN_TRANSIT', 'PARTIALLY_RECEIVED'].includes(tr.status)) {
      throw new AppError(400, `Transfer cannot be received in status ${tr.status}`, 'INVALID_STATUS');
    }

    const result = withTransaction(() => {
      const receiveLines: Array<{ productId: string; batchNumber: string; qty: number; unitCost: number }> = [];

      for (const line of body.items) {
        const ti = queryOne<{
          id: string;
          product_id: string;
          qty_dispatched: number;
          qty_received: number;
          qty_damaged: number;
          unit_cost: number;
        }>(`SELECT * FROM warehouse_transfer_items WHERE id = ? AND transfer_id = ?`, [line.transferItemId, tr.id]);
        if (!ti) throw new AppError(404, 'Transfer item not found', 'NOT_FOUND');

        const accounted = ti.qty_received + ti.qty_damaged + line.qtyReceived + line.qtyDamaged;
        if (accounted > ti.qty_dispatched + 0.0001) {
          throw new AppError(400, 'Received + damaged exceeds dispatched quantity', 'OVER_RECEIPT');
        }

        execute(
          `UPDATE warehouse_transfer_items SET qty_received = qty_received + ?, qty_damaged = qty_damaged + ? WHERE id = ?`,
          [line.qtyReceived, line.qtyDamaged, ti.id],
        );

        const clearTransit = line.qtyReceived + line.qtyDamaged;
        execute(
          `UPDATE stock_balances SET qty_in_transit = MAX(0, qty_in_transit - ?) WHERE warehouse_id = ? AND product_id = ?`,
          [clearTransit, tr.to_warehouse_id, ti.product_id],
        );

        if (line.qtyReceived > 0) {
          receiveLines.push({
            productId: ti.product_id,
            batchNumber: `TRF-${tr.transfer_number}`,
            qty: line.qtyReceived,
            unitCost: ti.unit_cost,
          });
        }
      }

      if (receiveLines.length > 0) {
        receiveStockAtomic({
          organizationId: orgId,
          branchId: tr.to_branch_id,
          warehouseId: tr.to_warehouse_id,
          txType: 'TRANSFER_RECEIVE',
          referenceType: 'WAREHOUSE_TRANSFER',
          referenceId: tr.id,
          notes: `Received transfer ${tr.transfer_number}`,
          postedBy: req.auth!.userId,
          items: receiveLines,
        });
      }

      const remaining = queryAll<{ qty_dispatched: number; qty_received: number; qty_damaged: number }>(
        `SELECT qty_dispatched, qty_received, qty_damaged FROM warehouse_transfer_items WHERE transfer_id = ?`,
        [tr.id],
      );
      const allSettled = remaining.every((r) => r.qty_received + r.qty_damaged >= r.qty_dispatched - 0.0001);
      const nextStatus = allSettled ? 'RECEIVED' : 'PARTIALLY_RECEIVED';

      execute(`UPDATE warehouse_transfers SET status = ?, received_at = ? WHERE id = ?`, [nextStatus, nowIso(), tr.id]);
      return { id: tr.id, status: nextStatus };
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
