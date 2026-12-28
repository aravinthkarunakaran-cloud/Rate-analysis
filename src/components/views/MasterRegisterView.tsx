import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  FilePlus2,
  Pencil,
  RefreshCw,
  ScanSearch,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { RateAnalysisRecord } from '../../types';
import { useApp } from '../../context/AppContext';
import { calculateAnalysis, findStaleRows } from '../../utils/calculations';
import {
  findDuplicateAnalysisGroups,
  formatCurrency,
  formatDateShort,
} from '../../utils/formatters';
import { exportRegisterToExcel } from '../../services/excelService';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Modal } from '../ui/Modal';
import { DuplicateRecordsModal } from '../ui/DuplicateRecordsModal';
import { BulkAnalysisImportModal } from '../ui/BulkAnalysisImportModal';
import { OutdatedAnalysisEntry, RateUpdatesModal } from '../ui/RateUpdatesModal';

type SortKey = 'analysisCode' | 'itemDescription' | 'projectName' | 'finalRate' | 'updatedAt';

const PAGE_SIZE = 10;

export const MasterRegisterView: React.FC = () => {
  const {
    analyses,
    materials,
    labour,
    customColumns,
    settings,
    setRoute,
    createBlankAnalysis,
    duplicateAnalysis,
    deleteAnalysis,
    deleteAnalysesBulk,
    syncAnalysesWithLatestRates,
    pushToast,
  } = useApp();

  const [query, setQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [unitFilter, setUnitFilter] = useState('All');
  const [staleOnly, setStaleOnly] = useState(false);
  const [minRate, setMinRate] = useState('');
  const [maxRate, setMaxRate] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('updatedAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [previewTarget, setPreviewTarget] = useState<RateAnalysisRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RateAnalysisRecord | null>(null);
  const [showBulkDelete, setShowBulkDelete] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [rateUpdateEntries, setRateUpdateEntries] = useState<OutdatedAnalysisEntry[] | null>(null);

  const duplicateGroups = useMemo(
    () =>
      findDuplicateAnalysisGroups(
        analyses,
        (a) => calculateAnalysis(a, customColumns).finalUnitRate
      ),
    [analyses, customColumns]
  );
  const duplicateCount = useMemo(
    () => duplicateGroups.reduce((sum, g) => sum + g.items.length - 1, 0),
    [duplicateGroups]
  );

  const enriched = useMemo(() => {
    return analyses.map((a) => {
      const staleRows = findStaleRows(a, materials, labour);
      return {
        record: a,
        calc: calculateAnalysis(a, customColumns),
        staleRows,
        staleCount: staleRows.length,
        isIncomplete: !a.itemDescription.trim() || a.rows.length === 0,
      };
    });
  }, [analyses, customColumns, materials, labour]);

  const outdatedEntries = useMemo<OutdatedAnalysisEntry[]>(
    () =>
      enriched
        .filter((e) => e.staleCount > 0)
        .map((e) => ({ analysis: e.record, staleRows: e.staleRows })),
    [enriched]
  );

  const totalStaleRows = useMemo(
    () => outdatedEntries.reduce((sum, e) => sum + e.staleRows.length, 0),
    [outdatedEntries]
  );

  const projects = useMemo(
    () =>
      ['All', ...Array.from(new Set(analyses.map((a) => a.projectName).filter(Boolean))).sort()],
    [analyses]
  );
  const units = useMemo(
    () => ['All', ...Array.from(new Set(analyses.map((a) => a.unit).filter(Boolean))).sort()],
    [analyses]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const min = minRate !== '' ? parseFloat(minRate) : null;
    const max = maxRate !== '' ? parseFloat(maxRate) : null;

    const list = enriched.filter(({ record: a, calc, staleCount }) => {
      if (staleOnly && staleCount === 0) return false;
      if (projectFilter !== 'All' && a.projectName !== projectFilter) return false;
      if (statusFilter !== 'All' && a.status !== statusFilter) return false;
      if (unitFilter !== 'All' && a.unit !== unitFilter) return false;
      if (min !== null && Number.isFinite(min) && calc.finalUnitRate < min) return false;
      if (max !== null && Number.isFinite(max) && calc.finalUnitRate > max) return false;
      if (!q) return true;
      return (
        a.analysisCode.toLowerCase().includes(q) ||
        a.itemDescription.toLowerCase().includes(q) ||
        a.specification.toLowerCase().includes(q) ||
        a.projectName.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'finalRate') cmp = a.calc.finalUnitRate - b.calc.finalUnitRate;
      else cmp = String(a.record[sortKey]).localeCompare(String(b.record[sortKey]));
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return list;
  }, [enriched, staleOnly, query, projectFilter, statusFilter, unitFilter, minRate, maxRate, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedRecords = useMemo(
    () => analyses.filter((a) => selectedIds.has(a.id)),
    [analyses, selectedIds]
  );
  const selectedCount = selectedRecords.length;
  const selectedOutdatedEntries = useMemo(
    () => outdatedEntries.filter((e) => selectedIds.has(e.analysis.id)),
    [outdatedEntries, selectedIds]
  );

  const allOnPageSelected =
    pageItems.length > 0 && pageItems.every((i) => selectedIds.has(i.record.id));
  const someOnPageSelected =
    pageItems.some((i) => selectedIds.has(i.record.id)) && !allOnPageSelected;
  const allFilteredSelected =
    filtered.length > 0 && filtered.every((i) => selectedIds.has(i.record.id));

  const handleExport = (format: 'xlsx' | 'csv') => {
    const recordsToExport =
      selectedCount > 0 ? selectedRecords : filtered.map((i) => i.record);
    exportRegisterToExcel(recordsToExport, customColumns, settings, format);
    pushToast(`Exported ${recordsToExport.length} record(s) to ${format.toUpperCase()}.`);
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-5">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Master Rate Analysis Register
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {analyses.length} rate analysis record(s) · Search, compare, preview, duplicate, or export selected records.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowDuplicates(true)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-medium whitespace-nowrap ${
              duplicateCount > 0
                ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <ScanSearch className="h-3.5 w-3.5" />
            {duplicateCount > 0
              ? `Remove Duplicates (${duplicateCount})`
              : 'Find Duplicates'}
          </button>
          <button
            type="button"
            onClick={() => setShowBulkImport(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" />
            Bulk Upload CSV/Excel
          </button>
          <button
            type="button"
            onClick={() => handleExport('xlsx')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            {selectedCount > 0
              ? `Export Selected (${selectedCount})`
              : 'Export Register (Excel)'}
          </button>
          <button
            type="button"
            onClick={createBlankAnalysis}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            + Create New Rate Analysis
          </button>
        </div>
      </div>

      {/* Changed Library Rates Alert Banner */}
      {outdatedEntries.length > 0 && (
        <div className="flex flex-col justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 lg:flex-row lg:items-center">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <span className="font-semibold">
                {outdatedEntries.length} rate analysis{outdatedEntries.length === 1 ? '' : 'es'} ({totalStaleRows} resource row{totalStaleRows === 1 ? '' : 's'}) have outdated material or labour prices.
              </span>{' '}
              Review old vs new library rates and update individual analyses or all rate analyses at once.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setStaleOnly((prev) => !prev);
                setPage(1);
              }}
              className={`rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                staleOnly
                  ? 'border-amber-700 bg-amber-700 text-white'
                  : 'border-amber-400 bg-white text-amber-900 hover:bg-amber-100'
              }`}
            >
              {staleOnly ? 'Show All Analyses' : `Filter Outdated (${outdatedEntries.length})`}
            </button>
            <button
              type="button"
              onClick={() => setRateUpdateEntries(outdatedEntries)}
              className="inline-flex items-center gap-1.5 rounded-md bg-amber-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-800 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Update All Prices ({outdatedEntries.length})
            </button>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Search ID, item description, specification, or project…"
            className="w-full rounded-md border border-slate-300 bg-white py-2 pr-3 pl-9 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
          />
        </div>
        <select
          value={projectFilter}
          onChange={(e) => {
            setProjectFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
        >
          {projects.map((p) => (
            <option key={p} value={p}>
              {p === 'All' ? 'All Projects' : p}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
        >
          <option value="All">All Statuses</option>
          <option value="Draft">Draft</option>
          <option value="Completed">Completed</option>
          <option value="Archived">Archived</option>
        </select>
        <select
          value={unitFilter}
          onChange={(e) => {
            setUnitFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
        >
          {units.map((u) => (
            <option key={u} value={u}>
              {u === 'All' ? 'All Units' : u}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            placeholder="Min rate"
            value={minRate}
            onChange={(e) => {
              setMinRate(e.target.value);
              setPage(1);
            }}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs tabular-nums focus:border-teal-700 focus:outline-none"
          />
          <input
            type="number"
            placeholder="Max"
            value={maxRate}
            onChange={(e) => {
              setMaxRate(e.target.value);
              setPage(1);
            }}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs tabular-nums focus:border-teal-700 focus:outline-none"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <label
          className={`inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 ${
            staleOnly
              ? 'border-amber-500 bg-amber-50 font-medium text-amber-900'
              : outdatedEntries.length > 0
                ? 'border-amber-300 bg-amber-50/60 text-amber-900'
                : 'border-slate-200 bg-white text-slate-600'
          }`}
        >
          <input
            type="checkbox"
            checked={staleOnly}
            onChange={(e) => {
              setStaleOnly(e.target.checked);
              setPage(1);
            }}
            className="accent-amber-700"
          />
          <span>
            Outdated rates only ({outdatedEntries.length})
          </span>
        </label>
        {outdatedEntries.length > 0 && (
          <button
            type="button"
            onClick={() => setRateUpdateEntries(outdatedEntries)}
            className="inline-flex items-center gap-1 font-medium text-amber-800 hover:underline"
          >
            <RefreshCw className="h-3 w-3" />
            Compare old vs new prices ({totalStaleRows} row{totalStaleRows === 1 ? '' : 's'})
          </button>
        )}
      </div>

      {/* Bulk selection bar */}
      {selectedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-teal-200 bg-teal-50/70 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-teal-900">
            <span className="font-semibold">{selectedCount} rate analysis record(s) selected</span>
            {!allFilteredSelected && filtered.length > pageItems.length && (
              <button
                type="button"
                onClick={() => {
                  setSelectedIds((prev) => {
                    const next = new Set(prev);
                    filtered.forEach((i) => next.add(i.record.id));
                    return next;
                  });
                }}
                className="font-medium text-teal-700 hover:underline"
              >
                Select all {filtered.length} filtered
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="text-teal-700 hover:underline"
            >
              Clear selection
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedOutdatedEntries.length > 0 && (
              <button
                type="button"
                onClick={() => setRateUpdateEntries(selectedOutdatedEntries)}
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-800 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Update Prices ({selectedOutdatedEntries.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => handleExport('xlsx')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Export Selected ({selectedCount})
            </button>
            <button
              type="button"
              onClick={() => setShowBulkDelete(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Selected ({selectedCount})
            </button>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        {pageItems.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-slate-500">
            No rate analysis records match your filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="w-9 px-3 py-3 text-center">
                    <input
                      type="checkbox"
                      checked={allOnPageSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someOnPageSelected;
                      }}
                      onChange={() => {
                        setSelectedIds((prev) => {
                          const next = new Set(prev);
                          if (allOnPageSelected) {
                            pageItems.forEach((i) => next.delete(i.record.id));
                          } else {
                            pageItems.forEach((i) => next.add(i.record.id));
                          }
                          return next;
                        });
                      }}
                      className="accent-teal-700"
                      aria-label="Select all on page"
                    />
                  </th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => toggleSort('analysisCode')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      ID <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="min-w-[260px] px-3 py-3 font-semibold">
                    <button type="button" onClick={() => toggleSort('itemDescription')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      Item Description / Specification <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => toggleSort('projectName')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      Project <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Unit</th>
                  <th className="px-3 py-3 text-right font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => toggleSort('finalRate')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      Final Rate <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Rev</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Status</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => toggleSort('updatedAt')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      Updated <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-3 text-right font-semibold whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageItems.map(({ record: a, calc, staleRows, staleCount, isIncomplete }) => (
                  <tr
                    key={a.id}
                    className={
                      selectedIds.has(a.id)
                        ? 'bg-teal-50/40 hover:bg-teal-50/60'
                        : staleCount > 0
                          ? 'bg-amber-50/35 hover:bg-amber-50/60'
                          : 'hover:bg-slate-50'
                    }
                  >
                    <td className="px-3 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(a.id)}
                        onChange={() => toggleSelect(a.id)}
                        className="accent-teal-700"
                        aria-label={`Select ${a.analysisCode}`}
                      />
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] font-medium text-slate-700 whitespace-nowrap">
                      {a.analysisCode}
                    </td>
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => setRoute('builder', a.id)}
                        className="text-left font-medium text-slate-900 hover:text-teal-700"
                      >
                        {a.itemDescription || 'Untitled Rate Analysis'}
                      </button>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                        <span className="line-clamp-1">{a.specification || 'No specification entered'}</span>
                        {isIncomplete && (
                          <span className="text-amber-700">· Incomplete</span>
                        )}
                        {staleCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setRateUpdateEntries([{ analysis: a, staleRows }])
                            }
                            className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900 hover:bg-amber-200 whitespace-nowrap"
                          >
                            <AlertTriangle className="h-2.5 w-2.5" />
                            {staleCount} rate update{staleCount === 1 ? '' : 's'}
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                      {a.projectName || '—'}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{a.unit}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {formatCurrency(calc.finalUnitRate, settings)}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                      {a.revisionNumber}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{a.status}</td>
                    <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">
                      {formatDateShort(a.updatedAt)}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        {staleCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setRateUpdateEntries([{ analysis: a, staleRows }])
                            }
                            title="Update prices from library"
                            className="rounded p-1.5 text-amber-700 hover:bg-amber-100"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPreviewTarget(a)}
                          title="Read-only preview"
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRoute('builder', a.id)}
                          title="Open and edit"
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicateAnalysis(a.id)}
                          title="Duplicate"
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(a)}
                          title="Delete"
                          className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
          <div className="flex items-center gap-3">
            <span>
              Showing {pageItems.length} of {filtered.length} record(s)
            </span>
            <button
              type="button"
              onClick={() => handleExport('csv')}
              className="text-teal-700 hover:underline"
            >
              Export CSV
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </button>
            <span className="font-mono text-[11px]">
              {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 disabled:opacity-40"
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Read-only Preview Modal */}
      {previewTarget && (() => {
        const calc = calculateAnalysis(previewTarget, customColumns);
        const previewStale = findStaleRows(previewTarget, materials, labour);
        const previewStaleMap = new Map(previewStale.map((s) => [s.rowId, s]));
        return (
          <Modal
            open={true}
            onClose={() => setPreviewTarget(null)}
            title={`${previewTarget.analysisCode} · ${previewTarget.itemDescription || 'Untitled'}`}
            subtitle={`Rev ${previewTarget.revisionNumber} · ${previewTarget.status} · ${previewTarget.projectName || 'No project'}`}
            maxWidth="max-w-3xl"
            footer={
              <>
                <button
                  type="button"
                  onClick={() => setPreviewTarget(null)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
                {previewStale.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const entry = { analysis: previewTarget, staleRows: previewStale };
                      setPreviewTarget(null);
                      setRateUpdateEntries([entry]);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-amber-700 px-4 py-2 text-xs font-medium text-white hover:bg-amber-800"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Update Prices ({previewStale.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const id = previewTarget.id;
                    setPreviewTarget(null);
                    setRoute('builder', id);
                  }}
                  className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800"
                >
                  Open in Builder
                </button>
              </>
            }
          >
            <div className="space-y-4 text-xs">
              <p className="text-slate-600">{previewTarget.specification || 'No specification.'}</p>
              <div className="overflow-x-auto rounded-md border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 font-semibold">#</th>
                      <th className="px-3 py-2 font-semibold">Type</th>
                      <th className="px-3 py-2 font-semibold">Description</th>
                      <th className="px-3 py-2 text-right font-semibold">Qty</th>
                      <th className="px-3 py-2 text-right font-semibold">Rate</th>
                      <th className="px-3 py-2 text-right font-semibold">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {calc.calculatedRows.map((cr, i) => {
                      const sr = previewStaleMap.get(cr.row.id);
                      return (
                        <tr key={cr.row.id} className={sr ? 'bg-amber-50/40' : ''}>
                          <td className="px-3 py-2 font-mono text-slate-500">{i + 1}</td>
                          <td className="px-3 py-2 capitalize text-slate-600">{cr.row.resourceType}</td>
                          <td className="px-3 py-2 text-slate-900">{cr.row.description}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{cr.effectiveQuantity}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            <div>{formatCurrency(cr.row.rate, settings)}</div>
                            {sr && (
                              <div className="text-[10px] font-medium text-amber-800">
                                Lib: {formatCurrency(sr.latestLibraryRate, settings)}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">
                            {formatCurrency(cr.rowTotal, settings)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between rounded-md border border-teal-200 bg-teal-50 px-4 py-3">
                <span className="font-medium text-teal-900">
                  Final Analyzed Rate ({previewTarget.unit})
                </span>
                <span className="font-mono text-lg font-semibold tabular-nums text-teal-900">
                  {formatCurrency(calc.finalUnitRate, settings)} / {previewTarget.unit}
                </span>
              </div>
            </div>
          </Modal>
        );
      })()}

      <DuplicateRecordsModal
        open={showDuplicates}
        onClose={() => setShowDuplicates(false)}
        title="Remove Duplicate Rate Analyses"
        emptyTitle="No duplicate rate analyses found"
        emptyMessage="All rate analyses in your Master Register have unique item descriptions, units, projects, and codes."
        recommendationNote="Recommended keepers prioritize Completed analyses over Draft/Archived, then entries with more breakdown rows and revision snapshots, then the most recently updated entry. Deleted duplicates are removed from both local storage and your synced cloud workspace."
        groups={duplicateGroups}
        onConfirmDelete={deleteAnalysesBulk}
      />

      <BulkAnalysisImportModal
        open={showBulkImport}
        onClose={() => setShowBulkImport(false)}
      />

      <RateUpdatesModal
        open={rateUpdateEntries !== null}
        onClose={() => setRateUpdateEntries(null)}
        entries={rateUpdateEntries || []}
        onConfirmUpdate={async (ids) => {
          await syncAnalysesWithLatestRates(ids);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            await deleteAnalysis(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
        title="Delete Rate Analysis?"
        message={`Delete "${deleteTarget?.itemDescription || deleteTarget?.analysisCode}"? Referenced materials and labour records remain intact in your libraries.`}
        confirmLabel="Delete Analysis"
      />

      <ConfirmDialog
        open={showBulkDelete}
        onCancel={() => setShowBulkDelete(false)}
        onConfirm={async () => {
          const ids = selectedRecords.map((a) => a.id);
          await deleteAnalysesBulk(ids);
          setSelectedIds(new Set());
          setShowBulkDelete(false);
        }}
        title={`Delete ${selectedCount} Selected Rate Analysis(es)?`}
        message={`Permanently delete ${selectedCount} selected rate analysis record(s) from the Master Register? Referenced materials and labour records remain intact in your libraries.`}
        confirmLabel={`Delete ${selectedCount} Analysis(es)`}
      />
    </div>
  );
};
