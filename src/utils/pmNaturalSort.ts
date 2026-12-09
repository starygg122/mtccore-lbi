// ============================================================================
// Natural Alphanumeric Sorting Helper untuk Tabel PM (A–Z / Z–A & 0–xxx / xxx–0)
// ============================================================================

export type SortDirection = 'asc' | 'desc';

export interface TableSortState<K extends string = string> {
  key: K;
  dir: SortDirection;
}

const CHUNK_RE = /(\d+)/g;

/**
 * Membandingkan 2 nilai secara natural (angka dibanding sebagai angka murni,
 * teks dibanding case-insensitive bahasa Indonesia).
 * Contoh: "PM-2" < "PM-10" < "PM-284", dan 0 < 1 < 12 < 284.
 */
export function naturalCompare(
  a: string | number | boolean | null | undefined,
  b: string | number | boolean | null | undefined
): number {
  const aEmpty = a === null || a === undefined || a === '';
  const bEmpty = b === null || b === undefined || b === '';
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return 0;
    if (Number.isNaN(a)) return 1;
    if (Number.isNaN(b)) return -1;
    return a - b;
  }

  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return Number(a) - Number(b);
  }

  const strA = String(a).trim();
  const strB = String(b).trim();
  if (strA === strB) return 0;

  const partsA = strA.split(CHUNK_RE);
  const partsB = strB.split(CHUNK_RE);
  const maxLen = Math.max(partsA.length, partsB.length);

  for (let i = 0; i < maxLen; i++) {
    const pA = partsA[i] ?? '';
    const pB = partsB[i] ?? '';
    if (pA === pB) continue;

    const isNumA = pA !== '' && /^\d+$/.test(pA);
    const isNumB = pB !== '' && /^\d+$/.test(pB);

    if (isNumA && isNumB) {
      const diff = Number(pA) - Number(pB);
      if (diff !== 0) return diff;
      // Tie-break by length if leading zeros differ (e.g. "01" vs "001")
      if (pA.length !== pB.length) return pA.length - pB.length;
    } else {
      const cmp = pA.localeCompare(pB, 'id', { sensitivity: 'base' });
      if (cmp !== 0) return cmp;
    }
  }

  return strA.localeCompare(strB, 'id', { sensitivity: 'base' });
}

export function applySortDirection(cmp: number, dir: SortDirection): number {
  return dir === 'asc' ? cmp : -cmp;
}

export function toggleSortState<K extends string>(
  prev: TableSortState<K> | null,
  key: K,
  explicitDir?: SortDirection
): TableSortState<K> {
  if (explicitDir) {
    return { key, dir: explicitDir };
  }
  if (prev && prev.key === key) {
    return { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' };
  }
  return { key, dir: 'asc' };
}

export const PM_FREQUENCY_SORT_RANK: Record<string, number> = {
  Harian: 1,
  Mingguan: 2,
  '2 Mingguan': 3,
  Bulanan: 4,
  '2 Bulanan': 5,
  '3 Bulanan': 6,
  '6 Bulanan': 7,
  Tahunan: 8,
};

export function getFrequencyRank(freq: string | null | undefined): number {
  if (!freq) return 99;
  return PM_FREQUENCY_SORT_RANK[freq] ?? 50;
}
