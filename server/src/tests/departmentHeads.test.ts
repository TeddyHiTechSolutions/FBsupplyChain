import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { initDatabase, closeDatabase, execute, newId, nowIso, queryAll, queryOne } from '../database/db.ts';
import { seedOphthalmologyHospitalData, seedRolesForOrganization } from '../database/seedOphthalmology.ts';
import { ensureStandardDepartmentsAndHeads, STANDARD_DEPARTMENTS } from '../database/departmentHeadsSeed.ts';
import { createApp } from '../app.ts';
import { env } from '../config/env.ts';

describe('8 Standard Departments, Department Heads & Cross-Module Isolation', () => {
  let server: http.Server;
  let baseUrl = '';
  let adminToken = '';
  let orgId = '';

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
    const adminId = newId('usr');
    const now = nowIso();

    execute(
      `INSERT INTO organizations (id, code, name, currency, costing_method, status, created_at)
       VALUES (?, 'FIT-TEST', 'Fitsum Test Eye Hospital', 'ETB', 'FEFO_WEIGHTED_AVG', 'ACTIVE', ?)`,
      [orgId, now],
    );
    seedRolesForOrganization(orgId);
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, 'admin@fittest.org', 'Hospital Admin', 'hashed', 'SUPER_ADMIN', 1, 'ACTIVE', ?)`,
      [adminId, orgId, now],
    );
    seedOphthalmologyHospitalData(orgId, adminId);
    ensureStandardDepartmentsAndHeads(orgId);

    // Re-running must be idempotent and never duplicate departments or heads
    ensureStandardDepartmentsAndHeads(orgId);

    adminToken = jwt.sign(
      { sub: adminId, orgId, type: 'access' },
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
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    closeDatabase();
  });

  it('configures all 8 required departments with unique individual Department Head accounts idempotently', async () => {
    const res = await api('/api/org/departments');
    expect(res.status).toBe(200);
    const depts = res.json.departments as Array<{
      id: string;
      code: string;
      name: string;
      head_user_id: string | null;
      head_email: string | null;
      head_password_set: boolean;
      head_role_ids: string[];
    }>;

    const headUserIds = new Set<string>();
    for (const spec of STANDARD_DEPARTMENTS) {
      const found = depts.find((d) => d.code === spec.code);
      expect(found, `Missing department ${spec.code}`).toBeTruthy();
      expect(found!.name).toBe(spec.name);
      expect(found!.head_user_id, `Missing head for ${spec.code}`).toBeTruthy();
      expect(found!.head_email).toBeTruthy();
      expect(found!.head_password_set).toBe(false); // safe sentinel until admin sets password
      expect(headUserIds.has(found!.head_user_id!)).toBe(false);
      headUserIds.add(found!.head_user_id!);
    }
    expect(headUserIds.size).toBe(8);
    expect(depts).toHaveLength(8);
    const allowedCodes = new Set(STANDARD_DEPARTMENTS.map((s) => s.code));
    expect(depts.every((d) => allowedCodes.has(d.code))).toBe(true);

    // Ensure no duplicate department codes in head office branch
    const headBranch = queryOne<{ id: string }>(
      `SELECT id FROM branches WHERE organization_id = ? AND is_head_office = 1`,
      [orgId],
    )!;
    const rows = queryAll<{ code: string; cnt: number }>(
      `SELECT UPPER(code) AS code, COUNT(*) AS cnt FROM departments WHERE branch_id = ? GROUP BY UPPER(code) HAVING cnt > 1`,
      [headBranch.id],
    );
    expect(rows).toHaveLength(0);
  });

  it('enforces strict cross-department AND cross-module isolation for Department Heads', async () => {
    const deptsRes = await api('/api/org/departments');
    const depts = deptsRes.json.departments as Array<{ id: string; code: string; head_user_id: string; head_email: string }>;
    const security = depts.find((d) => d.code === 'SEC-01')!;
    const housekeeping = depts.find((d) => d.code === 'HSK-01')!;
    const optical = depts.find((d) => d.code === 'OPT-01')!;
    const finance = depts.find((d) => d.code === 'FIN-01')!;

    // Admin sets password for Security head so they can log in
    const pwRes = await api(`/api/rbac/users/${security.head_user_id}/password`, {
      method: 'PUT',
      body: { password: 'StrongPassword123!' },
    });
    expect(pwRes.status).toBe(200);

    // Security Head signs in with the new password
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: security.head_email, password: 'StrongPassword123!' }),
    });
    expect(loginRes.status).toBe(200);
    const loginJson = (await loginRes.json()) as { accessToken: string };
    const secToken = loginJson.accessToken;

    // Unconfigured Housekeeping Head cannot log in until admin sets password
    const blockedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: housekeeping.head_email, password: 'Anything123!' }),
    });
    expect(blockedLogin.status).toBe(401);

    // Security Head CAN create and submit a Store Item Request for Security
    const secReq = await api('/api/inventory/stock-requests', {
      method: 'POST',
      token: secToken,
      body: {
        items: [{ itemCode: '4001', itemDescription: 'Flashlight Batteries', uom: 'PACK', qty: 4, unitPrice: 6 }],
      },
    });
    expect(secReq.status).toBe(201);
    expect(secReq.json.request.department_id).toBe(security.id);

    // Security Head CANNOT create a request for Housekeeping
    const spoofReq = await api('/api/inventory/stock-requests', {
      method: 'POST',
      token: secToken,
      body: {
        departmentId: housekeeping.id,
        items: [{ itemCode: '4001', itemDescription: 'Mop', uom: 'PCS', qty: 1, unitPrice: 10 }],
      },
    });
    expect(spoofReq.status).toBe(403);

    // Security Head CANNOT access Finance, Optical, Workshop, Procurement, Central Inventory Balances, or RBAC
    expect((await api('/api/finance/overview', { token: secToken })).status).toBe(403);
    expect((await api('/api/optical/overview', { token: secToken })).status).toBe(403);
    expect((await api('/api/workshop/jobs', { token: secToken })).status).toBe(403);
    expect((await api('/api/procurement/overview', { token: secToken })).status).toBe(403);
    expect((await api('/api/inventory/balances', { token: secToken })).status).toBe(403);
    expect((await api('/api/rbac/users', { token: secToken })).status).toBe(403);

    // Security Head /api/org/summary only lists Security
    const summaryRes = await api('/api/org/summary', { token: secToken });
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.json.departments).toHaveLength(1);
    expect(summaryRes.json.departments[0].id).toBe(security.id);

    // Even Finance & Admin Head (with FINANCE_MANAGER role) is strictly confined to FIN-01 in department requests
    const finToken = jwt.sign({ sub: finance.head_user_id, orgId, type: 'access' }, env.jwtAccessSecret, { expiresIn: '1h' });
    const finSummary = await api('/api/org/summary', { token: finToken });
    expect(finSummary.json.departments).toHaveLength(1);
    expect(finSummary.json.departments[0].id).toBe(finance.id);
    expect((await api('/api/finance/overview', { token: finToken })).status).toBe(200);

    // Optical Shop Head can submit Store Item Request for OPT-01 and read Optical module
    const optToken = jwt.sign({ sub: optical.head_user_id, orgId, type: 'access' }, env.jwtAccessSecret, { expiresIn: '1h' });
    const optReq = await api('/api/inventory/stock-requests', {
      method: 'POST',
      token: optToken,
      body: {
        items: [{ itemCode: '2001', itemDescription: 'Optical Cleaning Cloth', uom: 'PCS', qty: 10, unitPrice: 1.5 }],
      },
    });
    expect(optReq.status).toBe(201);
    expect(optReq.json.request.department_id).toBe(optical.id);
    expect((await api('/api/optical/overview', { token: optToken })).status).toBe(200);
    expect((await api('/api/finance/overview', { token: optToken })).status).toBe(403);
  });

  it('allows administrators to create, assign, reassign, and unassign Department Heads cleanly', async () => {
    const deptsRes = await api('/api/org/departments');
    const cardRoom = (deptsRes.json.departments as Array<{ id: string; code: string; head_user_id: string }>).find(
      (d) => d.code === 'CRD-01',
    )!;
    const oldHeadId = cardRoom.head_user_id;

    // Create and assign a brand-new Department Head account for Card Room
    const createdRes = await api(`/api/org/departments/${cardRoom.id}/head`, {
      method: 'PUT',
      body: {
        mode: 'CREATE',
        fullName: 'Bethlehem Negash',
        email: 'bethlehem.card@fittest.org',
        password: 'NewHeadPassword!9',
        exclusiveDepartment: true,
      },
    });
    expect(createdRes.status).toBe(200);
    expect(createdRes.json.department.head_full_name).toBe('Bethlehem Negash');
    expect(createdRes.json.department.head_password_set).toBe(true);

    // Previous head loses can_manage flag on Card Room
    const prevAccess = queryOne<{ can_manage: number }>(
      `SELECT can_manage FROM user_department_access WHERE user_id = ? AND department_id = ?`,
      [oldHeadId, cardRoom.id],
    );
    expect(prevAccess?.can_manage).toBe(0);

    // New head logs in cleanly
    const loginNew = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bethlehem.card@fittest.org', password: 'NewHeadPassword!9' }),
    });
    expect(loginNew.status).toBe(200);

    // Unassign head leaves user account intact
    const unassignRes = await api(`/api/org/departments/${cardRoom.id}/head`, { method: 'DELETE' });
    expect(unassignRes.status).toBe(200);
    expect(unassignRes.json.department.head_user_id).toBeNull();
    const stillExists = queryOne<{ id: string }>(`SELECT id FROM users WHERE email = ?`, ['bethlehem.card@fittest.org']);
    expect(stillExists).toBeTruthy();

    // Non-admin Department Head cannot reassign heads
    const newHeadToken = jwt.sign({ sub: stillExists!.id, orgId, type: 'access' }, env.jwtAccessSecret, { expiresIn: '1h' });
    expect(
      (
        await api(`/api/org/departments/${cardRoom.id}/head`, {
          method: 'PUT',
          token: newHeadToken,
          body: { mode: 'ASSIGN', userId: oldHeadId },
        })
      ).status,
    ).toBe(403);
  });
});
