import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  DailyOpticalReconciliationRow,
  OpticalReconciliationPaymentRow,
  OpticalShiftReconciliationResponse,
  OpticalShiftSummaryRow,
} from '../components/optical/types';

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

function downloadCsvFile(filename: string, rows: Array<Array<string | number | null | undefined>>): void {
  const content = `\uFEFF${rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n')}`;
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const fmtMoney = (n: number | null | undefined): string => {
  if (n === null || n === undefined) return '—';
  const val = Number(n);
  return val < 0 ? `-$${Math.abs(val).toFixed(2)}` : `$${val.toFixed(2)}`;
};

const fmtSigned = (n: number | null | undefined): string => {
  if (n === null || n === undefined) return '—';
  const val = Number(n);
  if (Math.abs(val) < 0.005) return '$0.00';
  return val > 0 ? `+$${val.toFixed(2)}` : `-$${Math.abs(val).toFixed(2)}`;
};

function addPdfFooters(doc: jsPDF, preparedBy: string): void {
  const pageCount = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const generatedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
  for (let i = 1; i <= pageCount; i += 1) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.line(14, pageHeight - 13, pageWidth - 14, pageHeight - 13);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Prepared by: ${preparedBy}  ·  Generated: ${generatedAt}`, 14, pageHeight - 7);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 14, pageHeight - 7, { align: 'right' });
  }
}

function getLastAutoTableY(doc: jsPDF, fallback: number): number {
  const d = doc as jsPDF & { lastAutoTable?: { finalY?: number } };
  return d.lastAutoTable?.finalY ?? fallback;
}

export function exportSingleShiftCsv(
  shift: OpticalShiftSummaryRow,
  payments: OpticalReconciliationPaymentRow[],
  orgName: string,
): void {
  const rows: Array<Array<string | number | null | undefined>> = [
    ['OPTICAL POS SHIFT Z-REPORT & CASH DRAWER RECONCILIATION'],
    ['Organization', orgName, 'Branch', `${shift.branch_code} - ${shift.branch_name}`],
    ['Shop / Warehouse', `${shift.warehouse_code} - ${shift.warehouse_name}`, 'Register', `${shift.register_code} (${shift.register_name})`],
    ['Business Date', shift.business_date, 'Shift Status', shift.status],
    ['Opened By', shift.opened_by_name, 'Opened At', shift.opened_at],
    ['Closed By', shift.closed_by || 'OPEN', 'Closed At', shift.closed_at || 'OPEN'],
    [],
    ['TENDER & DRAWER RECONCILIATION', 'AMOUNT ($)'],
    ['Opening Cash Float', shift.opening_float.toFixed(2)],
    ['Cash Sales Collected', shift.cash_total.toFixed(2)],
    ['Less: Cash Refunds Paid Out', (-shift.refund_total).toFixed(2)],
    ['Expected Physical Drawer Cash', shift.expected_cash.toFixed(2)],
    ['Counted Drawer Cash', shift.counted_cash !== null ? shift.counted_cash.toFixed(2) : 'PENDING CLOSE'],
    ['Cash Over / (Short) Variance', shift.variance_amount !== null ? shift.variance_amount.toFixed(2) : 'PENDING CLOSE'],
    ['Bank Card Collections', shift.card_total.toFixed(2)],
    ['Telebirr Collections', shift.telebirr_total.toFixed(2)],
    ['Mobile Money Collections', shift.mobile_total.toFixed(2)],
    ['Insurance Billing', shift.insurance_total.toFixed(2)],
    ['Customer Credit / AR Charged', shift.credit_total.toFixed(2)],
    ['Non-Cash Refunds', (-shift.non_cash_refund_total).toFixed(2)],
    ['Credit Reversals', (-shift.credit_reversal_total).toFixed(2)],
    ['Net Shift Revenue', shift.net_shift_revenue.toFixed(2)],
    [],
    ['ITEMIZED SHIFT TRANSACTIONS'],
    ['Timestamp', 'Order #', 'Customer', 'Type', 'Tender Method', 'Reference #', 'Amount ($)', 'Cashier'],
    ...payments.map((p) => [
      p.paid_at.slice(0, 19).replace('T', ' '),
      p.order_number,
      p.customer_name,
      p.payment_type,
      p.payment_method,
      p.reference_number || '',
      p.amount.toFixed(2),
      p.received_by_name || '',
    ]),
  ];

  downloadCsvFile(`optical-shift-zreport-${shift.register_code}-${shift.business_date}.csv`, rows);
}

export function exportDailyReconciliationCsv(
  report: OpticalShiftReconciliationResponse,
  orgName: string,
): void {
  const scopeLabel = report.filters.dateFrom || report.filters.dateTo
    ? `${report.filters.dateFrom || 'Start'} to ${report.filters.dateTo || 'Today'}`
    : 'All Dates';

  const rows: Array<Array<string | number | null | undefined>> = [
    ['OPTICAL SHOP DAILY POS SHIFT SUMMARY & FINANCIAL RECONCILIATION'],
    ['Organization', orgName, 'Period', scopeLabel],
    ['Shifts Included', report.totals.shiftCount, 'Net Collections ($)', report.totals.netCollections.toFixed(2)],
    [],
    ['DAILY FINANCIAL RECONCILIATION BY BRANCH & DATE'],
    [
      'Business Date',
      'Branch',
      'Shifts (Open/Closed)',
      'Opening Float',
      'Cash Collected',
      'Bank Card',
      'Telebirr',
      'Mobile Money',
      'Insurance',
      'Credit Charged',
      'Cash Refunds',
      'Non-Cash Refunds',
      'Credit Reversals',
      'Net Collections',
      'Expected Drawer Cash',
      'Counted Drawer Cash',
      'Cash Variance',
      'Orders Count',
      'Gross Billed',
      ...(report.canViewFinanceGl ? ['GL Cash/Bank Net'] : []),
      'Reconciliation Status',
    ],
    ...report.dailyReconciliations.map((d) => [
      d.business_date,
      `${d.branch_code} - ${d.branch_name}`,
      `${d.shift_count} (${d.open_shift_count}/${d.closed_shift_count})`,
      d.opening_float_total.toFixed(2),
      d.cash_collected.toFixed(2),
      d.card_collected.toFixed(2),
      d.telebirr_collected.toFixed(2),
      d.mobile_collected.toFixed(2),
      d.insurance_collected.toFixed(2),
      d.credit_charged.toFixed(2),
      d.cash_refunds.toFixed(2),
      d.non_cash_refunds.toFixed(2),
      d.credit_reversals.toFixed(2),
      d.net_collections_total.toFixed(2),
      d.expected_cash_total.toFixed(2),
      d.counted_cash_total.toFixed(2),
      d.cash_variance_total.toFixed(2),
      d.orders_count,
      d.gross_orders_billed.toFixed(2),
      ...(report.canViewFinanceGl ? [(d.gl_posted_total ?? 0).toFixed(2)] : []),
      d.reconciliation_status,
    ]),
    [
      'TOTAL',
      'All Selected Branches',
      `${report.totals.shiftCount} (${report.totals.openShiftCount}/${report.totals.closedShiftCount})`,
      report.totals.openingFloat.toFixed(2),
      report.totals.cashCollected.toFixed(2),
      report.totals.cardCollected.toFixed(2),
      report.totals.telebirrCollected.toFixed(2),
      report.totals.mobileCollected.toFixed(2),
      report.totals.insuranceCollected.toFixed(2),
      report.totals.creditCharged.toFixed(2),
      report.totals.cashRefunds.toFixed(2),
      report.totals.nonCashRefunds.toFixed(2),
      report.totals.creditReversals.toFixed(2),
      report.totals.netCollections.toFixed(2),
      report.totals.expectedCash.toFixed(2),
      report.totals.countedCash.toFixed(2),
      report.totals.cashVariance.toFixed(2),
      report.totals.ordersCount,
      report.totals.grossOrdersBilled.toFixed(2),
      ...(report.canViewFinanceGl ? [''] : []),
      '',
    ],
    [],
    ['REGISTER SHIFT Z-REPORT SUMMARIES'],
    [
      'Business Date',
      'Register Code',
      'Register Name',
      'Branch',
      'Warehouse',
      'Status',
      'Opened By',
      'Opened At',
      'Closed By',
      'Closed At',
      'Opening Float',
      'Cash',
      'Card',
      'Telebirr',
      'Mobile',
      'Insurance',
      'Credit',
      'Cash Refunds',
      'Expected Cash',
      'Counted Cash',
      'Variance',
      'Net Shift Revenue',
      'Reconciliation',
    ],
    ...report.shifts.map((s) => [
      s.business_date,
      s.register_code,
      s.register_name,
      s.branch_name,
      s.warehouse_name,
      s.status,
      s.opened_by_name,
      s.opened_at.slice(0, 19).replace('T', ' '),
      s.closed_by || '',
      s.closed_at ? s.closed_at.slice(0, 19).replace('T', ' ') : '',
      s.opening_float.toFixed(2),
      s.cash_total.toFixed(2),
      s.card_total.toFixed(2),
      s.telebirr_total.toFixed(2),
      s.mobile_total.toFixed(2),
      s.insurance_total.toFixed(2),
      s.credit_total.toFixed(2),
      s.refund_total.toFixed(2),
      s.expected_cash.toFixed(2),
      s.counted_cash !== null ? s.counted_cash.toFixed(2) : '',
      s.variance_amount !== null ? s.variance_amount.toFixed(2) : '',
      s.net_shift_revenue.toFixed(2),
      s.reconciliation_status,
    ]),
    [],
    ['ITEMIZED TENDER & REFUND AUDIT TRAIL'],
    ['Paid At', 'Branch', 'Register', 'Order #', 'Customer', 'Type', 'Method', 'Reference #', 'Amount ($)', 'Received By'],
    ...report.paymentTransactions.map((p) => [
      p.paid_at.slice(0, 19).replace('T', ' '),
      p.branch_name,
      p.register_code || 'UNASSIGNED',
      p.order_number,
      p.customer_name,
      p.payment_type,
      p.payment_method,
      p.reference_number || '',
      p.amount.toFixed(2),
      p.received_by_name || '',
    ]),
  ];

  const fileTag = report.filters.dateFrom || new Date().toISOString().slice(0, 10);
  downloadCsvFile(`optical-pos-shift-reconciliation-${fileTag}.csv`, rows);
}

export function exportSingleDayRowCsv(
  day: DailyOpticalReconciliationRow,
  shiftsForDay: OpticalShiftSummaryRow[],
  paymentsForDay: OpticalReconciliationPaymentRow[],
  orgName: string,
): void {
  const rows: Array<Array<string | number | null | undefined>> = [
    ['DAILY OPTICAL POS FINANCIAL RECONCILIATION'],
    ['Organization', orgName, 'Branch', `${day.branch_code} - ${day.branch_name}`],
    ['Business Date', day.business_date, 'Status', day.reconciliation_status],
    [],
    ['SUMMARY METRIC', 'AMOUNT ($)'],
    ['Opening Float Total', day.opening_float_total.toFixed(2)],
    ['Cash Collected', day.cash_collected.toFixed(2)],
    ['Bank Card Collected', day.card_collected.toFixed(2)],
    ['Telebirr Collected', day.telebirr_collected.toFixed(2)],
    ['Mobile Money Collected', day.mobile_collected.toFixed(2)],
    ['Insurance Billed', day.insurance_collected.toFixed(2)],
    ['Customer Credit Charged', day.credit_charged.toFixed(2)],
    ['Cash Refunds Paid Out', day.cash_refunds.toFixed(2)],
    ['Non-Cash Refunds', day.non_cash_refunds.toFixed(2)],
    ['Credit Reversals', day.credit_reversals.toFixed(2)],
    ['Net Cash + Digital Collections', day.net_collections_total.toFixed(2)],
    ['Expected Physical Drawer Cash', day.expected_cash_total.toFixed(2)],
    ['Counted Physical Drawer Cash', day.counted_cash_total.toFixed(2)],
    ['Net Cash Drawer Variance', day.cash_variance_total.toFixed(2)],
    ['Gross Orders Billed', day.gross_orders_billed.toFixed(2)],
    [],
    ['SHIFTS ON THIS BUSINESS DATE'],
    ['Register', 'Shop', 'Opened By', 'Status', 'Opening Float', 'Cash', 'Card', 'Telebirr', 'Mobile/Ins', 'Credit', 'Refunds', 'Expected Cash', 'Counted Cash', 'Variance'],
    ...shiftsForDay.map((s) => [
      s.register_code,
      s.warehouse_name,
      s.opened_by_name,
      s.status,
      s.opening_float.toFixed(2),
      s.cash_total.toFixed(2),
      s.card_total.toFixed(2),
      s.telebirr_total.toFixed(2),
      (s.mobile_total + s.insurance_total).toFixed(2),
      s.credit_total.toFixed(2),
      s.refund_total.toFixed(2),
      s.expected_cash.toFixed(2),
      s.counted_cash !== null ? s.counted_cash.toFixed(2) : '',
      s.variance_amount !== null ? s.variance_amount.toFixed(2) : '',
    ]),
    [],
    ['TRANSACTIONS'],
    ['Time', 'Register', 'Order #', 'Customer', 'Type', 'Method', 'Reference', 'Amount ($)', 'Cashier'],
    ...paymentsForDay.map((p) => [
      p.paid_at.slice(0, 19).replace('T', ' '),
      p.register_code || 'UNASSIGNED',
      p.order_number,
      p.customer_name,
      p.payment_type,
      p.payment_method,
      p.reference_number || '',
      p.amount.toFixed(2),
      p.received_by_name || '',
    ]),
  ];

  downloadCsvFile(`optical-daily-reconciliation-${day.branch_code}-${day.business_date}.csv`, rows);
}

export function exportShiftZReportPdf(
  shift: OpticalShiftSummaryRow,
  payments: OpticalReconciliationPaymentRow[],
  meta: { orgName: string; preparedBy: string },
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();

  // Header Banner
  doc.setFillColor(15, 30, 54); // #0F1E36
  doc.rect(0, 0, pageW, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(meta.orgName || 'Eye Hospital Group', 14, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(191, 219, 254);
  doc.text(`OPTICAL SHOP POS SHIFT Z-REPORT & CASH DRAWER RECONCILIATION`, 14, 17.5);
  doc.text(`${shift.branch_code} · ${shift.branch_name}  |  ${shift.warehouse_name}`, 14, 23);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(shift.register_code, pageW - 14, 12, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Date: ${shift.business_date}  ·  ${shift.status}`, pageW - 14, 18, { align: 'right' });
  doc.text(`Status: ${shift.reconciliation_status}`, pageW - 14, 23, { align: 'right' });

  // Shift Metadata Grid
  autoTable(doc, {
    startY: 33,
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
    head: [['Register Name', 'Opened By / Time', 'Closed By / Time', 'Transactions / Orders']],
    body: [[
      `${shift.register_name} (${shift.register_code})`,
      `${shift.opened_by_name}\n${shift.opened_at.slice(0, 19).replace('T', ' ')}`,
      shift.closed_at ? `${shift.closed_by || 'Supervisor'}\n${shift.closed_at.slice(0, 19).replace('T', ' ')}` : 'Shift Still OPEN',
      `${shift.tx_count} payments · ${shift.order_count} orders · ${shift.refund_count} refunds`,
    ]],
  });

  // Cash Drawer Reconciliation & Tender Breakdown Side-by-Side
  const afterMetaY = getLastAutoTableY(doc, 54) + 5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('1. Cash Drawer Physical Reconciliation & Tender Breakdown', 14, afterMetaY);

  autoTable(doc, {
    startY: afterMetaY + 3,
    theme: 'striped',
    styles: { fontSize: 8.5, cellPadding: 2.4 },
    headStyles: { fillColor: [15, 30, 54], textColor: [255, 255, 255] },
    columnStyles: {
      1: { halign: 'right', font: 'courier', fontStyle: 'bold' },
      3: { halign: 'right', font: 'courier', fontStyle: 'bold' },
    },
    head: [['Cash Drawer Control', 'Amount', 'Non-Cash & Credit Tenders', 'Amount']],
    body: [
      ['Opening Cash Float', fmtMoney(shift.opening_float), 'Bank Card Collections', fmtMoney(shift.card_total)],
      ['(+) Cash Sales Collected', fmtMoney(shift.cash_total), 'Telebirr Collections', fmtMoney(shift.telebirr_total)],
      ['(-) Cash Refunds Paid Out', fmtMoney(-shift.refund_total), 'Mobile Money Collections', fmtMoney(shift.mobile_total)],
      ['(=) Expected Physical Cash', fmtMoney(shift.expected_cash), 'Insurance Billing', fmtMoney(shift.insurance_total)],
      ['Counted Physical Cash', shift.counted_cash !== null ? fmtMoney(shift.counted_cash) : 'Pending Close', 'Customer Credit / AR Charged', fmtMoney(shift.credit_total)],
      ['Cash Over / (Short) Variance', fmtSigned(shift.variance_amount), 'Non-Cash / Credit Refunds', fmtMoney(-(shift.non_cash_refund_total + shift.credit_reversal_total))],
      ['Net Cash Collected', fmtMoney(shift.net_cash_collected), 'Net Shift Revenue (All Tenders)', fmtMoney(shift.net_shift_revenue)],
    ],
  });

  // Shift Itemized Ledger
  const afterRecY = getLastAutoTableY(doc, 125) + 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(`2. Itemized Shift Payment & Refund Transactions (${payments.length})`, 14, afterRecY);

  autoTable(doc, {
    startY: afterRecY + 3,
    theme: 'grid',
    styles: { fontSize: 7.8, cellPadding: 2 },
    headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255] },
    columnStyles: {
      5: { halign: 'right', font: 'courier', fontStyle: 'bold' },
    },
    head: [['Time', 'Order #', 'Customer', 'Type / Method', 'Ref #', 'Amount', 'Cashier']],
    body: payments.length > 0
      ? payments.map((p) => [
          p.paid_at.slice(0, 16).replace('T', ' '),
          p.order_number,
          p.customer_name,
          `${p.payment_type} · ${p.payment_method}`,
          p.reference_number || '—',
          fmtMoney(p.amount),
          p.received_by_name || '—',
        ])
      : [['—', 'No transactions linked to this register shift', '', '', '', '$0.00', '']],
  });

  // Sign-off Block
  const signY = Math.min(getLastAutoTableY(doc, 220) + 14, 265);
  doc.setDrawColor(148, 163, 184);
  doc.line(14, signY, 72, signY);
  doc.line(80, signY, 138, signY);
  doc.line(146, signY, 196, signY);
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(`Cashier: ${shift.opened_by_name}`, 14, signY + 4.5);
  doc.text('Optical Manager Sign-Off', 80, signY + 4.5);
  doc.text('Finance / Cash Audit', 146, signY + 4.5);

  addPdfFooters(doc, meta.preparedBy);
  doc.save(`optical-shift-zreport-${shift.register_code}-${shift.business_date}.pdf`);
}

export function exportFinancialReconciliationPdf(
  report: OpticalShiftReconciliationResponse,
  meta: { orgName: string; preparedBy: string; branchLabel: string },
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const periodLabel = report.filters.dateFrom || report.filters.dateTo
    ? `${report.filters.dateFrom || 'Inception'} to ${report.filters.dateTo || 'Today'}`
    : 'All Dates';

  // Header Banner
  doc.setFillColor(15, 30, 54);
  doc.rect(0, 0, pageW, 25, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(meta.orgName || 'Eye Hospital Group', 14, 10);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(191, 219, 254);
  doc.text('DAILY OPTICAL SHOP POS SHIFT SUMMARIES & FINANCIAL RECONCILIATION REPORT', 14, 16.5);
  doc.text(`Scope: ${meta.branchLabel}  |  Period: ${periodLabel}  |  Shift Filter: ${report.filters.status}`, 14, 21.5);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Net Collections: ${fmtMoney(report.totals.netCollections)}`, pageW - 14, 11, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Shifts: ${report.totals.shiftCount} (${report.totals.openShiftCount} Open / ${report.totals.closedShiftCount} Closed)`, pageW - 14, 16.5, { align: 'right' });
  doc.text(`Net Cash Variance: ${fmtSigned(report.totals.cashVariance)}`, pageW - 14, 21.5, { align: 'right' });

  // Executive KPI Strip Table
  autoTable(doc, {
    startY: 29,
    theme: 'grid',
    styles: { fontSize: 8.2, cellPadding: 2.2, halign: 'right', font: 'courier', fontStyle: 'bold' },
    headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], halign: 'center', font: 'helvetica', fontStyle: 'bold' },
    head: [[
      'Opening Float',
      'Cash Sales',
      'Bank Card',
      'Telebirr',
      'Mobile & Ins.',
      'Credit Charged',
      'Total Refunds',
      'Net Collections',
      'Expected Cash',
      'Counted Cash',
      'Variance',
    ]],
    body: [[
      fmtMoney(report.totals.openingFloat),
      fmtMoney(report.totals.cashCollected),
      fmtMoney(report.totals.cardCollected),
      fmtMoney(report.totals.telebirrCollected),
      fmtMoney(report.totals.mobileCollected + report.totals.insuranceCollected),
      fmtMoney(report.totals.creditCharged),
      fmtMoney(-report.totals.totalRefunds),
      fmtMoney(report.totals.netCollections),
      fmtMoney(report.totals.expectedCash),
      fmtMoney(report.totals.countedCash),
      fmtSigned(report.totals.cashVariance),
    ]],
  });

  // Section 1: Daily Financial Reconciliations
  const y1 = getLastAutoTableY(doc, 46) + 5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('1. Daily Optical Financial Reconciliation by Date & Branch', 14, y1);

  autoTable(doc, {
    startY: y1 + 2.5,
    theme: 'striped',
    styles: { fontSize: 7.5, cellPadding: 1.8 },
    headStyles: { fillColor: [15, 30, 54], textColor: [255, 255, 255] },
    columnStyles: {
      2: { halign: 'center' },
      3: { halign: 'right', font: 'courier' },
      4: { halign: 'right', font: 'courier' },
      5: { halign: 'right', font: 'courier' },
      6: { halign: 'right', font: 'courier' },
      7: { halign: 'right', font: 'courier' },
      8: { halign: 'right', font: 'courier' },
      9: { halign: 'right', font: 'courier', fontStyle: 'bold' },
      10: { halign: 'right', font: 'courier' },
      11: { halign: 'right', font: 'courier' },
      12: { halign: 'right', font: 'courier', fontStyle: 'bold' },
    },
    head: [[
      'Date',
      'Branch',
      'Shifts',
      'Cash',
      'Card',
      'Telebirr',
      'Mob/Ins',
      'Credit',
      'Refunds',
      'Net Collected',
      'Exp. Cash',
      'Counted',
      'Variance',
      ...(report.canViewFinanceGl ? ['GL Cash/Bank'] : []),
      'Status',
    ]],
    body: report.dailyReconciliations.length > 0
      ? report.dailyReconciliations.map((d) => [
          d.business_date,
          `${d.branch_code} · ${d.branch_name}`,
          `${d.shift_count} (${d.open_shift_count}O/${d.closed_shift_count}C)`,
          fmtMoney(d.cash_collected),
          fmtMoney(d.card_collected),
          fmtMoney(d.telebirr_collected),
          fmtMoney(d.mobile_collected + d.insurance_collected),
          fmtMoney(d.credit_charged),
          fmtMoney(-d.total_refunds),
          fmtMoney(d.net_collections_total),
          fmtMoney(d.expected_cash_total),
          fmtMoney(d.counted_cash_total),
          fmtSigned(d.cash_variance_total),
          ...(report.canViewFinanceGl ? [fmtMoney(d.gl_posted_total)] : []),
          d.reconciliation_status,
        ])
      : [['No daily reconciliation activity for selected filters', '', '', '', '', '', '', '', '', '', '', '', '', ...(report.canViewFinanceGl ? [''] : []), '']],
  });

  // Section 2: Cash Register Shift Z-Reports
  const y2 = getLastAutoTableY(doc, 100) + 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`2. Cash Register Shift Summaries (${report.shifts.length})`, 14, y2);

  autoTable(doc, {
    startY: y2 + 2.5,
    theme: 'grid',
    styles: { fontSize: 7.4, cellPadding: 1.8 },
    headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255] },
    columnStyles: {
      5: { halign: 'right', font: 'courier' },
      6: { halign: 'right', font: 'courier' },
      7: { halign: 'right', font: 'courier' },
      8: { halign: 'right', font: 'courier' },
      9: { halign: 'right', font: 'courier' },
      10: { halign: 'right', font: 'courier' },
      11: { halign: 'right', font: 'courier' },
      12: { halign: 'right', font: 'courier', fontStyle: 'bold' },
      13: { halign: 'right', font: 'courier' },
      14: { halign: 'right', font: 'courier', fontStyle: 'bold' },
    },
    head: [[
      'Date',
      'Register',
      'Branch / Shop',
      'Opened By',
      'Status',
      'Float',
      'Cash',
      'Card',
      'Telebirr',
      'Mob/Ins',
      'Credit',
      'Refunds',
      'Exp. Cash',
      'Counted',
      'Variance',
      'Rec. Status',
    ]],
    body: report.shifts.length > 0
      ? report.shifts.map((s) => [
          s.business_date,
          s.register_code,
          `${s.branch_code} · ${s.warehouse_name}`,
          s.opened_by_name,
          s.status,
          fmtMoney(s.opening_float),
          fmtMoney(s.cash_total),
          fmtMoney(s.card_total),
          fmtMoney(s.telebirr_total),
          fmtMoney(s.mobile_total + s.insurance_total),
          fmtMoney(s.credit_total),
          fmtMoney(-s.refund_total),
          fmtMoney(s.expected_cash),
          s.counted_cash !== null ? fmtMoney(s.counted_cash) : '—',
          fmtSigned(s.variance_amount),
          s.reconciliation_status,
        ])
      : [['No cash register shifts recorded for selected filters', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']],
  });

  // Section 3: Itemized Payment & Refund Audit Trail (capped at 150 rows for crisp PDF sizing)
  if (report.paymentTransactions.length > 0) {
    const y3 = getLastAutoTableY(doc, 150) + 6;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    const displayedTx = report.paymentTransactions.slice(0, 150);
    doc.text(
      `3. Tender & Refund Audit Trail (${displayedTx.length}${report.paymentTransactions.length > 150 ? ` of ${report.paymentTransactions.length}` : ''} entries)`,
      14,
      y3,
    );

    autoTable(doc, {
      startY: y3 + 2.5,
      theme: 'striped',
      styles: { fontSize: 7.2, cellPadding: 1.6 },
      headStyles: { fillColor: [51, 65, 85], textColor: [255, 255, 255] },
      columnStyles: {
        7: { halign: 'right', font: 'courier', fontStyle: 'bold' },
      },
      head: [['Paid At', 'Branch', 'Register', 'Order #', 'Customer', 'Type', 'Method / Ref', 'Amount', 'Cashier']],
      body: displayedTx.map((p) => [
        p.paid_at.slice(0, 16).replace('T', ' '),
        p.branch_name,
        p.register_code || 'UNASSIGNED',
        p.order_number,
        p.customer_name,
        p.payment_type,
        `${p.payment_method}${p.reference_number ? ` (${p.reference_number})` : ''}`,
        fmtMoney(p.amount),
        p.received_by_name || '—',
      ]),
    });
  }

  addPdfFooters(doc, meta.preparedBy);
  const fileTag = report.filters.dateFrom || new Date().toISOString().slice(0, 10);
  doc.save(`optical-pos-shift-reconciliation-${fileTag}.pdf`);
}
