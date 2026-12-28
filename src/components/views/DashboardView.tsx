import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Database,
  FilePlus2,
  HardDrive,
  PackagePlus,
  RefreshCw,
  Search,
  UserPlus,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { calculateAnalysis, findStaleRows } from '../../utils/calculations';
import { formatCurrency, formatDateShort } from '../../utils/formatters';
import { LabourFormModal, MaterialFormModal } from '../ui/LibraryItemFormModal';
import { OutdatedAnalysisEntry, RateUpdatesModal } from '../ui/RateUpdatesModal';

export const DashboardView: React.FC = () => {
  const {
    analyses,
    materials,
    labour,
    customColumns,
    settings,
    syncMode,
    cloudUser,
    importAttachedWorkingSheet,
    setRoute,
    createBlankAnalysis,
    syncAnalysesWithLatestRates,
  } = useApp();

  const [search, setSearch] = useState('');
  const [inspectId, setInspectId] = useState<string>(analyses[0]?.id || '');
  const [showAddMat, setShowAddMat] = useState(false);
  const [showAddLab, setShowAddLab] = useState(false);
  const [showRateUpdates, setShowRateUpdates] = useState(false);

  const staleSummary = useMemo(() => {
    let count = 0;
    let totalRows = 0;
    const map = new Map<string, number>();
    const entries: OutdatedAnalysisEntry[] = [];
    for (const a of analyses) {
      const s = findStaleRows(a, materials, labour);
      if (s.length > 0) {
        count++;
        totalRows += s.length;
        map.set(a.id, s.length);
        entries.push({ analysis: a, staleRows: s });
      }
    }
    return { count, totalRows, map, entries };
  }, [analyses, materials, labour]);

  const filteredAnalyses = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = analyses.filter((a) => {
      if (!q) return true;
      return (
        a.analysisCode.toLowerCase().includes(q) ||
        a.itemDescription.toLowerCase().includes(q) ||
        a.projectName.toLowerCase().includes(q)
      );
    });
    return list.slice(0, 8);
  }, [analyses, search]);

  const inspectedAnalysis = useMemo(() => {
    if (inspectId) {
      const found = analyses.find((a) => a.id === inspectId);
      if (found) return found;
    }
    return analyses[0] || null;
  }, [analyses, inspectId]);

  const inspectedCalc = useMemo(() => {
    if (!inspectedAnalysis) return null;
    return calculateAnalysis(inspectedAnalysis, customColumns);
  }, [inspectedAnalysis, customColumns]);

  const recentMaterials = useMemo(() => materials.slice(0, 5), [materials]);
  const recentLabour = useMemo(() => labour.slice(0, 5), [labour]);

  const pct = (part: number, total: number) =>
    total > 0 ? Math.max(0, (part / total) * 100) : 0;

  return (
    <div className="mx-auto max-w-[1360px] space-y-6">
      {/* Header & Quick Actions */}
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Quantity surveying overview across your rate analyses, material rates, and labour rates.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAddMat(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <PackagePlus className="h-3.5 w-3.5" />
            Add Material
          </button>
          <button
            type="button"
            onClick={() => setShowAddLab(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Add Labour
          </button>
          <button
            type="button"
            onClick={createBlankAnalysis}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            + Create New Rate Analysis
          </button>
        </div>
      </div>

      {/* KPI Strip — Flat single-elevation grid with subtle dividers */}
      <div className="grid grid-cols-2 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white lg:grid-cols-4 lg:divide-x lg:divide-y-0">
        <button
          type="button"
          onClick={() => setRoute('register')}
          className="flex flex-col items-start px-5 py-4 text-left transition-colors hover:bg-slate-50"
        >
          <span className="text-xs font-medium text-slate-500">Total Rate Analyses</span>
          <span className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {analyses.length}
          </span>
          <span className="mt-1 text-xs text-slate-500">
            {analyses.filter((a) => a.status === 'Completed').length} completed ·{' '}
            {analyses.filter((a) => a.status === 'Draft').length} draft
          </span>
        </button>

        <button
          type="button"
          onClick={() => setRoute('materials')}
          className="flex flex-col items-start px-5 py-4 text-left transition-colors hover:bg-slate-50"
        >
          <span className="text-xs font-medium text-slate-500">Material Rate Records</span>
          <span className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {materials.length}
          </span>
          <span className="mt-1 text-xs text-slate-500">
            {new Set(materials.map((m) => m.category)).size} categories
          </span>
        </button>

        <button
          type="button"
          onClick={() => setRoute('labour')}
          className="flex flex-col items-start px-5 py-4 text-left transition-colors hover:bg-slate-50"
        >
          <span className="text-xs font-medium text-slate-500">Labour Rate Records</span>
          <span className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {labour.length}
          </span>
          <span className="mt-1 text-xs text-slate-500">
            {new Set(labour.map((l) => l.trade)).size} trades
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (staleSummary.count > 0) setShowRateUpdates(true);
            else setRoute('register');
          }}
          className="flex flex-col items-start px-5 py-4 text-left transition-colors hover:bg-slate-50"
        >
          <span className="text-xs font-medium text-slate-500">Library Rate Updates</span>
          <span
            className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
              staleSummary.count > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {staleSummary.count}
          </span>
          <span className="mt-1 text-xs text-slate-500">
            {staleSummary.count > 0
              ? `${staleSummary.totalRows} row(s) differ — click to review`
              : 'All linked rates match library'}
          </span>
        </button>
      </div>

      {/* Changed Library Rates Alert Banner */}
      {staleSummary.count > 0 && (
        <div className="flex flex-col justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 lg:flex-row lg:items-center">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <span className="font-semibold">
                Material or labour rates changed in your library.
              </span>{' '}
              {staleSummary.count} rate analysis{staleSummary.count === 1 ? '' : 'es'} ({staleSummary.totalRows} row{staleSummary.totalRows === 1 ? '' : 's'}) still show older prices. Update individual analyses or sync all rate analyses to the latest prices.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setRoute('register')}
              className="rounded-md border border-amber-400 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap"
            >
              View in Master Register
            </button>
            <button
              type="button"
              onClick={() => setShowRateUpdates(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-amber-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-800 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Review & Update Prices ({staleSummary.count})
            </button>
          </div>
        </div>
      )}

      {/* Item Rate Inspector (grounded in user's attached CSV working sheet) */}
      {inspectedAnalysis && inspectedCalc && (
        <section className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex flex-col justify-between gap-3 border-b border-slate-100 pb-4 md:flex-row md:items-center">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-500">
                Item Rate Inspector & Cost Structure
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-3">
                <select
                  aria-label="Select rate analysis to inspect"
                  value={inspectedAnalysis.id}
                  onChange={(e) => setInspectId(e.target.value)}
                  className="max-w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 focus:border-teal-700 focus:outline-none sm:max-w-lg"
                >
                  {analyses.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.analysisCode} — {a.itemDescription || 'Untitled'} ({a.unit})
                    </option>
                  ))}
                </select>
                <span className="text-xs text-slate-500">
                  Rev {inspectedAnalysis.revisionNumber} · {inspectedAnalysis.status} · Unit:{' '}
                  {inspectedAnalysis.unit}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-4 shrink-0">
              <div className="text-right">
                <div className="text-[11px] text-slate-500">Final Unit Rate</div>
                <div className="font-mono text-xl font-semibold tabular-nums text-teal-800">
                  {formatCurrency(inspectedCalc.finalUnitRate, settings)}
                  <span className="ml-1 text-xs font-normal text-slate-500">
                    / {inspectedAnalysis.unit}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRoute('builder', inspectedAnalysis.id)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Open
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {inspectedAnalysis.specification && (
            <p className="mt-3 text-xs leading-relaxed text-slate-600">
              {inspectedAnalysis.specification}
            </p>
          )}

          {/* Proportion bar */}
          {(() => {
            const totalMarkups = inspectedCalc.totalAdditions - inspectedCalc.totalDeductions;
            const total = inspectedCalc.grandTotal > 0 ? inspectedCalc.grandTotal : 1;
            const matP = pct(inspectedCalc.materialSubtotal, total);
            const labP = pct(inspectedCalc.labourSubtotal, total);
            const othP = pct(
              inspectedCalc.equipmentSubtotal + inspectedCalc.otherSubtotal,
              total
            );
            const mkP = pct(totalMarkups, total);
            return (
              <div className="mt-4">
                <div className="flex h-2.5 w-full overflow-hidden rounded bg-slate-100">
                  <div style={{ width: `${matP}%` }} className="bg-slate-800" title={`Material ${matP.toFixed(1)}%`} />
                  <div style={{ width: `${labP}%` }} className="bg-teal-700" title={`Labour ${labP.toFixed(1)}%`} />
                  <div style={{ width: `${othP}%` }} className="bg-slate-400" title={`Equipment & Other ${othP.toFixed(1)}%`} />
                  <div style={{ width: `${mkP}%` }} className="bg-amber-600" title={`Markups ${mkP.toFixed(1)}%`} />
                </div>

                <div className="mt-3 grid grid-cols-2 gap-4 text-xs sm:grid-cols-3 lg:grid-cols-6">
                  <div>
                    <div className="text-slate-500">Material Cost</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {formatCurrency(inspectedCalc.materialSubtotal, settings)}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">{matP.toFixed(1)}%</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Labour Cost</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {formatCurrency(inspectedCalc.labourSubtotal, settings)}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">{labP.toFixed(1)}%</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Equipment / Other</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {formatCurrency(
                        inspectedCalc.equipmentSubtotal + inspectedCalc.otherSubtotal,
                        settings
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">{othP.toFixed(1)}%</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Direct Cost (Prime)</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {formatCurrency(inspectedCalc.directCost, settings)}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {pct(inspectedCalc.directCost, total).toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Total Markups</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {formatCurrency(totalMarkups, settings)}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">{mkP.toFixed(1)}%</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Grand Total (×{inspectedCalc.analysisQuantity})</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-teal-800">
                      {formatCurrency(inspectedCalc.grandTotal, settings)}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">100.0%</div>
                  </div>
                </div>
              </div>
            );
          })()}
        </section>
      )}

      {/* Recent Analyses + Recent Libraries */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white xl:col-span-2">
          <div className="flex flex-col justify-between gap-3 border-b border-slate-200 px-5 py-3.5 sm:flex-row sm:items-center">
            <h2 className="text-sm font-semibold text-slate-900">
              Recently Updated Rate Analyses
            </h2>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, item, or project…"
                className="w-full rounded-md border border-slate-300 py-1.5 pr-3 pl-8 text-xs focus:border-teal-700 focus:outline-none"
              />
            </div>
          </div>

          {filteredAnalyses.length === 0 ? (
            <div className="px-5 py-12 text-center text-xs text-slate-500">
              No rate analyses found. Click “+ Create New Rate Analysis” to start.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">ID</th>
                    <th className="px-4 py-2.5 font-semibold">Item Description</th>
                    <th className="px-4 py-2.5 font-semibold">Unit</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Final Rate</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAnalyses.map((a) => {
                    const calc = calculateAnalysis(a, customColumns);
                    const staleCount = staleSummary.map.get(a.id) || 0;
                    return (
                      <tr
                        key={a.id}
                        onClick={() => setRoute('builder', a.id)}
                        className="cursor-pointer transition-colors hover:bg-slate-50"
                      >
                        <td className="px-4 py-3 font-mono text-[11px] font-medium text-slate-600 whitespace-nowrap">
                          {a.analysisCode}
                          <div className="text-[10px] text-slate-400">Rev {a.revisionNumber}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900 line-clamp-1">
                            {a.itemDescription || 'Untitled Rate Analysis'}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                            <span>
                              {a.projectName || 'Unassigned Project'} · Updated {formatDateShort(a.updatedAt)}
                            </span>
                            {staleCount > 0 && (
                              <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                                <AlertTriangle className="h-2.5 w-2.5" />
                                {staleCount} outdated
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{a.unit}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {formatCurrency(calc.finalUnitRate, settings)}
                        </td>
                        <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                          {a.status}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-end border-t border-slate-100 bg-slate-50 px-5 py-2.5">
            <button
              type="button"
              onClick={() => setRoute('register')}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900"
            >
              View Master Rate Analysis Register
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>

        <div className="space-y-6">
          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h2 className="text-sm font-semibold text-slate-900">Recent Materials</h2>
              <button
                type="button"
                onClick={() => setRoute('materials')}
                className="text-xs font-medium text-teal-700 hover:underline"
              >
                All ({materials.length})
              </button>
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {recentMaterials.length === 0 ? (
                <div className="px-4 py-6 text-center text-slate-500">No materials saved yet.</div>
              ) : (
                recentMaterials.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-900">{m.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {m.materialCode} · {m.category}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono tabular-nums text-slate-800">
                      {formatCurrency(m.baseRate, settings)}
                      <span className="text-[10px] text-slate-500">/{m.unit}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h2 className="text-sm font-semibold text-slate-900">Recent Labour</h2>
              <button
                type="button"
                onClick={() => setRoute('labour')}
                className="text-xs font-medium text-teal-700 hover:underline"
              >
                All ({labour.length})
              </button>
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {recentLabour.length === 0 ? (
                <div className="px-4 py-6 text-center text-slate-500">No labour rates saved yet.</div>
              ) : (
                recentLabour.map((l) => (
                  <div key={l.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-900">{l.description}</div>
                      <div className="text-[11px] text-slate-500">
                        {l.labourCode} · {l.trade}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono tabular-nums text-slate-800">
                      {formatCurrency(l.baseRate, settings)}
                      <span className="text-[10px] text-slate-500">/{l.unit}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Storage & Cloud Sync Notice */}
      <section className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-4 text-xs sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
          <div className="text-slate-600">
            {syncMode === 'cloud' ? (
              <>
                <span className="font-semibold text-teal-800">Cloud Sync Active ({cloudUser?.email}):</span>{' '}
                Your libraries, analyses, custom columns, and revisions sync live via Firebase Firestore with offline IndexedDB caching.
              </>
            ) : (
              <>
                <span className="font-semibold text-slate-900">Local Mode (IndexedDB):</span>{' '}
                Data is saved in this browser only. Sign in with Google from the sidebar or Settings to enable live multi-device cloud sync.
              </>
            )}
            {settings.lastBackupAt
              ? ` Last JSON backup: ${formatDateShort(settings.lastBackupAt)}.`
              : ''}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={importAttachedWorkingSheet}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            Re-import CSV Sheet
          </button>
          <button
            type="button"
            onClick={() => setRoute('settings')}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Database className="h-3.5 w-3.5" />
            Sync & Backup
          </button>
        </div>
      </section>

      <MaterialFormModal open={showAddMat} onClose={() => setShowAddMat(false)} />
      <LabourFormModal open={showAddLab} onClose={() => setShowAddLab(false)} />
      <RateUpdatesModal
        open={showRateUpdates}
        onClose={() => setShowRateUpdates(false)}
        entries={staleSummary.entries}
        onConfirmUpdate={async (ids) => {
          await syncAnalysesWithLatestRates(ids);
        }}
      />
    </div>
  );
};
