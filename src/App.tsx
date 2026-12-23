import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErpLayout } from './components/ErpLayout';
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

  const canViewDashboard = can('dashboard:read', 'org:read');
  const homePath = canViewDashboard ? '/' : can('departments:read') ? '/departments' : '/departments';

  return (
    <ErpLayout>
      <Routes>
        <Route
          path="/"
          element={canViewDashboard ? <DashboardPage /> : <Navigate to={homePath} replace />}
        />
        <Route path="/organization" element={<OrganizationPage />} />
        <Route path="/products" element={<ProductsPage />} />
        <Route path="/warehouses" element={<WarehousesPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route path="/procurement" element={<ProcurementPage />} />
        <Route path="/transfers" element={<TransfersPage />} />
        <Route path="/departments" element={<DepartmentsPage />} />
        <Route path="/pharmacy" element={<PharmacyPage />} />
        <Route path="/optical" element={<OpticalPage />} />
        <Route path="/workshop" element={<WorkshopPage />} />
        <Route path="/finance" element={<FinancePage />} />
        <Route path="/approvals" element={<ApprovalsPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/company-settings" element={<CompanySettingsPage />} />
        <Route path="/app-settings" element={<CompanySettingsPage />} />
        <Route path="/rbac" element={<RbacPage />} />
        <Route path="/security" element={<SecurityPage />} />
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
