import React, { useMemo, useState } from 'react';
import { Copy, Download, Pencil, Plus, ReceiptText, Search, Trash2, Upload } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { PurchaseOrder, PurchaseOrderStatus } from '../../types';
import {
  calculatePoValues,
  computePoSnapshot,
  PO_STATUSES,
  safeNum,
} from '../../utils/commercialCalculations';
import { formatCurrency, formatDateShort, generateUid, nowIso, todayIsoDate } from '../../utils/formatters';
import { Modal } from '../ui/Modal';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { PaymentRequestModal } from '../ui/PaymentRequestModal';
import { CommercialImportModal } from '../ui/CommercialImportModal';
import { compareSortValues, SortableTh, type SortState, toggleSort } from '../ui/SortableTh';
import { exportPurchaseOrdersToExcel } from '../../services/commercialExportService';
import { hasMissing, missingCellClass, poCompleteness, readIncompleteOnlyFlag, initialMissingValues } from '../../utils/completeness';
import { CompletenessBadge, IncompleteOnlyChip } from '../ui/CompletenessBadge';
import { MissingDataModal } from '../ui/MissingDataModal';
import { RegisterCountLabel } from '../ui/RegisterCountLabel';
import { setPoDrillFilter } from '../../utils/poDrillLink';

type PoSortKey =
  | 'poNumber'
  | 'poDate'
  | 'project'
  | 'vendor'
  | 'beforeGst'
  | 'gst'
  | 'inclGst'
  | 'paid'
  | 'outstanding'
  | 'status';

export const PoRegisterView: React.FC = () => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    paymentRequests,
    settings,
    setRoute,
    savePurchaseOrder,
    duplicatePurchaseOrder,
    deletePurchaseOrder,
    pushToast,
  } = useApp();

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

  const basis = settings.defaultPaymentRequestBasis || 'incl_gst';
  const projMap = useMemo(() => new Map(commercialProjects.map((p) => [p.id, p])), [commercialProjects]);

  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('All');
  const [vendorFilter, setVendorFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState<PurchaseOrderStatus | 'All'>('All');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<PurchaseOrder | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PurchaseOrder | null>(null);
  const [prModalOpen, setPrModalOpen] = useState(false);
  const [prPoIds, setPrPoIds] = useState<string[]>([]);
  const [sort, setSort] = useState<SortState<PoSortKey> | null>(null);
  const [incompleteOnly, setIncompleteOnly] = useState(() => readIncompleteOnlyFlag('comm_pos'));
  const completenessById = useMemo(() => { const ids = new Set(commercialProjects.map((p) => p.id)); return new Map(purchaseOrders.map((po) => [po.id, poCompleteness(po, ids)])); }, [purchaseOrders, commercialProjects]);

  const [fixRecord, setFixRecord] = useState<PurchaseOrder | null>(null);
  const [fixFocusKey, setFixFocusKey] = useState<string | undefined>(undefined);
  const openFix = (record: PurchaseOrder, focusKey?: string) => { setFixRecord(record); setFixFocusKey(focusKey); };
  const saveFix = async (values: Record<string, string>) => {
    if (!fixRecord) return [];
    const valueBeforeGst = values.valueBeforeGst !== undefined ? Number(values.valueBeforeGst) : fixRecord.valueBeforeGst;
    const gstRate = values.gstRate !== undefined ? Number(values.gstRate) : fixRecord.gstRate;
    const gstAmount = Math.round((valueBeforeGst * gstRate) / 100);
    const merged = { ...fixRecord, ...values, valueBeforeGst, gstRate, gstAmount, totalValueInclGst: valueBeforeGst + gstAmount, updatedAt: new Date().toISOString() };
    await savePurchaseOrder(merged);
    setFixRecord(merged);
    return poCompleteness(merged, new Set(commercialProjects.map((p) => p.id))).missing;
  };
  const incompleteCount = useMemo(() => Array.from(completenessById.values()).filter((c) => c.isIncomplete).length, [completenessById]);

  const handleSort = (key: PoSortKey) => {
    const numOrDate: PoSortKey[] = ['poDate', 'beforeGst', 'gst', 'inclGst', 'paid', 'outstanding'];
    setSort((prev) => toggleSort(prev, key, numOrDate.includes(key) ? 'desc' : 'asc'));
  };

  // Form state
  const [poNumber, setPoNumber] = useState('');
  const [poDate, setPoDate] = useState(todayIsoDate());
  const [projectId, setProjectId] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [vendorContact, setVendorContact] = useState('');
  const [description, setDescription] = useState('');
  const [valueBeforeGst, setValueBeforeGst] = useState(0);
  const [gstRate, setGstRate] = useState(18);
  const [adjustmentAmount, setAdjustmentAmount] = useState(0);
  const [requiredPaymentDate, setRequiredPaymentDate] = useState('');
  const [status, setStatus] = useState<PurchaseOrderStatus>('Open');
  const [remarks, setRemarks] = useState('');
  const [formError, setFormError] = useState('');

  const vendorOptions = useMemo(() => {
    const s = new Set<string>();
    purchaseOrders.forEach((p) => { if (p.vendorName.trim()) s.add(p.vendorName.trim()); });
    return Array.from(s).sort();
  }, [purchaseOrders]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = purchaseOrders
      .filter((po) => {
        if (projectFilter !== 'All' && po.projectId !== projectFilter) return false;
        if (vendorFilter !== 'All' && po.vendorName.trim() !== vendorFilter) return false;
        if (incompleteOnly && !completenessById.get(po.id)?.isIncomplete) return false;
        if (q) {
          const hit =
            po.poNumber.toLowerCase().includes(q) ||
            po.vendorName.toLowerCase().includes(q) ||
            po.description.toLowerCase().includes(q) ||
            (projMap.get(po.projectId)?.projectName || '').toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .map((po) => computePoSnapshot(po, payments, paymentRequests, basis))
      .filter((s) => statusFilter === 'All' || s.effectiveStatus === statusFilter);

    if (!sort) return list;
    return [...list].sort((a, b) => {
      switch (sort.key) {
        case 'poNumber':
          return compareSortValues(a.po.poNumber, b.po.poNumber, sort.dir);
        case 'poDate':
          return compareSortValues(a.po.poDate, b.po.poDate, sort.dir);
        case 'project':
          return compareSortValues(
            projMap.get(a.po.projectId)?.projectName || '',
            projMap.get(b.po.projectId)?.projectName || '',
            sort.dir
          );
        case 'vendor':
          return compareSortValues(a.po.vendorName, b.po.vendorName, sort.dir);
        case 'beforeGst':
          return compareSortValues(a.valueBeforeGst, b.valueBeforeGst, sort.dir);
        case 'gst':
          return compareSortValues(a.gstAmount, b.gstAmount, sort.dir);
        case 'inclGst':
          return compareSortValues(a.totalValueInclGst, b.totalValueInclGst, sort.dir);
        case 'paid':
          return compareSortValues(a.actualPaid, b.actualPaid, sort.dir);
        case 'outstanding':
          return compareSortValues(a.outstandingAmount, b.outstandingAmount, sort.dir);
        case 'status':
          return compareSortValues(a.effectiveStatus, b.effectiveStatus, sort.dir);
        default:
          return 0;
      }
    });
  }, [purchaseOrders, payments, paymentRequests, basis, projectFilter, vendorFilter, statusFilter, search, projMap, sort, incompleteOnly, completenessById]);

  const totals = useMemo(() => {
    return rows.reduce(
      (acc, r) => {
        if (r.po.status === 'Cancelled') return acc;
        acc.beforeGst += r.valueBeforeGst;
        acc.inclGst += r.totalValueInclGst;
        acc.paid += r.actualPaid;
        acc.outstd += r.outstandingAmount;
        return acc;
      },
      { beforeGst: 0, inclGst: 0, paid: 0, outstd: 0 }
    );
  }, [rows]);

  const previewVals = calculatePoValues({ valueBeforeGst, gstRate, adjustmentAmount });

  const openCreate = () => {
    setEditing(null);
    setPoNumber('');
    setPoDate(todayIsoDate());
    setProjectId(commercialProjects[0]?.id || '');
    setVendorName('');
    setVendorContact('');
    setDescription('');
    setValueBeforeGst(0);
    setGstRate(18);
    setAdjustmentAmount(0);
    setRequiredPaymentDate('');
    setStatus('Open');
    setRemarks('');
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (po: PurchaseOrder) => {
    setEditing(po);
    setPoNumber(po.poNumber);
    setPoDate(po.poDate);
    setProjectId(po.projectId);
    setVendorName(po.vendorName);
    setVendorContact(po.vendorContact || '');
    setDescription(po.description);
    setValueBeforeGst(po.valueBeforeGst);
    setGstRate(po.gstRate);
    setAdjustmentAmount(po.adjustmentAmount || 0);
    setRequiredPaymentDate(po.requiredPaymentDate || '');
    setStatus(po.status);
    setRemarks(po.remarks);
    setFormError('');
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!projectId) {
      setFormError('Select a project first.');
      return;
    }
    if (!poNumber.trim() || !vendorName.trim()) {
      setFormError('PO Number and Vendor Name are required.');
      return;
    }
    const ts = nowIso();
    await savePurchaseOrder({
      id: editing?.id || generateUid('po'),
      poNumber: poNumber.trim(),
      poDate,
      projectId,
      vendorName: vendorName.trim(),
      vendorContact: vendorContact.trim(),
      description: description.trim(),
      ...previewVals,
      requiredPaymentDate,
      status,
      remarks: remarks.trim(),
      createdAt: editing?.createdAt || ts,
      updatedAt: ts,
    });
    setModalOpen(false);
  };

  const handleConsolidatedPr = () => {
    const chosen = selectedIds
      .map((id) => purchaseOrders.find((p) => p.id === id))
      .filter((p): p is PurchaseOrder => Boolean(p) && p!.status !== 'Cancelled');
    if (chosen.length === 0) return;
    setPrPoIds(chosen.map((c) => c.id));
    setPrModalOpen(true);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Purchase Order (PO) Register</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Manual PO tracking — select one or more POs across any project or vendor to raise a combined payment request.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={handleConsolidatedPr}
              className="inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
            >
              <ReceiptText className="h-3.5 w-3.5" /> Create Payment Request ({selectedIds.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" /> Import
          </button>
          <button
            type="button"
            onClick={() => exportPurchaseOrdersToExcel(rows.map((r) => r.po), commercialProjects, payments, paymentRequests, basis, 'xlsx')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" /> Export Excel
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
          >
            <Plus className="h-3.5 w-3.5" /> New PO
          </button>
        </div>
      </div>

      {/* Totals Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-[11px] text-slate-500">Active POs (Before GST)</div>
          <div className="mt-0.5 text-sm font-bold tabular-nums">{formatCurrency(totals.beforeGst, settings)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-[11px] text-slate-500">Active POs (Incl. GST)</div>
          <div className="mt-0.5 text-sm font-bold tabular-nums">{formatCurrency(totals.inclGst, settings)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-[11px] text-slate-500">Actual Paid (Posted)</div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-emerald-700">{formatCurrency(totals.paid, settings)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-[11px] text-slate-500">Outstanding ({basis === 'incl_gst' ? 'Incl. GST' : 'Excl. GST'})</div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-amber-700">{formatCurrency(totals.outstd, settings)}</div>
        </div>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search PO#, vendor, project…" className="w-full rounded border border-slate-300 py-1.5 pl-8 pr-2 text-xs" />
        </div>
        <select value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
          <option value="All">All Projects</option>
          {commercialProjects.map((p) => <option key={p.id} value={p.id}>{p.projectCode} · {p.projectName}</option>)}
        </select>
        <select value={vendorFilter} onChange={(e) => setVendorFilter(e.target.value)} className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
          <option value="All">All Vendors</option>
          {vendorOptions.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as PurchaseOrderStatus | 'All')} className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
          <option value="All">All Statuses</option>
          {PO_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
        </select>
        <IncompleteOnlyChip active={incompleteOnly} count={incompleteCount} onToggle={() => setIncompleteOnly((v) => !v)} />
      </div>

      <RegisterCountLabel
        shown={rows.length}
        total={purchaseOrders.length}
        activeFilters={[
          ...(projectFilter !== 'All' ? [`project: ${projMap.get(projectFilter)?.projectName || projectFilter}`] : []),
          ...(vendorFilter !== 'All' ? [`vendor: ${vendorFilter}`] : []),
          ...(statusFilter !== 'All' ? [`status: ${statusFilter}`] : []),
          ...(incompleteOnly ? ['incomplete only'] : []),
          ...(search.trim() ? [`search: "${search.trim()}"`] : []),
        ]}
        note={(() => { const n = purchaseOrders.filter((po) => po.status === 'Cancelled').length; return n > 0 ? `total includes ${n} cancelled (excluded from totals above)` : undefined; })()}
      />

      {/* Table */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[1040px] text-left text-xs">
          <thead className="bg-slate-50 text-[11px] text-slate-600">
            <tr>
              <th className="w-8 px-3 py-2.5" />
              <SortableTh label="PO No." sortKey="poNumber" sort={sort} onSort={handleSort} />
              <SortableTh label="Date" sortKey="poDate" sort={sort} onSort={handleSort} />
              <SortableTh label="Project" sortKey="project" sort={sort} onSort={handleSort} />
              <SortableTh label="Vendor" sortKey="vendor" sort={sort} onSort={handleSort} />
              <SortableTh label="Before GST" sortKey="beforeGst" sort={sort} onSort={handleSort} align="right" />
              <SortableTh label="GST" sortKey="gst" sort={sort} onSort={handleSort} align="right" />
              <SortableTh label="Incl. GST" sortKey="inclGst" sort={sort} onSort={handleSort} align="right" />
              <SortableTh label="Paid" sortKey="paid" sort={sort} onSort={handleSort} align="right" />
              <SortableTh label="Outstanding" sortKey="outstanding" sort={sort} onSort={handleSort} align="right" />
              <SortableTh label="Status" sortKey="status" sort={sort} onSort={handleSort} />
              <th className="px-3 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.length === 0 ? (
              <tr><td colSpan={12} className="px-4 py-10 text-center text-slate-400">No purchase orders found.</td></tr>
            ) : (
              rows.map((s) => (
                <tr key={s.po.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2">
                    <input type="checkbox" checked={selectedIds.includes(s.po.id)} onChange={() => toggleSelect(s.po.id)} />
                  </td>
                  <td className="px-3 py-2 font-semibold text-slate-900">{s.po.poNumber}<CompletenessBadge result={completenessById.get(s.po.id)} onClick={() => openFix(s.po)} /></td>
                  <td className="px-3 py-2 text-slate-600">{formatDateShort(s.po.poDate)}</td>
                  <td className={`px-3 py-2 text-slate-700 ${missingCellClass(completenessById.get(s.po.id), 'projectId')}`} onClick={(e) => { e.stopPropagation(); if (completenessById.get(s.po.id)?.missing.some((x) => x.key === 'projectId')) openFix(s.po, 'projectId'); }} title="Click to fill missing detail">{projMap.get(s.po.projectId)?.projectName || '— missing'}</td>
                  <td className={`px-3 py-2 text-slate-800 ${missingCellClass(completenessById.get(s.po.id), 'vendorName')}`} onClick={(e) => { e.stopPropagation(); if (completenessById.get(s.po.id)?.missing.some((x) => x.key === 'vendorName')) openFix(s.po, 'vendorName'); }} title="Click to fill missing detail">{s.po.vendorName || '— missing'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(s.valueBeforeGst, settings)}</td>
                  <td className={`px-3 py-2 text-right tabular-nums text-slate-500 ${missingCellClass(completenessById.get(s.po.id), 'gstRate')}`} title={hasMissing(completenessById.get(s.po.id), 'gstRate') ? 'GST 0% — check if exempt or missing' : undefined}>{formatCurrency(s.gstAmount, settings)}</td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums">{formatCurrency(s.totalValueInclGst, settings)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                    {(() => {
                      const payCount = paymentCountByPo.get(s.po.id) || 0;
                      const costCount = costCountByPo.get(s.po.id) || 0;
                      if (payCount === 0 && costCount === 0) {
                        return formatCurrency(s.actualPaid, settings);
                      }
                      const tip =
                        payCount > 0
                          ? `View ${payCount} matching payment(s) in Payment Register${costCount > 0 ? ` (${costCount} linked cost(s) also in Other Costs)` : ''}`
                          : `View ${costCount} linked cost(s) in Other Project Costs`;
                      return (
                        <button
                          type="button"
                          onClick={() => openPoPaidDrill(s.po)}
                          className="font-medium text-emerald-700 underline decoration-dotted hover:text-emerald-900"
                          title={tip}
                        >
                          {formatCurrency(s.actualPaid, settings)}
                        </button>
                      );
                    })()}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums text-amber-700">{formatCurrency(s.outstandingAmount, settings)}</td>
                  <td className="px-3 py-2">
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                      {s.effectiveStatus}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {s.po.status !== 'Cancelled' && (
                      <button
                        type="button"
                        onClick={() => {
                          setPrPoIds([s.po.id]);
                          setPrModalOpen(true);
                        }}
                        className="rounded p-1 text-teal-700 hover:bg-teal-50"
                        title="Create Payment Request"
                      >
                        <ReceiptText className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button type="button" onClick={() => openEdit(s.po)} className="rounded p-1 text-slate-500 hover:bg-slate-200" title="Edit">
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => duplicatePurchaseOrder(s.po.id)} className="rounded p-1 text-slate-500 hover:bg-slate-200" title="Duplicate">
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => setDeleteTarget(s.po)} className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700" title="Delete">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Create/Edit PO Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit PO — ${editing.poNumber}` : 'New Purchase Order'}
        maxWidth="max-w-3xl"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700">Cancel</button>
            <button type="button" onClick={handleSave} className="rounded-md bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800">Save PO</button>
          </div>
        }
      >
        <div className="space-y-3">
          {formError && <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700">{formError}</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">PO Number *</label>
              <input
                value={poNumber}
                onChange={(e) => setPoNumber(e.target.value)}
                placeholder="Enter PO number (e.g. 2026/PO/001)"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">PO Date</label>
              <input type="date" value={poDate} onChange={(e) => setPoDate(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as PurchaseOrderStatus)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
                {PO_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Project *</label>
              <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
                <option value="">Select Project…</option>
                {commercialProjects.map((p) => <option key={p.id} value={p.id}>{p.projectCode} — {p.projectName}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Required Payment Date</label>
              <input type="date" value={requiredPaymentDate} onChange={(e) => setRequiredPaymentDate(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Vendor / Firm Name *</label>
              <input value={vendorName} onChange={(e) => setVendorName(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Vendor Contact</label>
              <input value={vendorContact} onChange={(e) => setVendorContact(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div className="sm:col-span-3">
              <label className="mb-1 block text-[11px] font-medium text-slate-700">PO Description</label>
              <input value={description} onChange={(e) => setDescription(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Value Before GST ({settings.currencySymbol})</label>
              <input type="number" min={0} step="0.01" value={valueBeforeGst} onChange={(e) => setValueBeforeGst(safeNum(e.target.value))} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">GST Rate (%)</label>
              <input type="number" min={0} max={100} step="0.1" value={gstRate} onChange={(e) => setGstRate(safeNum(e.target.value))} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Approved Adjustment (±)</label>
              <input type="number" step="0.01" value={adjustmentAmount} onChange={(e) => setAdjustmentAmount(safeNum(e.target.value))} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3 rounded border border-slate-200 bg-slate-50 p-3 text-xs">
            <div>GST Amount: <strong className="tabular-nums">{formatCurrency(previewVals.gstAmount, settings)}</strong></div>
            <div>Total Incl. GST: <strong className="tabular-nums">{formatCurrency(previewVals.totalValueInclGst, settings)}</strong></div>
            <div>Adjusted Payable: <strong className="tabular-nums text-teal-800">{formatCurrency(previewVals.totalValueInclGst + previewVals.adjustmentAmount, settings)}</strong></div>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Remarks</label>
            <textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
          </div>
        </div>
      </Modal>

      <PaymentRequestModal open={prModalOpen} onClose={() => setPrModalOpen(false)} initialPoIds={prPoIds} />
      <CommercialImportModal open={importOpen} onClose={() => setImportOpen(false)} entity="pos" />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            await deletePurchaseOrder(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
        title="Delete Purchase Order?"
        message={`Delete PO "${deleteTarget?.poNumber}"? Tip: use status "Cancelled" to preserve audit history.`}
        confirmLabel="Delete PO"
      />
      {fixRecord && (
        <MissingDataModal
          open
          title="Fill missing PO details"
          recordLabel={`${fixRecord.poNumber} — ${fixRecord.vendorName}`}
          missing={completenessById.get(fixRecord.id)?.missing || []}
          initialValues={initialMissingValues(fixRecord as unknown as Record<string, unknown>, completenessById.get(fixRecord.id)?.missing || [])}
          focusKey={fixFocusKey}
        projects={commercialProjects}
          onClose={() => setFixRecord(null)}
          onSave={saveFix}
        />
      )}
    </div>
  );
};
