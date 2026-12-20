import React, { useMemo } from 'react';
import {
  CURRENT_CALENDAR_YEAR,
  formatSegmentedDocNumber,
  type DocNumberParts,
  type DocPrefix,
} from '../../lib/docNumberUtils';
import { SearchableSelect } from './SearchableSelect';

const MONTHS = [
  { value: '01', label: '01 - Jan' },
  { value: '02', label: '02 - Feb' },
  { value: '03', label: '03 - Mar' },
  { value: '04', label: '04 - Apr' },
  { value: '05', label: '05 - Mei' },
  { value: '06', label: '06 - Jun' },
  { value: '07', label: '07 - Jul' },
  { value: '08', label: '08 - Agu' },
  { value: '09', label: '09 - Sep' },
  { value: '10', label: '10 - Okt' },
  { value: '11', label: '11 - Nov' },
  { value: '12', label: '12 - Des' },
];

interface DocNumberSegmentedInputProps {
  prefix: DocPrefix;
  value: DocNumberParts;
  onChange: (next: DocNumberParts) => void;
  label?: string;
  required?: boolean;
  compact?: boolean;
  placeholder?: string;
}

/**
 * Input nomor dokumen ringkas untuk PR, PO, dan RO:
 * Pilih Tahun (dropdown) + Bulan (dropdown) + ketik Nomor manual -> hasil baku `PREFIX-YYYY/MM/0000`.
 */
export const DocNumberSegmentedInput: React.FC<DocNumberSegmentedInputProps> = ({
  prefix,
  value,
  onChange,
  label,
  required = false,
  compact = false,
  placeholder = '0001',
}) => {
  const years = useMemo(() => {
    const list: string[] = [];
    for (let y = CURRENT_CALENDAR_YEAR - 2; y <= CURRENT_CALENDAR_YEAR + 2; y++) {
      list.push(String(y));
    }
    if (value.year && !list.includes(value.year)) {
      list.push(value.year);
      list.sort();
    }
    return list;
  }, [value.year]);

  const formatted = formatSegmentedDocNumber(prefix, value);
  const py = compact ? 'py-1.5' : 'py-2';

  return (
    <div className="space-y-1">
      {label && (
        <div className="flex items-center justify-between gap-2">
          <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400">
            {label} {required ? '*' : ''}
          </label>
          {formatted && (
            <span className="text-[10px] font-mono text-amber-700 dark:text-amber-300 tabular-nums">{formatted}</span>
          )}
        </div>
      )}
      <div className="flex items-center gap-1">
        <span
          className={`px-2 ${py} rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] font-mono font-semibold text-amber-800 dark:text-amber-300 shrink-0`}
        >
          {prefix}-
        </span>
        <SearchableSelect
          aria-label={`Tahun ${prefix}`}
          value={value.year}
          onChange={(val) => onChange({ ...value, year: val })}
          className={`luxury-input rounded-lg px-2 ${py} text-xs font-mono tabular-nums w-[74px] shrink-0`}
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </SearchableSelect>
        <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">/</span>
        <SearchableSelect
          aria-label={`Bulan ${prefix}`}
          value={value.month}
          onChange={(val) => onChange({ ...value, month: val })}
          className={`luxury-input rounded-lg px-2 ${py} text-xs font-mono tabular-nums w-[92px] shrink-0`}
        >
          {MONTHS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </SearchableSelect>
        <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">/</span>
        <input
          type="text"
          inputMode="numeric"
          aria-label={`Nomor urut ${prefix}`}
          value={value.seq}
          onChange={(e) => onChange({ ...value, seq: e.target.value.replace(/\s+/g, '') })}
          placeholder={placeholder}
          required={required}
          className={`luxury-input rounded-lg px-2.5 ${py} text-xs font-mono tabular-nums min-w-[68px] flex-1`}
        />
      </div>
    </div>
  );
};
