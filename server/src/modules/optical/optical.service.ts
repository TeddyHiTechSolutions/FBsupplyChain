import { execute, newId, nextDocNumber, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { recordAudit } from '../../middleware/audit.ts';
import type { AuthContext } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { postBalancedJournal } from '../finance/finance.service.ts';
import { issueStockFEFOAtomic, receiveStockAtomic } from '../inventory/inventory.service.ts';

export type OpticalPaymentMethod = 'CASH' | 'CARD' | 'MOBILE' | 'TELEBIRR' | 'INSURANCE' | 'CREDIT';

export interface SplitPaymentInput {
  method: OpticalPaymentMethod;
  amount: number;
  referenceNumber?: string;
}

export function canViewOpticalCosts(auth: AuthContext): boolean {
  return (
    auth.isSuperAdmin ||
    auth.permissions.includes('*') ||
    auth.permissions.includes('optical:cost_view') ||
    auth.permissions.includes('finance:read')
  );
}

export function hasOpticalDiscountApproval(auth: AuthContext): boolean {
  return (
    auth.isSuperAdmin ||
    auth.permissions.includes('*') ||
    auth.permissions.includes('optical:discount_approve')
  );
}

export function assertDiscountAuthorization(
  auth: AuthContext,
  subtotal: number,
  discountAmount: number,
  discountApprovedBy?: string,
): string | null {
  if (discountAmount <= 0) return null;
  const pct = subtotal > 0 ? (discountAmount / subtotal) * 100 : 100;
  if (pct <= 10.0001) {
    return auth.fullName;
  }
  if (hasOpticalDiscountApproval(auth)) {
    return auth.fullName;
  }
  if (discountApprovedBy && discountApprovedBy.trim().length >= 2) {
    return discountApprovedBy.trim();
  }
  throw new AppError(
    403,
    `Discounts above 10% (${pct.toFixed(1)}%) require supervisor approval or optical:discount_approve permission`,
    'DISCOUNT_APPROVAL_REQUIRED',
  );
}

export function recordRegisterTender(
  registerId: string | undefined | null,
  payments: SplitPaymentInput[],
  refundAmount = 0,
): void {
  if (!registerId) return;
  const reg = queryOne<{ id: string; status: string }>(
    `SELECT id, status FROM optical_cash_registers WHERE id = ?`,
    [registerId],
  );
  if (!reg) throw new AppError(404, 'Cash register session not found', 'NOT_FOUND');
  if (reg.status !== 'OPEN') {
    throw new AppError(409, 'Selected cash register is CLOSED; open a shift first', 'REGISTER_CLOSED');
  }

  let cash = 0;
  let card = 0;
  let mobile = 0;
  let telebirr = 0;
  let insurance = 0;
  let credit = 0;

  for (const p of payments) {
    if (p.method === 'CASH') cash += p.amount;
    else if (p.method === 'CARD') card += p.amount;
    else if (p.method === 'MOBILE') mobile += p.amount;
    else if (p.method === 'TELEBIRR') telebirr += p.amount;
    else if (p.method === 'INSURANCE') insurance += p.amount;
    else if (p.method === 'CREDIT') credit += p.amount;
  }

  execute(
    `UPDATE optical_cash_registers
     SET cash_total = cash_total + ?,
         card_total = card_total + ?,
         mobile_total = mobile_total + ?,
         telebirr_total = telebirr_total + ?,
         insurance_total = insurance_total + ?,
         credit_total = credit_total + ?,
         refund_total = refund_total + ?
     WHERE id = ?`,
    [
      Number(cash.toFixed(2)),
      Number(card.toFixed(2)),
      Number(mobile.toFixed(2)),
      Number(telebirr.toFixed(2)),
      Number(insurance.toFixed(2)),
      Number(credit.toFixed(2)),
      Number(refundAmount.toFixed(2)),
      registerId,
    ],
  );
}

export function applySplitPaymentsToLedger(params: {
  organizationId: string;
  branchId: string;
  orderId: string;
  orderNumber: string;
  customerId: string | null;
  isWalkIn: boolean;
  registerId?: string | null;
  totalAmount: number;
  payments: SplitPaymentInput[];
  paymentType?: 'DEPOSIT' | 'PAYMENT' | 'FINAL_SETTLEMENT' | 'POS_FULL';
  receivedBy: string;
  receivedByName: string;
  retailCost?: number;
  arSettlementOnly?: boolean;
}): { paidImmediately: number; creditCharged: number; arDelta: number } {
  const splitGroupId = newId('spl');
  const now = nowIso();

  let cashTotal = 0;
  let bankTotal = 0;
  let creditTotal = 0;

  for (const pay of params.payments) {
    if (pay.amount <= 0) continue;
    if (pay.method === 'CREDIT') {
      if (params.isWalkIn || !params.customerId) {
        throw new AppError(400, 'Customer Credit payment requires a registered customer account', 'CREDIT_CUSTOMER_REQUIRED');
      }
      const cust = queryOne<{
        id: string;
        patient_id: string | null;
        full_name: string;
        credit_authorized: number;
        credit_limit: number;
        credit_balance: number;
      }>(
        `SELECT id, patient_id, full_name, credit_authorized, credit_limit, credit_balance
         FROM optical_customers WHERE id = ? AND organization_id = ?`,
        [params.customerId, params.organizationId],
      );
      if (!cust) throw new AppError(404, 'Customer not found', 'NOT_FOUND');
      if (!cust.credit_authorized) {
        throw new AppError(403, `Customer ${cust.full_name} is not authorized for credit billing`, 'CREDIT_NOT_AUTHORIZED');
      }
      if (cust.credit_balance + pay.amount > cust.credit_limit + 0.01) {
        throw new AppError(
          409,
          `Credit limit exceeded for ${cust.full_name}. Limit: $${cust.credit_limit.toFixed(2)}, Current balance: $${cust.credit_balance.toFixed(2)}`,
          'CREDIT_LIMIT_EXCEEDED',
        );
      }

      execute(`UPDATE optical_customers SET credit_balance = credit_balance + ? WHERE id = ?`, [pay.amount, cust.id]);
      if (cust.patient_id) {
        execute(`UPDATE patients SET credit_balance = credit_balance + ? WHERE id = ?`, [pay.amount, cust.patient_id]);
      }
      creditTotal += pay.amount;
    } else if (pay.method === 'CASH') {
      cashTotal += pay.amount;
    } else {
      bankTotal += pay.amount;
    }

    execute(
      `INSERT INTO optical_payments
       (id, organization_id, branch_id, order_id, register_id, payment_type, amount, payment_method, reference_number, split_group_id, received_by, received_by_name, paid_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId('opay'),
        params.organizationId,
        params.branchId,
        params.orderId,
        params.registerId ?? null,
        params.paymentType ?? 'PAYMENT',
        Number(pay.amount.toFixed(2)),
        pay.method,
        pay.referenceNumber ?? null,
        splitGroupId,
        params.receivedBy,
        params.receivedByName,
        now,
      ],
    );
  }

  recordRegisterTender(params.registerId, params.payments, 0);

  const paidImmediately = Number((cashTotal + bankTotal).toFixed(2));
  const creditCharged = Number(creditTotal.toFixed(2));

  if (params.arSettlementOnly) {
    const settledAmount = Number((paidImmediately + creditCharged).toFixed(2));
    if (settledAmount > 0 && (cashTotal > 0 || bankTotal > 0)) {
      const journalLines: Array<{ accountCode: string; debit?: number; credit?: number; memo?: string }> = [];
      if (cashTotal > 0) journalLines.push({ accountCode: '1100', debit: cashTotal, memo: `Cash payment ${params.orderNumber}` });
      if (bankTotal > 0) journalLines.push({ accountCode: '1120', debit: bankTotal, memo: `Card/Telebirr/Insurance ${params.orderNumber}` });
      journalLines.push({ accountCode: '1200', credit: Number((cashTotal + bankTotal).toFixed(2)), memo: `AR settled ${params.orderNumber}` });

      postBalancedJournal({
        organizationId: params.organizationId,
        branchId: params.branchId,
        sourceModule: 'OPTICAL_PAYMENT',
        sourceId: params.orderId,
        description: `Optical balance settlement ${params.orderNumber}`,
        postedBy: params.receivedBy,
        lines: journalLines,
      });
    }
    return { paidImmediately, creditCharged, arDelta: 0 };
  }

  const totalOrder = Number(params.totalAmount.toFixed(2));
  const arDelta = Number(Math.max(0, totalOrder - paidImmediately).toFixed(2));

  if (totalOrder > 0) {
    const journalLines: Array<{ accountCode: string; debit?: number; credit?: number; memo?: string }> = [];
    if (cashTotal > 0) journalLines.push({ accountCode: '1100', debit: Number(cashTotal.toFixed(2)), memo: `Cash till ${params.orderNumber}` });
    if (bankTotal > 0) journalLines.push({ accountCode: '1120', debit: Number(bankTotal.toFixed(2)), memo: `Card/Telebirr/Mobile/Ins ${params.orderNumber}` });
    if (arDelta > 0) journalLines.push({ accountCode: '1200', debit: arDelta, memo: `Optical Receivable / Credit ${params.orderNumber}` });
    journalLines.push({ accountCode: '4200', credit: totalOrder, memo: `Optical Revenue ${params.orderNumber}` });

    if ((params.retailCost ?? 0) > 0) {
      const c = Number((params.retailCost ?? 0).toFixed(2));
      journalLines.push({ accountCode: '5100', debit: c, memo: `Optical Retail COGS ${params.orderNumber}` });
      journalLines.push({ accountCode: '1320', credit: c, memo: `Optical Retail stock issued ${params.orderNumber}` });
    }

    postBalancedJournal({
      organizationId: params.organizationId,
      branchId: params.branchId,
      sourceModule: 'OPTICAL_SHOP',
      sourceId: params.orderId,
      description: `Optical Sale ${params.orderNumber}`,
      postedBy: params.receivedBy,
      lines: journalLines,
    });
  }

  return { paidImmediately, creditCharged, arDelta };
}

export function resolveEffectiveProductPrice(
  organizationId: string,
  branchId: string,
  productId: string,
  priceTier: 'RETAIL' | 'WHOLESALE' | 'INSURANCE' = 'RETAIL',
): number {
  const prod = queryOne<{ selling_price: number; wholesale_price: number }>(
    `SELECT selling_price, wholesale_price FROM products WHERE id = ? AND organization_id = ?`,
    [productId, organizationId],
  );
  if (!prod) throw new AppError(404, 'Product not found', 'NOT_FOUND');

  const today = nowIso().slice(0, 10);
  const rule = queryOne<{ unit_price: number; promo_price: number | null; effective_from: string | null; effective_to: string | null }>(
    `SELECT unit_price, promo_price, effective_from, effective_to
     FROM optical_price_rules
     WHERE organization_id = ? AND product_id = ? AND price_tier = ?
       AND (branch_id = ? OR branch_id IS NULL)
     ORDER BY CASE WHEN branch_id = ? THEN 0 ELSE 1 END, created_at DESC
     LIMIT 1`,
    [organizationId, productId, priceTier, branchId, branchId],
  );

  if (rule) {
    const promoValid =
      rule.promo_price != null &&
      rule.promo_price > 0 &&
      (!rule.effective_from || rule.effective_from <= today) &&
      (!rule.effective_to || rule.effective_to >= today);
    return promoValid ? rule.promo_price! : rule.unit_price;
  }

  if (priceTier === 'WHOLESALE' && prod.wholesale_price > 0) return prod.wholesale_price;
  return prod.selling_price;
}

export function checkoutOpticalPosAtomic(params: {
  auth: AuthContext;
  branchId: string;
  warehouseId: string;
  registerId?: string;
  customerId?: string;
  walkInName?: string;
  walkInPhone?: string;
  priceTier?: 'RETAIL' | 'WHOLESALE' | 'INSURANCE';
  discountAmount: number;
  discountApprovedBy?: string;
  taxRate?: number;
  holdId?: string;
  notes?: string;
  items: Array<{ productId: string; qty: number; notes?: string }>;
  payments: SplitPaymentInput[];
}) {
  return withTransaction(() => {
    const orgId = params.auth.organizationId;
    const now = nowIso();

    if (params.items.length === 0) {
      throw new AppError(400, 'POS cart is empty', 'EMPTY_CART');
    }

    let customerId = params.customerId || null;
    let customerName = params.walkInName?.trim() || 'Walk-In Optical Customer';
    const isWalkIn = !customerId;

    if (customerId) {
      const c = queryOne<{ id: string; full_name: string }>(
        `SELECT id, full_name FROM optical_customers WHERE id = ? AND organization_id = ?`,
        [customerId, orgId],
      );
      if (!c) throw new AppError(404, 'Optical customer not found', 'NOT_FOUND');
      customerName = c.full_name;
    } else {
      // Ensure walk-in placeholder customer exists for FK integrity or create lightweight walk-in customer record
      let walkInRow = queryOne<{ id: string }>(
        `SELECT id FROM optical_customers WHERE organization_id = ? AND branch_id = ? AND full_name = 'Walk-In Counter Customer'`,
        [orgId, params.branchId],
      );
      if (!walkInRow) {
        const wid = newId('cust');
        execute(
          `INSERT INTO optical_customers (id, organization_id, branch_id, patient_mrn, full_name, phone, created_at)
           VALUES (?, ?, ?, NULL, 'Walk-In Counter Customer', 'N/A', ?)`,
          [wid, orgId, params.branchId, now],
        );
        walkInRow = { id: wid };
      }
      customerId = walkInRow.id;
    }

    let subtotal = 0;
    const resolvedLines: Array<{ productId: string; name: string; qty: number; unitPrice: number; lineTotal: number }> = [];
    for (const item of params.items) {
      const prod = queryOne<{ id: string; name: string }>(
        `SELECT id, name FROM products WHERE id = ? AND organization_id = ?`,
        [item.productId, orgId],
      );
      if (!prod) throw new AppError(404, 'Product not found', 'NOT_FOUND');
      const unitPrice = resolveEffectiveProductPrice(orgId, params.branchId, prod.id, params.priceTier || 'RETAIL');
      const lineTotal = Number((unitPrice * item.qty).toFixed(2));
      subtotal += lineTotal;
      resolvedLines.push({ productId: prod.id, name: prod.name, qty: item.qty, unitPrice, lineTotal });
    }
    subtotal = Number(subtotal.toFixed(2));

    const approver = assertDiscountAuthorization(params.auth, subtotal, params.discountAmount, params.discountApprovedBy);
    const netAfterDiscount = Math.max(0, Number((subtotal - params.discountAmount).toFixed(2)));
    const taxRate = Math.min(50, Math.max(0, Number(params.taxRate || 0)));
    const taxAmount = Number((netAfterDiscount * (taxRate / 100)).toFixed(2));
    const totalAmount = Number((netAfterDiscount + taxAmount).toFixed(2));
    const tenderSum = Number(params.payments.reduce((s, p) => s + p.amount, 0).toFixed(2));

    if (tenderSum > totalAmount + 0.01) {
      throw new AppError(400, `Tender sum ($${tenderSum.toFixed(2)}) exceeds total due ($${totalAmount.toFixed(2)})`, 'OVERPAYMENT');
    }

    const orderId = newId('optord');
    const orderNumber = nextDocNumber(orgId, params.branchId, 'OPOS');

    const stockIss = issueStockFEFOAtomic({
      organizationId: orgId,
      branchId: params.branchId,
      warehouseId: params.warehouseId,
      txType: 'OPTICAL_POS_SALE',
      referenceType: 'OPTICAL_ORDER',
      referenceId: orderId,
      notes: `Optical POS checkout ${orderNumber}`,
      postedBy: params.auth.userId,
      items: resolvedLines.map((l) => ({ productId: l.productId, qty: l.qty })),
    });

    const payStatus = tenderSum >= totalAmount - 0.01 ? 'PAID' : tenderSum > 0 ? 'PARTIAL' : 'UNPAID';
    const primaryItem = resolvedLines[0];

    execute(
      `INSERT INTO optical_orders
       (id, organization_id, branch_id, warehouse_id, customer_id, order_number, order_type, register_id, customer_name_snapshot, frame_product_id, qty, subtotal_amount, discount_amount, tax_rate, tax_amount, total_amount, paid_amount, payment_status, status, discount_approved_by, delivered_at, delivered_by, delivered_by_name, notes, warranty_months, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'POS_RETAIL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DELIVERED', ?, ?, ?, ?, ?, 12, ?, ?)`,
      [
        orderId,
        orgId,
        params.branchId,
        params.warehouseId,
        customerId,
        orderNumber,
        params.registerId ?? null,
        customerName,
        primaryItem.productId,
        resolvedLines.reduce((s, l) => s + l.qty, 0),
        subtotal,
        params.discountAmount,
        taxRate,
        taxAmount,
        totalAmount,
        tenderSum,
        payStatus,
        approver,
        now,
        params.auth.userId,
        params.auth.fullName,
        params.notes ?? null,
        params.auth.userId,
        now,
      ],
    );

    // Store POS line items inside optical_order_pairs so itemized receipts are always exact
    resolvedLines.forEach((line, idx) => {
      execute(
        `INSERT INTO optical_order_pairs
         (id, organization_id, order_id, pair_index, frame_product_id, frame_price, pair_total, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [newId('pair'), orgId, orderId, idx + 1, line.productId, line.unitPrice, line.lineTotal, `Qty ${line.qty} · ${line.name}`],
      );
    });

    applySplitPaymentsToLedger({
      organizationId: orgId,
      branchId: params.branchId,
      orderId,
      orderNumber,
      customerId: isWalkIn ? null : customerId,
      isWalkIn,
      registerId: params.registerId,
      totalAmount,
      payments: params.payments,
      paymentType: 'POS_FULL',
      receivedBy: params.auth.userId,
      receivedByName: params.auth.fullName,
      retailCost: stockIss.totalCost,
    });

    // Issue warranty for non-consumable eyewear items
    const endDate = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    execute(
      `INSERT INTO optical_warranties (id, organization_id, branch_id, customer_id, order_id, product_id, warranty_scope, start_date, end_date, terms, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'RETAIL_EYEWEAR', ?, ?, '12-month frame & optical retail manufacturing defect warranty', 'ACTIVE', ?)`,
      [newId('war'), orgId, params.branchId, customerId, orderId, primaryItem.productId, now.slice(0, 10), endDate, now],
    );

    if (params.holdId) {
      execute(`UPDATE optical_pos_holds SET status = 'RESUMED' WHERE id = ? AND organization_id = ?`, [params.holdId, orgId]);
    }

    recordAudit({
      organizationId: orgId,
      branchId: params.branchId,
      userId: params.auth.userId,
      action: 'OPTICAL_POS_CHECKOUT',
      entityType: 'OPTICAL_ORDER',
      entityId: orderId,
      details: { orderNumber, totalAmount, tenderSum, discountAmount: params.discountAmount, approver, items: resolvedLines.length },
    });

    return {
      id: orderId,
      orderNumber,
      customerName,
      subtotal,
      discountAmount: params.discountAmount,
      taxRate,
      taxAmount,
      totalAmount,
      paidAmount: tenderSum,
      paymentStatus: payStatus,
      lines: resolvedLines,
      txNumber: stockIss.txNumber,
    };
  });
}

export function createMultiPairOrderAtomic(params: {
  auth: AuthContext;
  branchId: string;
  warehouseId: string;
  workshopWarehouseId?: string;
  registerId?: string;
  customerId: string;
  priceTier?: 'RETAIL' | 'WHOLESALE' | 'INSURANCE';
  orderDiscount: number;
  additionalCharges: number;
  discountApprovedBy?: string;
  expectedDeliveryDate?: string;
  sendToWorkshop: boolean;
  priority: 'NORMAL' | 'HIGH' | 'URGENT';
  notes?: string;
  pairs: Array<{
    prescriptionId?: string;
    frameProductId?: string;
    frameSerial?: string;
    rightLensProductId?: string;
    leftLensProductId?: string;
    coatingCharge?: number;
    workshopCharge?: number;
    pairDiscount?: number;
    notes?: string;
  }>;
  payments: SplitPaymentInput[];
}) {
  return withTransaction(() => {
    const orgId = params.auth.organizationId;
    const now = nowIso();

    const customer = queryOne<{ id: string; full_name: string }>(
      `SELECT id, full_name FROM optical_customers WHERE id = ? AND organization_id = ?`,
      [params.customerId, orgId],
    );
    if (!customer) throw new AppError(404, 'Optical customer not found', 'NOT_FOUND');

    let subtotal = 0;
    let totalCoating = 0;
    let totalWorkshop = 0;
    let totalPairDiscount = 0;
    const directRetailItems: Array<{ productId: string; qty: number }> = [];

    const resolvedPairs: Array<{
      pairIndex: number;
      prescriptionId: string | null;
      rxSnapshotJson: string | null;
      frameProductId: string | null;
      frameSerial: string | null;
      framePrice: number;
      rightLensProductId: string | null;
      leftLensProductId: string | null;
      rightLensPrice: number;
      leftLensPrice: number;
      coatingCharge: number;
      workshopCharge: number;
      pairDiscount: number;
      pairTotal: number;
      notes: string | null;
    }> = [];

    params.pairs.forEach((p, idx) => {
      if (!p.frameProductId && !p.rightLensProductId && !p.leftLensProductId) {
        throw new AppError(400, `Pair #${idx + 1} must select at least a frame or lens`, 'EMPTY_PAIR');
      }

      let rxSnap: string | null = null;
      if (p.prescriptionId) {
        const rx = queryOne<Record<string, unknown>>(
          `SELECT * FROM optical_prescriptions WHERE id = ? AND organization_id = ?`,
          [p.prescriptionId, orgId],
        );
        if (!rx) throw new AppError(404, `Prescription not found for pair #${idx + 1}`, 'NOT_FOUND');
        rxSnap = JSON.stringify(rx);
      }

      const framePrice = p.frameProductId
        ? resolveEffectiveProductPrice(orgId, params.branchId, p.frameProductId, params.priceTier || 'RETAIL')
        : 0;

      // Lens pricing in catalog is per pair; split 50/50 cleanly across OD & OS so single-eye or asymmetric lens powers work accurately!
      const rightFullPrice = p.rightLensProductId
        ? resolveEffectiveProductPrice(orgId, params.branchId, p.rightLensProductId, params.priceTier || 'RETAIL')
        : 0;
      const leftFullPrice = p.leftLensProductId
        ? resolveEffectiveProductPrice(orgId, params.branchId, p.leftLensProductId, params.priceTier || 'RETAIL')
        : 0;

      const rightLensPrice = p.rightLensProductId ? Number((rightFullPrice / 2).toFixed(2)) : 0;
      const leftLensPrice = p.leftLensProductId ? Number((leftFullPrice / 2).toFixed(2)) : 0;
      const coating = Number((p.coatingCharge ?? 0).toFixed(2));
      const workshop = Number((p.workshopCharge ?? 0).toFixed(2));
      const pDisc = Number((p.pairDiscount ?? 0).toFixed(2));

      const rawPair = framePrice + rightLensPrice + leftLensPrice + coating + workshop;
      const pairTotal = Math.max(0, Number((rawPair - pDisc).toFixed(2)));

      subtotal += framePrice + rightLensPrice + leftLensPrice;
      totalCoating += coating;
      totalWorkshop += workshop;
      totalPairDiscount += pDisc;

      if (!params.sendToWorkshop) {
        if (p.frameProductId) directRetailItems.push({ productId: p.frameProductId, qty: 1 });
        if (p.rightLensProductId) directRetailItems.push({ productId: p.rightLensProductId, qty: 1 });
      }

      resolvedPairs.push({
        pairIndex: idx + 1,
        prescriptionId: p.prescriptionId ?? null,
        rxSnapshotJson: rxSnap,
        frameProductId: p.frameProductId ?? null,
        frameSerial: p.frameSerial ?? null,
        framePrice,
        rightLensProductId: p.rightLensProductId ?? null,
        leftLensProductId: p.leftLensProductId ?? null,
        rightLensPrice,
        leftLensPrice,
        coatingCharge: coating,
        workshopCharge: workshop,
        pairDiscount: pDisc,
        pairTotal,
        notes: p.notes ?? null,
      });
    });

    const preDiscountGross = Number((subtotal + totalCoating + totalWorkshop + params.additionalCharges).toFixed(2));
    const totalDiscount = Number((totalPairDiscount + params.orderDiscount).toFixed(2));
    const approver = assertDiscountAuthorization(params.auth, preDiscountGross, totalDiscount, params.discountApprovedBy);
    const totalAmount = Math.max(0, Number((preDiscountGross - totalDiscount).toFixed(2)));

    const totalTender = Number(params.payments.reduce((s, p) => s + p.amount, 0).toFixed(2));
    if (totalTender > totalAmount + 0.01) {
      throw new AppError(400, `Payment ($${totalTender.toFixed(2)}) exceeds order total ($${totalAmount.toFixed(2)})`, 'OVERPAYMENT');
    }

    const orderId = newId('optord');
    const orderNumber = nextDocNumber(orgId, params.branchId, 'OPT');

    let retailCost = 0;
    if (!params.sendToWorkshop && directRetailItems.length > 0) {
      const iss = issueStockFEFOAtomic({
        organizationId: orgId,
        branchId: params.branchId,
        warehouseId: params.warehouseId,
        txType: 'OPTICAL_SALE',
        referenceType: 'OPTICAL_ORDER',
        referenceId: orderId,
        notes: `Direct optical sale ${orderNumber}`,
        postedBy: params.auth.userId,
        items: directRetailItems,
      });
      retailCost = iss.totalCost;
    }

    const payStatus = totalTender >= totalAmount - 0.01 ? 'PAID' : totalTender > 0 ? 'PARTIAL' : 'UNPAID';
    const orderStatus = params.sendToWorkshop ? 'IN_WORKSHOP' : 'READY_FOR_COLLECTION';
    const firstPair = resolvedPairs[0];

    execute(
      `INSERT INTO optical_orders
       (id, organization_id, branch_id, warehouse_id, customer_id, prescription_id, order_number, order_type, register_id, customer_name_snapshot, frame_product_id, lens_product_id, qty, subtotal_amount, coating_charges, workshop_charges, additional_charges, discount_amount, total_amount, paid_amount, payment_status, status, discount_approved_by, expected_delivery_date, notes, warranty_months, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 12, ?, ?)`,
      [
        orderId,
        orgId,
        params.branchId,
        params.warehouseId,
        params.customerId,
        firstPair.prescriptionId,
        orderNumber,
        params.sendToWorkshop ? 'CUSTOM_RX' : 'READY_RETAIL',
        params.registerId ?? null,
        customer.full_name,
        firstPair.frameProductId,
        firstPair.rightLensProductId || firstPair.leftLensProductId,
        resolvedPairs.length,
        Number(subtotal.toFixed(2)),
        Number(totalCoating.toFixed(2)),
        Number(totalWorkshop.toFixed(2)),
        Number(params.additionalCharges.toFixed(2)),
        totalDiscount,
        totalAmount,
        totalTender,
        payStatus,
        orderStatus,
        approver,
        params.expectedDeliveryDate ?? new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        params.notes ?? null,
        params.auth.userId,
        now,
      ],
    );

    const jobNumbers: string[] = [];
    const labWh =
      params.workshopWarehouseId ||
      queryOne<{ id: string }>(
        `SELECT id FROM warehouses WHERE organization_id = ? AND branch_id = ? AND warehouse_type = 'WORKSHOP' LIMIT 1`,
        [orgId, params.branchId],
      )?.id ||
      queryOne<{ id: string }>(
        `SELECT id FROM warehouses WHERE organization_id = ? AND warehouse_type = 'WORKSHOP' LIMIT 1`,
        [orgId],
      )?.id ||
      params.warehouseId;

    for (const pair of resolvedPairs) {
      const pairId = newId('pair');
      execute(
        `INSERT INTO optical_order_pairs
         (id, organization_id, order_id, pair_index, prescription_id, rx_snapshot_json, frame_product_id, frame_serial, frame_price, right_lens_product_id, left_lens_product_id, right_lens_price, left_lens_price, coating_charge, workshop_charge, pair_discount, pair_total, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          pairId,
          orgId,
          orderId,
          pair.pairIndex,
          pair.prescriptionId,
          pair.rxSnapshotJson,
          pair.frameProductId,
          pair.frameSerial,
          pair.framePrice,
          pair.rightLensProductId,
          pair.leftLensProductId,
          pair.rightLensPrice,
          pair.leftLensPrice,
          pair.coatingCharge,
          pair.workshopCharge,
          pair.pairDiscount,
          pair.pairTotal,
          pair.notes,
        ],
      );

      if (params.sendToWorkshop) {
        const jobNumber = nextDocNumber(orgId, params.branchId, 'WKS');
        jobNumbers.push(jobNumber);
        execute(
          `INSERT INTO workshop_jobs
           (id, organization_id, branch_id, warehouse_id, optical_order_id, order_pair_id, job_number, job_type, priority, stage, frame_product_id, lens_product_id, rx_snapshot_json, expected_completion_date, materials_issued, qc_status, production_cost, notes, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'CUSTOM_RX', ?, 'JOB_CARD_CREATED', ?, ?, ?, ?, 0, 'PENDING', 0, ?, ?, ?)`,
          [
            newId('job'),
            orgId,
            params.branchId,
            labWh,
            orderId,
            pairId,
            jobNumber,
            params.priority,
            pair.frameProductId,
            pair.rightLensProductId || pair.leftLensProductId,
            pair.rxSnapshotJson,
            params.expectedDeliveryDate ?? new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
            pair.notes,
            params.auth.userId,
            now,
          ],
        );
      }
    }

    if (params.payments.length > 0 || totalAmount > 0) {
      applySplitPaymentsToLedger({
        organizationId: orgId,
        branchId: params.branchId,
        orderId,
        orderNumber,
        customerId: customer.id,
        isWalkIn: false,
        registerId: params.registerId,
        totalAmount,
        payments: params.payments,
        paymentType: totalTender >= totalAmount - 0.01 ? 'PAYMENT' : 'DEPOSIT',
        receivedBy: params.auth.userId,
        receivedByName: params.auth.fullName,
        retailCost,
      });
    }

    const endDate = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    execute(
      `INSERT INTO optical_warranties (id, organization_id, branch_id, customer_id, order_id, product_id, warranty_scope, start_date, end_date, terms, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'FRAME_AND_LENS', ?, ?, '12-month frame structure, Rx adaptation & lens coating warranty', 'ACTIVE', ?)`,
      [newId('war'), orgId, params.branchId, customer.id, orderId, firstPair.frameProductId, now.slice(0, 10), endDate, now],
    );

    recordAudit({
      organizationId: orgId,
      branchId: params.branchId,
      userId: params.auth.userId,
      action: 'OPTICAL_MULTI_PAIR_ORDER_CREATED',
      entityType: 'OPTICAL_ORDER',
      entityId: orderId,
      details: { orderNumber, pairCount: resolvedPairs.length, totalAmount, jobNumbers, approver },
    });

    return {
      id: orderId,
      orderNumber,
      pairCount: resolvedPairs.length,
      totalAmount,
      paidAmount: totalTender,
      paymentStatus: payStatus,
      jobNumber: jobNumbers[0] ?? null,
      jobNumbers,
    };
  });
}

export function processOpticalReturnAtomic(params: {
  auth: AuthContext;
  orderId: string;
  productId?: string;
  qty: number;
  reason: string;
  inspectionNotes?: string;
  disposition: 'RESTOCK' | 'QUARANTINE' | 'REPAIR' | 'WRITE_OFF';
  refundAmount: number;
  refundMethod: 'CASH' | 'CARD' | 'TELEBIRR' | 'CREDIT_REVERSAL';
  registerId?: string;
}) {
  if (params.refundAmount > 0 && !params.auth.isSuperAdmin && !params.auth.permissions.includes('*') && !params.auth.permissions.includes('optical:refund_approve')) {
    throw new AppError(403, 'Refund approval permission (optical:refund_approve) required for monetary refunds', 'REFUND_APPROVAL_REQUIRED');
  }

  return withTransaction(() => {
    const orgId = params.auth.organizationId;
    const ord = queryOne<{
      id: string;
      branch_id: string;
      warehouse_id: string;
      customer_id: string;
      order_number: string;
      total_amount: number;
      paid_amount: number;
    }>(`SELECT id, branch_id, warehouse_id, customer_id, order_number, total_amount, paid_amount FROM optical_orders WHERE id = ? AND organization_id = ?`, [
      params.orderId,
      orgId,
    ]);
    if (!ord) throw new AppError(404, 'Optical order not found', 'NOT_FOUND');

    const now = nowIso();
    const returnNumber = nextDocNumber(orgId, ord.branch_id, 'ORET');
    const retId = newId('oret');

    if (params.disposition === 'RESTOCK' && params.productId) {
      const prod = queryOne<{ standard_cost: number }>(`SELECT standard_cost FROM products WHERE id = ? AND organization_id = ?`, [
        params.productId,
        orgId,
      ]);
      if (!prod) throw new AppError(404, 'Return product not found', 'NOT_FOUND');
      receiveStockAtomic({
        organizationId: orgId,
        branchId: ord.branch_id,
        warehouseId: ord.warehouse_id,
        txType: 'OPTICAL_RETURN_RESTOCK',
        referenceType: 'OPTICAL_RETURN',
        referenceId: retId,
        notes: `Controlled optical return restock ${returnNumber} (${ord.order_number})`,
        postedBy: params.auth.userId,
        items: [{ productId: params.productId, batchNumber: 'NON-BATCH', qty: params.qty, unitCost: prod.standard_cost }],
      });
    }

    execute(
      `INSERT INTO optical_returns
       (id, organization_id, branch_id, warehouse_id, order_id, return_number, product_id, qty, reason, inspection_notes, disposition, refund_amount, refund_method, approved_by, processed_by, processed_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        retId,
        orgId,
        ord.branch_id,
        ord.warehouse_id,
        ord.id,
        returnNumber,
        params.productId ?? null,
        params.qty,
        params.reason,
        params.inspectionNotes ?? null,
        params.disposition,
        params.refundAmount,
        params.refundMethod,
        params.auth.fullName,
        params.auth.userId,
        params.auth.fullName,
        now,
      ],
    );

    if (params.refundAmount > 0) {
      if (params.refundMethod === 'CREDIT_REVERSAL') {
        const cust = queryOne<{ id: string; patient_id: string | null; credit_balance: number }>(
          `SELECT id, patient_id, credit_balance FROM optical_customers WHERE id = ?`,
          [ord.customer_id],
        );
        if (cust) {
          const dec = Math.min(cust.credit_balance, params.refundAmount);
          execute(`UPDATE optical_customers SET credit_balance = MAX(0, credit_balance - ?) WHERE id = ?`, [dec, cust.id]);
          if (cust.patient_id) {
            execute(`UPDATE patients SET credit_balance = MAX(0, credit_balance - ?) WHERE id = ?`, [dec, cust.patient_id]);
          }
        }
      }

      if (params.registerId && params.refundMethod === 'CASH') {
        recordRegisterTender(params.registerId, [], params.refundAmount);
      }

      execute(
        `INSERT INTO optical_payments
         (id, organization_id, branch_id, order_id, register_id, payment_type, amount, payment_method, reference_number, received_by, received_by_name, paid_at)
         VALUES (?, ?, ?, ?, ?, 'REFUND', ?, ?, ?, ?, ?, ?)`,
        [
          newId('opay'),
          orgId,
          ord.branch_id,
          ord.id,
          params.registerId ?? null,
          -Number(params.refundAmount.toFixed(2)),
          params.refundMethod,
          returnNumber,
          params.auth.userId,
          params.auth.fullName,
          now,
        ],
      );

      execute(
        `UPDATE optical_orders
         SET paid_amount = MAX(0, paid_amount - ?),
             status = CASE WHEN ? >= total_amount - 0.01 THEN 'RETURNED' ELSE status END
         WHERE id = ?`,
        [params.refundAmount, params.refundAmount, ord.id],
      );

      const creditAcc = params.refundMethod === 'CASH' ? '1100' : params.refundMethod === 'CREDIT_REVERSAL' ? '1200' : '1120';
      postBalancedJournal({
        organizationId: orgId,
        branchId: ord.branch_id,
        sourceModule: 'OPTICAL_RETURN',
        sourceId: retId,
        description: `Optical Sales Return ${returnNumber} (${ord.order_number})`,
        postedBy: params.auth.userId,
        lines: [
          { accountCode: '4200', debit: Number(params.refundAmount.toFixed(2)), memo: `Return ${returnNumber}: ${params.disposition}` },
          { accountCode: creditAcc, credit: Number(params.refundAmount.toFixed(2)), memo: `Refund via ${params.refundMethod}` },
        ],
      });
    }

    recordAudit({
      organizationId: orgId,
      branchId: ord.branch_id,
      userId: params.auth.userId,
      action: 'OPTICAL_RETURN_PROCESSED',
      entityType: 'OPTICAL_RETURN',
      entityId: retId,
      details: { returnNumber, orderNumber: ord.order_number, disposition: params.disposition, refundAmount: params.refundAmount },
    });

    return { id: retId, returnNumber, disposition: params.disposition, refundAmount: params.refundAmount };
  });
}

export interface OpticalShiftSummaryRow {
  id: string;
  branch_id: string;
  branch_code: string;
  branch_name: string;
  warehouse_id: string;
  warehouse_code: string;
  warehouse_name: string;
  register_code: string;
  register_name: string;
  business_date: string;
  status: 'OPEN' | 'CLOSED';
  opened_by_name: string;
  opened_at: string;
  closed_by: string | null;
  closed_at: string | null;
  opening_float: number;
  cash_total: number;
  card_total: number;
  telebirr_total: number;
  mobile_total: number;
  insurance_total: number;
  credit_total: number;
  refund_total: number;
  non_cash_refund_total: number;
  credit_reversal_total: number;
  total_refunds: number;
  expected_cash: number;
  counted_cash: number | null;
  variance_amount: number | null;
  non_cash_collected: number;
  immediate_collected: number;
  gross_tendered: number;
  net_cash_collected: number;
  net_bank_digital_collected: number;
  net_shift_revenue: number;
  tx_count: number;
  order_count: number;
  refund_count: number;
  pos_sales_collected: number;
  deposit_collected: number;
  ar_settlement_collected: number;
  notes: string | null;
  reconciliation_status: 'OPEN_SHIFT' | 'BALANCED' | 'OVER' | 'SHORT';
}

export interface DailyOpticalReconciliationRow {
  business_date: string;
  branch_id: string;
  branch_code: string;
  branch_name: string;
  shift_count: number;
  open_shift_count: number;
  closed_shift_count: number;
  opening_float_total: number;
  cash_collected: number;
  card_collected: number;
  telebirr_collected: number;
  mobile_collected: number;
  insurance_collected: number;
  credit_charged: number;
  cash_refunds: number;
  non_cash_refunds: number;
  credit_reversals: number;
  total_refunds: number;
  expected_cash_total: number;
  counted_cash_total: number;
  cash_variance_total: number;
  net_cash_collected: number;
  net_non_cash_collected: number;
  net_collections_total: number;
  orders_count: number;
  gross_orders_billed: number;
  unassigned_register_amount: number;
  gl_posted_total: number | null;
  reconciliation_status: 'SHIFT_OPEN' | 'BALANCED' | 'VARIANCE_ALERT';
}

export interface OpticalReconciliationPaymentRow {
  id: string;
  order_id: string;
  order_number: string;
  customer_name: string;
  branch_id: string;
  branch_name: string;
  register_id: string | null;
  register_code: string | null;
  payment_type: string;
  payment_method: string;
  amount: number;
  reference_number: string | null;
  received_by_name: string | null;
  paid_at: string;
}

export interface OpticalShiftReconciliationResult {
  filters: {
    dateFrom: string;
    dateTo: string;
    branchId: string;
    warehouseId: string;
    registerId: string;
    status: 'ALL' | 'OPEN' | 'CLOSED';
  };
  shifts: OpticalShiftSummaryRow[];
  dailyReconciliations: DailyOpticalReconciliationRow[];
  paymentTransactions: OpticalReconciliationPaymentRow[];
  totals: {
    shiftCount: number;
    openShiftCount: number;
    closedShiftCount: number;
    openingFloat: number;
    cashCollected: number;
    cardCollected: number;
    telebirrCollected: number;
    mobileCollected: number;
    insuranceCollected: number;
    creditCharged: number;
    cashRefunds: number;
    nonCashRefunds: number;
    creditReversals: number;
    totalRefunds: number;
    expectedCash: number;
    countedCash: number;
    cashVariance: number;
    netCashCollected: number;
    netNonCashCollected: number;
    netCollections: number;
    grossOrdersBilled: number;
    ordersCount: number;
  };
  canViewFinanceGl: boolean;
}

const r2 = (n: number): number => Number((Number(n) || 0).toFixed(2));

export function getOpticalShiftReconciliationReport(
  auth: AuthContext,
  filters: {
    date?: string;
    dateFrom?: string;
    dateTo?: string;
    branchId?: string;
    warehouseId?: string;
    registerId?: string;
    status?: 'ALL' | 'OPEN' | 'CLOSED';
  } = {},
): OpticalShiftReconciliationResult {
  const orgId = auth.organizationId;
  const dateFrom = (filters.date || filters.dateFrom || '').trim();
  const dateTo = (filters.date || filters.dateTo || '').trim();
  const branchId = (filters.branchId || '').trim();
  const warehouseId = (filters.warehouseId || '').trim();
  const registerId = (filters.registerId || '').trim();
  const status: 'ALL' | 'OPEN' | 'CLOSED' =
    filters.status === 'OPEN' || filters.status === 'CLOSED' ? filters.status : 'ALL';

  const canViewFinanceGl = canViewOpticalCosts(auth);

  const rawRegisters = queryAll<{
    id: string;
    branch_id: string;
    branch_code: string;
    branch_name: string;
    warehouse_id: string;
    warehouse_code: string;
    warehouse_name: string;
    register_code: string;
    register_name: string;
    status: 'OPEN' | 'CLOSED';
    opened_by_name: string;
    opened_at: string;
    opening_float: number;
    cash_total: number;
    card_total: number;
    mobile_total: number;
    telebirr_total: number;
    insurance_total: number;
    credit_total: number;
    refund_total: number;
    closed_by: string | null;
    closed_at: string | null;
    counted_cash: number | null;
    variance_amount: number | null;
    notes: string | null;
  }>(
    `SELECT r.*, b.code AS branch_code, b.name AS branch_name, w.code AS warehouse_code, w.name AS warehouse_name
     FROM optical_cash_registers r
     JOIN branches b ON b.id = r.branch_id
     JOIN warehouses w ON w.id = r.warehouse_id
     WHERE r.organization_id = ?
     ORDER BY r.opened_at DESC`,
    [orgId],
  ).filter((r) => {
    if (!auth.isSuperAdmin && !auth.allowedWarehouseIds.includes(r.warehouse_id)) return false;
    if (branchId && r.branch_id !== branchId) return false;
    if (warehouseId && r.warehouse_id !== warehouseId) return false;
    if (registerId && r.id !== registerId) return false;
    if (status !== 'ALL' && r.status !== status) return false;
    const bDate = String(r.opened_at).slice(0, 10);
    if (dateFrom && bDate < dateFrom) return false;
    if (dateTo && bDate > dateTo) return false;
    return true;
  });

  const rawPayments = queryAll<{
    id: string;
    order_id: string;
    order_number: string;
    customer_name: string;
    branch_id: string;
    branch_name: string;
    warehouse_id: string;
    register_id: string | null;
    register_code: string | null;
    payment_type: string;
    payment_method: string;
    amount: number;
    reference_number: string | null;
    received_by_name: string | null;
    paid_at: string;
  }>(
    `SELECT p.id, p.order_id, o.order_number, o.customer_name_snapshot AS customer_name,
            p.branch_id, b.name AS branch_name, o.warehouse_id, p.register_id, r.register_code,
            p.payment_type, p.payment_method, p.amount, p.reference_number, p.received_by_name, p.paid_at
     FROM optical_payments p
     JOIN optical_orders o ON o.id = p.order_id
     JOIN branches b ON b.id = p.branch_id
     LEFT JOIN optical_cash_registers r ON r.id = p.register_id
     WHERE p.organization_id = ?
     ORDER BY p.paid_at DESC`,
    [orgId],
  ).filter((p) => {
    if (!auth.isSuperAdmin && !auth.allowedWarehouseIds.includes(p.warehouse_id)) return false;
    if (branchId && p.branch_id !== branchId) return false;
    if (warehouseId && p.warehouse_id !== warehouseId) return false;
    if (registerId && p.register_id !== registerId) return false;
    const pDate = String(p.paid_at).slice(0, 10);
    if (dateFrom && pDate < dateFrom) return false;
    if (dateTo && pDate > dateTo) return false;
    return true;
  });

  const rawOrders = queryAll<{
    id: string;
    branch_id: string;
    branch_code: string;
    branch_name: string;
    warehouse_id: string;
    register_id: string | null;
    total_amount: number;
    status: string;
    created_at: string;
  }>(
    `SELECT o.id, o.branch_id, b.code AS branch_code, b.name AS branch_name, o.warehouse_id,
            o.register_id, o.total_amount, o.status, o.created_at
     FROM optical_orders o
     JOIN branches b ON b.id = o.branch_id
     WHERE o.organization_id = ?`,
    [orgId],
  ).filter((o) => {
    if (!auth.isSuperAdmin && !auth.allowedWarehouseIds.includes(o.warehouse_id)) return false;
    if (branchId && o.branch_id !== branchId) return false;
    if (warehouseId && o.warehouse_id !== warehouseId) return false;
    if (registerId && o.register_id !== registerId) return false;
    const oDate = String(o.created_at).slice(0, 10);
    if (dateFrom && oDate < dateFrom) return false;
    if (dateTo && oDate > dateTo) return false;
    return true;
  });

  const shiftPayMap = new Map<string, typeof rawPayments>();
  for (const p of rawPayments) {
    if (!p.register_id) continue;
    const arr = shiftPayMap.get(p.register_id) || [];
    arr.push(p);
    shiftPayMap.set(p.register_id, arr);
  }

  const shifts: OpticalShiftSummaryRow[] = rawRegisters.map((r) => {
    const linked = shiftPayMap.get(r.id) || [];
    const positives = linked.filter((p) => p.payment_type !== 'REFUND' && p.amount > 0);
    const refunds = linked.filter((p) => p.payment_type === 'REFUND' || p.amount < 0);

    const nonCashRefund = r2(
      refunds
        .filter((p) => p.payment_method !== 'CASH' && p.payment_method !== 'CREDIT_REVERSAL')
        .reduce((s, p) => s + Math.abs(p.amount), 0),
    );
    const creditRev = r2(
      refunds
        .filter((p) => p.payment_method === 'CREDIT_REVERSAL')
        .reduce((s, p) => s + Math.abs(p.amount), 0),
    );

    const expectedCash = r2(r.opening_float + r.cash_total - r.refund_total);
    const nonCashCollected = r2(r.card_total + r.telebirr_total + r.mobile_total + r.insurance_total);
    const immediateCollected = r2(r.cash_total + nonCashCollected);
    const grossTendered = r2(immediateCollected + r.credit_total);
    const totalRefunds = r2(r.refund_total + nonCashRefund + creditRev);
    const netCashCollected = r2(r.cash_total - r.refund_total);
    const netBankDigitalCollected = r2(nonCashCollected - nonCashRefund);
    const netShiftRevenue = r2(grossTendered - totalRefunds);

    const variance =
      r.status === 'CLOSED'
        ? r.variance_amount !== null && r.variance_amount !== undefined
          ? r2(r.variance_amount)
          : r.counted_cash !== null && r.counted_cash !== undefined
            ? r2(r.counted_cash - expectedCash)
            : 0
        : null;

    let reconciliationStatus: OpticalShiftSummaryRow['reconciliation_status'] = 'OPEN_SHIFT';
    if (r.status === 'CLOSED') {
      if (Math.abs(variance ?? 0) < 0.01) reconciliationStatus = 'BALANCED';
      else if ((variance ?? 0) > 0) reconciliationStatus = 'OVER';
      else reconciliationStatus = 'SHORT';
    }

    return {
      id: r.id,
      branch_id: r.branch_id,
      branch_code: r.branch_code,
      branch_name: r.branch_name,
      warehouse_id: r.warehouse_id,
      warehouse_code: r.warehouse_code,
      warehouse_name: r.warehouse_name,
      register_code: r.register_code,
      register_name: r.register_name,
      business_date: String(r.opened_at).slice(0, 10),
      status: r.status,
      opened_by_name: r.opened_by_name,
      opened_at: r.opened_at,
      closed_by: r.closed_by,
      closed_at: r.closed_at,
      opening_float: r2(r.opening_float),
      cash_total: r2(r.cash_total),
      card_total: r2(r.card_total),
      telebirr_total: r2(r.telebirr_total),
      mobile_total: r2(r.mobile_total),
      insurance_total: r2(r.insurance_total),
      credit_total: r2(r.credit_total),
      refund_total: r2(r.refund_total),
      non_cash_refund_total: nonCashRefund,
      credit_reversal_total: creditRev,
      total_refunds: totalRefunds,
      expected_cash: expectedCash,
      counted_cash: r.counted_cash !== null && r.counted_cash !== undefined ? r2(r.counted_cash) : null,
      variance_amount: variance,
      non_cash_collected: nonCashCollected,
      immediate_collected: immediateCollected,
      gross_tendered: grossTendered,
      net_cash_collected: netCashCollected,
      net_bank_digital_collected: netBankDigitalCollected,
      net_shift_revenue: netShiftRevenue,
      tx_count: positives.length,
      order_count: new Set(positives.map((p) => p.order_id)).size,
      refund_count: refunds.length,
      pos_sales_collected: r2(positives.filter((p) => p.payment_type === 'POS_FULL').reduce((s, p) => s + p.amount, 0)),
      deposit_collected: r2(positives.filter((p) => p.payment_type === 'DEPOSIT').reduce((s, p) => s + p.amount, 0)),
      ar_settlement_collected: r2(
        positives.filter((p) => p.payment_type === 'PAYMENT' || p.payment_type === 'FINAL_SETTLEMENT').reduce((s, p) => s + p.amount, 0),
      ),
      notes: r.notes,
      reconciliation_status: reconciliationStatus,
    };
  });

  // Optional GL cross-check per date + branch for authorized finance/cost roles
  const glByKey = new Map<string, number>();
  if (canViewFinanceGl) {
    const glRows = queryAll<{ business_date: string; branch_id: string; net_gl: number }>(
      `SELECT substr(je.posted_at, 1, 10) AS business_date, je.branch_id,
              ROUND(SUM(CASE WHEN a.code IN ('1100', '1120') THEN jl.debit - jl.credit ELSE 0 END), 2) AS net_gl
       FROM journal_entries je
       JOIN journal_entry_lines jl ON jl.journal_entry_id = je.id
       JOIN chart_of_accounts a ON a.id = jl.account_id
       WHERE je.organization_id = ?
         AND je.source_module IN ('OPTICAL_SHOP', 'OPTICAL_PAYMENT', 'OPTICAL_RETURN')
       GROUP BY substr(je.posted_at, 1, 10), je.branch_id`,
      [orgId],
    );
    for (const g of glRows) {
      glByKey.set(`${g.business_date}__${g.branch_id}`, r2(g.net_gl));
    }
  }

  // Group daily reconciliations across shifts, payments, and orders by (business_date, branch_id)
  const dayBuckets = new Map<
    string,
    {
      business_date: string;
      branch_id: string;
      branch_code: string;
      branch_name: string;
      shifts: OpticalShiftSummaryRow[];
      payments: typeof rawPayments;
      orders: typeof rawOrders;
    }
  >();

  const branchMetaMap = new Map<string, { code: string; name: string }>();
  const orgBranches = queryAll<{ id: string; code: string; name: string }>(
    `SELECT id, code, name FROM branches WHERE organization_id = ?`,
    [orgId],
  );
  for (const b of orgBranches) branchMetaMap.set(b.id, { code: b.code, name: b.name });

  const ensureBucket = (bDate: string, bId: string) => {
    const key = `${bDate}__${bId}`;
    let b = dayBuckets.get(key);
    if (!b) {
      const meta = branchMetaMap.get(bId) || { code: 'BR', name: 'Branch' };
      b = {
        business_date: bDate,
        branch_id: bId,
        branch_code: meta.code,
        branch_name: meta.name,
        shifts: [],
        payments: [],
        orders: [],
      };
      dayBuckets.set(key, b);
    }
    return b;
  };

  for (const s of shifts) ensureBucket(s.business_date, s.branch_id).shifts.push(s);
  for (const p of rawPayments) ensureBucket(String(p.paid_at).slice(0, 10), p.branch_id).payments.push(p);
  for (const o of rawOrders) ensureBucket(String(o.created_at).slice(0, 10), o.branch_id).orders.push(o);

  const dailyReconciliations: DailyOpticalReconciliationRow[] = Array.from(dayBuckets.values())
    .sort((a, b) => (a.business_date === b.business_date ? a.branch_code.localeCompare(b.branch_code) : b.business_date.localeCompare(a.business_date)))
    .map((bucket) => {
      const posPay = bucket.payments.filter((p) => p.payment_type !== 'REFUND' && p.amount > 0);
      const refPay = bucket.payments.filter((p) => p.payment_type === 'REFUND' || p.amount < 0);

      // Prefer ledger payment events for the calendar day so cross-day payments or unassigned settlements reconcile accurately
      const sumMethod = (m: string) => r2(posPay.filter((p) => p.payment_method === m).reduce((s, p) => s + p.amount, 0));
      const cashCollected = bucket.payments.length > 0 ? sumMethod('CASH') : r2(bucket.shifts.reduce((s, sh) => s + sh.cash_total, 0));
      const cardCollected = bucket.payments.length > 0 ? sumMethod('CARD') : r2(bucket.shifts.reduce((s, sh) => s + sh.card_total, 0));
      const telebirrCollected = bucket.payments.length > 0 ? sumMethod('TELEBIRR') : r2(bucket.shifts.reduce((s, sh) => s + sh.telebirr_total, 0));
      const mobileCollected = bucket.payments.length > 0 ? sumMethod('MOBILE') : r2(bucket.shifts.reduce((s, sh) => s + sh.mobile_total, 0));
      const insuranceCollected = bucket.payments.length > 0 ? sumMethod('INSURANCE') : r2(bucket.shifts.reduce((s, sh) => s + sh.insurance_total, 0));
      const creditCharged = bucket.payments.length > 0 ? sumMethod('CREDIT') : r2(bucket.shifts.reduce((s, sh) => s + sh.credit_total, 0));

      const cashRefunds = r2(refPay.filter((p) => p.payment_method === 'CASH').reduce((s, p) => s + Math.abs(p.amount), 0));
      const nonCashRefunds = r2(
        refPay.filter((p) => p.payment_method !== 'CASH' && p.payment_method !== 'CREDIT_REVERSAL').reduce((s, p) => s + Math.abs(p.amount), 0),
      );
      const creditReversals = r2(refPay.filter((p) => p.payment_method === 'CREDIT_REVERSAL').reduce((s, p) => s + Math.abs(p.amount), 0));
      const totalRefunds = r2(cashRefunds + nonCashRefunds + creditReversals);

      const openingFloatTotal = r2(bucket.shifts.reduce((s, sh) => s + sh.opening_float, 0));
      const expectedCashTotal = r2(bucket.shifts.reduce((s, sh) => s + sh.expected_cash, 0));
      const countedCashTotal = r2(bucket.shifts.reduce((s, sh) => s + (sh.counted_cash ?? 0), 0));
      const cashVarianceTotal = r2(bucket.shifts.filter((sh) => sh.status === 'CLOSED').reduce((s, sh) => s + (sh.variance_amount ?? 0), 0));

      const netCashCollected = r2(cashCollected - cashRefunds);
      const netNonCashCollected = r2(cardCollected + telebirrCollected + mobileCollected + insuranceCollected - nonCashRefunds);
      const netCollectionsTotal = r2(netCashCollected + netNonCashCollected);

      const validOrders = bucket.orders.filter((o) => o.status !== 'RETURNED');
      const grossOrdersBilled = r2(validOrders.reduce((s, o) => s + o.total_amount, 0));
      const unassignedRegisterAmount = r2(
        posPay.filter((p) => !p.register_id && p.payment_method !== 'CREDIT').reduce((s, p) => s + p.amount, 0),
      );

      const openCount = bucket.shifts.filter((sh) => sh.status === 'OPEN').length;
      const closedCount = bucket.shifts.filter((sh) => sh.status === 'CLOSED').length;
      let reconciliationStatus: DailyOpticalReconciliationRow['reconciliation_status'] = 'BALANCED';
      if (openCount > 0) reconciliationStatus = 'SHIFT_OPEN';
      else if (Math.abs(cashVarianceTotal) >= 0.01) reconciliationStatus = 'VARIANCE_ALERT';

      return {
        business_date: bucket.business_date,
        branch_id: bucket.branch_id,
        branch_code: bucket.branch_code,
        branch_name: bucket.branch_name,
        shift_count: bucket.shifts.length,
        open_shift_count: openCount,
        closed_shift_count: closedCount,
        opening_float_total: openingFloatTotal,
        cash_collected: cashCollected,
        card_collected: cardCollected,
        telebirr_collected: telebirrCollected,
        mobile_collected: mobileCollected,
        insurance_collected: insuranceCollected,
        credit_charged: creditCharged,
        cash_refunds: cashRefunds,
        non_cash_refunds: nonCashRefunds,
        credit_reversals: creditReversals,
        total_refunds: totalRefunds,
        expected_cash_total: expectedCashTotal,
        counted_cash_total: countedCashTotal,
        cash_variance_total: cashVarianceTotal,
        net_cash_collected: netCashCollected,
        net_non_cash_collected: netNonCashCollected,
        net_collections_total: netCollectionsTotal,
        orders_count: bucket.orders.length,
        gross_orders_billed: grossOrdersBilled,
        unassigned_register_amount: unassignedRegisterAmount,
        gl_posted_total: canViewFinanceGl ? (glByKey.get(`${bucket.business_date}__${bucket.branch_id}`) ?? 0) : null,
        reconciliation_status: reconciliationStatus,
      };
    });

  const totals = {
    shiftCount: shifts.length,
    openShiftCount: shifts.filter((s) => s.status === 'OPEN').length,
    closedShiftCount: shifts.filter((s) => s.status === 'CLOSED').length,
    openingFloat: r2(shifts.reduce((s, sh) => s + sh.opening_float, 0)),
    cashCollected: r2(dailyReconciliations.reduce((s, d) => s + d.cash_collected, 0)),
    cardCollected: r2(dailyReconciliations.reduce((s, d) => s + d.card_collected, 0)),
    telebirrCollected: r2(dailyReconciliations.reduce((s, d) => s + d.telebirr_collected, 0)),
    mobileCollected: r2(dailyReconciliations.reduce((s, d) => s + d.mobile_collected, 0)),
    insuranceCollected: r2(dailyReconciliations.reduce((s, d) => s + d.insurance_collected, 0)),
    creditCharged: r2(dailyReconciliations.reduce((s, d) => s + d.credit_charged, 0)),
    cashRefunds: r2(dailyReconciliations.reduce((s, d) => s + d.cash_refunds, 0)),
    nonCashRefunds: r2(dailyReconciliations.reduce((s, d) => s + d.non_cash_refunds, 0)),
    creditReversals: r2(dailyReconciliations.reduce((s, d) => s + d.credit_reversals, 0)),
    totalRefunds: r2(dailyReconciliations.reduce((s, d) => s + d.total_refunds, 0)),
    expectedCash: r2(shifts.reduce((s, sh) => s + sh.expected_cash, 0)),
    countedCash: r2(shifts.reduce((s, sh) => s + (sh.counted_cash ?? 0), 0)),
    cashVariance: r2(shifts.filter((sh) => sh.status === 'CLOSED').reduce((s, sh) => s + (sh.variance_amount ?? 0), 0)),
    netCashCollected: r2(dailyReconciliations.reduce((s, d) => s + d.net_cash_collected, 0)),
    netNonCashCollected: r2(dailyReconciliations.reduce((s, d) => s + d.net_non_cash_collected, 0)),
    netCollections: r2(dailyReconciliations.reduce((s, d) => s + d.net_collections_total, 0)),
    grossOrdersBilled: r2(dailyReconciliations.reduce((s, d) => s + d.gross_orders_billed, 0)),
    ordersCount: dailyReconciliations.reduce((s, d) => s + d.orders_count, 0),
  };

  return {
    filters: { dateFrom, dateTo, branchId, warehouseId, registerId, status },
    shifts,
    dailyReconciliations,
    paymentTransactions: rawPayments.map((p) => ({
      id: p.id,
      order_id: p.order_id,
      order_number: p.order_number,
      customer_name: p.customer_name,
      branch_id: p.branch_id,
      branch_name: p.branch_name,
      register_id: p.register_id,
      register_code: p.register_code,
      payment_type: p.payment_type,
      payment_method: p.payment_method,
      amount: r2(p.amount),
      reference_number: p.reference_number,
      received_by_name: p.received_by_name,
      paid_at: p.paid_at,
    })),
    totals,
    canViewFinanceGl,
  };
}

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function formatOpticalReconciliationCsv(report: OpticalShiftReconciliationResult): string {
  const lines: string[] = [];
  lines.push(['SECTION', 'OPTICAL POS DAILY FINANCIAL RECONCILIATION SUMMARY'].map(escapeCsvCell).join(','));
  lines.push(
    [
      'Business Date',
      'Branch',
      'Shifts (Open/Closed)',
      'Opening Float',
      'Cash Collected',
      'Card Collected',
      'Telebirr Collected',
      'Mobile Collected',
      'Insurance Collected',
      'Credit Charged',
      'Cash Refunds',
      'Non-Cash Refunds',
      'Credit Reversals',
      'Expected Cash',
      'Counted Cash',
      'Cash Variance',
      'Net Collections',
      'Orders Count',
      'Gross Billed',
      'Status',
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  for (const d of report.dailyReconciliations) {
    lines.push(
      [
        d.business_date,
        `${d.branch_code} - ${d.branch_name}`,
        `${d.shift_count} (${d.open_shift_count}/${d.closed_shift_count})`,
        d.opening_float_total.toFixed(2),
        d.cash_collected.toFixed(2),
        d.card_collected.toFixed(2),
        d.telebirr_collected.toFixed(2),
        d.mobile_collected.toFixed(2),
        d.insurance_collected.toFixed(2),
        d.credit_charged.toFixed(2),
        d.cash_refunds.toFixed(2),
        d.non_cash_refunds.toFixed(2),
        d.credit_reversals.toFixed(2),
        d.expected_cash_total.toFixed(2),
        d.counted_cash_total.toFixed(2),
        d.cash_variance_total.toFixed(2),
        d.net_collections_total.toFixed(2),
        d.orders_count,
        d.gross_orders_billed.toFixed(2),
        d.reconciliation_status,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  lines.push('');
  lines.push(['SECTION', 'CASH REGISTER SHIFT Z-REPORTS'].map(escapeCsvCell).join(','));
  lines.push(
    [
      'Business Date',
      'Register Code',
      'Register Name',
      'Branch',
      'Shop / Warehouse',
      'Status',
      'Opened By',
      'Opened At',
      'Closed By',
      'Closed At',
      'Opening Float',
      'Cash Sales',
      'Card',
      'Telebirr',
      'Mobile',
      'Insurance',
      'Credit',
      'Cash Refunds',
      'Expected Cash',
      'Counted Cash',
      'Variance',
      'Net Shift Revenue',
      'Reconciliation Status',
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  for (const s of report.shifts) {
    lines.push(
      [
        s.business_date,
        s.register_code,
        s.register_name,
        s.branch_name,
        s.warehouse_name,
        s.status,
        s.opened_by_name,
        s.opened_at,
        s.closed_by ?? '',
        s.closed_at ?? '',
        s.opening_float.toFixed(2),
        s.cash_total.toFixed(2),
        s.card_total.toFixed(2),
        s.telebirr_total.toFixed(2),
        s.mobile_total.toFixed(2),
        s.insurance_total.toFixed(2),
        s.credit_total.toFixed(2),
        s.refund_total.toFixed(2),
        s.expected_cash.toFixed(2),
        s.counted_cash !== null ? s.counted_cash.toFixed(2) : '',
        s.variance_amount !== null ? s.variance_amount.toFixed(2) : '',
        s.net_shift_revenue.toFixed(2),
        s.reconciliation_status,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return `\uFEFF${lines.join('\n')}`;
}

