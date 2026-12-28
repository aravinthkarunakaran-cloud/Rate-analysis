import * as XLSX from 'xlsx';
import {
  AppSettings,
  CustomColumnDefinition,
  LabourRecord,
  MarkupRule,
  MaterialRecord,
  RateAnalysisRecord,
  AnalysisRow,
  ResourceType,
} from '../types';
import {
  calculateAnalysis,
  DEFAULT_MATERIAL_WASTAGE_PCT,
  getAnalysisWastageColId,
  getBasisLabel,
  getMaterialDefaultWastage,
} from '../utils/calculations';
import {
  generateNextCode,
  generateUid,
  normalizeText,
  nowIso,
  todayIsoDate,
  toNumeric,
} from '../utils/formatters';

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

export const ANALYSIS_BULK_HEADERS = [
  'Analysis Code',
  'Item Description',
  'Item Specification',
  'Project Name',
  'Location',
  'Item Unit',
  'Analysis Qty',
  'Revision',
  'Status',
  'Prepared By',
  'Analysis Date',
  'Overhead %',
  'Profit %',
  'Resource Type',
  'Library Code',
  'Resource Description',
  'Resource Specification',
  'Resource Unit',
  'Quantity',
  'Rate',
  'GST %',
  'Remarks',
] as const;

export function downloadAnalysisBulkTemplate(format: 'csv' | 'xlsx' = 'csv'): void {
  const sampleRows: Array<Record<(typeof ANALYSIS_BULK_HEADERS)[number], string | number>> = [
    {
      'Analysis Code': 'RA-0101',
      'Item Description': 'Gypsum False Ceiling — Plain 12.5mm',
      'Item Specification': 'Single layer 12.5mm gypsum board on GI perimeter & ceiling channels incl. jointing',
      'Project Name': 'Office Fit-Out Phase 1',
      Location: 'Floor 4',
      'Item Unit': 'Sft',
      'Analysis Qty': 1,
      Revision: 'R0',
      Status: 'Completed',
      'Prepared By': 'Senior QS',
      'Analysis Date': todayIsoDate(),
      'Overhead %': 15,
      'Profit %': 0,
      'Resource Type': 'material',
      'Library Code': 'MAT-0003',
      'Resource Description': 'Gypsum Board 12.5mm',
      'Resource Specification': 'Standard tapered edge board',
      'Resource Unit': 'Sft',
      Quantity: 1.05,
      Rate: 19.4,
      'GST %': 18,
      Remarks: 'Sample multi-row rate analysis — keep same Analysis Code to group rows',
    },
    {
      'Analysis Code': 'RA-0101',
      'Item Description': 'Gypsum False Ceiling — Plain 12.5mm',
      'Item Specification': 'Single layer 12.5mm gypsum board on GI perimeter & ceiling channels incl. jointing',
      'Project Name': 'Office Fit-Out Phase 1',
      Location: 'Floor 4',
      'Item Unit': 'Sft',
      'Analysis Qty': 1,
      Revision: 'R0',
      Status: 'Completed',
      'Prepared By': 'Senior QS',
      'Analysis Date': todayIsoDate(),
      'Overhead %': 15,
      'Profit %': 0,
      'Resource Type': 'material',
      'Library Code': '',
      'Resource Description': 'GI Framing, Fasteners & Jointing Compound',
      'Resource Specification': 'Ceiling section, perimeter channel, screws, tape',
      'Resource Unit': 'Sft',
      Quantity: 1,
      Rate: 34.5,
      'GST %': 18,
      Remarks: '',
    },
    {
      'Analysis Code': 'RA-0101',
      'Item Description': 'Gypsum False Ceiling — Plain 12.5mm',
      'Item Specification': 'Single layer 12.5mm gypsum board on GI perimeter & ceiling channels incl. jointing',
      'Project Name': 'Office Fit-Out Phase 1',
      Location: 'Floor 4',
      'Item Unit': 'Sft',
      'Analysis Qty': 1,
      Revision: 'R0',
      Status: 'Completed',
      'Prepared By': 'Senior QS',
      'Analysis Date': todayIsoDate(),
      'Overhead %': 15,
      'Profit %': 0,
      'Resource Type': 'labour',
      'Library Code': 'LAB-0003',
      'Resource Description': 'Gypsum Ceiling Installation Labour',
      'Resource Specification': 'Grid fixing, boarding & putty finishing',
      'Resource Unit': 'Sft',
      Quantity: 1,
      Rate: 28,
      'GST %': 0,
      Remarks: '',
    },
    {
      'Analysis Code': 'RA-0102',
      'Item Description': 'Acrylic Emulsion Wall Painting — 2 Coats',
      'Item Specification': '2 coats primer + 2 coats putty + 2 coats interior acrylic emulsion',
      'Project Name': 'Office Fit-Out Phase 1',
      Location: 'Floor 4',
      'Item Unit': 'Sft',
      'Analysis Qty': 1,
      Revision: 'R0',
      Status: 'Draft',
      'Prepared By': 'Senior QS',
      'Analysis Date': todayIsoDate(),
      'Overhead %': 15,
      'Profit %': 5,
      'Resource Type': 'material',
      'Library Code': '',
      'Resource Description': 'Primer, Putty & Acrylic Emulsion Paint',
      'Resource Specification': 'Approved interior matte finish',
      'Resource Unit': 'Sft',
      Quantity: 1,
      Rate: 14.5,
      'GST %': 18,
      Remarks: 'Example #2 — rows with RA-0102 group into a second analysis',
    },
    {
      'Analysis Code': 'RA-0102',
      'Item Description': 'Acrylic Emulsion Wall Painting — 2 Coats',
      'Item Specification': '2 coats primer + 2 coats putty + 2 coats interior acrylic emulsion',
      'Project Name': 'Office Fit-Out Phase 1',
      Location: 'Floor 4',
      'Item Unit': 'Sft',
      'Analysis Qty': 1,
      Revision: 'R0',
      Status: 'Draft',
      'Prepared By': 'Senior QS',
      'Analysis Date': todayIsoDate(),
      'Overhead %': 15,
      'Profit %': 5,
      'Resource Type': 'labour',
      'Library Code': '',
      'Resource Description': 'Painting & Surface Preparation Labour',
      'Resource Specification': 'Sanding, putty application & rolling',
      'Resource Unit': 'Sft',
      Quantity: 1,
      Rate: 12,
      'GST %': 0,
      Remarks: '',
    },
  ];

  const ws = XLSX.utils.json_to_sheet(sampleRows, { header: [...ANALYSIS_BULK_HEADERS] });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Rate Analysis Bulk');
  XLSX.writeFile(wb, `FitOutRate_Bulk_Analysis_Template.${format}`, { bookType: format });
}

export interface BulkAnalysisParsedItem {
  record: RateAnalysisRecord;
  isDuplicate: boolean;
  duplicateReason?: string;
}

export interface BulkAnalysisParseResult {
  items: BulkAnalysisParsedItem[];
  duplicateCount: number;
  linkedRowCount: number;
  warnings: string[];
}

function pickCell(row: Record<string, string | number>, aliases: string[]): string | number {
  const keys = Object.keys(row);
  for (const alias of aliases) {
    const normAlias = alias.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const found = keys.find((k) => k.toLowerCase().replace(/[^a-z0-9]+/g, '') === normAlias);
    if (found !== undefined) return row[found];
  }
  return '';
}

function normalizeResourceType(raw: unknown): ResourceType {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val.startsWith('lab')) return 'labour';
  if (val.startsWith('eq') || val.startsWith('plant') || val.startsWith('mach')) return 'equipment';
  if (val.startsWith('oth') || val.startsWith('misc')) return 'other';
  return 'material';
}

function normalizeStatus(raw: unknown): RateAnalysisRecord['status'] {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'completed' || val === 'final' || val === 'approved') return 'Completed';
  if (val === 'archived') return 'Archived';
  return 'Draft';
}

export function parseBulkAnalysesFromSpreadsheet(
  parsed: ParsedSpreadsheet,
  ctx: {
    existingAnalyses: RateAnalysisRecord[];
    materials: MaterialRecord[];
    labour: LabourRecord[];
    customColumns?: CustomColumnDefinition[];
    defaultPreparedBy?: string;
  }
): BulkAnalysisParseResult {
  const matByCode = new Map(
    ctx.materials.map((m) => [m.materialCode.trim().toLowerCase(), m])
  );
  const labByCode = new Map(
    ctx.labour.map((l) => [l.labourCode.trim().toLowerCase(), l])
  );
  const existingCodeSet = new Set(
    ctx.existingAnalyses.map((a) => a.analysisCode.trim().toLowerCase()).filter(Boolean)
  );
  const existingItemSet = new Set(
    ctx.existingAnalyses
      .map((a) => `${normalizeText(a.itemDescription)}::${normalizeText(a.unit)}::${normalizeText(a.projectName || '')}`)
      .filter((k) => !k.startsWith('::'))
  );

  const usedCodes = ctx.existingAnalyses.map((a) => a.analysisCode);
  const warnings: string[] = [];
  let linkedRowCount = 0;

  interface GroupBucket {
    rawCode: string;
    itemDescription: string;
    specification: string;
    projectName: string;
    projectLocation: string;
    unit: string;
    analysisQuantity: number;
    revisionNumber: string;
    status: RateAnalysisRecord['status'];
    preparedBy: string;
    analysisDate: string;
    overheadPct: number;
    profitPct: number;
    remarks: string;
    rows: AnalysisRow[];
  }

  const groupMap = new Map<string, GroupBucket>();

  parsed.rows.forEach((rawRow, idx) => {
    const rowNum = idx + 2;
    const rawCode = String(
      pickCell(rawRow, ['Analysis Code', 'RA Code', 'RA ID', 'Rate Analysis ID', 'Item Code'])
    ).trim();
    const itemDesc = String(
      pickCell(rawRow, ['Item Description', 'Analysis Name', 'Work Item', 'Item'])
    ).trim();
    const resDesc = String(
      pickCell(rawRow, ['Resource Description', 'Line Description', 'Material / Labour', 'Component', 'Resource Name'])
    ).trim();

    if (!itemDesc && !rawCode) {
      warnings.push(`Row ${rowNum}: skipped — missing Analysis Code and Item Description.`);
      return;
    }
    if (!resDesc) {
      warnings.push(`Row ${rowNum}: skipped — missing Resource Description.`);
      return;
    }

    const groupKey = rawCode
      ? `code::${rawCode.toLowerCase()}`
      : `desc::${normalizeText(itemDesc)}`;

    const itemUnit = String(pickCell(rawRow, ['Item Unit', 'Output Unit', 'Analysis Unit'])).trim() || 'Sft';
    const qtyRaw = toNumeric(pickCell(rawRow, ['Quantity', 'Qty', 'Consumption']), 0);
    const rateRaw = toNumeric(pickCell(rawRow, ['Rate', 'Unit Rate', 'Base Rate']), 0);
    const gstRaw = toNumeric(pickCell(rawRow, ['GST %', 'GST', 'Tax %']), 0);
    const libCode = String(
      pickCell(rawRow, ['Library Code', 'Material Code', 'Labour Code', 'Ref Code'])
    ).trim();
    const resType = normalizeResourceType(pickCell(rawRow, ['Resource Type', 'Type', 'Category']));
    const resSpec = String(pickCell(rawRow, ['Resource Specification', 'Resource Spec', 'Line Spec'])).trim();
    const resUnit = String(pickCell(rawRow, ['Resource Unit', 'Line Unit', 'Unit'])).trim() || itemUnit;

    if (!groupMap.has(groupKey)) {
      const analysisQty = Math.max(
        0.0001,
        toNumeric(pickCell(rawRow, ['Analysis Qty', 'Output Qty', 'Base Qty']), 1) || 1
      );
      const ovh = Math.max(0, toNumeric(pickCell(rawRow, ['Overhead %', 'OH %', 'OH&P %', 'Overhead']), 0));
      const prof = Math.max(0, toNumeric(pickCell(rawRow, ['Profit %', 'Profit']), 0));
      groupMap.set(groupKey, {
        rawCode,
        itemDescription: itemDesc || rawCode,
        specification: String(pickCell(rawRow, ['Item Specification', 'Specification', 'Spec'])).trim(),
        projectName: String(pickCell(rawRow, ['Project Name', 'Project'])).trim(),
        projectLocation: String(pickCell(rawRow, ['Location', 'Project Location', 'Area'])).trim(),
        unit: itemUnit,
        analysisQuantity: analysisQty,
        revisionNumber: String(pickCell(rawRow, ['Revision', 'Rev'])).trim() || 'R0',
        status: normalizeStatus(pickCell(rawRow, ['Status'])),
        preparedBy:
          String(pickCell(rawRow, ['Prepared By', 'Author'])).trim() ||
          ctx.defaultPreparedBy ||
          'Aravinth',
        analysisDate: String(pickCell(rawRow, ['Analysis Date', 'Date'])).trim() || todayIsoDate(),
        overheadPct: ovh,
        profitPct: prof,
        remarks: String(pickCell(rawRow, ['Remarks', 'Notes'])).trim(),
        rows: [],
      });
    }

    const bucket = groupMap.get(groupKey)!;
    const libCodeKey = libCode.toLowerCase();
    const matchedMat = resType === 'material' && libCodeKey ? matByCode.get(libCodeKey) : undefined;
    const matchedLab = resType === 'labour' && libCodeKey ? labByCode.get(libCodeKey) : undefined;

    let linkedLibraryId: string | undefined;
    let linkedLibraryCode: string | undefined = libCode || undefined;
    let libraryRateAtLink: number | undefined;
    let effectiveRate = Math.max(0, rateRaw);
    let effectiveGst = Math.max(0, Math.min(100, gstRaw));

    if (matchedMat) {
      linkedLibraryId = matchedMat.id;
      linkedLibraryCode = matchedMat.materialCode;
      libraryRateAtLink = matchedMat.baseRate;
      if (effectiveRate === 0) effectiveRate = matchedMat.baseRate;
      if (effectiveGst === 0) effectiveGst = matchedMat.gstPercent;
      linkedRowCount++;
    } else if (matchedLab) {
      linkedLibraryId = matchedLab.id;
      linkedLibraryCode = matchedLab.labourCode;
      libraryRateAtLink = matchedLab.baseRate;
      if (effectiveRate === 0) effectiveRate = matchedLab.baseRate;
      linkedRowCount++;
    }

    if (qtyRaw <= 0) {
      warnings.push(`Row ${rowNum} (${resDesc}): quantity is 0 — please verify after import.`);
    }

    const rowCustomFields: Record<string, string | number> = {};
    if (resType === 'material') {
      const matWastage = matchedMat
        ? getMaterialDefaultWastage(matchedMat, ctx.customColumns || [])
        : null;
      rowCustomFields[getAnalysisWastageColId(ctx.customColumns || [])] =
        matWastage !== null ? matWastage : DEFAULT_MATERIAL_WASTAGE_PCT;
    }

    const rowObj: AnalysisRow = {
      id: generateUid('row'),
      resourceType: resType,
      description: matchedMat ? matchedMat.name : matchedLab ? matchedLab.description : resDesc,
      specification: matchedMat
        ? matchedMat.specification
        : matchedLab
          ? `${matchedLab.trade} (${matchedLab.rateBasis})`
          : resSpec,
      unit: matchedMat ? matchedMat.unit : matchedLab ? matchedLab.unit : resUnit,
      quantity: Math.max(0, qtyRaw),
      rate: effectiveRate,
      customFields: rowCustomFields,
    };
    if (matchedMat) rowObj.brand = matchedMat.brand || '';
    if (linkedLibraryId !== undefined) rowObj.linkedLibraryId = linkedLibraryId;
    if (linkedLibraryCode !== undefined) rowObj.linkedLibraryCode = linkedLibraryCode;
    if (libraryRateAtLink !== undefined) rowObj.libraryRateAtLink = libraryRateAtLink;
    if (resType === 'material') rowObj.gstPercent = effectiveGst;

    bucket.rows.push(rowObj);
  });

  const now = nowIso();
  const items: BulkAnalysisParsedItem[] = [];
  let duplicateCount = 0;

  for (const bucket of groupMap.values()) {
    const codeMatch = bucket.rawCode && existingCodeSet.has(bucket.rawCode.toLowerCase());
    const itemKey = `${normalizeText(bucket.itemDescription)}::${normalizeText(bucket.unit)}::${normalizeText(bucket.projectName || '')}`;
    const itemMatch = Boolean(bucket.itemDescription) && existingItemSet.has(itemKey);
    const isDuplicate = Boolean(codeMatch || itemMatch);
    if (isDuplicate) duplicateCount++;

    const assignedCode =
      bucket.rawCode && !usedCodes.some((c) => c.toLowerCase() === bucket.rawCode.toLowerCase())
        ? bucket.rawCode
        : generateNextCode(usedCodes, 'RA');
    usedCodes.push(assignedCode);

    const markups: MarkupRule[] = [
      {
        id: 'mk_transport',
        label: 'Transportation & Handling',
        kind: 'transport',
        enabled: true,
        basis: 'pct_material',
        value: 3,
        order: 1,
      },
    ];
    if (bucket.overheadPct > 0) {
      markups.push({
        id: 'mk_overhead',
        label: `Overhead (${bucket.overheadPct}%)`,
        kind: 'overhead',
        enabled: true,
        basis: 'pct_direct_cost',
        value: bucket.overheadPct,
        order: 2,
      });
    }
    if (bucket.profitPct > 0) {
      markups.push({
        id: 'mk_profit',
        label: `Profit (${bucket.profitPct}%)`,
        kind: 'profit',
        enabled: true,
        basis: 'pct_running_total',
        value: bucket.profitPct,
        order: 3,
      });
    }

    const record: RateAnalysisRecord = {
      id: generateUid('ra'),
      analysisCode: assignedCode,
      itemDescription: bucket.itemDescription,
      specification: bucket.specification,
      projectName: bucket.projectName,
      projectLocation: bucket.projectLocation,
      unit: bucket.unit,
      analysisQuantity: bucket.analysisQuantity,
      analysisDate: bucket.analysisDate,
      revisionNumber: bucket.revisionNumber,
      preparedBy: bucket.preparedBy,
      status: bucket.status,
      remarks: bucket.remarks,
      rows: bucket.rows,
      markups,
      revisions: [],
      createdAt: now,
      updatedAt: now,
    };

    items.push({
      record,
      isDuplicate,
      duplicateReason: codeMatch
        ? `Analysis Code ${bucket.rawCode} already exists`
        : itemMatch
          ? 'Same item description, unit & project already exists'
          : undefined,
    });
  }

  return { items, duplicateCount, linkedRowCount, warnings };
}
