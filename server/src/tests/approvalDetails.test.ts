import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { initDatabase, closeDatabase, execute, newId, nowIso, queryOne } from '../database/db.ts';
import { seedOphthalmologyHospitalData, seedRolesForOrganization } from '../database/seedOphthalmology.ts';
import { createApp } from '../app.ts';
import { env } from '../config/env.ts';

describe('Approval Workflow Request Details API', () => {
  let server: http.Server;
  let baseUrl = '';
  let adminToken = '';
  let otherDeptHeadToken = '';
  let opdDeptHeadToken = '';
  let orgId = '';
  let branchId = '';
  let warehouseId = '';
  let opdDeptId = '';
  let otherDeptId = '';
  let poApprovalId = '';
  let sirApprovalId = '';

  async function api(path: string, options: { method?: string; body?: unknown; token?: string } = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method: options.method || 'GET',
      headers: {
        Authorization: `Bearer ${options.token || adminToken}`,
        'Content-Type': 'application/json',
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }

  beforeAll(async () => {
    initDatabase(':memory:');
    orgId = newId('org');
    const adminId = newId('usr');
    const opdHeadId = newId('usr');
    const otherHeadId = newId('usr');
    const now = nowIso();

    execute(
      `INSERT INTO organizations (id, code, name, base_currency, fiscal_year_start, tax_rate, created_at)
       VALUES (?, 'APR-TEST', 'Approval Test Hospital', 'USD', '01-01', 0, ?)`,
      [orgId, now],
    );
    seedRolesForOrganization(orgId);

    const superRole = queryOne<{ id: string }>(`SELECT id FROM roles WHERE organization_id = ? AND code = 'SUPER_ADMIN'`, [orgId])!;
    const deptHeadRole = queryOne<{ id: string }>(`SELECT id FROM roles WHERE organization_id = ? AND code = 'DEPARTMENT_HEAD'`, [orgId])!;
    const approvalsRoleId = newId('role');
    execute(
      `INSERT INTO roles (id, organization_id, code, name, description, permissions_json, is_system, created_at)
       VALUES (?, ?, 'DEPT_APPROVAL_VIEWER', 'Dept Approval Viewer', 'Read approvals for own department', ?, 0, ?)`,
      [approvalsRoleId, orgId, JSON.stringify(['approvals:read', 'departments:read', 'stock_requests:read']), now],
    );
    const permRows = ['approvals:read', 'departments:read', 'stock_requests:read'];
    for (const code of permRows) {
      execute(`INSERT OR IGNORE INTO role_permissions (role_id, permission_code) VALUES (?, ?)`, [approvalsRoleId, code]);
    }

    for (const [id, email, name, roleId] of [
      [adminId, 'admin@apr.test', 'Admin User', superRole.id],
      [opdHeadId, 'opd@apr.test', 'OPD Head', deptHeadRole.id],
      [otherHeadId, 'or@apr.test', 'OR Head', deptHeadRole.id],
    ] as const) {
      execute(
        `INSERT INTO users (id, organization_id, role_id, email, password_hash, full_name, status, created_at)
         VALUES (?, ?, ?, ?, 'hash', ?, 'ACTIVE', ?)`,
        [id, orgId, roleId, email, name, now],
      );
    }

    execute(`INSERT OR IGNORE INTO user_roles (user_id, role_id, is_primary, assigned_at) VALUES (?, ?, 0, ?)`, [opdHeadId, approvalsRoleId, now]);
    execute(`INSERT OR IGNORE INTO user_roles (user_id, role_id, is_primary, assigned_at) VALUES (?, ?, 0, ?)`, [otherHeadId, approvalsRoleId, now]);

    seedOphthalmologyHospitalData(orgId, adminId);

    branchId = queryOne<{ id: string }>(`SELECT id FROM branches WHERE organization_id = ? LIMIT 1`, [orgId])!.id;
    warehouseId = queryOne<{ id: string }>(`SELECT id FROM warehouses WHERE organization_id = ? LIMIT 1`, [orgId])!.id;
    opdDeptId = queryOne<{ id: string }>(`SELECT id FROM departments WHERE organization_id = ? AND code = 'OPD-01'`, [orgId])!.id;
    otherDeptId = queryOne<{ id: string }>(`SELECT id FROM departments WHERE organization_id = ? AND code = 'OR-01'`, [orgId])!.id;

    for (const [uid, deptId] of [
      [opdHeadId, opdDeptId],
      [otherHeadId, otherDeptId],
    ] as const) {
      execute(`INSERT OR IGNORE INTO user_branch_access (user_id, branch_id) VALUES (?, ?)`, [uid, branchId]);
      execute(`INSERT OR IGNORE INTO user_warehouse_access (user_id, warehouse_id) VALUES (?, ?)`, [uid, warehouseId]);
      execute(`INSERT OR IGNORE INTO user_department_access (user_id, department_id) VALUES (?, ?)`, [uid, deptId]);
    }

    const poWf = queryOne<{ id: string }>(
      `SELECT id FROM approval_workflows WHERE organization_id = ? AND transaction_type = 'PURCHASE_ORDER' LIMIT 1`,
      [orgId],
    )!;
    const supplier = queryOne<{ id: string }>(`SELECT id FROM suppliers WHERE organization_id = ? LIMIT 1`, [orgId])!;
    const product = queryOne<{ id: string; sku: string; name: string }>(
      `SELECT id, sku, name FROM products WHERE organization_id = ? LIMIT 1`,
      [orgId],
    )!;

    // Seed a multi-stage Purchase Order + Approval Request
    const poId = newId('po');
    execute(
      `INSERT INTO purchase_orders (id, organization_id, branch_id, warehouse_id, supplier_id, po_number, status, total_amount, expected_date, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, 'PO-TEST-9001', 'PENDING_APPROVAL', 3500, '2026-12-30', 'Urgent surgical lens replenishment', ?, ?)`,
      [poId, orgId, branchId, warehouseId, supplier.id, adminId, now],
    );
    execute(
      `INSERT INTO purchase_order_items (id, purchase_order_id, product_id, qty_ordered, qty_received, unit_price)
       VALUES (?, ?, ?, 10, 0, 350)`,
      [newId('poi'), poId, product.id],
    );
    poApprovalId = newId('ar');
    execute(
      `INSERT INTO approval_requests (id, organization_id, branch_id, workflow_id, transaction_type, reference_id, reference_number, amount, current_stage, status, requested_by, created_at)
       VALUES (?, ?, ?, ?, 'PURCHASE_ORDER', ?, 'PO-TEST-9001', 3500, 1, 'PENDING', ?, ?)`,
      [poApprovalId, orgId, branchId, poWf.id, poId, adminId, now],
    );

    // Seed a Stock Item Request workflow + linked department request
    const sirWfId = newId('wf');
    execute(
      `INSERT INTO approval_workflows (id, organization_id, name, transaction_type, approval_mode, min_amount, stages_json, is_active)
       VALUES (?, ?, 'Department Stock Request Approval', 'STOCK_ITEM_REQUEST', 'SEQUENTIAL', 0, ?, 1)`,
      [sirWfId, orgId, JSON.stringify([{ stage: 1, roleCode: 'STORE_MANAGER', label: 'Store Manager Review' }])],
    );
    const sirId = newId('sir');
    sirApprovalId = newId('ar');
    execute(
      `INSERT INTO stock_item_requests (id, organization_id, branch_id, warehouse_id, department_id, department_name, request_number, request_date, status, currency, grand_total, notes, requested_by_user_id, requested_by_name, requested_at, approval_request_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'OPD (Outpatient Department)', 'SIR-TEST-001', '2026-12-23', 'PENDING_APPROVAL', 'USD', 240, 'Clinic weekly restock', ?, 'OPD Head', ?, ?, ?, ?)`,
      [sirId, orgId, branchId, warehouseId, opdDeptId, opdHeadId, now, sirApprovalId, now, now],
    );
    execute(
      `INSERT INTO stock_item_request_items (id, request_id, line_no, product_id, item_code, item_description, uom, qty, unit_price, total_price, notes)
       VALUES (?, ?, 1, ?, ?, ?, 'BOX', 4, 60, 240, 'FEFO preferred')`,
      [newId('siri'), sirId, product.id, product.sku, product.name],
    );
    execute(
      `INSERT INTO approval_requests (id, organization_id, branch_id, workflow_id, transaction_type, reference_id, reference_number, amount, current_stage, status, requested_by, created_at)
       VALUES (?, ?, ?, ?, 'STOCK_ITEM_REQUEST', ?, 'SIR-TEST-001', 240, 1, 'PENDING', ?, ?)`,
      [sirApprovalId, orgId, branchId, sirWfId, sirId, opdHeadId, now],
    );

    adminToken = jwt.sign({ userId: adminId, organizationId: orgId, roleCode: 'SUPER_ADMIN' }, env.jwtSecret, { expiresIn: '1h' });
    opdDeptHeadToken = jwt.sign({ userId: opdHeadId, organizationId: orgId, roleCode: 'DEPARTMENT_HEAD' }, env.jwtSecret, { expiresIn: '1h' });
    otherDeptHeadToken = jwt.sign({ userId: otherHeadId, organizationId: orgId, roleCode: 'DEPARTMENT_HEAD' }, env.jwtSecret, { expiresIn: '1h' });

    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDatabase();
  });

  it('returns enriched list metadata and full Purchase Order detail including items, stages, and historical actions', async () => {
    const listRes = await api('/api/approvals');
    expect(listRes.status).toBe(200);
    const poSummary = listRes.json.requests.find((r: { id: string }) => r.id === poApprovalId);
    expect(poSummary).toBeTruthy();
    expect(poSummary.total_stages).toBe(2);
    expect(poSummary.requester_name).toBe('Admin User');

    // View pending detail
    const detailBefore = await api(`/api/approvals/requests/${poApprovalId}`);
    expect(detailBefore.status).toBe(200);
    expect(detailBefore.json.request.reference_number).toBe('PO-TEST-9001');
    expect(detailBefore.json.stages).toHaveLength(2);
    expect(detailBefore.json.stages[0].status).toBe('CURRENT');
    expect(detailBefore.json.stages[1].status).toBe('PENDING');
    expect(detailBefore.json.document.type).toBe('PURCHASE_ORDER');
    expect(detailBefore.json.document.notes).toBe('Urgent surgical lens replenishment');
    expect(detailBefore.json.document.items).toHaveLength(1);
    expect(detailBefore.json.document.items[0].qtyPrimary).toBe(10);
    expect(detailBefore.json.document.items[0].totalPrice).toBe(3500);
    expect(detailBefore.json.actions).toHaveLength(0);

    // Record Stage 1 approval with reviewer comment, then Stage 2 approval
    const act1 = await api(`/api/approvals/requests/${poApprovalId}/act`, {
      method: 'POST',
      body: { action: 'APPROVED', comments: 'Verified supplier pricing' },
    });
    expect(act1.status).toBe(200);

    const act2 = await api(`/api/approvals/requests/${poApprovalId}/act`, {
      method: 'POST',
      body: { action: 'APPROVED', comments: 'Budget approved for Q4' },
    });
    expect(act2.status).toBe(200);

    // View historical approved detail
    const detailAfter = await api(`/api/approvals/requests/${poApprovalId}`);
    expect(detailAfter.status).toBe(200);
    expect(detailAfter.json.request.status).toBe('APPROVED');
    expect(detailAfter.json.stages[0].status).toBe('COMPLETED');
    expect(detailAfter.json.stages[1].status).toBe('COMPLETED');
    expect(detailAfter.json.actions).toHaveLength(2);
    expect(detailAfter.json.actions[0].comments).toBe('Verified supplier pricing');
    expect(detailAfter.json.actions[1].comments).toBe('Budget approved for Q4');
    expect(detailAfter.json.auditLogs.length).toBeGreaterThanOrEqual(2);
  });

  it('enforces department isolation on Stock Item Request approval details', async () => {
    const ownRes = await api(`/api/approvals/requests/${sirApprovalId}`, { token: opdDeptHeadToken });
    expect(ownRes.status).toBe(200);
    expect(ownRes.json.document.type).toBe('STOCK_ITEM_REQUEST');
    expect(ownRes.json.document.items).toHaveLength(1);
    expect(ownRes.json.document.items[0].notes).toBe('FEFO preferred');

    const crossDeptRes = await api(`/api/approvals/requests/${sirApprovalId}`, { token: otherDeptHeadToken });
    expect(crossDeptRes.status).toBe(403);
  });

  it('returns 404 for unknown approval request id', async () => {
    const res = await api('/api/approvals/requests/ar_does_not_exist');
    expect(res.status).toBe(404);
  });
});
