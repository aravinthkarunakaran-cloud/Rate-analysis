import React, { useMemo, useState } from 'react';
import { Download, ReceiptText, Search } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { GstCostBasis } from '../../types';
import { computePoSnapshot } from '../../utils/commercialCalculations';
import { formatCurrency } from '../../utils/formatters';
import { PaymentRequestModal } from '../ui/PaymentRequestModal';
import { compareSortValues, SortableTh, type SortState, toggleSort } from '../ui/SortableTh';
import { exportPurchaseOrdersToExcel } from '../../services/commercialExportService';

type OutstdPoSortKey = 'poNumber' | 'project' | 'vendor' | 'poVal' | 'paid' | 'outstd' | 'prior';
type OutstdGroupSortKey = 'label' | 'count' | 'poVal' | 'paid' | 'outstd' | 'prior';

export const OutstandingSummaryView: React.FC = () => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    paymentRequests,
    settings,
  } = useApp();

  const [basis, setBasis] = useState<GstCostBasis>(settings.defaultPaymentRequestBasis || 'incl_gst');
  const [groupBy, setGroupBy] = useState<'po' | 'vendor' | 'project'>('po');
  const [search, setSearch] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [prModalOpen, setPrModalOpen] = useState(false);
  const [prPoIds, setPrPoIds] = useState<string[]>([]);
  const [poSort, setPoSort] = useState<SortState<OutstdPoSortKey> | null>(null);
  const [groupSort, setGroupSort] = useState<SortState<OutstdGroupSortKey> | null>({
    key: 'outstd',
    dir: 'desc',
  });

  const handlePoSort = (key: OutstdPoSortKey) => {
    const descDefault: OutstdPoSortKey[] = ['poVal', 'paid', 'outstd', 'prior'];
    setPoSort((prev) => toggleSort(prev, key, descDefault.includes(key) ? 'desc' : 'asc'));
  };

  const handleGroupSort = (key: OutstdGroupSortKey) => {
    const descDefault: OutstdGroupSortKey[] = ['count', 'poVal', 'paid', 'outstd', 'prior'];
    setGroupSort((prev) => toggleSort(prev, key, descDefault.includes(key) ? 'desc' : 'asc'));
  };

  const projMap = useMemo(() => new Map(commercialProjects.map((p) => [p.id, p])), [commercialProjects]);

  const snapshots = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = purchaseOrders
      .filter((po) => po.status !== 'Cancelled')
      .map((po) => computePoSnapshot(po, payments, paymentRequests, basis))
      .filter((s) => {
        if (onlyOpen && s.outstandingAmount <= 0.01) return false;
        if (q) {
          const hit =
            s.po.poNumber.toLowerCase().includes(q) ||
            s.po.vendorName.toLowerCase().includes(q) ||
            (projMap.get(s.po.projectId)?.projectName || '').toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      });

    if (!poSort) return list;
    return [...list].sort((a, b) => {
      switch (poSort.key) {
        case 'poNumber':
          return compareSortValues(a.po.poNumber, b.po.poNumber, poSort.dir);
        case 'project':
          return compareSortValues(
            projMap.get(a.po.projectId)?.projectName || '',
            projMap.get(b.po.projectId)?.projectName || '',
            poSort.dir
          );
        case 'vendor':
          return compareSortValues(a.po.vendorName, b.po.vendorName, poSort.dir);
        case 'poVal':
          return compareSortValues(a.applicableValue, b.applicableValue, poSort.dir);
        case 'paid':
          return compareSortValues(a.actualPaid, b.actualPaid, poSort.dir);
        case 'outstd':
          return compareSortValues(a.outstandingAmount, b.outstandingAmount, poSort.dir);
        case 'prior':
          return compareSortValues(a.priorPendingApprovedRequests, b.priorPendingApprovedRequests, poSort.dir);
        default:
          return 0;
      }
    });
  }, [purchaseOrders, payments, paymentRequests, basis, onlyOpen, search, projMap, poSort]);

  const grouped = useMemo(() => {
    const map = new Map<string, { key: string; label: string; count: number; poVal: number; paid: number; outstd: number; prior: number }>();
    for (const s of snapshots) {
      const key = groupBy === 'vendor' ? (s.po.vendorName || 'Unspecified') : s.po.projectId;
      const label =
        groupBy === 'vendor'
          ? s.po.vendorName || 'Unspecified'
          : projMap.get(s.po.projectId)?.projectName || s.po.projectId;
      const cur = map.get(key) || { key, label, count: 0, poVal: 0, paid: 0, outstd: 0, prior: 0 };
      cur.count += 1;
      cur.poVal += s.applicableValue;
      cur.paid += s.actualPaid;
      cur.outstd += s.outstandingAmount;
      cur.prior += s.priorPendingApprovedRequests;
      map.set(key, cur);
    }
    const list = Array.from(map.values());
    if (!groupSort) return list.sort((a, b) => b.outstd - a.outstd);
    return list.sort((a, b) => compareSortValues(a[groupSort.key], b[groupSort.key], groupSort.dir));
  }, [snapshots, groupBy, projMap, groupSort]);

  const totals = snapshots.reduce(
    (a, s) => ({
      poVal: a.poVal + s.applicableValue,
      paid: a.paid + s.actualPaid,
      outstd: a.outstd + s.outstandingAmount,
      prior: a.prior + s.priorPendingApprovedRequests,
    }),
    { poVal: 0, paid: 0, outstd: 0, prior: 0 }
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Outstanding Summary</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Actual Posted Payments are deducted from PO Value. Prior Submitted/Approved Payment Requests are shown separately (never deducted).
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            exportPurchaseOrdersToExcel(snapshots.map((s) => s.po), commercialProjects, payments, paymentRequests, basis, 'xlsx')
          }
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5" /> Export Excel
        </button>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search PO#, vendor, project…" className="w-full rounded border border-slate-300 py-1.5 pl-8 pr-2 text-xs" />
        </div>
        <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as 'po' | 'vendor' | 'project')} className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
          <option value="po">View: PO-wise</option>
          <option value="vendor">Group by Vendor</option>
          <option value="project">Group by Project</option>
        </select>
        <select value={basis} onChange={(e) => setBasis(e.target.value as GstCostBasis)} className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
          <option value="incl_gst">Basis: Including GST</option>
          <option value="excl_gst">Basis: Before GST</option>
        </select>
        <label className="inline-flex items-center gap-1.5 px-2 text-xs text-slate-700">
          <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} className="accent-teal-700" />
          Only with balance
        </label>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-[11px] text-slate-500">PO Value ({basis === 'incl_gst' ? 'Incl. GST' : 'Excl. GST'})</div>
          <div className="mt-0.5 text-sm font-bold tabular-nums">{formatCurrency(totals.poVal, settings)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-[11px] text-slate-500">Actual Paid (Posted)</div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-emerald-700">{formatCurrency(totals.paid, settings)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-[11px] text-slate-500">Actual Outstanding</div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-amber-700">{formatCurrency(totals.outstd, settings)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-[11px] text-slate-500">Prior Pending/Approved PRs*</div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-sky-700">{formatCurrency(totals.prior, settings)}</div>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        {groupBy === 'po' ? (
          <table className="w-full min-w-[860px] text-left text-xs">
            <thead className="bg-slate-50 text-[11px] text-slate-600">
              <tr>
                <SortableTh label="PO No." sortKey="poNumber" sort={poSort} onSort={handlePoSort} />
                <SortableTh label="Project" sortKey="project" sort={poSort} onSort={handlePoSort} />
                <SortableTh label="Vendor" sortKey="vendor" sort={poSort} onSort={handlePoSort} />
                <SortableTh label="PO Value" sortKey="poVal" sort={poSort} onSort={handlePoSort} align="right" />
                <SortableTh label="Actual Paid" sortKey="paid" sort={poSort} onSort={handlePoSort} align="right" />
                <SortableTh label="Actual Outstd." sortKey="outstd" sort={poSort} onSort={handlePoSort} align="right" />
                <SortableTh label="Prior Pending PRs*" sortKey="prior" sort={poSort} onSort={handlePoSort} align="right" />
                <th className="px-3 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {snapshots.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">No outstanding PO balances match your filters.</td></tr>
              ) : (
                snapshots.map((s) => (
                  <tr key={s.po.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-semibold text-slate-900">{s.po.poNumber}</td>
                    <td className="px-3 py-2">{projMap.get(s.po.projectId)?.projectName || '—'}</td>
                    <td className="px-3 py-2">{s.po.vendorName}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(s.applicableValue, settings)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-emerald-700">{formatCurrency(s.actualPaid, settings)}</td>
                    <td className="px-3 py-2 text-right font-bold tabular-nums text-amber-700">{formatCurrency(s.outstandingAmount, settings)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-sky-700">{formatCurrency(s.priorPendingApprovedRequests, settings)}</td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setPrPoIds([s.po.id]);
                          setPrModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-teal-700 px-2 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-50"
                      >
                        <ReceiptText className="h-3 w-3" /> Request Payment
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        ) : (
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="bg-slate-50 text-[11px] text-slate-600">
              <tr>
                <SortableTh
                  label={groupBy === 'vendor' ? 'Vendor' : 'Project'}
                  sortKey="label"
                  sort={groupSort}
                  onSort={handleGroupSort}
                />
                <SortableTh label="Active POs" sortKey="count" sort={groupSort} onSort={handleGroupSort} align="right" />
                <SortableTh label="PO Value" sortKey="poVal" sort={groupSort} onSort={handleGroupSort} align="right" />
                <SortableTh label="Actual Paid" sortKey="paid" sort={groupSort} onSort={handleGroupSort} align="right" />
                <SortableTh label="Actual Outstd." sortKey="outstd" sort={groupSort} onSort={handleGroupSort} align="right" />
                <SortableTh label="Prior Pending PRs*" sortKey="prior" sort={groupSort} onSort={handleGroupSort} align="right" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {grouped.map((g) => (
                <tr key={g.key} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-semibold text-slate-900">{g.label}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{g.count}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(g.poVal, settings)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-emerald-700">{formatCurrency(g.paid, settings)}</td>
                  <td className="px-3 py-2 text-right font-bold tabular-nums text-amber-700">{formatCurrency(g.outstd, settings)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-sky-700">{formatCurrency(g.prior, settings)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <PaymentRequestModal open={prModalOpen} onClose={() => setPrModalOpen(false)} initialPoIds={prPoIds} />
    </div>
  );
};
