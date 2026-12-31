import type {
  CommercialProject,
  OtherProjectCost,
  PaymentRecord,
  PettyCashEntry,
  PurchaseOrder,
} from '../types';

// Read-only completeness derivation for commercial records.
// Red = blocks money correctness/allocation. Amber = completeness / "check".
// No Firestore writes, no schema change — computed from already-loaded records.

export type Severity = 'red' | 'amber';

export interface MissingField {
  key: string;
  label: string;
  severity: Severity;
}

export interface Completeness {
  missing: MissingField[];
  redCount: number;
  amberCount: number;
  isIncomplete: boolean;
}

// Placeholder text from sheets ("NA", "-", "TBD") is not filled data.
const blank = (v: string | undefined | null): boolean =>
  !v || !v.trim() || /^(?:[-–—]+|na|n\/a|tbd|null|none|nil)$/i.test(v.trim());

const statusIs = (status: string | undefined, ...names: string[]): boolean =>
  names.includes(String(status || '').trim().toLowerCase());

const build = (missing: MissingField[]): Completeness => ({
  missing,
  redCount: missing.filter((m) => m.severity === 'red').length,
  amberCount: missing.filter((m) => m.severity === 'amber').length,
  isIncomplete: missing.length > 0,
});

export const projectCompleteness = (p: CommercialProject): Completeness => {
  const missing: MissingField[] = [];
  if (blank(p.projectName)) missing.push({ key: 'projectName', label: 'Project name', severity: 'red' });
  if (!(p.awardedValue > 0)) missing.push({ key: 'awardedValue', label: 'Awarded value', severity: 'red' });
  if (!(p.targetBudget > 0)) missing.push({ key: 'targetBudget', label: 'Target budget', severity: 'red' });
  if (blank(p.clientName)) missing.push({ key: 'clientName', label: 'Client', severity: 'amber' });
  if (blank(p.location)) missing.push({ key: 'location', label: 'Location', severity: 'amber' });
  if (blank(p.projectManager)) missing.push({ key: 'projectManager', label: 'Project manager', severity: 'amber' });
  if (blank(p.startDate)) missing.push({ key: 'startDate', label: 'Start date', severity: 'amber' });
  if (blank(p.expectedCompletionDate) && !statusIs(p.status, 'completed', 'closed')) {
    missing.push({ key: 'expectedCompletionDate', label: 'Expected completion date', severity: 'amber' });
  }
  return build(missing);
};

export const poCompleteness = (po: PurchaseOrder, projectIds: Set<string>): Completeness => {
  if (statusIs(po.status, 'cancelled', 'canceled')) return build([]);
  const missing: MissingField[] = [];
  if (blank(po.poNumber)) missing.push({ key: 'poNumber', label: 'PO number', severity: 'red' });
  if (blank(po.poDate)) missing.push({ key: 'poDate', label: 'PO date', severity: 'red' });
  if (blank(po.vendorName)) missing.push({ key: 'vendorName', label: 'Vendor', severity: 'red' });
  if (blank(po.projectId) || !projectIds.has(po.projectId)) {
    missing.push({ key: 'projectId', label: 'Project', severity: 'red' });
  }
  if (!(po.valueBeforeGst > 0)) missing.push({ key: 'valueBeforeGst', label: 'Value before GST', severity: 'red' });
  if (!po.gstRate && !(po.gstAmount > 0)) missing.push({ key: 'gstRate', label: 'GST 0% — check', severity: 'amber' });
  if (blank(po.requiredPaymentDate)) {
    missing.push({ key: 'requiredPaymentDate', label: 'Due date', severity: 'amber' });
  }
  if (blank(po.description)) missing.push({ key: 'description', label: 'Description', severity: 'amber' });
  return build(missing);
};

const NON_PO_CATEGORIES = new Set(['labour', 'labor', 'transport', 'site expense']);

// Legacy/imported rows may carry casing or plural variants ("Site Expenses").
const normalizeCategory = (c: string | undefined): string =>
  String(c || '').trim().toLowerCase().replace(/site expenses$/, 'site expense');

export const paymentCompleteness = (p: PaymentRecord, projectIds: Set<string>): Completeness => {
  if (statusIs(p.status, 'reversed')) return build([]);
  const missing: MissingField[] = [];
  if (blank(p.vendorName)) missing.push({ key: 'vendorName', label: 'Vendor / payee', severity: 'red' });
  if (blank(p.paymentDate)) missing.push({ key: 'paymentDate', label: 'Payment date', severity: 'red' });
  if (blank(p.projectId) || !projectIds.has(p.projectId)) {
    missing.push({ key: 'projectId', label: 'Project', severity: 'red' });
  }
  if (!p.amount) missing.push({ key: 'amount', label: 'Amount', severity: 'red' });
  if (statusIs(p.status, 'posted') && (!p.allocations || p.allocations.length === 0)) {
    missing.push({
      key: 'allocations',
      label: 'Unallocated — link PO',
      severity: NON_PO_CATEGORIES.has(normalizeCategory(p.category)) ? 'amber' : 'red',
    });
  }
  if (blank(p.transactionRef)) {
    // Cash payments need a cash receipt number; bank/UPI/cheque need the UTR.
    // Both save into transactionRef (zero schema change). PAY-FIX imports flag
    // paid-without-UTR rows in remarks — those always surface as UTR missed.
    const utrMissed = /UTR_MISSED/i.test(p.remarks || '');
    missing.push({
      key: 'transactionRef',
      label: /cash/i.test(p.method || '') && !utrMissed
        ? 'Cash receipt no. missing'
        : 'UTR missed — enter UTR',
      severity: 'amber',
    });
  }
  if (blank(p.description)) missing.push({ key: 'description', label: 'Description', severity: 'amber' });
  return build(missing);
};

export const otherCostCompleteness = (c: OtherProjectCost, projectIds: Set<string>): Completeness => {
  const missing: MissingField[] = [];
  if (blank(c.projectId) || !projectIds.has(c.projectId)) {
    missing.push({ key: 'projectId', label: 'Project', severity: 'red' });
  }
  if (blank(c.costDate)) missing.push({ key: 'costDate', label: 'Cost date', severity: 'red' });
  if (!(c.totalAmount > 0)) missing.push({ key: 'totalAmount', label: 'Total amount', severity: 'red' });
  if (blank(c.vendorName)) missing.push({ key: 'vendorName', label: 'Vendor', severity: 'amber' });
  if (blank(c.paidBy)) missing.push({ key: 'paidBy', label: 'Paid by', severity: 'amber' });
  if (blank(c.description)) missing.push({ key: 'description', label: 'Description', severity: 'amber' });
  if (!c.gstAmount && c.amountBeforeGst > 0) {
    missing.push({ key: 'gstAmount', label: 'GST amount — check', severity: 'amber' });
  }
  return build(missing);
};

export const pettyCashCompleteness = (e: PettyCashEntry): Completeness => {
  const missing: MissingField[] = [];
  if (blank(e.holderName)) missing.push({ key: 'holderName', label: 'Holder', severity: 'red' });
  if (blank(e.entryDate)) missing.push({ key: 'entryDate', label: 'Entry date', severity: 'red' });
  if (!e.amount) missing.push({ key: 'amount', label: 'Amount', severity: 'red' });
  if (blank(e.referenceRef)) missing.push({ key: 'referenceRef', label: 'Voucher / UTR ref', severity: 'amber' });
  if (blank(e.description)) missing.push({ key: 'description', label: 'Description', severity: 'amber' });
  return build(missing);
};

export interface CompletenessSummary {
  total: number;
  incomplete: number;
  red: number;
  byField: Array<{ label: string; count: number }>;
}

export const summarize = <T,>(rows: T[], fn: (r: T) => Completeness): CompletenessSummary => {
  const counts = new Map<string, number>();
  let incomplete = 0;
  let red = 0;
  for (const row of rows) {
    const result = fn(row);
    if (result.isIncomplete) incomplete += 1;
    if (result.redCount > 0) red += 1;
    for (const m of result.missing) counts.set(m.label, (counts.get(m.label) || 0) + 1);
  }
  return {
    total: rows.length,
    incomplete,
    red,
    byField: Array.from(counts.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count),
  };
};

// Literal Tailwind classes only — interpolated class names would be purged.
export const missingCellClass = (c: Completeness | undefined, key: string): string => {
  const field = c?.missing.find((m) => m.key === key);
  if (!field) return '';
  return field.severity === 'red'
    ? 'bg-red-50 text-red-700 font-medium'
    : 'bg-amber-50 text-amber-800 font-medium';
};

export const hasMissing = (c: Completeness | undefined, key: string): boolean =>
  Boolean(c?.missing.some((m) => m.key === key));

// Deep-link: dashboard widget pre-enables "Incomplete only" on a register.
export const incompleteOnlyStorageKey = (route: string): string =>
  `fitout:incompleteOnly:${route}`;

export const readIncompleteOnlyFlag = (route: string): boolean => {
  try {
    const key = incompleteOnlyStorageKey(route);
    const value = sessionStorage.getItem(key);
    if (value) sessionStorage.removeItem(key);
    return value === '1';
  } catch {
    return false;
  }
};

export const setIncompleteOnlyFlag = (route: string): void => {
  try {
    sessionStorage.setItem(incompleteOnlyStorageKey(route), '1');
  } catch {
    // sessionStorage unavailable — register opens unfiltered, chip still works.
  }
};

export type FieldInputType = 'text' | 'number' | 'date' | 'project' | 'gstRate' | 'allocations';

const FIELD_INPUTS: Record<string, FieldInputType> = {
  projectId: 'project',
  allocations: 'allocations',
  gstRate: 'gstRate',
  awardedValue: 'number', targetBudget: 'number', valueBeforeGst: 'number',
  amount: 'number', totalAmount: 'number', gstAmount: 'number',
  startDate: 'date', expectedCompletionDate: 'date', poDate: 'date',
  requiredPaymentDate: 'date', paymentDate: 'date', costDate: 'date', entryDate: 'date',
};

export const fieldInputType = (key: string): FieldInputType => FIELD_INPUTS[key] || 'text';

export const initialMissingValues = (
  record: Record<string, unknown>,
  missing: MissingField[],
): Record<string, string> =>
  Object.fromEntries(
    missing.map((m) => {
      const v = record[m.key];
      return [m.key, v === undefined || v === null || v === 0 ? '' : String(v)];
    }),
  );
