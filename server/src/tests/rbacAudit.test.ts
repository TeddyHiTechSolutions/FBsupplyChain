import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { createApp } from '../app.ts';
import { env } from '../config/env.ts';
import { execute, initDatabase, newId, nowIso, queryOne } from '../database/db.ts';
import { seedRolesForOrganization } from '../database/seedOphthalmology.ts';
import { syncRbacV2ForAllOrgs } from '../database/rbacAuditSync.ts';
import { ALL_GRANULAR_PERMISSION_CODES, RBAC_ACTIONS, RBAC_MODULES } from '../modules/rbac/permissions.ts';

function sign(userId: string, orgId: string): string {
  return jwt.sign({ sub: userId, orgId, type: 'access' }, env.jwtAccessSecret, { expiresIn: '15m' });
}

describe('RBAC Security Audit & Enforcement Suite', () => {
  let server: http.Server;
  let baseUrl: string;
  let orgId: string;
  let branchId: string;
  let warehouseId: string;
  let deptOpdId: string;
  let deptOrId: string;
  let superAdminId: string;

  const userTokens: Record<string, string> = {};
  const userIds: Record<string, string> = {};

  function createUserWithRole(roleCode: string, email: string, opts?: { deptIds?: string[]; whIds?: string[]; isSuper?: boolean }) {
    const uid = newId('usr');
    const role = queryOne<{ id: string }>(`SELECT id FROM roles WHERE organization_id = ? AND code = ?`, [orgId, roleCode]);
    if (!role) throw new Error(`Missing role ${roleCode}`);
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, ?, ?, 'hash', ?, ?, 'ACTIVE', ?)`,
      [uid, orgId, email, `${roleCode} Tester`, roleCode, opts?.isSuper ? 1 : 0, nowIso()],
    );
    execute(`INSERT INTO user_roles (user_id, role_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)`, [
      uid,
      role.id,
      superAdminId || uid,
      nowIso(),
    ]);
    execute(`INSERT INTO user_branch_access (user_id, branch_id) VALUES (?, ?)`, [uid, branchId]);
    for (const w of opts?.whIds || []) {
      execute(`INSERT INTO user_warehouse_access (user_id, warehouse_id, can_issue, can_receive) VALUES (?, ?, 1, 1)`, [uid, w]);
    }
    for (const d of opts?.deptIds || []) {
      execute(`INSERT INTO user_department_access (user_id, department_id, can_request, can_manage, assigned_by, assigned_at) VALUES (?, ?, 1, 1, ?, ?)`, [
        uid,
        d,
        superAdminId || uid,
        nowIso(),
      ]);
    }
    userIds[roleCode] = uid;
    userTokens[roleCode] = sign(uid, orgId);
    return uid;
  }

  beforeAll(async () => {
    initDatabase();
    orgId = newId('org');
    branchId = newId('br');
    warehouseId = newId('wh');
    deptOpdId = newId('dept');
    deptOrId = newId('dept');

    execute(
      `INSERT INTO organizations (id, code, name, currency, costing_method, status, created_at)
       VALUES (?, ?, 'RBAC Audit Hospital', 'ETB', 'FEFO_WEIGHTED_AVG', 'ACTIVE', ?)`,
      [orgId, `RBAC-${orgId.slice(-6)}`, nowIso()],
    );
    seedRolesForOrganization(orgId);
    syncRbacV2ForAllOrgs();

    execute(
      `INSERT INTO branches (id, organization_id, code, name, is_head_office, doc_prefix, status, created_at)
       VALUES (?, ?, 'MK-01', 'Mekelle Main Branch', 1, 'MK', 'ACTIVE', ?)`,
      [branchId, orgId, nowIso()],
    );
    execute(
      `INSERT INTO warehouses (id, organization_id, branch_id, code, name, warehouse_type, status)
       VALUES (?, ?, ?, 'MAIN-STORE', 'Central Main Store', 'MEDICAL_STORE', 'ACTIVE')`,
      [warehouseId, orgId, branchId],
    );
    execute(
      `INSERT INTO departments (id, organization_id, branch_id, code, name, dept_type, status)
       VALUES (?, ?, ?, 'OPD-01', 'OPD', 'CLINICAL', 'ACTIVE')`,
      [deptOpdId, orgId, branchId],
    );
    execute(
      `INSERT INTO departments (id, organization_id, branch_id, code, name, dept_type, status)
       VALUES (?, ?, ?, 'OR-01', 'OR', 'SURGICAL', 'ACTIVE')`,
      [deptOrId, orgId, branchId],
    );

    superAdminId = createUserWithRole('SUPER_ADMIN', `sa.${orgId}@audit.test`, { isSuper: true, whIds: [warehouseId] });
    createUserWithRole('BRANCH_MANAGER', `bm.${orgId}@audit.test`, { whIds: [warehouseId] });
    createUserWithRole('SUPPLY_CHAIN_MGR', `scm.${orgId}@audit.test`, { whIds: [warehouseId] });
    createUserWithRole('STORE_MANAGER', `sm.${orgId}@audit.test`, { whIds: [warehouseId] });
    createUserWithRole('FINANCE_MANAGER', `fm.${orgId}@audit.test`, { whIds: [] });
    createUserWithRole('PHARMACIST', `phm.${orgId}@audit.test`, { whIds: [warehouseId] });
    createUserWithRole('OPTICAL_MANAGER', `optm.${orgId}@audit.test`, { whIds: [warehouseId] });
    createUserWithRole('OPTICAL_CASHIER', `optc.${orgId}@audit.test`, { whIds: [warehouseId] });
    createUserWithRole('OPTICIAN', `opt.${orgId}@audit.test`, { whIds: [warehouseId] });
    createUserWithRole('WORKSHOP_SUPERVISOR', `ws.${orgId}@audit.test`, { whIds: [warehouseId] });
    createUserWithRole('QC_INSPECTOR', `qc.${orgId}@audit.test`, { whIds: [warehouseId] });
    createUserWithRole('WORKSHOP_TECH', `wt.${orgId}@audit.test`, { whIds: [warehouseId] });
    createUserWithRole('DEPARTMENT_HEAD', `dh.${orgId}@audit.test`, { deptIds: [deptOpdId] });

    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    execute(`DELETE FROM stock_item_request_items WHERE request_id IN (SELECT id FROM stock_item_requests WHERE organization_id = ?)`, [orgId]);
    execute(`DELETE FROM stock_item_requests WHERE organization_id = ?`, [orgId]);
    execute(`DELETE FROM approval_actions WHERE request_id IN (SELECT id FROM approval_requests WHERE organization_id = ?)`, [orgId]);
    execute(`DELETE FROM approval_requests WHERE organization_id = ?`, [orgId]);
    execute(`DELETE FROM approval_workflows WHERE organization_id = ?`, [orgId]);
    execute(`DELETE FROM doc_sequences WHERE organization_id = ?`, [orgId]);
    execute(`DELETE FROM chart_of_accounts WHERE organization_id = ?`, [orgId]);
    execute(`DELETE FROM audit_logs WHERE organization_id = ?`, [orgId]);
    execute(`DELETE FROM refresh_tokens WHERE user_id IN (SELECT id FROM users WHERE organization_id = ?)`, [orgId]);
    execute(`DELETE FROM user_department_access WHERE user_id IN (SELECT id FROM users WHERE organization_id = ?)`, [orgId]);
    execute(`DELETE FROM user_warehouse_access WHERE user_id IN (SELECT id FROM users WHERE organization_id = ?)`, [orgId]);
    execute(`DELETE FROM user_branch_access WHERE user_id IN (SELECT id FROM users WHERE organization_id = ?)`, [orgId]);
    execute(`DELETE FROM user_roles WHERE user_id IN (SELECT id FROM users WHERE organization_id = ?)`, [orgId]);
    execute(`DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE organization_id = ?)`, [orgId]);
    execute(`DELETE FROM roles WHERE organization_id = ?`, [orgId]);
    execute(`DELETE FROM users WHERE organization_id = ?`, [orgId]);
    execute(`DELETE FROM departments WHERE organization_id = ?`, [orgId]);
    execute(`DELETE FROM warehouses WHERE organization_id = ?`, [orgId]);
    execute(`DELETE FROM branches WHERE organization_id = ?`, [orgId]);
    execute(`DELETE FROM organizations WHERE id = ?`, [orgId]);
  });

  async function req(role: string, method: string, path: string, body?: unknown) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${userTokens[role]}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json: json as Record<string, unknown> };
  }

  it('exposes the expanded 20x13 canonical permission catalog including issue, departments, stock_requests, and approvals', async () => {
    expect(RBAC_MODULES.length).toBe(20);
    expect(RBAC_ACTIONS.length).toBe(13);
    expect(ALL_GRANULAR_PERMISSION_CODES.length).toBe(260);
    expect(ALL_GRANULAR_PERMISSION_CODES).toContain('stock_requests:issue');
    expect(ALL_GRANULAR_PERMISSION_CODES).toContain('departments:approve');
    expect(ALL_GRANULAR_PERMISSION_CODES).toContain('approvals:reject');

    const res = await req('SUPER_ADMIN', 'GET', '/api/rbac/catalog');
    expect(res.status).toBe(200);
    expect(res.json.totalPermissions).toBe(260);
  });

  it('blocks unauthenticated and unauthorized access to previously exposed sensitive endpoints', async () => {
    const unauth = await fetch(`${baseUrl}/api/auth/audit-logs`);
    expect(unauth.status).toBe(401);

    for (const deniedRole of ['DEPARTMENT_HEAD', 'PHARMACIST', 'OPTICAL_CASHIER', 'WORKSHOP_TECH']) {
      expect((await req(deniedRole, 'GET', '/api/auth/audit-logs')).status).toBe(403);
      expect((await req(deniedRole, 'GET', '/api/auth/roles')).status).toBe(403);
      expect((await req(deniedRole, 'GET', '/api/auth/users')).status).toBe(403);
      expect((await req(deniedRole, 'GET', '/api/rbac/roles')).status).toBe(403);
      expect((await req(deniedRole, 'GET', '/api/rbac/users')).status).toBe(403);
      expect((await req(deniedRole, 'GET', '/api/rbac/audit-logs')).status).toBe(403);
    }

    // Department head has no dashboard/analytics/warehouse/finance/transfer/approval engine access
    expect((await req('DEPARTMENT_HEAD', 'GET', '/api/reports/dashboard')).status).toBe(403);
    expect((await req('DEPARTMENT_HEAD', 'GET', '/api/reports/analytics')).status).toBe(403);
    expect((await req('DEPARTMENT_HEAD', 'GET', '/api/warehouses')).status).toBe(403);
    expect((await req('DEPARTMENT_HEAD', 'GET', '/api/transfers')).status).toBe(403);
    expect((await req('DEPARTMENT_HEAD', 'GET', '/api/approvals')).status).toBe(403);
    expect((await req('DEPARTMENT_HEAD', 'GET', '/api/finance/overview')).status).toBe(403);
    expect((await req('DEPARTMENT_HEAD', 'GET', '/api/procurement/overview')).status).toBe(403);
    expect((await req('DEPARTMENT_HEAD', 'GET', '/api/pharmacy/overview')).status).toBe(403);
    expect((await req('DEPARTMENT_HEAD', 'GET', '/api/optical/overview')).status).toBe(403);
    expect((await req('DEPARTMENT_HEAD', 'GET', '/api/workshop/jobs')).status).toBe(403);

    // Super admin & store/finance roles succeed on their authorized endpoints
    expect((await req('SUPER_ADMIN', 'GET', '/api/auth/audit-logs')).status).toBe(200);
    expect((await req('STORE_MANAGER', 'GET', '/api/warehouses')).status).toBe(200);
    expect((await req('STORE_MANAGER', 'GET', '/api/transfers')).status).toBe(200);
    expect((await req('STORE_MANAGER', 'GET', '/api/approvals')).status).toBe(200);
    expect((await req('FINANCE_MANAGER', 'GET', '/api/finance/overview')).status).toBe(200);
    expect((await req('FINANCE_MANAGER', 'GET', '/api/reports/analytics')).status).toBe(200);
    expect((await req('FINANCE_MANAGER', 'GET', '/api/approvals')).status).toBe(200);

    // Finance cannot adjust Central Main Store stock or manage roles
    expect((await req('FINANCE_MANAGER', 'POST', '/api/rbac/roles', { code: 'X', name: 'X', permissions: [] })).status).toBe(403);
    expect((await req('PHARMACIST', 'GET', '/api/finance/overview')).status).toBe(403);
    expect((await req('OPTICAL_CASHIER', 'GET', '/api/reports/analytics')).status).toBe(403);
    expect((await req('WORKSHOP_TECH', 'GET', '/api/finance/overview')).status).toBe(403);
  });

  it('strictly enforces department isolation on queries and rejects parameter tampering', async () => {
    // Department Head can read their own assigned OPD department
    expect((await req('DEPARTMENT_HEAD', 'GET', `/api/departments/stock?departmentId=${deptOpdId}`)).status).toBe(200);
    // Attempting to tamper with departmentId to access OR is strictly denied
    expect((await req('DEPARTMENT_HEAD', 'GET', `/api/departments/stock?departmentId=${deptOrId}`)).status).toBe(403);
    expect((await req('DEPARTMENT_HEAD', 'GET', `/api/inventory/stock-requests?departmentId=${deptOrId}`)).status).toBe(403);

    // Creating a stock request for another department is blocked
    const spoofCreate = await req('DEPARTMENT_HEAD', 'POST', '/api/inventory/stock-requests', {
      branchId,
      warehouseId,
      departmentId: deptOrId,
      items: [{ itemCode: 'TEST-01', itemDescription: 'Gauze Pad', uom: 'BOX', qty: 2 }],
    });
    expect(spoofCreate.status).toBe(403);

    // Creating a stock request for own department succeeds
    const validCreate = await req('DEPARTMENT_HEAD', 'POST', '/api/inventory/stock-requests', {
      branchId,
      warehouseId,
      departmentId: deptOpdId,
      submitImmediately: true,
      items: [{ itemCode: 'TEST-01', itemDescription: 'Gauze Pad', uom: 'BOX', qty: 2 }],
    });
    expect(validCreate.status).toBe(201);
    const createdSir = (validCreate.json.request || validCreate.json) as { id: string };
    const sirId = String(createdSir.id);

    // Department head cannot approve or issue even their own department's request
    expect((await req('DEPARTMENT_HEAD', 'POST', `/api/inventory/stock-requests/${sirId}/approve`, {})).status).toBe(403);
    expect((await req('DEPARTMENT_HEAD', 'POST', `/api/inventory/stock-requests/${sirId}/issue`, {})).status).toBe(403);

    // Central Main Store Manager CAN view, approve, and reject departmental stock requests
    expect((await req('STORE_MANAGER', 'GET', `/api/inventory/stock-requests/${sirId}`)).status).toBe(200);
    expect((await req('STORE_MANAGER', 'POST', `/api/inventory/stock-requests/${sirId}/approve`, { comments: 'Approved by Central Store' })).status).toBe(200);
  });

  it('prevents privilege escalation when assigning roles via /api/auth/users or /api/rbac/users/:id/roles', async () => {
    const privRoleRes = await req('SUPER_ADMIN', 'POST', '/api/rbac/roles', {
      code: `USER_MGR_${Date.now().toString().slice(-4)}`,
      name: 'Limited User Provisioner',
      permissions: ['users:read', 'users:create', 'users:update', 'roles:read'],
    });
    expect(privRoleRes.status).toBe(201);
    const limitedRoleId = String(privRoleRes.json.id);

    const uid = newId('usr');
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, ?, 'Limited Admin', 'hash', ?, 0, 'ACTIVE', ?)`,
      [uid, orgId, `lim.${uid}@audit.test`, String(privRoleRes.json.code), nowIso()],
    );
    execute(`INSERT INTO user_roles (user_id, role_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)`, [
      uid,
      limitedRoleId,
      superAdminId,
      nowIso(),
    ]);
    userTokens.LIMITED_ADMIN = sign(uid, orgId);

    const financeRole = queryOne<{ id: string }>(`SELECT id FROM roles WHERE organization_id = ? AND code = 'FINANCE_MANAGER'`, [orgId])!;

    // Cannot create a user with FINANCE_MANAGER role (holds finance:* which caller lacks)
    const escCreate = await req('LIMITED_ADMIN', 'POST', '/api/auth/users', {
      fullName: 'Escalated User',
      email: `esc.${Date.now()}@audit.test`,
      password: 'Password123!',
      roleIds: [financeRole.id],
      branchIds: [branchId],
    });
    expect(escCreate.status).toBe(403);

    // Cannot elevate existing user to FINANCE_MANAGER role either
    const escAssign = await req('LIMITED_ADMIN', 'PUT', `/api/rbac/users/${userIds.DEPARTMENT_HEAD}/roles`, {
      roleIds: [financeRole.id],
    });
    expect(escAssign.status).toBe(403);
  });

  it('has zero hardcoded role-name bypasses and applies role permission revocations immediately without re-login', async () => {
    const smRole = queryOne<{ id: string }>(`SELECT id FROM roles WHERE organization_id = ? AND code = 'STORE_MANAGER'`, [orgId])!;
    // Before revoking, STORE_MANAGER has org-wide department oversight and stock_requests:approve
    expect((await req('STORE_MANAGER', 'GET', '/api/departments/dashboard')).status).toBe(200);
    const meBefore = await req('STORE_MANAGER', 'GET', '/api/auth/me');
    expect((meBefore.json.user as { hasOrgWideDepartmentAccess: boolean }).hasOrgWideDepartmentAccess).toBe(true);

    // Strip all permissions from STORE_MANAGER (keeping the role code literally named 'STORE_MANAGER')
    const stripRes = await req('SUPER_ADMIN', 'PUT', `/api/rbac/roles/${smRole.id}`, {
      name: 'Warehouse & Store Manager',
      permissions: ['dashboard:read'],
    });
    expect(stripRes.status).toBe(200);

    // SAME JWT token immediately loses org-wide department access and gets 403 on warehouses & departments
    const meAfter = await req('STORE_MANAGER', 'GET', '/api/auth/me');
    expect((meAfter.json.user as { hasOrgWideDepartmentAccess: boolean }).hasOrgWideDepartmentAccess).toBe(false);
    expect((await req('STORE_MANAGER', 'GET', '/api/warehouses')).status).toBe(403);
    expect((await req('STORE_MANAGER', 'GET', '/api/departments/dashboard')).status).toBe(403);
    expect((await req('STORE_MANAGER', 'GET', '/api/inventory/stock-requests')).status).toBe(403);
  });

  it('preserves catalog product visibility while hiding supplier directory from non-procurement roles', async () => {
    const deptCatalog = await req('DEPARTMENT_HEAD', 'GET', '/api/products/catalog');
    expect(deptCatalog.status).toBe(200);
    expect(Array.isArray(deptCatalog.json.suppliers)).toBe(true);
    expect((deptCatalog.json.suppliers as unknown[]).length).toBe(0);
  });
});
