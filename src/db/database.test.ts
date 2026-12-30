import assert from 'node:assert/strict';
import { isDbConnectionClosingError, withDbRetry } from './database';

assert.equal(isDbConnectionClosingError(new DOMException('x', 'InvalidStateError')), true);
assert.equal(
  isDbConnectionClosingError(new Error('Failed to execute transaction: database connection is closing')),
  true
);
assert.equal(isDbConnectionClosingError(new Error('quota exceeded')), false);

let calls = 0;
const ok = await withDbRetry(async () => {
  calls += 1;
  if (calls < 3) throw new DOMException('closing', 'InvalidStateError');
  return 'saved';
});
assert.equal(ok, 'saved');
assert.equal(calls, 3);

let otherCalls = 0;
await assert.rejects(
  withDbRetry(async () => { otherCalls += 1; throw new Error('quota exceeded'); }),
  /quota/
);
assert.equal(otherCalls, 1);
console.log('database.test ok');
