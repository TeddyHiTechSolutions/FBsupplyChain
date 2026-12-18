import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, MinusCircle, PackagePlus, RotateCcw, Search, Settings2, Trash2 } from 'lucide-react';
import { apiRequest } from '../../api/client';
import { expiryBadgeMeta } from './DeptBatchExpiryRegistryTab';
import type { ClinicalDepartment, DeptBatch, DeptStockItem, EligibleWarehouse, EligibleWarehouseBatch } from './types';

interface ProductOption {
  id: string;
  sku: string;
  name: string;
  issue_uom: string;
}

interface Props {
  department: ClinicalDepartment | undefined;
  warehouses: EligibleWarehouse[];
  stockItems: DeptStockItem[];
  catalog: ProductOption[];
  search: string;
  onSearchChange: (val: string) => void;
  loading: boolean;
  onNotify: (msg: string, isError?: boolean) => void;
}

type ModalMode =
  | null
  | { type: 'RECEIVE_WH' }
  | { type: 'CONSUME'; item?: DeptStockItem; batch?: DeptBatch }
  | { type: 'WASTAGE'; item: DeptStockItem; batch: DeptBatch }
  | { type: 'RETURN_WH'; item: DeptStockItem; batch: DeptBatch }
  | { type: 'MIN_MAX'; item?: DeptStockItem };

export function DeptStockBatchesTab({
  department,
  warehouses,
  stockItems,
  catalog,
  search,
  onSearchChange,
  loading,
  onNotify,
}: Props) {
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [modal, setModal] = useState<ModalMode>(null);

  // Form states
  const [whId, setWhId] = useState('');
  const [productId, setProductId] = useState('');
  const [preferredBatchId, setPreferredBatchId] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [qty, setQty] = useState(1);
  const [caseRef, setCaseRef] = useState('');
  const [reason, setReason] = useState('');
  const [wastageType, setWastageType] = useState<'DAMAGED' | 'EXPIRED' | 'WASTED'>('DAMAGED');
  const [minStock, setMinStock] = useState(5);
  const [maxStock, setMaxStock] = useState(25);
  const [reorderQty, setReorderQty] = useState(10);

  const branchWarehouses = warehouses.filter((w) => !department || w.branch_id === department.branch_id);
  const activeWhId = whId || branchWarehouses[0]?.id || '';
  const activeProdId = productId || catalog[0]?.id || '';

  const whBatchesQ = useQuery({
    queryKey: ['dept-wh-batches', activeWhId, activeProdId],
    enabled: modal?.type === 'RECEIVE_WH' && Boolean(activeWhId && activeProdId),
    queryFn: () => {
      const params = new URLSearchParams({ warehouseId: activeWhId, productId: activeProdId });
      return apiRequest<{ batches: EligibleWarehouseBatch[] }>(`/api/departments/warehouse-batches?${params.toString()}`);
    },
  });

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ['dept-dashboard'] });
    void qc.invalidateQueries({ queryKey: ['dept-stock'] });
    void qc.invalidateQueries({ queryKey: ['dept-ledger'] });
    void qc.invalidateQueries({ queryKey: ['dept-reqs'] });
    void qc.invalidateQueries({ queryKey: ['unified-batch-registry'] });
    void qc.invalidateQueries({ queryKey: ['inv-batches'] });
    void qc.invalidateQueries({ queryKey: ['dept-wh-batches'] });
  };

  const receiveMut = useMutation({
    mutationFn: () =>
      apiRequest<{ txNumber: string; whTxNumber: string }>('/api/departments/receive-from-warehouse', {
        method: 'POST',
        body: {
          departmentId: department?.id,
          warehouseId: activeWhId,
          notes: reason || undefined,
          items: [
            {
              productId: activeProdId,
              qty: Number(qty),
              preferredBatchId: preferredBatchId || undefined,
            },
          ],
        },
      }),
    onSuccess: (res) => {
      onNotify(`Received into ${department?.name} sub-store (${res.txNumber} from ${res.whTxNumber}) with batch & expiry tracking.`);
      setModal(null);
      setPreferredBatchId('');
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  const consumeMut = useMutation({
    mutationFn: () =>
      apiRequest<{ txNumber: string }>('/api/departments/consume', {
        method: 'POST',
        body: {
          departmentId: department?.id,
          patientOrCaseRef: caseRef.trim(),
          notes: reason || undefined,
          items: [
            {
              productId,
              qty: Number(qty),
              batchNumber: batchNumber || undefined,
            },
          ],
        },
      }),
    onSuccess: (res) => {
      onNotify(`Clinical consumption ${res.txNumber} posted via FEFO.`);
      setModal(null);
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  const wastageMut = useMutation({
    mutationFn: () =>
      apiRequest<{ txNumber: string }>('/api/departments/wastage', {
        method: 'POST',
        body: {
          departmentId: department?.id,
          productId,
          batchNumber,
          wastageType,
          qty: Number(qty),
          reason: reason.trim(),
        },
      }),
    onSuccess: (res) => {
      onNotify(`${wastageType} stock write-off ${res.txNumber} posted to ledger & GL.`);
      setModal(null);
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  const returnMut = useMutation({
    mutationFn: () =>
      apiRequest<{ txNumber: string; whTxNumber: string }>('/api/departments/return-to-warehouse', {
        method: 'POST',
        body: {
          departmentId: department?.id,
          warehouseId: whId || branchWarehouses[0]?.id,
          productId,
          batchNumber,
          qty: Number(qty),
          reason: reason.trim(),
        },
      }),
    onSuccess: (res) => {
      onNotify(`Returned batch to main warehouse (${res.txNumber} / WH ${res.whTxNumber}).`);
      setModal(null);
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  const minMaxMut = useMutation({
    mutationFn: () =>
      apiRequest('/api/departments/stock/min-max', {
        method: 'PUT',
        body: {
          departmentId: department?.id,
          productId,
          minStock: Number(minStock),
          maxStock: Number(maxStock),
          reorderQty: Number(reorderQty),
        },
      }),
    onSuccess: () => {
      onNotify('Department min/max stock levels and reorder quantity updated.');
      setModal(null);
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  const openReceiveModal = () => {
    setWhId(branchWarehouses[0]?.id || '');
    setProductId(catalog[0]?.id || '');
    setPreferredBatchId('');
    setQty(5);
    setReason('');
    setModal({ type: 'RECEIVE_WH' });
  };

  const openConsumeModal = (item?: DeptStockItem, batch?: DeptBatch) => {
    const picked = item || stockItems[0];
    setProductId(picked?.product_id || '');
    setBatchNumber(batch?.batch_number || '');
    setQty(1);
    setCaseRef('');
    setReason('');
    setModal({ type: 'CONSUME', item: picked, batch });
  };

  const openMinMaxModal = (item?: DeptStockItem) => {
    const target = item;
    setProductId(target?.product_id || catalog[0]?.id || '');
    setMinStock(target?.min_stock ?? 6);
    setMaxStock(target?.max_stock ?? 24);
    setReorderQty(target?.reorder_qty ?? 12);
    setModal({ type: 'MIN_MAX', item: target });
  };

  if (!department) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500">
        Select a clinical department above to inspect batch inventory, min/max par levels, consumption, and returns.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Action Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search SKU, item name, batch #, or barcode..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openReceiveModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 whitespace-nowrap"
          >
            <PackagePlus className="w-3.5 h-3.5" />
            Receive from Warehouse
          </button>
          <button
            type="button"
            onClick={() => openConsumeModal()}
            disabled={stockItems.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-md hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
          >
            <MinusCircle className="w-3.5 h-3.5" />
            Record Consumption
          </button>
          <button
            type="button"
            onClick={() => openMinMaxModal()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 bg-white rounded-md hover:bg-slate-50 whitespace-nowrap"
          >
            <Settings2 className="w-3.5 h-3.5" />
            Set Min / Max
          </button>
        </div>
      </div>

      {/* Stock + Batch Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading {department.name} stock batches...</div>
          ) : stockItems.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-2">
              <p>No inventory stocked in {department.name} yet.</p>
              <button
                type="button"
                onClick={openReceiveModal}
                className="px-3 py-1.5 bg-blue-700 text-white rounded font-semibold"
              >
                Receive First Batch from Warehouse
              </button>
            </div>
          ) : (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-3 py-2.5 w-8" />
                  <th className="px-3 py-2.5">SKU / Item</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">On Hand</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Usable</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Min / Max / Reorder</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Value</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Status</th>
                  <th className="px-4 py-2.5 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stockItems.map((item) => {
                  const isOpen = expanded[item.product_id] ?? true;
                  return (
                    <React.Fragment key={item.id}>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            onClick={() => setExpanded((p) => ({ ...p, [item.product_id]: !isOpen }))}
                            className="p-1 text-slate-500 hover:text-slate-900 rounded"
                            aria-label="Toggle batches"
                          >
                            {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                          </button>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-mono text-[11px] text-slate-500">{item.sku}</div>
                          <div className="font-semibold text-slate-900">{item.product_name}</div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                          {item.qty_on_hand} {item.issue_uom}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {item.usable_qty}
                          {item.expired_qty > 0 && (
                            <span className="ml-1 text-[11px] text-red-700 font-semibold">({item.expired_qty} exp)</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-600">
                          {item.min_stock} / {item.max_stock} / {item.reorder_qty}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          ${item.stock_value.toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={`inline-block px-2 py-0.5 text-[10px] font-bold rounded ${
                              item.stock_status === 'CRITICAL'
                                ? 'bg-red-100 text-red-800'
                                : item.stock_status === 'LOW'
                                  ? 'bg-amber-100 text-amber-800'
                                  : item.stock_status === 'OVERSTOCK'
                                    ? 'bg-blue-100 text-blue-800'
                                    : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {item.stock_status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openConsumeModal(item)}
                            className="px-2 py-1 text-[11px] font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800"
                          >
                            Consume
                          </button>
                          <button
                            type="button"
                            onClick={() => openMinMaxModal(item)}
                            className="px-2 py-1 text-[11px] font-medium border border-slate-300 text-slate-700 rounded hover:bg-slate-50"
                          >
                            Par Levels
                          </button>
                        </td>
                      </tr>

                      {isOpen && item.batches.length > 0 && (
                        <tr className="bg-slate-50/70">
                          <td />
                          <td colSpan={7} className="px-3 py-2">
                            <div className="border border-slate-200 rounded bg-white overflow-x-auto">
                              <table className="w-full text-[11px] text-left border-collapse">
                                <thead>
                                  <tr className="border-b border-slate-200 text-slate-500 bg-slate-50">
                                    <th className="px-3 py-1.5 font-semibold">Batch #</th>
                                    <th className="px-3 py-1.5 font-semibold">Expiry Date</th>
                                    <th className="px-3 py-1.5 font-semibold text-right">Qty</th>
                                    <th className="px-3 py-1.5 font-semibold text-right">Unit Cost</th>
                                    <th className="px-3 py-1.5 font-semibold">Source Store</th>
                                    <th className="px-3 py-1.5 font-semibold text-right">Batch Operations</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {item.batches.map((b) => {
                                    const badge = expiryBadgeMeta(b.expiry_status || (b.is_expired ? 'EXPIRED' : b.expiry_date ? 'VALID' : 'NON_EXPIRING'), b.days_remaining);
                                    return (
                                    <tr key={b.id}>
                                      <td className="px-3 py-1.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                        {b.batch_number}
                                      </td>
                                      <td className="px-3 py-1.5 font-mono tabular-nums whitespace-nowrap">
                                        <span>{b.expiry_date || 'N/A'}</span>
                                        <span className={`ml-2 px-1.5 py-0.5 text-[10px] font-bold rounded ${badge.className}`}>
                                          {badge.label}
                                        </span>
                                      </td>
                                      <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold">
                                        {b.qty_on_hand} {item.issue_uom}
                                      </td>
                                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                                        ${b.unit_cost.toFixed(2)}
                                      </td>
                                      <td className="px-3 py-1.5 text-slate-600">{b.warehouse_name || 'Main Store'}</td>
                                      <td className="px-3 py-1.5 text-right space-x-1.5 whitespace-nowrap">
                                        {!b.is_expired && (
                                          <button
                                            type="button"
                                            onClick={() => openConsumeModal(item, b)}
                                            className="px-2 py-0.5 text-[11px] font-medium border border-emerald-300 text-emerald-800 rounded hover:bg-emerald-50"
                                          >
                                            Issue/Use
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setProductId(item.product_id);
                                            setBatchNumber(b.batch_number);
                                            setQty(1);
                                            setWastageType(b.is_expired ? 'EXPIRED' : 'DAMAGED');
                                            setReason(b.is_expired ? 'Expired batch removed from clinical shelf' : '');
                                            setModal({ type: 'WASTAGE', item, batch: b });
                                          }}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border border-red-300 text-red-700 rounded hover:bg-red-50"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                          Damage/Expire
                                        </button>
                                        {!b.is_expired && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setWhId(branchWarehouses[0]?.id || '');
                                              setProductId(item.product_id);
                                              setBatchNumber(b.batch_number);
                                              setQty(1);
                                              setReason('Unused surplus stock returned to branch warehouse');
                                              setModal({ type: 'RETURN_WH', item, batch: b });
                                            }}
                                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border border-slate-300 text-slate-700 rounded hover:bg-slate-50"
                                          >
                                            <RotateCcw className="w-3 h-3" />
                                            Return to WH
                                          </button>
                                        )}
                                      </td>
                                    </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Operation Modals */}
      {modal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                {modal.type === 'RECEIVE_WH' && `Receive Stock into ${department.name}`}
                {modal.type === 'CONSUME' && `Record Clinical Consumption — ${department.name}`}
                {modal.type === 'WASTAGE' && `Record Damaged / Expired / Wasted Stock`}
                {modal.type === 'RETURN_WH' && `Return Batch to Main Warehouse`}
                {modal.type === 'MIN_MAX' && `Configure Department Min / Max Levels`}
              </h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="text-xs text-slate-500 hover:text-slate-900 font-semibold"
              >
                Close
              </button>
            </div>

            {modal.type === 'RECEIVE_WH' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  receiveMut.mutate();
                }}
                className="space-y-3 text-xs"
              >
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Issuing Branch Warehouse</label>
                  <select
                    value={activeWhId}
                    onChange={(e) => {
                      setWhId(e.target.value);
                      setPreferredBatchId('');
                    }}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    {branchWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} · {w.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Item to Receive (FEFO Batch Propagated)</label>
                  <select
                    value={activeProdId}
                    onChange={(e) => {
                      setProductId(e.target.value);
                      setPreferredBatchId('');
                    }}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    {catalog.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} · {p.name} ({p.issue_uom})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Source Store Batch &amp; Expiry (Optional — Auto FEFO default)
                  </label>
                  <select
                    value={preferredBatchId}
                    onChange={(e) => setPreferredBatchId(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white font-mono text-[11px]"
                  >
                    <option value="">
                      Auto FEFO ({whBatchesQ.data?.batches?.length || 0} eligible store lots)
                    </option>
                    {(whBatchesQ.data?.batches || []).map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.batch_number} · Exp {b.expiry_date || 'N/A'} · Avail {b.qty_available} {b.issue_uom}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Quantity</label>
                  <input
                    type="number"
                    min={1}
                    step="any"
                    required
                    value={qty}
                    onChange={(e) => setQty(Number(e.target.value))}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Receipt Notes</label>
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g., Morning OT surgical case cart replenishment"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setModal(null)} className="px-3 py-2 border border-slate-300 rounded-md">
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={receiveMut.isPending}
                    className="px-3 py-2 bg-blue-700 text-white font-semibold rounded-md hover:bg-blue-800"
                  >
                    {receiveMut.isPending ? 'Receiving...' : 'Confirm Receipt'}
                  </button>
                </div>
              </form>
            )}

            {modal.type === 'CONSUME' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  consumeMut.mutate();
                }}
                className="space-y-3 text-xs"
              >
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Stock Item</label>
                  <select
                    value={productId}
                    onChange={(e) => {
                      setProductId(e.target.value);
                      setBatchNumber('');
                    }}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    {stockItems.map((s) => (
                      <option key={s.product_id} value={s.product_id}>
                        {s.sku} · {s.product_name} (Usable: {s.usable_qty} {s.issue_uom})
                      </option>
                    ))}
                  </select>
                </div>
                {batchNumber && (
                  <div className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded font-mono text-[11px]">
                    Selected Batch: <strong>{batchNumber}</strong>
                  </div>
                )}
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Patient MRN / Surgical Case Ref *</label>
                  <input
                    type="text"
                    required
                    value={caseRef}
                    onChange={(e) => setCaseRef(e.target.value)}
                    placeholder="e.g., MRN-2026-8841 / OT-CASE-109"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Quantity Consumed</label>
                  <input
                    type="number"
                    min={0.01}
                    step="any"
                    required
                    value={qty}
                    onChange={(e) => setQty(Number(e.target.value))}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Procedure / Usage Notes</label>
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g., Phacoemulsification OD"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setModal(null)} className="px-3 py-2 border border-slate-300 rounded-md">
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={consumeMut.isPending}
                    className="px-3 py-2 bg-emerald-700 text-white font-semibold rounded-md hover:bg-emerald-800"
                  >
                    {consumeMut.isPending ? 'Posting...' : 'Post Consumption'}
                  </button>
                </div>
              </form>
            )}

            {modal.type === 'WASTAGE' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  wastageMut.mutate();
                }}
                className="space-y-3 text-xs"
              >
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="font-semibold text-slate-900">{modal.item.product_name}</div>
                  <div className="font-mono text-[11px] text-slate-600 mt-0.5">
                    Batch: {modal.batch.batch_number} · On Hand: {modal.batch.qty_on_hand} {modal.item.issue_uom}
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Disposal Classification</label>
                  <select
                    value={wastageType}
                    onChange={(e) => setWastageType(e.target.value as 'DAMAGED' | 'EXPIRED' | 'WASTED')}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="DAMAGED">DAMAGED (Breakage / Sterile Seal Torn)</option>
                    <option value="EXPIRED">EXPIRED (Past Expiry Date)</option>
                    <option value="WASTED">WASTED (Contaminated / Opened Unused)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Quantity</label>
                  <input
                    type="number"
                    min={0.01}
                    max={modal.batch.qty_on_hand}
                    step="any"
                    required
                    value={qty}
                    onChange={(e) => setQty(Number(e.target.value))}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Reason *</label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Document reason for write-off & GL 5400 audit"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setModal(null)} className="px-3 py-2 border border-slate-300 rounded-md">
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={wastageMut.isPending}
                    className="px-3 py-2 bg-red-700 text-white font-semibold rounded-md hover:bg-red-800"
                  >
                    {wastageMut.isPending ? 'Recording...' : 'Confirm Write-Off'}
                  </button>
                </div>
              </form>
            )}

            {modal.type === 'RETURN_WH' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  returnMut.mutate();
                }}
                className="space-y-3 text-xs"
              >
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="font-semibold text-slate-900">{modal.item.product_name}</div>
                  <div className="font-mono text-[11px] text-slate-600 mt-0.5">
                    Batch: {modal.batch.batch_number} · Available: {modal.batch.qty_on_hand} {modal.item.issue_uom}
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Receiving Branch Warehouse</label>
                  <select
                    value={whId}
                    onChange={(e) => setWhId(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    {branchWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} · {w.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Quantity to Return</label>
                  <input
                    type="number"
                    min={0.01}
                    max={modal.batch.qty_on_hand}
                    step="any"
                    required
                    value={qty}
                    onChange={(e) => setQty(Number(e.target.value))}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Return Reason *</label>
                  <input
                    type="text"
                    required
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setModal(null)} className="px-3 py-2 border border-slate-300 rounded-md">
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={returnMut.isPending}
                    className="px-3 py-2 bg-slate-900 text-white font-semibold rounded-md hover:bg-slate-800"
                  >
                    {returnMut.isPending ? 'Returning...' : 'Return to Warehouse'}
                  </button>
                </div>
              </form>
            )}

            {modal.type === 'MIN_MAX' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  minMaxMut.mutate();
                }}
                className="space-y-3 text-xs"
              >
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Item</label>
                  <select
                    value={productId}
                    onChange={(e) => setProductId(e.target.value)}
                    disabled={Boolean(modal.item)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
                  >
                    {catalog.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} · {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Min Stock</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={minStock}
                      onChange={(e) => setMinStock(Number(e.target.value))}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-md font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Max Stock</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={maxStock}
                      onChange={(e) => setMaxStock(Number(e.target.value))}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-md font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Reorder Qty</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={reorderQty}
                      onChange={(e) => setReorderQty(Number(e.target.value))}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-md font-mono"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setModal(null)} className="px-3 py-2 border border-slate-300 rounded-md">
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={minMaxMut.isPending}
                    className="px-3 py-2 bg-blue-700 text-white font-semibold rounded-md hover:bg-blue-800"
                  >
                    {minMaxMut.isPending ? 'Saving...' : 'Save Par Levels'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
