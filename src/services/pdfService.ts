import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AppSettings,
  CustomColumnDefinition,
  RateAnalysisRecord,
} from '../types';
import { calculateAnalysis, getBasisLabel } from '../utils/calculations';
import { formatNumber } from '../utils/formatters';

function safeCurrencyPrefix(settings: AppSettings): string {
  // Standard jsPDF Helvetica doesn't include ₹ glyph reliably; fall back to INR code for ₹
  if (settings.currencySymbol.trim() === '₹') return 'INR ';
  return settings.currencySymbol;
}

function fmtPdfMoney(val: number, settings: AppSettings): string {
  return `${safeCurrencyPrefix(settings)}${formatNumber(val, settings.decimalPrecision)}`;
}

export function buildAnalysisPdfDoc(
  analysis: RateAnalysisRecord,
  customColumns: CustomColumnDefinition[],
  settings: AppSettings
): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const analysisCols = customColumns.filter((c) => c.scope === 'analysis');
  const calc = calculateAnalysis(analysis, customColumns);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  let y = margin;

  // Header band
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
  doc.text(settings.companyName || 'FitOutRate', textStartX, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(settings.defaultReportTitle || 'Interior Fit-Out Rate Analysis', textStartX, 16.5);
  if (settings.companyAddress) {
    doc.text(settings.companyAddress.slice(0, 65), textStartX, 20.5);
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(analysis.analysisCode, pageWidth - margin, 11, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(`Rev ${analysis.revisionNumber} · ${analysis.status}`, pageWidth - margin, 16.5, {
    align: 'right',
  });

  y = 31;

  // Item info block
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  const titleLines = doc.splitTextToSize(
    analysis.itemDescription || 'Untitled Rate Analysis',
    pageWidth - margin * 2
  );
  doc.text(titleLines, margin, y);
  y += titleLines.length * 5 + 1;

  if (analysis.specification) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    const specLines = doc.splitTextToSize(analysis.specification, pageWidth - margin * 2);
    doc.text(specLines, margin, y);
    y += specLines.length * 3.9 + 3;
  }

  // Metadata grid
  autoTable(doc, {
    startY: y,
    theme: 'grid',
    styles: {
      fontSize: 8,
      cellPadding: 2.2,
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
      textColor: [30, 41, 59],
    },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 28 },
      1: { cellWidth: 63 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 28 },
      3: { cellWidth: 63 },
    },
    body: [
      ['Project Name', analysis.projectName || '—', 'Location', analysis.projectLocation || '—'],
      ['Unit', analysis.unit || '—', 'Analysis Qty', formatNumber(calc.analysisQuantity, 2)],
      ['Analysis Date', analysis.analysisDate || '—', 'Prepared By', analysis.preparedBy || '—'],
    ],
    margin: { left: margin, right: margin },
  });

  // @ts-expect-error jspdf-autotable attaches lastAutoTable
  y = (doc.lastAutoTable?.finalY ?? y + 20) + 6;

  // Resource breakdown table
  const head = [
    [
      '#',
      'Type',
      'Description / Specification',
      'Unit',
      'Qty',
      'Rate',
      ...analysisCols.slice(0, 2).map((c) => c.name),
      'Amount',
    ],
  ];

  const body = calc.calculatedRows.map((cr, idx) => {
    const desc = cr.row.specification
      ? `${cr.row.description}\n${cr.row.specification}`
      : cr.row.description;
    const typeLabel =
      cr.row.resourceType.charAt(0).toUpperCase() + cr.row.resourceType.slice(1);
    return [
      String(idx + 1),
      typeLabel,
      desc,
      cr.row.unit,
      formatNumber(cr.effectiveQuantity, settings.decimalPrecision),
      formatNumber(cr.row.rate, settings.decimalPrecision),
      ...analysisCols.slice(0, 2).map((c) => String(cr.row.customFields?.[c.id] ?? '')),
      formatNumber(cr.rowTotal, settings.decimalPrecision),
    ];
  });

  autoTable(doc, {
    startY: y,
    head,
    body:
      body.length > 0
        ? body
        : [['—', '—', 'No resource rows added.', '—', '—', '—', ...analysisCols.slice(0, 2).map(() => ''), '—']],
    theme: 'striped',
    headStyles: {
      fillColor: [15, 118, 110],
      textColor: 255,
      fontSize: 8,
      fontStyle: 'bold',
    },
    styles: {
      fontSize: 7.8,
      cellPadding: 2.3,
      overflow: 'linebreak',
      lineColor: [226, 232, 240],
      lineWidth: 0.15,
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 8 },
      1: { cellWidth: 16 },
      3: { halign: 'center', cellWidth: 13 },
      4: { halign: 'right', cellWidth: 16 },
      5: { halign: 'right', cellWidth: 20 },
      [head[0].length - 1]: { halign: 'right', cellWidth: 22, fontStyle: 'bold' },
    },
    margin: { left: margin, right: margin },
    didDrawPage: (data) => {
      doc.setFontSize(7.5);
      doc.setTextColor(148, 163, 184);
      doc.text(
        `${analysis.analysisCode} · Rev ${analysis.revisionNumber} · Page ${data.pageNumber}`,
        pageWidth - margin,
        pageHeight - 7,
        { align: 'right' }
      );
      doc.text(settings.companyName || 'FitOutRate', margin, pageHeight - 7);
    },
  });

  // @ts-expect-error jspdf-autotable attaches lastAutoTable
  y = (doc.lastAutoTable?.finalY ?? y + 30) + 6;

  // Cost summary table (ensure enough space)
  if (y > pageHeight - 75) {
    doc.addPage();
    y = margin + 4;
  }

  const summaryBody: Array<[string, string, string]> = [
    ['Material Subtotal', 'Sum of material rows', fmtPdfMoney(calc.materialSubtotal, settings)],
    ['Labour Subtotal', 'Sum of labour rows', fmtPdfMoney(calc.labourSubtotal, settings)],
    ['Equipment Subtotal', 'Sum of equipment rows', fmtPdfMoney(calc.equipmentSubtotal, settings)],
    ['Other Direct Costs', 'Sum of other rows', fmtPdfMoney(calc.otherSubtotal, settings)],
    ['Direct Cost (Prime Cost)', 'Total direct resources', fmtPdfMoney(calc.directCost, settings)],
  ];

  calc.calculatedMarkups
    .filter((m) => m.rule.enabled)
    .forEach((m) => {
      const basis =
        m.rule.basis === 'fixed'
          ? 'Fixed Amount'
          : `${m.rule.value}% · ${getBasisLabel(m.rule.basis)}`;
      summaryBody.push([m.rule.label, basis, fmtPdfMoney(m.calculatedAmount, settings)]);
    });

  summaryBody.push([
    'Grand Total',
    `Total for ${formatNumber(calc.analysisQuantity, 2)} ${analysis.unit}`,
    fmtPdfMoney(calc.grandTotal, settings),
  ]);
  summaryBody.push([
    `Final Analyzed Rate / ${analysis.unit}`,
    `Grand Total ÷ ${formatNumber(calc.analysisQuantity, 2)}`,
    fmtPdfMoney(calc.finalUnitRate, settings),
  ]);

  autoTable(doc, {
    startY: y,
    head: [['Cost Summary Component', 'Basis / Formula', 'Amount']],
    body: summaryBody,
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 8 },
    styles: { fontSize: 8, cellPadding: 2.2, lineColor: [226, 232, 240], lineWidth: 0.2 },
    columnStyles: {
      0: { cellWidth: 60 },
      1: { textColor: [100, 116, 139] },
      2: { halign: 'right', cellWidth: 36, fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (data.section === 'body') {
        const isFinal = data.row.index === summaryBody.length - 1;
        const isDirect = data.row.index === 4;
        if (isFinal) {
          data.cell.styles.fillColor = [240, 253, 250];
          data.cell.styles.textColor = [15, 118, 110];
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fontSize = 9;
        } else if (isDirect) {
          data.cell.styles.fillColor = [248, 250, 252];
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
    margin: { left: margin, right: margin },
  });

  // @ts-expect-error jspdf-autotable attaches lastAutoTable
  y = (doc.lastAutoTable?.finalY ?? y + 40) + 6;

  if (analysis.remarks) {
    if (y > pageHeight - 40) {
      doc.addPage();
      y = margin + 6;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Remarks:', margin, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    const lines = doc.splitTextToSize(analysis.remarks, pageWidth - margin * 2);
    doc.text(lines, margin, y + 4.5);
    y += 6 + lines.length * 3.8;
  }

  if (settings.includeSignatureBlock) {
    if (y > pageHeight - 30) {
      doc.addPage();
      y = margin + 10;
    }
    y = Math.max(y + 8, pageHeight - 34);
    const colW = (pageWidth - margin * 2 - 12) / 3;
    settings.signatureLabels.forEach((label, idx) => {
      const sx = margin + idx * (colW + 6);
      doc.setDrawColor(148, 163, 184);
      doc.line(sx, y + 10, sx + colW, y + 10);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      doc.text(label, sx, y + 14.5);
      if (idx === 0 && analysis.preparedBy) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        doc.text(analysis.preparedBy, sx, y + 18.5);
      }
    });
  }

  return doc;
}

export function downloadAnalysisPdf(
  analysis: RateAnalysisRecord,
  customColumns: CustomColumnDefinition[],
  settings: AppSettings
): void {
  const doc = buildAnalysisPdfDoc(analysis, customColumns, settings);
  const safeName = `${analysis.analysisCode}_${analysis.itemDescription}`
    .replace(/[^a-z0-9-_]+/gi, '_')
    .slice(0, 60);
  doc.save(`${safeName}.pdf`);
}

export function getAnalysisPdfBlobUrl(
  analysis: RateAnalysisRecord,
  customColumns: CustomColumnDefinition[],
  settings: AppSettings
): string {
  const doc = buildAnalysisPdfDoc(analysis, customColumns, settings);
  const blob = doc.output('blob');
  return URL.createObjectURL(blob);
}
