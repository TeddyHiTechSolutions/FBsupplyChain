import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { initDatabase, closeDatabase, execute, newId, nowIso, queryOne } from '../database/db.ts';
import { seedOphthalmologyHospitalData, seedRolesForOrganization } from '../database/seedOphthalmology.ts';
import { createApp } from '../app.ts';
import { env } from '../config/env.ts';

describe('Store Stock Item Request Form API & Workflow', () => {
  let server: http.Server;
  let baseUrl = '';
  let adminToken = '';
  let viewerToken = '';
  let otherOrgToken = '';
  let orgId = '';
  let branchId = '';
  let departmentId = '';
  let warehouseId = '';
  let medicineProductId = '';

  async function api(
    path: string,
    options: { method?: string; body?: unknown; token?: string } = {},
  ) {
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
    const otherOrgId = newId('org');
    const adminId = newId('usr');
    const viewerId = newId('usr');
    const otherAdminId = newId('usr');
    const now = nowIso();

    execute(
      `INSERT INTO organizations (id, code, name, currency, costing_method, status, created_at)
       VALUES (?, 'SIR-ORG', 'Request Test Hospital', 'USD', 'FEFO_WEIGHTED_AVG', 'ACTIVE', ?)`,
      [orgId, now],
    );
    seedRolesForOrganization(orgId);
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, 'siradmin@test.org', 'Store Director', 'hashed', 'SUPER_ADMIN', 1, 'ACTIVE', ?)`,
      [adminId, orgId, now],
    );
    seedOphthalmologyHospitalData(orgId, adminId);

    // Create a read-only viewer role & user
    const viewerRoleId = newId('role');
    execute(
      `INSERT INTO roles (id, organization_id, code, name, permissions_json, is_system, created_at, updated_at)
       VALUES (?, ?, 'SIR_VIEWER', 'SIR Viewer', ?, 0, ?, ?)`,
      [viewerRoleId, orgId, JSON.stringify(['inventory:read']), now, now],
    );
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, 'viewer@test.org', 'Read Only Viewer', 'hashed', 'SIR_VIEWER', 0, 'ACTIVE', ?)`,
      [viewerId, orgId, now],
    );

    const b = queryOne<{ id: string }>(`SELECT id FROM branches WHERE organization_id = ? LIMIT 1`, [orgId]);
    const d = queryOne<{ id: string }>(`SELECT id FROM departments WHERE organization_id = ? LIMIT 1`, [orgId]);
    const w = queryOne<{ id: string }>(`SELECT id FROM warehouses WHERE organization_id = ? LIMIT 1`, [orgId]);
    const p = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? ORDER BY product_code ASC LIMIT 1`, [orgId]);
    branchId = b!.id;
    departmentId = d!.id;
    warehouseId = w!.id;
    medicineProductId = p!.id;

    execute(`INSERT INTO user_branch_access (user_id, branch_id) VALUES (?, ?)`, [viewerId, branchId]);
    execute(`INSERT INTO user_warehouse_access (user_id, warehouse_id) VALUES (?, ?)`, [viewerId, warehouseId]);

    // Second tenant for isolation testing
    execute(
      `INSERT INTO organizations (id, code, name, currency, costing_method, status, created_at)
       VALUES (?, 'OTHER-ORG', 'Other Clinic', 'USD', 'FEFO_WEIGHTED_AVG', 'ACTIVE', ?)`,
      [otherOrgId, now],
    );
    seedRolesForOrganization(otherOrgId);
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, 'other@test.org', 'Other Admin', 'hashed', 'SUPER_ADMIN', 1, 'ACTIVE', ?)`,
      [otherAdminId, otherOrgId, now],
    );

    adminToken = jwt.sign(
      { sub: adminId, orgId, role: 'SUPER_ADMIN', type: 'access' },
      env.jwtAccessSecret,
      { expiresIn: '1h' },
    );
    viewerToken = jwt.sign(
      { sub: viewerId, orgId, role: 'SIR_VIEWER', type: 'access' },
      env.jwtAccessSecret,
      { expiresIn: '1h' },
    );
    otherOrgToken = jwt.sign(
      { sub: otherAdminId, orgId: otherOrgId, role: 'SUPER_ADMIN', type: 'access' },
      env.jwtAccessSecret,
      { expiresIn: '1h' },
    );

    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDatabase();
  });

  it('auto-generates unique request numbers and recalculates totals server-side', async () => {
    const prod = queryOne<{ product_code: string; name: string; issue_uom: string; standard_cost: number }>(
      `SELECT product_code, name, issue_uom, standard_cost FROM products WHERE id = ?`,
      [medicineProductId],
    )!;

    const r1 = await api('/api/inventory/stock-requests', {
      method: 'POST',
      body: {
        branchId,
        warehouseId,
        departmentId,
        requestDate: '2026-12-23',
        notes: 'Weekly clinic restock',
        items: [
          {
            productId: medicineProductId,
            itemCode: 'SPOOFED',
            itemDescription: prod.name,
            uom: prod.issue_uom,
            qty: 5,
            unitPrice: 12.5,
            totalPrice: 999999, // must be ignored
          },
          {
            itemCode: 'MAN-01',
            itemDescription: 'Sterile Cotton Rolls',
            uom: 'ROLL',
            qty: 3,
            unitPrice: 4,
          },
        ],
      },
    });

    expect(r1.status).toBe(201);
    const req1 = r1.json.request;
    expect(req1.request_number).toContain('SIR');
    expect(req1.status).toBe('DRAFT');
    expect(req1.items).toHaveLength(2);
    // Server enforces product_code from catalog DB
    expect(req1.items[0].item_code).toBe(prod.product_code);
    // Server recalculates 5*12.5 + 3*4 = 62.5 + 12 = 74.5
    expect(req1.items[0].total_price).toBeCloseTo(62.5, 2);
    expect(req1.items[1].total_price).toBeCloseTo(12, 2);
    expect(req1.grand_total).toBeCloseTo(74.5, 2);

    const r2 = await api('/api/inventory/stock-requests', {
      method: 'POST',
      body: {
        branchId,
        departmentName: 'Housekeeping Team',
        items: [
          { itemCode: '4001', itemDescription: 'Floor Disinfectant', uom: 'BTL', qty: 2, unitPrice: 8.25 },
        ],
      },
    });
    expect(r2.status).toBe(201);
    expect(r2.json.request.request_number).not.toBe(req1.request_number);
  });

  it('supports draft edit, submit with approval link, reject, resubmit, approve, and issue locking', async () => {
    const createRes = await api('/api/inventory/stock-requests', {
      method: 'POST',
      body: {
        branchId,
        warehouseId,
        departmentId,
        items: [{ itemCode: '1001', itemDescription: 'Timolol Drops', uom: 'BTL', qty: 4, unitPrice: 5 }],
      },
    });
    expect(createRes.status).toBe(201);
    const id = createRes.json.request.id;

    // Edit draft
    const editRes = await api(`/api/inventory/stock-requests/${id}`, {
      method: 'PUT',
      body: {
        notes: 'Updated urgent request',
        items: [
          { itemCode: '1001', itemDescription: 'Timolol Drops', uom: 'BTL', qty: 10, unitPrice: 5 },
          { itemCode: '2001', itemDescription: 'Eyeglass Frame', uom: 'PCS', qty: 1, unitPrice: 25 },
        ],
      },
    });
    expect(editRes.status).toBe(200);
    expect(editRes.json.request.grand_total).toBeCloseTo(75, 2);

    // Submit for approval
    const submitRes = await api(`/api/inventory/stock-requests/${id}/submit`, { method: 'POST' });
    expect(submitRes.status).toBe(200);
    expect(submitRes.json.request.status).toBe('SUBMITTED');
    expect(submitRes.json.request.approval_request_id).toBeTruthy();

    const approval = queryOne<{ transaction_type: string; status: string; amount: number }>(
      `SELECT transaction_type, status, amount FROM approval_requests WHERE id = ?`,
      [submitRes.json.request.approval_request_id],
    );
    expect(approval?.transaction_type).toBe('STOCK_ITEM_REQUEST');
    expect(approval?.status).toBe('PENDING');
    expect(approval?.amount).toBeCloseTo(75, 2);

    // Reject with reason
    const rejectRes = await api(`/api/inventory/stock-requests/${id}/reject`, {
      method: 'POST',
      body: { reason: 'Exceeds weekly allocation' },
    });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.json.request.status).toBe('REJECTED');
    expect(rejectRes.json.request.rejection_reason).toBe('Exceeds weekly allocation');

    // Resubmit & approve
    const resubmitRes = await api(`/api/inventory/stock-requests/${id}/submit`, { method: 'POST' });
    expect(resubmitRes.status).toBe(200);
    expect(resubmitRes.json.request.status).toBe('SUBMITTED');

    const approveRes = await api(`/api/inventory/stock-requests/${id}/approve`, {
      method: 'POST',
      body: { comments: 'Cleared for issue' },
    });
    expect(approveRes.status).toBe(200);
    expect(approveRes.json.request.status).toBe('APPROVED');
    expect(approveRes.json.request.approved_by_name).toBe('Store Director');

    // Cannot edit after approval
    const lockedEdit = await api(`/api/inventory/stock-requests/${id}`, {
      method: 'PUT',
      body: {
        items: [{ itemCode: '1001', itemDescription: 'Timolol Drops', uom: 'BTL', qty: 1, unitPrice: 5 }],
      },
    });
    expect(lockedEdit.status).toBe(400);

    // Issue
    const issueRes = await api(`/api/inventory/stock-requests/${id}/issue`, { method: 'POST' });
    expect(issueRes.status).toBe(200);
    expect(issueRes.json.request.status).toBe('ISSUED');
    expect(issueRes.json.request.issued_by_name).toBe('Store Director');

    // Cannot delete issued request
    const delRes = await api(`/api/inventory/stock-requests/${id}`, { method: 'DELETE' });
    expect(delRes.status).toBe(400);
  });

  it('enforces RBAC permissions, tenant isolation, and draft-only deletion', async () => {
    const createRes = await api('/api/inventory/stock-requests', {
      method: 'POST',
      body: {
        branchId,
        departmentName: 'Optical Lab',
        items: [{ itemCode: '3001', itemDescription: 'Single Vision Lens', uom: 'PAIR', qty: 2, unitPrice: 15 }],
      },
    });
    expect(createRes.status).toBe(201);
    const id = createRes.json.request.id;

    // Read-only viewer can list/view, cannot create or approve or delete
    const viewerList = await api('/api/inventory/stock-requests', { token: viewerToken });
    expect(viewerList.status).toBe(200);

    const viewerCreate = await api('/api/inventory/stock-requests', {
      method: 'POST',
      token: viewerToken,
      body: {
        branchId,
        departmentName: 'Optical Lab',
        items: [{ itemCode: '3001', itemDescription: 'Single Vision Lens', uom: 'PAIR', qty: 1, unitPrice: 15 }],
      },
    });
    expect(viewerCreate.status).toBe(403);

    const viewerApprove = await api(`/api/inventory/stock-requests/${id}/approve`, {
      method: 'POST',
      token: viewerToken,
    });
    expect(viewerApprove.status).toBe(403);

    // Other tenant cannot access or delete
    const otherGet = await api(`/api/inventory/stock-requests/${id}`, { token: otherOrgToken });
    expect(otherGet.status).toBe(404);

    // Admin can delete draft
    const delDraft = await api(`/api/inventory/stock-requests/${id}`, { method: 'DELETE' });
    expect(delDraft.status).toBe(200);
    const afterDel = await api(`/api/inventory/stock-requests/${id}`);
    expect(afterDel.status).toBe(404);
  });

  it('enforces strict backend department-level data isolation, private drafts, Store/Finance oversight, and audit logs', async () => {
    const now = nowIso();
    const deptRoleId = newId('role');
    execute(
      `INSERT INTO roles (id, organization_id, code, name, permissions_json, is_system, created_at, updated_at)
       VALUES (?, ?, 'DEPT_STAFF', 'Department Staff', ?, 0, ?, ?)`,
      [deptRoleId, orgId, JSON.stringify(['departments:read', 'departments:write', 'inventory:read']), now, now],
    );

    // Ensure at least two active clinical departments exist in the same branch
    const depts = queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM departments WHERE organization_id = ? AND branch_id = ? AND UPPER(dept_type) NOT IN ('OPTICAL', 'OPTICAL_SHOP', 'OPTICAL_WORKSHOP', 'PHARMACY')`,
      [orgId, branchId],
    );
    expect((depts?.cnt ?? 0) >= 2).toBe(true);

    const deptA = queryOne<{ id: string; name: string }>(
      `SELECT id, name FROM departments WHERE organization_id = ? AND branch_id = ? AND UPPER(dept_type) NOT IN ('OPTICAL', 'OPTICAL_SHOP', 'OPTICAL_WORKSHOP', 'PHARMACY') ORDER BY name ASC LIMIT 1`,
      [orgId, branchId],
    )!;
    const deptB = queryOne<{ id: string; name: string }>(
      `SELECT id, name FROM departments WHERE organization_id = ? AND branch_id = ? AND UPPER(dept_type) NOT IN ('OPTICAL', 'OPTICAL_SHOP', 'OPTICAL_WORKSHOP', 'PHARMACY') AND id != ? ORDER BY name ASC LIMIT 1`,
      [orgId, branchId, deptA.id],
    )!;

    const makeUser = (email: string, name: string, roleCode: string, assignDeptId?: string, assignWh = false) => {
      const uid = newId('usr');
      execute(
        `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
         VALUES (?, ?, ?, ?, 'hashed', ?, 0, 'ACTIVE', ?)`,
        [uid, orgId, email, name, roleCode, now],
      );
      execute(`INSERT INTO user_branch_access (user_id, branch_id) VALUES (?, ?)`, [uid, branchId]);
      if (assignWh) {
        execute(`INSERT INTO user_warehouse_access (user_id, warehouse_id, can_issue, can_receive) VALUES (?, ?, 1, 1)`, [uid, warehouseId]);
      }
      if (assignDeptId) {
        execute(
          `INSERT INTO user_department_access (user_id, department_id, can_request, can_manage, assigned_at)
           VALUES (?, ?, 1, 0, ?)`,
          [uid, assignDeptId, now],
        );
      }
      return {
        id: uid,
        token: jwt.sign({ sub: uid, orgId, role: roleCode, type: 'access' }, env.jwtAccessSecret, { expiresIn: '1h' }),
      };
    };

    const userA = makeUser('depta@test.org', 'Dept A Nurse', 'DEPT_STAFF', deptA.id);
    const userB = makeUser('deptb@test.org', 'Dept B Nurse', 'DEPT_STAFF', deptB.id);
    const unassignedUser = makeUser('nodept@test.org', 'Unassigned User', 'DEPT_STAFF');
    const storeMgr = makeUser('storemgr2@test.org', 'Store Oversight', 'STORE_MANAGER', undefined, true);

    // 1. Unassigned non-central user fails closed
    const unassignedList = await api('/api/inventory/stock-requests', { token: unassignedUser.token });
    expect(unassignedList.status).toBe(200);
    expect(unassignedList.json.requests).toHaveLength(0);
    const unassignedCreate = await api('/api/inventory/stock-requests', {
      method: 'POST',
      token: unassignedUser.token,
      body: {
        items: [{ itemCode: '1001', itemDescription: 'Eye Drops', uom: 'BTL', qty: 1, unitPrice: 5 }],
      },
    });
    expect(unassignedCreate.status).toBe(403);

    // 2. Dept A creates request WITHOUT passing departmentId & attempts to spoof departmentName -> auto-assigned to Dept A
    const createA = await api('/api/inventory/stock-requests', {
      method: 'POST',
      token: userA.token,
      body: {
        departmentName: 'SPOOFED OTHER DEPT',
        items: [{ itemCode: '1002', itemDescription: 'Saline Solution', uom: 'BTL', qty: 6, unitPrice: 3 }],
      },
    });
    expect(createA.status).toBe(201);
    const reqAId = createA.json.request.id;
    expect(createA.json.request.department_id).toBe(deptA.id);
    expect(createA.json.request.department_name).toBe(deptA.name);
    expect(createA.json.request.status).toBe('DRAFT');

    // 3. Dept A CANNOT create a request targeting Dept B
    const spoofCreate = await api('/api/inventory/stock-requests', {
      method: 'POST',
      token: userA.token,
      body: {
        departmentId: deptB.id,
        items: [{ itemCode: '1002', itemDescription: 'Saline Solution', uom: 'BTL', qty: 1, unitPrice: 3 }],
      },
    });
    expect(spoofCreate.status).toBe(403);

    // 4. Draft request stays private from Store Manager until submitted
    const storeDraftView = await api(`/api/inventory/stock-requests/${reqAId}`, { token: storeMgr.token });
    expect(storeDraftView.status).toBe(403);

    // 5. Dept B creates its own request
    const createB = await api('/api/inventory/stock-requests', {
      method: 'POST',
      token: userB.token,
      body: {
        items: [{ itemCode: '2001', itemDescription: 'Surgical Gloves', uom: 'BOX', qty: 2, unitPrice: 10 }],
      },
    });
    expect(createB.status).toBe(201);
    const reqBId = createB.json.request.id;

    // 6. Dept A list & /api/org/summary & /api/departments/dashboard strictly contain ONLY Dept A
    const listA = await api('/api/inventory/stock-requests', { token: userA.token });
    expect(listA.status).toBe(200);
    expect(listA.json.requests.every((r: { department_id: string }) => r.department_id === deptA.id)).toBe(true);
    expect(listA.json.requests.some((r: { id: string }) => r.id === reqBId)).toBe(false);

    const summaryA = await api('/api/org/summary', { token: userA.token });
    expect(summaryA.status).toBe(200);
    expect(summaryA.json.departments).toHaveLength(1);
    expect(summaryA.json.departments[0].id).toBe(deptA.id);

    const dashA = await api('/api/departments/dashboard', { token: userA.token });
    expect(dashA.status).toBe(200);
    expect(dashA.json.departments.every((d: { id: string }) => d.id === deptA.id)).toBe(true);

    // 7. Dept A CANNOT view, edit, submit, delete, or query Dept B records directly
    expect((await api(`/api/inventory/stock-requests/${reqBId}`, { token: userA.token })).status).toBe(403);
    expect(
      (
        await api(`/api/inventory/stock-requests/${reqBId}`, {
          method: 'PUT',
          token: userA.token,
          body: { items: [{ itemCode: '2001', itemDescription: 'Hacked', uom: 'BOX', qty: 1, unitPrice: 1 }] },
        })
      ).status,
    ).toBe(403);
    expect((await api(`/api/inventory/stock-requests/${reqBId}/submit`, { method: 'POST', token: userA.token })).status).toBe(403);
    expect((await api(`/api/inventory/stock-requests/${reqBId}`, { method: 'DELETE', token: userA.token })).status).toBe(403);
    expect((await api(`/api/inventory/stock-requests?departmentId=${deptB.id}`, { token: userA.token })).status).toBe(403);
    expect((await api(`/api/departments/stock?departmentId=${deptB.id}`, { token: userA.token })).status).toBe(403);
    expect((await api(`/api/departments/ledger?departmentId=${deptB.id}`, { token: userA.token })).status).toBe(403);

    // 8. Dept A submits request -> immediately visible to Store Manager for approval & issue, with full audit trail
    const subA = await api(`/api/inventory/stock-requests/${reqAId}/submit`, { method: 'POST', token: userA.token });
    expect(subA.status).toBe(200);
    expect(subA.json.request.status).toBe('SUBMITTED');

    // Dept B still cannot see Dept A's approval request in /api/approvals
    const approvalsB = await api('/api/approvals', { token: userB.token });
    expect(approvalsB.status).toBe(200);
    expect(
      approvalsB.json.requests.some((ar: { reference_id: string }) => ar.reference_id === reqAId),
    ).toBe(false);

    // Store Manager CAN view, approve, and inspect auditLogs
    const storeList = await api('/api/inventory/stock-requests', { token: storeMgr.token });
    expect(storeList.status).toBe(200);
    expect(storeList.json.requests.some((r: { id: string }) => r.id === reqAId)).toBe(true);
    expect(storeList.json.requests.some((r: { id: string }) => r.id === reqBId)).toBe(false); // still DRAFT

    const storeDetail = await api(`/api/inventory/stock-requests/${reqAId}`, { token: storeMgr.token });
    expect(storeDetail.status).toBe(200);
    expect(Array.isArray(storeDetail.json.request.auditLogs)).toBe(true);
    expect(storeDetail.json.request.auditLogs.length).toBeGreaterThanOrEqual(2);

    // Audit log records isolation block attempts
    const isoAudit = queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM audit_logs WHERE organization_id = ? AND action = 'DEPARTMENT_ISOLATION_BLOCK' AND user_id = ?`,
      [orgId, userA.id],
    );
    expect((isoAudit?.cnt ?? 0) >= 1).toBe(true);
  });
});
