import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AppSettings,
  BomProject,
  CustomColumnDefinition,
  RateAnalysisRecord,
} from '../types';
import { calculateAnalysis } from '../utils/calculations';
import { formatNumber } from '../utils/formatters';

export interface ConsolidatedResourceRow {
  key: string;
  resourceType: 'material' | 'labour' | 'equipment' | 'other';
  code: string;
  description: string;
  specification: string;
  unit: string;
  totalQty: number;
  weightedRate: number;
  totalAmount: number;
  usedIn: string[];
}

export interface ComputedBomLine {
  item: BomProject['items'][number];
  effectiveQty: number;
  unitMaterialCost: number;
  unitLabourCost: number;
  unitOtherCost: number;
  unitDirectCost: number;
  unitMarkup: number;
  unitFinalRate: number;
  totalMaterial: number;
  totalLabour: number;
  totalOther: number;
  totalMarkup: number;
  totalAmount: number;
}

export interface BomExplosionResult {
  lines: ComputedBomLine[];
  materials: ConsolidatedResourceRow[];
  labour: ConsolidatedResourceRow[];
  otherResources: ConsolidatedResourceRow[];
  totalMaterialCost: number;
  totalLabourCost: number;
  totalOtherCost: number;
  totalDirectCost: number;
  totalMarkups: number;
  grandTotal: number;
}

export function explodeBomProject(
  project: BomProject,
  analyses: RateAnalysisRecord[],
  customColumns: CustomColumnDefinition[]
): BomExplosionResult {
  const analysisMap = new Map(analyses.map((a) => [a.id, a]));
  const matMap = new Map<string, ConsolidatedResourceRow>();
  const labMap = new Map<string, ConsolidatedResourceRow>();
  const othMap = new Map<string, ConsolidatedResourceRow>();

  let totalMaterialCost = 0;
  let totalLabourCost = 0;
  let totalOtherCost = 0;
  let totalMarkups = 0;

  const lines: ComputedBomLine[] = project.items.map((item) => {
    const wastageFactor = 1 + Math.max(0, item.wastagePercent || 0) / 100;
    const effectiveQty = Math.max(0, item.boqQuantity || 0) * wastageFactor;

    const linked = item.analysisId ? analysisMap.get(item.analysisId) : undefined;
    if (linked) {
      const calc = calculateAnalysis(linked, customColumns);
      const qtyDivisor = calc.analysisQuantity > 0 ? calc.analysisQuantity : 1;
      const unitMaterialCost = calc.materialSubtotal / qtyDivisor;
      const unitLabourCost = calc.labourSubtotal / qtyDivisor;
      const unitOtherCost = (calc.equipmentSubtotal + calc.otherSubtotal) / qtyDivisor;
      const unitDirectCost = calc.directCost / qtyDivisor;
      const unitMarkup = (calc.totalAdditions - calc.totalDeductions) / qtyDivisor;
      const unitFinalRate = calc.finalUnitRate;

      const lineMat = unitMaterialCost * effectiveQty;
      const lineLab = unitLabourCost * effectiveQty;
      const lineOth = unitOtherCost * effectiveQty;
      const lineMk = unitMarkup * effectiveQty;
      const lineTotal = unitFinalRate * effectiveQty;

      totalMaterialCost += lineMat;
      totalLabourCost += lineLab;
      totalOtherCost += lineOth;
      totalMarkups += lineMk;

      // Explode underlying resource rows scaled by effectiveQty / analysisQuantity
      const scale = effectiveQty / qtyDivisor;
      for (const cr of calc.calculatedRows) {
        const key = (
          cr.row.linkedLibraryCode ||
          `${cr.row.resourceType}:${cr.row.description.trim().toLowerCase()}`
        ) + `::${cr.row.unit.trim().toLowerCase()}`;

        const targetMap =
          cr.row.resourceType === 'material'
            ? matMap
            : cr.row.resourceType === 'labour'
              ? labMap
              : othMap;

        const addQty = cr.effectiveQuantity * scale;
        const addAmt = cr.rowTotal * scale;
        const labelRef = `${linked.analysisCode} (${formatNumber(item.boqQuantity, 2)} ${item.unit})`;

        const existing = targetMap.get(key);
        if (existing) {
          existing.totalQty += addQty;
          existing.totalAmount += addAmt;
          existing.weightedRate = existing.totalQty > 0 ? existing.totalAmount / existing.totalQty : 0;
          if (!existing.usedIn.includes(labelRef)) existing.usedIn.push(labelRef);
        } else {
          targetMap.set(key, {
            key,
            resourceType: cr.row.resourceType,
            code: cr.row.linkedLibraryCode || '—',
            description: cr.row.description || 'Unnamed Resource',
            specification: cr.row.specification || '',
            unit: cr.row.unit || '',
            totalQty: addQty,
            weightedRate: addQty > 0 ? addAmt / addQty : cr.row.rate,
            totalAmount: addAmt,
            usedIn: [labelRef],
          });
        }
      }

      return {
        item,
        effectiveQty,
        unitMaterialCost,
        unitLabourCost,
        unitOtherCost,
        unitDirectCost,
        unitMarkup,
        unitFinalRate,
        totalMaterial: lineMat,
        totalLabour: lineLab,
        totalOther: lineOth,
        totalMarkup: lineMk,
        totalAmount: lineTotal,
      };
    }

    // Manual or unlinked carpentry item
    const unitMaterialCost = Math.max(0, item.manualMaterialRate ?? item.manualUnitRate ?? 0);
    const unitLabourCost = Math.max(0, item.manualLabourRate ?? 0);
    const unitDirectCost = unitMaterialCost + unitLabourCost;
    const unitFinalRate = unitDirectCost;

    const lineMat = unitMaterialCost * effectiveQty;
    const lineLab = unitLabourCost * effectiveQty;
    const lineTotal = unitFinalRate * effectiveQty;

    totalMaterialCost += lineMat;
    totalLabourCost += lineLab;

    if (unitMaterialCost > 0) {
      const mKey = `manual:${item.description.trim().toLowerCase()}::${item.unit.toLowerCase()}`;
      const existing = matMap.get(mKey);
      if (existing) {
        existing.totalQty += effectiveQty;
        existing.totalAmount += lineMat;
        existing.weightedRate = existing.totalQty > 0 ? existing.totalAmount / existing.totalQty : 0;
      } else {
        matMap.set(mKey, {
          key: mKey,
          resourceType: 'material',
          code: item.sourceType === 'carpentry' ? 'CARP' : 'MAN',
          description: item.description,
          specification: item.specification,
          unit: item.unit,
          totalQty: effectiveQty,
          weightedRate: unitMaterialCost,
          totalAmount: lineMat,
          usedIn: [item.description],
        });
      }
    }

    return {
      item,
      effectiveQty,
      unitMaterialCost,
      unitLabourCost,
      unitOtherCost: 0,
      unitDirectCost,
      unitMarkup: 0,
      unitFinalRate,
      totalMaterial: lineMat,
      totalLabour: lineLab,
      totalOther: 0,
      totalMarkup: 0,
      totalAmount: lineTotal,
    };
  });

  const totalDirectCost = totalMaterialCost + totalLabourCost + totalOtherCost;
  const grandTotal = totalDirectCost + totalMarkups;

  return {
    lines,
    materials: Array.from(matMap.values()).sort((a, b) => b.totalAmount - a.totalAmount),
    labour: Array.from(labMap.values()).sort((a, b) => b.totalAmount - a.totalAmount),
    otherResources: Array.from(othMap.values()).sort((a, b) => b.totalAmount - a.totalAmount),
    totalMaterialCost,
    totalLabourCost,
    totalOtherCost,
    totalDirectCost,
    totalMarkups,
    grandTotal,
  };
}

export function exportBomToExcel(
  project: BomProject,
  explosion: BomExplosionResult,
  settings: AppSettings
): void {
  const wb = XLSX.utils.book_new();
  const prec = settings.decimalPrecision;

  // Sheet 1: BoQ Summary
  const boqRows = explosion.lines.map((l, idx) => ({
    'S. No.': idx + 1,
    Source: l.item.analysisCode || (l.item.sourceType === 'carpentry' ? 'Carpentry' : 'Manual'),
    Description: l.item.description,
    Specification: l.item.specification,
    Unit: l.item.unit,
    'BoQ Qty': Number(l.item.boqQuantity.toFixed(prec)),
    'Wastage %': l.item.wastagePercent,
    'Eff. Qty': Number(l.effectiveQty.toFixed(prec)),
    'Unit Mat. Cost': Number(l.unitMaterialCost.toFixed(prec)),
    'Unit Lab. Cost': Number(l.unitLabourCost.toFixed(prec)),
    'Unit Tender Rate': Number(l.unitFinalRate.toFixed(prec)),
    'Total Material': Number(l.totalMaterial.toFixed(prec)),
    'Total Labour': Number(l.totalLabour.toFixed(prec)),
    'Total OH & Markups': Number(l.totalMarkup.toFixed(prec)),
    'Line Tender Total': Number(l.totalAmount.toFixed(prec)),
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(boqRows.length ? boqRows : [{ Note: 'No BOM items' }]),
    'BoQ Summary'
  );

  // Sheet 2: Consolidated Material BOM
  const matRows = explosion.materials.map((m, idx) => ({
    'S. No.': idx + 1,
    Code: m.code,
    'Material Description': m.description,
    Specification: m.specification,
    Unit: m.unit,
    'Total Qty Required': Number(m.totalQty.toFixed(prec)),
    'Avg Rate': Number(m.weightedRate.toFixed(prec)),
    'Total Amount': Number(m.totalAmount.toFixed(prec)),
    'Used In': m.usedIn.join('; '),
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(matRows.length ? matRows : [{ Note: 'No consolidated materials' }]),
    'Consolidated Material BOM'
  );

  // Sheet 3: Consolidated Labour
  const labRows = explosion.labour.map((l, idx) => ({
    'S. No.': idx + 1,
    Code: l.code,
    'Labour Description': l.description,
    Unit: l.unit,
    'Total Qty Required': Number(l.totalQty.toFixed(prec)),
    'Avg Rate': Number(l.weightedRate.toFixed(prec)),
    'Total Amount': Number(l.totalAmount.toFixed(prec)),
    'Used In': l.usedIn.join('; '),
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(labRows.length ? labRows : [{ Note: 'No consolidated labour' }]),
    'Consolidated Labour'
  );

  // Sheet 4: Cost Rollup
  const rollupRows = [
    { Metric: 'Project / BOM Name', Value: project.name },
    { Metric: 'Client', Value: project.clientName || '—' },
    { Metric: 'Location', Value: project.projectLocation || '—' },
    { Metric: 'Date', Value: project.date },
    { Metric: 'Currency', Value: settings.currencyCode },
    { Metric: 'Total Material Cost', Value: Number(explosion.totalMaterialCost.toFixed(prec)) },
    { Metric: 'Total Labour Cost', Value: Number(explosion.totalLabourCost.toFixed(prec)) },
    { Metric: 'Total Equipment / Other', Value: Number(explosion.totalOtherCost.toFixed(prec)) },
    { Metric: 'Total Direct Cost', Value: Number(explosion.totalDirectCost.toFixed(prec)) },
    { Metric: 'Total OH / Profit / Taxes', Value: Number(explosion.totalMarkups.toFixed(prec)) },
    { Metric: 'Grand Total Tender Value', Value: Number(explosion.grandTotal.toFixed(prec)) },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rollupRows), 'Cost Summary');

  const safeName = (project.name || 'FitOutRate_BOM').replace(/[^a-z0-9-_]+/gi, '_').slice(0, 50);
  XLSX.writeFile(wb, `${safeName}_BOM.xlsx`);
}

function pdfCurrency(val: number, settings: AppSettings): string {
  const prefix = settings.currencySymbol.trim() === '₹' ? 'INR ' : settings.currencySymbol;
  return `${prefix}${formatNumber(val, settings.decimalPrecision)}`;
}

export function exportBomToPdf(
  project: BomProject,
  explosion: BomExplosionResult,
  settings: AppSettings
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 20, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(`${settings.companyName} — Bill of Materials & BoQ Schedule`, margin, 10);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(
    `${project.name || 'Untitled BOM'} · ${project.clientName || 'No client'} · ${project.date}`,
    margin,
    15.5
  );
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.text(
    `Grand Total: ${pdfCurrency(explosion.grandTotal, settings)}`,
    pageWidth - margin,
    12,
    { align: 'right' }
  );

  autoTable(doc, {
    startY: 25,
    head: [['#', 'Source', 'BoQ Line Item', 'Unit', 'Qty', 'Wastage', 'Unit Rate', 'Total Mat.', 'Total Lab.', 'Line Total']],
    body: explosion.lines.map((l, idx) => [
      String(idx + 1),
      l.item.analysisCode || l.item.sourceType,
      l.item.description,
      l.item.unit,
      formatNumber(l.item.boqQuantity, 2),
      `${l.item.wastagePercent}%`,
      formatNumber(l.unitFinalRate, settings.decimalPrecision),
      formatNumber(l.totalMaterial, settings.decimalPrecision),
      formatNumber(l.totalLabour, settings.decimalPrecision),
      formatNumber(l.totalAmount, settings.decimalPrecision),
    ]),
    headStyles: { fillColor: [15, 118, 110], fontSize: 7.5 },
    styles: { fontSize: 7.2, cellPadding: 2, overflow: 'linebreak' },
    columnStyles: {
      0: { halign: 'center', cellWidth: 8 },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
      9: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: margin, right: margin },
  });

  if (explosion.materials.length > 0) {
    doc.addPage();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('Consolidated Material Bill of Materials (BOM)', margin, 14);
    autoTable(doc, {
      startY: 18,
      head: [['#', 'Code', 'Material Description', 'Unit', 'Total Qty', 'Avg Rate', 'Total Amount', 'Used In']],
      body: explosion.materials.map((m, idx) => [
        String(idx + 1),
        m.code,
        m.description,
        m.unit,
        formatNumber(m.totalQty, settings.decimalPrecision),
        formatNumber(m.weightedRate, settings.decimalPrecision),
        formatNumber(m.totalAmount, settings.decimalPrecision),
        m.usedIn.join(', '),
      ]),
      headStyles: { fillColor: [30, 41, 59], fontSize: 7.5 },
      styles: { fontSize: 7, cellPadding: 1.8, overflow: 'linebreak' },
      columnStyles: {
        4: { halign: 'right', fontStyle: 'bold' },
        5: { halign: 'right' },
        6: { halign: 'right', fontStyle: 'bold' },
      },
      margin: { left: margin, right: margin },
    });
  }

  const safeName = (project.name || 'FitOutRate_BOM').replace(/[^a-z0-9-_]+/gi, '_').slice(0, 50);
  doc.save(`${safeName}_BOM.pdf`);
}
