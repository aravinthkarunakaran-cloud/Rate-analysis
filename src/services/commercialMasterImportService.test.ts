import assert from 'node:assert/strict';
import {
  buildCommercialMasterImportPlan,
  extractRecordsToSave,
} from './commercialMasterImportService.ts';
import { parseSpreadsheetDate } from './quoteExportService.ts';
import { safeNum } from '../utils/commercialCalculations.ts';

const existing = {
  projects: [
    {
      id: 'p1', projectCode: 'PRJ-1', projectName: 'Alpha', clientName: 'ClientX',
      location: 'BLR', projectManager: 'PM', awardedValue: 1000,
      approvedVariationValue: 0, targetBudget: 900, startDate: '2026-01-01',
      expectedCompletionDate: '2026-12-31', status: 'Completed' as const,
      remarks: 'keep', customFields: {}, createdAt: '', updatedAt: '',
    },
    {
      id: 'p2', projectCode: 'PRJ-2', projectName: 'Beta', clientName: '',
      location: '', projectManager: '', awardedValue: 0,
      approvedVariationValue: 0, targetBudget: 0, startDate: '',
      expectedCompletionDate: '', status: 'Active' as const,
      remarks: '', customFields: {}, createdAt: '', updatedAt: '',
    },
  ],
  purchaseOrders: [
    {
      id: 'po1', poNumber: 'AITI-601', poDate: '2026-01-02', projectId: 'p1',
      vendorName: 'V1', vendorContact: '999', description: 'D', valueBeforeGst: 100,
      gstRate: 18, gstAmount: 18, totalValueInclGst: 118, adjustmentAmount: 5,
      requiredPaymentDate: '2026-02-01', status: 'Fully Paid' as const,
      remarks: 'r', createdAt: '', updatedAt: '',
    },
    {
      id: 'po2', poNumber: 'AITI-601', poDate: '2026-01-03', projectId: 'p2',
      vendorName: 'V2', description: 'D2', valueBeforeGst: 200,
      gstRate: 18, gstAmount: 36, totalValueInclGst: 236, adjustmentAmount: 0,
      requiredPaymentDate: '', status: 'Open' as const,
      remarks: '', createdAt: '', updatedAt: '',
    },
  ],
  payments: [
    {
      id: 'pay1', paymentRef: 'PAY-1', paymentDate: '2026-01-05', projectId: 'p1',
      vendorName: 'V1', description: 'D', category: 'Labour' as const, amount: 50,
      method: 'Cash' as const, transactionRef: 'RCPT1', status: 'Draft' as const,
      allocations: [{ poId: 'po1', amount: 50 }], remarks: 'keep',
      createdAt: '', updatedAt: '',
    },
  ],
  otherCosts: [],
  pettyCashEntries: [],
};

// 1. Update mode: blank sheet cells must not wipe filled app data.
let plan = buildCommercialMasterImportPlan(
  [
    { 'Record Type': 'PROJECT', 'Ref Code': 'PRJ-1', 'Project Code': 'PRJ-1', 'Project Name': 'Alpha' },
    { 'Record Type': 'PO', 'Ref Code': 'AITI-601', 'Project Code': 'PRJ-1', 'Vendor / Payee': 'V1', 'Amount Before GST': 100 },
    { 'Record Type': 'PAYMENT', 'Ref Code': 'PAY-1', 'Project Code': 'PRJ-1', 'Vendor / Payee': 'V1', 'Amount Before GST': 50 },
  ],
  existing,
  'update'
);
assert.equal(plan.projects[0].record.clientName, 'ClientX');
assert.equal(plan.projects[0].record.location, 'BLR');
assert.equal(plan.projects[0].record.status, 'Completed');
assert.equal(plan.projects[0].record.targetBudget, 900);
assert.equal(plan.projects[0].record.expectedCompletionDate, '2026-12-31');
assert.equal(plan.pos[0].record.gstRate, 18);
assert.equal(plan.pos[0].record.requiredPaymentDate, '2026-02-01');
assert.equal(plan.pos[0].record.status, 'Fully Paid');
assert.equal(plan.pos[0].record.vendorContact, '999');
assert.equal(plan.pos[0].record.adjustmentAmount, 5);
assert.equal(plan.payments[0].record.category, 'Labour');
assert.equal(plan.payments[0].record.method, 'Cash');
assert.equal(plan.payments[0].record.transactionRef, 'RCPT1');
assert.equal(plan.payments[0].record.status, 'Draft');
assert.deepEqual(plan.payments[0].record.allocations, [{ poId: 'po1', amount: 50 }]);

// 2. GST: rate 0 + amount filled derives rate; %-fraction rate; cost amount 0 + rate.
plan = buildCommercialMasterImportPlan(
  [
    { 'Record Type': 'PO', 'Ref Code': 'PO-9', 'Project Code': 'PRJ-1', 'Vendor / Payee': 'V', 'Amount Before GST': 1000, 'GST Rate %': 0, 'GST Amount': 180 },
    { 'Record Type': 'PO', 'Ref Code': 'PO-10', 'Project Code': 'PRJ-1', 'Vendor / Payee': 'V', 'Amount Before GST': 1000, 'GST Rate %': 0.18 },
    { 'Record Type': 'OTHER COST', 'Ref Code': 'CST-9', 'Project Code': 'PRJ-1', Description: 'x', 'Amount Before GST': 1000, 'GST Amount': 0, 'GST Rate %': 18 },
  ],
  existing,
  'skip'
);
assert.equal(plan.pos[0].record.gstRate, 18);
assert.equal(plan.pos[1].record.gstRate, 18);
assert.equal(plan.otherCosts[0].record.gstAmount, 180);
assert.equal(plan.otherCosts[0].record.totalAmount, 1180);

// 3. PO link: same number in two projects -> payment's project wins;
//    bare number matches entity-prefixed PO; category/method synonyms.
plan = buildCommercialMasterImportPlan(
  [
    { 'Record Type': 'PAYMENT', 'Ref Code': 'PAY-9', 'Project Code': 'PRJ-2', 'Vendor / Payee': 'V2', 'Amount Before GST': 10, 'PO Number Link': 'AITI-601', Category: 'Site Expenses', 'Payment Method': 'Cash Payment' },
    { 'Record Type': 'PAYMENT', 'Ref Code': 'PAY-10', 'Project Code': 'PRJ-1', 'Vendor / Payee': 'V1', 'Amount Before GST': 10, 'PO Number Link': '601' },
  ],
  existing,
  'skip'
);
assert.equal(plan.payments[0].record.allocations[0].poId, 'po2');
assert.equal(plan.payments[0].record.category, 'Site Expense');
assert.equal(plan.payments[0].record.method, 'Cash');
assert.equal(plan.payments[1].record.allocations[0].poId, 'po1');

// 4. Same ref repeated inside the file is a duplicate in skip mode.
plan = buildCommercialMasterImportPlan(
  [
    { 'Record Type': 'PAYMENT', 'Ref Code': 'PAY-99', 'Project Code': 'PRJ-1', 'Vendor / Payee': 'V', 'Amount Before GST': 10 },
    { 'Record Type': 'PAYMENT', 'Ref Code': 'PAY-99', 'Project Code': 'PRJ-1', 'Vendor / Payee': 'V', 'Amount Before GST': 10 },
  ],
  existing,
  'skip'
);
assert.equal(extractRecordsToSave(plan.payments, 'skip').length, 1);

// 5. Header traps: Project Code is not Ref Code; Due Date is not Date.
plan = buildCommercialMasterImportPlan(
  [
    { 'Record Type': 'PO', 'Project Code': 'PRJ-1', 'Project Name': 'Alpha', 'Vendor / Payee': 'V', 'GST Amount': 180, Amount: 1180, 'Due Date': '2026-03-01' },
  ],
  existing,
  'skip'
);
assert.equal(plan.pos[0].record.poNumber, '');
assert.ok(plan.pos[0].errors.length > 0);
assert.equal(plan.pos[0].record.requiredPaymentDate, '2026-03-01');
assert.notEqual(plan.pos[0].record.poDate, '2026-03-01');

// 6. Same PO number under another project imports as separate PO in skip mode.
plan = buildCommercialMasterImportPlan(
  [
    { 'Record Type': 'PO', 'Ref Code': 'AITI-601', 'Project Code': 'PRJ-2', 'Vendor / Payee': 'V2', 'Amount Before GST': 200 },
  ],
  { ...existing, purchaseOrders: [existing.purchaseOrders[0]] },
  'skip'
);
assert.equal(plan.pos[0].isDuplicate, false);
assert.equal(extractRecordsToSave(plan.pos, 'skip').length, 1);

// 7. Amount / date parsing.
assert.equal(safeNum('(1,00,000)'), -100000);
assert.equal(safeNum('Rs. 1,00,000/-'), 100000);
assert.equal(parseSpreadsheetDate('31/12/2026 10:30'), '2026-12-31');
assert.equal(parseSpreadsheetDate('31/02/2026'), null);
assert.equal(parseSpreadsheetDate('2026-02-31'), null);

// 8. Update mode: unique Ref Code wins over project alias mismatch —
//    updates the existing PO in place, never creates a duplicate.
plan = buildCommercialMasterImportPlan(
  [
    { 'Record Type': 'PO', 'Ref Code': 'AITI-601', 'Project Code': 'PRJ-2', 'Project Name': 'Beta', 'Vendor / Payee': 'V1', 'Amount Before GST': 100, Category: 'Civil' },
  ],
  { ...existing, purchaseOrders: [existing.purchaseOrders[0]] },
  'update'
);
assert.equal(plan.pos[0].isDuplicate, true);
assert.equal(plan.pos[0].existingId, 'po1');
assert.equal(plan.pos[0].record.id, 'po1');
assert.equal(plan.pos[0].record.projectId, 'p2'); // remapped to sheet project
assert.ok(plan.pos[0].warnings.some((w) => w.includes('matched by Ref Code')));

// 8b. Same number under several projects: project still disambiguates.
plan = buildCommercialMasterImportPlan(
  [
    { 'Record Type': 'PO', 'Ref Code': 'AITI-601', 'Project Code': 'PRJ-2', 'Vendor / Payee': 'V2', 'Amount Before GST': 200 },
  ],
  existing,
  'update'
);
assert.equal(plan.pos[0].existingId, 'po2');
assert.equal(plan.pos[0].record.projectId, 'p2');

console.log('commercialMasterImportService tests passed');
