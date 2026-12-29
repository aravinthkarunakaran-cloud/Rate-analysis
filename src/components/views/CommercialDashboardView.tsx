import React, { useMemo, useState } from 'react';
import { AlertTriangle, Info, Plus, RotateCcw, ShieldCheck, Sparkles, Trash2, Upload } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { CommercialProjectStatus, GstCostBasis, MarginBasisMode, NavRoute } from '../../types';
import {
  computeCommercialDashboard,
  GST_BASIS_OPTIONS,
  MARGIN_MODE_OPTIONS,
  PROJECT_STATUSES,
} from '../../utils/commercialCalculations';
import { scanCommercialDuplicates } from '../../utils/commercialDuplicates';
import { computeCommercialReconciliation } from '../../utils/commercialReconciliation';
import { formatCurrency } from '../../utils/formatters';
import { CommercialCharts } from '../ui/CommercialCharts';
import { PaymentRequestModal } from '../ui/PaymentRequestModal';
import { CommercialMasterImportModal } from '../ui/CommercialMasterImportModal';
import { CommercialDuplicatesModal } from '../ui/CommercialDuplicatesModal';
import { otherCostCompleteness, paymentCompleteness, pettyCashCompleteness, poCompleteness, projectCompleteness, setIncompleteOnlyFlag, summarize } from '../../utils/completeness';

export const CommercialDashboardView: React.FC = () => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    pettyCashEntries,
    paymentRequests,
    settings,
    canEdit,
    setRoute,
  } = useApp();

  const [projectFilter, setProjectFilter] = useState<string>('All');
  const [vendorFilter, setVendorFilter] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<CommercialProjectStatus | 'All' | 'Exclude_Closed'>('Exclude_Closed');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [marginMode, setMarginMode] = useState<MarginBasisMode>('po_plus_additional');
  const [costBasis, setCostBasis] = useState<GstCostBasis>(
    settings.defaultCommercialCostBasis || 'excl_gst'
  );
  const [prModalOpen, setPrModalOpen] = useState(false);
  const [masterImportOpen, setMasterImportOpen] = useState(false);
  const [autoLoadMasterCsv, setAutoLoadMasterCsv] = useState(false);
  const [duplicatesOpen, setDuplicatesOpen] = useState(false);

  const duplicateSummary = useMemo(
    () =>
      scanCommercialDuplicates({
        projects: commercialProjects,
        purchaseOrders,
        payments,
        otherCosts,
        pettyCashEntries,
        paymentRequests,
      }),
    [commercialProjects, purchaseOrders, payments, otherCosts, pettyCashEntries, paymentRequests]
  );

  const reconciliationSummary = useMemo(
    () =>
      computeCommercialReconciliation(
        { projects: commercialProjects, purchaseOrders, payments },
        settings.defaultPaymentRequestBasis || 'incl_gst'
      ),
    [commercialProjects, purchaseOrders, payments, settings.defaultPaymentRequestBasis]
  );

  const closedProjectsCount = useMemo(
    () => commercialProjects.filter((p) => p.status === 'Closed').length,
    [commercialProjects]
  );

  const hasMasterCsvLoaded = useMemo(() => {
    const hasPrj = commercialProjects.some((p) => p.projectCode === 'PRJ-0001');
    return hasPrj && purchaseOrders.length >= 400;
  }, [commercialProjects, purchaseOrders.length]);

  const vendorOptions = useMemo(() => {
    const s = new Set<string>();
    purchaseOrders.forEach((p) => { if (p.vendorName.trim()) s.add(p.vendorName.trim()); });
    payments.forEach((p) => { if (p.vendorName.trim()) s.add(p.vendorName.trim()); });
    return Array.from(s).sort();
  }, [purchaseOrders, payments]);

  const metrics = useMemo(
    () =>
      computeCommercialDashboard(
        { projects: commercialProjects, purchaseOrders, payments, otherCosts, paymentRequests },
        { projectId: projectFilter, vendorName: vendorFilter, status: statusFilter, dateFrom, dateTo },
        {
          marginMode,
          defaultCostBasis: costBasis,
          outstandingBasis: settings.defaultPaymentRequestBasis || 'incl_gst',
        }
      ),
    [
      commercialProjects,
      purchaseOrders,
      payments,
      otherCosts,
      paymentRequests,
      projectFilter,
      vendorFilter,
      statusFilter,
      dateFrom,
      dateTo,
      marginMode,
      costBasis,
      settings.defaultPaymentRequestBasis,
    ]
  );

  const completenessCards = useMemo(() => {
    const ids = new Set(commercialProjects.map((p) => p.id));
    const cards: Array<{ label: string; route: NavRoute; summary: ReturnType<typeof summarize> }> = [
      { label: 'Projects', route: 'comm_projects', summary: summarize(commercialProjects, projectCompleteness) },
      { label: 'Purchase Orders', route: 'comm_pos', summary: summarize(purchaseOrders, (po) => poCompleteness(po, ids)) },
      { label: 'Payments', route: 'comm_payments', summary: summarize(payments.filter((p) => p.status === 'Posted'), (p) => paymentCompleteness(p, ids)) },
      { label: 'Other Costs', route: 'comm_costs', summary: summarize(otherCosts, (c) => otherCostCompleteness(c, ids)) },
      { label: 'Petty Cash', route: 'comm_petty_cash', summary: summarize(pettyCashEntries, pettyCashCompleteness) },
    ];
    return cards;
  }, [commercialProjects, purchaseOrders, payments, otherCosts, pettyCashEntries]);

  const resetFilters = () => {
    setProjectFilter('All');
    setVendorFilter('All');
    setStatusFilter('Exclude_Closed');
    setDateFrom('');
    setDateTo('');
  };

  const kpis: Array<{ label: string; value: string; hint?: string; tone?: string; onClick?: () => void }> = [
    { label: 'Active Projects', value: String(metrics.totalActiveProjects), hint: `of ${metrics.totalProjects} total`, onClick: () => setRoute('comm_projects') },
    { label: 'Total Awarded Value', value: formatCurrency(metrics.totalAwardedValue, settings), onClick: () => setRoute('comm_projects') },
    { label: 'Revised Awarded Value', value: formatCurrency(metrics.totalRevisedAwardedValue, settings), hint: 'Awarded + Approved Var.', onClick: () => setRoute('comm_projects') },
    { label: 'PO Value (Before GST)', value: formatCurrency(metrics.totalPoValueBeforeGst, settings), onClick: () => setRoute('comm_pos') },
    { label: 'PO Value (Incl. GST)', value: formatCurrency(metrics.totalPoValueInclGst, settings), onClick: () => setRoute('comm_pos') },
    { label: 'Actual Payments Made', value: formatCurrency(metrics.totalPaymentsMade, settings), hint: 'Posted manual entries', tone: 'text-emerald-700', onClick: () => setRoute('comm_payments') },
    { label: 'Outstanding PO Amount', value: formatCurrency(metrics.totalOutstandingPoAmount, settings), hint: `Basis: ${settings.defaultPaymentRequestBasis === 'excl_gst' ? 'Excl. GST' : 'Incl. GST'}`, tone: 'text-amber-700', onClick: () => setRoute('comm_outstanding') },
    { label: 'Other Project Costs', value: formatCurrency(metrics.totalAdditionalProjectCosts, settings), hint: 'Included non-PO costs', onClick: () => setRoute('comm_costs') },
    { label: 'Estimated Project Cost', value: formatCurrency(metrics.totalEstimatedProjectCost, settings), hint: `Mode: ${marginMode}` },
    {
      label: 'Estimated Project Profit',
      value: formatCurrency(metrics.totalEstimatedProjectProfit, settings),
      tone: metrics.totalEstimatedProjectProfit < 0 ? 'text-red-700' : 'text-emerald-700',
    },
    {
      label: 'Estimated Margin %',
      value:
        metrics.overallEstimatedMarginPercent !== null
          ? `${metrics.overallEstimatedMarginPercent.toFixed(2)}%`
          : 'N/A',
      hint: metrics.totalRevisedAwardedValue <= 0 ? 'Revised awarded is 0' : 'Estimated',
      tone:
        metrics.overallEstimatedMarginPercent !== null && metrics.overallEstimatedMarginPercent < 0
          ? 'text-red-700'
          : 'text-teal-700',
    },
    {
      label: 'Projects Over Budget',
      value: String(metrics.projectsOverBudget),
      tone: metrics.projectsOverBudget > 0 ? 'text-red-700' : 'text-slate-900',
      onClick: () => setRoute('comm_projects'),
    },
    {
      label: 'Pending Payment Requests',
      value: String(metrics.paymentRequestsPending),
      hint: 'Draft / Submitted / Approved',
      onClick: () => setRoute('comm_payment_requests'),
    },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Project Commercial Dashboard</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Track awarded values, purchase orders, actual payments, outstanding balances, and estimated project margins.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setRoute('comm_reconciliation')}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium ${
              reconciliationSummary.totalActionableIssues > 0
                ? 'border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {reconciliationSummary.totalActionableIssues > 0 ? (
              <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
            )}
            Audit &amp; Reconcile
            {reconciliationSummary.totalActionableIssues > 0 && (
              <span className="ml-0.5 rounded bg-amber-600 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                {reconciliationSummary.totalActionableIssues}
              </span>
            )}
          </button>
          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => setDuplicatesOpen(true)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium ${
                  duplicateSummary.exactExtraCount > 0
                    ? 'border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove Duplicates
                {duplicateSummary.exactExtraCount > 0 && (
                  <span className="ml-0.5 rounded bg-amber-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    {duplicateSummary.exactExtraCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAutoLoadMasterCsv(false);
                  setMasterImportOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-teal-700 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100"
              >
                <Upload className="h-3.5 w-3.5" /> CSV Template &amp; Import
              </button>
              <button
                type="button"
                onClick={() => setRoute('comm_projects')}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                + Add Project
              </button>
              <button
                type="button"
                onClick={() => setPrModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
              >
                <Plus className="h-3.5 w-3.5" /> Create Payment Request
              </button>
            </>
          )}
        </div>
      </div>

      {/* One-click import banner for attached Master Project Data CSV */}
      {!hasMasterCsvLoaded && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-teal-300 bg-teal-50 px-3.5 py-2.5">
          <div className="flex items-start gap-2 text-xs text-teal-950">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
            <span>
              <strong>Master Project Data CSV ready to import:</strong> 48 Projects, 560 POs, 697 Payments, 639 Other Costs, and 34 Petty Cash entries (from 1,980 CSV rows after removing 2 exact duplicates: <code>CREDMILL-PO-00101</code> &amp; <code>CST-0613</code>).
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setAutoLoadMasterCsv(true);
              setMasterImportOpen(true);
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
          >
            <Upload className="h-3.5 w-3.5" /> Preview & Import Master CSV
          </button>
        </div>
      )}

      {/* Disclaimer */}
      <div className="flex items-start gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
        <span>
          <strong>Manual Tracker & Estimated Margin Notice:</strong> Figures are calculated from manually entered records. Actual Payments count only <strong>Posted</strong> entries in the Payment Register. Payment Requests are approval documents and never reduce PO balances.
        </span>
      </div>

      {/* Filter Bar */}
      <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
        <select
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
        >
          <option value="All">All Projects</option>
          {commercialProjects.map((p) => (
            <option key={p.id} value={p.id}>{p.projectCode} · {p.projectName}</option>
          ))}
        </select>
        <select
          value={vendorFilter}
          onChange={(e) => setVendorFilter(e.target.value)}
          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
        >
          <option value="All">All Vendors</option>
          {vendorOptions.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as CommercialProjectStatus | 'All' | 'Exclude_Closed')}
          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
        >
          <option value="Exclude_Closed">Excl. Closed (Default)</option>
          <option value="All">All Statuses (Incl. Closed)</option>
          {PROJECT_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
        </select>
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="rounded border border-slate-300 px-2 py-1.5 text-xs"
          title="From date"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="rounded border border-slate-300 px-2 py-1.5 text-xs"
          title="To date"
        />
        <select
          value={marginMode}
          onChange={(e) => setMarginMode(e.target.value as MarginBasisMode)}
          className="rounded border border-teal-300 bg-teal-50/40 px-2 py-1.5 text-xs font-medium text-teal-900"
          title="Margin Calculation Basis"
        >
          {MARGIN_MODE_OPTIONS.map((m) => (
            <option key={m.value} value={m.value}>{m.label}</option>
          ))}
        </select>
        <select
          value={costBasis}
          onChange={(e) => setCostBasis(e.target.value as GstCostBasis)}
          className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
          title="Default Cost GST Basis"
        >
          {GST_BASIS_OPTIONS.map((g) => (
            <option key={g.value} value={g.value}>{g.label}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={resetFilters}
          className="inline-flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
        >
          <RotateCcw className="h-3 w-3" /> Reset
        </button>
      </div>

      {statusFilter === 'Exclude_Closed' && closedProjectsCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600">
          <span>
            <strong>{closedProjectsCount} Closed project{closedProjectsCount === 1 ? '' : 's'}</strong> excluded from Dashboard KPIs and charts by default.
          </span>
          <button
            type="button"
            onClick={() => setStatusFilter('All')}
            className="font-medium text-teal-800 hover:underline"
          >
            Include Closed projects
          </button>
        </div>
      )}

      {/* 13 KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {kpis.map((k) => (
          <button
            key={k.label}
            type="button"
            onClick={k.onClick}
            className={`rounded-lg border border-slate-200 bg-white p-3.5 text-left transition-colors ${
              k.onClick ? 'cursor-pointer hover:border-teal-600 hover:bg-teal-50/20' : 'cursor-default'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">{k.label}</div>
            <div className={`mt-1 text-base font-bold tabular-nums ${k.tone || 'text-slate-900'}`}>
              {k.value}
            </div>
            {k.hint && <div className="mt-0.5 text-[10px] text-slate-400">{k.hint}</div>}
          </button>
        ))}
      </div>

      {/* Workspace completeness — missing details to fill (all records) */}
      <div className="rounded-lg border border-red-200 bg-red-50/50 p-3">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900">Missing details to fill — workspace completeness (all records)</h2>
          <span className="text-[11px] text-slate-500">Red = required for money correctness · Amber = check · Click a card to see only incomplete records, then Edit to fill</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {completenessCards.map((card) => (
            <button
              key={card.route}
              type="button"
              onClick={() => { setIncompleteOnlyFlag(card.route); setRoute(card.route); }}
              className="rounded-lg border border-slate-200 bg-white p-3 text-left transition-colors hover:border-red-400 hover:bg-red-50/40"
            >
              <div className="text-[11px] font-medium text-slate-500">{card.label}</div>
              <div className={`mt-1 text-base font-bold tabular-nums ${card.summary.incomplete > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                {card.summary.incomplete} / {card.summary.total} incomplete
              </div>
              {card.summary.red > 0 && <div className="text-[11px] font-medium text-red-600">{card.summary.red} with required fields missing</div>}
              <div className="mt-1 text-[10.5px] leading-snug text-slate-500">
                {card.summary.byField.slice(0, 3).map((f) => `${f.label} ${f.count}`).join(' · ') || 'All complete'}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* 7 Charts */}
      <CommercialCharts
        metrics={metrics}
        settings={settings}
        onSelectProject={(id) => setRoute('comm_projects', id)}
        onSelectVendor={(v) => setVendorFilter(v)}
        onSelectPrStatus={() => setRoute('comm_payment_requests')}
      />

      <PaymentRequestModal
        open={prModalOpen}
        onClose={() => setPrModalOpen(false)}
      />

      <CommercialMasterImportModal
        open={masterImportOpen}
        autoLoadAttached={autoLoadMasterCsv}
        onOpenDuplicates={() => setDuplicatesOpen(true)}
        onClose={() => {
          setMasterImportOpen(false);
          setAutoLoadMasterCsv(false);
        }}
      />

      <CommercialDuplicatesModal
        open={duplicatesOpen}
        onClose={() => setDuplicatesOpen(false)}
      />
    </div>
  );
};
