import type { Sparepart } from '../../../hooks/useCmmsQueries';

export interface SimilarSparepartMatch {
  sparepart: Sparepart;
  score: number;
}

const STOP_TOKENS = new Set([
  'dan',
  'atau',
  'untuk',
  'dengan',
  'yang',
  'dari',
  'pada',
  'tipe',
  'type',
  'ukuran',
  'size',
  'baru',
  'unit',
  'mesin',
  'pompa',
  'pcs',
  'set',
  'batang',
  'meter',
  'roll',
  'pack',
  'mm',
  'cm',
]);

function tokenize(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOP_TOKENS.has(t));
}

/**
 * Pencarian cepat anti-duplikat ke Master Sparepart Gudang saat Teknisi mengetik
 * Nama Sparepart & Spesifikasi Teknis atau Part No. / Merek.
 */
export function findSimilarSpareparts(
  spareparts: Sparepart[],
  namaSpek: string,
  partNoMerk: string,
  maxResults = 2
): SimilarSparepartMatch[] {
  const cleanName = namaSpek.trim().toLowerCase();
  const cleanPart = partNoMerk.trim().toLowerCase();
  if (cleanName.length < 3 && cleanPart.length < 3) return [];

  const nameTokens = tokenize(cleanName);
  const partTokens = tokenize(cleanPart);
  const combinedTokens = Array.from(new Set([...nameTokens, ...partTokens]));

  if (combinedTokens.length === 0 && cleanPart.length < 3 && cleanName.length < 4) {
    return [];
  }

  const scored: SimilarSparepartMatch[] = [];

  for (const sp of spareparts) {
    const spCode = (sp.part_code || '').toLowerCase();
    const spSku = (sp.kode_sku_accurate || '').toLowerCase();
    const spName = (sp.part_name || '').toLowerCase();
    const spMerk = (sp.merk_spek || '').toLowerCase();
    const haystack = `${spCode} ${spSku} ${spName} ${spMerk}`;

    let score = 0;

    // Exact or substring match on Part No. / Merek
    if (cleanPart.length >= 3) {
      if (spCode === cleanPart || spSku === cleanPart || spMerk === cleanPart) {
        score += 100;
      } else if (
        spCode.includes(cleanPart) ||
        spSku.includes(cleanPart) ||
        spMerk.includes(cleanPart) ||
        spName.includes(cleanPart)
      ) {
        score += 60;
      }
    }

    // Substring match on Nama Sparepart
    if (cleanName.length >= 4) {
      if (spName === cleanName) {
        score += 100;
      } else if (spName.includes(cleanName) || (spName.length >= 4 && cleanName.includes(spName))) {
        score += 55;
      }
    }

    // Token overlap
    if (combinedTokens.length > 0) {
      let matchedTokens = 0;
      for (const tok of combinedTokens) {
        if (haystack.includes(tok)) {
          matchedTokens += 1;
        }
      }
      if (matchedTokens >= 2) {
        score += matchedTokens * 18;
      } else if (matchedTokens === 1 && combinedTokens.length === 1 && combinedTokens[0].length >= 5) {
        score += 25;
      }
    }

    if (score >= 25) {
      scored.push({ sparepart: sp, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxResults);
}
