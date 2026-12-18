import React from 'react';
import { AlertTriangle, BellRing, Boxes, Clock, DollarSign, PackageCheck, ShieldAlert } from 'lucide-react';
import type { DeptDashboardData, DeptExpiryWatch, DeptReorderAlert } from './types';

interface Props {
  data: DeptDashboardData | undefined;
  loading: boolean;
  onReplenishFromAlert: (alert: DeptReorderAlert) => void;
  replenishingKey: string | null;
  onDisposeExpired: (watch: DeptExpiryWatch) => void;
  disposingBatchKey: string | null;
  onOpenStockTab: () => void;
  onOpenTransfersTab: () => void;
  onOpenAdjustmentsTab: () => void;
}

export function DeptDashboardTab({
  data,
  loading,
  onReplenishFromAlert,
  replenishingKey,
  onDisposeExpired,
  disposingBatchKey,
  onOpenStockTab,
  onOpenTransfersTab,
  onOpenAdjustmentsTab,
}: Props) {
  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
        <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  const k = data?.kpis || {
    skuCount: 0,
    totalUnits: 0,
    totalValuation: 0,
    lowStockCount: 0,
    expiredBatchQty: 0,
    expiringSoonBatchCount: 0,
    pendingTransfersCount: 0,
    pendingAdjustmentsCount: 0,
    monthlyConsumptionValue: 0,
  };

  const kpiCards = [
    {
      label: 'SKUs Stocked / Units',
      value: `${k.skuCount} SKUs · ${k.totalUnits}`,
      sub: 'Active department sub-store balance',
      icon: Boxes,
      tone: 'text-slate-900',
    },
    {
      label: 'Sub-Store Valuation',
      value: `$${k.totalValuation.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      sub: `30d Clinical Consumption: $${k.monthlyConsumptionValue.toFixed(2)}`,
      icon: DollarSign,
      tone: 'text-blue-700',
    },
    {
      label: 'Reorder Notifications',
      value: `${k.lowStockCount} Below Min`,
      sub: 'Usable non-expired qty <= Min Stock',
      icon: BellRing,
      tone: k.lowStockCount > 0 ? 'text-amber-700' : 'text-emerald-700',
    },
    {
      label: 'Expiry & Approvals Queue',
      value: `${k.expiredBatchQty} Exp · ${k.pendingTransfersCount + k.pendingAdjustmentsCount} Pending`,
      sub: `${k.expiringSoonBatchCount} batches expiring <= 90d`,
      icon: ShieldAlert,
      tone: k.expiredBatchQty > 0 ? 'text-red-700' : 'text-slate-900',
    },
  ];

  return (
    <div className="space-y-5">
      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {kpiCards.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.label} className="bg-white border border-slate-200 rounded-lg p-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{c.label}</div>
                <div className={`text-lg font-bold mt-1 tabular-nums truncate ${c.tone}`}>{c.value}</div>
                <div className="text-[11px] text-slate-500 mt-1 truncate">{c.sub}</div>
              </div>
              <div className="p-2 bg-slate-50 border border-slate-200 rounded-md text-slate-600 shrink-0">
                <Icon className="w-4 h-4" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Pending Approvals Banner if any */}
      {(k.pendingTransfersCount > 0 || k.pendingAdjustmentsCount > 0) && (
        <div className="bg-white border border-amber-300 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-slate-800">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              Pending supervisor actions: <strong className="tabular-nums">{k.pendingTransfersCount}</strong> department transfer(s) and{' '}
              <strong className="tabular-nums">{k.pendingAdjustmentsCount}</strong> stock adjustment(s) awaiting review.
            </span>
          </div>
          <div className="flex items-center gap-2">
            {k.pendingTransfersCount > 0 && (
              <button
                type="button"
                onClick={onOpenTransfersTab}
                className="px-2.5 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded hover:bg-slate-800 whitespace-nowrap"
              >
                Review Transfers
              </button>
            )}
            {k.pendingAdjustmentsCount > 0 && (
              <button
                type="button"
                onClick={onOpenAdjustmentsTab}
                className="px-2.5 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 rounded hover:bg-slate-50 whitespace-nowrap"
              >
                Review Adjustments
              </button>
            )}
          </div>
        </div>
      )}

      {/* Reorder Notifications + Expiry Watchlist */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Reorder Alerts */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Reorder Notifications</h2>
              <p className="text-[11px] text-slate-500">Items below configured minimum department par level</p>
            </div>
            <button
              type="button"
              onClick={onOpenStockTab}
              className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
            >
              Configure Min/Max
            </button>
          </div>
          <div className="overflow-x-auto">
            {!data || data.reorderAlerts.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
                <PackageCheck className="w-5 h-5 text-emerald-600" />
                <span>All department stock levels are above minimum thresholds.</span>
              </div>
            ) : (
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 bg-slate-50/40">
                    <th className="px-3.5 py-2 font-semibold">Department / Item</th>
                    <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">Usable / Min / Max</th>
                    <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">Suggest</th>
                    <th className="px-3.5 py-2 font-semibold text-right whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.reorderAlerts.map((a) => {
                    const key = `${a.department_id}::${a.product_id}`;
                    return (
                      <tr key={key} className="hover:bg-slate-50/80">
                        <td className="px-3.5 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`inline-block px-1.5 py-0.5 text-[10px] font-bold rounded ${
                                a.severity === 'CRITICAL' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {a.severity}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500">{a.sku}</span>
                          </div>
                          <div className="font-medium text-slate-900 mt-0.5">{a.product_name}</div>
                          <div className="text-[11px] text-slate-500">{a.department_name}</div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className="font-bold text-red-700">{a.usable_qty}</span> / {a.min_stock} / {a.max_stock}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                          +{a.suggested_replenish_qty} {a.issue_uom}
                        </td>
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                          {a.open_req_number ? (
                            <span className="inline-block px-2 py-1 text-[11px] font-medium bg-blue-50 text-blue-800 border border-blue-200 rounded">
                              Req {a.open_req_number} ({a.open_req_qty})
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={replenishingKey === key}
                              onClick={() => onReplenishFromAlert(a)}
                              className="px-2.5 py-1 text-[11px] font-semibold bg-blue-700 text-white rounded hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                            >
                              {replenishingKey === key ? 'Requesting...' : 'Order Replenish'}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Batch & Expiry Watchlist */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Batch &amp; Expiry Watchlist</h2>
              <p className="text-[11px] text-slate-500">Expired batches are automatically blocked from clinical use</p>
            </div>
            <Clock className="w-4 h-4 text-slate-400" />
          </div>
          <div className="overflow-x-auto">
            {!data || data.expiryWatchlist.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">No batches expired or expiring within 90 days.</div>
            ) : (
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 bg-slate-50/40">
                    <th className="px-3.5 py-2 font-semibold">Batch / Item</th>
                    <th className="px-3 py-2 font-semibold whitespace-nowrap">Expiry</th>
                    <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">Qty</th>
                    <th className="px-3.5 py-2 font-semibold text-right whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.expiryWatchlist.map((w) => {
                    const key = w.id;
                    const isExpired = w.expiry_state === 'EXPIRED';
                    return (
                      <tr key={w.id} className="hover:bg-slate-50/80">
                        <td className="px-3.5 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`inline-block px-1.5 py-0.5 text-[10px] font-bold rounded ${
                                isExpired ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {isExpired ? 'EXPIRED' : `${w.days_remaining}D LEFT`}
                            </span>
                            <span className="font-mono font-semibold text-slate-800">{w.batch_number}</span>
                          </div>
                          <div className="font-medium text-slate-900 mt-0.5">{w.product_name}</div>
                          <div className="text-[11px] text-slate-500">{w.department_name}</div>
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums whitespace-nowrap text-slate-700">
                          {w.expiry_date}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                          {w.qty_on_hand} {w.issue_uom}
                        </td>
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                          {isExpired ? (
                            <button
                              type="button"
                              disabled={disposingBatchKey === key}
                              onClick={() => onDisposeExpired(w)}
                              className="px-2.5 py-1 text-[11px] font-semibold bg-red-700 text-white rounded hover:bg-red-800 disabled:opacity-50 whitespace-nowrap"
                            >
                              {disposingBatchKey === key ? 'Writing Off...' : 'Write Off Expired'}
                            </button>
                          ) : (
                            <span className="text-[11px] text-amber-700 font-medium">Prioritized FEFO</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {/* Recent Department Ledger Activity */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
          <h2 className="text-sm font-semibold text-slate-900">Recent Department Inventory Movements</h2>
        </div>
        <div className="overflow-x-auto">
          {!data || data.recentLedger.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No recent department stock transactions recorded.</div>
          ) : (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 bg-slate-50/40">
                  <th className="px-4 py-2 font-semibold whitespace-nowrap">Tx #</th>
                  <th className="px-3 py-2 font-semibold whitespace-nowrap">Type</th>
                  <th className="px-3 py-2 font-semibold">Department</th>
                  <th className="px-3 py-2 font-semibold">Item &amp; Batch</th>
                  <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">Delta</th>
                  <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">Balance</th>
                  <th className="px-4 py-2 font-semibold">Reference / Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recentLedger.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2 font-mono font-semibold text-slate-900 whitespace-nowrap">{e.tx_number}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded">
                        {e.tx_type}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{e.department_name}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium text-slate-900">{e.product_name}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {e.batch_number || 'NON-BATCH'} {e.expiry_date ? `· Exp ${e.expiry_date}` : ''}
                      </div>
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                        e.qty_delta >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {e.qty_delta > 0 ? `+${e.qty_delta}` : e.qty_delta} {e.issue_uom}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-700">
                      {e.balance_after}
                    </td>
                    <td className="px-4 py-2 text-slate-600 max-w-xs truncate">
                      {e.patient_or_case_ref ? `${e.patient_or_case_ref} — ` : ''}
                      {e.reason || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
