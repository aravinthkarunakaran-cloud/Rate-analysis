import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  BulkAnalysisParseResult,
  downloadAnalysisBulkTemplate,
  parseBulkAnalysesFromSpreadsheet,
  parseSpreadsheetFile,
} from '../../services/excelService';
import { calculateAnalysis } from '../../utils/calculations';
import { formatCurrency } from '../../utils/formatters';
import { Modal } from './Modal';

interface BulkAnalysisImportModalProps {
  open: boolean;
  onClose: () => void;
}

export const BulkAnalysisImportModal: React.FC<BulkAnalysisImportModalProps> = ({
  open,
  onClose,
}) => {
  const {
    analyses,
    materials,
    labour,
    customColumns,
    settings,
    bulkImportAnalyses,
    pushToast,
  } = useApp();

  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState<BulkAnalysisParseResult | null>(null);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [error, setError] = useState('');
  const [isImporting, setIsImporting] = useState(false);

  const reset = () => {
    setFileName('');
    setResult(null);
    setError('');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const parsed = await parseSpreadsheetFile(file);
      const grouped = parseBulkAnalysesFromSpreadsheet(parsed, {
        existingAnalyses: analyses,
        materials,
        labour,
        customColumns,
        defaultPreparedBy: settings.defaultPreparedBy,
      });
      setFileName(file.name);
      setResult(grouped);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse spreadsheet file.');
      setResult(null);
      setFileName('');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const recordsToImport = useMemo(() => {
    if (!result) return [];
    return skipDuplicates
      ? result.items.filter((i) => !i.isDuplicate).map((i) => i.record)
      : result.items.map((i) => i.record);
  }, [result, skipDuplicates]);

  const handleConfirm = async () => {
    if (recordsToImport.length === 0) return;
    setIsImporting(true);
    try {
      await bulkImportAnalyses(recordsToImport);
      reset();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        reset();
        onClose();
      }}
      title="Bulk Upload Rate Analyses (CSV / Excel)"
      subtitle="Each row represents one resource line. Rows sharing the same Analysis Code (or Item Description) are grouped into one Rate Analysis sheet."
      maxWidth="max-w-4xl"
      footer={
        <>
          <button
            type="button"
            onClick={() => {
              reset();
              onClose();
            }}
            disabled={isImporting}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isImporting || recordsToImport.length === 0}
            onClick={handleConfirm}
            className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
          >
            {isImporting
              ? 'Importing…'
              : `Import ${recordsToImport.length} Rate Analys${recordsToImport.length === 1 ? 'is' : 'es'}`}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        {/* Template download bar */}
        <div className="flex flex-col justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 p-3.5 sm:flex-row sm:items-center">
          <div className="text-xs text-slate-700">
            <div className="font-semibold text-slate-900">Start with the standard template</div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Includes 2 sample Rate Analyses (multi-row material &amp; labour breakdowns + Overhead/Profit %) ready to edit in Excel or Google Sheets.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                downloadAnalysisBulkTemplate('csv');
                pushToast('Downloaded CSV bulk upload template.');
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              CSV Template
            </button>
            <button
              type="button"
              onClick={() => {
                downloadAnalysisBulkTemplate('xlsx');
                pushToast('Downloaded Excel bulk upload template.');
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Excel Template
            </button>
          </div>
        </div>

        {/* Upload Drop Zone */}
        <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-slate-300 bg-white px-6 py-6 text-center">
          <FileSpreadsheet className="h-6 w-6 text-slate-400" />
          <p className="mt-2 text-xs font-medium text-slate-700">
            {fileName
              ? `Loaded: ${fileName} · ${result?.items.length ?? 0} rate analysis group(s) detected`
              : 'Upload a filled .csv, .xlsx, or .xls Rate Analysis workbook'}
          </p>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" />
            {fileName ? 'Choose Different File' : 'Browse CSV / Excel'}
          </button>
        </div>

        {result && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
              <div className="text-slate-700">
                Grouped analyses: <strong className="font-mono">{result.items.length}</strong>
                {' · '}
                Duplicates found:{' '}
                <strong className="font-mono text-amber-700">{result.duplicateCount}</strong>
                {' · '}
                Linked library rows:{' '}
                <strong className="font-mono text-teal-700">{result.linkedRowCount}</strong>
                {' · '}
                Warnings:{' '}
                <strong className="font-mono text-red-700">{result.warnings.length}</strong>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                  className="accent-teal-700"
                />
                Skip duplicates already in register
              </label>
            </div>

            {result.items.length > 0 && (
              <div className="max-h-72 overflow-auto rounded-md border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 font-semibold whitespace-nowrap">Code</th>
                      <th className="min-w-[220px] px-3 py-2 font-semibold">Item Description</th>
                      <th className="px-3 py-2 font-semibold whitespace-nowrap">Unit</th>
                      <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Rows</th>
                      <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Direct Cost</th>
                      <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Final Rate</th>
                      <th className="px-3 py-2 font-semibold whitespace-nowrap">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {result.items.map(({ record, isDuplicate, duplicateReason }) => {
                      const calc = calculateAnalysis(record, customColumns);
                      const willSkip = isDuplicate && skipDuplicates;
                      return (
                        <tr key={record.id} className={willSkip ? 'bg-slate-50/70 opacity-60' : ''}>
                          <td className="px-3 py-2 font-mono text-[11px] font-medium text-slate-700 whitespace-nowrap">
                            {record.analysisCode}
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-medium text-slate-900">{record.itemDescription}</div>
                            {record.projectName && (
                              <div className="text-[11px] text-slate-500">{record.projectName}</div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{record.unit}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                            {record.rows.length}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatCurrency(calc.directCost, settings)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                            {formatCurrency(calc.finalUnitRate, settings)}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {isDuplicate ? (
                              <span
                                className="text-[11px] font-medium text-amber-700"
                                title={duplicateReason}
                              >
                                {willSkip ? 'Skip (Duplicate)' : 'Import Copy'}
                              </span>
                            ) : (
                              <span className="text-[11px] font-medium text-teal-700">Import</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {result.warnings.length > 0 && (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" /> Row validation notices
                </div>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[11px]">
                  {result.warnings.slice(0, 6).map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                  {result.warnings.length > 6 && (
                    <li>…and {result.warnings.length - 6} more warnings</li>
                  )}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
};
