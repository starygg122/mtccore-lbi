import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useShiftSessionStore, type ToastTone } from '../../store/useShiftSessionStore';
import { FlaticonIcon, type FlaticonName } from '../ui/FlaticonIcon';

const TONE_STYLES: Record<
  ToastTone,
  { container: string; icon: FlaticonName; iconClass: string; bar: string; actionBtn: string }
> = {
  info: {
    container:
      'bg-white/95 dark:bg-[#0f172a]/95 border-sky-300 dark:border-[#38bdf8]/45 text-[#0f172a] dark:text-[#f8fafc]',
    icon: 'bell',
    iconClass: 'text-sky-700 dark:text-[#38bdf8]',
    bar: 'bg-sky-500 dark:bg-[#38bdf8]',
    actionBtn:
      'bg-sky-50 hover:bg-sky-100 dark:bg-[#38bdf8]/15 dark:hover:bg-[#38bdf8]/25 border-sky-300 dark:border-[#38bdf8]/45 text-sky-800 dark:text-sky-200',
  },
  warning: {
    container:
      'bg-amber-50/95 dark:bg-[#0f172a]/95 border-amber-400/70 dark:border-[#f59e0b]/50 text-amber-950 dark:text-amber-100',
    icon: 'triangle-warning',
    iconClass: 'text-amber-700 dark:text-[#f59e0b]',
    bar: 'bg-amber-500 dark:bg-[#f59e0b]',
    actionBtn:
      'bg-amber-100 hover:bg-amber-200/90 dark:bg-[#f59e0b]/20 dark:hover:bg-[#f59e0b]/30 border-amber-400 dark:border-[#f59e0b]/50 text-amber-950 dark:text-amber-200',
  },
  success: {
    container:
      'bg-white/95 dark:bg-[#0f172a]/95 border-emerald-500/60 text-emerald-800 dark:text-emerald-300',
    icon: 'check-circle',
    iconClass: 'text-emerald-700 dark:text-emerald-400',
    bar: 'bg-emerald-500 dark:bg-emerald-400',
    actionBtn:
      'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 border-emerald-400/60 text-emerald-800 dark:text-emerald-200',
  },
  danger: {
    container:
      'bg-white/95 dark:bg-[#0f172a]/95 border-red-500/60 text-red-800 dark:text-red-300',
    icon: 'shield-exclamation',
    iconClass: 'text-red-600 dark:text-red-400',
    bar: 'bg-red-500 dark:bg-red-400',
    actionBtn:
      'bg-red-50 hover:bg-red-100 dark:bg-red-500/15 dark:hover:bg-red-500/25 border-red-400/60 text-red-800 dark:text-red-200',
  },
};

export const SystemRealtimeToast: React.FC = () => {
  const realtimeToast = useShiftSessionStore((s) => s.realtimeToast);
  const clearRealtimeToast = useShiftSessionStore((s) => s.clearRealtimeToast);
  const actionRunningRef = useRef(false);

  useEffect(() => {
    actionRunningRef.current = false;
    if (!realtimeToast) return;
    const timer = window.setTimeout(() => {
      clearRealtimeToast();
    }, realtimeToast.durationMs || 3000);
    return () => window.clearTimeout(timer);
  }, [realtimeToast, clearRealtimeToast]);

  if (!realtimeToast) return null;

  const style = TONE_STYLES[realtimeToast.tone] || TONE_STYLES.info;
  const durationMs = realtimeToast.durationMs || 3000;
  const showCountdown = Boolean(realtimeToast.showProgress || realtimeToast.action);

  const handleActionClick = () => {
    if (!realtimeToast.action || actionRunningRef.current) return;
    actionRunningRef.current = true;
    const fn = realtimeToast.action.onClick;
    clearRealtimeToast();
    void Promise.resolve(fn()).catch((err) => {
      console.error('[Toast Undo Action] gagal:', err);
    });
  };

  const content = (
    <div
      role="status"
      aria-live="polite"
      data-toast-root="true"
      className="print:hidden no-print fixed top-3 left-1/2 -translate-x-1/2 z-[130] w-[min(640px,calc(100vw-1.5rem))] pointer-events-auto"
    >
      <style>{`
        @keyframes mtccoreToastCountdown {
          from { transform: scaleX(1); }
          to { transform: scaleX(0); }
        }
      `}</style>
      <div
        className={`relative overflow-hidden rounded-xl border px-4 py-3 shadow-2xl backdrop-blur-md flex items-center gap-3 ${style.container}`}
      >
        <span className={`shrink-0 ${style.iconClass}`}>
          <FlaticonIcon name={style.icon} variant="sr" size="lg" />
        </span>

        <p className="flex-1 text-xs sm:text-[13px] font-medium leading-snug">
          {realtimeToast.message}
        </p>

        {realtimeToast.action && (
          <button
            type="button"
            onClick={handleActionClick}
            className={`luxury-tactile shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer ${style.actionBtn}`}
          >
            <FlaticonIcon name="undo" size="xs" />
            <span>{realtimeToast.action.label}</span>
          </button>
        )}

        <button
          type="button"
          onClick={clearRealtimeToast}
          aria-label="Tutup notifikasi sistem"
          className="shrink-0 w-6 h-6 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] hover:bg-slate-200/80 dark:hover:bg-white/[0.1] flex items-center justify-center text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
        >
          <FlaticonIcon name="cross-small" size="xs" />
        </button>

        {showCountdown ? (
          <span
            aria-hidden="true"
            className="absolute bottom-0 left-0 right-0 h-1 bg-slate-200/70 dark:bg-white/[0.08] overflow-hidden"
          >
            <span
              key={realtimeToast.id}
              style={{
                animation: `mtccoreToastCountdown ${durationMs}ms linear forwards`,
                transformOrigin: 'left center',
              }}
              className={`block h-full w-full ${style.bar}`}
            />
          </span>
        ) : (
          <span
            aria-hidden="true"
            className={`absolute bottom-0 left-0 right-0 h-0.5 ${style.bar} opacity-80`}
          />
        )}
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
