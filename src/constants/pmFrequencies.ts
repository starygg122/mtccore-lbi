// ============================================================================
// MTCCore LBI — Master Konfigurasi Frekuensi Preventive Maintenance (SSOT)
// Satu sumber kebenaran tunggal untuk seluruh aplikasi:
// - Dropdown Form Plan PM & Filter Frekuensi
// - Generator Jadwal Bulanan (Recurrence Engine)
// - Badge / Highlight Multi-Frekuensi & Dashboard PM
// - Export Excel / CSV & Cetak PDF
// ============================================================================

export type PmCanonicalFrequency =
  | 'Harian'
  | 'Mingguan'
  | '2 Mingguan'
  | 'Bulanan'
  | '2 Bulanan'
  | '3 Bulanan'
  | '4 Bulanan'
  | '6 Bulanan'
  | 'Tahunan';

/** Kompatibel dengan input lama (`Triwulan`) sekaligus seluruh 9 frekuensi standar */
export type PmFrequencyValue = PmCanonicalFrequency | 'Triwulan';

export interface PmFrequencyMeta {
  /** Key & nilai kanonik tersimpan di database */
  value: PmCanonicalFrequency;
  /** Label tampilan penuh */
  label: string;
  /** Kode singkat untuk badge ringkas / matriks / export */
  shortCode: string;
  /** Urutan tampilan & natural sorting */
  sortOrder: number;
  /** Perkiraan interval hari (untuk penilaian risiko & jarak PM) */
  intervalDays: number;
  /** Interval bulan untuk frekuensi bulanan & kelipatannya; null untuk Harian/Mingguan/2 Mingguan */
  intervalMonths: number | null;
  /** True untuk frekuensi >= 2 Bulanan yang wajib memakai bulan mulai (anchor) */
  isMultiMonth: boolean;
  /** Kelas Tailwind badge dual-theme (Light & Dark) */
  badgeClass: string;
  /** Warna hex konsisten untuk grafik Dashboard & ekspor */
  chartColor: string;
}

export const PM_MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

export const PM_MONTH_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

/**
 * Daftar Master 9 Frekuensi PM Standar (Single Source of Truth).
 */
export const PM_FREQUENCIES: readonly PmFrequencyMeta[] = [
  {
    value: 'Harian',
    label: 'Harian',
    shortCode: '1D',
    sortOrder: 1,
    intervalDays: 1,
    intervalMonths: null,
    isMultiMonth: false,
    badgeClass:
      'bg-sky-50 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-300 dark:border-sky-500/40',
    chartColor: '#0EA5E9',
  },
  {
    value: 'Mingguan',
    label: 'Mingguan',
    shortCode: '1W',
    sortOrder: 2,
    intervalDays: 7,
    intervalMonths: null,
    isMultiMonth: false,
    badgeClass:
      'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 border-indigo-300 dark:border-indigo-500/40',
    chartColor: '#6366F1',
  },
  {
    value: '2 Mingguan',
    label: '2 Mingguan',
    shortCode: '2W',
    sortOrder: 3,
    intervalDays: 14,
    intervalMonths: null,
    isMultiMonth: false,
    badgeClass:
      'bg-violet-50 dark:bg-violet-500/15 text-violet-800 dark:text-violet-300 border-violet-300 dark:border-violet-500/40',
    chartColor: '#8B5CF6',
  },
  {
    value: 'Bulanan',
    label: 'Bulanan',
    shortCode: '1M',
    sortOrder: 4,
    intervalDays: 30,
    intervalMonths: 1,
    isMultiMonth: false,
    badgeClass:
      'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-400/60 dark:border-amber-500/40',
    chartColor: '#F59E0B',
  },
  {
    value: '2 Bulanan',
    label: '2 Bulanan',
    shortCode: '2M',
    sortOrder: 5,
    intervalDays: 61,
    intervalMonths: 2,
    isMultiMonth: true,
    badgeClass:
      'bg-teal-50 dark:bg-teal-500/15 text-teal-800 dark:text-teal-300 border-teal-300 dark:border-teal-500/40',
    chartColor: '#14B8A6',
  },
  {
    value: '3 Bulanan',
    label: '3 Bulanan',
    shortCode: '3M',
    sortOrder: 6,
    intervalDays: 91,
    intervalMonths: 3,
    isMultiMonth: true,
    badgeClass:
      'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/40',
    chartColor: '#10B981',
  },
  {
    value: '4 Bulanan',
    label: '4 Bulanan',
    shortCode: '4M',
    sortOrder: 7,
    intervalDays: 122,
    intervalMonths: 4,
    isMultiMonth: true,
    badgeClass:
      'bg-cyan-50 dark:bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 border-cyan-300 dark:border-cyan-500/40',
    chartColor: '#06B6D4',
  },
  {
    value: '6 Bulanan',
    label: '6 Bulanan',
    shortCode: '6M',
    sortOrder: 8,
    intervalDays: 182,
    intervalMonths: 6,
    isMultiMonth: true,
    badgeClass:
      'bg-orange-50 dark:bg-orange-500/15 text-orange-800 dark:text-orange-300 border-orange-300 dark:border-orange-500/40',
    chartColor: '#F97316',
  },
  {
    value: 'Tahunan',
    label: 'Tahunan',
    shortCode: '1Y',
    sortOrder: 9,
    intervalDays: 365,
    intervalMonths: 12,
    isMultiMonth: true,
    badgeClass:
      'bg-rose-50 dark:bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-300 dark:border-rose-500/40',
    chartColor: '#F43F5E',
  },
] as const;

export const PM_FREQUENCY_LIST: readonly PmCanonicalFrequency[] = PM_FREQUENCIES.map(
  (item) => item.value
);

export const PM_FREQUENCY_MAP: Record<PmCanonicalFrequency, PmFrequencyMeta> = PM_FREQUENCIES.reduce(
  (acc, item) => {
    acc[item.value] = item;
    return acc;
  },
  {} as Record<PmCanonicalFrequency, PmFrequencyMeta>
);

export const PM_FREQUENCY_SORT_ORDER: Record<PmCanonicalFrequency, number> = PM_FREQUENCIES.reduce(
  (acc, item) => {
    acc[item.value] = item.sortOrder;
    return acc;
  },
  {} as Record<PmCanonicalFrequency, number>
);

export const PM_FREQUENCY_INTERVAL_DAYS: Record<PmCanonicalFrequency, number> =
  PM_FREQUENCIES.reduce(
    (acc, item) => {
      acc[item.value] = item.intervalDays;
      return acc;
    },
    {} as Record<PmCanonicalFrequency, number>
  );

export function stripLegacyPmFrequencyTag(catatan?: string | null): string {
  return String(catatan || '')
    .replace(/\[Frek asli:\s*[^\]]+\]\s*/gi, '')
    .trim();
}

/**
 * Normalisasi Anti-Silent-Drop untuk seluruh string frekuensi PM
 * (menangani variasi penulisan seperti `2_bulanan`, `2 bulanan`, `bimonthly`,
 * `triwulan`, `4_bulan`, `caturwulan`, `semester`, typo spasi, atau tag `[Frek asli: ...]`).
 * TIDAK PERNAH mengembalikan null/empty sehingga data lama tidak akan pernah hilang diam-diam.
 */
export function normalizePmFrequency(
  rawFreq?: string | null,
  catatan?: string | null
): PmCanonicalFrequency {
  let candidate = String(rawFreq || '').trim();

  // Tag legacy [Frek asli: ...] tetap menjadi sumber prioritas bila kolom frekuensi masih nilai lama
  if (catatan) {
    const tagMatch = /\[Frek asli:\s*([^\]]+)\]/i.exec(catatan);
    if (tagMatch?.[1]?.trim()) {
      const lowRaw = candidate.toLowerCase();
      if (!lowRaw || lowRaw === 'triwulan' || lowRaw === 'bulanan') {
        candidate = tagMatch[1].trim();
      }
    }
  }

  const clean = candidate
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!clean) return 'Bulanan';

  // Harian
  if (
    clean === 'harian' ||
    clean === 'daily' ||
    clean === '1d' ||
    clean === '1 hari' ||
    clean === 'setiap hari' ||
    clean === 'tiap hari' ||
    clean.includes('harian')
  ) {
    return 'Harian';
  }

  // 2 Mingguan (cek sebelum Mingguan!)
  if (
    clean === '2 mingguan' ||
    clean === '2 minggu' ||
    clean === 'dua mingguan' ||
    clean === 'biweekly' ||
    clean === 'bi weekly' ||
    clean === 'fortnightly' ||
    clean === '2w' ||
    clean === '14 hari' ||
    clean.includes('2 minggu') ||
    clean.includes('dua minggu')
  ) {
    return '2 Mingguan';
  }

  // Mingguan
  if (
    clean === 'mingguan' ||
    clean === 'weekly' ||
    clean === '1w' ||
    clean === '1 minggu' ||
    clean === '7 hari' ||
    clean.includes('minggu')
  ) {
    return 'Mingguan';
  }

  // 2 Bulanan
  if (
    clean === '2 bulanan' ||
    clean === '2 bulan' ||
    clean === 'dua bulanan' ||
    clean === 'bimonthly' ||
    clean === 'bi monthly' ||
    clean === '2m' ||
    clean.includes('2 bulan') ||
    clean.includes('dua bulan') ||
    clean.includes('bimonth')
  ) {
    return '2 Bulanan';
  }

  // 3 Bulanan / Triwulan
  if (
    clean === '3 bulanan' ||
    clean === '3 bulan' ||
    clean === 'tiga bulanan' ||
    clean === 'triwulan' ||
    clean === 'triwulanan' ||
    clean === 'quarterly' ||
    clean === 'quarter' ||
    clean === 'kuartal' ||
    clean === '3m' ||
    clean.includes('3 bulan') ||
    clean.includes('triwulan') ||
    clean.includes('quarter') ||
    clean.includes('kuartal')
  ) {
    return '3 Bulanan';
  }

  // 4 Bulanan / Caturwulan
  if (
    clean === '4 bulanan' ||
    clean === '4 bulan' ||
    clean === 'empat bulanan' ||
    clean === 'caturwulan' ||
    clean === 'quadrimonthly' ||
    clean === '4m' ||
    clean.includes('4 bulan') ||
    clean.includes('empat bulan') ||
    clean.includes('caturwulan')
  ) {
    return '4 Bulanan';
  }

  // 6 Bulanan / Semester
  if (
    clean === '6 bulanan' ||
    clean === '6 bulan' ||
    clean === 'enam bulanan' ||
    clean === 'semester' ||
    clean === 'semesteran' ||
    clean === 'semiannual' ||
    clean === 'semi annual' ||
    clean === '6m' ||
    clean.includes('6 bulan') ||
    clean.includes('enam bulan') ||
    clean.includes('semester') ||
    clean.includes('semiannual')
  ) {
    return '6 Bulanan';
  }

  // Tahunan / 12 Bulanan
  if (
    clean === 'tahunan' ||
    clean === 'yearly' ||
    clean === 'annual' ||
    clean === 'annually' ||
    clean === '1 tahun' ||
    clean === '12 bulan' ||
    clean === '12 bulanan' ||
    clean === '1y' ||
    clean.includes('tahun') ||
    clean.includes('12 bulan') ||
    clean.includes('annual') ||
    clean.includes('yearly')
  ) {
    return 'Tahunan';
  }

  // Bulanan / Default aman (No Silent Drop)
  return 'Bulanan';
}

export function getPmFrequencyMeta(
  rawFreq?: string | null,
  catatan?: string | null
): PmFrequencyMeta {
  const canonical = normalizePmFrequency(rawFreq, catatan);
  return PM_FREQUENCY_MAP[canonical];
}

export function getPmFrequencySortOrder(rawFreq?: string | null): number {
  if (!rawFreq) return 99;
  const canonical = normalizePmFrequency(rawFreq);
  return PM_FREQUENCY_SORT_ORDER[canonical] ?? 50;
}

export function isMultiMonthFrequency(rawFreq?: string | null): boolean {
  return getPmFrequencyMeta(rawFreq).isMultiMonth;
}

/**
 * Mengurai YYYY-MM-DD menjadi { year, month (1..12), day }.
 */
export function parseAnchorYearMonth(iso?: string | null): {
  year: number;
  month: number;
  day: number;
} | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(String(iso).trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = m[3] ? Number(m[3]) : 1;
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return { year, month, day };
}

/**
 * Rumus standar recurrence kelipatan bulan berbasis anchor (start_date):
 * `((tahunTarget - tahunMulai) * 12 + (bulanTarget - bulanMulai)) % intervalBulan === 0`
 * dengan syarat `diff >= 0` bila `respectBeforeAnchor = true`.
 */
export function isTargetMonthActiveForPlan(params: {
  frekuensi: PmCanonicalFrequency;
  targetYear: number;
  targetMonth: number; // 1..12
  anchorYear: number;
  anchorMonth: number; // 1..12
  respectBeforeAnchor?: boolean;
}): boolean {
  const meta = PM_FREQUENCY_MAP[params.frekuensi];
  const interval = meta.intervalMonths;
  if (!interval || interval <= 1) return true;

  const diff =
    (params.targetYear - params.anchorYear) * 12 +
    (params.targetMonth - params.anchorMonth);

  if (params.respectBeforeAnchor !== false && diff < 0) {
    return false;
  }

  return ((diff % interval) + interval) % interval === 0;
}

/**
 * Menghasilkan preview daftar bulan aktif (dalam 12 bulan ke depan dari bulan mulai)
 * untuk ditampilkan real-time pada modal Edit/Tambah Plan PM.
 * Contoh: `2 Bulanan` mulai Desember (12) -> `Des, Feb, Apr, Jun, Agu, Okt`.
 */
export function getActiveCycleMonthsPreview(
  frekuensi: PmCanonicalFrequency,
  anchorMonth1To12: number
): {
  months: number[];
  shortLabels: string[];
  formatted: string;
} {
  const meta = PM_FREQUENCY_MAP[frekuensi];
  const safeAnchor = Math.max(1, Math.min(12, Math.trunc(anchorMonth1To12) || 1));

  if (!meta.intervalMonths || meta.intervalMonths <= 1) {
    const all = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    return {
      months: all,
      shortLabels: all.map((m) => PM_MONTH_SHORT_ID[m - 1]),
      formatted: 'Setiap bulan (Jan – Des)',
    };
  }

  const step = meta.intervalMonths;
  const months: number[] = [];
  for (let offset = 0; offset < 12; offset += step) {
    const m = ((safeAnchor - 1 + offset) % 12) + 1;
    months.push(m);
  }
  const shortLabels = months.map((m) => PM_MONTH_SHORT_ID[m - 1]);
  return {
    months,
    shortLabels,
    formatted: shortLabels.join(', '),
  };
}

/**
 * Menghitung label jadwal terdekat (bulan/tanggal) dari suatu plan PM relatif terhadap `refDateIso`
 * untuk pesan toast sukses yang informatif setelah Admin menyimpan Edit/Tambah Plan PM.
 */
export function getNearestScheduleSummary(params: {
  frekuensi: PmCanonicalFrequency;
  mulaiPlanIso?: string | null;
  refDateIso: string;
}): string {
  const meta = PM_FREQUENCY_MAP[params.frekuensi];
  const ref = parseAnchorYearMonth(params.refDateIso) || { year: 2026, month: 12, day: 1 };
  const anchor = parseAnchorYearMonth(params.mulaiPlanIso);

  if (!meta.intervalMonths || meta.intervalMonths <= 1) {
    const startTarget =
      anchor &&
      (anchor.year > ref.year ||
        (anchor.year === ref.year && anchor.month > ref.month))
        ? anchor
        : ref;
    return `${PM_MONTH_SHORT_ID[startTarget.month - 1]} ${startTarget.year}`;
  }

  const anchorYear = anchor ? anchor.year : ref.year;
  const anchorMonth = anchor ? anchor.month : 1;

  for (let offset = 0; offset < 24; offset += 1) {
    const totalMonths = ref.year * 12 + (ref.month - 1) + offset;
    const y = Math.floor(totalMonths / 12);
    const m = (totalMonths % 12) + 1;
    if (
      isTargetMonthActiveForPlan({
        frekuensi: params.frekuensi,
        targetYear: y,
        targetMonth: m,
        anchorYear,
        anchorMonth,
        respectBeforeAnchor: Boolean(anchor),
      })
    ) {
      return `${PM_MONTH_SHORT_ID[m - 1]} ${y}`;
    }
  }

  return `${PM_MONTH_SHORT_ID[anchorMonth - 1]} ${anchorYear}`;
}

/**
 * Saat admin mengubah frekuensi ke kelipatan bulan (>= 2 Bulanan) pada layar bulan aktif:
 * - Jika admin sudah secara sengaja memilih Bulan Mulai / Tanggal Acuan (`isUserCustomAnchor = true`),
 *   pertahankan pilihan tersebut.
 * - Jika `currentMulaiPlan` kosong ATAU siklusnya tidak mencakup bulan aktif `(activeYear, activeMonth)`
 *   (mis. plan lama `Bulanan` dengan `mulai_plan = 2026-01-01` diubah ke `2 Bulanan` pada Des 2026),
 *   otomatis arahkan ke awal bulan aktif agar plan tetap muncul di layar bulan aktif.
 * - Jika `currentMulaiPlan` sudah selaras dengan bulan aktif, pertahankan agar histori bulan sebelumnya tetap utuh.
 */
export function resolveSmartMulaiPlanOnFreqChange(params: {
  nextFreq: PmCanonicalFrequency;
  currentMulaiPlan?: string | null;
  activeYear: number;
  activeMonth: number;
  isUserCustomAnchor?: boolean;
}): string {
  const current = String(params.currentMulaiPlan || '').trim();
  if (!isMultiMonthFrequency(params.nextFreq)) {
    return current;
  }
  if (params.isUserCustomAnchor && current) {
    return current;
  }
  const activeFirstIso = `${params.activeYear}-${String(params.activeMonth).padStart(2, '0')}-01`;
  const parsed = parseAnchorYearMonth(current);
  if (!parsed) {
    return activeFirstIso;
  }
  const hitsActiveMonth = isTargetMonthActiveForPlan({
    frekuensi: params.nextFreq,
    targetYear: params.activeYear,
    targetMonth: params.activeMonth,
    anchorYear: parsed.year,
    anchorMonth: parsed.month,
    respectBeforeAnchor: true,
  });
  return hitsActiveMonth ? current : activeFirstIso;
}
