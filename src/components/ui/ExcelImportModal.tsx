import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, FileSpreadsheet, Upload } from 'lucide-react';
import { LabourRecord, MaterialRecord } from '../../types';
import { Modal } from './Modal';
import { useApp } from '../../context/AppContext';
import { parseSpreadsheetFile, ParsedSpreadsheet } from '../../services/excelService';
import {
  findSimilarLabour,
  findSimilarMaterials,
  generateNextCode,
  generateUid,
  nowIso,
  toNumeric,
} from '../../utils/formatters';

interface ExcelImportModalProps {
  open: boolean;
  onClose: () => void;
  scope: 'material' | 'labour';
}

const MATERIAL_FIELDS = [
  { key: 'materialCode', label: 'Material ID' },
  { key: 'name', label: 'Material Name *' },
  { key: 'specification', label: 'Specification' },
  { key: 'category', label: 'Category' },
  { key: 'unit', label: 'Unit' },
  { key: 'baseRate', label: 'Base Rate *' },
  { key: 'gstPercent', label: 'GST %' },
  { key: 'supplier', label: 'Supplier / Vendor' },
  { key: 'brand', label: 'Brand' },
  { key: 'remarks', label: 'Remarks' },
];

const LABOUR_FIELDS = [
  { key: 'labourCode', label: 'Labour ID' },
  { key: 'description', label: 'Labour Description *' },
  { key: 'trade', label: 'Trade / Category' },
  { key: 'unit', label: 'Unit' },
  { key: 'baseRate', label: 'Base Labour Rate *' },
  { key: 'productivity', label: 'Productivity' },
  { key: 'rateBasis', label: 'Rate Basis' },
  { key: 'contractor', label: 'Contractor / Agency' },
  { key: 'remarks', label: 'Remarks' },
];

export const ExcelImportModal: React.FC<ExcelImportModalProps> = ({
  open,
  onClose,
  scope,
}) => {
  const { materials, labour, bulkImportMaterials, bulkImportLabour, customColumns } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);

  const [parsed, setParsed] = useState<ParsedSpreadsheet | null>(null);
  const [fileName, setFileName] = useState('');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [skipDuplicates, setSkipDuplicates] = useState(true);

  const scopedCols = useMemo(
    () => customColumns.filter((c) => c.scope === scope),
    [customColumns, scope]
  );

  const targetFields = useMemo(() => {
    const base = scope === 'material' ? MATERIAL_FIELDS : LABOUR_FIELDS;
    return [
      ...base,
      ...scopedCols.map((c) => ({ key: `cf:${c.id}`, label: `${c.name} (Custom)` })),
    ];
  }, [scope, scopedCols]);

  const reset = () => {
    setParsed(null);
    setFileName('');
    setMapping({});
    setError('');
  };

  const autoMap = (headers: string[]) => {
    const next: Record<string, string> = {};
    for (const f of targetFields) {
      const targetNorm = f.label.replace('*', '').replace('(Custom)', '').trim().toLowerCase();
      const match = headers.find((h) => {
        const hn = h.toLowerCase().trim();
        return hn === targetNorm || hn.includes(targetNorm) || targetNorm.includes(hn);
      });
      if (match) next[f.key] = match;
    }
    return next;
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const result = await parseSpreadsheetFile(file);
      setParsed(result);
      setFileName(file.name);
      setMapping(autoMap(result.headers));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read spreadsheet.');
      setParsed(null);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const preview = useMemo(() => {
    if (!parsed) return { validCount: 0, duplicateCount: 0, invalidRows: [] as string[] };
    const invalidRows: string[] = [];
    let validCount = 0;
    let duplicateCount = 0;

    parsed.rows.forEach((row, idx) => {
      const titleCol = scope === 'material' ? mapping.name : mapping.description;
      const codeCol = scope === 'material' ? mapping.materialCode : mapping.labourCode;
      const titleVal = titleCol ? String(row[titleCol] ?? '').trim() : '';
      const codeVal = codeCol ? String(row[codeCol] ?? '').trim() : '';
      if (!titleVal) {
        invalidRows.push(`Row ${idx + 2}: missing ${scope === 'material' ? 'Material Name' : 'Labour Description'}`);
        return;
      }
      const isDup =
        scope === 'material'
          ? findSimilarMaterials(titleVal, codeVal, materials).length > 0
          : findSimilarLabour(titleVal, codeVal, labour).length > 0;
      if (isDup) duplicateCount++;
      validCount++;
    });

    return { validCount, duplicateCount, invalidRows };
  }, [parsed, mapping, scope, materials, labour]);

  const handleConfirmImport = async () => {
    if (!parsed) return;
    const now = nowIso();
    if (scope === 'material') {
      const usedCodes = materials.map((m) => m.materialCode);
      const toAdd: MaterialRecord[] = [];
      for (const row of parsed.rows) {
        const name = String(row[mapping.name] ?? '').trim();
        if (!name) continue;
        const rawCode = mapping.materialCode ? String(row[mapping.materialCode] ?? '').trim() : '';
        const isDup = findSimilarMaterials(name, rawCode, materials).length > 0;
        if (isDup && skipDuplicates) continue;
        const code = rawCode && !usedCodes.includes(rawCode) ? rawCode : generateNextCode(usedCodes, 'MAT');
        usedCodes.push(code);
        const cf: Record<string, string | number> = {};
        scopedCols.forEach((c) => {
          const src = mapping[`cf:${c.id}`];
          if (src) cf[c.id] = row[src] ?? '';
        });
        toAdd.push({
          id: generateUid('mat'),
          materialCode: code,
          name,
          specification: mapping.specification ? String(row[mapping.specification] ?? '') : '',
          category: mapping.category ? String(row[mapping.category] ?? '') || 'General Fit-Out' : 'General Fit-Out',
          unit: mapping.unit ? String(row[mapping.unit] ?? '') || 'Nos' : 'Nos',
          baseRate: mapping.baseRate ? Math.max(0, toNumeric(row[mapping.baseRate], 0)) : 0,
          gstPercent: mapping.gstPercent ? Math.max(0, toNumeric(row[mapping.gstPercent], 18)) : 18,
          supplier: mapping.supplier ? String(row[mapping.supplier] ?? '') : '',
          brand: mapping.brand ? String(row[mapping.brand] ?? '') : '',
          remarks: mapping.remarks ? String(row[mapping.remarks] ?? '') : '',
          customFields: cf,
          rateHistory: [],
          createdAt: now,
          updatedAt: now,
        });
      }
      if (toAdd.length === 0) {
        setError('No new rows to import (all rows were invalid or skipped as duplicates).');
        return;
      }
      await bulkImportMaterials(toAdd);
    } else {
      const usedCodes = labour.map((l) => l.labourCode);
      const toAdd: LabourRecord[] = [];
      for (const row of parsed.rows) {
        const description = String(row[mapping.description] ?? '').trim();
        if (!description) continue;
        const rawCode = mapping.labourCode ? String(row[mapping.labourCode] ?? '').trim() : '';
        const isDup = findSimilarLabour(description, rawCode, labour).length > 0;
        if (isDup && skipDuplicates) continue;
        const code = rawCode && !usedCodes.includes(rawCode) ? rawCode : generateNextCode(usedCodes, 'LAB');
        usedCodes.push(code);
        const cf: Record<string, string | number> = {};
        scopedCols.forEach((c) => {
          const src = mapping[`cf:${c.id}`];
          if (src) cf[c.id] = row[src] ?? '';
        });
        const basisRaw = mapping.rateBasis ? String(row[mapping.rateBasis] ?? '') : 'Per Unit';
        const validBasis: LabourRecord['rateBasis'] = [
          'Per Hour',
          'Per Day',
          'Per Unit',
          'Per Shift',
          'Lump Sum',
        ].includes(basisRaw)
          ? (basisRaw as LabourRecord['rateBasis'])
          : 'Per Unit';

        toAdd.push({
          id: generateUid('lab'),
          labourCode: code,
          description,
          trade: mapping.trade ? String(row[mapping.trade] ?? '') || 'General Helper' : 'General Helper',
          unit: mapping.unit ? String(row[mapping.unit] ?? '') || 'Sft' : 'Sft',
          baseRate: mapping.baseRate ? Math.max(0, toNumeric(row[mapping.baseRate], 0)) : 0,
          productivity: mapping.productivity ? Math.max(0, toNumeric(row[mapping.productivity], 0)) : 0,
          rateBasis: validBasis,
          contractor: mapping.contractor ? String(row[mapping.contractor] ?? '') : '',
          remarks: mapping.remarks ? String(row[mapping.remarks] ?? '') : '',
          customFields: cf,
          rateHistory: [],
          createdAt: now,
          updatedAt: now,
        });
      }
      if (toAdd.length === 0) {
        setError('No new rows to import (all rows were invalid or skipped as duplicates).');
        return;
      }
      await bulkImportLabour(toAdd);
    }

    reset();
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        reset();
        onClose();
      }}
      title={`Import ${scope === 'material' ? 'Materials' : 'Labour'} from Excel / CSV`}
      subtitle="Data stays isolated in preview until you confirm mapping and click Import."
      maxWidth="max-w-3xl"
      footer={
        <>
          <button
            type="button"
            onClick={() => {
              reset();
              onClose();
            }}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!parsed || preview.validCount === 0}
            onClick={handleConfirmImport}
            className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
          >
            Confirm & Import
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

        <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-slate-300 bg-slate-50 px-6 py-6 text-center">
          <FileSpreadsheet className="h-6 w-6 text-slate-400" />
          <p className="mt-2 text-xs font-medium text-slate-700">
            {fileName ? `Loaded: ${fileName} (${parsed?.rows.length ?? 0} rows)` : 'Choose an .xlsx, .xls, or .csv file'}
          </p>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <Upload className="h-3.5 w-3.5" />
            {fileName ? 'Choose Different File' : 'Browse Spreadsheet'}
          </button>
        </div>

        {parsed && (
          <>
            <div className="rounded-md border border-slate-200 p-4">
              <div className="mb-3 text-xs font-semibold text-slate-800">Column Mapping</div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {targetFields.map((f) => (
                  <div key={f.key} className="flex items-center justify-between gap-2">
                    <label className="text-xs text-slate-700 truncate">{f.label}</label>
                    <select
                      value={mapping[f.key] || ''}
                      onChange={(e) =>
                        setMapping((prev) => ({ ...prev, [f.key]: e.target.value }))
                      }
                      className="w-44 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
                    >
                      <option value="">— Ignore —</option>
                      {parsed.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs">
              <div className="text-slate-700">
                Valid rows: <strong className="font-mono">{preview.validCount}</strong>
                {' · '}
                Possible duplicates:{' '}
                <strong className="font-mono text-amber-700">{preview.duplicateCount}</strong>
                {' · '}
                Errors:{' '}
                <strong className="font-mono text-red-700">{preview.invalidRows.length}</strong>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                  className="accent-teal-700"
                />
                Skip detected duplicates
              </label>
            </div>

            {preview.invalidRows.length > 0 && (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" /> Validation notices (rows skipped)
                </div>
                <ul className="mt-1 list-disc pl-5 space-y-0.5 text-[11px]">
                  {preview.invalidRows.slice(0, 5).map((msg, i) => (
                    <li key={i}>{msg}</li>
                  ))}
                  {preview.invalidRows.length > 5 && (
                    <li>…and {preview.invalidRows.length - 5} more rows</li>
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
