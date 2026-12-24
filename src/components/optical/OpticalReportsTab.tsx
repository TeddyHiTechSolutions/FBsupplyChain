import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { apiRequest } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import {
  exportDailyReconciliationCsv,
  exportFinancialReconciliationPdf,
  exportShiftZReportPdf,
  exportSingleDayRowCsv,
  exportSingleShiftCsv,
} from '../../utils/opticalExport';
import type { PrintableDocumentData } from '../DocumentViewer';
import type {
  OpticalShiftReconciliationResponse,
  OpticalShiftSummaryRow,
} from './types';

interface OpticalReportsData {
  orders: Array<{
    order_number: string;
    order_type: string;
    customer_name: string;
    branch_name: string;
    total_amount: number;
    paid_amount: number;
    payment_status: string;
    status: string;
    created_at: string;
  }>;
  paymentMethodSummary: Array<{ payment_method: string; tx_count: number; total_amount: number }>;
  inventorySummary: Array<{
    sku: string;
    name: string;
    domain: string;
    branch_name: string;
    warehouse_name: string;
    qty_on_hand: number;
    qty_reserved: number;
    reorder_level: number;
    selling_price: number;
    retail_value: number;
    cost_value?: number;
  }>;
  workshopPerformance: Array<{
    technician_name: string;
    total_jobs: number;
    completed_jobs: number;
    total_reworks: number;
    total_scrap: number;
    total_material_cost: number;
  }>;
  canViewCosts: boolean;
}

const escapeCsv = (val: unknown): string => {
  const s = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

const fmtSigned = (v: number | null | undefined): string => {
  if (v === null || v === undefined) return '—';
  if (Math.abs(v) < 0.005) return '$0.00';
  return v > 0 ? `+$${v.toFixed(2)}` : `-$${Math.abs(v).toFixed(2)}`;
};

export function OpticalReportsTab({ onPrintDoc }: { onPrintDoc: (doc: PrintableDocumentData) => void }) {
  const { orgSummary, selectedBranchId, user } = useAuth();
  const [branchId, setBranchId] = useState(selectedBranchId || '');
  const [warehouseId, setWarehouseId] = useState('');
  const [shiftStatus, setShiftStatus] = useState<'ALL' | 'OPEN' | 'CLOSED'>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const opticalWarehouses = useMemo(() => {
    const all = (orgSummary?.warehouses || []).filter((w) => !branchId || w.branch_id === branchId);
    const shops = all.filter((w) => w.warehouse_type === 'OPTICAL_SHOP' || w.code === 'WE-PHM');
    return shops.length > 0 ? shops : all;
  }, [orgSummary, branchId]);

  const reportQs = new URLSearchParams();
  if (branchId) reportQs.set('branchId', branchId);
  if (dateFrom) reportQs.set('dateFrom', dateFrom);
  if (dateTo) reportQs.set('dateTo', dateTo);

  const shiftQs = new URLSearchParams();
  if (branchId) shiftQs.set('branchId', branchId);
  if (warehouseId) shiftQs.set('warehouseId', warehouseId);
  if (dateFrom) shiftQs.set('dateFrom', dateFrom);
  if (dateTo) shiftQs.set('dateTo', dateTo);
  if (shiftStatus !== 'ALL') shiftQs.set('status', shiftStatus);

  const reports = useQuery({
    queryKey: ['optical-reports', branchId, dateFrom, dateTo],
    queryFn: () => apiRequest<OpticalReportsData>(`/api/optical/reports?${reportQs.toString()}`),
  });

  const reconciliation = useQuery({
    queryKey: ['optical-shift-reconciliation', branchId, warehouseId, dateFrom, dateTo, shiftStatus],
    queryFn: () => apiRequest<OpticalShiftReconciliationResponse>(`/api/optical/shifts/reconciliation?${shiftQs.toString()}`),
  });

  const orgName = orgSummary?.organization.name || 'Eye Hospital Group';
  const branchLabel = branchId
    ? orgSummary?.branches.find((b) => b.id === branchId)?.name || 'Selected Branch'
    : 'All Hospital Branches';
  const preparedBy = user?.fullName || 'Optical Finance Supervisor';

  const applyQuickDate = (preset: 'TODAY' | 'LAST_7' | 'ALL') => {
    const today = new Date().toISOString().slice(0, 10);
    if (preset === 'TODAY') {
      setDateFrom(today);
      setDateTo(today);
    } else if (preset === 'LAST_7') {
      const start = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      setDateFrom(start);
      setDateTo(today);
    } else {
      setDateFrom('');
      setDateTo('');
    }
  };

  const exportOrdersCsv = () => {
    const rows = reports.data?.orders || [];
    const header = ['Order Number', 'Type', 'Customer', 'Branch', 'Total Amount', 'Paid Amount', 'Payment Status', 'Order Status', 'Date'];
    const csvLines = [
      header.map(escapeCsv).join(','),
      ...rows.map((r) =>
        [
          r.order_number,
          r.order_type,
          r.customer_name,
          r.branch_name,
          r.total_amount.toFixed(2),
          r.paid_amount.toFixed(2),
          r.payment_status,
          r.status,
          r.created_at.slice(0, 10),
        ]
          .map(escapeCsv)
          .join(','),
      ),
    ];
    const blob = new Blob([`\uFEFF${csvLines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `optical-sales-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const printShiftZReport = (shift: OpticalShiftSummaryRow) => {
    onPrintDoc({
      docType: 'OPTICAL POS SHIFT Z-REPORT & RECONCILIATION',
      docNumber: `${shift.register_code}-${shift.business_date}`,
      date: shift.closed_at || shift.opened_at,
      branchName: `${shift.branch_name} · ${shift.warehouse_name}`,
      partyLabel: 'Cashier / Register',
      partyValue: `${shift.register_name} (Opened by ${shift.opened_by_name})`,
      preparedBy: shift.opened_by_name,
      approvedBy: shift.closed_by || 'Pending Shift Close',
      metaLines: [
        { label: 'Shift Status', value: `${shift.status} (${shift.reconciliation_status})` },
        { label: 'Transactions', value: `${shift.tx_count} payments across ${shift.order_count} orders` },
        { label: 'Counted Cash', value: shift.counted_cash !== null ? `$${shift.counted_cash.toFixed(2)}` : 'Pending Close' },
        { label: 'Variance', value: fmtSigned(shift.variance_amount) },
      ],
      notes: `Expected Drawer Cash $${shift.expected_cash.toFixed(2)} = Float $${shift.opening_float.toFixed(2)} + Cash $${shift.cash_total.toFixed(2)} - Cash Refunds $${shift.refund_total.toFixed(2)}.`,
      columns: ['Tender / Drawer Line', 'Tx / Basis', 'Amount ($)'],
      rows: [
        ['Opening Cash Float', 'Drawer Start', `$${shift.opening_float.toFixed(2)}`],
        ['Cash Sales', 'Physical Drawer', `$${shift.cash_total.toFixed(2)}`],
        ['Cash Refunds Paid Out', 'Drawer Payout', `-$${shift.refund_total.toFixed(2)}`],
        ['Expected Physical Cash', 'Audit Target', `$${shift.expected_cash.toFixed(2)}`],
        ['Bank Card Collections', 'POS Terminal', `$${shift.card_total.toFixed(2)}`],
        ['Telebirr Collections', 'Digital Wallet', `$${shift.telebirr_total.toFixed(2)}`],
        ['Mobile Money', 'Digital', `$${shift.mobile_total.toFixed(2)}`],
        ['Insurance Billing', 'Claim / Direct', `$${shift.insurance_total.toFixed(2)}`],
        ['Customer Credit / AR', 'Account Receivable', `$${shift.credit_total.toFixed(2)}`],
      ],
      totalLabel: 'Net Shift Revenue',
      totalValue: `$${shift.net_shift_revenue.toFixed(2)}`,
    });
  };

  const printReconciliationSummary = () => {
    const rec = reconciliation.data;
    if (!rec) return;
    onPrintDoc({
      docType: 'DAILY OPTICAL POS SHIFT & FINANCIAL RECONCILIATION',
      docNumber: `REC-OPT-${dateFrom || new Date().toISOString().slice(0, 10)}`,
      date: new Date().toISOString(),
      branchName: branchLabel,
      partyLabel: 'Reconciliation Period',
      partyValue: `${dateFrom || 'Inception'} to ${dateTo || 'Today'}`,
      preparedBy,
      notes: `${rec.totals.shiftCount} shifts (${rec.totals.openShiftCount} Open, ${rec.totals.closedShiftCount} Closed) · Cash Variance ${fmtSigned(rec.totals.cashVariance)} · Credit Charged $${rec.totals.creditCharged.toFixed(2)}.`,
      columns: ['Date', 'Branch', 'Cash', 'Card', 'Telebirr', 'Credit', 'Refunds', 'Net Collected', 'Variance', 'Status'],
      rows: rec.dailyReconciliations.map((d) => [
        d.business_date,
        d.branch_code,
        `$${d.cash_collected.toFixed(2)}`,
        `$${d.card_collected.toFixed(2)}`,
        `$${d.telebirr_collected.toFixed(2)}`,
        `$${d.credit_charged.toFixed(2)}`,
        `-$${d.total_refunds.toFixed(2)}`,
        `$${d.net_collections_total.toFixed(2)}`,
        fmtSigned(d.cash_variance_total),
        d.reconciliation_status,
      ]),
      totalLabel: 'Total Net Collections',
      totalValue: `$${rec.totals.netCollections.toFixed(2)}`,
    });
  };

  const recData = reconciliation.data;

  return (
    <div className="space-y-5">
      {/* Unified Filter & Export Control Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-2.5 text-xs">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Facility Branch</label>
              {orgSummary?.branches && orgSummary.branches.length > 1 ? (
                <select
                  value={branchId}
                  onChange={(e) => {
                    setBranchId(e.target.value);
                    setWarehouseId('');
                  }}
                  className="px-2.5 py-1.5 border border-slate-300 rounded bg-white text-xs"
                >
                  <option value="">All Branches</option>
                  {orgSummary.branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.code} · {b.name}</option>
                  ))}
                </select>
              ) : (
                <div className="px-2.5 py-1.5 border border-slate-200 rounded bg-slate-50 text-slate-800 text-xs font-medium truncate">
                  {orgSummary?.branches[0]?.name || 'Mekelle Main Branch'}
                </div>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Optical Shop</label>
              <select
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              >
                <option value="">All Optical Shops</option>
                {opticalWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.code} · {w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Shift Status</label>
              <select
                value={shiftStatus}
                onChange={(e) => setShiftStatus(e.target.value as 'ALL' | 'OPEN' | 'CLOSED')}
                className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              >
                <option value="ALL">All Shifts</option>
                <option value="OPEN">Open Only</option>
                <option value="CLOSED">Closed Only</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">From</label>
              <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">To</label>
              <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
            </div>
            <div className="flex items-center gap-1 pb-0.5">
              <button type="button" onClick={() => applyQuickDate('TODAY')} className="px-2 py-1.5 border border-slate-300 rounded hover:bg-slate-50 font-medium text-slate-700 whitespace-nowrap">
                Today
              </button>
              <button type="button" onClick={() => applyQuickDate('LAST_7')} className="px-2 py-1.5 border border-slate-300 rounded hover:bg-slate-50 font-medium text-slate-700 whitespace-nowrap">
                7 Days
              </button>
              <button type="button" onClick={() => applyQuickDate('ALL')} className="px-2 py-1.5 border border-slate-300 rounded hover:bg-slate-50 font-medium text-slate-700 whitespace-nowrap">
                All Dates
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              disabled={!recData}
              onClick={() => recData && exportDailyReconciliationCsv(recData, orgName)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-emerald-300 bg-emerald-50 text-emerald-900 rounded-md font-semibold hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export Shift & Reconciliation CSV
            </button>
            <button
              type="button"
              disabled={!recData}
              onClick={() => recData && exportFinancialReconciliationPdf(recData, { orgName, preparedBy, branchLabel })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 text-white rounded-md font-semibold hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              Download Reconciliation PDF
            </button>
            <button
              type="button"
              disabled={!recData}
              onClick={printReconciliationSummary}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-700 text-white rounded-md font-semibold hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print A4 Preview
            </button>
            <button
              type="button"
              onClick={exportOrdersCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 rounded-md font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Orders CSV
            </button>
          </div>
        </div>
      </div>

      {/* Reconciliation KPI Strip */}
      {recData && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-white border border-slate-200 rounded-lg p-3">
            <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">Register Shifts</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">{recData.totals.shiftCount}</div>
            <div className="text-[11px] text-slate-600 font-mono tabular-nums">
              {recData.totals.openShiftCount} Open · {recData.totals.closedShiftCount} Closed
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-3">
            <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">Net Cash & Digital</div>
            <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-0.5">${recData.totals.netCollections.toFixed(2)}</div>
            <div className="text-[11px] text-slate-600 font-mono tabular-nums">
              Cash ${recData.totals.netCashCollected.toFixed(2)} · Digital ${recData.totals.netNonCashCollected.toFixed(2)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-3">
            <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">Expected Drawer Cash</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">${recData.totals.expectedCash.toFixed(2)}</div>
            <div className="text-[11px] text-slate-600 font-mono tabular-nums">
              Float ${recData.totals.openingFloat.toFixed(2)} · Counted ${recData.totals.countedCash.toFixed(2)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-3">
            <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">Cash Drawer Variance</div>
            <div
              className={`text-lg font-bold font-mono tabular-nums mt-0.5 ${
                Math.abs(recData.totals.cashVariance) < 0.01
                  ? 'text-emerald-700'
                  : recData.totals.cashVariance < 0
                    ? 'text-red-700'
                    : 'text-amber-700'
              }`}
            >
              {fmtSigned(recData.totals.cashVariance)}
            </div>
            <div className="text-[11px] text-slate-600">Closed-shift till reconciliation</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-3">
            <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">Credit AR & Refunds</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">${recData.totals.creditCharged.toFixed(2)}</div>
            <div className="text-[11px] text-red-700 font-mono tabular-nums">
              Refunds / Reversals: -${recData.totals.totalRefunds.toFixed(2)}
            </div>
          </div>
        </div>
      )}

      {/* Daily Financial Reconciliation Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
          <div className="text-xs font-semibold text-slate-900">Daily Optical Shop Financial Reconciliation (Tender Breakdown vs Till & GL)</div>
          <span className="text-[11px] text-slate-500 font-mono tabular-nums">
            {recData?.dailyReconciliations.length ?? 0} day-branch records
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-3 py-2 whitespace-nowrap">Date</th>
                <th className="px-3 py-2 whitespace-nowrap">Branch</th>
                <th className="px-3 py-2 text-center whitespace-nowrap">Shifts</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Cash</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Card</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Telebirr</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Mob/Ins</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Credit AR</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Refunds</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Net Collected</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Exp. Cash</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Variance</th>
                {recData?.canViewFinanceGl && <th className="px-3 py-2 text-right whitespace-nowrap">GL Net</th>}
                <th className="px-3 py-2 whitespace-nowrap">Status</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Export</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recData?.dailyReconciliations.map((d) => {
                const dayShifts = recData.shifts.filter((s) => s.business_date === d.business_date && s.branch_id === d.branch_id);
                const dayPayments = recData.paymentTransactions.filter(
                  (p) => p.paid_at.slice(0, 10) === d.business_date && p.branch_id === d.branch_id,
                );
                return (
                  <tr key={`${d.business_date}-${d.branch_id}`} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2 font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">{d.business_date}</td>
                    <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{d.branch_code} · {d.branch_name}</td>
                    <td className="px-3 py-2 text-center font-mono tabular-nums">{d.shift_count} ({d.open_shift_count}O/{d.closed_shift_count}C)</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">${d.cash_collected.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">${d.card_collected.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">${d.telebirr_collected.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">${(d.mobile_collected + d.insurance_collected).toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-800">${d.credit_charged.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-red-700">-${d.total_refunds.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-slate-900">${d.net_collections_total.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">${d.expected_cash_total.toFixed(2)}</td>
                    <td className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${Math.abs(d.cash_variance_total) < 0.01 ? 'text-emerald-700' : 'text-red-700'}`}>
                      {fmtSigned(d.cash_variance_total)}
                    </td>
                    {recData.canViewFinanceGl && (
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">${(d.gl_posted_total ?? 0).toFixed(2)}</td>
                    )}
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                          d.reconciliation_status === 'BALANCED'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : d.reconciliation_status === 'SHIFT_OPEN'
                              ? 'bg-blue-50 text-blue-800 border border-blue-200'
                              : 'bg-red-50 text-red-800 border border-red-200'
                        }`}
                      >
                        {d.reconciliation_status}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => exportSingleDayRowCsv(d, dayShifts, dayPayments, orgName)}
                        className="inline-flex items-center gap-1 px-2 py-1 border border-slate-300 rounded text-[11px] font-medium hover:bg-slate-100"
                      >
                        <Download className="w-3 h-3" /> CSV
                      </button>
                    </td>
                  </tr>
                );
              })}
              {(!recData || recData.dailyReconciliations.length === 0) && (
                <tr>
                  <td colSpan={recData?.canViewFinanceGl ? 15 : 14} className="px-4 py-6 text-center text-slate-500">
                    No optical POS financial activity matches the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Register Shift Z-Reports Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
          <div className="text-xs font-semibold text-slate-900">Cash Register Shift Z-Reports (Per-Till Drawer Reconciliation)</div>
          <span className="text-[11px] text-slate-500 font-mono tabular-nums">{recData?.shifts.length ?? 0} shifts</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-3 py-2 whitespace-nowrap">Date / Shift</th>
                <th className="px-3 py-2 whitespace-nowrap">Shop & Cashier</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Float</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Cash</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Card</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Telebirr</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Credit</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Refunds</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Exp. Cash</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Counted</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Variance</th>
                <th className="px-3 py-2 whitespace-nowrap">Status</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Shift Z-Report</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recData?.shifts.map((s) => {
                const shiftPayments = recData.paymentTransactions.filter((p) => p.register_id === s.id);
                return (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="font-mono font-semibold text-slate-900">{s.register_code}</div>
                      <div className="text-[11px] font-mono text-slate-500">{s.business_date}</div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-medium text-slate-800">{s.branch_code} · {s.warehouse_name}</div>
                      <div className="text-[11px] text-slate-500">Opened: {s.opened_by_name}{s.closed_by ? ` · Closed: ${s.closed_by}` : ''}</div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">${s.opening_float.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">${s.cash_total.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">${s.card_total.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">${s.telebirr_total.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-800">${s.credit_total.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-red-700">-${s.refund_total.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">${s.expected_cash.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {s.counted_cash !== null ? `$${s.counted_cash.toFixed(2)}` : '—'}
                    </td>
                    <td className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${s.variance_amount === null ? 'text-slate-400' : Math.abs(s.variance_amount) < 0.01 ? 'text-emerald-700' : 'text-red-700'}`}>
                      {fmtSigned(s.variance_amount)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                          s.status === 'OPEN'
                            ? 'bg-blue-50 text-blue-800 border border-blue-200'
                            : s.reconciliation_status === 'BALANCED'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-red-50 text-red-800 border border-red-200'
                        }`}
                      >
                        {s.status} · {s.reconciliation_status}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => exportSingleShiftCsv(s, shiftPayments, orgName)}
                          className="inline-flex items-center gap-1 px-2 py-1 border border-slate-300 rounded text-[11px] font-medium hover:bg-slate-100"
                          title="Export Shift CSV"
                        >
                          <FileSpreadsheet className="w-3 h-3" /> CSV
                        </button>
                        <button
                          type="button"
                          onClick={() => exportShiftZReportPdf(s, shiftPayments, { orgName, preparedBy })}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-slate-900 text-white rounded text-[11px] font-medium hover:bg-slate-800"
                          title="Download Shift Z-Report PDF"
                        >
                          <FileText className="w-3 h-3" /> PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => printShiftZReport(s)}
                          className="inline-flex items-center gap-1 px-2 py-1 border border-slate-300 rounded text-[11px] font-medium hover:bg-slate-100"
                          title="Print Z-Report Preview"
                        >
                          <Printer className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {(!recData || recData.shifts.length === 0) && (
                <tr>
                  <td colSpan={13} className="px-4 py-6 text-center text-slate-500">
                    No register shifts recorded for the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Existing Payment Tenders & Workshop Technician Productivity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 text-xs font-semibold text-slate-900">Collections by Payment Tender (incl. Telebirr & Credit)</div>
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-4 py-2">Payment Method</th>
                <th className="px-4 py-2 text-right">Transactions</th>
                <th className="px-4 py-2 text-right">Net Collected</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reports.data?.paymentMethodSummary.map((pm) => (
                <tr key={pm.payment_method}>
                  <td className="px-4 py-2 font-semibold text-slate-900">{pm.payment_method}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{pm.tx_count}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums font-bold">${pm.total_amount.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 text-xs font-semibold text-slate-900">Workshop Technician Productivity & Scrap/Rework</div>
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-4 py-2">Technician</th>
                <th className="px-4 py-2 text-right">Jobs</th>
                <th className="px-4 py-2 text-right">Completed</th>
                <th className="px-4 py-2 text-right">Reworks / Scrap</th>
                <th className="px-4 py-2 text-right">Mat Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reports.data?.workshopPerformance.map((wp) => (
                <tr key={wp.technician_name}>
                  <td className="px-4 py-2 font-medium text-slate-900">{wp.technician_name}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{wp.total_jobs}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums text-emerald-700">{wp.completed_jobs}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums text-amber-700">{wp.total_reworks} / {wp.total_scrap}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">${wp.total_material_cost.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Optical Inventory Stock & Valuation Summary */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 text-xs font-semibold text-slate-900">Optical Inventory Stock & Valuation Summary</div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-4 py-2">SKU · Product</th>
                <th className="px-4 py-2">Branch / Warehouse</th>
                <th className="px-4 py-2 text-right">On Hand</th>
                <th className="px-4 py-2 text-right">Reserved</th>
                <th className="px-4 py-2 text-right">Retail Value</th>
                {reports.data?.canViewCosts && <th className="px-4 py-2 text-right">Cost Value</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reports.data?.inventorySummary.map((row, idx) => (
                <tr key={`${row.sku}-${idx}`}>
                  <td className="px-4 py-2"><span className="font-mono text-slate-500 mr-1.5">{row.sku}</span>{row.name}</td>
                  <td className="px-4 py-2 text-slate-600">{row.branch_name} · {row.warehouse_name}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{row.qty_on_hand}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums text-amber-700">{row.qty_reserved}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold">${row.retail_value.toFixed(2)}</td>
                  {reports.data?.canViewCosts && <td className="px-4 py-2 text-right font-mono tabular-nums">${(row.cost_value ?? 0).toFixed(2)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
