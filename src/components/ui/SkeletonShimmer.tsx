import React from 'react';

interface SkeletonBlockProps {
  className?: string;
}

/**
 * Blok skeleton gelap dengan GPU gold-sheen shimmer (`transform: translateX`).
 */
export const SkeletonBlock: React.FC<SkeletonBlockProps> = ({ className = 'h-4 w-full' }) => (
  <div aria-hidden="true" className={`luxury-shimmer rounded-lg ${className}`} />
);

interface SkeletonCardProps {
  lines?: number;
  className?: string;
}

export const SkeletonCard: React.FC<SkeletonCardProps> = ({
  lines = 2,
  className = '',
}) => (
  <div
    aria-hidden="true"
    className={`bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 shadow-[var(--shadow-luxury-card)] space-y-3 ${className}`}
  >
    <div className="flex items-center justify-between gap-3">
      <SkeletonBlock className="h-3 w-28" />
      <SkeletonBlock className="h-8 w-8 rounded-xl" />
    </div>
    <SkeletonBlock className="h-7 w-20" />
    {Array.from({ length: Math.max(0, lines - 1) }).map((_, i) => (
      <SkeletonBlock key={i} className="h-3 w-4/5" />
    ))}
  </div>
);

interface SkeletonTableRowsProps {
  rows?: number;
  columns?: number;
}

export const SkeletonTableRows: React.FC<SkeletonTableRowsProps> = ({
  rows = 5,
  columns = 6,
}) => (
  <>
    {Array.from({ length: rows }).map((_, rIdx) => (
      <tr key={rIdx} aria-hidden="true">
        {Array.from({ length: columns }).map((__, cIdx) => (
          <td key={cIdx} className="py-3.5 px-4">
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

/**
 * Standar loading state modul pada Keep-Alive Tab Bar (menggantikan teks statis).
 */
export const ModuleSkeleton: React.FC<{ label?: string }> = ({ label }) => (
  <div
    className="p-6 max-w-7xl mx-auto space-y-6"
    role="status"
    aria-label={label || 'Memuat modul'}
  >
    <div className="space-y-2">
      <SkeletonBlock className="h-5 w-36 rounded-full" />
      <SkeletonBlock className="h-7 w-72" />
      <SkeletonBlock className="h-3.5 w-96 max-w-full" />
    </div>

    <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
      <SkeletonCard lines={2} />
      <SkeletonCard lines={2} />
      <SkeletonCard lines={2} />
    </div>

    <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 shadow-[var(--shadow-luxury-card)] space-y-3">
      <div className="flex items-center justify-between gap-4 pb-2 border-b border-white/[0.06]">
        <SkeletonBlock className="h-4 w-44" />
        <SkeletonBlock className="h-8 w-32 rounded-xl" />
      </div>
      <div className="space-y-2.5 pt-1">
        <SkeletonBlock className="h-10 w-full rounded-xl" />
        <SkeletonBlock className="h-10 w-full rounded-xl" />
        <SkeletonBlock className="h-10 w-full rounded-xl" />
      </div>
    </div>
  </div>
);
