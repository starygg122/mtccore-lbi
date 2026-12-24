import React from 'react';

export interface PmItemsToggleSwitchProps {
  enabled: boolean;
  disabled?: boolean;
  onToggle: (nextEnabled: boolean) => void;
  /** Optional prefix text, e.g. "Item PM:" */
  prefixLabel?: string;
  /** Compact mode for table rows */
  compact?: boolean;
  title?: string;
  ariaLabel?: string;
}

/**
 * Switch ON/OFF per-mesin untuk mengaktifkan/menonaktifkan Item Checklist PM.
 * Hijau (emerald) untuk ON, Slate untuk OFF — kontras tinggi di Light & Dark Mode.
 */
export const PmItemsToggleSwitch: React.FC<PmItemsToggleSwitchProps> = React.memo(
  ({
    enabled,
    disabled = false,
    onToggle,
    prefixLabel,
    compact = false,
    title,
    ariaLabel,
  }) => {
    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (disabled) return;
      onToggle(!enabled);
    };

    return (
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={ariaLabel || `${prefixLabel || 'Item PM'} ${enabled ? 'ON' : 'OFF'}`}
        title={
          title ||
          (enabled
            ? 'Item Checklist PM aktif — klik untuk menonaktifkan (Mode Cepat)'
            : 'Item Checklist PM nonaktif (Mode Cepat) — klik untuk mengaktifkan')
        }
        disabled={disabled}
        onClick={handleClick}
        className={`inline-flex items-center gap-2 rounded-xl border transition-colors select-none cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed ${
          compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
        } ${
          enabled
            ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/45 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/20'
            : 'bg-slate-100 dark:bg-slate-800/80 border-slate-300/90 dark:border-slate-600/70 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/80'
        }`}
      >
        {prefixLabel && (
          <span className="font-medium text-[#475569] dark:text-slate-300 whitespace-nowrap">
            {prefixLabel}
          </span>
        )}
        <span
          aria-hidden="true"
          className={`relative inline-flex shrink-0 items-center rounded-full transition-colors ${
            compact ? 'h-4 w-7' : 'h-4.5 w-8'
          } ${
            enabled
              ? 'bg-emerald-500 dark:bg-emerald-500'
              : 'bg-slate-400 dark:bg-slate-600'
          }`}
        >
          <span
            className={`inline-block rounded-full bg-white shadow-xs transition-transform ${
              compact
                ? enabled
                  ? 'h-3 w-3 translate-x-3.5'
                  : 'h-3 w-3 translate-x-0.5'
                : enabled
                  ? 'h-3.5 w-3.5 translate-x-4'
                  : 'h-3.5 w-3.5 translate-x-0.5'
            }`}
          />
        </span>
        <span
          className={`font-mono font-bold tracking-wide leading-none ${
            compact ? 'text-[10px] min-w-[20px]' : 'text-[11px] min-w-[24px]'
          } ${
            enabled
              ? 'text-emerald-700 dark:text-emerald-300'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          {enabled ? 'ON' : 'OFF'}
        </span>
      </button>
    );
  }
);

PmItemsToggleSwitch.displayName = 'PmItemsToggleSwitch';
