import { Router } from 'express';
import { z } from 'zod';
import { execute, newId, nowIso, queryAll, queryOne } from '../../database/db.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';

const router = Router();
router.use(requireAuth);

router.get('/catalog', (req, res) => {
  const orgId = req.auth!.organizationId;
  const search = String(req.query.search || '').trim();
  const categoryId = String(req.query.categoryId || '').trim();

  let sql = `
    SELECT p.*, c.name AS category_name, c.domain AS category_domain
    FROM products p
    JOIN product_categories c ON c.id = p.category_id
    WHERE p.organization_id = ?
  `;
  const params: (string | number)[] = [orgId];

  if (categoryId) {
    sql += ` AND p.category_id = ?`;
    params.push(categoryId);
  }
  if (search) {
    sql += ` AND (p.name LIKE ? OR p.sku LIKE ? OR p.product_code LIKE ? OR COALESCE(p.barcode, '') LIKE ? OR COALESCE(p.generic_name, '') LIKE ?)`;
    const q = `%${search}%`;
    params.push(q, q, q, q, q);
  }
  sql += ` ORDER BY c.name, p.name`;

  const products = queryAll(sql, params);
  const categories = queryAll(`SELECT * FROM product_categories WHERE organization_id = ? ORDER BY name`, [orgId]);
  const uoms = queryAll(`SELECT * FROM units_of_measure WHERE organization_id = ? ORDER BY code`, [orgId]);
  const suppliers = queryAll(`SELECT * FROM suppliers WHERE organization_id = ? ORDER BY name`, [orgId]);

  res.json({ products, categories, uoms, suppliers });
});

const createProductSchema = z.object({
  categoryId: z.string().min(3),
  productCode: z.string().min(2).max(48),
  sku: z.string().min(2).max(64),
  barcode: z.string().optional(),
  name: z.string().min(2).max(200),
  genericName: z.string().optional(),
  manufacturer: z.string().optional(),
  brand: z.string().optional(),
  purchaseUom: z.string().min(1).max(24),
  issueUom: z.string().min(1).max(24),
  conversionFactor: z.number().positive().default(1),
  reorderLevel: z.number().min(0).default(10),
  maxStock: z.number().positive().default(500),
  batchTracked: z.boolean().default(true),
  expiryTracked: z.boolean().default(true),
  serialTracked: z.boolean().default(false),
  storageCondition: z.string().optional(),
  standardCost: z.number().min(0).default(0),
  sellingPrice: z.number().min(0).default(0),
  opticalAttributes: z.record(z.string(), z.unknown()).optional(),
});

router.post('/', requirePermission('products:write'), (req, res, next) => {
  try {
    const body = createProductSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const cat = queryOne(`SELECT id FROM product_categories WHERE id = ? AND organization_id = ?`, [body.categoryId, orgId]);
    if (!cat) throw new AppError(400, 'Invalid product category', 'INVALID_CATEGORY');

    const id = newId('prd');
    execute(
      `INSERT INTO products (id, organization_id, category_id, product_code, sku, barcode, name, generic_name, manufacturer, brand, purchase_uom, issue_uom, conversion_factor, reorder_level, max_stock, batch_tracked, expiry_tracked, serial_tracked, storage_condition, standard_cost, selling_price, optical_attributes_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
      [
        id,
        orgId,
        body.categoryId,
        body.productCode.toUpperCase(),
        body.sku.toUpperCase(),
        body.barcode ?? null,
        body.name,
        body.genericName ?? null,
        body.manufacturer ?? null,
        body.brand ?? null,
        body.purchaseUom.toUpperCase(),
        body.issueUom.toUpperCase(),
        body.conversionFactor,
        body.reorderLevel,
        body.maxStock,
        body.batchTracked ? 1 : 0,
        body.expiryTracked ? 1 : 0,
        body.serialTracked ? 1 : 0,
        body.storageCondition ?? null,
        body.standardCost,
        body.sellingPrice,
        body.opticalAttributes ? JSON.stringify(body.opticalAttributes) : null,
        nowIso(),
      ],
    );

    recordAudit({
      organizationId: orgId,
      userId: req.auth!.userId,
      action: 'PRODUCT_CREATED',
      entityType: 'PRODUCT',
      entityId: id,
      details: { sku: body.sku, name: body.name },
    });

    res.status(201).json({ id, ...body });
  } catch (err) {
    next(err);
  }
});

const createSupplierSchema = z.object({
  code: z.string().min(2).max(32),
  name: z.string().min(2).max(160),
  contactPerson: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().optional(),
  paymentTerms: z.string().default('NET_30'),
});

router.post('/suppliers', requirePermission('procurement:write', 'products:write'), (req, res, next) => {
  try {
    const body = createSupplierSchema.parse(req.body);
    const id = newId('sup');
    execute(
      `INSERT INTO suppliers (id, organization_id, code, name, contact_person, email, phone, payment_terms, rating, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5.0, 'ACTIVE')`,
      [id, req.auth!.organizationId, body.code.toUpperCase(), body.name, body.contactPerson ?? null, body.email || null, body.phone ?? null, body.paymentTerms],
    );
    res.status(201).json({ id, ...body });
  } catch (err) {
    next(err);
  }
});

export default router;
