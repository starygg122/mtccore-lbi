import React, { useEffect, useState } from 'react';
import { FlaticonIcon } from './FlaticonIcon';

interface InstantSearchInputProps {
  value: string;
  onChange: (debouncedValue: string) => void;
  placeholder?: string;
  debounceMs?: number;
  className?: string;
  inputClassName?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

/**
 * Komponen Search Instan standar MTCCore LBI:
 * - Ikon kaca pembesar di sisi kiri
 * - Tombol clear (`x`) instan saat terisi
 * - Debounce ringan (default 180ms) agar filter tabel real-time tetap ringan & halus
 */
export const InstantSearchInput: React.FC<InstantSearchInputProps> = ({
  value,
  onChange,
  placeholder = 'Cari...',
  debounceMs = 180,
  className = '',
  inputClassName = '',
  ariaLabel,
  disabled = false,
}) => {
  const [localVal, setLocalVal] = useState(value);
  const [lastExternalVal, setLastExternalVal] = useState(value);

  // Sync bila parent mengubah/mereset value dari luar (tanpa setState di useEffect)
  if (value !== lastExternalVal) {
    setLastExternalVal(value);
    setLocalVal(value);
  }

  useEffect(() => {
    if (localVal === value) return;
    const timer = window.setTimeout(() => {
      onChange(localVal);
    }, debounceMs);
    return () => window.clearTimeout(timer);
  }, [localVal, value, debounceMs, onChange]);

  const handleClear = () => {
    setLocalVal('');
    onChange('');
  };

  return (
    <div className={`relative ${className}`}>
      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400 pointer-events-none flex items-center">
        <FlaticonIcon name="search" size="xs" />
      </span>
      <input
        type="text"
        value={localVal}
        disabled={disabled}
        aria-label={ariaLabel || placeholder}
        onChange={(e) => setLocalVal(e.target.value)}
        placeholder={placeholder}
        className={`luxury-input pl-7 ${localVal ? 'pr-7' : 'pr-2.5'} py-1.5 rounded-xl text-xs w-full ${inputClassName}`}
      />
      {localVal && !disabled && (
        <button
          type="button"
          onClick={handleClear}
          aria-label="Hapus pencarian"
          title="Bersihkan pencarian"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-md text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-slate-100 dark:hover:bg-white/[0.08] flex items-center justify-center cursor-pointer transition-colors"
        >
          <FlaticonIcon name="cross-small" size="xs" />
        </button>
      )}
    </div>
  );
};
