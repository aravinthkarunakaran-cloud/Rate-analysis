import { openDB, DBSchema, IDBPDatabase } from 'idb';
import {
  AppSettings,
  BackupPayload,
  CustomColumnDefinition,
  LabourRecord,
  MaterialRecord,
  QuoteRecord,
  RateAnalysisRecord,
} from '../types';
import { DEFAULT_MARKUP_RULES } from '../utils/calculations';

export const DB_NAME = 'fitoutrate_db';
export const DB_VERSION = 2;

interface FitOutRateDB extends DBSchema {
  materials: {
    key: string;
    value: MaterialRecord;
    indexes: { 'by-code': string; 'by-category': string; 'by-updated': string };
  };
  labour: {
    key: string;
    value: LabourRecord;
    indexes: { 'by-code': string; 'by-trade': string; 'by-updated': string };
  };
  analyses: {
    key: string;
    value: RateAnalysisRecord;
    indexes: { 'by-code': string; 'by-project': string; 'by-updated': string };
  };
  quotes: {
    key: string;
    value: QuoteRecord;
    indexes: {
      'by-code': string;
      'by-firm': string;
      'by-status': string;
      'by-submitted': string;
      'by-updated': string;
    };
  };
  customColumns: {
    key: string;
    value: CustomColumnDefinition;
    indexes: { 'by-scope': string };
  };
  meta: {
    key: string;
    value: { key: string; value: AppSettings | number | string };
  };
}

export const DEFAULT_SETTINGS: AppSettings = {
  companyName: 'FitOutRate Quantity Surveyors',
  companyAddress: '',
  companyLogoDataUrl: '',
  defaultPreparedBy: 'Aravinth',
  defaultReportTitle: 'Interior Fit-Out Rate Analysis',
  currencyCode: 'INR',
  currencySymbol: '₹',
  decimalPrecision: 2,
  defaultMarkups: DEFAULT_MARKUP_RULES,
  includeSignatureBlock: true,
  signatureLabels: ['Prepared By', 'Checked By', 'Approved By'],
  defaultQuoteGstRate: 18,
  hasSeededSampleData: false,
};

let dbPromise: Promise<IDBPDatabase<FitOutRateDB>> | null = null;

function getDb(): Promise<IDBPDatabase<FitOutRateDB>> {
  if (!dbPromise) {
    dbPromise = openDB<FitOutRateDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          const matStore = db.createObjectStore('materials', { keyPath: 'id' });
          matStore.createIndex('by-code', 'materialCode');
          matStore.createIndex('by-category', 'category');
          matStore.createIndex('by-updated', 'updatedAt');

          const labStore = db.createObjectStore('labour', { keyPath: 'id' });
          labStore.createIndex('by-code', 'labourCode');
          labStore.createIndex('by-trade', 'trade');
          labStore.createIndex('by-updated', 'updatedAt');

          const raStore = db.createObjectStore('analyses', { keyPath: 'id' });
          raStore.createIndex('by-code', 'analysisCode');
          raStore.createIndex('by-project', 'projectName');
          raStore.createIndex('by-updated', 'updatedAt');

          const colStore = db.createObjectStore('customColumns', { keyPath: 'id' });
          colStore.createIndex('by-scope', 'scope');

          db.createObjectStore('meta', { keyPath: 'key' });
        }
        if (oldVersion < 2) {
          if (!db.objectStoreNames.contains('quotes')) {
            const quoteStore = db.createObjectStore('quotes', { keyPath: 'id' });
            quoteStore.createIndex('by-code', 'quoteId');
            quoteStore.createIndex('by-firm', 'firmName');
            quoteStore.createIndex('by-status', 'status');
            quoteStore.createIndex('by-submitted', 'dateSubmitted');
            quoteStore.createIndex('by-updated', 'updatedAt');
          }
        }
      },
    });
  }
  return dbPromise;
}

/**
 * Decoupled DataRepository interface.
 * Replace IndexedDB implementation with Supabase, PocketBase, Firebase, or CouchDB/PouchDB
 * adapters in the future without changing UI components.
 */
export const storageRepository = {
  async loadAll(): Promise<{
    materials: MaterialRecord[];
    labour: LabourRecord[];
    analyses: RateAnalysisRecord[];
    quotes: QuoteRecord[];
    customColumns: CustomColumnDefinition[];
    settings: AppSettings;
  }> {
    const db = await getDb();
    const [materials, labour, analyses, quotes, customColumns, settingsEntry] = await Promise.all([
      db.getAll('materials'),
      db.getAll('labour'),
      db.getAll('analyses'),
      db.getAll('quotes'),
      db.getAll('customColumns'),
      db.get('meta', 'settings'),
    ]);

    const storedSettings =
      settingsEntry && typeof settingsEntry.value === 'object'
        ? (settingsEntry.value as AppSettings)
        : undefined;

    return {
      materials: materials.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      labour: labour.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      analyses: analyses.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      quotes: quotes.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')),
      customColumns,
      settings: storedSettings
        ? { ...DEFAULT_SETTINGS, ...storedSettings }
        : { ...DEFAULT_SETTINGS },
    };
  },

  async saveMaterial(record: MaterialRecord): Promise<void> {
    const db = await getDb();
    await db.put('materials', record);
  },

  async saveMaterialsBulk(records: MaterialRecord[]): Promise<void> {
    const db = await getDb();
    const tx = db.transaction('materials', 'readwrite');
    await Promise.all(records.map((r) => tx.store.put(r)));
    await tx.done;
  },

  async deleteMaterial(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('materials', id);
  },

  async deleteMaterialsBulk(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('materials', 'readwrite');
    await Promise.all(ids.map((id) => tx.store.delete(id)));
    await tx.done;
  },

  async saveLabour(record: LabourRecord): Promise<void> {
    const db = await getDb();
    await db.put('labour', record);
  },

  async saveLabourBulk(records: LabourRecord[]): Promise<void> {
    const db = await getDb();
    const tx = db.transaction('labour', 'readwrite');
    await Promise.all(records.map((r) => tx.store.put(r)));
    await tx.done;
  },

  async deleteLabour(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('labour', id);
  },

  async deleteLabourBulk(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('labour', 'readwrite');
    await Promise.all(ids.map((id) => tx.store.delete(id)));
    await tx.done;
  },

  async saveAnalysis(record: RateAnalysisRecord): Promise<void> {
    const db = await getDb();
    await db.put('analyses', record);
  },

  async saveAnalysesBulk(records: RateAnalysisRecord[]): Promise<void> {
    if (records.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('analyses', 'readwrite');
    await Promise.all(records.map((r) => tx.store.put(r)));
    await tx.done;
  },

  async deleteAnalysis(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('analyses', id);
  },

  async deleteAnalysesBulk(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('analyses', 'readwrite');
    await Promise.all(ids.map((id) => tx.store.delete(id)));
    await tx.done;
  },

  async saveQuote(record: QuoteRecord): Promise<void> {
    const db = await getDb();
    await db.put('quotes', record);
  },

  async saveQuotesBulk(records: QuoteRecord[]): Promise<void> {
    if (records.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('quotes', 'readwrite');
    await Promise.all(records.map((r) => tx.store.put(r)));
    await tx.done;
  },

  async deleteQuote(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('quotes', id);
  },

  async deleteQuotesBulk(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('quotes', 'readwrite');
    await Promise.all(ids.map((id) => tx.store.delete(id)));
    await tx.done;
  },

  async saveCustomColumn(col: CustomColumnDefinition): Promise<void> {
    const db = await getDb();
    await db.put('customColumns', col);
  },

  async deleteCustomColumn(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('customColumns', id);
  },

  async saveSettings(settings: AppSettings): Promise<void> {
    const db = await getDb();
    await db.put('meta', { key: 'settings', value: settings });
  },

  async replaceAll(payload: {
    materials: MaterialRecord[];
    labour: LabourRecord[];
    analyses: RateAnalysisRecord[];
    quotes?: QuoteRecord[];
    customColumns: CustomColumnDefinition[];
    settings: AppSettings;
  }): Promise<void> {
    const db = await getDb();
    const tx = db.transaction(
      ['materials', 'labour', 'analyses', 'quotes', 'customColumns', 'meta'],
      'readwrite'
    );

    await Promise.all([
      tx.objectStore('materials').clear(),
      tx.objectStore('labour').clear(),
      tx.objectStore('analyses').clear(),
      tx.objectStore('quotes').clear(),
      tx.objectStore('customColumns').clear(),
    ]);

    await Promise.all([
      ...payload.materials.map((r) => tx.objectStore('materials').put(r)),
      ...payload.labour.map((r) => tx.objectStore('labour').put(r)),
      ...payload.analyses.map((r) => tx.objectStore('analyses').put(r)),
      ...(payload.quotes || []).map((q) => tx.objectStore('quotes').put(q)),
      ...payload.customColumns.map((c) => tx.objectStore('customColumns').put(c)),
      tx.objectStore('meta').put({ key: 'settings', value: payload.settings }),
    ]);

    await tx.done;
  },

  async clearAllData(): Promise<void> {
    const db = await getDb();
    const tx = db.transaction(
      ['materials', 'labour', 'analyses', 'quotes', 'customColumns'],
      'readwrite'
    );
    await Promise.all([
      tx.objectStore('materials').clear(),
      tx.objectStore('labour').clear(),
      tx.objectStore('analyses').clear(),
      tx.objectStore('quotes').clear(),
      tx.objectStore('customColumns').clear(),
    ]);
    await tx.done;
  },

  async estimateStorageUsage(): Promise<{ usageBytes: number; quotaBytes: number } | null> {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        return {
          usageBytes: est.usage ?? 0,
          quotaBytes: est.quota ?? 0,
        };
      } catch {
        return null;
      }
    }
    return null;
  },
};

export function validateBackupPayload(raw: unknown): {
  valid: boolean;
  error?: string;
  payload?: BackupPayload;
} {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Backup file is not a valid JSON object.' };
  }
  const obj = raw as Partial<BackupPayload>;
  if (!Array.isArray(obj.materials) || !Array.isArray(obj.labour) || !Array.isArray(obj.analyses)) {
    return {
      valid: false,
      error: 'Missing required collections (materials, labour, or analyses).',
    };
  }
  if (!obj.customColumns || !Array.isArray(obj.customColumns)) {
    return { valid: false, error: 'Missing customColumns array in backup file.' };
  }
  if (!obj.settings || typeof obj.settings !== 'object') {
    return { valid: false, error: 'Missing settings object in backup file.' };
  }
  if (obj.quotes !== undefined && !Array.isArray(obj.quotes)) {
    return { valid: false, error: 'Invalid quotes array in backup file.' };
  }
  return {
    valid: true,
    payload: {
      appName: 'FitOutRate',
      schemaVersion: typeof obj.schemaVersion === 'number' ? obj.schemaVersion : DB_VERSION,
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
      materials: obj.materials,
      labour: obj.labour,
      analyses: obj.analyses,
      quotes: Array.isArray(obj.quotes) ? obj.quotes : [],
      customColumns: obj.customColumns,
      settings: { ...DEFAULT_SETTINGS, ...obj.settings },
    },
  };
}
