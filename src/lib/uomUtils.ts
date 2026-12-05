export const MAX_SPAREPART_UOMS = 3;
export const MAX_EXTRA_UOM_CONVERSIONS = 2;

export interface SparepartUomConversion {
  id?: string;
  sparepart_id?: string;
  uom_id: string;
  conversion_factor: number;
  level: 2 | 3;
  kode_satuan: string;
  nama_satuan?: string;
}

export interface SparepartUomOption {
  uom_id: string | null;
  kode_satuan: string;
  nama_satuan: string;
  conversion_factor: number;
  level: 1 | 2 | 3;
  is_base: boolean;
  label: string;
}

export interface SparepartUomLike {
  unit?: string | null;
  base_uom_id?: string | null;
  current_stock?: number | null;
  uom_conversions?: SparepartUomConversion[] | null;
}

export interface StockConversionDisplay {
  baseValue: number;
  baseUnit: string;
  primary: string;
  conversions: {
    kode_satuan: string;
    convertedValue: number;
    formatted: string;
    factorLabel: string;
  }[];
  secondaryText: string;
  compactSummary: string;
  tooltip: string;
}

export function formatNumberId(val: number, maxFractionDigits = 2): string {
  const num = Number(val);
  if (!Number.isFinite(num)) return '0';
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFractionDigits,
  }).format(num);
}

export function convertQtyToBase(qty: number, conversionFactor: number): number {
  const q = Number(qty);
  const f = Number(conversionFactor);
  if (!Number.isFinite(q) || !Number.isFinite(f) || f <= 0) return 0;
  return Math.round(q * f * 10000) / 10000;
}

export function getSparepartUomOptions(part?: SparepartUomLike | null): SparepartUomOption[] {
  if (!part) return [];
  const baseCode = (part.unit || 'pcs').trim() || 'pcs';
  const baseOption: SparepartUomOption = {
    uom_id: part.base_uom_id || null,
    kode_satuan: baseCode,
    nama_satuan: baseCode,
    conversion_factor: 1,
    level: 1,
    is_base: true,
    label: baseCode,
  };

  const seenCodes = new Set<string>([baseCode.toLowerCase()]);
  const seenIds = new Set<string>(part.base_uom_id ? [part.base_uom_id] : []);

  const extras = [...(part.uom_conversions || [])]
    .filter((c) => {
      if (!c || !c.uom_id) return false;
      const factor = Number(c.conversion_factor);
      if (!Number.isFinite(factor) || factor <= 0) return false;
      const code = (c.kode_satuan || '').trim();
      if (!code) return false;
      if (seenIds.has(c.uom_id) || seenCodes.has(code.toLowerCase())) return false;
      seenIds.add(c.uom_id);
      seenCodes.add(code.toLowerCase());
      return true;
    })
    .sort((a, b) => (a.level || 2) - (b.level || 2))
    .slice(0, MAX_EXTRA_UOM_CONVERSIONS)
    .map((c, idx): SparepartUomOption => {
      const factor = Number(c.conversion_factor);
      const lvl: 2 | 3 = idx === 0 ? 2 : 3;
      const cleanCode = c.kode_satuan.trim();
      return {
        uom_id: c.uom_id,
        kode_satuan: cleanCode,
        nama_satuan: (c.nama_satuan || cleanCode).trim(),
        conversion_factor: factor,
        level: lvl,
        is_base: false,
        label: cleanCode,
      };
    });

  return [baseOption, ...extras];
}

export function resolveSparepartUomOption(
  part: SparepartUomLike | null | undefined,
  uomId?: string | null,
  satuanCode?: string | null
): SparepartUomOption | null {
  const options = getSparepartUomOptions(part);
  if (options.length === 0) return null;

  if (uomId) {
    const byId = options.find((o) => o.uom_id === uomId);
    if (byId) return byId;
  }

  const trimmedCode = (satuanCode || '').trim().toLowerCase();
  if (trimmedCode) {
    const byCode = options.find((o) => o.kode_satuan.toLowerCase() === trimmedCode);
    if (byCode) return byCode;
  }

  return options[0];
}

export function formatStockWithConversions(
  part: SparepartUomLike | null | undefined,
  stockOverride?: number
): StockConversionDisplay {
  const baseValue = Number(stockOverride ?? part?.current_stock ?? 0);
  const safeBase = Number.isFinite(baseValue) ? baseValue : 0;
  const baseUnit = (part?.unit || 'pcs').trim() || 'pcs';
  const primary = `${formatNumberId(safeBase, 2)} ${baseUnit}`;

  const options = getSparepartUomOptions(part).filter((o) => !o.is_base && o.conversion_factor > 0);
  const conversions = options.map((opt) => {
    const convertedValue = safeBase / opt.conversion_factor;
    const formatted = `${formatNumberId(convertedValue, 2)} ${opt.kode_satuan}`;
    const factorLabel = `1 ${opt.kode_satuan} = ${formatNumberId(opt.conversion_factor, 4)} ${baseUnit}`;
    return {
      kode_satuan: opt.kode_satuan,
      convertedValue,
      formatted,
      factorLabel,
    };
  });

  const secondaryText = conversions.map((c) => c.formatted).join(' / ');
  const compactSummary = conversions.length > 0 ? `${primary} (${secondaryText})` : primary;
  const tooltip =
    conversions.length > 0
      ? `Satuan Dasar: ${primary} | Konversi: ${conversions
          .map((c) => `${c.formatted} [${c.factorLabel}]`)
          .join(' • ')}`
      : `Satuan Dasar: ${primary} (1 satuan terdaftar)`;

  return {
    baseValue: safeBase,
    baseUnit,
    primary,
    conversions,
    secondaryText,
    compactSummary,
    tooltip,
  };
}
