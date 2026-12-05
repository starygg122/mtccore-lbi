// ============================================================================
// MTCCore LBI — Standar Format Tanggal, Bulan & Tahun (Wajib Seluruh Aplikasi)
// Aturan:
//  - Tahun & Bulan memakai angka
//  - Nama bulan memakai singkatan Bahasa Indonesia (Jan..Des)
//  - DILARANG format YYYY-MM (contoh: 2025-12 / 2026-10)
//  - Format periode bulan: "MM - Singkatan Bulan" (contoh: "12 - Des") atau "12 - Des 2025"
//  - Format tanggal: "DD MM-Singkatan YYYY" (contoh: "05 12-Des 2026")
// ============================================================================

export const SHORT_MONTHS_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

/**
 * Mengubah kode bulan 1..12 atau "12" menjadi "12 - Des".
 */
export function formatMonthShortId(monthNum: number | string): string {
  const m = Number(monthNum);
  if (!Number.isFinite(m) || m < 1 || m > 12) return String(monthNum || '-');
  const mm = String(Math.trunc(m)).padStart(2, '0');
  return `${mm} - ${SHORT_MONTHS_ID[Math.trunc(m) - 1]}`;
}

/**
 * Mengubah "YYYY-MM" atau ISO date "YYYY-MM-DD..." menjadi "MM - Singkatan YYYY" (contoh: "12 - Des 2025").
 * Jika input hanya bulan-tahun tanpa tahun yang valid, kembalikan fallback aman.
 */
export function formatMonthYearId(yearMonthOrIso?: string | null): string {
  if (!yearMonthOrIso) return '-';
  const raw = String(yearMonthOrIso).trim();
  const match = raw.match(/^(\d{4})-(\d{2})(?:-\d{2})?/);
  if (!match) return raw;
  const year = match[1];
  const monthIdx = Number(match[2]);
  if (monthIdx < 1 || monthIdx > 12) return raw;
  return `${match[2]} - ${SHORT_MONTHS_ID[monthIdx - 1]} ${year}`;
}

/**
 * Mengubah ISO date ("YYYY-MM-DD" atau timestamp) menjadi "DD MM-Singkatan YYYY" (contoh: "05 12-Des 2026").
 */
export function formatDateIdStandard(iso?: string | null): string {
  if (!iso) return '-';
  const raw = String(iso).trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const [, y, mm, dd] = match;
    const mIdx = Number(mm);
    const mon = mIdx >= 1 && mIdx <= 12 ? SHORT_MONTHS_ID[mIdx - 1] : mm;
    return `${dd} ${mm}-${mon} ${y}`;
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const dd = String(d.getDate()).padStart(2, '0');
  const mmNum = d.getMonth() + 1;
  const mm = String(mmNum).padStart(2, '0');
  return `${dd} ${mm}-${SHORT_MONTHS_ID[mmNum - 1]} ${d.getFullYear()}`;
}

/**
 * Mengubah timestamp menjadi "DD MM-Singkatan YYYY, HH:MM".
 */
export function formatDateTimeIdStandard(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const dd = String(d.getDate()).padStart(2, '0');
  const mmNum = d.getMonth() + 1;
  const mm = String(mmNum).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd} ${mm}-${SHORT_MONTHS_ID[mmNum - 1]} ${d.getFullYear()}, ${hh}:${min}`;
}

/**
 * Menggeser tanggal ISO ("YYYY-MM-DD") sebesar deltaDays (+1 / -1 hari).
 */
export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const match = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const base = match
    ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
    : new Date();
  base.setUTCDate(base.getUTCDate() + deltaDays);
  const y = base.getUTCFullYear();
  const m = String(base.getUTCMonth() + 1).padStart(2, '0');
  const d = String(base.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Menggeser periode bulan ("YYYY-MM") sebesar deltaMonths (+1 / -1 bulan).
 */
export function shiftYearMonth(ym: string, deltaMonths: number): string {
  const match = String(ym || '').match(/^(\d{4})-(\d{2})/);
  const now = new Date();
  const y0 = match ? Number(match[1]) : now.getFullYear();
  const m0 = match ? Number(match[2]) - 1 : now.getMonth();
  const dt = new Date(Date.UTC(y0, m0 + deltaMonths, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}
