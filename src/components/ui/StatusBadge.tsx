import React from 'react';
import { FlaticonIcon, type FlaticonName } from './FlaticonIcon';

export type MierukaStatusTone = 'normal' | 'waspada' | 'kritis' | 'info' | 'neutral' | 'gold';

const TONE_CLASSES: Record<MierukaStatusTone, string> = {
  normal: 'mieruka-pill-normal',
  waspada: 'mieruka-pill-waspada',
  kritis: 'mieruka-pill-kritis',
  gold: 'bg-[#D4AF37]/15 text-[#F3DC99] border border-[#D4AF37]/35',
  info: 'bg-sky-500/15 text-sky-300 border border-sky-400/30',
  neutral: 'bg-white/[0.06] text-[#A1A1AA] border border-white/[0.10]',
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

/**
 * Pill status semantik Mieruka High-Contrast di atas latar Dark Obsidian:
 * - Normal (#10B981), Waspada (#F59E0B), Kritis (#EF4444), Gold (#D4AF37), Info, Netral.
 */
export const StatusBadge: React.FC<StatusBadgeProps> = ({
  tone,
  label,
  icon,
  dot = false,
  className = '',
}) => {
  const resolvedIcon = icon === false ? null : icon || DEFAULT_ICONS[tone];

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold leading-tight transition-colors duration-[180ms] ${TONE_CLASSES[tone]} ${className}`}
    >
      {dot && (
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
            tone === 'normal'
              ? 'bg-emerald-400'
              : tone === 'waspada'
              ? 'bg-amber-400'
              : tone === 'kritis'
              ? 'bg-red-400'
              : tone === 'gold'
              ? 'bg-[#E8C670]'
              : tone === 'info'
              ? 'bg-sky-400'
              : 'bg-zinc-400'
          }`}
        />
      )}
      {!dot && resolvedIcon && <FlaticonIcon name={resolvedIcon} variant="sr" size="xs" />}
      <span>{label}</span>
    </span>
  );
};
