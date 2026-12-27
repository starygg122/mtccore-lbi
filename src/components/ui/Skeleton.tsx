import React from 'react';
import { useDelayedSkeleton } from '../../hooks/useDelayedSkeleton';
import { HEAVY_DATA_MODULES } from '../../lib/tabQueryKeys';
import type { ModuleKey } from '../../stores/useTabStore';

interface SkeletonProps {
  className?: string;
}

export const SkeletonBlock: React.FC<SkeletonProps> = React.memo(
  ({ className = 'h-4 w-full' }) => (
    <div aria-hidden="true" className={`luxury-shimmer rounded-md ${className}`} />
  )
);
SkeletonBlock.displayName = 'SkeletonBlock';

export const Skeleton = SkeletonBlock;

interface SkeletonCardProps {
  lines?: number;
  className?: string;
}

export const SkeletonCard: React.FC<SkeletonCardProps> = React.memo(
  ({ lines = 2, className = '' }) => (
    <div
      aria-hidden="true"
      className={`bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)] space-y-2.5 ${className}`}
    >
      <div className="flex items-center justify-between gap-3">
        <SkeletonBlock className="h-3 w-28" />
        <SkeletonBlock className="h-7 w-7 rounded-lg" />
      </div>
      <SkeletonBlock className="h-6 w-20" />
      {Array.from({ length: Math.max(0, lines - 1) }).map((_, i) => (
        <SkeletonBlock key={i} className="h-3 w-4/5" />
      ))}
    </div>
  )
);
SkeletonCard.displayName = 'SkeletonCard';

interface SkeletonTableRowsProps {
  rows?: number;
  columns?: number;
  compact?: boolean;
}

export const SkeletonTableRows: React.FC<SkeletonTableRowsProps> = React.memo(
  ({ rows = 5, columns = 6, compact = false }) => (
    <>
      {Array.from({ length: rows }).map((_, rIdx) => (
        <tr key={rIdx} aria-hidden="true">
          {Array.from({ length: columns }).map((__, cIdx) => (
            <td key={cIdx} className={compact ? 'py-1.5 px-2.5' : 'py-3 px-4'}>
              <SkeletonBlock
                className={`h-3.5 ${
                  cIdx === 0
                    ? 'w-20'
                    : cIdx === columns - 1
                      ? 'w-16 ml-auto'
                      : 'w-full max-w-[140px]'
                }`}
              />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
);
SkeletonTableRows.displayName = 'SkeletonTableRows';

interface TableSkeletonProps {
  rows?: number;
  columns?: number;
  compact?: boolean;
  showToolbar?: boolean;
  className?: string;
}

export const TableSkeleton: React.FC<TableSkeletonProps> = React.memo(
  ({ rows = 6, columns = 6, compact = false, showToolbar = true, className = '' }) => (
    <div
      role="status"
      aria-label="Memuat data tabel"
      className={`bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 shadow-[var(--shadow-luxury-card)] overflow-hidden ${className}`}
    >
      {showToolbar && (
        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-slate-50 dark:bg-[#182336] border-b border-slate-200 dark:border-slate-700/60">
          <div className="flex items-center gap-2">
            <SkeletonBlock className="h-6 w-24 rounded-lg" />
            <SkeletonBlock className="h-6 w-16 rounded-lg" />
          </div>
          <SkeletonBlock className="h-6 w-28 rounded-lg" />
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-100/80 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/70">
              {Array.from({ length: columns }).map((_, idx) => (
                <th key={idx} className={compact ? 'py-2 px-2.5' : 'py-2.5 px-4'}>
                  <SkeletonBlock className="h-3 w-16" />
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
            <SkeletonTableRows rows={rows} columns={columns} compact={compact} />
          </tbody>
        </table>
      </div>
    </div>
  )
);
TableSkeleton.displayName = 'TableSkeleton';

/**
 * Skeleton khusus Matriks Jadwal Bulanan PM (Zero-CLS):
 * Meniru kolom sticky No + Nama Mesin + kolom tanggal 1..20 agar tidak terjadi lompatan layout.
 */
export const PmScheduleGridSkeleton: React.FC<{
  rows?: number;
  dayCols?: number;
  className?: string;
}> = React.memo(({ rows = 12, dayCols = 20, className = '' }) => (
  <div
    role="status"
    aria-label="Memuat matriks jadwal bulanan PM"
    className={`w-full overflow-hidden bg-white dark:bg-[#152033] min-h-[400px] ${className}`}
  >
    <table className="w-full table-fixed border-collapse">
      <thead>
        <tr className="bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/70">
          <th className="w-9 px-1.5 py-2 border-r border-slate-200 dark:border-slate-700/70">
            <SkeletonBlock className="h-3 w-5 mx-auto" />
          </th>
          <th className="w-48 px-2.5 py-2 border-r border-slate-300/80 dark:border-slate-600/80">
            <SkeletonBlock className="h-3 w-28" />
          </th>
          {Array.from({ length: dayCols }).map((_, idx) => (
            <th
              key={idx}
              className="px-1 py-1.5 border-r border-slate-200/80 dark:border-slate-700/60"
            >
              <SkeletonBlock className="h-2.5 w-4 mx-auto mb-1" />
              <SkeletonBlock className="h-2 w-3 mx-auto" />
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-200/85 dark:divide-slate-700/55">
        {Array.from({ length: rows }).map((_, rIdx) => (
          <tr key={rIdx} className="h-[31px]">
            <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-700/60">
              <SkeletonBlock className="h-3 w-4 mx-auto" />
            </td>
            <td className="px-2.5 py-1 border-r border-slate-300/80 dark:border-slate-600/80">
              <div className="flex items-center justify-between gap-2">
                <SkeletonBlock className={`h-3 ${rIdx % 2 === 0 ? 'w-32' : 'w-28'}`} />
                <SkeletonBlock className="h-3.5 w-7 rounded" />
              </div>
            </td>
            {Array.from({ length: dayCols }).map((__, cIdx) => (
              <td
                key={cIdx}
                className="px-0.5 py-1 border-r border-slate-200/70 dark:border-slate-700/45 text-center"
              >
                {(rIdx * 5 + cIdx) % 7 === 0 ? (
                  <SkeletonBlock className="h-4 w-5 mx-auto rounded" />
                ) : null}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
));
PmScheduleGridSkeleton.displayName = 'PmScheduleGridSkeleton';

/**
 * Skeleton khusus Dashboard Rekap (Zero-CLS):
 * Meniru 4 kartu KPI atas + 2 baris panel grafik (Gauge/Area & Donut/Bar) agar tinggi konsisten.
 */
export const DashboardRekapSkeleton: React.FC<{
  kpiCount?: number;
  showCharts?: boolean;
  className?: string;
}> = React.memo(({ kpiCount = 4, showCharts = true, className = '' }) => (
  <div
    role="status"
    aria-label="Memuat ringkasan dashboard"
    className={`space-y-4 ${className}`}
  >
    <div
      className={`grid grid-cols-1 sm:grid-cols-2 ${
        kpiCount >= 5 ? 'xl:grid-cols-5' : 'xl:grid-cols-4'
      } gap-3.5`}
    >
      {Array.from({ length: kpiCount }).map((_, idx) => (
        <SkeletonCard key={idx} lines={2} />
      ))}
    </div>

    {showCharts && (
      <>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-4 bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)] space-y-4">
            <SkeletonBlock className="h-3.5 w-40" />
            <div className="flex justify-center py-3">
              <SkeletonBlock className="h-32 w-44 rounded-full" />
            </div>
            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-slate-700/60">
              <SkeletonBlock className="h-11 w-full rounded-lg" />
              <SkeletonBlock className="h-11 w-full rounded-lg" />
              <SkeletonBlock className="h-11 w-full rounded-lg" />
            </div>
          </div>

          <div className="xl:col-span-8 bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <SkeletonBlock className="h-3.5 w-48" />
              <SkeletonBlock className="h-5 w-24 rounded-lg" />
            </div>
            <SkeletonBlock className="h-[255px] w-full rounded-lg" />
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-5 bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)] space-y-3">
            <SkeletonBlock className="h-3.5 w-44" />
            <SkeletonBlock className="h-[210px] w-full rounded-lg" />
          </div>
          <div className="xl:col-span-7 bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)] space-y-3">
            <SkeletonBlock className="h-3.5 w-52" />
            <SkeletonBlock className="h-[210px] w-full rounded-lg" />
          </div>
        </div>
      </>
    )}
  </div>
));
DashboardRekapSkeleton.displayName = 'DashboardRekapSkeleton';

interface CardGridSkeletonProps {
  count?: number;
  lines?: number;
  colsClass?: string;
  className?: string;
}

export const CardGridSkeleton: React.FC<CardGridSkeletonProps> = React.memo(
  ({
    count = 6,
    lines = 3,
    colsClass = 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3',
    className = '',
  }) => (
    <div
      role="status"
      aria-label="Memuat daftar kartu"
      className={`grid ${colsClass} gap-3.5 ${className}`}
    >
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonCard key={i} lines={lines} />
      ))}
    </div>
  )
);
CardGridSkeleton.displayName = 'CardGridSkeleton';

interface FormSkeletonProps {
  sections?: number;
  fieldsPerSection?: number;
  className?: string;
}

export const FormSkeleton: React.FC<FormSkeletonProps> = React.memo(
  ({ sections = 2, fieldsPerSection = 4, className = '' }) => (
    <div role="status" aria-label="Memuat formulir" className={`space-y-4 ${className}`}>
      {Array.from({ length: sections }).map((_, sIdx) => (
        <div
          key={sIdx}
          className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 shadow-[var(--shadow-luxury-card)] space-y-4"
        >
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-700/60">
            <div className="space-y-1.5">
              <SkeletonBlock className="h-3 w-36" />
              <SkeletonBlock className="h-5 w-56" />
            </div>
            <SkeletonBlock className="h-6 w-24 rounded-full" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {Array.from({ length: fieldsPerSection }).map((__, fIdx) => (
              <div key={fIdx} className="space-y-1.5">
                <SkeletonBlock className="h-3 w-28" />
                <SkeletonBlock className="h-9 w-full rounded-xl" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
);
FormSkeleton.displayName = 'FormSkeleton';

export const ModuleSkeleton: React.FC<{ label?: string }> = React.memo(({ label }) => (
  <div className="p-5 w-full space-y-4" role="status" aria-label={label || 'Memuat modul'}>
    <div className="space-y-2">
      <SkeletonBlock className="h-6 w-60" />
      <SkeletonBlock className="h-3 w-80 max-w-full" />
    </div>

    <CardGridSkeleton count={3} lines={2} colsClass="grid-cols-1 md:grid-cols-3" />

    <TableSkeleton rows={5} columns={5} />
  </div>
));
ModuleSkeleton.displayName = 'ModuleSkeleton';

/**
 * Fallback Suspense khusus perpindahan tab lazy-load:
 * - Delay threshold 150ms agar chunk yang cepat / sudah ter-preload tidak pernah flicker.
 * - HANYA menampilkan skeleton layout-matched untuk modul berdata besar (`HEAVY_DATA_MODULES`).
 * - Untuk halaman ringan/form/pengaturan, tetap tenang tanpa skeleton berat.
 */
export const DelayedModuleSuspenseFallback: React.FC<{
  moduleKey: ModuleKey;
  delayMs?: number;
}> = React.memo(({ moduleKey, delayMs = 150 }) => {
  const showSkeleton = useDelayedSkeleton(true, false, delayMs);

  if (!showSkeleton || !HEAVY_DATA_MODULES.has(moduleKey)) {
    return <div aria-hidden="true" className="w-full min-h-[240px]" />;
  }

  if (moduleKey === 'dashboard' || moduleKey === 'gdk_summary') {
    return (
      <div className="w-full px-4 sm:px-5 py-4">
        <DashboardRekapSkeleton kpiCount={4} showCharts />
      </div>
    );
  }

  if (moduleKey === 'pm_schedule') {
    return (
      <div className="w-full px-3 sm:px-4 py-3 space-y-3">
        <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <SkeletonBlock className="h-7 w-24 rounded-lg" />
            <SkeletonBlock className="h-7 w-24 rounded-lg" />
            <SkeletonBlock className="h-7 w-32 rounded-lg" />
          </div>
          <SkeletonBlock className="h-7 w-28 rounded-lg" />
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 overflow-hidden shadow-[var(--shadow-luxury-card)]">
          <PmScheduleGridSkeleton rows={12} dayCols={20} />
        </div>
      </div>
    );
  }

  return (
    <div className="w-full px-4 sm:px-5 py-4 space-y-3.5">
      <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 px-4 py-3 flex items-center justify-between gap-3">
        <SkeletonBlock className="h-5 w-48" />
        <SkeletonBlock className="h-7 w-28 rounded-lg" />
      </div>
      <TableSkeleton rows={8} columns={6} />
    </div>
  );
});
DelayedModuleSuspenseFallback.displayName = 'DelayedModuleSuspenseFallback';
