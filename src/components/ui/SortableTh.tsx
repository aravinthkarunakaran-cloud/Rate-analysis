import React from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';

export type SortDir = 'asc' | 'desc';

export interface SortState<K extends string = string> {
  key: K;
  dir: SortDir;
}

export function toggleSort<K extends string>(
  prev: SortState<K> | null,
  key: K,
  defaultDir: SortDir = 'asc'
): SortState<K> {
  if (prev && prev.key === key) {
    return { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' };
  }
  return { key, dir: defaultDir };
}

function isEmptySortValue(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === 'string') return v.trim() === '';
  if (typeof v === 'number') return Number.isNaN(v);
  return false;
}

export function compareSortValues(a: unknown, b: unknown, dir: SortDir): number {
  const aEmpty = isEmptySortValue(a);
  const bEmpty = isEmptySortValue(b);
  if (aEmpty && bEmpty) return 0;
  // Always keep empty/missing values at the bottom regardless of sort direction
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  let result = 0;
  if (typeof a === 'number' && typeof b === 'number') {
    result = a - b;
  } else if (typeof a === 'boolean' && typeof b === 'boolean') {
    result = a === b ? 0 : a ? 1 : -1;
  } else {
    result = String(a).localeCompare(String(b), undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  }

  return dir === 'asc' ? result : -result;
}

export interface SortableThProps<K extends string = string> {
  label: React.ReactNode;
  sortKey: K;
  sort: SortState<K> | null;
  onSort: (key: K) => void;
  align?: 'left' | 'right' | 'center';
  className?: string;
  title?: string;
}

export function SortableTh<K extends string = string>({
  label,
  sortKey,
  sort,
  onSort,
  align = 'left',
  className = '',
  title,
}: SortableThProps<K>) {
  const isActive = sort?.key === sortKey;
  const dir = isActive ? sort.dir : null;

  const alignClass =
    align === 'right'
      ? 'text-right'
      : align === 'center'
        ? 'text-center'
        : 'text-left';

  const justifyClass =
    align === 'right'
      ? 'justify-end'
      : align === 'center'
        ? 'justify-center'
        : 'justify-start';

  const ariaSort = isActive
    ? dir === 'asc'
      ? 'ascending'
      : 'descending'
    : 'none';

  return (
    <th
      aria-sort={ariaSort}
      className={`px-3 py-2.5 ${alignClass} ${isActive ? 'text-indigo-700' : ''} ${className}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        title={title || `Sort by ${typeof label === 'string' ? label : sortKey}`}
        className={`inline-flex w-full items-center gap-1 select-none rounded transition-colors hover:text-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 ${justifyClass}`}
      >
        <span className="truncate">{label}</span>
        {dir === 'asc' ? (
          <ArrowUp className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
        ) : dir === 'desc' ? (
          <ArrowDown className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
        ) : (
          <ArrowUpDown className="h-3 w-3 shrink-0 text-slate-400/80" />
        )}
      </button>
    </th>
  );
}
