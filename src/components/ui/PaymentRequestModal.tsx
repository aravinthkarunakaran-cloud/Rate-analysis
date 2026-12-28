import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, FileSpreadsheet, FileText, Info } from 'lucide-react';
import { Modal } from './Modal';
import { useApp } from '../../context/AppContext';
import type {
  GstCostBasis,
  PaymentMethod,
  PaymentPriority,
  PaymentRequestLine,
  PaymentRequestRecord,
  PaymentRequestStatus,
} from '../../types';
import {
  buildPaymentRequestLineFromPo,
  computePaymentRequestTotals,
  generateSequentialCode,
  PAYMENT_REQUEST_METHODS,
  PAYMENT_REQUEST_STATUSES,
  safeNum,
} from '../../utils/commercialCalculations';
import { formatCurrency, generateUid, nowIso, todayIsoDate } from '../../utils/formatters';
import { exportPaymentRequestToExcel } from '../../services/commercialExportService';
import { exportPaymentRequestPdf } from '../../services/commercialPdfService';

interface PaymentRequestModalProps {
  open: boolean;
  onClose: () => void;
  existingRequest?: PaymentRequestRecord | null;
  initialProjectId?: string;
  initialPoIds?: string[];
  initialIsAdvance?: boolean;
}

export const PaymentRequestModal: React.FC<PaymentRequestModalProps> = ({
  open,
  onClose,
  existingRequest,
  initialProjectId,
  initialPoIds,
  initialIsAdvance = false,
}) => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    paymentRequests,
    settings,
    savePaymentRequest,
    pushToast,
  } = useApp();

  const defaultBasis: GstCostBasis = settings.defaultPaymentRequestBasis || 'incl_gst';

  const [requestNumber, setRequestNumber] = useState('');
  const [requestDate, setRequestDate] = useState(todayIsoDate());
  const [projectId, setProjectId] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [vendorContact, setVendorContact] = useState('');
  const [requestedBy, setRequestedBy] = useState('');
  const [requiredPaymentDate, setRequiredPaymentDate] = useState('');
  const [priority, setPriority] = useState<PaymentPriority>('Normal');
  const [paymentMethod, setPaymentMethod] = useState<Exclude<PaymentMethod, 'Cash'>>('Bank Transfer');
  const [bankDetails, setBankDetails] = useState('');
  const [purpose, setPurpose] = useState('');
  const [remarks, setRemarks] = useState('');
  const [preparedBy, setPreparedBy] = useState('');
  const [checkedBy, setCheckedBy] = useState('');
  const [approvedBy, setApprovedBy] = useState('');
  const [status, setStatus] = useState<PaymentRequestStatus>('Draft');
  const [isAdvance, setIsAdvance] = useState(false);
  const [advanceAmount, setAdvanceAmount] = useState(0);
  const [gstBasis, setGstBasis] = useState<GstCostBasis>(defaultBasis);
  const [selectedPoIds, setSelectedPoIds] = useState<string[]>([]);
  const [lines, setLines] = useState<PaymentRequestLine[]>([]);
  const [overOutstandingConfirmed, setOverOutstandingConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Hydrate modal on open
  useEffect(() => {
    if (!open) return;
    setError('');
    if (existingRequest) {
      setRequestNumber(existingRequest.requestNumber);
      setRequestDate(existingRequest.requestDate || todayIsoDate());
      setProjectId(existingRequest.projectId);
      setVendorName(existingRequest.vendorName);
      setVendorContact(existingRequest.vendorContact || '');
      setRequestedBy(existingRequest.requestedBy || '');
      setRequiredPaymentDate(existingRequest.requiredPaymentDate || '');
      setPriority(existingRequest.priority);
      setPaymentMethod(existingRequest.paymentMethod);
      setBankDetails(existingRequest.bankDetails || '');
      setPurpose(existingRequest.purpose || '');
      setRemarks(existingRequest.remarks || '');
      setPreparedBy(existingRequest.preparedBy || settings.defaultPreparedBy || '');
      setCheckedBy(existingRequest.checkedBy || '');
      setApprovedBy(existingRequest.approvedBy || '');
      setStatus(existingRequest.status);
      setIsAdvance(existingRequest.isAdvance);
      setAdvanceAmount(existingRequest.advanceAmount || 0);
      setGstBasis(existingRequest.gstBasis);
      setSelectedPoIds((existingRequest.lines || []).map((l) => l.poId));
      setLines(existingRequest.lines || []);
      setOverOutstandingConfirmed(Boolean(existingRequest.overOutstandingConfirmed));
      return;
    }

    const seededPos = (initialPoIds || [])
      .map((id) => purchaseOrders.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));
    const initProj =
      seededPos[0]?.projectId || initialProjectId || commercialProjects[0]?.id || '';
    const initVendor = seededPos[0]?.vendorName || '';

    setRequestNumber(
      generateSequentialCode(
        paymentRequests.map((r) => r.requestNumber),
        'PRQ'
      )
    );
    setRequestDate(todayIsoDate());
    setProjectId(initProj);
    setVendorName(initVendor);
    setVendorContact(seededPos[0]?.vendorContact || '');
    setRequestedBy(settings.defaultPreparedBy || '');
    setRequiredPaymentDate('');
    setPriority('Normal');
    setPaymentMethod('Bank Transfer');
    setBankDetails('');
    setPurpose(
      initialIsAdvance
        ? 'Advance payment request'
        : seededPos.length === 1
          ? `Payment against ${seededPos[0].poNumber}`
          : seededPos.length > 1
            ? `Consolidated payment against ${seededPos.length} POs`
            : ''
    );
    setRemarks('');
    setPreparedBy(settings.defaultPreparedBy || '');
    setCheckedBy('');
    setApprovedBy('');
    setStatus('Draft');
    setIsAdvance(initialIsAdvance);
    setAdvanceAmount(0);
    setGstBasis(defaultBasis);
    setOverOutstandingConfirmed(false);

    if (!initialIsAdvance && seededPos.length > 0) {
      setSelectedPoIds(seededPos.map((p) => p.id));
      setLines(
        seededPos.map((po) =>
          buildPaymentRequestLineFromPo(po, payments, paymentRequests, defaultBasis)
        )
      );
    } else {
      setSelectedPoIds([]);
      setLines([]);
    }
  }, [
    open,
    existingRequest,
    initialProjectId,
    initialPoIds,
    initialIsAdvance,
    commercialProjects,
    purchaseOrders,
    payments,
    paymentRequests,
    settings.defaultPreparedBy,
    defaultBasis,
  ]);

  const selectedProject = useMemo(
    () => commercialProjects.find((p) => p.id === projectId),
    [commercialProjects, projectId]
  );

  // Eligible POs for selected project (filtered to active non-cancelled POs)
  const projectPos = useMemo(
    () =>
      purchaseOrders.filter(
        (po) => po.projectId === projectId && po.status !== 'Cancelled'
      ),
    [purchaseOrders, projectId]
  );

  const vendorOptions = useMemo(() => {
    const set = new Set<string>();
    projectPos.forEach((p) => {
      if (p.vendorName.trim()) set.add(p.vendorName.trim());
    });
    return Array.from(set).sort();
  }, [projectPos]);

  const matchingVendorPos = useMemo(() => {
    if (!vendorName.trim()) return projectPos;
    const v = vendorName.trim().toLowerCase();
    return projectPos.filter((p) => p.vendorName.trim().toLowerCase() === v);
  }, [projectPos, vendorName]);

  const togglePo = (poId: string) => {
    const po = purchaseOrders.find((p) => p.id === poId);
    if (!po) return;
    if (selectedPoIds.includes(poId)) {
      setSelectedPoIds((prev) => prev.filter((id) => id !== poId));
      setLines((prev) => prev.filter((l) => l.poId !== poId));
      return;
    }
    // Enforce same project + vendor when consolidating multiple POs
    if (selectedPoIds.length > 0) {
      const first = purchaseOrders.find((p) => p.id === selectedPoIds[0]);
      if (
        first &&
        (first.projectId !== po.projectId ||
          first.vendorName.trim().toLowerCase() !== po.vendorName.trim().toLowerCase())
      ) {
        setError('Consolidated payment requests can only include POs from the same project and vendor.');
        return;
      }
    }
    setError('');
    if (!vendorName.trim()) setVendorName(po.vendorName);
    setSelectedPoIds((prev) => [...prev, poId]);
    setLines((prev) => [
      ...prev,
      buildPaymentRequestLineFromPo(
        po,
        payments,
        paymentRequests,
        gstBasis,
        undefined,
        existingRequest?.id
      ),
    ]);
  };

  const handleBasisChange = (nextBasis: GstCostBasis) => {
    setGstBasis(nextBasis);
    setLines((prev) =>
      prev.map((l) => {
        const po = purchaseOrders.find((p) => p.id === l.poId);
        if (!po) return l;
        return buildPaymentRequestLineFromPo(
          po,
          payments,
          paymentRequests,
          nextBasis,
          l.requestedAmount,
          existingRequest?.id,
          l.remarks
        );
      })
    );
  };

  const updateLineRequested = (poId: string, val: number) => {
    const amount = Math.max(0, safeNum(val));
    setLines((prev) =>
      prev.map((l) =>
        l.poId === poId
          ? {
              ...l,
              requestedAmount: amount,
              projectedOutstandingAfter: l.currentOutstanding - amount,
            }
          : l
      )
    );
  };

  const updateLineRemark = (poId: string, text: string) => {
    setLines((prev) => prev.map((l) => (l.poId === poId ? { ...l, remarks: text } : l)));
  };

  const totals = useMemo(
    () => computePaymentRequestTotals(lines, isAdvance, advanceAmount, gstBasis),
    [lines, isAdvance, advanceAmount, gstBasis]
  );

  const buildRecord = (): PaymentRequestRecord => {
    const ts = nowIso();
    return {
      id: existingRequest?.id || generateUid('prq'),
      requestNumber: requestNumber.trim(),
      requestDate,
      projectId,
      clientName: selectedProject?.clientName || '',
      vendorName: vendorName.trim(),
      vendorContact: vendorContact.trim(),
      requestedBy: requestedBy.trim(),
      requiredPaymentDate,
      priority,
      paymentMethod,
      bankDetails: bankDetails.trim(),
      purpose: purpose.trim(),
      remarks: remarks.trim(),
      preparedBy: preparedBy.trim(),
      checkedBy: checkedBy.trim(),
      approvedBy: approvedBy.trim(),
      status,
      isAdvance,
      advanceAmount: isAdvance ? Math.max(0, safeNum(advanceAmount)) : 0,
      gstBasis,
      lines: isAdvance ? [] : lines,
      totalPoValueSnapshot: totals.totalPoValue,
      totalPreviousPaymentsSnapshot: totals.totalPreviousPayments,
      totalOutstandingBeforeSnapshot: totals.totalOutstandingBefore,
      totalPriorPendingSnapshot: totals.totalPriorPending,
      totalRequestedAmount: totals.totalRequestedAmount,
      totalProjectedAfterSnapshot: totals.totalProjectedAfter,
      overOutstandingConfirmed: totals.hasOverOutstandingLine ? overOutstandingConfirmed : false,
      history: existingRequest?.history || [],
      createdAt: existingRequest?.createdAt || ts,
      updatedAt: ts,
    };
  };

  const validate = (): boolean => {
    if (!projectId) {
      setError('Select a project.');
      return false;
    }
    if (!vendorName.trim()) {
      setError('Vendor / Payee Name is required.');
      return false;
    }
    if (!requestNumber.trim()) {
      setError('Request Number is required.');
      return false;
    }
    if (!isAdvance && lines.length === 0) {
      setError('Select at least one PO, or switch to Advance Payment Request.');
      return false;
    }
    if (totals.totalRequestedAmount <= 0) {
      setError('Requested amount must be greater than zero.');
      return false;
    }
    if (!isAdvance && totals.hasOverOutstandingLine && !overOutstandingConfirmed) {
      setError(
        'One or more POs have Requested Amount greater than Actual Outstanding. Please confirm the warning checkbox below.'
      );
      return false;
    }
    setError('');
    return true;
  };

  const handleSave = async () => {
    if (!validate()) return;
    setSaving(true);
    try {
      await savePaymentRequest(buildRecord());
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadExcel = () => {
    if (!validate()) return;
    exportPaymentRequestToExcel(buildRecord(), selectedProject, settings);
    pushToast(`Exported ${requestNumber} to Excel (.xlsx).`);
  };

  const handleDownloadPdf = () => {
    if (!validate()) return;
    exportPaymentRequestPdf(buildRecord(), selectedProject, settings);
    pushToast(`Exported ${requestNumber} to A4 PDF.`);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={existingRequest ? `Edit Payment Request — ${existingRequest.requestNumber}` : 'Create Payment Request Sheet'}
      subtitle="Document preparation for Accounts / Management. Does NOT create payments or change PO balances."
      maxWidth="max-w-5xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadExcel}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-700 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Download Excel
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
            >
              <FileText className="h-3.5 w-3.5" /> Download PDF
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {saving ? 'Saving…' : existingRequest ? 'Save Changes' : 'Save Payment Request'}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
          <span>
            <strong>Document Only:</strong> Marking a request as Submitted, Approved, or Paid will{' '}
            <strong>never</strong> reduce PO outstanding automatically. Record actual cash paid in the{' '}
            <strong>Payment Register</strong>.
          </span>
        </div>

        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        {/* Header Fields */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Request Number *</label>
            <input
              type="text"
              value={requestNumber}
              onChange={(e) => setRequestNumber(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Request Date *</label>
            <input
              type="date"
              value={requestDate}
              onChange={(e) => setRequestDate(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Status (Document Only)</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as PaymentRequestStatus)}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            >
              {PAYMENT_REQUEST_STATUSES.map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Priority</label>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as PaymentPriority)}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            >
              <option value="Normal">Normal</option>
              <option value="Urgent">Urgent</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Project *</label>
            <select
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value);
                setSelectedPoIds([]);
                setLines([]);
              }}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            >
              <option value="">Select Project…</option>
              {commercialProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectCode} — {p.projectName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Vendor / Payee *</label>
            <input
              list="pr-vendor-list"
              type="text"
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
              placeholder="Enter or pick vendor"
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
            <datalist id="pr-vendor-list">
              {vendorOptions.map((v) => <option key={v} value={v} />)}
            </datalist>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Required Payment Date</label>
            <input
              type="date"
              value={requiredPaymentDate}
              onChange={(e) => setRequiredPaymentDate(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Payment Method</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as Exclude<PaymentMethod, 'Cash'>)}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            >
              {PAYMENT_REQUEST_METHODS.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Type & GST Basis Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-800">
              <input
                type="radio"
                checked={!isAdvance}
                onChange={() => setIsAdvance(false)}
                className="accent-teal-700"
              />
              Against PO(s)
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-800">
              <input
                type="radio"
                checked={isAdvance}
                onChange={() => setIsAdvance(true)}
                className="accent-teal-700"
              />
              Advance Payment Request (Separate from PO Outstanding)
            </label>
          </div>
          {!isAdvance && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-600">GST Basis:</span>
              <select
                value={gstBasis}
                onChange={(e) => handleBasisChange(e.target.value as GstCostBasis)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs focus:border-teal-700 focus:outline-none"
              >
                <option value="incl_gst">Including GST (Vendor Payable)</option>
                <option value="excl_gst">Before GST (Excl. GST)</option>
              </select>
            </div>
          )}
        </div>

        {/* Advance Section OR PO Selection + Lines Table */}
        {isAdvance ? (
          <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-white p-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Advance Amount Requested ({settings.currencySymbol}) *
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={advanceAmount || ''}
                onChange={(e) => setAdvanceAmount(safeNum(e.target.value))}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums focus:border-teal-700 focus:outline-none"
              />
            </div>
            <div className="flex items-center text-[11px] text-slate-500">
              Advance requests are kept explicitly separate from PO outstanding balances until an invoice/PO is settled and posted via the Payment Register.
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {/* PO Picker */}
            <div className="rounded-md border border-slate-200 bg-white p-3">
              <div className="mb-2 text-[11px] font-semibold text-slate-700">
                Select POs for this request (same project & vendor)
              </div>
              {matchingVendorPos.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No active POs found for the selected project / vendor.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {matchingVendorPos.map((po) => {
                    const checked = selectedPoIds.includes(po.id);
                    return (
                      <label
                        key={po.id}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2.5 py-1 text-[11px] ${
                          checked
                            ? 'border-teal-700 bg-teal-50 font-medium text-teal-900'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePo(po.id)}
                          className="accent-teal-700"
                        />
                        {po.poNumber} · {po.vendorName} ({formatCurrency(po.totalValueInclGst, settings)})
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* PO Lines Table */}
            {lines.length > 0 && (
              <div className="overflow-x-auto rounded-md border border-slate-200">
                <table className="w-full min-w-[820px] border-collapse text-[11px]">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-2.5 py-2 text-left font-semibold">PO No.</th>
                      <th className="px-2.5 py-2 text-right font-semibold">PO Value</th>
                      <th className="px-2.5 py-2 text-right font-semibold">Paid (Posted)</th>
                      <th className="px-2.5 py-2 text-right font-semibold">Actual Outstd.</th>
                      <th className="px-2.5 py-2 text-right font-semibold">Prior Pending*</th>
                      <th className="px-2.5 py-2 text-right font-semibold">Request Now</th>
                      <th className="px-2.5 py-2 text-right font-semibold">Projected After</th>
                      <th className="px-2.5 py-2 text-left font-semibold">Line Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {lines.map((l) => {
                      const poVal =
                        gstBasis === 'excl_gst'
                          ? l.valueBeforeGst + l.adjustmentAmount
                          : l.totalValueInclGst + l.adjustmentAmount;
                      const over = l.requestedAmount > l.currentOutstanding + 0.01;
                      return (
                        <tr key={l.poId} className={over ? 'bg-red-50/40' : ''}>
                          <td className="px-2.5 py-2 font-medium text-slate-900">
                            {l.poNumber}
                            {over && (
                              <span className="ml-1 inline-flex items-center text-[10px] font-semibold text-red-700">
                                <AlertTriangle className="mr-0.5 h-3 w-3" /> Exceeds
                              </span>
                            )}
                          </td>
                          <td className="px-2.5 py-2 text-right tabular-nums text-slate-700">
                            {formatCurrency(poVal, settings)}
                          </td>
                          <td className="px-2.5 py-2 text-right tabular-nums text-emerald-700">
                            {formatCurrency(l.previousPayments, settings)}
                          </td>
                          <td className="px-2.5 py-2 text-right font-medium tabular-nums text-slate-900">
                            {formatCurrency(l.currentOutstanding, settings)}
                          </td>
                          <td className="px-2.5 py-2 text-right tabular-nums text-amber-700">
                            {formatCurrency(l.priorPendingApprovedRequests, settings)}
                          </td>
                          <td className="px-2.5 py-2 text-right">
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={l.requestedAmount}
                              onChange={(e) => updateLineRequested(l.poId, safeNum(e.target.value))}
                              className="w-28 rounded border border-slate-300 px-2 py-1 text-right text-[11px] font-semibold tabular-nums focus:border-teal-700 focus:outline-none"
                            />
                          </td>
                          <td className="px-2.5 py-2 text-right tabular-nums text-slate-700">
                            {formatCurrency(l.projectedOutstandingAfter, settings)}
                          </td>
                          <td className="px-2.5 py-2">
                            <input
                              type="text"
                              value={l.remarks}
                              onChange={(e) => updateLineRemark(l.poId, e.target.value)}
                              placeholder="Optional note"
                              className="w-36 rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-teal-700 focus:outline-none"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {totals.totalPriorPending > 0 && (
              <div className="rounded border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] text-sky-900">
                * Earlier Submitted/Approved payment requests totaling{' '}
                <strong>{formatCurrency(totals.totalPriorPending, settings)}</strong> exist for the selected PO(s).
                They are displayed separately for reference and are <strong>not</strong> subtracted from actual outstanding.
              </div>
            )}

            {totals.hasOverOutstandingLine && (
              <label className="flex cursor-pointer items-start gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
                <input
                  type="checkbox"
                  checked={overOutstandingConfirmed}
                  onChange={(e) => setOverOutstandingConfirmed(e.target.checked)}
                  className="mt-0.5 accent-red-700"
                />
                <span>
                  I confirm that the requested amount intentionally exceeds the current actual outstanding PO balance (e.g. retention/advance/adjustment pending).
                </span>
              </label>
            )}
          </div>
        )}

        {/* Totals Strip */}
        <div className="grid grid-cols-2 gap-3 rounded-md border border-slate-200 bg-slate-900 p-3 text-white sm:grid-cols-5">
          <div>
            <div className="text-[10px] text-slate-400">PO Value ({gstBasis === 'incl_gst' ? 'Incl. GST' : 'Excl. GST'})</div>
            <div className="mt-0.5 text-xs font-semibold tabular-nums">{formatCurrency(totals.totalPoValue, settings)}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400">Actual Paid (Posted)</div>
            <div className="mt-0.5 text-xs font-semibold tabular-nums text-emerald-300">{formatCurrency(totals.totalPreviousPayments, settings)}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400">Actual Outstd. Before</div>
            <div className="mt-0.5 text-xs font-semibold tabular-nums">{formatCurrency(totals.totalOutstandingBefore, settings)}</div>
          </div>
          <div>
            <div className="text-[10px] text-teal-300">Requested Now</div>
            <div className="mt-0.5 text-sm font-bold tabular-nums text-teal-300">{formatCurrency(totals.totalRequestedAmount, settings)}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400">Projected Outstd. After</div>
            <div className="mt-0.5 text-xs font-semibold tabular-nums text-amber-300">{formatCurrency(totals.totalProjectedAfter, settings)}</div>
          </div>
        </div>

        {/* Metadata, Bank, Purpose & Signatories */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Vendor Contact</label>
            <input
              type="text"
              value={vendorContact}
              onChange={(e) => setVendorContact(e.target.value)}
              placeholder="Phone / Email"
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Bank / UPI / Account Details</label>
            <input
              type="text"
              value={bankDetails}
              onChange={(e) => setBankDetails(e.target.value)}
              placeholder="Bank, A/C No., IFSC"
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Purpose</label>
            <input
              type="text"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="e.g. Second tranche against plywood supply"
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Requested By</label>
            <input
              type="text"
              value={requestedBy}
              onChange={(e) => setRequestedBy(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Prepared By</label>
            <input
              type="text"
              value={preparedBy}
              onChange={(e) => setPreparedBy(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Checked By</label>
            <input
              type="text"
              value={checkedBy}
              onChange={(e) => setCheckedBy(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Approved By</label>
            <input
              type="text"
              value={approvedBy}
              onChange={(e) => setApprovedBy(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-700">Remarks</label>
          <textarea
            rows={2}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
          />
        </div>
      </div>
    </Modal>
  );
};
