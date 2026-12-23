import React from 'react';
import { useTableDensityStore } from '../../stores/useTableDensityStore';

interface TableDensityToggleProps {
  className?: string;
}

/**
 * Sakelar Kerapatan Tabel (Nyaman vs Compact) untuk layar desktop (>= 768px).
 * Otomatis disembunyikan di mobile (< 768px) dan saat mencetak (print:hidden).
 */
export const TableDensityToggle: React.FC<TableDensityToggleProps> = React.memo(
  ({ className = '' }) => {
    const tableDensity = useTableDensityStore((s) => s.tableDensity);
    const setTableDensity = useTableDensityStore((s) => s.setTableDensity);

    return (
      <div
        role="group"
        aria-label="Kerapatan baris tabel"
        className={`hidden md:inline-flex print:hidden no-print items-center rounded-lg bg-slate-200/75 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/70 p-0.5 shrink-0 ${className}`}
      >
        <button
          type="button"
          aria-pressed={tableDensity === 'comfortable'}
          title="Mode Nyaman"
          onClick={() => setTableDensity('comfortable')}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
            tableDensity === 'comfortable'
              ? 'bg-white dark:bg-[#1e293b] text-[#0f172a] dark:text-[#f8fafc] shadow-2xs border border-slate-200/90 dark:border-amber-500/40 font-semibold'
              : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] border border-transparent'
          }`}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className="w-3.5 h-3.5 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          >
            <line x1="2.5" y1="3.5" x2="13.5" y2="3.5" />
            <line x1="2.5" y1="8" x2="13.5" y2="8" />
            <line x1="2.5" y1="12.5" x2="13.5" y2="12.5" />
          </svg>
          <span className="hidden xl:inline">Nyaman</span>
        </button>

        <button
          type="button"
          aria-pressed={tableDensity === 'compact'}
          title="Mode Compact"
          onClick={() => setTableDensity('compact')}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
            tableDensity === 'compact'
              ? 'bg-[#f59e0b] text-[#0f172a] shadow-2xs border border-amber-500 font-semibold'
              : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] border border-transparent'
          }`}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className="w-3.5 h-3.5 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          >
            <line x1="2.5" y1="3" x2="13.5" y2="3" />
            <line x1="2.5" y1="6.3" x2="13.5" y2="6.3" />
            <line x1="2.5" y1="9.7" x2="13.5" y2="9.7" />
            <line x1="2.5" y1="13" x2="13.5" y2="13" />
          </svg>
          <span className="hidden xl:inline">Compact</span>
        </button>
      </div>
    );
  }
);

TableDensityToggle.displayName = 'TableDensityToggle';
