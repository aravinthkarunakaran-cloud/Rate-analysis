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
  PettyCashEntry,
  PurchaseOrder,
} from '../types/index.ts';
import {
  buildPettyCashStatement,
  calculatePoValues,
  computePaymentRequestTotals,
  computePettyCashBalances,
  computePoSnapshot,
  computeProjectCommercials,
  getPaymentAllocationSum,
  getPaymentRequestDisplayMeta,
  getPaymentUnallocated,
  getPettyCashEntryDelta,
  getProjectRevisedValue,
  isOtherCostIncludedInMargin,
  normalizePersonKey,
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

function makeUniqueSheetName(raw: string, used: Set<string>): string {
  const cleaned = (raw || 'Sheet')
    .replace(/[:\\/?*[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = (cleaned || 'Sheet').slice(0, 31);
  if (!used.has(base.toLowerCase())) {
    used.add(base.toLowerCase());
    return base;
  }
  let idx = 2;
  while (idx < 999) {
    const suffix = ` (${idx})`;
    const candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      return candidate;
    }
    idx += 1;
  }
  return `${Date.now()}`.slice(-31);
}

/**
 * Exports a single Payment Request Sheet as a professional 2-sheet Excel workbook:
 * - Sheet 1: Payment Request Summary (with formulas referencing Sheet 2)
 * - Sheet 2: Line Details (PO & Without-PO lines with project, vendor, and live formulas)
 */
export function exportPaymentRequestToExcel(
  pr: PaymentRequestRecord,
  projectOrProjects: CommercialProject | CommercialProject[] | undefined,
  settings: AppSettings
): void {
  const projects = Array.isArray(projectOrProjects)
    ? projectOrProjects
    : projectOrProjects
      ? [projectOrProjects]
      : [];
  const projMap = new Map(projects.map((p) => [p.id, p]));
  const meta = getPaymentRequestDisplayMeta(pr, projects);
  const lines = pr.isAdvance ? [] : pr.lines || [];
  const totals = computePaymentRequestTotals(lines, pr.isAdvance, pr.advanceAmount, pr.gstBasis);

  const wb = XLSX.utils.book_new();
  const basisLabel =
    pr.gstBasis === 'incl_gst' ? 'Including GST (Vendor Payable)' : 'Before GST (Excl. GST)';

  // --- Sheet 2: Line Details (build first to know row count for formulas) ---
  const detailRows: Array<Array<string | number>> = [
    [
      'Type',
      'Project',
      'Vendor / Payee',
      'PO / Ref No.',
      'Date',
      'Description',
      'PO Value (Before GST)',
      'GST Amount',
      'Total PO Value (Incl. GST)',
      'Adjustment',
      'Previous Payments (Posted)',
      'Current Outstanding (Before Req.)',
      'Prior Pending/Approved (Info Only)',
      'Requested Now',
      'Projected Outstanding After',
      'Remarks',
    ],
  ];

  lines.forEach((l) => {
    const isNonPo = l.lineType === 'non_po';
    const lineProjId = l.projectId || (isNonPo ? '' : pr.projectId);
    const lineProjName =
      l.projectName || (lineProjId ? projMap.get(lineProjId)?.projectName || '' : '') || (isNonPo ? 'General' : meta.projectLabel);
    const lineVendor = l.vendorName || pr.vendorName || '';
    detailRows.push([
      isNonPo ? 'Without PO' : 'PO',
      lineProjName,
      lineVendor,
      l.poNumber || (isNonPo ? 'Without PO' : ''),
      l.poDate || '',
      l.description || '',
      isNonPo ? 0 : safeNum(l.valueBeforeGst),
      isNonPo ? 0 : safeNum(l.gstAmount),
      isNonPo ? 0 : safeNum(l.totalValueInclGst),
      isNonPo ? 0 : safeNum(l.adjustmentAmount),
      isNonPo ? 0 : safeNum(l.previousPayments),
      isNonPo ? 0 : safeNum(l.currentOutstanding),
      isNonPo ? 0 : safeNum(l.priorPendingApprovedRequests),
      safeNum(l.requestedAmount),
      isNonPo ? 0 : safeNum(l.projectedOutstandingAfter),
      l.remarks || '',
    ]);
  });

  if (pr.isAdvance) {
    detailRows.push([
      'Advance',
      meta.projectLabel,
      meta.vendorLabel,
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
    '',
    '',
    '',
    0, 0, 0, 0, 0, 0, 0, 0, 0, '',
  ]);

  const wsDetails = XLSX.utils.aoa_to_sheet(detailRows);
  const totalExcelRow = lastDataRow + 1;

  // Replace Projected Outstanding column (O) with formula on PO rows only (0 on Without-PO rows)
  if (!pr.isAdvance && lines.length > 0) {
    for (let r = 2; r <= lastDataRow; r++) {
      const line = lines[r - 2];
      const isNonPo = line.lineType === 'non_po';
      wsDetails[`O${r}`] = isNonPo
        ? { t: 'n', v: 0, z: INR_FMT }
        : { t: 'n', f: `L${r}-N${r}`, v: line.projectedOutstandingAfter, z: INR_FMT };
    }
  }
  const sumCols = ['G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'];
  sumCols.forEach((col, idx) => {
    const colIdx = idx + 6;
    const sumVal = detailRows.slice(1, lastDataRow).reduce((acc, row) => acc + safeNum(row[colIdx]), 0);
    wsDetails[`${col}${totalExcelRow}`] = {
      t: 'n',
      f: `SUM(${col}2:${col}${lastDataRow})`,
      v: sumVal,
      z: INR_FMT,
    };
  });
  applyColumnFormats(wsDetails, [6, 7, 8, 9, 10, 11, 12, 13, 14], 0);
  setAutoColWidths(wsDetails, [13, 22, 22, 18, 13, 28, 18, 14, 20, 14, 19, 21, 21, 17, 21, 24]);

  // --- Sheet 1: Payment Request Summary ---
  const summaryAoA: Array<Array<string | number>> = [
    [`${settings.companyName || 'FitOutRate'} — PAYMENT REQUEST SHEET`],
    ['NOTE: This Payment Request is a document for Accounts/Management approval only. It does NOT record an actual payment or reduce PO outstanding until posted in Payment Register.'],
    [],
    ['Request Number', pr.requestNumber, 'Request Date', pr.requestDate || todayIsoDate()],
    ['Status (Document Only)', pr.status, 'Priority', pr.priority],
    ['Project(s)', meta.projectLabel, 'Required Payment Date', pr.requiredPaymentDate || ''],
    ['Client Name', meta.uniqueProjectIds.length === 1 ? (pr.clientName || projMap.get(meta.uniqueProjectIds[0])?.clientName || '') : 'Multiple / Direct', 'Vendor Contact', pr.vendorContact || ''],
    ['Vendor / Payee(s)', meta.vendorLabel, 'Payment Method', pr.paymentMethod],
    ['Request Breakdown', meta.typeSummary, 'GST Calculation Basis', basisLabel],
    ['Request Type', pr.isAdvance ? 'Advance Payment Request (Separate from PO Outstanding)' : meta.nonPoCount > 0 && meta.poCount > 0 ? 'Mixed (PO + Without-PO Direct)' : meta.nonPoCount > 0 ? 'Without PO / Direct Request' : 'Against Purchase Order(s)', 'Requested By', pr.requestedBy || ''],
    ['Bank / Payment Details', pr.bankDetails || '', '', ''],
    ['Purpose', pr.purpose || '', '', ''],
    [],
    ['FINANCIAL SUMMARY (INR)', 'Amount (INR)', 'Notes'],
    ['Total PO Value (Snapshot)', totals.totalPoValue, pr.isAdvance || meta.poCount === 0 ? 'N/A (No PO lines)' : basisLabel],
    ['Less: Actual Posted Payments Made', totals.totalPreviousPayments, 'Posted manual payments allocated to PO(s)'],
    ['Actual Current Outstanding (Before Request)', totals.totalOutstandingBefore, 'Actual balance before this request (PO lines only)'],
    ['Prior Pending / Approved Requests (Info Only)', totals.totalPriorPending, 'NOT deducted from actual outstanding'],
    ['Requested Against PO(s)', totals.totalPoRequestedAmount, 'Sum of PO-based lines'],
    ['Without-PO / Direct / Advance Requested', totals.totalNonPoAmount, pr.isAdvance ? 'Advance amount requested' : 'Excluded from PO outstanding math'],
    ['TOTAL AMOUNT REQUESTED NOW', totals.totalRequestedAmount, 'Total payable requested on this sheet'],
    ['Projected Outstanding After Request', totals.totalProjectedAfter, 'PO lines only: Outstd. Before − PO Requested'],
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
      f: pr.gstBasis === 'excl_gst' ? `'Line Details'!G${totalExcelRow}+'Line Details'!J${totalExcelRow}` : `'Line Details'!I${totalExcelRow}+'Line Details'!J${totalExcelRow}`,
      v: totals.totalPoValue,
      z: INR_FMT,
    };
    wsSummary['B16'] = { t: 'n', f: `'Line Details'!K${totalExcelRow}`, v: totals.totalPreviousPayments, z: INR_FMT };
    wsSummary['B17'] = { t: 'n', f: `'Line Details'!L${totalExcelRow}`, v: totals.totalOutstandingBefore, z: INR_FMT };
    wsSummary['B18'] = { t: 'n', f: `'Line Details'!M${totalExcelRow}`, v: totals.totalPriorPending, z: INR_FMT };
    wsSummary['B19'] = { t: 'n', f: `SUMIF('Line Details'!A2:A${lastDataRow},"PO",'Line Details'!N2:N${lastDataRow})`, v: totals.totalPoRequestedAmount, z: INR_FMT };
    wsSummary['B20'] = { t: 'n', f: `SUMIF('Line Details'!A2:A${lastDataRow},"Without PO",'Line Details'!N2:N${lastDataRow})`, v: totals.totalNonPoAmount, z: INR_FMT };
    wsSummary['B21'] = { t: 'n', f: `'Line Details'!N${totalExcelRow}`, v: totals.totalRequestedAmount, z: INR_FMT };
    wsSummary['B22'] = { t: 'n', f: 'B17-B19', v: totals.totalProjectedAfter, z: INR_FMT };
  } else {
    [15, 16, 17, 18, 19, 20, 21, 22].forEach((rowNum) => {
      const cell = wsSummary[`B${rowNum}`];
      if (cell) cell.z = INR_FMT;
    });
  }
  setAutoColWidths(wsSummary, [40, 24, 38, 26]);
  wsSummary['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 3 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 3 } },
    { s: { r: 10, c: 1 }, e: { r: 10, c: 3 } },
    { s: { r: 11, c: 1 }, e: { r: 11, c: 3 } },
    { s: { r: 23, c: 1 }, e: { r: 23, c: 3 } },
  ];

  XLSX.utils.book_append_sheet(wb, wsSummary, 'Payment Request Summary');
  XLSX.utils.book_append_sheet(wb, wsDetails, 'Line Details');
  const fileLabel = meta.uniqueVendors.length > 1 ? 'Multi_Vendor' : meta.vendorLabel;
  XLSX.writeFile(wb, `${sanitizeFileName(pr.requestNumber)}_${sanitizeFileName(fileLabel)}.xlsx`);
}

/**
 * Exports multiple selected Payment Requests into a single Excel workbook:
 * - Sheet 1: Batch Summary covering all selected requests with SUM totals
 * - One sheet per selected request containing header details and full line items
 */
export function exportPaymentRequestsBatchToExcel(
  prs: PaymentRequestRecord[],
  projects: CommercialProject[],
  settings: AppSettings
): void {
  if (prs.length === 0) return;
  const projMap = new Map(projects.map((p) => [p.id, p]));
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>(['batch summary']);

  const summaryRows: Array<Array<string | number>> = [
    [`${settings.companyName || 'FitOutRate'} — BATCH PAYMENT REQUEST SUMMARY (${prs.length} Request${prs.length === 1 ? '' : 's'})`],
    [`Generated: ${todayIsoDate()} · NOTE: Approval documents only — do NOT reduce PO outstanding until posted in Payment Register.`],
    [],
    [
      'Request No.',
      'Request Date',
      'Project(s)',
      'Vendor / Payee(s)',
      'Breakdown',
      'Status (Doc Only)',
      'Priority',
      'PO Value',
      'Actual Paid',
      'Actual Outstd.',
      'PO Requested',
      'Without-PO / Adv.',
      'Total Requested',
      'Projected After',
    ],
  ];

  prs.forEach((pr) => {
    const meta = getPaymentRequestDisplayMeta(pr, projects);
    const lines = pr.isAdvance ? [] : pr.lines || [];
    const totals = computePaymentRequestTotals(lines, pr.isAdvance, pr.advanceAmount, pr.gstBasis);
    summaryRows.push([
      pr.requestNumber,
      pr.requestDate || '',
      meta.projectLabel,
      meta.vendorLabel,
      meta.typeSummary,
      pr.status,
      pr.priority,
      totals.totalPoValue,
      totals.totalPreviousPayments,
      totals.totalOutstandingBefore,
      totals.totalPoRequestedAmount,
      totals.totalNonPoAmount,
      totals.totalRequestedAmount,
      totals.totalProjectedAfter,
    ]);
  });

  const firstDataRow = 5;
  const lastDataRow = summaryRows.length;
  const totalRowNum = lastDataRow + 1;
  summaryRows.push(['TOTAL', '', '', '', '', '', '', 0, 0, 0, 0, 0, 0, 0]);
  const wsBatch = XLSX.utils.aoa_to_sheet(summaryRows);
  ['H', 'I', 'J', 'K', 'L', 'M', 'N'].forEach((col, idx) => {
    const colIdx = idx + 7;
    const sumVal = summaryRows.slice(4, lastDataRow).reduce((a, r) => a + safeNum(r[colIdx]), 0);
    wsBatch[`${col}${totalRowNum}`] = {
      t: 'n',
      f: `SUM(${col}${firstDataRow}:${col}${lastDataRow})`,
      v: sumVal,
      z: INR_FMT,
    };
  });
  applyColumnFormats(wsBatch, [7, 8, 9, 10, 11, 12, 13], 3);
  setAutoColWidths(wsBatch, [16, 13, 24, 24, 19, 14, 10, 16, 16, 16, 16, 16, 17, 16]);
  wsBatch['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 13 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 13 } },
  ];
  XLSX.utils.book_append_sheet(wb, wsBatch, 'Batch Summary');

  // Individual sheet per request
  prs.forEach((pr) => {
    const meta = getPaymentRequestDisplayMeta(pr, projects);
    const lines = pr.isAdvance ? [] : pr.lines || [];
    const totals = computePaymentRequestTotals(lines, pr.isAdvance, pr.advanceAmount, pr.gstBasis);
    const basisLabel =
      pr.gstBasis === 'incl_gst' ? 'Including GST' : 'Before GST';

    const rows: Array<Array<string | number>> = [
      [`PAYMENT REQUEST — ${pr.requestNumber}`, '', '', '', '', '', '', '', '', '', '', ''],
      ['Date', pr.requestDate || '', 'Status', pr.status, 'Priority', pr.priority, 'GST Basis', basisLabel, 'Method', pr.paymentMethod, 'Required By', pr.requiredPaymentDate || ''],
      ['Project(s)', meta.projectLabel, 'Vendor(s)', meta.vendorLabel, 'Breakdown', meta.typeSummary, 'Requested By', pr.requestedBy || '', 'Bank Details', pr.bankDetails || '', '', ''],
      ['Purpose', pr.purpose || '', '', '', '', '', '', '', '', '', '', ''],
      [],
      ['Type', 'Project', 'Vendor / Payee', 'PO / Ref No.', 'Date', 'Description', 'Before GST', 'Incl. GST', 'Paid (Posted)', 'Actual Outstd.', 'Requested Now', 'Projected After / Remarks'],
    ];

    const lineStartRow = rows.length + 1;
    if (pr.isAdvance) {
      rows.push([
        'Advance',
        meta.projectLabel,
        meta.vendorLabel,
        'ADVANCE',
        pr.requestDate || '',
        pr.purpose || 'Advance payment request',
        0,
        0,
        0,
        0,
        safeNum(pr.advanceAmount || pr.totalRequestedAmount),
        pr.remarks || '',
      ]);
    } else {
      lines.forEach((l) => {
        const isNonPo = l.lineType === 'non_po';
        const lineProjId = l.projectId || (isNonPo ? '' : pr.projectId);
        const lineProjName =
          l.projectName || (lineProjId ? projMap.get(lineProjId)?.projectName || '' : '') || (isNonPo ? 'General' : meta.projectLabel);
        rows.push([
          isNonPo ? 'Without PO' : 'PO',
          lineProjName,
          l.vendorName || pr.vendorName || '',
          l.poNumber || (isNonPo ? 'Without PO' : ''),
          l.poDate || '',
          l.description || '',
          isNonPo ? 0 : safeNum(l.valueBeforeGst),
          isNonPo ? 0 : safeNum(l.totalValueInclGst + l.adjustmentAmount),
          isNonPo ? 0 : safeNum(l.previousPayments),
          isNonPo ? 0 : safeNum(l.currentOutstanding),
          safeNum(l.requestedAmount),
          isNonPo ? (l.remarks || '—') : safeNum(l.projectedOutstandingAfter),
        ]);
      });
    }

    const lineEndRow = rows.length;
    const totRow = lineEndRow + 1;
    rows.push(['TOTAL', '', '', '', '', `${meta.typeSummary}`, totals.totalPoValue, 0, totals.totalPreviousPayments, totals.totalOutstandingBefore, totals.totalRequestedAmount, totals.totalProjectedAfter]);
    rows.push([]);
    rows.push(['Remarks', pr.remarks || '']);
    rows.push(['Prepared By', pr.preparedBy || settings.defaultPreparedBy || '', 'Checked By', pr.checkedBy || '', 'Approved By', pr.approvedBy || '']);

    const ws = XLSX.utils.aoa_to_sheet(rows);
    ['G', 'H', 'I', 'J', 'K'].forEach((col, idx) => {
      const colIdx = idx + 6;
      const sumVal = rows.slice(lineStartRow - 1, lineEndRow).reduce((a, r) => a + safeNum(r[colIdx]), 0);
      ws[`${col}${totRow}`] = {
        t: 'n',
        f: `SUM(${col}${lineStartRow}:${col}${lineEndRow})`,
        v: sumVal,
        z: INR_FMT,
      };
    });
    for (let r = lineStartRow - 1; r < lineEndRow; r++) {
      [6, 7, 8, 9, 10].forEach((c) => {
        const cell = ws[XLSX.utils.encode_cell({ r, c })];
        if (cell && typeof cell.v === 'number') {
          cell.t = 'n';
          cell.z = INR_FMT;
        }
      });
      const lastCell = ws[XLSX.utils.encode_cell({ r, c: 11 })];
      if (lastCell && typeof lastCell.v === 'number') {
        lastCell.t = 'n';
        lastCell.z = INR_FMT;
      }
    }
    const totProjCell = ws[`L${totRow}`];
    if (totProjCell) {
      totProjCell.t = 'n';
      totProjCell.z = INR_FMT;
    }
    setAutoColWidths(ws, [13, 21, 21, 17, 12, 26, 15, 16, 15, 16, 16, 18]);
    ws['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 11 } },
      { s: { r: 3, c: 1 }, e: { r: 3, c: 11 } },
    ];

    const sheetName = makeUniqueSheetName(pr.requestNumber, usedNames);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  });

  XLSX.writeFile(wb, `Payment_Requests_Batch_${prs.length}_${todayIsoDate()}.xlsx`);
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
    'Paid By',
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
      c.paidBy || '',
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
  applyColumnFormats(ws, [8, 9, 10], 0);
  setAutoColWidths(ws, [14, 12, 14, 24, 14, 28, 20, 18, 16, 14, 16, 14, 15, 15, 16, 24]);
  XLSX.utils.book_append_sheet(wb, ws, 'Other Project Costs');
  XLSX.writeFile(wb, `FitOutRate_Other_Costs_${todayIsoDate()}.xlsx`);
}

export function exportPettyCashToExcel(
  entries: PettyCashEntry[],
  otherCosts: OtherProjectCost[],
  projects: CommercialProject[],
  options: {
    costBasis?: GstCostBasis;
    holderFilter?: string | 'All';
    projectId?: string | 'All';
  } = {}
): void {
  const projMap = new Map(projects.map((p) => [p.id, p]));
  const costBasis = options.costBasis ?? 'incl_gst';
  const projectId = options.projectId ?? 'All';
  const holderFilter = options.holderFilter ?? 'All';
  const holderKey = holderFilter !== 'All' ? normalizePersonKey(holderFilter) : null;

  const portfolio = computePettyCashBalances(entries, otherCosts, { costBasis, projectId });
  const visibleHolders = holderKey
    ? portfolio.holders.filter((h) => h.holderKey === holderKey)
    : portfolio.holders;

  const wb = XLSX.utils.book_new();

  // Sheet 1: Balances by Person
  const balRows: Array<Array<string | number>> = [
    [
      'Name (Paid By / Custodian)',
      'Cash Received',
      'Cash Returned',
      'Adjustments',
      `Spent (Other Costs - ${costBasis === 'incl_gst' ? 'Incl. GST' : 'Excl. GST'})`,
      'Closing Balance',
      'Ledger Entries',
      'Mapped Cost Entries',
      'Last Activity',
    ],
  ];
  visibleHolders.forEach((h) => {
    balRows.push([
      h.holderName,
      h.cashReceived,
      h.cashReturned,
      h.adjustments,
      h.spentFromOtherCosts,
      h.balance,
      h.entryCount,
      h.costCount,
      h.lastActivityDate,
    ]);
  });
  const wsBal = XLSX.utils.aoa_to_sheet(balRows);
  applyColumnFormats(wsBal, [1, 2, 3, 4, 5], 0);
  setAutoColWidths(wsBal, [24, 16, 16, 14, 24, 16, 14, 18, 14]);
  XLSX.utils.book_append_sheet(wb, wsBal, 'Balances by Person');

  // Sheet 2: Petty Cash Ledger Entries
  const filteredEntries = entries.filter((e) => {
    if (projectId !== 'All' && e.projectId !== projectId) return false;
    if (holderKey && normalizePersonKey(e.holderName) !== holderKey) return false;
    return true;
  });
  const entryRows: Array<Array<string | number>> = [
    [
      'Ref',
      'Date',
      'Name (Holder)',
      'Entry Type',
      'Project',
      'Method',
      'Reference / Voucher',
      'Description',
      'Amount',
      'Cash Flow Effect',
      'Remarks',
    ],
  ];
  filteredEntries.forEach((e) => {
    entryRows.push([
      e.entryRef,
      e.entryDate,
      e.holderName,
      e.entryType,
      e.projectId ? projMap.get(e.projectId)?.projectName || '' : '',
      e.method,
      e.referenceRef,
      e.description,
      e.amount,
      getPettyCashEntryDelta(e),
      e.remarks,
    ]);
  });
  const wsEntries = XLSX.utils.aoa_to_sheet(entryRows);
  applyColumnFormats(wsEntries, [8, 9], 0);
  setAutoColWidths(wsEntries, [12, 12, 20, 14, 22, 14, 18, 28, 14, 16, 24]);
  XLSX.utils.book_append_sheet(wb, wsEntries, 'Petty Cash Entries');

  // Sheet 3: Combined Running Statement
  const statement = buildPettyCashStatement(entries, otherCosts, {
    costBasis,
    projectId,
    holderFilter,
  });
  const stRows: Array<Array<string | number>> = [
    [
      'Date',
      'Ref',
      'Source',
      'Name',
      'Type',
      'Project',
      'Description',
      'Ref / Vendor',
      'Cash In (+)',
      'Cash Out (-)',
      'Running Balance',
    ],
  ];
  statement.forEach((r) => {
    stRows.push([
      r.date,
      r.ref,
      r.source === 'ledger' ? 'Petty Cash' : 'Other Project Cost',
      r.holderName,
      r.typeLabel,
      r.projectId ? projMap.get(r.projectId)?.projectName || '' : '',
      r.description,
      r.referenceRef,
      r.inflow,
      r.outflow,
      r.runningBalance,
    ]);
  });
  const wsSt = XLSX.utils.aoa_to_sheet(stRows);
  applyColumnFormats(wsSt, [8, 9, 10], 0);
  setAutoColWidths(wsSt, [12, 12, 18, 20, 20, 22, 28, 20, 14, 14, 16]);
  XLSX.utils.book_append_sheet(wb, wsSt, 'Running Statement');

  XLSX.writeFile(wb, `FitOutRate_Petty_Cash_Ledger_${todayIsoDate()}.xlsx`);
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
    { key: 'paidBy', label: 'Paid By (Petty Cash)', aliases: ['paid by', 'custodian', 'spent by', 'handled by', 'person'] },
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

const KNOWN_IMPORT_HEADERS = new Set([
  'record type', 'ref code', 'date', 'project code', 'project name', 'client name',
  'location', 'project manager', 'vendor payee', 'vendor name', 'vendor', 'paid by holder',
  'paid by', 'holder', 'category', 'description', 'amount before gst', 'amount',
  'gst rate %', 'gst rate', 'gst amount', 'approved variation', 'target budget',
  'end due date', 'due date', 'po number link', 'po number', 'payment method',
  'transaction ref', 'entry type', 'include in margin', 'status', 'remarks',
  'awarded value', 'payment ref', 'cost ref', 'entry ref', 'project id',
]);

export async function parseCommercialSpreadsheet(file: File): Promise<{
  headers: string[];
  rows: Record<string, unknown>[];
  sheetName: string;
}> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: false });

  // Pick the sheet + header row with the most recognized import columns.
  // (First sheet may be a cover/guide; first filled row may be a title.)
  let best: { sheetName: string; matrix: unknown[][]; hdrIdx: number; score: number } | null = null;
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
    for (let i = 0; i < Math.min(matrix.length, 10); i++) {
      const cells = (matrix[i] || []).map((c) => normHdr(String(c ?? '')));
      const score = cells.filter((c) => KNOWN_IMPORT_HEADERS.has(c)).length;
      if (!best || score > best.score) best = { sheetName: name, matrix, hdrIdx: i, score };
    }
  }
  if (!best || best.matrix.length === 0) {
    return { headers: [], rows: [], sheetName: wb.SheetNames[0] || '' };
  }
  const { sheetName, matrix } = best;
  let hdrIdx = best.hdrIdx;
  if (best.score === 0) {
    // No recognized headers anywhere: fall back to first row with >= 2 filled cells.
    hdrIdx = 0;
    for (let i = 0; i < Math.min(matrix.length, 10); i++) {
      const filled = (matrix[i] || []).filter((c) => String(c ?? '').trim() !== '').length;
      if (filled >= 2) {
        hdrIdx = i;
        break;
      }
    }
  }
  // Duplicate header names must not overwrite each other (last column used
  // to silently win): suffix repeats so the first column keeps its name.
  const seenHeaders = new Map<string, number>();
  const rawHeaders = (matrix[hdrIdx] || []).map((h, i) => {
    const base = String(h ?? '').trim() || `Column ${i + 1}`;
    const count = (seenHeaders.get(base.toLowerCase()) || 0) + 1;
    seenHeaders.set(base.toLowerCase(), count);
    return count > 1 ? `${base} (${count})` : base;
  });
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
  // Exact alias match first, in alias-priority order. Substring matching
  // with short aliases ("code", "id", "name") mapped Project Code -> Ref
  // Code and End / Due Date -> Date.
  for (const spec of specs) {
    let hit: string | undefined;
    for (const alias of spec.aliases) {
      hit = headers.find((h) => !used.has(h) && normHdr(h) === alias);
      if (hit) break;
    }
    if (!hit) {
      for (const alias of spec.aliases) {
        if (alias.length < 5) continue;
        hit = headers.find(
          (h) => !used.has(h) && ` ${normHdr(h)} `.includes(` ${alias} `)
        );
        if (hit) break;
      }
    }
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
  // Update-mode safety (same rule as master import): a blank or unmapped
  // cell must never overwrite a filled existing value. The PO-register
  // import of the GST correction blanked description/due date and reset
  // status/date to defaults because the whole record was replaced.
  const hasVal = (row: Record<string, unknown>, key: string) =>
    Boolean(mapping[key]) && String(row[mapping[key]] ?? '').trim() !== '';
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
      if (dup) {
        if (!hasVal(row, 'projectCode')) record.projectCode = dup.projectCode;
        if (!hasVal(row, 'clientName')) record.clientName = dup.clientName;
        if (!hasVal(row, 'location')) record.location = dup.location;
        if (!hasVal(row, 'projectManager')) record.projectManager = dup.projectManager;
        if (!hasVal(row, 'awardedValue')) record.awardedValue = dup.awardedValue;
        if (!hasVal(row, 'approvedVariationValue')) record.approvedVariationValue = dup.approvedVariationValue;
        if (!hasVal(row, 'targetBudget')) record.targetBudget = dup.targetBudget;
        if (!hasVal(row, 'startDate')) record.startDate = dup.startDate;
        if (!hasVal(row, 'expectedCompletionDate')) record.expectedCompletionDate = dup.expectedCompletionDate;
        if (!hasVal(row, 'status')) record.status = dup.status;
        if (!hasVal(row, 'remarks')) record.remarks = dup.remarks;
        record.customFields = dup.customFields;
        record.createdAt = dup.createdAt;
      }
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
      const dup = context.purchaseOrders.find(
        (p) => p.poNumber.trim().toLowerCase() === poNumber.toLowerCase()
      );
      const vals = calculatePoValues({
        valueBeforeGst: hasVal(row, 'valueBeforeGst')
          ? safeNum(getVal(row, 'valueBeforeGst'))
          : dup?.valueBeforeGst ?? 0,
        gstRate: hasVal(row, 'gstRate')
          ? safeNum(getVal(row, 'gstRate'))
          : dup?.gstRate ?? 18,
        adjustmentAmount: hasVal(row, 'adjustmentAmount')
          ? safeNum(getVal(row, 'adjustmentAmount'))
          : dup?.adjustmentAmount ?? 0,
      });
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
      if (dup) {
        if (!hasVal(row, 'poDate')) record.poDate = dup.poDate;
        if (!hasVal(row, 'projectRef')) record.projectId = dup.projectId;
        if (!hasVal(row, 'vendorName')) record.vendorName = dup.vendorName;
        if (!hasVal(row, 'description')) record.description = dup.description;
        if (!hasVal(row, 'requiredPaymentDate')) record.requiredPaymentDate = dup.requiredPaymentDate;
        if (!hasVal(row, 'status')) record.status = dup.status;
        if (!hasVal(row, 'remarks')) record.remarks = dup.remarks;
        record.vendorContact = dup.vendorContact;
        record.createdAt = dup.createdAt;
      }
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
      if (dup) {
        if (!hasVal(row, 'paymentDate')) record.paymentDate = dup.paymentDate;
        if (!hasVal(row, 'projectRef')) record.projectId = dup.projectId;
        if (!hasVal(row, 'vendorName')) record.vendorName = dup.vendorName;
        if (!hasVal(row, 'description')) record.description = dup.description;
        if (!hasVal(row, 'category')) record.category = dup.category;
        if (!hasVal(row, 'amount')) record.amount = dup.amount;
        if (!hasVal(row, 'method')) record.method = dup.method;
        if (!hasVal(row, 'transactionRef')) record.transactionRef = dup.transactionRef;
        if (!hasVal(row, 'status')) record.status = dup.status;
        if (!hasVal(row, 'poNumber')) record.allocations = dup.allocations;
        if (!hasVal(row, 'remarks')) record.remarks = dup.remarks;
        record.createdAt = dup.createdAt;
      }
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
      paidBy: String(getVal(row, 'paidBy') ?? '').trim() || undefined,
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
    if (dup) {
      if (!hasVal(row, 'costDate')) record.costDate = dup.costDate;
      if (!hasVal(row, 'projectRef')) record.projectId = dup.projectId;
      if (!hasVal(row, 'category')) record.category = dup.category;
      if (!hasVal(row, 'description')) record.description = dup.description;
      if (!hasVal(row, 'vendorName')) record.vendorName = dup.vendorName;
      if (!hasVal(row, 'paidBy')) record.paidBy = dup.paidBy;
      if (!hasVal(row, 'amountBeforeGst') && !hasVal(row, 'gstAmount')) {
        record.amountBeforeGst = dup.amountBeforeGst;
        record.gstAmount = dup.gstAmount;
        record.totalAmount = dup.totalAmount;
      }
      if (!hasVal(row, 'includeInMargin')) record.includeInMargin = dup.includeInMargin;
      if (!hasVal(row, 'entryType')) record.entryType = dup.entryType;
      if (!hasVal(row, 'poNumber')) record.linkedPoId = dup.linkedPoId;
      if (!hasVal(row, 'remarks')) record.remarks = dup.remarks;
      record.createdAt = dup.createdAt;
    }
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
