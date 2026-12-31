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
  PettyCashEntry,
  PettyCashEntryType,
  PurchaseOrder,
  PurchaseOrderStatus,
} from '../types/index.ts';

export const PROJECT_STATUSES: CommercialProjectStatus[] = ['Active', 'On Hold', 'Completed', 'Closed'];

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

export const PETTY_CASH_ENTRY_TYPES: PettyCashEntryType[] = [
  'Received',
  'Returned',
  'Adjustment',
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

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function safeNum(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  let s = String(val ?? '').trim();
  // Accounting negatives: "(1,00,000)" means -100000, not 0.
  const negative = /^\(.*\)$/.test(s);
  if (negative) s = s.slice(1, -1);
  const cleaned = s
    .replace(/^(?:₹|rs\.?|inr)\s*/i, '')
    .replace(/[₹,\s]/g, '')
    .replace(/\/-$/, '');
  const n = parseFloat(cleaned);
  if (!Number.isFinite(n)) return 0;
  return negative ? -Math.abs(n) : n;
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
    // Match PO-allocated payments across ALL payments by poId, even when the payment
    // was logged under a general bank/unassigned project (e.g., PRJ-0048 / PRJ-0020).
    const snap = computePoSnapshot(po, allPayments, allPaymentRequests, outstandingBasis);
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
  status?: CommercialProjectStatus | 'All' | 'Exclude_Closed';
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
    if (statusFilter === 'Exclude_Closed') {
      if (p.status === 'Closed') return false;
    } else if (statusFilter && p.status !== statusFilter) {
      return false;
    }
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

  // For PO allocation matching (paid / outstanding / vendor totals), include payments
  // linked to a PO even if their payment.projectId is a general/unassigned project.
  const poAllocationPayments = data.payments.filter((p) => {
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
    computeProjectCommercials(proj, filteredPos, poAllocationPayments, filteredCosts, filteredPrs, options)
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
    filteredPayments
      .filter((p) => p.status === 'Posted')
      .reduce((a, p) => a + safeNum(p.amount), 0)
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
    const paid = getPoAllocatedPayments(po.id, poAllocationPayments);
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
  remarks = '',
  projectName = ''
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
    lineType: 'po',
    projectId: po.projectId,
    projectName,
    vendorName: po.vendorName,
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
 * Builds a Without-PO (direct / non-PO / ad-hoc) line for a Payment Request Sheet.
 * Never affects PO value, paid, or outstanding snapshots.
 */
export function buildNonPoPaymentRequestLine(input: {
  id: string;
  projectId?: string;
  projectName?: string;
  vendorName?: string;
  referenceNo?: string;
  date?: string;
  description?: string;
  requestedAmount?: number;
  remarks?: string;
}): PaymentRequestLine {
  return {
    poId: input.id,
    lineType: 'non_po',
    projectId: input.projectId || '',
    projectName: input.projectName || '',
    vendorName: input.vendorName || '',
    poNumber: input.referenceNo?.trim() || 'Without PO',
    poDate: input.date || '',
    description: input.description || '',
    valueBeforeGst: 0,
    gstAmount: 0,
    totalValueInclGst: 0,
    adjustmentAmount: 0,
    previousPayments: 0,
    currentOutstanding: 0,
    priorPendingApprovedRequests: 0,
    requestedAmount: round2(Math.max(0, safeNum(input.requestedAmount ?? 0))),
    projectedOutstandingAfter: 0,
    remarks: input.remarks || '',
  };
}

/**
 * Returns normalized display metadata for single- or multi-project/vendor/PO/without-PO payment requests.
 */
export function getPaymentRequestDisplayMeta(
  pr: Pick<PaymentRequestRecord, 'projectId' | 'vendorName' | 'isAdvance' | 'lines'>,
  projects: CommercialProject[]
): {
  uniqueProjectIds: string[];
  uniqueVendors: string[];
  projectLabel: string;
  vendorLabel: string;
  poCount: number;
  nonPoCount: number;
  typeSummary: string;
} {
  const projMap = new Map(projects.map((p) => [p.id, p]));
  const lines = pr.isAdvance ? [] : pr.lines || [];
  const projIdSet = new Set<string>();
  const vendorSet = new Set<string>();
  let poCount = 0;
  let nonPoCount = 0;

  for (const l of lines) {
    if (l.lineType === 'non_po') nonPoCount += 1;
    else poCount += 1;
    const pid = (l.projectId || pr.projectId || '').trim();
    if (pid && pid !== 'multiple' && pid !== 'general') projIdSet.add(pid);
    const v = (l.vendorName || '').trim();
    if (v) vendorSet.add(v);
  }

  if (projIdSet.size === 0 && pr.projectId && pr.projectId !== 'multiple' && pr.projectId !== 'general') {
    projIdSet.add(pr.projectId);
  }
  if (vendorSet.size === 0 && pr.vendorName && pr.vendorName.trim()) {
    vendorSet.add(pr.vendorName.trim());
  }

  const uniqueProjectIds = Array.from(projIdSet);
  const uniqueVendors = Array.from(vendorSet);

  let projectLabel = 'General / No Project';
  if (uniqueProjectIds.length === 1) {
    projectLabel = projMap.get(uniqueProjectIds[0])?.projectName || uniqueProjectIds[0];
  } else if (uniqueProjectIds.length > 1) {
    projectLabel = `Multiple Projects (${uniqueProjectIds.length})`;
  }

  let vendorLabel = pr.vendorName || '—';
  if (uniqueVendors.length === 1) {
    vendorLabel = uniqueVendors[0];
  } else if (uniqueVendors.length > 1) {
    vendorLabel = `Multiple Vendors (${uniqueVendors.length})`;
  }

  let typeSummary = 'Advance';
  if (!pr.isAdvance) {
    const parts: string[] = [];
    if (poCount > 0) parts.push(`${poCount} PO`);
    if (nonPoCount > 0) parts.push(`${nonPoCount} Without PO`);
    typeSummary = parts.length > 0 ? parts.join(' · ') : '0 lines';
  }

  return {
    uniqueProjectIds,
    uniqueVendors,
    projectLabel,
    vendorLabel,
    poCount,
    nonPoCount,
    typeSummary,
  };
}

/**
 * Computes Payment Request header summary totals from its PO lines, Without-PO lines, or advance amount.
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
  totalPoRequestedAmount: number;
  totalNonPoAmount: number;
  totalRequestedAmount: number;
  totalProjectedAfter: number;
  poLineCount: number;
  nonPoLineCount: number;
  hasOverOutstandingLine: boolean;
} {
  if (isAdvance) {
    const req = round2(Math.max(0, safeNum(advanceAmount)));
    return {
      totalPoValue: 0,
      totalPreviousPayments: 0,
      totalOutstandingBefore: 0,
      totalPriorPending: 0,
      totalPoRequestedAmount: 0,
      totalNonPoAmount: req,
      totalRequestedAmount: req,
      totalProjectedAfter: 0,
      poLineCount: 0,
      nonPoLineCount: 0,
      hasOverOutstandingLine: false,
    };
  }

  let totalPoValue = 0;
  let totalPreviousPayments = 0;
  let totalOutstandingBefore = 0;
  let totalPriorPending = 0;
  let totalPoRequestedAmount = 0;
  let totalNonPoAmount = 0;
  let poLineCount = 0;
  let nonPoLineCount = 0;
  let hasOverOutstandingLine = false;

  for (const l of lines) {
    const req = Math.max(0, safeNum(l.requestedAmount));
    if (l.lineType === 'non_po') {
      nonPoLineCount += 1;
      totalNonPoAmount = round2(totalNonPoAmount + req);
      continue;
    }
    poLineCount += 1;
    const poVal =
      basis === 'excl_gst'
        ? Math.max(0, safeNum(l.valueBeforeGst) + safeNum(l.adjustmentAmount))
        : Math.max(0, safeNum(l.totalValueInclGst) + safeNum(l.adjustmentAmount));
    totalPoValue = round2(totalPoValue + poVal);
    totalPreviousPayments = round2(totalPreviousPayments + safeNum(l.previousPayments));
    totalOutstandingBefore = round2(totalOutstandingBefore + safeNum(l.currentOutstanding));
    totalPriorPending = round2(totalPriorPending + safeNum(l.priorPendingApprovedRequests));
    totalPoRequestedAmount = round2(totalPoRequestedAmount + req);
    if (req > safeNum(l.currentOutstanding) + 0.01) {
      hasOverOutstandingLine = true;
    }
  }

  const totalRequestedAmount = round2(totalPoRequestedAmount + totalNonPoAmount);
  const totalProjectedAfter = round2(totalOutstandingBefore - totalPoRequestedAmount);
  return {
    totalPoValue,
    totalPreviousPayments,
    totalOutstandingBefore,
    totalPriorPending,
    totalPoRequestedAmount,
    totalNonPoAmount,
    totalRequestedAmount,
    totalProjectedAfter,
    poLineCount,
    nonPoLineCount,
    hasOverOutstandingLine,
  };
}

/**
 * Checks whether any PO line in a saved Payment Request has a stale balance compared to live PO/payment data.
 * Skips Without-PO (non_po) lines.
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
    if (line.lineType === 'non_po') {
      refreshedLines.push(line);
      continue;
    }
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
      line.remarks,
      line.projectName || ''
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

// --- Petty Cash Ledger Calculations (mapped to OtherProjectCost.paidBy) ---

export interface PettyCashHolderSummary {
  holderKey: string; // normalized lowercase trimmed key
  holderName: string; // display name
  cashReceived: number;
  cashReturned: number;
  adjustments: number; // net signed adjustments
  spentFromOtherCosts: number; // sum of mapped OtherProjectCost amounts
  balance: number; // cashReceived - cashReturned + adjustments - spentFromOtherCosts
  entryCount: number;
  costCount: number;
  lastActivityDate: string;
}

export interface PettyCashPortfolioSummary {
  holders: PettyCashHolderSummary[];
  totalReceived: number;
  totalReturned: number;
  totalAdjustments: number;
  totalSpent: number;
  netBalance: number;
  unmappedCostsCount: number;
  unmappedCostsAmount: number;
}

export function normalizePersonKey(name?: string | null): string {
  return String(name ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Returns the signed cash-flow delta of a single PettyCashEntry:
 * - Received: +abs(amount)
 * - Returned: -abs(amount)
 * - Adjustment: signed amount as entered
 */
export function getPettyCashEntryDelta(entry: Pick<PettyCashEntry, 'entryType' | 'amount'>): number {
  const amt = safeNum(entry.amount);
  if (entry.entryType === 'Received') return round2(Math.abs(amt));
  if (entry.entryType === 'Returned') return round2(-Math.abs(amt));
  return round2(amt);
}

/**
 * Computes petty cash balance under each person/custodian name by combining:
 * - PettyCashEntry ledger entries (holderName)
 * - OtherProjectCost expenses mapped automatically via paidBy (case-insensitive trimmed)
 *
 * Uses Total Amount (Incl. GST) by default since petty cash spent from hand reflects actual cash outflow.
 */
export function computePettyCashBalances(
  entries: PettyCashEntry[],
  otherCosts: OtherProjectCost[],
  options: {
    costBasis?: GstCostBasis;
    projectId?: string | 'All';
  } = {}
): PettyCashPortfolioSummary {
  const costBasis = options.costBasis ?? 'incl_gst';
  const projFilter = options.projectId && options.projectId !== 'All' ? options.projectId : null;

  const holderMap = new Map<string, PettyCashHolderSummary>();

  const ensureHolder = (rawName: string): PettyCashHolderSummary => {
    const cleanName = rawName.trim().replace(/\s+/g, ' ');
    const key = normalizePersonKey(cleanName);
    const existing = holderMap.get(key);
    if (existing) return existing;
    const created: PettyCashHolderSummary = {
      holderKey: key,
      holderName: cleanName,
      cashReceived: 0,
      cashReturned: 0,
      adjustments: 0,
      spentFromOtherCosts: 0,
      balance: 0,
      entryCount: 0,
      costCount: 0,
      lastActivityDate: '',
    };
    holderMap.set(key, created);
    return created;
  };

  for (const entry of entries) {
    if (projFilter && entry.projectId !== projFilter) continue;
    const key = normalizePersonKey(entry.holderName);
    if (!key) continue;
    const h = ensureHolder(entry.holderName);
    const amt = safeNum(entry.amount);
    if (entry.entryType === 'Received') {
      h.cashReceived = round2(h.cashReceived + Math.abs(amt));
    } else if (entry.entryType === 'Returned') {
      h.cashReturned = round2(h.cashReturned + Math.abs(amt));
    } else {
      h.adjustments = round2(h.adjustments + amt);
    }
    h.entryCount += 1;
    const dt = entry.entryDate || (entry.updatedAt || '').slice(0, 10);
    if (dt && dt > h.lastActivityDate) h.lastActivityDate = dt;
  }

  let unmappedCostsCount = 0;
  let unmappedCostsAmount = 0;

  for (const cost of otherCosts) {
    if (projFilter && cost.projectId !== projFilter) continue;
    const amt = getOtherCostApplicableAmount(cost, costBasis);
    const key = normalizePersonKey(cost.paidBy);
    if (!key) {
      unmappedCostsCount += 1;
      unmappedCostsAmount = round2(unmappedCostsAmount + amt);
      continue;
    }
    const h = ensureHolder(cost.paidBy || '');
    h.spentFromOtherCosts = round2(h.spentFromOtherCosts + amt);
    h.costCount += 1;
    const dt = cost.costDate || (cost.updatedAt || '').slice(0, 10);
    if (dt && dt > h.lastActivityDate) h.lastActivityDate = dt;
  }

  let totalReceived = 0;
  let totalReturned = 0;
  let totalAdjustments = 0;
  let totalSpent = 0;

  const holders = Array.from(holderMap.values()).map((h) => {
    h.balance = round2(h.cashReceived - h.cashReturned + h.adjustments - h.spentFromOtherCosts);
    totalReceived = round2(totalReceived + h.cashReceived);
    totalReturned = round2(totalReturned + h.cashReturned);
    totalAdjustments = round2(totalAdjustments + h.adjustments);
    totalSpent = round2(totalSpent + h.spentFromOtherCosts);
    return h;
  });

  holders.sort((a, b) => a.holderName.localeCompare(b.holderName));

  return {
    holders,
    totalReceived,
    totalReturned,
    totalAdjustments,
    totalSpent,
    netBalance: round2(totalReceived - totalReturned + totalAdjustments - totalSpent),
    unmappedCostsCount,
    unmappedCostsAmount,
  };
}

export interface PettyCashStatementRow {
  id: string;
  source: 'ledger' | 'other_cost';
  ref: string;
  date: string;
  sortKey: string;
  holderName: string;
  typeLabel: string; // 'Received' | 'Returned' | 'Adjustment' | 'Expense (Other Cost)'
  description: string;
  projectId: string;
  referenceRef: string;
  inflow: number;
  outflow: number;
  delta: number;
  runningBalance: number;
  sourceId: string;
}

/**
 * Builds a chronological unified statement combining Petty Cash entries and mapped OtherProjectCost expenses,
 * with a running balance (computed within the selected holder or across all holders).
 */
export function buildPettyCashStatement(
  entries: PettyCashEntry[],
  otherCosts: OtherProjectCost[],
  options: {
    holderFilter?: string | 'All';
    projectId?: string | 'All';
    costBasis?: GstCostBasis;
  } = {}
): PettyCashStatementRow[] {
  const holderKey =
    options.holderFilter && options.holderFilter !== 'All'
      ? normalizePersonKey(options.holderFilter)
      : null;
  const projFilter = options.projectId && options.projectId !== 'All' ? options.projectId : null;
  const costBasis = options.costBasis ?? 'incl_gst';

  const raw: Array<Omit<PettyCashStatementRow, 'runningBalance'>> = [];

  for (const e of entries) {
    if (projFilter && e.projectId !== projFilter) continue;
    const key = normalizePersonKey(e.holderName);
    if (!key) continue;
    if (holderKey && key !== holderKey) continue;
    const delta = getPettyCashEntryDelta(e);
    raw.push({
      id: `pc_${e.id}`,
      source: 'ledger',
      ref: e.entryRef,
      date: e.entryDate || '',
      sortKey: `${e.entryDate || '0000-00-00'}_${e.createdAt || ''}_0_${e.entryRef}`,
      holderName: e.holderName.trim(),
      typeLabel: e.entryType,
      description: e.description || e.remarks || e.entryType,
      projectId: e.projectId || '',
      referenceRef: e.referenceRef || e.method || '',
      inflow: delta > 0 ? round2(delta) : 0,
      outflow: delta < 0 ? round2(Math.abs(delta)) : 0,
      delta,
      sourceId: e.id,
    });
  }

  for (const c of otherCosts) {
    if (projFilter && c.projectId !== projFilter) continue;
    const key = normalizePersonKey(c.paidBy);
    if (!key) continue;
    if (holderKey && key !== holderKey) continue;
    const amt = getOtherCostApplicableAmount(c, costBasis);
    raw.push({
      id: `oc_${c.id}`,
      source: 'other_cost',
      ref: c.costRef,
      date: c.costDate || '',
      sortKey: `${c.costDate || '0000-00-00'}_${c.createdAt || ''}_1_${c.costRef}`,
      holderName: (c.paidBy || '').trim(),
      typeLabel: 'Expense (Other Cost)',
      description: c.description || c.category,
      projectId: c.projectId || '',
      referenceRef: c.vendorName || c.category,
      inflow: 0,
      outflow: amt,
      delta: round2(-amt),
      sourceId: c.id,
    });
  }

  raw.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  let running = 0;
  return raw.map((row) => {
    running = round2(running + row.delta);
    return {
      ...row,
      runningBalance: running,
    };
  });
}

