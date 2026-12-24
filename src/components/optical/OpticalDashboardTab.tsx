import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Building2, CheckCircle2, Clock, CreditCard, DollarSign, Glasses, Layers, Wrench } from 'lucide-react';
import { apiRequest } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

interface DashboardData {
  kpis: {
    todaySales: number;
    monthlyRevenue: number;
    periodRevenue: number;
    transactionCount: number;
    rxOrdersCount: number;
    pendingWorkshopJobs: number;
    inProductionJobs: number;
    awaitingQcJobs: number;
    readyForCollectionOrders: number;
    outstandingBalances: number;
    frameInventoryValue: number;
    lensInventoryValue: number;
  };
  lowStockProducts: Array<{ product_id: string; sku: string; name: string; domain: string; qty_on_hand: number; reorder_level: number }>;
  bestSellingFrames: Array<{ name: string; sku: string; units_sold: number; revenue: number }>;
  bestSellingLenses: Array<{ name: string; sku: string; units_sold: number; revenue: number }>;
  workshopProductivity: Array<{ technician: string; totalJobs: number; finished: number; reworkCount: number }>;
  salesByBranch: Array<{ branch_id: string; branch_name: string; branch_code: string; orders: number; revenue: number; collected: number }>;
  canViewCosts: boolean;
}

export function OpticalDashboardTab() {
  const { orgSummary, selectedBranchId, selectedWarehouseId } = useAuth();
  const [branchId, setBranchId] = useState(selectedBranchId || '');
  const [warehouseId, setWarehouseId] = useState(selectedWarehouseId || '');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const params = new URLSearchParams();
  if (branchId) params.set('branchId', branchId);
  if (warehouseId) params.set('warehouseId', warehouseId);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);

  const dashboard = useQuery({
    queryKey: ['optical-dashboard', branchId, warehouseId, dateFrom, dateTo],
    queryFn: () => apiRequest<DashboardData>(`/api/optical/dashboard?${params.toString()}`),
  });

  const k = dashboard.data?.kpis;
  const warehouses = (orgSummary?.warehouses || []).filter((w) => !branchId || w.branch_id === branchId);

  const cards = [
    { label: "Today's Optical Sales", value: `$${(k?.todaySales ?? 0).toFixed(2)}`, sub: 'Net retail + Rx today', icon: DollarSign, tone: 'text-slate-900' },
    { label: 'Monthly Optical Revenue', value: `$${(k?.monthlyRevenue ?? 0).toFixed(2)}`, sub: `${k?.transactionCount ?? 0} active orders`, icon: CreditCard, tone: 'text-blue-800' },
    { label: 'Custom Rx Orders', value: String(k?.rxOrdersCount ?? 0), sub: 'Prescription eyewear orders', icon: Glasses, tone: 'text-slate-900' },
    { label: 'Outstanding Balances', value: `$${(k?.outstandingBalances ?? 0).toFixed(2)}`, sub: 'Deposits & AR remaining', icon: AlertTriangle, tone: 'text-amber-700' },
    { label: 'Pending Workshop', value: String(k?.pendingWorkshopJobs ?? 0), sub: 'Awaiting material reserve/prep', icon: Clock, tone: 'text-slate-900' },
    { label: 'In Production', value: String(k?.inProductionJobs ?? 0), sub: 'Surfacing, edging & assembly', icon: Wrench, tone: 'text-blue-700' },
    { label: 'Awaiting Quality Control', value: String(k?.awaitingQcJobs ?? 0), sub: 'Mandatory 14-point check', icon: CheckCircle2, tone: 'text-amber-700' },
    { label: 'Ready for Collection', value: String(k?.readyForCollectionOrders ?? 0), sub: 'Passed QC, awaiting pickup', icon: CheckCircle2, tone: 'text-emerald-700' },
    {
      label: dashboard.data?.canViewCosts ? 'Frame Inventory Value (Cost)' : 'Frame Inventory (Retail)',
      value: `$${(k?.frameInventoryValue ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      sub: 'Frames & polarized sunglasses',
      icon: Layers,
      tone: 'text-slate-900',
    },
    {
      label: dashboard.data?.canViewCosts ? 'Lens Inventory Value (Cost)' : 'Lens Inventory (Retail)',
      value: `$${(k?.lensInventoryValue ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      sub: 'Stock & custom lab blanks',
      icon: Layers,
      tone: 'text-slate-900',
    },
  ];

  return (
    <div className="space-y-5">
      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Facility Branch</label>
          {orgSummary?.branches && orgSummary.branches.length > 1 ? (
            <select
              value={branchId}
              onChange={(e) => {
                setBranchId(e.target.value);
                setWarehouseId('');
              }}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="">All Hospital Branches</option>
              {orgSummary.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} · {b.name}
                </option>
              ))}
            </select>
          ) : (
            <div className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50 text-slate-800 font-medium truncate">
              {orgSummary?.branches[0]?.name || 'Mekelle Main Branch'}
            </div>
          )}
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Optical Shop / Warehouse</label>
          <select
            value={warehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
          >
            <option value="">All Optical & Lab Stores</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} · {w.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">From Date</label>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md" />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">To Date</label>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md" />
        </div>
        <button
          type="button"
          onClick={() => {
            setBranchId('');
            setWarehouseId('');
            setDateFrom('');
            setDateTo('');
          }}
          className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-md hover:bg-slate-50 text-slate-700"
        >
          Reset Filters
        </button>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.label} className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="truncate">{c.label}</span>
                <Icon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </div>
              <div className={`text-lg font-bold font-mono tabular-nums ${c.tone}`}>{c.value}</div>
              <div className="text-[11px] text-slate-500 truncate">{c.sub}</div>
            </div>
          );
        })}
      </div>

      {/* Best Sellers & Low Stock */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 text-xs font-semibold text-slate-900">Best-Selling Frames</div>
          <div className="divide-y divide-slate-100">
            {(dashboard.data?.bestSellingFrames || []).length === 0 ? (
              <div className="p-4 text-xs text-slate-500">No frame sales recorded in scope.</div>
            ) : (
              dashboard.data?.bestSellingFrames.map((f) => (
                <div key={f.sku} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{f.name}</div>
                    <div className="text-[11px] font-mono text-slate-500">{f.sku}</div>
                  </div>
                  <div className="text-right font-mono tabular-nums shrink-0">
                    <div className="font-semibold text-slate-900">{f.units_sold} sold</div>
                    <div className="text-[11px] text-slate-500">${f.revenue.toFixed(2)}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 text-xs font-semibold text-slate-900">Best-Selling Lens Types</div>
          <div className="divide-y divide-slate-100">
            {(dashboard.data?.bestSellingLenses || []).length === 0 ? (
              <div className="p-4 text-xs text-slate-500">No lens orders recorded in scope.</div>
            ) : (
              dashboard.data?.bestSellingLenses.map((l) => (
                <div key={l.sku} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{l.name}</div>
                    <div className="text-[11px] font-mono text-slate-500">{l.sku}</div>
                  </div>
                  <div className="text-right font-mono tabular-nums shrink-0">
                    <div className="font-semibold text-slate-900">{l.units_sold} pairs</div>
                    <div className="text-[11px] text-slate-500">${l.revenue.toFixed(2)}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 text-xs font-semibold text-slate-900">Low-Stock Optical Alerts</div>
          <div className="divide-y divide-slate-100">
            {(dashboard.data?.lowStockProducts || []).length === 0 ? (
              <div className="p-4 text-xs text-emerald-700 font-medium">All optical stock levels are above reorder thresholds.</div>
            ) : (
              dashboard.data?.lowStockProducts.map((p) => (
                <div key={`${p.product_id}-${p.sku}`} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{p.name}</div>
                    <div className="text-[11px] font-mono text-slate-500">{p.sku}</div>
                  </div>
                  <div className="text-right font-mono tabular-nums text-amber-700 font-semibold shrink-0">
                    {p.qty_on_hand} / min {p.reorder_level}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Sales by Branch & Workshop Productivity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 flex items-center gap-2 text-xs font-semibold text-slate-900">
            <Building2 className="w-3.5 h-3.5 text-slate-500" />
            Optical Sales by Hospital Branch
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-4 py-2">Branch</th>
                  <th className="px-4 py-2 text-right">Orders</th>
                  <th className="px-4 py-2 text-right">Revenue</th>
                  <th className="px-4 py-2 text-right">Collected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dashboard.data?.salesByBranch.map((b) => (
                  <tr key={b.branch_id}>
                    <td className="px-4 py-2 font-medium text-slate-900">
                      <span className="font-mono text-slate-500 mr-1.5">{b.branch_code}</span>
                      {b.branch_name}
                    </td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{b.orders}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold">${b.revenue.toFixed(2)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums text-emerald-700">${b.collected.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 flex items-center gap-2 text-xs font-semibold text-slate-900">
            <Wrench className="w-3.5 h-3.5 text-slate-500" />
            Optical Workshop Productivity
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-4 py-2">Technician</th>
                  <th className="px-4 py-2 text-right">Total Jobs</th>
                  <th className="px-4 py-2 text-right">Finished</th>
                  <th className="px-4 py-2 text-right">Reworks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dashboard.data?.workshopProductivity.map((t) => (
                  <tr key={t.technician}>
                    <td className="px-4 py-2 font-medium text-slate-900">{t.technician}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{t.totalJobs}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums text-emerald-700">{t.finished}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums text-amber-700">{t.reworkCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
