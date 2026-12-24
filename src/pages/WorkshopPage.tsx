import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCircle2, ClipboardCheck, Eye, Kanban, List, PackageCheck, Printer, Search, Users, Wrench } from 'lucide-react';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { DocumentViewer, type PrintableDocumentData } from '../components/DocumentViewer';

interface WorkshopJobRow {
  id: string;
  branch_id: string;
  branch_name: string;
  warehouse_name: string;
  job_number: string;
  job_type: string;
  priority: string;
  technician_id: string | null;
  technician_name: string | null;
  stage: string;
  optical_order_id: string | null;
  order_number: string | null;
  order_total: number | null;
  order_paid: number | null;
  order_payment_status: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  patient_mrn: string | null;
  frame_name: string | null;
  frame_sku: string | null;
  lens_name: string | null;
  lens_sku: string | null;
  frame_product_id: string | null;
  lens_product_id: string | null;
  rx_snapshot_json: string | null;
  expected_completion_date: string | null;
  materials_issued: number;
  qc_passed: number | null;
  qc_status: string;
  qc_notes: string | null;
  scrap_qty: number;
  rework_count: number;
  production_cost: number;
  notified_at: string | null;
  notified_channel: string | null;
  delivered_at: string | null;
  delivered_by_name: string | null;
  created_at: string;
}

interface TechnicianRow {
  id: string;
  full_name: string;
  specialty: string;
  max_concurrent_jobs: number;
  branch_name: string;
  active_jobs: number;
  completed_jobs: number;
  total_reworks: number;
}

interface MaterialIssueRow {
  id: string;
  job_id: string;
  product_id: string;
  product_name: string;
  sku: string;
  qty_issued: number;
  unit_cost: number;
  tx_type: string;
  batch_number: string | null;
  status: string;
  notes: string | null;
  issued_at: string;
}

interface QcCheckRow {
  id: string;
  job_id: string;
  job_number: string;
  inspector_name: string;
  result: string;
  remarks: string | null;
  exception_reason: string | null;
  inspected_at: string;
}

interface NotificationRow {
  id: string;
  job_number: string | null;
  order_number: string | null;
  channel: string;
  recipient: string;
  message: string;
  sent_by: string;
  sent_at: string;
}

interface WorkshopOverview {
  jobs: WorkshopJobRow[];
  materialIssues: MaterialIssueRow[];
  technicians: TechnicianRow[];
  qcChecks: QcCheckRow[];
  notifications: NotificationRow[];
  stages: string[];
}

const QC_ITEMS: Array<[keyof QcChecklistState, string]> = [
  ['rightLensOk', '1. Right lens accuracy (OD)'],
  ['leftLensOk', '2. Left lens accuracy (OS)'],
  ['sphAccuracyOk', '3. Sphere power accuracy'],
  ['cylAccuracyOk', '4. Cylinder power accuracy'],
  ['axisAlignmentOk', '5. Axis alignment tolerance'],
  ['addPowerOk', '6. Bifocal / Progressive ADD power'],
  ['pdMeasurementOk', '7. Binocular & Monocular PD check'],
  ['fittingHeightOk', '8. Optical center & fitting height'],
  ['frameIntegrityOk', '9. Frame geometry & integrity'],
  ['coatingInspectionOk', '10. AR / Tint / Blue-cut coating check'],
  ['surfaceInspectionOk', '11. Lens surface (zero scratches/chips)'],
  ['templeAlignmentOk', '12. Temple alignment & bridge symmetry'],
  ['screwsSecureOk', '13. Screws, hinges & nylon rim secure'],
  ['appearanceOk', '14. Ultrasonic clean & cosmetic finish'],
];

interface QcChecklistState {
  rightLensOk: boolean;
  leftLensOk: boolean;
  sphAccuracyOk: boolean;
  cylAccuracyOk: boolean;
  axisAlignmentOk: boolean;
  addPowerOk: boolean;
  pdMeasurementOk: boolean;
  fittingHeightOk: boolean;
  frameIntegrityOk: boolean;
  coatingInspectionOk: boolean;
  surfaceInspectionOk: boolean;
  templeAlignmentOk: boolean;
  screwsSecureOk: boolean;
  appearanceOk: boolean;
}

const ALL_FALSE_QC: QcChecklistState = {
  rightLensOk: false,
  leftLensOk: false,
  sphAccuracyOk: false,
  cylAccuracyOk: false,
  axisAlignmentOk: false,
  addPowerOk: false,
  pdMeasurementOk: false,
  fittingHeightOk: false,
  frameIntegrityOk: false,
  coatingInspectionOk: false,
  surfaceInspectionOk: false,
  templeAlignmentOk: false,
  screwsSecureOk: false,
  appearanceOk: false,
};

const ALL_TRUE_QC: QcChecklistState = {
  rightLensOk: true,
  leftLensOk: true,
  sphAccuracyOk: true,
  cylAccuracyOk: true,
  axisAlignmentOk: true,
  addPowerOk: true,
  pdMeasurementOk: true,
  fittingHeightOk: true,
  frameIntegrityOk: true,
  coatingInspectionOk: true,
  surfaceInspectionOk: true,
  templeAlignmentOk: true,
  screwsSecureOk: true,
  appearanceOk: true,
};

export function WorkshopPage() {
  const { orgSummary } = useAuth();
  const qc = useQueryClient();

  const [tab, setTab] = useState<'tracking' | 'materials' | 'qc' | 'collection'>('tracking');
  const [viewMode, setViewMode] = useState<'list' | 'kanban'>('list');
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [msg, setMsg] = useState('');
  const [printDoc, setPrintDoc] = useState<PrintableDocumentData | null>(null);
  const [rxModalJob, setRxModalJob] = useState<WorkshopJobRow | null>(null);

  // QC Inspection state
  const [qcJobId, setQcJobId] = useState('');
  const [checklist, setChecklist] = useState<QcChecklistState>(ALL_TRUE_QC);
  const [qcResult, setQcResult] = useState<'PASS' | 'REWORK_REQUIRED' | 'EXCEPTION_APPROVED'>('PASS');
  const [qcRemarks, setQcRemarks] = useState('');
  const [qcExceptionReason, setQcExceptionReason] = useState('');

  // Technician assignment quick state
  const [assignJobId, setAssignJobId] = useState('');
  const [assignTechId, setAssignTechId] = useState('');
  const [assignDueDate, setAssignDueDate] = useState('');

  // Notify channel
  const [notifyChannel, setNotifyChannel] = useState<'SMS' | 'WHATSAPP' | 'PHONE'>('SMS');

  const overview = useQuery({
    queryKey: ['workshop-jobs'],
    queryFn: () => apiRequest<WorkshopOverview>('/api/workshop/jobs'),
  });

  const jobs = overview.data?.jobs || [];
  const stages = overview.data?.stages || [];
  const technicians = overview.data?.technicians || [];
  const materialIssues = overview.data?.materialIssues || [];

  const filteredJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return jobs.filter((j) => {
      if (branchFilter && j.branch_id !== branchFilter) return false;
      if (stageFilter && j.stage !== stageFilter) return false;
      if (q) {
        const hay = `${j.job_number} ${j.order_number || ''} ${j.customer_name || ''} ${j.technician_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [jobs, search, branchFilter, stageFilter]);

  const reserveMaterials = useMutation({
    mutationFn: (jobId: string) => apiRequest(`/api/workshop/jobs/${jobId}/reserve-materials`, { method: 'POST', body: {} }),
    onSuccess: (res: unknown) => {
      const r = res as { jobNumber: string };
      setMsg(`Materials reserved in workshop store for ${r.jobNumber}.`);
      void qc.invalidateQueries({ queryKey: ['workshop-jobs'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const issueMaterials = useMutation({
    mutationFn: (jobId: string) => apiRequest(`/api/workshop/jobs/${jobId}/issue-materials`, { method: 'POST', body: {} }),
    onSuccess: (res: unknown) => {
      const r = res as { jobNumber: string; totalCost: number };
      setMsg(`Materials issued once for ${r.jobNumber} ($${r.totalCost.toFixed(2)}). Double deduction blocked.`);
      void qc.invalidateQueries({ queryKey: ['workshop-jobs'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const consumeOrReturn = useMutation({
    mutationFn: ({ jobId, issueId, action }: { jobId: string; issueId: string; action: 'CONSUME' | 'RETURN' }) =>
      apiRequest(`/api/workshop/jobs/${jobId}/consume-return`, { method: 'POST', body: { issueId, action } }),
    onSuccess: () => {
      setMsg('Workshop material status updated.');
      void qc.invalidateQueries({ queryKey: ['workshop-jobs'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const assignTech = useMutation({
    mutationFn: () =>
      apiRequest(`/api/workshop/jobs/${assignJobId || jobs[0]?.id}/assign`, {
        method: 'POST',
        body: {
          technicianId: assignTechId || technicians[0]?.id,
          expectedCompletionDate: assignDueDate || undefined,
        },
      }),
    onSuccess: () => {
      setMsg('Technician assignment & completion SLA updated.');
      void qc.invalidateQueries({ queryKey: ['workshop-jobs'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const advanceStage = useMutation({
    mutationFn: ({ id, stage }: { id: string; stage: string }) =>
      apiRequest(`/api/workshop/jobs/${id}/advance`, { method: 'POST', body: { stage } }),
    onSuccess: () => {
      setMsg('Workshop job stage advanced.');
      void qc.invalidateQueries({ queryKey: ['workshop-jobs'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const submitQc = useMutation({
    mutationFn: () =>
      apiRequest<{ result: string; stage: string }>(`/api/workshop/jobs/${qcJobId || jobs[0]?.id}/qc`, {
        method: 'POST',
        body: {
          ...checklist,
          result: qcResult,
          remarks: qcRemarks || undefined,
          exceptionReason: qcExceptionReason || undefined,
        },
      }),
    onSuccess: (res) => {
      setMsg(`14-Point QC recorded (${res.result}) → Job stage is now ${res.stage.replace(/_/g, ' ')}.`);
      setQcRemarks('');
      setQcExceptionReason('');
      void qc.invalidateQueries({ queryKey: ['workshop-jobs'] });
      void qc.invalidateQueries({ queryKey: ['optical-overview'] });
      void qc.invalidateQueries({ queryKey: ['optical-dashboard'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const recordScrapRework = useMutation({
    mutationFn: ({ id, productId, actionType }: { id: string; productId: string; actionType: 'SCRAP' | 'REWORK' }) =>
      apiRequest(`/api/workshop/jobs/${id}/scrap-rework`, {
        method: 'POST',
        body: { productId, actionType, reason: `${actionType} logged from Workshop Material Control` },
      }),
    onSuccess: () => {
      setMsg('Replacement material issued and scrap/rework journal posted.');
      void qc.invalidateQueries({ queryKey: ['workshop-jobs'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const notifyCustomer = useMutation({
    mutationFn: (jobId: string) =>
      apiRequest<{ recipient: string; channel: string }>(`/api/workshop/jobs/${jobId}/notify`, {
        method: 'POST',
        body: { channel: notifyChannel },
      }),
    onSuccess: (res) => {
      setMsg(`Collection readiness notification sent via ${res.channel} to ${res.recipient}.`);
      void qc.invalidateQueries({ queryKey: ['workshop-jobs'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const deliverEyewear = useMutation({
    mutationFn: (jobId: string) => apiRequest(`/api/workshop/jobs/${jobId}/deliver`, { method: 'POST', body: {} }),
    onSuccess: () => {
      setMsg('Eyewear handover & physical delivery signed off.');
      void qc.invalidateQueries({ queryKey: ['workshop-jobs'] });
      void qc.invalidateQueries({ queryKey: ['optical-overview'] });
      void qc.invalidateQueries({ queryKey: ['optical-dashboard'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const printJobCard = (j: WorkshopJobRow) => {
    let rxNote = 'No Rx snapshot attached';
    if (j.rx_snapshot_json) {
      try {
        const snap = JSON.parse(j.rx_snapshot_json) as { binocular_pd?: number; eyes_json?: string };
        const eyes = snap.eyes_json ? (JSON.parse(snap.eyes_json) as { od: Record<string, string>; os: Record<string, string> }) : null;
        if (eyes) {
          rxNote = `PD ${snap.binocular_pd ?? '—'}mm | OD ${eyes.od.sph}/${eyes.od.cyl}×${eyes.od.axis} ADD ${eyes.od.add} | OS ${eyes.os.sph}/${eyes.os.cyl}×${eyes.os.axis} ADD ${eyes.os.add}`;
        }
      } catch {
        // ignore parse edge
      }
    }

    setPrintDoc({
      docType: 'OPTICAL WORKSHOP JOB CARD',
      docNumber: j.job_number,
      date: j.created_at,
      branchName: j.branch_name,
      partyLabel: 'Customer & Linked Order',
      partyValue: `${j.customer_name || 'Ready-Made Inventory'} · ${j.order_number || 'Internal Stock'}`,
      preparedBy: j.technician_name || 'Assigned Lab Tech',
      approvedBy: j.qc_status === 'PASS' || j.qc_status === 'EXCEPTION_APPROVED' ? `QC ${j.qc_status}` : 'Pending 14-Pt QC',
      notes: `${rxNote} | Due: ${j.expected_completion_date || 'TBD'} | Reworks: ${j.rework_count} | Scrap: ${j.scrap_qty}`,
      columns: ['Component', 'Specification', 'Material Control', 'Stage / QC'],
      rows: [
        ['Optical Frame', j.frame_name || 'Customer Own Frame', j.materials_issued ? 'Issued (Locked)' : 'Pending', j.stage],
        ['Optical Lenses', j.lens_name || 'N/A', j.materials_issued ? 'Issued (Locked)' : 'Pending', `QC: ${j.qc_status}`],
      ],
      totalLabel: 'Workshop Material Cost',
      totalValue: `$${j.production_cost.toFixed(2)}`,
    });
  };

  const KANBAN_COLS: Array<[string, string[]]> = [
    ['Intake & Materials', ['JOB_CARD_CREATED', 'RX_VERIFIED', 'AWAITING_MATERIALS', 'MATERIALS_RESERVED']],
    ['Surfacing & Edging', ['LENS_PREPARATION', 'CUTTING_AND_EDGING']],
    ['Fitting & Assembly', ['LENS_FITTING', 'ASSEMBLY', 'REWORK_REQUIRED']],
    ['Quality Control', ['QUALITY_INSPECTION']],
    ['Ready & Delivered', ['FINISHED_PRODUCT', 'DELIVERED']],
  ];

  const readyJobs = jobs.filter((j) => j.stage === 'FINISHED_PRODUCT' || j.stage === 'DELIVERED');

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Optical Workshop Production, Material Control & Mandatory QC</h1>
          <p className="text-xs text-slate-600 mt-1">
            Order-to-delivery lab lifecycle: Reserve → Single-Deduction Issue → Surfacing/Edging → Mandatory 14-Point QC → Notify → Handover
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto shrink-0">
          {(
            [
              ['tracking', 'Order Tracking & Kanban', Wrench],
              ['materials', 'Materials & Technicians', Users],
              ['qc', 'Mandatory 14-Pt QC', ClipboardCheck],
              ['collection', `Ready & Pickup (${jobs.filter((j) => j.stage === 'FINISHED_PRODUCT').length})`, PackageCheck],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                tab === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {msg && <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-md text-xs text-blue-900">{msg}</div>}

      {/* TAB 1: KANBAN & LIST TRACKING */}
      {tab === 'tracking' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative min-w-[200px] flex-1 max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search job #, order #, customer, tech..." className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 rounded-md" />
              </div>
              {orgSummary?.branches && orgSummary.branches.length > 1 && (
                <select value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
                  <option value="">All Branches</option>
                  {orgSummary.branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.code}</option>
                  ))}
                </select>
              )}
              <select value={stageFilter} onChange={(e) => setStageFilter(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
                <option value="">All Stages</option>
                {stages.map((s) => (
                  <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
                ))}
              </select>
            </div>
            <div className="inline-flex border border-slate-300 rounded-md overflow-hidden">
              <button type="button" onClick={() => setViewMode('list')} className={`inline-flex items-center gap-1 px-2.5 py-1.5 ${viewMode === 'list' ? 'bg-[#0F1E36] text-white' : 'bg-white text-slate-700'}`}>
                <List className="w-3.5 h-3.5" /> List
              </button>
              <button type="button" onClick={() => setViewMode('kanban')} className={`inline-flex items-center gap-1 px-2.5 py-1.5 border-l border-slate-300 ${viewMode === 'kanban' ? 'bg-[#0F1E36] text-white' : 'bg-white text-slate-700'}`}>
                <Kanban className="w-3.5 h-3.5" /> Kanban
              </button>
            </div>
          </div>

          {viewMode === 'list' ? (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="px-4 py-2.5">Job Card #</th>
                      <th className="px-4 py-2.5">Customer & Order</th>
                      <th className="px-4 py-2.5">Frame, Lens & Technician</th>
                      <th className="px-4 py-2.5">Stage & QC</th>
                      <th className="px-4 py-2.5 text-right">Prod Cost</th>
                      <th className="px-4 py-2.5 text-right">Workshop Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredJobs.map((j) => {
                      const nextMap: Record<string, string> = {
                        JOB_CARD_CREATED: 'LENS_PREPARATION',
                        RX_VERIFIED: 'LENS_PREPARATION',
                        AWAITING_MATERIALS: 'LENS_PREPARATION',
                        MATERIALS_RESERVED: 'LENS_PREPARATION',
                        LENS_PREPARATION: 'CUTTING_AND_EDGING',
                        CUTTING_AND_EDGING: 'LENS_FITTING',
                        LENS_FITTING: 'ASSEMBLY',
                        ASSEMBLY: 'QUALITY_INSPECTION',
                        REWORK_REQUIRED: 'QUALITY_INSPECTION',
                      };
                      const nextStage = nextMap[j.stage];
                      return (
                        <tr key={j.id}>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <div className="font-mono font-semibold text-slate-900">{j.job_number}</div>
                            <div className="text-[11px] text-slate-500">{j.priority} · Due {j.expected_completion_date || '—'}</div>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-slate-900">{j.customer_name || 'Stock Production'}</div>
                            <div className="font-mono text-[11px] text-slate-500">
                              {j.order_number || 'Internal'} · Pay: {j.order_payment_status || 'N/A'}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-slate-700">
                            <div>{j.frame_name || 'Frame'} + {j.lens_name || 'Lens'}</div>
                            <div className="text-[11px] text-slate-500">
                              Tech: {j.technician_name || 'Unassigned'} · Stock: {j.materials_issued ? 'Issued (Locked)' : j.stage === 'MATERIALS_RESERVED' ? 'Reserved' : 'Pending'}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <div className="font-semibold text-blue-800">{j.stage.replace(/_/g, ' ')}</div>
                            <div className={`text-[11px] font-medium ${j.qc_status === 'PASS' || j.qc_status === 'EXCEPTION_APPROVED' ? 'text-emerald-700' : j.qc_status === 'FAIL' ? 'text-red-700' : 'text-slate-500'}`}>
                              QC: {j.qc_status}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">${j.production_cost.toFixed(2)}</td>
                          <td className="px-4 py-2.5 text-right space-x-1 whitespace-nowrap">
                            {!j.materials_issued && j.stage !== 'MATERIALS_RESERVED' && (
                              <button type="button" onClick={() => reserveMaterials.mutate(j.id)} className="px-2 py-1 border border-amber-300 text-amber-800 rounded hover:bg-amber-50">
                                Reserve
                              </button>
                            )}
                            {!j.materials_issued && (
                              <button type="button" onClick={() => issueMaterials.mutate(j.id)} className="px-2 py-1 bg-amber-600 text-white rounded hover:bg-amber-700">
                                Issue Stock
                              </button>
                            )}
                            {nextStage && (
                              <button type="button" onClick={() => advanceStage.mutate({ id: j.id, stage: nextStage })} className="px-2 py-1 bg-blue-700 text-white rounded hover:bg-blue-800">
                                → {nextStage.replace(/_/g, ' ')}
                              </button>
                            )}
                            {j.stage === 'QUALITY_INSPECTION' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setQcJobId(j.id);
                                  setTab('qc');
                                }}
                                className="px-2 py-1 bg-emerald-700 text-white rounded hover:bg-emerald-800"
                              >
                                Run QC
                              </button>
                            )}
                            {j.rx_snapshot_json && (
                              <button type="button" onClick={() => setRxModalJob(j)} className="px-2 py-1 border border-slate-300 rounded hover:bg-slate-50">
                                <Eye className="w-3.5 h-3.5 inline" /> Rx
                              </button>
                            )}
                            <button type="button" onClick={() => printJobCard(j)} className="px-2 py-1 border border-slate-300 rounded hover:bg-slate-50">
                              <Printer className="w-3.5 h-3.5 inline" /> Card
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
              {KANBAN_COLS.map(([colName, stageKeys]) => {
                const colJobs = filteredJobs.filter((j) => stageKeys.includes(j.stage));
                return (
                  <div key={colName} className="bg-slate-100/80 border border-slate-200 rounded-lg p-2.5 space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-800 px-1">
                      <span>{colName}</span>
                      <span className="font-mono text-slate-500">{colJobs.length}</span>
                    </div>
                    <div className="space-y-2">
                      {colJobs.map((j) => (
                        <div key={j.id} className="bg-white border border-slate-200 rounded-md p-2.5 text-xs space-y-1">
                          <div className="flex justify-between font-mono font-semibold text-slate-900">
                            <span>{j.job_number}</span>
                            <span className="text-[10px] text-blue-700">{j.priority}</span>
                          </div>
                          <div className="font-medium text-slate-800 truncate">{j.customer_name || 'Stock'}</div>
                          <div className="text-[11px] text-slate-500 truncate">{j.frame_name}</div>
                          <div className="text-[10px] font-mono text-slate-500">
                            {j.stage.replace(/_/g, ' ')} · {j.technician_name || 'Unassigned'}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: MATERIALS & TECHNICIANS */}
      {tab === 'materials' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {technicians.map((t) => (
              <div key={t.id} className="bg-white border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-sm text-slate-900">{t.full_name}</div>
                  <span className="font-mono text-[11px] px-2 py-0.5 bg-slate-100 border border-slate-200 rounded">
                    {t.active_jobs}/{t.max_concurrent_jobs} active
                  </span>
                </div>
                <div className="text-slate-600">{t.specialty}</div>
                <div className="flex justify-between pt-2 border-t border-slate-100 font-mono text-[11px] text-slate-500">
                  <span>Completed: {t.completed_jobs}</span>
                  <span>Reworks: {t.total_reworks}</span>
                </div>
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              assignTech.mutate();
            }}
            className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end text-xs"
          >
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Workshop Job</label>
              <select value={assignJobId || jobs[0]?.id || ''} onChange={(e) => setAssignJobId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                {jobs.map((j) => (
                  <option key={j.id} value={j.id}>{j.job_number} · {j.customer_name || 'Stock'}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Assign Technician</label>
              <select value={assignTechId || technicians[0]?.id || ''} onChange={(e) => setAssignTechId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                {technicians.map((t) => (
                  <option key={t.id} value={t.id}>{t.full_name} ({t.active_jobs} active)</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Expected Completion Date</label>
              <input type="date" value={assignDueDate} onChange={(e) => setAssignDueDate(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
            </div>
            <button type="submit" disabled={assignTech.isPending} className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-md hover:bg-blue-800">
              Assign Technician & SLA
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 text-xs font-semibold text-slate-900">
              Single-Deduction Material Lifecycle Ledger (Reserve → Issue → Consume / Return / Scrap)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="px-3 py-2">Material</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Qty / Cost</th>
                    <th className="px-3 py-2 text-right">Lifecycle Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {materialIssues.map((m) => (
                    <tr key={m.id}>
                      <td className="px-3 py-2 font-medium">{m.product_name} <span className="font-mono text-[11px] text-slate-400">{m.sku}</span></td>
                      <td className="px-3 py-2 font-mono">{m.tx_type}</td>
                      <td className="px-3 py-2 font-mono text-[11px]">{m.status}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{m.qty_issued} × ${m.unit_cost.toFixed(2)}</td>
                      <td className="px-3 py-2 text-right space-x-1">
                        {m.tx_type === 'ISSUED' && m.status === 'ACTIVE' && (
                          <>
                            <button type="button" onClick={() => consumeOrReturn.mutate({ jobId: m.job_id, issueId: m.id, action: 'CONSUME' })} className="px-2 py-0.5 bg-emerald-700 text-white rounded">
                              Mark Consumed
                            </button>
                            <button type="button" onClick={() => consumeOrReturn.mutate({ jobId: m.job_id, issueId: m.id, action: 'RETURN' })} className="px-2 py-0.5 border border-slate-300 rounded">
                              Return Unused
                            </button>
                            <button type="button" onClick={() => recordScrapRework.mutate({ id: m.job_id, productId: m.product_id, actionType: 'REWORK' })} className="px-2 py-0.5 border border-red-300 text-red-700 rounded">
                              Rework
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
        </div>
      )}

      {/* TAB 3: MANDATORY 14-POINT QUALITY CONTROL */}
      {tab === 'qc' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitQc.mutate();
            }}
            className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-4 space-y-4 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Mandatory 14-Point Optical Quality Control Gate</h2>
                <p className="text-[11px] text-slate-500">Orders cannot move to Ready for Collection or Delivered without passing QC.</p>
              </div>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => setChecklist(ALL_TRUE_QC)} className="px-2 py-1 border border-slate-300 rounded hover:bg-slate-50">Check All 14</button>
                <button type="button" onClick={() => setChecklist(ALL_FALSE_QC)} className="px-2 py-1 border border-slate-300 rounded hover:bg-slate-50">Clear</button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Select Job Card for Inspection</label>
              <select value={qcJobId || jobs[0]?.id || ''} onChange={(e) => setQcJobId(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white font-medium">
                {jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.job_number} · {j.customer_name || 'Stock'} · Stage: {j.stage.replace(/_/g, ' ')} (QC: {j.qc_status})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {QC_ITEMS.map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 p-2 border border-slate-200 rounded bg-slate-50/60 cursor-pointer hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={checklist[key]}
                    onChange={(e) => setChecklist((prev) => ({ ...prev, [key]: e.target.checked }))}
                  />
                  <span className="text-slate-800">{label}</span>
                </label>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">QC Verdict</label>
                <select value={qcResult} onChange={(e) => setQcResult(e.target.value as 'PASS' | 'REWORK_REQUIRED' | 'EXCEPTION_APPROVED')} className="w-full px-2.5 py-2 border border-slate-300 rounded bg-white font-semibold">
                  <option value="PASS">PASS → Ready for Collection</option>
                  <option value="REWORK_REQUIRED">FAIL / Rework Required</option>
                  <option value="EXCEPTION_APPROVED">Authorized QC Exception Override</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Inspector Remarks</label>
                <input value={qcRemarks} onChange={(e) => setQcRemarks(e.target.value)} placeholder="Lensometry, tint & alignment notes..." className="w-full px-2.5 py-2 border border-slate-300 rounded" />
              </div>
            </div>

            {qcResult === 'EXCEPTION_APPROVED' && (
              <div>
                <label className="block text-[11px] font-semibold text-amber-800 mb-1">Authorized Exception Reason (Mandatory)</label>
                <input required value={qcExceptionReason} onChange={(e) => setQcExceptionReason(e.target.value)} placeholder="Specify clinical/supervisor justification for exception approval" className="w-full px-2.5 py-2 border border-amber-300 rounded bg-amber-50/40" />
              </div>
            )}

            <button type="submit" disabled={submitQc.isPending} className="w-full py-2.5 bg-emerald-700 text-white font-semibold rounded-md hover:bg-emerald-800">
              Submit Official QC Inspection
            </button>
          </form>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 text-xs font-semibold text-slate-900">Recent QC Inspection Audit Trail</div>
            <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
              {(overview.data?.qcChecks || []).length === 0 ? (
                <div className="p-4 text-xs text-slate-500">No QC inspections submitted yet.</div>
              ) : (
                overview.data?.qcChecks.map((q) => (
                  <div key={q.id} className="p-3 text-xs space-y-1">
                    <div className="flex justify-between font-mono font-semibold">
                      <span>{q.job_number}</span>
                      <span className={q.result === 'PASS' || q.result === 'EXCEPTION_APPROVED' ? 'text-emerald-700' : 'text-red-700'}>{q.result}</span>
                    </div>
                    <div className="text-slate-600">Inspector: {q.inspector_name} · {q.inspected_at.slice(0, 16).replace('T', ' ')}</div>
                    {q.remarks && <div className="text-slate-500">{q.remarks}</div>}
                    {q.exception_reason && <div className="text-amber-800">Exception: {q.exception_reason}</div>}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: READY FOR COLLECTION, NOTIFICATIONS & PHYSICAL DELIVERY */}
      {tab === 'collection' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="font-semibold text-slate-900">Customer Readiness Notification Channel & Physical Handover Desk</div>
            <select value={notifyChannel} onChange={(e) => setNotifyChannel(e.target.value as 'SMS' | 'WHATSAPP' | 'PHONE')} className="px-2.5 py-1.5 border border-slate-300 rounded bg-white">
              <option value="SMS">SMS Alert</option>
              <option value="WHATSAPP">WhatsApp</option>
              <option value="PHONE">Phone Call Log</option>
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="px-4 py-2.5">Job / Order #</th>
                    <th className="px-4 py-2.5">Customer & Phone</th>
                    <th className="px-4 py-2.5">QC & Payment Status</th>
                    <th className="px-4 py-2.5">Notification</th>
                    <th className="px-4 py-2.5 text-right">Collection Handover</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {readyJobs.length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">No jobs have passed QC for collection yet. Run the 14-point QC inspection to move jobs here.</td></tr>
                  ) : (
                    readyJobs.map((j) => (
                      <tr key={j.id}>
                        <td className="px-4 py-2.5 font-mono font-semibold">{j.job_number} · {j.order_number || 'Stock'}</td>
                        <td className="px-4 py-2.5">{j.customer_name || 'Stock'} · <span className="font-mono text-slate-500">{j.customer_phone || '—'}</span></td>
                        <td className="px-4 py-2.5">
                          <span className="text-emerald-700 font-semibold">QC {j.qc_status}</span> · Pay: {j.order_payment_status || 'N/A'}
                        </td>
                        <td className="px-4 py-2.5 text-[11px] text-slate-600">
                          {j.notified_at ? `Notified via ${j.notified_channel} (${j.notified_at.slice(0, 10)})` : 'Not yet notified'}
                        </td>
                        <td className="px-4 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                          {j.stage === 'FINISHED_PRODUCT' && (
                            <>
                              <button type="button" onClick={() => notifyCustomer.mutate(j.id)} className="inline-flex items-center gap-1 px-2.5 py-1 border border-blue-300 text-blue-800 rounded hover:bg-blue-50">
                                <Bell className="w-3 h-3" /> Notify Patient
                              </button>
                              <button type="button" onClick={() => deliverEyewear.mutate(j.id)} className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-700 text-white rounded hover:bg-emerald-800">
                                <CheckCircle2 className="w-3 h-3" /> Deliver Eyewear
                              </button>
                            </>
                          )}
                          {j.stage === 'DELIVERED' && (
                            <span className="text-emerald-800 font-medium">Delivered {j.delivered_at?.slice(0, 10)} by {j.delivered_by_name}</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Rx Snapshot Modal */}
      {rxModalJob && rxModalJob.rx_snapshot_json && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-3 text-xs shadow-xl">
            <div className="flex justify-between items-center border-b border-slate-200 pb-2">
              <h3 className="text-sm font-bold text-slate-900">Prescription Snapshot · {rxModalJob.job_number}</h3>
              <button type="button" onClick={() => setRxModalJob(null)} className="text-slate-500 hover:text-slate-900">Close</button>
            </div>
            {(() => {
              const snap = JSON.parse(rxModalJob.rx_snapshot_json!) as {
                rx_number?: string;
                prescribed_by?: string;
                binocular_pd?: number;
                monocular_pd_od?: number;
                monocular_pd_os?: number;
                fitting_height_od?: number;
                fitting_height_os?: number;
                eyes_json?: string;
              };
              const eyes = snap.eyes_json ? (JSON.parse(snap.eyes_json) as { od: Record<string, string>; os: Record<string, string> }) : null;
              return (
                <div className="space-y-2 font-mono">
                  <div>Rx #: {snap.rx_number || '—'} · Prescriber: {snap.prescribed_by || '—'}</div>
                  {eyes && (
                    <>
                      <div className="p-2 bg-slate-50 rounded border border-slate-200">OD: {eyes.od.sph} / {eyes.od.cyl} × {eyes.od.axis} ADD {eyes.od.add} ({eyes.od.prism} {eyes.od.base})</div>
                      <div className="p-2 bg-slate-50 rounded border border-slate-200">OS: {eyes.os.sph} / {eyes.os.cyl} × {eyes.os.axis} ADD {eyes.os.add} ({eyes.os.prism} {eyes.os.base})</div>
                    </>
                  )}
                  <div>PD: Binoc {snap.binocular_pd ?? '—'}mm (OD {snap.monocular_pd_od ?? '—'} / OS {snap.monocular_pd_os ?? '—'})</div>
                  <div>Fitting Height OD/OS: {snap.fitting_height_od ?? '—'} / {snap.fitting_height_os ?? '—'} mm</div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      <DocumentViewer doc={printDoc} onClose={() => setPrintDoc(null)} />
    </div>
  );
}
