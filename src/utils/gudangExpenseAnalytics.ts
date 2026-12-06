import type { Sparepart } from '../hooks/useCmmsQueries';
import type { PurchaseOrder, PurchaseRequest } from '../hooks/useGudangkuQueries';
import {
  SHORT_MONTHS_ID,
  formatDateIdStandard,
  formatMonthYearId,
  shiftIsoDate,
  shiftYearMonth,
} from '../lib/dateFormat';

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

export const OPERATIONAL_EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Sparepart',
  'Consumable',
  'Tool',
  'Jasa',
  'Sumur',
];

/**
 * Warna identitas kategori belanja sesuai badge Komposisi Kategori:
 * CAPEX = Biru, Boiler = Oranye/Merah Bata, Sparepart = Hijau,
 * Consumable = Kuning/Amber, Tool = Pink, Jasa = Hijau Tua, Sumur = Ungu.
 */
export const EXPENSE_CATEGORY_META: Record<
  ExpenseCategory,
  { label: string; color: string; barClass: string; textClass: string; badgeBg: string }
> = {
  CAPEX: {
    label: 'CAPEX',
    color: '#3B82F6',
    barClass: 'bg-blue-500',
    textClass: 'text-blue-300',
    badgeBg: 'rgba(59, 130, 246, 0.16)',
  },
  Boiler: {
    label: 'Boiler',
    color: '#EA580C',
    barClass: 'bg-orange-600',
    textClass: 'text-orange-300',
    badgeBg: 'rgba(234, 88, 12, 0.16)',
  },
  Sparepart: {
    label: 'Sparepart',
    color: '#22C55E',
    barClass: 'bg-green-500',
    textClass: 'text-green-300',
    badgeBg: 'rgba(34, 197, 94, 0.16)',
  },
  Consumable: {
    label: 'Consumable',
    color: '#EAB308',
    barClass: 'bg-yellow-500',
    textClass: 'text-yellow-300',
    badgeBg: 'rgba(234, 179, 8, 0.16)',
  },
  Tool: {
    label: 'Tool',
    color: '#EC4899',
    barClass: 'bg-pink-500',
    textClass: 'text-pink-300',
    badgeBg: 'rgba(236, 72, 153, 0.16)',
  },
  Jasa: {
    label: 'Jasa',
    color: '#15803D',
    barClass: 'bg-green-700',
    textClass: 'text-emerald-400',
    badgeBg: 'rgba(21, 128, 61, 0.22)',
  },
  Sumur: {
    label: 'Sumur',
    color: '#A855F7',
    barClass: 'bg-purple-500',
    textClass: 'text-purple-300',
    badgeBg: 'rgba(168, 85, 247, 0.16)',
  },
};

/** Warna seragam ketika lebih dari 1 kategori aktif bersamaan pada bar FILTER (Aturan 2) */
export const NEUTRAL_MULTI_CATEGORY_COLOR = '#F59E0B';

/** Warna abu-abu netral untuk batang pembanding historis di luar periode aktif (Aturan 5) */
export const OUT_OF_PERIOD_BAR_COLOR = '#D1D5DB';

/** Daftar tahun standar untuk dropdown Tahun (2024 - 2030) */
export const STANDARD_YEAR_OPTIONS = ['2024', '2025', '2026', '2027', '2028', '2029', '2030'] as const;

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

export type ExpenseChartMode = 'timeline' | 'compare_years' | 'daily' | 'weekly' | 'monthly';

export interface FlattenedPoLine {
  id: string;
  poId: string;
  nomorPo: string;
  nomorPr: string;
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

export interface MasterTimelineBucket {
  key: string;
  label: string;
  fullLabel: string;
  isOutOfPeriod: boolean;
  /** Total nominal (Rp) kategori yang aktif pada bar FILTER di bucket ini */
  activeTotal: number;
  /** Total nominal (Rp) khusus kategori yang sedang di-highlight dari Komposisi Kategori */
  highlightTotal: number;
  /** Total seluruh kategori (non-filter) untuk konteks bila diperlukan */
  poCount: number;
  rowCount: number;
  highlightPoCount: number;
  highlightRowCount: number;
}

export function formatCompactRupiah(val: number): string {
  const num = Number(val || 0);
  if (!Number.isFinite(num) || num === 0) return 'Rp0';
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  if (abs >= 1_000_000_000) {
    return `${sign}Rp${(abs / 1_000_000_000).toFixed(2).replace('.', ',')} M`;
  }
  if (abs >= 1_000_000) {
    const jt = abs / 1_000_000;
    const formatted = jt >= 100 ? Math.round(jt).toString() : jt.toFixed(1).replace('.', ',').replace(/,0$/, '');
    return `${sign}Rp${formatted} jt`;
  }
  if (abs >= 1_000) {
    return `${sign}Rp${Math.round(abs / 1_000).toLocaleString('id-ID')} rb`;
  }
  return `${sign}Rp${Math.round(abs).toLocaleString('id-ID')}`;
}

export function formatBarNominalLabel(val: number): string {
  const num = Number(val || 0);
  if (!Number.isFinite(num) || num <= 0) return '';
  if (num >= 1_000_000_000) {
    return `${(num / 1_000_000_000).toFixed(2).replace('.', ',').replace(/,00$/, '')} M`;
  }
  if (num >= 1_000_000) {
    const jt = num / 1_000_000;
    return `${jt >= 100 ? Math.round(jt) : jt.toFixed(1).replace('.', ',').replace(/,0$/, '')} jt`;
  }
  if (num >= 1_000) {
    return `${Math.round(num / 1_000)} rb`;
  }
  return `${Math.round(num)}`;
}

export function formatPercentId(value: number, fractionDigits = 1): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || num <= 0) return '0%';
  if (num > 0 && num < 0.1) return '<0,1%';
  return `${num.toFixed(fractionDigits).replace('.', ',').replace(/,0$/, '')}%`;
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
        nomorPr: it.nomor_pr || '',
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
    const match = selectedMonth.match(/^(\d{4})-(\d{2})$/);
    if (match) {
      const y = Number(match[1]);
      const m = Number(match[2]);
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      return {
        from: `${selectedMonth}-01`,
        to: `${selectedMonth}-${String(lastDay).padStart(2, '0')}`,
        daysSpan: lastDay,
      };
    }
  }
  if (preset === 'year' && selectedYear && selectedYear !== 'all') {
    const y = Number(selectedYear);
    const isLeap = Number.isFinite(y) && ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0);
    return { from: `${selectedYear}-01-01`, to: `${selectedYear}-12-31`, daysSpan: isLeap ? 366 : 365 };
  }
  if (preset === 'range' && rangeFrom && rangeTo) {
    const [from, to] = rangeFrom <= rangeTo ? [rangeFrom, rangeTo] : [rangeTo, rangeFrom];
    const ms = Math.max(
      86400000,
      new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime() + 86400000
    );
    return { from, to, daysSpan: Math.max(1, Math.round(ms / 86400000)) };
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

export function getIsoWeekKey(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const isoYear = dt.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((dt.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, '0')}`;
}

export function getIsoWeekLabel(isoDate: string): string {
  const key = getIsoWeekKey(isoDate);
  const match = key.match(/^(\d{4})-W(\d{2})$/);
  if (!match) return key;
  return `W${match[2]} '${match[1].slice(2)}`;
}

function enumerateYearMonths(startYm: string, endYm: string): string[] {
  if (!startYm || !endYm || startYm > endYm) return [];
  const list: string[] = [];
  let cursor = startYm;
  let guard = 0;
  while (cursor <= endYm && guard < 120) {
    list.push(cursor);
    cursor = shiftYearMonth(cursor, 1);
    guard += 1;
  }
  return list;
}

function formatMonthAxisLabel(ym: string, singleYear: boolean): string {
  const m = ym.match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym;
  const monthIdx = Number(m[2]) - 1;
  const shortMon = SHORT_MONTHS_ID[monthIdx] || m[2];
  return singleYear ? shortMon : `${shortMon} '${m[1].slice(2)}`;
}

/**
 * Membangun array `masterTimeline` utuh (seluruh bucket waktu dengan nilai default `total: 0`)
 * lalu memetakan transaksi terfilter ke dalam bucket tersebut.
 * Bucket kosong TIDAK PERNAH dihapus agar label sumbu-X tetap lengkap & tidak bergeser.
 */
export function buildMasterTimeline(params: {
  /** Baris PO yang sudah difilter kategori/vendor/group/project/search, TANPA filter tanggal agar konteks historis di luar periode tetap bisa dirender (Aturan 5) */
  allContextLines: FlattenedPoLine[];
  preset: ExpensePeriodPreset;
  bounds: { from: string; to: string; daysSpan: number };
  anchorDate: string;
  selectedYear: string;
  selectedMonth: string;
  chartMode: ExpenseChartMode;
  focusCategory: ExpenseCategory | null;
}): MasterTimelineBucket[] {
  const {
    allContextLines,
    preset,
    bounds,
    anchorDate,
    selectedYear,
    selectedMonth,
    chartMode,
    focusCategory,
  } = params;

  const safeAnchor = anchorDate || new Date().toISOString().slice(0, 10);
  const anchorYm = safeAnchor.slice(0, 7);

  // 1. Tentukan master slots (key, label, fullLabel, isOutOfPeriod)
  const slots: Array<{ key: string; label: string; fullLabel: string; isOutOfPeriod: boolean }> = [];

  if (chartMode === 'monthly' || chartMode === 'timeline') {
    let months: string[] = [];
    const activeStartYm = bounds.from ? bounds.from.slice(0, 7) : '';
    const activeEndYm = bounds.to ? bounds.to.slice(0, 7) : '';

    if (preset === 'year') {
      const yr = selectedYear && selectedYear !== 'all' ? selectedYear : safeAnchor.slice(0, 4);
      months = Array.from({ length: 12 }, (_, i) => `${yr}-${String(i + 1).padStart(2, '0')}`);
    } else if (preset === 'month' && selectedMonth) {
      // Tampilkan 12 bulan penuh tahun tersebut agar bulan terpilih terlihat posisinya dalam Jan-Des,
      // sementara 11 bulan lain menjadi konteks pembanding historis (abu-abu netral - Aturan 5).
      const yr = selectedMonth.slice(0, 4);
      months = Array.from({ length: 12 }, (_, i) => `${yr}-${String(i + 1).padStart(2, '0')}`);
    } else if (preset === 'range' && activeStartYm && activeEndYm) {
      const spanMonths = enumerateYearMonths(activeStartYm, activeEndYm);
      if (spanMonths.length === 1) {
        // Rentang berada dalam 1 bulan → tampilkan 12 bulan tahun tsb dengan bulan lain sebagai konteks abu-abu
        const yr = activeStartYm.slice(0, 4);
        months = Array.from({ length: 12 }, (_, i) => `${yr}-${String(i + 1).padStart(2, '0')}`);
      } else {
        months = spanMonths;
      }
    } else if (
      preset === '1d' ||
      preset === '7d' ||
      preset === '30d' ||
      preset === '3m' ||
      preset === '6m' ||
      preset === '1y'
    ) {
      // Tampilkan 12 bulan bergulir berakhir di bulan anchorDate; bulan di luar rentang bounds jadi abu-abu historis
      const start12 = shiftYearMonth(anchorYm, -11);
      months = enumerateYearMonths(start12, anchorYm);
    } else {
      // preset === 'all'
      let minYm = '';
      let maxYm = '';
      for (const l of allContextLines) {
        if (!l.yearMonth) continue;
        if (!minYm || l.yearMonth < minYm) minYm = l.yearMonth;
        if (!maxYm || l.yearMonth > maxYm) maxYm = l.yearMonth;
      }
      if (!minYm || !maxYm) {
        const yr = safeAnchor.slice(0, 4);
        months = Array.from({ length: 12 }, (_, i) => `${yr}-${String(i + 1).padStart(2, '0')}`);
      } else {
        const allSpan = enumerateYearMonths(minYm, maxYm);
        // Jika rentang sangat panjang (>36 bulan), ambil 36 bulan terakhir agar tetap terbaca
        months = allSpan.length > 36 ? allSpan.slice(-36) : allSpan;
      }
    }

    const yearsInView = new Set(months.map((ym) => ym.slice(0, 4)));
    const singleYear = yearsInView.size <= 1;

    for (const ym of months) {
      const isOutOfPeriod =
        preset !== 'all' && Boolean(activeStartYm && activeEndYm && (ym < activeStartYm || ym > activeEndYm));
      slots.push({
        key: ym,
        label: formatMonthAxisLabel(ym, singleYear),
        fullLabel: formatMonthYearId(ym),
        isOutOfPeriod,
      });
    }
  } else if (chartMode === 'daily') {
    const endDate = bounds.to || safeAnchor;
    let startDate = bounds.from || shiftIsoDate(endDate, -29);
    const msDiff =
      new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${startDate}T00:00:00Z`).getTime();
    const totalDays = Math.round(msDiff / 86400000) + 1;
    // Jika rentang > 31 hari, fokuskan ke 31 hari terakhir agar setiap tanggal terbaca rapi
    if (totalDays > 31) {
      startDate = shiftIsoDate(endDate, -30);
    } else if (totalDays < 7) {
      // Berikan minimal 7 hari konteks historis (hari sebelum bounds.from ditandai out-of-period)
      startDate = shiftIsoDate(endDate, -6);
    }

    let cursor = startDate;
    let guard = 0;
    while (cursor <= endDate && guard < 35) {
      const isOutOfPeriod =
        preset !== 'all' && Boolean(bounds.from && bounds.to && (cursor < bounds.from || cursor > bounds.to));
      const dd = cursor.slice(8, 10);
      const mmIdx = Number(cursor.slice(5, 7)) - 1;
      const mon = SHORT_MONTHS_ID[mmIdx] || cursor.slice(5, 7);
      slots.push({
        key: cursor,
        label: `${dd} ${mon}`,
        fullLabel: formatDateIdStandard(cursor),
        isOutOfPeriod,
      });
      cursor = shiftIsoDate(cursor, 1);
      guard += 1;
    }
  } else if (chartMode === 'weekly') {
    const endDate = bounds.to || safeAnchor;
    let startDate = bounds.from || shiftIsoDate(endDate, -112); // 16 minggu
    const msDiff =
      new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${startDate}T00:00:00Z`).getTime();
    const totalDays = Math.round(msDiff / 86400000) + 1;
    if (totalDays > 182) {
      startDate = shiftIsoDate(endDate, -175); // maks 26 minggu terakhir
    } else if (totalDays < 42) {
      startDate = shiftIsoDate(endDate, -41); // min 6 minggu konteks
    }

    const seenWeeks = new Set<string>();
    const activeWeekKeys = new Set<string>();
    if (bounds.from && bounds.to) {
      let c = bounds.from;
      let g = 0;
      while (c <= bounds.to && g < 400) {
        activeWeekKeys.add(getIsoWeekKey(c));
        c = shiftIsoDate(c, 1);
        g += 1;
      }
    }

    let cursor = startDate;
    let guard = 0;
    while (cursor <= endDate && guard < 200) {
      const wkKey = getIsoWeekKey(cursor);
      if (!seenWeeks.has(wkKey)) {
        seenWeeks.add(wkKey);
        const isOutOfPeriod = preset !== 'all' && activeWeekKeys.size > 0 && !activeWeekKeys.has(wkKey);
        slots.push({
          key: wkKey,
          label: getIsoWeekLabel(cursor),
          fullLabel: `Minggu ${getIsoWeekLabel(cursor)}`,
          isOutOfPeriod,
        });
      }
      cursor = shiftIsoDate(cursor, 1);
      guard += 1;
    }
  }

  // 2. Map data transaksi ke dalam masterTimeline (dengan nilai default 0)
  const bucketMap = new Map<
    string,
    MasterTimelineBucket & { _poSet: Set<string>; _hlPoSet: Set<string> }
  >();
  for (const s of slots) {
    bucketMap.set(s.key, {
      key: s.key,
      label: s.label,
      fullLabel: s.fullLabel,
      isOutOfPeriod: s.isOutOfPeriod,
      activeTotal: 0,
      highlightTotal: 0,
      poCount: 0,
      rowCount: 0,
      highlightPoCount: 0,
      highlightRowCount: 0,
      _poSet: new Set<string>(),
      _hlPoSet: new Set<string>(),
    });
  }

  for (const line of allContextLines) {
    let key = line.yearMonth;
    if (chartMode === 'daily') key = line.tglPo;
    else if (chartMode === 'weekly') key = getIsoWeekKey(line.tglPo);

    const bucket = bucketMap.get(key);
    if (!bucket) continue;

    // Untuk batang dalam periode yang dibatasi tanggal harian (misal 1d/7d/range parsial dalam bulan),
    // pastikan transaksi di dalam bulan yang sedang aktif hanya menghitung transaksi yang masuk bounds jika preset parsial
    if (
      !bucket.isOutOfPeriod &&
      preset !== 'all' &&
      (chartMode === 'monthly' || chartMode === 'timeline') &&
      bounds.from &&
      bounds.to
    ) {
      if (line.tglPo < bounds.from || line.tglPo > bounds.to) continue;
    }

    bucket.activeTotal += line.total;
    bucket.rowCount += 1;
    bucket._poSet.add(line.nomorPo);

    if (focusCategory && line.category === focusCategory) {
      bucket.highlightTotal += line.total;
      bucket.highlightRowCount += 1;
      bucket._hlPoSet.add(line.nomorPo);
    }
  }

  return slots.map((s) => {
    const b = bucketMap.get(s.key)!;
    return {
      key: b.key,
      label: b.label,
      fullLabel: b.fullLabel,
      isOutOfPeriod: b.isOutOfPeriod,
      activeTotal: b.activeTotal,
      highlightTotal: b.highlightTotal,
      poCount: b._poSet.size,
      rowCount: b.rowCount,
      highlightPoCount: b._hlPoSet.size,
      highlightRowCount: b.highlightRowCount,
    };
  });
}
