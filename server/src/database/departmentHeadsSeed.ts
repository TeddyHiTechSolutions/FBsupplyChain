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
    } else if (
      dept.code !== spec.code ||
      dept.name !== spec.name
    ) {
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

    // Keep OR-01 cost center distinct from OPT-01 (legacy seed assigned CC-301 to both)
    if (spec.code === 'OR-01') {
      execute(
        `UPDATE departments SET cost_center_code = ? WHERE id = ? AND (cost_center_code IS NULL OR cost_center_code = 'CC-301')`,
        [spec.costCenterCode, dept.id],
      );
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

export const APPROVED_DEPARTMENT_CODES = new Set(STANDARD_DEPARTMENTS.map((d) => d.code.toUpperCase()));

/**
 * Safely consolidates any inventory/operational references from unapproved departments
 * into OR-01 (Operating Room) and removes all departments outside the 8 approved units.
 */
export function pruneToApprovedDepartments(organizationId: string): void {
  const approvedCodes = Array.from(APPROVED_DEPARTMENT_CODES);
  const placeholders = approvedCodes.map(() => '?').join(',');

  const extraDepts = queryAll<{ id: string; code: string; name: string }>(
    `SELECT id, code, name FROM departments WHERE organization_id = ? AND UPPER(code) NOT IN (${placeholders})`,
    [organizationId, ...approvedCodes],
  );
  if (extraDepts.length === 0) return;

  const orDept = queryOne<{ id: string; branch_id: string }>(
    `SELECT id, branch_id FROM departments WHERE organization_id = ? AND UPPER(code) = 'OR-01' LIMIT 1`,
    [organizationId],
  );
  const targetDeptId = orDept?.id;
  const now = nowIso();

  for (const extra of extraDepts) {
    if (targetDeptId) {
      // 1. Merge department_stock_balances
      const bals = queryAll<{
        id: string;
        product_id: string;
        qty_on_hand: number;
        qty_reserved: number;
        min_stock: number;
        max_stock: number;
        reorder_qty: number;
        avg_unit_cost: number;
      }>(`SELECT * FROM department_stock_balances WHERE department_id = ?`, [extra.id]);

      for (const b of bals) {
        const existing = queryOne<{
          id: string;
          qty_on_hand: number;
          qty_reserved: number;
          avg_unit_cost: number;
        }>(`SELECT id, qty_on_hand, qty_reserved, avg_unit_cost FROM department_stock_balances WHERE department_id = ? AND product_id = ?`, [
          targetDeptId,
          b.product_id,
        ]);
        if (existing) {
          const totalQty = existing.qty_on_hand + b.qty_on_hand;
          const newAvg =
            totalQty > 0
              ? Number(((existing.qty_on_hand * existing.avg_unit_cost + b.qty_on_hand * b.avg_unit_cost) / totalQty).toFixed(4))
              : existing.avg_unit_cost;
          execute(
            `UPDATE department_stock_balances
             SET qty_on_hand = qty_on_hand + ?, qty_reserved = qty_reserved + ?, avg_unit_cost = ?, updated_at = ?
             WHERE id = ?`,
            [b.qty_on_hand, b.qty_reserved, newAvg, now, existing.id],
          );
          execute(`DELETE FROM department_stock_balances WHERE id = ?`, [b.id]);
        } else {
          execute(`UPDATE department_stock_balances SET department_id = ?, branch_id = ?, updated_at = ? WHERE id = ?`, [
            targetDeptId,
            orDept.branch_id,
            now,
            b.id,
          ]);
        }
      }

      // 2. Merge department_stock_batches
      const batches = queryAll<{
        id: string;
        product_id: string;
        batch_number: string;
        qty_on_hand: number;
        qty_reserved: number;
      }>(`SELECT id, product_id, batch_number, qty_on_hand, qty_reserved FROM department_stock_batches WHERE department_id = ?`, [
        extra.id,
      ]);

      for (const bt of batches) {
        const existing = queryOne<{ id: string }>(
          `SELECT id FROM department_stock_batches WHERE department_id = ? AND product_id = ? AND batch_number = ?`,
          [targetDeptId, bt.product_id, bt.batch_number],
        );
        if (existing) {
          execute(
            `UPDATE department_stock_batches SET qty_on_hand = qty_on_hand + ?, qty_reserved = qty_reserved + ? WHERE id = ?`,
            [bt.qty_on_hand, bt.qty_reserved, existing.id],
          );
          execute(`DELETE FROM department_stock_batches WHERE id = ?`, [bt.id]);
        } else {
          execute(`UPDATE department_stock_batches SET department_id = ?, branch_id = ? WHERE id = ?`, [
            targetDeptId,
            orDept.branch_id,
            bt.id,
          ]);
        }
      }

      // 3. Re-point ledger, adjustments, requisitions, stock counts, and stock item requests
      execute(`UPDATE department_stock_ledger SET department_id = ?, branch_id = ? WHERE department_id = ?`, [
        targetDeptId,
        orDept.branch_id,
        extra.id,
      ]);
      execute(`UPDATE department_stock_adjustments SET department_id = ?, branch_id = ? WHERE department_id = ?`, [
        targetDeptId,
        orDept.branch_id,
        extra.id,
      ]);
      execute(`UPDATE department_requisitions SET department_id = ?, branch_id = ? WHERE department_id = ?`, [
        targetDeptId,
        orDept.branch_id,
        extra.id,
      ]);
      execute(`UPDATE department_stock_counts SET department_id = ?, branch_id = ? WHERE department_id = ?`, [
        targetDeptId,
        orDept.branch_id,
        extra.id,
      ]);
      execute(`UPDATE stock_item_requests SET department_id = ? WHERE department_id = ?`, [
        targetDeptId,
        extra.id,
      ]);

      // 4. Remove any transfers that would become self-transfers, otherwise re-point
      const transfers = queryAll<{ id: string; from_department_id: string; to_department_id: string }>(
        `SELECT id, from_department_id, to_department_id FROM department_transfers WHERE from_department_id = ? OR to_department_id = ?`,
        [extra.id, extra.id],
      );
      for (const tr of transfers) {
        const nextFrom = tr.from_department_id === extra.id ? targetDeptId : tr.from_department_id;
        const nextTo = tr.to_department_id === extra.id ? targetDeptId : tr.to_department_id;
        if (nextFrom === nextTo) {
          execute(`DELETE FROM department_transfer_items WHERE transfer_id = ?`, [tr.id]);
          execute(`DELETE FROM department_transfers WHERE id = ?`, [tr.id]);
        } else {
          execute(`UPDATE department_transfers SET from_department_id = ?, to_department_id = ? WHERE id = ?`, [
            nextFrom,
            nextTo,
            tr.id,
          ]);
        }
      }
    }

    // 5. Remove any user access links to unapproved department
    execute(`DELETE FROM user_department_access WHERE department_id = ?`, [extra.id]);

    // 6. Delete the unapproved department
    execute(`DELETE FROM departments WHERE id = ?`, [extra.id]);
  }
}

export function ensureStandardDepartmentsForAllOrgs(): void {
  const orgs = queryAll<{ id: string }>(`SELECT id FROM organizations`);
  for (const org of orgs) {
    ensureStandardDepartmentsAndHeads(org.id);
    pruneToApprovedDepartments(org.id);
  }
}
