import React from 'react';
import { FlaticonIcon, FlaticonName } from './FlaticonIcon';

interface AutoCodeFieldProps {
  label: string;
  value: string;
  placeholder?: string;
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
  leadingIcon = 'key',
  badgeText = 'Auto',
  className = '',
}) => {
  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400">{label}</label>
        <span
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-[10px] font-semibold text-amber-800 dark:text-amber-300 select-none"
        >
          <FlaticonIcon name="lock" variant="sr" size="xs" className="text-amber-700 dark:text-amber-300" />
          <span>{badgeText}</span>
        </span>
      </div>

      <div className="relative flex items-center">
        <FlaticonIcon
          name={leadingIcon}
          size="xs"
          className="text-amber-700 dark:text-[#D4AF37]/80 absolute left-3 pointer-events-none"
        />
        <input
          type="text"
          readOnly
          tabIndex={-1}
          value={value}
          placeholder={placeholder}
          aria-readonly="true"
          className="w-full pl-8 pr-8 py-2 rounded-xl text-xs font-mono font-semibold tabular-nums bg-slate-50/90 dark:bg-[#0b1220]/90 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-700 dark:text-amber-300 placeholder:text-[#71717A] cursor-not-allowed select-all focus:outline-none"
        />
        <FlaticonIcon
          name="lock"
          size="xs"
          className="text-slate-500 dark:text-slate-400 absolute right-3 pointer-events-none"
        />
      </div>
    </div>
  );
};
