import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { initDatabase, closeDatabase, execute, newId, nowIso } from '../database/db.ts';
import { seedOphthalmologyHospitalData, seedRolesForOrganization } from '../database/seedOphthalmology.ts';
import { createApp } from '../app.ts';
import { env } from '../config/env.ts';

describe('Product Category Management & Dynamic Product Code Configuration', () => {
  let server: http.Server;
  let baseUrl = '';
  let token = '';
  let orgId = '';

  async function api(path: string, options: { method?: string; body?: unknown } = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method: options.method || 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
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
       VALUES (?, 'CAT-ORG', 'Category Test Eye Center', 'ETB', 'FEFO_WEIGHTED_AVG', 'ACTIVE', ?)`,
      [orgId, now],
    );
    seedRolesForOrganization(orgId);
    execute(
      `INSERT INTO users (id, organization_id, email, full_name, password_hash, role_code, is_super_admin, status, created_at)
       VALUES (?, ?, 'catadmin@test.org', 'Category Admin', 'hashed', 'SUPER_ADMIN', 1, 'ACTIVE', ?)`,
      [adminId, orgId, now],
    );
    seedOphthalmologyHospitalData(orgId, adminId);

    token = jwt.sign(
      { sub: adminId, orgId, role: 'SUPER_ADMIN', type: 'access' },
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
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDatabase();
  });

  it('categorizes all demo products into Medicine (1001-1999), Frames (2001-2999), Lenses (3001-3999), and Housekeeping (4001-4999)', async () => {
    const res = await api('/api/products/categories');
    expect(res.status).toBe(200);
    const cats = res.json.categories as Array<{
      code: string;
      name: string;
      code_start: number;
      code_end: number;
      usage: { totalProducts: number; inRangeCount: number };
    }>;

    expect(cats.map((c) => c.name)).toEqual(['Medicine', 'Frames', 'Lenses', 'Housekeeping']);
    expect(cats.map((c) => [c.code_start, c.code_end])).toEqual([
      [1001, 1999],
      [2001, 2999],
      [3001, 3999],
      [4001, 4999],
    ]);

    // Every single demo product has a valid numeric code inside its assigned category range
    for (const c of cats) {
      expect(c.usage.totalProducts).toBeGreaterThan(0);
      expect(c.usage.inRangeCount).toBe(c.usage.totalProducts);
    }

    // Ensure Optical POS still returns Sunglasses, Lenses, Contact Lenses, and Accessories via item_domain
    const optRes = await api('/api/optical/catalog');
    expect(optRes.status).toBe(200);
    const domains = new Set((optRes.json.products as Array<{ category_domain: string }>).map((p) => p.category_domain));
    expect(domains.has('OPTICAL_FRAME')).toBe(true);
    expect(domains.has('OPTICAL_SUNGLASSES')).toBe(true);
    expect(domains.has('OPTICAL_LENS')).toBe(true);
    expect(domains.has('OPTICAL_CONTACT')).toBe(true);
    expect(domains.has('OPTICAL_ACCESSORIES')).toBe(true);
  });

  it('rejects overlapping code ranges when creating or updating categories', async () => {
    const res = await api('/api/products/categories', {
      method: 'POST',
      body: {
        code: 'CAT-OVL',
        name: 'Overlapping Category',
        domain: 'GENERAL',
        codeStart: 1500,
        codeEnd: 2200,
      },
    });
    expect(res.status).toBe(409);
    expect(res.json.code).toBe('CODE_RANGE_OVERLAP');
  });

  it('auto-generates sequential product codes, automatically recodes existing products on range update, and blocks duplicates/too-small ranges', async () => {
    const createCat = await api('/api/products/categories', {
      method: 'POST',
      body: {
        code: 'CAT-DIAG',
        name: 'Diagnostic Strips',
        domain: 'CONSUMABLE',
        codePrefix: 'DG-',
        codeStart: 50001,
        codeEnd: 50003,
        codePadding: 5,
        autoGenerateCode: true,
        allowManualCode: true,
      },
    });
    expect(createCat.status).toBe(201);
    const catId = createCat.json.category.id as string;
    expect(createCat.json.category.usage.nextCodePreview).toBe('DG-50001');

    // Auto-generate #1 -> DG-50001
    const p1 = await api('/api/products', {
      method: 'POST',
      body: {
        categoryId: catId,
        name: 'Schirmer Strip Box',
        purchaseUom: 'BOX',
        issueUom: 'BOX',
      },
    });
    expect(p1.status).toBe(201);
    expect(p1.json.productCode).toBe('DG-50001');
    expect(p1.json.autoGenerated).toBe(true);

    // Reject duplicate manual code
    const dup = await api('/api/products', {
      method: 'POST',
      body: {
        categoryId: catId,
        productCode: 'DG-50001',
        name: 'Duplicate Strip',
        purchaseUom: 'BOX',
        issueUom: 'BOX',
      },
    });
    expect(dup.status).toBe(409);
    expect(dup.json.code).toBe('DUPLICATE_PRODUCT_CODE');

    // Reject out-of-range manual code
    const oor = await api('/api/products', {
      method: 'POST',
      body: {
        categoryId: catId,
        productCode: 'DG-50099',
        name: 'Out of Range Strip',
        purchaseUom: 'BOX',
        issueUom: 'BOX',
      },
    });
    expect(oor.status).toBe(400);
    expect(oor.json.code).toBe('OUT_OF_CATEGORY_RANGE');

    // Accept valid manual code skipping ahead to DG-50003
    const manual = await api('/api/products', {
      method: 'POST',
      body: {
        categoryId: catId,
        productCode: 'DG-50003',
        name: 'Fluorescein Strip Pack',
        purchaseUom: 'BOX',
        issueUom: 'BOX',
      },
    });
    expect(manual.status).toBe(201);
    expect(manual.json.productCode).toBe('DG-50003');
    expect(manual.json.autoGenerated).toBe(false);

    // Auto-generate fills remaining gap DG-50002
    const pGap = await api('/api/products', {
      method: 'POST',
      body: {
        categoryId: catId,
        name: 'Rose Bengal Strip Pack',
        purchaseUom: 'BOX',
        issueUom: 'BOX',
      },
    });
    expect(pGap.status).toBe(201);
    expect(pGap.json.productCode).toBe('DG-50002');

    // Now range 50001..50003 is exhausted -> 409
    const full = await api('/api/products', {
      method: 'POST',
      body: {
        categoryId: catId,
        name: 'Fourth Strip Pack',
        purchaseUom: 'BOX',
        issueUom: 'BOX',
      },
    });
    expect(full.status).toBe(409);
    expect(full.json.code).toBe('CODE_RANGE_EXHAUSTED');

    // Cannot narrow range to fewer slots than existing products (3 > 2)
    const tooSmall = await api(`/api/products/categories/${catId}`, {
      method: 'PUT',
      body: {
        code: 'CAT-DIAG',
        name: 'Diagnostic Strips',
        domain: 'CONSUMABLE',
        codePrefix: 'DG-',
        codeStart: 50001,
        codeEnd: 50002,
      },
    });
    expect(tooSmall.status).toBe(409);
    expect(tooSmall.json.code).toBe('RANGE_TOO_SMALL');

    // Updating range to STR-60001..STR-60010 automatically recodes all 3 existing products
    const recodeRes = await api(`/api/products/categories/${catId}`, {
      method: 'PUT',
      body: {
        code: 'CAT-DIAG',
        name: 'Diagnostic Strips',
        domain: 'CONSUMABLE',
        codePrefix: 'STR-',
        codeStart: 60001,
        codeEnd: 60010,
        codePadding: 5,
      },
    });
    expect(recodeRes.status).toBe(200);
    expect(recodeRes.json.recodedCount).toBe(3);
    expect(recodeRes.json.category.usage.nextCodePreview).toBe('STR-60004');

    const catCatalog = await api(`/api/products/catalog?categoryId=${catId}`);
    const updatedCodes = (catCatalog.json.products as Array<{ product_code: string }>)
      .map((p) => p.product_code)
      .sort();
    expect(updatedCodes).toEqual(['STR-60001', 'STR-60002', 'STR-60003']);

    // Next created product automatically follows updated configuration -> STR-60004
    const p4 = await api('/api/products', {
      method: 'POST',
      body: {
        categoryId: catId,
        name: 'Fourth Strip Pack',
        purchaseUom: 'BOX',
        issueUom: 'BOX',
      },
    });
    expect(p4.status).toBe(201);
    expect(p4.json.productCode).toBe('STR-60004');

    // Self-overlapping range shift (60001..60010 -> 60002..60015) succeeds cleanly via 2-phase recode
    const shiftRes = await api(`/api/products/categories/${catId}`, {
      method: 'PUT',
      body: {
        code: 'CAT-DIAG',
        name: 'Diagnostic Strips',
        domain: 'CONSUMABLE',
        codePrefix: 'STR-',
        codeStart: 60002,
        codeEnd: 60015,
        codePadding: 5,
      },
    });
    expect(shiftRes.status).toBe(200);
    expect(shiftRes.json.recodedCount).toBe(4);
    expect(shiftRes.json.category.usage.nextCodePreview).toBe('STR-60006');

    // Cannot delete category while products are assigned
    const delInUse = await api(`/api/products/categories/${catId}`, { method: 'DELETE' });
    expect(delInUse.status).toBe(409);
    expect(delInUse.json.code).toBe('CATEGORY_IN_USE');

    // Deactivate category -> blocks adding products
    const deactivate = await api(`/api/products/categories/${catId}/status`, {
      method: 'PATCH',
      body: { isActive: false },
    });
    expect(deactivate.status).toBe(200);
    expect(deactivate.json.category.is_active).toBe(0);

    const addInactive = await api('/api/products', {
      method: 'POST',
      body: {
        categoryId: catId,
        name: 'Should Fail Inactive',
        purchaseUom: 'BOX',
        issueUom: 'BOX',
      },
    });
    expect(addInactive.status).toBe(400);
    expect(addInactive.json.code).toBe('CATEGORY_INACTIVE');
  });

  it('auto-generates Optical Frame product codes inside Frames range (2001-2999) and allows deleting unused categories', async () => {
    const frameRes = await api('/api/optical/frames', {
      method: 'POST',
      body: {
        name: 'Titanium Slim Classic',
        brand: 'Silhouette',
        model: 'TSC-52',
        sellingPrice: 220,
        standardCost: 90,
      },
    });
    expect(frameRes.status).toBe(201);
    const num = Number.parseInt(frameRes.json.productCode, 10);
    expect(num).toBeGreaterThanOrEqual(2001);
    expect(num).toBeLessThanOrEqual(2999);

    // Unused category can be deleted cleanly
    const tempCat = await api('/api/products/categories', {
      method: 'POST',
      body: {
        code: 'CAT-TEMP',
        name: 'Temporary Category',
        domain: 'GENERAL',
        codeStart: 80001,
        codeEnd: 80010,
      },
    });
    expect(tempCat.status).toBe(201);
    const del = await api(`/api/products/categories/${tempCat.json.category.id}`, { method: 'DELETE' });
    expect(del.status).toBe(200);
  });
});
