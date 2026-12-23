import bcrypt from 'bcryptjs';
import { execute, newId, nowIso, queryAll, queryOne } from './db.ts';
import { seedRolesForOrganization } from './seedOphthalmology.ts';

export const PENDING_PASSWORD_HASH = '!PENDING_PASSWORD_SETUP!';

export interface StandardDeptSpec {
  code: string;
  legacyCodes?: string[];
  name: string;
  deptType: string;
  costCenterCode: string;
  headFullName: string;
  headEmailPrefix: string;
  roleCodes: string[];
  warehouseTypes?: string[];
}

export const STANDARD_DEPARTMENTS: StandardDeptSpec[] = [
  {
    code: 'OPD-01',
    name: 'OPD (Outpatient Department)',
    deptType: 'OPD',
    costCenterCode: 'CC-101',
    headFullName: 'Dr. Samuel Bekele',
    headEmailPrefix: 'opd.head',
    roleCodes: ['DEPARTMENT_HEAD'],
  },
  {
    code: 'OR-01',
    legacyCodes: ['OT-01'],
    name: 'OR (Operating Room)',
    deptType: 'OT',
    costCenterCode: 'CC-201',
    headFullName: 'Sr. Tigist Alemayehu',
    headEmailPrefix: 'or.head',
    roleCodes: ['DEPARTMENT_HEAD'],
  },
  {
    code: 'OPT-01',
    name: 'Optical Shop',
    deptType: 'OPTICAL',
    costCenterCode: 'CC-301',
    headFullName: 'Dawit Kebede',
    headEmailPrefix: 'optical.head',
    roleCodes: ['DEPARTMENT_HEAD', 'OPTICAL_MANAGER'],
    warehouseTypes: ['OPTICAL_SHOP', 'WORKSHOP'],
  },
  {
    code: 'PHM-01',
    name: 'Pharmacy',
    deptType: 'PHARMACY',
    costCenterCode: 'CC-401',
    headFullName: 'Dr. Hanna Tesfaye',
    headEmailPrefix: 'pharmacy.head',
    roleCodes: ['DEPARTMENT_HEAD', 'PHARMACIST'],
    warehouseTypes: ['PHARMACY'],
  },
  {
    code: 'HSK-01',
    name: 'Housekeeping',
    deptType: 'HOUSEKEEPING',
    costCenterCode: 'CC-501',
    headFullName: 'Meron Girma',
    headEmailPrefix: 'housekeeping.head',
    roleCodes: ['DEPARTMENT_HEAD'],
  },
  {
    code: 'FIN-01',
    name: 'Finance and Administration',
    deptType: 'FINANCE_ADMIN',
    costCenterCode: 'CC-601',
    headFullName: 'Yohannes Tadesse',
    headEmailPrefix: 'finance.head',
    roleCodes: ['DEPARTMENT_HEAD', 'FINANCE_MANAGER'],
  },
  {
    code: 'CRD-01',
    name: 'Card Room',
    deptType: 'CARD_ROOM',
    costCenterCode: 'CC-701',
    headFullName: 'Selamawit Demissie',
    headEmailPrefix: 'cardroom.head',
    roleCodes: ['DEPARTMENT_HEAD'],
  },
  {
    code: 'SEC-01',
    name: 'Security',
    deptType: 'SECURITY',
    costCenterCode: 'CC-801',
    headFullName: 'Abebe Mulugeta',
    headEmailPrefix: 'security.head',
    roleCodes: ['DEPARTMENT_HEAD'],
  },
];

function orgEmailDomain(orgCode: string): string {
  const slug = orgCode.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24) || 'hospital';
  return `${slug}.org`;
}

export function ensureStandardDepartmentsAndHeads(organizationId: string): void {
  const org = queryOne<{ id: string; code: string }>(`SELECT id, code FROM organizations WHERE id = ?`, [organizationId]);
  if (!org) return;

  // Ensure DEPARTMENT_HEAD and default system roles exist for this org
  seedRolesForOrganization(organizationId);

  const headBranch = queryOne<{ id: string }>(
    `SELECT id FROM branches WHERE organization_id = ? ORDER BY is_head_office DESC, created_at ASC LIMIT 1`,
    [organizationId],
  );
  if (!headBranch) return;

  const domain = orgEmailDomain(org.code);
  const now = nowIso();
  const initialPw = (process.env.DEPT_HEAD_INITIAL_PASSWORD || '').trim();
  const defaultPasswordHash = initialPw.length >= 8 ? bcrypt.hashSync(initialPw, 10) : PENDING_PASSWORD_HASH;

  for (const spec of STANDARD_DEPARTMENTS) {
    // 1. Find existing department by canonical code, legacy code, or exact name in head office branch
    let dept = queryOne<{ id: string; code: string; name: string; head_user_id: string | null }>(
      `SELECT id, code, name, head_user_id FROM departments WHERE organization_id = ? AND branch_id = ? AND UPPER(code) = ?`,
      [organizationId, headBranch.id, spec.code.toUpperCase()],
    );

    if (!dept && spec.legacyCodes?.length) {
      for (const leg of spec.legacyCodes) {
        dept = queryOne<{ id: string; code: string; name: string; head_user_id: string | null }>(
          `SELECT id, code, name, head_user_id FROM departments WHERE organization_id = ? AND branch_id = ? AND UPPER(code) = ?`,
          [organizationId, headBranch.id, leg.toUpperCase()],
        );
        if (dept) break;
      }
    }

    if (!dept) {
      dept = queryOne<{ id: string; code: string; name: string; head_user_id: string | null }>(
        `SELECT id, code, name, head_user_id FROM departments WHERE organization_id = ? AND branch_id = ? AND LOWER(name) = ?`,
        [organizationId, headBranch.id, spec.name.toLowerCase()],
      );
    }

    if (!dept) {
      const id = newId('dept');
      execute(
        `INSERT INTO departments (id, organization_id, branch_id, code, name, dept_type, cost_center_code, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
        [id, organizationId, headBranch.id, spec.code, spec.name, spec.deptType, spec.costCenterCode],
      );
      dept = { id, code: spec.code, name: spec.name, head_user_id: null };
    } else if (dept.code !== spec.code || dept.name !== spec.name) {
      // Preserve ID so all existing stock balances, batches, transfers & ledger rows stay intact
      const codeTaken = queryOne<{ id: string }>(
        `SELECT id FROM departments WHERE branch_id = ? AND UPPER(code) = ? AND id != ?`,
        [headBranch.id, spec.code.toUpperCase(), dept.id],
      );
      if (!codeTaken) {
        execute(
          `UPDATE departments SET code = ?, name = ?, dept_type = ?, cost_center_code = COALESCE(cost_center_code, ?) WHERE id = ?`,
          [spec.code, spec.name, spec.deptType, spec.costCenterCode, dept.id],
        );
      }
    }

    // 2. If this department already has an assigned head user that still exists, keep it untouched
    if (dept.head_user_id) {
      const headExists = queryOne<{ id: string }>(
        `SELECT id FROM users WHERE id = ? AND organization_id = ?`,
        [dept.head_user_id, organizationId],
      );
      if (headExists) continue;
    }

    // 3. Create or locate individual Department Head user account
    const email = `${spec.headEmailPrefix}@${domain}`.toLowerCase();
    let headUser = queryOne<{ id: string; organization_id: string }>(
      `SELECT id, organization_id FROM users WHERE LOWER(email) = ?`,
      [email],
    );

    if (headUser && headUser.organization_id !== organizationId) {
      // Rare collision with another tenant; skip safely instead of crossing tenant boundaries
      continue;
    }

    const roleRows = spec.roleCodes
      .map((rc) =>
        queryOne<{ id: string; code: string }>(
          `SELECT id, code FROM roles WHERE organization_id = ? AND code = ?`,
          [organizationId, rc],
        ),
      )
      .filter((r): r is { id: string; code: string } => Boolean(r));

    const primaryRoleCode = roleRows[0]?.code || 'DEPARTMENT_HEAD';

    if (!headUser) {
      const uid = newId('usr');
      execute(
        `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'ACTIVE', ?)`,
        [uid, organizationId, email, spec.headFullName, defaultPasswordHash, primaryRoleCode, now],
      );
      headUser = { id: uid, organization_id: organizationId };
    }

    for (const r of roleRows) {
      execute(
        `INSERT OR IGNORE INTO user_roles (user_id, role_id, assigned_at) VALUES (?, ?, ?)`,
        [headUser.id, r.id, now],
      );
    }

    // Scope branch strictly to head office branch
    execute(
      `INSERT OR IGNORE INTO user_branch_access (user_id, branch_id) VALUES (?, ?)`,
      [headUser.id, headBranch.id],
    );

    // Optional dedicated warehouse scope (e.g. Optical Shop -> Optical Dispensary, Pharmacy -> Pharmacy Store)
    if (spec.warehouseTypes?.length) {
      const ph = spec.warehouseTypes.map(() => '?').join(',');
      const whs = queryAll<{ id: string }>(
        `SELECT id FROM warehouses WHERE organization_id = ? AND branch_id = ? AND UPPER(warehouse_type) IN (${ph})`,
        [organizationId, headBranch.id, ...spec.warehouseTypes.map((t) => t.toUpperCase())],
      );
      for (const w of whs) {
        execute(
          `INSERT OR IGNORE INTO user_warehouse_access (user_id, warehouse_id, can_issue, can_receive) VALUES (?, ?, 1, 1)`,
          [headUser.id, w.id],
        );
      }
    }

    // Strictly isolate Department Head to their single assigned department
    execute(
      `INSERT INTO user_department_access (user_id, department_id, can_request, can_manage, assigned_at)
       VALUES (?, ?, 1, 1, ?)
       ON CONFLICT(user_id, department_id) DO UPDATE SET can_request = 1, can_manage = 1`,
      [headUser.id, dept.id, now],
    );

    execute(
      `UPDATE departments SET head_user_id = ? WHERE id = ? AND organization_id = ?`,
      [headUser.id, dept.id, organizationId],
    );
  }
}

export function ensureStandardDepartmentsForAllOrgs(): void {
  const orgs = queryAll<{ id: string }>(`SELECT id FROM organizations`);
  for (const org of orgs) {
    ensureStandardDepartmentsAndHeads(org.id);
  }
}
