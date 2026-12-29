import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  FileText,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type {
  PaymentAllocation,
  PaymentCategory,
  PaymentMethod,
  PaymentRecord,
  PaymentRequestRecord,
  PaymentRequestStatus,
} from '../../types';
import {
  detectStalePaymentRequest,
  generateSequentialCode,
  getPaymentRequestDisplayMeta,
  PAYMENT_CATEGORIES,
  PAYMENT_METHODS,
  PAYMENT_REQUEST_STATUSES,
  round2,
  safeNum,
} from '../../utils/commercialCalculations';
import { formatCurrency, formatDateShort, generateUid, nowIso, todayIsoDate } from '../../utils/formatters';
import { PaymentRequestModal } from '../ui/PaymentRequestModal';
import { Modal } from '../ui/Modal';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { compareSortValues, SortableTh, type SortState, toggleSort } from '../ui/SortableTh';
import {
  exportPaymentRequestsBatchToExcel,
  exportPaymentRequestToExcel,
} from '../../services/commercialExportService';
import {
  exportPaymentRequestPdf,
  exportPaymentRequestsBatchPdf,
} from '../../services/commercialPdfService';

type PrSortKey =
  | 'requestNumber'
  | 'requestDate'
  | 'project'
  | 'vendor'
  | 'type'
  | 'requested'
  | 'status'
  | 'balanceCheck';

export const PaymentRequestRegisterView: React.FC = () => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    paymentRequests,
    settings,
    canEdit,
    duplicatePaymentRequest,
    refreshPaymentRequestBalances,
    deletePaymentRequest,
    savePaymentRequest,
    bulkImportPayments,
    pushToast,
  } = useApp();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<PaymentRequestStatus | 'All'>('All');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PaymentRequestRecord | null>(null);
  const [isAdvanceInit, setIsAdvanceInit] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PaymentRequestRecord | null>(null);
  const [refreshTarget, setRefreshTarget] = useState<{
    pr: PaymentRequestRecord;
    diffs: Array<{ poNumber: string; savedOutstanding: number; liveOutstanding: number; savedPaid: number; livePaid: number }>;
  } | null>(null);
  const [sort, setSort] = useState<SortState<PrSortKey> | null>(null);
  const [payTarget, setPayTarget] = useState<PaymentRequestRecord | null>(null);
  const [payDate, setPayDate] = useState(todayIsoDate());
  const [payMethod, setPayMethod] = useState<PaymentMethod>('Bank Transfer');
  const [payCategory, setPayCategory] = useState<PaymentCategory>('Material');
  const [payTxnRef, setPayTxnRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [isPostingPay, setIsPostingPay] = useState(false);

  const handleSort = (key: PrSortKey) => {
    const descDefault: PrSortKey[] = ['requestDate', 'requested'];
    setSort((prev) => toggleSort(prev, key, descDefault.includes(key) ? 'desc' : 'asc'));
  };

  const enriched = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = paymentRequests
      .map((pr) => ({
        pr,
        meta: getPaymentRequestDisplayMeta(pr, commercialProjects),
        stale: detectStalePaymentRequest(pr, purchaseOrders, payments, paymentRequests),
      }))
      .filter(({ pr, meta }) => {
        if (statusFilter !== 'All' && pr.status !== statusFilter) return false;
        if (q) {
          const lineHit = (pr.lines || []).some(
            (l) =>
              (l.poNumber || '').toLowerCase().includes(q) ||
              (l.projectName || '').toLowerCase().includes(q) ||
              (l.vendorName || '').toLowerCase().includes(q) ||
              (l.description || '').toLowerCase().includes(q)
          );
          const hit =
            pr.requestNumber.toLowerCase().includes(q) ||
            pr.vendorName.toLowerCase().includes(q) ||
            meta.projectLabel.toLowerCase().includes(q) ||
            meta.vendorLabel.toLowerCase().includes(q) ||
            meta.typeSummary.toLowerCase().includes(q) ||
            (pr.purpose || '').toLowerCase().includes(q) ||
            lineHit;
          if (!hit) return false;
        }
        return true;
      });

    if (!sort) return list;
    return [...list].sort((a, b) => {
      switch (sort.key) {
        case 'requestNumber':
          return compareSortValues(a.pr.requestNumber, b.pr.requestNumber, sort.dir);
        case 'requestDate':
          return compareSortValues(a.pr.requestDate, b.pr.requestDate, sort.dir);
        case 'project':
          return compareSortValues(a.meta.projectLabel, b.meta.projectLabel, sort.dir);
        case 'vendor':
          return compareSortValues(a.meta.vendorLabel, b.meta.vendorLabel, sort.dir);
        case 'type':
          return compareSortValues(a.meta.typeSummary, b.meta.typeSummary, sort.dir);
        case 'requested':
          return compareSortValues(a.pr.totalRequestedAmount, b.pr.totalRequestedAmount, sort.dir);
        case 'status':
          return compareSortValues(a.pr.status, b.pr.status, sort.dir);
        case 'balanceCheck':
          return compareSortValues(a.stale.isStale, b.stale.isStale, sort.dir);
        default:
          return 0;
      }
    });
  }, [paymentRequests, purchaseOrders, payments, search, statusFilter, commercialProjects, sort]);

  const visibleIds = useMemo(() => enriched.map((e) => e.pr.id), [enriched]);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

  const selectedRecords = useMemo(
    () => paymentRequests.filter((r) => selectedIds.includes(r.id)),
    [paymentRequests, selectedIds]
  );

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleBatchExcel = () => {
    if (selectedRecords.length === 0) return;
    exportPaymentRequestsBatchToExcel(selectedRecords, commercialProjects, settings);
    pushToast(`Exported ${selectedRecords.length} payment request(s) to Excel (.xlsx).`);
  };

  const handleBatchPdf = () => {
    if (selectedRecords.length === 0) return;
    exportPaymentRequestsBatchPdf(selectedRecords, commercialProjects, settings);
    pushToast(`Exported ${selectedRecords.length} payment request(s) to combined PDF.`);
  };

  const openConvertToPayment = (pr: PaymentRequestRecord) => {
    setPayTarget(pr);
    setPayDate(todayIsoDate());
    setPayMethod(pr.paymentMethod || 'Bank Transfer');
    setPayCategory(pr.isAdvance ? 'Other' : 'Material');
    setPayTxnRef('');
    setPayNotes(`Posted from Payment Request ${pr.requestNumber}`);
  };

  const previewPaymentGroups = useMemo(() => {
    if (!payTarget) return [] as Array<{ projectId: string; projectName: string; vendorName: string; amount: number; allocations: PaymentAllocation[]; lineCount: number }>;
    const projMap = new Map(commercialProjects.map((p) => [p.id, p]));
    const activePoIds = new Set(purchaseOrders.map((po) => po.id));

    if (payTarget.isAdvance || (payTarget.lines || []).length === 0) {
      const p = projMap.get(payTarget.projectId);
      return [
        {
          projectId: payTarget.projectId,
          projectName: p ? `${p.projectCode} · ${p.projectName}` : payTarget.projectId,
          vendorName: payTarget.vendorName || 'Vendor',
          amount: round2(safeNum(payTarget.totalRequestedAmount || payTarget.advanceAmount)),
          allocations: [],
          lineCount: 0,
        },
      ];
    }

    const groups = new Map<
      string,
      { projectId: string; vendorNames: Set<string>; amount: number; allocations: PaymentAllocation[]; lineCount: number }
    >();
    for (const line of payTarget.lines) {
      const amt = round2(safeNum(line.requestedAmount));
      if (amt <= 0) continue;
      const pid = line.projectId || payTarget.projectId;
      const g = groups.get(pid) || {
        projectId: pid,
        vendorNames: new Set<string>(),
        amount: 0,
        allocations: [],
        lineCount: 0,
      };
      g.amount = round2(g.amount + amt);
      g.lineCount += 1;
      if (line.vendorName?.trim()) g.vendorNames.add(line.vendorName.trim());
      else if (payTarget.vendorName?.trim()) g.vendorNames.add(payTarget.vendorName.trim());
      if ((line.lineType || 'po') === 'po' && activePoIds.has(line.poId)) {
        g.allocations.push({ poId: line.poId, amount: amt });
      }
      groups.set(pid, g);
    }
    return Array.from(groups.values()).map((g) => {
      const p = projMap.get(g.projectId);
      const vendors = Array.from(g.vendorNames);
      return {
        projectId: g.projectId,
        projectName: p ? `${p.projectCode} · ${p.projectName}` : g.projectId,
        vendorName: vendors.length === 1 ? vendors[0] : vendors.length > 1 ? `Multiple (${vendors.length})` : payTarget.vendorName || 'Vendor',
        amount: g.amount,
        allocations: g.allocations,
        lineCount: g.lineCount,
      };
    });
  }, [payTarget, commercialProjects, purchaseOrders]);

  const handleConfirmPostPayment = async () => {
    if (!canEdit || !payTarget || previewPaymentGroups.length === 0) return;
    setIsPostingPay(true);
    try {
      const ts = nowIso();
      const existingRefs = payments.map((p) => p.paymentRef);
      const createdPayments: PaymentRecord[] = [];

      for (const grp of previewPaymentGroups) {
        const ref = generateSequentialCode([...existingRefs, ...createdPayments.map((x) => x.paymentRef)], 'PAY');
        createdPayments.push({
          id: generateUid('pay'),
          paymentRef: ref,
          paymentDate: payDate,
          projectId: grp.projectId,
          vendorName: grp.vendorName,
          description: `${payTarget.purpose || payTarget.requestNumber} (from ${payTarget.requestNumber})`,
          category: payCategory,
          amount: grp.amount,
          method: payMethod,
          transactionRef: payTxnRef.trim(),
          status: 'Posted',
          allocations: grp.allocations,
          remarks: payNotes.trim(),
          createdAt: ts,
          updatedAt: ts,
        });
      }

      await bulkImportPayments(createdPayments);

      const refsStr = createdPayments.map((x) => x.paymentRef).join(', ');
      await savePaymentRequest(
        {
          ...payTarget,
          status: 'Paid',
          history: [
            ...(payTarget.history || []),
            {
              id: generateUid('prh'),
              savedAt: ts,
              note: `Marked Paid — Posted voucher(s): ${refsStr}`,
              totalRequestedAmount: payTarget.totalRequestedAmount,
              totalOutstandingBefore: payTarget.totalOutstandingBeforeSnapshot,
              totalPreviousPayments: payTarget.totalPreviousPaymentsSnapshot,
              linesSnapshot: payTarget.lines || [],
            },
          ],
          updatedAt: ts,
        },
        true
      );

      pushToast(`Posted ${createdPayments.length} payment voucher(s) (${refsStr}) and marked ${payTarget.requestNumber} as Paid.`);
      setPayTarget(null);
    } finally {
      setIsPostingPay(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Payment Request Register</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Create single or multi-project/multi-PO/without-PO sheets, and select multiple requests to download together as Excel or PDF.
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setIsAdvanceInit(true);
                setModalOpen(true);
              }}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              + Advance Request
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setIsAdvanceInit(false);
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
            >
              <Plus className="h-3.5 w-3.5" /> New Payment Request
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search PR#, PO#, vendor, project, description…"
            className="w-full rounded border border-slate-300 py-1.5 pl-8 pr-2 text-xs"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as PaymentRequestStatus | 'All')}
          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
        >
          <option value="All">All Statuses</option>
          {PAYMENT_REQUEST_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
        </select>
      </div>

      {selectedRecords.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900">
          <div className="font-semibold">
            {selectedRecords.length} request{selectedRecords.length === 1 ? '' : 's'} selected
            <span className="ml-2 font-normal text-teal-700">
              Total: {formatCurrency(selectedRecords.reduce((acc, r) => acc + r.totalRequestedAmount, 0), settings)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleBatchExcel}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-700 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Download Selected Excel ({selectedRecords.length})
            </button>
            <button
              type="button"
              onClick={handleBatchPdf}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
            >
              <FileText className="h-3.5 w-3.5" /> Download Selected PDF ({selectedRecords.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs text-slate-600 hover:bg-teal-100"
            >
              <X className="h-3.5 w-3.5" /> Clear
            </button>
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[1060px] text-left text-xs">
          <thead className="bg-slate-50 text-[11px] text-slate-600">
            <tr>
              <th className="w-9 px-3 py-2.5 text-center">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAll}
                  className="accent-teal-700"
                  title="Select all visible requests"
                />
              </th>
              <SortableTh label="Request No." sortKey="requestNumber" sort={sort} onSort={handleSort} />
              <SortableTh label="Date" sortKey="requestDate" sort={sort} onSort={handleSort} />
              <SortableTh label="Project(s)" sortKey="project" sort={sort} onSort={handleSort} />
              <SortableTh label="Vendor(s)" sortKey="vendor" sort={sort} onSort={handleSort} />
              <SortableTh label="Type" sortKey="type" sort={sort} onSort={handleSort} />
              <SortableTh label="Requested" sortKey="requested" sort={sort} onSort={handleSort} align="right" />
              <SortableTh label="Status (Doc Only)" sortKey="status" sort={sort} onSort={handleSort} />
              <SortableTh label="Balance Check" sortKey="balanceCheck" sort={sort} onSort={handleSort} />
              <th className="px-3 py-2.5 text-right">Export / Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {enriched.length === 0 ? (
              <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-400">No payment requests saved yet.</td></tr>
            ) : (
              enriched.map(({ pr, meta, stale }) => {
                const isSelected = selectedIds.includes(pr.id);
                return (
                  <tr key={pr.id} className={isSelected ? 'bg-teal-50/40' : 'hover:bg-slate-50'}>
                    <td className="px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectOne(pr.id)}
                        className="accent-teal-700"
                      />
                    </td>
                    <td className="px-3 py-2 font-semibold text-teal-800">{pr.requestNumber}</td>
                    <td className="px-3 py-2 text-slate-600">{formatDateShort(pr.requestDate)}</td>
                    <td className="px-3 py-2">
                      <span className={meta.uniqueProjectIds.length > 1 ? 'font-medium text-indigo-800' : ''}>
                        {meta.projectLabel}
                      </span>
                    </td>
                    <td className="px-3 py-2">{meta.vendorLabel}</td>
                    <td className="px-3 py-2">
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                        {meta.typeSummary}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-bold tabular-nums text-slate-900">
                      {formatCurrency(pr.totalRequestedAmount, settings)}
                    </td>
                    <td className="px-3 py-2">
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                        {pr.status}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {stale.isStale ? (
                        <button
                          type="button"
                          onClick={() => setRefreshTarget({ pr, diffs: stale.diffs })}
                          className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-100"
                          title="Live PO balances changed since this request was saved"
                        >
                          <AlertTriangle className="h-3 w-3" /> Stale · Refresh
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] text-emerald-700">
                          <RefreshCw className="h-3 w-3" /> Synced
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {canEdit && pr.status !== 'Paid' && pr.status !== 'Cancelled' && pr.status !== 'Rejected' && (
                        <button
                          type="button"
                          onClick={() => openConvertToPayment(pr)}
                          className="mr-1 inline-flex items-center gap-1 rounded border border-emerald-500 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-900 hover:bg-emerald-100"
                          title="Create Posted Payment(s) and mark this request Paid"
                        >
                          <CheckCircle2 className="h-3 w-3" /> Record Paid
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => exportPaymentRequestToExcel(pr, commercialProjects, settings)}
                        className="rounded p-1 text-emerald-700 hover:bg-emerald-50"
                        title="Download Excel (.xlsx)"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => exportPaymentRequestPdf(pr, commercialProjects, settings)}
                        className="rounded p-1 text-slate-700 hover:bg-slate-200"
                        title="Download PDF (A4)"
                      >
                        <FileText className="h-3.5 w-3.5" />
                      </button>
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setIsAdvanceInit(false);
                              setEditing(pr);
                              setModalOpen(true);
                            }}
                            className="rounded p-1 text-slate-500 hover:bg-slate-200"
                            title="Edit"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => duplicatePaymentRequest(pr.id)}
                            className="rounded p-1 text-slate-500 hover:bg-slate-200"
                            title="Duplicate"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(pr)}
                            className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700"
                            title="Delete"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <PaymentRequestModal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
        }}
        existingRequest={editing}
        initialIsAdvance={isAdvanceInit}
      />

      <ConfirmDialog
        open={Boolean(refreshTarget)}
        onCancel={() => setRefreshTarget(null)}
        onConfirm={async () => {
          if (refreshTarget) {
            await refreshPaymentRequestBalances(refreshTarget.pr.id);
            setRefreshTarget(null);
          }
        }}
        title="Refresh PO Balances?"
        message={
          refreshTarget
            ? `Live balances changed for ${refreshTarget.diffs.length} PO(s): ${refreshTarget.diffs
                .map((d) => `${d.poNumber} (Outstd ${formatCurrency(d.savedOutstanding, settings)} → ${formatCurrency(d.liveOutstanding, settings)})`)
                .join('; ')}. Refreshing updates the sheet while preserving the original snapshot in history.`
            : ''
        }
        confirmLabel="Refresh & Save History"
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            const idToRemove = deleteTarget.id;
            await deletePaymentRequest(idToRemove);
            setSelectedIds((prev) => prev.filter((id) => id !== idToRemove));
            setDeleteTarget(null);
          }
        }}
        title="Delete Payment Request?"
        message={`Delete document ${deleteTarget?.requestNumber}? Actual payments and PO balances are unaffected.`}
        confirmLabel="Delete"
      />
      <Modal
        open={Boolean(payTarget)}
        onClose={() => setPayTarget(null)}
        title={payTarget ? `Record Posted Payment — ${payTarget.requestNumber}` : 'Record Posted Payment'}
        subtitle="Creates actual Posted voucher(s) in the Payment Register with explicit PO allocations and marks this request Paid."
        maxWidth="max-w-2xl"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPayTarget(null)}
              className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isPostingPay || previewPaymentGroups.length === 0}
              onClick={handleConfirmPostPayment}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {isPostingPay ? 'Posting…' : `Post ${previewPaymentGroups.length} Payment Voucher${previewPaymentGroups.length === 1 ? '' : 's'}`}
            </button>
          </div>
        }
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Payment Date *</label>
              <input
                type="date"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Payment Method</label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">UTR / Transaction / Cheque Ref</label>
              <input
                value={payTxnRef}
                onChange={(e) => setPayTxnRef(e.target.value)}
                placeholder="e.g. UTR123456789"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Category</label>
              <select
                value={payCategory}
                onChange={(e) => setPayCategory(e.target.value as PaymentCategory)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {PAYMENT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Remarks</label>
              <input
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
            <div className="text-[11px] font-semibold text-slate-800">
              Vouchers to be created ({previewPaymentGroups.length}):
            </div>
            {previewPaymentGroups.map((g) => (
              <div
                key={g.projectId}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-white px-3 py-2"
              >
                <div>
                  <div className="font-semibold text-slate-900">{g.projectName}</div>
                  <div className="text-[11px] text-slate-500">
                    {g.vendorName} · {g.allocations.length} PO allocation{g.allocations.length === 1 ? '' : 's'}
                  </div>
                </div>
                <div className="font-bold tabular-nums text-emerald-700">
                  {formatCurrency(g.amount, settings)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </Modal>
    </div>
  );
};

