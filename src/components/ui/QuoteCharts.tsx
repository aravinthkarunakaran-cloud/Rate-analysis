import React, { useState } from 'react';
import type { QuoteStatus } from '../../types';
import {
  formatInr,
  formatInrCompact,
  type QuoteDashboardMetrics,
} from '../../utils/quoteCalculations';

const STATUS_COLORS: Record<QuoteStatus, string> = {
  Won: '#0f766e', // teal-700
  'BOQ Pending': '#d97706', // amber-600
  'Under Negotiation': '#2563eb', // blue-600
  Dropped: '#dc2626', // red-600
};

const TYPE_COLORS = ['#0f766e', '#334155', '#2563eb', '#64748b'];

interface ChartCardProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

const ChartCard: React.FC<ChartCardProps> = ({ title, subtitle, children }) => (
  <div className="flex flex-col rounded-lg border border-slate-200 bg-white p-5">
    <div className="mb-4">
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
    </div>
    <div className="flex-1">{children}</div>
  </div>
);

const EmptyChart: React.FC<{ message?: string }> = ({ message = 'No matching quotes to display.' }) => (
  <div className="flex h-44 items-center justify-center rounded-md border border-dashed border-slate-200 text-xs text-slate-500">
    {message}
  </div>
);

interface QuoteChartsProps {
  metrics: QuoteDashboardMetrics;
}

export const QuoteCharts: React.FC<QuoteChartsProps> = ({ metrics }) => {
  const [hoveredMonthIdx, setHoveredMonthIdx] = useState<number | null>(null);
  const [hoveredRateIdx, setHoveredRateIdx] = useState<number | null>(null);

  const maxStatusCount = Math.max(1, ...metrics.byStatus.map((s) => s.count));
  const maxStatusVal = Math.max(1, ...metrics.byStatus.map((s) => s.totalValue));
  const maxFirmVal = Math.max(1, ...metrics.valueByFirm.map((f) => f.totalValue));
  const maxTypeVal = Math.max(1, ...metrics.valueByBoqType.map((t) => t.totalValue));
  const totalWonDropped = metrics.wonVsDropped.won + metrics.wonVsDropped.dropped;

  const wonPct = totalWonDropped > 0 ? (metrics.wonVsDropped.won / totalWonDropped) * 100 : 0;
  const droppedPct = totalWonDropped > 0 ? (metrics.wonVsDropped.dropped / totalWonDropped) * 100 : 0;
  const donutRadius = 52;
  const donutCirc = 2 * Math.PI * donutRadius;
  const wonArc = (wonPct / 100) * donutCirc;
  const droppedArc = (droppedPct / 100) * donutCirc;

  // Monthly Trend SVG geometry
  const trendData = metrics.monthlyTrend;
  const maxTrendVal = Math.max(1, ...trendData.map((m) => m.totalValue));
  const maxTrendCount = Math.max(1, ...trendData.map((m) => m.count));

  // Win Rate Over Time geometry
  const ratePoints = trendData.map((m, i) => ({
    ...m,
    idx: i,
  }));

  return (
    <div className="space-y-5">
      {/* Row 1: Quotes by Status + Quoted Value by Status */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ChartCard title="Quotes by Status" subtitle="Count of quotes per pipeline stage">
          {metrics.totalQuotes === 0 ? (
            <EmptyChart />
          ) : (
            <div className="space-y-3">
              {metrics.byStatus.map((s) => {
                const widthPct = (s.count / maxStatusCount) * 100;
                return (
                  <div key={s.status} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 font-medium text-slate-700">
                        <span
                          className="h-2.5 w-2.5 rounded-sm"
                          style={{ backgroundColor: STATUS_COLORS[s.status] }}
                        />
                        {s.status}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-slate-900">
                        {s.count}{' '}
                        <span className="font-normal text-slate-400">
                          ({metrics.totalQuotes > 0 ? Math.round((s.count / metrics.totalQuotes) * 100) : 0}%)
                        </span>
                      </span>
                    </div>
                    <div className="h-5 w-full overflow-hidden rounded bg-slate-100">
                      <div
                        className="h-full rounded transition-all duration-300"
                        title={`${s.status}: ${s.count} quote(s) · ${formatInr(s.totalValue)}`}
                        style={{
                          width: `${Math.max(widthPct, s.count > 0 ? 3 : 0)}%`,
                          backgroundColor: STATUS_COLORS[s.status],
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </ChartCard>

        <ChartCard title="Quoted Value by Status" subtitle="Total INR value (incl. GST) per stage">
          {metrics.totalQuotes === 0 ? (
            <EmptyChart />
          ) : (
            <div className="space-y-3">
              {metrics.byStatus.map((s) => {
                const widthPct = (s.totalValue / maxStatusVal) * 100;
                return (
                  <div key={s.status} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">{s.status}</span>
                      <span
                        className="font-mono font-semibold tabular-nums text-slate-900"
                        title={formatInr(s.totalValue)}
                      >
                        {formatInrCompact(s.totalValue)}
                      </span>
                    </div>
                    <div className="h-5 w-full overflow-hidden rounded bg-slate-100">
                      <div
                        className="h-full rounded transition-all duration-300"
                        title={`${s.status}: ${formatInr(s.totalValue)}`}
                        style={{
                          width: `${Math.max(widthPct, s.totalValue > 0 ? 3 : 0)}%`,
                          backgroundColor: STATUS_COLORS[s.status],
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </ChartCard>
      </div>

      {/* Row 2: Monthly Quote Submission Trend + Won vs Dropped */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <ChartCard
            title="Monthly Quote Submission Trend"
            subtitle="Quoted INR value (bars) and quote count by submission month"
          >
            {trendData.length === 0 ? (
              <EmptyChart message="No dated quote submissions in the selected filter range." />
            ) : (
              <div className="relative">
                <div className="flex h-52 items-end gap-2 border-b border-slate-200 px-1 pt-6">
                  {trendData.map((m, idx) => {
                    const barH = Math.max((m.totalValue / maxTrendVal) * 100, m.count > 0 ? 6 : 0);
                    const isHover = hoveredMonthIdx === idx;
                    return (
                      <div
                        key={m.monthKey}
                        className="group relative flex h-full flex-1 flex-col items-center justify-end"
                        onMouseEnter={() => setHoveredMonthIdx(idx)}
                        onMouseLeave={() => setHoveredMonthIdx(null)}
                      >
                        {isHover && (
                          <div className="pointer-events-none absolute -top-2 left-1/2 z-20 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-slate-900 px-2.5 py-1.5 text-[11px] text-white shadow-lg">
                            <div className="font-semibold">{m.label}</div>
                            <div>{m.count} quote(s)</div>
                            <div className="font-mono">{formatInr(m.totalValue)}</div>
                          </div>
                        )}
                        <span className="mb-1 text-[10px] font-mono tabular-nums text-slate-500">
                          {m.count}
                        </span>
                        <div
                          className={`w-full max-w-[44px] rounded-t transition-colors ${
                            isHover ? 'bg-teal-600' : 'bg-teal-700'
                          }`}
                          style={{ height: `${barH}%` }}
                          title={`${m.label}: ${m.count} quote(s), ${formatInr(m.totalValue)}`}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="mt-2 flex items-center gap-2 px-1">
                  {trendData.map((m) => (
                    <div
                      key={m.monthKey}
                      className="flex-1 truncate text-center text-[10px] font-medium text-slate-500"
                    >
                      {m.label}
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                  <span>Peak month count: {maxTrendCount}</span>
                  <span className="font-mono">Peak value: {formatInrCompact(maxTrendVal)}</span>
                </div>
              </div>
            )}
          </ChartCard>
        </div>

        <ChartCard
          title="Won vs Dropped Quotes"
          subtitle="Excludes BOQ Pending & Under Negotiation"
        >
          {totalWonDropped === 0 ? (
            <EmptyChart message="No closed quotes (Won or Dropped) yet." />
          ) : (
            <div className="flex flex-col items-center gap-4">
              <div className="relative h-36 w-36">
                <svg viewBox="0 0 130 130" className="h-full w-full -rotate-90">
                  <circle
                    cx="65"
                    cy="65"
                    r={donutRadius}
                    fill="none"
                    stroke="#f1f5f9"
                    strokeWidth="16"
                  />
                  <circle
                    cx="65"
                    cy="65"
                    r={donutRadius}
                    fill="none"
                    stroke="#0f766e"
                    strokeWidth="16"
                    strokeDasharray={`${wonArc} ${donutCirc}`}
                    strokeDashoffset={0}
                  />
                  <circle
                    cx="65"
                    cy="65"
                    r={donutRadius}
                    fill="none"
                    stroke="#dc2626"
                    strokeWidth="16"
                    strokeDasharray={`${droppedArc} ${donutCirc}`}
                    strokeDashoffset={-wonArc}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="font-mono text-xl font-bold tabular-nums text-slate-900">
                    {metrics.winRateLabel}
                  </span>
                  <span className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    Win Rate
                  </span>
                </div>
              </div>

              <div className="w-full space-y-2 text-xs">
                <div className="flex items-center justify-between rounded bg-teal-50 px-3 py-1.5">
                  <span className="flex items-center gap-2 font-medium text-teal-900">
                    <span className="h-2.5 w-2.5 rounded-full bg-teal-700" />
                    Won ({metrics.wonVsDropped.won})
                  </span>
                  <span className="font-mono font-semibold text-teal-900" title={formatInr(metrics.wonVsDropped.wonValue)}>
                    {formatInrCompact(metrics.wonVsDropped.wonValue)}
                  </span>
                </div>
                <div className="flex items-center justify-between rounded bg-red-50 px-3 py-1.5">
                  <span className="flex items-center gap-2 font-medium text-red-900">
                    <span className="h-2.5 w-2.5 rounded-full bg-red-600" />
                    Dropped ({metrics.wonVsDropped.dropped})
                  </span>
                  <span className="font-mono font-semibold text-red-900" title={formatInr(metrics.wonVsDropped.droppedValue)}>
                    {formatInrCompact(metrics.wonVsDropped.droppedValue)}
                  </span>
                </div>
              </div>
            </div>
          )}
        </ChartCard>
      </div>

      {/* Row 3: Value by Firm + Value by BOQ Type */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ChartCard title="Quote Value by Firm" subtitle="Top client firms by total quoted value (INR)">
          {metrics.valueByFirm.length === 0 ? (
            <EmptyChart />
          ) : (
            <div className="space-y-3">
              {metrics.valueByFirm.slice(0, 8).map((f) => {
                const totalW = (f.totalValue / maxFirmVal) * 100;
                const wonW = f.totalValue > 0 ? (f.wonValue / maxFirmVal) * 100 : 0;
                return (
                  <div key={f.label} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-slate-800" title={f.label}>
                        {f.label}{' '}
                        <span className="font-normal text-slate-400">({f.count})</span>
                      </span>
                      <span className="shrink-0 font-mono font-semibold tabular-nums text-slate-900" title={formatInr(f.totalValue)}>
                        {formatInrCompact(f.totalValue)}
                      </span>
                    </div>
                    <div className="relative h-4 w-full overflow-hidden rounded bg-slate-100">
                      <div
                        className="absolute inset-y-0 left-0 rounded bg-slate-400"
                        style={{ width: `${Math.max(totalW, f.totalValue > 0 ? 3 : 0)}%` }}
                        title={`Total: ${formatInr(f.totalValue)}`}
                      />
                      {f.wonValue > 0 && (
                        <div
                          className="absolute inset-y-0 left-0 rounded bg-teal-700"
                          style={{ width: `${Math.max(wonW, 2)}%` }}
                          title={`Won: ${formatInr(f.wonValue)}`}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
              <div className="flex items-center gap-4 pt-1 text-[11px] text-slate-500">
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm bg-slate-400" /> Total Quoted
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm bg-teal-700" /> Won Value
                </span>
              </div>
            </div>
          )}
        </ChartCard>

        <ChartCard title="Quote Value by BOQ Type" subtitle="Comparison across Pakka, Google Sheet, and Client Provided BOQ">
          {metrics.totalQuotes === 0 ? (
            <EmptyChart />
          ) : (
            <div className="space-y-4">
              {metrics.valueByBoqType.map((t, idx) => {
                const widthPct = (t.totalValue / maxTypeVal) * 100;
                const share =
                  metrics.totalQuotedValue > 0
                    ? ((t.totalValue / metrics.totalQuotedValue) * 100).toFixed(1)
                    : '0.0';
                return (
                  <div key={t.label} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-800">
                        {t.label}{' '}
                        <span className="font-normal text-slate-400">({t.count} quotes)</span>
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-slate-900" title={formatInr(t.totalValue)}>
                        {formatInrCompact(t.totalValue)}{' '}
                        <span className="font-normal text-slate-400">({share}%)</span>
                      </span>
                    </div>
                    <div className="h-5 w-full overflow-hidden rounded bg-slate-100">
                      <div
                        className="h-full rounded transition-all duration-300"
                        title={`${t.label}: ${formatInr(t.totalValue)} (Won: ${formatInr(t.wonValue)})`}
                        style={{
                          width: `${Math.max(widthPct, t.totalValue > 0 ? 3 : 0)}%`,
                          backgroundColor: TYPE_COLORS[idx % TYPE_COLORS.length],
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </ChartCard>
      </div>

      {/* Row 4: Win Rate Over Time */}
      <ChartCard
        title="Win Rate Over Time"
        subtitle="Monthly Won ÷ (Won + Dropped) percentage — months with no closed quotes are shown as hollow gaps"
      >
        {ratePoints.every((p) => p.winRate === null) ? (
          <EmptyChart message="No closed quotes (Won or Dropped) with submission dates to plot win rate." />
        ) : (
          <div className="relative overflow-x-auto">
            <svg viewBox="0 0 640 190" className="h-48 w-full min-w-[420px]">
              {/* Horizontal gridlines */}
              {[0, 25, 50, 75, 100].map((tick) => {
                const y = 150 - (tick / 100) * 125;
                return (
                  <g key={tick}>
                    <line x1={42} y1={y} x2={624} y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
                    <text x={34} y={y + 3.5} textAnchor="end" fontSize="10" fill="#64748b">
                      {tick}%
                    </text>
                  </g>
                );
              })}

              {/* Line connecting non-null months */}
              {(() => {
                const n = ratePoints.length;
                const xFor = (i: number) =>
                  n === 1 ? 333 : 56 + (i / (n - 1)) * (608 - 56);
                const yFor = (val: number) => 150 - (val / 100) * 125;

                const segments: string[] = [];
                let current: string[] = [];
                for (const p of ratePoints) {
                  if (p.winRate !== null) {
                    current.push(`${xFor(p.idx)},${yFor(p.winRate)}`);
                  } else if (current.length > 0) {
                    if (current.length > 1) segments.push(current.join(' '));
                    current = [];
                  }
                }
                if (current.length > 1) segments.push(current.join(' '));

                return (
                  <>
                    {segments.map((pts, sIdx) => (
                      <polyline
                        key={sIdx}
                        points={pts}
                        fill="none"
                        stroke="#0f766e"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ))}
                    {ratePoints.map((p) => {
                      const cx = xFor(p.idx);
                      const isHover = hoveredRateIdx === p.idx;
                      return (
                        <g
                          key={p.monthKey}
                          onMouseEnter={() => setHoveredRateIdx(p.idx)}
                          onMouseLeave={() => setHoveredRateIdx(null)}
                        >
                          <text
                            x={cx}
                            y={172}
                            textAnchor="middle"
                            fontSize="10"
                            fill="#64748b"
                          >
                            {p.label}
                          </text>
                          {p.winRate !== null ? (
                            <>
                              <circle
                                cx={cx}
                                cy={yFor(p.winRate)}
                                r={isHover ? 6 : 4.2}
                                fill="#0f766e"
                                stroke="#fff"
                                strokeWidth="2"
                              />
                              {isHover && (
                                <g>
                                  <rect
                                    x={Math.min(520, Math.max(44, cx - 52))}
                                    y={Math.max(4, yFor(p.winRate) - 34)}
                                    width={104}
                                    height={26}
                                    rx={4}
                                    fill="#0f172a"
                                  />
                                  <text
                                    x={Math.min(572, Math.max(96, cx))}
                                    y={Math.max(20, yFor(p.winRate) - 17)}
                                    textAnchor="middle"
                                    fontSize="10"
                                    fill="#fff"
                                    fontWeight="600"
                                  >
                                    {p.winRate.toFixed(1)}% ({p.wonCount}W/{p.droppedCount}D)
                                  </text>
                                </g>
                              )}
                            </>
                          ) : (
                            <circle
                              cx={cx}
                              cy={150}
                              r={2.5}
                              fill="#fff"
                              stroke="#cbd5e1"
                              strokeWidth="1.5"
                            />
                          )}
                        </g>
                      );
                    })}
                  </>
                );
              })()}
            </svg>
          </div>
        )}
      </ChartCard>
    </div>
  );
};
