import React, { useMemo, useState } from 'react';
import {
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
import { MaterialRecord } from '../../types';
import { useApp } from '../../context/AppContext';
import {
  findDuplicateMaterialGroups,
  formatCurrency,
  formatDateShort,
} from '../../utils/formatters';
import { exportMaterialsToFile } from '../../services/excelService';
import { MaterialFormModal } from '../ui/LibraryItemFormModal';
import { CustomColumnManager } from '../ui/CustomColumnManager';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { ExcelImportModal } from '../ui/ExcelImportModal';
import { LibraryRateHistoryModal } from '../ui/RevisionHistoryModal';
import { DuplicateMaterialsModal } from '../ui/DuplicateMaterialsModal';
import { compareSortValues, SortableTh, type SortState, toggleSort as toggleSortState } from '../ui/SortableTh';

type SortKey = string;

export const MaterialLibraryView: React.FC = () => {
  const {
    materials,
    analyses,
    customColumns,
    settings,
    duplicateMaterial,
    deleteMaterial,
    deleteMaterialsBulk,
    pushToast,
  } = useApp();

  const matCols = useMemo(
    () => customColumns.filter((c) => c.scope === 'material'),
    [customColumns]
  );

  const duplicateGroups = useMemo(
    () => findDuplicateMaterialGroups(materials, analyses),
    [materials, analyses]
  );
  const duplicateCount = useMemo(
    () => duplicateGroups.reduce((sum, g) => sum + g.records.length - 1, 0),
    [duplicateGroups]
  );

  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [unitFilter, setUnitFilter] = useState('All');
  const [brandFilter, setBrandFilter] = useState('All');
  const [sort, setSort] = useState<SortState<SortKey>>({ key: 'materialCode', dir: 'asc' });

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<MaterialRecord | null>(null);
  const [showCols, setShowCols] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MaterialRecord | null>(null);
  const [historyTarget, setHistoryTarget] = useState<MaterialRecord | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showBulkDelete, setShowBulkDelete] = useState(false);

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(materials.map((m) => m.category))).sort()],
    [materials]
  );
  const units = useMemo(
    () => ['All', ...Array.from(new Set(materials.map((m) => m.unit))).sort()],
    [materials]
  );
  const brands = useMemo(
    () =>
      ['All', ...Array.from(new Set(materials.map((m) => m.brand).filter(Boolean))).sort()],
    [materials]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = materials.filter((m) => {
      if (categoryFilter !== 'All' && m.category !== categoryFilter) return false;
      if (unitFilter !== 'All' && m.unit !== unitFilter) return false;
      if (brandFilter !== 'All' && m.brand !== brandFilter) return false;
      if (!q) return true;
      const customText = matCols
        .map((c) => String(m.customFields?.[c.id] ?? ''))
        .join(' ')
        .toLowerCase();
      return (
        m.materialCode.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.specification.toLowerCase().includes(q) ||
        m.supplier.toLowerCase().includes(q) ||
        m.brand.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        customText.includes(q)
      );
    });

    list.sort((a, b) => {
      if (sort.key.startsWith('cc:')) {
        const colId = sort.key.slice(3);
        const col = matCols.find((c) => c.id === colId);
        const av = a.customFields?.[colId];
        const bv = b.customFields?.[colId];
        if (col && (col.dataType === 'number' || col.dataType === 'currency' || col.dataType === 'percentage')) {
          return compareSortValues(
            av === undefined || av === '' ? null : Number(av),
            bv === undefined || bv === '' ? null : Number(bv),
            sort.dir
          );
        }
        return compareSortValues(av, bv, sort.dir);
      }
      if (sort.key === 'supplier') {
        return compareSortValues(a.supplier || a.brand || '', b.supplier || b.brand || '', sort.dir);
      }
      return compareSortValues((a as unknown as Record<string, unknown>)[sort.key], (b as unknown as Record<string, unknown>)[sort.key], sort.dir);
    });

    return list;
  }, [materials, query, categoryFilter, unitFilter, brandFilter, sort, matCols]);

  const toggleSort = (key: SortKey) => {
    const descDefault = ['baseRate', 'gstPercent', 'updatedAt'];
    setSort((prev) => toggleSortState(prev, key, descDefault.includes(key) ? 'desc' : 'asc'));
  };

  const selectedRecords = useMemo(
    () => materials.filter((m) => selectedIds.has(m.id)),
    [materials, selectedIds]
  );
  const selectedCount = selectedRecords.length;
  const allFilteredSelected =
    filtered.length > 0 && filtered.every((m) => selectedIds.has(m.id));
  const someFilteredSelected =
    filtered.some((m) => selectedIds.has(m.id)) && !allFilteredSelected;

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
        filtered.forEach((m) => next.delete(m.id));
      } else {
        filtered.forEach((m) => next.add(m.id));
      }
      return next;
    });
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-5">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Material Rate Library
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {materials.length} centralized material record(s) · Reusable across all rate analyses with rate history tracking.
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
            Custom Columns ({matCols.length})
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
              exportMaterialsToFile(filtered, customColumns, 'xlsx');
              pushToast(`Exported ${filtered.length} materials to Excel.`);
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
            Add Material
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
            placeholder="Search ID, name, specification, supplier, brand, or custom fields…"
            className="w-full rounded-md border border-slate-300 bg-white py-2 pr-3 pl-9 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
        >
          {categories.map((c) => (
            <option key={c} value={c}>
              {c === 'All' ? 'All Categories' : c}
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
          value={brandFilter}
          onChange={(e) => setBrandFilter(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
        >
          {brands.map((b) => (
            <option key={b} value={b}>
              {b === 'All' ? 'All Brands' : b}
            </option>
          ))}
        </select>
      </div>

      {/* Bulk selection bar */}
      {selectedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-teal-200 bg-teal-50/70 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-3 text-teal-900">
            <span className="font-semibold">{selectedCount} material(s) selected</span>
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
                exportMaterialsToFile(selectedRecords, customColumns, 'xlsx');
                pushToast(`Exported ${selectedRecords.length} selected material(s) to Excel.`);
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
            <p className="text-sm font-medium text-slate-800">No material records match your filters.</p>
            <p className="mt-1 text-xs text-slate-500">
              Add a new material or clear your search criteria.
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
                      aria-label="Select all visible materials"
                    />
                  </th>
                  <SortableTh label="ID" sortKey="materialCode" sort={sort} onSort={toggleSort} className="py-3 font-semibold whitespace-nowrap" />
                  <SortableTh label="Material / Specification" sortKey="name" sort={sort} onSort={toggleSort} className="min-w-[240px] py-3 font-semibold" />
                  <SortableTh label="Category" sortKey="category" sort={sort} onSort={toggleSort} className="py-3 font-semibold whitespace-nowrap" />
                  <SortableTh label="Unit" sortKey="unit" sort={sort} onSort={toggleSort} className="py-3 font-semibold whitespace-nowrap" />
                  <SortableTh label="Base Rate" sortKey="baseRate" sort={sort} onSort={toggleSort} align="right" className="py-3 font-semibold whitespace-nowrap" />
                  <SortableTh label="GST %" sortKey="gstPercent" sort={sort} onSort={toggleSort} align="right" className="py-3 font-semibold whitespace-nowrap" />
                  <SortableTh label="Supplier / Brand" sortKey="supplier" sort={sort} onSort={toggleSort} className="py-3 font-semibold whitespace-nowrap" />
                  {matCols.map((col) => (
                    <SortableTh
                      key={col.id}
                      label={col.name}
                      sortKey={`cc:${col.id}`}
                      sort={sort}
                      onSort={toggleSort}
                      align={
                        col.dataType === 'number' ||
                        col.dataType === 'currency' ||
                        col.dataType === 'percentage'
                          ? 'right'
                          : 'left'
                      }
                      className="py-3 font-semibold whitespace-nowrap"
                    />
                  ))}
                  <SortableTh label="Updated" sortKey="updatedAt" sort={sort} onSort={toggleSort} className="py-3 font-semibold whitespace-nowrap" />
                  <th className="px-3 py-3 text-right font-semibold whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((m) => (
                  <tr
                    key={m.id}
                    className={selectedIds.has(m.id) ? 'bg-teal-50/40 hover:bg-teal-50/60' : 'hover:bg-slate-50'}
                  >
                    <td className="px-3 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(m.id)}
                        onChange={() => toggleSelect(m.id)}
                        className="accent-teal-700"
                        aria-label={`Select ${m.materialCode}`}
                      />
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {m.materialCode}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-900">{m.name}</div>
                      {m.specification && (
                        <div className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">
                          {m.specification}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{m.category}</td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{m.unit}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {formatCurrency(m.baseRate, settings)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {m.gstPercent}%
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                      <div>{m.supplier || '—'}</div>
                      {m.brand && <div className="text-[11px] text-slate-400">{m.brand}</div>}
                    </td>
                    {matCols.map((col) => (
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
                        {m.customFields?.[col.id] !== undefined && m.customFields?.[col.id] !== ''
                          ? `${m.customFields[col.id]}${col.dataType === 'percentage' ? '%' : ''}`
                          : '—'}
                      </td>
                    ))}
                    <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">
                      {formatDateShort(m.updatedAt)}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => setHistoryTarget(m)}
                          title="Rate history"
                          className={`rounded p-1.5 hover:bg-slate-100 ${
                            m.rateHistory?.length ? 'text-teal-700' : 'text-slate-400 hover:text-slate-700'
                          }`}
                        >
                          <History className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(m);
                            setFormOpen(true);
                          }}
                          title="Edit material"
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicateMaterial(m.id)}
                          title="Duplicate"
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(m)}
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
            Showing {filtered.length} of {materials.length} material record(s)
          </span>
          <button
            type="button"
            onClick={() => {
              exportMaterialsToFile(filtered, customColumns, 'csv');
              pushToast('Exported materials to CSV.');
            }}
            className="text-teal-700 hover:underline"
          >
            Download CSV
          </button>
        </div>
      </div>

      <MaterialFormModal
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        editing={editing}
      />

      <CustomColumnManager open={showCols} onClose={() => setShowCols(false)} scope="material" />

      <ExcelImportModal open={showImport} onClose={() => setShowImport(false)} scope="material" />

      <DuplicateMaterialsModal
        open={showDuplicates}
        onClose={() => setShowDuplicates(false)}
        groups={duplicateGroups}
      />

      <LibraryRateHistoryModal
        open={Boolean(historyTarget)}
        onClose={() => setHistoryTarget(null)}
        title={historyTarget ? `${historyTarget.materialCode} · ${historyTarget.name}` : ''}
        currentRate={historyTarget?.baseRate ?? 0}
        unit={historyTarget?.unit ?? ''}
        history={historyTarget?.rateHistory ?? []}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            await deleteMaterial(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
        title="Delete Material Record?"
        message={`Delete "${deleteTarget?.name ?? ''}" (${deleteTarget?.materialCode ?? ''}) from the Material Rate Library? Existing rate analyses keep their saved snapshot values.`}
        confirmLabel="Delete Material"
      />

      <ConfirmDialog
        open={showBulkDelete}
        onCancel={() => setShowBulkDelete(false)}
        onConfirm={async () => {
          const ids = selectedRecords.map((m) => m.id);
          await deleteMaterialsBulk(ids);
          setSelectedIds(new Set());
          setShowBulkDelete(false);
        }}
        title={`Delete ${selectedCount} Selected Material(s)?`}
        message={`Permanently delete ${selectedCount} selected record(s) from the Material Rate Library? Existing rate analyses keep their saved snapshot values.`}
        confirmLabel={`Delete ${selectedCount} Material(s)`}
      />
    </div>
  );
};
