import {
  evaluateMonitoringStatus,
  type MonitoringItem,
  type MonitoringStatusIsian,
} from '../hooks/useMonitoringQueries';

export type WaParsedValueKind = 'number' | 'off' | 'rusak' | 'empty' | 'text' | 'unknown';
export type WaDisplayStatus = MonitoringStatusIsian | 'Kosong' | 'Rusak';
export type WaBatchGroup = 'suhu' | 'energi';

export interface WaParsedRow {
  rowId: string;
  lineNumber: number;
  rawLabel: string;
  rawValue: string;
  batchGroup: WaBatchGroup;
  matchedItemId: string | null;
  matchedItemCode: string | null;
  matchedItemName: string | null;
  suggestedCode: string | null;
  value: number | null;
  valueText: string | null;
  isOff: boolean;
  isOutOfRange: boolean;
  dbStatus: MonitoringStatusIsian;
  displayStatus: WaDisplayStatus;
  catatan: string;
  unit: string;
  minVal: number | null;
  maxVal: number | null;
  valueKind: WaParsedValueKind;
  warning: string | null;
  ignored: boolean;
}

export interface WaParseResult {
  detectedDate: string | null;
  detectedShift: number | null;
  detectedTimeRange: string | null;
  hasSuhuBatch: boolean;
  hasEnergiBatch: boolean;
  rows: WaParsedRow[];
  unmatchedCount: number;
  warningCount: number;
}

/**
 * Daftar alias lapangan -> kode resmi `public.monitoring_items.code`.
 * Seluruh kunci sudah dalam bentuk ternormalisasi (lowercase, alfanumerik + spasi tunggal).
 */
const CODE_ALIASES: Record<string, string[]> = {
  // Format A — Suhu & Level
  REEFER_1: ['container reefer 1', 'reefer 1', 'con reefer 1', 'kontainer reefer 1', 'reefer1'],
  REEFER_2: ['container reefer 2', 'reefer 2', 'con reefer 2', 'kontainer reefer 2', 'reefer2'],
  REEFER_3: ['container reefer 3', 'reefer 3', 'con reefer 3', 'kontainer reefer 3', 'reefer3'],
  CS_KIRI: [
    'container cs 1',
    'container cs 1 kiri',
    'container cs1',
    'container cs kiri',
    'cs 1',
    'cs 1 kiri',
    'cs kiri',
    'cs1',
  ],
  CS_KANAN: [
    'container cs 2',
    'container cs 1 kanan',
    'container cs2',
    'container cs kanan',
    'cs 2',
    'cs 1 kanan',
    'cs kanan',
    'cs2',
  ],
  COLD_STORAGE_2: ['cold storage 2', 'coldstorage 2', 'cold storage2', 'cs storage 2'],
  CHRM: ['chrm', 'chiller raw material', 'chiller rm', 'ch rm'],
  CHD: ['chd', 'chiller daging', 'chiller finished good', 'chiller fg', 'chiller defrost', 'ch d'],
  CHP: ['chp', 'chiller produk', 'chiller product', 'chiller produksi', 'ch p'],
  ABC_1A: [
    'air blast chiller',
    'air blast chiller 1a',
    'air blast chiller 1',
    'abc 1a',
    'abc 1',
    'abc',
  ],
  ABF_1B: [
    'air blast freezer',
    'air blast freezer 1',
    'air blast freezer 1b',
    'abf 1b',
    'abf 1',
    'abf',
  ],
  ARISTON: ['ariston', 'water heater ariston', 'heater ariston', 'wh ariston'],
  ANTEROOM: ['anteroom', 'ante room', 'ruang anteroom', 'r anteroom'],
  MEAT_PREP: [
    'r meat preparasi',
    'meat preparasi',
    'ruang meat preparasi',
    'r meat prep',
    'meat prep',
  ],
  CHICKEN: ['r chiken', 'r chicken', 'chiken', 'chicken', 'ruang chicken', 'ruang chiken'],
  PREP_SAYUR: [
    'r preparasi sayur',
    'preparasi sayur',
    'r prep sayur',
    'prep sayur',
    'ruang preparasi sayur',
    'preparasi sayuran',
  ],
  FILLING: [
    'r fiiling sealing',
    'r filling sealing',
    'filling sealing',
    'fiiling sealing',
    'r filling',
    'r fiiling',
    'filling',
    'ruang filling sealing',
  ],
  CARTONING: ['r cartoning', 'cartoning', 'ruang cartoning', 'r kartoning', 'kartoning'],
  GUDANG_DRY: [
    'gudang dry storage',
    'dry storage',
    'gd dry storage',
    'gudang dry',
    'dry store',
  ],
  LVL_TANKI: [
    'level tanki stainles',
    'level tanki stainless',
    'level tangki stainles',
    'level tangki stainless',
    'tanki stainless',
    'tanki stainles',
    'lvl tanki',
  ],
  LVL_GT: ['level gt', 'lvl gt', 'ground tank', 'level ground tank'],
  LVL_RO: ['level ro', 'lvl ro', 'tanki ro', 'tangki ro'],
  PRESS_GAS: ['pressure gauge gas', 'pressure gas', 'press gas', 'tekanan gas'],

  // Format B — Energi Air & Gas
  WM_AIR_SUMUR: ['wm air sumur', 'water meter air sumur', 'air sumur'],
  WM_AIR_BERSIH_LBI: ['wm air bersih lbi', 'air bersih lbi'],
  WM_AIR_BERSIH_CJ: ['wm air bersih cj', 'air bersih cj'],
  WM_AIR_MINUM_LBI: ['wm air minum lbi', 'air minum lbi'],
  WM_AIR_MINUM_CJ: ['wm air minum cj', 'air minum cj'],
  WM_SUPLY_TANKI: [
    'wm suply tanki',
    'wm supply tanki',
    'wm suply tangki',
    'wm supply tangki',
    'suply tanki',
    'supply tanki',
  ],
  WM_OUT_WWTP: ['wm out wwtp', 'out wwtp', 'wm wwtp'],
  FM_GAS_PUSAT: ['fm gas pusat', 'flowmeter gas pusat', 'flow meter gas pusat', 'gas pusat'],
  FM_GAS_BOILER_CJ: [
    'fm gas boiler cj',
    'fm boiler cj',
    'flowmeter gas boiler cj',
    'gas boiler cj',
  ],
  FM_GAS_BOILER_LBI1: [
    'fm gas boiler lbi 1',
    'fm gas boiler lbi1',
    'fm boiler lbi 1',
    'fm boiler lbi1',
    'gas boiler lbi 1',
    'gas boiler lbi1',
  ],

  // Format B — Listrik kWh
  LBI1_BP: ['kwh lbi 1 bp', 'kwh lbi1 bp', 'lbi 1 bp', 'lbi1 bp'],
  LBI1_LBP: ['kwh lbi 1 lbp', 'kwh lbi1 lbp', 'lbi 1 lbp', 'lbi1 lbp'],
  LBI1_KVARH: ['kwh lbi 1 kvarh', 'kwh lbi1 kvarh', 'lbi 1 kvarh', 'lbi1 kvarh'],
  LBI2_BP: ['kwh lbi 2 bp', 'kwh lbi 2 g cj bp', 'kwh lbi2 bp', 'lbi 2 bp', 'lbi 2 g cj bp'],
  LBI2_LBP: ['kwh lbi 2 lbp', 'kwh lbi 2 g cj lbp', 'kwh lbi2 lbp', 'lbi 2 lbp', 'lbi 2 g cj lbp'],
  LBI2_KVARH: [
    'kwh lbi 2 kvarh',
    'kwh lbi 2 g cj kvarh',
    'kwh lbi2 kvarh',
    'lbi 2 kvarh',
    'lbi 2 g cj kvarh',
  ],
  PLN_BP: ['kwh pln pusat bp', 'kwh pln bp', 'pln pusat bp', 'pln bp'],
  PLN_LBP: ['kwh pln pusat lbp', 'kwh pln lbp', 'pln pusat lbp', 'pln lbp'],
  PLN_KVARH: ['kwh pln pusat kvarh', 'kwh pln kvarh', 'pln pusat kvarh', 'pln kvarh'],
  LVMDP_SEAWEED_T1: ['kwh seaweed t1', 'seaweed t1', 'lvmdp seaweed t1'],
  LVMDP_SEAWEED_T2: ['kwh seaweed t2', 'seaweed t2', 'lvmdp seaweed t2'],
  LVMDP_MANDU_T1: ['kwh mandu t1', 'mandu t1', 'lvmdp mandu t1'],
  LVMDP_MANDU_T2: ['kwh mandu t2', 'mandu t2', 'lvmdp mandu t2'],
  LVMDP_UTIL_T1: [
    'kwh utility basement t1',
    'kwh utility t1',
    'utility basement t1',
    'utility t1',
    'lvmdp util t1',
  ],
  LVMDP_UTIL_T2: [
    'kwh utility basement t2',
    'kwh utility t2',
    'utility basement t2',
    'utility t2',
    'lvmdp util t2',
  ],
  LVMDP_PP_T1: [
    'kwh pp basement t1',
    'kwh pp t1',
    'pp basement t1',
    'pp t1',
    'lvmdp pp t1',
  ],
  LVMDP_PP_T2: [
    'kwh pp basement t2',
    'kwh pp t2',
    'pp basement t2',
    'pp t2',
    'lvmdp pp t2',
  ],
};

const ALIAS_TO_CODE = new Map<string, string>();
for (const [code, aliases] of Object.entries(CODE_ALIASES)) {
  ALIAS_TO_CODE.set(normalizeKey(code), code);
  for (const a of aliases) {
    ALIAS_TO_CODE.set(normalizeKey(a), code);
  }
}

const ENERGI_PENUH_CODES = new Set<string>([
  'WM_AIR_SUMUR',
  'WM_AIR_BERSIH_LBI',
  'WM_AIR_BERSIH_CJ',
  'WM_AIR_MINUM_LBI',
  'WM_AIR_MINUM_CJ',
  'WM_SUPLY_TANKI',
  'WM_OUT_WWTP',
  'FM_GAS_PUSAT',
  'FM_GAS_BOILER_CJ',
  'FM_GAS_BOILER_LBI1',
  'LBI1_BP',
  'LBI1_LBP',
  'LBI1_KVARH',
  'LBI2_BP',
  'LBI2_LBP',
  'LBI2_KVARH',
  'PLN_BP',
  'PLN_LBP',
  'PLN_KVARH',
  'LVMDP_SEAWEED_T1',
  'LVMDP_SEAWEED_T2',
  'LVMDP_MANDU_T1',
  'LVMDP_MANDU_T2',
  'LVMDP_UTIL_T1',
  'LVMDP_UTIL_T2',
  'LVMDP_PP_T1',
  'LVMDP_PP_T2',
]);

const ID_MONTHS: Record<string, number> = {
  jan: 1,
  januari: 1,
  feb: 2,
  februari: 2,
  mar: 3,
  maret: 3,
  apr: 4,
  april: 4,
  mei: 5,
  may: 5,
  jun: 6,
  juni: 6,
  jul: 7,
  juli: 7,
  agu: 8,
  ags: 8,
  agustus: 8,
  aug: 8,
  sep: 9,
  sept: 9,
  september: 9,
  okt: 10,
  oktober: 10,
  oct: 10,
  nov: 11,
  november: 11,
  des: 12,
  desember: 12,
  dec: 12,
};

export function normalizeKey(input: string): string {
  return input
    .toLowerCase()
    .replace(/[*_`~]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Membersihkan emoji, simbol bullet WA, penomoran di awal baris, dan markdown bold/italic.
 */
function stripLeadingDecorations(line: string): string {
  return line
    .replace(/\uFE0F|\u200D|\u200B/g, '')
    .replace(/^[\s\-*•●◦▪▫◾◼◻◽►▸▹➤➢➣✓✔✅☑🔹🔸📌📍⚡💧🔥🌡📊📋]+/u, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/[*_`]/g, '')
    .trim();
}

/**
 * Deteksi tanggal dari berbagai format WA (DD-MM-YYYY, DD/MM/YYYY, YYYY-MM-DD, "4 Des 2026").
 */
function extractDateFromText(text: string): string | null {
  // Format YYYY-MM-DD atau YYYY/MM/DD
  const isoMatch = text.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Format DD-MM-YYYY atau DD/MM/YYYY (umum di laporan WA Indonesia)
  const dmyMatch = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Format DD-MM-YY
  const dmyShort = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})\b/);
  if (dmyShort) {
    const d = Number(dmyShort[1]);
    const m = Number(dmyShort[2]);
    const y = 2000 + Number(dmyShort[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Format "4 Desember 2026" / "04 Des 2026"
  const textMonth = text.match(/\b(\d{1,2})\s+([a-zA-Z]+)\s+(20\d{2})\b/);
  if (textMonth) {
    const d = Number(textMonth[1]);
    const monthNum = ID_MONTHS[textMonth[2].toLowerCase()];
    const y = Number(textMonth[3]);
    if (monthNum && d >= 1 && d <= 31) {
      return `${y}-${String(monthNum).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  return null;
}

type KwhParentContext =
  | 'LBI1'
  | 'LBI2'
  | 'PLN'
  | 'LVMDP_ROOT'
  | 'LVMDP_SEAWEED'
  | 'LVMDP_MANDU'
  | 'LVMDP_UTIL'
  | 'LVMDP_PP'
  | null;

function detectKwhParentContext(cleanedLabel: string): KwhParentContext {
  const k = normalizeKey(cleanedLabel);
  if (!k) return null;

  if (k.includes('lvmdp') && !k.includes('seaweed') && !k.includes('mandu') && !k.includes('util') && !k.includes('pp')) {
    return 'LVMDP_ROOT';
  }
  if (k.includes('lbi 1') || k.includes('lbi1')) return 'LBI1';
  if (k.includes('lbi 2') || k.includes('lbi2') || k.includes('g cj') || k.includes('gcj')) return 'LBI2';
  if (k.includes('pln')) return 'PLN';
  if (k.includes('seaweed')) return 'LVMDP_SEAWEED';
  if (k.includes('mandu')) return 'LVMDP_MANDU';
  if (k.includes('utility') || k.includes('utilitas')) return 'LVMDP_UTIL';
  if (/\bpp\b/.test(k) && (k.includes('kwh') || k.includes('basement') || k === 'pp')) {
    return 'LVMDP_PP';
  }
  return null;
}

function resolveSubMetricCode(parent: KwhParentContext, subKeyRaw: string): string | null {
  const sub = normalizeKey(subKeyRaw);
  if (!parent || !sub) return null;

  if (parent === 'LBI1' || parent === 'LBI2' || parent === 'PLN') {
    if (sub === 'bp' || sub === 'kwh bp') return `${parent}_BP`;
    if (sub === 'lbp' || sub === 'kwh lbp') return `${parent}_LBP`;
    if (sub === 'kvarh' || sub === 'kvar' || sub === 'kwh kvarh') return `${parent}_KVARH`;
    return null;
  }

  if (
    parent === 'LVMDP_SEAWEED' ||
    parent === 'LVMDP_MANDU' ||
    parent === 'LVMDP_UTIL' ||
    parent === 'LVMDP_PP'
  ) {
    if (sub === 't1' || sub === 't 1') return `${parent}_T1`;
    if (sub === 't2' || sub === 't 2') return `${parent}_T2`;
    return null;
  }

  return null;
}

function getParentLabel(parent: KwhParentContext): string {
  switch (parent) {
    case 'LBI1':
      return 'Kwh LBI-1';
    case 'LBI2':
      return 'Kwh LBI-2 (G.CJ)';
    case 'PLN':
      return 'Kwh PLN pusat';
    case 'LVMDP_SEAWEED':
      return 'Kwh Seaweed';
    case 'LVMDP_MANDU':
      return 'Kwh Mandu';
    case 'LVMDP_UTIL':
      return 'Kwh Utility (Basement)';
    case 'LVMDP_PP':
      return 'Kwh PP (Basement)';
    default:
      return '';
  }
}

/**
 * Mencocokkan nama titik dari WA ke master `MonitoringItem` aktif di database.
 */
function matchMonitoringItem(
  rawLabel: string,
  items: MonitoringItem[],
  itemByCode: Map<string, MonitoringItem>,
  itemByNormName: Map<string, MonitoringItem>,
  forcedCode?: string | null
): { item: MonitoringItem | null; suggestedCode: string | null } {
  if (forcedCode) {
    const found = itemByCode.get(forcedCode) ?? null;
    return { item: found, suggestedCode: forcedCode };
  }

  const normLabel = normalizeKey(rawLabel);
  if (!normLabel) return { item: null, suggestedCode: null };

  // 1. Exact alias lookup -> official code
  const aliasedCode = ALIAS_TO_CODE.get(normLabel);
  if (aliasedCode) {
    return {
      item: itemByCode.get(aliasedCode) ?? null,
      suggestedCode: aliasedCode,
    };
  }

  // 2. Exact normalized DB name lookup
  const exactDb = itemByNormName.get(normLabel);
  if (exactDb) {
    return { item: exactDb, suggestedCode: exactDb.code };
  }

  // 3. Exact normalized DB code lookup
  const exactCode = itemByCode.get(rawLabel.trim().toUpperCase());
  if (exactCode) {
    return { item: exactCode, suggestedCode: exactCode.code };
  }

  // 4. Token-overlap fuzzy match (khusus typo ringan seperti "fiiling", "stainles", "chiken")
  const tokens = normLabel.split(' ').filter((t) => t.length >= 2);
  if (tokens.length > 0) {
    let bestItem: MonitoringItem | null = null;
    let bestScore = 0;

    for (const candidate of items) {
      if (!candidate.is_active) continue;
      const candKey = normalizeKey(candidate.name);
      const candTokens = candKey.split(' ').filter((t) => t.length >= 2);
      if (candTokens.length === 0) continue;

      let hits = 0;
      for (const tok of tokens) {
        if (candTokens.some((ct) => ct === tok || ct.startsWith(tok) || tok.startsWith(ct))) {
          hits += 1;
        }
      }
      const score = (2 * hits) / (tokens.length + candTokens.length);
      if (score > bestScore) {
        bestScore = score;
        bestItem = candidate;
      }
    }

    if (bestItem && bestScore >= 0.72) {
      return { item: bestItem, suggestedCode: bestItem.code };
    }
  }

  return { item: null, suggestedCode: null };
}

/**
 * Menormalisasi nilai mentah WA menjadi angka/teks/status sesuai aturan bisnis & constraint DB.
 */
export function evaluateParsedValue(
  rawValueInput: string,
  matchedItem: MonitoringItem | null,
  suggestedCode: string | null
): {
  value: number | null;
  valueText: string | null;
  isOff: boolean;
  isOutOfRange: boolean;
  dbStatus: MonitoringStatusIsian;
  displayStatus: WaDisplayStatus;
  catatan: string;
  valueKind: WaParsedValueKind;
  warning: string | null;
} {
  const cleanedRaw = rawValueInput
    .replace(/\uFE0F|\u200D|\u200B/g, '')
    .replace(/[*_`]/g, '')
    .trim();

  // 1. Kosong / strip "-" / "(kosong)"
  if (
    cleanedRaw === '' ||
    /^[-–—]+$/.test(cleanedRaw) ||
    /^\(?\s*(kosong|belum\s*diisi|n\/?a|nil|none)\s*\)?$/i.test(cleanedRaw)
  ) {
    return {
      value: null,
      valueText: 'Kosong',
      isOff: false,
      isOutOfRange: false,
      dbStatus: 'Normal',
      displayStatus: 'Kosong',
      catatan: cleanedRaw === '-' ? 'Data kosong (-)' : 'Data kosong / belum diisi',
      valueKind: 'empty',
      warning: null,
    };
  }

  // 2. OFF / "- off" / "mati"
  if (/^[-–—\s]*(off|mati|non\s*aktif|nonaktif|standby\s*off)[-–—\s]*$/i.test(cleanedRaw)) {
    return {
      value: null,
      valueText: null,
      isOff: true,
      isOutOfRange: false,
      dbStatus: 'OFF',
      displayStatus: 'OFF',
      catatan: 'Unit OFF',
      valueKind: 'off',
      warning: null,
    };
  }

  // 3. Kerusakan lapangan (contoh: "wm rusk", "wm rusak", "rusak", "error")
  if (
    /\b(wm\s*rusk|wm\s*rusak|rusk|rusak|eror|error|err|trouble|pecah|bocor|broken|mati\s*total)\b/i.test(
      cleanedRaw
    )
  ) {
    const isWm = /wm/i.test(cleanedRaw) || (suggestedCode || '').startsWith('WM_');
    const note = isWm ? 'WM Rusak' : `Rusak (${cleanedRaw})`;
    return {
      value: null,
      valueText: isWm ? 'WM Rusak' : 'Rusak',
      isOff: false,
      isOutOfRange: true,
      dbStatus: 'Bahaya',
      displayStatus: 'Rusak',
      catatan: note,
      valueKind: 'rusak',
      warning: null,
    };
  }

  // 4. Dropdown warna (Merah, Kuning, Hijau, Biru)
  const colorMatch = cleanedRaw.match(/^(merah|kuning|hijau|biru)$/i);
  if (colorMatch) {
    const label =
      colorMatch[1].charAt(0).toUpperCase() + colorMatch[1].slice(1).toLowerCase();
    return {
      value: null,
      valueText: label,
      isOff: false,
      isOutOfRange: false,
      dbStatus: 'Normal',
      displayStatus: 'Normal',
      catatan: '',
      valueKind: 'text',
      warning: null,
    };
  }

  // 5. Normalisasi angka (contoh: "- 17.8°C" -> -17.8, "036688.711" -> 36688.711, "100%" -> 100)
  let numStr = cleanedRaw
    .replace(/°\s*[cCfF]?/g, '')
    .replace(/\b(kwh|kvarh|kvar|m3|m³|psi|bar|celcius|celsius|c)\b/gi, '')
    .replace(/%/g, '')
    .replace(/[–—]/g, '-')
    .replace(/^\s*([+-])\s+(\d)/, '$1$2')
    .replace(/\s+/g, '')
    .trim();

  // Tangani pemisah desimal koma Indonesia (mis. "-17,8" -> "-17.8", "1.234,5" -> "1234.5")
  if (numStr.includes(',') && numStr.includes('.')) {
    if (numStr.lastIndexOf(',') > numStr.lastIndexOf('.')) {
      numStr = numStr.replace(/\./g, '').replace(',', '.');
    } else {
      numStr = numStr.replace(/,/g, '');
    }
  } else if (numStr.includes(',')) {
    numStr = numStr.replace(',', '.');
  }

  if (/^[+-]?\d+(\.\d+)?$/.test(numStr)) {
    const parsed = Number(numStr);
    if (Number.isFinite(parsed)) {
      const code = matchedItem?.code || suggestedCode || '';
      const isLevelColorPct = code === 'LVL_TANKI' || code === 'LVL_GT';
      const isLevelRo = code === 'LVL_RO';

      let dbStatus: MonitoringStatusIsian = 'Normal';
      if (matchedItem && matchedItem.tipe_input === 'angka') {
        dbStatus = evaluateMonitoringStatus(matchedItem, String(parsed), false);
      }

      const valueText = isLevelColorPct
        ? `${parsed}%`
        : isLevelRo
        ? String(parsed)
        : null;

      return {
        value: parsed,
        valueText,
        isOff: false,
        isOutOfRange: dbStatus === 'Bahaya',
        dbStatus,
        displayStatus: dbStatus,
        catatan: isLevelColorPct ? `Level ${parsed}%` : '',
        valueKind: 'number',
        warning: null,
      };
    }
  }

  // 6. Teks tidak dikenal — tandai warning agar Admin periksa manual (Poka-Yoke)
  return {
    value: null,
    valueText: cleanedRaw,
    isOff: false,
    isOutOfRange: false,
    dbStatus: 'Normal',
    displayStatus: 'Normal',
    catatan: cleanedRaw,
    valueKind: 'unknown',
    warning: `Format nilai "${cleanedRaw}" tidak dikenali sebagai angka/OFF/Rusak`,
  };
}

/**
 * Mengurai pasangan inline sub-parameter seperti:
 * "BP: 2424.55 | LBP: 11615.02 | Kvarh: 6258.35"
 * atau "T1: 560700.5 | T2: 86701.5"
 * atau "BP 2424.55, LBP 11615.02"
 */
function parseInlineSubMetrics(
  parent: KwhParentContext,
  rhsText: string
): Array<{ subKey: string; code: string; rawVal: string }> {
  const results: Array<{ subKey: string; code: string; rawVal: string }> = [];
  if (!parent) return results;

  const isTri = parent === 'LBI1' || parent === 'LBI2' || parent === 'PLN';
  const pattern = isTri
    ? /\b(KVARH|KVAR|LBP|BP)\s*(?:[:=]|->)?\s*([^|,;/]+?)(?=\s*(?:[|,;/]|$|\b(?:KVARH|KVAR|LBP|BP)\b))/gi
    : /\b(T\s*1|T\s*2)\s*(?:[:=]|->)?\s*([^|,;/]+?)(?=\s*(?:[|,;/]|$|\b(?:T\s*1|T\s*2)\b))/gi;

  let match: RegExpExecArray | null;
  while ((match = pattern.exec(rhsText)) !== null) {
    const subKey = match[1].replace(/\s+/g, '').toUpperCase();
    const rawVal = match[2].trim();
    const code = resolveSubMetricCode(parent, subKey);
    if (code) {
      results.push({ subKey, code, rawVal });
    }
  }

  return results;
}

/**
 * Parser cerdas laporan rutin WhatsApp Monitoring Suhu & Energi.
 * Mendukung Format A (Suhu & Level per Shift), Format B (Energi Air, Gas, kWh BP/LBP/Kvarh & LVMDP T1/T2),
 * maupun gabungan keduanya dalam satu kali tempel.
 */
export function parseWaMonitoringReport(
  rawText: string,
  items: MonitoringItem[]
): WaParseResult {
  const itemByCode = new Map<string, MonitoringItem>();
  const itemByNormName = new Map<string, MonitoringItem>();
  for (const it of items) {
    itemByCode.set(it.code.toUpperCase(), it);
    itemByNormName.set(normalizeKey(it.name), it);
  }

  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  let detectedDate: string | null = null;
  let detectedShift: number | null = null;
  let detectedTimeRange: string | null = null;
  let currentParent: KwhParentContext = null;
  let currentSectionHint: WaBatchGroup | null = null;

  const rows: WaParsedRow[] = [];
  let rowCounter = 0;

  const pushRow = (params: {
    lineNumber: number;
    rawLabel: string;
    rawValue: string;
    forcedCode?: string | null;
  }) => {
    const { item, suggestedCode } = matchMonitoringItem(
      params.rawLabel,
      items,
      itemByCode,
      itemByNormName,
      params.forcedCode
    );

    const evaluated = evaluateParsedValue(params.rawValue, item, suggestedCode);

    const effectiveCode = item?.code || suggestedCode || '';
    const batchGroup: WaBatchGroup =
      item?.jenis_shift === 'penuh' || ENERGI_PENUH_CODES.has(effectiveCode)
        ? 'energi'
        : item?.category === 'suhu' || item?.jenis_shift === 'sebagian'
        ? 'suhu'
        : currentSectionHint ?? 'suhu';

    let warning = evaluated.warning;
    if (!item) {
      warning = suggestedCode
        ? `Kode "${suggestedCode}" belum terdaftar di master database — pilih manual atau jalankan migrasi SQL.`
        : 'Nama titik tidak cocok dengan master database — pilih titik manual atau abaikan.';
    }

    rowCounter += 1;
    rows.push({
      rowId: `wa-row-${rowCounter}`,
      lineNumber: params.lineNumber,
      rawLabel: params.rawLabel,
      rawValue: params.rawValue,
      batchGroup,
      matchedItemId: item?.id ?? null,
      matchedItemCode: item?.code ?? null,
      matchedItemName: item?.name ?? null,
      suggestedCode,
      value: evaluated.value,
      valueText: evaluated.valueText,
      isOff: evaluated.isOff,
      isOutOfRange: evaluated.isOutOfRange,
      dbStatus: evaluated.dbStatus,
      displayStatus: evaluated.displayStatus,
      catatan: evaluated.catatan,
      unit: item?.unit || '',
      minVal: item?.min_val ?? null,
      maxVal: item?.max_val ?? null,
      valueKind: evaluated.valueKind,
      warning,
      ignored: false,
    });
  };

  for (let i = 0; i < lines.length; i += 1) {
    const lineNumber = i + 1;
    const rawLine = lines[i].trim();
    if (!rawLine) continue;

    // Lewati garis pemisah dekoratif seperti "=== ... ===" atau "------"
    if (/^[=\-_~*#]{3,}$/.test(rawLine)) continue;

    const cleaned = stripLeadingDecorations(rawLine);
    if (!cleaned) continue;

    // Deteksi header bagian (mis. "[BAGIAN 1: MONITORING RUTIN SUHU...]" atau "[BAGIAN 2: MONITORING WAJIB ENERGI...]")
    if (
      /^\[.*\]$/.test(cleaned) ||
      /^===.*===$/.test(rawLine) ||
      /^(laporan|monitoring|checklist|data gabungan|bagian\s*\d)/i.test(cleaned)
    ) {
      if (/\b(energi|energy|kwh|listrik|water\s*meter|air\s*&\s*gas)\b/i.test(cleaned) && !/\bsuhu\b/i.test(cleaned)) {
        currentSectionHint = 'energi';
      } else if (/\bsuhu\b/i.test(cleaned) && !/\benergi\b/i.test(cleaned)) {
        currentSectionHint = 'suhu';
      }
      const d = extractDateFromText(cleaned);
      if (d && !detectedDate) detectedDate = d;
      const sh = cleaned.match(/\bshift\s*[:=]?\s*([1-3])\b/i);
      if (sh && !detectedShift) detectedShift = Number(sh[1]);
      continue;
    }

    // Deteksi baris metadata header: Tgl / Tanggal / Shift / Jam (bisa digabung dengan "|")
    if (/^(tgl|tanggal|date|hari|shift|jam|waktu|petugas|teknisi|pic)\b/i.test(cleaned)) {
      const d = extractDateFromText(cleaned);
      if (d && !detectedDate) detectedDate = d;

      const sh = cleaned.match(/\bshift\s*[:=]?\s*([1-3])\b/i);
      if (sh && !detectedShift) detectedShift = Number(sh[1]);

      const jamMatch = cleaned.match(
        /\b(?:jam|waktu)\s*[:=]?\s*(\d{1,2}[:.]\d{2}(?:\s*(?:-|s\/?d|sampai)\s*\d{1,2}[:.]\d{2})?)/i
      );
      if (jamMatch) {
        const jamVal = jamMatch[1].replace(/\./g, ':');
        if (!detectedTimeRange) detectedTimeRange = jamVal;
      }
      continue;
    }

    // Deteksi baris inline dengan panah "->" (mis. "Kwh LBI-1 -> BP: 2424.55 | LBP: 11615.02 | Kvarh: 6258.35")
    const arrowIdx = cleaned.indexOf('->');
    if (arrowIdx > 0) {
      const lhs = cleaned.slice(0, arrowIdx).trim();
      const rhs = cleaned.slice(arrowIdx + 2).trim();
      const parent = detectKwhParentContext(lhs);
      if (parent && parent !== 'LVMDP_ROOT') {
        currentParent = parent;
        currentSectionHint = 'energi';
        const subs = parseInlineSubMetrics(parent, rhs);
        if (subs.length > 0) {
          for (const sub of subs) {
            pushRow({
              lineNumber,
              rawLabel: `${lhs} (${sub.subKey})`,
              rawValue: sub.rawVal,
              forcedCode: sub.code,
            });
          }
          continue;
        }
      }
    }

    // Pisahkan Label : Nilai (prioritas ":" lalu "=")
    const sepMatch = cleaned.match(/^([^:=]+?)\s*[:=]\s*(.*)$/);
    if (sepMatch) {
      const labelPart = sepMatch[1].trim();
      const valuePart = sepMatch[2].trim();

      // Cek apakah ini baris sub-parameter di bawah parent kWh (mis. "BP : 2424.55" atau "T1 : 560700.5")
      const subCode = resolveSubMetricCode(currentParent, labelPart);
      if (subCode) {
        currentSectionHint = 'energi';
        pushRow({
          lineNumber,
          rawLabel: `${getParentLabel(currentParent)} (${labelPart.toUpperCase()})`,
          rawValue: valuePart,
          forcedCode: subCode,
        });
        continue;
      }

      // Cek apakah ini header kWh yang diakhiri titik dua kosong (mis. "Kwh Meter LVMDP 2 CJ:" atau "Kwh LBI-1:")
      const parentFromLabel = detectKwhParentContext(labelPart);
      if (parentFromLabel) {
        currentParent = parentFromLabel;
        currentSectionHint = 'energi';
        if (!valuePart) {
          continue;
        }
        // Atau inline seperti "Kwh LBI-1 : BP 2424.55 | LBP 11615.02 | Kvarh 6258.35"
        if (parentFromLabel !== 'LVMDP_ROOT') {
          const subs = parseInlineSubMetrics(parentFromLabel, valuePart);
          if (subs.length > 0) {
            for (const sub of subs) {
              pushRow({
                lineNumber,
                rawLabel: `${labelPart} (${sub.subKey})`,
                rawValue: sub.rawVal,
                forcedCode: sub.code,
              });
            }
            continue;
          }
        }
      } else {
        // Jika baris biasa non-sub-kWh, reset parent agar sub-baris berikutnya tidak salah konteks
        const keyCheck = normalizeKey(labelPart);
        if (!['bp', 'lbp', 'kvarh', 'kvar', 't1', 't2'].includes(keyCheck)) {
          currentParent = null;
        }
      }

      pushRow({
        lineNumber,
        rawLabel: labelPart,
        rawValue: valuePart,
      });
      continue;
    }

    // Tidak ada ":" — cek apakah ini baris header grup kWh / LVMDP (mis. "Kwh LBI-1", "Kwh Seaweed", "Kwh Meter LVMDP 2 CJ")
    const parentOnly = detectKwhParentContext(cleaned);
    if (parentOnly) {
      currentParent = parentOnly;
      currentSectionHint = 'energi';
      continue;
    }

    // Cek pola sub-parameter tanpa titik dua (mis. "BP 2424.55" atau "T1 560700.5")
    const subNoColon = cleaned.match(/^(KVARH|KVAR|LBP|BP|T\s*1|T\s*2)\s+(.+)$/i);
    if (subNoColon && currentParent && currentParent !== 'LVMDP_ROOT') {
      const subKey = subNoColon[1].replace(/\s+/g, '').toUpperCase();
      const subCode = resolveSubMetricCode(currentParent, subKey);
      if (subCode) {
        pushRow({
          lineNumber,
          rawLabel: `${getParentLabel(currentParent)} (${subKey})`,
          rawValue: subNoColon[2].trim(),
          forcedCode: subCode,
        });
        continue;
      }
    }

    // Lewati baris salam/catatan pendek non-data (mis. "Selamat pagi", "Terima kasih", "Berikut laporan...")
    if (
      /^(selamat|assalam|waalaikum|berikut|terima\s*kasih|thanks|noted|mohon|izin|lapor|catatan|nb\b)/i.test(
        cleaned
      )
    ) {
      continue;
    }

    // Cek pola "Nama Titik - angka/off" tanpa ":" (mis. "Container reefer 1 -17.8°C")
    if (cleaned.length <= 160) {
      const spaceValMatch = cleaned.match(
        /^([a-zA-Z0-9.()&/\s]{2,}?)\s+([+-]?\s*\d+(?:[.,]\d+)?\s*(?:°\s*[cC]|%|m3|m³|kWh|PSI)?|off|wm\s*rusk|wm\s*rusak)$/i
      );
      if (spaceValMatch) {
        pushRow({
          lineNumber,
          rawLabel: spaceValMatch[1].trim(),
          rawValue: spaceValMatch[2].trim(),
        });
      }
    }
  }

  const hasSuhuBatch = rows.some((r) => r.batchGroup === 'suhu');
  const hasEnergiBatch = rows.some((r) => r.batchGroup === 'energi');
  const unmatchedCount = rows.filter((r) => !r.matchedItemId && !r.ignored).length;
  const warningCount = rows.filter((r) => Boolean(r.warning) && !r.ignored).length;

  return {
    detectedDate,
    detectedShift,
    detectedTimeRange,
    hasSuhuBatch,
    hasEnergiBatch,
    rows,
    unmatchedCount,
    warningCount,
  };
}

/**
 * Mengevaluasi ulang status satu baris saat Admin mengganti mapping titik secara manual di tabel pratinjau.
 */
export function remapParsedRow(
  row: WaParsedRow,
  newItem: MonitoringItem | null
): WaParsedRow {
  const evaluated = evaluateParsedValue(row.rawValue, newItem, newItem?.code ?? row.suggestedCode);
  return {
    ...row,
    matchedItemId: newItem?.id ?? null,
    matchedItemCode: newItem?.code ?? null,
    matchedItemName: newItem?.name ?? null,
    batchGroup: newItem
      ? newItem.jenis_shift === 'penuh'
        ? 'energi'
        : 'suhu'
      : row.batchGroup,
    value: evaluated.value,
    valueText: evaluated.valueText,
    isOff: evaluated.isOff,
    isOutOfRange: evaluated.isOutOfRange,
    dbStatus: evaluated.dbStatus,
    displayStatus: evaluated.displayStatus,
    catatan: row.catatan || evaluated.catatan,
    unit: newItem?.unit || '',
    minVal: newItem?.min_val ?? null,
    maxVal: newItem?.max_val ?? null,
    valueKind: evaluated.valueKind,
    warning: newItem
      ? evaluated.warning
      : 'Nama titik belum dipetakan — pilih titik database atau abaikan.',
  };
}

export const WA_SAMPLE_REPORT = `Tgl : 4-12-2026 | Shift : 1 | Jam : 7:00
◼ Container reefer 1 : - 17.8°C
◼ Container reefer 2 : -18.5°C
◼ Container reefer 3 : off
◼ Container Cs 1 : off
◼ Container Cs 2 : off
◼ Chrm : 7°C
◼ Chd : 12°C
◼ Chp : 15.9°C
◼ Cold storage 2 : -13°C
◼ Air Blast Chiller : 6.3°C
◼ Air blast Freezer 1 : -17.5°C
◼ Ariston : 31°C
◼ Anteroom : off
◼ R.meat Preparasi : off
◼ R.chiken : off
◼ R.Preparasi Sayur : 25.3°C
◼ R.fiiling & Sealing : 23.7°C
◼ R cartoning :
◼ Gudang Dry storage : -
◼ Level Tanki Stainles : 100%
◼ Level GT : 0%
◼ Level RO : 100%

[MONITORING ENERGI 06:30 - 07:30]
◼ WM Air sumur : 01126
◼ WM Air Bersih LBI : 09170
◼ WM Air bersih CJ : 02916
◼ WM Air Minum LBI : 01206
◼ WM Air Minum CJ : 0171
◼ WM Suply Tanki : wm rusk
◼ WM Out WWTP : 01624
◼ FM Gas Pusat : 036688.711
◼ FM Gas Boiler cj : 0514631
◼ Kwh LBI-1 -> BP: 2424.55 | LBP: 11615.02 | Kvarh: 6258.35
◼ Kwh LBI-2 (G.CJ) -> BP: 759.73 | LBP: 4120.25 | Kvarh: 2016.36
◼ Kwh PLN pusat -> BP: 537.47 | LBP: 2693.37 | Kvarh: 1548.65
◼ Kwh Meter LVMDP 2 CJ:
  * Kwh Seaweed -> T1: 560700.5 | T2: 86701.5
  * Kwh Mandu -> T1: 175717.3 | T2: 34837.8
  * Kwh Utility (Basement) -> T1: 546198.1 | T2: 111852.7
  * Kwh PP (Basement) -> T1: 114146.6 | T2: 23927.6`;
