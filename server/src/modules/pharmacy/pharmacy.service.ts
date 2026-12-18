import { execute, newId, nextDocNumber, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { postBalancedJournal } from '../finance/finance.service.ts';
import { dispensePharmacyFEFOAtomic, receiveStockAtomic } from '../inventory/inventory.service.ts';

export type PaymentMethodType = 'CASH' | 'CARD' | 'MOBILE' | 'INSURANCE' | 'CREDIT';

export function validatePrescriptionAtomic(params: {
  organizationId: string;
  prescriptionId: string;
  validatedByUserId: string;
  validatedByName: string;
  prescriberLicense?: string;
  notes?: string;
  itemUpdates?: Array<{ itemId: string; eyeDesignation?: string; dosageInstructions?: string; qtyPrescribed?: number; validated?: boolean }>;
}): { id: string; status: string; validatedBy: string; validatedAt: string } {
  return withTransaction(() => {
    const rx = queryOne<{ id: string; status: string; rx_number: string }>(
      `SELECT id, status, rx_number FROM pharmacy_prescriptions WHERE id = ? AND organization_id = ?`,
      [params.prescriptionId, params.organizationId],
    );
    if (!rx) throw new AppError(404, 'Prescription not found', 'NOT_FOUND');
    if (rx.status === 'CANCELLED') throw new AppError(400, 'Cannot validate a cancelled prescription', 'INVALID_STATE');
    if (rx.status === 'DISPENSED') throw new AppError(400, 'Prescription has already been fully dispensed', 'INVALID_STATE');

    const now = nowIso();
    execute(
      `UPDATE pharmacy_prescriptions
       SET prescriber_verified = 1,
           prescriber_license = COALESCE(?, prescriber_license),
           status = CASE WHEN status = 'PENDING' THEN 'VALIDATED' ELSE status END,
           validated_by = ?,
           validated_at = ?,
           notes = COALESCE(?, notes)
       WHERE id = ?`,
      [params.prescriberLicense ?? null, params.validatedByName, now, params.notes ?? null, rx.id],
    );

    if (params.itemUpdates && params.itemUpdates.length > 0) {
      for (const upd of params.itemUpdates) {
        execute(
          `UPDATE pharmacy_prescription_items
           SET eye_designation = COALESCE(?, eye_designation),
               dosage_instructions = COALESCE(?, dosage_instructions),
               qty_prescribed = COALESCE(?, qty_prescribed),
               validated = ?
           WHERE id = ? AND prescription_id = ?`,
          [
            upd.eyeDesignation ?? null,
            upd.dosageInstructions ?? null,
            upd.qtyPrescribed ?? null,
            upd.validated === false ? 0 : 1,
            upd.itemId,
            rx.id,
          ],
        );
      }
    } else {
      execute(`UPDATE pharmacy_prescription_items SET validated = 1 WHERE prescription_id = ?`, [rx.id]);
    }

    recordAudit({
      organizationId: params.organizationId,
      userId: params.validatedByUserId,
      action: 'PHARMACY_RX_VALIDATED',
      entityType: 'PHARMACY_PRESCRIPTION',
      entityId: rx.id,
      details: { rxNumber: rx.rx_number, validatedBy: params.validatedByName },
    });

    const updated = queryOne<{ status: string }>(`SELECT status FROM pharmacy_prescriptions WHERE id = ?`, [rx.id])!;
    return { id: rx.id, status: updated.status, validatedBy: params.validatedByName, validatedAt: now };
  });
}

export function createPharmacySaleAtomic(params: {
  organizationId: string;
  branchId: string;
  warehouseId: string;
  userId: string;
  pharmacistName: string;
  patientId?: string;
  isWalkIn?: boolean;
  patientName: string;
  patientMrn?: string;
  prescriptionId?: string;
  visitType: 'OUTPATIENT' | 'INPATIENT';
  prescriberName?: string;
  paymentMethod: PaymentMethodType;
  paymentReference?: string;
  creditAuthorizedBy?: string;
  amountTendered?: number;
  discountPercent?: number;
  taxRate?: number;
  counselingNotes?: string;
  items: Array<{
    productId: string;
    qty: number;
    prescriptionItemId?: string;
    eyeDesignation?: string;
    dosageInstructions?: string;
    reservationIds?: string[];
  }>;
}): {
  id: string;
  saleNumber: string;
  subtotalAmount: number;
  discountPercent: number;
  discountAmount: number;
  taxRate: number;
  taxAmount: number;
  totalAmount: number;
  changeDue: number;
  dispensedByName: string;
  allocatedBatches: Array<{ productId: string; batchNumber: string; expiryDate: string | null; qty: number; unitCost: number }>;
} {
  return withTransaction(() => {
    const now = nowIso();

    if (params.paymentMethod === 'CREDIT' && !params.creditAuthorizedBy?.trim()) {
      throw new AppError(400, 'Authorized credit sign-off name/code is required for CREDIT transactions', 'CREDIT_AUTH_REQUIRED');
    }

    let linkedPatient:
      | { id: string; full_name: string; mrn: string; credit_authorized: number; credit_limit: number; credit_balance: number }
      | undefined;

    if (params.patientId) {
      linkedPatient = queryOne<{
        id: string;
        full_name: string;
        mrn: string;
        credit_authorized: number;
        credit_limit: number;
        credit_balance: number;
      }>(
        `SELECT id, full_name, mrn, credit_authorized, credit_limit, credit_balance
         FROM patients WHERE id = ? AND organization_id = ?`,
        [params.patientId, params.organizationId],
      );
      if (!linkedPatient) throw new AppError(404, 'Patient record not found', 'NOT_FOUND');
    }

    let linkedRx:
      | { id: string; rx_number: string; prescriber_name: string; status: string; prescriber_verified: number }
      | undefined;

    if (params.prescriptionId) {
      linkedRx = queryOne<{ id: string; rx_number: string; prescriber_name: string; status: string; prescriber_verified: number }>(
        `SELECT id, rx_number, prescriber_name, status, prescriber_verified
         FROM pharmacy_prescriptions WHERE id = ? AND organization_id = ?`,
        [params.prescriptionId, params.organizationId],
      );
      if (!linkedRx) throw new AppError(404, 'Prescription not found', 'NOT_FOUND');
      if (linkedRx.status === 'CANCELLED') {
        throw new AppError(400, 'Cannot dispense a cancelled prescription', 'INVALID_RX');
      }
      if (linkedRx.status === 'PENDING' && !linkedRx.prescriber_verified) {
        throw new AppError(400, `Prescription ${linkedRx.rx_number} must be validated before dispensing`, 'RX_VALIDATION_REQUIRED');
      }
    }

    // Compute authoritative totals from product catalog prices
    let totalRevenue = 0;
    const preparedLines: Array<{
      productId: string;
      qty: number;
      unitPrice: number;
      lineTotal: number;
      prescriptionItemId?: string;
      eyeDesignation?: string;
      dosageInstructions?: string;
    }> = [];

    for (const reqItem of params.items) {
      const prod = queryOne<{ id: string; name: string; selling_price: number }>(
        `SELECT id, name, selling_price FROM products WHERE id = ? AND organization_id = ?`,
        [reqItem.productId, params.organizationId],
      );
      if (!prod) throw new AppError(404, 'Product not found in organization', 'NOT_FOUND');

      if (reqItem.prescriptionItemId && linkedRx) {
        const rxLine = queryOne<{ id: string; qty_prescribed: number; qty_dispensed: number; product_id: string }>(
          `SELECT id, qty_prescribed, qty_dispensed, product_id
           FROM pharmacy_prescription_items WHERE id = ? AND prescription_id = ?`,
          [reqItem.prescriptionItemId, linkedRx.id],
        );
        if (!rxLine) throw new AppError(400, 'Prescription item does not belong to selected prescription', 'INVALID_RX_ITEM');
        if (rxLine.product_id !== reqItem.productId) {
          throw new AppError(400, `Dispensed medicine does not match prescribed product for ${prod.name}`, 'RX_PRODUCT_MISMATCH');
        }
        const remainingRx = rxLine.qty_prescribed - rxLine.qty_dispensed;
        if (reqItem.qty > remainingRx + 0.0001) {
          throw new AppError(
            400,
            `Dispense qty (${reqItem.qty}) exceeds remaining prescribed qty (${remainingRx}) for ${prod.name}`,
            'RX_QTY_EXCEEDED',
          );
        }
      }

      const unitPrice = prod.selling_price;
      const lineTotal = Number((reqItem.qty * unitPrice).toFixed(2));
      totalRevenue += lineTotal;
      preparedLines.push({
        productId: reqItem.productId,
        qty: reqItem.qty,
        unitPrice,
        lineTotal,
        prescriptionItemId: reqItem.prescriptionItemId,
        eyeDesignation: reqItem.eyeDesignation,
        dosageInstructions: reqItem.dosageInstructions,
      });
    }

    const subtotalAmount = Number(totalRevenue.toFixed(2));
    const discountPercent = Math.min(100, Math.max(0, Number(params.discountPercent || 0)));
    const discountAmount = Number((subtotalAmount * (discountPercent / 100)).toFixed(2));
    const netSubtotal = Math.max(0, Number((subtotalAmount - discountAmount).toFixed(2)));
    const taxRate = Math.min(50, Math.max(0, Number(params.taxRate || 0)));
    const taxAmount = Number((netSubtotal * (taxRate / 100)).toFixed(2));
    totalRevenue = Number((netSubtotal + taxAmount).toFixed(2));

    if (params.paymentMethod === 'CREDIT' && linkedPatient) {
      if (!linkedPatient.credit_authorized) {
        throw new AppError(403, `Patient ${linkedPatient.full_name} is not authorized for credit billing`, 'PATIENT_CREDIT_DENIED');
      }
      if (linkedPatient.credit_limit > 0 && linkedPatient.credit_balance + totalRevenue > linkedPatient.credit_limit + 0.01) {
        throw new AppError(
          409,
          `Credit limit exceeded for ${linkedPatient.full_name}. Remaining limit: $${(linkedPatient.credit_limit - linkedPatient.credit_balance).toFixed(2)}`,
          'CREDIT_LIMIT_EXCEEDED',
        );
      }
    }

    const amountTendered = params.amountTendered && params.amountTendered > 0 ? Number(params.amountTendered.toFixed(2)) : totalRevenue;
    if (params.paymentMethod === 'CASH' && amountTendered + 0.001 < totalRevenue) {
      throw new AppError(400, `Cash tendered ($${amountTendered.toFixed(2)}) is less than total due ($${totalRevenue.toFixed(2)})`, 'INSUFFICIENT_TENDER');
    }
    const changeDue = params.paymentMethod === 'CASH' ? Number(Math.max(0, amountTendered - totalRevenue).toFixed(2)) : 0;

    // Deduct batches (using reserved FEFO batches when present, else unreserved FEFO)
    const iss = dispensePharmacyFEFOAtomic({
      organizationId: params.organizationId,
      branchId: params.branchId,
      warehouseId: params.warehouseId,
      notes: `Dispensed to ${linkedPatient?.full_name ?? params.patientName} (${params.visitType}) by ${params.pharmacistName}`,
      postedBy: params.userId,
      items: params.items.map((i) => ({
        productId: i.productId,
        qty: i.qty,
        reservationIds: i.reservationIds,
      })),
    });

    const saleId = newId('phms');
    const saleNumber = nextDocNumber(params.organizationId, params.branchId, 'PHM');
    const finalPatientName = linkedPatient?.full_name ?? params.patientName;
    const finalPatientMrn = linkedPatient?.mrn ?? params.patientMrn ?? null;
    const finalPrescriber = linkedRx?.prescriber_name ?? params.prescriberName ?? null;

    execute(
      `INSERT INTO pharmacy_sales (
        id, organization_id, branch_id, warehouse_id, sale_number, patient_id, prescription_id,
        patient_name, patient_mrn, visit_type, prescriber_name, payment_method, payment_reference,
        credit_authorized_by, amount_tendered, change_due, subtotal_amount, discount_percent, discount_amount,
        tax_rate, tax_amount, total_amount, cost_amount, status, dispensed_by, dispensed_by_name, counseling_notes, is_walk_in, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ?, ?)`,
      [
        saleId,
        params.organizationId,
        params.branchId,
        params.warehouseId,
        saleNumber,
        linkedPatient?.id ?? null,
        linkedRx?.id ?? null,
        finalPatientName,
        finalPatientMrn,
        params.visitType,
        finalPrescriber,
        params.paymentMethod,
        params.paymentReference ?? null,
        params.creditAuthorizedBy ?? null,
        amountTendered,
        changeDue,
        subtotalAmount,
        discountPercent,
        discountAmount,
        taxRate,
        taxAmount,
        totalRevenue,
        iss.totalCost,
        params.userId,
        params.pharmacistName,
        params.counselingNotes ?? null,
        params.isWalkIn ? 1 : 0,
        now,
      ],
    );

    for (const line of preparedLines) {
      const allocs = iss.allocatedBatches.filter((b) => b.productId === line.productId);
      const batchSummary = allocs.map((a) => `${a.batchNumber}(${a.qty})`).join(', ');
      const earliestExpiry =
        allocs
          .map((a) => a.expiryDate)
          .filter((d): d is string => Boolean(d))
          .sort()[0] ?? null;
      const avgUnitCost = allocs.reduce((s, a) => s + a.qty * a.unitCost, 0) / line.qty;

      execute(
        `INSERT INTO pharmacy_sale_items (
          id, sale_id, product_id, prescription_item_id, batch_number, expiry_date,
          eye_designation, dosage_instructions, batch_allocations_json, qty, unit_price, unit_cost, line_total, qty_returned
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          newId('phmsi'),
          saleId,
          line.productId,
          line.prescriptionItemId ?? null,
          batchSummary,
          earliestExpiry,
          line.eyeDesignation ?? 'N/A',
          line.dosageInstructions ?? null,
          JSON.stringify(allocs.map((a) => ({ batchNumber: a.batchNumber, expiryDate: a.expiryDate, qty: a.qty }))),
          line.qty,
          line.unitPrice,
          Number(avgUnitCost.toFixed(4)),
          line.lineTotal,
        ],
      );

      if (line.prescriptionItemId && linkedRx) {
        execute(
          `UPDATE pharmacy_prescription_items SET qty_dispensed = qty_dispensed + ? WHERE id = ?`,
          [line.qty, line.prescriptionItemId],
        );
      }
    }

    if (linkedRx) {
      const rxItems = queryAll<{ qty_prescribed: number; qty_dispensed: number }>(
        `SELECT qty_prescribed, qty_dispensed FROM pharmacy_prescription_items WHERE prescription_id = ?`,
        [linkedRx.id],
      );
      const allDone = rxItems.length > 0 && rxItems.every((ri) => ri.qty_dispensed >= ri.qty_prescribed - 0.0001);
      const anyDone = rxItems.some((ri) => ri.qty_dispensed > 0);
      const nextStatus = allDone ? 'DISPENSED' : anyDone ? 'PARTIALLY_DISPENSED' : linkedRx.status;
      execute(`UPDATE pharmacy_prescriptions SET status = ? WHERE id = ?`, [nextStatus, linkedRx.id]);
    }

    if (params.paymentMethod === 'CREDIT' && linkedPatient) {
      execute(`UPDATE patients SET credit_balance = credit_balance + ? WHERE id = ?`, [totalRevenue, linkedPatient.id]);
    }

    // Cashbook Entry
    const isCreditOrInsurance = params.paymentMethod === 'CREDIT' || params.paymentMethod === 'INSURANCE';
    const cbEntryNum = nextDocNumber(params.organizationId, params.branchId, 'CBK');
    execute(
      `INSERT INTO pharmacy_cashbook_entries (
        id, organization_id, branch_id, warehouse_id, sale_id, entry_number, entry_type,
        payment_method, cash_in, cash_out, reference, recorded_by, recorded_by_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
      [
        newId('cbk'),
        params.organizationId,
        params.branchId,
        params.warehouseId,
        saleId,
        cbEntryNum,
        params.paymentMethod === 'CREDIT' ? 'CREDIT_CHARGE' : 'RECEIPT',
        params.paymentMethod,
        totalRevenue,
        params.paymentReference || params.creditAuthorizedBy || saleNumber,
        params.userId,
        params.pharmacistName,
        now,
      ],
    );

    // Accounting Double-Entry GL Posting
    const debitAccount =
      params.paymentMethod === 'CASH' ? '1100' : isCreditOrInsurance ? '1200' : '1120';
    postBalancedJournal({
      organizationId: params.organizationId,
      branchId: params.branchId,
      sourceModule: 'PHARMACY_POS',
      sourceId: saleId,
      description: `Pharmacy Sale ${saleNumber} (${finalPatientName} · ${params.paymentMethod})`,
      postedBy: params.userId,
      lines: [
        { accountCode: debitAccount, debit: totalRevenue, memo: `Pharmacy ${params.paymentMethod}` },
        { accountCode: '4100', credit: totalRevenue, memo: `Pharmacy Revenue ${saleNumber}` },
        ...(iss.totalCost > 0
          ? [
              { accountCode: '5100', debit: iss.totalCost, memo: `Pharmacy COGS ${saleNumber}` },
              { accountCode: '1310', credit: iss.totalCost, memo: `FEFO Drug Issue` },
            ]
          : []),
      ],
    });

    recordAudit({
      organizationId: params.organizationId,
      branchId: params.branchId,
      userId: params.userId,
      action: 'PHARMACY_SALE_POSTED',
      entityType: 'PHARMACY_SALE',
      entityId: saleId,
      details: {
        saleNumber,
        patientId: linkedPatient?.id ?? null,
        prescriptionId: linkedRx?.id ?? null,
        paymentMethod: params.paymentMethod,
        totalRevenue,
        pharmacistName: params.pharmacistName,
        allocatedBatches: iss.allocatedBatches,
      },
    });

    return {
      id: saleId,
      saleNumber,
      subtotalAmount,
      discountPercent,
      discountAmount,
      taxRate,
      taxAmount,
      totalAmount: totalRevenue,
      changeDue,
      dispensedByName: params.pharmacistName,
      allocatedBatches: iss.allocatedBatches,
    };
  });
}

export function refundPharmacySaleAtomic(params: {
  organizationId: string;
  saleId: string;
  userId: string;
  userName: string;
}): { id: string; status: string } {
  const sale = queryOne<{
    id: string;
    branch_id: string;
    warehouse_id: string;
    sale_number: string;
    patient_id: string | null;
    prescription_id: string | null;
    total_amount: number;
    cost_amount: number;
    payment_method: string;
    status: string;
  }>(`SELECT * FROM pharmacy_sales WHERE id = ? AND organization_id = ?`, [params.saleId, params.organizationId]);

  if (!sale) throw new AppError(404, 'Pharmacy sale not found', 'NOT_FOUND');
  if (sale.status === 'RETURNED') throw new AppError(400, 'Sale already refunded', 'ALREADY_REFUNDED');

  return withTransaction(() => {
    const items = queryAll<{ id: string; product_id: string; prescription_item_id: string | null; qty: number; unit_cost: number }>(
      `SELECT id, product_id, prescription_item_id, qty, unit_cost FROM pharmacy_sale_items WHERE sale_id = ?`,
      [sale.id],
    );

    receiveStockAtomic({
      organizationId: params.organizationId,
      branchId: sale.branch_id,
      warehouseId: sale.warehouse_id,
      txType: 'PHARMACY_RETURN',
      referenceType: 'PHARMACY_SALE',
      referenceId: sale.id,
      notes: `Refund & stock return for ${sale.sale_number}`,
      postedBy: params.userId,
      items: items.map((i) => ({
        productId: i.product_id,
        batchNumber: `RET-${sale.sale_number}`,
        qty: i.qty,
        unitCost: i.unit_cost,
      })),
    });

    execute(`UPDATE pharmacy_sales SET status = 'RETURNED' WHERE id = ?`, [sale.id]);
    execute(`UPDATE pharmacy_sale_items SET qty_returned = qty WHERE sale_id = ?`, [sale.id]);

    for (const item of items) {
      if (item.prescription_item_id) {
        execute(
          `UPDATE pharmacy_prescription_items SET qty_dispensed = MAX(0, qty_dispensed - ?) WHERE id = ?`,
          [item.qty, item.prescription_item_id],
        );
      }
    }
    if (sale.prescription_id) {
      const rxItems = queryAll<{ qty_prescribed: number; qty_dispensed: number }>(
        `SELECT qty_prescribed, qty_dispensed FROM pharmacy_prescription_items WHERE prescription_id = ?`,
        [sale.prescription_id],
      );
      const anyDone = rxItems.some((ri) => ri.qty_dispensed > 0);
      execute(`UPDATE pharmacy_prescriptions SET status = ? WHERE id = ?`, [
        anyDone ? 'PARTIALLY_DISPENSED' : 'VALIDATED',
        sale.prescription_id,
      ]);
    }

    if (sale.payment_method === 'CREDIT' && sale.patient_id) {
      execute(`UPDATE patients SET credit_balance = MAX(0, credit_balance - ?) WHERE id = ?`, [sale.total_amount, sale.patient_id]);
    }

    execute(
      `INSERT INTO pharmacy_cashbook_entries (
        id, organization_id, branch_id, warehouse_id, sale_id, entry_number, entry_type,
        payment_method, cash_in, cash_out, reference, recorded_by, recorded_by_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
      [
        newId('cbk'),
        params.organizationId,
        sale.branch_id,
        sale.warehouse_id,
        sale.id,
        nextDocNumber(params.organizationId, sale.branch_id, 'CBK'),
        sale.payment_method === 'CREDIT' ? 'CREDIT_REVERSAL' : 'REFUND',
        sale.payment_method,
        sale.total_amount,
        `Refund ${sale.sale_number}`,
        params.userId,
        params.userName,
        nowIso(),
      ],
    );

    const isCreditOrInsurance = sale.payment_method === 'CREDIT' || sale.payment_method === 'INSURANCE';
    const creditAcc = sale.payment_method === 'CASH' ? '1100' : isCreditOrInsurance ? '1200' : '1120';

    postBalancedJournal({
      organizationId: params.organizationId,
      branchId: sale.branch_id,
      sourceModule: 'PHARMACY_REFUND',
      sourceId: sale.id,
      description: `Pharmacy Refund ${sale.sale_number}`,
      postedBy: params.userId,
      lines: [
        { accountCode: '4100', debit: sale.total_amount, memo: `Revenue reversal ${sale.sale_number}` },
        { accountCode: creditAcc, credit: sale.total_amount, memo: 'Customer refund' },
        ...(sale.cost_amount > 0
          ? [
              { accountCode: '1310', debit: sale.cost_amount, memo: 'Drug stock restored' },
              { accountCode: '5100', credit: sale.cost_amount, memo: 'COGS reversed' },
            ]
          : []),
      ],
    });

    return { id: sale.id, status: 'RETURNED' };
  });
}
