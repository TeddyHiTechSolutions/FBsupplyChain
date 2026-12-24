import { Router } from 'express';
import { z } from 'zod';
import { execute, newId, nextDocNumber, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { seedOpticalSuiteData } from '../../database/seedOphthalmology.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { assertBranchAccess, assertWarehouseAccess, requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { hasPermissionMatch } from '../rbac/permissions.ts';
import { receiveStockAtomic } from '../inventory/inventory.service.ts';
import { ensureUniqueSku, resolveAndValidateProductCode } from '../products/categoryCode.service.ts';
import {
  applySplitPaymentsToLedger,
  canViewOpticalCosts,
  checkoutOpticalPosAtomic,
  createMultiPairOrderAtomic,
  formatOpticalReconciliationCsv,
  getOpticalShiftReconciliationReport,
  processOpticalReturnAtomic,
  resolveEffectiveProductPrice,
  type SplitPaymentInput,
} from './optical.service.ts';

const router = Router();
router.use(requireAuth);

const paymentMethodEnum = z.enum(['CASH', 'CARD', 'MOBILE', 'TELEBIRR', 'INSURANCE', 'CREDIT']);
const splitPaymentSchema = z.object({
  method: paymentMethodEnum,
  amount: z.number().positive(),
  referenceNumber: z.string().max(80).optional(),
});

function ensureSeeded(orgId: string): void {
  seedOpticalSuiteData(orgId);
}

router.get('/overview', requirePermission('optical:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  ensureSeeded(orgId);

  const customers = queryAll(
    `SELECT c.*, b.name AS branch_name
     FROM optical_customers c
     JOIN branches b ON b.id = c.branch_id
     WHERE c.organization_id = ?
     ORDER BY c.created_at DESC`,
    [orgId],
  );

  const prescriptions = queryAll(
    `SELECT rx.*, c.full_name AS customer_name, c.patient_mrn, c.phone AS customer_phone
     FROM optical_prescriptions rx
     JOIN optical_customers c ON c.id = rx.customer_id
     WHERE rx.organization_id = ?
     ORDER BY rx.created_at DESC`,
    [orgId],
  );

  const orders = queryAll<Record<string, unknown>>(
    `SELECT o.*, c.full_name AS customer_name, c.phone AS customer_phone, c.patient_mrn,
            fp.name AS frame_name, fp.sku AS frame_sku,
            lp.name AS lens_name, lp.sku AS lens_sku,
            w.name AS warehouse_name, b.name AS branch_name,
            (SELECT COUNT(*) FROM optical_order_pairs op WHERE op.order_id = o.id) AS pair_count,
            wj.job_number, wj.stage AS workshop_stage, wj.qc_status, wj.delivered_at AS job_delivered_at
     FROM optical_orders o
     JOIN optical_customers c ON c.id = o.customer_id
     LEFT JOIN products fp ON fp.id = o.frame_product_id
     LEFT JOIN products lp ON lp.id = o.lens_product_id
     JOIN warehouses w ON w.id = o.warehouse_id
     JOIN branches b ON b.id = o.branch_id
     LEFT JOIN workshop_jobs wj ON wj.id = (
       SELECT id FROM workshop_jobs w2 WHERE w2.optical_order_id = o.id ORDER BY w2.created_at ASC LIMIT 1
     )
     WHERE o.organization_id = ?
     ORDER BY o.created_at DESC`,
    [orgId],
  ).filter((o) => req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(o.warehouse_id)));

  const orderIds = new Set(orders.map((o) => String(o.id)));
  const pairs = queryAll<Record<string, unknown>>(
    `SELECT op.*, fp.name AS frame_name, fp.sku AS frame_sku,
            rlp.name AS right_lens_name, llp.name AS left_lens_name
     FROM optical_order_pairs op
     LEFT JOIN products fp ON fp.id = op.frame_product_id
     LEFT JOIN products rlp ON rlp.id = op.right_lens_product_id
     LEFT JOIN products llp ON llp.id = op.left_lens_product_id
     WHERE op.organization_id = ?
     ORDER BY op.pair_index ASC`,
    [orgId],
  ).filter((p) => orderIds.has(String(p.order_id)));

  const payments = queryAll<Record<string, unknown>>(
    `SELECT p.*, o.order_number
     FROM optical_payments p
     JOIN optical_orders o ON o.id = p.order_id
     WHERE p.organization_id = ?
     ORDER BY p.paid_at DESC LIMIT 200`,
    [orgId],
  );

  res.json({
    customers,
    prescriptions,
    orders,
    pairs,
    payments,
    canViewCosts: canViewOpticalCosts(req.auth!),
  });
});

router.get('/dashboard', requirePermission('optical:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  ensureSeeded(orgId);

  const branchId = String(req.query.branchId || '').trim();
  const warehouseId = String(req.query.warehouseId || '').trim();
  const dateFrom = String(req.query.dateFrom || '').trim();
  const dateTo = String(req.query.dateTo || '').trim();
  const showCosts = canViewOpticalCosts(req.auth!);

  const todayPrefix = nowIso().slice(0, 10);
  const monthPrefix = nowIso().slice(0, 7);

  const allOrders = queryAll<{
    id: string;
    branch_id: string;
    warehouse_id: string;
    order_type: string;
    total_amount: number;
    paid_amount: number;
    status: string;
    created_at: string;
  }>(
    `SELECT id, branch_id, warehouse_id, order_type, total_amount, paid_amount, status, created_at
     FROM optical_orders WHERE organization_id = ?`,
    [orgId],
  ).filter((o) => {
    if (!req.auth!.isSuperAdmin && !req.auth!.allowedWarehouseIds.includes(o.warehouse_id)) return false;
    if (branchId && o.branch_id !== branchId) return false;
    if (warehouseId && o.warehouse_id !== warehouseId) return false;
    if (dateFrom && o.created_at.slice(0, 10) < dateFrom) return false;
    if (dateTo && o.created_at.slice(0, 10) > dateTo) return false;
    return true;
  });

  const nonReturned = allOrders.filter((o) => o.status !== 'RETURNED');
  const todaySales = Number(
    nonReturned
      .filter((o) => o.created_at.slice(0, 10) === todayPrefix)
      .reduce((s, o) => s + o.total_amount, 0)
      .toFixed(2),
  );
  const monthlyRevenue = Number(
    nonReturned
      .filter((o) => o.created_at.slice(0, 7) === monthPrefix)
      .reduce((s, o) => s + o.total_amount, 0)
      .toFixed(2),
  );
  const periodRevenue = Number(nonReturned.reduce((s, o) => s + o.total_amount, 0).toFixed(2));
  const transactionCount = nonReturned.length;
  const rxOrdersCount = nonReturned.filter((o) => o.order_type === 'CUSTOM_RX').length;
  const outstandingBalances = Number(
    nonReturned.reduce((s, o) => s + Math.max(0, o.total_amount - o.paid_amount), 0).toFixed(2),
  );

  const jobs = queryAll<{
    id: string;
    branch_id: string;
    warehouse_id: string;
    stage: string;
    technician_name: string | null;
    rework_count: number;
    scrap_qty: number;
  }>(
    `SELECT id, branch_id, warehouse_id, stage, technician_name, rework_count, scrap_qty
     FROM workshop_jobs WHERE organization_id = ?`,
    [orgId],
  ).filter((j) => {
    if (!req.auth!.isSuperAdmin && !req.auth!.allowedWarehouseIds.includes(j.warehouse_id)) return false;
    if (branchId && j.branch_id !== branchId) return false;
    if (warehouseId && j.warehouse_id !== warehouseId) return false;
    return true;
  });

  const pendingWorkshopJobs = jobs.filter((j) => ['JOB_CARD_CREATED', 'RX_VERIFIED', 'AWAITING_MATERIALS', 'MATERIALS_RESERVED'].includes(j.stage)).length;
  const inProductionJobs = jobs.filter((j) => ['LENS_PREPARATION', 'CUTTING_AND_EDGING', 'LENS_FITTING', 'ASSEMBLY', 'REWORK_REQUIRED'].includes(j.stage)).length;
  const awaitingQcJobs = jobs.filter((j) => j.stage === 'QUALITY_INSPECTION').length;
  const readyForCollectionOrders = jobs.filter((j) => j.stage === 'FINISHED_PRODUCT').length;

  const balances = queryAll<{
    warehouse_id: string;
    branch_id: string;
    product_id: string;
    name: string;
    sku: string;
    domain: string;
    qty_on_hand: number;
    reorder_level: number;
    avg_unit_cost: number;
    selling_price: number;
  }>(
    `SELECT sb.warehouse_id, sb.branch_id, p.id AS product_id, p.name, p.sku, COALESCE(p.item_domain, c.domain) AS domain,
            sb.qty_on_hand, p.reorder_level, sb.avg_unit_cost, p.selling_price
     FROM stock_balances sb
     JOIN products p ON p.id = sb.product_id
     JOIN product_categories c ON c.id = p.category_id
     WHERE sb.organization_id = ?
       AND COALESCE(p.item_domain, c.domain) IN ('OPTICAL_FRAME', 'OPTICAL_LENS', 'OPTICAL_SUNGLASSES', 'OPTICAL_CONTACT', 'OPTICAL_READERS', 'OPTICAL_ACCESSORIES', 'WORKSHOP_RAW')`,
    [orgId],
  ).filter((b) => {
    if (!req.auth!.isSuperAdmin && !req.auth!.allowedWarehouseIds.includes(b.warehouse_id)) return false;
    if (branchId && b.branch_id !== branchId) return false;
    if (warehouseId && b.warehouse_id !== warehouseId) return false;
    return true;
  });

  const frameInventoryValue = Number(
    balances
      .filter((b) => b.domain === 'OPTICAL_FRAME' || b.domain === 'OPTICAL_SUNGLASSES')
      .reduce((s, b) => s + b.qty_on_hand * (showCosts ? b.avg_unit_cost : b.selling_price), 0)
      .toFixed(2),
  );
  const lensInventoryValue = Number(
    balances
      .filter((b) => b.domain === 'OPTICAL_LENS')
      .reduce((s, b) => s + b.qty_on_hand * (showCosts ? b.avg_unit_cost : b.selling_price), 0)
      .toFixed(2),
  );
  const lowStockProducts = balances
    .filter((b) => b.qty_on_hand <= b.reorder_level)
    .slice(0, 8)
    .map((b) => ({
      product_id: b.product_id,
      sku: b.sku,
      name: b.name,
      domain: b.domain,
      qty_on_hand: b.qty_on_hand,
      reorder_level: b.reorder_level,
    }));

  const bestSellingFrames = queryAll<{ name: string; sku: string; units_sold: number; revenue: number }>(
    `SELECT p.name, p.sku, COUNT(*) AS units_sold, COALESCE(SUM(op.frame_price), 0) AS revenue
     FROM optical_order_pairs op
     JOIN optical_orders o ON o.id = op.order_id
     JOIN products p ON p.id = op.frame_product_id
     WHERE o.organization_id = ? AND o.status != 'RETURNED'
     GROUP BY p.id
     ORDER BY units_sold DESC, revenue DESC
     LIMIT 5`,
    [orgId],
  );

  const bestSellingLenses = queryAll<{ name: string; sku: string; units_sold: number; revenue: number }>(
    `SELECT p.name, p.sku, COUNT(*) AS units_sold, COALESCE(SUM(op.right_lens_price + op.left_lens_price), 0) AS revenue
     FROM optical_order_pairs op
     JOIN optical_orders o ON o.id = op.order_id
     JOIN products p ON p.id = COALESCE(op.right_lens_product_id, op.left_lens_product_id)
     WHERE o.organization_id = ? AND o.status != 'RETURNED'
     GROUP BY p.id
     ORDER BY units_sold DESC, revenue DESC
     LIMIT 5`,
    [orgId],
  );

  const techMap = new Map<string, { technician: string; totalJobs: number; finished: number; reworkCount: number }>();
  for (const j of jobs) {
    const key = j.technician_name || 'Unassigned';
    const cur = techMap.get(key) || { technician: key, totalJobs: 0, finished: 0, reworkCount: 0 };
    cur.totalJobs += 1;
    if (j.stage === 'FINISHED_PRODUCT' || j.stage === 'DELIVERED') cur.finished += 1;
    cur.reworkCount += j.rework_count;
    techMap.set(key, cur);
  }

  const salesByBranch = queryAll<{ branch_id: string; branch_name: string; branch_code: string; orders: number; revenue: number; collected: number }>(
    `SELECT b.id AS branch_id, b.name AS branch_name, b.code AS branch_code,
            COUNT(o.id) AS orders,
            COALESCE(SUM(CASE WHEN o.status != 'RETURNED' THEN o.total_amount ELSE 0 END), 0) AS revenue,
            COALESCE(SUM(CASE WHEN o.status != 'RETURNED' THEN o.paid_amount ELSE 0 END), 0) AS collected
     FROM branches b
     LEFT JOIN optical_orders o ON o.branch_id = b.id
     WHERE b.organization_id = ?
     GROUP BY b.id
     ORDER BY revenue DESC`,
    [orgId],
  );

  res.json({
    kpis: {
      todaySales,
      monthlyRevenue,
      periodRevenue,
      transactionCount,
      rxOrdersCount,
      pendingWorkshopJobs,
      inProductionJobs,
      awaitingQcJobs,
      readyForCollectionOrders,
      outstandingBalances,
      frameInventoryValue,
      lensInventoryValue,
    },
    lowStockProducts,
    bestSellingFrames,
    bestSellingLenses,
    workshopProductivity: Array.from(techMap.values()),
    salesByBranch,
    canViewCosts: showCosts,
  });
});

router.get('/catalog', requirePermission('optical:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  ensureSeeded(orgId);

  const warehouseId = String(req.query.warehouseId || '').trim();
  const branchId = String(req.query.branchId || '').trim();
  const domain = String(req.query.domain || '').trim();
  const search = String(req.query.search || '').trim();
  const priceTier = (String(req.query.priceTier || 'RETAIL').toUpperCase() as 'RETAIL' | 'WHOLESALE' | 'INSURANCE');
  const showCosts = canViewOpticalCosts(req.auth!);

  let sql = `
    SELECT p.id, p.category_id, p.product_code, p.sku, p.barcode, p.name, p.generic_name, p.manufacturer, p.brand,
           p.purchase_uom, p.issue_uom, p.reorder_level, p.max_stock, p.serial_tracked, p.standard_cost,
           p.wholesale_price, p.selling_price, p.image_url, p.optical_attributes_json, p.status,
           c.name AS category_name, COALESCE(p.item_domain, c.domain) AS category_domain,
           fs.frame_type, fs.frame_shape, fs.material AS frame_material, fs.color AS frame_color,
           fs.gender_category, fs.tier AS frame_tier, fs.frame_size, fs.lens_width_mm, fs.bridge_width_mm,
           fs.temple_length_mm, fs.warranty_months AS frame_warranty_months, fs.serial_tracked AS frame_serial_tracked,
           ls.lens_type, ls.material AS lens_material, ls.lens_index, ls.coating AS lens_coating,
           ls.treatments_json, ls.diameter_mm, ls.sph_min, ls.sph_max, ls.cyl_min, ls.cyl_max, ls.is_custom_lab
    FROM products p
    JOIN product_categories c ON c.id = p.category_id
    LEFT JOIN optical_frame_specs fs ON fs.product_id = p.id
    LEFT JOIN optical_lens_specs ls ON ls.product_id = p.id
    WHERE p.organization_id = ?
      AND COALESCE(p.item_domain, c.domain) IN ('OPTICAL_FRAME', 'OPTICAL_LENS', 'OPTICAL_SUNGLASSES', 'OPTICAL_CONTACT', 'OPTICAL_READERS', 'OPTICAL_ACCESSORIES', 'WORKSHOP_RAW')
  `;
  const params: (string | number)[] = [orgId];

  if (domain && domain !== 'ALL') {
    sql += ` AND COALESCE(p.item_domain, c.domain) = ?`;
    params.push(domain);
  }
  if (search) {
    sql += ` AND (p.name LIKE ? OR p.sku LIKE ? OR p.product_code LIKE ? OR COALESCE(p.barcode, '') LIKE ? OR COALESCE(p.brand, '') LIKE ?)`;
    const q = `%${search}%`;
    params.push(q, q, q, q, q);
  }
  sql += ` ORDER BY COALESCE(p.item_domain, c.domain), p.name`;

  const rawProducts = queryAll<Record<string, unknown>>(sql, params);
  const stockRows = queryAll<{ product_id: string; warehouse_id: string; branch_id: string; warehouse_name: string; branch_name: string; qty_on_hand: number; qty_reserved: number }>(
    `SELECT sb.product_id, sb.warehouse_id, sb.branch_id, w.name AS warehouse_name, b.name AS branch_name, sb.qty_on_hand, sb.qty_reserved
     FROM stock_balances sb
     JOIN warehouses w ON w.id = sb.warehouse_id
     JOIN branches b ON b.id = sb.branch_id
     WHERE sb.organization_id = ?`,
    [orgId],
  ).filter((s) => req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(s.warehouse_id));

  const priceRules = queryAll<Record<string, unknown>>(
    `SELECT opr.*, p.sku, p.name AS product_name, b.name AS branch_name
     FROM optical_price_rules opr
     JOIN products p ON p.id = opr.product_id
     LEFT JOIN branches b ON b.id = opr.branch_id
     WHERE opr.organization_id = ?
     ORDER BY opr.created_at DESC`,
    [orgId],
  );

  const priceHistory = queryAll<Record<string, unknown>>(
    `SELECT oph.*, p.sku, p.name AS product_name
     FROM optical_price_history oph
     JOIN products p ON p.id = oph.product_id
     WHERE oph.organization_id = ?
     ORDER BY oph.changed_at DESC LIMIT 40`,
    [orgId],
  );

  const effectiveBranch =
    branchId ||
    queryOne<{ id: string }>(`SELECT id FROM branches WHERE organization_id = ? ORDER BY is_head_office DESC LIMIT 1`, [orgId])?.id ||
    '';

  const products = rawProducts.map((p) => {
    const pid = String(p.id);
    const allWh = stockRows.filter((s) => s.product_id === pid);
    const whBal = warehouseId ? allWh.find((s) => s.warehouse_id === warehouseId) : undefined;
    const availableInSelected = warehouseId
      ? Math.max(0, (whBal?.qty_on_hand ?? 0) - (whBal?.qty_reserved ?? 0))
      : allWh.reduce((s, x) => s + Math.max(0, x.qty_on_hand - x.qty_reserved), 0);

    const activePrice = resolveEffectiveProductPrice(orgId, effectiveBranch, pid, priceTier);
    const promoRule = priceRules.find(
      (r) => String(r.product_id) === pid && String(r.price_tier) === 'RETAIL' && r.promo_price != null,
    );
    const marginAmount = Number((activePrice - Number(p.standard_cost || 0)).toFixed(2));
    const marginPct = activePrice > 0 ? Number(((marginAmount / activePrice) * 100).toFixed(1)) : 0;

    const item: Record<string, unknown> = {
      ...p,
      active_price: activePrice,
      promo_price: promoRule ? Number(promoRule.promo_price) : null,
      available_qty: availableInSelected,
      total_org_qty: allWh.reduce((s, x) => s + Math.max(0, x.qty_on_hand - x.qty_reserved), 0),
      branch_stocks: allWh,
    };

    if (!showCosts) {
      delete item.standard_cost;
    } else {
      item.gross_profit = marginAmount;
      item.margin_pct = marginPct;
    }
    return item;
  });

  res.json({ products, priceRules, priceHistory, canViewCosts: showCosts });
});

const frameCatalogSchema = z.object({
  productCode: z.string().trim().max(40).optional().nullable(),
  sku: z.string().trim().max(50).optional().nullable(),
  barcode: z.string().optional(),
  name: z.string().min(2).max(180),
  brand: z.string().min(1),
  model: z.string().min(1),
  frameType: z.enum(['FULL_RIM', 'HALF_RIM', 'RIMLESS']).default('FULL_RIM'),
  frameShape: z.string().default('Rectangular'),
  material: z.string().default('Acetate'),
  color: z.string().default('Black'),
  genderCategory: z.enum(['MEN', 'WOMEN', 'UNISEX', 'KIDS']).default('UNISEX'),
  tier: z.enum(['BUDGET', 'STANDARD', 'DESIGNER', 'LUXURY']).default('STANDARD'),
  lensWidthMm: z.number().min(30).max(70).default(52),
  bridgeWidthMm: z.number().min(10).max(30).default(18),
  templeLengthMm: z.number().min(110).max(165).default(142),
  warrantyMonths: z.number().int().min(0).max(60).default(12),
  serialTracked: z.boolean().default(false),
  standardCost: z.number().min(0).default(0),
  wholesalePrice: z.number().min(0).default(0),
  sellingPrice: z.number().positive(),
  reorderLevel: z.number().min(0).default(5),
  warehouseId: z.string().optional(),
  openingStock: z.number().min(0).default(0),
});

router.post('/frames', requirePermission('products:write', 'optical:price_write'), (req, res, next) => {
  try {
    const body = frameCatalogSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const cat = queryOne<{ id: string }>(
      `SELECT id FROM product_categories WHERE organization_id = ? AND domain = 'OPTICAL_FRAME' LIMIT 1`,
      [orgId],
    );
    if (!cat) throw new AppError(400, 'Optical Frame category missing', 'CATEGORY_MISSING');

    const result = withTransaction(() => {
      const { productCode } = resolveAndValidateProductCode(orgId, cat.id, body.productCode);
      const finalSku = (body.sku && body.sku.trim().length >= 2 ? body.sku.trim() : `OPT-FRM-${productCode}`).toUpperCase();
      ensureUniqueSku(orgId, finalSku);

      const prodId = newId('prd');
      const now = nowIso();
      const sizeStr = `${body.lensWidthMm}-${body.bridgeWidthMm}-${body.templeLengthMm}`;
      execute(
        `INSERT INTO products (id, organization_id, category_id, product_code, sku, barcode, name, manufacturer, brand, purchase_uom, issue_uom, conversion_factor, reorder_level, max_stock, batch_tracked, expiry_tracked, serial_tracked, storage_condition, standard_cost, wholesale_price, selling_price, image_url, optical_attributes_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNIT', 'UNIT', 1, ?, 100, 0, 0, ?, 'Ambient Display', ?, ?, ?, '/src/assets/images/frame_acetate_tortoise_1797493164209.jpg', ?, 'ACTIVE', ?)`,
        [
          prodId,
          orgId,
          cat.id,
          productCode,
          finalSku,
          body.barcode || null,
          body.name,
          body.brand,
          body.brand,
          body.reorderLevel,
          body.serialTracked ? 1 : 0,
          body.standardCost,
          body.wholesalePrice || Number((body.sellingPrice * 0.72).toFixed(2)),
          body.sellingPrice,
          JSON.stringify({ model: body.model, material: body.material, color: body.color, size: sizeStr, shape: body.frameShape }),
          now,
        ],
      );

      execute(
        `INSERT INTO optical_frame_specs (id, organization_id, product_id, brand, model, frame_type, frame_shape, material, color, gender_category, tier, frame_size, lens_width_mm, bridge_width_mm, temple_length_mm, warranty_months, serial_tracked, image_url, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '/src/assets/images/frame_acetate_tortoise_1797493164209.jpg', ?)`,
        [
          newId('fsp'),
          orgId,
          prodId,
          body.brand,
          body.model,
          body.frameType,
          body.frameShape,
          body.material,
          body.color,
          body.genderCategory,
          body.tier,
          sizeStr,
          body.lensWidthMm,
          body.bridgeWidthMm,
          body.templeLengthMm,
          body.warrantyMonths,
          body.serialTracked ? 1 : 0,
          now,
        ],
      );

      if (body.warehouseId && body.openingStock > 0) {
        const { branchId } = assertWarehouseAccess(req.auth!, body.warehouseId);
        receiveStockAtomic({
          organizationId: orgId,
          branchId,
          warehouseId: body.warehouseId,
          txType: 'OPENING_BALANCE',
          postedBy: req.auth!.userId,
          notes: `New optical frame ${finalSku}`,
          items: [{ productId: prodId, batchNumber: 'NON-BATCH', qty: body.openingStock, unitCost: body.standardCost }],
        });
      }

      return { id: prodId, productCode, sku: finalSku };
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

const lensCatalogSchema = z.object({
  productCode: z.string().trim().max(40).optional().nullable(),
  sku: z.string().trim().max(50).optional().nullable(),
  barcode: z.string().optional(),
  name: z.string().min(2).max(180),
  manufacturer: z.string().default('Zeiss'),
  brand: z.string().default('SmartLife'),
  lensType: z.enum(['SINGLE_VISION', 'BIFOCAL', 'PROGRESSIVE', 'READING', 'PHOTOCHROMIC', 'BLUE_LIGHT', 'HIGH_INDEX', 'ASPHERIC', 'OCCUPATIONAL', 'POLARIZED', 'PLANO']).default('SINGLE_VISION'),
  material: z.enum(['CR39', 'POLYCARBONATE', 'TRIVEX', 'HIGH_INDEX', 'GLASS']).default('HIGH_INDEX'),
  lensIndex: z.enum(['1.50', '1.56', '1.59', '1.60', '1.67', '1.74']).default('1.67'),
  coating: z.string().default('AR + Hydrophobic + UV400'),
  treatments: z.array(z.string()).default(['Anti-Reflective', 'UV400']),
  diameterMm: z.number().min(50).max(85).default(70),
  sphMin: z.number().default(-10),
  sphMax: z.number().default(6),
  cylMin: z.number().default(-4),
  cylMax: z.number().default(0),
  isCustomLab: z.boolean().default(false),
  standardCost: z.number().min(0).default(0),
  wholesalePrice: z.number().min(0).default(0),
  sellingPrice: z.number().positive(),
  warehouseId: z.string().optional(),
  openingStock: z.number().min(0).default(0),
});

router.post('/lenses', requirePermission('products:write', 'optical:price_write'), (req, res, next) => {
  try {
    const body = lensCatalogSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const cat = queryOne<{ id: string }>(
      `SELECT id FROM product_categories WHERE organization_id = ? AND domain = 'OPTICAL_LENS' LIMIT 1`,
      [orgId],
    );
    if (!cat) throw new AppError(400, 'Optical Lens category missing', 'CATEGORY_MISSING');

    const result = withTransaction(() => {
      const { productCode } = resolveAndValidateProductCode(orgId, cat.id, body.productCode);
      const finalSku = (body.sku && body.sku.trim().length >= 2 ? body.sku.trim() : `OPT-LNS-${productCode}`).toUpperCase();
      ensureUniqueSku(orgId, finalSku);

      const prodId = newId('prd');
      const now = nowIso();
      execute(
        `INSERT INTO products (id, organization_id, category_id, product_code, sku, barcode, name, manufacturer, brand, purchase_uom, issue_uom, conversion_factor, reorder_level, max_stock, batch_tracked, expiry_tracked, serial_tracked, storage_condition, standard_cost, wholesale_price, selling_price, image_url, optical_attributes_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PAIR', 'PAIR', 1, 8, 120, 0, 0, 0, 'Clean Optical Storage', ?, ?, ?, '/src/assets/images/lens_progressive_ar_1797493162726.jpg', ?, 'ACTIVE', ?)`,
        [
          prodId,
          orgId,
          cat.id,
          productCode,
          finalSku,
          body.barcode || null,
          body.name,
          body.manufacturer,
          body.brand,
          body.standardCost,
          body.wholesalePrice || Number((body.sellingPrice * 0.72).toFixed(2)),
          body.sellingPrice,
          JSON.stringify({ lensType: body.lensType, material: body.material, index: body.lensIndex, coating: body.coating, isCustomLab: body.isCustomLab }),
          now,
        ],
      );

      execute(
        `INSERT INTO optical_lens_specs (id, organization_id, product_id, manufacturer, brand, lens_type, material, lens_index, coating, treatments_json, diameter_mm, sph_min, sph_max, cyl_min, cyl_max, is_custom_lab, image_url, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '/src/assets/images/lens_progressive_ar_1797493162726.jpg', ?)`,
        [
          newId('lsp'),
          orgId,
          prodId,
          body.manufacturer,
          body.brand,
          body.lensType,
          body.material,
          body.lensIndex,
          body.coating,
          JSON.stringify(body.treatments),
          body.diameterMm,
          body.sphMin,
          body.sphMax,
          body.cylMin,
          body.cylMax,
          body.isCustomLab ? 1 : 0,
          now,
        ],
      );

      if (body.warehouseId && body.openingStock > 0) {
        const { branchId } = assertWarehouseAccess(req.auth!, body.warehouseId);
        receiveStockAtomic({
          organizationId: orgId,
          branchId,
          warehouseId: body.warehouseId,
          txType: 'OPENING_BALANCE',
          postedBy: req.auth!.userId,
          notes: `New optical lens ${finalSku}`,
          items: [{ productId: prodId, batchNumber: 'NON-BATCH', qty: body.openingStock, unitCost: body.standardCost }],
        });
      }

      return { id: prodId, productCode, sku: finalSku };
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

const priceRuleSchema = z.object({
  productId: z.string().min(3),
  branchId: z.string().optional().nullable(),
  priceTier: z.enum(['RETAIL', 'WHOLESALE', 'INSURANCE']).default('RETAIL'),
  unitPrice: z.number().positive(),
  promoPrice: z.number().positive().optional().nullable(),
});

router.post('/price-rules', requirePermission('optical:price_write', 'products:write'), (req, res, next) => {
  try {
    const body = priceRuleSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    if (body.branchId) assertBranchAccess(req.auth!, body.branchId);

    const prod = queryOne<{ id: string; selling_price: number; wholesale_price: number }>(
      `SELECT id, selling_price, wholesale_price FROM products WHERE id = ? AND organization_id = ?`,
      [body.productId, orgId],
    );
    if (!prod) throw new AppError(404, 'Product not found', 'NOT_FOUND');

    const oldPrice = resolveEffectiveProductPrice(
      orgId,
      body.branchId || req.auth!.allowedBranchIds[0] || '',
      body.productId,
      body.priceTier,
    );
    const now = nowIso();

    withTransaction(() => {
      execute(
        `DELETE FROM optical_price_rules WHERE organization_id = ? AND product_id = ? AND price_tier = ? AND COALESCE(branch_id, '') = COALESCE(?, '')`,
        [orgId, body.productId, body.priceTier, body.branchId ?? null],
      );
      execute(
        `INSERT INTO optical_price_rules (id, organization_id, product_id, branch_id, price_tier, unit_price, promo_price, updated_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [newId('opr'), orgId, body.productId, body.branchId ?? null, body.priceTier, body.unitPrice, body.promoPrice ?? null, req.auth!.fullName, now],
      );
      if (!body.branchId && body.priceTier === 'RETAIL') {
        execute(`UPDATE products SET selling_price = ? WHERE id = ?`, [body.unitPrice, body.productId]);
      } else if (!body.branchId && body.priceTier === 'WHOLESALE') {
        execute(`UPDATE products SET wholesale_price = ? WHERE id = ?`, [body.unitPrice, body.productId]);
      }
      execute(
        `INSERT INTO optical_price_history (id, organization_id, product_id, branch_id, price_tier, old_price, new_price, changed_by, changed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [newId('oph'), orgId, body.productId, body.branchId ?? null, body.priceTier, oldPrice, body.unitPrice, req.auth!.fullName, now],
      );
    });

    res.status(201).json({ ok: true, oldPrice, newPrice: body.unitPrice });
  } catch (err) {
    next(err);
  }
});

router.get('/customers/:id/profile', requirePermission('optical:read'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const customer = queryOne<Record<string, unknown>>(
      `SELECT c.*, b.name AS branch_name, pt.date_of_birth, pt.allergies
       FROM optical_customers c
       JOIN branches b ON b.id = c.branch_id
       LEFT JOIN patients pt ON pt.id = c.patient_id
       WHERE c.id = ? AND c.organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!customer) throw new AppError(404, 'Optical customer not found', 'NOT_FOUND');

    const prescriptions = queryAll<Record<string, unknown>>(
      `SELECT * FROM optical_prescriptions WHERE customer_id = ? AND organization_id = ? ORDER BY created_at DESC`,
      [String(req.params.id), orgId],
    );

    const revisions = queryAll<Record<string, unknown>>(
      `SELECT r.*, rx.rx_number
       FROM optical_prescription_revisions r
       JOIN optical_prescriptions rx ON rx.id = r.prescription_id
       WHERE rx.customer_id = ? AND r.organization_id = ?
       ORDER BY r.revised_at DESC`,
      [String(req.params.id), orgId],
    );

    const orders = queryAll<Record<string, unknown>>(
      `SELECT o.*, w.name AS warehouse_name, b.name AS branch_name,
              fp.name AS frame_name, lp.name AS lens_name,
              wj.job_number, wj.stage AS workshop_stage, wj.qc_status
       FROM optical_orders o
       JOIN warehouses w ON w.id = o.warehouse_id
       JOIN branches b ON b.id = o.branch_id
       LEFT JOIN products fp ON fp.id = o.frame_product_id
       LEFT JOIN products lp ON lp.id = o.lens_product_id
       LEFT JOIN workshop_jobs wj ON wj.optical_order_id = o.id
       WHERE o.customer_id = ? AND o.organization_id = ?
       ORDER BY o.created_at DESC`,
      [String(req.params.id), orgId],
    );

    const payments = queryAll<Record<string, unknown>>(
      `SELECT p.*, o.order_number
       FROM optical_payments p
       JOIN optical_orders o ON o.id = p.order_id
       WHERE o.customer_id = ? AND p.organization_id = ?
       ORDER BY p.paid_at DESC`,
      [String(req.params.id), orgId],
    );

    const warranties = queryAll<Record<string, unknown>>(
      `SELECT w.*, o.order_number, p.name AS product_name
       FROM optical_warranties w
       JOIN optical_orders o ON o.id = w.order_id
       LEFT JOIN products p ON p.id = w.product_id
       WHERE w.customer_id = ? AND w.organization_id = ?
       ORDER BY w.created_at DESC`,
      [String(req.params.id), orgId],
    );

    const returns = queryAll<Record<string, unknown>>(
      `SELECT r.*, o.order_number
       FROM optical_returns r
       JOIN optical_orders o ON o.id = r.order_id
       WHERE o.customer_id = ? AND r.organization_id = ?
       ORDER BY r.created_at DESC`,
      [String(req.params.id), orgId],
    );

    const outstandingBalance = orders.reduce(
      (s, o) => s + (String(o.status) === 'RETURNED' ? 0 : Math.max(0, Number(o.total_amount) - Number(o.paid_amount))),
      0,
    );

    res.json({
      customer,
      prescriptions,
      revisions,
      orders,
      payments,
      warranties,
      returns,
      outstandingBalance: Number(outstandingBalance.toFixed(2)),
    });
  } catch (err) {
    next(err);
  }
});

const customerSchema = z.object({
  branchId: z.string().min(3),
  patientMrn: z.string().optional(),
  cardBarcode: z.string().optional(),
  fullName: z.string().min(2).max(160),
  phone: z.string().min(4).max(40),
  email: z.string().email().optional().or(z.literal('')),
  creditAuthorized: z.boolean().default(false),
  creditLimit: z.number().min(0).default(0),
  insuranceProvider: z.string().optional(),
  insurancePolicyNo: z.string().optional(),
  notes: z.string().optional(),
});

router.post('/customers', requirePermission('optical:write', 'optical:pos'), (req, res, next) => {
  try {
    const body = customerSchema.parse(req.body);
    assertBranchAccess(req.auth!, body.branchId);
    const orgId = req.auth!.organizationId;
    const id = newId('cust');

    const linkedPatient = body.patientMrn
      ? queryOne<{ id: string }>(`SELECT id FROM patients WHERE organization_id = ? AND mrn = ?`, [orgId, body.patientMrn])
      : null;

    execute(
      `INSERT INTO optical_customers
       (id, organization_id, branch_id, patient_id, patient_mrn, card_barcode, full_name, phone, email, credit_authorized, credit_limit, credit_balance, insurance_provider, insurance_policy_no, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
      [
        id,
        orgId,
        body.branchId,
        linkedPatient?.id ?? null,
        body.patientMrn ?? null,
        body.cardBarcode ?? null,
        body.fullName,
        body.phone,
        body.email || null,
        body.creditAuthorized ? 1 : 0,
        body.creditLimit,
        body.insuranceProvider ?? null,
        body.insurancePolicyNo ?? null,
        body.notes ?? null,
        nowIso(),
      ],
    );
    res.status(201).json({ id, ...body });
  } catch (err) {
    next(err);
  }
});

const eyeRxSchema = z.object({
  sph: z.string().min(1),
  cyl: z.string().default('0.00'),
  axis: z.string().default('000'),
  add: z.string().default('0.00'),
  prism: z.string().default('0.0'),
  base: z.string().default('NONE'),
  va: z.string().optional(),
});

const rxSchema = z.object({
  customerId: z.string().min(3),
  prescribedBy: z.string().min(2),
  rxDate: z.string().min(4),
  binocularPd: z.number().min(40).max(85).optional(),
  monocularPdOd: z.number().min(20).max(45).optional(),
  monocularPdOs: z.number().min(20).max(45).optional(),
  segmentHeight: z.number().min(10).max(40).optional(),
  fittingHeight: z.number().min(10).max(40).optional(),
  fittingHeightOd: z.number().min(10).max(40).optional(),
  fittingHeightOs: z.number().min(10).max(40).optional(),
  frameA: z.number().optional(),
  frameB: z.number().optional(),
  frameDbl: z.number().optional(),
  templeLength: z.number().optional(),
  vertexDistance: z.number().optional(),
  pantoscopicTilt: z.number().optional(),
  wrapAngle: z.number().optional(),
  notes: z.string().optional(),
  verifyNow: z.boolean().default(true),
  od: eyeRxSchema,
  os: eyeRxSchema,
});

router.post('/prescriptions', requirePermission('optical:write', 'optical:rx_write'), (req, res, next) => {
  try {
    const body = rxSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const cust = queryOne<{ id: string; branch_id: string; patient_id: string | null }>(
      `SELECT id, branch_id, patient_id FROM optical_customers WHERE id = ? AND organization_id = ?`,
      [body.customerId, orgId],
    );
    if (!cust) throw new AppError(404, 'Optical customer not found', 'NOT_FOUND');

    const id = newId('rx');
    const rxNumber = nextDocNumber(orgId, cust.branch_id, 'ORX');
    const now = nowIso();
    const canVerify =
      req.auth!.isSuperAdmin ||
      hasPermissionMatch(req.auth!.permissions, 'optical:rx_verify') ||
      hasPermissionMatch(req.auth!.permissions, 'optical:write');
    const verified = body.verifyNow && canVerify;

    execute(
      `INSERT INTO optical_prescriptions
       (id, organization_id, branch_id, customer_id, patient_id, rx_number, prescribed_by, rx_date, binocular_pd, monocular_pd_od, monocular_pd_os, segment_height, fitting_height, fitting_height_od, fitting_height_os, frame_a, frame_b, frame_dbl, temple_length, vertex_distance, pantoscopic_tilt, wrap_angle, eyes_json, verification_status, verified_by, verified_at, revision_count, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [
        id,
        orgId,
        cust.branch_id,
        body.customerId,
        cust.patient_id,
        rxNumber,
        body.prescribedBy,
        body.rxDate,
        body.binocularPd ?? null,
        body.monocularPdOd ?? null,
        body.monocularPdOs ?? null,
        body.segmentHeight ?? null,
        body.fittingHeight ?? body.fittingHeightOd ?? null,
        body.fittingHeightOd ?? body.fittingHeight ?? null,
        body.fittingHeightOs ?? body.fittingHeight ?? null,
        body.frameA ?? null,
        body.frameB ?? null,
        body.frameDbl ?? null,
        body.templeLength ?? null,
        body.vertexDistance ?? null,
        body.pantoscopicTilt ?? null,
        body.wrapAngle ?? null,
        JSON.stringify({ od: body.od, os: body.os }),
        verified ? 'VERIFIED' : 'PENDING_VERIFICATION',
        verified ? req.auth!.fullName : null,
        verified ? now : null,
        body.notes ?? null,
        now,
      ],
    );
    res.status(201).json({ id, rxNumber, verificationStatus: verified ? 'VERIFIED' : 'PENDING_VERIFICATION' });
  } catch (err) {
    next(err);
  }
});

router.post('/prescriptions/:id/verify', requirePermission('optical:rx_verify', 'optical:write'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const rx = queryOne<{ id: string; rx_number: string | null }>(
      `SELECT id, rx_number FROM optical_prescriptions WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!rx) throw new AppError(404, 'Prescription not found', 'NOT_FOUND');

    const now = nowIso();
    execute(
      `UPDATE optical_prescriptions SET verification_status = 'VERIFIED', verified_by = ?, verified_at = ? WHERE id = ?`,
      [req.auth!.fullName, now, rx.id],
    );
    recordAudit({
      organizationId: orgId,
      userId: req.auth!.userId,
      action: 'OPTICAL_RX_VERIFIED',
      entityType: 'OPTICAL_PRESCRIPTION',
      entityId: rx.id,
      details: { rxNumber: rx.rx_number, verifiedBy: req.auth!.fullName },
    });
    res.json({ id: rx.id, verificationStatus: 'VERIFIED', verifiedBy: req.auth!.fullName });
  } catch (err) {
    next(err);
  }
});

const reviseRxSchema = z.object({
  reason: z.string().min(4),
  prescribedBy: z.string().min(2).optional(),
  binocularPd: z.number().min(40).max(85).optional(),
  monocularPdOd: z.number().min(20).max(45).optional(),
  monocularPdOs: z.number().min(20).max(45).optional(),
  fittingHeightOd: z.number().min(10).max(40).optional(),
  fittingHeightOs: z.number().min(10).max(40).optional(),
  od: eyeRxSchema,
  os: eyeRxSchema,
  notes: z.string().optional(),
});

router.post('/prescriptions/:id/revise', requirePermission('optical:rx_write', 'optical:write'), (req, res, next) => {
  try {
    const body = reviseRxSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const rx = queryOne<Record<string, unknown>>(
      `SELECT * FROM optical_prescriptions WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!rx) throw new AppError(404, 'Prescription not found', 'NOT_FOUND');

    const now = nowIso();
    const nextRevision = Number(rx.revision_count || 0) + 1;
    const newEyesJson = JSON.stringify({ od: body.od, os: body.os });
    const newSnapshot = {
      ...rx,
      prescribed_by: body.prescribedBy ?? rx.prescribed_by,
      binocular_pd: body.binocularPd ?? rx.binocular_pd,
      monocular_pd_od: body.monocularPdOd ?? rx.monocular_pd_od,
      monocular_pd_os: body.monocularPdOs ?? rx.monocular_pd_os,
      fitting_height_od: body.fittingHeightOd ?? rx.fitting_height_od,
      fitting_height_os: body.fittingHeightOs ?? rx.fitting_height_os,
      eyes_json: newEyesJson,
      notes: body.notes ?? rx.notes,
      revision_count: nextRevision,
    };

    withTransaction(() => {
      execute(
        `INSERT INTO optical_prescription_revisions
         (id, organization_id, prescription_id, revision_no, previous_snapshot_json, new_snapshot_json, reason, revised_by, revised_by_name, revised_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId('rxrev'),
          orgId,
          String(rx.id),
          nextRevision,
          JSON.stringify(rx),
          JSON.stringify(newSnapshot),
          body.reason,
          req.auth!.userId,
          req.auth!.fullName,
          now,
        ],
      );

      execute(
        `UPDATE optical_prescriptions
         SET prescribed_by = COALESCE(?, prescribed_by),
             binocular_pd = COALESCE(?, binocular_pd),
             monocular_pd_od = COALESCE(?, monocular_pd_od),
             monocular_pd_os = COALESCE(?, monocular_pd_os),
             fitting_height_od = COALESCE(?, fitting_height_od),
             fitting_height_os = COALESCE(?, fitting_height_os),
             eyes_json = ?,
             notes = COALESCE(?, notes),
             revision_count = ?
         WHERE id = ?`,
        [
          body.prescribedBy ?? null,
          body.binocularPd ?? null,
          body.monocularPdOd ?? null,
          body.monocularPdOs ?? null,
          body.fittingHeightOd ?? null,
          body.fittingHeightOs ?? null,
          newEyesJson,
          body.notes ?? null,
          nextRevision,
          String(rx.id),
        ],
      );

      recordAudit({
        organizationId: orgId,
        userId: req.auth!.userId,
        action: 'OPTICAL_RX_REVISED',
        entityType: 'OPTICAL_PRESCRIPTION',
        entityId: String(rx.id),
        details: { revisionNo: nextRevision, reason: body.reason },
      });
    });

    res.json({ id: rx.id, revisionNo: nextRevision });
  } catch (err) {
    next(err);
  }
});

router.get('/registers', requirePermission('optical:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  ensureSeeded(orgId);
  const registers = queryAll<Record<string, unknown>>(
    `SELECT r.*, b.name AS branch_name, w.name AS warehouse_name
     FROM optical_cash_registers r
     JOIN branches b ON b.id = r.branch_id
     JOIN warehouses w ON w.id = r.warehouse_id
     WHERE r.organization_id = ?
     ORDER BY CASE WHEN r.status = 'OPEN' THEN 0 ELSE 1 END, r.opened_at DESC`,
    [orgId],
  ).filter((r) => req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(r.warehouse_id)));

  res.json({ registers });
});

const openRegisterSchema = z.object({
  warehouseId: z.string().min(3),
  registerCode: z.string().min(2).max(32),
  registerName: z.string().min(2).max(80),
  openingFloat: z.number().min(0).default(0),
});

router.post('/registers', requirePermission('optical:pos', 'optical:write'), (req, res, next) => {
  try {
    const body = openRegisterSchema.parse(req.body);
    const { branchId } = assertWarehouseAccess(req.auth!, body.warehouseId);
    const orgId = req.auth!.organizationId;

    const existingOpen = queryOne<{ id: string }>(
      `SELECT id FROM optical_cash_registers WHERE organization_id = ? AND register_code = ? AND status = 'OPEN'`,
      [orgId, body.registerCode.toUpperCase()],
    );
    if (existingOpen) {
      throw new AppError(409, `Register ${body.registerCode} already has an OPEN shift`, 'REGISTER_ALREADY_OPEN');
    }

    const id = newId('reg');
    execute(
      `INSERT INTO optical_cash_registers
       (id, organization_id, branch_id, warehouse_id, register_code, register_name, status, opened_by, opened_by_name, opened_at, opening_float)
       VALUES (?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?)`,
      [id, orgId, branchId, body.warehouseId, body.registerCode.toUpperCase(), body.registerName, req.auth!.userId, req.auth!.fullName, nowIso(), body.openingFloat],
    );
    res.status(201).json({ id, registerCode: body.registerCode.toUpperCase(), status: 'OPEN' });
  } catch (err) {
    next(err);
  }
});

const closeRegisterSchema = z.object({
  countedCash: z.number().min(0),
  notes: z.string().optional(),
});

router.post('/registers/:id/close', requirePermission('optical:pos', 'optical:write'), (req, res, next) => {
  try {
    const body = closeRegisterSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const reg = queryOne<{
      id: string;
      warehouse_id: string;
      status: string;
      opening_float: number;
      cash_total: number;
      refund_total: number;
    }>(`SELECT * FROM optical_cash_registers WHERE id = ? AND organization_id = ?`, [String(req.params.id), orgId]);
    if (!reg) throw new AppError(404, 'Cash register not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, reg.warehouse_id);
    if (reg.status === 'CLOSED') throw new AppError(409, 'Register shift already closed', 'ALREADY_CLOSED');

    const expectedCash = Number((reg.opening_float + reg.cash_total - reg.refund_total).toFixed(2));
    const variance = Number((body.countedCash - expectedCash).toFixed(2));

    execute(
      `UPDATE optical_cash_registers
       SET status = 'CLOSED', closed_by = ?, closed_at = ?, counted_cash = ?, variance_amount = ?, notes = COALESCE(?, notes)
       WHERE id = ?`,
      [req.auth!.fullName, nowIso(), body.countedCash, variance, body.notes ?? null, reg.id],
    );

    res.json({ id: reg.id, status: 'CLOSED', expectedCash, countedCash: body.countedCash, variance });
  } catch (err) {
    next(err);
  }
});

router.get('/holds', requirePermission('optical:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  const holds = queryAll<Record<string, unknown>>(
    `SELECT * FROM optical_pos_holds WHERE organization_id = ? AND status = 'HELD' ORDER BY created_at DESC`,
    [orgId],
  ).filter((h) => req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(h.warehouse_id)));
  res.json({ holds });
});

const holdSchema = z.object({
  warehouseId: z.string().min(3),
  customerId: z.string().optional().nullable(),
  customerName: z.string().min(1),
  cart: z.array(z.object({ productId: z.string(), name: z.string(), sku: z.string(), unitPrice: z.number(), qty: z.number(), notes: z.string().optional() })).min(1),
  discountAmount: z.number().min(0).default(0),
  notes: z.string().optional(),
});

router.post('/holds', requirePermission('optical:pos', 'optical:write'), (req, res, next) => {
  try {
    const body = holdSchema.parse(req.body);
    const { branchId } = assertWarehouseAccess(req.auth!, body.warehouseId);
    const id = newId('hold');
    execute(
      `INSERT INTO optical_pos_holds (id, organization_id, branch_id, warehouse_id, customer_id, customer_name, cart_json, discount_amount, notes, held_by, held_by_name, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'HELD', ?)`,
      [id, req.auth!.organizationId, branchId, body.warehouseId, body.customerId ?? null, body.customerName, JSON.stringify(body.cart), body.discountAmount, body.notes ?? null, req.auth!.userId, req.auth!.fullName, nowIso()],
    );
    res.status(201).json({ id, status: 'HELD' });
  } catch (err) {
    next(err);
  }
});

router.delete('/holds/:id', requirePermission('optical:pos', 'optical:write'), (req, res, next) => {
  try {
    execute(
      `UPDATE optical_pos_holds SET status = 'DISCARDED' WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), req.auth!.organizationId],
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

const posCheckoutSchema = z.object({
  warehouseId: z.string().min(3),
  registerId: z.string().optional(),
  customerId: z.string().optional().nullable(),
  walkInName: z.string().optional(),
  walkInPhone: z.string().optional(),
  priceTier: z.enum(['RETAIL', 'WHOLESALE', 'INSURANCE']).default('RETAIL'),
  discountAmount: z.number().min(0).default(0),
  discountApprovedBy: z.string().optional(),
  taxRate: z.number().min(0).max(50).default(0),
  holdId: z.string().optional(),
  notes: z.string().optional(),
  items: z.array(z.object({ productId: z.string().min(3), qty: z.number().int().positive(), notes: z.string().optional() })).min(1),
  payments: z.array(splitPaymentSchema).min(1),
});

router.post('/pos/checkout', requirePermission('optical:pos', 'optical:write'), (req, res, next) => {
  try {
    const body = posCheckoutSchema.parse(req.body);
    const { branchId } = assertWarehouseAccess(req.auth!, body.warehouseId);
    const result = checkoutOpticalPosAtomic({
      auth: req.auth!,
      branchId,
      warehouseId: body.warehouseId,
      registerId: body.registerId,
      customerId: body.customerId ?? undefined,
      walkInName: body.walkInName,
      walkInPhone: body.walkInPhone,
      priceTier: body.priceTier,
      discountAmount: body.discountAmount,
      discountApprovedBy: body.discountApprovedBy,
      taxRate: body.taxRate,
      holdId: body.holdId,
      notes: body.notes,
      items: body.items,
      payments: body.payments as SplitPaymentInput[],
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

const pairInputSchema = z.object({
  prescriptionId: z.string().optional(),
  frameProductId: z.string().optional(),
  frameSerial: z.string().optional(),
  rightLensProductId: z.string().optional(),
  leftLensProductId: z.string().optional(),
  coatingCharge: z.number().min(0).default(0),
  workshopCharge: z.number().min(0).default(0),
  pairDiscount: z.number().min(0).default(0),
  notes: z.string().optional(),
});

const orderSchema = z.object({
  warehouseId: z.string().min(3),
  customerId: z.string().min(3),
  registerId: z.string().optional(),
  priceTier: z.enum(['RETAIL', 'WHOLESALE', 'INSURANCE']).default('RETAIL'),
  // Single-pair legacy fields
  prescriptionId: z.string().optional(),
  frameProductId: z.string().optional(),
  lensProductId: z.string().optional(),
  qty: z.number().int().positive().default(1),
  discountAmount: z.number().min(0).default(0),
  depositPaid: z.number().min(0).default(0),
  paymentMethod: paymentMethodEnum.default('CARD'),
  // Rich multi-pair fields
  pairs: z.array(pairInputSchema).optional(),
  payments: z.array(splitPaymentSchema).optional(),
  additionalCharges: z.number().min(0).default(0),
  discountApprovedBy: z.string().optional(),
  expectedDeliveryDate: z.string().optional(),
  sendToWorkshop: z.boolean().default(true),
  workshopWarehouseId: z.string().optional(),
  priority: z.enum(['NORMAL', 'HIGH', 'URGENT']).default('NORMAL'),
  notes: z.string().optional(),
});

router.post('/orders', requirePermission('optical:write', 'optical:pos'), (req, res, next) => {
  try {
    const body = orderSchema.parse(req.body);
    const { branchId } = assertWarehouseAccess(req.auth!, body.warehouseId);

    const pairs =
      body.pairs && body.pairs.length > 0
        ? body.pairs
        : Array.from({ length: body.qty }, () => ({
            prescriptionId: body.prescriptionId,
            frameProductId: body.frameProductId,
            rightLensProductId: body.lensProductId,
            leftLensProductId: body.lensProductId,
            coatingCharge: 0,
            workshopCharge: 0,
            pairDiscount: 0,
          }));

    const payments: SplitPaymentInput[] =
      body.payments && body.payments.length > 0
        ? (body.payments as SplitPaymentInput[])
        : body.depositPaid > 0
          ? [{ method: body.paymentMethod, amount: body.depositPaid }]
          : [];

    const result = createMultiPairOrderAtomic({
      auth: req.auth!,
      branchId,
      warehouseId: body.warehouseId,
      workshopWarehouseId: body.workshopWarehouseId,
      registerId: body.registerId,
      customerId: body.customerId,
      priceTier: body.priceTier,
      orderDiscount: body.discountAmount,
      additionalCharges: body.additionalCharges,
      discountApprovedBy: body.discountApprovedBy,
      expectedDeliveryDate: body.expectedDeliveryDate,
      sendToWorkshop: body.sendToWorkshop,
      priority: body.priority,
      notes: body.notes,
      pairs,
      payments,
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

const paySchema = z.object({
  amount: z.number().positive().optional(),
  paymentMethod: paymentMethodEnum.optional(),
  payments: z.array(splitPaymentSchema).optional(),
  registerId: z.string().optional(),
});

router.post('/orders/:id/payment', requirePermission('optical:write', 'optical:pos', 'finance:write'), (req, res, next) => {
  try {
    const body = paySchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const ord = queryOne<{
      id: string;
      branch_id: string;
      warehouse_id: string;
      customer_id: string;
      order_number: string;
      total_amount: number;
      paid_amount: number;
    }>(
      `SELECT id, branch_id, warehouse_id, customer_id, order_number, total_amount, paid_amount
       FROM optical_orders WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!ord) throw new AppError(404, 'Optical order not found', 'NOT_FOUND');
    assertWarehouseAccess(req.auth!, ord.warehouse_id);

    const payments: SplitPaymentInput[] =
      body.payments && body.payments.length > 0
        ? (body.payments as SplitPaymentInput[])
        : body.amount && body.amount > 0
          ? [{ method: body.paymentMethod || 'CARD', amount: body.amount }]
          : [];

    if (payments.length === 0) throw new AppError(400, 'Specify at least one payment amount', 'INVALID_PAYMENT');
    const paySum = Number(payments.reduce((s, p) => s + p.amount, 0).toFixed(2));
    const remaining = Number((ord.total_amount - ord.paid_amount).toFixed(2));
    if (paySum > remaining + 0.01) {
      throw new AppError(400, `Payment ($${paySum}) exceeds remaining balance ($${remaining})`, 'OVERPAYMENT');
    }

    withTransaction(() => {
      const newPaid = Number((ord.paid_amount + paySum).toFixed(2));
      const payStatus = newPaid >= ord.total_amount - 0.01 ? 'PAID' : 'PARTIAL';

      // IMPORTANT: Settling balance NEVER alters physical fulfillment / delivery status!
      execute(`UPDATE optical_orders SET paid_amount = ?, payment_status = ? WHERE id = ?`, [newPaid, payStatus, ord.id]);

      applySplitPaymentsToLedger({
        organizationId: orgId,
        branchId: ord.branch_id,
        orderId: ord.id,
        orderNumber: ord.order_number,
        customerId: ord.customer_id,
        isWalkIn: false,
        registerId: body.registerId,
        totalAmount: ord.total_amount,
        payments,
        paymentType: payStatus === 'PAID' ? 'FINAL_SETTLEMENT' : 'PAYMENT',
        receivedBy: req.auth!.userId,
        receivedByName: req.auth!.fullName,
        arSettlementOnly: true,
      });
    });

    res.json({ ok: true, paidAmount: Number((ord.paid_amount + paySum).toFixed(2)) });
  } catch (err) {
    next(err);
  }
});

router.get('/warranties', requirePermission('optical:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  const warranties = queryAll(
    `SELECT w.*, c.full_name AS customer_name, c.phone AS customer_phone, o.order_number, p.name AS product_name, b.name AS branch_name
     FROM optical_warranties w
     JOIN optical_customers c ON c.id = w.customer_id
     JOIN optical_orders o ON o.id = w.order_id
     LEFT JOIN products p ON p.id = w.product_id
     JOIN branches b ON b.id = w.branch_id
     WHERE w.organization_id = ?
     ORDER BY w.created_at DESC`,
    [orgId],
  );
  const claims = queryAll(
    `SELECT cl.*, w.order_id, o.order_number, c.full_name AS customer_name
     FROM optical_warranty_claims cl
     JOIN optical_warranties w ON w.id = cl.warranty_id
     JOIN optical_orders o ON o.id = w.order_id
     JOIN optical_customers c ON c.id = w.customer_id
     WHERE cl.organization_id = ?
     ORDER BY cl.resolved_at DESC`,
    [orgId],
  );
  res.json({ warranties, claims });
});

const claimSchema = z.object({
  claimReason: z.string().min(4),
  inspectionResult: z.string().min(3),
  decision: z.enum(['APPROVED_REPAIR', 'APPROVED_REPLACEMENT', 'REJECTED']),
});

router.post('/warranties/:id/claims', requirePermission('optical:write', 'optical:pos'), (req, res, next) => {
  try {
    const body = claimSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const warr = queryOne<{ id: string; branch_id: string; end_date: string }>(
      `SELECT id, branch_id, end_date FROM optical_warranties WHERE id = ? AND organization_id = ?`,
      [String(req.params.id), orgId],
    );
    if (!warr) throw new AppError(404, 'Warranty record not found', 'NOT_FOUND');

    const now = nowIso();
    const claimNumber = nextDocNumber(orgId, warr.branch_id, 'CLM');
    const claimId = newId('clm');

    execute(
      `INSERT INTO optical_warranty_claims
       (id, organization_id, warranty_id, claim_number, claim_date, claim_reason, inspection_result, decision, handled_by, handled_by_name, resolved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [claimId, orgId, warr.id, claimNumber, now.slice(0, 10), body.claimReason, body.inspectionResult, body.decision, req.auth!.userId, req.auth!.fullName, now],
    );
    res.status(201).json({ id: claimId, claimNumber, decision: body.decision });
  } catch (err) {
    next(err);
  }
});

router.get('/returns', requirePermission('optical:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  const returns = queryAll<Record<string, unknown>>(
    `SELECT r.*, o.order_number, c.full_name AS customer_name, p.name AS product_name, b.name AS branch_name
     FROM optical_returns r
     JOIN optical_orders o ON o.id = r.order_id
     JOIN optical_customers c ON c.id = o.customer_id
     LEFT JOIN products p ON p.id = r.product_id
     JOIN branches b ON b.id = r.branch_id
     WHERE r.organization_id = ?
     ORDER BY r.created_at DESC`,
    [orgId],
  ).filter((r) => req.auth!.isSuperAdmin || req.auth!.allowedWarehouseIds.includes(String(r.warehouse_id)));

  res.json({ returns });
});

const returnSchema = z.object({
  orderId: z.string().min(3),
  productId: z.string().optional(),
  qty: z.number().positive().default(1),
  reason: z.string().min(4),
  inspectionNotes: z.string().optional(),
  disposition: z.enum(['RESTOCK', 'QUARANTINE', 'REPAIR', 'WRITE_OFF']),
  refundAmount: z.number().min(0).default(0),
  refundMethod: z.enum(['CASH', 'CARD', 'TELEBIRR', 'CREDIT_REVERSAL']).default('CASH'),
  registerId: z.string().optional(),
});

router.post('/returns', requirePermission('optical:write', 'optical:refund_approve'), (req, res, next) => {
  try {
    const body = returnSchema.parse(req.body);
    const result = processOpticalReturnAtomic({
      auth: req.auth!,
      ...body,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/reports', requirePermission('optical:read', 'reports:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  ensureSeeded(orgId);
  const showCosts = canViewOpticalCosts(req.auth!);
  const branchId = String(req.query.branchId || '').trim();
  const dateFrom = String(req.query.dateFrom || '').trim();
  const dateTo = String(req.query.dateTo || '').trim();

  const orders = queryAll<Record<string, unknown>>(
    `SELECT o.*, c.full_name AS customer_name, b.name AS branch_name, w.name AS warehouse_name
     FROM optical_orders o
     JOIN optical_customers c ON c.id = o.customer_id
     JOIN branches b ON b.id = o.branch_id
     JOIN warehouses w ON w.id = o.warehouse_id
     WHERE o.organization_id = ?
     ORDER BY o.created_at DESC`,
    [orgId],
  ).filter((o) => {
    if (!req.auth!.isSuperAdmin && !req.auth!.allowedWarehouseIds.includes(String(o.warehouse_id))) return false;
    if (branchId && String(o.branch_id) !== branchId) return false;
    if (dateFrom && String(o.created_at).slice(0, 10) < dateFrom) return false;
    if (dateTo && String(o.created_at).slice(0, 10) > dateTo) return false;
    return true;
  });

  const payConditions: string[] = ['p.organization_id = ?'];
  const payParams: string[] = [orgId];
  if (branchId) {
    payConditions.push('p.branch_id = ?');
    payParams.push(branchId);
  }
  if (dateFrom) {
    payConditions.push('substr(p.paid_at, 1, 10) >= ?');
    payParams.push(dateFrom);
  }
  if (dateTo) {
    payConditions.push('substr(p.paid_at, 1, 10) <= ?');
    payParams.push(dateTo);
  }

  const paymentMethodSummary = queryAll<{ payment_method: string; tx_count: number; total_amount: number }>(
    `SELECT p.payment_method, COUNT(*) AS tx_count, ROUND(SUM(p.amount), 2) AS total_amount
     FROM optical_payments p
     WHERE ${payConditions.join(' AND ')}
     GROUP BY p.payment_method
     ORDER BY total_amount DESC`,
    payParams,
  );

  const inventorySummary = queryAll<Record<string, unknown>>(
    `SELECT p.sku, p.name, COALESCE(p.item_domain, c.domain) AS domain, b.name AS branch_name, w.name AS warehouse_name,
            sb.qty_on_hand, sb.qty_reserved, p.reorder_level, p.selling_price, sb.avg_unit_cost
     FROM stock_balances sb
     JOIN products p ON p.id = sb.product_id
     JOIN product_categories c ON c.id = p.category_id
     JOIN branches b ON b.id = sb.branch_id
     JOIN warehouses w ON w.id = sb.warehouse_id
     WHERE sb.organization_id = ?
       AND COALESCE(p.item_domain, c.domain) IN ('OPTICAL_FRAME', 'OPTICAL_LENS', 'OPTICAL_SUNGLASSES', 'OPTICAL_CONTACT', 'OPTICAL_READERS', 'OPTICAL_ACCESSORIES', 'WORKSHOP_RAW')
       ${branchId ? 'AND sb.branch_id = ?' : ''}
     ORDER BY COALESCE(p.item_domain, c.domain), p.name`,
    branchId ? [orgId, branchId] : [orgId],
  ).map((row) => {
    const out = { ...row };
    out.retail_value = Number((Number(row.qty_on_hand) * Number(row.selling_price)).toFixed(2));
    if (showCosts) {
      out.cost_value = Number((Number(row.qty_on_hand) * Number(row.avg_unit_cost)).toFixed(2));
    } else {
      delete out.avg_unit_cost;
    }
    return out;
  });

  const wkConditions: string[] = ['organization_id = ?'];
  const wkParams: string[] = [orgId];
  if (branchId) {
    wkConditions.push('branch_id = ?');
    wkParams.push(branchId);
  }
  if (dateFrom) {
    wkConditions.push('substr(created_at, 1, 10) >= ?');
    wkParams.push(dateFrom);
  }
  if (dateTo) {
    wkConditions.push('substr(created_at, 1, 10) <= ?');
    wkParams.push(dateTo);
  }

  const workshopPerformance = queryAll(
    `SELECT COALESCE(technician_name, 'Unassigned') AS technician_name,
            COUNT(*) AS total_jobs,
            SUM(CASE WHEN stage IN ('FINISHED_PRODUCT', 'DELIVERED') THEN 1 ELSE 0 END) AS completed_jobs,
            SUM(rework_count) AS total_reworks,
            SUM(scrap_qty) AS total_scrap,
            ROUND(SUM(production_cost), 2) AS total_material_cost
     FROM workshop_jobs
     WHERE ${wkConditions.join(' AND ')}
     GROUP BY COALESCE(technician_name, 'Unassigned')`,
    wkParams,
  );

  res.json({
    orders,
    paymentMethodSummary,
    inventorySummary,
    workshopPerformance,
    canViewCosts: showCosts,
  });
});

router.get('/shifts/reconciliation', requirePermission('optical:read', 'reports:read'), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    ensureSeeded(orgId);
    const branchId = String(req.query.branchId || '').trim();
    const warehouseId = String(req.query.warehouseId || '').trim();
    if (branchId) assertBranchAccess(req.auth!, branchId);
    if (warehouseId) assertWarehouseAccess(req.auth!, warehouseId);

    const statusParam = String(req.query.status || 'ALL').toUpperCase();
    const status = statusParam === 'OPEN' || statusParam === 'CLOSED' ? statusParam : 'ALL';

    const report = getOpticalShiftReconciliationReport(req.auth!, {
      date: String(req.query.date || '').trim() || undefined,
      dateFrom: String(req.query.dateFrom || '').trim() || undefined,
      dateTo: String(req.query.dateTo || '').trim() || undefined,
      branchId: branchId || undefined,
      warehouseId: warehouseId || undefined,
      registerId: String(req.query.registerId || '').trim() || undefined,
      status,
    });

    if (String(req.query.format || '').toLowerCase() === 'csv') {
      const csv = formatOpticalReconciliationCsv(report);
      const label = report.filters.dateFrom || new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="optical-shift-reconciliation-${label}.csv"`);
      return res.send(csv);
    }

    return res.json(report);
  } catch (err) {
    return next(err);
  }
});

export default router;
