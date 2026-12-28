import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Calculator,
  CopyPlus,
  ExternalLink,
  FileText,
  GitBranch,
  Link2,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CustomColumnDefinition,
  QuoteBoqType,
  QuoteCustomFieldValue,
  QuoteRecord,
  QuoteStatus,
} from '../../types';
import { useApp } from '../../context/AppContext';
import {
  calculateQuoteTotals,
  DEFAULT_QUOTE_GST_RATE,
  formatInr,
  generateNextQuoteId,
  getQuoteRevisionHistory,
  QUOTE_BOQ_TYPES,
  QUOTE_STATUSES,
} from '../../utils/quoteCalculations';
import { calculateAnalysis } from '../../utils/calculations';
import {
  formatDateTimeShort,
  generateUid,
  nowIso,
  todayIsoDate,
} from '../../utils/formatters';
import { exportQuotePdf } from '../../services/quotePdfService';
import { ConfirmDialog } from './ConfirmDialog';
import { Modal } from './Modal';

interface QuoteDetailViewProps {
  existingQuote: QuoteRecord | null; // null = creating new quote
  onBack: () => void;
  onSelectQuote: (id: string) => void;
  onOpenCustomColumns: () => void;
}

const STATUS_BADGE: Record<QuoteStatus, string> = {
  Won: 'bg-teal-50 text-teal-800 border-teal-200',
  'BOQ Pending': 'bg-amber-50 text-amber-800 border-amber-200',
  'Under Negotiation': 'bg-blue-50 text-blue-800 border-blue-200',
  Dropped: 'bg-red-50 text-red-800 border-red-200',
};

function makeBlankQuote(existingQuoteIds: string[], defaultGst: number): QuoteRecord {
  const id = generateUid('qt');
  const now = nowIso();
  return {
    id,
    quoteId: generateNextQuoteId(existingQuoteIds),
    firmName: '',
    projectName: '',
    boqVersion: 'V1',
    revisionGroupId: id,
    dateSubmitted: todayIsoDate(),
    dateDrawingReceived: '',
    status: 'BOQ Pending',
    boqType: 'Pakka',
    boqValue: 0,
    designFee: 0,
    pmcFee: 0,
    gstRate: defaultGst,
    gstAmount: 0,
    totalValue: 0,
    remarks: '',
    archived: false,
    linkedAnalysisIds: [],
    customFields: {},
    createdAt: now,
    updatedAt: now,
  };
}

export const QuoteDetailView: React.FC<QuoteDetailViewProps> = ({
  existingQuote,
  onBack,
  onSelectQuote,
  onOpenCustomColumns,
}) => {
  const {
    quotes,
    analyses,
    customColumns,
    settings,
    saveQuote,
    duplicateQuoteAsRevision,
    bulkArchiveQuotes,
    deleteQuote,
    setRoute,
    pushToast,
  } = useApp();

  const quoteCustomCols = useMemo(
    () => customColumns.filter((c) => c.scope === 'quote'),
    [customColumns]
  );

  const isNew = !existingQuote;
  const [draft, setDraft] = useState<QuoteRecord>(() =>
    existingQuote
      ? JSON.parse(JSON.stringify(existingQuote))
      : makeBlankQuote(
          quotes.map((q) => q.quoteId),
          settings.defaultQuoteGstRate ?? DEFAULT_QUOTE_GST_RATE
        )
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [confirmPopulate, setConfirmPopulate] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);

  const totals = useMemo(
    () =>
      calculateQuoteTotals({
        boqValue: draft.boqValue,
        designFee: draft.designFee,
        pmcFee: draft.pmcFee,
        gstRate: draft.gstRate,
      }),
    [draft.boqValue, draft.designFee, draft.pmcFee, draft.gstRate]
  );

  const linkedAnalyses = useMemo(() => {
    const idSet = new Set(draft.linkedAnalysisIds || []);
    return analyses.filter((a) => idSet.has(a.id));
  }, [analyses, draft.linkedAnalysisIds]);

  const linkedTotal = useMemo(() => {
    return (
      Math.round(
        linkedAnalyses.reduce((sum, ra) => {
          const calc = calculateAnalysis(ra, customColumns);
          return sum + (Number.isFinite(calc.grandTotal) ? calc.grandTotal : 0);
        }, 0) * 100
      ) / 100
    );
  }, [linkedAnalyses, customColumns]);

  const revisionHistory = useMemo(
    () => (existingQuote ? getQuoteRevisionHistory(quotes, existingQuote) : []),
    [quotes, existingQuote]
  );

  const knownFirms = useMemo(
    () =>
      Array.from(new Set(quotes.map((q) => q.firmName.trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b)
      ),
    [quotes]
  );

  const filteredPickerAnalyses = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    const linkedSet = new Set(draft.linkedAnalysisIds || []);
    return analyses.filter((a) => {
      if (linkedSet.has(a.id)) return false;
      if (!q) return true;
      return `${a.analysisCode} ${a.itemDescription} ${a.projectName}`.toLowerCase().includes(q);
    });
  }, [analyses, pickerSearch, draft.linkedAnalysisIds]);

  const updateField = <K extends keyof QuoteRecord>(key: K, value: QuoteRecord[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    if (errors[key as string]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key as string];
        return next;
      });
    }
  };

  const updateCustomField = (colId: string, value: QuoteCustomFieldValue) => {
    setDraft((prev) => ({
      ...prev,
      customFields: { ...(prev.customFields || {}), [colId]: value },
    }));
  };

  const validate = (): boolean => {
    const next: Record<string, string> = {};
    if (!draft.quoteId.trim()) next.quoteId = 'Quote ID is required.';
    else {
      const clash = quotes.find(
        (q) =>
          q.id !== draft.id &&
          q.quoteId.trim().toLowerCase() === draft.quoteId.trim().toLowerCase()
      );
      if (clash) next.quoteId = `Quote ID "${draft.quoteId}" already exists.`;
    }
    if (!draft.firmName.trim()) next.firmName = 'Firm / Client Name is required.';
    if (!draft.projectName.trim()) next.projectName = 'Project Name is required.';
    if (!draft.boqVersion.trim()) next.boqVersion = 'BOQ Version is required (e.g. V1).';
    if (draft.gstRate < 0 || draft.gstRate > 100) next.gstRate = 'GST Rate must be between 0% and 100%.';
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!validate()) {
      pushToast('Please fix the highlighted validation errors before saving.', 'warning');
      return;
    }
    setIsSaving(true);
    try {
      const saved = await saveQuote(
        {
          ...draft,
          quoteId: draft.quoteId.trim(),
          firmName: draft.firmName.trim(),
          projectName: draft.projectName.trim(),
          boqVersion: draft.boqVersion.trim(),
          boqValue: totals.boqValue,
          designFee: totals.designFee,
          pmcFee: totals.pmcFee,
          gstRate: totals.gstRate,
          gstAmount: totals.gstAmount,
          totalValue: totals.totalValue,
        },
        false,
        existingQuote
      );
      onSelectQuote(saved.id);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDuplicateRevision = async () => {
    if (!existingQuote) return;
    const rev = await duplicateQuoteAsRevision(existingQuote.id);
    if (rev) {
      onSelectQuote(rev.id);
    }
  };

  const renderCustomFieldInput = (col: CustomColumnDefinition) => {
    const raw = draft.customFields?.[col.id];
    if (col.dataType === 'checkbox') {
      return (
        <label className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800">
          <input
            type="checkbox"
            checked={Boolean(raw)}
            onChange={(e) => updateCustomField(col.id, e.target.checked)}
            className="h-4 w-4 accent-teal-700"
          />
          <span>{raw ? 'Yes' : 'No'}</span>
        </label>
      );
    }
    if (col.dataType === 'dropdown') {
      return (
        <select
          value={String(raw ?? '')}
          onChange={(e) => updateCustomField(col.id, e.target.value)}
          className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
        >
          <option value="">— Select —</option>
          {(col.dropdownOptions || []).map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      );
    }
    if (col.dataType === 'date') {
      return (
        <input
          type="date"
          value={String(raw ?? '')}
          onChange={(e) => updateCustomField(col.id, e.target.value)}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
        />
      );
    }
    if (col.dataType === 'number' || col.dataType === 'currency' || col.dataType === 'percentage') {
      return (
        <input
          type="number"
          step="any"
          value={raw === undefined || raw === '' ? '' : String(raw)}
          onChange={(e) => {
            const v = e.target.value;
            updateCustomField(col.id, v === '' ? '' : Number(v));
          }}
          placeholder={col.dataType === 'currency' ? 'INR amount' : col.dataType === 'percentage' ? '%' : '0'}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums focus:border-teal-700 focus:outline-none"
        />
      );
    }
    return (
      <input
        type="text"
        value={String(raw ?? '')}
        onChange={(e) => updateCustomField(col.id, e.target.value)}
        className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
      />
    );
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-5 pb-12">
      {/* Top Action Bar */}
      <div className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Quote Tracking
          </button>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              {isNew ? 'New Quote Record' : `${draft.quoteId} · ${draft.boqVersion}`}
            </h1>
            <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${STATUS_BADGE[draft.status]}`}>
              {draft.status}
            </span>
            {draft.archived && (
              <span className="rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                Archived
              </span>
            )}
          </div>
          {!isNew && (
            <p className="text-[11px] text-slate-500">
              Created {formatDateTimeShort(draft.createdAt)} · Last updated{' '}
              {formatDateTimeShort(draft.updatedAt)}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isNew && (
            <>
              <button
                type="button"
                onClick={handleDuplicateRevision}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                title="Creates a linked new BOQ version while preserving this original quote"
              >
                <CopyPlus className="h-3.5 w-3.5 text-teal-700" />
                New Revision
              </button>
              <button
                type="button"
                onClick={() =>
                  exportQuotePdf(draft, linkedAnalyses, customColumns, settings, 'summary')
                }
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <FileText className="h-3.5 w-3.5" />
                PDF Summary
              </button>
              <button
                type="button"
                onClick={() =>
                  exportQuotePdf(draft, linkedAnalyses, customColumns, settings, 'detail')
                }
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <FileText className="h-3.5 w-3.5 text-teal-700" />
                PDF Detail
              </button>
              <button
                type="button"
                onClick={() => setConfirmArchive(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {draft.archived ? (
                  <>
                    <ArchiveRestore className="h-3.5 w-3.5" />
                    Restore
                  </>
                ) : (
                  <>
                    <Archive className="h-3.5 w-3.5" />
                    Archive
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onBack}
            className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {isSaving ? 'Saving…' : isNew ? 'Create Quote' : 'Save Changes'}
          </button>
        </div>
      </div>

      {/* Main Grid: Form Left, Live GST Summary + Revisions Right */}
      <form onSubmit={handleSave} className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {/* Core Details */}
          <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <h2 className="border-b border-slate-100 pb-2.5 text-sm font-semibold text-slate-900">
              Quote & Client Information
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Quote ID *</label>
                <input
                  type="text"
                  value={draft.quoteId}
                  onChange={(e) => updateField('quoteId', e.target.value)}
                  className={`w-full rounded-md border px-3 py-2 text-xs font-mono font-medium focus:outline-none ${
                    errors.quoteId ? 'border-red-400 bg-red-50' : 'border-slate-300 focus:border-teal-700'
                  }`}
                />
                {errors.quoteId && <p className="mt-1 text-[11px] text-red-600">{errors.quoteId}</p>}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">BOQ Version *</label>
                <input
                  type="text"
                  value={draft.boqVersion}
                  onChange={(e) => updateField('boqVersion', e.target.value)}
                  placeholder="V1, V2, V3"
                  className={`w-full rounded-md border px-3 py-2 text-xs font-mono focus:outline-none ${
                    errors.boqVersion ? 'border-red-400 bg-red-50' : 'border-slate-300 focus:border-teal-700'
                  }`}
                />
                {errors.boqVersion && <p className="mt-1 text-[11px] text-red-600">{errors.boqVersion}</p>}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">BOQ Type</label>
                <select
                  value={draft.boqType}
                  onChange={(e) => updateField('boqType', e.target.value as QuoteBoqType)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
                >
                  {QUOTE_BOQ_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Firm Name (Client / Company) *
                </label>
                <input
                  type="text"
                  list="quote-firm-options"
                  value={draft.firmName}
                  onChange={(e) => updateField('firmName', e.target.value)}
                  placeholder="e.g. Studio Horizon Architects"
                  className={`w-full rounded-md border px-3 py-2 text-xs focus:outline-none ${
                    errors.firmName ? 'border-red-400 bg-red-50' : 'border-slate-300 focus:border-teal-700'
                  }`}
                />
                <datalist id="quote-firm-options">
                  {knownFirms.map((f) => (
                    <option key={f} value={f} />
                  ))}
                </datalist>
                {errors.firmName && <p className="mt-1 text-[11px] text-red-600">{errors.firmName}</p>}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Project Name *</label>
                <input
                  type="text"
                  value={draft.projectName}
                  onChange={(e) => updateField('projectName', e.target.value)}
                  placeholder="e.g. CyberHub Tower B Fit-Out"
                  className={`w-full rounded-md border px-3 py-2 text-xs focus:outline-none ${
                    errors.projectName ? 'border-red-400 bg-red-50' : 'border-slate-300 focus:border-teal-700'
                  }`}
                />
                {errors.projectName && <p className="mt-1 text-[11px] text-red-600">{errors.projectName}</p>}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Current Status</label>
                <select
                  value={draft.status}
                  onChange={(e) => updateField('status', e.target.value as QuoteStatus)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium focus:border-teal-700 focus:outline-none"
                >
                  {QUOTE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Date Submitted</label>
                <input
                  type="date"
                  value={draft.dateSubmitted}
                  onChange={(e) => updateField('dateSubmitted', e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Date Drawing Received
                </label>
                <input
                  type="date"
                  value={draft.dateDrawingReceived}
                  onChange={(e) => updateField('dateDrawingReceived', e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* Commercial Values (GST-Exclusive) */}
          <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-semibold text-slate-900">
                Commercial Pricing (INR · GST-Exclusive Inputs)
              </h2>
              <span className="rounded border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800">
                GST Exclusive Base Model
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  BOQ Value (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={draft.boqValue || ''}
                  onChange={(e) => updateField('boqValue', Math.max(0, Number(e.target.value) || 0))}
                  placeholder="0.00"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Design Fee (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={draft.designFee || ''}
                  onChange={(e) => updateField('designFee', Math.max(0, Number(e.target.value) || 0))}
                  placeholder="0.00"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  PMC Fee (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={draft.pmcFee || ''}
                  onChange={(e) => updateField('pmcFee', Math.max(0, Number(e.target.value) || 0))}
                  placeholder="0.00"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  GST Rate (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  value={draft.gstRate}
                  onChange={(e) => updateField('gstRate', Number(e.target.value) || 0)}
                  className={`w-full rounded-md border px-3 py-2 text-xs font-mono tabular-nums focus:outline-none ${
                    errors.gstRate ? 'border-red-400 bg-red-50' : 'border-slate-300 focus:border-teal-700'
                  }`}
                />
                {errors.gstRate && <p className="mt-1 text-[11px] text-red-600">{errors.gstRate}</p>}
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              Enter BOQ Value, Design Fee, and PMC Fee <strong>excluding GST</strong>. GST is applied once on the combined Base Quote Value and displayed as a separate line.
            </p>
          </section>

          {/* Linked Rate Analyses */}
          <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 text-teal-700" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Linked Rate Analyses ({linkedAnalyses.length})
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {linkedAnalyses.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmPopulate(linkedTotal)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100"
                  >
                    <Calculator className="h-3.5 w-3.5" />
                    Use Sum as BOQ Value ({formatInr(linkedTotal, 0)})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Link Analysis
                </button>
              </div>
            </div>

            {linkedAnalyses.length === 0 ? (
              <p className="rounded-md border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
                No rate analyses linked yet. Link analyses to reference cost breakdowns or explicitly populate the BOQ Value.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                {linkedAnalyses.map((ra) => {
                  const calc = calculateAnalysis(ra, customColumns);
                  return (
                    <div
                      key={ra.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-teal-800">
                            {ra.analysisCode}
                          </span>
                          <span className="truncate font-medium text-slate-900">
                            {ra.itemDescription || 'Untitled Analysis'}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {ra.projectName ? `${ra.projectName} · ` : ''}
                          Rate: {formatInr(calc.finalUnitRate)}/{ra.unit} · Qty:{' '}
                          {calc.analysisQuantity} · Total:{' '}
                          <strong className="text-slate-800">{formatInr(calc.grandTotal)}</strong>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setRoute('builder', ra.id)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          title="Open in Rate Analysis Builder"
                        >
                          <ExternalLink className="h-3 w-3" />
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateField(
                              'linkedAnalysisIds',
                              (draft.linkedAnalysisIds || []).filter((id) => id !== ra.id)
                            )
                          }
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                          title="Unlink"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
                <div className="flex items-center justify-between bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800">
                  <span>Combined Linked Analyses Total</span>
                  <span className="font-mono tabular-nums">{formatInr(linkedTotal)}</span>
                </div>
              </div>
            )}
          </section>

          {/* Custom Fields */}
          <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-semibold text-slate-900">
                Custom Quote Fields ({quoteCustomCols.length})
              </h2>
              <button
                type="button"
                onClick={onOpenCustomColumns}
                className="text-xs font-medium text-teal-700 hover:underline"
              >
                + Manage Custom Fields
              </button>
            </div>
            {quoteCustomCols.length === 0 ? (
              <p className="text-xs text-slate-500">
                No custom quote fields configured yet. Add text, number, currency, date, dropdown, percentage, or checkbox fields anytime.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {quoteCustomCols.map((col) => (
                  <div key={col.id}>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      {col.name}
                    </label>
                    {renderCustomFieldInput(col)}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Remarks & Internal Notes */}
          <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="border-b border-slate-100 pb-2.5 text-sm font-semibold text-slate-900">
              Remarks & Internal Notes
            </h2>
            <textarea
              rows={4}
              value={draft.remarks}
              onChange={(e) => updateField('remarks', e.target.value)}
              placeholder="Client feedback, scope exclusions, negotiation history, follow-up dates…"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs leading-relaxed focus:border-teal-700 focus:outline-none"
            />
          </section>
        </div>

        {/* Right Sidebar: Live Summary + Revision History */}
        <div className="space-y-5">
          {/* Live Financial Summary */}
          <section className="sticky top-6 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Quote Value Summary</h2>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Calculated live · GST-exclusive base model
              </p>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between text-slate-600">
                <span>BOQ Value</span>
                <span className="font-mono tabular-nums text-slate-900">{formatInr(totals.boqValue)}</span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>Design Fee</span>
                <span className="font-mono tabular-nums text-slate-900">{formatInr(totals.designFee)}</span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>PMC Fee</span>
                <span className="font-mono tabular-nums text-slate-900">{formatInr(totals.pmcFee)}</span>
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 pt-2.5 font-semibold text-slate-900">
                <span>Base Quote Value</span>
                <span className="font-mono tabular-nums">{formatInr(totals.baseQuoteValue)}</span>
              </div>

              <div className="flex items-center justify-between rounded-md bg-amber-50/70 px-2.5 py-1.5 text-amber-900">
                <span>GST @ {totals.gstRate}% (Separate)</span>
                <span className="font-mono font-semibold tabular-nums">{formatInr(totals.gstAmount)}</span>
              </div>

              <div className="rounded-lg border border-teal-200 bg-teal-50 p-3.5">
                <div className="text-[11px] font-medium uppercase tracking-wide text-teal-800">
                  Total Quote Value (INR)
                </div>
                <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-teal-950">
                  {formatInr(totals.totalValue)}
                </div>
                <div className="mt-1 text-[10px] text-teal-700">
                  Base Quote Value + GST Amount
                </div>
              </div>
            </div>

            {/* Revision History */}
            {!isNew && revisionHistory.length > 0 && (
              <div className="border-t border-slate-200 pt-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <GitBranch className="h-3.5 w-3.5 text-slate-500" />
                    Revision History ({revisionHistory.length})
                  </h3>
                  <button
                    type="button"
                    onClick={handleDuplicateRevision}
                    className="text-[11px] font-medium text-teal-700 hover:underline"
                  >
                    + New Version
                  </button>
                </div>
                <div className="space-y-1.5 max-h-60 overflow-y-auto">
                  {revisionHistory.map((rev) => {
                    const isCurrent = rev.id === existingQuote?.id;
                    return (
                      <button
                        key={rev.id}
                        type="button"
                        onClick={() => onSelectQuote(rev.id)}
                        className={`flex w-full items-center justify-between rounded-md border px-3 py-2 text-left text-xs transition-colors ${
                          isCurrent
                            ? 'border-teal-600 bg-teal-50'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-semibold text-slate-900">
                            {rev.quoteId} · {rev.boqVersion}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {rev.dateSubmitted || '—'} · {rev.status}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-slate-800">
                          {formatInr(rev.totalValue, 0)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </div>
      </form>

      {/* Link Rate Analysis Modal */}
      <Modal
        open={pickerOpen}
        onClose={() => {
          setPickerOpen(false);
          setPickerSearch('');
        }}
        title="Link Rate Analysis Records"
        subtitle="Select existing Rate Analyses to reference inside this quote."
        maxWidth="max-w-2xl"
        footer={
          <button
            type="button"
            onClick={() => {
              setPickerOpen(false);
              setPickerSearch('');
            }}
            className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800"
          >
            Done
          </button>
        }
      >
        <div className="space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
              placeholder="Search by code, description, or project…"
              className="w-full rounded-md border border-slate-300 py-2 pl-9 pr-3 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
            {filteredPickerAnalyses.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-500">
                No unlinked rate analyses match your search.
              </div>
            ) : (
              filteredPickerAnalyses.map((ra) => {
                const calc = calculateAnalysis(ra, customColumns);
                return (
                  <div
                    key={ra.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-slate-50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-teal-800">
                          {ra.analysisCode}
                        </span>
                        <span className="truncate font-medium text-slate-900">
                          {ra.itemDescription || 'Untitled Analysis'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {ra.projectName || 'No project'} · Total {formatInr(calc.grandTotal)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        updateField('linkedAnalysisIds', [
                          ...(draft.linkedAnalysisIds || []),
                          ra.id,
                        ])
                      }
                      className="shrink-0 rounded-md border border-teal-600 px-2.5 py-1 text-[11px] font-semibold text-teal-700 hover:bg-teal-50"
                    >
                      + Link
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </Modal>

      {/* Confirm Populate BOQ Value */}
      <ConfirmDialog
        open={confirmPopulate !== null}
        onCancel={() => setConfirmPopulate(null)}
        onConfirm={() => {
          if (confirmPopulate !== null) {
            updateField('boqValue', confirmPopulate);
            pushToast(`Updated BOQ Value to ${formatInr(confirmPopulate)} from linked analyses.`, 'info');
          }
          setConfirmPopulate(null);
        }}
        title="Overwrite BOQ Value from Linked Analyses?"
        message={`This will replace the current BOQ Value (${formatInr(draft.boqValue)}) with the sum of ${linkedAnalyses.length} linked rate analysis total(s): ${formatInr(confirmPopulate ?? 0)}. Design Fee, PMC Fee, and GST remain editable.`}
        confirmLabel="Update BOQ Value"
        destructive={false}
      />

      {/* Confirm Archive / Restore */}
      <ConfirmDialog
        open={confirmArchive}
        onCancel={() => setConfirmArchive(false)}
        onConfirm={async () => {
          if (existingQuote) {
            await bulkArchiveQuotes([existingQuote.id], !draft.archived);
            setDraft((prev) => ({ ...prev, archived: !prev.archived }));
          }
          setConfirmArchive(false);
        }}
        title={draft.archived ? 'Restore Archived Quote?' : 'Archive Quote Record?'}
        message={
          draft.archived
            ? 'This quote will reappear in the active register and dashboard totals.'
            : 'Archived quotes are excluded from dashboard KPIs and default register views, but can be restored anytime using "Show Archived".'
        }
        confirmLabel={draft.archived ? 'Restore Quote' : 'Archive Quote'}
        destructive={false}
      />

      {/* Confirm Delete */}
      <ConfirmDialog
        open={confirmDelete}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          if (existingQuote) {
            await deleteQuote(existingQuote.id);
            setConfirmDelete(false);
            onBack();
          }
        }}
        title="Delete Quote Permanently?"
        message={`Are you sure you want to permanently delete ${draft.quoteId} (${draft.projectName})? Consider archiving instead to preserve tender history.`}
        confirmLabel="Delete Permanently"
      />
    </div>
  );
};
