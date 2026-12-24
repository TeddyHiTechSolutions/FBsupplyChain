import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ShieldAlert, ArrowLeft } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErpLayout } from './components/ErpLayout';
import { resolveHomePath, ROUTE_PERMISSIONS } from './config/navigation';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { OrganizationPage } from './pages/OrganizationPage';
import { ProductsPage } from './pages/ProductsPage';
import { WarehousesPage } from './pages/WarehousesPage';
import { InventoryPage } from './pages/InventoryPage';
import { ProcurementPage } from './pages/ProcurementPage';
import { TransfersPage } from './pages/TransfersPage';
import { DepartmentsPage } from './pages/DepartmentsPage';
import { PharmacyPage } from './pages/PharmacyPage';
import { OpticalPage } from './pages/OpticalPage';
import { WorkshopPage } from './pages/WorkshopPage';
import { FinancePage } from './pages/FinancePage';
import { ApprovalsPage, ReportsPage, SecurityPage } from './pages/ApprovalsReportsSecurityPages';
import { CompanySettingsPage } from './pages/CompanySettingsPage';
import { RbacPage } from './pages/RbacPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
    },
  },
});

function AccessDenied({ fallbackPath }: { fallbackPath: string }) {
  const navigate = useNavigate();
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-8 sm:p-10 max-w-lg mx-auto my-8 text-center space-y-4">
      <div className="w-12 h-12 rounded-full bg-red-50 border border-red-200 text-red-700 flex items-center justify-center mx-auto">
        <ShieldAlert className="w-6 h-6" />
      </div>
      <div className="space-y-1">
        <h1 className="text-lg font-bold text-slate-900">Access Denied</h1>
        <p className="text-xs text-slate-600 leading-relaxed">
          Your current role does not include permission to open this module. Contact your system administrator if you need access.
        </p>
      </div>
      <button
        type="button"
        onClick={() => navigate(fallbackPath, { replace: true })}
        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Return to Authorized Workspace
      </button>
    </div>
  );
}

function ProtectedRoute({
  path,
  homePath,
  children,
}: {
  path: string;
  homePath: string;
  children: React.ReactElement;
}) {
  const { can } = useAuth();
  const required = ROUTE_PERMISSIONS[path] || [];
  if (required.length > 0 && !can(...required)) {
    return <AccessDenied fallbackPath={homePath} />;
  }
  return children;
}

function AppShell() {
  const { user, loading, can } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-600">
        Loading OptiCare Enterprise ERP...
      </div>
    );
  }

  if (!user) {
    return <AuthPage />;
  }

  const canViewDashboard = can(...(ROUTE_PERMISSIONS['/'] || ['dashboard:read']));
  const homePath = resolveHomePath(can);

  return (
    <ErpLayout>
      <Routes>
        <Route
          path="/"
          element={canViewDashboard ? <DashboardPage /> : <Navigate to={homePath} replace />}
        />
        <Route path="/organization" element={<ProtectedRoute path="/organization" homePath={homePath}><OrganizationPage /></ProtectedRoute>} />
        <Route path="/products" element={<ProtectedRoute path="/products" homePath={homePath}><ProductsPage /></ProtectedRoute>} />
        <Route path="/warehouses" element={<ProtectedRoute path="/warehouses" homePath={homePath}><WarehousesPage /></ProtectedRoute>} />
        <Route path="/inventory" element={<ProtectedRoute path="/inventory" homePath={homePath}><InventoryPage /></ProtectedRoute>} />
        <Route path="/procurement" element={<ProtectedRoute path="/procurement" homePath={homePath}><ProcurementPage /></ProtectedRoute>} />
        <Route path="/transfers" element={<ProtectedRoute path="/transfers" homePath={homePath}><TransfersPage /></ProtectedRoute>} />
        <Route path="/departments" element={<ProtectedRoute path="/departments" homePath={homePath}><DepartmentsPage /></ProtectedRoute>} />
        <Route path="/pharmacy" element={<ProtectedRoute path="/pharmacy" homePath={homePath}><PharmacyPage /></ProtectedRoute>} />
        <Route path="/optical" element={<ProtectedRoute path="/optical" homePath={homePath}><OpticalPage /></ProtectedRoute>} />
        <Route path="/workshop" element={<ProtectedRoute path="/workshop" homePath={homePath}><WorkshopPage /></ProtectedRoute>} />
        <Route path="/finance" element={<ProtectedRoute path="/finance" homePath={homePath}><FinancePage /></ProtectedRoute>} />
        <Route path="/approvals" element={<ProtectedRoute path="/approvals" homePath={homePath}><ApprovalsPage /></ProtectedRoute>} />
        <Route path="/reports" element={<ProtectedRoute path="/reports" homePath={homePath}><ReportsPage /></ProtectedRoute>} />
        <Route path="/company-settings" element={<ProtectedRoute path="/company-settings" homePath={homePath}><CompanySettingsPage /></ProtectedRoute>} />
        <Route path="/app-settings" element={<ProtectedRoute path="/app-settings" homePath={homePath}><CompanySettingsPage /></ProtectedRoute>} />
        <Route path="/rbac" element={<ProtectedRoute path="/rbac" homePath={homePath}><RbacPage /></ProtectedRoute>} />
        <Route path="/security" element={<ProtectedRoute path="/security" homePath={homePath}><SecurityPage /></ProtectedRoute>} />
        <Route path="*" element={<Navigate to={homePath} replace />} />
      </Routes>
    </ErpLayout>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <AppShell />
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
