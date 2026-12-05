export type DocPrefix = 'PR' | 'PO' | 'RO';

export interface DocNumberParts {
  year: string;
  month: string; // '01'..'12'
  seq: string;   // manual input e.g. '1' or '0001'
}

export const CURRENT_CALENDAR_YEAR = new Date().getFullYear();

export function createDefaultDocParts(dateIso?: string): DocNumberParts {
  if (dateIso && /^\d{4}-\d{2}-\d{2}$/.test(dateIso)) {
    return {
      year: dateIso.slice(0, 4),
      month: dateIso.slice(5, 7),
      seq: '',
    };
  }
  const now = new Date();
  return {
    year: String(now.getFullYear()),
    month: String(now.getMonth() + 1).padStart(2, '0'),
    seq: '',
  };
}

/**
 * Menggabungkan bagian Tahun, Bulan, dan Nomor menjadi format baku:
 * `PR-YYYY/MM/0000`, `PO-YYYY/MM/0000`, atau `RO-YYYY/MM/0000`.
 * Jika `seq` kosong, mengembalikan string kosong.
 */
export function formatSegmentedDocNumber(prefix: DocPrefix, parts: DocNumberParts): string {
  const rawSeq = parts.seq.trim();
  if (!rawSeq) return '';
  const padded = /^\d+$/.test(rawSeq) ? rawSeq.padStart(4, '0') : rawSeq.toUpperCase();
  const yr = parts.year || String(CURRENT_CALENDAR_YEAR);
  const mo = (parts.month || '01').padStart(2, '0');
  return `${prefix}-${yr}/${mo}/${padded}`;
}

export function parseDocNumberToParts(value: string, fallbackDate?: string): DocNumberParts {
  const m = value.trim().match(/^(?:PR|PO|RO)-(\d{4})\/(\d{2})\/(.+)$/i);
  if (m) {
    return { year: m[1], month: m[2], seq: m[3] };
  }
  return createDefaultDocParts(fallbackDate);
}
