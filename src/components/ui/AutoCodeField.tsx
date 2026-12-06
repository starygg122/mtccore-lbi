import React from 'react';
import { FlaticonIcon, FlaticonName } from './FlaticonIcon';

interface AutoCodeFieldProps {
  label: string;
  value: string;
  placeholder?: string;
  helperText?: string;
  leadingIcon?: FlaticonName;
  badgeText?: string;
  className?: string;
}

/**
 * Field kode identitas sistem otomatis (`readOnly` / terkunci di UI)
 * dengan indikator gembok emas + badge `Auto` bergaya Dark Luxury Navigation.
 */
export const AutoCodeField: React.FC<AutoCodeFieldProps> = ({
  label,
  value,
  placeholder = 'Otomatis oleh sistem',
  helperText,
  leadingIcon = 'key',
  badgeText = 'Auto',
  className = '',
}) => {
  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <label className="text-[11px] font-medium text-[#A1A1AA]">{label}</label>
        <span
          title="Nomor urut dikelola otomatis oleh sistem (Gap-Filling & Anti-Duplikat)"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#D4AF37]/14 border border-[#D4AF37]/30 text-[10px] font-semibold text-[#F3DC99] select-none"
        >
          <FlaticonIcon name="lock" variant="sr" size="xs" className="text-[#E8C670]" />
          <span>{badgeText}</span>
        </span>
      </div>

      <div className="relative flex items-center">
        <FlaticonIcon
          name={leadingIcon}
          size="xs"
          className="text-[#D4AF37]/80 absolute left-3 pointer-events-none"
        />
        <input
          type="text"
          readOnly
          tabIndex={-1}
          value={value}
          placeholder={placeholder}
          aria-readonly="true"
          className="w-full pl-8 pr-8 py-2 rounded-xl text-xs font-mono font-semibold tabular-nums bg-[#0B0D12]/90 border border-[#D4AF37]/25 text-[#E8C670] placeholder:text-[#71717A] cursor-not-allowed select-all focus:outline-none"
        />
        <FlaticonIcon
          name="lock"
          size="xs"
          className="text-[#71717A] absolute right-3 pointer-events-none"
        />
      </div>

      {helperText && (
        <p className="text-[10px] text-[#71717A] mt-1 leading-snug">{helperText}</p>
      )}
    </div>
  );
};
