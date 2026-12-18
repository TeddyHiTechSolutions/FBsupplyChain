import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, FileText, Send, XCircle } from 'lucide-react';
import { apiRequest } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type { PrintableDocumentData } from '../DocumentViewer';
import type {
  ClinicalDepartment,
  DeptRequisitionOverview,
  DeptStockItem,
  DeptTransfer,
  DeptTransferItem,
  EligibleWarehouse,
} from './types';

interface ProductOption {
  id: string;
  sku: string;
  name: string;
}

interface Props {
  departments: ClinicalDepartment[];
  selectedDepartment: ClinicalDepartment | undefined;
  warehouses: EligibleWarehouse[];
  catalog: ProductOption[];
  onPrintDoc: (doc: PrintableDocumentData) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function DeptTransfersTab({
  departments,
  selectedDepartment,
  warehouses,
  catalog,
  onPrintDoc,
  onNotify,
}: Props) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const canApprove = Boolean(
    user?.isSuperAdmin || user?.permissions.includes('*') || user?.permissions.includes('departments:approve'),
  );

  // Dept-to-Dept transfer form
  const [fromDeptId, setFromDeptId] = useState(selectedDepartment?.id || departments[0]?.id || '');
  const [toDeptId, setToDeptId] = useState('');
  const [trfProdId, setTrfProdId] = useState('');
  const [trfBatch, setTrfBatch] = useState('');
  const [trfQty, setTrfQty] = useState(2);
  const [trfNotes, setTrfNotes] = useState('');

  // Warehouse requisition form
  const [reqWhId, setReqWhId] = useState('');
  const [reqProdId, setReqProdId] = useState('');
  const [reqQty, setReqQty] = useState(4);

  const effectiveFromDeptId = fromDeptId || selectedDepartment?.id || departments[0]?.id || '';
  const targetOptions = departments.filter((d) => d.id !== effectiveFromDeptId);
  const effectiveToDeptId = toDeptId && toDeptId !== effectiveFromDeptId ? toDeptId : targetOptions[0]?.id || '';

  const transfersQ = useQuery({
    queryKey: ['dept-transfers', selectedDepartment?.id || 'ALL'],
    queryFn: () =>
      apiRequest<{ transfers: DeptTransfer[]; items: DeptTransferItem[] }>(
        `/api/departments/transfers${selectedDepartment?.id ? `?departmentId=${encodeURIComponent(selectedDepartment.id)}` : ''}`,
      ),
  });

  const fromStockQ = useQuery({
    queryKey: ['dept-stock-for-transfer', effectiveFromDeptId],
    enabled: Boolean(effectiveFromDeptId),
    queryFn: () =>
      apiRequest<{ items: DeptStockItem[] }>(`/api/departments/stock?departmentId=${encodeURIComponent(effectiveFromDeptId)}`),
  });

  const reqsQ = useQuery({
    queryKey: ['dept-reqs'],
    queryFn: () => apiRequest<DeptRequisitionOverview>('/api/departments/requisitions'),
  });

  const sourceStockItems = (fromStockQ.data?.items || []).filter((i) => i.usable_qty > 0);
  const selectedSourceItem =
    sourceStockItems.find((i) => i.product_id === trfProdId) || sourceStockItems[0];
  const eligibleSourceBatches = (selectedSourceItem?.batches || []).filter((b) => !b.is_expired && b.qty_on_hand > 0);
  const selectedBatchObj = eligibleSourceBatches.find((b) => b.batch_number === trfBatch);
  const maxTransferQty = selectedBatchObj ? selectedBatchObj.qty_on_hand : selectedSourceItem?.usable_qty || 1;

  const branchWarehouses = warehouses.filter((w) => !selectedDepartment || w.branch_id === selectedDepartment.branch_id);

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ['dept-transfers'] });
    void qc.invalidateQueries({ queryKey: ['dept-stock-for-transfer'] });
    void qc.invalidateQueries({ queryKey: ['dept-stock'] });
    void qc.invalidateQueries({ queryKey: ['dept-dashboard'] });
    void qc.invalidateQueries({ queryKey: ['dept-ledger'] });
    void qc.invalidateQueries({ queryKey: ['dept-reqs'] });
    void qc.invalidateQueries({ queryKey: ['unified-batch-registry'] });
  };

  const createTrfMut = useMutation({
    mutationFn: () =>
      apiRequest<{ transferNumber: string }>('/api/departments/transfers', {
        method: 'POST',
        body: {
          fromDepartmentId: effectiveFromDeptId,
          toDepartmentId: effectiveToDeptId,
          notes: trfNotes || undefined,
          items: [
            {
              productId: selectedSourceItem?.product_id,
              batchNumber: trfBatch || undefined,
              qty: Number(trfQty),
            },
          ],
        },
      }),
    onSuccess: (res) => {
      onNotify(`Department transfer ${res.transferNumber} submitted for supervisor authorization.`);
      setTrfNotes('');
      setTrfBatch('');
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  const authorizeMut = useMutation({
    mutationFn: (p: { id: string; action: 'APPROVE' | 'REJECT' }) =>
      apiRequest<{ transferNumber: string; status: string }>(`/api/departments/transfers/${p.id}/authorize`, {
        method: 'POST',
        body: { action: p.action },
      }),
    onSuccess: (res) => {
      onNotify(`Transfer ${res.transferNumber} marked ${res.status}.`);
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  const dispatchMut = useMutation({
    mutationFn: (id: string) =>
      apiRequest<{ transferNumber: string }>(`/api/departments/transfers/${id}/dispatch`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: (res) => {
      onNotify(`Transfer ${res.transferNumber} dispatched via FEFO and now IN_TRANSIT.`);
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  const receiveMut = useMutation({
    mutationFn: (id: string) =>
      apiRequest<{ transferNumber: string }>(`/api/departments/transfers/${id}/receive`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: (res) => {
      onNotify(`Transfer ${res.transferNumber} received into destination department sub-store.`);
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  const createReqMut = useMutation({
    mutationFn: () =>
      apiRequest<{ reqNumber: string }>('/api/departments/requisitions', {
        method: 'POST',
        body: {
          departmentId: selectedDepartment?.id || departments[0]?.id,
          warehouseId: reqWhId || branchWarehouses[0]?.id,
          items: [{ productId: reqProdId || catalog[0]?.id, qty: Number(reqQty) }],
        },
      }),
    onSuccess: (res) => {
      onNotify(`Warehouse requisition ${res.reqNumber} created.`);
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  const receiveReqIntoDeptMut = useMutation({
    mutationFn: (r: DeptRequisitionOverview['requisitions'][0]) => {
      const lines = (reqsQ.data?.items || []).filter((i) => i.requisition_id === r.id && i.qty_requested > i.qty_issued);
      return apiRequest<{ txNumber: string }>('/api/departments/receive-from-warehouse', {
        method: 'POST',
        body: {
          departmentId: r.department_id,
          warehouseId: r.warehouse_id,
          requisitionId: r.id,
          notes: `Received via Requisition ${r.req_number}`,
          items: lines.map((l) => ({
            productId: l.product_id,
            requisitionItemId: l.id,
            qty: l.qty_requested - l.qty_issued,
          })),
        },
      });
    },
    onSuccess: (res) => {
      onNotify(`Requisition received into department batch inventory (${res.txNumber}).`);
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  const directIssueReqMut = useMutation({
    mutationFn: (rId: string) => {
      const lines = (reqsQ.data?.items || []).filter((i) => i.requisition_id === rId && i.qty_requested > i.qty_issued);
      return apiRequest(`/api/departments/requisitions/${rId}/issue`, {
        method: 'POST',
        body: {
          items: lines.map((l) => ({ itemId: l.id, qtyToIssue: l.qty_requested - l.qty_issued })),
        },
      });
    },
    onSuccess: () => {
      onNotify('Issued directly from warehouse and expensed to cost center.');
      invalidateAll();
    },
    onError: (e: Error) => onNotify(e.message, true),
  });

  return (
    <div className="space-y-6">
      {/* Department-to-Department Transfer Request */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Department-to-Department Stock Transfer (Authorized)</h2>
          <p className="text-[11px] text-slate-500">
            Transfer clinical stock between departments. Supervisor authorization is mandatory before dispatch.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            createTrfMut.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end text-xs"
        >
          <div>
            <label className="block font-medium text-slate-700 mb-1">From Department</label>
            <select
              value={effectiveFromDeptId}
              onChange={(e) => {
                setFromDeptId(e.target.value);
                setTrfProdId('');
                setTrfBatch('');
              }}
              className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
            >
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} · {d.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">To Department</label>
            <select
              value={effectiveToDeptId}
              onChange={(e) => setToDeptId(e.target.value)}
              className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
            >
              {targetOptions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} · {d.name}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label className="block font-medium text-slate-700 mb-1">Clinical Item</label>
            <select
              value={selectedSourceItem?.product_id || ''}
              onChange={(e) => {
                setTrfProdId(e.target.value);
                setTrfBatch('');
              }}
              className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
            >
              {sourceStockItems.length === 0 ? (
                <option value="">No usable stock in source dept</option>
              ) : (
                sourceStockItems.map((i) => (
                  <option key={i.product_id} value={i.product_id}>
                    {i.sku} · {i.product_name} (Avail: {i.usable_qty})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="sm:col-span-2 lg:col-span-2">
            <label className="block font-medium text-slate-700 mb-1">Source Batch &amp; Expiry (Non-Expired)</label>
            <select
              value={selectedBatchObj ? trfBatch : ''}
              onChange={(e) => setTrfBatch(e.target.value)}
              disabled={eligibleSourceBatches.length === 0}
              className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white font-mono text-[11px]"
            >
              <option value="">
                Auto FEFO ({eligibleSourceBatches.length} eligible lot{eligibleSourceBatches.length === 1 ? '' : 's'})
              </option>
              {eligibleSourceBatches.map((b) => (
                <option key={b.id} value={b.batch_number}>
                  {b.batch_number} · Exp {b.expiry_date || 'N/A'} · Qty {b.qty_on_hand}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Qty (Max {maxTransferQty})</label>
            <input
              type="number"
              min={0.01}
              max={maxTransferQty}
              step="any"
              required
              value={trfQty}
              onChange={(e) => setTrfQty(Number(e.target.value))}
              className="w-full px-2.5 py-2 border border-slate-300 rounded-md font-mono"
            />
          </div>

          <button
            type="submit"
            disabled={createTrfMut.isPending || !selectedSourceItem || !effectiveToDeptId}
            className="px-3 py-2 bg-blue-700 text-white font-semibold rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
          >
            {createTrfMut.isPending ? 'Submitting...' : 'Request Transfer'}
          </button>

          <div className="sm:col-span-2 lg:col-span-6">
            <input
              type="text"
              value={trfNotes}
              onChange={(e) => setTrfNotes(e.target.value)}
              placeholder="Clinical justification / OT transfer note (optional)"
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
          </div>
        </form>

        {/* Dept Transfers Table */}
        <div className="overflow-x-auto border border-slate-200 rounded-md">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-3.5 py-2 whitespace-nowrap">Transfer #</th>
                <th className="px-3 py-2">Route</th>
                <th className="px-3 py-2">Items</th>
                <th className="px-3 py-2 whitespace-nowrap">Requested / Authorized</th>
                <th className="px-3 py-2 whitespace-nowrap">Status</th>
                <th className="px-3.5 py-2 text-right whitespace-nowrap">Workflow Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(transfersQ.data?.transfers || []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    No department-to-department transfers found.
                  </td>
                </tr>
              ) : (
                (transfersQ.data?.transfers || []).map((t) => {
                  const lines = (transfersQ.data?.items || []).filter((i) => i.transfer_id === t.id);
                  return (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="px-3.5 py-2.5 font-mono font-semibold whitespace-nowrap">{t.transfer_number}</td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5 font-medium text-slate-900">
                          <span>{t.from_dept_name}</span>
                          <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>{t.to_dept_name}</span>
                        </div>
                        {t.notes && <div className="text-[11px] text-slate-500 truncate max-w-xs">{t.notes}</div>}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">
                        {lines.map((l) => (
                          <div key={l.id} className="font-mono text-[11px]">
                            {l.sku}: {l.qty_requested} {l.issue_uom}{' '}
                            {l.batch_number
                              ? `(${l.batch_number}${l.expiry_date ? ` · Exp ${l.expiry_date.slice(0, 10)}` : ''})`
                              : '(Auto FEFO)'}
                          </div>
                        ))}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-slate-600">
                        <div>Req: {t.requested_by_name}</div>
                        {t.authorized_by_name && <div>Auth: {t.authorized_by_name}</div>}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 text-[10px] font-bold rounded ${
                            t.status === 'PENDING_AUTH'
                              ? 'bg-amber-100 text-amber-800'
                              : t.status === 'AUTHORIZED'
                                ? 'bg-blue-100 text-blue-800'
                                : t.status === 'IN_TRANSIT'
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : t.status === 'RECEIVED'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {t.status}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                        {t.status === 'PENDING_AUTH' && canApprove && (
                          <>
                            <button
                              type="button"
                              onClick={() => authorizeMut.mutate({ id: t.id, action: 'APPROVE' })}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Authorize
                            </button>
                            <button
                              type="button"
                              onClick={() => authorizeMut.mutate({ id: t.id, action: 'REJECT' })}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold border border-red-300 text-red-700 rounded hover:bg-red-50"
                            >
                              <XCircle className="w-3 h-3" />
                              Reject
                            </button>
                          </>
                        )}
                        {t.status === 'AUTHORIZED' && (
                          <button
                            type="button"
                            onClick={() => dispatchMut.mutate(t.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-blue-700 text-white rounded hover:bg-blue-800"
                          >
                            <Send className="w-3 h-3" />
                            Dispatch FEFO
                          </button>
                        )}
                        {t.status === 'IN_TRANSIT' && (
                          <button
                            type="button"
                            onClick={() => receiveMut.mutate(t.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800"
                          >
                            Receive Stock
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Main Warehouse Requisitions Section */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Main Warehouse Requisitions &amp; Sub-Store Fulfillment</h2>
          <p className="text-[11px] text-slate-500">
            Request supplies from branch medical/surgical stores and receive them directly into department batch inventory.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            createReqMut.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end text-xs"
        >
          <div>
            <label className="block font-medium text-slate-700 mb-1">Issuing Branch Store</label>
            <select
              value={reqWhId || branchWarehouses[0]?.id || ''}
              onChange={(e) => setReqWhId(e.target.value)}
              className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
            >
              {branchWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
          <div className="lg:col-span-2">
            <label className="block font-medium text-slate-700 mb-1">Clinical / Surgical Item</label>
            <select
              value={reqProdId || catalog[0]?.id || ''}
              onChange={(e) => setReqProdId(e.target.value)}
              className="w-full px-2.5 py-2 border border-slate-300 rounded-md bg-white"
            >
              {catalog.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} · {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-2">
            <input
              type="number"
              min={1}
              value={reqQty}
              onChange={(e) => setReqQty(Number(e.target.value))}
              className="w-20 px-2.5 py-2 border border-slate-300 rounded-md font-mono"
            />
            <button
              type="submit"
              disabled={createReqMut.isPending}
              className="flex-1 px-3 py-2 bg-slate-900 text-white font-semibold rounded-md hover:bg-slate-800 whitespace-nowrap"
            >
              Request
            </button>
          </div>
        </form>

        <div className="overflow-x-auto border border-slate-200 rounded-md">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-3.5 py-2 whitespace-nowrap">Req #</th>
                <th className="px-3 py-2">Department</th>
                <th className="px-3 py-2">Source Warehouse</th>
                <th className="px-3 py-2">Requested Items</th>
                <th className="px-3 py-2 whitespace-nowrap">Status</th>
                <th className="px-3.5 py-2 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(reqsQ.data?.requisitions || [])
                .filter((r) => !selectedDepartment || r.department_id === selectedDepartment.id)
                .map((r) => {
                  const lines = (reqsQ.data?.items || []).filter((i) => i.requisition_id === r.id);
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-3.5 py-2.5 font-mono font-semibold whitespace-nowrap">{r.req_number}</td>
                      <td className="px-3 py-2.5 font-medium text-slate-900">{r.department_name}</td>
                      <td className="px-3 py-2.5 text-slate-600">{r.warehouse_name}</td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-700">
                        {lines.map((l) => `${l.sku}: ${l.qty_issued}/${l.qty_requested}`).join(', ')}
                      </td>
                      <td className="px-3 py-2.5 font-semibold whitespace-nowrap">{r.status}</td>
                      <td className="px-3.5 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                        {r.status !== 'ISSUED' && (
                          <>
                            <button
                              type="button"
                              onClick={() => receiveReqIntoDeptMut.mutate(r)}
                              className="px-2.5 py-1 text-[11px] font-semibold bg-blue-700 text-white rounded hover:bg-blue-800"
                            >
                              Receive into Dept Store
                            </button>
                            <button
                              type="button"
                              onClick={() => directIssueReqMut.mutate(r.id)}
                              className="px-2 py-1 text-[11px] font-medium border border-emerald-300 text-emerald-800 rounded hover:bg-emerald-50"
                            >
                              Issue &amp; Expense
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            onPrintDoc({
                              docType: 'DEPARTMENT STOCK ISSUE VOUCHER',
                              docNumber: r.req_number,
                              date: r.created_at,
                              branchName: r.branch_name,
                              partyLabel: 'Requesting Clinical Department',
                              partyValue: `${r.department_name} (${r.dept_type})`,
                              notes: `Issued from ${r.warehouse_name}`,
                              columns: ['SKU', 'Item', 'Requested', 'Issued', 'Consumed', 'Returned'],
                              rows: lines.map((l) => [l.sku, l.product_name, l.qty_requested, l.qty_issued, l.qty_consumed, l.qty_returned]),
                            })
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 border border-slate-300 rounded hover:bg-slate-50"
                        >
                          <FileText className="w-3 h-3" />
                          Voucher
                        </button>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
