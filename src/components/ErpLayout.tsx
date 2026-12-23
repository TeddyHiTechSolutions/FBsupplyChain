import React, { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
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
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const NAV_ITEMS: Array<{
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  permissions?: string[];
}> = [
  { to: '/', label: 'Executive Dashboard', icon: LayoutDashboard, permissions: ['dashboard:read', 'org:read'] },
  { to: '/organization', label: 'Org & Branches', icon: Building2, permissions: ['system_config:read', 'org:read'] },
  { to: '/products', label: 'Product Master', icon: Package, permissions: ['products:read', 'inventory:read'] },
  { to: '/warehouses', label: 'Warehouses & Bins', icon: Warehouse, permissions: ['warehouses:read', 'inventory:read'] },
  { to: '/inventory', label: 'Inventory Ledger', icon: Boxes, permissions: ['inventory:read'] },
  { to: '/procurement', label: 'Procurement & GRN', icon: ShoppingCart, permissions: ['procurement:read', 'suppliers:read'] },
  { to: '/transfers', label: 'Stock Transfers', icon: ArrowLeftRight, permissions: ['transfers:read', 'warehouses:read', 'inventory:read'] },
  { to: '/departments', label: 'Dept Inventory', icon: Stethoscope, permissions: ['departments:read', 'inventory:read'] },
  { to: '/pharmacy', label: 'Eye Pharmacy POS', icon: Pill, permissions: ['pharmacy:read', 'sales_pos:read'] },
  { to: '/optical', label: 'Optical Shop & POS', icon: Glasses, permissions: ['optical:read', 'sales_pos:read'] },
  { to: '/workshop', label: 'Optical Workshop & QC', icon: Wrench, permissions: ['workshop:read'] },
  { to: '/finance', label: 'Finance & GL', icon: Landmark, permissions: ['finance:read'] },
  { to: '/approvals', label: 'Approval Engine', icon: CheckSquare, permissions: ['approvals:act', 'system_config:read', 'dashboard:read'] },
  { to: '/reports', label: 'Reports & Analytics', icon: BarChart3, permissions: ['reports:read'] },
  { to: '/company-settings', label: 'App Settings', icon: Settings, permissions: ['company_settings:read', 'company_settings:update', 'company_settings:manage', 'org:write', 'products:write'] },
  { to: '/rbac', label: 'Roles & Permissions', icon: KeyRound, permissions: ['roles:read', 'roles:manage', 'users:read', 'users:manage'] },
  { to: '/security', label: 'Users & Audit Trail', icon: ShieldCheck, permissions: ['users:read', 'roles:read', 'org:read'] },
];

export function ErpLayout({ children }: { children: React.ReactNode }) {
  const {
    user,
    orgSummary,
    selectedBranchId,
    selectedWarehouseId,
    setSelectedBranchId,
    setSelectedWarehouseId,
    can,
    logout,
  } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const visibleNavItems = NAV_ITEMS.filter((item) => !item.permissions || can(...item.permissions));
  const currentNav = NAV_ITEMS.find((n) => n.to === location.pathname) || NAV_ITEMS[0];
  const filteredWarehouses =
    orgSummary?.warehouses.filter((w) => !selectedBranchId || w.branch_id === selectedBranchId) || [];

  // Close mobile navigation drawer on route transition
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  // Close mobile navigation drawer on Escape key
  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const brandMark = (
    <button
      type="button"
      onClick={() => {
        navigate('/');
        setMobileOpen(false);
      }}
      className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
    >
      {orgSummary?.organization.logo_data_url ? (
        <img
          src={orgSummary.organization.logo_data_url}
          alt={orgSummary.organization.name}
          className="w-7 h-7 rounded bg-white object-contain p-0.5 shrink-0"
        />
      ) : (
        <svg viewBox="0 0 28 28" className="w-7 h-7 shrink-0" fill="none">
          <rect width="28" height="28" rx="6" fill="#1D4ED8" />
          <path
            d="M5 14C7.8 9.5 10.8 7.5 14 7.5C17.2 7.5 20.2 9.5 23 14C20.2 18.5 17.2 20.5 14 20.5C10.8 20.5 7.8 18.5 5 14Z"
            stroke="#FFFFFF"
            strokeWidth="1.75"
          />
          <circle cx="14" cy="14" r="3" fill="#FFFFFF" />
        </svg>
      )}
      <span className="font-semibold text-sm tracking-tight text-white truncate max-w-[160px]">
        {orgSummary?.organization.name || 'OptiCare ERP'}
      </span>
    </button>
  );

  const renderNavLinks = (isCollapsed: boolean) => (
    <nav className="flex-1 overflow-y-auto py-3 px-2 space-y-0.5">
      {visibleNavItems.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-2.5 px-2.5 py-2.5 lg:py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                isActive ? 'bg-blue-700 text-white' : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
              }`
            }
            title={isCollapsed ? item.label : undefined}
          >
            <Icon className="w-4 h-4 shrink-0" />
            {!isCollapsed && <span className="truncate">{item.label}</span>}
          </NavLink>
        );
      })}
    </nav>
  );

  const renderUserFooter = (isCollapsed: boolean) => (
    <div className="p-3 border-t border-slate-800/80">
      {!isCollapsed && user && (
        <div className="mb-2">
          <div className="text-xs font-semibold text-white truncate">{user.fullName}</div>
          <div className="text-[11px] text-slate-400 truncate">
            {user.roleNames && user.roleNames.length > 1
              ? `${user.roleNames[0]} +${user.roleNames.length - 1}`
              : user.roleNames?.[0] || user.roleCode.replace(/_/g, ' ')}
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={() => void logout()}
        className="w-full flex items-center justify-center gap-2 px-2.5 py-2 lg:py-1.5 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
      >
        <LogOut className="w-3.5 h-3.5 shrink-0" />
        {!isCollapsed && <span>Sign Out</span>}
      </button>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Mobile / Tablet Backdrop Overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Mobile / Tablet Slide-Over Drawer */}
      <aside
        aria-label="Mobile Navigation"
        className={`fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] bg-[#0F1E36] text-slate-200 flex flex-col border-r border-slate-800 transition-transform duration-200 lg:hidden ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-slate-800/80 shrink-0">
          {brandMark}
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] -mr-2 text-slate-300 hover:text-white rounded-md hover:bg-slate-800"
            aria-label="Close navigation menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        {renderNavLinks(false)}
        {renderUserFooter(false)}
      </aside>

      {/* Desktop Collapsible Clinical Navy Sidebar */}
      <aside
        className={`hidden lg:flex ${
          collapsed ? 'w-16' : 'w-64'
        } shrink-0 bg-[#0F1E36] text-slate-200 flex-col border-r border-slate-800 transition-all duration-150`}
      >
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-slate-800/80">
          {!collapsed && brandMark}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="p-1.5 text-slate-400 hover:text-white rounded hover:bg-slate-800"
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        {renderNavLinks(collapsed)}
        {renderUserFooter(collapsed)}
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Mobile Drawer Toggle + Breadcrumb on left — Org/Branch/Warehouse scope on right */}
        <header className="bg-white border-b border-slate-200 px-3 sm:px-6 py-2.5 lg:py-0 lg:h-14 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-4 shrink-0">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden inline-flex items-center justify-center min-h-[40px] min-w-[40px] -ml-1.5 rounded-md text-slate-700 hover:bg-slate-100 shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="hidden sm:inline text-slate-500 truncate">
              {orgSummary?.organization.name || 'Hospital Network'}
            </span>
            <span className="hidden sm:inline text-slate-300">/</span>
            <span className="font-semibold text-slate-900 truncate">{currentNav.label}</span>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 sm:gap-3 w-full sm:w-auto shrink-0">
            <select
              aria-label="Select Branch"
              value={selectedBranchId}
              onChange={(e) => setSelectedBranchId(e.target.value)}
              className="w-full sm:w-auto sm:max-w-[190px] min-h-[38px] sm:min-h-0 text-xs bg-white border border-slate-300 rounded-md px-2.5 py-1.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 truncate"
            >
              <option value="">All Branches ({orgSummary?.branches.length || 0})</option>
              {orgSummary?.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} · {b.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Select Warehouse"
              value={selectedWarehouseId}
              onChange={(e) => setSelectedWarehouseId(e.target.value)}
              className="w-full sm:w-auto sm:max-w-[190px] min-h-[38px] sm:min-h-0 text-xs bg-white border border-slate-300 rounded-md px-2.5 py-1.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 truncate"
            >
              <option value="">All Warehouses ({filteredWarehouses.length})</option>
              {filteredWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} · {w.name}
                </option>
              ))}
            </select>
          </div>
        </header>

        <main className="flex-1 p-3.5 sm:p-6 max-w-[1440px] w-full mx-auto space-y-5 sm:space-y-6">{children}</main>
      </div>
    </div>
  );
}
