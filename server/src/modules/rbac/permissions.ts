export interface PermissionModuleDef {
  code: string;
  name: string;
  description: string;
}

export interface PermissionActionDef {
  code: string;
  label: string;
}

export const RBAC_MODULES: PermissionModuleDef[] = [
  { code: 'dashboard', name: 'Dashboard', description: 'Executive KPIs, metrics, and operational snapshots' },
  { code: 'company_settings', name: 'Company Settings', description: 'Company profile, logo, TIN/VAT, contact info, and default currency' },
  { code: 'users', name: 'User & Staff Management', description: 'Staff accounts, activation status, branch, warehouse, and department scopes' },
  { code: 'roles', name: 'Role & Permission Management', description: 'Role definitions, granular permissions, and staff role assignments' },
  { code: 'departments', name: 'Departments & Sub-Stores', description: 'Clinical & support department inventory, consumption, transfers, counts, and wastage' },
  { code: 'stock_requests', name: 'Stock Item Requests', description: 'Departmental Store Item Requests (SIR) to the Central Main Store' },
  { code: 'approvals', name: 'Approvals & Workflows', description: 'Multi-stage approval queues, policies, and authorization decisions' },
  { code: 'finance', name: 'Accounting & Finance', description: 'Chart of accounts, journal entries, expenses, supplier payments, and statements' },
  { code: 'procurement', name: 'Purchasing & Procurement', description: 'Requisitions, quotations, purchase orders, GRN receiving, and returns' },
  { code: 'inventory', name: 'Inventory & Stock Management', description: 'Central Main Store balances, batches, FEFO tracking, adjustments, and counts' },
  { code: 'warehouses', name: 'Warehouse Management', description: 'Stores, storage zones, racks, bins, and inter-warehouse transfers' },
  { code: 'pharmacy', name: 'Pharmacy', description: 'Prescriptions, batch dispensing, pharmacy POS, and medication history' },
  { code: 'optical', name: 'Optical Shop', description: 'Frames, lenses, eyewear catalog, optical orders, discounts, refunds, and warranties' },
  { code: 'workshop', name: 'Optical Workshop', description: 'Lens surfacing, edging jobs, technician assignment, and QC checks' },
  { code: 'sales_pos', name: 'Sales & POS', description: 'Cash registers, shifts, payments, receipts, returns, and discounts' },
  { code: 'suppliers', name: 'Suppliers', description: 'Vendor directory, ratings, quotations, and supplier accounts' },
  { code: 'customers', name: 'Customers', description: 'Patients, walk-in customers, credit limits, and prescriptions' },
  { code: 'reports', name: 'Reports & Analytics', description: 'Valuation reports, shift reconciliations, CSV/PDF exports' },
  { code: 'notifications', name: 'Notifications', description: 'Low-stock alerts, expiry notices, ready-for-collection alerts' },
  { code: 'system_config', name: 'System Configuration', description: 'Organization structure, branches, departments setup, audit logs, and database status' },
];

export const RBAC_ACTIONS: PermissionActionDef[] = [
  { code: 'read', label: 'View / Read' },
  { code: 'create', label: 'Create / Add' },
  { code: 'update', label: 'Edit / Update' },
  { code: 'delete', label: 'Delete' },
  { code: 'approve', label: 'Approve' },
  { code: 'reject', label: 'Reject' },
  { code: 'issue', label: 'Issue / Dispatch' },
  { code: 'print', label: 'Print' },
  { code: 'export', label: 'Export' },
  { code: 'import', label: 'Import' },
  { code: 'cancel', label: 'Cancel' },
  { code: 'refund', label: 'Refund' },
  { code: 'manage', label: 'Manage / Configure' },
];

export interface CanonicalPermission {
  code: string;
  moduleCode: string;
  moduleName: string;
  actionCode: string;
  actionLabel: string;
  description: string;
}

export function buildCanonicalPermissions(): CanonicalPermission[] {
  const list: CanonicalPermission[] = [];
  for (const mod of RBAC_MODULES) {
    for (const act of RBAC_ACTIONS) {
      list.push({
        code: `${mod.code}:${act.code}`,
        moduleCode: mod.code,
        moduleName: mod.name,
        actionCode: act.code,
        actionLabel: act.label,
        description: `${act.label} access in ${mod.name}`,
      });
    }
  }
  return list;
}

export const ALL_GRANULAR_PERMISSION_CODES = buildCanonicalPermissions().map((p) => p.code);

export const SYSTEM_ROLE_CODES = new Set([
  'SUPER_ADMIN',
  'BRANCH_MANAGER',
  'SUPPLY_CHAIN_MGR',
  'STORE_MANAGER',
  'PHARMACIST',
  'OPTICAL_MANAGER',
  'OPTICAL_CASHIER',
  'OPTICIAN',
  'WORKSHOP_SUPERVISOR',
  'QC_INSPECTOR',
  'WORKSHOP_TECH',
  'FINANCE_MANAGER',
  'DEPARTMENT_HEAD',
]);

export const ROLE_DESCRIPTIONS: Record<string, string> = {
  SUPER_ADMIN: 'Complete unrestricted system access across all settings, roles, modules, stores, and departments.',
  BRANCH_MANAGER: 'Branch oversight covering approvals, inventory visibility, optical/workshop review, and reporting.',
  SUPPLY_CHAIN_MGR: 'End-to-end procurement, suppliers, Central Main Store transfers, approvals, and stock governance.',
  STORE_MANAGER: 'Central Main Store operations, GRN receiving, batch control, and reviewing/approving/issuing departmental item requests.',
  PHARMACIST: 'Ophthalmic pharmacy dispensing, prescription validation, batch selection, POS billing, and pharmacy stock requests.',
  OPTICAL_MANAGER: 'Optical retail operations, pricing, discount approvals, refunds, workshop oversight, and optical stock requests.',
  OPTICAL_CASHIER: 'Optical POS checkout, customer registration, receipts, and cash register shifts.',
  OPTICIAN: 'Clinical prescriptions, refraction verification, optical orders, and customer care.',
  WORKSHOP_SUPERVISOR: 'Workshop job queue assignment, material issues, surfacing oversight, and QC release.',
  QC_INSPECTOR: 'Final quality inspection, lens power tolerance verification, and exception sign-off.',
  WORKSHOP_TECH: 'Lens edging, mounting, workshop material consumption, and job stage updates.',
  FINANCE_MANAGER: 'General ledger, journals, expenses, supplier payments, financial approvals, and audit reporting.',
  DEPARTMENT_HEAD: 'Strictly isolated department leadership: manage assigned department stock and submit Store Item Requests only.',
};

/**
 * Centralized semantic mapping between legacy/short ERP permission codes and granular module:action codes.
 * Shared identically across backend middleware and frontend AuthContext so permission changes take
 * effect immediately without requiring re-login or duplicated logic.
 */
export const PERMISSION_EQUIVALENTS: Record<string, string[]> = {
  // Organization & system settings
  'org:read': ['company_settings:read', 'system_config:read'],
  'org:write': ['company_settings:update', 'company_settings:manage', 'system_config:create', 'system_config:update', 'system_config:manage'],
  'company_settings:read': ['company_settings:manage'],
  'company_settings:update': ['company_settings:manage'],
  'company_settings:manage': [],
  'system_config:read': ['system_config:manage'],
  'system_config:write': ['system_config:create', 'system_config:update', 'system_config:manage'],

  // Users, roles & audit logs
  'users:read': ['users:manage'],
  'users:write': ['users:create', 'users:update', 'users:delete', 'users:manage'],
  'roles:read': ['roles:manage'],
  'roles:write': ['roles:create', 'roles:update', 'roles:delete', 'roles:manage'],
  'audit:read': ['system_config:read', 'roles:manage', 'users:manage'],

  // Products & Catalog
  'products:read': ['inventory:read', 'optical:read', 'pharmacy:read', 'procurement:read', 'workshop:read', 'stock_requests:read'],
  'products:write': ['inventory:create', 'inventory:update', 'inventory:manage'],

  // Warehouses & Central Main Store
  'warehouses:read': ['warehouses:manage', 'inventory:read'],
  'warehouses:write': ['warehouses:create', 'warehouses:update', 'warehouses:manage'],
  'warehouses:approve': ['warehouses:manage'],

  // Inventory
  'inventory:read': ['inventory:manage', 'warehouses:read'],
  'inventory:write': ['inventory:create', 'inventory:update', 'inventory:delete', 'inventory:manage'],
  'inventory:approve': ['inventory:manage'],
  'inventory:issue': ['inventory:manage'],

  // Procurement & Suppliers
  'procurement:read': ['procurement:manage', 'suppliers:read'],
  'procurement:write': ['procurement:create', 'procurement:update', 'procurement:manage', 'suppliers:create', 'suppliers:update'],
  'procurement:approve': ['procurement:manage'],
  'procurement:reject': ['procurement:manage'],
  'procurement:receive': ['procurement:create', 'procurement:update', 'inventory:create', 'procurement:manage'],

  // Inter-warehouse transfers
  'transfers:read': ['warehouses:read', 'inventory:read'],
  'transfers:write': ['warehouses:create', 'warehouses:update', 'warehouses:issue', 'inventory:issue', 'warehouses:manage'],
  'transfers:approve': ['warehouses:approve', 'inventory:approve', 'warehouses:manage'],

  // Departments & sub-store operations (strictly isolated from Central Main Store inventory:write)
  'departments:read': ['departments:manage', 'stock_requests:read'],
  'departments:write': ['departments:create', 'departments:update', 'departments:manage'],
  'departments:issue': ['departments:issue', 'departments:manage', 'stock_requests:issue', 'inventory:issue'],
  'departments:approve': ['departments:approve', 'departments:manage', 'stock_requests:approve'],
  'departments:reject': ['departments:reject', 'departments:manage', 'stock_requests:reject'],

  // Stock Item Requests (SIR)
  'stock_requests:read': ['stock_requests:manage', 'departments:read'],
  'stock_requests:create': ['stock_requests:manage', 'departments:create'],
  'stock_requests:update': ['stock_requests:manage', 'departments:update'],
  'stock_requests:delete': ['stock_requests:manage', 'departments:delete'],
  'stock_requests:approve': ['stock_requests:manage', 'departments:approve', 'approvals:approve'],
  'stock_requests:reject': ['stock_requests:manage', 'departments:reject', 'approvals:reject'],
  'stock_requests:issue': ['stock_requests:manage', 'departments:issue', 'inventory:issue'],

  // Pharmacy
  'pharmacy:read': ['pharmacy:manage', 'customers:read'],
  'pharmacy:write': ['pharmacy:create', 'pharmacy:update', 'pharmacy:manage', 'sales_pos:create'],

  // Optical Shop
  'optical:read': ['optical:manage', 'sales_pos:read'],
  'optical:write': ['optical:create', 'optical:update', 'optical:manage'],
  'optical:pos': ['optical:create', 'sales_pos:create', 'sales_pos:manage'],
  'optical:rx_write': ['optical:create', 'optical:update', 'customers:update'],
  'optical:rx_verify': ['optical:approve', 'optical:manage'],
  'optical:discount_approve': ['sales_pos:approve', 'optical:approve', 'optical:manage'],
  'optical:refund_approve': ['sales_pos:refund', 'optical:refund', 'optical:manage'],
  'optical:price_write': ['optical:update', 'optical:manage'],
  'optical:cost_view': ['finance:read', 'optical:manage'],

  // Workshop
  'workshop:read': ['workshop:manage'],
  'workshop:write': ['workshop:create', 'workshop:update', 'workshop:manage'],
  'workshop:assign': ['workshop:update', 'workshop:issue', 'workshop:manage'],
  'workshop:qc': ['workshop:approve', 'workshop:reject', 'workshop:manage'],

  // Finance
  'finance:read': ['finance:manage'],
  'finance:write': ['finance:create', 'finance:update', 'finance:approve', 'finance:manage'],

  // Approvals engine
  'approvals:read': ['approvals:manage', 'approvals:approve', 'approvals:reject', 'approvals:act'],
  'approvals:act': [
    'approvals:approve',
    'approvals:reject',
    'approvals:manage',
    'finance:approve',
    'procurement:approve',
    'inventory:approve',
    'warehouses:approve',
    'stock_requests:approve',
    'departments:approve',
    'system_config:approve',
    'system_config:reject',
  ],

  // Reports
  'reports:read': ['reports:export', 'reports:print', 'reports:manage'],
};

/**
 * Permissions that grant organization/branch-wide oversight over departmental records
 * when the user does not have explicit single-department confinement in user_department_access.
 */
export const ORG_WIDE_DEPARTMENT_OVERSIGHT_PERMS = [
  'departments:manage',
  'departments:approve',
  'departments:issue',
  'stock_requests:approve',
  'stock_requests:issue',
  'warehouses:manage',
  'approvals:act',
  'approvals:approve',
  'finance:read',
  'finance:manage',
] as const;

export function hasPermissionMatch(userPermissions: string[], required: string): boolean {
  if (userPermissions.includes('*')) return true;
  if (userPermissions.includes(required)) return true;

  // Module-level manage wildcard (e.g., inventory:manage satisfies inventory:create)
  const [reqMod] = required.split(':');
  if (reqMod && userPermissions.includes(`${reqMod}:manage`)) return true;

  // Semantic equivalents
  const equivalents = PERMISSION_EQUIVALENTS[required] || [];
  for (const eq of equivalents) {
    if (userPermissions.includes(eq)) return true;
  }
  return false;
}

/**
 * Expands a role's legacy short codes into canonical granular module:action codes
 * so newly initialized and audited roles show accurate checkboxes in the RBAC matrix.
 */
export function expandLegacyToGranular(codes: string[]): string[] {
  if (codes.includes('*')) return [...ALL_GRANULAR_PERMISSION_CODES];
  const out = new Set<string>();
  const validSet = new Set(ALL_GRANULAR_PERMISSION_CODES);

  for (const c of codes) {
    if (validSet.has(c)) {
      out.add(c);
      continue;
    }
    if (c === 'org:read') {
      out.add('company_settings:read');
      out.add('system_config:read');
      out.add('dashboard:read');
    } else if (c === 'org:write') {
      out.add('company_settings:read');
      out.add('company_settings:update');
      out.add('company_settings:manage');
      out.add('system_config:read');
      out.add('system_config:create');
      out.add('system_config:update');
      out.add('system_config:manage');
    } else if (c === 'products:read' || c === 'inventory:read') {
      out.add('inventory:read');
    } else if (c === 'products:write' || c === 'inventory:write') {
      out.add('inventory:read');
      out.add('inventory:create');
      out.add('inventory:update');
    } else if (c === 'warehouses:read') {
      out.add('warehouses:read');
    } else if (c === 'warehouses:write' || c === 'transfers:write') {
      out.add('warehouses:read');
      out.add('warehouses:create');
      out.add('warehouses:update');
      out.add('warehouses:issue');
    } else if (c === 'transfers:approve') {
      out.add('warehouses:approve');
      out.add('inventory:approve');
    } else if (c === 'departments:read') {
      out.add('departments:read');
      out.add('stock_requests:read');
    } else if (c === 'departments:write') {
      out.add('departments:read');
      out.add('departments:create');
      out.add('departments:update');
      out.add('departments:print');
      out.add('departments:export');
      out.add('stock_requests:read');
      out.add('stock_requests:create');
      out.add('stock_requests:update');
      out.add('stock_requests:delete');
      out.add('stock_requests:print');
      out.add('stock_requests:export');
    } else if (c === 'departments:issue') {
      out.add('departments:read');
      out.add('departments:issue');
      out.add('stock_requests:read');
      out.add('stock_requests:issue');
      out.add('inventory:issue');
    } else if (c === 'departments:approve') {
      out.add('departments:read');
      out.add('departments:approve');
      out.add('departments:reject');
      out.add('stock_requests:read');
      out.add('stock_requests:approve');
      out.add('stock_requests:reject');
    } else if (c === 'procurement:read') {
      out.add('procurement:read');
      out.add('suppliers:read');
    } else if (c === 'procurement:write') {
      out.add('procurement:read');
      out.add('procurement:create');
      out.add('procurement:update');
      out.add('suppliers:read');
      out.add('suppliers:create');
      out.add('suppliers:update');
    } else if (c === 'procurement:approve') {
      out.add('procurement:approve');
      out.add('procurement:reject');
    } else if (c === 'procurement:receive') {
      out.add('procurement:read');
      out.add('procurement:create');
      out.add('procurement:update');
      out.add('inventory:read');
      out.add('inventory:create');
    } else if (c === 'pharmacy:read') {
      out.add('pharmacy:read');
      out.add('customers:read');
    } else if (c === 'pharmacy:write') {
      out.add('pharmacy:read');
      out.add('pharmacy:create');
      out.add('pharmacy:update');
      out.add('pharmacy:issue');
      out.add('pharmacy:print');
      out.add('sales_pos:read');
      out.add('sales_pos:create');
      out.add('sales_pos:print');
      out.add('customers:create');
    } else if (c === 'optical:read') {
      out.add('optical:read');
      out.add('customers:read');
    } else if (c === 'optical:write' || c === 'optical:pos') {
      out.add('optical:read');
      out.add('optical:create');
      out.add('optical:update');
      out.add('sales_pos:read');
      out.add('sales_pos:create');
      out.add('sales_pos:print');
      out.add('customers:create');
    } else if (c === 'optical:rx_write') {
      out.add('optical:read');
      out.add('optical:create');
      out.add('optical:update');
      out.add('customers:update');
    } else if (c === 'optical:rx_verify') {
      out.add('optical:approve');
    } else if (c === 'optical:discount_approve') {
      out.add('sales_pos:approve');
      out.add('optical:approve');
    } else if (c === 'optical:refund_approve') {
      out.add('sales_pos:refund');
      out.add('optical:refund');
    } else if (c === 'optical:price_write') {
      out.add('optical:update');
    } else if (c === 'optical:cost_view') {
      out.add('optical:read');
      out.add('finance:read');
    } else if (c === 'workshop:read') {
      out.add('workshop:read');
    } else if (c === 'workshop:write' || c === 'workshop:assign') {
      out.add('workshop:read');
      out.add('workshop:create');
      out.add('workshop:update');
      out.add('workshop:issue');
    } else if (c === 'workshop:qc') {
      out.add('workshop:approve');
      out.add('workshop:reject');
    } else if (c === 'finance:read') {
      out.add('finance:read');
    } else if (c === 'finance:write') {
      out.add('finance:read');
      out.add('finance:create');
      out.add('finance:update');
      out.add('finance:approve');
      out.add('finance:reject');
      out.add('finance:print');
      out.add('finance:export');
    } else if (c === 'reports:read') {
      out.add('reports:read');
      out.add('reports:print');
      out.add('reports:export');
    } else if (c === 'approvals:act') {
      out.add('approvals:read');
      out.add('approvals:approve');
      out.add('approvals:reject');
      out.add('procurement:approve');
      out.add('procurement:reject');
      out.add('warehouses:approve');
      out.add('inventory:approve');
      out.add('finance:approve');
    }
  }
  return Array.from(out);
}
