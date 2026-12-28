import type {
  CommercialProject,
  CommercialProjectStatus,
  GstCostBasis,
  MarginBasisMode,
  OtherCostCategory,
  OtherCostEntryType,
  OtherProjectCost,
  PaymentCategory,
  PaymentMethod,
  PaymentRecord,
  PaymentRequestLine,
  PaymentRequestRecord,
  PaymentRequestStatus,
  PurchaseOrder,
  PurchaseOrderStatus,
} from '../types/index.ts';

export const PROJECT_STATUSES: CommercialProjectStatus[] = ['Active', 'On Hold', 'Completed'];

export const PO_STATUSES: PurchaseOrderStatus[] = [
  'Open',
  'Partially Paid',
  'Fully Paid',
  'Closed',
  'Cancelled',
];

export const PAYMENT_CATEGORIES: PaymentCategory[] = [
  'Material',
  'Labour',
  'Subcontract',
  'Transport',
  'Site Expense',
  'Other',
];

export const PAYMENT_METHODS: PaymentMethod[] = [
  'Bank Transfer',
  'NEFT',
  'RTGS',
  'IMPS',
  'Cheque',
  'Cash',
  'Other',
];

export const PAYMENT_REQUEST_METHODS: Array<Exclude<PaymentMethod, 'Cash'>> = [
  'Bank Transfer',
  'NEFT',
  'RTGS',
  'IMPS',
  'Cheque',
  'Other',
];

export const OTHER_COST_CATEGORIES: OtherCostCategory[] = [
  'Labour',
  'Transport',
  'Equipment',
  'Site Expenses',
  'Design',
  'Subcontract',
  'Other',
];

export const OTHER_COST_ENTRY_TYPES: OtherCostEntryType[] = [
  'Project Cost',
  'Payment Only',
  'Informational',
];

export const PAYMENT_REQUEST_STATUSES: PaymentRequestStatus[] = [
  'Draft',
  'Submitted',
  'Approved',
  'Rejected',
  'Paid',
  'Cancelled',
];

export const GST_BASIS_OPTIONS: Array<{ value: GstCostBasis; label: string }> = [
  { value: 'excl_gst', label: 'Before GST (Recoverable GST)' },
  { value: 'incl_gst', label: 'Including GST (Total Payable)' },
];

export const MARGIN_MODE_OPTIONS: Array<{ value: MarginBasisMode; label: string; hint: string }> = [
  {
    value: 'po_plus_additional',
    label: 'PO + Additional Costs Margin',
    hint: 'Revised Awarded Value − (PO Cost Basis + Included Non-Duplicate Other Costs)',
  },
  {
    value: 'po_only',
    label: 'PO-Based Margin',
    hint: 'Revised Awarded Value − PO Cost Basis',
  },
  {
    value: 'budget_based',
    label: 'Budget-Based Margin',
    hint: 'Revised Awarded Value − Target Budget',
  },
];

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function safeNum(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val ?? '').replace(/[₹,\s]/g, '');
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

export function generateSequentialCode(existing: string[], prefix: string, pad = 4): string {
  let maxNum = 0;
  const re = new RegExp(`^${prefix}-(\\d+)`, 'i');
  for (const code of existing) {
    const m = re.exec(String(code || '').trim());
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `${prefix}-${String(maxNum + 1).padStart(pad, '0')}`;
}

/**
 * Calculates PO GST amount and total including GST. Never double-applies GST.
 */
export function calculatePoValues(input: {
  valueBeforeGst: number;
  gstRate: number;
  adjustmentAmount?: number;
}): {
  valueBeforeGst: number;
  gstRate: number;
  gstAmount: number;
  totalValueInclGst: number;
  adjustmentAmount: number;
} {
  const valueBeforeGst = round2(Math.max(0, safeNum(input.valueBeforeGst)));
  const gstRate = round2(Math.min(100, Math.max(0, safeNum(input.gstRate))));
  const gstAmount = round2((valueBeforeGst * gstRate) / 100);
  const totalValueInclGst = round2(valueBeforeGst + gstAmount);
  const adjustmentAmount = round2(safeNum(input.adjustmentAmount ?? 0));
  return { valueBeforeGst, gstRate, gstAmount, totalValueInclGst, adjustmentAmount };
}

/**
 * Revised Awarded Value = Awarded Value + Approved Variation Value.
 */
export function getProjectRevisedValue(
  project: Pick<CommercialProject, 'awardedValue' | 'approvedVariationValue'>
): number {
  return round2(Math.max(0, safeNum(project.awardedValue)) + safeNum(project.approvedVariationValue));
}

/**
 * Applicable PO value based on GST basis and approved adjustments.
 * Cancelled POs contribute 0 to active PO value and outstanding.
 */
export function getPoApplicableValue(po: PurchaseOrder, basis: GstCostBasis): number {
  if (po.status === 'Cancelled') return 0;
  const base =
    basis === 'excl_gst'
      ? Math.max(0, safeNum(po.valueBeforeGst))
      : Math.max(0, safeNum(po.totalValueInclGst || po.valueBeforeGst + po.gstAmount));
  return round2(Math.max(0, base + safeNum(po.adjustmentAmount)));
}

/**
 * Returns net actual posted payments allocated to a specific PO.
 * - Draft payments DO NOT count.
 * - Payment requests DO NOT count.
 * - Reversed payments are excluded OR offset cleanly if reversed via a negative reversal record.
 */
export function getPoAllocatedPayments(poId: string, payments: PaymentRecord[]): number {
  let sum = 0;
  for (const p of payments) {
    if (p.status !== 'Posted') continue;
    for (const alloc of p.allocations || []) {
      if (alloc.poId === poId) {
        sum += safeNum(alloc.amount);
      }
    }
  }
  return round2(sum);
}

/**
 * Sums total allocations on a payment record.
 */
export function getPaymentAllocationSum(payment: Pick<PaymentRecord, 'allocations'>): number {
  return round2(
    (payment.allocations || []).reduce((acc, a) => acc + safeNum(a.amount), 0)
  );
}

/**
 * Returns total unallocated amount remaining on a payment.
 */
export function getPaymentUnallocated(
  payment: Pick<PaymentRecord, 'amount' | 'allocations'>
): number {
  return round2(safeNum(payment.amount) - getPaymentAllocationSum(payment));
}

/**
 * Informational sum of previous Submitted / Approved payment requests against a PO.
 * NEVER deducted from actual PO outstanding!
 */
export function getPoPriorPendingApprovedRequests(
  poId: string,
  paymentRequests: PaymentRequestRecord[],
  excludeRequestId?: string
): number {
  let sum = 0;
  for (const pr of paymentRequests) {
    if (excludeRequestId && pr.id === excludeRequestId) continue;
    if (pr.isAdvance) continue;
    if (pr.status !== 'Submitted' && pr.status !== 'Approved') continue;
    for (const line of pr.lines || []) {
      if (line.poId === poId) {
        sum += Math.max(0, safeNum(line.requestedAmount));
      }
    }
  }
  return round2(sum);
}

/**
 * Computes derived status for a non-cancelled, non-closed PO based on actual posted payments.
 */
export function derivePoPaymentStatus(
  po: PurchaseOrder,
  actualPaid: number,
  basis: GstCostBasis = 'incl_gst'
): PurchaseOrderStatus {
  if (po.status === 'Cancelled') return 'Cancelled';
  if (po.status === 'Closed') return 'Closed';
  const payable = getPoApplicableValue(po, basis);
  if (payable <= 0) return 'Open';
  if (actualPaid <= 0.009) return 'Open';
  if (actualPaid >= payable - 0.01) return 'Fully Paid';
  return 'Partially Paid';
}

export interface PoCommercialSnapshot {
  po: PurchaseOrder;
  applicableValue: number;
  valueBeforeGst: number;
  gstAmount: number;
  totalValueInclGst: number;
  actualPaid: number;
  outstandingAmount: number;
  priorPendingApprovedRequests: number;
  effectiveStatus: PurchaseOrderStatus;
}

export function computePoSnapshot(
  po: PurchaseOrder,
  payments: PaymentRecord[],
  paymentRequests: PaymentRequestRecord[],
  basis: GstCostBasis
): PoCommercialSnapshot {
  const actualPaid = getPoAllocatedPayments(po.id, payments);
  const applicableValue = getPoApplicableValue(po, basis);
  const outstandingAmount =
    po.status === 'Cancelled' ? 0 : round2(applicableValue - actualPaid);
  const priorPendingApprovedRequests = getPoPriorPendingApprovedRequests(po.id, paymentRequests);
  return {
    po,
    applicableValue,
    valueBeforeGst: po.status === 'Cancelled' ? 0 : round2(Math.max(0, safeNum(po.valueBeforeGst))),
    gstAmount: po.status === 'Cancelled' ? 0 : round2(Math.max(0, safeNum(po.gstAmount))),
    totalValueInclGst:
      po.status === 'Cancelled'
        ? 0
        : round2(Math.max(0, safeNum(po.totalValueInclGst) + safeNum(po.adjustmentAmount))),
    actualPaid,
    outstandingAmount,
    priorPendingApprovedRequests,
    effectiveStatus: derivePoPaymentStatus(po, actualPaid, basis),
  };
}

/**
 * Computes whether an OtherProjectCost record counts toward Estimated Project Cost.
 * Rules:
 * - entryType must be 'Project Cost' (Payment Only & Informational NEVER count)
 * - includeInMargin must be true
 * - linkedPoId must be empty (prevents double-counting PO costs)
 */
export function isOtherCostIncludedInMargin(cost: OtherProjectCost): boolean {
  return (
    cost.entryType === 'Project Cost' &&
    Boolean(cost.includeInMargin) &&
    !(cost.linkedPoId && cost.linkedPoId.trim())
  );
}

export function getOtherCostApplicableAmount(cost: OtherProjectCost, basis: GstCostBasis): number {
  return round2(
    basis === 'excl_gst'
      ? Math.max(0, safeNum(cost.amountBeforeGst))
      : Math.max(0, safeNum(cost.totalAmount || cost.amountBeforeGst + cost.gstAmount))
  );
}

export interface ProjectCommercialSummary {
  project: CommercialProject;
  effectiveCostBasis: GstCostBasis;
  marginMode: MarginBasisMode;
  awardedValue: number;
  approvedVariationValue: number;
  revisedAwardedValue: number;
  targetBudget: number;
  poCount: number;
  activePoCount: number;
  totalPoValueBeforeGst: number;
  totalPoGstAmount: number;
  totalPoValueInclGst: number;
  poCostBasisValue: number;
  totalPaymentsAgainstPos: number;
  totalProjectPaymentsMade: number; // All Posted payments for this project (counted ONCE each)
  totalOutstandingPoAmount: number; // Using outstandingBasis
  additionalCostsIncluded: number;
  additionalCostsExcluded: number;
  additionalCostsPaymentOnly: number;
  estimatedProjectCost: number;
  estimatedProjectProfit: number;
  estimatedMarginPercent: number | null; // null if revisedAwardedValue <= 0 ("N/A")
  budgetVariance: number; // targetBudget - estimatedProjectCost
  isOverBudget: boolean;
  pendingPaymentRequestsCount: number;
  pendingPaymentRequestsAmount: number;
  poSnapshots: PoCommercialSnapshot[];
}

export function computeProjectCommercials(
  project: CommercialProject,
  allPos: PurchaseOrder[],
  allPayments: PaymentRecord[],
  allOtherCosts: OtherProjectCost[],
  allPaymentRequests: PaymentRequestRecord[],
  options: {
    marginMode?: MarginBasisMode;
    defaultCostBasis?: GstCostBasis;
    outstandingBasis?: GstCostBasis;
  } = {}
): ProjectCommercialSummary {
  const marginMode = options.marginMode ?? 'po_plus_additional';
  const effectiveCostBasis = project.costBasisOverride ?? options.defaultCostBasis ?? 'excl_gst';
  const outstandingBasis = options.outstandingBasis ?? 'incl_gst';

  const projectPos = allPos.filter((p) => p.projectId === project.id);
  const projectPayments = allPayments.filter((p) => p.projectId === project.id);
  const projectCosts = allOtherCosts.filter((c) => c.projectId === project.id);
  const projectPrs = allPaymentRequests.filter((r) => r.projectId === project.id);

  const awardedValue = round2(Math.max(0, safeNum(project.awardedValue)));
  const approvedVariationValue = round2(safeNum(project.approvedVariationValue));
  const revisedAwardedValue = getProjectRevisedValue(project);
  const targetBudget = round2(Math.max(0, safeNum(project.targetBudget)));

  let totalPoValueBeforeGst = 0;
  let totalPoGstAmount = 0;
  let totalPoValueInclGst = 0;
  let poCostBasisValue = 0;
  let totalPaymentsAgainstPos = 0;
  let totalOutstandingPoAmount = 0;
  let activePoCount = 0;

  const poSnapshots: PoCommercialSnapshot[] = [];
  for (const po of projectPos) {
    const snap = computePoSnapshot(po, projectPayments, projectPrs, outstandingBasis);
    poSnapshots.push(snap);
    if (po.status !== 'Cancelled') {
      activePoCount += 1;
      totalPoValueBeforeGst = round2(totalPoValueBeforeGst + snap.valueBeforeGst);
      totalPoGstAmount = round2(totalPoGstAmount + snap.gstAmount);
      totalPoValueInclGst = round2(totalPoValueInclGst + snap.totalValueInclGst);
      poCostBasisValue = round2(poCostBasisValue + getPoApplicableValue(po, effectiveCostBasis));
      totalOutstandingPoAmount = round2(totalOutstandingPoAmount + snap.outstandingAmount);
    }
    totalPaymentsAgainstPos = round2(totalPaymentsAgainstPos + snap.actualPaid);
  }

  // Each Posted payment counted strictly ONCE regardless of how many POs it links to
  const totalProjectPaymentsMade = round2(
    projectPayments
      .filter((p) => p.status === 'Posted')
      .reduce((acc, p) => acc + safeNum(p.amount), 0)
  );

  let additionalCostsIncluded = 0;
  let additionalCostsExcluded = 0;
  let additionalCostsPaymentOnly = 0;
  for (const cost of projectCosts) {
    const amt = getOtherCostApplicableAmount(cost, effectiveCostBasis);
    if (isOtherCostIncludedInMargin(cost)) {
      additionalCostsIncluded = round2(additionalCostsIncluded + amt);
    } else if (cost.entryType === 'Payment Only') {
      additionalCostsPaymentOnly = round2(additionalCostsPaymentOnly + amt);
    } else {
      additionalCostsExcluded = round2(additionalCostsExcluded + amt);
    }
  }

  let estimatedProjectCost = 0;
  if (marginMode === 'po_only') {
    estimatedProjectCost = poCostBasisValue;
  } else if (marginMode === 'budget_based') {
    estimatedProjectCost = targetBudget;
  } else {
    estimatedProjectCost = round2(poCostBasisValue + additionalCostsIncluded);
  }

  // NEVER subtract cash payments from awarded value to get profit!
  const estimatedProjectProfit = round2(revisedAwardedValue - estimatedProjectCost);
  const estimatedMarginPercent =
    revisedAwardedValue > 0
      ? round2((estimatedProjectProfit / revisedAwardedValue) * 100)
      : null;

  const budgetVariance = round2(targetBudget - estimatedProjectCost);
  const isOverBudget = targetBudget > 0 && estimatedProjectCost > targetBudget + 0.01;

  const pendingPrs = projectPrs.filter(
    (r) => r.status === 'Draft' || r.status === 'Submitted' || r.status === 'Approved'
  );
  const pendingPaymentRequestsCount = pendingPrs.length;
  const pendingPaymentRequestsAmount = round2(
    pendingPrs.reduce((acc, r) => acc + Math.max(0, safeNum(r.totalRequestedAmount)), 0)
  );

  return {
    project,
    effectiveCostBasis,
    marginMode,
    awardedValue,
    approvedVariationValue,
    revisedAwardedValue,
    targetBudget,
    poCount: projectPos.length,
    activePoCount,
    totalPoValueBeforeGst,
    totalPoGstAmount,
    totalPoValueInclGst,
    poCostBasisValue,
    totalPaymentsAgainstPos,
    totalProjectPaymentsMade,
    totalOutstandingPoAmount,
    additionalCostsIncluded,
    additionalCostsExcluded,
    additionalCostsPaymentOnly,
    estimatedProjectCost,
    estimatedProjectProfit,
    estimatedMarginPercent,
    budgetVariance,
    isOverBudget,
    pendingPaymentRequestsCount,
    pendingPaymentRequestsAmount,
    poSnapshots,
  };
}

export interface CommercialDashboardFilters {
  projectId?: string | 'All';
  vendorName?: string | 'All';
  status?: CommercialProjectStatus | 'All';
  dateFrom?: string;
  dateTo?: string;
}

export interface CommercialDashboardMetrics {
  totalActiveProjects: number;
  totalProjects: number;
  totalAwardedValue: number;
  totalRevisedAwardedValue: number;
  totalPoValueBeforeGst: number;
  totalPoValueInclGst: number;
  totalPaymentsMade: number;
  totalOutstandingPoAmount: number;
  totalAdditionalProjectCosts: number;
  totalEstimatedProjectCost: number;
  totalEstimatedProjectProfit: number;
  overallEstimatedMarginPercent: number | null;
  projectsOverBudget: number;
  paymentRequestsPending: number;
  projectSummaries: ProjectCommercialSummary[];
  vendorTotals: Array<{ vendor: string; poCount: number; totalInclGst: number; paid: number; outstanding: number }>;
  prByStatus: Array<{ status: PaymentRequestStatus; count: number; totalAmount: number }>;
}

export function computeCommercialDashboard(
  data: {
    projects: CommercialProject[];
    purchaseOrders: PurchaseOrder[];
    payments: PaymentRecord[];
    otherCosts: OtherProjectCost[];
    paymentRequests: PaymentRequestRecord[];
  },
  filters: CommercialDashboardFilters = {},
  options: {
    marginMode?: MarginBasisMode;
    defaultCostBasis?: GstCostBasis;
    outstandingBasis?: GstCostBasis;
  } = {}
): CommercialDashboardMetrics {
  const projFilter = filters.projectId && filters.projectId !== 'All' ? filters.projectId : null;
  const vendorFilter =
    filters.vendorName && filters.vendorName !== 'All'
      ? filters.vendorName.trim().toLowerCase()
      : null;
  const statusFilter = filters.status && filters.status !== 'All' ? filters.status : null;
  const from = (filters.dateFrom || '').trim();
  const to = (filters.dateTo || '').trim();

  const filteredProjects = data.projects.filter((p) => {
    if (projFilter && p.id !== projFilter) return false;
    if (statusFilter && p.status !== statusFilter) return false;
    if (from && p.startDate && p.startDate < from) return false;
    if (to && p.startDate && p.startDate > to) return false;
    return true;
  });

  const filteredProjectIds = new Set(filteredProjects.map((p) => p.id));

  const filteredPos = data.purchaseOrders.filter((po) => {
    if (!filteredProjectIds.has(po.projectId)) return false;
    if (vendorFilter && po.vendorName.trim().toLowerCase() !== vendorFilter) return false;
    if (from && po.poDate && po.poDate < from) return false;
    if (to && po.poDate && po.poDate > to) return false;
    return true;
  });

  const filteredPayments = data.payments.filter((p) => {
    if (!filteredProjectIds.has(p.projectId)) return false;
    if (vendorFilter && p.vendorName.trim().toLowerCase() !== vendorFilter) return false;
    if (from && p.paymentDate && p.paymentDate < from) return false;
    if (to && p.paymentDate && p.paymentDate > to) return false;
    return true;
  });

  const filteredCosts = data.otherCosts.filter((c) => {
    if (!filteredProjectIds.has(c.projectId)) return false;
    if (vendorFilter && c.vendorName.trim().toLowerCase() !== vendorFilter) return false;
    if (from && c.costDate && c.costDate < from) return false;
    if (to && c.costDate && c.costDate > to) return false;
    return true;
  });

  const filteredPrs = data.paymentRequests.filter((r) => {
    if (!filteredProjectIds.has(r.projectId)) return false;
    if (vendorFilter && r.vendorName.trim().toLowerCase() !== vendorFilter) return false;
    if (from && r.requestDate && r.requestDate < from) return false;
    if (to && r.requestDate && r.requestDate > to) return false;
    return true;
  });

  const projectSummaries = filteredProjects.map((proj) =>
    computeProjectCommercials(proj, filteredPos, filteredPayments, filteredCosts, filteredPrs, options)
  );

  const totalActiveProjects = filteredProjects.filter((p) => p.status === 'Active').length;
  const totalAwardedValue = round2(projectSummaries.reduce((a, s) => a + s.awardedValue, 0));
  const totalRevisedAwardedValue = round2(
    projectSummaries.reduce((a, s) => a + s.revisedAwardedValue, 0)
  );
  const totalPoValueBeforeGst = round2(
    projectSummaries.reduce((a, s) => a + s.totalPoValueBeforeGst, 0)
  );
  const totalPoValueInclGst = round2(
    projectSummaries.reduce((a, s) => a + s.totalPoValueInclGst, 0)
  );
  const totalPaymentsMade = round2(
    projectSummaries.reduce((a, s) => a + s.totalProjectPaymentsMade, 0)
  );
  const totalOutstandingPoAmount = round2(
    projectSummaries.reduce((a, s) => a + s.totalOutstandingPoAmount, 0)
  );
  const totalAdditionalProjectCosts = round2(
    projectSummaries.reduce((a, s) => a + s.additionalCostsIncluded, 0)
  );
  const totalEstimatedProjectCost = round2(
    projectSummaries.reduce((a, s) => a + s.estimatedProjectCost, 0)
  );
  const totalEstimatedProjectProfit = round2(
    projectSummaries.reduce((a, s) => a + s.estimatedProjectProfit, 0)
  );
  const overallEstimatedMarginPercent =
    totalRevisedAwardedValue > 0
      ? round2((totalEstimatedProjectProfit / totalRevisedAwardedValue) * 100)
      : null;
  const projectsOverBudget = projectSummaries.filter((s) => s.isOverBudget).length;
  const paymentRequestsPending = filteredPrs.filter(
    (r) => r.status === 'Draft' || r.status === 'Submitted' || r.status === 'Approved'
  ).length;

  const vendorMap = new Map<
    string,
    { vendor: string; poCount: number; totalInclGst: number; paid: number; outstanding: number }
  >();
  const outstandingBasis = options.outstandingBasis ?? 'incl_gst';
  for (const po of filteredPos) {
    if (po.status === 'Cancelled') continue;
    const key = (po.vendorName || 'Unspecified Vendor').trim();
    const cur = vendorMap.get(key) || {
      vendor: key,
      poCount: 0,
      totalInclGst: 0,
      paid: 0,
      outstanding: 0,
    };
    const paid = getPoAllocatedPayments(po.id, filteredPayments);
    const appVal = getPoApplicableValue(po, outstandingBasis);
    cur.poCount += 1;
    cur.totalInclGst = round2(cur.totalInclGst + safeNum(po.totalValueInclGst) + safeNum(po.adjustmentAmount));
    cur.paid = round2(cur.paid + paid);
    cur.outstanding = round2(cur.outstanding + (appVal - paid));
    vendorMap.set(key, cur);
  }
  const vendorTotals = Array.from(vendorMap.values()).sort(
    (a, b) => b.totalInclGst - a.totalInclGst
  );

  const prMap = new Map<PaymentRequestStatus, { status: PaymentRequestStatus; count: number; totalAmount: number }>(
    PAYMENT_REQUEST_STATUSES.map((st) => [st, { status: st, count: 0, totalAmount: 0 }])
  );
  for (const pr of filteredPrs) {
    const cur = prMap.get(pr.status);
    if (cur) {
      cur.count += 1;
      cur.totalAmount = round2(cur.totalAmount + safeNum(pr.totalRequestedAmount));
    }
  }

  return {
    totalActiveProjects,
    totalProjects: filteredProjects.length,
    totalAwardedValue,
    totalRevisedAwardedValue,
    totalPoValueBeforeGst,
    totalPoValueInclGst,
    totalPaymentsMade,
    totalOutstandingPoAmount,
    totalAdditionalProjectCosts,
    totalEstimatedProjectCost,
    totalEstimatedProjectProfit,
    overallEstimatedMarginPercent,
    projectsOverBudget,
    paymentRequestsPending,
    projectSummaries,
    vendorTotals,
    prByStatus: PAYMENT_REQUEST_STATUSES.map((st) => prMap.get(st)!),
  };
}

/**
 * Builds a PO-based PaymentRequestLine from live PO, payment, and prior request records.
 */
export function buildPaymentRequestLineFromPo(
  po: PurchaseOrder,
  payments: PaymentRecord[],
  paymentRequests: PaymentRequestRecord[],
  basis: GstCostBasis,
  requestedAmountOverride?: number,
  excludeRequestId?: string,
  remarks = ''
): PaymentRequestLine {
  const previousPayments = getPoAllocatedPayments(po.id, payments);
  const applicable = getPoApplicableValue(po, basis);
  const currentOutstanding = round2(applicable - previousPayments);
  const priorPendingApprovedRequests = getPoPriorPendingApprovedRequests(
    po.id,
    paymentRequests,
    excludeRequestId
  );
  const requestedAmount = round2(
    Math.max(
      0,
      requestedAmountOverride !== undefined
        ? safeNum(requestedAmountOverride)
        : Math.max(0, currentOutstanding)
    )
  );
  const projectedOutstandingAfter = round2(currentOutstanding - requestedAmount);

  return {
    poId: po.id,
    poNumber: po.poNumber,
    poDate: po.poDate,
    description: po.description,
    valueBeforeGst: round2(safeNum(po.valueBeforeGst)),
    gstAmount: round2(safeNum(po.gstAmount)),
    totalValueInclGst: round2(safeNum(po.totalValueInclGst)),
    adjustmentAmount: round2(safeNum(po.adjustmentAmount)),
    previousPayments,
    currentOutstanding,
    priorPendingApprovedRequests,
    requestedAmount,
    projectedOutstandingAfter,
    remarks,
  };
}

/**
 * Computes Payment Request header summary totals from its lines or advance amount.
 */
export function computePaymentRequestTotals(
  lines: PaymentRequestLine[],
  isAdvance: boolean,
  advanceAmount: number,
  basis: GstCostBasis
): {
  totalPoValue: number;
  totalPreviousPayments: number;
  totalOutstandingBefore: number;
  totalPriorPending: number;
  totalRequestedAmount: number;
  totalProjectedAfter: number;
  hasOverOutstandingLine: boolean;
} {
  if (isAdvance) {
    const req = round2(Math.max(0, safeNum(advanceAmount)));
    return {
      totalPoValue: 0,
      totalPreviousPayments: 0,
      totalOutstandingBefore: 0,
      totalPriorPending: 0,
      totalRequestedAmount: req,
      totalProjectedAfter: 0,
      hasOverOutstandingLine: false,
    };
  }

  let totalPoValue = 0;
  let totalPreviousPayments = 0;
  let totalOutstandingBefore = 0;
  let totalPriorPending = 0;
  let totalRequestedAmount = 0;
  let hasOverOutstandingLine = false;

  for (const l of lines) {
    const poVal =
      basis === 'excl_gst'
        ? Math.max(0, safeNum(l.valueBeforeGst) + safeNum(l.adjustmentAmount))
        : Math.max(0, safeNum(l.totalValueInclGst) + safeNum(l.adjustmentAmount));
    totalPoValue = round2(totalPoValue + poVal);
    totalPreviousPayments = round2(totalPreviousPayments + safeNum(l.previousPayments));
    totalOutstandingBefore = round2(totalOutstandingBefore + safeNum(l.currentOutstanding));
    totalPriorPending = round2(totalPriorPending + safeNum(l.priorPendingApprovedRequests));
    totalRequestedAmount = round2(totalRequestedAmount + Math.max(0, safeNum(l.requestedAmount)));
    if (safeNum(l.requestedAmount) > safeNum(l.currentOutstanding) + 0.01) {
      hasOverOutstandingLine = true;
    }
  }

  const totalProjectedAfter = round2(totalOutstandingBefore - totalRequestedAmount);
  return {
    totalPoValue,
    totalPreviousPayments,
    totalOutstandingBefore,
    totalPriorPending,
    totalRequestedAmount,
    totalProjectedAfter,
    hasOverOutstandingLine,
  };
}

/**
 * Checks whether any line in a saved Payment Request has a stale balance compared to live PO/payment data.
 */
export function detectStalePaymentRequest(
  pr: PaymentRequestRecord,
  pos: PurchaseOrder[],
  payments: PaymentRecord[],
  paymentRequests: PaymentRequestRecord[]
): {
  isStale: boolean;
  refreshedLines: PaymentRequestLine[];
  diffs: Array<{ poNumber: string; savedOutstanding: number; liveOutstanding: number; savedPaid: number; livePaid: number }>;
} {
  if (pr.isAdvance || pr.lines.length === 0) {
    return { isStale: false, refreshedLines: pr.lines, diffs: [] };
  }
  const poMap = new Map(pos.map((p) => [p.id, p]));
  const diffs: Array<{
    poNumber: string;
    savedOutstanding: number;
    liveOutstanding: number;
    savedPaid: number;
    livePaid: number;
  }> = [];
  const refreshedLines: PaymentRequestLine[] = [];

  for (const line of pr.lines) {
    const livePo = poMap.get(line.poId);
    if (!livePo) {
      refreshedLines.push(line);
      continue;
    }
    const fresh = buildPaymentRequestLineFromPo(
      livePo,
      payments,
      paymentRequests,
      pr.gstBasis,
      line.requestedAmount,
      pr.id,
      line.remarks
    );
    if (
      Math.abs(fresh.currentOutstanding - line.currentOutstanding) > 0.01 ||
      Math.abs(fresh.previousPayments - line.previousPayments) > 0.01
    ) {
      diffs.push({
        poNumber: line.poNumber,
        savedOutstanding: line.currentOutstanding,
        liveOutstanding: fresh.currentOutstanding,
        savedPaid: line.previousPayments,
        livePaid: fresh.previousPayments,
      });
    }
    refreshedLines.push(fresh);
  }

  return {
    isStale: diffs.length > 0,
    refreshedLines,
    diffs,
  };
}
