import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../api/client';
import { DataTable } from '../components/DataTable';

interface ProductRow {
  id: string;
  product_code: string;
  sku: string;
  barcode: string | null;
  name: string;
  generic_name: string | null;
  category_name: string;
  category_domain: string;
  manufacturer: string | null;
  brand: string | null;
  purchase_uom: string;
  issue_uom: string;
  conversion_factor: number;
  reorder_level: number;
  batch_tracked: number;
  expiry_tracked: number;
  standard_cost: number;
  selling_price: number;
}

interface CatalogResponse {
  products: ProductRow[];
  categories: Array<{ id: string; code: string; name: string; domain: string }>;
  uoms: Array<{ id: string; code: string; name: string }>;
  suppliers: Array<{ id: string; code: string; name: string; contact_person: string; email: string; payment_terms: string }>;
}

export function ProductsPage() {
  const qc = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [catFilter, setCatFilter] = useState('');
  const [msg, setMsg] = useState('');

  const [form, setForm] = useState({
    categoryId: '',
    productCode: '',
    sku: '',
    name: '',
    genericName: '',
    manufacturer: '',
    purchaseUom: 'UNIT',
    issueUom: 'UNIT',
    conversionFactor: 1,
    reorderLevel: 15,
    standardCost: 25,
    sellingPrice: 55,
    batchTracked: true,
    expiryTracked: true,
  });

  const { data, isLoading } = useQuery({
    queryKey: ['products-catalog', catFilter],
    queryFn: () => apiRequest<CatalogResponse>(`/api/products/catalog?categoryId=${catFilter}`),
  });

  const createProd = useMutation({
    mutationFn: () =>
      apiRequest('/api/products', {
        method: 'POST',
        body: {
          ...form,
          categoryId: form.categoryId || data?.categories[0]?.id,
          conversionFactor: Number(form.conversionFactor),
          reorderLevel: Number(form.reorderLevel),
          standardCost: Number(form.standardCost),
          sellingPrice: Number(form.sellingPrice),
        },
      }),
    onSuccess: () => {
      setMsg('Ophthalmic product registered in central catalog.');
      setShowAdd(false);
      void qc.invalidateQueries({ queryKey: ['products-catalog'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Ophthalmic Product & Item Master</h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Centralized catalog for IOLs, Pharmaceuticals, Surgical Consumables, Optical Frames, Lenses & Workshop Blanks
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((s) => !s)}
          className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-md hover:bg-blue-800 whitespace-nowrap shrink-0"
        >
          {showAdd ? 'Close Form' : 'Register New Product'}
        </button>
      </div>

      {msg && <div className="p-3 bg-blue-50 border border-blue-200 rounded text-xs text-blue-900">{msg}</div>}

      {showAdd && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createProd.mutate();
          }}
          className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
            <select
              value={form.categoryId || data?.categories[0]?.id || ''}
              onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
              className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              {data?.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Product Code</label>
            <input
              required
              placeholder="IOL-240"
              value={form.productCode}
              onChange={(e) => setForm({ ...form, productCode: e.target.value.toUpperCase() })}
              className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">SKU</label>
            <input
              required
              placeholder="IOL-SN60-240"
              value={form.sku}
              onChange={(e) => setForm({ ...form, sku: e.target.value.toUpperCase() })}
              className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Product Name</label>
            <input
              required
              placeholder="Aspheric IOL +24.0D"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Generic / Spec Name</label>
            <input
              value={form.genericName}
              onChange={(e) => setForm({ ...form, genericName: e.target.value })}
              className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Manufacturer</label>
            <input
              value={form.manufacturer}
              onChange={(e) => setForm({ ...form, manufacturer: e.target.value })}
              className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Purchase / Issue UOM</label>
            <div className="flex gap-2">
              <input
                value={form.purchaseUom}
                onChange={(e) => setForm({ ...form, purchaseUom: e.target.value.toUpperCase() })}
                className="w-1/2 px-2 py-2 text-xs border border-slate-300 rounded-md font-mono"
              />
              <input
                value={form.issueUom}
                onChange={(e) => setForm({ ...form, issueUom: e.target.value.toUpperCase() })}
                className="w-1/2 px-2 py-2 text-xs border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Std Cost / Sell Price</label>
            <div className="flex gap-2">
              <input
                type="number"
                step="0.01"
                value={form.standardCost}
                onChange={(e) => setForm({ ...form, standardCost: Number(e.target.value) })}
                className="w-1/2 px-2 py-2 text-xs border border-slate-300 rounded-md font-mono"
              />
              <input
                type="number"
                step="0.01"
                value={form.sellingPrice}
                onChange={(e) => setForm({ ...form, sellingPrice: Number(e.target.value) })}
                className="w-1/2 px-2 py-2 text-xs border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>
          <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-4 pt-2">
            <div className="flex items-center gap-5 text-xs">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.batchTracked}
                  onChange={(e) => setForm({ ...form, batchTracked: e.target.checked })}
                />
                Batch Tracked
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.expiryTracked}
                  onChange={(e) => setForm({ ...form, expiryTracked: e.target.checked })}
                />
                Expiry & FEFO Tracked
              </label>
            </div>
            <button
              type="submit"
              disabled={createProd.isPending}
              className="px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-md hover:bg-slate-800"
            >
              Save Product to Catalog
            </button>
          </div>
        </form>
      )}

      {isLoading ? (
        <div className="h-48 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : (
        <DataTable
          data={data?.products || []}
          rowKey={(r) => r.id}
          searchPlaceholder="Search SKU, product name, generic name..."
          searchPredicate={(r, q) =>
            r.name.toLowerCase().includes(q) ||
            r.sku.toLowerCase().includes(q) ||
            (r.generic_name || '').toLowerCase().includes(q)
          }
          actions={
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="w-full sm:w-auto px-2.5 py-2 sm:py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="">All Categories</option>
              {data?.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          }
          columns={[
            {
              key: 'sku',
              header: 'SKU & Code',
              render: (r) => (
                <div>
                  <div className="font-mono text-xs font-semibold text-slate-900">{r.sku}</div>
                  <div className="font-mono text-[11px] text-slate-500">{r.product_code}</div>
                </div>
              ),
            },
            {
              key: 'name',
              header: 'Product & Specification',
              render: (r) => (
                <div>
                  <div className="font-medium text-slate-900 text-xs">{r.name}</div>
                  <div className="text-[11px] text-slate-500">
                    {r.category_name} · {r.manufacturer || 'Standard'}
                  </div>
                </div>
              ),
            },
            {
              key: 'uom',
              header: 'UOM',
              render: (r) => (
                <span className="text-xs font-mono text-slate-700">
                  {r.purchase_uom} → {r.issue_uom} (×{r.conversion_factor})
                </span>
              ),
            },
            {
              key: 'tracking',
              header: 'Controls',
              render: (r) => (
                <span className="text-xs text-slate-600">
                  {r.batch_tracked ? 'Batch' : 'Non-Batch'} · {r.expiry_tracked ? 'FEFO Expiry' : 'No Expiry'}
                </span>
              ),
            },
            {
              key: 'cost',
              header: 'Std Cost',
              align: 'right',
              render: (r) => <span className="font-mono text-xs">${r.standard_cost.toFixed(2)}</span>,
            },
            {
              key: 'price',
              header: 'Sell Price',
              align: 'right',
              render: (r) => <span className="font-mono text-xs font-semibold">${r.selling_price.toFixed(2)}</span>,
            },
          ]}
        />
      )}
    </div>
  );
}
