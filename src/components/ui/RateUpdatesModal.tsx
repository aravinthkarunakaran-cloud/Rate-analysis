import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { RateAnalysisRecord } from '../../types';
import { useApp } from '../../context/AppContext';
import { calculateAnalysis, StaleRowInfo } from '../../utils/calculations';
import { formatCurrency } from '../../utils/formatters';
import { Modal } from './Modal';

export interface OutdatedAnalysisEntry {
  analysis: RateAnalysisRecord;
  staleRows: StaleRowInfo[];
}

interface RateUpdatesModalProps {
  open: boolean;
  onClose: () => void;
  entries: OutdatedAnalysisEntry[];
  onConfirmUpdate: (targetIds: string[]) => Promise<void>;
  title?: string;
  subtitle?: string;
}

export const RateUpdatesModal: React.FC<RateUpdatesModalProps> = ({
  open,
  onClose,
  entries,
  onConfirmUpdate,
  title,
  subtitle,
}) => {
  const { customColumns, settings, setRoute } = useApp();
  const [updating, setUpdating] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Default-select all entries when opened or entries change
  useEffect(() => {
    if (open) {
      setSelectedIds(new Set(entries.map((e) => e.analysis.id)));
    }
  }, [open, entries.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const totalStaleRows = entries.reduce((sum, e) => sum + e.staleRows.length, 0);
  const allIds = entries.map((e) => e.analysis.id);
  const selectedList = allIds.filter((id) => selectedIds.has(id));
  const allSelected = entries.length > 0 && selectedList.length === entries.length;

  const projectedRates = useMemo(() => {
    const map = new Map<string, { currentUnitRate: number; newUnitRate: number }>();
    for (const { analysis, staleRows } of entries) {
      const currentCalc = calculateAnalysis(analysis, customColumns);
      const staleByRowId = new Map(staleRows.map((s) => [s.rowId, s.latestLibraryRate]));
      const simulated: RateAnalysisRecord = {
        ...analysis,
        rows: analysis.rows.map((r) =>
          staleByRowId.has(r.id) ? { ...r, rate: staleByRowId.get(r.id)! } : r
        ),
      };
      const nextCalc = calculateAnalysis(simulated, customColumns);
      map.set(analysis.id, {
        currentUnitRate: currentCalc.finalUnitRate,
        newUnitRate: nextCalc.finalUnitRate,
      });
    }
    return map;
  }, [entries, customColumns]);

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(allIds));
  };

  const handleUpdateSelected = async () => {
    if (selectedList.length === 0) return;
    setUpdating(true);
    try {
      await onConfirmUpdate(selectedList);
      if (selectedList.length >= entries.length) onClose();
    } finally {
      setUpdating(false);
    }
  };

  const handleUpdateAll = async () => {
    if (allIds.length === 0) return;
    setUpdating(true);
    try {
      await onConfirmUpdate(allIds);
      onClose();
    } finally {
      setUpdating(false);
    }
  };

  const handleUpdateSingle = async (id: string) => {
    setUpdating(true);
    try {
      await onConfirmUpdate([id]);
      if (entries.length <= 1) onClose();
    } finally {
      setUpdating(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        title ||
        `Library Rate Updates Available (${entries.length} analysis${entries.length === 1 ? '' : 'es'})`
      }
      subtitle={
        subtitle ||
        `${totalStaleRows} linked material/labour row(s) have a newer rate in your library. Compare old vs new prices and update individual, selected, or all analyses.`
      }
      maxWidth="max-w-4xl"
      footer={
        <div className="flex w-full flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <span className="text-[11px] text-slate-500">
            Matches both ID-linked and code-linked rows. Updates rate, spec, make/brand, unit, GST, and wastage %.
          </span>
          <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={updating}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            {entries.length > 1 && selectedList.length > 0 && selectedList.length < entries.length && (
              <button
                type="button"
                onClick={handleUpdateSelected}
                disabled={updating}
                className="inline-flex items-center gap-1.5 rounded-md border border-teal-700 bg-white px-3.5 py-2 text-xs font-medium text-teal-700 hover:bg-teal-50 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${updating ? 'animate-spin' : ''}`} />
                Update Selected ({selectedList.length})
              </button>
            )}
            <button
              type="button"
              onClick={handleUpdateAll}
              disabled={updating || allIds.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${updating ? 'animate-spin' : ''}`} />
              {updating
                ? 'Updating…'
                : entries.length === 1
                  ? 'Update This Analysis'
                  : `Update All (${entries.length}) Analyses`}
            </button>
          </div>
        </div>
      }
    >
      {entries.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500">
          All linked material and labour rates in your rate analyses match the latest library prices.
        </div>
      ) : (
        <div className="space-y-3">
          {entries.length > 1 && (
            <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleAll}
                  className="accent-teal-700"
                />
                <span>
                  Select all outdated analyses ({selectedList.length} of {entries.length} selected)
                </span>
              </label>
            </div>
          )}
          <div className="max-h-[54vh] space-y-4 overflow-y-auto pr-1">
            {entries.map(({ analysis, staleRows }) => {
              const proj = projectedRates.get(analysis.id);
              const unitDiff = proj ? proj.newUnitRate - proj.currentUnitRate : 0;
              const isChecked = selectedIds.has(analysis.id);
              return (
                <div
                  key={analysis.id}
                  className={`overflow-hidden rounded-lg border bg-white ${
                    isChecked ? 'border-teal-300' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {entries.length > 1 && (
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleOne(analysis.id)}
                          aria-label={`Select ${analysis.analysisCode}`}
                          className="mt-0.5 accent-teal-700"
                        />
                      )}
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            setRoute('builder', analysis.id);
                          }}
                          className="text-left font-semibold text-slate-900 hover:text-teal-700"
                        >
                          <span className="font-mono text-slate-600">{analysis.analysisCode}</span> ·{' '}
                          {analysis.itemDescription || 'Untitled Rate Analysis'}
                        </button>
                        {proj && (
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                            <span>Final Unit Rate:</span>
                            <span className="font-mono font-medium text-slate-700">
                              {formatCurrency(proj.currentUnitRate, settings)}/{analysis.unit}
                            </span>
                            <ArrowRight className="inline h-3 w-3 text-slate-400" />
                            <span className="font-mono font-semibold text-teal-800">
                              {formatCurrency(proj.newUnitRate, settings)}/{analysis.unit}
                            </span>
                            <span
                              className={`font-mono ${
                                unitDiff > 0 ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                            >
                              ({unitDiff > 0 ? '+' : ''}
                              {formatCurrency(unitDiff, settings)})
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                    {entries.length > 1 && (
                      <button
                        type="button"
                        disabled={updating}
                        onClick={() => handleUpdateSingle(analysis.id)}
                        className="inline-flex items-center gap-1 rounded border border-teal-700 bg-white px-2.5 py-1 text-[11px] font-medium text-teal-700 hover:bg-teal-50 disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Update Only This
                      </button>
                    )}
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-100 bg-white text-[11px] text-slate-500">
                      <tr>
                        <th className="px-4 py-2 font-medium">Type</th>
                        <th className="px-4 py-2 font-medium">Resource Item</th>
                        <th className="px-4 py-2 text-right font-medium">Old Rate</th>
                        <th className="px-2 py-2 text-center font-medium"></th>
                        <th className="px-4 py-2 text-right font-medium">New Library Rate</th>
                        <th className="px-4 py-2 text-right font-medium">Diff</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {staleRows.map((sr) => (
                        <tr key={sr.rowId} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2 capitalize text-slate-600 whitespace-nowrap">
                            {sr.resourceType}
                          </td>
                          <td className="px-4 py-2 text-slate-900">
                            {sr.rowDescription}
                            {sr.libraryCode && (
                              <span className="ml-1.5 font-mono text-[10px] text-slate-400">
                                {sr.libraryCode}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {formatCurrency(sr.currentAppliedRate, settings)}
                          </td>
                          <td className="px-2 py-2 text-center text-slate-400">
                            <ArrowRight className="inline h-3 w-3" />
                          </td>
                          <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums text-teal-800 whitespace-nowrap">
                            {formatCurrency(sr.latestLibraryRate, settings)}
                          </td>
                          <td
                            className={`px-4 py-2 text-right font-mono tabular-nums whitespace-nowrap ${
                              sr.difference > 0 ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {sr.difference > 0 ? '+' : ''}
                            {formatCurrency(sr.difference, settings)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
};
