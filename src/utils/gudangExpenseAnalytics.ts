import type { Sparepart } from '../hooks/useCmmsQueries';
import type { PurchaseOrder, PurchaseRequest } from '../hooks/useGudangkuQueries';
import { formatMonthYearId, shiftIsoDate } from '../lib/dateFormat';

export type ExpenseCategory =
  | 'CAPEX'
  | 'Boiler'
  | 'Sparepart'
  | 'Consumable'
  | 'Tool'
  | 'Jasa'
  | 'Sumur';

export const ALL_EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'CAPEX',
  'Boiler',
  'Sparepart',
  'Consumable',
  'Tool',
  'Jasa',
  'Sumur',
];

export const EXPENSE_CATEGORY_META: Record<
  ExpenseCategory,
  { label: string; color: string; barClass: string; textClass: string }
> = {
  CAPEX: { label: 'CAPEX', color: '#A78BFA', barClass: 'bg-violet-500', textClass: 'text-violet-300' },
  Boiler: { label: 'Boiler', color: '#F97316', barClass: 'bg-orange-500', textClass: 'text-orange-300' },
  Sparepart: { label: 'Sparepart', color: '#D4AF37', barClass: 'bg-[#D4AF37]', textClass: 'text-[#F3DC99]' },
  Consumable: { label: 'Consumable', color: '#10B981', barClass: 'bg-emerald-500', textClass: 'text-emerald-300' },
  Tool: { label: 'Tool', color: '#38BDF8', barClass: 'bg-sky-500', textClass: 'text-sky-300' },
  Jasa: { label: 'Jasa', color: '#F59E0B', barClass: 'bg-amber-500', textClass: 'text-amber-300' },
  Sumur: { label: 'Sumur', color: '#F43F5E', barClass: 'bg-rose-500', textClass: 'text-rose-300' },
};

export type ExpensePeriodPreset =
  | '1d'
  | '7d'
  | '30d'
  | '3m'
  | '6m'
  | '1y'
  | 'month'
  | 'year'
  | 'range'
  | 'all';

export interface FlattenedPoLine {
  id: string;
  poId: string;
  nomorPo: string;
  tglPo: string;
  year: string;
  yearMonth: string;
  vendor: string;
  partCode: string;
  namaBarang: string;
  partGroup: string;
  proyek: string;
  mesin: string;
  pic: string;
  category: ExpenseCategory;
  tipeItem: string;
  qty: number;
  satuan: string;
  hargaSatuan: number;
  total: number;
  statusTerima: string;
  ditutup: boolean;
}

export function resolveExpenseCategory(
  jenis: string,
  tipeItem?: string | null
): ExpenseCategory {
  const t = String(tipeItem || '').trim().toLowerCase();
  if (t === 'capex') return 'CAPEX';
  if (t === 'boiler') return 'Boiler';
  const j = String(jenis || '').trim().toLowerCase();
  if (j === 'project' || j === 'sumur') return 'Sumur';
  if (j === 'consumable') return 'Consumable';
  if (j === 'tool' || j === 'tools') return 'Tool';
  if (j === 'jasa') return 'Jasa';
  return 'Sparepart';
}

export function flattenPoLines(
  pos: PurchaseOrder[],
  spareparts: Sparepart[],
  prs: PurchaseRequest[]
): FlattenedPoLine[] {
  const spMap = new Map<string, Sparepart>();
  for (const s of spareparts) {
    spMap.set(s.id, s);
    if (s.part_code) spMap.set(s.part_code, s);
  }
  const prMap = new Map<string, PurchaseRequest>();
  for (const p of prs) {
    if (p.nomor_pr) prMap.set(p.nomor_pr, p);
  }

  const lines: FlattenedPoLine[] = [];
  for (const po of pos) {
    const tgl = String(po.tgl_po || po.created_at || '').slice(0, 10);
    const year = tgl.slice(0, 4);
    const yearMonth = tgl.slice(0, 7);
    const vendor = po.penyedia || 'Tanpa Vendor';

    for (const it of po.items || []) {
      const sp = (it.sparepart_id && spMap.get(it.sparepart_id)) || spMap.get(it.part_code);
      const pr = it.nomor_pr ? prMap.get(it.nomor_pr) : undefined;
      const tipeItem = it.pr_item?.tipe_item || '';
      const category = resolveExpenseCategory(it.jenis, tipeItem);

      lines.push({
        id: it.id,
        poId: po.id,
        nomorPo: po.nomor_po,
        tglPo: tgl,
        year,
        yearMonth,
        vendor,
        partCode: it.part_code || sp?.part_code || '-',
        namaBarang: it.nama_barang,
        partGroup: sp?.category || it.jenis || 'Umum',
        proyek: it.pr_item?.proyek || pr?.proyek || 'Operasional',
        mesin: it.pr_item?.mesin || '-',
        pic: pr?.diajukan_oleh || po.created_by_name || 'MTC',
        category,
        tipeItem: tipeItem || it.jenis,
        qty: Number(it.qty || 0),
        satuan: it.satuan || 'pcs',
        hargaSatuan: Number(it.harga_satuan || 0),
        total: Number(it.total || 0),
        statusTerima: it.status_terima,
        ditutup: Boolean(po.ditutup || it.ditutup),
      });
    }
  }
  return lines;
}

export function getPresetDateBounds(
  preset: ExpensePeriodPreset,
  anchorDate: string,
  selectedMonth: string,
  selectedYear: string,
  rangeFrom: string,
  rangeTo: string
): { from: string; to: string; daysSpan: number } {
  const safeAnchor = anchorDate || new Date().toISOString().slice(0, 10);
  if (preset === '1d') return { from: safeAnchor, to: safeAnchor, daysSpan: 1 };
  if (preset === '7d') return { from: shiftIsoDate(safeAnchor, -6), to: safeAnchor, daysSpan: 7 };
  if (preset === '30d') return { from: shiftIsoDate(safeAnchor, -29), to: safeAnchor, daysSpan: 30 };
  if (preset === '3m') return { from: shiftIsoDate(safeAnchor, -89), to: safeAnchor, daysSpan: 90 };
  if (preset === '6m') return { from: shiftIsoDate(safeAnchor, -179), to: safeAnchor, daysSpan: 180 };
  if (preset === '1y') return { from: shiftIsoDate(safeAnchor, -364), to: safeAnchor, daysSpan: 365 };
  if (preset === 'month' && selectedMonth) {
    const [y, m] = selectedMonth.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return {
      from: `${selectedMonth}-01`,
      to: `${selectedMonth}-${String(lastDay).padStart(2, '0')}`,
      daysSpan: lastDay,
    };
  }
  if (preset === 'year' && selectedYear && selectedYear !== 'all') {
    return { from: `${selectedYear}-01-01`, to: `${selectedYear}-12-31`, daysSpan: 365 };
  }
  if (preset === 'range' && rangeFrom && rangeTo) {
    const ms = Math.max(
      86400000,
      new Date(`${rangeTo}T00:00:00Z`).getTime() - new Date(`${rangeFrom}T00:00:00Z`).getTime() + 86400000
    );
    return { from: rangeFrom, to: rangeTo, daysSpan: Math.max(1, Math.round(ms / 86400000)) };
  }
  return { from: '', to: '', daysSpan: 365 };
}

export function computeExpenseQuickCards(
  lines: FlattenedPoLine[],
  anchorDate: string
): Array<{
  preset: ExpensePeriodPreset;
  label: string;
  total: number;
  rowCount: number;
  poCount: number;
  avgPerDay: number;
}> {
  const defs: Array<{ preset: ExpensePeriodPreset; label: string; days: number }> = [
    { preset: '1d', label: '1 Hari', days: 1 },
    { preset: '7d', label: '7 Hari', days: 7 },
    { preset: '30d', label: '30 Hari', days: 30 },
    { preset: '3m', label: '3 Bulan', days: 90 },
    { preset: '6m', label: '6 Bulan', days: 180 },
    { preset: '1y', label: '1 Tahun', days: 365 },
  ];

  return defs.map((d) => {
    const from = shiftIsoDate(anchorDate, -(d.days - 1));
    let total = 0;
    let rowCount = 0;
    const poSet = new Set<string>();
    for (const l of lines) {
      if (l.tglPo >= from && l.tglPo <= anchorDate) {
        total += l.total;
        rowCount += 1;
        poSet.add(l.nomorPo);
      }
    }
    return {
      preset: d.preset,
      label: d.label,
      total,
      rowCount,
      poCount: poSet.size,
      avgPerDay: total / d.days,
    };
  });
}

export function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function getIsoWeekLabel(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((dt.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `W${String(weekNo).padStart(2, '0')} ${formatMonthYearId(isoDate).slice(0, 8)}`;
}
