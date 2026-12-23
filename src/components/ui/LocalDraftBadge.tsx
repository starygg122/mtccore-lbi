import React from 'react';
import { markNextDraftClearAsUserDelete } from '../../hooks/useLocalDraft';
import { FlaticonIcon } from './FlaticonIcon';

interface LocalDraftBadgeProps {
  hasDraft: boolean;
  lastSavedAt: number | null;
  onResetDraft?: () => void;
  compact?: boolean;
  className?: string;
}

function formatTimeWib(ts: number | null): string {
  if (!ts) return '';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ts));
  } catch {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
}

export const LocalDraftBadge: React.FC<LocalDraftBadgeProps> = ({
  hasDraft,
  lastSavedAt,
  onResetDraft,
  compact = false,
  className = '',
}) => {
  if (!hasDraft) return null;

  const timeStr = formatTimeWib(lastSavedAt);

  return (
    <div
      role="status"
      aria-live="polite"
      className={`print:hidden no-print inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-300/80 dark:border-amber-500/40 bg-amber-50/90 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200 ${
        compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'
      } ${className}`}
    >
      <span className="inline-flex items-center gap-1 font-medium">
        <FlaticonIcon
          name="disk"
          variant="rr"
          size="xs"
          className="text-amber-600 dark:text-amber-400 shrink-0"
        />
        <span>Draft tersimpan di perangkat ini</span>
        {timeStr && (
          <span className="font-mono tabular-nums text-amber-700/80 dark:text-amber-300/80">
            · {timeStr}
          </span>
        )}
      </span>

      {onResetDraft && (
        <button
          type="button"
          onClick={() => {
            markNextDraftClearAsUserDelete();
            onResetDraft();
          }}
          className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-amber-400/60 dark:border-amber-500/40 bg-white/80 dark:bg-[#0f172a]/70 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/20 font-semibold cursor-pointer transition-colors"
          title="Hapus draft lokal dan mulai form dari awal"
        >
          <FlaticonIcon name="trash" size="xs" />
          <span>Reset / Hapus Draft</span>
        </button>
      )}
    </div>
  );
};
