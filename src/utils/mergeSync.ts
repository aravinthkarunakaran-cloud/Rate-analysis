import type {
  AnalysisRevisionSnapshot,
  AnalysisRow,
  AppSettings,
  LabourRecord,
  MarkupRule,
  MaterialRecord,
  QuoteCustomFieldValue,
  QuoteRecord,
  RateAnalysisRecord,
  RateHistoryEntry,
} from '../types/index.ts';

function stableNormalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((v) => stableNormalize(v));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        out[key] = stableNormalize(v);
      }
    }
    return out;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return 0;
  return value;
}

export function areValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    if (!Number.isFinite(a) && !Number.isFinite(b)) return true;
    return Math.abs(a - b) < 1e-9;
  }
  if (a == null || b == null) return a === b;
  if (typeof a !== typeof b) return false;
  return JSON.stringify(stableNormalize(a)) === JSON.stringify(stableNormalize(b));
}

function cloneDeep<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function stripAnalysisMeta(a: RateAnalysisRecord): Omit<RateAnalysisRecord, 'createdAt' | 'updatedAt'> {
  const { createdAt: _c, updatedAt: _u, ...rest } = a;
  void _c;
  void _u;
  return rest;
}

export function haveAnalysisContentsChanged(
  a: RateAnalysisRecord | null | undefined,
  b: RateAnalysisRecord | null | undefined
): boolean {
  if (!a && !b) return false;
  if (!a || !b) return true;
  return !areValuesEqual(stripAnalysisMeta(a), stripAnalysisMeta(b));
}

function mergeScalar<T>(base: T, local: T, remote: T): T {
  const localChanged = !areValuesEqual(local, base);
  const remoteChanged = !areValuesEqual(remote, base);
  if (localChanged && !remoteChanged) return local;
  if (!localChanged && remoteChanged) return remote;
  if (localChanged && remoteChanged) return local; // LWW favors current actor's explicit edit
  return remote;
}

function mergeStringNumberMap(
  base: Record<string, string | number> | undefined,
  local: Record<string, string | number> | undefined,
  remote: Record<string, string | number> | undefined
): Record<string, string | number> {
  const b = base || {};
  const l = local || {};
  const r = remote || {};
  const keys = new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)]);
  const out: Record<string, string | number> = {};

  for (const key of keys) {
    const inB = key in b;
    const inL = key in l;
    const inR = key in r;
    const localChanged = inL !== inB || (inL && inB && !areValuesEqual(l[key], b[key]));
    const remoteChanged = inR !== inB || (inR && inB && !areValuesEqual(r[key], b[key]));

    if (localChanged && !remoteChanged) {
      if (inL) out[key] = l[key];
    } else if (!localChanged && remoteChanged) {
      if (inR) out[key] = r[key];
    } else if (localChanged && remoteChanged) {
      if (inL) out[key] = l[key];
    } else if (inR) {
      out[key] = r[key];
    } else if (inL) {
      out[key] = l[key];
    }
  }
  return out;
}

function mergeRow(base: AnalysisRow, local: AnalysisRow, remote: AnalysisRow): AnalysisRow {
  return {
    id: local.id,
    resourceType: mergeScalar(base.resourceType, local.resourceType, remote.resourceType),
    linkedLibraryId: mergeScalar(base.linkedLibraryId, local.linkedLibraryId, remote.linkedLibraryId),
    linkedLibraryCode: mergeScalar(
      base.linkedLibraryCode,
      local.linkedLibraryCode,
      remote.linkedLibraryCode
    ),
    description: mergeScalar(base.description, local.description, remote.description),
    specification: mergeScalar(base.specification, local.specification, remote.specification),
    brand: mergeScalar(base.brand, local.brand, remote.brand),
    unit: mergeScalar(base.unit, local.unit, remote.unit),
    quantity: mergeScalar(base.quantity, local.quantity, remote.quantity),
    rate: mergeScalar(base.rate, local.rate, remote.rate),
    libraryRateAtLink: mergeScalar(
      base.libraryRateAtLink,
      local.libraryRateAtLink,
      remote.libraryRateAtLink
    ),
    gstPercent: mergeScalar(base.gstPercent, local.gstPercent, remote.gstPercent),
    customFields: mergeStringNumberMap(base.customFields, local.customFields, remote.customFields),
    remarks: mergeScalar(base.remarks, local.remarks, remote.remarks),
  };
}

function mergeMarkup(base: MarkupRule, local: MarkupRule, remote: MarkupRule): MarkupRule {
  return {
    id: local.id,
    label: mergeScalar(base.label, local.label, remote.label),
    kind: mergeScalar(base.kind, local.kind, remote.kind),
    enabled: mergeScalar(base.enabled, local.enabled, remote.enabled),
    basis: mergeScalar(base.basis, local.basis, remote.basis),
    value: mergeScalar(base.value, local.value, remote.value),
    order: mergeScalar(base.order, local.order, remote.order),
  };
}

function mergeById<T extends { id: string }>(
  baseList: T[],
  localList: T[],
  remoteList: T[],
  mergeItem: (b: T, l: T, r: T) => T
): T[] {
  const baseMap = new Map(baseList.map((i) => [i.id, i]));
  const localMap = new Map(localList.map((i) => [i.id, i]));
  const remoteMap = new Map(remoteList.map((i) => [i.id, i]));

  const localOrderChanged = !areValuesEqual(
    baseList.map((i) => i.id),
    localList.map((i) => i.id)
  );
  const orderedIds: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (id: string) => {
    if (!seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  };

  if (localOrderChanged) {
    localList.forEach((i) => pushUnique(i.id));
    remoteList.forEach((i) => pushUnique(i.id));
  } else {
    remoteList.forEach((i) => pushUnique(i.id));
    localList.forEach((i) => pushUnique(i.id));
  }

  const out: T[] = [];
  for (const id of orderedIds) {
    const b = baseMap.get(id);
    const l = localMap.get(id);
    const r = remoteMap.get(id);

    if (l && r) {
      out.push(b ? cloneDeep(mergeItem(b, l, r)) : cloneDeep(l));
    } else if (l && !r) {
      if (!b) {
        // Added locally
        out.push(cloneDeep(l));
      } else if (!areValuesEqual(l, b)) {
        // Deleted remotely, but edited locally -> keep local edit so work isn't lost
        out.push(cloneDeep(l));
      }
      // Otherwise deleted remotely and untouched locally -> honor remote delete
    } else if (!l && r) {
      if (!b) {
        // Added remotely
        out.push(cloneDeep(r));
      } else if (!areValuesEqual(r, b)) {
        // Deleted locally, but edited remotely -> keep remote edit so teammate's work isn't lost
        out.push(cloneDeep(r));
      }
      // Otherwise deleted locally and untouched remotely -> honor local delete
    }
  }
  return out;
}

function mergeRevisions(
  localRevs: AnalysisRevisionSnapshot[] = [],
  remoteRevs: AnalysisRevisionSnapshot[] = []
): AnalysisRevisionSnapshot[] {
  const map = new Map<string, AnalysisRevisionSnapshot>();
  remoteRevs.forEach((rev) => map.set(rev.id, rev));
  localRevs.forEach((rev) => {
    if (!map.has(rev.id)) map.set(rev.id, rev);
  });
  return Array.from(map.values())
    .sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''))
    .slice(0, 50);
}

function mergeRateHistory(
  localHist: RateHistoryEntry[] = [],
  remoteHist: RateHistoryEntry[] = []
): RateHistoryEntry[] {
  const map = new Map<string, RateHistoryEntry>();
  remoteHist.forEach((h) => map.set(h.id, h));
  localHist.forEach((h) => {
    if (!map.has(h.id)) map.set(h.id, h);
  });
  return Array.from(map.values())
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .slice(0, 100);
}

/**
 * 3-way conflict-free merge for RateAnalysisRecord.
 * Preserves concurrent edits from multiple users on different fields, rows, or markups.
 */
export function mergeRateAnalysis(
  base: RateAnalysisRecord | null | undefined,
  local: RateAnalysisRecord,
  remote: RateAnalysisRecord
): RateAnalysisRecord {
  if (!base) {
    // Without a base snapshot, still union additions from remote rows/markups/revisions
    const localRowIds = new Set((local.rows || []).map((r) => r.id));
    const localMarkupIds = new Set((local.markups || []).map((m) => m.id));
    return {
      ...local,
      rows: [
        ...(local.rows || []),
        ...(remote.rows || []).filter((r) => !localRowIds.has(r.id)),
      ],
      markups: [
        ...(local.markups || []),
        ...(remote.markups || []).filter((m) => !localMarkupIds.has(m.id)),
      ],
      revisions: mergeRevisions(local.revisions, remote.revisions),
      updatedAt:
        local.updatedAt && remote.updatedAt && local.updatedAt > remote.updatedAt
          ? local.updatedAt
          : remote.updatedAt || local.updatedAt,
    };
  }

  const mergedMarkups = mergeById(
    base.markups || [],
    local.markups || [],
    remote.markups || [],
    mergeMarkup
  )
    .sort((a, b) => a.order - b.order)
    .map((m, i) => ({ ...m, order: i + 1 }));

  return {
    id: remote.id || local.id,
    analysisCode: mergeScalar(base.analysisCode, local.analysisCode, remote.analysisCode),
    itemDescription: mergeScalar(
      base.itemDescription,
      local.itemDescription,
      remote.itemDescription
    ),
    specification: mergeScalar(base.specification, local.specification, remote.specification),
    projectName: mergeScalar(base.projectName, local.projectName, remote.projectName),
    projectLocation: mergeScalar(
      base.projectLocation,
      local.projectLocation,
      remote.projectLocation
    ),
    unit: mergeScalar(base.unit, local.unit, remote.unit),
    analysisQuantity: mergeScalar(
      base.analysisQuantity,
      local.analysisQuantity,
      remote.analysisQuantity
    ),
    analysisDate: mergeScalar(base.analysisDate, local.analysisDate, remote.analysisDate),
    revisionNumber: mergeScalar(base.revisionNumber, local.revisionNumber, remote.revisionNumber),
    preparedBy: mergeScalar(base.preparedBy, local.preparedBy, remote.preparedBy),
    status: mergeScalar(base.status, local.status, remote.status),
    remarks: mergeScalar(base.remarks, local.remarks, remote.remarks),
    rows: mergeById(base.rows || [], local.rows || [], remote.rows || [], mergeRow),
    markups: mergedMarkups,
    revisions: mergeRevisions(local.revisions, remote.revisions),
    createdAt: remote.createdAt || local.createdAt,
    updatedAt:
      remote.updatedAt && local.updatedAt && remote.updatedAt > local.updatedAt
        ? remote.updatedAt
        : local.updatedAt || remote.updatedAt,
  };
}

/**
 * 3-way conflict-free merge for MaterialRecord.
 */
export function mergeMaterialRecord(
  base: MaterialRecord | null | undefined,
  local: MaterialRecord,
  remote: MaterialRecord
): MaterialRecord {
  if (!base) {
    return {
      ...local,
      customFields: { ...(remote.customFields || {}), ...(local.customFields || {}) },
      rateHistory: mergeRateHistory(local.rateHistory, remote.rateHistory),
      createdAt: remote.createdAt || local.createdAt,
    };
  }
  return {
    id: remote.id || local.id,
    materialCode: mergeScalar(base.materialCode, local.materialCode, remote.materialCode),
    name: mergeScalar(base.name, local.name, remote.name),
    specification: mergeScalar(base.specification, local.specification, remote.specification),
    category: mergeScalar(base.category, local.category, remote.category),
    unit: mergeScalar(base.unit, local.unit, remote.unit),
    baseRate: mergeScalar(base.baseRate, local.baseRate, remote.baseRate),
    gstPercent: mergeScalar(base.gstPercent, local.gstPercent, remote.gstPercent),
    supplier: mergeScalar(base.supplier, local.supplier, remote.supplier),
    brand: mergeScalar(base.brand, local.brand, remote.brand),
    remarks: mergeScalar(base.remarks, local.remarks, remote.remarks),
    customFields: mergeStringNumberMap(base.customFields, local.customFields, remote.customFields),
    rateHistory: mergeRateHistory(local.rateHistory, remote.rateHistory),
    createdAt: remote.createdAt || local.createdAt,
    updatedAt:
      remote.updatedAt && local.updatedAt && remote.updatedAt > local.updatedAt
        ? remote.updatedAt
        : local.updatedAt || remote.updatedAt,
  };
}

/**
 * 3-way conflict-free merge for LabourRecord.
 */
export function mergeLabourRecord(
  base: LabourRecord | null | undefined,
  local: LabourRecord,
  remote: LabourRecord
): LabourRecord {
  if (!base) {
    return {
      ...local,
      customFields: { ...(remote.customFields || {}), ...(local.customFields || {}) },
      rateHistory: mergeRateHistory(local.rateHistory, remote.rateHistory),
      createdAt: remote.createdAt || local.createdAt,
    };
  }
  return {
    id: remote.id || local.id,
    labourCode: mergeScalar(base.labourCode, local.labourCode, remote.labourCode),
    description: mergeScalar(base.description, local.description, remote.description),
    trade: mergeScalar(base.trade, local.trade, remote.trade),
    unit: mergeScalar(base.unit, local.unit, remote.unit),
    baseRate: mergeScalar(base.baseRate, local.baseRate, remote.baseRate),
    productivity: mergeScalar(base.productivity, local.productivity, remote.productivity),
    rateBasis: mergeScalar(base.rateBasis, local.rateBasis, remote.rateBasis),
    contractor: mergeScalar(base.contractor, local.contractor, remote.contractor),
    remarks: mergeScalar(base.remarks, local.remarks, remote.remarks),
    customFields: mergeStringNumberMap(base.customFields, local.customFields, remote.customFields),
    rateHistory: mergeRateHistory(local.rateHistory, remote.rateHistory),
    createdAt: remote.createdAt || local.createdAt,
    updatedAt:
      remote.updatedAt && local.updatedAt && remote.updatedAt > local.updatedAt
        ? remote.updatedAt
        : local.updatedAt || remote.updatedAt,
  };
}

/**
 * 3-way conflict-free merge for shared workspace AppSettings.
 */
export function mergeSettings(
  base: AppSettings | null | undefined,
  local: AppSettings,
  remote: AppSettings
): AppSettings {
  if (!base) return local;
  return {
    ...remote,
    companyName: mergeScalar(base.companyName, local.companyName, remote.companyName),
    companyAddress: mergeScalar(base.companyAddress, local.companyAddress, remote.companyAddress),
    companyLogoDataUrl: local.companyLogoDataUrl ?? remote.companyLogoDataUrl,
    defaultPreparedBy: mergeScalar(
      base.defaultPreparedBy,
      local.defaultPreparedBy,
      remote.defaultPreparedBy
    ),
    defaultReportTitle: mergeScalar(
      base.defaultReportTitle,
      local.defaultReportTitle,
      remote.defaultReportTitle
    ),
    currencyCode: mergeScalar(base.currencyCode, local.currencyCode, remote.currencyCode),
    currencySymbol: mergeScalar(base.currencySymbol, local.currencySymbol, remote.currencySymbol),
    decimalPrecision: mergeScalar(
      base.decimalPrecision,
      local.decimalPrecision,
      remote.decimalPrecision
    ),
    includeSignatureBlock: mergeScalar(
      base.includeSignatureBlock,
      local.includeSignatureBlock,
      remote.includeSignatureBlock
    ),
    signatureLabels: mergeScalar(
      base.signatureLabels,
      local.signatureLabels,
      remote.signatureLabels
    ),
    defaultMarkups: mergeById(
      base.defaultMarkups || [],
      local.defaultMarkups || [],
      remote.defaultMarkups || [],
      mergeMarkup
    )
      .sort((a, b) => a.order - b.order)
      .map((m, i) => ({ ...m, order: i + 1 })),
    defaultQuoteGstRate: mergeScalar(
      base.defaultQuoteGstRate,
      local.defaultQuoteGstRate,
      remote.defaultQuoteGstRate
    ),
    defaultCommercialCostBasis: mergeScalar(
      base.defaultCommercialCostBasis,
      local.defaultCommercialCostBasis,
      remote.defaultCommercialCostBasis
    ),
    defaultPaymentRequestBasis: mergeScalar(
      base.defaultPaymentRequestBasis,
      local.defaultPaymentRequestBasis,
      remote.defaultPaymentRequestBasis
    ),
    lastBackupAt: mergeScalar(base.lastBackupAt, local.lastBackupAt, remote.lastBackupAt),
    hasSeededSampleData: local.hasSeededSampleData || remote.hasSeededSampleData,
  };
}

function mergeQuoteCustomFields(
  base: Record<string, QuoteCustomFieldValue> | undefined,
  local: Record<string, QuoteCustomFieldValue> | undefined,
  remote: Record<string, QuoteCustomFieldValue> | undefined
): Record<string, QuoteCustomFieldValue> {
  const b = base || {};
  const l = local || {};
  const r = remote || {};
  const keys = new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)]);
  const out: Record<string, QuoteCustomFieldValue> = {};

  for (const key of keys) {
    const inB = key in b;
    const inL = key in l;
    const inR = key in r;
    const localChanged = inL !== inB || (inL && inB && !areValuesEqual(l[key], b[key]));
    const remoteChanged = inR !== inB || (inR && inB && !areValuesEqual(r[key], b[key]));

    if (localChanged && !remoteChanged) {
      if (inL) out[key] = l[key];
    } else if (!localChanged && remoteChanged) {
      if (inR) out[key] = r[key];
    } else if (localChanged && remoteChanged) {
      if (inL) out[key] = l[key];
    } else if (inR) {
      out[key] = r[key];
    } else if (inL) {
      out[key] = l[key];
    }
  }
  return out;
}

/**
 * 3-way conflict-free merge for QuoteRecord.
 */
export function mergeQuoteRecord(
  base: QuoteRecord | null | undefined,
  local: QuoteRecord,
  remote: QuoteRecord
): QuoteRecord {
  if (!base) {
    return {
      ...local,
      linkedAnalysisIds: Array.from(
        new Set([...(remote.linkedAnalysisIds || []), ...(local.linkedAnalysisIds || [])])
      ),
      customFields: { ...(remote.customFields || {}), ...(local.customFields || {}) },
      createdAt: remote.createdAt || local.createdAt,
    };
  }
  const boqValue = mergeScalar(base.boqValue, local.boqValue, remote.boqValue);
  const designFee = mergeScalar(base.designFee, local.designFee, remote.designFee);
  const pmcFee = mergeScalar(base.pmcFee, local.pmcFee, remote.pmcFee);
  const gstRate = mergeScalar(base.gstRate, local.gstRate, remote.gstRate);
  const baseVal = Math.round((Math.max(0, boqValue) + Math.max(0, designFee) + Math.max(0, pmcFee)) * 100) / 100;
  const gstAmount = Math.round(((baseVal * Math.max(0, Math.min(100, gstRate))) / 100) * 100) / 100;
  const totalValue = Math.round((baseVal + gstAmount) * 100) / 100;

  return {
    id: remote.id || local.id,
    quoteId: mergeScalar(base.quoteId, local.quoteId, remote.quoteId),
    firmName: mergeScalar(base.firmName, local.firmName, remote.firmName),
    projectName: mergeScalar(base.projectName, local.projectName, remote.projectName),
    boqVersion: mergeScalar(base.boqVersion, local.boqVersion, remote.boqVersion),
    revisionGroupId: mergeScalar(base.revisionGroupId, local.revisionGroupId, remote.revisionGroupId),
    parentQuoteId: mergeScalar(base.parentQuoteId, local.parentQuoteId, remote.parentQuoteId),
    dateSubmitted: mergeScalar(base.dateSubmitted, local.dateSubmitted, remote.dateSubmitted),
    dateDrawingReceived: mergeScalar(
      base.dateDrawingReceived,
      local.dateDrawingReceived,
      remote.dateDrawingReceived
    ),
    status: mergeScalar(base.status, local.status, remote.status),
    boqType: mergeScalar(base.boqType, local.boqType, remote.boqType),
    boqValue,
    designFee,
    pmcFee,
    gstRate,
    gstAmount,
    totalValue,
    remarks: mergeScalar(base.remarks, local.remarks, remote.remarks),
    archived: mergeScalar(base.archived, local.archived, remote.archived),
    linkedAnalysisIds: mergeScalar(
      base.linkedAnalysisIds || [],
      local.linkedAnalysisIds || [],
      remote.linkedAnalysisIds || []
    ),
    customFields: mergeQuoteCustomFields(base.customFields, local.customFields, remote.customFields),
    createdAt: remote.createdAt || local.createdAt,
    updatedAt:
      remote.updatedAt && local.updatedAt && remote.updatedAt > local.updatedAt
        ? remote.updatedAt
        : local.updatedAt || remote.updatedAt,
  };
}

