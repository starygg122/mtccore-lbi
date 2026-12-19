import React, { useMemo, useState } from 'react';
import {
  useSaveShiftRuleConfig,
  useShiftRulesConfig,
} from '../../../hooks/useShiftSecurityQueries';
import {
  DEFAULT_SHIFT_RULES,
  type ShiftCode,
  type ShiftRuleConfig,
} from '../../../store/useShiftSessionStore';
import { useTabStore } from '../../../stores/useTabStore';
import { isAdminOrSuper } from '../../../lib/rbac';
import { getErrorMessage } from '../../../lib/supabase';
import {
  DEFAULT_SHIFT_SCHEDULES,
  useShiftSchedules,
} from '../../../hooks/useMonitoringQueries';
import { useServerTime } from '../../../hooks/useServerTime';
import { ShiftScheduleSettingsPanel } from '../../../modules/suhu/ShiftScheduleSettingsPanel';
import { FlaticonIcon } from '../../../components/ui/FlaticonIcon';
import { TactileButton } from '../../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../../components/ui/StatusBadge';

function computeCutoffPreview(inputEnd: string, extendMin: number): string {
  const [hh, mm] = String(inputEnd || '15:00')
    .slice(0, 5)
    .split(':')
    .map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return '--:--';
  const total = (hh * 60 + mm + Math.max(0, extendMin)) % 1440;
  const outH = String(Math.floor(total / 60)).padStart(2, '0');
  const outM = String(total % 60).padStart(2, '0');
  return `${outH}:${outM}`;
}

export const ShiftRulesConfigPanel: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const canEdit = isAdminOrSuper(currentUser?.role);

  const { data: rules = DEFAULT_SHIFT_RULES } = useShiftRulesConfig();
  const saveRuleMut = useSaveShiftRuleConfig();

  const { data: legacySchedules = DEFAULT_SHIFT_SCHEDULES } = useShiftSchedules();
  const { wibDate } = useServerTime(30_000);

  const [tab, setTab] = useState<'zones' | 'modules'>('zones');
  const [drafts, setDrafts] = useState<Record<string, Partial<ShiftRuleConfig>>>({});
  const [savingCode, setSavingCode] = useState<ShiftCode | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const mergedRules = useMemo(() => {
    const base = rules.length > 0 ? rules : DEFAULT_SHIFT_RULES;
    return base.map((r) => ({
      ...r,
      ...(drafts[r.shift_code] || {}),
    }));
  }, [rules, drafts]);

  if (!canEdit) {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#152033] border border-red-500/35 p-6 text-xs text-red-700 dark:text-red-300">
        Akses ditolak. Pengaturan Operasional Shift hanya untuk Admin &amp; Super Admin.
      </div>
    );
  }

  const updateField = (code: ShiftCode, patch: Partial<ShiftRuleConfig>) => {
    setDrafts((prev) => ({
      ...prev,
      [code]: { ...(prev[code] || {}), ...patch },
    }));
  };

  const handleSaveRule = async (r: ShiftRuleConfig) => {
    setSavingCode(r.shift_code);
    setFeedback(null);
    try {
      await saveRuleMut.mutateAsync({
        shift_code: r.shift_code,
        shift_name: r.shift_name.trim() || r.shift_code,
        work_start: String(r.work_start).slice(0, 5),
        work_end: String(r.work_end).slice(0, 5),
        input_start: String(r.input_start).slice(0, 5),
        input_end: String(r.input_end).slice(0, 5),
        extend_minutes: Number(r.extend_minutes) || 0,
        max_technician_slots: Number(r.max_technician_slots) || 2,
        updated_by_auth_id: currentUser?.auth_user_id || null,
      });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[r.shift_code];
        return next;
      });
      setFeedback(`${r.shift_name} berhasil disimpan dan disinkronkan ke seluruh perangkat shift.`);
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal menyimpan aturan shift.'));
    } finally {
      setSavingCode(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-700 dark:text-[#38bdf8]">
            Sub-Menu 3 · Shift Engine &amp; Cutoff
          </span>
          <h2 className="text-lg font-bold text-[#0f172a] dark:text-[#f8fafc] mt-0.5">
            Operasional Shift &amp; 3 Zona Waktu
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
            Pisahkan Jam Kerja (termasuk 30 menit zona irisan), Waktu Pengisian Normal, Extends (menit), dan Maksimal Slot Teknisi.
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 p-1">
          <button
            type="button"
            onClick={() => setTab('zones')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              tab === 'zones'
                ? 'bg-[#f59e0b] text-[#0f172a]'
                : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
            }`}
          >
            3 Zona Waktu Shift
          </button>
          <button
            type="button"
            onClick={() => setTab('modules')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              tab === 'modules'
                ? 'bg-[#f59e0b] text-[#0f172a]'
                : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
            }`}
          >
            Jendela per Modul &amp; Extend Harian
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/35 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="underline font-semibold cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {tab === 'zones' ? (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          {mergedRules.map((rule) => {
            const cutoffTime = computeCutoffPreview(
              rule.input_end,
              Number(rule.extend_minutes) || 0
            );
            const isSaving = savingCode === rule.shift_code;

            return (
              <div
                key={rule.shift_code}
                className="rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-5 space-y-4 shadow-[var(--shadow-luxury-card)]"
              >
                <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700/60 pb-3">
                  <div>
                    <span className="font-mono text-[11px] font-bold text-sky-700 dark:text-[#38bdf8]">
                      {rule.shift_code}
                    </span>
                    <input
                      type="text"
                      value={rule.shift_name}
                      onChange={(e) =>
                        updateField(rule.shift_code, { shift_name: e.target.value })
                      }
                      className="luxury-input mt-1 px-2.5 py-1.5 rounded-lg text-sm font-bold w-full"
                    />
                  </div>
                  <StatusBadge tone="gold" label={`Cutoff ${cutoffTime} WIB`} />
                </div>

                {/* Zona 1: Jam Kerja */}
                <div className="rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-2">
                  <p className="text-[11px] font-bold text-sky-700 dark:text-[#38bdf8] flex items-center gap-1.5">
                    <FlaticonIcon name="clock" size="xs" />
                    1. Jam Kerja (Termasuk 30m Irisan)
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-[10px] text-[#475569] dark:text-slate-400 block mb-1">Mulai Kerja</label>
                      <input
                        type="time"
                        value={String(rule.work_start).slice(0, 5)}
                        onChange={(e) =>
                          updateField(rule.shift_code, { work_start: e.target.value })
                        }
                        className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-[#475569] dark:text-slate-400 block mb-1">Selesai Kerja</label>
                      <input
                        type="time"
                        value={String(rule.work_end).slice(0, 5)}
                        onChange={(e) =>
                          updateField(rule.shift_code, { work_end: e.target.value })
                        }
                        className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                {/* Zona 2: Waktu Pengisian Normal */}
                <div className="rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-2">
                  <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                    <FlaticonIcon name="edit" size="xs" />
                    2. Waktu Pengisian Normal
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-[10px] text-[#475569] dark:text-slate-400 block mb-1">Mulai Isi</label>
                      <input
                        type="time"
                        value={String(rule.input_start).slice(0, 5)}
                        onChange={(e) =>
                          updateField(rule.shift_code, { input_start: e.target.value })
                        }
                        className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-[#475569] dark:text-slate-400 block mb-1">Selesai Isi</label>
                      <input
                        type="time"
                        value={String(rule.input_end).slice(0, 5)}
                        onChange={(e) =>
                          updateField(rule.shift_code, { input_end: e.target.value })
                        }
                        className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                {/* Zona 3: Extends & Max Slot Teknisi */}
                <div className="rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 p-3.5 grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-bold text-amber-700 dark:text-[#f59e0b] block mb-1">
                      3. Extends (Menit)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={360}
                      value={rule.extend_minutes}
                      onChange={(e) =>
                        updateField(rule.shift_code, {
                          extend_minutes: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
                      Max Slot Teknisi
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={rule.max_technician_slots}
                      onChange={(e) =>
                        updateField(rule.shift_code, {
                          max_technician_slots: Math.max(1, Number(e.target.value) || 1),
                        })
                      }
                      className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs tabular-nums"
                    />
                  </div>
                </div>

                <TactileButton
                  variant="gold"
                  disabled={isSaving}
                  onClick={() => void handleSaveRule(rule)}
                  icon="disk"
                  iconVariant="sr"
                  className="w-full py-2.5 text-xs font-bold"
                >
                  {isSaving ? 'Menyimpan...' : `Simpan ${rule.shift_code}`}
                </TactileButton>
              </div>
            );
          })}
        </div>
      ) : (
        <ShiftScheduleSettingsPanel schedules={legacySchedules} defaultDate={wibDate} />
      )}
    </div>
  );
};
