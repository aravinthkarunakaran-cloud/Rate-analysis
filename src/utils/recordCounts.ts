// Single source of truth for record counts shown in nav badges, registers,
// dashboard and exports. Badge/register/export must all derive from these
// helpers so "562 in register, 551 in nav" mismatches cannot recur:
// total = every record; active = total minus excluded (cancelled/reversed/
// archived); label always names both when they differ.

export const COLLECTION_LIMITS = {
  materials: 2000,
  labour: 2000,
  analyses: 2000,
  customColumns: 100,
  quotes: 2000,
  commercialProjects: 2000,
  purchaseOrders: 5000,
  payments: 5000,
  otherCosts: 5000,
  paymentRequests: 5000,
  pettyCashEntries: 5000,
} as const;

export type CollectionKey = keyof typeof COLLECTION_LIMITS;

export interface RecordCount {
  total: number;
  active: number;
  excluded: number;
  excludedLabel: string;
  /** e.g. "562 total · 551 active (11 cancelled)" or "48" when equal */
  label: string;
  atCap: boolean;
  nearCap: boolean;
}

export function countRecords<T>(
  rows: readonly T[],
  isExcluded: (row: T) => boolean,
  excludedLabel: string,
  limit?: number,
): RecordCount {
  const total = rows.length;
  const excluded = rows.filter(isExcluded).length;
  const active = total - excluded;
  return {
    total,
    active,
    excluded,
    excludedLabel,
    label:
      excluded === 0
        ? `${total}`
        : `${total} total · ${active} active (${excluded} ${excludedLabel})`,
    atCap: limit !== undefined && total >= limit,
    nearCap: limit !== undefined && total >= Math.floor(limit * 0.95),
  };
}

export const poCount = (pos: readonly { status: string }[]) =>
  countRecords(pos, (p) => p.status === 'Cancelled', 'cancelled', COLLECTION_LIMITS.purchaseOrders);

export const paymentCount = (
  pays: readonly { status: string; reversesPaymentId?: string }[],
) =>
  countRecords(
    pays,
    (p) => p.status !== 'Posted' || Boolean(p.reversesPaymentId),
    'reversed/non-posted',
    COLLECTION_LIMITS.payments,
  );

export const quoteCount = (quotes: readonly { archived?: boolean }[]) =>
  countRecords(quotes, (q) => Boolean(q.archived), 'archived', COLLECTION_LIMITS.quotes);

export function capWarnings(counts: Partial<Record<CollectionKey, number>>): string[] {
  const warnings: string[] = [];
  (Object.keys(COLLECTION_LIMITS) as CollectionKey[]).forEach((key) => {
    const n = counts[key];
    if (n === undefined) return;
    const limit = COLLECTION_LIMITS[key];
    if (n >= limit) warnings.push(`${key} at sync limit ${limit} — records beyond this may not load`);
    else if (n >= Math.floor(limit * 0.95))
      warnings.push(`${key} near sync limit (${n}/${limit})`);
  });
  return warnings;
}

/**
 * Warning when a settled in-session snapshot suddenly shrinks a commercial
 * collection by >10% and >5 records. Data is never blocked — this only
 * surfaces a possible workspace flip / partial sync so it is noticed
 * instead of silently trusted. First snapshot (prev undefined) never warns.
 */
export function snapshotShrinkWarning(
  label: string,
  prev: number | undefined,
  next: number,
): string | null {
  if (prev === undefined || prev <= 0) return null;
  const drop = prev - next;
  if (drop > 5 && drop / prev > 0.1) {
    return `Sync warning: ${label} dropped from ${prev} to ${next} records in one snapshot. Data shown as received — if this was not a deliberate delete/import, check you are in the right workspace.`;
  }
  return null;
}
