import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { OrganizationProfile } from '../context/AuthContext';

export interface StockItemRequestItem {
  id?: string;
  line_no: number;
  product_id?: string | null;
  item_code: string;
  item_description: string;
  uom: string;
  qty: number;
  unit_price: number;
  total_price: number;
  notes?: string | null;
  category_name?: string | null;
  available_qty?: number | null;
}

export interface StockItemRequestRecord {
  id: string;
  organization_id?: string;
  branch_id: string;
  branch_name?: string;
  warehouse_id?: string | null;
  warehouse_name?: string | null;
  department_id?: string | null;
  department_name: string;
  department_code?: string | null;
  request_number: string;
  request_date: string;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'ISSUED' | 'REJECTED';
  currency: string;
  grand_total: number;
  notes?: string | null;
  requested_by_name: string;
  requested_at?: string | null;
  issued_by_name?: string | null;
  issued_at?: string | null;
  approved_by_name?: string | null;
  approved_at?: string | null;
  approval_request_id?: string | null;
  rejection_reason?: string | null;
  item_count?: number;
  total_qty?: number;
  created_at?: string;
  updated_at?: string;
  items?: StockItemRequestItem[];
  auditLogs?: Array<{
    id: string;
    action: string;
    user_id?: string | null;
    actor_name?: string | null;
    details_json?: string | null;
    created_at: string;
  }>;
  approvalActions?: Array<{
    id: string;
    stage: number;
    user_id?: string | null;
    user_name?: string | null;
    action: string;
    comments?: string | null;
    previous_status?: string | null;
    new_status?: string | null;
    acted_at: string;
  }>;
  stockTransactions?: Array<{
    id: string;
    tx_number: string;
    tx_type: string;
    notes?: string | null;
    posted_at: string;
    posted_by_name?: string | null;
    warehouse_name?: string | null;
    line_count: number;
    total_units: number;
    total_cost: number;
  }>;
}

export const DISTRIBUTION_COPIES = [
  '1st Copy – Store',
  '2nd Copy – Finance',
  '3rd Copy – Department',
] as const;

export function formatMoney(amount: number, currency = 'USD'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency && currency.length === 3 ? currency.toUpperCase() : 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safe);
  } catch {
    return `${currency} ${safe.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
}

export function formatQty(qty: number): string {
  const safe = Number.isFinite(qty) ? qty : 0;
  return Number.isInteger(safe)
    ? safe.toLocaleString('en-US')
    : safe.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
}

function getLogoFormat(dataUrl?: string | null): 'PNG' | 'JPEG' | 'WEBP' | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  if (dataUrl.startsWith('data:image/png')) return 'PNG';
  if (dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')) return 'JPEG';
  if (dataUrl.startsWith('data:image/webp')) return 'WEBP';
  return null;
}

function getCurrencyExcelFormat(currency = 'USD'): string {
  const code = (currency || 'USD').toUpperCase();
  if (code === 'USD') return '"$"#,##0.00';
  if (code === 'EUR') return '"€"#,##0.00';
  if (code === 'GBP') return '"£"#,##0.00';
  return `#,##0.00 "${code}"`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Generates a print-ready A4 PDF matching the Stock Item Request Form layout:
 * branded header, request info, repeating table headers, grand total,
 * three handwritten signature blocks, distribution footer, and Page X of Y.
 */
export function exportStockRequestPdf(
  request: StockItemRequestRecord,
  org?: OrganizationProfile | null,
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297mm
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2;
  const currency = request.currency || org?.currency || 'USD';
  const items = request.items || [];
  const grandTotal =
    items.length > 0
      ? items.reduce((sum, item) => sum + Number(item.qty) * Number(item.unit_price), 0)
      : Number(request.grand_total || 0);

  // Header band
  let headerY = 12;
  const logoFmt = getLogoFormat(org?.logo_data_url);
  let textStartX = marginX;
  if (logoFmt && org?.logo_data_url) {
    try {
      doc.addImage(org.logo_data_url, logoFmt, marginX, headerY, 22, 16, undefined, 'FAST');
      textStartX = marginX + 26;
    } catch {
      textStartX = marginX;
    }
  }

  const orgName = org?.name || 'OptiCare Eye Hospital Group';
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text(orgName, textStartX, headerY + 5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(71, 85, 105);
  const contactParts: string[] = [];
  if (org?.address) contactParts.push(org.address);
  if (org?.phone) contactParts.push(`Tel: ${org.phone}`);
  if (org?.email) contactParts.push(org.email);
  if (contactParts.length > 0) {
    doc.text(contactParts.join('  |  '), textStartX, headerY + 10, {
      maxWidth: contentWidth - (textStartX - marginX) - 56,
    });
  }
  const taxParts: string[] = [];
  if (org?.tin || org?.tax_id) taxParts.push(`TIN: ${org.tin || org.tax_id}`);
  if (org?.vat_number) taxParts.push(`VAT: ${org.vat_number}`);
  if (request.branch_name) taxParts.push(request.branch_name);
  if (taxParts.length > 0) {
    doc.text(taxParts.join('  |  '), textStartX, headerY + 14.5);
  }

  // Form Title on right
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('STORE STOCK ITEM', pageWidth - marginX, headerY + 4.5, { align: 'right' });
  doc.text('REQUEST FORM', pageWidth - marginX, headerY + 9.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Status: ${request.status}`, pageWidth - marginX, headerY + 14.5, { align: 'right' });

  // Divider line
  headerY = 31;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(marginX, headerY, pageWidth - marginX, headerY);

  // Request information box
  const infoY = headerY + 3.5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.rect(marginX, infoY, contentWidth, 16, 'FD');

  const col1 = marginX + 3;
  const col2 = marginX + contentWidth * 0.34;
  const col3 = marginX + contentWidth * 0.68;

  doc.setFontSize(7);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(100, 116, 139);
  doc.text('REQUESTING DEPARTMENT', col1, infoY + 4.8);
  doc.text('DATE', col2, infoY + 4.8);
  doc.text('REQUEST NO.', col3, infoY + 4.8);

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(request.department_name, col1, infoY + 10.5, { maxWidth: contentWidth * 0.31 });
  doc.setFont('helvetica', 'normal');
  doc.text(request.request_date, col2, infoY + 10.5);
  doc.setFont('courier', 'bold');
  doc.text(request.request_number, col3, infoY + 10.5);

  if (request.warehouse_name) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(`Issuing Store: ${request.warehouse_name}`, col1, infoY + 14.3);
  }

  // Item List Table (repeating thead automatically across pages)
  const tableBody = items.map((item, idx) => [
    String(item.line_no || idx + 1),
    item.item_code,
    item.item_description,
    item.uom,
    formatQty(Number(item.qty)),
    formatMoney(Number(item.unit_price), currency),
    formatMoney(Number(item.qty) * Number(item.unit_price), currency),
  ]);

  autoTable(doc, {
    startY: infoY + 20,
    margin: { left: marginX, right: marginX, top: 14, bottom: 18 },
    head: [['No.', 'Item Code', 'Item Description', 'UOM', 'Qty', 'Unit Price', 'Total Price']],
    body: tableBody,
    foot: [
      [
        {
          content: 'Grand Total',
          colSpan: 6,
          styles: { halign: 'right', fontStyle: 'bold', textColor: [15, 23, 42], fillColor: [241, 245, 249] },
        },
        {
          content: formatMoney(grandTotal, currency),
          styles: { halign: 'right', fontStyle: 'bold', textColor: [15, 23, 42], fillColor: [241, 245, 249] },
        },
      ],
    ],
    showHead: 'everyPage',
    showFoot: 'lastPage',
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: { top: 2.5, right: 2.5, bottom: 2.5, left: 2.5 },
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      textColor: [15, 23, 42],
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
      halign: 'left',
      lineColor: [15, 23, 42],
    },
    footStyles: {
      fontSize: 9,
      lineColor: [148, 163, 184],
      lineWidth: 0.25,
    },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 23, font: 'courier', fontSize: 8 },
      2: { cellWidth: 'auto' },
      3: { cellWidth: 18, halign: 'center' },
      4: { cellWidth: 18, halign: 'right' },
      5: { cellWidth: 28, halign: 'right' },
      6: { cellWidth: 30, halign: 'right', fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (data.section === 'head') {
        if (data.column.index === 0 || data.column.index === 3) data.cell.styles.halign = 'center';
        if (data.column.index >= 4) data.cell.styles.halign = 'right';
      }
    },
  });

  // Position Notes + Authorization Signatures + Distribution Footer without awkward splits
  const autoTableDoc = doc as jsPDF & { lastAutoTable?: { finalY: number } };
  let cursorY = (autoTableDoc.lastAutoTable?.finalY ?? infoY + 40) + 6;
  const notesBlockHeight = request.notes ? 14 : 0;
  const signaturesHeight = 36;
  const distributionHeight = 16;
  const neededHeight = notesBlockHeight + signaturesHeight + distributionHeight;

  if (cursorY + neededHeight > pageHeight - 16) {
    doc.addPage();
    cursorY = 18;
  }

  if (request.notes) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text('REMARKS / PURPOSE:', marginX, cursorY);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    const wrappedNotes = doc.splitTextToSize(request.notes, contentWidth);
    doc.text(wrappedNotes.slice(0, 2), marginX, cursorY + 4.5);
    cursorY += 13;
  }

  // Three authorization signature boxes
  const sigGap = 4;
  const sigBoxWidth = (contentWidth - sigGap * 2) / 3;
  const sigBoxHeight = 31;
  const sigBlocks = [
    {
      title: 'Requested By',
      name: request.requested_by_name || '',
      date: request.requested_at ? request.requested_at.slice(0, 10) : request.request_date,
    },
    {
      title: 'Issued By',
      name: request.issued_by_name || '',
      date: request.issued_at ? request.issued_at.slice(0, 10) : '',
    },
    {
      title: 'Approved By',
      name: request.approved_by_name || '',
      date: request.approved_at ? request.approved_at.slice(0, 10) : '',
    },
  ];

  sigBlocks.forEach((blk, idx) => {
    const x = marginX + idx * (sigBoxWidth + sigGap);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.25);
    doc.rect(x, cursorY, sigBoxWidth, sigBoxHeight);

    doc.setFillColor(248, 250, 252);
    doc.rect(x, cursorY, sigBoxWidth, 6.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(blk.title, x + 3, cursorY + 4.4);

    // Name row
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text('Name:', x + 3, cursorY + 11.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(blk.name || '___________________________', x + 13, cursorY + 11.5, {
      maxWidth: sigBoxWidth - 15,
    });

    // Signature handwritten space
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.2);
    doc.line(x + 3, cursorY + 25.5, x + sigBoxWidth - 3, cursorY + 25.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text('Signature', x + 3, cursorY + 29);
    doc.text(`Date: ${blk.date || '___________'}`, x + sigBoxWidth - 3, cursorY + 29, { align: 'right' });
  });

  // Distribution footer strip
  const distY = cursorY + sigBoxHeight + 6;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.line(marginX, distY, pageWidth - marginX, distY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Distribution:', marginX, distY + 5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(51, 65, 85);
  doc.text(DISTRIBUTION_COPIES.join('    |    '), marginX + 21, distY + 5);

  // Page X of Y numbering on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${orgName}  ·  Stock Item Request ${request.request_number}`,
      marginX,
      pageHeight - 8,
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 8, { align: 'right' });
  }

  doc.save(`${request.request_number}.pdf`);
}

/**
 * Generates a styled A4-configured Excel (.xlsx) workbook with live row & grand total formulas,
 * repeating print header rows, page numbering footer, signature boxes, and distribution footer.
 */
export async function exportStockRequestExcel(
  request: StockItemRequestRecord,
  org?: OrganizationProfile | null,
) {
  const wb = new ExcelJS.Workbook();
  wb.creator = org?.name || 'OptiCare ERP';
  wb.created = new Date();

  const ws = wb.addWorksheet('Stock Item Request', {
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: {
        left: 0.45,
        right: 0.45,
        top: 0.55,
        bottom: 0.65,
        header: 0.25,
        footer: 0.3,
      },
      horizontalCentered: true,
    },
    headerFooter: {
      oddFooter: `&L${org?.name || 'OptiCare ERP'} — ${request.request_number}&RPage &P of &N`,
    },
  });

  ws.columns = [
    { key: 'no', width: 7 },
    { key: 'code', width: 15 },
    { key: 'desc', width: 38 },
    { key: 'uom', width: 11 },
    { key: 'qty', width: 11 },
    { key: 'unitPrice', width: 15 },
    { key: 'totalPrice', width: 16 },
  ];

  const currency = request.currency || org?.currency || 'USD';
  const moneyFmt = getCurrencyExcelFormat(currency);
  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  };
  const headerDarkBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF0F172A' } },
    bottom: { style: 'thin', color: { argb: 'FF0F172A' } },
    left: { style: 'thin', color: { argb: 'FF334155' } },
    right: { style: 'thin', color: { argb: 'FF334155' } },
  };

  // Row 1: Organization Name
  ws.mergeCells('A1:G1');
  const orgCell = ws.getCell('A1');
  orgCell.value = (org?.name || 'OptiCare Eye Hospital Group').toUpperCase();
  orgCell.font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FF0F172A' } };
  orgCell.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(1).height = 24;

  // Row 2: Organization Contact / Tax Line
  ws.mergeCells('A2:G2');
  const metaParts: string[] = [];
  if (org?.address) metaParts.push(org.address);
  if (org?.phone) metaParts.push(`Tel: ${org.phone}`);
  if (org?.email) metaParts.push(org.email);
  if (org?.tin || org?.tax_id) metaParts.push(`TIN: ${org.tin || org.tax_id}`);
  if (org?.vat_number) metaParts.push(`VAT: ${org.vat_number}`);
  const contactCell = ws.getCell('A2');
  contactCell.value = metaParts.join('  |  ') || request.branch_name || '';
  contactCell.font = { name: 'Calibri', size: 9, color: { argb: 'FF475569' } };
  contactCell.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(2).height = 16;

  // Row 3: Document Title
  ws.mergeCells('A3:G3');
  const titleCell = ws.getCell('A3');
  titleCell.value = 'STORE STOCK ITEM REQUEST FORM';
  titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FF0F172A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  titleCell.border = { bottom: { style: 'medium', color: { argb: 'FF0F172A' } } };
  ws.getRow(3).height = 24;

  ws.getRow(4).height = 8;

  // Rows 5-6: Request Information
  ws.mergeCells('A5:C5');
  ws.getCell('A5').value = `Requesting Department: ${request.department_name}`;
  ws.getCell('A5').font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
  ws.getCell('A5').alignment = { vertical: 'middle', horizontal: 'left' };

  ws.mergeCells('D5:E5');
  ws.getCell('D5').value = `Date: ${request.request_date}`;
  ws.getCell('D5').font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
  ws.getCell('D5').alignment = { vertical: 'middle', horizontal: 'left' };

  ws.mergeCells('F5:G5');
  ws.getCell('F5').value = `Request No.: ${request.request_number}`;
  ws.getCell('F5').font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
  ws.getCell('F5').alignment = { vertical: 'middle', horizontal: 'right' };

  for (let c = 1; c <= 7; c += 1) {
    const cell = ws.getRow(5).getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
    cell.border = thinBorder;
  }
  ws.getRow(5).height = 22;

  ws.mergeCells('A6:E6');
  ws.getCell('A6').value = request.warehouse_name
    ? `Issuing Store / Warehouse: ${request.warehouse_name}`
    : `Branch: ${request.branch_name || ''}`;
  ws.getCell('A6').font = { name: 'Calibri', size: 9, color: { argb: 'FF475569' } };
  ws.getCell('A6').alignment = { vertical: 'middle', horizontal: 'left' };

  ws.mergeCells('F6:G6');
  ws.getCell('F6').value = `Status: ${request.status}`;
  ws.getCell('F6').font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF334155' } };
  ws.getCell('F6').alignment = { vertical: 'middle', horizontal: 'right' };

  for (let c = 1; c <= 7; c += 1) {
    const cell = ws.getRow(6).getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
    cell.border = thinBorder;
  }
  ws.getRow(6).height = 18;

  ws.getRow(7).height = 8;

  // Row 8: Table Headers (repeated automatically on subsequent printed pages!)
  const headerRowIdx = 8;
  const headers = ['No.', 'Item Code', 'Item Description', 'UOM', 'Qty', 'Unit Price', 'Total Price'];
  const headerRow = ws.getRow(headerRowIdx);
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    cell.border = headerDarkBorder;
    cell.alignment = {
      vertical: 'middle',
      horizontal: idx === 0 || idx === 3 ? 'center' : idx >= 4 ? 'right' : 'left',
    };
  });
  headerRow.height = 24;

  ws.pageSetup.printTitlesRow = `${headerRowIdx}:${headerRowIdx}`;

  // Item Rows with Excel formulas for Total Price (=E*F)
  const items = request.items || [];
  const dataStartRow = headerRowIdx + 1;
  items.forEach((item, idx) => {
    const rIdx = dataStartRow + idx;
    const row = ws.getRow(rIdx);
    row.getCell(1).value = item.line_no || idx + 1;
    row.getCell(2).value = item.item_code;
    row.getCell(3).value = item.item_description;
    row.getCell(4).value = item.uom;
    row.getCell(5).value = Number(item.qty);
    row.getCell(6).value = Number(item.unit_price);
    row.getCell(7).value = {
      formula: `E${rIdx}*F${rIdx}`,
      result: Number(item.qty) * Number(item.unit_price),
    };

    for (let c = 1; c <= 7; c += 1) {
      const cell = row.getCell(c);
      cell.border = thinBorder;
      cell.font = {
        name: c === 2 ? 'Consolas' : 'Calibri',
        size: c === 2 ? 9.5 : 10,
        bold: c === 7,
        color: { argb: 'FF0F172A' },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: c === 1 || c === 4 ? 'center' : c >= 5 ? 'right' : 'left',
        wrapText: c === 3,
      };
    }
    row.getCell(5).numFmt = '#,##0.###';
    row.getCell(6).numFmt = moneyFmt;
    row.getCell(7).numFmt = moneyFmt;
    row.height = 21;
  });

  // Ensure at least one clean row if empty
  const lastDataRow = items.length > 0 ? dataStartRow + items.length - 1 : dataStartRow;
  if (items.length === 0) {
    const emptyRow = ws.getRow(dataStartRow);
    for (let c = 1; c <= 7; c += 1) {
      emptyRow.getCell(c).border = thinBorder;
    }
    emptyRow.height = 21;
  }

  // Grand Total Row with Excel =SUM formula
  const totalRowIdx = lastDataRow + 1;
  ws.mergeCells(`A${totalRowIdx}:F${totalRowIdx}`);
  const totalLabelCell = ws.getCell(`A${totalRowIdx}`);
  totalLabelCell.value = 'Grand Total';
  totalLabelCell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
  totalLabelCell.alignment = { vertical: 'middle', horizontal: 'right' };

  const totalValCell = ws.getCell(`G${totalRowIdx}`);
  const computedTotal = items.reduce((s, i) => s + Number(i.qty) * Number(i.unit_price), 0);
  totalValCell.value =
    items.length > 0
      ? { formula: `SUM(G${dataStartRow}:G${lastDataRow})`, result: computedTotal }
      : 0;
  totalValCell.numFmt = moneyFmt;
  totalValCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F172A' } };
  totalValCell.alignment = { vertical: 'middle', horizontal: 'right' };

  for (let c = 1; c <= 7; c += 1) {
    const cell = ws.getRow(totalRowIdx).getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF64748B' } },
      bottom: { style: 'double', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  }
  ws.getRow(totalRowIdx).height = 24;

  // Optional Notes
  let cursorRow = totalRowIdx + 2;
  if (request.notes) {
    ws.mergeCells(`A${cursorRow}:G${cursorRow}`);
    const noteCell = ws.getCell(`A${cursorRow}`);
    noteCell.value = `Remarks / Purpose: ${request.notes}`;
    noteCell.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF334155' } };
    noteCell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    ws.getRow(cursorRow).height = 22;
    cursorRow += 2;
  }

  // Authorization & Signatures block (3 columns: A:B, C:D, E:G)
  const sigHeaderRow = cursorRow;
  const sigNameRow = cursorRow + 1;
  const sigSpaceRow = cursorRow + 2;
  const sigFooterRow = cursorRow + 3;

  const sigSections = [
    { range: 'A:B', start: 1, end: 2, title: 'Requested By', name: request.requested_by_name || '', date: request.requested_at?.slice(0, 10) || request.request_date },
    { range: 'C:D', start: 3, end: 4, title: 'Issued By', name: request.issued_by_name || '', date: request.issued_at?.slice(0, 10) || '' },
    { range: 'E:G', start: 5, end: 7, title: 'Approved By', name: request.approved_by_name || '', date: request.approved_at?.slice(0, 10) || '' },
  ];

  sigSections.forEach((sec) => {
    const [sc, ec] = sec.range.split(':');
    ws.mergeCells(`${sc}${sigHeaderRow}:${ec}${sigHeaderRow}`);
    ws.mergeCells(`${sc}${sigNameRow}:${ec}${sigNameRow}`);
    ws.mergeCells(`${sc}${sigSpaceRow}:${ec}${sigSpaceRow}`);
    ws.mergeCells(`${sc}${sigFooterRow}:${ec}${sigFooterRow}`);

    const hdr = ws.getCell(`${sc}${sigHeaderRow}`);
    hdr.value = sec.title;
    hdr.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
    hdr.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    const nameCell = ws.getCell(`${sc}${sigNameRow}`);
    nameCell.value = `Name: ${sec.name}`;
    nameCell.font = { name: 'Calibri', size: 9.5, color: { argb: 'FF0F172A' } };
    nameCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    const signCell = ws.getCell(`${sc}${sigSpaceRow}`);
    signCell.value = ''; // Generous blank space for handwritten signature

    const footCell = ws.getCell(`${sc}${sigFooterRow}`);
    footCell.value = `Signature: _________________   Date: ${sec.date || '___________'}`;
    footCell.font = { name: 'Calibri', size: 8.5, color: { argb: 'FF64748B' } };
    footCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    for (let c = sec.start; c <= sec.end; c += 1) {
      ws.getRow(sigHeaderRow).getCell(c).border = {
        top: { style: 'thin', color: { argb: 'FF94A3B8' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: c === sec.start ? { style: 'thin', color: { argb: 'FF94A3B8' } } : undefined,
        right: c === sec.end ? { style: 'thin', color: { argb: 'FF94A3B8' } } : undefined,
      };
      ws.getRow(sigNameRow).getCell(c).border = {
        left: c === sec.start ? { style: 'thin', color: { argb: 'FF94A3B8' } } : undefined,
        right: c === sec.end ? { style: 'thin', color: { argb: 'FF94A3B8' } } : undefined,
      };
      ws.getRow(sigSpaceRow).getCell(c).border = {
        left: c === sec.start ? { style: 'thin', color: { argb: 'FF94A3B8' } } : undefined,
        right: c === sec.end ? { style: 'thin', color: { argb: 'FF94A3B8' } } : undefined,
      };
      ws.getRow(sigFooterRow).getCell(c).border = {
        bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
        left: c === sec.start ? { style: 'thin', color: { argb: 'FF94A3B8' } } : undefined,
        right: c === sec.end ? { style: 'thin', color: { argb: 'FF94A3B8' } } : undefined,
      };
    }
  });

  ws.getRow(sigHeaderRow).height = 20;
  ws.getRow(sigNameRow).height = 20;
  ws.getRow(sigSpaceRow).height = 44; // handwritten signature space
  ws.getRow(sigFooterRow).height = 20;

  // Distribution Footer
  const distRowIdx = sigFooterRow + 2;
  ws.mergeCells(`A${distRowIdx}:G${distRowIdx}`);
  const distCell = ws.getCell(`A${distRowIdx}`);
  distCell.value = `Distribution:   ${DISTRIBUTION_COPIES.join('    |    ')}`;
  distCell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF334155' } };
  distCell.alignment = { vertical: 'middle', horizontal: 'left' };
  distCell.border = { top: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
  ws.getRow(distRowIdx).height = 20;

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  downloadBlob(blob, `${request.request_number}.xlsx`);
}
