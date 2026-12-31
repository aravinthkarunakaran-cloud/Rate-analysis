import React, { useMemo, useState } from 'react';
import { Download, Pencil, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { OtherCostCategory, OtherCostEntryType, OtherProjectCost } from '../../types';
import {
  computePettyCashBalances,
  generateSequentialCode,
  isOtherCostIncludedInMargin,
  normalizePersonKey,
  OTHER_COST_CATEGORIES,
  OTHER_COST_ENTRY_TYPES,
  safeNum,
} from '../../utils/commercialCalculations';
import { formatCurrency, formatDateShort, generateUid, nowIso, todayIsoDate } from '../../utils/formatters';
import { Modal } from '../ui/Modal';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { CommercialImportModal } from '../ui/CommercialImportModal';
import { compareSortValues, SortableTh, type SortState, toggleSort } from '../ui/SortableTh';
import { exportOtherCostsToExcel } from '../../services/commercialExportService';
import { missingCellClass, otherCostCompleteness, readIncompleteOnlyFlag, initialMissingValues } from '../../utils/completeness';
import { CompletenessBadge, IncompleteOnlyChip } from '../ui/CompletenessBadge';
import { MissingDataModal } from '../ui/MissingDataModal';
import { RegisterCountLabel } from '../ui/RegisterCountLabel';
import { type PoDrillFilter, readPoDrillFilter, setPoDrillFilter } from '../../utils/poDrillLink';

type OtherCostSortKey =
  | 'costRef'
  | 'costDate'
  | 'project'
  | 'category'
  | 'description'
  | 'paidBy'
  | 'beforeGst'
  | 'total'
  | 'entryType'
  | 'marginImpact';

export const OtherCostsView: React.FC = () => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    pettyCashEntries,
    settings,
    setRoute,
    saveOtherCost,
    deleteOtherCost,
  } = useApp();

  const projMap = useMemo(() => new Map(commercialProjects.map((p) => [p.id, p])), [commercialProjects]);
  const poMap = useMemo(() => new Map(purchaseOrders.map((p) => [p.id, p])), [purchaseOrders]);

  const pettyCashPortfolio = useMemo(
    () => computePettyCashBalances(pettyCashEntries, otherCosts, { costBasis: 'incl_gst' }),
    [pettyCashEntries, otherCosts]
  );

  const knownPaidByNames = useMemo(
    () => pettyCashPortfolio.holders.map((h) => h.holderName),
    [pettyCashPortfolio.holders]
  );

  const balanceByKey = useMemo(() => {
    const m = new Map<string, number>();
    for (const h of pettyCashPortfolio.holders) m.set(h.holderKey, h.balance);
    return m;
  }, [pettyCashPortfolio.holders]);

  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('All');
  const [paidByFilter, setPaidByFilter] = useState('All');
  const [poFilter, setPoFilter] = useState<PoDrillFilter | null>(() => readPoDrillFilter('comm_costs'));
  const [modalOpen, setModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<OtherProjectCost | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OtherProjectCost | null>(null);
  const [sort, setSort] = useState<SortState<OtherCostSortKey> | null>(null);
  const [incompleteOnly, setIncompleteOnly] = useState(() => readIncompleteOnlyFlag('comm_costs'));
  const completenessById = useMemo(() => { const ids = new Set(commercialProjects.map((p) => p.id)); return new Map(otherCosts.map((c) => [c.id, otherCostCompleteness(c, ids)])); }, [otherCosts, commercialProjects]);

  const [fixRecord, setFixRecord] = useState<OtherProjectCost | null>(null);
  const [fixFocusKey, setFixFocusKey] = useState<string | undefined>(undefined);
  const openFix = (record: OtherProjectCost, focusKey?: string) => { setFixRecord(record); setFixFocusKey(focusKey); };
  const saveFix = async (values: Record<string, string>) => {
    if (!fixRecord) return [];
    const gstAmount = values.gstAmount !== undefined ? Number(values.gstAmount) : fixRecord.gstAmount;
    const totalAmount = values.totalAmount !== undefined ? Number(values.totalAmount) : fixRecord.amountBeforeGst + gstAmount;
    const merged = { ...fixRecord, ...values, gstAmount, totalAmount,
      amountBeforeGst: values.totalAmount !== undefined ? Math.max(0, totalAmount - gstAmount) : fixRecord.amountBeforeGst,
      updatedAt: new Date().toISOString() };
    await saveOtherCost(merged);
    setFixRecord(merged);
    return otherCostCompleteness(merged, new Set(commercialProjects.map((p) => p.id))).missing;
  };
  const incompleteCount = useMemo(() => Array.from(completenessById.values()).filter((c) => c.isIncomplete).length, [completenessById]);

  const handleSort = (key: OtherCostSortKey) => {
    const descDefault: OtherCostSortKey[] = ['costDate', 'beforeGst', 'total'];
    setSort((prev) => toggleSort(prev, key, descDefault.includes(key) ? 'desc' : 'asc'));
  };

  // Form
  const [costRef, setCostRef] = useState('');
  const [costDate, setCostDate] = useState(todayIsoDate());
  const [projectId, setProjectId] = useState('');
  const [category, setCategory] = useState<OtherCostCategory>('Site Expenses');
  const [description, setDescription] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [paidBy, setPaidBy] = useState('');
  const [amountBeforeGst, setAmountBeforeGst] = useState(0);
  const [gstAmount, setGstAmount] = useState(0);
  const [includeInMargin, setIncludeInMargin] = useState(true);
  const [entryType, setEntryType] = useState<OtherCostEntryType>('Project Cost');
  const [linkedPoId, setLinkedPoId] = useState('');
  const [remarks, setRemarks] = useState('');
  const [formError, setFormError] = useState('');

  const matchingPaymentCountForPo = useMemo(
    () =>
      poFilter
        ? payments.filter((p) => (p.allocations || []).some((a) => a.poId === poFilter.poId)).length
        : 0,
    [payments, poFilter]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const paidByFilterKey = paidByFilter !== 'All' && paidByFilter !== '__unassigned__'
      ? normalizePersonKey(paidByFilter)
      : null;
    const list = otherCosts.filter((c) => {
      if (poFilter && c.linkedPoId !== poFilter.poId) return false;
      if (projectFilter !== 'All' && c.projectId !== projectFilter) return false;
      if (incompleteOnly && !completenessById.get(c.id)?.isIncomplete) return false;
      if (paidByFilter === '__unassigned__' && normalizePersonKey(c.paidBy)) return false;
      if (paidByFilterKey && normalizePersonKey(c.paidBy) !== paidByFilterKey) return false;
      if (q) {
        const hit =
          c.costRef.toLowerCase().includes(q) ||
          c.description.toLowerCase().includes(q) ||
          c.vendorName.toLowerCase().includes(q) ||
          (c.paidBy || '').toLowerCase().includes(q) ||
          c.category.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });

    if (!sort) return list;
    return [...list].sort((a, b) => {
      switch (sort.key) {
        case 'costRef':
          return compareSortValues(a.costRef, b.costRef, sort.dir);
        case 'costDate':
          return compareSortValues(a.costDate, b.costDate, sort.dir);
        case 'project':
          return compareSortValues(
            projMap.get(a.projectId)?.projectName || '',
            projMap.get(b.projectId)?.projectName || '',
            sort.dir
          );
        case 'category':
          return compareSortValues(a.category, b.category, sort.dir);
        case 'description':
          return compareSortValues(a.description, b.description, sort.dir);
        case 'paidBy':
          return compareSortValues(a.paidBy || '', b.paidBy || '', sort.dir);
        case 'beforeGst':
          return compareSortValues(a.amountBeforeGst, b.amountBeforeGst, sort.dir);
        case 'total':
          return compareSortValues(a.totalAmount, b.totalAmount, sort.dir);
        case 'entryType':
          return compareSortValues(a.entryType, b.entryType, sort.dir);
        case 'marginImpact':
          return compareSortValues(isOtherCostIncludedInMargin(a), isOtherCostIncludedInMargin(b), sort.dir);
        default:
          return 0;
      }
    });
  }, [otherCosts, poFilter, projectFilter, paidByFilter, search, projMap, sort, incompleteOnly, completenessById]);

  const includedTotal = filtered
    .filter(isOtherCostIncludedInMargin)
    .reduce((a, c) => a + c.amountBeforeGst, 0);

  const openCreate = () => {
    setEditing(null);
    setCostRef(generateSequentialCode(otherCosts.map((c) => c.costRef), 'CST'));
    setCostDate(todayIsoDate());
    setProjectId(commercialProjects[0]?.id || '');
    setCategory('Site Expenses');
    setDescription('');
    setVendorName('');
    setPaidBy('');
    setAmountBeforeGst(0);
    setGstAmount(0);
    setIncludeInMargin(true);
    setEntryType('Project Cost');
    setLinkedPoId('');
    setRemarks('');
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (c: OtherProjectCost) => {
    setEditing(c);
    setCostRef(c.costRef);
    setCostDate(c.costDate);
    setProjectId(c.projectId);
    setCategory(c.category);
    setDescription(c.description);
    setVendorName(c.vendorName);
    setPaidBy(c.paidBy || '');
    setAmountBeforeGst(c.amountBeforeGst);
    setGstAmount(c.gstAmount);
    setIncludeInMargin(c.includeInMargin);
    setEntryType(c.entryType);
    setLinkedPoId(c.linkedPoId || '');
    setRemarks(c.remarks);
    setFormError('');
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!projectId || !description.trim()) {
      setFormError('Project and Description are required.');
      return;
    }
    const ts = nowIso();
    const before = Math.max(0, safeNum(amountBeforeGst));
    const gst = Math.max(0, safeNum(gstAmount));
    await saveOtherCost({
      id: editing?.id || generateUid('cst'),
      costRef: costRef.trim(),
      costDate,
      projectId,
      category,
      description: description.trim(),
      vendorName: vendorName.trim(),
      paidBy: paidBy.trim() || undefined,
      amountBeforeGst: before,
      gstAmount: gst,
      totalAmount: before + gst,
      includeInMargin,
      entryType,
      linkedPoId: linkedPoId || undefined,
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
          <h1 className="text-xl font-bold text-slate-900">Other Project Costs</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Only <strong>Project Cost</strong> entries with <strong>Include in Margin = Yes</strong> and <strong>no Linked PO</strong> enter Estimated Project Cost.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setImportOpen(true)} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
            <Upload className="h-3.5 w-3.5" /> Import
          </button>
          <button type="button" onClick={() => exportOtherCostsToExcel(filtered, commercialProjects, purchaseOrders, 'xlsx')} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
            <Download className="h-3.5 w-3.5" /> Export Excel
          </button>
          <button type="button" onClick={openCreate} className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800">
            <Plus className="h-3.5 w-3.5" /> Add Cost Entry
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ref, description, paid by, category…" className="w-full rounded border border-slate-300 py-1.5 pl-8 pr-2 text-xs" />
          </div>
          <select value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
            <option value="All">All Projects</option>
            {commercialProjects.map((p) => <option key={p.id} value={p.id}>{p.projectCode} · {p.projectName}</option>)}
          </select>
          <select value={paidByFilter} onChange={(e) => setPaidByFilter(e.target.value)} className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs" aria-label="Filter by paid by">
            <option value="All">All Paid By</option>
            <option value="__unassigned__">Unassigned (No Paid By)</option>
            {knownPaidByNames.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <IncompleteOnlyChip active={incompleteOnly} count={incompleteCount} onToggle={() => setIncompleteOnly((v) => !v)} />
        </div>
        <div className="text-xs text-slate-600">
          Included in Margin (Excl. GST): <strong className="tabular-nums text-teal-800">{formatCurrency(includedTotal, settings)}</strong>
        </div>
      </div>

      {poFilter && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs text-teal-900">
          <span>
            Showing other project costs linked to PO <strong>{poFilter.poNumber}</strong>
            {poMap.get(poFilter.poId)?.vendorName ? ` · ${poMap.get(poFilter.poId)!.vendorName}` : ''}
            {' '}({filtered.length} matching record{filtered.length === 1 ? '' : 's'}).
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {matchingPaymentCountForPo > 0 && (
              <button
                type="button"
                onClick={() => {
                  setPoDrillFilter('comm_payments', poFilter);
                  setRoute('comm_payments');
                }}
                className="rounded border border-teal-700 bg-white px-2.5 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-100"
              >
                View {matchingPaymentCountForPo} matching payment{matchingPaymentCountForPo === 1 ? '' : 's'} in Payment Register →
              </button>
            )}
            <button
              type="button"
              onClick={() => setPoFilter(null)}
              className="inline-flex items-center gap-1 rounded border border-teal-300 bg-white px-2.5 py-1 text-[11px] font-medium text-teal-900 hover:bg-teal-100"
            >
              <X className="h-3 w-3" /> Show all costs
            </button>
          </div>
        </div>
      )}

      <RegisterCountLabel
        shown={filtered.length}
        total={otherCosts.length}
        activeFilters={[
          ...(poFilter ? [`PO: ${poFilter.poNumber}`] : []),
          ...(projectFilter !== 'All' ? [`project: ${projMap.get(projectFilter)?.projectName || projectFilter}`] : []),
          ...(paidByFilter !== 'All' ? [`paid by: ${paidByFilter === '__unassigned__' ? 'unassigned' : paidByFilter}`] : []),
          ...(incompleteOnly ? ['incomplete only'] : []),
          ...(search.trim() ? [`search: "${search.trim()}"`] : []),
        ]}
      />

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[1040px] text-left text-xs">
          <thead className="bg-slate-50 text-[11px] text-slate-600">
            <tr>
              <SortableTh label="Ref" sortKey="costRef" sort={sort} onSort={handleSort} />
              <SortableTh label="Date" sortKey="costDate" sort={sort} onSort={handleSort} />
              <SortableTh label="Project" sortKey="project" sort={sort} onSort={handleSort} />
              <SortableTh label="Category" sortKey="category" sort={sort} onSort={handleSort} />
              <SortableTh label="Description" sortKey="description" sort={sort} onSort={handleSort} />
              <SortableTh label="Paid By" sortKey="paidBy" sort={sort} onSort={handleSort} />
              <SortableTh label="Before GST" sortKey="beforeGst" sort={sort} onSort={handleSort} align="right" />
              <SortableTh label="Total" sortKey="total" sort={sort} onSort={handleSort} align="right" />
              <SortableTh label="Entry Type" sortKey="entryType" sort={sort} onSort={handleSort} />
              <SortableTh label="Margin Impact" sortKey="marginImpact" sort={sort} onSort={handleSort} />
              <th className="px-3 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filtered.length === 0 ? (
              <tr><td colSpan={11} className="px-4 py-10 text-center text-slate-400">No additional cost entries recorded.</td></tr>
            ) : (
              filtered.map((c) => {
                const counts = isOtherCostIncludedInMargin(c);
                return (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-semibold text-slate-900">{c.costRef}<CompletenessBadge result={completenessById.get(c.id)} onClick={() => openFix(c)} /></td>
                    <td className="px-3 py-2 text-slate-600">{formatDateShort(c.costDate)}</td>
                    <td className={`px-3 py-2 ${missingCellClass(completenessById.get(c.id), 'projectId')}`} onClick={(e) => { e.stopPropagation(); if (completenessById.get(c.id)?.missing.some((x) => x.key === 'projectId')) openFix(c, 'projectId'); }} title="Click to fill missing detail">{projMap.get(c.projectId)?.projectName || '— missing'}</td>
                    <td className="px-3 py-2">{c.category}</td>
                    <td className="px-3 py-2">
                      <div className={`font-medium text-slate-800 ${missingCellClass(completenessById.get(c.id), 'description')}`} onClick={(e) => { e.stopPropagation(); if (completenessById.get(c.id)?.missing.some((x) => x.key === 'description')) openFix(c, 'description'); }} title="Click to fill missing detail">{c.description || '— missing description'}</div>
                      {c.linkedPoId && (
                        <div className="text-[10px] text-amber-700">
                          Linked to PO {poMap.get(c.linkedPoId)?.poNumber || c.linkedPoId} (deduplicated)
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {c.paidBy ? (
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-800">
                          {c.paidBy}
                        </span>
                      ) : (
                        <span className="font-medium text-amber-700">— missing</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(c.amountBeforeGst, settings)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-600">{formatCurrency(c.totalAmount, settings)}</td>
                    <td className="px-3 py-2">{c.entryType}</td>
                    <td className="px-3 py-2">
                      <span className={`rounded px-2 py-0.5 text-[10px] font-semibold ${counts ? 'bg-teal-50 text-teal-800' : 'bg-slate-100 text-slate-500'}`}>
                        {counts ? 'Included' : 'Excluded'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <button type="button" onClick={() => openEdit(c)} className="rounded p-1 text-slate-500 hover:bg-slate-200"><Pencil className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => setDeleteTarget(c)} className="ml-1 rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700"><Trash2 className="h-3.5 w-3.5" /></button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Cost — ${editing.costRef}` : 'Add Other Project Cost'}
        maxWidth="max-w-2xl"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700">Cancel</button>
            <button type="button" onClick={handleSave} className="rounded-md bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800">Save Cost Entry</button>
          </div>
        }
      >
        <div className="space-y-3">
          {formError && <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700">{formError}</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Cost Ref</label>
              <input value={costRef} onChange={(e) => setCostRef(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Date</label>
              <input type="date" value={costDate} onChange={(e) => setCostDate(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Project *</label>
              <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
                <option value="">Select Project…</option>
                {commercialProjects.map((p) => <option key={p.id} value={p.id}>{p.projectCode} — {p.projectName}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Category</label>
              <select value={category} onChange={(e) => setCategory(e.target.value as OtherCostCategory)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
                {OTHER_COST_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Description *</label>
              <input value={description} onChange={(e) => setDescription(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Vendor / Payee</label>
              <input value={vendorName} onChange={(e) => setVendorName(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">
                Paid By (Maps to Petty Cash Ledger)
              </label>
              <input
                list="other-cost-paid-by-list"
                value={paidBy}
                onChange={(e) => setPaidBy(e.target.value)}
                placeholder="e.g. Ramesh, Aravind…"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <datalist id="other-cost-paid-by-list">
                {knownPaidByNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              {paidBy.trim() && balanceByKey.has(normalizePersonKey(paidBy)) && (
                <div className="mt-0.5 text-[10px] text-slate-500">
                  Current petty cash balance:{' '}
                  <strong
                    className={`tabular-nums ${
                      (balanceByKey.get(normalizePersonKey(paidBy)) ?? 0) < -0.01
                        ? 'text-red-700'
                        : 'text-teal-800'
                    }`}
                  >
                    {formatCurrency(balanceByKey.get(normalizePersonKey(paidBy)) ?? 0, settings)}
                  </strong>
                </div>
              )}
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Linked PO (Prevents Double-Counting)</label>
              <select value={linkedPoId} onChange={(e) => setLinkedPoId(e.target.value)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
                <option value="">None (Standalone Additional Cost)</option>
                {purchaseOrders.filter((po) => po.projectId === projectId).map((po) => (
                  <option key={po.id} value={po.id}>{po.poNumber} · {po.vendorName}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Amount Before GST</label>
              <input type="number" min={0} step="0.01" value={amountBeforeGst} onChange={(e) => setAmountBeforeGst(safeNum(e.target.value))} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">GST Amount</label>
              <input type="number" min={0} step="0.01" value={gstAmount} onChange={(e) => setGstAmount(safeNum(e.target.value))} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Entry Type</label>
              <select value={entryType} onChange={(e) => setEntryType(e.target.value as OtherCostEntryType)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
                {OTHER_COST_ENTRY_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <label className="flex items-center gap-2 pt-5 text-xs font-medium text-slate-800">
              <input type="checkbox" checked={includeInMargin} onChange={(e) => setIncludeInMargin(e.target.checked)} className="accent-teal-700" />
              Include in Project Margin?
            </label>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Remarks</label>
            <textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" />
          </div>
        </div>
      </Modal>

      <CommercialImportModal open={importOpen} onClose={() => setImportOpen(false)} entity="other_costs" />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            await deleteOtherCost(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
        title="Delete Cost Entry?"
        message={`Delete "${deleteTarget?.costRef} — ${deleteTarget?.description}"?`}
        confirmLabel="Delete"
      />
      {fixRecord && (
        <MissingDataModal
          open
          title="Fill missing cost details"
          recordLabel={`${fixRecord.costRef} — ${fixRecord.description || fixRecord.vendorName}`}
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
