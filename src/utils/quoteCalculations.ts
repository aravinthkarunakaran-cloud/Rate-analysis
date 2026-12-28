import type { QuoteBoqType, QuoteRecord, QuoteStatus } from '../types/index.ts';

export const DEFAULT_QUOTE_GST_RATE = 18;

export const QUOTE_STATUSES: QuoteStatus[] = [
  'BOQ Pending',
  'Under Negotiation',
  'Won',
  'Dropped',
];

export const QUOTE_BOQ_TYPES: QuoteBoqType[] = [
  'Pakka',
  'Google Sheet',
  'Client Provided BOQ',
];

export type QuoteVersionMode = 'latest' | 'all';

export interface QuoteFilters {
  search?: string;
  status?: QuoteStatus | 'All';
  boqType?: QuoteBoqType | 'All';
  firmName?: string | 'All';
  dateFrom?: string; // YYYY-MM-DD
  dateTo?: string; // YYYY-MM-DD
  includeArchived?: boolean;
}

export interface QuoteTotals {
  boqValue: number;
  designFee: number;
  pmcFee: number;
  baseQuoteValue: number;
  gstRate: number;
  gstAmount: number;
  totalValue: number;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function clampNonNeg(value: unknown, max?: number): number {
  const n = typeof value === 'number' ? value : parseFloat(String(value ?? '0').replace(/[^0-9.-]+/g, ''));
  if (!Number.isFinite(n)) return 0;
  const nonNeg = Math.max(0, n);
  return max !== undefined ? Math.min(nonNeg, max) : nonNeg;
}

/**
 * Strictly GST-exclusive Quote Value calculation:
 *   Base Quote Value = BOQ Value + Design Fee + PMC Fee
 *   GST Amount       = Base Quote Value × GST Rate / 100
 *   Total Quote Val  = Base Quote Value + GST Amount
 */
export function calculateQuoteTotals(input: {
  boqValue: number;
  designFee: number;
  pmcFee: number;
  gstRate: number;
}): QuoteTotals {
  const boqValue = round2(clampNonNeg(input.boqValue));
  const designFee = round2(clampNonNeg(input.designFee));
  const pmcFee = round2(clampNonNeg(input.pmcFee));
  const gstRate = round2(clampNonNeg(input.gstRate, 100));
  const baseQuoteValue = round2(boqValue + designFee + pmcFee);
  const gstAmount = round2((baseQuoteValue * gstRate) / 100);
  const totalValue = round2(baseQuoteValue + gstAmount);
  return {
    boqValue,
    designFee,
    pmcFee,
    baseQuoteValue,
    gstRate,
    gstAmount,
    totalValue,
  };
}

/**
 * Formats an amount in INR (₹) using Indian number grouping (lakhs/crores).
 */
export function formatInr(value: number, decimals = 2): string {
  const safe = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safe);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return safe < 0 ? `-₹${formatted}` : `₹${formatted}`;
}

/**
 * Compact INR formatting for chart axis ticks and tight KPI labels (e.g. ₹12.4L, ₹2.1Cr).
 */
export function formatInrCompact(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(abs >= 1e8 ? 1 : 2)}Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(abs >= 1e6 ? 1 : 2)}L`;
  if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(abs >= 1e4 ? 0 : 1)}K`;
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

/**
 * Generates next unique sequential Quote ID (QT-0001, QT-0002, ...).
 */
export function generateNextQuoteId(existingQuoteIds: string[], prefix = 'QT', pad = 4): string {
  let maxNum = 0;
  const regex = new RegExp(`^${prefix}-(\\d+)`, 'i');
  for (const id of existingQuoteIds) {
    const m = regex.exec(String(id || '').trim());
    if (m) {
      const num = parseInt(m[1], 10);
      if (num > maxNum) maxNum = num;
    }
  }
  return `${prefix}-${String(maxNum + 1).padStart(pad, '0')}`;
}

/**
 * Parses a numeric rank from BOQ version labels like "V1", "v2.1", "Rev 3", "R4".
 */
export function parseBoqVersionNumber(version: string): number {
  const s = String(version || '').trim();
  const match = /(?:v|rev|r)?\s*(\d+(?:\.\d+)?)/i.exec(s);
  if (!match) return 0;
  const parsed = parseFloat(match[1]);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Suggests the next BOQ version string for a revision group (e.g. V1 -> V2, V2 -> V3).
 */
export function suggestNextBoqVersion(existingVersions: string[]): string {
  let maxInt = 0;
  for (const v of existingVersions) {
    const n = Math.floor(parseBoqVersionNumber(v));
    if (n > maxInt) maxInt = n;
  }
  return `V${maxInt + 1}`;
}

/**
 * Deduplicates revised BOQ versions by `revisionGroupId` (falling back to `id`).
 * Picks the highest version number per group, tie-breaking by `dateSubmitted`, then `updatedAt`.
 */
export function getLatestVersionQuotes(
  quotes: QuoteRecord[],
  includeArchived = false
): QuoteRecord[] {
  const pool = includeArchived ? quotes : quotes.filter((q) => !q.archived);
  const byGroup = new Map<string, QuoteRecord>();

  for (const q of pool) {
    const groupKey = q.revisionGroupId || q.id;
    const prev = byGroup.get(groupKey);
    if (!prev) {
      byGroup.set(groupKey, q);
      continue;
    }
    const vDiff = parseBoqVersionNumber(q.boqVersion) - parseBoqVersionNumber(prev.boqVersion);
    if (vDiff > 0) {
      byGroup.set(groupKey, q);
    } else if (vDiff === 0) {
      const dateDiff = (q.dateSubmitted || '').localeCompare(prev.dateSubmitted || '');
      if (dateDiff > 0) {
        byGroup.set(groupKey, q);
      } else if (dateDiff === 0) {
        if ((q.updatedAt || '').localeCompare(prev.updatedAt || '') > 0) {
          byGroup.set(groupKey, q);
        }
      }
    }
  }

  return Array.from(byGroup.values());
}

/**
 * Returns all revisions belonging to the same quote revision group, ordered oldest to newest.
 */
export function getQuoteRevisionHistory(quotes: QuoteRecord[], quote: QuoteRecord): QuoteRecord[] {
  const groupKey = quote.revisionGroupId || quote.id;
  return quotes
    .filter((q) => (q.revisionGroupId || q.id) === groupKey)
    .sort((a, b) => {
      const vDiff = parseBoqVersionNumber(a.boqVersion) - parseBoqVersionNumber(b.boqVersion);
      if (vDiff !== 0) return vDiff;
      const dDiff = (a.dateSubmitted || '').localeCompare(b.dateSubmitted || '');
      if (dDiff !== 0) return dDiff;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });
}

/**
 * Applies search, status, BOQ type, firm, date range, and archive filters to quote records.
 */
export function filterQuotes(quotes: QuoteRecord[], filters: QuoteFilters = {}): QuoteRecord[] {
  const query = (filters.search || '').trim().toLowerCase();
  const status = filters.status && filters.status !== 'All' ? filters.status : null;
  const boqType = filters.boqType && filters.boqType !== 'All' ? filters.boqType : null;
  const firm = filters.firmName && filters.firmName !== 'All' ? filters.firmName.trim().toLowerCase() : null;
  const from = (filters.dateFrom || '').trim();
  const to = (filters.dateTo || '').trim();
  const includeArchived = Boolean(filters.includeArchived);

  return quotes.filter((q) => {
    if (!includeArchived && q.archived) return false;
    if (status && q.status !== status) return false;
    if (boqType && q.boqType !== boqType) return false;
    if (firm && q.firmName.trim().toLowerCase() !== firm) return false;
    if (from && (q.dateSubmitted || '') < from) return false;
    if (to && (q.dateSubmitted || '') > to) return false;
    if (query) {
      const hay = `${q.quoteId} ${q.firmName} ${q.projectName} ${q.boqVersion} ${q.remarks}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

export interface StatusDatum {
  status: QuoteStatus;
  count: number;
  totalValue: number;
}

export interface MonthlyTrendDatum {
  monthKey: string; // YYYY-MM
  label: string; // e.g. Dec 26
  count: number;
  totalValue: number;
  wonCount: number;
  droppedCount: number;
  winRate: number | null; // null if won + dropped === 0
}

export interface CategoryValueDatum {
  label: string;
  count: number;
  totalValue: number;
  wonValue: number;
}

export interface QuoteDashboardMetrics {
  activeQuoteCount: number;
  versionMode: QuoteVersionMode;
  totalQuotes: number;
  boqPending: number;
  underNegotiation: number;
  wonQuotes: number;
  droppedQuotes: number;
  closedQuotes: number;
  totalQuotedValue: number;
  totalWonValue: number;
  winRate: number | null; // null when no Won/Dropped closed quotes exist
  winRateLabel: string;
  byStatus: StatusDatum[];
  monthlyTrend: MonthlyTrendDatum[];
  wonVsDropped: { won: number; dropped: number; wonValue: number; droppedValue: number };
  valueByFirm: CategoryValueDatum[];
  valueByBoqType: CategoryValueDatum[];
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatMonthLabel(monthKey: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!m) return monthKey;
  const idx = Math.max(0, Math.min(11, parseInt(m[2], 10) - 1));
  return `${MONTH_NAMES[idx]} ${m[1].slice(2)}`;
}

/**
 * Computes all KPI cards and chart datasets for the Quote Tracking Dashboard.
 * Excludes archived quotes always. Supports `latest` (default, prevents double-counting
 * revised BOQ versions) and `all` version modes.
 */
export function computeQuoteDashboardMetrics(
  quotes: QuoteRecord[],
  options: {
    versionMode?: QuoteVersionMode;
    filters?: Omit<QuoteFilters, 'includeArchived'>;
  } = {}
): QuoteDashboardMetrics {
  const versionMode = options.versionMode ?? 'latest';
  // First apply dashboard filters (never include archived quotes in totals)
  const filteredNonArchived = filterQuotes(quotes, {
    ...(options.filters || {}),
    includeArchived: false,
  });

  const scoped =
    versionMode === 'latest'
      ? getLatestVersionQuotes(filteredNonArchived, false)
      : filteredNonArchived;

  let boqPending = 0;
  let underNegotiation = 0;
  let wonQuotes = 0;
  let droppedQuotes = 0;
  let totalQuotedValue = 0;
  let totalWonValue = 0;
  let totalDroppedValue = 0;

  const statusMap = new Map<QuoteStatus, StatusDatum>(
    QUOTE_STATUSES.map((s) => [s, { status: s, count: 0, totalValue: 0 }])
  );
  const monthMap = new Map<string, MonthlyTrendDatum>();
  const firmMap = new Map<string, CategoryValueDatum>();
  const typeMap = new Map<string, CategoryValueDatum>(
    QUOTE_BOQ_TYPES.map((t) => [t, { label: t, count: 0, totalValue: 0, wonValue: 0 }])
  );

  for (const q of scoped) {
    const totals = calculateQuoteTotals({
      boqValue: q.boqValue,
      designFee: q.designFee,
      pmcFee: q.pmcFee,
      gstRate: q.gstRate,
    });
    const val = totals.totalValue;
    totalQuotedValue = round2(totalQuotedValue + val);

    const sd = statusMap.get(q.status);
    if (sd) {
      sd.count += 1;
      sd.totalValue = round2(sd.totalValue + val);
    }

    if (q.status === 'BOQ Pending') boqPending += 1;
    else if (q.status === 'Under Negotiation') underNegotiation += 1;
    else if (q.status === 'Won') {
      wonQuotes += 1;
      totalWonValue = round2(totalWonValue + val);
    } else if (q.status === 'Dropped') {
      droppedQuotes += 1;
      totalDroppedValue = round2(totalDroppedValue + val);
    }

    const monthKey = /^\d{4}-\d{2}/.test(q.dateSubmitted || '')
      ? q.dateSubmitted.slice(0, 7)
      : 'Unknown';
    if (monthKey !== 'Unknown') {
      let md = monthMap.get(monthKey);
      if (!md) {
        md = {
          monthKey,
          label: formatMonthLabel(monthKey),
          count: 0,
          totalValue: 0,
          wonCount: 0,
          droppedCount: 0,
          winRate: null,
        };
        monthMap.set(monthKey, md);
      }
      md.count += 1;
      md.totalValue = round2(md.totalValue + val);
      if (q.status === 'Won') md.wonCount += 1;
      if (q.status === 'Dropped') md.droppedCount += 1;
    }

    const firmLabel = (q.firmName || 'Unspecified Firm').trim();
    let fd = firmMap.get(firmLabel);
    if (!fd) {
      fd = { label: firmLabel, count: 0, totalValue: 0, wonValue: 0 };
      firmMap.set(firmLabel, fd);
    }
    fd.count += 1;
    fd.totalValue = round2(fd.totalValue + val);
    if (q.status === 'Won') fd.wonValue = round2(fd.wonValue + val);

    const typeLabel = q.boqType || 'Pakka';
    let td = typeMap.get(typeLabel);
    if (!td) {
      td = { label: typeLabel, count: 0, totalValue: 0, wonValue: 0 };
      typeMap.set(typeLabel, td);
    }
    td.count += 1;
    td.totalValue = round2(td.totalValue + val);
    if (q.status === 'Won') td.wonValue = round2(td.wonValue + val);
  }

  const closedQuotes = wonQuotes + droppedQuotes;
  const winRate = closedQuotes > 0 ? round2((wonQuotes / closedQuotes) * 100) : null;
  const winRateLabel = winRate === null ? 'No data' : `${winRate.toFixed(1)}%`;

  const monthlyTrend = Array.from(monthMap.values())
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .map((m) => {
      const mClosed = m.wonCount + m.droppedCount;
      return {
        ...m,
        winRate: mClosed > 0 ? round2((m.wonCount / mClosed) * 100) : null,
      };
    });

  const valueByFirm = Array.from(firmMap.values()).sort((a, b) => b.totalValue - a.totalValue);
  const valueByBoqType = Array.from(typeMap.values());

  return {
    activeQuoteCount: filteredNonArchived.length,
    versionMode,
    totalQuotes: scoped.length,
    boqPending,
    underNegotiation,
    wonQuotes,
    droppedQuotes,
    closedQuotes,
    totalQuotedValue,
    totalWonValue,
    winRate,
    winRateLabel,
    byStatus: QUOTE_STATUSES.map((s) => statusMap.get(s)!),
    monthlyTrend,
    wonVsDropped: {
      won: wonQuotes,
      dropped: droppedQuotes,
      wonValue: totalWonValue,
      droppedValue: totalDroppedValue,
    },
    valueByFirm,
    valueByBoqType,
  };
}
