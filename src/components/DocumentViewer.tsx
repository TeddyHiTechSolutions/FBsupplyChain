import React, { useEffect, useState } from 'react';
import { Printer, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export interface PrintableDocumentData {
  docType: string;
  docNumber: string;
  date: string;
  branchName: string;
  partyLabel: string;
  partyValue: string;
  notes?: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  totalLabel?: string;
  totalValue?: string;
  preparedBy?: string;
  approvedBy?: string;
  supportsThermal?: boolean;
  initialFormat?: 'A4' | 'THERMAL';
  metaLines?: Array<{ label: string; value: string }>;
}

export function DocumentViewer({
  doc,
  onClose,
}: {
  doc: PrintableDocumentData | null;
  onClose: () => void;
}) {
  const { orgSummary } = useAuth();
  const [format, setFormat] = useState<'A4' | 'THERMAL'>(doc?.initialFormat || 'A4');

  useEffect(() => {
    if (doc) {
      setFormat(doc.initialFormat || 'A4');
    }
  }, [doc]);

  if (!doc) return null;

  const isThermal = doc.supportsThermal && format === 'THERMAL';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-lg border border-slate-200 max-w-4xl w-full shadow-xl overflow-hidden my-auto max-h-[95vh] flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-5 py-3 border-b border-slate-200 bg-slate-50 shrink-0">
          <div className="text-xs sm:text-sm font-semibold text-slate-900 min-w-0 truncate">
            {isThermal ? 'Thermal 80mm Preview' : 'A4 Print Preview'} · {doc.docType} · <span className="font-mono">{doc.docNumber}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {doc.supportsThermal && (
              <div className="inline-flex rounded-md border border-slate-300 bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setFormat('A4')}
                  className={`px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    format === 'A4' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  A4 Receipt
                </button>
                <button
                  type="button"
                  onClick={() => setFormat('THERMAL')}
                  className={`px-2.5 py-1.5 text-xs font-medium transition-colors border-l border-slate-300 ${
                    format === 'THERMAL' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Thermal 80mm
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 sm:p-1.5 text-slate-500 hover:text-slate-800 rounded-md hover:bg-slate-200/60"
              aria-label="Close document preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {isThermal ? (
          <div className="p-4 sm:p-6 bg-slate-100 overflow-y-auto flex justify-center">
            <div
              id="printable-thermal-sheet"
              className="w-full max-w-[320px] bg-white border border-slate-300 p-4 font-mono text-[11px] text-slate-900 space-y-2.5 shadow-sm"
            >
              <div className="text-center border-b border-dashed border-slate-400 pb-2 space-y-0.5">
                {orgSummary?.organization.logo_data_url && (
                  <img
                    src={orgSummary.organization.logo_data_url}
                    alt={orgSummary.organization.name}
                    className="h-9 max-w-[140px] object-contain mx-auto mb-1"
                  />
                )}
                <div className="font-bold text-xs uppercase">{orgSummary?.organization.name || 'Eye Hospital Group'}</div>
                {orgSummary?.organization.address && (
                  <div className="text-[10px] text-slate-600">{orgSummary.organization.address}</div>
                )}
                {(orgSummary?.organization.tin || orgSummary?.organization.tax_id) && (
                  <div className="text-[10px] text-slate-600">TIN: {orgSummary.organization.tin || orgSummary.organization.tax_id}</div>
                )}
                {orgSummary?.organization.vat_number && (
                  <div className="text-[10px] text-slate-600">VAT: {orgSummary.organization.vat_number}</div>
                )}
                {orgSummary?.organization.phone && (
                  <div className="text-[10px] text-slate-600">Tel: {orgSummary.organization.phone}</div>
                )}
                <div className="text-[10px] text-slate-600">{doc.branchName}</div>
                <div className="text-[10px] font-semibold mt-1">{doc.docType}</div>
              </div>

              <div className="space-y-0.5 text-[10px] border-b border-dashed border-slate-400 pb-2">
                <div className="flex justify-between">
                  <span>Receipt:</span>
                  <span className="font-bold">{doc.docNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span>Date:</span>
                  <span>{doc.date.slice(0, 19).replace('T', ' ')}</span>
                </div>
                <div>
                  <span className="text-slate-500">{doc.partyLabel}:</span> {doc.partyValue}
                </div>
                {doc.metaLines?.map((m) => (
                  <div key={m.label} className="flex justify-between gap-2">
                    <span className="text-slate-500 shrink-0">{m.label}:</span>
                    <span className="text-right truncate">{m.value}</span>
                  </div>
                ))}
              </div>

              <div className="border-b border-dashed border-slate-400 pb-2 space-y-2">
                {doc.rows.map((r, idx) => (
                  <div key={idx} className="space-y-0.5">
                    <div className="font-semibold text-[11px]">{r[0]}</div>
                    <div className="flex justify-between text-[10px] text-slate-600">
                      <span>{r.slice(1, -1).join(' · ')}</span>
                      <span className="font-bold text-slate-900 tabular-nums">{r[r.length - 1]}</span>
                    </div>
                  </div>
                ))}
              </div>

              {doc.totalValue && (
                <div className="flex justify-between items-center text-xs font-bold border-b border-dashed border-slate-400 pb-2">
                  <span>{doc.totalLabel || 'TOTAL'}</span>
                  <span className="tabular-nums">{doc.totalValue}</span>
                </div>
              )}

              {doc.notes && (
                <div className="text-[10px] text-slate-600 border-b border-dashed border-slate-400 pb-2">
                  Notes: {doc.notes}
                </div>
              )}

              <div className="text-center text-[10px] text-slate-500 pt-1">
                <div>Dispensed by: {doc.preparedBy || 'Pharmacist'}</div>
                <div className="mt-1 tracking-widest">*{doc.docNumber}*</div>
                <div className="mt-0.5">Follow ophthalmic drop instructions strictly.</div>
              </div>
            </div>
          </div>
        ) : (
          <div id="printable-a4-sheet" className="p-4 sm:p-8 bg-white text-slate-900 space-y-5 sm:space-y-6 overflow-y-auto">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
              <div className="flex items-start gap-3">
                {orgSummary?.organization.logo_data_url ? (
                  <img
                    src={orgSummary.organization.logo_data_url}
                    alt={orgSummary.organization.name}
                    className="h-12 max-w-[110px] object-contain rounded border border-slate-200 bg-white p-1 shrink-0"
                  />
                ) : (
                  <svg viewBox="0 0 36 36" className="w-10 h-10 text-blue-800 shrink-0" fill="none">
                    <rect width="36" height="36" rx="6" fill="#0F1E36" />
                    <path d="M6 18C9.5 12 13.5 9.5 18 9.5C22.5 9.5 26.5 12 30 18C26.5 24 22.5 26.5 18 26.5C13.5 26.5 9.5 24 6 18Z" stroke="#60A5FA" strokeWidth="2" />
                    <circle cx="18" cy="18" r="4" fill="#FFFFFF" />
                  </svg>
                )}
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900">{orgSummary?.organization.name || 'Eye Hospital Group'}</h2>
                  <p className="text-xs text-slate-600">Branch: {doc.branchName} · Currency: {orgSummary?.organization.currency || 'USD'}</p>
                  {orgSummary?.organization.address && (
                    <p className="text-[11px] text-slate-600 mt-0.5">{orgSummary.organization.address}</p>
                  )}
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-600 mt-0.5">
                    {(orgSummary?.organization.tin || orgSummary?.organization.tax_id) && (
                      <span>TIN: <span className="font-mono font-medium text-slate-800">{orgSummary.organization.tin || orgSummary.organization.tax_id}</span></span>
                    )}
                    {orgSummary?.organization.vat_number && (
                      <span>VAT: <span className="font-mono font-medium text-slate-800">{orgSummary.organization.vat_number}</span></span>
                    )}
                    {orgSummary?.organization.phone && <span>Tel: {orgSummary.organization.phone}</span>}
                    {orgSummary?.organization.email && <span>{orgSummary.organization.email}</span>}
                    {orgSummary?.organization.website && <span>{orgSummary.organization.website}</span>}
                  </div>
                </div>
              </div>
              <div className="sm:text-right">
                <div className="text-sm sm:text-base font-bold text-blue-900">{doc.docType}</div>
                <div className="text-xs font-mono text-slate-700 mt-0.5">{doc.docNumber}</div>
                <div className="text-xs text-slate-500 mt-0.5 tabular-nums">Date: {doc.date.slice(0, 10)}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6 text-xs">
              <div className="border border-slate-200 rounded p-3 space-y-1">
                <div className="text-slate-500 font-medium">{doc.partyLabel}</div>
                <div className="text-sm font-semibold text-slate-900">{doc.partyValue}</div>
                {doc.metaLines && doc.metaLines.length > 0 && (
                  <div className="pt-1 border-t border-slate-100 space-y-0.5 text-[11px] text-slate-700">
                    {doc.metaLines.map((m) => (
                      <div key={m.label}>
                        <span className="text-slate-500">{m.label}:</span> <span className="font-medium">{m.value}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="border border-slate-200 rounded p-3">
                <div className="text-slate-500 font-medium">Reference & Counseling Notes</div>
                <div className="text-xs text-slate-800 mt-1">{doc.notes || 'Standard hospital operating authorization'}</div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border border-slate-300 border-collapse">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-300">
                    {doc.columns.map((c) => (
                      <th key={c} className="px-3 py-2 text-left font-semibold text-slate-800 border-r border-slate-200 last:border-r-0 whitespace-nowrap">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {doc.rows.map((r, idx) => (
                    <tr key={idx} className="border-b border-slate-200">
                      {r.map((cell, ci) => (
                        <td key={ci} className="px-3 py-2 text-slate-800 border-r border-slate-200 last:border-r-0 tabular-nums">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {doc.totalValue && (
              <div className="flex justify-end">
                <div className="border border-slate-300 rounded px-5 py-2.5 bg-slate-50 text-right">
                  <div className="text-xs text-slate-500">{doc.totalLabel || 'Document Total'}</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900">{doc.totalValue}</div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 sm:gap-8 pt-6 sm:pt-10 text-xs text-slate-600">
              <div>
                <div className="border-t border-slate-400 pt-1.5 font-medium">Prepared / Dispensed By</div>
                <div className="text-slate-900 mt-0.5">{doc.preparedBy || 'Authorized Staff'}</div>
              </div>
              <div>
                <div className="border-t border-slate-400 pt-1.5 font-medium">Authorized / Approved By</div>
                <div className="text-slate-900 mt-0.5">{doc.approvedBy || 'Branch / Clinical Lead'}</div>
              </div>
              <div>
                <div className="border-t border-slate-400 pt-1.5 font-medium">Receiving / Stamp</div>
                <div className="text-slate-500 mt-0.5">Date & Signature</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
