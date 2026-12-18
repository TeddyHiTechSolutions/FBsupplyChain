import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, FileText, Search } from 'lucide-react';
import { apiRequest } from '../../api/client';
import type { PrintableDocumentData } from '../DocumentViewer';
import type { ClinicalDepartment, DeptLedgerEntry } from './types';

interface Props {
  department: ClinicalDepartment | undefined;
  onPrintDoc: (doc: PrintableDocumentData) => void;
}

const TX_TYPES = [
  'RECEIPT_FROM_WH',
  'CONSUMPTION',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'ADJUSTMENT_INCREASE',
  'ADJUSTMENT_DECREASE',
  'DAMAGED',
  'EXPIRED',
  'WASTED',
  'RETURN_TO_WH',
  'PHYSICAL_COUNT_ADJ',
];

export function DeptLedgerTab({ department, onPrintDoc }: Props) {
  const [txType, setTxType] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');

  const ledgerQ = useQuery({
    queryKey: ['dept-ledger', department?.id || 'ALL', txType, dateFrom, dateTo, search],
    queryFn: () => {
      const params = new URLSearchParams();
      if (department?.id) params.set('departmentId', department.id);
      if (txType) params.set('txType', txType);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      if (search.trim()) params.set('search', search.trim());
      return apiRequest<{ entries: DeptLedgerEntry[] }>(`/api/departments/ledger?${params.toString()}`);
    },
  });

  const entries = ledgerQ.data?.entries || [];

  const exportCsv = () => {
    const header = ['Tx Number', 'Date', 'Department', 'Type', 'SKU', 'Item', 'Batch', 'Expiry', 'Qty Delta', 'Balance After', 'Value', 'Case/Ref', 'Reason', 'User', 'Approver'];
    const rows = entries.map((e) => [
      e.tx_number,
      e.created_at,
      e.department_name,
      e.tx_type,
      e.sku,
      e.product_name,
      e.batch_number || '',
      e.expiry_date || '',
      e.qty_delta,
      e.balance_after,
      e.total_value,
      e.patient_or_case_ref || '',
      (e.reason || '').replace(/"/g, '""'),
      e.performed_by_name,
      e.approved_by || '',
    ]);
    const csv = [header, ...rows].map((r) => r.map((v) => `"${v}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dept-inventory-ledger-${department?.code || 'all'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end text-xs">
        <div className="lg:col-span-2">
          <label className="block font-medium text-slate-700 mb-1">Search Ledger</label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tx #, SKU, batch, case ref, reason..."
              className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 rounded-md"
            />
          </div>
        </div>

        <div>
          <label className="block font-medium text-slate-700 mb-1">Movement Type</label>
          <select
            value={txType}
            onChange={(e) => setTxType(e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
          >
            <option value="">All Types</option>
            {TX_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block font-medium text-slate-700 mb-1">From Date</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
          />
        </div>

        <div>
          <label className="block font-medium text-slate-700 mb-1">To Date</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
          />
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={exportCsv}
            disabled={entries.length === 0}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 border border-slate-300 rounded-md hover:bg-slate-50 font-semibold disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            disabled={entries.length === 0}
            onClick={() =>
              onPrintDoc({
                docType: 'DEPARTMENT INVENTORY AUDIT LEDGER',
                docNumber: department ? `${department.code}-LEDGER` : 'ALL-DEPTS-LEDGER',
                date: new Date().toISOString(),
                branchName: department?.branch_name || 'All Clinical Branches',
                partyLabel: 'Clinical Department',
                partyValue: department ? `${department.name} (${department.dept_type})` : 'All Clinical Departments',
                notes: `${entries.length} ledger movement(s)`,
                columns: ['Tx #', 'Type', 'Item', 'Batch', 'Delta', 'Bal After', 'Value ($)', 'Reason / Case'],
                rows: entries.slice(0, 60).map((e) => [
                  e.tx_number,
                  e.tx_type,
                  `${e.sku} ${e.product_name}`,
                  e.batch_number || '-',
                  e.qty_delta,
                  e.balance_after,
                  e.total_value.toFixed(2),
                  e.patient_or_case_ref || e.reason || '-',
                ]),
              })
            }
            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 bg-slate-900 text-white rounded-md hover:bg-slate-800 font-semibold disabled:opacity-50 whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            Print
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          {ledgerQ.isLoading ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading immutable department inventory ledger...</div>
          ) : entries.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">No ledger movements match the current filter.</div>
          ) : (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-3.5 py-2.5 whitespace-nowrap">Tx # / Date</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Type</th>
                  <th className="px-3 py-2.5">Department</th>
                  <th className="px-3 py-2.5">Item &amp; Batch</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Qty Delta</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Bal After</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Value</th>
                  <th className="px-3.5 py-2.5">Case / Reason / Actor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {entries.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50/70">
                    <td className="px-3.5 py-2 whitespace-nowrap">
                      <div className="font-mono font-semibold text-slate-900">{e.tx_number}</div>
                      <div className="font-mono text-[11px] text-slate-500">{e.created_at.slice(0, 16).replace('T', ' ')}</div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`inline-block px-1.5 py-0.5 text-[10px] font-bold rounded ${
                          e.qty_delta > 0
                            ? 'bg-emerald-100 text-emerald-800'
                            : e.tx_type === 'EXPIRED' || e.tx_type === 'DAMAGED' || e.tx_type === 'WASTED'
                              ? 'bg-red-100 text-red-800'
                              : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {e.tx_type}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{e.department_name}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium text-slate-900">{e.product_name}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {e.sku} · {e.batch_number || 'NON-BATCH'} {e.expiry_date ? `(Exp ${e.expiry_date})` : ''}
                      </div>
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                        e.qty_delta >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {e.qty_delta > 0 ? `+${e.qty_delta}` : e.qty_delta} {e.issue_uom}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      {e.balance_after}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      ${Math.abs(e.total_value).toFixed(2)}
                    </td>
                    <td className="px-3.5 py-2 text-[11px] text-slate-600 max-w-xs">
                      {e.patient_or_case_ref && <div className="font-semibold text-slate-800">{e.patient_or_case_ref}</div>}
                      <div className="truncate">{e.reason || '—'}</div>
                      <div className="text-slate-400">
                        By {e.performed_by_name}
                        {e.approved_by ? ` · Auth: ${e.approved_by}` : ''}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
