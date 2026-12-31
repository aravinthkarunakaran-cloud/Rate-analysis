import * as XLSX from 'xlsx';
import type {
  CustomColumnDefinition,
  QuoteBoqType,
  QuoteCustomFieldValue,
  QuoteRecord,
  QuoteStatus,
} from '../types/index.ts';
import {
  calculateQuoteTotals,
  computeQuoteDashboardMetrics,
  DEFAULT_QUOTE_GST_RATE,
  generateNextQuoteId,
  QUOTE_BOQ_TYPES,
  QUOTE_STATUSES,
  type QuoteDashboardMetrics,
  type QuoteVersionMode,
} from '../utils/quoteCalculations.ts';
import { generateUid, nowIso, todayIsoDate } from '../utils/formatters.ts';

export type QuoteStandardFieldKey =
  | 'quoteId'
  | 'firmName'
  | 'projectName'
  | 'boqVersion'
  | 'dateSubmitted'
  | 'dateDrawingReceived'
  | 'status'
  | 'boqType'
  | 'boqValue'
  | 'designFee'
  | 'pmcFee'
  | 'gstRate'
  | 'remarks';

export interface QuoteImportFieldSpec {
  key: QuoteStandardFieldKey;
  label: string;
  required?: boolean;
  aliases: string[];
}

export const QUOTE_IMPORT_FIELDS: QuoteImportFieldSpec[] = [
  { key: 'quoteId', label: 'Quote ID', aliases: ['quote id', 'quoteid', 'quote no', 'quote number', 'id', 'ref', 'ref no', 'tender id'] },
  { key: 'firmName', label: 'Firm Name', required: true, aliases: ['firm name', 'firm', 'client', 'client name', 'company', 'company name', 'organization', 'party'] },
  { key: 'projectName', label: 'Project Name', required: true, aliases: ['project name', 'project', 'site', 'site name', 'work name', 'tender name', 'job'] },
  { key: 'boqVersion', label: 'BOQ Version', aliases: ['boq version', 'version', 'rev', 'revision', 'boq rev', 'ver'] },
  { key: 'dateSubmitted', label: 'Date Submitted', aliases: ['date submitted', 'submitted date', 'submission date', 'quote date', 'date of submission', 'submitted'] },
  { key: 'dateDrawingReceived', label: 'Date Drawing Received', aliases: ['date drawing received', 'drawing received date', 'drawing date', 'dwg received', 'drawing received', 'dwg date'] },
  { key: 'status', label: 'Current Status', aliases: ['current status', 'status', 'stage', 'quote status', 'outcome', 'state'] },
  { key: 'boqType', label: 'BOQ Type', aliases: ['boq type', 'type', 'format', 'source', 'boq format', 'boq source'] },
  { key: 'boqValue', label: 'BOQ Value (INR)', aliases: ['boq value', 'boq amount', 'boq cost', 'base boq', 'boq', 'base value', 'quoted boq'] },
  { key: 'designFee', label: 'Design Fee (INR)', aliases: ['design fee', 'design fees', 'design charge', 'design cost', 'design'] },
  { key: 'pmcFee', label: 'PMC Fee (INR)', aliases: ['pmc fee', 'pmc fees', 'pmc charge', 'pmc cost', 'pmc', 'project management fee'] },
  { key: 'gstRate', label: 'GST Rate (%)', aliases: ['gst rate', 'gst %', 'gst percent', 'tax %', 'tax rate', 'gst'] },
  { key: 'remarks', label: 'Remarks', aliases: ['remarks', 'notes', 'comments', 'internal notes', 'description', 'remark'] },
];

export type QuoteDuplicateStrategy = 'skip' | 'update' | 'import_new';

export interface QuoteImportPreviewRow {
  rowNumber: number; // 1-based spreadsheet row (including header)
  raw: Record<string, unknown>;
  record: QuoteRecord;
  errors: string[];
  warnings: string[];
  isDuplicate: boolean;
  duplicateMatchId?: string; // existing QuoteRecord.id if matched
  duplicateReason?: string;
  skip: boolean;
}

export interface QuoteImportResultSummary {
  imported: number;
  updated: number;
  skipped: number;
  failed: number;
}

export interface RawSpreadsheetData {
  headers: string[];
  rows: Record<string, unknown>[];
  sheetName: string;
}

function normHeader(h: string): string {
  return String(h || '')
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim();
}

/**
 * Converts Excel serial numbers or varied text date strings into YYYY-MM-DD.
 * Returns '' if blank, or null if clearly invalid.
 */
export function parseSpreadsheetDate(value: unknown): string | null {
  if (value === null || value === undefined) return '';
  // Local components, not toISOString: UTC conversion shifts IST dates back a day.
  const ymd = (y: number, mo: number, da: number): string | null => {
    const d = new Date(Date.UTC(y, mo - 1, da));
    if (d.getUTCFullYear() !== y || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== da) {
      return null; // e.g. 31/02/2026 is invalid, not "2026-02-31"
    }
    return `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`;
  };
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return ymd(value.getFullYear(), value.getMonth() + 1, value.getDate());
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Excel serial date (Windows 1900 epoch; valid reasonable range ~1950 to 2100)
    if (value >= 18000 && value <= 75000) {
      const utcMs = Math.round((value - 25569) * 86400 * 1000);
      const d = new Date(utcMs);
      if (!Number.isNaN(d.getTime())) {
        return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
      }
    }
    return null;
  }

  const s = String(value).trim();
  if (!s) return '';

  // Pure numeric string -> Excel serial number
  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    return parseSpreadsheetDate(parseFloat(s));
  }

  // YYYY-MM-DD or YYYY/MM/DD (optional trailing time)
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) return ymd(parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10));

  // DD/MM/YYYY or DD-MM-YYYY (common in India), optional trailing time
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[T\s].*)?$/.exec(s);
  if (m) {
    const da = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    let y = parseInt(m[3], 10);
    if (y < 100) y += 2000;
    return ymd(y, mo, da) ?? ymd(y, da, mo); // fallback swap if MM/DD/YYYY
  }

  // DD-MMM-YYYY / MMM DD, YYYY via Date.parse
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  return null;
}

function parseMoney(value: unknown): { ok: boolean; value: number; hadValue: boolean } {
  if (value === null || value === undefined || String(value).trim() === '') {
    return { ok: true, value: 0, hadValue: false };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { ok: false, value: 0, hadValue: true };
    return { ok: true, value, hadValue: true };
  }
  const cleaned = String(value)
    .replace(/[₹$,\s]/g, '')
    .replace(/INR/gi, '')
    .replace(/%$/, '')
    .trim();
  if (!cleaned) return { ok: true, value: 0, hadValue: false };
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return { ok: false, value: 0, hadValue: true };
  return { ok: true, value: n, hadValue: true };
}

function normalizeQuoteStatus(raw: string): { status: QuoteStatus; warning?: string } {
  const s = raw.trim().toLowerCase();
  if (!s) return { status: 'BOQ Pending' };
  const exact = QUOTE_STATUSES.find((st) => st.toLowerCase() === s);
  if (exact) return { status: exact };
  if (s.includes('won') || s.includes('award') || s.includes('approv') || s.includes('closed won')) {
    return { status: 'Won' };
  }
  if (s.includes('negot')) return { status: 'Under Negotiation' };
  if (s.includes('drop') || s.includes('lost') || s.includes('cancel') || s.includes('reject')) {
    return { status: 'Dropped' };
  }
  if (s.includes('pend') || s.includes('submit') || s.includes('open') || s.includes('await')) {
    return { status: 'BOQ Pending' };
  }
  return {
    status: 'BOQ Pending',
    warning: `Unrecognized status "${raw}" — defaulted to "BOQ Pending".`,
  };
}

function normalizeBoqType(raw: string): { boqType: QuoteBoqType; warning?: string } {
  const s = raw.trim().toLowerCase();
  if (!s) return { boqType: 'Pakka' };
  const exact = QUOTE_BOQ_TYPES.find((t) => t.toLowerCase() === s);
  if (exact) return { boqType: exact };
  if (s.includes('google') || s.includes('gsheet') || s.includes('sheet')) {
    return { boqType: 'Google Sheet' };
  }
  if (s.includes('client')) {
    return { boqType: 'Client Provided BOQ' };
  }
  if (s.includes('pakka') || s.includes('internal') || s.includes('final')) {
    return { boqType: 'Pakka' };
  }
  return {
    boqType: 'Pakka',
    warning: `Unrecognized BOQ type "${raw}" — defaulted to "Pakka".`,
  };
}

function parseCheckboxValue(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  const s = String(raw ?? '').trim().toLowerCase();
  return ['true', 'yes', 'y', '1', 'checked', 'on', '✓'].includes(s);
}

/**
 * Automatically maps detected spreadsheet headers to standard Quote fields & custom columns.
 */
export function autoDetectQuoteColumnMapping(
  headers: string[],
  customColumns: CustomColumnDefinition[] = []
): Record<string, string> {
  // key: fieldKey or `custom:${col.id}` -> value: spreadsheet header string ('' if unmapped)
  const mapping: Record<string, string> = {};
  const used = new Set<string>();

  for (const field of QUOTE_IMPORT_FIELDS) {
    const match = headers.find((h) => {
      if (used.has(h)) return false;
      const nh = normHeader(h);
      return field.aliases.some((alias) => nh === alias) || field.aliases.some((alias) => nh === alias.replace(/\s+/g, ''));
    });
    if (match) {
      mapping[field.key] = match;
      used.add(match);
    } else {
      // Soft substring pass
      const soft = headers.find((h) => {
        if (used.has(h)) return false;
        const nh = normHeader(h);
        return field.aliases.some((alias) => alias.length >= 4 && nh.includes(alias));
      });
      if (soft) {
        mapping[field.key] = soft;
        used.add(soft);
      } else {
        mapping[field.key] = '';
      }
    }
  }

  for (const col of customColumns) {
    const cn = normHeader(col.name);
    const match = headers.find((h) => !used.has(h) && normHeader(h) === cn);
    if (match) {
      mapping[`custom:${col.id}`] = match;
      used.add(match);
    } else {
      mapping[`custom:${col.id}`] = '';
    }
  }

  return mapping;
}

/**
 * Reads an uploaded .xlsx, .xls, or .csv File into normalized headers and row objects.
 */
export async function readQuoteSpreadsheetFile(file: File): Promise<RawSpreadsheetData> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: false });
  const sheetName =
    wb.SheetNames.find((n) => /quote|tender|register/i.test(n)) || wb.SheetNames[0];
  const sheet = wb.Sheets[sheetName];
  if (!sheet) {
    return { headers: [], rows: [], sheetName: '' };
  }
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: true,
    blankrows: false,
  });
  if (matrix.length === 0) {
    return { headers: [], rows: [], sheetName };
  }
  // Find first non-empty row as header
  const headerIdx = matrix.findIndex((row) => row.some((cell) => String(cell ?? '').trim() !== ''));
  if (headerIdx < 0) return { headers: [], rows: [], sheetName };
  const rawHeaders = matrix[headerIdx].map((h, i) => {
    const text = String(h ?? '').trim();
    return text || `Column ${i + 1}`;
  });

  const rows: Record<string, unknown>[] = [];
  for (let i = headerIdx + 1; i < matrix.length; i++) {
    const cells = matrix[i];
    if (!cells || !cells.some((c) => c !== null && c !== undefined && String(c).trim() !== '')) {
      continue;
    }
    const obj: Record<string, unknown> = {};
    rawHeaders.forEach((h, cIdx) => {
      obj[h] = cells[cIdx] ?? '';
    });
    rows.push(obj);
  }

  return { headers: rawHeaders, rows, sheetName };
}

/**
 * Pure validator & builder converting raw mapped rows into preview QuoteRecords with row-level errors/warnings.
 */
export function buildQuoteImportPreview(
  rawRows: Record<string, unknown>[],
  mapping: Record<string, string>,
  options: {
    existingQuotes: QuoteRecord[];
    customColumns: CustomColumnDefinition[];
    defaultGstRate?: number;
  }
): QuoteImportPreviewRow[] {
  const defaultGst = options.defaultGstRate ?? DEFAULT_QUOTE_GST_RATE;
  const existingByQuoteId = new Map(
    options.existingQuotes.map((q) => [q.quoteId.trim().toLowerCase(), q])
  );
  const existingByComposite = new Map(
    options.existingQuotes.map((q) => [
      `${q.firmName.trim().toLowerCase()}||${q.projectName.trim().toLowerCase()}||${q.boqVersion.trim().toLowerCase()}`,
      q,
    ])
  );
  const reservedQuoteIds = options.existingQuotes.map((q) => q.quoteId);
  const seenInFileIds = new Set<string>();
  const timestamp = nowIso();
  const today = todayIsoDate();

  const getCell = (row: Record<string, unknown>, key: string): unknown => {
    const header = mapping[key];
    if (!header) return '';
    return row[header] ?? '';
  };

  return rawRows.map((raw, idx) => {
    const errors: string[] = [];
    const warnings: string[] = [];

    const firmName = String(getCell(raw, 'firmName') ?? '').trim();
    const projectName = String(getCell(raw, 'projectName') ?? '').trim();
    if (!firmName) errors.push('Firm Name is required.');
    if (!projectName) errors.push('Project Name is required.');

    let quoteId = String(getCell(raw, 'quoteId') ?? '').trim();
    if (!quoteId) {
      quoteId = generateNextQuoteId(reservedQuoteIds);
      reservedQuoteIds.push(quoteId);
      warnings.push(`Auto-assigned Quote ID ${quoteId}.`);
    } else {
      reservedQuoteIds.push(quoteId);
    }

    const boqVersion = String(getCell(raw, 'boqVersion') ?? '').trim() || 'V1';

    const submittedRaw = getCell(raw, 'dateSubmitted');
    const submittedParsed = parseSpreadsheetDate(submittedRaw);
    let dateSubmitted = today;
    if (submittedParsed === null) {
      errors.push(`Invalid Date Submitted "${String(submittedRaw)}".`);
    } else if (submittedParsed === '') {
      dateSubmitted = today;
      if (mapping.dateSubmitted) warnings.push('Date Submitted empty — defaulted to today.');
    } else {
      dateSubmitted = submittedParsed;
    }

    const dwgRaw = getCell(raw, 'dateDrawingReceived');
    const dwgParsed = parseSpreadsheetDate(dwgRaw);
    let dateDrawingReceived = '';
    if (dwgParsed === null) {
      errors.push(`Invalid Date Drawing Received "${String(dwgRaw)}".`);
    } else {
      dateDrawingReceived = dwgParsed;
    }

    const statusRes = normalizeQuoteStatus(String(getCell(raw, 'status') ?? ''));
    if (statusRes.warning) warnings.push(statusRes.warning);

    const typeRes = normalizeBoqType(String(getCell(raw, 'boqType') ?? ''));
    if (typeRes.warning) warnings.push(typeRes.warning);

    const boqRes = parseMoney(getCell(raw, 'boqValue'));
    if (!boqRes.ok || boqRes.value < 0) errors.push('BOQ Value must be a non-negative number.');

    const designRes = parseMoney(getCell(raw, 'designFee'));
    if (!designRes.ok || designRes.value < 0) errors.push('Design Fee must be a non-negative number.');

    const pmcRes = parseMoney(getCell(raw, 'pmcFee'));
    if (!pmcRes.ok || pmcRes.value < 0) errors.push('PMC Fee must be a non-negative number.');

    const gstRes = parseMoney(getCell(raw, 'gstRate'));
    let gstRate = defaultGst;
    if (!gstRes.ok) {
      errors.push('GST Rate must be a valid percentage (0–100).');
    } else if (gstRes.hadValue) {
      // Handle spreadsheets storing 0.18 as 18% format
      gstRate = gstRes.value > 0 && gstRes.value < 1 ? Math.round(gstRes.value * 10000) / 100 : gstRes.value;
      if (gstRate < 0 || gstRate > 100) {
        errors.push('GST Rate must be between 0% and 100%.');
      }
    }

    const remarks = String(getCell(raw, 'remarks') ?? '').trim();

    const customFields: Record<string, QuoteCustomFieldValue> = {};
    for (const col of options.customColumns) {
      const val = getCell(raw, `custom:${col.id}`);
      if (val === '' || val === null || val === undefined) continue;
      if (col.dataType === 'checkbox') {
        customFields[col.id] = parseCheckboxValue(val);
      } else if (col.dataType === 'number' || col.dataType === 'currency' || col.dataType === 'percentage') {
        const parsedNum = parseMoney(val);
        if (!parsedNum.ok) {
          warnings.push(`Invalid number for "${col.name}" — skipped value.`);
        } else {
          customFields[col.id] = parsedNum.value;
        }
      } else if (col.dataType === 'date') {
        const parsedDate = parseSpreadsheetDate(val);
        if (parsedDate) customFields[col.id] = parsedDate;
        else warnings.push(`Invalid date for "${col.name}" — skipped value.`);
      } else {
        customFields[col.id] = String(val).trim();
      }
    }

    const totals = calculateQuoteTotals({
      boqValue: Math.max(0, boqRes.value),
      designFee: Math.max(0, designRes.value),
      pmcFee: Math.max(0, pmcRes.value),
      gstRate: Math.max(0, Math.min(100, gstRate)),
    });

    // Duplicate check against existing records and earlier rows in this same file
    const qidLower = quoteId.toLowerCase();
    const compositeKey = `${firmName.toLowerCase()}||${projectName.toLowerCase()}||${boqVersion.toLowerCase()}`;
    const matchById = existingByQuoteId.get(qidLower);
    const matchByComp = firmName && projectName ? existingByComposite.get(compositeKey) : undefined;
    let isDuplicate = false;
    let duplicateMatchId: string | undefined;
    let duplicateReason: string | undefined;

    if (matchById) {
      isDuplicate = true;
      duplicateMatchId = matchById.id;
      duplicateReason = `Matches existing Quote ID ${matchById.quoteId}`;
    } else if (matchByComp) {
      isDuplicate = true;
      duplicateMatchId = matchByComp.id;
      duplicateReason = `Matches existing ${matchByComp.firmName} / ${matchByComp.projectName} (${matchByComp.boqVersion})`;
    } else if (seenInFileIds.has(qidLower)) {
      isDuplicate = true;
      duplicateReason = `Duplicate Quote ID ${quoteId} appears earlier in this file`;
    }
    seenInFileIds.add(qidLower);

    const id = generateUid('qt');
    const record: QuoteRecord = {
      id,
      quoteId,
      firmName,
      projectName,
      boqVersion,
      revisionGroupId: id,
      dateSubmitted,
      dateDrawingReceived,
      status: statusRes.status,
      boqType: typeRes.boqType,
      boqValue: totals.boqValue,
      designFee: totals.designFee,
      pmcFee: totals.pmcFee,
      gstRate: totals.gstRate,
      gstAmount: totals.gstAmount,
      totalValue: totals.totalValue,
      remarks,
      archived: false,
      linkedAnalysisIds: [],
      customFields,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    return {
      rowNumber: idx + 2,
      raw,
      record,
      errors,
      warnings,
      isDuplicate,
      duplicateMatchId,
      duplicateReason,
      skip: errors.length > 0,
    };
  });
}

/**
 * Applies duplicate policy (`skip` | `update` | `import_new`) to build final records to persist.
 */
export function resolveQuoteImportBatch(
  previewRows: QuoteImportPreviewRow[],
  existingQuotes: QuoteRecord[],
  duplicateStrategy: QuoteDuplicateStrategy
): { recordsToSave: QuoteRecord[]; summary: QuoteImportResultSummary } {
  const existingMap = new Map(existingQuotes.map((q) => [q.id, q]));
  const reservedIds = existingQuotes.map((q) => q.quoteId);
  const recordsToSave: QuoteRecord[] = [];
  const summary: QuoteImportResultSummary = { imported: 0, updated: 0, skipped: 0, failed: 0 };

  for (const row of previewRows) {
    if (row.errors.length > 0) {
      if (row.skip) summary.skipped += 1;
      else summary.failed += 1;
      continue;
    }
    if (row.skip) {
      summary.skipped += 1;
      continue;
    }

    if (row.isDuplicate && duplicateStrategy === 'skip') {
      summary.skipped += 1;
      continue;
    }

    if (row.isDuplicate && duplicateStrategy === 'update' && row.duplicateMatchId) {
      const existing = existingMap.get(row.duplicateMatchId);
      if (existing) {
        recordsToSave.push({
          ...row.record,
          id: existing.id,
          quoteId: existing.quoteId,
          revisionGroupId: existing.revisionGroupId || existing.id,
          parentQuoteId: existing.parentQuoteId,
          linkedAnalysisIds: existing.linkedAnalysisIds || [],
          archived: existing.archived,
          createdAt: existing.createdAt,
          updatedAt: nowIso(),
          customFields: {
            ...(existing.customFields || {}),
            ...(row.record.customFields || {}),
          },
        });
        summary.updated += 1;
        continue;
      }
    }

    if (row.isDuplicate && duplicateStrategy === 'import_new') {
      const freshId = generateUid('qt');
      const freshQuoteId = generateNextQuoteId(reservedIds);
      reservedIds.push(freshQuoteId);
      recordsToSave.push({
        ...row.record,
        id: freshId,
        quoteId: freshQuoteId,
        revisionGroupId: freshId,
      });
      summary.imported += 1;
      continue;
    }

    recordsToSave.push(row.record);
    reservedIds.push(row.record.quoteId);
    summary.imported += 1;
  }

  return { recordsToSave, summary };
}

/**
 * RFC-4180 CSV cell escaping (handles commas, double quotes, and multiline text).
 */
export function csvEscapeCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildQuoteExportRowObjects(
  quotes: QuoteRecord[],
  customColumns: CustomColumnDefinition[]
): Record<string, string | number>[] {
  const quoteCols = customColumns.filter((c) => c.scope === 'quote');
  return quotes.map((q) => {
    const totals = calculateQuoteTotals({
      boqValue: q.boqValue,
      designFee: q.designFee,
      pmcFee: q.pmcFee,
      gstRate: q.gstRate,
    });
    const row: Record<string, string | number> = {
      'Quote ID': q.quoteId,
      'Firm Name': q.firmName,
      'Project Name': q.projectName,
      'BOQ Version': q.boqVersion,
      'Date Submitted': q.dateSubmitted || '',
      'Date Drawing Received': q.dateDrawingReceived || '',
      'BOQ Type': q.boqType,
      'Current Status': q.status,
      'BOQ Value (INR)': totals.boqValue,
      'Design Fee (INR)': totals.designFee,
      'PMC Fee (INR)': totals.pmcFee,
      'Base Quote Value (INR)': totals.baseQuoteValue,
      'GST Rate (%)': totals.gstRate,
      'GST Amount (INR)': totals.gstAmount,
      'Total Quote Value (INR)': totals.totalValue,
      'Archived': q.archived ? 'Yes' : 'No',
      'Remarks': q.remarks || '',
      'Linked Rate Analyses': (q.linkedAnalysisIds || []).length,
      'Created Date': q.createdAt ? q.createdAt.slice(0, 10) : '',
      'Last Updated': q.updatedAt ? q.updatedAt.slice(0, 19).replace('T', ' ') : '',
    };
    for (const col of quoteCols) {
      const val = q.customFields?.[col.id];
      if (col.dataType === 'checkbox') {
        row[col.name] = val ? 'Yes' : 'No';
      } else {
        row[col.name] = val === undefined || val === null ? '' : (val as string | number);
      }
    }
    return row;
  });
}

export function buildQuotesCsvString(
  quotes: QuoteRecord[],
  customColumns: CustomColumnDefinition[]
): string {
  const quoteCols = customColumns.filter((c) => c.scope === 'quote');
  const headers = [
    'Quote ID',
    'Firm Name',
    'Project Name',
    'BOQ Version',
    'Date Submitted',
    'Date Drawing Received',
    'BOQ Type',
    'Current Status',
    'BOQ Value (INR)',
    'Design Fee (INR)',
    'PMC Fee (INR)',
    'Base Quote Value (INR)',
    'GST Rate (%)',
    'GST Amount (INR)',
    'Total Quote Value (INR)',
    'Archived',
    'Remarks',
    'Linked Rate Analyses',
    'Created Date',
    'Last Updated',
    ...quoteCols.map((c) => c.name),
  ];
  const rows = buildQuoteExportRowObjects(quotes, customColumns);
  const lines = [
    headers.map(csvEscapeCell).join(','),
    ...rows.map((r) => headers.map((h) => csvEscapeCell(r[h])).join(',')),
  ];
  return lines.join('\r\n');
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportQuotesToCsv(
  quotes: QuoteRecord[],
  customColumns: CustomColumnDefinition[],
  filenamePrefix = 'FitOutRate_Quotes'
): void {
  const csv = buildQuotesCsvString(quotes, customColumns);
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `${filenamePrefix}_${todayIsoDate()}.csv`);
}

function buildDashboardSummaryRows(metrics: QuoteDashboardMetrics): unknown[][] {
  const rows: unknown[][] = [
    ['FitOutRate — Quote Tracking Dashboard Summary'],
    ['Version Mode', metrics.versionMode === 'latest' ? 'Latest Active Version Only' : 'All Quote Versions'],
    ['Generated On', todayIsoDate()],
    [],
    ['KPI Metric', 'Value'],
    ['Total Quotes', metrics.totalQuotes],
    ['BOQ Pending', metrics.boqPending],
    ['Under Negotiation', metrics.underNegotiation],
    ['Won Quotes', metrics.wonQuotes],
    ['Dropped Quotes', metrics.droppedQuotes],
    ['Total Quoted Value (INR, Incl. GST)', metrics.totalQuotedValue],
    ['Total Won Value (INR, Incl. GST)', metrics.totalWonValue],
    ['Win Rate (Won / (Won + Dropped))', metrics.winRateLabel],
    [],
    ['Quotes by Status', 'Count', 'Total Value (INR)'],
    ...metrics.byStatus.map((s) => [s.status, s.count, s.totalValue]),
    [],
    ['Quote Value by BOQ Type', 'Count', 'Total Value (INR)', 'Won Value (INR)'],
    ...metrics.valueByBoqType.map((t) => [t.label, t.count, t.totalValue, t.wonValue]),
    [],
    ['Quote Value by Firm', 'Count', 'Total Value (INR)', 'Won Value (INR)'],
    ...metrics.valueByFirm.map((f) => [f.label, f.count, f.totalValue, f.wonValue]),
    [],
    ['Monthly Quote Trend', 'Quotes Submitted', 'Total Value (INR)', 'Won', 'Dropped', 'Win Rate %'],
    ...metrics.monthlyTrend.map((m) => [
      m.label,
      m.count,
      m.totalValue,
      m.wonCount,
      m.droppedCount,
      m.winRate === null ? 'No data' : m.winRate,
    ]),
  ];
  return rows;
}

export function exportQuotesToExcel(
  quotes: QuoteRecord[],
  customColumns: CustomColumnDefinition[],
  options: { filenamePrefix?: string; versionMode?: QuoteVersionMode } = {}
): void {
  const wb = XLSX.utils.book_new();
  const regRows = buildQuoteExportRowObjects(quotes, customColumns);
  const wsReg = XLSX.utils.json_to_sheet(regRows);
  wsReg['!cols'] = [
    { wch: 12 }, { wch: 24 }, { wch: 28 }, { wch: 12 },
    { wch: 15 }, { wch: 18 }, { wch: 20 }, { wch: 18 },
    { wch: 16 }, { wch: 15 }, { wch: 15 }, { wch: 18 },
    { wch: 11 }, { wch: 16 }, { wch: 19 }, { wch: 10 },
    { wch: 30 }, { wch: 14 }, { wch: 12 }, { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, wsReg, 'Quote Register');

  const metrics = computeQuoteDashboardMetrics(quotes, {
    versionMode: options.versionMode ?? 'latest',
  });
  const wsDash = XLSX.utils.aoa_to_sheet(buildDashboardSummaryRows(metrics));
  wsDash['!cols'] = [{ wch: 36 }, { wch: 22 }, { wch: 22 }, { wch: 22 }, { wch: 14 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, wsDash, 'Dashboard Summary');

  const wsRef = XLSX.utils.aoa_to_sheet([
    ['Allowed Status Values', 'Allowed BOQ Types', 'Calculation Model'],
    ['BOQ Pending', 'Pakka', 'GST-Exclusive Base'],
    ['Under Negotiation', 'Google Sheet', 'Base = BOQ Value + Design Fee + PMC Fee'],
    ['Won', 'Client Provided BOQ', 'GST Amount = Base * GST Rate / 100'],
    ['Dropped', '', 'Total Quote Value = Base + GST Amount'],
  ]);
  wsRef['!cols'] = [{ wch: 22 }, { wch: 24 }, { wch: 42 }];
  XLSX.utils.book_append_sheet(wb, wsRef, 'Reference Lists');

  const name = `${options.filenamePrefix || 'FitOutRate_Quotes'}_${todayIsoDate()}.xlsx`;
  XLSX.writeFile(wb, name);
}

export function exportQuoteDashboardToExcel(
  metrics: QuoteDashboardMetrics,
  filenamePrefix = 'FitOutRate_Quote_Dashboard'
): void {
  const wb = XLSX.utils.book_new();
  const wsDash = XLSX.utils.aoa_to_sheet(buildDashboardSummaryRows(metrics));
  wsDash['!cols'] = [{ wch: 36 }, { wch: 22 }, { wch: 22 }, { wch: 22 }, { wch: 14 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, wsDash, 'Dashboard Summary');
  XLSX.writeFile(wb, `${filenamePrefix}_${todayIsoDate()}.xlsx`);
}

export function downloadQuoteImportTemplate(customColumns: CustomColumnDefinition[]): void {
  const quoteCols = customColumns.filter((c) => c.scope === 'quote');
  const headers = [
    'Quote ID',
    'Firm Name',
    'Project Name',
    'BOQ Version',
    'Date Submitted',
    'Date Drawing Received',
    'BOQ Type',
    'Current Status',
    'BOQ Value',
    'Design Fee',
    'PMC Fee',
    'GST Rate %',
    'Remarks',
    ...quoteCols.map((c) => c.name),
  ];
  const sampleRow = [
    'QT-0001',
    'Studio Horizon Architects',
    'CyberHub Office Fit-Out',
    'V1',
    todayIsoDate(),
    todayIsoDate(),
    'Pakka',
    'BOQ Pending',
    4500000,
    250000,
    180000,
    18,
    'Sample tender record — delete before importing',
    ...quoteCols.map((c) => (c.dataType === 'checkbox' ? 'Yes' : '')),
  ];
  const csv = [headers.map(csvEscapeCell).join(','), sampleRow.map(csvEscapeCell).join(',')].join('\r\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, 'FitOutRate_Quote_Import_Template.csv');
}
