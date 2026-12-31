import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Info,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { Modal } from './Modal';
import { useApp } from '../../context/AppContext';
import { formatCurrency } from '../../utils/formatters';
import { parseCommercialSpreadsheet } from '../../services/commercialExportService';
import {
  buildCommercialMasterImportPlan,
  downloadCommercialMasterCsvTemplate,
  downloadCommercialMasterExcelTemplate,
  extractRecordsToSave,
  type MasterDuplicateStrategy,
  type MasterRecordType,
} from '../../services/commercialMasterImportService';
import { scanCommercialDuplicates } from '../../utils/commercialDuplicates';

export const ATTACHED_MASTER_CSV_URL =
  '/assets/aistudio/FitOutRate_Master_Project_Data_CSV_04838cc6.csv';
export const CLEAN_MASTER_CSV_URL =
  '/assets/aistudio/FitOutRate_Master_Project_Data_Clean.csv';
export const ATTACHED_MASTER_CSV_NAME = 'FitOutRate Master Project Data CSV.csv';
export const CLEAN_MASTER_CSV_NAME = 'FitOutRate_Master_Project_Data_Clean.csv';

interface CommercialMasterImportModalProps {
  open: boolean;
  onClose: () => void;
  autoLoadAttached?: boolean;
  onOpenDuplicates?: () => void;
}

type PreviewTab = 'all' | MasterRecordType;
type ValidationFilter = 'all' | 'new' | 'duplicates' | 'warnings' | 'errors';
type ImportMode = MasterDuplicateStrategy | 'replace_all';

const TYPE_BADGE: Record<MasterRecordType, { label: string; cls: string }> = {
  project: { label: 'PROJECT', cls: 'bg-teal-100 text-teal-800' },
  po: { label: 'PO', cls: 'bg-sky-100 text-sky-800' },
  payment: { label: 'PAYMENT', cls: 'bg-emerald-100 text-emerald-800' },
  other_cost: { label: 'OTHER COST', cls: 'bg-amber-100 text-amber-800' },
  petty_cash: { label: 'PETTY CASH', cls: 'bg-indigo-100 text-indigo-800' },
};

export const CommercialMasterImportModal: React.FC<CommercialMasterImportModalProps> = ({
  open,
  onClose,
  autoLoadAttached = false,
  onOpenDuplicates,
}) => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    pettyCashEntries,
    settings,
    bulkImportCommercialProjects,
    bulkImportPurchaseOrders,
    bulkImportPayments,
    bulkImportOtherCosts,
    bulkImportPettyCashEntries,
    deleteCommercialProjectsBulk,
    deletePurchaseOrdersBulk,
    deletePaymentsBulk,
    deleteOtherCostsBulk,
    deletePettyCashEntriesBulk,
    pushToast,
  } = useApp();

  const [rawRows, setRawRows] = useState<Record<string, unknown>[]>([]);
  const [fileName, setFileName] = useState('');
  const [importMode, setImportMode] = useState<ImportMode>('skip');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [dedupeInFile, setDedupeInFile] = useState(true);
  const [activeTab, setActiveTab] = useState<PreviewTab>('all');
  const [validationFilter, setValidationFilter] = useState<ValidationFilter>('all');
  const [loadingFile, setLoadingFile] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progressLabel, setProgressLabel] = useState('');

  const effectiveStrategy: MasterDuplicateStrategy =
    importMode === 'replace_all' ? 'skip' : importMode;

  const loadFromUrl = useCallback(
    async (url: string, name: string) => {
      setLoadingFile(true);
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const file = new File([blob], name, { type: 'text/csv' });
        const parsed = await parseCommercialSpreadsheet(file);
        setFileName(name);
        setRawRows(parsed.rows);
        setDedupeInFile(true);
        setActiveTab('all');
        setValidationFilter('all');
      } catch {
        pushToast(`Could not load ${name}.`, 'error');
      } finally {
        setLoadingFile(false);
      }
    },
    [pushToast]
  );

  useEffect(() => {
    if (open && autoLoadAttached && rawRows.length === 0 && !loadingFile) {
      void loadFromUrl(CLEAN_MASTER_CSV_URL, CLEAN_MASTER_CSV_NAME);
    }
  }, [open, autoLoadAttached, rawRows.length, loadingFile, loadFromUrl]);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoadingFile(true);
    try {
      const parsed = await parseCommercialSpreadsheet(file);
      setFileName(file.name);
      setRawRows(parsed.rows);
      setActiveTab('all');
      setValidationFilter('all');
    } catch {
      pushToast('Could not read file. Please upload a valid .csv, .xlsx, or .xls file.', 'error');
    } finally {
      setLoadingFile(false);
    }
    e.target.value = '';
  };

  const existingDupScan = useMemo(
    () =>
      scanCommercialDuplicates({
        projects: commercialProjects,
        purchaseOrders,
        payments,
        otherCosts,
        pettyCashEntries,
      }),
    [commercialProjects, purchaseOrders, payments, otherCosts, pettyCashEntries]
  );

  const plan = useMemo(() => {
    if (rawRows.length === 0) return null;
    const existingForPlan =
      importMode === 'replace_all'
        ? { projects: [], purchaseOrders: [], payments: [], otherCosts: [], pettyCashEntries: [] }
        : {
            projects: commercialProjects,
            purchaseOrders,
            payments,
            otherCosts,
            pettyCashEntries,
          };
    return buildCommercialMasterImportPlan(rawRows, existingForPlan, effectiveStrategy);
  }, [
    rawRows,
    importMode,
    effectiveStrategy,
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    pettyCashEntries,
  ]);

  const prepared = useMemo(() => {
    if (!plan) {
      return {
        projects: [],
        pos: [],
        payments: [],
        otherCosts: [],
        pettyCash: [],
        skippedInFileIds: new Set<string>(),
        inFileDupCount: 0,
        inFileDupLabels: [] as string[],
        totalToSave: 0,
        poValueSum: 0,
        paymentSum: 0,
        poLinkedPaymentCount: 0,
        otherCostSum: 0,
        pettyCashSum: 0,
        awardedSum: 0,
        activeProjectCount: 0,
        cancelledPoCount: 0,
        warningCount: 0,
      };
    }

    const rawProjects = extractRecordsToSave(plan.projects, effectiveStrategy);
    const rawPos = extractRecordsToSave(plan.pos, effectiveStrategy);
    const rawPays = extractRecordsToSave(plan.payments, effectiveStrategy);
    const rawCosts = extractRecordsToSave(plan.otherCosts, effectiveStrategy);
    const rawPcs = extractRecordsToSave(plan.pettyCash, effectiveStrategy);

    // Auto-remove only rows that repeat the same ref code inside the file.
    // Fuzzy matches (same UTR+amount split payments, same PO number under
    // another project, recurring identical costs) are legitimate records —
    // they stay, and the duplicates review handles them manually.
    const skipIds = new Set<string>();
    const inFileDupLabels: string[] = [];
    const dedupeByRef = <T extends { id: string }>(
      arr: T[],
      keyOf: (x: T) => string,
      labelOf: (x: T) => string
    ) => {
      const seen = new Map<string, T>();
      for (const x of arr) {
        const key = keyOf(x).trim().toLowerCase();
        if (!key) continue;
        const kept = seen.get(key);
        if (!kept) {
          seen.set(key, x);
        } else if (kept.id !== x.id) {
          skipIds.add(x.id);
          inFileDupLabels.push(`${labelOf(x)} (same ref code repeated in file)`);
        }
      }
    };
    dedupeByRef(rawProjects, (x) => x.projectCode, (x) => x.projectCode);
    dedupeByRef(rawPos, (x) => `${x.poNumber}|${x.projectId}`, (x) => x.poNumber);
    dedupeByRef(rawPays, (x) => x.paymentRef, (x) => x.paymentRef);
    dedupeByRef(rawCosts, (x) => x.costRef, (x) => x.costRef);
    dedupeByRef(rawPcs, (x) => x.entryRef, (x) => x.entryRef);

    // "Import as new" means keep copies — in-file dedupe must not defeat it.
    const filterIfDedupe = <T extends { id: string }>(arr: T[]): T[] =>
      dedupeInFile && importMode !== 'import_new' && skipIds.size > 0
        ? arr.filter((x) => !skipIds.has(x.id))
        : arr;

    const projects = filterIfDedupe(rawProjects);
    const pos = filterIfDedupe(rawPos);
    const pays = filterIfDedupe(rawPays);
    const costs = filterIfDedupe(rawCosts);
    const pcs = filterIfDedupe(rawPcs);

    const warningCount = [
      ...plan.projects,
      ...plan.pos,
      ...plan.payments,
      ...plan.otherCosts,
      ...plan.pettyCash,
    ].filter((r) => r.warnings.length > 0).length;

    return {
      projects,
      pos,
      payments: pays,
      otherCosts: costs,
      pettyCash: pcs,
      skippedInFileIds: skipIds,
      inFileDupCount: skipIds.size,
      inFileDupLabels,
      totalToSave: projects.length + pos.length + pays.length + costs.length + pcs.length,
      awardedSum: projects.reduce((acc, p) => acc + (p.awardedValue || 0), 0),
      activeProjectCount: projects.filter((p) => p.status === 'Active').length,
      poValueSum: pos
        .filter((p) => p.status !== 'Cancelled')
        .reduce((acc, p) => acc + (p.totalValueInclGst || 0), 0),
      cancelledPoCount: pos.filter((p) => p.status === 'Cancelled').length,
      paymentSum: pays
        .filter((p) => p.status === 'Posted')
        .reduce((acc, p) => acc + (p.amount || 0), 0),
      poLinkedPaymentCount: pays.filter((p) => (p.allocations || []).length > 0).length,
      otherCostSum: costs.reduce((acc, c) => acc + (c.totalAmount || 0), 0),
      pettyCashSum: pcs.reduce((acc, c) => acc + (c.amount || 0), 0),
      warningCount,
    };
  }, [plan, effectiveStrategy, dedupeInFile, importMode]);

  const currentAppTotals = useMemo(
    () => ({
      projects: commercialProjects.length,
      activeProjects: commercialProjects.filter((p) => p.status === 'Active').length,
      pos: purchaseOrders.length,
      activePoValue: purchaseOrders
        .filter((p) => p.status !== 'Cancelled')
        .reduce((acc, p) => acc + (p.totalValueInclGst || 0), 0),
      payments: payments.length,
      paymentSum: payments
        .filter((p) => p.status === 'Posted')
        .reduce((acc, p) => acc + (p.amount || 0), 0),
      otherCosts: otherCosts.length,
      otherCostSum: otherCosts.reduce((acc, c) => acc + (c.totalAmount || 0), 0),
      pettyCash: pettyCashEntries.length,
      pettyCashSum: pettyCashEntries.reduce((acc, c) => acc + (c.amount || 0), 0),
    }),
    [commercialProjects, purchaseOrders, payments, otherCosts, pettyCashEntries]
  );

  const previewRows = useMemo(() => {
    if (!plan) return [];
    const merged = [
      ...plan.projects,
      ...plan.pos,
      ...plan.payments,
      ...plan.otherCosts,
      ...plan.pettyCash,
    ];
    return merged
      .filter((r) => (activeTab === 'all' ? true : r.recordType === activeTab))
      .filter((r) => {
        const recId = (r.record as { id?: string }).id || '';
        const isInFileDup = dedupeInFile && prepared.skippedInFileIds.has(recId);
        switch (validationFilter) {
          case 'new':
            return r.errors.length === 0 && !r.isDuplicate && !isInFileDup;
          case 'duplicates':
            return r.isDuplicate || isInFileDup;
          case 'warnings':
            return r.warnings.length > 0;
          case 'errors':
            return r.errors.length > 0;
          default:
            return true;
        }
      })
      .sort((a, b) => a.rowNumber - b.rowNumber);
  }, [plan, activeTab, validationFilter, dedupeInFile, prepared.skippedInFileIds]);

  const resetState = () => {
    setRawRows([]);
    setFileName('');
    setActiveTab('all');
    setValidationFilter('all');
    setProgressLabel('');
    setConfirmReplace(false);
    setImportMode('skip');
  };

  const handleClose = () => {
    if (importing) return;
    resetState();
    onClose();
  };

  const handleConfirmImport = async () => {
    if (!plan || prepared.totalToSave === 0) {
      pushToast('No valid rows ready to import.', 'warning');
      return;
    }
    if (importMode === 'replace_all' && !confirmReplace) {
      pushToast('Please check the confirmation box before replacing all commercial data.', 'warning');
      return;
    }

    setImporting(true);
    try {
      if (importMode === 'replace_all') {
        if (pettyCashEntries.length > 0) {
          setProgressLabel(`Clearing ${pettyCashEntries.length} petty cash rows…`);
          await deletePettyCashEntriesBulk(pettyCashEntries.map((x) => x.id));
        }
        if (otherCosts.length > 0) {
          setProgressLabel(`Clearing ${otherCosts.length} other costs…`);
          await deleteOtherCostsBulk(otherCosts.map((x) => x.id));
        }
        if (payments.length > 0) {
          setProgressLabel(`Clearing ${payments.length} payments…`);
          await deletePaymentsBulk(
            payments.map((x) => x.id),
            { allowPostedDuplicates: true }
          );
        }
        if (purchaseOrders.length > 0) {
          setProgressLabel(`Clearing ${purchaseOrders.length} POs…`);
          await deletePurchaseOrdersBulk(purchaseOrders.map((x) => x.id));
        }
        if (commercialProjects.length > 0) {
          setProgressLabel(`Clearing ${commercialProjects.length} projects…`);
          await deleteCommercialProjectsBulk(commercialProjects.map((x) => x.id));
        }
      }

      if (prepared.projects.length > 0) {
        setProgressLabel(`Saving ${prepared.projects.length} projects…`);
        await bulkImportCommercialProjects(prepared.projects);
      }
      if (prepared.pos.length > 0) {
        setProgressLabel(`Saving ${prepared.pos.length} POs…`);
        await bulkImportPurchaseOrders(prepared.pos);
      }
      if (prepared.payments.length > 0) {
        setProgressLabel(`Saving ${prepared.payments.length} payments…`);
        await bulkImportPayments(prepared.payments);
      }
      if (prepared.otherCosts.length > 0) {
        setProgressLabel(`Saving ${prepared.otherCosts.length} other costs…`);
        await bulkImportOtherCosts(prepared.otherCosts);
      }
      if (prepared.pettyCash.length > 0) {
        setProgressLabel(`Saving ${prepared.pettyCash.length} petty cash rows…`);
        await bulkImportPettyCashEntries(prepared.pettyCash);
      }

      const modeText =
        importMode === 'replace_all'
          ? 'Replaced all commercial data with '
          : importMode === 'update'
            ? 'Updated/imported '
            : 'Imported ';
      const skippedMsg =
        dedupeInFile && prepared.inFileDupCount > 0
          ? ` Removed ${prepared.inFileDupCount} duplicate row(s).`
          : '';
      pushToast(
        `${modeText}${prepared.projects.length} Project(s), ${prepared.pos.length} PO(s), ${prepared.payments.length} Payment(s), ${prepared.otherCosts.length} Other Cost(s), and ${prepared.pettyCash.length} Petty Cash row(s).${skippedMsg}`
      );
      resetState();
      onClose();
    } catch (err) {
      // Bulk saves rethrow after cloud retries: reaching here means NOT
      // persisted. Keep modal open so user can retry same file/mode.
      const msg = err instanceof Error ? err.message : String(err);
      pushToast(`Import NOT saved — ${msg}. Fix connection and click Import again.`, 'error');
    } finally {
      setImporting(false);
      setProgressLabel('');
    }
  };

  const buttonLabel = importing
    ? progressLabel || 'Working…'
    : importMode === 'replace_all'
      ? `Replace All & Import (${prepared.totalToSave})`
      : importMode === 'update'
        ? `Overwrite & Import (${prepared.totalToSave})`
        : `Import All (${prepared.totalToSave})`;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Master Commercial CSV / Excel — Check, Overwrite, Replace & Import"
      subtitle="Download the verified Master CSV, inspect and compare against current app data, delete duplicates, overwrite matches, or perform a clean full replace."
      maxWidth="max-w-5xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-slate-500">
            {plan ? (
              <>
                Ready to save <strong>{prepared.totalToSave}</strong> row(s)
                {dedupeInFile && prepared.inFileDupCount > 0 && (
                  <span className="ml-2 font-medium text-teal-700">
                    ({prepared.inFileDupCount} duplicate{prepared.inFileDupCount === 1 ? '' : 's'} removed)
                  </span>
                )}
                {plan.totalErrors > 0 && (
                  <span className="ml-2 font-medium text-red-700">
                    ({plan.totalErrors} error{plan.totalErrors === 1 ? '' : 's'} will be skipped)
                  </span>
                )}
              </>
            ) : (
              'Download the Clean Master CSV, load it in one click, or upload your own CSV/Excel file.'
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={importing}
              onClick={handleClose}
              className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={
                importing ||
                loadingFile ||
                !plan ||
                prepared.totalToSave === 0 ||
                (importMode === 'replace_all' && !confirmReplace)
              }
              onClick={handleConfirmImport}
              className={`inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50 ${
                importMode === 'replace_all'
                  ? 'bg-red-600 hover:bg-red-700'
                  : 'bg-teal-700 hover:bg-teal-800'
              }`}
            >
              {importMode === 'replace_all' ? (
                <RefreshCw className="h-3.5 w-3.5" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              {buttonLabel}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Step 1: Download / Load Verified CSV or Check Existing Duplicates */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-slate-900">
                1. Download Actual CSV, Load Verified Data, or Clean Existing Duplicates
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600">
                <strong>Clean CSV</strong> has 1,978 verified rows (2 exact duplicates removed: <code>CREDMILL-PO-00101</code> &amp; <code>CST-0613</code>).
              </div>
            </div>
            {onOpenDuplicates && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenDuplicates();
                }}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-medium ${
                  existingDupScan.exactExtraCount > 0
                    ? 'border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Check App Duplicates ({existingDupScan.exactExtraCount})
              </button>
            )}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loadingFile || importing}
              onClick={() => void loadFromUrl(CLEAN_MASTER_CSV_URL, CLEAN_MASTER_CSV_NAME)}
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {loadingFile ? 'Loading CSV…' : 'Load Clean Master CSV (1,978)'}
            </button>
            <a
              href={CLEAN_MASTER_CSV_URL}
              download={CLEAN_MASTER_CSV_NAME}
              className="inline-flex items-center gap-1.5 rounded-md border border-teal-700 bg-white px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-50"
            >
              <Download className="h-3.5 w-3.5" /> Download Clean CSV
            </a>
            <a
              href={ATTACHED_MASTER_CSV_URL}
              download={ATTACHED_MASTER_CSV_NAME}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <Download className="h-3.5 w-3.5" /> Original CSV (1,980)
            </a>
            <button
              type="button"
              onClick={() => downloadCommercialMasterCsvTemplate(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <Download className="h-3.5 w-3.5" /> Template CSV
            </button>
            <button
              type="button"
              onClick={() => downloadCommercialMasterExcelTemplate(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-700 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Template Excel
            </button>
          </div>
          <div className="mt-2.5 flex items-start gap-2 rounded border border-slate-200 bg-white px-2.5 py-2 text-[11px] text-slate-600">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-700" />
            <span>
              Import order is automatic: <strong>Projects → POs → Payments → Other Costs → Petty Cash</strong>.
              Use <strong>Replace ALL commercial data</strong> if your existing cloud/local data has wrong rows or mixed uploads.
            </span>
          </div>
        </div>

        {/* Step 2: Upload Filled CSV/Excel */}
        <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-white px-4 py-4 text-center transition-colors hover:border-teal-600 hover:bg-teal-50/20">
          <Upload className="mb-1 h-5 w-5 text-teal-700" />
          <span className="text-xs font-semibold text-slate-800">
            {loadingFile
              ? 'Reading spreadsheet…'
              : fileName
                ? `Loaded: ${fileName} (${rawRows.length} data row${rawRows.length === 1 ? '' : 's'}) — click to upload a different file`
                : '2. Upload your CSV (.csv) or Excel (.xlsx / .xls) file'}
          </span>
          <span className="mt-0.5 text-[11px] text-slate-400">
            Record Type values: PROJECT, PO, PAYMENT, OTHER COST, PETTY CASH
          </span>
          <input
            type="file"
            accept=".csv,.xlsx,.xls"
            onChange={handleFile}
            className="sr-only"
          />
        </label>

        {/* Step 3: Conflict / Overwrite / Replace Strategy + Validation */}
        {plan && (
          <div className="space-y-3">
            {/* Import Mode Selector */}
            <div className="grid grid-cols-1 gap-2 rounded-md border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-4">
              {([
                {
                  id: 'skip',
                  title: 'Skip existing',
                  desc: 'Keep current records untouched; only add new rows.',
                },
                {
                  id: 'update',
                  title: 'Overwrite matching',
                  desc: 'Update existing records matched by code/ref with CSV values.',
                },
                {
                  id: 'replace_all',
                  title: 'Replace ALL data',
                  desc: 'Delete existing 5 registers first, then cleanly import CSV.',
                  danger: true,
                },
                {
                  id: 'import_new',
                  title: 'Import as new',
                  desc: 'Keep existing records and create duplicate new rows.',
                },
              ] as Array<{ id: ImportMode; title: string; desc: string; danger?: boolean }>).map((opt) => {
                const selected = importMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setImportMode(opt.id);
                      if (opt.id !== 'replace_all') setConfirmReplace(false);
                    }}
                    className={`rounded-md border px-2.5 py-2 text-left transition-colors ${
                      selected
                        ? opt.danger
                          ? 'border-red-500 bg-red-50 text-red-900'
                          : 'border-teal-700 bg-teal-50 text-teal-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div className="text-[11.5px] font-bold">{opt.title}</div>
                    <div className="mt-0.5 text-[10px] leading-snug opacity-80">{opt.desc}</div>
                  </button>
                );
              })}
            </div>

            {importMode === 'replace_all' && (
              <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2.5 text-[11px] text-red-900">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <div className="space-y-1.5">
                    <div>
                      <strong>Full Replace Selected:</strong> This will delete{' '}
                      <strong>{currentAppTotals.projects} Projects</strong>,{' '}
                      <strong>{currentAppTotals.pos} POs</strong>,{' '}
                      <strong>{currentAppTotals.payments} Payments</strong>,{' '}
                      <strong>{currentAppTotals.otherCosts} Other Costs</strong>, and{' '}
                      <strong>{currentAppTotals.pettyCash} Petty Cash entries</strong> before importing{' '}
                      <strong>{prepared.totalToSave}</strong> validated rows from this file.
                      Payment Requests are preserved.
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-red-950">
                      <input
                        type="checkbox"
                        checked={confirmReplace}
                        onChange={(e) => setConfirmReplace(e.target.checked)}
                        className="accent-red-600"
                      />
                      Yes, delete existing commercial data and replace with this CSV
                    </label>
                  </div>
                </div>
              </div>
            )}

            {/* Side-by-side Verification Table: Current App vs Ready from CSV */}
            <div className="overflow-x-auto rounded-md border border-slate-200">
              <table className="w-full border-collapse text-[11px]">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th className="px-2.5 py-1.5 text-left font-semibold">Register</th>
                    <th className="px-2.5 py-1.5 text-right font-semibold">Currently in App</th>
                    <th className="px-2.5 py-1.5 text-right font-semibold">Ready from CSV</th>
                    <th className="px-2.5 py-1.5 text-right font-semibold">CSV Value Total</th>
                    <th className="px-2.5 py-1.5 text-left font-semibold">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  <tr>
                    <td className="px-2.5 py-1.5 font-semibold text-teal-800">Projects</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-600">
                      {currentAppTotals.projects} ({currentAppTotals.activeProjects} active)
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-bold tabular-nums text-slate-900">
                      {prepared.projects.length} / {plan.projects.length}
                    </td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-700">
                      {formatCurrency(prepared.awardedSum, settings)}
                    </td>
                    <td className="px-2.5 py-1.5 text-slate-500">
                      {prepared.activeProjectCount} Active
                    </td>
                  </tr>
                  <tr>
                    <td className="px-2.5 py-1.5 font-semibold text-sky-800">POs</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-600">
                      {currentAppTotals.pos} ({formatCurrency(currentAppTotals.activePoValue, settings)})
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-bold tabular-nums text-slate-900">
                      {prepared.pos.length} / {plan.pos.length}
                    </td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-700">
                      {formatCurrency(prepared.poValueSum, settings)}
                    </td>
                    <td className="px-2.5 py-1.5 text-slate-500">
                      Excl. {prepared.cancelledPoCount} Cancelled
                    </td>
                  </tr>
                  <tr>
                    <td className="px-2.5 py-1.5 font-semibold text-emerald-800">Payments</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-600">
                      {currentAppTotals.payments} ({formatCurrency(currentAppTotals.paymentSum, settings)})
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-bold tabular-nums text-slate-900">
                      {prepared.payments.length} / {plan.payments.length}
                    </td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-700">
                      {formatCurrency(prepared.paymentSum, settings)}
                    </td>
                    <td className="px-2.5 py-1.5 text-slate-500">
                      {prepared.poLinkedPaymentCount} PO-linked
                    </td>
                  </tr>
                  <tr>
                    <td className="px-2.5 py-1.5 font-semibold text-amber-800">Other Costs</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-600">
                      {currentAppTotals.otherCosts} ({formatCurrency(currentAppTotals.otherCostSum, settings)})
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-bold tabular-nums text-slate-900">
                      {prepared.otherCosts.length} / {plan.otherCosts.length}
                    </td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-700">
                      {formatCurrency(prepared.otherCostSum, settings)}
                    </td>
                    <td className="px-2.5 py-1.5 text-slate-500">Mapped by Paid By</td>
                  </tr>
                  <tr>
                    <td className="px-2.5 py-1.5 font-semibold text-indigo-800">Petty Cash</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-600">
                      {currentAppTotals.pettyCash} ({formatCurrency(currentAppTotals.pettyCashSum, settings)})
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-bold tabular-nums text-slate-900">
                      {prepared.pettyCash.length} / {plan.pettyCash.length}
                    </td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-700">
                      {formatCurrency(prepared.pettyCashSum, settings)}
                    </td>
                    <td className="px-2.5 py-1.5 text-slate-500">
                      {plan.totalErrors} errors · {prepared.warningCount} warnings
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {prepared.inFileDupCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                <div className="min-w-0">
                  <strong className="inline-flex items-center gap-1">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {prepared.inFileDupCount} exact duplicate{prepared.inFileDupCount === 1 ? '' : 's'} detected inside this file:
                  </strong>{' '}
                  <span className="text-amber-800">
                    {prepared.inFileDupLabels.slice(0, 4).join(' · ')}
                    {prepared.inFileDupLabels.length > 4 ? ` (+${prepared.inFileDupLabels.length - 4} more)` : ''}
                  </span>
                </div>
                <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 font-semibold text-amber-950">
                  <input
                    type="checkbox"
                    checked={dedupeInFile}
                    onChange={(e) => setDedupeInFile(e.target.checked)}
                    className="accent-teal-700"
                  />
                  Auto-remove duplicates
                </label>
              </div>
            )}

            {/* Filter tabs + Validation status filter */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-1">
                {([
                  { id: 'all', label: `All (${plan.totalRows - plan.unknownRows.length})` },
                  { id: 'project', label: `Projects (${plan.projects.length})` },
                  { id: 'po', label: `POs (${plan.pos.length})` },
                  { id: 'payment', label: `Payments (${plan.payments.length})` },
                  { id: 'other_cost', label: `Other Costs (${plan.otherCosts.length})` },
                  { id: 'petty_cash', label: `Petty Cash (${plan.pettyCash.length})` },
                ] as Array<{ id: PreviewTab; label: string }>).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`rounded px-2 py-1 text-[11px] font-medium ${
                      activeTab === t.id
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-600">Filter rows:</span>
                <select
                  value={validationFilter}
                  onChange={(e) => setValidationFilter(e.target.value as ValidationFilter)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                >
                  <option value="all">All rows</option>
                  <option value="new">New only</option>
                  <option value="duplicates">Duplicates / Existing</option>
                  <option value="warnings">Warnings only</option>
                  <option value="errors">Errors only</option>
                </select>
              </div>
            </div>

            {plan.unknownRows.length > 0 && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-800">
                <div className="flex items-center gap-1 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" /> {plan.unknownRows.length} row(s) had an unrecognized Record Type:
                </div>
                <ul className="mt-1 list-disc pl-5">
                  {plan.unknownRows.slice(0, 5).map((u) => (
                    <li key={u.rowNumber}>
                      Row {u.rowNumber}: {u.error}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Preview Table */}
            <div className="max-h-60 overflow-auto rounded-md border border-slate-200">
              <table className="w-full border-collapse text-[11px]">
                <thead className="sticky top-0 bg-slate-100 text-slate-700">
                  <tr>
                    <th className="px-2.5 py-1.5 text-left font-semibold">Row</th>
                    <th className="px-2.5 py-1.5 text-left font-semibold">Register</th>
                    <th className="px-2.5 py-1.5 text-left font-semibold">Record Summary</th>
                    <th className="px-2.5 py-1.5 text-left font-semibold">Validation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {previewRows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-slate-400">
                        No rows match this filter.
                      </td>
                    </tr>
                  ) : (
                    previewRows.slice(0, 120).map((r) => {
                      const badge = TYPE_BADGE[r.recordType];
                      const recId = (r.record as { id?: string }).id || '';
                      const isInFileDup = dedupeInFile && prepared.skippedInFileIds.has(recId);
                      return (
                        <tr
                          key={`${r.recordType}-${r.rowNumber}`}
                          className={
                            r.errors.length > 0
                              ? 'bg-red-50/40'
                              : isInFileDup
                                ? 'bg-amber-50/50'
                                : ''
                          }
                        >
                          <td className="px-2.5 py-1.5 tabular-nums text-slate-500">{r.rowNumber}</td>
                          <td className="whitespace-nowrap px-2.5 py-1.5">
                            <span className={`rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${badge.cls}`}>
                              {badge.label}
                            </span>
                          </td>
                          <td className="px-2.5 py-1.5 font-medium text-slate-800">{r.label}</td>
                          <td className="px-2.5 py-1.5">
                            {r.errors.length > 0 ? (
                              <span className="text-red-700">{r.errors.join(' ')}</span>
                            ) : isInFileDup ? (
                              <span className="font-medium text-amber-800">
                                Duplicate in file (will remove)
                              </span>
                            ) : r.isDuplicate ? (
                              <span className="text-amber-700">
                                Already exists (
                                {effectiveStrategy === 'skip'
                                  ? 'will skip'
                                  : effectiveStrategy === 'update'
                                    ? 'will overwrite'
                                    : 'import as new'}
                                )
                              </span>
                            ) : r.warnings.length > 0 ? (
                              <span className="text-amber-700">{r.warnings.join(' ')}</span>
                            ) : (
                              <span className="text-emerald-700">Ready</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {previewRows.length > 120 && (
              <div className="text-right text-[10.5px] text-slate-400">
                Showing first 120 of {previewRows.length} rows in preview (all valid rows will be imported).
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};
