import { AppSettings, LabourRecord, MaterialRecord } from '../types';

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
