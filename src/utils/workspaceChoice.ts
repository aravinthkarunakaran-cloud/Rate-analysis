// Deterministic workspace selection.
//
// A user can belong to (or be invited to) several workspaces. Picking
// docs[0] from an unordered Firestore query made the active dataset flip
// between sessions (48 projects one load, 30 the next) with no data loss —
// the app was simply looking at a different workspace. Selection must be
// a pure, stable function of the candidate set:
//
//   1. 'shared-team-workspace' always wins (the canonical team dataset).
//   2. The workspace persisted for this uid on this device, if still a
//      candidate (shared above overrides a stale persisted choice).
//   3. Most members; ties broken by oldest createdAt, then workspace id.

export const SHARED_TEAM_WORKSPACE_ID = 'shared-team-workspace';

export interface WorkspaceCandidate {
  id: string;
  memberCount: number;
  /** Epoch ms, or null when the doc has no usable createdAt. */
  createdAtMs: number | null;
  /** True when the user was invited by email but may not be a member yet. */
  invited: boolean;
}

export function activeWorkspaceStorageKey(uid: string): string {
  return `fitoutrate.activeWorkspaceId.${uid}`;
}

/** Set ONLY by the explicit workspace switcher; beats the shared default. */
export function manualWorkspaceStorageKey(uid: string): string {
  return `fitoutrate.manualWorkspaceId.${uid}`;
}

export function workspaceDisplayName(id: string, ownerId?: string | null, uid?: string | null): string {
  if (id === SHARED_TEAM_WORKSPACE_ID) return 'Shared Team Workspace';
  if (uid && id === uid) return 'Personal Workspace';
  if (ownerId && uid && ownerId === uid) return `My Workspace (${id})`;
  return `Workspace ${id}`;
}

/** Merge duplicate candidates (same workspace found via invite + member queries). */
export function dedupeWorkspaceCandidates(
  candidates: readonly WorkspaceCandidate[],
): WorkspaceCandidate[] {
  const byId = new Map<string, WorkspaceCandidate>();
  for (const c of candidates) {
    const prev = byId.get(c.id);
    if (!prev) {
      byId.set(c.id, { ...c });
      continue;
    }
    prev.memberCount = Math.max(prev.memberCount, c.memberCount);
    prev.invited = prev.invited || c.invited;
    if (prev.createdAtMs === null) prev.createdAtMs = c.createdAtMs;
    else if (c.createdAtMs !== null) prev.createdAtMs = Math.min(prev.createdAtMs, c.createdAtMs);
  }
  return Array.from(byId.values());
}

export function chooseWorkspace(
  candidates: readonly WorkspaceCandidate[],
  persistedId: string | null,
  manualId?: string | null,
): WorkspaceCandidate | null {
  const deduped = dedupeWorkspaceCandidates(candidates);
  if (deduped.length === 0) return null;

  // Explicit switcher choice wins; otherwise shared beats any persisted
  // (possibly race-overwritten) personal choice.
  if (manualId) {
    const manual = deduped.find((c) => c.id === manualId);
    if (manual) return manual;
  }
  const shared = deduped.find((c) => c.id === SHARED_TEAM_WORKSPACE_ID);
  if (shared) return shared;

  if (persistedId) {
    const persisted = deduped.find((c) => c.id === persistedId);
    if (persisted) return persisted;
  }

  return [...deduped].sort((a, b) => {
    if (b.memberCount !== a.memberCount) return b.memberCount - a.memberCount;
    const aCreated = a.createdAtMs ?? Number.POSITIVE_INFINITY;
    const bCreated = b.createdAtMs ?? Number.POSITIVE_INFINITY;
    if (aCreated !== bCreated) return aCreated - bCreated;
    return a.id.localeCompare(b.id);
  })[0];
}

/**
 * A transient lookup failure must never silently flip the active workspace:
 * if the shared/persisted workspace may exist but a query failed, retry
 * resolution instead of falling back to another workspace (and overwriting
 * the persisted choice, which made counts flip reload to reload).
 */
export function shouldRetryWorkspaceResolve(args: {
  candidateIds: readonly string[];
  persistedId: string | null;
  lookupFailed: boolean;
  sharedLookupFailed: boolean;
}): boolean {
  const { candidateIds, persistedId, lookupFailed, sharedLookupFailed } = args;
  if (!lookupFailed && !sharedLookupFailed) return false;
  if (candidateIds.includes(SHARED_TEAM_WORKSPACE_ID)) return false;
  if (sharedLookupFailed) return true;
  if (persistedId && !candidateIds.includes(persistedId)) return true;
  if (candidateIds.length === 0) return true;
  return false;
}

/** Cached IndexedDB data is only shown when it belongs to a persisted workspace. */
export function cacheMatchesPersisted(
  cacheWorkspaceId: string | null,
  persistedIds: readonly string[],
): boolean {
  if (!cacheWorkspaceId) return true; // legacy cache, no tag yet
  if (persistedIds.length === 0) return true;
  return persistedIds.includes(cacheWorkspaceId);
}
