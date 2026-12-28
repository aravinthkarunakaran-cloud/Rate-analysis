import React, { useMemo, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { LabourRecord, MaterialRecord } from '../../types';
import { Modal } from './Modal';
import { useApp } from '../../context/AppContext';
import { formatCurrency } from '../../utils/formatters';
import { getMaterialDefaultWastage } from '../../utils/calculations';

interface ResourcePickerModalProps {
  open: boolean;
  onClose: () => void;
  type: 'material' | 'labour';
  onSelectMaterial: (mat: MaterialRecord) => void;
  onSelectLabour: (lab: LabourRecord) => void;
  onCreateNew: () => void;
  titleOverride?: string;
  subtitleOverride?: string;
  actionLabel?: string;
  currentLinkedId?: string;
}

export const ResourcePickerModal: React.FC<ResourcePickerModalProps> = ({
  open,
  onClose,
  type,
  onSelectMaterial,
  onSelectLabour,
  onCreateNew,
  titleOverride,
  subtitleOverride,
  actionLabel = 'Select',
  currentLinkedId,
}) => {
  const { materials, labour, settings, customColumns } = useApp();
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');

  const scopedCustomCols = useMemo(
    () => customColumns.filter((c) => c.scope === type),
    [customColumns, type]
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    if (type === 'material') materials.forEach((m) => set.add(m.category));
    else labour.forEach((l) => set.add(l.trade));
    return ['All', ...Array.from(set).sort()];
  }, [type, materials, labour]);

  const filteredMaterials = useMemo(() => {
    if (type !== 'material') return [];
    const q = query.trim().toLowerCase();
    return materials.filter((m) => {
      if (categoryFilter !== 'All' && m.category !== categoryFilter) return false;
      if (!q) return true;
      const customText = scopedCustomCols
        .map((c) => String(m.customFields?.[c.id] ?? ''))
        .join(' ')
        .toLowerCase();
      return (
        m.materialCode.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.specification.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        m.supplier.toLowerCase().includes(q) ||
        m.brand.toLowerCase().includes(q) ||
        customText.includes(q)
      );
    });
  }, [type, materials, query, categoryFilter, scopedCustomCols]);

  const filteredLabour = useMemo(() => {
    if (type !== 'labour') return [];
    const q = query.trim().toLowerCase();
    return labour.filter((l) => {
      if (categoryFilter !== 'All' && l.trade !== categoryFilter) return false;
      if (!q) return true;
      const customText = scopedCustomCols
        .map((c) => String(l.customFields?.[c.id] ?? ''))
        .join(' ')
        .toLowerCase();
      return (
        l.labourCode.toLowerCase().includes(q) ||
        l.description.toLowerCase().includes(q) ||
        l.trade.toLowerCase().includes(q) ||
        l.contractor.toLowerCase().includes(q) ||
        customText.includes(q)
      );
    });
  }, [type, labour, query, categoryFilter, scopedCustomCols]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        titleOverride ||
        (type === 'material' ? 'Select Material from Library' : 'Select Labour from Library')
      }
      subtitle={
        subtitleOverride ||
        'Snapshot of description, unit, and current rate will be added to this rate analysis.'
      }
      maxWidth="max-w-3xl"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onCreateNew();
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            {type === 'material' ? 'Add New Material' : 'Add New Labour'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
        </div>
      }
    >
      <div className="mb-3 flex flex-col gap-2.5 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by ID, name, specification, category, supplier, or custom field…"
            className="w-full rounded-md border border-slate-300 py-2 pr-3 pl-9 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none sm:w-48"
        >
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      <div className="max-h-[52vh] overflow-y-auto rounded-md border border-slate-200">
        {type === 'material' ? (
          filteredMaterials.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-500">
              No matching materials found. Use “Add New Material” below to create one and add it directly.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">ID</th>
                  <th className="px-3 py-2.5 font-semibold">Material / Specification</th>
                  <th className="px-3 py-2.5 font-semibold">Unit</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Rate</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMaterials.map((m) => {
                  const isCurrent = Boolean(currentLinkedId && m.id === currentLinkedId);
                  const matWastage = getMaterialDefaultWastage(m, customColumns);
                  return (
                    <tr
                      key={m.id}
                      className={isCurrent ? 'bg-teal-50/60' : 'hover:bg-slate-50'}
                    >
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {m.materialCode}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-900">
                          <span>{m.name}</span>
                          {isCurrent && (
                            <span className="rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-medium text-teal-800">
                              Current
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">
                          {m.category}
                          {m.brand ? ` · Make: ${m.brand}` : ''}
                          {matWastage !== null ? ` · Wastage: ${matWastage}%` : ''}
                          {m.specification ? ` · ${m.specification}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{m.unit}</td>
                      <td className="px-3 py-2.5 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {formatCurrency(m.baseRate, settings)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectMaterial(m);
                            onClose();
                          }}
                          className="rounded border border-teal-700 px-2.5 py-1 text-[11px] font-medium text-teal-700 hover:bg-teal-700 hover:text-white transition-colors whitespace-nowrap"
                        >
                          {isCurrent ? 'Keep' : actionLabel}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )
        ) : filteredLabour.length === 0 ? (
          <div className="px-4 py-10 text-center text-xs text-slate-500">
            No matching labour items found. Use “Add New Labour” below to create one and add it directly.
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2.5 font-semibold">ID</th>
                <th className="px-3 py-2.5 font-semibold">Description / Trade</th>
                <th className="px-3 py-2.5 font-semibold">Unit</th>
                <th className="px-3 py-2.5 text-right font-semibold">Rate</th>
                <th className="px-3 py-2.5 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLabour.map((l) => {
                const isCurrent = Boolean(currentLinkedId && l.id === currentLinkedId);
                return (
                  <tr
                    key={l.id}
                    className={isCurrent ? 'bg-teal-50/60' : 'hover:bg-slate-50'}
                  >
                    <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {l.labourCode}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-900">
                        <span>{l.description}</span>
                        {isCurrent && (
                          <span className="rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-medium text-teal-800">
                            Current
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {l.trade} · {l.rateBasis}
                        {l.contractor ? ` · ${l.contractor}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{l.unit}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                      {formatCurrency(l.baseRate, settings)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectLabour(l);
                          onClose();
                        }}
                        className="rounded border border-teal-700 px-2.5 py-1 text-[11px] font-medium text-teal-700 hover:bg-teal-700 hover:text-white transition-colors whitespace-nowrap"
                      >
                        {isCurrent ? 'Keep' : actionLabel}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </Modal>
  );
};
