import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';

export function ApprovalsPage() {
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');
  const data = useQuery({
    queryKey: ['approvals'],
    queryFn: () =>
      apiRequest<{
        workflows: Array<{ id: string; name: string; transaction_type: string; approval_mode: string; min_amount: number; stages_json: string }>;
        requests: Array<{ id: string; workflow_name: string; transaction_type: string; reference_number: string; amount: number; current_stage: number; status: string; branch_name: string }>;
        actions: Array<{ id: string; request_id: string; user_name: string; action: string; stage: number; comments: string | null; acted_at: string }>;
      }>('/api/approvals'),
  });

  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'APPROVED' | 'REJECTED' }) =>
      apiRequest(`/api/approvals/requests/${id}/act`, { method: 'POST', body: { action } }),
    onSuccess: () => {
      setMsg('Approval stage recorded.');
      void qc.invalidateQueries({ queryKey: ['approvals'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Configurable Approval Workflow Engine</h1>
        <p className="text-xs text-slate-600 mt-0.5">
          Multi-stage sequential & parallel approval policies across Purchase Orders, Transfers, and Adjustments
        </p>
      </div>

      {msg && <div className="p-3 bg-blue-50 border border-blue-200 rounded text-xs text-blue-900">{msg}</div>}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold">Pending & Historical Approval Requests</div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-4 py-2.5 whitespace-nowrap">Document #</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Workflow</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Branch</th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap">Amount</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Stage / Status</th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.data?.requests.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5 font-mono font-semibold whitespace-nowrap">{r.reference_number}</td>
                  <td className="px-4 py-2.5">{r.workflow_name}</td>
                  <td className="px-4 py-2.5 text-slate-600">{r.branch_name}</td>
                  <td className="px-4 py-2.5 text-right font-mono">${r.amount.toFixed(2)}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    Stage {r.current_stage} · {r.status}
                  </td>
                  <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                    {r.status === 'PENDING' && (
                      <>
                        <button type="button" onClick={() => act.mutate({ id: r.id, action: 'APPROVED' })} className="px-2.5 py-1 bg-emerald-700 text-white rounded">
                          Approve
                        </button>
                        <button type="button" onClick={() => act.mutate({ id: r.id, action: 'REJECTED' })} className="px-2.5 py-1 border border-red-300 text-red-700 rounded">
                          Reject
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Configured Organizational Approval Policies</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {data.data?.workflows.map((w) => {
            const stages = JSON.parse(w.stages_json) as Array<{ stage: number; roleCode: string; label: string }>;
            return (
              <div key={w.id} className="border border-slate-200 rounded p-4 text-xs space-y-1.5">
                <div className="font-semibold text-slate-900">{w.name}</div>
                <div className="text-slate-600">
                  {w.transaction_type} · {w.approval_mode} · Threshold ≥ ${w.min_amount}
                </div>
                <div className="text-slate-700 pt-1">
                  {stages.map((s) => `Stage ${s.stage}: ${s.label} (${s.roleCode})`).join(' → ')}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ReportsPage() {
  const analytics = useQuery({
    queryKey: ['reports-analytics'],
    queryFn: () =>
      apiRequest<{
        stockValuationByWarehouse: Array<{ code: string; warehouse_name: string; warehouse_type: string; branch_name: string; sku_count: number; total_units: number; total_value: number }>;
        supplierSpend: Array<{ code: string; supplier_name: string; rating: number; po_count: number; total_spend: number }>;
        workshopPerformance: Array<{ technician_name: string; total_jobs: number; delivered_jobs: number; total_scrap: number; total_rework: number; total_cost: number }>;
      }>('/api/reports/analytics'),
  });

  const exportCsv = (filename: string, headers: string[], rows: Array<Array<string | number>>) => {
    const csv = [headers.join(','), ...rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Enterprise Supply Chain Reports & Analytics</h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Warehouse valuation, supplier procurement spend, and optical workshop efficiency with CSV/Excel export
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            exportCsv(
              'warehouse-stock-valuation.csv',
              ['Code', 'Warehouse', 'Branch', 'Type', 'Active SKUs', 'Total Units', 'Valuation'],
              (analytics.data?.stockValuationByWarehouse || []).map((w) => [
                w.code,
                w.warehouse_name,
                w.branch_name,
                w.warehouse_type,
                w.sku_count,
                w.total_units,
                w.total_value.toFixed(2),
              ]),
            )
          }
          className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-md hover:bg-slate-800"
        >
          <Download className="w-3.5 h-3.5" />
          Export Valuation CSV
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold">Inventory Valuation by Branch & Warehouse</div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-4 py-2.5 whitespace-nowrap">Code</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Warehouse</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Branch</th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap">SKUs</th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap">Units</th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap">Total Valuation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {analytics.data?.stockValuationByWarehouse.map((w) => (
                <tr key={w.code}>
                  <td className="px-4 py-2.5 font-mono font-semibold whitespace-nowrap">{w.code}</td>
                  <td className="px-4 py-2.5 font-medium">{w.warehouse_name}</td>
                  <td className="px-4 py-2.5 text-slate-600">{w.branch_name}</td>
                  <td className="px-4 py-2.5 text-right font-mono">{w.sku_count}</td>
                  <td className="px-4 py-2.5 text-right font-mono">{w.total_units}</td>
                  <td className="px-4 py-2.5 text-right font-mono font-semibold">${w.total_value.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold">Supplier Performance & Spend</div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-4 py-2 whitespace-nowrap">Supplier</th>
                  <th className="px-4 py-2 text-right whitespace-nowrap">Rating</th>
                  <th className="px-4 py-2 text-right whitespace-nowrap">POs</th>
                  <th className="px-4 py-2 text-right whitespace-nowrap">Total Spend</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {analytics.data?.supplierSpend.map((s) => (
                  <tr key={s.code}>
                    <td className="px-4 py-2 font-medium">{s.supplier_name}</td>
                    <td className="px-4 py-2 text-right font-mono whitespace-nowrap">{s.rating.toFixed(1)} / 5</td>
                    <td className="px-4 py-2 text-right font-mono">{s.po_count}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold">${s.total_spend.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold">Workshop Technician Efficiency</div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-4 py-2 whitespace-nowrap">Technician</th>
                  <th className="px-4 py-2 text-right whitespace-nowrap">Jobs</th>
                  <th className="px-4 py-2 text-right whitespace-nowrap">Delivered</th>
                  <th className="px-4 py-2 text-right whitespace-nowrap">Rework / Scrap</th>
                  <th className="px-4 py-2 text-right whitespace-nowrap">Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {analytics.data?.workshopPerformance.map((t) => (
                  <tr key={t.technician_name}>
                    <td className="px-4 py-2 font-medium">{t.technician_name}</td>
                    <td className="px-4 py-2 text-right font-mono">{t.total_jobs}</td>
                    <td className="px-4 py-2 text-right font-mono">{t.delivered_jobs}</td>
                    <td className="px-4 py-2 text-right font-mono">{t.total_rework} / {t.total_scrap}</td>
                    <td className="px-4 py-2 text-right font-mono">${t.total_cost.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

export function SecurityPage() {
  const { orgSummary } = useAuth();
  const qc = useQueryClient();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [roleCode, setRoleCode] = useState('STORE_MANAGER');
  const [branchId, setBranchId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [msg, setMsg] = useState('');

  const users = useQuery({
    queryKey: ['security-users'],
    queryFn: () =>
      apiRequest<{ users: Array<{ id: string; email: string; full_name: string; role_code: string; status: string; created_at: string }> }>('/api/auth/users'),
  });

  const roles = useQuery({
    queryKey: ['security-roles'],
    queryFn: () => apiRequest<{ roles: Array<{ id: string; code: string; name: string }> }>('/api/auth/roles'),
  });

  const logs = useQuery({
    queryKey: ['security-audit'],
    queryFn: () =>
      apiRequest<{ logs: Array<{ id: string; action: string; entity_type: string; actor_name: string | null; details_json: string | null; created_at: string }> }>(
        '/api/auth/audit-logs',
      ),
  });

  const createUser = useMutation({
    mutationFn: () =>
      apiRequest('/api/auth/users', {
        method: 'POST',
        body: {
          fullName,
          email,
          password,
          roleCode,
          branchIds: [branchId || orgSummary?.branches[0]?.id].filter(Boolean),
          warehouseIds: [warehouseId || orgSummary?.warehouses[0]?.id].filter(Boolean),
        },
      }),
    onSuccess: () => {
      setMsg('Staff account provisioned with branch and warehouse access controls.');
      setFullName('');
      setEmail('');
      setPassword('');
      void qc.invalidateQueries({ queryKey: ['security-users'] });
      void qc.invalidateQueries({ queryKey: ['security-audit'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">User Access Control (RBAC) & Immutable Audit Trail</h1>
        <p className="text-xs text-slate-600 mt-0.5">
          Provision branch-restricted and warehouse-scoped staff accounts and review security & transaction logs
        </p>
      </div>

      {msg && <div className="p-3 bg-blue-50 border border-blue-200 rounded text-xs text-blue-900">{msg}</div>}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          createUser.mutate();
        }}
        className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
      >
        <input required placeholder="Full Name" value={fullName} onChange={(e) => setFullName(e.target.value)} className="px-2.5 py-2 text-xs border border-slate-300 rounded-md" />
        <input required type="email" placeholder="Staff Email" value={email} onChange={(e) => setEmail(e.target.value)} className="px-2.5 py-2 text-xs border border-slate-300 rounded-md" />
        <input required type="password" minLength={8} placeholder="Initial Password" value={password} onChange={(e) => setPassword(e.target.value)} className="px-2.5 py-2 text-xs border border-slate-300 rounded-md" />
        <select value={roleCode} onChange={(e) => setRoleCode(e.target.value)} className="px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white">
          {roles.data?.roles.map((r) => (
            <option key={r.id} value={r.code}>
              {r.name}
            </option>
          ))}
        </select>
        <select
          value={warehouseId || orgSummary?.warehouses[0]?.id || ''}
          onChange={(e) => {
            setWarehouseId(e.target.value);
            const wh = orgSummary?.warehouses.find((w) => w.id === e.target.value);
            if (wh) setBranchId(wh.branch_id);
          }}
          className="px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
        >
          {orgSummary?.warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.code} · {w.name}
            </option>
          ))}
        </select>
        <button type="submit" disabled={createUser.isPending} className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-md hover:bg-blue-800">
          Provision User
        </button>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold">Staff Accounts</div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-4 py-2 whitespace-nowrap">User</th>
                  <th className="px-4 py-2 whitespace-nowrap">Role</th>
                  <th className="px-4 py-2 whitespace-nowrap">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.data?.users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-2">
                      <div className="font-medium text-slate-900">{u.full_name}</div>
                      <div className="text-[11px] text-slate-500">{u.email}</div>
                    </td>
                    <td className="px-4 py-2 font-mono text-[11px] whitespace-nowrap">{u.role_code}</td>
                    <td className="px-4 py-2 text-emerald-700 font-medium whitespace-nowrap">{u.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold">Recent Security & Audit Events</div>
          <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
            {logs.data?.logs.map((l) => (
              <div key={l.id} className="px-4 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-slate-900">{l.action}</span>
                  <span className="text-[11px] font-mono text-slate-500">{l.created_at.slice(0, 19).replace('T', ' ')}</span>
                </div>
                <div className="text-[11px] text-slate-600 mt-0.5 break-words">
                  {l.actor_name || 'System'} · {l.entity_type} {l.details_json ? `· ${l.details_json}` : ''}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
