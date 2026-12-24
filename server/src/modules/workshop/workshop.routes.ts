import { Router } from 'express';
import { z } from 'zod';
import { execute, newId, nextDocNumber, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { seedOpticalSuiteData } from '../../database/seedOphthalmology.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { assertWarehouseAccess, requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { hasPermissionMatch } from '../rbac/permissions.ts';
import { postBalancedJournal } from '../finance/finance.service.ts';
import { issueStockFEFOAtomic, receiveStockAtomic } from '../inventory/inventory.service.ts';

const router = Router();
router.use(requireAuth);

export const WORKSHOP_STAGES = [
  'JOB_CARD_CREATED',
  'RX_VERIFIED',
  'AWAITING_MATERIALS',
  'MATERIALS_RESERVED',
  'LENS_PREPARATION',
  'CUTTING_AND_EDGING',
  'LENS_FITTING',
  'ASSEMBLY',
  'QUALITY_INSPECTION',
  'REWORK_REQUIRED',
  'FINISHED_PRODUCT',
  'DELIVERED',
  'CANCELLED',
] as const;

router.get('/jobs', requirePermission('workshop:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  seedOpticalSuiteData(orgId);

  const jobs = queryAll<Record<string, unknown>>(
    `SELECT j.*, w.name AS warehouse_name, b.name AS branch_name,
            oo.order_number, oo.total_amount AS order_total, oo.paid_amount AS order_paid, oo.payment_status AS order_payment_status,
            oo.customer_id, c.full_name AS customer_name, c.phone AS customer_phone, c.patient_mrn,
            fp.name AS frame_name, fp.sku AS frame_sku,
            lp.name AS lens_name, lp.sku AS lens_sku
     FROM workshop_jobs j
     JOIN warehouses w ON w.id = j.warehouse_id
     JOIN branches b ON b.id = j.branch_id
     LEFT JOIN optical_orders oo ON oo.id = j.optical_order_id
     LEFT JOIN optical_customers c ON c.id = oo.customer_id
     LEFT JOIN products fp ON fp.id = j.frame_product_id
     LEFT JOIN products lp ON lp.id = j.lens_product_id
     WHERE j.organization_id = ?
     ORDER BY CASE WHEN j.priority = 'URGENT' THEN 0 WHEN j.priority = 'HIGH' THEN 1 ELSE 2 END, j.created_at DESC`,
    [orgId],
  ).filter((j) => req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(j.warehouse_id)));

  const materialIssues = queryAll(
    `SELECT wmi.*, p.name AS product_name, p.sku
     FROM workshop_material_issues wmi
     JOIN products p ON p.id = wmi.product_id
     WHERE wmi.organization_id = ?
     ORDER BY wmi.issued_at DESC`,
    [orgId],
  );

  const technicians = queryAll<Record<string, unknown>>(
    `SELECT t.*, b.name AS branch_name,
            (SELECT COUNT(*) FROM workshop_jobs j WHERE j.organization_id = t.organization_id AND (j.technician_id = t.id OR j.technician_name = t.full_name) AND j.stage NOT IN ('DELIVERED', 'CANCELLED')) AS active_jobs,
            (SELECT COUNT(*) FROM workshop_jobs j WHERE j.organization_id = t.organization_id AND (j.technician_id = t.id OR j.technician_name = t.full_name) AND j.stage IN ('FINISHED_PRODUCT', 'DELIVERED')) AS completed_jobs,
            (SELECT COALESCE(SUM(j.rework_count), 0) FROM workshop_jobs j WHERE j.organization_id = t.organization_id AND (j.technician_id = t.id OR j.technician_name = t.full_name)) AS total_reworks
     FROM optical_technicians t
     JOIN branches b ON b.id = t.branch_id
     WHERE t.organization_id = ?
     ORDER BY t.full_name ASC`,
    [orgId],
  );

  const qcChecks = queryAll(
    `SELECT qc.*, j.job_number
     FROM workshop_qc_checks qc
     JOIN workshop_jobs j ON j.id = qc.job_id
     WHERE qc.organization_id = ?
     ORDER BY qc.inspected_at DESC LIMIT 100`,
    [orgId],
  );

  const notifications = queryAll(
    `SELECT n.*, j.job_number, oo.order_number
     FROM optical_notifications n
     LEFT JOIN workshop_jobs j ON j.id = n.job_id
     LEFT JOIN optical_orders oo ON oo.id = n.order_id
     WHERE n.organization_id = ?
     ORDER BY n.sent_at DESC LIMIT 100`,
    [orgId],
  );

  res.json({ jobs, materialIssues, technicians, qcChecks, notifications, stages: WORKSHOP_STAGES });
});

const createJobSchema = z.object({
  warehouseId: z.string().min(3),
  jobType: z.enum(['CUSTOM_RX', 'READY_MADE_STOCK']).default('READY_MADE_STOCK'),
  priority: z.enum(['NORMAL', 'HIGH', 'URGENT']).default('NORMAL'),
  technicianId: z.string().optional(),
  technicianName: z.string().optional(),
  expectedCompletionDate: z.string().optional(),
  frameProductId: z.string().min(3),
  lensProductId: z.string().min(3),
  notes: z.string().optional(),
});

router.post('/jobs', requirePermission('workshop:write'), (req, res, next) => {
  try {
    const body = createJobSchema.parse(req.body);
    const { branchId } = assertWarehouseAccess(req.auth!, body.warehouseId);
    const orgId = req.auth!.organizationId;
    const jobId = newId('job');
    const jobNumber = nextDocNumber(orgId, branchId, 'WKS');

    let techName = body.technicianName ?? 'Henrik Lindqvist';
    if (body.technicianId) {
      const t = queryOne<{ full_name: string }>(`SELECT full_name FROM optical_technicians WHERE id = ? AND organization_id = ?`, [
        body.technicianId,
        orgId,
      ]);
      if (t) techName = t.full_name;
    }

    execute(
      `INSERT INTO workshop_jobs
       (id, organization_id, branch_id, warehouse_id, job_number, job_type, priority, technician_id, technician_name, stage, frame_product_id, lens_product_id, expected_completion_date, materials_issued, qc_status, production_cost, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'JOB_CARD_CREATED', ?, ?, ?, 0, 'PENDING', 0, ?, ?, ?)`,
      [
        jobId,
        orgId,
        branchId,
        body.warehouseId,
        jobNumber,
        body.jobType,
        body.priority,
        body.technicianId ?? null,
        techName,
        body.frameProductId,
        body.lensProductId,
        body.expectedCompletionDate ?? new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        body.notes ?? null,
        req.auth!.userId,
        nowIso(),
      ],
    );
    res.status(201).json({ id: jobId, jobNumber });
  } catch (err) {
    next(err);
  }
});

const assignSchema = z.object({
  technicianId: z.string().optional(),
  technicianName: z.string().optional(),
  priority: z.enum(['NORMAL', 'HIGH', 'URGENT']).optional(),
  expectedCompletionDate: z.string().optional(),
  notes: z.string().optional(),
});

router.post('/jobs/:id/assign', requirePermission('workshop:assign', 'workshop:write'), (req, res, next) => {
  try {
    const body = assignSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const job = queryOne<{ id: string; warehouse_id: string; branch_id: string; job_number: string }>(
      `SELECT id, warehouse_id, branch_id, job_number FROM workshop_jobs WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!job) throw new AppError(404, 'Workshop job not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, job.warehouse_id);

    let techName = body.technicianName ?? null;
    if (body.technicianId) {
      const t = queryOne<{ full_name: string }>(`SELECT full_name FROM optical_technicians WHERE id = ? AND organization_id = ?`, [
        body.technicianId,
        orgId,
      ]);
      if (!t) throw new AppError(404, 'Technician not found', 'NOT_FOUND');
      techName = t.full_name;
    }

    execute(
      `UPDATE workshop_jobs
       SET technician_id = COALESCE(?, technician_id),
           technician_name = COALESCE(?, technician_name),
           priority = COALESCE(?, priority),
           expected_completion_date = COALESCE(?, expected_completion_date),
           notes = COALESCE(?, notes)
       WHERE id = ?`,
      [body.technicianId ?? null, techName, body.priority ?? null, body.expectedCompletionDate ?? null, body.notes ?? null, job.id],
    );

    recordAudit({
      organizationId: orgId,
      branchId: job.branch_id,
      userId: req.auth!.userId,
      action: 'WORKSHOP_JOB_ASSIGNED',
      entityType: 'WORKSHOP_JOB',
      entityId: job.id,
      details: { jobNumber: job.job_number, technicianName: techName, priority: body.priority },
    });

    res.json({ id: job.id, technicianName: techName });
  } catch (err) {
    next(err);
  }
});

// Reserve frame & lenses for a job WITHOUT deducting inventory on hand
router.post('/jobs/:id/reserve-materials', requirePermission('workshop:write', 'inventory:write'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const job = queryOne<{
      id: string;
      branch_id: string;
      warehouse_id: string;
      job_number: string;
      stage: string;
      frame_product_id: string | null;
      lens_product_id: string | null;
      materials_issued: number;
    }>(`SELECT * FROM workshop_jobs WHERE id = ? AND organization_id = ?`, [String(req.params.id), orgId]);
    if (!job) throw new AppError(404, 'Workshop job not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, job.warehouse_id);

    if (job.materials_issued) {
      throw new AppError(409, `Materials already issued for ${job.job_number}`, 'ALREADY_ISSUED');
    }

    const activeRes = queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM workshop_material_issues WHERE job_id = ? AND tx_type = 'RESERVED' AND status = 'ACTIVE'`,
      [job.id],
    );
    if ((activeRes?.cnt ?? 0) > 0) {
      throw new AppError(409, `Materials already reserved for ${job.job_number}`, 'ALREADY_RESERVED');
    }

    const productIds: string[] = [];
    if (job.frame_product_id) productIds.push(job.frame_product_id);
    if (job.lens_product_id) productIds.push(job.lens_product_id);
    if (productIds.length === 0) throw new AppError(400, 'No frame or lens linked to this job card', 'NO_MATERIALS');

    withTransaction(() => {
      const now = nowIso();
      for (const pid of productIds) {
        const prod = queryOne<{ name: string; standard_cost: number }>(`SELECT name, standard_cost FROM products WHERE id = ?`, [pid]);
        const bal = queryOne<{ id: string; qty_on_hand: number; qty_reserved: number; avg_unit_cost: number }>(
          `SELECT id, qty_on_hand, qty_reserved, avg_unit_cost FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
          [job.warehouse_id, pid],
        );
        const avail = (bal?.qty_on_hand ?? 0) - (bal?.qty_reserved ?? 0);
        if (!bal || avail < 1) {
          throw new AppError(409, `Insufficient unreserved workshop stock for ${prod?.name || pid} in lab warehouse`, 'INSUFFICIENT_STOCK');
        }
        const batch = queryOne<{ id: string; batch_number: string; unit_cost: number }>(
          `SELECT id, batch_number, unit_cost FROM product_batches WHERE warehouse_id = ? AND product_id = ? AND (qty_on_hand - qty_reserved) >= 1 ORDER BY received_at ASC LIMIT 1`,
          [job.warehouse_id, pid],
        );
        if (!batch) {
          throw new AppError(409, `No unreserved batch available for ${prod?.name || pid}`, 'INSUFFICIENT_STOCK');
        }

        execute(`UPDATE product_batches SET qty_reserved = qty_reserved + 1 WHERE id = ?`, [batch.id]);
        execute(`UPDATE stock_balances SET qty_reserved = qty_reserved + 1, updated_at = ? WHERE id = ?`, [now, bal.id]);
        execute(
          `INSERT INTO workshop_material_issues
           (id, organization_id, job_id, warehouse_id, product_id, qty_issued, unit_cost, stock_tx_id, issued_by, issued_at, tx_type, batch_number, status, notes)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 'RESERVED', ?, 'ACTIVE', ?)`,
          [
            newId('wmi'),
            orgId,
            job.id,
            job.warehouse_id,
            pid,
            batch.unit_cost || bal.avg_unit_cost || prod?.standard_cost || 0,
            batch.id,
            req.auth!.userId,
            now,
            batch.batch_number,
            `Reserved for ${job.job_number}`,
          ],
        );
      }

      execute(
        `UPDATE workshop_jobs SET stage = CASE WHEN stage IN ('JOB_CARD_CREATED', 'RX_VERIFIED', 'AWAITING_MATERIALS') THEN 'MATERIALS_RESERVED' ELSE stage END WHERE id = ?`,
        [job.id],
      );
    });

    res.json({ jobNumber: job.job_number, stage: 'MATERIALS_RESERVED' });
  } catch (err) {
    next(err);
  }
});

// Single-deduction material issuance strictly against a job card (consumes prior reservation if present!)
router.post('/jobs/:id/issue-materials', requirePermission('workshop:write', 'inventory:write'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const job = queryOne<{
      id: string;
      branch_id: string;
      warehouse_id: string;
      job_number: string;
      frame_product_id: string | null;
      lens_product_id: string | null;
      materials_issued: number;
    }>(`SELECT * FROM workshop_jobs WHERE id = ? AND organization_id = ?`, [String(req.params.id), orgId]);

    if (!job) throw new AppError(404, 'Workshop job not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, job.warehouse_id);

    if (job.materials_issued) {
      throw new AppError(409, `Materials already issued for job ${job.job_number}; double deduction blocked`, 'DOUBLE_DEDUCTION_BLOCKED');
    }

    const activeReserved = queryAll<{
      id: string;
      product_id: string;
      qty_issued: number;
      unit_cost: number;
      stock_tx_id: string;
      batch_number: string | null;
    }>(
      `SELECT id, product_id, qty_issued, unit_cost, stock_tx_id, batch_number
       FROM workshop_material_issues
       WHERE job_id = ? AND tx_type = 'RESERVED' AND status = 'ACTIVE'`,
      [job.id],
    );

    const result = withTransaction(() => {
      const now = nowIso();
      let totalCost = 0;
      let txId = '';
      let txNumber = '';

      if (activeReserved.length > 0) {
        txId = newId('stx');
        txNumber = nextDocNumber(orgId, job.branch_id, 'STK');
        execute(
          `INSERT INTO stock_transactions (id, organization_id, branch_id, warehouse_id, tx_number, tx_type, reference_type, reference_id, notes, posted_by, posted_at)
           VALUES (?, ?, ?, ?, ?, 'WORKSHOP_ISSUE', 'WORKSHOP_JOB', ?, ?, ?, ?)`,
          [txId, orgId, job.branch_id, job.warehouse_id, txNumber, job.id, `Issued reserved materials for ${job.job_number}`, req.auth!.userId, now],
        );

        for (const r of activeReserved) {
          const lineVal = Number((r.qty_issued * r.unit_cost).toFixed(2));
          totalCost += lineVal;
          execute(
            `UPDATE product_batches SET qty_on_hand = qty_on_hand - ?, qty_reserved = MAX(0, qty_reserved - ?) WHERE id = ? AND qty_on_hand >= ?`,
            [r.qty_issued, r.qty_issued, r.stock_tx_id, r.qty_issued],
          );
          execute(
            `UPDATE stock_balances SET qty_on_hand = qty_on_hand - ?, qty_reserved = MAX(0, qty_reserved - ?), updated_at = ? WHERE warehouse_id = ? AND product_id = ?`,
            [r.qty_issued, r.qty_issued, now, job.warehouse_id, r.product_id],
          );
          execute(
            `INSERT INTO stock_transaction_items (id, transaction_id, product_id, batch_id, batch_number, qty_delta, unit_cost, total_value)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [newId('stxi'), txId, r.product_id, r.stock_tx_id, r.batch_number || 'NON-BATCH', -r.qty_issued, r.unit_cost, -lineVal],
          );
          execute(`UPDATE workshop_material_issues SET status = 'RELEASED_TO_ISSUE' WHERE id = ?`, [r.id]);
          execute(
            `INSERT INTO workshop_material_issues
             (id, organization_id, job_id, warehouse_id, product_id, qty_issued, unit_cost, stock_tx_id, issued_by, issued_at, tx_type, batch_number, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED', ?, 'ACTIVE')`,
            [newId('wmi'), orgId, job.id, job.warehouse_id, r.product_id, r.qty_issued, r.unit_cost, txId, req.auth!.userId, now, r.batch_number || 'NON-BATCH'],
          );
        }
      } else {
        const items: Array<{ productId: string; qty: number }> = [];
        if (job.frame_product_id) items.push({ productId: job.frame_product_id, qty: 1 });
        if (job.lens_product_id) items.push({ productId: job.lens_product_id, qty: 1 });
        if (items.length === 0) throw new AppError(400, 'No frame or lens linked to this job card', 'NO_MATERIALS');

        const iss = issueStockFEFOAtomic({
          organizationId: orgId,
          branchId: job.branch_id,
          warehouseId: job.warehouse_id,
          txType: 'WORKSHOP_ISSUE',
          referenceType: 'WORKSHOP_JOB',
          referenceId: job.id,
          notes: `Material issuance for workshop job ${job.job_number}`,
          postedBy: req.auth!.userId,
          items,
        });
        txId = iss.txId;
        txNumber = iss.txNumber;
        totalCost = iss.totalCost;

        for (const alloc of iss.allocatedBatches) {
          execute(
            `INSERT INTO workshop_material_issues
             (id, organization_id, job_id, warehouse_id, product_id, qty_issued, unit_cost, stock_tx_id, issued_by, issued_at, tx_type, batch_number, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED', ?, 'ACTIVE')`,
            [newId('wmi'), orgId, job.id, job.warehouse_id, alloc.productId, alloc.qty, alloc.unitCost, iss.txId, req.auth!.userId, now, alloc.batchNumber],
          );
        }
      }

      totalCost = Number(totalCost.toFixed(2));
      execute(
        `UPDATE workshop_jobs
         SET materials_issued = 1,
             production_cost = production_cost + ?,
             stage = CASE WHEN stage IN ('JOB_CARD_CREATED', 'RX_VERIFIED', 'AWAITING_MATERIALS', 'MATERIALS_RESERVED') THEN 'LENS_PREPARATION' ELSE stage END
         WHERE id = ?`,
        [totalCost, job.id],
      );

      if (totalCost > 0) {
        postBalancedJournal({
          organizationId: orgId,
          branchId: job.branch_id,
          sourceModule: 'OPTICAL_WORKSHOP',
          sourceId: job.id,
          description: `Workshop Material Issue ${job.job_number}`,
          postedBy: req.auth!.userId,
          lines: [
            { accountCode: '5300', debit: totalCost, memo: `WIP Production ${job.job_number}` },
            { accountCode: '1320', credit: totalCost, memo: 'Workshop optical raw materials issued' },
          ],
        });
      }

      recordAudit({
        organizationId: orgId,
        branchId: job.branch_id,
        userId: req.auth!.userId,
        action: 'WORKSHOP_MATERIALS_ISSUED',
        entityType: 'WORKSHOP_JOB',
        entityId: job.id,
        details: { jobNumber: job.job_number, totalCost },
      });

      return { jobNumber: job.job_number, totalCost, txNumber };
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

const consumeReturnSchema = z.object({
  issueId: z.string().min(3),
  action: z.enum(['CONSUME', 'RETURN']),
  notes: z.string().optional(),
});

router.post('/jobs/:id/consume-return', requirePermission('workshop:write', 'inventory:write'), (req, res, next) => {
  try {
    const body = consumeReturnSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const job = queryOne<{ id: string; branch_id: string; warehouse_id: string; job_number: string }>(
      `SELECT id, branch_id, warehouse_id, job_number FROM workshop_jobs WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!job) throw new AppError(404, 'Workshop job not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, job.warehouse_id);

    const wmi = queryOne<{ id: string; product_id: string; qty_issued: number; unit_cost: number; batch_number: string | null; tx_type: string; status: string }>(
      `SELECT id, product_id, qty_issued, unit_cost, batch_number, tx_type, status
       FROM workshop_material_issues WHERE id = ? AND job_id = ? AND organization_id = ?`,
      [body.issueId, job.id, orgId],
    );
    if (!wmi || wmi.status !== 'ACTIVE' || wmi.tx_type !== 'ISSUED') {
      throw new AppError(409, 'Only active ISSUED material lines can be consumed or returned', 'INVALID_MATERIAL_STATE');
    }

    withTransaction(() => {
      const now = nowIso();
      if (body.action === 'CONSUME') {
        execute(`UPDATE workshop_material_issues SET status = 'CONSUMED', notes = COALESCE(?, notes) WHERE id = ?`, [
          body.notes ?? 'Consumed in optical production',
          wmi.id,
        ]);
      } else {
        const rec = receiveStockAtomic({
          organizationId: orgId,
          branchId: job.branch_id,
          warehouseId: job.warehouse_id,
          txType: 'WORKSHOP_RETURN',
          referenceType: 'WORKSHOP_JOB',
          referenceId: job.id,
          notes: `Returned unused material from ${job.job_number}`,
          postedBy: req.auth!.userId,
          items: [{ productId: wmi.product_id, batchNumber: wmi.batch_number || 'NON-BATCH', qty: wmi.qty_issued, unitCost: wmi.unit_cost }],
        });
        execute(`UPDATE workshop_material_issues SET status = 'RETURNED', notes = COALESCE(?, notes) WHERE id = ?`, [
          body.notes ?? 'Returned unused to workshop store',
          wmi.id,
        ]);
        execute(
          `INSERT INTO workshop_material_issues
           (id, organization_id, job_id, warehouse_id, product_id, qty_issued, unit_cost, stock_tx_id, issued_by, issued_at, tx_type, batch_number, status, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RETURNED', ?, 'COMPLETED', ?)`,
          [newId('wmi'), orgId, job.id, job.warehouse_id, wmi.product_id, wmi.qty_issued, wmi.unit_cost, rec.txId, req.auth!.userId, now, wmi.batch_number || 'NON-BATCH', body.notes ?? 'Returned unused'],
        );
        const retVal = Number((wmi.qty_issued * wmi.unit_cost).toFixed(2));
        execute(`UPDATE workshop_jobs SET production_cost = MAX(0, production_cost - ?) WHERE id = ?`, [retVal, job.id]);
        if (retVal > 0) {
          postBalancedJournal({
            organizationId: orgId,
            branchId: job.branch_id,
            sourceModule: 'WORKSHOP_RETURN',
            sourceId: job.id,
            description: `Workshop material return ${job.job_number}`,
            postedBy: req.auth!.userId,
            lines: [
              { accountCode: '1320', debit: retVal, memo: 'Unused workshop material restored' },
              { accountCode: '5300', credit: retVal, memo: `WIP credit ${job.job_number}` },
            ],
          });
        }
      }
    });

    res.json({ ok: true, action: body.action });
  } catch (err) {
    next(err);
  }
});

const qcChecklistSchema = z.object({
  rightLensOk: z.boolean(),
  leftLensOk: z.boolean(),
  sphAccuracyOk: z.boolean(),
  cylAccuracyOk: z.boolean(),
  axisAlignmentOk: z.boolean(),
  addPowerOk: z.boolean(),
  pdMeasurementOk: z.boolean(),
  fittingHeightOk: z.boolean(),
  frameIntegrityOk: z.boolean(),
  coatingInspectionOk: z.boolean(),
  surfaceInspectionOk: z.boolean(),
  templeAlignmentOk: z.boolean(),
  screwsSecureOk: z.boolean(),
  appearanceOk: z.boolean(),
  result: z.enum(['PASS', 'FAIL', 'REWORK_REQUIRED', 'EXCEPTION_APPROVED']),
  remarks: z.string().optional(),
  exceptionReason: z.string().optional(),
});

router.post('/jobs/:id/qc', requirePermission('workshop:qc', 'workshop:assign', 'workshop:write'), (req, res, next) => {
  try {
    const body = qcChecklistSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const job = queryOne<{ id: string; branch_id: string; warehouse_id: string; optical_order_id: string | null; job_number: string }>(
      `SELECT id, branch_id, warehouse_id, optical_order_id, job_number FROM workshop_jobs WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!job) throw new AppError(404, 'Workshop job not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, job.warehouse_id);

    if (body.result === 'EXCEPTION_APPROVED') {
      const canAuthorizeException =
        req.auth!.isSuperAdmin ||
        hasPermissionMatch(req.auth!.permissions, 'workshop:qc') ||
        hasPermissionMatch(req.auth!.permissions, 'workshop:assign');
      if (!canAuthorizeException) {
        throw new AppError(403, 'Authorized QC Inspector or Supervisor role required for QC exception approval', 'FORBIDDEN');
      }
      if (!body.exceptionReason || body.exceptionReason.trim().length < 5) {
        throw new AppError(400, 'Provide an explicit reason when approving a QC exception', 'EXCEPTION_REASON_REQUIRED');
      }
    }

    const allChecked =
      body.rightLensOk &&
      body.leftLensOk &&
      body.sphAccuracyOk &&
      body.cylAccuracyOk &&
      body.axisAlignmentOk &&
      body.addPowerOk &&
      body.pdMeasurementOk &&
      body.fittingHeightOk &&
      body.frameIntegrityOk &&
      body.coatingInspectionOk &&
      body.surfaceInspectionOk &&
      body.templeAlignmentOk &&
      body.screwsSecureOk &&
      body.appearanceOk;

    if (body.result === 'PASS' && !allChecked) {
      throw new AppError(400, 'All 14 Quality Control verification checkpoints must pass before recording PASS', 'INCOMPLETE_QC_CHECKLIST');
    }

    const now = nowIso();
    withTransaction(() => {
      execute(
        `INSERT INTO workshop_qc_checks
         (id, organization_id, job_id, inspector_id, inspector_name, checklist_json, result, remarks, exception_reason, inspected_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId('wqc'),
          orgId,
          job.id,
          req.auth!.userId,
          req.auth!.fullName,
          JSON.stringify(body),
          body.result,
          body.remarks ?? null,
          body.exceptionReason ?? null,
          now,
        ],
      );

      if (body.result === 'PASS' || body.result === 'EXCEPTION_APPROVED') {
        execute(
          `UPDATE workshop_jobs
           SET stage = 'FINISHED_PRODUCT',
               qc_passed = 1,
               qc_status = ?,
               qc_notes = COALESCE(?, qc_notes),
               qc_exception_by = ?,
               qc_exception_reason = ?,
               actual_completion_at = ?
           WHERE id = ?`,
          [
            body.result,
            body.remarks ?? null,
            body.result === 'EXCEPTION_APPROVED' ? req.auth!.fullName : null,
            body.exceptionReason ?? null,
            now,
            job.id,
          ],
        );
        if (job.optical_order_id) {
          execute(`UPDATE optical_orders SET status = 'READY_FOR_COLLECTION' WHERE id = ?`, [job.optical_order_id]);
        }
      } else {
        execute(
          `UPDATE workshop_jobs
           SET stage = 'REWORK_REQUIRED',
               qc_passed = 0,
               qc_status = 'FAIL',
               qc_notes = ?,
               rework_count = rework_count + 1
           WHERE id = ?`,
          [body.remarks || 'Failed QC inspection — routed to rework', job.id],
        );
      }

      recordAudit({
        organizationId: orgId,
        branchId: job.branch_id,
        userId: req.auth!.userId,
        action: `WORKSHOP_QC_${body.result}`,
        entityType: 'WORKSHOP_JOB',
        entityId: job.id,
        details: { jobNumber: job.job_number, result: body.result, exceptionReason: body.exceptionReason },
      });
    });

    res.json({ id: job.id, result: body.result, stage: body.result === 'PASS' || body.result === 'EXCEPTION_APPROVED' ? 'FINISHED_PRODUCT' : 'REWORK_REQUIRED' });
  } catch (err) {
    next(err);
  }
});

const advanceSchema = z.object({
  stage: z.enum(WORKSHOP_STAGES),
  technicianName: z.string().optional(),
  qcPassed: z.boolean().optional(),
  qcNotes: z.string().optional(),
});

router.post('/jobs/:id/advance', requirePermission('workshop:write'), (req, res, next) => {
  try {
    const body = advanceSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const job = queryOne<{ id: string; optical_order_id: string | null; warehouse_id: string; stage: string; qc_status: string; qc_passed: number | null }>(
      `SELECT id, optical_order_id, warehouse_id, stage, qc_status, qc_passed FROM workshop_jobs WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!job) throw new AppError(404, 'Workshop job not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, job.warehouse_id);

    // Enforce Mandatory QC Gate before FINISHED_PRODUCT or DELIVERED!
    if ((body.stage === 'FINISHED_PRODUCT' || body.stage === 'DELIVERED') && job.qc_status !== 'PASS' && job.qc_status !== 'EXCEPTION_APPROVED' && !job.qc_passed) {
      throw new AppError(
        409,
        'Quality Control inspection must PASS (or have authorized exception) before marking Ready for Collection or Delivered',
        'QC_REQUIRED',
      );
    }

    withTransaction(() => {
      const now = nowIso();
      execute(
        `UPDATE workshop_jobs
         SET stage = ?,
             technician_name = COALESCE(?, technician_name),
             qc_passed = COALESCE(?, qc_passed),
             qc_notes = COALESCE(?, qc_notes),
             actual_completion_at = CASE WHEN ? = 'FINISHED_PRODUCT' THEN COALESCE(actual_completion_at, ?) ELSE actual_completion_at END,
             delivered_at = CASE WHEN ? = 'DELIVERED' THEN ? ELSE delivered_at END,
             delivered_by_name = CASE WHEN ? = 'DELIVERED' THEN ? ELSE delivered_by_name END
         WHERE id = ?`,
        [
          body.stage,
          body.technicianName ?? null,
          body.qcPassed === undefined ? null : body.qcPassed ? 1 : 0,
          body.qcNotes ?? null,
          body.stage,
          now,
          body.stage,
          now,
          body.stage,
          req.auth!.fullName,
          job.id,
        ],
      );

      if (body.stage === 'DELIVERED' && job.optical_order_id) {
        execute(
          `UPDATE optical_orders SET status = 'DELIVERED', delivered_at = ?, delivered_by = ?, delivered_by_name = ? WHERE id = ?`,
          [now, req.auth!.userId, req.auth!.fullName, job.optical_order_id],
        );
      } else if (body.stage === 'FINISHED_PRODUCT' && job.optical_order_id) {
        execute(`UPDATE optical_orders SET status = 'READY_FOR_COLLECTION' WHERE id = ?`, [job.optical_order_id]);
      }
    });

    res.json({ id: job.id, stage: body.stage });
  } catch (err) {
    next(err);
  }
});

const notifySchema = z.object({
  channel: z.enum(['SMS', 'WHATSAPP', 'PHONE', 'EMAIL']).default('SMS'),
  message: z.string().min(4).optional(),
});

router.post('/jobs/:id/notify', requirePermission('workshop:write', 'optical:write', 'optical:pos'), (req, res, next) => {
  try {
    const body = notifySchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const job = queryOne<{
      id: string;
      branch_id: string;
      warehouse_id: string;
      job_number: string;
      optical_order_id: string | null;
      customer_id: string | null;
      customer_name: string | null;
      customer_phone: string | null;
      order_number: string | null;
    }>(
      `SELECT j.id, j.branch_id, j.warehouse_id, j.job_number, j.optical_order_id,
              oo.customer_id, c.full_name AS customer_name, c.phone AS customer_phone, oo.order_number
       FROM workshop_jobs j
       LEFT JOIN optical_orders oo ON oo.id = j.optical_order_id
       LEFT JOIN optical_customers c ON c.id = oo.customer_id
       WHERE j.id = ? AND j.organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!job) throw new AppError(404, 'Workshop job not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, job.warehouse_id);

    const now = nowIso();
    const message =
      body.message ||
      `Dear ${job.customer_name || 'Patient'}, your prescription eyewear (${job.order_number || job.job_number}) has passed Optical QC and is Ready for Collection.`;
    const recipient = job.customer_phone || 'On-File Contact';

    execute(
      `INSERT INTO optical_notifications (id, organization_id, branch_id, customer_id, order_id, job_id, channel, recipient, message, status, sent_by, sent_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SENT', ?, ?)`,
      [newId('notf'), orgId, job.branch_id, job.customer_id, job.optical_order_id, job.id, body.channel, recipient, message, req.auth!.fullName, now],
    );
    execute(`UPDATE workshop_jobs SET notified_at = ?, notified_channel = ? WHERE id = ?`, [now, body.channel, job.id]);

    res.status(201).json({ ok: true, channel: body.channel, recipient, sentAt: now });
  } catch (err) {
    next(err);
  }
});

router.post('/jobs/:id/deliver', requirePermission('workshop:write', 'optical:write', 'optical:pos'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const job = queryOne<{
      id: string;
      branch_id: string;
      warehouse_id: string;
      job_number: string;
      optical_order_id: string | null;
      qc_status: string;
      qc_passed: number | null;
      stage: string;
    }>(`SELECT * FROM workshop_jobs WHERE id = ? AND organization_id = ?`, [String(req.params.id), orgId]);
    if (!job) throw new AppError(404, 'Workshop job not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, job.warehouse_id);

    if (job.qc_status !== 'PASS' && job.qc_status !== 'EXCEPTION_APPROVED' && !job.qc_passed) {
      throw new AppError(409, 'Cannot deliver eyewear before passing mandatory Quality Control', 'QC_REQUIRED');
    }

    const now = nowIso();
    withTransaction(() => {
      execute(
        `UPDATE workshop_jobs SET stage = 'DELIVERED', delivered_at = ?, delivered_by_name = ? WHERE id = ?`,
        [now, req.auth!.fullName, job.id],
      );
      if (job.optical_order_id) {
        execute(
          `UPDATE optical_orders SET status = 'DELIVERED', delivered_at = ?, delivered_by = ?, delivered_by_name = ? WHERE id = ?`,
          [now, req.auth!.userId, req.auth!.fullName, job.optical_order_id],
        );
      }
      recordAudit({
        organizationId: orgId,
        branchId: job.branch_id,
        userId: req.auth!.userId,
        action: 'OPTICAL_EYEWEAR_DELIVERED',
        entityType: 'WORKSHOP_JOB',
        entityId: job.id,
        details: { jobNumber: job.job_number, deliveredBy: req.auth!.fullName },
      });
    });

    res.json({ id: job.id, stage: 'DELIVERED', deliveredAt: now, deliveredBy: req.auth!.fullName });
  } catch (err) {
    next(err);
  }
});

const scrapSchema = z.object({
  productId: z.string().min(3),
  actionType: z.enum(['SCRAP', 'REWORK']),
  reason: z.string().min(3),
});

router.post('/jobs/:id/scrap-rework', requirePermission('workshop:write'), (req, res, next) => {
  try {
    const body = scrapSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const job = queryOne<{ id: string; branch_id: string; warehouse_id: string; job_number: string }>(
      `SELECT id, branch_id, warehouse_id, job_number FROM workshop_jobs WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!job) throw new AppError(404, 'Workshop job not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, job.warehouse_id);

    const result = withTransaction(() => {
      const iss = issueStockFEFOAtomic({
        organizationId: orgId,
        branchId: job.branch_id,
        warehouseId: job.warehouse_id,
        txType: `WORKSHOP_${body.actionType}`,
        referenceType: 'WORKSHOP_JOB',
        referenceId: job.id,
        notes: `${body.actionType} replacement for ${job.job_number}: ${body.reason}`,
        postedBy: req.auth!.userId,
        items: [{ productId: body.productId, qty: 1 }],
      });

      const now = nowIso();
      for (const alloc of iss.allocatedBatches) {
        execute(
          `INSERT INTO workshop_material_issues
           (id, organization_id, job_id, warehouse_id, product_id, qty_issued, unit_cost, stock_tx_id, issued_by, issued_at, tx_type, batch_number, status, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
          [newId('wmi'), orgId, job.id, job.warehouse_id, alloc.productId, alloc.qty, alloc.unitCost, iss.txId, req.auth!.userId, now, body.actionType, alloc.batchNumber, body.reason],
        );
      }

      if (body.actionType === 'SCRAP') {
        execute(`UPDATE workshop_jobs SET scrap_qty = scrap_qty + 1, production_cost = production_cost + ? WHERE id = ?`, [
          iss.totalCost,
          job.id,
        ]);
      } else {
        execute(
          `UPDATE workshop_jobs SET rework_count = rework_count + 1, stage = 'REWORK_REQUIRED', qc_status = 'PENDING', qc_passed = NULL, production_cost = production_cost + ? WHERE id = ?`,
          [iss.totalCost, job.id],
        );
      }

      if (iss.totalCost > 0) {
        postBalancedJournal({
          organizationId: orgId,
          branchId: job.branch_id,
          sourceModule: 'WORKSHOP_SCRAP_REWORK',
          sourceId: job.id,
          description: `Workshop ${body.actionType} on ${job.job_number}`,
          postedBy: req.auth!.userId,
          lines: [
            { accountCode: '5300', debit: iss.totalCost, memo: `${body.actionType}: ${body.reason}` },
            { accountCode: '1320', credit: iss.totalCost, memo: 'Replacement blank/frame issued' },
          ],
        });
      }

      return { txNumber: iss.txNumber, cost: iss.totalCost };
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
