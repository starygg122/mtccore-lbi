import type { MonitoringItem, TelemetryHistoryPoint } from '../hooks/useMonitoringQueries';

export type EnergyUtilityGroup = 'water' | 'gas' | 'electricity_kwh' | 'electricity_kvarh';
export type FormulaOp = '+' | '-' | '*' | '/';
export type FormulaSourceType = 'item' | 'formula' | 'constant';
export type FormulaRole = 'total' | 'area' | 'breakdown' | 'custom';

export interface FormulaTerm {
  id: string;
  op: FormulaOp;
  sourceType: FormulaSourceType;
  refCode: string;
  multiplier: number;
  constantValue?: number;
}

export interface EnergyFormulaDef {
  id: string;
  name: string;
  utility: EnergyUtilityGroup;
  role: FormulaRole;
  unit: 'm³' | 'kWh' | 'kVArh';
  isBuiltIn?: boolean;
  description?: string;
  terms: FormulaTerm[];
}

export const DEFAULT_KVARH_SAFE_LIMIT_FACTOR = 0.62;

export interface EnergyTariffConfig {
  waterPerM3: number | null;
  gasPerM3: number | null;
  electricityBpPerKwh: number | null;
  electricityLbpPerKwh: number | null;
  electricityPerKvarh: number | null;
  kvarhSafeLimitFactor: number;
}

export type EnergyCtFactors = Record<string, number>;

export const DEFAULT_ENERGY_TARIFFS: EnergyTariffConfig = {
  waterPerM3: null,
  gasPerM3: null,
  electricityBpPerKwh: null,
  electricityLbpPerKwh: null,
  electricityPerKvarh: null,
  kvarhSafeLimitFactor: DEFAULT_KVARH_SAFE_LIMIT_FACTOR,
};

export const COST_INFO_TOOLTIP =
  'Jika ingin menampilkan estimasi biaya penggunaan energi, masukkan angka nilai Rupiah per satuan energi (Air m³, Gas m³, Listrik BP, LBP, dan kVArh).';

/**
 * Konversi tipe data ketat ke angka finite JavaScript (mencegah string concatenation "+").
 * Menangani pemisah ribuan titik/koma maupun desimal Indonesia secara aman tanpa parseFloat yang memotong angka.
 */
export function toStrictFiniteNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim().replace(/\s+/g, '');
    if (!trimmed) return null;
    const dotCount = (trimmed.match(/\./g) || []).length;
    const commaCount = (trimmed.match(/,/g) || []).length;

    let normalized = trimmed;
    if (commaCount > 0 && dotCount > 0) {
      normalized =
        trimmed.lastIndexOf(',') > trimmed.lastIndexOf('.')
          ? trimmed.replace(/\./g, '').replace(',', '.')
          : trimmed.replace(/,/g, '');
    } else if (commaCount > 1 && dotCount === 0) {
      normalized = trimmed.replace(/,/g, '');
    } else if (dotCount > 1 && commaCount === 0) {
      normalized = trimmed.replace(/\./g, '');
    } else if (commaCount === 1 && dotCount === 0) {
      normalized = trimmed.replace(',', '.');
    }

    if (!/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(normalized)) return null;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const coerced = Number(raw);
  return Number.isFinite(coerced) ? coerced : null;
}

export function toStrictZeroNumber(raw: unknown): number {
  return toStrictFiniteNumber(raw) ?? 0;
}

/**
 * Mengidentifikasi apakah kode meteran adalah meter LISTRIK (kWh / kVArh).
 * Faktor CT HANYA boleh dikalikan pada meter Listrik — TIDAK PERNAH pada Air maupun Gas.
 */
export function isElectricityMeterCode(code: string): boolean {
  const up = String(code || '').trim().toUpperCase();
  if (!up) return false;
  if (
    up.startsWith('WM_') ||
    up.startsWith('FM_GAS') ||
    up.startsWith('LVL_') ||
    up.startsWith('PRESS_')
  ) {
    return false;
  }
  return (
    up.startsWith('LBI1_') ||
    up.startsWith('LBI2_') ||
    up.startsWith('PLN_') ||
    up.startsWith('LVMDP_') ||
    up.includes('KWH') ||
    up.includes('KVARH') ||
    up.includes('LISTRIK')
  );
}

/**
 * Menghitung jumlah hari inklusif dalam rentang [startDate, endDate] (minimal 1 hari).
 * Contoh: 05/12..05/12 = 1 hari; 01/12..07/12 = 7 hari.
 */
export function computeInclusiveIntervalDays(startDate: string, endDate: string): number {
  const parseUtc = (iso: string): number | null => {
    const parts = String(iso || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
    return Date.UTC(parts[0], parts[1] - 1, parts[2]);
  };
  const sMs = parseUtc(startDate);
  const eMs = parseUtc(endDate);
  if (sMs === null || eMs === null) return 1;
  const diff = Math.round((eMs - sMs) / 86_400_000) + 1;
  return Math.max(1, diff);
}

/**
 * Deteksi apakah catatan menandakan reset / penggantian meter fisik secara eksplisit.
 * Bila TIDAK eksplisit, penurunan angka stand dianggap anomali/typo dan ditangani via Carry-Forward.
 */
export function isExplicitMeterResetNote(note?: string | null): boolean {
  const text = String(note || '').trim();
  if (!text) return false;
  return /\b(reset|ganti\s*meter|meter\s*baru|pergantian\s*meter|rollover)\b/i.test(text);
}

/**
 * Kode indikator non-kumulatif (level % dan pressure PSI) yang tidak masuk perhitungan konsumsi Shift 3.
 */
export const ENERGY_SUPPORT_NON_CUMULATIVE_CODES = new Set([
  'LVL_TANKI',
  'LVL_GT',
  'LVL_RO',
  'PRESS_GAS',
]);

/**
 * Rumus standar resmi Utilitas PT Laukita Bersama Indonesia:
 * - Air: LBI 1 (Bersih + Minum) + LBI 2 / CJ (Bersih + Minum)
 * - Gas: Total = FM Gas Pusat; Boiler = Boiler CJ + Boiler LBI 1; Produksi = Pusat - Boiler; LBI 1 = Produksi + Boiler LBI 1; LBI 2 = Boiler CJ (satuan m³)
 * - Listrik: kWh terpisah dari kVArh; T1 = LBP, T2 = BP; PLN Pusat disediakan sebagai metrik custom/referensi yang bebas diubah/digabung.
 */
export const DEFAULT_ENERGY_FORMULAS: EnergyFormulaDef[] = [
  // === WATER (m³) ===
  {
    id: 'water_lbi1',
    name: 'Produksi LBI 1',
    utility: 'water',
    role: 'area',
    unit: 'm³',
    isBuiltIn: true,
    description: 'WM Air Bersih LBI + WM Air Minum LBI',
    terms: [
      { id: 'w1-1', op: '+', sourceType: 'item', refCode: 'WM_AIR_BERSIH_LBI', multiplier: 1 },
      { id: 'w1-2', op: '+', sourceType: 'item', refCode: 'WM_AIR_MINUM_LBI', multiplier: 1 },
    ],
  },
  {
    id: 'water_lbi2',
    name: 'Produksi LBI 2 (CJ)',
    utility: 'water',
    role: 'area',
    unit: 'm³',
    isBuiltIn: true,
    description: 'WM Air Bersih CJ + WM Air Minum CJ (LBI 2 = Gedung CJ)',
    terms: [
      { id: 'w2-1', op: '+', sourceType: 'item', refCode: 'WM_AIR_BERSIH_CJ', multiplier: 1 },
      { id: 'w2-2', op: '+', sourceType: 'item', refCode: 'WM_AIR_MINUM_CJ', multiplier: 1 },
    ],
  },
  {
    id: 'water_total',
    name: 'Total Water LBI',
    utility: 'water',
    role: 'total',
    unit: 'm³',
    isBuiltIn: true,
    description: 'Total Produksi LBI 1 + Total Produksi LBI 2',
    terms: [
      { id: 'wt-1', op: '+', sourceType: 'formula', refCode: 'water_lbi1', multiplier: 1 },
      { id: 'wt-2', op: '+', sourceType: 'formula', refCode: 'water_lbi2', multiplier: 1 },
    ],
  },

  // === GAS (m³) ===
  {
    id: 'gas_total',
    name: 'Total Gas LBI',
    utility: 'gas',
    role: 'total',
    unit: 'm³',
    isBuiltIn: true,
    description: 'FM Gas Pusat',
    terms: [{ id: 'gt-1', op: '+', sourceType: 'item', refCode: 'FM_GAS_PUSAT', multiplier: 1 }],
  },
  {
    id: 'gas_boiler',
    name: 'FM Gas Boiler',
    utility: 'gas',
    role: 'breakdown',
    unit: 'm³',
    isBuiltIn: true,
    description: 'FM Gas Boiler CJ + FM Gas Boiler LBI 1',
    terms: [
      { id: 'gb-1', op: '+', sourceType: 'item', refCode: 'FM_GAS_BOILER_CJ', multiplier: 1 },
      { id: 'gb-2', op: '+', sourceType: 'item', refCode: 'FM_GAS_BOILER_LBI1', multiplier: 1 },
    ],
  },
  {
    id: 'gas_produksi',
    name: 'FM Produksi',
    utility: 'gas',
    role: 'breakdown',
    unit: 'm³',
    isBuiltIn: true,
    description: 'FM Gas Pusat - (FM Boiler CJ + FM Boiler LBI 1)',
    terms: [
      { id: 'gp-1', op: '+', sourceType: 'item', refCode: 'FM_GAS_PUSAT', multiplier: 1 },
      { id: 'gp-2', op: '-', sourceType: 'item', refCode: 'FM_GAS_BOILER_CJ', multiplier: 1 },
      { id: 'gp-3', op: '-', sourceType: 'item', refCode: 'FM_GAS_BOILER_LBI1', multiplier: 1 },
    ],
  },
  {
    id: 'gas_lbi1',
    name: 'Gas LBI 1',
    utility: 'gas',
    role: 'area',
    unit: 'm³',
    isBuiltIn: true,
    description: 'FM Produksi + FM Boiler LBI 1',
    terms: [
      { id: 'g1-1', op: '+', sourceType: 'formula', refCode: 'gas_produksi', multiplier: 1 },
      { id: 'g1-2', op: '+', sourceType: 'item', refCode: 'FM_GAS_BOILER_LBI1', multiplier: 1 },
    ],
  },
  {
    id: 'gas_lbi2',
    name: 'Gas LBI 2 (CJ)',
    utility: 'gas',
    role: 'area',
    unit: 'm³',
    isBuiltIn: true,
    description: 'FM Gas Boiler CJ',
    terms: [
      { id: 'g2-1', op: '+', sourceType: 'item', refCode: 'FM_GAS_BOILER_CJ', multiplier: 1 },
    ],
  },

  // === ELECTRICITY — ENERGI AKTIF (kWh) ===
  {
    id: 'elec_lbi1_kwh',
    name: 'Listrik LBI 1',
    utility: 'electricity_kwh',
    role: 'area',
    unit: 'kWh',
    isBuiltIn: true,
    description: 'kWh LBI-1 (BP + LBP)',
    terms: [
      { id: 'e1-1', op: '+', sourceType: 'item', refCode: 'LBI1_BP', multiplier: 1 },
      { id: 'e1-2', op: '+', sourceType: 'item', refCode: 'LBI1_LBP', multiplier: 1 },
    ],
  },
  {
    id: 'elec_lbi2_kwh',
    name: 'Listrik LBI 2 (CJ)',
    utility: 'electricity_kwh',
    role: 'area',
    unit: 'kWh',
    isBuiltIn: true,
    description: 'Gedung CJ (BP+LBP) + Seaweed + Mandu + Utility + PP (T1=LBP, T2=BP)',
    terms: [
      { id: 'e2-1', op: '+', sourceType: 'item', refCode: 'LBI2_BP', multiplier: 1 },
      { id: 'e2-2', op: '+', sourceType: 'item', refCode: 'LBI2_LBP', multiplier: 1 },
      { id: 'e2-3', op: '+', sourceType: 'item', refCode: 'LVMDP_SEAWEED_T1', multiplier: 1 },
      { id: 'e2-4', op: '+', sourceType: 'item', refCode: 'LVMDP_SEAWEED_T2', multiplier: 1 },
      { id: 'e2-5', op: '+', sourceType: 'item', refCode: 'LVMDP_MANDU_T1', multiplier: 1 },
      { id: 'e2-6', op: '+', sourceType: 'item', refCode: 'LVMDP_MANDU_T2', multiplier: 1 },
      { id: 'e2-7', op: '+', sourceType: 'item', refCode: 'LVMDP_UTIL_T1', multiplier: 1 },
      { id: 'e2-8', op: '+', sourceType: 'item', refCode: 'LVMDP_UTIL_T2', multiplier: 1 },
      { id: 'e2-9', op: '+', sourceType: 'item', refCode: 'LVMDP_PP_T1', multiplier: 1 },
      { id: 'e2-10', op: '+', sourceType: 'item', refCode: 'LVMDP_PP_T2', multiplier: 1 },
    ],
  },
  {
    id: 'elec_total_kwh',
    name: 'Total Listrik LBI',
    utility: 'electricity_kwh',
    role: 'total',
    unit: 'kWh',
    isBuiltIn: true,
    description: 'Total kWh LBI 1 + Total kWh LBI 2 (dapat diubah di Setting Rumus)',
    terms: [
      { id: 'et-1', op: '+', sourceType: 'formula', refCode: 'elec_lbi1_kwh', multiplier: 1 },
      { id: 'et-2', op: '+', sourceType: 'formula', refCode: 'elec_lbi2_kwh', multiplier: 1 },
    ],
  },
  {
    id: 'elec_pln_ref',
    name: 'kWh PLN Pusat (Custom / Referensi)',
    utility: 'electricity_kwh',
    role: 'custom',
    unit: 'kWh',
    isBuiltIn: true,
    description: 'Dipisah terukur karena pemetaan PLN Pusat dapat disesuaikan lewat Setting Rumus',
    terms: [
      { id: 'ep-1', op: '+', sourceType: 'item', refCode: 'PLN_BP', multiplier: 1 },
      { id: 'ep-2', op: '+', sourceType: 'item', refCode: 'PLN_LBP', multiplier: 1 },
    ],
  },

  // === ELECTRICITY — ENERGI REAKTIF (kVArh) ===
  {
    id: 'elec_lbi1_kvarh',
    name: 'Energi Reaktif LBI 1 (kVArh)',
    utility: 'electricity_kvarh',
    role: 'area',
    unit: 'kVArh',
    isBuiltIn: true,
    description: 'Energi reaktif kVArh LBI-1',
    terms: [{ id: 'kv1-1', op: '+', sourceType: 'item', refCode: 'LBI1_KVARH', multiplier: 1 }],
  },
  {
    id: 'elec_lbi2_kvarh',
    name: 'Energi Reaktif LBI 2 (kVArh)',
    utility: 'electricity_kvarh',
    role: 'area',
    unit: 'kVArh',
    isBuiltIn: true,
    description: 'kVArh LBI-2 (G.CJ) + kVArh PLN Pusat',
    terms: [
      { id: 'kv2-1', op: '+', sourceType: 'item', refCode: 'LBI2_KVARH', multiplier: 1 },
      { id: 'kv2-2', op: '+', sourceType: 'item', refCode: 'PLN_KVARH', multiplier: 1 },
    ],
  },
  {
    id: 'elec_total_kvarh',
    name: 'Total kVArh LBI',
    utility: 'electricity_kvarh',
    role: 'total',
    unit: 'kVArh',
    isBuiltIn: true,
    description: 'Akumulasi energi reaktif kVArh (terpisah dari kWh)',
    terms: [
      { id: 'kvt-1', op: '+', sourceType: 'formula', refCode: 'elec_lbi1_kvarh', multiplier: 1 },
      { id: 'kvt-2', op: '+', sourceType: 'formula', refCode: 'elec_lbi2_kvarh', multiplier: 1 },
    ],
  },
];

export function isKvarhItem(item: Pick<MonitoringItem, 'code' | 'name' | 'unit'>): boolean {
  const c = (item.code || '').toUpperCase();
  const n = (item.name || '').toLowerCase();
  const u = (item.unit || '').toLowerCase();
  return c.includes('KVARH') || n.includes('kvarh') || u.includes('var');
}

export function getDisplayEnergyUnit(item: Pick<MonitoringItem, 'code' | 'name' | 'unit'>): string {
  if (isKvarhItem(item)) return 'kVArh';
  return item.unit || '';
}

/**
 * Mapping tarif resmi LVMDP 2 CJ: T1 = LBP, T2 = BP.
 */
export function getElectricityTariffBand(code: string): 'BP' | 'LBP' | 'KVARH' | null {
  const up = (code || '').toUpperCase();
  if (up.includes('KVARH')) return 'KVARH';
  if (up.endsWith('_LBP') || up.endsWith('_T1')) return 'LBP';
  if (up.endsWith('_BP') || up.endsWith('_T2')) return 'BP';
  return null;
}

export function getElectricityTariffBadge(code: string): string | null {
  const up = (code || '').toUpperCase();
  if (up.includes('KVARH')) return 'kVArh';
  if (up.endsWith('_T1')) return 'LBP (T1)';
  if (up.endsWith('_T2')) return 'BP (T2)';
  if (up.endsWith('_LBP')) return 'LBP';
  if (up.endsWith('_BP')) return 'BP';
  return null;
}

export function normalizeTariffConfig(raw: unknown): EnergyTariffConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_ENERGY_TARIFFS };
  const obj = raw as Record<string, unknown>;
  const parsePos = (v: unknown): number | null => {
    const n = toStrictFiniteNumber(v);
    return n !== null && n > 0 ? n : null;
  };
  const legacyKwh = parsePos(obj.electricityPerKwh);
  const bp = parsePos(obj.electricityBpPerKwh) ?? legacyKwh;
  const lbp = parsePos(obj.electricityLbpPerKwh) ?? legacyKwh;
  const rawSafeFactor = toStrictFiniteNumber(obj.kvarhSafeLimitFactor ?? obj.faktor_batas_aman);
  const kvarhSafeLimitFactor =
    rawSafeFactor !== null && rawSafeFactor >= 0 && rawSafeFactor <= 5
      ? rawSafeFactor
      : DEFAULT_KVARH_SAFE_LIMIT_FACTOR;

  return {
    waterPerM3: parsePos(obj.waterPerM3),
    gasPerM3: parsePos(obj.gasPerM3),
    electricityBpPerKwh: bp,
    electricityLbpPerKwh: lbp,
    electricityPerKvarh: parsePos(obj.electricityPerKvarh),
    kvarhSafeLimitFactor,
  };
}

export function normalizeCtFactors(raw: unknown): EnergyCtFactors {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: EnergyCtFactors = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const code = k.trim();
    if (!code || !isElectricityMeterCode(code)) continue;
    const n = toStrictFiniteNumber(v);
    if (n !== null && n > 0 && n !== 1) {
      out[code] = n;
    }
  }
  return out;
}

export function getCtFactor(
  ctFactors: EnergyCtFactors,
  code: string,
  itemFallback?: number | null,
  useItemFallback = true
): number {
  // Guard ketat: Faktor CT HANYA berlaku untuk meter Listrik (tidak pernah untuk Air maupun Gas)
  if (!isElectricityMeterCode(code)) {
    return 1;
  }
  const fromSetting = toStrictFiniteNumber(ctFactors[code]);
  if (fromSetting !== null && fromSetting > 0) {
    return fromSetting;
  }
  if (useItemFallback) {
    const fallbackNum = toStrictFiniteNumber(itemFallback);
    if (fallbackNum !== null && fallbackNum > 0) {
      return fallbackNum;
    }
  }
  return 1;
}

export function normalizeFormulaList(raw: unknown): EnergyFormulaDef[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_ENERGY_FORMULAS.map((f) => ({ ...f, terms: f.terms.map((t) => ({ ...t })) }));
  }

  const parsed: EnergyFormulaDef[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const id = String(o.id || '').trim();
    const name = String(o.name || '').trim();
    const utility = String(o.utility || '') as EnergyUtilityGroup;
    if (
      !id ||
      !name ||
      !['water', 'gas', 'electricity_kwh', 'electricity_kvarh'].includes(utility)
    ) {
      continue;
    }
    const rawTerms = Array.isArray(o.terms) ? o.terms : [];
    const terms: FormulaTerm[] = rawTerms
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
      .map((t, idx) => ({
        id: String(t.id || `${id}-t${idx}`),
        op: (['+', '-', '*', '/'].includes(String(t.op)) ? String(t.op) : '+') as FormulaOp,
        sourceType: (['item', 'formula', 'constant'].includes(String(t.sourceType))
          ? String(t.sourceType)
          : 'item') as FormulaSourceType,
        refCode: String(t.refCode || ''),
        multiplier: Number.isFinite(Number(t.multiplier)) ? Number(t.multiplier) : 1,
        constantValue: Number.isFinite(Number(t.constantValue)) ? Number(t.constantValue) : 0,
      }));

    parsed.push({
      id,
      name,
      utility,
      role: (['total', 'area', 'breakdown', 'custom'].includes(String(o.role))
        ? String(o.role)
        : 'custom') as FormulaRole,
      unit: (['m³', 'kWh', 'kVArh'].includes(String(o.unit))
        ? String(o.unit)
        : utility === 'electricity_kwh'
        ? 'kWh'
        : utility === 'electricity_kvarh'
        ? 'kVArh'
        : 'm³') as 'm³' | 'kWh' | 'kVArh',
      isBuiltIn: Boolean(o.isBuiltIn),
      description: String(o.description || ''),
      terms,
    });
  }

  return parsed.length > 0
    ? parsed
    : DEFAULT_ENERGY_FORMULAS.map((f) => ({ ...f, terms: f.terms.map((t) => ({ ...t })) }));
}

/**
 * Mengevaluasi seluruh rumus energi secara aman (tanpa eval, tahan circular reference, tahan bagi nol).
 */
export function evaluateAllFormulas(
  formulas: EnergyFormulaDef[],
  valuesByCode: Record<string, number>
): Record<string, number> {
  const byId = new Map<string, EnergyFormulaDef>();
  for (const f of formulas) byId.set(f.id, f);

  const memo = new Map<string, number>();
  const visiting = new Set<string>();

  const evalOne = (id: string): number => {
    if (memo.has(id)) return memo.get(id)!;
    if (visiting.has(id)) return 0;
    const def = byId.get(id);
    if (!def || def.terms.length === 0) return 0;

    visiting.add(id);
    let acc = 0;

    def.terms.forEach((term, idx) => {
      let baseVal = 0;
      if (term.sourceType === 'constant') {
        baseVal = toStrictZeroNumber(term.constantValue);
      } else if (term.sourceType === 'formula') {
        baseVal = toStrictZeroNumber(evalOne(term.refCode));
      } else {
        baseVal = toStrictZeroNumber(valuesByCode[term.refCode]);
      }

      const mult = toStrictFiniteNumber(term.multiplier) ?? 1;
      const operand = term.sourceType === 'constant' ? baseVal : baseVal * mult;

      if (idx === 0) {
        acc = term.op === '-' ? -operand : operand;
      } else if (term.op === '+') {
        acc = Number(acc) + Number(operand);
      } else if (term.op === '-') {
        acc = Number(acc) - Number(operand);
      } else if (term.op === '*') {
        acc = Number(acc) * Number(operand);
      } else if (term.op === '/') {
        acc = Math.abs(operand) > 1e-9 ? Number(acc) / Number(operand) : acc;
      }
    });

    visiting.delete(id);
    const clean = Number.isFinite(acc) ? acc : 0;
    memo.set(id, clean);
    return clean;
  };

  const result: Record<string, number> = {};
  for (const f of formulas) {
    result[f.id] = evalOne(f.id);
  }
  return result;
}

export interface FormulaBandSplit {
  total: number;
  bp: number;
  lbp: number;
  unbanded: number;
}

/**
 * Memecah hasil suatu rumus kWh ke porsi tarif BP (termasuk T2) dan LBP (termasuk T1)
 * dengan mengikuti struktur suku rumus aktif.
 */
export function evaluateFormulaBandSplit(
  formulas: EnergyFormulaDef[],
  formulaId: string,
  valuesByCode: Record<string, number>
): FormulaBandSplit {
  const byId = new Map<string, EnergyFormulaDef>();
  for (const f of formulas) byId.set(f.id, f);

  const visiting = new Set<string>();

  const evalSplit = (id: string): FormulaBandSplit => {
    if (visiting.has(id)) return { total: 0, bp: 0, lbp: 0, unbanded: 0 };
    const def = byId.get(id);
    if (!def || def.terms.length === 0) return { total: 0, bp: 0, lbp: 0, unbanded: 0 };

    visiting.add(id);
    let bp = 0;
    let lbp = 0;
    let unbanded = 0;

    def.terms.forEach((term, idx) => {
      const mult = toStrictFiniteNumber(term.multiplier) ?? 1;
      let tSplit: FormulaBandSplit = { total: 0, bp: 0, lbp: 0, unbanded: 0 };

      if (term.sourceType === 'constant') {
        const c = toStrictZeroNumber(term.constantValue);
        tSplit = { total: c, bp: 0, lbp: 0, unbanded: c };
      } else if (term.sourceType === 'formula') {
        const sub = evalSplit(term.refCode);
        tSplit = {
          total: Number(sub.total) * mult,
          bp: Number(sub.bp) * mult,
          lbp: Number(sub.lbp) * mult,
          unbanded: Number(sub.unbanded) * mult,
        };
      } else {
        const v = toStrictZeroNumber(valuesByCode[term.refCode]) * mult;
        const band = getElectricityTariffBand(term.refCode);
        if (band === 'BP') tSplit = { total: v, bp: v, lbp: 0, unbanded: 0 };
        else if (band === 'LBP') tSplit = { total: v, bp: 0, lbp: v, unbanded: 0 };
        else tSplit = { total: v, bp: 0, lbp: 0, unbanded: v };
      }

      if (idx === 0) {
        const s = term.op === '-' ? -1 : 1;
        bp = s * tSplit.bp;
        lbp = s * tSplit.lbp;
        unbanded = s * tSplit.unbanded;
      } else if (term.op === '+') {
        bp = Number(bp) + Number(tSplit.bp);
        lbp = Number(lbp) + Number(tSplit.lbp);
        unbanded = Number(unbanded) + Number(tSplit.unbanded);
      } else if (term.op === '-') {
        bp = Number(bp) - Number(tSplit.bp);
        lbp = Number(lbp) - Number(tSplit.lbp);
        unbanded = Number(unbanded) - Number(tSplit.unbanded);
      } else if (term.op === '*') {
        bp = Number(bp) * Number(tSplit.total);
        lbp = Number(lbp) * Number(tSplit.total);
        unbanded = Number(unbanded) * Number(tSplit.total);
      } else if (term.op === '/' && Math.abs(tSplit.total) > 1e-9) {
        bp = Number(bp) / Number(tSplit.total);
        lbp = Number(lbp) / Number(tSplit.total);
        unbanded = Number(unbanded) / Number(tSplit.total);
      }
    });

    visiting.delete(id);
    return {
      total: bp + lbp + unbanded,
      bp,
      lbp,
      unbanded,
    };
  };

  return evalSplit(formulaId);
}

export function buildFormulaReadableString(
  formula: EnergyFormulaDef,
  itemNameByCode: Map<string, string>,
  formulaNameById: Map<string, string>
): string {
  if (formula.terms.length === 0) return 'Belum ada suku rumus';
  return formula.terms
    .map((t, idx) => {
      const opSymbol =
        idx === 0
          ? t.op === '-'
            ? '−'
            : ''
          : t.op === '+'
          ? ' + '
          : t.op === '-'
          ? ' − '
          : t.op === '*'
          ? ' × '
          : ' ÷ ';
      const label =
        t.sourceType === 'constant'
          ? String(t.constantValue ?? 0)
          : t.sourceType === 'formula'
          ? `[${formulaNameById.get(t.refCode) || t.refCode}]`
          : itemNameByCode.get(t.refCode) || t.refCode;
      const multSuffix =
        t.sourceType !== 'constant' && t.multiplier !== 1 ? ` × ${t.multiplier}` : '';
      return `${opSymbol}${label}${multSuffix}`;
    })
    .join('');
}

export function hasAnyCostTariff(tariffs: EnergyTariffConfig): boolean {
  return Boolean(
    (tariffs.waterPerM3 ?? 0) > 0 ||
      (tariffs.gasPerM3 ?? 0) > 0 ||
      (tariffs.electricityBpPerKwh ?? 0) > 0 ||
      (tariffs.electricityLbpPerKwh ?? 0) > 0 ||
      (tariffs.electricityPerKvarh ?? 0) > 0
  );
}

export interface ReactivePowerBuildingMetrics {
  totalKwh: number;
  kvarhUsed: number;
  safeLimitFactor: number;
  safeLimitKvarh: number;
  cosPhi: number | null;
  excessKvarh: number;
  excessCost: number | null;
}

export function computeBuildingReactiveMetrics(params: {
  totalKwh: number;
  kvarhUsed: number;
  safeLimitFactor: number;
  kvarhTariff: number | null;
}): ReactivePowerBuildingMetrics {
  const safeKwh = Math.max(0, toStrictZeroNumber(params.totalKwh));
  const safeKvarh = Math.max(0, toStrictZeroNumber(params.kvarhUsed));
  const factor =
    Number.isFinite(params.safeLimitFactor) && params.safeLimitFactor >= 0
      ? params.safeLimitFactor
      : DEFAULT_KVARH_SAFE_LIMIT_FACTOR;

  const safeLimitKvarh = factor * safeKwh;
  const cosPhi =
    safeKwh === 0 && safeKvarh === 0
      ? null
      : safeKwh / Math.sqrt(Math.pow(safeKwh, 2) + Math.pow(safeKvarh, 2));
  const excessKvarh = Math.max(0, safeKvarh - safeLimitKvarh);
  const kvarhRate = toStrictFiniteNumber(params.kvarhTariff);
  const excessCost = kvarhRate !== null && kvarhRate > 0 ? excessKvarh * kvarhRate : null;

  return {
    totalKwh: safeKwh,
    kvarhUsed: safeKvarh,
    safeLimitFactor: factor,
    safeLimitKvarh,
    cosPhi,
    excessKvarh,
    excessCost,
  };
}

export function formatCosPhi(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '-';
  return val.toLocaleString('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function isCosPhiSafe(val: number | null | undefined): boolean {
  if (val === null || val === undefined || !Number.isFinite(val)) return false;
  return Math.round(val * 100) / 100 >= 0.85;
}

export interface ComputedUtilityCosts {
  waterCost: number | null;
  waterLbi1Cost: number | null;
  waterLbi2Cost: number | null;
  gasCost: number | null;
  gasProduksiCost: number | null;
  gasBoilerCost: number | null;
  gasLbi1Cost: number | null;
  gasLbi2Cost: number | null;
  electricityBpKwh: number;
  electricityLbpKwh: number;
  electricityBpCost: number | null;
  electricityLbpCost: number | null;
  electricityKwhCost: number | null;
  electricityLbi1KwhCost: number | null;
  electricityLbi2KwhCost: number | null;
  reactiveLbi1: ReactivePowerBuildingMetrics;
  reactiveLbi2: ReactivePowerBuildingMetrics;
  electricityKvarhExcessTotal: number;
  electricityKvarhLbi1Cost: number | null;
  electricityKvarhLbi2Cost: number | null;
  electricityKvarhCost: number | null;
  electricityCost: number | null;
  totalCost: number | null;
}

export function computeUtilityCostsFromUsage(params: {
  formulas: EnergyFormulaDef[];
  evaluatedFormulas: Record<string, number>;
  usageByCode: Record<string, number>;
  tariffs: EnergyTariffConfig;
}): ComputedUtilityCosts {
  const { formulas, evaluatedFormulas, usageByCode, tariffs } = params;

  const wTot = Math.max(0, toStrictZeroNumber(evaluatedFormulas.water_total));
  const wL1 = Math.max(0, toStrictZeroNumber(evaluatedFormulas.water_lbi1));
  const wL2 = Math.max(0, toStrictZeroNumber(evaluatedFormulas.water_lbi2));
  const gTot = Math.max(0, toStrictZeroNumber(evaluatedFormulas.gas_total));
  const gProd = Math.max(0, toStrictZeroNumber(evaluatedFormulas.gas_produksi));
  const gBoil = Math.max(0, toStrictZeroNumber(evaluatedFormulas.gas_boiler));
  const gL1 = Math.max(0, toStrictZeroNumber(evaluatedFormulas.gas_lbi1));
  const gL2 = Math.max(0, toStrictZeroNumber(evaluatedFormulas.gas_lbi2));

  const waterRate = toStrictFiniteNumber(tariffs.waterPerM3);
  const gasRate = toStrictFiniteNumber(tariffs.gasPerM3);

  const waterCost = waterRate && waterRate > 0 ? wTot * waterRate : null;
  const waterLbi1Cost = waterRate && waterRate > 0 ? wL1 * waterRate : null;
  const waterLbi2Cost = waterRate && waterRate > 0 ? wL2 * waterRate : null;

  const gasCost = gasRate && gasRate > 0 ? gTot * gasRate : null;
  const gasProduksiCost = gasRate && gasRate > 0 ? gProd * gasRate : null;
  const gasBoilerCost = gasRate && gasRate > 0 ? gBoil * gasRate : null;
  const gasLbi1Cost = gasRate && gasRate > 0 ? gL1 * gasRate : null;
  const gasLbi2Cost = gasRate && gasRate > 0 ? gL2 * gasRate : null;

  const totalSplit = evaluateFormulaBandSplit(formulas, 'elec_total_kwh', usageByCode);
  const lbi1Split = evaluateFormulaBandSplit(formulas, 'elec_lbi1_kwh', usageByCode);
  const lbi2Split = evaluateFormulaBandSplit(formulas, 'elec_lbi2_kwh', usageByCode);

  const bpTariff = toStrictFiniteNumber(tariffs.electricityBpPerKwh);
  const lbpTariff = toStrictFiniteNumber(tariffs.electricityLbpPerKwh);
  const kvarhTariff = toStrictFiniteNumber(tariffs.electricityPerKvarh);

  const calcKwhSplitCost = (split: FormulaBandSplit): number | null => {
    const hasBp = Boolean(bpTariff && bpTariff > 0);
    const hasLbp = Boolean(lbpTariff && lbpTariff > 0);
    if (!hasBp && !hasLbp) return null;
    const bpRate = bpTariff ?? 0;
    const lbpRate = lbpTariff ?? 0;
    const fallbackRate = bpTariff ?? lbpTariff ?? 0;
    return (
      Math.max(0, toStrictZeroNumber(split.bp)) * bpRate +
      Math.max(0, toStrictZeroNumber(split.lbp)) * lbpRate +
      Math.max(0, toStrictZeroNumber(split.unbanded)) * fallbackRate
    );
  };

  const electricityBpCost =
    bpTariff && bpTariff > 0 ? Math.max(0, toStrictZeroNumber(totalSplit.bp)) * bpTariff : null;
  const electricityLbpCost =
    lbpTariff && lbpTariff > 0 ? Math.max(0, toStrictZeroNumber(totalSplit.lbp)) * lbpTariff : null;
  const electricityKwhCost = calcKwhSplitCost(totalSplit);
  const electricityLbi1KwhCost = calcKwhSplitCost(lbi1Split);
  const electricityLbi2KwhCost = calcKwhSplitCost(lbi2Split);

  // Perhitungan Energi Reaktif (kVARh), Batas Aman, Cos Phi, & Denda Kelebihan TERPISAH untuk LBI 1 dan LBI 2
  const eLbi1Kwh = Math.max(0, toStrictZeroNumber(evaluatedFormulas.elec_lbi1_kwh));
  const eLbi2Kwh = Math.max(0, toStrictZeroNumber(evaluatedFormulas.elec_lbi2_kwh));
  const kv1 = Math.max(0, toStrictZeroNumber(evaluatedFormulas.elec_lbi1_kvarh));
  const kv2 = Math.max(0, toStrictZeroNumber(evaluatedFormulas.elec_lbi2_kvarh));
  const safeLimitFactor =
    Number.isFinite(tariffs.kvarhSafeLimitFactor) && tariffs.kvarhSafeLimitFactor >= 0
      ? tariffs.kvarhSafeLimitFactor
      : DEFAULT_KVARH_SAFE_LIMIT_FACTOR;

  const reactiveLbi1 = computeBuildingReactiveMetrics({
    totalKwh: eLbi1Kwh,
    kvarhUsed: kv1,
    safeLimitFactor,
    kvarhTariff,
  });
  const reactiveLbi2 = computeBuildingReactiveMetrics({
    totalKwh: eLbi2Kwh,
    kvarhUsed: kv2,
    safeLimitFactor,
    kvarhTariff,
  });

  const electricityKvarhExcessTotal = reactiveLbi1.excessKvarh + reactiveLbi2.excessKvarh;
  const electricityKvarhLbi1Cost = reactiveLbi1.excessCost;
  const electricityKvarhLbi2Cost = reactiveLbi2.excessCost;
  const electricityKvarhCost =
    kvarhTariff && kvarhTariff > 0
      ? (reactiveLbi1.excessCost ?? 0) + (reactiveLbi2.excessCost ?? 0)
      : null;

  const electricityCost =
    electricityKwhCost !== null || electricityKvarhCost !== null
      ? (electricityKwhCost ?? 0) + (electricityKvarhCost ?? 0)
      : null;

  const totalCost =
    waterCost !== null || gasCost !== null || electricityCost !== null
      ? (waterCost ?? 0) + (gasCost ?? 0) + (electricityCost ?? 0)
      : null;

  return {
    waterCost,
    waterLbi1Cost,
    waterLbi2Cost,
    gasCost,
    gasProduksiCost,
    gasBoilerCost,
    gasLbi1Cost,
    gasLbi2Cost,
    electricityBpKwh: Math.max(0, totalSplit.bp),
    electricityLbpKwh: Math.max(0, totalSplit.lbp),
    electricityBpCost,
    electricityLbpCost,
    electricityKwhCost,
    electricityLbi1KwhCost,
    electricityLbi2KwhCost,
    reactiveLbi1,
    reactiveLbi2,
    electricityKvarhExcessTotal,
    electricityKvarhLbi1Cost,
    electricityKvarhLbi2Cost,
    electricityKvarhCost,
    electricityCost,
    totalCost,
  };
}

export function divideComputedUtilityCosts(
  costs: ComputedUtilityCosts,
  divisor: number
): ComputedUtilityCosts {
  const safeDiv = Number.isFinite(divisor) && divisor > 0 ? divisor : 1;
  const divOpt = (v: number | null): number | null =>
    v !== null && Number.isFinite(v) ? v / safeDiv : null;
  const divReactive = (r: ReactivePowerBuildingMetrics): ReactivePowerBuildingMetrics => ({
    totalKwh: r.totalKwh / safeDiv,
    kvarhUsed: r.kvarhUsed / safeDiv,
    safeLimitFactor: r.safeLimitFactor,
    safeLimitKvarh: r.safeLimitKvarh / safeDiv,
    cosPhi: r.cosPhi,
    excessKvarh: r.excessKvarh / safeDiv,
    excessCost: divOpt(r.excessCost),
  });

  return {
    waterCost: divOpt(costs.waterCost),
    waterLbi1Cost: divOpt(costs.waterLbi1Cost),
    waterLbi2Cost: divOpt(costs.waterLbi2Cost),
    gasCost: divOpt(costs.gasCost),
    gasProduksiCost: divOpt(costs.gasProduksiCost),
    gasBoilerCost: divOpt(costs.gasBoilerCost),
    gasLbi1Cost: divOpt(costs.gasLbi1Cost),
    gasLbi2Cost: divOpt(costs.gasLbi2Cost),
    electricityBpKwh: costs.electricityBpKwh / safeDiv,
    electricityLbpKwh: costs.electricityLbpKwh / safeDiv,
    electricityBpCost: divOpt(costs.electricityBpCost),
    electricityLbpCost: divOpt(costs.electricityLbpCost),
    electricityKwhCost: divOpt(costs.electricityKwhCost),
    electricityLbi1KwhCost: divOpt(costs.electricityLbi1KwhCost),
    electricityLbi2KwhCost: divOpt(costs.electricityLbi2KwhCost),
    reactiveLbi1: divReactive(costs.reactiveLbi1),
    reactiveLbi2: divReactive(costs.reactiveLbi2),
    electricityKvarhExcessTotal: costs.electricityKvarhExcessTotal / safeDiv,
    electricityKvarhLbi1Cost: divOpt(costs.electricityKvarhLbi1Cost),
    electricityKvarhLbi2Cost: divOpt(costs.electricityKvarhLbi2Cost),
    electricityKvarhCost: divOpt(costs.electricityKvarhCost),
    electricityCost: divOpt(costs.electricityCost),
    totalCost: divOpt(costs.totalCost),
  };
}

export function formatRupiah(amount: number | null | undefined, compact = false): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—';
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (compact) {
    if (abs >= 1_000_000_000) {
      return `${sign}Rp ${(abs / 1_000_000_000).toLocaleString('id-ID', {
        maximumFractionDigits: 2,
      })} M`;
    }
    if (abs >= 1_000_000) {
      return `${sign}Rp ${(abs / 1_000_000).toLocaleString('id-ID', {
        maximumFractionDigits: 2,
      })} jt`;
    }
    if (abs >= 1_000) {
      return `${sign}Rp ${(abs / 1_000).toLocaleString('id-ID', {
        maximumFractionDigits: 1,
      })} rb`;
    }
  }
  return `${sign}Rp ${Math.round(abs).toLocaleString('id-ID')}`;
}

export interface EnergyTimelineBucket {
  key: string;
  label: string;
  logDate: string;
  shift: number;
  daysInBucket: number;
  standByCode: Record<string, number>;
  realUsageByCode: Record<string, number>;
  resetCodes: Set<string>;
  carriedForwardCodes: Set<string>;
  baselineFoundByCode: Record<string, boolean>;
  hasBaselineComparison: boolean;
  formulas: Record<string, number>;
  formulasPerDay: Record<string, number>;
  costs: ComputedUtilityCosts;
  costsPerDay: ComputedUtilityCosts;
}

export interface MeterPeriodSummary {
  code: string;
  ctFactor: number;
  baselineStand: number | null;
  latestStand: number | null;
  latestDailyUsage: number | null;
  periodUsage: number;
  avgDailyUsage: number;
  hasBaseline: boolean;
  isReset: boolean;
  hasCarryForward: boolean;
}

export interface CentralizedEnergyMetrics {
  startDate: string;
  endDate: string;
  intervalDays: number;
  observedDays: number;
  dailyBuckets: EnergyTimelineBucket[];
  chartBuckets: EnergyTimelineBucket[];
  usageByCode: Record<string, number>;
  usagePerDayByCode: Record<string, number>;
  formulas: Record<string, number>;
  formulasPerDay: Record<string, number>;
  costs: ComputedUtilityCosts;
  costsPerDay: ComputedUtilityCosts;
  hasBaselineComparison: boolean;
  resetCodes: Set<string>;
  carriedForwardCodes: Set<string>;
  hasBaselineByCode: Record<string, boolean>;
  meterSummaryByCode: Record<string, MeterPeriodSummary>;
}

function divideNumericMap(map: Record<string, number>, divisor: number): Record<string, number> {
  const safeDiv = Number.isFinite(divisor) && divisor > 0 ? divisor : 1;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(map)) {
    out[k] = toStrictZeroNumber(v) / safeDiv;
  }
  return out;
}

function getMonthRangeDays(ym: string, startDate: string, endDate: string): number {
  const [yy, mm] = ym.split('-').map(Number);
  if (!yy || !mm) return 1;
  const monthStart = `${yy}-${String(mm).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const monthEnd = `${yy}-${String(mm).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  const effStart = startDate > monthStart ? startDate : monthStart;
  const effEnd = endDate < monthEnd ? endDate : monthEnd;
  return computeInclusiveIntervalDays(effStart, effEnd);
}

interface RawMeterDayEntry {
  logDate: string;
  submittedAt: string;
  value: number | null;
  isOff: boolean;
  isRusak: boolean;
  catatan: string;
}

/**
 * FUNGSI KALKULASI TERPUSAT (SINGLE SOURCE OF TRUTH) UNTUK SELURUH UTILITAS (AIR, GAS, LISTRIK)
 * DAN SELURUH FILTER WAKTU (1D, 1W, 1M, 3M, 6M, 1Y, Custom, maupun 1 tanggal spesifik):
 *
 * 1. LOGIKA DELTA STAND METER (WAJIB):
 *    - Tidak pernah menjumlahkan stand meter kumulatif mentah (`SUM(nilai_stand)`).
 *    - Memisahkan pembacaan sebelum `startDate` (`startDate - 1` & fallback baseline < `startDate`)
 *      sebagai `T_baseline` dan menghitung selisih progresif hingga `endDate` (`T_end`).
 *    - Untuk 1 tanggal tunggal (mis. 05/12): Delta = Stand(05/12) - Stand(04/12).
 *    - Untuk rentang [startDate, endDate]: Delta periode = Stand(T_end) - Stand(T_baseline)
 *      (terverifikasi secara teleskopik terhadap seluruh delta harian di dalam interval).
 *
 * 2. GUARD ANTI-ANOMALI DATA KOSONG / NOL (CARRY-FORWARD):
 *    - Jika stand pada suatu hari kosong (`null`), `<= 0`, `OFF`, `Rusak`, atau `< prevValidStand`
 *      (tanpa catatan eksplisit reset/ganti meter), sistem mempertahankan Last Known Good Value
 *      sehingga `delta = 0` pada hari anomali dan TIDAK menimbulkan lonjakan palsu di hari berikutnya.
 *    - Faktor CT HANYA dikalikan pada meter Listrik (`isElectricityMeterCode`); Air & Gas selalu `×1`.
 *
 * 3. PERHITUNGAN COST & RATA-RATA PER HARI:
 *    - Total Cost (Rp) = Pemakaian Bersih (Delta) × Tarif Satuan (Air, Gas, Listrik BP/LBP/kVArh).
 *    - Rata-rata Pemakaian = Pemakaian Bersih (Delta) / Jumlah Hari dalam Interval (`intervalDays`).
 *    - Rata-rata Cost = Total Cost / Jumlah Hari dalam Interval (`intervalDays`).
 */
export function computeCentralizedEnergyMetrics(params: {
  startDate: string;
  endDate: string;
  history: TelemetryHistoryPoint[];
  baselineStandBeforeStart?: Record<string, number>;
  formulas: EnergyFormulaDef[];
  tariffs: EnergyTariffConfig;
  ctFactors: EnergyCtFactors;
  itemCtFallbackByCode?: Record<string, number>;
  useItemCtFallback?: boolean;
  groupBy: 'day' | 'month';
}): CentralizedEnergyMetrics {
  const {
    startDate,
    endDate,
    history,
    baselineStandBeforeStart = {},
    formulas,
    tariffs,
    ctFactors,
    itemCtFallbackByCode = {},
    useItemCtFallback = true,
    groupBy,
  } = params;

  const intervalDays = computeInclusiveIntervalDays(startDate, endDate);

  // 1. Pisahkan data eksklusif Shift 3 menjadi pre-range (< startDate, mis. startDate - 1) & in-range ([startDate, endDate])
  const preRangeByCode = new Map<string, Map<string, RawMeterDayEntry>>();
  const inRangeByCode = new Map<string, Map<string, RawMeterDayEntry>>();
  const inRangeDatesSet = new Set<string>();
  const allSeenCodes = new Set<string>();

  for (const [code, val] of Object.entries(baselineStandBeforeStart)) {
    const cleanCode = code.trim();
    const num = toStrictFiniteNumber(val);
    if (cleanCode && !ENERGY_SUPPORT_NON_CUMULATIVE_CODES.has(cleanCode) && num !== null && num > 0) {
      allSeenCodes.add(cleanCode);
    }
  }

  for (const pt of history) {
    if (Number(pt.shift) !== 3) continue;
    const code = String(pt.item_code || '').trim();
    if (!code || ENERGY_SUPPORT_NON_CUMULATIVE_CODES.has(code)) continue;
    const logDate = String(pt.log_date || '').trim();
    if (!logDate || logDate > endDate) continue;

    allSeenCodes.add(code);

    const isOff = Boolean(pt.is_off || pt.status_isian === 'OFF');
    const isRusak = Boolean(
      pt.status_isian === 'Bahaya' && pt.value_text && /rusak/i.test(pt.value_text)
    );
    const numericVal = isOff || isRusak ? null : toStrictFiniteNumber(pt.value);
    const submittedAt = String(pt.submitted_at || '');
    const entry: RawMeterDayEntry = {
      logDate,
      submittedAt,
      value: numericVal,
      isOff,
      isRusak,
      catatan: String(pt.catatan || ''),
    };

    const targetMap = logDate < startDate ? preRangeByCode : inRangeByCode;
    if (logDate >= startDate) {
      inRangeDatesSet.add(logDate);
    }

    let perDate = targetMap.get(code);
    if (!perDate) {
      perDate = new Map<string, RawMeterDayEntry>();
      targetMap.set(code, perDate);
    }

    const existing = perDate.get(logDate);
    if (!existing || submittedAt >= existing.submittedAt) {
      perDate.set(logDate, entry);
    }
  }

  const orderedDates = Array.from(inRangeDatesSet).sort((a, b) => a.localeCompare(b));

  // 2. Siapkan struktur per tanggal dalam [startDate, endDate]
  const perDateComputed = new Map<
    string,
    {
      standByCode: Record<string, number>;
      realUsageByCode: Record<string, number>;
      resetCodes: Set<string>;
      carriedForwardCodes: Set<string>;
      baselineFoundByCode: Record<string, boolean>;
      hasAnyBaseline: boolean;
    }
  >();

  for (const d of orderedDates) {
    perDateComputed.set(d, {
      standByCode: {},
      realUsageByCode: {},
      resetCodes: new Set<string>(),
      carriedForwardCodes: new Set<string>(),
      baselineFoundByCode: {},
      hasAnyBaseline: false,
    });
  }

  const resolvedBaselineByCode: Record<string, number> = {};
  const meterSummaryByCode: Record<string, MeterPeriodSummary> = {};
  const usageByCode: Record<string, number> = {};
  const periodResetCodes = new Set<string>();
  const periodCarriedForwardCodes = new Set<string>();
  const periodHasBaselineByCode: Record<string, boolean> = {};
  let anyBaselineComparison = false;

  // 3. Evaluasi delta terisolasi per kode meteran dengan Guard Carry-Forward & CT khusus Listrik
  for (const code of allSeenCodes) {
    const effectiveCt = getCtFactor(
      ctFactors,
      code,
      itemCtFallbackByCode[code],
      useItemCtFallback
    );

    // 3a. Resolusi T_baseline valid terakhir sebelum startDate (mengabaikan nilai null / <= 0 / anomali drop)
    const fallbackBaseRaw = baselineStandBeforeStart[code];
    const fallbackBaseNum =
      fallbackBaseRaw !== undefined && fallbackBaseRaw !== null
        ? toStrictFiniteNumber(fallbackBaseRaw)
        : null;
    let lastKnownGoodStand: number | null =
      fallbackBaseNum !== null && fallbackBaseNum > 0 ? fallbackBaseNum : null;

    const preDateMap = preRangeByCode.get(code);
    if (preDateMap) {
      const preEntries = Array.from(preDateMap.values()).sort((a, b) =>
        a.logDate.localeCompare(b.logDate)
      );
      for (const r of preEntries) {
        if (r.isOff || r.isRusak || r.value === null || r.value <= 0) {
          continue; // Carry-forward: abaikan kosong/0 pada T_baseline
        }
        if (
          lastKnownGoodStand !== null &&
          r.value < lastKnownGoodStand &&
          !isExplicitMeterResetNote(r.catatan)
        ) {
          continue; // Carry-forward: abaikan anomali penurunan bukan reset meter
        }
        lastKnownGoodStand = r.value;
      }
    }

    const initialBaseline = lastKnownGoodStand;
    if (initialBaseline !== null) {
      resolvedBaselineByCode[code] = initialBaseline;
    }

    const inDateMap = inRangeByCode.get(code);
    const inEntries = inDateMap
      ? Array.from(inDateMap.values()).sort((a, b) => a.logDate.localeCompare(b.logDate))
      : [];

    let meterPeriodUsage = 0;
    let meterLatestDailyUsage: number | null = null;
    let meterHasBaseline = false;
    let meterIsReset = false;
    let meterHasCarryForward = false;

    for (const r of inEntries) {
      const dayTarget = perDateComputed.get(r.logDate);
      if (!dayTarget) continue;

      const rawNum = r.value;
      const isAnomalousMissingOrZero =
        r.isOff || r.isRusak || rawNum === null || !Number.isFinite(rawNum) || rawNum <= 0;

      if (isAnomalousMissingOrZero) {
        // GUARD CARRY-FORWARD: nilai kosong / 0 / OFF / Rusak -> pertahankan Last Known Good Value, delta = 0
        dayTarget.realUsageByCode[code] = 0;
        dayTarget.baselineFoundByCode[code] = lastKnownGoodStand !== null;
        if (lastKnownGoodStand !== null) {
          dayTarget.standByCode[code] = lastKnownGoodStand;
          dayTarget.carriedForwardCodes.add(code);
          meterHasCarryForward = true;
          periodCarriedForwardCodes.add(code);
        }
        meterLatestDailyUsage = 0;
        continue;
      }

      if (lastKnownGoodStand === null) {
        // Titik valid pertama (belum ada stand pembanding sebelumnya) -> anti-lonjakan stand awal, delta = 0
        lastKnownGoodStand = rawNum;
        dayTarget.standByCode[code] = rawNum;
        dayTarget.realUsageByCode[code] = 0;
        dayTarget.baselineFoundByCode[code] = false;
        meterLatestDailyUsage = 0;
        continue;
      }

      if (rawNum < lastKnownGoodStand) {
        if (isExplicitMeterResetNote(r.catatan)) {
          // Reset / Ganti Meter eksplisit: delta hari reset = 0, lanjut tracking dari stand meter baru
          dayTarget.realUsageByCode[code] = 0;
          dayTarget.standByCode[code] = rawNum;
          dayTarget.baselineFoundByCode[code] = true;
          dayTarget.resetCodes.add(code);
          dayTarget.hasAnyBaseline = true;
          lastKnownGoodStand = rawNum;
          meterIsReset = true;
          meterHasBaseline = true;
          anyBaselineComparison = true;
          periodResetCodes.add(code);
          periodHasBaselineByCode[code] = true;
          meterLatestDailyUsage = 0;
        } else {
          // GUARD CARRY-FORWARD: stand < hari sebelumnya (bukan reset meter) -> gunakan Last Known Good Value!
          dayTarget.realUsageByCode[code] = 0;
          dayTarget.standByCode[code] = lastKnownGoodStand;
          dayTarget.baselineFoundByCode[code] = true;
          dayTarget.carriedForwardCodes.add(code);
          dayTarget.hasAnyBaseline = true;
          meterHasCarryForward = true;
          meterHasBaseline = true;
          anyBaselineComparison = true;
          periodCarriedForwardCodes.add(code);
          periodHasBaselineByCode[code] = true;
          meterLatestDailyUsage = 0;
        }
        continue;
      }

      // Progresif normal: (Stand Sekarang - Stand Valid Sebelumnya) × Faktor CT (Listrik saja; Air/Gas = ×1)
      const diff = Number(rawNum) - Number(lastKnownGoodStand);
      const usage = Number.isFinite(diff) && diff >= 0 ? diff * effectiveCt : 0;
      dayTarget.standByCode[code] = rawNum;
      dayTarget.realUsageByCode[code] = usage;
      dayTarget.baselineFoundByCode[code] = true;
      dayTarget.hasAnyBaseline = true;
      lastKnownGoodStand = rawNum;
      meterPeriodUsage = Number(meterPeriodUsage) + Number(usage);
      meterLatestDailyUsage = usage;
      meterHasBaseline = true;
      anyBaselineComparison = true;
      periodHasBaselineByCode[code] = true;
    }

    usageByCode[code] = meterPeriodUsage;
    meterSummaryByCode[code] = {
      code,
      ctFactor: effectiveCt,
      baselineStand: initialBaseline,
      latestStand: lastKnownGoodStand,
      latestDailyUsage: meterLatestDailyUsage,
      periodUsage: meterPeriodUsage,
      avgDailyUsage: meterPeriodUsage / intervalDays,
      hasBaseline: meterHasBaseline,
      isReset: meterIsReset,
      hasCarryForward: meterHasCarryForward,
    };
  }

  // 4. Susun dailyBuckets (1 bucket = 1 tanggal Shift 3 di dalam [startDate, endDate])
  const runningStand: Record<string, number> = { ...resolvedBaselineByCode };

  const dailyBuckets: EnergyTimelineBucket[] = orderedDates.map((logDate) => {
    const entry = perDateComputed.get(logDate)!;
    for (const [code, stand] of Object.entries(entry.standByCode)) {
      runningStand[code] = stand;
    }

    const evaluated = evaluateAllFormulas(formulas, entry.realUsageByCode);
    const costs = computeUtilityCostsFromUsage({
      formulas,
      evaluatedFormulas: evaluated,
      usageByCode: entry.realUsageByCode,
      tariffs,
    });

    const parts = logDate.split('-');
    const shortDate = parts.length === 3 ? `${parts[2]}/${parts[1]}` : logDate;

    return {
      key: logDate,
      label: shortDate,
      logDate,
      shift: 3,
      daysInBucket: 1,
      standByCode: { ...runningStand },
      realUsageByCode: entry.realUsageByCode,
      resetCodes: entry.resetCodes,
      carriedForwardCodes: entry.carriedForwardCodes,
      baselineFoundByCode: entry.baselineFoundByCode,
      hasBaselineComparison: entry.hasAnyBaseline,
      formulas: evaluated,
      formulasPerDay: evaluated,
      costs,
      costsPerDay: costs,
    };
  });

  // 5. Susun chartBuckets (harian untuk 1D..3M/Custom, atau bulanan untuk 6M/1Y)
  let chartBuckets: EnergyTimelineBucket[] = dailyBuckets;
  if (groupBy === 'month' && dailyBuckets.length > 0) {
    const monthMap = new Map<string, EnergyTimelineBucket[]>();
    for (const b of dailyBuckets) {
      const ym = b.logDate.slice(0, 7);
      const arr = monthMap.get(ym) || [];
      arr.push(b);
      monthMap.set(ym, arr);
    }

    const monthlyOut: EnergyTimelineBucket[] = [];
    for (const [ym, list] of Array.from(monthMap.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    )) {
      const latest = list[list.length - 1];
      const sumUsage: Record<string, number> = {};
      const mergedReset = new Set<string>();
      const mergedCarry = new Set<string>();
      const mergedBaseline: Record<string, boolean> = {};
      let anyCompared = false;

      for (const item of list) {
        if (item.hasBaselineComparison) anyCompared = true;
        for (const rc of item.resetCodes) mergedReset.add(rc);
        for (const cc of item.carriedForwardCodes) mergedCarry.add(cc);
        for (const [bk, bv] of Object.entries(item.baselineFoundByCode)) {
          if (bv) mergedBaseline[bk] = true;
        }
        for (const [code, val] of Object.entries(item.realUsageByCode)) {
          sumUsage[code] = Number(sumUsage[code] ?? 0) + toStrictZeroNumber(val);
        }
      }

      const daysInMonthBucket = getMonthRangeDays(ym, startDate, endDate);
      const evaluated = evaluateAllFormulas(formulas, sumUsage);
      const costs = computeUtilityCostsFromUsage({
        formulas,
        evaluatedFormulas: evaluated,
        usageByCode: sumUsage,
        tariffs,
      });

      const [yy, mm] = ym.split('-').map(Number);
      const monthLabel =
        yy && mm
          ? new Date(yy, mm - 1, 1).toLocaleDateString('id-ID', {
              month: 'short',
              year: '2-digit',
            })
          : ym;

      monthlyOut.push({
        key: ym,
        label: monthLabel,
        logDate: latest.logDate,
        shift: 3,
        daysInBucket: daysInMonthBucket,
        standByCode: latest.standByCode,
        realUsageByCode: sumUsage,
        resetCodes: mergedReset,
        carriedForwardCodes: mergedCarry,
        baselineFoundByCode: mergedBaseline,
        hasBaselineComparison: anyCompared,
        formulas: evaluated,
        formulasPerDay: divideNumericMap(evaluated, daysInMonthBucket),
        costs,
        costsPerDay: divideComputedUtilityCosts(costs, daysInMonthBucket),
      });
    }
    chartBuckets = monthlyOut;
  }

  // 6. Agregat periode tunggal (100% sinkron dengan chartBuckets & seluruh kartu utilitas)
  const evaluatedPeriod = evaluateAllFormulas(formulas, usageByCode);
  const periodCosts = computeUtilityCostsFromUsage({
    formulas,
    evaluatedFormulas: evaluatedPeriod,
    usageByCode,
    tariffs,
  });

  const formulasPerDay = divideNumericMap(evaluatedPeriod, intervalDays);
  const usagePerDayByCode = divideNumericMap(usageByCode, intervalDays);
  const costsPerDay = divideComputedUtilityCosts(periodCosts, intervalDays);

  return {
    startDate,
    endDate,
    intervalDays,
    observedDays: dailyBuckets.length,
    dailyBuckets,
    chartBuckets,
    usageByCode,
    usagePerDayByCode,
    formulas: evaluatedPeriod,
    formulasPerDay,
    costs: periodCosts,
    costsPerDay,
    hasBaselineComparison: anyBaselineComparison,
    resetCodes: periodResetCodes,
    carriedForwardCodes: periodCarriedForwardCodes,
    hasBaselineByCode: periodHasBaselineByCode,
    meterSummaryByCode,
  };
}

/**
 * Wrapper kompatibel ke belakang yang mendelegasikan seluruh logika ke `computeCentralizedEnergyMetrics`.
 */
export function buildEnergyTimeline(params: {
  history: TelemetryHistoryPoint[];
  baselineStandBeforeStart?: Record<string, number>;
  formulas: EnergyFormulaDef[];
  tariffs: EnergyTariffConfig;
  ctFactors: EnergyCtFactors;
  itemCtFallbackByCode?: Record<string, number>;
  groupBy: 'day' | 'month';
  startDate?: string;
  endDate?: string;
}): EnergyTimelineBucket[] {
  if (params.history.length === 0) return [];
  const dates = params.history
    .map((h) => String(h.log_date || '').trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
  const startDate = params.startDate || dates[0] || '';
  const endDate = params.endDate || dates[dates.length - 1] || startDate;
  const res = computeCentralizedEnergyMetrics({
    startDate,
    endDate,
    history: params.history,
    baselineStandBeforeStart: params.baselineStandBeforeStart,
    formulas: params.formulas,
    tariffs: params.tariffs,
    ctFactors: params.ctFactors,
    itemCtFallbackByCode: params.itemCtFallbackByCode,
    groupBy: params.groupBy,
  });
  return res.chartBuckets;
}

/**
 * Menjumlahkan seluruh pemakaian riil (selisih harian × CT Listrik) di dalam periode terpilih
 * lalu menghitung rumus total area & total biaya Rupiah untuk periode tersebut.
 */
export function aggregatePeriodRealUsage(params: {
  buckets: EnergyTimelineBucket[];
  formulas: EnergyFormulaDef[];
  tariffs: EnergyTariffConfig;
}): {
  usageByCode: Record<string, number>;
  formulas: Record<string, number>;
  costs: ComputedUtilityCosts;
  hasBaselineComparison: boolean;
  resetCodes: Set<string>;
  carriedForwardCodes: Set<string>;
  hasBaselineByCode: Record<string, boolean>;
  latestStandByCode: Record<string, number>;
  latestRealUsageByCode: Record<string, number>;
} {
  const { buckets, formulas, tariffs } = params;
  const usageByCode: Record<string, number> = {};
  const resetCodes = new Set<string>();
  const carriedForwardCodes = new Set<string>();
  const hasBaselineByCode: Record<string, boolean> = {};
  let hasBaselineComparison = false;

  for (const b of buckets) {
    if (b.hasBaselineComparison) hasBaselineComparison = true;
    for (const rc of b.resetCodes) resetCodes.add(rc);
    for (const cc of b.carriedForwardCodes) carriedForwardCodes.add(cc);
    for (const [bk, bv] of Object.entries(b.baselineFoundByCode)) {
      if (bv) hasBaselineByCode[bk] = true;
    }
    for (const [code, val] of Object.entries(b.realUsageByCode)) {
      usageByCode[code] = Number(usageByCode[code] ?? 0) + toStrictZeroNumber(val);
    }
  }

  const latest = buckets.length > 0 ? buckets[buckets.length - 1] : null;
  const evaluated = evaluateAllFormulas(formulas, usageByCode);
  const costs = computeUtilityCostsFromUsage({
    formulas,
    evaluatedFormulas: evaluated,
    usageByCode,
    tariffs,
  });

  return {
    usageByCode,
    formulas: evaluated,
    costs,
    hasBaselineComparison,
    resetCodes,
    carriedForwardCodes,
    hasBaselineByCode,
    latestStandByCode: latest?.standByCode ?? {},
    latestRealUsageByCode: latest?.realUsageByCode ?? {},
  };
}
