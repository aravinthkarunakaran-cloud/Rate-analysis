import { AppSettings, LabourRecord, MaterialRecord, RateAnalysisRecord } from '../types';

export const STANDARD_UNITS = [
  'Sft',
  'Sqm',
  'Rft',
  'Rm',
  'Nos',
  'Set',
  'Kg',
  'MT',
  'Litre',
  'Bag',
  'Box',
  'Roll',
  'Sheet',
  'Bundle',
  'Cum',
  'Cft',
  'Day',
  'Hour',
  'Shift',
  'LS',
];

export const MATERIAL_CATEGORIES = [
  'Gypsum & Drywall',
  'Flooring & Stone',
  'Timber & Plywood',
  'Insulation & Acoustics',
  'Aluminium & Glass',
  'Metal & Fasteners',
  'Paints & Finishes',
  'Adhesives & Sealants',
  'Electrical',
  'Plumbing & Sanitary',
  'Hardware & Ironmongery',
  'Ceiling Systems',
  'General Fit-Out',
];

export const LABOUR_TRADES = [
  'Gypsum Installation',
  'Carpentry',
  'Flooring & Masonry',
  'Painting & Polishing',
  'Aluminium & Glazing',
  'Electrical Work',
  'Plumbing Work',
  'Insulation',
  'False Ceiling',
  'General Helper',
  'Supervision',
];

export const CURRENCY_OPTIONS = [
  { code: 'INR', symbol: '₹', label: 'INR (₹) — Indian Rupee' },
  { code: 'USD', symbol: '$', label: 'USD ($) — US Dollar' },
  { code: 'AED', symbol: 'AED ', label: 'AED — UAE Dirham' },
  { code: 'EUR', symbol: '€', label: 'EUR (€) — Euro' },
  { code: 'GBP', symbol: '£', label: 'GBP (£) — British Pound' },
  { code: 'SAR', symbol: 'SAR ', label: 'SAR — Saudi Riyal' },
  { code: 'SGD', symbol: 'S$', label: 'SGD (S$) — Singapore Dollar' },
];

export function generateUid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function generateNextCode(existingCodes: string[], prefix: string, pad = 4): string {
  let maxNum = 0;
  const regex = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  for (const code of existingCodes) {
    const match = regex.exec(code.trim());
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `${prefix}-${String(maxNum + 1).padStart(pad, '0')}`;
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function formatNumber(value: number, precision = 2): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('en-IN', {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

export function formatCurrency(
  value: number,
  settings: Pick<AppSettings, 'currencySymbol' | 'decimalPrecision'>
): string {
  const safe = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safe);
  const formatted = formatNumber(abs, settings.decimalPrecision);
  return safe < 0
    ? `-${settings.currencySymbol}${formatted}`
    : `${settings.currencySymbol}${formatted}`;
}

export function formatDateShort(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTimeShort(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function normalizeText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Simple token similarity for duplicate warning detection.
 */
export function calculateNameSimilarity(a: string, b: string): number {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) {
    const ratio = Math.min(na.length, nb.length) / Math.max(na.length, nb.length);
    return Math.max(0.75, ratio);
  }
  const tokensA = new Set(na.split(' ').filter((t) => t.length > 1));
  const tokensB = new Set(nb.split(' ').filter((t) => t.length > 1));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let overlap = 0;
  tokensA.forEach((t) => {
    if (tokensB.has(t)) overlap++;
  });
  return (2 * overlap) / (tokensA.size + tokensB.size);
}

export function findSimilarMaterials(
  name: string,
  code: string,
  materials: MaterialRecord[],
  excludeId?: string
): MaterialRecord[] {
  const nCode = code.trim().toLowerCase();
  return materials.filter((m) => {
    if (excludeId && m.id === excludeId) return false;
    if (nCode && m.materialCode.trim().toLowerCase() === nCode) return true;
    return calculateNameSimilarity(name, m.name) >= 0.72;
  });
}

export function findSimilarLabour(
  description: string,
  code: string,
  labour: LabourRecord[],
  excludeId?: string
): LabourRecord[] {
  const nCode = code.trim().toLowerCase();
  return labour.filter((l) => {
    if (excludeId && l.id === excludeId) return false;
    if (nCode && l.labourCode.trim().toLowerCase() === nCode) return true;
    return calculateNameSimilarity(description, l.description) >= 0.72;
  });
}

export interface DuplicateMaterialGroup {
  key: string;
  reason: 'exact_name_unit' | 'same_code';
  label: string;
  keepId: string;
  records: MaterialRecord[];
  linkedAnalysisCounts: Record<string, number>;
}

/**
 * Strips trailing "(Copy)" / "(Copy 2)" markers so duplicated entries cluster with originals.
 */
function stripCopySuffix(name: string): string {
  return name.replace(/\s*\(copy(?:\s+\d+)?\)\s*$/i, '').trim();
}

/**
 * Groups duplicate Material records (matching normalized name + unit + brand, or duplicate materialCode).
 * Recommends keeping the record used in the most rate analyses, then most rate history, then most recent update.
 */
export function findDuplicateMaterialGroups(
  materials: MaterialRecord[],
  analyses: RateAnalysisRecord[] = []
): DuplicateMaterialGroup[] {
  const linkedCounts: Record<string, number> = {};
  for (const ra of analyses) {
    const seenInAnalysis = new Set<string>();
    for (const row of ra.rows || []) {
      if (row.resourceType === 'material' && row.linkedLibraryId && !seenInAnalysis.has(row.linkedLibraryId)) {
        seenInAnalysis.add(row.linkedLibraryId);
        linkedCounts[row.linkedLibraryId] = (linkedCounts[row.linkedLibraryId] || 0) + 1;
      }
    }
  }

  const sortKeeperFirst = (records: MaterialRecord[]): MaterialRecord[] =>
    [...records].sort((a, b) => {
      const linkDiff = (linkedCounts[b.id] || 0) - (linkedCounts[a.id] || 0);
      if (linkDiff !== 0) return linkDiff;
      const histDiff = (b.rateHistory?.length || 0) - (a.rateHistory?.length || 0);
      if (histDiff !== 0) return histDiff;
      const timeDiff = (b.updatedAt || '').localeCompare(a.updatedAt || '');
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    });

  const groups: DuplicateMaterialGroup[] = [];
  const groupedIds = new Set<string>();

  // Pass 1: Normalized name (ignoring trailing "(Copy)") + unit + brand
  const byNameUnit = new Map<string, MaterialRecord[]>();
  for (const m of materials) {
    const nName = normalizeText(stripCopySuffix(m.name));
    if (!nName) continue;
    const nUnit = normalizeText(m.unit);
    const nBrand = normalizeText(m.brand || '');
    const key = `nu::${nName}::${nUnit}::${nBrand}`;
    const list = byNameUnit.get(key) || [];
    list.push(m);
    byNameUnit.set(key, list);
  }

  for (const [key, list] of byNameUnit.entries()) {
    if (list.length < 2) continue;
    const sorted = sortKeeperFirst(list);
    sorted.forEach((m) => groupedIds.add(m.id));
    const counts: Record<string, number> = {};
    sorted.forEach((m) => {
      counts[m.id] = linkedCounts[m.id] || 0;
    });
    groups.push({
      key,
      reason: 'exact_name_unit',
      label: `${stripCopySuffix(sorted[0].name)} (${sorted[0].unit}${sorted[0].brand ? ` · ${sorted[0].brand}` : ''})`,
      keepId: sorted[0].id,
      records: sorted,
      linkedAnalysisCounts: counts,
    });
  }

  // Pass 2: Remaining records sharing an identical non-empty Material ID / Code
  const byCode = new Map<string, MaterialRecord[]>();
  for (const m of materials) {
    if (groupedIds.has(m.id)) continue;
    const nCode = m.materialCode.trim().toLowerCase();
    if (!nCode) continue;
    const key = `code::${nCode}`;
    const list = byCode.get(key) || [];
    list.push(m);
    byCode.set(key, list);
  }

  for (const [key, list] of byCode.entries()) {
    if (list.length < 2) continue;
    const sorted = sortKeeperFirst(list);
    const counts: Record<string, number> = {};
    sorted.forEach((m) => {
      counts[m.id] = linkedCounts[m.id] || 0;
    });
    groups.push({
      key,
      reason: 'same_code',
      label: `Duplicate code ${sorted[0].materialCode}`,
      keepId: sorted[0].id,
      records: sorted,
      linkedAnalysisCounts: counts,
    });
  }

  return groups;
}

export interface DuplicateRecordItem {
  id: string;
  code: string;
  title: string;
  metaLine: string;
  primaryValue: number;
  statusLabel: string;
}

export interface DuplicateRecordGroup {
  key: string;
  reason: string;
  label: string;
  keepId: string;
  items: DuplicateRecordItem[];
}

/**
 * Groups duplicate Labour records (normalized description ignoring trailing "(Copy)" + unit + trade, or duplicate labourCode).
 * Recommends keeping the entry used in the most rate analyses, then most rate history, then most recently updated.
 */
export function findDuplicateLabourGroups(
  labour: LabourRecord[],
  analyses: RateAnalysisRecord[] = []
): DuplicateRecordGroup[] {
  const linkedCounts: Record<string, number> = {};
  for (const ra of analyses) {
    const seen = new Set<string>();
    for (const row of ra.rows || []) {
      if (row.resourceType === 'labour' && row.linkedLibraryId && !seen.has(row.linkedLibraryId)) {
        seen.add(row.linkedLibraryId);
        linkedCounts[row.linkedLibraryId] = (linkedCounts[row.linkedLibraryId] || 0) + 1;
      }
    }
  }

  const sortKeeperFirst = (records: LabourRecord[]): LabourRecord[] =>
    [...records].sort((a, b) => {
      const linkDiff = (linkedCounts[b.id] || 0) - (linkedCounts[a.id] || 0);
      if (linkDiff !== 0) return linkDiff;
      const histDiff = (b.rateHistory?.length || 0) - (a.rateHistory?.length || 0);
      if (histDiff !== 0) return histDiff;
      const timeDiff = (b.updatedAt || '').localeCompare(a.updatedAt || '');
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    });

  const toItem = (l: LabourRecord): DuplicateRecordItem => {
    const links = linkedCounts[l.id] || 0;
    const hist = l.rateHistory?.length || 0;
    const parts = [
      `Updated ${formatDateShort(l.updatedAt)}`,
      l.contractor || l.rateBasis,
    ];
    if (links > 0) parts.push(`Linked in ${links} analysis(es)`);
    if (hist > 0) parts.push(`${hist} rate log(s)`);
    return {
      id: l.id,
      code: l.labourCode,
      title: l.description,
      metaLine: parts.filter(Boolean).join(' · '),
      primaryValue: l.baseRate,
      statusLabel: l.unit,
    };
  };

  const groups: DuplicateRecordGroup[] = [];
  const groupedIds = new Set<string>();

  const byDescUnit = new Map<string, LabourRecord[]>();
  for (const l of labour) {
    const nDesc = normalizeText(stripCopySuffix(l.description));
    if (!nDesc) continue;
    const key = `du::${nDesc}::${normalizeText(l.unit)}::${normalizeText(l.trade)}`;
    const list = byDescUnit.get(key) || [];
    list.push(l);
    byDescUnit.set(key, list);
  }

  for (const [key, list] of byDescUnit.entries()) {
    if (list.length < 2) continue;
    const sorted = sortKeeperFirst(list);
    sorted.forEach((l) => groupedIds.add(l.id));
    groups.push({
      key,
      reason: 'Matching Description, Unit & Trade',
      label: `${stripCopySuffix(sorted[0].description)} (${sorted[0].unit} · ${sorted[0].trade})`,
      keepId: sorted[0].id,
      items: sorted.map(toItem),
    });
  }

  const byCode = new Map<string, LabourRecord[]>();
  for (const l of labour) {
    if (groupedIds.has(l.id)) continue;
    const nCode = l.labourCode.trim().toLowerCase();
    if (!nCode) continue;
    const key = `lcode::${nCode}`;
    const list = byCode.get(key) || [];
    list.push(l);
    byCode.set(key, list);
  }

  for (const [key, list] of byCode.entries()) {
    if (list.length < 2) continue;
    const sorted = sortKeeperFirst(list);
    groups.push({
      key,
      reason: 'Matching Labour Code',
      label: `Duplicate code ${sorted[0].labourCode}`,
      keepId: sorted[0].id,
      items: sorted.map(toItem),
    });
  }

  return groups;
}

/**
 * Groups duplicate Rate Analyses (normalized itemDescription ignoring "(Copy)" + unit + projectName, or duplicate analysisCode).
 * Recommends keeping Completed > Draft > Archived, then most breakdown rows, then most revisions, then most recently updated.
 */
export function findDuplicateAnalysisGroups(
  analyses: RateAnalysisRecord[],
  rateFor: (a: RateAnalysisRecord) => number
): DuplicateRecordGroup[] {
  const statusRank = (s: RateAnalysisRecord['status']) =>
    s === 'Completed' ? 3 : s === 'Draft' ? 2 : 1;

  const sortKeeperFirst = (records: RateAnalysisRecord[]): RateAnalysisRecord[] =>
    [...records].sort((a, b) => {
      const sDiff = statusRank(b.status) - statusRank(a.status);
      if (sDiff !== 0) return sDiff;
      const rDiff = (b.rows?.length || 0) - (a.rows?.length || 0);
      if (rDiff !== 0) return rDiff;
      const revDiff = (b.revisions?.length || 0) - (a.revisions?.length || 0);
      if (revDiff !== 0) return revDiff;
      const timeDiff = (b.updatedAt || '').localeCompare(a.updatedAt || '');
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    });

  const toItem = (a: RateAnalysisRecord): DuplicateRecordItem => ({
    id: a.id,
    code: a.analysisCode,
    title: a.itemDescription || 'Untitled Rate Analysis',
    metaLine: [
      `${a.status} · Rev ${a.revisionNumber}`,
      `${a.rows?.length || 0} row(s)`,
      a.revisions?.length ? `${a.revisions.length} rev(s)` : '',
      `Updated ${formatDateShort(a.updatedAt)}`,
    ]
      .filter(Boolean)
      .join(' · '),
    primaryValue: rateFor(a),
    statusLabel: `/${a.unit}`,
  });

  const groups: DuplicateRecordGroup[] = [];
  const groupedIds = new Set<string>();

  const byItemUnit = new Map<string, RateAnalysisRecord[]>();
  for (const a of analyses) {
    const nItem = normalizeText(stripCopySuffix(a.itemDescription));
    if (!nItem) continue;
    const key = `iu::${nItem}::${normalizeText(a.unit)}::${normalizeText(a.projectName || '')}`;
    const list = byItemUnit.get(key) || [];
    list.push(a);
    byItemUnit.set(key, list);
  }

  for (const [key, list] of byItemUnit.entries()) {
    if (list.length < 2) continue;
    const sorted = sortKeeperFirst(list);
    sorted.forEach((a) => groupedIds.add(a.id));
    groups.push({
      key,
      reason: 'Matching Item, Unit & Project',
      label: `${stripCopySuffix(sorted[0].itemDescription)} (${sorted[0].unit}${sorted[0].projectName ? ` · ${sorted[0].projectName}` : ''})`,
      keepId: sorted[0].id,
      items: sorted.map(toItem),
    });
  }

  const byCode = new Map<string, RateAnalysisRecord[]>();
  for (const a of analyses) {
    if (groupedIds.has(a.id)) continue;
    const nCode = a.analysisCode.trim().toLowerCase();
    if (!nCode) continue;
    const key = `racode::${nCode}`;
    const list = byCode.get(key) || [];
    list.push(a);
    byCode.set(key, list);
  }

  for (const [key, list] of byCode.entries()) {
    if (list.length < 2) continue;
    const sorted = sortKeeperFirst(list);
    groups.push({
      key,
      reason: 'Matching Analysis Code',
      label: `Duplicate code ${sorted[0].analysisCode}`,
      keepId: sorted[0].id,
      items: sorted.map(toItem),
    });
  }

  return groups;
}

export function incrementRevision(current: string): string {
  const match = /^R(\d+)$/i.exec(current.trim());
  if (match) {
    return `R${parseInt(match[1], 10) + 1}`;
  }
  if (!current.trim()) return 'R1';
  return `${current.trim()}-1`;
}

export function toNumeric(value: unknown, fallback = 0): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === 'string') {
    const cleaned = value.replace(/[^0-9.-]+/g, '');
    const parsed = parseFloat(cleaned);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}
