import { execute, newId, nextDocNumber, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { postBalancedJournal } from '../finance/finance.service.ts';

interface ProductMeta {
  id: string;
  name: string;
  batch_tracked: number;
  expiry_tracked: number;
  standard_cost: number;
}

export function isExpiredDate(expiryDate: string | null | undefined): boolean {
  if (!expiryDate) return false;
  const today = new Date().toISOString().slice(0, 10);
  return expiryDate.slice(0, 10) < today;
}

export function receiveStockAtomic(params: {
  organizationId: string;
  branchId: string;
  warehouseId: string;
  txType: string;
  referenceType?: string;
  referenceId?: string;
  notes?: string;
  postedBy: string;
  items: Array<{
    productId: string;
    batchNumber: string;
    expiryDate?: string | null;
    qty: number;
    unitCost: number;
    locationCode?: string;
  }>;
}): { txId: string; txNumber: string; totalValue: number } {
  return withTransaction(() => {
    const txId = newId('stx');
    const txNumber = nextDocNumber(params.organizationId, params.branchId, 'STK');
    const postedAt = nowIso();
    let totalValue = 0;

    execute(
      `INSERT INTO stock_transactions (id, organization_id, branch_id, warehouse_id, tx_number, tx_type, reference_type, reference_id, notes, posted_by, posted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        txId,
        params.organizationId,
        params.branchId,
        params.warehouseId,
        txNumber,
        params.txType,
        params.referenceType ?? null,
        params.referenceId ?? null,
        params.notes ?? null,
        params.postedBy,
        postedAt,
      ],
    );

    for (const item of params.items) {
      if (item.qty <= 0) throw new AppError(400, 'Receive quantity must be positive', 'INVALID_QTY');

      const product = queryOne<ProductMeta>(
        `SELECT id, name, batch_tracked, expiry_tracked, standard_cost FROM products WHERE id = ? AND organization_id = ?`,
        [item.productId, params.organizationId],
      );
      if (!product) throw new AppError(404, 'Product not found in organization', 'NOT_FOUND');

      if (product.expiry_tracked && item.expiryDate && isExpiredDate(item.expiryDate)) {
        throw new AppError(400, `Cannot receive expired stock for ${product.name} (${item.expiryDate})`, 'EXPIRED_STOCK');
      }

      const batchNum = item.batchNumber?.trim() || 'NON-BATCH';
      const existingBatch = queryOne<{ id: string; qty_on_hand: number; unit_cost: number }>(
        `SELECT id, qty_on_hand, unit_cost FROM product_batches WHERE warehouse_id = ? AND product_id = ? AND batch_number = ?`,
        [params.warehouseId, item.productId, batchNum],
      );

      let batchId: string;
      if (existingBatch) {
        batchId = existingBatch.id;
        execute(
          `UPDATE product_batches SET qty_on_hand = qty_on_hand + ?, unit_cost = ? WHERE id = ?`,
          [item.qty, item.unitCost, batchId],
        );
      } else {
        batchId = newId('bat');
        execute(
          `INSERT INTO product_batches (id, organization_id, branch_id, warehouse_id, product_id, location_code, batch_number, expiry_date, qty_on_hand, qty_reserved, unit_cost, received_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
          [
            batchId,
            params.organizationId,
            params.branchId,
            params.warehouseId,
            item.productId,
            item.locationCode ?? 'Z-AMB-R01-S01-B01',
            batchNum,
            item.expiryDate ?? null,
            item.qty,
            item.unitCost,
            postedAt,
          ],
        );
      }

      const bal = queryOne<{ id: string; qty_on_hand: number; avg_unit_cost: number }>(
        `SELECT id, qty_on_hand, avg_unit_cost FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
        [params.warehouseId, item.productId],
      );

      if (bal) {
        const newQty = bal.qty_on_hand + item.qty;
        const newAvg =
          newQty > 0
            ? (bal.qty_on_hand * bal.avg_unit_cost + item.qty * item.unitCost) / newQty
            : item.unitCost;
        execute(
          `UPDATE stock_balances SET qty_on_hand = ?, avg_unit_cost = ?, updated_at = ? WHERE id = ?`,
          [newQty, Number(newAvg.toFixed(4)), postedAt, bal.id],
        );
      } else {
        execute(
          `INSERT INTO stock_balances (id, organization_id, branch_id, warehouse_id, product_id, qty_on_hand, qty_reserved, qty_in_transit, avg_unit_cost, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
          [newId('sb'), params.organizationId, params.branchId, params.warehouseId, item.productId, item.qty, item.unitCost, postedAt],
        );
      }

      const lineVal = Number((item.qty * item.unitCost).toFixed(2));
      totalValue += lineVal;
      execute(
        `INSERT INTO stock_transaction_items (id, transaction_id, product_id, batch_id, batch_number, qty_delta, unit_cost, total_value)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [newId('stxi'), txId, item.productId, batchId, batchNum, item.qty, item.unitCost, lineVal],
      );
    }

    return { txId, txNumber, totalValue: Number(totalValue.toFixed(2)) };
  });
}

export function issueStockFEFOAtomic(params: {
  organizationId: string;
  branchId: string;
  warehouseId: string;
  txType: string;
  referenceType?: string;
  referenceId?: string;
  notes?: string;
  postedBy: string;
  allowExpiredDisposal?: boolean;
  items: Array<{
    productId: string;
    qty: number;
    preferredBatchId?: string;
    exactBatchRequired?: boolean;
  }>;
}): {
  txId: string;
  txNumber: string;
  totalCost: number;
  allocatedBatches: Array<{ productId: string; batchNumber: string; expiryDate: string | null; qty: number; unitCost: number }>;
} {
  return withTransaction(() => {
    const txId = newId('stx');
    const txNumber = nextDocNumber(params.organizationId, params.branchId, 'STK');
    const postedAt = nowIso();
    const today = postedAt.slice(0, 10);
    let totalCost = 0;
    const allocatedBatches: Array<{
      productId: string;
      batchNumber: string;
      expiryDate: string | null;
      qty: number;
      unitCost: number;
    }> = [];

    execute(
      `INSERT INTO stock_transactions (id, organization_id, branch_id, warehouse_id, tx_number, tx_type, reference_type, reference_id, notes, posted_by, posted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        txId,
        params.organizationId,
        params.branchId,
        params.warehouseId,
        txNumber,
        params.txType,
        params.referenceType ?? null,
        params.referenceId ?? null,
        params.notes ?? null,
        params.postedBy,
        postedAt,
      ],
    );

    for (const reqItem of params.items) {
      if (reqItem.qty <= 0) throw new AppError(400, 'Issue quantity must be positive', 'INVALID_QTY');

      const product = queryOne<ProductMeta>(
        `SELECT id, name, batch_tracked, expiry_tracked, standard_cost FROM products WHERE id = ? AND organization_id = ?`,
        [reqItem.productId, params.organizationId],
      );
      if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

      const bal = queryOne<{ id: string; qty_on_hand: number; qty_reserved: number; avg_unit_cost: number }>(
        `SELECT id, qty_on_hand, qty_reserved, avg_unit_cost FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
        [params.warehouseId, reqItem.productId],
      );

      const unreservedBal = (bal?.qty_on_hand ?? 0) - (bal?.qty_reserved ?? 0);
      if (!bal || unreservedBal < reqItem.qty) {
        throw new AppError(
          409,
          `Insufficient available stock for ${product.name}. Available: ${Math.max(0, unreservedBal)}, Requested: ${reqItem.qty}`,
          'INSUFFICIENT_STOCK',
        );
      }

      let batches = queryAll<{
        id: string;
        batch_number: string;
        expiry_date: string | null;
        qty_on_hand: number;
        qty_reserved: number;
        unit_cost: number;
      }>(
        `SELECT id, batch_number, expiry_date, qty_on_hand, qty_reserved, unit_cost
         FROM product_batches
         WHERE warehouse_id = ? AND product_id = ? AND (qty_on_hand - qty_reserved) > 0
         ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date ASC, received_at ASC`,
        [params.warehouseId, reqItem.productId],
      );

      if (reqItem.preferredBatchId && reqItem.exactBatchRequired) {
        batches = batches.filter((b) => b.id === reqItem.preferredBatchId);
      }

      if (!params.allowExpiredDisposal) {
        batches = batches.filter((b) => !b.expiry_date || b.expiry_date.slice(0, 10) >= today);
      }

      if (reqItem.preferredBatchId && !reqItem.exactBatchRequired) {
        const idx = batches.findIndex((b) => b.id === reqItem.preferredBatchId);
        if (idx > 0) {
          const [picked] = batches.splice(idx, 1);
          batches.unshift(picked);
        }
      }

      const eligibleQty = batches.reduce((acc, b) => acc + Math.max(0, b.qty_on_hand - b.qty_reserved), 0);
      if (eligibleQty < reqItem.qty) {
        throw new AppError(
          409,
          reqItem.preferredBatchId && reqItem.exactBatchRequired
            ? `Insufficient eligible quantity in selected batch for ${product.name}. Available: ${eligibleQty}, Requested: ${reqItem.qty}`
            : `Insufficient non-expired batch stock for ${product.name}. Eligible FEFO qty: ${eligibleQty}, Requested: ${reqItem.qty}`,
          'EXPIRED_OR_INSUFFICIENT_BATCH',
        );
      }

      let remaining = reqItem.qty;
      for (const batch of batches) {
        if (remaining <= 0) break;
        const availInBatch = Math.max(0, batch.qty_on_hand - batch.qty_reserved);
        if (availInBatch <= 0) continue;
        const take = Math.min(remaining, availInBatch);
        execute(
          `UPDATE product_batches SET qty_on_hand = qty_on_hand - ? WHERE id = ? AND (qty_on_hand - qty_reserved) >= ?`,
          [take, batch.id, take],
        );
        const unitCost = batch.unit_cost || bal.avg_unit_cost || product.standard_cost;
        const lineVal = Number((take * unitCost).toFixed(2));
        totalCost += lineVal;

        execute(
          `INSERT INTO stock_transaction_items (id, transaction_id, product_id, batch_id, batch_number, qty_delta, unit_cost, total_value)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [newId('stxi'), txId, reqItem.productId, batch.id, batch.batch_number, -take, unitCost, -lineVal],
        );

        allocatedBatches.push({
          productId: reqItem.productId,
          batchNumber: batch.batch_number,
          expiryDate: batch.expiry_date,
          qty: take,
          unitCost,
        });

        remaining -= take;
      }

      const updated = execute(
        `UPDATE stock_balances SET qty_on_hand = qty_on_hand - ?, updated_at = ? WHERE id = ? AND (qty_on_hand - qty_reserved) >= ?`,
        [reqItem.qty, postedAt, bal.id, reqItem.qty],
      );
      if (updated.changes === 0) {
        throw new AppError(409, `Concurrent stock deduction conflict for ${product.name}`, 'CONCURRENCY_CONFLICT');
      }
    }

    return { txId, txNumber, totalCost: Number(totalCost.toFixed(2)), allocatedBatches };
  });
}

export function reserveStockFEFOAtomic(params: {
  organizationId: string;
  branchId: string;
  warehouseId: string;
  productId: string;
  qty: number;
  patientId?: string | null;
  prescriptionId?: string | null;
  preferredBatchId?: string;
  reservedBy: string;
  reservedByName: string;
}): Array<{
  id: string;
  productId: string;
  batchId: string;
  batchNumber: string;
  expiryDate: string | null;
  qty: number;
  unitCost: number;
}> {
  if (params.qty <= 0) throw new AppError(400, 'Reservation quantity must be positive', 'INVALID_QTY');

  return withTransaction(() => {
    const product = queryOne<ProductMeta>(
      `SELECT id, name, batch_tracked, expiry_tracked, standard_cost FROM products WHERE id = ? AND organization_id = ?`,
      [params.productId, params.organizationId],
    );
    if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const bal = queryOne<{ id: string; qty_on_hand: number; qty_reserved: number; avg_unit_cost: number }>(
      `SELECT id, qty_on_hand, qty_reserved, avg_unit_cost FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [params.warehouseId, params.productId],
    );

    const availableBal = (bal?.qty_on_hand ?? 0) - (bal?.qty_reserved ?? 0);
    if (!bal || availableBal < params.qty) {
      throw new AppError(
        409,
        `Insufficient unreserved stock for ${product.name}. Available: ${Math.max(0, availableBal)}, Requested: ${params.qty}`,
        'INSUFFICIENT_STOCK',
      );
    }

    const now = nowIso();
    const today = now.slice(0, 10);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

    let batches = queryAll<{
      id: string;
      batch_number: string;
      expiry_date: string | null;
      qty_on_hand: number;
      qty_reserved: number;
      unit_cost: number;
    }>(
      `SELECT id, batch_number, expiry_date, qty_on_hand, qty_reserved, unit_cost
       FROM product_batches
       WHERE warehouse_id = ? AND product_id = ? AND (qty_on_hand - qty_reserved) > 0
       ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date ASC, received_at ASC`,
      [params.warehouseId, params.productId],
    ).filter((b) => !b.expiry_date || b.expiry_date.slice(0, 10) >= today);

    if (params.preferredBatchId) {
      const idx = batches.findIndex((b) => b.id === params.preferredBatchId);
      if (idx > 0) {
        const [picked] = batches.splice(idx, 1);
        batches.unshift(picked);
      }
    }

    const eligibleQty = batches.reduce((s, b) => s + Math.max(0, b.qty_on_hand - b.qty_reserved), 0);
    if (eligibleQty < params.qty) {
      throw new AppError(
        409,
        `Insufficient non-expired unreserved stock for ${product.name}. Eligible FEFO qty: ${eligibleQty}, Requested: ${params.qty}`,
        'EXPIRED_OR_INSUFFICIENT_BATCH',
      );
    }

    const createdReservations: Array<{
      id: string;
      productId: string;
      batchId: string;
      batchNumber: string;
      expiryDate: string | null;
      qty: number;
      unitCost: number;
    }> = [];

    let remaining = params.qty;
    for (const batch of batches) {
      if (remaining <= 0) break;
      const avail = Math.max(0, batch.qty_on_hand - batch.qty_reserved);
      if (avail <= 0) continue;
      const take = Math.min(remaining, avail);

      const updBatch = execute(
        `UPDATE product_batches SET qty_reserved = qty_reserved + ? WHERE id = ? AND (qty_on_hand - qty_reserved) >= ?`,
        [take, batch.id, take],
      );
      if (updBatch.changes === 0) {
        throw new AppError(409, `Batch reservation conflict for ${batch.batch_number}`, 'CONCURRENCY_CONFLICT');
      }

      const unitCost = batch.unit_cost || bal.avg_unit_cost || product.standard_cost;
      const resId = newId('phmres');
      execute(
        `INSERT INTO pharmacy_reservations (id, organization_id, branch_id, warehouse_id, patient_id, prescription_id, product_id, batch_id, batch_number, expiry_date, qty, unit_cost, status, reserved_by, reserved_by_name, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?)`,
        [
          resId,
          params.organizationId,
          params.branchId,
          params.warehouseId,
          params.patientId ?? null,
          params.prescriptionId ?? null,
          params.productId,
          batch.id,
          batch.batch_number,
          batch.expiry_date,
          take,
          unitCost,
          params.reservedBy,
          params.reservedByName,
          now,
          expiresAt,
        ],
      );

      createdReservations.push({
        id: resId,
        productId: params.productId,
        batchId: batch.id,
        batchNumber: batch.batch_number,
        expiryDate: batch.expiry_date,
        qty: take,
        unitCost,
      });

      remaining -= take;
    }

    const updBal = execute(
      `UPDATE stock_balances SET qty_reserved = qty_reserved + ?, updated_at = ? WHERE id = ? AND (qty_on_hand - qty_reserved) >= ?`,
      [params.qty, now, bal.id, params.qty],
    );
    if (updBal.changes === 0) {
      throw new AppError(409, `Stock balance reservation conflict for ${product.name}`, 'CONCURRENCY_CONFLICT');
    }

    return createdReservations;
  });
}

export function releaseReservationAtomic(params: { organizationId: string; reservationId: string }): { id: string; status: string } {
  return withTransaction(() => {
    const res = queryOne<{
      id: string;
      warehouse_id: string;
      product_id: string;
      batch_id: string;
      qty: number;
      status: string;
    }>(`SELECT * FROM pharmacy_reservations WHERE id = ? AND organization_id = ?`, [
      params.reservationId,
      params.organizationId,
    ]);

    if (!res) throw new AppError(404, 'Reservation not found', 'NOT_FOUND');
    if (res.status !== 'ACTIVE') {
      return { id: res.id, status: res.status };
    }

    const now = nowIso();
    execute(`UPDATE pharmacy_reservations SET status = 'RELEASED' WHERE id = ?`, [res.id]);
    execute(
      `UPDATE product_batches SET qty_reserved = MAX(0, qty_reserved - ?) WHERE id = ?`,
      [res.qty, res.batch_id],
    );
    execute(
      `UPDATE stock_balances SET qty_reserved = MAX(0, qty_reserved - ?), updated_at = ? WHERE warehouse_id = ? AND product_id = ?`,
      [res.qty, now, res.warehouse_id, res.product_id],
    );

    return { id: res.id, status: 'RELEASED' };
  });
}

export function dispensePharmacyFEFOAtomic(params: {
  organizationId: string;
  branchId: string;
  warehouseId: string;
  notes?: string;
  postedBy: string;
  items: Array<{
    productId: string;
    qty: number;
    reservationIds?: string[];
  }>;
}): {
  txId: string;
  txNumber: string;
  totalCost: number;
  allocatedBatches: Array<{ productId: string; batchNumber: string; expiryDate: string | null; qty: number; unitCost: number }>;
} {
  return withTransaction(() => {
    const txId = newId('stx');
    const txNumber = nextDocNumber(params.organizationId, params.branchId, 'STK');
    const postedAt = nowIso();
    const today = postedAt.slice(0, 10);
    let totalCost = 0;
    const allocatedBatches: Array<{
      productId: string;
      batchNumber: string;
      expiryDate: string | null;
      qty: number;
      unitCost: number;
    }> = [];

    execute(
      `INSERT INTO stock_transactions (id, organization_id, branch_id, warehouse_id, tx_number, tx_type, reference_type, notes, posted_by, posted_at)
       VALUES (?, ?, ?, ?, ?, 'PHARMACY_SALE', 'PHARMACY_POS', ?, ?, ?)`,
      [txId, params.organizationId, params.branchId, params.warehouseId, txNumber, params.notes ?? null, params.postedBy, postedAt],
    );

    for (const reqItem of params.items) {
      if (reqItem.qty <= 0) throw new AppError(400, 'Dispense quantity must be positive', 'INVALID_QTY');

      const product = queryOne<ProductMeta>(
        `SELECT id, name, batch_tracked, expiry_tracked, standard_cost FROM products WHERE id = ? AND organization_id = ?`,
        [reqItem.productId, params.organizationId],
      );
      if (!product) throw new AppError(404, 'Product not found', 'NOT_FOUND');

      const bal = queryOne<{ id: string; qty_on_hand: number; qty_reserved: number; avg_unit_cost: number }>(
        `SELECT id, qty_on_hand, qty_reserved, avg_unit_cost FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
        [params.warehouseId, reqItem.productId],
      );
      if (!bal) throw new AppError(409, `No stock balance found for ${product.name}`, 'INSUFFICIENT_STOCK');

      let remaining = reqItem.qty;

      // 1. Consume explicit ACTIVE FEFO reservations first
      if (reqItem.reservationIds && reqItem.reservationIds.length > 0) {
        for (const resId of reqItem.reservationIds) {
          if (remaining <= 0) break;
          const resRow = queryOne<{
            id: string;
            batch_id: string;
            batch_number: string;
            expiry_date: string | null;
            qty: number;
            unit_cost: number;
            status: string;
          }>(
            `SELECT id, batch_id, batch_number, expiry_date, qty, unit_cost, status
             FROM pharmacy_reservations
             WHERE id = ? AND organization_id = ? AND warehouse_id = ? AND product_id = ? AND status = 'ACTIVE'`,
            [resId, params.organizationId, params.warehouseId, reqItem.productId],
          );
          if (!resRow) continue;
          if (resRow.expiry_date && resRow.expiry_date.slice(0, 10) < today) {
            throw new AppError(409, `Reserved batch ${resRow.batch_number} has expired`, 'EXPIRED_STOCK');
          }

          const take = Math.min(remaining, resRow.qty);
          const updBatch = execute(
            `UPDATE product_batches SET qty_on_hand = qty_on_hand - ?, qty_reserved = MAX(0, qty_reserved - ?)
             WHERE id = ? AND qty_on_hand >= ?`,
            [take, take, resRow.batch_id, take],
          );
          if (updBatch.changes === 0) {
            throw new AppError(409, `Insufficient batch stock for reserved ${resRow.batch_number}`, 'INSUFFICIENT_STOCK');
          }

          execute(
            `UPDATE stock_balances SET qty_on_hand = qty_on_hand - ?, qty_reserved = MAX(0, qty_reserved - ?), updated_at = ?
             WHERE id = ? AND qty_on_hand >= ?`,
            [take, take, postedAt, bal.id, take],
          );

          if (take >= resRow.qty) {
            execute(`UPDATE pharmacy_reservations SET status = 'CONSUMED' WHERE id = ?`, [resRow.id]);
          } else {
            // Partial consumption of reservation: release remainder back to available pool
            const leftOver = resRow.qty - take;
            execute(`UPDATE pharmacy_reservations SET status = 'CONSUMED', qty = ? WHERE id = ?`, [take, resRow.id]);
            execute(`UPDATE product_batches SET qty_reserved = MAX(0, qty_reserved - ?) WHERE id = ?`, [leftOver, resRow.batch_id]);
            execute(`UPDATE stock_balances SET qty_reserved = MAX(0, qty_reserved - ?) WHERE id = ?`, [leftOver, bal.id]);
          }

          const unitCost = resRow.unit_cost || bal.avg_unit_cost || product.standard_cost;
          const lineVal = Number((take * unitCost).toFixed(2));
          totalCost += lineVal;

          execute(
            `INSERT INTO stock_transaction_items (id, transaction_id, product_id, batch_id, batch_number, qty_delta, unit_cost, total_value)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [newId('stxi'), txId, reqItem.productId, resRow.batch_id, resRow.batch_number, -take, unitCost, -lineVal],
          );

          allocatedBatches.push({
            productId: reqItem.productId,
            batchNumber: resRow.batch_number,
            expiryDate: resRow.expiry_date,
            qty: take,
            unitCost,
          });

          remaining -= take;
        }
      }

      // 2. Any remaining quantity not covered by reservations is issued via unreserved FEFO
      if (remaining > 0) {
        const freshBal = queryOne<{ id: string; qty_on_hand: number; qty_reserved: number; avg_unit_cost: number }>(
          `SELECT id, qty_on_hand, qty_reserved, avg_unit_cost FROM stock_balances WHERE id = ?`,
          [bal.id],
        )!;
        const availUnreserved = freshBal.qty_on_hand - freshBal.qty_reserved;
        if (availUnreserved < remaining) {
          throw new AppError(
            409,
            `Insufficient unreserved stock for ${product.name}. Available: ${Math.max(0, availUnreserved)}, Remaining requested: ${remaining}`,
            'INSUFFICIENT_STOCK',
          );
        }

        const batches = queryAll<{
          id: string;
          batch_number: string;
          expiry_date: string | null;
          qty_on_hand: number;
          qty_reserved: number;
          unit_cost: number;
        }>(
          `SELECT id, batch_number, expiry_date, qty_on_hand, qty_reserved, unit_cost
           FROM product_batches
           WHERE warehouse_id = ? AND product_id = ? AND (qty_on_hand - qty_reserved) > 0
           ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date ASC, received_at ASC`,
          [params.warehouseId, reqItem.productId],
        ).filter((b) => !b.expiry_date || b.expiry_date.slice(0, 10) >= today);

        const eligibleQty = batches.reduce((s, b) => s + Math.max(0, b.qty_on_hand - b.qty_reserved), 0);
        if (eligibleQty < remaining) {
          throw new AppError(
            409,
            `Insufficient non-expired batch stock for ${product.name}. Eligible FEFO qty: ${eligibleQty}, Requested: ${remaining}`,
            'EXPIRED_OR_INSUFFICIENT_BATCH',
          );
        }

        let remDirect = remaining;
        for (const batch of batches) {
          if (remDirect <= 0) break;
          const avail = Math.max(0, batch.qty_on_hand - batch.qty_reserved);
          if (avail <= 0) continue;
          const take = Math.min(remDirect, avail);

          execute(
            `UPDATE product_batches SET qty_on_hand = qty_on_hand - ? WHERE id = ? AND (qty_on_hand - qty_reserved) >= ?`,
            [take, batch.id, take],
          );

          const unitCost = batch.unit_cost || freshBal.avg_unit_cost || product.standard_cost;
          const lineVal = Number((take * unitCost).toFixed(2));
          totalCost += lineVal;

          execute(
            `INSERT INTO stock_transaction_items (id, transaction_id, product_id, batch_id, batch_number, qty_delta, unit_cost, total_value)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [newId('stxi'), txId, reqItem.productId, batch.id, batch.batch_number, -take, unitCost, -lineVal],
          );

          allocatedBatches.push({
            productId: reqItem.productId,
            batchNumber: batch.batch_number,
            expiryDate: batch.expiry_date,
            qty: take,
            unitCost,
          });

          remDirect -= take;
        }

        const updated = execute(
          `UPDATE stock_balances SET qty_on_hand = qty_on_hand - ?, updated_at = ? WHERE id = ? AND (qty_on_hand - qty_reserved) >= ?`,
          [remaining, postedAt, bal.id, remaining],
        );
        if (updated.changes === 0) {
          throw new AppError(409, `Concurrent stock deduction conflict for ${product.name}`, 'CONCURRENCY_CONFLICT');
        }
      }
    }

    return { txId, txNumber, totalCost: Number(totalCost.toFixed(2)), allocatedBatches };
  });
}

export function reverseStockTransactionAtomic(params: {
  organizationId: string;
  txId: string;
  reason: string;
  postedBy: string;
}): { reversalTxId: string; reversalTxNumber: string } {
  return withTransaction(() => {
    const orig = queryOne<{
      id: string;
      organization_id: string;
      branch_id: string;
      warehouse_id: string;
      tx_number: string;
      tx_type: string;
      reversed_tx_id: string | null;
    }>(`SELECT * FROM stock_transactions WHERE id = ? AND organization_id = ?`, [
      params.txId,
      params.organizationId,
    ]);

    if (!orig) throw new AppError(404, 'Stock transaction not found', 'NOT_FOUND');
    if (orig.tx_type === 'REVERSAL') {
      throw new AppError(400, 'Cannot reverse a reversal transaction', 'INVALID_REVERSAL');
    }

    const alreadyReversed = queryOne<{ id: string }>(
      `SELECT id FROM stock_transactions WHERE reversed_tx_id = ?`,
      [orig.id],
    );
    if (alreadyReversed) {
      throw new AppError(409, 'Transaction has already been reversed', 'ALREADY_REVERSED');
    }

    const items = queryAll<{
      product_id: string;
      batch_id: string | null;
      batch_number: string | null;
      qty_delta: number;
      unit_cost: number;
      total_value: number;
    }>(`SELECT * FROM stock_transaction_items WHERE transaction_id = ?`, [orig.id]);

    const revId = newId('stx');
    const revNum = nextDocNumber(params.organizationId, orig.branch_id, 'REV');
    const postedAt = nowIso();

    execute(
      `INSERT INTO stock_transactions (id, organization_id, branch_id, warehouse_id, tx_number, tx_type, reference_type, reference_id, reversed_tx_id, notes, posted_by, posted_at)
       VALUES (?, ?, ?, ?, ?, 'REVERSAL', 'STOCK_TRANSACTION', ?, ?, ?, ?, ?)`,
      [revId, params.organizationId, orig.branch_id, orig.warehouse_id, revNum, orig.id, orig.id, `Reversal of ${orig.tx_number}: ${params.reason}`, params.postedBy, postedAt],
    );

    let netVal = 0;
    for (const item of items) {
      const revQty = -item.qty_delta;
      const revVal = -item.total_value;
      netVal += revVal;

      if (revQty < 0) {
        const bal = queryOne<{ qty_on_hand: number }>(
          `SELECT qty_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
          [orig.warehouse_id, item.product_id],
        );
        if (!bal || bal.qty_on_hand < Math.abs(revQty)) {
          throw new AppError(409, 'Cannot reverse receipt because stock has already been issued', 'REVERSAL_BLOCKED');
        }
      }

      if (item.batch_id) {
        execute(
          `UPDATE product_batches SET qty_on_hand = qty_on_hand + ? WHERE id = ?`,
          [revQty, item.batch_id],
        );
      }

      execute(
        `UPDATE stock_balances SET qty_on_hand = qty_on_hand + ?, updated_at = ? WHERE warehouse_id = ? AND product_id = ?`,
        [revQty, postedAt, orig.warehouse_id, item.product_id],
      );

      execute(
        `INSERT INTO stock_transaction_items (id, transaction_id, product_id, batch_id, batch_number, qty_delta, unit_cost, total_value)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [newId('stxi'), revId, item.product_id, item.batch_id, item.batch_number, revQty, item.unit_cost, revVal],
      );
    }

    if (Math.abs(netVal) >= 0.01) {
      postBalancedJournal({
        organizationId: params.organizationId,
        branchId: orig.branch_id,
        sourceModule: 'INVENTORY_REVERSAL',
        sourceId: revId,
        description: `Inventory Reversal ${revNum} (orig ${orig.tx_number})`,
        postedBy: params.postedBy,
        lines:
          netVal > 0
            ? [
                { accountCode: '1300', debit: netVal, memo: 'Inventory restored via reversal' },
                { accountCode: '5400', credit: netVal, memo: 'Reversal offset' },
              ]
            : [
                { accountCode: '5400', debit: Math.abs(netVal), memo: 'Reversal deduction' },
                { accountCode: '1300', credit: Math.abs(netVal), memo: 'Inventory reduced via reversal' },
              ],
      });
    }

    return { reversalTxId: revId, reversalTxNumber: revNum };
  });
}
