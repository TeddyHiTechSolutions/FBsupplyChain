import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, GitBranch, Search, X } from 'lucide-react';
import { apiRequest } from '../../api/client';
import type {
  BatchTraceabilityResponse,
  ExpiryStatus,
  UnifiedBatchRecord,
  UnifiedBatchRegistryResponse,
} from './types';

interface Props {
  selectedDeptId: string;
  selectedBranchId: string;
  onNotify: (msg: string, isError?: boolean) => void;
}

function escapeCsvCell(val: string | number | null | undefined): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function expiryBadgeMeta(status?: ExpiryStatus, daysRemaining?: number | null): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'EXPIRED':
      return {
        label: daysRemaining !== null && daysRemaining !== undefined ? `EXPIRED (${Math.abs(daysRemaining)}d ago)` : 'EXPIRED',
        className: 'bg-red-100 text-red-800 border border-red-200',
      };
    case 'EXPIRING_30D':
      return {
        label: daysRemaining !== null && daysRemaining !== undefined ? `EXP <=30D (${daysRemaining}d)` : 'EXP <=30D',
        className: 'bg-red-50 text-red-700 border border-red-200',
      };
    case 'EXPIRING_60D':
      return {
        label: daysRemaining !== null && daysRemaining !== undefined ? `EXP <=60D (${daysRemaining}d)` : 'EXP <=60D',
        className: 'bg-amber-100 text-amber-800 border border-amber-200',
      };
    case 'EXPIRING_90D':
      return {
        label: daysRemaining !== null && daysRemaining !== undefined ? `EXP <=90D (${daysRemaining}d)` : 'EXP <=90D',
        className: 'bg-amber-50 text-amber-700 border border-amber-200',
      };
    case 'VALID':
      return {
        label: daysRemaining !== null && daysRemaining !== undefined ? `VALID (${daysRemaining}d)` : 'VALID',
        className: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
      };
    default:
      return {
        label: 'NON-EXPIRING',
        className: 'bg-slate-100 text-slate-600 border border-slate-200',
      };
  }
}

export function DeptBatchExpiryRegistryTab({ selectedDeptId, selectedBranchId, onNotify }: Props) {
  const [scope, setScope] = useState<'ALL' | 'DEPARTMENTS' | 'STORES'>('ALL');
  const [expiryStatus, setExpiryStatus] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [focusedLocationKey, setFocusedLocationKey] = useState<string>('');
  const [traceTarget, setTraceTarget] = useState<{ batchNumber: string; productId: string; productName: string } | null>(
    null,
  );

  const registryQ = useQuery({
    queryKey: ['unified-batch-registry', scope, expiryStatus, selectedDeptId || 'ALL', selectedBranchId || 'ALL', search],
    queryFn: () => {
      const params = new URLSearchParams({ scope });
      if (expiryStatus !== 'ALL') params.set('expiryStatus', expiryStatus);
      if (selectedDeptId && scope !== 'STORES') params.set('departmentId', selectedDeptId);
      if (selectedBranchId) params.set('branchId', selectedBranchId);
      if (search.trim()) params.set('search', search.trim());
      return apiRequest<UnifiedBatchRegistryResponse>(`/api/departments/batches?${params.toString()}`);
    },
  });

  const traceQ = useQuery({
    queryKey: ['batch-trace', traceTarget?.batchNumber || '', traceTarget?.productId || ''],
    enabled: Boolean(traceTarget?.batchNumber),
    queryFn: () => {
      const params = new URLSearchParams({ batchNumber: traceTarget!.batchNumber });
      if (traceTarget?.productId) params.set('productId', traceTarget.productId);
      return apiRequest<BatchTraceabilityResponse>(`/api/departments/batches/trace?${params.toString()}`);
    },
  });

  const summary = registryQ.data?.summary;
  const storeBreakdown = registryQ.data?.storeBreakdown || [];

  const visibleBatches = useMemo(() => {
    const all = registryQ.data?.batches || [];
    if (!focusedLocationKey) return all;
    return all.filter((b) => `${b.location_kind}:${b.location_id}` === focusedLocationKey);
  }, [registryQ.data, focusedLocationKey]);

  const handleExportCsv = () => {
    if (visibleBatches.length === 0) {
      onNotify('No batch records match the current filter to export.', true);
      return;
    }
    const headers = [
      'Location Kind',
      'Store / Dept Code',
      'Store / Dept Name',
      'Store / Dept Type',
      'Branch',
      'SKU',
      'Product Name',
      'Category',
      'Batch Number',
      'Expiry Date',
      'Days Remaining',
      'Expiry Status',
      'On Hand',
      'Reserved',
      'Available',
      'UOM',
      'Unit Cost',
      'Total Value',
      'Source Warehouse / Bin',
    ];
    const rows = visibleBatches.map((b: UnifiedBatchRecord) => [
      b.location_kind,
      b.location_code,
      b.location_name,
      b.location_type,
      b.branch_name,
      b.sku,
      b.product_name,
      b.category_name || '',
      b.batch_number,
      b.expiry_date || 'N/A',
      b.days_remaining ?? '',
      b.expiry_status,
      b.qty_on_hand,
      b.qty_reserved,
      b.qty_available,
      b.issue_uom,
      b.unit_cost.toFixed(2),
      b.total_value.toFixed(2),
      b.source_warehouse_name || b.location_code_bin || '',
    ]);

    const csv = `\uFEFF${[headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `hospital-batch-expiry-registry-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    onNotify(`Exported ${visibleBatches.length} batch records to CSV.`);
  };

  const expiryBuckets: Array<{ id: string; label: string; count?: number }> = [
    { id: 'ALL', label: 'All Lots', count: summary?.totalBatches },
    { id: 'EXPIRED', label: 'Expired', count: summary?.expiredCount },
    { id: 'EXPIRING_30D', label: '<= 30 Days', count: summary?.expiring30Count },
    { id: 'EXPIRING_60D', label: '<= 60 Days', count: summary?.expiring60Count },
    { id: 'EXPIRING_90D', label: '<= 90 Days', count: summary?.expiring90Count },
    { id: 'VALID', label: 'Valid (>90D)', count: summary?.validCount },
    { id: 'NON_EXPIRING', label: 'Non-Expiring', count: summary?.nonExpiringCount },
  ];

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">Tracked Active Batches</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {summary?.totalBatches ?? 0}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-600">
              {summary?.totalUnits ?? 0} units · ${(summary?.totalValuation ?? 0).toFixed(2)}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-red-700 uppercase tracking-wide">Expired (Quarantined)</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-red-700">
              {summary?.expiredCount ?? 0} lots
            </span>
            <span className="text-xs font-mono tabular-nums text-red-700">
              {summary?.expiredQty ?? 0} units · ${(summary?.expiredValue ?? 0).toFixed(2)}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-amber-700 uppercase tracking-wide">Expiring &lt;= 30 Days</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-amber-700">
              {summary?.expiring30Count ?? 0} lots
            </span>
            <span className="text-[11px] text-slate-500">Immediate FEFO priority</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-600 uppercase tracking-wide">Expiring &lt;= 90 Days</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {summary?.expiringSoonCount ?? 0} lots
            </span>
            <span className="text-[11px] text-slate-500">30/60/90d horizon</span>
          </div>
        </div>
      </div>

      {/* Store & Department Breakdown Cards (clickable quick filter) */}
      {storeBreakdown.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                Hospital Store &amp; Department Batch Coverage
              </h2>
              <p className="text-[11px] text-slate-500">
                Click any store or clinical department sub-store to isolate its batch ledger.
              </p>
            </div>
            {focusedLocationKey && (
              <button
                type="button"
                onClick={() => setFocusedLocationKey('')}
                className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap"
              >
                Clear Store Filter
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {storeBreakdown.map((s) => {
              const key = `${s.location_kind}:${s.location_id}`;
              const selected = focusedLocationKey === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFocusedLocationKey(selected ? '' : key)}
                  className={`text-left p-2.5 rounded border transition-colors ${
                    selected
                      ? 'border-blue-600 bg-blue-50/60'
                      : 'border-slate-200 bg-slate-50/40 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-bold text-slate-600">
                      {s.location_code} · {s.location_kind === 'WAREHOUSE' ? 'STORE' : 'DEPT'}
                    </span>
                    <span className="text-[10px] font-medium text-slate-500 truncate">{s.location_type}</span>
                  </div>
                  <div className="text-xs font-semibold text-slate-900 truncate mt-0.5">{s.location_name}</div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600">
                    <span>
                      {s.batch_count} lots · {s.total_qty} u
                    </span>
                    <span>${s.valuation.toFixed(2)}</span>
                  </div>
                  {(s.expired_count > 0 || s.expiring_90_count > 0) && (
                    <div className="mt-1 flex items-center gap-2 text-[10px] font-mono tabular-nums">
                      {s.expired_count > 0 && <span className="text-red-700 font-bold">{s.expired_count} expired</span>}
                      {s.expiring_90_count > 0 && (
                        <span className="text-amber-700 font-semibold">{s.expiring_90_count} &lt;=90d</span>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Filter & Export Controls */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['ALL', 'All Hospital Locations'],
                ['DEPARTMENTS', 'Clinical Departments Only'],
                ['STORES', 'Hospital Stores (Med/Surg/Pharm/Optical/Workshop)'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setScope(id);
                  setFocusedLocationKey('');
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded border whitespace-nowrap ${
                  scope === id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[240px] flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search batch #, SKU, item, store..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-800 bg-white rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* Expiry Horizon Filter Strip */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
          {expiryBuckets.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setExpiryStatus(b.id)}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded border whitespace-nowrap flex items-center gap-1.5 ${
                expiryStatus === b.id
                  ? 'bg-blue-700 text-white border-blue-700'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <span>{b.label}</span>
              {b.count !== undefined && (
                <span className="font-mono tabular-nums opacity-85">({b.count})</span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Unified Batch & Expiry Ledger Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          {registryQ.isLoading ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Loading hospital-wide batch and expiry registry...
            </div>
          ) : visibleBatches.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No active batches match your current store scope and expiry filters.
            </div>
          ) : (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-3.5 py-2.5">Store / Department</th>
                  <th className="px-3 py-2.5">Batch #</th>
                  <th className="px-3 py-2.5">Product / SKU</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Expiry &amp; FEFO Window</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">On Hand / Avail</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Valuation</th>
                  <th className="px-3.5 py-2.5 text-right whitespace-nowrap">Traceability</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleBatches.map((b) => {
                  const badge = expiryBadgeMeta(b.expiry_status, b.days_remaining);
                  return (
                    <tr key={`${b.location_kind}:${b.id}`} className="hover:bg-slate-50/70">
                      <td className="px-3.5 py-2.5">
                        <div className="font-semibold text-slate-900">{b.location_name}</div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {b.location_code} · {b.location_kind === 'WAREHOUSE' ? 'STORE' : 'DEPT'} ({b.location_type}) ·{' '}
                          {b.branch_name}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-mono font-bold text-slate-900">{b.batch_number}</div>
                        {(b.source_warehouse_name || b.location_code_bin) && (
                          <div className="text-[10px] text-slate-500">
                            {b.location_code_bin ? `Bin ${b.location_code_bin}` : `From ${b.source_warehouse_name}`}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-900">{b.product_name}</div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {b.sku}
                          {b.category_name ? ` · ${b.category_name}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-mono tabular-nums text-slate-900 font-medium">
                          {b.expiry_date || 'N/A'}
                        </div>
                        <span className={`inline-block mt-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded font-mono ${badge.className}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="font-semibold text-slate-900">
                          {b.qty_on_hand} {b.issue_uom}
                        </div>
                        {b.qty_reserved > 0 && (
                          <div className="text-[10px] text-slate-500">Avail: {b.qty_available}</div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="font-semibold text-slate-900">${b.total_value.toFixed(2)}</div>
                        <div className="text-[10px] text-slate-500">${b.unit_cost.toFixed(2)}/u</div>
                      </td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            setTraceTarget({
                              batchNumber: b.batch_number,
                              productId: b.product_id,
                              productName: b.product_name,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-slate-300 text-slate-700 rounded hover:bg-slate-50 whitespace-nowrap"
                        >
                          <GitBranch className="w-3 h-3" />
                          Trace Lot
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Lot Traceability Modal */}
      {traceTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-4xl max-h-[88vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Lot / Batch Traceability — <span className="font-mono">{traceTarget.batchNumber}</span>
                </h3>
                <p className="text-[11px] text-slate-500">{traceTarget.productName}</p>
              </div>
              <button
                type="button"
                onClick={() => setTraceTarget(null)}
                className="p-1 text-slate-500 hover:text-slate-900 rounded"
                aria-label="Close traceability dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {traceQ.isLoading ? (
                <div className="py-8 text-center text-slate-500">Tracing supplier receipts, store balances, and movements...</div>
              ) : traceQ.error ? (
                <div className="p-3 bg-red-50 border border-red-200 text-red-800 rounded">
                  {(traceQ.error as Error).message}
                </div>
              ) : traceQ.data ? (
                <>
                  {/* Current Store & Department Holdings */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="border border-slate-200 rounded-md overflow-hidden">
                      <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 font-semibold text-slate-800">
                        Hospital Store Holdings ({traceQ.data.warehouseBalances.length})
                      </div>
                      {traceQ.data.warehouseBalances.length === 0 ? (
                        <div className="p-3 text-slate-500">No active warehouse balance for this lot.</div>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {traceQ.data.warehouseBalances.map((w) => (
                            <div key={w.id} className="px-3 py-2 flex items-center justify-between gap-2">
                              <div>
                                <div className="font-medium text-slate-900">{w.warehouse_name}</div>
                                <div className="font-mono text-[10px] text-slate-500">
                                  {w.warehouse_code} · Exp {w.expiry_date || 'N/A'}
                                </div>
                              </div>
                              <div className="font-mono tabular-nums font-bold text-slate-900">
                                {w.qty_on_hand} {w.issue_uom}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="border border-slate-200 rounded-md overflow-hidden">
                      <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 font-semibold text-slate-800">
                        Clinical Department Holdings ({traceQ.data.departmentBalances.length})
                      </div>
                      {traceQ.data.departmentBalances.length === 0 ? (
                        <div className="p-3 text-slate-500">No active clinical department balance for this lot.</div>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {traceQ.data.departmentBalances.map((d) => (
                            <div key={d.id} className="px-3 py-2 flex items-center justify-between gap-2">
                              <div>
                                <div className="font-medium text-slate-900">{d.department_name}</div>
                                <div className="font-mono text-[10px] text-slate-500">
                                  {d.dept_code} · Exp {d.expiry_date || 'N/A'}
                                </div>
                              </div>
                              <div className="font-mono tabular-nums font-bold text-slate-900">
                                {d.qty_on_hand} {d.issue_uom}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Supplier GRN Provenance */}
                  <div className="border border-slate-200 rounded-md overflow-hidden">
                    <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 font-semibold text-slate-800">
                      Supplier Goods Receipts (GRN Provenance)
                    </div>
                    {traceQ.data.grnReceipts.length === 0 ? (
                      <div className="p-3 text-slate-500">No GRN records linked (seeded or adjustment batch).</div>
                    ) : (
                      <table className="w-full text-[11px] text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="px-3 py-1.5">GRN #</th>
                            <th className="px-3 py-1.5">Supplier</th>
                            <th className="px-3 py-1.5">Receiving Store</th>
                            <th className="px-3 py-1.5">Expiry</th>
                            <th className="px-3 py-1.5 text-right">Qty Received</th>
                            <th className="px-3 py-1.5">Date</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {traceQ.data.grnReceipts.map((g) => (
                            <tr key={g.id}>
                              <td className="px-3 py-1.5 font-mono font-semibold">{g.grn_number}</td>
                              <td className="px-3 py-1.5">{g.supplier_name}</td>
                              <td className="px-3 py-1.5">{g.warehouse_name}</td>
                              <td className="px-3 py-1.5 font-mono">{g.expiry_date || 'N/A'}</td>
                              <td className="px-3 py-1.5 text-right font-mono tabular-nums">{g.qty_received}</td>
                              <td className="px-3 py-1.5 font-mono text-slate-500">{g.received_at.slice(0, 10)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {/* Ledger Movements */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="border border-slate-200 rounded-md overflow-hidden">
                      <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 font-semibold text-slate-800">
                        Store Ledger Movements ({traceQ.data.warehouseMovements.length})
                      </div>
                      {traceQ.data.warehouseMovements.length === 0 ? (
                        <div className="p-3 text-slate-500">No store ledger movements recorded.</div>
                      ) : (
                        <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                          {traceQ.data.warehouseMovements.map((m) => (
                            <div key={m.id} className="px-3 py-2 flex items-start justify-between gap-2 text-[11px]">
                              <div>
                                <div className="font-mono font-semibold text-slate-900">
                                  {m.tx_number} · {m.tx_type}
                                </div>
                                <div className="text-slate-600">{m.warehouse_name}</div>
                                {m.notes && <div className="text-slate-500">{m.notes}</div>}
                              </div>
                              <div className="text-right font-mono tabular-nums shrink-0">
                                <div className={m.qty_delta >= 0 ? 'text-emerald-700 font-bold' : 'text-red-700 font-bold'}>
                                  {m.qty_delta >= 0 ? `+${m.qty_delta}` : m.qty_delta}
                                </div>
                                <div className="text-[10px] text-slate-400">{m.posted_at.slice(0, 10)}</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="border border-slate-200 rounded-md overflow-hidden">
                      <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 font-semibold text-slate-800">
                        Department Ledger Movements ({traceQ.data.departmentMovements.length})
                      </div>
                      {traceQ.data.departmentMovements.length === 0 ? (
                        <div className="p-3 text-slate-500">No department ledger movements recorded.</div>
                      ) : (
                        <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                          {traceQ.data.departmentMovements.map((m) => (
                            <div key={m.id} className="px-3 py-2 flex items-start justify-between gap-2 text-[11px]">
                              <div>
                                <div className="font-mono font-semibold text-slate-900">
                                  {m.tx_number} · {m.tx_type}
                                </div>
                                <div className="text-slate-600">{m.department_name}</div>
                                {(m.patient_or_case_ref || m.reason) && (
                                  <div className="text-slate-500">{m.patient_or_case_ref || m.reason}</div>
                                )}
                              </div>
                              <div className="text-right font-mono tabular-nums shrink-0">
                                <div className={m.qty_delta >= 0 ? 'text-emerald-700 font-bold' : 'text-red-700 font-bold'}>
                                  {m.qty_delta >= 0 ? `+${m.qty_delta}` : m.qty_delta}
                                </div>
                                <div className="text-[10px] text-slate-400">{m.created_at.slice(0, 10)}</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
