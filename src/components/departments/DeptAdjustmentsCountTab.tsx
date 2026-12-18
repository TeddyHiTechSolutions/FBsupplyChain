import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ClipboardCheck, Plus, ShieldCheck, XCircle } from 'lucide-react';
import { apiRequest } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { expiryBadgeMeta } from './DeptBatchExpiryRegistryTab';
import type {
  ClinicalDepartment,
  DeptAdjustment,
  DeptCountHeader,
  DeptCountItem,
  DeptStockItem,
  ExpiryStatus,
} from './types';

interface CatalogOption {
  id: string;
  sku: string;
  name: string;
  issue_uom: string;
}

interface Props {
  department: ClinicalDepartment | undefined;
  stockItems: DeptStockItem[];
  catalog?: CatalogOption[];
  onNotify: (msg: string, isError?: boolean) => void;
}

interface CountLineDraft {
  productId: string;
  sku: string;
  productName: string;
  uom: string;
  batchNumber: string;
  expiryDate: string | null;
  expiryStatus?: ExpiryStatus;
  daysRemaining?: number | null;
  systemQty: number;
  unitCost: number;
  countedQty: number;
  notes: string;
}

export function DeptAdjustmentsCountTab({ department, stockItems, catalog = [], onNotify }: Props) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const canApprove = Boolean(
    user?.isSuperAdmin || user?.permissions.includes('*') || user?.permissions.includes('departments:approve'),
  );

  // Adjustment request state
  const [adjProdId, setAdjProdId] = useState('');
  const [adjBatch, setAdjBatch] = useState('');
  const [adjType, setAdjType] = useState<'INCREASE' | 'DECREASE'>('DECREASE');
  const [adjQty, setAdjQty] = useState(1);
  const [adjReason, setAdjReason] = useState('');
  const [isNewAdjBatch, setIsNewAdjBatch] = useState(false);
  const [newAdjBatchNum, setNewAdjBatchNum] = useState('');
  const [newAdjExpiry, setNewAdjExpiry] = useState('');

  // Physical stock count worksheet state
  const [countLines, setCountLines] = useState<CountLineDraft[]>([]);
  const [countNotes, setCountNotes] = useState('');
  const [newCntProdId, setNewCntProdId] = useState('');
  const [newCntBatch, setNewCntBatch] = useState('');
  const [newCntExpiry, setNewCntExpiry] = useState('');
  const [newCntQty, setNewCntQty] = useState(1);

  const adjQ = useQuery({
    queryKey: ['dept-adjustments', department?.id || 'ALL'],
    queryFn: () =>
      apiRequest<{ adjustments: DeptAdjustment[] }>(
        `/api/departments/adjustments${department?.id ? `?departmentId=${encodeURIComponent(department.id)}` : ''}`,
      ),
  });

  const countsQ = useQuery({
    queryKey: ['dept-counts', department?.id || 'ALL'],
    queryFn: () =>
      apiRequest<{ counts: DeptCountHeader[]; items: DeptCountItem[] }>(
        `/api/departments/counts${department?.id ? `?departmentId=${encodeURIComponent(department.id)}` : ''}`,
      ),
  });

  const buildWorksheetFromStock = () => {
    const lines: CountLineDraft[] = [];
    for (const item of stockItems) {
      for (const b of item.batches) {
        lines.push({
          productId: item.product_id,
          sku: item.sku,
          productName: item.product_name,
          uom: item.issue_uom,
          batchNumber: b.batch_number,
          expiryDate: b.expiry_date,
          expiryStatus: b.expiry_status,
          daysRemaining: b.days_remaining,
          systemQty: b.qty_on_hand,
          unitCost: b.unit_cost,
          countedQty: b.qty_on_hand,
          notes: '',
        });
      }
    }
    setCountLines(lines);
  };

  useEffect(() => {
    buildWorksheetFromStock();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [department?.id, stockItems.length]);

  const productOptions: CatalogOption[] =
    catalog.length > 0
      ? catalog
      : stockItems.map((s) => ({ id: s.product_id, sku: s.sku, name: s.product_name, issue_uom: s.issue_uom }));

  const activeProd =
    adjType === 'INCREASE' && isNewAdjBatch
      ? productOptions.find((p) => p.id === adjProdId) || productOptions[0]
      : stockItems.find((s) => s.product_id === adjProdId) || stockItems[0];
  const activeStockItem = stockItems.find((s) => s.product_id === (activeProd && 'product_id' in activeProd ? activeProd.product_id : activeProd?.id));
  const activeBatches = activeStockItem?.batches || [];
  const activeBatchNum = adjBatch && activeBatches.some((b) => b.batch_number === adjBatch)
    ? adjBatch
    : activeBatches[0]?.batch_number || '';
  const selectedAdjProductId = activeProd ? ('product_id' in activeProd ? activeProd.product_id : activeProd.id) : '';

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ['dept-adjustments'] });
    void qc.invalidateQueries({ queryKey: ['dept-counts'] });
    void qc.invalidateQueries({ queryKey: ['dept-stock'] });
    void qc.invalidateQueries({ queryKey: ['dept-dashboard'] });
    void qc.invalidateQueries({ queryKey: ['dept-ledger'] });
    void qc.invalidateQueries({ queryKey: ['unified-batch-registry'] });
  };

  const reqAdjMut = useMutation({
    mutationFn: () =>
      apiRequest<{ adjustmentNumber: string }>('/api/departments/adjustments', {
        method: 'POST',
        body: {
          departmentId: department?.id,
          productId: selectedAdjProductId,
          batchNumber: adjType === 'INCREASE' && isNewAdjBatch ? newAdjBatchNum.trim() : activeBatchNum,
          expiryDate: adjType === 'INCREASE' && isNewAdjBatch ? newAdjExpiry || null : undefined,
          adjustmentType: adjType,
          qty: Number(adjQty),
          reason: adjReason.trim(),
        },
      }),
    onSuccess: (res) => {
      onNotify(`Stock adjustment ${res.adjustmentNumber} queued as PENDING_APPROVAL.`);
      setAdjReason('');
      setNewAdjBatchNum('');
      setNewAdjExpiry('');
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  const actAdjMut = useMutation({
    mutationFn: (p: { id: string; action: 'APPROVE' | 'REJECT' }) =>
      apiRequest<{ adjustmentNumber: string; status: string }>(`/api/departments/adjustments/${p.id}/act`, {
        method: 'POST',
        body: { action: p.action },
      }),
    onSuccess: (res) => {
      onNotify(`Adjustment ${res.adjustmentNumber} ${res.status} and posted to ledger/GL.`);
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  const countMut = useMutation({
    mutationFn: () =>
      apiRequest<{ countNumber: string; varianceLinesCount: number; netVarianceValue: number }>('/api/departments/counts', {
        method: 'POST',
        body: {
          departmentId: department?.id,
          notes: countNotes || undefined,
          items: countLines.map((l) => ({
            productId: l.productId,
            batchNumber: l.batchNumber,
            expiryDate: l.expiryDate || null,
            countedQty: Number(l.countedQty),
            notes: l.notes || undefined,
          })),
        },
      }),
    onSuccess: (res) => {
      onNotify(
        `Physical count ${res.countNumber} reconciled (${res.varianceLinesCount} variance lines, net $${res.netVarianceValue.toFixed(2)}).`,
      );
      setCountNotes('');
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  const handleAddUnlistedShelfBatch = () => {
    const pickedId = newCntProdId || productOptions[0]?.id;
    const prod = productOptions.find((p) => p.id === pickedId);
    const cleanBatch = newCntBatch.trim();
    if (!prod || !cleanBatch) {
      onNotify('Select a product and enter a batch number to add an unlisted shelf lot.', true);
      return;
    }
    const duplicate = countLines.some(
      (l) => l.productId === prod.id && l.batchNumber.toLowerCase() === cleanBatch.toLowerCase(),
    );
    if (duplicate) {
      onNotify(`Batch ${cleanBatch} for ${prod.sku} is already in this count worksheet.`, true);
      return;
    }
    const existingItem = stockItems.find((s) => s.product_id === prod.id);
    setCountLines((prev) => [
      ...prev,
      {
        productId: prod.id,
        sku: prod.sku,
        productName: prod.name,
        uom: prod.issue_uom,
        batchNumber: cleanBatch,
        expiryDate: newCntExpiry || null,
        systemQty: 0,
        unitCost: existingItem?.standard_cost ?? 0,
        countedQty: Math.max(0, Number(newCntQty) || 0),
        notes: 'Found unlisted shelf batch during cycle count',
      },
    ]);
    setNewCntBatch('');
    setNewCntExpiry('');
    setNewCntQty(1);
  };

  if (!department) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500">
        Select a clinical department above to request adjustments or perform physical cycle counts.
      </div>
    );
  }

  const totalNetVarianceVal = countLines.reduce(
    (sum, l) => sum + (l.countedQty - l.systemQty) * l.unitCost,
    0,
  );

  return (
    <div className="space-y-6">
      {/* Stock Adjustment Request + Approval Queue */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Stock Adjustments (Approval Required)</h2>
          <p className="text-[11px] text-slate-500">
            Adjustments remain PENDING_APPROVAL until approved by a Branch Manager, Supply Chain Manager, or Super Admin.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            reqAdjMut.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end text-xs"
        >
          <div className="lg:col-span-2">
            <label className="block font-medium text-slate-700 mb-1">Product</label>
            <select
              value={selectedAdjProductId}
              onChange={(e) => {
                setAdjProdId(e.target.value);
                setAdjBatch('');
              }}
              className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
            >
              {(adjType === 'INCREASE' && isNewAdjBatch
                ? productOptions.map((p) => ({ id: p.id, sku: p.sku, name: p.name }))
                : stockItems.map((s) => ({ id: s.product_id, sku: s.sku, name: s.product_name }))
              ).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.sku} · {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              {adjType === 'INCREASE' && isNewAdjBatch ? 'New Batch #' : 'Batch # & Expiry'}
            </label>
            {adjType === 'INCREASE' && isNewAdjBatch ? (
              <input
                type="text"
                required
                value={newAdjBatchNum}
                onChange={(e) => setNewAdjBatchNum(e.target.value)}
                placeholder="e.g. CAT-LOT-99"
                className="w-full px-2.5 py-2 border border-slate-300 rounded-md font-mono"
              />
            ) : (
              <select
                value={activeBatchNum}
                onChange={(e) => setAdjBatch(e.target.value)}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white font-mono text-[11px]"
              >
                {activeBatches.map((b) => (
                  <option key={b.id} value={b.batch_number}>
                    {b.batch_number} · Exp {b.expiry_date || 'N/A'} ({b.qty_on_hand})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Type</label>
            <select
              value={adjType}
              onChange={(e) => {
                const nextType = e.target.value as 'INCREASE' | 'DECREASE';
                setAdjType(nextType);
                if (nextType === 'DECREASE') setIsNewAdjBatch(false);
              }}
              className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
            >
              <option value="DECREASE">DECREASE (-)</option>
              <option value="INCREASE">INCREASE (+)</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Qty</label>
            <input
              type="number"
              min={0.01}
              step="any"
              required
              value={adjQty}
              onChange={(e) => setAdjQty(Number(e.target.value))}
              className="w-full px-2.5 py-2 border border-slate-300 rounded-md font-mono"
            />
          </div>

          <button
            type="submit"
            disabled={
              reqAdjMut.isPending ||
              !selectedAdjProductId ||
              (adjType === 'INCREASE' && isNewAdjBatch ? !newAdjBatchNum.trim() : !activeBatchNum)
            }
            className="px-3 py-2 bg-blue-700 text-white font-semibold rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
          >
            Submit Request
          </button>

          {adjType === 'INCREASE' && (
            <div className="sm:col-span-2 lg:col-span-6 flex flex-wrap items-center gap-3 pt-1">
              <label className="inline-flex items-center gap-1.5 text-slate-700 font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={isNewAdjBatch}
                  onChange={(e) => setIsNewAdjBatch(e.target.checked)}
                />
                <span>New / unlisted shelf batch</span>
              </label>
              {isNewAdjBatch && (
                <div className="flex items-center gap-2">
                  <label className="text-slate-600 font-medium">Expiry Date:</label>
                  <input
                    type="date"
                    value={newAdjExpiry}
                    onChange={(e) => setNewAdjExpiry(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                  />
                </div>
              )}
            </div>
          )}

          <div className="sm:col-span-2 lg:col-span-6">
            <input
              type="text"
              required
              minLength={3}
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="Audit reason for adjustment (required, e.g., Damaged pouch discovered during trolley check)"
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
          </div>
        </form>

        <div className="overflow-x-auto border border-slate-200 rounded-md">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-3.5 py-2 whitespace-nowrap">Adj #</th>
                <th className="px-3 py-2">Item &amp; Batch</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Change</th>
                <th className="px-3 py-2">Reason &amp; Requester</th>
                <th className="px-3 py-2 whitespace-nowrap">Status</th>
                <th className="px-3.5 py-2 text-right whitespace-nowrap">Approval</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(adjQ.data?.adjustments || []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    No adjustment requests for {department.name}.
                  </td>
                </tr>
              ) : (
                (adjQ.data?.adjustments || []).map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70">
                    <td className="px-3.5 py-2.5 font-mono font-semibold whitespace-nowrap">{a.adjustment_number}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-900">{a.product_name}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {a.sku} · Batch {a.batch_number}
                        {a.expiry_date ? ` · Exp ${a.expiry_date.slice(0, 10)}` : ''}
                      </div>
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                        a.adjustment_type === 'INCREASE' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {a.adjustment_type === 'INCREASE' ? `+${a.qty}` : `-${a.qty}`} {a.issue_uom}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      <div>{a.reason}</div>
                      <div className="text-[11px] text-slate-500">By {a.requested_by_name}</div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 text-[10px] font-bold rounded ${
                          a.status === 'PENDING_APPROVAL'
                            ? 'bg-amber-100 text-amber-800'
                            : a.status === 'APPROVED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {a.status}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1.5">
                      {a.status === 'PENDING_APPROVAL' ? (
                        canApprove ? (
                          <>
                            <button
                              type="button"
                              onClick={() => actAdjMut.mutate({ id: a.id, action: 'APPROVE' })}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => actAdjMut.mutate({ id: a.id, action: 'REJECT' })}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold border border-red-300 text-red-700 rounded hover:bg-red-50"
                            >
                              <XCircle className="w-3 h-3" />
                              Reject
                            </button>
                          </>
                        ) : (
                          <span className="text-[11px] text-slate-400">Requires Approver</span>
                        )
                      ) : (
                        <span className="text-[11px] text-slate-500">{a.approved_by_name || '—'}</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Physical Stock Count & Reconciliation Worksheet */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Physical Stock Count &amp; Reconciliation</h2>
            <p className="text-[11px] text-slate-500">
              Enter physical shelf count per batch. Variances automatically adjust department balances, ledger, and COA 1330/5400.
            </p>
          </div>
          <button
            type="button"
            onClick={buildWorksheetFromStock}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap self-start"
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            Reload System Batches
          </button>
        </div>

        {/* Add Unlisted Shelf Batch to Count */}
        {productOptions.length > 0 && (
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 items-end text-xs">
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Add Unlisted Shelf Batch (Product)
              </label>
              <select
                value={newCntProdId || productOptions[0]?.id || ''}
                onChange={(e) => setNewCntProdId(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              >
                {productOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} · {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Batch #</label>
              <input
                type="text"
                value={newCntBatch}
                onChange={(e) => setNewCntBatch(e.target.value)}
                placeholder="LOT-NEW-01"
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Expiry Date</label>
              <input
                type="date"
                value={newCntExpiry}
                onChange={(e) => setNewCntExpiry(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono bg-white"
              />
            </div>
            <div className="flex items-end gap-1.5">
              <div className="w-20">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Qty</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={newCntQty}
                  onChange={(e) => setNewCntQty(Number(e.target.value))}
                  className="w-full px-2 py-1.5 border border-slate-300 rounded font-mono bg-white"
                />
              </div>
              <button
                type="button"
                onClick={handleAddUnlistedShelfBatch}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 bg-slate-800 text-white font-semibold rounded hover:bg-slate-900 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Lot
              </button>
            </div>
          </div>
        )}

        <div className="overflow-x-auto border border-slate-200 rounded-md">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-3.5 py-2">Item &amp; Batch</th>
                <th className="px-3 py-2 whitespace-nowrap">Expiry Date</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">System Qty</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Counted Qty</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Variance</th>
                <th className="px-3.5 py-2 text-right whitespace-nowrap">Variance Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {countLines.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    No active batches in {department.name} to count. Add an unlisted shelf batch above if found.
                  </td>
                </tr>
              ) : (
                countLines.map((line, idx) => {
                  const variance = Number((line.countedQty - line.systemQty).toFixed(2));
                  const varVal = Number((variance * line.unitCost).toFixed(2));
                  const badge = expiryBadgeMeta(
                    line.expiryStatus || (line.expiryDate ? 'VALID' : 'NON_EXPIRING'),
                    line.daysRemaining,
                  );
                  return (
                    <tr key={`${line.productId}-${line.batchNumber}`}>
                      <td className="px-3.5 py-2">
                        <div className="font-medium text-slate-900">{line.productName}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {line.sku} · Batch {line.batchNumber}
                        </div>
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">
                        <span>{line.expiryDate ? line.expiryDate.slice(0, 10) : 'N/A'}</span>
                        <span className={`ml-1.5 px-1.5 py-0.5 text-[10px] font-bold rounded ${badge.className}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {line.systemQty} {line.uom}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={line.countedQty}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value));
                            setCountLines((prev) =>
                              prev.map((row, rIdx) => (rIdx === idx ? { ...row, countedQty: val } : row)),
                            );
                          }}
                          className="w-24 px-2 py-1 text-right border border-slate-300 rounded font-mono tabular-nums"
                        />
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-mono tabular-nums font-bold ${
                          variance === 0 ? 'text-slate-400' : variance > 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {variance > 0 ? `+${variance}` : variance}
                      </td>
                      <td
                        className={`px-3.5 py-2 text-right font-mono tabular-nums font-semibold ${
                          varVal === 0 ? 'text-slate-400' : varVal > 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {varVal >= 0 ? `+$${varVal.toFixed(2)}` : `-$${Math.abs(varVal).toFixed(2)}`}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <input
            type="text"
            value={countNotes}
            onChange={(e) => setCountNotes(e.target.value)}
            placeholder="Cycle count notes (e.g., Weekly Cataract Suite IOL & OVD audit)"
            className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-md"
          />
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono tabular-nums text-slate-700">
              Net Variance:{' '}
              <strong className={totalNetVarianceVal < 0 ? 'text-red-700' : 'text-emerald-700'}>
                {totalNetVarianceVal >= 0
                  ? `+$${totalNetVarianceVal.toFixed(2)}`
                  : `-$${Math.abs(totalNetVarianceVal).toFixed(2)}`}
              </strong>
            </span>
            <button
              type="button"
              disabled={countMut.isPending || countLines.length === 0}
              onClick={() => countMut.mutate()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {countMut.isPending ? 'Reconciling...' : 'Reconcile Physical Count'}
            </button>
          </div>
        </div>

        {/* Past Physical Counts */}
        {(countsQ.data?.counts || []).length > 0 && (
          <div className="pt-2 border-t border-slate-200 space-y-2">
            <h3 className="text-xs font-semibold text-slate-700">Recent Physical Count Reconciliations</h3>
            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="px-3.5 py-2">Count #</th>
                    <th className="px-3 py-2">Counted By</th>
                    <th className="px-3 py-2">Variances Posted</th>
                    <th className="px-3.5 py-2">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(countsQ.data?.counts || []).map((c) => {
                    const cItems = (countsQ.data?.items || []).filter((i) => i.count_id === c.id && i.variance_qty !== 0);
                    return (
                      <tr key={c.id}>
                        <td className="px-3.5 py-2 font-mono font-semibold">{c.count_number}</td>
                        <td className="px-3 py-2">{c.counted_by_name}</td>
                        <td className="px-3 py-2 font-mono text-[11px]">
                          {cItems.length === 0
                            ? '0 discrepancies (100% match)'
                            : cItems.map((i) => `${i.batch_number}: ${i.variance_qty > 0 ? `+${i.variance_qty}` : i.variance_qty}`).join(', ')}
                        </td>
                        <td className="px-3.5 py-2 font-mono text-[11px] text-slate-500">{c.counted_at.slice(0, 10)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
