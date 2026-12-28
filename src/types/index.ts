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

export type CustomColumnScope = 'material' | 'labour' | 'analysis' | 'quote';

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
  customColumns: CustomColumnDefinition[];
  settings: AppSettings;
}

export type NavRoute =
  | 'dashboard'
  | 'quotes'
  | 'builder'
  | 'register'
  | 'bom'
  | 'carpentry'
  | 'materials'
  | 'labour'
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
