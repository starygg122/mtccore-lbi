import React from 'react';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { formatWibTime, useServerTime } from '../../hooks/useServerTime';

interface LiveClockProps {
  format?: 'short' | 'full';
  className?: string;
}

/**
 * Komponen jam terisolasi berbasis jam server absolut WIB (`get_server_time()`).
 * Kebal terhadap perubahan jam perangkat user.
 */
export const LiveClock: React.FC<LiveClockProps> = React.memo(({ format = 'short', className = '' }) => {
  const { wibTimeShort, wibTimeFull } = useServerTime(format === 'short' ? 10000 : 1000);
  return (
    <span className={`tabular-nums ${className}`}>
      {format === 'short' ? wibTimeShort : wibTimeFull}
    </span>
  );
});

LiveClock.displayName = 'LiveClock';

interface ShiftCountdownProps {
  targetEndMs?: number;
  extendMinutes?: number;
  serverNowMs?: number;
  labelPrefix?: string;
}

/**
 * Komponen hitung mundur batas waktu jendela pengisian berbasis jam server WIB absolut.
 */
export const ShiftCountdown: React.FC<ShiftCountdownProps> = React.memo(
  ({ targetEndMs, extendMinutes = 0, serverNowMs: externalServerNowMs, labelPrefix = 'Batas isi' }) => {
    const { serverNowMs: hookServerNowMs } = useServerTime(1000);
    const nowMs = externalServerNowMs ?? hookServerNowMs;

    let text = '--:--';
    let deadlineStr = '--:--';
    let expired = false;

    if (typeof targetEndMs === 'number' && Number.isFinite(targetEndMs)) {
      deadlineStr = formatWibTime(targetEndMs, false);
      const diffMs = targetEndMs - nowMs;

      if (diffMs <= 0) {
        text = 'Waktu habis';
        expired = true;
      } else {
        const totalMin = Math.floor(diffMs / 60000);
        const sec = Math.floor((diffMs % 60000) / 1000);
        text = `${String(totalMin).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
      }
    }

    return (
      <div className="text-xs text-[#475569] dark:text-slate-400 flex flex-wrap items-center gap-1.5 tabular-nums">
        <FlaticonIcon name="clock" size="sm" className="text-amber-700 dark:text-amber-300" />
        <span>
          {labelPrefix} <strong className="text-[#0f172a] dark:text-[#f8fafc] font-mono tabular-nums">{deadlineStr} WIB</strong>
          {extendMinutes > 0 && (
            <span className="text-amber-700 dark:text-amber-300 ml-1 tabular-nums">(+{extendMinutes} mnt extend)</span>
          )}
        </span>
        <span>• sisa</span>
        <span
          className={`px-2 py-0.5 rounded font-mono font-bold tabular-nums ${
            expired
              ? 'mieruka-pill-kritis'
              : 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
          }`}
        >
          {text}
        </span>
      </div>
    );
  }
);

ShiftCountdown.displayName = 'ShiftCountdown';
