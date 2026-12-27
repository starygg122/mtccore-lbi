import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  clampMinuteForHour,
  formatHHMM,
  isHourAllowedInRange,
  isMinuteAllowedForHour,
  isTimeWithinShiftRange,
  normalizeHHMM,
  parseHHMM,
} from '../../utils/pmShiftTimeRules';
import { FlaticonIcon } from './FlaticonIcon';

export interface CustomTimePickerProps {
  value: string; // HH:MM
  onChange: (nextHHMM: string) => void;
  /** Batas awal rentang jam (HH:MM), digunakan jika restricted = true */
  minTime?: string | null;
  /** Batas akhir rentang jam (HH:MM), mendukung overnight jika maxTime <= minTime */
  maxTime?: string | null;
  /** True untuk role teknisi (jam/menit luar shift disabled); False untuk admin/superadmin */
  restricted?: boolean;
  /** Keterangan singkat di bawah field jam, misal: "Rentang kerja Shift 1: 07:00 - 15:30 WIB" */
  helperText?: string;
  errorText?: string | null;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);
const MOBILE_MQ = '(max-width: 767px)';

function useIsMobileTimePicker(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(MOBILE_MQ).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(MOBILE_MQ);
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isMobile;
}

export const CustomTimePicker: React.FC<CustomTimePickerProps> = ({
  value,
  onChange,
  minTime = null,
  maxTime = null,
  restricted = false,
  helperText,
  errorText,
  disabled = false,
  ariaLabel = 'Pilih Jam Pelaksanaan PM',
  className = '',
}) => {
  const isMobile = useIsMobileTimePicker();
  const [open, setOpen] = useState(false);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({});
  const [openUpward, setOpenUpward] = useState(false);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const cleanValue = useMemo(() => normalizeHHMM(value, '07:00'), [value]);
  const { hour: selectedHour, minute: selectedMinute } = useMemo(
    () => parseHHMM(cleanValue),
    [cleanValue]
  );

  const hasRangeRestriction = Boolean(restricted && minTime && maxTime);
  const safeMin = minTime ? normalizeHHMM(minTime, '00:00') : '00:00';
  const safeMax = maxTime ? normalizeHHMM(maxTime, '23:59') : '23:59';

  const isCurrentValid = useMemo(() => {
    if (!hasRangeRestriction) return true;
    return isTimeWithinShiftRange(cleanValue, safeMin, safeMax);
  }, [hasRangeRestriction, cleanValue, safeMin, safeMax]);

  const updateDesktopPosition = useCallback(() => {
    if (isMobile || !triggerRef.current || typeof window === 'undefined') return;
    const rect = triggerRef.current.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const margin = 10;
    const panelWidth = Math.min(396, viewportW - margin * 2);
    const estHeight = 356;

    const spaceBelow = viewportH - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const shouldFlip = spaceBelow < estHeight && spaceAbove > spaceBelow;

    let left = rect.left;
    if (left + panelWidth > viewportW - margin) {
      left = Math.max(margin, viewportW - margin - panelWidth);
    }

    setOpenUpward(shouldFlip);
    setPanelStyle({
      position: 'fixed',
      left,
      width: panelWidth,
      ...(shouldFlip
        ? { bottom: Math.max(margin, viewportH - rect.top + 6) }
        : { top: Math.max(margin, rect.bottom + 6) }),
    });
  }, [isMobile]);

  useLayoutEffect(() => {
    if (!open || isMobile) return;
    updateDesktopPosition();
    const handleReposition = () => updateDesktopPosition();
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, isMobile, updateDesktopPosition]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const handleSelectHour = (h: number) => {
    if (hasRangeRestriction && !isHourAllowedInRange(h, safeMin, safeMax)) return;
    const nextMin = hasRangeRestriction
      ? clampMinuteForHour(h, selectedMinute, safeMin, safeMax)
      : selectedMinute;
    onChange(formatHHMM(h, nextMin));
  };

  const handleSelectMinute = (m: number) => {
    if (hasRangeRestriction && !isMinuteAllowedForHour(selectedHour, m, safeMin, safeMax)) return;
    onChange(formatHHMM(selectedHour, m));
  };

  const renderPickerBody = () => (
    <div className="flex flex-col max-h-[78dvh] sm:max-h-[420px]">
      {/* Header Popover / Bottom Sheet */}
      <div className="px-3.5 py-2.5 bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/70 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <FlaticonIcon name="clock" variant="sr" size="sm" className="text-amber-700 dark:text-amber-300 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] font-mono tabular-nums">
              {cleanValue} WIB
            </p>
            <p className="text-[10.5px] text-[#475569] dark:text-slate-400 truncate">
              {hasRangeRestriction
                ? `Terkunci rentang ${safeMin} – ${safeMax} WIB`
                : 'Mode Bebas (00:00 – 23:59 WIB)'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/45 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-[#f59e0b]/25 cursor-pointer shrink-0"
        >
          Selesai
        </button>
      </div>

      {/* Dua Panel: Kiri Jam (00-23) | Kanan Menit (00-59) */}
      <div className="grid grid-cols-12 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-700/70 overflow-hidden">
        {/* Panel Jam (00-23) */}
        <div className="col-span-12 sm:col-span-5 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 px-0.5">
            <span>Jam</span>
            <span className="font-mono text-amber-700 dark:text-amber-300">
              {String(selectedHour).padStart(2, '0')}
            </span>
          </div>
          <div className="grid grid-cols-6 sm:grid-cols-4 gap-1">
            {HOURS.map((h) => {
              const allowed = !hasRangeRestriction || isHourAllowedInRange(h, safeMin, safeMax);
              const isSelected = h === selectedHour;
              return (
                <button
                  key={h}
                  type="button"
                  disabled={!allowed}
                  onClick={() => handleSelectHour(h)}
                  className={`py-1.5 rounded-lg text-xs font-mono tabular-nums font-semibold border transition-colors ${
                    !allowed
                      ? 'bg-slate-100/80 dark:bg-[#0b1220]/60 border-slate-200/60 dark:border-slate-800/60 text-slate-400/60 dark:text-slate-500/45 cursor-not-allowed select-none'
                      : isSelected
                        ? 'bg-amber-500 dark:bg-[#f59e0b] border-amber-600 dark:border-[#f59e0b] text-white dark:text-[#0f172a] shadow-xs cursor-pointer'
                        : 'bg-white dark:bg-[#1e293b] border-slate-300/80 dark:border-slate-600/80 text-[#0f172a] dark:text-slate-100 hover:border-amber-400 dark:hover:border-[#f59e0b]/70 hover:bg-amber-50/80 dark:hover:bg-[#f59e0b]/15 cursor-pointer'
                  }`}
                >
                  {String(h).padStart(2, '0')}
                </button>
              );
            })}
          </div>
        </div>

        {/* Panel Menit (00-59) */}
        <div className="col-span-12 sm:col-span-7 p-2.5 space-y-1.5 flex flex-col min-h-0">
          <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 px-0.5 shrink-0">
            <span>Menit</span>
            <span className="font-mono text-amber-700 dark:text-amber-300">
              {String(selectedMinute).padStart(2, '0')}
            </span>
          </div>
          <div className="grid grid-cols-6 gap-1 max-h-48 sm:max-h-60 overflow-y-auto pr-0.5 lenis-scroller">
            {MINUTES.map((m) => {
              const allowed =
                !hasRangeRestriction || isMinuteAllowedForHour(selectedHour, m, safeMin, safeMax);
              const isSelected = m === selectedMinute && allowed;
              return (
                <button
                  key={m}
                  type="button"
                  disabled={!allowed}
                  onClick={() => handleSelectMinute(m)}
                  className={`py-1.5 rounded-lg text-[11.5px] font-mono tabular-nums font-medium border transition-colors ${
                    !allowed
                      ? 'bg-slate-100/80 dark:bg-[#0b1220]/60 border-slate-200/60 dark:border-slate-800/60 text-slate-400/60 dark:text-slate-500/45 cursor-not-allowed select-none'
                      : isSelected
                        ? 'bg-amber-500 dark:bg-[#f59e0b] border-amber-600 dark:border-[#f59e0b] text-white dark:text-[#0f172a] font-bold shadow-xs cursor-pointer'
                        : 'bg-white dark:bg-[#1e293b] border-slate-300/80 dark:border-slate-600/80 text-[#0f172a] dark:text-slate-100 hover:border-amber-400 dark:hover:border-[#f59e0b]/70 hover:bg-amber-50/80 dark:hover:bg-[#f59e0b]/15 cursor-pointer'
                  }`}
                >
                  {String(m).padStart(2, '0')}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-1">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => {
          if (disabled) return;
          setOpen((v) => !v);
        }}
        className={`luxury-input w-full px-3 py-2 rounded-xl text-xs flex items-center justify-between gap-2 cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed ${
          errorText || !isCurrentValid
            ? '!border-red-500/70 ring-1 ring-red-500/25'
            : ''
        } ${className}`}
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <FlaticonIcon
            name="clock"
            variant="sr"
            size="xs"
            className={
              errorText || !isCurrentValid
                ? 'text-red-600 dark:text-red-400 shrink-0'
                : 'text-amber-700 dark:text-amber-300 shrink-0'
            }
          />
          <span className="font-mono font-semibold tabular-nums text-[#0f172a] dark:text-[#f8fafc]">
            {cleanValue}
          </span>
          <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">WIB</span>
        </span>
        <FlaticonIcon
          name={open ? 'angle-small-up' : 'angle-small-down'}
          size="xs"
          className="text-slate-500 dark:text-slate-400 shrink-0"
        />
      </button>

      {helperText && (
        <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug">
          {helperText}
        </p>
      )}

      {errorText && (
        <p className="text-[11px] font-semibold text-red-700 dark:text-red-300 flex items-center gap-1">
          <FlaticonIcon name="triangle-warning" variant="sr" size="xs" />
          <span>{errorText}</span>
        </p>
      )}

      {open &&
        !disabled &&
        typeof document !== 'undefined' &&
        createPortal(
          isMobile ? (
            <div
              className="fixed inset-0 z-[1100] flex flex-col justify-end"
              onMouseDown={(e) => {
                e.stopPropagation();
                if (e.target === e.currentTarget) setOpen(false);
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (e.target === e.currentTarget) setOpen(false);
              }}
            >
              <div
                className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px]"
                onClick={() => setOpen(false)}
              />
              <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-label={ariaLabel}
                className="relative z-[1101] w-full rounded-t-2xl bg-white dark:bg-[#152033] border-t border-slate-200 dark:border-slate-700/80 shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
              >
                <div className="flex justify-center pt-2 pb-1 bg-slate-100 dark:bg-[#1e293b]">
                  <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
                </div>
                {renderPickerBody()}
              </div>
            </div>
          ) : (
            <div
              ref={panelRef}
              style={panelStyle}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onWheel={(e) => e.stopPropagation()}
              className={`z-[1100] rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/80 shadow-[var(--shadow-luxury-popover)] overflow-hidden ${
                openUpward ? 'origin-bottom' : 'origin-top'
              }`}
            >
              {renderPickerBody()}
            </div>
          ),
          document.body
        )}
    </div>
  );
};
