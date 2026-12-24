import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Barcode, Plus, Tag } from 'lucide-react';
import { apiRequest } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type { PrintableDocumentData } from '../DocumentViewer';
import type { OpticalCatalogProduct } from './types';

interface CatalogResponse {
  products: OpticalCatalogProduct[];
  priceRules: Array<{
    id: string;
    product_id: string;
    sku: string;
    product_name: string;
    branch_name: string | null;
    price_tier: string;
    unit_price: number;
    promo_price: number | null;
    updated_by: string;
  }>;
  priceHistory: Array<{
    id: string;
    sku: string;
    product_name: string;
    price_tier: string;
    old_price: number;
    new_price: number;
    changed_by: string;
    changed_at: string;
  }>;
  canViewCosts: boolean;
}

export function OpticalCatalogPricingTab({ onPrintDoc }: { onPrintDoc: (doc: PrintableDocumentData) => void }) {
  const { orgSummary } = useAuth();
  const qc = useQueryClient();

  const [view, setView] = useState<'frames' | 'lenses' | 'pricing'>('frames');
  const [msg, setMsg] = useState('');

  // Quick Add Frame Form
  const [fSku, setFSku] = useState('');
  const [fName, setFName] = useState('');
  const [fBrand, setFBrand] = useState('Silhouette');
  const [fModel, setFModel] = useState('Vista-52');
  const [fType, setFType] = useState<'FULL_RIM' | 'HALF_RIM' | 'RIMLESS'>('FULL_RIM');
  const [fMat, setFMat] = useState('Titanium');
  const [fColor, setFColor] = useState('Matte Black');
  const [fTier, setFTier] = useState<'BUDGET' | 'STANDARD' | 'DESIGNER' | 'LUXURY'>('DESIGNER');
  const [fPrice, setFPrice] = useState(195);
  const [fCost, setFCost] = useState(72);

  // Quick Add Lens Form
  const [lSku, setLSku] = useState('');
  const [lName, setLName] = useState('');
  const [lType, setLType] = useState<'SINGLE_VISION' | 'BIFOCAL' | 'PROGRESSIVE' | 'PHOTOCHROMIC' | 'BLUE_LIGHT'>('PROGRESSIVE');
  const [lIndex, setLIndex] = useState<'1.50' | '1.56' | '1.60' | '1.67' | '1.74'>('1.67');
  const [lCustom, setLCustom] = useState(true);
  const [lPrice, setLPrice] = useState(290);
  const [lCost, setLCost] = useState(95);

  // Pricing Rule Form
  const [pProdId, setPProdId] = useState('');
  const [pBranchId, setPBranchId] = useState('');
  const [pTier, setPTier] = useState<'RETAIL' | 'WHOLESALE' | 'INSURANCE'>('RETAIL');
  const [pUnit, setPUnit] = useState(210);
  const [pPromo, setPPromo] = useState('');

  const catalog = useQuery({
    queryKey: ['optical-catalog-mgr'],
    queryFn: () => apiRequest<CatalogResponse>('/api/optical/catalog'),
  });

  const optWh = orgSummary?.warehouses.find((w) => w.warehouse_type === 'OPTICAL_SHOP') || orgSummary?.warehouses[0];

  const createFrame = useMutation({
    mutationFn: () =>
      apiRequest<{ id: string; productCode: string; sku: string }>('/api/optical/frames', {
        method: 'POST',
        body: {
          sku: fSku.trim() || undefined,
          barcode: `8907${Date.now().toString().slice(-8)}`,
          name: fName,
          brand: fBrand,
          model: fModel,
          frameType: fType,
          material: fMat,
          color: fColor,
          tier: fTier,
          sellingPrice: Number(fPrice),
          standardCost: Number(fCost),
          warehouseId: optWh?.id,
          openingStock: 10,
        },
      }),
    onSuccess: (res) => {
      setMsg(`New optical frame added with code ${res.productCode} (SKU ${res.sku}) & stocked in dispensary.`);
      setFSku('');
      setFName('');
      void qc.invalidateQueries({ queryKey: ['optical-catalog-mgr'] });
      void qc.invalidateQueries({ queryKey: ['optical-pos-catalog'] });
      void qc.invalidateQueries({ queryKey: ['product-categories-settings'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const createLens = useMutation({
    mutationFn: () =>
      apiRequest<{ id: string; productCode: string; sku: string }>('/api/optical/lenses', {
        method: 'POST',
        body: {
          sku: lSku.trim() || undefined,
          name: lName,
          lensType: lType,
          lensIndex: lIndex,
          isCustomLab: lCustom,
          sellingPrice: Number(lPrice),
          standardCost: Number(lCost),
          warehouseId: optWh?.id,
          openingStock: 12,
        },
      }),
    onSuccess: (res) => {
      setMsg(`New optical lens added with code ${res.productCode} (SKU ${res.sku}).`);
      setLSku('');
      setLName('');
      void qc.invalidateQueries({ queryKey: ['optical-catalog-mgr'] });
      void qc.invalidateQueries({ queryKey: ['optical-pos-catalog'] });
      void qc.invalidateQueries({ queryKey: ['product-categories-settings'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const savePriceRule = useMutation({
    mutationFn: () =>
      apiRequest('/api/optical/price-rules', {
        method: 'POST',
        body: {
          productId: pProdId || catalog.data?.products[0]?.id,
          branchId: pBranchId || null,
          priceTier: pTier,
          unitPrice: Number(pUnit),
          promoPrice: pPromo ? Number(pPromo) : null,
        },
      }),
    onSuccess: () => {
      setMsg('Optical pricing rule updated & price history logged.');
      void qc.invalidateQueries({ queryKey: ['optical-catalog-mgr'] });
      void qc.invalidateQueries({ queryKey: ['optical-pos-catalog'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const frames = (catalog.data?.products || []).filter((p) =>
    ['OPTICAL_FRAME', 'OPTICAL_SUNGLASSES', 'OPTICAL_READERS'].includes(p.category_domain),
  );
  const lenses = (catalog.data?.products || []).filter((p) => p.category_domain === 'OPTICAL_LENS');
  const showCosts = Boolean(catalog.data?.canViewCosts);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 bg-slate-100 rounded-lg border border-slate-200 text-xs">
          {(
            [
              ['frames', `Frames & Eyewear (${frames.length})`],
              ['lenses', `Lens Catalog & Specs (${lenses.length})`],
              ['pricing', 'Pricing Rules & Profit Margins'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setView(k)}
              className={`px-3 py-1.5 rounded-md font-medium ${view === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {!showCosts && (
          <div className="text-[11px] text-slate-500">Purchase cost & gross margin columns hidden by role policy.</div>
        )}
      </div>

      {msg && <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-md text-xs text-blue-900">{msg}</div>}

      {view === 'frames' && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createFrame.mutate();
            }}
            className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 items-end text-xs"
          >
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">SKU</label>
              <input required value={fSku} onChange={(e) => setFSku(e.target.value)} placeholder="OPT-FRM-301" className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-slate-600 mb-1">Frame Name / Model Description</label>
              <input required value={fName} onChange={(e) => setFName(e.target.value)} placeholder="Titanium Half-Rim Vista 52-18-142" className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Rim / Tier</label>
              <div className="flex gap-1">
                <select value={fType} onChange={(e) => setFType(e.target.value as 'FULL_RIM' | 'HALF_RIM' | 'RIMLESS')} className="w-1/2 px-1.5 py-1.5 border border-slate-300 rounded bg-white">
                  <option value="FULL_RIM">Full Rim</option>
                  <option value="HALF_RIM">Half Rim</option>
                  <option value="RIMLESS">Rimless</option>
                </select>
                <select value={fTier} onChange={(e) => setFTier(e.target.value as 'BUDGET' | 'STANDARD' | 'DESIGNER' | 'LUXURY')} className="w-1/2 px-1.5 py-1.5 border border-slate-300 rounded bg-white">
                  <option value="BUDGET">Budget</option>
                  <option value="STANDARD">Standard</option>
                  <option value="DESIGNER">Designer</option>
                  <option value="LUXURY">Luxury</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Brand / Color</label>
              <div className="flex gap-1">
                <input value={fBrand} onChange={(e) => setFBrand(e.target.value)} className="w-1/2 px-2 py-1.5 border border-slate-300 rounded" />
                <input value={fColor} onChange={(e) => setFColor(e.target.value)} className="w-1/2 px-2 py-1.5 border border-slate-300 rounded" />
              </div>
            </div>
            <div className="flex gap-2 items-end">
              <label className="flex-1 text-[11px] text-slate-600">
                Retail $
                <input type="number" min={1} value={fPrice} onChange={(e) => setFPrice(Number(e.target.value))} className="w-full mt-1 px-2 py-1.5 border border-slate-300 rounded font-mono" />
              </label>
              {showCosts && (
                <label className="flex-1 text-[11px] text-slate-600">
                  Cost $
                  <input type="number" min={0} value={fCost} onChange={(e) => setFCost(Number(e.target.value))} className="w-full mt-1 px-2 py-1.5 border border-slate-300 rounded font-mono" />
                </label>
              )}
              <button type="submit" disabled={createFrame.isPending} className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-700 text-white font-semibold rounded hover:bg-blue-800 whitespace-nowrap">
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="px-4 py-2.5">Frame / Model</th>
                    <th className="px-4 py-2.5">Specs (Type · Material · Size)</th>
                    <th className="px-4 py-2.5">Warranty / Serial</th>
                    <th className="px-4 py-2.5 text-right">Total Stock</th>
                    <th className="px-4 py-2.5 text-right">Retail</th>
                    {showCosts && <th className="px-4 py-2.5 text-right">Cost / Margin</th>}
                    <th className="px-4 py-2.5 text-right">Barcode Label</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {frames.map((f) => (
                    <tr key={f.id}>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{f.name}</div>
                        <div className="font-mono text-[11px] text-slate-500">{f.sku} · Barcode: {f.barcode || '—'}</div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">
                        <div>{f.frame_type?.replace(/_/g, ' ') || 'FULL RIM'} · {f.frame_tier || 'STANDARD'}</div>
                        <div className="text-[11px] text-slate-500">{f.frame_material || 'Acetate'} · {f.frame_color || 'Classic'} · {f.frame_size || '52-18-140'}</div>
                      </td>
                      <td className="px-4 py-2.5 text-[11px] text-slate-600">
                        {f.frame_warranty_months ?? 12} mo warranty · {f.frame_serial_tracked ? 'Serial Tracked' : 'SKU Tracked'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                        {f.total_org_qty}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-blue-800">
                        ${f.active_price.toFixed(2)}
                      </td>
                      {showCosts && (
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          ${Number(f.standard_cost ?? 0).toFixed(2)} ({f.margin_pct ?? 0}%)
                        </td>
                      )}
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            onPrintDoc({
                              docType: 'OPTICAL FRAME BARCODE LABEL',
                              docNumber: f.barcode || f.sku,
                              date: new Date().toISOString(),
                              branchName: 'Optical Dispensary Catalog',
                              partyLabel: 'Frame Model',
                              partyValue: `${f.brand || ''} · ${f.name}`,
                              supportsThermal: true,
                              initialFormat: 'THERMAL',
                              columns: ['SKU', 'Size', 'Material / Color', 'Retail Price'],
                              rows: [[f.sku, f.frame_size || '52-18-140', `${f.frame_material || ''} ${f.frame_color || ''}`, `$${f.active_price.toFixed(2)}`]],
                              totalLabel: 'Tag Price',
                              totalValue: `$${f.active_price.toFixed(2)}`,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50"
                        >
                          <Barcode className="w-3.5 h-3.5" /> Label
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

      {view === 'lenses' && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createLens.mutate();
            }}
            className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 items-end text-xs"
          >
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">SKU</label>
              <input required value={lSku} onChange={(e) => setLSku(e.target.value)} placeholder="OPT-LNS-901" className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-slate-600 mb-1">Lens Description (Pair)</label>
              <input required value={lName} onChange={(e) => setLName(e.target.value)} placeholder="Aspheric Photochromic 1.67 AR Lens" className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Type / Index</label>
              <div className="flex gap-1">
                <select value={lType} onChange={(e) => setLType(e.target.value as 'SINGLE_VISION' | 'BIFOCAL' | 'PROGRESSIVE' | 'PHOTOCHROMIC' | 'BLUE_LIGHT')} className="w-2/3 px-1.5 py-1.5 border border-slate-300 rounded bg-white">
                  <option value="SINGLE_VISION">Single Vision</option>
                  <option value="BIFOCAL">Bifocal</option>
                  <option value="PROGRESSIVE">Progressive</option>
                  <option value="PHOTOCHROMIC">Photochromic</option>
                  <option value="BLUE_LIGHT">Blue-Light</option>
                </select>
                <select value={lIndex} onChange={(e) => setLIndex(e.target.value as '1.50' | '1.56' | '1.60' | '1.67' | '1.74')} className="w-1/3 px-1.5 py-1.5 border border-slate-300 rounded bg-white font-mono">
                  <option value="1.50">1.50</option>
                  <option value="1.56">1.56</option>
                  <option value="1.60">1.60</option>
                  <option value="1.67">1.67</option>
                  <option value="1.74">1.74</option>
                </select>
              </div>
            </div>
            <div className="flex items-center gap-2 pb-1.5">
              <label className="flex items-center gap-1.5 text-[11px] text-slate-700">
                <input type="checkbox" checked={lCustom} onChange={(e) => setLCustom(e.target.checked)} />
                Custom Lab Lens
              </label>
            </div>
            <div className="flex gap-2 items-end">
              <label className="flex-1 text-[11px] text-slate-600">
                Retail $
                <input type="number" min={1} value={lPrice} onChange={(e) => setLPrice(Number(e.target.value))} className="w-full mt-1 px-2 py-1.5 border border-slate-300 rounded font-mono" />
              </label>
              {showCosts && (
                <label className="flex-1 text-[11px] text-slate-600">
                  Cost $
                  <input type="number" min={0} value={lCost} onChange={(e) => setLCost(Number(e.target.value))} className="w-full mt-1 px-2 py-1.5 border border-slate-300 rounded font-mono" />
                </label>
              )}
              <button type="submit" disabled={createLens.isPending} className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-700 text-white font-semibold rounded hover:bg-blue-800 whitespace-nowrap">
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="px-4 py-2.5">Lens Product</th>
                    <th className="px-4 py-2.5">Design · Material · Index</th>
                    <th className="px-4 py-2.5">Power Range & Dia</th>
                    <th className="px-4 py-2.5">Sourcing</th>
                    <th className="px-4 py-2.5 text-right">Stock Pairs</th>
                    <th className="px-4 py-2.5 text-right">Retail / Pair</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lenses.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{l.name}</div>
                        <div className="font-mono text-[11px] text-slate-500">{l.sku} · {l.brand || l.manufacturer}</div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">
                        <div>{l.lens_type?.replace(/_/g, ' ') || 'SINGLE VISION'} · Index {l.lens_index || '1.50'}</div>
                        <div className="text-[11px] text-slate-500">{l.lens_coating || 'Hard Coat + UV'}</div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600">
                        SPH {l.sph_min ?? -10} to +{l.sph_max ?? 6} | Ø{l.diameter_mm ?? 70}mm
                      </td>
                      <td className="px-4 py-2.5 text-[11px] font-medium">
                        {l.is_custom_lab ? <span className="text-amber-700">Custom Lab Surfaced</span> : <span className="text-emerald-700">Ready Stock Lens</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">{l.total_org_qty}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-blue-800">${l.active_price.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {view === 'pricing' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              savePriceRule.mutate();
            }}
            className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-xs"
          >
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <Tag className="w-4 h-4 text-blue-700" />
              Set Optical Price Rule
            </h3>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Optical Product</label>
              <select value={pProdId || catalog.data?.products[0]?.id || ''} onChange={(e) => setPProdId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                {catalog.data?.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} · {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Facility Branch</label>
                {orgSummary?.branches && orgSummary.branches.length > 1 ? (
                  <select value={pBranchId} onChange={(e) => setPBranchId(e.target.value)} className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white text-xs">
                    <option value="">All Branches</option>
                    {orgSummary.branches.map((b) => (
                      <option key={b.id} value={b.id}>{b.code}</option>
                    ))}
                  </select>
                ) : (
                  <div className="w-full px-2 py-1.5 border border-slate-200 rounded bg-slate-50 text-slate-800 text-xs font-medium truncate">
                    {orgSummary?.branches[0]?.name || 'Mekelle Main Branch'}
                  </div>
                )}
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Price Tier</label>
                <select value={pTier} onChange={(e) => setPTier(e.target.value as 'RETAIL' | 'WHOLESALE' | 'INSURANCE')} className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white">
                  <option value="RETAIL">Retail</option>
                  <option value="INSURANCE">Insurance</option>
                  <option value="WHOLESALE">Wholesale</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Unit Price ($)</label>
                <input type="number" min={1} step="0.01" value={pUnit} onChange={(e) => setPUnit(Number(e.target.value))} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Promo Price ($)</label>
                <input type="number" min={0} step="0.01" value={pPromo} onChange={(e) => setPPromo(e.target.value)} placeholder="Optional" className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
            </div>
            <button type="submit" disabled={savePriceRule.isPending} className="w-full py-2 bg-blue-700 text-white font-semibold rounded-md hover:bg-blue-800">
              Update Price Rule & Audit
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 text-xs font-semibold text-slate-900">Active Price Rules & Recent Price Change History</div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="px-3 py-2">Product</th>
                    <th className="px-3 py-2">Branch / Tier</th>
                    <th className="px-3 py-2 text-right">Standard Price</th>
                    <th className="px-3 py-2 text-right">Promo Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {catalog.data?.priceRules.slice(0, 12).map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 font-medium">{r.product_name} <span className="font-mono text-[11px] text-slate-400">{r.sku}</span></td>
                      <td className="px-3 py-2 text-slate-600">{r.branch_name || 'All Branches'} · {r.price_tier}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">${r.unit_price.toFixed(2)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">{r.promo_price ? `$${r.promo_price.toFixed(2)}` : '—'}</td>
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
