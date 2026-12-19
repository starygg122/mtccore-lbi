import React from 'react';
import type { SortDirection, TableSortState } from '../../utils/pmNaturalSort';

interface PmSortableThProps<K extends string> {
  label: string;
  sortKey: K;
  activeSort: TableSortState<K> | null;
  onSort: (key: K, explicitDir?: SortDirection) => void;
  align?: 'left' | 'center' | 'right';
  className?: string;
  title?: string;
}

/**
 * Header kolom tabel PM dengan kontrol Sort Up (Asc) & Down (Desc) yang presisi.
 * - Klik label: toggle Asc <-> Desc
 * - Klik panah atas (▲): langsung Asc (A–Z / 0–xxx)
 * - Klik panah bawah (▼): langsung Desc (Z–A / xxx–0)
 */
export function PmSortableTh<K extends string>({
  label,
  sortKey,
  activeSort,
  onSort,
  align = 'left',
  className = '',
  title,
}: PmSortableThProps<K>) {
  const isActive = activeSort?.key === sortKey;
  const isAsc = isActive && activeSort?.dir === 'asc';
  const isDesc = isActive && activeSort?.dir === 'desc';

  const justifyClass =
    align === 'center'
      ? 'justify-center'
      : align === 'right'
        ? 'justify-end'
        : 'justify-start';

  const textAlignClass =
    align === 'center'
      ? 'text-center'
      : align === 'right'
        ? 'text-right'
        : 'text-left';

  return (
    <th
      aria-sort={isAsc ? 'ascending' : isDesc ? 'descending' : 'none'}
      className={`${textAlignClass} font-semibold select-none ${className}`}
    >
      <div className={`inline-flex items-center gap-1 ${justifyClass} max-w-full`}>
        <button
          type="button"
          onClick={() => onSort(sortKey)}
          title={title || `Urutkan berdasarkan ${label}`}
          className={`inline-flex items-center gap-1 cursor-pointer transition-colors hover:text-amber-900 dark:hover:text-amber-200 ${
            isActive ? 'text-amber-800 dark:text-amber-300' : 'text-[#475569] dark:text-slate-400'
          }`}
        >
          <span className="truncate">{label}</span>
        </button>

        <span className="inline-flex flex-col leading-none shrink-0 -space-y-0.5">
          <button
            type="button"
            aria-label={`Urutkan ${label} naik (A–Z / 0–xxx)`}
            title="Urutkan Naik (A–Z / 0–xxx)"
            onClick={(e) => {
              e.stopPropagation();
              onSort(sortKey, 'asc');
            }}
            className={`text-[8px] leading-[8px] px-0.5 cursor-pointer transition-colors ${
              isAsc ? 'text-amber-700 dark:text-amber-300' : 'text-slate-400 dark:text-slate-500 hover:text-[#0f172a] dark:hover:text-slate-100'
            }`}
          >
            ▲
          </button>
          <button
            type="button"
            aria-label={`Urutkan ${label} turun (Z–A / xxx–0)`}
            title="Urutkan Turun (Z–A / xxx–0)"
            onClick={(e) => {
              e.stopPropagation();
              onSort(sortKey, 'desc');
            }}
            className={`text-[8px] leading-[8px] px-0.5 cursor-pointer transition-colors ${
              isDesc ? 'text-amber-700 dark:text-amber-300' : 'text-slate-400 dark:text-slate-500 hover:text-[#0f172a] dark:hover:text-slate-100'
            }`}
          >
            ▼
          </button>
        </span>
      </div>
    </th>
  );
}
