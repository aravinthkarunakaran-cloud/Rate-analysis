import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { Completeness } from '../../utils/completeness';

export const CompletenessBadge: React.FC<{ result: Completeness | undefined; onClick?: () => void }> = ({ result, onClick }) => {
  if (!result || !result.isIncomplete) return null;
  const title = `Missing details — click to fill:\n${result.missing
    .map((m) => `• ${m.label}${m.severity === 'red' ? ' (required)' : ''}`)
    .join('\n')}`;
  const className =
    result.redCount > 0
      ? 'ml-1.5 inline-flex items-center gap-0.5 whitespace-nowrap rounded-full border border-red-300 bg-red-50 min-h-[36px] px-2.5 py-1.5 align-middle text-[11px] touch-manipulation select-none active:scale-95 font-semibold text-red-700'
      : 'ml-1.5 inline-flex items-center gap-0.5 whitespace-nowrap rounded-full border border-amber-300 bg-amber-50 min-h-[36px] px-2.5 py-1.5 align-middle text-[11px] touch-manipulation select-none active:scale-95 font-semibold text-amber-800';
  return (
    <button type="button" className={`${className} cursor-pointer hover:brightness-95`} title={title}
      aria-label={`Fill ${result.missing.length} missing details: ${result.missing.map((m) => m.label).join(', ')}`}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onClick?.(); }}>
      <AlertTriangle className="pointer-events-none h-3.5 w-3.5" />
      <span className="pointer-events-none">{result.missing.length} missing — tap to fill</span>
    </button>
  );
};

export const IncompleteOnlyChip: React.FC<{
  active: boolean;
  count: number;
  onToggle: () => void;
}> = ({ active, count, onToggle }) => (
  <button
    type="button"
    onClick={onToggle}
    title="Show only records with missing details to fill"
    className={
      active
        ? 'inline-flex items-center gap-1 rounded-full border border-red-600 bg-red-600 min-h-[36px] px-3 py-2 text-xs touch-manipulation font-medium text-white hover:bg-red-700'
        : 'inline-flex items-center gap-1 rounded-full border border-red-300 bg-red-50 min-h-[36px] px-3 py-2 text-xs touch-manipulation font-medium text-red-700 hover:bg-red-100'
    }
  >
    <AlertTriangle className="h-3.5 w-3.5" />
    Incomplete only ({count})
  </button>
);
