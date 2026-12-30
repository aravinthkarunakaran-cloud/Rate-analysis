import assert from 'node:assert/strict';
import { capWarnings, paymentCount, poCount, quoteCount, snapshotShrinkWarning } from './recordCounts.ts';

const pos = [
  ...Array.from({ length: 551 }, () => ({ status: 'Open' })),
  ...Array.from({ length: 11 }, () => ({ status: 'Cancelled' })),
];
const c = poCount(pos);
assert.equal(c.total, 562);
assert.equal(c.active, 551);
assert.equal(c.label, '562 total · 551 active (11 cancelled)');

const pays = [
  { status: 'Posted' },
  { status: 'Posted', reversesPaymentId: 'x' },
  { status: 'Reversed' },
];
assert.equal(paymentCount(pays).total, 3);
assert.equal(paymentCount(pays).active, 1);

assert.equal(quoteCount([{ archived: true }, {}]).active, 1);
assert.equal(capWarnings({ materials: 2000 }).length, 1);
assert.equal(capWarnings({ materials: 500 }).length, 0);
assert.equal(snapshotShrinkWarning('Payments', undefined, 10), null);
assert.equal(snapshotShrinkWarning('Payments', 764, 569)?.includes('764 to 569'), true);
assert.equal(snapshotShrinkWarning('Payments', 100, 95), null); // drop <= 5
assert.equal(snapshotShrinkWarning('Payments', 100, 90), null); // exactly 10%
assert.equal(snapshotShrinkWarning('Payments', 100, 120), null); // growth
console.log('recordCounts tests passed');
