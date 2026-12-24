import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { initDatabase, closeDatabase, queryOne, queryAll, execute, newId, nowIso } from '../database/db.ts';
import {
  issueStockFEFOAtomic,
  receiveStockAtomic,
  releaseReservationAtomic,
  reserveStockFEFOAtomic,
  reverseStockTransactionAtomic,
} from '../modules/inventory/inventory.service.ts';
import { postBalancedJournal } from '../modules/finance/finance.service.ts';
import {
  createPharmacySaleAtomic,
  refundPharmacySaleAtomic,
  validatePrescriptionAtomic,
} from '../modules/pharmacy/pharmacy.service.ts';
import { seedOphthalmologyHospitalData, seedRolesForOrganization } from '../database/seedOphthalmology.ts';
import {
  checkoutOpticalPosAtomic,
  createMultiPairOrderAtomic,
  formatOpticalReconciliationCsv,
  getOpticalShiftReconciliationReport,
  processOpticalReturnAtomic,
} from '../modules/optical/optical.service.ts';
import { loadUserAuthContext, assertBranchAccess, assertWarehouseAccess } from '../middleware/auth.ts';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.ts';
import { createApp } from '../app.ts';
import { buildCanonicalPermissions, hasPermissionMatch, RBAC_ACTIONS, RBAC_MODULES } from '../modules/rbac/permissions.ts';
import {
  actOnDepartmentAdjustmentAtomic,
  assertClinicalDepartmentAccess,
  authorizeDeptTransferAtomic,
  consumeDepartmentStockAtomic,
  createDeptTransferAtomic,
  dispatchDeptTransferAtomic,
  getBatchTraceability,
  getDepartmentDashboardData,
  getEligibleWarehouseBatches,
  getUnifiedBatchExpiryRegistry,
  receiveDeptTransferAtomic,
  receiveFromMainWarehouseAtomic,
  reconcilePhysicalCountAtomic,
  recordDepartmentWastageAtomic,
  requestDepartmentAdjustmentAtomic,
  returnDeptStockToWarehouseAtomic,
  updateDepartmentMinMax,
} from '../modules/departments/departments.service.ts';

describe('OptiCare Eye Hospital ERP — Core Business Rules & Invariants', () => {
  let orgA = '';
  let orgB = '';
  let adminUserA = '';
  let mainBranchId = '';
  let northBranchId = '';
  let phmWhId = '';
  let medWhId = '';
  let latanoprostId = '';
  let moxiId = '';

  beforeAll(() => {
    initDatabase(':memory:');
    orgA = newId('org');
    orgB = newId('org');
    adminUserA = newId('usr');
    const now = nowIso();

    execute(
      `INSERT INTO organizations (id, code, name, currency, costing_method, status, created_at) VALUES (?, 'ORG-A', 'Metro Eye Hospital', 'USD', 'FEFO_WEIGHTED_AVG', 'ACTIVE', ?)`,
      [orgA, now],
    );
    execute(
      `INSERT INTO organizations (id, code, name, currency, costing_method, status, created_at) VALUES (?, 'ORG-B', 'Rival Clinic Group', 'USD', 'FEFO_WEIGHTED_AVG', 'ACTIVE', ?)`,
      [orgB, now],
    );
    seedRolesForOrganization(orgA);
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, 'admin@metroeye.org', 'Chief Admin', 'hashed', 'SUPER_ADMIN', 1, 'ACTIVE', ?)`,
      [adminUserA, orgA, now],
    );

    seedOphthalmologyHospitalData(orgA, adminUserA);

    mainBranchId = queryOne<{ id: string }>(`SELECT id FROM branches WHERE organization_id = ? AND code = 'HO-MAIN'`, [orgA])!.id;
    northBranchId = queryOne<{ id: string }>(`SELECT id FROM branches WHERE organization_id = ? AND code = 'BR-NORTH'`, [orgA])!.id;
    phmWhId = queryOne<{ id: string }>(`SELECT id FROM warehouses WHERE organization_id = ? AND code = 'HO-PHM'`, [orgA])!.id;
    medWhId = queryOne<{ id: string }>(`SELECT id FROM warehouses WHERE organization_id = ? AND code = 'HO-MED'`, [orgA])!.id;
    latanoprostId = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'RX-LATAN-25'`, [orgA])!.id;
    moxiId = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'RX-MOXI-5ML'`, [orgA])!.id;

    execute(
      `INSERT INTO branches (id, organization_id, code, name, is_head_office, doc_prefix, status, created_at) VALUES ('br_rival_1', ?, 'RIV-1', 'Rival Branch', 1, 'RV', 'ACTIVE', ?)`,
      [orgB, now],
    );
  });

  afterAll(() => {
    closeDatabase();
  });

  it('enforces multi-tenant isolation across organizations', () => {
    const ctx = loadUserAuthContext(adminUserA)!;
    expect(() => assertBranchAccess(ctx, mainBranchId)).not.toThrow();
    expect(() => assertBranchAccess(ctx, 'br_rival_1')).toThrow(/Cross-tenant/);
  });

  it('enforces branch and warehouse access restrictions for non-admin staff', () => {
    const staffId = newId('usr');
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, 'phm@metroeye.org', 'Staff Pharmacist', 'hashed', 'PHARMACIST', 0, 'ACTIVE', ?)`,
      [staffId, orgA, nowIso()],
    );
    execute(`INSERT INTO user_branch_access (user_id, branch_id) VALUES (?, ?)`, [staffId, mainBranchId]);
    execute(`INSERT INTO user_warehouse_access (user_id, warehouse_id) VALUES (?, ?)`, [staffId, phmWhId]);

    const staffCtx = loadUserAuthContext(staffId)!;
    expect(() => assertWarehouseAccess(staffCtx, phmWhId)).not.toThrow();
    expect(() => assertWarehouseAccess(staffCtx, medWhId)).toThrow(/Warehouse access not granted/);
    expect(() => assertBranchAccess(staffCtx, northBranchId)).toThrow(/Branch access not granted/);
  });

  it('selects earliest non-expired batch via FEFO and blocks expired stock', () => {
    // Seeded Latanoprost has: LAT-EXP-2025 (expired, qty 6), LAT-27A-01 (exp 2027-01-20, qty 25), LAT-28A-02 (exp 2028-04-30, qty 65)
    const iss = issueStockFEFOAtomic({
      organizationId: orgA,
      branchId: mainBranchId,
      warehouseId: phmWhId,
      txType: 'PHARMACY_SALE',
      postedBy: adminUserA,
      items: [{ productId: latanoprostId, qty: 10 }],
    });

    expect(iss.allocatedBatches.length).toBe(1);
    expect(iss.allocatedBatches[0].batchNumber).toBe('LAT-27A-01');

    // Trying to issue 85 units (total non-expired is 25 - 10 + 65 = 80, even though 6 expired exist!) must fail
    expect(() =>
      issueStockFEFOAtomic({
        organizationId: orgA,
        branchId: mainBranchId,
        warehouseId: phmWhId,
        txType: 'PHARMACY_SALE',
        postedBy: adminUserA,
        items: [{ productId: latanoprostId, qty: 85 }],
      }),
    ).toThrow(/Insufficient/);
  });

  it('supports immutable inventory reversals without deleting posted transactions', () => {
    const beforeBal = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [phmWhId, latanoprostId],
    )!.qty_on_hand;

    const rec = receiveStockAtomic({
      organizationId: orgA,
      branchId: mainBranchId,
      warehouseId: phmWhId,
      txType: 'GRN',
      postedBy: adminUserA,
      items: [{ productId: latanoprostId, batchNumber: 'LAT-NEW-99', expiryDate: '2029-01-01', qty: 20, unitCost: 11.0 }],
    });

    const afterRec = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [phmWhId, latanoprostId],
    )!.qty_on_hand;
    expect(afterRec).toBe(beforeBal + 20);

    reverseStockTransactionAtomic({
      organizationId: orgA,
      txId: rec.txId,
      reason: 'Incorrect batch entry',
      postedBy: adminUserA,
    });

    const afterRev = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [phmWhId, latanoprostId],
    )!.qty_on_hand;
    expect(afterRev).toBe(beforeBal);
  });

  it('enforces balanced double-entry accounting journals', () => {
    expect(() =>
      postBalancedJournal({
        organizationId: orgA,
        branchId: mainBranchId,
        sourceModule: 'TEST',
        description: 'Unbalanced test',
        postedBy: adminUserA,
        lines: [
          { accountCode: '1300', debit: 100 },
          { accountCode: '2100', credit: 90 },
        ],
      }),
    ).toThrow(/Unbalanced accounting journal/);

    const jeId = postBalancedJournal({
      organizationId: orgA,
      branchId: mainBranchId,
      sourceModule: 'TEST',
      description: 'Balanced test',
      postedBy: adminUserA,
      lines: [
        { accountCode: '1300', debit: 150 },
        { accountCode: '2100', credit: 150 },
      ],
    });
    const lines = queryAll<{ debit: number; credit: number }>(`SELECT debit, credit FROM journal_entry_lines WHERE journal_entry_id = ?`, [jeId]);
    expect(lines.reduce((s, l) => s + l.debit, 0)).toBe(150);
    expect(lines.reduce((s, l) => s + l.credit, 0)).toBe(150);
  });

  it('enforces Pharmacy POS Rx validation, FEFO reservation/release, cashbook & medication history', () => {
    const arthur = queryOne<{ id: string; mrn: string; full_name: string }>(
      `SELECT id, mrn, full_name FROM patients WHERE organization_id = ? AND card_barcode = 'CARD-8841'`,
      [orgA],
    )!;
    expect(arthur).toBeDefined();

    const pendingRx = queryOne<{ id: string; status: string }>(
      `SELECT id, status FROM pharmacy_prescriptions WHERE organization_id = ? AND patient_id = ?`,
      [orgA, arthur.id],
    )!;
    expect(pendingRx.status).toBe('PENDING');

    const rxMoxiItem = queryOne<{ id: string; qty_prescribed: number }>(
      `SELECT id, qty_prescribed FROM pharmacy_prescription_items WHERE prescription_id = ? AND product_id = ?`,
      [pendingRx.id, moxiId],
    )!;

    // 1. Dispensing against unvalidated PENDING Rx must fail
    expect(() =>
      createPharmacySaleAtomic({
        organizationId: orgA,
        branchId: mainBranchId,
        warehouseId: phmWhId,
        userId: adminUserA,
        pharmacistName: 'Dr. Nadia Kapoor',
        patientId: arthur.id,
        patientName: arthur.full_name,
        patientMrn: arthur.mrn,
        prescriptionId: pendingRx.id,
        visitType: 'OUTPATIENT',
        paymentMethod: 'CASH',
        amountTendered: 50,
        items: [{ productId: moxiId, qty: 1, prescriptionItemId: rxMoxiItem.id, eyeDesignation: 'OD' }],
      }),
    ).toThrow(/validated before dispensing/);

    // 2. Validate Rx
    const valRes = validatePrescriptionAtomic({
      organizationId: orgA,
      prescriptionId: pendingRx.id,
      validatedByUserId: adminUserA,
      validatedByName: 'Dr. Nadia Kapoor',
    });
    expect(valRes.status).toBe('VALIDATED');

    // 3. Reserve via FEFO, test release, then re-reserve and checkout
    const res1 = reserveStockFEFOAtomic({
      organizationId: orgA,
      branchId: mainBranchId,
      warehouseId: phmWhId,
      productId: moxiId,
      qty: 2,
      patientId: arthur.id,
      prescriptionId: pendingRx.id,
      reservedBy: adminUserA,
      reservedByName: 'Dr. Nadia Kapoor',
    });
    expect(res1[0].batchNumber).toBe('MOX-26A-11');

    const balWhileReserved = queryOne<{ qty_reserved: number }>(
      `SELECT qty_reserved FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [phmWhId, moxiId],
    )!;
    expect(balWhileReserved.qty_reserved).toBe(2);

    releaseReservationAtomic({ organizationId: orgA, reservationId: res1[0].id });
    const balAfterRelease = queryOne<{ qty_reserved: number }>(
      `SELECT qty_reserved FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [phmWhId, moxiId],
    )!;
    expect(balAfterRelease.qty_reserved).toBe(0);

    const res2 = reserveStockFEFOAtomic({
      organizationId: orgA,
      branchId: mainBranchId,
      warehouseId: phmWhId,
      productId: moxiId,
      qty: 2,
      patientId: arthur.id,
      prescriptionId: pendingRx.id,
      reservedBy: adminUserA,
      reservedByName: 'Dr. Nadia Kapoor',
    });

    const sale = createPharmacySaleAtomic({
      organizationId: orgA,
      branchId: mainBranchId,
      warehouseId: phmWhId,
      userId: adminUserA,
      pharmacistName: 'Dr. Nadia Kapoor',
      patientId: arthur.id,
      patientName: arthur.full_name,
      patientMrn: arthur.mrn,
      prescriptionId: pendingRx.id,
      visitType: 'OUTPATIENT',
      paymentMethod: 'CASH',
      amountTendered: 50,
      counselingNotes: 'Instill 1 drop OD QID',
      items: [
        {
          productId: moxiId,
          qty: 2,
          prescriptionItemId: rxMoxiItem.id,
          eyeDesignation: 'OD',
          dosageInstructions: '1 drop OD QID',
          reservationIds: res2.map((r) => r.id),
        },
      ],
    });

    expect(sale.totalAmount).toBe(36);
    expect(sale.changeDue).toBe(14);
    expect(sale.allocatedBatches[0].batchNumber).toBe('MOX-26A-11');

    // Reservation cleared & consumed
    const balPostSale = queryOne<{ qty_reserved: number }>(
      `SELECT qty_reserved FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [phmWhId, moxiId],
    )!;
    expect(balPostSale.qty_reserved).toBe(0);

    // Cashbook entry created
    const cb = queryOne<{ entry_type: string; cash_in: number }>(
      `SELECT entry_type, cash_in FROM pharmacy_cashbook_entries WHERE sale_id = ?`,
      [sale.id],
    )!;
    expect(cb.entry_type).toBe('RECEIPT');
    expect(cb.cash_in).toBe(36);

    // Rx status transitioned to PARTIALLY_DISPENSED (PRED still remaining)
    const rxAfter = queryOne<{ status: string }>(`SELECT status FROM pharmacy_prescriptions WHERE id = ?`, [pendingRx.id])!;
    expect(rxAfter.status).toBe('PARTIALLY_DISPENSED');
  });

  it('enforces authorized credit billing rules, posts AR ledger, and reverses cleanly on refund', () => {
    const elena = queryOne<{ id: string; mrn: string; full_name: string }>(
      `SELECT id, mrn, full_name FROM patients WHERE organization_id = ? AND card_barcode = 'CARD-3310'`,
      [orgA],
    )!;
    const arthur = queryOne<{ id: string; mrn: string; full_name: string }>(
      `SELECT id, mrn, full_name FROM patients WHERE organization_id = ? AND card_barcode = 'CARD-8841'`,
      [orgA],
    )!;

    // Missing credit approver rejected
    expect(() =>
      createPharmacySaleAtomic({
        organizationId: orgA,
        branchId: mainBranchId,
        warehouseId: phmWhId,
        userId: adminUserA,
        pharmacistName: 'Dr. Nadia Kapoor',
        patientId: arthur.id,
        patientName: arthur.full_name,
        visitType: 'OUTPATIENT',
        paymentMethod: 'CREDIT',
        items: [{ productId: moxiId, qty: 1 }],
      }),
    ).toThrow(/credit sign-off/i);

    // Unauthorized patient rejected
    expect(() =>
      createPharmacySaleAtomic({
        organizationId: orgA,
        branchId: mainBranchId,
        warehouseId: phmWhId,
        userId: adminUserA,
        pharmacistName: 'Dr. Nadia Kapoor',
        patientId: elena.id,
        patientName: elena.full_name,
        visitType: 'OUTPATIENT',
        paymentMethod: 'CREDIT',
        creditAuthorizedBy: 'Dr. Clara Mensah',
        items: [{ productId: moxiId, qty: 1 }],
      }),
    ).toThrow(/not authorized for credit/);

    // Authorized credit sale succeeds
    const creditSale = createPharmacySaleAtomic({
      organizationId: orgA,
      branchId: mainBranchId,
      warehouseId: phmWhId,
      userId: adminUserA,
      pharmacistName: 'Dr. Nadia Kapoor',
      patientId: arthur.id,
      patientName: arthur.full_name,
      patientMrn: arthur.mrn,
      visitType: 'OUTPATIENT',
      paymentMethod: 'CREDIT',
      creditAuthorizedBy: 'Dr. Clara Mensah',
      items: [{ productId: moxiId, qty: 1, eyeDesignation: 'OU' }],
    });
    expect(creditSale.totalAmount).toBe(18);

    const arthurAfterCharge = queryOne<{ credit_balance: number }>(`SELECT credit_balance FROM patients WHERE id = ?`, [arthur.id])!;
    expect(arthurAfterCharge.credit_balance).toBe(18);

    // Refund restores credit_balance and records cashbook CREDIT_REVERSAL
    const refund = refundPharmacySaleAtomic({
      organizationId: orgA,
      saleId: creditSale.id,
      userId: adminUserA,
      userName: 'Dr. Nadia Kapoor',
    });
    expect(refund.status).toBe('RETURNED');

    const arthurAfterRefund = queryOne<{ credit_balance: number }>(`SELECT credit_balance FROM patients WHERE id = ?`, [arthur.id])!;
    expect(arthurAfterRefund.credit_balance).toBe(0);

    const cbRev = queryOne<{ entry_type: string; cash_out: number }>(
      `SELECT entry_type, cash_out FROM pharmacy_cashbook_entries WHERE sale_id = ? AND entry_type = 'CREDIT_REVERSAL'`,
      [creditSale.id],
    )!;
    expect(cbRev.cash_out).toBe(18);
  });

  it('applies Pharmacy POS discountPercent & taxRate accurately with balanced GL and seeds therapeutic catalog items', () => {
    const para = queryOne<{ id: string; selling_price: number }>(
      `SELECT id, selling_price FROM products WHERE organization_id = ? AND sku = 'PHM-PARA-500'`,
      [orgA],
    );
    const oint = queryOne<{ id: string }>(
      `SELECT id FROM products WHERE organization_id = ? AND sku = 'PHM-ERY-OINT'`,
      [orgA],
    );
    expect(para).toBeTruthy();
    expect(oint).toBeTruthy();

    const discounted = createPharmacySaleAtomic({
      organizationId: orgA,
      branchId: mainBranchId,
      warehouseId: phmWhId,
      userId: adminUserA,
      pharmacistName: 'Dr. Nadia Kapoor',
      isWalkIn: true,
      patientName: 'Walk-In Discount Test',
      visitType: 'OUTPATIENT',
      paymentMethod: 'CARD',
      discountPercent: 10,
      taxRate: 15,
      items: [{ productId: para!.id, qty: 2, eyeDesignation: 'N/A' }],
    });

    const expectedSub = Number((para!.selling_price * 2).toFixed(2));
    const expectedDisc = Number((expectedSub * 0.1).toFixed(2));
    const expectedNet = Number((expectedSub - expectedDisc).toFixed(2));
    const expectedTax = Number((expectedNet * 0.15).toFixed(2));
    expect(discounted.subtotalAmount).toBe(expectedSub);
    expect(discounted.discountPercent).toBe(10);
    expect(discounted.discountAmount).toBe(expectedDisc);
    expect(discounted.taxRate).toBe(15);
    expect(discounted.taxAmount).toBe(expectedTax);
    expect(discounted.totalAmount).toBe(Number((expectedNet + expectedTax).toFixed(2)));

    const glSums = queryOne<{ total_dr: number; total_cr: number }>(
      `SELECT ROUND(SUM(jel.debit), 2) AS total_dr, ROUND(SUM(jel.credit), 2) AS total_cr
       FROM journal_entry_lines jel
       JOIN journal_entries je ON je.id = jel.journal_entry_id
       WHERE je.source_module = 'PHARMACY_POS' AND je.source_id = ?`,
      [discounted.id],
    )!;
    expect(glSums.total_dr).toBe(glSums.total_cr);
  });

  it('enforces Optical POS split Telebirr+Credit, >10% discount approval gate, register update & controlled restock return', () => {
    const optWhId = queryOne<{ id: string }>(`SELECT id FROM warehouses WHERE organization_id = ? AND code = 'HO-OPT'`, [orgA])!.id;
    const sunProd = queryOne<{ id: string; selling_price: number }>(`SELECT id, selling_price FROM products WHERE organization_id = ? AND sku = 'OPT-SUN-POL01'`, [orgA])!;
    const reg = queryOne<{ id: string; telebirr_total: number; credit_total: number }>(
      `SELECT id, telebirr_total, credit_total FROM optical_cash_registers WHERE organization_id = ? AND status = 'OPEN' LIMIT 1`,
      [orgA],
    )!;
    const arthurCust = queryOne<{ id: string; credit_balance: number }>(
      `SELECT id, credit_balance FROM optical_customers WHERE organization_id = ? AND patient_mrn = 'MRN-2026-8841'`,
      [orgA],
    )!;

    // Create limited cashier without optical:discount_approve
    const cashierId = newId('usr');
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, 'cashier@metroeye.org', 'Optical Cashier', 'hashed', 'OPTICAL_CASHIER', 0, 'ACTIVE', ?)`,
      [cashierId, orgA, nowIso()],
    );
    execute(`INSERT INTO user_branch_access (user_id, branch_id) VALUES (?, ?)`, [cashierId, mainBranchId]);
    execute(`INSERT INTO user_warehouse_access (user_id, warehouse_id) VALUES (?, ?)`, [cashierId, optWhId]);
    const cashierCtx = loadUserAuthContext(cashierId)!;

    const beforeStock = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [optWhId, sunProd.id],
    )!.qty_on_hand;

    // >10% discount without supervisor approval must be blocked for cashier
    expect(() =>
      checkoutOpticalPosAtomic({
        auth: cashierCtx,
        branchId: mainBranchId,
        warehouseId: optWhId,
        registerId: reg.id,
        customerId: arthurCust.id,
        discountAmount: 40, // > 10% of $169/$185
        items: [{ productId: sunProd.id, qty: 1 }],
        payments: [{ method: 'CASH', amount: 129 }],
      }),
    ).toThrow(/Discounts above 10%/);

    // Approved >10% discount with split Telebirr + Credit succeeds & updates register + stock
    const posSale = checkoutOpticalPosAtomic({
      auth: cashierCtx,
      branchId: mainBranchId,
      warehouseId: optWhId,
      registerId: reg.id,
      customerId: arthurCust.id,
      discountAmount: 29,
      discountApprovedBy: 'Julian Vance (Optical Mgr)',
      items: [{ productId: sunProd.id, qty: 1 }],
      payments: [
        { method: 'TELEBIRR', amount: 100, referenceNumber: 'TB-884920' },
        { method: 'CREDIT', amount: 40 },
      ],
    });
    expect(posSale.totalAmount).toBe(140); // Promo $169 - $29 discount
    expect(posSale.paidAmount).toBe(140);

    const afterStock = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [optWhId, sunProd.id],
    )!.qty_on_hand;
    expect(afterStock).toBe(beforeStock - 1);

    const regAfter = queryOne<{ telebirr_total: number; credit_total: number }>(
      `SELECT telebirr_total, credit_total FROM optical_cash_registers WHERE id = ?`,
      [reg.id],
    )!;
    expect(regAfter.telebirr_total).toBe(reg.telebirr_total + 100);
    expect(regAfter.credit_total).toBe(reg.credit_total + 40);

    // Admin controlled return RESTOCK restores inventory & reverses customer credit balance
    const adminCtx = loadUserAuthContext(adminUserA)!;
    const ret = processOpticalReturnAtomic({
      auth: adminCtx,
      orderId: posSale.id,
      productId: sunProd.id,
      qty: 1,
      reason: 'Customer switched to Rx polarized frame',
      disposition: 'RESTOCK',
      refundAmount: 40,
      refundMethod: 'CREDIT_REVERSAL',
      registerId: reg.id,
    });
    expect(ret.disposition).toBe('RESTOCK');

    const stockRestored = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [optWhId, sunProd.id],
    )!.qty_on_hand;
    expect(stockRestored).toBe(beforeStock);

    // Extra Optical POS frames & services seeded and taxRate 15% calculated cleanly
    const navyFrame = queryOne<{ id: string; selling_price: number }>(
      `SELECT id, selling_price FROM products WHERE organization_id = ? AND sku = 'OPT-FRM-NV03'`,
      [orgA],
    )!;
    const adjService = queryOne<{ id: string; selling_price: number }>(
      `SELECT id, selling_price FROM products WHERE organization_id = ? AND sku = 'OPT-SRV-ADJ'`,
      [orgA],
    )!;
    expect(navyFrame).toBeTruthy();
    expect(adjService).toBeTruthy();

    const expectedSub = navyFrame.selling_price + adjService.selling_price;
    const expectedTax = Number((expectedSub * 0.15).toFixed(2));
    const expectedTotal = Number((expectedSub + expectedTax).toFixed(2));

    const taxedSale = checkoutOpticalPosAtomic({
      auth: adminCtx,
      branchId: mainBranchId,
      warehouseId: optWhId,
      registerId: reg.id,
      discountAmount: 0,
      taxRate: 15,
      items: [
        { productId: navyFrame.id, qty: 1, notes: 'Navy Blue' },
        { productId: adjService.id, qty: 1, notes: 'Optical Service' },
      ],
      payments: [{ method: 'CARD', amount: expectedTotal, referenceNumber: 'CARD-TAX-15' }],
    });
    expect(taxedSale.taxRate).toBe(15);
    expect(taxedSale.taxAmount).toBe(expectedTax);
    expect(taxedSale.totalAmount).toBe(expectedTotal);

    const optGl = queryOne<{ dr: number; cr: number }>(
      `SELECT ROUND(SUM(jel.debit), 2) AS dr, ROUND(SUM(jel.credit), 2) AS cr
       FROM journal_entry_lines jel
       JOIN journal_entries je ON je.id = jel.journal_entry_id
       WHERE je.source_module = 'OPTICAL_SHOP' AND je.source_id = ?`,
      [taxedSale.id],
    )!;
    expect(optGl.dr).toBe(optGl.cr);
  });

  it('creates multi-pair custom Rx orders without double-deducting stock and enforces separate payment vs delivery', () => {
    const optWhId = queryOne<{ id: string }>(`SELECT id FROM warehouses WHERE organization_id = ? AND code = 'HO-OPT'`, [orgA])!.id;
    const labWhId = queryOne<{ id: string }>(`SELECT id FROM warehouses WHERE organization_id = ? AND code = 'HO-LAB'`, [orgA])!.id;
    const frmAc = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'OPT-FRM-AC02'`, [orgA])!;
    const lnsSv = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'OPT-LNS-SV167'`, [orgA])!;
    const arthurCust = queryOne<{ id: string }>(`SELECT id FROM optical_customers WHERE organization_id = ? AND patient_mrn = 'MRN-2026-8841'`, [orgA])!;
    const arthurRx = queryOne<{ id: string }>(`SELECT id FROM optical_prescriptions WHERE customer_id = ? LIMIT 1`, [arthurCust.id])!;
    const adminCtx = loadUserAuthContext(adminUserA)!;

    const labFrameBefore = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [labWhId, lnsSv.id],
    )!.qty_on_hand;

    const orderRes = createMultiPairOrderAtomic({
      auth: adminCtx,
      branchId: mainBranchId,
      warehouseId: optWhId,
      workshopWarehouseId: labWhId,
      customerId: arthurCust.id,
      orderDiscount: 0,
      additionalCharges: 15,
      sendToWorkshop: true,
      priority: 'HIGH',
      pairs: [
        {
          prescriptionId: arthurRx.id,
          frameProductId: frmAc.id,
          rightLensProductId: lnsSv.id,
          leftLensProductId: lnsSv.id,
          coatingCharge: 20,
          workshopCharge: 25,
          pairDiscount: 0,
        },
        {
          prescriptionId: arthurRx.id,
          frameProductId: frmAc.id,
          rightLensProductId: lnsSv.id,
          leftLensProductId: lnsSv.id,
          coatingCharge: 0,
          workshopCharge: 25,
          pairDiscount: 0,
        },
      ],
      payments: [{ method: 'CARD', amount: 300 }],
    });

    expect(orderRes.pairCount).toBe(2);
    expect(orderRes.jobNumbers.length).toBe(2);

    // Stock in workshop must NOT be deducted at order creation!
    const labStockAtOrder = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [labWhId, lnsSv.id],
    )!.qty_on_hand;
    expect(labStockAtOrder).toBe(labFrameBefore);

    // Order status must remain IN_WORKSHOP even when paid or partially paid (separate from delivery)
    const ordRow = queryOne<{ status: string; payment_status: string }>(
      `SELECT status, payment_status FROM optical_orders WHERE id = ?`,
      [orderRes.id],
    )!;
    expect(ordRow.status).toBe('IN_WORKSHOP');
    expect(ordRow.payment_status).toBe('PARTIAL');
  });

  it('enforces clinical department inventory scope, FEFO consumption, expired disposal, authorized transfers, adjustments, counts & returns', () => {
    const adminCtx = loadUserAuthContext(adminUserA)!;
    const catSuiteId = queryOne<{ id: string }>(`SELECT id FROM departments WHERE organization_id = ? AND code = 'OR-01'`, [orgA])!.id;
    const mainOtId = queryOne<{ id: string }>(`SELECT id FROM departments WHERE organization_id = ? AND code = 'OPD-01'`, [orgA])!.id;
    const iol21Id = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'IOL-SN60-210'`, [orgA])!.id;
    const ovdId = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'SURG-OVD-14'`, [orgA])!.id;

    // 1. Optical / Pharmacy departments excluded from clinical dept inventory module
    const fakeOptDeptId = newId('dept');
    execute(
      `INSERT INTO departments (id, organization_id, branch_id, code, name, dept_type, status) VALUES (?, ?, ?, 'OPT-EXCL', 'Test Optical Dept', 'OPTICAL', 'ACTIVE')`,
      [fakeOptDeptId, orgA, mainBranchId],
    );
    expect(() => assertClinicalDepartmentAccess(adminCtx, fakeOptDeptId)).toThrow(/dedicated modules/i);

    // 2. Receive from main warehouse propagates FEFO batches into dept sub-store
    const catBefore = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM department_stock_balances WHERE department_id = ? AND product_id = ?`,
      [catSuiteId, iol21Id],
    )!.qty_on_hand;
    const recRes = receiveFromMainWarehouseAtomic({
      auth: adminCtx,
      departmentId: catSuiteId,
      warehouseId: medWhId,
      notes: 'Afternoon phaco list stock',
      items: [{ productId: iol21Id, qty: 3 }],
    });
    expect(recRes.allocatedBatches[0].batchNumber).toBe('IOL-26A-01');
    const catAfterRec = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM department_stock_balances WHERE department_id = ? AND product_id = ?`,
      [catSuiteId, iol21Id],
    )!.qty_on_hand;
    expect(catAfterRec).toBe(catBefore + 3);

    // 3. Consumption uses FEFO earliest non-expired batch and blocks expired batch in OT-01
    const conRes = consumeDepartmentStockAtomic({
      auth: adminCtx,
      departmentId: catSuiteId,
      patientOrCaseRef: 'OT-CASE-2026-901',
      items: [{ productId: iol21Id, qty: 2 }],
    });
    expect(conRes.allocatedBatches[0].batchNumber).toBe('OR-IOL21-27A');

    // OR-01 has 2 expired OVD (OR-OVD-EXP25) + 4 valid OVD (OR-OVD-27C); consuming 5 must fail!
    expect(() =>
      consumeDepartmentStockAtomic({
        auth: adminCtx,
        departmentId: catSuiteId,
        patientOrCaseRef: 'OT-CASE-BLOCK',
        items: [{ productId: ovdId, qty: 5 }],
      }),
    ).toThrow(/non-expired FEFO/i);

    // 4. Write off expired batch in OR-01
    const wst = recordDepartmentWastageAtomic({
      auth: adminCtx,
      departmentId: catSuiteId,
      productId: ovdId,
      batchNumber: 'OR-OVD-EXP25',
      wastageType: 'EXPIRED',
      qty: 2,
      reason: 'Expired batch removed on cycle inspection',
    });
    expect(wst.totalCost).toBeGreaterThan(0);

    // 5. Dept-to-Dept Transfer enforces authorization before dispatch
    const dtrf = createDeptTransferAtomic({
      auth: adminCtx,
      fromDepartmentId: catSuiteId,
      toDepartmentId: mainOtId,
      notes: 'Transfer spare IOLs to Main OT',
      items: [{ productId: iol21Id, qty: 2 }],
    });
    expect(() => dispatchDeptTransferAtomic({ auth: adminCtx, transferId: dtrf.id })).toThrow(/AUTHORIZED before dispatch/);

    authorizeDeptTransferAtomic({ auth: adminCtx, transferId: dtrf.id, action: 'APPROVE' });
    const disp = dispatchDeptTransferAtomic({ auth: adminCtx, transferId: dtrf.id });
    expect(disp.status).toBe('IN_TRANSIT');

    const rcv = receiveDeptTransferAtomic({ auth: adminCtx, transferId: dtrf.id });
    expect(rcv.status).toBe('RECEIVED');

    // 6. Stock adjustment remains PENDING_APPROVAL until approved
    const preAdjBal = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM department_stock_balances WHERE department_id = ? AND product_id = ?`,
      [catSuiteId, iol21Id],
    )!.qty_on_hand;
    const adj = requestDepartmentAdjustmentAtomic({
      auth: adminCtx,
      departmentId: catSuiteId,
      productId: iol21Id,
      batchNumber: 'OR-IOL21-28B',
      adjustmentType: 'DECREASE',
      qty: 1,
      reason: 'Package crushed in theatre cabinet',
    });
    const whilePendingBal = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM department_stock_balances WHERE department_id = ? AND product_id = ?`,
      [catSuiteId, iol21Id],
    )!.qty_on_hand;
    expect(whilePendingBal).toBe(preAdjBal);

    actOnDepartmentAdjustmentAtomic({ auth: adminCtx, adjustmentId: adj.id, action: 'APPROVE' });
    const postAdjBal = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM department_stock_balances WHERE department_id = ? AND product_id = ?`,
      [catSuiteId, iol21Id],
    )!.qty_on_hand;
    expect(postAdjBal).toBe(preAdjBal - 1);

    // 7. Min/Max update triggers reorder alert on dashboard
    updateDepartmentMinMax({
      auth: adminCtx,
      departmentId: catSuiteId,
      productId: iol21Id,
      minStock: 20,
      maxStock: 40,
      reorderQty: 15,
    });
    const dash = getDepartmentDashboardData(adminCtx, { departmentId: catSuiteId });
    expect(dash.reorderAlerts.some((a) => a.product_id === iol21Id)).toBe(true);

    // 8. Return unused non-expired batch to main warehouse restores warehouse stock
    const whBeforeRet = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [medWhId, iol21Id],
    )!.qty_on_hand;
    returnDeptStockToWarehouseAtomic({
      auth: adminCtx,
      departmentId: catSuiteId,
      warehouseId: medWhId,
      productId: iol21Id,
      batchNumber: 'IOL-26A-01',
      qty: 1,
      reason: 'Excess IOL returned unopened',
    });
    const whAfterRet = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [medWhId, iol21Id],
    )!.qty_on_hand;
    expect(whAfterRet).toBe(whBeforeRet + 1);

    // 9. Physical stock count reconciliation updates batch qty and posts PHYSICAL_COUNT_ADJ
    const batchBeforeCnt = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM department_stock_batches WHERE department_id = ? AND product_id = ? AND batch_number = 'OR-IOL21-28B'`,
      [catSuiteId, iol21Id],
    )!.qty_on_hand;
    const cnt = reconcilePhysicalCountAtomic({
      auth: adminCtx,
      departmentId: catSuiteId,
      notes: 'Weekly surgical cabinet audit',
      items: [{ productId: iol21Id, batchNumber: 'OR-IOL21-28B', countedQty: batchBeforeCnt + 1 }],
    });
    expect(cnt.varianceLinesCount).toBe(1);
    const batchAfterCnt = queryOne<{ qty_on_hand: number }>(
      `SELECT qty_on_hand FROM department_stock_batches WHERE department_id = ? AND product_id = ? AND batch_number = 'OR-IOL21-28B'`,
      [catSuiteId, iol21Id],
    )!.qty_on_hand;
    expect(batchAfterCnt).toBe(batchBeforeCnt + 1);
  });

  it('computes daily optical POS shift summaries, cash drawer variances, financial reconciliations & formula-safe CSV exports', () => {
    const adminCtx = loadUserAuthContext(adminUserA)!;
    const optWhId = queryOne<{ id: string }>(`SELECT id FROM warehouses WHERE organization_id = ? AND code = 'HO-OPT'`, [orgA])!.id;
    const reg = queryOne<{ id: string; opening_float: number; cash_total: number; refund_total: number }>(
      `SELECT id, opening_float, cash_total, refund_total FROM optical_cash_registers WHERE organization_id = ? AND status = 'OPEN' LIMIT 1`,
      [orgA],
    )!;
    const sunProd = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'OPT-SUN-POL01'`, [orgA])!;
    const arthurCust = queryOne<{ id: string }>(`SELECT id FROM optical_customers WHERE organization_id = ? AND patient_mrn = 'MRN-2026-8841'`, [orgA])!;

    // Cash POS checkout on the open register + cash refund
    const cashSale = checkoutOpticalPosAtomic({
      auth: adminCtx,
      branchId: mainBranchId,
      warehouseId: optWhId,
      registerId: reg.id,
      customerId: arthurCust.id,
      discountAmount: 0,
      items: [{ productId: sunProd.id, qty: 1 }],
      payments: [{ method: 'CASH', amount: 169 }],
    });

    processOpticalReturnAtomic({
      auth: adminCtx,
      orderId: cashSale.id,
      productId: sunProd.id,
      qty: 1,
      reason: 'Size adjustment cash refund',
      disposition: 'RESTOCK',
      refundAmount: 19,
      refundMethod: 'CASH',
      registerId: reg.id,
    });

    // Close the register with -$2.00 short variance
    const regUpdated = queryOne<{ opening_float: number; cash_total: number; refund_total: number }>(
      `SELECT opening_float, cash_total, refund_total FROM optical_cash_registers WHERE id = ?`,
      [reg.id],
    )!;
    const expectedCash = Number((regUpdated.opening_float + regUpdated.cash_total - regUpdated.refund_total).toFixed(2));
    const countedCash = Number((expectedCash - 2).toFixed(2));
    execute(
      `UPDATE optical_cash_registers
       SET status = 'CLOSED', closed_by = 'Dr. Nadia Kapoor', closed_at = ?, counted_cash = ?, variance_amount = -2
       WHERE id = ?`,
      [nowIso(), countedCash, reg.id],
    );

    const today = nowIso().slice(0, 10);
    const report = getOpticalShiftReconciliationReport(adminCtx, { date: today, branchId: mainBranchId });

    const shift = report.shifts.find((s) => s.id === reg.id)!;
    expect(shift).toBeDefined();
    expect(shift.status).toBe('CLOSED');
    expect(shift.expected_cash).toBe(expectedCash);
    expect(shift.counted_cash).toBe(countedCash);
    expect(shift.variance_amount).toBe(-2);
    expect(shift.reconciliation_status).toBe('SHORT');

    expect(report.dailyReconciliations.length).toBeGreaterThanOrEqual(1);
    const dayRow = report.dailyReconciliations[0];
    expect(dayRow.cash_collected).toBeGreaterThanOrEqual(169);
    expect(dayRow.cash_refunds).toBeGreaterThanOrEqual(19);
    expect(dayRow.cash_variance_total).toBe(-2);
    expect(dayRow.reconciliation_status).toBe('VARIANCE_ALERT');

    // CSV output includes UTF-8 BOM, daily reconciliation section, and register Z-report section
    const csv = formatOpticalReconciliationCsv(report);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('OPTICAL POS DAILY FINANCIAL RECONCILIATION SUMMARY');
    expect(csv).toContain('CASH REGISTER SHIFT Z-REPORTS');
    expect(csv).toContain(shift.register_code);
  });

  it('tracks batches & expiry windows across all hospital stores and clinical departments with lot traceability and multi-batch transfer preservation', () => {
    const adminCtx = loadUserAuthContext(adminUserA)!;
    const catSuiteId = queryOne<{ id: string }>(`SELECT id FROM departments WHERE organization_id = ? AND code = 'OR-01'`, [orgA])!.id;
    const retinaDeptId = queryOne<{ id: string }>(`SELECT id FROM departments WHERE organization_id = ? AND code = 'OPD-01'`, [orgA])!.id;
    const ovdId = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'SURG-OVD-14'`, [orgA])!.id;

    // 1. Unified Cross-Store & Department Batch & Expiry Registry spans both CLINICAL DEPARTMENTS and HOSPITAL STORES
    const allRegistry = getUnifiedBatchExpiryRegistry(adminCtx, { scope: 'ALL' });
    const locationKinds = new Set(allRegistry.batches.map((b) => b.location_kind));
    expect(locationKinds.has('DEPARTMENT')).toBe(true);
    expect(locationKinds.has('WAREHOUSE')).toBe(true);

    // Covers multiple hospital store types (Medical, Pharmacy, Optical, etc.) and excludes Optical/Pharmacy from DEPARTMENT kind
    const whTypes = new Set(allRegistry.batches.filter((b) => b.location_kind === 'WAREHOUSE').map((b) => b.location_type));
    expect(whTypes.size).toBeGreaterThanOrEqual(2);
    const deptTypes = new Set(allRegistry.batches.filter((b) => b.location_kind === 'DEPARTMENT').map((b) => b.location_type));
    expect(deptTypes.has('OPTICAL')).toBe(false);
    expect(deptTypes.has('PHARMACY')).toBe(false);

    // 2. Expiry window buckets (EXPIRED, EXPIRING_30D/SOON, VALID, NON_EXPIRING)
    const exp20d = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const exp75d = new Date(Date.now() + 75 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const exp400d = new Date(Date.now() + 400 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    receiveStockAtomic({
      organizationId: orgA,
      branchId: mainBranchId,
      warehouseId: medWhId,
      txType: 'ADJUSTMENT_IN',
      notes: 'Seed multiple expiry horizon batches for traceability test',
      postedBy: adminUserA,
      items: [
        { productId: ovdId, batchNumber: 'OVD-SOON-20D', expiryDate: exp20d, qty: 3, unitCost: 14 },
        { productId: ovdId, batchNumber: 'OVD-MID-75D', expiryDate: exp75d, qty: 3, unitCost: 14 },
        { productId: ovdId, batchNumber: 'OVD-FAR-400D', expiryDate: exp400d, qty: 4, unitCost: 14 },
      ],
    });

    const expiring30 = getUnifiedBatchExpiryRegistry(adminCtx, { scope: 'STORES', expiryStatus: 'EXPIRING_30D' });
    expect(expiring30.batches.some((b) => b.batch_number === 'OVD-SOON-20D')).toBe(true);

    const expiringSoon = getUnifiedBatchExpiryRegistry(adminCtx, { scope: 'STORES', expiryStatus: 'EXPIRING_SOON' });
    expect(expiringSoon.batches.some((b) => b.batch_number === 'OVD-MID-75D')).toBe(true);

    // 3. Explicit preferredBatchId selection when receiving from warehouse into a department
    const eligibleWhBatches = getEligibleWarehouseBatches(adminCtx, medWhId, ovdId);
    const farBatch = eligibleWhBatches.batches.find((b) => b.batch_number === 'OVD-FAR-400D')!;
    expect(farBatch).toBeDefined();

    receiveFromMainWarehouseAtomic({
      auth: adminCtx,
      departmentId: catSuiteId,
      warehouseId: medWhId,
      notes: 'Targeted receipt of long-dated lot',
      items: [{ productId: ovdId, qty: 2, preferredBatchId: farBatch.id }],
    });

    // Also receive the 20D and 75D lots into Cataract Suite so we can test multi-batch split transfer
    const soonBatch = eligibleWhBatches.batches.find((b) => b.batch_number === 'OVD-SOON-20D')!;
    const midBatch = eligibleWhBatches.batches.find((b) => b.batch_number === 'OVD-MID-75D')!;
    receiveFromMainWarehouseAtomic({
      auth: adminCtx,
      departmentId: catSuiteId,
      warehouseId: medWhId,
      items: [
        { productId: ovdId, qty: 2, preferredBatchId: soonBatch.id },
        { productId: ovdId, qty: 2, preferredBatchId: midBatch.id },
      ],
    });

    // 4. Multi-batch FEFO split preservation across Dept-to-Dept transfer
    const multiTrf = createDeptTransferAtomic({
      auth: adminCtx,
      fromDepartmentId: catSuiteId,
      toDepartmentId: retinaDeptId,
      notes: 'Multi-lot OVD transfer',
      items: [{ productId: ovdId, qty: 4 }],
    });
    authorizeDeptTransferAtomic({ auth: adminCtx, transferId: multiTrf.id, action: 'APPROVE' });
    dispatchDeptTransferAtomic({ auth: adminCtx, transferId: multiTrf.id });
    receiveDeptTransferAtomic({ auth: adminCtx, transferId: multiTrf.id });

    const trfItems = queryAll<{ batch_number: string; expiry_date: string | null; qty_received: number }>(
      `SELECT batch_number, expiry_date, qty_received FROM department_transfer_items WHERE transfer_id = ?`,
      [multiTrf.id],
    );
    expect(trfItems.length).toBeGreaterThanOrEqual(2);
    expect(trfItems.every((i) => i.expiry_date !== null && i.qty_received > 0)).toBe(true);

    // 5. Physical stock count records newly discovered unlisted shelf batch with expiry date
    reconcilePhysicalCountAtomic({
      auth: adminCtx,
      departmentId: retinaDeptId,
      notes: 'Cycle count found unlisted lot',
      items: [{ productId: ovdId, batchNumber: 'OVD-SHELF-NEW', expiryDate: exp400d, countedQty: 2 }],
    });
    const shelfBatch = queryOne<{ qty_on_hand: number; expiry_date: string | null }>(
      `SELECT qty_on_hand, expiry_date FROM department_stock_batches WHERE department_id = ? AND product_id = ? AND batch_number = 'OVD-SHELF-NEW'`,
      [retinaDeptId, ovdId],
    )!;
    expect(shelfBatch.qty_on_hand).toBe(2);
    expect(shelfBatch.expiry_date).toBe(exp400d);

    // 6. Lot traceability across warehouse & department ledgers
    const trace = getBatchTraceability(adminCtx, 'OVD-FAR-400D', ovdId);
    expect(trace.warehouseBalances.some((w) => w.warehouse_id === medWhId)).toBe(true);
    expect(trace.departmentBalances.some((d) => d.department_id === catSuiteId)).toBe(true);
    expect(trace.warehouseMovements.length).toBeGreaterThanOrEqual(1);
    expect(trace.departmentMovements.length).toBeGreaterThanOrEqual(1);

    // 7. RBAC enforcement on restricted branch/warehouse user
    const restrictedUserId = newId('usr');
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, 'north.nurse@opticare.test', 'North Branch Nurse', 'hash', 'PHARMACIST', 0, 'ACTIVE', ?)`,
      [restrictedUserId, orgA, nowIso()],
    );
    execute(`INSERT INTO user_branch_access (user_id, branch_id) VALUES (?, ?)`, [restrictedUserId, northBranchId]);
    const restrictedCtx = loadUserAuthContext(restrictedUserId)!;
    expect(() => getUnifiedBatchExpiryRegistry(restrictedCtx, { branchId: mainBranchId })).toThrow();
    const northScoped = getUnifiedBatchExpiryRegistry(restrictedCtx, { scope: 'ALL' });
    expect(northScoped.batches.every((b) => b.branch_id === northBranchId)).toBe(true);
  });

  it('enforces Company Settings validation, rejects SVG logos, and logs sanitized audit events', async () => {
    const app = createApp();
    const server = app.listen(0);
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const adminToken = jwt.sign({ sub: adminUserA, orgId: orgA, type: 'access' }, env.jwtAccessSecret, { expiresIn: '10m' });

    try {
      // 1x1 valid PNG base64
      const validPng =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

      // Reject SVG logo (XSS vector)
      const svgRes = await fetch(`${baseUrl}/api/org/company-settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          name: 'Metro Eye Hospital',
          currency: 'ETB',
          costingMethod: 'FEFO_WEIGHTED_AVG',
          logoDataUrl: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
        }),
      });
      expect(svgRes.status).toBe(400);

      // Update with valid company fields + PNG logo
      const okRes = await fetch(`${baseUrl}/api/org/company-settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          name: 'Metro Eye Hospital Ltd',
          currency: 'ETB',
          costingMethod: 'FEFO_WEIGHTED_AVG',
          tin: '0099887766',
          vatNumber: 'VAT-445566',
          phone: '+251115550000',
          email: 'billing@metroeye.org',
          website: 'https://metroeye.org',
          address: 'Bole Road, Addis Ababa',
          logoDataUrl: validPng,
        }),
      });
      expect(okRes.status).toBe(200);
      const okData = (await okRes.json()) as { organization: Record<string, unknown> };
      expect(okData.organization.name).toBe('Metro Eye Hospital Ltd');
      expect(okData.organization.currency).toBe('ETB');
      expect(okData.organization.tin).toBe('0099887766');
      expect(okData.organization.vat_number).toBe('VAT-445566');
      expect(okData.organization.website).toBe('https://metroeye.org');
      expect(okData.organization.logo_data_url).toBe(validPng);

      // Verify audit log records change without dumping raw base64 logo
      const audit = queryOne<{ details_json: string }>(
        `SELECT details_json FROM audit_logs WHERE organization_id = ? AND action = 'COMPANY_SETTINGS_UPDATED' ORDER BY created_at DESC LIMIT 1`,
        [orgA],
      )!;
      expect(audit.details_json).toContain('logoUpdated');
      expect(audit.details_json).not.toContain('iVBORw0KGgo');
    } finally {
      server.close();
    }
  });

  it('supports 20x13 RBAC catalog, role lifecycle protection, multi-role union, and immediate API enforcement', async () => {
    expect(RBAC_MODULES.length).toBe(20);
    expect(RBAC_ACTIONS.length).toBe(13);
    expect(buildCanonicalPermissions().length).toBe(260);
    expect(hasPermissionMatch(['company_settings:update'], 'org:write')).toBe(true);
    expect(hasPermissionMatch(['inventory:read'], 'company_settings:update')).toBe(false);

    const app = createApp();
    const server = app.listen(0);
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const adminTokenA = jwt.sign({ sub: adminUserA, orgId: orgA, type: 'access' }, env.jwtAccessSecret, { expiresIn: '10m' });

    // Create Org B admin for tenant isolation check
    const orgB = newId('org');
    const adminUserB = newId('usr');
    execute(
      `INSERT INTO organizations (id, code, name, currency, costing_method, status, created_at)
       VALUES (?, 'TENANT-B', 'Second Eye Clinic', 'USD', 'FIFO', 'ACTIVE', ?)`,
      [orgB, nowIso()],
    );
    seedRolesForOrganization(orgB);
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, 'admin@tenantb.test', 'Tenant B Admin', 'hash', 'SUPER_ADMIN', 1, 'ACTIVE', ?)`,
      [adminUserB, orgB, nowIso()],
    );
    const adminTokenB = jwt.sign({ sub: adminUserB, orgId: orgB, type: 'access' }, env.jwtAccessSecret, { expiresIn: '10m' });

    try {
      // 1. Verify catalog endpoint
      const catRes = await fetch(`${baseUrl}/api/rbac/catalog`, {
        headers: { Authorization: `Bearer ${adminTokenA}` },
      });
      expect(catRes.status).toBe(200);
      const catData = (await catRes.json()) as { totalPermissions: number };
      expect(catData.totalPermissions).toBe(260);

      // 2. Create custom role
      const createRes = await fetch(`${baseUrl}/api/rbac/roles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTokenA}` },
        body: JSON.stringify({
          code: 'COMPANY_EDITOR',
          name: 'Company Settings Editor',
          description: 'Can edit company settings only',
          permissions: ['company_settings:read', 'company_settings:update'],
        }),
      });
      expect(createRes.status).toBe(201);
      const createdRole = (await createRes.json()) as { id: string; code: string };

      // 3. Tenant B cannot modify Org A's role
      const crossTenantRes = await fetch(`${baseUrl}/api/rbac/roles/${createdRole.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTokenB}` },
        body: JSON.stringify({ name: 'Hijacked', permissions: [] }),
      });
      expect(crossTenantRes.status).toBe(404);

      // 4. System-critical role cannot be deleted
      const superRole = queryOne<{ id: string }>(`SELECT id FROM roles WHERE organization_id = ? AND code = 'SUPER_ADMIN'`, [orgA])!;
      const delSysRes = await fetch(`${baseUrl}/api/rbac/roles/${superRole.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminTokenA}` },
      });
      expect(delSysRes.status).toBe(400);

      // 5. Create low-privilege staff member & verify denied access to company settings update
      const staffRes = await fetch(`${baseUrl}/api/auth/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTokenA}` },
        body: JSON.stringify({
          fullName: 'Test Staff Member',
          email: 'rbac.staff@metroeye.org',
          password: 'Password123!',
          roleCode: 'QC_INSPECTOR',
        }),
      });
      expect(staffRes.status).toBe(201);
      const staffUser = (await staffRes.json()) as { id: string };
      const staffToken = jwt.sign({ sub: staffUser.id, orgId: orgA, type: 'access' }, env.jwtAccessSecret, { expiresIn: '10m' });

      const deniedRes = await fetch(`${baseUrl}/api/org/company-settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({ name: 'Unauthorized Change', currency: 'ETB', costingMethod: 'FEFO_WEIGHTED_AVG' }),
      });
      expect(deniedRes.status).toBe(403);

      // 6. Multi-role assignment grants union of permissions immediately without re-login
      const qcRole = queryOne<{ id: string }>(`SELECT id FROM roles WHERE organization_id = ? AND code = 'QC_INSPECTOR'`, [orgA])!;
      const assignRes = await fetch(`${baseUrl}/api/rbac/users/${staffUser.id}/roles`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTokenA}` },
        body: JSON.stringify({ roleIds: [qcRole.id, createdRole.id] }),
      });
      expect(assignRes.status).toBe(200);

      const allowedNowRes = await fetch(`${baseUrl}/api/org/company-settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({ name: 'Authorized Via Multi-Role', currency: 'ETB', costingMethod: 'FEFO_WEIGHTED_AVG' }),
      });
      expect(allowedNowRes.status).toBe(200);

      // 7. Editing a role's permissions immediately updates access for all assigned users without re-login
      const revokePermRes = await fetch(`${baseUrl}/api/rbac/roles/${createdRole.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTokenA}` },
        body: JSON.stringify({
          name: 'Company Settings Viewer',
          description: 'Read only now',
          permissions: ['company_settings:read'],
        }),
      });
      expect(revokePermRes.status).toBe(200);
      const revokeData = (await revokePermRes.json()) as { affectedUserCount: number };
      expect(revokeData.affectedUserCount).toBe(1);

      const revokedUpdateRes = await fetch(`${baseUrl}/api/org/company-settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({ name: 'Should Fail Immediately', currency: 'ETB', costingMethod: 'FEFO_WEIGHTED_AVG' }),
      });
      expect(revokedUpdateRes.status).toBe(403);

      // Re-grant permission and confirm immediate restoration without re-login
      const regrantRes = await fetch(`${baseUrl}/api/rbac/roles/${createdRole.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTokenA}` },
        body: JSON.stringify({
          name: 'Company Settings Editor',
          description: 'Restored update right',
          permissions: ['company_settings:read', 'company_settings:update'],
        }),
      });
      expect(regrantRes.status).toBe(200);

      const restoredRes = await fetch(`${baseUrl}/api/org/company-settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({ name: 'Restored Immediately', currency: 'ETB', costingMethod: 'FEFO_WEIGHTED_AVG' }),
      });
      expect(restoredRes.status).toBe(200);

      // 8. Access control: users without roles:* cannot create/edit/delete roles (even if they hold users:write)
      const userMgrRoleRes = await fetch(`${baseUrl}/api/rbac/roles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTokenA}` },
        body: JSON.stringify({
          code: 'HR_CLERK',
          name: 'HR Clerk',
          permissions: ['users:read', 'users:write'],
        }),
      });
      expect(userMgrRoleRes.status).toBe(201);
      const hrRole = (await userMgrRoleRes.json()) as { id: string };
      const hrUserRes = await fetch(`${baseUrl}/api/auth/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTokenA}` },
        body: JSON.stringify({
          fullName: 'HR Staff',
          email: 'hr.clerk@metroeye.org',
          password: 'Password123!',
          roleIds: [hrRole.id],
        }),
      });
      expect(hrUserRes.status).toBe(201);
      const hrUser = (await hrUserRes.json()) as { id: string };
      const hrToken = jwt.sign({ sub: hrUser.id, orgId: orgA, type: 'access' }, env.jwtAccessSecret, { expiresIn: '10m' });

      expect(
        (
          await fetch(`${baseUrl}/api/rbac/roles`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hrToken}` },
            body: JSON.stringify({ code: 'ROGUE', name: 'Rogue Role', permissions: ['finance:manage'] }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await fetch(`${baseUrl}/api/rbac/roles/${createdRole.id}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${hrToken}` },
          })
        ).status,
      ).toBe(403);

      // 9. Delegated role manager cannot escalate privileges or self-delete their own role
      const delegatedRoleRes = await fetch(`${baseUrl}/api/rbac/roles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTokenA}` },
        body: JSON.stringify({
          code: 'ROLE_DELEGATE',
          name: 'Role Delegate',
          permissions: ['roles:read', 'roles:create', 'roles:update', 'roles:delete'],
        }),
      });
      expect(delegatedRoleRes.status).toBe(201);
      const delegatedRole = (await delegatedRoleRes.json()) as { id: string };
      const delegateUserRes = await fetch(`${baseUrl}/api/auth/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTokenA}` },
        body: JSON.stringify({
          fullName: 'Delegate User',
          email: 'delegate@metroeye.org',
          password: 'Password123!',
          roleIds: [delegatedRole.id],
        }),
      });
      const delegateUser = (await delegateUserRes.json()) as { id: string };
      const delegateToken = jwt.sign({ sub: delegateUser.id, orgId: orgA, type: 'access' }, env.jwtAccessSecret, { expiresIn: '10m' });

      const escRes = await fetch(`${baseUrl}/api/rbac/roles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${delegateToken}` },
        body: JSON.stringify({ code: 'ESCALATED', name: 'Escalated Role', permissions: ['finance:manage'] }),
      });
      expect(escRes.status).toBe(403);

      const selfDelRes = await fetch(`${baseUrl}/api/rbac/roles/${delegatedRole.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${delegateToken}` },
      });
      expect(selfDelRes.status).toBe(400);

      // 10. Deleting a custom role atomically deletes all assigned users, clears linked refs, invalidates sessions, and leaves zero orphans
      const deptA = queryOne<{ id: string }>(`SELECT id FROM departments WHERE organization_id = ? LIMIT 1`, [orgA])!;
      execute(`UPDATE departments SET head_user_id = ? WHERE id = ?`, [staffUser.id, deptA.id]);

      const delCascadeRes = await fetch(`${baseUrl}/api/rbac/roles/${createdRole.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminTokenA}` },
      });
      expect(delCascadeRes.status).toBe(200);
      const delCascadeData = (await delCascadeRes.json()) as { ok: boolean; deletedUserCount: number };
      expect(delCascadeData.ok).toBe(true);
      expect(delCascadeData.deletedUserCount).toBe(1);

      // Role, user, role mappings, and department head soft reference are all cleaned up atomically
      expect(queryOne(`SELECT id FROM roles WHERE id = ?`, [createdRole.id])).toBeUndefined();
      expect(queryOne(`SELECT id FROM users WHERE id = ?`, [staffUser.id])).toBeUndefined();
      expect(queryOne(`SELECT user_id FROM user_roles WHERE user_id = ? OR role_id = ?`, [staffUser.id, createdRole.id])).toBeUndefined();
      expect(queryOne(`SELECT permission_code FROM role_permissions WHERE role_id = ?`, [createdRole.id])).toBeUndefined();
      expect(queryOne<{ head_user_id: string | null }>(`SELECT head_user_id FROM departments WHERE id = ?`, [deptA.id])?.head_user_id).toBeNull();

      // Deleted user's existing JWT is rejected immediately
      const deletedUserRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      expect(deletedUserRes.status).toBe(401);

      // Verify SQLite foreign key integrity has zero violations
      const fkViolations = queryAll(`PRAGMA foreign_key_check`);
      expect(fkViolations).toHaveLength(0);
    } finally {
      server.close();
    }
  });
});


