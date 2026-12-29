import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Download,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type {
  GstCostBasis,
  PaymentMethod,
  PettyCashEntry,
  PettyCashEntryType,
} from '../../types';
import {
  buildPettyCashStatement,
  computePettyCashBalances,
  generateSequentialCode,
  getOtherCostApplicableAmount,
  getPettyCashEntryDelta,
  normalizePersonKey,
  PAYMENT_METHODS,
  PETTY_CASH_ENTRY_TYPES,
  safeNum,
} from '../../utils/commercialCalculations';
import {
  formatCurrency,
  formatDateShort,
  generateUid,
  nowIso,
  todayIsoDate,
} from '../../utils/formatters';
import { Modal } from '../ui/Modal';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { compareSortValues, SortableTh, type SortState, toggleSort } from '../ui/SortableTh';
import { exportPettyCashToExcel } from '../../services/commercialExportService';
import { missingCellClass, pettyCashCompleteness, readIncompleteOnlyFlag, initialMissingValues } from '../../utils/completeness';
import { CompletenessBadge, IncompleteOnlyChip } from '../ui/CompletenessBadge';
import { MissingDataModal } from '../ui/MissingDataModal';

type LedgerTab = 'statement' | 'entries' | 'costs';
type HolderSortKey = 'holderName' | 'cashReceived' | 'cashReturned' | 'adjustments' | 'spentFromOtherCosts' | 'balance' | 'activity';
type StatementSortKey = 'date' | 'ref' | 'holderName' | 'typeLabel' | 'description' | 'project' | 'inflow' | 'outflow' | 'runningBalance';
type EntrySortKey = 'entryRef' | 'entryDate' | 'holderName' | 'entryType' | 'method' | 'project' | 'description' | 'amount';
type MappedCostSortKey = 'costRef' | 'costDate' | 'paidBy' | 'project' | 'category' | 'description' | 'amountBeforeGst' | 'totalAmount' | 'deducted';

export const PettyCashLedgerView: React.FC = () => {
  const {
    pettyCashEntries,
    otherCosts,
    commercialProjects,
    settings,
    savePettyCashEntry,
    deletePettyCashEntry,
    setRoute,
  } = useApp();

  const projMap = useMemo(
    () => new Map(commercialProjects.map((p) => [p.id, p])),
    [commercialProjects]
  );

  const [projectFilter, setProjectFilter] = useState<string>('All');
  const [selectedHolder, setSelectedHolder] = useState<string>('All');
  const [costBasis, setCostBasis] = useState<GstCostBasis>('incl_gst');
  const [search, setSearch] = useState('');
  const [incompleteOnly, setIncompleteOnly] = useState(() => readIncompleteOnlyFlag('comm_petty_cash'));
  const [activeTab, setActiveTab] = useState<LedgerTab>(() => (incompleteOnly ? 'entries' : 'statement'));
  const completenessById = useMemo(() => new Map(pettyCashEntries.map((e) => [e.id, pettyCashCompleteness(e)])), [pettyCashEntries]);

  const [fixRecord, setFixRecord] = useState<PettyCashEntry | null>(null);
  const [fixFocusKey, setFixFocusKey] = useState<string | undefined>(undefined);
  const openFix = (record: PettyCashEntry, focusKey?: string) => { setFixRecord(record); setFixFocusKey(focusKey); };
  const saveFix = async (values: Record<string, string>) => {
    if (!fixRecord) return [];
    const merged = { ...fixRecord, ...values, amount: values.amount !== undefined ? Number(values.amount) : fixRecord.amount, updatedAt: new Date().toISOString() };
    await savePettyCashEntry(merged);
    setFixRecord(merged);
    return pettyCashCompleteness(merged).missing;
  };
  const incompleteCount = useMemo(() => Array.from(completenessById.values()).filter((c) => c.isIncomplete).length, [completenessById]);
  const [holderSort, setHolderSort] = useState<SortState<HolderSortKey> | null>(null);
  const [statementSort, setStatementSort] = useState<SortState<StatementSortKey> | null>(null);
  const [entrySort, setEntrySort] = useState<SortState<EntrySortKey> | null>(null);
  const [costSort, setCostSort] = useState<SortState<MappedCostSortKey> | null>(null);

  const handleHolderSort = (key: HolderSortKey) => {
    const desc: HolderSortKey[] = ['cashReceived', 'cashReturned', 'adjustments', 'spentFromOtherCosts', 'balance', 'activity'];
    setHolderSort((prev) => toggleSort(prev, key, desc.includes(key) ? 'desc' : 'asc'));
  };
  const handleStatementSort = (key: StatementSortKey) => {
    const desc: StatementSortKey[] = ['date', 'inflow', 'outflow', 'runningBalance'];
    setStatementSort((prev) => toggleSort(prev, key, desc.includes(key) ? 'desc' : 'asc'));
  };
  const handleEntrySort = (key: EntrySortKey) => {
    const desc: EntrySortKey[] = ['entryDate', 'amount'];
    setEntrySort((prev) => toggleSort(prev, key, desc.includes(key) ? 'desc' : 'asc'));
  };
  const handleCostSort = (key: MappedCostSortKey) => {
    const desc: MappedCostSortKey[] = ['costDate', 'amountBeforeGst', 'totalAmount', 'deducted'];
    setCostSort((prev) => toggleSort(prev, key, desc.includes(key) ? 'desc' : 'asc'));
  };

  // Entry modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PettyCashEntry | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PettyCashEntry | null>(null);

  const [entryRef, setEntryRef] = useState('');
  const [entryDate, setEntryDate] = useState(todayIsoDate());
  const [holderName, setHolderName] = useState('');
  const [entryType, setEntryType] = useState<PettyCashEntryType>('Received');
  const [amount, setAmount] = useState<number>(0);
  const [projectId, setProjectId] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('Cash');
  const [referenceRef, setReferenceRef] = useState('');
  const [description, setDescription] = useState('');
  const [remarks, setRemarks] = useState('');
  const [formError, setFormError] = useState('');

  const portfolio = useMemo(
    () => computePettyCashBalances(pettyCashEntries, otherCosts, { costBasis, projectId: projectFilter }),
    [pettyCashEntries, otherCosts, costBasis, projectFilter]
  );

  const allHolderNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of portfolio.holders) map.set(h.holderKey, h.holderName);
    for (const e of pettyCashEntries) {
      const k = normalizePersonKey(e.holderName);
      if (k && !map.has(k)) map.set(k, e.holderName.trim());
    }
    for (const c of otherCosts) {
      const k = normalizePersonKey(c.paidBy);
      if (k && !map.has(k)) map.set(k, (c.paidBy || '').trim());
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [portfolio.holders, pettyCashEntries, otherCosts]);

  const selectedHolderKey =
    selectedHolder !== 'All' ? normalizePersonKey(selectedHolder) : null;

  const selectedHolderSummary = useMemo(
    () =>
      selectedHolderKey
        ? portfolio.holders.find((h) => h.holderKey === selectedHolderKey) || null
        : null,
    [portfolio.holders, selectedHolderKey]
  );

  const sortedHolders = useMemo(() => {
    if (!holderSort) return portfolio.holders;
    return [...portfolio.holders].sort((a, b) => {
      if (holderSort.key === 'activity') {
        return compareSortValues(a.entryCount + a.costCount, b.entryCount + b.costCount, holderSort.dir);
      }
      return compareSortValues(a[holderSort.key], b[holderSort.key], holderSort.dir);
    });
  }, [portfolio.holders, holderSort]);

  const statementRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = buildPettyCashStatement(pettyCashEntries, otherCosts, {
      holderFilter: selectedHolder,
      projectId: projectFilter,
      costBasis,
    });
    const list = !q
      ? rows
      : rows.filter(
          (r) =>
            r.ref.toLowerCase().includes(q) ||
            r.holderName.toLowerCase().includes(q) ||
            r.description.toLowerCase().includes(q) ||
            r.referenceRef.toLowerCase().includes(q) ||
            r.typeLabel.toLowerCase().includes(q)
        );
    if (!statementSort) return list;
    return [...list].sort((a, b) => {
      if (statementSort.key === 'project') {
        return compareSortValues(
          a.projectId ? projMap.get(a.projectId)?.projectName || '' : 'General',
          b.projectId ? projMap.get(b.projectId)?.projectName || '' : 'General',
          statementSort.dir
        );
      }
      return compareSortValues(a[statementSort.key], b[statementSort.key], statementSort.dir);
    });
  }, [pettyCashEntries, otherCosts, selectedHolder, projectFilter, costBasis, search, statementSort, projMap]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = pettyCashEntries.filter((e) => {
      if (projectFilter !== 'All' && e.projectId !== projectFilter) return false;
      if (selectedHolderKey && normalizePersonKey(e.holderName) !== selectedHolderKey) return false;
      if (incompleteOnly && !completenessById.get(e.id)?.isIncomplete) return false;
      if (q) {
        const hit =
          e.entryRef.toLowerCase().includes(q) ||
          e.holderName.toLowerCase().includes(q) ||
          e.description.toLowerCase().includes(q) ||
          e.referenceRef.toLowerCase().includes(q) ||
          e.entryType.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
    if (!entrySort) return list;
    return [...list].sort((a, b) => {
      switch (entrySort.key) {
        case 'project':
          return compareSortValues(
            a.projectId ? projMap.get(a.projectId)?.projectName || '' : 'General',
            b.projectId ? projMap.get(b.projectId)?.projectName || '' : 'General',
            entrySort.dir
          );
        case 'amount':
          return compareSortValues(getPettyCashEntryDelta(a), getPettyCashEntryDelta(b), entrySort.dir);
        default:
          return compareSortValues(a[entrySort.key], b[entrySort.key], entrySort.dir);
      }
    });
  }, [pettyCashEntries, projectFilter, selectedHolderKey, search, entrySort, projMap, incompleteOnly, completenessById]);

  const filteredMappedCosts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = otherCosts.filter((c) => {
      if (projectFilter !== 'All' && c.projectId !== projectFilter) return false;
      const pk = normalizePersonKey(c.paidBy);
      if (!pk) return false;
      if (selectedHolderKey && pk !== selectedHolderKey) return false;
      if (q) {
        const hit =
          c.costRef.toLowerCase().includes(q) ||
          (c.paidBy || '').toLowerCase().includes(q) ||
          c.description.toLowerCase().includes(q) ||
          c.vendorName.toLowerCase().includes(q) ||
          c.category.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
    if (!costSort) return list;
    return [...list].sort((a, b) => {
      switch (costSort.key) {
        case 'project':
          return compareSortValues(
            projMap.get(a.projectId)?.projectName || '',
            projMap.get(b.projectId)?.projectName || '',
            costSort.dir
          );
        case 'paidBy':
          return compareSortValues(a.paidBy || '', b.paidBy || '', costSort.dir);
        case 'deducted':
          return compareSortValues(
            getOtherCostApplicableAmount(a, costBasis),
            getOtherCostApplicableAmount(b, costBasis),
            costSort.dir
          );
        default:
          return compareSortValues(a[costSort.key], b[costSort.key], costSort.dir);
      }
    });
  }, [otherCosts, projectFilter, selectedHolderKey, search, costSort, projMap, costBasis]);

  const openCreate = (presetHolder?: string, presetType: PettyCashEntryType = 'Received') => {
    setEditing(null);
    setEntryRef(
      generateSequentialCode(
        pettyCashEntries.map((e) => e.entryRef),
        'PC'
      )
    );
    setEntryDate(todayIsoDate());
    setHolderName(presetHolder ?? (selectedHolder !== 'All' ? selectedHolder : ''));
    setEntryType(presetType);
    setAmount(0);
    setProjectId(projectFilter !== 'All' ? projectFilter : '');
    setMethod('Cash');
    setReferenceRef('');
    setDescription('');
    setRemarks('');
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (entry: PettyCashEntry) => {
    setEditing(entry);
    setEntryRef(entry.entryRef);
    setEntryDate(entry.entryDate || todayIsoDate());
    setHolderName(entry.holderName);
    setEntryType(entry.entryType);
    setAmount(entry.amount);
    setProjectId(entry.projectId || '');
    setMethod(entry.method);
    setReferenceRef(entry.referenceRef || '');
    setDescription(entry.description || '');
    setRemarks(entry.remarks || '');
    setFormError('');
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!holderName.trim()) {
      setFormError('Person / Custodian name is required (matches Paid By in Other Project Costs).');
      return;
    }
    const rawAmount = safeNum(amount);
    if (entryType !== 'Adjustment' && rawAmount <= 0) {
      setFormError('Enter an amount greater than 0.');
      return;
    }
    if (entryType === 'Adjustment' && rawAmount === 0) {
      setFormError('Enter a positive or negative adjustment amount.');
      return;
    }
    const ts = nowIso();
    await savePettyCashEntry({
      id: editing?.id || generateUid('pc'),
      entryRef: entryRef.trim() || generateSequentialCode(pettyCashEntries.map((e) => e.entryRef), 'PC'),
      entryDate,
      holderName: holderName.trim(),
      entryType,
      amount: entryType === 'Adjustment' ? rawAmount : Math.abs(rawAmount),
      projectId: projectId || undefined,
      method,
      referenceRef: referenceRef.trim(),
      description: description.trim(),
      remarks: remarks.trim(),
      createdAt: editing?.createdAt || ts,
      updatedAt: ts,
    });
    setModalOpen(false);
  };

  const kpiReceived = selectedHolderSummary ? selectedHolderSummary.cashReceived : portfolio.totalReceived;
  const kpiReturned = selectedHolderSummary ? selectedHolderSummary.cashReturned : portfolio.totalReturned;
  const kpiSpent = selectedHolderSummary ? selectedHolderSummary.spentFromOtherCosts : portfolio.totalSpent;
  const kpiBalance = selectedHolderSummary ? selectedHolderSummary.balance : portfolio.netBalance;

  const entryDeltaPreview = getPettyCashEntryDelta({ entryType, amount: safeNum(amount) });

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Petty Cash Ledger</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Tracks cash issued, returned, and adjustments per person, automatically deducting expenses from <strong>Other Project Costs</strong> matched by <strong>Paid By</strong>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportPettyCashToExcel(pettyCashEntries, otherCosts, commercialProjects, {
                costBasis,
                holderFilter: selectedHolder,
                projectId: projectFilter,
              })
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" /> Export Excel
          </button>
          <button
            type="button"
            onClick={() => setRoute('comm_costs')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Other Project Costs <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => openCreate()}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
          >
            <Plus className="h-3.5 w-3.5" /> Record Petty Cash
          </button>
        </div>
      </div>

      {/* Filters Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, ref, description, voucher…"
              className="w-full rounded border border-slate-300 py-1.5 pl-8 pr-2 text-xs"
            />
          </div>
          <select
            value={selectedHolder}
            onChange={(e) => setSelectedHolder(e.target.value)}
            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            aria-label="Filter by person"
          >
            <option value="All">All Names ({portfolio.holders.length})</option>
            {allHolderNames.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            aria-label="Filter by project"
          >
            <option value="All">All Projects</option>
            {commercialProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.projectCode} · {p.projectName}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <span className="text-[11px] font-medium text-slate-500">Cost Basis:</span>
          <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setCostBasis('incl_gst')}
              className={`rounded px-2 py-0.5 font-medium transition-colors ${
                costBasis === 'incl_gst'
                  ? 'bg-white text-teal-800 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Incl. GST
            </button>
            <button
              type="button"
              onClick={() => setCostBasis('excl_gst')}
              className={`rounded px-2 py-0.5 font-medium transition-colors ${
                costBasis === 'excl_gst'
                  ? 'bg-white text-teal-800 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Excl. GST
            </button>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
            <span>{selectedHolder === 'All' ? 'Total Cash Issued / Received' : `Received (${selectedHolder})`}</span>
            <ArrowDownLeft className="h-4 w-4 text-teal-600" />
          </div>
          <div className="mt-1.5 text-lg font-bold tabular-nums text-slate-900">
            {formatCurrency(kpiReceived, settings)}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
            <span>Spent (Other Project Costs)</span>
            <ArrowUpRight className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-1.5 text-lg font-bold tabular-nums text-slate-900">
            {formatCurrency(kpiSpent, settings)}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-400">
            {costBasis === 'incl_gst' ? 'Total payable incl. GST' : 'Base amount excl. GST'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
            <span>Cash Returned</span>
            <SlidersHorizontal className="h-4 w-4 text-slate-500" />
          </div>
          <div className="mt-1.5 text-lg font-bold tabular-nums text-slate-900">
            {formatCurrency(kpiReturned, settings)}
          </div>
        </div>

        <div
          className={`rounded-lg border p-4 ${
            kpiBalance < -0.01
              ? 'border-red-200 bg-red-50/60'
              : 'border-teal-200 bg-teal-50/60'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
            <span>{selectedHolder === 'All' ? 'Net Petty Cash Balance' : `Balance (${selectedHolder})`}</span>
            <Wallet className={`h-4 w-4 ${kpiBalance < -0.01 ? 'text-red-600' : 'text-teal-700'}`} />
          </div>
          <div
            className={`mt-1.5 text-lg font-bold tabular-nums ${
              kpiBalance < -0.01 ? 'text-red-700' : 'text-teal-800'
            }`}
          >
            {formatCurrency(kpiBalance, settings)}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-500">
            {kpiBalance < -0.01
              ? 'Reimbursement due to custodian'
              : 'Cash remaining in hand'}
          </div>
        </div>
      </div>

      {/* Unmapped Other Costs Notice */}
      {portfolio.unmappedCostsCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              <strong>{portfolio.unmappedCostsCount}</strong> Other Project Cost{' '}
              {portfolio.unmappedCostsCount === 1 ? 'entry' : 'entries'} (
              <strong className="tabular-nums">
                {formatCurrency(portfolio.unmappedCostsAmount, settings)}
              </strong>
              ) have no <strong>Paid By</strong> name yet, so they are not deducted from any petty cash balance.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setRoute('comm_costs')}
            className="rounded border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
          >
            Assign Paid By
          </button>
        </div>
      )}

      {/* Balances Under Each Name */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-teal-700" />
            <h2 className="text-sm font-semibold text-slate-900">Balance Under Each Name</h2>
          </div>
          <span className="mb-1"><IncompleteOnlyChip active={incompleteOnly} count={incompleteCount} onToggle={() => { setIncompleteOnly((v) => !v); setActiveTab('entries'); }} /></span>
          {selectedHolder !== 'All' && (
            <button
              type="button"
              onClick={() => setSelectedHolder('All')}
              className="text-xs font-medium text-teal-700 hover:underline"
            >
              Show All Names
            </button>
          )}
        </div>
        <table className="w-full min-w-[820px] text-left text-xs">
          <thead className="bg-slate-50 text-[11px] text-slate-600">
            <tr>
              <SortableTh label="Name (Paid By)" sortKey="holderName" sort={holderSort} onSort={handleHolderSort} className="px-4" />
              <SortableTh label="Cash Received" sortKey="cashReceived" sort={holderSort} onSort={handleHolderSort} align="right" />
              <SortableTh label="Cash Returned" sortKey="cashReturned" sort={holderSort} onSort={handleHolderSort} align="right" />
              <SortableTh label="Adjustments" sortKey="adjustments" sort={holderSort} onSort={handleHolderSort} align="right" />
              <SortableTh label="Spent (Other Costs)" sortKey="spentFromOtherCosts" sort={holderSort} onSort={handleHolderSort} align="right" />
              <SortableTh label="Closing Balance" sortKey="balance" sort={holderSort} onSort={handleHolderSort} align="right" />
              <SortableTh label="Activity" sortKey="activity" sort={holderSort} onSort={handleHolderSort} align="center" />
              <th className="px-4 py-2.5 text-right">Quick Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {sortedHolders.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                  No petty cash entries or mapped Other Project Costs yet. Click{' '}
                  <strong>Record Petty Cash</strong> or enter a <strong>Paid By</strong> name in Other Project Costs.
                </td>
              </tr>
            ) : (
              sortedHolders.map((h) => {
                const isSelected = selectedHolderKey === h.holderKey;
                const isNeg = h.balance < -0.01;
                return (
                  <tr
                    key={h.holderKey}
                    onClick={() => setSelectedHolder(isSelected ? 'All' : h.holderName)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">{h.holderName}</div>
                      {h.lastActivityDate && (
                        <div className="text-[10px] text-slate-400">
                          Last activity: {formatDateShort(h.lastActivityDate)}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-teal-800">
                      {formatCurrency(h.cashReceived, settings)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">
                      {formatCurrency(h.cashReturned, settings)}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right tabular-nums ${
                        h.adjustments < 0
                          ? 'text-red-700'
                          : h.adjustments > 0
                            ? 'text-teal-800'
                            : 'text-slate-400'
                      }`}
                    >
                      {h.adjustments === 0 ? '—' : formatCurrency(h.adjustments, settings)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-amber-800">
                      {formatCurrency(h.spentFromOtherCosts, settings)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <span
                        className={`inline-block rounded px-2 py-0.5 font-bold tabular-nums ${
                          isNeg
                            ? 'bg-red-50 text-red-700'
                            : 'bg-teal-50 text-teal-800'
                        }`}
                      >
                        {formatCurrency(h.balance, settings)}
                      </span>
                      <div className="mt-0.5 text-[10px] text-slate-400">
                        {isNeg ? 'Due to person' : 'Cash in hand'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-center text-[11px] text-slate-500">
                      {h.entryCount} ledger · {h.costCount} cost{h.costCount === 1 ? '' : 's'}
                    </td>
                    <td
                      className="px-4 py-2.5 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => openCreate(h.holderName, 'Received')}
                        className="rounded border border-teal-200 bg-teal-50 px-2 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-100"
                      >
                        + Issue Cash
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Tabs + Detail Tables */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 pt-2">
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('statement')}
              className={`border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
                activeTab === 'statement'
                  ? 'border-teal-700 text-teal-800'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              Combined Running Statement ({statementRows.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('entries')}
              className={`border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
                activeTab === 'entries'
                  ? 'border-teal-700 text-teal-800'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              Petty Cash Entries ({filteredEntries.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('costs')}
              className={`border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
                activeTab === 'costs'
                  ? 'border-teal-700 text-teal-800'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              Mapped Other Project Costs ({filteredMappedCosts.length})
            </button>
          </div>
          {selectedHolder !== 'All' && (
            <span className="mb-1 rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
              Filtered: {selectedHolder}
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          {activeTab === 'statement' && (
            <table className="w-full min-w-[920px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] text-slate-600">
                <tr>
                  <SortableTh label="Date" sortKey="date" sort={statementSort} onSort={handleStatementSort} />
                  <SortableTh label="Ref" sortKey="ref" sort={statementSort} onSort={handleStatementSort} />
                  <SortableTh label="Name" sortKey="holderName" sort={statementSort} onSort={handleStatementSort} />
                  <SortableTh label="Source / Type" sortKey="typeLabel" sort={statementSort} onSort={handleStatementSort} />
                  <SortableTh label="Description" sortKey="description" sort={statementSort} onSort={handleStatementSort} />
                  <SortableTh label="Project" sortKey="project" sort={statementSort} onSort={handleStatementSort} />
                  <SortableTh label="Cash In (+)" sortKey="inflow" sort={statementSort} onSort={handleStatementSort} align="right" />
                  <SortableTh label="Cash Out (−)" sortKey="outflow" sort={statementSort} onSort={handleStatementSort} align="right" />
                  <SortableTh label="Running Bal" sortKey="runningBalance" sort={statementSort} onSort={handleStatementSort} align="right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {statementRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                      No transactions found for the current filter.
                    </td>
                  </tr>
                ) : (
                  statementRows.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 whitespace-nowrap text-slate-600">
                        {formatDateShort(r.date)}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] font-semibold text-slate-800">
                        {r.ref}
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-900">{r.holderName}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                            r.source === 'other_cost'
                              ? 'bg-amber-50 text-amber-800'
                              : r.typeLabel === 'Received'
                                ? 'bg-teal-50 text-teal-800'
                                : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {r.typeLabel}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <div className="text-slate-800">{r.description}</div>
                        {r.referenceRef && (
                          <div className="text-[10px] text-slate-400">{r.referenceRef}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {r.projectId ? projMap.get(r.projectId)?.projectName || '—' : 'General'}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-teal-800">
                        {r.inflow > 0 ? formatCurrency(r.inflow, settings) : '—'}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-amber-800">
                        {r.outflow > 0 ? formatCurrency(r.outflow, settings) : '—'}
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-semibold tabular-nums ${
                          r.runningBalance < -0.01 ? 'text-red-700' : 'text-slate-900'
                        }`}
                      >
                        {formatCurrency(r.runningBalance, settings)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {activeTab === 'entries' && (
            <table className="w-full min-w-[880px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] text-slate-600">
                <tr>
                  <SortableTh label="Ref" sortKey="entryRef" sort={entrySort} onSort={handleEntrySort} />
                  <SortableTh label="Date" sortKey="entryDate" sort={entrySort} onSort={handleEntrySort} />
                  <SortableTh label="Name" sortKey="holderName" sort={entrySort} onSort={handleEntrySort} />
                  <SortableTh label="Type" sortKey="entryType" sort={entrySort} onSort={handleEntrySort} />
                  <SortableTh label="Method / Ref" sortKey="method" sort={entrySort} onSort={handleEntrySort} />
                  <SortableTh label="Project" sortKey="project" sort={entrySort} onSort={handleEntrySort} />
                  <SortableTh label="Description" sortKey="description" sort={entrySort} onSort={handleEntrySort} />
                  <SortableTh label="Amount" sortKey="amount" sort={entrySort} onSort={handleEntrySort} align="right" />
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredEntries.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                      No petty cash ledger entries recorded yet.
                    </td>
                  </tr>
                ) : (
                  filteredEntries.map((e) => {
                    const delta = getPettyCashEntryDelta(e);
                    return (
                      <tr key={e.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono text-[11px] font-semibold text-slate-900">
                          {e.entryRef}<CompletenessBadge result={completenessById.get(e.id)} onClick={() => openFix(e)} />
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-slate-600">
                          {formatDateShort(e.entryDate)}
                        </td>
                        <td className={`px-3 py-2 font-medium text-slate-900 ${missingCellClass(completenessById.get(e.id), 'holderName')}`} onClick={(ev) => { ev.stopPropagation(); if (completenessById.get(e.id)?.missing.some((x) => x.key === 'holderName')) openFix(e, 'holderName'); }} title="Click to fill missing detail">{e.holderName || '— missing'}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                              e.entryType === 'Received'
                                ? 'bg-teal-50 text-teal-800'
                                : e.entryType === 'Returned'
                                  ? 'bg-slate-100 text-slate-700'
                                  : 'bg-indigo-50 text-indigo-800'
                            }`}
                          >
                            {e.entryType}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <div className="text-slate-700">{e.method}</div>
                          {e.referenceRef && (
                            <div className="text-[10px] text-slate-400">{e.referenceRef}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {e.projectId ? projMap.get(e.projectId)?.projectName || '—' : 'General'}
                        </td>
                        <td className={`px-3 py-2 text-slate-700 ${missingCellClass(completenessById.get(e.id), 'description')}`} onClick={(ev) => { ev.stopPropagation(); if (completenessById.get(e.id)?.missing.some((x) => x.key === 'description')) openFix(e, 'description'); }} title="Click to fill missing detail">{e.description || '— missing'}</td>
                        <td
                          className={`px-3 py-2 text-right font-semibold tabular-nums ${
                            delta < 0 ? 'text-red-700' : 'text-teal-800'
                          }`}
                        >
                          {delta > 0 ? '+' : ''}
                          {formatCurrency(delta, settings)}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEdit(e)}
                            className="rounded p-1 text-slate-500 hover:bg-slate-200"
                            title="Edit entry"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(e)}
                            className="ml-1 rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700"
                            title="Delete entry"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}

          {activeTab === 'costs' && (
            <table className="w-full min-w-[840px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] text-slate-600">
                <tr>
                  <SortableTh label="Ref" sortKey="costRef" sort={costSort} onSort={handleCostSort} />
                  <SortableTh label="Date" sortKey="costDate" sort={costSort} onSort={handleCostSort} />
                  <SortableTh label="Paid By" sortKey="paidBy" sort={costSort} onSort={handleCostSort} />
                  <SortableTh label="Project" sortKey="project" sort={costSort} onSort={handleCostSort} />
                  <SortableTh label="Category" sortKey="category" sort={costSort} onSort={handleCostSort} />
                  <SortableTh label="Description" sortKey="description" sort={costSort} onSort={handleCostSort} />
                  <SortableTh label="Before GST" sortKey="amountBeforeGst" sort={costSort} onSort={handleCostSort} align="right" />
                  <SortableTh label="Total (Incl. GST)" sortKey="totalAmount" sort={costSort} onSort={handleCostSort} align="right" />
                  <SortableTh label="Deducted" sortKey="deducted" sort={costSort} onSort={handleCostSort} align="right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredMappedCosts.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                      No Other Project Costs with a Paid By name match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredMappedCosts.map((c) => {
                    const deducted = getOtherCostApplicableAmount(c, costBasis);
                    return (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono text-[11px] font-semibold text-slate-900">
                          {c.costRef}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-slate-600">
                          {formatDateShort(c.costDate)}
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-900">{c.paidBy}</td>
                        <td className="px-3 py-2 text-slate-600">
                          {projMap.get(c.projectId)?.projectName || '—'}
                        </td>
                        <td className="px-3 py-2">{c.category}</td>
                        <td className="px-3 py-2">
                          <div className="text-slate-800">{c.description}</div>
                          {c.vendorName && (
                            <div className="text-[10px] text-slate-400">{c.vendorName}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                          {formatCurrency(c.amountBeforeGst, settings)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                          {formatCurrency(c.totalAmount, settings)}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-amber-800">
                          −{formatCurrency(deducted, settings)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Add / Edit Entry Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Petty Cash — ${editing.entryRef}` : 'Record Petty Cash Entry'}
        subtitle="Other Project Costs are deducted automatically via the Paid By field — do not re-enter expenses here."
        maxWidth="max-w-2xl"
        footer={
          <div className="flex items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              Balance effect:{' '}
              <strong
                className={`tabular-nums ${
                  entryDeltaPreview < 0 ? 'text-red-700' : 'text-teal-800'
                }`}
              >
                {entryDeltaPreview > 0 ? '+' : ''}
                {formatCurrency(entryDeltaPreview, settings)}
              </strong>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="rounded-md bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
              >
                Save Entry
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          {formError && (
            <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700">{formError}</p>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Entry Ref</label>
              <input
                value={entryRef}
                onChange={(e) => setEntryRef(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Date</label>
              <input
                type="date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">
                Person / Custodian Name *
              </label>
              <input
                list="petty-cash-holders-list"
                value={holderName}
                onChange={(e) => setHolderName(e.target.value)}
                placeholder="e.g. Ramesh, Aravind…"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <datalist id="petty-cash-holders-list">
                {allHolderNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Entry Type</label>
              <select
                value={entryType}
                onChange={(e) => setEntryType(e.target.value as PettyCashEntryType)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {PETTY_CASH_ENTRY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t === 'Received'
                      ? 'Received (Cash Issued +)'
                      : t === 'Returned'
                        ? 'Returned (Cash Handed Back −)'
                        : 'Adjustment (+/−)'}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">
                Amount (INR) {entryType === 'Adjustment' ? '(use − to deduct)' : '*'}
              </label>
              <input
                type="number"
                min={entryType === 'Adjustment' ? undefined : 0}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(safeNum(e.target.value))}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">
                Payment Method
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">
                Project (Optional)
              </label>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">General / All Projects</option>
                {commercialProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.projectCode} — {p.projectName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">
                Voucher / UTR / Receipt Ref
              </label>
              <input
                value={referenceRef}
                onChange={(e) => setReferenceRef(e.target.value)}
                placeholder="Optional reference"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-700">
                Description
              </label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Site imprest float issued for Week 1"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Remarks</label>
            <textarea
              rows={2}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            await deletePettyCashEntry(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
        title="Delete Petty Cash Entry?"
        message={`Delete "${deleteTarget?.entryRef} — ${deleteTarget?.holderName} (${formatCurrency(deleteTarget?.amount || 0, settings)})"?`}
        confirmLabel="Delete"
      />
      {fixRecord && (
        <MissingDataModal
          open
          title="Fill missing petty cash details"
          recordLabel={`${fixRecord.entryRef} — ${fixRecord.holderName}`}
          missing={completenessById.get(fixRecord.id)?.missing || []}
          initialValues={initialMissingValues(fixRecord as unknown as Record<string, unknown>, completenessById.get(fixRecord.id)?.missing || [])}
          focusKey={fixFocusKey}
          onClose={() => setFixRecord(null)}
          onSave={saveFix}
        />
      )}
    </div>
  );
};
