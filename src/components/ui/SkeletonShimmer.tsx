import React from 'react';

interface SkeletonBlockProps {
  className?: string;
}

export const SkeletonBlock: React.FC<SkeletonBlockProps> = ({ className = 'h-4 w-full' }) => (
  <div aria-hidden="true" className={`luxury-shimmer rounded-md ${className}`} />
);

interface SkeletonCardProps {
  lines?: number;
  className?: string;
}

export const SkeletonCard: React.FC<SkeletonCardProps> = ({ lines = 2, className = '' }) => (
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
);

interface SkeletonTableRowsProps {
  rows?: number;
  columns?: number;
}

export const SkeletonTableRows: React.FC<SkeletonTableRowsProps> = ({ rows = 5, columns = 6 }) => (
  <>
    {Array.from({ length: rows }).map((_, rIdx) => (
      <tr key={rIdx} aria-hidden="true">
        {Array.from({ length: columns }).map((__, cIdx) => (
          <td key={cIdx} className="py-2.5 px-3">
            <SkeletonBlock
              className={`h-3.5 ${
                cIdx === 0 ? 'w-20' : cIdx === columns - 1 ? 'w-16 ml-auto' : 'w-full max-w-[140px]'
              }`}
            />
          </td>
        ))}
      </tr>
    ))}
  </>
);

export const ModuleSkeleton: React.FC<{ label?: string }> = ({ label }) => (
  <div
    className="p-5 w-full space-y-4"
    role="status"
    aria-label={label || 'Memuat modul'}
  >
    <div className="space-y-2">
      <SkeletonBlock className="h-6 w-60" />
      <SkeletonBlock className="h-3 w-80 max-w-full" />
    </div>

    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      <SkeletonCard lines={2} />
      <SkeletonCard lines={2} />
      <SkeletonCard lines={2} />
    </div>

    <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2.5">
      <div className="flex items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-700/60">
        <SkeletonBlock className="h-4 w-40" />
        <SkeletonBlock className="h-7 w-28 rounded-lg" />
      </div>
      <div className="space-y-2 pt-1">
        <SkeletonBlock className="h-9 w-full rounded-lg" />
        <SkeletonBlock className="h-9 w-full rounded-lg" />
        <SkeletonBlock className="h-9 w-full rounded-lg" />
      </div>
    </div>
  </div>
);
