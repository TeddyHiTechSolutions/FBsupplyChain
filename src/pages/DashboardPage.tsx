import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';

interface DashboardResponse {
  kpis: {
    inventoryValuation: number;
    activeBranches: number;
    activeWarehouses: number;
    totalProducts: number;
    lowStockCount: number;
    expiringSoonCount: number;
    pendingRequisitions: number;
    openPurchaseOrders: number;
    inTransitTransfers: number;
    pharmacySalesTotal: number;
    opticalSalesTotal: number;
    activeWorkshopJobs: number;
    supplierPayables: number;
  };
  lowStockItems: Array<{
    qty_on_hand: number;
    reorder_level: number;
    product_name: string;
    sku: string;
    issue_uom: string;
    warehouse_name: string;
    branch_name: string;
  }>;
  expiringBatches: Array<{
    batch_number: string;
    expiry_date: string;
    qty_on_hand: number;
    product_name: string;
    sku: string;
    warehouse_name: string;
  }>;
  branchBreakdown: Array<{
    id: string;
    code: string;
    name: string;
    inventory_value: number;
    pharmacy_sales: number;
    optical_sales: number;
  }>;
}

const PERSPECTIVES = [
  { id: 'DIRECTOR', label: 'Hospital Director' },
  { id: 'SUPPLY_CHAIN', label: 'Supply Chain' },
  { id: 'FINANCE', label: 'Finance Manager' },
  { id: 'PHARMACY', label: 'Pharmacist' },
  { id: 'OPTICAL', label: 'Optical & Workshop' },
] as const;

export function DashboardPage() {
  const { selectedBranchId, selectedWarehouseId, orgSummary } = useAuth();
  const [perspective, setPerspective] = useState<(typeof PERSPECTIVES)[number]['id']>('DIRECTOR');

  const { data, isLoading, error } = useQuery({
    queryKey: ['dashboard', selectedBranchId, selectedWarehouseId],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (selectedBranchId) qs.set('branchId', selectedBranchId);
      if (selectedWarehouseId) qs.set('warehouseId', selectedWarehouseId);
      return apiRequest<DashboardResponse>(`/api/reports/dashboard?${qs.toString()}`);
    },
  });

  const currency = orgSummary?.organization.currency || 'USD';
  const fmt = (v: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 2 }).format(v || 0);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
        {error instanceof Error ? error.message : 'Unable to load executive dashboard'}
      </div>
    );
  }

  const { kpis } = data;

  return (
    <div className="space-y-6">
      {/* Header & Role Perspective Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Executive Operations Overview</h1>
          <p className="text-xs text-slate-600 mt-0.5">
            {orgSummary?.organization.name} · {kpis.activeBranches} Active Branches · {kpis.activeWarehouses} Warehouses ·{' '}
            {kpis.totalProducts} Catalog Items
          </p>
        </div>

        <div className="w-full lg:w-auto max-w-full flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
          {PERSPECTIVES.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPerspective(p.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                perspective === p.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Total Inventory Valuation</div>
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {fmt(kpis.inventoryValuation)}
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            <Link to="/inventory" className="text-blue-700 hover:underline font-medium">
              Open Inventory Ledger →
            </Link>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">
            {perspective === 'PHARMACY'
              ? 'Pharmacy Revenue'
              : perspective === 'OPTICAL'
                ? 'Optical Sales Revenue'
                : 'Pharmacy & Optical Revenue'}
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {fmt(
              perspective === 'PHARMACY'
                ? kpis.pharmacySalesTotal
                : perspective === 'OPTICAL'
                  ? kpis.opticalSalesTotal
                  : kpis.pharmacySalesTotal + kpis.opticalSalesTotal,
            )}
          </div>
          <div className="text-xs text-slate-500 mt-1.5 tabular-nums">
            Pharmacy {fmt(kpis.pharmacySalesTotal)} · Optical {fmt(kpis.opticalSalesTotal)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Active Supply Chain Pipeline</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {kpis.openPurchaseOrders + kpis.inTransitTransfers + kpis.activeWorkshopJobs}
          </div>
          <div className="text-xs text-slate-500 mt-1.5 tabular-nums">
            {kpis.openPurchaseOrders} Open POs · {kpis.inTransitTransfers} In-Transit · {kpis.activeWorkshopJobs} Rx Jobs
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">
            {perspective === 'FINANCE' ? 'Supplier Payables (AP)' : 'Stock & Expiry Risk Alerts'}
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {perspective === 'FINANCE' ? fmt(kpis.supplierPayables) : kpis.lowStockCount + kpis.expiringSoonCount}
          </div>
          <div className="text-xs mt-1.5 tabular-nums">
            {perspective === 'FINANCE' ? (
              <Link to="/finance" className="text-blue-700 hover:underline font-medium">
                Manage Supplier Payables →
              </Link>
            ) : (
              <span className="text-amber-700 font-medium">
                {kpis.lowStockCount} Low Stock · {kpis.expiringSoonCount} Expiring ≤90d
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Branch Consolidated Performance */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Consolidated Branch Performance</h2>
            <p className="text-xs text-slate-500">Independent branch stock valuation and retail revenue</p>
          </div>
          <Link to="/reports" className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0">
            Full Analytics →
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="px-4 py-2.5">Code</th>
                <th className="px-4 py-2.5">Hospital Branch</th>
                <th className="px-4 py-2.5 text-right">Stock Valuation</th>
                <th className="px-4 py-2.5 text-right">Pharmacy Revenue</th>
                <th className="px-4 py-2.5 text-right">Optical Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.branchBreakdown.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-700">{b.code}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{b.name}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{fmt(b.inventory_value)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{fmt(b.pharmacy_sales)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{fmt(b.optical_sales)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Low Stock & FEFO Expiry Watchlists */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Reorder & Low Stock Alerts</h2>
            <Link to="/procurement" className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0">
              Create Purchase Order →
            </Link>
          </div>
          {data.lowStockItems.length === 0 ? (
            <p className="p-6 text-xs text-slate-500 text-center">All warehouse balances are above reorder levels.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="px-4 py-2">Product</th>
                    <th className="px-4 py-2">Warehouse</th>
                    <th className="px-4 py-2 text-right">On Hand</th>
                    <th className="px-4 py-2 text-right">Reorder</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.lowStockItems.map((item, idx) => (
                    <tr key={idx}>
                      <td className="px-4 py-2">
                        <div className="font-medium text-slate-900">{item.product_name}</div>
                        <div className="font-mono text-[11px] text-slate-500">{item.sku}</div>
                      </td>
                      <td className="px-4 py-2 text-slate-600">{item.warehouse_name}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold text-red-700">
                        {item.qty_on_hand} {item.issue_uom}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600">
                        {item.reorder_level}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">FEFO Batch & Expiry Watchlist</h2>
            <Link to="/inventory" className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0">
              Inspect Batches →
            </Link>
          </div>
          {data.expiringBatches.length === 0 ? (
            <p className="p-6 text-xs text-slate-500 text-center">No batches expiring within 180 days.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="px-4 py-2">Item & Batch</th>
                    <th className="px-4 py-2">Warehouse</th>
                    <th className="px-4 py-2">Expiry</th>
                    <th className="px-4 py-2 text-right">Qty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.expiringBatches.map((b, idx) => {
                    const expired = b.expiry_date < new Date().toISOString().slice(0, 10);
                    return (
                      <tr key={idx}>
                        <td className="px-4 py-2">
                          <div className="font-medium text-slate-900">{b.product_name}</div>
                          <div className="font-mono text-[11px] text-slate-500">{b.batch_number}</div>
                        </td>
                        <td className="px-4 py-2 text-slate-600">{b.warehouse_name}</td>
                        <td className="px-4 py-2 font-mono tabular-nums">
                          <span className={expired ? 'text-red-700 font-semibold' : 'text-amber-700 font-medium'}>
                            {b.expiry_date.slice(0, 10)} · {expired ? 'Expired (Blocked)' : 'Expiring'}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-900">{b.qty_on_hand}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
