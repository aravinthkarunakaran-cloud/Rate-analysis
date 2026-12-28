import React, { useMemo, useState } from 'react';
import { Upload } from 'lucide-react';
import { Modal } from './Modal';
import { useApp } from '../../context/AppContext';
import {
  autoMapCommercialHeaders,
  buildCommercialImportPreview,
  COMMERCIAL_IMPORT_SCHEMAS,
  parseCommercialSpreadsheet,
  type CommercialDuplicateStrategy,
  type CommercialImportEntity,
} from '../../services/commercialExportService';

interface CommercialImportModalProps {
  open: boolean;
  onClose: () => void;
  entity: CommercialImportEntity;
}

const ENTITY_LABEL: Record<CommercialImportEntity, string> = {
  projects: 'Projects',
  pos: 'Purchase Orders',
  payments: 'Payments',
  other_costs: 'Other Project Costs',
};

export const CommercialImportModal: React.FC<CommercialImportModalProps> = ({
  open,
  onClose,
  entity,
}) => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    bulkImportCommercialProjects,
    bulkImportPurchaseOrders,
    bulkImportPayments,
    bulkImportOtherCosts,
    pushToast,
  } = useApp();

  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, unknown>[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [strategy, setStrategy] = useState<CommercialDuplicateStrategy>('skip');
  const [fileName, setFileName] = useState('');
  const [importing, setImporting] = useState(false);

  const schema = COMMERCIAL_IMPORT_SCHEMAS[entity];

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const parsed = await parseCommercialSpreadsheet(file);
    setHeaders(parsed.headers);
    setRawRows(parsed.rows);
    setMapping(autoMapCommercialHeaders(entity, parsed.headers));
    e.target.value = '';
  };

  const preview = useMemo(() => {
    if (rawRows.length === 0) return [];
    const res = buildCommercialImportPreview(entity, rawRows, mapping, {
      projects: commercialProjects,
      purchaseOrders,
      payments,
      otherCosts,
    });
    return (
      res.projects ||
      res.pos ||
      res.payments ||
      res.other_costs ||
      []
    );
  }, [entity, rawRows, mapping, commercialProjects, purchaseOrders, payments, otherCosts]);

  const errorCount = preview.filter((r) => r.errors.length > 0).length;
  const dupCount = preview.filter((r) => r.isDuplicate).length;

  const handleConfirm = async () => {
    const valid = preview.filter((r) => r.errors.length === 0);
    if (valid.length === 0) {
      pushToast('No valid rows to import.', 'warning');
      return;
    }
    setImporting(true);
    try {
      const toSave = valid
        .filter((r) => !(r.isDuplicate && strategy === 'skip'))
        .map((r) => {
          if (r.isDuplicate && strategy === 'update' && r.existingId) {
            return { ...r.record, id: r.existingId };
          }
          return r.record;
        });

      if (entity === 'projects') {
        await bulkImportCommercialProjects(toSave as typeof commercialProjects);
      } else if (entity === 'pos') {
        await bulkImportPurchaseOrders(toSave as typeof purchaseOrders);
      } else if (entity === 'payments') {
        await bulkImportPayments(toSave as typeof payments);
      } else {
        await bulkImportOtherCosts(toSave as typeof otherCosts);
      }
      pushToast(
        `Imported ${toSave.length} ${ENTITY_LABEL[entity]} record(s) (${valid.length - toSave.length} skipped).`
      );
      setHeaders([]);
      setRawRows([]);
      setFileName('');
      onClose();
    } finally {
      setImporting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Import ${ENTITY_LABEL[entity]} from Excel / CSV`}
      subtitle="Upload .xlsx, .xls, or .csv, map columns, review validation errors, and choose duplicate handling."
      maxWidth="max-w-4xl"
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={importing || rawRows.length === 0}
            onClick={handleConfirm}
            className="rounded-md bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {importing ? 'Importing…' : `Import Valid Rows (${preview.length - errorCount})`}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <label className="flex cursor-pointer flex-col items-center justify-center rounded-md border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center hover:border-teal-600">
          <Upload className="mb-2 h-6 w-6 text-slate-400" />
          <span className="text-xs font-medium text-slate-700">
            {fileName ? `Loaded: ${fileName} (${rawRows.length} rows)` : 'Choose Excel (.xlsx / .xls) or CSV file'}
          </span>
          <span className="mt-1 text-[11px] text-slate-400">
            First non-empty header row is auto-detected.
          </span>
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleFile}
            className="sr-only"
          />
        </label>

        {headers.length > 0 && (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {schema.map((spec) => (
                <div key={spec.key}>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">
                    {spec.label} {spec.required && <span className="text-red-600">*</span>}
                  </label>
                  <select
                    value={mapping[spec.key] || ''}
                    onChange={(e) =>
                      setMapping((prev) => ({ ...prev, [spec.key]: e.target.value }))
                    }
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
                  >
                    <option value="">— Skip / Default —</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <div className="text-slate-700">
                Total: <strong>{preview.length}</strong> · Errors:{' '}
                <strong className={errorCount > 0 ? 'text-red-700' : 'text-emerald-700'}>
                  {errorCount}
                </strong>{' '}
                · Duplicates: <strong className="text-amber-700">{dupCount}</strong>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-slate-600">If duplicate:</span>
                <select
                  value={strategy}
                  onChange={(e) => setStrategy(e.target.value as CommercialDuplicateStrategy)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="skip">Skip duplicate</option>
                  <option value="update">Update existing</option>
                  <option value="import_new">Import as new</option>
                </select>
              </div>
            </div>

            <div className="max-h-56 overflow-auto rounded-md border border-slate-200">
              <table className="w-full border-collapse text-[11px]">
                <thead className="sticky top-0 bg-slate-100 text-slate-700">
                  <tr>
                    <th className="px-2.5 py-1.5 text-left font-semibold">Row</th>
                    <th className="px-2.5 py-1.5 text-left font-semibold">Record Preview</th>
                    <th className="px-2.5 py-1.5 text-left font-semibold">Validation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {preview.slice(0, 60).map((r) => (
                    <tr key={r.rowNumber}>
                      <td className="px-2.5 py-1.5 tabular-nums text-slate-500">{r.rowNumber}</td>
                      <td className="px-2.5 py-1.5 font-medium text-slate-800">{r.label}</td>
                      <td className="px-2.5 py-1.5">
                        {r.errors.length > 0 ? (
                          <span className="text-red-700">{r.errors.join(' ')}</span>
                        ) : r.isDuplicate ? (
                          <span className="text-amber-700">Duplicate ({strategy})</span>
                        ) : r.warnings.length > 0 ? (
                          <span className="text-amber-700">{r.warnings.join(' ')}</span>
                        ) : (
                          <span className="text-emerald-700">Ready</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};
