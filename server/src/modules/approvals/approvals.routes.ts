import { Router } from 'express';
import { z } from 'zod';
import { execute, newId, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { assertDepartmentAccess, requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';

const router = Router();
router.use(requireAuth);

interface ApprovalStageCfg {
  stage: number;
  roleCode: string;
  label: string;
}

interface ApprovalActionRow {
  id: string;
  request_id: string;
  stage: number;
  user_id: string;
  user_name: string;
  action: string;
  comments: string | null;
  previous_status: string;
  new_status: string;
  acted_at: string;
}

interface ApprovalDocumentLineItem {
  id: string;
  lineNo: number;
  code: string;
  description: string;
  uom: string;
  qtyPrimary: number;
  qtyPrimaryLabel?: string;
  qtySecondary?: number | null;
  qtySecondaryLabel?: string;
  qtyTertiary?: number | null;
  qtyTertiaryLabel?: string;
  unitCost: number;
  totalPrice: number;
  notes?: string | null;
}

interface ApprovalLinkedDocument {
  type: string;
  number: string;
  status: string;
  date: string | null;
  currency: string;
  totalAmount: number;
  notes: string | null;
  rejectionReason: string | null;
  metadata: Array<{ label: string; value: string }>;
  items: ApprovalDocumentLineItem[];
}

function parseStages(raw: string | null | undefined): ApprovalStageCfg[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ApprovalStageCfg[]) : [];
  } catch {
    return [];
  }
}

function resolveLinkedDepartmentId(orgId: string, transactionType: string, referenceId: string): string | null {
  if (transactionType === 'STOCK_ITEM_REQUEST') {
    const row = queryOne<{ department_id: string | null }>(
      `SELECT department_id FROM stock_item_requests WHERE id = ? AND organization_id = ?`,
      [referenceId, orgId],
    );
    return row?.department_id ?? null;
  }
  if (transactionType === 'DEPT_REQUISITION') {
    const row = queryOne<{ department_id: string | null }>(
      `SELECT department_id FROM department_requisitions WHERE id = ? AND organization_id = ?`,
      [referenceId, orgId],
    );
    return row?.department_id ?? null;
  }
  if (transactionType === 'STOCK_ADJUSTMENT') {
    const row = queryOne<{ department_id: string | null }>(
      `SELECT department_id FROM department_stock_adjustments WHERE id = ? AND organization_id = ?`,
      [referenceId, orgId],
    );
    return row?.department_id ?? null;
  }
  return null;
}

function loadLinkedDocument(orgId: string, transactionType: string, referenceId: string): ApprovalLinkedDocument | null {
  if (transactionType === 'STOCK_ITEM_REQUEST') {
    const header = queryOne<{
      id: string;
      request_number: string;
      request_date: string | null;
      status: string;
      currency: string | null;
      grand_total: number;
      notes: string | null;
      rejection_reason: string | null;
      department_name: string | null;
      warehouse_name: string | null;
      branch_name: string | null;
      requested_by_name: string | null;
      approved_by_name: string | null;
      approved_at: string | null;
      issued_by_name: string | null;
      issued_at: string | null;
    }>(
      `SELECT sir.*, w.name AS warehouse_name, b.name AS branch_name
       FROM stock_item_requests sir
       LEFT JOIN warehouses w ON w.id = sir.warehouse_id
       LEFT JOIN branches b ON b.id = sir.branch_id
       WHERE sir.id = ? AND sir.organization_id = ?`,
      [referenceId, orgId],
    );
    if (!header) return null;

    const items = queryAll<{
      id: string;
      line_no: number;
      item_code: string;
      item_description: string;
      uom: string;
      qty: number;
      unit_price: number;
      total_price: number;
      notes: string | null;
    }>(
      `SELECT id, line_no, item_code, item_description, uom, qty, unit_price, total_price, notes
       FROM stock_item_request_items
       WHERE request_id = ?
       ORDER BY line_no ASC`,
      [header.id],
    );

    const metadata: Array<{ label: string; value: string }> = [
      { label: 'Request Date', value: header.request_date || '—' },
      { label: 'Department', value: header.department_name || '—' },
      { label: 'Fulfilling Store', value: header.warehouse_name || 'Central Main Store' },
      { label: 'Requested By', value: header.requested_by_name || '—' },
    ];
    if (header.approved_by_name) {
      metadata.push({ label: 'Approved By', value: header.approved_by_name });
    }
    if (header.issued_by_name) {
      metadata.push({ label: 'Issued By', value: header.issued_by_name });
    }

    return {
      type: 'STOCK_ITEM_REQUEST',
      number: header.request_number,
      status: header.status,
      date: header.request_date,
      currency: header.currency || 'USD',
      totalAmount: Number(header.grand_total || 0),
      notes: header.notes,
      rejectionReason: header.rejection_reason,
      metadata,
      items: items.map((it) => ({
        id: it.id,
        lineNo: it.line_no,
        code: it.item_code,
        description: it.item_description,
        uom: it.uom,
        qtyPrimary: Number(it.qty || 0),
        qtyPrimaryLabel: 'Qty Requested',
        unitCost: Number(it.unit_price || 0),
        totalPrice: Number(it.total_price || 0),
        notes: it.notes,
      })),
    };
  }

  if (transactionType === 'PURCHASE_ORDER') {
    const header = queryOne<{
      id: string;
      po_number: string;
      status: string;
      total_amount: number;
      expected_date: string | null;
      notes: string | null;
      created_at: string;
      supplier_name: string | null;
      warehouse_name: string | null;
      branch_name: string | null;
      creator_name: string | null;
      approver_name: string | null;
    }>(
      `SELECT po.*, s.name AS supplier_name, w.name AS warehouse_name, b.name AS branch_name,
              uc.full_name AS creator_name, ua.full_name AS approver_name
       FROM purchase_orders po
       LEFT JOIN suppliers s ON s.id = po.supplier_id
       LEFT JOIN warehouses w ON w.id = po.warehouse_id
       LEFT JOIN branches b ON b.id = po.branch_id
       LEFT JOIN users uc ON uc.id = po.created_by
       LEFT JOIN users ua ON ua.id = po.approved_by
       WHERE po.id = ? AND po.organization_id = ?`,
      [referenceId, orgId],
    );
    if (!header) return null;

    const items = queryAll<{
      id: string;
      qty_ordered: number;
      qty_received: number;
      unit_price: number;
      sku: string | null;
      product_code: string | null;
      product_name: string | null;
      purchase_uom: string | null;
    }>(
      `SELECT poi.id, poi.qty_ordered, poi.qty_received, poi.unit_price,
              p.sku, p.product_code, p.name AS product_name, p.purchase_uom
       FROM purchase_order_items poi
       LEFT JOIN products p ON p.id = poi.product_id
       WHERE poi.purchase_order_id = ?
       ORDER BY p.name ASC`,
      [header.id],
    );

    const metadata: Array<{ label: string; value: string }> = [
      { label: 'Supplier', value: header.supplier_name || '—' },
      { label: 'Receiving Store', value: header.warehouse_name || 'Central Main Store' },
      { label: 'Expected Date', value: header.expected_date || '—' },
      { label: 'Prepared By', value: header.creator_name || '—' },
    ];
    if (header.approver_name) {
      metadata.push({ label: 'Approved By', value: header.approver_name });
    }

    return {
      type: 'PURCHASE_ORDER',
      number: header.po_number,
      status: header.status,
      date: header.created_at,
      currency: 'USD',
      totalAmount: Number(header.total_amount || 0),
      notes: header.notes,
      rejectionReason: null,
      metadata,
      items: items.map((it, idx) => ({
        id: it.id,
        lineNo: idx + 1,
        code: it.sku || it.product_code || '—',
        description: it.product_name || 'Unknown product',
        uom: it.purchase_uom || 'UNIT',
        qtyPrimary: Number(it.qty_ordered || 0),
        qtyPrimaryLabel: 'Ordered',
        qtySecondary: Number(it.qty_received || 0),
        qtySecondaryLabel: 'Received',
        unitCost: Number(it.unit_price || 0),
        totalPrice: Number(it.qty_ordered || 0) * Number(it.unit_price || 0),
      })),
    };
  }

  if (transactionType === 'WAREHOUSE_TRANSFER') {
    const header = queryOne<{
      id: string;
      transfer_number: string;
      status: string;
      notes: string | null;
      created_at: string;
      dispatched_at: string | null;
      received_at: string | null;
      from_branch_name: string | null;
      from_warehouse_name: string | null;
      to_branch_name: string | null;
      to_warehouse_name: string | null;
      requester_name: string | null;
      approver_name: string | null;
    }>(
      `SELECT wt.*,
              fb.name AS from_branch_name, fw.name AS from_warehouse_name,
              tb.name AS to_branch_name, tw.name AS to_warehouse_name,
              ur.full_name AS requester_name, ua.full_name AS approver_name
       FROM warehouse_transfers wt
       LEFT JOIN branches fb ON fb.id = wt.from_branch_id
       LEFT JOIN warehouses fw ON fw.id = wt.from_warehouse_id
       LEFT JOIN branches tb ON tb.id = wt.to_branch_id
       LEFT JOIN warehouses tw ON tw.id = wt.to_warehouse_id
       LEFT JOIN users ur ON ur.id = wt.requested_by
       LEFT JOIN users ua ON ua.id = wt.approved_by
       WHERE wt.id = ? AND wt.organization_id = ?`,
      [referenceId, orgId],
    );
    if (!header) return null;

    const items = queryAll<{
      id: string;
      qty_requested: number;
      qty_dispatched: number;
      qty_received: number;
      unit_cost: number;
      sku: string | null;
      product_code: string | null;
      product_name: string | null;
      issue_uom: string | null;
    }>(
      `SELECT wti.id, wti.qty_requested, wti.qty_dispatched, wti.qty_received, wti.unit_cost,
              p.sku, p.product_code, p.name AS product_name, p.issue_uom
       FROM warehouse_transfer_items wti
       LEFT JOIN products p ON p.id = wti.product_id
       WHERE wti.transfer_id = ?
       ORDER BY p.name ASC`,
      [header.id],
    );

    const totalAmount = items.reduce((acc, it) => acc + Number(it.qty_requested || 0) * Number(it.unit_cost || 0), 0);
    const metadata: Array<{ label: string; value: string }> = [
      { label: 'From Store', value: `${header.from_warehouse_name || '—'}${header.from_branch_name ? ` (${header.from_branch_name})` : ''}` },
      { label: 'To Store', value: `${header.to_warehouse_name || '—'}${header.to_branch_name ? ` (${header.to_branch_name})` : ''}` },
      { label: 'Requested By', value: header.requester_name || '—' },
      { label: 'Dispatched At', value: header.dispatched_at ? header.dispatched_at.slice(0, 16).replace('T', ' ') : '—' },
    ];
    if (header.approver_name) {
      metadata.push({ label: 'Approved By', value: header.approver_name });
    }
    if (header.received_at) {
      metadata.push({ label: 'Received At', value: header.received_at.slice(0, 16).replace('T', ' ') });
    }

    return {
      type: 'WAREHOUSE_TRANSFER',
      number: header.transfer_number,
      status: header.status,
      date: header.created_at,
      currency: 'USD',
      totalAmount,
      notes: header.notes,
      rejectionReason: null,
      metadata,
      items: items.map((it, idx) => ({
        id: it.id,
        lineNo: idx + 1,
        code: it.sku || it.product_code || '—',
        description: it.product_name || 'Unknown product',
        uom: it.issue_uom || 'UNIT',
        qtyPrimary: Number(it.qty_requested || 0),
        qtyPrimaryLabel: 'Requested',
        qtySecondary: Number(it.qty_dispatched || 0),
        qtySecondaryLabel: 'Dispatched',
        qtyTertiary: Number(it.qty_received || 0),
        qtyTertiaryLabel: 'Received',
        unitCost: Number(it.unit_cost || 0),
        totalPrice: Number(it.qty_requested || 0) * Number(it.unit_cost || 0),
      })),
    };
  }

  if (transactionType === 'DEPT_REQUISITION') {
    const header = queryOne<{
      id: string;
      req_number: string;
      status: string;
      notes: string | null;
      created_at: string;
      department_name: string | null;
      warehouse_name: string | null;
      requester_name: string | null;
    }>(
      `SELECT dr.*, d.name AS department_name, w.name AS warehouse_name, u.full_name AS requester_name
       FROM department_requisitions dr
       LEFT JOIN departments d ON d.id = dr.department_id
       LEFT JOIN warehouses w ON w.id = dr.warehouse_id
       LEFT JOIN users u ON u.id = dr.requested_by
       WHERE dr.id = ? AND dr.organization_id = ?`,
      [referenceId, orgId],
    );
    if (!header) return null;

    const items = queryAll<{
      id: string;
      qty_requested: number;
      qty_issued: number;
      qty_consumed: number;
      sku: string | null;
      product_code: string | null;
      product_name: string | null;
      issue_uom: string | null;
      standard_cost: number | null;
    }>(
      `SELECT dri.id, dri.qty_requested, dri.qty_issued, dri.qty_consumed,
              p.sku, p.product_code, p.name AS product_name, p.issue_uom, p.standard_cost
       FROM department_requisition_items dri
       LEFT JOIN products p ON p.id = dri.product_id
       WHERE dri.requisition_id = ?
       ORDER BY p.name ASC`,
      [header.id],
    );

    const totalAmount = items.reduce((acc, it) => acc + Number(it.qty_requested || 0) * Number(it.standard_cost || 0), 0);

    return {
      type: 'DEPT_REQUISITION',
      number: header.req_number,
      status: header.status,
      date: header.created_at,
      currency: 'USD',
      totalAmount,
      notes: header.notes,
      rejectionReason: null,
      metadata: [
        { label: 'Department', value: header.department_name || '—' },
        { label: 'Issuing Store', value: header.warehouse_name || 'Central Main Store' },
        { label: 'Requested By', value: header.requester_name || '—' },
      ],
      items: items.map((it, idx) => ({
        id: it.id,
        lineNo: idx + 1,
        code: it.sku || it.product_code || '—',
        description: it.product_name || 'Unknown product',
        uom: it.issue_uom || 'UNIT',
        qtyPrimary: Number(it.qty_requested || 0),
        qtyPrimaryLabel: 'Requested',
        qtySecondary: Number(it.qty_issued || 0),
        qtySecondaryLabel: 'Issued',
        qtyTertiary: Number(it.qty_consumed || 0),
        qtyTertiaryLabel: 'Consumed',
        unitCost: Number(it.standard_cost || 0),
        totalPrice: Number(it.qty_requested || 0) * Number(it.standard_cost || 0),
      })),
    };
  }

  if (transactionType === 'STOCK_ADJUSTMENT') {
    const row = queryOne<{
      id: string;
      adjustment_number: string;
      status: string;
      adjustment_type: string;
      batch_number: string;
      expiry_date: string | null;
      qty: number;
      unit_cost: number;
      reason: string;
      rejection_reason: string | null;
      requested_by_name: string | null;
      approved_by_name: string | null;
      created_at: string;
      department_name: string | null;
      sku: string | null;
      product_code: string | null;
      product_name: string | null;
      issue_uom: string | null;
    }>(
      `SELECT dsa.*, d.name AS department_name,
              p.sku, p.product_code, p.name AS product_name, p.issue_uom
       FROM department_stock_adjustments dsa
       LEFT JOIN departments d ON d.id = dsa.department_id
       LEFT JOIN products p ON p.id = dsa.product_id
       WHERE dsa.id = ? AND dsa.organization_id = ?`,
      [referenceId, orgId],
    );
    if (!row) return null;

    const totalAmount = Number(row.qty || 0) * Number(row.unit_cost || 0);
    const metadata: Array<{ label: string; value: string }> = [
      { label: 'Department', value: row.department_name || '—' },
      { label: 'Adjustment Type', value: row.adjustment_type },
      { label: 'Batch #', value: row.batch_number || '—' },
      { label: 'Expiry Date', value: row.expiry_date || '—' },
      { label: 'Requested By', value: row.requested_by_name || '—' },
    ];
    if (row.approved_by_name) {
      metadata.push({ label: 'Approved By', value: row.approved_by_name });
    }

    return {
      type: 'STOCK_ADJUSTMENT',
      number: row.adjustment_number,
      status: row.status,
      date: row.created_at,
      currency: 'USD',
      totalAmount,
      notes: row.reason,
      rejectionReason: row.rejection_reason,
      metadata,
      items: [
        {
          id: row.id,
          lineNo: 1,
          code: row.sku || row.product_code || '—',
          description: row.product_name || 'Unknown product',
          uom: row.issue_uom || 'UNIT',
          qtyPrimary: Number(row.qty || 0),
          qtyPrimaryLabel: 'Adjusted Qty',
          unitCost: Number(row.unit_cost || 0),
          totalPrice: totalAmount,
          notes: row.reason,
        },
      ],
    };
  }

  return null;
}

router.get('/', requirePermission('approvals:read', 'approvals:act', 'approvals:approve', 'approvals:reject', 'system_config:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  const workflows = queryAll(`SELECT * FROM approval_workflows WHERE organization_id = ? ORDER BY name`, [orgId]);
  const rawRequests = queryAll<Record<string, unknown>>(
    `SELECT ar.*, aw.name AS workflow_name, aw.approval_mode AS workflow_mode, aw.stages_json,
            b.name AS branch_name, u.full_name AS requester_name,
            sir.department_id AS sir_department_id, sir.department_name AS sir_department_name,
            dr.department_id AS dr_department_id, dr_dept.name AS dr_department_name,
            dsa.department_id AS dsa_department_id, dsa_dept.name AS dsa_department_name
     FROM approval_requests ar
     JOIN approval_workflows aw ON aw.id = ar.workflow_id
     JOIN branches b ON b.id = ar.branch_id
     LEFT JOIN users u ON u.id = ar.requested_by
     LEFT JOIN stock_item_requests sir ON ar.transaction_type = 'STOCK_ITEM_REQUEST' AND sir.id = ar.reference_id
     LEFT JOIN department_requisitions dr ON ar.transaction_type = 'DEPT_REQUISITION' AND dr.id = ar.reference_id
     LEFT JOIN departments dr_dept ON dr_dept.id = dr.department_id
     LEFT JOIN department_stock_adjustments dsa ON ar.transaction_type = 'STOCK_ADJUSTMENT' AND dsa.id = ar.reference_id
     LEFT JOIN departments dsa_dept ON dsa_dept.id = dsa.department_id
     WHERE ar.organization_id = ?
     ORDER BY ar.created_at DESC`,
    [orgId],
  ).filter((ar) => {
    if (req.auth!.isSuperAdmin) return true;
    if (!req.auth!.allowedBranchIds.includes(String(ar.branch_id))) return false;
    if (req.auth!.hasOrgWideDepartmentAccess) return true;
    const txType = String(ar.transaction_type);
    if (txType === 'STOCK_ITEM_REQUEST') {
      const deptId = ar.sir_department_id ? String(ar.sir_department_id) : '';
      return Boolean(deptId && req.auth!.allowedDepartmentIds.includes(deptId));
    }
    if (txType === 'DEPT_REQUISITION') {
      const deptId = ar.dr_department_id ? String(ar.dr_department_id) : '';
      return Boolean(deptId && req.auth!.allowedDepartmentIds.includes(deptId));
    }
    if (txType === 'STOCK_ADJUSTMENT') {
      const deptId = ar.dsa_department_id ? String(ar.dsa_department_id) : '';
      return Boolean(deptId && req.auth!.allowedDepartmentIds.includes(deptId));
    }
    return true;
  });

  const allowedRequestIds = new Set(rawRequests.map((r) => String(r.id)));
  const actions = queryAll<ApprovalActionRow>(
    `SELECT aa.* FROM approval_actions aa JOIN approval_requests ar ON ar.id = aa.request_id WHERE ar.organization_id = ? ORDER BY aa.acted_at DESC`,
    [orgId],
  ).filter((a) => req.auth!.isSuperAdmin || allowedRequestIds.has(String(a.request_id)));

  const actionsByRequest = new Map<string, ApprovalActionRow[]>();
  for (const act of actions) {
    const list = actionsByRequest.get(act.request_id) || [];
    list.push(act);
    actionsByRequest.set(act.request_id, list);
  }

  const requests = rawRequests.map((ar) => {
    const stages = parseStages(String(ar.stages_json || '[]'));
    const reqActions = actionsByRequest.get(String(ar.id)) || [];
    const latestAction = reqActions[0] || null;
    const departmentName =
      (ar.sir_department_name as string | null) ||
      (ar.dr_department_name as string | null) ||
      (ar.dsa_department_name as string | null) ||
      null;
    return {
      ...ar,
      department_name: departmentName,
      total_stages: stages.length || 1,
      action_count: reqActions.length,
      last_action_at: latestAction?.acted_at ?? null,
      last_actor_name: latestAction?.user_name ?? null,
    };
  });

  res.json({ workflows, requests, actions });
});

router.get('/requests/:id', requirePermission('approvals:read', 'approvals:act', 'approvals:approve', 'approvals:reject', 'system_config:read'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const requestId = String(req.params.id);

    const ar = queryOne<{
      id: string;
      organization_id: string;
      branch_id: string;
      workflow_id: string;
      transaction_type: string;
      reference_id: string;
      reference_number: string;
      amount: number;
      current_stage: number;
      status: string;
      requested_by: string;
      created_at: string;
      workflow_name: string;
      workflow_mode: string;
      workflow_min_amount: number;
      stages_json: string;
      branch_name: string;
      requester_name: string | null;
      requester_email: string | null;
    }>(
      `SELECT ar.*, aw.name AS workflow_name, aw.approval_mode AS workflow_mode,
              aw.min_amount AS workflow_min_amount, aw.stages_json,
              b.name AS branch_name, u.full_name AS requester_name, u.email AS requester_email
       FROM approval_requests ar
       JOIN approval_workflows aw ON aw.id = ar.workflow_id
       JOIN branches b ON b.id = ar.branch_id
       LEFT JOIN users u ON u.id = ar.requested_by
       WHERE ar.id = ? AND ar.organization_id = ?`,
      [requestId, orgId],
    );

    if (!ar) throw new AppError(404, 'Approval request not found', 'NOT_FOUND');

    if (!req.auth!.isSuperAdmin && !req.auth!.allowedBranchIds.includes(ar.branch_id)) {
      throw new AppError(403, 'Branch access denied for this approval request', 'FORBIDDEN');
    }

    if (
      !req.auth!.hasOrgWideDepartmentAccess &&
      (ar.transaction_type === 'STOCK_ITEM_REQUEST' ||
        ar.transaction_type === 'DEPT_REQUISITION' ||
        ar.transaction_type === 'STOCK_ADJUSTMENT')
    ) {
      const deptId = resolveLinkedDepartmentId(orgId, ar.transaction_type, ar.reference_id);
      if (!deptId) {
        throw new AppError(403, 'Department access denied for this approval request', 'DEPARTMENT_FORBIDDEN');
      }
      assertDepartmentAccess(req.auth!, deptId);
    }

    const rawStages = parseStages(ar.stages_json);
    const actions = queryAll<ApprovalActionRow>(
      `SELECT * FROM approval_actions WHERE request_id = ? ORDER BY acted_at ASC, stage ASC`,
      [ar.id],
    );

    const actionByStage = new Map<number, ApprovalActionRow>();
    for (const act of actions) {
      actionByStage.set(act.stage, act);
    }

    const stages = rawStages.map((s) => {
      const matchedAction = actionByStage.get(s.stage) || null;
      let status: 'COMPLETED' | 'CURRENT' | 'REJECTED' | 'PENDING' = 'PENDING';
      if (matchedAction) {
        status = matchedAction.action === 'REJECTED' ? 'REJECTED' : 'COMPLETED';
      } else if (ar.status === 'PENDING' && s.stage === ar.current_stage) {
        status = 'CURRENT';
      } else if (ar.status === 'APPROVED' && s.stage <= ar.current_stage) {
        status = 'COMPLETED';
      }
      return {
        ...s,
        status,
        action: matchedAction,
      };
    });

    const document = loadLinkedDocument(orgId, ar.transaction_type, ar.reference_id);

    const auditLogs = queryAll<{
      id: string;
      action: string;
      actor_name: string | null;
      details_json: string | null;
      created_at: string;
    }>(
      `SELECT a.id, a.action, u.full_name AS actor_name, a.details_json, a.created_at
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.organization_id = ? AND a.entity_type = 'APPROVAL_REQUEST' AND a.entity_id = ?
       ORDER BY a.created_at DESC
       LIMIT 50`,
      [orgId, ar.id],
    );

    const currentStageCfg = rawStages.find((s) => s.stage === ar.current_stage) || null;
    const userRoleCodes = req.auth!.roleCodes && req.auth!.roleCodes.length > 0 ? req.auth!.roleCodes : [req.auth!.roleCode];
    const canActOnCurrentStage =
      ar.status === 'PENDING' &&
      (!currentStageCfg || req.auth!.isSuperAdmin || userRoleCodes.includes(currentStageCfg.roleCode));

    const departmentName =
      document?.metadata.find((m) => m.label === 'Department')?.value ?? null;

    res.json({
      request: {
        id: ar.id,
        workflow_id: ar.workflow_id,
        workflow_name: ar.workflow_name,
        workflow_mode: ar.workflow_mode,
        workflow_min_amount: ar.workflow_min_amount,
        transaction_type: ar.transaction_type,
        reference_id: ar.reference_id,
        reference_number: ar.reference_number,
        amount: ar.amount,
        current_stage: ar.current_stage,
        status: ar.status,
        branch_id: ar.branch_id,
        branch_name: ar.branch_name,
        requested_by: ar.requested_by,
        requester_name: ar.requester_name,
        requester_email: ar.requester_email,
        created_at: ar.created_at,
        total_stages: rawStages.length || 1,
        department_name: departmentName,
      },
      stages,
      actions,
      document,
      auditLogs,
      canActOnCurrentStage,
      requiredStageRole: currentStageCfg?.roleCode ?? null,
    });
  } catch (err) {
    next(err);
  }
});

const wfSchema = z.object({
  name: z.string().min(3),
  transactionType: z.enum(['PURCHASE_ORDER', 'WAREHOUSE_TRANSFER', 'STOCK_ADJUSTMENT', 'DEPT_REQUISITION', 'STOCK_ITEM_REQUEST']),
  approvalMode: z.enum(['SEQUENTIAL', 'PARALLEL']).default('SEQUENTIAL'),
  minAmount: z.number().min(0).default(0),
  stages: z.array(z.object({ stage: z.number().int().positive(), roleCode: z.string().min(2), label: z.string().min(2) })).min(1),
});

router.post('/workflows', requirePermission('approvals:manage', 'system_config:create', 'org:write'), (req, res, next) => {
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

router.post('/requests/:id/act', requirePermission('approvals:act', 'approvals:approve', 'approvals:reject', 'procurement:approve', 'transfers:approve', 'stock_requests:approve'), (req, res, next) => {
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
    if (!req.auth!.isSuperAdmin && !req.auth!.allowedBranchIds.includes(ar.branch_id)) {
      throw new AppError(403, 'Branch access denied for this approval request', 'FORBIDDEN');
    }
    if (ar.status !== 'PENDING') throw new AppError(400, 'Approval request already finalized', 'ALREADY_FINALIZED');

    if (ar.transaction_type === 'STOCK_ITEM_REQUEST' && !req.auth!.hasOrgWideDepartmentAccess) {
      const sir = queryOne<{ department_id: string | null }>(
        `SELECT department_id FROM stock_item_requests WHERE id = ? AND organization_id = ?`,
        [ar.reference_id, orgId],
      );
      if (!sir?.department_id) {
        throw new AppError(403, 'Department access denied', 'DEPARTMENT_FORBIDDEN');
      }
      assertDepartmentAccess(req.auth!, sir.department_id);
    }

    const wf = queryOne<{ stages_json: string }>(`SELECT stages_json FROM approval_workflows WHERE id = ?`, [ar.workflow_id]);
    const stages = wf ? (JSON.parse(wf.stages_json) as Array<{ stage: number; roleCode: string; label: string }>) : [];
    const currentStageCfg = stages.find((s) => s.stage === ar.current_stage);

    const userRoleCodes = req.auth!.roleCodes && req.auth!.roleCodes.length > 0 ? req.auth!.roleCodes : [req.auth!.roleCode];
    if (currentStageCfg && !req.auth!.isSuperAdmin && !userRoleCodes.includes(currentStageCfg.roleCode)) {
      throw new AppError(403, `Stage ${ar.current_stage} requires role ${currentStageCfg.roleCode}`, 'STAGE_ROLE_REQUIRED');
    }

    withTransaction(() => {
      let nextStatus = ar.status;
      let nextStage = ar.current_stage;

      if (body.action === 'REJECTED') {
        nextStatus = 'REJECTED';
        if (ar.transaction_type === 'PURCHASE_ORDER') {
          execute(`UPDATE purchase_orders SET status = 'REJECTED' WHERE id = ?`, [ar.reference_id]);
        } else if (ar.transaction_type === 'STOCK_ITEM_REQUEST') {
          execute(
            `UPDATE stock_item_requests SET status = 'REJECTED', rejection_reason = ?, updated_at = ? WHERE id = ? AND organization_id = ?`,
            [body.comments ?? 'Rejected via approvals workflow', nowIso(), ar.reference_id, orgId],
          );
        }
      } else if (ar.current_stage >= stages.length) {
        nextStatus = 'APPROVED';
        if (ar.transaction_type === 'PURCHASE_ORDER') {
          execute(`UPDATE purchase_orders SET status = 'ISSUED', approved_by = ? WHERE id = ?`, [req.auth!.userId, ar.reference_id]);
        } else if (ar.transaction_type === 'STOCK_ITEM_REQUEST') {
          execute(
            `UPDATE stock_item_requests
             SET status = 'APPROVED', approved_by_user_id = ?, approved_by_name = ?, approved_at = ?, rejection_reason = NULL, updated_at = ?
             WHERE id = ? AND organization_id = ?`,
            [req.auth!.userId, req.auth!.fullName, nowIso(), nowIso(), ar.reference_id, orgId],
          );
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
