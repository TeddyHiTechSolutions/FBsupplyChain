import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FilePlus2 } from 'lucide-react';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { DocumentViewer, type PrintableDocumentData } from '../components/DocumentViewer';
import { DeptDashboardTab } from '../components/departments/DeptDashboardTab';
import { DeptStockBatchesTab } from '../components/departments/DeptStockBatchesTab';
import { DeptTransfersTab } from '../components/departments/DeptTransfersTab';
import { DeptAdjustmentsCountTab } from '../components/departments/DeptAdjustmentsCountTab';
import { DeptLedgerTab } from '../components/departments/DeptLedgerTab';
import { DeptBatchExpiryRegistryTab } from '../components/departments/DeptBatchExpiryRegistryTab';
import { StockItemRequestsTab } from '../components/inventory/StockItemRequestsTab';
import type {
  DeptDashboardData,
  DeptExpiryWatch,
  DeptReorderAlert,
  DeptStockItem,
} from '../components/departments/types';

type DeptTab = 'DASHBOARD' | 'ITEM_REQUESTS' | 'STOCK' | 'BATCH_TRACKING' | 'TRANSFERS' | 'ADJUSTMENTS' | 'LEDGER';

interface CatalogProduct {
  id: string;
  sku: string;
  name: string;
  issue_uom: string;
}

export function DepartmentsPage() {
  const { user, orgSummary, selectedBranchId, can } = useAuth();
  const qc = useQueryClient();
  const canRequestItems = can('departments:write', 'inventory:write', 'warehouses:write');

  const [activeTab, setActiveTab] = useState<DeptTab>('DASHBOARD');
  const [selectedDeptId, setSelectedDeptId] = useState('');
  const [stockSearch, setStockSearch] = useState('');
  const [notice, setNotice] = useState<{ text: string; isError: boolean } | null>(null);
  const [printDoc, setPrintDoc] = useState<PrintableDocumentData | null>(null);
  const [replenishingKey, setReplenishingKey] = useState<string | null>(null);
  const [disposingBatchKey, setDisposingBatchKey] = useState<string | null>(null);
  const [itemRequestNonce, setItemRequestNonce] = useState(0);

  const notify = (text: string, isError = false) => {
    setNotice({ text, isError });
  };

  const dashboardQ = useQuery({
    queryKey: ['dept-dashboard', selectedDeptId || 'ALL', selectedBranchId || 'ALL'],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedDeptId) params.set('departmentId', selectedDeptId);
      if (selectedBranchId) params.set('branchId', selectedBranchId);
      return apiRequest<DeptDashboardData>(`/api/departments/dashboard?${params.toString()}`);
    },
  });

  const clinicalDepartments = useMemo(() => dashboardQ.data?.departments || [], [dashboardQ.data]);
  const warehouses = useMemo(() => dashboardQ.data?.warehouses || [], [dashboardQ.data]);

  // Include ALL accessible departments from orgSummary (including Optical Shop, Pharmacy, Finance & Admin, Card Room, Security, Housekeeping)
  // so every Department Head can submit and track Store Item Requests for their own department.
  const allAccessibleDepartments = useMemo(() => {
    const fromOrg = (orgSummary?.departments || [])
      .filter((d) => !selectedBranchId || d.branch_id === selectedBranchId)
      .map((d) => ({
        id: d.id,
        branch_id: d.branch_id,
        branch_name: d.branch_name || '',
        code: d.code,
        name: d.name,
        dept_type: d.dept_type,
      }));
    if (fromOrg.length > 0) return fromOrg;
    return clinicalDepartments;
  }, [orgSummary?.departments, selectedBranchId, clinicalDepartments]);

  const effectiveDept = useMemo(() => {
    if (selectedDeptId) {
      const found = clinicalDepartments.find((d) => d.id === selectedDeptId);
      if (found) return found;
    }
    return clinicalDepartments[0];
  }, [clinicalDepartments, selectedDeptId]);

  const effectiveRequestDept = useMemo(() => {
    if (selectedDeptId) {
      const found = allAccessibleDepartments.find((d) => d.id === selectedDeptId);
      if (found) return found;
    }
    return allAccessibleDepartments[0];
  }, [allAccessibleDepartments, selectedDeptId]);

  const stockQ = useQuery({
    queryKey: ['dept-stock', effectiveDept?.id || '', stockSearch],
    enabled: Boolean(effectiveDept?.id),
    queryFn: () => {
      const params = new URLSearchParams({ departmentId: effectiveDept!.id });
      if (stockSearch.trim()) params.set('search', stockSearch.trim());
      return apiRequest<{ items: DeptStockItem[] }>(`/api/departments/stock?${params.toString()}`);
    },
  });

  const catalogQ = useQuery({
    queryKey: ['products-dept'],
    queryFn: () => apiRequest<{ products: CatalogProduct[] }>('/api/products/catalog'),
  });

  const replenishMut = useMutation({
    mutationFn: (alert: DeptReorderAlert) => {
      const wh = warehouses.find((w) => w.branch_id === alert.branch_id);
      if (!wh) {
        throw new Error('No eligible Medical or Surgical warehouse configured in this branch');
      }
      return apiRequest<{ reqNumber: string }>('/api/departments/requisitions', {
        method: 'POST',
        body: {
          departmentId: alert.department_id,
          warehouseId: wh.id,
          notes: `Auto-replenishment triggered from reorder alert (Usable ${alert.usable_qty} <= Min ${alert.min_stock})`,
          items: [{ productId: alert.product_id, qty: alert.suggested_replenish_qty }],
        },
      });
    },
    onSuccess: (res, alert) => {
      notify(
        `Replenishment requisition ${res.reqNumber} created for ${alert.department_name} (+${alert.suggested_replenish_qty} ${alert.issue_uom}).`,
      );
      setReplenishingKey(null);
      void qc.invalidateQueries({ queryKey: ['dept-dashboard'] });
      void qc.invalidateQueries({ queryKey: ['dept-reqs'] });
    },
    onError: (e: Error) => {
      notify(e.message, true);
      setReplenishingKey(null);
    },
  });

  const disposeExpiredMut = useMutation({
    mutationFn: (watch: DeptExpiryWatch) =>
      apiRequest<{ txNumber: string }>('/api/departments/wastage', {
        method: 'POST',
        body: {
          departmentId: watch.department_id,
          productId: watch.product_id,
          batchNumber: watch.batch_number,
          wastageType: 'EXPIRED',
          qty: watch.qty_on_hand,
          reason: `Expired batch (${watch.expiry_date}) written off from ${watch.department_name}`,
        },
      }),
    onSuccess: (res, watch) => {
      notify(`Expired batch ${watch.batch_number} written off (${res.txNumber}) and posted to GL 5400.`);
      setDisposingBatchKey(null);
      void qc.invalidateQueries({ queryKey: ['dept-dashboard'] });
      void qc.invalidateQueries({ queryKey: ['dept-stock'] });
      void qc.invalidateQueries({ queryKey: ['dept-ledger'] });
    },
    onError: (e: Error) => {
      notify(e.message, true);
      setDisposingBatchKey(null);
    },
  });

  const tabs: Array<{ id: DeptTab; label: string; badge?: number }> = [
    {
      id: 'DASHBOARD',
      label: 'Dashboard & Alerts',
      badge: (dashboardQ.data?.kpis.lowStockCount || 0) + (dashboardQ.data?.kpis.expiredBatchQty ? 1 : 0) || undefined,
    },
    { id: 'ITEM_REQUESTS', label: 'Stock Item Requests' },
    { id: 'STOCK', label: 'Stock, Batches & Min/Max' },
    {
      id: 'BATCH_TRACKING',
      label: 'Batch & Expiry Registry',
      badge:
        (dashboardQ.data?.kpis.expiredBatchQty ? 1 : 0) + (dashboardQ.data?.kpis.expiringSoonBatchCount || 0) ||
        undefined,
    },
    {
      id: 'TRANSFERS',
      label: 'Transfers & Requisitions',
      badge: dashboardQ.data?.kpis.pendingTransfersCount || undefined,
    },
    {
      id: 'ADJUSTMENTS',
      label: 'Adjustments & Count',
      badge: dashboardQ.data?.kpis.pendingAdjustmentsCount || undefined,
    },
    { id: 'LEDGER', label: 'Inventory Ledger' },
  ];

  return (
    <div className="space-y-5">
      {/* Page Header & Department Scope Selector */}
      <div className="print:hidden flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Department Portal &amp; Inventory Management</h1>
          <p className="text-xs text-slate-600 mt-0.5">
            {user && !user.isSuperAdmin && user.hasOrgWideDepartmentAccess === false
              ? 'Isolated department workspace — submit Stock Item Requests to the Central Main Store and track only your department records'
              : 'Departmental sub-stores and Stock Item Requests to the Central Main Store across all approved departments'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {allAccessibleDepartments.length === 1 && !user?.hasOrgWideDepartmentAccess ? (
            <div className="px-3 py-2 text-xs font-semibold bg-slate-100 border border-slate-300 rounded-md text-slate-800">
              {allAccessibleDepartments[0].code} · {allAccessibleDepartments[0].name}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <label htmlFor="dept-scope-select" className="text-xs font-medium text-slate-600 whitespace-nowrap">
                Department Scope:
              </label>
              <select
                id="dept-scope-select"
                value={selectedDeptId}
                onChange={(e) => setSelectedDeptId(e.target.value)}
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-900 min-w-[220px]"
              >
                <option value="">All Accessible Departments ({allAccessibleDepartments.length})</option>
                {allAccessibleDepartments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} · {d.name} ({d.branch_name})
                  </option>
                ))}
              </select>
            </div>
          )}

          {canRequestItems && allAccessibleDepartments.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('ITEM_REQUESTS');
                setItemRequestNonce((n) => n + 1);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 whitespace-nowrap"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              Item Request
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {notice && (
        <div
          className={`print:hidden px-4 py-2.5 rounded-md border text-xs flex items-center justify-between gap-3 ${
            notice.isError
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-blue-50 border-blue-200 text-blue-900'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="font-semibold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="print:hidden border-b border-slate-200 flex overflow-x-auto gap-1">
        {tabs.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap flex items-center gap-2 ${
                active
                  ? 'border-blue-700 text-blue-700 bg-white'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100/60'
              }`}
            >
              <span>{t.label}</span>
              {t.badge !== undefined && t.badge > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 rounded tabular-nums">
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Active Tab Content */}
      {activeTab === 'DASHBOARD' && (
        <DeptDashboardTab
          data={dashboardQ.data}
          loading={dashboardQ.isLoading}
          replenishingKey={replenishingKey}
          onReplenishFromAlert={(alert) => {
            setReplenishingKey(`${alert.department_id}::${alert.product_id}`);
            replenishMut.mutate(alert);
          }}
          disposingBatchKey={disposingBatchKey}
          onDisposeExpired={(watch) => {
            setDisposingBatchKey(watch.id);
            disposeExpiredMut.mutate(watch);
          }}
          onOpenStockTab={() => setActiveTab('STOCK')}
          onOpenTransfersTab={() => setActiveTab('TRANSFERS')}
          onOpenAdjustmentsTab={() => setActiveTab('ADJUSTMENTS')}
        />
      )}

      {activeTab === 'ITEM_REQUESTS' && (
        <StockItemRequestsTab
          scopedDepartment={
            selectedDeptId
              ? effectiveRequestDept
              : allAccessibleDepartments.length === 1
                ? allAccessibleDepartments[0]
                : effectiveRequestDept && user && !user.isSuperAdmin && user.hasOrgWideDepartmentAccess === false
                  ? effectiveRequestDept
                  : undefined
          }
          autoOpenFormNonce={itemRequestNonce}
        />
      )}

      {activeTab === 'STOCK' && (
        <DeptStockBatchesTab
          department={effectiveDept}
          warehouses={warehouses}
          stockItems={stockQ.data?.items || []}
          catalog={catalogQ.data?.products || []}
          search={stockSearch}
          onSearchChange={setStockSearch}
          loading={stockQ.isLoading}
          onNotify={notify}
        />
      )}

      {activeTab === 'BATCH_TRACKING' && (
        <DeptBatchExpiryRegistryTab
          selectedDeptId={selectedDeptId}
          selectedBranchId={selectedBranchId}
          onNotify={notify}
        />
      )}

      {activeTab === 'TRANSFERS' && (
        <DeptTransfersTab
          departments={clinicalDepartments}
          selectedDepartment={selectedDeptId ? effectiveDept : undefined}
          warehouses={warehouses}
          catalog={catalogQ.data?.products || []}
          onPrintDoc={setPrintDoc}
          onNotify={notify}
        />
      )}

      {activeTab === 'ADJUSTMENTS' && (
        <DeptAdjustmentsCountTab
          department={effectiveDept}
          stockItems={stockQ.data?.items || []}
          catalog={catalogQ.data?.products || []}
          onNotify={notify}
        />
      )}

      {activeTab === 'LEDGER' && (
        <DeptLedgerTab
          department={selectedDeptId ? effectiveDept : undefined}
          onPrintDoc={setPrintDoc}
        />
      )}

      <DocumentViewer doc={printDoc} onClose={() => setPrintDoc(null)} />
    </div>
  );
}
