import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Columns3,
  Copy,
  Download,
  History,
  Pencil,
  Plus,
  ScanSearch,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { LabourRecord } from '../../types';
import { useApp } from '../../context/AppContext';
import {
  findDuplicateLabourGroups,
  formatCurrency,
  formatDateShort,
} from '../../utils/formatters';
import { exportLabourToFile } from '../../services/excelService';
import { LabourFormModal } from '../ui/LibraryItemFormModal';
import { CustomColumnManager } from '../ui/CustomColumnManager';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { ExcelImportModal } from '../ui/ExcelImportModal';
import { LibraryRateHistoryModal } from '../ui/RevisionHistoryModal';
import { DuplicateRecordsModal } from '../ui/DuplicateRecordsModal';

type SortKey = 'labourCode' | 'description' | 'trade' | 'unit' | 'baseRate' | 'updatedAt';

export const LabourLibraryView: React.FC = () => {
  const {
    labour,
    analyses,
    customColumns,
    settings,
    duplicateLabour,
    deleteLabour,
    deleteLabourBulk,
    pushToast,
  } = useApp();

  const labCols = useMemo(
    () => customColumns.filter((c) => c.scope === 'labour'),
    [customColumns]
  );

  const duplicateGroups = useMemo(
    () => findDuplicateLabourGroups(labour, analyses),
    [labour, analyses]
  );
  const duplicateCount = useMemo(
    () => duplicateGroups.reduce((sum, g) => sum + g.items.length - 1, 0),
    [duplicateGroups]
  );

  const [query, setQuery] = useState('');
  const [tradeFilter, setTradeFilter] = useState('All');
  const [unitFilter, setUnitFilter] = useState('All');
  const [basisFilter, setBasisFilter] = useState('All');
  const [sortKey, setSortKey] = useState<SortKey>('labourCode');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<LabourRecord | null>(null);
  const [showCols, setShowCols] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LabourRecord | null>(null);
  const [historyTarget, setHistoryTarget] = useState<LabourRecord | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showBulkDelete, setShowBulkDelete] = useState(false);

  const trades = useMemo(
    () => ['All', ...Array.from(new Set(labour.map((l) => l.trade))).sort()],
    [labour]
  );
  const units = useMemo(
    () => ['All', ...Array.from(new Set(labour.map((l) => l.unit))).sort()],
    [labour]
  );
  const bases = useMemo(
    () => ['All', ...Array.from(new Set(labour.map((l) => l.rateBasis))).sort()],
    [labour]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = labour.filter((l) => {
      if (tradeFilter !== 'All' && l.trade !== tradeFilter) return false;
      if (unitFilter !== 'All' && l.unit !== unitFilter) return false;
      if (basisFilter !== 'All' && l.rateBasis !== basisFilter) return false;
      if (!q) return true;
      const customText = labCols
        .map((c) => String(l.customFields?.[c.id] ?? ''))
        .join(' ')
        .toLowerCase();
      return (
        l.labourCode.toLowerCase().includes(q) ||
        l.description.toLowerCase().includes(q) ||
        l.trade.toLowerCase().includes(q) ||
        l.contractor.toLowerCase().includes(q) ||
        l.remarks.toLowerCase().includes(q) ||
        customText.includes(q)
      );
    });

    list.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv));
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return list;
  }, [labour, query, tradeFilter, unitFilter, basisFilter, sortKey, sortDir, labCols]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const selectedRecords = useMemo(
    () => labour.filter((l) => selectedIds.has(l.id)),
    [labour, selectedIds]
  );
  const selectedCount = selectedRecords.length;
  const allFilteredSelected =
    filtered.length > 0 && filtered.every((l) => selectedIds.has(l.id));
  const someFilteredSelected =
    filtered.some((l) => selectedIds.has(l.id)) && !allFilteredSelected;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        filtered.forEach((l) => next.delete(l.id));
      } else {
        filtered.forEach((l) => next.add(l.id));
      }
      return next;
    });
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-5">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Labour Rate Library
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {labour.length} centralized labour record(s) · Stored separately from material rates with full revision history.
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
            onClick={() => setShowCols(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Columns3 className="h-3.5 w-3.5" />
            Custom Columns ({labCols.length})
          </button>
          <button
            type="button"
            onClick={() => setShowImport(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" />
            Import Excel/CSV
          </button>
          <button
            type="button"
            onClick={() => {
              exportLabourToFile(filtered, customColumns, 'xlsx');
              pushToast(`Exported ${filtered.length} labour records to Excel.`);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Labour
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search ID, description, trade, contractor, or custom fields…"
            className="w-full rounded-md border border-slate-300 bg-white py-2 pr-3 pl-9 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
          />
        </div>
        <select
          value={tradeFilter}
          onChange={(e) => setTradeFilter(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
        >
          {trades.map((t) => (
            <option key={t} value={t}>
              {t === 'All' ? 'All Trades' : t}
            </option>
          ))}
        </select>
        <select
          value={unitFilter}
          onChange={(e) => setUnitFilter(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
        >
          {units.map((u) => (
            <option key={u} value={u}>
              {u === 'All' ? 'All Units' : u}
            </option>
          ))}
        </select>
        <select
          value={basisFilter}
          onChange={(e) => setBasisFilter(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
        >
          {bases.map((b) => (
            <option key={b} value={b}>
              {b === 'All' ? 'All Rate Bases' : b}
            </option>
          ))}
        </select>
      </div>

      {/* Bulk selection bar */}
      {selectedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-teal-200 bg-teal-50/70 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-3 text-teal-900">
            <span className="font-semibold">{selectedCount} labour record(s) selected</span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="text-teal-700 hover:underline"
            >
              Clear selection
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                exportLabourToFile(selectedRecords, customColumns, 'xlsx');
                pushToast(`Exported ${selectedRecords.length} selected labour record(s) to Excel.`);
              }}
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
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-800">No labour records match your filters.</p>
            <p className="mt-1 text-xs text-slate-500">
              Add a new labour rate or clear your search criteria.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="w-10 px-3 py-3 text-center">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someFilteredSelected;
                      }}
                      onChange={toggleSelectAllFiltered}
                      className="accent-teal-700"
                      aria-label="Select all visible labour records"
                    />
                  </th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => toggleSort('labourCode')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      ID <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-3 font-semibold min-w-[240px]">
                    <button type="button" onClick={() => toggleSort('description')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      Labour Description <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => toggleSort('trade')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      Trade <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => toggleSort('unit')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      Unit <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-3 text-right font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => toggleSort('baseRate')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      Base Rate <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Rate Basis</th>
                  <th className="px-3 py-3 text-right font-semibold whitespace-nowrap">Output</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Contractor</th>
                  {labCols.map((col) => (
                    <th key={col.id} className="px-3 py-3 font-semibold whitespace-nowrap">
                      {col.name}
                    </th>
                  ))}
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => toggleSort('updatedAt')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      Updated <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-3 text-right font-semibold whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((l) => (
                  <tr
                    key={l.id}
                    className={selectedIds.has(l.id) ? 'bg-teal-50/40 hover:bg-teal-50/60' : 'hover:bg-slate-50'}
                  >
                    <td className="px-3 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(l.id)}
                        onChange={() => toggleSelect(l.id)}
                        className="accent-teal-700"
                        aria-label={`Select ${l.labourCode}`}
                      />
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {l.labourCode}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-900">{l.description}</div>
                      {l.remarks && (
                        <div className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">
                          {l.remarks}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{l.trade}</td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{l.unit}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {formatCurrency(l.baseRate, settings)}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{l.rateBasis}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {l.productivity > 0 ? l.productivity : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                      {l.contractor || '—'}
                    </td>
                    {labCols.map((col) => (
                      <td
                        key={col.id}
                        className={`px-3 py-2.5 whitespace-nowrap ${
                          col.dataType === 'number' ||
                          col.dataType === 'currency' ||
                          col.dataType === 'percentage'
                            ? 'text-right font-mono tabular-nums'
                            : ''
                        } text-slate-700`}
                      >
                        {l.customFields?.[col.id] !== undefined && l.customFields?.[col.id] !== ''
                          ? `${l.customFields[col.id]}${col.dataType === 'percentage' ? '%' : ''}`
                          : '—'}
                      </td>
                    ))}
                    <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">
                      {formatDateShort(l.updatedAt)}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => setHistoryTarget(l)}
                          title="Rate history"
                          className={`rounded p-1.5 hover:bg-slate-100 ${
                            l.rateHistory?.length ? 'text-teal-700' : 'text-slate-400 hover:text-slate-700'
                          }`}
                        >
                          <History className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(l);
                            setFormOpen(true);
                          }}
                          title="Edit labour"
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicateLabour(l.id)}
                          title="Duplicate"
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(l)}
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
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-500">
          <span>
            Showing {filtered.length} of {labour.length} labour record(s)
          </span>
          <button
            type="button"
            onClick={() => {
              exportLabourToFile(filtered, customColumns, 'csv');
              pushToast('Exported labour library to CSV.');
            }}
            className="text-teal-700 hover:underline"
          >
            Download CSV
          </button>
        </div>
      </div>

      <LabourFormModal
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        editing={editing}
      />

      <CustomColumnManager open={showCols} onClose={() => setShowCols(false)} scope="labour" />

      <ExcelImportModal open={showImport} onClose={() => setShowImport(false)} scope="labour" />

      <DuplicateRecordsModal
        open={showDuplicates}
        onClose={() => setShowDuplicates(false)}
        title="Remove Duplicate Labour Records"
        emptyTitle="No duplicate labour entries found"
        emptyMessage="All labour records in your library have unique normalized descriptions, units, trades, and codes."
        recommendationNote="Recommended keepers prioritize records referenced by existing rate analyses, then those with rate history, then the most recently updated entry. Deleted duplicates are removed from both local storage and your synced cloud workspace."
        groups={duplicateGroups}
        onConfirmDelete={deleteLabourBulk}
      />

      <LibraryRateHistoryModal
        open={Boolean(historyTarget)}
        onClose={() => setHistoryTarget(null)}
        title={historyTarget ? `${historyTarget.labourCode} · ${historyTarget.description}` : ''}
        currentRate={historyTarget?.baseRate ?? 0}
        unit={historyTarget?.unit ?? ''}
        history={historyTarget?.rateHistory ?? []}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            await deleteLabour(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
        title="Delete Labour Record?"
        message={`Delete "${deleteTarget?.description ?? ''}" (${deleteTarget?.labourCode ?? ''}) from the Labour Rate Library? Existing rate analyses keep their saved snapshot values.`}
        confirmLabel="Delete Labour"
      />

      <ConfirmDialog
        open={showBulkDelete}
        onCancel={() => setShowBulkDelete(false)}
        onConfirm={async () => {
          const ids = selectedRecords.map((l) => l.id);
          await deleteLabourBulk(ids);
          setSelectedIds(new Set());
          setShowBulkDelete(false);
        }}
        title={`Delete ${selectedCount} Selected Labour Record(s)?`}
        message={`Permanently delete ${selectedCount} selected record(s) from the Labour Rate Library? Existing rate analyses keep their saved snapshot values.`}
        confirmLabel={`Delete ${selectedCount} Record(s)`}
      />
    </div>
  );
};
