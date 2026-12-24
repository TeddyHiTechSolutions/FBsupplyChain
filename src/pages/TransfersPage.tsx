import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { DocumentViewer, type PrintableDocumentData } from '../components/DocumentViewer';

interface TransferOverview {
  transfers: Array<{
    id: string;
    transfer_number: string;
    from_warehouse_id: string;
    to_warehouse_id: string;
    from_warehouse_name: string;
    from_branch_name: string;
    to_warehouse_name: string;
    to_branch_name: string;
    status: string;
    notes: string | null;
    created_at: string;
  }>;
  items: Array<{
    id: string;
    transfer_id: string;
    product_name: string;
    sku: string;
    issue_uom: string;
    qty_requested: number;
    qty_dispatched: number;
    qty_received: number;
    qty_damaged: number;
  }>;
}

export function TransfersPage() {
  const { orgSummary } = useAuth();
  const qc = useQueryClient();
  const [fromWh, setFromWh] = useState('');
  const [toWh, setToWh] = useState('');
  const [prodId, setProdId] = useState('');
  const [qty, setQty] = useState(5);
  const [notes, setNotes] = useState('');
  const [msg, setMsg] = useState('');
  const [printDoc, setPrintDoc] = useState<PrintableDocumentData | null>(null);

  const transfers = useQuery({
    queryKey: ['transfers'],
    queryFn: () => apiRequest<TransferOverview>('/api/transfers'),
  });

  const catalog = useQuery({
    queryKey: ['products-trf'],
    queryFn: () => apiRequest<{ products: Array<{ id: string; name: string; sku: string }> }>('/api/products/catalog'),
  });

  const createTrf = useMutation({
    mutationFn: () =>
      apiRequest('/api/transfers', {
        method: 'POST',
        body: {
          fromWarehouseId: fromWh || orgSummary?.warehouses[0]?.id,
          toWarehouseId: toWh || orgSummary?.warehouses[1]?.id || orgSummary?.warehouses[0]?.id,
          notes,
          items: [{ productId: prodId || catalog.data?.products[0]?.id, qty: Number(qty) }],
        },
      }),
    onSuccess: (res: unknown) => {
      setMsg(`Transfer ${(res as { transferNumber: string }).transferNumber} created.`);
      setNotes('');
      void qc.invalidateQueries({ queryKey: ['transfers'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const act = useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: 'approve' | 'dispatch' | 'receive'; body?: unknown }) =>
      apiRequest(`/api/transfers/${id}/${action}`, { method: 'POST', body: body ?? {} }),
    onSuccess: () => {
      setMsg('Transfer workflow updated.');
      void qc.invalidateQueries({ queryKey: ['transfers'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const receiveAll = (tId: string) => {
    const lines = (transfers.data?.items || []).filter((i) => i.transfer_id === tId);
    act.mutate({
      id: tId,
      action: 'receive',
      body: {
        items: lines.map((l) => ({
          transferItemId: l.id,
          qtyReceived: Math.max(0, l.qty_dispatched - l.qty_received - l.qty_damaged),
          qtyDamaged: 0,
        })),
      },
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Inter-Warehouse Transfers & Store Movements</h1>
        <p className="text-xs text-slate-600 mt-0.5">
          Manage stock movements between Mekelle Main Branch clinical stores and central warehouses with FEFO dispatch and receiving verification
        </p>
      </div>

      {msg && <div className="p-3 bg-blue-50 border border-blue-200 rounded text-xs text-blue-900">{msg}</div>}

      {(orgSummary?.warehouses.length ?? 0) <= 1 ? (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 text-xs text-blue-950 space-y-1">
          <div className="font-semibold">Single Central Main Store Configuration Active</div>
          <p className="text-blue-900/90">
            Fitsum Birhan currently operates with one primary store ({orgSummary?.warehouses[0]?.name || 'Central Main Store'}).
            All departments obtain stock by submitting a <span className="font-semibold">Stock Item Request Form</span> through the{' '}
            <span className="font-semibold">Department Portal</span>. When additional stores are added later, inter-store transfers
            will automatically appear here.
          </p>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createTrf.mutate();
          }}
          className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
        >
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">From Warehouse</label>
          <select
            value={fromWh || orgSummary?.warehouses[0]?.id || ''}
            onChange={(e) => setFromWh(e.target.value)}
            className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
          >
            {orgSummary?.warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} · {w.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">To Warehouse</label>
          <select
            value={toWh || orgSummary?.warehouses[1]?.id || ''}
            onChange={(e) => setToWh(e.target.value)}
            className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
          >
            {orgSummary?.warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} · {w.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Product</label>
          <select
            value={prodId || catalog.data?.products[0]?.id || ''}
            onChange={(e) => setProdId(e.target.value)}
            className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
          >
            {catalog.data?.products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.sku} · {p.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Qty & Reason</label>
          <div className="flex gap-2">
            <input
              type="number"
              min={1}
              value={qty}
              onChange={(e) => setQty(Number(e.target.value))}
              className="w-20 px-2 py-2 text-xs border border-slate-300 rounded-md font-mono"
            />
            <input
              placeholder="Transfer note"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="flex-1 px-2.5 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={createTrf.isPending}
          className="sm:col-span-2 lg:col-span-1 px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-md hover:bg-blue-800"
        >
          Request Transfer
        </button>
      </form>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-4 py-2.5 whitespace-nowrap">Transfer #</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Route (From → To)</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Items</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Status</th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {transfers.data?.transfers.map((t) => {
                const lines = (transfers.data?.items || []).filter((i) => i.transfer_id === t.id);
                return (
                  <tr key={t.id}>
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">{t.transfer_number}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">
                        {t.from_warehouse_name} → {t.to_warehouse_name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {t.from_branch_name === t.to_branch_name ? t.from_branch_name : `${t.from_branch_name} → ${t.to_branch_name}`}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">
                      {lines.map((l) => `${l.sku} (${l.qty_requested})`).join(', ')}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-800 whitespace-nowrap">{t.status.replace(/_/g, ' ')}</td>
                    <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                      {t.status === 'PENDING_APPROVAL' && (
                        <button
                          type="button"
                          onClick={() => act.mutate({ id: t.id, action: 'approve' })}
                          className="px-2.5 py-1 bg-blue-700 text-white rounded hover:bg-blue-800"
                        >
                          Approve
                        </button>
                      )}
                      {['APPROVED', 'PENDING_APPROVAL'].includes(t.status) && (
                        <button
                          type="button"
                          onClick={() => act.mutate({ id: t.id, action: 'dispatch' })}
                          className="px-2.5 py-1 bg-amber-600 text-white rounded hover:bg-amber-700"
                        >
                          Dispatch Stock
                        </button>
                      )}
                      {['IN_TRANSIT', 'PARTIALLY_RECEIVED'].includes(t.status) && (
                        <button
                          type="button"
                          onClick={() => receiveAll(t.id)}
                          className="px-2.5 py-1 bg-emerald-700 text-white rounded hover:bg-emerald-800"
                        >
                          Confirm Receipt
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setPrintDoc({
                            docType: 'STOCK TRANSFER VOUCHER',
                            docNumber: t.transfer_number,
                            date: t.created_at,
                            branchName: `${t.from_branch_name} → ${t.to_branch_name}`,
                            partyLabel: 'Warehouse Transfer Route',
                            partyValue: `${t.from_warehouse_name} → ${t.to_warehouse_name}`,
                            notes: t.notes || undefined,
                            columns: ['SKU', 'Item', 'Requested', 'Dispatched', 'Received', 'Damaged'],
                            rows: lines.map((l) => [l.sku, l.product_name, l.qty_requested, l.qty_dispatched, l.qty_received, l.qty_damaged]),
                          })
                        }
                        className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50"
                      >
                        A4 Voucher
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <DocumentViewer doc={printDoc} onClose={() => setPrintDoc(null)} />
    </div>
  );
}
