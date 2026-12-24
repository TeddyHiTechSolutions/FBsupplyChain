import { Router } from 'express';
import { z } from 'zod';
import { execute, newId, queryAll } from '../../database/db.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { assertBranchAccess, assertWarehouseAccess, requireAuth, requirePermission } from '../../middleware/auth.ts';

const router = Router();
router.use(requireAuth);

router.get('/', requirePermission('warehouses:read', 'inventory:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  const warehouses = queryAll(
    `SELECT w.*, b.name AS branch_name, b.code AS branch_code,
            COALESCE((SELECT SUM(sb.qty_on_hand * sb.avg_unit_cost) FROM stock_balances sb WHERE sb.warehouse_id = w.id), 0) AS stock_value,
            COALESCE((SELECT COUNT(*) FROM stock_balances sb WHERE sb.warehouse_id = w.id AND sb.qty_on_hand > 0), 0) AS active_skus
     FROM warehouses w
     JOIN branches b ON b.id = w.branch_id
     WHERE w.organization_id = ?
     ORDER BY b.name, w.name`,
    [orgId],
  ).filter((w: Record<string, unknown>) => req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(w.id)));

  const allowedIds = new Set(warehouses.map((w: Record<string, unknown>) => String(w.id)));
  const zones = queryAll(
    `SELECT z.*, w.name AS warehouse_name FROM warehouse_zones z JOIN warehouses w ON w.id = z.warehouse_id WHERE w.organization_id = ?`,
    [orgId],
  ).filter((z: Record<string, unknown>) => req.auth!.isSuperAdmin || allowedIds.has(String(z.warehouse_id)));
  const locations = queryAll(
    `SELECT l.*, z.name AS zone_name FROM warehouse_locations l JOIN warehouse_zones z ON z.id = l.zone_id JOIN warehouses w ON w.id = l.warehouse_id WHERE w.organization_id = ?`,
    [orgId],
  ).filter((l: Record<string, unknown>) => req.auth!.isSuperAdmin || allowedIds.has(String(l.warehouse_id)));

  res.json({ warehouses, zones, locations });
});

const createWhSchema = z.object({
  branchId: z.string().min(3),
  code: z.string().min(2).max(24),
  name: z.string().min(2).max(160),
  warehouseType: z.enum(['MEDICAL_STORE', 'PHARMACY', 'OPTICAL_SHOP', 'WORKSHOP', 'SURGICAL_STORE']),
  managerName: z.string().optional(),
});

router.post('/', requirePermission('warehouses:write'), (req, res, next) => {
  try {
    const body = createWhSchema.parse(req.body);
    assertBranchAccess(req.auth!, body.branchId);
    const id = newId('wh');
    execute(
      `INSERT INTO warehouses (id, organization_id, branch_id, code, name, warehouse_type, manager_name, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      [id, req.auth!.organizationId, body.branchId, body.code.toUpperCase(), body.name, body.warehouseType, body.managerName ?? null],
    );

    const zId = newId('zn');
    execute(
      `INSERT INTO warehouse_zones (id, warehouse_id, code, name, temp_control) VALUES (?, ?, 'Z-MAIN', 'Primary Storage Zone', '15-25C')`,
      [zId, id],
    );
    execute(
      `INSERT INTO warehouse_locations (id, warehouse_id, zone_id, rack, shelf, bin, code) VALUES (?, ?, ?, 'R01', 'S01', 'B01', 'Z-MAIN-R01-S01-B01')`,
      [newId('loc'), id, zId],
    );

    recordAudit({
      organizationId: req.auth!.organizationId,
      branchId: body.branchId,
      userId: req.auth!.userId,
      action: 'WAREHOUSE_CREATED',
      entityType: 'WAREHOUSE',
      entityId: id,
      details: { code: body.code, name: body.name },
    });

    res.status(201).json({ id, ...body });
  } catch (err) {
    next(err);
  }
});

const createZoneSchema = z.object({
  code: z.string().min(2).max(24),
  name: z.string().min(2).max(120),
  tempControl: z.string().optional(),
  rack: z.string().default('R01'),
  shelf: z.string().default('S01'),
  bin: z.string().default('B01'),
});

router.post('/:warehouseId/zones', requirePermission('warehouses:write'), (req, res, next) => {
  try {
    const warehouseId = String(req.params.warehouseId);
    assertWarehouseAccess(req.auth!, warehouseId);
    const body = createZoneSchema.parse(req.body);
    const zId = newId('zn');
    execute(
      `INSERT INTO warehouse_zones (id, warehouse_id, code, name, temp_control) VALUES (?, ?, ?, ?, ?)`,
      [zId, warehouseId, body.code.toUpperCase(), body.name, body.tempControl ?? null],
    );
    const locCode = `${body.code.toUpperCase()}-${body.rack}-${body.shelf}-${body.bin}`;
    execute(
      `INSERT INTO warehouse_locations (id, warehouse_id, zone_id, rack, shelf, bin, code) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [newId('loc'), warehouseId, zId, body.rack, body.shelf, body.bin, locCode],
    );
    res.status(201).json({ id: zId, locCode });
  } catch (err) {
    next(err);
  }
});

export default router;
