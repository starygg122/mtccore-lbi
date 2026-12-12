/**
 * Konfigurasi default & helper normalisasi WhatsApp untuk Monitoring Suhu & Energi.
 * Nilai produksi utama diambil secara dinamis dari tabel `public.monitoring_wa_settings` di Supabase.
 */

export const PHOTO_CLARITY_WARNING_TEXT =
  'PERHATIAN: Ambil foto dengan jelas, fokus, dan pastikan angka pada display/gauge dapat terbaca. Kesalahan atau ketidakjelasan pengambilan foto akan tercatat di sistem.';

export const DEFAULT_ESCALATION_MESSAGE = 'Mohon tindak lanjut:';

export interface MonitoringWaContact {
  id: string;
  nama: string;
  no_wa: string;
  is_active: boolean;
}

export interface MonitoringWaSettings {
  setting_key: string;
  escalation_message: string;
  escalation_contacts: MonitoringWaContact[];
  updated_by_name?: string;
  updated_at?: string;
}

export const DEFAULT_WA_ESCALATION_CONTACTS: MonitoringWaContact[] = [
  { id: 'wa-pic-1', nama: 'PIC Eskalasi 1', no_wa: '6285771069539', is_active: true },
  { id: 'wa-pic-2', nama: 'PIC Eskalasi 2', no_wa: '6281388216361', is_active: true },
  { id: 'wa-pic-3', nama: 'PIC Eskalasi 3', no_wa: '6281225373038', is_active: true },
];

/**
 * Normalisasi nomor WhatsApp input (`08xxx`, `+62 8xxx`, `62-8xxx`) -> format bersih `628xxx`.
 */
export function normalizeWaPhoneNumber(raw: string): string {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('62')) return digits;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

export function formatAbnormalWaTags(
  contacts: ReadonlyArray<Pick<MonitoringWaContact, 'no_wa' | 'is_active'>>
): string {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const c of contacts) {
    if (!c.is_active) continue;
    const norm = normalizeWaPhoneNumber(c.no_wa);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    tags.push(`@${norm}`);
  }
  return tags.join(' ');
}
