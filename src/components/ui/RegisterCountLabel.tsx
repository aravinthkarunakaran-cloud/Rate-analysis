import React from 'react';

/**
 * "Showing X of Y total" line for registers, naming every active filter so
 * a filtered register count is never mistaken for data loss when it differs
 * from the nav badge / export total (e.g. 540 shown vs 562 total).
 */
export const RegisterCountLabel: React.FC<{
  shown: number;
  total: number;
  activeFilters?: string[];
  note?: string;
}> = ({ shown, total, activeFilters = [], note }) => (
  <p className="text-xs text-slate-500" aria-live="polite">
    Showing <strong className="tabular-nums text-slate-700">{shown}</strong> of{' '}
    <strong className="tabular-nums text-slate-700">{total}</strong> total
    {shown < total && activeFilters.length > 0 && <> — filtered by {activeFilters.join(', ')} ({total - shown} hidden by filters)</>}
    {shown < total && activeFilters.length === 0 && <> — {total - shown} not shown (check filters above)</>}
    {note && <> · {note}</>}
  </p>
);
