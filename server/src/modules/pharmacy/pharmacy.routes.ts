import { Router } from 'express';
import { z } from 'zod';
import { execute, newId, nextDocNumber, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { seedPharmacyClinicalData } from '../../database/seedOphthalmology.ts';
import { assertBranchAccess, assertWarehouseAccess, requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { releaseReservationAtomic, reserveStockFEFOAtomic } from '../inventory/inventory.service.ts';
import { createPharmacySaleAtomic, refundPharmacySaleAtomic, validatePrescriptionAtomic } from './pharmacy.service.ts';

const router = Router();
router.use(requireAuth);

function getUserDisplayName(userId: string): string {
  const row = queryOne<{ full_name: string }>(`SELECT full_name FROM users WHERE id = ?`, [userId]);
  return row?.full_name || 'Pharmacist';
}

router.get('/overview', requirePermission('pharmacy:read'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    seedPharmacyClinicalData(orgId);

    const warehouseId = String(req.query.warehouseId || '').trim();
    if (warehouseId) assertWarehouseAccess(req.auth!, warehouseId);

    const sales = queryAll(
      `SELECT ps.*, w.name AS warehouse_name, b.name AS branch_name, COALESCE(ps.dispensed_by_name, u.full_name) AS pharmacist_name
       FROM pharmacy_sales ps
       JOIN warehouses w ON w.id = ps.warehouse_id
       JOIN branches b ON b.id = ps.branch_id
       LEFT JOIN users u ON u.id = ps.dispensed_by
       WHERE ps.organization_id = ? ${warehouseId ? 'AND ps.warehouse_id = ?' : ''}
       ORDER BY ps.created_at DESC LIMIT 80`,
      warehouseId ? [orgId, warehouseId] : [orgId],
    ).filter((s: Record<string, unknown>) => req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(s.warehouse_id)));

    const saleItems = queryAll(
      `SELECT psi.*, p.name AS product_name, p.sku, p.issue_uom
       FROM pharmacy_sale_items psi
       JOIN products p ON p.id = psi.product_id
       JOIN pharmacy_sales ps ON ps.id = psi.sale_id
       WHERE ps.organization_id = ?`,
      [orgId],
    );

    const reconciliation = queryAll(
      `SELECT ps.payment_method, COUNT(*) AS tx_count, SUM(ps.total_amount) AS gross_amount
       FROM pharmacy_sales ps
       WHERE ps.organization_id = ? AND ps.status = 'COMPLETED'
       ${warehouseId ? 'AND ps.warehouse_id = ?' : ''}
       GROUP BY ps.payment_method`,
      warehouseId ? [orgId, warehouseId] : [orgId],
    );

    const cashbook = queryAll(
      `SELECT ce.*, w.name AS warehouse_name
       FROM pharmacy_cashbook_entries ce
       JOIN warehouses w ON w.id = ce.warehouse_id
       WHERE ce.organization_id = ? ${warehouseId ? 'AND ce.warehouse_id = ?' : ''}
       ORDER BY ce.created_at DESC LIMIT 100`,
      warehouseId ? [orgId, warehouseId] : [orgId],
    ).filter((c: Record<string, unknown>) => req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(c.warehouse_id)));

    const activeReservations = queryAll(
      `SELECT r.*, p.name AS product_name, p.sku
       FROM pharmacy_reservations r
       JOIN products p ON p.id = r.product_id
       WHERE r.organization_id = ? AND r.status = 'ACTIVE'
       ${warehouseId ? 'AND r.warehouse_id = ?' : ''}
       ORDER BY r.created_at DESC`,
      warehouseId ? [orgId, warehouseId] : [orgId],
    ).filter((r: Record<string, unknown>) => req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(r.warehouse_id)));

    res.json({ sales, saleItems, reconciliation, cashbook, activeReservations });
  } catch (err) {
    next(err);
  }
});

// 1. Patient Identification (search by MRN, name, phone, or card barcode scan)
router.get('/patients', requirePermission('pharmacy:read'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    seedPharmacyClinicalData(orgId);
    const q = String(req.query.q || '').trim();
    const like = `%${q}%`;

    const patients = q
      ? queryAll(
          `SELECT * FROM patients
           WHERE organization_id = ? AND status = 'ACTIVE'
             AND (UPPER(mrn) = UPPER(?) OR UPPER(card_barcode) = UPPER(?) OR full_name LIKE ? OR phone LIKE ? OR mrn LIKE ? OR card_barcode LIKE ?)
           ORDER BY CASE WHEN UPPER(card_barcode) = UPPER(?) OR UPPER(mrn) = UPPER(?) THEN 0 ELSE 1 END, full_name ASC
           LIMIT 30`,
          [orgId, q, q, like, like, like, like, q, q],
        )
      : queryAll(
          `SELECT * FROM patients WHERE organization_id = ? AND status = 'ACTIVE' ORDER BY created_at DESC LIMIT 30`,
          [orgId],
        );

    res.json({ patients });
  } catch (err) {
    next(err);
  }
});

const patientCreateSchema = z.object({
  branchId: z.string().min(3),
  mrn: z.string().min(3).optional(),
  cardBarcode: z.string().min(3).optional(),
  fullName: z.string().min(2),
  phone: z.string().min(4),
  dateOfBirth: z.string().optional(),
  allergies: z.string().optional(),
  insuranceProvider: z.string().optional(),
  insurancePolicyNo: z.string().optional(),
  creditAuthorized: z.boolean().default(false),
  creditLimit: z.number().min(0).default(0),
});

router.post('/patients', requirePermission('pharmacy:write'), (req, res, next) => {
  try {
    const body = patientCreateSchema.parse(req.body);
    assertBranchAccess(req.auth!, body.branchId);
    const orgId = req.auth!.organizationId;
    const id = newId('pat');
    const mrn = body.mrn?.trim() || nextDocNumber(orgId, body.branchId, 'MRN');
    const cardBarcode = body.cardBarcode?.trim() || `CARD-${mrn.slice(-4)}`;
    const now = nowIso();

    execute(
      `INSERT INTO patients (id, organization_id, branch_id, mrn, card_barcode, full_name, phone, date_of_birth, allergies, insurance_provider, insurance_policy_no, credit_authorized, credit_limit, credit_balance, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'ACTIVE', ?)`,
      [
        id,
        orgId,
        body.branchId,
        mrn,
        cardBarcode,
        body.fullName.trim(),
        body.phone.trim(),
        body.dateOfBirth ?? null,
        body.allergies ?? 'None reported',
        body.insuranceProvider ?? null,
        body.insurancePolicyNo ?? null,
        body.creditAuthorized ? 1 : 0,
        body.creditLimit,
        now,
      ],
    );

    const patient = queryOne(`SELECT * FROM patients WHERE id = ?`, [id]);
    res.status(201).json({ patient });
  } catch (err) {
    next(err);
  }
});

// Patient Medication History (Step 6)
router.get('/patients/:id/history', requirePermission('pharmacy:read'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const patient = queryOne<{ id: string; full_name: string; mrn: string; allergies: string | null }>(
      `SELECT id, full_name, mrn, allergies FROM patients WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!patient) throw new AppError(404, 'Patient not found', 'NOT_FOUND');

    const history = queryAll(
      `SELECT psi.id, psi.sale_id, ps.sale_number, ps.created_at AS dispensed_at, ps.visit_type,
              ps.prescriber_name, ps.payment_method, ps.status AS sale_status,
              COALESCE(ps.dispensed_by_name, u.full_name) AS pharmacist_name,
              w.name AS warehouse_name,
              p.name AS product_name, p.generic_name, p.sku,
              psi.eye_designation, psi.dosage_instructions, psi.batch_number, psi.expiry_date,
              psi.qty, psi.qty_returned, psi.unit_price, psi.line_total, ps.counseling_notes
       FROM pharmacy_sale_items psi
       JOIN pharmacy_sales ps ON ps.id = psi.sale_id
       JOIN products p ON p.id = psi.product_id
       JOIN warehouses w ON w.id = ps.warehouse_id
       LEFT JOIN users u ON u.id = ps.dispensed_by
       WHERE ps.organization_id = ? AND (ps.patient_id = ? OR ps.patient_mrn = ?)
       ORDER BY ps.created_at DESC LIMIT 100`,
      [orgId, patient.id, patient.mrn],
    );

    res.json({ patient, history });
  } catch (err) {
    next(err);
  }
});

// 2. Prescription Retrieval & Validation
router.get('/prescriptions', requirePermission('pharmacy:read'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    seedPharmacyClinicalData(orgId);
    const patientId = String(req.query.patientId || '').trim();
    const mrn = String(req.query.mrn || '').trim();
    const status = String(req.query.status || '').trim();
    const q = String(req.query.q || '').trim();

    const conditions = ['rx.organization_id = ?'];
    const params: Array<string> = [orgId];

    if (patientId) {
      conditions.push('rx.patient_id = ?');
      params.push(patientId);
    }
    if (mrn) {
      conditions.push('UPPER(rx.patient_mrn) = UPPER(?)');
      params.push(mrn);
    }
    if (status) {
      conditions.push('rx.status = ?');
      params.push(status);
    }
    if (q) {
      conditions.push('(rx.rx_number LIKE ? OR rx.patient_name LIKE ? OR rx.patient_mrn LIKE ? OR rx.prescriber_name LIKE ?)');
      const like = `%${q}%`;
      params.push(like, like, like, like);
    }

    const prescriptions = queryAll<Record<string, unknown>>(
      `SELECT rx.*, b.name AS branch_name
       FROM pharmacy_prescriptions rx
       JOIN branches b ON b.id = rx.branch_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY CASE WHEN rx.status IN ('PENDING', 'VALIDATED', 'PARTIALLY_DISPENSED') THEN 0 ELSE 1 END, rx.created_at DESC
       LIMIT 60`,
      params,
    );

    const rxIds = prescriptions.map((r) => String(r.id));
    let itemsByRx: Record<string, Array<Record<string, unknown>>> = {};
    if (rxIds.length > 0) {
      const allItems = queryAll<Record<string, unknown>>(
        `SELECT rxi.*, p.name AS product_name, p.generic_name, p.sku, p.barcode, p.selling_price, p.issue_uom
         FROM pharmacy_prescription_items rxi
         JOIN products p ON p.id = rxi.product_id
         JOIN pharmacy_prescriptions rx ON rx.id = rxi.prescription_id
         WHERE rx.organization_id = ?`,
        [orgId],
      );
      itemsByRx = allItems.reduce<Record<string, Array<Record<string, unknown>>>>((acc, item) => {
        const key = String(item.prescription_id);
        if (!acc[key]) acc[key] = [];
        acc[key].push(item);
        return acc;
      }, {});
    }

    res.json({
      prescriptions: prescriptions.map((rx) => ({
        ...rx,
        items: itemsByRx[String(rx.id)] || [],
      })),
    });
  } catch (err) {
    next(err);
  }
});

const createRxSchema = z.object({
  branchId: z.string().min(3),
  patientId: z.string().min(3).optional(),
  patientName: z.string().min(2),
  patientMrn: z.string().optional(),
  visitType: z.enum(['OUTPATIENT', 'INPATIENT']).default('OUTPATIENT'),
  prescriberName: z.string().min(2),
  prescriberLicense: z.string().min(2),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(3),
        eyeDesignation: z.enum(['OD', 'OS', 'OU', 'N/A']).default('OU'),
        dosageInstructions: z.string().min(3),
        qtyPrescribed: z.number().positive(),
      }),
    )
    .min(1),
});

router.post('/prescriptions', requirePermission('pharmacy:write'), (req, res, next) => {
  try {
    const body = createRxSchema.parse(req.body);
    assertBranchAccess(req.auth!, body.branchId);
    const orgId = req.auth!.organizationId;
    const rxId = newId('prx');
    const rxNumber = nextDocNumber(orgId, body.branchId, 'PRX');
    const now = nowIso();
    const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    withTransaction(() => {
      execute(
        `INSERT INTO pharmacy_prescriptions (id, organization_id, branch_id, rx_number, patient_id, patient_name, patient_mrn, visit_type, prescriber_name, prescriber_license, prescriber_verified, prescribed_at, expires_at, status, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'PENDING', ?, ?)`,
        [
          rxId,
          orgId,
          body.branchId,
          rxNumber,
          body.patientId ?? null,
          body.patientName.trim(),
          body.patientMrn?.trim() ?? null,
          body.visitType,
          body.prescriberName.trim(),
          body.prescriberLicense.trim(),
          now,
          expiresAt,
          body.notes ?? null,
          now,
        ],
      );

      for (const item of body.items) {
        const prod = queryOne(`SELECT id FROM products WHERE id = ? AND organization_id = ?`, [item.productId, orgId]);
        if (!prod) throw new AppError(404, 'Prescribed medicine not found in catalog', 'NOT_FOUND');
        execute(
          `INSERT INTO pharmacy_prescription_items (id, prescription_id, product_id, eye_designation, dosage_instructions, qty_prescribed, qty_dispensed, validated)
           VALUES (?, ?, ?, ?, ?, ?, 0, 0)`,
          [newId('prxi'), rxId, item.productId, item.eyeDesignation, item.dosageInstructions.trim(), item.qtyPrescribed],
        );
      }
    });

    res.status(201).json({ id: rxId, rxNumber });
  } catch (err) {
    next(err);
  }
});

const validateRxSchema = z.object({
  prescriberLicense: z.string().min(2).optional(),
  notes: z.string().optional(),
  itemUpdates: z
    .array(
      z.object({
        itemId: z.string().min(3),
        eyeDesignation: z.enum(['OD', 'OS', 'OU', 'N/A']).optional(),
        dosageInstructions: z.string().min(2).optional(),
        qtyPrescribed: z.number().positive().optional(),
        validated: z.boolean().optional(),
      }),
    )
    .optional(),
});

router.post('/prescriptions/:id/validate', requirePermission('pharmacy:write'), (req, res, next) => {
  try {
    const body = validateRxSchema.parse(req.body || {});
    const result = validatePrescriptionAtomic({
      organizationId: req.auth!.organizationId,
      prescriptionId: String(req.params.id),
      validatedByUserId: req.auth!.userId,
      validatedByName: getUserDisplayName(req.auth!.userId),
      prescriberLicense: body.prescriberLicense,
      notes: body.notes,
      itemUpdates: body.itemUpdates,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// 3. Medicine Selection & Live Batch/Expiry Lookup
router.get('/medicines', requirePermission('pharmacy:read'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    seedPharmacyClinicalData(orgId);
    const warehouseId = String(req.query.warehouseId || '').trim();
    if (!warehouseId) throw new AppError(400, 'warehouseId query parameter is required', 'MISSING_WAREHOUSE');
    assertWarehouseAccess(req.auth!, warehouseId);

    const q = String(req.query.q || '').trim();
    const like = `%${q}%`;
    const today = nowIso().slice(0, 10);

    const products = queryAll<{
      id: string;
      product_code: string;
      sku: string;
      barcode: string | null;
      name: string;
      generic_name: string | null;
      manufacturer: string | null;
      brand: string | null;
      issue_uom: string;
      selling_price: number;
      storage_condition: string | null;
      image_url: string | null;
      category_domain: string;
      category_name: string;
      qty_on_hand: number | null;
      qty_reserved: number | null;
    }>(
      `SELECT p.id, p.product_code, p.sku, p.barcode, p.name, p.generic_name, p.manufacturer, p.brand, p.issue_uom,
              p.selling_price, p.storage_condition, p.image_url, COALESCE(p.item_domain, pc.domain) AS category_domain, pc.name AS category_name,
              COALESCE(sb.qty_on_hand, 0) AS qty_on_hand, COALESCE(sb.qty_reserved, 0) AS qty_reserved
       FROM products p
       JOIN product_categories pc ON pc.id = p.category_id
       LEFT JOIN stock_balances sb ON sb.product_id = p.id AND sb.warehouse_id = ?
       WHERE p.organization_id = ? AND p.status = 'ACTIVE'
         AND COALESCE(p.item_domain, pc.domain) IN ('PHARMACEUTICAL', 'OPTICAL_CONTACT')
         ${
           q
             ? `AND (UPPER(p.barcode) = UPPER(?) OR UPPER(p.sku) = UPPER(?) OR p.name LIKE ? OR p.generic_name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?
                 OR EXISTS (
                   SELECT 1 FROM product_batches pb2
                   WHERE pb2.product_id = p.id AND pb2.warehouse_id = ? AND pb2.organization_id = ? AND pb2.qty_on_hand > 0 AND pb2.batch_number LIKE ?
                 ))`
             : ''
         }
       ORDER BY CASE WHEN UPPER(p.barcode) = UPPER(?) OR UPPER(p.sku) = UPPER(?) THEN 0 ELSE 1 END, p.name ASC`,
      q ? [warehouseId, orgId, q, q, like, like, like, like, warehouseId, orgId, like, q, q] : [warehouseId, orgId, '', ''],
    );

    const batches = queryAll<{
      id: string;
      product_id: string;
      batch_number: string;
      expiry_date: string | null;
      qty_on_hand: number;
      qty_reserved: number;
      location_code: string | null;
      unit_cost: number;
    }>(
      `SELECT id, product_id, batch_number, expiry_date, qty_on_hand, qty_reserved, location_code, unit_cost
       FROM product_batches
       WHERE organization_id = ? AND warehouse_id = ? AND qty_on_hand > 0
       ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date ASC, received_at ASC`,
      [orgId, warehouseId],
    );

    const batchesByProduct = batches.reduce<Record<string, Array<Record<string, unknown>>>>((acc, b) => {
      const isExpired = Boolean(b.expiry_date && b.expiry_date.slice(0, 10) < today);
      const qtyAvailable = Math.max(0, b.qty_on_hand - b.qty_reserved);
      if (!acc[b.product_id]) acc[b.product_id] = [];
      acc[b.product_id].push({
        id: b.id,
        batchNumber: b.batch_number,
        expiryDate: b.expiry_date,
        isExpired,
        qtyOnHand: b.qty_on_hand,
        qtyReserved: b.qty_reserved,
        qtyAvailable,
        locationCode: b.location_code,
        unitCost: b.unit_cost,
      });
      return acc;
    }, {});

    res.json({
      medicines: products.map((p) => {
        const prodBatches = batchesByProduct[p.id] || [];
        const eligibleAvailable = prodBatches
          .filter((b) => !b.isExpired)
          .reduce((s, b) => s + Number(b.qtyAvailable), 0);
        return {
          ...p,
          qty_available: eligibleAvailable,
          batches: prodBatches,
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

// 4. FEFO Batch Reservation & Hold Release
const reserveSchema = z.object({
  warehouseId: z.string().min(3),
  productId: z.string().min(3),
  qty: z.number().positive(),
  patientId: z.string().min(3).optional(),
  prescriptionId: z.string().min(3).optional(),
  preferredBatchId: z.string().min(3).optional(),
});

router.post('/reservations', requirePermission('pharmacy:write'), (req, res, next) => {
  try {
    const body = reserveSchema.parse(req.body);
    const { branchId } = assertWarehouseAccess(req.auth!, body.warehouseId);
    const reservations = reserveStockFEFOAtomic({
      organizationId: req.auth!.organizationId,
      branchId,
      warehouseId: body.warehouseId,
      productId: body.productId,
      qty: body.qty,
      patientId: body.patientId,
      prescriptionId: body.prescriptionId,
      preferredBatchId: body.preferredBatchId,
      reservedBy: req.auth!.userId,
      reservedByName: getUserDisplayName(req.auth!.userId),
    });
    res.status(201).json({ reservations });
  } catch (err) {
    next(err);
  }
});

router.delete('/reservations/:id', requirePermission('pharmacy:write'), (req, res, next) => {
  try {
    const result = releaseReservationAtomic({
      organizationId: req.auth!.organizationId,
      reservationId: String(req.params.id),
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// 5 & 6. Checkout, Payment, Receipt, Cashbook & Accounting
const saleSchema = z.object({
  warehouseId: z.string().min(3),
  patientId: z.string().min(3).optional(),
  isWalkIn: z.boolean().default(false),
  patientName: z.string().min(2),
  patientMrn: z.string().optional(),
  prescriptionId: z.string().min(3).optional(),
  visitType: z.enum(['OUTPATIENT', 'INPATIENT']).default('OUTPATIENT'),
  prescriberName: z.string().optional(),
  paymentMethod: z.enum(['CASH', 'CARD', 'MOBILE', 'INSURANCE', 'CREDIT']).default('CASH'),
  paymentReference: z.string().optional(),
  creditAuthorizedBy: z.string().optional(),
  amountTendered: z.number().min(0).optional(),
  discountPercent: z.number().min(0).max(100).default(0),
  taxRate: z.number().min(0).max(50).default(0),
  counselingNotes: z.string().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(3),
        qty: z.number().positive(),
        prescriptionItemId: z.string().min(3).optional(),
        eyeDesignation: z.enum(['OD', 'OS', 'OU', 'N/A']).optional(),
        dosageInstructions: z.string().optional(),
        reservationIds: z.array(z.string()).optional(),
      }),
    )
    .min(1),
});

router.post('/sales', requirePermission('pharmacy:write'), (req, res, next) => {
  try {
    const body = saleSchema.parse(req.body);
    const { branchId } = assertWarehouseAccess(req.auth!, body.warehouseId);
    const pharmacistName = getUserDisplayName(req.auth!.userId);

    const result = createPharmacySaleAtomic({
      organizationId: req.auth!.organizationId,
      branchId,
      warehouseId: body.warehouseId,
      userId: req.auth!.userId,
      pharmacistName,
      patientId: body.patientId,
      isWalkIn: body.isWalkIn,
      patientName: body.patientName,
      patientMrn: body.patientMrn,
      prescriptionId: body.prescriptionId,
      visitType: body.visitType,
      prescriberName: body.prescriberName,
      paymentMethod: body.paymentMethod,
      paymentReference: body.paymentReference,
      creditAuthorizedBy: body.creditAuthorizedBy,
      amountTendered: body.amountTendered,
      discountPercent: body.discountPercent,
      taxRate: body.taxRate,
      counselingNotes: body.counselingNotes,
      items: body.items,
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/sales/:id/return', requirePermission('pharmacy:write'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const sale = queryOne<{ warehouse_id: string }>(
      `SELECT warehouse_id FROM pharmacy_sales WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!sale) throw new AppError(404, 'Pharmacy sale not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, sale.warehouse_id);

    const result = refundPharmacySaleAtomic({
      organizationId: orgId,
      saleId: String(req.params.id),
      userId: req.auth!.userId,
      userName: getUserDisplayName(req.auth!.userId),
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/cashbook', requirePermission('pharmacy:read'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const warehouseId = String(req.query.warehouseId || '').trim();
    if (warehouseId) assertWarehouseAccess(req.auth!, warehouseId);

    const entries = queryAll(
      `SELECT ce.*, w.name AS warehouse_name
       FROM pharmacy_cashbook_entries ce
       JOIN warehouses w ON w.id = ce.warehouse_id
       WHERE ce.organization_id = ? ${warehouseId ? 'AND ce.warehouse_id = ?' : ''}
       ORDER BY ce.created_at DESC LIMIT 120`,
      warehouseId ? [orgId, warehouseId] : [orgId],
    ).filter((c: Record<string, unknown>) => req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(c.warehouse_id)));

    res.json({ entries });
  } catch (err) {
    next(err);
  }
});

export default router;
