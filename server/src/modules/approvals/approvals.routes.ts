import { Router } from 'express';
import { z } from 'zod';
import { execute, newId, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';

const router = Router();
router.use(requireAuth);

router.get('/', (req, res) => {
  const orgId = req.auth!.organizationId;
  const workflows = queryAll(`SELECT * FROM approval_workflows WHERE organization_id = ? ORDER BY name`, [orgId]);
  const requests = queryAll(
    `SELECT ar.*, aw.name AS workflow_name, aw.stages_json, b.name AS branch_name, u.full_name AS requester_name
     FROM approval_requests ar
     JOIN approval_workflows aw ON aw.id = ar.workflow_id
     JOIN branches b ON b.id = ar.branch_id
     LEFT JOIN users u ON u.id = ar.requested_by
     WHERE ar.organization_id = ?
     ORDER BY ar.created_at DESC`,
    [orgId],
  );
  const actions = queryAll(
    `SELECT aa.* FROM approval_actions aa JOIN approval_requests ar ON ar.id = aa.request_id WHERE ar.organization_id = ? ORDER BY aa.acted_at DESC`,
    [orgId],
  );
  res.json({ workflows, requests, actions });
});

const wfSchema = z.object({
  name: z.string().min(3),
  transactionType: z.enum(['PURCHASE_ORDER', 'WAREHOUSE_TRANSFER', 'STOCK_ADJUSTMENT', 'DEPT_REQUISITION']),
  approvalMode: z.enum(['SEQUENTIAL', 'PARALLEL']).default('SEQUENTIAL'),
  minAmount: z.number().min(0).default(0),
  stages: z.array(z.object({ stage: z.number().int().positive(), roleCode: z.string().min(2), label: z.string().min(2) })).min(1),
});

router.post('/workflows', requirePermission('org:write'), (req, res, next) => {
  try {
    const body = wfSchema.parse(req.body);
    const id = newId('wf');
    execute(
      `INSERT INTO approval_workflows (id, organization_id, name, transaction_type, approval_mode, min_amount, stages_json, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
      [id, req.auth!.organizationId, body.name, body.transactionType, body.approvalMode, body.minAmount, JSON.stringify(body.stages)],
    );
    res.status(201).json({ id });
  } catch (err) {
    next(err);
  }
});

const actSchema = z.object({
  action: z.enum(['APPROVED', 'REJECTED']),
  comments: z.string().optional(),
});

router.post('/requests/:id/act', requirePermission('approvals:act', 'procurement:approve', 'transfers:approve'), (req, res, next) => {
  try {
    const body = actSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const ar = queryOne<{
      id: string;
      branch_id: string;
      workflow_id: string;
      transaction_type: string;
      reference_id: string;
      current_stage: number;
      status: string;
    }>(`SELECT * FROM approval_requests WHERE id = ? AND organization_id = ?`, [String(req.params.id), orgId]);

    if (!ar) throw new AppError(404, 'Approval request not found', 'NOT_FOUND');
    if (ar.status !== 'PENDING') throw new AppError(400, 'Approval request already finalized', 'ALREADY_FINALIZED');

    const wf = queryOne<{ stages_json: string }>(`SELECT stages_json FROM approval_workflows WHERE id = ?`, [ar.workflow_id]);
    const stages = wf ? (JSON.parse(wf.stages_json) as Array<{ stage: number; roleCode: string; label: string }>) : [];
    const currentStageCfg = stages.find((s) => s.stage === ar.current_stage);

    if (currentStageCfg && !req.auth!.isSuperAdmin && req.auth!.roleCode !== currentStageCfg.roleCode) {
      throw new AppError(403, `Stage ${ar.current_stage} requires role ${currentStageCfg.roleCode}`, 'STAGE_ROLE_REQUIRED');
    }

    withTransaction(() => {
      let nextStatus = ar.status;
      let nextStage = ar.current_stage;

      if (body.action === 'REJECTED') {
        nextStatus = 'REJECTED';
        if (ar.transaction_type === 'PURCHASE_ORDER') {
          execute(`UPDATE purchase_orders SET status = 'REJECTED' WHERE id = ?`, [ar.reference_id]);
        }
      } else if (ar.current_stage >= stages.length) {
        nextStatus = 'APPROVED';
        if (ar.transaction_type === 'PURCHASE_ORDER') {
          execute(`UPDATE purchase_orders SET status = 'ISSUED', approved_by = ? WHERE id = ?`, [req.auth!.userId, ar.reference_id]);
        }
      } else {
        nextStage = ar.current_stage + 1;
      }

      execute(`UPDATE approval_requests SET current_stage = ?, status = ? WHERE id = ?`, [nextStage, nextStatus, ar.id]);
      execute(
        `INSERT INTO approval_actions (id, request_id, stage, user_id, user_name, action, comments, previous_status, new_status, acted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [newId('aact'), ar.id, ar.current_stage, req.auth!.userId, req.auth!.fullName, body.action, body.comments ?? null, ar.status, nextStatus, nowIso()],
      );

      recordAudit({
        organizationId: orgId,
        branchId: ar.branch_id,
        userId: req.auth!.userId,
        action: `APPROVAL_${body.action}`,
        entityType: 'APPROVAL_REQUEST',
        entityId: ar.id,
        details: { stage: ar.current_stage, newStatus: nextStatus },
      });
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
