import {
  AnalysisRow,
  CalculatedMarkup,
  CalculatedRow,
  CalculationResult,
  CustomColumnDefinition,
  LabourRecord,
  MarkupRule,
  MaterialRecord,
  RateAnalysisRecord,
} from '../types';
import { toNumeric } from './formatters';

export const DEFAULT_MARKUP_RULES: MarkupRule[] = [
  {
    id: 'mk_wastage',
    label: 'Material Wastage',
    kind: 'wastage',
    enabled: false,
    basis: 'pct_material',
    value: 5,
    order: 1,
  },
  {
    id: 'mk_transport',
    label: 'Transportation & Handling',
    kind: 'transport',
    enabled: true,
    basis: 'pct_material',
    value: 3,
    order: 2,
  },
  {
    id: 'mk_overhead',
    label: 'Overheads',
    kind: 'overhead',
    enabled: true,
    basis: 'pct_direct_cost',
    value: 15,
    order: 3,
  },
  {
    id: 'mk_profit',
    label: 'Contractor Profit',
    kind: 'profit',
    enabled: false,
    basis: 'pct_running_total',
    value: 10,
    order: 4,
  },
  {
    id: 'mk_tax',
    label: 'Applicable Tax (GST / VAT)',
    kind: 'tax',
    enabled: false,
    basis: 'pct_running_total',
    value: 18,
    order: 5,
  },
];

/**
 * Ensures a Transport 3% markup rule exists and is enabled by default.
 * Upgrades untouched legacy disabled 2% defaults to enabled 3%.
 */
export function ensureDefaultTransportMarkup(markups: MarkupRule[]): {
  markups: MarkupRule[];
  changed: boolean;
} {
  const list = (markups || []).map((m) => ({ ...m }));
  const existingIdx = list.findIndex(
    (m) => m.kind === 'transport' || m.id === 'mk_transport' || /transport/i.test(m.label)
  );

  if (existingIdx !== -1) {
    const existing = list[existingIdx];
    const isLegacyDefault = !existing.enabled && (existing.value === 2 || existing.value === 0);
    if (isLegacyDefault) {
      list[existingIdx] = {
        ...existing,
        enabled: true,
        value: 3,
        basis: existing.basis || 'pct_material',
      };
      return { markups: list, changed: true };
    }
    return { markups: list, changed: false };
  }

  const transportRule: MarkupRule = {
    id: 'mk_transport',
    label: 'Transportation & Handling',
    kind: 'transport',
    enabled: true,
    basis: 'pct_material',
    value: 3,
    order: 1,
  };

  // Insert right before overhead/profit/tax rules when present
  const insertAt = list.findIndex(
    (m) => m.kind === 'overhead' || m.kind === 'profit' || m.kind === 'tax'
  );
  if (insertAt === -1) {
    list.push(transportRule);
  } else {
    list.splice(insertAt, 0, transportRule);
  }
  const reordered = list.map((m, idx) => ({ ...m, order: idx + 1 }));
  return { markups: reordered, changed: true };
}

/**
 * Resolves the analysis-scoped custom column ID used for row-level Wastage %.
 */
export function getAnalysisWastageColId(customColumns: CustomColumnDefinition[]): string {
  const exact = customColumns.find((c) => c.scope === 'analysis' && c.id === 'cc_ra_wastage_pct');
  if (exact) return exact.id;
  const matched = customColumns.find(
    (c) =>
      c.scope === 'analysis' &&
      c.calcRule === 'multiply_qty_percent' &&
      /wastage|waste/i.test(c.name)
  );
  return matched ? matched.id : 'cc_ra_wastage_pct';
}

/**
 * Resolves an optional analysis-scoped custom column ID used for Make / Brand.
 */
export function getAnalysisMakeColId(customColumns: CustomColumnDefinition[]): string | null {
  const matched = customColumns.find(
    (c) => c.scope === 'analysis' && /\b(make|brand)\b/i.test(c.name)
  );
  return matched ? matched.id : null;
}

export const DEFAULT_MATERIAL_WASTAGE_PCT = 5;

/**
 * Reads default Typical Wastage % from a Material Library record.
 */
export function getMaterialDefaultWastage(
  material: MaterialRecord,
  customColumns: CustomColumnDefinition[]
): number | null {
  const fields = material.customFields || {};
  if (fields.cc_mat_wastage !== undefined && fields.cc_mat_wastage !== '') {
    const num = toNumeric(fields.cc_mat_wastage, Number.NaN);
    if (Number.isFinite(num)) return num;
  }
  const wastageCol = customColumns.find(
    (c) => c.scope === 'material' && /wastage|waste/i.test(c.name)
  );
  if (wastageCol && fields[wastageCol.id] !== undefined && fields[wastageCol.id] !== '') {
    const num = toNumeric(fields[wastageCol.id], Number.NaN);
    if (Number.isFinite(num)) return num;
  }
  return null;
}

function safeRound(value: number, precision = 6): number {
  const factor = Math.pow(10, precision);
  return Math.round((Number.isFinite(value) ? value : 0) * factor) / factor;
}

/**
 * Computes a single row's effective quantity, base amount (Qty × Rate),
 * and any explicit calculation adjustments from analysis-scoped custom columns.
 */
export function calculateRow(
  row: AnalysisRow,
  analysisCustomColumns: CustomColumnDefinition[]
): CalculatedRow {
  const rawQty = Number.isFinite(row.quantity) ? row.quantity : 0;
  const rawRate = Number.isFinite(row.rate) ? row.rate : 0;

  let effectiveQuantity = rawQty;

  // Step 1: apply quantity multipliers first (e.g., Wastage % applied to quantity)
  for (const col of analysisCustomColumns) {
    if (col.scope !== 'analysis' || col.calcRule !== 'multiply_qty_percent') continue;
    const pct = toNumeric(row.customFields?.[col.id], 0);
    if (pct !== 0) {
      effectiveQuantity = effectiveQuantity * (1 + pct / 100);
    }
  }

  const baseAmount = safeRound(effectiveQuantity * rawRate);

  // Step 2: apply row-level fixed/percentage adjustments explicitly
  let customAdjustment = 0;
  for (const col of analysisCustomColumns) {
    if (col.scope !== 'analysis') continue;
    if (!col.calcRule || col.calcRule === 'informational' || col.calcRule === 'multiply_qty_percent') {
      continue;
    }
    const val = toNumeric(row.customFields?.[col.id], 0);
    if (val === 0) continue;

    if (col.calcRule === 'add_fixed_to_row') {
      customAdjustment += val;
    } else if (col.calcRule === 'add_percent_to_row') {
      customAdjustment += baseAmount * (val / 100);
    } else if (col.calcRule === 'subtract_percent_from_row') {
      customAdjustment -= baseAmount * (val / 100);
    }
  }

  customAdjustment = safeRound(customAdjustment);
  const rowTotal = safeRound(baseAmount + customAdjustment);

  return {
    row,
    effectiveQuantity: safeRound(effectiveQuantity),
    baseAmount,
    customAdjustment,
    rowTotal,
  };
}

/**
 * Pure, deterministic QS calculation engine.
 * Order of percentage-based markups is strictly governed by `rule.order`.
 */
export function calculateAnalysis(
  analysis: Pick<RateAnalysisRecord, 'rows' | 'markups' | 'analysisQuantity'>,
  allCustomColumns: CustomColumnDefinition[] = []
): CalculationResult {
  const analysisCustomColumns = allCustomColumns.filter((c) => c.scope === 'analysis');
  const calculatedRows = (analysis.rows || []).map((row) =>
    calculateRow(row, analysisCustomColumns)
  );

  let materialSubtotal = 0;
  let labourSubtotal = 0;
  let equipmentSubtotal = 0;
  let otherSubtotal = 0;
  let hasNegativeWarning = false;

  for (const cr of calculatedRows) {
    if (cr.row.quantity < 0 || cr.row.rate < 0 || cr.rowTotal < 0) {
      hasNegativeWarning = true;
    }
    switch (cr.row.resourceType) {
      case 'material':
        materialSubtotal += cr.rowTotal;
        break;
      case 'labour':
        labourSubtotal += cr.rowTotal;
        break;
      case 'equipment':
        equipmentSubtotal += cr.rowTotal;
        break;
      default:
        otherSubtotal += cr.rowTotal;
        break;
    }
  }

  materialSubtotal = safeRound(materialSubtotal);
  labourSubtotal = safeRound(labourSubtotal);
  equipmentSubtotal = safeRound(equipmentSubtotal);
  otherSubtotal = safeRound(otherSubtotal);

  const directCost = safeRound(
    materialSubtotal + labourSubtotal + equipmentSubtotal + otherSubtotal
  );

  const orderedMarkups = [...(analysis.markups || [])].sort((a, b) => a.order - b.order);

  let runningTotal = directCost;
  let totalAdditions = 0;
  let totalDeductions = 0;
  let overheadTotal = 0;
  let profitTotal = 0;
  let taxTotal = 0;
  let otherAdditionsTotal = 0;

  const calculatedMarkups: CalculatedMarkup[] = orderedMarkups.map((rule) => {
    let baseAmount = 0;
    switch (rule.basis) {
      case 'fixed':
        baseAmount = 1;
        break;
      case 'pct_material':
        baseAmount = materialSubtotal;
        break;
      case 'pct_labour':
        baseAmount = labourSubtotal;
        break;
      case 'pct_equipment':
        baseAmount = equipmentSubtotal;
        break;
      case 'pct_other':
        baseAmount = otherSubtotal;
        break;
      case 'pct_direct_cost':
        baseAmount = directCost;
        break;
      case 'pct_running_total':
        baseAmount = runningTotal;
        break;
    }

    let calculatedAmount = 0;
    if (rule.enabled) {
      if (rule.value < 0) hasNegativeWarning = true;
      const raw =
        rule.basis === 'fixed' ? rule.value : baseAmount * (rule.value / 100);
      calculatedAmount = safeRound(rule.kind === 'deduction' ? -Math.abs(raw) : raw);
      runningTotal = safeRound(runningTotal + calculatedAmount);

      if (calculatedAmount >= 0) {
        totalAdditions = safeRound(totalAdditions + calculatedAmount);
      } else {
        totalDeductions = safeRound(totalDeductions + Math.abs(calculatedAmount));
      }

      if (rule.kind === 'overhead') overheadTotal = safeRound(overheadTotal + calculatedAmount);
      else if (rule.kind === 'profit') profitTotal = safeRound(profitTotal + calculatedAmount);
      else if (rule.kind === 'tax') taxTotal = safeRound(taxTotal + calculatedAmount);
      else otherAdditionsTotal = safeRound(otherAdditionsTotal + calculatedAmount);
    }

    return {
      rule,
      baseAmount: safeRound(baseAmount),
      calculatedAmount,
      runningTotalAfter: runningTotal,
    };
  });

  const grandTotal = runningTotal;
  const safeAnalysisQty =
    Number.isFinite(analysis.analysisQuantity) && analysis.analysisQuantity > 0
      ? analysis.analysisQuantity
      : 1;

  if (analysis.analysisQuantity <= 0) {
    hasNegativeWarning = true;
  }

  const finalUnitRate = safeRound(grandTotal / safeAnalysisQty);

  return {
    calculatedRows,
    materialSubtotal,
    labourSubtotal,
    equipmentSubtotal,
    otherSubtotal,
    directCost,
    calculatedMarkups,
    totalAdditions,
    totalDeductions,
    overheadTotal,
    profitTotal,
    taxTotal,
    otherAdditionsTotal,
    grandTotal,
    analysisQuantity: safeAnalysisQty,
    finalUnitRate,
    hasNegativeWarning,
  };
}

export interface StaleRowInfo {
  rowId: string;
  rowDescription: string;
  resourceType: 'material' | 'labour';
  libraryId: string;
  libraryCode?: string;
  currentAppliedRate: number;
  latestLibraryRate: number;
  difference: number;
}

/**
 * Checks whether any linked row inside an analysis has an outdated rate compared
 * with the current Material or Labour library WITHOUT modifying the analysis.
 */
export function findStaleRows(
  analysis: RateAnalysisRecord,
  materials: MaterialRecord[],
  labour: LabourRecord[]
): StaleRowInfo[] {
  const matMap = new Map(materials.map((m) => [m.id, m]));
  const matByCode = new Map(
    materials.map((m) => [m.materialCode.trim().toLowerCase(), m])
  );
  const labMap = new Map(labour.map((l) => [l.id, l]));
  const labByCode = new Map(
    labour.map((l) => [l.labourCode.trim().toLowerCase(), l])
  );
  const stale: StaleRowInfo[] = [];

  for (const row of analysis.rows) {
    const codeKey = (row.linkedLibraryCode || '').trim().toLowerCase();
    if (!row.linkedLibraryId && !codeKey) continue;
    if (row.resourceType === 'material') {
      const m =
        (row.linkedLibraryId ? matMap.get(row.linkedLibraryId) : undefined) ||
        (codeKey ? matByCode.get(codeKey) : undefined);
      if (m && Math.abs(m.baseRate - row.rate) > 0.0001) {
        stale.push({
          rowId: row.id,
          rowDescription: row.description,
          resourceType: 'material',
          libraryId: m.id,
          libraryCode: m.materialCode,
          currentAppliedRate: row.rate,
          latestLibraryRate: m.baseRate,
          difference: safeRound(m.baseRate - row.rate, 4),
        });
      }
    } else if (row.resourceType === 'labour') {
      const l =
        (row.linkedLibraryId ? labMap.get(row.linkedLibraryId) : undefined) ||
        (codeKey ? labByCode.get(codeKey) : undefined);
      if (l && Math.abs(l.baseRate - row.rate) > 0.0001) {
        stale.push({
          rowId: row.id,
          rowDescription: row.description,
          resourceType: 'labour',
          libraryId: l.id,
          libraryCode: l.labourCode,
          currentAppliedRate: row.rate,
          latestLibraryRate: l.baseRate,
          difference: safeRound(l.baseRate - row.rate, 4),
        });
      }
    }
  }
  return stale;
}

export interface LibrarySyncResult {
  analyses: RateAnalysisRecord[];
  changedAnalyses: RateAnalysisRecord[];
  updatedRowCount: number;
}

function applyMaterialToRow(
  row: AnalysisRow,
  mat: MaterialRecord,
  customColumns: CustomColumnDefinition[],
  options?: { prevCode?: string; syncWastage?: boolean; syncRate?: boolean }
): { row: AnalysisRow; changed: boolean } {
  if (row.resourceType !== 'material') return { row, changed: false };
  const rowCode = (row.linkedLibraryCode || '').trim().toLowerCase();
  const matCode = mat.materialCode.trim().toLowerCase();
  const prevCode = (options?.prevCode || '').trim().toLowerCase();

  const matches =
    (row.linkedLibraryId && row.linkedLibraryId === mat.id) ||
    (rowCode && (rowCode === matCode || (prevCode && rowCode === prevCode)));

  if (!matches) return { row, changed: false };

  const wastageColId = getAnalysisWastageColId(customColumns);
  const makeColId = getAnalysisMakeColId(customColumns);
  const matWastage = getMaterialDefaultWastage(mat, customColumns);
  const currentRowWastage = row.customFields?.[wastageColId];
  const syncWastage = options?.syncWastage !== false;
  const syncRate = options?.syncRate !== false;
  const matBrand = mat.brand || '';

  let changed = false;
  const nextRow: AnalysisRow = { ...row };
  let nextCustomFields: Record<string, string | number> | null = null;

  const ensureCustomFields = () => {
    if (!nextCustomFields) {
      nextCustomFields = { ...(row.customFields || {}) };
    }
    return nextCustomFields;
  };

  if (nextRow.linkedLibraryId !== mat.id) {
    nextRow.linkedLibraryId = mat.id;
    changed = true;
  }
  if (nextRow.linkedLibraryCode !== mat.materialCode) {
    nextRow.linkedLibraryCode = mat.materialCode;
    changed = true;
  }
  if (nextRow.description !== mat.name) {
    nextRow.description = mat.name;
    changed = true;
  }
  if (nextRow.specification !== mat.specification) {
    nextRow.specification = mat.specification;
    changed = true;
  }
  if ((nextRow.brand || '') !== matBrand) {
    nextRow.brand = matBrand;
    changed = true;
  }
  if (nextRow.unit !== mat.unit) {
    nextRow.unit = mat.unit;
    changed = true;
  }
  if (syncRate && Math.abs(nextRow.rate - mat.baseRate) > 0.0001) {
    nextRow.rate = mat.baseRate;
    changed = true;
  }
  if (
    syncRate &&
    (nextRow.libraryRateAtLink === undefined || Math.abs(nextRow.libraryRateAtLink - mat.baseRate) > 0.0001)
  ) {
    nextRow.libraryRateAtLink = mat.baseRate;
    changed = true;
  }
  if ((nextRow.gstPercent ?? 0) !== mat.gstPercent) {
    nextRow.gstPercent = mat.gstPercent;
    changed = true;
  }

  const shouldSyncWastage =
    matWastage !== null &&
    (syncWastage || currentRowWastage === undefined || currentRowWastage === '');
  if (shouldSyncWastage) {
    const curNum = toNumeric(currentRowWastage, Number.NaN);
    if (!Number.isFinite(curNum) || Math.abs(curNum - matWastage) > 0.0001) {
      ensureCustomFields()[wastageColId] = matWastage;
      changed = true;
    }
  }

  if (makeColId && String(row.customFields?.[makeColId] ?? '') !== matBrand) {
    ensureCustomFields()[makeColId] = matBrand;
    changed = true;
  }

  if (nextCustomFields) {
    nextRow.customFields = nextCustomFields;
  }

  return { row: changed ? nextRow : row, changed };
}

function applyLabourToRow(
  row: AnalysisRow,
  lab: LabourRecord,
  options?: { prevCode?: string; prevTrade?: string; prevRateBasis?: string; syncRate?: boolean }
): { row: AnalysisRow; changed: boolean } {
  if (row.resourceType !== 'labour') return { row, changed: false };
  const rowCode = (row.linkedLibraryCode || '').trim().toLowerCase();
  const labCode = lab.labourCode.trim().toLowerCase();
  const prevCode = (options?.prevCode || '').trim().toLowerCase();
  const syncRate = options?.syncRate !== false;

  const matches =
    (row.linkedLibraryId && row.linkedLibraryId === lab.id) ||
    (rowCode && (rowCode === labCode || (prevCode && rowCode === prevCode)));

  if (!matches) return { row, changed: false };

  let changed = false;
  const nextRow: AnalysisRow = { ...row };

  if (nextRow.linkedLibraryId !== lab.id) {
    nextRow.linkedLibraryId = lab.id;
    changed = true;
  }
  if (nextRow.linkedLibraryCode !== lab.labourCode) {
    nextRow.linkedLibraryCode = lab.labourCode;
    changed = true;
  }
  if (nextRow.description !== lab.description) {
    nextRow.description = lab.description;
    changed = true;
  }
  const autoSpec = `${lab.trade} (${lab.rateBasis})`;
  if (nextRow.specification !== autoSpec) {
    nextRow.specification = autoSpec;
    changed = true;
  }
  if (nextRow.unit !== lab.unit) {
    nextRow.unit = lab.unit;
    changed = true;
  }
  if (syncRate && Math.abs(nextRow.rate - lab.baseRate) > 0.0001) {
    nextRow.rate = lab.baseRate;
    changed = true;
  }
  if (
    syncRate &&
    (nextRow.libraryRateAtLink === undefined || Math.abs(nextRow.libraryRateAtLink - lab.baseRate) > 0.0001)
  ) {
    nextRow.libraryRateAtLink = lab.baseRate;
    changed = true;
  }

  return { row: changed ? nextRow : row, changed };
}

/**
 * Propagates edits to a single Material Library record to all linked Rate Analyses.
 */
export function syncAnalysesWithMaterial(
  analyses: RateAnalysisRecord[],
  mat: MaterialRecord,
  customColumns: CustomColumnDefinition[] = [],
  options?: { prevCode?: string; syncWastage?: boolean; syncRate?: boolean; timestamp?: string }
): LibrarySyncResult {
  const changedAnalyses: RateAnalysisRecord[] = [];
  let updatedRowCount = 0;

  const nextAnalyses = analyses.map((analysis) => {
    let analysisChanged = false;
    const nextRows = (analysis.rows || []).map((row) => {
      const res = applyMaterialToRow(row, mat, customColumns, options);
      if (res.changed) {
        analysisChanged = true;
        updatedRowCount++;
      }
      return res.row;
    });
    if (!analysisChanged) return analysis;
    const updated: RateAnalysisRecord = {
      ...analysis,
      rows: nextRows,
      updatedAt: options?.timestamp || new Date().toISOString(),
    };
    changedAnalyses.push(updated);
    return updated;
  });

  return { analyses: nextAnalyses, changedAnalyses, updatedRowCount };
}

/**
 * Propagates edits to a single Labour Library record to all linked Rate Analyses.
 */
export function syncAnalysesWithLabour(
  analyses: RateAnalysisRecord[],
  lab: LabourRecord,
  options?: { prevCode?: string; prevTrade?: string; prevRateBasis?: string; syncRate?: boolean; timestamp?: string }
): LibrarySyncResult {
  const changedAnalyses: RateAnalysisRecord[] = [];
  let updatedRowCount = 0;

  const nextAnalyses = analyses.map((analysis) => {
    let analysisChanged = false;
    const nextRows = (analysis.rows || []).map((row) => {
      const res = applyLabourToRow(row, lab, options);
      if (res.changed) {
        analysisChanged = true;
        updatedRowCount++;
      }
      return res.row;
    });
    if (!analysisChanged) return analysis;
    const updated: RateAnalysisRecord = {
      ...analysis,
      rows: nextRows,
      updatedAt: options?.timestamp || new Date().toISOString(),
    };
    changedAnalyses.push(updated);
    return updated;
  });

  return { analyses: nextAnalyses, changedAnalyses, updatedRowCount };
}

/**
 * Synchronizes all linked Material and Labour rows across Rate Analyses against the latest libraries.
 */
export function syncAnalysesWithLibraries(
  analyses: RateAnalysisRecord[],
  materials: MaterialRecord[],
  labour: LabourRecord[],
  customColumns: CustomColumnDefinition[] = [],
  options?: { syncWastage?: boolean; syncRate?: boolean; timestamp?: string }
): LibrarySyncResult {
  const matById = new Map(materials.map((m) => [m.id, m]));
  const matByCode = new Map(
    materials
      .filter((m) => m.materialCode.trim())
      .map((m) => [m.materialCode.trim().toLowerCase(), m])
  );
  const labById = new Map(labour.map((l) => [l.id, l]));
  const labByCode = new Map(
    labour
      .filter((l) => l.labourCode.trim())
      .map((l) => [l.labourCode.trim().toLowerCase(), l])
  );

  const changedAnalyses: RateAnalysisRecord[] = [];
  let updatedRowCount = 0;

  const nextAnalyses = analyses.map((analysis) => {
    let analysisChanged = false;
    const nextRows = (analysis.rows || []).map((row) => {
      if (row.resourceType === 'material') {
        const mat =
          (row.linkedLibraryId ? matById.get(row.linkedLibraryId) : undefined) ||
          (row.linkedLibraryCode
            ? matByCode.get(row.linkedLibraryCode.trim().toLowerCase())
            : undefined);
        if (!mat) return row;
        const res = applyMaterialToRow(row, mat, customColumns, {
          syncWastage: options?.syncWastage,
          syncRate: options?.syncRate,
        });
        if (res.changed) {
          analysisChanged = true;
          updatedRowCount++;
        }
        return res.row;
      }
      if (row.resourceType === 'labour') {
        const lab =
          (row.linkedLibraryId ? labById.get(row.linkedLibraryId) : undefined) ||
          (row.linkedLibraryCode
            ? labByCode.get(row.linkedLibraryCode.trim().toLowerCase())
            : undefined);
        if (!lab) return row;
        const res = applyLabourToRow(row, lab, { syncRate: options?.syncRate });
        if (res.changed) {
          analysisChanged = true;
          updatedRowCount++;
        }
        return res.row;
      }
      return row;
    });
    if (!analysisChanged) return analysis;
    const updated: RateAnalysisRecord = {
      ...analysis,
      rows: nextRows,
      updatedAt: options?.timestamp || new Date().toISOString(),
    };
    changedAnalyses.push(updated);
    return updated;
  });

  return { analyses: nextAnalyses, changedAnalyses, updatedRowCount };
}

export function getBasisLabel(basis: MarkupRule['basis']): string {
  switch (basis) {
    case 'fixed':
      return 'Fixed Amount';
    case 'pct_material':
      return '% of Material Subtotal';
    case 'pct_labour':
      return '% of Labour Subtotal';
    case 'pct_equipment':
      return '% of Equipment Subtotal';
    case 'pct_other':
      return '% of Other Subtotal';
    case 'pct_direct_cost':
      return '% of Direct Cost';
    case 'pct_running_total':
      return '% of Preceding Total';
  }
}

export function getCalcRuleLabel(rule: CustomColumnDefinition['calcRule']): string {
  switch (rule) {
    case 'add_fixed_to_row':
      return 'Add fixed amount to row total';
    case 'add_percent_to_row':
      return 'Add % of row base amount';
    case 'subtract_percent_from_row':
      return 'Subtract % from row base amount';
    case 'multiply_qty_percent':
      return 'Add % to row quantity (e.g. wastage)';
    default:
      return 'Informational only (no cost impact)';
  }
}
