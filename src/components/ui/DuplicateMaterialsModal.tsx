import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Trash2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { DuplicateMaterialGroup, formatCurrency, formatDateShort } from '../../utils/formatters';
import { Modal } from './Modal';

interface DuplicateMaterialsModalProps {
  open: boolean;
  onClose: () => void;
  groups: DuplicateMaterialGroup[];
}

export const DuplicateMaterialsModal: React.FC<DuplicateMaterialsModalProps> = ({
  open,
  onClose,
  groups,
}) => {
  const { settings, deleteMaterialsBulk } = useApp();

  const [keepByGroup, setKeepByGroup] = useState<Record<string, string>>({});
  const [skippedGroups, setSkippedGroups] = useState<Record<string, boolean>>({});
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const defaults: Record<string, string> = {};
    groups.forEach((g) => {
      defaults[g.key] = g.keepId;
    });
    setKeepByGroup(defaults);
    setSkippedGroups({});
  }, [open, groups]);

  const idsToDelete = useMemo(() => {
    const out: string[] = [];
    for (const g of groups) {
      if (skippedGroups[g.key]) continue;
      const keepId = keepByGroup[g.key] || g.keepId;
      for (const rec of g.records) {
        if (rec.id !== keepId) out.push(rec.id);
      }
    }
    return out;
  }, [groups, keepByGroup, skippedGroups]);

  const handleConfirm = async () => {
    if (idsToDelete.length === 0) return;
    setIsDeleting(true);
    try {
      await deleteMaterialsBulk(idsToDelete);
      onClose();
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Remove Duplicate Materials"
      subtitle={
        groups.length > 0
          ? `Found ${groups.length} duplicate group(s) with ${groups.reduce((s, g) => s + g.records.length - 1, 0)} extra record(s). Select the entry to keep in each group.`
          : 'Scan complete for your Material Rate Library.'
      }
      maxWidth="max-w-3xl"
      footer={
        groups.length > 0 ? (
          <>
            <button
              type="button"
              onClick={onClose}
              disabled={isDeleting}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={isDeleting || idsToDelete.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {isDeleting
                ? 'Deleting…'
                : `Delete ${idsToDelete.length} Duplicate${idsToDelete.length === 1 ? '' : 's'}`}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            Close
          </button>
        )
      }
    >
      {groups.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-8 text-center">
          <CheckCircle2 className="h-8 w-8 text-teal-700" />
          <p className="mt-2 text-sm font-medium text-slate-900">
            No duplicate entries found
          </p>
          <p className="mt-1 max-w-sm text-xs text-slate-500">
            All materials in your library have unique normalized names, units, brands, and codes.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-slate-600">
            Recommended keepers prioritize records referenced by existing rate analyses, then those with rate history, then the most recently updated record. Deleted duplicates are removed from both local storage and your synced cloud workspace.
          </p>

          <div className="space-y-3">
            {groups.map((group) => {
              const isSkipped = Boolean(skippedGroups[group.key]);
              const selectedKeepId = keepByGroup[group.key] || group.keepId;
              return (
                <div
                  key={group.key}
                  className={`rounded-md border ${
                    isSkipped ? 'border-slate-200 bg-slate-50/70 opacity-75' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex flex-col justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3.5 py-2.5 sm:flex-row sm:items-center">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-slate-900">
                        {group.label}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {group.reason === 'same_code'
                          ? 'Matching Material Code'
                          : 'Matching Name, Unit & Brand'}{' '}
                        · {group.records.length} records
                      </div>
                    </div>
                    <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-600 whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={isSkipped}
                        onChange={(e) =>
                          setSkippedGroups((prev) => ({
                            ...prev,
                            [group.key]: e.target.checked,
                          }))
                        }
                        className="accent-teal-700"
                      />
                      Skip group
                    </label>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {group.records.map((rec, idx) => {
                      const isKeep = rec.id === selectedKeepId;
                      const linkedCount = group.linkedAnalysisCounts[rec.id] || 0;
                      const histCount = rec.rateHistory?.length || 0;
                      return (
                        <label
                          key={rec.id}
                          className={`flex cursor-pointer items-start justify-between gap-3 px-3.5 py-2.5 text-xs transition-colors ${
                            !isSkipped && !isKeep
                              ? 'bg-red-50/40 hover:bg-red-50/70'
                              : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex min-w-0 items-start gap-2.5">
                            <input
                              type="radio"
                              name={`dup_${group.key}`}
                              disabled={isSkipped}
                              checked={isKeep}
                              onChange={() =>
                                setKeepByGroup((prev) => ({
                                  ...prev,
                                  [group.key]: rec.id,
                                }))
                              }
                              className="mt-0.5 accent-teal-700"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="font-mono text-[11px] font-medium text-slate-700">
                                  {rec.materialCode}
                                </span>
                                <span className="font-medium text-slate-900">{rec.name}</span>
                                {idx === 0 && (
                                  <span className="text-[11px] font-medium text-teal-700">
                                    Recommended
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-500">
                                Updated {formatDateShort(rec.updatedAt)}
                                {rec.supplier ? ` · ${rec.supplier}` : ''}
                                {linkedCount > 0 ? ` · Linked in ${linkedCount} analysis(es)` : ''}
                                {histCount > 0 ? ` · ${histCount} rate log(s)` : ''}
                              </div>
                            </div>
                          </div>

                          <div className="shrink-0 text-right">
                            <div className="font-mono font-semibold tabular-nums text-slate-900">
                              {formatCurrency(rec.baseRate, settings)}
                            </div>
                            <div
                              className={`text-[11px] font-medium ${
                                isSkipped
                                  ? 'text-slate-400'
                                  : isKeep
                                    ? 'text-teal-700'
                                    : 'text-red-700'
                              }`}
                            >
                              {isSkipped ? 'Unchanged' : isKeep ? 'Keep' : 'Delete'}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
};
