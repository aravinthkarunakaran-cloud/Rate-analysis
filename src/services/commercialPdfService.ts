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
  computePaymentRequestTotals,
  getPaymentAllocationSum,
  getPaymentRequestDisplayMeta,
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

function renderPaymentRequestPage(
  doc: jsPDF,
  pr: PaymentRequestRecord,
  projects: CommercialProject[],
  settings: AppSettings,
  startOnNewPage: boolean
): void {
  if (startOnNewPage) {
    doc.addPage();
  }
  const w = doc.internal.pageSize.getWidth();
  const margin = 14;
  const projMap = new Map(projects.map((p) => [p.id, p]));
  const meta = getPaymentRequestDisplayMeta(pr, projects);
  const lines = pr.isAdvance ? [] : pr.lines || [];
  const totals = computePaymentRequestTotals(lines, pr.isAdvance, pr.advanceAmount, pr.gstBasis);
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
    `GST Basis: ${basisLabel} · Breakdown: ${meta.typeSummary}`,
    margin + 3,
    y + 8
  );
  y += 14;

  // Request metadata grid
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.8, cellPadding: 2.1, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 32 },
      1: { cellWidth: 59 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 32 },
      3: { cellWidth: 59 },
    },
    body: [
      ['Request Number', pr.requestNumber, 'Request Date', formatDateShort(pr.requestDate) || todayIsoDate()],
      ['Project(s)', meta.projectLabel, 'Required By', formatDateShort(pr.requiredPaymentDate) || '-'],
      ['Client Name', meta.uniqueProjectIds.length === 1 ? (pr.clientName || projMap.get(meta.uniqueProjectIds[0])?.clientName || '-') : 'Multiple / Direct', 'Priority / Method', `${pr.priority} · ${pr.paymentMethod}`],
      ['Vendor / Payee(s)', meta.vendorLabel, 'Vendor Contact', pr.vendorContact || '-'],
      ['Requested By', pr.requestedBy || '-', 'Bank Details', pr.bankDetails || '-'],
      ['Purpose', { content: pr.purpose || '-', colSpan: 3 }],
    ],
  });

  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 40;
  y += 6;

  // Line-wise breakdown table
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
      headStyles: { fillColor: [15, 118, 110], fontSize: 6.4, cellPadding: 1.9 },
      styles: { fontSize: 6.2, cellPadding: 1.8, textColor: [30, 41, 59], overflow: 'linebreak' },
      showHead: 'everyPage',
      columnStyles: {
        0: { cellWidth: 23 },
        1: { cellWidth: 24 },
        2: { cellWidth: 23 },
        3: { halign: 'right', cellWidth: 18 },
        4: { halign: 'right', cellWidth: 19 },
        5: { halign: 'right', cellWidth: 18 },
        6: { halign: 'right', cellWidth: 18 },
        7: { halign: 'right', fontStyle: 'bold', cellWidth: 20 },
        8: { halign: 'right', cellWidth: 19 },
      },
      head: [[
        'Type / Ref',
        'Project',
        'Vendor / Payee',
        'Before GST',
        'Incl. GST',
        'Paid',
        'Outstd.',
        'Requested',
        'Proj. After',
      ]],
      body: lines.map((l) => {
        const isNonPo = l.lineType === 'non_po';
        const lineProjId = l.projectId || (isNonPo ? '' : pr.projectId);
        const lineProjName =
          l.projectName || (lineProjId ? projMap.get(lineProjId)?.projectName || '' : '') || (isNonPo ? 'General' : meta.projectLabel);
        const refLabel = isNonPo
          ? `[No PO] ${l.poNumber && l.poNumber !== 'Without PO' ? l.poNumber : (l.description || 'Direct').slice(0, 18)}`
          : `[PO] ${l.poNumber}`;
        return [
          refLabel,
          lineProjName,
          l.vendorName || pr.vendorName || '-',
          isNonPo ? '-' : fmtPdfInr(l.valueBeforeGst),
          isNonPo ? '-' : fmtPdfInr(l.totalValueInclGst + l.adjustmentAmount),
          isNonPo ? '-' : fmtPdfInr(l.previousPayments),
          isNonPo ? '-' : fmtPdfInr(l.currentOutstanding),
          fmtPdfInr(l.requestedAmount),
          isNonPo ? '-' : fmtPdfInr(l.projectedOutstandingAfter),
        ];
      }),
    });
  }

  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30;
  y += 4;

  // Summary box
  const summaryBody: Array<Array<string | { content: string; styles: Record<string, unknown> }>> = [
    ['Total PO Value (Snapshot)', fmtPdfInr(totals.totalPoValue)],
    ['Actual Posted Payments Made', fmtPdfInr(totals.totalPreviousPayments)],
    ['Actual Outstanding (Before Req.)', fmtPdfInr(totals.totalOutstandingBefore)],
    ['Prior Pending/Approved* (Info)', fmtPdfInr(totals.totalPriorPending)],
  ];
  if (!pr.isAdvance && totals.totalNonPoAmount > 0) {
    summaryBody.push(['Requested Against PO(s)', fmtPdfInr(totals.totalPoRequestedAmount)]);
    summaryBody.push(['Without-PO / Direct Items', fmtPdfInr(totals.totalNonPoAmount)]);
  }
  summaryBody.push([
    { content: 'TOTAL REQUESTED NOW', styles: { fillColor: [204, 251, 241], textColor: [17, 94, 89], fontStyle: 'bold' } },
    { content: fmtPdfInr(totals.totalRequestedAmount), styles: { fillColor: [204, 251, 241], textColor: [17, 94, 89], fontStyle: 'bold', halign: 'right' } },
  ]);
  summaryBody.push(['Projected PO Outstd. After Req.', fmtPdfInr(totals.totalProjectedAfter)]);

  autoTable(doc, {
    startY: y,
    margin: { left: w - margin - 98, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.8, cellPadding: 2.2 },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 60 },
      1: { halign: 'right', cellWidth: 38 },
    },
    body: summaryBody,
  });

  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 35;
  y += 4;

  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text(
    '* Prior Submitted / Approved requests are shown for reference only and are NOT deducted from actual PO outstanding. Without-PO items do not affect PO balances.',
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
}

export function exportPaymentRequestPdf(
  pr: PaymentRequestRecord,
  projectOrProjects: CommercialProject | CommercialProject[] | undefined,
  settings: AppSettings
): void {
  const projects = Array.isArray(projectOrProjects)
    ? projectOrProjects
    : projectOrProjects
      ? [projectOrProjects]
      : [];
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  renderPaymentRequestPage(doc, pr, projects, settings, false);
  addFooters(doc, settings, `Payment Request ${pr.requestNumber} · Generated ${todayIsoDate()}`);
  doc.save(`${pr.requestNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
}

/**
 * Exports multiple selected Payment Requests as one combined A4 PDF:
 * - Page 1: Batch Summary cover page listing all selected requests + grand total
 * - Following pages: Individual formatted Payment Request Sheet for each request
 */
export function exportPaymentRequestsBatchPdf(
  prs: PaymentRequestRecord[],
  projects: CommercialProject[],
  settings: AppSettings
): void {
  if (prs.length === 0) return;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const w = doc.internal.pageSize.getWidth();
  const margin = 14;

  const grandTotal = prs.reduce((acc, pr) => {
    const t = computePaymentRequestTotals(pr.isAdvance ? [] : pr.lines || [], pr.isAdvance, pr.advanceAmount, pr.gstBasis);
    return acc + t.totalRequestedAmount;
  }, 0);

  let y = drawHeader(
    doc,
    settings,
    'BATCH PAYMENT REQUEST SUMMARY',
    `${prs.length} REQUEST${prs.length === 1 ? '' : 'S'}`,
    `Total: ${fmtPdfInr(grandTotal)}`
  );

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, w - margin * 2, 12, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(`Generated: ${todayIsoDate()}  ·  Requests Included: ${prs.length}  ·  Grand Total Requested: ${fmtPdfInr(grandTotal)}`, margin + 3, y + 5.2);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text('NOTE: Approval documents only. Actual payments must be posted in the Payment Register to reduce PO outstanding.', margin + 3, y + 9.4);
  y += 16;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], fontSize: 7.2, cellPadding: 2.2 },
    styles: { fontSize: 7, cellPadding: 2, textColor: [30, 41, 59] },
    columnStyles: {
      6: { halign: 'right', fontStyle: 'bold' },
    },
    head: [['Req No.', 'Date', 'Project(s)', 'Vendor / Payee(s)', 'Type', 'Status', 'Requested (INR)']],
    body: [
      ...prs.map((pr) => {
        const meta = getPaymentRequestDisplayMeta(pr, projects);
        const t = computePaymentRequestTotals(pr.isAdvance ? [] : pr.lines || [], pr.isAdvance, pr.advanceAmount, pr.gstBasis);
        return [
          pr.requestNumber,
          formatDateShort(pr.requestDate) || '-',
          meta.projectLabel,
          meta.vendorLabel,
          meta.typeSummary,
          pr.status,
          fmtPdfInr(t.totalRequestedAmount),
        ];
      }),
      [
        { content: 'GRAND TOTAL', colSpan: 6, styles: { fontStyle: 'bold', fillColor: [204, 251, 241], textColor: [17, 94, 89], halign: 'right' } },
        { content: fmtPdfInr(grandTotal), styles: { fontStyle: 'bold', fillColor: [204, 251, 241], textColor: [17, 94, 89], halign: 'right' } },
      ],
    ],
  });

  prs.forEach((pr) => {
    renderPaymentRequestPage(doc, pr, projects, settings, true);
  });

  addFooters(doc, settings, `Batch Payment Requests (${prs.length}) · Generated ${todayIsoDate()}`);
  doc.save(`Payment_Requests_Batch_${prs.length}_${todayIsoDate()}.pdf`);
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
