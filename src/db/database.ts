import { openDB, DBSchema, IDBPDatabase } from 'idb';
import {
  AppSettings,
  BackupPayload,
  CommercialProject,
  CustomColumnDefinition,
  LabourRecord,
  MaterialRecord,
  OtherProjectCost,
  PaymentRecord,
  PaymentRequestRecord,
  PettyCashEntry,
  PurchaseOrder,
  QuoteRecord,
  RateAnalysisRecord,
} from '../types';
import { DEFAULT_MARKUP_RULES } from '../utils/calculations';

export const DB_NAME = 'fitoutrate_db';
export const DB_VERSION = 4;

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
  commercialProjects: {
    key: string;
    value: CommercialProject;
    indexes: { 'by-code': string; 'by-status': string; 'by-updated': string };
  };
  purchaseOrders: {
    key: string;
    value: PurchaseOrder;
    indexes: { 'by-project': string; 'by-vendor': string; 'by-status': string; 'by-date': string };
  };
  payments: {
    key: string;
    value: PaymentRecord;
    indexes: { 'by-project': string; 'by-vendor': string; 'by-date': string; 'by-status': string };
  };
  otherCosts: {
    key: string;
    value: OtherProjectCost;
    indexes: { 'by-project': string; 'by-date': string; 'by-category': string };
  };
  paymentRequests: {
    key: string;
    value: PaymentRequestRecord;
    indexes: { 'by-project': string; 'by-vendor': string; 'by-status': string; 'by-date': string };
  };
  pettyCashEntries: {
    key: string;
    value: PettyCashEntry;
    indexes: { 'by-holder': string; 'by-date': string; 'by-project': string; 'by-type': string };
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
  defaultCommercialCostBasis: 'excl_gst',
  defaultPaymentRequestBasis: 'incl_gst',
  hasSeededSampleData: false,
};

let dbPromise: Promise<IDBPDatabase<FitOutRateDB>> | null = null;

/** Browser closed the connection (versionchange in another tab, tab
 *  freeze/crash, storage pressure). Cached promise must be dropped and
 *  the DB reopened — otherwise every later transaction throws
 *  InvalidStateError "database connection is closing" forever, which
 *  silently killed a 222-row import before its cloud write ran. */
export function isDbConnectionClosingError(err: unknown): boolean {
  const name = (err as { name?: string })?.name || '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    name === 'InvalidStateError' ||
    /connection is closing|database connection|transaction.*closing/i.test(msg)
  );
}

function resetDbPromise(): void {
  dbPromise = null;
}

function getDb(): Promise<IDBPDatabase<FitOutRateDB>> {
  if (!dbPromise) {
    dbPromise = openDB<FitOutRateDB>(DB_NAME, DB_VERSION, {
      blocked() {
        console.warn('FitOutRate IndexedDB open blocked by another tab.');
      },
      blocking() {
        // Another tab wants a version upgrade: close so it can proceed,
        // next getDb() reopens fresh instead of using a closing handle.
        void dbPromise?.then((db) => db.close()).catch(() => {});
        resetDbPromise();
      },
      terminated() {
        resetDbPromise();
      },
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
        if (oldVersion < 3) {
          if (!db.objectStoreNames.contains('commercialProjects')) {
            const prjStore = db.createObjectStore('commercialProjects', { keyPath: 'id' });
            prjStore.createIndex('by-code', 'projectCode');
            prjStore.createIndex('by-status', 'status');
            prjStore.createIndex('by-updated', 'updatedAt');
          }
          if (!db.objectStoreNames.contains('purchaseOrders')) {
            const poStore = db.createObjectStore('purchaseOrders', { keyPath: 'id' });
            poStore.createIndex('by-project', 'projectId');
            poStore.createIndex('by-vendor', 'vendorName');
            poStore.createIndex('by-status', 'status');
            poStore.createIndex('by-date', 'poDate');
          }
          if (!db.objectStoreNames.contains('payments')) {
            const payStore = db.createObjectStore('payments', { keyPath: 'id' });
            payStore.createIndex('by-project', 'projectId');
            payStore.createIndex('by-vendor', 'vendorName');
            payStore.createIndex('by-date', 'paymentDate');
            payStore.createIndex('by-status', 'status');
          }
          if (!db.objectStoreNames.contains('otherCosts')) {
            const costStore = db.createObjectStore('otherCosts', { keyPath: 'id' });
            costStore.createIndex('by-project', 'projectId');
            costStore.createIndex('by-date', 'costDate');
            costStore.createIndex('by-category', 'category');
          }
          if (!db.objectStoreNames.contains('paymentRequests')) {
            const prStore = db.createObjectStore('paymentRequests', { keyPath: 'id' });
            prStore.createIndex('by-project', 'projectId');
            prStore.createIndex('by-vendor', 'vendorName');
            prStore.createIndex('by-status', 'status');
            prStore.createIndex('by-date', 'requestDate');
          }
        }
        if (oldVersion < 4) {
          if (!db.objectStoreNames.contains('pettyCashEntries')) {
            const pcStore = db.createObjectStore('pettyCashEntries', { keyPath: 'id' });
            pcStore.createIndex('by-holder', 'holderName');
            pcStore.createIndex('by-date', 'entryDate');
            pcStore.createIndex('by-project', 'projectId');
            pcStore.createIndex('by-type', 'entryType');
          }
        }
      },
    }).catch((err) => {
      resetDbPromise();
      throw err;
    });
  }
  return dbPromise;
}

/** Run a storage op, reopening the DB and retrying on a closing
 *  connection instead of failing the caller (import) permanently. */
export async function withDbRetry<T>(op: () => Promise<T>, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await op();
    } catch (err) {
      lastErr = err;
      if (!isDbConnectionClosingError(err) || i === attempts - 1) throw err;
      resetDbPromise();
      await new Promise((r) => setTimeout(r, 150 * (i + 1)));
    }
  }
  throw lastErr;
}

/**
 * Decoupled DataRepository interface.
 * Replace IndexedDB implementation with Supabase, PocketBase, Firebase, or CouchDB/PouchDB
 * adapters in the future without changing UI components.
 */

type ReplaceableStore =
  | 'materials' | 'labour' | 'analyses' | 'quotes' | 'commercialProjects'
  | 'purchaseOrders' | 'payments' | 'otherCosts' | 'paymentRequests'
  | 'pettyCashEntries' | 'customColumns';

/**
 * Replace a store's contents exactly (clear + put in one transaction).
 * Cloud snapshot handlers must use this, not the put-only save*Bulk:
 * put-only merges the snapshot into whatever stale/seed rows are cached,
 * so deleted records resurrect and counts inflate (e.g. 990 materials
 * from local seed + 500 cloud). save*Bulk stays put-only for
 * changed-only migration/import saves, which must never clear.
 */
async function replaceStore<T extends { id: string }>(
  store: ReplaceableStore,
  records: T[],
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(store, 'readwrite');
  await tx.store.clear();
  await Promise.all(records.map((r) => tx.store.put(r as never)));
  await tx.done;
}

const rawStorageRepository = {
  async loadAll(): Promise<{
    materials: MaterialRecord[];
    labour: LabourRecord[];
    analyses: RateAnalysisRecord[];
    quotes: QuoteRecord[];
    commercialProjects: CommercialProject[];
    purchaseOrders: PurchaseOrder[];
    payments: PaymentRecord[];
    otherCosts: OtherProjectCost[];
    paymentRequests: PaymentRequestRecord[];
    pettyCashEntries: PettyCashEntry[];
    customColumns: CustomColumnDefinition[];
    settings: AppSettings;
    cacheWorkspaceId: string | null;
  }> {
    const db = await getDb();
    const [
      materials,
      labour,
      analyses,
      quotes,
      commercialProjects,
      purchaseOrders,
      payments,
      otherCosts,
      paymentRequests,
      pettyCashEntries,
      customColumns,
      settingsEntry,
      cacheWsEntry,
    ] = await Promise.all([
      db.getAll('materials'),
      db.getAll('labour'),
      db.getAll('analyses'),
      db.getAll('quotes'),
      db.getAll('commercialProjects'),
      db.getAll('purchaseOrders'),
      db.getAll('payments'),
      db.getAll('otherCosts'),
      db.getAll('paymentRequests'),
      db.getAll('pettyCashEntries'),
      db.getAll('customColumns'),
      db.get('meta', 'settings'),
      db.get('meta', 'cacheWorkspaceId'),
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
      commercialProjects: commercialProjects.sort((a, b) =>
        (b.updatedAt || '').localeCompare(a.updatedAt || '')
      ),
      purchaseOrders: purchaseOrders.sort((a, b) =>
        (b.poDate || b.updatedAt || '').localeCompare(a.poDate || a.updatedAt || '')
      ),
      payments: payments.sort((a, b) =>
        (b.paymentDate || b.updatedAt || '').localeCompare(a.paymentDate || a.updatedAt || '')
      ),
      otherCosts: otherCosts.sort((a, b) =>
        (b.costDate || b.updatedAt || '').localeCompare(a.costDate || a.updatedAt || '')
      ),
      paymentRequests: paymentRequests.sort((a, b) =>
        (b.requestDate || b.updatedAt || '').localeCompare(a.requestDate || a.updatedAt || '')
      ),
      pettyCashEntries: pettyCashEntries.sort((a, b) =>
        (b.entryDate || b.updatedAt || '').localeCompare(a.entryDate || a.updatedAt || '')
      ),
      customColumns,
      settings: storedSettings
        ? { ...DEFAULT_SETTINGS, ...storedSettings }
        : { ...DEFAULT_SETTINGS },
      cacheWorkspaceId:
        cacheWsEntry && typeof cacheWsEntry.value === 'string' ? cacheWsEntry.value : null,
    };
  },

  /** Tag the IndexedDB cache with its workspace so stale other-workspace rows are never shown. */
  async setCacheWorkspaceId(workspaceId: string): Promise<void> {
    const db = await getDb();
    await db.put('meta', { key: 'cacheWorkspaceId', value: workspaceId });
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

  async replaceMaterialsBulk(records: MaterialRecord[]): Promise<void> {
    await replaceStore('materials', records);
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

  async replaceLabourBulk(records: LabourRecord[]): Promise<void> {
    await replaceStore('labour', records);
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

  async replaceAnalysesBulk(records: RateAnalysisRecord[]): Promise<void> {
    await replaceStore('analyses', records);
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

  async replaceQuotesBulk(records: QuoteRecord[]): Promise<void> {
    await replaceStore('quotes', records);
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

  // --- Commercial Projects ---
  async saveCommercialProject(record: CommercialProject): Promise<void> {
    const db = await getDb();
    await db.put('commercialProjects', record);
  },

  async saveCommercialProjectsBulk(records: CommercialProject[]): Promise<void> {
    if (records.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('commercialProjects', 'readwrite');
    await Promise.all(records.map((r) => tx.store.put(r)));
    await tx.done;
  },

  async replaceCommercialProjectsBulk(records: CommercialProject[]): Promise<void> {
    await replaceStore('commercialProjects', records);
  },

  async deleteCommercialProject(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('commercialProjects', id);
  },

  async deleteCommercialProjectsBulk(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('commercialProjects', 'readwrite');
    await Promise.all(ids.map((id) => tx.store.delete(id)));
    await tx.done;
  },

  // --- Purchase Orders ---
  async savePurchaseOrder(record: PurchaseOrder): Promise<void> {
    const db = await getDb();
    await db.put('purchaseOrders', record);
  },

  async savePurchaseOrdersBulk(records: PurchaseOrder[]): Promise<void> {
    if (records.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('purchaseOrders', 'readwrite');
    await Promise.all(records.map((r) => tx.store.put(r)));
    await tx.done;
  },

  async replacePurchaseOrdersBulk(records: PurchaseOrder[]): Promise<void> {
    await replaceStore('purchaseOrders', records);
  },

  async deletePurchaseOrder(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('purchaseOrders', id);
  },

  async deletePurchaseOrdersBulk(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('purchaseOrders', 'readwrite');
    await Promise.all(ids.map((id) => tx.store.delete(id)));
    await tx.done;
  },

  // --- Payments ---
  async savePayment(record: PaymentRecord): Promise<void> {
    const db = await getDb();
    await db.put('payments', record);
  },

  async savePaymentsBulk(records: PaymentRecord[]): Promise<void> {
    if (records.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('payments', 'readwrite');
    await Promise.all(records.map((r) => tx.store.put(r)));
    await tx.done;
  },

  async replacePaymentsBulk(records: PaymentRecord[]): Promise<void> {
    await replaceStore('payments', records);
  },

  async deletePayment(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('payments', id);
  },

  async deletePaymentsBulk(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('payments', 'readwrite');
    await Promise.all(ids.map((id) => tx.store.delete(id)));
    await tx.done;
  },

  // --- Other Project Costs ---
  async saveOtherCost(record: OtherProjectCost): Promise<void> {
    const db = await getDb();
    await db.put('otherCosts', record);
  },

  async saveOtherCostsBulk(records: OtherProjectCost[]): Promise<void> {
    if (records.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('otherCosts', 'readwrite');
    await Promise.all(records.map((r) => tx.store.put(r)));
    await tx.done;
  },

  async replaceOtherCostsBulk(records: OtherProjectCost[]): Promise<void> {
    await replaceStore('otherCosts', records);
  },

  async deleteOtherCost(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('otherCosts', id);
  },

  async deleteOtherCostsBulk(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('otherCosts', 'readwrite');
    await Promise.all(ids.map((id) => tx.store.delete(id)));
    await tx.done;
  },

  // --- Payment Requests ---
  async savePaymentRequest(record: PaymentRequestRecord): Promise<void> {
    const db = await getDb();
    await db.put('paymentRequests', record);
  },

  async savePaymentRequestsBulk(records: PaymentRequestRecord[]): Promise<void> {
    if (records.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('paymentRequests', 'readwrite');
    await Promise.all(records.map((r) => tx.store.put(r)));
    await tx.done;
  },

  async replacePaymentRequestsBulk(records: PaymentRequestRecord[]): Promise<void> {
    await replaceStore('paymentRequests', records);
  },

  async deletePaymentRequest(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('paymentRequests', id);
  },

  // --- Petty Cash Ledger ---
  async savePettyCashEntry(record: PettyCashEntry): Promise<void> {
    const db = await getDb();
    await db.put('pettyCashEntries', record);
  },

  async savePettyCashEntriesBulk(records: PettyCashEntry[]): Promise<void> {
    if (records.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('pettyCashEntries', 'readwrite');
    await Promise.all(records.map((r) => tx.store.put(r)));
    await tx.done;
  },

  async replacePettyCashEntriesBulk(records: PettyCashEntry[]): Promise<void> {
    await replaceStore('pettyCashEntries', records);
  },

  async deletePettyCashEntry(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('pettyCashEntries', id);
  },

  async deletePettyCashEntriesBulk(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await getDb();
    const tx = db.transaction('pettyCashEntries', 'readwrite');
    await Promise.all(ids.map((id) => tx.store.delete(id)));
    await tx.done;
  },

  async saveCustomColumn(col: CustomColumnDefinition): Promise<void> {
    const db = await getDb();
    await db.put('customColumns', col);
  },

  async replaceCustomColumnsBulk(records: CustomColumnDefinition[]): Promise<void> {
    await replaceStore('customColumns', records);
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
    commercialProjects?: CommercialProject[];
    purchaseOrders?: PurchaseOrder[];
    payments?: PaymentRecord[];
    otherCosts?: OtherProjectCost[];
    paymentRequests?: PaymentRequestRecord[];
    pettyCashEntries?: PettyCashEntry[];
    customColumns: CustomColumnDefinition[];
    settings: AppSettings;
  }): Promise<void> {
    const db = await getDb();
    const tx = db.transaction(
      [
        'materials',
        'labour',
        'analyses',
        'quotes',
        'commercialProjects',
        'purchaseOrders',
        'payments',
        'otherCosts',
        'paymentRequests',
        'pettyCashEntries',
        'customColumns',
        'meta',
      ],
      'readwrite'
    );

    await Promise.all([
      tx.objectStore('materials').clear(),
      tx.objectStore('labour').clear(),
      tx.objectStore('analyses').clear(),
      tx.objectStore('quotes').clear(),
      tx.objectStore('commercialProjects').clear(),
      tx.objectStore('purchaseOrders').clear(),
      tx.objectStore('payments').clear(),
      tx.objectStore('otherCosts').clear(),
      tx.objectStore('paymentRequests').clear(),
      tx.objectStore('pettyCashEntries').clear(),
      tx.objectStore('customColumns').clear(),
    ]);

    await Promise.all([
      ...payload.materials.map((r) => tx.objectStore('materials').put(r)),
      ...payload.labour.map((r) => tx.objectStore('labour').put(r)),
      ...payload.analyses.map((r) => tx.objectStore('analyses').put(r)),
      ...(payload.quotes || []).map((q) => tx.objectStore('quotes').put(q)),
      ...(payload.commercialProjects || []).map((p) =>
        tx.objectStore('commercialProjects').put(p)
      ),
      ...(payload.purchaseOrders || []).map((p) => tx.objectStore('purchaseOrders').put(p)),
      ...(payload.payments || []).map((p) => tx.objectStore('payments').put(p)),
      ...(payload.otherCosts || []).map((c) => tx.objectStore('otherCosts').put(c)),
      ...(payload.paymentRequests || []).map((r) => tx.objectStore('paymentRequests').put(r)),
      ...(payload.pettyCashEntries || []).map((e) => tx.objectStore('pettyCashEntries').put(e)),
      ...payload.customColumns.map((c) => tx.objectStore('customColumns').put(c)),
      tx.objectStore('meta').put({ key: 'settings', value: payload.settings }),
    ]);

    await tx.done;
  },

  async clearAllData(): Promise<void> {
    const db = await getDb();
    const tx = db.transaction(
      [
        'materials',
        'labour',
        'analyses',
        'quotes',
        'commercialProjects',
        'purchaseOrders',
        'payments',
        'otherCosts',
        'paymentRequests',
        'pettyCashEntries',
        'customColumns',
      ],
      'readwrite'
    );
    await Promise.all([
      tx.objectStore('materials').clear(),
      tx.objectStore('labour').clear(),
      tx.objectStore('analyses').clear(),
      tx.objectStore('quotes').clear(),
      tx.objectStore('commercialProjects').clear(),
      tx.objectStore('purchaseOrders').clear(),
      tx.objectStore('payments').clear(),
      tx.objectStore('otherCosts').clear(),
      tx.objectStore('paymentRequests').clear(),
      tx.objectStore('pettyCashEntries').clear(),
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
  const optionalArrays: Array<keyof BackupPayload> = [
    'commercialProjects',
    'purchaseOrders',
    'payments',
    'otherCosts',
    'paymentRequests',
    'pettyCashEntries',
  ];
  for (const key of optionalArrays) {
    if (obj[key] !== undefined && !Array.isArray(obj[key])) {
      return { valid: false, error: `Invalid ${key} array in backup file.` };
    }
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
      commercialProjects: Array.isArray(obj.commercialProjects) ? obj.commercialProjects : [],
      purchaseOrders: Array.isArray(obj.purchaseOrders) ? obj.purchaseOrders : [],
      payments: Array.isArray(obj.payments) ? obj.payments : [],
      otherCosts: Array.isArray(obj.otherCosts) ? obj.otherCosts : [],
      paymentRequests: Array.isArray(obj.paymentRequests) ? obj.paymentRequests : [],
      pettyCashEntries: Array.isArray(obj.pettyCashEntries) ? obj.pettyCashEntries : [],
      customColumns: obj.customColumns,
      settings: { ...DEFAULT_SETTINGS, ...obj.settings },
    },
  };
}

/** Every storage method retries once+ on a closing IDB connection. */
export const storageRepository: typeof rawStorageRepository = new Proxy(
  rawStorageRepository,
  {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) =>
        withDbRetry(() => (value as (...a: unknown[]) => Promise<unknown>).apply(target, args));
    },
  }
);
