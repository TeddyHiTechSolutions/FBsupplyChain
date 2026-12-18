import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Glasses } from 'lucide-react';
import { apiRequest } from '../api/client';
import { DocumentViewer, type PrintableDocumentData } from '../components/DocumentViewer';
import { OpticalCatalogPricingTab } from '../components/optical/OpticalCatalogPricingTab';
import { OpticalCustomersRxTab } from '../components/optical/OpticalCustomersRxTab';
import { OpticalDashboardTab } from '../components/optical/OpticalDashboardTab';
import { OpticalOrdersOpsTab } from '../components/optical/OpticalOrdersOpsTab';
import { OpticalPosTab } from '../components/optical/OpticalPosTab';
import { OpticalReportsTab } from '../components/optical/OpticalReportsTab';
import type { OpticalOverviewResponse } from '../components/optical/types';

type OpticalTabId = 'pos' | 'dashboard' | 'customers' | 'orders' | 'catalog' | 'reports';

const TABS: Array<[OpticalTabId, string]> = [
  ['pos', 'Optical Shop POS'],
  ['dashboard', 'Optical Dashboard'],
  ['customers', 'Customers & Rx'],
  ['orders', 'Custom Orders & Returns'],
  ['catalog', 'Frames, Lenses & Pricing'],
  ['reports', 'Reports & Exports'],
];

export function OpticalPage() {
  const [tab, setTab] = useState<OpticalTabId>('pos');
  const [printDoc, setPrintDoc] = useState<PrintableDocumentData | null>(null);

  const overview = useQuery({
    queryKey: ['optical-overview'],
    queryFn: () => apiRequest<OpticalOverviewResponse>('/api/optical/overview'),
  });

  const customers = overview.data?.customers || [];
  const prescriptions = overview.data?.prescriptions || [];
  const orders = overview.data?.orders || [];
  const pairs = overview.data?.pairs || [];

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-2xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-rose-50 border border-rose-100 flex items-center justify-center shrink-0">
            <Glasses className="w-6 h-6 text-[#C8102E]" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-extrabold text-[#0F2764] tracking-tight truncate">
              Optical Shop POS
            </h1>
            <p className="text-xs font-medium text-slate-600 truncate">
              See Clearly &bull; Live Better &middot; Multi-Branch Optical Retail &amp; Clinical Dispensary
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                tab === id ? 'bg-[#C8102E] text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'pos' && <OpticalPosTab customers={customers} prescriptions={prescriptions} onPrintDoc={setPrintDoc} />}
      {tab === 'dashboard' && <OpticalDashboardTab />}
      {tab === 'customers' && <OpticalCustomersRxTab customers={customers} prescriptions={prescriptions} onPrintDoc={setPrintDoc} />}
      {tab === 'orders' && <OpticalOrdersOpsTab customers={customers} prescriptions={prescriptions} orders={orders} pairs={pairs} onPrintDoc={setPrintDoc} />}
      {tab === 'catalog' && <OpticalCatalogPricingTab onPrintDoc={setPrintDoc} />}
      {tab === 'reports' && <OpticalReportsTab onPrintDoc={setPrintDoc} />}

      <DocumentViewer doc={printDoc} onClose={() => setPrintDoc(null)} />
    </div>
  );
}
