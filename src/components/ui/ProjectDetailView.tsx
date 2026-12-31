import React, { useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, FileText, Pencil, Plus, ReceiptText, XCircle } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type {
  CommercialProject,
  CommercialProjectStatus,
  MarginBasisMode,
  PaymentRecord,
  PurchaseOrder,
} from '../../types';
import {
  computeProjectCommercials,
  getPaymentAllocationSum,
  isOtherCostIncludedInMargin,
  MARGIN_MODE_OPTIONS,
} from '../../utils/commercialCalculations';
import { formatCurrency, formatDateShort, nowIso } from '../../utils/formatters';
import { exportProjectCommercialSummaryPdf } from '../../services/commercialPdfService';
import { setPoDrillFilter } from '../../utils/poDrillLink';
import { PaymentRequestModal } from './PaymentRequestModal';
import { EditPaymentModal, EditPoModal } from './CommercialEditModals';

type DetailTab =
  | 'overview'
  | 'pos'
  | 'payments'
  | 'costs'
  | 'outstanding'
  | 'requests'
  | 'summary';

interface ProjectDetailViewProps {
  project: CommercialProject;
  onBack: () => void;
}

export const ProjectDetailView: React.FC<ProjectDetailViewProps> = ({ project, onBack }) => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    paymentRequests,
    settings,
    canEdit,
    setRoute,
    saveCommercialProject,
    savePurchaseOrder,
    savePayment,
  } = useApp();

  const handleToggleStatus = async () => {
    const nextStatus: CommercialProjectStatus = project.status === 'Closed' ? 'Active' : 'Closed';
    try {
      await saveCommercialProject({ ...project, status: nextStatus, updatedAt: nowIso() });
    } catch {
      // Cloud sync error toast already shown by AppContext
    }
  };

  const [tab, setTab] = useState<DetailTab>('overview');
  const [marginMode, setMarginMode] = useState<MarginBasisMode>('po_plus_additional');
  const [prModalOpen, setPrModalOpen] = useState(false);
  const [prPoIds, setPrPoIds] = useState<string[]>([]);
  const [editingPo, setEditingPo] = useState<PurchaseOrder | null>(null);
  const [editingPayment, setEditingPayment] = useState<PaymentRecord | null>(null);

  const poMap = useMemo(() => new Map(purchaseOrders.map((p) => [p.id, p])), [purchaseOrders]);

  const paymentCountByPo = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of payments) {
      const seen = new Set<string>();
      for (const a of p.allocations || []) {
        if (a.poId && !seen.has(a.poId)) {
          seen.add(a.poId);
          map.set(a.poId, (map.get(a.poId) || 0) + 1);
        }
      }
    }
    return map;
  }, [payments]);

  const costCountByPo = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of otherCosts) {
      if (c.linkedPoId) map.set(c.linkedPoId, (map.get(c.linkedPoId) || 0) + 1);
    }
    return map;
  }, [otherCosts]);

  const vendorOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const p of payments) {
      const name = (p.vendorName || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (!byKey.has(key)) byKey.set(key, name);
    }
    return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b));
  }, [payments]);

  const openPoPaidDrill = (po: PurchaseOrder) => {
    const payCount = paymentCountByPo.get(po.id) || 0;
    const costCount = costCountByPo.get(po.id) || 0;
    if (payCount > 0) {
      setPoDrillFilter('comm_payments', { poId: po.id, poNumber: po.poNumber });
      setRoute('comm_payments');
    } else if (costCount > 0) {
      setPoDrillFilter('comm_costs', { poId: po.id, poNumber: po.poNumber });
      setRoute('comm_costs');
    }
  };

  const summary = useMemo(
    () =>
      computeProjectCommercials(project, purchaseOrders, payments, otherCosts, paymentRequests, {
        marginMode,
        defaultCostBasis: settings.defaultCommercialCostBasis || 'excl_gst',
        outstandingBasis: settings.defaultPaymentRequestBasis || 'incl_gst',
      }),
    [project, purchaseOrders, payments, otherCosts, paymentRequests, marginMode, settings]
  );

  const projPos = useMemo(
    () => purchaseOrders.filter((p) => p.projectId === project.id),
    [purchaseOrders, project.id]
  );
  const projPayments = useMemo(
    () => payments.filter((p) => p.projectId === project.id),
    [payments, project.id]
  );
  const projCosts = useMemo(
    () => otherCosts.filter((c) => c.projectId === project.id),
    [otherCosts, project.id]
  );
  const projPrs = useMemo(
    () => paymentRequests.filter((r) => r.projectId === project.id),
    [paymentRequests, project.id]
  );

  const tabs: Array<{ id: DetailTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'pos', label: 'PO Register', count: projPos.length },
    { id: 'payments', label: 'Payments', count: projPayments.length },
    { id: 'costs', label: 'Other Costs', count: projCosts.length },
    { id: 'outstanding', label: 'Outstanding' },
    { id: 'requests', label: 'Payment Requests', count: projPrs.length },
    { id: 'summary', label: 'Summary' },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </button>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-teal-700">{project.projectCode}</span>
              <h1 className="text-lg font-bold text-slate-900">{project.projectName}</h1>
              <span
                className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                  project.status === 'Active'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : project.status === 'On Hold'
                      ? 'border-amber-200 bg-amber-50 text-amber-800'
                      : project.status === 'Completed'
                        ? 'border-sky-200 bg-sky-50 text-sky-800'
                        : 'border-slate-300 bg-slate-200 text-slate-700'
                }`}
              >
                {project.status}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              {project.clientName || 'No client'} · {project.location || 'No location'} · PM: {project.projectManager || 'Unassigned'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleToggleStatus()}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium ${
              project.status === 'Closed'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {project.status === 'Closed' ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" /> Reopen Active
              </>
            ) : (
              <>
                <XCircle className="h-3.5 w-3.5" /> Mark Closed
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setPrPoIds([]);
              setPrModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
          >
            <Plus className="h-3.5 w-3.5" /> Create Payment Request
          </button>
          <button
            type="button"
            onClick={() =>
              exportProjectCommercialSummaryPdf(
                summary,
                projPos,
                projPayments,
                projCosts,
                projPrs,
                settings
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FileText className="h-3.5 w-3.5" /> Export PDF
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`shrink-0 border-b-2 px-3.5 py-2 text-xs font-medium transition-colors ${
              tab === t.id
                ? 'border-teal-700 text-teal-800'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
            {t.count !== undefined && (
              <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {[
              { label: 'Awarded Value', value: formatCurrency(summary.awardedValue, settings) },
              { label: 'Approved Variations', value: formatCurrency(summary.approvedVariationValue, settings) },
              { label: 'Revised Awarded Value', value: formatCurrency(summary.revisedAwardedValue, settings), bold: true },
              { label: 'Target Budget', value: formatCurrency(summary.targetBudget, settings) },
              { label: 'PO Value (Incl. GST)', value: formatCurrency(summary.totalPoValueInclGst, settings) },
              { label: 'Actual Paid (Posted)', value: formatCurrency(summary.totalProjectPaymentsMade, settings), tone: 'emerald' },
              { label: 'Outstanding PO Amt', value: formatCurrency(summary.totalOutstandingPoAmount, settings), tone: 'amber' },
              { label: 'Estimated Project Cost', value: formatCurrency(summary.estimatedProjectCost, settings) },
              {
                label: 'Estimated Profit',
                value: formatCurrency(summary.estimatedProjectProfit, settings),
                tone: summary.estimatedProjectProfit < 0 ? 'red' : 'emerald',
              },
              {
                label: 'Estimated Margin %',
                value: summary.estimatedMarginPercent !== null ? `${summary.estimatedMarginPercent.toFixed(2)}%` : 'N/A',
                bold: true,
              },
            ].map((k) => (
              <div key={k.label} className="rounded-lg border border-slate-200 bg-white p-3.5">
                <div className="text-[11px] text-slate-500">{k.label}</div>
                <div
                  className={`mt-1 text-sm font-bold tabular-nums ${
                    k.tone === 'emerald'
                      ? 'text-emerald-700'
                      : k.tone === 'amber'
                        ? 'text-amber-700'
                        : k.tone === 'red'
                          ? 'text-red-700'
                          : 'text-slate-900'
                  }`}
                >
                  {k.value}
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-800">Project Details & Margin Mode</span>
              <select
                value={marginMode}
                onChange={(e) => setMarginMode(e.target.value as MarginBasisMode)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              >
                {MARGIN_MODE_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 gap-3 text-slate-600 sm:grid-cols-3">
              <div>Start Date: <strong className="text-slate-900">{formatDateShort(project.startDate)}</strong></div>
              <div>Expected Completion: <strong className="text-slate-900">{formatDateShort(project.expectedCompletionDate)}</strong></div>
              <div>Cost GST Basis: <strong className="text-slate-900">{summary.effectiveCostBasis === 'excl_gst' ? 'Before GST (Recoverable)' : 'Including GST'}</strong></div>
            </div>
            {project.remarks && <p className="mt-3 rounded bg-slate-50 p-2.5 text-slate-600">{project.remarks}</p>}
          </div>
        </div>
      )}

      {tab === 'pos' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button type="button" onClick={() => setRoute('comm_pos')} className="text-xs font-medium text-teal-700 hover:underline">
              Manage in PO Register →
            </button>
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] text-slate-600">
                <tr>
                  <th className="px-3 py-2.5">PO No.</th>
                  <th className="px-3 py-2.5">Vendor</th>
                  <th className="px-3 py-2.5 text-right">Before GST</th>
                  <th className="px-3 py-2.5 text-right">Incl. GST</th>
                  <th className="px-3 py-2.5 text-right">Paid</th>
                  <th className="px-3 py-2.5 text-right">Outstanding</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {summary.poSnapshots.length === 0 ? (
                  <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-400">No POs linked to this project.</td></tr>
                ) : (
                  summary.poSnapshots.map((s) => {
                    const payCount = paymentCountByPo.get(s.po.id) || 0;
                    const costCount = costCountByPo.get(s.po.id) || 0;
                    const canDrill = payCount > 0 || costCount > 0;
                    return (
                    <tr key={s.po.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-medium text-slate-900">{s.po.poNumber}</td>
                      <td className="px-3 py-2 text-slate-700">{s.po.vendorName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(s.valueBeforeGst, settings)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(s.totalValueInclGst, settings)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                        {canDrill ? (
                          <button
                            type="button"
                            onClick={() => openPoPaidDrill(s.po)}
                            className="font-medium text-emerald-700 underline decoration-dotted hover:text-emerald-900"
                            title={
                              payCount > 0
                                ? `View ${payCount} matching payment(s) in Payment Register${costCount > 0 ? ` (${costCount} linked cost(s) also exist)` : ''}`
                                : `View ${costCount} linked cost(s) in Other Project Costs`
                            }
                          >
                            {formatCurrency(s.actualPaid, settings)}
                          </button>
                        ) : (
                          formatCurrency(s.actualPaid, settings)
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums text-amber-700">{formatCurrency(s.outstandingAmount, settings)}</td>
                      <td className="px-3 py-2 text-slate-600">{s.effectiveStatus}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => setEditingPo(s.po)}
                              className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                              title="Edit PO or reassign project"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {s.po.status !== 'Cancelled' && (
                            <button
                              type="button"
                              onClick={() => {
                                setPrPoIds([s.po.id]);
                                setPrModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-teal-700 px-2 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-50"
                            >
                              <ReceiptText className="h-3 w-3" /> Request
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
        </div>
      )}

      {tab === 'payments' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button type="button" onClick={() => setRoute('comm_payments')} className="text-xs font-medium text-teal-700 hover:underline">
              Manage in Payment Register →
            </button>
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] text-slate-600">
                <tr>
                  <th className="px-3 py-2.5">Ref</th>
                  <th className="px-3 py-2.5">Date</th>
                  <th className="px-3 py-2.5">Vendor / Payee</th>
                  <th className="px-3 py-2.5">Category</th>
                  <th className="px-3 py-2.5">Allocated PO(s)</th>
                  <th className="px-3 py-2.5 text-right">Amount</th>
                  <th className="px-3 py-2.5 text-right">Allocated</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {projPayments.length === 0 ? (
                  <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-400">No payments recorded for this project.</td></tr>
                ) : (
                  projPayments.map((p) => (
                    <tr key={p.id} className={p.status === 'Reversed' ? 'bg-slate-50/70 text-slate-400' : 'hover:bg-slate-50'}>
                      <td className="px-3 py-2 font-medium text-slate-900">{p.paymentRef}</td>
                      <td className="px-3 py-2 text-slate-600">{formatDateShort(p.paymentDate)}</td>
                      <td className="px-3 py-2 text-slate-700">{p.vendorName}</td>
                      <td className="px-3 py-2 text-slate-600">{p.category}</td>
                      <td className="px-3 py-2 text-[11px] text-slate-600">
                        {(p.allocations || []).length === 0
                          ? <span className="text-slate-400">Unallocated</span>
                          : p.allocations.map((a) => `${poMap.get(a.poId)?.poNumber || a.poId} (${formatCurrency(a.amount, settings)})`).join(', ')}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatCurrency(p.amount, settings)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-600">{formatCurrency(getPaymentAllocationSum(p), settings)}</td>
                      <td className="px-3 py-2">
                        <span className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                          p.status === 'Posted'
                            ? 'bg-emerald-50 text-emerald-700'
                            : p.status === 'Reversed'
                              ? 'bg-red-50 text-red-700'
                              : 'bg-slate-100 text-slate-700'
                        }`}>
                          {p.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {canEdit ? (
                          <button
                            type="button"
                            onClick={() => setEditingPayment(p)}
                            className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                            title="Edit payment or reassign project"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-400">View only</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'costs' && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead className="bg-slate-50 text-[11px] text-slate-600">
              <tr>
                <th className="px-3 py-2.5">Ref</th>
                <th className="px-3 py-2.5">Date</th>
                <th className="px-3 py-2.5">Category</th>
                <th className="px-3 py-2.5">Description</th>
                <th className="px-3 py-2.5 text-right">Before GST</th>
                <th className="px-3 py-2.5">Entry Type</th>
                <th className="px-3 py-2.5">In Margin?</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {projCosts.length === 0 ? (
                <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-400">No additional costs recorded.</td></tr>
              ) : (
                projCosts.map((c) => (
                  <tr key={c.id}>
                    <td className="px-3 py-2 font-medium text-slate-900">{c.costRef}</td>
                    <td className="px-3 py-2 text-slate-600">{formatDateShort(c.costDate)}</td>
                    <td className="px-3 py-2 text-slate-700">{c.category}</td>
                    <td className="px-3 py-2 text-slate-700">{c.description}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(c.amountBeforeGst, settings)}</td>
                    <td className="px-3 py-2">{c.entryType}</td>
                    <td className="px-3 py-2">{isOtherCostIncludedInMargin(c) ? 'Yes' : 'No'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'outstanding' && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full min-w-[740px] text-left text-xs">
            <thead className="bg-slate-50 text-[11px] text-slate-600">
              <tr>
                <th className="px-3 py-2.5">PO No.</th>
                <th className="px-3 py-2.5">Vendor</th>
                <th className="px-3 py-2.5 text-right">Payable (Incl. GST)</th>
                <th className="px-3 py-2.5 text-right">Actual Paid</th>
                <th className="px-3 py-2.5 text-right">Actual Outstd.</th>
                <th className="px-3 py-2.5 text-right">Prior Pending PRs*</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {summary.poSnapshots.map((s) => {
                const payCount = paymentCountByPo.get(s.po.id) || 0;
                const costCount = costCountByPo.get(s.po.id) || 0;
                const canDrill = payCount > 0 || costCount > 0;
                return (
                <tr key={s.po.id}>
                  <td className="px-3 py-2 font-medium text-slate-900">{s.po.poNumber}</td>
                  <td className="px-3 py-2">{s.po.vendorName}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(s.totalValueInclGst, settings)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                    {canDrill ? (
                      <button
                        type="button"
                        onClick={() => openPoPaidDrill(s.po)}
                        className="font-medium text-emerald-700 underline decoration-dotted hover:text-emerald-900"
                        title={
                          payCount > 0
                            ? `View ${payCount} matching payment(s) in Payment Register`
                            : `View ${costCount} linked cost(s) in Other Project Costs`
                        }
                      >
                        {formatCurrency(s.actualPaid, settings)}
                      </button>
                    ) : (
                      formatCurrency(s.actualPaid, settings)
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums text-amber-700">{formatCurrency(s.outstandingAmount, settings)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-500">{formatCurrency(s.priorPendingApprovedRequests, settings)}</td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'requests' && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="bg-slate-50 text-[11px] text-slate-600">
              <tr>
                <th className="px-3 py-2.5">Request No.</th>
                <th className="px-3 py-2.5">Date</th>
                <th className="px-3 py-2.5">Vendor</th>
                <th className="px-3 py-2.5">Type</th>
                <th className="px-3 py-2.5 text-right">Requested</th>
                <th className="px-3 py-2.5">Status (Doc Only)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {projPrs.length === 0 ? (
                <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">No payment requests raised for this project.</td></tr>
              ) : (
                projPrs.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2 font-medium text-slate-900">{r.requestNumber}</td>
                    <td className="px-3 py-2 text-slate-600">{formatDateShort(r.requestDate)}</td>
                    <td className="px-3 py-2">{r.vendorName}</td>
                    <td className="px-3 py-2">{r.isAdvance ? 'Advance' : 'PO-Based'}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatCurrency(r.totalRequestedAmount, settings)}</td>
                    <td className="px-3 py-2">{r.status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'summary' && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 text-xs">
          <h3 className="mb-3 text-sm font-bold text-slate-900">Executive Commercial Reconciliation</h3>
          <div className="divide-y divide-slate-100">
            {[
              ['Awarded Value', formatCurrency(summary.awardedValue, settings)],
              ['Add: Approved Variations', formatCurrency(summary.approvedVariationValue, settings)],
              ['Revised Awarded Value', formatCurrency(summary.revisedAwardedValue, settings)],
              ['PO Cost Basis (' + summary.effectiveCostBasis + ')', formatCurrency(summary.poCostBasisValue, settings)],
              ['Additional Costs Included in Margin', formatCurrency(summary.additionalCostsIncluded, settings)],
              ['Additional Costs Excluded / PO-Linked', formatCurrency(summary.additionalCostsExcluded, settings)],
              ['Payment-Only Entries (Never in Margin)', formatCurrency(summary.additionalCostsPaymentOnly, settings)],
              ['Estimated Project Cost (' + summary.marginMode + ')', formatCurrency(summary.estimatedProjectCost, settings)],
              ['Estimated Project Profit', formatCurrency(summary.estimatedProjectProfit, settings)],
              ['Estimated Project Margin %', summary.estimatedMarginPercent !== null ? `${summary.estimatedMarginPercent.toFixed(2)}%` : 'N/A'],
              ['Budget Variance (Target Budget − Est. Cost)', formatCurrency(summary.budgetVariance, settings)],
              ['Actual Posted Payments (Cash Flow Only)', formatCurrency(summary.totalProjectPaymentsMade, settings)],
              ['Actual Outstanding PO Balance', formatCurrency(summary.totalOutstandingPoAmount, settings)],
            ].map(([label, val]) => (
              <div key={label} className="flex items-center justify-between py-2">
                <span className="text-slate-600">{label}</span>
                <span className="font-semibold tabular-nums text-slate-900">{val}</span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-slate-400">
            All margins are estimates based on manually entered records. Cash payments made never enter profit calculations.
          </p>
        </div>
      )}

      <PaymentRequestModal
        open={prModalOpen}
        onClose={() => setPrModalOpen(false)}
        initialProjectId={project.id}
        initialPoIds={prPoIds}
      />
      <EditPoModal
        po={editingPo}
        currentProjectId={project.id}
        projects={commercialProjects}
        settings={settings}
        onClose={() => setEditingPo(null)}
        onSave={savePurchaseOrder}
      />
      <EditPaymentModal
        payment={editingPayment}
        currentProjectId={project.id}
        projects={commercialProjects}
        purchaseOrders={purchaseOrders}
        vendorOptions={vendorOptions}
        settings={settings}
        onClose={() => setEditingPayment(null)}
        onSave={savePayment}
      />
    </div>
  );
};
