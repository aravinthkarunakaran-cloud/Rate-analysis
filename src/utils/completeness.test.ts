import assert from 'node:assert/strict';
import {
  paymentCompleteness,
  poCompleteness,
  projectCompleteness,
  summarize,
  fieldInputType,
  initialMissingValues,
} from './completeness.ts';

const projectIds = new Set(['p1']);

const completeProject = {
  id: 'p1', projectCode: 'PRJ-0001', projectName: 'A', clientName: 'C', location: 'L',
  projectManager: 'PM', awardedValue: 100, approvedVariationValue: 0, targetBudget: 90,
  startDate: '2026-01-01', expectedCompletionDate: '2026-12-31', status: 'Active' as const,
  remarks: '', customFields: {}, createdAt: '', updatedAt: '',
};
assert.equal(projectCompleteness(completeProject).isIncomplete, false);
assert.equal(projectCompleteness({ ...completeProject, clientName: '', location: '' }).isIncomplete, false);
assert.equal(projectCompleteness({ ...completeProject, clientName: '', location: '', awardedValue: 0 }).redCount, 1);

const po = {
  id: 'po1', poNumber: 'PO-1', poDate: '2026-01-01', projectId: 'p1', vendorName: 'V',
  description: 'D', valueBeforeGst: 100, gstRate: 0, gstAmount: 0, totalValueInclGst: 100,
  adjustmentAmount: 0, requiredPaymentDate: '', status: 'Open' as const,
  remarks: '', createdAt: '', updatedAt: '',
};
const poResult = poCompleteness(po, projectIds);
assert.equal(poResult.redCount, 0);
assert.equal(poResult.amberCount, 2); // GST check + due date
assert.equal(poCompleteness({ ...po, status: 'Cancelled' as const }, projectIds).isIncomplete, false);
assert.equal(poCompleteness({ ...po, projectId: 'gone' }, projectIds).redCount, 1);

const payment = {
  id: 'pay1', paymentRef: 'PAY-1', paymentDate: '2026-01-01', projectId: 'p1',
  vendorName: 'V', description: 'D', category: 'Material' as const, amount: 50,
  method: 'Bank Transfer' as const, transactionRef: '', status: 'Posted' as const,
  allocations: [], remarks: '', createdAt: '', updatedAt: '',
};
assert.equal(paymentCompleteness(payment, projectIds).redCount, 1); // unallocated
assert.equal(
  paymentCompleteness({ ...payment, category: 'Labour' as const }, projectIds).redCount,
  0
); // legitimately non-PO -> amber

// Cash vs UTR warnings: both amber, both save to transactionRef.
const cashMissing = paymentCompleteness({ ...payment, method: 'Cash' as const }, projectIds).missing;
assert.equal(cashMissing.find((m) => m.key === 'transactionRef')?.label, 'Cash receipt no. missing');
const utrMissing = paymentCompleteness(payment, projectIds).missing;
assert.equal(utrMissing.find((m) => m.key === 'transactionRef')?.label, 'UTR missed — enter UTR');
// PAY-FIX UTR_MISSED remarks surface even on cash-method rows.
const flagged = paymentCompleteness(
  { ...payment, method: 'Cash' as const, remarks: 'PAY-FIX UTR_MISSED' }, projectIds,
).missing;
assert.equal(flagged.find((m) => m.key === 'transactionRef')?.label, 'UTR missed — enter UTR');
// Filled ref clears the warning.
assert.equal(
  paymentCompleteness({ ...payment, transactionRef: 'UTR123' }, projectIds)
    .missing.some((m) => m.key === 'transactionRef'),
  false,
);

const summary = summarize([po, { ...po, id: 'po2', gstRate: 18, requiredPaymentDate: '2026-02-01' }], (r) =>
  poCompleteness(r, projectIds)
);
assert.equal(summary.total, 2);
assert.equal(summary.incomplete, 1);


// Modal field mapping: every missing key gets a usable input type.
assert.equal(fieldInputType('projectId'), 'project');
assert.equal(fieldInputType('allocations'), 'allocations');
assert.equal(fieldInputType('gstRate'), 'gstRate');
assert.equal(fieldInputType('requiredPaymentDate'), 'date');
assert.equal(fieldInputType('targetBudget'), 'number');
assert.equal(fieldInputType('clientName'), 'text');
const initials = initialMissingValues(
  { projectManager: '', targetBudget: 0, location: '' },
  projectCompleteness({ ...completeProject, projectManager: '', targetBudget: 0, location: '' }).missing,
);
assert.equal(initials.projectManager, '');
assert.equal(initials.targetBudget, '');

console.log('completeness tests passed');
