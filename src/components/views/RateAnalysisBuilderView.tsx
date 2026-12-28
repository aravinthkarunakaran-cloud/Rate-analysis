import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Briefcase,
  Columns3,
  Copy,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  GitBranch,
  History,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react';
import {
  AnalysisRevisionSnapshot,
  AnalysisRow,
  AnalysisStatus,
  LabourRecord,
  MarkupBasis,
  MarkupRule,
  MaterialRecord,
  RateAnalysisRecord,
  ResourceType,
} from '../../types';
import { useApp } from '../../context/AppContext';
import {
  calculateAnalysis,
  DEFAULT_MATERIAL_WASTAGE_PCT,
  findStaleRows,
  getAnalysisMakeColId,
  getAnalysisWastageColId,
  getBasisLabel,
  getCalcRuleLabel,
  getMaterialDefaultWastage,
  syncAnalysesWithLibraries,
} from '../../utils/calculations';
import {
  haveAnalysisContentsChanged,
  mergeRateAnalysis,
} from '../../utils/mergeSync';
import {
  formatCurrency,
  formatNumber,
  generateUid,
  STANDARD_UNITS,
} from '../../utils/formatters';
import { exportAnalysisToExcel } from '../../services/excelService';
import { ResourcePickerModal } from '../ui/ResourcePickerModal';
import { LabourFormModal, MaterialFormModal } from '../ui/LibraryItemFormModal';
import { CustomColumnManager } from '../ui/CustomColumnManager';
import { AnalysisRevisionsModal } from '../ui/RevisionHistoryModal';
import { PdfPreviewModal } from '../ui/PdfPreviewModal';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Modal } from '../ui/Modal';

function formatQtyDisplay(val: number, minDecimals = 2): string {
  if (!Number.isFinite(val)) return (0).toFixed(minDecimals);
  const factor = Math.pow(10, minDecimals);
  if (Math.abs(val * factor - Math.round(val * factor)) < 1e-6) {
    return val.toFixed(minDecimals);
  }
  return parseFloat(val.toFixed(4)).toString();
}

interface DecimalQtyInputProps {
  value: number;
  onChange: (val: number) => void;
  className?: string;
  ariaLabel?: string;
}

const DecimalQtyInput: React.FC<DecimalQtyInputProps> = ({
  value,
  onChange,
  className = '',
  ariaLabel = 'Quantity',
}) => {
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState(() => formatQtyDisplay(value));

  useEffect(() => {
    if (!focused) {
      setText(formatQtyDisplay(value));
    }
  }, [value, focused]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw !== '' && !/^-?\d*\.?\d*$/.test(raw)) return;
    setText(raw);
    if (raw === '' || raw === '-' || raw === '.' || raw === '-.') {
      onChange(0);
      return;
    }
    const parsed = parseFloat(raw);
    if (Number.isFinite(parsed)) {
      onChange(parsed);
    }
  };

  const handleBlur = () => {
    setFocused(false);
    const parsed = parseFloat(text);
    const finalVal = Number.isFinite(parsed) ? parsed : 0;
    onChange(finalVal);
    setText(formatQtyDisplay(finalVal));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const base = parseFloat(text);
      const current = Number.isFinite(base) ? base : value;
      const step = e.shiftKey ? 0.1 : 0.01;
      const next = Math.round((current + (e.key === 'ArrowUp' ? step : -step)) * 10000) / 10000;
      onChange(next);
      setText(formatQtyDisplay(next));
    } else if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      placeholder="0.00"
      aria-label={ariaLabel}
      value={text}
      onFocus={(e) => {
        setFocused(true);
        e.currentTarget.select();
      }}
      onChange={handleChange}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      className={className}
    />
  );
};

export const RateAnalysisBuilderView: React.FC = () => {
  const {
    analyses,
    activeAnalysisId,
    setActiveAnalysisId,
    materials,
    labour,
    quotes,
    setRoute,
    customColumns,
    settings,
    createBlankAnalysis,
    saveAnalysis,
    saveAnalysisRevision,
    duplicateAnalysis,
    deleteAnalysis,
    pushToast,
  } = useApp();

  const linkedQuotes = useMemo(
    () =>
      activeAnalysisId
        ? quotes.filter((q) => (q.linkedAnalysisIds || []).includes(activeAnalysisId))
        : [],
    [quotes, activeAnalysisId]
  );

  const analysisCols = useMemo(
    () => customColumns.filter((c) => c.scope === 'analysis'),
    [customColumns]
  );

  const sourceRecord = useMemo(
    () => analyses.find((a) => a.id === activeAnalysisId) || analyses[0] || null,
    [analyses, activeAnalysisId]
  );

  const [draft, setDraft] = useState<RateAnalysisRecord | null>(sourceRecord);
  const [isDirty, setIsDirty] = useState(false);
  const baseRef = useRef<RateAnalysisRecord | null>(
    sourceRecord ? JSON.parse(JSON.stringify(sourceRecord)) : null
  );
  const draftRef = useRef<RateAnalysisRecord | null>(draft);
  const isDirtyRef = useRef(isDirty);
  const saveTimerRef = useRef<number | null>(null);
  const pendingImmediateRef = useRef(false);
  const editVersionRef = useRef(0);
  const saveAnalysisRef = useRef(saveAnalysis);
  draftRef.current = draft;
  isDirtyRef.current = isDirty;
  saveAnalysisRef.current = saveAnalysis;

  const [pickerType, setPickerType] = useState<'material' | 'labour' | null>(null);
  const [swapTarget, setSwapTarget] = useState<{
    rowId: string;
    type: 'material' | 'labour';
    currentLinkedId?: string;
    description: string;
  } | null>(null);
  const [addNewType, setAddNewType] = useState<'material' | 'labour' | null>(null);
  const [showCols, setShowCols] = useState(false);
  const [showRevisions, setShowRevisions] = useState(false);
  const [showPdfPreview, setShowPdfPreview] = useState(false);
  const [showSaveRevModal, setShowSaveRevModal] = useState(false);
  const [revNote, setRevNote] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const flushDraft = (submittedDraft: RateAnalysisRecord | null, baseSnap: RateAnalysisRecord | null) => {
    if (!submittedDraft) return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!haveAnalysisContentsChanged(baseSnap, submittedDraft)) {
      if (draftRef.current?.id === submittedDraft.id) {
        setIsDirty(false);
      }
      return;
    }
    const versionAtSend = editVersionRef.current;
    void saveAnalysisRef
      .current(submittedDraft, true, baseSnap)
      .then((saved) => {
        if (draftRef.current?.id !== saved.id) return;
        baseRef.current = JSON.parse(JSON.stringify(saved));
        if (editVersionRef.current === versionAtSend) {
          if (haveAnalysisContentsChanged(submittedDraft, saved)) {
            setDraft(JSON.parse(JSON.stringify(saved)));
          }
          setIsDirty(false);
        } else if (draftRef.current && haveAnalysisContentsChanged(submittedDraft, saved)) {
          // User kept typing while save ran; merge remote additions into the newer local draft
          const merged = mergeRateAnalysis(submittedDraft, draftRef.current, saved);
          setDraft(merged);
        }
      })
      .catch(() => {
        // Error already surfaced via toast and cloudError state
      });
  };

  // Sync draft when switching selected analysis or live-merging remote updates from teammates
  useEffect(() => {
    if (sourceRecord && sourceRecord.id !== draftRef.current?.id) {
      // Flush any unsaved edits from the previous analysis before switching
      if (isDirtyRef.current && draftRef.current) {
        flushDraft(draftRef.current, baseRef.current);
      }
      const cloned: RateAnalysisRecord = JSON.parse(JSON.stringify(sourceRecord));
      baseRef.current = JSON.parse(JSON.stringify(sourceRecord));
      setDraft(cloned);
      setIsDirty(false);
      editVersionRef.current = 0;
    } else if (sourceRecord && draftRef.current && sourceRecord.id === draftRef.current.id) {
      const contentChangedVsBase = haveAnalysisContentsChanged(baseRef.current, sourceRecord);
      if (!contentChangedVsBase) return;

      const prevBase = baseRef.current;
      baseRef.current = JSON.parse(JSON.stringify(sourceRecord));

      if (!isDirtyRef.current) {
        setDraft(JSON.parse(JSON.stringify(sourceRecord)));
      } else {
        // Conflict-free 3-way merge so teammates' edits appear immediately without dropping local work
        const merged = mergeRateAnalysis(prevBase, draftRef.current, sourceRecord);
        if (haveAnalysisContentsChanged(draftRef.current, merged)) {
          setDraft(merged);
        }
        setIsDirty(haveAnalysisContentsChanged(sourceRecord, merged));
      }
    } else if (!sourceRecord) {
      baseRef.current = null;
      setDraft(null);
      setIsDirty(false);
    }
  }, [sourceRecord]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep linked library metadata (spec, make, unit, GST, wastage) live-synced while preserving
  // snapshotted row rates so changed library prices remain flagged until explicitly refreshed.
  useEffect(() => {
    if (!draft) return;
    const res = syncAnalysesWithLibraries([draft], materials, labour, customColumns, {
      syncWastage: true,
      syncRate: false,
      timestamp: draft.updatedAt,
    });
    if (res.changedAnalyses.length > 0) {
      setDraft((prev) => {
        if (!prev) return prev;
        const inner = syncAnalysesWithLibraries([prev], materials, labour, customColumns, {
          syncWastage: true,
          syncRate: false,
          timestamp: prev.updatedAt,
        });
        return inner.changedAnalyses[0] || prev;
      });
    }
  }, [materials, labour, customColumns]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fast real-time autosave: 0ms for discrete actions, 300ms debounce for continuous typing
  useEffect(() => {
    if (!draft || !isDirty) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    const delay = pendingImmediateRef.current ? 0 : 300;
    pendingImmediateRef.current = false;
    const snapDraft = draft;
    const snapBase = baseRef.current;
    saveTimerRef.current = window.setTimeout(() => {
      flushDraft(snapDraft, snapBase);
    }, delay);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [draft, isDirty]); // eslint-disable-line react-hooks/exhaustive-deps

  // Flush unsaved edits when leaving the Builder, hiding the tab, or closing the browser
  useEffect(() => {
    const handleFlush = () => {
      if (isDirtyRef.current && draftRef.current) {
        flushDraft(draftRef.current, baseRef.current);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') handleFlush();
    };
    window.addEventListener('beforeunload', handleFlush);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', handleFlush);
      document.removeEventListener('visibilitychange', handleVisibility);
      handleFlush();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const calc = useMemo(
    () => (draft ? calculateAnalysis(draft, customColumns) : null),
    [draft, customColumns]
  );

  const staleRows = useMemo(
    () => (draft ? findStaleRows(draft, materials, labour) : []),
    [draft, materials, labour]
  );

  const updateDraft = (
    updater: (prev: RateAnalysisRecord) => RateAnalysisRecord,
    immediate = false
  ) => {
    if (immediate) pendingImmediateRef.current = true;
    editVersionRef.current += 1;
    setDraft((prev) => {
      if (!prev) return prev;
      setIsDirty(true);
      return updater(prev);
    });
  };

  const addMaterialRow = (mat: MaterialRecord) => {
    const wastage = getMaterialDefaultWastage(mat, customColumns) ?? DEFAULT_MATERIAL_WASTAGE_PCT;
    const wastageColId = getAnalysisWastageColId(customColumns);
    const makeColId = getAnalysisMakeColId(customColumns);
    const rowCustomFields: Record<string, string | number> = { [wastageColId]: wastage };
    if (makeColId) rowCustomFields[makeColId] = mat.brand || '';
    const newRow: AnalysisRow = {
      id: generateUid('row'),
      resourceType: 'material',
      linkedLibraryId: mat.id,
      linkedLibraryCode: mat.materialCode,
      description: mat.name,
      specification: mat.specification,
      brand: mat.brand || '',
      unit: mat.unit,
      quantity: 1,
      rate: mat.baseRate,
      libraryRateAtLink: mat.baseRate,
      gstPercent: mat.gstPercent,
      customFields: rowCustomFields,
    };
    updateDraft((prev) => ({ ...prev, rows: [...prev.rows, newRow] }), true);
  };

  const addLabourRow = (lab: LabourRecord) => {
    const newRow: AnalysisRow = {
      id: generateUid('row'),
      resourceType: 'labour',
      linkedLibraryId: lab.id,
      linkedLibraryCode: lab.labourCode,
      description: lab.description,
      specification: `${lab.trade} (${lab.rateBasis})`,
      unit: lab.unit,
      quantity: 1,
      rate: lab.baseRate,
      libraryRateAtLink: lab.baseRate,
      customFields: {},
    };
    updateDraft((prev) => ({ ...prev, rows: [...prev.rows, newRow] }), true);
  };

  const replaceRowWithMaterial = (rowId: string, mat: MaterialRecord) => {
    const wastage = getMaterialDefaultWastage(mat, customColumns) ?? DEFAULT_MATERIAL_WASTAGE_PCT;
    const wastageColId = getAnalysisWastageColId(customColumns);
    const makeColId = getAnalysisMakeColId(customColumns);
    updateDraft(
      (prev) => ({
        ...prev,
        rows: prev.rows.map((r) => {
          if (r.id !== rowId) return r;
          const nextCustomFields: Record<string, string | number> = {
            ...(r.customFields || {}),
            [wastageColId]: wastage,
          };
          if (makeColId) nextCustomFields[makeColId] = mat.brand || '';
          return {
            ...r,
            resourceType: 'material',
            linkedLibraryId: mat.id,
            linkedLibraryCode: mat.materialCode,
            description: mat.name,
            specification: mat.specification,
            brand: mat.brand || '',
            unit: mat.unit,
            rate: mat.baseRate,
            libraryRateAtLink: mat.baseRate,
            gstPercent: mat.gstPercent,
            customFields: nextCustomFields,
          };
        }),
      }),
      true
    );
    pushToast(`Swapped row to "${mat.name}" (${mat.materialCode}).`);
  };

  const replaceRowWithLabour = (rowId: string, lab: LabourRecord) => {
    updateDraft(
      (prev) => ({
        ...prev,
        rows: prev.rows.map((r) =>
          r.id === rowId
            ? {
                ...r,
                resourceType: 'labour',
                linkedLibraryId: lab.id,
                linkedLibraryCode: lab.labourCode,
                description: lab.description,
                specification: `${lab.trade} (${lab.rateBasis})`,
                brand: '',
                unit: lab.unit,
                rate: lab.baseRate,
                libraryRateAtLink: lab.baseRate,
              }
            : r
        ),
      }),
      true
    );
    pushToast(`Swapped row to "${lab.description}" (${lab.labourCode}).`);
  };

  const addManualRow = (type: ResourceType) => {
    const newRow: AnalysisRow = {
      id: generateUid('row'),
      resourceType: type,
      description: '',
      specification: '',
      unit: draft?.unit || 'Sft',
      quantity: 1,
      rate: 0,
      customFields: {},
    };
    updateDraft((prev) => ({ ...prev, rows: [...prev.rows, newRow] }), true);
  };

  const updateRow = (rowId: string, patch: Partial<AnalysisRow>) => {
    updateDraft((prev) => ({
      ...prev,
      rows: prev.rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)),
    }));
  };

  const updateRowCustomField = (rowId: string, colId: string, val: string | number) => {
    updateDraft((prev) => ({
      ...prev,
      rows: prev.rows.map((r) =>
        r.id === rowId
          ? { ...r, customFields: { ...(r.customFields || {}), [colId]: val } }
          : r
      ),
    }));
  };

  const duplicateRow = (rowId: string) => {
    updateDraft((prev) => {
      const idx = prev.rows.findIndex((r) => r.id === rowId);
      if (idx === -1) return prev;
      const copy: AnalysisRow = {
        ...JSON.parse(JSON.stringify(prev.rows[idx])),
        id: generateUid('row'),
      };
      const next = [...prev.rows];
      next.splice(idx + 1, 0, copy);
      return { ...prev, rows: next };
    }, true);
  };

  const deleteRow = (rowId: string) => {
    updateDraft((prev) => ({
      ...prev,
      rows: prev.rows.filter((r) => r.id !== rowId),
    }), true);
  };

  const refreshStaleRow = (rowId: string, latestRate: number) => {
    updateDraft(
      (prev) => ({
        ...prev,
        rows: prev.rows.map((r) =>
          r.id === rowId ? { ...r, rate: latestRate, libraryRateAtLink: latestRate } : r
        ),
      }),
      true
    );
    pushToast('Updated row rate from library.');
  };

  const refreshAllStaleRows = () => {
    const staleMap = new Map(staleRows.map((s) => [s.rowId, s.latestLibraryRate]));
    updateDraft(
      (prev) => ({
        ...prev,
        rows: prev.rows.map((r) =>
          staleMap.has(r.id)
            ? { ...r, rate: staleMap.get(r.id)!, libraryRateAtLink: staleMap.get(r.id)! }
            : r
        ),
      }),
      true
    );
    pushToast(`Refreshed ${staleRows.length} linked rate(s) from library.`);
  };

  const updateMarkup = (id: string, patch: Partial<MarkupRule>) => {
    const isDiscrete = 'enabled' in patch || 'basis' in patch || 'kind' in patch;
    updateDraft(
      (prev) => ({
        ...prev,
        markups: prev.markups.map((m) => (m.id === id ? { ...m, ...patch } : m)),
      }),
      isDiscrete
    );
  };

  const moveMarkup = (index: number, direction: -1 | 1) => {
    updateDraft((prev) => {
      const sorted = [...prev.markups].sort((a, b) => a.order - b.order);
      const targetIdx = index + direction;
      if (targetIdx < 0 || targetIdx >= sorted.length) return prev;
      const tmp = sorted[index];
      sorted[index] = sorted[targetIdx];
      sorted[targetIdx] = tmp;
      return {
        ...prev,
        markups: sorted.map((m, i) => ({ ...m, order: i + 1 })),
      };
    }, true);
  };

  const addMarkupRule = () => {
    updateDraft(
      (prev) => ({
        ...prev,
        markups: [
          ...prev.markups,
          {
            id: generateUid('mk'),
            label: 'Additional Charge',
            kind: 'other',
            enabled: true,
            basis: 'pct_direct_cost',
            value: 0,
            order: prev.markups.length + 1,
          },
        ],
      }),
      true
    );
  };

  const removeMarkupRule = (id: string) => {
    updateDraft(
      (prev) => ({
        ...prev,
        markups: prev.markups
          .filter((m) => m.id !== id)
          .map((m, i) => ({ ...m, order: i + 1 })),
      }),
      true
    );
  };

  const handleRestoreSnapshot = (snap: AnalysisRevisionSnapshot) => {
    updateDraft(
      (prev) => ({
        ...prev,
        specification: snap.specification,
        analysisQuantity: snap.analysisQuantity,
        rows: JSON.parse(JSON.stringify(snap.rows)),
        markups: JSON.parse(JSON.stringify(snap.markups)),
      }),
      true
    );
    pushToast(`Restored values from revision ${snap.revisionNumber} into working draft.`);
  };

  const handleManualSave = async () => {
    if (!draft) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    const saved = await saveAnalysis(draft, false, baseRef.current);
    baseRef.current = JSON.parse(JSON.stringify(saved));
    setDraft(JSON.parse(JSON.stringify(saved)));
    setIsDirty(false);
  };

  if (!draft || !calc) {
    return (
      <div className="mx-auto max-w-xl py-20 text-center">
        <h1 className="text-xl font-semibold text-slate-900">Rate Analysis Builder</h1>
        <p className="mt-2 text-sm text-slate-600">
          Create a new empty rate analysis to start building resource breakdowns from your Material and Labour libraries.
        </p>
        <button
          type="button"
          onClick={createBlankAnalysis}
          className="mt-5 inline-flex items-center gap-2 rounded-md bg-teal-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-teal-800"
        >
          <FilePlus2 className="h-4 w-4" />
          + Create New Rate Analysis
        </button>
      </div>
    );
  }

  const staleMap = new Map(staleRows.map((s) => [s.rowId, s]));
  const orderedMarkups = [...draft.markups].sort((a, b) => a.order - b.order);

  return (
    <div className="mx-auto max-w-[1520px] space-y-5 pb-10">
      {linkedQuotes.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs text-teal-900">
          <Briefcase className="h-3.5 w-3.5 shrink-0 text-teal-700" />
          <span className="font-medium">Linked in Quotes:</span>
          {linkedQuotes.map((q) => (
            <button
              key={q.id}
              type="button"
              onClick={() => setRoute('quotes', q.id)}
              className="rounded border border-teal-300 bg-white px-2 py-0.5 font-mono text-[11px] font-medium text-teal-800 hover:bg-teal-100 whitespace-nowrap"
            >
              {q.quoteId} · {q.boqVersion} ({q.firmName})
              {q.archived ? ' [Archived]' : ''}
            </button>
          ))}
        </div>
      )}
      {/* Top Action Bar */}
      <div className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-4 xl:flex-row xl:items-center">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 whitespace-nowrap">
            Rate Analysis Builder
          </h1>
          <span className="text-slate-300" aria-hidden="true">/</span>
          <select
            aria-label="Switch active rate analysis"
            value={draft.id}
            onChange={(e) => {
              const id = e.target.value;
              setActiveAnalysisId(id);
              window.location.hash = `#/builder/${id}`;
            }}
            className="max-w-xs truncate rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-teal-700 focus:outline-none sm:max-w-sm"
          >
            {analyses.map((a) => (
              <option key={a.id} value={a.id}>
                {a.analysisCode} · {a.itemDescription || 'Untitled'} ({a.revisionNumber})
              </option>
            ))}
          </select>
          <span className="text-xs text-slate-500 whitespace-nowrap">
            {isDirty ? 'Saving changes…' : 'Saved locally'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={createBlankAnalysis}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-2 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            + Create New Rate Analysis
          </button>
          <button
            type="button"
            onClick={handleManualSave}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Save className="h-3.5 w-3.5" />
            Save
          </button>
          <button
            type="button"
            onClick={() => setShowSaveRevModal(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <GitBranch className="h-3.5 w-3.5" />
            Save Revision
          </button>
          <button
            type="button"
            onClick={() => setShowRevisions(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <History className="h-3.5 w-3.5" />
            Revisions ({draft.revisions?.length || 0})
          </button>
          <button
            type="button"
            onClick={() => setShowPdfPreview(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <FileText className="h-3.5 w-3.5" />
            PDF
          </button>
          <button
            type="button"
            onClick={() => {
              exportAnalysisToExcel(draft, customColumns, settings);
              pushToast(`Exported ${draft.analysisCode} workbook (with formulas).`);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={async () => {
              const copy = await duplicateAnalysis(draft.id);
              if (copy) {
                setActiveAnalysisId(copy.id);
                window.location.hash = `#/builder/${copy.id}`;
              }
            }}
            title="Duplicate analysis"
            className="rounded-md border border-slate-300 bg-white p-2 text-slate-600 hover:bg-slate-50"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowDeleteConfirm(true)}
            title="Delete analysis"
            className="rounded-md border border-slate-300 bg-white p-2 text-slate-600 hover:border-red-300 hover:bg-red-50 hover:text-red-700"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Stale Rate Notification Banner */}
      {staleRows.length > 0 && (
        <div className="flex flex-col justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 sm:flex-row sm:items-center">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <span className="font-semibold">
                {staleRows.length} linked resource rate(s) changed in your library.
              </span>{' '}
              This analysis still uses its locked snapshot rates so submitted totals remain unchanged. Review row highlights or refresh explicitly.
            </div>
          </div>
          <button
            type="button"
            onClick={refreshAllStaleRows}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-amber-500 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh All Linked Rates
          </button>
        </div>
      )}

      {/* Negative Input Warning */}
      {calc.hasNegativeWarning && (
        <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          One or more quantities, rates, or analysis quantity values are negative or zero. Review highlighted figures before finalizing.
        </div>
      )}

      {/* Header Metadata Form */}
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Rate Analysis ID
            </label>
            <input
              type="text"
              value={draft.analysisCode}
              onChange={(e) => updateDraft((p) => ({ ...p, analysisCode: e.target.value }))}
              className="w-full rounded-md border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-teal-700 focus:bg-white focus:outline-none"
            />
          </div>
          <div className="md:col-span-6">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Item Description *
            </label>
            <input
              type="text"
              value={draft.itemDescription}
              onChange={(e) => updateDraft((p) => ({ ...p, itemDescription: e.target.value }))}
              placeholder="e.g. 75mm Thick Full Height Drywall Partition with Single Layer 12.5mm Gypsum Board"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-medium text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Revision
            </label>
            <input
              type="text"
              value={draft.revisionNumber}
              onChange={(e) => updateDraft((p) => ({ ...p, revisionNumber: e.target.value }))}
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Status
            </label>
            <select
              value={draft.status}
              onChange={(e) =>
                updateDraft((p) => ({ ...p, status: e.target.value as AnalysisStatus }))
              }
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            >
              <option value="Draft">Draft</option>
              <option value="Completed">Completed</option>
              <option value="Archived">Archived</option>
            </select>
          </div>

          <div className="md:col-span-12">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Detailed Specification
            </label>
            <textarea
              rows={2}
              value={draft.specification}
              onChange={(e) => updateDraft((p) => ({ ...p, specification: e.target.value }))}
              placeholder="Complete work specification, materials grade, standards, and inclusions/exclusions…"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>

          <div className="md:col-span-3">
            <label className="mb-1 block text-xs font-medium text-slate-600">Project Name</label>
            <input
              type="text"
              value={draft.projectName}
              onChange={(e) => updateDraft((p) => ({ ...p, projectName: e.target.value }))}
              placeholder="e.g. Commercial HQ Level 4"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">Location</label>
            <input
              type="text"
              value={draft.projectLocation}
              onChange={(e) => updateDraft((p) => ({ ...p, projectLocation: e.target.value }))}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div className="md:col-span-1">
            <label className="mb-1 block text-xs font-medium text-slate-600">Unit</label>
            <input
              list="ra-units"
              value={draft.unit}
              onChange={(e) => updateDraft((p) => ({ ...p, unit: e.target.value }))}
              className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
            <datalist id="ra-units">
              {STANDARD_UNITS.map((u) => (
                <option key={u} value={u} />
              ))}
            </datalist>
          </div>
          <div className="md:col-span-2">
            <label
              className="mb-1 block text-xs font-medium text-slate-600"
              title="Quantity of finished work represented by this analysis (defaults to 1)"
            >
              Analysis Qty (Finished)
            </label>
            <input
              type="number"
              step="any"
              min="0.001"
              value={draft.analysisQuantity}
              onChange={(e) =>
                updateDraft((p) => ({
                  ...p,
                  analysisQuantity: Math.max(0, parseFloat(e.target.value) || 0),
                }))
              }
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">Analysis Date</label>
            <input
              type="date"
              value={draft.analysisDate}
              onChange={(e) => updateDraft((p) => ({ ...p, analysisDate: e.target.value }))}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">Prepared By</label>
            <input
              type="text"
              value={draft.preparedBy}
              onChange={(e) => updateDraft((p) => ({ ...p, preparedBy: e.target.value }))}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* Resource Breakdown Table */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-col justify-between gap-3 border-b border-slate-200 px-5 py-3.5 lg:flex-row lg:items-center">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Cost Breakdown ({draft.rows.length} row{draft.rows.length === 1 ? '' : 's'})
            </h2>
            <p className="text-[11px] text-slate-500">
              Resource quantities are per <strong>{calc.analysisQuantity} {draft.unit}</strong> of finished work. Applied rates are snapshotted.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPickerType('material')}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Select Material
            </button>
            <button
              type="button"
              onClick={() => setPickerType('labour')}
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Select Labour
            </button>
            <button
              type="button"
              onClick={() => setAddNewType('material')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              + New Material
            </button>
            <button
              type="button"
              onClick={() => setAddNewType('labour')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              + New Labour
            </button>
            <button
              type="button"
              onClick={() => addManualRow('equipment')}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              + Equipment
            </button>
            <button
              type="button"
              onClick={() => addManualRow('other')}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              + Other
            </button>
            <button
              type="button"
              onClick={() => setShowCols(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Columns3 className="h-3.5 w-3.5" />
              Columns ({analysisCols.length})
            </button>
          </div>
        </div>

        {draft.rows.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-800">This rate analysis is empty.</p>
            <p className="mt-1 text-xs text-slate-500">
              Select existing materials or labour from your libraries, or add new items directly to build the cost breakdown.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="w-10 px-3 py-2.5 text-center font-semibold">#</th>
                    <th className="w-28 px-2 py-2.5 font-semibold">Type</th>
                    <th className="min-w-[230px] px-2 py-2.5 font-semibold">Item / Description</th>
                    <th className="min-w-[170px] px-2 py-2.5 font-semibold">Specification</th>
                    <th className="min-w-[120px] px-2 py-2.5 font-semibold">Make / Brand</th>
                    <th className="w-20 px-2 py-2.5 font-semibold">Unit</th>
                    <th className="w-28 px-2 py-2.5 text-right font-semibold">Qty</th>
                    <th className="w-28 px-2 py-2.5 text-right font-semibold">
                      Rate ({settings.currencySymbol})
                    </th>
                    {analysisCols.map((col) => (
                      <th key={col.id} className="w-28 px-2 py-2.5 font-semibold" title={getCalcRuleLabel(col.calcRule)}>
                        <div>{col.name}</div>
                        {col.calcRule && col.calcRule !== 'informational' && (
                          <div className="text-[10px] font-normal text-teal-700">Affects total</div>
                        )}
                      </th>
                    ))}
                    <th className="w-32 px-3 py-2.5 text-right font-semibold">
                      Amount ({settings.currencySymbol})
                    </th>
                    <th className="w-28 px-2 py-2.5 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {calc.calculatedRows.map((cr, idx) => {
                    const stale = staleMap.get(cr.row.id);
                    return (
                      <tr
                        key={cr.row.id}
                        className={stale ? 'bg-amber-50/40' : 'hover:bg-slate-50/70'}
                      >
                        <td className="px-3 py-2 text-center font-mono text-[11px] text-slate-500">
                          {idx + 1}
                        </td>
                        <td className="px-2 py-2">
                          <select
                            value={cr.row.resourceType}
                            onChange={(e) =>
                              updateRow(cr.row.id, {
                                resourceType: e.target.value as ResourceType,
                              })
                            }
                            className="w-full rounded border border-slate-200 bg-white px-1.5 py-1.5 text-[11px] text-slate-800 focus:border-teal-700 focus:outline-none"
                          >
                            <option value="material">Material</option>
                            <option value="labour">Labour</option>
                            <option value="equipment">Equipment</option>
                            <option value="other">Other</option>
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            value={cr.row.description}
                            onChange={(e) =>
                              updateRow(cr.row.id, { description: e.target.value })
                            }
                            placeholder="Resource name"
                            className="w-full rounded border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-900 focus:border-teal-700 focus:outline-none"
                          />
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px]">
                            {cr.row.linkedLibraryCode && (
                              <span className="font-mono text-slate-400">
                                Linked: {cr.row.linkedLibraryCode}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setSwapTarget({
                                  rowId: cr.row.id,
                                  type: cr.row.resourceType === 'labour' ? 'labour' : 'material',
                                  currentLinkedId: cr.row.linkedLibraryId,
                                  description: cr.row.description || `Row ${idx + 1}`,
                                })
                              }
                              className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"
                            >
                              <ArrowLeftRight className="h-2.5 w-2.5" />
                              {cr.row.linkedLibraryId ? 'Swap' : 'Link'} {cr.row.resourceType === 'labour' ? 'labour' : 'material'}
                            </button>
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            value={cr.row.specification}
                            onChange={(e) =>
                              updateRow(cr.row.id, { specification: e.target.value })
                            }
                            placeholder="Spec"
                            className="w-full rounded border border-slate-200 bg-white px-2 py-1.5 text-[11px] text-slate-700 focus:border-teal-700 focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            value={cr.row.brand || ''}
                            onChange={(e) =>
                              updateRow(cr.row.id, { brand: e.target.value })
                            }
                            placeholder={cr.row.resourceType === 'material' ? 'Make' : '—'}
                            className="w-full rounded border border-slate-200 bg-white px-2 py-1.5 text-[11px] text-slate-700 focus:border-teal-700 focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            value={cr.row.unit}
                            onChange={(e) => updateRow(cr.row.id, { unit: e.target.value })}
                            className="w-full rounded border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 focus:border-teal-700 focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <DecimalQtyInput
                            value={cr.row.quantity}
                            ariaLabel={`Quantity for ${cr.row.description || `row ${idx + 1}`}`}
                            onChange={(quantity) => updateRow(cr.row.id, { quantity })}
                            className={`w-full rounded border px-2 py-1.5 text-right font-mono text-xs tabular-nums focus:border-teal-700 focus:outline-none ${
                              cr.row.quantity < 0
                                ? 'border-red-400 bg-red-50 text-red-700'
                                : 'border-slate-200 bg-white text-slate-900'
                            }`}
                          />
                          {Math.abs(cr.effectiveQuantity - cr.row.quantity) > 0.0001 && (
                            <div className="mt-0.5 text-right font-mono text-[10px] text-teal-700">
                              Eff: {formatNumber(cr.effectiveQuantity, settings.decimalPrecision)}
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="any"
                            value={cr.row.rate}
                            onChange={(e) =>
                              updateRow(cr.row.id, {
                                rate: parseFloat(e.target.value) || 0,
                              })
                            }
                            className={`w-full rounded border px-2 py-1.5 text-right font-mono text-xs tabular-nums focus:border-teal-700 focus:outline-none ${
                              cr.row.rate < 0
                                ? 'border-red-400 bg-red-50 text-red-700'
                                : 'border-slate-200 bg-white text-slate-900'
                            }`}
                          />
                          {stale && (
                            <button
                              type="button"
                              onClick={() =>
                                refreshStaleRow(cr.row.id, stale.latestLibraryRate)
                              }
                              className="mt-0.5 inline-flex w-full items-center justify-end gap-1 text-[10px] font-medium text-amber-800 hover:underline"
                            >
                              <RefreshCw className="h-2.5 w-2.5" />
                              Lib: {formatNumber(stale.latestLibraryRate, settings.decimalPrecision)}
                            </button>
                          )}
                        </td>
                        {analysisCols.map((col) => (
                          <td key={col.id} className="px-2 py-2">
                            {col.dataType === 'dropdown' ? (
                              <select
                                value={String(cr.row.customFields?.[col.id] ?? '')}
                                onChange={(e) =>
                                  updateRowCustomField(cr.row.id, col.id, e.target.value)
                                }
                                className="w-full rounded border border-slate-200 bg-white px-1.5 py-1.5 text-[11px]"
                              >
                                <option value="">—</option>
                                {(col.dropdownOptions || []).map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type={
                                  col.dataType === 'number' ||
                                  col.dataType === 'currency' ||
                                  col.dataType === 'percentage'
                                    ? 'number'
                                    : col.dataType === 'date'
                                      ? 'date'
                                      : 'text'
                                }
                                step="any"
                                value={cr.row.customFields?.[col.id] ?? ''}
                                onChange={(e) =>
                                  updateRowCustomField(
                                    cr.row.id,
                                    col.id,
                                    col.dataType === 'number' ||
                                      col.dataType === 'currency' ||
                                      col.dataType === 'percentage'
                                      ? e.target.value === ''
                                        ? ''
                                        : parseFloat(e.target.value)
                                      : e.target.value
                                  )
                                }
                                className={`w-full rounded border border-slate-200 bg-white px-2 py-1.5 text-xs ${
                                  col.dataType === 'number' ||
                                  col.dataType === 'currency' ||
                                  col.dataType === 'percentage'
                                    ? 'text-right font-mono tabular-nums'
                                    : ''
                                }`}
                              />
                            )}
                          </td>
                        ))}
                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {formatNumber(cr.rowTotal, settings.decimalPrecision)}
                          {Math.abs(cr.customAdjustment) > 0.0001 && (
                            <div className="text-[10px] font-normal text-teal-700">
                              Adj {cr.customAdjustment >= 0 ? '+' : ''}
                              {formatNumber(cr.customAdjustment, settings.decimalPrecision)}
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              setSwapTarget({
                                rowId: cr.row.id,
                                type: cr.row.resourceType === 'labour' ? 'labour' : 'material',
                                currentLinkedId: cr.row.linkedLibraryId,
                                description: cr.row.description || `Row ${idx + 1}`,
                              })
                            }
                            title={`Swap ${cr.row.resourceType === 'labour' ? 'labour' : 'material'} from library`}
                            className="rounded p-1 text-slate-500 hover:bg-teal-50 hover:text-teal-700"
                          >
                            <ArrowLeftRight className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => duplicateRow(cr.row.id)}
                            title="Duplicate row"
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteRow(cr.row.id)}
                            title="Delete row"
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card Layout */}
            <div className="divide-y divide-slate-200 md:hidden">
              {calc.calculatedRows.map((cr, idx) => {
                const stale = staleMap.get(cr.row.id);
                return (
                  <div key={cr.row.id} className={`space-y-3 p-4 ${stale ? 'bg-amber-50/40' : ''}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-500">
                        #{idx + 1} · {cr.row.resourceType.toUpperCase()}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setSwapTarget({
                              rowId: cr.row.id,
                              type: cr.row.resourceType === 'labour' ? 'labour' : 'material',
                              currentLinkedId: cr.row.linkedLibraryId,
                              description: cr.row.description || `Row ${idx + 1}`,
                            })
                          }
                          title={`Swap ${cr.row.resourceType === 'labour' ? 'labour' : 'material'}`}
                          className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50 px-2 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-100"
                        >
                          <ArrowLeftRight className="h-3 w-3" />
                          Swap
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicateRow(cr.row.id)}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteRow(cr.row.id)}
                          className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      value={cr.row.description}
                      onChange={(e) => updateRow(cr.row.id, { description: e.target.value })}
                      className="w-full rounded border border-slate-300 px-2.5 py-2 text-xs font-medium"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-slate-500">Spec</label>
                        <input
                          type="text"
                          value={cr.row.specification}
                          onChange={(e) => updateRow(cr.row.id, { specification: e.target.value })}
                          placeholder="Spec"
                          className="w-full rounded border border-slate-300 px-2 py-1.5 text-[11px]"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-500">Make / Brand</label>
                        <input
                          type="text"
                          value={cr.row.brand || ''}
                          onChange={(e) => updateRow(cr.row.id, { brand: e.target.value })}
                          placeholder={cr.row.resourceType === 'material' ? 'Make' : '—'}
                          className="w-full rounded border border-slate-300 px-2 py-1.5 text-[11px]"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="text-[10px] text-slate-500">Unit</label>
                        <input
                          type="text"
                          value={cr.row.unit}
                          onChange={(e) => updateRow(cr.row.id, { unit: e.target.value })}
                          className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-500">Qty</label>
                        <DecimalQtyInput
                          value={cr.row.quantity}
                          ariaLabel={`Quantity for ${cr.row.description || `row ${idx + 1}`}`}
                          onChange={(quantity) => updateRow(cr.row.id, { quantity })}
                          className={`w-full rounded border px-2 py-1.5 text-right font-mono text-xs tabular-nums focus:border-teal-700 focus:outline-none ${
                            cr.row.quantity < 0
                              ? 'border-red-400 bg-red-50 text-red-700'
                              : 'border-slate-300 bg-white text-slate-900'
                          }`}
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-500">Rate</label>
                        <input
                          type="number"
                          step="any"
                          value={cr.row.rate}
                          onChange={(e) =>
                            updateRow(cr.row.id, { rate: parseFloat(e.target.value) || 0 })
                          }
                          className="w-full rounded border border-slate-300 px-2 py-1.5 text-right font-mono text-xs tabular-nums"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      {stale ? (
                        <button
                          type="button"
                          onClick={() => refreshStaleRow(cr.row.id, stale.latestLibraryRate)}
                          className="inline-flex items-center gap-1 font-medium text-amber-800"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Refresh to {formatCurrency(stale.latestLibraryRate, settings)}
                        </button>
                      ) : (
                        <span className="text-slate-400">Row Total</span>
                      )}
                      <span className="font-mono font-semibold tabular-nums text-slate-900">
                        {formatCurrency(cr.rowTotal, settings)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Markups & Summary Grid */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Explicit Markup Waterfall */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 xl:col-span-7">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Overheads, Profit, Taxes & Adjustments
              </h2>
              <p className="text-[11px] text-slate-500">
                Calculated strictly in top-to-bottom order to prevent double counting.
              </p>
            </div>
            <button
              type="button"
              onClick={addMarkupRule}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Charge
            </button>
          </div>

          <div className="space-y-2.5">
            {orderedMarkups.map((rule, idx) => {
              const cm = calc.calculatedMarkups.find((m) => m.rule.id === rule.id);
              return (
                <div
                  key={rule.id}
                  className={`grid grid-cols-1 items-center gap-2 rounded-md border px-3 py-2.5 text-xs sm:grid-cols-12 ${
                    rule.enabled
                      ? 'border-slate-200 bg-white'
                      : 'border-slate-100 bg-slate-50/70 opacity-75'
                  }`}
                >
                  <div className="flex items-center gap-2 sm:col-span-4">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={(e) =>
                        updateMarkup(rule.id, { enabled: e.target.checked })
                      }
                      className="h-3.5 w-3.5 accent-teal-700"
                    />
                    <input
                      type="text"
                      value={rule.label}
                      onChange={(e) => updateMarkup(rule.id, { label: e.target.value })}
                      className="w-full rounded border border-transparent px-1 py-0.5 font-medium text-slate-900 hover:border-slate-200 focus:border-teal-700 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <select
                      value={rule.basis}
                      onChange={(e) =>
                        updateMarkup(rule.id, { basis: e.target.value as MarkupBasis })
                      }
                      className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 focus:border-teal-700 focus:outline-none"
                    >
                      <option value="pct_direct_cost">% of Direct Cost</option>
                      <option value="pct_running_total">% of Preceding Total</option>
                      <option value="pct_material">% of Material Subtotal</option>
                      <option value="pct_labour">% of Labour Subtotal</option>
                      <option value="pct_equipment">% of Equipment Subtotal</option>
                      <option value="pct_other">% of Other Subtotal</option>
                      <option value="fixed">Fixed Amount</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-1 sm:col-span-2">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={rule.value}
                      onChange={(e) =>
                        updateMarkup(rule.id, {
                          value: Math.max(0, parseFloat(e.target.value) || 0),
                        })
                      }
                      className="w-full rounded border border-slate-200 px-2 py-1 text-right font-mono text-xs tabular-nums focus:border-teal-700 focus:outline-none"
                    />
                    <span className="text-[11px] text-slate-500">
                      {rule.basis === 'fixed' ? settings.currencySymbol : '%'}
                    </span>
                  </div>
                  <div className="text-right font-mono font-medium tabular-nums text-slate-900 sm:col-span-2">
                    {rule.enabled ? formatCurrency(cm?.calculatedAmount ?? 0, settings) : '—'}
                  </div>
                  <div className="flex items-center justify-end gap-0.5 sm:col-span-1">
                    <button
                      type="button"
                      onClick={() => moveMarkup(idx, -1)}
                      disabled={idx === 0}
                      className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-30"
                      title="Move up"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveMarkup(idx, 1)}
                      disabled={idx === orderedMarkups.length - 1}
                      className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-30"
                      title="Move down"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeMarkupRule(rule.id)}
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                      title="Remove rule"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-4 border-t border-slate-100 pt-3">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Analysis Remarks / Notes
            </label>
            <textarea
              rows={2}
              value={draft.remarks}
              onChange={(e) => updateDraft((p) => ({ ...p, remarks: e.target.value }))}
              placeholder="Assumptions, brand exclusions, lead time, or site access notes…"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
        </section>

        {/* Cost Summary Card */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 xl:col-span-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Cost Summary</h2>
          <div className="divide-y divide-slate-100 text-xs">
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-600">Material Cost</span>
              <span className="font-mono font-medium tabular-nums text-slate-900">
                {formatCurrency(calc.materialSubtotal, settings)}
              </span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-600">Labour Cost</span>
              <span className="font-mono font-medium tabular-nums text-slate-900">
                {formatCurrency(calc.labourSubtotal, settings)}
              </span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-600">Equipment Cost</span>
              <span className="font-mono font-medium tabular-nums text-slate-900">
                {formatCurrency(calc.equipmentSubtotal, settings)}
              </span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-600">Other Direct Costs</span>
              <span className="font-mono font-medium tabular-nums text-slate-900">
                {formatCurrency(calc.otherSubtotal, settings)}
              </span>
            </div>
            <div className="flex items-center justify-between bg-slate-50 px-2.5 py-2.5 font-semibold text-slate-900">
              <span>Direct Cost (Prime Cost)</span>
              <span className="font-mono tabular-nums">
                {formatCurrency(calc.directCost, settings)}
              </span>
            </div>

            {calc.calculatedMarkups
              .filter((m) => m.rule.enabled)
              .map((m) => (
                <div key={m.rule.id} className="flex items-center justify-between py-2">
                  <div className="min-w-0 pr-2">
                    <span className="text-slate-700">{m.rule.label}</span>
                    <span className="ml-1.5 text-[10px] text-slate-400">
                      {m.rule.basis === 'fixed'
                        ? 'Fixed'
                        : `${m.rule.value}% · ${getBasisLabel(m.rule.basis)}`}
                    </span>
                  </div>
                  <span className="font-mono font-medium tabular-nums text-slate-900 shrink-0">
                    {formatCurrency(m.calculatedAmount, settings)}
                  </span>
                </div>
              ))}

            <div className="flex items-center justify-between py-2.5 font-semibold text-slate-900">
              <span>
                Grand Total ({formatNumber(calc.analysisQuantity, 2)} {draft.unit})
              </span>
              <span className="font-mono text-sm tabular-nums">
                {formatCurrency(calc.grandTotal, settings)}
              </span>
            </div>
          </div>

          <div className="mt-4 rounded-md border border-teal-200 bg-teal-50 px-4 py-4">
            <div className="text-xs font-medium text-teal-900">
              Final Rate per Unit of Finished Work
            </div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-teal-900">
              {formatCurrency(calc.finalUnitRate, settings)}
              <span className="ml-1.5 text-sm font-normal text-teal-700">/ {draft.unit}</span>
            </div>
            <div className="mt-1 text-[11px] text-teal-800/80">
              Grand Total ÷ Analysis Quantity ({formatNumber(calc.analysisQuantity, 2)} {draft.unit})
            </div>
          </div>
        </section>
      </div>

      {/* Modals */}
      <ResourcePickerModal
        open={pickerType !== null || swapTarget !== null}
        onClose={() => {
          setPickerType(null);
          setSwapTarget(null);
        }}
        type={swapTarget?.type || pickerType || 'material'}
        titleOverride={
          swapTarget
            ? `Swap ${swapTarget.type === 'labour' ? 'Labour' : 'Material'} in Line`
            : undefined
        }
        subtitleOverride={
          swapTarget
            ? `Replacing "${swapTarget.description}". Quantity and row position are preserved; price, spec, make, unit, and wastage update from the selected item.`
            : undefined
        }
        actionLabel={swapTarget ? 'Swap' : 'Select'}
        currentLinkedId={swapTarget?.currentLinkedId}
        onSelectMaterial={(mat) => {
          if (swapTarget) replaceRowWithMaterial(swapTarget.rowId, mat);
          else addMaterialRow(mat);
          setSwapTarget(null);
        }}
        onSelectLabour={(lab) => {
          if (swapTarget) replaceRowWithLabour(swapTarget.rowId, lab);
          else addLabourRow(lab);
          setSwapTarget(null);
        }}
        onCreateNew={() => {
          const t = swapTarget?.type || pickerType || 'material';
          setAddNewType(t);
        }}
      />

      <MaterialFormModal
        open={addNewType === 'material'}
        onClose={() => {
          setAddNewType(null);
          setSwapTarget(null);
        }}
        onSaved={(saved) => {
          if (swapTarget) replaceRowWithMaterial(swapTarget.rowId, saved);
          else addMaterialRow(saved);
          setSwapTarget(null);
        }}
        onSelectExisting={(existing) => {
          if (swapTarget) replaceRowWithMaterial(swapTarget.rowId, existing);
          else addMaterialRow(existing);
          setSwapTarget(null);
        }}
      />

      <LabourFormModal
        open={addNewType === 'labour'}
        onClose={() => {
          setAddNewType(null);
          setSwapTarget(null);
        }}
        onSaved={(saved) => {
          if (swapTarget) replaceRowWithLabour(swapTarget.rowId, saved);
          else addLabourRow(saved);
          setSwapTarget(null);
        }}
        onSelectExisting={(existing) => {
          if (swapTarget) replaceRowWithLabour(swapTarget.rowId, existing);
          else addLabourRow(existing);
          setSwapTarget(null);
        }}
      />

      <CustomColumnManager open={showCols} onClose={() => setShowCols(false)} scope="analysis" />

      <AnalysisRevisionsModal
        open={showRevisions}
        onClose={() => setShowRevisions(false)}
        analysis={draft}
        currentUnitRate={calc.finalUnitRate}
        currentMaterial={calc.materialSubtotal}
        currentLabour={calc.labourSubtotal}
        onRestoreSnapshot={handleRestoreSnapshot}
      />

      <PdfPreviewModal
        open={showPdfPreview}
        onClose={() => setShowPdfPreview(false)}
        analysis={draft}
      />

      <Modal
        open={showSaveRevModal}
        onClose={() => setShowSaveRevModal(false)}
        title={`Save Revision Snapshot (${draft.revisionNumber})`}
        subtitle="Archives the current rates and totals permanently before advancing the working copy revision number."
        maxWidth="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setShowSaveRevModal(false)}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={async () => {
                if (isDirty) await saveAnalysis(draft, true);
                const updated = await saveAnalysisRevision(draft.id, revNote);
                if (updated) {
                  setDraft(JSON.parse(JSON.stringify(updated)));
                  setIsDirty(false);
                }
                setRevNote('');
                setShowSaveRevModal(false);
              }}
              className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800"
            >
              Archive Snapshot
            </button>
          </>
        }
      >
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Revision Note / Reason
          </label>
          <input
            type="text"
            autoFocus
            value={revNote}
            onChange={(e) => setRevNote(e.target.value)}
            placeholder="e.g. Tender submission rev / Updated marble supplier quote"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
          />
        </div>
      </Modal>

      <ConfirmDialog
        open={showDeleteConfirm}
        onCancel={() => setShowDeleteConfirm(false)}
        onConfirm={async () => {
          await deleteAnalysis(draft.id);
          setShowDeleteConfirm(false);
        }}
        title="Delete Rate Analysis?"
        message={`Delete "${draft.itemDescription || draft.analysisCode}" permanently? Materials and labour records referenced in this analysis will remain untouched in your libraries.`}
        confirmLabel="Delete Analysis"
      />
    </div>
  );
};
