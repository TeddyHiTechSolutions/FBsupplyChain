import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { DataTable } from '../components/DataTable';
import { StockItemRequestsTab } from '../components/inventory/StockItemRequestsTab';

interface BalanceRow {
  id: string;
  warehouse_id: string;
  product_id: string;
  sku: string;
  product_name: string;
  category_name: string;
  warehouse_name: string;
  branch_name: string;
  qty_on_hand: number;
  qty_in_transit: number;
  avg_unit_cost: number;
  issue_uom: string;
  default_reorder_level: number;
}

import { expiryBadgeMeta } from '../components/departments/DeptBatchExpiryRegistryTab';
import type { ExpiryStatus } from '../components/departments/types';

interface BatchRow {
  id: string;
  warehouse_id: string;
  product_id: string;
  product_name: string;
  sku: string;
  issue_uom: string;
  warehouse_name: string;
  warehouse_type: string;
  batch_number: string;
  expiry_date: string | null;
  qty_on_hand: number;
  qty_reserved: number;
  qty_available: number;
  unit_cost: number;
  location_code: string | null;
  days_remaining: number | null;
  expiry_status: ExpiryStatus;
  is_expired: boolean;
}

interface TxRow {
  id: string;
  tx_number: string;
  tx_type: string;
  warehouse_name: string;
  branch_name: string;
  notes: string | null;
  actor_name: string | null;
  posted_at: string;
  tx_value: number;
  is_reversed: number;
}

export function InventoryPage() {
  const { selectedBranchId, selectedWarehouseId, orgSummary } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'balances' | 'batches' | 'ledger' | 'adjust' | 'requests'>('balances');
  const [msg, setMsg] = useState('');
  const [batchExpiryFilter, setBatchExpiryFilter] = useState('ALL');

  // Adjustment Form
  const [adjWh, setAdjWh] = useState('');
  const [adjProd, setAdjProd] = useState('');
  const [adjType, setAdjType] = useState<'INCREASE' | 'DAMAGE_WRITEOFF' | 'EXPIRED_DISPOSAL' | 'COUNT_LOSS'>('DAMAGE_WRITEOFF');
  const [adjQty, setAdjQty] = useState(1);
  const [adjBatchId, setAdjBatchId] = useState('');
  const [adjBatch, setAdjBatch] = useState('');
  const [adjExpiry, setAdjExpiry] = useState('');
  const [adjReason, setAdjReason] = useState('');

  const qs = new URLSearchParams();
  if (selectedBranchId) qs.set('branchId', selectedBranchId);
  if (selectedWarehouseId) qs.set('warehouseId', selectedWarehouseId);

  const balancesQuery = useQuery({
    queryKey: ['inv-balances', selectedBranchId, selectedWarehouseId],
    queryFn: () => apiRequest<{ balances: BalanceRow[] }>(`/api/inventory/balances?${qs.toString()}`),
  });

  const batchesQuery = useQuery({
    queryKey: ['inv-batches', selectedBranchId, selectedWarehouseId, batchExpiryFilter],
    queryFn: () => {
      const bqs = new URLSearchParams();
      if (selectedBranchId) bqs.set('branchId', selectedBranchId);
      if (selectedWarehouseId) bqs.set('warehouseId', selectedWarehouseId);
      if (batchExpiryFilter !== 'ALL') bqs.set('expiryStatus', batchExpiryFilter);
      return apiRequest<{ batches: BatchRow[] }>(`/api/inventory/batches?${bqs.toString()}`);
    },
  });

  const txQuery = useQuery({
    queryKey: ['inv-tx', selectedWarehouseId],
    queryFn: () =>
      apiRequest<{ transactions: TxRow[] }>(
        `/api/inventory/transactions${selectedWarehouseId ? `?warehouseId=${selectedWarehouseId}` : ''}`,
      ),
  });

  const productsQuery = useQuery({
    queryKey: ['products-min'],
    queryFn: () => apiRequest<{ products: Array<{ id: string; name: string; sku: string }> }>('/api/products/catalog'),
  });

  const activeAdjWh = adjWh || selectedWarehouseId || orgSummary?.warehouses[0]?.id || '';
  const activeAdjProd = adjProd || productsQuery.data?.products[0]?.id || '';

  const adjBatchesQuery = useQuery({
    queryKey: ['inv-adj-batches', activeAdjWh, activeAdjProd],
    enabled: tab === 'adjust' && adjType !== 'INCREASE' && Boolean(activeAdjWh && activeAdjProd),
    queryFn: () => {
      const params = new URLSearchParams({ warehouseId: activeAdjWh, productId: activeAdjProd });
      return apiRequest<{ batches: BatchRow[] }>(`/api/inventory/batches?${params.toString()}`);
    },
  });

  const postAdjustment = useMutation({
    mutationFn: () =>
      apiRequest('/api/inventory/adjust', {
        method: 'POST',
        body: {
          warehouseId: activeAdjWh,
          productId: activeAdjProd,
          adjustmentType: adjType,
          qty: Number(adjQty),
          preferredBatchId: adjType !== 'INCREASE' ? adjBatchId || undefined : undefined,
          batchNumber: adjType === 'INCREASE' ? adjBatch || undefined : undefined,
          expiryDate: adjType === 'INCREASE' ? adjExpiry || undefined : undefined,
          reason: adjReason,
        },
      }),
    onSuccess: () => {
      setMsg('Inventory adjustment & balanced GL journal posted.');
      setAdjReason('');
      setAdjBatchId('');
      void qc.invalidateQueries({ queryKey: ['inv-balances'] });
      void qc.invalidateQueries({ queryKey: ['inv-batches'] });
      void qc.invalidateQueries({ queryKey: ['inv-adj-batches'] });
      void qc.invalidateQueries({ queryKey: ['inv-tx'] });
      void qc.invalidateQueries({ queryKey: ['unified-batch-registry'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const reverseTx = useMutation({
    mutationFn: (txId: string) =>
      apiRequest(`/api/inventory/reverse/${txId}`, {
        method: 'POST',
        body: { reason: 'Authorized ledger correction reversal' },
      }),
    onSuccess: () => {
      setMsg('Immutable reversal transaction posted.');
      void qc.invalidateQueries({ queryKey: ['inv-balances'] });
      void qc.invalidateQueries({ queryKey: ['inv-batches'] });
      void qc.invalidateQueries({ queryKey: ['inv-tx'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  return (
    <div className="space-y-6">
      <div className="print:hidden flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Inventory Control & Immutable Stock Ledger</h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Real-time warehouse stock balances, FEFO batch & expiry enforcement, stock item requests, adjustments, and reversal audit trail
          </p>
        </div>

        <div className="w-full lg:w-auto max-w-full flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
          {(
            [
              ['balances', 'Stock Balances'],
              ['batches', 'FEFO Batches'],
              ['requests', 'Stock Requests'],
              ['ledger', 'Movement Ledger'],
              ['adjust', 'Adjust / Dispose'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                tab === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {msg && <div className="p-3 bg-blue-50 border border-blue-200 rounded text-xs text-blue-900">{msg}</div>}

      {tab === 'balances' && (
        <DataTable
          data={balancesQuery.data?.balances || []}
          rowKey={(r) => r.id}
          searchPlaceholder="Filter product, SKU, or warehouse..."
          searchPredicate={(r, q) =>
            r.product_name.toLowerCase().includes(q) ||
            r.sku.toLowerCase().includes(q) ||
            r.warehouse_name.toLowerCase().includes(q)
          }
          columns={[
            {
              key: 'item',
              header: 'Product',
              render: (r) => (
                <div>
                  <div className="font-medium text-xs text-slate-900">{r.product_name}</div>
                  <div className="font-mono text-[11px] text-slate-500">
                    {r.sku} · {r.category_name}
                  </div>
                </div>
              ),
            },
            {
              key: 'wh',
              header: 'Branch / Warehouse',
              render: (r) => (
                <div className="text-xs">
                  <div className="text-slate-900">{r.warehouse_name}</div>
                  <div className="text-[11px] text-slate-500">{r.branch_name}</div>
                </div>
              ),
            },
            {
              key: 'qty',
              header: 'On Hand',
              align: 'right',
              render: (r) => {
                const low = r.qty_on_hand <= r.default_reorder_level;
                return (
                  <span className={`font-mono text-xs font-semibold ${low ? 'text-red-700' : 'text-slate-900'}`}>
                    {r.qty_on_hand} {r.issue_uom}
                  </span>
                );
              },
            },
            {
              key: 'transit',
              header: 'In Transit',
              align: 'right',
              render: (r) => <span className="font-mono text-xs text-slate-600">{r.qty_in_transit}</span>,
            },
            {
              key: 'status',
              header: 'Stock Status',
              render: (r) =>
                r.qty_on_hand <= 0 ? (
                  <span className="text-xs font-semibold text-red-700">Out of Stock</span>
                ) : r.qty_on_hand <= r.default_reorder_level ? (
                  <span className="text-xs font-semibold text-amber-700">Low Stock</span>
                ) : (
                  <span className="text-xs font-medium text-emerald-700">Nominal</span>
                ),
            },
            {
              key: 'val',
              header: 'Valuation',
              align: 'right',
              render: (r) => (
                <span className="font-mono text-xs font-semibold">
                  ${(r.qty_on_hand * r.avg_unit_cost).toFixed(2)}
                </span>
              ),
            },
          ]}
        />
      )}

      {tab === 'batches' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center gap-1.5">
            {(
              [
                ['ALL', 'All Store Batches'],
                ['EXPIRED', 'Expired (Blocked)'],
                ['EXPIRING_30D', '<= 30 Days'],
                ['EXPIRING_60D', '<= 60 Days'],
                ['EXPIRING_90D', '<= 90 Days'],
                ['VALID', 'Valid (>90D)'],
                ['NON_EXPIRING', 'Non-Expiring'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setBatchExpiryFilter(id)}
                className={`px-2.5 py-1 text-xs font-semibold rounded border whitespace-nowrap ${
                  batchExpiryFilter === id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <DataTable
            data={batchesQuery.data?.batches || []}
            rowKey={(r) => r.id}
            searchPlaceholder="Search batch number, SKU, product..."
            searchPredicate={(r, q) =>
              r.batch_number.toLowerCase().includes(q) ||
              r.product_name.toLowerCase().includes(q) ||
              r.sku.toLowerCase().includes(q) ||
              r.warehouse_name.toLowerCase().includes(q)
            }
            columns={[
              {
                key: 'batch',
                header: 'Batch / Bin',
                render: (r) => (
                  <div>
                    <div className="font-mono text-xs font-semibold text-slate-900">{r.batch_number}</div>
                    <div className="font-mono text-[11px] text-slate-500">{r.location_code || 'Primary Bin'}</div>
                  </div>
                ),
              },
              {
                key: 'prod',
                header: 'Product & Store',
                render: (r) => (
                  <div className="text-xs">
                    <div className="font-medium text-slate-900">
                      {r.product_name} <span className="font-mono text-[10px] text-slate-500">({r.sku})</span>
                    </div>
                    <div className="text-slate-500">
                      {r.warehouse_name} <span className="font-mono text-[10px]">[{r.warehouse_type}]</span>
                    </div>
                  </div>
                ),
              },
              {
                key: 'exp',
                header: 'Expiry & FEFO Window',
                render: (r) => {
                  const badge = expiryBadgeMeta(r.expiry_status, r.days_remaining);
                  return (
                    <div className="whitespace-nowrap">
                      <div className="font-mono tabular-nums text-xs font-medium text-slate-900">
                        {r.expiry_date ? r.expiry_date.slice(0, 10) : 'N/A'}
                      </div>
                      <span className={`inline-block mt-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded font-mono ${badge.className}`}>
                        {badge.label}
                      </span>
                    </div>
                  );
                },
              },
              {
                key: 'qty',
                header: 'On Hand / Avail',
                align: 'right',
                render: (r) => (
                  <div className="font-mono tabular-nums text-xs text-right">
                    <div className="font-semibold text-slate-900">
                      {r.qty_on_hand} {r.issue_uom}
                    </div>
                    {r.qty_reserved > 0 && (
                      <div className="text-[10px] text-slate-500">Avail: {r.qty_available}</div>
                    )}
                  </div>
                ),
              },
              {
                key: 'cost',
                header: 'Unit Cost',
                align: 'right',
                render: (r) => <span className="font-mono text-xs">${r.unit_cost.toFixed(2)}</span>,
              },
              {
                key: 'action',
                header: 'Batch Action',
                align: 'right',
                render: (r) => (
                  <button
                    type="button"
                    onClick={() => {
                      setAdjWh(r.warehouse_id);
                      setAdjProd(r.product_id);
                      setAdjBatchId(r.id);
                      setAdjType(r.is_expired ? 'EXPIRED_DISPOSAL' : 'DAMAGE_WRITEOFF');
                      setAdjQty(Math.max(1, r.qty_available || r.qty_on_hand));
                      setAdjReason(
                        r.is_expired
                          ? `Expired batch ${r.batch_number} (${r.expiry_date?.slice(0, 10) || ''}) disposal`
                          : `Targeted write-off for batch ${r.batch_number}`,
                      );
                      setTab('adjust');
                    }}
                    className="px-2.5 py-1 text-[11px] font-semibold border border-slate-300 text-slate-700 rounded hover:bg-slate-50 whitespace-nowrap"
                  >
                    {r.is_expired ? 'Dispose Expired' : 'Adjust Lot'}
                  </button>
                ),
              },
            ]}
          />
        </div>
      )}

      {tab === 'ledger' && (
        <DataTable
          data={txQuery.data?.transactions || []}
          rowKey={(r) => r.id}
          searchPlaceholder="Search tx number or type..."
          searchPredicate={(r, q) =>
            r.tx_number.toLowerCase().includes(q) || r.tx_type.toLowerCase().includes(q)
          }
          columns={[
            {
              key: 'num',
              header: 'Transaction',
              render: (r) => (
                <div>
                  <div className="font-mono text-xs font-semibold text-slate-900">{r.tx_number}</div>
                  <div className="text-[11px] text-slate-500">{r.posted_at.slice(0, 16).replace('T', ' ')}</div>
                </div>
              ),
            },
            {
              key: 'type',
              header: 'Type & Warehouse',
              render: (r) => (
                <div className="text-xs">
                  <div className="font-semibold text-slate-800">{r.tx_type}</div>
                  <div className="text-slate-500">{r.warehouse_name}</div>
                </div>
              ),
            },
            {
              key: 'notes',
              header: 'Reference Notes',
              render: (r) => <span className="text-xs text-slate-600">{r.notes || '—'}</span>,
            },
            {
              key: 'val',
              header: 'Ledger Value',
              align: 'right',
              render: (r) => <span className="font-mono text-xs">${r.tx_value.toFixed(2)}</span>,
            },
            {
              key: 'act',
              header: 'Immutable Action',
              align: 'right',
              render: (r) =>
                r.tx_type === 'REVERSAL' || r.is_reversed > 0 ? (
                  <span className="text-xs text-slate-400">{r.is_reversed > 0 ? 'Reversed' : 'Reversal Entry'}</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => reverseTx.mutate(r.id)}
                    className="px-2.5 py-1 text-xs border border-slate-300 rounded hover:bg-slate-100 text-slate-700"
                  >
                    Post Reversal
                  </button>
                ),
            },
          ]}
        />
      )}

      {tab === 'adjust' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            postAdjustment.mutate();
          }}
          className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6 max-w-2xl space-y-4"
        >
          <h2 className="text-sm font-semibold text-slate-900">Stock Adjustment / Expired Disposal Authorization</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Warehouse</label>
              <select
                value={activeAdjWh}
                onChange={(e) => {
                  setAdjWh(e.target.value);
                  setAdjBatchId('');
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                {orgSummary?.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Product</label>
              <select
                value={activeAdjProd}
                onChange={(e) => {
                  setAdjProd(e.target.value);
                  setAdjBatchId('');
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                {productsQuery.data?.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} · {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Adjustment Type</label>
              <select
                value={adjType}
                onChange={(e) => setAdjType(e.target.value as typeof adjType)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="DAMAGE_WRITEOFF">Damage Write-Off</option>
                <option value="EXPIRED_DISPOSAL">Expired Stock Disposal</option>
                <option value="COUNT_LOSS">Physical Count Loss</option>
                <option value="INCREASE">Positive Stock Gain</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Quantity</label>
              <input
                type="number"
                min={1}
                required
                value={adjQty}
                onChange={(e) => setAdjQty(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
              />
            </div>
            {adjType !== 'INCREASE' ? (
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Target Batch &amp; Expiry (Optional — Auto FEFO default)
                </label>
                <select
                  value={adjBatchId}
                  onChange={(e) => setAdjBatchId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white font-mono"
                >
                  <option value="">
                    Auto FEFO ({adjBatchesQuery.data?.batches?.length || 0} active store lots)
                  </option>
                  {(adjBatchesQuery.data?.batches || []).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.batch_number} · Exp {b.expiry_date ? b.expiry_date.slice(0, 10) : 'N/A'} · On Hand{' '}
                      {b.qty_on_hand} ({b.expiry_status})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Batch Number</label>
                  <input
                    value={adjBatch}
                    onChange={(e) => setAdjBatch(e.target.value)}
                    placeholder="BATCH-01"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Expiry Date</label>
                  <input
                    type="date"
                    value={adjExpiry}
                    onChange={(e) => setAdjExpiry(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </>
            )}
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Authorization Reason</label>
              <input
                required
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
                placeholder="e.g. Expired batch quarantine write-off per CSSD inspection"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={postAdjustment.isPending}
            className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-md hover:bg-blue-800"
          >
            Post Ledger Adjustment & Journal
          </button>
        </form>
      )}

      {tab === 'requests' && <StockItemRequestsTab />}
    </div>
  );
}
