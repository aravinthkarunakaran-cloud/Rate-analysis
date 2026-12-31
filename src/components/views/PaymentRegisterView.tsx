import React, { useMemo, useState } from 'react';
import { AlertTriangle, Download, Pencil, Plus, RotateCcw, Search, Trash2, Upload, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type {
  PaymentAllocation,
  PaymentCategory,
  PaymentMethod,
  PaymentRecord,
  PaymentRecordStatus,
} from '../../types';
import {
  generateSequentialCode,
  getPaymentAllocationSum,
  getPaymentUnallocated,
  PAYMENT_CATEGORIES,
  PAYMENT_METHODS,
  safeNum,
} from '../../utils/commercialCalculations';
import { formatCurrency, formatDateShort, generateUid, nowIso, todayIsoDate } from '../../utils/formatters';
import { Modal } from '../ui/Modal';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { CommercialImportModal } from '../ui/CommercialImportModal';
import { compareSortValues, SortableTh, type SortState, toggleSort } from '../ui/SortableTh';
import { exportPaymentsToExcel } from '../../services/commercialExportService';
import { missingCellClass, paymentCompleteness, readIncompleteOnlyFlag, initialMissingValues } from '../../utils/completeness';
import { CompletenessBadge, IncompleteOnlyChip } from '../ui/CompletenessBadge';
import { MissingDataModal } from '../ui/MissingDataModal';
import { RegisterCountLabel } from '../ui/RegisterCountLabel';
import { type PoDrillFilter, readPoDrillFilter, setPoDrillFilter } from '../../utils/poDrillLink';

type PaymentSortKey =
  | 'paymentRef'
  | 'paymentDate'
  | 'project'
  | 'vendor'
  | 'allocations'
  | 'amount'
  | 'unallocated'
  | 'status';

export const PaymentRegisterView: React.FC = () => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    settings,
    canEdit,
    setRoute,
    savePayment,
    reversePayment,
    deletePayment,
  } = useApp();

  const projMap = useMemo(() => new Map(commercialProjects.map((p) => [p.id, p])), [commercialProjects]);
  const poMap = useMemo(() => new Map(purchaseOrders.map((p) => [p.id, p])), [purchaseOrders]);

  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('All');
  const [vendorFilter, setVendorFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState<PaymentRecordStatus | 'All'>('All');
  const [poFilter, setPoFilter] = useState<PoDrillFilter | null>(() => readPoDrillFilter('comm_payments'));
  const [modalOpen, setModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<PaymentRecord | null>(null);
  const [reverseTarget, setReverseTarget] = useState<PaymentRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PaymentRecord | null>(null);
  const [sort, setSort] = useState<SortState<PaymentSortKey> | null>(null);
  const [incompleteOnly, setIncompleteOnly] = useState(() => readIncompleteOnlyFlag('comm_payments'));
  const completenessById = useMemo(() => { const ids = new Set(commercialProjects.map((p) => p.id)); return new Map(payments.map((p) => [p.id, paymentCompleteness(p, ids)])); }, [payments, commercialProjects]);

  const [fixRecord, setFixRecord] = useState<PaymentRecord | null>(null);
  const [fixFocusKey, setFixFocusKey] = useState<string | undefined>(undefined);
  const openFix = (record: PaymentRecord, focusKey?: string) => {
    if (!canEdit) return;
    setFixRecord(record);
    setFixFocusKey(focusKey);
  };
  const saveFix = async (values: Record<string, string>) => {
    if (!fixRecord) return [];
    const { allocPoId, allocAmount, ...rest } = values;
    const merged = { ...fixRecord, ...rest, amount: rest.amount !== undefined ? Number(rest.amount) : fixRecord.amount,
      allocations: allocPoId ? [{ poId: allocPoId, amount: Number(allocAmount || Math.abs(fixRecord.amount)) }] : fixRecord.allocations,
      updatedAt: new Date().toISOString() };
    await savePayment(merged);
    setFixRecord(merged);
    return paymentCompleteness(merged, new Set(commercialProjects.map((x) => x.id))).missing;
  };
  const incompleteCount = useMemo(() => Array.from(completenessById.values()).filter((c) => c.isIncomplete).length, [completenessById]);

  const handleSort = (key: PaymentSortKey) => {
    const descDefault: PaymentSortKey[] = ['paymentDate', 'amount', 'unallocated'];
    setSort((prev) => toggleSort(prev, key, descDefault.includes(key) ? 'desc' : 'asc'));
  };

  // Form state
  const [paymentRef, setPaymentRef] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayIsoDate());
  const [projectId, setProjectId] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<PaymentCategory>('Material');
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<PaymentMethod>('Bank Transfer');
  const [transactionRef, setTransactionRef] = useState('');
  const [status, setStatus] = useState<PaymentRecordStatus>('Posted');
  const [allocations, setAllocations] = useState<PaymentAllocation[]>([]);
  const [allowOverAllocation, setAllowOverAllocation] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [formError, setFormError] = useState('');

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

  const hasMissingProject = useMemo(
    () => payments.some((p) => !p.projectId || !projMap.has(p.projectId)),
    [payments, projMap]
  );

  const hasMissingVendor = useMemo(
    () => payments.some((p) => !(p.vendorName || '').trim()),
    [payments]
  );

  const linkedCostCountForPo = useMemo(
    () => (poFilter ? otherCosts.filter((c) => c.linkedPoId === poFilter.poId).length : 0),
    [otherCosts, poFilter]
  );

  const hasActiveFilters =
    Boolean(search.trim()) ||
    Boolean(poFilter) ||
    projectFilter !== 'All' ||
    vendorFilter !== 'All' ||
    statusFilter !== 'All' ||
    incompleteOnly;

  const clearFilters = () => {
    setSearch('');
    setProjectFilter('All');
    setVendorFilter('All');
    setStatusFilter('All');
    setPoFilter(null);
    setIncompleteOnly(false);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const vendorKey = vendorFilter === 'All' || vendorFilter === '__missing__' ? '' : vendorFilter.toLowerCase();
    const list = payments.filter((p) => {
      if (poFilter && !(p.allocations || []).some((a) => a.poId === poFilter.poId)) {
        return false;
      }
      if (projectFilter === '__missing__') {
        if (p.projectId && projMap.has(p.projectId)) return false;
      } else if (projectFilter !== 'All' && p.projectId !== projectFilter) {
        return false;
      }
      if (vendorFilter === '__missing__') {
        if ((p.vendorName || '').trim()) return false;
      } else if (vendorFilter !== 'All' && (p.vendorName || '').trim().toLowerCase() !== vendorKey) {
        return false;
      }
      if (statusFilter !== 'All' && p.status !== statusFilter) return false;
      if (incompleteOnly && !completenessById.get(p.id)?.isIncomplete) return false;
      if (q) {
        const hit =
          p.paymentRef.toLowerCase().includes(q) ||
          p.vendorName.toLowerCase().includes(q) ||
          p.transactionRef.toLowerCase().includes(q) ||
          (projMap.get(p.projectId)?.projectName || '').toLowerCase().includes(q) ||
          (p.allocations || []).some((a) =>
            (poMap.get(a.poId)?.poNumber || a.poId).toLowerCase().includes(q)
          );
        if (!hit) return false;
      }
      return true;
    });

    if (!sort) return list;
    return [...list].sort((a, b) => {
      switch (sort.key) {
        case 'paymentRef':
          return compareSortValues(a.paymentRef, b.paymentRef, sort.dir);
        case 'paymentDate':
          return compareSortValues(a.paymentDate, b.paymentDate, sort.dir);
        case 'project':
          return compareSortValues(
            projMap.get(a.projectId)?.projectName || '',
            projMap.get(b.projectId)?.projectName || '',
            sort.dir
          );
        case 'vendor':
          return compareSortValues(a.vendorName, b.vendorName, sort.dir);
        case 'allocations':
          return compareSortValues(getPaymentAllocationSum(a), getPaymentAllocationSum(b), sort.dir);
        case 'amount':
          return compareSortValues(a.amount, b.amount, sort.dir);
        case 'unallocated':
          return compareSortValues(getPaymentUnallocated(a), getPaymentUnallocated(b), sort.dir);
        case 'status':
          return compareSortValues(a.status, b.status, sort.dir);
        default:
          return 0;
      }
    });
  }, [payments, poFilter, projectFilter, vendorFilter, statusFilter, search, projMap, poMap, sort, incompleteOnly, completenessById]);

  const totalPosted = useMemo(
    () => filtered.filter((p) => p.status === 'Posted').reduce((a, p) => a + p.amount, 0),
    [filtered]
  );

  const allocSum = allocations.reduce((a, x) => a + safeNum(x.amount), 0);
  const unalloc = safeNum(amount) - allocSum;
  const eligiblePos = useMemo(
    () => purchaseOrders.filter((po) => po.projectId === projectId && po.status !== 'Cancelled'),
    [purchaseOrders, projectId]
  );
  const getAllocationPoOptions = (currentPoId: string) => {
    const options = [...eligiblePos];
    if (currentPoId && !options.some((po) => po.id === currentPoId)) {
      const existing = poMap.get(currentPoId);
      if (existing) options.unshift(existing);
    }
    return options;
  };
  const hasCrossProjectAllocation = allocations.some((a) => {
    const po = poMap.get(a.poId);
    return Boolean(po && projectId && po.projectId !== projectId);
  });

  const openCreate = () => {
    setEditing(null);
    setPaymentRef(generateSequentialCode(payments.map((p) => p.paymentRef), 'PAY'));
    setPaymentDate(todayIsoDate());
    setProjectId(commercialProjects[0]?.id || '');
    setVendorName('');
    setDescription('');
    setCategory('Material');
    setAmount(0);
    setMethod('Bank Transfer');
    setTransactionRef('');
    setStatus('Posted');
    setAllocations([]);
    setAllowOverAllocation(false);
    setRemarks('');
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (p: PaymentRecord) => {
    setEditing(p);
    setPaymentRef(p.paymentRef);
    setPaymentDate(p.paymentDate);
    setProjectId(p.projectId);
    setVendorName(p.vendorName);
    setDescription(p.description);
    setCategory(p.category);
    setAmount(p.amount);
    setMethod(p.method);
    setTransactionRef(p.transactionRef);
    setStatus(p.status);
    setAllocations([...(p.allocations || [])]);
    setAllowOverAllocation(Boolean(p.allowOverAllocation));
    setRemarks(p.remarks);
    setFormError('');
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!canEdit) return;
    if (!projectId || !vendorName.trim()) {
      setFormError('Project and Vendor / Payee Name are required.');
      return;
    }
    if (safeNum(amount) === 0) {
      setFormError('Payment amount must be non-zero.');
      return;
    }
    if (Math.abs(allocSum) > Math.abs(safeNum(amount)) + 0.01 && !allowOverAllocation) {
      setFormError('Total PO allocations exceed payment amount. Adjust allocations or confirm exception.');
      return;
    }
    const ts = nowIso();
    await savePayment({
      id: editing?.id || generateUid('pay'),
      paymentRef: paymentRef.trim(),
      paymentDate,
      projectId,
      vendorName: vendorName.trim(),
      description: description.trim(),
      category,
      amount: safeNum(amount),
      method,
      transactionRef: transactionRef.trim(),
      status,
      allocations: allocations.filter((a) => a.poId && safeNum(a.amount) !== 0),
      allowOverAllocation,
      reversesPaymentId: editing?.reversesPaymentId,
      remarks: remarks.trim(),
      createdAt: editing?.createdAt || ts,
      updatedAt: ts,
    });
    setModalOpen(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Manual Payment Register</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Only <strong>Posted</strong> payments explicitly allocated to POs reduce PO outstanding. Edit any record directly or use Reversal entries for an audit trail.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (
            <button type="button" onClick={() => setImportOpen(true)} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
              <Upload className="h-3.5 w-3.5" /> Import
            </button>
          )}
          <button type="button" onClick={() => exportPaymentsToExcel(filtered, commercialProjects, purchaseOrders, 'xlsx')} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
            <Download className="h-3.5 w-3.5" /> Export Excel
          </button>
          {canEdit && (
            <button type="button" onClick={openCreate} className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800">
              <Plus className="h-3.5 w-3.5" /> Record Payment
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ref, vendor, UTR…" className="w-full rounded border border-slate-300 py-1.5 pl-8 pr-2 text-xs" />
          </div>
          <select aria-label="Filter by project" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} className="max-w-[220px] rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
            <option value="All">All Projects</option>
            {hasMissingProject && <option value="__missing__">Missing / Unassigned</option>}
            {commercialProjects.map((p) => <option key={p.id} value={p.id}>{p.projectCode} · {p.projectName}</option>)}
          </select>
          <select aria-label="Filter by vendor" value={vendorFilter} onChange={(e) => setVendorFilter(e.target.value)} className="max-w-[220px] rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
            <option value="All">All Vendors</option>
            {hasMissingVendor && <option value="__missing__">Missing / Blank</option>}
            {vendorOptions.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
          <select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as PaymentRecordStatus | 'All')} className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
            <option value="All">All Statuses</option>
            <option value="Draft">Draft</option>
            <option value="Posted">Posted</option>
            <option value="Reversed">Reversed</option>
          </select>
          <IncompleteOnlyChip active={incompleteOnly} count={incompleteCount} onToggle={() => setIncompleteOnly((v) => !v)} />
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              <X className="h-3 w-3" /> Clear filters
            </button>
          )}
        </div>
        <div className="text-xs text-slate-600 whitespace-nowrap">
          <span className="mr-2 text-slate-500">{filtered.length} of {payments.length} shown</span>
          Net Posted Total: <strong className="tabular-nums text-emerald-700">{formatCurrency(totalPosted, settings)}</strong>
        </div>
      </div>

      {poFilter && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs text-teal-900">
          <span>
            Showing payments allocated to PO <strong>{poFilter.poNumber}</strong>
            {poMap.get(poFilter.poId)?.vendorName ? ` · ${poMap.get(poFilter.poId)!.vendorName}` : ''}
            {' '}({filtered.length} matching record{filtered.length === 1 ? '' : 's'}).
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {linkedCostCountForPo > 0 && (
              <button
                type="button"
                onClick={() => {
                  setPoDrillFilter('comm_costs', poFilter);
                  setRoute('comm_costs');
                }}
                className="rounded border border-teal-700 bg-white px-2.5 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-100"
              >
                View {linkedCostCountForPo} linked cost{linkedCostCountForPo === 1 ? '' : 's'} in Other Costs →
              </button>
            )}
            <button
              type="button"
              onClick={() => setPoFilter(null)}
              className="inline-flex items-center gap-1 rounded border border-teal-300 bg-white px-2.5 py-1 text-[11px] font-medium text-teal-900 hover:bg-teal-100"
            >
              <X className="h-3 w-3" /> Show all payments
            </button>
          </div>
        </div>
      )}

      <RegisterCountLabel
        shown={filtered.length}
        total={payments.length}
        activeFilters={[
          ...(poFilter ? [`PO: ${poFilter.poNumber}`] : []),
          ...(projectFilter !== 'All' ? [`project: ${projMap.get(projectFilter)?.projectName || projectFilter}`] : []),
          ...(vendorFilter !== 'All' ? [`vendor: ${vendorFilter}`] : []),
          ...(statusFilter !== 'All' ? [`status: ${statusFilter}`] : []),
          ...(incompleteOnly ? ['incomplete only'] : []),
          ...(search.trim() ? [`search: "${search.trim()}"`] : []),
        ]}
        note={(() => { const n = payments.filter((p) => p.status !== 'Posted').length; return n > 0 ? `total includes ${n} reversed/non-posted` : undefined; })()}
      />

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[960px] text-left text-xs">
          <thead className="bg-slate-50 text-[11px] text-slate-600">
            <tr>
              <SortableTh label="Payment Ref" sortKey="paymentRef" sort={sort} onSort={handleSort} />
              <SortableTh label="Date" sortKey="paymentDate" sort={sort} onSort={handleSort} />
              <SortableTh label="Project" sortKey="project" sort={sort} onSort={handleSort} />
              <SortableTh label="Vendor / Payee" sortKey="vendor" sort={sort} onSort={handleSort} />
              <SortableTh label="Allocated PO(s)" sortKey="allocations" sort={sort} onSort={handleSort} />
              <SortableTh label="Amount" sortKey="amount" sort={sort} onSort={handleSort} align="right" />
              <SortableTh label="Unallocated" sortKey="unallocated" sort={sort} onSort={handleSort} align="right" />
              <SortableTh label="Status" sortKey="status" sort={sort} onSort={handleSort} />
              <th className="px-3 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filtered.length === 0 ? (
              <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-400">No payments recorded yet.</td></tr>
            ) : (
              filtered.map((p) => (
                <tr key={p.id} className={p.status === 'Reversed' ? 'bg-slate-50/70 text-slate-400' : 'hover:bg-slate-50'}>
                  <td className="px-3 py-2 font-semibold text-slate-900">{p.paymentRef}<CompletenessBadge result={completenessById.get(p.id)} onClick={canEdit ? () => openFix(p) : undefined} /></td>
                  <td className="px-3 py-2">{formatDateShort(p.paymentDate)}</td>
                  <td className={`px-3 py-2 ${missingCellClass(completenessById.get(p.id), 'projectId')}`} onClick={(e) => { e.stopPropagation(); if (canEdit && completenessById.get(p.id)?.missing.some((x) => x.key === 'projectId')) openFix(p, 'projectId'); }} title={canEdit ? 'Click to fill missing detail' : undefined}>{projMap.get(p.projectId)?.projectName || '— missing'}</td>
                  <td className={`px-3 py-2 ${missingCellClass(completenessById.get(p.id), 'vendorName')}`} onClick={(e) => { e.stopPropagation(); if (canEdit && completenessById.get(p.id)?.missing.some((x) => x.key === 'vendorName')) openFix(p, 'vendorName'); }} title={canEdit ? 'Click to fill missing detail' : undefined}>{p.vendorName || '— missing'}</td>
                  <td className={`px-3 py-2 text-[11px] ${missingCellClass(completenessById.get(p.id), 'allocations')}`} onClick={(e) => { e.stopPropagation(); if (canEdit && completenessById.get(p.id)?.missing.some((x) => x.key === 'allocations')) openFix(p, 'allocations'); }} title={canEdit ? 'Click to fill missing detail' : undefined}>
                    {(p.allocations || []).length === 0
                      ? <span className="font-medium text-red-700">Unallocated — missing PO link</span>
                      : p.allocations.map((a) => `${poMap.get(a.poId)?.poNumber || a.poId} (${formatCurrency(a.amount, settings)})`).join(', ')}
                  </td>
                  <td className={`px-3 py-2 text-right font-semibold tabular-nums ${p.amount < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                    {formatCurrency(p.amount, settings)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-500">
                    {formatCurrency(getPaymentUnallocated(p), settings)}
                  </td>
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
                      <div className="inline-flex items-center gap-1">
                        <button type="button" onClick={() => openEdit(p)} className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900" title={`Edit ${p.status} Payment`}>
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        {p.status === 'Draft' && (
                          <button type="button" onClick={() => setDeleteTarget(p)} className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700" title="Delete Draft">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {p.status === 'Posted' && !p.reversesPaymentId && (
                          <button
                            type="button"
                            onClick={() => setReverseTarget(p)}
                            className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-0.5 text-[10px] font-medium text-red-700 hover:bg-red-50"
                            title="Create audit reversal record"
                          >
                            <RotateCcw className="h-3 w-3" /> Reverse
                          </button>
                        )}
                      </div>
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

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Payment — ${editing.paymentRef}` : 'Record Manual Payment'}
        maxWidth="max-w-3xl"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700">Cancel</button>
            <button type="button" onClick={handleSave} className="rounded-md bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800">Save Payment</button>
          </div>
        }
      >
        <div className="space-y-3">
          {editing?.status === 'Posted' && (
            <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span>
                You are editing a <strong>Posted</strong> payment. Changes update PO outstanding balances immediately. Use <strong>Reverse</strong> from the register if you need a strict audit reversal trail.
              </span>
            </div>
          )}
          {formError && <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700">{formError}</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Payment Ref</label>
              <input value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Payment Date</label>
              <input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as PaymentRecordStatus)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
                <option value="Draft">Draft (does NOT reduce PO)</option>
                <option value="Posted">Posted (actual paid)</option>
                {(editing?.status === 'Reversed' || status === 'Reversed') && (
                  <option value="Reversed">Reversed (audit record)</option>
                )}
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
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Category</label>
              <select value={category} onChange={(e) => setCategory(e.target.value as PaymentCategory)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
                {PAYMENT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Vendor / Payee *</label>
              <input list="payment-vendor-options" value={vendorName} onChange={(e) => setVendorName(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
              <datalist id="payment-vendor-options">
                {vendorOptions.map((v) => <option key={v} value={v} />)}
              </datalist>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Amount ({settings.currencySymbol}) *</label>
              <input type="number" step="0.01" value={amount} onChange={(e) => setAmount(safeNum(e.target.value))} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-semibold tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Method</label>
              <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
                {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">UTR / Cheque No.</label>
              <input value={transactionRef} onChange={(e) => setTransactionRef(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Description</label>
              <input value={description} onChange={(e) => setDescription(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
          </div>

          {/* Explicit PO Allocation Editor */}
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-800">Explicit PO Allocations (Optional — never auto-allocated)</span>
              <button
                type="button"
                onClick={() => setAllocations((prev) => [...prev, { poId: eligiblePos[0]?.id || '', amount: Math.max(0, unalloc) }])}
                disabled={eligiblePos.length === 0}
                className="rounded border border-teal-700 bg-white px-2 py-0.5 text-[11px] font-medium text-teal-800 hover:bg-teal-50 disabled:opacity-40"
              >
                + Allocate PO
              </button>
            </div>
            {allocations.length === 0 ? (
              <p className="text-[11px] text-slate-500">No PO allocations yet — payment will be tracked as unallocated.</p>
            ) : (
              <div className="space-y-2">
                {hasCrossProjectAllocation && (
                  <p className="rounded bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 border border-amber-200">
                    One or more allocated POs belong to a different project. Update or remove them if needed.
                  </p>
                )}
                {allocations.map((a, idx) => {
                  const rowOptions = getAllocationPoOptions(a.poId);
                  return (
                    <div key={idx} className="flex items-center gap-2">
                      <select
                        value={a.poId}
                        onChange={(e) =>
                          setAllocations((prev) => prev.map((x, i) => (i === idx ? { ...x, poId: e.target.value } : x)))
                        }
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        {!a.poId && <option value="">Select PO…</option>}
                        {rowOptions.map((po) => {
                          const flags: string[] = [];
                          if (po.status === 'Cancelled') flags.push('Cancelled');
                          if (projectId && po.projectId !== projectId) {
                            flags.push(projMap.get(po.projectId)?.projectCode || 'Other project');
                          }
                          const suffix = flags.length ? ` (${flags.join(', ')})` : '';
                          return (
                            <option key={po.id} value={po.id}>
                              {po.poNumber} · {po.vendorName}{suffix}
                            </option>
                          );
                        })}
                        {a.poId && !rowOptions.some((po) => po.id === a.poId) && (
                          <option value={a.poId}>{a.poId} (Missing PO)</option>
                        )}
                      </select>
                      <input
                        type="number"
                        step="0.01"
                        value={a.amount}
                        onChange={(e) =>
                          setAllocations((prev) => prev.map((x, i) => (i === idx ? { ...x, amount: safeNum(e.target.value) } : x)))
                        }
                        className="w-32 rounded border border-slate-300 bg-white px-2 py-1 text-right text-xs tabular-nums"
                      />
                      <button type="button" onClick={() => setAllocations((prev) => prev.filter((_, i) => i !== idx))} className="text-red-600 hover:underline text-xs">
                        Remove
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
              <span>Allocated: <strong>{formatCurrency(allocSum, settings)}</strong> · Remaining Unallocated: <strong className={unalloc < -0.01 ? 'text-red-700' : ''}>{formatCurrency(unalloc, settings)}</strong></span>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={allowOverAllocation} onChange={(e) => setAllowOverAllocation(e.target.checked)} />
                Authorize over-allocation exception
              </label>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Remarks</label>
            <textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
          </div>
        </div>
      </Modal>

      <CommercialImportModal open={importOpen} onClose={() => setImportOpen(false)} entity="payments" />
      <ConfirmDialog
        open={Boolean(reverseTarget)}
        onCancel={() => setReverseTarget(null)}
        onConfirm={async () => {
          if (reverseTarget) {
            await reversePayment(reverseTarget.id);
            setReverseTarget(null);
          }
        }}
        title="Reverse Posted Payment?"
        message={`This keeps ${reverseTarget?.paymentRef} in the audit trail (marked Reversed) and creates a negative reversal entry that restores any allocated PO outstanding balances.`}
        confirmLabel="Create Reversal Entry"
      />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            await deletePayment(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
        title="Delete Draft Payment?"
        message={`Delete draft voucher ${deleteTarget?.paymentRef}?`}
        confirmLabel="Delete Draft"
      />
      {fixRecord && (
        <MissingDataModal
          open
          title="Fill missing payment details"
          recordLabel={`${fixRecord.paymentRef} — ${fixRecord.vendorName}`}
          missing={completenessById.get(fixRecord.id)?.missing || []}
          initialValues={initialMissingValues(fixRecord as unknown as Record<string, unknown>, completenessById.get(fixRecord.id)?.missing || [])}
          focusKey={fixFocusKey}
        projects={commercialProjects}
        purchaseOrders={purchaseOrders}
        paymentAmount={fixRecord?.amount}
          onClose={() => setFixRecord(null)}
          onSave={saveFix}
        />
      )}
    </div>
  );
};
