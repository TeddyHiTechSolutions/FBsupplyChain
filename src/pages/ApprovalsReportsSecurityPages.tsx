import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Eye, Search } from 'lucide-react';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  ApprovalRequestDetailModal,
  ApprovalStatusBadge,
  formatTxTypeLabel,
} from '../components/approvals/ApprovalRequestDetailModal';

export function ApprovalsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const canApprove = can('approvals:approve', 'approvals:act', 'procurement:approve', 'transfers:approve', 'stock_requests:approve');
  const canReject = can('approvals:reject', 'approvals:approve', 'approvals:act', 'procurement:approve', 'transfers:approve', 'stock_requests:approve', 'stock_requests:reject');
  const data = useQuery({
    queryKey: ['approvals'],
    queryFn: () =>
      apiRequest<{
        workflows: Array<{ id: string; name: string; transaction_type: string; approval_mode: string; min_amount: number; stages_json: string }>;
        requests: Array<{
          id: string;
          workflow_name: string;
          transaction_type: string;
          reference_number: string;
          amount: number;
          current_stage: number;
          total_stages?: number;
          status: string;
          branch_name: string;
          requester_name?: string | null;
          department_name?: string | null;
          created_at?: string;
          action_count?: number;
          last_action_at?: string | null;
          last_actor_name?: string | null;
        }>;
        actions: Array<{ id: string; request_id: string; user_name: string; action: string; stage: number; comments: string | null; acted_at: string }>;
      }>('/api/approvals'),
  });

  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'APPROVED' | 'REJECTED' }) =>
      apiRequest(`/api/approvals/requests/${id}/act`, { method: 'POST', body: { action } }),
    onSuccess: () => {
      setMsg('Approval stage recorded.');
      void qc.invalidateQueries({ queryKey: ['approvals'] });
      if (selectedRequestId) {
        void qc.invalidateQueries({ queryKey: ['approval-request-detail', selectedRequestId] });
      }
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const allRequests = data.data?.requests || [];
  const counts = {
    ALL: allRequests.length,
    PENDING: allRequests.filter((r) => r.status === 'PENDING').length,
    APPROVED: allRequests.filter((r) => r.status === 'APPROVED').length,
    REJECTED: allRequests.filter((r) => r.status === 'REJECTED').length,
  };

  const q = searchQuery.trim().toLowerCase();
  const filteredRequests = allRequests.filter((r) => {
    if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
    if (!q) return true;
    return (
      r.reference_number.toLowerCase().includes(q) ||
      r.workflow_name.toLowerCase().includes(q) ||
      r.transaction_type.toLowerCase().includes(q) ||
      formatTxTypeLabel(r.transaction_type).toLowerCase().includes(q) ||
      (r.requester_name || '').toLowerCase().includes(q) ||
      (r.department_name || '').toLowerCase().includes(q)
    );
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
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm font-semibold text-slate-900">Pending & Historical Approval Requests</div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
              {(['ALL', 'PENDING', 'APPROVED', 'REJECTED'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                    statusFilter === tab
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab === 'ALL' ? 'All' : tab[0] + tab.slice(1).toLowerCase()} ({counts[tab]})
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                aria-label="Search approval requests"
                placeholder="Search document, workflow, requester..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white w-56 sm:w-64 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-4 py-2.5 whitespace-nowrap">Document #</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Workflow / Type</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Requester / Date</th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap">Amount</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Stage / Status</th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRequests.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-500">
                    {allRequests.length === 0
                      ? 'No pending or historical approval requests have been submitted yet.'
                      : 'No approval requests match your current filter or search.'}
                  </td>
                </tr>
              ) : (
                filteredRequests.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedRequestId(r.id)}
                        className="font-mono font-semibold text-blue-700 hover:text-blue-900 hover:underline text-left"
                      >
                        {r.reference_number}
                      </button>
                      {r.department_name && (
                        <div className="text-[11px] text-slate-500">{r.department_name}</div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">{r.workflow_name}</div>
                      <div className="text-[11px] text-slate-500">
                        {formatTxTypeLabel(r.transaction_type)} · {r.branch_name}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <div className="text-slate-900">{r.requester_name || '—'}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {r.created_at ? r.created_at.slice(0, 16).replace('T', ' ') : '—'}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      ${r.amount.toFixed(2)}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <ApprovalStatusBadge status={r.status} />
                        <span className="text-[11px] text-slate-600">
                          Stage {Math.min(r.current_stage, r.total_stages || r.current_stage)}/{r.total_stages || r.current_stage}
                        </span>
                      </div>
                      {r.last_actor_name && (
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          Last action by {r.last_actor_name}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedRequestId(r.id)}
                          aria-label={`View details for ${r.reference_number}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50 font-medium"
                        >
                          <Eye className="w-3 h-3" />
                          View Details
                        </button>
                        {r.status === 'PENDING' && canApprove && (
                          <button
                            type="button"
                            onClick={() => act.mutate({ id: r.id, action: 'APPROVED' })}
                            className="px-2.5 py-1 bg-emerald-700 text-white rounded hover:bg-emerald-800"
                          >
                            Approve
                          </button>
                        )}
                        {r.status === 'PENDING' && canReject && (
                          <button
                            type="button"
                            onClick={() => act.mutate({ id: r.id, action: 'REJECTED' })}
                            className="px-2.5 py-1 border border-red-300 text-red-700 rounded hover:bg-red-50"
                          >
                            Reject
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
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

      {selectedRequestId && (
        <ApprovalRequestDetailModal
          requestId={selectedRequestId}
          canApprove={canApprove}
          canReject={canReject}
          onClose={() => setSelectedRequestId(null)}
          onActionRecorded={(message) => setMsg(message)}
        />
      )}
    </div>
  );
}

export function ReportsPage() {
  const { can } = useAuth();
  const canExport = can('reports:export', 'reports:manage');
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
        {canExport && (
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
        )}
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
  const { orgSummary, can } = useAuth();
  const qc = useQueryClient();
  const canReadUsers = can('users:read', 'roles:read');
  const canCreateUser = can('users:create', 'users:manage', 'users:write');
  const canReadRoles = can('roles:read', 'users:read');
  const canReadAudit = can('audit:read', 'roles:read', 'system_config:read');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [roleCode, setRoleCode] = useState('STORE_MANAGER');
  const [branchId, setBranchId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [msg, setMsg] = useState('');

  const users = useQuery({
    queryKey: ['security-users'],
    enabled: canReadUsers,
    queryFn: () =>
      apiRequest<{ users: Array<{ id: string; email: string; full_name: string; role_code: string; status: string; created_at: string }> }>('/api/auth/users'),
  });

  const roles = useQuery({
    queryKey: ['security-roles'],
    enabled: canReadRoles,
    queryFn: () => apiRequest<{ roles: Array<{ id: string; code: string; name: string }> }>('/api/auth/roles'),
  });

  const logs = useQuery({
    queryKey: ['security-audit'],
    enabled: canReadAudit,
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

      {canCreateUser && (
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
      )}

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
