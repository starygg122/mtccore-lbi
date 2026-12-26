import React from 'react';
import {
  PM_MONTH_NAMES_ID,
  PM_MONTH_SHORT_ID,
  getActiveCycleMonthsPreview,
  getPmFrequencyMeta,
  isTargetMonthActiveForPlan,
  parseAnchorYearMonth,
  type PmCanonicalFrequency,
} from '../../constants/pmFrequencies';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { PmFrequencyBadge } from './PmFrequencyBadge';

export interface PmMultiMonthCyclePreviewProps {
  frekuensi: PmCanonicalFrequency;
  mulaiPlanIso?: string | null;
  activeYear: number;
  activeMonth: number; // 1..12
  onChangeMulaiPlan: (nextIso: string) => void;
}

/**
 * Panel preview real-time siklus bulan aktif & pemilih cepat "Bulan Mulai / Tanggal Acuan"
 * untuk frekuensi kelipatan bulan (>= 2 Bulanan: 2 Bulanan, 3 Bulanan, 4 Bulanan, 6 Bulanan, Tahunan).
 */
export const PmMultiMonthCyclePreview: React.FC<PmMultiMonthCyclePreviewProps> = ({
  frekuensi,
  mulaiPlanIso,
  activeYear,
  activeMonth,
  onChangeMulaiPlan,
}) => {
  const meta = getPmFrequencyMeta(frekuensi);
  if (!meta.isMultiMonth) return null;

  const parsedAnchor = parseAnchorYearMonth(mulaiPlanIso);
  const anchorYear = parsedAnchor?.year ?? activeYear;
  const anchorMonth = parsedAnchor?.month ?? activeMonth;
  const cycle = getActiveCycleMonthsPreview(frekuensi, anchorMonth);

  const isVisibleInActiveMonth = isTargetMonthActiveForPlan({
    frekuensi,
    targetYear: activeYear,
    targetMonth: activeMonth,
    anchorYear,
    anchorMonth,
    respectBeforeAnchor: Boolean(parsedAnchor),
  });

  const activeMonthLabel = `${PM_MONTH_SHORT_ID[activeMonth - 1]} ${activeYear}`;
  const anchorMonthLabel = `${PM_MONTH_NAMES_ID[anchorMonth - 1]} ${anchorYear}`;
  const activeMonthFirstIso = `${activeYear}-${String(activeMonth).padStart(2, '0')}-01`;

  const handleQuickMonthSelect = (nextMonth1To12: number) => {
    const targetYr = parsedAnchor?.year ?? activeYear;
    const mm = String(nextMonth1To12).padStart(2, '0');
    onChangeMulaiPlan(`${targetYr}-${mm}-01`);
  };

  return (
    <div className="rounded-xl border border-teal-400/50 dark:border-teal-500/35 bg-teal-50/70 dark:bg-teal-500/[0.08] p-3 space-y-2.5 text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <FlaticonIcon
            name="calendar-check"
            variant="sr"
            size="xs"
            className="text-teal-700 dark:text-teal-300 shrink-0"
          />
          <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
            Preview Siklus Bulan Aktif
          </span>
          <PmFrequencyBadge frekuensi={frekuensi} showShortCode />
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[#475569] dark:text-slate-400">Bulan Mulai:</span>
          <select
            aria-label="Pilih Bulan Mulai Acuan"
            value={anchorMonth}
            onChange={(e) => handleQuickMonthSelect(Number(e.target.value))}
            className="luxury-input px-2 py-1 rounded-lg text-[11px] font-semibold"
          >
            {PM_MONTH_NAMES_ID.map((mName, idx) => (
              <option key={mName} value={idx + 1}>
                {mName} ({anchorYear})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Daftar bulan aktif dalam 1 tahun siklus */}
      <div className="space-y-1.5">
        <p className="text-[#0f172a] dark:text-slate-200 leading-snug">
          <span className="text-[#475569] dark:text-slate-400">Aktif di bulan:</span>{' '}
          <strong className="font-semibold text-teal-900 dark:text-teal-200">
            {cycle.formatted}
          </strong>
          <span className="text-[#475569] dark:text-slate-400">
            {' '}
            (interval {meta.intervalMonths} bulan, acuan {anchorMonthLabel})
          </span>
        </p>

        <div className="flex flex-wrap items-center gap-1">
          {PM_MONTH_SHORT_ID.map((label, idx) => {
            const mNum = idx + 1;
            const isCycleMonth = cycle.months.includes(mNum);
            const isCurrentActive = mNum === activeMonth;
            return (
              <button
                key={label}
                type="button"
                onClick={() => handleQuickMonthSelect(mNum)}
                title={`Klik untuk jadikan ${PM_MONTH_NAMES_ID[idx]} sebagai bulan mulai`}
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border cursor-pointer transition-colors ${
                  isCycleMonth && isCurrentActive
                    ? 'bg-emerald-600 text-white border-emerald-700'
                    : isCycleMonth
                      ? 'bg-teal-100 dark:bg-teal-500/25 text-teal-900 dark:text-teal-200 border-teal-400/70 dark:border-teal-500/45'
                      : 'bg-white/70 dark:bg-[#0b1220]/70 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-700/50 hover:text-slate-700 dark:hover:text-slate-300'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Peringatan transparan jika bulan mulai berbeda dari bulan aktif di layar */}
      {!isVisibleInActiveMonth && (
        <div className="rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-400/60 dark:border-amber-500/40 px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-amber-900 dark:text-amber-200">
          <span className="leading-snug">
            Dengan acuan <strong>{anchorMonthLabel}</strong>, jadwal ini tidak tampil di{' '}
            <strong>{activeMonthLabel}</strong>.
          </span>
          <button
            type="button"
            onClick={() => onChangeMulaiPlan(activeMonthFirstIso)}
            className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-semibold text-[10.5px] cursor-pointer shrink-0"
          >
            Pakai Bulan Aktif ({activeMonthLabel})
          </button>
        </div>
      )}
    </div>
  );
};
