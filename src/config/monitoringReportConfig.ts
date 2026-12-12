/**
 * Konfigurasi standar laporan Monitoring Suhu & Energi (MTCCore LBI).
 * Daftar nomor WhatsApp eskalasi disimpan terpusat di sini agar mudah diperbarui.
 */

export const PHOTO_CLARITY_WARNING_TEXT =
  'PERHATIAN: Ambil foto dengan jelas, fokus, dan pastikan angka pada display/gauge dapat terbaca. Kesalahan atau ketidakjelasan pengambilan foto akan tercatat di sistem.';

export const MONITORING_ABNORMAL_WA_TAGS = [
  '6285771069539',
  '6281388216361',
  '6281225373038',
] as const;

export function formatAbnormalWaTags(tags: readonly string[] = MONITORING_ABNORMAL_WA_TAGS): string {
  return tags
    .map((raw) => raw.replace(/[^\d]/g, '').trim())
    .filter(Boolean)
    .map((num) => `@${num}`)
    .join(' ');
}
