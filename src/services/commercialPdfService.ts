import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  AppSettings,
  CommercialProject,
  OtherProjectCost,
  PaymentRecord,
  PaymentRequestRecord,
  PurchaseOrder,
} from '../types';
import {
  getPaymentAllocationSum,
  isOtherCostIncludedInMargin,
  type ProjectCommercialSummary,
} from '../utils/commercialCalculations';
import { formatDateShort, formatNumber, todayIsoDate } from '../utils/formatters';

function fmtPdfInr(val: number): string {
  // jsPDF standard Helvetica lacks the ₹ glyph; use clean INR prefix
  return `INR ${formatNumber(Number.isFinite(val) ? val : 0, 2)}`;
}

function drawHeader(
  doc: jsPDF,
  settings: AppSettings,
  docTitle: string,
  rightTop: string,
  rightBottom: string
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 24, 'F');

  let textX = margin;
  if (settings.companyLogoDataUrl) {
    try {
      doc.addImage(settings.companyLogoDataUrl, 'PNG', margin, 4, 16, 16);
      textX = margin + 20;
    } catch {
      textX = margin;
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(settings.companyName || 'FitOutRate', textX, 10.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(docTitle, textX, 16);
  doc.text((settings.companyAddress || 'Project Commercial Tracker').slice(0, 74), textX, 20.2);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(rightTop, pageWidth - margin, 10.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(rightBottom, pageWidth - margin, 16, { align: 'right' });

  return 30;
}

function addFooters(doc: jsPDF, settings: AppSettings, label: string): void {
  const count = doc.getNumberOfPages();
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  for (let p = 1; p <= count; p++) {
    doc.setPage(p);
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(`${settings.companyName || 'FitOutRate'} · ${label}`, 14, h - 6.5);
    doc.text(`Page ${p} of ${count}`, w - 14, h - 6.5, { align: 'right' });
  }
}

export function exportPaymentRequestPdf(
  pr: PaymentRequestRecord,
  project: CommercialProject | undefined,
  settings: AppSettings
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const w = doc.internal.pageSize.getWidth();
  const margin = 14;
  const basisLabel =
    pr.gstBasis === 'incl_gst' ? 'Including GST (Vendor Payable)' : 'Before GST (Excl. GST)';

  let y = drawHeader(
    doc,
    settings,
    'PAYMENT REQUEST SHEET',
    pr.requestNumber,
    `${pr.status} · ${pr.priority}`
  );

  // Document-only notice banner
  doc.setFillColor(254, 243, 199);
  doc.setDrawColor(245, 158, 11);
  doc.roundedRect(margin, y, w - margin * 2, 10, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(146, 64, 14);
  doc.text(
    'DOCUMENT NOTICE: This Payment Request is for approval only. It does NOT record an actual payment or reduce PO outstanding.',
    margin + 3,
    y + 4.3
  );
  doc.setFont('helvetica', 'normal');
  doc.text(
    `GST Calculation Basis: ${basisLabel} · Request Type: ${pr.isAdvance ? 'Advance Payment Request' : 'Against Purchase Order(s)'}`,
    margin + 3,
    y + 8
  );
  y += 14;

  // Request metadata grid
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2.2, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 34 },
      1: { cellWidth: 57 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 34 },
      3: { cellWidth: 57 },
    },
    body: [
      ['Request Number', pr.requestNumber, 'Request Date', formatDateShort(pr.requestDate) || todayIsoDate()],
      ['Project', `${project?.projectCode || ''} ${project?.projectName || ''}`.trim() || '-', 'Required By', formatDateShort(pr.requiredPaymentDate) || '-'],
      ['Client Name', pr.clientName || project?.clientName || '-', 'Priority / Method', `${pr.priority} · ${pr.paymentMethod}`],
      ['Vendor / Payee', pr.vendorName, 'Vendor Contact', pr.vendorContact || '-'],
      ['Requested By', pr.requestedBy || '-', 'Bank Details', pr.bankDetails || '-'],
      ['Purpose', { content: pr.purpose || '-', colSpan: 3 }],
    ],
  });

  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 40;
  y += 6;

  // PO-wise breakdown table
  if (pr.isAdvance) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: 'grid',
      headStyles: { fillColor: [15, 118, 110], fontSize: 8 },
      styles: { fontSize: 8, cellPadding: 3 },
      head: [['Advance Payment Description', 'Requested Advance (INR)', 'Remarks']],
      body: [[
        pr.purpose || 'Advance Payment Request (kept separate from PO outstanding)',
        fmtPdfInr(pr.advanceAmount || pr.totalRequestedAmount),
        pr.remarks || '-',
      ]],
    });
  } else {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: 'striped',
      headStyles: { fillColor: [15, 118, 110], fontSize: 7.2, cellPadding: 2.2 },
      styles: { fontSize: 7, cellPadding: 2, textColor: [30, 41, 59] },
      showHead: 'everyPage',
      columnStyles: {
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right', fontStyle: 'bold' },
        8: { halign: 'right' },
      },
      head: [[
        'PO Number',
        'PO Date',
        'Before GST',
        'Incl. GST',
        'Paid (Posted)',
        'Actual Outstd.',
        'Prior Pending*',
        'Requested Now',
        'Projected After',
      ]],
      body: (pr.lines || []).map((l) => [
        l.poNumber,
        formatDateShort(l.poDate) || '-',
        fmtPdfInr(l.valueBeforeGst),
        fmtPdfInr(l.totalValueInclGst + l.adjustmentAmount),
        fmtPdfInr(l.previousPayments),
        fmtPdfInr(l.currentOutstanding),
        fmtPdfInr(l.priorPendingApprovedRequests),
        fmtPdfInr(l.requestedAmount),
        fmtPdfInr(l.projectedOutstandingAfter),
      ]),
    });
  }

  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30;
  y += 4;

  // Summary box
  autoTable(doc, {
    startY: y,
    margin: { left: w - margin - 96, right: margin },
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2.3 },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 58 },
      1: { halign: 'right', cellWidth: 38 },
    },
    body: [
      ['Total PO Value (Snapshot)', fmtPdfInr(pr.totalPoValueSnapshot)],
      ['Actual Posted Payments Made', fmtPdfInr(pr.totalPreviousPaymentsSnapshot)],
      ['Actual Outstanding (Before Req.)', fmtPdfInr(pr.totalOutstandingBeforeSnapshot)],
      ['Prior Pending/Approved* (Info)', fmtPdfInr(pr.totalPriorPendingSnapshot)],
      [{ content: 'TOTAL REQUESTED NOW', styles: { fillColor: [204, 251, 241], textColor: [17, 94, 89], fontStyle: 'bold' } },
       { content: fmtPdfInr(pr.totalRequestedAmount), styles: { fillColor: [204, 251, 241], textColor: [17, 94, 89], fontStyle: 'bold', halign: 'right' } }],
      ['Projected Outstanding After Req.', fmtPdfInr(pr.totalProjectedAfterSnapshot)],
    ],
  });

  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 35;
  y += 4;

  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text(
    '* Prior Submitted / Approved requests are shown for reference only and are NOT deducted from actual PO outstanding.',
    margin,
    y
  );
  y += 5;

  if (pr.remarks) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text('Remarks:', margin, y);
    doc.setFont('helvetica', 'normal');
    const wrapped = doc.splitTextToSize(pr.remarks, w - margin * 2);
    doc.text(wrapped, margin, y + 4);
    y += 4 + wrapped.length * 4;
  }

  // Signature block (ensure room on page)
  if (y > 245) {
    doc.addPage();
    y = 24;
  } else {
    y = Math.max(y + 14, 232);
  }

  const colW = (w - margin * 2 - 12) / 3;
  const sigs = [
    { label: 'Prepared By', name: pr.preparedBy || settings.defaultPreparedBy || '' },
    { label: 'Checked By', name: pr.checkedBy || '' },
    { label: 'Approved By', name: pr.approvedBy || '' },
  ];
  sigs.forEach((s, idx) => {
    const x = margin + idx * (colW + 6);
    doc.setDrawColor(148, 163, 184);
    doc.line(x, y + 14, x + colW, y + 14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    doc.text(s.label, x, y + 19);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(s.name || '______________________', x, y + 23.5);
  });

  addFooters(doc, settings, `Payment Request ${pr.requestNumber} · Generated ${todayIsoDate()}`);
  doc.save(`${pr.requestNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
}

export function exportProjectCommercialSummaryPdf(
  summary: ProjectCommercialSummary,
  pos: PurchaseOrder[],
  payments: PaymentRecord[],
  otherCosts: OtherProjectCost[],
  paymentRequests: PaymentRequestRecord[],
  settings: AppSettings
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const margin = 14;
  const proj = summary.project;
  let y = drawHeader(
    doc,
    settings,
    'Project Commercial Summary Report',
    proj.projectCode,
    `${proj.status} · Margin Mode: ${summary.marginMode}`
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(proj.projectName, margin, y + 2);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Client: ${proj.clientName || '-'} · Location: ${proj.location || '-'} · Cost GST Basis: ${summary.effectiveCostBasis === 'excl_gst' ? 'Before GST (Recoverable)' : 'Including GST'}`,
    margin,
    y + 7
  );
  y += 12;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
    styles: { fontSize: 8, cellPadding: 2.3 },
    columnStyles: { 1: { halign: 'right' }, 3: { halign: 'right' } },
    head: [['Metric', 'Amount / Value', 'Metric', 'Amount / Value']],
    body: [
      ['Awarded Value', fmtPdfInr(summary.awardedValue), 'PO Value (Before GST)', fmtPdfInr(summary.totalPoValueBeforeGst)],
      ['Approved Variations', fmtPdfInr(summary.approvedVariationValue), 'PO Value (Incl. GST)', fmtPdfInr(summary.totalPoValueInclGst)],
      ['Revised Awarded Value', fmtPdfInr(summary.revisedAwardedValue), 'Actual Payments (Posted)', fmtPdfInr(summary.totalProjectPaymentsMade)],
      ['Target Budget', fmtPdfInr(summary.targetBudget), 'Outstanding PO Amount', fmtPdfInr(summary.totalOutstandingPoAmount)],
      ['Other Costs (Included)', fmtPdfInr(summary.additionalCostsIncluded), 'Estimated Project Cost', fmtPdfInr(summary.estimatedProjectCost)],
      ['Estimated Profit', fmtPdfInr(summary.estimatedProjectProfit), 'Estimated Margin %', summary.estimatedMarginPercent !== null ? `${summary.estimatedMarginPercent.toFixed(2)}%` : 'N/A'],
    ],
  });

  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 40;
  y += 6;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(`Purchase Orders (${pos.length})`, margin, y);
  y += 2;
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'striped',
    showHead: 'everyPage',
    headStyles: { fillColor: [15, 118, 110], fontSize: 7.5 },
    styles: { fontSize: 7.3, cellPadding: 2 },
    columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } },
    head: [['PO No', 'Vendor', 'Status', 'Before GST', 'Incl. GST', 'Outstanding']],
    body: summary.poSnapshots.map((s) => [
      s.po.poNumber,
      s.po.vendorName,
      s.effectiveStatus,
      fmtPdfInr(s.valueBeforeGst),
      fmtPdfInr(s.totalValueInclGst),
      fmtPdfInr(s.outstandingAmount),
    ]),
  });

  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 25;
  y += 6;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(`Payments (${payments.length}) & Other Costs (${otherCosts.length})`, margin, y);
  y += 2;
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'striped',
    showHead: 'everyPage',
    headStyles: { fillColor: [51, 65, 85], fontSize: 7.5 },
    styles: { fontSize: 7.3, cellPadding: 2 },
    columnStyles: { 4: { halign: 'right' }, 5: { halign: 'right' } },
    head: [['Ref', 'Date', 'Type', 'Party / Desc', 'Amount', 'Status / Margin']],
    body: [
      ...payments.map((p) => [
        p.paymentRef,
        formatDateShort(p.paymentDate),
        'Payment',
        `${p.vendorName} (${p.method})`,
        fmtPdfInr(p.amount),
        `${p.status} · Alloc: ${fmtPdfInr(getPaymentAllocationSum(p))}`,
      ]),
      ...otherCosts.map((c) => [
        c.costRef,
        formatDateShort(c.costDate),
        'Other Cost',
        `${c.category}: ${c.description}`,
        fmtPdfInr(c.amountBeforeGst),
        isOtherCostIncludedInMargin(c) ? 'In Margin' : 'Excluded',
      ]),
    ],
  });

  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 20;
  y += 6;

  if (paymentRequests.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(`Payment Requests (${paymentRequests.length} — Document Only)`, margin, y);
    y += 2;
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: 'striped',
      showHead: 'everyPage',
      headStyles: { fillColor: [180, 83, 9], fontSize: 7.5 },
      styles: { fontSize: 7.3, cellPadding: 2 },
      columnStyles: { 4: { halign: 'right' } },
      head: [['Request No', 'Date', 'Vendor', 'Type', 'Requested', 'Status']],
      body: paymentRequests.map((r) => [
        r.requestNumber,
        formatDateShort(r.requestDate),
        r.vendorName,
        r.isAdvance ? 'Advance' : 'PO-Based',
        fmtPdfInr(r.totalRequestedAmount),
        r.status,
      ]),
    });
  }

  addFooters(doc, settings, `Project Commercial Summary · ${proj.projectCode} · Estimated figures based on manual records`);
  doc.save(`Commercial_Summary_${proj.projectCode}.pdf`);
}
