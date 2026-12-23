import React from 'react';
import { FlaticonIcon } from './FlaticonIcon';

export type ReadinessTone = 'done' | 'pending' | 'warning' | 'info';

export interface ReadinessCheckItem {
  id: string;
  label: string;
  tone: ReadinessTone;
  title?: string;
}

interface StickyFormFooterProps {
  checks: ReadinessCheckItem[];
  actions: React.ReactNode;
  statusNote?: string | null;
  className?: string;
}

const CHECK_TONE_CLASSES: Record<ReadinessTone, string> = {
  done:
    'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/35',
  warning:
    'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-300/80 dark:border-amber-500/35',
  pending:
    'bg-slate-100/90 dark:bg-slate-800/80 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700/70',
  info:
    'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/35',
};

/**
 * Sticky Bottom Action Bar dengan glassmorphism tipis + Checklist Kesiapan Form real-time.
 * Otomatis tersembunyi saat cetak (print:hidden no-print) & adaptif Dark/Light Mode.
 */
export const StickyFormFooter: React.FC<StickyFormFooterProps> = React.memo(
  ({ checks, actions, statusNote, className = '' }) => {
    return (
      <div
        data-sticky-form-footer="true"
        className={`sticky bottom-0 z-30 print:hidden no-print -mx-1 px-3 sm:px-4 py-2.5 rounded-t-xl sm:rounded-xl bg-white/88 dark:bg-[#0f172a]/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-700/80 shadow-[0_-6px_24px_-8px_rgba(15,23,42,0.14)] dark:shadow-[0_-10px_28px_-8px_rgba(2,6,23,0.72)] transition-shadow ${className}`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          {/* Sisi Kiri: Checklist Kesiapan Real-Time */}
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {checks.map((item) => (
              <span
                key={item.id}
                title={item.title}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium tabular-nums whitespace-nowrap ${CHECK_TONE_CLASSES[item.tone]}`}
              >
                {item.tone === 'done' ? (
                  <FlaticonIcon name="check-circle" variant="sr" size="xs" />
                ) : item.tone === 'warning' ? (
                  <FlaticonIcon name="triangle-warning" variant="sr" size="xs" />
                ) : item.tone === 'info' ? (
                  <span className="w-1.5 h-1.5 rounded-full bg-current shrink-0" />
                ) : (
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-slate-500 shrink-0" />
                )}
                <span>{item.label}</span>
              </span>
            ))}
            {statusNote && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-xs">
                {statusNote}
              </span>
            )}
          </div>

          {/* Sisi Kanan: Tombol Aksi Utama */}
          <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">{actions}</div>
        </div>
      </div>
    );
  }
);

StickyFormFooter.displayName = 'StickyFormFooter';
