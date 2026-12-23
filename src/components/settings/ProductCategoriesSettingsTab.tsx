import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Lock,
  Pencil,
  Plus,
  Power,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

export interface CategoryUsageStats {
  totalProducts: number;
  inRangeCount: number;
  capacity: number;
  remaining: number;
  percentUsed: number;
  exhausted: boolean;
  highestUsedCode: string | null;
  nextCodeNumeric: number | null;
  nextCodePreview: string | null;
}

export interface ProductCategoryItem {
  id: string;
  organization_id: string;
  code: string;
  name: string;
  domain: string;
  description: string | null;
  code_prefix: string;
  code_start: number | null;
  code_end: number | null;
  next_code: number | null;
  code_padding: number;
  auto_generate_code: number;
  allow_manual_code: number;
  is_active: number;
  created_at: string | null;
  updated_at: string | null;
  usage: CategoryUsageStats;
}

interface CategoriesResponse {
  categories: ProductCategoryItem[];
  domains: string[];
}

const DOMAIN_LABELS: Record<string, string> = {
  PHARMACEUTICAL: 'Medicine / Pharmaceutical',
  OPTICAL_FRAME: 'Frames',
  OPTICAL_LENS: 'Lenses',
  HOUSEKEEPING: 'Housekeeping & Facility',
  OPTICAL_SUNGLASSES: 'Sunglasses',
  OPTICAL_READERS: 'Ready Readers',
  OPTICAL_CONTACT: 'Contact Lenses',
  OPTICAL_ACCESSORIES: 'Optical Accessories',
  SURGICAL_IOL: 'Intraocular Lenses (IOLs)',
  CONSUMABLE: 'Surgical Consumables',
  WORKSHOP_RAW: 'Workshop Materials',
  EQUIPMENT: 'Clinical Equipment',
  GENERAL: 'General Merchandise',
};

function formatPreviewCode(num: number, prefix: string, padding: number): string {
  const cleanPrefix = prefix.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const pad = Number.isFinite(padding) && padding > 0 ? Math.min(Math.floor(padding), 12) : 0;
  const digits = pad > 0 ? String(num).padStart(pad, '0') : String(num);
  return `${cleanPrefix}${digits}`;
}

function suggestNextRange(categories: ProductCategoryItem[]): { start: number; end: number } {
  const sorted = categories
    .filter((c) => c.code_start !== null && c.code_end !== null)
    .map((c) => [c.code_start!, c.code_end!] as [number, number])
    .sort((a, b) => a[0] - b[0]);

  const overlaps = (s: number, e: number) => sorted.some(([rs, re]) => s <= re && e >= rs);
  let base = 1001;
  while (overlaps(base, base + 998)) {
    base += 1000;
  }
  return { start: base, end: base + 998 };
}

interface FormState {
  code: string;
  name: string;
  domain: string;
  description: string;
  codePrefix: string;
  codeStart: string;
  codeEnd: string;
  nextCode: string;
  codePadding: string;
  autoGenerateCode: boolean;
  allowManualCode: boolean;
  isActive: boolean;
}

export function ProductCategoriesSettingsTab() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const canEdit = can(
    'company_settings:update',
    'company_settings:manage',
    'org:write',
    'products:write',
    'system_config:manage',
  );

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProductCategoryItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProductCategoryItem | null>(null);

  const [form, setForm] = useState<FormState>({
    code: '',
    name: '',
    domain: 'GENERAL',
    description: '',
    codePrefix: '',
    codeStart: '1001',
    codeEnd: '1999',
    nextCode: '1001',
    codePadding: '0',
    autoGenerateCode: true,
    allowManualCode: true,
    isActive: true,
  });

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['product-categories-settings'],
    queryFn: () => apiRequest<CategoriesResponse>('/api/products/categories?includeInactive=true'),
  });

  const categories = data?.categories || [];
  const domains = data?.domains || Object.keys(DOMAIN_LABELS);

  const summary = useMemo(() => {
    const activeCount = categories.filter((c) => c.is_active === 1).length;
    const autoCount = categories.filter((c) => c.auto_generate_code === 1 && c.code_start !== null).length;
    const totalProducts = categories.reduce((sum, c) => sum + (c.usage?.totalProducts || 0), 0);
    const attentionCount = categories.filter((c) => c.usage?.exhausted || (c.usage?.percentUsed || 0) >= 80).length;
    return { total: categories.length, activeCount, autoCount, totalProducts, attentionCount };
  }, [categories]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categories.filter((cat) => {
      if (statusFilter === 'active' && cat.is_active !== 1) return false;
      if (statusFilter === 'inactive' && cat.is_active === 1) return false;
      if (!q) return true;
      const rangeText = cat.code_start !== null && cat.code_end !== null ? `${cat.code_start}-${cat.code_end}` : '';
      return (
        cat.name.toLowerCase().includes(q) ||
        cat.code.toLowerCase().includes(q) ||
        (DOMAIN_LABELS[cat.domain] || cat.domain).toLowerCase().includes(q) ||
        (cat.code_prefix || '').toLowerCase().includes(q) ||
        rangeText.includes(q)
      );
    });
  }, [categories, search, statusFilter]);

  const rangeStartNum = Number.parseInt(form.codeStart, 10);
  const rangeEndNum = Number.parseInt(form.codeEnd, 10);
  const nextCodeNum = Number.parseInt(form.nextCode, 10);
  const paddingNum = Number.parseInt(form.codePadding, 10) || 0;

  const clientOverlap = useMemo(() => {
    if (!Number.isInteger(rangeStartNum) || !Number.isInteger(rangeEndNum) || rangeEndNum < rangeStartNum) {
      return null;
    }
    return (
      categories.find(
        (c) =>
          c.id !== editing?.id &&
          c.code_start !== null &&
          c.code_end !== null &&
          c.code_start <= rangeEndNum &&
          c.code_end >= rangeStartNum,
      ) || null
    );
  }, [categories, editing, rangeStartNum, rangeEndNum]);

  const previewInfo = useMemo(() => {
    if (!Number.isInteger(rangeStartNum) || !Number.isInteger(rangeEndNum) || rangeStartNum < 1 || rangeEndNum < rangeStartNum) {
      return null;
    }
    const capacity = rangeEndNum - rangeStartNum + 1;
    const safeNext = Number.isInteger(nextCodeNum) && nextCodeNum >= rangeStartNum && nextCodeNum <= rangeEndNum
      ? nextCodeNum
      : rangeStartNum;
    return {
      capacity,
      startFormatted: formatPreviewCode(rangeStartNum, form.codePrefix, paddingNum),
      nextFormatted: formatPreviewCode(safeNext, form.codePrefix, paddingNum),
      endFormatted: formatPreviewCode(rangeEndNum, form.codePrefix, paddingNum),
    };
  }, [form.codePrefix, nextCodeNum, paddingNum, rangeEndNum, rangeStartNum]);

  const existingCount = editing?.usage.totalProducts || 0;
  const configWillChange = Boolean(
    editing &&
      existingCount > 0 &&
      (editing.code_start !== rangeStartNum ||
        editing.code_end !== rangeEndNum ||
        (editing.code_prefix || '').toUpperCase() !== form.codePrefix.trim().toUpperCase() ||
        (editing.code_padding || 0) !== paddingNum),
  );
  const rangeTooSmall = Boolean(editing && existingCount > 0 && previewInfo && previewInfo.capacity < existingCount);

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ['product-categories-settings'] });
    void qc.invalidateQueries({ queryKey: ['products-catalog'] });
    void qc.invalidateQueries({ queryKey: ['category-next-code'] });
    void qc.invalidateQueries({ queryKey: ['optical-catalog-mgr'] });
    void qc.invalidateQueries({ queryKey: ['optical-pos-catalog'] });
    void qc.invalidateQueries({ queryKey: ['pharmacy-catalog'] });
    void qc.invalidateQueries({ queryKey: ['inventory-balances'] });
  };

  const openCreateModal = () => {
    setFeedback(null);
    setEditing(null);
    const nextRange = suggestNextRange(categories);
    setForm({
      code: '',
      name: '',
      domain: 'GENERAL',
      description: '',
      codePrefix: '',
      codeStart: String(nextRange.start),
      codeEnd: String(nextRange.end),
      nextCode: String(nextRange.start),
      codePadding: '0',
      autoGenerateCode: true,
      allowManualCode: true,
      isActive: true,
    });
    setModalOpen(true);
  };

  const openEditModal = (cat: ProductCategoryItem) => {
    setFeedback(null);
    setEditing(cat);
    const start = cat.code_start ?? suggestNextRange(categories).start;
    const end = cat.code_end ?? start + 998;
    setForm({
      code: cat.code,
      name: cat.name,
      domain: cat.domain,
      description: cat.description || '',
      codePrefix: cat.code_prefix || '',
      codeStart: String(start),
      codeEnd: String(end),
      nextCode: String(cat.next_code ?? start),
      codePadding: String(cat.code_padding ?? 0),
      autoGenerateCode: cat.auto_generate_code === 1,
      allowManualCode: cat.allow_manual_code === 1,
      isActive: cat.is_active === 1,
    });
    setModalOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        code: form.code.trim().toUpperCase(),
        name: form.name.trim(),
        domain: form.domain,
        description: form.description.trim() || null,
        codePrefix: form.codePrefix.trim().toUpperCase(),
        codeStart: Number(form.codeStart),
        codeEnd: Number(form.codeEnd),
        nextCode: form.nextCode.trim() ? Number(form.nextCode) : Number(form.codeStart),
        codePadding: Number(form.codePadding || 0),
        autoGenerateCode: form.autoGenerateCode,
        allowManualCode: form.allowManualCode,
        isActive: form.isActive,
      };
      if (editing) {
        return apiRequest<{ category: ProductCategoryItem; recodedCount?: number }>(`/api/products/categories/${editing.id}`, {
          method: 'PUT',
          body: payload,
        });
      }
      return apiRequest<{ category: ProductCategoryItem; recodedCount?: number }>('/api/products/categories', {
        method: 'POST',
        body: payload,
      });
    },
    onSuccess: (res) => {
      setModalOpen(false);
      const recoded = res.recodedCount || 0;
      const rangeText = `${formatPreviewCode(res.category.code_start || 0, res.category.code_prefix, res.category.code_padding)}–${formatPreviewCode(res.category.code_end || 0, res.category.code_prefix, res.category.code_padding)}`;
      setFeedback({
        type: 'success',
        message: editing
          ? recoded > 0
            ? `Updated "${res.category.name}" to ${rangeText} and automatically reassigned ${recoded} existing product(s). Next code: ${res.category.usage.nextCodePreview || '—'}.`
            : `Updated category "${res.category.name}" and its product code range (${rangeText}).`
          : `Created category "${res.category.name}" with range ${rangeText}.`,
      });
      invalidateAll();
    },
    onError: (err: Error) => {
      setFeedback({ type: 'error', message: err.message || 'Unable to save category.' });
    },
  });

  const toggleStatusMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      apiRequest<{ category: ProductCategoryItem }>(`/api/products/categories/${id}/status`, {
        method: 'PATCH',
        body: { isActive },
      }),
    onSuccess: (res) => {
      setFeedback({
        type: 'success',
        message: `Category "${res.category.name}" is now ${res.category.is_active === 1 ? 'active' : 'inactive'}.`,
      });
      invalidateAll();
    },
    onError: (err: Error) => {
      setFeedback({ type: 'error', message: err.message || 'Unable to change category status.' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest<{ ok: boolean }>(`/api/products/categories/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setFeedback({ type: 'success', message: `Deleted category "${deleteTarget?.name || ''}".` });
      setDeleteTarget(null);
      invalidateAll();
    },
    onError: (err: Error) => {
      setFeedback({ type: 'error', message: err.message || 'Unable to delete category.' });
      setDeleteTarget(null);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!Number.isInteger(rangeStartNum) || rangeStartNum < 1) {
      setFeedback({ type: 'error', message: 'Range start must be a positive whole number.' });
      return;
    }
    if (!Number.isInteger(rangeEndNum) || rangeEndNum < rangeStartNum) {
      setFeedback({ type: 'error', message: 'Range end must be greater than or equal to range start.' });
      return;
    }
    if (clientOverlap) {
      setFeedback({
        type: 'error',
        message: `Range ${rangeStartNum}–${rangeEndNum} overlaps with "${clientOverlap.name}" (${clientOverlap.code_start}–${clientOverlap.code_end}).`,
      });
      return;
    }
    if (!form.autoGenerateCode && !form.allowManualCode) {
      setFeedback({ type: 'error', message: 'Enable at least one code entry mode (auto-generate or manual entry).' });
      return;
    }
    saveMutation.mutate();
  };

  return (
    <div className="space-y-5">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Product Categories & Code Ranges</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Define unique, non-overlapping product code ranges for each category. New products automatically receive the next available code inside their assigned range.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {!canEdit && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-md whitespace-nowrap">
              <Lock className="w-3.5 h-3.5" />
              Read-only access
            </span>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Category
            </button>
          )}
        </div>
      </div>

      {/* KPI summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-xs text-slate-500">Total Categories</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-semibold text-slate-900 tabular-nums">{summary.total}</span>
            <span className="text-xs text-slate-500 tabular-nums">{summary.activeCount} active</span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-xs text-slate-500">Auto-Generation Active</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-semibold text-slate-900 tabular-nums">{summary.autoCount}</span>
            <span className="text-xs text-slate-500">unique ranges</span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-xs text-slate-500">Assigned Products</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-semibold text-slate-900 tabular-nums">{summary.totalProducts}</span>
            <span className="text-xs text-slate-500">across catalog</span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-xs text-slate-500">Near Limit / Full</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className={`text-xl font-semibold tabular-nums ${summary.attentionCount > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
              {summary.attentionCount}
            </span>
            <span className="text-xs text-slate-500">{summary.attentionCount > 0 ? 'needs expansion' : 'all healthy'}</span>
          </div>
        </div>
      </div>

      {/* Feedback banner */}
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
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-current opacity-60 hover:opacity-100"
            aria-label="Dismiss message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main table container */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {/* Toolbar */}
        <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search category, code, prefix, or range..."
              className="w-full text-xs border border-slate-300 rounded-md pl-8 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0 self-start sm:self-auto">
            {(['all', 'active', 'inactive'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === tab ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab === 'all' ? 'All' : tab === 'active' ? 'Active' : 'Inactive'}
              </button>
            ))}
          </div>
        </div>

        {/* Table states */}
        {isLoading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : isError ? (
          <div className="p-8 text-center text-xs text-rose-700">
            {(error as Error)?.message || 'Failed to load product categories.'}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-900">No matching categories found</p>
            <p className="text-xs text-slate-500">
              {search ? 'Try clearing your search term or switching filters.' : 'Create your first category to assign a product code range.'}
            </p>
            {canEdit && !search && (
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800"
              >
                <Plus className="w-3.5 h-3.5" />
                Add First Category
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-600">
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Assigned Range</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Next Code</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Range Usage</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Generation Rule</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {filtered.map((cat) => {
                  const hasRange = cat.code_start !== null && cat.code_end !== null;
                  const rangeLabel = hasRange
                    ? `${formatPreviewCode(cat.code_start!, cat.code_prefix, cat.code_padding)}–${formatPreviewCode(cat.code_end!, cat.code_prefix, cat.code_padding)}`
                    : 'Not configured';
                  const modeText =
                    cat.auto_generate_code && cat.allow_manual_code
                      ? 'Auto or manual'
                      : cat.auto_generate_code
                        ? 'Auto only'
                        : 'Manual only';

                  return (
                    <tr key={cat.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{cat.name}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                          <span className="font-mono">{cat.code}</span>
                          <span aria-hidden="true">·</span>
                          <span>{DOMAIN_LABELS[cat.domain] || cat.domain}</span>
                          {cat.usage.totalProducts > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">
                                {cat.usage.totalProducts} {cat.usage.totalProducts === 1 ? 'product' : 'products'}
                              </span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-mono tabular-nums font-medium text-slate-900">{rangeLabel}</div>
                        {cat.code_prefix && (
                          <div className="text-[11px] text-slate-500">Prefix {cat.code_prefix}</div>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        {cat.usage.exhausted ? (
                          <span className="text-rose-700 font-medium">Range exhausted</span>
                        ) : cat.usage.nextCodePreview ? (
                          <span className="font-mono tabular-nums font-semibold text-blue-700">
                            {cat.usage.nextCodePreview}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        {hasRange ? (
                          <div className="w-32 space-y-1">
                            <div className="flex items-center justify-between text-[11px] text-slate-600 tabular-nums">
                              <span>
                                {cat.usage.inRangeCount} / {cat.usage.capacity}
                              </span>
                              <span>{cat.usage.remaining} left</span>
                            </div>
                            <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  cat.usage.exhausted
                                    ? 'bg-rose-600'
                                    : cat.usage.percentUsed >= 80
                                      ? 'bg-amber-500'
                                      : 'bg-blue-600'
                                }`}
                                style={{ width: `${Math.max(cat.usage.percentUsed, cat.usage.inRangeCount > 0 ? 4 : 0)}%` }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap text-slate-700">{modeText}</td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            cat.is_active === 1 ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {cat.is_active === 1 ? 'Active' : 'Inactive'}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {canEdit ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(cat)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:text-blue-700 hover:bg-blue-50 rounded-md transition-colors"
                              title="Edit category and code range"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={toggleStatusMutation.isPending}
                              onClick={() =>
                                toggleStatusMutation.mutate({ id: cat.id, isActive: cat.is_active !== 1 })
                              }
                              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors disabled:opacity-50"
                              title={cat.is_active === 1 ? 'Deactivate category' : 'Activate category'}
                              aria-label={cat.is_active === 1 ? `Deactivate ${cat.name}` : `Activate ${cat.name}`}
                            >
                              <Power className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(cat)}
                              className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-md transition-colors"
                              title={
                                cat.usage.totalProducts > 0
                                  ? 'Assigned to existing products — click for details'
                                  : 'Delete unused category'
                              }
                              aria-label={`Delete ${cat.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cat-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 sticky top-0 bg-white">
              <div>
                <h3 id="cat-modal-title" className="text-sm font-semibold text-slate-900">
                  {editing ? `Edit Category — ${editing.name}` : 'Add Product Category'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure category metadata and its unique numeric product code range.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-5">
              {/* Category Identity */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Category Name <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        name: nextName,
                        code:
                          !editing && !prev.code
                            ? `CAT-${nextName
                                .toUpperCase()
                                .replace(/[^A-Z0-9]+/g, '')
                                .slice(0, 6)}`
                            : prev.code,
                      }));
                    }}
                    placeholder="e.g. Medicine"
                    className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Category Code <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.code}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '') }))
                    }
                    placeholder="e.g. CAT-MED"
                    className="w-full text-xs font-mono border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Domain / Department Type</label>
                  <select
                    value={form.domain}
                    onChange={(e) => setForm((prev) => ({ ...prev, domain: e.target.value }))}
                    className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  >
                    {domains.map((d) => (
                      <option key={d} value={d}>
                        {DOMAIN_LABELS[d] || d}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={form.isActive ? 'active' : 'inactive'}
                    onChange={(e) => setForm((prev) => ({ ...prev, isActive: e.target.value === 'active' }))}
                    className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Description (Optional)</label>
                  <input
                    type="text"
                    value={form.description}
                    onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                    placeholder="Short note describing which products belong in this category"
                    className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
              </div>

              {/* Code Range Section */}
              <div className="pt-4 border-t border-slate-200 space-y-4">
                <div>
                  <h4 className="text-xs font-semibold text-slate-900">Product Code Range & Generation Rules</h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Ranges must be globally unique across your organization (for example, Medicine: 1001–1999, Frames: 2001–2999).
                  </p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Range Start <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={form.codeStart}
                      onChange={(e) => {
                        const val = e.target.value;
                        setForm((prev) => ({
                          ...prev,
                          codeStart: val,
                          nextCode: !editing || prev.nextCode === prev.codeStart ? val : prev.nextCode,
                        }));
                      }}
                      className="w-full text-xs font-mono tabular-nums border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Range End <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={form.codeEnd}
                      onChange={(e) => setForm((prev) => ({ ...prev, codeEnd: e.target.value }))}
                      className="w-full text-xs font-mono tabular-nums border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Next Sequence</label>
                    <input
                      type="number"
                      min={1}
                      value={form.nextCode}
                      onChange={(e) => setForm((prev) => ({ ...prev, nextCode: e.target.value }))}
                      className="w-full text-xs font-mono tabular-nums border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Zero Padding</label>
                    <input
                      type="number"
                      min={0}
                      max={12}
                      value={form.codePadding}
                      onChange={(e) => setForm((prev) => ({ ...prev, codePadding: e.target.value }))}
                      className="w-full text-xs font-mono tabular-nums border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Optional Prefix</label>
                    <input
                      type="text"
                      maxLength={16}
                      value={form.codePrefix}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          codePrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
                        }))
                      }
                      placeholder="Leave blank for numeric (e.g. 1001) or MED-"
                      className="w-full text-xs font-mono border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>

                  {/* Format Preview */}
                  <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-md text-xs">
                    {previewInfo ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">Preview:</span>
                        <span className="font-mono tabular-nums text-slate-900">
                          {previewInfo.startFormatted} · next <strong className="text-blue-700">{previewInfo.nextFormatted}</strong> · {previewInfo.endFormatted}
                        </span>
                      </div>
                    ) : (
                      <span className="text-rose-700">Enter a valid numeric start and end range.</span>
                    )}
                    {previewInfo && (
                      <div className="text-[11px] text-slate-500 text-right mt-0.5 tabular-nums">
                        Capacity: {previewInfo.capacity.toLocaleString()} unique product codes
                      </div>
                    )}
                  </div>
                </div>

                {clientOverlap && (
                  <div className="flex items-start gap-2 p-2.5 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-800">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      Overlaps with <strong>{clientOverlap.name}</strong> ({clientOverlap.code_start}–{clientOverlap.code_end}). Choose a non-overlapping range.
                    </span>
                  </div>
                )}

                {rangeTooSmall && previewInfo && (
                  <div className="flex items-start gap-2 p-2.5 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-800">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      This range holds only <strong>{previewInfo.capacity}</strong> codes, but <strong>{editing?.name}</strong> has{' '}
                      <strong>{existingCount}</strong> existing product(s). Expand the range to fit all existing products.
                    </span>
                  </div>
                )}

                {configWillChange && !rangeTooSmall && !clientOverlap && previewInfo && (
                  <div className="flex items-start gap-2 p-2.5 rounded-md bg-blue-50 border border-blue-200 text-xs text-blue-900">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-blue-700" />
                    <span>
                      Saving will automatically update all <strong>{existingCount}</strong> existing product(s) in{' '}
                      <strong>{editing?.name}</strong> sequentially starting at{' '}
                      <span className="font-mono font-semibold">{previewInfo.startFormatted}</span> (through{' '}
                      <span className="font-mono font-semibold">
                        {formatPreviewCode(rangeStartNum + existingCount - 1, form.codePrefix, paddingNum)}
                      </span>
                      ). Future products will continue from{' '}
                      <span className="font-mono font-semibold">
                        {formatPreviewCode(rangeStartNum + existingCount, form.codePrefix, paddingNum)}
                      </span>.
                    </span>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center gap-4 text-xs pt-1">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.autoGenerateCode}
                      onChange={(e) => setForm((prev) => ({ ...prev, autoGenerateCode: e.target.checked }))}
                      className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <span className="text-slate-700">Auto-generate codes when adding products</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.allowManualCode}
                      onChange={(e) => setForm((prev) => ({ ...prev, allowManualCode: e.target.checked }))}
                      className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <span className="text-slate-700">Allow manual entry within assigned range</span>
                  </label>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saveMutation.isPending || Boolean(clientOverlap) || rangeTooSmall}
                  className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50"
                >
                  {saveMutation.isPending
                    ? 'Saving...'
                    : configWillChange && !rangeTooSmall
                      ? `Save & Update ${existingCount} Products`
                      : editing
                        ? 'Save Changes'
                        : 'Create Category'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete / Deactivate Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              {deleteTarget.usage.totalProducts > 0
                ? `Cannot Delete "${deleteTarget.name}"`
                : `Delete "${deleteTarget.name}"?`}
            </h3>
            {deleteTarget.usage.totalProducts > 0 ? (
              <p className="text-xs text-slate-600 leading-relaxed">
                This category currently has{' '}
                <strong className="text-slate-900">{deleteTarget.usage.totalProducts}</strong> assigned product(s).
                To preserve historical records and code integrity, delete is disabled—you can deactivate it instead so no new products are added under it.
              </p>
            ) : (
              <p className="text-xs text-slate-600 leading-relaxed">
                No products are assigned to this category. Deleting it frees its code range (
                <span className="font-mono">
                  {deleteTarget.code_start}–{deleteTarget.code_end}
                </span>
                ) for reuse by another category.
              </p>
            )}
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              {deleteTarget.usage.totalProducts > 0 ? (
                <button
                  type="button"
                  disabled={toggleStatusMutation.isPending}
                  onClick={() => {
                    toggleStatusMutation.mutate({ id: deleteTarget.id, isActive: false });
                    setDeleteTarget(null);
                  }}
                  className="px-4 py-2 text-xs font-semibold bg-amber-600 text-white rounded-md hover:bg-amber-700 disabled:opacity-50"
                >
                  Deactivate Category
                </button>
              ) : (
                <button
                  type="button"
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate(deleteTarget.id)}
                  className="px-4 py-2 text-xs font-semibold bg-rose-600 text-white rounded-md hover:bg-rose-700 disabled:opacity-50"
                >
                  {deleteMutation.isPending ? 'Deleting...' : 'Delete Category'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
