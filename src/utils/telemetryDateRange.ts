export type TelemetryIntervalKey = 'day' | '1w' | '1m' | '3m' | '6m' | '1y' | 'custom';

export const TELEMETRY_INTERVAL_OPTIONS: Array<{
  key: TelemetryIntervalKey;
  label: string;
}> = [
  { key: 'day', label: '1D' },
  { key: '1w', label: '1W' },
  { key: '1m', label: '1M' },
  { key: '3m', label: '3M' },
  { key: '6m', label: '6M' },
  { key: '1y', label: '1Y' },
  { key: 'custom', label: 'Custom' },
];

export interface TelemetryDateRangeResult {
  startDate: string;
  endDate: string;
  rangeLabel: string;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonthGregorian(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

function parseIsoParts(iso: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12) return null;
  const maxDay = daysInMonthGregorian(year, month);
  if (day < 1 || day > maxDay) return null;
  return { year, month, day };
}

export function isValidIsoDate(iso: string): boolean {
  return parseIsoParts(iso) !== null;
}

function formatIsoParts(year: number, month: number, day: number): string {
  const yy = String(year).padStart(4, '0');
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Konversi tanggal Gregorian (YYYY-MM-DD) ke jumlah hari sejak epoch Unix (1970-01-01)
 * menggunakan aritmetika integer murni (Howard Hinnant), bebas objek Date dan zona waktu.
 */
function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDays(days: number): { year: number; month: number; day: number } {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  const year = y + (month <= 2 ? 1 : 0);
  return { year, month, day };
}

/**
 * Menambahkan/mengurangi hari pada tanggal ISO (YYYY-MM-DD) secara murni tanpa `new Date()`.
 */
export function addDaysIso(isoDate: string, deltaDays: number): string {
  const parts = parseIsoParts(isoDate);
  if (!parts) return isoDate;
  const nextDays = daysFromCivil(parts.year, parts.month, parts.day) + Math.trunc(deltaDays);
  const next = civilFromDays(nextDays);
  return formatIsoParts(next.year, next.month, next.day);
}

/**
 * Mengurangi N bulan kalender dari tanggal ISO (YYYY-MM-DD) tanpa `new Date()`.
 * Melakukan clamping tanggal ke akhir bulan target (mis. 2026-03-31 - 1 bln -> 2026-02-28).
 */
export function subtractMonthsIso(isoDate: string, months: number): string {
  const parts = parseIsoParts(isoDate);
  if (!parts) return isoDate;
  const totalMonths = parts.year * 12 + (parts.month - 1) - Math.trunc(months);
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = totalMonths - targetYear * 12 + 1;
  const maxDay = daysInMonthGregorian(targetYear, targetMonth);
  const targetDay = Math.min(parts.day, maxDay);
  return formatIsoParts(targetYear, targetMonth, targetDay);
}

/**
 * Menghitung rentang tanggal [startDate, endDate] secara terpusat berdasarkan `selectedDate`
 * sebagai titik akhir (anchor) untuk interval 1D, 1W, 1M, 3M, 6M, 1Y, atau Custom range.
 */
export function resolveTelemetryDateRange(params: {
  intervalKey: TelemetryIntervalKey;
  selectedDate: string;
  customStart?: string;
  customEnd?: string;
}): TelemetryDateRangeResult {
  const { intervalKey, selectedDate, customStart, customEnd } = params;

  if (intervalKey === 'custom') {
    const rawStart = customStart && isValidIsoDate(customStart) ? customStart : selectedDate;
    const rawEnd = customEnd && isValidIsoDate(customEnd) ? customEnd : selectedDate;
    const startDate = rawStart <= rawEnd ? rawStart : rawEnd;
    const endDate = rawStart <= rawEnd ? rawEnd : rawStart;
    return {
      startDate,
      endDate,
      rangeLabel: `${startDate}..${endDate}`,
    };
  }

  const endDate = selectedDate;
  let startDate = endDate;

  switch (intervalKey) {
    case 'day':
      startDate = endDate;
      break;
    case '1w':
      startDate = addDaysIso(endDate, -6);
      break;
    case '1m':
      startDate = subtractMonthsIso(endDate, 1);
      break;
    case '3m':
      startDate = subtractMonthsIso(endDate, 3);
      break;
    case '6m':
      startDate = subtractMonthsIso(endDate, 6);
      break;
    case '1y':
      startDate = subtractMonthsIso(endDate, 12);
      break;
  }

  return {
    startDate,
    endDate,
    rangeLabel: `${startDate}..${endDate}`,
  };
}
