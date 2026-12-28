import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  AppSettings,
  CustomColumnDefinition,
  QuoteRecord,
  RateAnalysisRecord,
} from '../types';
import {
  calculateQuoteTotals,
  type QuoteDashboardMetrics,
} from '../utils/quoteCalculations';
import { formatDateShort, formatNumber, todayIsoDate } from '../utils/formatters';
import { calculateAnalysis } from '../utils/calculations';

function fmtPdfInr(val: number): string {
  // jsPDF standard Helvetica cannot reliably render the ₹ glyph; use INR prefix
  return `INR ${formatNumber(Number.isFinite(val) ? val : 0, 2)}`;
}

function drawBrandingHeader(
  doc: jsPDF,
  settings: AppSettings,
  title: string,
  subtitle: string,
  rightTop: string,
  rightBottom: string
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 24, 'F');

  let textStartX = margin;
  if (settings.companyLogoDataUrl) {
    try {
      doc.addImage(settings.companyLogoDataUrl, 'PNG', margin, 4, 16, 16);
      textStartX = margin + 20;
    } catch {
      textStartX = margin;
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(settings.companyName || 'FitOutRate', textStartX, 10.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(title, textStartX, 16);
  doc.text(
    (settings.companyAddress || subtitle).slice(0, 72),
    textStartX,
    20.2
  );

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(rightTop, pageWidth - margin, 10.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(rightBottom, pageWidth - margin, 16, { align: 'right' });

  return 31;
}

function addPageFooters(doc: jsPDF, settings: AppSettings, leftLabel: string): void {
  const pageCount = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `${settings.companyName || 'FitOutRate'} · ${leftLabel}`,
      margin,
      pageHeight - 6.5
    );
    doc.text(
      `Page ${p} of ${pageCount}`,
      pageWidth - margin,
      pageHeight - 6.5,
      { align: 'right' }
    );
  }
}

export function buildQuotePdfDoc(
  quote: QuoteRecord,
  linkedAnalyses: RateAnalysisRecord[],
  customColumns: CustomColumnDefinition[],
  settings: AppSettings,
  mode: 'summary' | 'detail'
): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  const totals = calculateQuoteTotals({
    boqValue: quote.boqValue,
    designFee: quote.designFee,
    pmcFee: quote.pmcFee,
    gstRate: quote.gstRate,
  });

  let y = drawBrandingHeader(
    doc,
    settings,
    mode === 'detail' ? 'Quote & Tender Detail Report' : 'Quote Summary Sheet',
    `Generated ${todayIsoDate()}`,
    quote.quoteId,
    `${quote.boqVersion} · ${quote.status}`
  );

  // Project title
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(quote.projectName || 'Untitled Project', margin, y);
  y += 5.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Client / Firm: ${quote.firmName || '—'}`, margin, y);
  y += 6;

  // Metadata grid
  autoTable(doc, {
    startY: y,
    theme: 'grid',
    styles: {
      fontSize: 8.5,
      cellPadding: 2.6,
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
      textColor: [30, 41, 59],
    },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 36 },
      1: { cellWidth: 55 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 36 },
      3: { cellWidth: 55 },
    },
    body: [
      ['Quote ID', quote.quoteId, 'BOQ Version', quote.boqVersion],
      ['Current Status', quote.status, 'BOQ Type', quote.boqType],
      ['Date Submitted', formatDateShort(quote.dateSubmitted), 'Drawing Received', formatDateShort(quote.dateDrawingReceived)],
      ['Created Date', formatDateShort(quote.createdAt), 'Last Updated', formatDateShort(quote.updatedAt)],
    ],
    margin: { left: margin, right: margin },
  });

  // @ts-expect-error jspdf-autotable attaches lastAutoTable
  y = (doc.lastAutoTable?.finalY ?? y + 30) + 7;

  // Financial Summary (GST-Exclusive model)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Quote Financial Summary (GST-Exclusive Base Model)', margin, y);
  y += 3;

  const summaryRows = [
    ['BOQ Value', 'GST-exclusive base works value', fmtPdfInr(totals.boqValue)],
    ['Design Fee', 'Architectural / interior design fee', fmtPdfInr(totals.designFee)],
    ['PMC Fee', 'Project management consultancy fee', fmtPdfInr(totals.pmcFee)],
    ['Base Quote Value', 'BOQ Value + Design Fee + PMC Fee', fmtPdfInr(totals.baseQuoteValue)],
    [`GST @ ${formatNumber(totals.gstRate, 2)}%`, 'Calculated on Base Quote Value', fmtPdfInr(totals.gstAmount)],
    ['Total Quote Value (INR)', 'Base Quote Value + GST Amount', fmtPdfInr(totals.totalValue)],
  ];

  autoTable(doc, {
    startY: y,
    head: [['Component', 'Basis', 'Amount (INR)']],
    body: summaryRows,
    theme: 'grid',
    headStyles: { fillColor: [15, 118, 110], textColor: 255, fontSize: 8.5 },
    styles: { fontSize: 8.5, cellPadding: 2.8, lineColor: [226, 232, 240], lineWidth: 0.2 },
    columnStyles: {
      0: { cellWidth: 58, fontStyle: 'bold' },
      1: { textColor: [100, 116, 139] },
      2: { halign: 'right', cellWidth: 44, fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (data.section === 'body') {
        if (data.row.index === 3) {
          data.cell.styles.fillColor = [248, 250, 252];
        } else if (data.row.index === 5) {
          data.cell.styles.fillColor = [240, 253, 250];
          data.cell.styles.textColor = [15, 118, 110];
          data.cell.styles.fontSize = 9.5;
        }
      }
    },
    margin: { left: margin, right: margin },
  });

  // @ts-expect-error jspdf-autotable attaches lastAutoTable
  y = (doc.lastAutoTable?.finalY ?? y + 40) + 7;

  // Custom Fields (if any)
  const quoteCols = customColumns.filter((c) => c.scope === 'quote');
  const populatedCustom = quoteCols.filter((c) => {
    const val = quote.customFields?.[c.id];
    return val !== undefined && val !== '' && val !== null;
  });
  if (populatedCustom.length > 0 && (mode === 'detail' || populatedCustom.length <= 6)) {
    autoTable(doc, {
      startY: y,
      head: [['Custom Field', 'Value']],
      body: populatedCustom.map((c) => {
        const val = quote.customFields?.[c.id];
        let text = String(val ?? '');
        if (c.dataType === 'checkbox') text = val ? 'Yes' : 'No';
        else if (c.dataType === 'currency') text = fmtPdfInr(Number(val) || 0);
        else if (c.dataType === 'percentage') text = `${formatNumber(Number(val) || 0, 2)}%`;
        else if (c.dataType === 'date') text = formatDateShort(String(val));
        return [c.name, text];
      }),
      theme: 'striped',
      headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 8.2 },
      styles: { fontSize: 8.2, cellPadding: 2.3 },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 62 } },
      margin: { left: margin, right: margin },
    });
    // @ts-expect-error jspdf-autotable attaches lastAutoTable
    y = (doc.lastAutoTable?.finalY ?? y + 25) + 7;
  }

  // Linked Rate Analyses (detail report)
  if (mode === 'detail' && linkedAnalyses.length > 0) {
    if (y > doc.internal.pageSize.getHeight() - 60) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`Linked Rate Analyses (${linkedAnalyses.length})`, margin, y);
    y += 3;

    autoTable(doc, {
      startY: y,
      head: [['Code', 'Item Description', 'Unit', 'Qty', 'Final Rate', 'Total']],
      body: linkedAnalyses.map((ra) => {
        const calc = calculateAnalysis(ra, customColumns);
        return [
          ra.analysisCode,
          ra.itemDescription || 'Untitled Analysis',
          ra.unit,
          formatNumber(calc.analysisQuantity, 2),
          fmtPdfInr(calc.finalUnitRate),
          fmtPdfInr(calc.grandTotal),
        ];
      }),
      theme: 'striped',
      headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 8 },
      styles: { fontSize: 8, cellPadding: 2.2 },
      columnStyles: {
        0: { cellWidth: 22, fontStyle: 'bold' },
        2: { halign: 'center', cellWidth: 14 },
        3: { halign: 'right', cellWidth: 16 },
        4: { halign: 'right', cellWidth: 30 },
        5: { halign: 'right', cellWidth: 32, fontStyle: 'bold' },
      },
      margin: { left: margin, right: margin },
    });
    // @ts-expect-error jspdf-autotable attaches lastAutoTable
    y = (doc.lastAutoTable?.finalY ?? y + 25) + 7;
  }

  // Remarks
  if (quote.remarks) {
    if (y > doc.internal.pageSize.getHeight() - 35) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text('Remarks / Notes:', margin, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(71, 85, 105);
    const lines = doc.splitTextToSize(quote.remarks, pageWidth - margin * 2);
    doc.text(lines, margin, y + 4.5);
  }

  // Signature Block
  if (settings.includeSignatureBlock) {
    const sy = Math.max(y + 24, doc.internal.pageSize.getHeight() - 34);
    const colW = (pageWidth - margin * 2 - 12) / 3;
    settings.signatureLabels.forEach((label, idx) => {
      const sx = margin + idx * (colW + 6);
      doc.setDrawColor(148, 163, 184);
      doc.line(sx, sy + 10, sx + colW, sy + 10);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      doc.text(label, sx, sy + 14.5);
    });
  }

  addPageFooters(doc, settings, `${quote.quoteId} (${quote.boqVersion})`);
  return doc;
}

export function exportQuotePdf(
  quote: QuoteRecord,
  linkedAnalyses: RateAnalysisRecord[],
  customColumns: CustomColumnDefinition[],
  settings: AppSettings,
  mode: 'summary' | 'detail'
): void {
  const doc = buildQuotePdfDoc(quote, linkedAnalyses, customColumns, settings, mode);
  const safe = `${quote.quoteId}_${quote.boqVersion}_${quote.projectName}`
    .replace(/[^a-z0-9-_]+/gi, '_')
    .slice(0, 60);
  doc.save(`${safe}_${mode}.pdf`);
}

export function exportQuoteRegisterPdf(
  quotes: QuoteRecord[],
  settings: AppSettings,
  title = 'Master Quote Register'
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const margin = 12;

  const y = drawBrandingHeader(
    doc,
    settings,
    title,
    `Total ${quotes.length} quote record(s) · GST-Exclusive base values`,
    `Exported ${todayIsoDate()}`,
    `${quotes.length} Record(s)`
  );

  const head = [[
    'Quote ID',
    'Firm Name',
    'Project Name',
    'Ver',
    'Submitted',
    'BOQ Type',
    'Status',
    'BOQ Value',
    'Design Fee',
    'PMC Fee',
    'GST Amt',
    'Total Value (INR)',
  ]];

  let sumTotal = 0;
  let sumGst = 0;
  const body = quotes.map((q) => {
    const t = calculateQuoteTotals({
      boqValue: q.boqValue,
      designFee: q.designFee,
      pmcFee: q.pmcFee,
      gstRate: q.gstRate,
    });
    sumTotal += t.totalValue;
    sumGst += t.gstAmount;
    return [
      q.quoteId,
      q.firmName,
      q.projectName,
      q.boqVersion,
      formatDateShort(q.dateSubmitted),
      q.boqType,
      q.status,
      formatNumber(t.boqValue, 0),
      formatNumber(t.designFee, 0),
      formatNumber(t.pmcFee, 0),
      formatNumber(t.gstAmount, 0),
      formatNumber(t.totalValue, 2),
    ];
  });

  if (quotes.length > 0) {
    body.push([
      'TOTAL',
      `${quotes.length} Quotes`,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      formatNumber(sumGst, 0),
      fmtPdfInr(sumTotal),
    ]);
  }

  autoTable(doc, {
    startY: y,
    head,
    body: body.length > 0 ? body : [['—', 'No quotes match this filter.', '', '', '', '', '', '', '', '', '', '']],
    theme: 'striped',
    showHead: 'everyPage',
    headStyles: { fillColor: [15, 118, 110], textColor: 255, fontSize: 7.4 },
    styles: { fontSize: 7.2, cellPadding: 2, overflow: 'linebreak' },
    columnStyles: {
      0: { cellWidth: 18, fontStyle: 'bold' },
      3: { cellWidth: 10, halign: 'center' },
      4: { cellWidth: 20 },
      7: { halign: 'right', cellWidth: 22 },
      8: { halign: 'right', cellWidth: 19 },
      9: { halign: 'right', cellWidth: 19 },
      10: { halign: 'right', cellWidth: 20 },
      11: { halign: 'right', cellWidth: 27, fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && quotes.length > 0 && data.row.index === body.length - 1) {
        data.cell.styles.fillColor = [240, 253, 250];
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.textColor = [15, 118, 110];
      }
    },
    margin: { left: margin, right: margin },
  });

  addPageFooters(doc, settings, title);
  doc.save(`${title.replace(/[^a-z0-9-_]+/gi, '_')}_${todayIsoDate()}.pdf`);
}

export function exportQuoteDashboardPdf(
  metrics: QuoteDashboardMetrics,
  settings: AppSettings,
  filterSummary: string
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const margin = 14;

  let y = drawBrandingHeader(
    doc,
    settings,
    'Quote Tracking Dashboard Summary',
    filterSummary || 'All non-archived quotes',
    `Win Rate: ${metrics.winRateLabel}`,
    metrics.versionMode === 'latest' ? 'Latest Version Only' : 'All Quote Versions'
  );

  // KPI Table
  autoTable(doc, {
    startY: y,
    head: [['KPI Metric', 'Value', 'KPI Metric', 'Value']],
    body: [
      ['Total Quotes', String(metrics.totalQuotes), 'BOQ Pending', String(metrics.boqPending)],
      ['Under Negotiation', String(metrics.underNegotiation), 'Won Quotes', String(metrics.wonQuotes)],
      ['Dropped Quotes', String(metrics.droppedQuotes), 'Win Rate', metrics.winRateLabel],
      ['Total Quoted Value', fmtPdfInr(metrics.totalQuotedValue), 'Total Won Value', fmtPdfInr(metrics.totalWonValue)],
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 8.5 },
    styles: { fontSize: 8.5, cellPadding: 2.8 },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252] },
      1: { halign: 'right', fontStyle: 'bold' },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252] },
      3: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: margin, right: margin },
  });

  // @ts-expect-error jspdf-autotable attaches lastAutoTable
  y = (doc.lastAutoTable?.finalY ?? y + 30) + 7;

  // By Status
  autoTable(doc, {
    startY: y,
    head: [['Quotes by Status', 'Count', 'Total Value (INR)']],
    body: metrics.byStatus.map((s) => [s.status, String(s.count), fmtPdfInr(s.totalValue)]),
    theme: 'striped',
    headStyles: { fillColor: [15, 118, 110], textColor: 255, fontSize: 8.2 },
    styles: { fontSize: 8.2, cellPadding: 2.4 },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: margin, right: margin },
  });

  // @ts-expect-error jspdf-autotable attaches lastAutoTable
  y = (doc.lastAutoTable?.finalY ?? y + 25) + 7;

  // By BOQ Type
  autoTable(doc, {
    startY: y,
    head: [['Quote Value by BOQ Type', 'Count', 'Total Value (INR)', 'Won Value (INR)']],
    body: metrics.valueByBoqType.map((t) => [
      t.label,
      String(t.count),
      fmtPdfInr(t.totalValue),
      fmtPdfInr(t.wonValue),
    ]),
    theme: 'striped',
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 8.2 },
    styles: { fontSize: 8.2, cellPadding: 2.4 },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: margin, right: margin },
  });

  // @ts-expect-error jspdf-autotable attaches lastAutoTable
  y = (doc.lastAutoTable?.finalY ?? y + 25) + 7;

  // Top Firms
  if (metrics.valueByFirm.length > 0) {
    autoTable(doc, {
      startY: y,
      head: [['Quote Value by Firm', 'Quotes', 'Total Value (INR)', 'Won Value (INR)']],
      body: metrics.valueByFirm.slice(0, 15).map((f) => [
        f.label,
        String(f.count),
        fmtPdfInr(f.totalValue),
        fmtPdfInr(f.wonValue),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 8.2 },
      styles: { fontSize: 8, cellPadding: 2.3 },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right', fontStyle: 'bold' } },
      margin: { left: margin, right: margin },
    });
  }

  addPageFooters(doc, settings, 'Quote Tracking Dashboard Summary');
  doc.save(`FitOutRate_Quote_Dashboard_${todayIsoDate()}.pdf`);
}
