import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Info,
  Sparkles,
  Upload,
} from 'lucide-react';
import { Modal } from './Modal';
import { useApp } from '../../context/AppContext';
import { parseCommercialSpreadsheet } from '../../services/commercialExportService';
import {
  buildCommercialMasterImportPlan,
  downloadCommercialMasterCsvTemplate,
  downloadCommercialMasterExcelTemplate,
  extractRecordsToSave,
  type MasterDuplicateStrategy,
  type MasterRecordType,
} from '../../services/commercialMasterImportService';
import {
  getRecommendedDuplicateDeleteIds,
  scanCommercialDuplicates,
} from '../../utils/commercialDuplicates';

export const ATTACHED_MASTER_CSV_URL =
  '/assets/aistudio/FitOutRate_Master_Project_Data_CSV_04838cc6.csv';
export const ATTACHED_MASTER_CSV_NAME = 'FitOutRate Master Project Data CSV.csv';

interface CommercialMasterImportModalProps {
  open: boolean;
  onClose: () => void;
  autoLoadAttached?: boolean;
}

type PreviewTab = 'all' | MasterRecordType;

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
}) => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    pettyCashEntries,
    bulkImportCommercialProjects,
    bulkImportPurchaseOrders,
    bulkImportPayments,
    bulkImportOtherCosts,
    bulkImportPettyCashEntries,
    pushToast,
  } = useApp();

  const [rawRows, setRawRows] = useState<Record<string, unknown>[]>([]);
  const [fileName, setFileName] = useState('');
  const [strategy, setStrategy] = useState<MasterDuplicateStrategy>('skip');
  const [dedupeInFile, setDedupeInFile] = useState(true);
  const [activeTab, setActiveTab] = useState<PreviewTab>('all');
  const [loadingFile, setLoadingFile] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progressLabel, setProgressLabel] = useState('');

  const loadAttachedCsv = useCallback(async () => {
    setLoadingFile(true);
    try {
      const res = await fetch(ATTACHED_MASTER_CSV_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const file = new File([blob], ATTACHED_MASTER_CSV_NAME, { type: 'text/csv' });
      const parsed = await parseCommercialSpreadsheet(file);
      setFileName(ATTACHED_MASTER_CSV_NAME);
      setRawRows(parsed.rows);
      setDedupeInFile(true);
      setActiveTab('all');
    } catch {
      pushToast('Could not load the attached Master Project CSV file.', 'error');
    } finally {
      setLoadingFile(false);
    }
  }, [pushToast]);

  useEffect(() => {
    if (open && autoLoadAttached && rawRows.length === 0 && !loadingFile) {
      void loadAttachedCsv();
    }
  }, [open, autoLoadAttached, rawRows.length, loadingFile, loadAttachedCsv]);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoadingFile(true);
    try {
      const parsed = await parseCommercialSpreadsheet(file);
      setFileName(file.name);
      setRawRows(parsed.rows);
      setActiveTab('all');
    } catch {
      pushToast('Could not read file. Please upload a valid .csv, .xlsx, or .xls file.', 'error');
    } finally {
      setLoadingFile(false);
    }
    e.target.value = '';
  };

  const plan = useMemo(() => {
    if (rawRows.length === 0) return null;
    return buildCommercialMasterImportPlan(
      rawRows,
      {
        projects: commercialProjects,
        purchaseOrders,
        payments,
        otherCosts,
        pettyCashEntries,
      },
      strategy
    );
  }, [
    rawRows,
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    pettyCashEntries,
    strategy,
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
      };
    }

    const rawProjects = extractRecordsToSave(plan.projects, strategy);
    const rawPos = extractRecordsToSave(plan.pos, strategy);
    const rawPays = extractRecordsToSave(plan.payments, strategy);
    const rawCosts = extractRecordsToSave(plan.otherCosts, strategy);
    const rawPcs = extractRecordsToSave(plan.pettyCash, strategy);

    const dupScan = scanCommercialDuplicates({
      projects: rawProjects,
      purchaseOrders: rawPos,
      payments: rawPays,
      otherCosts: rawCosts,
      pettyCashEntries: rawPcs,
    });
    const exactGroups = [
      ...dupScan.projects,
      ...dupScan.purchaseOrders,
      ...dupScan.payments,
      ...dupScan.otherCosts,
      ...dupScan.pettyCash,
    ];
    const skipIds = getRecommendedDuplicateDeleteIds(exactGroups);
    const inFileDupLabels: string[] = [];
    for (const g of exactGroups) {
      for (const item of g.items) {
        if (item.id !== g.keepId) {
          inFileDupLabels.push(`${item.code} (${g.reason})`);
        }
      }
    }

    const filterIfDedupe = <T extends { id: string }>(arr: T[]): T[] =>
      dedupeInFile && skipIds.size > 0 ? arr.filter((x) => !skipIds.has(x.id)) : arr;

    const projects = filterIfDedupe(rawProjects);
    const pos = filterIfDedupe(rawPos);
    const pays = filterIfDedupe(rawPays);
    const costs = filterIfDedupe(rawCosts);
    const pcs = filterIfDedupe(rawPcs);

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
    };
  }, [plan, strategy, dedupeInFile]);

  const previewRows = useMemo(() => {
    if (!plan) return [];
    const merged = [
      ...plan.projects,
      ...plan.pos,
      ...plan.payments,
      ...plan.otherCosts,
      ...plan.pettyCash,
    ];
    const filtered =
      activeTab === 'all' ? merged : merged.filter((x) => x.recordType === activeTab);
    return filtered.sort((a, b) => a.rowNumber - b.rowNumber);
  }, [plan, activeTab]);

  const resetState = () => {
    setRawRows([]);
    setFileName('');
    setActiveTab('all');
    setProgressLabel('');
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
    setImporting(true);
    try {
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

      const skippedMsg =
        dedupeInFile && prepared.inFileDupCount > 0
          ? ` Removed ${prepared.inFileDupCount} duplicate row(s).`
          : '';
      pushToast(
        `Imported ${prepared.projects.length} Project(s), ${prepared.pos.length} PO(s), ${prepared.payments.length} Payment(s), ${prepared.otherCosts.length} Other Cost(s), and ${prepared.pettyCash.length} Petty Cash row(s).${skippedMsg}`
      );
      resetState();
      onClose();
    } catch {
      pushToast('Import failed while saving records. Please try again.', 'error');
    } finally {
      setImporting(false);
      setProgressLabel('');
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Master Commercial CSV / Excel Template & Import"
      subtitle="Upload one spreadsheet to populate Project Register, PO Register, Payment Register, Other Project Costs, and Petty Cash Ledger together."
      maxWidth="max-w-5xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-slate-500">
            {plan ? (
              <>
                Ready to save <strong>{prepared.totalToSave}</strong> row(s) across registers
                {dedupeInFile && prepared.inFileDupCount > 0 && (
                  <span className="ml-2 font-medium text-teal-700">
                    ({prepared.inFileDupCount} exact duplicate{prepared.inFileDupCount === 1 ? '' : 's'} removed)
                  </span>
                )}
                {plan.totalErrors > 0 && (
                  <span className="ml-2 font-medium text-red-700">
                    ({plan.totalErrors} row error{plan.totalErrors === 1 ? '' : 's'} will be skipped)
                  </span>
                )}
              </>
            ) : (
              'Download a template, fill it in Excel or Google Sheets, or load the attached Master CSV above.'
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
              disabled={importing || loadingFile || !plan || prepared.totalToSave === 0}
              onClick={handleConfirmImport}
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {importing ? progressLabel || 'Importing…' : `Import All (${prepared.totalToSave})`}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Step 1: Download Template / Load Attached Master CSV */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-slate-900">1. Download Template or Load Attached CSV</div>
              <div className="mt-0.5 text-[11px] text-slate-600">
                Includes all columns for <strong>PROJECT</strong>, <strong>PO</strong>, <strong>PAYMENT</strong>, <strong>OTHER COST</strong>, and <strong>PETTY CASH</strong>.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={loadingFile || importing}
                onClick={loadAttachedCsv}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {loadingFile ? 'Loading CSV…' : 'Load Attached Master CSV'}
              </button>
              <button
                type="button"
                onClick={() => downloadCommercialMasterCsvTemplate(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-teal-700 bg-white px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-50"
              >
                <Download className="h-3.5 w-3.5" /> CSV Template
              </button>
              <button
                type="button"
                onClick={() => downloadCommercialMasterCsvTemplate(false)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Download className="h-3.5 w-3.5" /> Blank CSV
              </button>
              <button
                type="button"
                onClick={() => downloadCommercialMasterExcelTemplate(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-700 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" /> Excel Template
              </button>
            </div>
          </div>
          <div className="mt-2.5 flex items-start gap-2 rounded border border-slate-200 bg-white px-2.5 py-2 text-[11px] text-slate-600">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-700" />
            <span>
              Rows are linked automatically in order: <strong>Projects → POs → Payments → Other Costs → Petty Cash</strong>.
              Cancelled POs with blank amounts import cleanly at ₹0. Use <strong>Paid By / Holder</strong> names to match Petty Cash balances with Other Project Costs.
            </span>
          </div>
        </div>

        {/* Step 2: Upload Filled CSV/Excel */}
        <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-white px-4 py-5 text-center transition-colors hover:border-teal-600 hover:bg-teal-50/20">
          <Upload className="mb-1.5 h-5 w-5 text-teal-700" />
          <span className="text-xs font-semibold text-slate-800">
            {loadingFile
              ? 'Reading spreadsheet…'
              : fileName
                ? `Loaded: ${fileName} (${rawRows.length} data row${rawRows.length === 1 ? '' : 's'}) — click to replace`
                : '2. Or upload another filled CSV (.csv) or Excel (.xlsx / .xls)'}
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

        {/* Step 3: Preview & Validation */}
        {plan && (
          <div className="space-y-3">
            {/* Summary Strip */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {[
                { label: 'Projects', count: prepared.projects.length, total: plan.projects.length, cls: 'text-teal-800 bg-teal-50 border-teal-200' },
                { label: 'POs', count: prepared.pos.length, total: plan.pos.length, cls: 'text-sky-800 bg-sky-50 border-sky-200' },
                { label: 'Payments', count: prepared.payments.length, total: plan.payments.length, cls: 'text-emerald-800 bg-emerald-50 border-emerald-200' },
                { label: 'Other Costs', count: prepared.otherCosts.length, total: plan.otherCosts.length, cls: 'text-amber-800 bg-amber-50 border-amber-200' },
                { label: 'Petty Cash', count: prepared.pettyCash.length, total: plan.pettyCash.length, cls: 'text-indigo-800 bg-indigo-50 border-indigo-200' },
                { label: 'Errors', count: plan.totalErrors, total: plan.totalRows, cls: plan.totalErrors > 0 ? 'text-red-800 bg-red-50 border-red-200' : 'text-slate-600 bg-slate-50 border-slate-200' },
              ].map((s) => (
                <div key={s.label} className={`rounded-md border px-2.5 py-2 ${s.cls}`}>
                  <div className="text-[10px] font-medium opacity-80">{s.label}</div>
                  <div className="text-sm font-bold tabular-nums">
                    {s.count}
                    {s.label !== 'Errors' && s.total !== s.count && (
                      <span className="ml-1 text-[10px] font-normal opacity-70">/ {s.total}</span>
                    )}
                  </div>
                </div>
              ))}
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

            {/* Filter tabs + Duplicate strategy */}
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
                <span className="text-[11px] text-slate-600">If already in app:</span>
                <select
                  value={strategy}
                  onChange={(e) => setStrategy(e.target.value as MasterDuplicateStrategy)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                >
                  <option value="skip">Skip existing</option>
                  <option value="update">Update existing</option>
                  <option value="import_new">Import as new</option>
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
            <div className="max-h-64 overflow-auto rounded-md border border-slate-200">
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
                        No rows in this section.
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
                                Already exists ({strategy === 'skip' ? 'will skip' : strategy === 'update' ? 'will update' : 'import as new'})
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
