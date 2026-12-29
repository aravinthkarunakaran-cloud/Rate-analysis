export type ResourceType = 'material' | 'labour' | 'equipment' | 'other';

export type AnalysisStatus = 'Draft' | 'Completed' | 'Archived';

export type CustomColumnDataType =
  | 'text'
  | 'number'
  | 'currency'
  | 'percentage'
  | 'date'
  | 'dropdown'
  | 'checkbox';

export type CustomColumnScope = 'material' | 'labour' | 'analysis' | 'quote' | 'project';

export type CustomColumnCalcRule =
  | 'informational'
  | 'add_fixed_to_row'
  | 'add_percent_to_row'
  | 'subtract_percent_from_row'
  | 'multiply_qty_percent';

export interface CustomColumnDefinition {
  id: string;
  scope: CustomColumnScope;
  name: string;
  dataType: CustomColumnDataType;
  dropdownOptions?: string[];
  calcRule?: CustomColumnCalcRule; // Primarily for analysis scope
  defaultValue?: string | number | boolean;
  required?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RateHistoryEntry {
  id: string;
  date: string;
  previousRate: number;
  newRate: number;
  note?: string;
}

export interface MaterialRecord {
  id: string;
  materialCode: string; // e.g., MAT-0001
  name: string;
  specification: string;
  category: string;
  unit: string;
  baseRate: number;
  gstPercent: number;
  supplier: string;
  brand: string;
  remarks: string;
  customFields: Record<string, string | number>;
  rateHistory: RateHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface LabourRecord {
  id: string;
  labourCode: string; // e.g., LAB-0001
  description: string;
  trade: string;
  unit: string;
  baseRate: number;
  productivity: number; // output quantity per rate basis, 0 if N/A
  rateBasis: 'Per Hour' | 'Per Day' | 'Per Unit' | 'Per Shift' | 'Lump Sum';
  contractor: string;
  remarks: string;
  customFields: Record<string, string | number>;
  rateHistory: RateHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface AnalysisRow {
  id: string;
  resourceType: ResourceType;
  linkedLibraryId?: string; // MaterialRecord.id or LabourRecord.id
  linkedLibraryCode?: string; // MAT-0001 / LAB-0001
  description: string; // Snapshot at time of selection
  specification: string; // Snapshot
  brand?: string; // Make / Brand synced from Material Library
  unit: string; // Snapshot
  quantity: number; // Consumed per analysisQuantity
  rate: number; // Snapshot applied rate
  libraryRateAtLink?: number; // Rate when originally linked/last refreshed
  gstPercent?: number;
  customFields: Record<string, string | number>;
  remarks?: string;
}

export type MarkupBasis =
  | 'fixed'
  | 'pct_material'
  | 'pct_labour'
  | 'pct_equipment'
  | 'pct_other'
  | 'pct_direct_cost'
  | 'pct_running_total';

export interface MarkupRule {
  id: string;
  label: string;
  kind: 'wastage' | 'transport' | 'overhead' | 'profit' | 'tax' | 'other' | 'deduction';
  enabled: boolean;
  basis: MarkupBasis;
  value: number; // Percentage or fixed amount
  order: number;
}

export interface AnalysisRevisionSnapshot {
  id: string;
  revisionNumber: string;
  savedAt: string;
  savedBy: string;
  note: string;
  finalUnitRate: number;
  grandTotal: number;
  materialSubtotal: number;
  labourSubtotal: number;
  equipmentSubtotal: number;
  otherSubtotal: number;
  directCost: number;
  rows: AnalysisRow[];
  markups: MarkupRule[];
  analysisQuantity: number;
  specification: string;
}

export interface RateAnalysisRecord {
  id: string;
  analysisCode: string; // e.g., RA-0001
  itemDescription: string;
  specification: string;
  projectName: string;
  projectLocation: string;
  unit: string;
  analysisQuantity: number; // Finished work quantity being analyzed (defaults to 1)
  analysisDate: string; // YYYY-MM-DD
  revisionNumber: string; // e.g., R0, R1
  preparedBy: string;
  status: AnalysisStatus;
  remarks: string;
  rows: AnalysisRow[];
  markups: MarkupRule[];
  revisions: AnalysisRevisionSnapshot[];
  createdAt: string;
  updatedAt: string;
}

export interface AppSettings {
  companyName: string;
  companyAddress: string;
  companyLogoDataUrl: string; // Optional base64 image for PDF export
  defaultPreparedBy: string;
  defaultReportTitle: string;
  currencyCode: string; // INR, USD, AED, EUR, GBP
  currencySymbol: string; // ₹, $, AED, €, £
  decimalPrecision: number; // 2, 3, or 4
  defaultMarkups: MarkupRule[];
  includeSignatureBlock: boolean;
  signatureLabels: [string, string, string];
  defaultQuoteGstRate?: number;
  defaultCommercialCostBasis?: GstCostBasis; // Project margin GST basis (defaults to excl_gst)
  defaultPaymentRequestBasis?: GstCostBasis; // Payment request GST basis (defaults to incl_gst)
  lastBackupAt?: string;
  hasSeededSampleData?: boolean;
}

export interface CalculatedRow {
  row: AnalysisRow;
  effectiveQuantity: number;
  baseAmount: number;
  customAdjustment: number;
  rowTotal: number;
}

export interface CalculatedMarkup {
  rule: MarkupRule;
  baseAmount: number;
  calculatedAmount: number;
  runningTotalAfter: number;
}

export interface CalculationResult {
  calculatedRows: CalculatedRow[];
  materialSubtotal: number;
  labourSubtotal: number;
  equipmentSubtotal: number;
  otherSubtotal: number;
  directCost: number;
  calculatedMarkups: CalculatedMarkup[];
  totalAdditions: number;
  totalDeductions: number;
  overheadTotal: number;
  profitTotal: number;
  taxTotal: number;
  otherAdditionsTotal: number;
  grandTotal: number;
  analysisQuantity: number;
  finalUnitRate: number;
  hasNegativeWarning: boolean;
}

export type QuoteStatus = 'Won' | 'BOQ Pending' | 'Under Negotiation' | 'Dropped';

export type QuoteBoqType = 'Pakka' | 'Google Sheet' | 'Client Provided BOQ';

export type QuoteCustomFieldValue = string | number | boolean;

export interface QuoteRecord {
  id: string;
  quoteId: string; // e.g., QT-0001 (user-visible unique identifier)
  firmName: string;
  projectName: string;
  boqVersion: string; // e.g., V1, V2, V3
  revisionGroupId: string; // Shared across revisions of the same quote; defaults to root quote's id
  parentQuoteId?: string; // Original/previous quote Record id when duplicated as revision
  dateSubmitted: string; // YYYY-MM-DD
  dateDrawingReceived: string; // YYYY-MM-DD
  status: QuoteStatus;
  boqType: QuoteBoqType;
  boqValue: number; // INR, GST-exclusive
  designFee: number; // INR, GST-exclusive
  pmcFee: number; // INR, GST-exclusive
  gstRate: number; // Percentage, e.g. 18
  gstAmount: number; // Calculated: baseQuoteValue * gstRate / 100
  totalValue: number; // Calculated: baseQuoteValue + gstAmount
  remarks: string;
  archived: boolean;
  linkedAnalysisIds: string[]; // References to RateAnalysisRecord.id
  customFields: Record<string, QuoteCustomFieldValue>;
  createdAt: string;
  updatedAt: string;
}

export interface BackupPayload {
  appName: 'FitOutRate';
  schemaVersion: number;
  exportedAt: string;
  materials: MaterialRecord[];
  labour: LabourRecord[];
  analyses: RateAnalysisRecord[];
  quotes?: QuoteRecord[];
  commercialProjects?: CommercialProject[];
  purchaseOrders?: PurchaseOrder[];
  payments?: PaymentRecord[];
  otherCosts?: OtherProjectCost[];
  paymentRequests?: PaymentRequestRecord[];
  pettyCashEntries?: PettyCashEntry[];
  customColumns: CustomColumnDefinition[];
  settings: AppSettings;
}

export type WorkspaceRole = 'owner' | 'editor' | 'viewer';

export type NavRoute =
  | 'dashboard'
  | 'quotes'
  | 'builder'
  | 'register'
  | 'bom'
  | 'carpentry'
  | 'materials'
  | 'labour'
  | 'comm_dashboard'
  | 'comm_projects'
  | 'comm_pos'
  | 'comm_payments'
  | 'comm_costs'
  | 'comm_petty_cash'
  | 'comm_outstanding'
  | 'comm_payment_requests'
  | 'comm_reconciliation'
  | 'comm_reports'
  | 'settings';

export interface BomLineItem {
  id: string;
  sourceType: 'rate_analysis' | 'carpentry' | 'manual';
  analysisId?: string;
  analysisCode?: string;
  description: string;
  specification: string;
  unit: string;
  boqQuantity: number;
  wastagePercent: number;
  manualUnitRate?: number; // Used only for manual / carpentry lines without linked analysis
  manualMaterialRate?: number;
  manualLabourRate?: number;
  notes?: string;
}

export interface BomProject {
  id: string;
  name: string;
  clientName: string;
  projectLocation: string;
  preparedBy: string;
  date: string;
  items: BomLineItem[];
  updatedAt: string;
}

// --- Project Commercial Tracker & Payment Request Module ---

export type GstCostBasis = 'excl_gst' | 'incl_gst';

export type MarginBasisMode = 'po_only' | 'po_plus_additional' | 'budget_based';

export type CommercialProjectStatus = 'Active' | 'On Hold' | 'Completed' | 'Closed';

export interface CommercialProject {
  id: string; // Stable internal ID
  projectCode: string; // Auto-generated unique ID, e.g. PRJ-0001
  projectName: string;
  clientName: string;
  location: string;
  projectManager: string;
  awardedValue: number; // INR
  approvedVariationValue: number; // INR (only approved variations)
  targetBudget: number; // INR (Target Budget / Estimated Project Cost)
  startDate: string; // YYYY-MM-DD
  expectedCompletionDate: string; // YYYY-MM-DD
  status: CommercialProjectStatus;
  costBasisOverride?: GstCostBasis; // Optional per-project GST recoverability override
  remarks: string;
  customFields: Record<string, QuoteCustomFieldValue>;
  createdAt: string;
  updatedAt: string;
}

export type PurchaseOrderStatus =
  | 'Open'
  | 'Partially Paid'
  | 'Fully Paid'
  | 'Closed'
  | 'Cancelled';

export interface PurchaseOrder {
  id: string; // Stable internal ID
  poNumber: string; // User-facing PO Number
  poDate: string; // YYYY-MM-DD
  projectId: string; // References CommercialProject.id
  vendorName: string;
  vendorContact?: string;
  description: string;
  valueBeforeGst: number;
  gstRate: number; // Percentage 0–100
  gstAmount: number;
  totalValueInclGst: number;
  adjustmentAmount: number; // Approved positive or negative adjustment to payable value
  requiredPaymentDate: string; // YYYY-MM-DD
  status: PurchaseOrderStatus; // Manual/derived status; Cancelled excludes from active totals
  remarks: string;
  createdAt: string;
  updatedAt: string;
}

export type PaymentCategory =
  | 'Material'
  | 'Labour'
  | 'Subcontract'
  | 'Transport'
  | 'Site Expense'
  | 'Other';

export type PaymentMethod =
  | 'Bank Transfer'
  | 'NEFT'
  | 'RTGS'
  | 'IMPS'
  | 'Cheque'
  | 'Cash'
  | 'Other';

export type PaymentRecordStatus = 'Draft' | 'Posted' | 'Reversed';

export interface PaymentAllocation {
  poId: string; // References PurchaseOrder.id
  amount: number; // Positive INR allocated to this PO
}

export interface PaymentRecord {
  id: string; // Stable internal ID
  paymentRef: string; // Auto-generated Payment ID / Voucher Number, e.g. PAY-0001
  paymentDate: string; // YYYY-MM-DD
  projectId: string; // References CommercialProject.id
  vendorName: string;
  description: string;
  category: PaymentCategory;
  amount: number; // Actual INR paid (or negative for explicit reversal)
  method: PaymentMethod;
  transactionRef: string; // UTR / Cheque No
  status: PaymentRecordStatus; // Only Posted counts toward actual payments/outstanding
  reversesPaymentId?: string; // If this is a reversal/correction of a posted payment
  allocations: PaymentAllocation[]; // Explicit PO allocations (never auto-allocated)
  allowOverAllocation?: boolean; // Explicit authorized exception flag
  remarks: string;
  createdAt: string;
  updatedAt: string;
}

export type OtherCostCategory =
  | 'Labour'
  | 'Transport'
  | 'Equipment'
  | 'Site Expenses'
  | 'Design'
  | 'Subcontract'
  | 'Other';

export type OtherCostEntryType = 'Project Cost' | 'Payment Only' | 'Informational';

export interface OtherProjectCost {
  id: string; // Stable internal ID
  costRef: string; // Auto-generated / user reference, e.g. CST-0001
  costDate: string; // YYYY-MM-DD
  projectId: string; // References CommercialProject.id
  category: OtherCostCategory;
  description: string;
  vendorName: string;
  paidBy?: string; // Person / custodian name (maps automatically to Petty Cash Ledger)
  amountBeforeGst: number;
  gstAmount: number;
  totalAmount: number;
  includeInMargin: boolean; // Explicit Yes/No toggle
  entryType: OtherCostEntryType; // Only 'Project Cost' with includeInMargin=true enters margin
  linkedPoId?: string; // If already represented in a PO, link it so it is never double-counted
  remarks: string;
  createdAt: string;
  updatedAt: string;
}

export type PettyCashEntryType = 'Received' | 'Returned' | 'Adjustment';

export interface PettyCashEntry {
  id: string; // Stable internal ID
  entryRef: string; // Auto-generated unique reference, e.g. PC-0001
  entryDate: string; // YYYY-MM-DD
  holderName: string; // Person / custodian holding petty cash (matches OtherProjectCost.paidBy)
  entryType: PettyCashEntryType; // Received (+), Returned (-), Adjustment (+/-)
  amount: number; // INR (positive for Received/Returned; signed +/- allowed for Adjustment)
  projectId?: string; // Optional reference to CommercialProject.id
  method: PaymentMethod;
  referenceRef: string; // Voucher / UTR / Receipt no.
  description: string;
  remarks: string;
  createdAt: string;
  updatedAt: string;
}

export type PaymentRequestStatus =
  | 'Draft'
  | 'Submitted'
  | 'Approved'
  | 'Rejected'
  | 'Paid'
  | 'Cancelled';

export type PaymentPriority = 'Normal' | 'Urgent';

export interface PaymentRequestLine {
  poId: string; // References PurchaseOrder.id (or generated nonpo_* id for Without-PO lines)
  lineType?: 'po' | 'non_po'; // Defaults to 'po' for backward compatibility
  projectId?: string; // Per-line CommercialProject.id (supports multiple projects in one sheet)
  projectName?: string; // Snapshot project display name
  vendorName?: string; // Per-line vendor/payee name (supports multiple vendors / non-PO payees)
  poNumber: string; // PO Number or 'Without PO' / Invoice Ref
  poDate: string;
  description: string;
  valueBeforeGst: number;
  gstAmount: number;
  totalValueInclGst: number;
  adjustmentAmount: number;
  previousPayments: number; // Snapshot of actual posted payments allocated to this PO
  currentOutstanding: number; // Snapshot of applicable PO value - previousPayments
  priorPendingApprovedRequests: number; // Informational only (never subtracted from outstanding)
  requestedAmount: number; // Amount requested in this payment request
  projectedOutstandingAfter: number; // currentOutstanding - requestedAmount (projected if paid)
  remarks: string;
}

export interface PaymentRequestHistoryEntry {
  id: string;
  savedAt: string;
  note: string;
  totalRequestedAmount: number;
  totalOutstandingBefore: number;
  totalPreviousPayments: number;
  linesSnapshot: PaymentRequestLine[];
}

export interface PaymentRequestRecord {
  id: string; // Stable internal ID
  requestNumber: string; // Auto-generated unique number, e.g. PRQ-0001
  requestDate: string; // YYYY-MM-DD
  projectId: string; // References CommercialProject.id
  clientName: string;
  vendorName: string;
  vendorContact: string;
  requestedBy: string;
  requiredPaymentDate: string; // YYYY-MM-DD
  priority: PaymentPriority;
  paymentMethod: Exclude<PaymentMethod, 'Cash'>;
  bankDetails: string;
  purpose: string;
  remarks: string;
  preparedBy: string;
  checkedBy: string;
  approvedBy: string;
  status: PaymentRequestStatus; // Document workflow only — NEVER creates actual payments!
  isAdvance: boolean; // True for Advance Payment Requests (kept separate from PO outstanding)
  advanceAmount: number;
  gstBasis: GstCostBasis; // 'incl_gst' default for vendor payables
  lines: PaymentRequestLine[];
  totalPoValueSnapshot: number;
  totalPreviousPaymentsSnapshot: number;
  totalOutstandingBeforeSnapshot: number;
  totalPriorPendingSnapshot: number;
  totalRequestedAmount: number;
  totalProjectedAfterSnapshot: number;
  overOutstandingConfirmed: boolean;
  history: PaymentRequestHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

