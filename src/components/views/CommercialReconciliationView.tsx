import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Eye,
  Link2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { PaymentRecord, PurchaseOrder } from '../../types';
import {
  computeCommercialReconciliation,
  type RemarkMismatchReason,
} from '../../utils/commercialReconciliation';
import { generateSequentialCode, round2, safeNum } from '../../utils/commercialCalculations';
import { formatCurrency, formatDateShort, generateUid, nowIso, todayIsoDate } from '../../utils/formatters';
import { ConfirmDialog } from '../ui/ConfirmDialog';

type ReconTab = 'cross_project' | 'overpaid' | 'remarks' | 'unallocated';

export const CommercialReconciliationView: React.FC = () => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    settings,
    canEdit,
    bulkImportPayments,
    bulkImportPurchaseOrders,
    savePayment,
    setRoute,
    pushToast,
  } = useApp();

  const basis = settings.defaultPaymentRequestBasis || 'incl_gst';

  const [tab, setTab] = useState<ReconTab>('cross_project');
  const [search, setSearch] = useState('');
  const [remarkReasonFilter, setRemarkReasonFilter] = useState<RemarkMismatchReason | 'All'>('All');
  const [selectedMismatchIds, setSelectedMismatchIds] = useState<string[]>([]);
  const [selectedStatusSyncIds, setSelectedStatusSyncIds] = useState<string[]>([]);
  const [confirmFixAllCross, setConfirmFixAllCross] = useState(false);
  const [confirmSyncAllStatuses, setConfirmSyncAllStatuses] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  const report = useMemo(
    () => computeCommercialReconciliation({ projects: commercialProjects, purchaseOrders, payments }, basis),
    [commercialProjects, purchaseOrders, payments, basis]
  );

  const q = search.trim().toLowerCase();

  const filteredCross = useMemo(() => {
    if (!q) return report.crossProjectMismatches;
    return report.crossProjectMismatches.filter(
      (m) =>
        m.payment.paymentRef.toLowerCase().includes(q) ||
        m.payment.vendorName.toLowerCase().includes(q) ||
        (m.currentProject?.projectName || '').toLowerCase().includes(q) ||
        m.recommendedProjectName.toLowerCase().includes(q) ||
        m.mismatchedAllocations.some((a) => a.poNumber.toLowerCase().includes(q))
    );
  }, [report.crossProjectMismatches, q]);

  const filteredOverpaid = useMemo(() => {
    if (!q) return report.overpaidPos;
    return report.overpaidPos.filter(
      (o) =>
        o.po.poNumber.toLowerCase().includes(q) ||
        o.po.vendorName.toLowerCase().includes(q) ||
        (o.project?.projectName || '').toLowerCase().includes(q) ||
        o.linkedPayments.some((lp) => lp.paymentRef.toLowerCase().includes(q))
    );
  }, [report.overpaidPos, q]);

  const filteredRemarks = useMemo(() => {
    return report.remarkMismatches.filter((r) => {
      if (remarkReasonFilter !== 'All' && r.reason !== remarkReasonFilter) return false;
      if (!q) return true;
      return (
        r.po.poNumber.toLowerCase().includes(q) ||
        r.po.vendorName.toLowerCase().includes(q) ||
        (r.project?.projectName || '').toLowerCase().includes(q) ||
        r.remarks.toLowerCase().includes(q)
      );
    });
  }, [report.remarkMismatches, remarkReasonFilter, q]);

  const filteredUnallocated = useMemo(() => {
    if (!q) return report.unallocatedPayments;
    return report.unallocatedPayments.filter(
      (u) =>
        u.payment.paymentRef.toLowerCase().includes(q) ||
        u.payment.vendorName.toLowerCase().includes(q) ||
        (u.project?.projectName || '').toLowerCase().includes(q) ||
        u.candidatePos.some((c) => c.po.poNumber.toLowerCase().includes(q))
    );
  }, [report.unallocatedPayments, q]);

  const safeSingleTargetMismatches = useMemo(
    () => report.crossProjectMismatches.filter((m) => !m.isMultiProjectAllocation && m.recommendedProjectId),
    [report.crossProjectMismatches]
  );

  const alignPaymentsToPoProject = async (ids: string[]) => {
    if (!canEdit || ids.length === 0) return;
    const idSet = new Set(ids);
    const ts = nowIso();
    const updated: PaymentRecord[] = [];
    for (const m of report.crossProjectMismatches) {
      if (!idSet.has(m.payment.id) || !m.recommendedProjectId) continue;
      updated.push({
        ...m.payment,
        projectId: m.recommendedProjectId,
        remarks: m.payment.remarks
          ? `${m.payment.remarks} [Project aligned to ${m.recommendedProjectName}]`
          : `Project aligned to ${m.recommendedProjectName}`,
        updatedAt: ts,
      });
    }
    if (updated.length === 0) return;
    setIsBusy(true);
    try {
      await bulkImportPayments(updated);
      setSelectedMismatchIds((prev) => prev.filter((id) => !idSet.has(id)));
      pushToast(`Aligned ${updated.length} payment${updated.length === 1 ? '' : 's'} to matching PO project.`);
    } finally {
      setIsBusy(false);
    }
  };

  const syncPoStatusesToComputed = async (poIds: string[]) => {
    if (!canEdit || poIds.length === 0) return;
    const idSet = new Set(poIds);
    const ts = nowIso();
    const updated: PurchaseOrder[] = [];
    for (const item of report.remarkMismatches) {
      if (!idSet.has(item.po.id)) continue;
      if (item.manualStatus === item.computedStatus) continue;
      updated.push({
        ...item.po,
        status: item.computedStatus,
        updatedAt: ts,
      });
    }
    if (updated.length === 0) {
      pushToast('Selected POs already match their computed payment status.', 'info');
      return;
    }
    setIsBusy(true);
    try {
      await bulkImportPurchaseOrders(updated);
      setSelectedStatusSyncIds((prev) => prev.filter((id) => !idSet.has(id)));
      pushToast(`Synced status on ${updated.length} PO${updated.length === 1 ? '' : 's'} to linked payments.`);
    } finally {
      setIsBusy(false);
    }
  };

  const quickRecordPaymentForRemark = async (issue: typeof report.remarkMismatches[number]) => {
    if (!canEdit) return;
    const amountToRecord =
      issue.remarkParsedPaid !== null
        ? round2(issue.remarkParsedPaid - issue.actualPaid)
        : round2(Math.max(0, issue.applicableValue - issue.actualPaid));
    if (amountToRecord <= 0.01) {
      pushToast('No positive difference to record for this PO.', 'info');
      return;
    }
    const ts = nowIso();
    const ref = generateSequentialCode(payments.map((p) => p.paymentRef), 'PAY');
    await savePayment({
      id: generateUid('pay'),
      paymentRef: ref,
      paymentDate: todayIsoDate(),
      projectId: issue.po.projectId,
      vendorName: issue.po.vendorName,
      description: `Reconciled from PO ${issue.po.poNumber} remark`,
      category: 'Material',
      amount: amountToRecord,
      method: 'Bank Transfer',
      transactionRef: '',
      status: 'Posted',
      allocations: [{ poId: issue.po.id, amount: amountToRecord }],
      remarks: `Created during audit reconciliation. PO remark: ${issue.remarks || '—'}`,
      createdAt: ts,
      updatedAt: ts,
    });
    pushToast(`Posted ${ref} (${formatCurrency(amountToRecord, settings)}) linked to ${issue.po.poNumber}.`);
  };

  const quickLinkUnallocatedPayment = async (
    payment: PaymentRecord,
    po: PurchaseOrder,
    outstandingAmount: number
  ) => {
    if (!canEdit) return;
    const existingAllocated = (payment.allocations || []).reduce((a, x) => a + safeNum(x.amount), 0);
    const remaining = round2(Math.max(0, safeNum(payment.amount) - existingAllocated));
    const linkAmt = round2(Math.min(remaining, Math.max(0, outstandingAmount)));
    if (linkAmt <= 0.01) return;

    const existingIdx = (payment.allocations || []).findIndex((a) => a.poId === po.id);
    const nextAllocs =
      existingIdx >= 0
        ? payment.allocations.map((a, i) =>
            i === existingIdx ? { ...a, amount: round2(safeNum(a.amount) + linkAmt) } : a
          )
        : [...(payment.allocations || []), { poId: po.id, amount: linkAmt }];

    await savePayment({
      ...payment,
      projectId: po.projectId,
      allocations: nextAllocs,
      updatedAt: nowIso(),
    });
    pushToast(`Linked ${formatCurrency(linkAmt, settings)} from ${payment.paymentRef} to PO ${po.poNumber}.`);
  };

  const toggleAllVisibleMismatch = () => {
    const visibleIds = filteredCross.filter((m) => !m.isMultiProjectAllocation).map((m) => m.payment.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedMismatchIds.includes(id));
    if (allSelected) {
      setSelectedMismatchIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedMismatchIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const toggleAllVisibleRemarks = () => {
    const visibleIds = filteredRemarks
      .filter((r) => r.manualStatus !== r.computedStatus)
      .map((r) => r.po.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedStatusSyncIds.includes(id));
    if (allSelected) {
      setSelectedStatusSyncIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedStatusSyncIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Data Reconciliation &amp; Audit</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Detect and resolve cross-project PO payment mismatches, overpaid POs, remark vs payment discrepancies, and unallocated vouchers.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setRoute('comm_pos')}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            PO Register
          </button>
          <button
            type="button"
            onClick={() => setRoute('comm_payments')}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Payment Register
          </button>
        </div>
      </div>

      {!canEdit && (
        <div className="flex items-center gap-2 rounded-md border border-slate-300 bg-slate-100 px-3 py-2 text-xs text-slate-700">
          <Eye className="h-4 w-4 shrink-0 text-slate-600" />
          <span>
            <strong>View-Only Access:</strong> You can inspect every audit finding and export reports, but fixing or updating records requires Editor or Owner permission.
          </span>
        </div>
      )}

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => setTab('cross_project')}
          className={`rounded-lg border p-3.5 text-left transition-colors ${
            tab === 'cross_project'
              ? 'border-amber-500 bg-amber-50/70'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
            <span>Cross-Project Mismatches</span>
            <Link2 className="h-3.5 w-3.5 text-amber-700" />
          </div>
          <div className={`mt-1 text-lg font-bold tabular-nums ${report.crossProjectMismatches.length > 0 ? 'text-amber-800' : 'text-emerald-700'}`}>
            {report.crossProjectMismatches.length}
          </div>
          <div className="text-[10px] text-slate-500 tabular-nums">
            Value: {formatCurrency(report.crossProjectTotalAmount, settings)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('overpaid')}
          className={`rounded-lg border p-3.5 text-left transition-colors ${
            tab === 'overpaid'
              ? 'border-red-500 bg-red-50/70'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
            <span>Overpaid POs</span>
            <ShieldAlert className="h-3.5 w-3.5 text-red-700" />
          </div>
          <div className={`mt-1 text-lg font-bold tabular-nums ${report.overpaidPos.length > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
            {report.overpaidPos.length}
          </div>
          <div className="text-[10px] text-slate-500 tabular-nums">
            Excess: {formatCurrency(report.overpaidTotalAmount, settings)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('remarks')}
          className={`rounded-lg border p-3.5 text-left transition-colors ${
            tab === 'remarks'
              ? 'border-indigo-500 bg-indigo-50/70'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
            <span>Remark / Status Mismatches</span>
            <AlertTriangle className="h-3.5 w-3.5 text-indigo-700" />
          </div>
          <div className={`mt-1 text-lg font-bold tabular-nums ${report.remarkMismatches.length > 0 ? 'text-indigo-800' : 'text-emerald-700'}`}>
            {report.remarkMismatches.length}
          </div>
          <div className="text-[10px] text-slate-500">
            Remarks or manual status differ from payments
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('unallocated')}
          className={`rounded-lg border p-3.5 text-left transition-colors ${
            tab === 'unallocated'
              ? 'border-teal-600 bg-teal-50/60'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
            <span>Unallocated Payments</span>
            <Wallet className="h-3.5 w-3.5 text-teal-700" />
          </div>
          <div className="mt-1 text-lg font-bold tabular-nums text-slate-900">
            {report.unallocatedPayments.length}
          </div>
          <div className="text-[10px] text-slate-500 tabular-nums">
            Unlinked: {formatCurrency(report.unallocatedTotalAmount, settings)}
          </div>
        </button>
      </div>

      {/* Filter / Search Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PO#, payment ref, vendor, project, remarks…"
              className="w-full rounded border border-slate-300 py-1.5 pl-8 pr-2 text-xs"
            />
          </div>
          {tab === 'remarks' && (
            <select
              value={remarkReasonFilter}
              onChange={(e) => setRemarkReasonFilter(e.target.value as RemarkMismatchReason | 'All')}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="All">All Discrepancy Types</option>
              <option value="remark_amount_diff">Remark Amount Differs</option>
              <option value="remark_paid_zero_linked">Remark Claims Paid (₹0 Linked)</option>
              <option value="status_vs_payments">PO Status vs Payments</option>
            </select>
          )}
        </div>

        {/* Context Bulk Actions */}
        {canEdit && tab === 'cross_project' && report.crossProjectMismatches.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {selectedMismatchIds.length > 0 && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => alignPaymentsToPoProject(selectedMismatchIds)}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Align Selected ({selectedMismatchIds.length})
              </button>
            )}
            <button
              type="button"
              disabled={isBusy || safeSingleTargetMismatches.length === 0}
              onClick={() => setConfirmFixAllCross(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Align All Safe Matches ({safeSingleTargetMismatches.length})
            </button>
          </div>
        )}

        {canEdit && tab === 'remarks' && report.remarkMismatches.some((r) => r.manualStatus !== r.computedStatus) && (
          <div className="flex flex-wrap items-center gap-2">
            {selectedStatusSyncIds.length > 0 && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => syncPoStatusesToComputed(selectedStatusSyncIds)}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
              >
                Sync Selected Status ({selectedStatusSyncIds.length})
              </button>
            )}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setConfirmSyncAllStatuses(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-indigo-400 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-900 hover:bg-indigo-100 disabled:opacity-50"
            >
              Sync All PO Statuses to Payments
            </button>
          </div>
        )}
      </div>

      {/* Tab 1: Cross-Project PO Payment Mismatches */}
      {tab === 'cross_project' && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full min-w-[980px] text-left text-xs">
            <thead className="bg-slate-50 text-[11px] text-slate-600">
              <tr>
                <th className="w-9 px-3 py-2.5 text-center">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={
                      filteredCross.some((m) => !m.isMultiProjectAllocation) &&
                      filteredCross
                        .filter((m) => !m.isMultiProjectAllocation)
                        .every((m) => selectedMismatchIds.includes(m.payment.id))
                    }
                    onChange={toggleAllVisibleMismatch}
                    className="accent-teal-700"
                  />
                </th>
                <th className="px-3 py-2.5">Payment Ref</th>
                <th className="px-3 py-2.5">Date</th>
                <th className="px-3 py-2.5">Vendor</th>
                <th className="px-3 py-2.5">Current Project</th>
                <th className="px-3 py-2.5">Linked PO(s) → Actual PO Project</th>
                <th className="px-3 py-2.5 text-right">Amount</th>
                <th className="px-3 py-2.5 text-right">Fix</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredCross.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-emerald-700">
                    <ShieldCheck className="mx-auto mb-1.5 h-6 w-6" />
                    No cross-project PO payment mismatches found.
                  </td>
                </tr>
              ) : (
                filteredCross.map((m) => {
                  const isChecked = selectedMismatchIds.includes(m.payment.id);
                  return (
                    <tr key={m.key} className={isChecked ? 'bg-amber-50/40' : 'hover:bg-slate-50'}>
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          disabled={!canEdit || m.isMultiProjectAllocation}
                          checked={isChecked}
                          onChange={() =>
                            setSelectedMismatchIds((prev) =>
                              prev.includes(m.payment.id)
                                ? prev.filter((id) => id !== m.payment.id)
                                : [...prev, m.payment.id]
                            )
                          }
                          className="accent-teal-700"
                        />
                      </td>
                      <td className="px-3 py-2 font-semibold text-slate-900">{m.payment.paymentRef}</td>
                      <td className="px-3 py-2 text-slate-600">{formatDateShort(m.payment.paymentDate)}</td>
                      <td className="px-3 py-2 text-slate-800">{m.payment.vendorName}</td>
                      <td className="px-3 py-2">
                        <span className="rounded bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-800">
                          {m.currentProject
                            ? `${m.currentProject.projectCode} · ${m.currentProject.projectName}`
                            : m.payment.projectId}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-[11px]">
                        <div className="space-y-1">
                          {m.mismatchedAllocations.map((a) => (
                            <div key={a.poId} className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-semibold text-slate-800">{a.poNumber}</span>
                              <ArrowRight className="h-3 w-3 text-slate-400" />
                              <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-800">
                                {a.poProjectCode ? `${a.poProjectCode} · ` : ''}{a.poProjectName}
                              </span>
                            </div>
                          ))}
                          {m.isMultiProjectAllocation && (
                            <div className="text-[10px] font-medium text-amber-800">
                              Spans multiple projects — review manually in Payment Register.
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">
                        {formatCurrency(m.payment.amount, settings)}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {canEdit && !m.isMultiProjectAllocation && m.recommendedProjectId ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => alignPaymentsToPoProject([m.payment.id])}
                            className="inline-flex items-center gap-1 rounded border border-teal-700 bg-white px-2.5 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                          >
                            Align Project
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-400">
                            {m.isMultiProjectAllocation ? 'Manual' : 'View only'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab 2: Overpaid POs */}
      {tab === 'overpaid' && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full min-w-[960px] text-left text-xs">
            <thead className="bg-slate-50 text-[11px] text-slate-600">
              <tr>
                <th className="px-3 py-2.5">PO No.</th>
                <th className="px-3 py-2.5">Project</th>
                <th className="px-3 py-2.5">Vendor</th>
                <th className="px-3 py-2.5 text-right">PO Value ({basis === 'incl_gst' ? 'Incl. GST' : 'Excl. GST'})</th>
                <th className="px-3 py-2.5 text-right">Posted Paid</th>
                <th className="px-3 py-2.5 text-right">Overpaid By</th>
                <th className="px-3 py-2.5">Linked Payments</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredOverpaid.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-emerald-700">
                    <ShieldCheck className="mx-auto mb-1.5 h-6 w-6" />
                    No overpaid POs detected.
                  </td>
                </tr>
              ) : (
                filteredOverpaid.map((o) => (
                  <tr key={o.po.id} className="hover:bg-red-50/30">
                    <td className="px-3 py-2 font-semibold text-slate-900">{o.po.poNumber}</td>
                    <td className="px-3 py-2 text-slate-700">
                      {o.project ? `${o.project.projectCode} · ${o.project.projectName}` : '—'}
                    </td>
                    <td className="px-3 py-2 text-slate-800">{o.po.vendorName}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatCurrency(o.applicableValue, settings)}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums text-emerald-700">
                      {formatCurrency(o.actualPaid, settings)}
                    </td>
                    <td className="px-3 py-2 text-right font-bold tabular-nums text-red-700">
                      +{formatCurrency(o.overpaidAmount, settings)}
                    </td>
                    <td className="px-3 py-2 text-[11px] text-slate-600">
                      {o.linkedPayments.map((lp) => `${lp.paymentRef} (${formatCurrency(lp.allocatedAmount, settings)})`).join(', ')}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setRoute('comm_payments')}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Review Payments
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab 3: Remark & Status Mismatches */}
      {tab === 'remarks' && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full min-w-[1060px] text-left text-xs">
            <thead className="bg-slate-50 text-[11px] text-slate-600">
              <tr>
                <th className="w-9 px-3 py-2.5 text-center">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={
                      filteredRemarks.some((r) => r.manualStatus !== r.computedStatus) &&
                      filteredRemarks
                        .filter((r) => r.manualStatus !== r.computedStatus)
                        .every((r) => selectedStatusSyncIds.includes(r.po.id))
                    }
                    onChange={toggleAllVisibleRemarks}
                    className="accent-teal-700"
                  />
                </th>
                <th className="px-3 py-2.5">PO No.</th>
                <th className="px-3 py-2.5">Project / Vendor</th>
                <th className="px-3 py-2.5">Discrepancy</th>
                <th className="px-3 py-2.5 text-right">PO Value</th>
                <th className="px-3 py-2.5 text-right">Remark Hint</th>
                <th className="px-3 py-2.5 text-right">Linked Paid</th>
                <th className="px-3 py-2.5">Status (Saved → Live)</th>
                <th className="px-3 py-2.5 text-right">Quick Fix</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRemarks.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-emerald-700">
                    <ShieldCheck className="mx-auto mb-1.5 h-6 w-6" />
                    No remark or status mismatches found.
                  </td>
                </tr>
              ) : (
                filteredRemarks.map((r) => {
                  const statusDiffers = r.manualStatus !== r.computedStatus;
                  const canRecordGap =
                    canEdit &&
                    r.reason !== 'status_vs_payments' &&
                    ((r.remarkParsedPaid !== null && r.remarkParsedPaid > r.actualPaid + 1) ||
                      (r.remarkParsedPaid === null && r.applicableValue > r.actualPaid + 1));
                  return (
                    <tr key={r.po.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          disabled={!canEdit || !statusDiffers}
                          checked={selectedStatusSyncIds.includes(r.po.id)}
                          onChange={() =>
                            setSelectedStatusSyncIds((prev) =>
                              prev.includes(r.po.id)
                                ? prev.filter((id) => id !== r.po.id)
                                : [...prev, r.po.id]
                            )
                          }
                          className="accent-teal-700"
                        />
                      </td>
                      <td className="px-3 py-2 font-semibold text-slate-900">{r.po.poNumber}</td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-800">{r.po.vendorName}</div>
                        <div className="text-[10px] text-slate-500">
                          {r.project ? `${r.project.projectCode} · ${r.project.projectName}` : '—'}
                        </div>
                      </td>
                      <td className="max-w-[280px] px-3 py-2">
                        <div className="text-[11px] font-medium text-slate-800">{r.summary}</div>
                        {r.remarks && (
                          <div className="mt-0.5 truncate text-[10px] text-slate-500" title={r.remarks}>
                            Remark: {r.remarks}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatCurrency(r.applicableValue, settings)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium text-indigo-800">
                        {r.remarkParsedPaid !== null ? formatCurrency(r.remarkParsedPaid, settings) : '—'}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                        {formatCurrency(r.actualPaid, settings)}
                      </td>
                      <td className="px-3 py-2 text-[11px] whitespace-nowrap">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">{r.manualStatus}</span>
                        {statusDiffers && (
                          <>
                            <ArrowRight className="mx-1 inline h-3 w-3 text-slate-400" />
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-semibold text-indigo-800">
                              {r.computedStatus}
                            </span>
                          </>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {canEdit && statusDiffers && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => syncPoStatusesToComputed([r.po.id])}
                              className="rounded border border-indigo-300 bg-white px-2 py-1 text-[10px] font-medium text-indigo-800 hover:bg-indigo-50"
                            >
                              Sync Status
                            </button>
                          )}
                          {canRecordGap && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => quickRecordPaymentForRemark(r)}
                              className="rounded border border-emerald-400 bg-emerald-50 px-2 py-1 text-[10px] font-medium text-emerald-900 hover:bg-emerald-100"
                              title="Post missing payment entry linked to this PO"
                            >
                              + Post Gap
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab 4: Unallocated Payments */}
      {tab === 'unallocated' && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full min-w-[960px] text-left text-xs">
            <thead className="bg-slate-50 text-[11px] text-slate-600">
              <tr>
                <th className="px-3 py-2.5">Payment Ref</th>
                <th className="px-3 py-2.5">Date</th>
                <th className="px-3 py-2.5">Project</th>
                <th className="px-3 py-2.5">Vendor</th>
                <th className="px-3 py-2.5 text-right">Unallocated</th>
                <th className="px-3 py-2.5">Suggested Matching PO(s)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredUnallocated.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-emerald-700">
                    <ShieldCheck className="mx-auto mb-1.5 h-6 w-6" />
                    Every active payment is fully allocated to a PO.
                  </td>
                </tr>
              ) : (
                filteredUnallocated.map((u) => (
                  <tr key={u.payment.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-semibold text-slate-900">{u.payment.paymentRef}</td>
                    <td className="px-3 py-2 text-slate-600">{formatDateShort(u.payment.paymentDate)}</td>
                    <td className="px-3 py-2 text-slate-700">
                      {u.project ? `${u.project.projectCode} · ${u.project.projectName}` : '—'}
                    </td>
                    <td className="px-3 py-2 text-slate-800">{u.payment.vendorName}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums text-amber-800">
                      {formatCurrency(u.unallocatedAmount, settings)}
                    </td>
                    <td className="px-3 py-2">
                      {u.candidatePos.length === 0 ? (
                        <span className="text-[11px] text-slate-400">No open PO with matching vendor name</span>
                      ) : (
                        <div className="space-y-1.5">
                          {u.candidatePos.map((c) => (
                            <div
                              key={c.po.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px]"
                            >
                              <div>
                                <span className="font-mono font-semibold text-slate-900">{c.po.poNumber}</span>
                                <span className="ml-1.5 text-slate-500">
                                  ({c.projectName} · Outstd {formatCurrency(c.outstandingAmount, settings)})
                                </span>
                                <span className="ml-1.5 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-800">
                                  {c.matchReason}
                                </span>
                              </div>
                              {canEdit && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    quickLinkUnallocatedPayment(u.payment, c.po, c.outstandingAmount)
                                  }
                                  className="inline-flex items-center gap-1 rounded bg-teal-700 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                                >
                                  <Link2 className="h-3 w-3" /> Link to PO
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={confirmFixAllCross}
        onCancel={() => setConfirmFixAllCross(false)}
        onConfirm={async () => {
          const ids = safeSingleTargetMismatches.map((m) => m.payment.id);
          setConfirmFixAllCross(false);
          await alignPaymentsToPoProject(ids);
        }}
        title="Align All Safe Cross-Project Payments?"
        message={`This updates projectId on ${safeSingleTargetMismatches.length} payment(s) to match their linked PO's project. Multi-project split payments are skipped so you can review them manually.`}
        confirmLabel="Align Payments"
        destructive={false}
      />

      <ConfirmDialog
        open={confirmSyncAllStatuses}
        onCancel={() => setConfirmSyncAllStatuses(false)}
        onConfirm={async () => {
          const ids = report.remarkMismatches
            .filter((r) => r.manualStatus !== r.computedStatus)
            .map((r) => r.po.id);
          setConfirmSyncAllStatuses(false);
          await syncPoStatusesToComputed(ids);
        }}
        title="Sync All PO Statuses to Linked Payments?"
        message="This updates the saved status field on all mismatched POs to match their live computed status from linked posted payments (Open / Partially Paid / Fully Paid)."
        confirmLabel="Sync Statuses"
        destructive={false}
      />
    </div>
  );
};
