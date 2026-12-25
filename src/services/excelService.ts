import * as XLSX from 'xlsx';
import {
  AppSettings,
  CustomColumnDefinition,
  LabourRecord,
  MaterialRecord,
  RateAnalysisRecord,
} from '../types';
import { calculateAnalysis, getBasisLabel } from '../utils/calculations';

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-z0-9-_]+/gi, '_').replace(/_+/g, '_').slice(0, 60) || 'export';
}

export function exportMaterialsToFile(
  materials: MaterialRecord[],
  customColumns: CustomColumnDefinition[],
  format: 'xlsx' | 'csv'
): void {
  const matCols = customColumns.filter((c) => c.scope === 'material');
  const rows = materials.map((m) => {
    const base: Record<string, string | number> = {
      'Material ID': m.materialCode,
      'Material Name': m.name,
      Specification: m.specification,
      Category: m.category,
      Unit: m.unit,
      'Base Rate': m.baseRate,
      'GST %': m.gstPercent,
      'Supplier / Vendor': m.supplier,
      Brand: m.brand,
      Remarks: m.remarks,
      'Created Date': m.createdAt.slice(0, 10),
      'Last Updated': m.updatedAt.slice(0, 10),
    };
    for (const c of matCols) {
      base[c.name] = m.customFields?.[c.id] ?? '';
    }
    return base;
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Material Library');
  XLSX.writeFile(wb, `FitOutRate_Materials.${format}`, { bookType: format });
}

export function exportLabourToFile(
  labour: LabourRecord[],
  customColumns: CustomColumnDefinition[],
  format: 'xlsx' | 'csv'
): void {
  const labCols = customColumns.filter((c) => c.scope === 'labour');
  const rows = labour.map((l) => {
    const base: Record<string, string | number> = {
      'Labour ID': l.labourCode,
      'Labour Description': l.description,
      'Trade / Category': l.trade,
      Unit: l.unit,
      'Base Labour Rate': l.baseRate,
      Productivity: l.productivity,
      'Rate Basis': l.rateBasis,
      'Contractor / Agency': l.contractor,
      Remarks: l.remarks,
      'Created Date': l.createdAt.slice(0, 10),
      'Last Updated': l.updatedAt.slice(0, 10),
    };
    for (const c of labCols) {
      base[c.name] = l.customFields?.[c.id] ?? '';
    }
    return base;
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Labour Library');
  XLSX.writeFile(wb, `FitOutRate_Labour.${format}`, { bookType: format });
}

export function exportRegisterToExcel(
  analyses: RateAnalysisRecord[],
  customColumns: CustomColumnDefinition[],
  settings: AppSettings,
  format: 'xlsx' | 'csv' = 'xlsx'
): void {
  const rows = analyses.map((a) => {
    const calc = calculateAnalysis(a, customColumns);
    return {
      'Rate Analysis ID': a.analysisCode,
      'Item Description': a.itemDescription,
      Specification: a.specification,
      'Project Name': a.projectName,
      Location: a.projectLocation,
      Unit: a.unit,
      'Analysis Qty': a.analysisQuantity,
      'Material Cost': Number(calc.materialSubtotal.toFixed(settings.decimalPrecision)),
      'Labour Cost': Number(calc.labourSubtotal.toFixed(settings.decimalPrecision)),
      'Equipment Cost': Number(calc.equipmentSubtotal.toFixed(settings.decimalPrecision)),
      'Other Cost': Number(calc.otherSubtotal.toFixed(settings.decimalPrecision)),
      'Direct Cost': Number(calc.directCost.toFixed(settings.decimalPrecision)),
      'Grand Total': Number(calc.grandTotal.toFixed(settings.decimalPrecision)),
      'Final Unit Rate': Number(calc.finalUnitRate.toFixed(settings.decimalPrecision)),
      Currency: settings.currencyCode,
      Revision: a.revisionNumber,
      Status: a.status,
      'Prepared By': a.preparedBy,
      'Analysis Date': a.analysisDate,
      'Last Updated': a.updatedAt.slice(0, 10),
    };
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Master Register');
  XLSX.writeFile(wb, `FitOutRate_Master_Register.${format}`, { bookType: format });
}

/**
 * Multi-sheet structured Excel workbook with LIVE formulas for a single Rate Analysis:
 * 1. Rate Analysis (complete item breakdown + formulas + summary)
 * 2. Material Details
 * 3. Labour Details
 * 4. Calculation Summary
 */
export function exportAnalysisToExcel(
  analysis: RateAnalysisRecord,
  customColumns: CustomColumnDefinition[],
  settings: AppSettings
): void {
  const analysisCols = customColumns.filter((c) => c.scope === 'analysis');
  const calc = calculateAnalysis(analysis, customColumns);
  const wb = XLSX.utils.book_new();

  // --- Sheet 1: Rate Analysis ---
  const sheetData: Array<Array<string | number | { t: string; f: string; v?: number }>> = [
    [settings.companyName || 'FitOutRate'],
    [settings.defaultReportTitle || 'Interior Fit-Out Rate Analysis'],
    [],
    ['Rate Analysis ID', analysis.analysisCode, '', 'Analysis Date', analysis.analysisDate],
    ['Item Description', analysis.itemDescription, '', 'Revision', analysis.revisionNumber],
    ['Specification', analysis.specification, '', 'Status', analysis.status],
    ['Project Name', analysis.projectName, '', 'Location', analysis.projectLocation],
    ['Unit of Measurement', analysis.unit, '', 'Analysis Qty', analysis.analysisQuantity],
    ['Prepared By', analysis.preparedBy, '', 'Currency', settings.currencyCode],
    [],
  ];

  const headerRow: string[] = [
    'S. No.',
    'Resource Type',
    'Library Code',
    'Item / Resource Description',
    'Specification',
    'Unit',
    'Quantity',
    'Rate',
    'Base Amount (Qty × Rate)',
    'Custom Adj.',
    'Row Total',
    ...analysisCols.map((c) => c.name),
  ];
  sheetData.push(headerRow);
  const tableStartExcelRow = sheetData.length + 1; // 1-indexed

  calc.calculatedRows.forEach((cr, idx) => {
    const excelRow = tableStartExcelRow + idx;
    const effQtyNote = cr.effectiveQuantity;
    sheetData.push([
      idx + 1,
      cr.row.resourceType.toUpperCase(),
      cr.row.linkedLibraryCode || '',
      cr.row.description,
      cr.row.specification,
      cr.row.unit,
      effQtyNote,
      cr.row.rate,
      { t: 'n', f: `G${excelRow}*H${excelRow}`, v: cr.baseAmount },
      cr.customAdjustment,
      { t: 'n', f: `I${excelRow}+J${excelRow}`, v: cr.rowTotal },
      ...analysisCols.map((c) => cr.row.customFields?.[c.id] ?? ''),
    ]);
  });

  const tableEndExcelRow = tableStartExcelRow + Math.max(calc.calculatedRows.length - 1, 0);
  const hasRows = calc.calculatedRows.length > 0;

  sheetData.push([]);
  const subHeaderRow = sheetData.length + 1;
  sheetData.push(['', '', '', '', '', '', '', '', 'Summary', '', 'Amount']);

  const matSubRow = subHeaderRow + 1;
  sheetData.push([
    '', '', '', '', '', '', '', '',
    'Material Subtotal',
    '',
    hasRows
      ? { t: 'n', f: `SUMIF(B${tableStartExcelRow}:B${tableEndExcelRow},"MATERIAL",K${tableStartExcelRow}:K${tableEndExcelRow})`, v: calc.materialSubtotal }
      : 0,
  ]);
  const labSubRow = subHeaderRow + 2;
  sheetData.push([
    '', '', '', '', '', '', '', '',
    'Labour Subtotal',
    '',
    hasRows
      ? { t: 'n', f: `SUMIF(B${tableStartExcelRow}:B${tableEndExcelRow},"LABOUR",K${tableStartExcelRow}:K${tableEndExcelRow})`, v: calc.labourSubtotal }
      : 0,
  ]);
  const eqSubRow = subHeaderRow + 3;
  sheetData.push([
    '', '', '', '', '', '', '', '',
    'Equipment Subtotal',
    '',
    hasRows
      ? { t: 'n', f: `SUMIF(B${tableStartExcelRow}:B${tableEndExcelRow},"EQUIPMENT",K${tableStartExcelRow}:K${tableEndExcelRow})`, v: calc.equipmentSubtotal }
      : 0,
  ]);
  const othSubRow = subHeaderRow + 4;
  sheetData.push([
    '', '', '', '', '', '', '', '',
    'Other Subtotal',
    '',
    hasRows
      ? { t: 'n', f: `SUMIF(B${tableStartExcelRow}:B${tableEndExcelRow},"OTHER",K${tableStartExcelRow}:K${tableEndExcelRow})`, v: calc.otherSubtotal }
      : 0,
  ]);
  const directRow = subHeaderRow + 5;
  sheetData.push([
    '', '', '', '', '', '', '', '',
    'Direct Cost (Prime Cost)',
    '',
    { t: 'n', f: `SUM(K${matSubRow}:K${othSubRow})`, v: calc.directCost },
  ]);

  let currentExcelRow = directRow;
  calc.calculatedMarkups.forEach((cm) => {
    if (!cm.rule.enabled) return;
    currentExcelRow += 1;
    const basisDesc = cm.rule.basis === 'fixed' ? 'Fixed' : `${cm.rule.value}% (${getBasisLabel(cm.rule.basis)})`;
    let formulaCell: number | { t: string; f: string; v: number } = cm.calculatedAmount;
    if (cm.rule.basis === 'pct_direct_cost') {
      const sign = cm.rule.kind === 'deduction' ? '-' : '';
      formulaCell = { t: 'n', f: `${sign}K${directRow}*${cm.rule.value}/100`, v: cm.calculatedAmount };
    } else if (cm.rule.basis === 'pct_material') {
      const sign = cm.rule.kind === 'deduction' ? '-' : '';
      formulaCell = { t: 'n', f: `${sign}K${matSubRow}*${cm.rule.value}/100`, v: cm.calculatedAmount };
    } else if (cm.rule.basis === 'pct_labour') {
      const sign = cm.rule.kind === 'deduction' ? '-' : '';
      formulaCell = { t: 'n', f: `${sign}K${labSubRow}*${cm.rule.value}/100`, v: cm.calculatedAmount };
    }
    sheetData.push(['', '', '', '', '', '', '', '', cm.rule.label, basisDesc, formulaCell]);
  });

  const grandTotalRow = currentExcelRow + 1;
  sheetData.push([
    '', '', '', '', '', '', '', '',
    'Grand Total',
    '',
    { t: 'n', f: `SUM(K${directRow}:K${currentExcelRow})`, v: calc.grandTotal },
  ]);
  sheetData.push([
    '', '', '', '', '', '', '', '',
    `Final Rate per ${analysis.unit}`,
    `÷ ${calc.analysisQuantity}`,
    { t: 'n', f: `K${grandTotalRow}/E8`, v: calc.finalUnitRate },
  ]);

  const wsMain = XLSX.utils.aoa_to_sheet(sheetData);
  wsMain['!cols'] = [
    { wch: 7 }, { wch: 13 }, { wch: 12 }, { wch: 36 }, { wch: 36 },
    { wch: 8 }, { wch: 10 }, { wch: 12 }, { wch: 16 }, { wch: 14 }, { wch: 14 },
    ...analysisCols.map(() => ({ wch: 16 })),
  ];
  XLSX.utils.book_append_sheet(wb, wsMain, 'Rate Analysis');

  // --- Sheet 2: Material Details ---
  const matRows = calc.calculatedRows
    .filter((cr) => cr.row.resourceType === 'material')
    .map((cr, idx) => {
      const base: Record<string, string | number> = {
        'S. No.': idx + 1,
        'Material Code': cr.row.linkedLibraryCode || '',
        Description: cr.row.description,
        Specification: cr.row.specification,
        Unit: cr.row.unit,
        Quantity: cr.effectiveQuantity,
        Rate: cr.row.rate,
        'GST %': cr.row.gstPercent ?? 0,
        'Row Total': cr.rowTotal,
      };
      for (const c of analysisCols) {
        base[c.name] = cr.row.customFields?.[c.id] ?? '';
      }
      return base;
    });
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(matRows.length ? matRows : [{ Note: 'No material rows in this analysis' }]),
    'Material Details'
  );

  // --- Sheet 3: Labour Details ---
  const labRows = calc.calculatedRows
    .filter((cr) => cr.row.resourceType === 'labour')
    .map((cr, idx) => {
      const base: Record<string, string | number> = {
        'S. No.': idx + 1,
        'Labour Code': cr.row.linkedLibraryCode || '',
        Description: cr.row.description,
        Specification: cr.row.specification,
        Unit: cr.row.unit,
        Quantity: cr.effectiveQuantity,
        Rate: cr.row.rate,
        'Row Total': cr.rowTotal,
      };
      for (const c of analysisCols) {
        base[c.name] = cr.row.customFields?.[c.id] ?? '';
      }
      return base;
    });
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(labRows.length ? labRows : [{ Note: 'No labour rows in this analysis' }]),
    'Labour Details'
  );

  // --- Sheet 4: Calculation Summary ---
  const summaryRows: Array<{ Component: string; Basis: string; Amount: number }> = [
    { Component: 'Material Subtotal', Basis: 'Sum of material rows', Amount: calc.materialSubtotal },
    { Component: 'Labour Subtotal', Basis: 'Sum of labour rows', Amount: calc.labourSubtotal },
    { Component: 'Equipment Subtotal', Basis: 'Sum of equipment rows', Amount: calc.equipmentSubtotal },
    { Component: 'Other Subtotal', Basis: 'Sum of other rows', Amount: calc.otherSubtotal },
    { Component: 'Direct Cost (Prime Cost)', Basis: 'Sum of all resource subtotals', Amount: calc.directCost },
    ...calc.calculatedMarkups
      .filter((m) => m.rule.enabled)
      .map((m) => ({
        Component: m.rule.label,
        Basis: m.rule.basis === 'fixed' ? 'Fixed Amount' : `${m.rule.value}% of ${getBasisLabel(m.rule.basis)}`,
        Amount: m.calculatedAmount,
      })),
    { Component: 'Grand Total', Basis: `For ${calc.analysisQuantity} ${analysis.unit}`, Amount: calc.grandTotal },
    { Component: `Final Analyzed Rate / ${analysis.unit}`, Basis: `Grand Total ÷ ${calc.analysisQuantity}`, Amount: calc.finalUnitRate },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Calculation Summary');

  const filename = sanitizeFileName(`${analysis.analysisCode}_${analysis.itemDescription}`);
  XLSX.writeFile(wb, `${filename}.xlsx`);
}

export interface ParsedSpreadsheet {
  headers: string[];
  rows: Record<string, string | number>[];
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedSpreadsheet> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('The uploaded file contains no worksheets.');
  }
  const ws = wb.Sheets[firstSheetName];
  const aoa = XLSX.utils.sheet_to_json<Array<string | number>>(ws, { header: 1, defval: '' });
  if (aoa.length < 2) {
    throw new Error('The file must contain a header row and at least one data row.');
  }
  const headers = aoa[0].map((h) => String(h).trim()).filter(Boolean);
  const rows: Record<string, string | number>[] = [];

  for (let i = 1; i < aoa.length; i++) {
    const raw = aoa[i];
    if (!raw || raw.every((cell) => String(cell ?? '').trim() === '')) continue;
    const obj: Record<string, string | number> = {};
    headers.forEach((h, colIdx) => {
      obj[h] = raw[colIdx] ?? '';
    });
    rows.push(obj);
  }
  return { headers, rows };
}
