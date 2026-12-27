import React, { useMemo, useState } from 'react';
import {
  computeDeadlineTime,
  ModuleWindowKey,
  ModuleWindowsMap,
  ShiftSchedule,
  useSaveConnectedShiftModules,
  useShiftSchedules,
} from '../../hooks/useMonitoringQueries';
import { useSaveShiftRuleConfig, useShiftRulesConfig } from '../../hooks/useShiftSecurityQueries';
import { useServerTime } from '../../hooks/useServerTime';
import { ShiftCode, ShiftRuleConfig } from '../../store/useShiftSessionStore';
import { useTabStore } from '../../stores/useTabStore';
import { isAdminOrSuper } from '../../lib/rbac';
import { getErrorMessage } from '../../lib/supabase';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';

const MODULE_META: Array<{
  key: ModuleWindowKey;
  label: string;
  subtitle: string;
  icon: string;
}> = [
  {
    key: 'wo',
    label: 'Work Order (WO)',
    subtitle: 'Input, eksekusi & closing tiket WO per shift',
    icon: 'wrench',
  },
  {
    key: 'pm',
    label: 'Preventive Maintenance (PM)',
    subtitle: 'Pengisian checklist PM mesin & utilitas',
    icon: 'calendar-check',
  },
  {
    key: 'activity',
    label: 'Activity (Logbook Shift)',
    subtitle: 'Logbook FR.PMT.43-00 & serah terima shift',
    icon: 'notebook',
  },
  {
    key: 'suhu',
    label: 'Monitoring Suhu (& Energi)',
    subtitle: 'Input titik monitoring suhu ruangan & energi',
    icon: 'thermometer-half',
  },
];

function toMinutes(hhmm: string): number {
  const [h, m] = String(hhmm || '00:00')
    .slice(0, 5)
    .split(':')
    .map((n) => Number(n) || 0);
  return h * 60 + m;
}

function calcOverlapMinutes(nextStart: string, prevEnd: string): number {
  const s = toMinutes(nextStart);
  const e = toMinutes(prevEnd);
  let diff = e - s;
  if (diff < -720) diff += 1440;
  if (diff > 720) diff -= 1440;
  return diff;
}

function createEmptyRuleDrafts(rules: ShiftRuleConfig[]): Record<ShiftCode, ShiftRuleConfig> {
  const byCode = new Map(rules.map((r) => [r.shift_code, r]));
  const pick = (code: ShiftCode, fallbackName: string, ws: string, we: string): ShiftRuleConfig => {
    const r = byCode.get(code);
    return {
      shift_code: code,
      shift_name: r?.shift_name || fallbackName,
      work_start: String(r?.work_start || ws).slice(0, 5),
      work_end: String(r?.work_end || we).slice(0, 5),
      input_start: String(r?.input_start || r?.work_start || ws).slice(0, 5),
      input_end: String(r?.input_end || r?.work_end || we).slice(0, 5),
      extend_minutes: Number(r?.extend_minutes ?? 30),
      max_technician_slots: Number(r?.max_technician_slots ?? 5),
    };
  };
  return {
    SHIFT_1: pick('SHIFT_1', 'Shift 1 (Pagi)', '07:00', '15:30'),
    SHIFT_2: pick('SHIFT_2', 'Shift 2 (Sore)', '15:00', '23:30'),
    SHIFT_3: pick('SHIFT_3', 'Shift 3 (Malam)', '23:00', '07:30'),
  };
}

function buildModuleWindowsDrafts(
  schedules: ShiftSchedule[]
): Record<number, { start_time: string; end_time: string; module_windows: ModuleWindowsMap }> {
  const map: Record<
    number,
    { start_time: string; end_time: string; module_windows: ModuleWindowsMap }
  > = {};
  for (const s of schedules) {
    map[s.shift] = {
      start_time: String(s.start_time).slice(0, 5),
      end_time: String(s.end_time).slice(0, 5),
      module_windows: {
        wo: { ...s.module_windows.wo, extend_minutes: s.module_windows.wo.extend_minutes ?? 0 },
        pm: { ...s.module_windows.pm, extend_minutes: s.module_windows.pm.extend_minutes ?? 0 },
        activity: {
          ...s.module_windows.activity,
          extend_minutes: s.module_windows.activity.extend_minutes ?? 0,
        },
        suhu: {
          ...s.module_windows.suhu,
          extend_minutes: s.module_windows.suhu.extend_minutes ?? s.edit_window_minutes ?? 15,
        },
      },
    };
  }
  return map;
}

export const JamOperasionalPanel: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const canEdit = isAdminOrSuper(currentUser?.role);
  const { wibDate, wibTimeFull, isSynced } = useServerTime(1000);

  // Section 1 data & mutation (overlay edits above synced server rules)
  const { data: rules = [], isLoading: loadingRules } = useShiftRulesConfig();
  const saveShiftRule = useSaveShiftRuleConfig();
  const [shiftDraftOverride, setShiftDraftOverride] = useState<Record<
    ShiftCode,
    ShiftRuleConfig
  > | null>(null);
  const [savingSec1, setSavingSec1] = useState(false);
  const [sec1Msg, setSec1Msg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Section 2 data & mutation (overlay edits above synced schedules)
  const { data: schedules = [], isLoading: loadingSchedules } = useShiftSchedules();
  const saveModulesMut = useSaveConnectedShiftModules();
  const [moduleDraftOverride, setModuleDraftOverride] = useState<Record<
    number,
    { start_time: string; end_time: string; module_windows: ModuleWindowsMap }
  > | null>(null);
  const [savingSec2, setSavingSec2] = useState(false);
  const [sec2Msg, setSec2Msg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const baseShiftDrafts = useMemo(() => createEmptyRuleDrafts(rules), [rules]);
  const shiftDrafts = shiftDraftOverride ?? baseShiftDrafts;

  const baseModuleDrafts = useMemo(() => buildModuleWindowsDrafts(schedules), [schedules]);
  const moduleDrafts = moduleDraftOverride ?? baseModuleDrafts;

  const overlapInfo = useMemo(() => {
    const s1 = shiftDrafts.SHIFT_1;
    const s2 = shiftDrafts.SHIFT_2;
    const s3 = shiftDrafts.SHIFT_3;
    return {
      SHIFT_1: {
        label: `Irisan S1 → S2`,
        range: `${s2.work_start} - ${s1.work_end} WIB`,
        minutes: calcOverlapMinutes(s2.work_start, s1.work_end),
      },
      SHIFT_2: {
        label: `Irisan S2 → S3`,
        range: `${s3.work_start} - ${s2.work_end} WIB`,
        minutes: calcOverlapMinutes(s3.work_start, s2.work_end),
      },
      SHIFT_3: {
        label: `Irisan S3 → S1`,
        range: `${s1.work_start} - ${s3.work_end} WIB`,
        minutes: calcOverlapMinutes(s1.work_start, s3.work_end),
      },
    } as Record<ShiftCode, { label: string; range: string; minutes: number }>;
  }, [shiftDrafts]);

  if (!canEdit) {
    return (
      <div className="w-full px-3 sm:px-5 lg:px-6 py-4">
        <div className="rounded-2xl bg-white dark:bg-[#152033] border border-red-500/35 p-6 text-xs text-red-700 dark:text-red-300">
          Akses terbatas. Pengaturan Jam Operasional Shift &amp; Pengisian Menu hanya tersedia untuk Admin / Super Admin.
        </div>
      </div>
    );
  }

  const updateShiftField = <K extends keyof ShiftRuleConfig>(
    code: ShiftCode,
    field: K,
    value: ShiftRuleConfig[K]
  ) => {
    setShiftDraftOverride((prev) => {
      const base = prev ?? baseShiftDrafts;
      return {
        ...base,
        [code]: {
          ...base[code],
          [field]: value,
        },
      };
    });
    setSec1Msg(null);
  };

  const handleSaveSection1 = async () => {
    setSec1Msg(null);
    setSavingSec1(true);
    try {
      const codes: ShiftCode[] = ['SHIFT_1', 'SHIFT_2', 'SHIFT_3'];
      for (const code of codes) {
        const d = shiftDrafts[code];
        const ws = String(d.work_start || '').slice(0, 5);
        const we = String(d.work_end || '').slice(0, 5);
        if (!/^\d{2}:\d{2}$/.test(ws) || !/^\d{2}:\d{2}$/.test(we)) {
          throw new Error(`Format jam kerja pada ${d.shift_name} harus HH:MM.`);
        }
        await saveShiftRule.mutateAsync({
          shift_code: code,
          shift_name: (d.shift_name || code).trim(),
          work_start: ws,
          work_end: we,
          input_start: ws,
          input_end: we,
          extend_minutes: Math.max(0, Number(d.extend_minutes) || 0),
          max_technician_slots: Math.max(1, Math.min(20, Number(d.max_technician_slots) || 5)),
          updated_by_auth_id: currentUser?.auth_user_id || null,
        });
      }
      setShiftDraftOverride(null);
      setSec1Msg({
        type: 'ok',
        text: 'Jam Shift (Shift 1–3) & acuan zona irisan berhasil disimpan ke server.',
      });
    } catch (err) {
      setSec1Msg({ type: 'err', text: getErrorMessage(err) });
    } finally {
      setSavingSec1(false);
    }
  };

  const updateModuleCell = (
    shiftNo: number,
    modKey: ModuleWindowKey,
    patch: Partial<ModuleWindowsMap[ModuleWindowKey]>
  ) => {
    setModuleDraftOverride((prev) => {
      const base = prev ?? baseModuleDrafts;
      const cur = base[shiftNo];
      if (!cur) return base;
      return {
        ...base,
        [shiftNo]: {
          ...cur,
          module_windows: {
            ...cur.module_windows,
            [modKey]: {
              ...cur.module_windows[modKey],
              ...patch,
            },
          },
        },
      };
    });
    setSec2Msg(null);
  };

  const handleSyncShiftToModuleRow = (shiftNo: number) => {
    const code = `SHIFT_${shiftNo}` as ShiftCode;
    const rule = shiftDrafts[code];
    if (!rule) return;
    setModuleDraftOverride((prev) => {
      const base = prev ?? baseModuleDrafts;
      const cur = base[shiftNo];
      if (!cur) return base;
      const nextWins = { ...cur.module_windows };
      (['wo', 'pm', 'activity', 'suhu'] as ModuleWindowKey[]).forEach((k) => {
        nextWins[k] = {
          ...nextWins[k],
          fill_start: rule.work_start,
          fill_end: rule.work_end,
        };
      });
      return {
        ...base,
        [shiftNo]: {
          ...cur,
          start_time: rule.work_start,
          end_time: rule.work_end,
          module_windows: nextWins,
        },
      };
    });
    setSec2Msg(null);
  };

  const handleSaveSection2 = async () => {
    setSec2Msg(null);
    setSavingSec2(true);
    try {
      const shiftRows = [1, 2, 3].map((shiftNo) => {
        const draft = moduleDrafts[shiftNo];
        const fallbackRule = shiftDrafts[`SHIFT_${shiftNo}` as ShiftCode];
        if (!draft) {
          throw new Error(`Data jadwal Shift ${shiftNo} belum dimuat.`);
        }
        return {
          shift: shiftNo,
          start_time: draft.start_time || fallbackRule.work_start,
          end_time: draft.end_time || fallbackRule.work_end,
          module_windows: draft.module_windows,
        };
      });

      await saveModulesMut.mutateAsync({
        shifts: shiftRows,
        updated_by: currentUser?.id,
      });

      setModuleDraftOverride(null);
      setSec2Msg({
        type: 'ok',
        text: 'Jam Pengisian Menu (WO, PM, Activity, Monitoring Suhu) & extend berhasil disimpan.',
      });
    } catch (err) {
      setSec2Msg({ type: 'err', text: getErrorMessage(err) });
    } finally {
      setSavingSec2(false);
    }
  };

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 space-y-5 pb-16">
      {/* Compact Header Bar */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-2">
            <FlaticonIcon name="clock" size="md" className="text-amber-700 dark:text-amber-300" />
            Jam Operasional Shift &amp; Pengisian Menu
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
            Atur jam shift utama (acuan zona irisan 30 menit) dan jendela pengisian khusus 4 modul operasional dalam 1 halaman ringkas.
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-xl bg-[#f8fafc] dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 px-3 py-2 text-xs">
          <StatusBadge tone={isSynced ? 'normal' : 'waspada'} label={isSynced ? 'Server WIB' : 'Sync'} />
          <span className="font-mono text-slate-700 dark:text-slate-200 tabular-nums">{wibDate}</span>
          <span className="font-mono font-bold text-amber-800 dark:text-amber-300 tabular-nums">{wibTimeFull}</span>
        </div>
      </div>

      {/* SECTION 1: JAM SHIFT */}
      <section className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700/60 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                Section 1
              </span>
              <h3 className="text-sm sm:text-base font-semibold text-[#0f172a] dark:text-[#f8fafc]">Jam Shift</h3>
            </div>
            <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-1">
              Menetapkan jam kerja Shift 1–3 (termasuk zona irisan 30 menit) &amp; kuota slot teknisi. Saat waktu WIB masuk ke zona irisan, pilihan 2 shift di modal teknisi otomatis mengikuti konfigurasi ini.
            </p>
          </div>
          {loadingRules && <span className="text-xs text-[#475569] dark:text-slate-400">Memuat Jam Shift...</span>}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          {(['SHIFT_1', 'SHIFT_2', 'SHIFT_3'] as ShiftCode[]).map((code, idx) => {
            const rule = shiftDrafts[code];
            const ov = overlapInfo[code];
            const ovTone =
              ov.minutes === 30 ? 'normal' : ov.minutes > 0 ? 'waspada' : 'kritis';
            return (
              <div
                key={code}
                className="rounded-xl bg-[#f8fafc] dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-6 h-6 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 text-xs font-bold flex items-center justify-center shrink-0">
                      S{idx + 1}
                    </span>
                    <input
                      type="text"
                      value={rule.shift_name}
                      onChange={(e) => updateShiftField(code, 'shift_name', e.target.value)}
                      placeholder={`Shift ${idx + 1}`}
                      className="luxury-input px-2.5 py-1 rounded-lg text-xs font-semibold w-full"
                    />
                  </div>
                  <StatusBadge tone={ovTone} icon={false} label={`${ov.minutes}m irisan`} />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-[10px] text-[#475569] dark:text-slate-400 block mb-1">Jam Mulai</label>
                    <input
                      type="time"
                      value={rule.work_start}
                      onChange={(e) => updateShiftField(code, 'work_start', e.target.value)}
                      className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-[#475569] dark:text-slate-400 block mb-1">Jam Selesai</label>
                    <input
                      type="time"
                      value={rule.work_end}
                      onChange={(e) => updateShiftField(code, 'work_end', e.target.value)}
                      className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-[#475569] dark:text-slate-400 block mb-1">Max Slot Tek.</label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={rule.max_technician_slots}
                      onChange={(e) =>
                        updateShiftField(code, 'max_technician_slots', Number(e.target.value))
                      }
                      className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 rounded-lg px-2.5 py-1.5">
                  <span className="text-slate-500 dark:text-slate-400">{ov.label}:</span>
                  <span className="font-mono text-slate-700 dark:text-slate-200 tabular-nums">{ov.range}</span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="text-xs min-h-[20px]">
            {sec1Msg && (
              <span className={sec1Msg.type === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>
                {sec1Msg.text}
              </span>
            )}
          </div>
          <TactileButton
            variant="gold"
            icon="check"
            disabled={savingSec1 || loadingRules}
            onClick={() => void handleSaveSection1()}
            className="px-4 py-2 text-xs"
          >
            {savingSec1 ? 'Menyimpan...' : 'Simpan Jam Shift'}
          </TactileButton>
        </div>
      </section>

      {/* SECTION 2: JAM PENGISIAN MENU */}
      <section className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700/60 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-md bg-slate-100/80 dark:bg-white/[0.05] border border-slate-200 dark:border-slate-700/60 text-[10px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Section 2
              </span>
              <h3 className="text-sm sm:text-base font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Jam Pengisian Menu
              </h3>
            </div>
            <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-1">
              Jendela mulai isi, selesai isi, dan batas extend/waktu edit (menit) per shift khusus untuk 4 modul operasional.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {[1, 2, 3].map((sNo) => (
              <button
                key={sNo}
                type="button"
                onClick={() => handleSyncShiftToModuleRow(sNo)}
                className="px-2.5 py-1 rounded-lg bg-[#f8fafc] dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[11px] text-[#475569] dark:text-slate-400 hover:text-amber-900 dark:hover:text-amber-200 cursor-pointer transition-colors"
                title={`Salin Jam Mulai & Jam Selesai Shift ${sNo} ke semua modul Shift ${sNo}`}
              >
                Samakan S{sNo} ke Jam Shift
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60">
          <table className="w-full text-xs text-left min-w-[880px]">
            <thead>
              <tr className="bg-[#f8fafc] dark:bg-[#0f172a] border-b border-slate-200 dark:border-slate-700/60 text-[11px] text-[#475569] dark:text-slate-400">
                <th className="py-2.5 px-3 font-semibold w-[220px]">Menu / Modul (4 Modul)</th>
                {[1, 2, 3].map((shiftNo) => (
                  <th key={shiftNo} className="py-2.5 px-3 font-semibold">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-amber-800 dark:text-amber-300">Shift {shiftNo}</span>
                      <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        {shiftDrafts[`SHIFT_${shiftNo}` as ShiftCode]?.work_start || '--:--'} -{' '}
                        {shiftDrafts[`SHIFT_${shiftNo}` as ShiftCode]?.work_end || '--:--'}
                      </span>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
              {MODULE_META.map((mod) => (
                <tr key={mod.key} className="bg-white/60 dark:bg-[#152033]/60 hover:bg-slate-50 dark:hover:bg-white/[0.02]">
                  <td className="py-3 px-3 align-top">
                    <div className="flex items-start gap-2.5">
                      <div className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 flex items-center justify-center shrink-0 mt-0.5">
                        <FlaticonIcon name={mod.icon} size="xs" className="text-amber-700 dark:text-amber-300" />
                      </div>
                      <div>
                        <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc] leading-tight">{mod.label}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                          {mod.subtitle}
                        </p>
                      </div>
                    </div>
                  </td>

                  {[1, 2, 3].map((shiftNo) => {
                    const cell = moduleDrafts[shiftNo]?.module_windows?.[mod.key];
                    if (!cell) {
                      return (
                        <td key={shiftNo} className="py-3 px-3 text-slate-500 dark:text-slate-400">
                          Memuat...
                        </td>
                      );
                    }
                    const extMin = Math.max(0, Number(cell.extend_minutes ?? 0) || 0);
                    const autoDeadline = computeDeadlineTime(cell.fill_end, extMin, 0);

                    return (
                      <td key={shiftNo} className="py-2.5 px-3 align-top">
                        <div
                          className={`rounded-xl border p-2.5 space-y-2 ${
                            cell.enabled
                              ? 'bg-[#f8fafc] dark:bg-[#0f172a] border-slate-200 dark:border-slate-700/60'
                              : 'bg-[#f8fafc]/40 dark:bg-[#0f172a]/40 border-slate-200 dark:border-slate-700/60 opacity-60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={cell.enabled}
                                onChange={(e) =>
                                  updateModuleCell(shiftNo, mod.key, {
                                    enabled: e.target.checked,
                                  })
                                }
                                className="accent-amber-600 dark:accent-[#f59e0b] rounded cursor-pointer"
                              />
                              <span>{cell.enabled ? 'Aktif' : 'Nonaktif'}</span>
                            </label>
                            <span className="text-[10px] font-mono text-amber-700 dark:text-amber-300 tabular-nums">
                              Batas {autoDeadline}
                            </span>
                          </div>

                          <div className="grid grid-cols-3 gap-1.5">
                            <div>
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5">Mulai</span>
                              <input
                                type="time"
                                disabled={!cell.enabled}
                                value={cell.fill_start}
                                onChange={(e) =>
                                  updateModuleCell(shiftNo, mod.key, {
                                    fill_start: e.target.value,
                                  })
                                }
                                className="luxury-input w-full px-1.5 py-1 rounded text-[11px] font-mono tabular-nums disabled:opacity-50"
                              />
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5">Selesai</span>
                              <input
                                type="time"
                                disabled={!cell.enabled}
                                value={cell.fill_end}
                                onChange={(e) =>
                                  updateModuleCell(shiftNo, mod.key, {
                                    fill_end: e.target.value,
                                  })
                                }
                                className="luxury-input w-full px-1.5 py-1 rounded text-[11px] font-mono tabular-nums disabled:opacity-50"
                              />
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5">
                                Extend (m)
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={240}
                                disabled={!cell.enabled}
                                value={extMin}
                                onChange={(e) =>
                                  updateModuleCell(shiftNo, mod.key, {
                                    extend_minutes: Math.max(
                                      0,
                                      Math.min(240, Number(e.target.value) || 0)
                                    ),
                                  })
                                }
                                className="luxury-input w-full px-1.5 py-1 rounded text-[11px] font-mono tabular-nums disabled:opacity-50"
                              />
                            </div>
                          </div>
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="text-xs min-h-[20px]">
            {sec2Msg && (
              <span className={sec2Msg.type === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>
                {sec2Msg.text}
              </span>
            )}
          </div>
          <TactileButton
            variant="gold"
            icon="check"
            disabled={savingSec2 || loadingSchedules}
            onClick={() => void handleSaveSection2()}
            className="px-4 py-2 text-xs"
          >
            {savingSec2 ? 'Menyimpan...' : 'Simpan Jam Pengisian Menu'}
          </TactileButton>
        </div>
      </section>
    </div>
  );
};
