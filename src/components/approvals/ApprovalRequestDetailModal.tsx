import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileText,
  History,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../../api/client';

export interface ApprovalActionItem {
  id: string;
  request_id: string;
  stage: number;
  user_id: string;
  user_name: string;
  action: string;
  comments: string | null;
  previous_status: string;
  new_status: string;
  acted_at: string;
}

export interface ApprovalStageItem {
  stage: number;
  roleCode: string;
  label: string;
  status: 'COMPLETED' | 'CURRENT' | 'REJECTED' | 'PENDING';
  action?: ApprovalActionItem | null;
}

export interface ApprovalDocumentLineItem {
  id: string;
  lineNo: number;
  code: string;
  description: string;
  uom: string;
  qtyPrimary: number;
  qtyPrimaryLabel?: string;
  qtySecondary?: number | null;
  qtySecondaryLabel?: string;
  qtyTertiary?: number | null;
  qtyTertiaryLabel?: string;
  unitCost: number;
  totalPrice: number;
  notes?: string | null;
}

export interface ApprovalLinkedDocument {
  type: string;
  number: string;
  status: string;
  date: string | null;
  currency: string;
  totalAmount: number;
  notes: string | null;
  rejectionReason: string | null;
  metadata: Array<{ label: string; value: string }>;
  items: ApprovalDocumentLineItem[];
}

export interface ApprovalRequestDetailResponse {
  request: {
    id: string;
    workflow_id: string;
    workflow_name: string;
    workflow_mode: string;
    workflow_min_amount: number;
    transaction_type: string;
    reference_id: string;
    reference_number: string;
    amount: number;
    current_stage: number;
    status: string;
    branch_id: string;
    branch_name: string;
    requested_by: string;
    requester_name: string | null;
    requester_email: string | null;
    created_at: string;
    total_stages: number;
    department_name: string | null;
  };
  stages: ApprovalStageItem[];
  actions: ApprovalActionItem[];
  document: ApprovalLinkedDocument | null;
  auditLogs: Array<{
    id: string;
    action: string;
    actor_name: string | null;
    details_json: string | null;
    created_at: string;
  }>;
  canActOnCurrentStage: boolean;
  requiredStageRole: string | null;
}

export function formatTxTypeLabel(type: string): string {
  switch (type) {
    case 'PURCHASE_ORDER':
      return 'Purchase Order';
    case 'WAREHOUSE_TRANSFER':
      return 'Warehouse Transfer';
    case 'STOCK_ITEM_REQUEST':
      return 'Stock Item Request';
    case 'DEPT_REQUISITION':
      return 'Department Requisition';
    case 'STOCK_ADJUSTMENT':
      return 'Stock Adjustment';
    default:
      return type.replace(/_/g, ' ');
  }
}

export function ApprovalStatusBadge({ status }: { status: string }) {
  if (status === 'APPROVED') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
        <CheckCircle2 className="w-3 h-3" />
        Approved
      </span>
    );
  }
  if (status === 'REJECTED') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-800 border border-rose-200">
        <XCircle className="w-3 h-3" />
        Rejected
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
      <Clock className="w-3 h-3" />
      Pending
    </span>
  );
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  return value.length >= 16 ? value.slice(0, 16).replace('T', ' ') : value;
}

function formatMoney(value: number, currency = 'USD'): string {
  const num = Number.isFinite(value) ? value : 0;
  return `${currency === 'USD' ? '$' : `${currency} `}${num.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

interface Props {
  requestId: string;
  canApprove: boolean;
  canReject: boolean;
  onClose: () => void;
  onActionRecorded: (message: string) => void;
}

export function ApprovalRequestDetailModal({
  requestId,
  canApprove,
  canReject,
  onClose,
  onActionRecorded,
}: Props) {
  const qc = useQueryClient();
  const [comments, setComments] = useState('');
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const detailQuery = useQuery({
    queryKey: ['approval-request-detail', requestId],
    queryFn: () => apiRequest<ApprovalRequestDetailResponse>(`/api/approvals/requests/${requestId}`),
    enabled: Boolean(requestId),
  });

  const actMutation = useMutation({
    mutationFn: (action: 'APPROVED' | 'REJECTED') =>
      apiRequest(`/api/approvals/requests/${requestId}/act`, {
        method: 'POST',
        body: {
          action,
          comments: comments.trim() || undefined,
        },
      }),
    onSuccess: (_data, action) => {
      setActionError('');
      setComments('');
      void qc.invalidateQueries({ queryKey: ['approvals'] });
      void qc.invalidateQueries({ queryKey: ['approval-request-detail', requestId] });
      onActionRecorded(
        action === 'APPROVED'
          ? 'Approval stage recorded successfully.'
          : 'Approval request rejected and recorded.',
      );
    },
    onError: (err: Error) => {
      setActionError(err.message);
    },
  });

  const detail = detailQuery.data;
  const req = detail?.request;
  const doc = detail?.document;
  const showQtySecondary = Boolean(doc?.items.some((i) => i.qtySecondary !== undefined && i.qtySecondary !== null));
  const showQtyTertiary = Boolean(doc?.items.some((i) => i.qtyTertiary !== undefined && i.qtyTertiary !== null));
  const primaryLabel = doc?.items[0]?.qtyPrimaryLabel || 'Qty';
  const secondaryLabel = doc?.items[0]?.qtySecondaryLabel || 'Processed';
  const tertiaryLabel = doc?.items[0]?.qtyTertiaryLabel || 'Received';
  const currency = doc?.currency || 'USD';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="approval-detail-title"
        className="w-full max-w-3xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="approval-detail-title"
                className="text-base font-bold text-slate-900 font-mono truncate"
              >
                {req ? req.reference_number : 'Approval Request Details'}
              </h2>
              {req && <ApprovalStatusBadge status={req.status} />}
              {req && (
                <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-slate-200/70 text-slate-700">
                  {formatTxTypeLabel(req.transaction_type)}
                </span>
              )}
            </div>
            {req && (
              <p className="text-xs text-slate-600 mt-1 truncate">
                {req.workflow_name} · {req.branch_name}
                {req.department_name ? ` · ${req.department_name}` : ''}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close approval request details"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {detailQuery.isLoading && (
            <div className="space-y-4 animate-pulse">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[1, 2, 3, 4].map((k) => (
                  <div key={k} className="h-16 bg-slate-100 rounded-lg" />
                ))}
              </div>
              <div className="h-28 bg-slate-100 rounded-lg" />
              <div className="h-44 bg-slate-100 rounded-lg" />
            </div>
          )}

          {detailQuery.isError && (
            <div className="p-4 rounded-lg border border-rose-200 bg-rose-50 text-xs text-rose-800 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Unable to load request details</div>
                <p className="mt-0.5">{(detailQuery.error as Error).message}</p>
              </div>
            </div>
          )}

          {detail && req && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="border border-slate-200 rounded-lg p-3 bg-white">
                  <div className="text-[11px] font-medium text-slate-500">Request Amount</div>
                  <div className="text-sm font-bold text-slate-900 font-mono tabular-nums mt-0.5">
                    {formatMoney(req.amount, currency)}
                  </div>
                </div>
                <div className="border border-slate-200 rounded-lg p-3 bg-white">
                  <div className="text-[11px] font-medium text-slate-500">Requested By</div>
                  <div className="text-xs font-semibold text-slate-900 mt-0.5 truncate" title={req.requester_name || req.requested_by}>
                    {req.requester_name || req.requested_by}
                  </div>
                  {req.requester_email && (
                    <div className="text-[10px] text-slate-500 truncate">{req.requester_email}</div>
                  )}
                </div>
                <div className="border border-slate-200 rounded-lg p-3 bg-white">
                  <div className="text-[11px] font-medium text-slate-500">Submitted</div>
                  <div className="text-xs font-semibold text-slate-900 font-mono mt-0.5">
                    {formatDateTime(req.created_at)}
                  </div>
                </div>
                <div className="border border-slate-200 rounded-lg p-3 bg-white">
                  <div className="text-[11px] font-medium text-slate-500">Stage Progress</div>
                  <div className="text-xs font-semibold text-slate-900 mt-0.5">
                    Stage {Math.min(req.current_stage, req.total_stages)} of {req.total_stages}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {req.workflow_mode} · Threshold ≥ {formatMoney(req.workflow_min_amount, currency)}
                  </div>
                </div>
              </div>

              <section className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-800 flex items-center justify-between">
                  <span>Workflow Stages</span>
                  <span className="text-[11px] font-normal text-slate-500">
                    {req.workflow_mode === 'PARALLEL' ? 'Parallel approval policy' : 'Sequential approval policy'}
                  </span>
                </div>
                <div className="p-4 space-y-2.5">
                  {detail.stages.length === 0 ? (
                    <p className="text-xs text-slate-500">No workflow stages configured.</p>
                  ) : (
                    detail.stages.map((st) => {
                      const icon =
                        st.status === 'COMPLETED' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : st.status === 'REJECTED' ? (
                          <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                        ) : st.status === 'CURRENT' ? (
                          <Clock className="w-4 h-4 text-blue-600 shrink-0" />
                        ) : (
                          <div className="w-4 h-4 rounded-full border-2 border-slate-300 shrink-0" />
                        );
                      const rowStyle =
                        st.status === 'CURRENT'
                          ? 'border-blue-200 bg-blue-50/60'
                          : st.status === 'COMPLETED'
                          ? 'border-emerald-200 bg-emerald-50/40'
                          : st.status === 'REJECTED'
                          ? 'border-rose-200 bg-rose-50/50'
                          : 'border-slate-200 bg-white';
                      return (
                        <div key={st.stage} className={`border rounded-md p-3 flex flex-wrap items-start justify-between gap-2 ${rowStyle}`}>
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div className="mt-0.5">{icon}</div>
                            <div>
                              <div className="text-xs font-semibold text-slate-900">
                                Stage {st.stage}: {st.label}
                              </div>
                              <div className="text-[11px] text-slate-600">
                                Required role: <span className="font-mono font-medium">{st.roleCode}</span>
                              </div>
                              {st.action?.comments && (
                                <div className="text-[11px] text-slate-700 mt-1 italic">
                                  &ldquo;{st.action.comments}&rdquo;
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="text-right text-[11px] shrink-0">
                            {st.action ? (
                              <>
                                <div className="font-semibold text-slate-800">
                                  {st.action.action} by {st.action.user_name}
                                </div>
                                <div className="font-mono text-slate-500">
                                  {formatDateTime(st.action.acted_at)}
                                </div>
                              </>
                            ) : (
                              <span
                                className={`font-medium ${
                                  st.status === 'CURRENT' ? 'text-blue-700' : 'text-slate-500'
                                }`}
                              >
                                {st.status === 'CURRENT' ? 'Awaiting Decision' : 'Pending Previous Stage'}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>

              <section className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-800 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-slate-500" />
                    Source Document Details
                  </span>
                  {doc && (
                    <span className="font-mono text-[11px] text-slate-600">
                      {doc.number} · {doc.status}
                    </span>
                  )}
                </div>

                {!doc ? (
                  <div className="p-4 text-xs text-slate-500 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-slate-400 shrink-0" />
                    The linked source document ({req.reference_number}) is no longer available or has no stored line items.
                  </div>
                ) : (
                  <div className="p-4 space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2.5 text-xs">
                      {doc.metadata.map((m) => (
                        <div key={m.label}>
                          <div className="text-[11px] text-slate-500">{m.label}</div>
                          <div className="font-medium text-slate-900 break-words">{m.value}</div>
                        </div>
                      ))}
                    </div>

                    {doc.notes && (
                      <div className="p-2.5 rounded bg-slate-50 border border-slate-200 text-xs text-slate-700">
                        <span className="font-semibold text-slate-800">Notes: </span>
                        {doc.notes}
                      </div>
                    )}

                    {doc.rejectionReason && (
                      <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-xs text-rose-800">
                        <span className="font-semibold">Rejection Reason: </span>
                        {doc.rejectionReason}
                      </div>
                    )}

                    <div className="border border-slate-200 rounded-md overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left border-collapse">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                              <th className="px-3 py-2 w-8">#</th>
                              <th className="px-3 py-2">Item</th>
                              <th className="px-3 py-2 whitespace-nowrap">UOM</th>
                              <th className="px-3 py-2 text-right whitespace-nowrap">{primaryLabel}</th>
                              {showQtySecondary && (
                                <th className="px-3 py-2 text-right whitespace-nowrap">{secondaryLabel}</th>
                              )}
                              {showQtyTertiary && (
                                <th className="px-3 py-2 text-right whitespace-nowrap">{tertiaryLabel}</th>
                              )}
                              <th className="px-3 py-2 text-right whitespace-nowrap">Unit Cost</th>
                              <th className="px-3 py-2 text-right whitespace-nowrap">Total</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {doc.items.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={6 + (showQtySecondary ? 1 : 0) + (showQtyTertiary ? 1 : 0)}
                                  className="px-3 py-4 text-center text-slate-500"
                                >
                                  No line items recorded on this document.
                                </td>
                              </tr>
                            ) : (
                              doc.items.map((item) => (
                                <tr key={item.id}>
                                  <td className="px-3 py-2 font-mono text-slate-500">{item.lineNo}</td>
                                  <td className="px-3 py-2">
                                    <div className="font-medium text-slate-900">{item.description}</div>
                                    <div className="text-[11px] font-mono text-slate-500">{item.code}</div>
                                    {item.notes && (
                                      <div className="text-[11px] text-slate-500 mt-0.5 italic">{item.notes}</div>
                                    )}
                                  </td>
                                  <td className="px-3 py-2 font-mono text-slate-700 whitespace-nowrap">{item.uom}</td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums">{item.qtyPrimary}</td>
                                  {showQtySecondary && (
                                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                                      {item.qtySecondary ?? 0}
                                    </td>
                                  )}
                                  {showQtyTertiary && (
                                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                                      {item.qtyTertiary ?? 0}
                                    </td>
                                  )}
                                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                                    {formatMoney(item.unitCost, currency)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                                    {formatMoney(item.totalPrice, currency)}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                          {doc.items.length > 0 && (
                            <tfoot>
                              <tr className="bg-slate-50 border-t border-slate-200 font-semibold">
                                <td
                                  colSpan={5 + (showQtySecondary ? 1 : 0) + (showQtyTertiary ? 1 : 0)}
                                  className="px-3 py-2 text-right text-slate-700"
                                >
                                  Document Total
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                                  {formatMoney(doc.totalAmount, currency)}
                                </td>
                              </tr>
                            </tfoot>
                          )}
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              <section className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-slate-500" />
                  Approval Decision History ({detail.actions.length})
                </div>
                {detail.actions.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">
                    No approval or rejection actions have been recorded yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {detail.actions.map((act) => (
                      <div key={act.id} className="px-4 py-3 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                act.action === 'APPROVED'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {act.action}
                            </span>
                            <span className="font-semibold text-slate-900">{act.user_name}</span>
                            <span className="text-slate-500">· Stage {act.stage}</span>
                          </div>
                          <span className="font-mono text-[11px] text-slate-500">
                            {formatDateTime(act.acted_at)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600">
                          Status changed: <span className="font-mono">{act.previous_status}</span> →{' '}
                          <span className="font-mono font-semibold">{act.new_status}</span>
                        </div>
                        {act.comments && (
                          <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 mt-1">
                            {act.comments}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {detail.auditLogs.length > 0 && (
                <section className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-800">
                    Audit Trail ({detail.auditLogs.length})
                  </div>
                  <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                    {detail.auditLogs.map((log) => (
                      <div key={log.id} className="px-4 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2">
                        <div className="text-slate-700">
                          <span className="font-mono font-semibold text-slate-900">{log.action}</span>{' '}
                          · {log.actor_name || 'System'}
                          {log.details_json && (
                            <span className="text-slate-500 font-mono ml-1.5 break-all">{log.details_json}</span>
                          )}
                        </div>
                        <span className="font-mono text-slate-500 shrink-0">
                          {formatDateTime(log.created_at)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {req.status === 'PENDING' && (canApprove || canReject) && (
                <section className="border border-blue-200 bg-blue-50/40 rounded-lg p-4 space-y-3">
                  <div className="text-xs font-semibold text-slate-900">Record Review Decision</div>
                  {!detail.canActOnCurrentStage ? (
                    <div className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2.5">
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        Stage {req.current_stage} requires role{' '}
                        <span className="font-mono font-semibold">{detail.requiredStageRole || 'ASSIGNED_ROLE'}</span>{' '}
                        to act. You have read-only visibility into this request.
                      </span>
                    </div>
                  ) : (
                    <>
                      <div>
                        <label htmlFor="approval-review-comments" className="block text-[11px] font-medium text-slate-700 mb-1">
                          Reviewer Comments (optional)
                        </label>
                        <textarea
                          id="approval-review-comments"
                          rows={2}
                          value={comments}
                          onChange={(e) => setComments(e.target.value)}
                          placeholder="Add justification, budget note, or rejection reason..."
                          className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                      {actionError && (
                        <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded p-2">
                          {actionError}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {canReject && (
                          <button
                            type="button"
                            disabled={actMutation.isPending}
                            onClick={() => actMutation.mutate('REJECTED')}
                            className="px-3.5 py-2 border border-rose-300 bg-white text-rose-700 text-xs font-semibold rounded-md hover:bg-rose-50 disabled:opacity-50"
                          >
                            {actMutation.isPending ? 'Saving...' : 'Reject Request'}
                          </button>
                        )}
                        {canApprove && (
                          <button
                            type="button"
                            disabled={actMutation.isPending}
                            onClick={() => actMutation.mutate('APPROVED')}
                            className="px-3.5 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-md hover:bg-emerald-800 disabled:opacity-50"
                          >
                            {actMutation.isPending ? 'Saving...' : 'Approve Stage'}
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </section>
              )}
            </>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 border border-slate-300 bg-white text-slate-700 text-xs font-medium rounded-md hover:bg-slate-100"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
