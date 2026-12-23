import React from 'react';
import { FlaticonIcon } from './FlaticonIcon';

export interface QuickSnippetItem {
  id: string;
  label: string;
  text: string;
}

const DEFAULT_MAINTENANCE_SNIPPETS: QuickSnippetItem[] = [
  {
    id: 'cleaning_greasing',
    label: 'Cleaning & Greasing',
    text: 'Melakukan pembersihan unit dan pelumasan (greasing) pada komponen bergerak. Kondisi normal.',
  },
  {
    id: 'ganti_part',
    label: 'Ganti Part',
    text: 'Melakukan penggantian komponen/sparepart yang rusak dan uji fungsi. Mesin kembali beroperasi normal.',
  },
  {
    id: 'reset_overload',
    label: 'Reset Overload',
    text: 'Melakukan pengecekan arus dan reset thermal overload relay. Motor kembali jalan normal.',
  },
  {
    id: 'cek_ampere_normal',
    label: 'Cek Ampere Normal',
    text: 'Pengecekan arus (ampere) motor menggunakan clamp meter, hasil dalam batas normal sesuai nameplate.',
  },
  {
    id: 'kencangkan_belt_baut',
    label: 'Kencangkan Belt / Baut',
    text: 'Melakukan pengencangan V-belt dan pengecekan kekencangan baut mounting. Getaran berkurang dan normal.',
  },
  {
    id: 'pengecekan_rutin_ok',
    label: 'Pengecekan Rutin OK',
    text: 'Pengecekan rutin kondisi fisik, suhu, dan suara mesin. Tidak ditemukan anomali.',
  },
];

/**
 * Menambahkan teks snippet ke isi textarea tanpa menimpa teks yang sudah diketik user.
 */
function appendQuickSnippet(currentValue: string, snippetText: string): string {
  const trimmedEnd = (currentValue || '').replace(/\s+$/, '');
  if (!trimmedEnd) return snippetText;
  return `${trimmedEnd}\n${snippetText}`;
}

interface QuickSnippetChipsProps {
  value: string;
  onChange: (nextValue: string) => void;
  snippets?: QuickSnippetItem[];
  disabled?: boolean;
  label?: string;
}

export const QuickSnippetChips: React.FC<QuickSnippetChipsProps> = ({
  value,
  onChange,
  snippets = DEFAULT_MAINTENANCE_SNIPPETS,
  disabled = false,
  label = 'Template cepat:',
}) => {
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 sm:flex-wrap">
        <span className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400 shrink-0 inline-flex items-center gap-1 mr-0.5">
          <FlaticonIcon name="bolt" variant="sr" size="xs" className="text-amber-600 dark:text-[#f59e0b]" />
          {label}
        </span>
        {snippets.map((item) => (
          <button
            key={item.id}
            type="button"
            disabled={disabled}
            title={item.text}
            onClick={() => onChange(appendQuickSnippet(value, item.text))}
            className="luxury-tactile shrink-0 px-2.5 py-1 rounded-full text-[11px] font-medium border bg-slate-100 hover:bg-amber-50 dark:bg-[#1e293b] dark:hover:bg-amber-500/15 border-slate-200 hover:border-amber-400/70 dark:border-slate-700/70 dark:hover:border-amber-500/45 text-slate-700 hover:text-amber-800 dark:text-slate-300 dark:hover:text-amber-300 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap inline-flex items-center gap-1 transition-colors"
          >
            <FlaticonIcon name="plus" size="xs" className="opacity-70" />
            <span>{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
