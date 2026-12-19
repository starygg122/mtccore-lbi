import React from 'react';
import {
  formatDateIdStandard,
  formatMonthYearId,
  shiftIsoDate,
  shiftYearMonth,
} from '../../lib/dateFormat';
import { FlaticonIcon } from './FlaticonIcon';

interface DateNavigatorProps {
  value: string;
  onChange: (nextValue: string) => void;
  mode?: 'date' | 'month';
  label?: string;
  ariaLabel?: string;
  min?: string;
  max?: string;
  allowClear?: boolean;
  allowEmpty?: boolean;
  className?: string;
}

export const DateNavigator: React.FC<DateNavigatorProps> = ({
  value,
  onChange,
  mode = 'date',
  label,
  ariaLabel,
  min,
  max,
  allowClear = false,
  allowEmpty = false,
  className = '',
}) => {
  const canClear = allowClear || allowEmpty;
  const handleStep = (delta: number) => {
    if (!value) {
      const now = new Date();
      const y = now.getFullYear();
      const m = String(now.getMonth() + 1).padStart(2, '0');
      const d = String(now.getDate()).padStart(2, '0');
      onChange(mode === 'month' ? `${y}-${m}` : `${y}-${m}-${d}`);
      return;
    }
    const next = mode === 'month' ? shiftYearMonth(value, delta) : shiftIsoDate(value, delta);
    if (min && next < min) return;
    if (max && next > max) return;
    onChange(next);
  };

  const displayLabel = value
    ? mode === 'month'
      ? formatMonthYearId(value)
      : formatDateIdStandard(value)
    : mode === 'month'
      ? 'Semua Bulan'
      : 'Pilih Tanggal';

  return (
    <div className={`inline-flex items-center gap-1 ${className}`}>
      {label && (
        <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400 mr-1">
          {label}
        </span>
      )}
      <div className="inline-flex items-center rounded-lg bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 overflow-hidden">
        <button
          type="button"
          onClick={() => handleStep(-1)}
          title={mode === 'month' ? 'Bulan Sebelumnya' : 'Hari Sebelumnya'}
          className="px-2 py-1.5 text-slate-500 dark:text-slate-400 hover:text-amber-700 dark:hover:text-amber-300 hover:bg-slate-100 dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
        >
          <FlaticonIcon name="angle-small-left" size="sm" />
        </button>

        <div className="relative flex items-center">
          <input
            type={mode}
            value={value}
            min={min}
            max={max}
            onChange={(e) => onChange(e.target.value)}
            aria-label={ariaLabel || label || (mode === 'month' ? 'Pilih Bulan' : 'Pilih Tanggal')}
            className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
          />
          <span className="px-2.5 py-1.5 text-xs font-medium text-[#0f172a] dark:text-[#f8fafc] tabular-nums whitespace-nowrap pointer-events-none select-none">
            {displayLabel}
          </span>
        </div>

        <button
          type="button"
          onClick={() => handleStep(1)}
          title={mode === 'month' ? 'Bulan Berikutnya' : 'Hari Berikutnya'}
          className="px-2 py-1.5 text-slate-500 dark:text-slate-400 hover:text-amber-700 dark:hover:text-amber-300 hover:bg-slate-100 dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
        >
          <FlaticonIcon name="angle-small-right" size="sm" />
        </button>

        {canClear && value && (
          <button
            type="button"
            onClick={() => onChange('')}
            title="Reset filter tanggal"
            className="px-2 py-1.5 border-l border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-600 dark:hover:text-red-300 transition-colors cursor-pointer"
          >
            <FlaticonIcon name="cross-small" size="xs" />
          </button>
        )}
      </div>
    </div>
  );
};
