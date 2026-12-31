import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  AppSettings,
  BackupPayload,
  BomLineItem,
  CommercialProject,
  CustomColumnDefinition,
  CustomColumnScope,
  LabourRecord,
  MaterialRecord,
  NavRoute,
  OtherProjectCost,
  PaymentRecord,
  PaymentRequestRecord,
  PettyCashEntry,
  PurchaseOrder,
  QuoteRecord,
  QuoteStatus,
  RateAnalysisRecord,
} from '../types';
import {
  DB_VERSION,
  DEFAULT_SETTINGS,
  storageRepository,
} from '../db/database';
import { firestoreRepository, type WorkspaceMeta } from '../db/firestoreRepository';
import { snapshotShrinkWarning } from '../utils/recordCounts';
import { cacheMatchesPersisted, manualWorkspaceStorageKey, activeWorkspaceStorageKey } from '../utils/workspaceChoice';
import { auth, googleProvider, testConnection } from '../firebase/client';
import {
  ATTACHED_ANALYSES,
  ATTACHED_CUSTOM_COLUMNS,
  ATTACHED_LABOUR,
  ATTACHED_MATERIALS,
} from '../data/attachedSheetData';
import {
  calculateAnalysis,
  DEFAULT_MARKUP_RULES,
  DEFAULT_MATERIAL_WASTAGE_PCT,
  ensureDefaultTransportMarkup,
  findStaleRows,
  getAnalysisWastageColId,
  getMaterialDefaultWastage,
  syncAnalysesWithLabour,
  syncAnalysesWithLibraries,
  syncAnalysesWithMaterial,
} from '../utils/calculations';
import {
  generateNextCode,
  generateUid,
  incrementRevision,
  nowIso,
  todayIsoDate,
} from '../utils/formatters';
import {
  calculateQuoteTotals,
  DEFAULT_QUOTE_GST_RATE,
  generateNextQuoteId,
  getQuoteRevisionHistory,
  suggestNextBoqVersion,
} from '../utils/quoteCalculations';
import {
  calculatePoValues,
  computePaymentRequestTotals,
  detectStalePaymentRequest,
  generateSequentialCode,
} from '../utils/commercialCalculations';

export type SaveStatus = 'saved' | 'saving' | 'error';

const LOCAL_DEFAULTS_MIGRATION_KEY = 'fitoutrate_defaults_v2_local';
const CLOUD_DEFAULTS_MIGRATION_PREFIX = 'fitoutrate_defaults_v2_cloud_';
const LOCAL_MAT_WASTAGE_5_KEY = 'fitoutrate_mat_wastage_5_local';
const CLOUD_MAT_WASTAGE_5_PREFIX = 'fitoutrate_mat_wastage_5_cloud_';
const CLOUD_RA_WASTAGE_5_PREFIX = 'fitoutrate_ra_wastage_5_cloud_';

function applyMaterialWastage5Migration(
  materials: MaterialRecord[],
  analyses: RateAnalysisRecord[],
  customColumns: CustomColumnDefinition[]
): {
  materials: MaterialRecord[];
  changedMaterials: MaterialRecord[];
  analyses: RateAnalysisRecord[];
  changedAnalyses: RateAnalysisRecord[];
  customColumns: CustomColumnDefinition[];
  changedColumns: CustomColumnDefinition[];
} {
  const matWastageCol =
    customColumns.find((c) => c.scope === 'material' && c.id === 'cc_mat_wastage') ||
    customColumns.find((c) => c.scope === 'material' && /wastage/i.test(c.name));
  const matWastageColId = matWastageCol?.id || 'cc_mat_wastage';
  const raWastageColId = getAnalysisWastageColId(customColumns);

  const changedColumns: CustomColumnDefinition[] = [];
  const nextColumns = customColumns.map((c) => {
    if (c.id === matWastageColId && (c.defaultValue === undefined || c.defaultValue === '' || Number(c.defaultValue) === 0)) {
      const updatedCol: CustomColumnDefinition = {
        ...c,
        defaultValue: DEFAULT_MATERIAL_WASTAGE_PCT,
        updatedAt: nowIso(),
      };
      changedColumns.push(updatedCol);
      return updatedCol;
    }
    return c;
  });

  const changedMaterials: MaterialRecord[] = [];
  const nextMaterials = materials.map((m) => {
    const raw = m.customFields?.[matWastageColId];
    if (raw !== undefined && raw !== '' && Number(raw) !== 0) return m;
    const updatedMat: MaterialRecord = {
      ...m,
      customFields: { ...(m.customFields || {}), [matWastageColId]: DEFAULT_MATERIAL_WASTAGE_PCT },
      updatedAt: nowIso(),
    };
    changedMaterials.push(updatedMat);
    return updatedMat;
  });

  const changedAnalyses: RateAnalysisRecord[] = [];
  const nextAnalyses = analyses.map((a) => {
    let rowsChanged = false;
    const nextRows = (a.rows || []).map((row) => {
      if (row.resourceType !== 'material') return row;
      const cur = row.customFields?.[raWastageColId];
      if (cur !== undefined && cur !== '' && Number(cur) !== 0) return row;
      rowsChanged = true;
      return {
        ...row,
        customFields: { ...(row.customFields || {}), [raWastageColId]: DEFAULT_MATERIAL_WASTAGE_PCT },
      };
    });
    if (!rowsChanged) return a;
    const updatedRa: RateAnalysisRecord = {
      ...a,
      rows: nextRows,
      updatedAt: nowIso(),
    };
    changedAnalyses.push(updatedRa);
    return updatedRa;
  });

  return {
    materials: nextMaterials,
    changedMaterials,
    analyses: nextAnalyses,
    changedAnalyses,
    customColumns: nextColumns,
    changedColumns,
  };
}

function applyDefaultsMigration(
  analyses: RateAnalysisRecord[],
  materials: MaterialRecord[],
  customColumns: CustomColumnDefinition[],
  settings: AppSettings
): {
  analyses: RateAnalysisRecord[];
  changedAnalyses: RateAnalysisRecord[];
  settings: AppSettings;
  settingsChanged: boolean;
} {
  const today = todayIsoDate();
  const wastageColId = getAnalysisWastageColId(customColumns);
  const matById = new Map(materials.map((m) => [m.id, m]));
  const matByCode = new Map(
    materials.map((m) => [m.materialCode.trim().toLowerCase(), m])
  );

  const changedAnalyses: RateAnalysisRecord[] = [];
  const nextAnalyses = analyses.map((a) => {
    let changed = false;
    const tr = ensureDefaultTransportMarkup(a.markups || []);
    let nextMarkups = a.markups || [];
    if (tr.changed) {
      nextMarkups = tr.markups;
      changed = true;
    }

    let nextDate = a.analysisDate;
    if (a.analysisDate !== today) {
      nextDate = today;
      changed = true;
    }

    let nextPreparedBy = a.preparedBy;
    if (a.preparedBy !== 'Aravinth') {
      nextPreparedBy = 'Aravinth';
      changed = true;
    }

    let rowsChanged = false;
    const nextRows = (a.rows || []).map((row) => {
      if (row.resourceType !== 'material') return row;
      const existingWastage = row.customFields?.[wastageColId];
      if (existingWastage !== undefined && existingWastage !== '') return row;
      const linkedMat =
        (row.linkedLibraryId ? matById.get(row.linkedLibraryId) : undefined) ||
        (row.linkedLibraryCode
          ? matByCode.get(row.linkedLibraryCode.trim().toLowerCase())
          : undefined);
      if (!linkedMat) return row;
      const matWastage = getMaterialDefaultWastage(linkedMat, customColumns);
      if (matWastage === null) return row;
      rowsChanged = true;
      return {
        ...row,
        customFields: { ...(row.customFields || {}), [wastageColId]: matWastage },
      };
    });
    if (rowsChanged) changed = true;

    if (!changed) return a;
    const updated: RateAnalysisRecord = {
      ...a,
      analysisDate: nextDate,
      preparedBy: nextPreparedBy,
      markups: nextMarkups,
      rows: nextRows,
      updatedAt: nowIso(),
    };
    changedAnalyses.push(updated);
    return updated;
  });

  const defTr = ensureDefaultTransportMarkup(settings.defaultMarkups || DEFAULT_MARKUP_RULES);
  const settingsChanged =
    defTr.changed || settings.defaultPreparedBy !== 'Aravinth';
  const nextSettings: AppSettings = settingsChanged
    ? {
        ...settings,
        defaultPreparedBy: 'Aravinth',
        defaultMarkups: defTr.markups,
      }
    : settings;

  return { analyses: nextAnalyses, changedAnalyses, settings: nextSettings, settingsChanged };
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  text: string;
}

interface AppContextValue {
  isLoading: boolean;
  storageError: string | null;
  saveStatus: SaveStatus;
  lastSavedAt: string | null;
  route: NavRoute;
  setRoute: (route: NavRoute, targetId?: string) => void;
  activeAnalysisId: string | null;
  setActiveAnalysisId: (id: string | null) => void;
  activeQuoteId: string | null;
  setActiveQuoteId: (id: string | null) => void;
  activeProjectId: string | null;
  setActiveProjectId: (id: string | null) => void;

  // Cloud Sync (Firebase Firestore + Auth)
  cloudUser: User | null;
  authReady: boolean;
  isSigningIn: boolean;
  syncMode: 'local' | 'cloud';
  cloudWorkspaceExists: boolean | null;
  workspaceMeta: WorkspaceMeta | null;
  switchWorkspace: (workspaceId: string) => void;
  activeWorkspaceId: string | null;
  isWorkspaceOwner: boolean;
  currentRole: 'owner' | 'editor' | 'viewer';
  canEdit: boolean;
  cloudError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutCloud: () => Promise<void>;
  uploadLocalToCloud: () => Promise<void>;
  inviteTeammate: (email: string, role?: 'editor' | 'viewer') => Promise<void>;
  removeInvitedEmail: (email: string) => Promise<void>;
  setInvitedRole: (email: string, role: 'editor' | 'viewer') => Promise<void>;
  setMemberRole: (memberUid: string, role: 'editor' | 'viewer') => Promise<void>;
  importAttachedWorkingSheet: () => Promise<void>;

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
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
  pushToast: (text: string, type?: ToastMessage['type']) => void;

  // Material CRUD
  saveMaterial: (
    data: Omit<MaterialRecord, 'id' | 'createdAt' | 'updatedAt' | 'rateHistory'> & {
      id?: string;
      rateNote?: string;
    }
  ) => Promise<MaterialRecord>;
  bulkImportMaterials: (records: MaterialRecord[]) => Promise<void>;
  duplicateMaterial: (id: string) => Promise<MaterialRecord | null>;
  deleteMaterial: (id: string) => Promise<void>;
  deleteMaterialsBulk: (ids: string[]) => Promise<void>;

  // Labour CRUD
  saveLabour: (
    data: Omit<LabourRecord, 'id' | 'createdAt' | 'updatedAt' | 'rateHistory'> & {
      id?: string;
      rateNote?: string;
    }
  ) => Promise<LabourRecord>;
  bulkImportLabour: (records: LabourRecord[]) => Promise<void>;
  duplicateLabour: (id: string) => Promise<LabourRecord | null>;
  deleteLabour: (id: string) => Promise<void>;
  deleteLabourBulk: (ids: string[]) => Promise<void>;

  // Rate Analysis CRUD
  createBlankAnalysis: () => Promise<RateAnalysisRecord>;
  saveAnalysis: (
    record: RateAnalysisRecord,
    silent?: boolean,
    baseSnapshot?: RateAnalysisRecord | null
  ) => Promise<RateAnalysisRecord>;
  bulkImportAnalyses: (records: RateAnalysisRecord[]) => Promise<void>;
  saveAnalysisRevision: (id: string, note: string) => Promise<RateAnalysisRecord | null>;
  duplicateAnalysis: (id: string) => Promise<RateAnalysisRecord | null>;
  deleteAnalysis: (id: string) => Promise<void>;
  deleteAnalysesBulk: (ids: string[]) => Promise<void>;
  syncAnalysesWithLatestRates: (
    targetIds?: string[]
  ) => Promise<{ updatedAnalysesCount: number; updatedRowsCount: number }>;

  // Quote Tracking CRUD
  saveQuote: (
    record: QuoteRecord,
    silent?: boolean,
    baseSnapshot?: QuoteRecord | null
  ) => Promise<QuoteRecord>;
  duplicateQuoteAsRevision: (id: string) => Promise<QuoteRecord | null>;
  bulkUpdateQuoteStatus: (ids: string[], status: QuoteStatus) => Promise<void>;
  bulkArchiveQuotes: (ids: string[], archived: boolean) => Promise<void>;
  deleteQuote: (id: string) => Promise<void>;
  deleteQuotesBulk: (ids: string[]) => Promise<void>;
  bulkImportQuotes: (records: QuoteRecord[]) => Promise<void>;

  // Project Commercial Tracker CRUD
  saveCommercialProject: (record: CommercialProject, silent?: boolean) => Promise<CommercialProject>;
  deleteCommercialProject: (id: string) => Promise<void>;
  deleteCommercialProjectsBulk: (ids: string[]) => Promise<void>;
  bulkImportCommercialProjects: (records: CommercialProject[]) => Promise<void>;

  savePurchaseOrder: (record: PurchaseOrder, silent?: boolean) => Promise<PurchaseOrder>;
  duplicatePurchaseOrder: (id: string) => Promise<PurchaseOrder | null>;
  deletePurchaseOrder: (id: string) => Promise<void>;
  deletePurchaseOrdersBulk: (ids: string[]) => Promise<void>;
  bulkImportPurchaseOrders: (records: PurchaseOrder[]) => Promise<void>;

  savePayment: (record: PaymentRecord, silent?: boolean) => Promise<PaymentRecord>;
  reversePayment: (id: string, reason?: string) => Promise<PaymentRecord | null>;
  deletePayment: (id: string) => Promise<void>;
  deletePaymentsBulk: (ids: string[], opts?: { allowPostedDuplicates?: boolean }) => Promise<void>;
  bulkImportPayments: (records: PaymentRecord[]) => Promise<void>;

  saveOtherCost: (record: OtherProjectCost, silent?: boolean) => Promise<OtherProjectCost>;
  deleteOtherCost: (id: string) => Promise<void>;
  deleteOtherCostsBulk: (ids: string[]) => Promise<void>;
  bulkImportOtherCosts: (records: OtherProjectCost[]) => Promise<void>;

  savePaymentRequest: (record: PaymentRequestRecord, silent?: boolean) => Promise<PaymentRequestRecord>;
  duplicatePaymentRequest: (id: string) => Promise<PaymentRequestRecord | null>;
  refreshPaymentRequestBalances: (id: string) => Promise<PaymentRequestRecord | null>;
  deletePaymentRequest: (id: string) => Promise<void>;

  savePettyCashEntry: (record: PettyCashEntry, silent?: boolean) => Promise<PettyCashEntry>;
  deletePettyCashEntry: (id: string) => Promise<void>;
  deletePettyCashEntriesBulk: (ids: string[]) => Promise<void>;
  bulkImportPettyCashEntries: (records: PettyCashEntry[]) => Promise<void>;

  // Custom Columns
  saveCustomColumn: (col: CustomColumnDefinition) => Promise<void>;
  deleteCustomColumn: (id: string, scope: CustomColumnScope) => Promise<void>;

  // Settings & Data Management
  updateSettings: (next: AppSettings) => Promise<void>;
  buildBackupPayload: () => BackupPayload;
  restoreBackupPayload: (payload: BackupPayload, mode: 'replace' | 'merge') => Promise<void>;
  loadSampleDataset: () => Promise<void>;
  clearAllData: () => Promise<void>;

  // BOM Transfer Queue (Carpentry Calculator -> BOM Generator)
  pendingBomItems: BomLineItem[];
  sendItemsToBom: (items: BomLineItem[]) => void;
  consumePendingBomItems: () => BomLineItem[];
}

const AppContext = createContext<AppContextValue | null>(null);

const VALID_ROUTES: NavRoute[] = [
  'dashboard',
  'quotes',
  'builder',
  'register',
  'bom',
  'carpentry',
  'materials',
  'labour',
  'comm_dashboard',
  'comm_projects',
  'comm_pos',
  'comm_payments',
  'comm_costs',
  'comm_petty_cash',
  'comm_outstanding',
  'comm_payment_requests',
  'comm_reconciliation',
  'comm_reports',
  'settings',
];

function parseHashRoute(): { route: NavRoute; targetId: string | null } {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const [seg, id] = raw.split('/');
  if (VALID_ROUTES.includes(seg as NavRoute)) {
    return { route: seg as NavRoute, targetId: id || null };
  }
  return { route: 'dashboard', targetId: null };
}


/** Retry a cloud bulk write on transient failures before surfacing.
 *  Success toast in import modal must mean cloud commit confirmed:
 *  bulk import/delete below rethrow after retries, never swallow. */
export async function withCloudRetry<T>(op: () => Promise<T>, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try { return await op(); } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/permission-denied|unauthenticated|invalid-argument/i.test(msg) || i === attempts - 1) throw err;
      await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw lastErr;
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isLoading, setIsLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [cloudWorkspaceExists, setCloudWorkspaceExists] = useState<boolean | null>(null);
  const [workspaceMeta, setWorkspaceMeta] = useState<WorkspaceMeta | null>(null);
  const [workspaceSwitchNonce, setWorkspaceSwitchNonce] = useState(0);
  const [cloudError, setCloudError] = useState<string | null>(null);

  const wsMetaRef = useRef<WorkspaceMeta | null>(null);
  wsMetaRef.current = workspaceMeta;
  const activeWsIdRef = useRef<string | null>(null);
  const bulkSyncDepthRef = useRef(0);
  const subGenRef = useRef(0);
  activeWsIdRef.current = workspaceMeta?.workspaceId ?? cloudUser?.uid ?? null;

  const initialHash = parseHashRoute();
  const [route, setRouteState] = useState<NavRoute>(initialHash.route);
  const [activeAnalysisId, setActiveAnalysisId] = useState<string | null>(
    initialHash.route === 'builder' ? initialHash.targetId : null
  );
  const [activeQuoteId, setActiveQuoteId] = useState<string | null>(
    initialHash.route === 'quotes' ? initialHash.targetId : null
  );
  const [activeProjectId, setActiveProjectId] = useState<string | null>(
    initialHash.route === 'comm_projects' ? initialHash.targetId : null
  );

  const [materials, setMaterials] = useState<MaterialRecord[]>([]);
  const [labour, setLabour] = useState<LabourRecord[]>([]);
  const [analyses, setAnalyses] = useState<RateAnalysisRecord[]>([]);
  const [quotes, setQuotes] = useState<QuoteRecord[]>([]);
  const [commercialProjects, setCommercialProjects] = useState<CommercialProject[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [otherCosts, setOtherCosts] = useState<OtherProjectCost[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequestRecord[]>([]);
  const [pettyCashEntries, setPettyCashEntries] = useState<PettyCashEntry[]>([]);
  const [customColumns, setCustomColumns] = useState<CustomColumnDefinition[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [pendingBomItems, setPendingBomItems] = useState<BomLineItem[]>([]);
  const pendingBomRef = useRef<BomLineItem[]>([]);
  pendingBomRef.current = pendingBomItems;

  // Mirror of latest local state for safe cloud initialization uploads
  const localRef = useRef({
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
    settings,
  });
  localRef.current = {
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
    settings,
  };

  const syncMode: 'local' | 'cloud' = cloudUser ? 'cloud' : 'local';
  const activeWorkspaceId = workspaceMeta?.workspaceId ?? null;
  const isWorkspaceOwner = Boolean(
    cloudUser && workspaceMeta && workspaceMeta.ownerId === cloudUser.uid
  );
  const currentRole: 'owner' | 'editor' | 'viewer' = !cloudUser || !workspaceMeta
    ? 'owner'
    : workspaceMeta.ownerId === cloudUser.uid
      ? 'owner'
      : (workspaceMeta.viewerIds || []).includes(cloudUser.uid)
        ? 'viewer'
        : 'editor';
  const canEdit = currentRole !== 'viewer';

  const pushToast = useCallback((text: string, type: ToastMessage['type'] = 'success') => {
    const id = generateUid('toast');
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const setRoute = useCallback((nextRoute: NavRoute, targetId?: string) => {
    setRouteState(nextRoute);
    if (nextRoute === 'builder' && targetId !== undefined) {
      setActiveAnalysisId(targetId);
      window.location.hash = targetId ? `#/${nextRoute}/${targetId}` : `#/${nextRoute}`;
    } else if (nextRoute === 'quotes' && targetId !== undefined) {
      setActiveQuoteId(targetId || null);
      window.location.hash = targetId ? `#/${nextRoute}/${targetId}` : `#/${nextRoute}`;
    } else if (nextRoute === 'comm_projects' && targetId !== undefined) {
      setActiveProjectId(targetId || null);
      window.location.hash = targetId ? `#/${nextRoute}/${targetId}` : `#/${nextRoute}`;
    } else {
      window.location.hash = `#/${nextRoute}`;
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHashRoute();
      setRouteState(parsed.route);
      if (parsed.route === 'builder' && parsed.targetId) setActiveAnalysisId(parsed.targetId);
      if (parsed.route === 'quotes') setActiveQuoteId(parsed.targetId);
      if (parsed.route === 'comm_projects') setActiveProjectId(parsed.targetId);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Validate Firestore connectivity once on boot
  useEffect(() => {
    void testConnection();
  }, []);

  // Listen for Firebase Auth state changes
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setCloudUser(user);
      setAuthReady(true);
      if (!user) {
        setCloudWorkspaceExists(null);
        setWorkspaceMeta(null);
        setCloudError(null);
      }
    });
    return unsub;
  }, []);

  // Load persisted data from IndexedDB on boot (seeding exact attached CSV items once if completely fresh)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const loaded = await storageRepository.loadAll();
        if (cancelled) return;

        // Cache belongs to another workspace than the persisted active one:
        // never show its counts — cloud snapshots will repopulate.
        try {
          const persistedIds = Object.keys(window.localStorage)
            .filter((k) => k.startsWith('fitoutrate.activeWorkspaceId.'))
            .map((k) => window.localStorage.getItem(k))
            .filter((v): v is string => Boolean(v));
          if (!cacheMatchesPersisted(loaded.cacheWorkspaceId, persistedIds)) {
            loaded.materials = []; loaded.labour = []; loaded.analyses = [];
            loaded.quotes = []; loaded.commercialProjects = [];
            loaded.purchaseOrders = []; loaded.payments = [];
            loaded.otherCosts = []; loaded.paymentRequests = [];
            loaded.pettyCashEntries = [];
          }
        } catch { /* storage unavailable */ }

        const isCompletelyFresh =
          !loaded.settings.hasSeededSampleData &&
          loaded.materials.length === 0 &&
          loaded.labour.length === 0 &&
          loaded.analyses.length === 0;

        if (isCompletelyFresh) {
          const seededSettings: AppSettings = {
            ...DEFAULT_SETTINGS,
            hasSeededSampleData: true,
          };
          await storageRepository.replaceAll({
            materials: ATTACHED_MATERIALS,
            labour: ATTACHED_LABOUR,
            analyses: ATTACHED_ANALYSES,
            quotes: [],
            commercialProjects: [],
            purchaseOrders: [],
            payments: [],
            otherCosts: [],
            paymentRequests: [],
            pettyCashEntries: [],
            customColumns: ATTACHED_CUSTOM_COLUMNS,
            settings: seededSettings,
          });
          if (cancelled) return;
          setMaterials(ATTACHED_MATERIALS);
          setLabour(ATTACHED_LABOUR);
          setAnalyses(ATTACHED_ANALYSES);
          setQuotes([]);
          setCommercialProjects([]);
          setPurchaseOrders([]);
          setPayments([]);
          setOtherCosts([]);
          setPaymentRequests([]);
          setPettyCashEntries([]);
          setCustomColumns(ATTACHED_CUSTOM_COLUMNS);
          setSettings(seededSettings);
          setActiveAnalysisId((prev) => prev || ATTACHED_ANALYSES[0]?.id || null);
        } else {
          const alreadyMigrated =
            typeof window !== 'undefined' &&
            window.localStorage.getItem(LOCAL_DEFAULTS_MIGRATION_KEY) === '1';

          let finalMaterials = loaded.materials;
          let finalAnalyses = loaded.analyses;
          let finalColumns = loaded.customColumns;
          let finalSettings = loaded.settings;

          if (!alreadyMigrated) {
            const migrated = applyDefaultsMigration(
              loaded.analyses,
              finalMaterials,
              finalColumns,
              loaded.settings
            );
            finalAnalyses = migrated.analyses;
            finalSettings = migrated.settings;
            if (migrated.changedAnalyses.length > 0) {
              await storageRepository.saveAnalysesBulk(migrated.changedAnalyses);
            }
            if (migrated.settingsChanged) {
              await storageRepository.saveSettings(finalSettings);
            }
            try {
              window.localStorage.setItem(LOCAL_DEFAULTS_MIGRATION_KEY, '1');
            } catch {
              // ignore storage quota errors
            }
          }

          const wastage5Migrated =
            typeof window !== 'undefined' &&
            window.localStorage.getItem(LOCAL_MAT_WASTAGE_5_KEY) === '1';

          if (!wastage5Migrated) {
            const w5 = applyMaterialWastage5Migration(
              finalMaterials,
              finalAnalyses,
              finalColumns
            );
            finalMaterials = w5.materials;
            finalAnalyses = w5.analyses;
            finalColumns = w5.customColumns;
            if (w5.changedMaterials.length > 0) {
              await storageRepository.saveMaterialsBulk(w5.changedMaterials);
            }
            if (w5.changedAnalyses.length > 0) {
              await storageRepository.saveAnalysesBulk(w5.changedAnalyses);
            }
            if (w5.changedColumns.length > 0) {
              await Promise.all(w5.changedColumns.map((c) => storageRepository.saveCustomColumn(c)));
            }
            try {
              window.localStorage.setItem(LOCAL_MAT_WASTAGE_5_KEY, '1');
            } catch {
              // ignore storage quota errors
            }
          }

          // Ensure all linked Rate Analysis rows reflect exact live Material/Labour Library values
          // (wastage %, make/brand, price, spec, unit, GST) right on boot
          const bootSync = syncAnalysesWithLibraries(
            finalAnalyses,
            finalMaterials,
            loaded.labour,
            finalColumns,
            { syncWastage: true, syncRate: false }
          );
          if (bootSync.changedAnalyses.length > 0) {
            finalAnalyses = bootSync.analyses;
            await storageRepository.saveAnalysesBulk(bootSync.changedAnalyses);
          }

          if (cancelled) return;
          setMaterials(finalMaterials);
          setLabour(loaded.labour);
          setAnalyses(finalAnalyses);
          setQuotes(loaded.quotes || []);
          setCommercialProjects(loaded.commercialProjects || []);
          setPurchaseOrders(loaded.purchaseOrders || []);
          setPayments(loaded.payments || []);
          setOtherCosts(loaded.otherCosts || []);
          setPaymentRequests(loaded.paymentRequests || []);
          setPettyCashEntries(loaded.pettyCashEntries || []);
          setCustomColumns(finalColumns);
          setSettings(finalSettings);
          setActiveAnalysisId((prev) =>
            prev && finalAnalyses.some((a) => a.id === prev)
              ? prev
              : finalAnalyses[0]?.id || null
          );
        }
        setLastSavedAt(nowIso());
      } catch (err) {
        if (!cancelled) {
          setStorageError(
            err instanceof Error
              ? err.message
              : 'IndexedDB storage could not be initialized in this browser.'
          );
          setSaveStatus('error');
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Live shared Firestore resolution & real-time subscriptions when authenticated
  const cloudUid = cloudUser?.uid ?? null;
  const cloudEmail = cloudUser?.email ?? null;

  useEffect(() => {
    if (!authReady || !cloudUid || isLoading) return;
    let cancelled = false;
    let unsubs: Array<() => void> = [];
    const gen = ++subGenRef.current;
    setCloudError(null);

    void (async () => {
      try {
        // Retry transient workspace-lookup failures: falling back to a
        // different workspace on one failed query flipped datasets.
        let resolved: Awaited<ReturnType<typeof firestoreRepository.resolveActiveWorkspace>> = null;
        for (let attempt = 0; ; attempt++) {
          try {
            resolved = await firestoreRepository.resolveActiveWorkspace(cloudUid, cloudEmail);
            break;
          } catch (err) {
            const retryable = (err as { retryable?: boolean })?.retryable !== false;
            if (cancelled || !retryable || attempt >= 3) throw err;
            await new Promise((r) => window.setTimeout(r, 800 * (attempt + 1)));
            if (cancelled) return;
          }
        }
        if (cancelled) return;

        let isNewWorkspace = false;
        if (!resolved) {
          isNewWorkspace = true;
          const newMeta: WorkspaceMeta = {
            workspaceId: cloudUid,
            ownerId: cloudUid,
            memberIds: [cloudUid],
            invitedEmails: [],
            viewerIds: [],
            viewerEmails: [],
            memberEmails: cloudEmail ? { [cloudUid]: cloudEmail.trim().toLowerCase() } : {},
          };
          const snap = localRef.current;
          const hasLocal =
            snap.materials.length > 0 ||
            snap.labour.length > 0 ||
            snap.analyses.length > 0;
          const seedPayload = hasLocal
            ? snap
            : {
                materials: ATTACHED_MATERIALS,
                labour: ATTACHED_LABOUR,
                analyses: ATTACHED_ANALYSES,
                customColumns: ATTACHED_CUSTOM_COLUMNS,
                settings: { ...snap.settings, hasSeededSampleData: true },
              };

          setSaveStatus('saving');
          await firestoreRepository.uploadDatasetBatch(cloudUid, cloudUid, newMeta, seedPayload);
          if (cancelled) return;
          resolved = newMeta;
          setSaveStatus('saved');
          setLastSavedAt(nowIso());
          pushToast('Live cloud workspace created and synced automatically.');
        }

        const wsId = resolved.workspaceId;
        const isSharedJoin = resolved.ownerId !== cloudUid;
        setWorkspaceMeta(resolved);
        wsMetaRef.current = resolved;
        activeWsIdRef.current = wsId;
        setCloudWorkspaceExists(true);

        if (isSharedJoin) {
          pushToast('Joined shared team workspace — syncing live in real time.', 'info');
        } else if (!isNewWorkspace) {
          // Non-empty local cache protection only on the very first empty snapshot if owner workspace had zero items
        }

        let gotFirstMat = false;
        let gotFirstLab = false;
        let gotFirstRa = false;
        let gotFirstQ = false;
        let gotFirstProj = false;
        let gotFirstPo = false;
        let gotFirstPay = false;
        let gotFirstOc = false;
        let gotFirstPr = false;
        let gotFirstPc = false;

        // Settled in-session counts per commercial collection: warn (never
        // block) if a later snapshot shrinks one sharply — the signature of
        // a workspace flip or partial sync rather than a deliberate edit.
        const settledCounts = new Map<string, number>();
        const warnedShrink = new Set<string>();
        const checkShrink = (label: string, next: number) => {
          const warning = snapshotShrinkWarning(label, settledCounts.get(label), next);
          settledCounts.set(label, next);
          if (warning && !warnedShrink.has(label)) {
            warnedShrink.add(label);
            pushToast(warning, 'warning');
          }
        };

        void storageRepository.setCacheWorkspaceId(wsId).catch(() => {});
        // Ignore snapshots from any superseded subscription/workspace.
        const stale = () =>
          cancelled || gen !== subGenRef.current || activeWsIdRef.current !== wsId;
        unsubs = firestoreRepository.subscribeWorkspace(wsId, {
          onWorkspaceMeta: (meta) => {
            if (stale() || meta.workspaceId !== wsId) return;
            setWorkspaceMeta((prev) => ({ ...meta, availableWorkspaces: meta.availableWorkspaces ?? prev?.availableWorkspaces }));
            wsMetaRef.current = meta;
            activeWsIdRef.current = meta.workspaceId;
          },
          onSettings: (partial) => {
            if (stale()) return;
            setSettings((prev) => ({
              ...prev,
              ...partial,
              companyLogoDataUrl: prev.companyLogoDataUrl,
            }));
          },
          onMaterials: (items) => {
            if (stale()) return;
            const first = !gotFirstMat;
            gotFirstMat = true;
            if (items.length > 0 || isSharedJoin || !first || localRef.current.materials.length === 0) {
              const cloudW5Key = `${CLOUD_MAT_WASTAGE_5_PREFIX}${wsId}`;
              const cloudW5Done =
                typeof window !== 'undefined' && window.localStorage.getItem(cloudW5Key) === '1';

              if (first && items.length > 0 && !cloudW5Done) {
                const w5 = applyMaterialWastage5Migration(
                  items,
                  [],
                  localRef.current.customColumns
                );
                try {
                  window.localStorage.setItem(cloudW5Key, '1');
                } catch {
                  // ignore storage errors
                }
                if (w5.changedMaterials.length > 0 || w5.changedColumns.length > 0) {
                  localRef.current = { ...localRef.current, materials: w5.materials };
                  setMaterials(w5.materials);
                  void storageRepository.replaceMaterialsBulk(w5.materials).catch(() => {});
                  if (w5.changedColumns.length > 0) {
                    setCustomColumns(w5.customColumns);
                    void Promise.all(
                      w5.changedColumns.map((c) => storageRepository.saveCustomColumn(c))
                    ).catch(() => {});
                  }
                  const isViewerUser =
                    wsMetaRef.current &&
                    wsMetaRef.current.ownerId !== cloudUid &&
                    (wsMetaRef.current.viewerIds || []).includes(cloudUid);
                  if (!isViewerUser) {
                    void firestoreRepository
                      .uploadDatasetBatch(
                        wsId,
                        cloudUid,
                        wsMetaRef.current,
                        {
                          materials: w5.changedMaterials,
                          labour: [],
                          analyses: [],
                          customColumns: w5.changedColumns,
                          settings: localRef.current.settings,
                        },
                        { updateWorkspaceSettings: false }
                      )
                      .catch(() => {});
                  }
                  return;
                }
              }

              localRef.current = { ...localRef.current, materials: items };
              setMaterials(items);
              void storageRepository.replaceMaterialsBulk(items).catch(() => {});
              if (items.length > 0) {
                const synced = syncAnalysesWithLibraries(
                  localRef.current.analyses,
                  items,
                  [],
                  localRef.current.customColumns,
                  { syncWastage: true, syncRate: false }
                );
                if (synced.changedAnalyses.length > 0) {
                  localRef.current = { ...localRef.current, analyses: synced.analyses };
                  setAnalyses(synced.analyses);
                  void storageRepository.saveAnalysesBulk(synced.changedAnalyses).catch(() => {});
                }
              }
            }
          },
          onLabour: (items) => {
            if (stale()) return;
            const first = !gotFirstLab;
            gotFirstLab = true;
            if (items.length > 0 || isSharedJoin || !first || localRef.current.labour.length === 0) {
              localRef.current = { ...localRef.current, labour: items };
              setLabour(items);
              void storageRepository.replaceLabourBulk(items).catch(() => {});
              if (items.length > 0) {
                const synced = syncAnalysesWithLibraries(
                  localRef.current.analyses,
                  [],
                  items,
                  localRef.current.customColumns,
                  { syncWastage: true, syncRate: false }
                );
                if (synced.changedAnalyses.length > 0) {
                  localRef.current = { ...localRef.current, analyses: synced.analyses };
                  setAnalyses(synced.analyses);
                  void storageRepository.saveAnalysesBulk(synced.changedAnalyses).catch(() => {});
                }
              }
            }
          },
          onAnalyses: (items) => {
            if (stale()) return;
            const first = !gotFirstRa;
            gotFirstRa = true;
            if (items.length > 0 || isSharedJoin || !first || localRef.current.analyses.length === 0) {
              const cloudMigKey = `${CLOUD_DEFAULTS_MIGRATION_PREFIX}${wsId}`;
              const cloudMigrated =
                typeof window !== 'undefined' && window.localStorage.getItem(cloudMigKey) === '1';

              if (first && items.length > 0 && !cloudMigrated) {
                const migrated = applyDefaultsMigration(
                  items,
                  localRef.current.materials,
                  localRef.current.customColumns,
                  localRef.current.settings
                );
                try {
                  window.localStorage.setItem(cloudMigKey, '1');
                } catch {
                  // ignore storage errors
                }
                if (migrated.changedAnalyses.length > 0 || migrated.settingsChanged) {
                  localRef.current = { ...localRef.current, analyses: migrated.analyses };
                  setAnalyses(migrated.analyses);
                  void storageRepository.replaceAnalysesBulk(migrated.analyses).catch(() => {});
                  setSettings(migrated.settings);
                  setActiveAnalysisId((prev) =>
                    prev && migrated.analyses.some((a) => a.id === prev)
                      ? prev
                      : migrated.analyses[0]?.id || null
                  );
                  if (migrated.settingsChanged) {
                    void storageRepository.saveSettings(migrated.settings).catch(() => {});
                  }
                  const isViewerUser =
                    wsMetaRef.current &&
                    wsMetaRef.current.ownerId !== cloudUid &&
                    (wsMetaRef.current.viewerIds || []).includes(cloudUid);
                  if (!isViewerUser) {
                    void firestoreRepository
                      .uploadDatasetBatch(
                        wsId,
                        cloudUid,
                        wsMetaRef.current,
                        {
                          materials: [],
                          labour: [],
                          analyses: migrated.changedAnalyses,
                          customColumns: [],
                          settings: migrated.settings,
                        },
                        { updateWorkspaceSettings: migrated.settingsChanged }
                      )
                      .catch(() => {});
                  }
                  return;
                }
              }

              const cloudRaW5Key = `${CLOUD_RA_WASTAGE_5_PREFIX}${wsId}`;
              const cloudRaW5Done =
                typeof window !== 'undefined' && window.localStorage.getItem(cloudRaW5Key) === '1';

              if (first && items.length > 0 && !cloudRaW5Done) {
                const w5Ra = applyMaterialWastage5Migration(
                  [],
                  items,
                  localRef.current.customColumns
                );
                try {
                  window.localStorage.setItem(cloudRaW5Key, '1');
                } catch {
                  // ignore storage errors
                }
                if (w5Ra.changedAnalyses.length > 0) {
                  localRef.current = { ...localRef.current, analyses: w5Ra.analyses };
                  setAnalyses(w5Ra.analyses);
                  void storageRepository.replaceAnalysesBulk(w5Ra.analyses).catch(() => {});
                  setActiveAnalysisId((prev) =>
                    prev && w5Ra.analyses.some((a) => a.id === prev)
                      ? prev
                      : w5Ra.analyses[0]?.id || null
                  );
                  const isViewerUser =
                    wsMetaRef.current &&
                    wsMetaRef.current.ownerId !== cloudUid &&
                    (wsMetaRef.current.viewerIds || []).includes(cloudUid);
                  if (!isViewerUser) {
                    void firestoreRepository
                      .uploadDatasetBatch(
                        wsId,
                        cloudUid,
                        wsMetaRef.current,
                        {
                          materials: [],
                          labour: [],
                          analyses: w5Ra.changedAnalyses,
                          customColumns: [],
                          settings: localRef.current.settings,
                        },
                        { updateWorkspaceSettings: false }
                      )
                      .catch(() => {});
                  }
                  return;
                }
              }

              const synced = syncAnalysesWithLibraries(
                items,
                localRef.current.materials,
                localRef.current.labour,
                localRef.current.customColumns,
                { syncWastage: true, syncRate: false }
              );
              const nextAnalyses = synced.changedAnalyses.length > 0 ? synced.analyses : items;
              localRef.current = { ...localRef.current, analyses: nextAnalyses };
              setAnalyses(nextAnalyses);
              setActiveAnalysisId((prev) =>
                prev && nextAnalyses.some((a) => a.id === prev) ? prev : nextAnalyses[0]?.id || null
              );
              void storageRepository.replaceAnalysesBulk(nextAnalyses).catch(() => {});
            }
          },
          onQuotes: (items) => {
            if (stale()) return;
            const first = !gotFirstQ;
            gotFirstQ = true;
            if (items.length > 0 || isSharedJoin || !first || localRef.current.quotes.length === 0) {
              localRef.current = { ...localRef.current, quotes: items };
              setQuotes(items);
              void storageRepository.replaceQuotesBulk(items).catch(() => {});
            }
          },
          onCommercialProjects: (items) => {
            if (stale() || bulkSyncDepthRef.current > 0) return;
            const first = !gotFirstProj;
            gotFirstProj = true;
            if (items.length > 0 || isSharedJoin || !first || localRef.current.commercialProjects.length === 0) {
              localRef.current = { ...localRef.current, commercialProjects: items };
              setCommercialProjects(items);
              checkShrink('Projects', items.length);
              void storageRepository.replaceCommercialProjectsBulk(items).catch(() => {});
            }
          },
          onPurchaseOrders: (items) => {
            if (stale() || bulkSyncDepthRef.current > 0) return;
            const first = !gotFirstPo;
            gotFirstPo = true;
            if (items.length > 0 || isSharedJoin || !first || localRef.current.purchaseOrders.length === 0) {
              localRef.current = { ...localRef.current, purchaseOrders: items };
              setPurchaseOrders(items);
              checkShrink('Purchase orders', items.length);
              void storageRepository.replacePurchaseOrdersBulk(items).catch(() => {});
            }
          },
          onPayments: (items) => {
            if (stale() || bulkSyncDepthRef.current > 0) return;
            const first = !gotFirstPay;
            gotFirstPay = true;
            if (items.length > 0 || isSharedJoin || !first || localRef.current.payments.length === 0) {
              localRef.current = { ...localRef.current, payments: items };
              setPayments(items);
              checkShrink('Payments', items.length);
              void storageRepository.replacePaymentsBulk(items).catch(() => {});
            }
          },
          onOtherCosts: (items) => {
            if (stale() || bulkSyncDepthRef.current > 0) return;
            const first = !gotFirstOc;
            gotFirstOc = true;
            if (items.length > 0 || isSharedJoin || !first || localRef.current.otherCosts.length === 0) {
              localRef.current = { ...localRef.current, otherCosts: items };
              setOtherCosts(items);
              checkShrink('Other costs', items.length);
              void storageRepository.replaceOtherCostsBulk(items).catch(() => {});
            }
          },
          onPaymentRequests: (items) => {
            if (stale() || bulkSyncDepthRef.current > 0) return;
            const first = !gotFirstPr;
            gotFirstPr = true;
            if (items.length > 0 || isSharedJoin || !first || localRef.current.paymentRequests.length === 0) {
              localRef.current = { ...localRef.current, paymentRequests: items };
              setPaymentRequests(items);
              checkShrink('Payment requests', items.length);
              void storageRepository.replacePaymentRequestsBulk(items).catch(() => {});
            }
          },
          onPettyCashEntries: (items) => {
            if (stale() || bulkSyncDepthRef.current > 0) return;
            const first = !gotFirstPc;
            gotFirstPc = true;
            if (items.length > 0 || isSharedJoin || !first || localRef.current.pettyCashEntries.length === 0) {
              localRef.current = { ...localRef.current, pettyCashEntries: items };
              setPettyCashEntries(items);
              checkShrink('Petty cash entries', items.length);
              void storageRepository.replacePettyCashEntriesBulk(items).catch(() => {});
            }
          },
          onCustomColumns: (items) => {
            if (stale()) return;
            localRef.current = { ...localRef.current, customColumns: items };
            setCustomColumns(items);
            void storageRepository.replaceCustomColumnsBulk(items).catch(() => {});
            if (items.length > 0) {
              const synced = syncAnalysesWithLibraries(
                localRef.current.analyses,
                localRef.current.materials,
                localRef.current.labour,
                items,
                { syncWastage: true, syncRate: false }
              );
              if (synced.changedAnalyses.length > 0) {
                localRef.current = { ...localRef.current, analyses: synced.analyses };
                setAnalyses(synced.analyses);
                void storageRepository.saveAnalysesBulk(synced.changedAnalyses).catch(() => {});
              }
            }
          },
          onError: (msg) => {
            if (stale()) return;
            setCloudError(msg);
            setSaveStatus('error');
          },
        });
      } catch (err) {
        if (!cancelled) {
          setSaveStatus('error');
          setCloudError(err instanceof Error ? err.message : 'Failed to connect cloud workspace.');
        }
      }
    })();

    return () => {
      cancelled = true;
      subGenRef.current += 1;
      unsubs.forEach((u) => u());
      unsubs = [];
    };
  }, [authReady, cloudUid, cloudEmail, isLoading, pushToast, workspaceSwitchNonce]);

  const markSaved = useCallback(() => {
    setSaveStatus('saved');
    setLastSavedAt(nowIso());
  }, []);

  // --- Cloud Auth & Sync Actions ---
  const signInWithGoogle = useCallback(async () => {
    setIsSigningIn(true);
    setCloudError(null);
    try {
      await signInWithPopup(auth, googleProvider);
      pushToast('Signed in to Google — connecting your live workspace…');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in was cancelled.';
      setCloudError(msg);
      pushToast('Google sign-in failed or was cancelled.', 'warning');
    } finally {
      setIsSigningIn(false);
    }
  }, [pushToast]);

  const switchWorkspace = useCallback((workspaceId: string) => {
    const clean = workspaceId.trim();
    if (!cloudUser || !clean || clean === wsMetaRef.current?.workspaceId) return;
    try {
      window.localStorage.setItem(manualWorkspaceStorageKey(cloudUser.uid), clean);
      window.localStorage.setItem(activeWorkspaceStorageKey(cloudUser.uid), clean);
    } catch { /* ignore */ }
    subGenRef.current += 1;
    setWorkspaceSwitchNonce((n) => n + 1);
    pushToast('Switching workspace…', 'info');
  }, [cloudUser, pushToast]);

  const signOutCloud = useCallback(async () => {
    await signOut(auth);
    setWorkspaceMeta(null);
    wsMetaRef.current = null;
    activeWsIdRef.current = null;
    setCloudWorkspaceExists(null);
    pushToast('Signed out. Switched back to browser-local IndexedDB mode.', 'info');
  }, [pushToast]);

  const uploadLocalToCloud = useCallback(async () => {
    const wsId = activeWsIdRef.current;
    if (!cloudUser || !wsId) return;
    setSaveStatus('saving');
    setCloudError(null);
    try {
      await firestoreRepository.uploadDatasetBatch(
        wsId,
        cloudUser.uid,
        wsMetaRef.current,
        localRef.current
      );
      setCloudWorkspaceExists(true);
      markSaved();
      pushToast('Re-synced local records to your live cloud workspace.');
    } catch (err) {
      setSaveStatus('error');
      setCloudError(err instanceof Error ? err.message : 'Cloud sync failed.');
      pushToast('Cloud sync failed. Check console for details.', 'error');
    }
  }, [cloudUser, markSaved, pushToast]);

  const inviteTeammate = useCallback(
    async (email: string, role: 'editor' | 'viewer' = 'editor') => {
      const clean = email.trim().toLowerCase();
      const wsMeta = wsMetaRef.current;
      if (!cloudUser || !wsMeta) return;
      if (wsMeta.ownerId !== cloudUser.uid) {
        pushToast('Only the workspace owner can invite teammates.', 'warning');
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
        pushToast('Enter a valid Google email address.', 'warning');
        return;
      }
      if (clean === (cloudUser.email || '').trim().toLowerCase()) {
        pushToast('You are already the owner of this workspace.', 'info');
        return;
      }
      if (wsMeta.invitedEmails.includes(clean)) {
        pushToast(`${clean} is already invited.`, 'info');
        return;
      }
      if (wsMeta.invitedEmails.length >= 50) {
        pushToast('Invite limit reached (50 emails max per workspace).', 'warning');
        return;
      }
      setSaveStatus('saving');
      try {
        await firestoreRepository.inviteTeammate(wsMeta.workspaceId, clean, role);
        markSaved();
        pushToast(`Invited ${clean} as ${role === 'viewer' ? 'View-Only' : 'Editor'}.`);
      } catch (err) {
        setSaveStatus('error');
        setCloudError(err instanceof Error ? err.message : 'Failed to invite teammate.');
        pushToast('Failed to send invite.', 'error');
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const removeInvitedEmail = useCallback(
    async (email: string) => {
      const wsMeta = wsMetaRef.current;
      if (!cloudUser || !wsMeta || wsMeta.ownerId !== cloudUser.uid) return;
      const clean = email.trim().toLowerCase();
      setSaveStatus('saving');
      try {
        await firestoreRepository.removeInvitedEmail(wsMeta.workspaceId, clean);
        markSaved();
        pushToast(`Removed ${clean} from invited list.`, 'info');
      } catch (err) {
        setSaveStatus('error');
        setCloudError(err instanceof Error ? err.message : 'Failed to remove invite.');
        pushToast('Failed to remove invited email.', 'error');
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const setInvitedRole = useCallback(
    async (email: string, role: 'editor' | 'viewer') => {
      const wsMeta = wsMetaRef.current;
      if (!cloudUser || !wsMeta || wsMeta.ownerId !== cloudUser.uid) return;
      const clean = email.trim().toLowerCase();
      setSaveStatus('saving');
      try {
        await firestoreRepository.setInvitedRole(wsMeta.workspaceId, clean, role);
        markSaved();
        pushToast(`Updated ${clean} invite role to ${role === 'viewer' ? 'View-Only' : 'Editor'}.`);
      } catch (err) {
        setSaveStatus('error');
        setCloudError(err instanceof Error ? err.message : 'Failed to update invite role.');
        pushToast('Failed to update invite role.', 'error');
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const setMemberRole = useCallback(
    async (memberUid: string, role: 'editor' | 'viewer') => {
      const wsMeta = wsMetaRef.current;
      if (!cloudUser || !wsMeta || wsMeta.ownerId !== cloudUser.uid) return;
      if (memberUid === wsMeta.ownerId) return;
      setSaveStatus('saving');
      try {
        await firestoreRepository.setMemberRole(wsMeta.workspaceId, memberUid, role);
        markSaved();
        const label = wsMeta.memberEmails?.[memberUid] || memberUid;
        pushToast(`Updated ${label} to ${role === 'viewer' ? 'View-Only' : 'Editor'}.`);
      } catch (err) {
        setSaveStatus('error');
        setCloudError(err instanceof Error ? err.message : 'Failed to update member role.');
        pushToast('Failed to update member role.', 'error');
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const importAttachedWorkingSheet = useCallback(async () => {
    setSaveStatus('saving');
    try {
      // Merge attached exact CSV records without wiping user-created records
      const matMap = new Map(materials.map((m) => [m.id, m]));
      ATTACHED_MATERIALS.forEach((m) => matMap.set(m.id, m));
      const nextMats = Array.from(matMap.values());

      const labMap = new Map(labour.map((l) => [l.id, l]));
      ATTACHED_LABOUR.forEach((l) => labMap.set(l.id, l));
      const nextLabs = Array.from(labMap.values());

      const raMap = new Map(analyses.map((a) => [a.id, a]));
      ATTACHED_ANALYSES.forEach((a) => raMap.set(a.id, a));
      const nextRas = Array.from(raMap.values());

      const ccMap = new Map(customColumns.map((c) => [c.id, c]));
      ATTACHED_CUSTOM_COLUMNS.forEach((c) => ccMap.set(c.id, c));
      const nextCols = Array.from(ccMap.values());

      const nextSettings: AppSettings = { ...settings, hasSeededSampleData: true };

      await storageRepository.replaceAll({
        materials: nextMats,
        labour: nextLabs,
        analyses: nextRas,
        quotes: localRef.current.quotes,
        commercialProjects: localRef.current.commercialProjects,
        purchaseOrders: localRef.current.purchaseOrders,
        payments: localRef.current.payments,
        otherCosts: localRef.current.otherCosts,
        paymentRequests: localRef.current.paymentRequests,
        pettyCashEntries: localRef.current.pettyCashEntries,
        customColumns: nextCols,
        settings: nextSettings,
      });
      setMaterials(nextMats);
      setLabour(nextLabs);
      setAnalyses(nextRas);
      setCustomColumns(nextCols);
      setSettings(nextSettings);
      setActiveAnalysisId((prev) => prev || ATTACHED_ANALYSES[0]?.id || null);

      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        await firestoreRepository.uploadDatasetBatch(wsId, cloudUser.uid, wsMetaRef.current, {
          materials: ATTACHED_MATERIALS,
          labour: ATTACHED_LABOUR,
          analyses: ATTACHED_ANALYSES,
          customColumns: ATTACHED_CUSTOM_COLUMNS,
          settings: nextSettings,
        });
        setCloudWorkspaceExists(true);
      }

      markSaved();
      pushToast(
        'Imported all 6 materials, 6 labour rates, and 6 rate analyses from Master_rate_analysis_-_Working.'
      );
    } catch (err) {
      setSaveStatus('error');
      pushToast('Failed to import attached working sheet.', 'error');
      throw err;
    }
  }, [materials, labour, analyses, customColumns, settings, cloudUser, markSaved, pushToast]);

  // --- Material CRUD ---
  const saveMaterial: AppContextValue['saveMaterial'] = useCallback(
    async (data) => {
      setSaveStatus('saving');
      const timestamp = nowIso();
      const existing = data.id ? materials.find((m) => m.id === data.id) : undefined;
      const rateHistory = existing ? [...(existing.rateHistory || [])] : [];
      if (existing && Math.abs(existing.baseRate - data.baseRate) > 0.0001) {
        rateHistory.unshift({
          id: generateUid('rh'),
          date: timestamp,
          previousRate: existing.baseRate,
          newRate: data.baseRate,
          note: data.rateNote || 'Library rate updated',
        });
      }

      const record: MaterialRecord = {
        id: existing ? existing.id : generateUid('mat'),
        materialCode:
          data.materialCode.trim() ||
          generateNextCode(
            materials.map((m) => m.materialCode),
            'MAT'
          ),
        name: data.name.trim(),
        specification: data.specification.trim(),
        category: data.category.trim() || 'General Fit-Out',
        unit: data.unit.trim() || 'Nos',
        baseRate: Number.isFinite(data.baseRate) ? data.baseRate : 0,
        gstPercent: Number.isFinite(data.gstPercent) ? data.gstPercent : 0,
        supplier: data.supplier.trim(),
        brand: data.brand.trim(),
        remarks: data.remarks.trim(),
        customFields: { ...(data.customFields || {}) },
        rateHistory,
        createdAt: existing ? existing.createdAt : timestamp,
        updatedAt: timestamp,
      };

      const prevAnalysesMap = new Map(localRef.current.analyses.map((a) => [a.id, a]));
      const synced = syncAnalysesWithMaterial(
        localRef.current.analyses,
        record,
        localRef.current.customColumns,
        {
          prevCode: existing?.materialCode,
          syncWastage: true,
          syncRate: false,
          timestamp,
        }
      );

      try {
        await storageRepository.saveMaterial(record);
        if (synced.changedAnalyses.length > 0) {
          await storageRepository.saveAnalysesBulk(synced.changedAnalyses);
        }
        setMaterials((prev) => [record, ...prev.filter((m) => m.id !== record.id)]);
        if (synced.changedAnalyses.length > 0) {
          setAnalyses(synced.analyses);
        }

        let finalRecord = record;
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          finalRecord = await firestoreRepository.saveMaterialMerged(
            wsId,
            cloudUser.uid,
            existing || null,
            record
          );
          if (finalRecord !== record) {
            await storageRepository.saveMaterial(finalRecord);
            setMaterials((prev) => [finalRecord, ...prev.filter((m) => m.id !== finalRecord.id)]);
          }
          if (synced.changedAnalyses.length > 0) {
            const results = await Promise.allSettled(
              synced.changedAnalyses.map((a) =>
                firestoreRepository.saveAnalysisMerged(
                  wsId,
                  cloudUser.uid,
                  prevAnalysesMap.get(a.id) || null,
                  a
                )
              )
            );
            const mergedBack = results
              .filter((r): r is PromiseFulfilledResult<RateAnalysisRecord> => r.status === 'fulfilled')
              .map((r) => r.value);
            if (mergedBack.length > 0) {
              await storageRepository.saveAnalysesBulk(mergedBack);
              const mergedMap = new Map(mergedBack.map((a) => [a.id, a]));
              setAnalyses((prev) =>
                prev
                  .map((a) => mergedMap.get(a.id) || a)
                  .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
              );
            }
          }
        }
        markSaved();
        const outdatedCount = synced.analyses.filter(
          (a) => findStaleRows(a, [finalRecord], []).length > 0
        ).length;
        const syncSuffix =
          synced.changedAnalyses.length > 0
            ? ` (metadata synced to ${synced.changedAnalyses.length} analysis(es))`
            : '';
        if (outdatedCount > 0) {
          pushToast(
            `Updated ${finalRecord.materialCode}. ${outdatedCount} rate analysis(es) now have outdated prices — review & update in Dashboard or Master Register.`,
            'warning'
          );
        } else {
          pushToast(
            existing
              ? `Updated material ${finalRecord.materialCode}${syncSuffix}`
              : `Added material ${finalRecord.materialCode} to library${syncSuffix}`
          );
        }
        return finalRecord;
      } catch (err) {
        setSaveStatus('error');
        pushToast('Failed to save material.', 'error');
        throw err;
      }
    },
    [materials, cloudUser, markSaved, pushToast]
  );

  const bulkImportMaterials = useCallback(
    async (records: MaterialRecord[]) => {
      setSaveStatus('saving');
      const synced = syncAnalysesWithLibraries(
        localRef.current.analyses,
        records,
        [],
        localRef.current.customColumns,
        { syncWastage: true, syncRate: false, timestamp: nowIso() }
      );
      try {
        await storageRepository.saveMaterialsBulk(records);
        if (synced.changedAnalyses.length > 0) {
          await storageRepository.saveAnalysesBulk(synced.changedAnalyses);
        }
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await firestoreRepository.uploadDatasetBatch(
            wsId,
            cloudUser.uid,
            wsMetaRef.current,
            {
              materials: records,
              labour: [],
              analyses: synced.changedAnalyses,
              customColumns: [],
              settings,
            },
            { updateWorkspaceSettings: false }
          );
        }
        setMaterials((prev) => {
          const map = new Map(prev.map((m) => [m.id, m]));
          records.forEach((r) => map.set(r.id, r));
          return Array.from(map.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        });
        if (synced.changedAnalyses.length > 0) {
          setAnalyses(synced.analyses);
        }
        markSaved();
        const syncSuffix =
          synced.changedAnalyses.length > 0
            ? ` and synced ${synced.changedAnalyses.length} rate analysis(es)`
            : '';
        pushToast(`Imported ${records.length} material record(s)${syncSuffix}.`);
      } catch (err) {
        setSaveStatus('error');
        pushToast('Failed to import materials.', 'error');
        throw err;
      }
    },
    [cloudUser, settings, markSaved, pushToast]
  );

  const duplicateMaterial = useCallback(
    async (id: string) => {
      const target = materials.find((m) => m.id === id);
      if (!target) return null;
      const timestamp = nowIso();
      const copy: MaterialRecord = {
        ...target,
        id: generateUid('mat'),
        materialCode: generateNextCode(
          materials.map((m) => m.materialCode),
          'MAT'
        ),
        name: `${target.name} (Copy)`,
        rateHistory: [],
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await storageRepository.saveMaterial(copy);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) await firestoreRepository.saveMaterial(wsId, cloudUser.uid, copy);
      setMaterials((prev) => [copy, ...prev]);
      markSaved();
      pushToast(`Duplicated as ${copy.materialCode}`);
      return copy;
    },
    [materials, cloudUser, markSaved, pushToast]
  );

  const deleteMaterial = useCallback(
    async (id: string) => {
      setSaveStatus('saving');
      await storageRepository.deleteMaterial(id);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) await firestoreRepository.deleteMaterial(wsId, id);
      setMaterials((prev) => prev.filter((m) => m.id !== id));
      markSaved();
      pushToast('Material removed from library. Historical analyses keep their snapshots.');
    },
    [cloudUser, markSaved, pushToast]
  );

  const deleteMaterialsBulk = useCallback(
    async (ids: string[]) => {
      const uniqueIds = Array.from(new Set(ids));
      if (uniqueIds.length === 0) return;
      const removeSet = new Set(uniqueIds);
      setSaveStatus('saving');
      try {
        await storageRepository.deleteMaterialsBulk(uniqueIds);
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) await firestoreRepository.deleteMaterialsBulk(wsId, uniqueIds);
        setMaterials((prev) => prev.filter((m) => !removeSet.has(m.id)));
        markSaved();
        pushToast(
          `Removed ${uniqueIds.length} duplicate material record(s). Historical analyses keep their saved snapshots.`
        );
      } catch (err) {
        setSaveStatus('error');
        pushToast('Failed to delete duplicate materials.', 'error');
        throw err;
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  // --- Labour CRUD ---
  const saveLabour: AppContextValue['saveLabour'] = useCallback(
    async (data) => {
      setSaveStatus('saving');
      const timestamp = nowIso();
      const existing = data.id ? labour.find((l) => l.id === data.id) : undefined;
      const rateHistory = existing ? [...(existing.rateHistory || [])] : [];
      if (existing && Math.abs(existing.baseRate - data.baseRate) > 0.0001) {
        rateHistory.unshift({
          id: generateUid('rh'),
          date: timestamp,
          previousRate: existing.baseRate,
          newRate: data.baseRate,
          note: data.rateNote || 'Labour rate updated',
        });
      }

      const record: LabourRecord = {
        id: existing ? existing.id : generateUid('lab'),
        labourCode:
          data.labourCode.trim() ||
          generateNextCode(
            labour.map((l) => l.labourCode),
            'LAB'
          ),
        description: data.description.trim(),
        trade: data.trade.trim() || 'General Helper',
        unit: data.unit.trim() || 'Sft',
        baseRate: Number.isFinite(data.baseRate) ? data.baseRate : 0,
        productivity: Number.isFinite(data.productivity) ? data.productivity : 0,
        rateBasis: data.rateBasis || 'Per Unit',
        contractor: data.contractor.trim(),
        remarks: data.remarks.trim(),
        customFields: { ...(data.customFields || {}) },
        rateHistory,
        createdAt: existing ? existing.createdAt : timestamp,
        updatedAt: timestamp,
      };

      const prevAnalysesMap = new Map(localRef.current.analyses.map((a) => [a.id, a]));
      const synced = syncAnalysesWithLabour(localRef.current.analyses, record, {
        prevCode: existing?.labourCode,
        prevTrade: existing?.trade,
        prevRateBasis: existing?.rateBasis,
        syncRate: false,
        timestamp,
      });

      try {
        await storageRepository.saveLabour(record);
        if (synced.changedAnalyses.length > 0) {
          await storageRepository.saveAnalysesBulk(synced.changedAnalyses);
        }
        setLabour((prev) => [record, ...prev.filter((l) => l.id !== record.id)]);
        if (synced.changedAnalyses.length > 0) {
          setAnalyses(synced.analyses);
        }

        let finalRecord = record;
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          finalRecord = await firestoreRepository.saveLabourMerged(
            wsId,
            cloudUser.uid,
            existing || null,
            record
          );
          if (finalRecord !== record) {
            await storageRepository.saveLabour(finalRecord);
            setLabour((prev) => [finalRecord, ...prev.filter((l) => l.id !== finalRecord.id)]);
          }
          if (synced.changedAnalyses.length > 0) {
            const results = await Promise.allSettled(
              synced.changedAnalyses.map((a) =>
                firestoreRepository.saveAnalysisMerged(
                  wsId,
                  cloudUser.uid,
                  prevAnalysesMap.get(a.id) || null,
                  a
                )
              )
            );
            const mergedBack = results
              .filter((r): r is PromiseFulfilledResult<RateAnalysisRecord> => r.status === 'fulfilled')
              .map((r) => r.value);
            if (mergedBack.length > 0) {
              await storageRepository.saveAnalysesBulk(mergedBack);
              const mergedMap = new Map(mergedBack.map((a) => [a.id, a]));
              setAnalyses((prev) =>
                prev
                  .map((a) => mergedMap.get(a.id) || a)
                  .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
              );
            }
          }
        }
        markSaved();
        const outdatedCount = synced.analyses.filter(
          (a) => findStaleRows(a, [], [finalRecord]).length > 0
        ).length;
        const syncSuffix =
          synced.changedAnalyses.length > 0
            ? ` (metadata synced to ${synced.changedAnalyses.length} analysis(es))`
            : '';
        if (outdatedCount > 0) {
          pushToast(
            `Updated ${finalRecord.labourCode}. ${outdatedCount} rate analysis(es) now have outdated prices — review & update in Dashboard or Master Register.`,
            'warning'
          );
        } else {
          pushToast(
            existing
              ? `Updated labour ${finalRecord.labourCode}${syncSuffix}`
              : `Added labour ${finalRecord.labourCode} to library${syncSuffix}`
          );
        }
        return finalRecord;
      } catch (err) {
        setSaveStatus('error');
        pushToast('Failed to save labour record.', 'error');
        throw err;
      }
    },
    [labour, cloudUser, markSaved, pushToast]
  );

  const bulkImportLabour = useCallback(
    async (records: LabourRecord[]) => {
      setSaveStatus('saving');
      const synced = syncAnalysesWithLibraries(
        localRef.current.analyses,
        [],
        records,
        localRef.current.customColumns,
        { syncWastage: true, syncRate: false, timestamp: nowIso() }
      );
      try {
        await storageRepository.saveLabourBulk(records);
        if (synced.changedAnalyses.length > 0) {
          await storageRepository.saveAnalysesBulk(synced.changedAnalyses);
        }
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await firestoreRepository.uploadDatasetBatch(
            wsId,
            cloudUser.uid,
            wsMetaRef.current,
            {
              materials: [],
              labour: records,
              analyses: synced.changedAnalyses,
              customColumns: [],
              settings,
            },
            { updateWorkspaceSettings: false }
          );
        }
        setLabour((prev) => {
          const map = new Map(prev.map((l) => [l.id, l]));
          records.forEach((r) => map.set(r.id, r));
          return Array.from(map.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        });
        if (synced.changedAnalyses.length > 0) {
          setAnalyses(synced.analyses);
        }
        markSaved();
        const syncSuffix =
          synced.changedAnalyses.length > 0
            ? ` and synced ${synced.changedAnalyses.length} rate analysis(es)`
            : '';
        pushToast(`Imported ${records.length} labour record(s)${syncSuffix}.`);
      } catch (err) {
        setSaveStatus('error');
        pushToast('Failed to import labour records.', 'error');
        throw err;
      }
    },
    [cloudUser, settings, markSaved, pushToast]
  );

  const duplicateLabour = useCallback(
    async (id: string) => {
      const target = labour.find((l) => l.id === id);
      if (!target) return null;
      const timestamp = nowIso();
      const copy: LabourRecord = {
        ...target,
        id: generateUid('lab'),
        labourCode: generateNextCode(
          labour.map((l) => l.labourCode),
          'LAB'
        ),
        description: `${target.description} (Copy)`,
        rateHistory: [],
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await storageRepository.saveLabour(copy);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) await firestoreRepository.saveLabour(wsId, cloudUser.uid, copy);
      setLabour((prev) => [copy, ...prev]);
      markSaved();
      pushToast(`Duplicated as ${copy.labourCode}`);
      return copy;
    },
    [labour, cloudUser, markSaved, pushToast]
  );

  const deleteLabour = useCallback(
    async (id: string) => {
      setSaveStatus('saving');
      await storageRepository.deleteLabour(id);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) await firestoreRepository.deleteLabour(wsId, id);
      setLabour((prev) => prev.filter((l) => l.id !== id));
      markSaved();
      pushToast('Labour item removed from library. Historical analyses keep their snapshots.');
    },
    [cloudUser, markSaved, pushToast]
  );

  const deleteLabourBulk = useCallback(
    async (ids: string[]) => {
      const uniqueIds = Array.from(new Set(ids));
      if (uniqueIds.length === 0) return;
      const removeSet = new Set(uniqueIds);
      setSaveStatus('saving');
      try {
        await storageRepository.deleteLabourBulk(uniqueIds);
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) await firestoreRepository.deleteLabourBulk(wsId, uniqueIds);
        setLabour((prev) => prev.filter((l) => !removeSet.has(l.id)));
        markSaved();
        pushToast(
          `Removed ${uniqueIds.length} duplicate labour record(s). Historical analyses keep their saved snapshots.`
        );
      } catch (err) {
        setSaveStatus('error');
        pushToast('Failed to delete duplicate labour records.', 'error');
        throw err;
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  // --- Rate Analysis CRUD ---
  const createBlankAnalysis = useCallback(async () => {
    setSaveStatus('saving');
    const timestamp = nowIso();
    const blank: RateAnalysisRecord = {
      id: generateUid('ra'),
      analysisCode: generateNextCode(
        analyses.map((a) => a.analysisCode),
        'RA'
      ),
      itemDescription: '',
      specification: '',
      projectName: '',
      projectLocation: '',
      unit: 'Sft',
      analysisQuantity: 1,
      analysisDate: todayIsoDate(),
      revisionNumber: 'R0',
      preparedBy: settings.defaultPreparedBy || '',
      status: 'Draft',
      remarks: '',
      rows: [],
      markups: (settings.defaultMarkups || DEFAULT_MARKUP_RULES).map((m) => ({ ...m })),
      revisions: [],
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await storageRepository.saveAnalysis(blank);
    const wsId = activeWsIdRef.current;
    if (cloudUser && wsId) await firestoreRepository.saveAnalysis(wsId, cloudUser.uid, blank);
    setAnalyses((prev) => [blank, ...prev]);
    setActiveAnalysisId(blank.id);
    setRouteState('builder');
    window.location.hash = `#/builder/${blank.id}`;
    markSaved();
    pushToast(`Created new empty analysis ${blank.analysisCode}`);
    return blank;
  }, [analyses, settings.defaultMarkups, settings.defaultPreparedBy, cloudUser, markSaved, pushToast]);

  const saveAnalysis = useCallback(
    async (
      record: RateAnalysisRecord,
      silent = false,
      baseSnapshot?: RateAnalysisRecord | null
    ): Promise<RateAnalysisRecord> => {
      setSaveStatus('saving');
      const updated: RateAnalysisRecord = { ...record, updatedAt: nowIso() };
      try {
        await storageRepository.saveAnalysis(updated);
        setAnalyses((prev) => {
          const exists = prev.some((a) => a.id === updated.id);
          if (!exists) return [updated, ...prev];
          return prev
            .map((a) => (a.id === updated.id ? updated : a))
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        });
      } catch (err) {
        setSaveStatus('error');
        const msg = err instanceof Error ? err.message : 'Unable to save locally.';
        pushToast(`Failed to save rate analysis: ${msg}`, 'error');
        throw err;
      }

      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        try {
          const merged = await firestoreRepository.saveAnalysisMerged(
            wsId,
            cloudUser.uid,
            baseSnapshot ?? null,
            updated
          );
          await storageRepository.saveAnalysis(merged);
          setAnalyses((prev) => {
            const exists = prev.some((a) => a.id === merged.id);
            if (!exists) return [merged, ...prev];
            return prev
              .map((a) => (a.id === merged.id ? merged : a))
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          });
          setCloudError(null);
          markSaved();
          if (!silent) pushToast(`Saved ${merged.analysisCode}`);
          return merged;
        } catch (err) {
          const raw = err instanceof Error ? err.message : String(err);
          let shortReason = raw;
          try {
            const parsed = JSON.parse(raw) as { error?: string };
            if (parsed?.error) shortReason = parsed.error;
          } catch {
            // keep raw string
          }
          setCloudError(shortReason);
          setSaveStatus('saved');
          setLastSavedAt(nowIso());
          if (!silent) {
            pushToast(`Saved locally; cloud sync error: ${shortReason}`, 'warning');
          }
          return updated;
        }
      } else {
        markSaved();
        if (!silent) pushToast(`Saved ${updated.analysisCode}`);
        return updated;
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const bulkImportAnalyses = useCallback(
    async (records: RateAnalysisRecord[]) => {
      if (records.length === 0) return;
      setSaveStatus('saving');
      try {
        await storageRepository.saveAnalysesBulk(records);
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await firestoreRepository.uploadDatasetBatch(
            wsId,
            cloudUser.uid,
            wsMetaRef.current,
            {
              materials: [],
              labour: [],
              analyses: records,
              customColumns: [],
              settings,
            },
            { updateWorkspaceSettings: false }
          );
        }
        setAnalyses((prev) => {
          const map = new Map(prev.map((a) => [a.id, a]));
          records.forEach((r) => map.set(r.id, r));
          return Array.from(map.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        });
        setActiveAnalysisId((prev) => prev || records[0]?.id || null);
        markSaved();
        pushToast(`Imported ${records.length} rate analysis record(s) into Master Register.`);
      } catch (err) {
        setSaveStatus('error');
        pushToast('Failed to import rate analyses.', 'error');
        throw err;
      }
    },
    [cloudUser, settings, markSaved, pushToast]
  );

  const saveAnalysisRevision = useCallback(
    async (id: string, note: string) => {
      const target = analyses.find((a) => a.id === id);
      if (!target) return null;
      const calc = calculateAnalysis(target, customColumns);
      const timestamp = nowIso();
      const snapshotRev = target.revisionNumber || 'R0';
      const nextRev = incrementRevision(snapshotRev);
      const updated: RateAnalysisRecord = {
        ...target,
        revisionNumber: nextRev,
        updatedAt: timestamp,
        revisions: [
          {
            id: generateUid('rev'),
            revisionNumber: snapshotRev,
            savedAt: timestamp,
            savedBy: target.preparedBy || settings.defaultPreparedBy,
            note: note.trim() || `Archived snapshot ${snapshotRev}`,
            finalUnitRate: calc.finalUnitRate,
            grandTotal: calc.grandTotal,
            materialSubtotal: calc.materialSubtotal,
            labourSubtotal: calc.labourSubtotal,
            equipmentSubtotal: calc.equipmentSubtotal,
            otherSubtotal: calc.otherSubtotal,
            directCost: calc.directCost,
            rows: JSON.parse(JSON.stringify(target.rows)),
            markups: JSON.parse(JSON.stringify(target.markups)),
            analysisQuantity: target.analysisQuantity,
            specification: target.specification,
          },
          ...(target.revisions || []),
        ],
      };
      let finalUpdated = updated;
      await storageRepository.saveAnalysis(updated);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        finalUpdated = await firestoreRepository.saveAnalysisMerged(
          wsId,
          cloudUser.uid,
          target,
          updated
        );
        await storageRepository.saveAnalysis(finalUpdated);
      }
      setAnalyses((prev) => prev.map((a) => (a.id === finalUpdated.id ? finalUpdated : a)));
      markSaved();
      pushToast(`Saved revision ${snapshotRev} and advanced working copy to ${nextRev}`);
      return finalUpdated;
    },
    [analyses, customColumns, settings.defaultPreparedBy, cloudUser, markSaved, pushToast]
  );

  const duplicateAnalysis = useCallback(
    async (id: string) => {
      const target = analyses.find((a) => a.id === id);
      if (!target) return null;
      const timestamp = nowIso();
      const copy: RateAnalysisRecord = {
        ...JSON.parse(JSON.stringify(target)),
        id: generateUid('ra'),
        analysisCode: generateNextCode(
          analyses.map((a) => a.analysisCode),
          'RA'
        ),
        itemDescription: target.itemDescription ? `${target.itemDescription} (Copy)` : 'Untitled Copy',
        revisionNumber: 'R0',
        status: 'Draft',
        revisions: [],
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await storageRepository.saveAnalysis(copy);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) await firestoreRepository.saveAnalysis(wsId, cloudUser.uid, copy);
      setAnalyses((prev) => [copy, ...prev]);
      markSaved();
      pushToast(`Duplicated as ${copy.analysisCode}`);
      return copy;
    },
    [analyses, cloudUser, markSaved, pushToast]
  );

  const deleteAnalysis = useCallback(
    async (id: string) => {
      setSaveStatus('saving');
      await storageRepository.deleteAnalysis(id);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) await firestoreRepository.deleteAnalysis(wsId, id);
      setAnalyses((prev) => {
        const remaining = prev.filter((a) => a.id !== id);
        if (activeAnalysisId === id) setActiveAnalysisId(remaining[0]?.id || null);
        return remaining;
      });
      markSaved();
      pushToast('Rate analysis deleted. Referenced library materials and labour remain intact.');
    },
    [activeAnalysisId, cloudUser, markSaved, pushToast]
  );

  const deleteAnalysesBulk = useCallback(
    async (ids: string[]) => {
      const uniqueIds = Array.from(new Set(ids));
      if (uniqueIds.length === 0) return;
      const removeSet = new Set(uniqueIds);
      setSaveStatus('saving');
      try {
        await storageRepository.deleteAnalysesBulk(uniqueIds);
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) await firestoreRepository.deleteAnalysesBulk(wsId, uniqueIds);
        setAnalyses((prev) => {
          const remaining = prev.filter((a) => !removeSet.has(a.id));
          if (activeAnalysisId && removeSet.has(activeAnalysisId)) {
            setActiveAnalysisId(remaining[0]?.id || null);
          }
          return remaining;
        });
        markSaved();
        pushToast(`Removed ${uniqueIds.length} duplicate rate analysis record(s).`);
      } catch (err) {
        setSaveStatus('error');
        pushToast('Failed to delete duplicate rate analyses.', 'error');
        throw err;
      }
    },
    [activeAnalysisId, cloudUser, markSaved, pushToast]
  );

  const syncAnalysesWithLatestRates = useCallback(
    async (
      targetIds?: string[]
    ): Promise<{ updatedAnalysesCount: number; updatedRowsCount: number }> => {
      const allAnalyses = localRef.current.analyses;
      const targetSet =
        targetIds && targetIds.length > 0 ? new Set(targetIds) : null;
      const subset = targetSet
        ? allAnalyses.filter((a) => targetSet.has(a.id))
        : allAnalyses;

      if (subset.length === 0) {
        return { updatedAnalysesCount: 0, updatedRowsCount: 0 };
      }

      const timestamp = nowIso();
      const synced = syncAnalysesWithLibraries(
        subset,
        localRef.current.materials,
        localRef.current.labour,
        localRef.current.customColumns,
        { syncWastage: true, syncRate: true, timestamp }
      );

      if (synced.changedAnalyses.length === 0) {
        pushToast('All selected rate analyses already match the latest library rates.', 'info');
        return { updatedAnalysesCount: 0, updatedRowsCount: 0 };
      }

      setSaveStatus('saving');
      try {
        await storageRepository.saveAnalysesBulk(synced.changedAnalyses);
        const changedMap = new Map(synced.changedAnalyses.map((a) => [a.id, a]));
        const wsId = activeWsIdRef.current;

        if (cloudUser && wsId) {
          const prevMap = new Map(allAnalyses.map((a) => [a.id, a]));
          const results = await Promise.allSettled(
            synced.changedAnalyses.map((a) =>
              firestoreRepository.saveAnalysisMerged(
                wsId,
                cloudUser.uid,
                prevMap.get(a.id) || null,
                a
              )
            )
          );
          const mergedBack = results
            .filter(
              (r): r is PromiseFulfilledResult<RateAnalysisRecord> =>
                r.status === 'fulfilled'
            )
            .map((r) => r.value);
          if (mergedBack.length > 0) {
            await storageRepository.saveAnalysesBulk(mergedBack);
            mergedBack.forEach((a) => changedMap.set(a.id, a));
          }
        }

        setAnalyses((prev) =>
          prev
            .map((a) => changedMap.get(a.id) || a)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        );
        markSaved();
        pushToast(
          `Updated ${synced.changedAnalyses.length} rate analysis(es) (${synced.updatedRowCount} resource row(s)) to latest library prices.`
        );
        return {
          updatedAnalysesCount: synced.changedAnalyses.length,
          updatedRowsCount: synced.updatedRowCount,
        };
      } catch (err) {
        setSaveStatus('error');
        pushToast('Failed to update rate analyses from library.', 'error');
        throw err;
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  // --- Quote Tracking CRUD ---
  const saveQuote = useCallback(
    async (
      record: QuoteRecord,
      silent = false,
      baseSnapshot?: QuoteRecord | null
    ): Promise<QuoteRecord> => {
      setSaveStatus('saving');
      const timestamp = nowIso();
      const totals = calculateQuoteTotals({
        boqValue: record.boqValue,
        designFee: record.designFee,
        pmcFee: record.pmcFee,
        gstRate: record.gstRate ?? settings.defaultQuoteGstRate ?? DEFAULT_QUOTE_GST_RATE,
      });
      const updated: QuoteRecord = {
        ...record,
        boqValue: totals.boqValue,
        designFee: totals.designFee,
        pmcFee: totals.pmcFee,
        gstRate: totals.gstRate,
        gstAmount: totals.gstAmount,
        totalValue: totals.totalValue,
        revisionGroupId: record.revisionGroupId || record.id,
        createdAt: record.createdAt || timestamp,
        updatedAt: timestamp,
      };
      try {
        await storageRepository.saveQuote(updated);
        setQuotes((prev) => {
          const exists = prev.some((q) => q.id === updated.id);
          if (!exists) return [updated, ...prev];
          return prev
            .map((q) => (q.id === updated.id ? updated : q))
            .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        });
      } catch (err) {
        setSaveStatus('error');
        const msg = err instanceof Error ? err.message : 'Unable to save quote locally.';
        pushToast(`Failed to save quote: ${msg}`, 'error');
        throw err;
      }

      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        try {
          const merged = await firestoreRepository.saveQuoteMerged(
            wsId,
            cloudUser.uid,
            baseSnapshot ?? null,
            updated
          );
          await storageRepository.saveQuote(merged);
          setQuotes((prev) => {
            const exists = prev.some((q) => q.id === merged.id);
            if (!exists) return [merged, ...prev];
            return prev
              .map((q) => (q.id === merged.id ? merged : q))
              .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
          });
          markSaved();
          if (!silent) pushToast(`Saved quote ${merged.quoteId} (${merged.boqVersion})`);
          return merged;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setSaveStatus('saved');
          setLastSavedAt(nowIso());
          if (!silent) {
            pushToast(`Saved quote locally; cloud sync notice: ${msg}`, 'warning');
          }
          return updated;
        }
      } else {
        markSaved();
        if (!silent) pushToast(`Saved quote ${updated.quoteId} (${updated.boqVersion})`);
        return updated;
      }
    },
    [cloudUser, settings.defaultQuoteGstRate, markSaved, pushToast]
  );

  const duplicateQuoteAsRevision = useCallback(
    async (id: string): Promise<QuoteRecord | null> => {
      const target = quotes.find((q) => q.id === id);
      if (!target) return null;
      const groupId = target.revisionGroupId || target.id;
      const groupVersions = getQuoteRevisionHistory(quotes, target).map((q) => q.boqVersion);
      const nextVersion = suggestNextBoqVersion(groupVersions);
      const nextQuoteId = generateNextQuoteId(quotes.map((q) => q.quoteId));
      const timestamp = nowIso();
      const revision: QuoteRecord = {
        ...JSON.parse(JSON.stringify(target)),
        id: generateUid('qt'),
        quoteId: nextQuoteId,
        boqVersion: nextVersion,
        revisionGroupId: groupId,
        parentQuoteId: target.id,
        dateSubmitted: todayIsoDate(),
        status: 'BOQ Pending',
        archived: false,
        remarks: target.remarks
          ? `Revised from ${target.quoteId} (${target.boqVersion}).\n${target.remarks}`
          : `Revised from ${target.quoteId} (${target.boqVersion}).`,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      const saved = await saveQuote(revision, true);
      pushToast(`Created revision ${saved.quoteId} (${saved.boqVersion}) linked to ${target.quoteId}`);
      return saved;
    },
    [quotes, saveQuote, pushToast]
  );

  const bulkUpdateQuoteStatus = useCallback(
    async (ids: string[], status: QuoteStatus) => {
      const idSet = new Set(ids);
      const timestamp = nowIso();
      const changed = quotes
        .filter((q) => idSet.has(q.id) && q.status !== status)
        .map((q) => ({ ...q, status, updatedAt: timestamp }));
      if (changed.length === 0) return;
      setSaveStatus('saving');
      try {
        await storageRepository.saveQuotesBulk(changed);
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await firestoreRepository.saveQuotesBulk(wsId, cloudUser.uid, changed).catch(() => {});
        }
        const map = new Map(changed.map((q) => [q.id, q]));
        setQuotes((prev) =>
          prev
            .map((q) => map.get(q.id) || q)
            .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
        );
        markSaved();
        pushToast(`Updated status to "${status}" for ${changed.length} quote(s).`);
      } catch (err) {
        setSaveStatus('error');
        pushToast('Failed to update quote statuses.', 'error');
        throw err;
      }
    },
    [quotes, cloudUser, markSaved, pushToast]
  );

  const bulkArchiveQuotes = useCallback(
    async (ids: string[], archived: boolean) => {
      const idSet = new Set(ids);
      const timestamp = nowIso();
      const changed = quotes
        .filter((q) => idSet.has(q.id) && q.archived !== archived)
        .map((q) => ({ ...q, archived, updatedAt: timestamp }));
      if (changed.length === 0) return;
      setSaveStatus('saving');
      try {
        await storageRepository.saveQuotesBulk(changed);
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await firestoreRepository.saveQuotesBulk(wsId, cloudUser.uid, changed).catch(() => {});
        }
        const map = new Map(changed.map((q) => [q.id, q]));
        setQuotes((prev) =>
          prev
            .map((q) => map.get(q.id) || q)
            .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
        );
        markSaved();
        pushToast(
          archived
            ? `Archived ${changed.length} quote(s). Enable "Show Archived" to restore anytime.`
            : `Restored ${changed.length} quote(s) from archive.`
        );
      } catch (err) {
        setSaveStatus('error');
        pushToast('Failed to update archive state.', 'error');
        throw err;
      }
    },
    [quotes, cloudUser, markSaved, pushToast]
  );

  const deleteQuote = useCallback(
    async (id: string) => {
      setSaveStatus('saving');
      await storageRepository.deleteQuote(id);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        await firestoreRepository.deleteQuote(wsId, id).catch(() => {});
      }
      setQuotes((prev) => prev.filter((q) => q.id !== id));
      setActiveQuoteId((prev) => (prev === id ? null : prev));
      markSaved();
      pushToast('Quote deleted permanently.');
    },
    [cloudUser, markSaved, pushToast]
  );

  const deleteQuotesBulk = useCallback(
    async (ids: string[]) => {
      const uniqueIds = Array.from(new Set(ids));
      if (uniqueIds.length === 0) return;
      const removeSet = new Set(uniqueIds);
      setSaveStatus('saving');
      try {
        await storageRepository.deleteQuotesBulk(uniqueIds);
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await firestoreRepository.deleteQuotesBulk(wsId, uniqueIds).catch(() => {});
        }
        setQuotes((prev) => prev.filter((q) => !removeSet.has(q.id)));
        setActiveQuoteId((prev) => (prev && removeSet.has(prev) ? null : prev));
        markSaved();
        pushToast(`Deleted ${uniqueIds.length} quote(s) permanently.`);
      } catch (err) {
        setSaveStatus('error');
        pushToast('Failed to delete quotes.', 'error');
        throw err;
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const bulkImportQuotes = useCallback(
    async (records: QuoteRecord[]) => {
      if (records.length === 0) return;
      setSaveStatus('saving');
      try {
        await storageRepository.saveQuotesBulk(records);
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await withCloudRetry(() => firestoreRepository.saveQuotesBulk(wsId, cloudUser.uid, records));
        }
        setQuotes((prev) => {
          const map = new Map(prev.map((q) => [q.id, q]));
          records.forEach((r) => map.set(r.id, r));
          return Array.from(map.values()).sort((a, b) =>
            (b.updatedAt || '').localeCompare(a.updatedAt || '')
          );
        });
        markSaved();
      } catch (err) {
        setSaveStatus('error');
        pushToast('Failed to import quote records.', 'error');
        throw err;
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  // --- Project Commercial Tracker CRUD ---
  const saveCommercialProject = useCallback(
    async (record: CommercialProject, silent = false): Promise<CommercialProject> => {
      setSaveStatus('saving');
      const timestamp = nowIso();
      const updated: CommercialProject = {
        ...record,
        createdAt: record.createdAt || timestamp,
        updatedAt: timestamp,
      };
      await storageRepository.saveCommercialProject(updated);
      setCommercialProjects((prev) => {
        const exists = prev.some((x) => x.id === updated.id);
        return exists
          ? prev.map((x) => (x.id === updated.id ? updated : x)).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
          : [updated, ...prev];
      });
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        try {
          await firestoreRepository.saveCommercialProject(wsId, cloudUser.uid, updated);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setSaveStatus('error');
          setCloudError(msg);
          if (!silent) {
            pushToast(`Cloud sync failed for ${updated.projectCode}: ${msg}`, 'error');
          }
          throw err;
        }
      }
      markSaved();
      if (!silent) pushToast(`Saved project ${updated.projectCode} (${updated.status})`);
      return updated;
    },
    [cloudUser, markSaved, pushToast]
  );

  const deleteCommercialProject = useCallback(
    async (id: string) => {
      setSaveStatus('saving');
      await storageRepository.deleteCommercialProject(id);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        try {
          await firestoreRepository.deleteCommercialProject(wsId, id);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setSaveStatus('error');
          setCloudError(msg);
          pushToast(`Deleted locally, but cloud delete failed: ${msg}`, 'warning');
        throw err;
        }
      }
      setCommercialProjects((prev) => prev.filter((x) => x.id !== id));
      setActiveProjectId((prev) => (prev === id ? null : prev));
      markSaved();
      pushToast('Project deleted. Linked POs, payments, and requests remain archived.');
    },
    [cloudUser, markSaved, pushToast]
  );

  const bulkImportCommercialProjects = useCallback(
    async (records: CommercialProject[]) => {
      if (records.length === 0) return;
      setSaveStatus('saving');
      bulkSyncDepthRef.current += 1;
      try {
        await storageRepository.saveCommercialProjectsBulk(records);
        setCommercialProjects((prev) => {
          const map = new Map(prev.map((x) => [x.id, x]));
          records.forEach((r) => map.set(r.id, r));
          return Array.from(map.values()).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        });
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await withCloudRetry(() => firestoreRepository.saveCommercialProjectsBulk(wsId, cloudUser.uid, records));
        }
        markSaved();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Check connection or quota.';
        setSaveStatus('error');
        setCloudError(msg);
        pushToast(`Projects saved locally, but cloud sync failed: ${msg}`, 'warning');
        throw err;
      } finally {
        bulkSyncDepthRef.current = Math.max(0, bulkSyncDepthRef.current - 1);
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const deleteCommercialProjectsBulk = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      setSaveStatus('saving');
      bulkSyncDepthRef.current += 1;
      try {
        await storageRepository.deleteCommercialProjectsBulk(ids);
        setCommercialProjects((prev) => prev.filter((x) => !idSet.has(x.id)));
        setActiveProjectId((prev) => (prev && idSet.has(prev) ? null : prev));
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await withCloudRetry(() => firestoreRepository.deleteCommercialProjectsBulk(wsId, ids));
        }
        markSaved();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Check connection or quota.';
        setSaveStatus('error');
        setCloudError(msg);
        pushToast(`Deleted locally, but cloud delete failed: ${msg}`, 'warning');
        throw err;
      } finally {
        bulkSyncDepthRef.current = Math.max(0, bulkSyncDepthRef.current - 1);
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const savePurchaseOrder = useCallback(
    async (record: PurchaseOrder, silent = false): Promise<PurchaseOrder> => {
      setSaveStatus('saving');
      const timestamp = nowIso();
      const vals = calculatePoValues({
        valueBeforeGst: record.valueBeforeGst,
        gstRate: record.gstRate,
        adjustmentAmount: record.adjustmentAmount,
      });
      const updated: PurchaseOrder = {
        ...record,
        valueBeforeGst: vals.valueBeforeGst,
        gstRate: vals.gstRate,
        gstAmount: vals.gstAmount,
        totalValueInclGst: vals.totalValueInclGst,
        adjustmentAmount: vals.adjustmentAmount,
        createdAt: record.createdAt || timestamp,
        updatedAt: timestamp,
      };
      await storageRepository.savePurchaseOrder(updated);
      setPurchaseOrders((prev) => {
        const exists = prev.some((x) => x.id === updated.id);
        return exists
          ? prev.map((x) => (x.id === updated.id ? updated : x)).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
          : [updated, ...prev];
      });
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        try {
          await firestoreRepository.savePurchaseOrder(wsId, cloudUser.uid, updated);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setSaveStatus('error');
          setCloudError(msg);
          if (!silent) pushToast(`PO saved locally, but cloud sync failed: ${msg}`, 'warning');
          throw err;
        }
      }
      markSaved();
      if (!silent) pushToast(`Saved PO ${updated.poNumber}`);
      return updated;
    },
    [cloudUser, markSaved, pushToast]
  );

  const duplicatePurchaseOrder = useCallback(
    async (id: string): Promise<PurchaseOrder | null> => {
      const target = purchaseOrders.find((p) => p.id === id);
      if (!target) return null;
      const timestamp = nowIso();
      const copy: PurchaseOrder = {
        ...target,
        id: generateUid('po'),
        poNumber: `${target.poNumber}-COPY`,
        poDate: todayIsoDate(),
        status: 'Open',
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      return savePurchaseOrder(copy);
    },
    [purchaseOrders, savePurchaseOrder]
  );

  const deletePurchaseOrder = useCallback(
    async (id: string) => {
      setSaveStatus('saving');
      await storageRepository.deletePurchaseOrder(id);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        await firestoreRepository.deletePurchaseOrder(wsId, id).catch(() => {});
      }
      setPurchaseOrders((prev) => prev.filter((x) => x.id !== id));
      markSaved();
      pushToast('Purchase order removed.');
    },
    [cloudUser, markSaved, pushToast]
  );

  const bulkImportPurchaseOrders = useCallback(
    async (records: PurchaseOrder[]) => {
      if (records.length === 0) return;
      setSaveStatus('saving');
      bulkSyncDepthRef.current += 1;
      try {
        const normalized = records.map((r) => {
          const v = calculatePoValues({
            valueBeforeGst: r.valueBeforeGst,
            gstRate: r.gstRate,
            adjustmentAmount: r.adjustmentAmount,
          });
          return { ...r, ...v };
        });
        await storageRepository.savePurchaseOrdersBulk(normalized);
        setPurchaseOrders((prev) => {
          const map = new Map(prev.map((x) => [x.id, x]));
          normalized.forEach((r) => map.set(r.id, r));
          return Array.from(map.values()).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        });
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await withCloudRetry(() => firestoreRepository.savePurchaseOrdersBulk(wsId, cloudUser.uid, normalized));
        }
        markSaved();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Check connection or quota.';
        setSaveStatus('error');
        setCloudError(msg);
        pushToast(`Purchase orders saved locally, but cloud sync failed: ${msg}`, 'warning');
        throw err;
      } finally {
        bulkSyncDepthRef.current = Math.max(0, bulkSyncDepthRef.current - 1);
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const deletePurchaseOrdersBulk = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      setSaveStatus('saving');
      bulkSyncDepthRef.current += 1;
      try {
        await storageRepository.deletePurchaseOrdersBulk(ids);
        setPurchaseOrders((prev) => prev.filter((x) => !idSet.has(x.id)));
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await withCloudRetry(() => firestoreRepository.deletePurchaseOrdersBulk(wsId, ids));
        }
        markSaved();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Check connection or quota.';
        setSaveStatus('error');
        setCloudError(msg);
        pushToast(`Deleted locally, but cloud delete failed: ${msg}`, 'warning');
        throw err;
      } finally {
        bulkSyncDepthRef.current = Math.max(0, bulkSyncDepthRef.current - 1);
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const savePayment = useCallback(
    async (record: PaymentRecord, silent = false): Promise<PaymentRecord> => {
      setSaveStatus('saving');
      const timestamp = nowIso();
      const updated: PaymentRecord = {
        ...record,
        createdAt: record.createdAt || timestamp,
        updatedAt: timestamp,
      };
      await storageRepository.savePayment(updated);
      setPayments((prev) => {
        const exists = prev.some((x) => x.id === updated.id);
        return exists
          ? prev.map((x) => (x.id === updated.id ? updated : x)).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
          : [updated, ...prev];
      });
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        try {
          await firestoreRepository.savePayment(wsId, cloudUser.uid, updated);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setSaveStatus('error');
          setCloudError(msg);
          if (!silent) pushToast(`Payment saved locally, but cloud sync failed: ${msg}`, 'warning');
          throw err;
        }
      }
      markSaved();
      if (!silent) pushToast(`Saved payment ${updated.paymentRef} (${updated.status})`);
      return updated;
    },
    [cloudUser, markSaved, pushToast]
  );

  const reversePayment = useCallback(
    async (id: string, reason = ''): Promise<PaymentRecord | null> => {
      const target = payments.find((p) => p.id === id);
      if (!target || target.status !== 'Posted') return null;
      const timestamp = nowIso();
      const reversalRef = generateSequentialCode(payments.map((p) => p.paymentRef), 'REV');
      const reversal: PaymentRecord = {
        id: generateUid('pay'),
        paymentRef: reversalRef,
        paymentDate: todayIsoDate(),
        projectId: target.projectId,
        vendorName: target.vendorName,
        description: `Reversal of ${target.paymentRef}${reason ? `: ${reason}` : ''}`,
        category: target.category,
        amount: -Math.abs(target.amount),
        method: target.method,
        transactionRef: target.transactionRef ? `REV-${target.transactionRef}` : '',
        status: 'Posted',
        reversesPaymentId: target.id,
        allocations: (target.allocations || []).map((a) => ({
          poId: a.poId,
          amount: -Math.abs(a.amount),
        })),
        remarks: reason.trim() || `Audit reversal preserving original posted record ${target.paymentRef}.`,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      const originalUpdated: PaymentRecord = {
        ...target,
        status: 'Reversed',
        remarks: target.remarks
          ? `${target.remarks}\nReversed by ${reversalRef} on ${todayIsoDate()}.`
          : `Reversed by ${reversalRef} on ${todayIsoDate()}.`,
        updatedAt: timestamp,
      };
      await storageRepository.savePaymentsBulk([originalUpdated, reversal]);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        await withCloudRetry(() => firestoreRepository.savePaymentsBulk(wsId, cloudUser.uid, [originalUpdated, reversal]).catch(() => {}));
      }
      setPayments((prev) => [reversal, ...prev.map((x) => (x.id === originalUpdated.id ? originalUpdated : x))]);
      markSaved();
      pushToast(`Reversed ${target.paymentRef} via audit entry ${reversalRef}.`);
      return reversal;
    },
    [payments, cloudUser, markSaved, pushToast]
  );

  const deletePayment = useCallback(
    async (id: string) => {
      const target = payments.find((p) => p.id === id);
      if (target && target.status === 'Posted') {
        pushToast('Posted payments cannot be deleted. Use Reverse to maintain audit trail.', 'warning');
        return;
      }
      setSaveStatus('saving');
      await storageRepository.deletePayment(id);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        await firestoreRepository.deletePayment(wsId, id).catch(() => {});
      }
      setPayments((prev) => prev.filter((x) => x.id !== id));
      markSaved();
      pushToast('Draft payment deleted.');
    },
    [payments, cloudUser, markSaved, pushToast]
  );

  const bulkImportPayments = useCallback(
    async (records: PaymentRecord[]) => {
      if (records.length === 0) return;
      setSaveStatus('saving');
      bulkSyncDepthRef.current += 1;
      try {
        await storageRepository.savePaymentsBulk(records);
        setPayments((prev) => {
          const map = new Map(prev.map((x) => [x.id, x]));
          records.forEach((r) => map.set(r.id, r));
          return Array.from(map.values()).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        });
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await withCloudRetry(() => firestoreRepository.savePaymentsBulk(wsId, cloudUser.uid, records));
        }
        markSaved();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Check connection or quota.';
        setSaveStatus('error');
        setCloudError(msg);
        pushToast(`Payments saved locally, but cloud sync failed: ${msg}`, 'warning');
        throw err;
      } finally {
        bulkSyncDepthRef.current = Math.max(0, bulkSyncDepthRef.current - 1);
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const deletePaymentsBulk = useCallback(
    async (ids: string[], opts?: { allowPostedDuplicates?: boolean }) => {
      if (ids.length === 0) return;
      const allowedIds = opts?.allowPostedDuplicates
        ? ids
        : ids.filter((id) => payments.find((p) => p.id === id)?.status !== 'Posted');
      if (allowedIds.length === 0) return;
      const idSet = new Set(allowedIds);
      setSaveStatus('saving');
      bulkSyncDepthRef.current += 1;
      try {
        await storageRepository.deletePaymentsBulk(allowedIds);
        setPayments((prev) => prev.filter((x) => !idSet.has(x.id)));
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await withCloudRetry(() => firestoreRepository.deletePaymentsBulk(wsId, allowedIds));
        }
        markSaved();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Check connection or quota.';
        setSaveStatus('error');
        setCloudError(msg);
        pushToast(`Deleted locally, but cloud delete failed: ${msg}`, 'warning');
        throw err;
      } finally {
        bulkSyncDepthRef.current = Math.max(0, bulkSyncDepthRef.current - 1);
      }
    },
    [payments, cloudUser, markSaved, pushToast]
  );

  const saveOtherCost = useCallback(
    async (record: OtherProjectCost, silent = false): Promise<OtherProjectCost> => {
      setSaveStatus('saving');
      const timestamp = nowIso();
      const updated: OtherProjectCost = {
        ...record,
        createdAt: record.createdAt || timestamp,
        updatedAt: timestamp,
      };
      await storageRepository.saveOtherCost(updated);
      setOtherCosts((prev) => {
        const exists = prev.some((x) => x.id === updated.id);
        return exists
          ? prev.map((x) => (x.id === updated.id ? updated : x)).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
          : [updated, ...prev];
      });
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        try {
          await firestoreRepository.saveOtherCost(wsId, cloudUser.uid, updated);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setSaveStatus('error');
          setCloudError(msg);
          if (!silent) pushToast(`Other cost saved locally, but cloud sync failed: ${msg}`, 'warning');
          throw err;
        }
      }
      markSaved();
      if (!silent) pushToast(`Saved cost entry ${updated.costRef}`);
      return updated;
    },
    [cloudUser, markSaved, pushToast]
  );

  const deleteOtherCost = useCallback(
    async (id: string) => {
      setSaveStatus('saving');
      await storageRepository.deleteOtherCost(id);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        await firestoreRepository.deleteOtherCost(wsId, id).catch(() => {});
      }
      setOtherCosts((prev) => prev.filter((x) => x.id !== id));
      markSaved();
      pushToast('Cost entry deleted.');
    },
    [cloudUser, markSaved, pushToast]
  );

  const bulkImportOtherCosts = useCallback(
    async (records: OtherProjectCost[]) => {
      if (records.length === 0) return;
      setSaveStatus('saving');
      bulkSyncDepthRef.current += 1;
      try {
        await storageRepository.saveOtherCostsBulk(records);
        setOtherCosts((prev) => {
          const map = new Map(prev.map((x) => [x.id, x]));
          records.forEach((r) => map.set(r.id, r));
          return Array.from(map.values()).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        });
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await withCloudRetry(() => firestoreRepository.saveOtherCostsBulk(wsId, cloudUser.uid, records));
        }
        markSaved();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Check connection or quota.';
        setSaveStatus('error');
        setCloudError(msg);
        pushToast(`Other costs saved locally, but cloud sync failed: ${msg}`, 'warning');
        throw err;
      } finally {
        bulkSyncDepthRef.current = Math.max(0, bulkSyncDepthRef.current - 1);
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const deleteOtherCostsBulk = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      setSaveStatus('saving');
      bulkSyncDepthRef.current += 1;
      try {
        await storageRepository.deleteOtherCostsBulk(ids);
        setOtherCosts((prev) => prev.filter((x) => !idSet.has(x.id)));
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await withCloudRetry(() => firestoreRepository.deleteOtherCostsBulk(wsId, ids));
        }
        markSaved();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Check connection or quota.';
        setSaveStatus('error');
        setCloudError(msg);
        pushToast(`Deleted locally, but cloud delete failed: ${msg}`, 'warning');
        throw err;
      } finally {
        bulkSyncDepthRef.current = Math.max(0, bulkSyncDepthRef.current - 1);
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const savePettyCashEntry = useCallback(
    async (record: PettyCashEntry, silent = false): Promise<PettyCashEntry> => {
      setSaveStatus('saving');
      const timestamp = nowIso();
      const updated: PettyCashEntry = {
        ...record,
        holderName: record.holderName.trim(),
        createdAt: record.createdAt || timestamp,
        updatedAt: timestamp,
      };
      await storageRepository.savePettyCashEntry(updated);
      setPettyCashEntries((prev) => {
        const exists = prev.some((x) => x.id === updated.id);
        return exists
          ? prev
              .map((x) => (x.id === updated.id ? updated : x))
              .sort((a, b) => (b.entryDate || b.updatedAt || '').localeCompare(a.entryDate || a.updatedAt || ''))
          : [updated, ...prev].sort((a, b) =>
              (b.entryDate || b.updatedAt || '').localeCompare(a.entryDate || a.updatedAt || '')
            );
      });
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        try {
          await firestoreRepository.savePettyCashEntry(wsId, cloudUser.uid, updated);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setSaveStatus('error');
          setCloudError(msg);
          if (!silent) pushToast(`Petty cash saved locally, but cloud sync failed: ${msg}`, 'warning');
        throw err;
          throw err;
        }
      }
      markSaved();
      if (!silent) pushToast(`Saved petty cash entry ${updated.entryRef}`);
      return updated;
    },
    [cloudUser, markSaved, pushToast]
  );

  const deletePettyCashEntry = useCallback(
    async (id: string) => {
      setSaveStatus('saving');
      await storageRepository.deletePettyCashEntry(id);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        try {
          await firestoreRepository.deletePettyCashEntry(wsId, id);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setSaveStatus('error');
          setCloudError(msg);
          pushToast(`Deleted locally, but cloud delete failed: ${msg}`, 'warning');
        throw err;
        }
      }
      setPettyCashEntries((prev) => prev.filter((x) => x.id !== id));
      markSaved();
      pushToast('Petty cash entry deleted.');
    },
    [cloudUser, markSaved, pushToast]
  );

  const bulkImportPettyCashEntries = useCallback(
    async (records: PettyCashEntry[]) => {
      if (records.length === 0) return;
      setSaveStatus('saving');
      bulkSyncDepthRef.current += 1;
      try {
        await storageRepository.savePettyCashEntriesBulk(records);
        setPettyCashEntries((prev) => {
          const map = new Map(prev.map((x) => [x.id, x]));
          records.forEach((r) => map.set(r.id, r));
          return Array.from(map.values()).sort((a, b) =>
            (b.entryDate || b.updatedAt || '').localeCompare(a.entryDate || a.updatedAt || '')
          );
        });
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await withCloudRetry(() => firestoreRepository.savePettyCashEntriesBulk(wsId, cloudUser.uid, records));
        }
        markSaved();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Check connection or quota.';
        setSaveStatus('error');
        setCloudError(msg);
        pushToast(`Petty cash saved locally, but cloud sync failed: ${msg}`, 'warning');
        throw err;
      } finally {
        bulkSyncDepthRef.current = Math.max(0, bulkSyncDepthRef.current - 1);
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const deletePettyCashEntriesBulk = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      setSaveStatus('saving');
      bulkSyncDepthRef.current += 1;
      try {
        await storageRepository.deletePettyCashEntriesBulk(ids);
        setPettyCashEntries((prev) => prev.filter((x) => !idSet.has(x.id)));
        const wsId = activeWsIdRef.current;
        if (cloudUser && wsId) {
          await withCloudRetry(() => firestoreRepository.deletePettyCashEntriesBulk(wsId, ids));
        }
        markSaved();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Check connection or quota.';
        setSaveStatus('error');
        setCloudError(msg);
        pushToast(`Deleted locally, but cloud delete failed: ${msg}`, 'warning');
        throw err;
      } finally {
        bulkSyncDepthRef.current = Math.max(0, bulkSyncDepthRef.current - 1);
      }
    },
    [cloudUser, markSaved, pushToast]
  );

  const savePaymentRequest = useCallback(
    async (record: PaymentRequestRecord, silent = false): Promise<PaymentRequestRecord> => {
      setSaveStatus('saving');
      const timestamp = nowIso();
      const totals = computePaymentRequestTotals(
        record.lines || [],
        record.isAdvance,
        record.advanceAmount,
        record.gstBasis
      );
      const updated: PaymentRequestRecord = {
        ...record,
        totalPoValueSnapshot: totals.totalPoValue,
        totalPreviousPaymentsSnapshot: totals.totalPreviousPayments,
        totalOutstandingBeforeSnapshot: totals.totalOutstandingBefore,
        totalPriorPendingSnapshot: totals.totalPriorPending,
        totalRequestedAmount: totals.totalRequestedAmount,
        totalProjectedAfterSnapshot: totals.totalProjectedAfter,
        createdAt: record.createdAt || timestamp,
        updatedAt: timestamp,
      };
      await storageRepository.savePaymentRequest(updated);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        await firestoreRepository.savePaymentRequest(wsId, cloudUser.uid, updated).catch(() => {});
      }
      setPaymentRequests((prev) => {
        const exists = prev.some((x) => x.id === updated.id);
        return exists
          ? prev.map((x) => (x.id === updated.id ? updated : x)).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
          : [updated, ...prev];
      });
      markSaved();
      if (!silent) pushToast(`Saved payment request ${updated.requestNumber}`);
      return updated;
    },
    [cloudUser, markSaved, pushToast]
  );

  const duplicatePaymentRequest = useCallback(
    async (id: string): Promise<PaymentRequestRecord | null> => {
      const target = paymentRequests.find((r) => r.id === id);
      if (!target) return null;
      const timestamp = nowIso();
      const copy: PaymentRequestRecord = {
        ...JSON.parse(JSON.stringify(target)),
        id: generateUid('prq'),
        requestNumber: generateSequentialCode(paymentRequests.map((r) => r.requestNumber), 'PRQ'),
        requestDate: todayIsoDate(),
        status: 'Draft',
        history: [],
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      return savePaymentRequest(copy);
    },
    [paymentRequests, savePaymentRequest]
  );

  const refreshPaymentRequestBalances = useCallback(
    async (id: string): Promise<PaymentRequestRecord | null> => {
      const target = paymentRequests.find((r) => r.id === id);
      if (!target) return null;
      const check = detectStalePaymentRequest(target, purchaseOrders, payments, paymentRequests);
      if (!check.isStale) {
        pushToast(`${target.requestNumber} already matches live PO balances.`, 'info');
        return target;
      }
      const timestamp = nowIso();
      const prevEntry = {
        id: generateUid('prh'),
        savedAt: timestamp,
        note: `Snapshot before refreshing live PO balances (${check.diffs.length} line(s) changed)`,
        totalRequestedAmount: target.totalRequestedAmount,
        totalOutstandingBefore: target.totalOutstandingBeforeSnapshot,
        totalPreviousPayments: target.totalPreviousPaymentsSnapshot,
        linesSnapshot: JSON.parse(JSON.stringify(target.lines)),
      };
      const updated: PaymentRequestRecord = {
        ...target,
        lines: check.refreshedLines,
        history: [prevEntry, ...(target.history || [])].slice(0, 50),
        updatedAt: timestamp,
      };
      const saved = await savePaymentRequest(updated, true);
      pushToast(`Refreshed ${saved.requestNumber} with latest PO balances. Prior snapshot saved in history.`);
      return saved;
    },
    [paymentRequests, purchaseOrders, payments, savePaymentRequest, pushToast]
  );

  const deletePaymentRequest = useCallback(
    async (id: string) => {
      setSaveStatus('saving');
      await storageRepository.deletePaymentRequest(id);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) {
        await firestoreRepository.deletePaymentRequest(wsId, id).catch(() => {});
      }
      setPaymentRequests((prev) => prev.filter((x) => x.id !== id));
      markSaved();
      pushToast('Payment request deleted.');
    },
    [cloudUser, markSaved, pushToast]
  );

  // --- Custom Columns ---
  const saveCustomColumn = useCallback(
    async (col: CustomColumnDefinition) => {
      setSaveStatus('saving');
      await storageRepository.saveCustomColumn(col);
      const wsId = activeWsIdRef.current;
      if (cloudUser && wsId) await firestoreRepository.saveCustomColumn(wsId, cloudUser.uid, col);
      setCustomColumns((prev) => {
        const exists = prev.some((c) => c.id === col.id);
        return exists ? prev.map((c) => (c.id === col.id ? col : c)) : [...prev, col];
      });
      markSaved();
      pushToast(`Saved custom column "${col.name}"`);
    },
    [cloudUser, markSaved, pushToast]
  );

  const deleteCustomColumn = useCallback(
    async (id: string, scope: CustomColumnScope) => {
      setSaveStatus('saving');
      const wsId = activeWsIdRef.current;
      await storageRepository.deleteCustomColumn(id);
      if (cloudUser && wsId) await firestoreRepository.deleteCustomColumn(wsId, id);
      setCustomColumns((prev) => prev.filter((c) => c.id !== id));

      if (scope === 'material') {
        const changed: MaterialRecord[] = [];
        const nextMats = materials.map((m) => {
          if (!(id in (m.customFields || {}))) return m;
          const cf = { ...m.customFields };
          delete cf[id];
          const updated = { ...m, customFields: cf };
          changed.push(updated);
          return updated;
        });
        await storageRepository.saveMaterialsBulk(nextMats);
        if (cloudUser && wsId && changed.length > 0) {
          await Promise.all(
            changed.map((m) => firestoreRepository.saveMaterial(wsId, cloudUser.uid, m))
          );
        }
        setMaterials(nextMats);
      } else if (scope === 'labour') {
        const changed: LabourRecord[] = [];
        const nextLabs = labour.map((l) => {
          if (!(id in (l.customFields || {}))) return l;
          const cf = { ...l.customFields };
          delete cf[id];
          const updated = { ...l, customFields: cf };
          changed.push(updated);
          return updated;
        });
        await storageRepository.saveLabourBulk(nextLabs);
        if (cloudUser && wsId && changed.length > 0) {
          await Promise.all(
            changed.map((l) => firestoreRepository.saveLabour(wsId, cloudUser.uid, l))
          );
        }
        setLabour(nextLabs);
      } else if (scope === 'analysis') {
        const changed: RateAnalysisRecord[] = [];
        const nextAnalyses = analyses.map((a) => {
          let dirty = false;
          const rows = a.rows.map((r) => {
            if (!(id in (r.customFields || {}))) return r;
            dirty = true;
            const cf = { ...r.customFields };
            delete cf[id];
            return { ...r, customFields: cf };
          });
          if (!dirty) return a;
          const updated = { ...a, rows };
          changed.push(updated);
          return updated;
        });
        await Promise.all(nextAnalyses.map((a) => storageRepository.saveAnalysis(a)));
        if (cloudUser && wsId && changed.length > 0) {
          await Promise.all(
            changed.map((a) => firestoreRepository.saveAnalysis(wsId, cloudUser.uid, a))
          );
        }
        setAnalyses(nextAnalyses);
      } else if (scope === 'quote') {
        const changed: QuoteRecord[] = [];
        const nextQuotes = quotes.map((q) => {
          if (!(id in (q.customFields || {}))) return q;
          const cf = { ...q.customFields };
          delete cf[id];
          const updated = { ...q, customFields: cf };
          changed.push(updated);
          return updated;
        });
        await storageRepository.saveQuotesBulk(nextQuotes);
        if (cloudUser && wsId && changed.length > 0) {
          await firestoreRepository.saveQuotesBulk(wsId, cloudUser.uid, changed).catch(() => {});
        }
        setQuotes(nextQuotes);
      } else if (scope === 'project') {
        const changed: CommercialProject[] = [];
        const nextProjects = commercialProjects.map((p) => {
          if (!(id in (p.customFields || {}))) return p;
          const cf = { ...p.customFields };
          delete cf[id];
          const updated = { ...p, customFields: cf };
          changed.push(updated);
          return updated;
        });
        await storageRepository.saveCommercialProjectsBulk(nextProjects);
        if (cloudUser && wsId && changed.length > 0) {
          await withCloudRetry(() => firestoreRepository.saveCommercialProjectsBulk(wsId, cloudUser.uid, changed).catch(() => {}));
        }
        setCommercialProjects(nextProjects);
      }
      markSaved();
      pushToast('Custom column and associated values removed.');
    },
    [materials, labour, analyses, quotes, commercialProjects, cloudUser, markSaved, pushToast]
  );

  // --- Settings & Backup ---
  const updateSettings = useCallback(
    async (next: AppSettings) => {
      setSaveStatus('saving');
      const prevSettings = localRef.current.settings;
      await storageRepository.saveSettings(next);
      const wsId = activeWsIdRef.current;
      let finalSettings = next;
      if (cloudUser && wsId) {
        finalSettings = await firestoreRepository.saveSettings(
          wsId,
          cloudUser.uid,
          wsMetaRef.current,
          next,
          prevSettings
        );
        if (finalSettings !== next) {
          await storageRepository.saveSettings(finalSettings);
        }
      }
      setSettings(finalSettings);
      markSaved();
    },
    [cloudUser, markSaved]
  );

  const buildBackupPayload = useCallback(
    (): BackupPayload => ({
      appName: 'FitOutRate',
      schemaVersion: DB_VERSION,
      exportedAt: nowIso(),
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
      settings,
    }),
    [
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
      settings,
    ]
  );

  const restoreBackupPayload = useCallback(
    async (payload: BackupPayload, mode: 'replace' | 'merge') => {
      setSaveStatus('saving');
      const wsId = activeWsIdRef.current;
      const incomingQuotes = Array.isArray(payload.quotes) ? payload.quotes : [];
      const incomingProjects = Array.isArray(payload.commercialProjects) ? payload.commercialProjects : [];
      const incomingPos = Array.isArray(payload.purchaseOrders) ? payload.purchaseOrders : [];
      const incomingPayments = Array.isArray(payload.payments) ? payload.payments : [];
      const incomingCosts = Array.isArray(payload.otherCosts) ? payload.otherCosts : [];
      const incomingPrs = Array.isArray(payload.paymentRequests) ? payload.paymentRequests : [];
      const incomingPc = Array.isArray(payload.pettyCashEntries) ? payload.pettyCashEntries : [];

      if (mode === 'replace') {
        const mergedSettings = { ...DEFAULT_SETTINGS, ...payload.settings, hasSeededSampleData: true };
        await storageRepository.replaceAll({
          materials: payload.materials,
          labour: payload.labour,
          analyses: payload.analyses,
          quotes: incomingQuotes,
          commercialProjects: incomingProjects,
          purchaseOrders: incomingPos,
          payments: incomingPayments,
          otherCosts: incomingCosts,
          paymentRequests: incomingPrs,
          pettyCashEntries: incomingPc,
          customColumns: payload.customColumns,
          settings: mergedSettings,
        });
        if (cloudUser && wsId) {
          await firestoreRepository.uploadDatasetBatch(wsId, cloudUser.uid, wsMetaRef.current, {
            materials: payload.materials,
            labour: payload.labour,
            analyses: payload.analyses,
            quotes: incomingQuotes,
            commercialProjects: incomingProjects,
            purchaseOrders: incomingPos,
            payments: incomingPayments,
            otherCosts: incomingCosts,
            paymentRequests: incomingPrs,
            pettyCashEntries: incomingPc,
            customColumns: payload.customColumns,
            settings: mergedSettings,
          });
        }
        setMaterials(payload.materials);
        setLabour(payload.labour);
        setAnalyses(payload.analyses);
        setQuotes(incomingQuotes);
        setCommercialProjects(incomingProjects);
        setPurchaseOrders(incomingPos);
        setPayments(incomingPayments);
        setOtherCosts(incomingCosts);
        setPaymentRequests(incomingPrs);
        setPettyCashEntries(incomingPc);
        setCustomColumns(payload.customColumns);
        setSettings(mergedSettings);
        setActiveAnalysisId(payload.analyses[0]?.id || null);
        setActiveQuoteId(null);
        setActiveProjectId(null);
        pushToast('Backup restored (replaced workspace data).');
      } else {
        const matMap = new Map(materials.map((m) => [m.id, m]));
        payload.materials.forEach((m) => { if (!matMap.has(m.id)) matMap.set(m.id, m); });
        const labMap = new Map(labour.map((l) => [l.id, l]));
        payload.labour.forEach((l) => { if (!labMap.has(l.id)) labMap.set(l.id, l); });
        const raMap = new Map(analyses.map((a) => [a.id, a]));
        payload.analyses.forEach((a) => { if (!raMap.has(a.id)) raMap.set(a.id, a); });
        const qtMap = new Map(quotes.map((q) => [q.id, q]));
        incomingQuotes.forEach((q) => { if (!qtMap.has(q.id)) qtMap.set(q.id, q); });
        const prjMap = new Map(commercialProjects.map((x) => [x.id, x]));
        incomingProjects.forEach((x) => { if (!prjMap.has(x.id)) prjMap.set(x.id, x); });
        const poMap = new Map(purchaseOrders.map((x) => [x.id, x]));
        incomingPos.forEach((x) => { if (!poMap.has(x.id)) poMap.set(x.id, x); });
        const payMap = new Map(payments.map((x) => [x.id, x]));
        incomingPayments.forEach((x) => { if (!payMap.has(x.id)) payMap.set(x.id, x); });
        const ocMap = new Map(otherCosts.map((x) => [x.id, x]));
        incomingCosts.forEach((x) => { if (!ocMap.has(x.id)) ocMap.set(x.id, x); });
        const prMap = new Map(paymentRequests.map((x) => [x.id, x]));
        incomingPrs.forEach((x) => { if (!prMap.has(x.id)) prMap.set(x.id, x); });
        const pcMap = new Map(pettyCashEntries.map((x) => [x.id, x]));
        incomingPc.forEach((x) => { if (!pcMap.has(x.id)) pcMap.set(x.id, x); });
        const ccMap = new Map(customColumns.map((c) => [c.id, c]));
        payload.customColumns.forEach((c) => { if (!ccMap.has(c.id)) ccMap.set(c.id, c); });

        const merged = {
          materials: Array.from(matMap.values()),
          labour: Array.from(labMap.values()),
          analyses: Array.from(raMap.values()),
          quotes: Array.from(qtMap.values()),
          commercialProjects: Array.from(prjMap.values()),
          purchaseOrders: Array.from(poMap.values()),
          payments: Array.from(payMap.values()),
          otherCosts: Array.from(ocMap.values()),
          paymentRequests: Array.from(prMap.values()),
          pettyCashEntries: Array.from(pcMap.values()),
          customColumns: Array.from(ccMap.values()),
          settings: { ...settings, hasSeededSampleData: true },
        };
        await storageRepository.replaceAll(merged);
        if (cloudUser && wsId) {
          await firestoreRepository.uploadDatasetBatch(wsId, cloudUser.uid, wsMetaRef.current, merged);
        }
        setMaterials(merged.materials);
        setLabour(merged.labour);
        setAnalyses(merged.analyses);
        setQuotes(merged.quotes);
        setCommercialProjects(merged.commercialProjects);
        setPurchaseOrders(merged.purchaseOrders);
        setPayments(merged.payments);
        setOtherCosts(merged.otherCosts);
        setPaymentRequests(merged.paymentRequests);
        setPettyCashEntries(merged.pettyCashEntries);
        setCustomColumns(merged.customColumns);
        pushToast('Backup merged cleanly without overwriting existing records.');
      }
      markSaved();
    },
    [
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
      settings,
      cloudUser,
      markSaved,
      pushToast,
    ]
  );

  const loadSampleDataset = useCallback(async () => {
    await importAttachedWorkingSheet();
  }, [importAttachedWorkingSheet]);

  const clearAllData = useCallback(async () => {
    setSaveStatus('saving');
    const wsId = activeWsIdRef.current;
    if (cloudUser && wsId) {
      await Promise.all([
        ...materials.map((m) => firestoreRepository.deleteMaterial(wsId, m.id)),
        ...labour.map((l) => firestoreRepository.deleteLabour(wsId, l.id)),
        ...analyses.map((a) => firestoreRepository.deleteAnalysis(wsId, a.id)),
        ...quotes.map((q) => firestoreRepository.deleteQuote(wsId, q.id)),
        ...commercialProjects.map((x) => firestoreRepository.deleteCommercialProject(wsId, x.id)),
        ...purchaseOrders.map((x) => firestoreRepository.deletePurchaseOrder(wsId, x.id)),
        ...payments.map((x) => firestoreRepository.deletePayment(wsId, x.id)),
        ...otherCosts.map((x) => firestoreRepository.deleteOtherCost(wsId, x.id)),
        ...paymentRequests.map((x) => firestoreRepository.deletePaymentRequest(wsId, x.id)),
        ...pettyCashEntries.map((x) => firestoreRepository.deletePettyCashEntry(wsId, x.id)),
        ...customColumns.map((c) => firestoreRepository.deleteCustomColumn(wsId, c.id)),
      ]);
    }
    await storageRepository.clearAllData();
    const nextSettings: AppSettings = { ...settings, hasSeededSampleData: true };
    await storageRepository.saveSettings(nextSettings);
    setMaterials([]);
    setLabour([]);
    setAnalyses([]);
    setQuotes([]);
    setCommercialProjects([]);
    setPurchaseOrders([]);
    setPayments([]);
    setOtherCosts([]);
    setPaymentRequests([]);
    setPettyCashEntries([]);
    setCustomColumns([]);
    setSettings(nextSettings);
    setActiveAnalysisId(null);
    setActiveQuoteId(null);
    setActiveProjectId(null);
    markSaved();
    pushToast('Workspace cleared. All records removed.', 'info');
  }, [
    cloudUser,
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
    settings,
    markSaved,
    pushToast,
  ]);

  const sendItemsToBom = useCallback(
    (items: BomLineItem[]) => {
      if (items.length === 0) return;
      setPendingBomItems((prev) => [...prev, ...items]);
      setRouteState('bom');
      window.location.hash = '#/bom';
    },
    []
  );

  const consumePendingBomItems = useCallback((): BomLineItem[] => {
    const items = pendingBomRef.current;
    if (items.length > 0) {
      pendingBomRef.current = [];
      setPendingBomItems([]);
    }
    return items;
  }, []);

  return (
    <AppContext.Provider
      value={{
        isLoading,
        storageError,
        saveStatus,
        lastSavedAt,
        route,
        setRoute,
        activeAnalysisId,
        setActiveAnalysisId,
        activeQuoteId,
        setActiveQuoteId,
        activeProjectId,
        setActiveProjectId,
        cloudUser,
        authReady,
        isSigningIn,
        syncMode,
        cloudWorkspaceExists,
        workspaceMeta,
        switchWorkspace,
        activeWorkspaceId,
        isWorkspaceOwner,
        currentRole,
        canEdit,
        cloudError,
        signInWithGoogle,
        signOutCloud,
        uploadLocalToCloud,
        inviteTeammate,
        removeInvitedEmail,
        setInvitedRole,
        setMemberRole,
        importAttachedWorkingSheet,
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
        settings,
        toasts,
        dismissToast,
        pushToast,
        saveMaterial,
        bulkImportMaterials,
        duplicateMaterial,
        deleteMaterial,
        deleteMaterialsBulk,
        saveLabour,
        bulkImportLabour,
        duplicateLabour,
        deleteLabour,
        deleteLabourBulk,
        createBlankAnalysis,
        saveAnalysis,
        bulkImportAnalyses,
        saveAnalysisRevision,
        duplicateAnalysis,
        deleteAnalysis,
        deleteAnalysesBulk,
        syncAnalysesWithLatestRates,
        saveQuote,
        duplicateQuoteAsRevision,
        bulkUpdateQuoteStatus,
        bulkArchiveQuotes,
        deleteQuote,
        deleteQuotesBulk,
        bulkImportQuotes,
        saveCommercialProject,
        deleteCommercialProject,
        deleteCommercialProjectsBulk,
        bulkImportCommercialProjects,
        savePurchaseOrder,
        duplicatePurchaseOrder,
        deletePurchaseOrder,
        deletePurchaseOrdersBulk,
        bulkImportPurchaseOrders,
        savePayment,
        reversePayment,
        deletePayment,
        deletePaymentsBulk,
        bulkImportPayments,
        saveOtherCost,
        deleteOtherCost,
        deleteOtherCostsBulk,
        bulkImportOtherCosts,
        savePaymentRequest,
        duplicatePaymentRequest,
        refreshPaymentRequestBalances,
        deletePaymentRequest,
        savePettyCashEntry,
        deletePettyCashEntry,
        deletePettyCashEntriesBulk,
        bulkImportPettyCashEntries,
        saveCustomColumn,
        deleteCustomColumn,
        updateSettings,
        buildBackupPayload,
        restoreBackupPayload,
        loadSampleDataset,
        clearAllData,
        pendingBomItems,
        sendItemsToBom,
        consumePendingBomItems,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
