import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import { apiRequest } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type { PrintableDocumentData } from '../DocumentViewer';
import type { CashRegisterRow, OpticalCatalogProduct, OpticalCustomer, OpticalOrder, OpticalOrderPair, OpticalPrescription } from './types';

interface PairDraft {
  prescriptionId: string;
  frameProductId: string;
  frameSerial: string;
  rightLensProductId: string;
  leftLensProductId: string;
  coatingCharge: number;
  workshopCharge: number;
  pairDiscount: number;
}

interface WarrantyRow {
  id: string;
  order_number: string;
  customer_name: string;
  product_name: string | null;
  warranty_scope: string;
  start_date: string;
  end_date: string;
  status: string;
}

interface ReturnRow {
  id: string;
  return_number: string;
  order_number: string;
  customer_name: string;
  product_name: string | null;
  disposition: string;
  refund_amount: number;
  refund_method: string;
  processed_by_name: string;
  created_at: string;
}

export function OpticalOrdersOpsTab({
  customers,
  prescriptions,
  orders,
  pairs,
  onPrintDoc,
}: {
  customers: OpticalCustomer[];
  prescriptions: OpticalPrescription[];
  orders: OpticalOrder[];
  pairs: OpticalOrderPair[];
  onPrintDoc: (doc: PrintableDocumentData) => void;
}) {
  const { orgSummary } = useAuth();
  const qc = useQueryClient();

  const [subView, setSubView] = useState<'orders' | 'warranties' | 'returns'>('orders');
  const [msg, setMsg] = useState('');

  const optWarehouses = useMemo(() => {
    const all = orgSummary?.warehouses || [];
    const shops = all.filter((w) => w.warehouse_type === 'OPTICAL_SHOP' || w.code === 'WE-PHM');
    return shops.length > 0 ? shops : all;
  }, [orgSummary]);

  const catalog = useQuery({
    queryKey: ['optical-orders-catalog'],
    queryFn: () => apiRequest<{ products: OpticalCatalogProduct[] }>('/api/optical/catalog'),
  });
  const registers = useQuery({
    queryKey: ['optical-registers'],
    queryFn: () => apiRequest<{ registers: CashRegisterRow[] }>('/api/optical/registers'),
  });
  const warranties = useQuery({
    queryKey: ['optical-warranties'],
    queryFn: () => apiRequest<{ warranties: WarrantyRow[]; claims: Array<{ id: string; claim_number: string; order_number: string; customer_name: string; decision: string; claim_reason: string }> }>('/api/optical/warranties'),
  });
  const returns = useQuery({
    queryKey: ['optical-returns'],
    queryFn: () => apiRequest<{ returns: ReturnRow[] }>('/api/optical/returns'),
  });

  const frames = (catalog.data?.products || []).filter((p) => p.category_domain === 'OPTICAL_FRAME' || p.category_domain === 'OPTICAL_SUNGLASSES');
  const lenses = (catalog.data?.products || []).filter((p) => p.category_domain === 'OPTICAL_LENS');

  // Multi-Pair Custom Order State
  const [warehouseId, setWarehouseId] = useState(optWarehouses[0]?.id || '');
  const [customerId, setCustomerId] = useState(customers[0]?.id || '');
  const [priority, setPriority] = useState<'NORMAL' | 'HIGH' | 'URGENT'>('NORMAL');
  const [sendToWorkshop, setSendToWorkshop] = useState(true);
  const [additionalCharges, setAdditionalCharges] = useState(0);
  const [orderDiscount, setOrderDiscount] = useState(0);
  const [depositMethod, setDepositMethod] = useState<'CASH' | 'CARD' | 'TELEBIRR' | 'INSURANCE'>('CARD');
  const [depositAmount, setDepositAmount] = useState(200);
  const [pairDrafts, setPairDrafts] = useState<PairDraft[]>([
    {
      prescriptionId: prescriptions[0]?.id || '',
      frameProductId: '',
      frameSerial: '',
      rightLensProductId: '',
      leftLensProductId: '',
      coatingCharge: 25,
      workshopCharge: 20,
      pairDiscount: 0,
    },
  ]);

  // AR Settlement Modal
  const [settleOrder, setSettleOrder] = useState<OpticalOrder | null>(null);
  const [settleAmount, setSettleAmount] = useState(0);
  const [settleMethod, setSettleMethod] = useState<'CASH' | 'CARD' | 'TELEBIRR' | 'INSURANCE'>('TELEBIRR');

  // Warranty Claim State
  const [claimWarrantyId, setClaimWarrantyId] = useState('');
  const [claimReason, setClaimReason] = useState('');
  const [claimDecision, setClaimDecision] = useState<'APPROVED_REPAIR' | 'APPROVED_REPLACEMENT' | 'REJECTED'>('APPROVED_REPLACEMENT');

  // Controlled Return Form
  const [retOrderId, setRetOrderId] = useState('');
  const [retProdId, setRetProdId] = useState('');
  const [retReason, setRetReason] = useState('');
  const [retDisp, setRetDisp] = useState<'RESTOCK' | 'QUARANTINE' | 'REPAIR' | 'WRITE_OFF'>('RESTOCK');
  const [retRefund, setRetRefund] = useState(0);
  const [retMethod, setRetMethod] = useState<'CASH' | 'CARD' | 'TELEBIRR' | 'CREDIT_REVERSAL'>('CASH');

  const openReg = (registers.data?.registers || []).find((r) => r.status === 'OPEN');

  const createMultiPair = useMutation({
    mutationFn: () =>
      apiRequest<{ orderNumber: string; pairCount: number; totalAmount: number; jobNumbers: string[] }>('/api/optical/orders', {
        method: 'POST',
        body: {
          warehouseId: warehouseId || optWarehouses[0]?.id,
          customerId: customerId || customers[0]?.id,
          registerId: openReg?.id,
          priority,
          sendToWorkshop,
          additionalCharges: Number(additionalCharges),
          discountAmount: Number(orderDiscount),
          pairs: pairDrafts.map((pd) => ({
            prescriptionId: pd.prescriptionId || prescriptions[0]?.id || undefined,
            frameProductId: pd.frameProductId || frames[0]?.id,
            frameSerial: pd.frameSerial || undefined,
            rightLensProductId: pd.rightLensProductId || lenses[0]?.id,
            leftLensProductId: pd.leftLensProductId || lenses[0]?.id,
            coatingCharge: Number(pd.coatingCharge),
            workshopCharge: Number(pd.workshopCharge),
            pairDiscount: Number(pd.pairDiscount),
          })),
          payments: depositAmount > 0 ? [{ method: depositMethod, amount: Number(depositAmount) }] : [],
        },
      }),
    onSuccess: (res) => {
      setMsg(
        `Multi-pair order ${res.orderNumber} (${res.pairCount} pair${res.pairCount > 1 ? 's' : ''}, $${res.totalAmount.toFixed(2)}) created${
          res.jobNumbers.length > 0 ? ` → Workshop Jobs: ${res.jobNumbers.join(', ')}` : ''
        }.`,
      );
      void qc.invalidateQueries({ queryKey: ['optical-overview'] });
      void qc.invalidateQueries({ queryKey: ['optical-dashboard'] });
      void qc.invalidateQueries({ queryKey: ['workshop-jobs'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const settleMutation = useMutation({
    mutationFn: (ord: OpticalOrder) =>
      apiRequest(`/api/optical/orders/${ord.id}/payment`, {
        method: 'POST',
        body: { amount: Number(settleAmount), paymentMethod: settleMethod, registerId: openReg?.id },
      }),
    onSuccess: () => {
      setMsg('Order balance settled cleanly. Physical delivery status remains controlled in Workshop/Pickup.');
      setSettleOrder(null);
      void qc.invalidateQueries({ queryKey: ['optical-overview'] });
      void qc.invalidateQueries({ queryKey: ['optical-dashboard'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const submitClaim = useMutation({
    mutationFn: () =>
      apiRequest<{ claimNumber: string }>(`/api/optical/warranties/${claimWarrantyId || warranties.data?.warranties[0]?.id}/claims`, {
        method: 'POST',
        body: { claimReason, inspectionResult: 'Verified optical defect under coverage', decision: claimDecision },
      }),
    onSuccess: (res) => {
      setMsg(`Warranty claim ${res.claimNumber} recorded.`);
      setClaimReason('');
      void qc.invalidateQueries({ queryKey: ['optical-warranties'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const submitReturn = useMutation({
    mutationFn: () =>
      apiRequest<{ returnNumber: string; disposition: string }>('/api/optical/returns', {
        method: 'POST',
        body: {
          orderId: retOrderId || orders[0]?.id,
          productId: retProdId || undefined,
          qty: 1,
          reason: retReason,
          disposition: retDisp,
          refundAmount: Number(retRefund),
          refundMethod: retMethod,
          registerId: openReg?.id,
        },
      }),
    onSuccess: (res) => {
      setMsg(`Controlled return ${res.returnNumber} processed (${res.disposition}).`);
      setRetReason('');
      setRetRefund(0);
      void qc.invalidateQueries({ queryKey: ['optical-returns'] });
      void qc.invalidateQueries({ queryKey: ['optical-overview'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  return (
    <div className="space-y-4">
      <div className="inline-flex p-1 bg-slate-100 rounded-lg border border-slate-200 text-xs">
        {(
          [
            ['orders', `Custom Rx Orders & AR Balances (${orders.length})`],
            ['warranties', 'Warranties & Claims'],
            ['returns', 'Controlled Returns & Inspections'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setSubView(k)}
            className={`px-3 py-1.5 rounded-md font-medium ${subView === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {msg && <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-md text-xs text-blue-900">{msg}</div>}

      {subView === 'orders' && (
        <div className="space-y-5">
          {/* Multi-Pair Custom Order Builder */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMultiPair.mutate();
            }}
            className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Create Multi-Pair Custom Optical Order</h3>
              <button
                type="button"
                onClick={() =>
                  setPairDrafts((prev) => [
                    ...prev,
                    {
                      prescriptionId: prescriptions[0]?.id || '',
                      frameProductId: frames[0]?.id || '',
                      frameSerial: '',
                      rightLensProductId: lenses[0]?.id || '',
                      leftLensProductId: lenses[0]?.id || '',
                      coatingCharge: 0,
                      workshopCharge: 20,
                      pairDiscount: 0,
                    },
                  ])
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded font-medium hover:bg-slate-50"
              >
                <Plus className="w-3.5 h-3.5" /> Add Another Pair
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Optical Shop</label>
                <select value={warehouseId || optWarehouses[0]?.id || ''} onChange={(e) => setWarehouseId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                  {optWarehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.code} · {w.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Customer</label>
                <select value={customerId || customers[0]?.id || ''} onChange={(e) => setCustomerId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.full_name} {c.patient_mrn ? `(${c.patient_mrn})` : ''}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Priority & Lab Routing</label>
                <div className="flex gap-2 items-center">
                  <select value={priority} onChange={(e) => setPriority(e.target.value as 'NORMAL' | 'HIGH' | 'URGENT')} className="flex-1 px-2 py-1.5 border border-slate-300 rounded bg-white">
                    <option value="NORMAL">Normal</option>
                    <option value="HIGH">High</option>
                    <option value="URGENT">Urgent</option>
                  </select>
                  <label className="flex items-center gap-1 text-[11px]">
                    <input type="checkbox" checked={sendToWorkshop} onChange={(e) => setSendToWorkshop(e.target.checked)} />
                    Workshop
                  </label>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[11px] text-slate-600">
                  Deposit ($)
                  <input type="number" min={0} value={depositAmount} onChange={(e) => setDepositAmount(Number(e.target.value))} className="w-full mt-1 px-2 py-1.5 border border-slate-300 rounded font-mono" />
                </label>
                <label className="text-[11px] text-slate-600">
                  Method
                  <select value={depositMethod} onChange={(e) => setDepositMethod(e.target.value as 'CASH' | 'CARD' | 'TELEBIRR' | 'INSURANCE')} className="w-full mt-1 px-1.5 py-1.5 border border-slate-300 rounded bg-white">
                    <option value="CARD">Card</option>
                    <option value="CASH">Cash</option>
                    <option value="TELEBIRR">Telebirr</option>
                    <option value="INSURANCE">Insurance</option>
                  </select>
                </label>
              </div>
            </div>

            {/* Pair Lines */}
            <div className="space-y-2">
              {pairDrafts.map((pair, idx) => (
                <div key={idx} className="p-3 bg-slate-50 border border-slate-200 rounded-md grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2 items-end">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Pair #{idx + 1} · Rx</label>
                    <select
                      value={pair.prescriptionId || prescriptions[0]?.id || ''}
                      onChange={(e) => {
                        const copy = [...pairDrafts];
                        copy[idx] = { ...copy[idx], prescriptionId: e.target.value };
                        setPairDrafts(copy);
                      }}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      {prescriptions.map((rx) => (
                        <option key={rx.id} value={rx.id}>{rx.rx_number || rx.rx_date} · {rx.customer_name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Frame</label>
                    <select
                      value={pair.frameProductId || frames[0]?.id || ''}
                      onChange={(e) => {
                        const copy = [...pairDrafts];
                        copy[idx] = { ...copy[idx], frameProductId: e.target.value };
                        setPairDrafts(copy);
                      }}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      {frames.map((f) => (
                        <option key={f.id} value={f.id}>{f.name} (${f.active_price})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Right Lens (OD)</label>
                    <select
                      value={pair.rightLensProductId || lenses[0]?.id || ''}
                      onChange={(e) => {
                        const copy = [...pairDrafts];
                        copy[idx] = { ...copy[idx], rightLensProductId: e.target.value };
                        setPairDrafts(copy);
                      }}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      {lenses.map((l) => (
                        <option key={l.id} value={l.id}>{l.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Left Lens (OS)</label>
                    <select
                      value={pair.leftLensProductId || lenses[0]?.id || ''}
                      onChange={(e) => {
                        const copy = [...pairDrafts];
                        copy[idx] = { ...copy[idx], leftLensProductId: e.target.value };
                        setPairDrafts(copy);
                      }}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      {lenses.map((l) => (
                        <option key={l.id} value={l.id}>{l.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Coating $</label>
                    <input
                      type="number"
                      min={0}
                      value={pair.coatingCharge}
                      onChange={(e) => {
                        const copy = [...pairDrafts];
                        copy[idx] = { ...copy[idx], coatingCharge: Number(e.target.value) };
                        setPairDrafts(copy);
                      }}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Lab Fee $</label>
                    <input
                      type="number"
                      min={0}
                      value={pair.workshopCharge}
                      onChange={(e) => {
                        const copy = [...pairDrafts];
                        copy[idx] = { ...copy[idx], workshopCharge: Number(e.target.value) };
                        setPairDrafts(copy);
                      }}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white font-mono"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <input
                      value={pair.frameSerial}
                      onChange={(e) => {
                        const copy = [...pairDrafts];
                        copy[idx] = { ...copy[idx], frameSerial: e.target.value };
                        setPairDrafts(copy);
                      }}
                      placeholder="Frame Serial #"
                      className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white font-mono"
                    />
                    {pairDrafts.length > 1 && (
                      <button type="button" onClick={() => setPairDrafts((p) => p.filter((_, i) => i !== idx))} className="p-1.5 text-slate-500 hover:text-red-600">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                  Fitting/Extra $:
                  <input type="number" min={0} value={additionalCharges} onChange={(e) => setAdditionalCharges(Number(e.target.value))} className="w-20 px-2 py-1 border border-slate-300 rounded font-mono" />
                </label>
                <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                  Discount $:
                  <input type="number" min={0} value={orderDiscount} onChange={(e) => setOrderDiscount(Number(e.target.value))} className="w-20 px-2 py-1 border border-slate-300 rounded font-mono" />
                </label>
              </div>
              <button type="submit" disabled={createMultiPair.isPending} className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-md hover:bg-blue-800">
                Submit Order ({pairDrafts.length} Pair{pairDrafts.length > 1 ? 's' : ''})
              </button>
            </div>
          </form>

          {/* Orders & AR Balance Settlement Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="px-4 py-2.5">Order #</th>
                    <th className="px-4 py-2.5">Customer</th>
                    <th className="px-4 py-2.5">Eyewear Pairs</th>
                    <th className="px-4 py-2.5">Workshop / Fulfillment</th>
                    <th className="px-4 py-2.5 text-right">Total / Paid / Due</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {orders.map((o) => {
                    const orderPairs = pairs.filter((p) => p.order_id === o.id);
                    const due = Math.max(0, Number((o.total_amount - o.paid_amount).toFixed(2)));
                    return (
                      <tr key={o.id}>
                        <td className="px-4 py-2.5 font-mono font-semibold whitespace-nowrap">
                          <div>{o.order_number}</div>
                          <div className="text-[10px] text-slate-500">{o.order_type.replace(/_/g, ' ')}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-slate-900">{o.customer_name}</div>
                          <div className="text-[11px] font-mono text-slate-500">{o.customer_phone}</div>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">
                          <div>{o.pair_count || 1} pair(s) · {o.frame_name || 'Eyewear'} {o.lens_name ? `+ ${o.lens_name}` : ''}</div>
                          {orderPairs.length > 1 && (
                            <div className="text-[11px] text-slate-500">
                              {orderPairs.map((op) => `#${op.pair_index}: ${op.frame_name || 'Item'}`).join(' | ')}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <div className="font-mono text-slate-800">{o.job_number ? `${o.job_number} · ${o.workshop_stage?.replace(/_/g, ' ')}` : o.status}</div>
                          <div className="text-[11px] text-slate-500">Order Status: {o.status.replace(/_/g, ' ')}</div>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold">${o.total_amount.toFixed(2)}</div>
                          <div className="text-[11px]">
                            <span className="text-emerald-700">Paid ${o.paid_amount.toFixed(2)}</span>
                            {due > 0 && <span className="text-amber-700"> · Due ${due.toFixed(2)}</span>}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                          {due > 0.01 && o.status !== 'RETURNED' && (
                            <button
                              type="button"
                              onClick={() => {
                                setSettleOrder(o);
                                setSettleAmount(due);
                              }}
                              className="px-2.5 py-1 bg-emerald-700 text-white rounded hover:bg-emerald-800"
                            >
                              Collect Balance
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              onPrintDoc({
                                docType: 'OPTICAL SALES INVOICE',
                                docNumber: o.order_number,
                                date: o.created_at,
                                branchName: o.branch_name,
                                partyLabel: 'Customer',
                                partyValue: o.customer_name,
                                supportsThermal: true,
                                initialFormat: 'A4',
                                notes: o.job_number ? `Workshop Job: ${o.job_number} (${o.workshop_stage})` : 'Optical Retail Invoice',
                                columns: ['Pair / Item', 'Frame & Lenses', 'Payment Status', 'Amount'],
                                rows:
                                  orderPairs.length > 0
                                    ? orderPairs.map((op) => [
                                        `Pair #${op.pair_index}`,
                                        `${op.frame_name || 'Frame'} + ${op.right_lens_name || op.left_lens_name || 'Lens'}`,
                                        o.payment_status,
                                        `$${op.pair_total.toFixed(2)}`,
                                      ])
                                    : [[o.frame_name || 'Optical Item', o.lens_name || 'Retail', o.payment_status, `$${o.total_amount.toFixed(2)}`]],
                                totalLabel: `Paid $${o.paid_amount.toFixed(2)} · Balance Due`,
                                totalValue: `$${due.toFixed(2)}`,
                              })
                            }
                            className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50"
                          >
                            Invoice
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
      )}

      {subView === 'warranties' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitClaim.mutate();
            }}
            className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-xs"
          >
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              Log Warranty Claim
            </h3>
            <select value={claimWarrantyId || warranties.data?.warranties[0]?.id || ''} onChange={(e) => setClaimWarrantyId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
              {warranties.data?.warranties.map((w) => (
                <option key={w.id} value={w.id}>{w.order_number} · {w.customer_name}</option>
              ))}
            </select>
            <input required value={claimReason} onChange={(e) => setClaimReason(e.target.value)} placeholder="Defect / Claim Reason (e.g. hinge weld fracture)" className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
            <select value={claimDecision} onChange={(e) => setClaimDecision(e.target.value as 'APPROVED_REPAIR' | 'APPROVED_REPLACEMENT' | 'REJECTED')} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
              <option value="APPROVED_REPLACEMENT">Approved — Replacement</option>
              <option value="APPROVED_REPAIR">Approved — Workshop Repair</option>
              <option value="REJECTED">Rejected (Outside Terms)</option>
            </select>
            <button type="submit" disabled={submitClaim.isPending} className="w-full py-2 bg-blue-700 text-white font-semibold rounded-md">Record Warranty Claim</button>
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 text-xs font-semibold text-slate-900">Active Optical Warranties & Claim Decisions</div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="px-3 py-2">Order #</th>
                    <th className="px-3 py-2">Customer</th>
                    <th className="px-3 py-2">Covered Product</th>
                    <th className="px-3 py-2">Coverage Window</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {warranties.data?.warranties.map((w) => (
                    <tr key={w.id}>
                      <td className="px-3 py-2 font-mono font-semibold">{w.order_number}</td>
                      <td className="px-3 py-2">{w.customer_name}</td>
                      <td className="px-3 py-2 text-slate-700">{w.product_name || w.warranty_scope}</td>
                      <td className="px-3 py-2 font-mono text-[11px]">{w.start_date} → {w.end_date} ({w.status})</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subView === 'returns' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitReturn.mutate();
            }}
            className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-xs"
          >
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <RotateCcw className="w-4 h-4 text-amber-700" />
              Controlled Optical Return & Inspection
            </h3>
            <select value={retOrderId || orders[0]?.id || ''} onChange={(e) => setRetOrderId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
              {orders.map((o) => (
                <option key={o.id} value={o.id}>{o.order_number} · {o.customer_name} (${o.paid_amount.toFixed(2)})</option>
              ))}
            </select>
            <select value={retProdId} onChange={(e) => setRetProdId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
              <option value="">Optional: Select Product to Inspect/Restock</option>
              {catalog.data?.products.map((p) => (
                <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>
              ))}
            </select>
            <select value={retDisp} onChange={(e) => setRetDisp(e.target.value as 'RESTOCK' | 'QUARANTINE' | 'REPAIR' | 'WRITE_OFF')} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
              <option value="RESTOCK">Disposition: Restock to Dispensary</option>
              <option value="QUARANTINE">Disposition: Quarantine / Defective</option>
              <option value="REPAIR">Disposition: Send to Workshop Repair</option>
              <option value="WRITE_OFF">Disposition: Damaged Write-Off</option>
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input type="number" min={0} step="0.01" value={retRefund} onChange={(e) => setRetRefund(Number(e.target.value))} placeholder="Refund $" className="px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              <select value={retMethod} onChange={(e) => setRetMethod(e.target.value as 'CASH' | 'CARD' | 'TELEBIRR' | 'CREDIT_REVERSAL')} className="px-2 py-1.5 border border-slate-300 rounded bg-white">
                <option value="CASH">Cash Refund</option>
                <option value="CARD">Card Reversal</option>
                <option value="TELEBIRR">Telebirr Refund</option>
                <option value="CREDIT_REVERSAL">Credit Balance Reversal</option>
              </select>
            </div>
            <input required value={retReason} onChange={(e) => setRetReason(e.target.value)} placeholder="Return & QC Inspection Findings" className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
            <button type="submit" disabled={submitReturn.isPending} className="w-full py-2 bg-amber-700 text-white font-semibold rounded-md hover:bg-amber-800">
              Process Controlled Return
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 text-xs font-semibold text-slate-900">Processed Optical Returns & Dispositions</div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="px-3 py-2">Return #</th>
                    <th className="px-3 py-2">Order / Customer</th>
                    <th className="px-3 py-2">Disposition</th>
                    <th className="px-3 py-2 text-right">Refund</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {returns.data?.returns.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 font-mono font-semibold">{r.return_number}</td>
                      <td className="px-3 py-2">{r.order_number} · {r.customer_name}</td>
                      <td className="px-3 py-2 font-medium text-slate-800">{r.disposition}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">${r.refund_amount.toFixed(2)} ({r.refund_method})</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Collect Balance Modal */}
      {settleOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-sm w-full p-5 space-y-3 shadow-xl text-xs">
            <h3 className="text-sm font-bold text-slate-900">Settle Balance · {settleOrder.order_number}</h3>
            <div className="text-slate-600">Customer: <span className="font-semibold text-slate-900">{settleOrder.customer_name}</span></div>
            <div className="grid grid-cols-2 gap-2">
              <label>
                Amount ($)
                <input type="number" min={0.01} step="0.01" value={settleAmount} onChange={(e) => setSettleAmount(Number(e.target.value))} className="w-full mt-1 px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </label>
              <label>
                Tender Method
                <select value={settleMethod} onChange={(e) => setSettleMethod(e.target.value as 'CASH' | 'CARD' | 'TELEBIRR' | 'INSURANCE')} className="w-full mt-1 px-2 py-1.5 border border-slate-300 rounded bg-white">
                  <option value="TELEBIRR">Telebirr</option>
                  <option value="CASH">Cash</option>
                  <option value="CARD">Bank Card</option>
                  <option value="INSURANCE">Insurance</option>
                </select>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setSettleOrder(null)} className="px-3 py-1.5 border border-slate-300 rounded">Cancel</button>
              <button type="button" onClick={() => settleMutation.mutate(settleOrder)} className="px-3 py-1.5 bg-emerald-700 text-white font-semibold rounded">
                Record Payment
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
