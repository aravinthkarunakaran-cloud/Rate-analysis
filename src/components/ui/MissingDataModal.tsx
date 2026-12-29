import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Modal } from './Modal';
import type { MissingField } from '../../utils/completeness';
import { fieldInputType } from '../../utils/completeness';
import type { CommercialProject, PurchaseOrder } from '../../types';

// Click-to-fill modal: lists every missing field by name with an input per
// field. Saving writes through the register's existing save function; the
// parent returns fields still missing so partial fills stay listed here.
export interface MissingDataModalProps {
  open: boolean;
  title: string;
  recordLabel: string;
  missing: MissingField[];
  initialValues: Record<string, string>;
  focusKey?: string;
  projects?: CommercialProject[];
  purchaseOrders?: PurchaseOrder[];
  paymentAmount?: number;
  onClose: () => void;
  onSave: (values: Record<string, string>) => Promise<MissingField[]>;
}

const inputClass =
  'w-full rounded-md border border-slate-300 min-h-[44px] px-3 py-2.5 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-1 focus:ring-teal-600';

export const MissingDataModal: React.FC<MissingDataModalProps> = ({
  open, title, recordLabel, missing, initialValues, focusKey,
  projects, purchaseOrders, paymentAmount, onClose, onSave,
}) => {
  const [values, setValues] = useState<Record<string, string>>({});
  const [fields, setFields] = useState<MissingField[]>(missing);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedNote, setSavedNote] = useState('');
  const firstInputRef = useRef<HTMLInputElement | HTMLSelectElement | null>(null);

  useEffect(() => {
    if (open) {
      setValues({ ...initialValues });
      setFields(missing);
      setError('');
      setSavedNote('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, recordLabel]);

  useEffect(() => {
    if (open) firstInputRef.current?.focus();
  }, [open, fields.length]);

  if (!open) return null;

  const set = (key: string, v: string) => setValues((prev) => ({ ...prev, [key]: v }));

  const handleSave = async () => {
    const filled = Object.fromEntries(
      Object.entries(values).filter(([, v]) => v !== undefined && String(v).trim() !== ''),
    );
    if (Object.keys(filled).length === 0) {
      setError('Enter at least one missing detail, then Save.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const remaining = await onSave(filled);
      if (remaining.length === 0) {
        onClose();
      } else {
        setFields(remaining);
        setValues((prev) => Object.fromEntries(remaining.map((f) => [f.key, prev[f.key] || ''])));
        setSavedNote('Saved. These details are still missing:');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed — check connection and retry.');
    } finally {
      setSaving(false);
    }
  };

  const renderInput = (field: MissingField, index: number) => {
    const type = fieldInputType(field.key);
    const refProp = index === 0 || field.key === focusKey ? { ref: firstInputRef as never } : {};
    if (type === 'project') {
      return (
        <select {...refProp} className={inputClass} value={values[field.key] || ''}
          onChange={(e) => set(field.key, e.target.value)}>
          <option value="">Select project…</option>
          {(projects || []).map((p) => (
            <option key={p.id} value={p.id}>{p.projectCode} — {p.projectName}</option>
          ))}
        </select>
      );
    }
    if (type === 'gstRate') {
      return (
        <>
          <select {...refProp} className={inputClass} value={values[field.key] || ''}
            onChange={(e) => set(field.key, e.target.value)}>
            <option value="">Select GST rate…</option>
            {[5, 12, 18, 28].map((r) => <option key={r} value={r}>{r}%</option>)}
          </select>
          <p className="mt-1 text-[11px] text-slate-500">
            GST amount and total recalculate on save. If truly GST-exempt (0%), leave blank —
            the amber check stays as a reminder.
          </p>
        </>
      );
    }
    if (type === 'allocations') {
      const projectId = values.projectId || initialValues.projectId || '';
      const pos = (purchaseOrders || []).filter(
        (po) => po.status !== 'Cancelled' && (!projectId || po.projectId === projectId),
      );
      return (
        <div className="flex gap-2">
          <select {...refProp} className={inputClass} value={values.allocPoId || ''}
            onChange={(e) => set('allocPoId', e.target.value)}>
            <option value="">Select PO to link…</option>
            {pos.map((po) => (
              <option key={po.id} value={po.id}>
                {po.poNumber} — {po.vendorName} (₹{po.totalValueInclGst.toLocaleString('en-IN')})
              </option>
            ))}
          </select>
          <input type="number" min="0" step="any" className={`${inputClass} w-36`}
            placeholder="Amount ₹"
            value={values.allocAmount ?? (paymentAmount ? String(Math.abs(paymentAmount)) : '')}
            onChange={(e) => set('allocAmount', e.target.value)} />
        </div>
      );
    }
    return (
      <input {...refProp}
        type={type === 'date' ? 'date' : type === 'number' ? 'number' : 'text'}
        min={type === 'number' ? '0' : undefined}
        step={type === 'number' ? 'any' : undefined}
        className={inputClass}
        placeholder={field.key === 'transactionRef'
          ? (field.label.startsWith('Cash') ? 'Enter cash receipt number' : 'Enter UTR')
          : `Enter ${field.label.toLowerCase()}`}
        value={values[field.key] || ''}
        onChange={(e) => set(field.key, e.target.value)} />
    );
  };

  return (
    <Modal open={open} onClose={onClose} title={title}
      subtitle={`${recordLabel} — fill the missing details below. Warning clears as fields are saved.`}
      footer={
        <>
          <button type="button" onClick={onClose}
            className="min-h-[44px] rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            Cancel
          </button>
          <button type="button" onClick={handleSave} disabled={saving}
            className="min-h-[44px] rounded-md bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">
            {saving ? 'Saving…' : 'Save details'}
          </button>
        </>
      }>
      {savedNote && (
        <p className="mb-3 flex items-center gap-1.5 rounded-md bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4" /> {savedNote}
        </p>
      )}
      {error && (
        <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{error}</p>
      )}
      <div className="space-y-4">
        {fields.map((field, i) => (
          <div key={field.key}>
            <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <AlertTriangle className={`h-3.5 w-3.5 ${field.severity === 'red' ? 'text-red-600' : 'text-amber-600'}`} />
              {field.label}
              <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                field.severity === 'red' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}>
                {field.severity === 'red' ? 'Required' : 'Check'}
              </span>
            </label>
            {renderInput(field, i)}
          </div>
        ))}
        {fields.length === 0 && (
          <p className="text-sm text-emerald-700">All details complete — no missing fields.</p>
        )}
      </div>
    </Modal>
  );
};
