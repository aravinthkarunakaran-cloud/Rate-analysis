import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  FileText,
  Info,
  Plus,
  PlusCircle,
  Search,
  Trash2,
} from 'lucide-react';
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
  buildNonPoPaymentRequestLine,
  buildPaymentRequestLineFromPo,
  computePaymentRequestTotals,
  generateSequentialCode,
  getPaymentRequestDisplayMeta,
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
  const projMap = useMemo(
    () => new Map(commercialProjects.map((p) => [p.id, p])),
    [commercialProjects]
  );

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

  // PO picker filters (independent of header so users can mix multiple projects/vendors)
  const [poPickerProjectFilter, setPoPickerProjectFilter] = useState<string>('All');
  const [poPickerVendorFilter, setPoPickerVendorFilter] = useState<string>('All');
  const [poPickerSearch, setPoPickerSearch] = useState('');

  // Guard hydration so live context updates (e.g. during Save & Add Another) don't wipe form state
  const wasOpenRef = useRef(false);
  const hydratedIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      hydratedIdRef.current = null;
      return;
    }
    const currentKey = existingRequest?.id || '__new__';
    if (wasOpenRef.current && hydratedIdRef.current === currentKey) {
      return;
    }
    wasOpenRef.current = true;
    hydratedIdRef.current = currentKey;
    setError('');
    setPoPickerSearch('');
    setPoPickerVendorFilter('All');

    if (existingRequest) {
      setRequestNumber(existingRequest.requestNumber);
      setRequestDate(existingRequest.requestDate || todayIsoDate());
      setProjectId(existingRequest.projectId === 'general' ? '' : existingRequest.projectId);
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
      const existingLines = existingRequest.lines || [];
      setSelectedPoIds(
        existingLines.filter((l) => l.lineType !== 'non_po').map((l) => l.poId)
      );
      setLines(existingLines);
      setPoPickerProjectFilter('All');
      setOverOutstandingConfirmed(Boolean(existingRequest.overOutstandingConfirmed));
      return;
    }

    const seededPos = (initialPoIds || [])
      .map((id) => purchaseOrders.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));
    const uniqueSeedProjIds = Array.from(new Set(seededPos.map((p) => p.projectId)));
    const uniqueSeedVendors = Array.from(
      new Set(seededPos.map((p) => p.vendorName.trim()).filter(Boolean))
    );
    const initProj =
      seededPos[0]?.projectId || initialProjectId || commercialProjects[0]?.id || '';
    const initVendor =
      uniqueSeedVendors.length === 1
        ? uniqueSeedVendors[0]
        : uniqueSeedVendors.length > 1
          ? `Multiple Vendors (${uniqueSeedVendors.length})`
          : '';

    setRequestNumber(
      generateSequentialCode(
        paymentRequests.map((r) => r.requestNumber),
        'PRQ'
      )
    );
    setRequestDate(todayIsoDate());
    setProjectId(initProj);
    setPoPickerProjectFilter(uniqueSeedProjIds.length === 1 ? uniqueSeedProjIds[0] : 'All');
    setVendorName(initVendor);
    setVendorContact(uniqueSeedVendors.length === 1 ? seededPos[0]?.vendorContact || '' : '');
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
          buildPaymentRequestLineFromPo(
            po,
            payments,
            paymentRequests,
            defaultBasis,
            undefined,
            undefined,
            '',
            projMap.get(po.projectId)?.projectName || ''
          )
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
    projMap,
  ]);

  const selectedProject = useMemo(
    () => commercialProjects.find((p) => p.id === projectId),
    [commercialProjects, projectId]
  );

  // All active non-cancelled POs across ALL projects
  const activePos = useMemo(
    () => purchaseOrders.filter((po) => po.status !== 'Cancelled'),
    [purchaseOrders]
  );

  const allVendorOptions = useMemo(() => {
    const set = new Set<string>();
    activePos.forEach((p) => {
      if (p.vendorName.trim()) set.add(p.vendorName.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activePos]);

  const pickerVendorOptions = useMemo(() => {
    const base =
      poPickerProjectFilter === 'All'
        ? activePos
        : activePos.filter((p) => p.projectId === poPickerProjectFilter);
    const set = new Set<string>();
    base.forEach((p) => {
      if (p.vendorName.trim()) set.add(p.vendorName.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activePos, poPickerProjectFilter]);

  const filteredPickerPos = useMemo(() => {
    const q = poPickerSearch.trim().toLowerCase();
    return activePos.filter((po) => {
      if (poPickerProjectFilter !== 'All' && po.projectId !== poPickerProjectFilter) return false;
      if (
        poPickerVendorFilter !== 'All' &&
        po.vendorName.trim().toLowerCase() !== poPickerVendorFilter.trim().toLowerCase()
      ) {
        return false;
      }
      if (q) {
        const pName = projMap.get(po.projectId)?.projectName || '';
        const hit =
          po.poNumber.toLowerCase().includes(q) ||
          po.vendorName.toLowerCase().includes(q) ||
          (po.description || '').toLowerCase().includes(q) ||
          pName.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [activePos, poPickerProjectFilter, poPickerVendorFilter, poPickerSearch, projMap]);

  const togglePo = (poId: string) => {
    const po = purchaseOrders.find((p) => p.id === poId);
    if (!po) return;
    if (selectedPoIds.includes(poId)) {
      setSelectedPoIds((prev) => prev.filter((id) => id !== poId));
      setLines((prev) => prev.filter((l) => !(l.lineType !== 'non_po' && l.poId === poId)));
      return;
    }
    setError('');
    setSelectedPoIds((prev) => [...prev, poId]);
    setLines((prev) => [
      ...prev,
      buildPaymentRequestLineFromPo(
        po,
        payments,
        paymentRequests,
        gstBasis,
        undefined,
        existingRequest?.id,
        '',
        projMap.get(po.projectId)?.projectName || ''
      ),
    ]);
  };

  const addNonPoLine = () => {
    setError('');
    const defaultProj = projectId ? projMap.get(projectId) : undefined;
    const defaultVendor =
      vendorName.trim() && !vendorName.startsWith('Multiple ') ? vendorName.trim() : '';
    setLines((prev) => [
      ...prev,
      buildNonPoPaymentRequestLine({
        id: generateUid('nonpo'),
        projectId: defaultProj?.id || '',
        projectName: defaultProj?.projectName || '',
        vendorName: defaultVendor,
        referenceNo: 'Without PO',
        date: requestDate || todayIsoDate(),
        description: '',
        requestedAmount: 0,
        remarks: '',
      }),
    ]);
  };

  const removeLine = (lineId: string) => {
    setSelectedPoIds((prev) => prev.filter((id) => id !== lineId));
    setLines((prev) => prev.filter((l) => l.poId !== lineId));
  };

  const handleBasisChange = (nextBasis: GstCostBasis) => {
    setGstBasis(nextBasis);
    setLines((prev) =>
      prev.map((l) => {
        if (l.lineType === 'non_po') return l;
        const po = purchaseOrders.find((p) => p.id === l.poId);
        if (!po) return l;
        return buildPaymentRequestLineFromPo(
          po,
          payments,
          paymentRequests,
          nextBasis,
          l.requestedAmount,
          existingRequest?.id,
          l.remarks,
          l.projectName || projMap.get(po.projectId)?.projectName || ''
        );
      })
    );
  };

  const updateLineField = (lineId: string, patch: Partial<PaymentRequestLine>) => {
    setLines((prev) =>
      prev.map((l) => (l.poId === lineId ? { ...l, ...patch } : l))
    );
  };

  const updateLineRequested = (lineId: string, val: number) => {
    const amount = Math.max(0, safeNum(val));
    setLines((prev) =>
      prev.map((l) =>
        l.poId === lineId
          ? {
              ...l,
              requestedAmount: amount,
              projectedOutstandingAfter:
                l.lineType === 'non_po' ? 0 : l.currentOutstanding - amount,
            }
          : l
      )
    );
  };

  const totals = useMemo(
    () => computePaymentRequestTotals(lines, isAdvance, advanceAmount, gstBasis),
    [lines, isAdvance, advanceAmount, gstBasis]
  );

  const liveMeta = useMemo(
    () =>
      getPaymentRequestDisplayMeta(
        {
          projectId,
          vendorName,
          isAdvance,
          lines,
        },
        commercialProjects
      ),
    [projectId, vendorName, isAdvance, lines, commercialProjects]
  );

  const buildRecord = (): PaymentRequestRecord => {
    const ts = nowIso();
    const resolvedProjectId =
      liveMeta.uniqueProjectIds[0] || projectId || 'general';
    const resolvedClientName =
      liveMeta.uniqueProjectIds.length === 1
        ? projMap.get(liveMeta.uniqueProjectIds[0])?.clientName || selectedProject?.clientName || ''
        : '';
    const resolvedVendorName =
      liveMeta.uniqueVendors.length > 1
        ? `Multiple Vendors (${liveMeta.uniqueVendors.length})`
        : vendorName.trim() || liveMeta.uniqueVendors[0] || 'Multiple / Direct';

    return {
      id: existingRequest?.id || generateUid('prq'),
      requestNumber: requestNumber.trim(),
      requestDate,
      projectId: resolvedProjectId,
      clientName: resolvedClientName,
      vendorName: resolvedVendorName,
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
    if (!requestNumber.trim()) {
      setError('Request Number is required.');
      return false;
    }
    if (isAdvance && !projectId) {
      setError('Select a project for Advance Payment Request.');
      return false;
    }
    if (isAdvance && !vendorName.trim()) {
      setError('Vendor / Payee Name is required for Advance Payment Request.');
      return false;
    }
    if (!isAdvance && lines.length === 0) {
      setError('Add at least one PO line or click "+ Add Line Without PO" (or switch to Advance Request).');
      return false;
    }
    if (totals.totalRequestedAmount <= 0) {
      setError('Total requested amount must be greater than zero.');
      return false;
    }
    if (!isAdvance && totals.hasOverOutstandingLine && !overOutstandingConfirmed) {
      setError(
        'One or more PO lines have Requested Amount greater than Actual Outstanding. Please confirm the warning checkbox below.'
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

  const handleSaveAndAddAnother = async () => {
    if (!validate()) return;
    setSaving(true);
    try {
      const record = buildRecord();
      await savePaymentRequest(record);
      const nextCode = generateSequentialCode(
        [...paymentRequests.map((r) => r.requestNumber), record.requestNumber],
        'PRQ'
      );
      setRequestNumber(nextCode);
      setSelectedPoIds([]);
      setLines([]);
      setPurpose('');
      setRemarks('');
      setAdvanceAmount(0);
      setOverOutstandingConfirmed(false);
      setVendorContact('');
      setBankDetails('');
      setVendorName('');
      setError('');
      pushToast(`Saved ${record.requestNumber}. Ready to create ${nextCode}.`);
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadExcel = () => {
    if (!validate()) return;
    exportPaymentRequestToExcel(buildRecord(), commercialProjects, settings);
    pushToast(`Exported ${requestNumber} to Excel (.xlsx).`);
  };

  const handleDownloadPdf = () => {
    if (!validate()) return;
    exportPaymentRequestPdf(buildRecord(), commercialProjects, settings);
    pushToast(`Exported ${requestNumber} to A4 PDF.`);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={existingRequest ? `Edit Payment Request — ${existingRequest.requestNumber}` : 'Create Payment Request Sheet'}
      subtitle="Add multiple POs across any project or vendor, plus Without-PO direct lines, in one sheet or create multiple requests back-to-back."
      maxWidth="max-w-6xl"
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
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            {!existingRequest && (
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveAndAddAnother}
                className="inline-flex items-center gap-1.5 rounded-md border border-teal-700 bg-teal-50 px-3.5 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-50"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                Save & Add Another
              </button>
            )}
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
            <strong>Payment Register</strong>. Without-PO lines stay separate from PO balances.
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
            <label className="mb-1 block text-[11px] font-medium text-slate-700">
              {isAdvance ? 'Project *' : 'Default Project (for new lines)'}
            </label>
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            >
              <option value="">{isAdvance ? 'Select Project…' : 'General / Mixed Projects'}</option>
              {commercialProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectCode} — {p.projectName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">
              {isAdvance ? 'Vendor / Payee *' : 'Default Vendor / Payee'}
            </label>
            <input
              list="pr-vendor-list"
              type="text"
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
              placeholder={isAdvance ? 'Enter or pick vendor' : 'Auto from lines or enter default'}
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
            <datalist id="pr-vendor-list">
              {allVendorOptions.map((v) => <option key={v} value={v} />)}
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
              Multi-Project / Multi-PO / Without-PO Sheet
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
              <span className="text-slate-600">PO GST Basis:</span>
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

        {/* Advance Section OR Multi-Project PO Picker + Without-PO Lines Table */}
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
            {/* Multi-Project / Multi-Vendor PO Picker + Add Without-PO Button */}
            <div className="rounded-md border border-slate-200 bg-white p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-semibold text-slate-800">
                    Add POs (across any project & vendor) or Without-PO direct lines
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Selected: <strong>{liveMeta.typeSummary}</strong> · {liveMeta.projectLabel} · {liveMeta.vendorLabel}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={addNonPoLine}
                  className="inline-flex items-center gap-1 rounded-md border border-indigo-600 bg-indigo-50 px-3 py-1.5 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Line Without PO
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <select
                  value={poPickerProjectFilter}
                  onChange={(e) => {
                    setPoPickerProjectFilter(e.target.value);
                    setPoPickerVendorFilter('All');
                  }}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                >
                  <option value="All">All Projects ({commercialProjects.length})</option>
                  {commercialProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.projectCode} — {p.projectName}
                    </option>
                  ))}
                </select>
                <select
                  value={poPickerVendorFilter}
                  onChange={(e) => setPoPickerVendorFilter(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                >
                  <option value="All">All Vendors ({pickerVendorOptions.length})</option>
                  {pickerVendorOptions.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
                <div className="relative">
                  <Search className="absolute left-2 top-1.5 h-3 w-3 text-slate-400" />
                  <input
                    type="text"
                    value={poPickerSearch}
                    onChange={(e) => setPoPickerSearch(e.target.value)}
                    placeholder="Filter PO#, vendor, project…"
                    className="w-full rounded border border-slate-300 py-1 pl-6 pr-2 text-[11px]"
                  />
                </div>
              </div>

              {filteredPickerPos.length === 0 ? (
                <p className="text-[11px] text-slate-400">
                  No active POs match these filters. You can still click <strong>+ Add Line Without PO</strong> above.
                </p>
              ) : (
                <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto pr-1">
                  {filteredPickerPos.map((po) => {
                    const checked = selectedPoIds.includes(po.id);
                    const pName = projMap.get(po.projectId)?.projectName || '';
                    return (
                      <label
                        key={po.id}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-1 text-[10px] ${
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
                        <span className="font-semibold">{po.poNumber}</span>
                        <span className="text-slate-500">· {pName || '—'} · {po.vendorName}</span>
                        <span className="tabular-nums text-slate-600">
                          ({formatCurrency(gstBasis === 'excl_gst' ? po.valueBeforeGst : po.totalValueInclGst, settings)})
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Unified PO + Without-PO Lines Table */}
            {lines.length > 0 && (
              <div className="overflow-x-auto rounded-md border border-slate-200">
                <table className="w-full min-w-[1080px] border-collapse text-[11px]">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-2 py-2 text-left font-semibold">Type</th>
                      <th className="px-2 py-2 text-left font-semibold">Project</th>
                      <th className="px-2 py-2 text-left font-semibold">Vendor / Payee</th>
                      <th className="px-2 py-2 text-left font-semibold">PO / Ref No.</th>
                      <th className="px-2 py-2 text-left font-semibold">Description</th>
                      <th className="px-2 py-2 text-right font-semibold">PO Value</th>
                      <th className="px-2 py-2 text-right font-semibold">Paid</th>
                      <th className="px-2 py-2 text-right font-semibold">Actual Outstd.</th>
                      <th className="px-2 py-2 text-right font-semibold">Request Now</th>
                      <th className="px-2 py-2 text-right font-semibold">Proj. After</th>
                      <th className="px-2 py-2 text-left font-semibold">Note</th>
                      <th className="px-2 py-2 text-center font-semibold">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {lines.map((l) => {
                      const isNonPo = l.lineType === 'non_po';
                      const poVal =
                        gstBasis === 'excl_gst'
                          ? l.valueBeforeGst + l.adjustmentAmount
                          : l.totalValueInclGst + l.adjustmentAmount;
                      const over = !isNonPo && l.requestedAmount > l.currentOutstanding + 0.01;
                      return (
                        <tr
                          key={l.poId}
                          className={
                            over
                              ? 'bg-red-50/40'
                              : isNonPo
                                ? 'bg-indigo-50/20'
                                : ''
                          }
                        >
                          <td className="px-2 py-2 whitespace-nowrap">
                            {isNonPo ? (
                              <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[9.5px] font-semibold text-indigo-800">
                                Without PO
                              </span>
                            ) : (
                              <span className="rounded bg-teal-100 px-1.5 py-0.5 text-[9.5px] font-semibold text-teal-800">
                                PO
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2">
                            {isNonPo ? (
                              <select
                                value={l.projectId || ''}
                                onChange={(e) => {
                                  const pid = e.target.value;
                                  updateLineField(l.poId, {
                                    projectId: pid,
                                    projectName: pid ? projMap.get(pid)?.projectName || '' : '',
                                  });
                                }}
                                className="w-32 rounded border border-slate-300 bg-white px-1.5 py-1 text-[10.5px]"
                              >
                                <option value="">General</option>
                                {commercialProjects.map((p) => (
                                  <option key={p.id} value={p.id}>{p.projectName}</option>
                                ))}
                              </select>
                            ) : (
                              <span className="text-slate-700">
                                {l.projectName || (l.projectId ? projMap.get(l.projectId)?.projectName : '') || '—'}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2">
                            {isNonPo ? (
                              <input
                                type="text"
                                list="pr-vendor-list"
                                value={l.vendorName || ''}
                                onChange={(e) => updateLineField(l.poId, { vendorName: e.target.value })}
                                placeholder="Payee / Vendor"
                                className="w-28 rounded border border-slate-300 px-1.5 py-1 text-[10.5px]"
                              />
                            ) : (
                              <span className="text-slate-700">{l.vendorName || '—'}</span>
                            )}
                          </td>
                          <td className="px-2 py-2 font-medium text-slate-900">
                            {isNonPo ? (
                              <input
                                type="text"
                                value={l.poNumber}
                                onChange={(e) => updateLineField(l.poId, { poNumber: e.target.value })}
                                placeholder="Inv / Ref No."
                                className="w-24 rounded border border-slate-300 px-1.5 py-1 text-[10.5px]"
                              />
                            ) : (
                              <>
                                {l.poNumber}
                                {over && (
                                  <span className="ml-1 inline-flex items-center text-[9.5px] font-semibold text-red-700">
                                    <AlertTriangle className="mr-0.5 h-3 w-3" /> Exceeds
                                  </span>
                                )}
                              </>
                            )}
                          </td>
                          <td className="px-2 py-2">
                            {isNonPo ? (
                              <input
                                type="text"
                                value={l.description}
                                onChange={(e) => updateLineField(l.poId, { description: e.target.value })}
                                placeholder="Work / item description"
                                className="w-36 rounded border border-slate-300 px-1.5 py-1 text-[10.5px]"
                              />
                            ) : (
                              <span className="line-clamp-2 max-w-[150px] text-slate-600">{l.description || '—'}</span>
                            )}
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums text-slate-700">
                            {isNonPo ? '—' : formatCurrency(poVal, settings)}
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums text-emerald-700">
                            {isNonPo ? '—' : formatCurrency(l.previousPayments, settings)}
                          </td>
                          <td className="px-2 py-2 text-right font-medium tabular-nums text-slate-900">
                            {isNonPo ? '—' : formatCurrency(l.currentOutstanding, settings)}
                          </td>
                          <td className="px-2 py-2 text-right">
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={l.requestedAmount}
                              onChange={(e) => updateLineRequested(l.poId, safeNum(e.target.value))}
                              className="w-24 rounded border border-slate-300 px-1.5 py-1 text-right text-[11px] font-semibold tabular-nums focus:border-teal-700 focus:outline-none"
                            />
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums text-slate-700">
                            {isNonPo ? '—' : formatCurrency(l.projectedOutstandingAfter, settings)}
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="text"
                              value={l.remarks}
                              onChange={(e) => updateLineField(l.poId, { remarks: e.target.value })}
                              placeholder="Note"
                              className="w-24 rounded border border-slate-200 px-1.5 py-1 text-[10.5px] focus:border-teal-700 focus:outline-none"
                            />
                          </td>
                          <td className="px-2 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => removeLine(l.poId)}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                              title="Remove line"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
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
                  I confirm that the requested amount on one or more PO line(s) intentionally exceeds the current actual outstanding PO balance.
                </span>
              </label>
            )}
          </div>
        )}

        {/* Totals Strip */}
        <div className="grid grid-cols-2 gap-3 rounded-md border border-slate-200 bg-slate-900 p-3 text-white sm:grid-cols-3 lg:grid-cols-6">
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
            <div className="text-[10px] text-indigo-300">Without-PO / Adv.</div>
            <div className="mt-0.5 text-xs font-semibold tabular-nums text-indigo-200">{formatCurrency(totals.totalNonPoAmount, settings)}</div>
          </div>
          <div>
            <div className="text-[10px] text-teal-300">Total Requested Now</div>
            <div className="mt-0.5 text-sm font-bold tabular-nums text-teal-300">{formatCurrency(totals.totalRequestedAmount, settings)}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400">Projected PO Outstd.</div>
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
              placeholder="e.g. Weekly batch vendor payment / site direct bills"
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

