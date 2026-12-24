import React, { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Edit3,
  FileSpreadsheet,
  FileText,
  PackageCheck,
  Printer,
  Send,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  DISTRIBUTION_COPIES,
  exportStockRequestExcel,
  exportStockRequestPdf,
  formatMoney,
  formatQty,
  type StockItemRequestRecord,
} from '../../utils/stockRequestExport';

interface StockItemRequestPrintViewProps {
  request: StockItemRequestRecord;
  onBack: () => void;
  onEdit?: () => void;
  onSubmit?: () => void;
  onApprove?: () => void;
  onReject?: (reason: string) => void;
  onIssue?: () => void;
  busy?: boolean;
}

const STATUS_STYLES: Record<StockItemRequestRecord['status'], string> = {
  DRAFT: 'text-slate-700',
  SUBMITTED: 'text-amber-700',
  APPROVED: 'text-emerald-700',
  ISSUED: 'text-blue-700',
  REJECTED: 'text-red-700',
};

export function StockItemRequestPrintView({
  request,
  onBack,
  onEdit,
  onSubmit,
  onApprove,
  onReject,
  onIssue,
  busy = false,
}: StockItemRequestPrintViewProps) {
  const { user, orgSummary, can } = useAuth();
  const org = orgSummary?.organization;
  const currency = request.currency || org?.currency || 'USD';
  const items = request.items || [];
  const grandTotal =
    items.length > 0
      ? items.reduce((sum, item) => sum + Number(item.qty) * Number(item.unit_price), 0)
      : Number(request.grand_total || 0);

  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [issueOpen, setIssueOpen] = useState(false);
  const [exportError, setExportError] = useState('');

  const hasCentralOversight = Boolean(user?.isSuperAdmin || user?.hasOrgWideDepartmentAccess !== false);

  const canEdit =
    (request.status === 'DRAFT' || request.status === 'REJECTED' || request.status === 'SUBMITTED') &&
    can('stock_requests:update', 'stock_requests:create', 'departments:write', 'inventory:write', 'warehouses:write');
  const canSubmit =
    (request.status === 'DRAFT' || request.status === 'REJECTED') &&
    can('stock_requests:update', 'stock_requests:create', 'departments:write', 'inventory:write', 'warehouses:write');
  const canApprove =
    hasCentralOversight &&
    (request.status === 'SUBMITTED' || request.status === 'DRAFT') &&
    can('stock_requests:approve', 'departments:approve', 'inventory:approve', 'approvals:approve', 'approvals:act', 'transfers:approve');
  const canReject =
    hasCentralOversight &&
    request.status === 'SUBMITTED' &&
    can('stock_requests:reject', 'stock_requests:approve', 'departments:reject', 'departments:approve', 'inventory:approve', 'approvals:reject', 'approvals:act', 'transfers:approve');
  const canIssue =
    hasCentralOversight &&
    request.status === 'APPROVED' &&
    can('stock_requests:issue', 'departments:issue', 'inventory:issue', 'inventory:write', 'warehouses:write');

  const handleExportPdf = () => {
    setExportError('');
    try {
      exportStockRequestPdf(request, org);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'PDF export failed');
    }
  };

  const handleExportExcel = async () => {
    setExportError('');
    setExportingXlsx(true);
    try {
      await exportStockRequestExcel(request, org);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Excel export failed');
    } finally {
      setExportingXlsx(false);
    }
  };

  const handleConfirmReject = () => {
    if (!rejectReason.trim() || !onReject) return;
    onReject(rejectReason.trim());
    setRejectOpen(false);
    setRejectReason('');
  };

  return (
    <div className="space-y-4">
      {/* Action Toolbar (Hidden when printing) */}
      <div className="print:hidden bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Requests
          </button>
          <span className="text-xs text-slate-500 font-mono">{request.request_number}</span>
          <span className={`text-xs font-semibold ${STATUS_STYLES[request.status]}`}>
            {request.status}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canEdit && onEdit && (
            <button
              type="button"
              disabled={busy}
              onClick={onEdit}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Edit
            </button>
          )}
          {canSubmit && onSubmit && (
            <button
              type="button"
              disabled={busy}
              onClick={onSubmit}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-300 rounded-md hover:bg-amber-100 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              Submit for Approval
            </button>
          )}
          {canApprove && onApprove && (
            <button
              type="button"
              disabled={busy}
              onClick={onApprove}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-md hover:bg-emerald-100 disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Approve
            </button>
          )}
          {canReject && onReject && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setRejectOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-300 rounded-md hover:bg-red-100 disabled:opacity-50"
            >
              <XCircle className="w-3.5 h-3.5" />
              Reject
            </button>
          )}
          {canIssue && onIssue && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setIssueOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-300 rounded-md hover:bg-blue-100 disabled:opacity-50"
            >
              <PackageCheck className="w-3.5 h-3.5" />
              Issue &amp; Deduct Stock
            </button>
          )}

          <div className="h-5 w-px bg-slate-200 hidden sm:block" />

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exportingXlsx}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            {exportingXlsx ? 'Exporting...' : 'Excel (.xlsx)'}
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
          >
            <FileText className="w-3.5 h-3.5 text-red-600" />
            PDF
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
          >
            <Printer className="w-3.5 h-3.5" />
            Print A4
          </button>
        </div>
      </div>

      {exportError && (
        <div className="print:hidden p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
          {exportError}
        </div>
      )}

      {request.status === 'REJECTED' && request.rejection_reason && (
        <div className="print:hidden p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
          <span className="font-semibold">Rejection Reason:</span> {request.rejection_reason}
        </div>
      )}

      {/* Printable A4 Sheet */}
      <div className="bg-slate-100 print:bg-white p-3 sm:p-6 print:p-0 rounded-lg overflow-x-auto print:overflow-visible">
        <article
          id="printable-a4-sheet"
          className="bg-white mx-auto w-full max-w-[210mm] min-h-[260mm] print:min-h-0 border border-slate-300 print:border-none p-6 sm:p-10 print:p-0 text-slate-900 flex flex-col"
        >
          {/* Letterhead & Form Title */}
          <header className="border-b-2 border-slate-900 pb-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div className="flex items-start gap-3">
              {org?.logo_data_url && (
                <img
                  src={org.logo_data_url}
                  alt={org.name}
                  className="h-14 max-w-[110px] object-contain shrink-0"
                />
              )}
              <div className="space-y-0.5">
                <h2 className="text-lg font-bold tracking-tight text-slate-900 leading-tight">
                  {org?.name || 'OptiCare Eye Hospital Group'}
                </h2>
                {(org?.address || org?.phone || org?.email) && (
                  <p className="text-[11px] text-slate-600 leading-snug">
                    {[org?.address, org?.phone ? `Tel: ${org.phone}` : null, org?.email]
                      .filter(Boolean)
                      .join('  ·  ')}
                  </p>
                )}
                <p className="text-[11px] text-slate-600 leading-snug">
                  {[
                    org?.tin || org?.tax_id ? `TIN: ${org.tin || org.tax_id}` : null,
                    org?.vat_number ? `VAT: ${org.vat_number}` : null,
                    request.branch_name,
                  ]
                    .filter(Boolean)
                    .join('  ·  ')}
                </p>
              </div>
            </div>

            <div className="sm:text-right shrink-0">
              <div className="text-sm font-bold tracking-wide uppercase text-slate-900 leading-tight">
                Store Stock Item
                <br />
                Request Form
              </div>
              <div className="mt-1 text-[11px] text-slate-600">
                Status:{' '}
                <span className={`font-semibold ${STATUS_STYLES[request.status]}`}>
                  {request.status}
                </span>
              </div>
            </div>
          </header>

          {/* Request Information Block */}
          <section className="mt-4 grid grid-cols-1 sm:grid-cols-3 border border-slate-300 bg-slate-50/70 divide-y sm:divide-y-0 sm:divide-x divide-slate-300">
            <div className="px-3.5 py-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Requesting Department Name
              </div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900">
                {request.department_name}
              </div>
              {request.warehouse_name && (
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Issuing Store: {request.warehouse_name}
                </div>
              )}
            </div>
            <div className="px-3.5 py-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Date
              </div>
              <div className="mt-0.5 text-sm font-medium text-slate-900 tabular-nums">
                {request.request_date}
              </div>
            </div>
            <div className="px-3.5 py-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Request No.
              </div>
              <div className="mt-0.5 text-sm font-bold font-mono text-slate-900 tabular-nums">
                {request.request_number}
              </div>
            </div>
          </section>

          {/* Item List Table */}
          <section className="mt-5">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-white">
                  <th className="border border-slate-900 px-2 py-2.5 text-center font-semibold w-11">
                    No.
                  </th>
                  <th className="border border-slate-900 px-2.5 py-2.5 text-left font-semibold w-28">
                    Item Code
                  </th>
                  <th className="border border-slate-900 px-2.5 py-2.5 text-left font-semibold">
                    Item Description
                  </th>
                  <th className="border border-slate-900 px-2 py-2.5 text-center font-semibold w-20">
                    UOM
                  </th>
                  <th className="border border-slate-900 px-2.5 py-2.5 text-right font-semibold w-20">
                    Qty
                  </th>
                  <th className="border border-slate-900 px-2.5 py-2.5 text-right font-semibold w-28">
                    Unit Price
                  </th>
                  <th className="border border-slate-900 px-2.5 py-2.5 text-right font-semibold w-32">
                    Total Price
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => {
                  const rowTotal = Number(item.qty) * Number(item.unit_price);
                  return (
                    <tr key={item.id || `${item.item_code}-${idx}`} className="even:bg-slate-50/40">
                      <td className="border border-slate-300 px-2 py-2 text-center text-slate-600 tabular-nums">
                        {item.line_no || idx + 1}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 font-mono text-[11px] text-slate-800">
                        {item.item_code}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-slate-900">
                        <div>{item.item_description}</div>
                        {item.notes && (
                          <div className="text-[10px] text-slate-500 mt-0.5">{item.notes}</div>
                        )}
                      </td>
                      <td className="border border-slate-300 px-2 py-2 text-center text-slate-700">
                        {item.uom}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono tabular-nums text-slate-900">
                        {formatQty(Number(item.qty))}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono tabular-nums text-slate-800">
                        {formatMoney(Number(item.unit_price), currency)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatMoney(rowTotal, currency)}
                      </td>
                    </tr>
                  );
                })}
                {/* Grand Total kept as final row so it does not duplicate across printed pages */}
                <tr className="bg-slate-100 font-bold">
                  <td
                    colSpan={6}
                    className="border border-slate-400 px-3 py-2.5 text-right text-xs uppercase tracking-wide text-slate-900"
                  >
                    Grand Total
                  </td>
                  <td className="border border-slate-400 px-2.5 py-2.5 text-right font-mono tabular-nums text-sm text-slate-900">
                    {formatMoney(grandTotal, currency)}
                  </td>
                </tr>
              </tbody>
            </table>
          </section>

          {/* Optional Remarks */}
          {request.notes && (
            <section className="mt-4 print-keep-together">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Remarks / Purpose
              </div>
              <p className="mt-1 text-xs text-slate-800 whitespace-pre-wrap border border-slate-200 bg-slate-50/50 px-3 py-2">
                {request.notes}
              </p>
            </section>
          )}

          {/* Authorization & Signatures + Distribution Footer */}
          <div className="mt-auto pt-8 print-keep-together space-y-6">
            <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {[
                {
                  title: 'Requested By',
                  name: request.requested_by_name,
                  date: request.requested_at?.slice(0, 10) || request.request_date,
                },
                {
                  title: 'Issued By',
                  name: request.issued_by_name || '',
                  date: request.issued_at?.slice(0, 10) || '',
                },
                {
                  title: 'Approved By',
                  name: request.approved_by_name || '',
                  date: request.approved_at?.slice(0, 10) || '',
                },
              ].map((sig) => (
                <div key={sig.title} className="border border-slate-400 flex flex-col">
                  <div className="bg-slate-50 border-b border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-900">
                    {sig.title}
                  </div>
                  <div className="px-3 pt-2.5 pb-2 space-y-1">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">Name</div>
                    <div className="text-xs font-medium text-slate-900 min-h-[18px] border-b border-slate-300 pb-0.5">
                      {sig.name || '\u00A0'}
                    </div>
                  </div>
                  {/* Generous blank space for handwritten signature */}
                  <div className="px-3 pt-1 pb-2 flex flex-col justify-end h-20">
                    <div className="border-t border-slate-400 pt-1 flex items-center justify-between text-[10px] text-slate-600">
                      <span>Signature</span>
                      <span className="tabular-nums">Date: {sig.date || '___________'}</span>
                    </div>
                  </div>
                </div>
              ))}
            </section>

            {/* Distribution Footer */}
            <footer className="border-t border-slate-300 pt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="font-bold text-slate-900">Distribution:</span>
                {DISTRIBUTION_COPIES.map((copy) => (
                  <span key={copy}>{copy}</span>
                ))}
              </div>
              <div className="hidden sm:block text-[10px] text-slate-400 font-mono">
                Ref: {request.request_number}
              </div>
            </footer>
          </div>
        </article>
      </div>

      {/* Stock Issue Transactions (Hidden when printing) */}
      {request.stockTransactions && request.stockTransactions.length > 0 && (
        <section className="print:hidden bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 bg-blue-50/70 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-blue-950">Central Main Store Stock Issue Transactions</h3>
            <span className="text-[11px] text-blue-800 tabular-nums">{request.stockTransactions.length} posted</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50/50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Stock Tx #</th>
                  <th className="px-4 py-2 text-left font-medium">Issuing Store</th>
                  <th className="px-4 py-2 text-right font-medium">Lines</th>
                  <th className="px-4 py-2 text-right font-medium">Units Deducted</th>
                  <th className="px-4 py-2 text-right font-medium">Total Cost</th>
                  <th className="px-4 py-2 text-left font-medium">Issued By</th>
                  <th className="px-4 py-2 text-left font-medium">Posted At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {request.stockTransactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-2 font-mono text-[11px] font-semibold text-blue-700 whitespace-nowrap">{tx.tx_number}</td>
                    <td className="px-4 py-2 text-slate-700">{tx.warehouse_name || 'Central Main Store'}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{tx.line_count}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{formatQty(Number(tx.total_units || 0))}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatMoney(Number(tx.total_cost || 0), currency)}
                    </td>
                    <td className="px-4 py-2 text-slate-700 whitespace-nowrap">{tx.posted_by_name || 'Store Staff'}</td>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap tabular-nums">
                      {tx.posted_at.slice(0, 19).replace('T', ' ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Approval Records (Hidden when printing) */}
      {request.approvalActions && request.approvalActions.length > 0 && (
        <section className="print:hidden bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 bg-emerald-50/60 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-emerald-950">Approval Records</h3>
            <span className="text-[11px] text-emerald-800 tabular-nums">{request.approvalActions.length} actions</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50/50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Timestamp</th>
                  <th className="px-4 py-2 text-left font-medium">Decision</th>
                  <th className="px-4 py-2 text-left font-medium">Approver</th>
                  <th className="px-4 py-2 text-left font-medium">Comments</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {request.approvalActions.map((act) => (
                  <tr key={act.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap tabular-nums">
                      {act.acted_at.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="px-4 py-2 font-mono text-[11px] font-semibold text-slate-800">{act.action}</td>
                    <td className="px-4 py-2 text-slate-700 whitespace-nowrap">{act.user_name || 'Approver'}</td>
                    <td className="px-4 py-2 text-slate-600">{act.comments || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Audit History (Hidden when printing) */}
      {request.auditLogs && request.auditLogs.length > 0 && (
        <section className="print:hidden bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900">Request Status History &amp; Audit Trail</h3>
            <span className="text-[11px] text-slate-500 tabular-nums">{request.auditLogs.length} events</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50/50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Timestamp</th>
                  <th className="px-4 py-2 text-left font-medium">Action</th>
                  <th className="px-4 py-2 text-left font-medium">Actor</th>
                  <th className="px-4 py-2 text-left font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {request.auditLogs.map((log) => {
                  let summary = '';
                  if (log.details_json) {
                    try {
                      const d = JSON.parse(log.details_json) as Record<string, unknown>;
                      summary = Object.entries(d)
                        .filter(([, v]) => v !== null && v !== undefined && v !== '')
                        .map(([k, v]) => `${k}: ${String(v)}`)
                        .join(' · ');
                    } catch {
                      summary = log.details_json;
                    }
                  }
                  return (
                    <tr key={log.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap tabular-nums">
                        {log.created_at.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="px-4 py-2 font-mono text-[11px] font-semibold text-slate-800 whitespace-nowrap">
                        {log.action.replace('STOCK_ITEM_REQUEST_', '')}
                      </td>
                      <td className="px-4 py-2 text-slate-700 whitespace-nowrap">
                        {log.actor_name || 'System'}
                      </td>
                      <td className="px-4 py-2 text-slate-600 truncate max-w-[360px]" title={summary}>
                        {summary || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Reject Reason Modal (avoids window.prompt) */}
      {rejectOpen && (
        <div className="print:hidden fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Reject Stock Item Request</h3>
            <p className="text-xs text-slate-600">
              Provide a clear reason for rejecting <span className="font-mono font-semibold">{request.request_number}</span>.
            </p>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              rows={3}
              placeholder="e.g., Quantity exceeds monthly departmental allocation..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRejectOpen(false);
                  setRejectReason('');
                }}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rejectReason.trim().length < 2 || busy}
                onClick={handleConfirmReject}
                className="px-3 py-1.5 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700 disabled:opacity-50"
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Issue Stock Confirmation Modal */}
      {issueOpen && onIssue && (
        <div className="print:hidden fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Issue Items from Central Main Store?</h3>
            <p className="text-xs text-slate-600">
              Confirming issue for <span className="font-mono font-semibold">{request.request_number}</span> ({items.length}{' '}
              line{items.length === 1 ? '' : 's'}) will automatically deduct catalog-linked items from{' '}
              <span className="font-semibold text-slate-900">{request.warehouse_name || 'Central Main Store'}</span> using FEFO
              and record the issue against <span className="font-semibold text-slate-900">{request.department_name}</span>.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIssueOpen(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setIssueOpen(false);
                  onIssue();
                }}
                className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
              >
                Confirm Issue &amp; Update Stock
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
