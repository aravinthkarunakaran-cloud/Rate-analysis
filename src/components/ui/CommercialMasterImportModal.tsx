import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Info,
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

interface CommercialMasterImportModalProps {
  open: boolean;
  onClose: () => void;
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
  const [activeTab, setActiveTab] = useState<PreviewTab>('all');
  const [importing, setImporting] = useState(false);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseCommercialSpreadsheet(file);
      setFileName(file.name);
      setRawRows(parsed.rows);
      setActiveTab('all');
    } catch {
      pushToast('Could not read file. Please upload a valid .csv, .xlsx, or .xls file.', 'error');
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

  const counts = useMemo(() => {
    if (!plan) {
      return {
        projects: 0,
        pos: 0,
        payments: 0,
        otherCosts: 0,
        pettyCash: 0,
        totalToSave: 0,
      };
    }
    const projects = extractRecordsToSave(plan.projects, strategy).length;
    const pos = extractRecordsToSave(plan.pos, strategy).length;
    const pays = extractRecordsToSave(plan.payments, strategy).length;
    const costs = extractRecordsToSave(plan.otherCosts, strategy).length;
    const pcs = extractRecordsToSave(plan.pettyCash, strategy).length;
    return {
      projects,
      pos,
      payments: pays,
      otherCosts: costs,
      pettyCash: pcs,
      totalToSave: projects + pos + pays + costs + pcs,
    };
  }, [plan, strategy]);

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
  };

  const handleClose = () => {
    if (importing) return;
    resetState();
    onClose();
  };

  const handleConfirmImport = async () => {
    if (!plan || counts.totalToSave === 0) {
      pushToast('No valid rows ready to import.', 'warning');
      return;
    }
    setImporting(true);
    try {
      const projectsToSave = extractRecordsToSave(plan.projects, strategy);
      const posToSave = extractRecordsToSave(plan.pos, strategy);
      const paymentsToSave = extractRecordsToSave(plan.payments, strategy);
      const costsToSave = extractRecordsToSave(plan.otherCosts, strategy);
      const pettyToSave = extractRecordsToSave(plan.pettyCash, strategy);

      if (projectsToSave.length > 0) await bulkImportCommercialProjects(projectsToSave);
      if (posToSave.length > 0) await bulkImportPurchaseOrders(posToSave);
      if (paymentsToSave.length > 0) await bulkImportPayments(paymentsToSave);
      if (costsToSave.length > 0) await bulkImportOtherCosts(costsToSave);
      if (pettyToSave.length > 0) await bulkImportPettyCashEntries(pettyToSave);

      pushToast(
        `Imported ${projectsToSave.length} Project(s), ${posToSave.length} PO(s), ${paymentsToSave.length} Payment(s), ${costsToSave.length} Other Cost(s), and ${pettyToSave.length} Petty Cash row(s).`
      );
      resetState();
      onClose();
    } catch {
      pushToast('Import failed while saving records. Please try again.', 'error');
    } finally {
      setImporting(false);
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
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div className="text-[11px] text-slate-500">
            {plan ? (
              <>
                Ready to save <strong>{counts.totalToSave}</strong> row(s) across registers
                {plan.totalErrors > 0 && (
                  <span className="ml-2 font-medium text-red-700">
                    ({plan.totalErrors} row error{plan.totalErrors === 1 ? '' : 's'} will be skipped)
                  </span>
                )}
              </>
            ) : (
              'Download a template, fill it in Excel or Google Sheets, then upload it above.'
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleClose}
              className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={importing || !plan || counts.totalToSave === 0}
              onClick={handleConfirmImport}
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {importing ? 'Importing…' : `Import All (${counts.totalToSave})`}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Step 1: Download Template */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-slate-900">1. Download Unified Template</div>
              <div className="mt-0.5 text-[11px] text-slate-600">
                Includes all columns for <strong>PROJECT</strong>, <strong>PO</strong>, <strong>PAYMENT</strong>, <strong>OTHER COST</strong>, and <strong>PETTY CASH</strong>.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => downloadCommercialMasterCsvTemplate(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-teal-700 bg-white px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-50"
              >
                <Download className="h-3.5 w-3.5" /> CSV Template (with Samples)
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
                <FileSpreadsheet className="h-3.5 w-3.5" /> Excel Template + Guide
              </button>
            </div>
          </div>
          <div className="mt-2.5 flex items-start gap-2 rounded border border-slate-200 bg-white px-2.5 py-2 text-[11px] text-slate-600">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-700" />
            <span>
              Rows are linked automatically in order: <strong>Projects → POs → Payments → Other Costs → Petty Cash</strong>.
              Use the same <strong>Project Code</strong> to link POs/payments/costs to new projects inside the same CSV, and the same <strong>Paid By / Holder</strong> name to match Petty Cash balances with Other Project Costs.
            </span>
          </div>
        </div>

        {/* Step 2: Upload Filled CSV/Excel */}
        <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-white px-4 py-6 text-center transition-colors hover:border-teal-600 hover:bg-teal-50/20">
          <Upload className="mb-2 h-6 w-6 text-teal-700" />
          <span className="text-xs font-semibold text-slate-800">
            {fileName
              ? `Loaded: ${fileName} (${rawRows.length} data row${rawRows.length === 1 ? '' : 's'}) — click to replace`
              : '2. Upload filled CSV (.csv) or Excel (.xlsx / .xls)'}
          </span>
          <span className="mt-1 text-[11px] text-slate-400">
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
                { label: 'Projects', count: counts.projects, total: plan.projects.length, cls: 'text-teal-800 bg-teal-50 border-teal-200' },
                { label: 'POs', count: counts.pos, total: plan.pos.length, cls: 'text-sky-800 bg-sky-50 border-sky-200' },
                { label: 'Payments', count: counts.payments, total: plan.payments.length, cls: 'text-emerald-800 bg-emerald-50 border-emerald-200' },
                { label: 'Other Costs', count: counts.otherCosts, total: plan.otherCosts.length, cls: 'text-amber-800 bg-amber-50 border-amber-200' },
                { label: 'Petty Cash', count: counts.pettyCash, total: plan.pettyCash.length, cls: 'text-indigo-800 bg-indigo-50 border-indigo-200' },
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
                <span className="text-[11px] text-slate-600">If duplicate:</span>
                <select
                  value={strategy}
                  onChange={(e) => setStrategy(e.target.value as MasterDuplicateStrategy)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                >
                  <option value="skip">Skip duplicate</option>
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
                      return (
                        <tr key={`${r.recordType}-${r.rowNumber}`} className={r.errors.length > 0 ? 'bg-red-50/40' : ''}>
                          <td className="px-2.5 py-1.5 tabular-nums text-slate-500">{r.rowNumber}</td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap">
                            <span className={`rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${badge.cls}`}>
                              {badge.label}
                            </span>
                          </td>
                          <td className="px-2.5 py-1.5 font-medium text-slate-800">{r.label}</td>
                          <td className="px-2.5 py-1.5">
                            {r.errors.length > 0 ? (
                              <span className="text-red-700">{r.errors.join(' ')}</span>
                            ) : r.isDuplicate ? (
                              <span className="text-amber-700">
                                Duplicate ({strategy === 'skip' ? 'will skip' : strategy === 'update' ? 'will update' : 'import as new'})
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
          </div>
        )}
      </div>
    </Modal>
  );
};
