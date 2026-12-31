import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRightLeft } from 'lucide-react';
import type {
  AppSettings,
  CommercialProject,
  PaymentAllocation,
  PaymentCategory,
  PaymentMethod,
  PaymentRecord,
  PaymentRecordStatus,
  PurchaseOrder,
  PurchaseOrderStatus,
} from '../../types';
import {
  calculatePoValues,
  PAYMENT_CATEGORIES,
  PAYMENT_METHODS,
  PO_STATUSES,
  safeNum,
} from '../../utils/commercialCalculations';
import { formatCurrency, nowIso } from '../../utils/formatters';
import { Modal } from './Modal';

interface EditPoModalProps {
  po: PurchaseOrder | null;
  currentProjectId?: string;
  projects: CommercialProject[];
  settings: AppSettings;
  onClose: () => void;
  onSave: (record: PurchaseOrder) => Promise<unknown>;
}

export const EditPoModal: React.FC<EditPoModalProps> = ({
  po,
  currentProjectId,
  projects,
  settings,
  onClose,
  onSave,
}) => {
  const [poNumber, setPoNumber] = useState('');
  const [poDate, setPoDate] = useState('');
  const [projectId, setProjectId] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [vendorContact, setVendorContact] = useState('');
  const [description, setDescription] = useState('');
  const [valueBeforeGst, setValueBeforeGst] = useState(0);
  const [gstRate, setGstRate] = useState(18);
  const [adjustmentAmount, setAdjustmentAmount] = useState(0);
  const [requiredPaymentDate, setRequiredPaymentDate] = useState('');
  const [status, setStatus] = useState<PurchaseOrderStatus>('Open');
  const [remarks, setRemarks] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!po) return;
    setPoNumber(po.poNumber);
    setPoDate(po.poDate);
    setProjectId(po.projectId);
    setVendorName(po.vendorName);
    setVendorContact(po.vendorContact || '');
    setDescription(po.description);
    setValueBeforeGst(po.valueBeforeGst);
    setGstRate(po.gstRate);
    setAdjustmentAmount(po.adjustmentAmount || 0);
    setRequiredPaymentDate(po.requiredPaymentDate || '');
    setStatus(po.status);
    setRemarks(po.remarks);
    setFormError('');
  }, [po]);

  const previewVals = useMemo(
    () => calculatePoValues({ valueBeforeGst, gstRate, adjustmentAmount }),
    [valueBeforeGst, gstRate, adjustmentAmount]
  );

  const projMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const isReassigning = Boolean(po && currentProjectId && projectId && projectId !== currentProjectId);

  const handleSave = async () => {
    if (!po) return;
    if (!projectId) {
      setFormError('Select a project first.');
      return;
    }
    if (!poNumber.trim() || !vendorName.trim()) {
      setFormError('PO Number and Vendor Name are required.');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      await onSave({
        ...po,
        poNumber: poNumber.trim(),
        poDate,
        projectId,
        vendorName: vendorName.trim(),
        vendorContact: vendorContact.trim(),
        description: description.trim(),
        ...previewVals,
        requiredPaymentDate,
        status,
        remarks: remarks.trim(),
        updatedAt: nowIso(),
      });
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save PO.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={Boolean(po)}
      onClose={onClose}
      title={po ? `Edit PO — ${po.poNumber}` : 'Edit PO'}
      maxWidth="max-w-3xl"
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="rounded-md bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {saving ? 'Saving…' : isReassigning ? 'Save & Reassign PO' : 'Save PO'}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        {isReassigning && (
          <div className="flex items-start gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] text-sky-900">
            <ArrowRightLeft className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-700" />
            <span>
              Reassigning this PO to <strong>{projMap.get(projectId)?.projectCode} — {projMap.get(projectId)?.projectName}</strong> will move it out of the current project view immediately.
            </span>
          </div>
        )}
        {formError && <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700">{formError}</p>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">PO Number *</label>
            <input
              value={poNumber}
              onChange={(e) => setPoNumber(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">PO Date</label>
            <input
              type="date"
              value={poDate}
              onChange={(e) => setPoDate(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as PurchaseOrderStatus)}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              {PO_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Project (Assign / Reassign) *</label>
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">Select Project…</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectCode} — {p.projectName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Required Payment Date</label>
            <input
              type="date"
              value={requiredPaymentDate}
              onChange={(e) => setRequiredPaymentDate(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Vendor / Firm Name *</label>
            <input
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Vendor Contact</label>
            <input
              value={vendorContact}
              onChange={(e) => setVendorContact(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="mb-1 block text-[11px] font-medium text-slate-700">PO Description</label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">
              Value Before GST ({settings.currencySymbol})
            </label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={valueBeforeGst}
              onChange={(e) => setValueBeforeGst(safeNum(e.target.value))}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">GST Rate (%)</label>
            <input
              type="number"
              min={0}
              max={100}
              step="0.1"
              value={gstRate}
              onChange={(e) => setGstRate(safeNum(e.target.value))}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Approved Adjustment (±)</label>
            <input
              type="number"
              step="0.01"
              value={adjustmentAmount}
              onChange={(e) => setAdjustmentAmount(safeNum(e.target.value))}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
            />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3 rounded border border-slate-200 bg-slate-50 p-3 text-xs">
          <div>
            GST Amount: <strong className="tabular-nums">{formatCurrency(previewVals.gstAmount, settings)}</strong>
          </div>
          <div>
            Total Incl. GST: <strong className="tabular-nums">{formatCurrency(previewVals.totalValueInclGst, settings)}</strong>
          </div>
          <div>
            Adjusted Payable:{' '}
            <strong className="tabular-nums text-teal-800">
              {formatCurrency(previewVals.totalValueInclGst + previewVals.adjustmentAmount, settings)}
            </strong>
          </div>
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-700">Remarks</label>
          <textarea
            rows={2}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>
      </div>
    </Modal>
  );
};

interface EditPaymentModalProps {
  payment: PaymentRecord | null;
  currentProjectId?: string;
  projects: CommercialProject[];
  purchaseOrders: PurchaseOrder[];
  vendorOptions: string[];
  settings: AppSettings;
  onClose: () => void;
  onSave: (record: PaymentRecord) => Promise<unknown>;
}

export const EditPaymentModal: React.FC<EditPaymentModalProps> = ({
  payment,
  currentProjectId,
  projects,
  purchaseOrders,
  vendorOptions,
  settings,
  onClose,
  onSave,
}) => {
  const [paymentRef, setPaymentRef] = useState('');
  const [paymentDate, setPaymentDate] = useState('');
  const [projectId, setProjectId] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<PaymentCategory>('Material');
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<PaymentMethod>('Bank Transfer');
  const [transactionRef, setTransactionRef] = useState('');
  const [status, setStatus] = useState<PaymentRecordStatus>('Posted');
  const [allocations, setAllocations] = useState<PaymentAllocation[]>([]);
  const [allowOverAllocation, setAllowOverAllocation] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!payment) return;
    setPaymentRef(payment.paymentRef);
    setPaymentDate(payment.paymentDate);
    setProjectId(payment.projectId);
    setVendorName(payment.vendorName);
    setDescription(payment.description);
    setCategory(payment.category);
    setAmount(payment.amount);
    setMethod(payment.method);
    setTransactionRef(payment.transactionRef);
    setStatus(payment.status);
    setAllocations([...(payment.allocations || [])]);
    setAllowOverAllocation(Boolean(payment.allowOverAllocation));
    setRemarks(payment.remarks);
    setFormError('');
  }, [payment]);

  const projMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const poMap = useMemo(() => new Map(purchaseOrders.map((p) => [p.id, p])), [purchaseOrders]);

  const allocSum = allocations.reduce((a, x) => a + safeNum(x.amount), 0);
  const unalloc = safeNum(amount) - allocSum;
  const eligiblePos = useMemo(
    () => purchaseOrders.filter((po) => po.projectId === projectId && po.status !== 'Cancelled'),
    [purchaseOrders, projectId]
  );

  const getAllocationPoOptions = (currentPoId: string) => {
    const options = [...eligiblePos];
    if (currentPoId && !options.some((po) => po.id === currentPoId)) {
      const existing = poMap.get(currentPoId);
      if (existing) options.unshift(existing);
    }
    return options;
  };

  const hasCrossProjectAllocation = allocations.some((a) => {
    const po = poMap.get(a.poId);
    return Boolean(po && projectId && po.projectId !== projectId);
  });

  const isReassigning = Boolean(
    payment && currentProjectId && projectId && projectId !== currentProjectId
  );

  const handleSave = async () => {
    if (!payment) return;
    if (!projectId || !vendorName.trim()) {
      setFormError('Project and Vendor / Payee Name are required.');
      return;
    }
    if (safeNum(amount) === 0) {
      setFormError('Payment amount must be non-zero.');
      return;
    }
    if (Math.abs(allocSum) > Math.abs(safeNum(amount)) + 0.01 && !allowOverAllocation) {
      setFormError('Total PO allocations exceed payment amount. Adjust allocations or confirm exception.');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      await onSave({
        ...payment,
        paymentRef: paymentRef.trim(),
        paymentDate,
        projectId,
        vendorName: vendorName.trim(),
        description: description.trim(),
        category,
        amount: safeNum(amount),
        method,
        transactionRef: transactionRef.trim(),
        status,
        allocations: allocations.filter((a) => a.poId && safeNum(a.amount) !== 0),
        allowOverAllocation,
        reversesPaymentId: payment.reversesPaymentId,
        remarks: remarks.trim(),
        updatedAt: nowIso(),
      });
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save payment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={Boolean(payment)}
      onClose={onClose}
      title={payment ? `Edit Payment — ${payment.paymentRef}` : 'Edit Payment'}
      maxWidth="max-w-3xl"
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="rounded-md bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {saving ? 'Saving…' : isReassigning ? 'Save & Reassign Payment' : 'Save Payment'}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        {payment?.status === 'Posted' && (
          <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>
              You are editing a <strong>Posted</strong> payment. Changes update PO outstanding balances immediately. Use <strong>Reverse</strong> in the Payment Register if you need a strict audit reversal trail.
            </span>
          </div>
        )}
        {isReassigning && (
          <div className="flex items-start gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] text-sky-900">
            <ArrowRightLeft className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-700" />
            <span>
              Reassigning this payment to <strong>{projMap.get(projectId)?.projectCode} — {projMap.get(projectId)?.projectName}</strong> will move it out of the current project view immediately. Review PO allocations below if needed.
            </span>
          </div>
        )}
        {formError && <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700">{formError}</p>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Payment Ref</label>
            <input
              value={paymentRef}
              onChange={(e) => setPaymentRef(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Payment Date</label>
            <input
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as PaymentRecordStatus)}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="Draft">Draft (does NOT reduce PO)</option>
              <option value="Posted">Posted (actual paid)</option>
              {(payment?.status === 'Reversed' || status === 'Reversed') && (
                <option value="Reversed">Reversed (audit record)</option>
              )}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] font-medium text-slate-700">
              Project (Assign / Reassign) *
            </label>
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">Select Project…</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectCode} — {p.projectName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as PaymentCategory)}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              {PAYMENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Vendor / Payee *</label>
            <input
              list="detail-payment-vendor-options"
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <datalist id="detail-payment-vendor-options">
              {vendorOptions.map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">
              Amount ({settings.currencySymbol}) *
            </label>
            <input
              type="number"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(safeNum(e.target.value))}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-semibold tabular-nums"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Method</label>
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value as PaymentMethod)}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">UTR / Cheque No.</label>
            <input
              value={transactionRef}
              onChange={(e) => setTransactionRef(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Description</label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>

        <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-800">
              Explicit PO Allocations (Optional — never auto-allocated)
            </span>
            <button
              type="button"
              onClick={() =>
                setAllocations((prev) => [
                  ...prev,
                  { poId: eligiblePos[0]?.id || '', amount: Math.max(0, unalloc) },
                ])
              }
              disabled={eligiblePos.length === 0}
              className="rounded border border-teal-700 bg-white px-2 py-0.5 text-[11px] font-medium text-teal-800 hover:bg-teal-50 disabled:opacity-40"
            >
              + Allocate PO
            </button>
          </div>
          {allocations.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              No PO allocations yet — payment will be tracked as unallocated.
            </p>
          ) : (
            <div className="space-y-2">
              {hasCrossProjectAllocation && (
                <p className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
                  One or more allocated POs belong to a different project. Update or remove them if needed.
                </p>
              )}
              {allocations.map((a, idx) => {
                const rowOptions = getAllocationPoOptions(a.poId);
                return (
                  <div key={idx} className="flex items-center gap-2">
                    <select
                      value={a.poId}
                      onChange={(e) =>
                        setAllocations((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, poId: e.target.value } : x))
                        )
                      }
                      className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      {!a.poId && <option value="">Select PO…</option>}
                      {rowOptions.map((po) => {
                        const flags: string[] = [];
                        if (po.status === 'Cancelled') flags.push('Cancelled');
                        if (projectId && po.projectId !== projectId) {
                          flags.push(projMap.get(po.projectId)?.projectCode || 'Other project');
                        }
                        const suffix = flags.length ? ` (${flags.join(', ')})` : '';
                        return (
                          <option key={po.id} value={po.id}>
                            {po.poNumber} · {po.vendorName}
                            {suffix}
                          </option>
                        );
                      })}
                      {a.poId && !rowOptions.some((po) => po.id === a.poId) && (
                        <option value={a.poId}>{a.poId} (Missing PO)</option>
                      )}
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      value={a.amount}
                      onChange={(e) =>
                        setAllocations((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, amount: safeNum(e.target.value) } : x
                          )
                        )
                      }
                      className="w-32 rounded border border-slate-300 bg-white px-2 py-1 text-right text-xs tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => setAllocations((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-xs text-red-600 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <span>
              Allocated: <strong>{formatCurrency(allocSum, settings)}</strong> · Remaining Unallocated:{' '}
              <strong className={unalloc < -0.01 ? 'text-red-700' : ''}>
                {formatCurrency(unalloc, settings)}
              </strong>
            </span>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={allowOverAllocation}
                onChange={(e) => setAllowOverAllocation(e.target.checked)}
              />
              Authorize over-allocation exception
            </label>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-700">Remarks</label>
          <textarea
            rows={2}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>
      </div>
    </Modal>
  );
};
