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
  CustomColumnDefinition,
  LabourRecord,
  MaterialRecord,
  RateAnalysisRecord,
} from '../types';
import { DEFAULT_SETTINGS } from './database';
import { db, handleFirestoreError, OperationType } from '../firebase/client';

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

export interface WorkspaceMeta {
  workspaceId: string;
  ownerId: string;
  memberIds: string[];
  invitedEmails: string[];
}

// Track existing doc metadata from cloud so updates preserve immutable createdAt & ownerId
interface DocMetaCache {
  createdAt?: Timestamp;
  ownerId?: string;
}
const docMetaCache = new Map<string, DocMetaCache>();

async function resolveDocMeta(
  path: string,
  actorUid: string
): Promise<{ isCreate: boolean; createdAt?: Timestamp; ownerId: string }> {
  const cached = docMetaCache.get(path);
  if (cached?.createdAt && cached.ownerId) {
    return { isCreate: false, createdAt: cached.createdAt, ownerId: cached.ownerId };
  }
  try {
    const snap = await getDoc(doc(db, path));
    if (snap.exists()) {
      const d = snap.data();
      const ts = d.createdAt instanceof Timestamp ? (d.createdAt as Timestamp) : undefined;
      const ownerId = typeof d.ownerId === 'string' && d.ownerId ? d.ownerId : actorUid;
      if (ts) docMetaCache.set(path, { createdAt: ts, ownerId });
      return { isCreate: false, createdAt: ts, ownerId };
    }
  } catch {
    // Treat as create if doc cannot be read yet (security rules still enforce)
  }
  return { isCreate: true, ownerId: actorUid };
}

function buildWorkspacePayload(
  ownerId: string,
  memberIds: string[],
  invitedEmails: string[],
  settings: AppSettings,
  isCreate: boolean,
  existingCreatedAt?: Timestamp
) {
  const uniqueMembers = Array.from(new Set([ownerId, ...memberIds])).slice(0, 50);
  const uniqueInvites = Array.from(
    new Set(invitedEmails.map((e) => e.trim().toLowerCase()).filter(Boolean))
  ).slice(0, 50);

  return {
    ownerId,
    memberIds: uniqueMembers,
    invitedEmails: uniqueInvites,
    companyName: clip(settings.companyName || 'FitOutRate', 160),
    companyAddress: clip(settings.companyAddress || '', 300),
    defaultPreparedBy: clip(settings.defaultPreparedBy || '', 120),
    defaultReportTitle: clip(settings.defaultReportTitle || 'Interior Fit-Out Rate Analysis', 160),
    currencyCode: clip(settings.currencyCode || 'INR', 10),
    currencySymbol: clip(settings.currencySymbol || '₹', 10),
    decimalPrecision: Math.min(6, Math.max(0, Math.round(settings.decimalPrecision || 2))),
    includeSignatureBlock: Boolean(settings.includeSignatureBlock),
    signatureLabels: (settings.signatureLabels || ['Prepared By', 'Checked By', 'Approved By'])
      .slice(0, 5)
      .map((s) => clip(s, 60)),
    defaultMarkups: stripUndefinedDeep((settings.defaultMarkups || []).slice(0, 30)),
    lastBackupAt: clip(settings.lastBackupAt || '', 64),
    hasImportedWorkingSheet: true,
    createdAt: isCreate || !existingCreatedAt ? serverTimestamp() : existingCreatedAt,
    updatedAt: serverTimestamp(),
  };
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
    name: clip(mat.name || 'Unnamed Material', 240),
    specification: clip(mat.specification, 1200),
    category: clip(mat.category, 120),
    unit: clip(mat.unit || 'Nos', 32),
    baseRate: nonNeg(mat.baseRate),
    gstPercent: nonNeg(mat.gstPercent, 100),
    supplier: clip(mat.supplier, 160),
    brand: clip(mat.brand, 120),
    remarks: clip(mat.remarks, 600),
    customFields: sanitizeMap(mat.customFields),
    rateHistory: stripUndefinedDeep((mat.rateHistory || []).slice(0, 100)),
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
    scope: ['material', 'labour', 'analysis'].includes(col.scope) ? col.scope : 'material',
    name: clip(col.name || 'Custom Field', 80),
    dataType: ['text', 'number', 'currency', 'percentage', 'date', 'dropdown'].includes(col.dataType)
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
  onCustomColumns: (items: CustomColumnDefinition[]) => void;
  onError: (msg: string) => void;
}

export const firestoreRepository = {
  /**
   * Automatically resolves which shared Firestore workspace the signed-in Google user belongs to:
   * 1. Any team workspace where their verified email was invited (auto-joins immediately!)
   * 2. Any workspace where their UID is already a member
   * 3. Legacy personal workspace at /workspaces/{uid} (auto-upgrades with memberIds!)
   * Returns null if brand new so the app auto-creates & auto-seeds it without any manual push.
   */
  async resolveActiveWorkspace(uid: string, email: string | null): Promise<WorkspaceMeta | null> {
    const emailLower = (email || '').trim().toLowerCase();

    // 1. Check invited workspaces first so a newly invited teammate lands straight in the team workspace
    if (emailLower) {
      try {
        const invSnap = await getDocs(
          query(collection(db, 'workspaces'), where('invitedEmails', 'array-contains', emailLower), limit(5))
        );
        if (!invSnap.empty) {
          const target = invSnap.docs[0];
          const d = target.data();
          const currentMembers: string[] = Array.isArray(d.memberIds) ? d.memberIds : [d.ownerId];
          if (!currentMembers.includes(uid)) {
            await updateDoc(doc(db, 'workspaces', target.id), {
              memberIds: arrayUnion(uid),
              updatedAt: serverTimestamp(),
            });
            currentMembers.push(uid);
          }
          if (d.createdAt instanceof Timestamp) {
            docMetaCache.set(`workspaces/${target.id}`, { createdAt: d.createdAt, ownerId: d.ownerId });
          }
          return {
            workspaceId: target.id,
            ownerId: d.ownerId,
            memberIds: currentMembers,
            invitedEmails: Array.isArray(d.invitedEmails) ? d.invitedEmails : [],
          };
        }
      } catch (err) {
        console.warn('Invite lookup skipped:', err);
      }
    }

    // 2. Check existing member workspaces
    try {
      const memSnap = await getDocs(
        query(collection(db, 'workspaces'), where('memberIds', 'array-contains', uid), limit(5))
      );
      if (!memSnap.empty) {
        const target = memSnap.docs[0];
        const d = target.data();
        if (d.createdAt instanceof Timestamp) {
          docMetaCache.set(`workspaces/${target.id}`, { createdAt: d.createdAt, ownerId: d.ownerId });
        }
        return {
          workspaceId: target.id,
          ownerId: d.ownerId,
          memberIds: Array.isArray(d.memberIds) ? d.memberIds : [uid],
          invitedEmails: Array.isArray(d.invitedEmails) ? d.invitedEmails : [],
        };
      }
    } catch (err) {
      console.warn('Member workspace lookup skipped:', err);
    }

    // 3. Check legacy personal workspace at /workspaces/{uid} and auto-upgrade it in place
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
        return {
          workspaceId: uid,
          ownerId: d.ownerId || uid,
          memberIds,
          invitedEmails,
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
          const d = snap.data();
          if (d.createdAt instanceof Timestamp) {
            docMetaCache.set(wsPath, { createdAt: d.createdAt, ownerId: d.ownerId });
          }
          cb.onWorkspaceMeta({
            workspaceId: snap.id,
            ownerId: d.ownerId,
            memberIds: Array.isArray(d.memberIds) ? d.memberIds : [d.ownerId],
            invitedEmails: Array.isArray(d.invitedEmails) ? d.invitedEmails : [],
          });
          cb.onSettings({
            companyName: d.companyName ?? DEFAULT_SETTINGS.companyName,
            companyAddress: d.companyAddress ?? '',
            defaultPreparedBy: d.defaultPreparedBy ?? DEFAULT_SETTINGS.defaultPreparedBy,
            defaultReportTitle: d.defaultReportTitle ?? DEFAULT_SETTINGS.defaultReportTitle,
            currencyCode: d.currencyCode ?? DEFAULT_SETTINGS.currencyCode,
            currencySymbol: d.currencySymbol ?? DEFAULT_SETTINGS.currencySymbol,
            decimalPrecision: typeof d.decimalPrecision === 'number' ? d.decimalPrecision : 2,
            includeSignatureBlock:
              typeof d.includeSignatureBlock === 'boolean' ? d.includeSignatureBlock : true,
            signatureLabels:
              Array.isArray(d.signatureLabels) && d.signatureLabels.length === 3
                ? (d.signatureLabels as [string, string, string])
                : DEFAULT_SETTINGS.signatureLabels,
            defaultMarkups: Array.isArray(d.defaultMarkups)
              ? d.defaultMarkups
              : DEFAULT_SETTINGS.defaultMarkups,
            lastBackupAt: d.lastBackupAt || undefined,
          });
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
        query(collection(db, matPath), limit(500)),
        (snap) => {
          const items: MaterialRecord[] = snap.docs.map((docSnap) => {
            const d = docSnap.data();
            if (d.createdAt instanceof Timestamp) {
              docMetaCache.set(`${matPath}/${docSnap.id}`, {
                createdAt: d.createdAt,
                ownerId: d.ownerId,
              });
            }
            return {
              id: docSnap.id,
              materialCode: d.materialCode ?? '',
              name: d.name ?? '',
              specification: d.specification ?? '',
              category: d.category ?? 'General Fit-Out',
              unit: d.unit ?? 'Nos',
              baseRate: Number(d.baseRate) || 0,
              gstPercent: Number(d.gstPercent) || 0,
              supplier: d.supplier ?? '',
              brand: d.brand ?? '',
              remarks: d.remarks ?? '',
              customFields: d.customFields || {},
              rateHistory: Array.isArray(d.rateHistory) ? d.rateHistory : [],
              createdAt: tsToIso(d.createdAt),
              updatedAt: tsToIso(d.updatedAt),
            };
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
        query(collection(db, labPath), limit(500)),
        (snap) => {
          const items: LabourRecord[] = snap.docs.map((docSnap) => {
            const d = docSnap.data();
            if (d.createdAt instanceof Timestamp) {
              docMetaCache.set(`${labPath}/${docSnap.id}`, {
                createdAt: d.createdAt,
                ownerId: d.ownerId,
              });
            }
            return {
              id: docSnap.id,
              labourCode: d.labourCode ?? '',
              description: d.description ?? '',
              trade: d.trade ?? 'General Helper',
              unit: d.unit ?? 'Sft',
              baseRate: Number(d.baseRate) || 0,
              productivity: Number(d.productivity) || 0,
              rateBasis: d.rateBasis ?? 'Per Unit',
              contractor: d.contractor ?? '',
              remarks: d.remarks ?? '',
              customFields: d.customFields || {},
              rateHistory: Array.isArray(d.rateHistory) ? d.rateHistory : [],
              createdAt: tsToIso(d.createdAt),
              updatedAt: tsToIso(d.updatedAt),
            };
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
        query(collection(db, raPath), limit(500)),
        (snap) => {
          const items: RateAnalysisRecord[] = snap.docs.map((docSnap) => {
            const d = docSnap.data();
            if (d.createdAt instanceof Timestamp) {
              docMetaCache.set(`${raPath}/${docSnap.id}`, {
                createdAt: d.createdAt,
                ownerId: d.ownerId,
              });
            }
            return {
              id: docSnap.id,
              analysisCode: d.analysisCode ?? '',
              itemDescription: d.itemDescription ?? '',
              specification: d.specification ?? '',
              projectName: d.projectName ?? '',
              projectLocation: d.projectLocation ?? '',
              unit: d.unit ?? 'Sft',
              analysisQuantity: Number(d.analysisQuantity) || 1,
              analysisDate: d.analysisDate ?? '',
              revisionNumber: d.revisionNumber ?? 'R0',
              preparedBy: d.preparedBy ?? '',
              status: d.status ?? 'Draft',
              remarks: d.remarks ?? '',
              rows: Array.isArray(d.rows) ? d.rows : [],
              markups: Array.isArray(d.markups) ? d.markups : [],
              revisions: Array.isArray(d.revisions) ? d.revisions : [],
              createdAt: tsToIso(d.createdAt),
              updatedAt: tsToIso(d.updatedAt),
            };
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
        query(collection(db, ccPath), limit(100)),
        (snap) => {
          const items: CustomColumnDefinition[] = snap.docs.map((docSnap) => {
            const d = docSnap.data();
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

    return unsubs;
  },

  async inviteTeammate(workspaceId: string, email: string): Promise<void> {
    const clean = email.trim().toLowerCase();
    if (!clean) return;
    const path = `workspaces/${workspaceId}`;
    try {
      await updateDoc(doc(db, 'workspaces', workspaceId), {
        invitedEmails: arrayUnion(clean),
        updatedAt: serverTimestamp(),
      });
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
    settings: AppSettings
  ): Promise<void> {
    const path = `workspaces/${workspaceId}`;
    try {
      const ref = doc(db, 'workspaces', workspaceId);
      const { isCreate, createdAt, ownerId } = await resolveDocMeta(path, wsMeta?.ownerId || actorUid);
      const memberIds = wsMeta?.memberIds?.length ? wsMeta.memberIds : [ownerId];
      const invitedEmails = wsMeta?.invitedEmails || [];
      await setDoc(
        ref,
        buildWorkspacePayload(ownerId, memberIds, invitedEmails, settings, isCreate, createdAt)
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async saveMaterial(workspaceId: string, actorUid: string, mat: MaterialRecord): Promise<void> {
    const id = safeId(mat.id);
    const path = `workspaces/${workspaceId}/materials/${id}`;
    try {
      const { isCreate, createdAt, ownerId } = await resolveDocMeta(path, actorUid);
      const payload = buildMaterialPayload(ownerId, mat, isCreate, createdAt);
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
    const id = safeId(lab.id);
    const path = `workspaces/${workspaceId}/labour/${id}`;
    try {
      const { isCreate, createdAt, ownerId } = await resolveDocMeta(path, actorUid);
      const payload = buildLabourPayload(ownerId, lab, isCreate, createdAt);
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
    const id = safeId(ra.id);
    const path = `workspaces/${workspaceId}/analyses/${id}`;
    try {
      const { isCreate, createdAt, ownerId } = await resolveDocMeta(path, actorUid);
      const payload = buildAnalysisPayload(ownerId, ra, isCreate, createdAt);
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

  async uploadDatasetBatch(
    workspaceId: string,
    actorUid: string,
    wsMeta: WorkspaceMeta | null,
    payload: {
      materials: MaterialRecord[];
      labour: LabourRecord[];
      analyses: RateAnalysisRecord[];
      customColumns: CustomColumnDefinition[];
      settings: AppSettings;
    }
  ): Promise<void> {
    const wsPath = `workspaces/${workspaceId}`;
    try {
      const wsInfo = await resolveDocMeta(wsPath, wsMeta?.ownerId || actorUid);
      const memberIds = wsMeta?.memberIds?.length ? wsMeta.memberIds : [wsInfo.ownerId];
      const invitedEmails = wsMeta?.invitedEmails || [];

      // 1. Always commit the parent workspace document FIRST so Firestore security rules
      //    (which evaluate get(/workspaces/{workspaceId}) against pre-batch state)
      //    see the workspace and memberIds before any subcollection writes run.
      await setDoc(
        doc(db, wsPath),
        buildWorkspacePayload(
          wsInfo.ownerId,
          memberIds,
          invitedEmails,
          payload.settings,
          wsInfo.isCreate,
          wsInfo.createdAt
        )
      );

      // 2. Skip redundant getDoc checks on brand-new workspaces (no child docs exist yet).
      const resolveChildMeta = (
        path: string
      ): Promise<{ isCreate: boolean; createdAt?: Timestamp; ownerId: string }> =>
        wsInfo.isCreate
          ? Promise.resolve({ isCreate: true, ownerId: actorUid })
          : resolveDocMeta(path, actorUid);

      const [matMeta, labMeta, raMeta, ccMeta] = await Promise.all([
        Promise.all(
          payload.materials.map((m) => resolveChildMeta(`${wsPath}/materials/${safeId(m.id)}`))
        ),
        Promise.all(
          payload.labour.map((l) => resolveChildMeta(`${wsPath}/labour/${safeId(l.id)}`))
        ),
        Promise.all(
          payload.analyses.map((a) => resolveChildMeta(`${wsPath}/analyses/${safeId(a.id)}`))
        ),
        Promise.all(
          payload.customColumns.map((c) =>
            resolveChildMeta(`${wsPath}/customColumns/${safeId(c.id)}`)
          )
        ),
      ]);

      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

      payload.materials.forEach((m, idx) => {
        const meta = matMeta[idx];
        ops.push((b) =>
          b.set(
            doc(db, wsPath, 'materials', safeId(m.id)),
            buildMaterialPayload(meta.ownerId, m, meta.isCreate, meta.createdAt)
          )
        );
      });
      payload.labour.forEach((l, idx) => {
        const meta = labMeta[idx];
        ops.push((b) =>
          b.set(
            doc(db, wsPath, 'labour', safeId(l.id)),
            buildLabourPayload(meta.ownerId, l, meta.isCreate, meta.createdAt)
          )
        );
      });
      payload.analyses.forEach((a, idx) => {
        const meta = raMeta[idx];
        ops.push((b) =>
          b.set(
            doc(db, wsPath, 'analyses', safeId(a.id)),
            buildAnalysisPayload(meta.ownerId, a, meta.isCreate, meta.createdAt)
          )
        );
      });
      payload.customColumns.forEach((c, idx) => {
        const meta = ccMeta[idx];
        ops.push((b) =>
          b.set(
            doc(db, wsPath, 'customColumns', safeId(c.id)),
            buildCustomColumnPayload(meta.ownerId, c, meta.isCreate, meta.createdAt)
          )
        );
      });

      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        ops.slice(i, i + 400).forEach((fn) => fn(batch));
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, wsPath);
    }
  },
};
