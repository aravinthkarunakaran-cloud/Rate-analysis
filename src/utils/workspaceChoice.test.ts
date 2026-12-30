import assert from 'node:assert/strict';
import { cacheMatchesPersisted, chooseWorkspace, dedupeWorkspaceCandidates, shouldRetryWorkspaceResolve } from './workspaceChoice.ts';

const cand = (id: string, memberCount: number, createdAtMs: number | null, invited = false) => ({
  id,
  memberCount,
  createdAtMs,
  invited,
});

// Shared team workspace wins over persisted choice and member count.
assert.equal(
  chooseWorkspace(
    [cand('personal', 9, 100), cand('shared-team-workspace', 2, 200)],
    'personal',
  )?.id,
  'shared-team-workspace',
);

// Persisted choice is reused when there is no shared workspace.
assert.equal(
  chooseWorkspace([cand('a', 9, 100), cand('b', 1, 50)], 'b')?.id,
  'b',
);

// Stale persisted id (no longer a candidate) falls through to most members.
assert.equal(
  chooseWorkspace([cand('a', 2, 100), cand('b', 5, 200)], 'gone')?.id,
  'b',
);

// Member-count tie -> oldest createdAt; missing createdAt sorts last.
assert.equal(
  chooseWorkspace([cand('newer', 3, 200), cand('older', 3, 100), cand('unknown', 3, null)], null)
    ?.id,
  'older',
);

// Full tie -> id order, so the pick is stable regardless of query order.
const tied = [cand('zeta', 3, 100), cand('alpha', 3, 100)];
assert.equal(chooseWorkspace(tied, null)?.id, 'alpha');
assert.equal(chooseWorkspace([...tied].reverse(), null)?.id, 'alpha');

// Same workspace via invite + member queries dedupes, keeping invited flag.
const deduped = dedupeWorkspaceCandidates([
  cand('ws', 2, null, true),
  cand('ws', 4, 123, false),
]);
assert.equal(deduped.length, 1);
assert.equal(deduped[0].memberCount, 4);
assert.equal(deduped[0].createdAtMs, 123);
assert.equal(deduped[0].invited, true);

assert.equal(chooseWorkspace([], 'x'), null);
console.log('workspaceChoice tests passed');

// Transient lookup failure must retry, never flip workspace.
assert.equal(shouldRetryWorkspaceResolve({candidateIds:['personal'],persistedId:'shared-team-workspace',lookupFailed:true,sharedLookupFailed:false}), true);
assert.equal(shouldRetryWorkspaceResolve({candidateIds:['personal'],persistedId:null,lookupFailed:false,sharedLookupFailed:true}), true);
assert.equal(shouldRetryWorkspaceResolve({candidateIds:[],persistedId:null,lookupFailed:true,sharedLookupFailed:false}), true);
assert.equal(shouldRetryWorkspaceResolve({candidateIds:['shared-team-workspace'],persistedId:null,lookupFailed:true,sharedLookupFailed:true}), false);
assert.equal(shouldRetryWorkspaceResolve({candidateIds:['personal'],persistedId:'personal',lookupFailed:true,sharedLookupFailed:false}), false);
assert.equal(cacheMatchesPersisted('shared-team-workspace',['shared-team-workspace']), true);
assert.equal(cacheMatchesPersisted('personal',['shared-team-workspace']), false);
assert.equal(cacheMatchesPersisted(null,['shared-team-workspace']), true);
// Explicit switcher choice beats shared; stale manual falls back to shared
// (shared beats race-overwritten persisted personal).
assert.equal(chooseWorkspace([cand('personal',1,1),cand('shared-team-workspace',3,2)],'personal','personal')?.id,'personal');
assert.equal(chooseWorkspace([cand('personal',1,1),cand('shared-team-workspace',3,2)],'personal','gone')?.id,'shared-team-workspace');
