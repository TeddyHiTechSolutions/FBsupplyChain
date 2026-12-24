import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';

interface FinanceOverview {
  accounts: Array<{ id: string; code: string; name: string; account_type: string; total_debit: number; total_credit: number }>;
  journals: Array<{ id: string; entry_number: string; source_module: string; description: string; branch_name: string; total_debit: number; total_credit: number; posted_at: string }>;
  payables: Array<{ id: string; invoice_number: string; supplier_name: string; po_number: string; total_amount: number; paid_amount: number; status: string }>;
  receivables: Array<{ id: string; order_number: string; customer_name: string; total_amount: number; paid_amount: number; balance_due: number }>;
  branchPnl: Array<{ branch_id: string; branch_name: string; pharmacy_revenue: number; optical_revenue: number; inventory_value: number; operating_expenses: number }>;
}

export function FinancePage() {
  const { orgSummary } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'coa' | 'journals' | 'ap_ar' | 'pnl'>('coa');
  const [msg, setMsg] = useState('');

  const [expBranchId, setExpBranchId] = useState('');
  const [expCat, setExpCat] = useState('Optical Lab Utilities');
  const [expAmount, setExpAmount] = useState(240);
  const [expDesc, setExpDesc] = useState('');

  const finance = useQuery({
    queryKey: ['finance-overview'],
    queryFn: () => apiRequest<FinanceOverview>('/api/finance/overview'),
  });

  const paySupplier = useMutation({
    mutationFn: ({ invoiceId, amount }: { invoiceId: string; amount: number }) =>
      apiRequest('/api/finance/supplier-payments', {
        method: 'POST',
        body: { invoiceId, amount, paymentMethod: 'BANK_TRANSFER' },
      }),
    onSuccess: () => {
      setMsg('Supplier payment posted & Accounts Payable cleared.');
      void qc.invalidateQueries({ queryKey: ['finance-overview'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const payReceivable = useMutation({
    mutationFn: ({ orderId, amount }: { orderId: string; amount: number }) =>
      apiRequest(`/api/optical/orders/${orderId}/payment`, {
        method: 'POST',
        body: { amount, paymentMethod: 'CARD' },
      }),
    onSuccess: () => {
      setMsg('Optical customer balance collected & GL posted.');
      void qc.invalidateQueries({ queryKey: ['finance-overview'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const recordExpense = useMutation({
    mutationFn: () =>
      apiRequest('/api/finance/expenses', {
        method: 'POST',
        body: {
          branchId: expBranchId || orgSummary?.branches[0]?.id,
          category: expCat,
          amount: Number(expAmount),
          description: expDesc,
        },
      }),
    onSuccess: () => {
      setMsg('Operating expense & balanced GL journal posted.');
      setExpDesc('');
      void qc.invalidateQueries({ queryKey: ['finance-overview'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Finance, General Ledger & Branch Profitability</h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Double-entry chart of accounts, automated supply chain journals, supplier AP, customer AR, and branch P&L
          </p>
        </div>

        <div className="w-full lg:w-auto max-w-full flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
          {(
            [
              ['coa', 'Chart of Accounts'],
              ['journals', 'General Ledger Journals'],
              ['ap_ar', 'Payables & Receivables'],
              ['pnl', 'Branch Profitability'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                tab === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {msg && <div className="p-3 bg-blue-50 border border-blue-200 rounded text-xs text-blue-900">{msg}</div>}

      {tab === 'coa' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-4 py-2.5 whitespace-nowrap">Code</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">Account Name</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">Type</th>
                  <th className="px-4 py-2.5 text-right whitespace-nowrap">Total Debit</th>
                  <th className="px-4 py-2.5 text-right whitespace-nowrap">Total Credit</th>
                  <th className="px-4 py-2.5 text-right whitespace-nowrap">Net Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {finance.data?.accounts.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5 font-mono font-semibold whitespace-nowrap">{a.code}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{a.name}</td>
                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{a.account_type}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">${a.total_debit.toFixed(2)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">${a.total_credit.toFixed(2)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                      ${Math.abs(a.total_debit - a.total_credit).toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'journals' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-4 py-2.5 whitespace-nowrap">Entry #</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">Module / Branch</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">Description</th>
                  <th className="px-4 py-2.5 text-right whitespace-nowrap">Debit</th>
                  <th className="px-4 py-2.5 text-right whitespace-nowrap">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {finance.data?.journals.map((j) => (
                  <tr key={j.id}>
                    <td className="px-4 py-2.5 font-mono font-semibold whitespace-nowrap">{j.entry_number}</td>
                    <td className="px-4 py-2.5 text-slate-700">
                      {j.source_module} · {j.branch_name}
                    </td>
                    <td className="px-4 py-2.5 text-slate-800">{j.description}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">${j.total_debit.toFixed(2)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">${j.total_credit.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'ap_ar' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold">Supplier Accounts Payable</div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="px-4 py-2 whitespace-nowrap">Invoice</th>
                    <th className="px-4 py-2 whitespace-nowrap">Supplier</th>
                    <th className="px-4 py-2 text-right whitespace-nowrap">Due</th>
                    <th className="px-4 py-2 text-right whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {finance.data?.payables.map((p) => {
                    const due = p.total_amount - p.paid_amount;
                    return (
                      <tr key={p.id}>
                        <td className="px-4 py-2 font-mono font-semibold whitespace-nowrap">{p.invoice_number}</td>
                        <td className="px-4 py-2">{p.supplier_name}</td>
                        <td className="px-4 py-2 text-right font-mono">${due.toFixed(2)}</td>
                        <td className="px-4 py-2 text-right whitespace-nowrap">
                          {due > 0.01 ? (
                            <button
                              type="button"
                              onClick={() => paySupplier.mutate({ invoiceId: p.id, amount: due })}
                              className="px-2.5 py-1 bg-blue-700 text-white rounded hover:bg-blue-800"
                            >
                              Pay Full
                            </button>
                          ) : (
                            <span className="text-emerald-700 font-medium">Paid</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold">Optical Customer Receivables</div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="px-4 py-2 whitespace-nowrap">Order</th>
                    <th className="px-4 py-2 whitespace-nowrap">Customer</th>
                    <th className="px-4 py-2 text-right whitespace-nowrap">Balance Due</th>
                    <th className="px-4 py-2 text-right whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {finance.data?.receivables.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2 font-mono font-semibold whitespace-nowrap">{r.order_number}</td>
                      <td className="px-4 py-2">{r.customer_name}</td>
                      <td className="px-4 py-2 text-right font-mono">${r.balance_due.toFixed(2)}</td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => payReceivable.mutate({ orderId: r.id, amount: r.balance_due })}
                          className="px-2.5 py-1 bg-emerald-700 text-white rounded hover:bg-emerald-800"
                        >
                          Collect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'pnl' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              recordExpense.mutate();
            }}
            className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
          >
            {orgSummary?.branches && orgSummary.branches.length > 1 ? (
              <select
                value={expBranchId || orgSummary?.branches[0]?.id || ''}
                onChange={(e) => setExpBranchId(e.target.value)}
                className="px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                {orgSummary.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            ) : (
              <div className="px-2.5 py-2 text-xs border border-slate-200 rounded-md bg-slate-50 text-slate-700 font-medium truncate">
                {orgSummary?.branches[0]?.name || 'Mekelle Main Branch'}
              </div>
            )}
            <input value={expCat} onChange={(e) => setExpCat(e.target.value)} className="px-2.5 py-2 text-xs border border-slate-300 rounded-md" />
            <input type="number" min={1} value={expAmount} onChange={(e) => setExpAmount(Number(e.target.value))} className="px-2.5 py-2 text-xs border border-slate-300 rounded-md font-mono" />
            <input required placeholder="Expense description" value={expDesc} onChange={(e) => setExpDesc(e.target.value)} className="px-2.5 py-2 text-xs border border-slate-300 rounded-md" />
            <button type="submit" className="sm:col-span-2 lg:col-span-1 px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-md">
              Record Expense
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="px-4 py-2.5 whitespace-nowrap">Branch</th>
                    <th className="px-4 py-2.5 text-right whitespace-nowrap">Pharmacy Revenue</th>
                    <th className="px-4 py-2.5 text-right whitespace-nowrap">Optical Revenue</th>
                    <th className="px-4 py-2.5 text-right whitespace-nowrap">Operating Expenses</th>
                    <th className="px-4 py-2.5 text-right whitespace-nowrap">Inventory Asset</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {finance.data?.branchPnl.map((b) => (
                    <tr key={b.branch_id}>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{b.branch_name}</td>
                      <td className="px-4 py-2.5 text-right font-mono">${b.pharmacy_revenue.toFixed(2)}</td>
                      <td className="px-4 py-2.5 text-right font-mono">${b.optical_revenue.toFixed(2)}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-red-700">${b.operating_expenses.toFixed(2)}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold">${b.inventory_value.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
