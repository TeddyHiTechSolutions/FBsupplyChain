import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { DocumentViewer, type PrintableDocumentData } from '../components/DocumentViewer';

interface ProcurementOverview {
  requisitions: Array<{ id: string; pr_number: string; department_name: string; priority: string; status: string; estimated_total: number; warehouse_name: string; created_at: string }>;
  orders: Array<{ id: string; po_number: string; supplier_name: string; warehouse_name: string; branch_name: string; status: string; total_amount: number; created_at: string }>;
  orderItems: Array<{ id: string; purchase_order_id: string; product_id: string; product_name: string; sku: string; qty_ordered: number; qty_received: number; unit_price: number }>;
  receipts: Array<{ id: string; grn_number: string; po_number: string; warehouse_name: string; qc_status: string; received_at: string }>;
  invoices: Array<{ id: string; invoice_number: string; po_number: string; supplier_name: string; match_status: string; total_amount: number; paid_amount: number; status: string }>;
}

export function ProcurementPage() {
  const { orgSummary, selectedWarehouseId } = useAuth();
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');
  const [printDoc, setPrintDoc] = useState<PrintableDocumentData | null>(null);

  // New PO form
  const [whId, setWhId] = useState('');
  const [supId, setSupId] = useState('');
  const [prodId, setProdId] = useState('');
  const [qty, setQty] = useState(10);
  const [unitPrice, setUnitPrice] = useState(95);

  // Partial GRN modal state
  const [receivingPoId, setReceivingPoId] = useState<string | null>(null);
  const [batchNumber, setBatchNumber] = useState(`BAT-${new Date().getFullYear()}-01`);
  const [expiryDate, setExpiryDate] = useState('2028-12-31');
  const [receiveQtyMap, setReceiveQtyMap] = useState<Record<string, number>>({});

  const overview = useQuery({
    queryKey: ['procurement-overview'],
    queryFn: () => apiRequest<ProcurementOverview>('/api/procurement/overview'),
  });

  const catalog = useQuery({
    queryKey: ['catalog-proc'],
    queryFn: () =>
      apiRequest<{
        products: Array<{ id: string; name: string; sku: string; standard_cost: number }>;
        suppliers: Array<{ id: string; name: string }>;
      }>('/api/products/catalog'),
  });

  const createPo = useMutation({
    mutationFn: () =>
      apiRequest('/api/procurement/orders', {
        method: 'POST',
        body: {
          warehouseId: whId || selectedWarehouseId || orgSummary?.warehouses[0]?.id,
          supplierId: supId || catalog.data?.suppliers[0]?.id,
          items: [
            {
              productId: prodId || catalog.data?.products[0]?.id,
              qty: Number(qty),
              unitPrice: Number(unitPrice),
            },
          ],
        },
      }),
    onSuccess: (res: unknown) => {
      const r = res as { poNumber: string; status: string };
      setMsg(`Purchase Order ${r.poNumber} created (${r.status}).`);
      void qc.invalidateQueries({ queryKey: ['procurement-overview'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const approvePo = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/procurement/orders/${id}/approve`, { method: 'POST', body: {} }),
    onSuccess: () => {
      setMsg('Purchase order approved and issued to supplier.');
      void qc.invalidateQueries({ queryKey: ['procurement-overview'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const receivePo = useMutation({
    mutationFn: () => {
      const poItems = (overview.data?.orderItems || []).filter((i) => i.purchase_order_id === receivingPoId);
      const items = poItems
        .map((i) => ({
          poItemId: i.id,
          qtyReceived: Number(receiveQtyMap[i.id] ?? i.qty_ordered - i.qty_received),
          batchNumber,
          expiryDate,
        }))
        .filter((x) => x.qtyReceived > 0);
      return apiRequest(`/api/procurement/orders/${receivingPoId}/receive`, {
        method: 'POST',
        body: { qcStatus: 'PASSED', createInvoice: true, items },
      });
    },
    onSuccess: (res: unknown) => {
      const r = res as { grnNumber: string; poStatus: string };
      setMsg(`GRN ${r.grnNumber} posted (${r.poStatus}), 3-way invoice & GL accrual generated.`);
      setReceivingPoId(null);
      void qc.invalidateQueries({ queryKey: ['procurement-overview'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const openPoPrint = (po: ProcurementOverview['orders'][number]) => {
    const lines = (overview.data?.orderItems || []).filter((i) => i.purchase_order_id === po.id);
    setPrintDoc({
      docType: 'PURCHASE ORDER',
      docNumber: po.po_number,
      date: po.created_at,
      branchName: po.branch_name,
      partyLabel: 'Supplier',
      partyValue: po.supplier_name,
      notes: `Deliver to Warehouse: ${po.warehouse_name}`,
      columns: ['SKU', 'Item Description', 'Qty Ordered', 'Qty Received', 'Unit Price', 'Line Total'],
      rows: lines.map((l) => [
        l.sku,
        l.product_name,
        l.qty_ordered,
        l.qty_received,
        `$${l.unit_price.toFixed(2)}`,
        `$${(l.qty_ordered * l.unit_price).toFixed(2)}`,
      ]),
      totalLabel: 'PO Total',
      totalValue: `$${po.total_amount.toFixed(2)}`,
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Procurement, Purchase Orders & Goods Receiving (GRN)</h1>
        <p className="text-xs text-slate-600 mt-0.5">
          Requisition to PO, approval routing, partial batch/expiry receiving, 3-way invoice matching, and A4 vouchers
        </p>
      </div>

      {msg && <div className="p-3 bg-blue-50 border border-blue-200 rounded text-xs text-blue-900">{msg}</div>}

      {/* Create PO */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          createPo.mutate();
        }}
        className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Receiving Warehouse</label>
          <select
            value={whId || selectedWarehouseId || orgSummary?.warehouses[0]?.id || ''}
            onChange={(e) => setWhId(e.target.value)}
            className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
          >
            {orgSummary?.warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Supplier</label>
          <select
            value={supId || catalog.data?.suppliers[0]?.id || ''}
            onChange={(e) => setSupId(e.target.value)}
            className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
          >
            {catalog.data?.suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-700 mb-1">Ophthalmic Product</label>
          <select
            value={prodId || catalog.data?.products[0]?.id || ''}
            onChange={(e) => {
              setProdId(e.target.value);
              const found = catalog.data?.products.find((p) => p.id === e.target.value);
              if (found) setUnitPrice(found.standard_cost);
            }}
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
          <label className="block text-xs font-medium text-slate-700 mb-1">Qty / Unit Price</label>
          <div className="flex gap-1.5">
            <input
              type="number"
              min={1}
              value={qty}
              onChange={(e) => setQty(Number(e.target.value))}
              className="w-1/2 px-2 py-2 text-xs border border-slate-300 rounded-md font-mono"
            />
            <input
              type="number"
              step="0.01"
              value={unitPrice}
              onChange={(e) => setUnitPrice(Number(e.target.value))}
              className="w-1/2 px-2 py-2 text-xs border border-slate-300 rounded-md font-mono"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={createPo.isPending}
          className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-md hover:bg-blue-800"
        >
          Issue PO
        </button>
      </form>

      {/* Partial Receiving Panel */}
      {receivingPoId && (
        <div className="bg-white border border-blue-300 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Goods Receiving Note (Partial / Batch Entry)</h2>
            <button type="button" onClick={() => setReceivingPoId(null)} className="text-xs text-slate-500 hover:text-slate-800">
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-md">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Batch Number</label>
              <input
                value={batchNumber}
                onChange={(e) => setBatchNumber(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Expiry Date</label>
              <input
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border border-slate-200">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="px-3 py-2 whitespace-nowrap">Product</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">Ordered</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">Already Received</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">Receive Now</th>
                </tr>
              </thead>
              <tbody>
                {(overview.data?.orderItems || [])
                  .filter((i) => i.purchase_order_id === receivingPoId && i.qty_ordered > i.qty_received)
                  .map((i) => (
                    <tr key={i.id} className="border-b border-slate-100">
                      <td className="px-3 py-2 font-medium">{i.product_name}</td>
                      <td className="px-3 py-2 text-right font-mono">{i.qty_ordered}</td>
                      <td className="px-3 py-2 text-right font-mono">{i.qty_received}</td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min={0}
                          max={i.qty_ordered - i.qty_received}
                          value={receiveQtyMap[i.id] ?? i.qty_ordered - i.qty_received}
                          onChange={(e) => setReceiveQtyMap({ ...receiveQtyMap, [i.id]: Number(e.target.value) })}
                          className="w-24 px-2 py-1 text-right border border-slate-300 rounded font-mono"
                        />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <button
            type="button"
            onClick={() => receivePo.mutate()}
            disabled={receivePo.isPending}
            className="px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-md hover:bg-emerald-800"
          >
            Confirm Goods Receipt & Post to Inventory
          </button>
        </div>
      )}

      {/* Purchase Orders Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
          Purchase Orders ({overview.data?.orders.length || 0})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-4 py-2.5">PO Number</th>
                <th className="px-4 py-2.5">Supplier</th>
                <th className="px-4 py-2.5">Warehouse</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Amount</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overview.data?.orders.map((po) => (
                <tr key={po.id}>
                  <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{po.po_number}</td>
                  <td className="px-4 py-2.5">{po.supplier_name}</td>
                  <td className="px-4 py-2.5 text-slate-600">{po.warehouse_name}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-800">{po.status.replace(/_/g, ' ')}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">${po.total_amount.toFixed(2)}</td>
                  <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                    {po.status === 'PENDING_APPROVAL' && (
                      <button
                        type="button"
                        onClick={() => approvePo.mutate(po.id)}
                        className="px-2.5 py-1 bg-blue-700 text-white rounded hover:bg-blue-800"
                      >
                        Approve
                      </button>
                    )}
                    {['ISSUED', 'PARTIALLY_RECEIVED'].includes(po.status) && (
                      <button
                        type="button"
                        onClick={() => {
                          setReceivingPoId(po.id);
                          setReceiveQtyMap({});
                        }}
                        className="px-2.5 py-1 bg-emerald-700 text-white rounded hover:bg-emerald-800"
                      >
                        Receive GRN
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openPoPrint(po)}
                      className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50"
                    >
                      A4 Print
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* GRNs & 3-Way Invoices */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
            Goods Receiving Notes ({overview.data?.receipts.length || 0})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-4 py-2 whitespace-nowrap">GRN</th>
                  <th className="px-4 py-2 whitespace-nowrap">PO Ref</th>
                  <th className="px-4 py-2 whitespace-nowrap">Warehouse</th>
                  <th className="px-4 py-2 whitespace-nowrap">QC</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {overview.data?.receipts.map((gr) => (
                  <tr key={gr.id}>
                    <td className="px-4 py-2 font-mono font-semibold whitespace-nowrap">{gr.grn_number}</td>
                    <td className="px-4 py-2 font-mono text-slate-600 whitespace-nowrap">{gr.po_number}</td>
                    <td className="px-4 py-2 text-slate-600">{gr.warehouse_name}</td>
                    <td className="px-4 py-2 text-emerald-700 font-medium whitespace-nowrap">{gr.qc_status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
            3-Way Matched Supplier Invoices ({overview.data?.invoices.length || 0})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-4 py-2 whitespace-nowrap">Invoice</th>
                  <th className="px-4 py-2 whitespace-nowrap">Supplier</th>
                  <th className="px-4 py-2 text-right whitespace-nowrap">Amount</th>
                  <th className="px-4 py-2 whitespace-nowrap">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {overview.data?.invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="px-4 py-2 font-mono font-semibold whitespace-nowrap">{inv.invoice_number}</td>
                    <td className="px-4 py-2 text-slate-700">{inv.supplier_name}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">${inv.total_amount.toFixed(2)}</td>
                    <td className="px-4 py-2 text-slate-700 whitespace-nowrap">{inv.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <DocumentViewer doc={printDoc} onClose={() => setPrintDoc(null)} />
    </div>
  );
}
