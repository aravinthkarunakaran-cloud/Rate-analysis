import type {
  CommercialProject,
  GstCostBasis,
  PaymentRecord,
  PurchaseOrder,
  PurchaseOrderStatus,
} from '../types';
import {
  computePoSnapshot,
  getPaymentUnallocated,
  round2,
  safeNum,
} from './commercialCalculations';

export interface CrossProjectMismatch {
  key: string; // `${payment.id}`
  payment: PaymentRecord;
  currentProject: CommercialProject | undefined;
  mismatchedAllocations: Array<{
    poId: string;
    poNumber: string;
    poProjectId: string;
    poProjectCode: string;
    poProjectName: string;
    amount: number;
  }>;
  recommendedProjectId: string | null;
  recommendedProjectName: string;
  isMultiProjectAllocation: boolean;
  totalAllocatedAmount: number;
}

export interface OverpaidPoIssue {
  po: PurchaseOrder;
  project: CommercialProject | undefined;
  applicableValue: number;
  actualPaid: number;
  overpaidAmount: number;
  linkedPaymentCount: number;
  linkedPayments: Array<{
    paymentId: string;
    paymentRef: string;
    paymentDate: string;
    allocatedAmount: number;
    status: PaymentRecord['status'];
  }>;
}

export type RemarkMismatchReason =
  | 'remark_amount_diff'
  | 'remark_paid_zero_linked'
  | 'status_vs_payments';

export interface RemarkMismatchIssue {
  po: PurchaseOrder;
  project: CommercialProject | undefined;
  reason: RemarkMismatchReason;
  applicableValue: number;
  actualPaid: number;
  remarkParsedPaid: number | null;
  difference: number | null; // remarkParsedPaid - actualPaid when numeric
  manualStatus: PurchaseOrderStatus;
  computedStatus: PurchaseOrderStatus;
  remarks: string;
  summary: string;
}

export interface UnallocatedPaymentIssue {
  payment: PaymentRecord;
  project: CommercialProject | undefined;
  unallocatedAmount: number;
  candidatePos: Array<{
    po: PurchaseOrder;
    projectName: string;
    outstandingAmount: number;
    matchReason: string;
  }>;
}

export interface CommercialReconciliationReport {
  crossProjectMismatches: CrossProjectMismatch[];
  crossProjectTotalAmount: number;
  overpaidPos: OverpaidPoIssue[];
  overpaidTotalAmount: number;
  remarkMismatches: RemarkMismatchIssue[];
  unallocatedPayments: UnallocatedPaymentIssue[];
  unallocatedTotalAmount: number;
  totalActionableIssues: number;
}

/**
 * Extracts an explicit paid amount mentioned inside free-text PO remarks
 * (e.g. "Amount paid: 1,25,000", "Paid Rs. 45000", "Total paid ₹12,500.50").
 * Returns null when no reliable numeric paid hint is present.
 */
export function parseRemarkPaidAmount(remarks: string): number | null {
  if (!remarks || !remarks.trim()) return null;
  const text = remarks.trim();

  // Match explicit "amount paid" / "total paid" / "paid amount" / "paid rs/₹" expressions
  const patterns: RegExp[] = [
    /(?:total\s+amount\s+paid|amount\s+paid|amt\.?\s*paid|paid\s+amount|paid\s+amt\.?|total\s+paid|advance\s+paid|payment\s+done|paid\s+of|paid\s*[:=-])\s*[:=-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i,
    /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)\s*(?:paid|already\s+paid|released|settled)/i,
    /\bpaid\s+(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/i,
  ];

  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const cleaned = m[1].replace(/,/g, '');
      const val = Number(cleaned);
      if (Number.isFinite(val) && val > 0) {
        return round2(val);
      }
    }
  }
  return null;
}

export function remarkClaimsPaid(remarks: string): boolean {
  if (!remarks || !remarks.trim()) return false;
  const lower = remarks.toLowerCase();
  if (/(not\s+paid|unpaid|to\s+be\s+paid|pending\s+payment|balance\s+pending\s+full|cancel)/i.test(lower)) {
    return false;
  }
  return /\b(amount\s*paid|amt\.?\s*paid|paid\s*in\s*full|fully\s*paid|full\s*paid|payment\s*done|payment\s*cleared|settled\s*in\s*full|already\s*paid|paid\s*via|paid\s*by|paid\s*on|paid\s*through)\b/i.test(
    lower
  );
}

function normalizeVendor(v: string): string {
  return (v || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function computeCommercialReconciliation(
  data: {
    projects: CommercialProject[];
    purchaseOrders: PurchaseOrder[];
    payments: PaymentRecord[];
  },
  basis: GstCostBasis = 'incl_gst'
): CommercialReconciliationReport {
  const projMap = new Map(data.projects.map((p) => [p.id, p]));
  const poMap = new Map(data.purchaseOrders.map((po) => [po.id, po]));

  // 1. Cross-project PO payment mismatches
  const crossProjectMismatches: CrossProjectMismatch[] = [];
  for (const payment of data.payments) {
    if (payment.status === 'Reversed' || payment.reversesPaymentId) continue;
    const allocs = payment.allocations || [];
    if (allocs.length === 0) continue;

    const mismatched: CrossProjectMismatch['mismatchedAllocations'] = [];
    const targetProjectIds = new Set<string>();
    let totalAlloc = 0;

    for (const a of allocs) {
      if (!a.poId || safeNum(a.amount) === 0) continue;
      const po = poMap.get(a.poId);
      if (!po) continue;
      totalAlloc += safeNum(a.amount);
      targetProjectIds.add(po.projectId);
      if (po.projectId !== payment.projectId) {
        const poProj = projMap.get(po.projectId);
        mismatched.push({
          poId: po.id,
          poNumber: po.poNumber,
          poProjectId: po.projectId,
          poProjectCode: poProj?.projectCode || '',
          poProjectName: poProj?.projectName || po.projectId,
          amount: round2(safeNum(a.amount)),
        });
      }
    }

    if (mismatched.length > 0) {
      const uniqueTargets = Array.from(targetProjectIds);
      const isMulti = uniqueTargets.length > 1;
      const recommendedProjectId = mismatched[0]?.poProjectId || null;
      const recProj = recommendedProjectId ? projMap.get(recommendedProjectId) : undefined;
      crossProjectMismatches.push({
        key: payment.id,
        payment,
        currentProject: projMap.get(payment.projectId),
        mismatchedAllocations: mismatched,
        recommendedProjectId,
        recommendedProjectName: recProj
          ? `${recProj.projectCode} · ${recProj.projectName}`
          : recommendedProjectId || 'Unknown',
        isMultiProjectAllocation: isMulti,
        totalAllocatedAmount: round2(totalAlloc),
      });
    }
  }

  crossProjectMismatches.sort(
    (a, b) => Math.abs(b.payment.amount) - Math.abs(a.payment.amount)
  );
  const crossProjectTotalAmount = round2(
    crossProjectMismatches.reduce((acc, m) => acc + safeNum(m.payment.amount), 0)
  );

  // Build quick map of posted payments per PO
  const paymentsByPoId = new Map<
    string,
    Array<{
      paymentId: string;
      paymentRef: string;
      paymentDate: string;
      allocatedAmount: number;
      status: PaymentRecord['status'];
    }>
  >();
  for (const pay of data.payments) {
    if (pay.status !== 'Posted') continue;
    for (const a of pay.allocations || []) {
      if (!a.poId || safeNum(a.amount) === 0) continue;
      const list = paymentsByPoId.get(a.poId) || [];
      list.push({
        paymentId: pay.id,
        paymentRef: pay.paymentRef,
        paymentDate: pay.paymentDate,
        allocatedAmount: round2(safeNum(a.amount)),
        status: pay.status,
      });
      paymentsByPoId.set(a.poId, list);
    }
  }

  // 2. Overpaid POs & 3. Remark vs Payment Mismatches
  const overpaidPos: OverpaidPoIssue[] = [];
  const remarkMismatches: RemarkMismatchIssue[] = [];
  const poSnapshotsByVendor = new Map<
    string,
    Array<{ po: PurchaseOrder; projectName: string; outstandingAmount: number }>
  >();

  for (const po of data.purchaseOrders) {
    if (po.status === 'Cancelled') continue;
    const snap = computePoSnapshot(po, data.payments, [], basis);
    const project = projMap.get(po.projectId);
    const applicableValue = snap.applicableValue;
    const actualPaid = snap.actualPaid;

    // Collect open POs for unallocated payment suggestions
    if (snap.outstandingAmount > 0.01) {
      const nv = normalizeVendor(po.vendorName);
      if (nv) {
        const list = poSnapshotsByVendor.get(nv) || [];
        list.push({
          po,
          projectName: project ? `${project.projectCode} · ${project.projectName}` : '—',
          outstandingAmount: snap.outstandingAmount,
        });
        poSnapshotsByVendor.set(nv, list);
      }
    }

    // Overpaid check
    if (actualPaid > applicableValue + 0.01) {
      const linked = paymentsByPoId.get(po.id) || [];
      overpaidPos.push({
        po,
        project,
        applicableValue,
        actualPaid,
        overpaidAmount: round2(actualPaid - applicableValue),
        linkedPaymentCount: linked.length,
        linkedPayments: linked,
      });
    }

    // Remark & status mismatch check
    const parsedPaid = parseRemarkPaidAmount(po.remarks || '');
    const claimsPaid = remarkClaimsPaid(po.remarks || '');
    const computedStatus = snap.effectiveStatus;
    const manualStatus = po.status;

    if (parsedPaid !== null && Math.abs(parsedPaid - actualPaid) > 1) {
      remarkMismatches.push({
        po,
        project,
        reason: 'remark_amount_diff',
        applicableValue,
        actualPaid,
        remarkParsedPaid: parsedPaid,
        difference: round2(parsedPaid - actualPaid),
        manualStatus,
        computedStatus,
        remarks: po.remarks || '',
        summary: `Remark mentions paid ${parsedPaid.toLocaleString('en-IN')}, linked posted payments sum to ${actualPaid.toLocaleString('en-IN')}.`,
      });
    } else if (claimsPaid && actualPaid <= 0.01) {
      remarkMismatches.push({
        po,
        project,
        reason: 'remark_paid_zero_linked',
        applicableValue,
        actualPaid,
        remarkParsedPaid: null,
        difference: null,
        manualStatus,
        computedStatus,
        remarks: po.remarks || '',
        summary: 'Remark indicates payment was made, but ₹0 posted payments are linked.',
      });
    } else if (
      (manualStatus === 'Fully Paid' && actualPaid + 1 < applicableValue && applicableValue > 0.01) ||
      (manualStatus === 'Partially Paid' && actualPaid <= 0.01) ||
      (manualStatus === 'Open' && actualPaid > 1)
    ) {
      remarkMismatches.push({
        po,
        project,
        reason: 'status_vs_payments',
        applicableValue,
        actualPaid,
        remarkParsedPaid: parsedPaid,
        difference: null,
        manualStatus,
        computedStatus,
        remarks: po.remarks || '',
        summary: `PO status is "${manualStatus}" but linked posted payments show "${computedStatus}".`,
      });
    }
  }

  overpaidPos.sort((a, b) => b.overpaidAmount - a.overpaidAmount);
  remarkMismatches.sort((a, b) => {
    const rank = (r: RemarkMismatchReason) =>
      r === 'remark_amount_diff' ? 0 : r === 'remark_paid_zero_linked' ? 1 : 2;
    const rd = rank(a.reason) - rank(b.reason);
    if (rd !== 0) return rd;
    return Math.abs(b.difference ?? 0) - Math.abs(a.difference ?? 0);
  });

  const overpaidTotalAmount = round2(
    overpaidPos.reduce((acc, o) => acc + o.overpaidAmount, 0)
  );

  // 4. Unallocated payments with suggested candidate POs
  const unallocatedPayments: UnallocatedPaymentIssue[] = [];
  for (const pay of data.payments) {
    if (pay.status === 'Reversed' || pay.reversesPaymentId || safeNum(pay.amount) <= 0) continue;
    const unalloc = getPaymentUnallocated(pay);
    if (unalloc <= 0.01) continue;

    const nv = normalizeVendor(pay.vendorName);
    const sameVendorPos = nv ? poSnapshotsByVendor.get(nv) || [] : [];
    const candidatePos = sameVendorPos
      .map((item) => {
        const sameProj = item.po.projectId === pay.projectId;
        const exactAmt = Math.abs(item.outstandingAmount - unalloc) <= 1;
        const matchReason = exactAmt && sameProj
          ? 'Exact amount + vendor + project'
          : exactAmt
            ? 'Exact amount + same vendor'
            : sameProj
              ? 'Same vendor + project'
              : 'Same vendor';
        const score = (exactAmt ? 4 : 0) + (sameProj ? 2 : 0) + 1;
        return { ...item, matchReason, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map(({ score: _score, ...rest }) => rest);

    unallocatedPayments.push({
      payment: pay,
      project: projMap.get(pay.projectId),
      unallocatedAmount: round2(unalloc),
      candidatePos,
    });
  }

  unallocatedPayments.sort((a, b) => b.unallocatedAmount - a.unallocatedAmount);
  const unallocatedTotalAmount = round2(
    unallocatedPayments.reduce((acc, u) => acc + u.unallocatedAmount, 0)
  );

  return {
    crossProjectMismatches,
    crossProjectTotalAmount,
    overpaidPos,
    overpaidTotalAmount,
    remarkMismatches,
    unallocatedPayments,
    unallocatedTotalAmount,
    totalActionableIssues:
      crossProjectMismatches.length + overpaidPos.length + remarkMismatches.length,
  };
}
