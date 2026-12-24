import { execute, nowIso, queryAll, queryOne, withTransaction } from './db.ts';

export const CENTRAL_MAIN_STORE_CODE = 'MAIN-STORE';
export const CENTRAL_MAIN_STORE_NAME = 'Central Main Store';

const SIMPLE_WAREHOUSE_REF_TABLES: Array<{ table: string; column: string }> = [
  { table: 'stock_transactions', column: 'warehouse_id' },
  { table: 'stock_counts', column: 'warehouse_id' },
  { table: 'purchase_requisitions', column: 'warehouse_id' },
  { table: 'purchase_orders', column: 'warehouse_id' },
  { table: 'goods_receipts', column: 'warehouse_id' },
  { table: 'purchase_returns', column: 'warehouse_id' },
  { table: 'department_requisitions', column: 'warehouse_id' },
  { table: 'department_stock_batches', column: 'source_warehouse_id' },
  { table: 'pharmacy_sales', column: 'warehouse_id' },
  { table: 'pharmacy_reservations', column: 'warehouse_id' },
  { table: 'pharmacy_cashbook_entries', column: 'warehouse_id' },
  { table: 'optical_orders', column: 'warehouse_id' },
  { table: 'optical_cash_registers', column: 'warehouse_id' },
  { table: 'optical_pos_holds', column: 'warehouse_id' },
  { table: 'optical_returns', column: 'warehouse_id' },
  { table: 'workshop_jobs', column: 'warehouse_id' },
  { table: 'workshop_material_issues', column: 'warehouse_id' },
  { table: 'stock_item_requests', column: 'warehouse_id' },
];

function tableExists(tableName: string): boolean {
  return Boolean(
    queryOne<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, [tableName]),
  );
}

/**
 * Resolves the organization's primary Central Main Store warehouse id.
 * Designed to stay compatible when additional stores are added later.
 */
export function getCentralMainStoreId(organizationId: string, branchId?: string | null): string | null {
  const byCode = queryOne<{ id: string }>(
    `SELECT id FROM warehouses
     WHERE organization_id = ? AND status = 'ACTIVE' AND UPPER(code) = ?
     ORDER BY CASE WHEN ? IS NOT NULL AND branch_id = ? THEN 0 ELSE 1 END
     LIMIT 1`,
    [organizationId, CENTRAL_MAIN_STORE_CODE, branchId ?? null, branchId ?? null],
  );
  if (byCode) return byCode.id;

  const byMedical = queryOne<{ id: string }>(
    `SELECT id FROM warehouses
     WHERE organization_id = ? AND status = 'ACTIVE' AND UPPER(warehouse_type) = 'MEDICAL_STORE'
     ORDER BY CASE WHEN ? IS NOT NULL AND branch_id = ? THEN 0 ELSE 1 END, code ASC
     LIMIT 1`,
    [organizationId, branchId ?? null, branchId ?? null],
  );
  if (byMedical) return byMedical.id;

  const anyActive = queryOne<{ id: string }>(
    `SELECT id FROM warehouses
     WHERE organization_id = ? AND status = 'ACTIVE'
     ORDER BY CASE WHEN ? IS NOT NULL AND branch_id = ? THEN 0 ELSE 1 END, code ASC
     LIMIT 1`,
    [organizationId, branchId ?? null, branchId ?? null],
  );
  return anyActive?.id ?? null;
}

/**
 * Consolidates all existing warehouses for an organization into a single
 * Central Main Store while preserving multi-store schema extensibility so
 * additional stores can be added later without redesigning the database.
 *
 * Idempotent: once only one warehouse exists and is named Central Main Store,
 * it becomes a fast no-op.
 */
export function consolidateToCentralMainStore(organizationId: string): {
  centralWarehouseId: string | null;
  removedCount: number;
} {
  return withTransaction(() => {
    const warehouses = queryAll<{
      id: string;
      branch_id: string;
      code: string;
      name: string;
      warehouse_type: string;
      manager_name: string | null;
      status: string;
    }>(
      `SELECT id, branch_id, code, name, warehouse_type, manager_name, status
       FROM warehouses
       WHERE organization_id = ?
       ORDER BY
         CASE WHEN UPPER(code) = 'MAIN-STORE' THEN 0
              WHEN UPPER(code) = 'HO-MED' THEN 1
              WHEN UPPER(warehouse_type) = 'MEDICAL_STORE' THEN 2
              ELSE 3 END,
         status = 'ACTIVE' DESC,
         code ASC`,
      [organizationId],
    );

    if (warehouses.length === 0) {
      return { centralWarehouseId: null, removedCount: 0 };
    }

    const primary = warehouses[0];
    const extras = warehouses.slice(1);
    const now = nowIso();

    // Ensure the primary store is canonically labeled as the Central Main Store
    const mainBranch = queryOne<{ id: string }>(
      `SELECT id FROM branches WHERE organization_id = ? ORDER BY is_head_office DESC, created_at ASC LIMIT 1`,
      [organizationId],
    );
    const targetBranchId = mainBranch?.id || primary.branch_id;

    if (
      primary.code !== CENTRAL_MAIN_STORE_CODE ||
      primary.name !== CENTRAL_MAIN_STORE_NAME ||
      primary.warehouse_type !== 'MEDICAL_STORE' ||
      primary.branch_id !== targetBranchId ||
      primary.status !== 'ACTIVE'
    ) {
      const codeCollision = queryOne<{ id: string }>(
        `SELECT id FROM warehouses WHERE branch_id = ? AND UPPER(code) = ? AND id != ?`,
        [targetBranchId, CENTRAL_MAIN_STORE_CODE, primary.id],
      );
      execute(
        `UPDATE warehouses
         SET branch_id = ?,
             code = ?,
             name = ?,
             warehouse_type = 'MEDICAL_STORE',
             status = 'ACTIVE'
         WHERE id = ?`,
        [targetBranchId, codeCollision ? primary.code : CENTRAL_MAIN_STORE_CODE, CENTRAL_MAIN_STORE_NAME, primary.id],
      );
    }

    if (extras.length === 0) {
      return { centralWarehouseId: primary.id, removedCount: 0 };
    }

    const existingSimpleRefs = SIMPLE_WAREHOUSE_REF_TABLES.filter((r) => tableExists(r.table));

    for (const extra of extras) {
      // 1. Merge product_batches (UNIQUE warehouse_id, product_id, batch_number)
      const batches = queryAll<{
        id: string;
        product_id: string;
        batch_number: string;
        expiry_date: string | null;
        qty_on_hand: number;
        qty_reserved: number;
        unit_cost: number;
      }>(
        `SELECT id, product_id, batch_number, expiry_date, qty_on_hand, qty_reserved, unit_cost
         FROM product_batches WHERE warehouse_id = ?`,
        [extra.id],
      );
      for (const b of batches) {
        const targetBatch = queryOne<{ id: string; qty_on_hand: number; unit_cost: number }>(
          `SELECT id, qty_on_hand, unit_cost FROM product_batches
           WHERE warehouse_id = ? AND product_id = ? AND batch_number = ?`,
          [primary.id, b.product_id, b.batch_number],
        );
        if (targetBatch) {
          const totalQty = targetBatch.qty_on_hand + b.qty_on_hand;
          const newCost =
            totalQty > 0
              ? Number(((targetBatch.qty_on_hand * targetBatch.unit_cost + b.qty_on_hand * b.unit_cost) / totalQty).toFixed(4))
              : targetBatch.unit_cost;
          execute(
            `UPDATE product_batches
             SET qty_on_hand = qty_on_hand + ?,
                 qty_reserved = qty_reserved + ?,
                 unit_cost = ?,
                 expiry_date = COALESCE(expiry_date, ?)
             WHERE id = ?`,
            [b.qty_on_hand, b.qty_reserved, newCost, b.expiry_date, targetBatch.id],
          );
          if (tableExists('pharmacy_reservations')) {
            execute(`UPDATE pharmacy_reservations SET batch_id = ? WHERE batch_id = ?`, [targetBatch.id, b.id]);
          }
          if (tableExists('stock_transaction_items')) {
            execute(`UPDATE stock_transaction_items SET batch_id = ? WHERE batch_id = ?`, [targetBatch.id, b.id]);
          }
          execute(`DELETE FROM product_batches WHERE id = ?`, [b.id]);
        } else {
          execute(`UPDATE product_batches SET warehouse_id = ?, branch_id = ? WHERE id = ?`, [
            primary.id,
            targetBranchId,
            b.id,
          ]);
        }
      }

      // 2. Merge stock_balances (UNIQUE warehouse_id, product_id)
      const bals = queryAll<{
        id: string;
        product_id: string;
        qty_on_hand: number;
        qty_reserved: number;
        qty_in_transit: number;
        avg_unit_cost: number;
        reorder_level: number | null;
      }>(
        `SELECT id, product_id, qty_on_hand, qty_reserved, qty_in_transit, avg_unit_cost, reorder_level
         FROM stock_balances WHERE warehouse_id = ?`,
        [extra.id],
      );
      for (const bal of bals) {
        const targetBal = queryOne<{
          id: string;
          qty_on_hand: number;
          avg_unit_cost: number;
        }>(
          `SELECT id, qty_on_hand, avg_unit_cost FROM stock_balances
           WHERE warehouse_id = ? AND product_id = ?`,
          [primary.id, bal.product_id],
        );
        if (targetBal) {
          const totalQty = targetBal.qty_on_hand + bal.qty_on_hand;
          const newAvg =
            totalQty > 0
              ? Number(((targetBal.qty_on_hand * targetBal.avg_unit_cost + bal.qty_on_hand * bal.avg_unit_cost) / totalQty).toFixed(4))
              : targetBal.avg_unit_cost;
          execute(
            `UPDATE stock_balances
             SET qty_on_hand = qty_on_hand + ?,
                 qty_reserved = qty_reserved + ?,
                 qty_in_transit = qty_in_transit + ?,
                 avg_unit_cost = ?,
                 reorder_level = COALESCE(reorder_level, ?),
                 updated_at = ?
             WHERE id = ?`,
            [bal.qty_on_hand, bal.qty_reserved, bal.qty_in_transit, newAvg, bal.reorder_level, now, targetBal.id],
          );
          execute(`DELETE FROM stock_balances WHERE id = ?`, [bal.id]);
        } else {
          execute(`UPDATE stock_balances SET warehouse_id = ?, branch_id = ?, updated_at = ? WHERE id = ?`, [
            primary.id,
            targetBranchId,
            now,
            bal.id,
          ]);
        }
      }

      // 3. Merge warehouse_zones & warehouse_locations
      const zones = queryAll<{ id: string; code: string }>(`SELECT id, code FROM warehouse_zones WHERE warehouse_id = ?`, [
        extra.id,
      ]);
      for (const z of zones) {
        const targetZone = queryOne<{ id: string }>(
          `SELECT id FROM warehouse_zones WHERE warehouse_id = ? AND UPPER(code) = ?`,
          [primary.id, z.code.toUpperCase()],
        );
        const destZoneId = targetZone?.id || z.id;
        if (!targetZone) {
          execute(`UPDATE warehouse_zones SET warehouse_id = ? WHERE id = ?`, [primary.id, z.id]);
        }

        const locs = queryAll<{ id: string; code: string }>(`SELECT id, code FROM warehouse_locations WHERE zone_id = ?`, [
          z.id,
        ]);
        for (const loc of locs) {
          const dupLoc = queryOne<{ id: string }>(
            `SELECT id FROM warehouse_locations WHERE warehouse_id = ? AND UPPER(code) = ? AND id != ?`,
            [primary.id, loc.code.toUpperCase(), loc.id],
          );
          if (dupLoc) {
            execute(`DELETE FROM warehouse_locations WHERE id = ?`, [loc.id]);
          } else {
            execute(`UPDATE warehouse_locations SET warehouse_id = ?, zone_id = ? WHERE id = ?`, [
              primary.id,
              destZoneId,
              loc.id,
            ]);
          }
        }
        if (targetZone) {
          execute(`DELETE FROM warehouse_zones WHERE id = ?`, [z.id]);
        }
      }

      // 4. Remap user_warehouse_access (PRIMARY KEY user_id, warehouse_id)
      const userAccessRows = queryAll<{ user_id: string; can_issue: number; can_receive: number }>(
        `SELECT user_id, can_issue, can_receive FROM user_warehouse_access WHERE warehouse_id = ?`,
        [extra.id],
      );
      for (const ua of userAccessRows) {
        execute(
          `INSERT INTO user_warehouse_access (user_id, warehouse_id, can_issue, can_receive)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, warehouse_id) DO NOTHING`,
          [ua.user_id, primary.id, ua.can_issue, ua.can_receive],
        );
      }
      execute(`DELETE FROM user_warehouse_access WHERE warehouse_id = ?`, [extra.id]);

      // 5. Re-point simple foreign key references
      for (const ref of existingSimpleRefs) {
        execute(`UPDATE ${ref.table} SET ${ref.column} = ? WHERE ${ref.column} = ?`, [primary.id, extra.id]);
      }

      // 6. Clean up warehouse_transfers that collapse into self-transfers
      if (tableExists('warehouse_transfers')) {
        const transfers = queryAll<{ id: string; from_warehouse_id: string; to_warehouse_id: string }>(
          `SELECT id, from_warehouse_id, to_warehouse_id FROM warehouse_transfers
           WHERE from_warehouse_id = ? OR to_warehouse_id = ?`,
          [extra.id, extra.id],
        );
        for (const tr of transfers) {
          const nextFrom = tr.from_warehouse_id === extra.id ? primary.id : tr.from_warehouse_id;
          const nextTo = tr.to_warehouse_id === extra.id ? primary.id : tr.to_warehouse_id;
          if (nextFrom === nextTo) {
            if (tableExists('warehouse_transfer_items')) {
              execute(`DELETE FROM warehouse_transfer_items WHERE transfer_id = ?`, [tr.id]);
            }
            execute(`DELETE FROM warehouse_transfers WHERE id = ?`, [tr.id]);
          } else {
            execute(
              `UPDATE warehouse_transfers
               SET from_warehouse_id = ?, to_warehouse_id = ?, from_branch_id = ?, to_branch_id = ?
               WHERE id = ?`,
              [nextFrom, nextTo, targetBranchId, targetBranchId, tr.id],
            );
          }
        }
      }

      // 7. Finally remove redundant warehouse row
      execute(`DELETE FROM warehouses WHERE id = ?`, [extra.id]);
    }

    // Rename the primary warehouse code to MAIN-STORE now that any collisions are removed
    execute(
      `UPDATE warehouses
       SET branch_id = ?,
           code = ?,
           name = ?,
           warehouse_type = 'MEDICAL_STORE',
           status = 'ACTIVE'
       WHERE id = ?`,
      [targetBranchId, CENTRAL_MAIN_STORE_CODE, CENTRAL_MAIN_STORE_NAME, primary.id],
    );

    return { centralWarehouseId: primary.id, removedCount: extras.length };
  });
}

export function consolidateAllOrgsToCentralMainStore(): void {
  const orgs = queryAll<{ id: string }>(`SELECT id FROM organizations`);
  for (const org of orgs) {
    consolidateToCentralMainStore(org.id);
  }
}
