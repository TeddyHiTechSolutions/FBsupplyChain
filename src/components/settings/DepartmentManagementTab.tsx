import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  KeyRound,
  Lock,
  Network,
  Pencil,
  Plus,
  Power,
  Search,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

export interface DepartmentRecord {
  id: string;
  organization_id: string;
  branch_id: string;
  branch_name: string;
  branch_code: string;
  code: string;
  name: string;
  dept_type: string;
  cost_center_code: string | null;
  status: string;
  head_user_id: string | null;
  head_full_name: string | null;
  head_email: string | null;
  head_role_code: string | null;
  head_status: string | null;
  head_password_set: boolean;
  head_role_ids: string[];
  head_role_names: string[];
  stock_request_count: number;
  requisition_count: number;
  stock_balance_count: number;
  stock_batch_count: number;
  stock_ledger_count: number;
  transfer_count: number;
  adjustment_count: number;
  stock_count_count: number;
  assigned_user_count: number;
  total_reference_count: number;
  can_delete: boolean;
}

interface RoleSummary {
  id: string;
  code: string;
  name: string;
  isSystem: boolean;
}

interface StaffSummary {
  id: string;
  full_name: string;
  email: string;
  role_code: string;
  status: string;
  is_super_admin: number;
  passwordSet: boolean;
  roleIds: string[];
  departmentIds: string[];
}

const DEPT_TYPE_OPTIONS = [
  { value: 'OPD', label: 'OPD (Outpatient Department)' },
  { value: 'OT', label: 'OR (Operating Room)' },
  { value: 'OPTICAL', label: 'Optical Shop' },
  { value: 'PHARMACY', label: 'Pharmacy' },
  { value: 'HOUSEKEEPING', label: 'Housekeeping' },
  { value: 'FINANCE_ADMIN', label: 'Finance and Administration' },
  { value: 'CARD_ROOM', label: 'Card Room' },
  { value: 'SECURITY', label: 'Security' },
];

const DEPT_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  DEPT_TYPE_OPTIONS.map((o) => [o.value, o.label]),
);

function formatDeptType(raw: string): string {
  const key = (raw || '').toUpperCase();
  if (DEPT_TYPE_LABELS[key]) return DEPT_TYPE_LABELS[key];
  return raw
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function getOperationalRefCount(d: DepartmentRecord): number {
  return d.total_reference_count - d.assigned_user_count;
}

function getInventoryTxnCount(d: DepartmentRecord): number {
  return (
    d.stock_balance_count +
    d.stock_batch_count +
    d.stock_ledger_count +
    d.transfer_count +
    d.adjustment_count +
    d.stock_count_count
  );
}

interface DeptFormState {
  branchId: string;
  code: string;
  name: string;
  deptType: string;
  costCenterCode: string;
  status: 'ACTIVE' | 'INACTIVE';
}

interface HeadModalState {
  dept: DepartmentRecord;
  mode: 'ASSIGN' | 'CREATE';
  userId: string;
  fullName: string;
  email: string;
  password: string;
  roleIds: string[];
  exclusiveDepartment: boolean;
}

export function DepartmentManagementTab() {
  const { orgSummary, selectedBranchId, refreshOrgSummary, can } = useAuth();
  const qc = useQueryClient();

  const canManage = can(
    'org:write',
    'system_config:manage',
    'system_config:create',
    'system_config:update',
    'system_config:delete',
    'company_settings:manage',
  );

  const branches = orgSummary?.branches || [];

  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<DepartmentRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DepartmentRecord | null>(null);
  const [headModal, setHeadModal] = useState<HeadModalState | null>(null);

  const [form, setForm] = useState<DeptFormState>({
    branchId: '',
    code: '',
    name: '',
    deptType: 'OPD',
    costCenterCode: '',
    status: 'ACTIVE',
  });

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['org-departments-manage'],
    queryFn: () => apiRequest<{ departments: DepartmentRecord[] }>('/api/org/departments'),
  });

  const rolesQ = useQuery({
    queryKey: ['rbac-roles'],
    enabled: canManage,
    queryFn: () => apiRequest<{ roles: RoleSummary[] }>('/api/rbac/roles'),
  });

  const usersQ = useQuery({
    queryKey: ['rbac-users'],
    enabled: canManage,
    queryFn: () => apiRequest<{ users: StaffSummary[] }>('/api/rbac/users'),
  });

  const departments = data?.departments || [];
  const roles = rolesQ.data?.roles || [];
  const staffUsers = usersQ.data?.users || [];
  const defaultHeadRoleId = useMemo(
    () => roles.find((r) => r.code === 'DEPARTMENT_HEAD')?.id || '',
    [roles],
  );

  const summary = useMemo(() => {
    const activeCount = departments.filter((d) => (d.status || '').toUpperCase() === 'ACTIVE').length;
    const withHeadCount = departments.filter((d) => Boolean(d.head_user_id)).length;
    const pendingPwCount = departments.filter((d) => Boolean(d.head_user_id) && !d.head_password_set).length;
    const linkedCount = departments.filter((d) => d.total_reference_count > 0).length;
    return {
      total: departments.length,
      activeCount,
      withHeadCount,
      pendingPwCount,
      linkedCount,
    };
  }, [departments]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return departments.filter((d) => {
      if (branchFilter !== 'ALL' && d.branch_id !== branchFilter) return false;
      const normalizedStatus = (d.status || 'ACTIVE').toUpperCase();
      if (statusFilter !== 'ALL' && normalizedStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        d.code.toLowerCase().includes(q) ||
        d.name.toLowerCase().includes(q) ||
        d.dept_type.toLowerCase().includes(q) ||
        (d.cost_center_code || '').toLowerCase().includes(q) ||
        (d.branch_name || '').toLowerCase().includes(q) ||
        (d.head_full_name || '').toLowerCase().includes(q) ||
        (d.head_email || '').toLowerCase().includes(q)
      );
    });
  }, [departments, search, branchFilter, statusFilter]);

  const syncAllDepartmentViews = async () => {
    await Promise.all([
      refreshOrgSummary(),
      qc.invalidateQueries({ queryKey: ['org-departments-manage'] }),
      qc.invalidateQueries({ queryKey: ['dept-dashboard'] }),
      qc.invalidateQueries({ queryKey: ['stock-item-requests'] }),
      qc.invalidateQueries({ queryKey: ['stock-item-request-detail'] }),
      qc.invalidateQueries({ queryKey: ['rbac-users'] }),
      qc.invalidateQueries({ queryKey: ['rbac-role-staff'] }),
      qc.invalidateQueries({ queryKey: ['rbac-roles'] }),
    ]);
  };

  const openCreateModal = () => {
    setFeedback(null);
    setEditing(null);
    const defaultBranchId =
      branchFilter !== 'ALL'
        ? branchFilter
        : selectedBranchId && branches.some((b) => b.id === selectedBranchId)
          ? selectedBranchId
          : branches[0]?.id || '';
    setForm({
      branchId: defaultBranchId,
      code: '',
      name: '',
      deptType: 'OPD',
      costCenterCode: '',
      status: 'ACTIVE',
    });
    setModalOpen(true);
  };

  const openEditModal = (dept: DepartmentRecord) => {
    setFeedback(null);
    setEditing(dept);
    setForm({
      branchId: dept.branch_id,
      code: dept.code,
      name: dept.name,
      deptType: (dept.dept_type || 'GENERAL').toUpperCase(),
      costCenterCode: dept.cost_center_code || '',
      status: (dept.status || 'ACTIVE').toUpperCase() === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    });
    setModalOpen(true);
  };

  const openHeadModal = (dept: DepartmentRecord) => {
    setFeedback(null);
    const hasHead = Boolean(dept.head_user_id);
    setHeadModal({
      dept,
      mode: hasHead ? 'ASSIGN' : 'CREATE',
      userId: dept.head_user_id || '',
      fullName: dept.head_full_name || '',
      email: dept.head_email || '',
      password: '',
      roleIds:
        dept.head_role_ids && dept.head_role_ids.length > 0
          ? dept.head_role_ids
          : defaultHeadRoleId
            ? [defaultHeadRoleId]
            : [],
      exclusiveDepartment: true,
    });
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditing(null);
  };

  const saveMutation = useMutation({
    mutationFn: async (): Promise<{ department: DepartmentRecord }> => {
      const payload = {
        branchId: form.branchId,
        code: form.code.trim().toUpperCase(),
        name: form.name.trim(),
        deptType: form.deptType.trim().toUpperCase(),
        costCenterCode: form.costCenterCode.trim() || null,
        status: form.status,
      };
      if (editing) {
        return apiRequest<{ department: DepartmentRecord }>(
          `/api/org/departments/${editing.id}`,
          { method: 'PUT', body: payload },
        );
      }
      return apiRequest<{ department: DepartmentRecord }>(
        '/api/org/departments',
        { method: 'POST', body: payload },
      );
    },
    onSuccess: async (res) => {
      const label = res.department?.name || form.name.trim();
      setFeedback({
        type: 'success',
        message: editing
          ? `Department "${label}" updated and synced across portal, requests, and user assignments.`
          : `Department "${label}" created and is now available across all modules.`,
      });
      closeModal();
      await syncAllDepartmentViews();
    },
    onError: (err: Error) => {
      setFeedback({ type: 'error', message: err.message || 'Unable to save department.' });
    },
  });

  const saveHeadMutation = useMutation({
    mutationFn: async (state: HeadModalState) => {
      if (state.mode === 'CREATE') {
        return apiRequest<{ ok: boolean; department: DepartmentRecord }>(
          `/api/org/departments/${state.dept.id}/head`,
          {
            method: 'PUT',
            body: {
              mode: 'CREATE',
              fullName: state.fullName.trim(),
              email: state.email.trim(),
              password: state.password,
              roleIds: state.roleIds.length > 0 ? state.roleIds : undefined,
              exclusiveDepartment: state.exclusiveDepartment,
            },
          },
        );
      }
      return apiRequest<{ ok: boolean; department: DepartmentRecord }>(
        `/api/org/departments/${state.dept.id}/head`,
        {
          method: 'PUT',
          body: {
            mode: 'ASSIGN',
            userId: state.userId,
            fullName: state.fullName.trim() || undefined,
            email: state.email.trim() || undefined,
            password: state.password ? state.password : undefined,
            roleIds: state.roleIds.length > 0 ? state.roleIds : undefined,
            exclusiveDepartment: state.exclusiveDepartment,
          },
        },
      );
    },
    onSuccess: async (res) => {
      setFeedback({
        type: 'success',
        message: `Department Head for "${res.department.name}" updated (${res.department.head_full_name || 'assigned'}).`,
      });
      setHeadModal(null);
      await syncAllDepartmentViews();
    },
    onError: (err: Error) => {
      setFeedback({ type: 'error', message: err.message || 'Unable to save Department Head assignment.' });
    },
  });

  const unassignHeadMutation = useMutation({
    mutationFn: (deptId: string) =>
      apiRequest<{ ok: boolean; department: DepartmentRecord }>(`/api/org/departments/${deptId}/head`, {
        method: 'DELETE',
      }),
    onSuccess: async (res) => {
      setFeedback({
        type: 'success',
        message: `Department Head unassigned from "${res.department.name}". The user account remains intact.`,
      });
      setHeadModal(null);
      await syncAllDepartmentViews();
    },
    onError: (err: Error) => {
      setFeedback({ type: 'error', message: err.message || 'Unable to unassign Department Head.' });
    },
  });

  const toggleStatusMutation = useMutation({
    mutationFn: (dept: DepartmentRecord) => {
      const nextStatus = (dept.status || 'ACTIVE').toUpperCase() === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
      return apiRequest<{ ok: boolean; department: DepartmentRecord }>(
        `/api/org/departments/${dept.id}`,
        {
          method: 'PUT',
          body: {
            branchId: dept.branch_id,
            code: dept.code,
            name: dept.name,
            deptType: dept.dept_type,
            costCenterCode: dept.cost_center_code || null,
            status: nextStatus,
          },
        },
      );
    },
    onSuccess: async (res) => {
      const nextStatus = (res.department?.status || '').toUpperCase();
      setFeedback({
        type: 'success',
        message: `Department "${res.department?.name}" is now ${nextStatus === 'ACTIVE' ? 'Active' : 'Inactive'}.`,
      });
      setDeleteTarget(null);
      await syncAllDepartmentViews();
    },
    onError: (err: Error) => {
      setFeedback({ type: 'error', message: err.message || 'Unable to update department status.' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (deptId: string) =>
      apiRequest<{ ok: boolean; id: string }>(`/api/org/departments/${deptId}`, {
        method: 'DELETE',
      }),
    onSuccess: async () => {
      const name = deleteTarget?.name || 'Department';
      setFeedback({
        type: 'success',
        message: `Department "${name}" has been deleted.`,
      });
      setDeleteTarget(null);
      await syncAllDepartmentViews();
    },
    onError: (err: Error) => {
      setFeedback({ type: 'error', message: err.message || 'Unable to delete department.' });
    },
  });

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!form.branchId) {
      setFeedback({ type: 'error', message: 'Please select a branch.' });
      return;
    }
    const cleanCode = form.code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,24}$/.test(cleanCode)) {
      setFeedback({
        type: 'error',
        message: 'Department code must be 2–24 characters using letters, numbers, hyphens, or underscores.',
      });
      return;
    }
    if (form.name.trim().length < 2) {
      setFeedback({ type: 'error', message: 'Department name must be at least 2 characters.' });
      return;
    }
    saveMutation.mutate();
  };

  const handleHeadSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!headModal) return;
    setFeedback(null);
    if (headModal.mode === 'CREATE') {
      if (headModal.fullName.trim().length < 2) {
        setFeedback({ type: 'error', message: 'Enter the Department Head full name.' });
        return;
      }
      if (headModal.password.length < 8) {
        setFeedback({ type: 'error', message: 'Password must be at least 8 characters.' });
        return;
      }
    } else {
      if (!headModal.userId) {
        setFeedback({ type: 'error', message: 'Select an existing user account to assign.' });
        return;
      }
      if (headModal.password && headModal.password.length < 8) {
        setFeedback({ type: 'error', message: 'New password must be at least 8 characters.' });
        return;
      }
    }
    saveHeadMutation.mutate(headModal);
  };

  const editingBranchLocked = editing ? getOperationalRefCount(editing) > 0 : false;
  const availableTypeOptions = useMemo(() => {
    const currentType = (form.deptType || '').toUpperCase();
    if (currentType && !DEPT_TYPE_OPTIONS.some((o) => o.value === currentType)) {
      return [...DEPT_TYPE_OPTIONS, { value: currentType, label: formatDeptType(currentType) }];
    }
    return DEPT_TYPE_OPTIONS;
  }, [form.deptType]);

  return (
    <div className="space-y-4">
      {!canManage && (
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-md">
          <Lock className="w-3.5 h-3.5" />
          Read-only access — only authorized administrators can manage departments and Department Head accounts.
        </div>
      )}

      {canManage && summary.pendingPwCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-md border border-amber-200 bg-amber-50 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 shrink-0 text-amber-700" />
            <span>
              <span className="font-semibold font-mono tabular-nums">{summary.pendingPwCount}</span> Department Head
              account(s) still need an initial login password set before signing in. Click <span className="font-semibold">Head</span> on any row to set one.
            </span>
          </div>
          <Link to="/rbac" className="font-semibold text-amber-900 underline whitespace-nowrap">
            Configure Role Permissions
          </Link>
        </div>
      )}

      {feedback && (
        <div
          className={`flex items-start justify-between gap-2.5 p-3 rounded-md border text-xs ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-start gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-current opacity-70 hover:opacity-100"
            aria-label="Dismiss message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">Total Departments</div>
          <div className="mt-1 text-xl font-bold text-slate-900 font-mono tabular-nums">{summary.total}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">Active</div>
          <div className="mt-1 text-xl font-bold text-emerald-700 font-mono tabular-nums">{summary.activeCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">Heads Assigned</div>
          <div className="mt-1 text-xl font-bold text-blue-700 font-mono tabular-nums">
            {summary.withHeadCount} / {summary.total}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">With Linked Records</div>
          <div className="mt-1 text-xl font-bold text-slate-700 font-mono tabular-nums">{summary.linkedCount}</div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code, name, head, email..."
              className="w-full text-xs border border-slate-300 rounded-md pl-8 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div className="flex items-center gap-2">
            {branches.length > 1 ? (
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                aria-label="Filter by branch"
              >
                <option value="ALL">All Branches</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            ) : (
              <div className="text-xs border border-slate-200 rounded-md px-2.5 py-2 bg-slate-50 text-slate-700 font-medium truncate">
                {branches[0]?.name || 'Mekelle Main Branch'}
              </div>
            )}

            <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md shrink-0">
              {(['ALL', 'ACTIVE', 'INACTIVE'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1.5 text-[11px] font-medium rounded transition-colors ${
                    statusFilter === st
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st === 'ALL' ? 'All' : st === 'ACTIVE' ? 'Active' : 'Inactive'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {canManage && (
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/rbac"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Roles & Permissions
            </Link>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Department
            </button>
          </div>
        )}
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {isLoading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading departments...</div>
        ) : isError ? (
          <div className="p-8 text-center text-xs text-rose-700">
            {(error as Error)?.message || 'Failed to load departments.'}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Network className="w-7 h-7 text-slate-300 mx-auto" />
            <div className="text-sm font-medium text-slate-700">No departments found</div>
            <p className="text-xs text-slate-500">
              {search || branchFilter !== 'ALL' || statusFilter !== 'ALL'
                ? 'Try clearing your search or filters.'
                : 'Add your first department to organize requests, stock balances, and staff access.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <th className="py-2.5 px-4">Code</th>
                  <th className="py-2.5 px-4">Department</th>
                  <th className="py-2.5 px-4">Branch</th>
                  <th className="py-2.5 px-4">Department Head</th>
                  <th className="py-2.5 px-4">Linked Records</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filtered.map((dept) => {
                  const isActive = (dept.status || 'ACTIVE').toUpperCase() === 'ACTIVE';
                  const reqCount = dept.stock_request_count + dept.requisition_count;
                  const invCount = getInventoryTxnCount(dept);
                  const staffCount = dept.assigned_user_count;
                  const linkParts: string[] = [];
                  if (reqCount > 0) linkParts.push(`${reqCount} req`);
                  if (invCount > 0) linkParts.push(`${invCount} stock`);
                  if (staffCount > 0) linkParts.push(`${staffCount} staff`);

                  return (
                    <tr key={dept.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {dept.code}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{dept.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {formatDeptType(dept.dept_type)}
                          {dept.cost_center_code ? ` · ${dept.cost_center_code}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-slate-400" />
                          {dept.branch_name}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        {dept.head_user_id ? (
                          <div className="space-y-0.5">
                            <div className="font-medium text-slate-900 flex items-center gap-1.5">
                              <span>{dept.head_full_name}</span>
                              {!dept.head_password_set && (
                                <span className="text-[10px] font-semibold text-amber-700">· Password pending</span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono">{dept.head_email}</div>
                            {dept.head_role_names?.length > 0 && (
                              <div className="text-[10px] text-slate-500">{dept.head_role_names.join(', ')}</div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-amber-700 font-medium">Unassigned</span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {linkParts.length > 0 ? linkParts.join(' · ') : <span className="font-sans text-slate-400">None</span>}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className={`font-medium ${isActive ? 'text-emerald-700' : 'text-slate-500'}`}>
                          {isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {canManage ? (
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => openHeadModal(dept)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-700 border border-blue-200 rounded hover:bg-blue-50"
                              title="Assign or manage Department Head account"
                            >
                              {dept.head_user_id ? <UserCheck className="w-3 h-3" /> : <UserPlus className="w-3 h-3" />}
                              Head
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(dept)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-100"
                              title="Edit department"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={toggleStatusMutation.isPending}
                              onClick={() => toggleStatusMutation.mutate(dept)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-50"
                              title={isActive ? 'Deactivate department' : 'Activate department'}
                            >
                              <Power className="w-3 h-3" />
                              {isActive ? 'Deactivate' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(dept)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-700 border border-rose-200 rounded hover:bg-rose-50"
                              title={dept.can_delete ? 'Delete department' : 'Cannot delete: linked records exist'}
                            >
                              <Trash2 className="w-3 h-3" />
                              Delete
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">View only</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Department Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {editing ? `Edit Department — ${editing.code}` : 'Add Department'}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                className="text-slate-400 hover:text-slate-700"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleFormSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Branch <span className="text-rose-600">*</span>
                </label>
                {branches.length > 1 ? (
                  <select
                    required
                    disabled={editingBranchLocked}
                    value={form.branchId}
                    onChange={(e) => setForm({ ...form, branchId: e.target.value })}
                    className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-100 disabled:text-slate-600"
                  >
                    <option value="">Select branch...</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="w-full text-xs border border-slate-200 rounded-md px-3 py-2 bg-slate-50 text-slate-700 font-medium truncate">
                    {branches[0]?.name || 'Mekelle Main Branch'}
                  </div>
                )}
                {editingBranchLocked && (
                  <p className="text-[11px] text-amber-700 mt-1">
                    Branch cannot be changed because this department has linked requests or inventory transactions.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Department Code <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={24}
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                    placeholder="e.g. OPD-01"
                    className="w-full text-xs font-mono uppercase border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Department Type <span className="text-rose-600">*</span>
                  </label>
                  <select
                    required
                    value={form.deptType}
                    onChange={(e) => setForm({ ...form, deptType: e.target.value })}
                    className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  >
                    {availableTypeOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Department Name <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. OPD (Outpatient Department)"
                  className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
                {editing && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Renaming updates draft stock requests automatically while preserving submitted and approved request snapshots.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Cost Center Code</label>
                  <input
                    type="text"
                    maxLength={40}
                    value={form.costCenterCode}
                    onChange={(e) => setForm({ ...form, costCenterCode: e.target.value })}
                    placeholder="e.g. CC-101"
                    className="w-full text-xs font-mono border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm({ ...form, status: e.target.value === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE' })
                    }
                    className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-3.5 py-2 text-xs font-medium border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saveMutation.isPending}
                  className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-60"
                >
                  {saveMutation.isPending
                    ? 'Saving...'
                    : editing
                      ? 'Save Changes'
                      : 'Create Department'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manage Department Head Modal */}
      {headModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Department Head — {headModal.dept.name}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5 font-mono">{headModal.dept.code} · {headModal.dept.branch_name}</p>
              </div>
              <button
                type="button"
                onClick={() => setHeadModal(null)}
                className="text-slate-400 hover:text-slate-700"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleHeadSubmit} className="p-5 space-y-4">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() =>
                    setHeadModal((prev) =>
                      prev
                        ? {
                            ...prev,
                            mode: 'ASSIGN',
                            password: '',
                          }
                        : null,
                    )
                  }
                  className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
                    headModal.mode === 'ASSIGN' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Assign / Edit Existing User
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setHeadModal((prev) =>
                      prev
                        ? {
                            ...prev,
                            mode: 'CREATE',
                            userId: '',
                            fullName: '',
                            email: '',
                            password: '',
                            roleIds: defaultHeadRoleId ? [defaultHeadRoleId] : [],
                          }
                        : null,
                    )
                  }
                  className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
                    headModal.mode === 'CREATE' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Create New Account
                </button>
              </div>

              {headModal.mode === 'ASSIGN' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Select User Account <span className="text-rose-600">*</span>
                  </label>
                  <select
                    required
                    value={headModal.userId}
                    onChange={(e) => {
                      const picked = staffUsers.find((u) => u.id === e.target.value);
                      setHeadModal((prev) =>
                        prev
                          ? {
                              ...prev,
                              userId: e.target.value,
                              fullName: picked?.full_name || '',
                              email: picked?.email || '',
                              roleIds:
                                picked && picked.roleIds.length > 0
                                  ? picked.roleIds
                                  : defaultHeadRoleId
                                    ? [defaultHeadRoleId]
                                    : [],
                            }
                          : null,
                      );
                    }}
                    className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  >
                    <option value="">Choose staff member...</option>
                    {staffUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.full_name} ({u.email}){!u.passwordSet ? ' — Password pending' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Full Name {headModal.mode === 'CREATE' && <span className="text-rose-600">*</span>}
                  </label>
                  <input
                    type="text"
                    required={headModal.mode === 'CREATE'}
                    value={headModal.fullName}
                    onChange={(e) => setHeadModal((prev) => (prev ? { ...prev, fullName: e.target.value } : null))}
                    placeholder="e.g. Dr. Samuel Bekele"
                    className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Login Email {headModal.mode === 'CREATE' && <span className="text-rose-600">*</span>}
                  </label>
                  <input
                    type="email"
                    required={headModal.mode === 'CREATE'}
                    value={headModal.email}
                    onChange={(e) => setHeadModal((prev) => (prev ? { ...prev, email: e.target.value } : null))}
                    placeholder="head@organization.org"
                    className="w-full text-xs font-mono border border-slate-300 rounded-md px-3 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {headModal.mode === 'CREATE' ? (
                    <>
                      Initial Password <span className="text-rose-600">*</span>
                    </>
                  ) : (
                    'Set / Reset Password (optional — leave blank to keep current)'
                  )}
                </label>
                <input
                  type="password"
                  minLength={headModal.mode === 'CREATE' ? 8 : undefined}
                  required={headModal.mode === 'CREATE'}
                  value={headModal.password}
                  onChange={(e) => setHeadModal((prev) => (prev ? { ...prev, password: e.target.value } : null))}
                  placeholder={headModal.mode === 'CREATE' ? 'Minimum 8 characters' : 'Enter new password (min 8 chars)'}
                  className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                />
                {headModal.mode === 'ASSIGN' && headModal.userId && !headModal.dept.head_password_set && headModal.userId === headModal.dept.head_user_id && (
                  <p className="text-[11px] text-amber-700 mt-1">
                    This account currently has no login password set. Enter a password above to enable sign-in.
                  </p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-700">Assigned Roles</label>
                  <Link to="/rbac" className="text-[11px] font-medium text-blue-700 hover:underline">
                    Edit role permissions →
                  </Link>
                </div>
                <div className="border border-slate-200 rounded-md p-2.5 max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {roles.map((r) => {
                    const checked = headModal.roleIds.includes(r.id);
                    return (
                      <label key={r.id} className="flex items-center gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setHeadModal((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    roleIds: checked
                                      ? prev.roleIds.filter((id) => id !== r.id)
                                      : [...prev.roleIds, r.id],
                                  }
                                : null,
                            )
                          }
                        />
                        <span className="truncate">{r.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-start gap-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-2.5">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={headModal.exclusiveDepartment}
                  onChange={(e) =>
                    setHeadModal((prev) =>
                      prev ? { ...prev, exclusiveDepartment: e.target.checked } : null,
                    )
                  }
                />
                <span>
                  <span className="font-medium text-slate-900">Strictly isolate to this department only</span>
                  <span className="block text-[11px] text-slate-500">
                    Removes access to other departments so this Department Head can only view and manage {headModal.dept.name}.
                  </span>
                </span>
              </label>

              <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                {headModal.dept.head_user_id ? (
                  <button
                    type="button"
                    disabled={unassignHeadMutation.isPending}
                    onClick={() => unassignHeadMutation.mutate(headModal.dept.id)}
                    className="px-3 py-2 text-xs font-medium text-rose-700 border border-rose-200 rounded-md hover:bg-rose-50 disabled:opacity-60"
                  >
                    Unassign Head
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setHeadModal(null)}
                    className="px-3.5 py-2 text-xs font-medium border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saveHeadMutation.isPending}
                    className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-60"
                  >
                    {saveHeadMutation.isPending
                      ? 'Saving...'
                      : headModal.mode === 'CREATE'
                        ? 'Create & Assign Head'
                        : 'Save Department Head'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {deleteTarget.can_delete ? 'Delete Department' : 'Department Has Linked Records'}
              </h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="text-slate-400 hover:text-slate-700"
                aria-label="Close delete dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-600">
              {deleteTarget.can_delete ? (
                <p>
                  Are you sure you want to permanently delete{' '}
                  <span className="font-semibold text-slate-900">
                    {deleteTarget.name} ({deleteTarget.code})
                  </span>
                  ? This department has no linked requests, inventory records, or assigned users.
                </p>
              ) : (
                <>
                  <p>
                    <span className="font-semibold text-slate-900">
                      {deleteTarget.name} ({deleteTarget.code})
                    </span>{' '}
                    cannot be deleted because it is referenced by existing records. To preserve historical
                    integrity, set it to Inactive instead.
                  </p>
                  <div className="border border-slate-200 rounded-md bg-slate-50 divide-y divide-slate-200 font-mono tabular-nums">
                    {deleteTarget.stock_request_count > 0 && (
                      <div className="flex justify-between px-3 py-1.5">
                        <span className="font-sans text-slate-600">Stock item requests</span>
                        <span className="font-semibold text-slate-900">{deleteTarget.stock_request_count}</span>
                      </div>
                    )}
                    {deleteTarget.requisition_count > 0 && (
                      <div className="flex justify-between px-3 py-1.5">
                        <span className="font-sans text-slate-600">Department requisitions</span>
                        <span className="font-semibold text-slate-900">{deleteTarget.requisition_count}</span>
                      </div>
                    )}
                    {getInventoryTxnCount(deleteTarget) > 0 && (
                      <div className="flex justify-between px-3 py-1.5">
                        <span className="font-sans text-slate-600">Inventory & transaction records</span>
                        <span className="font-semibold text-slate-900">{getInventoryTxnCount(deleteTarget)}</span>
                      </div>
                    )}
                    {deleteTarget.assigned_user_count > 0 && (
                      <div className="flex justify-between px-3 py-1.5">
                        <span className="font-sans text-slate-600">Assigned users</span>
                        <span className="font-semibold text-slate-900">{deleteTarget.assigned_user_count}</span>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-1.5 text-xs font-medium border border-slate-300 text-slate-700 rounded-md hover:bg-white"
              >
                Cancel
              </button>
              {deleteTarget.can_delete ? (
                <button
                  type="button"
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate(deleteTarget.id)}
                  className="px-3.5 py-1.5 text-xs font-semibold bg-rose-700 text-white rounded-md hover:bg-rose-800 disabled:opacity-60"
                >
                  {deleteMutation.isPending ? 'Deleting...' : 'Delete Department'}
                </button>
              ) : (
                (deleteTarget.status || 'ACTIVE').toUpperCase() === 'ACTIVE' && (
                  <button
                    type="button"
                    disabled={toggleStatusMutation.isPending}
                    onClick={() => toggleStatusMutation.mutate(deleteTarget)}
                    className="px-3.5 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-60"
                  >
                    {toggleStatusMutation.isPending ? 'Updating...' : 'Set Inactive Instead'}
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
