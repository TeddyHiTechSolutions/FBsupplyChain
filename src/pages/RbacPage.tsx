import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardList,
  KeyRound,
  Lock,
  Minus,
  Plus,
  Save,
  Search,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';

interface PermissionModule {
  code: string;
  name: string;
  description: string;
}

interface PermissionAction {
  code: string;
  label: string;
}

interface RbacCatalog {
  modules: PermissionModule[];
  actions: PermissionAction[];
  totalPermissions: number;
}

interface RoleItem {
  id: string;
  code: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: string[];
  grantedCount: number;
  staffCount: number;
  createdAt?: string | null;
  updatedAt?: string | null;
}

interface StaffItem {
  id: string;
  email: string;
  full_name: string;
  role_code: string;
  is_super_admin: number;
  status: string;
  last_login_at: string | null;
  created_at: string;
  roles: Array<{ id: string; code: string; name: string }>;
  roleIds: string[];
  branchIds: string[];
  warehouseIds: string[];
  departmentIds?: string[];
  passwordSet?: boolean;
  headOfDepartments?: Array<{ id: string; code: string; name: string }>;
}

interface AuditLogItem {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  actor_name: string | null;
  details_json: string | null;
  created_at: string;
}

type TabKey = 'roles' | 'staff' | 'audit';

export function RbacPage() {
  const { user, orgSummary, can, refreshUser } = useAuth();
  const canCreateRole = can('roles:create', 'roles:manage');
  const canUpdateRole = can('roles:update', 'roles:manage');
  const canDeleteRole = can('roles:delete', 'roles:manage');
  const canCreateUser = can('users:create', 'users:manage', 'users:write');
  const canUpdateUser = can('users:update', 'users:manage', 'users:write');

  const [tab, setTab] = useState<TabKey>('roles');
  const [selectedRoleId, setSelectedRoleId] = useState<string>('');
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [draftPerms, setDraftPerms] = useState<Set<string>>(new Set());
  const [moduleFilter, setModuleFilter] = useState('');
  const [staffSearch, setStaffSearch] = useState('');
  const [auditFilter, setAuditFilter] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modals
  const [showCreateRole, setShowCreateRole] = useState(false);
  const [newRoleForm, setNewRoleForm] = useState({ code: '', name: '', description: '' });
  const [newRolePerms, setNewRolePerms] = useState<Set<string>>(new Set(['dashboard:read']));
  const [newRoleModFilter, setNewRoleModFilter] = useState('');
  const [showReviewSave, setShowReviewSave] = useState(false);
  const [viewRoleStaffId, setViewRoleStaffId] = useState<string | null>(null);
  const [deleteRoleTarget, setDeleteRoleTarget] = useState<RoleItem | null>(null);
  const [confirmCascadeDelete, setConfirmCascadeDelete] = useState(false);
  const [assigningUser, setAssigningUser] = useState<StaffItem | null>(null);
  const [assignForm, setAssignForm] = useState<{
    roleIds: string[];
    branchIds: string[];
    warehouseIds: string[];
    departmentIds: string[];
  }>({
    roleIds: [],
    branchIds: [],
    warehouseIds: [],
    departmentIds: [],
  });
  const [resetPasswordInput, setResetPasswordInput] = useState('');
  const [showAddStaff, setShowAddStaff] = useState(false);
  const [newStaffForm, setNewStaffForm] = useState({
    fullName: '',
    email: '',
    password: '',
    roleIds: [] as string[],
    branchIds: [] as string[],
    warehouseIds: [] as string[],
    departmentIds: [] as string[],
  });

  const { data: catalog } = useQuery({
    queryKey: ['rbac-catalog'],
    queryFn: () => apiRequest<RbacCatalog>('/api/rbac/catalog'),
  });

  const { data: rolesData, refetch: refetchRoles } = useQuery({
    queryKey: ['rbac-roles'],
    queryFn: () => apiRequest<{ roles: RoleItem[] }>('/api/rbac/roles'),
  });

  const { data: staffData, refetch: refetchStaff } = useQuery({
    queryKey: ['rbac-users'],
    queryFn: () => apiRequest<{ users: StaffItem[] }>('/api/rbac/users'),
  });

  const { data: auditData, refetch: refetchAudit } = useQuery({
    queryKey: ['rbac-audit'],
    queryFn: () => apiRequest<{ logs: AuditLogItem[] }>('/api/rbac/audit-logs'),
    enabled: tab === 'audit',
  });

  const { data: roleStaffData } = useQuery({
    queryKey: ['rbac-role-staff', viewRoleStaffId],
    queryFn: () => apiRequest<{ role: { id: string; name: string }; staff: Array<{ id: string; full_name: string; email: string; status: string }> }>(`/api/rbac/roles/${viewRoleStaffId}/users`),
    enabled: Boolean(viewRoleStaffId),
  });

  const { data: deleteTargetStaffData, isLoading: deleteTargetStaffLoading } = useQuery({
    queryKey: ['rbac-delete-role-staff', deleteRoleTarget?.id],
    queryFn: () =>
      apiRequest<{ role: { id: string; name: string; code: string }; staff: Array<{ id: string; full_name: string; email: string; status: string; is_super_admin: number }> }>(
        `/api/rbac/roles/${deleteRoleTarget!.id}/users`,
      ),
    enabled: Boolean(deleteRoleTarget?.id),
    staleTime: 0,
  });

  const roles = rolesData?.roles || [];
  const selectedRole = roles.find((r) => r.id === selectedRoleId) || null;
  const allGranularCodes = useMemo(() => {
    const list: string[] = [];
    for (const m of catalog?.modules || []) {
      for (const a of catalog?.actions || []) {
        list.push(`${m.code}:${a.code}`);
      }
    }
    return list;
  }, [catalog]);
  const granularSet = useMemo(() => new Set(allGranularCodes), [allGranularCodes]);

  useEffect(() => {
    if (!selectedRoleId && roles.length > 0) {
      setSelectedRoleId(roles[0].id);
    }
  }, [roles, selectedRoleId]);

  useEffect(() => {
    if (!selectedRole) return;
    setRoleName(selectedRole.name);
    setRoleDesc(selectedRole.description || '');
    const filtered = selectedRole.permissions.filter((p) => granularSet.size === 0 || granularSet.has(p));
    setDraftPerms(new Set(selectedRole.code === 'SUPER_ADMIN' ? allGranularCodes : filtered));
  }, [selectedRole?.id, selectedRole?.updatedAt, allGranularCodes, granularSet]);

  const originalPerms = useMemo(() => {
    if (!selectedRole) return new Set<string>();
    if (selectedRole.code === 'SUPER_ADMIN') return new Set(allGranularCodes);
    return new Set(selectedRole.permissions.filter((p) => granularSet.has(p)));
  }, [selectedRole, allGranularCodes, granularSet]);

  const diff = useMemo(() => {
    const added: string[] = [];
    const removed: string[] = [];
    for (const code of draftPerms) {
      if (!originalPerms.has(code)) added.push(code);
    }
    for (const code of originalPerms) {
      if (!draftPerms.has(code)) removed.push(code);
    }
    const metaChanged = selectedRole ? roleName.trim() !== selectedRole.name || roleDesc.trim() !== (selectedRole.description || '') : false;
    return { added, removed, metaChanged, hasChanges: added.length > 0 || removed.length > 0 || metaChanged };
  }, [draftPerms, originalPerms, selectedRole, roleName, roleDesc]);

  const isLockedRole = selectedRole?.code === 'SUPER_ADMIN';
  const canEditSelected = canUpdateRole && !isLockedRole && Boolean(selectedRole);

  const togglePerm = (code: string) => {
    if (!canEditSelected) return;
    setDraftPerms((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const toggleModuleAll = (moduleCode: string, grant: boolean) => {
    if (!canEditSelected) return;
    setDraftPerms((prev) => {
      const next = new Set(prev);
      for (const act of catalog?.actions || []) {
        const key = `${moduleCode}:${act.code}`;
        if (grant) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };

  const toggleActionAll = (actionCode: string, grant: boolean) => {
    if (!canEditSelected) return;
    setDraftPerms((prev) => {
      const next = new Set(prev);
      for (const mod of catalog?.modules || []) {
        const key = `${mod.code}:${actionCode}`;
        if (grant) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };

  const createRoleMutation = useMutation({
    mutationFn: () =>
      apiRequest<RoleItem>('/api/rbac/roles', {
        method: 'POST',
        body: {
          code: newRoleForm.code.trim().toUpperCase(),
          name: newRoleForm.name.trim(),
          description: newRoleForm.description.trim(),
          permissions: Array.from(newRolePerms),
        },
      }),
    onSuccess: async (created) => {
      setShowCreateRole(false);
      setNewRoleForm({ code: '', name: '', description: '' });
      setNewRolePerms(new Set(['dashboard:read']));
      setNewRoleModFilter('');
      setFeedback({
        type: 'success',
        message: `Role "${created.name}" created with ${created.grantedCount} assigned permission(s).`,
      });
      await Promise.all([refetchRoles(), tab === 'audit' ? refetchAudit() : Promise.resolve()]);
      setSelectedRoleId(created.id);
    },
    onError: (err: Error) => setFeedback({ type: 'error', message: err.message }),
  });

  const saveRoleMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ affectedUserCount?: number }>(`/api/rbac/roles/${selectedRole!.id}`, {
        method: 'PUT',
        body: {
          name: roleName.trim(),
          description: roleDesc.trim(),
          permissions: Array.from(draftPerms),
        },
      }),
    onSuccess: async (result) => {
      setShowReviewSave(false);
      const count = result?.affectedUserCount ?? selectedRole?.staffCount ?? 0;
      setFeedback({
        type: 'success',
        message:
          count > 0
            ? `Saved "${roleName.trim()}". Updated permissions apply immediately to ${count} assigned user(s) without re-login.`
            : `Saved "${roleName.trim()}". Changes apply immediately whenever users are assigned.`,
      });
      await Promise.all([refetchRoles(), refreshUser(), tab === 'audit' ? refetchAudit() : Promise.resolve()]);
    },
    onError: (err: Error) => {
      setShowReviewSave(false);
      setFeedback({ type: 'error', message: err.message });
    },
  });

  const deleteRoleMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest<{ ok: boolean; name: string; deletedUserCount: number }>(`/api/rbac/roles/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: async (result) => {
      setDeleteRoleTarget(null);
      setConfirmCascadeDelete(false);
      setFeedback({
        type: 'success',
        message:
          result.deletedUserCount > 0
            ? `Deleted role "${result.name}" and automatically removed ${result.deletedUserCount} assigned user account(s).`
            : `Deleted role "${result.name}".`,
      });
      setSelectedRoleId('');
      await Promise.all([refetchRoles(), refetchStaff(), tab === 'audit' ? refetchAudit() : Promise.resolve()]);
    },
    onError: (err: Error) => {
      setDeleteRoleTarget(null);
      setConfirmCascadeDelete(false);
      setFeedback({ type: 'error', message: err.message });
    },
  });

  const assignRolesMutation = useMutation({
    mutationFn: async () => {
      await apiRequest(`/api/rbac/users/${assigningUser!.id}/roles`, {
        method: 'PUT',
        body: assignForm,
      });
      if (resetPasswordInput.trim().length > 0) {
        await apiRequest(`/api/rbac/users/${assigningUser!.id}/password`, {
          method: 'PUT',
          body: { password: resetPasswordInput },
        });
      }
    },
    onSuccess: async () => {
      setFeedback({
        type: 'success',
        message: resetPasswordInput.trim()
          ? `Updated role assignments and reset password for ${assigningUser?.full_name}.`
          : `Updated role assignments for ${assigningUser?.full_name}.`,
      });
      setAssigningUser(null);
      setResetPasswordInput('');
      await Promise.all([refetchStaff(), refetchRoles(), refreshUser()]);
    },
    onError: (err: Error) => setFeedback({ type: 'error', message: err.message }),
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'ACTIVE' | 'INACTIVE' }) =>
      apiRequest(`/api/rbac/users/${id}/status`, { method: 'PUT', body: { status } }),
    onSuccess: async () => {
      await refetchStaff();
      setFeedback({ type: 'success', message: 'Staff account status updated.' });
    },
    onError: (err: Error) => setFeedback({ type: 'error', message: err.message }),
  });

  const addStaffMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/auth/users', {
        method: 'POST',
        body: newStaffForm,
      }),
    onSuccess: async () => {
      setShowAddStaff(false);
      setNewStaffForm({ fullName: '', email: '', password: '', roleIds: [], branchIds: [], warehouseIds: [], departmentIds: [] });
      setFeedback({ type: 'success', message: 'New staff member provisioned with assigned roles.' });
      await Promise.all([refetchStaff(), refetchRoles()]);
    },
    onError: (err: Error) => setFeedback({ type: 'error', message: err.message }),
  });

  const filteredModules = (catalog?.modules || []).filter(
    (m) => !moduleFilter || m.name.toLowerCase().includes(moduleFilter.toLowerCase()) || m.code.includes(moduleFilter.toLowerCase()),
  );

  const filteredStaff = (staffData?.users || []).filter(
    (u) =>
      !staffSearch ||
      u.full_name.toLowerCase().includes(staffSearch.toLowerCase()) ||
      u.email.toLowerCase().includes(staffSearch.toLowerCase()) ||
      u.roles.some((r) => r.name.toLowerCase().includes(staffSearch.toLowerCase())),
  );

  const filteredLogs = (auditData?.logs || []).filter(
    (l) => !auditFilter || l.action.toLowerCase().includes(auditFilter.toLowerCase()) || (l.actor_name || '').toLowerCase().includes(auditFilter.toLowerCase()),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-blue-700" />
            Role-Based Access Control (RBAC)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage roles, {catalog?.modules.length || 17}-module × {catalog?.actions.length || 12}-action permissions, multi-role staff assignments, and audit logs.
          </p>
        </div>
        <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-md p-1 self-start">
          {[
            { key: 'roles', label: 'Roles & Permissions', icon: Shield },
            { key: 'staff', label: 'Staff Assignments', icon: Users },
            { key: 'audit', label: 'Audit Trail', icon: ClipboardList },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setTab(t.key as TabKey);
                  setFeedback(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  tab === t.key ? 'bg-[#0F1E36] text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-2.5 p-3 rounded-md border text-xs ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="flex-1">{feedback.message}</span>
          <button type="button" onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: ROLES & PERMISSION MATRIX */}
      {tab === 'roles' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Roles List */}
          <div className="xl:col-span-3 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <span className="text-xs font-semibold text-slate-900">Roles ({roles.length})</span>
              {canCreateRole && (
                <button
                  type="button"
                  onClick={() => {
                    setNewRoleForm({ code: '', name: '', description: '' });
                    setNewRolePerms(new Set(['dashboard:read']));
                    setNewRoleModFilter('');
                    setShowCreateRole(true);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-blue-700 text-white rounded hover:bg-blue-800"
                >
                  <Plus className="w-3 h-3" />
                  New Role
                </button>
              )}
            </div>
            <div className="divide-y divide-slate-100 max-h-[680px] overflow-y-auto">
              {roles.map((role) => {
                const active = role.id === selectedRoleId;
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => {
                      setSelectedRoleId(role.id);
                      setFeedback(null);
                    }}
                    className={`w-full text-left px-4 py-3 transition-colors ${
                      active ? 'bg-blue-50 border-l-4 border-l-blue-700' : 'hover:bg-slate-50 border-l-4 border-l-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-xs font-semibold truncate ${active ? 'text-blue-900' : 'text-slate-900'}`}>
                        {role.name}
                      </span>
                      {role.isSystem && (
                        <Lock className="w-3 h-3 text-slate-400 shrink-0" aria-label="System role" />
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1">
                      <span className="font-mono truncate">{role.code}</span>
                      <span className="tabular-nums shrink-0">{role.staffCount} staff · {role.grantedCount} perms</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Matrix Editor */}
          <div className="xl:col-span-9 bg-white border border-slate-200 rounded-lg overflow-hidden">
            {selectedRole ? (
              <>
                <div className="p-4 sm:p-5 border-b border-slate-200 space-y-4">
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                    <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">Role Name</label>
                        <input
                          type="text"
                          value={roleName}
                          disabled={!canEditSelected}
                          onChange={(e) => setRoleName(e.target.value)}
                          className="w-full text-xs font-semibold border border-slate-300 rounded-md px-3 py-1.5 disabled:bg-slate-50"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">Role Code</label>
                        <input
                          type="text"
                          value={selectedRole.code}
                          disabled
                          className="w-full text-xs font-mono border border-slate-200 bg-slate-50 text-slate-600 rounded-md px-3 py-1.5"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">Description</label>
                        <input
                          type="text"
                          value={roleDesc}
                          disabled={!canEditSelected}
                          onChange={(e) => setRoleDesc(e.target.value)}
                          placeholder="Describe the responsibilities of this role"
                          className="w-full text-xs border border-slate-300 rounded-md px-3 py-1.5 disabled:bg-slate-50"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setViewRoleStaffId(selectedRole.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50"
                      >
                        <Users className="w-3.5 h-3.5" />
                        Staff ({selectedRole.staffCount})
                      </button>
                      {canDeleteRole && !selectedRole.isSystem && (
                        <button
                          type="button"
                          disabled={deleteRoleMutation.isPending}
                          title={
                            selectedRole.staffCount > 0
                              ? `Delete role and its ${selectedRole.staffCount} assigned user(s)`
                              : 'Delete role'
                          }
                          onClick={() => {
                            setConfirmCascadeDelete(false);
                            setDeleteRoleTarget(selectedRole);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-rose-200 text-rose-700 rounded-md hover:bg-rose-50 disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      )}
                    </div>
                  </div>

                  {isLockedRole && (
                    <div className="flex items-center gap-2 text-xs text-blue-900 bg-blue-50 border border-blue-200 rounded-md px-3 py-2">
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      Super Administrator holds permanent unrestricted access across all modules and cannot be locked out.
                    </div>
                  )}

                  {/* Toolbar */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
                    <div className="relative w-full sm:w-64">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                      <input
                        type="text"
                        value={moduleFilter}
                        onChange={(e) => setModuleFilter(e.target.value)}
                        placeholder="Filter modules..."
                        className="w-full text-xs border border-slate-300 rounded-md pl-8 pr-3 py-1.5"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-slate-600 tabular-nums mr-1">
                        <span className="font-semibold text-emerald-700">{draftPerms.size}</span> / {allGranularCodes.length} granted
                      </span>
                      {canEditSelected && (
                        <>
                          <button
                            type="button"
                            onClick={() => setDraftPerms(new Set(allGranularCodes))}
                            className="px-2.5 py-1 text-[11px] font-medium border border-emerald-300 bg-emerald-50 text-emerald-800 rounded hover:bg-emerald-100"
                          >
                            Grant All
                          </button>
                          <button
                            type="button"
                            onClick={() => setDraftPerms(new Set())}
                            className="px-2.5 py-1 text-[11px] font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50"
                          >
                            Deny All
                          </button>
                          <button
                            type="button"
                            disabled={!diff.hasChanges}
                            onClick={() => setShowReviewSave(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-700 text-white rounded hover:bg-blue-800 disabled:opacity-40"
                          >
                            <Save className="w-3.5 h-3.5" />
                            Review & Save
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Permission Matrix Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200">
                        <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2.5 text-left font-semibold text-slate-700 border-r border-slate-200 min-w-[200px]">
                          Module
                        </th>
                        <th className="px-2 py-2 text-center font-semibold text-slate-500 border-r border-slate-200 whitespace-nowrap">
                          Row
                        </th>
                        {(catalog?.actions || []).map((act) => {
                          const allOn = (catalog?.modules || []).every((m) => draftPerms.has(`${m.code}:${act.code}`));
                          return (
                            <th key={act.code} className="px-1.5 py-2 text-center font-medium text-slate-700 border-r border-slate-100 last:border-r-0 min-w-[68px]">
                              <div className="leading-tight">{act.label}</div>
                              {canEditSelected && (
                                <button
                                  type="button"
                                  onClick={() => toggleActionAll(act.code, !allOn)}
                                  className="mt-1 text-[10px] font-medium text-blue-700 hover:underline"
                                >
                                  {allOn ? 'None' : 'All'}
                                </button>
                              )}
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredModules.map((mod) => {
                        const modCount = (catalog?.actions || []).filter((a) => draftPerms.has(`${mod.code}:${a.code}`)).length;
                        const allModOn = modCount === (catalog?.actions.length || 12);
                        return (
                          <tr key={mod.code} className="hover:bg-slate-50/70">
                            <td className="sticky left-0 z-10 bg-white px-3 py-2.5 border-r border-slate-200">
                              <div className="font-semibold text-slate-900">{mod.name}</div>
                              <div className="text-[10px] text-slate-500 tabular-nums">{modCount}/{catalog?.actions.length || 12} granted</div>
                            </td>
                            <td className="px-2 py-2 text-center border-r border-slate-200">
                              {canEditSelected ? (
                                <button
                                  type="button"
                                  onClick={() => toggleModuleAll(mod.code, !allModOn)}
                                  className="px-1.5 py-0.5 text-[10px] font-medium rounded border border-slate-300 text-slate-600 hover:bg-slate-100"
                                >
                                  {allModOn ? 'Off' : 'All'}
                                </button>
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                            {(catalog?.actions || []).map((act) => {
                              const code = `${mod.code}:${act.code}`;
                              const granted = draftPerms.has(code);
                              return (
                                <td key={code} className="px-1.5 py-2 text-center border-r border-slate-100 last:border-r-0">
                                  <button
                                    type="button"
                                    disabled={!canEditSelected}
                                    onClick={() => togglePerm(code)}
                                    aria-label={`${mod.name} ${act.label}: ${granted ? 'Granted' : 'Denied'}`}
                                    className={`w-6 h-6 rounded inline-flex items-center justify-center border transition-colors ${
                                      granted
                                        ? 'bg-emerald-600 border-emerald-700 text-white hover:bg-emerald-700'
                                        : 'bg-slate-50 border-slate-200 text-slate-300 hover:border-slate-400'
                                    } disabled:cursor-default`}
                                  >
                                    {granted ? <Check className="w-3.5 h-3.5" /> : <Minus className="w-3 h-3" />}
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {diff.hasChanges && canEditSelected && (
                  <div className="px-5 py-3 bg-amber-50 border-t border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-amber-900 font-medium">
                      Unsaved changes: <span className="text-emerald-700">+{diff.added.length} granted</span>,{' '}
                      <span className="text-rose-700">−{diff.removed.length} denied</span>
                      {diff.metaChanged ? ' · Role details updated' : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setRoleName(selectedRole.name);
                          setRoleDesc(selectedRole.description || '');
                          setDraftPerms(new Set(originalPerms));
                        }}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                      >
                        Discard
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowReviewSave(true)}
                        className="px-3 py-1 text-xs font-semibold bg-blue-700 text-white rounded hover:bg-blue-800"
                      >
                        Review & Save
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="p-10 text-center text-sm text-slate-500">Select a role to configure permissions.</div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: STAFF ROLE ASSIGNMENTS */}
      {tab === 'staff' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={staffSearch}
                onChange={(e) => setStaffSearch(e.target.value)}
                placeholder="Search staff by name, email, or role..."
                className="w-full text-xs border border-slate-300 rounded-md pl-8 pr-3 py-2"
              />
            </div>
            {canCreateUser && (
              <button
                type="button"
                onClick={() => {
                  setNewStaffForm({
                    fullName: '',
                    email: '',
                    password: '',
                    roleIds: roles[1] ? [roles[1].id] : roles[0] ? [roles[0].id] : [],
                    branchIds: orgSummary?.branches.map((b) => b.id) || [],
                    warehouseIds: orgSummary?.warehouses.map((w) => w.id) || [],
                    departmentIds: [],
                  });
                  setShowAddStaff(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Add Staff Member
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold">Staff Member</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Assigned Roles</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Scopes</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStaff.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                        <span>{s.full_name}</span>
                        {s.passwordSet === false && (
                          <span className="text-[10px] font-semibold text-amber-700">· Password pending</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">{s.email}</div>
                      {s.headOfDepartments && s.headOfDepartments.length > 0 && (
                        <div className="text-[10px] font-medium text-blue-700 mt-0.5">
                          Head of: {s.headOfDepartments.map((d) => d.name).join(', ')}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {s.roles.map((r) => (
                          <span
                            key={r.id}
                            className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                              r.code === 'SUPER_ADMIN'
                                ? 'bg-blue-50 text-blue-800 border-blue-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {r.name}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[11px] text-slate-600 tabular-nums">
                      {s.is_super_admin
                        ? 'All Branches, Stores & Depts'
                        : `${s.branchIds.length} branch · ${s.warehouseIds.length} store · ${(s.departmentIds?.length || 0) > 0 ? `${s.departmentIds!.length} dept` : 'role default'}`}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                          s.status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                      {canUpdateUser && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setAssigningUser(s);
                              setResetPasswordInput('');
                              setAssignForm({
                                roleIds: s.roleIds,
                                branchIds: s.branchIds,
                                warehouseIds: s.warehouseIds,
                                departmentIds: s.departmentIds || [],
                              });
                            }}
                            className="px-2.5 py-1 text-[11px] font-medium border border-slate-300 rounded text-slate-700 hover:bg-slate-50"
                          >
                            Manage Roles
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              statusMutation.mutate({
                                id: s.id,
                                status: s.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                              })
                            }
                            className="px-2.5 py-1 text-[11px] font-medium border border-slate-200 rounded text-slate-600 hover:bg-slate-50"
                          >
                            {s.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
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
      )}

      {/* TAB 3: AUDIT TRAIL */}
      {tab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={auditFilter}
                onChange={(e) => setAuditFilter(e.target.value)}
                placeholder="Filter by action or actor..."
                className="w-full text-xs border border-slate-300 rounded-md pl-8 pr-3 py-2"
              />
            </div>
            <button
              type="button"
              onClick={() => void refetchAudit()}
              className="text-xs font-medium text-blue-700 hover:underline"
            >
              Refresh Log
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold">Timestamp</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Action</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Actor</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/50">
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                      {log.created_at.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-slate-800 whitespace-nowrap">{log.action}</td>
                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{log.actor_name || 'System'}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 max-w-md truncate">
                      {log.details_json || `${log.entity_type} ${log.entity_id || ''}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: Create New Role with Initial Permissions */}
      {showCreateRole && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 max-w-3xl w-full p-5 space-y-4 shadow-xl max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Create Custom Role</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Define the role identity and assign its initial module permissions.
                </p>
              </div>
              <button type="button" onClick={() => setShowCreateRole(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 shrink-0">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Role Code (uppercase)</label>
                <input
                  type="text"
                  value={newRoleForm.code}
                  onChange={(e) => setNewRoleForm({ ...newRoleForm, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '') })}
                  placeholder="SENIOR_OPTICIAN"
                  className="w-full text-xs font-mono border border-slate-300 rounded-md px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Role Name</label>
                <input
                  type="text"
                  value={newRoleForm.name}
                  onChange={(e) => setNewRoleForm({ ...newRoleForm, name: e.target.value })}
                  placeholder="Senior Optician"
                  className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
                <input
                  type="text"
                  value={newRoleForm.description}
                  onChange={(e) => setNewRoleForm({ ...newRoleForm, description: e.target.value })}
                  placeholder="Access scope and duties"
                  className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                />
              </div>
            </div>

            <div className="flex flex-col flex-1 min-h-0 border border-slate-200 rounded-md overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-800">Assign Initial Permissions</span>
                  <span className="text-[11px] text-emerald-700 font-semibold tabular-nums">
                    {newRolePerms.size} selected
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newRoleModFilter}
                    onChange={(e) => setNewRoleModFilter(e.target.value)}
                    placeholder="Filter modules..."
                    className="text-[11px] border border-slate-300 rounded px-2 py-1 w-40 bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const allowed = allGranularCodes.filter((code) => user?.isSuperAdmin || can(code));
                      setNewRolePerms(new Set(allowed));
                    }}
                    className="px-2 py-1 text-[11px] font-medium border border-emerald-300 bg-emerald-50 text-emerald-800 rounded hover:bg-emerald-100"
                  >
                    Grant All
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewRolePerms(new Set())}
                    className="px-2 py-1 text-[11px] font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50"
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="overflow-y-auto divide-y divide-slate-100 max-h-72">
                {(catalog?.modules || [])
                  .filter(
                    (m) =>
                      !newRoleModFilter ||
                      m.name.toLowerCase().includes(newRoleModFilter.toLowerCase()) ||
                      m.code.includes(newRoleModFilter.toLowerCase()),
                  )
                  .map((mod) => {
                    const availActions = (catalog?.actions || []).filter(
                      (a) => user?.isSuperAdmin || can(`${mod.code}:${a.code}`),
                    );
                    const modSelectedCount = availActions.filter((a) =>
                      newRolePerms.has(`${mod.code}:${a.code}`),
                    ).length;
                    const allModChecked = availActions.length > 0 && modSelectedCount === availActions.length;
                    return (
                      <div key={mod.code} className="px-3 py-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="text-xs font-semibold text-slate-900">{mod.name}</span>
                            <span className="ml-2 text-[10px] text-slate-500 tabular-nums">
                              {modSelectedCount}/{availActions.length}
                            </span>
                          </div>
                          {availActions.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setNewRolePerms((prev) => {
                                  const next = new Set(prev);
                                  for (const a of availActions) {
                                    const code = `${mod.code}:${a.code}`;
                                    if (allModChecked) next.delete(code);
                                    else next.add(code);
                                  }
                                  return next;
                                })
                              }
                              className="text-[10px] font-medium text-blue-700 hover:underline"
                            >
                              {allModChecked ? 'Clear module' : 'Select all'}
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {availActions.map((act) => {
                            const code = `${mod.code}:${act.code}`;
                            const checked = newRolePerms.has(code);
                            return (
                              <label
                                key={code}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] cursor-pointer transition-colors ${
                                  checked
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900 font-medium'
                                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setNewRolePerms((prev) => {
                                      const next = new Set(prev);
                                      if (checked) next.delete(code);
                                      else next.add(code);
                                      return next;
                                    })
                                  }
                                  className="w-3 h-3 accent-emerald-600"
                                />
                                <span>{act.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 shrink-0 pt-1">
              <span className="text-[11px] text-slate-500">
                You can refine permissions anytime in the matrix editor.
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateRole(false)}
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={createRoleMutation.isPending || newRoleForm.code.length < 2 || newRoleForm.name.length < 2}
                  onClick={() => createRoleMutation.mutate()}
                  className="px-4 py-1.5 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50"
                >
                  {createRoleMutation.isPending ? 'Creating...' : `Create Role (${newRolePerms.size} perms)`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Delete Role & Assigned Users Confirmation */}
      {deleteRoleTarget && (() => {
        const affectedStaff = deleteTargetStaffData?.staff || [];
        const includesSelf = affectedStaff.some((st) => st.id === user?.userId);
        const canConfirmDelete =
          !deleteTargetStaffLoading &&
          !includesSelf &&
          !deleteRoleMutation.isPending &&
          (affectedStaff.length === 0 || confirmCascadeDelete);
        return (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <div className="bg-white rounded-lg border border-slate-200 max-w-lg w-full p-5 space-y-4 shadow-xl">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <div className="p-2 rounded-md bg-rose-50 text-rose-700 shrink-0">
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Delete Role & Assigned Users?</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Role: <span className="font-semibold text-slate-900">{deleteRoleTarget.name}</span>{' '}
                      (<span className="font-mono">{deleteRoleTarget.code}</span>)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDeleteRoleTarget(null);
                    setConfirmCascadeDelete(false);
                  }}
                >
                  <X className="w-4 h-4 text-slate-500" />
                </button>
              </div>

              {deleteTargetStaffLoading ? (
                <div className="py-6 text-center text-xs text-slate-500">Checking assigned users...</div>
              ) : includesSelf ? (
                <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  You cannot delete this role because your own active account is currently assigned to it. Reassign yourself to another role first.
                </div>
              ) : affectedStaff.length === 0 ? (
                <p className="text-xs text-slate-600">
                  No staff accounts are currently assigned to this role. Deleting it will permanently remove the role and its permission assignments inside a single database transaction.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-900">
                    <strong>Warning:</strong> Deleting this role will also <strong>permanently delete {affectedStaff.length} assigned user account(s)</strong>, revoke their active sessions, and remove their branch, warehouse, and department access assignments in a single atomic transaction.
                  </div>
                  <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-44 overflow-y-auto">
                    {affectedStaff.map((st) => (
                      <div key={st.id} className="px-3 py-2 flex items-center justify-between text-xs">
                        <div>
                          <div className="font-semibold text-slate-900">{st.full_name}</div>
                          <div className="text-[11px] text-slate-500">{st.email}</div>
                        </div>
                        <span className="text-[10px] font-medium text-rose-700">Will be deleted</span>
                      </div>
                    ))}
                  </div>
                  <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={confirmCascadeDelete}
                      onChange={(e) => setConfirmCascadeDelete(e.target.checked)}
                      className="mt-0.5 accent-rose-600"
                    />
                    <span>
                      I understand that deleting <strong>{deleteRoleTarget.name}</strong> will permanently delete{' '}
                      {affectedStaff.length} assigned user account(s).
                    </span>
                  </label>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setDeleteRoleTarget(null);
                    setConfirmCascadeDelete(false);
                  }}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!canConfirmDelete}
                  onClick={() => deleteRoleMutation.mutate(deleteRoleTarget.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-rose-600 text-white rounded-md hover:bg-rose-700 disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {deleteRoleMutation.isPending
                    ? 'Deleting...'
                    : affectedStaff.length > 0
                      ? `Delete Role & ${affectedStaff.length} User${affectedStaff.length === 1 ? '' : 's'}`
                      : 'Delete Role'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: Review Permission Summary Before Saving */}
      {showReviewSave && selectedRole && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 max-w-lg w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Confirm Permission Changes</h3>
              <button type="button" onClick={() => setShowReviewSave(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Review the permission summary for <span className="font-semibold text-slate-900">{roleName}</span> before saving. Updates apply immediately to all assigned staff.
            </p>
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                <div className="text-lg font-bold text-slate-900 tabular-nums">{draftPerms.size}</div>
                <div className="text-[11px] text-slate-500">Total Granted</div>
              </div>
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded">
                <div className="text-lg font-bold text-emerald-700 tabular-nums">+{diff.added.length}</div>
                <div className="text-[11px] text-emerald-700">Newly Granted</div>
              </div>
              <div className="p-3 bg-rose-50 border border-rose-200 rounded">
                <div className="text-lg font-bold text-rose-700 tabular-nums">−{diff.removed.length}</div>
                <div className="text-[11px] text-rose-700">Revoked</div>
              </div>
            </div>
            {(diff.added.length > 0 || diff.removed.length > 0) && (
              <div className="max-h-44 overflow-y-auto border border-slate-200 rounded p-2.5 space-y-1 text-[11px] font-mono">
                {diff.added.map((c) => (
                  <div key={c} className="text-emerald-700">+ {c}</div>
                ))}
                {diff.removed.map((c) => (
                  <div key={c} className="text-rose-700">− {c}</div>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowReviewSave(false)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md"
              >
                Back
              </button>
              <button
                type="button"
                disabled={saveRoleMutation.isPending}
                onClick={() => saveRoleMutation.mutate()}
                className="px-4 py-1.5 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50"
              >
                {saveRoleMutation.isPending ? 'Saving...' : 'Confirm & Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: View Staff Assigned to Role */}
      {viewRoleStaffId && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Staff in {roleStaffData?.role.name || 'Role'}
              </h3>
              <button type="button" onClick={() => setViewRoleStaffId(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {(roleStaffData?.staff || []).length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No staff members assigned to this role.</p>
              ) : (
                roleStaffData?.staff.map((st) => (
                  <div key={st.id} className="py-2.5 flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold text-slate-900">{st.full_name}</div>
                      <div className="text-[11px] text-slate-500">{st.email}</div>
                    </div>
                    <span className="text-[11px] font-medium text-slate-600">{st.status}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Assign Multiple Roles to Staff */}
      {assigningUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 max-w-lg w-full p-5 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Manage Roles & Access</h3>
                <p className="text-[11px] text-slate-500">{assigningUser.full_name} · {assigningUser.email}</p>
              </div>
              <button type="button" onClick={() => setAssigningUser(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700">Assigned Roles (select one or more)</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto border border-slate-200 rounded p-2">
                {roles.map((r) => {
                  const checked = assignForm.roleIds.includes(r.id);
                  const disabledSuper = r.code === 'SUPER_ADMIN' && !user?.isSuperAdmin;
                  return (
                    <label
                      key={r.id}
                      className={`flex items-start gap-2 p-2 rounded text-xs cursor-pointer ${
                        checked ? 'bg-blue-50 text-blue-900' : 'hover:bg-slate-50 text-slate-700'
                      } ${disabledSuper ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabledSuper}
                        onChange={() =>
                          setAssignForm((prev) => ({
                            ...prev,
                            roleIds: checked ? prev.roleIds.filter((id) => id !== r.id) : [...prev.roleIds, r.id],
                          }))
                        }
                        className="mt-0.5"
                      />
                      <span className="font-medium leading-tight">{r.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-1">Facility Branch</div>
                {orgSummary?.branches && orgSummary.branches.length > 1 ? (
                  <div className="border border-slate-200 rounded p-2 max-h-32 overflow-y-auto space-y-1">
                    {orgSummary.branches.map((b) => {
                      const checked = assignForm.branchIds.includes(b.id);
                      return (
                        <label key={b.id} className="flex items-center gap-2 text-xs text-slate-700">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setAssignForm((prev) => ({
                                ...prev,
                                branchIds: checked ? prev.branchIds.filter((id) => id !== b.id) : [...prev.branchIds, b.id],
                              }))
                            }
                          />
                          <span className="truncate">{b.name}</span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded p-2 text-xs text-slate-700 bg-slate-50 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                    <span className="font-medium truncate">{orgSummary?.branches[0]?.name || 'Mekelle Main Branch'} (Assigned)</span>
                  </div>
                )}
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-1">Warehouses</div>
                <div className="border border-slate-200 rounded p-2 max-h-32 overflow-y-auto space-y-1">
                  {orgSummary?.warehouses.map((w) => {
                    const checked = assignForm.warehouseIds.includes(w.id);
                    return (
                      <label key={w.id} className="flex items-center gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setAssignForm((prev) => ({
                              ...prev,
                              warehouseIds: checked ? prev.warehouseIds.filter((id) => id !== w.id) : [...prev.warehouseIds, w.id],
                            }))
                          }
                        />
                        <span className="truncate">{w.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-1">Departments (Isolation Scope)</div>
                <div className="border border-slate-200 rounded p-2 max-h-32 overflow-y-auto space-y-1">
                  {orgSummary?.departments.map((d) => {
                    const checked = assignForm.departmentIds.includes(d.id);
                    return (
                      <label key={d.id} className="flex items-center gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setAssignForm((prev) => ({
                              ...prev,
                              departmentIds: checked
                                ? prev.departmentIds.filter((id) => id !== d.id)
                                : [...prev.departmentIds, d.id],
                            }))
                          }
                        />
                        <span className="truncate">{d.name}</span>
                      </label>
                    );
                  })}
                </div>
                <p className="text-[10px] text-slate-500 mt-1">
                  When checked, user is strictly restricted to selected department(s). Leave unchecked for Store/Finance oversight roles.
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Set / Reset Login Password (optional)
              </label>
              <input
                type="password"
                value={resetPasswordInput}
                onChange={(e) => setResetPasswordInput(e.target.value)}
                placeholder="Enter new password (min 8 chars) or leave blank"
                className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
              />
              {assigningUser.passwordSet === false && (
                <p className="text-[10px] text-amber-700 mt-1">
                  This account requires a password before the user can log in.
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setAssigningUser(null);
                  setResetPasswordInput('');
                }}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  assignForm.roleIds.length === 0 ||
                  (resetPasswordInput.length > 0 && resetPasswordInput.length < 8) ||
                  assignRolesMutation.isPending
                }
                onClick={() => assignRolesMutation.mutate()}
                className="px-4 py-1.5 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50"
              >
                Save Assignments
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Add Staff Member */}
      {showAddStaff && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 max-w-lg w-full p-5 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Provision Staff Member</h3>
              <button type="button" onClick={() => setShowAddStaff(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  value={newStaffForm.fullName}
                  onChange={(e) => setNewStaffForm({ ...newStaffForm, fullName: e.target.value })}
                  className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  value={newStaffForm.email}
                  onChange={(e) => setNewStaffForm({ ...newStaffForm, email: e.target.value })}
                  className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Temporary Password (min 8)</label>
                <input
                  type="password"
                  value={newStaffForm.password}
                  onChange={(e) => setNewStaffForm({ ...newStaffForm, password: e.target.value })}
                  className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                />
              </div>
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-700 mb-1">Assign Roles</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto border border-slate-200 rounded p-2">
                {roles.map((r) => {
                  const checked = newStaffForm.roleIds.includes(r.id);
                  const disabledSuper = r.code === 'SUPER_ADMIN' && !user?.isSuperAdmin;
                  return (
                    <label
                      key={r.id}
                      className={`flex items-center gap-2 p-1.5 rounded text-xs ${checked ? 'bg-blue-50' : 'hover:bg-slate-50'} ${disabledSuper ? 'opacity-50' : 'cursor-pointer'}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabledSuper}
                        onChange={() =>
                          setNewStaffForm((prev) => ({
                            ...prev,
                            roleIds: checked ? prev.roleIds.filter((id) => id !== r.id) : [...prev.roleIds, r.id],
                          }))
                        }
                      />
                      <span>{r.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-700 mb-1">Assign Department Access (Optional Isolation Scope)</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-32 overflow-y-auto border border-slate-200 rounded p-2">
                {orgSummary?.departments.map((d) => {
                  const checked = newStaffForm.departmentIds.includes(d.id);
                  return (
                    <label
                      key={d.id}
                      className={`flex items-center gap-2 p-1.5 rounded text-xs cursor-pointer ${checked ? 'bg-blue-50' : 'hover:bg-slate-50'}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setNewStaffForm((prev) => ({
                            ...prev,
                            departmentIds: checked
                              ? prev.departmentIds.filter((id) => id !== d.id)
                              : [...prev.departmentIds, d.id],
                          }))
                        }
                      />
                      <span className="truncate">{d.name} ({d.branch_name})</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAddStaff(false)} className="px-3 py-1.5 text-xs border border-slate-300 rounded-md">
                Cancel
              </button>
              <button
                type="button"
                disabled={addStaffMutation.isPending || newStaffForm.roleIds.length === 0 || newStaffForm.password.length < 8}
                onClick={() => addStaffMutation.mutate()}
                className="px-4 py-1.5 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50"
              >
                Create Staff Account
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
