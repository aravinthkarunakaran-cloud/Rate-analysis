import * as XLSX from 'xlsx';
import type {
  AppSettings,
  CommercialProject,
  CustomColumnDefinition,
  GstCostBasis,
  MarginBasisMode,
  OtherProjectCost,
  PaymentRecord,
  PaymentRequestRecord,
  PurchaseOrder,
} from '../types/index.ts';
import {
  calculatePoValues,
  computePoSnapshot,
  computeProjectCommercials,
  getPaymentAllocationSum,
  getPaymentUnallocated,
  getProjectRevisedValue,
  isOtherCostIncludedInMargin,
  OTHER_COST_CATEGORIES,
  OTHER_COST_ENTRY_TYPES,
  PAYMENT_CATEGORIES,
  PAYMENT_METHODS,
  PO_STATUSES,
  PROJECT_STATUSES,
  safeNum,
  type ProjectCommercialSummary,
} from '../utils/commercialCalculations.ts';
import { parseSpreadsheetDate } from './quoteExportService.ts';
import { generateUid, nowIso, todayIsoDate } from '../utils/formatters.ts';

const INR_FMT = '"₹"#,##0.00';

function sanitizeFileName(raw: string): string {
  return (raw || 'export').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'export';
}

function applyColumnFormats(
  ws: XLSX.WorkSheet,
  moneyCols: number[],
  headerRowIdx = 0,
  pctCols: number[] = []
): void {
  const ref = ws['!ref'];
  if (!ref) return;
  const range = XLSX.utils.decode_range(ref);
  for (let r = headerRowIdx + 1; r <= range.e.r; r++) {
    for (const c of moneyCols) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (cell && (typeof cell.v === 'number' || cell.f)) {
        cell.t = 'n';
        cell.z = INR_FMT;
      }
    }
    for (const c of pctCols) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (cell && (typeof cell.v === 'number' || cell.f)) {
        cell.t = 'n';
        cell.z = '0.00"%"';
      }
    }
  }
}

function setAutoColWidths(ws: XLSX.WorkSheet, widths: number[]): void {
  ws['!cols'] = widths.map((wch) => ({ wch }));
}

function downloadCsv(rows: Array<Array<string | number>>, filename: string): void {
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const csv = rows.map((r) => r.map(esc).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Exports a single Payment Request Sheet as a professional 2-sheet Excel workbook:
 * - Sheet 1: Payment Request Summary (with formulas referencing Sheet 2)
 * - Sheet 2: PO-wise Details (actual saved snapshot values + live formulas)
 */
export function exportPaymentRequestToExcel(
  pr: PaymentRequestRecord,
  project: CommercialProject | undefined,
  settings: AppSettings
): void {
  const wb = XLSX.utils.book_new();
  const basisLabel =
    pr.gstBasis === 'incl_gst' ? 'Including GST (Vendor Payable)' : 'Before GST (Excl. GST)';

  // --- Sheet 2: PO-wise Details (build first to know row count for formulas) ---
  const detailRows: Array<Array<string | number>> = [
    [
      'PO Number',
      'PO Date',
      'Description',
      'PO Value (Before GST)',
      'GST Amount',
      'Total PO Value (Incl. GST)',
      'Adjustment',
      'Previous Payments (Posted)',
      'Current Outstanding (Before Request)',
      'Prior Pending/Approved (Info Only)',
      'Requested Now',
      'Projected Outstanding After Request',
      'Remarks',
    ],
  ];

  const lines = pr.isAdvance ? [] : pr.lines || [];
  lines.forEach((l) => {
    detailRows.push([
      l.poNumber,
      l.poDate || '',
      l.description || '',
      safeNum(l.valueBeforeGst),
      safeNum(l.gstAmount),
      safeNum(l.totalValueInclGst),
      safeNum(l.adjustmentAmount),
      safeNum(l.previousPayments),
      safeNum(l.currentOutstanding),
      safeNum(l.priorPendingApprovedRequests),
      safeNum(l.requestedAmount),
      safeNum(l.projectedOutstandingAfter),
      l.remarks || '',
    ]);
  });

  if (pr.isAdvance) {
    detailRows.push([
      'ADVANCE REQUEST',
      pr.requestDate,
      pr.purpose || 'Advance payment request (separate from PO outstanding)',
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      safeNum(pr.advanceAmount || pr.totalRequestedAmount),
      0,
      pr.remarks || '',
    ]);
  }

  const lastDataRow = detailRows.length; // 1-based Excel row index (row 1 is header)
  detailRows.push([
    'TOTAL',
    '',
    '',
    0, 0, 0, 0, 0, 0, 0, 0, 0, '',
  ]);

  const wsDetails = XLSX.utils.aoa_to_sheet(detailRows);
  const totalExcelRow = lastDataRow + 1;

  // Replace Projected Outstanding column with formula and Total row with SUM formulas
  if (!pr.isAdvance && lines.length > 0) {
    for (let r = 2; r <= lastDataRow; r++) {
      wsDetails[`L${r}`] = { t: 'n', f: `I${r}-K${r}`, v: lines[r - 2].projectedOutstandingAfter, z: INR_FMT };
    }
  }
  const sumCols = ['D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
  sumCols.forEach((col, idx) => {
    const colIdx = idx + 3;
    const sumVal = detailRows.slice(1, lastDataRow).reduce((acc, row) => acc + safeNum(row[colIdx]), 0);
    wsDetails[`${col}${totalExcelRow}`] = {
      t: 'n',
      f: `SUM(${col}2:${col}${lastDataRow})`,
      v: sumVal,
      z: INR_FMT,
    };
  });
  applyColumnFormats(wsDetails, [3, 4, 5, 6, 7, 8, 9, 10, 11], 0);
  setAutoColWidths(wsDetails, [18, 13, 30, 18, 15, 20, 14, 20, 22, 22, 18, 22, 24]);

  // --- Sheet 1: Payment Request Summary ---
  const summaryAoA: Array<Array<string | number>> = [
    [`${settings.companyName || 'FitOutRate'} — PAYMENT REQUEST SHEET`],
    ['NOTE: This Payment Request is a document for Accounts/Management approval only. It does NOT record an actual payment or reduce PO outstanding until posted in Payment Register.'],
    [],
    ['Request Number', pr.requestNumber, 'Request Date', pr.requestDate || todayIsoDate()],
    ['Status (Document Only)', pr.status, 'Priority', pr.priority],
    ['Project Code', project?.projectCode || '', 'Project Name', project?.projectName || ''],
    ['Client Name', pr.clientName || project?.clientName || '', 'Required Payment Date', pr.requiredPaymentDate || ''],
    ['Vendor / Payee Name', pr.vendorName, 'Vendor Contact', pr.vendorContact || ''],
    ['Payment Method', pr.paymentMethod, 'GST Calculation Basis', basisLabel],
    ['Request Type', pr.isAdvance ? 'Advance Payment Request (Separate from PO Outstanding)' : 'Against Purchase Order(s)', 'Requested By', pr.requestedBy || ''],
    ['Bank / Payment Details', pr.bankDetails || '', '', ''],
    ['Purpose', pr.purpose || '', '', ''],
    [],
    ['FINANCIAL SUMMARY (INR)', 'Amount (INR)', 'Notes'],
    ['Total PO Value (Snapshot)', pr.totalPoValueSnapshot, pr.isAdvance ? 'N/A for Advance Request' : basisLabel],
    ['Less: Actual Posted Payments Made', pr.totalPreviousPaymentsSnapshot, 'Posted manual payments allocated to PO(s)'],
    ['Actual Current Outstanding (Before Request)', pr.totalOutstandingBeforeSnapshot, 'Actual balance before this request'],
    ['Prior Pending / Approved Requests (Info Only)', pr.totalPriorPendingSnapshot, 'NOT deducted from actual outstanding'],
    ['Amount Requested Now', pr.totalRequestedAmount, pr.isAdvance ? 'Advance amount requested' : 'Sum of PO-wise requested amounts'],
    ['Projected Outstanding After Request', pr.totalProjectedAfterSnapshot, 'Projected balance IF this request is paid'],
    [],
    ['Remarks', pr.remarks || ''],
    [],
    ['SIGNATURES', '', ''],
    ['Prepared By', pr.preparedBy || settings.defaultPreparedBy || '', 'Signature / Date: ___________________'],
    ['Checked By', pr.checkedBy || '', 'Signature / Date: ___________________'],
    ['Approved By', pr.approvedBy || '', 'Signature / Date: ___________________'],
  ];

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoA);
  // Link key summary values directly to Sheet 2 totals via Excel formulas for non-advance requests
  if (!pr.isAdvance && lines.length > 0) {
    wsSummary['B15'] = {
      t: 'n',
      f: pr.gstBasis === 'excl_gst' ? `'PO-wise Details'!D${totalExcelRow}+'PO-wise Details'!G${totalExcelRow}` : `'PO-wise Details'!F${totalExcelRow}+'PO-wise Details'!G${totalExcelRow}`,
      v: pr.totalPoValueSnapshot,
      z: INR_FMT,
    };
    wsSummary['B16'] = { t: 'n', f: `'PO-wise Details'!H${totalExcelRow}`, v: pr.totalPreviousPaymentsSnapshot, z: INR_FMT };
    wsSummary['B17'] = { t: 'n', f: `'PO-wise Details'!I${totalExcelRow}`, v: pr.totalOutstandingBeforeSnapshot, z: INR_FMT };
    wsSummary['B18'] = { t: 'n', f: `'PO-wise Details'!J${totalExcelRow}`, v: pr.totalPriorPendingSnapshot, z: INR_FMT };
    wsSummary['B19'] = { t: 'n', f: `'PO-wise Details'!K${totalExcelRow}`, v: pr.totalRequestedAmount, z: INR_FMT };
    wsSummary['B20'] = { t: 'n', f: 'B17-B19', v: pr.totalProjectedAfterSnapshot, z: INR_FMT };
  } else {
    [15, 16, 17, 18, 19, 20].forEach((rowNum) => {
      const cell = wsSummary[`B${rowNum}`];
      if (cell) cell.z = INR_FMT;
    });
  }
  setAutoColWidths(wsSummary, [38, 24, 34, 26]);
  wsSummary['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 3 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 3 } },
    { s: { r: 10, c: 1 }, e: { r: 10, c: 3 } },
    { s: { r: 11, c: 1 }, e: { r: 11, c: 3 } },
    { s: { r: 21, c: 1 }, e: { r: 21, c: 3 } },
  ];

  XLSX.utils.book_append_sheet(wb, wsSummary, 'Payment Request Summary');
  XLSX.utils.book_append_sheet(wb, wsDetails, 'PO-wise Details');
  XLSX.writeFile(wb, `${sanitizeFileName(pr.requestNumber)}_${sanitizeFileName(pr.vendorName)}.xlsx`);
}

export function exportProjectsToExcel(
  summaries: ProjectCommercialSummary[],
  customColumns: CustomColumnDefinition[],
  format: 'xlsx' | 'csv' = 'xlsx'
): void {
  const projCols = customColumns.filter((c) => c.scope === 'project');
  const headers = [
    'Project Code',
    'Project Name',
    'Client Name',
    'Location',
    'Project Manager',
    'Status',
    'Start Date',
    'Expected Completion',
    'Awarded Value',
    'Approved Variations',
    'Revised Awarded Value',
    'Target Budget',
    'PO Value (Excl. GST)',
    'PO Value (Incl. GST)',
    'Payments Made (Posted)',
    'Outstanding PO Amount',
    'Other Costs (Included)',
    'Estimated Project Cost',
    'Estimated Profit',
    'Estimated Margin %',
    'Margin Basis',
    'Cost GST Basis',
    'Remarks',
    ...projCols.map((c) => c.name),
  ];

  const rows: Array<Array<string | number>> = [headers];
  summaries.forEach((s) => {
    rows.push([
      s.project.projectCode,
      s.project.projectName,
      s.project.clientName,
      s.project.location,
      s.project.projectManager,
      s.project.status,
      s.project.startDate,
      s.project.expectedCompletionDate,
      s.awardedValue,
      s.approvedVariationValue,
      s.revisedAwardedValue,
      s.targetBudget,
      s.totalPoValueBeforeGst,
      s.totalPoValueInclGst,
      s.totalProjectPaymentsMade,
      s.totalOutstandingPoAmount,
      s.additionalCostsIncluded,
      s.estimatedProjectCost,
      s.estimatedProjectProfit,
      s.estimatedMarginPercent !== null ? s.estimatedMarginPercent : 'N/A',
      s.marginMode,
      s.effectiveCostBasis,
      s.project.remarks,
      ...projCols.map((c) => {
        const v = s.project.customFields?.[c.id];
        return typeof v === 'boolean' ? (v ? 'Yes' : 'No') : (v ?? '');
      }),
    ]);
  });

  if (format === 'csv') {
    downloadCsv(rows, `FitOutRate_Commercial_Projects_${todayIsoDate()}.csv`);
    return;
  }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  applyColumnFormats(ws, [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18], 0, [19]);
  setAutoColWidths(ws, [14, 26, 20, 16, 16, 12, 12, 14, 16, 16, 18, 16, 16, 16, 18, 18, 16, 18, 16, 14, 16, 12, 24]);
  XLSX.utils.book_append_sheet(wb, ws, 'Project Register');
  XLSX.writeFile(wb, `FitOutRate_Commercial_Projects_${todayIsoDate()}.xlsx`);
}

export function exportPurchaseOrdersToExcel(
  pos: PurchaseOrder[],
  projects: CommercialProject[],
  payments: PaymentRecord[],
  paymentRequests: PaymentRequestRecord[],
  basis: GstCostBasis = 'incl_gst',
  format: 'xlsx' | 'csv' = 'xlsx'
): void {
  const projMap = new Map(projects.map((p) => [p.id, p]));
  const headers = [
    'PO Number',
    'PO Date',
    'Project Code',
    'Project Name',
    'Vendor Name',
    'Description',
    'Value Before GST',
    'GST Rate %',
    'GST Amount',
    'Total Value Incl. GST',
    'Adjustment',
    'Amount Paid (Posted)',
    'Outstanding PO Amount',
    'Prior Pending PRs (Info)',
    'Required Payment Date',
    'Status',
    'Remarks',
  ];
  const rows: Array<Array<string | number>> = [headers];
  pos.forEach((po) => {
    const p = projMap.get(po.projectId);
    const snap = computePoSnapshot(po, payments, paymentRequests, basis);
    rows.push([
      po.poNumber,
      po.poDate,
      p?.projectCode || '',
      p?.projectName || '',
      po.vendorName,
      po.description,
      snap.valueBeforeGst,
      po.gstRate,
      snap.gstAmount,
      snap.totalValueInclGst,
      po.adjustmentAmount,
      snap.actualPaid,
      snap.outstandingAmount,
      snap.priorPendingApprovedRequests,
      po.requiredPaymentDate,
      snap.effectiveStatus,
      po.remarks,
    ]);
  });

  if (format === 'csv') {
    downloadCsv(rows, `FitOutRate_PO_Register_${todayIsoDate()}.csv`);
    return;
  }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  applyColumnFormats(ws, [6, 8, 9, 10, 11, 12, 13], 0, [7]);
  setAutoColWidths(ws, [16, 12, 14, 24, 22, 28, 16, 10, 14, 18, 12, 16, 18, 18, 14, 14, 24]);
  XLSX.utils.book_append_sheet(wb, ws, 'PO Register');
  XLSX.writeFile(wb, `FitOutRate_PO_Register_${todayIsoDate()}.xlsx`);
}

export function exportPaymentsToExcel(
  payments: PaymentRecord[],
  projects: CommercialProject[],
  pos: PurchaseOrder[],
  format: 'xlsx' | 'csv' = 'xlsx'
): void {
  const projMap = new Map(projects.map((p) => [p.id, p]));
  const poMap = new Map(pos.map((po) => [po.id, po]));
  const headers = [
    'Payment Ref',
    'Date',
    'Project Code',
    'Project Name',
    'Vendor / Payee',
    'Category',
    'Description',
    'Amount (INR)',
    'Allocated to POs',
    'Unallocated',
    'Linked PO Numbers',
    'Method',
    'Transaction Ref',
    'Status',
    'Reverses Ref',
    'Remarks',
  ];
  const rows: Array<Array<string | number>> = [headers];
  payments.forEach((pay) => {
    const p = projMap.get(pay.projectId);
    const allocSum = getPaymentAllocationSum(pay);
    const unalloc = getPaymentUnallocated(pay);
    const poList = (pay.allocations || [])
      .map((a) => `${poMap.get(a.poId)?.poNumber || a.poId} (${a.amount})`)
      .join('; ');
    rows.push([
      pay.paymentRef,
      pay.paymentDate,
      p?.projectCode || '',
      p?.projectName || '',
      pay.vendorName,
      pay.category,
      pay.description,
      pay.amount,
      allocSum,
      unalloc,
      poList,
      pay.method,
      pay.transactionRef,
      pay.status,
      pay.reversesPaymentId || '',
      pay.remarks,
    ]);
  });

  if (format === 'csv') {
    downloadCsv(rows, `FitOutRate_Payment_Register_${todayIsoDate()}.csv`);
    return;
  }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  applyColumnFormats(ws, [7, 8, 9], 0);
  setAutoColWidths(ws, [14, 12, 14, 24, 22, 14, 26, 15, 15, 14, 26, 14, 16, 11, 14, 24]);
  XLSX.utils.book_append_sheet(wb, ws, 'Payment Register');
  XLSX.writeFile(wb, `FitOutRate_Payment_Register_${todayIsoDate()}.xlsx`);
}

export function exportOtherCostsToExcel(
  costs: OtherProjectCost[],
  projects: CommercialProject[],
  pos: PurchaseOrder[],
  format: 'xlsx' | 'csv' = 'xlsx'
): void {
  const projMap = new Map(projects.map((p) => [p.id, p]));
  const poMap = new Map(pos.map((po) => [po.id, po]));
  const headers = [
    'Cost Ref',
    'Date',
    'Project Code',
    'Project Name',
    'Category',
    'Description',
    'Vendor / Payee',
    'Amount Before GST',
    'GST Amount',
    'Total Amount',
    'Entry Type',
    'Include in Margin?',
    'Counts in Margin?',
    'Linked PO',
    'Remarks',
  ];
  const rows: Array<Array<string | number>> = [headers];
  costs.forEach((c) => {
    const p = projMap.get(c.projectId);
    const linked = c.linkedPoId ? poMap.get(c.linkedPoId)?.poNumber || c.linkedPoId : '';
    rows.push([
      c.costRef,
      c.costDate,
      p?.projectCode || '',
      p?.projectName || '',
      c.category,
      c.description,
      c.vendorName,
      c.amountBeforeGst,
      c.gstAmount,
      c.totalAmount,
      c.entryType,
      c.includeInMargin ? 'Yes' : 'No',
      isOtherCostIncludedInMargin(c) ? 'Yes' : 'No',
      linked,
      c.remarks,
    ]);
  });

  if (format === 'csv') {
    downloadCsv(rows, `FitOutRate_Other_Costs_${todayIsoDate()}.csv`);
    return;
  }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  applyColumnFormats(ws, [7, 8, 9], 0);
  setAutoColWidths(ws, [14, 12, 14, 24, 14, 28, 20, 16, 14, 16, 14, 15, 15, 16, 24]);
  XLSX.utils.book_append_sheet(wb, ws, 'Other Project Costs');
  XLSX.writeFile(wb, `FitOutRate_Other_Costs_${todayIsoDate()}.xlsx`);
}

export function exportCommercialSummaryWorkbook(
  projects: CommercialProject[],
  pos: PurchaseOrder[],
  payments: PaymentRecord[],
  otherCosts: OtherProjectCost[],
  paymentRequests: PaymentRequestRecord[],
  customColumns: CustomColumnDefinition[],
  marginMode: MarginBasisMode,
  defaultCostBasis: GstCostBasis,
  outstandingBasis: GstCostBasis
): void {
  const summaries = projects.map((proj) =>
    computeProjectCommercials(proj, pos, payments, otherCosts, paymentRequests, {
      marginMode,
      defaultCostBasis,
      outstandingBasis,
    })
  );
  const wb = XLSX.utils.book_new();
  const projMap = new Map(projects.map((p) => [p.id, p]));
  const projCols = customColumns.filter((c) => c.scope === 'project');

  const projRows: Array<Array<string | number>> = [
    [
      'Project Code', 'Project Name', 'Client', 'Status', 'Awarded', 'Approved Var.',
      'Revised Awarded', 'Target Budget', 'PO (Excl. GST)', 'PO (Incl. GST)',
      'Payments (Posted)', 'Outstanding PO', 'Other Costs (Incl.)', 'Est. Cost',
      'Est. Profit', 'Margin %', ...projCols.map((c) => c.name),
    ],
    ...summaries.map((s) => [
      s.project.projectCode, s.project.projectName, s.project.clientName, s.project.status,
      s.awardedValue, s.approvedVariationValue, s.revisedAwardedValue, s.targetBudget,
      s.totalPoValueBeforeGst, s.totalPoValueInclGst, s.totalProjectPaymentsMade,
      s.totalOutstandingPoAmount, s.additionalCostsIncluded, s.estimatedProjectCost,
      s.estimatedProjectProfit, s.estimatedMarginPercent !== null ? s.estimatedMarginPercent : 'N/A',
      ...projCols.map((c) => {
        const v = s.project.customFields?.[c.id];
        return typeof v === 'boolean' ? (v ? 'Yes' : 'No') : (v ?? '');
      }),
    ]),
  ];
  const wsProj = XLSX.utils.aoa_to_sheet(projRows);
  applyColumnFormats(wsProj, [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], 0, [15]);
  XLSX.utils.book_append_sheet(wb, wsProj, 'Projects Summary');

  const poRows: Array<Array<string | number>> = [
    ['PO Number', 'Date', 'Project', 'Vendor', 'Before GST', 'GST', 'Incl. GST', 'Paid', 'Outstanding', 'Prior Pending PRs', 'Status'],
    ...pos.map((po) => {
      const snap = computePoSnapshot(po, payments, paymentRequests, outstandingBasis);
      return [
        po.poNumber, po.poDate, projMap.get(po.projectId)?.projectName || '', po.vendorName,
        snap.valueBeforeGst, snap.gstAmount, snap.totalValueInclGst, snap.actualPaid,
        snap.outstandingAmount, snap.priorPendingApprovedRequests, snap.effectiveStatus,
      ];
    }),
  ];
  const wsPo = XLSX.utils.aoa_to_sheet(poRows);
  applyColumnFormats(wsPo, [4, 5, 6, 7, 8, 9], 0);
  XLSX.utils.book_append_sheet(wb, wsPo, 'Outstanding & POs');

  const payRows: Array<Array<string | number>> = [
    ['Payment Ref', 'Date', 'Project', 'Vendor', 'Category', 'Amount', 'Allocated', 'Method', 'Status'],
    ...payments.map((pay) => [
      pay.paymentRef, pay.paymentDate, projMap.get(pay.projectId)?.projectName || '',
      pay.vendorName, pay.category, pay.amount, getPaymentAllocationSum(pay), pay.method, pay.status,
    ]),
  ];
  const wsPay = XLSX.utils.aoa_to_sheet(payRows);
  applyColumnFormats(wsPay, [5, 6], 0);
  XLSX.utils.book_append_sheet(wb, wsPay, 'Payments');

  const prRows: Array<Array<string | number>> = [
    ['Request No', 'Date', 'Project', 'Vendor', 'Type', 'Basis', 'Requested Amount', 'Status', 'Note'],
    ...paymentRequests.map((r) => [
      r.requestNumber, r.requestDate, projMap.get(r.projectId)?.projectName || '', r.vendorName,
      r.isAdvance ? 'Advance' : 'PO-Based', r.gstBasis, r.totalRequestedAmount, r.status,
      'Document only - does not affect PO balance',
    ]),
  ];
  const wsPr = XLSX.utils.aoa_to_sheet(prRows);
  applyColumnFormats(wsPr, [6], 0);
  XLSX.utils.book_append_sheet(wb, wsPr, 'Payment Requests');

  XLSX.writeFile(wb, `FitOutRate_Commercial_Pack_${todayIsoDate()}.xlsx`);
}

// --- Mapped Spreadsheet Import Helpers ---

export type CommercialImportEntity = 'projects' | 'pos' | 'payments' | 'other_costs';
export type CommercialDuplicateStrategy = 'skip' | 'update' | 'import_new';

export interface CommercialImportFieldSpec {
  key: string;
  label: string;
  required?: boolean;
  aliases: string[];
}

export const COMMERCIAL_IMPORT_SCHEMAS: Record<CommercialImportEntity, CommercialImportFieldSpec[]> = {
  projects: [
    { key: 'projectCode', label: 'Project Code', aliases: ['project code', 'project id', 'code', 'id'] },
    { key: 'projectName', label: 'Project Name', required: true, aliases: ['project name', 'project', 'name', 'site'] },
    { key: 'clientName', label: 'Client Name', aliases: ['client', 'client name', 'firm', 'customer'] },
    { key: 'location', label: 'Location', aliases: ['location', 'city', 'site location', 'address'] },
    { key: 'projectManager', label: 'Project Manager', aliases: ['project manager', 'pm', 'manager', 'lead'] },
    { key: 'awardedValue', label: 'Awarded Value (INR)', aliases: ['awarded value', 'awarded', 'contract value', 'order value'] },
    { key: 'approvedVariationValue', label: 'Approved Variation', aliases: ['approved variation', 'variation', 'variations', 'vo'] },
    { key: 'targetBudget', label: 'Target Budget', aliases: ['target budget', 'budget', 'estimated cost'] },
    { key: 'startDate', label: 'Start Date', aliases: ['start date', 'commencement'] },
    { key: 'expectedCompletionDate', label: 'Expected Completion', aliases: ['expected completion', 'completion date', 'end date'] },
    { key: 'status', label: 'Status', aliases: ['status', 'project status', 'state'] },
    { key: 'remarks', label: 'Remarks', aliases: ['remarks', 'notes', 'comment'] },
  ],
  pos: [
    { key: 'poNumber', label: 'PO Number', required: true, aliases: ['po number', 'po no', 'po #', 'po id', 'purchase order'] },
    { key: 'poDate', label: 'PO Date', aliases: ['po date', 'date', 'order date'] },
    { key: 'projectRef', label: 'Project Code / Name', required: true, aliases: ['project code', 'project name', 'project', 'site'] },
    { key: 'vendorName', label: 'Vendor Name', required: true, aliases: ['vendor', 'vendor name', 'supplier', 'firm', 'party'] },
    { key: 'description', label: 'Description', aliases: ['description', 'item', 'scope', 'particulars'] },
    { key: 'valueBeforeGst', label: 'Value Before GST', required: true, aliases: ['value before gst', 'before gst', 'base value', 'po value', 'amount', 'taxable'] },
    { key: 'gstRate', label: 'GST Rate (%)', aliases: ['gst rate', 'gst %', 'gst percent', 'tax %', 'gst'] },
    { key: 'adjustmentAmount', label: 'Adjustment', aliases: ['adjustment', 'adj'] },
    { key: 'requiredPaymentDate', label: 'Required Payment Date', aliases: ['required payment date', 'due date', 'payment date'] },
    { key: 'status', label: 'Status', aliases: ['status', 'po status'] },
    { key: 'remarks', label: 'Remarks', aliases: ['remarks', 'notes'] },
  ],
  payments: [
    { key: 'paymentRef', label: 'Payment Ref', aliases: ['payment ref', 'payment id', 'voucher', 'voucher no', 'ref'] },
    { key: 'paymentDate', label: 'Payment Date', aliases: ['payment date', 'date', 'paid date'] },
    { key: 'projectRef', label: 'Project Code / Name', required: true, aliases: ['project code', 'project name', 'project', 'site'] },
    { key: 'vendorName', label: 'Vendor / Payee', required: true, aliases: ['vendor', 'vendor name', 'payee', 'party', 'paid to'] },
    { key: 'description', label: 'Description', aliases: ['description', 'particulars', 'narration'] },
    { key: 'category', label: 'Category', aliases: ['category', 'type', 'head'] },
    { key: 'amount', label: 'Amount (INR)', required: true, aliases: ['amount', 'paid amount', 'payment amount', 'value'] },
    { key: 'method', label: 'Method', aliases: ['method', 'mode', 'payment mode', 'payment method'] },
    { key: 'transactionRef', label: 'UTR / Cheque No', aliases: ['utr', 'cheque', 'transaction ref', 'ref no', 'utr no'] },
    { key: 'poNumber', label: 'Allocate to PO Number', aliases: ['po number', 'po no', 'linked po', 'po'] },
    { key: 'status', label: 'Status (Draft/Posted)', aliases: ['status'] },
    { key: 'remarks', label: 'Remarks', aliases: ['remarks', 'notes'] },
  ],
  other_costs: [
    { key: 'costRef', label: 'Cost Ref', aliases: ['cost ref', 'cost id', 'ref', 'id'] },
    { key: 'costDate', label: 'Date', aliases: ['cost date', 'date'] },
    { key: 'projectRef', label: 'Project Code / Name', required: true, aliases: ['project code', 'project name', 'project', 'site'] },
    { key: 'category', label: 'Category', aliases: ['category', 'head', 'type'] },
    { key: 'description', label: 'Description', required: true, aliases: ['description', 'particulars', 'item'] },
    { key: 'vendorName', label: 'Vendor / Payee', aliases: ['vendor', 'vendor name', 'payee', 'party'] },
    { key: 'amountBeforeGst', label: 'Amount Before GST', required: true, aliases: ['amount before gst', 'before gst', 'amount', 'base amount'] },
    { key: 'gstAmount', label: 'GST Amount', aliases: ['gst amount', 'gst', 'tax'] },
    { key: 'entryType', label: 'Entry Type', aliases: ['entry type', 'classification'] },
    { key: 'includeInMargin', label: 'Include in Margin?', aliases: ['include in margin', 'in margin', 'margin'] },
    { key: 'poNumber', label: 'Linked PO Number', aliases: ['linked po', 'po number', 'po no'] },
    { key: 'remarks', label: 'Remarks', aliases: ['remarks', 'notes'] },
  ],
};

function normHdr(s: string): string {
  return String(s || '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
}

export async function parseCommercialSpreadsheet(file: File): Promise<{
  headers: string[];
  rows: Record<string, unknown>[];
  sheetName: string;
}> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: false });
  const sheetName = wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  if (matrix.length === 0) return { headers: [], rows: [], sheetName };

  // Find first non-empty row with >= 2 filled cells as header
  let hdrIdx = 0;
  for (let i = 0; i < Math.min(matrix.length, 10); i++) {
    const filled = (matrix[i] || []).filter((c) => String(c ?? '').trim() !== '').length;
    if (filled >= 2) {
      hdrIdx = i;
      break;
    }
  }
  const rawHeaders = (matrix[hdrIdx] || []).map((h, i) => String(h ?? '').trim() || `Column ${i + 1}`);
  const rows: Record<string, unknown>[] = [];
  for (let i = hdrIdx + 1; i < matrix.length; i++) {
    const arr = matrix[i] || [];
    if (!arr.some((c) => String(c ?? '').trim() !== '')) continue;
    const obj: Record<string, unknown> = {};
    rawHeaders.forEach((h, cIdx) => {
      obj[h] = arr[cIdx] ?? '';
    });
    rows.push(obj);
  }
  return { headers: rawHeaders, rows, sheetName };
}

export function autoMapCommercialHeaders(
  entity: CommercialImportEntity,
  headers: string[]
): Record<string, string> {
  const mapping: Record<string, string> = {};
  const specs = COMMERCIAL_IMPORT_SCHEMAS[entity];
  const used = new Set<string>();
  for (const spec of specs) {
    const hit = headers.find((h) => {
      if (used.has(h)) return false;
      const nh = normHdr(h);
      return spec.aliases.some((a) => nh === a || nh.includes(a));
    });
    if (hit) {
      mapping[spec.key] = hit;
      used.add(hit);
    }
  }
  return mapping;
}

export interface CommercialImportPreviewRow<T> {
  rowNumber: number;
  record: T;
  label: string;
  errors: string[];
  warnings: string[];
  isDuplicate: boolean;
  existingId?: string;
}

function matchProject(
  rawRef: string,
  projects: CommercialProject[]
): CommercialProject | undefined {
  const clean = rawRef.trim().toLowerCase();
  if (!clean) return undefined;
  return projects.find(
    (p) =>
      p.projectCode.trim().toLowerCase() === clean ||
      p.projectName.trim().toLowerCase() === clean ||
      p.id.toLowerCase() === clean
  );
}

export function buildCommercialImportPreview(
  entity: CommercialImportEntity,
  rawRows: Record<string, unknown>[],
  mapping: Record<string, string>,
  context: {
    projects: CommercialProject[];
    purchaseOrders: PurchaseOrder[];
    payments: PaymentRecord[];
    otherCosts: OtherProjectCost[];
  }
): {
  projects?: CommercialImportPreviewRow<CommercialProject>[];
  pos?: CommercialImportPreviewRow<PurchaseOrder>[];
  payments?: CommercialImportPreviewRow<PaymentRecord>[];
  other_costs?: CommercialImportPreviewRow<OtherProjectCost>[];
} {
  const getVal = (row: Record<string, unknown>, key: string) =>
    mapping[key] ? row[mapping[key]] : '';
  const ts = nowIso();

  if (entity === 'projects') {
    const existingCodes = context.projects.map((p) => p.projectCode);
    const out: CommercialImportPreviewRow<CommercialProject>[] = rawRows.map((row, i) => {
      const errors: string[] = [];
      const warnings: string[] = [];
      const code = String(getVal(row, 'projectCode') ?? '').trim();
      const name = String(getVal(row, 'projectName') ?? '').trim();
      if (!name) errors.push('Project Name is required.');
      const dup = context.projects.find(
        (p) =>
          (code && p.projectCode.trim().toLowerCase() === code.toLowerCase()) ||
          p.projectName.trim().toLowerCase() === name.toLowerCase()
      );
      const rawStatus = String(getVal(row, 'status') ?? '').trim();
      const status =
        PROJECT_STATUSES.find((s) => s.toLowerCase() === rawStatus.toLowerCase()) || 'Active';
      const record: CommercialProject = {
        id: generateUid('prj'),
        projectCode: code || `${existingCodes.length > 0 ? 'PRJ' : 'PRJ'}-${String(existingCodes.length + i + 1).padStart(4, '0')}`,
        projectName: name,
        clientName: String(getVal(row, 'clientName') ?? '').trim(),
        location: String(getVal(row, 'location') ?? '').trim(),
        projectManager: String(getVal(row, 'projectManager') ?? '').trim(),
        awardedValue: Math.max(0, safeNum(getVal(row, 'awardedValue'))),
        approvedVariationValue: safeNum(getVal(row, 'approvedVariationValue')),
        targetBudget: Math.max(0, safeNum(getVal(row, 'targetBudget'))),
        startDate: parseSpreadsheetDate(getVal(row, 'startDate')) || todayIsoDate(),
        expectedCompletionDate: parseSpreadsheetDate(getVal(row, 'expectedCompletionDate')) || '',
        status,
        remarks: String(getVal(row, 'remarks') ?? '').trim(),
        customFields: {},
        createdAt: ts,
        updatedAt: ts,
      };
      if (rawStatus && status !== rawStatus) warnings.push(`Unknown status "${rawStatus}" defaulted to Active.`);
      return {
        rowNumber: i + 2,
        record,
        label: `${record.projectCode} — ${record.projectName || '(no name)'}`,
        errors,
        warnings,
        isDuplicate: Boolean(dup),
        existingId: dup?.id,
      };
    });
    return { projects: out };
  }

  if (entity === 'pos') {
    const out: CommercialImportPreviewRow<PurchaseOrder>[] = rawRows.map((row, i) => {
      const errors: string[] = [];
      const warnings: string[] = [];
      const poNumber = String(getVal(row, 'poNumber') ?? '').trim();
      const projRef = String(getVal(row, 'projectRef') ?? '').trim();
      const vendor = String(getVal(row, 'vendorName') ?? '').trim();
      const matchedProj = matchProject(projRef, context.projects);
      if (!poNumber) errors.push('PO Number is required.');
      if (!matchedProj) errors.push(`Project "${projRef}" not found.`);
      if (!vendor) errors.push('Vendor Name is required.');
      const vals = calculatePoValues({
        valueBeforeGst: safeNum(getVal(row, 'valueBeforeGst')),
        gstRate: safeNum(getVal(row, 'gstRate') ?? 18),
        adjustmentAmount: safeNum(getVal(row, 'adjustmentAmount')),
      });
      const dup = context.purchaseOrders.find(
        (p) => p.poNumber.trim().toLowerCase() === poNumber.toLowerCase()
      );
      const rawStatus = String(getVal(row, 'status') ?? '').trim();
      const status =
        PO_STATUSES.find((s) => s.toLowerCase() === rawStatus.toLowerCase()) || 'Open';
      const record: PurchaseOrder = {
        id: generateUid('po'),
        poNumber,
        poDate: parseSpreadsheetDate(getVal(row, 'poDate')) || todayIsoDate(),
        projectId: matchedProj?.id || '',
        vendorName: vendor,
        description: String(getVal(row, 'description') ?? '').trim(),
        ...vals,
        requiredPaymentDate: parseSpreadsheetDate(getVal(row, 'requiredPaymentDate')) || '',
        status,
        remarks: String(getVal(row, 'remarks') ?? '').trim(),
        createdAt: ts,
        updatedAt: ts,
      };
      return {
        rowNumber: i + 2,
        record,
        label: `${record.poNumber || '(no PO#)'} — ${vendor}`,
        errors,
        warnings,
        isDuplicate: Boolean(dup),
        existingId: dup?.id,
      };
    });
    return { pos: out };
  }

  if (entity === 'payments') {
    const out: CommercialImportPreviewRow<PaymentRecord>[] = rawRows.map((row, i) => {
      const errors: string[] = [];
      const warnings: string[] = [];
      const ref = String(getVal(row, 'paymentRef') ?? '').trim() || `PAY-IMP-${i + 1}`;
      const projRef = String(getVal(row, 'projectRef') ?? '').trim();
      const vendor = String(getVal(row, 'vendorName') ?? '').trim();
      const amount = safeNum(getVal(row, 'amount'));
      const matchedProj = matchProject(projRef, context.projects);
      if (!matchedProj) errors.push(`Project "${projRef}" not found.`);
      if (!vendor) errors.push('Vendor / Payee is required.');
      if (Math.abs(amount) <= 0) errors.push('Amount must be non-zero.');
      const poNo = String(getVal(row, 'poNumber') ?? '').trim();
      const matchedPo = poNo
        ? context.purchaseOrders.find((p) => p.poNumber.trim().toLowerCase() === poNo.toLowerCase())
        : undefined;
      if (poNo && !matchedPo) warnings.push(`PO "${poNo}" not found — imported unallocated.`);
      const rawCat = String(getVal(row, 'category') ?? '').trim();
      const category =
        PAYMENT_CATEGORIES.find((c) => c.toLowerCase() === rawCat.toLowerCase()) || 'Material';
      const rawMethod = String(getVal(row, 'method') ?? '').trim();
      const method =
        PAYMENT_METHODS.find((m) => m.toLowerCase() === rawMethod.toLowerCase()) || 'Bank Transfer';
      const rawStatus = String(getVal(row, 'status') ?? '').trim().toLowerCase();
      const status = rawStatus === 'posted' ? 'Posted' : 'Draft';
      const dup = context.payments.find(
        (p) => p.paymentRef.trim().toLowerCase() === ref.toLowerCase()
      );
      const record: PaymentRecord = {
        id: generateUid('pay'),
        paymentRef: ref,
        paymentDate: parseSpreadsheetDate(getVal(row, 'paymentDate')) || todayIsoDate(),
        projectId: matchedProj?.id || '',
        vendorName: vendor,
        description: String(getVal(row, 'description') ?? '').trim(),
        category,
        amount,
        method,
        transactionRef: String(getVal(row, 'transactionRef') ?? '').trim(),
        status,
        allocations: matchedPo ? [{ poId: matchedPo.id, amount: Math.abs(amount) }] : [],
        remarks: String(getVal(row, 'remarks') ?? '').trim(),
        createdAt: ts,
        updatedAt: ts,
      };
      return {
        rowNumber: i + 2,
        record,
        label: `${record.paymentRef} — ${vendor} (${record.amount})`,
        errors,
        warnings,
        isDuplicate: Boolean(dup),
        existingId: dup?.id,
      };
    });
    return { payments: out };
  }

  const out: CommercialImportPreviewRow<OtherProjectCost>[] = rawRows.map((row, i) => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const ref = String(getVal(row, 'costRef') ?? '').trim() || `CST-IMP-${i + 1}`;
    const projRef = String(getVal(row, 'projectRef') ?? '').trim();
    const desc = String(getVal(row, 'description') ?? '').trim();
    const matchedProj = matchProject(projRef, context.projects);
    if (!matchedProj) errors.push(`Project "${projRef}" not found.`);
    if (!desc) errors.push('Description is required.');
    const before = Math.max(0, safeNum(getVal(row, 'amountBeforeGst')));
    const gst = Math.max(0, safeNum(getVal(row, 'gstAmount')));
    const poNo = String(getVal(row, 'poNumber') ?? '').trim();
    const matchedPo = poNo
      ? context.purchaseOrders.find((p) => p.poNumber.trim().toLowerCase() === poNo.toLowerCase())
      : undefined;
    const rawEntry = String(getVal(row, 'entryType') ?? '').trim();
    const entryType =
      OTHER_COST_ENTRY_TYPES.find((t) => t.toLowerCase() === rawEntry.toLowerCase()) || 'Project Cost';
    const rawCat = String(getVal(row, 'category') ?? '').trim();
    const category =
      OTHER_COST_CATEGORIES.find((c) => c.toLowerCase() === rawCat.toLowerCase()) || 'Site Expenses';
    const rawInc = String(getVal(row, 'includeInMargin') ?? 'yes').trim().toLowerCase();
    const includeInMargin = !['no', 'false', '0', 'n'].includes(rawInc);
    const dup = context.otherCosts.find(
      (c) => c.costRef.trim().toLowerCase() === ref.toLowerCase()
    );
    const record: OtherProjectCost = {
      id: generateUid('cst'),
      costRef: ref,
      costDate: parseSpreadsheetDate(getVal(row, 'costDate')) || todayIsoDate(),
      projectId: matchedProj?.id || '',
      category,
      description: desc,
      vendorName: String(getVal(row, 'vendorName') ?? '').trim(),
      amountBeforeGst: before,
      gstAmount: gst,
      totalAmount: before + gst,
      includeInMargin,
      entryType,
      linkedPoId: matchedPo?.id,
      remarks: String(getVal(row, 'remarks') ?? '').trim(),
      createdAt: ts,
      updatedAt: ts,
    };
    return {
      rowNumber: i + 2,
      record,
      label: `${record.costRef} — ${desc}`,
      errors,
      warnings,
      isDuplicate: Boolean(dup),
      existingId: dup?.id,
    };
  });
  return { other_costs: out };
}
