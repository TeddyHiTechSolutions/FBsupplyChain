import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { initDatabase, closeDatabase, execute, newId, nowIso, queryOne } from '../database/db.ts';
import { seedOphthalmologyHospitalData, seedRolesForOrganization } from '../database/seedOphthalmology.ts';
import { createApp } from '../app.ts';
import { env } from '../config/env.ts';

describe('Department Management API & Data Integrity Safeguards', () => {
  let server: http.Server;
  let baseUrl = '';
  let adminToken = '';
  let nonAdminToken = '';
  let otherOrgToken = '';
  let orgId = '';
  let branchId = '';
  let secondBranchId = '';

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
       VALUES (?, 'DEPT-ORG', 'Department Test Hospital', 'USD', 'FEFO_WEIGHTED_AVG', 'ACTIVE', ?)`,
      [orgId, now],
    );
    seedRolesForOrganization(orgId);
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, 'deptadmin@test.org', 'System Admin', 'hashed', 'SUPER_ADMIN', 1, 'ACTIVE', ?)`,
      [adminId, orgId, now],
    );
    seedOphthalmologyHospitalData(orgId, adminId);

    const readRoleId = newId('role');
    execute(
      `INSERT INTO roles (id, organization_id, code, name, permissions_json, is_system, created_at, updated_at)
       VALUES (?, ?, 'DEPT_VIEWER', 'Dept Viewer', ?, 0, ?, ?)`,
      [readRoleId, orgId, JSON.stringify(['departments:read', 'org:read']), now, now],
    );
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, 'deptviewer@test.org', 'Read Only User', 'hashed', 'DEPT_VIEWER', 0, 'ACTIVE', ?)`,
      [viewerId, orgId, now],
    );

    const b = queryOne<{ id: string }>(`SELECT id FROM branches WHERE organization_id = ? LIMIT 1`, [orgId]);
    branchId = b!.id;

    secondBranchId = newId('br');
    execute(
      `INSERT INTO branches (id, organization_id, code, name, doc_prefix, is_head_office, status, created_at)
       VALUES (?, ?, 'BR-SECOND', 'Satellite Clinic', 'SAT', 0, 'ACTIVE', ?)`,
      [secondBranchId, orgId, now],
    );
    execute(`INSERT INTO user_branch_access (user_id, branch_id) VALUES (?, ?)`, [viewerId, branchId]);

    // Second tenant for isolation testing
    execute(
      `INSERT INTO organizations (id, code, name, currency, costing_method, status, created_at)
       VALUES (?, 'OTHER-DEPT', 'Other Hospital', 'USD', 'FEFO_WEIGHTED_AVG', 'ACTIVE', ?)`,
      [otherOrgId, now],
    );
    seedRolesForOrganization(otherOrgId);
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, 'otherdept@test.org', 'Other Admin', 'hashed', 'SUPER_ADMIN', 1, 'ACTIVE', ?)`,
      [otherAdminId, otherOrgId, now],
    );

    adminToken = jwt.sign({ sub: adminId, orgId, role: 'SUPER_ADMIN', type: 'access' }, env.jwtAccessSecret, { expiresIn: '1h' });
    nonAdminToken = jwt.sign({ sub: viewerId, orgId, role: 'DEPT_VIEWER', type: 'access' }, env.jwtAccessSecret, { expiresIn: '1h' });
    otherOrgToken = jwt.sign({ sub: otherAdminId, orgId: otherOrgId, role: 'SUPER_ADMIN', type: 'access' }, env.jwtAccessSecret, { expiresIn: '1h' });

    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    closeDatabase();
  });

  it('allows admins to create, list, filter, and reject duplicate department codes', async () => {
    const createRes = await api('/api/org/departments', {
      method: 'POST',
      body: {
        branchId,
        code: 'ret-01',
        name: 'Retina Laser Unit',
        deptType: 'CLINICAL',
        costCenterCode: 'CC-501',
        status: 'ACTIVE',
      },
    });
    expect(createRes.status).toBe(201);
    expect(createRes.json.department.code).toBe('RET-01');
    expect(createRes.json.department.can_delete).toBe(true);

    // Duplicate code in same branch is blocked (case-insensitive)
    const dupRes = await api('/api/org/departments', {
      method: 'POST',
      body: {
        branchId,
        code: 'RET-01',
        name: 'Duplicate Retina Unit',
        deptType: 'CLINICAL',
      },
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.json.code).toBe('DUPLICATE_DEPARTMENT_CODE');

    // Search filter returns the created department
    const listRes = await api(`/api/org/departments?branchId=${branchId}&status=ACTIVE&search=retina`);
    expect(listRes.status).toBe(200);
    expect(listRes.json.departments).toHaveLength(1);
    expect(listRes.json.departments[0].code).toBe('RET-01');
    expect(listRes.json.departments[0].cost_center_code).toBe('CC-501');

    // Audit log recorded
    const createdAudit = queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM audit_logs WHERE organization_id = ? AND action = 'DEPARTMENT_CREATED' AND entity_id = ?`,
      [orgId, createRes.json.id],
    );
    expect(createdAudit?.cnt).toBe(1);
  });

  it('syncs DRAFT stock request department_name on rename while preserving finalized snapshots and locking branch moves', async () => {
    const created = await api('/api/org/departments', {
      method: 'POST',
      body: {
        branchId,
        code: 'glau-01',
        name: 'Glaucoma Screening',
        deptType: 'OPD',
        status: 'ACTIVE',
      },
    });
    expect(created.status).toBe(201);
    const deptId = created.json.id as string;

    // Create two stock item requests: one DRAFT, one SUBMITTED
    const draftReq = await api('/api/inventory/stock-requests', {
      method: 'POST',
      body: {
        branchId,
        departmentId: deptId,
        items: [{ itemCode: '1001', itemDescription: 'Eye Drops', uom: 'BTL', qty: 2, unitPrice: 5 }],
      },
    });
    expect(draftReq.status).toBe(201);
    const draftId = draftReq.json.request.id as string;

    const subReq = await api('/api/inventory/stock-requests', {
      method: 'POST',
      body: {
        branchId,
        departmentId: deptId,
        items: [{ itemCode: '1001', itemDescription: 'Eye Drops', uom: 'BTL', qty: 3, unitPrice: 5 }],
      },
    });
    expect(subReq.status).toBe(201);
    const subId = subReq.json.request.id as string;
    expect((await api(`/api/inventory/stock-requests/${subId}/submit`, { method: 'POST' })).status).toBe(200);

    // Rename department
    const updateRes = await api(`/api/org/departments/${deptId}`, {
      method: 'PUT',
      body: {
        branchId,
        code: 'GLAU-01',
        name: 'Glaucoma Care Center',
        deptType: 'OPD',
        costCenterCode: 'CC-601',
        status: 'ACTIVE',
      },
    });
    expect(updateRes.status).toBe(200);
    expect(updateRes.json.department.name).toBe('Glaucoma Care Center');
    expect(updateRes.json.department.stock_request_count).toBe(2);
    expect(updateRes.json.department.can_delete).toBe(false);

    // DRAFT updated; SUBMITTED preserved as historical snapshot
    const afterDraft = queryOne<{ department_name: string }>(
      `SELECT department_name FROM stock_item_requests WHERE id = ?`,
      [draftId],
    );
    const afterSub = queryOne<{ department_name: string }>(
      `SELECT department_name FROM stock_item_requests WHERE id = ?`,
      [subId],
    );
    expect(afterDraft?.department_name).toBe('Glaucoma Care Center');
    expect(afterSub?.department_name).toBe('Glaucoma Screening');

    // Moving branch is blocked once operational records exist
    const moveRes = await api(`/api/org/departments/${deptId}`, {
      method: 'PUT',
      body: {
        branchId: secondBranchId,
        code: 'GLAU-01',
        name: 'Glaucoma Care Center',
        deptType: 'OPD',
        status: 'ACTIVE',
      },
    });
    expect(moveRes.status).toBe(409);
    expect(moveRes.json.code).toBe('DEPARTMENT_BRANCH_LOCKED');

    // Deleting department with linked stock requests is blocked
    const delBlocked = await api(`/api/org/departments/${deptId}`, { method: 'DELETE' });
    expect(delBlocked.status).toBe(409);
    expect(delBlocked.json.code).toBe('DEPARTMENT_IN_USE');

    const updatedAudit = queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM audit_logs WHERE organization_id = ? AND action = 'DEPARTMENT_UPDATED' AND entity_id = ?`,
      [orgId, deptId],
    );
    expect(updatedAudit?.cnt).toBe(1);
  });

  it('blocks deletion when users are assigned, allows deleting unused departments, and enforces RBAC and tenant isolation', async () => {
    // Unused department
    const unused = await api('/api/org/departments', {
      method: 'POST',
      body: {
        branchId,
        code: 'temp-01',
        name: 'Temporary Outreach Desk',
        deptType: 'GENERAL',
      },
    });
    expect(unused.status).toBe(201);
    const unusedId = unused.json.id as string;

    // Non-admin cannot create, edit, or delete
    const nonAdminCreate = await api('/api/org/departments', {
      method: 'POST',
      token: nonAdminToken,
      body: { branchId, code: 'NOPE-1', name: 'Blocked Dept', deptType: 'GENERAL' },
    });
    expect(nonAdminCreate.status).toBe(403);

    const nonAdminEdit = await api(`/api/org/departments/${unusedId}`, {
      method: 'PUT',
      token: nonAdminToken,
      body: { branchId, code: 'TEMP-01', name: 'Tampered', deptType: 'GENERAL', status: 'ACTIVE' },
    });
    expect(nonAdminEdit.status).toBe(403);

    const nonAdminDel = await api(`/api/org/departments/${unusedId}`, {
      method: 'DELETE',
      token: nonAdminToken,
    });
    expect(nonAdminDel.status).toBe(403);

    // Other tenant cannot edit or delete
    expect(
      (
        await api(`/api/org/departments/${unusedId}`, {
          method: 'PUT',
          token: otherOrgToken,
          body: { branchId, code: 'TEMP-01', name: 'Cross Tenant', deptType: 'GENERAL', status: 'ACTIVE' },
        })
      ).status,
    ).toBe(404);
    expect((await api(`/api/org/departments/${unusedId}`, { method: 'DELETE', token: otherOrgToken })).status).toBe(404);

    // Assigning a user blocks deletion
    const staffId = newId('usr');
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, 'tempstaff@test.org', 'Temp Staff', 'hashed', 'DEPT_VIEWER', 0, 'ACTIVE', ?)`,
      [staffId, orgId, nowIso()],
    );
    execute(
      `INSERT INTO user_department_access (user_id, department_id, can_request, can_manage, assigned_at)
       VALUES (?, ?, 1, 0, ?)`,
      [staffId, unusedId, nowIso()],
    );

    const blockedByUser = await api(`/api/org/departments/${unusedId}`, { method: 'DELETE' });
    expect(blockedByUser.status).toBe(409);
    expect(blockedByUser.json.code).toBe('DEPARTMENT_IN_USE');

    // Remove assignment -> deletion now succeeds and logs audit
    execute(`DELETE FROM user_department_access WHERE user_id = ? AND department_id = ?`, [staffId, unusedId]);
    const deletedRes = await api(`/api/org/departments/${unusedId}`, { method: 'DELETE' });
    expect(deletedRes.status).toBe(200);
    expect(deletedRes.json.ok).toBe(true);

    const deletedAudit = queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM audit_logs WHERE organization_id = ? AND action = 'DEPARTMENT_DELETED' AND entity_id = ?`,
      [orgId, unusedId],
    );
    expect(deletedAudit?.cnt).toBe(1);
  });
});
