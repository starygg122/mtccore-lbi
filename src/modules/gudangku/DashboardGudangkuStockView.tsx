import React, { useMemo, useState } from 'react';
import { useTabStore } from '../../stores/useTabStore';
import { canAccessModule } from '../../lib/rbac';
import { useSpareparts, type Sparepart } from '../../hooks/useCmmsQueries';
import { useSparepartTransactions } from '../../hooks/useGudangkuQueries';
import { useToolsMaster } from '../../hooks/useMasterDatabaseQueries';
import { formatWibDate, getSyncedServerNowMs } from '../../hooks/useServerTime';
import {
  SHORT_MONTHS_ID,
  formatDateIdStandard,
  formatMonthYearId,
  shiftIsoDate,
  shiftYearMonth,
} from '../../lib/dateFormat';
import { formatQty } from '../../lib/accurateParser';
import { formatStockWithConversions } from '../../lib/uomUtils';
import {
  enumerateYearMonths,
  formatMonthAxisLabel,
  formatPercentId,
} from '../../utils/gudangExpenseAnalytics';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { DashboardRekapSkeleton, SkeletonBlock } from '../../components/ui/SkeletonShimmer';
import { useInitialLoadGuard } from '../../hooks/useDelayedSkeleton';

interface DashboardGudangkuStockViewProps {
  /** Opsional: bila pemanggil sudah memuat spareparts, gunakan langsung untuk menghindari query ganda */
  sparepartsOverride?: Sparepart[];
}

type UsageInterval = 'today' | '1m' | '3m' | '6m' | '1y';

type StockHealthTone = 'aman' | 'moderat' | 'menipis' | 'kritis';

const STOCK_HEALTH_COLORS: Record<
  StockHealthTone,
  { color: string; label: string; badgeClass: string; textClass: string }
> = {
  aman: {
    color: '#22C55E',
    label: 'Aman',
    badgeClass: 'bg-green-500/15 text-emerald-700 dark:text-emerald-300 border-green-500/35',
    textClass: 'text-emerald-700 dark:text-emerald-300',
  },
  moderat: {
    color: '#3B82F6',
    label: 'Moderat',
    badgeClass: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/35',
    textClass: 'text-blue-700 dark:text-blue-300',
  },
  menipis: {
    color: '#F59E0B',
    label: 'Menipis',
    badgeClass: 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35',
    textClass: 'text-amber-800 dark:text-amber-300',
  },
  kritis: {
    color: '#EF4444',
    label: 'Kritis / Defisit',
    badgeClass: 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/35',
    textClass: 'text-red-700 dark:text-red-300',
  },
};

function isConsumablePart(part: Sparepart): boolean {
  const jenis = String(part.jenis || '').trim().toLowerCase();
  const cat = String(part.category || '').trim().toLowerCase();
  return jenis === 'consumable' || cat.includes('consumable');
}

function classifyUsageGroup(jenis?: string | null, category?: string | null): 'consumable' | 'sparepart' | 'other' {
  const j = String(jenis || '').trim().toLowerCase();
  const c = String(category || '').trim().toLowerCase();
  if (j === 'consumable' || c.includes('consumable')) return 'consumable';
  if (j === 'tool' || j === 'tools' || j === 'jasa' || j === 'project') return 'other';
  return 'sparepart';
}

interface EnrichedStockItem extends Sparepart {
  avail: number;
  minStock: number;
  idealCap: number;
  ratioToMin: number;
  isConsumable: boolean;
  usageFreq: number;
  totalKeluar: number;
  healthTone: StockHealthTone;
}

/**
 * Dashboard Gudangku (Stok & Pemakaian Part MTC) — terpisah dari Money Expense.
 * Dirancang ringkas berbasis indikator KPI, prioritas Top 5 Consumable kritis,
 * Split View 10 item stok tipis + 1 Donut dinamis 4-warna, serta Grafik Tren Pemakaian Part.
 */
export const DashboardGudangkuStockView: React.FC<DashboardGudangkuStockViewProps> = ({
  sparepartsOverride,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const openTab = useTabStore((s) => s.openTab);
  const canOpenPurchasing = currentUser ? canAccessModule(currentUser.role, 'gdk_purchasing') : false;

  const { data: fetchedParts = [], isLoading: loadingParts } = useSpareparts();
  const spareparts = sparepartsOverride ?? fetchedParts;
  const { data: tools = [], isLoading: loadingTools } = useToolsMaster();
  const { data: transactions = [], isLoading: loadingTx } = useSparepartTransactions(2000);

  const [serverTodayWib] = useState(() => formatWibDate(getSyncedServerNowMs()));
  const [selectedThinId, setSelectedThinId] = useState<string | null>(null);
  const [usageInterval, setUsageInterval] = useState<UsageInterval>('6m');
  const [selectedUsageBucketKey, setSelectedUsageBucketKey] = useState<string | null>(null);
  const [hoveredUsageIdx, setHoveredUsageIdx] = useState<number | null>(null);

  const handleOpenPurchasing = () => {
    if (!canOpenPurchasing) return;
    openTab({
      id: 'tab-gdk-purchasing',
      moduleKey: 'gdk_purchasing',
      title: 'Pembelian (PR / PO / RO)',
    });
  };

  // Hitung frekuensi pengambilan & total keluar seluruh barang dari mutasi keluar gudang
  const usageByPartId = useMemo(() => {
    const map = new Map<string, { freq: number; totalKeluar: number; lastDate: string }>();
    for (const tx of transactions) {
      const outQty = Number(tx.keluar || 0);
      if (outQty <= 0) continue;
      const tgl = String(tx.tanggal_transaksi || tx.created_at || '').slice(0, 10);
      const prev = map.get(tx.sparepart_id);
      if (prev) {
        prev.freq += 1;
        prev.totalKeluar += outQty;
        if (tgl > prev.lastDate) prev.lastDate = tgl;
      } else {
        map.set(tx.sparepart_id, { freq: 1, totalKeluar: outQty, lastDate: tgl });
      }
    }
    return map;
  }, [transactions]);

  // 1. Agregat KPI Stok Gudang (Angka Saja) + Enriched Stock Items
  const stockAnalysis = useMemo(() => {
    const activeParts = spareparts.filter((p) => (p.status || 'Aktif') === 'Aktif');
    const activeTools = tools.filter((t) => t.is_active !== false);

    let totalPhysicalParts = 0;
    let amanCount = 0;
    let menipisCount = 0;
    let habisCount = 0;
    let consumableSkuCount = 0;
    let sparepartSkuCount = 0;

    const enriched: EnrichedStockItem[] = [];

    for (const p of activeParts) {
      const stock = Number(p.current_stock || 0);
      const rsv = Number(p.stok_reservasi || 0);
      const avail = Math.max(0, stock - rsv);
      const minStock = Math.max(0, Number(p.min_stock || 0));
      const maxStock = Math.max(0, Number(p.stok_maksimal || 0));
      const isCons = isConsumablePart(p);
      const usage = usageByPartId.get(p.id) || { freq: 0, totalKeluar: 0, lastDate: '' };

      totalPhysicalParts += Math.max(0, stock);
      if (isCons) consumableSkuCount += 1;
      else sparepartSkuCount += 1;

      const idealCap = Math.max(maxStock, minStock > 0 ? minStock * 2 : Math.max(avail, 1));

      let healthTone: StockHealthTone = 'aman';
      if (p.lacak_stok !== false) {
        if (stock <= 0) {
          habisCount += 1;
          healthTone = 'kritis';
        } else if (minStock > 0 && avail < minStock) {
          menipisCount += 1;
          healthTone = 'kritis';
        } else if (minStock > 0 && avail <= minStock) {
          menipisCount += 1;
          healthTone = 'menipis';
        } else if (minStock > 0 && avail <= minStock * 1.25) {
          amanCount += 1;
          healthTone = 'menipis';
        } else if (minStock > 0 && avail < idealCap * 0.85) {
          amanCount += 1;
          healthTone = 'moderat';
        } else {
          amanCount += 1;
          healthTone = 'aman';
        }
      } else {
        amanCount += 1;
        healthTone = 'aman';
      }

      const ratioToMin = minStock > 0 ? avail / minStock : stock <= 0 ? 0 : 99;

      enriched.push({
        ...p,
        avail,
        minStock,
        idealCap,
        ratioToMin,
        isConsumable: isCons,
        usageFreq: usage.freq,
        totalKeluar: usage.totalKeluar,
        healthTone,
      });
    }

    const totalPhysicalTools = activeTools.reduce((acc, t) => acc + Math.max(0, Number(t.jumlah_total || 0)), 0);

    // 2. Top 5 Consumable Kritis (stok_aktual <= min_stok) — prioritas otomatis frekuensi pengambilan tertinggi
    const allCriticalConsumables = enriched
      .filter((item) => {
        if (item.lacak_stok === false || !item.isConsumable) return false;
        const actual = Number(item.current_stock || 0);
        return actual <= 0 || (item.minStock > 0 && item.avail <= item.minStock);
      })
      .sort((a, b) => {
        // Prioritas utama: frekuensi pengambilan teknisi paling tinggi
        if (b.usageFreq !== a.usageFreq) return b.usageFreq - a.usageFreq;
        if (b.totalKeluar !== a.totalKeluar) return b.totalKeluar - a.totalKeluar;
        // Tie-breaker: stok habis dulu, lalu rasio terhadap min paling kecil
        const aEmpty = Number(a.current_stock || 0) <= 0 ? 0 : 1;
        const bEmpty = Number(b.current_stock || 0) <= 0 ? 0 : 1;
        if (aEmpty !== bEmpty) return aEmpty - bEmpty;
        return a.ratioToMin - b.ratioToMin;
      });

    // 3. Daftar 10 Barang Stok Sedikit / Sering Dipakai (Consumable & Sparepart) untuk Split View Donut
    const thinCandidates = enriched
      .filter((item) => item.lacak_stok !== false)
      .sort((a, b) => {
        const aLow = a.minStock > 0 ? a.avail <= a.minStock * 1.25 : Number(a.current_stock || 0) <= 0;
        const bLow = b.minStock > 0 ? b.avail <= b.minStock * 1.25 : Number(b.current_stock || 0) <= 0;
        if (aLow !== bLow) return aLow ? -1 : 1;
        // Utamakan item yang punya batas min & sering dipakai
        const aHasMin = a.minStock > 0 ? 1 : 0;
        const bHasMin = b.minStock > 0 ? 1 : 0;
        if (aHasMin !== bHasMin) return bHasMin - aHasMin;
        if (Math.abs(a.ratioToMin - b.ratioToMin) > 0.15) return a.ratioToMin - b.ratioToMin;
        return b.usageFreq - a.usageFreq || b.totalKeluar - a.totalKeluar;
      })
      .slice(0, 10);

    return {
      totalSku: activeParts.length,
      consumableSkuCount,
      sparepartSkuCount,
      totalPhysicalParts,
      totalPhysicalTools,
      totalToolTypes: activeTools.length,
      totalPhysicalCombined: totalPhysicalParts + totalPhysicalTools,
      amanCount,
      amanPct: activeParts.length > 0 ? (amanCount / activeParts.length) * 100 : 100,
      menipisCount,
      habisCount,
      allCriticalConsumablesCount: allCriticalConsumables.length,
      top5CriticalConsumables: allCriticalConsumables.slice(0, 5),
      top10ThinItems: thinCandidates,
    };
  }, [spareparts, tools, usageByPartId]);

  const activeThinItem: EnrichedStockItem | null = useMemo(() => {
    if (stockAnalysis.top10ThinItems.length === 0) return null;
    if (selectedThinId) {
      const found = stockAnalysis.top10ThinItems.find((i) => i.id === selectedThinId);
      if (found) return found;
    }
    return stockAnalysis.top10ThinItems[0];
  }, [stockAnalysis.top10ThinItems, selectedThinId]);

  // Kalkulasi Donut Kesehatan Stok untuk item terpilih dari daftar 10 barang
  const donutModel = useMemo(() => {
    if (!activeThinItem) return null;
    const stock = activeThinItem.avail;
    const minRef = activeThinItem.minStock;
    const idealCap = activeThinItem.idealCap;
    const unit = activeThinItem.unit || 'pcs';

    // Jika stok < batas minimum (Defisit): tampilkan perbandingan langsung terhadap batas minimum!
    // Misal: min 2 pcs, tersisa 1 pcs -> 50% Kuning/Amber + 50% Merah, label tengah "1 / 2 pcs"
    if (minRef > 0 && stock < minRef) {
      const filledPct = Math.max(0, Math.min(100, (stock / minRef) * 100));
      const deficitPct = Math.max(0, 100 - filledPct);
      const deficitQty = Math.max(0, minRef - stock);
      return {
        tone: 'kritis' as StockHealthTone,
        primaryColor: stock > 0 ? '#F59E0B' : '#EF4444',
        secondaryColor: '#EF4444',
        filledPct,
        deficitPct,
        centerRatio: `${formatQty(stock)} / ${formatQty(minRef)} ${unit}`,
        centerSub: stock <= 0 ? 'Stok Habis (0%)' : `Defisit ${formatQty(deficitQty)} ${unit}`,
        filledLabel: `Sisa Tersedia (${formatPercentId(filledPct)})`,
        remainderLabel: `Defisit dari Min (${formatPercentId(deficitPct)})`,
      };
    }

    // Jika stok >= batas minimum (atau min_stock tidak diset): tampilkan level stok terhadap kapasitas ideal
    const denominator = minRef > 0 ? idealCap : Math.max(stock, 1);
    const filledPct = Math.max(0, Math.min(100, (stock / denominator) * 100));
    const tone: StockHealthTone =
      stock <= 0
        ? 'kritis'
        : minRef > 0 && stock <= minRef * 1.25
        ? 'menipis'
        : minRef > 0 && stock < idealCap * 0.85
        ? 'moderat'
        : 'aman';

    const primaryColor = STOCK_HEALTH_COLORS[tone].color;
    return {
      tone,
      primaryColor,
      secondaryColor: stock <= 0 ? '#EF4444' : 'var(--chart-track)',
      filledPct,
      deficitPct: Math.max(0, 100 - filledPct),
      centerRatio: minRef > 0 ? `${formatQty(stock)} / ${formatQty(minRef)} ${unit}` : `${formatQty(stock)} ${unit}`,
      centerSub:
        stock <= 0
          ? 'Stok Habis'
          : tone === 'menipis'
          ? 'Mendekati Batas Min'
          : tone === 'moderat'
          ? 'Level Moderat'
          : 'Stok Aman',
      filledLabel: `${STOCK_HEALTH_COLORS[tone].label} (${formatPercentId(filledPct)} kapasitas)`,
      remainderLabel:
        stock <= 0
          ? 'Perlu Pengisian Ulang'
          : `Ruang Kapasitas (${formatPercentId(100 - filledPct)})`,
    };
  }, [activeThinItem]);

  // 4. Analitik & Grafik Tren Pemakaian Part (Filter: Hari Ini, 1 Bulan, 3 Bulan, 6 Bulan, 1 Tahun)
  const usageAnalytics = useMemo(() => {
    const partLookup = new Map<string, Sparepart>();
    for (const p of spareparts) partLookup.set(p.id, p);

    const anchorDate = serverTodayWib;
    const anchorYm = anchorDate.slice(0, 7);

    let fromDate = anchorDate;
    const toDate = anchorDate;
    const isDaily = usageInterval === 'today' || usageInterval === '1m';

    if (usageInterval === 'today') {
      fromDate = anchorDate;
    } else if (usageInterval === '1m') {
      fromDate = shiftIsoDate(anchorDate, -29);
    } else if (usageInterval === '3m') {
      fromDate = `${shiftYearMonth(anchorYm, -2)}-01`;
    } else if (usageInterval === '6m') {
      fromDate = `${shiftYearMonth(anchorYm, -5)}-01`;
    } else {
      fromDate = `${shiftYearMonth(anchorYm, -11)}-01`;
    }

    // Master Timeline Slots (seluruh interval tampil berurutan walau 0)
    const slots: Array<{ key: string; label: string; fullLabel: string; isOutOfPeriod: boolean }> = [];
    if (isDaily) {
      const startSlotDate = usageInterval === 'today' ? shiftIsoDate(anchorDate, -6) : fromDate;
      let cursor = startSlotDate;
      let guard = 0;
      while (cursor <= anchorDate && guard < 35) {
        const dd = cursor.slice(8, 10);
        const mmIdx = Number(cursor.slice(5, 7)) - 1;
        slots.push({
          key: cursor,
          label: `${dd} ${SHORT_MONTHS_ID[mmIdx] || cursor.slice(5, 7)}`,
          fullLabel: formatDateIdStandard(cursor),
          isOutOfPeriod: usageInterval === 'today' && cursor < anchorDate,
        });
        cursor = shiftIsoDate(cursor, 1);
        guard += 1;
      }
    } else {
      const startYm = fromDate.slice(0, 7);
      const months = enumerateYearMonths(startYm, anchorYm);
      const years = new Set(months.map((m) => m.slice(0, 4)));
      const singleYear = years.size <= 1;
      for (const ym of months) {
        slots.push({
          key: ym,
          label: formatMonthAxisLabel(ym, singleYear),
          fullLabel: formatMonthYearId(ym),
          isOutOfPeriod: false,
        });
      }
    }

    const bucketMap = new Map<
      string,
      {
        key: string;
        label: string;
        fullLabel: string;
        isOutOfPeriod: boolean;
        sparepartQty: number;
        consumableQty: number;
        otherQty: number;
        totalQty: number;
        txCount: number;
      }
    >();
    for (const s of slots) {
      bucketMap.set(s.key, {
        ...s,
        sparepartQty: 0,
        consumableQty: 0,
        otherQty: 0,
        totalQty: 0,
        txCount: 0,
      });
    }

    let periodTotalQty = 0;
    let periodTxCount = 0;
    const partUsageMap = new Map<
      string,
      {
        id: string;
        partCode: string;
        partName: string;
        unit: string;
        isConsumable: boolean;
        freq: number;
        totalQty: number;
        currentStock: number;
        minStock: number;
      }
    >();

    for (const tx of transactions) {
      const outQty = Number(tx.keluar || 0);
      if (outQty <= 0) continue;
      const tgl = String(tx.tanggal_transaksi || tx.created_at || '').slice(0, 10);
      if (!tgl) continue;

      const key = isDaily ? tgl : tgl.slice(0, 7);
      const sp = partLookup.get(tx.sparepart_id);
      const group = classifyUsageGroup(
        sp?.jenis ?? tx.master_spareparts?.jenis,
        sp?.category ?? tx.master_spareparts?.category
      );

      const bucket = bucketMap.get(key);
      if (bucket) {
        bucket.totalQty += outQty;
        bucket.txCount += 1;
        if (group === 'consumable') bucket.consumableQty += outQty;
        else if (group === 'other') bucket.otherQty += outQty;
        else bucket.sparepartQty += outQty;
      }

      // Hitung top part keluar hanya untuk periode aktif (atau bucket yang diklik user)
      const inActivePeriod = tgl >= fromDate && tgl <= toDate;
      const matchesSelectedBucket = selectedUsageBucketKey ? key === selectedUsageBucketKey : inActivePeriod;
      if (!matchesSelectedBucket) continue;

      periodTotalQty += outQty;
      periodTxCount += 1;

      const cur = partUsageMap.get(tx.sparepart_id) || {
        id: tx.sparepart_id,
        partCode: sp?.part_code || tx.master_spareparts?.part_code || '-',
        partName: sp?.part_name || tx.master_spareparts?.part_name || 'Sparepart',
        unit: sp?.unit || tx.master_spareparts?.unit || 'pcs',
        isConsumable: group === 'consumable',
        freq: 0,
        totalQty: 0,
        currentStock: Number(sp?.current_stock ?? 0),
        minStock: Number(sp?.min_stock ?? 0),
      };
      cur.freq += 1;
      cur.totalQty += outQty;
      partUsageMap.set(tx.sparepart_id, cur);
    }

    const buckets = slots.map((s) => bucketMap.get(s.key)!);
    const topParts = [...partUsageMap.values()]
      .sort((a, b) => b.totalQty - a.totalQty || b.freq - a.freq)
      .slice(0, 8);

    return {
      buckets,
      periodTotalQty,
      periodTxCount,
      topParts,
      fromDate,
      toDate,
    };
  }, [transactions, spareparts, serverTodayWib, usageInterval, selectedUsageBucketKey]);

  const { showSkeleton: showKpiSkeleton, isPendingInitial: isPartsPendingInitial } =
    useInitialLoadGuard(loadingParts, spareparts.length > 0, 150);
  const { showSkeleton: showTxSkeleton, isPendingInitial: isTxPendingInitial } =
    useInitialLoadGuard(loadingTx, transactions.length > 0, 150);

  // Dimensi SVG Tren Pemakaian Part
  const uBuckets = usageAnalytics.buckets;
  const uCount = uBuckets.length;
  const uMaxQty = useMemo(() => {
    let hi = 0;
    for (const b of uBuckets) if (b.totalQty > hi) hi = b.totalQty;
    return hi <= 0 ? 10 : hi * 1.22;
  }, [uBuckets]);
  const uVw = Math.max(720, uCount > 14 ? uCount * 42 : 720);
  const uVh = 255;
  const uPadL = 44;
  const uPadR = 14;
  const uPadT = 24;
  const uPadB = 36;
  const uPlotW = uVw - uPadL - uPadR;
  const uPlotH = uVh - uPadT - uPadB;
  const uSlotW = uPlotW / Math.max(1, uCount);
  const uBarW = Math.min(34, Math.max(8, uSlotW * 0.56));
  const uYFor = (v: number) => uPadT + uPlotH - (Math.max(0, v) / Math.max(1e-6, uMaxQty)) * uPlotH;
  const uYTicks = [0, uMaxQty * 0.25, uMaxQty * 0.5, uMaxQty * 0.75, uMaxQty];

  const activeUsageIdx =
    hoveredUsageIdx !== null
      ? hoveredUsageIdx
      : selectedUsageBucketKey
      ? uBuckets.findIndex((b) => b.key === selectedUsageBucketKey)
      : null;
  const activeUsageBucket =
    activeUsageIdx !== null && activeUsageIdx >= 0 ? uBuckets[activeUsageIdx] ?? null : null;

  // Dimensi Donut Kesehatan Stok
  const donutSize = 186;
  const donutStroke = 22;
  const donutRadius = (donutSize - donutStroke) / 2;
  const donutCirc = 2 * Math.PI * donutRadius;

  return (
    <div className="space-y-4">
      {/* 1. KARTU KPI RINGKASAN STOK GUDANG (ANGKA INDIKATOR SAJA) */}
      {isPartsPendingInitial ? (
        showKpiSkeleton ? (
          <DashboardRekapSkeleton kpiCount={5} showCharts={false} />
        ) : (
          <div aria-busy="true" className="min-h-[104px]" />
        )
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3">
          {/* KPI 1: Total SKU / Jenis Barang MTC */}
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 p-4 shadow-[var(--shadow-luxury-card)] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400">Total SKU Barang MTC</span>
              <span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-700 dark:text-amber-300 flex items-center justify-center">
                <FlaticonIcon name="boxes" variant="sr" size="sm" />
              </span>
            </div>
            <p className="text-2xl font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums">
              {stockAnalysis.totalSku.toLocaleString('id-ID')}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
              {stockAnalysis.consumableSkuCount} Consumable · {stockAnalysis.sparepartSkuCount} Sparepart
            </p>
          </div>

          {/* KPI 2: Total Stok Fisik Barang & Alat MTC */}
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400">Total Stok Fisik &amp; Alat</span>
              <span className="w-7 h-7 rounded-lg bg-blue-500/12 border border-blue-500/30 text-blue-700 dark:text-blue-300 flex items-center justify-center">
                <FlaticonIcon name="tool-box" variant="sr" size="sm" />
              </span>
            </div>
            <p className="text-2xl font-semibold text-blue-700 dark:text-blue-300 tabular-nums">
              {formatQty(stockAnalysis.totalPhysicalCombined)}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
              {formatQty(stockAnalysis.totalPhysicalParts)} barang ·{' '}
              {loadingTools ? '—' : `${formatQty(stockAnalysis.totalPhysicalTools)} alat (${stockAnalysis.totalToolTypes} jenis)`}
            </p>
          </div>

          {/* KPI 3: Status Aman */}
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-green-500/20 p-4 shadow-[var(--shadow-luxury-card)] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400">Status Aman</span>
              <span className="w-7 h-7 rounded-lg mieruka-pill-normal flex items-center justify-center">
                <FlaticonIcon name="check-circle" variant="sr" size="sm" />
              </span>
            </div>
            <p className="text-2xl font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
              {stockAnalysis.amanCount.toLocaleString('id-ID')}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
              {formatPercentId(stockAnalysis.amanPct)} SKU berada di atas min stok
            </p>
          </div>

          {/* KPI 4: Stok Menipis */}
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-500/25 p-4 shadow-[var(--shadow-luxury-card)] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400">Stok Menipis</span>
              <span className="w-7 h-7 rounded-lg mieruka-pill-waspada flex items-center justify-center">
                <FlaticonIcon name="shield-exclamation" variant="sr" size="sm" />
              </span>
            </div>
            <p className="text-2xl font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
              {stockAnalysis.menipisCount.toLocaleString('id-ID')}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              Stok tersedia ≤ batas minimum
            </p>
          </div>

          {/* KPI 5: Habis (0 Stok) */}
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-red-500/25 p-4 shadow-[var(--shadow-luxury-card)] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400">Habis (0 Stok)</span>
              <span className="w-7 h-7 rounded-lg mieruka-pill-kritis flex items-center justify-center">
                <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
              </span>
            </div>
            <p className="text-2xl font-semibold text-red-700 dark:text-red-300 tabular-nums">
              {stockAnalysis.habisCount.toLocaleString('id-ID')}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              Item terlacak dengan stok fisik 0
            </p>
          </div>
        </div>
      )}

      {/* 2. ALERT & TOP 5 CONSUMABLE KRITIS (PERLU ORDER) */}
      <div
        className={`rounded-2xl border p-4 shadow-[var(--shadow-luxury-card)] space-y-3 ${
          stockAnalysis.allCriticalConsumablesCount > 0
            ? 'bg-white dark:bg-[#152033] border-red-500/35'
            : 'bg-white dark:bg-[#152033] border-green-500/25'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-start gap-3">
            <span
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                stockAnalysis.allCriticalConsumablesCount > 0
                  ? 'mieruka-pill-kritis'
                  : 'mieruka-pill-normal'
              }`}
            >
              <FlaticonIcon
                name={stockAnalysis.allCriticalConsumablesCount > 0 ? 'triangle-warning' : 'check-circle'}
                variant="sr"
                size="md"
              />
            </span>
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                  Top 5 Consumable Kritis (Perlu Order)
                </h2>
                {stockAnalysis.allCriticalConsumablesCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border border-red-500/40">
                    Stok Menipis — Perlu Order
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#475569] dark:text-slate-400">
                {stockAnalysis.allCriticalConsumablesCount > 5
                  ? `Menampilkan 5 dari ${stockAnalysis.allCriticalConsumablesCount} Consumable kritis, otomatis diprioritaskan berdasarkan frekuensi pengambilan teknisi tertinggi.`
                  : stockAnalysis.allCriticalConsumablesCount > 0
                  ? `${stockAnalysis.allCriticalConsumablesCount} item Consumable menyentuh atau di bawah batas minimum dan perlu segera di-order.`
                  : 'Seluruh item Consumable berada di atas batas minimum.'}
              </p>
            </div>
          </div>

          {canOpenPurchasing && stockAnalysis.allCriticalConsumablesCount > 0 && (
            <TactileButton
              variant="gold"
              icon="shopping-cart"
              iconVariant="sr"
              onClick={handleOpenPurchasing}
              className="px-3 py-1.5 text-xs shrink-0"
            >
              Ajukan PR Order
            </TactileButton>
          )}
        </div>

        {stockAnalysis.top5CriticalConsumables.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-2.5">
            {stockAnalysis.top5CriticalConsumables.map((item, idx) => {
              const isEmpty = Number(item.current_stock || 0) <= 0;
              const minTarget = Math.max(1, item.minStock);
              const pctOfMin = Math.min(100, Math.round((item.avail / minTarget) * 100));
              const stockDisp = formatStockWithConversions(item, item.avail);
              return (
                <div
                  key={item.id}
                  className={`rounded-xl bg-slate-50 dark:bg-[#0b1220] border p-3 flex flex-col justify-between gap-2 ${
                    isEmpty ? 'border-red-500/40' : 'border-amber-500/35'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-mono text-[10px] text-amber-700 dark:text-amber-300">
                        #{idx + 1} · {item.part_code}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9.5px] font-semibold border ${
                          isEmpty
                            ? 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/40'
                            : 'bg-amber-500/18 text-amber-800 dark:text-amber-300 border-amber-500/40'
                        }`}
                      >
                        {isEmpty ? 'Habis' : 'Perlu Order'}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] line-clamp-2" title={item.part_name}>
                      {item.part_name}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-baseline justify-between text-[11px] tabular-nums" title={stockDisp.tooltip}>
                      <span className={isEmpty ? 'text-red-700 dark:text-red-300 font-semibold' : 'text-amber-800 dark:text-amber-300 font-semibold'}>
                        Sisa: {formatQty(item.avail)} {item.unit}
                      </span>
                      <span className="text-[#475569] dark:text-slate-400">
                        Min: {item.minStock > 0 ? `${formatQty(item.minStock)} ${item.unit}` : '—'}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-red-500/25 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${isEmpty ? 'bg-red-500' : 'bg-amber-400'}`}
                        style={{ width: `${pctOfMin}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-[#475569] dark:text-slate-400 tabular-nums">
                      <span>Pakai: {item.usageFreq}× ({formatQty(item.totalKeluar)})</span>
                      <span className="truncate max-w-[78px]">Rak {item.rack_location || '-'}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. SPLIT VIEW: DAFTAR 10 BARANG STOK MINIM (KIRI) + 1 GRAFIK DONUT DINAMIS (KANAN) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Sisi Kiri: Daftar 10 Barang Stok Sedikit / Sering Dipakai */}
        <div className="xl:col-span-7 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                10 Barang Stok Minim &amp; Sering Dipakai
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-slate-400">
                Klik salah satu item untuk menampilkan rasio kesehatan stok pada Grafik Donut di sebelah kanan.
              </p>
            </div>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
              {stockAnalysis.top10ThinItems.length} item prioritas
            </span>
          </div>

          {stockAnalysis.top10ThinItems.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
              Belum ada data master barang terlacak.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-[410px] overflow-y-auto pr-1">
              {stockAnalysis.top10ThinItems.map((item, idx) => {
                const isSelected = activeThinItem?.id === item.id;
                const toneMeta = STOCK_HEALTH_COLORS[item.healthTone];
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedThinId(item.id)}
                    className={`w-full text-left rounded-xl p-2.5 border cursor-pointer transition-colors flex items-center justify-between gap-3 ${
                      isSelected
                        ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40'
                        : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: toneMeta.color }}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {idx + 1}.
                          </span>
                          <p className="text-xs font-medium text-[#0f172a] dark:text-[#f8fafc] truncate">
                            {item.part_name}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px] text-[#475569] dark:text-slate-400 tabular-nums">
                          <span className="font-mono text-amber-700 dark:text-amber-300">{item.part_code}</span>
                          <span>·</span>
                          <span className={item.isConsumable ? 'text-amber-700 dark:text-yellow-300' : 'text-emerald-700 dark:text-emerald-300'}>
                            {item.isConsumable ? 'Consumable' : item.jenis || 'Sparepart'}
                          </span>
                          <span>·</span>
                          <span>{item.usageFreq}× diambil</span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 tabular-nums">
                      <p className={`text-xs font-semibold ${toneMeta.textClass}`}>
                        {formatQty(item.avail)} / {item.minStock > 0 ? formatQty(item.minStock) : '—'} {item.unit}
                      </p>
                      <span
                        className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-semibold border ${toneMeta.badgeClass}`}
                      >
                        {toneMeta.label}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Sisi Kanan: 1 Grafik Donut Dinamis Kesehatan Stok */}
        <div className="xl:col-span-5 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)] flex flex-col justify-between gap-4">
          <div>
            <h2 className="text-xs font-semibold text-amber-700 dark:text-amber-300">
              Kesehatan Stok Item Terpilih
            </h2>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              Visualisasi rasio sisa stok terhadap batas minimum / kapasitas ideal.
            </p>
          </div>

          {activeThinItem && donutModel ? (
            <>
              <div className="flex flex-col items-center justify-center gap-3 py-1">
                <div className="relative" style={{ width: donutSize, height: donutSize }}>
                  <svg
                    width={donutSize}
                    height={donutSize}
                    viewBox={`0 0 ${donutSize} ${donutSize}`}
                    className="-rotate-90 block"
                    role="img"
                    aria-label={`Donut kesehatan stok ${activeThinItem.part_name}`}
                  >
                    {/* Track / Remainder (Merah jika defisit, slate jika kapasitas tersisa) */}
                    <circle
                      cx={donutSize / 2}
                      cy={donutSize / 2}
                      r={donutRadius}
                      fill="none"
                      stroke={donutModel.secondaryColor}
                      strokeWidth={donutStroke}
                      strokeOpacity={donutModel.tone === 'kritis' ? 0.9 : 1}
                    />
                    {/* Filled segment */}
                    {donutModel.filledPct > 0 && (
                      <circle
                        cx={donutSize / 2}
                        cy={donutSize / 2}
                        r={donutRadius}
                        fill="none"
                        stroke={donutModel.primaryColor}
                        strokeWidth={donutStroke}
                        strokeDasharray={`${(donutModel.filledPct / 100) * donutCirc} ${donutCirc}`}
                        strokeLinecap="butt"
                        className="transition-[stroke-dasharray] duration-300"
                      />
                    )}
                  </svg>

                  {/* Rasio di Tengah Donut (mis. "1 / 2 pcs") */}
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-4">
                    <span className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums leading-tight">
                      {donutModel.centerRatio}
                    </span>
                    <span
                      className={`text-[10px] font-medium mt-1 ${
                        STOCK_HEALTH_COLORS[donutModel.tone].textClass
                      }`}
                    >
                      {donutModel.centerSub}
                    </span>
                  </div>
                </div>

                <div className="text-center space-y-0.5 max-w-full">
                  <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                    {activeThinItem.part_name}
                  </p>
                  <p className="text-[11px] text-[#475569] dark:text-slate-400 font-mono">
                    {activeThinItem.part_code} · Rak {activeThinItem.rack_location || '-'}
                  </p>
                </div>
              </div>

              {/* Detail Indikator & Legenda 4 Warna Kesehatan Stok */}
              <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-700/60">
                <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
                  <div className="rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 px-2.5 py-2">
                    <span className="inline-flex items-center gap-1.5 text-[#475569] dark:text-slate-400">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: donutModel.primaryColor }}
                      />
                      Sisa
                    </span>
                    <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-0.5 truncate" title={formatStockWithConversions(activeThinItem, activeThinItem.avail).tooltip}>
                      {formatStockWithConversions(activeThinItem, activeThinItem.avail).compactSummary}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 px-2.5 py-2">
                    <span className="inline-flex items-center gap-1.5 text-[#475569] dark:text-slate-400">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: donutModel.secondaryColor }}
                      />
                      Pemakaian
                    </span>
                    <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-0.5">
                      {activeThinItem.usageFreq}× ({formatQty(activeThinItem.totalKeluar)} {activeThinItem.unit})
                    </p>
                  </div>
                </div>

                {/* Legenda 4 Kode Warna Kesehatan */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#475569] dark:text-slate-400 pt-1">
                  {(Object.keys(STOCK_HEALTH_COLORS) as StockHealthTone[]).map((tone) => (
                    <span key={tone} className="inline-flex items-center gap-1">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: STOCK_HEALTH_COLORS[tone].color }}
                      />
                      {STOCK_HEALTH_COLORS[tone].label}
                    </span>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-12 text-center">
              Pilih item dari daftar sebelah kiri untuk melihat detail kesehatan stok.
            </p>
          )}
        </div>
      </div>

      {/* 4. ANALITIK & GRAFIK TREN PEMAKAIAN PART TERBANYAK */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h2 className="text-xs font-semibold text-amber-700 dark:text-amber-300">
              Tren Pemakaian Sparepart &amp; Consumable (Volume Keluar)
            </h2>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              Pantau lonjakan pengambilan part per interval waktu untuk perencanaan backup stock MTC.
            </p>
          </div>

          <div className="inline-flex flex-wrap items-center rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-0.5">
            {(
              [
                { id: 'today', label: 'Hari Ini' },
                { id: '1m', label: '1 Bulan' },
                { id: '3m', label: '3 Bulan' },
                { id: '6m', label: '6 Bulan' },
                { id: '1y', label: '1 Tahun' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setUsageInterval(opt.id);
                  setSelectedUsageBucketKey(null);
                  setHoveredUsageIdx(null);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                  usageInterval === opt.id
                    ? 'bg-[#f59e0b] text-[#0B0D12]'
                    : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Grafik Batang Stacked Volume Pemakaian */}
          <div className="xl:col-span-8 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                  <span className="w-2.5 h-2.5 rounded-xs bg-green-500" />
                  Sparepart
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                  <span className="w-2.5 h-2.5 rounded-xs bg-yellow-500" />
                  Consumable
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                  <span className="w-2.5 h-2.5 rounded-xs bg-blue-500" />
                  Tool / Lainnya
                </span>
              </div>

              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 tabular-nums">
                {activeUsageBucket ? (
                  <>
                    <span className="font-semibold text-amber-800 dark:text-amber-300">{activeUsageBucket.fullLabel}</span>
                    <span className="text-[#0f172a] dark:text-[#f8fafc] font-semibold">
                      {formatQty(activeUsageBucket.totalQty)} unit
                    </span>
                    <span className="text-[#475569] dark:text-slate-400">({activeUsageBucket.txCount} ambil)</span>
                  </>
                ) : (
                  <>
                    <span className="text-[#475569] dark:text-slate-400">Total Interval:</span>
                    <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                      {formatQty(usageAnalytics.periodTotalQty)} unit
                    </span>
                    <span className="text-[#475569] dark:text-slate-400">({usageAnalytics.periodTxCount} transaksi)</span>
                  </>
                )}
              </div>
            </div>

            {isTxPendingInitial ? (
              showTxSkeleton ? (
                <div className="w-full rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-4">
                  <SkeletonBlock className="h-[220px] w-full rounded-lg" />
                </div>
              ) : (
                <div aria-busy="true" className="min-h-[240px]" />
              )
            ) : (
              <div className="w-full rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-2 overflow-x-auto">
                <svg
                  viewBox={`0 0 ${uVw} ${uVh}`}
                  style={{ minWidth: uCount > 14 ? `${uVw}px` : undefined }}
                  className="w-full h-auto block select-none"
                  role="img"
                  aria-label="Grafik tren pemakaian sparepart dan consumable"
                  onMouseLeave={() => setHoveredUsageIdx(null)}
                >
                  {uYTicks.map((t, i) => {
                    const y = uYFor(t);
                    return (
                      <g key={i}>
                        <line
                          x1={uPadL}
                          y1={y}
                          x2={uVw - uPadR}
                          y2={y}
                          stroke="rgba(255,255,255,0.07)"
                          strokeDasharray="3 4"
                        />
                        <text
                          x={uPadL - 6}
                          y={y + 3.5}
                          textAnchor="end"
                          fill="#71717A"
                          fontSize="10"
                          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        >
                          {Math.round(t).toLocaleString('id-ID')}
                        </text>
                      </g>
                    );
                  })}

                  <line
                    x1={uPadL}
                    y1={uPadT + uPlotH}
                    x2={uVw - uPadR}
                    y2={uPadT + uPlotH}
                    stroke="rgba(255,255,255,0.12)"
                  />

                  {uBuckets.map((b, idx) => {
                    const x0 = uPadL + idx * uSlotW;
                    const bx = x0 + (uSlotW - uBarW) / 2;
                    const isSel = selectedUsageBucketKey === b.key;
                    const isHov = hoveredUsageIdx === idx;
                    const isDim = selectedUsageBucketKey !== null && !isSel && !isHov;

                    const segs = [
                      { key: 'sparepart', val: b.sparepartQty, color: '#22C55E' },
                      { key: 'consumable', val: b.consumableQty, color: '#EAB308' },
                      { key: 'other', val: b.otherQty, color: '#3B82F6' },
                    ];

                    let accum = 0;
                    const totalY = uYFor(b.totalQty);
                    const totalH = Math.max(0, uPadT + uPlotH - totalY);

                    return (
                      <g
                        key={b.key}
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredUsageIdx(idx)}
                        onClick={() =>
                          setSelectedUsageBucketKey((prev) => (prev === b.key ? null : b.key))
                        }
                      >
                        <rect
                          x={x0 + 2}
                          y={uPadT}
                          width={Math.max(8, uSlotW - 4)}
                          height={uPlotH + uPadB - 6}
                          rx="5"
                          fill={
                            isSel
                              ? 'rgba(212, 175, 55, 0.10)'
                              : isHov
                              ? 'rgba(255, 255, 255, 0.04)'
                              : 'transparent'
                          }
                          stroke={isSel ? 'rgba(212, 175, 55, 0.45)' : 'none'}
                          strokeWidth="1"
                        />

                        {b.isOutOfPeriod ? (
                          <rect
                            x={bx}
                            y={totalY}
                            width={uBarW}
                            height={totalH}
                            rx="3"
                            fill="#D1D5DB"
                            fillOpacity={isHov || isSel ? 0.5 : 0.28}
                          />
                        ) : (
                          segs.map((s) => {
                            if (s.val <= 0) return null;
                            const yTop = uYFor(accum + s.val);
                            const yBot = uYFor(accum);
                            accum += s.val;
                            return (
                              <rect
                                key={s.key}
                                x={bx}
                                y={yTop}
                                width={uBarW}
                                height={Math.max(1.5, yBot - yTop)}
                                rx="2"
                                fill={s.color}
                                fillOpacity={isDim ? 0.3 : 0.95}
                                className="transition-opacity duration-200"
                              />
                            );
                          })
                        )}

                        {!b.isOutOfPeriod && b.totalQty > 0 && (uCount <= 15 || isHov || isSel) && (
                          <text
                            x={x0 + uSlotW / 2}
                            y={Math.max(uPadT - 6, totalY - 5)}
                            textAnchor="middle"
                            fill={isSel || isHov ? '#F8FAFC' : '#CBD5E1'}
                            fontSize={uCount > 14 ? '8.5' : '9.5'}
                            fontWeight="600"
                            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                          >
                            {formatQty(b.totalQty)}
                          </text>
                        )}

                        <text
                          x={x0 + uSlotW / 2}
                          y={uVh - 12}
                          textAnchor="middle"
                          fill={isSel || isHov ? '#F3DC99' : b.isOutOfPeriod ? '#64748B' : '#CBD5E1'}
                          fontSize={uCount > 14 ? '8.5' : '10'}
                        >
                          {b.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
          </div>

          {/* Sisi Kanan: Top Part Paling Sering Keluar (Referensi Backup Stock) */}
          <div className="xl:col-span-4 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Part Terbanyak Keluar (Backup Stock)
              </p>
              {selectedUsageBucketKey && (
                <button
                  type="button"
                  onClick={() => setSelectedUsageBucketKey(null)}
                  className="text-[10px] text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>

            {usageAnalytics.topParts.length === 0 ? (
              <div className="rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Belum ada pengambilan part pada interval waktu terpilih.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[268px] overflow-y-auto pr-1">
                {usageAnalytics.topParts.map((part, idx) => {
                  const maxQty = usageAnalytics.topParts[0]?.totalQty || 1;
                  const pct = Math.max(8, Math.round((part.totalQty / maxQty) * 100));
                  const lowNow = part.currentStock <= 0 || (part.minStock > 0 && part.currentStock <= part.minStock);
                  return (
                    <div
                      key={part.id}
                      className="rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-2.5 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate text-[#0f172a] dark:text-[#f8fafc] font-medium">
                          <span className="font-mono text-slate-500 dark:text-slate-400 mr-1">{idx + 1}.</span>
                          {part.partName}
                        </span>
                        <span className="font-mono font-semibold text-amber-800 dark:text-amber-300 shrink-0 tabular-nums">
                          {formatQty(part.totalQty)} {part.unit}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-100/80 dark:bg-white/[0.05] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${part.isConsumable ? 'bg-yellow-500' : 'bg-green-500'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-[#475569] dark:text-slate-400 tabular-nums">
                        <span>
                          {part.freq}× keluar · {part.isConsumable ? 'Consumable' : 'Sparepart'}
                        </span>
                        <span className={lowNow ? 'text-red-700 dark:text-red-300 font-semibold' : 'text-slate-500 dark:text-slate-400'}>
                          Sisa: {formatQty(part.currentStock)} {part.unit}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
