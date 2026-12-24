import { execute, newId, nowIso, nextDocNumber, queryAll, queryOne } from './db.ts';
import { buildCanonicalPermissions, expandLegacyToGranular, ROLE_DESCRIPTIONS, SYSTEM_ROLE_CODES } from '../modules/rbac/permissions.ts';
import { backfillDefaultCategoryRanges, ensureStandardDemoCategoriesAndCodes } from '../modules/products/categoryCode.service.ts';

export const DEFAULT_ROLES = [
  {
    code: 'SUPER_ADMIN',
    name: 'Hospital Group Administrator',
    permissions: ['*'],
  },
  {
    code: 'BRANCH_MANAGER',
    name: 'Branch Manager',
    permissions: [
      'dashboard:read',
      'company_settings:read',
      'system_config:read',
      'inventory:read',
      'warehouses:read',
      'procurement:read',
      'procurement:approve',
      'procurement:reject',
      'suppliers:read',
      'warehouses:approve',
      'inventory:approve',
      'departments:read',
      'departments:approve',
      'departments:reject',
      'stock_requests:read',
      'stock_requests:approve',
      'stock_requests:reject',
      'approvals:read',
      'approvals:approve',
      'approvals:reject',
      'pharmacy:read',
      'optical:read',
      'optical:create',
      'optical:approve',
      'optical:refund',
      'sales_pos:read',
      'sales_pos:create',
      'sales_pos:approve',
      'sales_pos:refund',
      'customers:read',
      'workshop:read',
      'workshop:approve',
      'workshop:reject',
      'finance:read',
      'reports:read',
      'reports:print',
      'reports:export',
    ],
  },
  {
    code: 'SUPPLY_CHAIN_MGR',
    name: 'Supply Chain & Procurement Manager',
    permissions: [
      'dashboard:read',
      'warehouses:read',
      'warehouses:create',
      'warehouses:update',
      'warehouses:approve',
      'warehouses:issue',
      'warehouses:manage',
      'inventory:read',
      'inventory:create',
      'inventory:update',
      'inventory:approve',
      'inventory:issue',
      'inventory:manage',
      'procurement:read',
      'procurement:create',
      'procurement:update',
      'procurement:approve',
      'procurement:reject',
      'procurement:manage',
      'suppliers:read',
      'suppliers:create',
      'suppliers:update',
      'departments:read',
      'departments:approve',
      'departments:reject',
      'departments:issue',
      'stock_requests:read',
      'stock_requests:approve',
      'stock_requests:reject',
      'stock_requests:issue',
      'approvals:read',
      'approvals:approve',
      'approvals:reject',
      'reports:read',
      'reports:print',
      'reports:export',
    ],
  },
  {
    code: 'STORE_MANAGER',
    name: 'Warehouse & Store Manager',
    permissions: [
      'dashboard:read',
      'warehouses:read',
      'warehouses:create',
      'warehouses:update',
      'warehouses:issue',
      'inventory:read',
      'inventory:create',
      'inventory:update',
      'inventory:approve',
      'inventory:issue',
      'procurement:read',
      'procurement:create',
      'procurement:update',
      'suppliers:read',
      'departments:read',
      'departments:approve',
      'departments:reject',
      'departments:issue',
      'stock_requests:read',
      'stock_requests:approve',
      'stock_requests:reject',
      'stock_requests:issue',
      'stock_requests:print',
      'stock_requests:export',
      'approvals:read',
      'approvals:approve',
      'approvals:reject',
      'reports:read',
      'reports:print',
      'reports:export',
    ],
  },
  {
    code: 'PHARMACIST',
    name: 'Ophthalmic Pharmacist',
    permissions: [
      'inventory:read',
      'pharmacy:read',
      'pharmacy:create',
      'pharmacy:update',
      'pharmacy:issue',
      'pharmacy:print',
      'sales_pos:read',
      'sales_pos:create',
      'sales_pos:print',
      'customers:read',
      'customers:create',
      'departments:read',
      'stock_requests:read',
      'stock_requests:create',
      'stock_requests:update',
      'stock_requests:print',
      'reports:read',
      'reports:print',
      'reports:export',
    ],
  },
  {
    code: 'OPTICAL_MANAGER',
    name: 'Optical Shop Manager',
    permissions: [
      'inventory:read',
      'optical:read',
      'optical:create',
      'optical:update',
      'optical:approve',
      'optical:refund',
      'optical:print',
      'optical:export',
      'sales_pos:read',
      'sales_pos:create',
      'sales_pos:update',
      'sales_pos:approve',
      'sales_pos:refund',
      'sales_pos:print',
      'customers:read',
      'customers:create',
      'customers:update',
      'workshop:read',
      'workshop:create',
      'workshop:update',
      'workshop:issue',
      'workshop:approve',
      'workshop:reject',
      'departments:read',
      'stock_requests:read',
      'stock_requests:create',
      'stock_requests:update',
      'stock_requests:print',
      'reports:read',
      'reports:print',
      'reports:export',
    ],
  },
  {
    code: 'OPTICAL_CASHIER',
    name: 'Optical Retail Cashier',
    permissions: [
      'inventory:read',
      'optical:read',
      'optical:create',
      'sales_pos:read',
      'sales_pos:create',
      'sales_pos:print',
      'customers:read',
      'customers:create',
    ],
  },
  {
    code: 'OPTICIAN',
    name: 'Clinical Optometrist / Optician',
    permissions: [
      'inventory:read',
      'optical:read',
      'optical:create',
      'optical:update',
      'optical:approve',
      'customers:read',
      'customers:create',
      'customers:update',
      'sales_pos:read',
      'sales_pos:create',
      'sales_pos:print',
      'workshop:read',
    ],
  },
  {
    code: 'WORKSHOP_SUPERVISOR',
    name: 'Optical Workshop Supervisor',
    permissions: [
      'inventory:read',
      'optical:read',
      'workshop:read',
      'workshop:create',
      'workshop:update',
      'workshop:issue',
      'workshop:approve',
      'workshop:reject',
      'workshop:print',
      'reports:read',
      'reports:print',
    ],
  },
  {
    code: 'QC_INSPECTOR',
    name: 'Optical Quality Control Inspector',
    permissions: [
      'optical:read',
      'workshop:read',
      'workshop:approve',
      'workshop:reject',
      'workshop:print',
      'reports:read',
    ],
  },
  {
    code: 'WORKSHOP_TECH',
    name: 'Optical Workshop Technician',
    permissions: [
      'inventory:read',
      'workshop:read',
      'workshop:create',
      'workshop:update',
      'workshop:print',
    ],
  },
  {
    code: 'FINANCE_MANAGER',
    name: 'Finance & Accounting Manager',
    permissions: [
      'dashboard:read',
      'inventory:read',
      'procurement:read',
      'procurement:approve',
      'procurement:reject',
      'suppliers:read',
      'optical:read',
      'optical:refund',
      'sales_pos:refund',
      'finance:read',
      'finance:create',
      'finance:update',
      'finance:approve',
      'finance:reject',
      'finance:print',
      'finance:export',
      'stock_requests:read',
      'approvals:read',
      'approvals:approve',
      'approvals:reject',
      'reports:read',
      'reports:print',
      'reports:export',
    ],
  },
  {
    code: 'DEPARTMENT_HEAD',
    name: 'Department Head',
    permissions: [
      'departments:read',
      'departments:create',
      'departments:update',
      'departments:print',
      'departments:export',
      'stock_requests:read',
      'stock_requests:create',
      'stock_requests:update',
      'stock_requests:delete',
      'stock_requests:print',
      'stock_requests:export',
    ],
  },
];

export function seedPermissionsCatalog(): void {
  const canonical = buildCanonicalPermissions();
  for (const p of canonical) {
    execute(
      `INSERT INTO permissions (id, code, module_code, module_name, action_code, action_label, description, is_legacy)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(code) DO UPDATE SET
         module_code = excluded.module_code,
         module_name = excluded.module_name,
         action_code = excluded.action_code,
         action_label = excluded.action_label,
         description = excluded.description,
         is_legacy = 0`,
      [newId('perm'), p.code, p.moduleCode, p.moduleName, p.actionCode, p.actionLabel, p.description],
    );
  }
}

export function seedRolesForOrganization(organizationId: string): void {
  seedPermissionsCatalog();
  const now = nowIso();
  for (const r of DEFAULT_ROLES) {
    const desc = ROLE_DESCRIPTIONS[r.code] || r.name;
    const isSystem = SYSTEM_ROLE_CODES.has(r.code) ? 1 : 0;
    const expanded = expandLegacyToGranular(r.permissions);
    const jsonToStore = r.code === 'SUPER_ADMIN' ? ['*'] : expanded;
    const existing = queryOne<{ id: string }>(
      `SELECT id FROM roles WHERE organization_id = ? AND code = ?`,
      [organizationId, r.code],
    );
    let roleId: string;
    if (existing) {
      roleId = existing.id;
      execute(
        `UPDATE roles SET description = COALESCE(description, ?), is_system = ?, updated_at = ? WHERE id = ?`,
        [desc, isSystem, now, roleId],
      );
    } else {
      roleId = newId('role');
      execute(
        `INSERT INTO roles (id, organization_id, code, name, description, is_system, permissions_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [roleId, organizationId, r.code, r.name, desc, isSystem, JSON.stringify(jsonToStore), now, now],
      );
    }

    // Sync normalized role_permissions junction table (only insert defaults if empty)
    const permCount = queryOne<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM role_permissions WHERE role_id = ?`, [roleId]);
    if ((permCount?.cnt ?? 0) === 0) {
      const codesToGrant = r.code === 'SUPER_ADMIN' ? ['*', ...expanded] : expanded;
      for (const code of codesToGrant) {
        execute(
          `INSERT OR IGNORE INTO role_permissions (role_id, permission_code, granted_at) VALUES (?, ?, ?)`,
          [roleId, code, now],
        );
      }
      execute(`UPDATE roles SET permissions_json = ?, updated_at = ? WHERE id = ?`, [
        JSON.stringify(jsonToStore),
        now,
        roleId,
      ]);
    }
  }

  // Backfill user_roles for users belonging to this organization
  const users = queryAll<{ id: string; role_code: string }>(
    `SELECT id, role_code FROM users WHERE organization_id = ?`,
    [organizationId],
  );
  for (const u of users) {
    const role = queryOne<{ id: string }>(
      `SELECT id FROM roles WHERE organization_id = ? AND code = ?`,
      [organizationId, u.role_code],
    );
    if (role) {
      execute(
        `INSERT OR IGNORE INTO user_roles (user_id, role_id, assigned_by, assigned_at) VALUES (?, ?, NULL, ?)`,
        [u.id, role.id, now],
      );
    }
  }
}

export function seedOphthalmologyHospitalData(organizationId: string, adminUserId: string): void {
  const created = nowIso();

  // 1. Branches
  const bMain = newId('br');
  const bNorth = newId('br');
  const bWest = newId('br');

  execute(
    `INSERT INTO branches (id, organization_id, code, name, is_head_office, doc_prefix, manager_name, address, phone, status, created_at)
     VALUES (?, ?, 'HO-MAIN', 'Mekelle Main Branch', 1, 'MKL', 'Dr. Clara Mensah', 'Mekelle, Tigray, Ethiopia', '+251-34-440-0000', 'ACTIVE', ?)`,
    [bMain, organizationId, created],
  );
  execute(
    `INSERT INTO branches (id, organization_id, code, name, is_head_office, doc_prefix, manager_name, address, phone, status, created_at)
     VALUES (?, ?, 'BR-NORTH', 'North Vision Surgical Center', 0, 'NV', 'Dr. Aris Thorne', '88 Northgate Parkway', '+1-555-0142', 'ACTIVE', ?)`,
    [bNorth, organizationId, created],
  );
  execute(
    `INSERT INTO branches (id, organization_id, code, name, is_head_office, doc_prefix, manager_name, address, phone, status, created_at)
     VALUES (?, ?, 'BR-WEST', 'Westside Eye Clinic & Optical', 0, 'WE', 'Elena Vasquez', '1950 Westview Blvd', '+1-555-0188', 'ACTIVE', ?)`,
    [bWest, organizationId, created],
  );

  // 2. Departments & Business Units (8 approved departments on Mekelle Main Branch)
  const depts = [
    [bMain, 'OPD-01', 'OPD (Outpatient Department)', 'OPD', 'CC-101'],
    [bMain, 'OR-01', 'OR (Operating Room)', 'OT', 'CC-201'],
    [bMain, 'OPT-01', 'Optical Shop', 'OPTICAL', 'CC-301'],
    [bMain, 'PHM-01', 'Pharmacy', 'PHARMACY', 'CC-401'],
    [bMain, 'HSK-01', 'Housekeeping', 'HOUSEKEEPING', 'CC-501'],
    [bMain, 'FIN-01', 'Finance and Administration', 'FINANCE_ADMIN', 'CC-601'],
    [bMain, 'CRD-01', 'Card Room', 'CARD_ROOM', 'CC-701'],
    [bMain, 'SEC-01', 'Security', 'SECURITY', 'CC-801'],
  ] as const;

  const deptIds: Record<string, string> = {};
  for (const [bId, code, name, dType, cc] of depts) {
    const id = newId('dept');
    deptIds[code] = id;
    execute(
      `INSERT INTO departments (id, organization_id, branch_id, code, name, dept_type, cost_center_code, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      [id, organizationId, bId, code, name, dType, cc],
    );
  }

  const busUnits = [
    [bMain, 'BU-CLIN', 'Surgical & Clinical Care', 'CLINICAL'],
    [bMain, 'BU-PHM', 'Main Ophthalmic Pharmacy', 'PHARMACY'],
    [bMain, 'BU-OPT', 'Flagship Optical Retail', 'OPTICAL_RETAIL'],
    [bMain, 'BU-LAB', 'Optical Surfacing Workshop', 'OPTICAL_WORKSHOP'],
    [bNorth, 'BU-N-SURG', 'North Surgical Services', 'CLINICAL'],
    [bWest, 'BU-W-OPT', 'Westside Optical & Pharmacy', 'OPTICAL_RETAIL'],
  ] as const;
  for (const [bId, code, name, uType] of busUnits) {
    execute(
      `INSERT INTO business_units (id, organization_id, branch_id, code, name, unit_type, status) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      [newId('bu'), organizationId, bId, code, name, uType],
    );
  }

  // 3. Warehouses & Zones/Locations
  const whMainMed = newId('wh');
  const whMainPhm = newId('wh');
  const whMainOpt = newId('wh');
  const whMainLab = newId('wh');
  const whNorthSurg = newId('wh');
  const whWestPhm = newId('wh');

  const warehouses = [
    [whMainMed, bMain, 'HO-MED', 'Central Medical & Surgical Store', 'MEDICAL_STORE', 'Marcus Vance'],
    [whMainPhm, bMain, 'HO-PHM', 'Main Eye Pharmacy Store', 'PHARMACY', 'Dr. Nadia Kapoor'],
    [whMainOpt, bMain, 'HO-OPT', 'Flagship Optical Dispensary', 'OPTICAL_SHOP', 'Julian Vance'],
    [whMainLab, bMain, 'HO-LAB', 'Central Optical Workshop Store', 'WORKSHOP', 'Henrik Lindqvist'],
    [whNorthSurg, bNorth, 'NV-SURG', 'North Surgical & IOL Store', 'SURGICAL_STORE', 'Sarah Okafor'],
    [whWestPhm, bWest, 'WE-PHM', 'Westside Pharmacy & Optical Store', 'PHARMACY', 'David Chen'],
  ] as const;

  for (const [id, bId, code, name, wType, mgr] of warehouses) {
    execute(
      `INSERT INTO warehouses (id, organization_id, branch_id, code, name, warehouse_type, manager_name, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      [id, organizationId, bId, code, name, wType, mgr],
    );
    const zAmbient = newId('zn');
    const zCold = newId('zn');
    execute(
      `INSERT INTO warehouse_zones (id, warehouse_id, code, name, temp_control) VALUES (?, ?, 'Z-AMB', 'Ambient Rack Zone', '15-25C')`,
      [zAmbient, id],
    );
    execute(
      `INSERT INTO warehouse_zones (id, warehouse_id, code, name, temp_control) VALUES (?, ?, 'Z-COLD', 'Cold Chain Vault', '2-8C')`,
      [zCold, id],
    );
    execute(
      `INSERT INTO warehouse_locations (id, warehouse_id, zone_id, rack, shelf, bin, code) VALUES (?, ?, ?, 'R01', 'S01', 'B01', 'Z-AMB-R01-S01-B01')`,
      [newId('loc'), id, zAmbient],
    );
    execute(
      `INSERT INTO warehouse_locations (id, warehouse_id, zone_id, rack, shelf, bin, code) VALUES (?, ?, ?, 'C01', 'S01', 'B01', 'Z-COLD-C01-S01-B01')`,
      [newId('loc'), id, zCold],
    );
  }

  // 4. UOMs & Categories
  const uoms = [
    ['BOX', 'Box'],
    ['VIAL', 'Vial / Bottle'],
    ['UNIT', 'Single Unit'],
    ['PAIR', 'Pair'],
    ['SYR', 'Prefilled Syringe'],
    ['PACK', 'Sterile Pack'],
  ];
  for (const [code, name] of uoms) {
    execute(
      `INSERT INTO units_of_measure (id, organization_id, code, name) VALUES (?, ?, ?, ?)`,
      [newId('uom'), organizationId, code, name],
    );
  }

  const catIds: Record<string, string> = {};
  const categories = [
    ['CAT-IOL', 'Intraocular Lenses (IOLs)', 'SURGICAL_IOL'],
    ['CAT-PHM', 'Ophthalmic Pharmaceuticals', 'PHARMACEUTICAL'],
    ['CAT-SURG', 'Eye Surgery Consumables', 'CONSUMABLE'],
    ['CAT-FRM', 'Optical Frames', 'OPTICAL_FRAME'],
    ['CAT-LENS', 'Optical Prescription Lenses', 'OPTICAL_LENS'],
    ['CAT-CL', 'Contact Lenses', 'OPTICAL_CONTACT'],
    ['CAT-WKS', 'Optical Workshop Materials', 'WORKSHOP_RAW'],
  ];
  for (const [code, name, domain] of categories) {
    const id = newId('cat');
    catIds[code] = id;
    execute(
      `INSERT INTO product_categories (id, organization_id, code, name, domain) VALUES (?, ?, ?, ?, ?)`,
      [id, organizationId, code, name, domain],
    );
  }
  backfillDefaultCategoryRanges(organizationId);

  // 5. Suppliers
  const supAlcon = newId('sup');
  const supZeiss = newId('sup');
  const supSanten = newId('sup');
  const supEssilor = newId('sup');

  execute(
    `INSERT INTO suppliers (id, organization_id, code, name, contact_person, email, phone, payment_terms, rating, status)
     VALUES (?, ?, 'SUP-ALC', 'Alcon Ophthalmic Surgical', 'Rebecca Lin', 'orders@alcon-partner.example', '+1-800-555-2010', 'NET_30', 4.9, 'ACTIVE')`,
    [supAlcon, organizationId],
  );
  execute(
    `INSERT INTO suppliers (id, organization_id, code, name, contact_person, email, phone, payment_terms, rating, status)
     VALUES (?, ?, 'SUP-ZEI', 'Zeiss MedTech Ophthalmology', 'Lukas Weber', 'supply@zeiss-med.example', '+1-800-555-2020', 'NET_45', 4.8, 'ACTIVE')`,
    [supZeiss, organizationId],
  );
  execute(
    `INSERT INTO suppliers (id, organization_id, code, name, contact_person, email, phone, payment_terms, rating, status)
     VALUES (?, ?, 'SUP-SAN', 'Santen Eye Pharma Distribution', 'Kenji Sato', 'pharma@santen-dist.example', '+1-800-555-2030', 'NET_30', 4.7, 'ACTIVE')`,
    [supSanten, organizationId],
  );
  execute(
    `INSERT INTO suppliers (id, organization_id, code, name, contact_person, email, phone, payment_terms, rating, status)
     VALUES (?, ?, 'SUP-ESS', 'EssilorLuxottica Optical Supply', 'Claire Moreau', 'optical@essilor-supply.example', '+1-800-555-2040', 'NET_30', 4.8, 'ACTIVE')`,
    [supEssilor, organizationId],
  );

  // 6. Ophthalmic Products
  const prodData = [
    {
      key: 'IOL21',
      cat: 'CAT-IOL',
      code: 'IOL-ACRY-210',
      sku: 'IOL-SN60-210',
      barcode: '890110021001',
      name: 'Hydrophobic Acrylic Foldable IOL +21.0D',
      generic: 'AcrySof IQ Aspheric Monofocal IOL',
      mfg: 'Alcon',
      brand: 'AcrySof IQ',
      pUom: 'UNIT',
      iUom: 'UNIT',
      conv: 1,
      reorder: 15,
      max: 120,
      batch: 1,
      expiry: 1,
      serial: 1,
      cond: '15-25C Dry Sterile',
      cost: 95.0,
      price: 195.0,
      opt: null,
    },
    {
      key: 'IOL22',
      cat: 'CAT-IOL',
      code: 'IOL-TORIC-220',
      sku: 'IOL-TOR-220',
      barcode: '890110022002',
      name: 'Toric Aspheric IOL +22.0D (1.50D Cyl)',
      generic: 'Toric Foldable Intraocular Lens',
      mfg: 'Zeiss',
      brand: 'AT TORBI',
      pUom: 'UNIT',
      iUom: 'UNIT',
      conv: 1,
      reorder: 10,
      max: 80,
      batch: 1,
      expiry: 1,
      serial: 1,
      cond: '15-25C Dry Sterile',
      cost: 165.0,
      price: 340.0,
      opt: null,
    },
    {
      key: 'OVD',
      cat: 'CAT-SURG',
      code: 'OVD-NAHA-14',
      sku: 'SURG-OVD-14',
      barcode: '890110031003',
      name: 'Viscoelastic Sodium Hyaluronate 1.4% (0.85mL)',
      generic: 'Cohesive Ophthalmic Viscoelastic Device',
      mfg: 'Zeiss',
      brand: 'Healon GV',
      pUom: 'SYR',
      iUom: 'SYR',
      conv: 1,
      reorder: 25,
      max: 200,
      batch: 1,
      expiry: 1,
      serial: 0,
      cond: '2-8C Refrigerated',
      cost: 28.0,
      price: 62.0,
      opt: null,
    },
    {
      key: 'KNIFE',
      cat: 'CAT-SURG',
      code: 'KNIFE-275',
      sku: 'SURG-SLIT-275',
      barcode: '890110032004',
      name: '2.75mm Angled Phaco Slit Knife (Sterile)',
      generic: 'Ophthalmic Microsurgical Keratome',
      mfg: 'Alcon',
      brand: 'ClearCut',
      pUom: 'BOX',
      iUom: 'UNIT',
      conv: 6,
      reorder: 30,
      max: 300,
      batch: 1,
      expiry: 1,
      serial: 0,
      cond: 'Ambient Sterile',
      cost: 11.5,
      price: 25.0,
      opt: null,
    },
    {
      key: 'SUTURE',
      cat: 'CAT-SURG',
      code: 'SUT-10-0-NYL',
      sku: 'SURG-SUT-100',
      barcode: '890110033005',
      name: '10-0 Monofilament Nylon Microsurgical Suture',
      generic: 'Ophthalmic Corneal Suture 30cm',
      mfg: 'Alcon',
      brand: 'Ethilon Ophthalmic',
      pUom: 'BOX',
      iUom: 'UNIT',
      conv: 12,
      reorder: 20,
      max: 200,
      batch: 1,
      expiry: 1,
      serial: 0,
      cond: 'Ambient Sterile',
      cost: 14.0,
      price: 30.0,
      opt: null,
    },
    {
      key: 'MOXI',
      cat: 'CAT-PHM',
      code: 'PHM-MOXI-05',
      sku: 'RX-MOXI-5ML',
      barcode: '890220010001',
      name: 'Moxifloxacin 0.5% Ophthalmic Solution (5mL)',
      generic: 'Moxifloxacin Hydrochloride Eye Drops',
      mfg: 'Alcon',
      brand: 'Vigamox',
      pUom: 'VIAL',
      iUom: 'VIAL',
      conv: 1,
      reorder: 40,
      max: 400,
      batch: 1,
      expiry: 1,
      serial: 0,
      cond: '15-25C',
      cost: 6.5,
      price: 18.0,
      opt: null,
    },
    {
      key: 'LATAN',
      cat: 'CAT-PHM',
      code: 'PHM-LAT-005',
      sku: 'RX-LATAN-25',
      barcode: '890220020002',
      name: 'Latanoprost 0.005% Eye Drops (2.5mL)',
      generic: 'Prostaglandin Analog Antiglaucoma Drops',
      mfg: 'Santen',
      brand: 'Xalatan',
      pUom: 'VIAL',
      iUom: 'VIAL',
      conv: 1,
      reorder: 30,
      max: 300,
      batch: 1,
      expiry: 1,
      serial: 0,
      cond: '2-8C Refrigerated Unopened',
      cost: 11.0,
      price: 29.0,
      opt: null,
    },
    {
      key: 'PRED',
      cat: 'CAT-PHM',
      code: 'PHM-PRED-10',
      sku: 'RX-PRED-5ML',
      barcode: '890220030003',
      name: 'Prednisolone Acetate 1% Ophthalmic Suspension',
      generic: 'Corticosteroid Anti-inflammatory Drops',
      mfg: 'Santen',
      brand: 'Pred Forte',
      pUom: 'VIAL',
      iUom: 'VIAL',
      conv: 1,
      reorder: 35,
      max: 350,
      batch: 1,
      expiry: 1,
      serial: 0,
      cond: '15-25C',
      cost: 5.2,
      price: 15.5,
      opt: null,
    },
    {
      key: 'FRM_TI',
      cat: 'CAT-FRM',
      code: 'FRM-SIL-5118',
      sku: 'OPT-FRM-TI01',
      barcode: '890330010001',
      name: 'Titanium Rimless Frame — Aura 51-18-140',
      generic: 'Lightweight Beta-Titanium Optical Frame',
      mfg: 'EssilorLuxottica',
      brand: 'Silhouette',
      pUom: 'UNIT',
      iUom: 'UNIT',
      conv: 1,
      reorder: 8,
      max: 60,
      batch: 0,
      expiry: 0,
      serial: 0,
      cond: 'Ambient Display',
      cost: 82.0,
      price: 220.0,
      opt: JSON.stringify({ model: 'Aura 5515', material: 'Titanium', color: 'Brushed Silver', size: '51-18-140', shape: 'Rimless Rectangular' }),
    },
    {
      key: 'FRM_AC',
      cat: 'CAT-FRM',
      code: 'FRM-MIL-5217',
      sku: 'OPT-FRM-AC02',
      barcode: '890330020002',
      name: 'Acetate Classic Frame — Milano Tortoise 52-17-145',
      generic: 'Full-Rim Mazzucchelli Acetate Frame',
      mfg: 'EssilorLuxottica',
      brand: 'Ray-Vision',
      pUom: 'UNIT',
      iUom: 'UNIT',
      conv: 1,
      reorder: 10,
      max: 80,
      batch: 0,
      expiry: 0,
      serial: 0,
      cond: 'Ambient Display',
      cost: 48.0,
      price: 145.0,
      opt: JSON.stringify({ model: 'Milano RV-204', material: 'Acetate', color: 'Havana Tortoise', size: '52-17-145', shape: 'Pantos' }),
    },
    {
      key: 'LENS_SV',
      cat: 'CAT-LENS',
      code: 'LNS-SV167-AR',
      sku: 'OPT-LNS-SV167',
      barcode: '890440010001',
      name: 'Single Vision 1.67 High-Index AR Lens (Pair)',
      generic: 'Uncut Aspheric Hydrophobic AR Coated Blank',
      mfg: 'EssilorLuxottica',
      brand: 'Crizal Sapphire',
      pUom: 'PAIR',
      iUom: 'PAIR',
      conv: 1,
      reorder: 15,
      max: 150,
      batch: 0,
      expiry: 0,
      serial: 0,
      cond: 'Clean Optical Storage',
      cost: 34.0,
      price: 120.0,
      opt: JSON.stringify({ lensType: 'Single Vision', material: 'MR-10', index: '1.67', coating: 'Crizal AR + UV400', tint: 'Clear', powerRange: '-10.00 to +6.00' }),
    },
    {
      key: 'LENS_PROG',
      cat: 'CAT-LENS',
      code: 'LNS-PRG160-PH',
      sku: 'OPT-LNS-PRG160',
      barcode: '890440020002',
      name: 'Progressive Freeform 1.60 Photochromic Lens (Pair)',
      generic: 'Digital Multifocal Transitions Gen-S Blank',
      mfg: 'Zeiss',
      brand: 'Varilux X',
      pUom: 'PAIR',
      iUom: 'PAIR',
      conv: 1,
      reorder: 10,
      max: 100,
      batch: 0,
      expiry: 0,
      serial: 0,
      cond: 'Clean Optical Storage',
      cost: 78.0,
      price: 265.0,
      opt: JSON.stringify({ lensType: 'Progressive', material: 'MR-8', index: '1.60', coating: 'Anti-Reflective + Blue Filter', tint: 'Photochromic Grey', powerRange: '-8.00 to +5.00 ADD +3.50' }),
    },
    {
      key: 'CL_DAILY',
      cat: 'CAT-CL',
      code: 'CL-DAILIES-30',
      sku: 'OPT-CL-D30',
      barcode: '890440030003',
      name: 'Silicone Hydrogel Daily Contact Lens (Box/30)',
      generic: 'Dailies Total1 Water Gradient',
      mfg: 'Alcon',
      brand: 'Dailies Total1',
      pUom: 'BOX',
      iUom: 'BOX',
      conv: 1,
      reorder: 20,
      max: 200,
      batch: 1,
      expiry: 1,
      serial: 0,
      cond: '15-25C',
      cost: 22.0,
      price: 48.0,
      opt: null,
    },
    {
      key: 'WKS_PAD',
      cat: 'CAT-WKS',
      code: 'WKS-EDG-PAD',
      sku: 'WKS-PAD-100',
      barcode: '890550010001',
      name: 'Hydrophobic Lens Edging Blocking Pads (Pack/100)',
      generic: 'Workshop CNC Edger Adhesion Pads',
      mfg: 'EssilorLuxottica',
      brand: '3M Leap',
      pUom: 'PACK',
      iUom: 'PACK',
      conv: 1,
      reorder: 5,
      max: 50,
      batch: 0,
      expiry: 0,
      serial: 0,
      cond: 'Workshop Dry',
      cost: 18.0,
      price: 0,
      opt: null,
    },
  ];

  const prodIds: Record<string, string> = {};
  for (const p of prodData) {
    const id = newId('prd');
    prodIds[p.key] = id;
    execute(
      `INSERT INTO products (id, organization_id, category_id, product_code, sku, barcode, name, generic_name, manufacturer, brand, purchase_uom, issue_uom, conversion_factor, reorder_level, max_stock, batch_tracked, expiry_tracked, serial_tracked, storage_condition, standard_cost, selling_price, optical_attributes_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
      [
        id,
        organizationId,
        catIds[p.cat],
        p.code,
        p.sku,
        p.barcode,
        p.name,
        p.generic,
        p.mfg,
        p.brand,
        p.pUom,
        p.iUom,
        p.conv,
        p.reorder,
        p.max,
        p.batch,
        p.expiry,
        p.serial,
        p.cond,
        p.cost,
        p.price,
        p.opt,
        created,
      ],
    );
  }

  // 7. Chart of Accounts
  const coaEntries = [
    ['1100', 'Cash on Hand — Main & Branch Tills', 'ASSET'],
    ['1120', 'Operating Bank Account', 'ASSET'],
    ['1200', 'Accounts Receivable — Optical & Patient', 'ASSET'],
    ['1300', 'Medical & Surgical Inventory', 'ASSET'],
    ['1310', 'Pharmacy Drug Inventory', 'ASSET'],
    ['1320', 'Optical & Workshop Inventory', 'ASSET'],
    ['1330', 'Clinical Department Sub-Store Inventory', 'ASSET'],
    ['2100', 'Accounts Payable — Medical Suppliers', 'LIABILITY'],
    ['3100', 'Hospital Capital & Retained Surplus', 'EQUITY'],
    ['4100', 'Ophthalmic Pharmacy Revenue', 'REVENUE'],
    ['4200', 'Optical Dispensary Revenue', 'REVENUE'],
    ['5100', 'Cost of Goods Sold — Pharmacy & Optical', 'EXPENSE'],
    ['5200', 'Clinical & Surgical Dept Consumption', 'EXPENSE'],
    ['5300', 'Workshop Production & Scrap Expense', 'EXPENSE'],
    ['5400', 'Inventory Shrinkage & Expiry Write-Off', 'EXPENSE'],
  ] as const;

  const coaIds: Record<string, string> = {};
  for (const [code, name, aType] of coaEntries) {
    const id = newId('coa');
    coaIds[code] = id;
    execute(
      `INSERT INTO chart_of_accounts (id, organization_id, code, name, account_type) VALUES (?, ?, ?, ?, ?)`,
      [id, organizationId, code, name, aType],
    );
  }

  // 8. Seed Initial Batches & Stock Balances across Warehouses + Opening Stock Ledger
  const seedStock = [
    { wh: whMainMed, br: bMain, prod: 'IOL21', batch: 'IOL-26A-01', exp: '2028-06-30', qty: 45, cost: 95.0 },
    { wh: whMainMed, br: bMain, prod: 'IOL22', batch: 'TOR-26B-14', exp: '2028-09-30', qty: 24, cost: 165.0 },
    { wh: whMainMed, br: bMain, prod: 'OVD', batch: 'OVD-26C-09', exp: '2027-04-15', qty: 60, cost: 28.0 },
    { wh: whMainMed, br: bMain, prod: 'KNIFE', batch: 'KNF-26D-02', exp: '2029-01-31', qty: 120, cost: 11.5 },
    { wh: whMainMed, br: bMain, prod: 'SUTURE', batch: 'SUT-26A-88', exp: '2028-11-30', qty: 90, cost: 14.0 },
    { wh: whNorthSurg, br: bNorth, prod: 'IOL21', batch: 'IOL-26N-05', exp: '2028-05-31', qty: 12, cost: 95.0 }, // Low stock alert (< 15)
    { wh: whNorthSurg, br: bNorth, prod: 'OVD', batch: 'OVD-26N-03', exp: '2027-03-01', qty: 18, cost: 28.0 }, // Low stock (< 25)
    { wh: whMainPhm, br: bMain, prod: 'MOXI', batch: 'MOX-26A-11', exp: '2027-02-28', qty: 80, cost: 6.5 },
    { wh: whMainPhm, br: bMain, prod: 'MOXI', batch: 'MOX-26B-22', exp: '2028-08-31', qty: 140, cost: 6.5 },
    // Latanoprost: 1 expired batch (blocked by FEFO), 1 near-expiry batch (FEFO picks first!), 1 later batch
    { wh: whMainPhm, br: bMain, prod: 'LATAN', batch: 'LAT-EXP-2025', exp: '2025-11-30', qty: 6, cost: 11.0 },
    { wh: whMainPhm, br: bMain, prod: 'LATAN', batch: 'LAT-27A-01', exp: '2027-01-20', qty: 25, cost: 11.0 },
    { wh: whMainPhm, br: bMain, prod: 'LATAN', batch: 'LAT-28A-02', exp: '2028-04-30', qty: 65, cost: 11.0 },
    { wh: whMainPhm, br: bMain, prod: 'PRED', batch: 'PRD-26C-04', exp: '2027-10-31', qty: 110, cost: 5.2 },
    { wh: whWestPhm, br: bWest, prod: 'MOXI', batch: 'MOX-26W-01', exp: '2027-12-31', qty: 48, cost: 6.5 },
    { wh: whMainOpt, br: bMain, prod: 'FRM_TI', batch: 'NON-BATCH', exp: null, qty: 22, cost: 82.0 },
    { wh: whMainOpt, br: bMain, prod: 'FRM_AC', batch: 'NON-BATCH', exp: null, qty: 34, cost: 48.0 },
    { wh: whMainOpt, br: bMain, prod: 'LENS_SV', batch: 'NON-BATCH', exp: null, qty: 40, cost: 34.0 },
    { wh: whMainOpt, br: bMain, prod: 'LENS_PROG', batch: 'NON-BATCH', exp: null, qty: 18, cost: 78.0 },
    { wh: whMainOpt, br: bMain, prod: 'CL_DAILY', batch: 'CL-27A-09', exp: '2027-09-30', qty: 45, cost: 22.0 },
    { wh: whMainLab, br: bMain, prod: 'LENS_SV', batch: 'NON-BATCH', exp: null, qty: 55, cost: 34.0 },
    { wh: whMainLab, br: bMain, prod: 'LENS_PROG', batch: 'NON-BATCH', exp: null, qty: 28, cost: 78.0 },
    { wh: whMainLab, br: bMain, prod: 'FRM_TI', batch: 'NON-BATCH', exp: null, qty: 10, cost: 82.0 },
    { wh: whMainLab, br: bMain, prod: 'WKS_PAD', batch: 'NON-BATCH', exp: null, qty: 16, cost: 18.0 },
  ];

  let totalInventoryVal = 0;
  const txId = newId('stx');
  execute(
    `INSERT INTO stock_transactions (id, organization_id, branch_id, warehouse_id, tx_number, tx_type, reference_type, notes, posted_by, posted_at)
     VALUES (?, ?, ?, ?, ?, 'OPENING_BALANCE', 'SYSTEM_SEED', 'Opening ophthalmology hospital inventory initialization', ?, ?)`,
    [txId, organizationId, bMain, whMainMed, nextDocNumber(organizationId, bMain, 'STK'), adminUserId, created],
  );

  const aggByWhProd = new Map<string, { wh: string; br: string; prodId: string; qty: number; cost: number }>();

  for (const s of seedStock) {
    const prodId = prodIds[s.prod];
    const batchId = newId('bat');
    execute(
      `INSERT INTO product_batches (id, organization_id, branch_id, warehouse_id, product_id, location_code, batch_number, expiry_date, qty_on_hand, qty_reserved, unit_cost, received_at)
       VALUES (?, ?, ?, ?, ?, 'Z-AMB-R01-S01-B01', ?, ?, ?, 0, ?, ?)`,
      [batchId, organizationId, s.br, s.wh, prodId, s.batch, s.exp, s.qty, s.cost, created],
    );

    const key = `${s.wh}::${prodId}`;
    const existing = aggByWhProd.get(key);
    if (existing) {
      existing.qty += s.qty;
    } else {
      aggByWhProd.set(key, { wh: s.wh, br: s.br, prodId, qty: s.qty, cost: s.cost });
    }

    const lineVal = s.qty * s.cost;
    totalInventoryVal += lineVal;
    execute(
      `INSERT INTO stock_transaction_items (id, transaction_id, product_id, batch_id, batch_number, qty_delta, unit_cost, total_value)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [newId('stxi'), txId, prodId, batchId, s.batch, s.qty, s.cost, lineVal],
    );
  }

  for (const item of aggByWhProd.values()) {
    execute(
      `INSERT INTO stock_balances (id, organization_id, branch_id, warehouse_id, product_id, qty_on_hand, qty_reserved, qty_in_transit, avg_unit_cost, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
      [newId('sb'), organizationId, item.br, item.wh, item.prodId, item.qty, item.cost, created],
    );
  }

  // Opening Balanced Journal Entry
  const jeId = newId('je');
  execute(
    `INSERT INTO journal_entries (id, organization_id, branch_id, entry_number, source_module, description, posted_by, posted_at)
     VALUES (?, ?, ?, ?, 'OPENING', 'Opening Inventory & Working Capital Balance', ?, ?)`,
    [jeId, organizationId, bMain, nextDocNumber(organizationId, bMain, 'JE'), adminUserId, created],
  );
  execute(
    `INSERT INTO journal_entry_lines (id, journal_entry_id, account_id, debit, credit, memo) VALUES (?, ?, ?, ?, 0, 'Opening Inventory Valuation')`,
    [newId('jel'), jeId, coaIds['1300'], Number(totalInventoryVal.toFixed(2))],
  );
  execute(
    `INSERT INTO journal_entry_lines (id, journal_entry_id, account_id, debit, credit, memo) VALUES (?, ?, ?, 50000, 0, 'Opening Operating Bank Capital')`,
    [newId('jel'), jeId, coaIds['1120']],
  );
  execute(
    `INSERT INTO journal_entry_lines (id, journal_entry_id, account_id, debit, credit, memo) VALUES (?, ?, ?, 0, ?, 'Opening Hospital Equity')`,
    [newId('jel'), jeId, coaIds['3100'], Number((totalInventoryVal + 50000).toFixed(2))],
  );

  // 9. Sample Approval Workflows
  execute(
    `INSERT INTO approval_workflows (id, organization_id, name, transaction_type, approval_mode, min_amount, stages_json, is_active)
     VALUES (?, ?, 'High-Value Purchase Order Approval', 'PURCHASE_ORDER', 'SEQUENTIAL', 2000, ?, 1)`,
    [
      newId('wf'),
      organizationId,
      JSON.stringify([
        { stage: 1, roleCode: 'SUPPLY_CHAIN_MGR', label: 'Supply Chain Review' },
        { stage: 2, roleCode: 'FINANCE_MANAGER', label: 'Finance Budget Sign-Off' },
      ]),
    ],
  );
  execute(
    `INSERT INTO approval_workflows (id, organization_id, name, transaction_type, approval_mode, min_amount, stages_json, is_active)
     VALUES (?, ?, 'Inter-Branch Stock Transfer Approval', 'WAREHOUSE_TRANSFER', 'SEQUENTIAL', 0, ?, 1)`,
    [
      newId('wf'),
      organizationId,
      JSON.stringify([{ stage: 1, roleCode: 'BRANCH_MANAGER', label: 'Receiving & Dispatch Authorization' }]),
    ],
  );

  // 10. Sample Purchase Order (ISSUED, ready for receiving) & Optical Customer + Prescription + Workshop Job
  const poId = newId('po');
  const poNum = nextDocNumber(organizationId, bMain, 'PO');
  execute(
    `INSERT INTO purchase_orders (id, organization_id, branch_id, warehouse_id, supplier_id, po_number, status, total_amount, expected_date, notes, created_by, approved_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'ISSUED', 3510.00, '2026-12-28', 'Q4 Cataract IOL & Viscoelastic replenishment', ?, ?, ?)`,
    [poId, organizationId, bMain, whMainMed, supAlcon, poNum, adminUserId, adminUserId, created],
  );
  execute(
    `INSERT INTO purchase_order_items (id, purchase_order_id, product_id, qty_ordered, qty_received, unit_price) VALUES (?, ?, ?, 20, 0, 95.0)`,
    [newId('poi'), poId, prodIds['IOL21']],
  );
  execute(
    `INSERT INTO purchase_order_items (id, purchase_order_id, product_id, qty_ordered, qty_received, unit_price) VALUES (?, ?, ?, 30, 0, 28.0)`,
    [newId('poi'), poId, prodIds['OVD']],
  );
  execute(
    `INSERT INTO purchase_order_items (id, purchase_order_id, product_id, qty_ordered, qty_received, unit_price) VALUES (?, ?, ?, 60, 0, 12.8333)`,
    [newId('poi'), poId, prodIds['KNIFE']],
  );

  // Sample Optical Customer, Prescription, Order & Workshop Job
  const custId = newId('cust');
  execute(
    `INSERT INTO optical_customers (id, organization_id, branch_id, patient_mrn, full_name, phone, email, created_at)
     VALUES (?, ?, ?, 'MRN-2026-8841', 'Arthur Pendelton', '+1-555-0194', 'arthur.p@example.com', ?)`,
    [custId, organizationId, bMain, created],
  );
  const rxId = newId('rx');
  execute(
    `INSERT INTO optical_prescriptions (id, organization_id, customer_id, prescribed_by, rx_date, binocular_pd, monocular_pd_od, monocular_pd_os, segment_height, fitting_height, frame_a, frame_b, frame_dbl, eyes_json, created_at)
     VALUES (?, ?, ?, 'Dr. Clara Mensah, MD', '2026-12-14', 64.0, 32.0, 32.0, 18.0, 21.0, 51.0, 36.0, 18.0, ?, ?)`,
    [
      rxId,
      organizationId,
      custId,
      JSON.stringify({
        od: { sph: '-2.25', cyl: '-0.75', axis: '095', add: '+2.00', prism: '0.5', base: 'IN' },
        os: { sph: '-2.50', cyl: '-0.50', axis: '085', add: '+2.00', prism: '0.0', base: 'NONE' },
      }),
      created,
    ],
  );

  const ordId = newId('optord');
  const ordNum = nextDocNumber(organizationId, bMain, 'OPT');
  execute(
    `INSERT INTO optical_orders (id, organization_id, branch_id, warehouse_id, customer_id, prescription_id, order_number, frame_product_id, lens_product_id, qty, discount_amount, total_amount, paid_amount, payment_status, status, warranty_months, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 485.00, 250.00, 'PARTIAL', 'IN_WORKSHOP', 12, ?, ?)`,
    [ordId, organizationId, bMain, whMainOpt, custId, rxId, ordNum, prodIds['FRM_TI'], prodIds['LENS_PROG'], adminUserId, created],
  );
  execute(
    `INSERT INTO optical_payments (id, organization_id, branch_id, order_id, amount, payment_method, received_by, paid_at)
     VALUES (?, ?, ?, ?, 250.00, 'CARD', ?, ?)`,
    [newId('opay'), organizationId, bMain, ordId, adminUserId, created],
  );

  execute(
    `INSERT INTO workshop_jobs (id, organization_id, branch_id, warehouse_id, optical_order_id, job_number, job_type, priority, technician_name, stage, frame_product_id, lens_product_id, materials_issued, production_cost, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'CUSTOM_RX', 'HIGH', 'Henrik Lindqvist', 'CUTTING_AND_EDGING', ?, ?, 0, 0, ?, ?)`,
    [newId('job'), organizationId, bMain, whMainLab, ordId, nextDocNumber(organizationId, bMain, 'WKS'), prodIds['FRM_TI'], prodIds['LENS_PROG'], adminUserId, created],
  );

  // Sample Inter-Warehouse Transfer (IN_TRANSIT from HO-MED to NV-SURG)
  const trId = newId('trf');
  execute(
    `INSERT INTO warehouse_transfers (id, organization_id, transfer_number, from_branch_id, from_warehouse_id, to_branch_id, to_warehouse_id, status, notes, requested_by, approved_by, dispatched_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'IN_TRANSIT', 'Urgent cataract IOL replenishment for North Surgical Center', ?, ?, ?, ?)`,
    [trId, organizationId, nextDocNumber(organizationId, bMain, 'TRF'), bMain, whMainMed, bNorth, whNorthSurg, adminUserId, adminUserId, created, created],
  );
  execute(
    `INSERT INTO warehouse_transfer_items (id, transfer_id, product_id, qty_requested, qty_dispatched, qty_received, qty_damaged, unit_cost)
     VALUES (?, ?, ?, 5, 5, 0, 0, 95.0)`,
    [newId('trfi'), trId, prodIds['IOL21']],
  );
  execute(
    `UPDATE stock_balances SET qty_in_transit = qty_in_transit + 5 WHERE warehouse_id = ? AND product_id = ?`,
    [whNorthSurg, prodIds['IOL21']],
  );

  // 11. Pharmacy Patients, Patient Cards & Ophthalmic Prescriptions
  seedPharmacyClinicalData(organizationId);
  // 12. Optical Shop, Catalog Specs, Pricing Rules, Technicians, Cash Registers & Warranties
  seedOpticalSuiteData(organizationId);
  // 13. Clinical Department Sub-Store Inventory, Batches, Min/Max, Ledger, Transfers & Adjustments
  seedDepartmentInventoryData(organizationId);
  // 14. Categorize all demo products into Medicine (1001-1999), Frames (2001-2999), Lenses (3001-3999), Housekeeping (4001-4999)
  ensureStandardDemoCategoriesAndCodes(organizationId);
}

export function seedPharmacyClinicalData(organizationId: string): void {
  // Ensure therapeutic categories & extra ophthalmic/general pharmacy items exist for rich POS catalog
  const paraCheck = queryOne<{ id: string }>(
    `SELECT id FROM products WHERE organization_id = ? AND sku = 'PHM-PARA-500'`,
    [organizationId],
  );
  if (!paraCheck) {
    const now = nowIso();
    const extraCats = [
      ['CAT-PHM-ANLG', 'Analgesics', 'PHARMACEUTICAL'],
      ['CAT-PHM-ABX', 'Antibiotics', 'PHARMACEUTICAL'],
      ['CAT-PHM-VIT', 'Vitamins & Ocular Care', 'PHARMACEUTICAL'],
      ['CAT-PHM-GLAU', 'Glaucoma & Cardiac', 'PHARMACEUTICAL'],
    ] as const;
    const catMap: Record<string, string> = {};
    for (const [code, name, domain] of extraCats) {
      const existingCat = queryOne<{ id: string }>(
        `SELECT id FROM product_categories WHERE organization_id = ? AND code = ?`,
        [organizationId, code],
      );
      if (existingCat) {
        catMap[code] = existingCat.id;
      } else {
        const cid = newId('cat');
        catMap[code] = cid;
        execute(
          `INSERT INTO product_categories (id, organization_id, code, name, domain) VALUES (?, ?, ?, ?, ?)`,
          [cid, organizationId, code, name, domain],
        );
      }
    }

    const extraMeds = [
      {
        cat: 'CAT-PHM-ANLG',
        code: 'PHM-PND-500',
        sku: 'PHM-PARA-500',
        barcode: '890220040001',
        name: 'Paracetamol 500mg (Panadol)',
        generic: 'Acetaminophen 500mg Pain & Fever Relief',
        mfg: 'GSK',
        brand: 'Panadol',
        uom: 'PACK (20 TABS)',
        cost: 3.2,
        price: 8.5,
        batchPrefix: 'PAN',
        exp: '2028-05-31',
        qty: 95,
      },
      {
        cat: 'CAT-PHM-ABX',
        code: 'PHM-AMX-500',
        sku: 'PHM-AMOX-500',
        barcode: '890220040002',
        name: 'Amoxicillin 500mg Capsules',
        generic: 'Broad-Spectrum Penicillin Antibiotic (20 Caps)',
        mfg: 'Sandoz',
        brand: 'Amoxil',
        uom: 'PACK (20 CAPS)',
        cost: 6.4,
        price: 16.0,
        batchPrefix: 'AMX',
        exp: '2027-11-30',
        qty: 70,
      },
      {
        cat: 'CAT-PHM-VIT',
        code: 'PHM-VITC-1000',
        sku: 'PHM-VITC-OCU',
        barcode: '890220040003',
        name: 'Ocular Vitamin C + Lutein 1000mg',
        generic: 'Ascorbic Acid + Lutein Macular Support (30 Tabs)',
        mfg: 'Bausch & Lomb',
        brand: 'Ocuvite',
        uom: 'BOTTLE (30 TABS)',
        cost: 7.5,
        price: 19.5,
        batchPrefix: 'OCV',
        exp: '2028-03-31',
        qty: 54,
      },
      {
        cat: 'CAT-PHM-GLAU',
        code: 'PHM-TIMO-05',
        sku: 'PHM-TIMO-5ML',
        barcode: '890220040004',
        name: 'Timolol Maleate 0.5% Eye Drops',
        generic: 'Ophthalmic Beta-Blocker Solution (5 mL)',
        mfg: 'Alcon',
        brand: 'Timoptic',
        uom: 'VIAL (5 ML)',
        cost: 4.8,
        price: 14.0,
        batchPrefix: 'TIM',
        exp: '2027-09-30',
        qty: 64,
      },
      {
        cat: 'CAT-PHM-VIT',
        code: 'PHM-TEARS-10',
        sku: 'PHM-TEARS-10ML',
        barcode: '890220040005',
        name: 'Sodium Hyaluronate 0.1% Tears',
        generic: 'Preservative-Free Lubricating Eye Drops (10 mL)',
        mfg: 'Santen',
        brand: 'Systane Ultra',
        uom: 'VIAL (10 ML)',
        cost: 5.5,
        price: 13.5,
        batchPrefix: 'SYS',
        exp: '2028-07-31',
        qty: 88,
      },
    ];

    const phmWarehouses = queryAll<{ id: string; branch_id: string; code: string }>(
      `SELECT id, branch_id, code FROM warehouses WHERE organization_id = ? AND warehouse_type = 'PHARMACY'`,
      [organizationId],
    );

    for (const m of extraMeds) {
      const existingProd = queryOne<{ id: string }>(
        `SELECT id FROM products WHERE organization_id = ? AND sku = ?`,
        [organizationId, m.sku],
      );
      const prodId = existingProd?.id || newId('prd');
      if (!existingProd) {
        execute(
          `INSERT INTO products (id, organization_id, category_id, product_code, sku, barcode, name, generic_name, manufacturer, brand, purchase_uom, issue_uom, conversion_factor, reorder_level, max_stock, batch_tracked, expiry_tracked, serial_tracked, storage_condition, standard_cost, selling_price, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 20, 250, 1, 1, 0, '15-25C', ?, ?, 'ACTIVE', ?)`,
          [prodId, organizationId, catMap[m.cat], m.code, m.sku, m.barcode, m.name, m.generic, m.mfg, m.brand, m.uom, m.uom, m.cost, m.price, now],
        );
      }

      for (const wh of phmWarehouses) {
        const hasBal = queryOne<{ id: string }>(
          `SELECT id FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
          [wh.id, prodId],
        );
        if (!hasBal) {
          const whQty = wh.code === 'HO-PHM' ? m.qty : Math.max(20, Math.round(m.qty * 0.5));
          const batchNum = `${m.batchPrefix}-27-${wh.code.slice(0, 2)}`;
          execute(
            `INSERT INTO product_batches (id, organization_id, branch_id, warehouse_id, product_id, location_code, batch_number, expiry_date, qty_on_hand, qty_reserved, unit_cost, received_at)
             VALUES (?, ?, ?, ?, ?, 'Z-PHM-R02-S01', ?, ?, ?, 0, ?, ?)`,
            [newId('bat'), organizationId, wh.branch_id, wh.id, prodId, batchNum, m.exp, whQty, m.cost, now],
          );
          execute(
            `INSERT INTO stock_balances (id, organization_id, branch_id, warehouse_id, product_id, qty_on_hand, qty_reserved, qty_in_transit, avg_unit_cost, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
            [newId('sb'), organizationId, wh.branch_id, wh.id, prodId, whQty, m.cost, now],
          );
        }
      }
    }
  }

  seedExtraPharmacyProducts(organizationId);

  const existingCount = queryOne<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM patients WHERE organization_id = ?`,
    [organizationId],
  );
  if ((existingCount?.cnt ?? 0) > 0) return;

  const branch = queryOne<{ id: string }>(
    `SELECT id FROM branches WHERE organization_id = ? ORDER BY is_head_office DESC, created_at ASC LIMIT 1`,
    [organizationId],
  );
  if (!branch) return;

  const moxi = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'RX-MOXI-5ML'`, [organizationId]);
  const latan = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'RX-LATAN-25'`, [organizationId]);
  const pred = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'RX-PRED-5ML'`, [organizationId]);
  const now = nowIso();

  const pArthur = newId('pat');
  const pMargaret = newId('pat');
  const pElena = newId('pat');

  execute(
    `INSERT INTO patients (id, organization_id, branch_id, mrn, card_barcode, full_name, phone, date_of_birth, allergies, insurance_provider, insurance_policy_no, credit_authorized, credit_limit, credit_balance, status, created_at)
     VALUES (?, ?, ?, 'MRN-2026-8841', 'CARD-8841', 'Arthur Pendelton', '+1-555-0194', '1958-04-12', 'None known', 'VisionCare Gold', 'POL-VC-9910', 1, 500, 0, 'ACTIVE', ?)`,
    [pArthur, organizationId, branch.id, now],
  );
  execute(
    `INSERT INTO patients (id, organization_id, branch_id, mrn, card_barcode, full_name, phone, date_of_birth, allergies, insurance_provider, insurance_policy_no, credit_authorized, credit_limit, credit_balance, status, created_at)
     VALUES (?, ?, ?, 'MRN-2026-1024', 'CARD-1024', 'Margaret Sterling', '+1-555-0245', '1964-11-03', 'Sulfonamides', 'Aetna Vision', 'POL-AE-4412', 1, 350, 0, 'ACTIVE', ?)`,
    [pMargaret, organizationId, branch.id, now],
  );
  execute(
    `INSERT INTO patients (id, organization_id, branch_id, mrn, card_barcode, full_name, phone, date_of_birth, allergies, insurance_provider, insurance_policy_no, credit_authorized, credit_limit, credit_balance, status, created_at)
     VALUES (?, ?, ?, 'MRN-2026-3310', 'CARD-3310', 'Elena Rostova', '+1-555-0381', '1979-07-22', 'Benzalkonium chloride sensitivity', 'Self-Pay', NULL, 0, 0, 0, 'ACTIVE', ?)`,
    [pElena, organizationId, branch.id, now],
  );

  if (moxi && pred) {
    const rx1 = newId('prx');
    execute(
      `INSERT INTO pharmacy_prescriptions (id, organization_id, branch_id, rx_number, patient_id, patient_name, patient_mrn, visit_type, prescriber_name, prescriber_license, prescriber_verified, prescribed_at, expires_at, status, notes, created_at)
       VALUES (?, ?, ?, ?, ?, 'Arthur Pendelton', 'MRN-2026-8841', 'OUTPATIENT', 'Dr. Clara Mensah, MD', 'MD-OPH-4410', 0, ?, '2027-06-30', 'PENDING', 'Post-cataract phacoemulsification regimen (OD)', ?)`,
      [rx1, organizationId, branch.id, nextDocNumber(organizationId, branch.id, 'PRX'), pArthur, now, now],
    );
    execute(
      `INSERT INTO pharmacy_prescription_items (id, prescription_id, product_id, eye_designation, dosage_instructions, qty_prescribed, qty_dispensed, validated)
       VALUES (?, ?, ?, 'OD', 'Instill 1 drop into right eye (OD) QID × 7 days', 2, 0, 0)`,
      [newId('prxi'), rx1, moxi.id],
    );
    execute(
      `INSERT INTO pharmacy_prescription_items (id, prescription_id, product_id, eye_designation, dosage_instructions, qty_prescribed, qty_dispensed, validated)
       VALUES (?, ?, ?, 'OD', 'Shake well; instill 1 drop OD Q2H tapering weekly × 28 days', 2, 0, 0)`,
      [newId('prxi'), rx1, pred.id],
    );
  }

  if (latan) {
    const rx2 = newId('prx');
    execute(
      `INSERT INTO pharmacy_prescriptions (id, organization_id, branch_id, rx_number, patient_id, patient_name, patient_mrn, visit_type, prescriber_name, prescriber_license, prescriber_verified, prescribed_at, expires_at, status, validated_by, validated_at, notes, created_at)
       VALUES (?, ?, ?, ?, ?, 'Margaret Sterling', 'MRN-2026-1024', 'OUTPATIENT', 'Dr. Aris Thorne, MD', 'MD-OPH-5120', 1, ?, '2027-06-30', 'VALIDATED', 'Dr. Nadia Kapoor', ?, 'Chronic open-angle glaucoma maintenance — keep unopened vials refrigerated', ?)`,
      [rx2, organizationId, branch.id, nextDocNumber(organizationId, branch.id, 'PRX'), pMargaret, now, now, now],
    );
    execute(
      `INSERT INTO pharmacy_prescription_items (id, prescription_id, product_id, eye_designation, dosage_instructions, qty_prescribed, qty_dispensed, validated)
       VALUES (?, ?, ?, 'OU', 'Instill 1 drop in both eyes (OU) once daily in the evening (QHS)', 2, 0, 1)`,
      [newId('prxi'), rx2, latan.id],
    );
  }

  if (moxi) {
    const rx3 = newId('prx');
    execute(
      `INSERT INTO pharmacy_prescriptions (id, organization_id, branch_id, rx_number, patient_id, patient_name, patient_mrn, visit_type, prescriber_name, prescriber_license, prescriber_verified, prescribed_at, expires_at, status, notes, created_at)
       VALUES (?, ?, ?, ?, ?, 'Elena Rostova', 'MRN-2026-3310', 'INPATIENT', 'Dr. Clara Mensah, MD', 'MD-OPH-4410', 0, ?, '2027-03-31', 'PENDING', 'Acute bacterial conjunctivitis (OS)', ?)`,
      [rx3, organizationId, branch.id, nextDocNumber(organizationId, branch.id, 'PRX'), pElena, now, now],
    );
    execute(
      `INSERT INTO pharmacy_prescription_items (id, prescription_id, product_id, eye_designation, dosage_instructions, qty_prescribed, qty_dispensed, validated)
       VALUES (?, ?, ?, 'OS', 'Instill 1 drop into left eye (OS) TID × 5 days', 1, 0, 0)`,
      [newId('prxi'), rx3, moxi.id],
    );
  }

  seedExtraPharmacyProducts(organizationId);
}

function seedExtraPharmacyProducts(organizationId: string): void {
  const exists = queryOne<{ id: string }>(
    `SELECT id FROM products WHERE organization_id = ? AND sku = 'PHM-ERY-OINT'`,
    [organizationId],
  );
  if (exists) return;

  const now = nowIso();
  const abxCat =
    queryOne<{ id: string }>(`SELECT id FROM product_categories WHERE organization_id = ? AND code = 'CAT-PHM-ABX'`, [organizationId]) ||
    queryOne<{ id: string }>(`SELECT id FROM product_categories WHERE organization_id = ? AND domain = 'PHARMACEUTICAL' LIMIT 1`, [organizationId]);
  const othCat =
    queryOne<{ id: string }>(`SELECT id FROM product_categories WHERE organization_id = ? AND code = 'CAT-PHM-ANLG'`, [organizationId]) ||
    abxCat;
  const eyeCat =
    queryOne<{ id: string }>(`SELECT id FROM product_categories WHERE organization_id = ? AND code = 'CAT-PHM-VIT'`, [organizationId]) ||
    abxCat;
  if (!abxCat || !othCat || !eyeCat) return;

  const extraMeds = [
    {
      catId: abxCat.id,
      code: 'PHM-CIP-500',
      sku: 'PHM-CIPRO-500',
      barcode: '890220040006',
      name: 'Ciprofloxacin 500mg Tablets',
      generic: 'Fluoroquinolone Antibiotic (10 Tabs)',
      mfg: 'Bayer',
      brand: 'Cipro',
      uom: 'PACK (10 TABS)',
      cost: 4.5,
      price: 12.5,
      batchPrefix: 'CIP',
      exp: '2028-04-30',
      qty: 60,
    },
    {
      catId: othCat.id,
      code: 'PHM-OMP-20',
      sku: 'PHM-OMEP-20',
      barcode: '890220040007',
      name: 'Omeprazole 20mg Capsules',
      generic: 'Gastro-Protective PPI (30 Caps)',
      mfg: 'AstraZeneca',
      brand: 'Prilosec',
      uom: 'PACK (30 CAPS)',
      cost: 5.2,
      price: 14.5,
      batchPrefix: 'OMP',
      exp: '2028-06-30',
      qty: 75,
    },
    {
      catId: othCat.id,
      code: 'PHM-MET-500',
      sku: 'PHM-METF-500',
      barcode: '890220040008',
      name: 'Metformin 500mg Tablets',
      generic: 'Diabetic Retinopathy Glycemic Care (30 Tabs)',
      mfg: 'Merck',
      brand: 'Glucophage',
      uom: 'PACK (30 TABS)',
      cost: 3.8,
      price: 10.0,
      batchPrefix: 'MET',
      exp: '2028-08-31',
      qty: 90,
    },
    {
      catId: eyeCat.id,
      code: 'PHM-ERY-35G',
      sku: 'PHM-ERY-OINT',
      barcode: '890220040009',
      name: 'Erythromycin 0.5% Eye Ointment',
      generic: 'Sterile Ophthalmic Antibiotic Ointment (3.5g)',
      mfg: 'Bausch & Lomb',
      brand: 'Ilotycin',
      uom: 'TUBE (3.5 G)',
      cost: 6.0,
      price: 18.0,
      batchPrefix: 'ERY',
      exp: '2027-12-31',
      qty: 48,
    },
  ];

  const phmWarehouses = queryAll<{ id: string; branch_id: string; code: string }>(
    `SELECT id, branch_id, code FROM warehouses WHERE organization_id = ? AND warehouse_type = 'PHARMACY'`,
    [organizationId],
  );

  for (const m of extraMeds) {
    const existingProd = queryOne<{ id: string }>(
      `SELECT id FROM products WHERE organization_id = ? AND sku = ?`,
      [organizationId, m.sku],
    );
    const prodId = existingProd?.id || newId('prd');
    if (!existingProd) {
      execute(
        `INSERT INTO products (id, organization_id, category_id, product_code, sku, barcode, name, generic_name, manufacturer, brand, purchase_uom, issue_uom, conversion_factor, reorder_level, max_stock, batch_tracked, expiry_tracked, serial_tracked, storage_condition, standard_cost, selling_price, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 20, 250, 1, 1, 0, '15-25C', ?, ?, 'ACTIVE', ?)`,
        [prodId, organizationId, m.catId, m.code, m.sku, m.barcode, m.name, m.generic, m.mfg, m.brand, m.uom, m.uom, m.cost, m.price, now],
      );
    }

    for (const wh of phmWarehouses) {
      const hasBal = queryOne<{ id: string }>(
        `SELECT id FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
        [wh.id, prodId],
      );
      if (!hasBal) {
        const whQty = wh.code === 'HO-PHM' ? m.qty : Math.max(20, Math.round(m.qty * 0.5));
        const batchNum = `${m.batchPrefix}-28-${wh.code.slice(0, 2)}`;
        execute(
          `INSERT INTO product_batches (id, organization_id, branch_id, warehouse_id, product_id, location_code, batch_number, expiry_date, qty_on_hand, qty_reserved, unit_cost, received_at)
           VALUES (?, ?, ?, ?, ?, 'Z-PHM-R02-S02', ?, ?, ?, 0, ?, ?)`,
          [newId('bat'), organizationId, wh.branch_id, wh.id, prodId, batchNum, m.exp, whQty, m.cost, now],
        );
        execute(
          `INSERT INTO stock_balances (id, organization_id, branch_id, warehouse_id, product_id, qty_on_hand, qty_reserved, qty_in_transit, avg_unit_cost, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
          [newId('sb'), organizationId, wh.branch_id, wh.id, prodId, whQty, m.cost, now],
        );
      }
    }
  }
}

function seedExtraOpticalProducts(organizationId: string): void {
  const extraOptCheck = queryOne<{ id: string }>(
    `SELECT id FROM products WHERE organization_id = ? AND sku = 'OPT-FRM-NV03'`,
    [organizationId],
  );
  if (extraOptCheck) return;

  const now = nowIso();
  const catFrm = queryOne<{ id: string }>(`SELECT id FROM product_categories WHERE organization_id = ? AND domain = 'OPTICAL_FRAME' LIMIT 1`, [organizationId]);
  let catSun = queryOne<{ id: string }>(`SELECT id FROM product_categories WHERE organization_id = ? AND domain = 'OPTICAL_SUNGLASSES' LIMIT 1`, [organizationId]);
  let catAcc = queryOne<{ id: string }>(`SELECT id FROM product_categories WHERE organization_id = ? AND domain = 'OPTICAL_ACCESSORIES' LIMIT 1`, [organizationId]);
  if (!catSun) {
    const id = newId('cat');
    execute(`INSERT INTO product_categories (id, organization_id, code, name, domain) VALUES (?, ?, 'CAT-SUN', 'Sunglasses & Polarized', 'OPTICAL_SUNGLASSES')`, [id, organizationId]);
    catSun = { id };
  }
  if (!catAcc) {
    const id = newId('cat');
    execute(`INSERT INTO product_categories (id, organization_id, code, name, domain) VALUES (?, ?, 'CAT-ACC', 'Optical Accessories & Care', 'OPTICAL_ACCESSORIES')`, [id, organizationId]);
    catAcc = { id };
  }

  const whMainOpt = queryOne<{ id: string; branch_id: string }>(`SELECT id, branch_id FROM warehouses WHERE organization_id = ? AND code = 'HO-OPT'`, [organizationId])
    || queryOne<{ id: string; branch_id: string }>(`SELECT id, branch_id FROM warehouses WHERE organization_id = ? AND warehouse_type = 'OPTICAL_SHOP' LIMIT 1`, [organizationId]);
  const whWest = queryOne<{ id: string; branch_id: string }>(`SELECT id, branch_id FROM warehouses WHERE organization_id = ? AND code = 'WE-PHM'`, [organizationId]);

  const extraOpticalItems = [
    {
      catId: catFrm?.id,
      code: 'FRM-OAK-5317',
      sku: 'OPT-FRM-NV03',
      barcode: '890330030003',
      name: 'Oakley OX8039 Navy Frame',
      generic: 'Lightweight O-Matter Matte Navy Frame 53-17-140',
      brand: 'Oakley',
      cost: 62,
      wholesale: 115,
      price: 165,
      qty: 20,
      frameSpec: { model: 'OX8039', type: 'FULL_RIM', shape: 'Rectangular', material: 'O-Matter', color: 'Navy Blue', tier: 'DESIGNER', size: '53-17-140' },
    },
    {
      catId: catFrm?.id,
      code: 'FRM-POL-5418',
      sku: 'OPT-FRM-MT04',
      barcode: '890330040004',
      name: 'Police VPLG39 Gunmetal Half-Rim',
      generic: 'Stainless Steel Half-Rim Optical Frame 54-18-142',
      brand: 'Police',
      cost: 54,
      wholesale: 98,
      price: 138,
      qty: 16,
      frameSpec: { model: 'VPLG39', type: 'HALF_RIM', shape: 'Rectangular', material: 'Stainless Steel', color: 'Gunmetal', tier: 'STANDARD', size: '54-18-142' },
    },
    {
      catId: catSun?.id,
      code: 'SUN-PRD-5318',
      sku: 'OPT-SUN-CAT02',
      barcode: '890660040004',
      name: 'Prada PR16WV Burgundy Cat-Eye Sun',
      generic: 'Polarized Gradient Cat-Eye Designer Sunglasses',
      brand: 'Prada',
      cost: 76,
      wholesale: 145,
      price: 195,
      qty: 14,
      frameSpec: { model: 'PR16WV', type: 'FULL_RIM', shape: 'Cat-Eye', material: 'Acetate', color: 'Burgundy', tier: 'LUXURY', size: '53-18-140' },
    },
    {
      catId: catSun?.id,
      code: 'SUN-EMP-5617',
      sku: 'OPT-SUN-MOD03',
      barcode: '890660050005',
      name: 'Emporio Armani Aviator Sunglasses',
      generic: 'UV400 Smoke-Green Metal Aviator Sunglasses',
      brand: 'Emporio Armani',
      cost: 68,
      wholesale: 128,
      price: 175,
      qty: 15,
      frameSpec: { model: 'EA2059', type: 'FULL_RIM', shape: 'Aviator', material: 'Alloy', color: 'Gunmetal', tier: 'DESIGNER', size: '56-17-145' },
    },
    {
      catId: catAcc?.id,
      code: 'SRV-FRM-ADJ',
      sku: 'OPT-SRV-ADJ',
      barcode: '890660090001',
      name: 'Frame Adjustment & Nosepad Fitting',
      generic: 'Optician Temple Alignment, Screw & Silicone Pad Service',
      brand: 'OptiCare Lab',
      cost: 1.5,
      wholesale: 5,
      price: 10,
      qty: 500,
      frameSpec: null,
    },
    {
      catId: catAcc?.id,
      code: 'SRV-ULT-CLN',
      sku: 'OPT-SRV-CLN',
      barcode: '890660090002',
      name: 'Ultrasonic Lens & Frame Cleaning',
      generic: 'Deep Ultrasonic Bath + Anti-Fog Coating Polish',
      brand: 'OptiCare Lab',
      cost: 0.8,
      wholesale: 3,
      price: 5,
      qty: 500,
      frameSpec: null,
    },
  ];

  for (const item of extraOpticalItems) {
    if (!item.catId) continue;
    const existing = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = ?`, [organizationId, item.sku]);
    const prodId = existing?.id || newId('prd');
    if (!existing) {
      execute(
        `INSERT INTO products (id, organization_id, category_id, product_code, sku, barcode, name, generic_name, manufacturer, brand, purchase_uom, issue_uom, conversion_factor, reorder_level, max_stock, batch_tracked, expiry_tracked, serial_tracked, storage_condition, standard_cost, wholesale_price, selling_price, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNIT', 'UNIT', 1, 5, 500, 0, 0, 0, 'Ambient Optical Display', ?, ?, ?, 'ACTIVE', ?)`,
        [prodId, organizationId, item.catId, item.code, item.sku, item.barcode, item.name, item.generic, item.brand, item.brand, item.cost, item.wholesale, item.price, now],
      );
    }

    if (item.frameSpec) {
      const hasSpec = queryOne<{ id: string }>(`SELECT id FROM optical_frame_specs WHERE product_id = ?`, [prodId]);
      if (!hasSpec) {
        execute(
          `INSERT INTO optical_frame_specs (id, organization_id, product_id, brand, model, frame_type, frame_shape, material, color, gender_category, tier, frame_size, lens_width_mm, bridge_width_mm, temple_length_mm, warranty_months, serial_tracked, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNISEX', ?, ?, 53, 18, 142, 12, 0, ?)`,
          [newId('fsp'), organizationId, prodId, item.brand, item.frameSpec.model, item.frameSpec.type, item.frameSpec.shape, item.frameSpec.material, item.frameSpec.color, item.frameSpec.tier, item.frameSpec.size, now],
        );
      }
    }

    for (const wh of [whMainOpt, whWest]) {
      if (!wh) continue;
      const hasBal = queryOne<{ id: string }>(`SELECT id FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`, [wh.id, prodId]);
      if (!hasBal) {
        const q = wh.id === whMainOpt?.id ? item.qty : Math.max(6, Math.round(item.qty * 0.5));
        execute(
          `INSERT INTO product_batches (id, organization_id, branch_id, warehouse_id, product_id, location_code, batch_number, expiry_date, qty_on_hand, qty_reserved, unit_cost, received_at)
           VALUES (?, ?, ?, ?, ?, 'Z-OPT-DISPLAY', 'NON-BATCH', NULL, ?, 0, ?, ?)`,
          [newId('bat'), organizationId, wh.branch_id, wh.id, prodId, q, item.cost, now],
        );
        execute(
          `INSERT INTO stock_balances (id, organization_id, branch_id, warehouse_id, product_id, qty_on_hand, qty_reserved, qty_in_transit, avg_unit_cost, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
          [newId('sb'), organizationId, wh.branch_id, wh.id, prodId, q, item.cost, now],
        );
      }
    }
  }
}

export function seedOpticalSuiteData(organizationId: string): void {
  const existingSpecs = queryOne<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM optical_frame_specs WHERE organization_id = ?`,
    [organizationId],
  );
  if ((existingSpecs?.cnt ?? 0) > 0) {
    seedExtraOpticalProducts(organizationId);
    return;
  }

  seedRolesForOrganization(organizationId);

  const branchMain = queryOne<{ id: string }>(
    `SELECT id FROM branches WHERE organization_id = ? ORDER BY is_head_office DESC, created_at ASC LIMIT 1`,
    [organizationId],
  );
  if (!branchMain) return;

  const branchWest = queryOne<{ id: string }>(
    `SELECT id FROM branches WHERE organization_id = ? AND code = 'BR-WEST'`,
    [organizationId],
  );
  const whMainOpt = queryOne<{ id: string }>(
    `SELECT id FROM warehouses WHERE organization_id = ? AND code = 'HO-OPT'`,
    [organizationId],
  ) || queryOne<{ id: string }>(
    `SELECT id FROM warehouses WHERE organization_id = ? AND warehouse_type = 'OPTICAL_SHOP' LIMIT 1`,
    [organizationId],
  );
  const whMainLab = queryOne<{ id: string }>(
    `SELECT id FROM warehouses WHERE organization_id = ? AND code = 'HO-LAB'`,
    [organizationId],
  );
  const whWest = queryOne<{ id: string }>(
    `SELECT id FROM warehouses WHERE organization_id = ? AND code = 'WE-PHM'`,
    [organizationId],
  );
  const adminUser = queryOne<{ id: string }>(
    `SELECT id FROM users WHERE organization_id = ? ORDER BY is_super_admin DESC, created_at ASC LIMIT 1`,
    [organizationId],
  );
  const actorId = adminUser?.id || 'system';
  const now = nowIso();

  // 1. Ensure optical retail categories exist
  const extraCats = [
    ['CAT-SUN', 'Sunglasses & Polarized', 'OPTICAL_SUNGLASSES'],
    ['CAT-RDR', 'Ready Readers', 'OPTICAL_READERS'],
    ['CAT-ACC', 'Optical Accessories & Care', 'OPTICAL_ACCESSORIES'],
  ] as const;

  const catIds: Record<string, string> = {};
  for (const [code, name, domain] of extraCats) {
    const existingCat = queryOne<{ id: string }>(
      `SELECT id FROM product_categories WHERE organization_id = ? AND code = ?`,
      [organizationId, code],
    );
    if (existingCat) {
      catIds[code] = existingCat.id;
    } else {
      const id = newId('cat');
      catIds[code] = id;
      execute(
        `INSERT INTO product_categories (id, organization_id, code, name, domain) VALUES (?, ?, ?, ?, ?)`,
        [id, organizationId, code, name, domain],
      );
    }
  }
  const existingLensCat = queryOne<{ id: string }>(
    `SELECT id FROM product_categories WHERE organization_id = ? AND code = 'CAT-LENS'`,
    [organizationId],
  );
  if (existingLensCat) catIds['CAT-LENS'] = existingLensCat.id;

  // 2. Enrich existing optical products with images & wholesale pricing
  const imageUpdates: Array<[string, string, number]> = [
    ['OPT-FRM-TI01', '/src/assets/images/frame_titanium_rimless_1797493161947.jpg', 165],
    ['OPT-FRM-AC02', '/src/assets/images/frame_acetate_tortoise_1797493164209.jpg', 105],
    ['OPT-LNS-SV167', '/src/assets/images/lens_progressive_ar_1797493162726.jpg', 85],
    ['OPT-LNS-PRG160', '/src/assets/images/lens_progressive_ar_1797493162726.jpg', 195],
    ['OPT-CL-D30', '/src/assets/images/contact_lens_pack_1797493163180.jpg', 36],
  ];
  for (const [sku, img, wholesale] of imageUpdates) {
    execute(
      `UPDATE products SET image_url = ?, wholesale_price = ? WHERE organization_id = ? AND sku = ?`,
      [img, wholesale, organizationId, sku],
    );
  }

  // 3. Seed additional optical retail/workshop products & multi-warehouse stock
  const extraProducts = [
    {
      cat: 'CAT-SUN',
      code: 'SUN-AVI-5418',
      sku: 'OPT-SUN-POL01',
      barcode: '890660010001',
      name: 'Polarized Titanium Navigator Sunglasses 54-18-145',
      generic: 'UV400 Polarized Gunmetal Sunglasses',
      mfg: 'EssilorLuxottica',
      brand: 'Ray-Vision Sun',
      uom: 'UNIT',
      reorder: 8,
      max: 60,
      cost: 64.0,
      wholesale: 130.0,
      price: 185.0,
      img: '/src/assets/images/sunglasses_polarized_1797493162631.jpg',
      opt: { material: 'Titanium', color: 'Matte Gunmetal / G-15 Green', size: '54-18-145', polarized: true },
      stockHoOpt: 18,
      stockWest: 9,
      stockLab: 0,
    },
    {
      cat: 'CAT-RDR',
      code: 'RDR-EXEC-150',
      sku: 'OPT-RDR-150',
      barcode: '890660020002',
      name: 'Executive Tortoise Ready Readers (+1.50D)',
      generic: 'Aspheric Anti-Reflective Ready Reading Glasses',
      mfg: 'EssilorLuxottica',
      brand: 'OptiRead Classic',
      uom: 'UNIT',
      reorder: 10,
      max: 80,
      cost: 16.0,
      wholesale: 32.0,
      price: 49.0,
      img: '/src/assets/images/frame_acetate_tortoise_1797493164209.jpg',
      opt: { power: '+1.50D', material: 'Acetate', size: '50-19-140' },
      stockHoOpt: 24,
      stockWest: 14,
      stockLab: 0,
    },
    {
      cat: 'CAT-ACC',
      code: 'ACC-CARE-KIT',
      sku: 'OPT-ACC-CARE01',
      barcode: '890660030003',
      name: 'Anti-Reflective Lens Spray & Microfiber Care Kit',
      generic: 'Alcohol-Free Ophthalmic Coating Cleaner + Case',
      mfg: 'Zeiss',
      brand: 'Zeiss Lens Care',
      uom: 'UNIT',
      reorder: 20,
      max: 200,
      cost: 4.5,
      wholesale: 9.0,
      price: 15.0,
      img: '/src/assets/images/optical_precision_lab_1797461525539.jpg',
      opt: { volume: '60mL', includes: 'Hard case + Microfiber cloth' },
      stockHoOpt: 55,
      stockWest: 28,
      stockLab: 0,
    },
    {
      cat: 'CAT-LENS',
      code: 'LNS-BL156-AR',
      sku: 'OPT-LNS-BL156',
      barcode: '890440040004',
      name: 'Blue-Light Filter 1.56 Aspheric AR Lens (Pair)',
      generic: 'Digital Screen Blue-Cut Stock Lens Blank',
      mfg: 'Zeiss',
      brand: 'DuraVision BlueProtect',
      uom: 'PAIR',
      reorder: 15,
      max: 160,
      cost: 24.0,
      wholesale: 65.0,
      price: 95.0,
      img: '/src/assets/images/lens_progressive_ar_1797493162726.jpg',
      opt: { lensType: 'Blue-Light Filter', material: 'NK-55', index: '1.56', coating: 'BlueProtect + AR' },
      stockHoOpt: 32,
      stockWest: 16,
      stockLab: 42,
    },
    {
      cat: 'CAT-LENS',
      code: 'LNS-LAB174-PRG',
      sku: 'OPT-LNS-LAB174',
      barcode: '890440050005',
      name: 'Custom Lab Freeform 1.74 Ultra-Thin Progressive (Pair)',
      generic: 'Bespoke High-Index Digital Progressive Lab Order',
      mfg: 'Zeiss',
      brand: 'SmartLife Individual',
      uom: 'PAIR',
      reorder: 4,
      max: 40,
      cost: 128.0,
      wholesale: 295.0,
      price: 410.0,
      img: '/src/assets/images/lens_progressive_ar_1797493162726.jpg',
      opt: { lensType: 'Custom Lab Progressive', material: 'MR-174', index: '1.74', isCustomLab: true },
      stockHoOpt: 8,
      stockWest: 0,
      stockLab: 12,
    },
  ];

  const ensureStockInWh = (whId: string | undefined, brId: string | undefined, prodId: string, qty: number, cost: number) => {
    if (!whId || !brId || qty <= 0) return;
    const exists = queryOne<{ id: string }>(
      `SELECT id FROM stock_balances WHERE warehouse_id = ? AND product_id = ?`,
      [whId, prodId],
    );
    if (exists) return;
    execute(
      `INSERT INTO product_batches (id, organization_id, branch_id, warehouse_id, product_id, location_code, batch_number, expiry_date, qty_on_hand, qty_reserved, unit_cost, received_at)
       VALUES (?, ?, ?, ?, ?, 'Z-AMB-R01-S01-B01', 'NON-BATCH', NULL, ?, 0, ?, ?)`,
      [newId('bat'), organizationId, brId, whId, prodId, qty, cost, now],
    );
    execute(
      `INSERT INTO stock_balances (id, organization_id, branch_id, warehouse_id, product_id, qty_on_hand, qty_reserved, qty_in_transit, avg_unit_cost, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
      [newId('sb'), organizationId, brId, whId, prodId, qty, cost, now],
    );
  };

  for (const ep of extraProducts) {
    let prod = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = ?`, [organizationId, ep.sku]);
    if (!prod && catIds[ep.cat]) {
      const id = newId('prd');
      execute(
        `INSERT INTO products (id, organization_id, category_id, product_code, sku, barcode, name, generic_name, manufacturer, brand, purchase_uom, issue_uom, conversion_factor, reorder_level, max_stock, batch_tracked, expiry_tracked, serial_tracked, storage_condition, standard_cost, wholesale_price, selling_price, image_url, optical_attributes_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, 0, 0, 'Ambient Optical Display', ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
        [
          id,
          organizationId,
          catIds[ep.cat],
          ep.code,
          ep.sku,
          ep.barcode,
          ep.name,
          ep.generic,
          ep.mfg,
          ep.brand,
          ep.uom,
          ep.uom,
          ep.reorder,
          ep.max,
          ep.cost,
          ep.wholesale,
          ep.price,
          ep.img,
          JSON.stringify(ep.opt),
          now,
        ],
      );
      prod = { id };
    }
    if (prod) {
      ensureStockInWh(whMainOpt?.id, branchMain.id, prod.id, ep.stockHoOpt, ep.cost);
      ensureStockInWh(whWest?.id, branchWest?.id, prod.id, ep.stockWest, ep.cost);
      ensureStockInWh(whMainLab?.id, branchMain.id, prod.id, ep.stockLab, ep.cost);
    }
  }

  // Also ensure Westside branch carries optical frames & lenses for branch comparison
  const frmTi = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'OPT-FRM-TI01'`, [organizationId]);
  const frmAc = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'OPT-FRM-AC02'`, [organizationId]);
  const lnsSv = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'OPT-LNS-SV167'`, [organizationId]);
  const lnsPrg = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'OPT-LNS-PRG160'`, [organizationId]);
  const clDaily = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'OPT-CL-D30'`, [organizationId]);
  const sunPol = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'OPT-SUN-POL01'`, [organizationId]);
  const rdr150 = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'OPT-RDR-150'`, [organizationId]);
  const lnsBlue = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'OPT-LNS-BL156'`, [organizationId]);
  const lnsLab = queryOne<{ id: string }>(`SELECT id FROM products WHERE organization_id = ? AND sku = 'OPT-LNS-LAB174'`, [organizationId]);

  if (whWest && branchWest) {
    if (frmTi) ensureStockInWh(whWest.id, branchWest.id, frmTi.id, 6, 82);
    if (frmAc) ensureStockInWh(whWest.id, branchWest.id, frmAc.id, 11, 48);
    if (lnsSv) ensureStockInWh(whWest.id, branchWest.id, lnsSv.id, 14, 34);
    if (clDaily) ensureStockInWh(whWest.id, branchWest.id, clDaily.id, 19, 22);
  }

  // 4. Normalized Frame Specifications
  const frameSeeds = [
    {
      prod: frmTi,
      brand: 'Silhouette',
      model: 'Aura 5515',
      frameType: 'RIMLESS',
      shape: 'Rectangular',
      material: 'Beta-Titanium',
      color: 'Brushed Silver',
      gender: 'UNISEX',
      tier: 'LUXURY',
      size: '51-18-140',
      lensW: 51,
      bridgeW: 18,
      temple: 140,
      warranty: 24,
      serialTracked: 1,
      img: '/src/assets/images/frame_titanium_rimless_1797493161947.jpg',
    },
    {
      prod: frmAc,
      brand: 'Ray-Vision',
      model: 'Milano RV-204',
      frameType: 'FULL_RIM',
      shape: 'Pantos',
      material: 'Mazzucchelli Acetate',
      color: 'Havana Tortoise',
      gender: 'UNISEX',
      tier: 'DESIGNER',
      size: '52-17-145',
      lensW: 52,
      bridgeW: 17,
      temple: 145,
      warranty: 12,
      serialTracked: 0,
      img: '/src/assets/images/frame_acetate_tortoise_1797493164209.jpg',
    },
    {
      prod: sunPol,
      brand: 'Ray-Vision Sun',
      model: 'Navigator P-54',
      frameType: 'FULL_RIM',
      shape: 'Aviator',
      material: 'Titanium',
      color: 'Gunmetal / Polarized G-15',
      gender: 'MEN',
      tier: 'DESIGNER',
      size: '54-18-145',
      lensW: 54,
      bridgeW: 18,
      temple: 145,
      warranty: 12,
      serialTracked: 0,
      img: '/src/assets/images/sunglasses_polarized_1797493162631.jpg',
    },
    {
      prod: rdr150,
      brand: 'OptiRead Classic',
      model: 'Exec +1.50D',
      frameType: 'FULL_RIM',
      shape: 'Square',
      material: 'Acetate',
      color: 'Warm Tortoise',
      gender: 'UNISEX',
      tier: 'BUDGET',
      size: '50-19-140',
      lensW: 50,
      bridgeW: 19,
      temple: 140,
      warranty: 6,
      serialTracked: 0,
      img: '/src/assets/images/frame_acetate_tortoise_1797493164209.jpg',
    },
  ];
  for (const fs of frameSeeds) {
    if (!fs.prod) continue;
    execute(
      `INSERT OR IGNORE INTO optical_frame_specs
       (id, organization_id, product_id, brand, model, frame_type, frame_shape, material, color, gender_category, tier, frame_size, lens_width_mm, bridge_width_mm, temple_length_mm, warranty_months, serial_tracked, image_url, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId('fsp'),
        organizationId,
        fs.prod.id,
        fs.brand,
        fs.model,
        fs.frameType,
        fs.shape,
        fs.material,
        fs.color,
        fs.gender,
        fs.tier,
        fs.size,
        fs.lensW,
        fs.bridgeW,
        fs.temple,
        fs.warranty,
        fs.serialTracked,
        fs.img,
        now,
      ],
    );
  }

  // 5. Normalized Lens Specifications
  const lensSeeds = [
    {
      prod: lnsSv,
      mfg: 'EssilorLuxottica',
      brand: 'Crizal Sapphire',
      lensType: 'HIGH_INDEX',
      material: 'HIGH_INDEX',
      index: '1.67',
      coating: 'Crizal AR + Hydrophobic + UV400',
      treatments: ['Anti-Reflective', 'Scratch-Resistant', 'Hydrophobic', 'UV400'],
      diameter: 70,
      sphMin: -10,
      sphMax: 6,
      cylMin: -4,
      cylMax: 0,
      isCustomLab: 0,
    },
    {
      prod: lnsPrg,
      mfg: 'Zeiss',
      brand: 'Varilux X',
      lensType: 'PROGRESSIVE',
      material: 'HIGH_INDEX',
      index: '1.60',
      coating: 'Anti-Reflective + Photochromic Grey',
      treatments: ['Photochromic', 'Anti-Reflective', 'Blue-Light Filter', 'UV400'],
      diameter: 72,
      sphMin: -8,
      sphMax: 5,
      cylMin: -4,
      cylMax: 0,
      isCustomLab: 1,
    },
    {
      prod: lnsBlue,
      mfg: 'Zeiss',
      brand: 'DuraVision BlueProtect',
      lensType: 'BLUE_LIGHT',
      material: 'CR39',
      index: '1.56',
      coating: 'BlueProtect AR + Oleophobic',
      treatments: ['Blue-Light Filter', 'Anti-Reflective', 'Scratch-Resistant'],
      diameter: 70,
      sphMin: -6,
      sphMax: 4,
      cylMin: -2,
      cylMax: 0,
      isCustomLab: 0,
    },
    {
      prod: lnsLab,
      mfg: 'Zeiss',
      brand: 'SmartLife Individual',
      lensType: 'PROGRESSIVE',
      material: 'HIGH_INDEX',
      index: '1.74',
      coating: 'Platinum AR + Aspheric Custom Surfacing',
      treatments: ['Anti-Reflective', 'Scratch-Resistant', 'Hydrophobic', 'Aspheric', 'UV400'],
      diameter: 75,
      sphMin: -14,
      sphMax: 8,
      cylMin: -6,
      cylMax: 0,
      isCustomLab: 1,
    },
  ];
  for (const ls of lensSeeds) {
    if (!ls.prod) continue;
    execute(
      `INSERT OR IGNORE INTO optical_lens_specs
       (id, organization_id, product_id, manufacturer, brand, lens_type, material, lens_index, coating, treatments_json, diameter_mm, sph_min, sph_max, cyl_min, cyl_max, is_custom_lab, image_url, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '/src/assets/images/lens_progressive_ar_1797493162726.jpg', ?)`,
      [
        newId('lsp'),
        organizationId,
        ls.prod.id,
        ls.mfg,
        ls.brand,
        ls.lensType,
        ls.material,
        ls.index,
        ls.coating,
        JSON.stringify(ls.treatments),
        ls.diameter,
        ls.sphMin,
        ls.sphMax,
        ls.cylMin,
        ls.cylMax,
        ls.isCustomLab,
        now,
      ],
    );
  }

  // 6. Pricing Rules (Retail, Wholesale, Insurance, Promo)
  const priceTargets: Array<{ prod: { id: string } | undefined; retail: number; wholesale: number; insurance: number; promo: number | null }> = [
    { prod: frmTi, retail: 220, wholesale: 165, insurance: 190, promo: 199 },
    { prod: frmAc, retail: 145, wholesale: 105, insurance: 125, promo: null },
    { prod: lnsSv, retail: 120, wholesale: 85, insurance: 105, promo: null },
    { prod: lnsPrg, retail: 265, wholesale: 195, insurance: 235, promo: 245 },
    { prod: lnsBlue, retail: 95, wholesale: 65, insurance: 85, promo: null },
    { prod: sunPol, retail: 185, wholesale: 130, insurance: 160, promo: 169 },
  ];
  for (const pt of priceTargets) {
    if (!pt.prod) continue;
    execute(
      `INSERT INTO optical_price_rules (id, organization_id, product_id, branch_id, price_tier, unit_price, promo_price, updated_by, created_at)
       VALUES (?, ?, ?, NULL, 'RETAIL', ?, ?, ?, ?)`,
      [newId('opr'), organizationId, pt.prod.id, pt.retail, pt.promo, actorId, now],
    );
    execute(
      `INSERT INTO optical_price_rules (id, organization_id, product_id, branch_id, price_tier, unit_price, promo_price, updated_by, created_at)
       VALUES (?, ?, ?, NULL, 'INSURANCE', ?, NULL, ?, ?)`,
      [newId('opr'), organizationId, pt.prod.id, pt.insurance, actorId, now],
    );
    execute(
      `INSERT INTO optical_price_rules (id, organization_id, product_id, branch_id, price_tier, unit_price, promo_price, updated_by, created_at)
       VALUES (?, ?, ?, NULL, 'WHOLESALE', ?, NULL, ?, ?)`,
      [newId('opr'), organizationId, pt.prod.id, pt.wholesale, actorId, now],
    );
  }

  // 7. Optical Technicians
  const techSeeds = [
    ['Henrik Lindqvist', 'Freeform Progressive & Titanium Rimless Drilling', 8],
    ['Maya Chen', 'High-Index CNC Edging & Tint/AR Quality Control', 8],
    ['Samuel Bekele', 'Frame Alignment, Assembly & Final Lensometry', 10],
  ] as const;
  let leadTechId = '';
  for (const [fullName, specialty, maxJobs] of techSeeds) {
    const id = newId('tech');
    if (!leadTechId) leadTechId = id;
    execute(
      `INSERT INTO optical_technicians (id, organization_id, branch_id, full_name, specialty, max_concurrent_jobs, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
      [id, organizationId, branchMain.id, fullName, specialty, maxJobs, now],
    );
  }
  if (leadTechId) {
    execute(
      `UPDATE workshop_jobs SET technician_id = ? WHERE organization_id = ? AND technician_name = 'Henrik Lindqvist' AND technician_id IS NULL`,
      [leadTechId, organizationId],
    );
  }

  // 8. Open Cash Registers
  if (whMainOpt) {
    execute(
      `INSERT INTO optical_cash_registers (id, organization_id, branch_id, warehouse_id, register_code, register_name, status, opened_by, opened_by_name, opened_at, opening_float, card_total)
       VALUES (?, ?, ?, ?, 'REG-HO-01', 'Flagship Dispensary Till #1', 'OPEN', ?, 'Julian Vance', ?, 250.00, 250.00)`,
      [newId('reg'), organizationId, branchMain.id, whMainOpt.id, actorId, now],
    );
  }

  // 9. Enrich optical customers + link hospital patients + Rx number & measurements
  const patArthur = queryOne<{ id: string }>(`SELECT id FROM patients WHERE organization_id = ? AND mrn = 'MRN-2026-8841'`, [organizationId]);
  if (patArthur) {
    execute(
      `UPDATE optical_customers SET patient_id = ?, card_barcode = 'CARD-8841', credit_authorized = 1, credit_limit = 500, insurance_provider = 'VisionCare Gold', insurance_policy_no = 'POL-VC-9910'
       WHERE organization_id = ? AND patient_mrn = 'MRN-2026-8841'`,
      [patArthur.id, organizationId],
    );
  }

  const patMargaret = queryOne<{ id: string; full_name: string; phone: string; mrn: string; card_barcode: string; insurance_provider: string; insurance_policy_no: string; credit_limit: number }>(
    `SELECT id, full_name, phone, mrn, card_barcode, insurance_provider, insurance_policy_no, credit_limit FROM patients WHERE organization_id = ? AND mrn = 'MRN-2026-1024'`,
    [organizationId],
  );
  if (patMargaret) {
    const existsMarg = queryOne<{ id: string }>(`SELECT id FROM optical_customers WHERE organization_id = ? AND patient_mrn = 'MRN-2026-1024'`, [organizationId]);
    if (!existsMarg) {
      execute(
        `INSERT INTO optical_customers (id, organization_id, branch_id, patient_id, patient_mrn, card_barcode, full_name, phone, email, credit_authorized, credit_limit, insurance_provider, insurance_policy_no, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'margaret.s@example.com', 1, ?, ?, ?, ?)`,
        [newId('cust'), organizationId, branchMain.id, patMargaret.id, patMargaret.mrn, patMargaret.card_barcode, patMargaret.full_name, patMargaret.phone, patMargaret.credit_limit, patMargaret.insurance_provider, patMargaret.insurance_policy_no, now],
      );
    }
  }

  execute(
    `UPDATE optical_prescriptions
     SET rx_number = COALESCE(rx_number, 'RX-OPT-2026-0001'),
         branch_id = COALESCE(branch_id, ?),
         patient_id = COALESCE(patient_id, ?),
         temple_length = COALESCE(temple_length, 140),
         vertex_distance = COALESCE(vertex_distance, 12),
         pantoscopic_tilt = COALESCE(pantoscopic_tilt, 7),
         wrap_angle = COALESCE(wrap_angle, 5),
         fitting_height_od = COALESCE(fitting_height_od, 21),
         fitting_height_os = COALESCE(fitting_height_os, 21),
         verification_status = 'VERIFIED',
         verified_by = COALESCE(verified_by, 'Dr. Clara Mensah, MD'),
         verified_at = COALESCE(verified_at, ?)
     WHERE organization_id = ?`,
    [branchMain.id, patArthur?.id || null, now, organizationId],
  );

  // Backfill pair row + warranty + Rx snapshot for seeded optical order
  const seededOrd = queryOne<{ id: string; customer_id: string; prescription_id: string | null; frame_product_id: string | null; lens_product_id: string | null; total_amount: number }>(
    `SELECT id, customer_id, prescription_id, frame_product_id, lens_product_id, total_amount FROM optical_orders WHERE organization_id = ? LIMIT 1`,
    [organizationId],
  );
  if (seededOrd) {
    const existingPair = queryOne<{ id: string }>(`SELECT id FROM optical_order_pairs WHERE order_id = ?`, [seededOrd.id]);
    const seededRx = seededOrd.prescription_id
      ? queryOne<Record<string, unknown>>(`SELECT * FROM optical_prescriptions WHERE id = ?`, [seededOrd.prescription_id])
      : null;
    const rxSnap = seededRx ? JSON.stringify(seededRx) : null;

    if (!existingPair) {
      execute(
        `INSERT INTO optical_order_pairs (id, organization_id, order_id, pair_index, prescription_id, rx_snapshot_json, frame_product_id, frame_price, right_lens_product_id, left_lens_product_id, right_lens_price, left_lens_price, coating_charge, workshop_charge, pair_discount, pair_total)
         VALUES (?, ?, ?, 1, ?, ?, ?, 220, ?, ?, 132.5, 132.5, 0, 0, 0, ?)`,
        [newId('pair'), organizationId, seededOrd.id, seededOrd.prescription_id, rxSnap, seededOrd.frame_product_id, seededOrd.lens_product_id, seededOrd.lens_product_id, seededOrd.total_amount],
      );
    }
    if (rxSnap) {
      execute(`UPDATE workshop_jobs SET rx_snapshot_json = COALESCE(rx_snapshot_json, ?), expected_completion_date = COALESCE(expected_completion_date, '2026-12-22') WHERE optical_order_id = ?`, [rxSnap, seededOrd.id]);
    }

    const existingWarr = queryOne<{ id: string }>(`SELECT id FROM optical_warranties WHERE order_id = ?`, [seededOrd.id]);
    if (!existingWarr) {
      const endDate = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      execute(
        `INSERT INTO optical_warranties (id, organization_id, branch_id, customer_id, order_id, product_id, warranty_scope, start_date, end_date, terms, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'FRAME_AND_LENS', ?, ?, '12-month manufacturer frame defect & AR coating peel warranty', 'ACTIVE', ?)`,
        [newId('war'), organizationId, branchMain.id, seededOrd.customer_id, seededOrd.id, seededOrd.frame_product_id, now.slice(0, 10), endDate, now],
      );
    }
  }

  seedExtraOpticalProducts(organizationId);
}

export function seedDepartmentInventoryData(organizationId: string): void {
  // Ensure COA 1330 exists even for pre-existing databases
  const coa1330 = queryOne<{ id: string }>(
    `SELECT id FROM chart_of_accounts WHERE organization_id = ? AND code = '1330'`,
    [organizationId],
  );
  if (!coa1330) {
    execute(
      `INSERT INTO chart_of_accounts (id, organization_id, code, name, account_type) VALUES (?, ?, '1330', 'Clinical Department Sub-Store Inventory', 'ASSET')`,
      [newId('coa'), organizationId],
    );
  }

  const existingBal = queryOne<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM department_stock_balances WHERE organization_id = ?`,
    [organizationId],
  );
  if ((existingBal?.cnt ?? 0) > 0) return;

  const branchMain = queryOne<{ id: string }>(
    `SELECT id FROM branches WHERE organization_id = ? ORDER BY is_head_office DESC, created_at ASC LIMIT 1`,
    [organizationId],
  );
  if (!branchMain) return;

  const adminUser = queryOne<{ id: string; full_name: string }>(
    `SELECT id, full_name FROM users WHERE organization_id = ? ORDER BY is_super_admin DESC, created_at ASC LIMIT 1`,
    [organizationId],
  );
  const actorId = adminUser?.id || 'system';
  const actorName = adminUser?.full_name || 'System Administrator';
  const now = nowIso();

  const findDept = (code: string) =>
    queryOne<{ id: string; branch_id: string }>(`SELECT id, branch_id FROM departments WHERE organization_id = ? AND code = ?`, [
      organizationId,
      code,
    ]);
  const findProd = (sku: string) =>
    queryOne<{ id: string; standard_cost: number }>(`SELECT id, standard_cost FROM products WHERE organization_id = ? AND sku = ?`, [
      organizationId,
      sku,
    ]);
  const whMainMed = queryOne<{ id: string }>(`SELECT id FROM warehouses WHERE organization_id = ? AND code = 'HO-MED'`, [
    organizationId,
  ]);

  const mainOr = findDept('OR-01');
  const opdDept = findDept('OPD-01');

  const pIol21 = findProd('IOL-SN60-210');
  const pIol22 = findProd('IOL-TOR-220');
  const pOvd = findProd('SURG-OVD-14');
  const pKnife = findProd('SURG-SLIT-275');
  const pSuture = findProd('SURG-NYL-100');
  const pMoxi = findProd('RX-MOXI-5ML');

  if (!mainOr || !opdDept || !pIol21 || !pOvd || !pKnife) return;

  const seedLines: Array<{
    dept: { id: string; branch_id: string };
    prod: { id: string; standard_cost: number };
    min: number;
    max: number;
    reorderQty: number;
    batches: Array<{ batch: string; exp: string | null; qty: number }>;
  }> = [
    {
      dept: mainOr,
      prod: pIol21,
      min: 6,
      max: 24,
      reorderQty: 12,
      batches: [
        { batch: 'OR-IOL21-27A', exp: '2027-01-18', qty: 5 }, // Near expiry
        { batch: 'OR-IOL21-28B', exp: '2028-06-30', qty: 9 },
      ],
    },
    ...(pIol22
      ? [
          {
            dept: mainOr,
            prod: pIol22,
            min: 5,
            max: 16,
            reorderQty: 8,
            batches: [{ batch: 'OR-TOR22-28A', exp: '2028-09-30', qty: 2 }], // Low stock alert
          },
        ]
      : []),
    {
      dept: mainOr,
      prod: pOvd,
      min: 10,
      max: 36,
      reorderQty: 20,
      batches: [
        { batch: 'OR-OVD-EXP25', exp: '2025-10-31', qty: 2 }, // Expired batch to demonstrate disposal/FEFO block
        { batch: 'OR-OVD-27C', exp: '2027-04-15', qty: 4 }, // Low non-expired stock -> Reorder notification
      ],
    },
    {
      dept: mainOr,
      prod: pKnife,
      min: 12,
      max: 48,
      reorderQty: 24,
      batches: [{ batch: 'OR-KNF-29A', exp: '2029-01-31', qty: 22 }],
    },
    ...(pSuture
      ? [
          {
            dept: mainOr,
            prod: pSuture,
            min: 10,
            max: 40,
            reorderQty: 20,
            batches: [{ batch: 'OR-SUT-28B', exp: '2028-11-30', qty: 18 }],
          },
        ]
      : []),
    {
      dept: opdDept,
      prod: pKnife,
      min: 10,
      max: 30,
      reorderQty: 15,
      batches: [{ batch: 'OPD-KNF-28A', exp: '2028-07-30', qty: 6 }], // Low stock alert
    },
    ...(pMoxi
      ? [
          {
            dept: opdDept,
            prod: pMoxi,
            min: 6,
            max: 24,
            reorderQty: 12,
            batches: [{ batch: 'OPD-MOX-27B', exp: '2027-02-28', qty: 10 }],
          },
        ]
      : []),
  ];

  let totalDeptOpeningValue = 0;

  for (const entry of seedLines) {
    const totalQty = entry.batches.reduce((s, b) => s + b.qty, 0);
    const cost = entry.prod.standard_cost;
    totalDeptOpeningValue += totalQty * cost;

    execute(
      `INSERT INTO department_stock_balances (id, organization_id, branch_id, department_id, product_id, qty_on_hand, qty_reserved, min_stock, max_stock, reorder_qty, avg_unit_cost, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
      [
        newId('dsb'),
        organizationId,
        entry.dept.branch_id,
        entry.dept.id,
        entry.prod.id,
        totalQty,
        entry.min,
        entry.max,
        entry.reorderQty,
        cost,
        now,
      ],
    );

    let runningBal = 0;
    for (const b of entry.batches) {
      execute(
        `INSERT INTO department_stock_batches (id, organization_id, branch_id, department_id, product_id, source_warehouse_id, batch_number, expiry_date, qty_on_hand, qty_reserved, unit_cost, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [
          newId('dbat'),
          organizationId,
          entry.dept.branch_id,
          entry.dept.id,
          entry.prod.id,
          whMainMed?.id ?? null,
          b.batch,
          b.exp,
          b.qty,
          cost,
          now,
        ],
      );

      runningBal += b.qty;
      const lineVal = Number((b.qty * cost).toFixed(2));
      execute(
        `INSERT INTO department_stock_ledger (id, organization_id, branch_id, department_id, product_id, batch_number, expiry_date, tx_number, tx_type, qty_delta, balance_after, unit_cost, total_value, reference_type, reason, performed_by, performed_by_name, approved_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'RECEIPT_FROM_WH', ?, ?, ?, ?, 'INITIAL_ALLOCATION', 'Initial clinical sub-store allocation from main store', ?, ?, ?, ?)`,
        [
          newId('dlgr'),
          organizationId,
          entry.dept.branch_id,
          entry.dept.id,
          entry.prod.id,
          b.batch,
          b.exp,
          nextDocNumber(organizationId, entry.dept.branch_id, 'DPTX'),
          b.qty,
          runningBal,
          cost,
          lineVal,
          actorId,
          actorName,
          actorName,
          now,
        ],
      );
    }
  }

  // Record one historical surgical consumption entry in OR-01 ledger
  const orIolBal = queryOne<{ qty_on_hand: number }>(
    `SELECT qty_on_hand FROM department_stock_balances WHERE department_id = ? AND product_id = ?`,
    [mainOr.id, pIol21.id],
  );
  if (orIolBal && orIolBal.qty_on_hand > 1) {
    execute(
      `UPDATE department_stock_batches SET qty_on_hand = qty_on_hand - 1 WHERE department_id = ? AND product_id = ? AND batch_number = 'OR-IOL21-27A'`,
      [mainOr.id, pIol21.id],
    );
    execute(
      `UPDATE department_stock_balances SET qty_on_hand = qty_on_hand - 1, updated_at = ? WHERE department_id = ? AND product_id = ?`,
      [now, mainOr.id, pIol21.id],
    );
    totalDeptOpeningValue -= pIol21.standard_cost;
    execute(
      `INSERT INTO department_stock_ledger (id, organization_id, branch_id, department_id, product_id, batch_number, expiry_date, tx_number, tx_type, qty_delta, balance_after, unit_cost, total_value, reference_type, patient_or_case_ref, reason, performed_by, performed_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, 'OR-IOL21-27A', '2027-01-18', ?, 'CONSUMPTION', -1, ?, ?, ?, 'OT_CASE', 'CASE-OR-2026-0412 (OD Phaco)', 'Right eye phacoemulsification + foldable IOL implantation', ?, ?, ?)`,
      [
        newId('dlgr'),
        organizationId,
        mainOr.branch_id,
        mainOr.id,
        pIol21.id,
        nextDocNumber(organizationId, mainOr.branch_id, 'DPTX'),
        orIolBal.qty_on_hand - 1,
        pIol21.standard_cost,
        -pIol21.standard_cost,
        actorId,
        actorName,
        now,
      ],
    );
  }

  // Balance COA 1330 against 3100 for seeded opening sub-store balances
  if (totalDeptOpeningValue > 0.01) {
    const c1330 = queryOne<{ id: string }>(`SELECT id FROM chart_of_accounts WHERE organization_id = ? AND code = '1330'`, [organizationId]);
    const c3100 = queryOne<{ id: string }>(`SELECT id FROM chart_of_accounts WHERE organization_id = ? AND code = '3100'`, [organizationId]);
    if (c1330 && c3100) {
      const jeId = newId('je');
      execute(
        `INSERT INTO journal_entries (id, organization_id, branch_id, entry_number, source_module, description, posted_by, posted_at)
         VALUES (?, ?, ?, ?, 'DEPARTMENT_INVENTORY', 'Opening Clinical Department Sub-Store Allocation', ?, ?)`,
        [jeId, organizationId, branchMain.id, nextDocNumber(organizationId, branchMain.id, 'JE'), actorId, now],
      );
      execute(
        `INSERT INTO journal_entry_lines (id, journal_entry_id, account_id, debit, credit, memo) VALUES (?, ?, ?, ?, 0, 'Clinical sub-store inventory asset')`,
        [newId('jel'), jeId, c1330.id, Number(totalDeptOpeningValue.toFixed(2))],
      );
      execute(
        `INSERT INTO journal_entry_lines (id, journal_entry_id, account_id, debit, credit, memo) VALUES (?, ?, ?, 0, ?, 'Opening department sub-store allocation equity')`,
        [newId('jel'), jeId, c3100.id, Number(totalDeptOpeningValue.toFixed(2))],
      );
    }
  }

  // Pending Dept-to-Dept Transfer (OR-01 -> OPD-01) awaiting authorization
  const dtrfId = newId('dtrf');
  execute(
    `INSERT INTO department_transfers (id, organization_id, transfer_number, from_branch_id, from_department_id, to_branch_id, to_department_id, status, notes, requested_by, requested_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING_AUTH', 'Outpatient procedure room requires extra 2.75mm slit knives from OR', ?, ?, ?)`,
    [
      dtrfId,
      organizationId,
      nextDocNumber(organizationId, mainOr.branch_id, 'DTRF'),
      mainOr.branch_id,
      mainOr.id,
      opdDept.branch_id,
      opdDept.id,
      actorId,
      actorName,
      now,
    ],
  );
  execute(
    `INSERT INTO department_transfer_items (id, transfer_id, product_id, batch_number, expiry_date, qty_requested, qty_dispatched, qty_received, unit_cost)
     VALUES (?, ?, ?, 'OR-KNF-29A', '2029-01-31', 5, 0, 0, ?)`,
    [newId('dtrfi'), dtrfId, pKnife.id, pKnife.standard_cost],
  );

  // Pending Stock Adjustment awaiting approval in OR-01
  execute(
    `INSERT INTO department_stock_adjustments (id, organization_id, branch_id, department_id, adjustment_number, product_id, batch_number, expiry_date, adjustment_type, qty, unit_cost, reason, status, requested_by, requested_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'OR-OVD-27C', '2027-04-15', 'DECREASE', 1, ?, 'Sterile foil pouch seal compromised during morning trolley prep', 'PENDING_APPROVAL', ?, ?, ?)`,
    [
      newId('dadj'),
      organizationId,
      mainOr.branch_id,
      mainOr.id,
      nextDocNumber(organizationId, mainOr.branch_id, 'DADJ'),
      pOvd.id,
      pOvd.standard_cost,
      actorId,
      actorName,
      now,
    ],
  );
}
