import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { apiRequest, registerUnauthorizedHandler, setAuthTokens } from '../api/client';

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
  'departments:read': ['inventory:read', 'dashboard:read'],
  'departments:write': ['inventory:create', 'inventory:update', 'inventory:manage'],
  'departments:issue': ['inventory:create', 'inventory:update', 'inventory:manage'],
  'departments:approve': ['inventory:approve', 'inventory:manage'],
  'pharmacy:read': ['pharmacy:manage', 'customers:read'],
  'pharmacy:write': ['pharmacy:create', 'pharmacy:update', 'pharmacy:manage', 'sales_pos:create'],
  'optical:read': ['optical:manage', 'sales_pos:read', 'customers:read'],
  'optical:write': ['optical:create', 'optical:update', 'optical:manage'],
  'optical:pos': ['optical:create', 'sales_pos:create', 'sales_pos:manage'],
  'workshop:read': ['workshop:manage'],
  'workshop:write': ['workshop:create', 'workshop:update', 'workshop:manage'],
  'finance:read': ['finance:manage'],
  'finance:write': ['finance:create', 'finance:update', 'finance:approve', 'finance:manage'],
  'approvals:act': ['finance:approve', 'procurement:approve', 'inventory:approve', 'warehouses:approve', 'system_config:approve', 'system_config:reject'],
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
      return '';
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
    void recheckBootstrap();
  }, [recheckBootstrap]);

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
