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

function resolveCell(row: Record<string, unknown>, fieldKey: keyof typeof COLUMN_ALIASES): unknown {
  const aliases = COLUMN_ALIASES[fieldKey];
  const entries = Object.entries(row);
  // First pass: exact normalized match
  for (const [k, v] of entries) {
    const nk = normHdr(k);
    if (aliases.includes(nk)) return v;
  }
  // Second pass: substring match for longer aliases
  for (const [k, v] of entries) {
    const nk = normHdr(k);
    if (aliases.some((a) => a.length >= 4 && nk.includes(a))) return v;
  }
  return '';
}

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

function findProjectMatch(
  code: string,
  name: string,
  pool: CommercialProject[]
): CommercialProject | undefined {
  const c = code.trim().toLowerCase();
  const n = name.trim().toLowerCase();
  if (c) {
    const byCode = pool.find(
      (p) => p.projectCode.trim().toLowerCase() === c || p.id.toLowerCase() === c
    );
    if (byCode) return byCode;
  }
  if (n) {
    const byName = pool.find(
      (p) => p.projectName.trim().toLowerCase() === n || p.projectCode.trim().toLowerCase() === n
    );
    if (byName) return byName;
  }
  return undefined;
}

function findPoMatch(poRef: string, pool: PurchaseOrder[]): PurchaseOrder | undefined {
  const clean = poRef.trim().toLowerCase();
  if (!clean) return undefined;
  return pool.find((p) => p.poNumber.trim().toLowerCase() === clean || p.id.toLowerCase() === clean);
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

  // PASS 1: PROJECTS
  for (const item of buckets.filter((b) => b.type === 'project')) {
    const { row, rowNumber } = item;
    const errors: string[] = [];
    const warnings: string[] = [];
    const refCode = String(resolveCell(row, 'refCode') ?? '').trim();
    const projCodeRaw = String(resolveCell(row, 'projectCode') ?? '').trim();
    const projectCode = projCodeRaw || refCode || generateSequentialCode(projCodes, 'PRJ');
    if (projCodeRaw || refCode || !existing.projects.some((p) => p.projectCode === projectCode)) {
      projCodes.push(projectCode);
    }
    const projectName = String(resolveCell(row, 'projectName') ?? '').trim();
    if (!projectName) errors.push('Project Name is required.');

    const dup = existing.projects.find(
      (p) =>
        (projectCode && p.projectCode.trim().toLowerCase() === projectCode.toLowerCase()) ||
        (projectName && p.projectName.trim().toLowerCase() === projectName.toLowerCase())
    );
    const rawStatus = String(resolveCell(row, 'status') ?? '').trim();
    const status =
      PROJECT_STATUSES.find((s) => s.toLowerCase() === rawStatus.toLowerCase()) || 'Active';
    if (rawStatus && status.toLowerCase() !== rawStatus.toLowerCase()) {
      warnings.push(`Status "${rawStatus}" defaulted to Active.`);
    }

    const record: CommercialProject = {
      id: dup && strategy === 'update' ? dup.id : generateUid('prj'),
      projectCode,
      projectName,
      clientName: String(resolveCell(row, 'clientName') ?? '').trim(),
      location: String(resolveCell(row, 'location') ?? '').trim(),
      projectManager: String(resolveCell(row, 'projectManager') ?? '').trim(),
      awardedValue: Math.max(0, safeNum(resolveCell(row, 'amount'))),
      approvedVariationValue: safeNum(resolveCell(row, 'approvedVariation')),
      targetBudget: Math.max(0, safeNum(resolveCell(row, 'targetBudget'))),
      startDate: parseSpreadsheetDate(resolveCell(row, 'date')) || today,
      expectedCompletionDate: parseSpreadsheetDate(resolveCell(row, 'endDueDate')) || '',
      status,
      remarks: String(resolveCell(row, 'remarks') ?? '').trim(),
      customFields: dup && strategy === 'update' ? dup.customFields || {} : {},
      createdAt: dup && strategy === 'update' ? dup.createdAt : ts,
      updatedAt: ts,
    };

    if (errors.length === 0) {
      if (dup && strategy === 'update') {
        const idx = virtualProjects.findIndex((p) => p.id === dup.id);
        if (idx >= 0) virtualProjects[idx] = record;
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
    const poNumber =
      String(resolveCell(row, 'refCode') ?? '').trim() ||
      String(resolveCell(row, 'poLink') ?? '').trim();
    const projCode = String(resolveCell(row, 'projectCode') ?? '').trim();
    const projName = String(resolveCell(row, 'projectName') ?? '').trim();
    const matchedProj = findProjectMatch(projCode, projName, virtualProjects);
    const vendorName = String(resolveCell(row, 'vendorName') ?? '').trim();

    if (!poNumber) errors.push('PO Number (Ref Code) is required.');
    if (!matchedProj) {
      errors.push(`Project "${projCode || projName || '(blank)'}" not found in app or CSV.`);
    }
    if (!vendorName) errors.push('Vendor / Payee is required.');

    const rawStatus = String(resolveCell(row, 'status') ?? '').trim();
    const status =
      PO_STATUSES.find((s) => s.toLowerCase() === rawStatus.toLowerCase()) || 'Open';
    if (rawStatus && status.toLowerCase() !== rawStatus.toLowerCase()) {
      warnings.push(`PO Status "${rawStatus}" defaulted to Open.`);
    }

    const beforeGst = Math.max(0, safeNum(resolveCell(row, 'amount')));
    if (beforeGst <= 0) {
      if (status === 'Cancelled') {
        warnings.push('Cancelled PO imported with ₹0 amount (blank in source).');
      } else {
        errors.push('Amount Before GST must be greater than zero.');
      }
    }

    const rawGstRate = String(resolveCell(row, 'gstRate') ?? '').trim();
    const rawGstAmt = String(resolveCell(row, 'gstAmount') ?? '').trim();
    let effectiveGstRate = 0;
    if (rawGstRate !== '') {
      effectiveGstRate = Math.max(0, safeNum(rawGstRate));
    } else if (rawGstAmt !== '' && beforeGst > 0) {
      effectiveGstRate = round2((Math.max(0, safeNum(rawGstAmt)) / beforeGst) * 100);
    }

    const vals = calculatePoValues({
      valueBeforeGst: beforeGst,
      gstRate: effectiveGstRate,
      adjustmentAmount: 0,
    });
    const dup = existing.purchaseOrders.find(
      (p) => poNumber && p.poNumber.trim().toLowerCase() === poNumber.toLowerCase()
    );

    const record: PurchaseOrder = {
      id: dup && strategy === 'update' ? dup.id : generateUid('po'),
      poNumber,
      poDate: parseSpreadsheetDate(resolveCell(row, 'date')) || today,
      projectId: matchedProj?.id || '',
      vendorName,
      description: String(resolveCell(row, 'description') ?? '').trim(),
      ...vals,
      requiredPaymentDate: parseSpreadsheetDate(resolveCell(row, 'endDueDate')) || '',
      status,
      remarks: String(resolveCell(row, 'remarks') ?? '').trim(),
      createdAt: dup && strategy === 'update' ? dup.createdAt : ts,
      updatedAt: ts,
    };

    if (errors.length === 0) {
      if (dup && strategy === 'update') {
        const idx = virtualPos.findIndex((p) => p.id === dup.id);
        if (idx >= 0) virtualPos[idx] = record;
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
    const refRaw = String(resolveCell(row, 'refCode') ?? '').trim();
    const paymentRef = refRaw || generateSequentialCode(payCodes, 'PAY');
    payCodes.push(paymentRef);

    const projCode = String(resolveCell(row, 'projectCode') ?? '').trim();
    const projName = String(resolveCell(row, 'projectName') ?? '').trim();
    const matchedProj = findProjectMatch(projCode, projName, virtualProjects);
    const vendorName = String(resolveCell(row, 'vendorName') ?? '').trim();
    const amount = safeNum(resolveCell(row, 'amount'));

    if (!matchedProj) {
      errors.push(`Project "${projCode || projName || '(blank)'}" not found in app or CSV.`);
    }
    if (!vendorName) errors.push('Vendor / Payee is required.');
    if (Math.abs(amount) <= 0) errors.push('Amount must be non-zero.');

    const poLinkRef = String(resolveCell(row, 'poLink') ?? '').trim();
    const matchedPo = poLinkRef ? findPoMatch(poLinkRef, virtualPos) : undefined;
    if (poLinkRef && !matchedPo) {
      warnings.push(`PO "${poLinkRef}" not found — payment will be unallocated.`);
    }

    const rawCat = String(resolveCell(row, 'category') ?? '').trim();
    const category =
      PAYMENT_CATEGORIES.find((c) => c.toLowerCase() === rawCat.toLowerCase()) || 'Material';
    const rawMethod = String(resolveCell(row, 'method') ?? '').trim();
    const method =
      PAYMENT_METHODS.find((m) => m.toLowerCase() === rawMethod.toLowerCase()) || 'Bank Transfer';
    const rawStatus = String(resolveCell(row, 'status') ?? '').trim().toLowerCase();
    const status: PaymentRecord['status'] =
      rawStatus === 'draft' ? 'Draft' : rawStatus === 'reversed' ? 'Reversed' : 'Posted';

    const dup = existing.payments.find(
      (p) => p.paymentRef.trim().toLowerCase() === paymentRef.toLowerCase()
    );

    const record: PaymentRecord = {
      id: dup && strategy === 'update' ? dup.id : generateUid('pay'),
      paymentRef,
      paymentDate: parseSpreadsheetDate(resolveCell(row, 'date')) || today,
      projectId: matchedProj?.id || '',
      vendorName,
      description: String(resolveCell(row, 'description') ?? '').trim(),
      category,
      amount: round2(amount),
      method,
      transactionRef: String(resolveCell(row, 'transactionRef') ?? '').trim(),
      status,
      allocations: matchedPo ? [{ poId: matchedPo.id, amount: round2(Math.abs(amount)) }] : [],
      remarks: String(resolveCell(row, 'remarks') ?? '').trim(),
      createdAt: dup && strategy === 'update' ? dup.createdAt : ts,
      updatedAt: ts,
    };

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
    const refRaw = String(resolveCell(row, 'refCode') ?? '').trim();
    const costRef = refRaw || generateSequentialCode(costCodes, 'CST');
    costCodes.push(costRef);

    const projCode = String(resolveCell(row, 'projectCode') ?? '').trim();
    const projName = String(resolveCell(row, 'projectName') ?? '').trim();
    const matchedProj = findProjectMatch(projCode, projName, virtualProjects);
    const description = String(resolveCell(row, 'description') ?? '').trim();

    if (!matchedProj) {
      errors.push(`Project "${projCode || projName || '(blank)'}" not found in app or CSV.`);
    }
    if (!description) errors.push('Description is required.');

    const before = Math.max(0, safeNum(resolveCell(row, 'amount')));
    const rawGstAmt = String(resolveCell(row, 'gstAmount') ?? '').trim();
    const rawGstRate = String(resolveCell(row, 'gstRate') ?? '').trim();
    let gstAmount = 0;
    if (rawGstAmt !== '') {
      gstAmount = Math.max(0, safeNum(rawGstAmt));
    } else if (rawGstRate !== '') {
      gstAmount = round2((before * Math.max(0, safeNum(rawGstRate))) / 100);
    }

    const poLinkRef = String(resolveCell(row, 'poLink') ?? '').trim();
    const matchedPo = poLinkRef ? findPoMatch(poLinkRef, virtualPos) : undefined;
    if (poLinkRef && !matchedPo) {
      warnings.push(`Linked PO "${poLinkRef}" not found — cost imported unlinked.`);
    }

    const rawCat = String(resolveCell(row, 'category') ?? '').trim();
    const category =
      OTHER_COST_CATEGORIES.find((c) => c.toLowerCase() === rawCat.toLowerCase()) || 'Site Expenses';
    const rawEntry = String(resolveCell(row, 'entryType') ?? '').trim();
    const entryType =
      OTHER_COST_ENTRY_TYPES.find((t) => t.toLowerCase() === rawEntry.toLowerCase()) || 'Project Cost';
    const rawInc = String(resolveCell(row, 'includeInMargin') ?? 'yes').trim().toLowerCase();
    const includeInMargin = !['no', 'false', '0', 'n'].includes(rawInc);

    const dup = existing.otherCosts.find(
      (c) => c.costRef.trim().toLowerCase() === costRef.toLowerCase()
    );
    const paidBy = String(resolveCell(row, 'paidByOrHolder') ?? '').trim();

    const record: OtherProjectCost = {
      id: dup && strategy === 'update' ? dup.id : generateUid('cst'),
      costRef,
      costDate: parseSpreadsheetDate(resolveCell(row, 'date')) || today,
      projectId: matchedProj?.id || '',
      category,
      description,
      vendorName: String(resolveCell(row, 'vendorName') ?? '').trim(),
      paidBy: paidBy || undefined,
      amountBeforeGst: round2(before),
      gstAmount: round2(gstAmount),
      totalAmount: round2(before + gstAmount),
      includeInMargin,
      entryType,
      linkedPoId: matchedPo?.id,
      remarks: String(resolveCell(row, 'remarks') ?? '').trim(),
      createdAt: dup && strategy === 'update' ? dup.createdAt : ts,
      updatedAt: ts,
    };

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
    const refRaw = String(resolveCell(row, 'refCode') ?? '').trim();
    const entryRef = refRaw || generateSequentialCode(pcCodes, 'PC');
    pcCodes.push(entryRef);

    const holderName = String(resolveCell(row, 'paidByOrHolder') ?? '').trim();
    if (!holderName) errors.push('Paid By / Holder name is required for Petty Cash.');

    const rawAmt = safeNum(resolveCell(row, 'amount'));
    if (Math.abs(rawAmt) <= 0) errors.push('Amount must be non-zero.');

    const rawEntryType = String(resolveCell(row, 'entryType') ?? '').trim();
    const entryType =
      PETTY_CASH_ENTRY_TYPES.find((t) => t.toLowerCase() === rawEntryType.toLowerCase()) || 'Received';
    if (rawEntryType && entryType.toLowerCase() !== rawEntryType.toLowerCase()) {
      warnings.push(`Entry Type "${rawEntryType}" defaulted to Received.`);
    }

    const projCode = String(resolveCell(row, 'projectCode') ?? '').trim();
    const projName = String(resolveCell(row, 'projectName') ?? '').trim();
    const matchedProj =
      projCode || projName ? findProjectMatch(projCode, projName, virtualProjects) : undefined;
    if ((projCode || projName) && !matchedProj) {
      warnings.push(`Project "${projCode || projName}" not found — saved without project link.`);
    }

    const rawMethod = String(resolveCell(row, 'method') ?? '').trim();
    const method =
      PAYMENT_METHODS.find((m) => m.toLowerCase() === rawMethod.toLowerCase()) || 'Cash';
    const dup = existing.pettyCashEntries.find(
      (c) => c.entryRef.trim().toLowerCase() === entryRef.toLowerCase()
    );
    const description =
      String(resolveCell(row, 'description') ?? '').trim() || `Petty cash ${entryType.toLowerCase()}`;

    const record: PettyCashEntry = {
      id: dup && strategy === 'update' ? dup.id : generateUid('pc'),
      entryRef,
      entryDate: parseSpreadsheetDate(resolveCell(row, 'date')) || today,
      holderName,
      entryType,
      amount: entryType === 'Adjustment' ? round2(rawAmt) : round2(Math.abs(rawAmt)),
      projectId: matchedProj?.id || undefined,
      method,
      referenceRef: String(resolveCell(row, 'transactionRef') ?? '').trim(),
      description,
      remarks: String(resolveCell(row, 'remarks') ?? '').trim(),
      createdAt: dup && strategy === 'update' ? dup.createdAt : ts,
      updatedAt: ts,
    };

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
