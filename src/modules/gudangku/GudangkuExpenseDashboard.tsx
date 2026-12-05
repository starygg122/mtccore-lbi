import React, { useMemo, useState } from 'react';
import type { Sparepart } from '../../hooks/useCmmsQueries';
import type { PurchaseOrder, PurchaseRequest, ReceivingOrder } from '../../hooks/useGudangkuQueries';
import { formatDateIdStandard, formatMonthShortId, formatMonthYearId } from '../../lib/dateFormat';
import { formatQty, formatRupiah } from '../../lib/accurateParser';
import {
  ALL_EXPENSE_CATEGORIES,
  computeExpenseQuickCards,
  computeMedian,
  EXPENSE_CATEGORY_META,
  flattenPoLines,
  getIsoWeekLabel,
  getPresetDateBounds,
  type ExpenseCategory,
  type ExpensePeriodPreset,
} from '../../utils/gudangExpenseAnalytics';
import { DateNavigator } from '../../components/ui/DateNavigator';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { InteractiveAreaLineChart, InteractiveBarChart } from '../../components/charts/TelemetryCharts';

interface GudangkuExpenseDashboardProps {
  purchaseOrders: PurchaseOrder[];
  purchaseRequests: PurchaseRequest[];
  receivingOrders: ReceivingOrder[];
  spareparts: Sparepart[];
  isLoading?: boolean;
}

type ChartMode = 'timeline' | 'compare_years' | 'daily' | 'weekly' | 'monthly';
type RankingTab = 'part' | 'vendor' | 'group' | 'category' | 'month' | 'pic';

const PRESET_LABELS: Array<{ id: ExpensePeriodPreset; label: string }> = [
  { id: '1d', label: '1 Hari' },
  { id: '7d', label: '7 Hari' },
  { id: '30d', label: '30 Hari' },
  { id: '3m', label: '3 Bulan' },
  { id: '6m', label: '6 Bulan' },
  { id: '1y', label: '1 Tahun' },
  { id: 'month', label: 'Bulan' },
  { id: 'year', label: 'Tahun' },
  { id: 'range', label: 'Rentang' },
  { id: 'all', label: 'Semua' },
];

function formatCompactRupiah(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) return `Rp ${(val / 1_000_000_000).toFixed(2).replace('.', ',')} M`;
  if (abs >= 1_000_000) return `Rp ${(val / 1_000_000).toFixed(2).replace('.', ',')} jt`;
  if (abs >= 1_000) return `Rp ${(val / 1_000).toFixed(0)} rb`;
  return formatRupiah(val);
}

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

  const anchorDate = useMemo(() => {
    let maxDate = '';
    for (const l of allLines) {
      if (l.tglPo > maxDate) maxDate = l.tglPo;
    }
    return maxDate || new Date().toISOString().slice(0, 10);
  }, [allLines]);

  const availableYears = useMemo(() => {
    const yrs = new Set<string>();
    for (const l of allLines) {
      if (l.year) yrs.add(l.year);
    }
    return [...yrs].sort((a, b) => b.localeCompare(a));
  }, [allLines]);

  const availableMonths = useMemo(() => {
    const ms = new Set<string>();
    for (const l of allLines) {
      if (l.yearMonth) ms.add(l.yearMonth);
    }
    return [...ms].sort((a, b) => b.localeCompare(a));
  }, [allLines]);

  const [preset, setPreset] = useState<ExpensePeriodPreset>('all');
  const [selectedYear, setSelectedYear] = useState<string>(availableYears[0] || '2025');
  const [selectedMonth, setSelectedMonth] = useState<string>(availableMonths[0] || '2026-01');
  const [rangeFrom, setRangeFrom] = useState<string>(() => (anchorDate ? `${anchorDate.slice(0, 4)}-01-01` : '2025-01-01'));
  const [rangeTo, setRangeTo] = useState<string>(() => anchorDate || '2026-12-31');

  const [selectedCategories, setSelectedCategories] = useState<Set<ExpenseCategory>>(
    () => new Set(ALL_EXPENSE_CATEGORIES)
  );
  const [vendorFilter, setVendorFilter] = useState('all');
  const [groupFilter, setGroupFilter] = useState('all');
  const [projectFilter, setProjectFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Drill-down focus state (klik bar/titik grafik atau klik item komposisi kategori)
  const [focusPeriodKey, setFocusPeriodKey] = useState<string | null>(null);
  const [focusCategory, setFocusCategory] = useState<ExpenseCategory | null>(null);
  const [chartMode, setChartMode] = useState<ChartMode>('monthly');
  const [rankingTab, setRankingTab] = useState<RankingTab>('part');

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
    () => getPresetDateBounds(preset, anchorDate, selectedMonth, selectedYear, rangeFrom, rangeTo),
    [preset, anchorDate, selectedMonth, selectedYear, rangeFrom, rangeTo]
  );

  // Base-filtered lines (periode + kategori + dropdowns + search, sebelum drill-down focus)
  const baseFilteredLines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allLines.filter((l) => {
      if (bounds.from && l.tglPo < bounds.from) return false;
      if (bounds.to && l.tglPo > bounds.to) return false;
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
  }, [allLines, bounds, selectedCategories, vendorFilter, groupFilter, projectFilter, searchQuery]);

  // Lines after interactive drill-down focus (click chart point or category)
  const focusedLines = useMemo(() => {
    return baseFilteredLines.filter((l) => {
      if (focusCategory && l.category !== focusCategory) return false;
      if (focusPeriodKey) {
        if (chartMode === 'daily' && l.tglPo !== focusPeriodKey) return false;
        if (chartMode === 'weekly' && getIsoWeekLabel(l.tglPo) !== focusPeriodKey) return false;
        if ((chartMode === 'monthly' || chartMode === 'timeline') && l.yearMonth !== focusPeriodKey) {
          return false;
        }
        if (chartMode === 'compare_years' && l.yearMonth.slice(5, 7) !== focusPeriodKey) return false;
      }
      return true;
    });
  }, [baseFilteredLines, focusCategory, focusPeriodKey, chartMode]);

  const quickCards = useMemo(
    () => computeExpenseQuickCards(allLines, anchorDate),
    [allLines, anchorDate]
  );

  // KPI Metrics (dari focusedLines)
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

    // Total RO terverifikasi pada periode sama
    let totalRoValue = 0;
    for (const ro of receivingOrders) {
      const tgl = String(ro.tgl_ro || '').slice(0, 10);
      if (bounds.from && tgl < bounds.from) continue;
      if (bounds.to && tgl > bounds.to) continue;
      for (const it of ro.items || []) totalRoValue += Number(it.nilai_ro || 0);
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
      totalRoValue,
    };
  }, [focusedLines, bounds, preset, purchaseRequests, allLines, receivingOrders]);

  // Komposisi Kategori (dihitung dari baseFilteredLines agar user bisa klik pindah kategori kapan saja)
  const categoryBreakdown = useMemo(() => {
    const map = new Map<ExpenseCategory, { total: number; count: number; pos: Set<string> }>();
    let grand = 0;
    for (const l of baseFilteredLines) {
      if (focusPeriodKey) {
        if (chartMode === 'daily' && l.tglPo !== focusPeriodKey) continue;
        if (chartMode === 'weekly' && getIsoWeekLabel(l.tglPo) !== focusPeriodKey) continue;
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
      .sort((a, b) => b[1].total - a[1].total)
      .map(([cat, v]) => ({
        category: cat,
        total: v.total,
        count: v.count,
        poCount: v.pos.size,
        pct: grand > 0 ? Math.round((v.total / grand) * 100) : 0,
      }));
  }, [baseFilteredLines, focusPeriodKey, chartMode]);

  // Data Grafik Tren Interaktif
  const chartData = useMemo(() => {
    const sourceForChart = baseFilteredLines.filter((l) => !focusCategory || l.category === focusCategory);

    if (chartMode === 'compare_years') {
      const years = [...new Set(sourceForChart.map((l) => l.year))].sort().slice(-3);
      const months = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));
      const palette = ['#D4AF37', '#38BDF8', '#10B981'];
      const series = years.map((yr, idx) => ({
        key: yr,
        label: `Tahun ${yr}`,
        color: palette[idx % palette.length],
        values: months.map((mm) =>
          Math.round(
            sourceForChart
              .filter((l) => l.year === yr && l.yearMonth.slice(5, 7) === mm)
              .reduce((acc, l) => acc + l.total, 0) / 1_000_000
          )
        ),
      }));
      return {
        keys: months,
        labels: months.map((m) => formatMonthShortId(m)),
        series,
      };
    }

    const map = new Map<string, { label: string; total: number }>();
    for (const l of sourceForChart) {
      let key = l.yearMonth;
      let label = formatMonthYearId(l.yearMonth);
      if (chartMode === 'daily') {
        key = l.tglPo;
        label = formatDateIdStandard(l.tglPo);
      } else if (chartMode === 'weekly') {
        key = getIsoWeekLabel(l.tglPo);
        label = key;
      }
      const cur = map.get(key) || { label, total: 0 };
      cur.total += l.total;
      map.set(key, cur);
    }

    const sorted = [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-24);
    return {
      keys: sorted.map(([k]) => k),
      labels: sorted.map(([, v]) => v.label),
      series: [
        {
          key: 'total',
          label: 'Total Belanja (Rp Juta)',
          color: focusCategory ? EXPENSE_CATEGORY_META[focusCategory].color : '#D4AF37',
          values: sorted.map(([, v]) => Math.round((v.total / 1_000_000) * 100) / 100),
        },
      ],
    };
  }, [baseFilteredLines, focusCategory, chartMode]);

  // 3-Column Bottom Rankings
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
    selectedCategories.has('Sparepart') &&
    selectedCategories.has('Consumable');

  const toggleOperationalShortcut = () => {
    if (isOperationalOnly) {
      setSelectedCategories(new Set(ALL_EXPENSE_CATEGORIES));
    } else {
      setSelectedCategories(new Set(['Sparepart', 'Consumable', 'Tool', 'Jasa', 'Sumur']));
    }
  };

  const toggleCategory = (cat: ExpenseCategory) => {
    setSelectedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) {
        if (next.size === 1) return prev;
        next.delete(cat);
      } else {
        next.add(cat);
      }
      return next;
    });
  };

  if (isLoading) {
    return (
      <div className="rounded-2xl bg-[#0E1117] border border-white/[0.08] p-6 text-xs text-[#94A3B8]">
        Memuat data analitik pembelian PO/RO Gudangku...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 1. Baris Filter Periode & Kategori Lengkap */}
      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {PRESET_LABELS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setPreset(p.id);
                  setFocusPeriodKey(null);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer border transition-colors ${
                  preset === p.id
                    ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0B0D12]'
                    : 'bg-[#0B0D12] border-white/[0.08] text-[#94A3B8] hover:text-white'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {preset === 'month' && (
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="luxury-input px-2.5 py-1.5 rounded-xl text-xs"
              >
                {availableMonths.map((ym) => (
                  <option key={ym} value={ym}>
                    {formatMonthYearId(ym)}
                  </option>
                ))}
              </select>
            )}

            {preset === 'year' && (
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="luxury-input px-2.5 py-1.5 rounded-xl text-xs"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    Tahun {y}
                  </option>
                ))}
              </select>
            )}

            {preset === 'range' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <DateNavigator value={rangeFrom} onChange={setRangeFrom} label="Dari:" />
                <DateNavigator value={rangeTo} onChange={setRangeTo} label="Sampai:" />
              </div>
            )}

            <TactileButton
              variant={isOperationalOnly ? 'gold' : 'obsidian'}
              onClick={toggleOperationalShortcut}
              className="px-3 py-1.5 text-[11px]"
            >
              {isOperationalOnly ? 'Mode Operasional Aktif' : 'Operasional saja (tanpa CAPEX & Boiler)'}
            </TactileButton>
          </div>
        </div>

        {/* Multi-Kategori + Dropdowns + Pencarian */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/[0.06]">
          <span className="text-[11px] font-medium text-[#94A3B8] mr-1">Kategori:</span>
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
                    ? 'bg-[#141821] border-[#D4AF37]/45 text-[#F8FAFC]'
                    : 'bg-[#0B0D12] border-white/[0.06] text-[#64748B] opacity-60'
                }`}
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: meta.color }} />
                <span>{meta.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setSelectedCategories(new Set(ALL_EXPENSE_CATEGORIES))}
            className="text-[11px] text-[#E8C670] hover:underline ml-1 cursor-pointer"
          >
            Pilih Semua
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <select
            value={vendorFilter}
            onChange={(e) => setVendorFilter(e.target.value)}
            className="luxury-input px-3 py-1.5 rounded-xl text-xs"
          >
            <option value="all">Semua Vendor ({vendorOptions.length})</option>
            {vendorOptions.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>

          <select
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            className="luxury-input px-3 py-1.5 rounded-xl text-xs"
          >
            <option value="all">Semua Kelompok Part ({groupOptions.length})</option>
            {groupOptions.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>

          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="luxury-input px-3 py-1.5 rounded-xl text-xs"
          >
            <option value="all">Semua Proyek ({projectOptions.length})</option>
            {projectOptions.map((pr) => (
              <option key={pr} value={pr}>
                {pr}
              </option>
            ))}
          </select>

          <div className="relative">
            <FlaticonIcon
              name="search"
              size="sm"
              className="text-[#64748B] absolute left-3 top-2 pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari PO, kode part, nama barang..."
              className="luxury-input w-full pl-9 pr-3 py-1.5 rounded-xl text-xs"
            />
          </div>
        </div>
      </div>

      {/* 2. Kartu Rentang Belanja (Quick Summary Cards) */}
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
                  ? 'bg-[#141821] border-[#D4AF37]/50 shadow-[var(--shadow-luxury-card)]'
                  : 'bg-[#0E1117] border-white/[0.08] hover:border-white/[0.16]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#E8C670]">{c.label}</span>
                <span className="text-[10px] text-[#71717A] tabular-nums">{c.poCount} PO</span>
              </div>
              <p className="text-sm font-semibold text-[#F8FAFC] mt-1 tabular-nums">
                {formatCompactRupiah(c.total)}
              </p>
              <p className="text-[10px] text-[#94A3B8] mt-1 tabular-nums">
                {c.rowCount} baris · {formatCompactRupiah(c.avgPerDay)}/hr
              </p>
            </button>
          );
        })}
      </div>

      {/* Active Drill-Down Focus Banner */}
      {(focusCategory || focusPeriodKey) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 rounded-xl bg-[#D4AF37]/12 border border-[#D4AF37]/35 text-xs">
          <span className="text-[#F3DC99] font-medium">
            Fokus Interaktif Aktif:{' '}
            {focusCategory && <strong className="mr-2">Kategori {focusCategory}</strong>}
            {focusPeriodKey && (
              <strong>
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
            className="text-xs font-semibold text-[#E8C670] hover:underline cursor-pointer"
          >
            Reset Fokus
          </button>
        </div>
      )}

      {/* 3. Ringkasan 6 KPI Utama */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="bg-[#0E1117] rounded-2xl border border-[#D4AF37]/30 p-4">
          <p className="text-[11px] font-medium text-[#E8C670]">Total Belanja (PO)</p>
          <p className="text-lg font-semibold text-[#F8FAFC] mt-1 tabular-nums">
            {formatRupiah(kpi.totalBelanja)}
          </p>
          <p className="text-[11px] text-[#94A3B8] mt-1 tabular-nums">
            RO diterima: {formatCompactRupiah(kpi.totalRoValue)}
          </p>
        </div>

        <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4">
          <p className="text-[11px] font-medium text-[#94A3B8]">Jumlah PO / Baris</p>
          <p className="text-lg font-semibold text-[#F8FAFC] mt-1 tabular-nums">
            {kpi.poCount.toLocaleString('id-ID')} PO
          </p>
          <p className="text-[11px] text-[#94A3B8] mt-1 tabular-nums">
            {kpi.lineCount} baris · {kpi.uniquePartCount} part unik
          </p>
        </div>

        <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4">
          <p className="text-[11px] font-medium text-[#94A3B8]">Rata-rata per PO</p>
          <p className="text-lg font-semibold text-emerald-300 mt-1 tabular-nums">
            {formatCompactRupiah(kpi.avgPerPo)}
          </p>
          <p className="text-[11px] text-[#94A3B8] mt-1 tabular-nums">
            Median: {formatCompactRupiah(kpi.medianPerPo)}
          </p>
        </div>

        <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4">
          <p className="text-[11px] font-medium text-[#94A3B8]">Laju Belanja Rata-rata</p>
          <p className="text-lg font-semibold text-sky-300 mt-1 tabular-nums">
            {formatCompactRupiah(kpi.perMonth)}/bln
          </p>
          <p className="text-[11px] text-[#94A3B8] mt-1 tabular-nums">
            {formatCompactRupiah(kpi.perDay)}/hr · {formatCompactRupiah(kpi.perWeek)}/mg
          </p>
        </div>

        <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4">
          <p className="text-[11px] font-medium text-[#94A3B8]">Vendor Aktif</p>
          <p className="text-lg font-semibold text-[#F8FAFC] mt-1 tabular-nums">
            {kpi.vendorCount} Vendor
          </p>
          <p className="text-[11px] text-[#94A3B8] mt-1 truncate" title={kpi.topVendorName}>
            Terbesar: {kpi.topVendorName} ({kpi.topVendorPct}%)
          </p>
        </div>

        <div className="bg-[#0E1117] rounded-2xl border border-amber-500/25 p-4">
          <p className="text-[11px] font-medium text-[#FCD34D]">Order Belum Selesai</p>
          <p className="text-lg font-semibold text-[#F8FAFC] mt-1 tabular-nums">
            {kpi.pendingPoCount} PO · {kpi.openPrItems} PR
          </p>
          <p className="text-[11px] text-[#94A3B8] mt-1 tabular-nums">
            Nilai PO terbuka: {formatCompactRupiah(kpi.pendingPoValue)}
          </p>
        </div>
      </div>

      {/* 4. Grafik Tren Belanja Interaktif + Panel Komposisi Kategori */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#E8C670]">
                Grafik Tren Belanja PO (Rp Juta)
              </p>
              <p className="text-[11px] text-[#94A3B8]">
                Klik titik atau batang grafik untuk memfokuskan KPI dan ranking ke periode tersebut.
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
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    chartMode === m.id
                      ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0B0D12]'
                      : 'bg-[#0B0D12] border-white/[0.08] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {chartMode === 'timeline' || chartMode === 'compare_years' ? (
            <InteractiveAreaLineChart
              series={chartData.series.map((s) => ({
                key: s.key,
                label: s.label,
                color: s.color,
                unit: 'jt',
                points: chartData.labels.map((lbl, i) => ({
                  xLabel: lbl,
                  value: s.values[i] ?? 0,
                })),
              }))}
              unit="jt"
              height={260}
              selectedIndex={focusPeriodKey ? chartData.keys.indexOf(focusPeriodKey) : null}
              onSelectIndex={(idx: number) => {
                const key = chartData.keys[idx];
                setFocusPeriodKey((prev) => (prev === key ? null : key));
              }}
            />
          ) : (
            <InteractiveBarChart
              categories={chartData.labels}
              series={chartData.series}
              mode="grouped"
              height={260}
              selectedIndex={focusPeriodKey ? chartData.keys.indexOf(focusPeriodKey) : null}
              onSelectIndex={(idx: number) => {
                const key = chartData.keys[idx];
                setFocusPeriodKey((prev) => (prev === key ? null : key));
              }}
            />
          )}
        </div>

        {/* Komposisi Kategori (Klik untuk Drill-Down) */}
        <div className="xl:col-span-4 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-[#E8C670]">Komposisi Kategori</p>
              <p className="text-[11px] text-[#94A3B8]">Klik kategori untuk drill-down KPI</p>
            </div>
            {focusCategory && (
              <button
                type="button"
                onClick={() => setFocusCategory(null)}
                className="text-[11px] text-[#E8C670] hover:underline cursor-pointer"
              >
                Semua
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {categoryBreakdown.map((item) => {
              const meta = EXPENSE_CATEGORY_META[item.category];
              const isFocused = focusCategory === item.category;
              return (
                <button
                  key={item.category}
                  type="button"
                  onClick={() =>
                    setFocusCategory((prev) => (prev === item.category ? null : item.category))
                  }
                  className={`w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                    isFocused
                      ? 'bg-[#141821] border-[#D4AF37]/50'
                      : 'bg-[#0B0D12] border-white/[0.06] hover:border-white/[0.16]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className={`font-semibold ${meta.textClass}`}>{meta.label}</span>
                    <span className="font-semibold text-[#F8FAFC] tabular-nums">
                      {formatRupiah(item.total)}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-[#181C26] mt-1.5 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${meta.barClass}`}
                      style={{ width: `${Math.max(3, item.pct)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-[#94A3B8] mt-1 tabular-nums">
                    <span>
                      {item.poCount} PO · {item.count} baris
                    </span>
                    <span>{item.pct}%</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 5. Panel Ranking & Top Lists (3 Kolom Bawah) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Kolom 1: Pembelian Terbesar */}
        <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3">
          <div>
            <p className="text-xs font-semibold text-[#E8C670]">Pembelian Terbesar (Top 10)</p>
            <p className="text-[11px] text-[#94A3B8]">Item PO bernilai tertinggi pada filter aktif</p>
          </div>
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {topPurchases.map((item, i) => (
              <div
                key={item.id}
                className="rounded-xl bg-[#0B0D12] border border-white/[0.06] p-2.5 text-xs space-y-1"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-[#F8FAFC] line-clamp-1">
                    {i + 1}. {item.namaBarang}
                  </span>
                  <span className="font-semibold text-[#E8C670] tabular-nums shrink-0">
                    {formatRupiah(item.total)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[10px] text-[#94A3B8] tabular-nums">
                  <span className="truncate">
                    {item.nomorPo} · {item.vendor}
                  </span>
                  <span className="shrink-0">{formatDateIdStandard(item.tglPo)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Kolom 2: Paling Sering Dibeli */}
        <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3">
          <div>
            <p className="text-xs font-semibold text-[#E8C670]">Paling Sering Dibeli</p>
            <p className="text-[11px] text-[#94A3B8]">Frekuensi pembelian, total qty &amp; tgl terakhir</p>
          </div>
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {mostFrequentParts.map((item, i) => (
              <div
                key={item.key}
                className="rounded-xl bg-[#0B0D12] border border-white/[0.06] p-2.5 text-xs space-y-1"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-[#F8FAFC] line-clamp-1">
                    {i + 1}. {item.name}
                  </span>
                  <span className="font-semibold text-emerald-300 tabular-nums shrink-0">
                    {item.freq}× PO
                  </span>
                </div>
                <div className="flex items-center justify-between text-[10px] text-[#94A3B8] tabular-nums">
                  <span>
                    Qty: {formatQty(item.totalQty)} {item.unit} · {formatCompactRupiah(item.totalVal)}
                  </span>
                  <span>Akhir: {formatDateIdStandard(item.lastDate)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Kolom 3: Ranking Lainnya (Tab Switcher) */}
        <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3">
          <div>
            <p className="text-xs font-semibold text-[#E8C670]">Ranking Lainnya</p>
            <div className="flex flex-wrap gap-1 mt-2">
              {(
                [
                  { id: 'part', label: 'Nilai per Part' },
                  { id: 'vendor', label: 'Vendor' },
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
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border cursor-pointer ${
                    rankingTab === t.id
                      ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0B0D12]'
                      : 'bg-[#0B0D12] border-white/[0.08] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {otherRankingRows.map((row, i) => (
              <div
                key={`${row.label}-${i}`}
                className="rounded-xl bg-[#0B0D12] border border-white/[0.06] p-2.5 text-xs flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[#F8FAFC] truncate">
                    {i + 1}. {row.label}
                  </p>
                  <p className="text-[10px] text-[#94A3B8] tabular-nums">
                    {row.sub} · {row.count} baris
                  </p>
                </div>
                <span className="font-semibold text-[#E8C670] tabular-nums shrink-0">
                  {formatRupiah(row.total)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
