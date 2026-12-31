import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  AppSettings,
  CommercialProject,
  CustomColumnDefinition,
  LabourRecord,
  MaterialRecord,
  OtherProjectCost,
  PaymentRecord,
  PaymentRequestRecord,
  PettyCashEntry,
  PurchaseOrder,
  QuoteCustomFieldValue,
  QuoteRecord,
  RateAnalysisRecord,
} from '../types';
import { DEFAULT_SETTINGS } from './database';
import { COLLECTION_LIMITS } from '../utils/recordCounts';
import {
  activeWorkspaceStorageKey,
  manualWorkspaceStorageKey,
  workspaceDisplayName,
  chooseWorkspace,
  shouldRetryWorkspaceResolve,
  SHARED_TEAM_WORKSPACE_ID,
  type WorkspaceCandidate,
} from '../utils/workspaceChoice';
import { auth, db, handleFirestoreError, OperationType } from '../firebase/client';
import {
  mergeLabourRecord,
  mergeMaterialRecord,
  mergeQuoteRecord,
  mergeRateAnalysis,
  mergeSettings,
} from '../utils/mergeSync';

function clip(value: unknown, max: number): string {
  return String(value ?? '').slice(0, max);
}

function safeId(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `id_${Date.now()}`;
}

function nonNeg(value: unknown, max?: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  const clamped = Math.max(0, n);
  return max !== undefined ? Math.min(clamped, max) : clamped;
}

function tsToIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function sanitizeMap(obj: unknown): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'string') out[k] = v.slice(0, 200);
  }
  return out;
}

function sanitizeQuoteCustomMap(obj: unknown): Record<string, QuoteCustomFieldValue> {
  const out: Record<string, QuoteCustomFieldValue> = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'string') out[k] = v.slice(0, 400);
  }
  return out;
}

/**
 * Recursively removes keys with value `undefined` from plain objects so Firestore
 * setDoc / WriteBatch.set() never throws "Unsupported field value: undefined".
 * Preserves Timestamp instances and Firestore FieldValue sentinels.
 */
function stripUndefinedDeep<T>(value: T): T {
  if (typeof value === 'number') {
    return (Number.isFinite(value) ? value : 0) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    if (value instanceof Timestamp) return value;
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function isUnavailableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code || '';
  const msg = String((err as { message?: string }).message || '').toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'failed-precondition' ||
    msg.includes('offline') ||
    msg.includes('network')
  );
}

export interface AvailableWorkspace { id: string; name: string; memberCount: number; invited: boolean; }
export interface WorkspaceMeta {
  workspaceId: string;
  lookupNote?: string;
  name?: string;
  availableWorkspaces?: AvailableWorkspace[];
  ownerId: string;
  memberIds: string[];
  invitedEmails: string[];
  viewerIds: string[];
  viewerEmails: string[];
  memberEmails: Record<string, string>;
}

// Track existing doc metadata from cloud so updates preserve immutable createdAt & ownerId
interface DocMetaCache {
  createdAt?: Timestamp;
  ownerId?: string;
}
const docMetaCache = new Map<string, DocMetaCache>();

function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code || '';
  const msg = String((err as { message?: string }).message || '').toLowerCase();
  return code === 'permission-denied' || msg.includes('missing or insufficient permissions');
}

async function resolveDocMeta(
  path: string,
  actorUid: string
): Promise<{ isCreate: boolean; createdAt?: Timestamp; ownerId: string }> {
  const cached = docMetaCache.get(path);
  if (cached?.createdAt && cached.ownerId) {
    return { isCreate: false, createdAt: cached.createdAt, ownerId: cached.ownerId };
  }
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const snap = await getDoc(doc(db, path));
      if (snap.exists()) {
        const d = snap.data();
        const ts = d.createdAt instanceof Timestamp ? (d.createdAt as Timestamp) : undefined;
        const ownerId = typeof d.ownerId === 'string' && d.ownerId ? d.ownerId : actorUid;
        if (ts) docMetaCache.set(path, { createdAt: ts, ownerId });
        return { isCreate: false, createdAt: ts, ownerId };
      }
      return { isCreate: true, ownerId: actorUid };
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        handleFirestoreError(err, OperationType.GET, path);
      }
      lastErr = err;
      if (attempt < 2) {
        await new Promise((res) => setTimeout(res, 150 * (attempt + 1)));
      }
    }
  }
  console.warn(`Could not read doc metadata for ${path}, falling back to create:`, lastErr);
  return { isCreate: true, ownerId: actorUid };
}

async function resolveDocMetasChunked(
  paths: string[],
  actorUid: string,
  chunkSize = 40
): Promise<Array<{ isCreate: boolean; createdAt?: Timestamp; ownerId: string }>> {
  const results: Array<{ isCreate: boolean; createdAt?: Timestamp; ownerId: string }> = [];
  for (let i = 0; i < paths.length; i += chunkSize) {
    const chunk = paths.slice(i, i + chunkSize);
    const chunkMetas = await Promise.all(chunk.map((p) => resolveDocMeta(p, actorUid)));
    results.push(...chunkMetas);
  }
  return results;
}

async function deleteCollectionIdsBulk(
  workspaceId: string,
  collectionName: string,
  ids: string[]
): Promise<void> {
  if (ids.length === 0) return;
  const wsPath = `workspaces/${workspaceId}`;
  for (let i = 0; i < ids.length; i += 400) {
    const batch = writeBatch(db);
    ids.slice(i, i + 400).forEach((id) => {
      const sid = safeId(id);
      batch.delete(doc(db, wsPath, collectionName, sid));
      docMetaCache.delete(`${wsPath}/${collectionName}/${sid}`);
    });
    await batch.commit();
  }
}

function stripImmutableFields<T extends Record<string, unknown>>(payload: T): Record<string, unknown> {
  const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
  void _o;
  void _i;
  void _c;
  return mutable;
}

function buildWorkspacePayload(
  ownerId: string,
  memberIds: string[],
  invitedEmails: string[],
  settings: AppSettings,
  isCreate: boolean,
  existingCreatedAt?: Timestamp,
  wsMeta?: WorkspaceMeta | null
) {
  const uniqueMembers = Array.from(new Set([ownerId, ...memberIds])).slice(0, 50);
  const uniqueInvites = Array.from(
    new Set(invitedEmails.map((e) => e.trim().toLowerCase()).filter(Boolean))
  ).slice(0, 50);
  const viewerIds = Array.from(
    new Set((wsMeta?.viewerIds || []).filter((uid) => uid && uid !== ownerId && uniqueMembers.includes(uid)))
  ).slice(0, 50);
  const viewerEmails = Array.from(
    new Set(
      (wsMeta?.viewerEmails || [])
        .map((e) => String(e).trim().toLowerCase())
        .filter((e) => Boolean(e) && uniqueInvites.includes(e))
    )
  ).slice(0, 50);
  const memberEmails: Record<string, string> = {};
  if (wsMeta?.memberEmails && typeof wsMeta.memberEmails === 'object') {
    for (const [k, v] of Object.entries(wsMeta.memberEmails)) {
      if (Object.keys(memberEmails).length >= 50) break;
      if (k && typeof v === 'string' && v.trim()) {
        memberEmails[k] = v.trim().toLowerCase().slice(0, 200);
      }
    }
  }

  return {
    ownerId,
    memberIds: uniqueMembers,
    invitedEmails: uniqueInvites,
    viewerIds,
    viewerEmails,
    memberEmails,
    companyName: clip(settings.companyName || 'FitOutRate', 160),
    companyAddress: clip(settings.companyAddress || '', 300),
    defaultPreparedBy: clip(settings.defaultPreparedBy || '', 120),
    defaultReportTitle: clip(settings.defaultReportTitle || 'Interior Fit-Out Rate Analysis', 160),
    currencyCode: clip(settings.currencyCode || 'INR', 10),
    currencySymbol: clip(settings.currencySymbol || '₹', 10),
    decimalPrecision: Math.min(6, Math.max(0, Math.round(settings.decimalPrecision ?? 2))),
    includeSignatureBlock: Boolean(settings.includeSignatureBlock),
    signatureLabels: (settings.signatureLabels || ['Prepared By', 'Checked By', 'Approved By'])
      .slice(0, 5)
      .map((s) => clip(s, 60)),
    defaultMarkups: stripUndefinedDeep((settings.defaultMarkups || []).slice(0, 30)),
    defaultQuoteGstRate: nonNeg(settings.defaultQuoteGstRate ?? 18, 100),
    defaultCommercialCostBasis:
      settings.defaultCommercialCostBasis === 'incl_gst' ? 'incl_gst' : 'excl_gst',
    defaultPaymentRequestBasis:
      settings.defaultPaymentRequestBasis === 'excl_gst' ? 'excl_gst' : 'incl_gst',
    lastBackupAt: clip(settings.lastBackupAt || '', 64),
    hasImportedWorkingSheet: true,
    createdAt: isCreate || !existingCreatedAt ? serverTimestamp() : existingCreatedAt,
    updatedAt: serverTimestamp(),
  };
}

function buildMutableSettingsPayload(settings: AppSettings) {
  return {
    companyName: clip(settings.companyName || 'FitOutRate', 160),
    companyAddress: clip(settings.companyAddress || '', 300),
    defaultPreparedBy: clip(settings.defaultPreparedBy || '', 120),
    defaultReportTitle: clip(settings.defaultReportTitle || 'Interior Fit-Out Rate Analysis', 160),
    currencyCode: clip(settings.currencyCode || 'INR', 10),
    currencySymbol: clip(settings.currencySymbol || '₹', 10),
    decimalPrecision: Math.min(6, Math.max(0, Math.round(settings.decimalPrecision ?? 2))),
    includeSignatureBlock: Boolean(settings.includeSignatureBlock),
    signatureLabels: (settings.signatureLabels || ['Prepared By', 'Checked By', 'Approved By'])
      .slice(0, 5)
      .map((s) => clip(s, 60)),
    defaultMarkups: stripUndefinedDeep((settings.defaultMarkups || []).slice(0, 30)),
    defaultQuoteGstRate: nonNeg(settings.defaultQuoteGstRate ?? 18, 100),
    defaultCommercialCostBasis:
      settings.defaultCommercialCostBasis === 'incl_gst' ? 'incl_gst' : 'excl_gst',
    defaultPaymentRequestBasis:
      settings.defaultPaymentRequestBasis === 'excl_gst' ? 'excl_gst' : 'incl_gst',
    lastBackupAt: clip(settings.lastBackupAt || '', 64),
    hasImportedWorkingSheet: true,
    updatedAt: serverTimestamp(),
  };
}

function mapMaterialDoc(id: string, d: Record<string, unknown>): MaterialRecord {
  return {
    id,
    materialCode: String(d.materialCode ?? ''),
    name: String(d.name ?? ''),
    specification: String(d.specification ?? ''),
    category: String(d.category ?? 'General Fit-Out'),
    unit: String(d.unit ?? 'Nos'),
    baseRate: Number(d.baseRate) || 0,
    gstPercent: Number(d.gstPercent) || 0,
    supplier: String(d.supplier ?? ''),
    brand: String(d.brand ?? ''),
    remarks: String(d.remarks ?? ''),
    customFields: (d.customFields as Record<string, string | number>) || {},
    rateHistory: Array.isArray(d.rateHistory) ? (d.rateHistory as MaterialRecord['rateHistory']) : [],
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

function mapLabourDoc(id: string, d: Record<string, unknown>): LabourRecord {
  return {
    id,
    labourCode: String(d.labourCode ?? ''),
    description: String(d.description ?? ''),
    trade: String(d.trade ?? 'General Helper'),
    unit: String(d.unit ?? 'Sft'),
    baseRate: Number(d.baseRate) || 0,
    productivity: Number(d.productivity) || 0,
    rateBasis: (d.rateBasis as LabourRecord['rateBasis']) ?? 'Per Unit',
    contractor: String(d.contractor ?? ''),
    remarks: String(d.remarks ?? ''),
    customFields: (d.customFields as Record<string, string | number>) || {},
    rateHistory: Array.isArray(d.rateHistory) ? (d.rateHistory as LabourRecord['rateHistory']) : [],
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

function mapAnalysisDoc(id: string, d: Record<string, unknown>): RateAnalysisRecord {
  return {
    id,
    analysisCode: String(d.analysisCode ?? ''),
    itemDescription: String(d.itemDescription ?? ''),
    specification: String(d.specification ?? ''),
    projectName: String(d.projectName ?? ''),
    projectLocation: String(d.projectLocation ?? ''),
    unit: String(d.unit ?? 'Sft'),
    analysisQuantity: Number(d.analysisQuantity) || 1,
    analysisDate: String(d.analysisDate ?? ''),
    revisionNumber: String(d.revisionNumber ?? 'R0'),
    preparedBy: String(d.preparedBy ?? ''),
    status: (d.status as RateAnalysisRecord['status']) ?? 'Draft',
    remarks: String(d.remarks ?? ''),
    rows: Array.isArray(d.rows) ? (d.rows as RateAnalysisRecord['rows']) : [],
    markups: Array.isArray(d.markups) ? (d.markups as RateAnalysisRecord['markups']) : [],
    revisions: Array.isArray(d.revisions) ? (d.revisions as RateAnalysisRecord['revisions']) : [],
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

function mapQuoteDoc(id: string, d: Record<string, unknown>): QuoteRecord {
  const validStatus = ['Won', 'BOQ Pending', 'Under Negotiation', 'Dropped'];
  const validBoqType = ['Pakka', 'Google Sheet', 'Client Provided BOQ'];
  return {
    id,
    quoteId: String(d.quoteId ?? ''),
    firmName: String(d.firmName ?? ''),
    projectName: String(d.projectName ?? ''),
    boqVersion: String(d.boqVersion ?? 'V1'),
    revisionGroupId: String(d.revisionGroupId ?? id),
    parentQuoteId: typeof d.parentQuoteId === 'string' && d.parentQuoteId ? d.parentQuoteId : undefined,
    dateSubmitted: String(d.dateSubmitted ?? ''),
    dateDrawingReceived: String(d.dateDrawingReceived ?? ''),
    status: validStatus.includes(String(d.status)) ? (d.status as QuoteRecord['status']) : 'BOQ Pending',
    boqType: validBoqType.includes(String(d.boqType)) ? (d.boqType as QuoteRecord['boqType']) : 'Pakka',
    boqValue: Number(d.boqValue) || 0,
    designFee: Number(d.designFee) || 0,
    pmcFee: Number(d.pmcFee) || 0,
    gstRate: Number(d.gstRate) || 0,
    gstAmount: Number(d.gstAmount) || 0,
    totalValue: Number(d.totalValue) || 0,
    remarks: String(d.remarks ?? ''),
    archived: Boolean(d.archived),
    linkedAnalysisIds: Array.isArray(d.linkedAnalysisIds)
      ? d.linkedAnalysisIds.map((x) => String(x))
      : [],
    customFields: sanitizeQuoteCustomMap(d.customFields),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

function mapSettingsPartial(d: Record<string, unknown>): Partial<AppSettings> {
  return {
    companyName: (d.companyName as string) ?? DEFAULT_SETTINGS.companyName,
    companyAddress: (d.companyAddress as string) ?? '',
    defaultPreparedBy: (d.defaultPreparedBy as string) ?? DEFAULT_SETTINGS.defaultPreparedBy,
    defaultReportTitle: (d.defaultReportTitle as string) ?? DEFAULT_SETTINGS.defaultReportTitle,
    currencyCode: (d.currencyCode as string) ?? DEFAULT_SETTINGS.currencyCode,
    currencySymbol: (d.currencySymbol as string) ?? DEFAULT_SETTINGS.currencySymbol,
    decimalPrecision: typeof d.decimalPrecision === 'number' ? d.decimalPrecision : 2,
    includeSignatureBlock:
      typeof d.includeSignatureBlock === 'boolean' ? d.includeSignatureBlock : true,
    signatureLabels:
      Array.isArray(d.signatureLabels) && d.signatureLabels.length === 3
        ? (d.signatureLabels as [string, string, string])
        : DEFAULT_SETTINGS.signatureLabels,
    defaultMarkups: Array.isArray(d.defaultMarkups)
      ? (d.defaultMarkups as AppSettings['defaultMarkups'])
      : DEFAULT_SETTINGS.defaultMarkups,
    defaultQuoteGstRate:
      typeof d.defaultQuoteGstRate === 'number' && Number.isFinite(d.defaultQuoteGstRate)
        ? d.defaultQuoteGstRate
        : 18,
    defaultCommercialCostBasis:
      d.defaultCommercialCostBasis === 'incl_gst' ? 'incl_gst' : 'excl_gst',
    defaultPaymentRequestBasis:
      d.defaultPaymentRequestBasis === 'excl_gst' ? 'excl_gst' : 'incl_gst',
    lastBackupAt: (d.lastBackupAt as string) || undefined,
  };
}

function finiteNum(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function mapCommercialProjectDoc(id: string, d: Record<string, unknown>): CommercialProject {
  const validStatus = ['Active', 'On Hold', 'Completed', 'Closed'];
  const override = d.costBasisOverride;
  return {
    id,
    projectCode: String(d.projectCode ?? ''),
    projectName: String(d.projectName ?? ''),
    clientName: String(d.clientName ?? ''),
    location: String(d.location ?? ''),
    projectManager: String(d.projectManager ?? ''),
    awardedValue: nonNeg(d.awardedValue),
    approvedVariationValue: finiteNum(d.approvedVariationValue),
    targetBudget: nonNeg(d.targetBudget),
    startDate: String(d.startDate ?? ''),
    expectedCompletionDate: String(d.expectedCompletionDate ?? ''),
    status: validStatus.includes(String(d.status))
      ? (d.status as CommercialProject['status'])
      : 'Active',
    costBasisOverride:
      override === 'excl_gst' || override === 'incl_gst' ? override : undefined,
    remarks: String(d.remarks ?? ''),
    customFields: sanitizeQuoteCustomMap(d.customFields),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

function mapPurchaseOrderDoc(id: string, d: Record<string, unknown>): PurchaseOrder {
  const validStatus = ['Open', 'Partially Paid', 'Fully Paid', 'Closed', 'Cancelled'];
  return {
    id,
    poNumber: String(d.poNumber ?? ''),
    poDate: String(d.poDate ?? ''),
    projectId: String(d.projectId ?? ''),
    vendorName: String(d.vendorName ?? ''),
    vendorContact: String(d.vendorContact ?? ''),
    description: String(d.description ?? ''),
    valueBeforeGst: nonNeg(d.valueBeforeGst),
    gstRate: nonNeg(d.gstRate, 100),
    gstAmount: nonNeg(d.gstAmount),
    totalValueInclGst: nonNeg(d.totalValueInclGst),
    adjustmentAmount: finiteNum(d.adjustmentAmount),
    requiredPaymentDate: String(d.requiredPaymentDate ?? ''),
    status: validStatus.includes(String(d.status))
      ? (d.status as PurchaseOrder['status'])
      : 'Open',
    remarks: String(d.remarks ?? ''),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

function mapPaymentDoc(id: string, d: Record<string, unknown>): PaymentRecord {
  const validCat = ['Material', 'Labour', 'Subcontract', 'Transport', 'Site Expense', 'Other'];
  const validMethod = ['Bank Transfer', 'NEFT', 'RTGS', 'IMPS', 'Cheque', 'Cash', 'Other'];
  const validStatus = ['Draft', 'Posted', 'Reversed'];
  return {
    id,
    paymentRef: String(d.paymentRef ?? ''),
    paymentDate: String(d.paymentDate ?? ''),
    projectId: String(d.projectId ?? ''),
    vendorName: String(d.vendorName ?? ''),
    description: String(d.description ?? ''),
    category: validCat.includes(String(d.category))
      ? (d.category as PaymentRecord['category'])
      : 'Material',
    amount: finiteNum(d.amount),
    method: validMethod.includes(String(d.method))
      ? (d.method as PaymentRecord['method'])
      : 'Bank Transfer',
    transactionRef: String(d.transactionRef ?? ''),
    status: validStatus.includes(String(d.status))
      ? (d.status as PaymentRecord['status'])
      : 'Draft',
    reversesPaymentId:
      typeof d.reversesPaymentId === 'string' && d.reversesPaymentId
        ? d.reversesPaymentId
        : undefined,
    allocations: Array.isArray(d.allocations)
      ? d.allocations
          .filter((a) => a && typeof a === 'object')
          .map((a) => ({
            poId: String((a as { poId?: unknown }).poId ?? ''),
            amount: finiteNum((a as { amount?: unknown }).amount),
          }))
      : [],
    allowOverAllocation: Boolean(d.allowOverAllocation),
    remarks: String(d.remarks ?? ''),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

function mapOtherCostDoc(id: string, d: Record<string, unknown>): OtherProjectCost {
  const validCat = ['Labour', 'Transport', 'Equipment', 'Site Expenses', 'Design', 'Subcontract', 'Other'];
  const validEntry = ['Project Cost', 'Payment Only', 'Informational'];
  return {
    id,
    costRef: String(d.costRef ?? ''),
    costDate: String(d.costDate ?? ''),
    projectId: String(d.projectId ?? ''),
    category: validCat.includes(String(d.category))
      ? (d.category as OtherProjectCost['category'])
      : 'Site Expenses',
    description: String(d.description ?? ''),
    vendorName: String(d.vendorName ?? ''),
    paidBy: typeof d.paidBy === 'string' && d.paidBy ? d.paidBy : undefined,
    amountBeforeGst: nonNeg(d.amountBeforeGst),
    gstAmount: nonNeg(d.gstAmount),
    totalAmount: nonNeg(d.totalAmount),
    includeInMargin: Boolean(d.includeInMargin),
    entryType: validEntry.includes(String(d.entryType))
      ? (d.entryType as OtherProjectCost['entryType'])
      : 'Project Cost',
    linkedPoId:
      typeof d.linkedPoId === 'string' && d.linkedPoId ? d.linkedPoId : undefined,
    remarks: String(d.remarks ?? ''),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

function mapPettyCashDoc(id: string, d: Record<string, unknown>): PettyCashEntry {
  const validType: Array<PettyCashEntry['entryType']> = ['Received', 'Returned', 'Adjustment'];
  const validMethod: Array<PettyCashEntry['method']> = [
    'Bank Transfer',
    'NEFT',
    'RTGS',
    'IMPS',
    'Cheque',
    'Cash',
    'Other',
  ];
  const rawAmt = typeof d.amount === 'number' && Number.isFinite(d.amount) ? d.amount : 0;
  return {
    id,
    entryRef: String(d.entryRef ?? ''),
    entryDate: String(d.entryDate ?? ''),
    holderName: String(d.holderName ?? ''),
    entryType: validType.includes(String(d.entryType) as PettyCashEntry['entryType'])
      ? (d.entryType as PettyCashEntry['entryType'])
      : 'Received',
    amount: rawAmt,
    projectId: typeof d.projectId === 'string' && d.projectId ? d.projectId : undefined,
    method: validMethod.includes(String(d.method) as PettyCashEntry['method'])
      ? (d.method as PettyCashEntry['method'])
      : 'Cash',
    referenceRef: String(d.referenceRef ?? ''),
    description: String(d.description ?? ''),
    remarks: String(d.remarks ?? ''),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

function mapPaymentRequestDoc(id: string, d: Record<string, unknown>): PaymentRequestRecord {
  const validPriority = ['Normal', 'Urgent'];
  const validMethod = ['Bank Transfer', 'NEFT', 'RTGS', 'IMPS', 'Cheque', 'Other'];
  const validStatus = ['Draft', 'Submitted', 'Approved', 'Rejected', 'Paid', 'Cancelled'];
  return {
    id,
    requestNumber: String(d.requestNumber ?? ''),
    requestDate: String(d.requestDate ?? ''),
    projectId: String(d.projectId ?? ''),
    clientName: String(d.clientName ?? ''),
    vendorName: String(d.vendorName ?? ''),
    vendorContact: String(d.vendorContact ?? ''),
    requestedBy: String(d.requestedBy ?? ''),
    requiredPaymentDate: String(d.requiredPaymentDate ?? ''),
    priority: validPriority.includes(String(d.priority))
      ? (d.priority as PaymentRequestRecord['priority'])
      : 'Normal',
    paymentMethod: validMethod.includes(String(d.paymentMethod))
      ? (d.paymentMethod as PaymentRequestRecord['paymentMethod'])
      : 'Bank Transfer',
    bankDetails: String(d.bankDetails ?? ''),
    purpose: String(d.purpose ?? ''),
    remarks: String(d.remarks ?? ''),
    preparedBy: String(d.preparedBy ?? ''),
    checkedBy: String(d.checkedBy ?? ''),
    approvedBy: String(d.approvedBy ?? ''),
    status: validStatus.includes(String(d.status))
      ? (d.status as PaymentRequestRecord['status'])
      : 'Draft',
    isAdvance: Boolean(d.isAdvance),
    advanceAmount: nonNeg(d.advanceAmount),
    gstBasis: d.gstBasis === 'excl_gst' ? 'excl_gst' : 'incl_gst',
    lines: Array.isArray(d.lines) ? (d.lines as PaymentRequestRecord['lines']) : [],
    totalPoValueSnapshot: finiteNum(d.totalPoValueSnapshot),
    totalPreviousPaymentsSnapshot: finiteNum(d.totalPreviousPaymentsSnapshot),
    totalOutstandingBeforeSnapshot: finiteNum(d.totalOutstandingBeforeSnapshot),
    totalPriorPendingSnapshot: finiteNum(d.totalPriorPendingSnapshot),
    totalRequestedAmount: nonNeg(d.totalRequestedAmount),
    totalProjectedAfterSnapshot: finiteNum(d.totalProjectedAfterSnapshot),
    overOutstandingConfirmed: Boolean(d.overOutstandingConfirmed),
    history: Array.isArray(d.history) ? (d.history as PaymentRequestRecord['history']) : [],
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

function sanitizeObjectList(list: unknown, maxLen: number): Array<Record<string, unknown>> {
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    .slice(0, maxLen)
    .map((item) => stripUndefinedDeep(item));
}

function buildMaterialPayload(
  ownerId: string,
  mat: MaterialRecord,
  isCreate: boolean,
  existingCreatedAt?: Timestamp
) {
  const id = safeId(mat.id);
  return {
    ownerId,
    id,
    materialCode: clip(mat.materialCode, 64),
    name: clip((mat.name || '').trim() || 'Unnamed Material', 240),
    specification: clip(mat.specification, 1200),
    category: clip(mat.category, 120),
    unit: clip((mat.unit || '').trim() || 'Nos', 32),
    baseRate: nonNeg(mat.baseRate),
    gstPercent: nonNeg(mat.gstPercent, 100),
    supplier: clip(mat.supplier, 160),
    brand: clip(mat.brand, 120),
    remarks: clip(mat.remarks, 600),
    customFields: sanitizeMap(mat.customFields),
    rateHistory: sanitizeObjectList(mat.rateHistory, 100),
    createdAt: isCreate || !existingCreatedAt ? serverTimestamp() : existingCreatedAt,
    updatedAt: serverTimestamp(),
  };
}

function buildLabourPayload(
  ownerId: string,
  lab: LabourRecord,
  isCreate: boolean,
  existingCreatedAt?: Timestamp
) {
  const id = safeId(lab.id);
  const validBasis = ['Per Hour', 'Per Day', 'Per Unit', 'Per Shift', 'Lump Sum'];
  return {
    ownerId,
    id,
    labourCode: clip(lab.labourCode, 64),
    description: clip(lab.description || 'Unnamed Labour', 300),
    trade: clip(lab.trade, 120),
    unit: clip(lab.unit || 'Sft', 32),
    baseRate: nonNeg(lab.baseRate),
    productivity: nonNeg(lab.productivity),
    rateBasis: validBasis.includes(lab.rateBasis) ? lab.rateBasis : 'Per Unit',
    contractor: clip(lab.contractor, 160),
    remarks: clip(lab.remarks, 600),
    customFields: sanitizeMap(lab.customFields),
    rateHistory: stripUndefinedDeep((lab.rateHistory || []).slice(0, 100)),
    createdAt: isCreate || !existingCreatedAt ? serverTimestamp() : existingCreatedAt,
    updatedAt: serverTimestamp(),
  };
}

function buildAnalysisPayload(
  ownerId: string,
  ra: RateAnalysisRecord,
  isCreate: boolean,
  existingCreatedAt?: Timestamp
) {
  const id = safeId(ra.id);
  const validStatus = ['Draft', 'Completed', 'Archived'];
  return {
    ownerId,
    id,
    analysisCode: clip(ra.analysisCode, 64),
    itemDescription: clip(ra.itemDescription, 400),
    specification: clip(ra.specification, 2000),
    projectName: clip(ra.projectName, 200),
    projectLocation: clip(ra.projectLocation, 160),
    unit: clip(ra.unit || 'Sft', 32),
    analysisQuantity: nonNeg(ra.analysisQuantity),
    analysisDate: clip(ra.analysisDate, 32),
    revisionNumber: clip(ra.revisionNumber || 'R0', 24),
    preparedBy: clip(ra.preparedBy, 120),
    status: validStatus.includes(ra.status) ? ra.status : 'Draft',
    remarks: clip(ra.remarks, 1000),
    rows: (ra.rows || []).slice(0, 200).map((r) =>
      stripUndefinedDeep({
        ...r,
        customFields: sanitizeMap(r.customFields),
      })
    ),
    markups: stripUndefinedDeep((ra.markups || []).slice(0, 40)),
    revisions: stripUndefinedDeep((ra.revisions || []).slice(0, 50)),
    createdAt: isCreate || !existingCreatedAt ? serverTimestamp() : existingCreatedAt,
    updatedAt: serverTimestamp(),
  };
}

function buildQuotePayload(
  ownerId: string,
  q: QuoteRecord,
  isCreate: boolean,
  existingCreatedAt?: Timestamp
) {
  const id = safeId(q.id);
  const validStatus = ['Won', 'BOQ Pending', 'Under Negotiation', 'Dropped'];
  const validBoqType = ['Pakka', 'Google Sheet', 'Client Provided BOQ'];
  const base: Record<string, unknown> = {
    ownerId,
    id,
    quoteId: clip(q.quoteId || id, 64),
    firmName: clip(q.firmName, 200),
    projectName: clip(q.projectName, 240),
    boqVersion: clip(q.boqVersion || 'V1', 32),
    revisionGroupId: safeId(q.revisionGroupId || id),
    parentQuoteId: q.parentQuoteId ? safeId(q.parentQuoteId) : '',
    dateSubmitted: clip(q.dateSubmitted, 32),
    dateDrawingReceived: clip(q.dateDrawingReceived, 32),
    status: validStatus.includes(q.status) ? q.status : 'BOQ Pending',
    boqType: validBoqType.includes(q.boqType) ? q.boqType : 'Pakka',
    boqValue: nonNeg(q.boqValue),
    designFee: nonNeg(q.designFee),
    pmcFee: nonNeg(q.pmcFee),
    gstRate: nonNeg(q.gstRate, 100),
    gstAmount: nonNeg(q.gstAmount),
    totalValue: nonNeg(q.totalValue),
    remarks: clip(q.remarks, 2000),
    archived: Boolean(q.archived),
    linkedAnalysisIds: Array.from(new Set((q.linkedAnalysisIds || []).map((x) => safeId(x)))).slice(0, 100),
    customFields: sanitizeQuoteCustomMap(q.customFields),
    createdAt: isCreate || !existingCreatedAt ? serverTimestamp() : existingCreatedAt,
    updatedAt: serverTimestamp(),
  };
  return base;
}

function buildCommercialProjectPayload(
  ownerId: string,
  p: CommercialProject,
  isCreate: boolean,
  existingCreatedAt?: Timestamp
) {
  const id = safeId(p.id);
  const validStatus = ['Active', 'On Hold', 'Completed', 'Closed'];
  return {
    ownerId,
    id,
    projectCode: clip(p.projectCode || id, 64),
    projectName: clip(p.projectName, 240),
    clientName: clip(p.clientName, 200),
    location: clip(p.location, 200),
    projectManager: clip(p.projectManager, 120),
    awardedValue: nonNeg(p.awardedValue),
    approvedVariationValue: finiteNum(p.approvedVariationValue),
    targetBudget: nonNeg(p.targetBudget),
    startDate: clip(p.startDate, 32),
    expectedCompletionDate: clip(p.expectedCompletionDate, 32),
    status: validStatus.includes(p.status) ? p.status : 'Active',
    costBasisOverride:
      p.costBasisOverride === 'excl_gst' || p.costBasisOverride === 'incl_gst'
        ? p.costBasisOverride
        : '',
    remarks: clip(p.remarks, 2000),
    customFields: sanitizeQuoteCustomMap(p.customFields),
    createdAt: isCreate || !existingCreatedAt ? serverTimestamp() : existingCreatedAt,
    updatedAt: serverTimestamp(),
  };
}

function buildPurchaseOrderPayload(
  ownerId: string,
  po: PurchaseOrder,
  isCreate: boolean,
  existingCreatedAt?: Timestamp
) {
  const id = safeId(po.id);
  const validStatus = ['Open', 'Partially Paid', 'Fully Paid', 'Closed', 'Cancelled'];
  return {
    ownerId,
    id,
    poNumber: clip(po.poNumber || id, 80),
    poDate: clip(po.poDate, 32),
    projectId: safeId(po.projectId || 'unassigned'),
    vendorName: clip(po.vendorName, 200),
    vendorContact: clip(po.vendorContact || '', 200),
    description: clip(po.description, 1000),
    valueBeforeGst: nonNeg(po.valueBeforeGst),
    gstRate: nonNeg(po.gstRate, 100),
    gstAmount: nonNeg(po.gstAmount),
    totalValueInclGst: nonNeg(po.totalValueInclGst),
    adjustmentAmount: finiteNum(po.adjustmentAmount),
    requiredPaymentDate: clip(po.requiredPaymentDate, 32),
    status: validStatus.includes(po.status) ? po.status : 'Open',
    remarks: clip(po.remarks, 2000),
    createdAt: isCreate || !existingCreatedAt ? serverTimestamp() : existingCreatedAt,
    updatedAt: serverTimestamp(),
  };
}

function buildPaymentPayload(
  ownerId: string,
  pay: PaymentRecord,
  isCreate: boolean,
  existingCreatedAt?: Timestamp
) {
  const id = safeId(pay.id);
  const validCat = ['Material', 'Labour', 'Subcontract', 'Transport', 'Site Expense', 'Other'];
  const validMethod = ['Bank Transfer', 'NEFT', 'RTGS', 'IMPS', 'Cheque', 'Cash', 'Other'];
  const validStatus = ['Draft', 'Posted', 'Reversed'];
  return {
    ownerId,
    id,
    paymentRef: clip(pay.paymentRef || id, 80),
    paymentDate: clip(pay.paymentDate, 32),
    projectId: safeId(pay.projectId || 'unassigned'),
    vendorName: clip(pay.vendorName, 200),
    description: clip(pay.description, 1000),
    category: validCat.includes(pay.category) ? pay.category : 'Material',
    amount: finiteNum(pay.amount),
    method: validMethod.includes(pay.method) ? pay.method : 'Bank Transfer',
    transactionRef: clip(pay.transactionRef, 120),
    status: validStatus.includes(pay.status) ? pay.status : 'Draft',
    reversesPaymentId: pay.reversesPaymentId ? safeId(pay.reversesPaymentId) : '',
    allocations: stripUndefinedDeep(
      (pay.allocations || []).slice(0, 100).map((a) => ({
        poId: safeId(a.poId),
        amount: finiteNum(a.amount),
      }))
    ),
    allowOverAllocation: Boolean(pay.allowOverAllocation),
    remarks: clip(pay.remarks, 2000),
    createdAt: isCreate || !existingCreatedAt ? serverTimestamp() : existingCreatedAt,
    updatedAt: serverTimestamp(),
  };
}

function buildOtherCostPayload(
  ownerId: string,
  cost: OtherProjectCost,
  isCreate: boolean,
  existingCreatedAt?: Timestamp
) {
  const id = safeId(cost.id);
  const validCat = ['Labour', 'Transport', 'Equipment', 'Site Expenses', 'Design', 'Subcontract', 'Other'];
  const validEntry = ['Project Cost', 'Payment Only', 'Informational'];
  return {
    ownerId,
    id,
    costRef: clip(cost.costRef || id, 80),
    costDate: clip(cost.costDate, 32),
    projectId: safeId(cost.projectId || 'unassigned'),
    category: validCat.includes(cost.category) ? cost.category : 'Site Expenses',
    description: clip(cost.description, 1000),
    vendorName: clip(cost.vendorName, 200),
    paidBy: clip(cost.paidBy || '', 120),
    amountBeforeGst: nonNeg(cost.amountBeforeGst),
    gstAmount: nonNeg(cost.gstAmount),
    totalAmount: nonNeg(cost.totalAmount),
    includeInMargin: Boolean(cost.includeInMargin),
    entryType: validEntry.includes(cost.entryType) ? cost.entryType : 'Project Cost',
    linkedPoId: cost.linkedPoId ? safeId(cost.linkedPoId) : '',
    remarks: clip(cost.remarks, 2000),
    createdAt: isCreate || !existingCreatedAt ? serverTimestamp() : existingCreatedAt,
    updatedAt: serverTimestamp(),
  };
}

function buildPettyCashPayload(
  ownerId: string,
  entry: PettyCashEntry,
  isCreate: boolean,
  existingCreatedAt?: Timestamp
) {
  const id = safeId(entry.id);
  const validType: Array<PettyCashEntry['entryType']> = ['Received', 'Returned', 'Adjustment'];
  const validMethod: Array<PettyCashEntry['method']> = [
    'Bank Transfer',
    'NEFT',
    'RTGS',
    'IMPS',
    'Cheque',
    'Cash',
    'Other',
  ];
  const entryType = validType.includes(entry.entryType) ? entry.entryType : 'Received';
  const rawAmt = typeof entry.amount === 'number' && Number.isFinite(entry.amount) ? entry.amount : 0;
  return {
    ownerId,
    id,
    entryRef: clip(entry.entryRef || id, 80),
    entryDate: clip(entry.entryDate, 32),
    holderName: clip((entry.holderName || '').trim() || 'Unspecified', 120),
    entryType,
    amount: entryType === 'Adjustment' ? rawAmt : Math.max(0, rawAmt),
    projectId: entry.projectId ? safeId(entry.projectId) : '',
    method: validMethod.includes(entry.method) ? entry.method : 'Cash',
    referenceRef: clip(entry.referenceRef, 120),
    description: clip(entry.description, 1000),
    remarks: clip(entry.remarks, 2000),
    createdAt: isCreate || !existingCreatedAt ? serverTimestamp() : existingCreatedAt,
    updatedAt: serverTimestamp(),
  };
}

function buildPaymentRequestPayload(
  ownerId: string,
  req: PaymentRequestRecord,
  isCreate: boolean,
  existingCreatedAt?: Timestamp
) {
  const id = safeId(req.id);
  const validPriority = ['Normal', 'Urgent'];
  const validMethod = ['Bank Transfer', 'NEFT', 'RTGS', 'IMPS', 'Cheque', 'Other'];
  const validStatus = ['Draft', 'Submitted', 'Approved', 'Rejected', 'Paid', 'Cancelled'];
  return {
    ownerId,
    id,
    requestNumber: clip(req.requestNumber || id, 80),
    requestDate: clip(req.requestDate, 32),
    projectId: safeId(req.projectId || 'unassigned'),
    clientName: clip(req.clientName, 200),
    vendorName: clip(req.vendorName, 200),
    vendorContact: clip(req.vendorContact, 200),
    requestedBy: clip(req.requestedBy, 120),
    requiredPaymentDate: clip(req.requiredPaymentDate, 32),
    priority: validPriority.includes(req.priority) ? req.priority : 'Normal',
    paymentMethod: validMethod.includes(req.paymentMethod) ? req.paymentMethod : 'Bank Transfer',
    bankDetails: clip(req.bankDetails, 600),
    purpose: clip(req.purpose, 1000),
    remarks: clip(req.remarks, 2000),
    preparedBy: clip(req.preparedBy, 120),
    checkedBy: clip(req.checkedBy, 120),
    approvedBy: clip(req.approvedBy, 120),
    status: validStatus.includes(req.status) ? req.status : 'Draft',
    isAdvance: Boolean(req.isAdvance),
    advanceAmount: nonNeg(req.advanceAmount),
    gstBasis: req.gstBasis === 'excl_gst' ? 'excl_gst' : 'incl_gst',
    lines: stripUndefinedDeep((req.lines || []).slice(0, 100)),
    totalPoValueSnapshot: finiteNum(req.totalPoValueSnapshot),
    totalPreviousPaymentsSnapshot: finiteNum(req.totalPreviousPaymentsSnapshot),
    totalOutstandingBeforeSnapshot: finiteNum(req.totalOutstandingBeforeSnapshot),
    totalPriorPendingSnapshot: finiteNum(req.totalPriorPendingSnapshot),
    totalRequestedAmount: nonNeg(req.totalRequestedAmount),
    totalProjectedAfterSnapshot: finiteNum(req.totalProjectedAfterSnapshot),
    overOutstandingConfirmed: Boolean(req.overOutstandingConfirmed),
    history: stripUndefinedDeep((req.history || []).slice(0, 50)),
    createdAt: isCreate || !existingCreatedAt ? serverTimestamp() : existingCreatedAt,
    updatedAt: serverTimestamp(),
  };
}

function buildCustomColumnPayload(
  ownerId: string,
  col: CustomColumnDefinition,
  isCreate: boolean,
  existingCreatedAt?: Timestamp
) {
  const id = safeId(col.id);
  const base: Record<string, unknown> = {
    ownerId,
    id,
    scope: ['material', 'labour', 'analysis', 'quote', 'project'].includes(col.scope)
      ? col.scope
      : 'material',
    name: clip(col.name || 'Custom Field', 80),
    dataType: ['text', 'number', 'currency', 'percentage', 'date', 'dropdown', 'checkbox'].includes(
      col.dataType
    )
      ? col.dataType
      : 'text',
    createdAt: isCreate || !existingCreatedAt ? serverTimestamp() : existingCreatedAt,
    updatedAt: serverTimestamp(),
  };
  if (col.dropdownOptions && col.dropdownOptions.length > 0) {
    base.dropdownOptions = col.dropdownOptions.slice(0, 50).map((o) => clip(o, 60));
  }
  if (col.calcRule) {
    base.calcRule = col.calcRule;
  }
  return base;
}

export interface CloudListenersCallbacks {
  onWorkspaceMeta: (meta: WorkspaceMeta) => void;
  onSettings: (settings: Partial<AppSettings>) => void;
  onMaterials: (items: MaterialRecord[]) => void;
  onLabour: (items: LabourRecord[]) => void;
  onAnalyses: (items: RateAnalysisRecord[]) => void;
  onQuotes?: (items: QuoteRecord[]) => void;
  onCommercialProjects?: (items: CommercialProject[]) => void;
  onPurchaseOrders?: (items: PurchaseOrder[]) => void;
  onPayments?: (items: PaymentRecord[]) => void;
  onOtherCosts?: (items: OtherProjectCost[]) => void;
  onPaymentRequests?: (items: PaymentRequestRecord[]) => void;
  onPettyCashEntries?: (items: PettyCashEntry[]) => void;
  onCustomColumns: (items: CustomColumnDefinition[]) => void;
  onError: (msg: string) => void;
}

export const firestoreRepository = {
  /**
   * Automatically resolves which shared Firestore workspace the signed-in Google user belongs to.
   * All invited/member workspaces are gathered and chosen deterministically
   * (shared-team-workspace > persisted per-uid choice > most members > oldest;
   * see utils/workspaceChoice) — never docs[0] of an unordered query, which
   * flipped multi-workspace users between datasets. Invited users auto-join
   * the chosen workspace. Falls back to the legacy personal workspace at
   * /workspaces/{uid} (auto-upgrades with memberIds!).
   * Returns null if brand new so the app auto-creates & auto-seeds it without any manual push.
   */
  async resolveActiveWorkspace(uid: string, email: string | null): Promise<WorkspaceMeta | null> {
    const emailLower = (email || '').trim().toLowerCase();
    const storageKey = activeWorkspaceStorageKey(uid);
    let persistedId: string | null = null;
    try {
      persistedId =
        typeof window !== 'undefined' ? window.localStorage.getItem(storageKey) : null;
    } catch {
      persistedId = null;
    }
    let manualId: string | null = null;
    try { manualId = typeof window !== 'undefined' ? window.localStorage.getItem(manualWorkspaceStorageKey(uid)) : null; } catch { manualId = null; }
    const persist = (workspaceId: string) => {
      try {
        if (typeof window !== 'undefined') window.localStorage.setItem(storageKey, workspaceId);
      } catch {
        // Storage unavailable; deterministic choice still applies next load.
      }
    };

    // Gather every workspace this user is invited to or a member of, then
    // choose deterministically (see utils/workspaceChoice). Picking docs[0]
    // from an unordered query flipped users between datasets session to
    // session — counts "dropped" with no data actually deleted.
    type CandidateDoc = { id: string; data: Record<string, unknown>; invited: boolean };
    const docsById = new Map<string, CandidateDoc>();
    const addDoc = (id: string, data: Record<string, unknown>, invited: boolean) => {
      const prev = docsById.get(id);
      if (prev) prev.invited = prev.invited || invited;
      else docsById.set(id, { id, data, invited });
    };
    const qualifies = (data: Record<string, unknown>): boolean => {
      const memberIds = Array.isArray(data.memberIds) ? data.memberIds : [];
      const invitedEmails = Array.isArray(data.invitedEmails)
        ? data.invitedEmails.map((e) => String(e).trim().toLowerCase())
        : [];
      const viewerIds = Array.isArray(data.viewerIds) ? data.viewerIds : [];
      const viewerEmails = Array.isArray(data.viewerEmails) ? data.viewerEmails.map((e) => String(e).trim().toLowerCase()) : [];
      const memberEmailVals = data.memberEmails && typeof data.memberEmails === 'object'
        ? Object.values(data.memberEmails as Record<string, unknown>).map((e) => String(e).trim().toLowerCase()) : [];
      return data.ownerId === uid || memberIds.includes(uid) || viewerIds.includes(uid)
        || (emailLower !== '' && (invitedEmails.includes(emailLower) || viewerEmails.includes(emailLower) || memberEmailVals.includes(emailLower)));
    };

    let lookupFailed = false;
    let sharedLookupFailed = false;
    let inviteDenied = false;
    let sharedAccessNote = '';
    const lookupFailures: string[] = [];
    const isTransientErr = (err: unknown): boolean => {
      const code = String((err as { code?: string })?.code || '').toLowerCase();
      return (
        code.includes('unavailable') ||
        code.includes('deadline-exceeded') ||
        code.includes('resource-exhausted') ||
        code.includes('internal') ||
        code.includes('aborted') ||
        code.includes('cancelled') ||
        code.includes('network')
      );
    };
    const isInvitedInData = (data: Record<string, unknown>): boolean => {
      if (!emailLower) return false;
      const invited = Array.isArray(data.invitedEmails)
        ? data.invitedEmails.map((e) => String(e).trim().toLowerCase())
        : [];
      return invited.includes(emailLower);
    };

    // Always query lowercase email only — inviteTeammate writes lowercase and
    // firestore.rules enforces lowercase email matching. Running mixed-case
    // variants caused permission-denied which falsely aborted lookup.
    if (emailLower) {
      try {
        const invSnap = await getDocs(
          query(collection(db, 'workspaces'), where('invitedEmails', 'array-contains', emailLower), limit(20))
        );
        invSnap.docs.forEach((d) => addDoc(d.id, d.data() as Record<string, unknown>, true));
      } catch (err) {
        const code = String((err as { code?: string })?.code || 'error');
        lookupFailures.push(`invite:${code}`);
        if (code.includes('permission-denied')) inviteDenied = true;
        else if (isTransientErr(err)) lookupFailed = true;
        console.warn('Invite lookup failed:', err);
      }
    }
    try {
      const memSnap = await getDocs(
        query(collection(db, 'workspaces'), where('memberIds', 'array-contains', uid), limit(20))
      );
      memSnap.docs.forEach((d) => addDoc(d.id, d.data() as Record<string, unknown>, false));
    } catch (err) {
      const code = String((err as { code?: string })?.code || 'error');
      lookupFailures.push(`member:${code}`);
      if (isTransientErr(err)) lookupFailed = true;
      console.warn('Member workspace lookup failed:', err);
    }
    // Secondary owner / viewer routes: a transient failure retries when no
    // workspace was found, but permission-denied on an optional route must
    // never block an invited teammate from joining.
    const extraQueries: Array<[string, ReturnType<typeof query>]> = [
      ['owner', query(collection(db, 'workspaces'), where('ownerId', '==', uid), limit(20))],
      ['viewer', query(collection(db, 'workspaces'), where('viewerIds', 'array-contains', uid), limit(20))],
    ];
    if (emailLower) {
      extraQueries.push([
        'viewerEmail',
        query(collection(db, 'workspaces'), where('viewerEmails', 'array-contains', emailLower), limit(20)),
      ]);
    }
    for (const [label, q] of extraQueries) {
      try {
        const snap = await getDocs(q);
        snap.docs.forEach((d) => {
          const data = d.data() as Record<string, unknown>;
          if (qualifies(data)) addDoc(d.id, data, isInvitedInData(data));
        });
      } catch (err) {
        const code = String((err as { code?: string })?.code || 'error');
        lookupFailures.push(`${label}:${code}`);
        if (isTransientErr(err)) lookupFailed = true;
        console.warn(`${label} workspace lookup failed:`, err);
      }
    }
    // The shared workspace must never be missed just because a query page
    // filled up; fetch it directly and include it only if the user qualifies.
    if (!docsById.has(SHARED_TEAM_WORKSPACE_ID)) {
      try {
        const sharedSnap = await getDoc(doc(db, 'workspaces', SHARED_TEAM_WORKSPACE_ID));
        if (sharedSnap.exists()) {
          const data = sharedSnap.data() as Record<string, unknown>;
          if (!qualifies(data)) sharedAccessNote = 'Shared Team Workspace found but this account is not a member/invitee — owner must invite ' + emailLower;
          if (qualifies(data)) {
            addDoc(SHARED_TEAM_WORKSPACE_ID, data, isInvitedInData(data));
          }
        }
      } catch (err) {
        // Permission-denied / not-found = not a member/invitee, safe to ignore.
        // Transient errors (offline/unavailable) trigger retry rather than
        // flipping to a personal workspace.
        const code = String((err as { code?: string })?.code || '');
        if (code.includes('permission-denied')) {
          sharedAccessNote = 'Shared Team Workspace exists but access denied for ' + emailLower + ' — owner must invite this email / deploy firestore.rules';
        } else if (isTransientErr(err)) {
          sharedLookupFailed = true;
          lookupFailures.push(`shared:${code || 'error'}`);
        }
      }
    }

    // Direct-fetch persisted/manual workspace (bypasses list-query static checks
    // and preserves invited flag so joining by Workspace ID auto-joins memberIds).
    for (const directId of [persistedId, manualId]) {
      if (directId && !docsById.has(directId)) {
        try {
          const snap = await getDoc(doc(db, 'workspaces', directId));
          if (snap.exists()) {
            const data = snap.data() as Record<string, unknown>;
            if (qualifies(data)) addDoc(directId, data, isInvitedInData(data));
          }
        } catch (err) {
          const code = String((err as { code?: string })?.code || '');
          if (isTransientErr(err)) {
            lookupFailed = true;
            lookupFailures.push(`direct:${code || 'error'}`);
          } else if (manualId && directId === manualId && code.includes('permission-denied')) {
            sharedAccessNote = `Workspace "${directId}" denied access for ${emailLower || uid}. Ask the owner to verify your exact Google email is invited.`;
          }
        }
      }
    }

    if (
      shouldRetryWorkspaceResolve({
        candidateIds: Array.from(docsById.keys()),
        persistedId,
        lookupFailed,
        sharedLookupFailed,
      })
    ) {
      const detail = lookupFailures.length ? ` (${lookupFailures.join(', ')})` : '';
      const err = new Error(
        `Workspace lookup incomplete${detail} — retrying to avoid switching datasets.`
      ) as Error & { retryable?: boolean };
      err.retryable = true;
      throw err;
    }

    if (docsById.size === 0 && inviteDenied) {
      const err = new Error(
        `Invite lookup denied for ${emailLower || uid} (${lookupFailures.join(', ')}). Ask the workspace owner for their Workspace ID and paste it in Settings → Join Shared Workspace.`
      ) as Error & { retryable?: boolean };
      err.retryable = false;
      throw err;
    }

    if (docsById.size > 0) {
      const candidates: WorkspaceCandidate[] = Array.from(docsById.values()).map((c) => ({
        id: c.id,
        memberCount: Array.isArray(c.data.memberIds) ? c.data.memberIds.length : 1,
        createdAtMs:
          c.data.createdAt instanceof Timestamp
            ? c.data.createdAt.toMillis()
            : typeof c.data.createdAt === 'string'
              ? Date.parse(c.data.createdAt) || null
              : null,
        invited: c.invited,
      }));
      const chosen = chooseWorkspace(candidates, persistedId, manualId);
      if (chosen) {
        const target = docsById.get(chosen.id)!;
        const d = target.data;
        const currentMembers: string[] = Array.isArray(d.memberIds)
          ? [...(d.memberIds as string[])]
          : [d.ownerId as string];
        const invitedEmails: string[] = Array.isArray(d.invitedEmails)
          ? (d.invitedEmails as string[])
          : [];
        const invitedEmailsLower = invitedEmails.map((e) => String(e).trim().toLowerCase());
        const viewerIds: string[] = Array.isArray(d.viewerIds) ? [...(d.viewerIds as string[])] : [];
        const viewerEmails: string[] = Array.isArray(d.viewerEmails)
          ? (d.viewerEmails as string[]).map((e) => String(e).trim().toLowerCase())
          : [];
        const memberEmails: Record<string, string> =
          d.memberEmails && typeof d.memberEmails === 'object'
            ? { ...(d.memberEmails as Record<string, string>) }
            : {};

        // Auto-join the chosen workspace if the user was invited by email.
        const shouldJoin =
          (target.invited || (emailLower !== '' && invitedEmailsLower.includes(emailLower))) &&
          emailLower !== '' &&
          !currentMembers.includes(uid);
        if (shouldJoin) {
          const joinPatch: Record<string, unknown> = {
            memberIds: arrayUnion(uid),
            memberEmails: { ...memberEmails, [uid]: emailLower },
            updatedAt: serverTimestamp(),
          };
          if (viewerEmails.includes(emailLower)) {
            joinPatch.viewerIds = arrayUnion(uid);
            if (!viewerIds.includes(uid)) viewerIds.push(uid);
          }
          try {
            await updateDoc(doc(db, 'workspaces', target.id), joinPatch);
            currentMembers.push(uid);
            memberEmails[uid] = emailLower;
          } catch (joinErr) {
            const code = String((joinErr as { code?: string })?.code || 'error');
            const err = new Error(
              `Found shared workspace (${target.id}), but auto-join failed (${code}). Ensure your Google email is verified and matches the invite (${emailLower}).`
            ) as Error & { retryable?: boolean };
            err.retryable = isTransientErr(joinErr);
            throw err;
          }
        }
        if (d.createdAt instanceof Timestamp) {
          docMetaCache.set(`workspaces/${target.id}`, {
            createdAt: d.createdAt,
            ownerId: d.ownerId as string,
          });
        }
        persist(target.id); // shared/manual choice overwrites stale persisted personal id
        return {
          lookupNote: sharedAccessNote || undefined,
          workspaceId: target.id,
          name: workspaceDisplayName(target.id, d.ownerId as string, uid),
          availableWorkspaces: candidates.map((c) => ({ id: c.id, name: workspaceDisplayName(c.id, (docsById.get(c.id)?.data.ownerId as string) || null, uid), memberCount: c.memberCount, invited: c.invited })),
          ownerId: d.ownerId as string,
          memberIds: currentMembers,
          invitedEmails,
          viewerIds,
          viewerEmails,
          memberEmails,
        };
      }
    }

    // Legacy personal workspace at /workspaces/{uid}, auto-upgraded in place.
    try {
      const legacyRef = doc(db, 'workspaces', uid);
      const legacySnap = await getDoc(legacyRef);
      if (legacySnap.exists()) {
        const d = legacySnap.data();
        const memberIds: string[] = Array.isArray(d.memberIds) ? d.memberIds : [uid];
        const invitedEmails: string[] = Array.isArray(d.invitedEmails) ? d.invitedEmails : [];
        if (d.createdAt instanceof Timestamp) {
          docMetaCache.set(`workspaces/${uid}`, { createdAt: d.createdAt, ownerId: d.ownerId || uid });
        }
        if (!Array.isArray(d.memberIds)) {
          await updateDoc(legacyRef, {
            memberIds: [uid],
            invitedEmails: [],
            updatedAt: serverTimestamp(),
          });
        }
        persist(uid);
        return {
          workspaceId: uid,
          ownerId: d.ownerId || uid,
          memberIds,
          invitedEmails,
          viewerIds: Array.isArray(d.viewerIds) ? d.viewerIds : [],
          viewerEmails: Array.isArray(d.viewerEmails)
            ? d.viewerEmails.map((e: string) => String(e).trim().toLowerCase())
            : [],
          memberEmails:
            d.memberEmails && typeof d.memberEmails === 'object' ? (d.memberEmails as Record<string, string>) : {},
        };
      }
    } catch {
      // No legacy workspace
    }

    return null;
  },

  subscribeWorkspace(workspaceId: string, cb: CloudListenersCallbacks): Unsubscribe[] {
    const unsubs: Unsubscribe[] = [];
    const wsPath = `workspaces/${workspaceId}`;

    unsubs.push(
      onSnapshot(
        doc(db, 'workspaces', workspaceId),
        (snap) => {
          if (!snap.exists()) return;
          const d = snap.data({ serverTimestamps: 'estimate' });
          if (d.createdAt instanceof Timestamp) {
            docMetaCache.set(wsPath, { createdAt: d.createdAt, ownerId: d.ownerId });
          }
          cb.onWorkspaceMeta({
            workspaceId: snap.id,
            name: workspaceDisplayName(snap.id, d.ownerId, auth.currentUser?.uid ?? null),
            ownerId: d.ownerId,
            memberIds: Array.isArray(d.memberIds) ? d.memberIds : [d.ownerId],
            invitedEmails: Array.isArray(d.invitedEmails) ? d.invitedEmails : [],
            viewerIds: Array.isArray(d.viewerIds) ? d.viewerIds : [],
            viewerEmails: Array.isArray(d.viewerEmails)
              ? d.viewerEmails.map((e: string) => String(e).trim().toLowerCase())
              : [],
            memberEmails:
              d.memberEmails && typeof d.memberEmails === 'object' ? (d.memberEmails as Record<string, string>) : {},
          });
          cb.onSettings(mapSettingsPartial(d));
        },
        (error) => {
          cb.onError(error.message);
          handleFirestoreError(error, OperationType.GET, wsPath);
        }
      )
    );

    // Materials (real-time across ALL members in the shared workspace!)
    const matPath = `${wsPath}/materials`;
    unsubs.push(
      onSnapshot(
        query(collection(db, matPath), limit(COLLECTION_LIMITS.materials)),
        (snap) => {
          const items: MaterialRecord[] = snap.docs.map((docSnap) => {
            const d = docSnap.data({ serverTimestamps: 'estimate' });
            if (d.createdAt instanceof Timestamp) {
              docMetaCache.set(`${matPath}/${docSnap.id}`, {
                createdAt: d.createdAt,
                ownerId: d.ownerId,
              });
            }
            return mapMaterialDoc(docSnap.id, d);
          });
          items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          cb.onMaterials(items);
        },
        (error) => {
          cb.onError(error.message);
          handleFirestoreError(error, OperationType.LIST, matPath);
        }
      )
    );

    // Labour
    const labPath = `${wsPath}/labour`;
    unsubs.push(
      onSnapshot(
        query(collection(db, labPath), limit(COLLECTION_LIMITS.labour)),
        (snap) => {
          const items: LabourRecord[] = snap.docs.map((docSnap) => {
            const d = docSnap.data({ serverTimestamps: 'estimate' });
            if (d.createdAt instanceof Timestamp) {
              docMetaCache.set(`${labPath}/${docSnap.id}`, {
                createdAt: d.createdAt,
                ownerId: d.ownerId,
              });
            }
            return mapLabourDoc(docSnap.id, d);
          });
          items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          cb.onLabour(items);
        },
        (error) => {
          cb.onError(error.message);
          handleFirestoreError(error, OperationType.LIST, labPath);
        }
      )
    );

    // Rate Analyses
    const raPath = `${wsPath}/analyses`;
    unsubs.push(
      onSnapshot(
        query(collection(db, raPath), limit(COLLECTION_LIMITS.analyses)),
        (snap) => {
          const items: RateAnalysisRecord[] = snap.docs.map((docSnap) => {
            const d = docSnap.data({ serverTimestamps: 'estimate' });
            if (d.createdAt instanceof Timestamp) {
              docMetaCache.set(`${raPath}/${docSnap.id}`, {
                createdAt: d.createdAt,
                ownerId: d.ownerId,
              });
            }
            return mapAnalysisDoc(docSnap.id, d);
          });
          items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          cb.onAnalyses(items);
        },
        (error) => {
          cb.onError(error.message);
          handleFirestoreError(error, OperationType.LIST, raPath);
        }
      )
    );

    // Custom Columns
    const ccPath = `${wsPath}/customColumns`;
    unsubs.push(
      onSnapshot(
        query(collection(db, ccPath), limit(COLLECTION_LIMITS.customColumns)),
        (snap) => {
          const items: CustomColumnDefinition[] = snap.docs.map((docSnap) => {
            const d = docSnap.data({ serverTimestamps: 'estimate' });
            if (d.createdAt instanceof Timestamp) {
              docMetaCache.set(`${ccPath}/${docSnap.id}`, {
                createdAt: d.createdAt,
                ownerId: d.ownerId,
              });
            }
            return {
              id: docSnap.id,
              scope: d.scope ?? 'material',
              name: d.name ?? '',
              dataType: d.dataType ?? 'text',
              dropdownOptions: Array.isArray(d.dropdownOptions) ? d.dropdownOptions : undefined,
              calcRule: d.calcRule,
              createdAt: tsToIso(d.createdAt),
              updatedAt: tsToIso(d.updatedAt),
            };
          });
          cb.onCustomColumns(items);
        },
        (error) => {
          cb.onError(error.message);
          handleFirestoreError(error, OperationType.LIST, ccPath);
        }
      )
    );

    // Quotes
    if (cb.onQuotes) {
      const qPath = `${wsPath}/quotes`;
      unsubs.push(
        onSnapshot(
          query(collection(db, qPath), limit(COLLECTION_LIMITS.quotes)),
          (snap) => {
            const items: QuoteRecord[] = snap.docs.map((docSnap) => {
              const d = docSnap.data({ serverTimestamps: 'estimate' });
              if (d.createdAt instanceof Timestamp) {
                docMetaCache.set(`${qPath}/${docSnap.id}`, {
                  createdAt: d.createdAt,
                  ownerId: d.ownerId,
                });
              }
              return mapQuoteDoc(docSnap.id, d);
            });
            items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            cb.onQuotes?.(items);
          },
          (error) => {
            console.warn('Quotes listener notice:', error.message);
          }
        )
      );
    }

    // Commercial Projects
    if (cb.onCommercialProjects) {
      const pPath = `${wsPath}/commercialProjects`;
      unsubs.push(
        onSnapshot(
          query(collection(db, pPath), limit(COLLECTION_LIMITS.commercialProjects)),
          (snap) => {
            const items = snap.docs.map((docSnap) => {
              const d = docSnap.data({ serverTimestamps: 'estimate' });
              if (d.createdAt instanceof Timestamp) {
                docMetaCache.set(`${pPath}/${docSnap.id}`, {
                  createdAt: d.createdAt,
                  ownerId: d.ownerId,
                });
              }
              return mapCommercialProjectDoc(docSnap.id, d);
            });
            items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            cb.onCommercialProjects?.(items);
          },
          (error) => console.warn('Commercial projects listener notice:', error.message)
        )
      );
    }

    // Purchase Orders
    if (cb.onPurchaseOrders) {
      const poPath = `${wsPath}/purchaseOrders`;
      unsubs.push(
        onSnapshot(
          query(collection(db, poPath), limit(COLLECTION_LIMITS.purchaseOrders)),
          (snap) => {
            const items = snap.docs.map((docSnap) => {
              const d = docSnap.data({ serverTimestamps: 'estimate' });
              if (d.createdAt instanceof Timestamp) {
                docMetaCache.set(`${poPath}/${docSnap.id}`, {
                  createdAt: d.createdAt,
                  ownerId: d.ownerId,
                });
              }
              return mapPurchaseOrderDoc(docSnap.id, d);
            });
            items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            cb.onPurchaseOrders?.(items);
          },
          (error) => console.warn('Purchase orders listener notice:', error.message)
        )
      );
    }

    // Payments
    if (cb.onPayments) {
      const payPath = `${wsPath}/payments`;
      unsubs.push(
        onSnapshot(
          query(collection(db, payPath), limit(COLLECTION_LIMITS.payments)),
          (snap) => {
            const items = snap.docs.map((docSnap) => {
              const d = docSnap.data({ serverTimestamps: 'estimate' });
              if (d.createdAt instanceof Timestamp) {
                docMetaCache.set(`${payPath}/${docSnap.id}`, {
                  createdAt: d.createdAt,
                  ownerId: d.ownerId,
                });
              }
              return mapPaymentDoc(docSnap.id, d);
            });
            items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            cb.onPayments?.(items);
          },
          (error) => console.warn('Payments listener notice:', error.message)
        )
      );
    }

    // Other Project Costs
    if (cb.onOtherCosts) {
      const ocPath = `${wsPath}/otherCosts`;
      unsubs.push(
        onSnapshot(
          query(collection(db, ocPath), limit(COLLECTION_LIMITS.otherCosts)),
          (snap) => {
            const items = snap.docs.map((docSnap) => {
              const d = docSnap.data({ serverTimestamps: 'estimate' });
              if (d.createdAt instanceof Timestamp) {
                docMetaCache.set(`${ocPath}/${docSnap.id}`, {
                  createdAt: d.createdAt,
                  ownerId: d.ownerId,
                });
              }
              return mapOtherCostDoc(docSnap.id, d);
            });
            items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            cb.onOtherCosts?.(items);
          },
          (error) => console.warn('Other costs listener notice:', error.message)
        )
      );
    }

    // Payment Requests
    if (cb.onPaymentRequests) {
      const prPath = `${wsPath}/paymentRequests`;
      unsubs.push(
        onSnapshot(
          query(collection(db, prPath), limit(COLLECTION_LIMITS.paymentRequests)),
          (snap) => {
            const items = snap.docs.map((docSnap) => {
              const d = docSnap.data({ serverTimestamps: 'estimate' });
              if (d.createdAt instanceof Timestamp) {
                docMetaCache.set(`${prPath}/${docSnap.id}`, {
                  createdAt: d.createdAt,
                  ownerId: d.ownerId,
                });
              }
              return mapPaymentRequestDoc(docSnap.id, d);
            });
            items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            cb.onPaymentRequests?.(items);
          },
          (error) => console.warn('Payment requests listener notice:', error.message)
        )
      );
    }

    // Petty Cash Entries
    if (cb.onPettyCashEntries) {
      const pcPath = `${wsPath}/pettyCashEntries`;
      unsubs.push(
        onSnapshot(
          query(collection(db, pcPath), limit(COLLECTION_LIMITS.pettyCashEntries)),
          (snap) => {
            const items = snap.docs.map((docSnap) => {
              const d = docSnap.data({ serverTimestamps: 'estimate' });
              if (d.createdAt instanceof Timestamp) {
                docMetaCache.set(`${pcPath}/${docSnap.id}`, {
                  createdAt: d.createdAt,
                  ownerId: d.ownerId,
                });
              }
              return mapPettyCashDoc(docSnap.id, d);
            });
            items.sort((a, b) => (b.entryDate || b.updatedAt).localeCompare(a.entryDate || a.updatedAt));
            cb.onPettyCashEntries?.(items);
          },
          (error) => console.warn('Petty cash listener notice:', error.message)
        )
      );
    }

    return unsubs;
  },

  async inviteTeammate(
    workspaceId: string,
    email: string,
    role: 'editor' | 'viewer' = 'editor'
  ): Promise<void> {
    const clean = email.trim().toLowerCase();
    if (!clean) return;
    const path = `workspaces/${workspaceId}`;
    try {
      const patch: Record<string, unknown> = {
        invitedEmails: arrayUnion(clean),
        updatedAt: serverTimestamp(),
      };
      patch.viewerEmails = role === 'viewer' ? arrayUnion(clean) : arrayRemove(clean);
      await updateDoc(doc(db, 'workspaces', workspaceId), patch);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async removeInvitedEmail(workspaceId: string, email: string): Promise<void> {
    const clean = email.trim().toLowerCase();
    const path = `workspaces/${workspaceId}`;
    try {
      await updateDoc(doc(db, 'workspaces', workspaceId), {
        invitedEmails: arrayRemove(clean),
        viewerEmails: arrayRemove(clean),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async setInvitedRole(
    workspaceId: string,
    email: string,
    role: 'editor' | 'viewer'
  ): Promise<void> {
    const clean = email.trim().toLowerCase();
    if (!clean) return;
    const path = `workspaces/${workspaceId}`;
    try {
      await updateDoc(doc(db, 'workspaces', workspaceId), {
        viewerEmails: role === 'viewer' ? arrayUnion(clean) : arrayRemove(clean),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async setMemberRole(
    workspaceId: string,
    memberUid: string,
    role: 'editor' | 'viewer'
  ): Promise<void> {
    if (!memberUid) return;
    const path = `workspaces/${workspaceId}`;
    try {
      await updateDoc(doc(db, 'workspaces', workspaceId), {
        viewerIds: role === 'viewer' ? arrayUnion(memberUid) : arrayRemove(memberUid),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async saveSettings(
    workspaceId: string,
    actorUid: string,
    wsMeta: WorkspaceMeta | null,
    settings: AppSettings,
    baseSettings?: AppSettings | null
  ): Promise<AppSettings> {
    const path = `workspaces/${workspaceId}`;
    try {
      const ref = doc(db, 'workspaces', workspaceId);
      try {
        return await runTransaction(db, async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists()) {
            const ownerId = wsMeta?.ownerId || actorUid;
            const memberIds = wsMeta?.memberIds?.length ? wsMeta.memberIds : [ownerId];
            const invitedEmails = wsMeta?.invitedEmails || [];
            tx.set(
              ref,
              buildWorkspacePayload(
                ownerId,
                memberIds,
                invitedEmails,
                settings,
                true,
                undefined,
                wsMeta
              )
            );
            return settings;
          }
          const d = snap.data();
          const remoteSettings: AppSettings = {
            ...DEFAULT_SETTINGS,
            ...mapSettingsPartial(d),
            companyLogoDataUrl: settings.companyLogoDataUrl,
            hasSeededSampleData: settings.hasSeededSampleData,
          };
          const merged = mergeSettings(baseSettings, settings, remoteSettings);
          // Only write mutable settings keys so concurrent memberIds/invitedEmails edits are never overwritten
          tx.update(ref, buildMutableSettingsPayload(merged));
          return merged;
        });
      } catch (txErr) {
        if (isUnavailableError(txErr)) {
          await updateDoc(ref, buildMutableSettingsPayload(settings));
          return settings;
        }
        throw txErr;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async saveMaterial(workspaceId: string, actorUid: string, mat: MaterialRecord): Promise<void> {
    await this.saveMaterialMerged(workspaceId, actorUid, null, mat);
  },

  async saveMaterialMerged(
    workspaceId: string,
    actorUid: string,
    base: MaterialRecord | null | undefined,
    mat: MaterialRecord
  ): Promise<MaterialRecord> {
    const id = safeId(mat.id);
    const path = `workspaces/${workspaceId}/materials/${id}`;
    try {
      const ref = doc(db, path);
      try {
        return await runTransaction(db, async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists()) {
            const payload = buildMaterialPayload(actorUid, mat, true);
            tx.set(ref, payload);
            return { ...mat, id };
          }
          const d = snap.data({ serverTimestamps: 'estimate' });
          const ownerId = typeof d.ownerId === 'string' && d.ownerId ? d.ownerId : actorUid;
          const createdAt = d.createdAt instanceof Timestamp ? (d.createdAt as Timestamp) : undefined;
          if (createdAt) docMetaCache.set(path, { createdAt, ownerId });
          const remote = mapMaterialDoc(id, d);
          const merged = mergeMaterialRecord(base, mat, remote);
          const payload = buildMaterialPayload(ownerId, merged, false, createdAt);
          const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
          void _o; void _i; void _c;
          tx.update(ref, mutable);
          return merged;
        });
      } catch (txErr) {
        if (isUnavailableError(txErr)) {
          const cached = docMetaCache.get(path);
          const payload = buildMaterialPayload(cached?.ownerId || actorUid, mat, !cached, cached?.createdAt);
          if (!cached) {
            await setDoc(ref, payload);
          } else {
            const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
            void _o; void _i; void _c;
            await updateDoc(ref, mutable);
          }
          return { ...mat, id };
        }
        throw txErr;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async deleteMaterial(workspaceId: string, id: string): Promise<void> {
    const sid = safeId(id);
    const path = `workspaces/${workspaceId}/materials/${sid}`;
    try {
      await deleteDoc(doc(db, path));
      docMetaCache.delete(path);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async deleteMaterialsBulk(workspaceId: string, ids: string[]): Promise<void> {
    const uniqueIds = Array.from(new Set(ids.map((id) => safeId(id))));
    if (uniqueIds.length === 0) return;
    const wsPath = `workspaces/${workspaceId}`;
    try {
      for (let i = 0; i < uniqueIds.length; i += 400) {
        const chunk = uniqueIds.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((sid) => {
          batch.delete(doc(db, wsPath, 'materials', sid));
        });
        await batch.commit();
        chunk.forEach((sid) => {
          docMetaCache.delete(`${wsPath}/materials/${sid}`);
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${wsPath}/materials`);
    }
  },

  async saveLabour(workspaceId: string, actorUid: string, lab: LabourRecord): Promise<void> {
    await this.saveLabourMerged(workspaceId, actorUid, null, lab);
  },

  async saveLabourMerged(
    workspaceId: string,
    actorUid: string,
    base: LabourRecord | null | undefined,
    lab: LabourRecord
  ): Promise<LabourRecord> {
    const id = safeId(lab.id);
    const path = `workspaces/${workspaceId}/labour/${id}`;
    try {
      const ref = doc(db, path);
      try {
        return await runTransaction(db, async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists()) {
            const payload = buildLabourPayload(actorUid, lab, true);
            tx.set(ref, payload);
            return { ...lab, id };
          }
          const d = snap.data({ serverTimestamps: 'estimate' });
          const ownerId = typeof d.ownerId === 'string' && d.ownerId ? d.ownerId : actorUid;
          const createdAt = d.createdAt instanceof Timestamp ? (d.createdAt as Timestamp) : undefined;
          if (createdAt) docMetaCache.set(path, { createdAt, ownerId });
          const remote = mapLabourDoc(id, d);
          const merged = mergeLabourRecord(base, lab, remote);
          const payload = buildLabourPayload(ownerId, merged, false, createdAt);
          const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
          void _o; void _i; void _c;
          tx.update(ref, mutable);
          return merged;
        });
      } catch (txErr) {
        if (isUnavailableError(txErr)) {
          const cached = docMetaCache.get(path);
          const payload = buildLabourPayload(cached?.ownerId || actorUid, lab, !cached, cached?.createdAt);
          if (!cached) {
            await setDoc(ref, payload);
          } else {
            const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
            void _o; void _i; void _c;
            await updateDoc(ref, mutable);
          }
          return { ...lab, id };
        }
        throw txErr;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async deleteLabour(workspaceId: string, id: string): Promise<void> {
    const sid = safeId(id);
    const path = `workspaces/${workspaceId}/labour/${sid}`;
    try {
      await deleteDoc(doc(db, path));
      docMetaCache.delete(path);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async deleteLabourBulk(workspaceId: string, ids: string[]): Promise<void> {
    const uniqueIds = Array.from(new Set(ids.map((id) => safeId(id))));
    if (uniqueIds.length === 0) return;
    const wsPath = `workspaces/${workspaceId}`;
    try {
      for (let i = 0; i < uniqueIds.length; i += 400) {
        const chunk = uniqueIds.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((sid) => {
          batch.delete(doc(db, wsPath, 'labour', sid));
        });
        await batch.commit();
        chunk.forEach((sid) => {
          docMetaCache.delete(`${wsPath}/labour/${sid}`);
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${wsPath}/labour`);
    }
  },

  async saveAnalysis(
    workspaceId: string,
    actorUid: string,
    ra: RateAnalysisRecord
  ): Promise<void> {
    await this.saveAnalysisMerged(workspaceId, actorUid, null, ra);
  },

  async saveAnalysisMerged(
    workspaceId: string,
    actorUid: string,
    base: RateAnalysisRecord | null | undefined,
    ra: RateAnalysisRecord
  ): Promise<RateAnalysisRecord> {
    const id = safeId(ra.id);
    const path = `workspaces/${workspaceId}/analyses/${id}`;
    try {
      const ref = doc(db, path);
      try {
        return await runTransaction(db, async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists()) {
            const payload = buildAnalysisPayload(actorUid, ra, true);
            tx.set(ref, payload);
            return { ...ra, id };
          }
          const d = snap.data({ serverTimestamps: 'estimate' });
          const ownerId = typeof d.ownerId === 'string' && d.ownerId ? d.ownerId : actorUid;
          const createdAt = d.createdAt instanceof Timestamp ? (d.createdAt as Timestamp) : undefined;
          if (createdAt) docMetaCache.set(path, { createdAt, ownerId });
          const remote = mapAnalysisDoc(id, d);
          const merged = mergeRateAnalysis(base, ra, remote);
          const payload = buildAnalysisPayload(ownerId, merged, false, createdAt);
          const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
          void _o; void _i; void _c;
          tx.update(ref, mutable);
          return merged;
        });
      } catch (txErr) {
        if (isUnavailableError(txErr)) {
          const cached = docMetaCache.get(path);
          const payload = buildAnalysisPayload(cached?.ownerId || actorUid, ra, !cached, cached?.createdAt);
          if (!cached) {
            await setDoc(ref, payload);
          } else {
            const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
            void _o; void _i; void _c;
            await updateDoc(ref, mutable);
          }
          return { ...ra, id };
        }
        throw txErr;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async deleteAnalysis(workspaceId: string, id: string): Promise<void> {
    const sid = safeId(id);
    const path = `workspaces/${workspaceId}/analyses/${sid}`;
    try {
      await deleteDoc(doc(db, path));
      docMetaCache.delete(path);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async deleteAnalysesBulk(workspaceId: string, ids: string[]): Promise<void> {
    const uniqueIds = Array.from(new Set(ids.map((id) => safeId(id))));
    if (uniqueIds.length === 0) return;
    const wsPath = `workspaces/${workspaceId}`;
    try {
      for (let i = 0; i < uniqueIds.length; i += 400) {
        const chunk = uniqueIds.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((sid) => {
          batch.delete(doc(db, wsPath, 'analyses', sid));
        });
        await batch.commit();
        chunk.forEach((sid) => {
          docMetaCache.delete(`${wsPath}/analyses/${sid}`);
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${wsPath}/analyses`);
    }
  },

  async saveQuoteMerged(
    workspaceId: string,
    actorUid: string,
    base: QuoteRecord | null | undefined,
    quote: QuoteRecord
  ): Promise<QuoteRecord> {
    const id = safeId(quote.id);
    const path = `workspaces/${workspaceId}/quotes/${id}`;
    try {
      const ref = doc(db, path);
      try {
        return await runTransaction(db, async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists()) {
            const payload = buildQuotePayload(actorUid, quote, true);
            tx.set(ref, payload);
            return { ...quote, id };
          }
          const d = snap.data({ serverTimestamps: 'estimate' });
          const ownerId = typeof d.ownerId === 'string' && d.ownerId ? d.ownerId : actorUid;
          const createdAt = d.createdAt instanceof Timestamp ? (d.createdAt as Timestamp) : undefined;
          if (createdAt) docMetaCache.set(path, { createdAt, ownerId });
          const remote = mapQuoteDoc(id, d);
          const merged = mergeQuoteRecord(base, quote, remote);
          const payload = buildQuotePayload(ownerId, merged, false, createdAt);
          const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
          void _o; void _i; void _c;
          tx.update(ref, mutable);
          return merged;
        });
      } catch (txErr) {
        if (isUnavailableError(txErr)) {
          const cached = docMetaCache.get(path);
          const payload = buildQuotePayload(cached?.ownerId || actorUid, quote, !cached, cached?.createdAt);
          if (!cached) {
            await setDoc(ref, payload);
          } else {
            const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
            void _o; void _i; void _c;
            await updateDoc(ref, mutable);
          }
          return { ...quote, id };
        }
        throw txErr;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async saveQuotesBulk(workspaceId: string, actorUid: string, quotes: QuoteRecord[]): Promise<void> {
    if (quotes.length === 0) return;
    const wsPath = `workspaces/${workspaceId}`;
    try {
      const metas = await Promise.all(
        quotes.map((q) => resolveDocMeta(`${wsPath}/quotes/${safeId(q.id)}`, actorUid))
      );
      for (let i = 0; i < quotes.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = quotes.slice(i, i + 400);
        chunk.forEach((q, offset) => {
          const meta = metas[i + offset];
          const sid = safeId(q.id);
          batch.set(
            doc(db, wsPath, 'quotes', sid),
            buildQuotePayload(meta.ownerId, q, meta.isCreate, meta.createdAt)
          );
        });
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `${wsPath}/quotes`);
    }
  },

  async deleteQuote(workspaceId: string, id: string): Promise<void> {
    const sid = safeId(id);
    const path = `workspaces/${workspaceId}/quotes/${sid}`;
    try {
      await deleteDoc(doc(db, path));
      docMetaCache.delete(path);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async deleteQuotesBulk(workspaceId: string, ids: string[]): Promise<void> {
    const uniqueIds = Array.from(new Set(ids.map((id) => safeId(id))));
    if (uniqueIds.length === 0) return;
    const wsPath = `workspaces/${workspaceId}`;
    try {
      for (let i = 0; i < uniqueIds.length; i += 400) {
        const chunk = uniqueIds.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((sid) => {
          batch.delete(doc(db, wsPath, 'quotes', sid));
        });
        await batch.commit();
        chunk.forEach((sid) => {
          docMetaCache.delete(`${wsPath}/quotes/${sid}`);
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${wsPath}/quotes`);
    }
  },

  async saveCustomColumn(
    workspaceId: string,
    actorUid: string,
    col: CustomColumnDefinition
  ): Promise<void> {
    const id = safeId(col.id);
    const path = `workspaces/${workspaceId}/customColumns/${id}`;
    try {
      const { isCreate, createdAt, ownerId } = await resolveDocMeta(path, actorUid);
      const payload = buildCustomColumnPayload(ownerId, col, isCreate, createdAt);
      if (isCreate) {
        await setDoc(doc(db, path), payload);
      } else {
        const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
        void _o; void _i; void _c;
        await updateDoc(doc(db, path), mutable);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async deleteCustomColumn(workspaceId: string, id: string): Promise<void> {
    const sid = safeId(id);
    const path = `workspaces/${workspaceId}/customColumns/${sid}`;
    try {
      await deleteDoc(doc(db, path));
      docMetaCache.delete(path);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  // --- Commercial Tracker CRUD ---
  async saveCommercialProject(workspaceId: string, actorUid: string, item: CommercialProject): Promise<void> {
    const sid = safeId(item.id);
    const path = `workspaces/${workspaceId}/commercialProjects/${sid}`;
    try {
      const meta = await resolveDocMeta(path, actorUid);
      const payload = buildCommercialProjectPayload(meta.ownerId, item, meta.isCreate, meta.createdAt);
      if (meta.isCreate) await setDoc(doc(db, path), payload);
      else {
        const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
        void _o; void _i; void _c;
        await updateDoc(doc(db, path), mutable);
      }
    } catch (error) {
      console.warn('Commercial project cloud sync notice:', error);
      throw error;
    }
  },

  async saveCommercialProjectsBulk(workspaceId: string, actorUid: string, items: CommercialProject[]): Promise<void> {
    if (items.length === 0) return;
    const wsPath = `workspaces/${workspaceId}`;
    try {
      const metas = await resolveDocMetasChunked(
        items.map((x) => `${wsPath}/commercialProjects/${safeId(x.id)}`),
        actorUid
      );
      for (let i = 0; i < items.length; i += 400) {
        const batch = writeBatch(db);
        items.slice(i, i + 400).forEach((x, offset) => {
          const meta = metas[i + offset];
          batch.set(
            doc(db, wsPath, 'commercialProjects', safeId(x.id)),
            buildCommercialProjectPayload(meta.ownerId, x, meta.isCreate, meta.createdAt)
          );
        });
        await batch.commit();
      }
    } catch (error) {
      console.warn('Commercial projects bulk sync notice:', error);
      throw error;
    }
  },

  async deleteCommercialProject(workspaceId: string, id: string): Promise<void> {
    const sid = safeId(id);
    const path = `workspaces/${workspaceId}/commercialProjects/${sid}`;
    try {
      await deleteDoc(doc(db, path));
      docMetaCache.delete(path);
    } catch (error) {
      console.warn('Commercial project delete notice:', error);
      throw error;
    }
  },

  async deleteCommercialProjectsBulk(workspaceId: string, ids: string[]): Promise<void> {
    try {
      await deleteCollectionIdsBulk(workspaceId, 'commercialProjects', ids);
    } catch (error) {
      console.warn('Commercial projects bulk delete notice:', error);
      throw error;
    }
  },

  async savePurchaseOrder(workspaceId: string, actorUid: string, item: PurchaseOrder): Promise<void> {
    const sid = safeId(item.id);
    const path = `workspaces/${workspaceId}/purchaseOrders/${sid}`;
    try {
      const meta = await resolveDocMeta(path, actorUid);
      const payload = buildPurchaseOrderPayload(meta.ownerId, item, meta.isCreate, meta.createdAt);
      if (meta.isCreate) await setDoc(doc(db, path), payload);
      else {
        const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
        void _o; void _i; void _c;
        await updateDoc(doc(db, path), mutable);
      }
    } catch (error) {
      console.warn('Purchase order cloud sync notice:', error);
      throw error;
    }
  },

  async savePurchaseOrdersBulk(workspaceId: string, actorUid: string, items: PurchaseOrder[]): Promise<void> {
    if (items.length === 0) return;
    const wsPath = `workspaces/${workspaceId}`;
    try {
      const metas = await resolveDocMetasChunked(
        items.map((x) => `${wsPath}/purchaseOrders/${safeId(x.id)}`),
        actorUid
      );
      for (let i = 0; i < items.length; i += 400) {
        const batch = writeBatch(db);
        items.slice(i, i + 400).forEach((x, offset) => {
          const meta = metas[i + offset];
          batch.set(
            doc(db, wsPath, 'purchaseOrders', safeId(x.id)),
            buildPurchaseOrderPayload(meta.ownerId, x, meta.isCreate, meta.createdAt)
          );
        });
        await batch.commit();
      }
    } catch (error) {
      console.warn('Purchase orders bulk sync notice:', error);
      throw error;
    }
  },

  async deletePurchaseOrder(workspaceId: string, id: string): Promise<void> {
    const sid = safeId(id);
    const path = `workspaces/${workspaceId}/purchaseOrders/${sid}`;
    try {
      await deleteDoc(doc(db, path));
      docMetaCache.delete(path);
    } catch (error) {
      console.warn('Purchase order delete notice:', error);
      throw error;
    }
  },

  async deletePurchaseOrdersBulk(workspaceId: string, ids: string[]): Promise<void> {
    try {
      await deleteCollectionIdsBulk(workspaceId, 'purchaseOrders', ids);
    } catch (error) {
      console.warn('Purchase orders bulk delete notice:', error);
      throw error;
    }
  },

  async savePayment(workspaceId: string, actorUid: string, item: PaymentRecord): Promise<void> {
    const sid = safeId(item.id);
    const path = `workspaces/${workspaceId}/payments/${sid}`;
    try {
      const meta = await resolveDocMeta(path, actorUid);
      const payload = buildPaymentPayload(meta.ownerId, item, meta.isCreate, meta.createdAt);
      if (meta.isCreate) await setDoc(doc(db, path), payload);
      else {
        const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
        void _o; void _i; void _c;
        await updateDoc(doc(db, path), mutable);
      }
    } catch (error) {
      console.warn('Payment cloud sync notice:', error);
      throw error;
    }
  },

  async savePaymentsBulk(workspaceId: string, actorUid: string, items: PaymentRecord[]): Promise<void> {
    if (items.length === 0) return;
    const wsPath = `workspaces/${workspaceId}`;
    try {
      const metas = await resolveDocMetasChunked(
        items.map((x) => `${wsPath}/payments/${safeId(x.id)}`),
        actorUid
      );
      for (let i = 0; i < items.length; i += 400) {
        const batch = writeBatch(db);
        items.slice(i, i + 400).forEach((x, offset) => {
          const meta = metas[i + offset];
          batch.set(
            doc(db, wsPath, 'payments', safeId(x.id)),
            buildPaymentPayload(meta.ownerId, x, meta.isCreate, meta.createdAt)
          );
        });
        await batch.commit();
      }
    } catch (error) {
      console.warn('Payments bulk sync notice:', error);
      throw error;
    }
  },

  async deletePayment(workspaceId: string, id: string): Promise<void> {
    const sid = safeId(id);
    const path = `workspaces/${workspaceId}/payments/${sid}`;
    try {
      await deleteDoc(doc(db, path));
      docMetaCache.delete(path);
    } catch (error) {
      console.warn('Payment delete notice:', error);
      throw error;
    }
  },

  async deletePaymentsBulk(workspaceId: string, ids: string[]): Promise<void> {
    try {
      await deleteCollectionIdsBulk(workspaceId, 'payments', ids);
    } catch (error) {
      console.warn('Payments bulk delete notice:', error);
      throw error;
    }
  },

  async saveOtherCost(workspaceId: string, actorUid: string, item: OtherProjectCost): Promise<void> {
    const sid = safeId(item.id);
    const path = `workspaces/${workspaceId}/otherCosts/${sid}`;
    try {
      const meta = await resolveDocMeta(path, actorUid);
      const payload = buildOtherCostPayload(meta.ownerId, item, meta.isCreate, meta.createdAt);
      if (meta.isCreate) await setDoc(doc(db, path), payload);
      else {
        const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
        void _o; void _i; void _c;
        await updateDoc(doc(db, path), mutable);
      }
    } catch (error) {
      console.warn('Other cost cloud sync notice:', error);
      throw error;
    }
  },

  async saveOtherCostsBulk(workspaceId: string, actorUid: string, items: OtherProjectCost[]): Promise<void> {
    if (items.length === 0) return;
    const wsPath = `workspaces/${workspaceId}`;
    try {
      const metas = await resolveDocMetasChunked(
        items.map((x) => `${wsPath}/otherCosts/${safeId(x.id)}`),
        actorUid
      );
      for (let i = 0; i < items.length; i += 400) {
        const batch = writeBatch(db);
        items.slice(i, i + 400).forEach((x, offset) => {
          const meta = metas[i + offset];
          batch.set(
            doc(db, wsPath, 'otherCosts', safeId(x.id)),
            buildOtherCostPayload(meta.ownerId, x, meta.isCreate, meta.createdAt)
          );
        });
        await batch.commit();
      }
    } catch (error) {
      console.warn('Other costs bulk sync notice:', error);
      throw error;
    }
  },

  async deleteOtherCost(workspaceId: string, id: string): Promise<void> {
    const sid = safeId(id);
    const path = `workspaces/${workspaceId}/otherCosts/${sid}`;
    try {
      await deleteDoc(doc(db, path));
      docMetaCache.delete(path);
    } catch (error) {
      console.warn('Other cost delete notice:', error);
      throw error;
    }
  },

  async deleteOtherCostsBulk(workspaceId: string, ids: string[]): Promise<void> {
    try {
      await deleteCollectionIdsBulk(workspaceId, 'otherCosts', ids);
    } catch (error) {
      console.warn('Other costs bulk delete notice:', error);
      throw error;
    }
  },

  async savePaymentRequest(workspaceId: string, actorUid: string, item: PaymentRequestRecord): Promise<void> {
    const sid = safeId(item.id);
    const path = `workspaces/${workspaceId}/paymentRequests/${sid}`;
    try {
      const meta = await resolveDocMeta(path, actorUid);
      const payload = buildPaymentRequestPayload(meta.ownerId, item, meta.isCreate, meta.createdAt);
      if (meta.isCreate) await setDoc(doc(db, path), payload);
      else {
        const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
        void _o; void _i; void _c;
        await updateDoc(doc(db, path), mutable);
      }
    } catch (error) {
      console.warn('Payment request cloud sync notice:', error);
      throw error;
    }
  },

  async savePaymentRequestsBulk(workspaceId: string, actorUid: string, items: PaymentRequestRecord[]): Promise<void> {
    if (items.length === 0) return;
    const wsPath = `workspaces/${workspaceId}`;
    try {
      const metas = await Promise.all(
        items.map((x) => resolveDocMeta(`${wsPath}/paymentRequests/${safeId(x.id)}`, actorUid))
      );
      for (let i = 0; i < items.length; i += 400) {
        const batch = writeBatch(db);
        items.slice(i, i + 400).forEach((x, offset) => {
          const meta = metas[i + offset];
          batch.set(
            doc(db, wsPath, 'paymentRequests', safeId(x.id)),
            buildPaymentRequestPayload(meta.ownerId, x, meta.isCreate, meta.createdAt)
          );
        });
        await batch.commit();
      }
    } catch (error) {
      console.warn('Payment requests bulk sync notice:', error);
      throw error;
    }
  },

  async deletePaymentRequest(workspaceId: string, id: string): Promise<void> {
    const sid = safeId(id);
    const path = `workspaces/${workspaceId}/paymentRequests/${sid}`;
    try {
      await deleteDoc(doc(db, path));
      docMetaCache.delete(path);
    } catch (error) {
      console.warn('Payment request delete notice:', error);
      throw error;
    }
  },

  async savePettyCashEntry(workspaceId: string, actorUid: string, item: PettyCashEntry): Promise<void> {
    const sid = safeId(item.id);
    const path = `workspaces/${workspaceId}/pettyCashEntries/${sid}`;
    try {
      const meta = await resolveDocMeta(path, actorUid);
      const payload = buildPettyCashPayload(meta.ownerId, item, meta.isCreate, meta.createdAt);
      if (meta.isCreate) await setDoc(doc(db, path), payload);
      else {
        const { ownerId: _o, id: _i, createdAt: _c, ...mutable } = payload;
        void _o; void _i; void _c;
        await updateDoc(doc(db, path), mutable);
      }
    } catch (error) {
      console.warn('Petty cash cloud sync notice:', error);
      throw error;
    }
  },

  async savePettyCashEntriesBulk(workspaceId: string, actorUid: string, items: PettyCashEntry[]): Promise<void> {
    if (items.length === 0) return;
    const wsPath = `workspaces/${workspaceId}`;
    try {
      const metas = await resolveDocMetasChunked(
        items.map((x) => `${wsPath}/pettyCashEntries/${safeId(x.id)}`),
        actorUid
      );
      for (let i = 0; i < items.length; i += 400) {
        const batch = writeBatch(db);
        items.slice(i, i + 400).forEach((x, offset) => {
          const meta = metas[i + offset];
          batch.set(
            doc(db, wsPath, 'pettyCashEntries', safeId(x.id)),
            buildPettyCashPayload(meta.ownerId, x, meta.isCreate, meta.createdAt)
          );
        });
        await batch.commit();
      }
    } catch (error) {
      console.warn('Petty cash bulk sync notice:', error);
      throw error;
    }
  },

  async deletePettyCashEntry(workspaceId: string, id: string): Promise<void> {
    const sid = safeId(id);
    const path = `workspaces/${workspaceId}/pettyCashEntries/${sid}`;
    try {
      await deleteDoc(doc(db, path));
      docMetaCache.delete(path);
    } catch (error) {
      console.warn('Petty cash delete notice:', error);
      throw error;
    }
  },

  async deletePettyCashEntriesBulk(workspaceId: string, ids: string[]): Promise<void> {
    try {
      await deleteCollectionIdsBulk(workspaceId, 'pettyCashEntries', ids);
    } catch (error) {
      console.warn('Petty cash bulk delete notice:', error);
      throw error;
    }
  },

  async uploadDatasetBatch(
    workspaceId: string,
    actorUid: string,
    wsMeta: WorkspaceMeta | null,
    payload: {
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
    },
    options?: {
      updateWorkspaceSettings?: boolean;
    }
  ): Promise<void> {
    const wsPath = `workspaces/${workspaceId}`;
    const shouldUpdateWorkspaceSettings = options?.updateWorkspaceSettings !== false;

    // 1. Check whether the parent workspace doc exists WITHOUT silently misclassifying
    //    existing docs as creates on transient read errors.
    let wsExists = false;
    let wsOwnerId = wsMeta?.ownerId || actorUid;
    let wsCreatedAt: Timestamp | undefined;
    const cachedWs = docMetaCache.get(wsPath);
    if (cachedWs?.createdAt && cachedWs.ownerId) {
      wsExists = true;
      wsOwnerId = cachedWs.ownerId;
      wsCreatedAt = cachedWs.createdAt;
    } else {
      try {
        const wsSnap = await getDoc(doc(db, wsPath));
        if (wsSnap.exists()) {
          const d = wsSnap.data();
          wsExists = true;
          wsOwnerId = typeof d.ownerId === 'string' && d.ownerId ? d.ownerId : wsOwnerId;
          if (d.createdAt instanceof Timestamp) {
            wsCreatedAt = d.createdAt;
            docMetaCache.set(wsPath, { createdAt: wsCreatedAt, ownerId: wsOwnerId });
          }
        }
      } catch (readErr) {
        // If wsMeta indicates the workspace already exists, avoid sending a blind create setDoc
        if (wsMeta?.workspaceId === workspaceId && wsMeta.ownerId) {
          wsExists = true;
        } else {
          handleFirestoreError(readErr, OperationType.GET, wsPath);
        }
      }
    }

    const memberIds = wsMeta?.memberIds?.length ? wsMeta.memberIds : [wsOwnerId];
    const invitedEmails = wsMeta?.invitedEmails || [];

    // 2. Always commit a brand-new parent workspace FIRST so Firestore security rules
    //    (which evaluate get(/workspaces/{workspaceId}) against pre-batch state)
    //    see the workspace and memberIds before any subcollection writes run.
    //    When the workspace ALREADY exists, use updateDoc with mutable settings keys only
    //    so RBAC fields (memberIds, invitedEmails, viewerIds, viewerEmails, memberEmails)
    //    and immutable createdAt/ownerId are never wiped or rejected.
    if (!wsExists) {
      try {
        await setDoc(
          doc(db, wsPath),
          buildWorkspacePayload(
            wsOwnerId,
            memberIds,
            invitedEmails,
            payload.settings,
            true,
            undefined,
            wsMeta
          )
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, wsPath);
      }
    } else if (shouldUpdateWorkspaceSettings) {
      try {
        await updateDoc(doc(db, wsPath), buildMutableSettingsPayload(payload.settings));
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, wsPath);
      }
    }

    // 3. Resolve existing metadata for child documents in bounded chunks (40 at a time)
    //    so large datasets (~2,000 rows) never overwhelm Firestore with parallel getDocs.
    const quotesList = payload.quotes || [];
    const projList = payload.commercialProjects || [];
    const poList = payload.purchaseOrders || [];
    const payList = payload.payments || [];
    const ocList = payload.otherCosts || [];
    const prList = payload.paymentRequests || [];
    const pcList = payload.pettyCashEntries || [];

    const resolveChildren = (
      collectionName: string,
      ids: string[]
    ): Promise<Array<{ isCreate: boolean; createdAt?: Timestamp; ownerId: string }>> => {
      if (ids.length === 0) return Promise.resolve([]);
      if (!wsExists) {
        return Promise.resolve(ids.map(() => ({ isCreate: true, ownerId: actorUid })));
      }
      return resolveDocMetasChunked(
        ids.map((id) => `${wsPath}/${collectionName}/${safeId(id)}`),
        actorUid
      );
    };

    const matMeta = await resolveChildren('materials', payload.materials.map((m) => m.id));
    const labMeta = await resolveChildren('labour', payload.labour.map((l) => l.id));
    const raMeta = await resolveChildren('analyses', payload.analyses.map((a) => a.id));
    const qMeta = await resolveChildren('quotes', quotesList.map((q) => q.id));
    const pMeta = await resolveChildren('commercialProjects', projList.map((x) => x.id));
    const poMeta = await resolveChildren('purchaseOrders', poList.map((x) => x.id));
    const payMeta = await resolveChildren('payments', payList.map((x) => x.id));
    const ocMeta = await resolveChildren('otherCosts', ocList.map((x) => x.id));
    const prMeta = await resolveChildren('paymentRequests', prList.map((x) => x.id));
    const pcMeta = await resolveChildren('pettyCashEntries', pcList.map((x) => x.id));
    const ccMeta = await resolveChildren('customColumns', payload.customColumns.map((c) => c.id));

    interface BatchOp {
      collection: string;
      docPath: string;
      isCreate: boolean;
      ref: ReturnType<typeof doc>;
      fullPayload: Record<string, unknown>;
      apply: (batch: ReturnType<typeof writeBatch>) => void;
    }

    const ops: BatchOp[] = [];

    const enqueue = <T extends Record<string, unknown>>(
      collectionName: string,
      rawId: string,
      meta: { isCreate: boolean; createdAt?: Timestamp; ownerId: string },
      fullPayload: T
    ) => {
      const sid = safeId(rawId);
      const docPath = `${wsPath}/${collectionName}/${sid}`;
      const ref = doc(db, wsPath, collectionName, sid);
      ops.push({
        collection: collectionName,
        docPath,
        isCreate: meta.isCreate,
        ref,
        fullPayload,
        apply: (b) => {
          if (meta.isCreate) {
            b.set(ref, fullPayload);
          } else {
            // Strip immutable ownerId, id, and createdAt so update rules always pass
            b.update(ref, stripImmutableFields(fullPayload));
          }
        },
      });
    };

    payload.materials.forEach((m, idx) => {
      const meta = matMeta[idx];
      enqueue('materials', m.id, meta, buildMaterialPayload(meta.ownerId, m, meta.isCreate, meta.createdAt));
    });
    payload.labour.forEach((l, idx) => {
      const meta = labMeta[idx];
      enqueue('labour', l.id, meta, buildLabourPayload(meta.ownerId, l, meta.isCreate, meta.createdAt));
    });
    payload.analyses.forEach((a, idx) => {
      const meta = raMeta[idx];
      enqueue('analyses', a.id, meta, buildAnalysisPayload(meta.ownerId, a, meta.isCreate, meta.createdAt));
    });
    quotesList.forEach((q, idx) => {
      const meta = qMeta[idx];
      enqueue('quotes', q.id, meta, buildQuotePayload(meta.ownerId, q, meta.isCreate, meta.createdAt));
    });
    projList.forEach((x, idx) => {
      const meta = pMeta[idx];
      enqueue(
        'commercialProjects',
        x.id,
        meta,
        buildCommercialProjectPayload(meta.ownerId, x, meta.isCreate, meta.createdAt)
      );
    });
    poList.forEach((x, idx) => {
      const meta = poMeta[idx];
      enqueue(
        'purchaseOrders',
        x.id,
        meta,
        buildPurchaseOrderPayload(meta.ownerId, x, meta.isCreate, meta.createdAt)
      );
    });
    payList.forEach((x, idx) => {
      const meta = payMeta[idx];
      enqueue('payments', x.id, meta, buildPaymentPayload(meta.ownerId, x, meta.isCreate, meta.createdAt));
    });
    ocList.forEach((x, idx) => {
      const meta = ocMeta[idx];
      enqueue('otherCosts', x.id, meta, buildOtherCostPayload(meta.ownerId, x, meta.isCreate, meta.createdAt));
    });
    prList.forEach((x, idx) => {
      const meta = prMeta[idx];
      enqueue(
        'paymentRequests',
        x.id,
        meta,
        buildPaymentRequestPayload(meta.ownerId, x, meta.isCreate, meta.createdAt)
      );
    });
    pcList.forEach((x, idx) => {
      const meta = pcMeta[idx];
      enqueue(
        'pettyCashEntries',
        x.id,
        meta,
        buildPettyCashPayload(meta.ownerId, x, meta.isCreate, meta.createdAt)
      );
    });
    payload.customColumns.forEach((c, idx) => {
      const meta = ccMeta[idx];
      enqueue(
        'customColumns',
        c.id,
        meta,
        buildCustomColumnPayload(meta.ownerId, c, meta.isCreate, meta.createdAt)
      );
    });

    const diagnosePayload = (op: BatchOp): string => {
      const p = op.fullPayload;
      const issues: string[] = [];
      if (op.collection === 'materials') {
        const expected = [
          'ownerId', 'id', 'materialCode', 'name', 'specification',
          'category', 'unit', 'baseRate', 'gstPercent', 'supplier',
          'brand', 'remarks', 'customFields', 'rateHistory',
          'createdAt', 'updatedAt',
        ];
        const keys = Object.keys(p);
        const missing = expected.filter((k) => !keys.includes(k));
        const extra = keys.filter((k) => !expected.includes(k));
        if (missing.length) issues.push(`missingKeys=${missing.join(',')}`);
        if (extra.length) issues.push(`extraKeys=${extra.join(',')}`);
        const strLimits: Array<[string, number, number]> = [
          ['materialCode', 0, 64],
          ['name', 1, 240],
          ['specification', 0, 1200],
          ['category', 0, 120],
          ['unit', 1, 32],
          ['supplier', 0, 160],
          ['brand', 0, 120],
          ['remarks', 0, 600],
        ];
        for (const [k, min, max] of strLimits) {
          const v = p[k];
          if (typeof v !== 'string') issues.push(`${k}:notString(${typeof v})`);
          else if (v.length < min || v.length > max) issues.push(`${k}:len=${v.length}(${min}..${max})`);
        }
        if (typeof p.baseRate !== 'number' || !Number.isFinite(p.baseRate) || p.baseRate < 0) {
          issues.push(`baseRate:${String(p.baseRate)}`);
        }
        if (
          typeof p.gstPercent !== 'number' ||
          !Number.isFinite(p.gstPercent) ||
          p.gstPercent < 0 ||
          p.gstPercent > 100
        ) {
          issues.push(`gstPercent:${String(p.gstPercent)}`);
        }
        if (!p.customFields || typeof p.customFields !== 'object' || Array.isArray(p.customFields)) {
          issues.push(`customFields:${typeof p.customFields}`);
        }
        if (!Array.isArray(p.rateHistory)) {
          issues.push(`rateHistory:${typeof p.rateHistory}`);
        } else if (p.rateHistory.length > 100) {
          issues.push(`rateHistory:len=${p.rateHistory.length}`);
        } else if (
          p.rateHistory.length > 0 &&
          (!p.rateHistory[0] || typeof p.rateHistory[0] !== 'object' || Array.isArray(p.rateHistory[0]))
        ) {
          issues.push(`rateHistory[0]:${typeof p.rateHistory[0]}`);
        }
        if (p.ownerId !== actorUid) issues.push(`ownerIdMismatch=${String(p.ownerId)}!=${actorUid}`);
      }
      return issues.length ? issues.join(';') : 'payloadChecksOk';
    };

    // Helper that heals a single failing op if its create/update classification was stale
    // or pinpoints the exact offending document, workspace state, token claim, and payload check.
    const commitSingleWithHeal = async (op: BatchOp): Promise<void> => {
      try {
        if (op.isCreate) {
          await setDoc(op.ref, op.fullPayload);
        } else {
          await updateDoc(op.ref, stripImmutableFields(op.fullPayload));
        }
      } catch (err) {
        if (isPermissionDeniedError(err)) {
          const diagParts: string[] = [
            `op=${op.isCreate ? 'create' : 'update'}`,
            `ownerId=${String(op.fullPayload.ownerId ?? '')}`,
          ];
          try {
            const liveSnap = await getDoc(op.ref);
            diagParts.push(`liveExists=${liveSnap.exists()}`);
            if (liveSnap.exists()) {
              const d = liveSnap.data();
              const liveOwner = typeof d.ownerId === 'string' ? d.ownerId : '';
              const hasCreatedTs = d.createdAt instanceof Timestamp;
              if (hasCreatedTs) {
                docMetaCache.set(op.docPath, {
                  createdAt: d.createdAt as Timestamp,
                  ownerId: liveOwner || actorUid,
                });
              }
              diagParts.push(`liveOwner=${liveOwner}`, `liveCreatedTs=${hasCreatedTs}`);
              if (op.isCreate) {
                try {
                  await updateDoc(op.ref, stripImmutableFields(op.fullPayload));
                  return;
                } catch (healErr) {
                  diagParts.push(`healErr=${healErr instanceof Error ? healErr.message : String(healErr)}`);
                  diagParts.push(`liveKeys=${Object.keys(d).sort().join(',')}`);
                }
              } else {
                diagParts.push(`liveKeys=${Object.keys(d).sort().join(',')}`);
              }
            }
          } catch (readErr) {
            diagParts.push(`liveReadErr=${readErr instanceof Error ? readErr.message : String(readErr)}`);
          }

          try {
            const wsSnap = await getDoc(doc(db, wsPath));
            diagParts.push(`wsExists=${wsSnap.exists()}`);
            if (wsSnap.exists()) {
              const ws = wsSnap.data();
              const members = Array.isArray(ws.memberIds) ? ws.memberIds : null;
              const viewers = Array.isArray(ws.viewerIds) ? ws.viewerIds : null;
              diagParts.push(
                `wsOwner=${String(ws.ownerId ?? '')}`,
                `wsMembers=${members ? members.length : typeof ws.memberIds}`,
                `inMembers=${members ? members.includes(actorUid) : 'na'}`,
                `inViewers=${viewers ? viewers.includes(actorUid) : 'none'}`
              );
            }
          } catch (wsErr) {
            diagParts.push(`wsReadErr=${wsErr instanceof Error ? wsErr.message : String(wsErr)}`);
          }

          try {
            const tok = await auth.currentUser?.getIdTokenResult();
            diagParts.push(`tokVerified=${String(tok?.claims?.email_verified)}`);
          } catch {
            diagParts.push('tokErr=1');
          }

          diagParts.push(diagnosePayload(op));
          handleFirestoreError(
            err,
            op.isCreate ? OperationType.CREATE : OperationType.UPDATE,
            `${op.docPath} (${diagParts.join(' | ')})`
          );
        }
        handleFirestoreError(err, op.isCreate ? OperationType.CREATE : OperationType.UPDATE, op.docPath);
      }
    };

    const isolateAndCommit = async (slice: BatchOp[]): Promise<void> => {
      if (slice.length === 0) return;
      if (slice.length === 1) {
        await commitSingleWithHeal(slice[0]);
        return;
      }
      const batch = writeBatch(db);
      slice.forEach((op) => op.apply(batch));
      try {
        await batch.commit();
      } catch (err) {
        if (isPermissionDeniedError(err)) {
          const mid = Math.ceil(slice.length / 2);
          await isolateAndCommit(slice.slice(0, mid));
          await isolateAndCommit(slice.slice(mid));
          return;
        }
        const collections = Array.from(new Set(slice.map((op) => op.collection))).join(',');
        handleFirestoreError(err, OperationType.WRITE, `${wsPath}/[${collections}] (${slice.length} docs)`);
      }
    };

    // Start fast (200 docs/batch). If Firestore enforces its 20-get() rule limit on batched writes,
    // a 10-doc probe succeeds and we switch cleanly to 10-doc batches (4 in parallel per wave).
    // If a 10-doc batch also fails with permission-denied, binary-split to isolate/heal the exact doc.
    const SMALL_BATCH_SIZE = 10;
    let effectiveBatchSize = 200;
    let cursor = 0;

    while (cursor < ops.length) {
      if (effectiveBatchSize === SMALL_BATCH_SIZE) {
        const wave: BatchOp[][] = [];
        for (let w = 0; w < 4 && cursor < ops.length; w++) {
          wave.push(ops.slice(cursor, cursor + SMALL_BATCH_SIZE));
          cursor += SMALL_BATCH_SIZE;
        }
        await Promise.all(
          wave.map(async (chunk) => {
            const batch = writeBatch(db);
            chunk.forEach((op) => op.apply(batch));
            try {
              await batch.commit();
            } catch (err) {
              if (isPermissionDeniedError(err)) {
                await isolateAndCommit(chunk);
                return;
              }
              const collections = Array.from(new Set(chunk.map((op) => op.collection))).join(',');
              handleFirestoreError(err, OperationType.WRITE, `${wsPath}/[${collections}] (${chunk.length} docs)`);
            }
          })
        );
        continue;
      }

      const slice = ops.slice(cursor, cursor + effectiveBatchSize);
      const batch = writeBatch(db);
      slice.forEach((op) => op.apply(batch));
      try {
        await batch.commit();
        cursor += slice.length;
      } catch (err) {
        if (!isPermissionDeniedError(err)) {
          const collections = Array.from(new Set(slice.map((op) => op.collection))).join(',');
          handleFirestoreError(err, OperationType.WRITE, `${wsPath}/[${collections}] (${slice.length} docs)`);
        }
        // Probe first 10 docs to distinguish 20-get() batch limit from an invalid document.
        const probeSize = Math.min(SMALL_BATCH_SIZE, slice.length);
        const probeSlice = slice.slice(0, probeSize);
        const probeBatch = writeBatch(db);
        probeSlice.forEach((op) => op.apply(probeBatch));
        try {
          await probeBatch.commit();
          // Probe succeeded! Firestore hit the per-batch rule get() limit -> switch to 10-doc batches.
          effectiveBatchSize = SMALL_BATCH_SIZE;
          cursor += probeSlice.length;
        } catch (probeErr) {
          if (isPermissionDeniedError(probeErr)) {
            await isolateAndCommit(probeSlice);
            cursor += probeSlice.length;
          } else {
            const collections = Array.from(new Set(probeSlice.map((op) => op.collection))).join(',');
            handleFirestoreError(
              probeErr,
              OperationType.WRITE,
              `${wsPath}/[${collections}] (${probeSlice.length} docs)`
            );
          }
        }
      }
    }
  },
};
