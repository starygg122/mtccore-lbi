import React from 'react';
import { getPmFrequencyMeta } from '../../constants/pmFrequencies';

export interface PmFrequencyBadgeProps {
  frekuensi?: string | null;
  catatan?: string | null;
  /** Tampilkan kode singkat seperti `2M` atau label penuh seperti `2 Bulanan` */
  compact?: boolean;
  /** Tampilkan kode singkat bersama label penuh (mis. `2 Bulanan · 2M`) */
  showShortCode?: boolean;
  className?: string;
}

export const PmFrequencyBadge: React.FC<PmFrequencyBadgeProps> = ({
  frekuensi,
  catatan,
  compact = false,
  showShortCode = false,
  className = '',
}) => {
  const meta = getPmFrequencyMeta(frekuensi, catatan);
  return (
    <span
      title={`${meta.label} (${meta.shortCode})`}
      className={`inline-flex items-center gap-1 rounded-md border font-semibold whitespace-nowrap leading-none ${
        compact ? 'px-1.5 py-0.5 text-[10px] font-mono' : 'px-2 py-0.5 text-[11px]'
      } ${meta.badgeClass} ${className}`}
    >
      <span>{compact ? meta.shortCode : meta.label}</span>
      {!compact && showShortCode && (
        <span className="font-mono text-[9.5px] opacity-75">{meta.shortCode}</span>
      )}
    </span>
  );
};
