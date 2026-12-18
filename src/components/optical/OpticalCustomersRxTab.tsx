import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileEdit, Printer, Search, UserPlus } from 'lucide-react';
import { apiRequest } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type { PrintableDocumentData } from '../DocumentViewer';
import type { OpticalCustomer, OpticalOrder, OpticalPaymentRow, OpticalPrescription } from './types';

interface CustomerProfile {
  customer: OpticalCustomer & { date_of_birth?: string | null; allergies?: string | null };
  prescriptions: OpticalPrescription[];
  revisions: Array<{ id: string; rx_number: string | null; revision_no: number; reason: string; revised_by_name: string; revised_at: string }>;
  orders: OpticalOrder[];
  payments: OpticalPaymentRow[];
  warranties: Array<{ id: string; order_number: string; product_name: string | null; start_date: string; end_date: string; status: string }>;
  returns: Array<{ id: string; return_number: string; order_number: string; disposition: string; refund_amount: number }>;
  outstandingBalance: number;
}

export function OpticalCustomersRxTab({
  customers,
  prescriptions,
  onPrintDoc,
}: {
  customers: OpticalCustomer[];
  prescriptions: OpticalPrescription[];
  onPrintDoc: (doc: PrintableDocumentData) => void;
}) {
  const { orgSummary } = useAuth();
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [selectedCustId, setSelectedCustId] = useState(customers[0]?.id || '');
  const [msg, setMsg] = useState('');

  // New Customer Form
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custMrn, setCustMrn] = useState('');
  const [creditAuth, setCreditAuth] = useState(false);
  const [creditLimit, setCreditLimit] = useState(300);

  // Rx Form (Full OD/OS + VA + Monocular PD + Frame A/B/DBL + Temple + Vertex/Panto/Wrap)
  const [rxCustId, setRxCustId] = useState(customers[0]?.id || '');
  const [prescribedBy, setPrescribedBy] = useState('Dr. Clara Mensah, MD');
  const [odSph, setOdSph] = useState('-2.00');
  const [odCyl, setOdCyl] = useState('-0.50');
  const [odAxis, setOdAxis] = useState('090');
  const [odAdd, setOdAdd] = useState('+1.75');
  const [odPrism, setOdPrism] = useState('0.0');
  const [odBase, setOdBase] = useState('NONE');
  const [odVa, setOdVa] = useState('20/20');

  const [osSph, setOsSph] = useState('-2.25');
  const [osCyl, setOsCyl] = useState('-0.75');
  const [osAxis, setOsAxis] = useState('085');
  const [osAdd, setOsAdd] = useState('+1.75');
  const [osPrism, setOsPrism] = useState('0.0');
  const [osBase, setOsBase] = useState('NONE');
  const [osVa, setOsVa] = useState('20/20');

  const [binocularPd, setBinocularPd] = useState(64);
  const [pdOd, setPdOd] = useState(32);
  const [pdOs, setPdOs] = useState(32);
  const [segH, setSegH] = useState(18);
  const [fitOd, setFitOd] = useState(21);
  const [fitOs, setFitOs] = useState(21);
  const [frameA, setFrameA] = useState(52);
  const [frameB, setFrameB] = useState(37);
  const [frameDbl, setFrameDbl] = useState(18);
  const [templeLen, setTempleLen] = useState(142);
  const [vertexDist, setVertexDist] = useState(12);
  const [pantoTilt, setPantoTilt] = useState(7);
  const [wrapAngle, setWrapAngle] = useState(5);

  // Revise Rx Modal
  const [reviseTarget, setReviseTarget] = useState<OpticalPrescription | null>(null);
  const [reviseReason, setReviseReason] = useState('');
  const [revOdSph, setRevOdSph] = useState('');
  const [revOsSph, setRevOsSph] = useState('');

  const activeCustId = selectedCustId || customers[0]?.id || '';

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.full_name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.patient_mrn && c.patient_mrn.toLowerCase().includes(q)) ||
        (c.card_barcode && c.card_barcode.toLowerCase().includes(q)),
    );
  }, [customers, search]);

  const profile = useQuery({
    queryKey: ['optical-customer-profile', activeCustId],
    queryFn: () => apiRequest<CustomerProfile>(`/api/optical/customers/${activeCustId}/profile`),
    enabled: Boolean(activeCustId),
  });

  const createCust = useMutation({
    mutationFn: () =>
      apiRequest<{ id: string }>('/api/optical/customers', {
        method: 'POST',
        body: {
          branchId: orgSummary?.branches[0]?.id,
          fullName: custName,
          phone: custPhone,
          patientMrn: custMrn || undefined,
          creditAuthorized: creditAuth,
          creditLimit: creditAuth ? Number(creditLimit) : 0,
        },
      }),
    onSuccess: (res) => {
      setMsg('Optical customer registered.');
      setCustName('');
      setCustPhone('');
      setCustMrn('');
      setSelectedCustId(res.id);
      setRxCustId(res.id);
      void qc.invalidateQueries({ queryKey: ['optical-overview'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const createRx = useMutation({
    mutationFn: () =>
      apiRequest<{ rxNumber: string }>('/api/optical/prescriptions', {
        method: 'POST',
        body: {
          customerId: rxCustId || activeCustId,
          prescribedBy,
          rxDate: new Date().toISOString().slice(0, 10),
          binocularPd: Number(binocularPd),
          monocularPdOd: Number(pdOd),
          monocularPdOs: Number(pdOs),
          segmentHeight: Number(segH),
          fittingHeightOd: Number(fitOd),
          fittingHeightOs: Number(fitOs),
          frameA: Number(frameA),
          frameB: Number(frameB),
          frameDbl: Number(frameDbl),
          templeLength: Number(templeLen),
          vertexDistance: Number(vertexDist),
          pantoscopicTilt: Number(pantoTilt),
          wrapAngle: Number(wrapAngle),
          verifyNow: true,
          od: { sph: odSph, cyl: odCyl, axis: odAxis, add: odAdd, prism: odPrism, base: odBase, va: odVa },
          os: { sph: osSph, cyl: osCyl, axis: osAxis, add: osAdd, prism: osPrism, base: osBase, va: osVa },
        },
      }),
    onSuccess: (res) => {
      setMsg(`Optical prescription ${res.rxNumber} saved and clinically verified.`);
      void qc.invalidateQueries({ queryKey: ['optical-overview'] });
      void qc.invalidateQueries({ queryKey: ['optical-customer-profile'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const reviseMutation = useMutation({
    mutationFn: (rx: OpticalPrescription) => {
      const eyes = JSON.parse(rx.eyes_json) as { od: Record<string, string>; os: Record<string, string> };
      return apiRequest<{ revisionNo: number }>(`/api/optical/prescriptions/${rx.id}/revise`, {
        method: 'POST',
        body: {
          reason: reviseReason,
          od: { ...eyes.od, sph: revOdSph || eyes.od.sph },
          os: { ...eyes.os, sph: revOsSph || eyes.os.sph },
        },
      });
    },
    onSuccess: (res) => {
      setReviseTarget(null);
      setReviseReason('');
      setMsg(`Rx Revision #${res.revisionNo} logged cleanly while preserving original clinical Rx.`);
      void qc.invalidateQueries({ queryKey: ['optical-overview'] });
      void qc.invalidateQueries({ queryKey: ['optical-customer-profile'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const printRxSheet = (rx: OpticalPrescription) => {
    const eyes = JSON.parse(rx.eyes_json) as {
      od: { sph: string; cyl: string; axis: string; add: string; prism: string; base: string; va?: string };
      os: { sph: string; cyl: string; axis: string; add: string; prism: string; base: string; va?: string };
    };
    onPrintDoc({
      docType: 'OPTICAL PRESCRIPTION (SPECTACLE RX)',
      docNumber: rx.rx_number || rx.id.slice(0, 10),
      date: rx.rx_date,
      branchName: orgSummary?.branches[0]?.name || 'Optical Clinic',
      partyLabel: 'Patient / Customer',
      partyValue: `${rx.customer_name}${rx.patient_mrn ? ` (${rx.patient_mrn})` : ''}`,
      preparedBy: rx.prescribed_by,
      approvedBy: rx.verified_by || 'Pending Clinical Sign-off',
      notes: `PD: Binocular ${rx.binocular_pd ?? '—'}mm (OD ${rx.monocular_pd_od ?? '—'} / OS ${rx.monocular_pd_os ?? '—'}) · Seg ${rx.segment_height ?? '—'}mm · Fit OD/OS ${rx.fitting_height_od ?? '—'}/${rx.fitting_height_os ?? '—'}mm · Frame A/B/DBL ${rx.frame_a ?? '—'}/${rx.frame_b ?? '—'}/${rx.frame_dbl ?? '—'} · Temple ${rx.temple_length ?? '—'}mm · Vertex ${rx.vertex_distance ?? '—'}mm · Panto ${rx.pantoscopic_tilt ?? '—'}° · Wrap ${rx.wrap_angle ?? '—'}°`,
      columns: ['Eye', 'SPH', 'CYL', 'AXIS', 'ADD', 'PRISM / BASE', 'VA'],
      rows: [
        ['OD (Right)', eyes.od.sph, eyes.od.cyl, eyes.od.axis, eyes.od.add, `${eyes.od.prism} ${eyes.od.base}`, eyes.od.va || '20/20'],
        ['OS (Left)', eyes.os.sph, eyes.os.cyl, eyes.os.axis, eyes.os.add, `${eyes.os.prism} ${eyes.os.base}`, eyes.os.va || '20/20'],
      ],
    });
  };

  return (
    <div className="space-y-5">
      {msg && <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-md text-xs text-blue-900">{msg}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Unified Search + Directory + Register */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search MRN, patient name, phone, card..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
              />
            </div>

            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto border border-slate-200 rounded-md">
              {filteredCustomers.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setSelectedCustId(c.id);
                    setRxCustId(c.id);
                  }}
                  className={`w-full text-left px-3 py-2 text-xs transition-colors ${
                    activeCustId === c.id ? 'bg-blue-50 text-blue-950' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 truncate">{c.full_name}</span>
                    <span className="font-mono text-[10px] text-slate-500 shrink-0">{c.patient_mrn || 'Retail'}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono">{c.phone}</div>
                </button>
              ))}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              createCust.mutate();
            }}
            className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2.5 text-xs"
          >
            <h3 className="font-semibold text-slate-900 flex items-center gap-1.5">
              <UserPlus className="w-3.5 h-3.5 text-blue-700" />
              Register Optical Customer
            </h3>
            <input required placeholder="Full Name" value={custName} onChange={(e) => setCustName(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <input required placeholder="Phone Number" value={custPhone} onChange={(e) => setCustPhone(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono" />
            <input placeholder="Hospital MRN (links patient record)" value={custMrn} onChange={(e) => setCustMrn(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono" />
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-[11px] text-slate-700">
                <input type="checkbox" checked={creditAuth} onChange={(e) => setCreditAuth(e.target.checked)} />
                Credit Authorized
              </label>
              {creditAuth && (
                <input
                  type="number"
                  min={50}
                  value={creditLimit}
                  onChange={(e) => setCreditLimit(Number(e.target.value))}
                  className="w-24 px-2 py-1 border border-slate-300 rounded font-mono text-right"
                  placeholder="Limit $"
                />
              )}
            </div>
            <button type="submit" disabled={createCust.isPending} className="w-full py-2 bg-blue-700 text-white font-semibold rounded-md hover:bg-blue-800">
              Register Customer
            </button>
          </form>
        </div>

        {/* Center/Right: Comprehensive Customer Profile + Full Optical Rx Editor */}
        <div className="lg:col-span-8 space-y-5">
          {profile.data && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-slate-900">{profile.data.customer.full_name}</h2>
                    {profile.data.customer.patient_mrn && (
                      <span className="px-2 py-0.5 bg-slate-100 border border-slate-200 rounded font-mono text-[11px] text-slate-700">
                        {profile.data.customer.patient_mrn}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5">
                    {profile.data.customer.phone} · {profile.data.customer.branch_name}
                    {profile.data.customer.insurance_provider ? ` · Insurance: ${profile.data.customer.insurance_provider}` : ''}
                    {profile.data.customer.allergies ? ` · Allergies: ${profile.data.customer.allergies}` : ''}
                  </div>
                </div>
                <div className="flex gap-4 text-right font-mono tabular-nums text-xs">
                  <div>
                    <div className="text-[11px] text-slate-500">Outstanding AR</div>
                    <div className="font-bold text-amber-700">${profile.data.outstandingBalance.toFixed(2)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Credit Avail</div>
                    <div className="font-bold text-slate-900">
                      {profile.data.customer.credit_authorized
                        ? `$${Math.max(0, profile.data.customer.credit_limit - profile.data.customer.credit_balance).toFixed(2)}`
                        : 'N/A'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <div className="font-semibold text-slate-800 mb-2">Previous Prescriptions & Revisions</div>
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {profile.data.prescriptions.map((rx) => {
                      const eyes = JSON.parse(rx.eyes_json) as {
                        od: { sph: string; cyl: string; axis: string; add: string; va?: string };
                        os: { sph: string; cyl: string; axis: string; add: string; va?: string };
                      };
                      return (
                        <div key={rx.id} className="border border-slate-200 rounded p-2.5 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-mono font-semibold text-slate-900">
                              {rx.rx_number || rx.id.slice(0, 8)} · {rx.rx_date}
                            </span>
                            <span className="text-[10px] font-semibold text-emerald-700 flex items-center gap-0.5">
                              <CheckCircle2 className="w-3 h-3" /> {rx.verification_status}
                              {rx.revision_count > 0 ? ` (Rev ${rx.revision_count})` : ''}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-slate-700">
                            OD: {eyes.od.sph} / {eyes.od.cyl} × {eyes.od.axis} ADD {eyes.od.add} ({eyes.od.va || '20/20'})
                          </div>
                          <div className="font-mono text-[11px] text-slate-700">
                            OS: {eyes.os.sph} / {eyes.os.cyl} × {eyes.os.axis} ADD {eyes.os.add} ({eyes.os.va || '20/20'})
                          </div>
                          <div className="flex items-center justify-between pt-1">
                            <span className="text-[11px] text-slate-500">PD {rx.binocular_pd ?? '—'}mm · {rx.prescribed_by}</span>
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setReviseTarget(rx);
                                  setRevOdSph(eyes.od.sph);
                                  setRevOsSph(eyes.os.sph);
                                }}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 border border-slate-300 rounded hover:bg-slate-50"
                              >
                                <FileEdit className="w-3 h-3" /> Revise
                              </button>
                              <button
                                type="button"
                                onClick={() => printRxSheet({ ...rx, customer_name: profile.data!.customer.full_name, patient_mrn: profile.data!.customer.patient_mrn })}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 border border-slate-300 rounded hover:bg-slate-50"
                              >
                                <Printer className="w-3 h-3" /> Print Rx
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="font-semibold text-slate-800 mb-2">Order, Warranty & Payment History</div>
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {profile.data.orders.map((o) => (
                      <div key={o.id} className="border border-slate-200 rounded p-2.5 space-y-0.5">
                        <div className="flex justify-between font-mono font-semibold text-slate-900">
                          <span>{o.order_number}</span>
                          <span>${o.total_amount.toFixed(2)} (Paid ${o.paid_amount.toFixed(2)})</span>
                        </div>
                        <div className="text-[11px] text-slate-600">{o.frame_name || 'Retail Eyewear'} {o.lens_name ? `+ ${o.lens_name}` : ''}</div>
                        <div className="text-[11px] text-slate-500">Status: {o.status.replace(/_/g, ' ')}</div>
                      </div>
                    ))}
                    {profile.data.warranties.map((w) => (
                      <div key={w.id} className="border border-emerald-200 bg-emerald-50/40 rounded p-2 text-[11px]">
                        Warranty Active ({w.order_number}) · {w.product_name || 'Eyewear'} · Valid until {w.end_date}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Full Clinical Spectacle Prescription Entry */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createRx.mutate();
            }}
            className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">New Spectacle Prescription (OD / OS & Optical Measurements)</h3>
              <span className="text-[11px] text-slate-500">Immutable original Rx + auditable revisions</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Customer</label>
                <select value={rxCustId || activeCustId} onChange={(e) => setRxCustId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name} {c.patient_mrn ? `(${c.patient_mrn})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Prescribing Ophthalmologist / Optometrist</label>
                <input value={prescribedBy} onChange={(e) => setPrescribedBy(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md" />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-7 gap-2 items-center bg-slate-50 p-2.5 rounded border border-slate-200">
              <div className="font-bold text-slate-800 sm:col-span-7">Right Eye (OD)</div>
              <label className="text-[11px]">SPH<input value={odSph} onChange={(e) => setOdSph(e.target.value)} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono bg-white" /></label>
              <label className="text-[11px]">CYL<input value={odCyl} onChange={(e) => setOdCyl(e.target.value)} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono bg-white" /></label>
              <label className="text-[11px]">AXIS<input value={odAxis} onChange={(e) => setOdAxis(e.target.value)} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono bg-white" /></label>
              <label className="text-[11px]">ADD<input value={odAdd} onChange={(e) => setOdAdd(e.target.value)} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono bg-white" /></label>
              <label className="text-[11px]">PRISM<input value={odPrism} onChange={(e) => setOdPrism(e.target.value)} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono bg-white" /></label>
              <label className="text-[11px]">BASE<input value={odBase} onChange={(e) => setOdBase(e.target.value)} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono bg-white" /></label>
              <label className="text-[11px]">VA<input value={odVa} onChange={(e) => setOdVa(e.target.value)} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono bg-white" /></label>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-7 gap-2 items-center bg-slate-50 p-2.5 rounded border border-slate-200">
              <div className="font-bold text-slate-800 sm:col-span-7">Left Eye (OS)</div>
              <label className="text-[11px]">SPH<input value={osSph} onChange={(e) => setOsSph(e.target.value)} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono bg-white" /></label>
              <label className="text-[11px]">CYL<input value={osCyl} onChange={(e) => setOsCyl(e.target.value)} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono bg-white" /></label>
              <label className="text-[11px]">AXIS<input value={osAxis} onChange={(e) => setOsAxis(e.target.value)} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono bg-white" /></label>
              <label className="text-[11px]">ADD<input value={osAdd} onChange={(e) => setOsAdd(e.target.value)} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono bg-white" /></label>
              <label className="text-[11px]">PRISM<input value={osPrism} onChange={(e) => setOsPrism(e.target.value)} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono bg-white" /></label>
              <label className="text-[11px]">BASE<input value={osBase} onChange={(e) => setOsBase(e.target.value)} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono bg-white" /></label>
              <label className="text-[11px]">VA<input value={osVa} onChange={(e) => setOsVa(e.target.value)} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono bg-white" /></label>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-[11px]">
              <label>Binoc PD<input type="number" step="0.5" value={binocularPd} onChange={(e) => setBinocularPd(Number(e.target.value))} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono" /></label>
              <label>Mono PD OD<input type="number" step="0.5" value={pdOd} onChange={(e) => setPdOd(Number(e.target.value))} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono" /></label>
              <label>Mono PD OS<input type="number" step="0.5" value={pdOs} onChange={(e) => setPdOs(Number(e.target.value))} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono" /></label>
              <label>Seg Height<input type="number" step="0.5" value={segH} onChange={(e) => setSegH(Number(e.target.value))} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono" /></label>
              <label>Fit Ht OD<input type="number" step="0.5" value={fitOd} onChange={(e) => setFitOd(Number(e.target.value))} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono" /></label>
              <label>Fit Ht OS<input type="number" step="0.5" value={fitOs} onChange={(e) => setFitOs(Number(e.target.value))} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono" /></label>
              <label>Frame A<input type="number" value={frameA} onChange={(e) => setFrameA(Number(e.target.value))} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono" /></label>
              <label>Frame B<input type="number" value={frameB} onChange={(e) => setFrameB(Number(e.target.value))} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono" /></label>
              <label>DBL Bridge<input type="number" value={frameDbl} onChange={(e) => setFrameDbl(Number(e.target.value))} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono" /></label>
              <label>Temple (mm)<input type="number" value={templeLen} onChange={(e) => setTempleLen(Number(e.target.value))} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono" /></label>
              <label>Vertex (mm)<input type="number" step="0.5" value={vertexDist} onChange={(e) => setVertexDist(Number(e.target.value))} className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono" /></label>
              <label>Panto / Wrap°<div className="flex gap-1 mt-0.5"><input type="number" value={pantoTilt} onChange={(e) => setPantoTilt(Number(e.target.value))} className="w-1/2 px-1.5 py-1 border border-slate-300 rounded font-mono" /><input type="number" value={wrapAngle} onChange={(e) => setWrapAngle(Number(e.target.value))} className="w-1/2 px-1.5 py-1 border border-slate-300 rounded font-mono" /></div></label>
            </div>

            <div className="flex justify-end">
              <button type="submit" disabled={createRx.isPending} className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-md hover:bg-blue-800">
                Save & Verify Spectacle Rx
              </button>
            </div>
          </form>

          {/* All Saved Prescriptions Quick Directory */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 text-xs font-semibold text-slate-900">Recent Optical Prescriptions ({prescriptions.length})</div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="px-3 py-2">Rx #</th>
                    <th className="px-3 py-2">Customer</th>
                    <th className="px-3 py-2">OD / OS</th>
                    <th className="px-3 py-2">PD / Fit</th>
                    <th className="px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {prescriptions.slice(0, 8).map((rx) => {
                    const eyes = JSON.parse(rx.eyes_json) as { od: { sph: string; cyl: string; axis: string }; os: { sph: string; cyl: string; axis: string } };
                    return (
                      <tr key={rx.id}>
                        <td className="px-3 py-2 font-mono font-semibold">{rx.rx_number || rx.id.slice(0, 8)}</td>
                        <td className="px-3 py-2 font-medium">{rx.customer_name}</td>
                        <td className="px-3 py-2 font-mono text-[11px]">
                          OD {eyes.od.sph}/{eyes.od.cyl}×{eyes.od.axis} | OS {eyes.os.sph}/{eyes.os.cyl}×{eyes.os.axis}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px]">{rx.binocular_pd ?? '—'}mm</td>
                        <td className="px-3 py-2 text-right">
                          <button type="button" onClick={() => printRxSheet(rx)} className="px-2 py-0.5 border border-slate-300 rounded hover:bg-slate-50">
                            Print Rx
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Rx Revision Modal */}
      {reviseTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-3 shadow-xl text-xs">
            <h3 className="text-sm font-bold text-slate-900">Revise Optical Rx · {reviseTarget.rx_number || reviseTarget.id}</h3>
            <p className="text-slate-600">Original clinical Rx snapshot will be preserved permanently in the revision audit history.</p>
            <div className="grid grid-cols-2 gap-2">
              <label>New OD SPH<input value={revOdSph} onChange={(e) => setRevOdSph(e.target.value)} className="w-full mt-1 px-2 py-1.5 border border-slate-300 rounded font-mono" /></label>
              <label>New OS SPH<input value={revOsSph} onChange={(e) => setRevOsSph(e.target.value)} className="w-full mt-1 px-2 py-1.5 border border-slate-300 rounded font-mono" /></label>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Clinical Reason for Revision</label>
              <input value={reviseReason} onChange={(e) => setReviseReason(e.target.value)} placeholder="e.g., Adaptation tolerance adjustment (-0.25D)" className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setReviseTarget(null)} className="px-3 py-1.5 border border-slate-300 rounded">Cancel</button>
              <button type="button" disabled={reviseReason.trim().length < 4} onClick={() => reviseMutation.mutate(reviseTarget)} className="px-3 py-1.5 bg-blue-700 text-white font-semibold rounded disabled:opacity-50">
                Save Revision
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
