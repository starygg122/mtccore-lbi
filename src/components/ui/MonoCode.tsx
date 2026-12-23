import React from 'react';

interface MonoCodeProps {
  children: React.ReactNode;
  className?: string;
  pill?: boolean;
  title?: string;
}

/**
 * Tipografi industrial monospace presisi untuk kode aset, kode sparepart (CS-002),
 * nomor form (FR.PMT.43-00), dan nomor tiket WO/Logbook agar deret kode lurus vertikal.
 */
export const MonoCode: React.FC<MonoCodeProps> = React.memo(
  ({ children, className = '', pill = false, title }) => (
    <span
      title={title}
      className={
        pill
          ? `mono-code inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/80 border border-slate-200/90 dark:border-slate-700/70 text-[#0f172a] dark:text-amber-300 ${className}`
          : `mono-code ${className}`
      }
    >
      {children}
    </span>
  )
);

MonoCode.displayName = 'MonoCode';
