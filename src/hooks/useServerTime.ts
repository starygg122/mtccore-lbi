import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import type { ModuleWindowKey, ShiftSchedule } from './useMonitoringQueries';

interface ServerTimeRpcResult {
  server_utc_ms: number;
  server_iso: string;
  wib_date: string;
  wib_time: string;
  wib_time_full: string;
}

interface ServerTimeAnchor {
  serverUtcMs: number;
  syncedAtPerfMs: number;
}

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
let latestServerAnchor: ServerTimeAnchor | null = null;

/**
 * Mengembalikan timestamp UTC ms berdasarkan anchor jam server Supabase + `performance.now()`
 * (monotonik, kebal terhadap manipulasi jam OS perangkat setelah halaman dibuka).
 */
export function getSyncedServerNowMs(anchor: ServerTimeAnchor | null = latestServerAnchor): number {
  if (!anchor) return Date.now();
  return anchor.serverUtcMs + (performance.now() - anchor.syncedAtPerfMs);
}

/**
 * Memformat timestamp UTC ms ke tanggal WIB `YYYY-MM-DD` tanpa bergantung pada timezone OS perangkat.
 */
export function formatWibDate(utcMs: number): string {
  const wib = new Date(utcMs + WIB_OFFSET_MS);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const d = String(wib.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Memformat timestamp UTC ms ke jam WIB `HH:MM` (tanpa detik) atau `HH:MM:SS`.
 */
export function formatWibTime(utcMs: number, withSeconds = false): string {
  const wib = new Date(utcMs + WIB_OFFSET_MS);
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  const mm = String(wib.getUTCMinutes()).padStart(2, '0');
  if (!withSeconds) return `${hh}:${mm}`;
  const ss = String(wib.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/**
 * Memformat timestamp UTC ms ke string tampilan watermark WIB `DD/MM/YYYY, HH:MM:SS`.
 */
export function formatWibWatermarkStamp(utcMs: number): string {
  const wib = new Date(utcMs + WIB_OFFSET_MS);
  const dd = String(wib.getUTCDate()).padStart(2, '0');
  const mm = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = wib.getUTCFullYear();
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  const min = String(wib.getUTCMinutes()).padStart(2, '0');
  const ss = String(wib.getUTCSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss}`;
}

export function addDaysToIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function parseHHMM(hhmm: string): { hh: number; mm: number; totalMin: number } {
  const clean = String(hhmm || '00:00').slice(0, 5);
  const [hRaw, mRaw] = clean.split(':').map(Number);
  const hh = Number.isFinite(hRaw) ? hRaw : 0;
  const mm = Number.isFinite(mRaw) ? mRaw : 0;
  return { hh, mm, totalMin: hh * 60 + mm };
}

export function wibDateTimeToUtcMs(isoDate: string, hhmm: string, dayOffset = 0): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  const { hh, mm } = parseHHMM(hhmm);
  return Date.UTC(y, m - 1, d + dayOffset, hh, mm, 0, 0) - WIB_OFFSET_MS;
}

export interface ResolvedModuleWindow {
  operationalDate: string;
  shift: number;
  schedule: ShiftSchedule;
  enabled: boolean;
  shiftStartStr: string;
  shiftEndStr: string;
  fillStartStr: string;
  fillEndStr: string;
  shiftStartMs: number;
  shiftEndMs: number;
  fillStartMs: number;
  fillEndBaseMs: number;
  fillEndEffectiveMs: number;
  extendMinutes: number;
  isFillOpen: boolean;
  isBeforeFillStart: boolean;
  isAfterFillEnd: boolean;
  lockReason: string | null;
}

/**
 * Menghitung batas jendela pengisian absolut (UTC ms berbasis WIB) untuk satu shift & modul tertentu.
 */
export function evaluateShiftModuleWindow(
  schedule: ShiftSchedule,
  operationalDate: string,
  modulKey: ModuleWindowKey,
  serverNowMs: number,
  extendMinutes = 0
): ResolvedModuleWindow {
  const shiftStartStr = String(schedule.start_time || '07:00').slice(0, 5);
  const shiftEndStr = String(schedule.end_time || '15:00').slice(0, 5);
  const win = schedule.module_windows?.[modulKey] ?? {
    enabled: schedule.connected_modules?.[modulKey] !== false,
    fill_start: shiftStartStr,
    fill_end: shiftEndStr,
  };

  const fillStartStr = String(win.fill_start || shiftStartStr).slice(0, 5);
  const fillEndStr = String(win.fill_end || shiftEndStr).slice(0, 5);
  const enabled = win.enabled !== false;

  const sMin = parseHHMM(shiftStartStr).totalMin;
  const eMin = parseHHMM(shiftEndStr).totalMin;
  const fsMin = parseHHMM(fillStartStr).totalMin;
  const feMin = parseHHMM(fillEndStr).totalMin;

  const shiftEndOffset = eMin <= sMin ? 1 : 0;
  const fillStartOffset = fsMin < sMin ? 1 : 0;
  const fillEndOffset = fsMin < sMin || feMin <= fsMin ? 1 : 0;

  const shiftStartMs = wibDateTimeToUtcMs(operationalDate, shiftStartStr, 0);
  const shiftEndMs = wibDateTimeToUtcMs(operationalDate, shiftEndStr, shiftEndOffset);
  const fillStartMs = wibDateTimeToUtcMs(operationalDate, fillStartStr, fillStartOffset);
  const fillEndBaseMs = wibDateTimeToUtcMs(operationalDate, fillEndStr, fillEndOffset);
  const moduleExt =
    typeof win.extend_minutes === 'number' && Number.isFinite(win.extend_minutes)
      ? Math.max(0, Math.round(win.extend_minutes))
      : 0;
  const safeExt = Math.max(0, moduleExt + Math.round(extendMinutes || 0));
  const fillEndEffectiveMs = fillEndBaseMs + safeExt * 60_000;

  const isBeforeFillStart = serverNowMs < fillStartMs;
  const isAfterFillEnd = serverNowMs > fillEndEffectiveMs;
  const isFillOpen = enabled && !isBeforeFillStart && !isAfterFillEnd;

  let lockReason: string | null = null;
  if (!enabled) {
    lockReason = `Modul tidak aktif pada Shift ${schedule.shift}.`;
  } else if (isBeforeFillStart) {
    lockReason = `Jendela isi dibuka pukul ${fillStartStr} WIB`;
  } else if (isAfterFillEnd) {
    lockReason = `Jendela isi berakhir pukul ${formatWibTime(fillEndEffectiveMs, false)} WIB`;
  }

  return {
    operationalDate,
    shift: schedule.shift,
    schedule,
    enabled,
    shiftStartStr,
    shiftEndStr,
    fillStartStr,
    fillEndStr,
    shiftStartMs,
    shiftEndMs,
    fillStartMs,
    fillEndBaseMs,
    fillEndEffectiveMs,
    extendMinutes: safeExt,
    isFillOpen,
    isBeforeFillStart,
    isAfterFillEnd,
    lockReason,
  };
}

/**
 * Menentukan shift aktif & Tanggal Monitoring secara absolut berdasarkan jam server WIB.
 * Mendukung shift lintas tengah malam (mis. Shift 3: 23:00 - 07:00) dan jendela isi per modul.
 */
export function resolveActiveShiftState(
  schedules: ShiftSchedule[],
  serverNowMs: number,
  modulKey: ModuleWindowKey,
  getExtendForDateShift: (isoDate: string, shift: number) => number
): ResolvedModuleWindow | null {
  if (!schedules || schedules.length === 0) return null;
  const todayWib = formatWibDate(serverNowMs);
  const yesterdayWib = addDaysToIsoDate(todayWib, -1);

  const candidates: ResolvedModuleWindow[] = [];
  for (const opDate of [yesterdayWib, todayWib]) {
    for (const sc of schedules) {
      if (sc.is_active === false) continue;
      const ext = getExtendForDateShift(opDate, sc.shift);
      candidates.push(evaluateShiftModuleWindow(sc, opDate, modulKey, serverNowMs, ext));
    }
  }

  // 1. Prioritaskan shift yang jendela pengisian modulnya sedang TERBUKA saat ini
  const openWindows = candidates
    .filter((c) => c.isFillOpen)
    .sort((a, b) => b.fillStartMs - a.fillStartMs);
  if (openWindows.length > 0) return openWindows[0];

  // 2. Jika belum masuk / sudah lewat jam isi, pilih shift kerja yang sedang berlangsung
  const activeWorkShifts = candidates
    .filter((c) => serverNowMs >= c.shiftStartMs && serverNowMs < c.shiftEndMs)
    .sort((a, b) => b.shiftStartMs - a.shiftStartMs);
  if (activeWorkShifts.length > 0) return activeWorkShifts[0];

  // 3. Fallback ke Shift 1 hari ini
  return (
    candidates.find((c) => c.operationalDate === todayWib && c.shift === 1) ||
    candidates[candidates.length - 1] ||
    null
  );
}

/**
 * Hook sinkronisasi jam server Supabase absolut (WIB / Asia/Jakarta).
 * Melakukan polling sinkronisasi tiap 60 detik dan menghitung waktu berjalan
 * menggunakan `performance.now()` yang monotonik.
 */
export function useServerTime(tickIntervalMs = 1000) {
  const { data: anchor, isSuccess } = useQuery({
    queryKey: ['server_time_anchor'],
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const reqStartPerf = performance.now();
      const { data, error } = await supabase.rpc('get_server_time');
      if (error || !data) {
        throw error || new Error('Gagal membaca waktu server.');
      }
      const reqEndPerf = performance.now();
      const rttHalf = (reqEndPerf - reqStartPerf) / 2;
      const payload = data as ServerTimeRpcResult;
      const nextAnchor: ServerTimeAnchor = {
        serverUtcMs: Number(payload.server_utc_ms) + rttHalf,
        syncedAtPerfMs: reqEndPerf,
      };
      latestServerAnchor = nextAnchor;
      return nextAnchor;
    },
  });

  const [serverNowMs, setServerNowMs] = useState<number>(() => getSyncedServerNowMs(anchor ?? null));

  useEffect(() => {
    if (anchor) {
      latestServerAnchor = anchor;
    }
    const updateTick = () => {
      setServerNowMs(getSyncedServerNowMs(anchor ?? latestServerAnchor));
    };
    const initTimeout = setTimeout(updateTick, 0);
    const timer = setInterval(updateTick, tickIntervalMs);
    return () => {
      clearTimeout(initTimeout);
      clearInterval(timer);
    };
  }, [anchor, tickIntervalMs]);

  return {
    serverNowMs,
    isSynced: isSuccess && Boolean(anchor),
    wibDate: formatWibDate(serverNowMs),
    wibTimeShort: formatWibTime(serverNowMs, false),
    wibTimeFull: formatWibTime(serverNowMs, true),
  };
}
