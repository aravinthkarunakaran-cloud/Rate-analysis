import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import { Modal } from './Modal';
import { useApp } from '../../context/AppContext';
import {
  autoDetectQuoteColumnMapping,
  buildQuoteImportPreview,
  downloadQuoteImportTemplate,
  QUOTE_IMPORT_FIELDS,
  readQuoteSpreadsheetFile,
  resolveQuoteImportBatch,
  type QuoteDuplicateStrategy,
  type QuoteImportPreviewRow,
  type QuoteImportResultSummary,
  type RawSpreadsheetData,
} from '../../services/quoteExportService';
import { formatInr } from '../../utils/quoteCalculations';

interface QuoteImportModalProps {
  open: boolean;
  onClose: () => void;
}

type Step = 'upload' | 'map' | 'preview' | 'importing' | 'done';

export const QuoteImportModal: React.FC<QuoteImportModalProps> = ({ open, onClose }) => {
  const { quotes, customColumns, settings, bulkImportQuotes, pushToast } = useApp();
  const quoteCustomCols = useMemo(
    () => customColumns.filter((c) => c.scope === 'quote'),
    [customColumns]
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>('upload');
  const [fileName, setFileName] = useState('');
  const [rawData, setRawData] = useState<RawSpreadsheetData | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [previewRows, setPreviewRows] = useState<QuoteImportPreviewRow[]>([]);
  const [duplicateStrategy, setDuplicateStrategy] = useState<QuoteDuplicateStrategy>('skip');
  const [progress, setProgress] = useState(0);
  const [summary, setSummary] = useState<QuoteImportResultSummary | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const reset = () => {
    setStep('upload');
    setFileName('');
    setRawData(null);
    setMapping({});
    setPreviewRows([]);
    setDuplicateStrategy('skip');
    setProgress(0);
    setSummary(null);
    setErrorMsg('');
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    try {
      const parsed = await readQuoteSpreadsheetFile(file);
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        setErrorMsg('No header or data rows were detected in the uploaded file.');
        return;
      }
      setFileName(file.name);
      setRawData(parsed);
      setMapping(autoDetectQuoteColumnMapping(parsed.headers, quoteCustomCols));
      setStep('map');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not parse spreadsheet file. Use .xlsx, .xls, or .csv.'
      );
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleBuildPreview = () => {
    if (!rawData) return;
    if (!mapping.firmName || !mapping.projectName) {
      setErrorMsg('Map both Firm Name and Project Name before continuing.');
      return;
    }
    setErrorMsg('');
    const rows = buildQuoteImportPreview(rawData.rows, mapping, {
      existingQuotes: quotes,
      customColumns: quoteCustomCols,
      defaultGstRate: settings.defaultQuoteGstRate ?? 18,
    });
    setPreviewRows(rows);
    setStep('preview');
  };

  const toggleRowSkip = (idx: number) => {
    setPreviewRows((prev) =>
      prev.map((r, i) => (i === idx ? { ...r, skip: !r.skip } : r))
    );
  };

  const updateRowField = (idx: number, field: 'firmName' | 'projectName', value: string) => {
    setPreviewRows((prev) =>
      prev.map((r, i) => {
        if (i !== idx) return r;
        const nextRec = { ...r.record, [field]: value };
        const nextErrors = r.errors.filter((err) => {
          if (field === 'firmName' && err.includes('Firm Name')) return !value.trim();
          if (field === 'projectName' && err.includes('Project Name')) return !value.trim();
          return true;
        });
        return {
          ...r,
          record: nextRec,
          errors: nextErrors,
          skip: nextErrors.length > 0 ? true : false,
        };
      })
    );
  };

  const handleExecuteImport = async () => {
    setStep('importing');
    setProgress(10);
    try {
      const { recordsToSave, summary: nextSummary } = resolveQuoteImportBatch(
        previewRows,
        quotes,
        duplicateStrategy
      );
      if (recordsToSave.length > 0) {
        const chunkSize = 100;
        for (let i = 0; i < recordsToSave.length; i += chunkSize) {
          const chunk = recordsToSave.slice(i, i + chunkSize);
          await bulkImportQuotes(chunk);
          setProgress(10 + Math.round(((i + chunk.length) / recordsToSave.length) * 90));
        }
      } else {
        setProgress(100);
      }
      setSummary(nextSummary);
      setStep('done');
      pushToast(
        `Quote import complete: ${nextSummary.imported} added, ${nextSummary.updated} updated, ${nextSummary.skipped} skipped.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Import failed unexpectedly.');
      setStep('preview');
    }
  };

  const errorCount = previewRows.filter((r) => r.errors.length > 0).length;
  const dupCount = previewRows.filter((r) => r.isDuplicate).length;
  const activeValidCount = previewRows.filter((r) => !r.skip && r.errors.length === 0).length;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Import Quotes from Excel / CSV"
      subtitle="Supports .xlsx, .xls, and .csv with column mapping, Excel serial date parsing, validation, and duplicate control."
      maxWidth="max-w-5xl"
      footer={
        <>
          {step === 'map' && (
            <>
              <button
                type="button"
                onClick={reset}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Choose Different File
              </button>
              <button
                type="button"
                onClick={handleBuildPreview}
                className="rounded-md bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
              >
                Preview & Validate Rows
              </button>
            </>
          )}
          {step === 'preview' && (
            <>
              <button
                type="button"
                onClick={() => setStep('map')}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Back to Mapping
              </button>
              <button
                type="button"
                onClick={handleExecuteImport}
                disabled={previewRows.length === 0}
                className="rounded-md bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                Confirm Import ({activeValidCount} ready)
              </button>
            </>
          )}
          {(step === 'upload' || step === 'done') && (
            <button
              type="button"
              onClick={handleClose}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {step === 'done' ? 'Done' : 'Cancel'}
            </button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {errorMsg && (
          <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Step 1: Upload */}
        {step === 'upload' && (
          <div className="space-y-4">
            <div className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-12 text-center">
              <FileSpreadsheet className="h-10 w-10 text-teal-700" />
              <p className="mt-3 text-sm font-semibold text-slate-900">
                Upload your Excel or CSV quote tracker
              </p>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                Accepts .xlsx, .xls, and .csv files. Blank rows are ignored automatically, Excel serial dates are converted cleanly, and existing records are never overwritten without confirmation.
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFilePicked}
                className="hidden"
              />
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Select Spreadsheet File
                </button>
                <button
                  type="button"
                  onClick={() => downloadQuoteImportTemplate(customColumns)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download CSV Template
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Step 2: Column Mapping */}
        {step === 'map' && rawData && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
              <span>
                File: <strong>{fileName}</strong>
                {rawData.sheetName ? ` · Sheet: ${rawData.sheetName}` : ''}
              </span>
              <span className="font-mono text-slate-500">
                {rawData.headers.length} column(s) · {rawData.rows.length} row(s)
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {QUOTE_IMPORT_FIELDS.map((field) => (
                <div key={field.key}>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {field.label} {field.required && <span className="text-red-600">*</span>}
                  </label>
                  <select
                    value={mapping[field.key] || ''}
                    onChange={(e) => setMapping((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-teal-700 focus:outline-none"
                  >
                    <option value="">— Do not import —</option>
                    {rawData.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            {quoteCustomCols.length > 0 && (
              <div className="border-t border-slate-200 pt-4">
                <h4 className="mb-2.5 text-xs font-semibold text-slate-800">
                  Custom Quote Columns ({quoteCustomCols.length})
                </h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {quoteCustomCols.map((col) => (
                    <div key={col.id}>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        {col.name}{' '}
                        <span className="font-normal text-slate-400">({col.dataType})</span>
                      </label>
                      <select
                        value={mapping[`custom:${col.id}`] || ''}
                        onChange={(e) =>
                          setMapping((prev) => ({ ...prev, [`custom:${col.id}`]: e.target.value }))
                        }
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-teal-700 focus:outline-none"
                      >
                        <option value="">— Do not import —</option>
                        {rawData.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Step 3: Preview & Duplicate Resolution */}
        {step === 'preview' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-4">
                <span className="font-medium text-slate-800">
                  Total Rows: <strong>{previewRows.length}</strong>
                </span>
                <span className="font-medium text-teal-800">
                  Ready: <strong>{activeValidCount}</strong>
                </span>
                {dupCount > 0 && (
                  <span className="font-medium text-amber-800">
                    Duplicates: <strong>{dupCount}</strong>
                  </span>
                )}
                {errorCount > 0 && (
                  <span className="font-medium text-red-700">
                    Errors: <strong>{errorCount}</strong>
                  </span>
                )}
              </div>

              {dupCount > 0 && (
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-slate-700">On Duplicate:</label>
                  <select
                    value={duplicateStrategy}
                    onChange={(e) => setDuplicateStrategy(e.target.value as QuoteDuplicateStrategy)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
                  >
                    <option value="skip">Skip Duplicates (Safe)</option>
                    <option value="update">Update Existing Records</option>
                    <option value="import_new">Import as New Quote ID</option>
                  </select>
                </div>
              )}
            </div>

            <div className="max-h-[380px] overflow-auto rounded-md border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-100 text-[11px] font-semibold text-slate-700">
                  <tr>
                    <th className="px-2.5 py-2 w-10">Skip</th>
                    <th className="px-2.5 py-2 w-12">Row</th>
                    <th className="px-2.5 py-2">Quote ID</th>
                    <th className="px-2.5 py-2">Firm Name</th>
                    <th className="px-2.5 py-2">Project Name</th>
                    <th className="px-2.5 py-2">Ver / Status</th>
                    <th className="px-2.5 py-2 text-right">Total (INR)</th>
                    <th className="px-2.5 py-2">Validation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {previewRows.slice(0, 250).map((row, idx) => (
                    <tr
                      key={row.rowNumber}
                      className={
                        row.errors.length > 0
                          ? 'bg-red-50/40'
                          : row.isDuplicate
                            ? 'bg-amber-50/40'
                            : row.skip
                              ? 'opacity-50'
                              : ''
                      }
                    >
                      <td className="px-2.5 py-2 text-center">
                        <input
                          type="checkbox"
                          checked={row.skip}
                          onChange={() => toggleRowSkip(idx)}
                          className="accent-teal-700"
                        />
                      </td>
                      <td className="px-2.5 py-2 font-mono text-slate-500">{row.rowNumber}</td>
                      <td className="px-2.5 py-2 font-mono font-medium text-slate-900">
                        {row.record.quoteId}
                      </td>
                      <td className="px-2.5 py-2">
                        {row.errors.some((e) => e.includes('Firm Name')) ? (
                          <input
                            type="text"
                            value={row.record.firmName}
                            placeholder="Required"
                            onChange={(e) => updateRowField(idx, 'firmName', e.target.value)}
                            className="w-32 rounded border border-red-400 px-1.5 py-0.5 text-xs"
                          />
                        ) : (
                          row.record.firmName
                        )}
                      </td>
                      <td className="px-2.5 py-2">
                        {row.errors.some((e) => e.includes('Project Name')) ? (
                          <input
                            type="text"
                            value={row.record.projectName}
                            placeholder="Required"
                            onChange={(e) => updateRowField(idx, 'projectName', e.target.value)}
                            className="w-36 rounded border border-red-400 px-1.5 py-0.5 text-xs"
                          />
                        ) : (
                          row.record.projectName
                        )}
                      </td>
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <span className="font-mono text-[11px]">{row.record.boqVersion}</span> ·{' '}
                        {row.record.status}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                        {formatInr(row.record.totalValue, 0)}
                      </td>
                      <td className="px-2.5 py-2 max-w-[230px]">
                        {row.errors.length > 0 && (
                          <div className="flex items-start gap-1 text-[11px] text-red-700">
                            <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                            <span>{row.errors.join(' ')}</span>
                          </div>
                        )}
                        {row.isDuplicate && (
                          <div className="flex items-start gap-1 text-[11px] text-amber-800">
                            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                            <span>{row.duplicateReason}</span>
                          </div>
                        )}
                        {row.warnings.length > 0 && (
                          <div className="text-[11px] text-slate-500">{row.warnings.join(' ')}</div>
                        )}
                        {row.errors.length === 0 && !row.isDuplicate && row.warnings.length === 0 && (
                          <span className="text-[11px] text-teal-700">OK</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {previewRows.length > 250 && (
                <div className="border-t border-slate-200 bg-slate-50 px-3 py-2 text-center text-[11px] text-slate-500">
                  Showing first 250 of {previewRows.length} rows. All {previewRows.length} rows will be processed on import.
                </div>
              )}
            </div>
          </div>
        )}

        {/* Step 4: Progress */}
        {step === 'importing' && (
          <div className="py-12 text-center space-y-4">
            <p className="text-sm font-semibold text-slate-900">Importing quote records…</p>
            <div className="mx-auto h-2.5 w-full max-w-md overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full bg-teal-700 transition-all duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="font-mono text-xs text-slate-500">{progress}%</p>
          </div>
        )}

        {/* Step 5: Summary */}
        {step === 'done' && summary && (
          <div className="py-6 text-center space-y-4">
            <CheckCircle2 className="mx-auto h-10 w-10 text-teal-700" />
            <h3 className="text-base font-semibold text-slate-900">Import Complete</h3>
            <div className="mx-auto grid max-w-md grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
              <div className="rounded-md border border-teal-200 bg-teal-50 p-3">
                <div className="font-mono text-lg font-bold text-teal-900">{summary.imported}</div>
                <div className="text-teal-700">Imported</div>
              </div>
              <div className="rounded-md border border-blue-200 bg-blue-50 p-3">
                <div className="font-mono text-lg font-bold text-blue-900">{summary.updated}</div>
                <div className="text-blue-700">Updated</div>
              </div>
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3">
                <div className="font-mono text-lg font-bold text-amber-900">{summary.skipped}</div>
                <div className="text-amber-700">Skipped</div>
              </div>
              <div className="rounded-md border border-red-200 bg-red-50 p-3">
                <div className="font-mono text-lg font-bold text-red-900">{summary.failed}</div>
                <div className="text-red-700">Failed</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
