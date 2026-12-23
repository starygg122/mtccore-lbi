import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useTabStore } from '../stores/useTabStore';
import { useQueryCacheStore } from '../stores/useQueryCacheStore';
import { REALTIME_RESUBSCRIBE_EVENT } from './useRealtimeReconnect';
import {
  DEFAULT_SHIFT_RULES,
  useShiftSessionStore,
  type ShiftActiveTechnician,
  type ShiftCode,
  type ShiftOverlapOption,
  type ShiftRuleConfig,
} from '../store/useShiftSessionStore';
import {
  addDaysToIsoDate,
  formatWibDate,
  formatWibTime,
  wibDateTimeToUtcMs,
} from './useServerTime';

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

interface ServerAnchor {
  serverUtcMs: number;
  perfAtSync: number;
}

function parseWibTimestampToUtcMs(rawTs: string): number | null {
  const m = String(rawTs || '').match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?/
  );
  if (!m) return null;
  const [, y, mo, d, h, mi, s, frac] = m;
  const ms = frac ? Number(frac.slice(0, 3).padEnd(3, '0')) : 0;
  return (
    Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s), ms) -
    WIB_OFFSET_MS
  );
}

function toMinutesOfDay(timeStr: string): number {
  const [h, m] = String(timeStr || '00:00')
    .slice(0, 5)
    .split(':')
    .map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function isMinInCircularRange(curMin: number, startMin: number, endMin: number): boolean {
  if (startMin === endMin) return false;
  if (startMin < endMin) return curMin >= startMin && curMin < endMin;
  return curMin >= startMin || curMin < endMin;
}

function fmtShiftRange(rule: ShiftRuleConfig): string {
  return `${String(rule.work_start || '').slice(0, 5)} - ${String(rule.work_end || '').slice(0, 5)} WIB`;
}

function computeHardCutoffUtcMs(rule: ShiftRuleConfig, operationalDate: string): number {
  const workStartStr = String(rule.work_start || '07:00').slice(0, 5);
  const workEndStr = String(rule.work_end || '15:30').slice(0, 5);
  const workStartMin = toMinutesOfDay(workStartStr);
  const workEndMin = toMinutesOfDay(workEndStr);
  const workEndOffset = workEndMin <= workStartMin ? 1 : 0;
  const workEndMs = wibDateTimeToUtcMs(operationalDate, workEndStr, workEndOffset);

  const inStartStr = String(rule.input_start || workStartStr).slice(0, 5);
  const inEndStr = String(rule.input_end || workEndStr).slice(0, 5);
  if (inEndStr === workEndStr) {
    return workEndMs;
  }

  const inStartMin = toMinutesOfDay(inStartStr);
  const inEndMin = toMinutesOfDay(inEndStr);
  const startDayOffset = inStartMin < workStartMin ? 1 : 0;
  const endDayOffset = startDayOffset + (inEndMin <= inStartMin ? 1 : 0);
  const baseEndMs = wibDateTimeToUtcMs(operationalDate, inEndStr, endDayOffset);
  const extMs = Math.max(0, Number(rule.extend_minutes) || 0) * 60_000;
  return Math.max(workEndMs, baseEndMs + extMs);
}

function evaluateClockSnapshot(
  rules: ShiftRuleConfig[],
  serverNowMs: number,
  currentShiftCode: ShiftCode | null,
  currentOpDate: string | null
) {
  const wibDate = formatWibDate(serverNowMs);
  const yesterdayWib = addDaysToIsoDate(wibDate, -1);
  const wibTimeShort = formatWibTime(serverNowMs, false);
  const wibTimeFull = formatWibTime(serverNowMs, true);
  const curMin = toMinutesOfDay(wibTimeShort);

  const r1 = rules.find((r) => r.shift_code === 'SHIFT_1') || DEFAULT_SHIFT_RULES[0];
  const r2 = rules.find((r) => r.shift_code === 'SHIFT_2') || DEFAULT_SHIFT_RULES[1];
  const r3 = rules.find((r) => r.shift_code === 'SHIFT_3') || DEFAULT_SHIFT_RULES[2];

  const s1Start = toMinutesOfDay(r1.work_start); // 420 (07:00)
  const s3End = toMinutesOfDay(r3.work_end); // 450 (07:30)
  const s2Start = toMinutesOfDay(r2.work_start); // 900 (15:00)
  const s1End = toMinutesOfDay(r1.work_end); // 930 (15:30)
  const s3Start = toMinutesOfDay(r3.work_start); // 1380 (23:00)
  const s2End = toMinutesOfDay(r2.work_end); // 1410 (23:30)

  let isInOverlapWindow = false;
  let overlapOptions: { previous: ShiftOverlapOption; next: ShiftOverlapOption } | null = null;

  if (isMinInCircularRange(curMin, s1Start, s3End)) {
    isInOverlapWindow = true;
    const s3OpDate = curMin >= s3Start ? wibDate : yesterdayWib;
    const s1OpDate = curMin < s1Start ? yesterdayWib : wibDate;
    overlapOptions = {
      previous: {
        shiftCode: 'SHIFT_3',
        shiftName: r3.shift_name,
        operationalDate: s3OpDate,
        timeRangeLabel: fmtShiftRange(r3),
        label: `Lanjutkan Shift Sebelumnya (${r3.shift_name} · ${s3OpDate})`,
      },
      next: {
        shiftCode: 'SHIFT_1',
        shiftName: r1.shift_name,
        operationalDate: s1OpDate,
        timeRangeLabel: fmtShiftRange(r1),
        label: `Mulai Shift Baru (${r1.shift_name} · ${s1OpDate})`,
      },
    };
  } else if (isMinInCircularRange(curMin, s2Start, s1End)) {
    isInOverlapWindow = true;
    overlapOptions = {
      previous: {
        shiftCode: 'SHIFT_1',
        shiftName: r1.shift_name,
        operationalDate: wibDate,
        timeRangeLabel: fmtShiftRange(r1),
        label: `Lanjutkan Shift Sebelumnya (${r1.shift_name} · ${wibDate})`,
      },
      next: {
        shiftCode: 'SHIFT_2',
        shiftName: r2.shift_name,
        operationalDate: wibDate,
        timeRangeLabel: fmtShiftRange(r2),
        label: `Mulai Shift Baru (${r2.shift_name} · ${wibDate})`,
      },
    };
  } else if (isMinInCircularRange(curMin, s3Start, s2End)) {
    isInOverlapWindow = true;
    const s2OpDate = s2End < s3Start && curMin < s2End ? yesterdayWib : wibDate;
    const s3OpDate = curMin >= s3Start ? wibDate : yesterdayWib;
    overlapOptions = {
      previous: {
        shiftCode: 'SHIFT_2',
        shiftName: r2.shift_name,
        operationalDate: s2OpDate,
        timeRangeLabel: fmtShiftRange(r2),
        label: `Lanjutkan Shift Sebelumnya (${r2.shift_name} · ${s2OpDate})`,
      },
      next: {
        shiftCode: 'SHIFT_3',
        shiftName: r3.shift_name,
        operationalDate: s3OpDate,
        timeRangeLabel: fmtShiftRange(r3),
        label: `Mulai Shift Baru (${r3.shift_name} · ${s3OpDate})`,
      },
    };
  }

  let autoShiftCode: ShiftCode = 'SHIFT_1';
  let autoOpDate = wibDate;

  if (isMinInCircularRange(curMin, s1Start, s2Start)) {
    autoShiftCode = 'SHIFT_1';
    autoOpDate = wibDate;
  } else if (isMinInCircularRange(curMin, s2Start, s3Start)) {
    autoShiftCode = 'SHIFT_2';
    autoOpDate = wibDate;
  } else {
    autoShiftCode = 'SHIFT_3';
    autoOpDate = curMin >= s3Start ? wibDate : yesterdayWib;
  }

  const effectiveCode = currentShiftCode || autoShiftCode;
  const effectiveOpDate = currentOpDate || autoOpDate;
  const effectiveRule = rules.find((r) => r.shift_code === effectiveCode) || r1;
  const hardCutoffMs = computeHardCutoffUtcMs(effectiveRule, effectiveOpDate);
  const remainingSecondsToCutoff = Math.floor((hardCutoffMs - serverNowMs) / 1000);

  return {
    wibDate,
    wibTimeShort,
    wibTimeFull,
    isInOverlapWindow,
    overlapOptions,
    autoShiftCode,
    autoOpDate,
    hardCutoffMs,
    remainingSecondsToCutoff,
  };
}

export function useServerShiftClock() {
  const qc = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const logoutCurrent = useTabStore((s) => s.logoutCurrent);

  const rules = useShiftSessionStore((s) => s.rules);
  const activeShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const operationalDate = useShiftSessionStore((s) => s.operationalDate);
  const shiftChoiceConfirmed = useShiftSessionStore((s) => s.shiftChoiceConfirmed);
  const allMasterTechnicians = useShiftSessionStore((s) => s.allMasterTechnicians);

  const setRules = useShiftSessionStore((s) => s.setRules);
  const setAllMasterTechnicians = useShiftSessionStore((s) => s.setAllMasterTechnicians);
  const setClockSnapshot = useShiftSessionStore((s) => s.setClockSnapshot);
  const setAutoShiftIfUnset = useShiftSessionStore((s) => s.setAutoShiftIfUnset);
  const setTeamSession = useShiftSessionStore((s) => s.setTeamSession);
  const clearTeamSessionLoaded = useShiftSessionStore((s) => s.clearTeamSessionLoaded);
  const setCutoffModalOpen = useShiftSessionStore((s) => s.setCutoffModalOpen);
  const runAllDraftSavers = useShiftSessionStore((s) => s.runAllDraftSavers);
  const resetShiftSession = useShiftSessionStore((s) => s.resetShiftSession);

  const anchorRef = useRef<ServerAnchor | null>(null);
  const cutoffFiredForKeyRef = useRef<string | null>(null);
  const [shiftResubNonce, setShiftResubNonce] = useState(0);

  // 1. Sinkronisasi waktu server WIB absolut tiap 60 detik
  const { data: serverAnchor, isSuccess: isServerSynced } = useQuery({
    queryKey: ['server_wib_time_anchor'],
    enabled: Boolean(currentUser),
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const startPerf = performance.now();
      const { data: wibRaw, error } = await supabase.rpc('get_server_wib_time');
      const endPerf = performance.now();
      const rttHalf = (endPerf - startPerf) / 2;

      if (!error && typeof wibRaw === 'string') {
        const parsedUtc = parseWibTimestampToUtcMs(wibRaw);
        if (parsedUtc !== null) {
          return { serverUtcMs: parsedUtc + rttHalf, perfAtSync: endPerf } as ServerAnchor;
        }
      }

      // Fallback ke get_server_time jika get_server_wib_time belum tersedia
      const fb = await supabase.rpc('get_server_time');
      const fbEnd = performance.now();
      if (!fb.error && fb.data && typeof (fb.data as { server_utc_ms?: number }).server_utc_ms === 'number') {
        return {
          serverUtcMs: Number((fb.data as { server_utc_ms: number }).server_utc_ms) + (fbEnd - startPerf) / 2,
          perfAtSync: fbEnd,
        } as ServerAnchor;
      }

      return { serverUtcMs: Date.now(), perfAtSync: fbEnd } as ServerAnchor;
    },
  });

  useEffect(() => {
    if (serverAnchor) {
      anchorRef.current = serverAnchor;
    }
  }, [serverAnchor]);

  // 2. Muat shift_rules_config & technicians aktif
  const { data: rulesData } = useQuery({
    queryKey: ['shift_rules_config'],
    enabled: Boolean(currentUser),
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('shift_rules_config')
        .select('*')
        .order('shift_code', { ascending: true });
      if (error || !data || data.length === 0) return DEFAULT_SHIFT_RULES;
      return data as ShiftRuleConfig[];
    },
  });

  useEffect(() => {
    if (rulesData) setRules(rulesData);
  }, [rulesData, setRules]);

  const { data: techData } = useQuery({
    queryKey: ['shift_master_technicians'],
    enabled: Boolean(currentUser),
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('technicians')
        .select('id, user_id, nama, inisial, jabatan, divisi, is_active')
        .eq('is_active', true)
        .order('nama', { ascending: true });
      if (error) return [] as ShiftActiveTechnician[];
      return (data || []) as ShiftActiveTechnician[];
    },
  });

  useEffect(() => {
    if (techData) setAllMasterTechnicians(techData);
  }, [techData, setAllMasterTechnicians]);

  // 3. Sinkronisasi sesi aktif (shift_active_sessions) untuk operationalDate + activeShiftCode
  const loadShiftTeamSession = useCallback(
    async (opDate: string, shiftCode: ShiftCode, techPool: ShiftActiveTechnician[]) => {
      const sessionKey = `${opDate}::${shiftCode}`;
      const { data, error } = await supabase
        .from('shift_active_sessions')
        .select('id, operational_date, shift_code, technician_ids')
        .eq('operational_date', opDate)
        .eq('shift_code', shiftCode)
        .maybeSingle();

      if (error || !data) {
        clearTeamSessionLoaded();
        useShiftSessionStore.setState({ sessionLoadedKey: sessionKey });
        return;
      }

      const ids = Array.isArray(data.technician_ids) ? (data.technician_ids as string[]) : [];
      const resolvedTechs = ids
        .map((tid) => techPool.find((t) => t.id === tid))
        .filter((t): t is ShiftActiveTechnician => Boolean(t));

      setTeamSession({
        sessionId: String(data.id),
        sessionKey,
        technicianIds: ids,
        technicians: resolvedTechs,
      });
    },
    [clearTeamSessionLoaded, setTeamSession]
  );

  useEffect(() => {
    if (!currentUser || !operationalDate || !activeShiftCode) return;
    void loadShiftTeamSession(operationalDate, activeShiftCode, allMasterTechnicians);
  }, [currentUser, operationalDate, activeShiftCode, allMasterTechnicians, loadShiftTeamSession]);

  // 4. Ticker setiap 1 detik: evaluasi jam irisan 30 menit, auto shift, dan hard cutoff
  useEffect(() => {
    if (!currentUser) return;

    const tick = () => {
      const a = anchorRef.current;
      const nowMs = a ? a.serverUtcMs + (performance.now() - a.perfAtSync) : Date.now();
      const state = useShiftSessionStore.getState();

      const snap = evaluateClockSnapshot(
        state.rules,
        nowMs,
        state.activeShiftCode,
        state.operationalDate
      );

      setClockSnapshot({
        serverWibNowMs: nowMs,
        serverWibDate: snap.wibDate,
        serverWibTimeShort: snap.wibTimeShort,
        serverWibTimeFull: snap.wibTimeFull,
        isServerSynced,
        isInOverlapWindow: snap.isInOverlapWindow,
        overlapOptions: snap.overlapOptions,
        hardCutoffMs: snap.hardCutoffMs,
        remainingSecondsToCutoff: snap.remainingSecondsToCutoff,
      });

      // Penentuan shift awal saat belum dipilih
      if (!state.activeShiftCode || !state.operationalDate) {
        if (!snap.isInOverlapWindow || currentUser.role !== 'teknisi') {
          setAutoShiftIfUnset(snap.autoShiftCode, snap.autoOpDate);
        }
      } else if (!snap.isInOverlapWindow && !state.shiftChoiceConfirmed) {
        setAutoShiftIfUnset(snap.autoShiftCode, snap.autoOpDate);
      }

      // Hard Cutoff Auto-Draft & Auto-Logout khusus Teknisi
      if (
        currentUser.role === 'teknisi' &&
        state.activeShiftCode &&
        state.operationalDate &&
        state.shiftChoiceConfirmed &&
        snap.remainingSecondsToCutoff !== null &&
        snap.remainingSecondsToCutoff <= 0
      ) {
        const cutoffKey = `${state.operationalDate}::${state.activeShiftCode}::${snap.hardCutoffMs}`;
        if (cutoffFiredForKeyRef.current !== cutoffKey) {
          cutoffFiredForKeyRef.current = cutoffKey;
          setCutoffModalOpen(true);
          void (async () => {
            await runAllDraftSavers();
            window.setTimeout(async () => {
              try {
                await supabase.auth.signOut();
              } catch {
                // ignore
              }
              resetShiftSession();
              useQueryCacheStore.getState().clearAll();
              logoutCurrent();
              qc.clear();
            }, 3500);
          })();
        }
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [
    currentUser,
    isServerSynced,
    logoutCurrent,
    qc,
    resetShiftSession,
    runAllDraftSavers,
    setAutoShiftIfUnset,
    setClockSnapshot,
    setCutoffModalOpen,
  ]);

  // 5. Realtime listener untuk shift_active_sessions & shift_rules_config
  useEffect(() => {
    if (!currentUser) return;
    const ch = supabase
      .channel('shift-engine-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shift_active_sessions' },
        () => {
          const st = useShiftSessionStore.getState();
          if (st.operationalDate && st.activeShiftCode) {
            void loadShiftTeamSession(st.operationalDate, st.activeShiftCode, st.allMasterTechnicians);
          }
          qc.invalidateQueries({ queryKey: ['shift_active_sessions'] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shift_rules_config' },
        () => {
          qc.invalidateQueries({ queryKey: ['shift_rules_config'] });
        }
      )
      .subscribe();

    const handleResubscribe = () => {
      const st = String(ch.state || '');
      if (st !== 'joined' && st !== 'joining') {
        setShiftResubNonce((n) => n + 1);
      }
    };
    window.addEventListener(REALTIME_RESUBSCRIBE_EVENT, handleResubscribe);

    return () => {
      window.removeEventListener(REALTIME_RESUBSCRIBE_EVENT, handleResubscribe);
      supabase.removeChannel(ch);
    };
  }, [currentUser, loadShiftTeamSession, qc, shiftResubNonce]);

  return {
    rules,
    activeShiftCode,
    operationalDate,
    shiftChoiceConfirmed,
  };
}
