import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useShiftSessionStore, type ToastTone } from '../../store/useShiftSessionStore';
import { FlaticonIcon, type FlaticonName } from '../ui/FlaticonIcon';

const TONE_STYLES: Record<
  ToastTone,
  { container: string; icon: FlaticonName; iconClass: string; bar: string }
> = {
  info: {
    container: 'bg-slate-50/95 dark:bg-[#0f172a]/95 border-sky-300 dark:border-[#38bdf8]/45 text-[#0f172a] dark:text-[#f8fafc]',
    icon: 'bell',
    iconClass: 'text-sky-700 dark:text-[#38bdf8]',
    bar: 'bg-[#38bdf8]',
  },
  warning: {
    container: 'bg-amber-50/95 dark:bg-[#0f172a]/95 border-amber-400/70 dark:border-[#f59e0b]/50 text-amber-900 dark:text-amber-100',
    icon: 'triangle-warning',
    iconClass: 'text-amber-700 dark:text-[#f59e0b]',
    bar: 'bg-[#f59e0b]',
  },
  success: {
    container: 'bg-slate-50/95 dark:bg-[#0f172a]/95 border-emerald-500/60 text-emerald-700 dark:text-emerald-300',
    icon: 'check-circle',
    iconClass: 'text-emerald-700 dark:text-emerald-400',
    bar: 'bg-emerald-400',
  },
  danger: {
    container: 'bg-slate-50/95 dark:bg-[#0f172a]/95 border-red-500/60 text-red-700 dark:text-red-300',
    icon: 'shield-exclamation',
    iconClass: 'text-red-600 dark:text-red-400',
    bar: 'bg-red-400',
  },
};

export const SystemRealtimeToast: React.FC = () => {
  const realtimeToast = useShiftSessionStore((s) => s.realtimeToast);
  const clearRealtimeToast = useShiftSessionStore((s) => s.clearRealtimeToast);

  useEffect(() => {
    if (!realtimeToast) return;
    const timer = window.setTimeout(() => {
      clearRealtimeToast();
    }, realtimeToast.durationMs || 3000);
    return () => window.clearTimeout(timer);
  }, [realtimeToast, clearRealtimeToast]);

  if (!realtimeToast) return null;

  const style = TONE_STYLES[realtimeToast.tone] || TONE_STYLES.info;

  const content = (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-3 left-1/2 -translate-x-1/2 z-[130] w-[min(640px,calc(100vw-1.5rem))] pointer-events-auto"
    >
      <div
        className={`relative overflow-hidden rounded-xl border px-4 py-3 shadow-2xl backdrop-blur-md flex items-start gap-3 ${style.container}`}
      >
        <span className={`mt-0.5 shrink-0 ${style.iconClass}`}>
          <FlaticonIcon name={style.icon} variant="sr" size="lg" />
        </span>
        <p className="flex-1 text-xs sm:text-[13px] font-medium leading-snug">
          {realtimeToast.message}
        </p>
        <button
          type="button"
          onClick={clearRealtimeToast}
          aria-label="Tutup notifikasi sistem"
          className="shrink-0 w-6 h-6 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.08] flex items-center justify-center text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
        >
          <FlaticonIcon name="cross-small" size="xs" />
        </button>
        <span
          aria-hidden="true"
          className={`absolute bottom-0 left-0 right-0 h-0.5 ${style.bar} opacity-80`}
        />
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
