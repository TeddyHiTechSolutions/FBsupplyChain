import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Building2,
  CheckCircle2,
  Database,
  FileImage,
  Globe,
  Layers,
  Lock,
  Mail,
  MapPin,
  Network,
  Phone,
  Save,
  Settings,
  Trash2,
  Upload,
  AlertCircle,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import { OrganizationProfile, useAuth } from '../context/AuthContext';
import { ProductCategoriesSettingsTab } from '../components/settings/ProductCategoriesSettingsTab';
import { DepartmentManagementTab } from '../components/settings/DepartmentManagementTab';

const CURRENCIES = [
  { code: 'ETB', label: 'ETB — Ethiopian Birr' },
  { code: 'USD', label: 'USD — US Dollar' },
  { code: 'EUR', label: 'EUR — Euro' },
  { code: 'GBP', label: 'GBP — British Pound' },
  { code: 'KES', label: 'KES — Kenyan Shilling' },
  { code: 'UGX', label: 'UGX — Ugandan Shilling' },
  { code: 'TZS', label: 'TZS — Tanzanian Shilling' },
  { code: 'ZAR', label: 'ZAR — South African Rand' },
  { code: 'AED', label: 'AED — UAE Dirham' },
  { code: 'SAR', label: 'SAR — Saudi Riyal' },
];

const COSTING_METHODS = [
  { value: 'FEFO_WEIGHTED_AVG', label: 'FEFO + Weighted Average (Recommended for Clinical)' },
  { value: 'FIFO', label: 'FIFO — First In, First Out' },
  { value: 'WEIGHTED_AVG', label: 'Weighted Average Cost' },
];

const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

interface DbStatusResponse {
  activeEngine: string;
  mysql: {
    configured: boolean;
    connected: boolean;
    host?: string;
    port?: number;
    database?: string;
    serverVersion?: string;
    tableCount?: number;
    latencyMs?: number;
    errorCode?: string;
    message: string;
  };
}

export function CompanySettingsPage() {
  const { refreshOrgSummary, can } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');
  const activeTab: 'company' | 'categories' | 'departments' =
    rawTab === 'categories' ? 'categories' : rawTab === 'departments' ? 'departments' : 'company';
  const setActiveTab = (tab: 'company' | 'categories' | 'departments') => {
    const next = new URLSearchParams(searchParams);
    if (tab === 'company') {
      next.delete('tab');
    } else {
      next.set('tab', tab);
    }
    setSearchParams(next, { replace: true });
  };
  const canEdit = can('company_settings:update', 'company_settings:manage', 'org:write');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['company-settings'],
    queryFn: () => apiRequest<{ organization: OrganizationProfile }>('/api/org/company-settings'),
  });

  const { data: dbStatus, refetch: refetchDbStatus, isFetching: checkingDb } = useQuery({
    queryKey: ['rbac-db-status'],
    queryFn: () => apiRequest<DbStatusResponse>('/api/rbac/db-status'),
  });

  const [form, setForm] = useState({
    name: '',
    currency: 'ETB',
    costingMethod: 'FEFO_WEIGHTED_AVG' as 'FEFO_WEIGHTED_AVG' | 'FIFO' | 'WEIGHTED_AVG',
    tin: '',
    vatNumber: '',
    phone: '',
    email: '',
    website: '',
    address: '',
    logoDataUrl: '' as string,
  });

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    const org = data?.organization;
    if (!org) return;
    setForm({
      name: org.name || '',
      currency: org.currency || 'ETB',
      costingMethod: (org.costing_method as 'FEFO_WEIGHTED_AVG' | 'FIFO' | 'WEIGHTED_AVG') || 'FEFO_WEIGHTED_AVG',
      tin: org.tin || org.tax_id || '',
      vatNumber: org.vat_number || '',
      phone: org.phone || '',
      email: org.email || '',
      website: org.website || '',
      address: org.address || '',
      logoDataUrl: org.logo_data_url || '',
    });
  }, [data]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ ok: boolean; organization: OrganizationProfile }>('/api/org/company-settings', {
        method: 'PUT',
        body: {
          name: form.name.trim(),
          currency: form.currency.trim().toUpperCase(),
          costingMethod: form.costingMethod,
          tin: form.tin.trim() || null,
          taxId: form.tin.trim() || null,
          vatNumber: form.vatNumber.trim() || null,
          phone: form.phone.trim() || null,
          email: form.email.trim() || null,
          website: form.website.trim() || null,
          address: form.address.trim() || null,
          logoDataUrl: form.logoDataUrl || null,
        },
      }),
    onSuccess: async () => {
      setFeedback({ type: 'success', message: 'Company configuration saved and applied to invoices, receipts, and reports.' });
      await Promise.all([refetch(), refreshOrgSummary()]);
    },
    onError: (err: Error) => {
      setFeedback({ type: 'error', message: err.message || 'Unable to save company settings.' });
    },
  });

  const handleLogoFile = (file: File | null | undefined) => {
    if (!file) return;
    setFeedback(null);
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      setFeedback({ type: 'error', message: 'Please upload a PNG, JPEG, or WebP logo image (SVG files are not permitted).' });
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setFeedback({ type: 'error', message: 'Logo image must be 2 MB or smaller.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => ({ ...prev, logoDataUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (form.name.trim().length < 2) {
      setFeedback({ type: 'error', message: 'Company name must be at least 2 characters.' });
      return;
    }
    if (form.website.trim() && !/^https?:\/\/.+/i.test(form.website.trim())) {
      setFeedback({ type: 'error', message: 'Website URL must start with http:// or https://.' });
      return;
    }
    saveMutation.mutate();
  };

  if (isLoading && activeTab === 'company') {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-6 text-sm text-slate-500">
        Loading app settings...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2">
            <Settings className="w-5 h-5 text-blue-700" />
            App Settings
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage company identity, tax profile, departments, product categories, and unique product code rules.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0 self-start md:self-auto overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => setActiveTab('company')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'company' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            Company Profile
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('categories')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'categories' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Product Categories & Codes
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('departments')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'departments' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Network className="w-3.5 h-3.5" />
            Departments
          </button>
        </div>
      </div>

      {activeTab === 'categories' ? (
        <ProductCategoriesSettingsTab />
      ) : activeTab === 'departments' ? (
        <DepartmentManagementTab />
      ) : (
        <>
          {!canEdit && (
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-md">
              <Lock className="w-3.5 h-3.5" />
              Read-only access for company profile
            </div>
          )}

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
              <span>{feedback.message}</span>
            </div>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <form onSubmit={handleSubmit} className="xl:col-span-2 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
          {/* Logo Section */}
          <div className="p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FileImage className="w-4 h-4 text-slate-500" />
              Company Logo
            </h2>
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <div className="w-24 h-24 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                {form.logoDataUrl ? (
                  <img src={form.logoDataUrl} alt="Company logo preview" className="w-full h-full object-contain p-1.5" />
                ) : (
                  <Building2 className="w-8 h-8 text-slate-300" />
                )}
              </div>
              <div className="space-y-2 flex-1">
                <p className="text-xs text-slate-600">
                  Displayed on the ERP header, A4 invoices, Thermal 80mm POS receipts, and official reports. Accepts PNG, JPEG, or WebP up to 2 MB.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    disabled={!canEdit}
                    onChange={(e) => {
                      handleLogoFile(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {form.logoDataUrl ? 'Replace Logo' : 'Upload Logo'}
                  </button>
                  {form.logoDataUrl && canEdit && (
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, logoDataUrl: '' }))}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Core Identity & Tax Fields */}
          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Company / Organization Name <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                required
                disabled={!canEdit}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. District Eye Hospital Group"
                className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">TIN (Tax Identification Number)</label>
              <input
                type="text"
                disabled={!canEdit}
                value={form.tin}
                onChange={(e) => setForm({ ...form, tin: e.target.value })}
                placeholder="0012345678"
                className="w-full text-xs font-mono border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">VAT Registration Number</label>
              <input
                type="text"
                disabled={!canEdit}
                value={form.vatNumber}
                onChange={(e) => setForm({ ...form, vatNumber: e.target.value })}
                placeholder="VAT-00987654"
                className="w-full text-xs font-mono border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number</label>
              <div className="relative">
                <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="+251 11 123 4567"
                  className="w-full text-xs border border-slate-300 rounded-md pl-8 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email Address</label>
              <div className="relative">
                <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="email"
                  disabled={!canEdit}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="info@hospital.org"
                  className="w-full text-xs border border-slate-300 rounded-md pl-8 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Website</label>
              <div className="relative">
                <Globe className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="url"
                  disabled={!canEdit}
                  value={form.website}
                  onChange={(e) => setForm({ ...form, website: e.target.value })}
                  placeholder="https://www.hospital.org"
                  className="w-full text-xs border border-slate-300 rounded-md pl-8 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Company Address</label>
              <div className="relative">
                <MapPin className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <textarea
                  rows={2}
                  disabled={!canEdit}
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  placeholder="Street, District, City, Country"
                  className="w-full text-xs border border-slate-300 rounded-md pl-8 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Default Currency</label>
              <select
                disabled={!canEdit}
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
                className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
              >
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Inventory Costing Method</label>
              <select
                disabled={!canEdit}
                value={form.costingMethod}
                onChange={(e) =>
                  setForm({ ...form, costingMethod: e.target.value as 'FEFO_WEIGHTED_AVG' | 'FIFO' | 'WEIGHTED_AVG' })
                }
                className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
              >
                {COSTING_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {canEdit && (
            <div className="px-5 py-3.5 bg-slate-50 flex items-center justify-between gap-3">
              <span className="text-[11px] text-slate-500">
                Changes are isolated to tenant <span className="font-mono font-medium text-slate-700">{data?.organization.code}</span> and logged in the audit trail.
              </span>
              <button
                type="submit"
                disabled={saveMutation.isPending}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                {saveMutation.isPending ? 'Saving...' : 'Save Company Settings'}
              </button>
            </div>
          )}
        </form>

        {/* Right column: Document Header Preview & MySQL Status */}
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">Invoice & Receipt Header Preview</h2>
            <div className="border border-slate-200 rounded-md p-4 bg-slate-50/70 space-y-2.5">
              <div className="flex items-start gap-3">
                {form.logoDataUrl ? (
                  <img
                    src={form.logoDataUrl}
                    alt="Preview logo"
                    className="h-11 max-w-[90px] object-contain rounded border border-slate-200 bg-white p-1 shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 rounded bg-[#0F1E36] text-white flex items-center justify-center shrink-0">
                    <Building2 className="w-5 h-5" />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 truncate">{form.name || 'Company Name'}</div>
                  <div className="text-[11px] text-slate-600">{form.address || 'Company street address'}</div>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-200 text-[11px] text-slate-600 space-y-0.5 font-mono">
                <div>TIN: {form.tin || '—'}</div>
                <div>VAT: {form.vatNumber || '—'}</div>
                <div>Currency: {form.currency}</div>
              </div>
              <div className="text-[11px] text-slate-500 flex flex-col gap-0.5">
                {form.phone && <span>Tel: {form.phone}</span>}
                {form.email && <span>{form.email}</span>}
                {form.website && <span>{form.website}</span>}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Database className="w-4 h-4 text-slate-500" />
                Database Configuration
              </h2>
              <button
                type="button"
                onClick={() => void refetchDbStatus()}
                disabled={checkingDb}
                className="text-[11px] font-medium text-blue-700 hover:underline disabled:opacity-50"
              >
                {checkingDb ? 'Checking...' : 'Recheck'}
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Active Runtime Engine</span>
                <span className="font-mono font-medium text-slate-800">{dbStatus?.activeEngine || 'SQLITE_WAL'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">MySQL Configured (.env)</span>
                <span className="font-medium text-slate-800">{dbStatus?.mysql.configured ? 'Yes' : 'No'}</span>
              </div>
              {dbStatus?.mysql.host && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Target Host</span>
                  <span className="font-mono text-slate-800 truncate">
                    {dbStatus.mysql.host}:{dbStatus.mysql.port}
                  </span>
                </div>
              )}
              {dbStatus?.mysql.database && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Target Database</span>
                  <span className="font-mono text-slate-800 truncate">{dbStatus.mysql.database}</span>
                </div>
              )}
              {dbStatus?.mysql.serverVersion && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Server Version</span>
                  <span className="font-mono text-slate-800 truncate">{dbStatus.mysql.serverVersion}</span>
                </div>
              )}
              {typeof dbStatus?.mysql.tableCount === 'number' && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Tables Found</span>
                  <span className="font-mono text-slate-800">{dbStatus.mysql.tableCount}</span>
                </div>
              )}
              <div
                className={`mt-2 p-2.5 rounded border text-[11px] ${
                  dbStatus?.mysql.connected
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50 border-amber-200 text-amber-800'
                }`}
              >
                {dbStatus?.mysql.message || 'Checking connection...'}
              </div>
            </div>
          </div>
        </div>
      </div>
        </>
      )}
    </div>
  );
}
