import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  CustomColumnDefinition,
  LabourRecord,
  MaterialRecord,
} from '../../types';
import { Modal } from './Modal';
import { useApp } from '../../context/AppContext';
import { DEFAULT_MATERIAL_WASTAGE_PCT } from '../../utils/calculations';
import {
  findSimilarLabour,
  findSimilarMaterials,
  formatCurrency,
  generateNextCode,
  LABOUR_TRADES,
  MATERIAL_CATEGORIES,
  STANDARD_UNITS,
} from '../../utils/formatters';

interface MaterialFormModalProps {
  open: boolean;
  onClose: () => void;
  editing?: MaterialRecord | null;
  onSaved?: (saved: MaterialRecord) => void;
  onSelectExisting?: (existing: MaterialRecord) => void;
}

export const MaterialFormModal: React.FC<MaterialFormModalProps> = ({
  open,
  onClose,
  editing,
  onSaved,
  onSelectExisting,
}) => {
  const { materials, customColumns, settings, saveMaterial } = useApp();
  const matCols = useMemo(
    () => customColumns.filter((c) => c.scope === 'material'),
    [customColumns]
  );

  const [materialCode, setMaterialCode] = useState('');
  const [name, setName] = useState('');
  const [specification, setSpecification] = useState('');
  const [category, setCategory] = useState(MATERIAL_CATEGORIES[0]);
  const [unit, setUnit] = useState('Sft');
  const [baseRate, setBaseRate] = useState('0');
  const [gstPercent, setGstPercent] = useState('18');
  const [supplier, setSupplier] = useState('');
  const [brand, setBrand] = useState('');
  const [remarks, setRemarks] = useState('');
  const [rateNote, setRateNote] = useState('');
  const [customFields, setCustomFields] = useState<Record<string, string | number>>({});
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setMaterialCode(editing.materialCode);
      setName(editing.name);
      setSpecification(editing.specification);
      setCategory(editing.category);
      setUnit(editing.unit);
      setBaseRate(String(editing.baseRate));
      setGstPercent(String(editing.gstPercent));
      setSupplier(editing.supplier);
      setBrand(editing.brand);
      setRemarks(editing.remarks);
      setCustomFields({ ...(editing.customFields || {}) });
    } else {
      setMaterialCode(
        generateNextCode(
          materials.map((m) => m.materialCode),
          'MAT'
        )
      );
      setName('');
      setSpecification('');
      setCategory(MATERIAL_CATEGORIES[0]);
      setUnit('Sft');
      setBaseRate('');
      setGstPercent('18');
      setSupplier('');
      setBrand('');
      setRemarks('');
      const initialFields: Record<string, string | number> = {};
      for (const col of matCols) {
        const defVal = typeof col.defaultValue === 'boolean' ? '' : col.defaultValue;
        if (col.id === 'cc_mat_wastage' || /wastage/i.test(col.name)) {
          initialFields[col.id] =
            defVal !== undefined && defVal !== ''
              ? defVal
              : DEFAULT_MATERIAL_WASTAGE_PCT;
        } else if (defVal !== undefined && defVal !== '') {
          initialFields[col.id] = defVal;
        }
      }
      setCustomFields(initialFields);
    }
    setRateNote('');
    setError('');
  }, [open, editing, materials, matCols]);

  const similar = useMemo(() => {
    if (!name.trim() && !materialCode.trim()) return [];
    return findSimilarMaterials(name, materialCode, materials, editing?.id);
  }, [name, materialCode, materials, editing]);

  const rateChanged = editing && Math.abs(parseFloat(baseRate || '0') - editing.baseRate) > 0.0001;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Material Name is required.');
      return;
    }
    const parsedRate = parseFloat(baseRate);
    if (!Number.isFinite(parsedRate) || parsedRate < 0) {
      setError('Base Rate must be a valid non-negative number.');
      return;
    }
    const parsedGst = parseFloat(gstPercent || '0');
    if (!Number.isFinite(parsedGst) || parsedGst < 0) {
      setError('GST % must be a valid non-negative number.');
      return;
    }
    const idDup = materials.some(
      (m) =>
        m.materialCode.toLowerCase() === materialCode.trim().toLowerCase() &&
        m.id !== editing?.id
    );
    if (idDup) {
      setError(`Material ID "${materialCode}" already exists. Choose a unique ID.`);
      return;
    }

    setSubmitting(true);
    try {
      const saved = await saveMaterial({
        id: editing?.id,
        materialCode,
        name,
        specification,
        category,
        unit,
        baseRate: parsedRate,
        gstPercent: parsedGst,
        supplier,
        brand,
        remarks,
        customFields,
        rateNote,
      });
      onSaved?.(saved);
      onClose();
    } catch {
      setError('Could not save material to IndexedDB.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Edit Material · ${editing.materialCode}` : 'Add New Material'}
      subtitle="Saved permanently in your local Material Rate Library for reuse across all rate analyses."
      maxWidth="max-w-2xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="material-form"
            disabled={submitting}
            className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {editing ? 'Update Material' : 'Save Material'}
          </button>
        </>
      }
    >
      <form id="material-form" onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        {similar.length > 0 && (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-800">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Possible duplicate found in Material Library
            </div>
            <div className="mt-2 space-y-1.5">
              {similar.slice(0, 3).map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-2 text-xs text-amber-900">
                  <span className="truncate">
                    <span className="font-mono font-medium">{m.materialCode}</span> · {m.name} (
                    {formatCurrency(m.baseRate, settings)}/{m.unit})
                  </span>
                  {onSelectExisting && (
                    <button
                      type="button"
                      onClick={() => {
                        onSelectExisting(m);
                        onClose();
                      }}
                      className="shrink-0 rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                    >
                      Use Existing
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Material ID *</label>
            <input
              type="text"
              value={materialCode}
              onChange={(e) => setMaterialCode(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">Material Name *</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Gypsum Board — 12.5mm Moisture Resistant"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Description / Specification
          </label>
          <textarea
            rows={2}
            value={specification}
            onChange={(e) => setSpecification(e.target.value)}
            placeholder="Grade, thickness, standard compliance, finish, or packing details"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-4">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">Category</label>
            <input
              list="material-categories"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
            <datalist id="material-categories">
              {MATERIAL_CATEGORIES.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Unit *</label>
            <input
              list="standard-units"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
            <datalist id="standard-units">
              {STANDARD_UNITS.map((u) => (
                <option key={u} value={u} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Base Rate ({settings.currencySymbol}) *
            </label>
            <input
              type="number"
              step="any"
              min="0"
              value={baseRate}
              onChange={(e) => setBaseRate(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>

        {rateChanged && (
          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Rate Change Note (stored in Rate History; existing analyses will NOT be altered)
            </label>
            <input
              type="text"
              value={rateNote}
              onChange={(e) => setRateNote(e.target.value)}
              placeholder="e.g. Updated supplier quote Dec 2026"
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
        )}

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">GST %</label>
            <input
              type="number"
              step="any"
              min="0"
              value={gstPercent}
              onChange={(e) => setGstPercent(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Supplier / Vendor</label>
            <input
              type="text"
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Brand</label>
            <input
              type="text"
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">Remarks</label>
          <input
            type="text"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
          />
        </div>

        {matCols.length > 0 && (
          <div className="border-t border-slate-200 pt-4">
            <div className="mb-2.5 text-xs font-semibold text-slate-700">Custom Fields</div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {matCols.map((col) => (
                <CustomFieldInput
                  key={col.id}
                  col={col}
                  value={customFields[col.id] ?? ''}
                  onChange={(val) =>
                    setCustomFields((prev) => ({ ...prev, [col.id]: val }))
                  }
                />
              ))}
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
};

interface LabourFormModalProps {
  open: boolean;
  onClose: () => void;
  editing?: LabourRecord | null;
  onSaved?: (saved: LabourRecord) => void;
  onSelectExisting?: (existing: LabourRecord) => void;
}

export const LabourFormModal: React.FC<LabourFormModalProps> = ({
  open,
  onClose,
  editing,
  onSaved,
  onSelectExisting,
}) => {
  const { labour, customColumns, settings, saveLabour } = useApp();
  const labCols = useMemo(
    () => customColumns.filter((c) => c.scope === 'labour'),
    [customColumns]
  );

  const [labourCode, setLabourCode] = useState('');
  const [description, setDescription] = useState('');
  const [trade, setTrade] = useState(LABOUR_TRADES[0]);
  const [unit, setUnit] = useState('Sft');
  const [baseRate, setBaseRate] = useState('');
  const [productivity, setProductivity] = useState('0');
  const [rateBasis, setRateBasis] = useState<LabourRecord['rateBasis']>('Per Unit');
  const [contractor, setContractor] = useState('');
  const [remarks, setRemarks] = useState('');
  const [rateNote, setRateNote] = useState('');
  const [customFields, setCustomFields] = useState<Record<string, string | number>>({});
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setLabourCode(editing.labourCode);
      setDescription(editing.description);
      setTrade(editing.trade);
      setUnit(editing.unit);
      setBaseRate(String(editing.baseRate));
      setProductivity(String(editing.productivity));
      setRateBasis(editing.rateBasis);
      setContractor(editing.contractor);
      setRemarks(editing.remarks);
      setCustomFields({ ...(editing.customFields || {}) });
    } else {
      setLabourCode(
        generateNextCode(
          labour.map((l) => l.labourCode),
          'LAB'
        )
      );
      setDescription('');
      setTrade(LABOUR_TRADES[0]);
      setUnit('Sft');
      setBaseRate('');
      setProductivity('0');
      setRateBasis('Per Unit');
      setContractor('');
      setRemarks('');
      setCustomFields({});
    }
    setRateNote('');
    setError('');
  }, [open, editing, labour]);

  const similar = useMemo(() => {
    if (!description.trim() && !labourCode.trim()) return [];
    return findSimilarLabour(description, labourCode, labour, editing?.id);
  }, [description, labourCode, labour, editing]);

  const rateChanged = editing && Math.abs(parseFloat(baseRate || '0') - editing.baseRate) > 0.0001;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim()) {
      setError('Labour Description is required.');
      return;
    }
    const parsedRate = parseFloat(baseRate);
    if (!Number.isFinite(parsedRate) || parsedRate < 0) {
      setError('Base Labour Rate must be a valid non-negative number.');
      return;
    }
    const idDup = labour.some(
      (l) =>
        l.labourCode.toLowerCase() === labourCode.trim().toLowerCase() &&
        l.id !== editing?.id
    );
    if (idDup) {
      setError(`Labour ID "${labourCode}" already exists. Choose a unique ID.`);
      return;
    }

    setSubmitting(true);
    try {
      const saved = await saveLabour({
        id: editing?.id,
        labourCode,
        description,
        trade,
        unit,
        baseRate: parsedRate,
        productivity: parseFloat(productivity || '0') || 0,
        rateBasis,
        contractor,
        remarks,
        customFields,
        rateNote,
      });
      onSaved?.(saved);
      onClose();
    } catch {
      setError('Could not save labour record to IndexedDB.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Edit Labour · ${editing.labourCode}` : 'Add New Labour Resource'}
      subtitle="Saved permanently in your local Labour Rate Library for reuse across all rate analyses."
      maxWidth="max-w-2xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="labour-form"
            disabled={submitting}
            className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {editing ? 'Update Labour' : 'Save Labour'}
          </button>
        </>
      }
    >
      <form id="labour-form" onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        {similar.length > 0 && (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-800">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Possible duplicate found in Labour Library
            </div>
            <div className="mt-2 space-y-1.5">
              {similar.slice(0, 3).map((l) => (
                <div key={l.id} className="flex items-center justify-between gap-2 text-xs text-amber-900">
                  <span className="truncate">
                    <span className="font-mono font-medium">{l.labourCode}</span> · {l.description} (
                    {formatCurrency(l.baseRate, settings)}/{l.unit})
                  </span>
                  {onSelectExisting && (
                    <button
                      type="button"
                      onClick={() => {
                        onSelectExisting(l);
                        onClose();
                      }}
                      className="shrink-0 rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                    >
                      Use Existing
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Labour ID *</label>
            <input
              type="text"
              value={labourCode}
              onChange={(e) => setLabourCode(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Labour Description *
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Gypsum Ceiling Framing & Boarding Crew"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-4">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">Trade / Category</label>
            <input
              list="labour-trades"
              value={trade}
              onChange={(e) => setTrade(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
            <datalist id="labour-trades">
              {LABOUR_TRADES.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Unit *</label>
            <input
              list="standard-units-lab"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
            <datalist id="standard-units-lab">
              {STANDARD_UNITS.map((u) => (
                <option key={u} value={u} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Base Rate ({settings.currencySymbol}) *
            </label>
            <input
              type="number"
              step="any"
              min="0"
              value={baseRate}
              onChange={(e) => setBaseRate(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>

        {rateChanged && (
          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Rate Change Note (stored in Rate History; existing analyses will NOT be altered)
            </label>
            <input
              type="text"
              value={rateNote}
              onChange={(e) => setRateNote(e.target.value)}
              placeholder="e.g. Revised subcontractor agreement"
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
        )}

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Rate Basis</label>
            <select
              value={rateBasis}
              onChange={(e) => setRateBasis(e.target.value as LabourRecord['rateBasis'])}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            >
              <option value="Per Unit">Per Unit</option>
              <option value="Per Day">Per Day</option>
              <option value="Per Hour">Per Hour</option>
              <option value="Per Shift">Per Shift</option>
              <option value="Lump Sum">Lump Sum</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Productivity / Output
            </label>
            <input
              type="number"
              step="any"
              min="0"
              value={productivity}
              onChange={(e) => setProductivity(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Contractor / Agency
            </label>
            <input
              type="text"
              value={contractor}
              onChange={(e) => setContractor(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">Remarks</label>
          <input
            type="text"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
          />
        </div>

        {labCols.length > 0 && (
          <div className="border-t border-slate-200 pt-4">
            <div className="mb-2.5 text-xs font-semibold text-slate-700">Custom Fields</div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {labCols.map((col) => (
                <CustomFieldInput
                  key={col.id}
                  col={col}
                  value={customFields[col.id] ?? ''}
                  onChange={(val) =>
                    setCustomFields((prev) => ({ ...prev, [col.id]: val }))
                  }
                />
              ))}
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
};

export const CustomFieldInput: React.FC<{
  col: CustomColumnDefinition;
  value: string | number;
  onChange: (val: string | number) => void;
}> = ({ col, value, onChange }) => {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-slate-700">{col.name}</label>
      {col.dataType === 'dropdown' ? (
        <select
          value={String(value)}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
        >
          <option value="">Select…</option>
          {(col.dropdownOptions || []).map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      ) : col.dataType === 'date' ? (
        <input
          type="date"
          value={String(value)}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
        />
      ) : col.dataType === 'number' ||
        col.dataType === 'currency' ||
        col.dataType === 'percentage' ? (
        <input
          type="number"
          step="any"
          value={value}
          onChange={(e) => onChange(e.target.value === '' ? '' : parseFloat(e.target.value))}
          className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
        />
      ) : (
        <input
          type="text"
          value={String(value)}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
        />
      )}
    </div>
  );
};
