import React, { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import {
  CustomColumnCalcRule,
  CustomColumnDataType,
  CustomColumnDefinition,
  CustomColumnScope,
} from '../../types';
import { Modal } from './Modal';
import { ConfirmDialog } from './ConfirmDialog';
import { useApp } from '../../context/AppContext';
import { generateUid, nowIso } from '../../utils/formatters';
import { getCalcRuleLabel } from '../../utils/calculations';

interface CustomColumnManagerProps {
  open: boolean;
  onClose: () => void;
  scope: CustomColumnScope;
}

const DATA_TYPES: Array<{ value: CustomColumnDataType; label: string }> = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'currency', label: 'Currency' },
  { value: 'percentage', label: 'Percentage (%)' },
  { value: 'date', label: 'Date' },
  { value: 'dropdown', label: 'Dropdown List' },
  { value: 'checkbox', label: 'Checkbox (Yes / No)' },
];

const CALC_RULES: Array<{ value: CustomColumnCalcRule; label: string }> = [
  { value: 'informational', label: 'Informational only (no cost impact)' },
  { value: 'multiply_qty_percent', label: 'Add % to row quantity (e.g. wastage)' },
  { value: 'add_fixed_to_row', label: 'Add fixed amount to row total' },
  { value: 'add_percent_to_row', label: 'Add % of row base amount' },
  { value: 'subtract_percent_from_row', label: 'Subtract % from row base amount' },
];

export const CustomColumnManager: React.FC<CustomColumnManagerProps> = ({
  open,
  onClose,
  scope,
}) => {
  const { customColumns, saveCustomColumn, deleteCustomColumn } = useApp();
  const scopedColumns = customColumns.filter((c) => c.scope === scope);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [dataType, setDataType] = useState<CustomColumnDataType>('text');
  const [dropdownRaw, setDropdownRaw] = useState('');
  const [calcRule, setCalcRule] = useState<CustomColumnCalcRule>('informational');
  const [error, setError] = useState('');
  const [confirmDeleteCol, setConfirmDeleteCol] = useState<CustomColumnDefinition | null>(null);

  const scopeLabel =
    scope === 'material'
      ? 'Material Rate Library'
      : scope === 'labour'
        ? 'Labour Rate Library'
        : scope === 'quote'
          ? 'Quote Tracking Register'
          : scope === 'project'
            ? 'Project Commercial Register'
            : 'Rate Analysis Table';

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setDataType('text');
    setDropdownRaw('');
    setCalcRule('informational');
    setError('');
  };

  const handleEdit = (col: CustomColumnDefinition) => {
    setEditingId(col.id);
    setName(col.name);
    setDataType(col.dataType);
    setDropdownRaw((col.dropdownOptions || []).join(', '));
    setCalcRule(col.calcRule || 'informational');
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Column name is required.');
      return;
    }
    const duplicate = scopedColumns.some(
      (c) => c.name.toLowerCase() === trimmed.toLowerCase() && c.id !== editingId
    );
    if (duplicate) {
      setError('A custom column with this name already exists in this table.');
      return;
    }
    const options =
      dataType === 'dropdown'
        ? dropdownRaw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
    if (dataType === 'dropdown' && (!options || options.length === 0)) {
      setError('Enter at least one comma-separated dropdown option.');
      return;
    }

    const existing = editingId ? scopedColumns.find((c) => c.id === editingId) : undefined;
    const now = nowIso();
    const col: CustomColumnDefinition = {
      id: existing ? existing.id : generateUid(`cc_${scope}`),
      scope,
      name: trimmed,
      dataType,
      dropdownOptions: options,
      calcRule: scope === 'analysis' ? calcRule : undefined,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    };
    await saveCustomColumn(col);
    resetForm();
  };

  return (
    <>
      <Modal
        open={open}
        onClose={() => {
          resetForm();
          onClose();
        }}
        title={`Custom Columns — ${scopeLabel}`}
        subtitle="Definitions and record values persist in browser IndexedDB and are included in Excel exports."
        maxWidth="max-w-2xl"
        footer={
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Done
          </button>
        }
      >
        <form onSubmit={handleSubmit} className="space-y-4 rounded-md border border-slate-200 bg-slate-50 p-4">
          <div className="text-xs font-semibold text-slate-800">
            {editingId ? 'Edit Custom Column' : 'Add Custom Column'}
          </div>
          {error && <p className="text-xs text-red-700">{error}</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Column Name *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  scope === 'analysis'
                    ? 'e.g. Freight, Handling, Wastage %'
                    : scope === 'quote'
                      ? 'e.g. Tender Ref, Architect Name, Priority'
                      : scope === 'project'
                        ? 'e.g. Site Engineer, Payment Terms, Retention %'
                        : 'e.g. Manufacturer Code, Wastage %'
                }
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Data Type</label>
              <select
                value={dataType}
                onChange={(e) => setDataType(e.target.value as CustomColumnDataType)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              >
                {DATA_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {dataType === 'dropdown' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Dropdown Options (comma separated) *
              </label>
              <input
                type="text"
                value={dropdownRaw}
                onChange={(e) => setDropdownRaw(e.target.value)}
                placeholder="e.g. Skilled, Semi-Skilled, Helper"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </div>
          )}

          {scope === 'analysis' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Calculation Participation Rule
              </label>
              <select
                value={calcRule}
                onChange={(e) => setCalcRule(e.target.value as CustomColumnCalcRule)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              >
                {CALC_RULES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-slate-500">
                Explicitly choose whether this column affects row totals or stays informational.
              </p>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800"
            >
              <Plus className="h-3.5 w-3.5" />
              {editingId ? 'Save Changes' : 'Add Column'}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Cancel Edit
              </button>
            )}
          </div>
        </form>

        <div className="mt-5">
          <h3 className="mb-2 text-xs font-semibold text-slate-700">
            Active Custom Columns ({scopedColumns.length})
          </h3>
          {scopedColumns.length === 0 ? (
            <p className="rounded-md border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
              No custom columns configured yet. Use the form above to extend this table.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 rounded-md border border-slate-200">
              {scopedColumns.map((col) => (
                <div key={col.id} className="flex items-center justify-between gap-4 px-4 py-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900">{col.name}</div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {DATA_TYPES.find((t) => t.value === col.dataType)?.label ?? col.dataType}
                      {col.dropdownOptions?.length ? ` · Options: ${col.dropdownOptions.join(', ')}` : ''}
                      {scope === 'analysis' && ` · ${getCalcRuleLabel(col.calcRule)}`}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleEdit(col)}
                      className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                      title="Rename / edit column"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteCol(col)}
                      className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                      title="Delete column"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDeleteCol)}
        onCancel={() => setConfirmDeleteCol(null)}
        onConfirm={async () => {
          if (confirmDeleteCol) {
            await deleteCustomColumn(confirmDeleteCol.id, scope);
            if (editingId === confirmDeleteCol.id) resetForm();
            setConfirmDeleteCol(null);
          }
        }}
        title="Delete Custom Column?"
        message={`Deleting "${confirmDeleteCol?.name ?? ''}" will permanently remove this column and all associated values stored across existing records in the ${scopeLabel}.`}
        confirmLabel="Delete Column"
      />
    </>
  );
};
