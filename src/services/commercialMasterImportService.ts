import * as XLSX from 'xlsx';
import type {
  CommercialProject,
  OtherProjectCost,
  PaymentRecord,
  PettyCashEntry,
  PurchaseOrder,
} from '../types/index.ts';
import {
  calculatePoValues,
  generateSequentialCode,
  OTHER_COST_CATEGORIES,
  OTHER_COST_ENTRY_TYPES,
  PAYMENT_CATEGORIES,
  PAYMENT_METHODS,
  PETTY_CASH_ENTRY_TYPES,
  PO_STATUSES,
  PROJECT_STATUSES,
  safeNum,
} from '../utils/commercialCalculations.ts';
import { parseSpreadsheetDate } from './quoteExportService.ts';
import { generateUid, nowIso, todayIsoDate } from '../utils/formatters.ts';

export type MasterRecordType = 'project' | 'po' | 'payment' | 'other_cost' | 'petty_cash';
export type MasterDuplicateStrategy = 'skip' | 'update' | 'import_new';

export const MASTER_CSV_HEADERS = [
  'Record Type',
  'Ref Code',
  'Date',
  'Project Code',
  'Project Name',
  'Client Name',
  'Location',
  'Project Manager',
  'Vendor / Payee',
  'Paid By / Holder',
  'Category',
  'Description',
  'Amount Before GST',
  'GST Rate %',
  'GST Amount',
  'Approved Variation',
  'Target Budget',
  'End / Due Date',
  'PO Number Link',
  'Payment Method',
  'Transaction Ref',
  'Entry Type',
  'Include in Margin',
  'Status',
  'Remarks',
] as const;

export const MASTER_CSV_SAMPLE_ROWS: Array<Array<string | number>> = [
  [
    'PROJECT',
    'PRJ-0001',
    '2026-12-01',
    'PRJ-0001',
    'Horizon HQ Interior Fit-Out',
    'Horizon Corp',
    'Mumbai',
    'Aravind K',
    '',
    '',
    '',
    'Complete 4th floor interior fit-out',
    2500000,
    '',
    '',
    150000,
    1900000,
    '2027-03-31',
    '',
    '',
    '',
    '',
    '',
    'Active',
    'Sample project row — replace or delete before uploading',
  ],
  [
    'PO',
    'PO-0001',
    '2026-12-05',
    'PRJ-0001',
    'Horizon HQ Interior Fit-Out',
    '',
    '',
    '',
    'Wood Craft Plywood',
    '',
    '',
    'Commercial plywood and laminates supply',
    400000,
    18,
    72000,
    '',
    '',
    '2026-12-25',
    '',
    '',
    '',
    '',
    '',
    'Open',
    'Sample PO row linked to PRJ-0001',
  ],
  [
    'PAYMENT',
    'PAY-0001',
    '2026-12-10',
    'PRJ-0001',
    'Horizon HQ Interior Fit-Out',
    '',
    '',
    '',
    'Wood Craft Plywood',
    '',
    'Material',
    'First tranche against plywood PO',
    200000,
    '',
    '',
    '',
    '',
    '',
    'PO-0001',
    'Bank Transfer',
    'UTR20261210001',
    '',
    '',
    'Posted',
    'Sample posted payment allocated to PO-0001',
  ],
  [
    'OTHER COST',
    'CST-0001',
    '2026-12-12',
    'PRJ-0001',
    'Horizon HQ Interior Fit-Out',
    '',
    '',
    '',
    'Local Hardware Store',
    'Ramesh',
    'Site Expenses',
    'Fasteners, tapes, and site consumables',
    12000,
    18,
    2160,
    '',
    '',
    '',
    '',
    '',
    '',
    'Project Cost',
    'Yes',
    '',
    'Sample site expense paid from Ramesh petty cash',
  ],
  [
    'PETTY CASH',
    'PC-0001',
    '2026-12-02',
    'PRJ-0001',
    'Horizon HQ Interior Fit-Out',
    '',
    '',
    '',
    '',
    'Ramesh',
    '',
    'Opening site petty cash float',
    30000,
    '',
    '',
    '',
    '',
    '',
    '',
    'Cash',
    'VCH-1001',
    'Received',
    '',
    '',
    'Sample float received by Ramesh (auto-netted with CST-0001)',
  ],
];

function csvEscape(v: string | number): string {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildMasterCsvTemplateString(includeSampleRows = true): string {
  const rows: Array<Array<string | number>> = [[...MASTER_CSV_HEADERS]];
  if (includeSampleRows) {
    MASTER_CSV_SAMPLE_ROWS.forEach((r) => rows.push([...r]));
  }
  return rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
}

export function downloadCommercialMasterCsvTemplate(includeSampleRows = true): void {
  const csv = buildMasterCsvTemplateString(includeSampleRows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = includeSampleRows
    ? `FitOutRate_Commercial_Master_Template.csv`
    : `FitOutRate_Commercial_Master_Blank_Template.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadCommercialMasterExcelTemplate(includeSampleRows = true): void {
  const wb = XLSX.utils.book_new();
  const dataRows: Array<Array<string | number>> = [[...MASTER_CSV_HEADERS]];
  if (includeSampleRows) {
    MASTER_CSV_SAMPLE_ROWS.forEach((r) => dataRows.push([...r]));
  }
  const ws = XLSX.utils.aoa_to_sheet(dataRows);
  ws['!cols'] = [
    { wch: 13 }, { wch: 13 }, { wch: 12 }, { wch: 13 }, { wch: 28 },
    { wch: 18 }, { wch: 14 }, { wch: 16 }, { wch: 22 }, { wch: 16 },
    { wch: 15 }, { wch: 32 }, { wch: 17 }, { wch: 11 }, { wch: 13 },
    { wch: 17 }, { wch: 15 }, { wch: 14 }, { wch: 15 }, { wch: 15 },
    { wch: 18 }, { wch: 14 }, { wch: 16 }, { wch: 13 }, { wch: 34 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Master Data');

  const guideRows = [
    ['RECORD TYPE', 'REQUIRED FIELDS', 'ALLOWED VALUES / NOTES'],
    ['PROJECT', 'Project Name', 'Date = Start Date, Amount Before GST = Awarded Value, Approved Variation, Target Budget, End / Due Date = Completion Date, Status = Active | On Hold | Completed.'],
    ['PO', 'Ref Code (PO#), Project Code/Name, Vendor / Payee, Amount Before GST', 'Date = PO Date, GST Rate % (or GST Amount), End / Due Date = Required Payment Date, Status = Open | Partially Paid | Fully Paid | Closed | Cancelled.'],
    ['PAYMENT', 'Project Code/Name, Vendor / Payee, Amount Before GST', 'Date = Payment Date, Category = Material | Labour | Subcontract | Transport | Site Expense | Other, PO Number Link allocates payment to that PO, Payment Method, Transaction Ref, Status = Posted | Draft | Reversed (defaults to Posted).'],
    ['OTHER COST', 'Project Code/Name, Description, Amount Before GST', 'Paid By / Holder maps automatically to Petty Cash Ledger. Category = Labour | Transport | Equipment | Site Expenses | Design | Subcontract | Other. Entry Type = Project Cost | Payment Only | Informational. Include in Margin = Yes | No. PO Number Link prevents double-counting.'],
    ['PETTY CASH', 'Paid By / Holder, Amount Before GST', 'Entry Type = Received (+) | Returned (-) | Adjustment (+/-). Project Code/Name optional. Payment Method defaults to Cash. Balances auto-match Other Cost "Paid By / Holder" case-insensitively.'],
    ['DATE FORMAT', 'YYYY-MM-DD', 'e.g. 2026-12-15 (Excel dates and DD/MM/YYYY are also parsed automatically).'],
    ['CROSS-LINKING', 'Upload order is automatic', 'Projects in this file are processed first, then POs, then Payments, Other Costs, and Petty Cash — so you can link new rows within the same upload.'],
  ];
  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 16 }, { wch: 46 }, { wch: 90 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Field Guide');

  XLSX.writeFile(wb, `FitOutRate_Commercial_Master_Template.xlsx`);
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function normHdr(s: string): string {
  return String(s || '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
}

export function normalizeMasterRecordType(raw: unknown): MasterRecordType | null {
  const s = normHdr(String(raw ?? ''));
  if (!s) return null;
  if (s === 'project' || s === 'projects' || s === 'project register' || s === 'prj') return 'project';
  if (s === 'po' || s === 'pos' || s === 'purchase order' || s === 'purchase orders') return 'po';
  if (s === 'payment' || s === 'payments' || s === 'pay' || s === 'payment register') return 'payment';
  if (
    s === 'other cost' ||
    s === 'other costs' ||
    s === 'other project cost' ||
    s === 'other project costs' ||
    s === 'cost' ||
    s === 'expense' ||
    s === 'other' ||
    s === 'cst'
  ) {
    return 'other_cost';
  }
  if (
    s === 'petty cash' ||
    s === 'petty' ||
    s === 'petty cash ledger' ||
    s === 'cash' ||
    s === 'pc'
  ) {
    return 'petty_cash';
  }
  return null;
}

const COLUMN_ALIASES: Record<string, string[]> = {
  recordType: ['record type', 'type', 'register', 'module', 'section'],
  refCode: ['ref code', 'ref', 'code', 'id', 'po number', 'payment ref', 'cost ref', 'entry ref', 'voucher'],
  date: ['date', 'entry date', 'start date', 'po date', 'payment date', 'cost date'],
  projectCode: ['project code', 'project id', 'prj code'],
  projectName: ['project name', 'project', 'site name', 'site'],
  clientName: ['client name', 'client', 'customer', 'firm'],
  location: ['location', 'city', 'site location', 'address'],
  projectManager: ['project manager', 'pm', 'manager', 'lead'],
  vendorName: ['vendor payee', 'vendor / payee', 'vendor name', 'vendor', 'payee', 'supplier', 'party'],
  paidByOrHolder: ['paid by holder', 'paid by / holder', 'paid by', 'holder', 'holder name', 'custodian', 'spent by', 'person'],
  category: ['category', 'head', 'expense head'],
  description: ['description', 'particulars', 'narration', 'scope', 'item'],
  amount: ['amount before gst', 'amount', 'value before gst', 'awarded value', 'paid amount', 'value', 'base amount'],
  gstRate: ['gst rate %', 'gst rate', 'gst %', 'gst percent', 'tax %'],
  gstAmount: ['gst amount', 'gst', 'tax amount', 'tax'],
  approvedVariation: ['approved variation', 'variation', 'variations', 'vo'],
  targetBudget: ['target budget', 'budget', 'estimated cost'],
  endDueDate: ['end due date', 'end / due date', 'due date', 'expected completion', 'completion date', 'required payment date'],
  poLink: ['po number link', 'po link', 'linked po', 'allocate to po', 'po no link'],
  method: ['payment method', 'method', 'mode', 'payment mode'],
  transactionRef: ['transaction ref', 'utr', 'cheque no', 'utr cheque', 'receipt no', 'voucher ref'],
  entryType: ['entry type', 'classification', 'cash type'],
  includeInMargin: ['include in margin', 'in margin', 'margin'],
  status: ['status', 'state'],
  remarks: ['remarks', 'notes', 'comment', 'comments'],
};

// Generic one-word aliases must never substring-match another column:
// "Project Code" is not the Ref Code, "End / Due Date" is not the Date,
// "GST Amount" is not the Amount, "Transaction Ref" is not the Ref Code.
const GENERIC_ALIASES = new Set([
  'code', 'id', 'ref', 'date', 'amount', 'project', 'name', 'site', 'firm',
  'lead', 'head', 'party', 'person', 'mode', 'state', 'margin', 'other',
  'type', 'value', 'budget', 'manager', 'holder', 'vendor', 'payee',
  'client', 'location', 'category', 'status', 'method', 'description',
  'remarks', 'notes', 'voucher', 'customer', 'supplier', 'city', 'address',
  'scope', 'item', 'register', 'module', 'section', 'classification',
]);

function resolveCell(row: Record<string, unknown>, fieldKey: keyof typeof COLUMN_ALIASES): unknown {
  const aliases = COLUMN_ALIASES[fieldKey];
  const entries = Object.entries(row).map(([k, v]) => [normHdr(k), v] as const);
  // Exact match, in alias-priority order (not column order), so
  // "Amount Before GST" beats a plain "Amount" column wherever it sits.
  for (const alias of aliases) {
    const hit = entries.find(([nk]) => nk === alias);
    if (hit) return hit[1];
  }
  // Substring match only for specific multi-word aliases, on word boundaries.
  for (const alias of aliases) {
    if (alias.length < 5 || GENERIC_ALIASES.has(alias)) continue;
    const hit = entries.find(([nk]) => ` ${nk} `.includes(` ${alias} `));
    if (hit) return hit[1];
  }
  return '';
}

const cellStr = (row: Record<string, unknown>, key: keyof typeof COLUMN_ALIASES): string =>
  String(resolveCell(row, key) ?? '').trim();

// Sheet synonyms -> canonical values. Unrecognized non-blank values warn
// instead of silently defaulting (a Labour payment defaulted to Material
// reads as a red "unallocated" missing item).
function matchEnum<T extends string>(
  raw: string,
  allowed: readonly T[],
  synonyms: Record<string, T>,
): { value: T | null; recognized: boolean } {
  const key = raw.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  if (!key) return { value: null, recognized: true };
  const exact = allowed.find((a) => a.toLowerCase() === key);
  if (exact) return { value: exact, recognized: true };
  if (synonyms[key]) return { value: synonyms[key], recognized: true };
  return { value: null, recognized: false };
}

const PROJECT_STATUS_SYNONYMS: Record<string, CommercialProject['status']> = {
  complete: 'Completed', done: 'Completed', finished: 'Completed', close: 'Closed',
  hold: 'On Hold', 'on-hold': 'On Hold', running: 'Active', ongoing: 'Active', live: 'Active',
};
const PO_STATUS_SYNONYMS: Record<string, PurchaseOrder['status']> = {
  paid: 'Fully Paid', 'full paid': 'Fully Paid', partial: 'Partially Paid',
  'part paid': 'Partially Paid', cancel: 'Cancelled', canceled: 'Cancelled',
  void: 'Cancelled', pending: 'Open', issued: 'Open',
};
const PAYMENT_CATEGORY_SYNONYMS: Record<string, PaymentRecord['category']> = {
  materials: 'Material', 'material supply': 'Material', labor: 'Labour',
  'labour payment': 'Labour', wages: 'Labour', subcontractor: 'Subcontract',
  'sub contract': 'Subcontract', transportation: 'Transport', freight: 'Transport',
  'site expenses': 'Site Expense', 'site exp': 'Site Expense', misc: 'Other',
};
const OTHER_COST_CATEGORY_SYNONYMS: Record<string, OtherProjectCost['category']> = {
  'site expense': 'Site Expenses', 'site exp': 'Site Expenses', labor: 'Labour',
  wages: 'Labour', subcontractor: 'Subcontract', 'sub contract': 'Subcontract',
  transportation: 'Transport', freight: 'Transport', materials: 'Other',
  material: 'Other', misc: 'Other',
};

function matchMethod(raw: string): { value: PaymentRecord['method'] | null; recognized: boolean } {
  const key = raw.trim().toLowerCase();
  if (!key) return { value: null, recognized: true };
  const exact = PAYMENT_METHODS.find((m) => m.toLowerCase() === key);
  if (exact) return { value: exact, recognized: true };
  if (key.includes('cash')) return { value: 'Cash', recognized: true };
  if (key.includes('cheque') || key.includes('check') || key === 'dd') {
    return { value: 'Cheque', recognized: true };
  }
  if (key.includes('neft')) return { value: 'NEFT', recognized: true };
  if (key.includes('rtgs')) return { value: 'RTGS', recognized: true };
  if (key.includes('imps')) return { value: 'IMPS', recognized: true };
  if (key.includes('upi') || key.includes('gpay') || key.includes('phonepe') ||
      key.includes('bank') || key.includes('transfer') || key === 'ft') {
    return { value: 'Bank Transfer', recognized: true };
  }
  if (key === 'other') return { value: 'Other', recognized: true };
  return { value: null, recognized: false };
}

// Excel %-formatted cells arrive as fractions (0.18 for 18%).
const normalizeGstRate = (rate: number): number =>
  rate > 0 && rate < 1 ? round2(rate * 100) : Math.max(0, rate);

export interface MasterImportPreviewItem<T> {
  rowNumber: number;
  recordType: MasterRecordType;
  label: string;
  record: T;
  errors: string[];
  warnings: string[];
  isDuplicate: boolean;
  existingId?: string;
}

export interface MasterCommercialImportPlan {
  projects: MasterImportPreviewItem<CommercialProject>[];
  pos: MasterImportPreviewItem<PurchaseOrder>[];
  payments: MasterImportPreviewItem<PaymentRecord>[];
  otherCosts: MasterImportPreviewItem<OtherProjectCost>[];
  pettyCash: MasterImportPreviewItem<PettyCashEntry>[];
  unknownRows: Array<{ rowNumber: number; rawType: string; error: string }>;
  totalRows: number;
  totalErrors: number;
  totalDuplicates: number;
}

const normKey = (v: string): string => v.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');

function findProjectMatch(
  code: string,
  name: string,
  pool: CommercialProject[]
): CommercialProject | undefined {
  const c = normKey(code);
  const n = normKey(name);
  if (c) {
    const byCode = pool.find((p) => normKey(p.projectCode) === c || normKey(p.id) === c);
    if (byCode) return byCode;
  }
  if (n) {
    return pool.find((p) => normKey(p.projectName) === n || normKey(p.projectCode) === n);
  }
  return undefined;
}

function findPoMatch(
  poRef: string,
  pool: PurchaseOrder[],
  projectId?: string
): PurchaseOrder | undefined {
  const clean = poRef.trim().toLowerCase().replace(/^#/, '');
  if (!clean) return undefined;
  let candidates = pool.filter(
    (p) => p.poNumber.trim().toLowerCase() === clean || p.id.toLowerCase() === clean
  );
  if (candidates.length === 0 && /\d/.test(clean)) {
    // Bare number link ("601") for an entity-prefixed PO ("AITI-601").
    candidates = pool.filter((p) => {
      const num = p.poNumber.trim().toLowerCase();
      return num.endsWith(`-${clean}`) || num.endsWith(`/${clean}`);
    });
  }
  if (candidates.length === 0) return undefined;
  // Same PO number can exist under different projects/entities: the payment's
  // own project wins; otherwise the most recently imported row wins.
  return (
    candidates.find((p) => projectId && p.projectId === projectId) ||
    candidates[candidates.length - 1]
  );
}

/**
 * Pure planner that parses unified multi-register CSV/Excel rows into validated records
 * for all 5 commercial registers, resolving cross-links (PROJECT -> PO -> PAYMENT / OTHER COST / PETTY CASH)
 * across BOTH existing records and rows inside the same uploaded file.
 */
export function buildCommercialMasterImportPlan(
  rawRows: Record<string, unknown>[],
  existing: {
    projects: CommercialProject[];
    purchaseOrders: PurchaseOrder[];
    payments: PaymentRecord[];
    otherCosts: OtherProjectCost[];
    pettyCashEntries: PettyCashEntry[];
  },
  strategy: MasterDuplicateStrategy = 'skip'
): MasterCommercialImportPlan {
  const ts = nowIso();
  const today = todayIsoDate();

  const projects: MasterImportPreviewItem<CommercialProject>[] = [];
  const pos: MasterImportPreviewItem<PurchaseOrder>[] = [];
  const payments: MasterImportPreviewItem<PaymentRecord>[] = [];
  const otherCosts: MasterImportPreviewItem<OtherProjectCost>[] = [];
  const pettyCash: MasterImportPreviewItem<PettyCashEntry>[] = [];
  const unknownRows: Array<{ rowNumber: number; rawType: string; error: string }> = [];

  const buckets: Array<{ rowNumber: number; type: MasterRecordType; row: Record<string, unknown> }> = [];
  rawRows.forEach((row, idx) => {
    const hasAnyValue = Object.values(row).some((v) => String(v ?? '').trim() !== '');
    if (!hasAnyValue) return;
    const rawType = String(resolveCell(row, 'recordType') ?? '').trim();
    const rowNumber = idx + 2;
    const type = normalizeMasterRecordType(rawType);
    if (!type) {
      unknownRows.push({
        rowNumber,
        rawType: rawType || '(empty)',
        error: `Unknown Record Type "${rawType || '(blank)'}". Use PROJECT, PO, PAYMENT, OTHER COST, or PETTY CASH.`,
      });
      return;
    }
    buckets.push({ rowNumber, type, row });
  });

  // Track virtual pools so rows inside the same CSV can reference earlier/sibling rows!
  const virtualProjects: CommercialProject[] = [...existing.projects];
  const virtualPos: PurchaseOrder[] = [...existing.purchaseOrders];

  const projCodes = existing.projects.map((p) => p.projectCode);
  const payCodes = existing.payments.map((p) => p.paymentRef);
  const costCodes = existing.otherCosts.map((c) => c.costRef);
  const pcCodes = existing.pettyCashEntries.map((c) => c.entryRef);

  // Update mode must never blank out data already in the app (often filled
  // via the missing-data modal) just because the sheet cell is empty.
  // Blank sheet cell = "not provided", not "clear this field".
  const updating = strategy === 'update';
  const keepStr = (imported: string, existingValue?: string): string =>
    imported || (updating ? existingValue || '' : '');
  const keepNum = (imported: number, existingValue?: number): number =>
    imported !== 0 ? imported : updating ? existingValue || 0 : 0;
  const importDate = (
    row: Record<string, unknown>,
    warnings: string[],
    label: string,
    existingValue?: string,
  ): string => {
    const raw = resolveCell(row, 'date');
    const parsed = parseSpreadsheetDate(raw);
    if (parsed) return parsed;
    if (String(raw ?? '').trim()) {
      warnings.push(`${label} "${String(raw).trim()}" could not be parsed — ${updating && existingValue ? 'kept existing date' : 'used today'}.`);
    }
    return updating && existingValue ? existingValue : today;
  };
  const importEndDate = (
    row: Record<string, unknown>,
    warnings: string[],
    existingValue?: string,
  ): string => {
    const raw = resolveCell(row, 'endDueDate');
    const parsed = parseSpreadsheetDate(raw);
    if (parsed) return parsed;
    if (String(raw ?? '').trim()) {
      warnings.push(`End / Due Date "${String(raw).trim()}" could not be parsed — ${updating && existingValue ? 'kept existing date' : 'left blank'}.`);
    }
    return updating ? existingValue || '' : '';
  };
  // Rows repeated inside the same file are duplicates too, not only rows
  // that already exist in the app.
  const seenProjects = new Map<string, CommercialProject>();
  const seenPos = new Map<string, PurchaseOrder>();
  const seenPayments = new Map<string, PaymentRecord>();
  const seenCosts = new Map<string, OtherProjectCost>();
  const seenPetty = new Map<string, PettyCashEntry>();

  // PASS 1: PROJECTS
  for (const item of buckets.filter((b) => b.type === 'project')) {
    const { row, rowNumber } = item;
    const errors: string[] = [];
    const warnings: string[] = [];
    const refCode = cellStr(row, 'refCode');
    const projCodeRaw = cellStr(row, 'projectCode');
    const projectCode = projCodeRaw || refCode || generateSequentialCode(projCodes, 'PRJ');
    if (projCodeRaw || refCode || !existing.projects.some((p) => p.projectCode === projectCode)) {
      projCodes.push(projectCode);
    }
    const clientName = cellStr(row, 'clientName');
    const projectNameRaw = cellStr(row, 'projectName');

    // Duplicate = same code, or same name with a compatible client. Two
    // projects sharing a name but with different clients are distinct.
    const dup =
      existing.projects.find(
        (p) => projectCode && normKey(p.projectCode) === normKey(projectCode)
      ) ||
      existing.projects.find(
        (p) =>
          projectNameRaw &&
          normKey(p.projectName) === normKey(projectNameRaw) &&
          (!clientName || !p.clientName || normKey(p.clientName) === normKey(clientName))
      ) ||
      seenProjects.get(normKey(projectCode)) ||
      (projectNameRaw ? seenProjects.get(`name:${normKey(projectNameRaw)}`) : undefined);
    const projectName = keepStr(projectNameRaw, dup?.projectName);
    if (!projectName) errors.push('Project Name is required.');

    const rawStatus = cellStr(row, 'status');
    const statusMatch = matchEnum(rawStatus, PROJECT_STATUSES, PROJECT_STATUS_SYNONYMS);
    if (!statusMatch.recognized) warnings.push(`Status "${rawStatus}" defaulted to Active.`);
    const status = statusMatch.value || (updating && dup ? dup.status : 'Active');

    const record: CommercialProject = {
      ...(updating && dup ? dup : ({} as CommercialProject)),
      id: dup && updating ? dup.id : generateUid('prj'),
      projectCode,
      projectName,
      clientName: keepStr(clientName, dup?.clientName),
      location: keepStr(cellStr(row, 'location'), dup?.location),
      projectManager: keepStr(cellStr(row, 'projectManager'), dup?.projectManager),
      awardedValue: Math.max(0, keepNum(safeNum(resolveCell(row, 'amount')), dup?.awardedValue)),
      approvedVariationValue: keepNum(
        safeNum(resolveCell(row, 'approvedVariation')),
        dup?.approvedVariationValue
      ),
      targetBudget: Math.max(0, keepNum(safeNum(resolveCell(row, 'targetBudget')), dup?.targetBudget)),
      startDate: importDate(row, warnings, 'Start Date', dup?.startDate),
      expectedCompletionDate: importEndDate(row, warnings, dup?.expectedCompletionDate),
      status,
      remarks: keepStr(cellStr(row, 'remarks'), dup?.remarks),
      customFields: updating && dup ? dup.customFields || {} : {},
      createdAt: updating && dup ? dup.createdAt : ts,
      updatedAt: ts,
    };

    if (errors.length === 0) {
      seenProjects.set(normKey(projectCode), record);
      if (projectName) seenProjects.set(`name:${normKey(projectName)}`, record);
      if (dup && updating) {
        const idx = virtualProjects.findIndex((p) => p.id === dup.id);
        if (idx >= 0) virtualProjects[idx] = record;
        else virtualProjects.push(record);
      } else if (!(dup && strategy === 'skip')) {
        virtualProjects.push(record);
      }
    }

    projects.push({
      rowNumber,
      recordType: 'project',
      label: `${record.projectCode} — ${record.projectName || '(no name)'}`,
      record,
      errors,
      warnings,
      isDuplicate: Boolean(dup),
      existingId: dup?.id,
    });
  }

  // PASS 2: PURCHASE ORDERS
  for (const item of buckets.filter((b) => b.type === 'po')) {
    const { row, rowNumber } = item;
    const errors: string[] = [];
    const warnings: string[] = [];
    const poNumber = cellStr(row, 'refCode') || cellStr(row, 'poLink');
    const projCode = cellStr(row, 'projectCode');
    const projName = cellStr(row, 'projectName');
    const matchedProj = findProjectMatch(projCode, projName, virtualProjects);
    const vendorNameRaw = cellStr(row, 'vendorName');

    // Match order: (1) PO number + project, (2) row repeated in this file,
    // (3) in Update mode a UNIQUE Ref Code match — entity-prefixed refs
    // (AITI-605, CREDMILL-…) are unique keys, so a project code/name alias
    // mismatch must update that PO, never create a duplicate under the
    // alias project. Only when the same number genuinely exists under
    // several projects does the project decide; in Skip mode that stays a
    // separate PO.
    const sameNumber = existing.purchaseOrders.filter(
      (po) => poNumber && normKey(po.poNumber) === normKey(poNumber)
    );
    const dup =
      sameNumber.find((po) => matchedProj && po.projectId === matchedProj.id) ||
      (matchedProj ? seenPos.get(`${normKey(poNumber)}|${matchedProj.id}`) : undefined) ||
      (updating ? seenPos.get(normKey(poNumber)) : undefined) ||
      (sameNumber.length === 1 && (updating || (!projCode && !projName))
        ? sameNumber[0]
        : undefined);
    if (!dup && sameNumber.length > 0 && matchedProj) {
      warnings.push(
        `PO number "${poNumber}" also exists under another project — imported as a separate PO.`
      );
    }
    if (dup && updating && matchedProj && dup.projectId !== matchedProj.id) {
      const existingProj = virtualProjects.find((p) => p.id === dup.projectId);
      warnings.push(
        `PO "${poNumber}" matched by Ref Code; sheet project "${projName || projCode}" differs from app project "${existingProj?.projectName || dup.projectId}" — remapped to sheet project.`
      );
    }
    // Sheet project is authoritative (Master Project Data mapping): in
    // Update mode a Ref-Code-matched PO is remapped to the sheet project,
    // fixing alias/duplicate project links. Blank sheet project keeps existing.
    const projectId =
      matchedProj?.id || (updating && dup ? dup.projectId : '');
    const vendorName = keepStr(vendorNameRaw, dup?.vendorName);

    if (!poNumber) errors.push('PO Number (Ref Code) is required.');
    if (!projectId) {
      errors.push(`Project "${projCode || projName || '(blank)'}" not found in app or CSV.`);
    }
    if (!vendorName) errors.push('Vendor / Payee is required.');

    const rawStatus = cellStr(row, 'status');
    const statusMatch = matchEnum(rawStatus, PO_STATUSES, PO_STATUS_SYNONYMS);
    if (!statusMatch.recognized) warnings.push(`PO Status "${rawStatus}" defaulted to Open.`);
    const status = statusMatch.value || (updating && dup ? dup.status : 'Open');

    const beforeGstRaw = Math.max(0, safeNum(resolveCell(row, 'amount')));
    const beforeGst = keepNum(beforeGstRaw, dup?.valueBeforeGst);
    if (beforeGst <= 0) {
      if (status === 'Cancelled') {
        warnings.push('Cancelled PO imported with \u20B90 amount (blank in source).');
      } else {
        errors.push('Amount Before GST must be greater than zero.');
      }
    }

    const rawGstRate = cellStr(row, 'gstRate');
    const rawGstAmt = cellStr(row, 'gstAmount');
    let effectiveGstRate = 0;
    if (rawGstRate === '' && rawGstAmt === '' && updating && dup) {
      effectiveGstRate = dup.gstRate;
    } else if (rawGstRate !== '' && normalizeGstRate(safeNum(rawGstRate)) > 0) {
      effectiveGstRate = normalizeGstRate(safeNum(rawGstRate));
    } else if (rawGstAmt !== '' && safeNum(rawGstAmt) > 0 && beforeGst > 0) {
      // Rate cell blank or formula-0 but GST amount filled: derive the rate
      // instead of importing GST 0% and flagging it missing.
      effectiveGstRate = round2((safeNum(rawGstAmt) / beforeGst) * 100);
    }

    const vals = calculatePoValues({
      valueBeforeGst: beforeGst,
      gstRate: effectiveGstRate,
      adjustmentAmount: updating && dup ? dup.adjustmentAmount : 0,
    });

    const record: PurchaseOrder = {
      ...(updating && dup ? dup : ({} as PurchaseOrder)),
      id: dup && updating ? dup.id : generateUid('po'),
      poNumber,
      poDate: importDate(row, warnings, 'PO Date', dup?.poDate),
      projectId,
      vendorName,
      description: keepStr(cellStr(row, 'description'), dup?.description),
      ...vals,
      requiredPaymentDate: importEndDate(row, warnings, dup?.requiredPaymentDate),
      status,
      remarks: keepStr(cellStr(row, 'remarks'), dup?.remarks),
      createdAt: updating && dup ? dup.createdAt : ts,
      updatedAt: ts,
    };

    if (errors.length === 0) {
      seenPos.set(`${normKey(poNumber)}|${projectId}`, record);
      if (!seenPos.has(normKey(poNumber))) seenPos.set(normKey(poNumber), record);
      if (dup && updating) {
        const idx = virtualPos.findIndex((po) => po.id === dup.id);
        if (idx >= 0) virtualPos[idx] = record;
        else virtualPos.push(record);
      } else if (!(dup && strategy === 'skip')) {
        virtualPos.push(record);
      }
    }

    pos.push({
      rowNumber,
      recordType: 'po',
      label: `${record.poNumber || '(no PO#)'} — ${vendorName || '—'} (${matchedProj?.projectName || 'No Project'})`,
      record,
      errors,
      warnings,
      isDuplicate: Boolean(dup),
      existingId: dup?.id,
    });
  }

  // PASS 3: PAYMENTS
  for (const item of buckets.filter((b) => b.type === 'payment')) {
    const { row, rowNumber } = item;
    const errors: string[] = [];
    const warnings: string[] = [];
    const refRaw = cellStr(row, 'refCode');
    const paymentRef = refRaw || generateSequentialCode(payCodes, 'PAY');
    payCodes.push(paymentRef);

    const dup =
      existing.payments.find((pay) => normKey(pay.paymentRef) === normKey(paymentRef)) ||
      seenPayments.get(normKey(paymentRef));
    const projCode = cellStr(row, 'projectCode');
    const projName = cellStr(row, 'projectName');
    const matchedProj = findProjectMatch(projCode, projName, virtualProjects);
    const projectId = matchedProj?.id || (updating && dup ? dup.projectId : '');
    const vendorName = keepStr(cellStr(row, 'vendorName'), dup?.vendorName);
    const amount = keepNum(safeNum(resolveCell(row, 'amount')), dup?.amount);

    if (!projectId) {
      errors.push(`Project "${projCode || projName || '(blank)'}" not found in app or CSV.`);
    }
    if (!vendorName) errors.push('Vendor / Payee is required.');
    if (Math.abs(amount) <= 0) errors.push('Amount must be non-zero.');

    const poLinkRef = cellStr(row, 'poLink');
    const matchedPo = poLinkRef ? findPoMatch(poLinkRef, virtualPos, projectId) : undefined;
    if (poLinkRef && !matchedPo) {
      warnings.push(
        updating && dup && (dup.allocations || []).length > 0
          ? `PO "${poLinkRef}" not found — kept existing PO allocation.`
          : `PO "${poLinkRef}" not found — payment will be unallocated.`
      );
    }
    const allocations = matchedPo
      ? [{ poId: matchedPo.id, amount: round2(Math.abs(amount)) }]
      : updating && dup
        ? dup.allocations || []
        : [];

    const rawCat = cellStr(row, 'category');
    const catMatch = matchEnum(rawCat, PAYMENT_CATEGORIES, PAYMENT_CATEGORY_SYNONYMS);
    if (!catMatch.recognized) {
      warnings.push(`Category "${rawCat}" not recognized — defaulted to Material.`);
    }
    const category = catMatch.value || (updating && dup ? dup.category : 'Material');
    const rawMethod = cellStr(row, 'method');
    const methodMatch = matchMethod(rawMethod);
    if (!methodMatch.recognized) {
      warnings.push(`Payment Method "${rawMethod}" not recognized — defaulted to Bank Transfer.`);
    }
    const method = methodMatch.value || (updating && dup ? dup.method : 'Bank Transfer');
    const rawStatus = cellStr(row, 'status').toLowerCase();
    const status: PaymentRecord['status'] =
      rawStatus === 'draft'
        ? 'Draft'
        : rawStatus === 'reversed' || rawStatus === 'reverse'
          ? 'Reversed'
          : rawStatus === 'posted' || rawStatus === 'paid' || rawStatus === 'completed'
            ? 'Posted'
            : updating && dup
              ? dup.status
              : 'Posted';
    if (rawStatus && !['draft', 'reversed', 'reverse', 'posted', 'paid', 'completed'].includes(rawStatus)) {
      warnings.push(`Payment Status "${rawStatus}" defaulted to ${status}.`);
    }

    const record: PaymentRecord = {
      ...(updating && dup ? dup : ({} as PaymentRecord)),
      id: dup && updating ? dup.id : generateUid('pay'),
      paymentRef,
      paymentDate: importDate(row, warnings, 'Payment Date', dup?.paymentDate),
      projectId,
      vendorName,
      description: keepStr(cellStr(row, 'description'), dup?.description),
      category,
      amount: round2(amount),
      method,
      transactionRef: keepStr(cellStr(row, 'transactionRef'), dup?.transactionRef),
      status,
      allocations,
      remarks: keepStr(cellStr(row, 'remarks'), dup?.remarks),
      createdAt: updating && dup ? dup.createdAt : ts,
      updatedAt: ts,
    };
    if (errors.length === 0) seenPayments.set(normKey(paymentRef), record);

    payments.push({
      rowNumber,
      recordType: 'payment',
      label: `${record.paymentRef} — ${vendorName || '—'} (${record.amount})${matchedPo ? ` → ${matchedPo.poNumber}` : ''}`,
      record,
      errors,
      warnings,
      isDuplicate: Boolean(dup),
      existingId: dup?.id,
    });
  }

  // PASS 4: OTHER PROJECT COSTS
  for (const item of buckets.filter((b) => b.type === 'other_cost')) {
    const { row, rowNumber } = item;
    const errors: string[] = [];
    const warnings: string[] = [];
    const refRaw = cellStr(row, 'refCode');
    const costRef = refRaw || generateSequentialCode(costCodes, 'CST');
    costCodes.push(costRef);
    const dup =
      existing.otherCosts.find((c) => normKey(c.costRef) === normKey(costRef)) ||
      seenCosts.get(normKey(costRef));

    const projCode = cellStr(row, 'projectCode');
    const projName = cellStr(row, 'projectName');
    const matchedProj = findProjectMatch(projCode, projName, virtualProjects);
    const projectId = matchedProj?.id || (updating && dup ? dup.projectId : '');
    const description = keepStr(cellStr(row, 'description'), dup?.description);

    if (!projectId) {
      errors.push(`Project "${projCode || projName || '(blank)'}" not found in app or CSV.`);
    }
    if (!description) errors.push('Description is required.');

    const beforeRaw = Math.max(0, safeNum(resolveCell(row, 'amount')));
    const before = keepNum(beforeRaw, dup?.amountBeforeGst);
    const rawGstAmt = cellStr(row, 'gstAmount');
    const rawGstRate = cellStr(row, 'gstRate');
    let gstAmount = 0;
    if (rawGstAmt !== '' && safeNum(rawGstAmt) > 0) {
      gstAmount = safeNum(rawGstAmt);
    } else if (rawGstRate !== '' && normalizeGstRate(safeNum(rawGstRate)) > 0) {
      // GST amount cell blank or formula-0 but rate filled.
      gstAmount = round2((before * normalizeGstRate(safeNum(rawGstRate))) / 100);
    } else if (rawGstAmt === '' && rawGstRate === '' && updating && dup) {
      // Keep the existing GST proportion if the base amount changed.
      gstAmount =
        dup.amountBeforeGst > 0 && before !== dup.amountBeforeGst
          ? round2((before * dup.gstAmount) / dup.amountBeforeGst)
          : dup.gstAmount;
    }

    const poLinkRef = cellStr(row, 'poLink');
    const matchedPo = poLinkRef ? findPoMatch(poLinkRef, virtualPos, projectId) : undefined;
    if (poLinkRef && !matchedPo) {
      warnings.push(
        updating && dup?.linkedPoId
          ? `Linked PO "${poLinkRef}" not found — kept existing PO link.`
          : `Linked PO "${poLinkRef}" not found — cost imported unlinked.`
      );
    }

    const rawCat = cellStr(row, 'category');
    const catMatch = matchEnum(rawCat, OTHER_COST_CATEGORIES, OTHER_COST_CATEGORY_SYNONYMS);
    if (!catMatch.recognized) {
      warnings.push(`Category "${rawCat}" not recognized — defaulted to Site Expenses.`);
    }
    const category = catMatch.value || (updating && dup ? dup.category : 'Site Expenses');
    const rawEntry = cellStr(row, 'entryType');
    const entryMatch = matchEnum(rawEntry, OTHER_COST_ENTRY_TYPES, {});
    if (!entryMatch.recognized) {
      warnings.push(`Entry Type "${rawEntry}" defaulted to Project Cost.`);
    }
    const entryType = entryMatch.value || (updating && dup ? dup.entryType : 'Project Cost');
    const rawInc = cellStr(row, 'includeInMargin').toLowerCase();
    const includeInMargin = rawInc
      ? !['no', 'false', '0', 'n'].includes(rawInc)
      : updating && dup
        ? dup.includeInMargin
        : true;
    const paidBy = keepStr(cellStr(row, 'paidByOrHolder'), dup?.paidBy);

    const record: OtherProjectCost = {
      ...(updating && dup ? dup : ({} as OtherProjectCost)),
      id: dup && updating ? dup.id : generateUid('cst'),
      costRef,
      costDate: importDate(row, warnings, 'Cost Date', dup?.costDate),
      projectId,
      category,
      description,
      vendorName: keepStr(cellStr(row, 'vendorName'), dup?.vendorName),
      paidBy: paidBy || undefined,
      amountBeforeGst: round2(before),
      gstAmount: round2(gstAmount),
      totalAmount: round2(before + gstAmount),
      includeInMargin,
      entryType,
      linkedPoId: matchedPo?.id || (updating ? dup?.linkedPoId : undefined),
      remarks: keepStr(cellStr(row, 'remarks'), dup?.remarks),
      createdAt: updating && dup ? dup.createdAt : ts,
      updatedAt: ts,
    };
    if (errors.length === 0) seenCosts.set(normKey(costRef), record);

    otherCosts.push({
      rowNumber,
      recordType: 'other_cost',
      label: `${record.costRef} — ${description || '—'}${paidBy ? ` (Paid by: ${paidBy})` : ''}`,
      record,
      errors,
      warnings,
      isDuplicate: Boolean(dup),
      existingId: dup?.id,
    });
  }

  // PASS 5: PETTY CASH LEDGER
  for (const item of buckets.filter((b) => b.type === 'petty_cash')) {
    const { row, rowNumber } = item;
    const errors: string[] = [];
    const warnings: string[] = [];
    const refRaw = cellStr(row, 'refCode');
    const entryRef = refRaw || generateSequentialCode(pcCodes, 'PC');
    pcCodes.push(entryRef);
    const dup =
      existing.pettyCashEntries.find((c) => normKey(c.entryRef) === normKey(entryRef)) ||
      seenPetty.get(normKey(entryRef));

    const holderName = keepStr(cellStr(row, 'paidByOrHolder'), dup?.holderName);
    if (!holderName) errors.push('Paid By / Holder name is required for Petty Cash.');

    const rawAmt = keepNum(safeNum(resolveCell(row, 'amount')), dup?.amount);
    if (Math.abs(rawAmt) <= 0) errors.push('Amount must be non-zero.');

    const rawEntryType = cellStr(row, 'entryType');
    const entryMatch = matchEnum(rawEntryType, PETTY_CASH_ENTRY_TYPES, {
      receive: 'Received', given: 'Received', return: 'Returned', refund: 'Returned',
      adjust: 'Adjustment',
    });
    if (!entryMatch.recognized) {
      warnings.push(`Entry Type "${rawEntryType}" defaulted to Received.`);
    }
    const entryType = entryMatch.value || (updating && dup ? dup.entryType : 'Received');

    const projCode = cellStr(row, 'projectCode');
    const projName = cellStr(row, 'projectName');
    const matchedProj =
      projCode || projName ? findProjectMatch(projCode, projName, virtualProjects) : undefined;
    if ((projCode || projName) && !matchedProj) {
      warnings.push(`Project "${projCode || projName}" not found — saved without project link.`);
    }

    const rawMethod = cellStr(row, 'method');
    const methodMatch = matchMethod(rawMethod);
    if (!methodMatch.recognized) {
      warnings.push(`Payment Method "${rawMethod}" not recognized — defaulted to Cash.`);
    }
    const method = methodMatch.value || (updating && dup ? dup.method : 'Cash');
    const description =
      keepStr(cellStr(row, 'description'), dup?.description) ||
      `Petty cash ${entryType.toLowerCase()}`;

    const record: PettyCashEntry = {
      ...(updating && dup ? dup : ({} as PettyCashEntry)),
      id: dup && updating ? dup.id : generateUid('pc'),
      entryRef,
      entryDate: importDate(row, warnings, 'Entry Date', dup?.entryDate),
      holderName,
      entryType,
      amount: entryType === 'Adjustment' ? round2(rawAmt) : round2(Math.abs(rawAmt)),
      projectId: matchedProj?.id || (updating ? dup?.projectId : undefined),
      method,
      referenceRef: keepStr(cellStr(row, 'transactionRef'), dup?.referenceRef),
      description,
      remarks: keepStr(cellStr(row, 'remarks'), dup?.remarks),
      createdAt: updating && dup ? dup.createdAt : ts,
      updatedAt: ts,
    };
    if (errors.length === 0) seenPetty.set(normKey(entryRef), record);

    pettyCash.push({
      rowNumber,
      recordType: 'petty_cash',
      label: `${record.entryRef} — ${holderName || '—'} · ${entryType} (${record.amount})`,
      record,
      errors,
      warnings,
      isDuplicate: Boolean(dup),
      existingId: dup?.id,
    });
  }

  const allItems = [...projects, ...pos, ...payments, ...otherCosts, ...pettyCash];
  return {
    projects,
    pos,
    payments,
    otherCosts,
    pettyCash,
    unknownRows,
    totalRows: allItems.length + unknownRows.length,
    totalErrors: allItems.filter((x) => x.errors.length > 0).length + unknownRows.length,
    totalDuplicates: allItems.filter((x) => x.isDuplicate).length,
  };
}

export function extractRecordsToSave<T>(
  items: MasterImportPreviewItem<T>[],
  strategy: MasterDuplicateStrategy
): T[] {
  return items
    .filter((item) => item.errors.length === 0)
    .filter((item) => !(item.isDuplicate && strategy === 'skip'))
    .map((item) => item.record);
}
