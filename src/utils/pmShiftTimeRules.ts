import {
  DEFAULT_SHIFT_RULES,
  type ShiftCode,
  type ShiftRuleConfig,
} from '../store/useShiftSessionStore';
import { addDaysToIsoDate } from '../hooks/useServerTime';

export interface RunningShiftEntry {
  shiftNum: 1 | 2 | 3;
  shiftCode: ShiftCode;
  operationalDate: string;
  rule: ShiftRuleConfig;
}

export function normalizeHHMM(raw: string | null | undefined, fallback = '07:00'): string {
  const clean = String(raw || '').trim().slice(0, 5);
  const m = clean.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallback;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(mi) || h < 0 || h > 23 || mi < 0 || mi > 59) {
    return fallback;
  }
  return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}

export function parseHHMM(hhmm: string): { hour: number; minute: number } {
  const clean = normalizeHHMM(hhmm, '00:00');
  const [h, m] = clean.split(':').map(Number);
  return { hour: h, minute: m };
}

export function toMinutesOfDay(hhmm: string): number {
  const { hour, minute } = parseHHMM(hhmm);
  return hour * 60 + minute;
}

export function formatHHMM(hour: number, minute: number): string {
  const h = Math.max(0, Math.min(23, Math.floor(hour)));
  const m = Math.max(0, Math.min(59, Math.floor(minute)));
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function isOvernightShiftRange(startHHMM: string, endHHMM: string): boolean {
  return toMinutesOfDay(endHHMM) <= toMinutesOfDay(startHHMM);
}

/**
 * Mengecek apakah jam HH:MM berada di dalam rentang kerja shift [start, end] (inklusif kedua batas).
 * Mendukung shift lintas tengah malam (misal Shift 3: 23:00 - 07:30).
 */
export function isTimeWithinShiftRange(
  timeHHMM: string,
  startHHMM: string,
  endHHMM: string
): boolean {
  const cur = toMinutesOfDay(timeHHMM);
  const start = toMinutesOfDay(startHHMM);
  const end = toMinutesOfDay(endHHMM);
  if (start === end) return true;
  if (end > start) {
    return cur >= start && cur <= end;
  }
  // Overnight: 23:00..23:59 ATAU 00:00..07:30
  return cur >= start || cur <= end;
}

/**
 * Mengecek apakah jam (0..23) diperbolehkan dalam rentang [startHHMM, endHHMM].
 */
export function isHourAllowedInRange(
  hour: number,
  startHHMM: string,
  endHHMM: string
): boolean {
  const start = parseHHMM(startHHMM);
  const end = parseHHMM(endHHMM);
  const startMin = start.hour * 60 + start.minute;
  const endMin = end.hour * 60 + end.minute;
  if (startMin === endMin) return true;

  if (endMin > startMin) {
    return hour >= start.hour && hour <= end.hour;
  }
  // Overnight (contoh 23:00 - 07:30 -> jam 23 dan jam 00..07)
  return hour >= start.hour || hour <= end.hour;
}

/**
 * Mengecek apakah kombinasi (hour, minute) diperbolehkan dalam rentang [startHHMM, endHHMM].
 */
export function isMinuteAllowedForHour(
  hour: number,
  minute: number,
  startHHMM: string,
  endHHMM: string
): boolean {
  return isTimeWithinShiftRange(formatHHMM(hour, minute), startHHMM, endHHMM);
}

/**
 * Mengembalikan daftar menit valid (0..59) untuk sebuah jam tertentu dalam rentang shift,
 * dan otomatis menggeser menit ke batas valid terdekat bila menit saat ini di luar batas.
 * Contoh: Shift 1 (07:00-15:30), user dari 14:45 klik jam 15 -> otomatis geser ke 15:30.
 */
export function clampMinuteForHour(
  hour: number,
  desiredMinute: number,
  startHHMM: string,
  endHHMM: string
): number {
  if (isMinuteAllowedForHour(hour, desiredMinute, startHHMM, endHHMM)) {
    return desiredMinute;
  }

  let bestMin = 0;
  let bestDist = Infinity;
  for (let m = 0; m < 60; m++) {
    if (!isMinuteAllowedForHour(hour, m, startHHMM, endHHMM)) continue;
    const dist = Math.abs(m - desiredMinute);
    if (dist < bestDist) {
      bestDist = dist;
      bestMin = m;
    }
  }
  return bestMin;
}

/**
 * Menggeser jam HH:MM agar masuk ke rentang valid shift (mencari titik terdekat atau fallback ke work_start).
 */
export function clampTimeToShiftRange(
  timeHHMM: string,
  startHHMM: string,
  endHHMM: string
): string {
  const clean = normalizeHHMM(timeHHMM, normalizeHHMM(startHHMM, '07:00'));
  if (isTimeWithinShiftRange(clean, startHHMM, endHHMM)) {
    return clean;
  }

  const cur = toMinutesOfDay(clean);
  const start = toMinutesOfDay(startHHMM);
  const end = toMinutesOfDay(endHHMM);

  const circularDist = (a: number, b: number) => {
    const diff = Math.abs(a - b);
    return Math.min(diff, 1440 - diff);
  };

  return circularDist(cur, start) <= circularDist(cur, end)
    ? normalizeHHMM(startHHMM, '07:00')
    : normalizeHHMM(endHHMM, '15:30');
}

export function getShiftRuleByNumber(
  rules: readonly ShiftRuleConfig[],
  shiftNum: number
): ShiftRuleConfig {
  const code: ShiftCode =
    shiftNum === 2 ? 'SHIFT_2' : shiftNum === 3 ? 'SHIFT_3' : 'SHIFT_1';
  const found = rules.find((r) => r.shift_code === code);
  if (found) return found;
  return DEFAULT_SHIFT_RULES.find((r) => r.shift_code === code) || DEFAULT_SHIFT_RULES[0];
}

export function formatShiftRangeLabel(rule: ShiftRuleConfig): string {
  const ws = normalizeHHMM(rule.work_start, '07:00');
  const we = normalizeHHMM(rule.work_end, '15:30');
  return `${ws} - ${we} WIB`;
}

/**
 * Mengevaluasi seluruh shift yang SEDANG BERJALAN berdasarkan waktu absolut Server WIB
 * dan konfigurasi dinamis `shift_rules_config` (Section 1: Jam Shift).
 * - Di luar zona irisan: mengembalikan tepat 1 shift.
 * - Di dalam zona irisan (mis. 07:00-07:30, 15:00-15:30, 23:00-23:30): mengembalikan 2 shift.
 * - Shift 3 overnight (mis. 23:00-07:30): saat Server WIB di 00:00-07:30, operationalDate = kemarin!
 */
export function resolveRunningShiftsFromServerWib(
  rules: readonly ShiftRuleConfig[],
  serverWibDate: string,
  serverWibTimeShort: string
): RunningShiftEntry[] {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(serverWibDate) ? serverWibDate : '2026-12-24';
  const safeTime = normalizeHHMM(serverWibTimeShort, '08:00');
  const curMin = toMinutesOfDay(safeTime);
  const yesterday = addDaysToIsoDate(safeDate, -1);

  const orderedNums: Array<1 | 2 | 3> = [1, 2, 3];
  const running: RunningShiftEntry[] = [];

  for (const num of orderedNums) {
    const rule = getShiftRuleByNumber(rules, num);
    const ws = normalizeHHMM(rule.work_start, '07:00');
    const we = normalizeHHMM(rule.work_end, '15:30');

    if (isTimeWithinShiftRange(safeTime, ws, we)) {
      const overnight = isOvernightShiftRange(ws, we);
      const endMin = toMinutesOfDay(we);
      const opDate = overnight && curMin <= endMin ? yesterday : safeDate;
      running.push({
        shiftNum: num,
        shiftCode: rule.shift_code,
        operationalDate: opDate,
        rule,
      });
    }
  }

  // Fallback jika rentang konfigurasi punya celah kosong
  if (running.length === 0) {
    const r1 = getShiftRuleByNumber(rules, 1);
    const r2 = getShiftRuleByNumber(rules, 2);
    const r3 = getShiftRuleByNumber(rules, 3);
    const s1 = toMinutesOfDay(r1.work_start);
    const s2 = toMinutesOfDay(r2.work_start);
    const s3 = toMinutesOfDay(r3.work_start);
    if (curMin >= s1 && curMin < s2) {
      running.push({ shiftNum: 1, shiftCode: 'SHIFT_1', operationalDate: safeDate, rule: r1 });
    } else if (curMin >= s2 && curMin < s3) {
      running.push({ shiftNum: 2, shiftCode: 'SHIFT_2', operationalDate: safeDate, rule: r2 });
    } else {
      running.push({
        shiftNum: 3,
        shiftCode: 'SHIFT_3',
        operationalDate: curMin >= s3 ? safeDate : yesterday,
        rule: r3,
      });
    }
  }

  return running;
}

/**
 * Mencocokkan input form (Tanggal, Shift, Jam) terhadap shift berjalan berdasarkan Server WIB.
 * Mengembalikan RunningShiftEntry yang cocok apabila Tanggal, Shift, dan Jam masih sesuai
 * shift berjalan; atau `null` bila berbeda (misal Admin input tanggal/shift/jam lain).
 */
export function matchFormToRunningShift(params: {
  formDate: string;
  formShift: number;
  formTime: string;
  runningShifts: readonly RunningShiftEntry[];
}): RunningShiftEntry | null {
  const { formDate, formShift, formTime, runningShifts } = params;
  if (!formDate) return null;

  const matchedShift = runningShifts.find((rs) => rs.shiftNum === formShift);
  if (!matchedShift) return null;

  const ws = normalizeHHMM(matchedShift.rule.work_start, '07:00');
  const we = normalizeHHMM(matchedShift.rule.work_end, '15:30');
  if (!isTimeWithinShiftRange(formTime, ws, we)) {
    return null;
  }

  // Cocokkan tanggal operasional secara presisi (termasuk Shift 3 lintas tengah malam)
  if (formDate === matchedShift.operationalDate) {
    return matchedShift;
  }

  // Jika Shift 3 overnight dan user mengisi tanggal kalender dini hari (00:00..work_end),
  // tanggal operasionalnya adalah formDate - 1 hari.
  if (isOvernightShiftRange(ws, we) && toMinutesOfDay(formTime) <= toMinutesOfDay(we)) {
    const derivedOpDate = addDaysToIsoDate(formDate, -1);
    if (derivedOpDate === matchedShift.operationalDate) {
      return matchedShift;
    }
  }

  return null;
}
