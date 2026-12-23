import React from 'react';
import { FlaticonIcon, type FlaticonName } from './FlaticonIcon';

export type SelectionCardTone = 'emerald' | 'amber' | 'red' | 'sky' | 'gold';

interface SelectionCardProps {
  selected: boolean;
  onClick: () => void;
  title: string;
  description?: string;
  tone?: SelectionCardTone;
  icon?: FlaticonName;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
}

const SELECTED_STYLES: Record<
  SelectionCardTone,
  { card: string; check: string; title: string; desc: string }
> = {
  emerald: {
    card: 'bg-emerald-50/90 dark:bg-emerald-500/14 border-emerald-500 dark:border-emerald-400/80 ring-1 ring-emerald-500/35 shadow-[0_2px_12px_-3px_rgba(16,185,129,0.28)]',
    check: 'bg-emerald-500 border-emerald-500 text-white',
    title: 'text-emerald-800 dark:text-emerald-200',
    desc: 'text-emerald-700/85 dark:text-emerald-300/80',
  },
  amber: {
    card: 'bg-amber-50/95 dark:bg-amber-500/14 border-amber-500 dark:border-amber-400/80 ring-1 ring-amber-500/35 shadow-[0_2px_12px_-3px_rgba(245,158,11,0.28)]',
    check: 'bg-amber-500 border-amber-500 text-slate-950',
    title: 'text-amber-900 dark:text-amber-200',
    desc: 'text-amber-800/85 dark:text-amber-300/80',
  },
  gold: {
    card: 'bg-amber-50/95 dark:bg-amber-500/14 border-amber-500 dark:border-amber-400/80 ring-1 ring-amber-500/35 shadow-[0_2px_12px_-3px_rgba(245,158,11,0.28)]',
    check: 'bg-amber-500 border-amber-500 text-slate-950',
    title: 'text-amber-900 dark:text-amber-200',
    desc: 'text-amber-800/85 dark:text-amber-300/80',
  },
  red: {
    card: 'bg-red-50/95 dark:bg-red-500/14 border-red-500 dark:border-red-400/80 ring-1 ring-red-500/35 shadow-[0_2px_12px_-3px_rgba(239,68,68,0.26)]',
    check: 'bg-red-500 border-red-500 text-white',
    title: 'text-red-800 dark:text-red-200',
    desc: 'text-red-700/85 dark:text-red-300/80',
  },
  sky: {
    card: 'bg-sky-50/95 dark:bg-sky-500/14 border-sky-500 dark:border-sky-400/80 ring-1 ring-sky-500/35 shadow-[0_2px_12px_-3px_rgba(14,165,233,0.26)]',
    check: 'bg-sky-500 border-sky-500 text-white',
    title: 'text-sky-900 dark:text-sky-200',
    desc: 'text-sky-800/85 dark:text-sky-300/80',
  },
};

/**
 * Kartu Pilihan Radio Tegas:
 * - Lingkaran centang aktif di pojok kanan atas saat terpilih.
 * - Border warna tegas + ring halus + shadow lembut adaptif Light & Dark mode.
 */
export const SelectionCard: React.FC<SelectionCardProps> = React.memo(
  ({
    selected,
    onClick,
    title,
    description,
    tone = 'amber',
    icon,
    disabled = false,
    compact = false,
    className = '',
  }) => {
    const toneStyle = SELECTED_STYLES[tone];

    return (
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        disabled={disabled}
        onClick={onClick}
        className={`relative w-full rounded-xl border text-left transition-[border-color,background-color,box-shadow] duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          compact ? 'p-2.5 pr-8' : 'p-3.5 pr-10'
        } ${
          selected
            ? toneStyle.card
            : 'bg-slate-50/80 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/75 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-white dark:hover:bg-[#141f31] text-slate-700 dark:text-slate-300'
        } ${className}`}
      >
        {/* Indikator lingkaran centang pojok kanan atas */}
        <span
          aria-hidden="true"
          className={`absolute ${compact ? 'top-2.5 right-2.5 w-4 h-4' : 'top-3 right-3 w-5 h-5'} rounded-full border flex items-center justify-center transition-colors ${
            selected
              ? toneStyle.check
              : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-[#152033]'
          }`}
        >
          {selected && <FlaticonIcon name="check" size="xs" />}
        </span>

        <div className="flex items-start gap-2 min-w-0">
          {icon && (
            <FlaticonIcon
              name={icon}
              variant={selected ? 'sr' : 'rr'}
              size="sm"
              className={`mt-0.5 shrink-0 ${
                selected ? toneStyle.title : 'text-slate-400 dark:text-slate-500'
              }`}
            />
          )}
          <div className="min-w-0">
            <p
              className={`${compact ? 'text-xs' : 'text-sm'} font-semibold leading-snug ${
                selected ? toneStyle.title : 'text-[#0f172a] dark:text-[#f8fafc]'
              }`}
            >
              {title}
            </p>
            {description && (
              <p
                className={`text-[11px] leading-relaxed mt-0.5 ${
                  selected ? toneStyle.desc : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {description}
              </p>
            )}
          </div>
        </div>
      </button>
    );
  }
);

SelectionCard.displayName = 'SelectionCard';
