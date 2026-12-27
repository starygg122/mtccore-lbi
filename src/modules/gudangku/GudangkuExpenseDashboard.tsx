import React, { useMemo, useState } from 'react';
import type { Sparepart } from '../../hooks/useCmmsQueries';
import type { PurchaseOrder, PurchaseRequest, ReceivingOrder } from '../../hooks/useGudangkuQueries';
import { formatWibDate, getSyncedServerNowMs } from '../../hooks/useServerTime';
import {
  SHORT_MONTHS_ID,
  formatDateIdStandard,
  formatMonthYearId,
} from '../../lib/dateFormat';
import { formatQty, formatRupiah } from '../../lib/accurateParser';
import {
  ALL_EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_META,
  OPERATIONAL_EXPENSE_CATEGORIES,
  STANDARD_YEAR_OPTIONS,
  buildMasterTimeline,
  computeExpenseQuickCards,
  computeMedian,
  flattenPoLines,
  formatCompactRupiah,
  formatPercentId,
  formatRupiahAxisTick,
  getIsoWeekKey,
  getPresetDateBounds,
  type ExpenseCategory,
  type ExpenseChartMode,
  type ExpensePeriodPreset,
} from '../../utils/gudangExpenseAnalytics';
import { DateNavigator } from '../../components/ui/DateNavigator';
import { DateRangePicker } from '../../components/ui/DateRangePicker';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { InteractiveAreaLineChart } from '../../components/charts/TelemetryCharts';
import { DashboardRekapSkeleton } from '../../components/ui/SkeletonShimmer';
import { useInitialLoadGuard } from '../../hooks/useDelayedSkeleton';
import { ExpenseTrendBarChart } from './ExpenseTrendBarChart';

interface GudangkuExpenseDashboardProps {
  purchaseOrders: PurchaseOrder[];
  purchaseRequests: PurchaseRequest[];
  receivingOrders: ReceivingOrder[];
  spareparts: Sparepart[];
  isLoading?: boolean;
}

type RankingTab = 'part' | 'vendor' | 'group' | 'category' | 'month' | 'pic';

const QUICK_RANGE_PRESETS: Array<{ id: ExpensePeriodPreset; label: string }> = [
  { id: '1d', label: 'Hari Ini' },
  { id: '7d', label: '7 Hari' },
  { id: '30d', label: '30 Hari' },
  { id: '3m', label: '3 Bulan' },
  { id: '6m', label: '6 Bulan' },
  { id: '1y', label: '1 Tahun' },
];

export const GudangkuExpenseDashboard: React.FC<GudangkuExpenseDashboardProps> = ({
  purchaseOrders,
  purchaseRequests,
  receivingOrders,
  spareparts,
  isLoading = false,
}) => {
  const allLines = useMemo(
    () => flattenPoLines(purchaseOrders, spareparts, purchaseRequests),
    [purchaseOrders, spareparts, purchaseRequests]
  );

  // Tanggal aktual WIB (server time tersinkronisasi) — TIDAK pernah fallback diam-diam ke tanggal PO lama
  const [serverTodayWib] = useState(() => formatWibDate(getSyncedServerNowMs()));

  const yearOptions = useMemo(() => {
    const yrs = new Set<string>(STANDARD_YEAR_OPTIONS);
    yrs.add(serverTodayWib.slice(0, 4));
    for (const l of allLines) {
      if (l.year && /^\d{4}$/.test(l.year)) yrs.add(l.year);
    }
    return [...yrs].sort((a, b) => Number(a) - Number(b));
  }, [allLines, serverTodayWib]);

  const [preset, setPreset] = useState<ExpensePeriodPreset>('all');
  const [customRefDate, setCustomRefDate] = useState<string | null>(null);
  const effectiveAnchorDate = customRefDate || serverTodayWib;

  const [customYear, setCustomYear] = useState<string | null>(null);
  const selectedYear = useMemo(() => {
    if (customYear) return customYear;
    const y = serverTodayWib.slice(0, 4);
    return yearOptions.includes(y) ? y : '2026';
  }, [customYear, serverTodayWib, yearOptions]);

  // 'all' = semua bulan dalam tahun terpilih (mode year), '01'..'12' = bulan spesifik (mode month)
  const [selectedMonthNum, setSelectedMonthNum] = useState<string>('all');
  const [customRange, setCustomRange] = useState<{ from: string; to: string } | null>(null);
  const rangeFrom = customRange?.from ?? `${serverTodayWib.slice(0, 4)}-01-01`;
  const rangeTo = customRange?.to ?? serverTodayWib;

  const [selectedCategories, setSelectedCategories] = useState<Set<ExpenseCategory>>(
    () => new Set(ALL_EXPENSE_CATEGORIES)
  );
  const [vendorFilter, setVendorFilter] = useState('all');
  const [groupFilter, setGroupFilter] = useState('all');
  const [projectFilter, setProjectFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Drill-down focus state (klik batang grafik atau klik item Komposisi Kategori untuk highlight)
  const [focusPeriodKey, setFocusPeriodKey] = useState<string | null>(null);
  const [focusCategory, setFocusCategory] = useState<ExpenseCategory | null>(null);
  const [chartMode, setChartMode] = useState<ExpenseChartMode>('monthly');
  const [rankingTab, setRankingTab] = useState<RankingTab>('part');

  const selectedMonthIso =
    selectedMonthNum !== 'all' ? `${selectedYear}-${selectedMonthNum}` : `${selectedYear}-01`;

  const vendorOptions = useMemo(
    () => [...new Set(allLines.map((l) => l.vendor).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id')),
    [allLines]
  );
  const groupOptions = useMemo(
    () => [...new Set(allLines.map((l) => l.partGroup).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id')),
    [allLines]
  );
  const projectOptions = useMemo(
    () => [...new Set(allLines.map((l) => l.proyek).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id')),
    [allLines]
  );

  const bounds = useMemo(
    () =>
      getPresetDateBounds(
        preset,
        effectiveAnchorDate,
        selectedMonthIso,
        selectedYear,
        rangeFrom,
        rangeTo
      ),
    [preset, effectiveAnchorDate, selectedMonthIso, selectedYear, rangeFrom, rangeTo]
  );

  // Label human-readable periode aktif untuk sinkronisasi visual Ranking & KPI
  const activePeriodBadge = useMemo(() => {
    if (preset === 'all') return 'Semua Data';
    if (preset === '1d') return `Hari Ini (${formatDateIdStandard(bounds.from)})`;
    if (preset === 'month' && selectedMonthNum !== 'all') {
      return `${SHORT_MONTHS_ID[Number(selectedMonthNum) - 1]} ${selectedYear}`;
    }
    if (preset === 'year') return `Tahun ${selectedYear}`;
    if (bounds.from && bounds.to) {
      return `${formatDateIdStandard(bounds.from)} – ${formatDateIdStandard(bounds.to)}`;
    }
    return 'Periode Terpilih';
  }, [preset, bounds, selectedMonthNum, selectedYear]);

  // Baris PO terfilter kategori + vendor + group + project + search (tanpa batas tanggal)
  const contextLinesWithoutDate = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allLines.filter((l) => {
      if (!selectedCategories.has(l.category)) return false;
      if (vendorFilter !== 'all' && l.vendor !== vendorFilter) return false;
      if (groupFilter !== 'all' && l.partGroup !== groupFilter) return false;
      if (projectFilter !== 'all' && l.proyek !== projectFilter) return false;
      if (!q) return true;
      return (
        l.nomorPo.toLowerCase().includes(q) ||
        l.partCode.toLowerCase().includes(q) ||
        l.namaBarang.toLowerCase().includes(q) ||
        l.vendor.toLowerCase().includes(q) ||
        l.proyek.toLowerCase().includes(q)
      );
    });
  }, [allLines, selectedCategories, vendorFilter, groupFilter, projectFilter, searchQuery]);

  // Base-filtered lines murni berdasarkan bounds tanggal aktual (tanpa data hantu)
  const baseFilteredLines = useMemo(() => {
    return contextLinesWithoutDate.filter((l) => {
      if (bounds.from && l.tglPo < bounds.from) return false;
      if (bounds.to && l.tglPo > bounds.to) return false;
      return true;
    });
  }, [contextLinesWithoutDate, bounds]);

  // Master Timeline utuh (slot 0 tetap dirender di sumbu-X)
  const masterTimeline = useMemo(
    () =>
      buildMasterTimeline({
        allContextLines: contextLinesWithoutDate,
        preset,
        bounds,
        anchorDate: effectiveAnchorDate,
        selectedYear,
        selectedMonth: selectedMonthIso,
        chartMode,
        focusCategory,
      }),
    [
      contextLinesWithoutDate,
      preset,
      bounds,
      effectiveAnchorDate,
      selectedYear,
      selectedMonthIso,
      chartMode,
      focusCategory,
    ]
  );

  // Bila user mengklik batang konteks historis di luar periode aktif, izinkan inspeksi batang tersebut
  const isFocusedBucketOutOfPeriod = useMemo(() => {
    if (!focusPeriodKey) return false;
    return masterTimeline.some((b) => b.key === focusPeriodKey && b.isOutOfPeriod);
  }, [focusPeriodKey, masterTimeline]);

  const periodScopedSource = isFocusedBucketOutOfPeriod ? contextLinesWithoutDate : baseFilteredLines;

  // Lines setelah fokus interaktif (klik batang grafik atau kategori Komposisi Kategori)
  const focusedLines = useMemo(() => {
    return periodScopedSource.filter((l) => {
      if (focusCategory && l.category !== focusCategory) return false;
      if (focusPeriodKey) {
        if (chartMode === 'daily' && l.tglPo !== focusPeriodKey) return false;
        if (chartMode === 'weekly' && getIsoWeekKey(l.tglPo) !== focusPeriodKey) return false;
        if ((chartMode === 'monthly' || chartMode === 'timeline') && l.yearMonth !== focusPeriodKey) {
          return false;
        }
        if (chartMode === 'compare_years' && l.yearMonth.slice(5, 7) !== focusPeriodKey) return false;
      }
      return true;
    });
  }, [periodScopedSource, focusCategory, focusPeriodKey, chartMode]);

  const quickCards = useMemo(
    () => computeExpenseQuickCards(contextLinesWithoutDate, effectiveAnchorDate),
    [contextLinesWithoutDate, effectiveAnchorDate]
  );

  // KPI Metrics (dari focusedLines — murni 0 jika tidak ada transaksi pada periode terpilih)
  const kpi = useMemo(() => {
    let totalBelanja = 0;
    const poTotals = new Map<string, number>();
    const uniqueParts = new Set<string>();
    const vendorTotals = new Map<string, number>();

    for (const l of focusedLines) {
      totalBelanja += l.total;
      poTotals.set(l.nomorPo, (poTotals.get(l.nomorPo) || 0) + l.total);
      uniqueParts.add(l.partCode !== '-' ? l.partCode : l.namaBarang);
      vendorTotals.set(l.vendor, (vendorTotals.get(l.vendor) || 0) + l.total);
    }

    const poCount = poTotals.size;
    const avgPerPo = poCount > 0 ? totalBelanja / poCount : 0;
    const medianPerPo = computeMedian([...poTotals.values()]);

    let effectiveDays = bounds.daysSpan;
    if (preset === 'all' && focusedLines.length > 0) {
      let minD = focusedLines[0].tglPo;
      let maxD = focusedLines[0].tglPo;
      for (const l of focusedLines) {
        if (l.tglPo < minD) minD = l.tglPo;
        if (l.tglPo > maxD) maxD = l.tglPo;
      }
      const ms = new Date(`${maxD}T00:00:00Z`).getTime() - new Date(`${minD}T00:00:00Z`).getTime();
      effectiveDays = Math.max(1, Math.round(ms / 86400000) + 1);
    }

    const perDay = totalBelanja / Math.max(1, effectiveDays);
    const perWeek = perDay * 7;
    const perMonth = perDay * 30;

    const topVendorEntry = [...vendorTotals.entries()].sort((a, b) => b[1] - a[1])[0];
    const topVendorPct =
      topVendorEntry && totalBelanja > 0 ? Math.round((topVendorEntry[1] / totalBelanja) * 100) : 0;

    // Order Belum Selesai
    const openPrItems = purchaseRequests.reduce(
      (acc, pr) =>
        acc +
        (pr.batal
          ? 0
          : pr.items.filter((it) => !it.batal && it.status !== 'Selesai PO' && it.status !== 'Dibatalkan').length),
      0
    );
    const pendingPoRows = allLines.filter((l) => !l.ditutup && l.statusTerima !== 'Diterima');
    const pendingPoValue = pendingPoRows.reduce((acc, l) => acc + l.total, 0);

    // Total penerimaan barang pada periode yang sama
    let totalReceivedValue = 0;
    for (const ro of receivingOrders) {
      const tgl = String(ro.tgl_ro || '').slice(0, 10);
      if (bounds.from && tgl < bounds.from) continue;
      if (bounds.to && tgl > bounds.to) continue;
      for (const it of ro.items || []) totalReceivedValue += Number(it.nilai_ro || 0);
    }

    return {
      totalBelanja,
      poCount,
      lineCount: focusedLines.length,
      uniquePartCount: uniqueParts.size,
      avgPerPo,
      medianPerPo,
      perDay,
      perWeek,
      perMonth,
      vendorCount: vendorTotals.size,
      topVendorName: topVendorEntry?.[0] || '-',
      topVendorPct,
      openPrItems,
      pendingPoCount: new Set(pendingPoRows.map((p) => p.nomorPo)).size,
      pendingPoValue,
      totalReceivedValue,
    };
  }, [focusedLines, bounds, preset, purchaseRequests, allLines, receivingOrders]);

  // Komposisi Kategori (nama + warna, nominal auto-scaled + tooltip penuh, % & jumlah baris)
  const categoryBreakdown = useMemo(() => {
    const map = new Map<ExpenseCategory, { total: number; count: number; pos: Set<string> }>();
    for (const cat of ALL_EXPENSE_CATEGORIES) {
      if (selectedCategories.has(cat)) {
        map.set(cat, { total: 0, count: 0, pos: new Set<string>() });
      }
    }

    let grand = 0;
    for (const l of periodScopedSource) {
      if (focusPeriodKey) {
        if (chartMode === 'daily' && l.tglPo !== focusPeriodKey) continue;
        if (chartMode === 'weekly' && getIsoWeekKey(l.tglPo) !== focusPeriodKey) continue;
        if ((chartMode === 'monthly' || chartMode === 'timeline') && l.yearMonth !== focusPeriodKey) continue;
        if (chartMode === 'compare_years' && l.yearMonth.slice(5, 7) !== focusPeriodKey) continue;
      }
      grand += l.total;
      const cur = map.get(l.category) || { total: 0, count: 0, pos: new Set<string>() };
      cur.total += l.total;
      cur.count += 1;
      cur.pos.add(l.nomorPo);
      map.set(l.category, cur);
    }

    return [...map.entries()]
      .sort((a, b) => b[1].total - a[1].total || b[1].count - a[1].count)
      .map(([cat, v]) => ({
        category: cat,
        total: v.total,
        count: v.count,
        poCount: v.pos.size,
        pctExact: grand > 0 ? (v.total / grand) * 100 : 0,
      }));
  }, [periodScopedSource, selectedCategories, focusPeriodKey, chartMode]);

  // Data Grafik untuk mode Garis Waktu & Bandingkan Tahun (nilai Rupiah mentah + formatter auto-scaling jt/M/T)
  const lineChartData = useMemo(() => {
    const singleFilterCat = selectedCategories.size === 1 ? [...selectedCategories][0] : null;
    const activeColor = focusCategory
      ? EXPENSE_CATEGORY_META[focusCategory].color
      : singleFilterCat
      ? EXPENSE_CATEGORY_META[singleFilterCat].color
      : '#D4AF37';

    if (chartMode === 'compare_years') {
      const sourceForCompare = contextLinesWithoutDate.filter(
        (l) => !focusCategory || l.category === focusCategory
      );
      const years = [...new Set(sourceForCompare.map((l) => l.year))].filter(Boolean).sort().slice(-3);
      const effectiveYears = years.length > 0 ? years : [selectedYear];
      const months = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));
      const palette = [activeColor, '#38BDF8', '#22C55E'];
      const series = effectiveYears.map((yr, idx) => ({
        key: yr,
        label: `Tahun ${yr}`,
        color: palette[idx % palette.length],
        points: months.map((mm, mIdx) => {
          const sum = sourceForCompare
            .filter((l) => l.year === yr && l.yearMonth.slice(5, 7) === mm)
            .reduce((acc, l) => acc + l.total, 0);
          return {
            xLabel: SHORT_MONTHS_ID[mIdx],
            value: sum,
          };
        }),
      }));
      return {
        keys: months,
        series,
      };
    }

    return {
      keys: masterTimeline.map((b) => b.key),
      series: [
        {
          key: 'total',
          label: focusCategory
            ? `Sorotan ${focusCategory}`
            : singleFilterCat
            ? singleFilterCat
            : 'Total Belanja MTC',
          color: activeColor,
          points: masterTimeline.map((b) => ({
            xLabel: b.label,
            value: focusCategory ? b.highlightTotal : b.activeTotal,
          })),
        },
      ],
    };
  }, [chartMode, contextLinesWithoutDate, focusCategory, masterTimeline, selectedCategories, selectedYear]);

  // 3-Column Bottom Rankings (terikat langsung ke `focusedLines` sesuai filter waktu aktif)
  const topPurchases = useMemo(
    () => [...focusedLines].sort((a, b) => b.total - a.total).slice(0, 10),
    [focusedLines]
  );

  const mostFrequentParts = useMemo(() => {
    const map = new Map<
      string,
      { key: string; name: string; unit: string; freq: number; totalQty: number; totalVal: number; lastDate: string }
    >();
    for (const l of focusedLines) {
      const k = l.partCode !== '-' ? l.partCode : l.namaBarang;
      const cur = map.get(k) || {
        key: k,
        name: l.namaBarang,
        unit: l.satuan,
        freq: 0,
        totalQty: 0,
        totalVal: 0,
        lastDate: l.tglPo,
      };
      cur.freq += 1;
      cur.totalQty += l.qty;
      cur.totalVal += l.total;
      if (l.tglPo > cur.lastDate) cur.lastDate = l.tglPo;
      map.set(k, cur);
    }
    return [...map.values()].sort((a, b) => b.freq - a.freq || b.totalVal - a.totalVal).slice(0, 10);
  }, [focusedLines]);

  const otherRankingRows = useMemo(() => {
    const map = new Map<string, { label: string; sub: string; total: number; count: number }>();
    for (const l of focusedLines) {
      let key = l.namaBarang;
      let label = l.namaBarang;
      let sub = l.partCode;
      if (rankingTab === 'vendor') {
        key = l.vendor;
        label = l.vendor;
        sub = 'Vendor';
      } else if (rankingTab === 'group') {
        key = l.partGroup;
        label = l.partGroup;
        sub = 'Kelompok Part';
      } else if (rankingTab === 'category') {
        key = l.category;
        label = l.category;
        sub = 'Kategori Belanja';
      } else if (rankingTab === 'month') {
        key = l.yearMonth;
        label = formatMonthYearId(l.yearMonth);
        sub = 'Periode Bulan';
      } else if (rankingTab === 'pic') {
        key = l.pic;
        label = l.pic;
        sub = 'PIC / Pemohon';
      }
      const cur = map.get(key) || { label, sub, total: 0, count: 0 };
      cur.total += l.total;
      cur.count += 1;
      map.set(key, cur);
    }
    return [...map.values()].sort((a, b) => b.total - a.total).slice(0, 10);
  }, [focusedLines, rankingTab]);

  const isOperationalOnly =
    !selectedCategories.has('CAPEX') &&
    !selectedCategories.has('Boiler') &&
    OPERATIONAL_EXPENSE_CATEGORIES.every((c) => selectedCategories.has(c));

  const toggleOperationalShortcut = () => {
    if (isOperationalOnly) {
      setSelectedCategories(new Set(ALL_EXPENSE_CATEGORIES));
    } else {
      setSelectedCategories(new Set(OPERATIONAL_EXPENSE_CATEGORIES));
      if (focusCategory === 'CAPEX' || focusCategory === 'Boiler') {
        setFocusCategory(null);
      }
    }
  };

  const toggleCategory = (cat: ExpenseCategory) => {
    setSelectedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) {
        if (next.size === 1) return prev;
        next.delete(cat);
        if (focusCategory === cat) setFocusCategory(null);
      } else {
        next.add(cat);
      }
      return next;
    });
  };

  const isQuickPresetActive = QUICK_RANGE_PRESETS.some((p) => p.id === preset);
  const isMonthYearActive = preset === 'month' || preset === 'year';

  const handleMonthDropdownChange = (val: string) => {
    setSelectedMonthNum(val);
    setFocusPeriodKey(null);
    if (val === 'all') {
      setPreset('year');
    } else {
      setPreset('month');
    }
  };

  const handleYearDropdownChange = (yr: string) => {
    setCustomYear(yr);
    setFocusPeriodKey(null);
    if (selectedMonthNum !== 'all') {
      setPreset('month');
    } else {
      setPreset('year');
    }
  };

  const handleResetAllPeriod = () => {
    setPreset('all');
    setSelectedMonthNum('all');
    setFocusPeriodKey(null);
  };

  const hasExpenseData =
    purchaseOrders.length > 0 || purchaseRequests.length > 0 || receivingOrders.length > 0;
  const { showSkeleton, isPendingInitial } = useInitialLoadGuard(isLoading, hasExpenseData, 150);

  if (isPendingInitial) {
    if (!showSkeleton) {
      return <div aria-busy="true" className="min-h-[420px]" />;
    }
    return <DashboardRekapSkeleton kpiCount={4} showCharts />;
  }

  return (
    <div className="space-y-4">
      {/* 1. HEADER FILTER TERSTRUKTUR (3 GRUP KONTROL PERIODE + SEMUA + PER TANGGAL REAL-TIME) */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* 3 Grup Kontrol Periode */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* GRUP 1: Segmented Pill-Group "Rentang Cepat" */}
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Rentang Cepat
              </span>
              <div
                className={`inline-flex flex-wrap items-center rounded-xl p-0.5 border transition-colors ${
                  isQuickPresetActive
                    ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40'
                    : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60'
                }`}
              >
                {QUICK_RANGE_PRESETS.map((p) => {
                  const active = preset === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setPreset(p.id);
                        setFocusPeriodKey(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#f59e0b] text-[#0B0D12]'
                          : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08]'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* GRUP 2: Paired Selector "Bulan & Tahun" */}
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Bulan &amp; Tahun
              </span>
              <div
                className={`inline-flex items-center rounded-xl border overflow-hidden transition-colors ${
                  isMonthYearActive
                    ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40'
                    : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60'
                }`}
              >
                <SearchableSelect
                  value={isMonthYearActive ? selectedMonthNum : 'all'}
                  onChange={(val) => handleMonthDropdownChange(val)}
                  aria-label="Pilih bulan"
                  className="bg-transparent px-2.5 py-1.5 text-xs font-medium text-[#0f172a] dark:text-[#f8fafc] focus:outline-none cursor-pointer border-r border-slate-200 dark:border-slate-700/60"
                >
                  <option value="all" className="bg-white dark:bg-[#152033] text-[#0f172a] dark:text-[#f8fafc]">
                    Semua Bulan
                  </option>
                  {SHORT_MONTHS_ID.map((mon, idx) => {
                    const mm = String(idx + 1).padStart(2, '0');
                    return (
                      <option key={mon} value={mm} className="bg-white dark:bg-[#152033] text-[#0f172a] dark:text-[#f8fafc]">
                        {mon}
                      </option>
                    );
                  })}
                </SearchableSelect>
                <SearchableSelect
                  value={selectedYear}
                  onChange={(val) => handleYearDropdownChange(val)}
                  aria-label="Pilih tahun"
                  className="bg-transparent px-2.5 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 tabular-nums focus:outline-none cursor-pointer"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y} className="bg-white dark:bg-[#152033] text-[#0f172a] dark:text-[#f8fafc]">
                      {y}
                    </option>
                  ))}
                </SearchableSelect>
              </div>
            </div>

            {/* GRUP 3: Interactive Custom Date Range Picker "Rentang" */}
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Rentang
              </span>
              <DateRangePicker
                from={rangeFrom}
                to={rangeTo}
                active={preset === 'range'}
                years={yearOptions}
                onApply={(nextFrom, nextTo) => {
                  setCustomRange({ from: nextFrom, to: nextTo });
                  setPreset('range');
                  setFocusPeriodKey(null);
                }}
              />
            </div>
          </div>

          {/* Kanan: Tombol Reset/Opsi "Semua" + Input Referensi "Per tanggal" (Default: Hari Ini WIB) */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleResetAllPeriod}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                preset === 'all'
                  ? 'bg-[#f59e0b] border-amber-500 dark:border-[#f59e0b] text-[#0B0D12]'
                  : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600 hover:text-[#0f172a] dark:hover:text-white'
              }`}
              title="Reset periode untuk menampilkan akumulasi keseluruhan data"
            >
              Semua
            </button>

            <DateNavigator
              value={effectiveAnchorDate}
              onChange={(nextVal) => {
                setCustomRefDate(nextVal || null);
                setFocusPeriodKey(null);
              }}
              label="Per tanggal"
              ariaLabel="Tanggal referensi real-time (default hari ini WIB)"
              allowClear={Boolean(customRefDate)}
            />
          </div>
        </div>

        {/* Bar FILTER Kategori + Shortcut Operasional */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-200 dark:border-slate-700/60">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 mr-1">Filter:</span>
            {ALL_EXPENSE_CATEGORIES.map((cat) => {
              const active = selectedCategories.has(cat);
              const meta = EXPENSE_CATEGORY_META[cat];
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => toggleCategory(cat)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors ${
                    active
                      ? 'bg-slate-100 dark:bg-[#1e293b] text-[#0f172a] dark:text-[#f8fafc]'
                      : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-slate-500 dark:text-slate-400 opacity-55 hover:opacity-80'
                  }`}
                  style={active ? { borderColor: `${meta.color}80` } : undefined}
                >
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: meta.color }} />
                  <span>{meta.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setSelectedCategories(new Set(ALL_EXPENSE_CATEGORIES));
                setFocusCategory(null);
              }}
              className="text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:underline ml-1 cursor-pointer"
            >
              Semua kategori
            </button>
          </div>

          <TactileButton
            variant={isOperationalOnly ? 'gold' : 'obsidian'}
            onClick={toggleOperationalShortcut}
            className="px-3 py-1.5 text-[11px]"
          >
            {isOperationalOnly ? 'Operasional saja (Aktif)' : 'Operasional saja'}
          </TactileButton>
        </div>

        {/* Filter Lanjutan: Vendor, Kelompok Part, Proyek, Pencarian */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <SearchableSelect
            value={vendorFilter}
            onChange={(val) => setVendorFilter(val)}
            className="luxury-input px-3 py-1.5 rounded-xl text-xs"
          >
            <option value="all">Semua Vendor ({vendorOptions.length})</option>
            {vendorOptions.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </SearchableSelect>

          <SearchableSelect
            value={groupFilter}
            onChange={(val) => setGroupFilter(val)}
            className="luxury-input px-3 py-1.5 rounded-xl text-xs"
          >
            <option value="all">Semua Kelompok Part ({groupOptions.length})</option>
            {groupOptions.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </SearchableSelect>

          <SearchableSelect
            value={projectFilter}
            onChange={(val) => setProjectFilter(val)}
            className="luxury-input px-3 py-1.5 rounded-xl text-xs"
          >
            <option value="all">Semua Proyek ({projectOptions.length})</option>
            {projectOptions.map((pr) => (
              <option key={pr} value={pr}>
                {pr}
              </option>
            ))}
          </SearchableSelect>

          <div className="relative">
            <FlaticonIcon
              name="search"
              size="sm"
              className="text-slate-500 dark:text-slate-400 absolute left-3 top-2 pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari PO, kode part, nama barang"
              className="luxury-input w-full pl-9 pr-3 py-1.5 rounded-xl text-xs"
            />
          </div>
        </div>
      </div>

      {/* 2. Kartu Rentang Belanja Real-Time (Quick Summary Cards, murni terhadap Per tanggal / Hari Ini) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5">
        {quickCards.map((c) => {
          const isSelected = preset === c.preset;
          return (
            <button
              key={c.preset}
              type="button"
              onClick={() => {
                setPreset(c.preset);
                setFocusPeriodKey(null);
              }}
              className={`text-left rounded-2xl p-3.5 border transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 shadow-[var(--shadow-luxury-card)]'
                  : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">{c.label}</span>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">{c.poCount} transaksi</span>
              </div>
              <p
                className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-1 tabular-nums"
                title={formatRupiah(c.total)}
              >
                {formatCompactRupiah(c.total)}
              </p>
              <p className="text-[10px] text-[#475569] dark:text-slate-400 mt-1 tabular-nums">
                {c.rowCount} baris · {formatCompactRupiah(c.avgPerDay, true)}/hr
              </p>
            </button>
          );
        })}
      </div>

      {/* Active Drill-Down / Highlight Banner */}
      {(focusCategory || focusPeriodKey) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-xs">
          <span className="text-amber-800 dark:text-amber-300 font-medium inline-flex flex-wrap items-center gap-2">
            <span>Sorotan Interaktif Aktif:</span>
            {focusCategory && (
              <span
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold text-[#0f172a] dark:text-[#f8fafc]"
                style={{
                  backgroundColor: EXPENSE_CATEGORY_META[focusCategory].badgeBg,
                  border: `1px solid ${EXPENSE_CATEGORY_META[focusCategory].color}70`,
                }}
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: EXPENSE_CATEGORY_META[focusCategory].color }}
                />
                {focusCategory}
              </span>
            )}
            {focusPeriodKey && (
              <strong className="text-[#0f172a] dark:text-[#f8fafc]">
                Periode {focusPeriodKey.length === 7 ? formatMonthYearId(focusPeriodKey) : focusPeriodKey}
              </strong>
            )}
          </span>
          <button
            type="button"
            onClick={() => {
              setFocusCategory(null);
              setFocusPeriodKey(null);
            }}
            className="text-xs font-semibold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
          >
            Reset Sorotan
          </button>
        </div>
      )}

      {/* 3. Ringkasan 6 KPI Utama Belanja MTC */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 p-4">
          <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">Total Belanja MTC</p>
          <p
            className="text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-1 tabular-nums"
            title={formatRupiah(kpi.totalBelanja)}
          >
            {formatCompactRupiah(kpi.totalBelanja)}
          </p>
          <p
            className="text-[11px] text-[#475569] dark:text-slate-400 mt-1 tabular-nums"
            title={`Realisasi barang diterima: ${formatRupiah(kpi.totalReceivedValue)}`}
          >
            Realisasi diterima: {formatCompactRupiah(kpi.totalReceivedValue)}
          </p>
        </div>

        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4">
          <p className="text-[11px] font-medium text-[#475569] dark:text-slate-400">Jumlah Transaksi</p>
          <p className="text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-1 tabular-nums">
            {kpi.poCount.toLocaleString('id-ID')} PO
          </p>
          <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-1 tabular-nums">
            {kpi.lineCount.toLocaleString('id-ID')} baris · {kpi.uniquePartCount} part unik
          </p>
        </div>

        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4">
          <p className="text-[11px] font-medium text-[#475569] dark:text-slate-400">Rata-rata per PO</p>
          <p
            className="text-lg font-semibold text-emerald-700 dark:text-emerald-300 mt-1 tabular-nums"
            title={formatRupiah(kpi.avgPerPo)}
          >
            {formatCompactRupiah(kpi.avgPerPo)}
          </p>
          <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-1 tabular-nums">
            Median: {formatCompactRupiah(kpi.medianPerPo)}
          </p>
        </div>

        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4">
          <p className="text-[11px] font-medium text-[#475569] dark:text-slate-400">Laju Belanja Rata-rata</p>
          <p
            className="text-lg font-semibold text-sky-700 dark:text-sky-300 mt-1 tabular-nums"
            title={formatRupiah(kpi.perMonth)}
          >
            {formatCompactRupiah(kpi.perMonth)}/bln
          </p>
          <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-1 tabular-nums">
            {formatCompactRupiah(kpi.perDay, true)}/hr · {formatCompactRupiah(kpi.perWeek, true)}/mg
          </p>
        </div>

        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4">
          <p className="text-[11px] font-medium text-[#475569] dark:text-slate-400">Vendor Aktif</p>
          <p className="text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-1 tabular-nums">
            {kpi.vendorCount} Vendor
          </p>
          <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-1 truncate" title={kpi.topVendorName}>
            Terbesar: {kpi.topVendorName} ({kpi.topVendorPct}%)
          </p>
        </div>

        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-500/25 p-4">
          <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300">Order Belum Selesai</p>
          <p className="text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-1 tabular-nums">
            {kpi.pendingPoCount} PO · {kpi.openPrItems} PR
          </p>
          <p
            className="text-[11px] text-[#475569] dark:text-slate-400 mt-1 tabular-nums"
            title={formatRupiah(kpi.pendingPoValue)}
          >
            Nilai PO terbuka: {formatCompactRupiah(kpi.pendingPoValue)}
          </p>
        </div>
      </div>

      {/* 4. Grafik Tren Belanja MTC (Stacked Bar Kategori) + Panel Komposisi Kategori */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                Grafik Tren Belanja MTC (Stacked Kategori)
              </p>
              <p className="text-[11px] text-[#475569] dark:text-slate-400">
                Setiap batang menampilkan komposisi warna kategori. Klik kategori di panel kanan untuk menyorot tanpa menyembunyikan sumbu waktu.
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: 'monthly', label: 'Per Bulan' },
                  { id: 'weekly', label: 'Per Minggu' },
                  { id: 'daily', label: 'Per Hari' },
                  { id: 'timeline', label: 'Garis Waktu' },
                  { id: 'compare_years', label: 'Bandingkan Tahun' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setChartMode(m.id);
                    setFocusPeriodKey(null);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                    chartMode === m.id
                      ? 'bg-[#f59e0b] border-amber-500 dark:border-[#f59e0b] text-[#0B0D12]'
                      : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {chartMode === 'timeline' || chartMode === 'compare_years' ? (
            <InteractiveAreaLineChart
              series={lineChartData.series}
              height={290}
              yTickFormatter={formatRupiahAxisTick}
              valueFormatter={(val) => formatCompactRupiah(val)}
              selectedIndex={focusPeriodKey ? lineChartData.keys.indexOf(focusPeriodKey) : null}
              onSelectIndex={(idx: number) => {
                const key = lineChartData.keys[idx];
                if (key) setFocusPeriodKey((prev) => (prev === key ? null : key));
              }}
            />
          ) : (
            <ExpenseTrendBarChart
              buckets={masterTimeline}
              selectedCategories={selectedCategories}
              focusCategory={focusCategory}
              focusPeriodKey={focusPeriodKey}
              onSelectPeriodKey={(key) => setFocusPeriodKey((prev) => (prev === key ? null : key))}
              height={295}
            />
          )}
        </div>

        {/* Panel Komposisi Kategori */}
        <div className="xl:col-span-4 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Komposisi Kategori</p>
              <p className="text-[11px] text-[#475569] dark:text-slate-400">
                Klik kategori untuk menyorot segmennya pada grafik
              </p>
            </div>
            {focusCategory && (
              <button
                type="button"
                onClick={() => setFocusCategory(null)}
                className="text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:underline cursor-pointer shrink-0"
              >
                Lepas Sorotan
              </button>
            )}
          </div>

          <div className="space-y-2">
            {categoryBreakdown.map((item) => {
              const meta = EXPENSE_CATEGORY_META[item.category];
              const isFocused = focusCategory === item.category;
              const isDimmedRow = focusCategory !== null && !isFocused;
              return (
                <button
                  key={item.category}
                  type="button"
                  onClick={() =>
                    setFocusCategory((prev) => (prev === item.category ? null : item.category))
                  }
                  className={`w-full text-left p-2.5 rounded-xl border cursor-pointer transition-opacity duration-200 ${
                    isFocused
                      ? 'bg-slate-100 dark:bg-[#1e293b]'
                      : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
                  } ${isDimmedRow ? 'opacity-45 hover:opacity-80' : 'opacity-100'}`}
                  style={
                    isFocused
                      ? {
                          borderColor: `${meta.color}AA`,
                          boxShadow: `inset 3px 0 0 ${meta.color}`,
                        }
                      : undefined
                  }
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: meta.color }}
                      />
                      <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">{meta.label}</span>
                    </span>
                    <span
                      className="font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums shrink-0"
                      title={`Total penuh: ${formatRupiah(item.total)}`}
                    >
                      {formatCompactRupiah(item.total)}
                    </span>
                  </div>

                  <div className="w-full h-1.5 rounded-full bg-white dark:bg-[#182234] mt-1.5 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${item.total > 0 ? Math.max(3, Math.min(100, item.pctExact)) : 0}%`,
                        backgroundColor: meta.color,
                      }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-[#475569] dark:text-slate-400 mt-1.5 tabular-nums">
                    <span>
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {formatPercentId(item.pctExact)}
                      </span>
                      {' · '}
                      {item.count.toLocaleString('id-ID')} baris
                    </span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">{item.poCount} PO</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 5. Panel Ranking Dinamis Mengikuti Filter Waktu Aktif */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
            Peringkat Belanja Dinamis
          </p>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 text-[11px] text-[#475569] dark:text-slate-400 tabular-nums">
            <FlaticonIcon name="calendar-check" size="xs" className="text-amber-700 dark:text-amber-300" />
            <span>Periode:</span>
            <strong className="text-amber-800 dark:text-amber-300 font-medium">{activePeriodBadge}</strong>
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Kolom 1: Pembelian Terbesar */}
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
            <div>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Pembelian Terbesar (Top 10)</p>
              <p className="text-[11px] text-[#475569] dark:text-slate-400">Item bernilai tertinggi pada periode aktif</p>
            </div>
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {topPurchases.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                  Belum ada transaksi belanja pada periode terpilih.
                </p>
              ) : (
                topPurchases.map((item, i) => (
                  <div
                    key={item.id}
                    className="rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-2.5 text-xs space-y-1"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc] line-clamp-1">
                        {i + 1}. {item.namaBarang}
                      </span>
                      <span
                        className="font-semibold text-amber-700 dark:text-amber-300 tabular-nums shrink-0"
                        title={formatRupiah(item.total)}
                      >
                        {formatCompactRupiah(item.total)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-[#475569] dark:text-slate-400 tabular-nums">
                      <span className="truncate">
                        {item.nomorPo} · {item.vendor}
                      </span>
                      <span className="shrink-0">{formatDateIdStandard(item.tglPo)}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Kolom 2: Paling Sering Dibeli */}
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
            <div>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Paling Sering Dibeli</p>
              <p className="text-[11px] text-[#475569] dark:text-slate-400">Frekuensi pembelian, total qty &amp; tgl terakhir</p>
            </div>
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {mostFrequentParts.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                  Belum ada pembelian part pada periode terpilih.
                </p>
              ) : (
                mostFrequentParts.map((item, i) => (
                  <div
                    key={item.key}
                    className="rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-2.5 text-xs space-y-1"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc] line-clamp-1">
                        {i + 1}. {item.name}
                      </span>
                      <span className="font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums shrink-0">
                        {item.freq}× beli
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-[#475569] dark:text-slate-400 tabular-nums">
                      <span>
                        Qty: {formatQty(item.totalQty)} {item.unit} ·{' '}
                        <span title={formatRupiah(item.totalVal)}>
                          {formatCompactRupiah(item.totalVal)}
                        </span>
                      </span>
                      <span>Akhir: {formatDateIdStandard(item.lastDate)}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Kolom 3: Ranking Lainnya (Tab Switcher) */}
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
            <div>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Ranking Lainnya</p>
              <div className="flex flex-wrap gap-1 mt-2">
                {(
                  [
                    { id: 'part', label: 'Nilai per Part' },
                    { id: 'vendor', label: 'Top Vendor' },
                    { id: 'group', label: 'Kelompok Part' },
                    { id: 'category', label: 'Kategori' },
                    { id: 'month', label: 'Bulan' },
                    { id: 'pic', label: 'PIC / Teknisi' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setRankingTab(t.id)}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border cursor-pointer transition-colors ${
                      rankingTab === t.id
                        ? 'bg-[#f59e0b] border-amber-500 dark:border-[#f59e0b] text-[#0B0D12]'
                        : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {otherRankingRows.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                  Belum ada data ranking pada periode terpilih.
                </p>
              ) : (
                otherRankingRows.map((row, i) => (
                  <div
                    key={`${row.label}-${i}`}
                    className="rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-2.5 text-xs flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                        {i + 1}. {row.label}
                      </p>
                      <p className="text-[10px] text-[#475569] dark:text-slate-400 tabular-nums">
                        {row.sub} · {row.count} baris
                      </p>
                    </div>
                    <span
                      className="font-semibold text-amber-700 dark:text-amber-300 tabular-nums shrink-0"
                      title={formatRupiah(row.total)}
                    >
                      {formatCompactRupiah(row.total)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
