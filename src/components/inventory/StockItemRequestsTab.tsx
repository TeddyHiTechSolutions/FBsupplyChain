import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Lock,
  Plus,
  Printer,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { DataTable } from '../DataTable';
import {
  DISTRIBUTION_COPIES,
  exportStockRequestExcel,
  exportStockRequestPdf,
  formatMoney,
  type StockItemRequestRecord,
} from '../../utils/stockRequestExport';
import { StockItemRequestPrintView } from './StockItemRequestPrintView';
import { StockItemSearchPicker, type LookupCatalogItem } from './StockItemSearchPicker';

interface DraftLine {
  key: string;
  productId: string;
  itemCode: string;
  itemDescription: string;
  uom: string;
  qty: string;
  unitPrice: string;
  notes: string;
  availableQty?: number | null;
  categoryName?: string | null;
}

const makeEmptyLine = (): DraftLine => ({
  key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  productId: '',
  itemCode: '',
  itemDescription: '',
  uom: 'UNIT',
  qty: '1',
  unitPrice: '0',
  notes: '',
});

const STATUS_BADGE_TEXT: Record<StockItemRequestRecord['status'], string> = {
  DRAFT: 'text-slate-600',
  SUBMITTED: 'text-amber-700',
  APPROVED: 'text-emerald-700',
  ISSUED: 'text-blue-700',
  REJECTED: 'text-red-700',
};

type Mode = 'list' | 'form' | 'view';

export interface ScopedDepartmentInfo {
  id: string;
  branch_id: string;
  code: string;
  name: string;
  branch_name?: string;
}

interface StockItemRequestsTabProps {
  scopedDepartment?: ScopedDepartmentInfo;
  autoOpenFormNonce?: number;
}

export function StockItemRequestsTab({
  scopedDepartment,
  autoOpenFormNonce,
}: StockItemRequestsTabProps = {}) {
  const { user, orgSummary, selectedBranchId, selectedWarehouseId, can } = useAuth();
  const qc = useQueryClient();
  const currency = orgSummary?.organization.currency || 'USD';

  const [mode, setMode] = useState<Mode>('list');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingNumber, setEditingNumber] = useState<string>('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StockItemRequestRecord | null>(null);

  // Form state
  const [requestDate, setRequestDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [branchId, setBranchId] = useState<string>('');
  const [warehouseId, setWarehouseId] = useState<string>('');
  const [departmentId, setDepartmentId] = useState<string>('');
  const [departmentName, setDepartmentName] = useState<string>('');
  const [requestedByName, setRequestedByName] = useState<string>('');
  const [issuedByName, setIssuedByName] = useState<string>('');
  const [approvedByName, setApprovedByName] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [lines, setLines] = useState<DraftLine[]>([]);

  const canWrite = can('stock_requests:create', 'stock_requests:update', 'departments:write', 'inventory:write', 'warehouses:write');
  const canDelete = can('stock_requests:delete', 'departments:delete', 'departments:write', 'inventory:write', 'warehouses:write');
  const isDepartmentLocked = Boolean(
    scopedDepartment || (user && !user.isSuperAdmin && user.hasOrgWideDepartmentAccess === false),
  );

  const listQuery = useQuery({
    queryKey: ['stock-item-requests', selectedBranchId, statusFilter, scopedDepartment?.id || 'ALL'],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (selectedBranchId && !scopedDepartment) qs.set('branchId', selectedBranchId);
      if (scopedDepartment?.id) qs.set('departmentId', scopedDepartment.id);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      return apiRequest<{ requests: StockItemRequestRecord[] }>(
        `/api/inventory/stock-requests?${qs.toString()}`,
      );
    },
  });

  const detailQuery = useQuery({
    queryKey: ['stock-item-request-detail', activeId],
    enabled: Boolean(activeId && mode === 'view'),
    queryFn: () =>
      apiRequest<{ request: StockItemRequestRecord }>(`/api/inventory/stock-requests/${activeId}`),
  });

  const nextNumberQuery = useQuery({
    queryKey: ['stock-item-request-next-number', branchId],
    enabled: mode === 'form' && !editingId,
    queryFn: () => {
      const qs = new URLSearchParams();
      if (branchId) qs.set('branchId', branchId);
      return apiRequest<{ nextRequestNumber: string; branchId: string | null }>(
        `/api/inventory/stock-requests/next-number?${qs.toString()}`,
      );
    },
    staleTime: 0,
  });

  const departments = orgSummary?.departments || [];
  const branches = orgSummary?.branches || [];
  const warehouses = orgSummary?.warehouses || [];

  const existingProductQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of lines) {
      if (!line.productId) continue;
      const q = Number(line.qty) || 0;
      map.set(line.productId, Number(((map.get(line.productId) || 0) + q).toFixed(3)));
    }
    return map;
  }, [lines]);

  const grandTotal = useMemo(
    () =>
      lines.reduce((sum, line) => {
        const q = Number(line.qty) || 0;
        const p = Number(line.unitPrice) || 0;
        return sum + q * p;
      }, 0),
    [lines],
  );

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['stock-item-requests'] });
    qc.invalidateQueries({ queryKey: ['stock-item-request-detail'] });
    qc.invalidateQueries({ queryKey: ['stock-item-request-next-number'] });
    qc.invalidateQueries({ queryKey: ['sir-item-lookup'] });
    qc.invalidateQueries({ queryKey: ['approvals'] });
    qc.invalidateQueries({ queryKey: ['inventory-balances'] });
    qc.invalidateQueries({ queryKey: ['inventory-ledger'] });
    qc.invalidateQueries({ queryKey: ['warehouses-list'] });
    qc.invalidateQueries({ queryKey: ['dept-dashboard'] });
    qc.invalidateQueries({ queryKey: ['dept-stock'] });
    qc.invalidateQueries({ queryKey: ['dept-ledger'] });
  };

  const openNewForm = useCallback(() => {
    setFeedback(null);
    setEditingId(null);
    setEditingNumber('');
    const defaultDept =
      scopedDepartment ||
      departments.find((d) => d.branch_id === (selectedBranchId || branches[0]?.id)) ||
      departments[0];
    const defaultBranch = defaultDept?.branch_id || selectedBranchId || branches[0]?.id || '';
    const defaultWh =
      selectedWarehouseId ||
      warehouses.find((w) => w.branch_id === defaultBranch)?.id ||
      warehouses[0]?.id ||
      '';

    setRequestDate(new Date().toISOString().slice(0, 10));
    setBranchId(defaultBranch);
    setWarehouseId(defaultWh);
    setDepartmentId(defaultDept?.id || '');
    setDepartmentName(defaultDept?.name || '');
    setRequestedByName(user?.fullName || '');
    setIssuedByName('');
    setApprovedByName('');
    setNotes('');
    setLines([]);
    setMode('form');
  }, [scopedDepartment, departments, selectedBranchId, branches, selectedWarehouseId, warehouses, user?.fullName]);

  const lastNonceRef = useRef<number>(0);
  useEffect(() => {
    if (autoOpenFormNonce && autoOpenFormNonce !== lastNonceRef.current) {
      lastNonceRef.current = autoOpenFormNonce;
      openNewForm();
    }
  }, [autoOpenFormNonce, openNewForm]);

  const openEditForm = async (req: StockItemRequestRecord) => {
    setFeedback(null);
    try {
      const full = req.items
        ? req
        : (await apiRequest<{ request: StockItemRequestRecord }>(`/api/inventory/stock-requests/${req.id}`)).request;

      setEditingId(full.id);
      setEditingNumber(full.request_number);
      setRequestDate(full.request_date);
      setBranchId(full.branch_id);
      setWarehouseId(full.warehouse_id || '');
      setDepartmentId(full.department_id || '');
      setDepartmentName(full.department_name);
      setRequestedByName(full.requested_by_name);
      setIssuedByName(full.issued_by_name || '');
      setApprovedByName(full.approved_by_name || '');
      setNotes(full.notes || '');
      setLines(
        (full.items || []).length > 0
          ? (full.items || []).map((item, idx) => ({
              key: item.id || `line-${idx}`,
              productId: item.product_id || '',
              itemCode: item.item_code,
              itemDescription: item.item_description,
              uom: item.uom,
              qty: String(item.qty),
              unitPrice: String(item.unit_price),
              notes: item.notes || '',
              availableQty: typeof item.available_qty === 'number' ? item.available_qty : null,
              categoryName: item.category_name || null,
            }))
          : [],
      );
      setMode('form');
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Unable to load request for editing' });
    }
  };

  const openView = (id: string) => {
    setFeedback(null);
    setActiveId(id);
    setMode('view');
  };

  const handleQuickExport = async (req: StockItemRequestRecord, type: 'pdf' | 'xlsx') => {
    setFeedback(null);
    try {
      const full = req.items
        ? req
        : (await apiRequest<{ request: StockItemRequestRecord }>(`/api/inventory/stock-requests/${req.id}`)).request;
      if (type === 'pdf') {
        exportStockRequestPdf(full, orgSummary?.organization);
      } else {
        await exportStockRequestExcel(full, orgSummary?.organization);
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Export failed' });
    }
  };

  const saveMutation = useMutation({
    mutationFn: async (submitImmediately: boolean) => {
      const cleanedItems = lines
        .filter((l) => l.itemCode.trim() || l.itemDescription.trim())
        .map((l) => ({
          productId: l.productId || null,
          itemCode: l.itemCode.trim(),
          itemDescription: l.itemDescription.trim(),
          uom: l.uom.trim() || 'UNIT',
          qty: Number(l.qty),
          unitPrice: Number(l.unitPrice) >= 0 ? Number(l.unitPrice) : 0,
          notes: l.notes.trim() || null,
        }));

      if (cleanedItems.length === 0) {
        throw new Error('Add at least one item row before saving.');
      }
      if (!departmentName.trim()) {
        throw new Error('Please select or enter the requesting department name.');
      }

      const payload = {
        branchId: branchId || undefined,
        warehouseId: warehouseId || null,
        departmentId: departmentId || null,
        departmentName: departmentName.trim(),
        requestDate,
        requestedByName: requestedByName.trim() || undefined,
        issuedByName: issuedByName.trim() || null,
        approvedByName: approvedByName.trim() || null,
        notes: notes.trim() || null,
        items: cleanedItems,
      };

      if (editingId) {
        const updated = await apiRequest<{ request: StockItemRequestRecord }>(
          `/api/inventory/stock-requests/${editingId}`,
          { method: 'PUT', body: payload },
        );
        if (submitImmediately && updated.request.status !== 'SUBMITTED') {
          return apiRequest<{ request: StockItemRequestRecord }>(
            `/api/inventory/stock-requests/${editingId}/submit`,
            { method: 'POST' },
          );
        }
        return updated;
      }

      return apiRequest<{ request: StockItemRequestRecord }>('/api/inventory/stock-requests', {
        method: 'POST',
        body: { ...payload, submitImmediately },
      });
    },
    onSuccess: (res, submitImmediately) => {
      invalidateAll();
      setActiveId(res.request.id);
      setEditingId(null);
      setMode('view');
      setFeedback({
        type: 'ok',
        text: submitImmediately
          ? `Stock item request ${res.request.request_number} saved and submitted for approval.`
          : `Stock item request ${res.request.request_number} saved.`,
      });
    },
    onError: (err) => {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save request' });
    },
  });

  const actionMutation = useMutation({
    mutationFn: async (params: { id: string; action: 'submit' | 'approve' | 'reject' | 'issue'; reason?: string }) => {
      const body = params.action === 'reject' ? { reason: params.reason } : {};
      return apiRequest<{
        request: StockItemRequestRecord;
        issueSummary?: { stockTxNumber: string | null; issuedTotalCost: number; allocatedBatchCount: number; deptLedgerCreditedCount: number; manualItemCount: number };
      }>(
        `/api/inventory/stock-requests/${params.id}/${params.action}`,
        { method: 'POST', body },
      );
    },
    onSuccess: (res, params) => {
      invalidateAll();
      if (params.action === 'issue') {
        const tx = res.issueSummary?.stockTxNumber;
        setFeedback({
          type: 'ok',
          text: tx
            ? `${res.request.request_number} issued from Central Main Store (Stock Tx ${tx}). Inventory balances updated against ${res.request.department_name}.`
            : `${res.request.request_number} marked as issued to ${res.request.department_name}.`,
        });
        return;
      }
      const label =
        params.action === 'submit'
          ? 'submitted to Central Main Store for review and approval'
          : params.action === 'approve'
            ? 'approved for issue'
            : 'rejected';
      setFeedback({ type: 'ok', text: `${res.request.request_number} ${label}.` });
    },
    onError: (err) => {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Action failed' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest<{ ok: boolean }>(`/api/inventory/stock-requests/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      invalidateAll();
      setDeleteTarget(null);
      setFeedback({ type: 'ok', text: 'Draft stock item request deleted.' });
    },
    onError: (err) => {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to delete draft' });
    },
  });

  const handleAddLookupItem = (item: LookupCatalogItem) => {
    setLines((prev) => {
      const existingIdx = prev.findIndex((l) => l.productId === item.id);
      if (existingIdx >= 0) {
        return prev.map((l, idx) => {
          if (idx !== existingIdx) return l;
          const nextQty = Number(((Number(l.qty) || 0) + 1).toFixed(3));
          return {
            ...l,
            qty: String(nextQty),
            availableQty: item.availableQty,
            categoryName: item.categoryName,
          };
        });
      }
      return [
        ...prev,
        {
          key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          productId: item.id,
          itemCode: item.itemCode,
          itemDescription: item.name,
          uom: item.uom || 'UNIT',
          qty: '1',
          unitPrice: item.unitPrice.toFixed(2),
          notes: '',
          availableQty: item.availableQty,
          categoryName: item.categoryName,
        },
      ];
    });
  };

  const updateLine = (lineKey: string, field: keyof DraftLine, value: string) => {
    setLines((prev) => prev.map((l) => (l.key === lineKey ? { ...l, [field]: value } : l)));
  };

  const removeLine = (lineKey: string) => {
    setLines((prev) => prev.filter((l) => l.key !== lineKey));
  };

  // Summary counters
  const requests = listQuery.data?.requests || [];

  if (mode === 'view' && activeId) {
    if (detailQuery.isLoading) {
      return (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500">
          Loading stock item request...
        </div>
      );
    }
    if (detailQuery.data?.request) {
      const req = detailQuery.data.request;
      return (
        <div className="space-y-3">
          {feedback && (
            <div
              className={`print:hidden p-3 rounded-md border text-xs ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {feedback.text}
            </div>
          )}
          <StockItemRequestPrintView
            request={req}
            busy={actionMutation.isPending}
            onBack={() => {
              setMode('list');
              setActiveId(null);
            }}
            onEdit={() => openEditForm(req)}
            onSubmit={() => actionMutation.mutate({ id: req.id, action: 'submit' })}
            onApprove={() => actionMutation.mutate({ id: req.id, action: 'approve' })}
            onReject={(reason) => actionMutation.mutate({ id: req.id, action: 'reject', reason })}
            onIssue={() => actionMutation.mutate({ id: req.id, action: 'issue' })}
          />
        </div>
      );
    }
  }

  if (mode === 'form') {
    return (
      <div className="space-y-4">
        {feedback && (
          <div
            className={`p-3 rounded-md border text-xs ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {editingId ? `Edit Stock Item Request · ${editingNumber}` : 'New Store Stock Item Request Form'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Request numbers are assigned automatically. Search by category, item code, or name to add items with live stock quantities.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setMode('list');
                setEditingId(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-300 bg-white rounded-md"
            >
              <X className="w-3.5 h-3.5" />
              Cancel
            </button>
          </div>

          <div className="p-4 sm:p-6 space-y-6">
            {/* 1. Request Information */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                  Request Date
                </label>
                <input
                  type="date"
                  value={requestDate}
                  onChange={(e) => setRequestDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                  Request No. (Auto)
                </label>
                <div className="relative">
                  <input
                    type="text"
                    readOnly
                    aria-readonly="true"
                    value={
                      editingId
                        ? editingNumber
                        : nextNumberQuery.data?.nextRequestNumber || 'Generating...'
                    }
                    className="w-full pl-3 pr-8 py-2 text-xs font-mono font-semibold border border-slate-200 bg-slate-50 text-slate-700 rounded-md cursor-not-allowed select-all"
                  />
                  <Lock
                    className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                </div>
                <p className="text-[10px] text-slate-500 mt-1">
                  Auto-generated unique reference · locked.
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                  Requesting Department
                </label>
                {isDepartmentLocked && (scopedDepartment || departmentId) ? (
                  <input
                    type="text"
                    readOnly
                    value={
                      scopedDepartment
                        ? `${scopedDepartment.code} · ${scopedDepartment.name}`
                        : departmentName
                    }
                    className="w-full px-3 py-2 text-xs font-medium border border-slate-200 bg-slate-50 text-slate-800 rounded-md"
                  />
                ) : (
                  <select
                    value={departmentId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setDepartmentId(id);
                      const found = departments.find((d) => d.id === id);
                      if (found) {
                        setDepartmentName(found.name);
                        setBranchId(found.branch_id);
                      }
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                  >
                    {!isDepartmentLocked && <option value="">Custom department name...</option>}
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.branch_name})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                  Issuing Store
                </label>
                {warehouses.length > 1 ? (
                  <select
                    value={warehouseId}
                    onChange={(e) => setWarehouseId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                  >
                    <option value="">Central Main Store (Default)</option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.branch_name})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    readOnly
                    value={warehouses[0] ? `${warehouses[0].code} · ${warehouses[0].name}` : 'MAIN-STORE · Central Main Store'}
                    className="w-full px-3 py-2 text-xs font-medium border border-slate-200 bg-slate-50 text-slate-800 rounded-md"
                  />
                )}
              </div>

              {!departmentId && !isDepartmentLocked && (
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                    Department Name (Printed Header)
                  </label>
                  <input
                    type="text"
                    value={departmentName}
                    onChange={(e) => setDepartmentName(e.target.value)}
                    placeholder="e.g., Operating Theatre, Outpatient Clinic, Housekeeping"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                  />
                </div>
              )}
            </div>

            {/* 2. Searchable Item Picker */}
            <StockItemSearchPicker
              branchId={branchId}
              warehouseId={warehouseId}
              currency={currency}
              existingProductQtyMap={existingProductQtyMap}
              onSelectItem={handleAddLookupItem}
              onAddCustomRow={() => setLines((prev) => [...prev, makeEmptyLine()])}
            />

            {/* 3. Item List Table */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                  Requested Items ({lines.length})
                </h3>
                {lines.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setLines([])}
                    className="text-[11px] font-medium text-slate-500 hover:text-red-600"
                  >
                    Clear all rows
                  </button>
                )}
              </div>

              <div className="border border-slate-200 rounded-md overflow-x-auto">
                <table className="w-full text-xs min-w-[760px] border-collapse">
                  <thead>
                    <tr className="bg-slate-900 text-white">
                      <th className="px-2 py-2.5 text-center font-semibold w-10">No.</th>
                      <th className="px-2 py-2.5 text-left font-semibold w-32">Item Code</th>
                      <th className="px-2 py-2.5 text-left font-semibold">Item Description</th>
                      <th className="px-2 py-2.5 text-left font-semibold w-20">UOM</th>
                      <th className="px-2 py-2.5 text-right font-semibold w-24">Qty</th>
                      <th className="px-2 py-2.5 text-right font-semibold w-28">Unit Price</th>
                      <th className="px-2 py-2.5 text-right font-semibold w-28">Total Price</th>
                      <th className="px-2 py-2.5 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {lines.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-500">
                          No items added yet. Use the category filter and search box above to add items from the catalog.
                        </td>
                      </tr>
                    ) : (
                      lines.map((line, idx) => {
                        const qtyNum = Number(line.qty) || 0;
                        const rowTotal = qtyNum * (Number(line.unitPrice) || 0);
                        const isCatalog = Boolean(line.productId);
                        const hasAvailInfo = typeof line.availableQty === 'number';
                        const exceedsStock = isCatalog && hasAvailInfo && qtyNum > (line.availableQty as number);
                        return (
                          <tr key={line.key} className="align-top hover:bg-slate-50/50">
                            <td className="px-2 py-2.5 text-center font-mono text-slate-500">
                              {idx + 1}
                            </td>
                            <td className="px-2 py-2">
                              {isCatalog ? (
                                <div className="px-2 py-1.5 text-xs font-mono font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded">
                                  {line.itemCode}
                                </div>
                              ) : (
                                <input
                                  type="text"
                                  value={line.itemCode}
                                  onChange={(e) => updateLine(line.key, 'itemCode', e.target.value)}
                                  placeholder="Code"
                                  className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded"
                                />
                              )}
                            </td>
                            <td className="px-2 py-2">
                              <input
                                type="text"
                                value={line.itemDescription}
                                onChange={(e) => updateLine(line.key, 'itemDescription', e.target.value)}
                                placeholder="Item description"
                                className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded"
                              />
                              {(line.categoryName || hasAvailInfo) && (
                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                                  {line.categoryName && (
                                    <span className="text-slate-500">{line.categoryName}</span>
                                  )}
                                  {line.categoryName && hasAvailInfo && (
                                    <span className="text-slate-300" aria-hidden="true">·</span>
                                  )}
                                  {hasAvailInfo && (
                                    <span
                                      className={`font-mono tabular-nums ${
                                        (line.availableQty as number) <= 0
                                          ? 'text-red-600 font-medium'
                                          : 'text-slate-600'
                                      }`}
                                    >
                                      Avail: {line.availableQty} {line.uom}
                                    </span>
                                  )}
                                  {exceedsStock && (
                                    <span className="inline-flex items-center gap-0.5 text-amber-700 font-medium">
                                      <AlertTriangle className="w-3 h-3" />
                                      Exceeds available stock
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="px-2 py-2">
                              {isCatalog ? (
                                <div className="px-2 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded">
                                  {line.uom}
                                </div>
                              ) : (
                                <input
                                  type="text"
                                  value={line.uom}
                                  onChange={(e) => updateLine(line.key, 'uom', e.target.value)}
                                  placeholder="PCS"
                                  className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded"
                                />
                              )}
                            </td>
                            <td className="px-2 py-2">
                              <input
                                type="number"
                                min="0.001"
                                step="any"
                                value={line.qty}
                                onChange={(e) => updateLine(line.key, 'qty', e.target.value)}
                                className={`w-full px-2 py-1.5 text-xs font-mono text-right tabular-nums border rounded ${
                                  exceedsStock
                                    ? 'border-amber-400 bg-amber-50/40 text-amber-900'
                                    : 'border-slate-300'
                                }`}
                              />
                            </td>
                            <td className="px-2 py-2">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={line.unitPrice}
                                onChange={(e) => updateLine(line.key, 'unitPrice', e.target.value)}
                                className="w-full px-2 py-1.5 text-xs font-mono text-right tabular-nums border border-slate-300 rounded"
                              />
                            </td>
                            <td className="px-2 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {formatMoney(rowTotal, currency)}
                            </td>
                            <td className="px-2 py-2 text-center">
                              <button
                                type="button"
                                onClick={() => removeLine(line.key)}
                                className="p-1 text-slate-400 hover:text-red-600"
                                title="Remove row"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-100 border-t border-slate-300">
                      <td
                        colSpan={6}
                        className="px-3 py-2.5 text-right text-xs font-bold uppercase tracking-wide text-slate-800"
                      >
                        Grand Total
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono tabular-nums text-sm font-bold text-slate-900">
                        {formatMoney(grandTotal, currency)}
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* 3. Authorization Names & Remarks */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                  Requested By (Name)
                </label>
                <input
                  type="text"
                  value={requestedByName}
                  onChange={(e) => setRequestedByName(e.target.value)}
                  placeholder="Full name"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                  Issued By (Name — optional)
                </label>
                <input
                  type="text"
                  value={issuedByName}
                  onChange={(e) => setIssuedByName(e.target.value)}
                  placeholder="Assigned upon store issue"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                  Approved By (Name — optional)
                </label>
                <input
                  type="text"
                  value={approvedByName}
                  onChange={(e) => setApprovedByName(e.target.value)}
                  placeholder="Assigned upon approval"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                Remarks / Purpose
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional operational purpose, patient/clinic reference, or delivery instructions..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </div>

            {/* 4. Distribution preview line */}
            <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="text-[11px] text-slate-500">
                <span className="font-semibold text-slate-700">Distribution:</span>{' '}
                {DISTRIBUTION_COPIES.join(' · ')}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
                >
                  {saveMutation.isPending ? 'Saving...' : 'Save Draft'}
                </button>
                <button
                  type="button"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  Save & Submit for Approval
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`p-3 rounded-md border text-xs ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Filter & Action Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
          {(['ALL', 'DRAFT', 'SUBMITTED', 'APPROVED', 'ISSUED', 'REJECTED'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                statusFilter === st
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'ALL' ? 'All Requests' : st.charAt(0) + st.slice(1).toLowerCase()}
            </button>
          ))}
        </div>

        {canWrite && (
          <button
            type="button"
            onClick={openNewForm}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Stock Item Request
          </button>
        )}
      </div>

      {/* Requests History Table */}
      <DataTable
        data={requests}
        rowKey={(r) => r.id}
        searchPlaceholder="Search Request No., department, or requester..."
        searchPredicate={(r, q) =>
          r.request_number.toLowerCase().includes(q) ||
          r.department_name.toLowerCase().includes(q) ||
          r.requested_by_name.toLowerCase().includes(q)
        }
        emptyTitle="No stock item requests yet"
        emptyDescription="Click 'New Stock Item Request' to request stock items from the Central Main Store."
        columns={[
          {
            key: 'reqNo',
            header: 'Request No.',
            render: (r) => (
              <button
                type="button"
                onClick={() => openView(r.id)}
                className="font-mono text-xs font-semibold text-blue-700 hover:underline tabular-nums"
              >
                {r.request_number}
              </button>
            ),
          },
          {
            key: 'date',
            header: 'Date',
            render: (r) => <span className="text-xs font-mono tabular-nums text-slate-700">{r.request_date}</span>,
          },
          {
            key: 'dept',
            header: 'Requesting Department',
            render: (r) => (
              <div className="text-xs">
                <div className="font-medium text-slate-900">{r.department_name}</div>
                <div className="text-[11px] text-slate-500">
                  {r.branch_name}
                  {r.warehouse_name ? ` · ${r.warehouse_name}` : ''}
                </div>
              </div>
            ),
          },
          {
            key: 'reqBy',
            header: 'Requested By',
            render: (r) => <span className="text-xs text-slate-700">{r.requested_by_name}</span>,
          },
          {
            key: 'items',
            header: 'Lines',
            align: 'right',
            render: (r) => (
              <span className="text-xs font-mono tabular-nums text-slate-600">{r.item_count ?? 0}</span>
            ),
          },
          {
            key: 'total',
            header: 'Grand Total',
            align: 'right',
            render: (r) => (
              <span className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                {formatMoney(Number(r.grand_total || 0), r.currency || currency)}
              </span>
            ),
          },
          {
            key: 'status',
            header: 'Status',
            render: (r) => (
              <span className={`text-xs font-semibold ${STATUS_BADGE_TEXT[r.status]}`}>
                {r.status}
              </span>
            ),
          },
          {
            key: 'actions',
            header: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="flex items-center justify-end gap-1">
                <button
                  type="button"
                  onClick={() => openView(r.id)}
                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded"
                  title="View / Print A4"
                >
                  <Eye className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => openView(r.id)}
                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded"
                  title="Open Print Preview"
                >
                  <Printer className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickExport(r, 'pdf')}
                  className="p-1.5 text-red-600 hover:bg-red-50 rounded"
                  title="Export PDF"
                >
                  <FileText className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickExport(r, 'xlsx')}
                  className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded"
                  title="Export Excel (.xlsx)"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                </button>
                {canWrite && (r.status === 'DRAFT' || r.status === 'REJECTED' || r.status === 'SUBMITTED') && (
                  <button
                    type="button"
                    onClick={() => openEditForm(r)}
                    className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded"
                    title="Edit"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                )}
                {canDelete && r.status === 'DRAFT' && (
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(r)}
                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded"
                    title="Delete Draft"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ),
          },
        ]}
      />

      {/* Delete Draft Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-sm w-full p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Delete Draft Request?</h3>
            <p className="text-xs text-slate-600">
              Permanently remove draft <span className="font-mono font-semibold">{deleteTarget.request_number}</span>?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate(deleteTarget.id)}
                className="px-3 py-1.5 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700 disabled:opacity-50"
              >
                {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
