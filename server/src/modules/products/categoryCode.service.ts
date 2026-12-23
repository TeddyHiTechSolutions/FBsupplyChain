import { execute, newId, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { AppError } from '../../middleware/errorHandler.ts';

export interface ProductCategoryRow {
  id: string;
  organization_id: string;
  code: string;
  name: string;
  domain: string;
  description: string | null;
  code_prefix: string;
  code_start: number | null;
  code_end: number | null;
  next_code: number | null;
  code_padding: number;
  auto_generate_code: number;
  allow_manual_code: number;
  is_active: number;
  created_at: string | null;
  updated_at: string | null;
}

export interface CategoryUsageStats {
  totalProducts: number;
  inRangeCount: number;
  capacity: number;
  remaining: number;
  percentUsed: number;
  exhausted: boolean;
  highestUsedCode: string | null;
  nextCodeNumeric: number | null;
  nextCodePreview: string | null;
}

export interface EnrichedProductCategory extends ProductCategoryRow {
  usage: CategoryUsageStats;
}

const PREFERRED_DEFAULT_RANGES: Record<string, [number, number]> = {
  'CAT-PHM': [1001, 1999],
  'CAT-FRM': [2001, 2999],
  'CAT-LENS': [3001, 3999],
  'CAT-HSK': [4001, 4999],
};

export const PRODUCT_CATEGORY_DOMAINS = [
  'PHARMACEUTICAL',
  'OPTICAL_FRAME',
  'OPTICAL_LENS',
  'HOUSEKEEPING',
  'OPTICAL_SUNGLASSES',
  'OPTICAL_READERS',
  'OPTICAL_CONTACT',
  'OPTICAL_ACCESSORIES',
  'SURGICAL_IOL',
  'CONSUMABLE',
  'WORKSHOP_RAW',
  'EQUIPMENT',
  'GENERAL',
] as const;

export function normalizePrefix(prefix?: string | null): string {
  return String(prefix || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
}

export function formatProductCode(num: number, prefix: string, padding: number): string {
  const cleanPrefix = normalizePrefix(prefix);
  const pad = Number.isFinite(padding) && padding > 0 ? Math.min(Math.floor(padding), 12) : 0;
  const digits = pad > 0 ? String(num).padStart(pad, '0') : String(num);
  return `${cleanPrefix}${digits}`;
}

export function parseProductCodeNumber(rawCode: string, prefix: string): number | null {
  const trimmed = rawCode.trim().toUpperCase();
  if (!trimmed) return null;
  const cleanPrefix = normalizePrefix(prefix);

  let numericPart = trimmed;
  if (cleanPrefix) {
    if (!trimmed.startsWith(cleanPrefix)) {
      return null;
    }
    numericPart = trimmed.slice(cleanPrefix.length);
  }

  if (!/^\d+$/.test(numericPart)) {
    return null;
  }

  const parsed = Number.parseInt(numericPart, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return null;
  }
  return parsed;
}

export function findOverlappingCategory(
  organizationId: string,
  codeStart: number,
  codeEnd: number,
  excludeCategoryId?: string,
): ProductCategoryRow | undefined {
  if (excludeCategoryId) {
    return queryOne<ProductCategoryRow>(
      `SELECT * FROM product_categories
       WHERE organization_id = ?
         AND id != ?
         AND code_start IS NOT NULL
         AND code_end IS NOT NULL
         AND code_start <= ?
         AND code_end >= ?
       LIMIT 1`,
      [organizationId, excludeCategoryId, codeEnd, codeStart],
    );
  }
  return queryOne<ProductCategoryRow>(
    `SELECT * FROM product_categories
     WHERE organization_id = ?
       AND code_start IS NOT NULL
       AND code_end IS NOT NULL
       AND code_start <= ?
       AND code_end >= ?
     LIMIT 1`,
    [organizationId, codeEnd, codeStart],
  );
}

function getUsedNumericCodesInRange(
  organizationId: string,
  category: ProductCategoryRow,
): { usedNumbers: Set<number>; totalProducts: number; highestUsedNumeric: number | null; existingCodesUpper: Set<string> } {
  const categoryProducts = queryAll<{ product_code: string }>(
    `SELECT product_code FROM products WHERE organization_id = ? AND category_id = ?`,
    [organizationId, category.id],
  );

  // Also check all org product codes matching formatted prefix+number to guarantee org-wide uniqueness
  const allOrgCodes = queryAll<{ product_code: string }>(
    `SELECT product_code FROM products WHERE organization_id = ?`,
    [organizationId],
  );

  const usedNumbers = new Set<number>();
  const existingCodesUpper = new Set<string>();
  let highestUsedNumeric: number | null = null;

  for (const row of allOrgCodes) {
    const upper = row.product_code.trim().toUpperCase();
    existingCodesUpper.add(upper);
  }

  if (category.code_start !== null && category.code_end !== null) {
    for (const row of categoryProducts) {
      const n = parseProductCodeNumber(row.product_code, category.code_prefix || '');
      if (n !== null && n >= category.code_start && n <= category.code_end) {
        usedNumbers.add(n);
        if (highestUsedNumeric === null || n > highestUsedNumeric) {
          highestUsedNumeric = n;
        }
      }
    }
  }

  return {
    usedNumbers,
    totalProducts: categoryProducts.length,
    highestUsedNumeric,
    existingCodesUpper,
  };
}

function findFirstAvailableInRange(
  category: ProductCategoryRow,
  usedNumbers: Set<number>,
  existingCodesUpper: Set<string>,
): number | null {
  if (category.code_start === null || category.code_end === null) return null;
  const start = category.code_start;
  const end = category.code_end;
  const preferredStart =
    category.next_code !== null && category.next_code >= start && category.next_code <= end
      ? category.next_code
      : start;

  // Scan forward from next_code first
  for (let n = preferredStart; n <= end; n++) {
    const candidate = formatProductCode(n, category.code_prefix || '', category.code_padding || 0).toUpperCase();
    if (!usedNumbers.has(n) && !existingCodesUpper.has(candidate)) {
      return n;
    }
  }

  // Fallback: scan gaps between start and preferredStart
  for (let n = start; n < preferredStart; n++) {
    const candidate = formatProductCode(n, category.code_prefix || '', category.code_padding || 0).toUpperCase();
    if (!usedNumbers.has(n) && !existingCodesUpper.has(candidate)) {
      return n;
    }
  }

  return null;
}

export function computeCategoryStats(organizationId: string, category: ProductCategoryRow): CategoryUsageStats {
  const { usedNumbers, totalProducts, highestUsedNumeric, existingCodesUpper } = getUsedNumericCodesInRange(
    organizationId,
    category,
  );

  if (category.code_start === null || category.code_end === null) {
    return {
      totalProducts,
      inRangeCount: 0,
      capacity: 0,
      remaining: 0,
      percentUsed: 0,
      exhausted: false,
      highestUsedCode: null,
      nextCodeNumeric: null,
      nextCodePreview: null,
    };
  }

  const capacity = Math.max(0, category.code_end - category.code_start + 1);
  const inRangeCount = usedNumbers.size;
  const remaining = Math.max(0, capacity - inRangeCount);
  const percentUsed = capacity > 0 ? Math.min(100, Math.round((inRangeCount / capacity) * 100)) : 0;
  const nextNum = findFirstAvailableInRange(category, usedNumbers, existingCodesUpper);
  const exhausted = nextNum === null;

  return {
    totalProducts,
    inRangeCount,
    capacity,
    remaining,
    percentUsed,
    exhausted,
    highestUsedCode:
      highestUsedNumeric !== null
        ? formatProductCode(highestUsedNumeric, category.code_prefix || '', category.code_padding || 0)
        : null,
    nextCodeNumeric: nextNum,
    nextCodePreview:
      nextNum !== null ? formatProductCode(nextNum, category.code_prefix || '', category.code_padding || 0) : null,
  };
}

export function listEnrichedCategories(
  organizationId: string,
  options?: { includeInactive?: boolean },
): EnrichedProductCategory[] {
  ensureStandardDemoCategoriesAndCodes(organizationId);
  backfillDefaultCategoryRanges(organizationId);
  const sql = options?.includeInactive
    ? `SELECT * FROM product_categories WHERE organization_id = ? ORDER BY COALESCE(code_start, 999999999), name`
    : `SELECT * FROM product_categories WHERE organization_id = ? AND COALESCE(is_active, 1) = 1 ORDER BY COALESCE(code_start, 999999999), name`;
  const rows = queryAll<ProductCategoryRow>(sql, [organizationId]);
  return rows.map((row) => ({
    ...row,
    usage: computeCategoryStats(organizationId, row),
  }));
}

export interface ProductRecodeMapping {
  id: string;
  name: string;
  oldCode: string;
  newCode: string;
}

export interface ReassignCategoryCodesResult {
  recodedCount: number;
  mappings: ProductRecodeMapping[];
  nextCode: number;
}

/**
 * Atomically re-codes every existing product inside a category to conform sequentially
 * to the category's updated code range, prefix, and padding.
 * Uses a two-phase update to avoid self-collisions on UNIQUE(organization_id, product_code).
 * Must be called inside a transaction (or wraps its own via withTransaction).
 */
export function reassignCategoryProductCodes(
  organizationId: string,
  categoryId: string,
  config: {
    codeStart: number;
    codeEnd: number;
    codePrefix: string;
    codePadding: number;
    previousPrefix?: string | null;
  },
): ReassignCategoryCodesResult {
  const prefix = normalizePrefix(config.codePrefix);
  const prevPrefix = normalizePrefix(config.previousPrefix);
  const padding = Number.isFinite(config.codePadding) ? Math.max(0, Math.min(Math.floor(config.codePadding), 12)) : 0;
  const capacity = config.codeEnd - config.codeStart + 1;

  const products = queryAll<{ id: string; name: string; product_code: string; created_at: string }>(
    `SELECT id, name, product_code, created_at
     FROM products
     WHERE organization_id = ? AND category_id = ?`,
    [organizationId, categoryId],
  );

  if (products.length > capacity) {
    throw new AppError(
      409,
      `Code range ${formatProductCode(config.codeStart, prefix, padding)}–${formatProductCode(config.codeEnd, prefix, padding)} can only hold ${capacity} product(s), but this category has ${products.length} existing product(s). Expand the range to fit all existing products.`,
      'RANGE_TOO_SMALL',
    );
  }

  if (products.length === 0) {
    return {
      recodedCount: 0,
      mappings: [],
      nextCode: config.codeStart,
    };
  }

  // Sort deterministically by existing numeric order (if parseable), then creation time, then ID
  const sorted = [...products].sort((a, b) => {
    const na = parseProductCodeNumber(a.product_code, prevPrefix) ?? parseProductCodeNumber(a.product_code, prefix);
    const nb = parseProductCodeNumber(b.product_code, prevPrefix) ?? parseProductCodeNumber(b.product_code, prefix);
    if (na !== null && nb !== null && na !== nb) return na - nb;
    if (na !== null && nb === null) return -1;
    if (na === null && nb !== null) return 1;
    const tCmp = String(a.created_at || '').localeCompare(String(b.created_at || ''));
    if (tCmp !== 0) return tCmp;
    return a.id.localeCompare(b.id);
  });

  // Compute target codes and verify zero collision with products in OTHER categories
  const otherCodes = new Set(
    queryAll<{ product_code: string }>(
      `SELECT product_code FROM products WHERE organization_id = ? AND category_id != ?`,
      [organizationId, categoryId],
    ).map((r) => r.product_code.trim().toUpperCase()),
  );

  const mappings: ProductRecodeMapping[] = sorted.map((prod, idx) => {
    const targetNum = config.codeStart + idx;
    const newCode = formatProductCode(targetNum, prefix, padding).toUpperCase();
    if (otherCodes.has(newCode)) {
      throw new AppError(
        409,
        `Cannot apply new code "${newCode}" to "${prod.name}" because another category already has a product using that code.`,
        'CODE_COLLISION_OTHER_CATEGORY',
      );
    }
    return {
      id: prod.id,
      name: prod.name,
      oldCode: prod.product_code,
      newCode,
    };
  });

  const changed = mappings.filter((m) => m.oldCode.toUpperCase() !== m.newCode.toUpperCase());

  if (changed.length > 0) {
    // Phase 1: Assign temporary unique placeholders so self-overlapping shifts succeed cleanly
    for (const m of changed) {
      execute(
        `UPDATE products SET product_code = ? WHERE id = ? AND organization_id = ?`,
        [`__RECODE_${m.id}__`, m.id, organizationId],
      );
    }
    // Phase 2: Assign final formatted product codes
    for (const m of changed) {
      execute(
        `UPDATE products SET product_code = ? WHERE id = ? AND organization_id = ?`,
        [m.newCode, m.id, organizationId],
      );
    }
  }

  return {
    recodedCount: changed.length,
    mappings,
    nextCode: Math.min(config.codeStart + products.length, config.codeEnd + 1),
  };
}

function mapDomainToStandardBucket(domain: string): 'CAT-PHM' | 'CAT-FRM' | 'CAT-LENS' | 'CAT-HSK' {
  switch (domain.toUpperCase()) {
    case 'PHARMACEUTICAL':
      return 'CAT-PHM';
    case 'OPTICAL_FRAME':
    case 'OPTICAL_SUNGLASSES':
    case 'OPTICAL_READERS':
      return 'CAT-FRM';
    case 'OPTICAL_LENS':
    case 'OPTICAL_CONTACT':
    case 'SURGICAL_IOL':
      return 'CAT-LENS';
    default:
      return 'CAT-HSK';
  }
}

/**
 * One-time per-organization migration that consolidates all demo products into the
 * 4 standard categories and sequential code ranges:
 *   1001–1999: Medicine
 *   2001–2999: Frames
 *   3001–3999: Lenses
 *   4001–4999: Housekeeping
 *
 * Original sub-domain metadata is preserved in `products.item_domain` so Optical POS
 * and Pharmacy POS filters continue to work seamlessly.
 * Guarded by an audit_logs marker so subsequent user edits are NEVER overwritten.
 */
export function ensureStandardDemoCategoriesAndCodes(organizationId: string): void {
  const marker = queryOne<{ id: string }>(
    `SELECT id FROM audit_logs WHERE organization_id = ? AND action = 'PRODUCT_CATEGORY_DEMO_MIGRATED' LIMIT 1`,
    [organizationId],
  );
  if (marker) return;

  const orgExists = queryOne<{ id: string }>(`SELECT id FROM organizations WHERE id = ?`, [organizationId]);
  if (!orgExists) return;

  const existingCats = queryAll<ProductCategoryRow>(
    `SELECT * FROM product_categories WHERE organization_id = ?`,
    [organizationId],
  );
  if (existingCats.length === 0) return;

  withTransaction(() => {
    // Re-check marker inside transaction
    const alreadyDone = queryOne<{ id: string }>(
      `SELECT id FROM audit_logs WHERE organization_id = ? AND action = 'PRODUCT_CATEGORY_DEMO_MIGRATED' LIMIT 1`,
      [organizationId],
    );
    if (alreadyDone) return;

    const now = nowIso();
    const standards: Array<{
      code: 'CAT-PHM' | 'CAT-FRM' | 'CAT-LENS' | 'CAT-HSK';
      name: string;
      domain: string;
      description: string;
      start: number;
      end: number;
    }> = [
      {
        code: 'CAT-PHM',
        name: 'Medicine',
        domain: 'PHARMACEUTICAL',
        description: 'Pharmaceuticals, eye drops, ointments, antibiotics, analgesics, and ocular vitamins.',
        start: 1001,
        end: 1999,
      },
      {
        code: 'CAT-FRM',
        name: 'Frames',
        domain: 'OPTICAL_FRAME',
        description: 'Optical frames, polarized sunglasses, and ready readers.',
        start: 2001,
        end: 2999,
      },
      {
        code: 'CAT-LENS',
        name: 'Lenses',
        domain: 'OPTICAL_LENS',
        description: 'Prescription lenses, custom lab blanks, contact lenses, and intraocular lenses (IOLs).',
        start: 3001,
        end: 3999,
      },
      {
        code: 'CAT-HSK',
        name: 'Housekeeping',
        domain: 'HOUSEKEEPING',
        description: 'Facility consumables, optical care kits, cleaning services, surgical consumables, and workshop supplies.',
        start: 4001,
        end: 4999,
      },
    ];

    const stdIds = new Map<'CAT-PHM' | 'CAT-FRM' | 'CAT-LENS' | 'CAT-HSK', string>();

    // First clear ranges on legacy non-standard categories to avoid collisions during consolidation
    execute(
      `UPDATE product_categories
       SET code_start = NULL, code_end = NULL, next_code = NULL, updated_at = ?
       WHERE organization_id = ? AND code NOT IN ('CAT-PHM', 'CAT-FRM', 'CAT-LENS', 'CAT-HSK')`,
      [now, organizationId],
    );

    for (const spec of standards) {
      const found = queryOne<ProductCategoryRow>(
        `SELECT * FROM product_categories WHERE organization_id = ? AND code = ?`,
        [organizationId, spec.code],
      );
      if (found) {
        execute(
          `UPDATE product_categories
           SET name = ?,
               domain = ?,
               description = COALESCE(description, ?),
               code_prefix = '',
               code_start = ?,
               code_end = ?,
               next_code = ?,
               code_padding = 0,
               auto_generate_code = 1,
               allow_manual_code = 1,
               is_active = 1,
               updated_at = ?
           WHERE id = ? AND organization_id = ?`,
          [spec.name, spec.domain, spec.description, spec.start, spec.end, spec.start, now, found.id, organizationId],
        );
        stdIds.set(spec.code, found.id);
      } else {
        const id = newId('cat');
        execute(
          `INSERT INTO product_categories (
             id, organization_id, code, name, domain, description,
             code_prefix, code_start, code_end, next_code, code_padding,
             auto_generate_code, allow_manual_code, is_active, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, 0, 1, 1, 1, ?, ?)`,
          [id, organizationId, spec.code, spec.name, spec.domain, spec.description, spec.start, spec.end, spec.start, now, now],
        );
        stdIds.set(spec.code, id);
      }
    }

    // Reassign every existing product to one of the 4 canonical categories while preserving item_domain
    const allProducts = queryAll<{
      id: string;
      category_id: string;
      item_domain: string | null;
      cat_domain: string;
      cat_code: string;
    }>(
      `SELECT p.id, p.category_id, p.item_domain, c.domain AS cat_domain, c.code AS cat_code
       FROM products p
       JOIN product_categories c ON c.id = p.category_id
       WHERE p.organization_id = ?`,
      [organizationId],
    );

    for (const p of allProducts) {
      const effectiveDomain = p.item_domain || p.cat_domain;
      const bucketCode = mapDomainToStandardBucket(effectiveDomain);
      const targetCatId = stdIds.get(bucketCode)!;
      execute(
        `UPDATE products
         SET category_id = ?, item_domain = COALESCE(item_domain, ?)
         WHERE id = ? AND organization_id = ?`,
        [targetCatId, p.cat_domain, p.id, organizationId],
      );
    }

    // Delete now-empty legacy sub-categories so App Settings shows the clean 4-category catalog
    const legacyCats = queryAll<{ id: string }>(
      `SELECT id FROM product_categories
       WHERE organization_id = ? AND code NOT IN ('CAT-PHM', 'CAT-FRM', 'CAT-LENS', 'CAT-HSK')`,
      [organizationId],
    );
    for (const lc of legacyCats) {
      const countRow = queryOne<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM products WHERE organization_id = ? AND category_id = ?`,
        [organizationId, lc.id],
      );
      if ((countRow?.cnt || 0) === 0) {
        execute(`DELETE FROM product_categories WHERE id = ? AND organization_id = ?`, [lc.id, organizationId]);
      }
    }

    // Assign sequential, non-overlapping product codes inside each canonical range
    const totals: Record<string, { count: number; nextCode: number }> = {};
    // Phase 1: Temporarily park ALL product codes to guarantee zero cross-category collision during initial migration
    for (const p of allProducts) {
      execute(
        `UPDATE products SET product_code = ? WHERE id = ? AND organization_id = ?`,
        [`__MIG_${p.id}__`, p.id, organizationId],
      );
    }
    for (const spec of standards) {
      const catId = stdIds.get(spec.code)!;
      const result = reassignCategoryProductCodes(organizationId, catId, {
        codeStart: spec.start,
        codeEnd: spec.end,
        codePrefix: '',
        codePadding: 0,
      });
      execute(
        `UPDATE product_categories SET next_code = ?, updated_at = ? WHERE id = ? AND organization_id = ?`,
        [result.nextCode, now, catId, organizationId],
      );
      totals[spec.name] = { count: result.mappings.length, nextCode: result.nextCode };
    }

    // Persist idempotency marker inside audit_logs
    execute(
      `INSERT INTO audit_logs (id, organization_id, user_id, action, entity_type, entity_id, details_json, created_at)
       VALUES (?, ?, 'SYSTEM', 'PRODUCT_CATEGORY_DEMO_MIGRATED', 'PRODUCT_CATEGORY', ?, ?, ?)`,
      [newId('aud'), organizationId, organizationId, JSON.stringify({ ranges: totals }), now],
    );
  });
}

/**
 * Assigns non-overlapping default code ranges to any category missing one.
 * Runs idempotently without ever modifying user-configured ranges.
 */
export function backfillDefaultCategoryRanges(organizationId: string): void {
  const missing = queryAll<ProductCategoryRow>(
    `SELECT * FROM product_categories
     WHERE organization_id = ? AND (code_start IS NULL OR code_end IS NULL)
     ORDER BY code`,
    [organizationId],
  );
  if (missing.length === 0) return;

  const existingRanges = queryAll<{ code_start: number; code_end: number }>(
    `SELECT code_start, code_end FROM product_categories
     WHERE organization_id = ? AND code_start IS NOT NULL AND code_end IS NOT NULL`,
    [organizationId],
  );

  const ranges: Array<[number, number]> = existingRanges.map((r) => [Number(r.code_start), Number(r.code_end)]);
  const overlapsAny = (start: number, end: number) => ranges.some(([s, e]) => start <= e && end >= s);
  const now = nowIso();

  const pickFreeBlock = (blockSize = 1000): [number, number] => {
    let base = 1001;
    while (overlapsAny(base, base + blockSize - 2)) {
      base += blockSize;
    }
    return [base, base + blockSize - 2];
  };

  for (const cat of missing) {
    const preferred = PREFERRED_DEFAULT_RANGES[cat.code.toUpperCase()];
    const [start, end] = preferred && !overlapsAny(preferred[0], preferred[1]) ? preferred : pickFreeBlock(1000);
    ranges.push([start, end]);

    execute(
      `UPDATE product_categories
       SET code_start = ?,
           code_end = ?,
           next_code = COALESCE(next_code, ?),
           code_prefix = COALESCE(code_prefix, ''),
           code_padding = COALESCE(code_padding, 0),
           auto_generate_code = COALESCE(auto_generate_code, 1),
           allow_manual_code = COALESCE(allow_manual_code, 1),
           is_active = COALESCE(is_active, 1),
           created_at = COALESCE(created_at, ?),
           updated_at = ?
       WHERE id = ? AND organization_id = ?`,
      [start, end, start, now, now, cat.id, organizationId],
    );
  }
}

export function peekNextProductCode(organizationId: string, categoryId: string) {
  ensureStandardDemoCategoriesAndCodes(organizationId);
  backfillDefaultCategoryRanges(organizationId);
  const category = queryOne<ProductCategoryRow>(
    `SELECT * FROM product_categories WHERE id = ? AND organization_id = ?`,
    [categoryId, organizationId],
  );
  if (!category) {
    throw new AppError(404, 'Product category not found', 'INVALID_CATEGORY');
  }
  const usage = computeCategoryStats(organizationId, category);
  return {
    categoryId: category.id,
    categoryCode: category.code,
    categoryName: category.name,
    codePrefix: category.code_prefix || '',
    codeStart: category.code_start,
    codeEnd: category.code_end,
    codePadding: category.code_padding || 0,
    autoGenerateCode: Boolean(category.auto_generate_code),
    allowManualCode: Boolean(category.allow_manual_code),
    isActive: Boolean(category.is_active),
    nextCode: usage.nextCodePreview,
    nextCodeNumeric: usage.nextCodeNumeric,
    capacity: usage.capacity,
    inRangeCount: usage.inRangeCount,
    remaining: usage.remaining,
    percentUsed: usage.percentUsed,
    exhausted: usage.exhausted,
    highestUsedCode: usage.highestUsedCode,
  };
}

export function ensureUniqueProductCode(organizationId: string, productCode: string, excludeProductId?: string): void {
  const normalized = productCode.trim().toUpperCase();
  const conflict = excludeProductId
    ? queryOne<{ id: string; name: string }>(
        `SELECT id, name FROM products WHERE organization_id = ? AND UPPER(product_code) = ? AND id != ? LIMIT 1`,
        [organizationId, normalized, excludeProductId],
      )
    : queryOne<{ id: string; name: string }>(
        `SELECT id, name FROM products WHERE organization_id = ? AND UPPER(product_code) = ? LIMIT 1`,
        [organizationId, normalized],
      );
  if (conflict) {
    throw new AppError(
      409,
      `Product code "${normalized}" is already assigned to "${conflict.name}". Duplicate product codes are not allowed.`,
      'DUPLICATE_PRODUCT_CODE',
    );
  }
}

export function ensureUniqueSku(organizationId: string, sku: string, excludeProductId?: string): void {
  const normalized = sku.trim().toUpperCase();
  const conflict = excludeProductId
    ? queryOne<{ id: string; name: string }>(
        `SELECT id, name FROM products WHERE organization_id = ? AND UPPER(sku) = ? AND id != ? LIMIT 1`,
        [organizationId, normalized, excludeProductId],
      )
    : queryOne<{ id: string; name: string }>(
        `SELECT id, name FROM products WHERE organization_id = ? AND UPPER(sku) = ? LIMIT 1`,
        [organizationId, normalized],
      );
  if (conflict) {
    throw new AppError(
      409,
      `SKU "${normalized}" is already assigned to "${conflict.name}".`,
      'DUPLICATE_SKU',
    );
  }
}

/**
 * Resolves, validates, and atomically advances the category code sequence.
 * MUST be called inside withTransaction(...) when inserting a product.
 */
export function resolveAndValidateProductCode(
  organizationId: string,
  categoryId: string,
  requestedCode?: string | null,
): { productCode: string; category: ProductCategoryRow; autoGenerated: boolean } {
  ensureStandardDemoCategoriesAndCodes(organizationId);
  backfillDefaultCategoryRanges(organizationId);
  const category = queryOne<ProductCategoryRow>(
    `SELECT * FROM product_categories WHERE id = ? AND organization_id = ?`,
    [categoryId, organizationId],
  );
  if (!category) {
    throw new AppError(400, 'Invalid product category', 'INVALID_CATEGORY');
  }
  if (category.is_active === 0) {
    throw new AppError(
      400,
      `Category "${category.name}" is inactive. Reactivate it under App Settings before adding products.`,
      'CATEGORY_INACTIVE',
    );
  }

  const rawRequested = String(requestedCode || '').trim().toUpperCase();
  const hasRange = category.code_start !== null && category.code_end !== null;
  const prefix = normalizePrefix(category.code_prefix);
  const padding = category.code_padding || 0;

  if (!hasRange) {
    if (!rawRequested || rawRequested.length < 2) {
      throw new AppError(400, 'Product code is required (minimum 2 characters).', 'PRODUCT_CODE_REQUIRED');
    }
    ensureUniqueProductCode(organizationId, rawRequested);
    return { productCode: rawRequested, category, autoGenerated: false };
  }

  const start = category.code_start!;
  const end = category.code_end!;
  const rangeLabel = `${formatProductCode(start, prefix, padding)}–${formatProductCode(end, prefix, padding)}`;

  // Auto-generate when omitted/empty
  if (!rawRequested) {
    if (!category.auto_generate_code) {
      throw new AppError(
        400,
        `Auto-generation is disabled for "${category.name}". Enter a product code within ${rangeLabel}.`,
        'MANUAL_CODE_REQUIRED',
      );
    }

    const { usedNumbers, existingCodesUpper } = getUsedNumericCodesInRange(organizationId, category);
    const chosen = findFirstAvailableInRange(category, usedNumbers, existingCodesUpper);
    if (chosen === null) {
      throw new AppError(
        409,
        `Product code range ${rangeLabel} for category "${category.name}" is exhausted. Expand the range in App Settings.`,
        'CODE_RANGE_EXHAUSTED',
      );
    }

    const generated = formatProductCode(chosen, prefix, padding).toUpperCase();
    ensureUniqueProductCode(organizationId, generated);

    execute(
      `UPDATE product_categories SET next_code = ?, updated_at = ? WHERE id = ? AND organization_id = ?`,
      [Math.min(chosen + 1, end + 1), nowIso(), category.id, organizationId],
    );

    return { productCode: generated, category, autoGenerated: true };
  }

  // Manual entry within assigned category range
  if (!category.allow_manual_code) {
    throw new AppError(
      400,
      `Manual product codes are disabled for "${category.name}". Leave the code blank to auto-generate within ${rangeLabel}.`,
      'MANUAL_CODE_DISABLED',
    );
  }

  const num = parseProductCodeNumber(rawRequested, prefix);
  if (num === null) {
    throw new AppError(
      400,
      `Product code "${rawRequested}" does not match the format for "${category.name}". Expected range: ${rangeLabel}.`,
      'INVALID_CODE_FORMAT',
    );
  }

  if (num < start || num > end) {
    throw new AppError(
      400,
      `Product code "${rawRequested}" is outside the assigned range (${rangeLabel}) for "${category.name}".`,
      'OUT_OF_CATEGORY_RANGE',
    );
  }

  const canonical = formatProductCode(num, prefix, padding).toUpperCase();
  ensureUniqueProductCode(organizationId, canonical);
  if (rawRequested !== canonical) {
    ensureUniqueProductCode(organizationId, rawRequested);
  }

  // Advance sequence cursor when manual code is at or ahead of next_code
  const currentNext = category.next_code ?? start;
  if (num >= currentNext) {
    execute(
      `UPDATE product_categories SET next_code = ?, updated_at = ? WHERE id = ? AND organization_id = ?`,
      [Math.min(num + 1, end + 1), nowIso(), category.id, organizationId],
    );
  }

  return { productCode: canonical, category, autoGenerated: false };
}
