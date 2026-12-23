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
  { code: 'users', name: 'User & Staff Management', description: 'Staff accounts, activation status, branch and warehouse scopes' },
  { code: 'roles', name: 'Role & Permission Management', description: 'Role definitions, granular permissions, and staff role assignments' },
  { code: 'finance', name: 'Accounting & Finance', description: 'Chart of accounts, journal entries, expenses, and financial statements' },
  { code: 'procurement', name: 'Purchasing & Procurement', description: 'Requisitions, purchase orders, GRN receiving, and invoices' },
  { code: 'inventory', name: 'Inventory & Stock Management', description: 'Stock balances, batches, FEFO tracking, adjustments, and counts' },
  { code: 'warehouses', name: 'Warehouse Management', description: 'Warehouses, storage zones, racks, bins, and transfers' },
  { code: 'pharmacy', name: 'Pharmacy', description: 'Prescriptions, batch dispensing, pharmacy POS, and medication history' },
  { code: 'optical', name: 'Optical Shop', description: 'Frames, lenses, eyewear catalog, optical orders, and warranties' },
  { code: 'workshop', name: 'Optical Workshop', description: 'Lens surfacing, edging jobs, technician assignment, and QC checks' },
  { code: 'sales_pos', name: 'Sales & POS', description: 'Cash registers, shifts, payments, receipts, returns, and discounts' },
  { code: 'suppliers', name: 'Suppliers', description: 'Vendor directory, ratings, quotations, and supplier payments' },
  { code: 'customers', name: 'Customers', description: 'Patients, walk-in customers, credit limits, and prescriptions' },
  { code: 'reports', name: 'Reports & Analytics', description: 'Valuation reports, shift reconciliations, CSV/PDF exports' },
  { code: 'notifications', name: 'Notifications', description: 'Low-stock alerts, expiry notices, ready-for-collection alerts' },
  { code: 'system_config', name: 'System Configuration', description: 'Branches, departments, approval workflows, and database status' },
];

export const RBAC_ACTIONS: PermissionActionDef[] = [
  { code: 'read', label: 'View / Read' },
  { code: 'create', label: 'Create / Add' },
  { code: 'update', label: 'Edit / Update' },
  { code: 'delete', label: 'Delete' },
  { code: 'approve', label: 'Approve' },
  { code: 'reject', label: 'Reject' },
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
  SUPER_ADMIN: 'Complete unrestricted system access across all branches, settings, roles, and modules.',
  BRANCH_MANAGER: 'Branch oversight covering approvals, inventory visibility, optical/workshop review, and reporting.',
  SUPPLY_CHAIN_MGR: 'End-to-end procurement, suppliers, warehouse transfers, and stock governance.',
  STORE_MANAGER: 'Warehouse operations, GRN receiving, batch control, and department stock issues.',
  PHARMACIST: 'Ophthalmic pharmacy dispensing, prescription validation, batch selection, and POS billing.',
  OPTICAL_MANAGER: 'Optical retail operations, pricing, discount approvals, refunds, and workshop oversight.',
  OPTICAL_CASHIER: 'Optical POS checkout, customer registration, receipts, and cash register shifts.',
  OPTICIAN: 'Clinical prescriptions, refraction verification, optical orders, and customer care.',
  WORKSHOP_SUPERVISOR: 'Workshop job queue assignment, material issues, surfacing oversight, and QC release.',
  QC_INSPECTOR: 'Final quality inspection, lens power tolerance verification, and exception sign-off.',
  WORKSHOP_TECH: 'Lens edging, mounting, workshop material consumption, and job stage updates.',
  FINANCE_MANAGER: 'General ledger, journals, expenses, financial approvals, and audit reporting.',
  DEPARTMENT_HEAD: 'Strictly isolated department leadership: monitor assigned department activities, stock, and Store Item Requests only.',
};

/**
 * Semantic mapping from legacy/short ERP permission codes (still used across existing routes)
 * to granular module:action permissions so changes in the RBAC matrix enforce immediately
 * on every backend API endpoint.
 */
export const PERMISSION_EQUIVALENTS: Record<string, string[]> = {
  'org:read': ['company_settings:read', 'system_config:read', 'dashboard:read'],
  'org:write': ['company_settings:update', 'company_settings:manage', 'system_config:create', 'system_config:update', 'system_config:manage'],
  'company_settings:read': ['org:read'],
  'company_settings:update': ['org:write', 'company_settings:manage'],
  'company_settings:manage': ['org:write'],
  'users:read': ['users:manage'],
  'users:write': ['users:create', 'users:update', 'users:delete', 'users:manage'],
  'roles:read': ['roles:manage'],
  'roles:write': ['roles:create', 'roles:update', 'roles:delete', 'roles:manage'],
  'products:read': ['inventory:read', 'optical:read', 'pharmacy:read'],
  'products:write': ['inventory:create', 'inventory:update', 'inventory:manage'],
  'warehouses:read': ['warehouses:manage', 'inventory:read'],
  'warehouses:write': ['warehouses:create', 'warehouses:update', 'warehouses:manage'],
  'inventory:read': ['inventory:manage', 'warehouses:read'],
  'inventory:write': ['inventory:create', 'inventory:update', 'inventory:delete', 'inventory:manage'],
  'procurement:read': ['procurement:manage', 'suppliers:read'],
  'procurement:write': ['procurement:create', 'procurement:update', 'procurement:manage', 'suppliers:create', 'suppliers:update'],
  'procurement:approve': ['procurement:manage'],
  'procurement:receive': ['procurement:create', 'procurement:update', 'inventory:create', 'procurement:manage'],
  'transfers:read': ['warehouses:read', 'inventory:read'],
  'transfers:write': ['warehouses:create', 'warehouses:update', 'inventory:update', 'warehouses:manage'],
  'transfers:approve': ['warehouses:approve', 'inventory:approve', 'warehouses:manage'],
  'departments:read': ['inventory:read'],
  'departments:write': ['inventory:create', 'inventory:update', 'inventory:manage'],
  'departments:issue': ['inventory:create', 'inventory:update', 'inventory:manage'],
  'departments:approve': ['inventory:approve', 'inventory:manage'],
  'pharmacy:read': ['pharmacy:manage', 'customers:read'],
  'pharmacy:write': ['pharmacy:create', 'pharmacy:update', 'pharmacy:manage', 'sales_pos:create'],
  'optical:read': ['optical:manage', 'sales_pos:read', 'customers:read'],
  'optical:write': ['optical:create', 'optical:update', 'optical:manage'],
  'optical:pos': ['optical:create', 'sales_pos:create', 'sales_pos:manage'],
  'optical:rx_write': ['optical:create', 'optical:update', 'customers:update'],
  'optical:rx_verify': ['optical:approve', 'optical:manage'],
  'optical:discount_approve': ['sales_pos:approve', 'optical:approve', 'optical:manage'],
  'optical:refund_approve': ['sales_pos:refund', 'optical:refund', 'optical:manage'],
  'optical:price_write': ['optical:update', 'optical:manage'],
  'optical:cost_view': ['optical:read', 'finance:read', 'optical:manage'],
  'workshop:read': ['workshop:manage'],
  'workshop:write': ['workshop:create', 'workshop:update', 'workshop:manage'],
  'workshop:assign': ['workshop:update', 'workshop:manage'],
  'workshop:qc': ['workshop:approve', 'workshop:reject', 'workshop:manage'],
  'finance:read': ['finance:manage'],
  'finance:write': ['finance:create', 'finance:update', 'finance:approve', 'finance:manage'],
  'approvals:act': ['finance:approve', 'procurement:approve', 'inventory:approve', 'warehouses:approve', 'system_config:approve', 'system_config:reject'],
  'reports:read': ['reports:export', 'reports:print', 'reports:manage'],
};

export function hasPermissionMatch(userPermissions: string[], required: string): boolean {
  if (userPermissions.includes('*')) return true;
  if (userPermissions.includes(required)) return true;

  // Check if user holds a module:manage wildcard
  const [reqMod] = required.split(':');
  if (reqMod && userPermissions.includes(`${reqMod}:manage`)) return true;

  // Check granular equivalents mapped to legacy required code
  const equivalents = PERMISSION_EQUIVALENTS[required] || [];
  for (const eq of equivalents) {
    if (userPermissions.includes(eq)) return true;
  }
  return false;
}

/**
 * Expands a role's legacy short codes into their corresponding granular module:action codes
 * so newly inspected default roles show accurate checked boxes in the RBAC UI matrix.
 */
export function expandLegacyToGranular(codes: string[]): string[] {
  if (codes.includes('*')) return [...ALL_GRANULAR_PERMISSION_CODES];
  const out = new Set<string>(codes);
  for (const c of codes) {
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
    } else if (c === 'transfers:approve' || c === 'departments:approve') {
      out.add('warehouses:approve');
      out.add('inventory:approve');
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
    } else if (c === 'pharmacy:read') {
      out.add('pharmacy:read');
      out.add('customers:read');
    } else if (c === 'pharmacy:write') {
      out.add('pharmacy:read');
      out.add('pharmacy:create');
      out.add('pharmacy:update');
      out.add('pharmacy:print');
      out.add('sales_pos:create');
      out.add('sales_pos:print');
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
    } else if (c === 'optical:discount_approve') {
      out.add('sales_pos:approve');
      out.add('optical:approve');
    } else if (c === 'optical:refund_approve') {
      out.add('sales_pos:refund');
      out.add('optical:refund');
    } else if (c === 'workshop:read') {
      out.add('workshop:read');
    } else if (c === 'workshop:write' || c === 'workshop:assign') {
      out.add('workshop:read');
      out.add('workshop:create');
      out.add('workshop:update');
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
    } else if (c === 'reports:read') {
      out.add('reports:read');
      out.add('reports:print');
      out.add('reports:export');
    } else if (c === 'approvals:act') {
      out.add('procurement:approve');
      out.add('procurement:reject');
      out.add('warehouses:approve');
      out.add('inventory:approve');
      out.add('finance:approve');
    }
  }
  return Array.from(out);
}
