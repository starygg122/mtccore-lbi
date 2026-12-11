import type { ShiftCode, ShiftRuleConfig } from '../store/useShiftSessionStore';
import type { MierukaStatusTone } from '../components/ui/StatusBadge';

export type OperationalShiftNo = 1 | 2 | 3;
export type TargetShiftValue = 0 | 1 | 2 | 3;

export const WORK_ORDER_OUTSTANDING_STATUSES = new Set([
  'Approval',
  'Open',
  'In Progress',
  'Waiting Part',
  'Kurang TTD',
]);

function toMinOfDay(hhmm: string): number {
  const [h, m] = String(hhmm || '00:00')
    .slice(0, 5)
    .split(':')
    .map((n) => Number(n) || 0);
  return h * 60 + m;
}

function inCircularRange(curMin: number, startMin: number, endMin: number): boolean {
  if (startMin === endMin) return false;
  if (startMin < endMin) return curMin >= startMin && curMin < endMin;
  return curMin >= startMin || curMin < endMin;
}

export function shiftCodeToNumber(code?: ShiftCode | string | null): OperationalShiftNo | null {
  if (code === 'SHIFT_1') return 1;
  if (code === 'SHIFT_2') return 2;
  if (code === 'SHIFT_3') return 3;
  return null;
}

/**
 * Menentukan shift operasional berjalan (1/2/3) berdasarkan sesi teknisi terpilih atau acuan Jam Shift WIB (Section 1).
 */
export function resolveCurrentOperationalShift(
  rules: ShiftRuleConfig[],
  wibTimeShort: string,
  sessionShiftCode?: ShiftCode | string | null,
  isAdmin = false
): OperationalShiftNo {
  if (!isAdmin) {
    const sessNo = shiftCodeToNumber(sessionShiftCode);
    if (sessNo) return sessNo;
  }

  const curMin = toMinOfDay(wibTimeShort);
  const r1 = rules.find((r) => r.shift_code === 'SHIFT_1');
  const r2 = rules.find((r) => r.shift_code === 'SHIFT_2');
  const r3 = rules.find((r) => r.shift_code === 'SHIFT_3');

  const s1Start = toMinOfDay(r1?.work_start || '07:00');
  const s2Start = toMinOfDay(r2?.work_start || '15:00');
  const s3Start = toMinOfDay(r3?.work_start || '23:00');

  if (inCircularRange(curMin, s1Start, s2Start)) return 1;
  if (inCircularRange(curMin, s2Start, s3Start)) return 2;
  return 3;
}

/**
 * Aturan visibilitas Target Shift:
 * - Admin / Super Admin dapat melihat seluruh item (0, 1, 2, 3) untuk monitoring & penjadwalan.
 * - Teknisi / Operator shift aktif hanya melihat item dengan Target Shift = 0 (Semua Shift) atau = Shift Aktif.
 */
export function isItemVisibleInShift(
  targetShift: number | null | undefined,
  activeShiftNo: OperationalShiftNo,
  canViewAll: boolean
): boolean {
  if (canViewAll) return true;
  const ts = Number(targetShift ?? 0);
  if (ts === 0) return true;
  return ts === activeShiftNo;
}

export function formatTargetShiftLabel(targetShift: number | null | undefined): string {
  const n = Number(targetShift ?? 0);
  if (n === 1) return 'Shift 1';
  if (n === 2) return 'Shift 2';
  if (n === 3) return 'Shift 3';
  return 'Semua Shift';
}

export function formatEscalationStatusBadge(
  status?: string | null
): { label: string; tone: MierukaStatusTone } | null {
  switch (status) {
    case 'MISSED':
      return { label: 'MISSED · Penalti KPI', tone: 'kritis' };
    case 'WAITING_ADMIN_RESCHEDULE':
      return { label: 'Menunggu Reschedule Admin', tone: 'waspada' };
    case 'HANDOVER_NEXT':
      return { label: 'Oper Shift (Excused)', tone: 'gold' };
    case 'RESCHEDULED':
      return { label: 'Dijadwalkan Ulang Admin', tone: 'normal' };
    default:
      return null;
  }
}
