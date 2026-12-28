// ============================================================================
// Smart Typo-Tolerant Multi-Word Search Utility (Zero Dependencies, O(n) Fast)
// Mendukung:
// 1. Multi-kata bebas urutan ("exhaust sparepart", "rm03 exha")
// 2. Toleransi typo ringan berbasis Damerau-Levenshtein (transposisi huruf
//    bersebelahan dihitung jarak 1, mis. "exhaust" <-> "exhasut")
// 3. Presisi ketat untuk token kode/angka (mis. "rm03" tidak cocok "rm04")
// 4. Ekstraksi rentang indeks kecocokan untuk komponen HighlightText
// ============================================================================

export interface HighlightRange {
  start: number;
  end: number;
}

const WORD_REGEX = /[a-z0-9]+/gi;
const MAX_SEARCH_TOKENS = 12;
const MAX_FUZZY_TOKEN_LEN = 32;

/**
 * Pecah query menjadi daftar token pencarian unik (lowercase, trim, dibatasi agar aman dari input ekstrem).
 */
export function tokenizeSearchQuery(query: string | null | undefined): string[] {
  const clean = String(query || '').trim().toLowerCase();
  if (!clean) return [];
  const raw = clean.split(/\s+/).filter(Boolean);
  if (raw.length <= 1) return raw;
  return Array.from(new Set(raw)).slice(0, MAX_SEARCH_TOKENS);
}

/**
 * Normalisasi kode bertanda hubung ringan (mis. "rm-03" -> "rm03", "lbi2-b" -> "lbi2b").
 */
function compactAlnum(value: string): string {
  return value.replace(/[^a-z0-9]+/g, '');
}

/**
 * Apakah token layak menggunakan pencocokan typo-tolerant (fuzzy)?
 * - Hanya token murni huruf minimal 4 karakter (agar kode seperti "rm03", "lbi1", "ac"
 *   tidak pernah salah cocok ke kode bernomor lain).
 */
function isFuzzyEligibleToken(token: string): boolean {
  return (
    token.length >= 4 &&
    token.length <= MAX_FUZZY_TOKEN_LEN &&
    /^[a-z]+$/.test(token)
  );
}

/**
 * Batas jarak edit maksimal (Damerau-Levenshtein / OSA) yang ketat namun nyaman:
 * - Panjang 4..7 -> maksimal jarak 1 (mencakup 1 transposisi "exhaust" <-> "exhasut",
 *   1 huruf hilang "exhast", 1 huruf berlebih "exhausst", atau 1 salah ketik "exhoust").
 * - Panjang >= 8 -> maksimal jarak 2 (dengan syarat huruf pertama atau 2 huruf awal relevan).
 */
function getMaxEditDistance(tokenLen: number): number {
  if (tokenLen >= 8) return 2;
  if (tokenLen >= 4) return 1;
  return 0;
}

/**
 * Hitung jarak Damerau-Levenshtein terbatas (Optimal String Alignment) dengan early exit.
 * Mengembalikan `maxDist + 1` segera jika jarak pasti melebihi `maxDist`.
 */
export function boundedDamerauLevenshtein(a: string, b: string, maxDist: number): number {
  const lenA = a.length;
  const lenB = b.length;
  if (a === b) return 0;
  if (maxDist <= 0 || lenA > 64 || lenB > 64) return maxDist + 1;
  if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
  if (lenA === 0) return lenB <= maxDist ? lenB : maxDist + 1;
  if (lenB === 0) return lenA <= maxDist ? lenA : maxDist + 1;

  // Matriks kecil (panjang kata mesin umumnya <= 20 char)
  const d: number[][] = Array.from({ length: lenA + 1 }, () => new Array<number>(lenB + 1).fill(0));
  for (let i = 0; i <= lenA; i++) d[i][0] = i;
  for (let j = 0; j <= lenB; j++) d[0][j] = j;

  for (let i = 1; i <= lenA; i++) {
    let rowMin = maxDist + 1;
    const chA = a.charCodeAt(i - 1);
    for (let j = 1; j <= lenB; j++) {
      const chB = b.charCodeAt(j - 1);
      const cost = chA === chB ? 0 : 1;
      let val = Math.min(
        d[i - 1][j] + 1, // hapus
        d[i][j - 1] + 1, // sisip
        d[i - 1][j - 1] + cost // ganti
      );
      if (
        i > 1 &&
        j > 1 &&
        chA === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === chB
      ) {
        const transposition = d[i - 2][j - 2] + 1;
        if (transposition < val) val = transposition;
      }
      d[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }

  return d[lenA][lenB];
}

/**
 * Cek apakah satu `word` (huruf kecil) cocok secara typo-tolerant terhadap `token`.
 * Mengembalikan panjang prefix kata yang cocok (untuk highlight akurat), atau 0 jika tidak cocok.
 */
function matchFuzzyWordLength(word: string, token: string): number {
  if (!isFuzzyEligibleToken(token)) return 0;
  if (!word || word.length < 3) return 0;

  const tLen = token.length;
  const maxDist = getMaxEditDistance(tLen);
  if (maxDist <= 0) return 0;

  // 1. Bandingkan kata penuh bila panjang berdekatan
  if (Math.abs(word.length - tLen) <= maxDist) {
    const dist = boundedDamerauLevenshtein(token, word, maxDist);
    if (dist <= maxDist) {
      // Untuk jarak 2 pada kata panjang (>=8), pastikan setidaknya 1 dari 2 huruf awal cocok
      // agar tidak terjadi false positive pada dua kata yang benar-benar berbeda
      if (dist <= 1 || word[0] === token[0] || word[1] === token[0] || word[0] === token[1]) {
        return word.length;
      }
    }
  }

  // 2. Bandingkan prefix kata (mis. ketik "exhasut" terhadap "exhausting", atau "compres" terhadap "compressor")
  if (word.length > tLen) {
    const prefix = word.slice(0, tLen);
    const prefixMaxDist = tLen >= 6 ? 1 : 1;
    const dist = boundedDamerauLevenshtein(token, prefix, prefixMaxDist);
    if (dist <= prefixMaxDist) {
      // Pastikan huruf pertama cocok (atau transposisi 2 huruf awal) untuk prefix match
      if (
        prefix[0] === token[0] ||
        (prefix[0] === token[1] && prefix[1] === token[0])
      ) {
        return tLen;
      }
    }
  }

  return 0;
}

/**
 * Evaluasi apakah sebuah record (kumpulan field teks) cocok dengan query pencarian cerdas:
 * - Setiap token dalam query WAJIB cocok di minimal satu field (multi-kata bebas urutan).
 * - Tiap token mencoba exact substring match -> compact alphanumeric match (untuk kode seperti RM-03/LBI2-B) ->
 *   typo-tolerant Damerau-Levenshtein match per kata.
 */
export function matchesSmartSearch(
  query: string | null | undefined,
  fields: ReadonlyArray<string | null | undefined>
): boolean {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return true;

  const nonEmptyLower: string[] = [];
  for (const f of fields) {
    if (!f) continue;
    const lower = String(f).trim().toLowerCase();
    if (lower) nonEmptyLower.push(lower);
  }
  if (nonEmptyLower.length === 0) return false;

  const combined = nonEmptyLower.join(' ');
  let cachedCompact: string | null = null;
  let cachedWords: string[] | null = null;

  for (const token of tokens) {
    // 1. Fast path: exact substring match
    if (combined.includes(token)) continue;

    // 2. Compact code match (mis. "rm-03" cocok "rm03", "lbi2b" cocok "lbi2-b")
    const compactTok = compactAlnum(token);
    if (compactTok.length >= 2 && (compactTok !== token || /[-_/]/.test(combined))) {
      if (cachedCompact === null) {
        cachedCompact = nonEmptyLower.map(compactAlnum).join(' ');
      }
      if (cachedCompact.includes(compactTok)) continue;
    }

    // 3. Typo-tolerant match per kata (Damerau-Levenshtein ringan)
    if (isFuzzyEligibleToken(token)) {
      if (cachedWords === null) {
        cachedWords = combined.match(WORD_REGEX) || [];
      }
      let fuzzyMatched = false;
      for (const word of cachedWords) {
        if (matchFuzzyWordLength(word, token) > 0) {
          fuzzyMatched = true;
          break;
        }
      }
      if (fuzzyMatched) continue;
    }

    return false;
  }

  return true;
}

/**
 * Menemukan rentang indeks potongan teks di `text` yang cocok dengan token-token `query`
 * (termasuk kecocokan typo-tolerant dan kode bertanda hubung) untuk kebutuhan Highlight.
 */
export function findSmartHighlightRanges(
  text: string,
  query: string | null | undefined
): HighlightRange[] {
  if (!text) return [];
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return [];

  const lowerText = text.toLowerCase();
  const ranges: HighlightRange[] = [];

  for (const token of tokens) {
    let foundExact = false;

    // 1. Cari seluruh kecocokan substring exact
    let searchPos = 0;
    while (searchPos < lowerText.length) {
      const idx = lowerText.indexOf(token, searchPos);
      if (idx === -1) break;
      ranges.push({ start: idx, end: idx + token.length });
      foundExact = true;
      searchPos = idx + Math.max(1, token.length);
    }

    if (foundExact) continue;

    // 2. Cari kecocokan kode tanpa tanda hubung (mis. query "rm03" pada teks "RM-03", atau "lbi2b" pada "LBI2-B")
    const compactTok = compactAlnum(token);
    if (compactTok.length >= 2) {
      // Peta indeks karakter alfanumerik ke posisi asli pada string
      const alnumChars: string[] = [];
      const origIndices: number[] = [];
      for (let i = 0; i < lowerText.length; i++) {
        const ch = lowerText[i];
        if (/[a-z0-9]/.test(ch)) {
          alnumChars.push(ch);
          origIndices.push(i);
        }
      }
      const compactText = alnumChars.join('');
      const cIdx = compactText.indexOf(compactTok);
      if (cIdx !== -1) {
        const origStart = origIndices[cIdx];
        const origEnd = origIndices[cIdx + compactTok.length - 1] + 1;
        ranges.push({ start: origStart, end: origEnd });
        continue;
      }
    }

    // 3. Cari kecocokan typo-tolerant per kata
    if (isFuzzyEligibleToken(token)) {
      WORD_REGEX.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = WORD_REGEX.exec(lowerText)) !== null) {
        const word = match[0];
        const matchLen = matchFuzzyWordLength(word, token);
        if (matchLen > 0) {
          ranges.push({
            start: match.index,
            end: match.index + matchLen,
          });
        }
      }
    }
  }

  if (ranges.length <= 1) return ranges;

  // Urutkan dan gabungkan rentang yang tumpang tindih
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: HighlightRange[] = [ranges[0]];
  for (let i = 1; i < ranges.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = ranges[i];
    if (curr.start <= prev.end) {
      if (curr.end > prev.end) prev.end = curr.end;
    } else {
      merged.push({ ...curr });
    }
  }

  return merged;
}
