import { Router } from 'express';
import { z } from 'zod';
import { execute, newId, nextDocNumber, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { assertWarehouseAccess, requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { postBalancedJournal } from '../finance/finance.service.ts';
import { issueStockFEFOAtomic, receiveStockAtomic } from '../inventory/inventory.service.ts';

const router = Router();
router.use(requireAuth);

router.get('/overview', requirePermission('procurement:read', 'suppliers:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  const requisitions = queryAll(
    `SELECT pr.*, w.name AS warehouse_name, b.name AS branch_name, u.full_name AS requester_name
     FROM purchase_requisitions pr
     JOIN warehouses w ON w.id = pr.warehouse_id
     JOIN branches b ON b.id = pr.branch_id
     LEFT JOIN users u ON u.id = pr.requested_by
     WHERE pr.organization_id = ?
     ORDER BY pr.created_at DESC`,
    [orgId],
  ).filter((r: Record<string, unknown>) => req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(r.warehouse_id)));

  const quotations = queryAll(
    `SELECT sq.*, s.name AS supplier_name, pr.pr_number
     FROM supplier_quotations sq
     JOIN suppliers s ON s.id = sq.supplier_id
     LEFT JOIN purchase_requisitions pr ON pr.id = sq.requisition_id
     WHERE sq.organization_id = ?
     ORDER BY sq.created_at DESC`,
    [orgId],
  );

  const orders = queryAll(
    `SELECT po.*, s.name AS supplier_name, s.code AS supplier_code, w.name AS warehouse_name, b.name AS branch_name
     FROM purchase_orders po
     JOIN suppliers s ON s.id = po.supplier_id
     JOIN warehouses w ON w.id = po.warehouse_id
     JOIN branches b ON b.id = po.branch_id
     WHERE po.organization_id = ?
     ORDER BY po.created_at DESC`,
    [orgId],
  ).filter((o: Record<string, unknown>) => req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(o.warehouse_id)));

  const orderItems = queryAll(
    `SELECT poi.*, p.name AS product_name, p.sku, p.issue_uom
     FROM purchase_order_items poi
     JOIN products p ON p.id = poi.product_id
     JOIN purchase_orders po ON po.id = poi.purchase_order_id
     WHERE po.organization_id = ?`,
    [orgId],
  );

  const receipts = queryAll(
    `SELECT gr.*, po.po_number, w.name AS warehouse_name, u.full_name AS receiver_name
     FROM goods_receipts gr
     JOIN purchase_orders po ON po.id = gr.purchase_order_id
     JOIN warehouses w ON w.id = gr.warehouse_id
     LEFT JOIN users u ON u.id = gr.received_by
     WHERE gr.organization_id = ?
     ORDER BY gr.received_at DESC`,
    [orgId],
  );

  const invoices = queryAll(
    `SELECT pi.*, po.po_number, s.name AS supplier_name
     FROM purchase_invoices pi
     JOIN purchase_orders po ON po.id = pi.purchase_order_id
     JOIN suppliers s ON s.id = pi.supplier_id
     WHERE pi.organization_id = ?
     ORDER BY pi.created_at DESC`,
    [orgId],
  );

  res.json({ requisitions, quotations, orders, orderItems, receipts, invoices });
});

// 1. Purchase Requisition
const prSchema = z.object({
  warehouseId: z.string().min(3),
  departmentName: z.string().min(2),
  priority: z.enum(['NORMAL', 'URGENT', 'CRITICAL']).default('NORMAL'),
  notes: z.string().optional(),
  items: z.array(z.object({ productId: z.string().min(3), qty: z.number().positive(), estimatedUnitCost: z.number().min(0) })).min(1),
});

router.post('/requisitions', requirePermission('procurement:write', 'departments:write'), (req, res, next) => {
  try {
    const body = prSchema.parse(req.body);
    const { branchId } = assertWarehouseAccess(req.auth!, body.warehouseId);
    const orgId = req.auth!.organizationId;

    const result = withTransaction(() => {
      const prId = newId('pr');
      const prNumber = nextDocNumber(orgId, branchId, 'PR');
      const estTotal = body.items.reduce((s, i) => s + i.qty * i.estimatedUnitCost, 0);

      execute(
        `INSERT INTO purchase_requisitions (id, organization_id, branch_id, warehouse_id, pr_number, department_name, priority, status, estimated_total, notes, requested_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING_DEPT', ?, ?, ?, ?)`,
        [prId, orgId, branchId, body.warehouseId, prNumber, body.departmentName, body.priority, Number(estTotal.toFixed(2)), body.notes ?? null, req.auth!.userId, nowIso()],
      );

      for (const item of body.items) {
        execute(
          `INSERT INTO purchase_requisition_items (id, requisition_id, product_id, qty_requested, estimated_unit_cost) VALUES (?, ?, ?, ?, ?)`,
          [newId('pri'), prId, item.productId, item.qty, item.estimatedUnitCost],
        );
      }

      return { id: prId, prNumber };
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/requisitions/:id/advance', requirePermission('procurement:approve', 'procurement:write'), (req, res, next) => {
  try {
    const pr = queryOne<{ id: string; status: string; warehouse_id: string }>(
      `SELECT id, status, warehouse_id FROM purchase_requisitions WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), req.auth!.organizationId],
    );
    if (!pr) throw new AppError(404, 'Requisition not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, pr.warehouse_id);

    const nextStatus =
      pr.status === 'PENDING_DEPT'
        ? 'PENDING_FINANCE'
        : pr.status === 'PENDING_FINANCE'
          ? 'APPROVED'
          : 'CONVERTED_TO_PO';

    execute(`UPDATE purchase_requisitions SET status = ? WHERE id = ?`, [nextStatus, pr.id]);
    res.json({ id: pr.id, status: nextStatus });
  } catch (err) {
    next(err);
  }
});

// 2. Supplier Quotation Comparison
const quoteSchema = z.object({
  requisitionId: z.string().optional(),
  supplierId: z.string().min(3),
  totalAmount: z.number().positive(),
  leadTimeDays: z.number().int().positive().default(5),
});

router.post('/quotations', requirePermission('procurement:write'), (req, res, next) => {
  try {
    const body = quoteSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const id = newId('sq');
    const quoteNumber = nextDocNumber(orgId, null, 'RFQ');
    execute(
      `INSERT INTO supplier_quotations (id, organization_id, requisition_id, supplier_id, quote_number, total_amount, lead_time_days, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'SUBMITTED', ?)`,
      [id, orgId, body.requisitionId ?? null, body.supplierId, quoteNumber, body.totalAmount, body.leadTimeDays, nowIso()],
    );
    res.status(201).json({ id, quoteNumber });
  } catch (err) {
    next(err);
  }
});

// 3. Purchase Order Creation & Approval
const poSchema = z.object({
  warehouseId: z.string().min(3),
  supplierId: z.string().min(3),
  expectedDate: z.string().optional(),
  notes: z.string().optional(),
  items: z.array(z.object({ productId: z.string().min(3), qty: z.number().positive(), unitPrice: z.number().min(0) })).min(1),
});

router.post('/orders', requirePermission('procurement:write'), (req, res, next) => {
  try {
    const body = poSchema.parse(req.body);
    const { branchId } = assertWarehouseAccess(req.auth!, body.warehouseId);
    const orgId = req.auth!.organizationId;

    const sup = queryOne(`SELECT id FROM suppliers WHERE id = ? AND organization_id = ?`, [body.supplierId, orgId]);
    if (!sup) throw new AppError(404, 'Supplier not found', 'NOT_FOUND');

    const result = withTransaction(() => {
      const poId = newId('po');
      const poNumber = nextDocNumber(orgId, branchId, 'PO');
      const total = body.items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
      const initialStatus = total >= 2000 ? 'PENDING_APPROVAL' : 'ISSUED';

      execute(
        `INSERT INTO purchase_orders (id, organization_id, branch_id, warehouse_id, supplier_id, po_number, status, total_amount, expected_date, notes, created_by, approved_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          poId,
          orgId,
          branchId,
          body.warehouseId,
          body.supplierId,
          poNumber,
          initialStatus,
          Number(total.toFixed(2)),
          body.expectedDate ?? null,
          body.notes ?? null,
          req.auth!.userId,
          initialStatus === 'ISSUED' ? req.auth!.userId : null,
          nowIso(),
        ],
      );

      for (const item of body.items) {
        execute(
          `INSERT INTO purchase_order_items (id, purchase_order_id, product_id, qty_ordered, qty_received, unit_price)
           VALUES (?, ?, ?, ?, 0, ?)`,
          [newId('poi'), poId, item.productId, item.qty, item.unitPrice],
        );
      }

      if (initialStatus === 'PENDING_APPROVAL') {
        const wf = queryOne<{ id: string }>(
          `SELECT id FROM approval_workflows WHERE organization_id = ? AND transaction_type = 'PURCHASE_ORDER' AND is_active = 1`,
          [orgId],
        );
        if (wf) {
          execute(
            `INSERT INTO approval_requests (id, organization_id, branch_id, workflow_id, transaction_type, reference_id, reference_number, amount, current_stage, status, requested_by, created_at)
             VALUES (?, ?, ?, ?, 'PURCHASE_ORDER', ?, ?, ?, 1, 'PENDING', ?, ?)`,
            [newId('areq'), orgId, branchId, wf.id, poId, poNumber, Number(total.toFixed(2)), req.auth!.userId, nowIso()],
          );
        }
      }

      recordAudit({
        organizationId: orgId,
        branchId,
        userId: req.auth!.userId,
        action: 'PO_CREATED',
        entityType: 'PURCHASE_ORDER',
        entityId: poId,
        details: { poNumber, total, status: initialStatus },
      });

      return { id: poId, poNumber, status: initialStatus };
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/orders/:id/approve', requirePermission('procurement:approve', 'approvals:act'), (req, res, next) => {
  try {
    const po = queryOne<{ id: string; branch_id: string; warehouse_id: string; status: string }>(
      `SELECT id, branch_id, warehouse_id, status FROM purchase_orders WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), req.auth!.organizationId],
    );
    if (!po) throw new AppError(404, 'Purchase order not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, po.warehouse_id);

    execute(`UPDATE purchase_orders SET status = 'ISSUED', approved_by = ? WHERE id = ?`, [req.auth!.userId, po.id]);
    execute(`UPDATE approval_requests SET status = 'APPROVED' WHERE reference_id = ? AND transaction_type = 'PURCHASE_ORDER'`, [po.id]);
    res.json({ id: po.id, status: 'ISSUED' });
  } catch (err) {
    next(err);
  }
});

// 4. Goods Receiving (supports partial quantities + batch/expiry + 3-way invoice + GL journal)
const receiveSchema = z.object({
  qcStatus: z.enum(['PASSED', 'CONDITIONAL', 'REJECTED']).default('PASSED'),
  notes: z.string().optional(),
  createInvoice: z.boolean().default(true),
  items: z
    .array(
      z.object({
        poItemId: z.string().min(3),
        qtyReceived: z.number().positive(),
        batchNumber: z.string().min(1),
        expiryDate: z.string().optional().nullable(),
      }),
    )
    .min(1),
});

router.post('/orders/:id/receive', requirePermission('procurement:receive', 'inventory:write'), (req, res, next) => {
  try {
    const body = receiveSchema.parse(req.body);
    const orgId = req.auth!.organizationId;

    const po = queryOne<{
      id: string;
      branch_id: string;
      warehouse_id: string;
      supplier_id: string;
      po_number: string;
      status: string;
    }>(`SELECT * FROM purchase_orders WHERE id = ? AND organization_id = ?`, [String(req.params.id), orgId]);

    if (!po) throw new AppError(404, 'Purchase order not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, po.warehouse_id);
    if (!['ISSUED', 'PARTIALLY_RECEIVED'].includes(po.status)) {
      throw new AppError(400, `Cannot receive PO in status ${po.status}`, 'INVALID_PO_STATUS');
    }

    const result = withTransaction(() => {
      const grnId = newId('grn');
      const grnNumber = nextDocNumber(orgId, po.branch_id, 'GRN');
      const now = nowIso();

      execute(
        `INSERT INTO goods_receipts (id, organization_id, branch_id, warehouse_id, purchase_order_id, grn_number, qc_status, notes, received_by, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [grnId, orgId, po.branch_id, po.warehouse_id, po.id, grnNumber, body.qcStatus, body.notes ?? null, req.auth!.userId, now],
      );

      const receiveLines: Array<{ productId: string; batchNumber: string; expiryDate?: string | null; qty: number; unitCost: number }> = [];

      for (const item of body.items) {
        const poItem = queryOne<{
          id: string;
          product_id: string;
          qty_ordered: number;
          qty_received: number;
          unit_price: number;
        }>(`SELECT * FROM purchase_order_items WHERE id = ? AND purchase_order_id = ?`, [item.poItemId, po.id]);

        if (!poItem) throw new AppError(404, 'PO line item not found', 'NOT_FOUND');
        const remaining = poItem.qty_ordered - poItem.qty_received;
        if (item.qtyReceived > remaining + 0.0001) {
          throw new AppError(400, `Cannot receive ${item.qtyReceived}; only ${remaining} remaining on PO line`, 'OVER_RECEIPT');
        }

        execute(`UPDATE purchase_order_items SET qty_received = qty_received + ? WHERE id = ?`, [item.qtyReceived, poItem.id]);
        execute(
          `INSERT INTO goods_receipt_items (id, goods_receipt_id, product_id, batch_number, expiry_date, qty_received, unit_cost)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [newId('grni'), grnId, poItem.product_id, item.batchNumber, item.expiryDate ?? null, item.qtyReceived, poItem.unit_price],
        );

        receiveLines.push({
          productId: poItem.product_id,
          batchNumber: item.batchNumber,
          expiryDate: item.expiryDate ?? null,
          qty: item.qtyReceived,
          unitCost: poItem.unit_price,
        });
      }

      const stockTx = receiveStockAtomic({
        organizationId: orgId,
        branchId: po.branch_id,
        warehouseId: po.warehouse_id,
        txType: 'GRN',
        referenceType: 'GOODS_RECEIPT',
        referenceId: grnId,
        notes: `Goods Receipt ${grnNumber} against ${po.po_number}`,
        postedBy: req.auth!.userId,
        items: receiveLines,
      });

      const allItems = queryAll<{ qty_ordered: number; qty_received: number }>(
        `SELECT qty_ordered, qty_received FROM purchase_order_items WHERE purchase_order_id = ?`,
        [po.id],
      );
      const fullyReceived = allItems.every((l) => l.qty_received >= l.qty_ordered - 0.0001);
      const newPoStatus = fullyReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
      execute(`UPDATE purchase_orders SET status = ? WHERE id = ?`, [newPoStatus, po.id]);

      if (body.createInvoice && stockTx.totalValue > 0) {
        const invNum = nextDocNumber(orgId, po.branch_id, 'PINV');
        execute(
          `INSERT INTO purchase_invoices (id, organization_id, branch_id, purchase_order_id, supplier_id, invoice_number, match_status, total_amount, paid_amount, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'MATCHED_3WAY', ?, 0, 'UNPAID', ?)`,
          [newId('pinv'), orgId, po.branch_id, po.id, po.supplier_id, invNum, stockTx.totalValue, now],
        );
      }

      if (stockTx.totalValue > 0) {
        postBalancedJournal({
          organizationId: orgId,
          branchId: po.branch_id,
          sourceModule: 'PROCUREMENT_GRN',
          sourceId: grnId,
          description: `Goods Receipt ${grnNumber} (${po.po_number})`,
          postedBy: req.auth!.userId,
          lines: [
            { accountCode: '1300', debit: stockTx.totalValue, memo: `GRN ${grnNumber} Inventory Receipt` },
            { accountCode: '2100', credit: stockTx.totalValue, memo: `AP Accrual for ${po.po_number}` },
          ],
        });
      }

      recordAudit({
        organizationId: orgId,
        branchId: po.branch_id,
        userId: req.auth!.userId,
        action: 'GRN_POSTED',
        entityType: 'GOODS_RECEIPT',
        entityId: grnId,
        details: { grnNumber, poStatus: newPoStatus, totalValue: stockTx.totalValue },
      });

      return { grnId, grnNumber, poStatus: newPoStatus, totalValue: stockTx.totalValue };
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// 5. Purchase Return
const poReturnSchema = z.object({
  purchaseOrderId: z.string().min(3),
  productId: z.string().min(3),
  qty: z.number().positive(),
  reason: z.string().min(3),
});

router.post('/returns', requirePermission('procurement:write', 'inventory:write'), (req, res, next) => {
  try {
    const body = poReturnSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const po = queryOne<{ id: string; branch_id: string; warehouse_id: string; po_number: string }>(
      `SELECT id, branch_id, warehouse_id, po_number FROM purchase_orders WHERE id = ? AND organization_id = ?`,
      [body.purchaseOrderId, orgId],
    );
    if (!po) throw new AppError(404, 'Purchase order not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, po.warehouse_id);

    const result = withTransaction(() => {
      const iss = issueStockFEFOAtomic({
        organizationId: orgId,
        branchId: po.branch_id,
        warehouseId: po.warehouse_id,
        txType: 'PURCHASE_RETURN',
        referenceType: 'PURCHASE_ORDER',
        referenceId: po.id,
        notes: `Return to supplier (${po.po_number}): ${body.reason}`,
        postedBy: req.auth!.userId,
        items: [{ productId: body.productId, qty: body.qty }],
      });

      const retNum = nextDocNumber(orgId, po.branch_id, 'PRET');
      execute(
        `INSERT INTO purchase_returns (id, organization_id, branch_id, warehouse_id, purchase_order_id, return_number, product_id, qty_returned, unit_cost, reason, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [newId('pret'), orgId, po.branch_id, po.warehouse_id, po.id, retNum, body.productId, body.qty, iss.totalCost / body.qty, body.reason, req.auth!.userId, nowIso()],
      );

      if (iss.totalCost > 0) {
        postBalancedJournal({
          organizationId: orgId,
          branchId: po.branch_id,
          sourceModule: 'PURCHASE_RETURN',
          sourceId: iss.txId,
          description: `Purchase Return ${retNum}`,
          postedBy: req.auth!.userId,
          lines: [
            { accountCode: '2100', debit: iss.totalCost, memo: `Debit note ${retNum}` },
            { accountCode: '1300', credit: iss.totalCost, memo: `Inventory returned` },
          ],
        });
      }

      return { returnNumber: retNum, totalCost: iss.totalCost };
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
