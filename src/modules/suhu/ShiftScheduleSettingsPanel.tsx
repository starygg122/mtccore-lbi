import React, { useState, useMemo } from 'react';
import {
  computeDeadlineTime,
  DEFAULT_SHIFT_SCHEDULES,
  ModuleFillWindow,
  ModuleWindowKey,
  ModuleWindowsMap,
  ShiftSchedule,
  useSaveConnectedShiftModules,
  useSaveExtendOverride,
  useSaveShiftSchedule,
  useShiftExtendOverrides,
} from '../../hooks/useMonitoringQueries';
import { useTabStore } from '../../stores/useTabStore';
import { FlaticonIcon, type FlaticonName } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SearchableSelect } from '../../components/ui/SearchableSelect';

interface ShiftScheduleSettingsPanelProps {
  schedules: ShiftSchedule[];
  defaultDate: string;
}

const CONNECTED_MODULE_OPTIONS: Array<{
  key: ModuleWindowKey;
  label: string;
  detail: string;
  hint?: string;
  icon: FlaticonName;
}> = [
  {
    key: 'wo',
    label: 'Pengisian Work Order (WO)',
    detail: 'Penentuan shift aktif pembuatan, timer pengerjaan & laporan kerusakan',
    icon: 'wrench-simple',
  },
  {
    key: 'activity',
    label: 'Pengisian Activity (Logbook Shift)',
    detail: 'Pengelompokan log aktivitas harian & serah terima antar shift (ST-0001)',
    icon: 'memo-pad',
  },
  {
    key: 'pm',
    label: 'Preventive Maintenance (PM)',
    detail: 'Pencatatan shift pelaksanaan checksheet & riwayat PM bulanan (PMH-0001)',
    icon: 'calendar-check',
  },
  {
    key: 'suhu',
    label: 'Monitoring Suhu & Energi',
    detail: 'Shift 1 & 2 = 22 titik (18 suhu + 4 energi rutin) • Shift 3 = 48 titik (+26 energi full)',
    hint: 'Contoh Shift 3 (23:00 - 07:00): jendela pengisian suhu bisa diatur khusus akhir shift (mis. 05:00 - 07:00)',
    icon: 'thermometer-half',
  },
];

export const ShiftScheduleSettingsPanel: React.FC<ShiftScheduleSettingsPanelProps> = ({
  schedules,
  defaultDate,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const saveShift = useSaveShiftSchedule();
  const saveConnected = useSaveConnectedShiftModules();
  const saveOverride = useSaveExtendOverride();
  const { data: overrides = [] } = useShiftExtendOverrides();

  const [editedByShift, setEditedByShift] = useState<Record<number, Partial<ShiftSchedule>>>({});
  const [savingShift, setSavingShift] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Form Extend Override Harian
  const [ovrDate, setOvrDate] = useState(defaultDate);
  const [ovrShift, setOvrShift] = useState(1);
  const [ovrMinutes, setOvrMinutes] = useState(30);
  const [ovrReason, setOvrReason] = useState('');

  const drafts = useMemo(() => {
    const base = schedules.length > 0 ? schedules : DEFAULT_SHIFT_SCHEDULES;
    return base.map((item) => {
      const patch = editedByShift[item.shift];
      return {
        ...item,
        ...(patch || {}),
        module_windows: patch?.module_windows || item.module_windows,
      };
    });
  }, [schedules, editedByShift]);

  const todayOverrideMap = useMemo(() => {
    const map: Record<number, number> = {};
    overrides
      .filter((ov) => ov.tanggal === defaultDate)
      .forEach((ov) => {
        map[ov.shift] = ov.extend_menit;
      });
    return map;
  }, [overrides, defaultDate]);

  const updateDraft = (shiftNo: number, patch: Partial<ShiftSchedule>) => {
    setEditedByShift((prev) => ({
      ...prev,
      [shiftNo]: { ...(prev[shiftNo] || {}), ...patch },
    }));
  };

  const updateModuleEnabledGlobally = (modKey: ModuleWindowKey, enabled: boolean) => {
    setEditedByShift((prev) => {
      const next = { ...prev };
      drafts.forEach((sc) => {
        const curWin: ModuleWindowsMap = {
          ...sc.module_windows,
          [modKey]: {
            ...sc.module_windows[modKey],
            enabled,
          },
        };
        next[sc.shift] = {
          ...(next[sc.shift] || {}),
          module_windows: curWin,
          connected_modules: {
            ...sc.connected_modules,
            [modKey]: enabled,
          },
        };
      });
      return next;
    });
  };

  const updateModuleShiftWindow = (
    shiftNo: number,
    modKey: ModuleWindowKey,
    patch: Partial<ModuleFillWindow>
  ) => {
    const target = drafts.find((d) => d.shift === shiftNo);
    if (!target) return;
    const nextWindows: ModuleWindowsMap = {
      ...target.module_windows,
      [modKey]: {
        ...target.module_windows[modKey],
        ...patch,
      },
    };
    updateDraft(shiftNo, {
      module_windows: nextWindows,
      connected_modules: {
        ...target.connected_modules,
        [modKey]: nextWindows[modKey].enabled,
      },
    });
  };

  const applyPreset152307 = () => {
    setEditedByShift((prev) => ({
      ...prev,
      1: { ...(prev[1] || {}), start_time: '07:00', end_time: '15:00' },
      2: { ...(prev[2] || {}), start_time: '15:00', end_time: '23:00' },
      3: { ...(prev[3] || {}), start_time: '23:00', end_time: '07:00' },
    }));
    setFeedback(
      'Preset jam selesai 15:00, 23:00, 07:00 dimuat. Klik "Simpan" pada tiap kartu shift untuk menerapkan.'
    );
  };

  const handleSaveShift = async (sc: ShiftSchedule) => {
    setSavingShift(sc.shift);
    setFeedback(null);
    const calculatedDeadline = computeDeadlineTime(sc.end_time, sc.edit_window_minutes, 0);
    try {
      await saveShift.mutateAsync({
        ...sc,
        deadline_time: calculatedDeadline,
        updated_by: currentUser?.id,
      });
      setEditedByShift((prev) => {
        const next = { ...prev };
        delete next[sc.shift];
        return next;
      });
      setFeedback(
        `${sc.label} berhasil disimpan (${sc.start_time} - ${sc.end_time}, Deadline otomatis ${calculatedDeadline}).`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan jadwal shift.';
      alert('Gagal menyimpan shift: ' + msg);
    } finally {
      setSavingShift(null);
    }
  };

  const handleSaveModuleWindows = async () => {
    setFeedback(null);
    try {
      await saveConnected.mutateAsync({
        shifts: drafts.map((d) => ({
          shift: d.shift,
          start_time: d.start_time,
          end_time: d.end_time,
          module_windows: d.module_windows,
        })),
        updated_by: currentUser?.id,
      });
      setEditedByShift((prev) => {
        const next = { ...prev };
        Object.keys(next).forEach((k) => {
          const num = Number(k);
          if (next[num]) {
            const rest = { ...next[num] };
            delete rest.module_windows;
            delete rest.connected_modules;
            next[num] = rest;
          }
        });
        return next;
      });
      setFeedback('Checklist modul & jendela waktu pengisian per Shift berhasil disimpan.');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan jendela modul.';
      alert('Gagal menyimpan modul terhubung: ' + msg);
    }
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    if (ovrReason.trim().length < 5) {
      alert('Isi alasan extend minimal 5 karakter.');
      return;
    }
    try {
      await saveOverride.mutateAsync({
        tanggal: ovrDate,
        shift: ovrShift,
        extend_menit: ovrMinutes,
        alasan: ovrReason.trim(),
        created_by: currentUser.id,
        created_by_name: currentUser.full_name,
      });
      setOvrReason('');
      setFeedback(`Extend ${ovrMinutes} menit untuk Shift ${ovrShift} (${ovrDate}) tersimpan.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan extend override.';
      alert('Gagal menyimpan extend: ' + msg);
    }
  };

  return (
    <div className="@container w-full space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <StatusBadge tone="gold" label="Database Global • Admin & Super Admin" icon="clock" />
          </div>
          <h2 className="text-xl font-bold text-[#0f172a] dark:text-[#f8fafc]">
            Atur Shift MTC &amp; Jendela Pengisian per Modul
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400">
            Berlaku global (berdasarkan jam server WIB). Rumus otomatis:{' '}
            <strong className="text-amber-800 dark:text-amber-300">
              Deadline Isi = Jam Selesai + Waktu Edit (menit) + Extend Waktu
            </strong>
            .
          </p>
        </div>

        <TactileButton
          variant="obsidian"
          icon="refresh"
          iconSize="sm"
          onClick={applyPreset152307}
          className="px-3.5 py-2 text-xs shrink-0"
        >
          Terapkan Preset 15 / 23 / 07
        </TactileButton>
      </div>

      {feedback && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/35 text-xs text-emerald-700 dark:text-emerald-300 font-medium flex items-center gap-2">
          <FlaticonIcon name="check-circle" variant="sr" size="md" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Grid Kartu Shift (Auto-Adjust via CSS @container) */}
      <div className="grid grid-cols-1 @xl:grid-cols-2 @3xl:grid-cols-3 gap-4">
        {drafts.map((sc) => {
          const todayExt = todayOverrideMap[sc.shift] || 0;
          const baseDeadline = computeDeadlineTime(sc.end_time, sc.edit_window_minutes, 0);
          const effectiveDeadline = computeDeadlineTime(
            sc.end_time,
            sc.edit_window_minutes,
            todayExt
          );

          return (
            <div
              key={sc.shift}
              className="bg-white dark:bg-[#152033] p-5 rounded-2xl border border-slate-200 dark:border-slate-700/60 shadow-[var(--shadow-luxury-card)] space-y-3.5 flex flex-col justify-between"
            >
              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40 shrink-0">
                    SHIFT {sc.shift}
                  </span>
                  <span className="text-[11px] font-mono text-[#475569] dark:text-slate-400">
                    {sc.start_time} - {sc.end_time}
                  </span>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                    Label Shift
                  </label>
                  <input
                    type="text"
                    value={sc.label}
                    onChange={(e) => updateDraft(sc.shift, { label: e.target.value })}
                    className="luxury-input w-full p-2 rounded-xl text-xs font-semibold"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Jam Mulai
                    </label>
                    <input
                      type="time"
                      value={sc.start_time}
                      onChange={(e) => updateDraft(sc.shift, { start_time: e.target.value })}
                      className="luxury-input w-full p-2 rounded-xl text-xs font-semibold font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Jam Selesai
                    </label>
                    <input
                      type="time"
                      value={sc.end_time}
                      onChange={(e) => updateDraft(sc.shift, { end_time: e.target.value })}
                      className="luxury-input w-full p-2 rounded-xl text-xs font-semibold font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 items-start">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Waktu Edit (Mnt)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={240}
                      value={sc.edit_window_minutes}
                      onChange={(e) =>
                        updateDraft(sc.shift, { edit_window_minutes: Number(e.target.value) })
                      }
                      className="luxury-input w-full p-2 rounded-xl text-xs font-semibold"
                    />
                  </div>

                  {/* Read-Only Auto-Calculated Deadline Isi */}
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 flex items-center gap-1 mb-1">
                      Deadline Isi
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 font-bold">
                        AUTO
                      </span>
                    </label>
                    <div className="w-full px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-amber-400/60 dark:border-[#f59e0b]/40 text-xs font-extrabold font-mono text-amber-800 dark:text-amber-300 flex items-center justify-between">
                      <span>{effectiveDeadline}</span>
                      <FlaticonIcon name="lock" size="xs" className="text-amber-700 dark:text-[#D4AF37]/70" />
                    </div>
                  </div>
                </div>

                <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug bg-slate-100/70 dark:bg-[#1e293b]/70 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700/60">
                  {sc.end_time} + {sc.edit_window_minutes} mnt edit
                  {todayExt > 0
                    ? ` + ${todayExt} mnt extend hari ini = ${effectiveDeadline}`
                    : ` = ${baseDeadline}`}
                </p>
              </div>

              <TactileButton
                variant="gold"
                icon="disk"
                iconVariant="sr"
                iconSize="sm"
                disabled={savingShift === sc.shift}
                onClick={() => handleSaveShift(sc)}
                className="w-full py-2.5 text-xs font-bold"
              >
                {savingShift === sc.shift ? 'Menyimpan...' : `Simpan Shift ${sc.shift}`}
              </TactileButton>
            </div>
          );
        })}
      </div>

      {/* Checklist Modul Terhubung & Pengaturan Jendela Pengisian Spesifik per Shift & Modul */}
      <div className="bg-white dark:bg-[#152033] p-5 rounded-2xl border border-slate-200 dark:border-slate-700/60 shadow-[var(--shadow-luxury-card)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-2">
              <FlaticonIcon
                name="clipboard-list-check"
                variant="sr"
                size="md"
                className="text-amber-700 dark:text-amber-300"
              />
              Modul Terhubung &amp; Jendela Jam Pengisian per Shift
            </h3>
            <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
              Centang modul aktif dan tentukan <strong>Jam Mulai Isi</strong> &amp;{' '}
              <strong>Jam Selesai Isi</strong> secara spesifik untuk tiap shift (berlaku dengan jam
              server WIB).
            </p>
          </div>

          <TactileButton
            variant="gold"
            icon="disk"
            iconVariant="sr"
            iconSize="sm"
            disabled={saveConnected.isPending}
            onClick={handleSaveModuleWindows}
            className="px-4 py-2 text-xs font-bold shrink-0"
          >
            {saveConnected.isPending ? 'Menyimpan...' : 'Simpan Jendela Modul'}
          </TactileButton>
        </div>

        <div className="grid grid-cols-1 @2xl:grid-cols-2 gap-4">
          {CONNECTED_MODULE_OPTIONS.map((mod) => {
            const anyEnabled = drafts.some((d) => d.module_windows?.[mod.key]?.enabled !== false);

            return (
              <div
                key={mod.key}
                className={`p-4 rounded-2xl border transition-colors space-y-3 ${
                  anyEnabled
                    ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40'
                    : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 opacity-75'
                }`}
              >
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={anyEnabled}
                    onChange={(e) => updateModuleEnabledGlobally(mod.key, e.target.checked)}
                    className="mt-1 accent-amber-600 dark:accent-[#f59e0b] w-4 h-4 shrink-0 cursor-pointer"
                  />
                  <span className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0 mt-0.5">
                    <FlaticonIcon name={mod.icon} variant={anyEnabled ? 'sr' : 'rr'} size="sm" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-xs font-bold text-[#0f172a] dark:text-[#f8fafc]">{mod.label}</span>
                      <StatusBadge
                        tone={anyEnabled ? 'normal' : 'neutral'}
                        label={anyEnabled ? 'Aktif' : 'Nonaktif'}
                      />
                    </div>
                    <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-0.5 leading-snug">{mod.detail}</p>
                    {mod.hint && (
                      <p className="text-[10px] text-amber-800 dark:text-[#E8C670]/90 mt-1 leading-snug">{mod.hint}</p>
                    )}
                  </div>
                </label>

                {/* Jendela Jam Isi Spesifik per Shift untuk Modul Ini */}
                {anyEnabled && (
                  <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-700/60">
                    {drafts.map((sc) => {
                      const win = sc.module_windows?.[mod.key] || {
                        enabled: true,
                        fill_start: sc.start_time,
                        fill_end: sc.end_time,
                      };
                      const todayExt = todayOverrideMap[sc.shift] || 0;
                      const extEndLabel =
                        todayExt > 0 ? computeDeadlineTime(win.fill_end, 0, todayExt) : null;

                      return (
                        <div
                          key={`${mod.key}-s${sc.shift}`}
                          className="grid grid-cols-12 items-center gap-2 bg-slate-50/90 dark:bg-[#0b1220]/90 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700/60"
                        >
                          <label className="col-span-4 flex items-center gap-1.5 text-[11px] font-semibold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={win.enabled}
                              onChange={(e) =>
                                updateModuleShiftWindow(sc.shift, mod.key, {
                                  enabled: e.target.checked,
                                })
                              }
                              className="accent-amber-600 dark:accent-[#f59e0b] cursor-pointer"
                            />
                            <span>Shift {sc.shift}</span>
                          </label>

                          <div className="col-span-8 flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
                            <input
                              type="time"
                              disabled={!win.enabled}
                              value={win.fill_start}
                              onChange={(e) =>
                                updateModuleShiftWindow(sc.shift, mod.key, {
                                  fill_start: e.target.value,
                                })
                              }
                              aria-label={`Jam Mulai Isi ${mod.label} Shift ${sc.shift}`}
                              className="luxury-input flex-1 min-w-[92px] px-2 py-1 rounded-lg text-[11px] font-mono font-semibold"
                            />
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 font-bold">-</span>
                            <input
                              type="time"
                              disabled={!win.enabled}
                              value={win.fill_end}
                              onChange={(e) =>
                                updateModuleShiftWindow(sc.shift, mod.key, {
                                  fill_end: e.target.value,
                                })
                              }
                              aria-label={`Jam Selesai Isi ${mod.label} Shift ${sc.shift}`}
                              className="luxury-input flex-1 min-w-[92px] px-2 py-1 rounded-lg text-[11px] font-mono font-semibold"
                            />
                            {extEndLabel && win.enabled && (
                              <span
                                title={`Extend aktif hari ini +${todayExt} mnt`}
                                className="text-[10px] font-mono text-emerald-700 dark:text-emerald-300 shrink-0"
                              >
                                → {extEndLabel}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Extend Override Harian */}
      <div className="bg-white dark:bg-[#152033] p-5 rounded-2xl border border-slate-200 dark:border-slate-700/60 shadow-[var(--shadow-luxury-card)] space-y-4">
        <div>
          <h3 className="text-sm font-bold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-2">
            <FlaticonIcon name="clock" variant="sr" size="md" className="text-amber-700 dark:text-amber-300" />
            Extend Waktu Harian (Extend_Override)
          </h3>
          <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
            Tambahan menit otomatis memperpanjang batas pengisian &amp; rumus Deadline Isi pada
            tanggal dan shift terpilih.
          </p>
        </div>

        <form
          onSubmit={handleSaveOverride}
          className="grid grid-cols-1 @md:grid-cols-2 @2xl:grid-cols-12 gap-3 items-end"
        >
          <div className="@2xl:col-span-3">
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Tanggal</label>
            <input
              type="date"
              required
              value={ovrDate}
              onChange={(e) => setOvrDate(e.target.value)}
              className="luxury-input w-full p-2 rounded-xl text-xs font-semibold"
            />
          </div>
          <div className="@2xl:col-span-2">
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Shift</label>
            <SearchableSelect
              value={ovrShift}
              onChange={(val) => setOvrShift(Number(val))}
              className="luxury-input w-full p-2 rounded-xl text-xs font-semibold"
            >
              <option value={1}>Shift 1</option>
              <option value={2}>Shift 2</option>
              <option value={3}>Shift 3</option>
            </SearchableSelect>
          </div>
          <div className="@2xl:col-span-2">
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Extend (Mnt)
            </label>
            <input
              type="number"
              min={0}
              max={240}
              required
              value={ovrMinutes}
              onChange={(e) => setOvrMinutes(Number(e.target.value))}
              className="luxury-input w-full p-2 rounded-xl text-xs font-bold text-amber-800 dark:text-amber-300"
            />
          </div>
          <div className="@md:col-span-2 @2xl:col-span-3">
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Alasan Extend
            </label>
            <input
              type="text"
              required
              value={ovrReason}
              onChange={(e) => setOvrReason(e.target.value)}
              placeholder="Mis. perbaikan mendadak / lembur..."
              className="luxury-input w-full p-2 rounded-xl text-xs"
            />
          </div>
          <div className="@md:col-span-2 @2xl:col-span-2">
            <TactileButton
              type="submit"
              variant="obsidian"
              icon="plus"
              iconSize="sm"
              disabled={saveOverride.isPending}
              className="w-full py-2.5 text-xs font-bold whitespace-nowrap"
            >
              {saveOverride.isPending ? 'Simpan...' : 'Simpan Extend'}
            </TactileButton>
          </div>
        </form>

        {overrides.length > 0 && (
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-700/60 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100 dark:bg-[#1e293b] text-[#475569] dark:text-slate-400 uppercase border-b border-slate-200 dark:border-slate-700/60">
                <tr>
                  <th className="py-2.5 px-3">Tanggal</th>
                  <th className="py-2.5 px-3">Shift</th>
                  <th className="py-2.5 px-3">Tambahan</th>
                  <th className="py-2.5 px-3">Alasan</th>
                  <th className="py-2.5 px-3">Oleh</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                {overrides.map((ov) => (
                  <tr key={ov.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.02]">
                    <td className="py-2 px-3 font-mono text-[#0f172a] dark:text-[#f8fafc]">{ov.tanggal}</td>
                    <td className="py-2 px-3 font-semibold text-amber-800 dark:text-amber-300">Shift {ov.shift}</td>
                    <td className="py-2 px-3 font-bold text-emerald-700 dark:text-emerald-300">+{ov.extend_menit} mnt</td>
                    <td className="py-2 px-3 text-slate-700 dark:text-slate-200">{ov.alasan}</td>
                    <td className="py-2 px-3 text-[#475569] dark:text-slate-400">{ov.created_by_name || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
