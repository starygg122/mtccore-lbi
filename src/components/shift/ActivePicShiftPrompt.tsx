import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { isAdminOrSuper } from '../../lib/rbac';
import {
  useShiftSessionStore,
  type DeviceActivePic,
  type ShiftActiveTechnician,
  type ShiftCode,
} from '../../store/useShiftSessionStore';
import { useTabStore } from '../../stores/useTabStore';
import { resolveOperationalShiftInfo } from '../../utils/outstandingShiftHelpers';
import { FlaticonIcon } from '../ui/FlaticonIcon';

const CHECK_INTERVAL_MS = 60_000; // Evaluasi berkala tiap 1 menit (rentang 1–2 menit)
const DISMISS_SESSION_PREFIX = 'mtccore_pic_prompt_dismissed_';

function buildDismissKey(dateStr: string, shiftId: ShiftCode): string {
  return `${DISMISS_SESSION_PREFIX}${dateStr}_${shiftId}`;
}

function isDismissedForShift(dateStr: string, shiftId: ShiftCode): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(buildDismissKey(dateStr, shiftId)) === '1';
  } catch {
    return false;
  }
}

function markDismissedForShift(dateStr: string, shiftId: ShiftCode): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(buildDismissKey(dateStr, shiftId), '1');
  } catch {
    // Ignore
  }
}

/**
 * Auto-Prompt Ganti `Active PIC` Saat Masuk Shift Baru:
 * - Memakai konfigurasi jam shift yang sama dengan Pengingat Serah Terima Shift (`resolveOperationalShiftInfo`).
 * - Mengecek saat aplikasi dibuka, berkala tiap 1 menit, dan saat `visibilitychange`.
 * - Jika `activePic` di perangkat ini berasal dari shift/tanggal yang sudah lewat, menampilkan banner ringan
 *   non-blocking dengan pilihan cepat dari daftar `Tim Shift` sekarang.
 */
export const ActivePicShiftPrompt: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const rules = useShiftSessionStore((s) => s.rules);
  const serverWibDate = useShiftSessionStore((s) => s.serverWibDate);
  const serverWibTimeShort = useShiftSessionStore((s) => s.serverWibTimeShort);
  const activeShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const operationalDate = useShiftSessionStore((s) => s.operationalDate);
  const activeTechnicians = useShiftSessionStore((s) => s.activeTechnicians);
  const allMasterTechnicians = useShiftSessionStore((s) => s.allMasterTechnicians);

  const activePic = useShiftSessionStore((s) => s.activePic);
  const activePicShiftId = useShiftSessionStore((s) => s.activePicShiftId);
  const activePicDate = useShiftSessionStore((s) => s.activePicDate);
  const setActivePic = useShiftSessionStore((s) => s.setActivePic);
  const confirmActivePicForShift = useShiftSessionStore((s) => s.confirmActivePicForShift);
  const syncActivePicFromStorage = useShiftSessionStore((s) => s.syncActivePicFromStorage);
  const openTeamModal = useShiftSessionStore((s) => s.openTeamModal);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);

  const [checkTick, setCheckTick] = useState(0);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  const isAdmin = isAdminOrSuper(currentUser?.role);

  useEffect(() => {
    if (typeof window === 'undefined' || !currentUser) return;

    const triggerCheck = () => {
      syncActivePicFromStorage();
      setCheckTick((t) => t + 1);
    };

    const intervalId = window.setInterval(triggerCheck, CHECK_INTERVAL_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerCheck();
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === 'activePic' ||
        e.key === 'activePicShiftId' ||
        e.key === 'activePicDate'
      ) {
        triggerCheck();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('storage', onStorage);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('storage', onStorage);
    };
  }, [currentUser, syncActivePicFromStorage]);

  const currentShiftInfo = useMemo(() => {
    void checkTick;
    return resolveOperationalShiftInfo({
      rules,
      wibTimeShort: serverWibTimeShort,
      wibDate: serverWibDate,
      sessionShiftCode: activeShiftCode,
      sessionOperationalDate: operationalDate,
      isAdmin,
    });
  }, [
    checkTick,
    rules,
    serverWibTimeShort,
    serverWibDate,
    activeShiftCode,
    operationalDate,
    isAdmin,
  ]);

  const candidateTechs: ShiftActiveTechnician[] = useMemo(() => {
    if (activeTechnicians.length > 0) return activeTechnicians;
    return allMasterTechnicians.slice(0, 8);
  }, [activeTechnicians, allMasterTechnicians]);

  const isStaleShiftOrDate = useMemo(() => {
    if (!currentUser || !activePic) return false;
    if (!currentShiftInfo.operationalDate || currentShiftInfo.operationalDate.length < 10) {
      return false;
    }
    return (
      activePicShiftId !== currentShiftInfo.shiftId ||
      activePicDate !== currentShiftInfo.operationalDate
    );
  }, [
    currentUser,
    activePic,
    activePicShiftId,
    activePicDate,
    currentShiftInfo.shiftId,
    currentShiftInfo.operationalDate,
  ]);

  const sessionKey = `${currentShiftInfo.operationalDate}_${currentShiftInfo.shiftId}`;
  const isDismissed =
    dismissedKey === sessionKey ||
    (Boolean(currentShiftInfo.operationalDate) &&
      isDismissedForShift(currentShiftInfo.operationalDate, currentShiftInfo.shiftId));

  const handleSelectTech = useCallback(
    (tech: ShiftActiveTechnician) => {
      const nextPic: DeviceActivePic = {
        id: tech.id,
        nama: tech.nama,
        inisial: tech.inisial,
        jabatan: tech.jabatan,
        divisi: tech.divisi,
      };
      setActivePic(nextPic, currentShiftInfo.shiftId, currentShiftInfo.operationalDate);
      showRealtimeToast(
        `PIC aktif perangkat diperbarui: ${tech.nama} (${currentShiftInfo.shiftLabel})`,
        'success',
        2600
      );
    },
    [currentShiftInfo, setActivePic, showRealtimeToast]
  );

  const handleConfirmExisting = useCallback(() => {
    if (!activePic) return;
    confirmActivePicForShift(currentShiftInfo.shiftId, currentShiftInfo.operationalDate);
    showRealtimeToast(
      `PIC aktif dikonfirmasi: ${activePic.nama} (${currentShiftInfo.shiftLabel})`,
      'success',
      2500
    );
  }, [activePic, confirmActivePicForShift, currentShiftInfo, showRealtimeToast]);

  const handleDismiss = useCallback(() => {
    if (currentShiftInfo.operationalDate) {
      markDismissedForShift(currentShiftInfo.operationalDate, currentShiftInfo.shiftId);
    }
    setDismissedKey(sessionKey);
  }, [currentShiftInfo, sessionKey]);

  if (!isStaleShiftOrDate || isDismissed || !activePic) {
    return null;
  }

  const existingInShiftTeam = candidateTechs.some((t) => t.id === activePic.id);

  return (
    <div
      role="region"
      aria-label="Konfirmasi PIC aktif shift baru"
      data-pic-shift-banner="true"
      className="print:hidden no-print bg-sky-50 dark:bg-[#132238] border-b border-sky-300/80 dark:border-[#38bdf8]/35 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2.5 text-xs shrink-0"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="w-7 h-7 rounded-lg bg-sky-200/80 dark:bg-[#38bdf8]/20 text-sky-800 dark:text-[#38bdf8] flex items-center justify-center shrink-0">
          <FlaticonIcon name="user-check" size="sm" />
        </span>
        <div className="min-w-0">
          <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc] leading-snug">
            Shift baru telah dimulai. Konfirmasi atau ganti PIC aktif di perangkat ini:
          </p>
          <p className="text-[11px] text-[#475569] dark:text-slate-300 truncate">
            Sebelumnya: <strong className="text-amber-800 dark:text-amber-300">{activePic.nama}</strong>
            {activePicShiftId ? ` (${activePicShiftId.replace('_', ' ')})` : ''} · Sekarang:{' '}
            <strong className="text-sky-800 dark:text-[#38bdf8]">{currentShiftInfo.shiftLabel}</strong>{' '}
            <span className="font-mono tabular-nums">({currentShiftInfo.operationalDate})</span>
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {!existingInShiftTeam && (
          <button
            type="button"
            onClick={handleConfirmExisting}
            className="luxury-tactile px-2.5 py-1 rounded-lg bg-white dark:bg-[#0f172a] border border-amber-400/70 dark:border-amber-500/45 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/15 font-semibold text-[11px] cursor-pointer inline-flex items-center gap-1"
            title="Pertahankan PIC ini untuk shift berjalan"
          >
            <FlaticonIcon name="check" size="xs" />
            <span>Tetap {activePic.nama}</span>
          </button>
        )}

        {candidateTechs.map((tech) => {
          const isCurrent = tech.id === activePic.id || tech.nama === activePic.nama;
          return (
            <button
              key={tech.id}
              type="button"
              onClick={() => handleSelectTech(tech)}
              className={`luxury-tactile px-2.5 py-1 rounded-lg border font-semibold text-[11px] cursor-pointer inline-flex items-center gap-1 ${
                isCurrent
                  ? 'bg-amber-500 text-[#0f172a] border-amber-500 hover:bg-amber-400'
                  : 'bg-white dark:bg-[#1e293b] border-sky-300 dark:border-slate-600 text-slate-800 dark:text-slate-100 hover:border-amber-400 dark:hover:border-[#f59e0b]'
              }`}
            >
              <FlaticonIcon name={isCurrent ? 'check-circle' : 'user'} size="xs" />
              <span>{isCurrent ? `Konfirmasi ${tech.nama}` : tech.nama}</span>
            </button>
          );
        })}

        {activeTechnicians.length === 0 && (
          <button
            type="button"
            onClick={() => openTeamModal(true)}
            className="luxury-tactile px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold text-[11px] cursor-pointer inline-flex items-center gap-1"
          >
            <FlaticonIcon name="users" size="xs" />
            <span>Atur Tim Shift</span>
          </button>
        )}

        <button
          type="button"
          onClick={handleDismiss}
          title="Tutup pengingat untuk shift ini"
          aria-label="Tutup pengingat ganti PIC"
          className="w-7 h-7 rounded-lg bg-sky-200/60 hover:bg-sky-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] text-sky-900 dark:text-slate-300 flex items-center justify-center cursor-pointer"
        >
          <FlaticonIcon name="cross-small" size="sm" />
        </button>
      </div>
    </div>
  );
};
