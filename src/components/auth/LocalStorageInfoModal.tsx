import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  clearAllDeviceDrafts,
  clearNonCriticalCacheAndRecentSearch,
  inspectDeviceLocalStorage,
  LOCAL_DRAFTS_CHANGED_EVENT,
  type LocalStorageDiagnostics,
} from '../../hooks/useLocalDraft';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { useTabStore } from '../../stores/useTabStore';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';

interface LocalStorageInfoModalProps {
  open: boolean;
  onClose: () => void;
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return '-';
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export const LocalStorageInfoModal: React.FC<LocalStorageInfoModalProps> = ({ open, onClose }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);

  const [stats, setStats] = useState<LocalStorageDiagnostics | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirmClearAllOpen, setConfirmClearAllOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<'cache' | 'drafts' | null>(null);

  const refreshStats = useCallback(async () => {
    setLoading(true);
    try {
      const res = await inspectDeviceLocalStorage(currentUser?.id, currentUser?.username);
      setStats(res);
    } finally {
      setLoading(false);
    }
  }, [currentUser?.id, currentUser?.username]);

  const handleClose = useCallback(() => {
    setConfirmClearAllOpen(false);
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    void refreshStats();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmClearAllOpen) {
          setConfirmClearAllOpen(false);
        } else {
          handleClose();
        }
      }
    };
    const onDraftsChanged = () => {
      void refreshStats();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener(LOCAL_DRAFTS_CHANGED_EVENT, onDraftsChanged);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(LOCAL_DRAFTS_CHANGED_EVENT, onDraftsChanged);
    };
  }, [open, confirmClearAllOpen, handleClose, refreshStats]);

  if (!open || typeof document === 'undefined') return null;

  const handleClearCacheAndRecent = async () => {
    setBusyAction('cache');
    try {
      const { clearedKeys } = clearNonCriticalCacheAndRecentSearch();
      await refreshStats();
      showRealtimeToast(
        `Cache & riwayat pencarian combobox dibersihkan (${clearedKeys} item). Draft aktif tetap aman.`,
        'success',
        3200
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmDeleteAllDrafts = async () => {
    setBusyAction('drafts');
    try {
      const { removedCount } = await clearAllDeviceDrafts();
      setConfirmClearAllOpen(false);
      await refreshStats();
      showRealtimeToast(
        `Seluruh draft lokal di perangkat ini dihapus (${removedCount} draft).`,
        'info',
        3200
      );
    } finally {
      setBusyAction(null);
    }
  };

  const combinedAppDraftAndLsBytes = (stats?.localStorageBytes || 0) + (stats?.indexedDbBytes || 0);
  const browserPct =
    stats?.browserUsageBytes !== null &&
    stats?.browserUsageBytes !== undefined &&
    stats?.browserQuotaBytes &&
    stats.browserQuotaBytes > 0
      ? Math.min(100, Math.max(0.5, (stats.browserUsageBytes / stats.browserQuotaBytes) * 100))
      : null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Penyimpanan Lokal Perangkat"
      onClick={handleClose}
      className="print:hidden fixed inset-0 z-[115] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#182234] rounded-2xl max-w-md w-full border border-slate-200 dark:border-slate-700 shadow-[var(--shadow-luxury-popover)] overflow-hidden text-xs"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700/70 bg-slate-50 dark:bg-[#152033] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-300/80 dark:border-amber-500/40 text-amber-700 dark:text-[#f59e0b] flex items-center justify-center shrink-0">
              <FlaticonIcon name="database" variant="sr" size="sm" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Penyimpanan Lokal Perangkat
              </h3>
              <p className="text-[11px] text-[#475569] dark:text-slate-400">
                Draft lokal, foto sementara, &amp; cache browser di perangkat ini
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Tutup panel penyimpanan lokal"
            className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] flex items-center justify-center text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            <FlaticonIcon name="cross-small" size="sm" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3.5">
          {/* Browser Storage Estimate */}
          {stats?.browserUsageBytes !== null && stats?.browserUsageBytes !== undefined && (
            <div className="rounded-xl bg-slate-50 dark:bg-[#152033] border border-slate-200 dark:border-slate-700/70 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-[#475569] dark:text-slate-300">
                  Estimasi Memori Browser (Origin)
                </span>
                <span className="font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums">
                  {formatBytes(stats.browserUsageBytes)}
                  {stats.browserQuotaBytes ? ` / ${formatBytes(stats.browserQuotaBytes)}` : ''}
                </span>
              </div>
              {browserPct !== null && (
                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    style={{ width: `${browserPct}%` }}
                    className="h-full rounded-full bg-amber-500 dark:bg-[#f59e0b]"
                  />
                </div>
              )}
            </div>
          )}

          {/* Breakdown Grid */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-slate-50 dark:bg-[#152033] border border-slate-200 dark:border-slate-700/70 p-3">
              <p className="text-[11px] text-[#475569] dark:text-slate-400">Draft Aktif</p>
              <p className="text-base font-semibold text-amber-700 dark:text-amber-300 font-mono tabular-nums mt-0.5">
                {loading && !stats ? '…' : `${stats?.activeUserDraftCount ?? 0} draft`}
              </p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                Total perangkat: {stats?.totalDeviceDraftCount ?? 0} draft
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-[#152033] border border-slate-200 dark:border-slate-700/70 p-3">
              <p className="text-[11px] text-[#475569] dark:text-slate-400">
                Total Data Lokal App
              </p>
              <p className="text-base font-semibold text-[#0f172a] dark:text-[#f8fafc] font-mono tabular-nums mt-0.5">
                {loading && !stats ? '…' : formatBytes(combinedAppDraftAndLsBytes)}
              </p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                Recent search: {stats?.recentSearchKeyCount ?? 0} grup
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-[#152033] border border-slate-200 dark:border-slate-700/70 p-3">
              <p className="text-[11px] text-[#475569] dark:text-slate-400">
                Ukuran localStorage
              </p>
              <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] font-mono tabular-nums mt-0.5">
                {loading && !stats ? '…' : formatBytes(stats?.localStorageBytes ?? 0)}
              </p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                Teks form, tab, &amp; preferensi
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-[#152033] border border-slate-200 dark:border-slate-700/70 p-3">
              <p className="text-[11px] text-[#475569] dark:text-slate-400">Ukuran IndexedDB</p>
              <p className="text-sm font-semibold text-sky-700 dark:text-[#38bdf8] font-mono tabular-nums mt-0.5">
                {loading && !stats ? '…' : formatBytes(stats?.indexedDbBytes ?? 0)}
              </p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                Draft foto &amp; payload besar
              </p>
            </div>
          </div>

          <p className="text-[11px] text-[#475569] dark:text-slate-400 bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 rounded-xl px-3 py-2 leading-relaxed">
            Auto-cleanup aktif: seluruh draft lokal &amp; foto sementara yang berumur lebih dari{' '}
            <strong className="text-[#0f172a] dark:text-amber-300">14 hari</strong> dihapus
            otomatis saat aplikasi dibuka.
          </p>

          {/* Actions */}
          {!confirmClearAllOpen ? (
            <div className="space-y-2 pt-1">
              <TactileButton
                variant="secondary"
                icon="broom"
                disabled={busyAction !== null}
                onClick={() => void handleClearCacheAndRecent()}
                className="w-full py-2 text-xs justify-center"
              >
                {busyAction === 'cache'
                  ? 'Membersihkan Cache...'
                  : 'Bersihkan Cache & Recent Search'}
              </TactileButton>

              <TactileButton
                variant="danger"
                icon="trash"
                disabled={busyAction !== null || (stats?.totalDeviceDraftCount ?? 0) === 0}
                onClick={() => setConfirmClearAllOpen(true)}
                className="w-full py-2 text-xs justify-center"
              >
                Hapus Semua Draft di Perangkat Ini
              </TactileButton>
            </div>
          ) : (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-500/12 border border-rose-300 dark:border-rose-500/40 p-3 space-y-2.5">
              <div className="flex items-start gap-2">
                <FlaticonIcon
                  name="triangle-warning"
                  variant="sr"
                  size="sm"
                  className="text-rose-600 dark:text-rose-400 mt-0.5 shrink-0"
                />
                <div>
                  <p className="font-semibold text-rose-900 dark:text-rose-200">
                    Hapus seluruh draft di perangkat ini?
                  </p>
                  <p className="text-[11px] text-rose-800 dark:text-rose-300/90 mt-0.5 leading-relaxed">
                    Seluruh draft form (teks &amp; foto sementara) pada perangkat ini akan dihapus
                    permanen tanpa mengeluarkan akun login Anda.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <TactileButton
                  variant="secondary"
                  disabled={busyAction === 'drafts'}
                  onClick={() => setConfirmClearAllOpen(false)}
                  className="px-3 py-1.5 text-xs"
                >
                  Batal
                </TactileButton>
                <TactileButton
                  variant="danger"
                  icon="trash"
                  disabled={busyAction === 'drafts'}
                  onClick={() => void handleConfirmDeleteAllDrafts()}
                  className="px-3.5 py-1.5 text-xs"
                >
                  {busyAction === 'drafts' ? 'Menghapus...' : 'Ya, Hapus Semua Draft'}
                </TactileButton>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
