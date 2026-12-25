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
    enabled: false,
    basis: 'pct_material',
    value: 2,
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
  const labMap = new Map(labour.map((l) => [l.id, l]));
  const stale: StaleRowInfo[] = [];

  for (const row of analysis.rows) {
    if (!row.linkedLibraryId) continue;
    if (row.resourceType === 'material') {
      const m = matMap.get(row.linkedLibraryId);
      if (m && Math.abs(m.baseRate - row.rate) > 0.0001) {
        stale.push({
          rowId: row.id,
          rowDescription: row.description,
          resourceType: 'material',
          libraryId: m.id,
          currentAppliedRate: row.rate,
          latestLibraryRate: m.baseRate,
          difference: safeRound(m.baseRate - row.rate, 4),
        });
      }
    } else if (row.resourceType === 'labour') {
      const l = labMap.get(row.linkedLibraryId);
      if (l && Math.abs(l.baseRate - row.rate) > 0.0001) {
        stale.push({
          rowId: row.id,
          rowDescription: row.description,
          resourceType: 'labour',
          libraryId: l.id,
          currentAppliedRate: row.rate,
          latestLibraryRate: l.baseRate,
          difference: safeRound(l.baseRate - row.rate, 4),
        });
      }
    }
  }
  return stale;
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
