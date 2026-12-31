import assert from 'node:assert/strict';
import { buildCommercialImportPreview } from './commercialExportService.ts';

// Regression: PO-register update import with blank description/due/status/
// date cells blanked filled fields and reset Cancelled -> Open, date -> today.
const ctx = {
  projects: [{
    id: 'p1', projectCode: 'PRJ-1', projectName: 'Alpha', clientName: '', location: '',
    projectManager: '', awardedValue: 0, approvedVariationValue: 0, targetBudget: 0,
    startDate: '', expectedCompletionDate: '', status: 'Active' as const, remarks: '',
    customFields: {}, createdAt: '', updatedAt: '',
  }],
  purchaseOrders: [{
    id: 'po1', poNumber: 'AITI-601', poDate: '2026-01-02', projectId: 'p1',
    vendorName: 'V1', vendorContact: '999', description: 'Keep desc', valueBeforeGst: 100,
    gstRate: 18, gstAmount: 18, totalValueInclGst: 118, adjustmentAmount: 5,
    requiredPaymentDate: '2026-02-01', status: 'Cancelled' as const, remarks: 'Category=Hardware',
    createdAt: 'c', updatedAt: '',
  }],
  payments: [],
  otherCosts: [],
};
const mapping = {
  poNumber: 'Ref Code', poDate: 'Date', projectRef: 'Project Code',
  vendorName: 'Vendor / Payee', description: 'Description',
  valueBeforeGst: 'Amount Before GST', gstRate: 'GST Rate %',
  requiredPaymentDate: 'End / Due Date', status: 'Status', remarks: 'Remarks',
};
const rows = [{
  'Ref Code': 'AITI-601', Date: '', 'Project Code': 'PRJ-1', 'Vendor / Payee': 'V1',
  Description: '', 'Amount Before GST': 200, 'GST Rate %': 18,
  'End / Due Date': '', Status: '', Remarks: 'GST split',
}];
const out = buildCommercialImportPreview('pos', rows, mapping, ctx).pos!;
assert.equal(out[0].isDuplicate, true);
assert.equal(out[0].record.description, 'Keep desc');
assert.equal(out[0].record.requiredPaymentDate, '2026-02-01');
assert.equal(out[0].record.status, 'Cancelled');
assert.equal(out[0].record.poDate, '2026-01-02');
assert.equal(out[0].record.adjustmentAmount, 5);
assert.equal(out[0].record.vendorContact, '999');
assert.equal(out[0].record.totalValueInclGst, 236);
assert.equal(out[0].record.remarks, 'GST split');
console.log('commercialExportService tests pass');
