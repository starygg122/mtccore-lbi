import React from 'react';
import { FlaticonIcon, type FlaticonName } from './FlaticonIcon';

export type MierukaStatusTone = 'normal' | 'waspada' | 'kritis' | 'info' | 'neutral' | 'gold';

const TONE_CLASSES: Record<MierukaStatusTone, string> = {
  normal: 'mieruka-pill-normal',
  waspada: 'mieruka-pill-waspada',
  kritis: 'mieruka-pill-kritis',
  gold: 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/35',
  info: 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-[#38bdf8] border border-sky-200 dark:border-sky-400/35',
  neutral:
    'bg-slate-100 dark:bg-white/[0.06] text-[#475569] dark:text-slate-300 border border-slate-200 dark:border-slate-700/70',
};

const DEFAULT_ICONS: Record<MierukaStatusTone, FlaticonName> = {
  normal: 'check-circle',
  waspada: 'triangle-warning',
  kritis: 'shield-exclamation',
  gold: 'pulse',
  info: 'pulse',
  neutral: 'circle',
};

interface StatusBadgeProps {
  tone: MierukaStatusTone;
  label: string;
  icon?: FlaticonName | false;
  dot?: boolean;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = React.memo(
  ({ tone, label, icon, dot = false, className = '' }) => {
    const resolvedIcon = icon === false ? null : icon || DEFAULT_ICONS[tone];

    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium leading-tight ${TONE_CLASSES[tone]} ${className}`}
      >
        {dot && (
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              tone === 'normal'
                ? 'bg-emerald-500'
                : tone === 'waspada'
                  ? 'bg-amber-500'
                  : tone === 'kritis'
                    ? 'bg-red-500'
                    : tone === 'gold'
                      ? 'bg-amber-500'
                      : tone === 'info'
                        ? 'bg-sky-500'
                        : 'bg-slate-400'
            }`}
          />
        )}
        {!dot && resolvedIcon && <FlaticonIcon name={resolvedIcon} variant="sr" size="xs" />}
        <span>{label}</span>
      </span>
    );
  }
);

StatusBadge.displayName = 'StatusBadge';
