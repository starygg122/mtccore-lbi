import type { SearchableSelectOption } from '../components/ui/SearchableSelect';
import { formatStockWithConversions, type SparepartUomLike } from './uomUtils';

export interface SparepartSelectSource extends SparepartUomLike {
  id: string;
  part_code?: string | null;
  part_name?: string | null;
  kode_sku_accurate?: string | null;
  category?: string | null;
  lokasi_rak?: string | null;
  rack_location?: string | null;
  lokasi?: string | null;
  current_stock?: number | null;
  stok_reservasi?: number | null;
  unit?: string | null;
}

export interface ToolSelectSource {
  id: string;
  kode_alat?: string | null;
  nama_alat?: string | null;
  kategori?: string | null;
  category?: string | null;
  lokasi?: string | null;
  kondisi?: string | null;
  jumlah_tersedia?: number | null;
}

export interface AssetSelectSource {
  id: string;
  asset_code?: string | null;
  asset_name?: string | null;
  facility?: string | null;
  lokasi?: string | null;
  gedung_area?: string | null;
  divisi?: string | null;
  room_code?: string | null;
  status?: string | null;
}

export function buildSparepartOption(
  sp: SparepartSelectSource,
  opts?: {
    groupOverride?: string;
    labelPrefix?: string;
    useAvailableStock?: boolean;
  }
): SearchableSelectOption {
  const code = sp.part_code || '-';
  const name = sp.part_name || '-';
  const rawStock = Number(sp.current_stock ?? 0);
  const availableStock = Math.max(0, rawStock - Number(sp.stok_reservasi ?? 0));
  const displayStock = opts?.useAvailableStock ? availableStock : rawStock;

  let stockText = `${displayStock} ${sp.unit || 'pcs'}`.trim();
  if (!opts?.useAvailableStock) {
    try {
      stockText = formatStockWithConversions(sp).compactSummary;
    } catch {
      stockText = `${rawStock} ${sp.unit || 'pcs'}`.trim();
    }
  }

  const rak = sp.lokasi_rak || sp.rack_location || sp.lokasi || '';
  const subParts = [rak ? `Rak: ${rak}` : 'Lokasi belum diatur'];
  if (sp.kode_sku_accurate) subParts.push(`SKU: ${sp.kode_sku_accurate}`);

  return {
    value: sp.id,
    label: `${opts?.labelPrefix ? `${opts.labelPrefix} ` : ''}${code} · ${name}`,
    subLabel: subParts.join(' • '),
    badge: {
      text: `Stok: ${stockText}`,
      variant: displayStock > 0 ? 'success' : 'danger',
    },
    group: opts?.groupOverride || sp.category || 'Sparepart Lainnya',
    searchKeywords: [
      code,
      name,
      sp.kode_sku_accurate,
      sp.category,
      rak,
      sp.unit,
    ]
      .filter(Boolean)
      .join(' '),
  };
}

export function buildToolOption(t: ToolSelectSource): SearchableSelectOption {
  const code = t.kode_alat || '-';
  const name = t.nama_alat || '-';
  const avail = Number(t.jumlah_tersedia ?? 0);
  const category = t.kategori || t.category || 'Alat Kerja Umum';
  const subParts = [t.lokasi || '', t.kondisi ? `Kondisi: ${t.kondisi}` : ''].filter(Boolean);

  return {
    value: t.id,
    label: `${code} · ${name}`,
    subLabel: subParts.length > 0 ? subParts.join(' • ') : undefined,
    badge: {
      text: `Stok: ${avail}`,
      variant: avail > 0 ? 'success' : 'danger',
    },
    group: category,
    searchKeywords: [code, name, category, t.lokasi, t.kondisi].filter(Boolean).join(' '),
  };
}

export function buildAssetOption(a: AssetSelectSource): SearchableSelectOption {
  const code = a.asset_code || '-';
  const name = a.asset_name || '-';
  const area = a.lokasi || a.gedung_area || a.facility || 'Area Umum';
  const group = a.divisi || a.facility || a.lokasi || 'Aset / Mesin';
  const subParts = [area];
  if (a.room_code && a.room_code !== 'RM00') subParts.push(`Ruang ${a.room_code}`);

  const isIssue = a.status && /rusak|breakdown|down|disposed/i.test(a.status);
  const isMaint = a.status && /maintenance|perbaikan|standby/i.test(a.status);

  return {
    value: a.id,
    label: `${code} — ${name}`,
    subLabel: subParts.join(' • '),
    badge: a.status
      ? {
          text: a.status,
          variant: isIssue ? 'danger' : isMaint ? 'warning' : 'success',
        }
      : undefined,
    group,
    searchKeywords: [code, name, area, group, a.room_code, a.status].filter(Boolean).join(' '),
  };
}
