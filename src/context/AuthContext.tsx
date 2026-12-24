import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { apiRequest, registerForbiddenHandler, registerUnauthorizedHandler, setAuthTokens } from '../api/client';

export interface AuthUser {
  userId: string;
  organizationId: string;
  email: string;
  fullName: string;
  roleCode: string;
  roleCodes?: string[];
  roleNames?: string[];
  isSuperAdmin: boolean;
  permissions: string[];
  allowedBranchIds: string[];
  allowedWarehouseIds: string[];
  allowedDepartmentIds?: string[];
  hasOrgWideDepartmentAccess?: boolean;
}

export interface OrganizationProfile {
  id: string;
  code: string;
  name: string;
  currency: string;
  costing_method: string;
  tin?: string | null;
  tax_id?: string | null;
  vat_number?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  address?: string | null;
  logo_data_url?: string | null;
  updated_at?: string | null;
}

export interface OrgSummaryData {
  organization: OrganizationProfile;
  branches: Array<{ id: string; code: string; name: string; is_head_office: number; doc_prefix: string; manager_name?: string }>;
  departments: Array<{ id: string; branch_id: string; code: string; name: string; dept_type: string; branch_name: string }>;
  businessUnits: Array<{ id: string; branch_id: string; code: string; name: string; unit_type: string; branch_name: string }>;
  warehouses: Array<{ id: string; branch_id: string; code: string; name: string; warehouse_type: string; branch_name: string; manager_name?: string }>;
}

const CLIENT_PERMISSION_EQUIVALENTS: Record<string, string[]> = {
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

  // Departments & sub-store operations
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

function checkPermission(user: AuthUser | null, required: string): boolean {
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  const perms = user.permissions || [];
  if (perms.includes('*') || perms.includes(required)) return true;
  const [reqMod] = required.split(':');
  if (reqMod && perms.includes(`${reqMod}:manage`)) return true;
  const equivalents = CLIENT_PERMISSION_EQUIVALENTS[required] || [];
  return equivalents.some((eq) => perms.includes(eq));
}

interface AuthContextValue {
  user: AuthUser | null;
  orgSummary: OrgSummaryData | null;
  initialized: boolean | null;
  requiresPasscode: boolean;
  loading: boolean;
  selectedBranchId: string;
  selectedWarehouseId: string;
  setSelectedBranchId: (id: string) => void;
  setSelectedWarehouseId: (id: string) => void;
  refreshOrgSummary: () => Promise<void>;
  refreshUser: () => Promise<void>;
  can: (...permissions: string[]) => boolean;
  completeAuth: (data: { accessToken: string; refreshToken?: string; user: AuthUser }) => Promise<void>;
  logout: () => Promise<void>;
  recheckBootstrap: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [orgSummary, setOrgSummary] = useState<OrgSummaryData | null>(null);
  const [initialized, setInitialized] = useState<boolean | null>(null);
  const [requiresPasscode, setRequiresPasscode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selectedBranchId, setSelectedBranchId] = useState('');
  const [selectedWarehouseId, setSelectedWarehouseId] = useState('');

  const refreshOrgSummary = useCallback(async () => {
    const data = await apiRequest<OrgSummaryData>('/api/org/summary');
    setOrgSummary(data);
    setSelectedBranchId((prev) => {
      if (prev && data.branches.some((b) => b.id === prev)) return prev;
      return data.branches[0]?.id || '';
    });
    setSelectedWarehouseId((prev) => {
      if (prev && data.warehouses.some((w) => w.id === prev)) return prev;
      return '';
    });
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const data = await apiRequest<{ user: AuthUser }>('/api/auth/me');
      setUser(data.user);
    } catch {
      // ignore transient error
    }
  }, []);

  const can = useCallback(
    (...permissions: string[]) => {
      if (permissions.length === 0) return true;
      return permissions.some((p) => checkPermission(user, p));
    },
    [user],
  );

  const recheckBootstrap = useCallback(async () => {
    try {
      const status = await apiRequest<{ initialized: boolean; requiresPasscode: boolean }>('/api/auth/bootstrap-status', {
        skipAuth: true,
      });
      setInitialized(status.initialized);
      setRequiresPasscode(status.requiresPasscode);
      if (status.initialized) {
        try {
          const ref = await apiRequest<{ accessToken: string; refreshToken?: string; user: AuthUser }>('/api/auth/refresh', {
            method: 'POST',
            skipAuth: true,
            body: {},
          });
          setAuthTokens(ref.accessToken, ref.refreshToken);
          setUser(ref.user);
          await refreshOrgSummary();
        } catch {
          setUser(null);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [refreshOrgSummary]);

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      setAuthTokens(null, null);
      setUser(null);
      setOrgSummary(null);
    });
    registerForbiddenHandler(() => {
      void refreshUser();
    });
    void recheckBootstrap();
  }, [recheckBootstrap, refreshUser]);

  // Keep active user's permissions synchronized with backend role changes without requiring re-login
  useEffect(() => {
    if (!user?.userId) return;
    const sync = () => {
      if (document.visibilityState === 'visible') {
        void refreshUser();
      }
    };
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    const interval = window.setInterval(sync, 15_000);
    return () => {
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
      window.clearInterval(interval);
    };
  }, [user?.userId, refreshUser]);

  const completeAuth = useCallback(
    async (data: { accessToken: string; refreshToken?: string; user: AuthUser }) => {
      setAuthTokens(data.accessToken, data.refreshToken);
      setUser(data.user);
      setInitialized(true);
      await refreshOrgSummary();
    },
    [refreshOrgSummary],
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST', body: {} });
    } catch {
      // ignore
    }
    setAuthTokens(null, null);
    setUser(null);
    setOrgSummary(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        orgSummary,
        initialized,
        requiresPasscode,
        loading,
        selectedBranchId,
        selectedWarehouseId,
        setSelectedBranchId: (id) => {
          setSelectedBranchId(id);
          setSelectedWarehouseId('');
        },
        setSelectedWarehouseId,
        refreshOrgSummary,
        refreshUser,
        can,
        completeAuth,
        logout,
        recheckBootstrap,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
