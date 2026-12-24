import React from 'react';
import {
  LayoutDashboard,
  Building2,
  Package,
  Warehouse,
  Boxes,
  ShoppingCart,
  ArrowLeftRight,
  Stethoscope,
  Pill,
  Glasses,
  Wrench,
  Landmark,
  CheckSquare,
  BarChart3,
  ShieldCheck,
  Settings,
  KeyRound,
} from 'lucide-react';

export interface NavItemConfig {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  permissions: string[];
}

/**
 * Single source of truth mapping routes to their required permissions.
 * Used identically by sidebar navigation (ErpLayout) and direct-URL route guards (App).
 */
export const NAV_ITEMS: NavItemConfig[] = [
  { to: '/', label: 'Executive Dashboard', icon: LayoutDashboard, permissions: ['dashboard:read', 'reports:read'] },
  { to: '/organization', label: 'Org & Branches', icon: Building2, permissions: ['system_config:read', 'org:read'] },
  { to: '/products', label: 'Product Master', icon: Package, permissions: ['products:read', 'inventory:read'] },
  { to: '/warehouses', label: 'Warehouses & Bins', icon: Warehouse, permissions: ['warehouses:read', 'inventory:read'] },
  { to: '/inventory', label: 'Inventory Ledger', icon: Boxes, permissions: ['inventory:read'] },
  { to: '/procurement', label: 'Procurement & GRN', icon: ShoppingCart, permissions: ['procurement:read', 'suppliers:read'] },
  { to: '/transfers', label: 'Stock Transfers', icon: ArrowLeftRight, permissions: ['transfers:read', 'warehouses:read', 'inventory:read'] },
  { to: '/departments', label: 'Dept Inventory', icon: Stethoscope, permissions: ['departments:read', 'stock_requests:read', 'inventory:read'] },
  { to: '/pharmacy', label: 'Eye Pharmacy POS', icon: Pill, permissions: ['pharmacy:read'] },
  { to: '/optical', label: 'Optical Shop & POS', icon: Glasses, permissions: ['optical:read'] },
  { to: '/workshop', label: 'Optical Workshop & QC', icon: Wrench, permissions: ['workshop:read'] },
  { to: '/finance', label: 'Finance & GL', icon: Landmark, permissions: ['finance:read'] },
  { to: '/approvals', label: 'Approval Engine', icon: CheckSquare, permissions: ['approvals:read', 'approvals:act', 'approvals:approve', 'approvals:reject', 'system_config:read'] },
  { to: '/reports', label: 'Reports & Analytics', icon: BarChart3, permissions: ['reports:read'] },
  { to: '/company-settings', label: 'App Settings', icon: Settings, permissions: ['company_settings:read', 'company_settings:update', 'company_settings:manage', 'org:write'] },
  { to: '/rbac', label: 'Roles & Permissions', icon: KeyRound, permissions: ['roles:read', 'roles:manage', 'users:read', 'users:manage'] },
  { to: '/security', label: 'Users & Audit Trail', icon: ShieldCheck, permissions: ['users:read', 'roles:read', 'audit:read', 'system_config:read'] },
];

export const ROUTE_PERMISSIONS: Record<string, string[]> = {
  ...Object.fromEntries(NAV_ITEMS.map((item) => [item.to, item.permissions])),
  '/app-settings': ['company_settings:read', 'company_settings:update', 'company_settings:manage', 'org:write'],
};

export function resolveHomePath(can: (...permissions: string[]) => boolean): string {
  const firstAllowed = NAV_ITEMS.find((item) => can(...item.permissions));
  return firstAllowed?.to || '/departments';
}
