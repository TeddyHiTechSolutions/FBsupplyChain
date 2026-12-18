import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { apiRequest, registerUnauthorizedHandler, setAuthTokens } from '../api/client';

export interface AuthUser {
  userId: string;
  organizationId: string;
  email: string;
  fullName: string;
  roleCode: string;
  isSuperAdmin: boolean;
  permissions: string[];
  allowedBranchIds: string[];
  allowedWarehouseIds: string[];
}

export interface OrgSummaryData {
  organization: { id: string; code: string; name: string; currency: string; costing_method: string };
  branches: Array<{ id: string; code: string; name: string; is_head_office: number; doc_prefix: string; manager_name?: string }>;
  departments: Array<{ id: string; branch_id: string; code: string; name: string; dept_type: string; branch_name: string }>;
  businessUnits: Array<{ id: string; branch_id: string; code: string; name: string; unit_type: string; branch_name: string }>;
  warehouses: Array<{ id: string; branch_id: string; code: string; name: string; warehouse_type: string; branch_name: string; manager_name?: string }>;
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
