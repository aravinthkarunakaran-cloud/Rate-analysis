import React from 'react';
import type { AppSettings, PaymentRequestStatus } from '../../types';
import type { CommercialDashboardMetrics } from '../../utils/commercialCalculations';
import { formatCurrency } from '../../utils/formatters';

interface CommercialChartsProps {
  metrics: CommercialDashboardMetrics;
  settings: AppSettings;
  onSelectProject?: (projectId: string) => void;
  onSelectVendor?: (vendorName: string) => void;
  onSelectPrStatus?: (status: PaymentRequestStatus) => void;
}

function compactInr(value: number, symbol: string): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}${symbol}${(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${sign}${symbol}${(abs / 1e5).toFixed(1)}L`;
  if (abs >= 1e3) return `${sign}${symbol}${(abs / 1e3).toFixed(0)}K`;
  return `${sign}${symbol}${abs.toFixed(0)}`;
}

const ChartCard: React.FC<{ title: string; subtitle?: string; children: React.ReactNode }> = ({
  title,
  subtitle,
  children,
}) => (
  <div className="rounded-lg border border-slate-200 bg-white p-4">
    <div className="mb-3">
      <h3 className="text-xs font-semibold text-slate-900">{title}</h3>
      {subtitle && <p className="mt-0.5 text-[11px] text-slate-500">{subtitle}</p>}
    </div>
    {children}
  </div>
);

const EmptyState: React.FC<{ message?: string }> = ({ message = 'No records to plot yet.' }) => (
  <div className="flex h-36 items-center justify-center rounded border border-dashed border-slate-200 text-xs text-slate-400">
    {message}
  </div>
);

export const CommercialCharts: React.FC<CommercialChartsProps> = ({
  metrics,
  settings,
  onSelectProject,
  onSelectVendor,
  onSelectPrStatus,
}) => {
  const sym = settings.currencySymbol || '₹';
  const projItems = metrics.projectSummaries.slice(0, 8);
  const maxAwardPo = Math.max(
    1,
    ...projItems.flatMap((s) => [s.revisedAwardedValue, s.totalPoValueInclGst, s.estimatedProjectCost])
  );
  const maxProfitAbs = Math.max(1, ...projItems.map((s) => Math.abs(s.estimatedProjectProfit)));
  const maxMarginAbs = Math.max(
    10,
    ...projItems.map((s) => Math.abs(s.estimatedMarginPercent ?? 0))
  );
  const vendorItems = metrics.vendorTotals.slice(0, 8);
  const maxVendor = Math.max(1, ...vendorItems.map((v) => v.totalInclGst));
  const maxPayOut = Math.max(1, metrics.totalPaymentsMade, metrics.totalOutstandingPoAmount);
  const prItems = metrics.prByStatus.filter((p) => p.count > 0);
  const maxPrAmt = Math.max(1, ...metrics.prByStatus.map((p) => p.totalAmount));

  const statusColor: Record<PaymentRequestStatus, string> = {
    Draft: 'bg-slate-400',
    Submitted: 'bg-amber-500',
    Approved: 'bg-sky-600',
    Rejected: 'bg-red-500',
    Paid: 'bg-emerald-600',
    Cancelled: 'bg-slate-300',
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* 1. Awarded vs PO Value by Project */}
      <ChartCard
        title="Awarded vs PO Value by Project"
        subtitle="Click a project row to open full commercial breakdown"
      >
        {projItems.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="space-y-3">
            {projItems.map((s) => (
              <button
                key={s.project.id}
                type="button"
                onClick={() => onSelectProject?.(s.project.id)}
                className="block w-full rounded p-1 text-left hover:bg-slate-50"
                title={`${s.project.projectName} — Revised Awarded: ${formatCurrency(s.revisedAwardedValue, settings)} | PO (Incl. GST): ${formatCurrency(s.totalPoValueInclGst, settings)}`}
              >
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="truncate font-medium text-slate-800">
                    {s.project.projectCode} · {s.project.projectName}
                  </span>
                  <span className="ml-2 shrink-0 tabular-nums text-slate-500">
                    {compactInr(s.revisedAwardedValue, sym)} / {compactInr(s.totalPoValueInclGst, sym)}
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="h-2 w-full rounded bg-slate-100">
                    <div
                      className="h-2 rounded bg-slate-800"
                      style={{ width: `${Math.min(100, (s.revisedAwardedValue / maxAwardPo) * 100)}%` }}
                    />
                  </div>
                  <div className="h-2 w-full rounded bg-slate-100">
                    <div
                      className="h-2 rounded bg-teal-600"
                      style={{ width: `${Math.min(100, (s.totalPoValueInclGst / maxAwardPo) * 100)}%` }}
                    />
                  </div>
                </div>
              </button>
            ))}
            <div className="flex items-center gap-4 pt-1 text-[10px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-sm bg-slate-800" /> Revised Awarded
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-sm bg-teal-600" /> PO Value (Incl. GST)
              </span>
            </div>
          </div>
        )}
      </ChartCard>

      {/* 2. Awarded vs Estimated Cost */}
      <ChartCard
        title="Awarded vs Estimated Project Cost"
        subtitle="Uses selected Margin Mode and GST recoverability basis"
      >
        {projItems.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="space-y-3">
            {projItems.map((s) => (
              <button
                key={s.project.id}
                type="button"
                onClick={() => onSelectProject?.(s.project.id)}
                className="block w-full rounded p-1 text-left hover:bg-slate-50"
                title={`Revised Awarded: ${formatCurrency(s.revisedAwardedValue, settings)} | Est. Cost: ${formatCurrency(s.estimatedProjectCost, settings)}`}
              >
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="truncate font-medium text-slate-800">{s.project.projectName}</span>
                  <span
                    className={`ml-2 shrink-0 tabular-nums ${s.estimatedProjectCost > s.revisedAwardedValue ? 'font-semibold text-red-700' : 'text-slate-500'}`}
                  >
                    {compactInr(s.estimatedProjectCost, sym)} cost
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="h-2 w-full rounded bg-slate-100">
                    <div
                      className="h-2 rounded bg-slate-700"
                      style={{ width: `${Math.min(100, (s.revisedAwardedValue / maxAwardPo) * 100)}%` }}
                    />
                  </div>
                  <div className="h-2 w-full rounded bg-slate-100">
                    <div
                      className={`h-2 rounded ${s.isOverBudget ? 'bg-red-600' : 'bg-amber-500'}`}
                      style={{ width: `${Math.min(100, (s.estimatedProjectCost / maxAwardPo) * 100)}%` }}
                    />
                  </div>
                </div>
              </button>
            ))}
            <div className="flex items-center gap-4 pt-1 text-[10px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-sm bg-slate-700" /> Revised Awarded
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-sm bg-amber-500" /> Est. Cost
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-sm bg-red-600" /> Over Target Budget
              </span>
            </div>
          </div>
        )}
      </ChartCard>

      {/* 3. Estimated Profit by Project */}
      <ChartCard
        title="Estimated Profit by Project"
        subtitle="Revised Awarded − Estimated Cost (never cash payments)"
      >
        {projItems.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="space-y-2.5">
            {projItems.map((s) => {
              const neg = s.estimatedProjectProfit < 0;
              return (
                <button
                  key={s.project.id}
                  type="button"
                  onClick={() => onSelectProject?.(s.project.id)}
                  className="block w-full rounded p-1 text-left hover:bg-slate-50"
                  title={`${s.project.projectName}: ${formatCurrency(s.estimatedProjectProfit, settings)}`}
                >
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="truncate font-medium text-slate-800">{s.project.projectName}</span>
                    <span className={`ml-2 shrink-0 font-semibold tabular-nums ${neg ? 'text-red-700' : 'text-emerald-700'}`}>
                      {compactInr(s.estimatedProjectProfit, sym)}
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded bg-slate-100">
                    <div
                      className={`h-2.5 rounded ${neg ? 'bg-red-600' : 'bg-emerald-600'}`}
                      style={{ width: `${Math.min(100, (Math.abs(s.estimatedProjectProfit) / maxProfitAbs) * 100)}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </ChartCard>

      {/* 4. Margin % by Project */}
      <ChartCard
        title="Estimated Margin % by Project"
        subtitle="Displays N/A when Revised Awarded Value is zero"
      >
        {projItems.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="space-y-2.5">
            {projItems.map((s) => {
              const pct = s.estimatedMarginPercent;
              const neg = pct !== null && pct < 0;
              return (
                <button
                  key={s.project.id}
                  type="button"
                  onClick={() => onSelectProject?.(s.project.id)}
                  className="block w-full rounded p-1 text-left hover:bg-slate-50"
                >
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="truncate font-medium text-slate-800">{s.project.projectName}</span>
                    <span className={`ml-2 shrink-0 font-semibold tabular-nums ${pct === null ? 'text-slate-400' : neg ? 'text-red-700' : 'text-teal-700'}`}>
                      {pct === null ? 'N/A' : `${pct.toFixed(1)}%`}
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded bg-slate-100">
                    {pct !== null && (
                      <div
                        className={`h-2.5 rounded ${neg ? 'bg-red-600' : 'bg-teal-600'}`}
                        style={{ width: `${Math.min(100, (Math.abs(pct) / maxMarginAbs) * 100)}%` }}
                      />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </ChartCard>

      {/* 5. PO Payments vs Outstanding */}
      <ChartCard
        title="PO Payments Made vs Outstanding"
        subtitle="Actual Posted manual payments compared to remaining PO balance"
      >
        {metrics.totalPaymentsMade === 0 && metrics.totalOutstandingPoAmount === 0 ? (
          <EmptyState />
        ) : (
          <div className="space-y-4 pt-2">
            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">Actual Payments Made (Posted)</span>
                <span className="font-semibold tabular-nums text-emerald-700">
                  {formatCurrency(metrics.totalPaymentsMade, settings)}
                </span>
              </div>
              <div className="h-5 w-full rounded bg-slate-100">
                <div
                  className="h-5 rounded bg-emerald-600 transition-all"
                  style={{ width: `${Math.min(100, (Math.max(0, metrics.totalPaymentsMade) / maxPayOut) * 100)}%` }}
                />
              </div>
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">Outstanding PO Amount</span>
                <span className="font-semibold tabular-nums text-amber-700">
                  {formatCurrency(metrics.totalOutstandingPoAmount, settings)}
                </span>
              </div>
              <div className="h-5 w-full rounded bg-slate-100">
                <div
                  className="h-5 rounded bg-amber-500 transition-all"
                  style={{ width: `${Math.min(100, (Math.max(0, metrics.totalOutstandingPoAmount) / maxPayOut) * 100)}%` }}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 rounded border border-slate-100 bg-slate-50 p-2.5 text-[11px]">
              <div>
                <div className="text-slate-500">Total Active POs (Incl. GST)</div>
                <div className="font-semibold tabular-nums text-slate-900">
                  {formatCurrency(metrics.totalPoValueInclGst, settings)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Payment Progress</div>
                <div className="font-semibold tabular-nums text-slate-900">
                  {metrics.totalPoValueInclGst > 0
                    ? `${((metrics.totalPaymentsMade / metrics.totalPoValueInclGst) * 100).toFixed(1)}%`
                    : '0.0%'}
                </div>
              </div>
            </div>
          </div>
        )}
      </ChartCard>

      {/* 6. PO Value by Vendor */}
      <ChartCard
        title="PO Value by Vendor"
        subtitle="Top vendors by active PO value (Incl. GST) · click to filter"
      >
        {vendorItems.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="space-y-2.5">
            {vendorItems.map((v) => (
              <button
                key={v.vendor}
                type="button"
                onClick={() => onSelectVendor?.(v.vendor)}
                className="block w-full rounded p-1 text-left hover:bg-slate-50"
                title={`${v.vendor} (${v.poCount} POs) — Paid: ${formatCurrency(v.paid, settings)} | Outstanding: ${formatCurrency(v.outstanding, settings)}`}
              >
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="truncate font-medium text-slate-800">
                    {v.vendor} <span className="text-slate-400">({v.poCount})</span>
                  </span>
                  <span className="ml-2 shrink-0 tabular-nums text-slate-600">
                    {compactInr(v.totalInclGst, sym)}
                  </span>
                </div>
                <div className="h-2.5 w-full rounded bg-slate-100">
                  <div
                    className="h-2.5 rounded bg-indigo-600"
                    style={{ width: `${Math.min(100, (v.totalInclGst / maxVendor) * 100)}%` }}
                  />
                </div>
              </button>
            ))}
          </div>
        )}
      </ChartCard>

      {/* 7. Payment Requests by Status */}
      <div className="lg:col-span-2">
        <ChartCard
          title="Payment Requests by Status (Document Workflow Only)"
          subtitle="Payment requests do NOT reduce PO balances until an actual payment is posted"
        >
          {prItems.length === 0 ? (
            <EmptyState message="No payment requests created yet." />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {metrics.prByStatus.map((p) => (
                <button
                  key={p.status}
                  type="button"
                  onClick={() => onSelectPrStatus?.(p.status)}
                  className="rounded border border-slate-200 bg-slate-50 p-3 text-left transition-colors hover:border-teal-600 hover:bg-white"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-slate-700">{p.status}</span>
                    <span className="font-bold tabular-nums text-slate-900">{p.count}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full rounded bg-slate-200">
                    <div
                      className={`h-1.5 rounded ${statusColor[p.status]}`}
                      style={{ width: `${Math.min(100, (p.totalAmount / maxPrAmt) * 100)}%` }}
                    />
                  </div>
                  <div className="mt-1.5 text-[11px] font-semibold tabular-nums text-slate-800">
                    {compactInr(p.totalAmount, sym)}
                  </div>
                </button>
              ))}
            </div>
          )}
        </ChartCard>
      </div>
    </div>
  );
};
