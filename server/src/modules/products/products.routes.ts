import { Router } from 'express';
import { z } from 'zod';
import { execute, newId, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { recordAudit } from '../../middleware/audit.ts';
import { requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { hasPermissionMatch } from '../rbac/permissions.ts';
import {
  backfillDefaultCategoryRanges,
  computeCategoryStats,
  ensureStandardDemoCategoriesAndCodes,
  ensureUniqueSku,
  findOverlappingCategory,
  formatProductCode,
  listEnrichedCategories,
  normalizePrefix,
  parseProductCodeNumber,
  peekNextProductCode,
  PRODUCT_CATEGORY_DOMAINS,
  reassignCategoryProductCodes,
  resolveAndValidateProductCode,
  type ProductCategoryRow,
  type ProductRecodeMapping,
} from './categoryCode.service.ts';

const router = Router();
router.use(requireAuth);

const CATEGORY_WRITE_PERMS = [
  'company_settings:update',
  'company_settings:manage',
  'org:write',
  'products:write',
  'system_config:manage',
] as const;

const categoryBaseSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, 'Category code must be at least 2 characters')
    .max(32, 'Category code must be 32 characters or fewer')
    .regex(/^[A-Za-z0-9_-]+$/, 'Category code can only contain letters, numbers, hyphens, and underscores'),
  name: z.string().trim().min(2, 'Category name must be at least 2 characters').max(120),
  domain: z.enum(PRODUCT_CATEGORY_DOMAINS).default('GENERAL'),
  description: z.string().trim().max(400).optional().nullable(),
  codePrefix: z
    .string()
    .trim()
    .max(16, 'Prefix must be 16 characters or fewer')
    .regex(/^[A-Za-z0-9_-]*$/, 'Prefix can only contain letters, numbers, hyphens, and underscores')
    .optional()
    .default(''),
  codeStart: z.coerce.number().int().min(1, 'Range start must be at least 1').max(999_999_999),
  codeEnd: z.coerce.number().int().min(1, 'Range end must be at least 1').max(999_999_999),
  nextCode: z.coerce.number().int().min(1).max(1_000_000_000).optional().nullable(),
  codePadding: z.coerce.number().int().min(0).max(12).default(0),
  autoGenerateCode: z.boolean().default(true),
  allowManualCode: z.boolean().default(true),
  isActive: z.boolean().default(true),
});

function validateCategoryPayload(body: z.infer<typeof categoryBaseSchema>) {
  if (body.codeEnd < body.codeStart) {
    throw new AppError(400, 'Range end must be greater than or equal to range start.', 'INVALID_CODE_RANGE');
  }
  if (!body.autoGenerateCode && !body.allowManualCode) {
    throw new AppError(
      400,
      'At least one code entry mode (auto-generate or manual entry) must be enabled.',
      'INVALID_CODE_MODE',
    );
  }
  const effectiveNext =
    body.nextCode !== null && body.nextCode !== undefined ? body.nextCode : body.codeStart;
  if (effectiveNext < body.codeStart || effectiveNext > body.codeEnd + 1) {
    throw new AppError(
      400,
      `Next sequence number must be between ${body.codeStart} and ${body.codeEnd + 1}.`,
      'INVALID_NEXT_CODE',
    );
  }
  return {
    code: body.code.toUpperCase(),
    name: body.name,
    domain: body.domain,
    description: body.description ? body.description.trim() : null,
    codePrefix: normalizePrefix(body.codePrefix),
    codeStart: body.codeStart,
    codeEnd: body.codeEnd,
    nextCode: effectiveNext,
    codePadding: body.codePadding,
    autoGenerateCode: body.autoGenerateCode ? 1 : 0,
    allowManualCode: body.allowManualCode ? 1 : 0,
    isActive: body.isActive ? 1 : 0,
  };
}

// ---------------------------------------------------------------------------
// Product Category Management & Code Range Configuration
// ---------------------------------------------------------------------------

const CATALOG_READ_PERMS = [
  'products:read',
  'inventory:read',
  'warehouses:read',
  'optical:read',
  'pharmacy:read',
  'procurement:read',
  'workshop:read',
  'departments:read',
  'stock_requests:read',
] as const;

router.get('/categories', requirePermission(...CATALOG_READ_PERMS), (req, res) => {
  const orgId = req.auth!.organizationId;
  const includeInactive = String(req.query.includeInactive || 'true') !== 'false';
  const categories = listEnrichedCategories(orgId, { includeInactive });
  res.json({
    categories,
    domains: PRODUCT_CATEGORY_DOMAINS,
  });
});

router.get('/categories/:id/next-code', requirePermission(...CATEGORY_WRITE_PERMS, 'products:read', 'inventory:read'), (req, res, next) => {
  try {
    const info = peekNextProductCode(req.auth!.organizationId, req.params.id);
    res.json(info);
  } catch (err) {
    next(err);
  }
});

router.post('/categories', requirePermission(...CATEGORY_WRITE_PERMS), (req, res, next) => {
  try {
    const parsed = categoryBaseSchema.parse(req.body);
    const data = validateCategoryPayload(parsed);
    const orgId = req.auth!.organizationId;

    backfillDefaultCategoryRanges(orgId);

    const dupCode = queryOne<{ id: string }>(
      `SELECT id FROM product_categories WHERE organization_id = ? AND UPPER(code) = ?`,
      [orgId, data.code],
    );
    if (dupCode) {
      throw new AppError(409, `A category with code "${data.code}" already exists.`, 'DUPLICATE_CATEGORY_CODE');
    }

    const dupName = queryOne<{ id: string }>(
      `SELECT id FROM product_categories WHERE organization_id = ? AND LOWER(name) = LOWER(?)`,
      [orgId, data.name],
    );
    if (dupName) {
      throw new AppError(409, `A category named "${data.name}" already exists.`, 'DUPLICATE_CATEGORY_NAME');
    }

    const overlap = findOverlappingCategory(orgId, data.codeStart, data.codeEnd);
    if (overlap) {
      throw new AppError(
        409,
        `Code range ${data.codeStart}–${data.codeEnd} overlaps with "${overlap.name}" (${overlap.code_start}–${overlap.code_end}). Each category must have a unique, non-overlapping range.`,
        'CODE_RANGE_OVERLAP',
      );
    }

    const id = newId('cat');
    const now = nowIso();

    execute(
      `INSERT INTO product_categories (
         id, organization_id, code, name, domain, description,
         code_prefix, code_start, code_end, next_code, code_padding,
         auto_generate_code, allow_manual_code, is_active, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        orgId,
        data.code,
        data.name,
        data.domain,
        data.description,
        data.codePrefix,
        data.codeStart,
        data.codeEnd,
        data.nextCode,
        data.codePadding,
        data.autoGenerateCode,
        data.allowManualCode,
        data.isActive,
        now,
        now,
      ],
    );

    const created = queryOne<ProductCategoryRow>(
      `SELECT * FROM product_categories WHERE id = ? AND organization_id = ?`,
      [id, orgId],
    )!;

    recordAudit({
      organizationId: orgId,
      userId: req.auth!.userId,
      action: 'PRODUCT_CATEGORY_CREATED',
      entityType: 'PRODUCT_CATEGORY',
      entityId: id,
      details: {
        code: data.code,
        name: data.name,
        domain: data.domain,
        range: `${formatProductCode(data.codeStart, data.codePrefix, data.codePadding)}–${formatProductCode(data.codeEnd, data.codePrefix, data.codePadding)}`,
        autoGenerateCode: Boolean(data.autoGenerateCode),
        allowManualCode: Boolean(data.allowManualCode),
      },
    });

    res.status(201).json({
      category: {
        ...created,
        usage: computeCategoryStats(orgId, created),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.put('/categories/:id', requirePermission(...CATEGORY_WRITE_PERMS), (req, res, next) => {
  try {
    const parsed = categoryBaseSchema.parse(req.body);
    const data = validateCategoryPayload(parsed);
    const orgId = req.auth!.organizationId;
    const categoryId = req.params.id;

    ensureStandardDemoCategoriesAndCodes(orgId);
    backfillDefaultCategoryRanges(orgId);

    const existing = queryOne<ProductCategoryRow>(
      `SELECT * FROM product_categories WHERE id = ? AND organization_id = ?`,
      [categoryId, orgId],
    );
    if (!existing) {
      throw new AppError(404, 'Product category not found.', 'NOT_FOUND');
    }

    const dupCode = queryOne<{ id: string }>(
      `SELECT id FROM product_categories WHERE organization_id = ? AND UPPER(code) = ? AND id != ?`,
      [orgId, data.code, categoryId],
    );
    if (dupCode) {
      throw new AppError(409, `Another category already uses code "${data.code}".`, 'DUPLICATE_CATEGORY_CODE');
    }

    const dupName = queryOne<{ id: string }>(
      `SELECT id FROM product_categories WHERE organization_id = ? AND LOWER(name) = LOWER(?) AND id != ?`,
      [orgId, data.name, categoryId],
    );
    if (dupName) {
      throw new AppError(409, `Another category is already named "${data.name}".`, 'DUPLICATE_CATEGORY_NAME');
    }

    const overlap = findOverlappingCategory(orgId, data.codeStart, data.codeEnd, categoryId);
    if (overlap) {
      throw new AppError(
        409,
        `Code range ${data.codeStart}–${data.codeEnd} overlaps with "${overlap.name}" (${overlap.code_start}–${overlap.code_end}). Each category must have a unique, non-overlapping range.`,
        'CODE_RANGE_OVERLAP',
      );
    }

    // Determine whether the code configuration changed or any existing product falls outside the new configuration
    const configChanged =
      existing.code_start !== data.codeStart ||
      existing.code_end !== data.codeEnd ||
      normalizePrefix(existing.code_prefix) !== data.codePrefix ||
      (existing.code_padding || 0) !== data.codePadding;

    const existingProducts = queryAll<{ product_code: string }>(
      `SELECT product_code FROM products WHERE organization_id = ? AND category_id = ?`,
      [orgId, categoryId],
    );
    const hasOutOfConfigProduct = existingProducts.some((p) => {
      const n = parseProductCodeNumber(p.product_code, data.codePrefix);
      if (n === null || n < data.codeStart || n > data.codeEnd) return true;
      const expected = formatProductCode(n, data.codePrefix, data.codePadding).toUpperCase();
      return p.product_code.trim().toUpperCase() !== expected;
    });

    const shouldRecode = (configChanged || hasOutOfConfigProduct) && existingProducts.length > 0;

    const txResult = withTransaction(() => {
      let recodedCount = 0;
      let sampleMappings: ProductRecodeMapping[] = [];
      let finalNextCode = data.nextCode;

      if (shouldRecode) {
        const recode = reassignCategoryProductCodes(orgId, categoryId, {
          codeStart: data.codeStart,
          codeEnd: data.codeEnd,
          codePrefix: data.codePrefix,
          codePadding: data.codePadding,
          previousPrefix: existing.code_prefix,
        });
        recodedCount = recode.recodedCount;
        sampleMappings = recode.mappings.slice(0, 8);
        finalNextCode = recode.nextCode;
      }

      const now = nowIso();
      execute(
        `UPDATE product_categories
         SET code = ?,
             name = ?,
             domain = ?,
             description = ?,
             code_prefix = ?,
             code_start = ?,
             code_end = ?,
             next_code = ?,
             code_padding = ?,
             auto_generate_code = ?,
             allow_manual_code = ?,
             is_active = ?,
             updated_at = ?
         WHERE id = ? AND organization_id = ?`,
        [
          data.code,
          data.name,
          data.domain,
          data.description,
          data.codePrefix,
          data.codeStart,
          data.codeEnd,
          finalNextCode,
          data.codePadding,
          data.autoGenerateCode,
          data.allowManualCode,
          data.isActive,
          now,
          categoryId,
          orgId,
        ],
      );

      const updated = queryOne<ProductCategoryRow>(
        `SELECT * FROM product_categories WHERE id = ? AND organization_id = ?`,
        [categoryId, orgId],
      )!;

      recordAudit({
        organizationId: orgId,
        userId: req.auth!.userId,
        action: recodedCount > 0 ? 'PRODUCT_CATEGORY_CODES_REASSIGNED' : 'PRODUCT_CATEGORY_UPDATED',
        entityType: 'PRODUCT_CATEGORY',
        entityId: categoryId,
        details: {
          previousRange: existing.code_start !== null ? `${existing.code_start}–${existing.code_end}` : null,
          newRange: `${data.codeStart}–${data.codeEnd}`,
          prefix: data.codePrefix,
          padding: data.codePadding,
          nextCode: finalNextCode,
          recodedCount,
          sampleMappings: sampleMappings.map((m) => `${m.oldCode} -> ${m.newCode}`),
          autoGenerateCode: Boolean(data.autoGenerateCode),
          allowManualCode: Boolean(data.allowManualCode),
          isActive: Boolean(data.isActive),
        },
      });

      return { updated, recodedCount, sampleMappings };
    });

    res.json({
      category: {
        ...txResult.updated,
        usage: computeCategoryStats(orgId, txResult.updated),
      },
      recodedCount: txResult.recodedCount,
      sampleMappings: txResult.sampleMappings,
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/categories/:id/status', requirePermission(...CATEGORY_WRITE_PERMS), (req, res, next) => {
  try {
    const body = z.object({ isActive: z.boolean() }).parse(req.body);
    const orgId = req.auth!.organizationId;
    const existing = queryOne<ProductCategoryRow>(
      `SELECT * FROM product_categories WHERE id = ? AND organization_id = ?`,
      [req.params.id, orgId],
    );
    if (!existing) {
      throw new AppError(404, 'Product category not found.', 'NOT_FOUND');
    }
    execute(
      `UPDATE product_categories SET is_active = ?, updated_at = ? WHERE id = ? AND organization_id = ?`,
      [body.isActive ? 1 : 0, nowIso(), req.params.id, orgId],
    );
    recordAudit({
      organizationId: orgId,
      userId: req.auth!.userId,
      action: 'PRODUCT_CATEGORY_STATUS_CHANGED',
      entityType: 'PRODUCT_CATEGORY',
      entityId: req.params.id,
      details: { code: existing.code, isActive: body.isActive },
    });
    const updated = queryOne<ProductCategoryRow>(
      `SELECT * FROM product_categories WHERE id = ? AND organization_id = ?`,
      [req.params.id, orgId],
    )!;
    res.json({ category: { ...updated, usage: computeCategoryStats(orgId, updated) } });
  } catch (err) {
    next(err);
  }
});

router.delete('/categories/:id', requirePermission(...CATEGORY_WRITE_PERMS), (req, res, next) => {
  try {
    const orgId = req.auth!.organizationId;
    const categoryId = req.params.id;
    const existing = queryOne<ProductCategoryRow>(
      `SELECT * FROM product_categories WHERE id = ? AND organization_id = ?`,
      [categoryId, orgId],
    );
    if (!existing) {
      throw new AppError(404, 'Product category not found.', 'NOT_FOUND');
    }
    const usage = queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM products WHERE organization_id = ? AND category_id = ?`,
      [orgId, categoryId],
    );
    if ((usage?.cnt || 0) > 0) {
      throw new AppError(
        409,
        `Cannot delete "${existing.name}" because ${usage?.cnt} product(s) are assigned to it. Deactivate it instead.`,
        'CATEGORY_IN_USE',
      );
    }

    execute(`DELETE FROM product_categories WHERE id = ? AND organization_id = ?`, [categoryId, orgId]);
    recordAudit({
      organizationId: orgId,
      userId: req.auth!.userId,
      action: 'PRODUCT_CATEGORY_DELETED',
      entityType: 'PRODUCT_CATEGORY',
      entityId: categoryId,
      details: { code: existing.code, name: existing.name },
    });
    res.json({ ok: true, id: categoryId });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Product Catalog & Creation (with Atomic Auto-Code Generation)
// ---------------------------------------------------------------------------

router.get('/catalog', requirePermission(...CATALOG_READ_PERMS), (req, res) => {
  const orgId = req.auth!.organizationId;
  const search = String(req.query.search || '').trim();
  const categoryId = String(req.query.categoryId || '').trim();

  let sql = `
    SELECT p.*, c.name AS category_name, COALESCE(p.item_domain, c.domain) AS category_domain,
           c.code_prefix AS category_code_prefix, c.code_start AS category_code_start,
           c.code_end AS category_code_end, c.code_padding AS category_code_padding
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
  const categories = listEnrichedCategories(orgId, { includeInactive: true });
  const uoms = queryAll(`SELECT * FROM units_of_measure WHERE organization_id = ? ORDER BY code`, [orgId]);
  const canReadSuppliers =
    req.auth!.isSuperAdmin ||
    hasPermissionMatch(req.auth!.permissions, 'procurement:read') ||
    hasPermissionMatch(req.auth!.permissions, 'suppliers:read');
  const suppliers = canReadSuppliers
    ? queryAll(`SELECT * FROM suppliers WHERE organization_id = ? ORDER BY name`, [orgId])
    : [];

  res.json({ products, categories, uoms, suppliers });
});

const createProductSchema = z.object({
  categoryId: z.string().min(3),
  productCode: z.string().trim().max(48).optional().nullable(),
  sku: z.string().trim().max(64).optional().nullable(),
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

    const result = withTransaction(() => {
      const { productCode, category, autoGenerated } = resolveAndValidateProductCode(
        orgId,
        body.categoryId,
        body.productCode,
      );

      const finalSku = (body.sku && body.sku.trim().length >= 2 ? body.sku.trim() : productCode).toUpperCase();
      ensureUniqueSku(orgId, finalSku);

      const id = newId('prd');
      execute(
        `INSERT INTO products (id, organization_id, category_id, product_code, sku, barcode, name, generic_name, manufacturer, brand, purchase_uom, issue_uom, conversion_factor, reorder_level, max_stock, batch_tracked, expiry_tracked, serial_tracked, storage_condition, standard_cost, selling_price, optical_attributes_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
        [
          id,
          orgId,
          body.categoryId,
          productCode,
          finalSku,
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
        details: {
          productCode,
          sku: finalSku,
          name: body.name,
          category: category.name,
          autoGenerated,
        },
      });

      return { id, productCode, sku: finalSku, autoGenerated };
    });

    res.status(201).json({ ...body, ...result });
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

