export type ResourceType = 'material' | 'labour' | 'equipment' | 'other';

export type AnalysisStatus = 'Draft' | 'Completed' | 'Archived';

export type CustomColumnDataType =
  | 'text'
  | 'number'
  | 'currency'
  | 'percentage'
  | 'date'
  | 'dropdown';

export type CustomColumnScope = 'material' | 'labour' | 'analysis';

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
  defaultValue?: string | number;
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

export interface BackupPayload {
  appName: 'FitOutRate';
  schemaVersion: number;
  exportedAt: string;
  materials: MaterialRecord[];
  labour: LabourRecord[];
  analyses: RateAnalysisRecord[];
  customColumns: CustomColumnDefinition[];
  settings: AppSettings;
}

export type NavRoute =
  | 'dashboard'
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
