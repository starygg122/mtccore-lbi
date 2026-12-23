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

export interface SparepartStockLike extends SparepartUomLike {
  id: string;
  stok_reservasi?: number | null;
  lacak_stok?: boolean | null;
}

export interface SparepartUsageRowLike {
  sparepart_id: string;
  qty: number;
  satuan?: string | null;
  uom_id?: string | null;
}

export interface SparepartStockGuardResult {
  canAdd: boolean;
  trackStock: boolean;
  baseUnit: string;
  availableTotalBase: number;
  alreadyInListBase: number;
  remainingBase: number;
  requestedBase: number;
  warningMessage: string | null;
}

/**
 * Validasi stok real-time untuk pemakaian sparepart (memperhitungkan konversi UOM & total item yang sudah masuk daftar).
 */
export function evaluateSparepartStockGuard(params: {
  part: SparepartStockLike | null | undefined;
  qtyInput: number | string;
  activeOption?: SparepartUomOption | null;
  existingRows?: SparepartUsageRowLike[];
}): SparepartStockGuardResult {
  const { part, qtyInput, activeOption, existingRows = [] } = params;
  if (!part) {
    return {
      canAdd: false,
      trackStock: true,
      baseUnit: 'pcs',
      availableTotalBase: 0,
      alreadyInListBase: 0,
      remainingBase: 0,
      requestedBase: 0,
      warningMessage: null,
    };
  }

  const baseUnit = (part.unit || 'pcs').trim() || 'pcs';
  const trackStock = part.lacak_stok !== false;
  const rawStock = Number(part.current_stock ?? 0);
  const reserved = Number(part.stok_reservasi ?? 0);
  const availableTotalBase = Math.max(
    0,
    Math.round(((Number.isFinite(rawStock) ? rawStock : 0) - (Number.isFinite(reserved) ? reserved : 0)) * 10000) /
      10000
  );

  const alreadyInListBase =
    Math.round(
      existingRows
        .filter((r) => r.sparepart_id === part.id)
        .reduce((sum, r) => {
          const opt = resolveSparepartUomOption(part, r.uom_id, r.satuan);
          return sum + convertQtyToBase(Number(r.qty || 0), opt?.conversion_factor ?? 1);
        }, 0) * 10000
    ) / 10000;

  const remainingBase = Math.max(
    0,
    Math.round((availableTotalBase - alreadyInListBase) * 10000) / 10000
  );

  const qtyNum = Number(qtyInput);
  const hasPositiveQty = Number.isFinite(qtyNum) && qtyNum > 0;
  const requestedBase = hasPositiveQty
    ? convertQtyToBase(qtyNum, activeOption?.conversion_factor ?? 1)
    : 0;

  if (trackStock) {
    if (availableTotalBase <= 0) {
      return {
        canAdd: false,
        trackStock,
        baseUnit,
        availableTotalBase,
        alreadyInListBase,
        remainingBase,
        requestedBase,
        warningMessage: `Stok tidak cukup (Tersedia: 0 ${baseUnit})`,
      };
    }

    if (remainingBase <= 0) {
      return {
        canAdd: false,
        trackStock,
        baseUnit,
        availableTotalBase,
        alreadyInListBase,
        remainingBase,
        requestedBase,
        warningMessage: `Stok tidak cukup (Tersedia: ${formatNumberId(availableTotalBase, 2)} ${baseUnit}, seluruh stok sudah di daftar)`,
      };
    }

    if (hasPositiveQty && requestedBase > remainingBase) {
      return {
        canAdd: false,
        trackStock,
        baseUnit,
        availableTotalBase,
        alreadyInListBase,
        remainingBase,
        requestedBase,
        warningMessage:
          alreadyInListBase > 0
            ? `Stok tidak cukup (Sisa tersedia: ${formatNumberId(remainingBase, 2)} ${baseUnit}, sudah di daftar: ${formatNumberId(alreadyInListBase, 2)} ${baseUnit})`
            : `Stok tidak cukup (Tersedia: ${formatNumberId(remainingBase, 2)} ${baseUnit})`,
      };
    }
  }

  if (!hasPositiveQty) {
    return {
      canAdd: false,
      trackStock,
      baseUnit,
      availableTotalBase,
      alreadyInListBase,
      remainingBase,
      requestedBase: 0,
      warningMessage:
        String(qtyInput).trim() !== '' ? 'Qty pemakaian harus lebih dari 0.' : null,
    };
  }

  return {
    canAdd: true,
    trackStock,
    baseUnit,
    availableTotalBase,
    alreadyInListBase,
    remainingBase,
    requestedBase,
    warningMessage: null,
  };
}
