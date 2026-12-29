import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Trash2 } from 'lucide-react';
import { Modal } from './Modal';
import { useApp } from '../../context/AppContext';
import { formatCurrency } from '../../utils/formatters';
import {
  scanCommercialDuplicates,
  type CommercialDuplicateGroup,
  type CommercialDuplicateKind,
} from '../../utils/commercialDuplicates';

interface CommercialDuplicatesModalProps {
  open: boolean;
  onClose: () => void;
}

type TabId = 'exact' | CommercialDuplicateKind | 'near';

const KIND_LABEL: Record<CommercialDuplicateKind, { label: string; cls: string }> = {
  project: { label: 'PROJECT', cls: 'bg-teal-100 text-teal-800' },
  po: { label: 'PO', cls: 'bg-sky-100 text-sky-800' },
  payment: { label: 'PAYMENT', cls: 'bg-emerald-100 text-emerald-800' },
  other_cost: { label: 'OTHER COST', cls: 'bg-amber-100 text-amber-800' },
  petty_cash: { label: 'PETTY CASH', cls: 'bg-indigo-100 text-indigo-800' },
};

export const CommercialDuplicatesModal: React.FC<CommercialDuplicatesModalProps> = ({
  open,
  onClose,
}) => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    pettyCashEntries,
    paymentRequests,
    settings,
    deleteCommercialProjectsBulk,
    deletePurchaseOrdersBulk,
    deletePaymentsBulk,
    deleteOtherCostsBulk,
    deletePettyCashEntriesBulk,
    pushToast,
  } = useApp();

  const scan = useMemo(
    () =>
      scanCommercialDuplicates({
        projects: commercialProjects,
        purchaseOrders,
        payments,
        otherCosts,
        pettyCashEntries,
        paymentRequests,
      }),
    [commercialProjects, purchaseOrders, payments, otherCosts, pettyCashEntries, paymentRequests]
  );

  const allGroups = useMemo<CommercialDuplicateGroup[]>(
    () => [
      ...scan.projects,
      ...scan.purchaseOrders,
      ...scan.payments,
      ...scan.otherCosts,
      ...scan.pettyCash,
      ...scan.nearMatches,
    ],
    [scan]
  );

  const [activeTab, setActiveTab] = useState<TabId>('exact');
  const [keepByGroup, setKeepByGroup] = useState<Record<string, string>>({});
  const [skippedGroups, setSkippedGroups] = useState<Record<string, boolean>>({});
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const defaults: Record<string, string> = {};
    const skips: Record<string, boolean> = {};
    allGroups.forEach((g) => {
      defaults[g.key] = g.keepId;
      // Near-matches are skipped by default so users consciously opt in before deleting.
      if (g.matchType === 'near') skips[g.key] = true;
    });
    setKeepByGroup(defaults);
    setSkippedGroups(skips);
    setActiveTab(scan.exactGroupCount > 0 ? 'exact' : scan.nearGroupCount > 0 ? 'near' : 'exact');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const visibleGroups = useMemo(() => {
    switch (activeTab) {
      case 'exact':
        return [
          ...scan.projects,
          ...scan.purchaseOrders,
          ...scan.payments,
          ...scan.otherCosts,
          ...scan.pettyCash,
        ];
      case 'project':
        return scan.projects;
      case 'po':
        return scan.purchaseOrders;
      case 'payment':
        return scan.payments;
      case 'other_cost':
        return scan.otherCosts;
      case 'petty_cash':
        return scan.pettyCash;
      case 'near':
        return scan.nearMatches;
      default:
        return [];
    }
  }, [activeTab, scan]);

  const deletePlan = useMemo(() => {
    const byKind: Record<CommercialDuplicateKind, string[]> = {
      project: [],
      po: [],
      payment: [],
      other_cost: [],
      petty_cash: [],
    };
    for (const g of allGroups) {
      if (skippedGroups[g.key]) continue;
      const keepId = keepByGroup[g.key] || g.keepId;
      for (const item of g.items) {
        if (item.id !== keepId) {
          byKind[g.kind].push(item.id);
        }
      }
    }
    const total =
      byKind.project.length +
      byKind.po.length +
      byKind.payment.length +
      byKind.other_cost.length +
      byKind.petty_cash.length;
    return { byKind, total };
  }, [allGroups, keepByGroup, skippedGroups]);

  const handleConfirmDelete = async () => {
    if (deletePlan.total === 0) return;
    setDeleting(true);
    try {
      const { byKind } = deletePlan;
      if (byKind.petty_cash.length > 0) await deletePettyCashEntriesBulk(byKind.petty_cash);
      if (byKind.other_cost.length > 0) await deleteOtherCostsBulk(byKind.other_cost);
      if (byKind.payment.length > 0) {
        await deletePaymentsBulk(byKind.payment, { allowPostedDuplicates: true });
      }
      if (byKind.po.length > 0) await deletePurchaseOrdersBulk(byKind.po);
      if (byKind.project.length > 0) await deleteCommercialProjectsBulk(byKind.project);

      pushToast(`Deleted ${deletePlan.total} duplicate commercial record(s).`);
      onClose();
    } catch {
      pushToast('Failed while deleting duplicates. Please try again.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const tabs: Array<{ id: TabId; label: string; count: number }> = [
    { id: 'exact', label: 'All Exact', count: scan.exactGroupCount },
    { id: 'project', label: 'Projects', count: scan.projects.length },
    { id: 'po', label: 'POs', count: scan.purchaseOrders.length },
    { id: 'payment', label: 'Payments', count: scan.payments.length },
    { id: 'other_cost', label: 'Other Costs', count: scan.otherCosts.length },
    { id: 'petty_cash', label: 'Petty Cash', count: scan.pettyCash.length },
    { id: 'near', label: 'Review (Different Dates)', count: scan.nearGroupCount },
  ];

  return (
    <Modal
      open={open}
      onClose={deleting ? () => {} : onClose}
      title="Commercial Duplicate Cleanup"
      subtitle={
        scan.exactExtraCount > 0
          ? `Found ${scan.exactExtraCount} exact duplicate record(s) across ${scan.exactGroupCount} group(s). Linked and active records are kept automatically.`
          : 'No exact duplicates found across your commercial registers.'
      }
      maxWidth="max-w-4xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-slate-500">
            {scan.nearGroupCount > 0 && (
              <span>
                {scan.nearGroupCount} possible match group(s) under <strong>Review</strong> are skipped by default.
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={deleting}
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {deletePlan.total === 0 ? 'Close' : 'Cancel'}
            </button>
            {allGroups.length > 0 && (
              <button
                type="button"
                disabled={deleting || deletePlan.total === 0}
                onClick={handleConfirmDelete}
                className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deleting
                  ? 'Deleting…'
                  : `Delete ${deletePlan.total} Duplicate${deletePlan.total === 1 ? '' : 's'}`}
              </button>
            )}
          </div>
        </div>
      }
    >
      {allGroups.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-10 text-center">
          <CheckCircle2 className="h-9 w-9 text-teal-700" />
          <p className="mt-2 text-sm font-semibold text-slate-900">Your commercial registers are clean</p>
          <p className="mt-1 max-w-md text-xs text-slate-500">
            Scanned {commercialProjects.length} project(s), {purchaseOrders.length} PO(s), {payments.length} payment(s), {otherCosts.length} other cost(s), and {pettyCashEntries.length} petty cash entry/entries.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Tabs */}
          <div className="flex flex-wrap items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-1.5">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  activeTab === t.id
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 hover:bg-slate-200'
                }`}
              >
                {t.label} ({t.count})
              </button>
            ))}
          </div>

          {activeTab === 'near' && (
            <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                These entries share the same Project, Amount, and Description but were logged on <strong>different dates</strong>. They are skipped by default — uncheck <strong>Skip group</strong> only if you confirm a group is an accidental duplicate.
              </span>
            </div>
          )}

          {/* Groups */}
          {visibleGroups.length === 0 ? (
            <div className="rounded-md border border-slate-200 bg-slate-50 py-8 text-center text-xs text-slate-500">
              No duplicate groups in this category.
            </div>
          ) : (
            <div className="max-h-[52vh] space-y-3 overflow-y-auto pr-1">
              {visibleGroups.map((group) => {
                const isSkipped = Boolean(skippedGroups[group.key]);
                const selectedKeepId = keepByGroup[group.key] || group.keepId;
                const badge = KIND_LABEL[group.kind];
                return (
                  <div
                    key={group.key}
                    className={`rounded-md border ${
                      isSkipped ? 'border-slate-200 bg-slate-50/70 opacity-75' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-slate-900">{group.label}</div>
                          <div className="text-[11px] text-slate-500">
                            {group.reason} · {group.items.length} records
                          </div>
                        </div>
                      </div>
                      <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-600">
                        <input
                          type="checkbox"
                          checked={isSkipped}
                          onChange={(e) =>
                            setSkippedGroups((prev) => ({ ...prev, [group.key]: e.target.checked }))
                          }
                          className="accent-teal-700"
                        />
                        Skip group
                      </label>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {group.items.map((item, idx) => {
                        const isKeep = item.id === selectedKeepId;
                        return (
                          <label
                            key={item.id}
                            className={`flex cursor-pointer items-start justify-between gap-3 px-3 py-2 text-xs ${
                              !isSkipped && !isKeep
                                ? 'bg-red-50/40 hover:bg-red-50/70'
                                : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex min-w-0 items-start gap-2.5">
                              <input
                                type="radio"
                                name={`cdup_${group.key}`}
                                disabled={isSkipped}
                                checked={isKeep}
                                onChange={() =>
                                  setKeepByGroup((prev) => ({ ...prev, [group.key]: item.id }))
                                }
                                className="mt-0.5 accent-teal-700"
                              />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span className="font-mono text-[11px] font-medium text-slate-700">
                                    {item.code}
                                  </span>
                                  <span className="font-medium text-slate-900">{item.title}</span>
                                  {idx === 0 && (
                                    <span className="text-[10.5px] font-medium text-teal-700">
                                      Recommended
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-500">{item.metaLine}</div>
                              </div>
                            </div>
                            <div className="shrink-0 text-right">
                              <div className="font-mono font-semibold tabular-nums text-slate-900">
                                {formatCurrency(item.amount, settings)}{' '}
                                <span className="text-[10px] font-normal text-slate-500">
                                  {item.statusLabel}
                                </span>
                              </div>
                              <div
                                className={`text-[11px] font-medium ${
                                  isSkipped ? 'text-slate-400' : isKeep ? 'text-teal-700' : 'text-red-700'
                                }`}
                              >
                                {isSkipped ? 'Unchanged' : isKeep ? 'Keep' : 'Delete'}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};
