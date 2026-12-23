import React from 'react';

interface SkeletonProps {
  className?: string;
}

export const SkeletonBlock: React.FC<SkeletonProps> = ({ className = 'h-4 w-full' }) => (
  <div aria-hidden="true" className={`luxury-shimmer rounded-md ${className}`} />
);

export const Skeleton = SkeletonBlock;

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
  compact?: boolean;
}

export const SkeletonTableRows: React.FC<SkeletonTableRowsProps> = ({
  rows = 5,
  columns = 6,
  compact = false,
}) => (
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
);

interface TableSkeletonProps {
  rows?: number;
  columns?: number;
  compact?: boolean;
  showToolbar?: boolean;
  className?: string;
}

export const TableSkeleton: React.FC<TableSkeletonProps> = ({
  rows = 6,
  columns = 6,
  compact = false,
  showToolbar = true,
  className = '',
}) => (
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
);

interface CardGridSkeletonProps {
  count?: number;
  lines?: number;
  colsClass?: string;
  className?: string;
}

export const CardGridSkeleton: React.FC<CardGridSkeletonProps> = ({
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
);

interface FormSkeletonProps {
  sections?: number;
  fieldsPerSection?: number;
  className?: string;
}

export const FormSkeleton: React.FC<FormSkeletonProps> = ({
  sections = 2,
  fieldsPerSection = 4,
  className = '',
}) => (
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
);

export const ModuleSkeleton: React.FC<{ label?: string }> = ({ label }) => (
  <div className="p-5 w-full space-y-4" role="status" aria-label={label || 'Memuat modul'}>
    <div className="space-y-2">
      <SkeletonBlock className="h-6 w-60" />
      <SkeletonBlock className="h-3 w-80 max-w-full" />
    </div>

    <CardGridSkeleton count={3} lines={2} colsClass="grid-cols-1 md:grid-cols-3" />

    <TableSkeleton rows={5} columns={5} />
  </div>
);
