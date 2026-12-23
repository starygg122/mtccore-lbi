import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { supabase, getErrorMessage } from '../../lib/supabase';
import { useTabStore } from '../../stores/useTabStore';
import { useQueryCacheStore } from '../../stores/useQueryCacheStore';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';
import { StatusBadge } from '../ui/StatusBadge';
import { useQueryClient } from '@tanstack/react-query';

export const ShiftGateModal: React.FC = () => {
  const qc = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const logoutCurrent = useTabStore((s) => s.logoutCurrent);

  const rules = useShiftSessionStore((s) => s.rules);
  const activeShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const operationalDate = useShiftSessionStore((s) => s.operationalDate);
  const isInOverlapWindow = useShiftSessionStore((s) => s.isInOverlapWindow);
  const overlapOptions = useShiftSessionStore((s) => s.overlapOptions);
  const shiftChoiceConfirmed = useShiftSessionStore((s) => s.shiftChoiceConfirmed);
  const forceShiftChooserOpen = useShiftSessionStore((s) => s.forceShiftChooserOpen);

  const activeTechnicianIds = useShiftSessionStore((s) => s.activeTechnicianIds);
  const allMasterTechnicians = useShiftSessionStore((s) => s.allMasterTechnicians);
  const sessionLoadedKey = useShiftSessionStore((s) => s.sessionLoadedKey);
  const teamModalOpen = useShiftSessionStore((s) => s.teamModalOpen);
  const cutoffModalOpen = useShiftSessionStore((s) => s.cutoffModalOpen);

  const selectShift = useShiftSessionStore((s) => s.selectShift);
  const closeShiftSwitchModal = useShiftSessionStore((s) => s.closeShiftSwitchModal);
  const setTeamSession = useShiftSessionStore((s) => s.setTeamSession);
  const closeTeamModal = useShiftSessionStore((s) => s.closeTeamModal);
  const resetShiftSession = useShiftSessionStore((s) => s.resetShiftSession);
  const activePic = useShiftSessionStore((s) => s.activePic);
  const setActivePic = useShiftSessionStore((s) => s.setActivePic);

  const [selectedTechIds, setSelectedTechIds] = useState<string[]>([]);
  const [selectedDevicePicId, setSelectedDevicePicId] = useState<string>('');
  const [savingTeam, setSavingTeam] = useState(false);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [searchTech, setSearchTech] = useState('');

  const isTechnician = currentUser?.role === 'teknisi';
  const expectedSessionKey =
    operationalDate && activeShiftCode ? `${operationalDate}::${activeShiftCode}` : null;

  const needsOverlapChoice =
    Boolean(currentUser) &&
    ((isTechnician && isInOverlapWindow && !shiftChoiceConfirmed) || forceShiftChooserOpen) &&
    Boolean(overlapOptions);

  const needsTeamPicker =
    Boolean(currentUser) &&
    !needsOverlapChoice &&
    ((isTechnician &&
      shiftChoiceConfirmed &&
      Boolean(expectedSessionKey) &&
      sessionLoadedKey === expectedSessionKey &&
      activeTechnicianIds.length === 0) ||
      teamModalOpen);

  const activeRule = useMemo(
    () => rules.find((r) => r.shift_code === activeShiftCode) || rules[0],
    [rules, activeShiftCode]
  );

  const maxSlots = activeRule?.max_technician_slots ?? 2;
  const isAdminBypassSlot =
    currentUser?.role === 'super_admin' || currentUser?.role === 'admin';

  // Sync initial selection when opening team modal
  React.useEffect(() => {
    if (needsTeamPicker) {
      setTeamError(null);
      setSearchTech('');
      setSelectedTechIds(activeTechnicianIds);
      setSelectedDevicePicId(activePic?.id || activeTechnicianIds[0] || '');
    }
  }, [needsTeamPicker, activeTechnicianIds, activePic?.id]);

  const filteredTechs = useMemo(() => {
    const q = searchTech.trim().toLowerCase();
    if (!q) return allMasterTechnicians;
    return allMasterTechnicians.filter(
      (t) =>
        t.nama.toLowerCase().includes(q) ||
        t.inisial.toLowerCase().includes(q) ||
        t.divisi.toLowerCase().includes(q)
    );
  }, [allMasterTechnicians, searchTech]);

  const toggleTechId = (id: string) => {
    setTeamError(null);
    setSelectedTechIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((x) => x !== id);
      }
      if (!isAdminBypassSlot && prev.length >= maxSlots) {
        setTeamError(
          `Maksimal ${maxSlots} slot teknisi berjaga untuk ${activeRule?.shift_name || activeShiftCode}.`
        );
        return prev;
      }
      return [...prev, id];
    });
  };

  const handleSaveTeam = async () => {
    if (!operationalDate || !activeShiftCode) return;
    if (selectedTechIds.length < 1) {
      setTeamError('Wajib memilih minimal 1 teknisi berjaga.');
      return;
    }

    setSavingTeam(true);
    setTeamError(null);
    try {
      const { data, error } = await supabase.rpc('rpc_upsert_shift_active_session', {
        p_operational_date: operationalDate,
        p_shift_code: activeShiftCode,
        p_technician_ids: selectedTechIds,
      });
      if (error) throw error;

      const row = data as { id?: string; technician_ids?: string[] } | null;
      const savedIds = Array.isArray(row?.technician_ids) ? row.technician_ids : selectedTechIds;
      const resolvedTechs = savedIds
        .map((id) => allMasterTechnicians.find((t) => t.id === id))
        .filter((t): t is NonNullable<typeof t> => Boolean(t));

      setTeamSession({
        sessionId: row?.id || null,
        sessionKey: `${operationalDate}::${activeShiftCode}`,
        technicianIds: savedIds,
        technicians: resolvedTechs,
      });

      const chosenPicTech =
        resolvedTechs.find((t) => t.id === selectedDevicePicId) ||
        (resolvedTechs.length === 1 ? resolvedTechs[0] : null);
      if (chosenPicTech) {
        setActivePic(
          {
            id: chosenPicTech.id,
            nama: chosenPicTech.nama,
            inisial: chosenPicTech.inisial,
            jabatan: chosenPicTech.jabatan,
            divisi: chosenPicTech.divisi,
          },
          activeShiftCode,
          operationalDate
        );
      }

      qc.invalidateQueries({ queryKey: ['shift_active_sessions'] });
    } catch (err) {
      setTeamError(getErrorMessage(err, 'Gagal menyimpan tim teknisi shift.'));
    } finally {
      setSavingTeam(false);
    }
  };

  const handleForceLogoutNow = async () => {
    try {
      await supabase.auth.signOut();
    } catch {
      // ignore
    }
    resetShiftSession();
    useQueryCacheStore.getState().clearAll();
    logoutCurrent();
    qc.clear();
  };

  if (!cutoffModalOpen && !needsOverlapChoice && !needsTeamPicker) {
    return null;
  }

  const modalNode = (
    <div className="fixed inset-0 z-[125] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      {/* 1. HARD CUTOFF MODAL */}
      {cutoffModalOpen && (
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#152033] border border-red-500/50 p-6 shadow-2xl space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/40 flex items-center justify-center text-red-600 dark:text-red-400 shrink-0">
              <FlaticonIcon name="clock" variant="sr" size="lg" />
            </div>
            <div>
              <StatusBadge tone="kritis" dot label="Waktu Shift Berakhir (Hard Cutoff)" />
              <h2 className="text-lg font-bold text-white mt-2">
                Batas Waktu Pengisian Shift Habis
              </h2>
              <p className="text-xs text-[#475569] dark:text-slate-400 mt-1 leading-relaxed">
                Seluruh form yang sedang dibuka telah disimpan otomatis sebagai{' '}
                <strong className="text-amber-700 dark:text-[#f59e0b]">DRAFT</strong> milik shift Anda dan sesi akan keluar secara otomatis.
              </p>
            </div>
          </div>
          <div className="flex justify-end">
            <TactileButton
              variant="danger"
              onClick={() => void handleForceLogoutNow()}
              icon="sign-out-alt"
              className="px-4 py-2 text-xs"
            >
              Keluar Sekarang
            </TactileButton>
          </div>
        </div>
      )}

      {/* 2. ZONA IRISAN 30 MENIT — PILIH SHIFT */}
      {!cutoffModalOpen && needsOverlapChoice && overlapOptions && (
        <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#152033] border border-amber-400/70 dark:border-[#f59e0b]/50 p-6 shadow-2xl space-y-5">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-700/60 pb-3.5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/70 dark:border-[#f59e0b]/50 flex items-center justify-center text-amber-700 dark:text-[#f59e0b] shrink-0">
                <FlaticonIcon name="clock" variant="sr" size="lg" />
              </div>
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-700 dark:text-[#38bdf8]">
                  Zona Irisan Pergantian Shift (30 Menit)
                </span>
                <h2 className="text-base sm:text-lg font-bold text-white mt-0.5">
                  Saat ini berada di Jam Irisan Pergantian Shift. Pilih Shift Anda:
                </h2>
              </div>
            </div>
            {forceShiftChooserOpen && (
              <button
                type="button"
                onClick={closeShiftSwitchModal}
                className="w-8 h-8 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.08] flex items-center justify-center text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
                aria-label="Tutup pilihan shift"
              >
                <FlaticonIcon name="cross-small" size="sm" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3">
            <button
              type="button"
              onClick={() =>
                selectShift(
                  overlapOptions.previous.shiftCode,
                  overlapOptions.previous.operationalDate,
                  true
                )
              }
              className="w-full text-left rounded-xl border border-amber-400/70 dark:border-[#f59e0b]/50 bg-slate-50 dark:bg-[#0f172a] hover:bg-slate-100 dark:hover:bg-[#1e293b] p-4 transition-colors cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-amber-700 dark:text-[#f59e0b] group-hover:text-amber-900 dark:group-hover:text-amber-300">
                  Lanjutkan Shift Sebelumnya
                </span>
                <div className="flex items-center gap-1.5">
                  {overlapOptions.previous.timeRangeLabel && (
                    <span className="text-[10px] font-mono text-slate-700 dark:text-slate-200 bg-slate-100/80 dark:bg-white/[0.05] px-2 py-0.5 rounded">
                      {overlapOptions.previous.timeRangeLabel}
                    </span>
                  )}
                  <StatusBadge tone="waspada" label={overlapOptions.previous.shiftName} />
                </div>
              </div>
              <p className="text-xs text-[#475569] dark:text-slate-400 mt-1">
                Tanggal Operasional:{' '}
                <strong className="font-mono text-white">
                  {overlapOptions.previous.operationalDate}
                </strong>{' '}
                · Menyelesaikan input shift sebelumnya sebelum cutoff.
              </p>
            </button>

            <button
              type="button"
              onClick={() =>
                selectShift(
                  overlapOptions.next.shiftCode,
                  overlapOptions.next.operationalDate,
                  true
                )
              }
              className="w-full text-left rounded-xl border border-sky-300 dark:border-[#38bdf8]/45 bg-slate-50 dark:bg-[#0f172a] hover:bg-slate-100 dark:hover:bg-[#1e293b] p-4 transition-colors cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-sky-700 dark:text-[#38bdf8] group-hover:text-sky-900 dark:group-hover:text-sky-300">
                  Mulai Shift Baru
                </span>
                <div className="flex items-center gap-1.5">
                  {overlapOptions.next.timeRangeLabel && (
                    <span className="text-[10px] font-mono text-slate-700 dark:text-slate-200 bg-slate-100/80 dark:bg-white/[0.05] px-2 py-0.5 rounded">
                      {overlapOptions.next.timeRangeLabel}
                    </span>
                  )}
                  <StatusBadge tone="normal" label={overlapOptions.next.shiftName} />
                </div>
              </div>
              <p className="text-xs text-[#475569] dark:text-slate-400 mt-1">
                Tanggal Operasional:{' '}
                <strong className="font-mono text-white">
                  {overlapOptions.next.operationalDate}
                </strong>{' '}
                · Membuka sesi baru untuk tim jaga shift berikutnya.
              </p>
            </button>
          </div>
        </div>
      )}

      {/* 3. PILIH TEKNISI BERJAGA (SHIFT_ACTIVE_SESSIONS) */}
      {!cutoffModalOpen && !needsOverlapChoice && needsTeamPicker && (
        <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#152033] border border-amber-400/70 dark:border-[#f59e0b]/50 p-6 shadow-2xl space-y-4">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-700/60 pb-3.5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-[#38bdf8]/15 border border-sky-300 dark:border-[#38bdf8]/45 flex items-center justify-center text-sky-700 dark:text-[#38bdf8] shrink-0">
                <FlaticonIcon name="users" variant="sr" size="lg" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone="gold" label={activeRule?.shift_name || activeShiftCode || 'Shift'} />
                  <span className="font-mono text-xs text-[#475569] dark:text-slate-400 tabular-nums">
                    {operationalDate}
                  </span>
                </div>
                <h2 className="text-base sm:text-lg font-bold text-white mt-1">
                  Pilih Teknisi Berjaga
                </h2>
                <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
                  Pilih minimal 1 teknisi{isAdminBypassSlot ? '' : `, maksimal ${maxSlots} slot`}. Pilihan ini tersinkron otomatis ke seluruh HP operasional shift ini.
                </p>
              </div>
            </div>

            {teamModalOpen && activeTechnicianIds.length > 0 && (
              <button
                type="button"
                onClick={closeTeamModal}
                className="w-8 h-8 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.08] flex items-center justify-center text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
                aria-label="Tutup"
              >
                <FlaticonIcon name="cross-small" size="sm" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="relative flex-1">
              <FlaticonIcon
                name="search"
                size="sm"
                className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5 pointer-events-none"
              />
              <input
                type="text"
                value={searchTech}
                onChange={(e) => setSearchTech(e.target.value)}
                placeholder="Cari nama atau divisi teknisi..."
                className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
              />
            </div>
            <span className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 text-xs font-mono tabular-nums text-amber-700 dark:text-[#f59e0b]">
              {selectedTechIds.length}/{isAdminBypassSlot ? '∞' : maxSlots}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1 lenis-scroller">
            {filteredTechs.length === 0 ? (
              <p className="col-span-full text-xs text-[#475569] dark:text-slate-400 py-4 text-center">
                Belum ada teknisi aktif di Master Teknisi.
              </p>
            ) : (
              filteredTechs.map((tech) => {
                const checked = selectedTechIds.includes(tech.id);
                return (
                  <button
                    key={tech.id}
                    type="button"
                    onClick={() => toggleTechId(tech.id)}
                    className={`p-3 rounded-xl border text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      checked
                        ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/70 dark:border-[#f59e0b]/50 text-amber-950 dark:text-white'
                        : 'bg-slate-50 dark:bg-[#0f172a] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate">{tech.nama}</p>
                      <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate">
                        {tech.jabatan} · {tech.divisi}
                      </p>
                    </div>
                    <FlaticonIcon
                      name={checked ? 'check-circle' : 'circle'}
                      variant={checked ? 'sr' : 'rr'}
                      size="md"
                      className={checked ? 'text-amber-700 dark:text-[#f59e0b] shrink-0' : 'text-slate-500 dark:text-slate-400 shrink-0'}
                    />
                  </button>
                );
              })
            )}
          </div>

          {teamError && (
            <div className="rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/35 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {teamError}
            </div>
          )}

          {selectedTechIds.length > 0 && (
            <div className="rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 p-3 space-y-1.5">
              <p className="text-[11px] font-semibold text-[#475569] dark:text-slate-300">
                PIC Aktif di Perangkat Ini (Opsional):
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedTechIds
                  .map((tid) => allMasterTechnicians.find((t) => t.id === tid))
                  .filter((t): t is NonNullable<typeof t> => Boolean(t))
                  .map((tech) => {
                    const isPic = selectedDevicePicId === tech.id;
                    return (
                      <button
                        key={tech.id}
                        type="button"
                        onClick={() =>
                          setSelectedDevicePicId((cur) => (cur === tech.id ? '' : tech.id))
                        }
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1 transition-colors ${
                          isPic
                            ? 'bg-amber-500 border-amber-500 text-[#0f172a]'
                            : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-amber-400'
                        }`}
                      >
                        <FlaticonIcon name={isPic ? 'user-check' : 'user'} size="xs" />
                        <span>{tech.nama}</span>
                      </button>
                    );
                  })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700/60">
            {teamModalOpen && activeTechnicianIds.length > 0 && (
              <TactileButton
                variant="secondary"
                onClick={closeTeamModal}
                className="px-4 py-2 text-xs"
              >
                Batal
              </TactileButton>
            )}
            <TactileButton
              variant="gold"
              disabled={savingTeam || selectedTechIds.length === 0}
              onClick={() => void handleSaveTeam()}
              icon="check-circle"
              iconVariant="sr"
              className="px-5 py-2 text-xs font-bold"
            >
              {savingTeam ? 'Menyimpan Tim...' : 'Simpan & Mulai Shift'}
            </TactileButton>
          </div>
        </div>
      )}
    </div>
  );

  if (typeof document === 'undefined') return modalNode;
  return createPortal(modalNode, document.body);
};
