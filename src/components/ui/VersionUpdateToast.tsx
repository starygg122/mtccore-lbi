import React from 'react';
import { createPortal } from 'react-dom';
import { useVersionCheck } from '../../hooks/useVersionCheck';
import { FlaticonIcon } from './FlaticonIcon';

/**
 * Toast/banner elegan di pojok kanan bawah saat terdeteksi build versi baru di Vercel.
 * Mendukung Light & Dark Mode, tidak mengganggu alur kerja, dan menyediakan tombol "Muat Ulang".
 */
export const VersionUpdateToast: React.FC = () => {
  const { updateAvailable, dismissed, reloadApp, dismissUpdate } = useVersionCheck();

  if (!updateAvailable || dismissed || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-[120] max-w-sm w-[calc(100vw-2rem)] sm:w-auto"
    >
      <div className="bg-white dark:bg-[#152033] border border-amber-400/70 dark:border-[#f59e0b]/45 rounded-xl shadow-[var(--shadow-luxury-popover)] px-3.5 py-2.5 flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-300/70 dark:border-[#f59e0b]/35 flex items-center justify-center shrink-0 text-amber-700 dark:text-[#f59e0b]">
          <FlaticonIcon name="refresh" size="sm" />
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] leading-snug">
            Versi baru MTCCore tersedia
          </p>
          <p className="text-[11px] text-[#475569] dark:text-slate-400 leading-snug">
            Muat ulang untuk sinkronisasi pembaruan. Draft lokal tetap aman.
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={reloadApp}
            className="luxury-tactile px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 dark:bg-[#f59e0b] dark:hover:bg-amber-400 text-white dark:text-[#0f172a] text-xs font-semibold cursor-pointer transition-colors"
          >
            Muat Ulang
          </button>
          <button
            type="button"
            onClick={dismissUpdate}
            aria-label="Tutup notifikasi pembaruan"
            title="Nanti saja"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer transition-colors"
          >
            <FlaticonIcon name="cross-small" size="sm" />
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
