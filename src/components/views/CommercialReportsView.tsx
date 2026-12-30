import React, { useState } from 'react';
import { AlertTriangle, Database, Download, FileSpreadsheet, FileText, Upload } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { computeProjectCommercials } from '../../utils/commercialCalculations';
import { paymentCount, poCount } from '../../utils/recordCounts';
import {
  exportCommercialSummaryWorkbook,
  exportOtherCostsToExcel,
  exportPaymentsToExcel,
  exportProjectsToExcel,
  exportPurchaseOrdersToExcel,
  type CommercialImportEntity,
} from '../../services/commercialExportService';
import { exportProjectCommercialSummaryPdf } from '../../services/commercialPdfService';
import { CommercialImportModal } from '../ui/CommercialImportModal';
import { CommercialMasterImportModal } from '../ui/CommercialMasterImportModal';
import {
  downloadCommercialMasterCsvTemplate,
  downloadCommercialMasterExcelTemplate,
} from '../../services/commercialMasterImportService';

export const CommercialReportsView: React.FC = () => {
  const {
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    paymentRequests,
    customColumns,
    settings,
    syncMode,
    setRoute,
  } = useApp();

  const [importEntity, setImportEntity] = useState<CommercialImportEntity | null>(null);
  const [masterImportOpen, setMasterImportOpen] = useState(false);
  const [pdfProjectId, setPdfProjectId] = useState(commercialProjects[0]?.id || '');

  const defaultCostBasis = settings.defaultCommercialCostBasis || 'excl_gst';
  const outstandingBasis = settings.defaultPaymentRequestBasis || 'incl_gst';

  const projectSummaries = commercialProjects.map((p) =>
    computeProjectCommercials(p, purchaseOrders, payments, otherCosts, paymentRequests, {
      marginMode: 'po_plus_additional',
      defaultCostBasis,
      outstandingBasis,
    })
  );

  const handleProjectPdf = () => {
    const target = commercialProjects.find((p) => p.id === pdfProjectId) || commercialProjects[0];
    if (!target) return;
    const sum = computeProjectCommercials(
      target,
      purchaseOrders,
      payments,
      otherCosts,
      paymentRequests,
      { marginMode: 'po_plus_additional', defaultCostBasis, outstandingBasis }
    );
    exportProjectCommercialSummaryPdf(
      sum,
      purchaseOrders.filter((x) => x.projectId === target.id),
      payments.filter((x) => x.projectId === target.id),
      otherCosts.filter((x) => x.projectId === target.id),
      paymentRequests.filter((x) => x.projectId === target.id),
      settings
    );
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Commercial Reports & Export</h1>
        <p className="mt-0.5 text-xs text-slate-500">
          Download multi-sheet Excel packs, CSV registers, A4 PDF summaries, or import commercial spreadsheets.
        </p>
      </div>

      {syncMode === 'local' && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <strong>Browser-Local Storage Notice:</strong> You are not signed in to cloud sync, so all records are saved locally in this browser’s IndexedDB. Clearing browser site data will erase them — use <strong>JSON Backup</strong> regularly in{' '}
            <button type="button" onClick={() => setRoute('settings')} className="font-semibold underline">
              Settings & Backup
            </button>.
          </div>
        </div>
      )}

      {/* Exports Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <FileSpreadsheet className="h-4 w-4 text-emerald-700" /> Executive Commercial Pack
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Multi-sheet Excel workbook with Projects Summary, Outstanding & POs, Payments, and Payment Requests.
          </p>
          <button
            type="button"
            onClick={() =>
              exportCommercialSummaryWorkbook(
                commercialProjects,
                purchaseOrders,
                payments,
                otherCosts,
                paymentRequests,
                customColumns,
                'po_plus_additional',
                defaultCostBasis,
                outstandingBasis
              )
            }
            className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
          >
            <Download className="h-3.5 w-3.5" /> Download .xlsx Pack
          </button>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <FileText className="h-4 w-4 text-slate-700" /> Project Summary PDF
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Export an A4 commercial report for a specific project including POs, payments, costs, and margin.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <select
              value={pdfProjectId}
              onChange={(e) => setPdfProjectId(e.target.value)}
              className="flex-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
            >
              {commercialProjects.length === 0 ? (
                <option value="">No projects</option>
              ) : (
                commercialProjects.map((p) => (
                  <option key={p.id} value={p.id}>{p.projectCode} · {p.projectName}</option>
                ))
              )}
            </select>
            <button
              type="button"
              disabled={commercialProjects.length === 0}
              onClick={handleProjectPdf}
              className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-900 disabled:opacity-40"
            >
              Export PDF
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Database className="h-4 w-4 text-teal-700" /> Full JSON Backup
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Preserves all Rate Analysis, Quote Tracking, and Project Commercial Tracker records with linked IDs.
          </p>
          <button
            type="button"
            onClick={() => setRoute('settings')}
            className="mt-3 rounded-md border border-teal-700 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-50"
          >
            Open Backup & Restore →
          </button>
        </div>
      </div>

      {/* Individual Register Exports */}
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-600">Individual Register Exports</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              title: 'Projects Register',
              count: commercialProjects.length,
              onXlsx: () => exportProjectsToExcel(projectSummaries, customColumns, 'xlsx'),
              onCsv: () => exportProjectsToExcel(projectSummaries, customColumns, 'csv'),
            },
            {
              title: 'PO Register & Balances',
              count: poCount(purchaseOrders).total,
              countLabel: poCount(purchaseOrders).label,
              onXlsx: () => exportPurchaseOrdersToExcel(purchaseOrders, commercialProjects, payments, paymentRequests, outstandingBasis, 'xlsx'),
              onCsv: () => exportPurchaseOrdersToExcel(purchaseOrders, commercialProjects, payments, paymentRequests, outstandingBasis, 'csv'),
            },
            {
              title: 'Payment Register',
              count: paymentCount(payments).total,
              countLabel: paymentCount(payments).label,
              onXlsx: () => exportPaymentsToExcel(payments, commercialProjects, purchaseOrders, 'xlsx'),
              onCsv: () => exportPaymentsToExcel(payments, commercialProjects, purchaseOrders, 'csv'),
            },
            {
              title: 'Other Project Costs',
              count: otherCosts.length,
              onXlsx: () => exportOtherCostsToExcel(otherCosts, commercialProjects, purchaseOrders, 'xlsx'),
              onCsv: () => exportOtherCostsToExcel(otherCosts, commercialProjects, purchaseOrders, 'csv'),
            },
          ].map((item) => (
            <div key={item.title} className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs font-semibold text-slate-800">{item.title}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">{item.countLabel ?? `${item.count} record(s)`}</div>
              <div className="mt-2.5 flex gap-2">
                <button type="button" onClick={item.onXlsx} className="rounded border border-emerald-700 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50">
                  Excel
                </button>
                <button type="button" onClick={item.onCsv} className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100">
                  CSV
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Unified Master CSV Template & Import */}
      <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              All-in-One Commercial Master CSV Template & Upload
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Fill one CSV or Excel sheet to upload <strong>Projects, POs, Payments, Other Costs, and Petty Cash</strong> together with automatic project & PO cross-linking.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => downloadCommercialMasterCsvTemplate(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> CSV Template
            </button>
            <button
              type="button"
              onClick={() => downloadCommercialMasterExcelTemplate(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-700 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Excel Template
            </button>
            <button
              type="button"
              onClick={() => setMasterImportOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
            >
              <Upload className="h-3.5 w-3.5" /> Upload Master CSV
            </button>
          </div>
        </div>
      </div>

      {/* Spreadsheet Imports */}
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-600">Individual Register Imports (Excel / CSV)</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {([
            { id: 'projects', label: 'Import Projects' },
            { id: 'pos', label: 'Import Purchase Orders' },
            { id: 'payments', label: 'Import Payments' },
            { id: 'other_costs', label: 'Import Other Costs' },
          ] as Array<{ id: CommercialImportEntity; label: string }>).map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setImportEntity(b.id)}
              className="inline-flex items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2.5 text-xs font-medium text-slate-800 hover:border-teal-600 hover:bg-teal-50/40"
            >
              <Upload className="h-3.5 w-3.5 text-teal-700" /> {b.label}
            </button>
          ))}
        </div>
      </div>

      {importEntity && (
        <CommercialImportModal
          open={Boolean(importEntity)}
          onClose={() => setImportEntity(null)}
          entity={importEntity}
        />
      )}

      <CommercialMasterImportModal
        open={masterImportOpen}
        onClose={() => setMasterImportOpen(false)}
      />
    </div>
  );
};
