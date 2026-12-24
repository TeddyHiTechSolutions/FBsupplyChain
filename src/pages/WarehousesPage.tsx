import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';

interface WarehouseOverview {
  warehouses: Array<{
    id: string;
    code: string;
    name: string;
    warehouse_type: string;
    branch_name: string;
    manager_name: string | null;
    stock_value: number;
    active_skus: number;
  }>;
  zones: Array<{ id: string; warehouse_id: string; code: string; name: string; temp_control: string | null; warehouse_name: string }>;
  locations: Array<{ id: string; warehouse_id: string; code: string; zone_name: string; rack: string; shelf: string; bin: string }>;
}

export function WarehousesPage() {
  const { orgSummary, refreshOrgSummary } = useAuth();
  const qc = useQueryClient();
  const [branchId, setBranchId] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [warehouseType, setWarehouseType] = useState<'MEDICAL_STORE' | 'PHARMACY' | 'OPTICAL_SHOP' | 'WORKSHOP' | 'SURGICAL_STORE'>('MEDICAL_STORE');
  const [managerName, setManagerName] = useState('');
  const [msg, setMsg] = useState('');

  const { data } = useQuery({
    queryKey: ['warehouses-list'],
    queryFn: () => apiRequest<WarehouseOverview>('/api/warehouses'),
  });

  const createWh = useMutation({
    mutationFn: () =>
      apiRequest('/api/warehouses', {
        method: 'POST',
        body: {
          branchId: branchId || orgSummary?.branches[0]?.id,
          code,
          name,
          warehouseType,
          managerName,
        },
      }),
    onSuccess: async () => {
      setCode('');
      setName('');
      setManagerName('');
      setMsg('Warehouse & default zone/bin created.');
      await qc.invalidateQueries({ queryKey: ['warehouses-list'] });
      await refreshOrgSummary();
    },
    onError: (e: Error) => setMsg(e.message),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Central Main Store &amp; Storage Locations</h1>
        <p className="text-xs text-slate-600 mt-0.5">
          Manage the primary Central Main Store, cold-chain zones, racks, shelves, bins, and stock valuations. Additional stores can be added here whenever needed.
        </p>
      </div>

      {msg && <div className="p-3 bg-blue-50 border border-blue-200 rounded text-xs text-blue-900">{msg}</div>}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          createWh.mutate();
        }}
        className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Facility Branch</label>
          {orgSummary?.branches && orgSummary.branches.length > 1 ? (
            <select
              value={branchId || orgSummary?.branches[0]?.id || ''}
              onChange={(e) => setBranchId(e.target.value)}
              className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              {orgSummary.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          ) : (
            <div className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-md bg-slate-50 text-slate-700 font-medium truncate">
              {orgSummary?.branches[0]?.name || 'Mekelle Main Branch'}
            </div>
          )}
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Warehouse Code</label>
          <input
            required
            placeholder="BR-OPT-02"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md font-mono"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-700 mb-1">Warehouse Name</label>
          <input
            required
            placeholder="Surgical Satellite Store"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Store Type</label>
          <select
            value={warehouseType}
            onChange={(e) => setWarehouseType(e.target.value as typeof warehouseType)}
            className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
          >
            <option value="MEDICAL_STORE">Medical Store</option>
            <option value="SURGICAL_STORE">Surgical / IOL Store</option>
            <option value="PHARMACY">Pharmacy Store</option>
            <option value="OPTICAL_SHOP">Optical Dispensary</option>
            <option value="WORKSHOP">Optical Workshop</option>
          </select>
        </div>
        <button
          type="submit"
          disabled={createWh.isPending}
          className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-md hover:bg-blue-800"
        >
          Add Warehouse
        </button>
      </form>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="px-4 py-2.5 whitespace-nowrap">Code</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Warehouse</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Branch</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Type & Manager</th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap">Active SKUs</th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap">Stock Valuation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data?.warehouses.map((w) => (
                <tr key={w.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">{w.code}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{w.name}</td>
                  <td className="px-4 py-2.5 text-slate-600">{w.branch_name}</td>
                  <td className="px-4 py-2.5 text-slate-600">
                    {w.warehouse_type.replace(/_/g, ' ')} · {w.manager_name || 'Unassigned'}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{w.active_skus}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                    {orgSummary?.organization.currency || 'ETB'} {(w.stock_value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
          Configured Rack, Shelf & Bin Locations ({data?.locations.length || 0})
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-4">
          {data?.locations.slice(0, 12).map((l) => (
            <div key={l.id} className="border border-slate-200 rounded p-3 text-xs">
              <div className="font-mono font-semibold text-slate-900">{l.code}</div>
              <div className="text-slate-600 mt-1">{l.zone_name}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Rack {l.rack} · Shelf {l.shelf} · Bin {l.bin}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
