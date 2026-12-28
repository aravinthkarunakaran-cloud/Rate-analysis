import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  FileSpreadsheet,
  FileText,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { PaymentRequestRecord, PaymentRequestStatus } from '../../types';
import {
  detectStalePaymentRequest,
  PAYMENT_REQUEST_STATUSES,
} from '../../utils/commercialCalculations';
import { formatCurrency, formatDateShort } from '../../utils/formatters';
import { PaymentRequestModal } from '../ui/PaymentRequestModal';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { exportPaymentRequestToExcel } from '../../services/commercialExportService';
import { exportPaymentRequestPdf } from '../../services/commercialPdfService';

export const PaymentRequestRegisterView: React.FC = () => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    paymentRequests,
    settings,
    duplicatePaymentRequest,
    refreshPaymentRequestBalances,
    deletePaymentRequest,
  } = useApp();

  const projMap = useMemo(() => new Map(commercialProjects.map((p) => [p.id, p])), [commercialProjects]);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<PaymentRequestStatus | 'All'>('All');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PaymentRequestRecord | null>(null);
  const [isAdvanceInit, setIsAdvanceInit] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PaymentRequestRecord | null>(null);
  const [refreshTarget, setRefreshTarget] = useState<{
    pr: PaymentRequestRecord;
    diffs: Array<{ poNumber: string; savedOutstanding: number; liveOutstanding: number; savedPaid: number; livePaid: number }>;
  } | null>(null);

  const enriched = useMemo(() => {
    const q = search.trim().toLowerCase();
    return paymentRequests
      .filter((r) => {
        if (statusFilter !== 'All' && r.status !== statusFilter) return false;
        if (q) {
          const hit =
            r.requestNumber.toLowerCase().includes(q) ||
            r.vendorName.toLowerCase().includes(q) ||
            (projMap.get(r.projectId)?.projectName || '').toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .map((pr) => ({
        pr,
        stale: detectStalePaymentRequest(pr, purchaseOrders, payments, paymentRequests),
      }));
  }, [paymentRequests, purchaseOrders, payments, search, statusFilter, projMap]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Payment Request Register</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Document register for Accounts/Management approval sheets. Download exact Excel & A4 PDF sheets anytime.
          </p>
        </div>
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
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search PR#, vendor, project…" className="w-full rounded border border-slate-300 py-1.5 pl-8 pr-2 text-xs" />
        </div>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as PaymentRequestStatus | 'All')} className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
          <option value="All">All Statuses</option>
          {PAYMENT_REQUEST_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
        </select>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[1000px] text-left text-xs">
          <thead className="bg-slate-50 text-[11px] text-slate-600">
            <tr>
              <th className="px-3 py-2.5">Request No.</th>
              <th className="px-3 py-2.5">Date</th>
              <th className="px-3 py-2.5">Project</th>
              <th className="px-3 py-2.5">Vendor</th>
              <th className="px-3 py-2.5">Type</th>
              <th className="px-3 py-2.5 text-right">Requested</th>
              <th className="px-3 py-2.5">Status (Doc Only)</th>
              <th className="px-3 py-2.5">Balance Check</th>
              <th className="px-3 py-2.5 text-right">Export / Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {enriched.length === 0 ? (
              <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-400">No payment requests saved yet.</td></tr>
            ) : (
              enriched.map(({ pr, stale }) => (
                <tr key={pr.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-semibold text-teal-800">{pr.requestNumber}</td>
                  <td className="px-3 py-2 text-slate-600">{formatDateShort(pr.requestDate)}</td>
                  <td className="px-3 py-2">{projMap.get(pr.projectId)?.projectName || '—'}</td>
                  <td className="px-3 py-2">{pr.vendorName}</td>
                  <td className="px-3 py-2">{pr.isAdvance ? 'Advance' : `${pr.lines.length} PO(s)`}</td>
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
                    <button
                      type="button"
                      onClick={() => exportPaymentRequestToExcel(pr, projMap.get(pr.projectId), settings)}
                      className="rounded p-1 text-emerald-700 hover:bg-emerald-50"
                      title="Download Excel (.xlsx)"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => exportPaymentRequestPdf(pr, projMap.get(pr.projectId), settings)}
                      className="rounded p-1 text-slate-700 hover:bg-slate-200"
                      title="Download PDF (A4)"
                    >
                      <FileText className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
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
                  </td>
                </tr>
              ))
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
            await deletePaymentRequest(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
        title="Delete Payment Request?"
        message={`Delete document ${deleteTarget?.requestNumber}? Actual payments and PO balances are unaffected.`}
        confirmLabel="Delete"
      />
    </div>
  );
};
