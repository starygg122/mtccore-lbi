import React, { useMemo, useState } from 'react';
import {
  useMonitoringTelemetryHistory,
  type MonitoringSnapshotRow,
  type MonitoringSourceType,
  type MonitoringStatusIsian,
  type TelemetryHistoryPoint,
} from '../../hooks/useMonitoringQueries';
import { formatWibDate, getSyncedServerNowMs } from '../../hooks/useServerTime';
import { computeInclusiveIntervalDays } from '../../utils/energyFormulaEngine';
import {
  isValidIsoDate,
  resolveTelemetryDateRange,
  subtractMonthsIso,
  TELEMETRY_INTERVAL_OPTIONS,
  type TelemetryIntervalKey,
} from '../../utils/telemetryDateRange';
import {
  InteractiveAreaLineChart,
  type AreaSeriesPoint,
} from '../../components/charts/TelemetryCharts';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { DateNavigator } from '../../components/ui/DateNavigator';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { SkeletonCard } from '../../components/ui/SkeletonShimmer';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { PrintHeader, triggerAutoLightPrint } from '../../components/ui/PrintHeader';
import {
  copyWhatsAppSummary,
  formatMonitoringPointWhatsApp,
} from '../../utils/whatsappFormatter';
import { PmSortableTh } from '../../components/maintenance/PmSortableHeader';
import {
  applySortDirection,
  naturalCompare,
  toggleSortState,
  type SortDirection,
  type TableSortState,
} from '../../utils/pmNaturalSort';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { DashboardEnergyEmsView } from './DashboardEnergyEmsView';
import {
  MonitoringAddDetailModal,
  MonitoringEditDetailModal,
  type MonitoringEditTarget,
} from './MonitoringEditDetailModal';

type StatusFilterKey = 'all' | MonitoringStatusIsian;

const SHORT_MONTHS_ID = [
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
];

interface ChartBucketDatum {
  xLabel: string;
  value: number | null;
  status: MonitoringStatusIsian;
  count: number;
  minVal: number | null;
  maxVal: number | null;
  unit: string;
  sample: TelemetryHistoryPoint;
  deltaFromPrev: number | null;
}

interface LiveItemTile {
  item: MonitoringSnapshotRow;
  value: number | null;
  valueText: string | null;
  status: MonitoringStatusIsian | null;
  logDate: string | null;
  shift: number | null;
  submittedBy: string | null;
  catatan: string;
  photoUrl: string | null;
  isOff: boolean;
}

interface HistoryBatchGroup {
  key: string;
  logId: string;
  logDate: string;
  shift: number;
  submittedBy: string;
  submittedAt: string;
  sourceType: MonitoringSourceType;
  rows: TelemetryHistoryPoint[];
  bahaya: number;
  waspada: number;
  normal: number;
  off: number;
}

function formatShortDate(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return ym;
  return `${SHORT_MONTHS_ID[m - 1]} ${String(y).slice(-2)}`;
}

function formatWibTimeFromIso(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  });
}

function statusToTone(st: MonitoringStatusIsian | null | undefined): 'kritis' | 'waspada' | 'normal' | 'neutral' {
  if (st === 'Bahaya') return 'kritis';
  if (st === 'Waspada') return 'waspada';
  if (st === 'Normal') return 'normal';
  return 'neutral';
}

function statusDotClass(st: MonitoringStatusIsian | null | undefined, valueText?: string | null): string {
  if (st === 'Bahaya') return 'bg-red-400';
  if (st === 'Waspada') return 'bg-amber-400';
  if (st === 'OFF') return 'bg-[#71717A]';
  if (valueText === 'Kosong') return 'bg-[#52525B]';
  if (st === 'Normal') return 'bg-emerald-400';
  return 'bg-slate-400 dark:bg-[#3F3F46]';
}

function formatMeasurement(
  value: number | null,
  valueText: string | null,
  isOff: boolean,
  unit: string
): string {
  if (isOff) return 'OFF';
  if (value !== null && Number.isFinite(value)) {
    const formatted = value.toLocaleString('id-ID', { maximumFractionDigits: 3 });
    return unit ? `${formatted} ${unit}` : formatted;
  }
  if (valueText) return valueText;
  return '—';
}

function displayStatusLabel(status: MonitoringStatusIsian | null, valueText?: string | null): string {
  if (!status) return 'Belum diisi';
  if (status === 'Bahaya' && valueText && /rusak/i.test(valueText)) return 'Rusak';
  if (status === 'Normal' && valueText === 'Kosong') return 'Kosong';
  return status;
}

export const DashboardSuhuEnergyView: React.FC<{
  snapshots: MonitoringSnapshotRow[];
}> = ({ snapshots }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const canEditHistory = isAdminOrSuper(currentUser?.role);
  const [todayWib] = useState(() => formatWibDate(getSyncedServerNowMs()));

  const [category, setCategory] = useState<'suhu' | 'energi'>('suhu');
  const [statusFilter, setStatusFilter] = useState<StatusFilterKey>('all');
  const [intervalKey, setIntervalKey] = useState<TelemetryIntervalKey>('1m');
  const [selectedDate, setSelectedDate] = useState<string>(todayWib);
  const [customStart, setCustomStart] = useState<string>(() => subtractMonthsIso(todayWib, 1));
  const [customEnd, setCustomEnd] = useState<string>(todayWib);
  const [itemSearch, setItemSearch] = useState('');
  const [selectedItemId, setSelectedItemId] = useState<string>('');
  const [selectedPointIdx, setSelectedPointIdx] = useState<number | null>(null);
  const [selectedHistoryKey, setSelectedHistoryKey] = useState<string | null>(null);
  const [photoPreviewPoint, setPhotoPreviewPoint] = useState<TelemetryHistoryPoint | null>(null);
  const [editTarget, setEditTarget] = useState<MonitoringEditTarget | null>(null);
  const [addSuhuModalOpen, setAddSuhuModalOpen] = useState(false);

  const tipeInputByItemId = useMemo(() => {
    const map = new Map<string, MonitoringSnapshotRow['tipe_input']>();
    for (const s of snapshots) {
      map.set(s.item_id, s.tipe_input);
    }
    return map;
  }, [snapshots]);

  // Rentang tanggal terpusat berdasarkan selectedDate sebagai titik akhir (endDate)
  const { startDate, endDate, rangeLabel } = useMemo(
    () =>
      resolveTelemetryDateRange({
        intervalKey,
        selectedDate,
        customStart,
        customEnd,
      }),
    [intervalKey, selectedDate, customStart, customEnd]
  );

  const inclusiveDays = useMemo(
    () => computeInclusiveIntervalDays(startDate, endDate),
    [startDate, endDate]
  );

  // Daftar titik master Suhu
  const categoryItems = useMemo(() => {
    return snapshots.filter((s) => s.category === 'suhu');
  }, [snapshots]);

  // Ambil seluruh histori Suhu pada rentang aktif
  const {
    data: allCategoryTelemetry = [],
    isLoading: loadingAllTelemetry,
    error: allTelemetryError,
  } = useMonitoringTelemetryHistory({
    startDate,
    endDate,
    category: 'suhu',
    itemId: null,
    enabled: category === 'suhu',
  });

  const subCategoryTelemetry = useMemo(
    () =>
      allCategoryTelemetry.filter(
        (pt) => pt.log_date >= startDate && pt.log_date <= endDate
      ),
    [allCategoryTelemetry, startDate, endDate]
  );

  // Bangun peta data TERAKHIR dalam rentang [startDate, endDate] per item (tanpa bocor snapshot di luar rentang)
  const liveTiles = useMemo<LiveItemTile[]>(() => {
    const latestFromHistory = new Map<string, TelemetryHistoryPoint>();
    for (const pt of subCategoryTelemetry) {
      const prev = latestFromHistory.get(pt.item_id);
      if (
        !prev ||
        pt.log_date > prev.log_date ||
        (pt.log_date === prev.log_date && pt.shift > prev.shift) ||
        (pt.log_date === prev.log_date &&
          pt.shift === prev.shift &&
          pt.submitted_at >= prev.submitted_at)
      ) {
        latestFromHistory.set(pt.item_id, pt);
      }
    }

    return categoryItems.map((snap) => {
      const hist = latestFromHistory.get(snap.item_id);
      if (hist) {
        return {
          item: snap,
          value: hist.value,
          valueText: hist.value_text,
          status: hist.status_isian,
          logDate: hist.log_date,
          shift: hist.shift,
          submittedBy: hist.submitted_by,
          catatan: hist.catatan,
          photoUrl: hist.photo_url,
          isOff: hist.is_off || hist.status_isian === 'OFF',
        };
      }

      return {
        item: snap,
        value: null,
        valueText: null,
        status: null,
        logDate: null,
        shift: null,
        submittedBy: null,
        catatan: '',
        photoUrl: null,
        isOff: false,
      };
    });
  }, [categoryItems, subCategoryTelemetry]);

  // Ringkasan status aktual per item dari shift terakhir (dipakai sebagai counter inline pada filter status)
  const statusCounts = useMemo(() => {
    let bahaya = 0;
    let waspada = 0;
    let normal = 0;
    let off = 0;
    let latestDate: string | null = null;
    let latestShift: number | null = null;

    for (const tile of liveTiles) {
      if (tile.status === 'Bahaya') bahaya += 1;
      else if (tile.status === 'Waspada') waspada += 1;
      else if (tile.status === 'Normal') normal += 1;
      else if (tile.status === 'OFF') off += 1;

      if (
        tile.logDate &&
        (!latestDate ||
          tile.logDate > latestDate ||
          (tile.logDate === latestDate && (tile.shift ?? 0) > (latestShift ?? 0)))
      ) {
        latestDate = tile.logDate;
        latestShift = tile.shift;
      }
    }

    return {
      bahaya,
      waspada,
      normal,
      off,
      total: liveTiles.length,
      latestDate,
      latestShift,
    };
  }, [liveTiles]);

  // Filter grid box & dropdown berdasarkan pencarian + filter status
  const filteredTiles = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return liveTiles.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (q) {
        const hay = `${t.item.name} ${t.item.code} ${t.item.group_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [liveTiles, statusFilter, itemSearch]);

  // Titik aktif terpilih untuk kurva (prioritas item terpilih -> item pertama dengan angka -> item pertama)
  const activeTile = useMemo<LiveItemTile | null>(() => {
    const explicit = liveTiles.find((t) => t.item.item_id === selectedItemId);
    if (explicit) return explicit;
    const withNum = filteredTiles.find((t) => t.value !== null);
    if (withNum) return withNum;
    const anyWithStatus = filteredTiles.find((t) => t.status !== null);
    return anyWithStatus ?? filteredTiles[0] ?? liveTiles[0] ?? null;
  }, [liveTiles, filteredTiles, selectedItemId]);

  const activeItem = activeTile?.item ?? null;

  // Untuk rentang panjang (3m/6m/1y/Custom > 35 hari), lakukan query spesifik 1 item agar kurva tidak terpotong limit baris
  const needDedicatedItemQuery =
    intervalKey === '3m' ||
    intervalKey === '6m' ||
    intervalKey === '1y' ||
    (intervalKey === 'custom' && inclusiveDays > 35);
  const { data: dedicatedItemTelemetry = [], isLoading: loadingDedicatedItem } =
    useMonitoringTelemetryHistory({
      startDate,
      endDate,
      category,
      itemId: activeItem?.item_id || null,
      enabled: category === 'suhu' && needDedicatedItemQuery && Boolean(activeItem?.item_id),
    });

  const itemHistoryRows = useMemo(() => {
    if (!activeItem) return [];
    const source = needDedicatedItemQuery
      ? dedicatedItemTelemetry.filter(
          (pt) => pt.log_date >= startDate && pt.log_date <= endDate
        )
      : subCategoryTelemetry.filter((pt) => pt.item_id === activeItem.item_id);
    if (statusFilter === 'all') return source;
    return source.filter((pt) => pt.status_isian === statusFilter);
  }, [
    activeItem,
    needDedicatedItemQuery,
    dedicatedItemTelemetry,
    subCategoryTelemetry,
    statusFilter,
    startDate,
    endDate,
  ]);

  const loadingCurve = needDedicatedItemQuery ? loadingDedicatedItem : loadingAllTelemetry;

  // Ringkasan statistik periode item aktif (Rata-rata, Min-Max aktual, & Pelanggaran batas)
  const itemPeriodStats = useMemo(() => {
    let min: number | null = null;
    let max: number | null = null;
    let sum = 0;
    let countNum = 0;
    let violations = 0;

    for (const pt of itemHistoryRows) {
      if (pt.status_isian === 'Bahaya' || pt.status_isian === 'Waspada' || pt.is_out_of_range) {
        violations += 1;
      }
      if (!pt.is_off && pt.status_isian !== 'OFF' && pt.value !== null && Number.isFinite(pt.value)) {
        const v = pt.value;
        min = min === null ? v : Math.min(min, v);
        max = max === null ? v : Math.max(max, v);
        sum += v;
        countNum += 1;
      }
    }

    return {
      min,
      max,
      avg: countNum > 0 ? sum / countNum : null,
      violations,
      totalSamples: itemHistoryRows.length,
    };
  }, [itemHistoryRows]);

  const curveGranularity: 'shift' | 'day' | 'month' =
    intervalKey === 'day' ||
    intervalKey === '1w' ||
    intervalKey === '1m' ||
    (intervalKey === 'custom' && inclusiveDays <= 35)
      ? 'shift'
      : intervalKey === '3m' || (intervalKey === 'custom' && inclusiveDays <= 120)
      ? 'day'
      : 'month';

  const chartBuckets = useMemo<ChartBucketDatum[]>(() => {
    if (itemHistoryRows.length === 0) return [];

    if (curveGranularity === 'shift') {
      return itemHistoryRows.map((pt, idx) => {
        const prev = idx > 0 ? itemHistoryRows[idx - 1] : null;
        const delta =
          pt.value !== null && prev && prev.value !== null ? pt.value - prev.value : null;
        return {
          xLabel:
            intervalKey === 'day'
              ? `Shift ${pt.shift}`
              : `${formatShortDate(pt.log_date)} S${pt.shift}`,
          value: pt.value,
          status: pt.status_isian,
          count: 1,
          minVal: pt.min_val,
          maxVal: pt.max_val,
          unit: pt.unit,
          sample: pt,
          deltaFromPrev: delta,
        };
      });
    }

    const groups = new Map<string, TelemetryHistoryPoint[]>();
    for (const pt of itemHistoryRows) {
      const key = curveGranularity === 'day' ? pt.log_date : pt.log_date.slice(0, 7);
      const arr = groups.get(key) || [];
      arr.push(pt);
      groups.set(key, arr);
    }

    const entries = Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    const result: ChartBucketDatum[] = [];

    entries.forEach(([key, list], idx) => {
      const nums = list
        .map((x) => x.value)
        .filter((v): v is number => v !== null && Number.isFinite(v));
      const latestSample = list[list.length - 1];
      const aggVal =
        nums.length === 0
          ? null
          : latestSample.kumulatif
          ? Math.max(...nums)
          : nums.reduce((a, b) => a + b, 0) / nums.length;

      const worstStatus: MonitoringStatusIsian = list.some((x) => x.status_isian === 'Bahaya')
        ? 'Bahaya'
        : list.some((x) => x.status_isian === 'Waspada')
        ? 'Waspada'
        : list.some((x) => x.status_isian === 'Normal')
        ? 'Normal'
        : 'OFF';

      const prevBucket = idx > 0 ? result[idx - 1] : null;
      const delta =
        aggVal !== null && prevBucket && prevBucket.value !== null ? aggVal - prevBucket.value : null;

      result.push({
        xLabel: curveGranularity === 'day' ? formatShortDate(key) : formatMonthLabel(key),
        value: aggVal !== null ? Number(aggVal.toFixed(2)) : null,
        status: worstStatus,
        count: list.length,
        minVal: latestSample.min_val,
        maxVal: latestSample.max_val,
        unit: latestSample.unit,
        sample: latestSample,
        deltaFromPrev: delta !== null ? Number(delta.toFixed(2)) : null,
      });
    });

    return result;
  }, [itemHistoryRows, curveGranularity, intervalKey]);

  const activePointIdx = useMemo(() => {
    if (chartBuckets.length === 0) return null;
    if (selectedPointIdx !== null && selectedPointIdx < chartBuckets.length) return selectedPointIdx;
    return chartBuckets.length - 1;
  }, [chartBuckets.length, selectedPointIdx]);

  const inspectedDatum = activePointIdx !== null ? chartBuckets[activePointIdx] ?? null : null;

  // Kelompokkan History berdasarkan Tanggal & Shift (Kiri: Daftar Tanggal, Kanan: Rincian Detail)
  const historyBatches = useMemo<HistoryBatchGroup[]>(() => {
    const map = new Map<string, HistoryBatchGroup>();

    for (const pt of subCategoryTelemetry) {
      if (statusFilter !== 'all' && pt.status_isian !== statusFilter) continue;
      const key = `${pt.log_date}__S${pt.shift}`;
      let grp = map.get(key);
      if (!grp) {
        grp = {
          key,
          logId: pt.log_id,
          logDate: pt.log_date,
          shift: pt.shift,
          submittedBy: pt.submitted_by,
          submittedAt: pt.submitted_at,
          sourceType: pt.source_type,
          rows: [],
          bahaya: 0,
          waspada: 0,
          normal: 0,
          off: 0,
        };
        map.set(key, grp);
      }
      grp.rows.push(pt);
      if (pt.status_isian === 'Bahaya') grp.bahaya += 1;
      else if (pt.status_isian === 'Waspada') grp.waspada += 1;
      else if (pt.status_isian === 'OFF') grp.off += 1;
      else grp.normal += 1;
    }

    return Array.from(map.values())
      .map((g) => ({
        ...g,
        rows: [...g.rows].sort((a, b) => a.sort_order - b.sort_order),
      }))
      .sort((a, b) => {
        if (a.logDate !== b.logDate) return b.logDate.localeCompare(a.logDate);
        return b.shift - a.shift;
      });
  }, [subCategoryTelemetry, statusFilter]);

  const activeHistoryBatch = useMemo(() => {
    if (historyBatches.length === 0) return null;
    if (selectedHistoryKey) {
      const found = historyBatches.find((b) => b.key === selectedHistoryKey);
      if (found) return found;
    }
    return historyBatches[0];
  }, [historyBatches, selectedHistoryKey]);

  const [detailSearch, setDetailSearch] = useState('');
  const [detailSort, setDetailSort] = useState<
    TableSortState<'item' | 'value' | 'limits' | 'status' | 'note'> | null
  >(null);

  const handleDetailSort = (
    key: 'item' | 'value' | 'limits' | 'status' | 'note',
    dir?: SortDirection
  ) => {
    setDetailSort((prev) => toggleSortState(prev, key, dir));
  };

  const sortedHistoryRows = useMemo(() => {
    const rows = activeHistoryBatch?.rows || [];
    const q = detailSearch.trim().toLowerCase();
    const filtered = q
      ? rows.filter(
          (r) =>
            r.item_name.toLowerCase().includes(q) ||
            (r.item_code || '').toLowerCase().includes(q) ||
            (r.group_name || '').toLowerCase().includes(q) ||
            (r.status_isian || '').toLowerCase().includes(q) ||
            (r.catatan || '').toLowerCase().includes(q)
        )
      : rows;
    if (!detailSort) return filtered;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (detailSort.key === 'item') {
        cmp = naturalCompare(a.item_name, b.item_name);
      } else if (detailSort.key === 'value') {
        cmp = naturalCompare(
          a.is_off ? -999999 : a.value ?? a.value_text ?? '',
          b.is_off ? -999999 : b.value ?? b.value_text ?? ''
        );
      } else if (detailSort.key === 'limits') {
        cmp = naturalCompare(a.min_val ?? a.max_val ?? '', b.min_val ?? b.max_val ?? '');
      } else if (detailSort.key === 'status') {
        cmp = naturalCompare(a.status_isian || '', b.status_isian || '');
      } else if (detailSort.key === 'note') {
        cmp = naturalCompare(a.catatan || '', b.catatan || '');
      }
      return applySortDirection(cmp, detailSort.dir);
    });
  }, [activeHistoryBatch, detailSearch, detailSort]);

  // Deteksi adaptif kolom detail History agar tidak ada kolom kosong ("—")
  const detailHasLimits = useMemo(
    () =>
      Boolean(
        activeHistoryBatch?.rows.some((r) => r.min_val !== null && r.max_val !== null)
      ),
    [activeHistoryBatch]
  );

  const detailHasNotesOrPhotos = useMemo(
    () =>
      Boolean(
        activeHistoryBatch?.rows.some((r) => Boolean(r.catatan?.trim()) || Boolean(r.photo_url))
      ),
    [activeHistoryBatch]
  );

  const areaSeriesPoints: AreaSeriesPoint[] = useMemo(
    () =>
      chartBuckets.map((b) => ({
        xLabel: b.xLabel,
        value: b.value,
        status: b.status,
      })),
    [chartBuckets]
  );

  const hasNumericCurvePoints = useMemo(
    () => areaSeriesPoints.some((p) => p.value !== null && Number.isFinite(p.value)),
    [areaSeriesPoints]
  );

  const activeUnit = activeItem?.unit || '°C';
  const seriesColor = '#10B981';

  // Delegasikan tab Energi ke SCADA/EMS Industrial Energy View (Overview | Air | Gas | Listrik + Cost Rp + Custom Rumus)
  if (category === 'energi') {
    return (
      <DashboardEnergyEmsView
        snapshots={snapshots}
        todayWib={todayWib}
        selectedDate={selectedDate}
        onSelectedDateChange={(d) => setSelectedDate(isValidIsoDate(d) ? d : todayWib)}
        intervalKey={intervalKey}
        onIntervalKeyChange={(iv) => setIntervalKey(iv)}
        customStart={customStart}
        onCustomStartChange={(d) => setCustomStart(isValidIsoDate(d) ? d : customStart)}
        customEnd={customEnd}
        onCustomEndChange={(d) => setCustomEnd(isValidIsoDate(d) ? d : customEnd)}
        startDate={startDate}
        endDate={endDate}
        rangeLabel={rangeLabel}
        onSwitchToSuhu={() => {
          setCategory('suhu');
          setSelectedItemId('');
          setSelectedPointIdx(null);
          setSelectedHistoryKey(null);
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <PrintHeader
        title="Dashboard Monitoring Suhu & Energi (Suhu)"
        formNo="FR.MTC.EMS"
        filterInfo={`Periode: ${rangeLabel} · Titik: ${activeItem?.name || 'Semua'} · Status: ${statusFilter === 'all' ? 'Semua' : statusFilter}`}
      />
      {/* TOP FILTER BAR TERPADU (KATEGORI + RENTANG + STATUS COUNTER INLINE + SELECTOR) */}
      <div className="print:hidden bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-2.5 shadow-[var(--shadow-luxury-card)]">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-1 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60">
              {(['suhu', 'energi'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCategory(cat);
                    setSelectedItemId('');
                    setSelectedPointIdx(null);
                    setSelectedHistoryKey(null);
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors flex items-center gap-1.5 ${
                    category === cat
                      ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                      : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] border border-transparent'
                  }`}
                >
                  <FlaticonIcon
                    name={cat === 'suhu' ? 'thermometer-half' : 'pulse'}
                    variant={category === cat ? 'sr' : 'rr'}
                    size="xs"
                  />
                  {cat === 'suhu' ? 'Suhu' : 'Energi'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {TELEMETRY_INTERVAL_OPTIONS.map((tr) => (
              <button
                key={tr.key}
                type="button"
                onClick={() => {
                  setIntervalKey(tr.key);
                  setSelectedPointIdx(null);
                  setSelectedHistoryKey(null);
                }}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-medium border cursor-pointer transition-colors ${
                  intervalKey === tr.key
                    ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                    : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                {tr.label}
              </button>
            ))}
            {intervalKey === 'custom' ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <DateNavigator
                  value={customStart}
                  onChange={(next) => {
                    if (isValidIsoDate(next)) setCustomStart(next);
                    setSelectedPointIdx(null);
                    setSelectedHistoryKey(null);
                  }}
                  ariaLabel="Tanggal mulai suhu"
                />
                <span className="text-[10px] text-slate-500 dark:text-slate-400">s/d</span>
                <DateNavigator
                  value={customEnd}
                  onChange={(next) => {
                    if (isValidIsoDate(next)) setCustomEnd(next);
                    setSelectedPointIdx(null);
                    setSelectedHistoryKey(null);
                  }}
                  ariaLabel="Tanggal akhir suhu"
                />
              </div>
            ) : (
              <DateNavigator
                value={selectedDate}
                onChange={(next) => {
                  setSelectedDate(isValidIsoDate(next) ? next : todayWib);
                  setSelectedPointIdx(null);
                  setSelectedHistoryKey(null);
                }}
                ariaLabel="Pilih tanggal akhir monitoring suhu"
              />
            )}
            <button
              type="button"
              onClick={() => triggerAutoLightPrint()}
              title="Cetak / Export PDF"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-amber-500/60 hover:text-amber-800 dark:hover:text-amber-300 cursor-pointer transition-colors"
            >
              <FlaticonIcon name="print" size="xs" />
              <span>Cetak / PDF</span>
            </button>
          </div>
        </div>

        {/* Baris 2: Filter Status dengan Live Counter + Search & Dropdown */}
        <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
            {(
              [
                { id: 'all', label: 'Semua', count: statusCounts.total, dot: 'bg-[#f59e0b]' },
                { id: 'Bahaya', label: 'Bahaya', count: statusCounts.bahaya, dot: 'bg-red-400' },
                { id: 'Waspada', label: 'Waspada', count: statusCounts.waspada, dot: 'bg-amber-400' },
                { id: 'Normal', label: 'Normal', count: statusCounts.normal, dot: 'bg-emerald-400' },
                { id: 'OFF', label: 'OFF', count: statusCounts.off, dot: 'bg-[#71717A]' },
              ] as Array<{ id: StatusFilterKey; label: string; count: number; dot: string }>
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  setStatusFilter(st.id);
                  setSelectedPointIdx(null);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium border cursor-pointer transition-colors ${
                  statusFilter === st.id
                    ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-[#0f172a] dark:text-[#f8fafc]'
                    : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                <span>{st.label}</span>
                <span className="font-mono text-[10px] text-slate-700 dark:text-slate-200 bg-slate-100/80 dark:bg-white/[0.05] px-1.5 py-0.2 rounded">
                  {st.count}
                </span>
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 lg:min-w-[400px]">
            <div className="relative sm:w-44">
              <FlaticonIcon
                name="search"
                size="xs"
                className="text-slate-500 dark:text-slate-400 absolute left-2.5 top-2.5 pointer-events-none"
              />
              <input
                type="text"
                value={itemSearch}
                onChange={(e) => setItemSearch(e.target.value)}
                placeholder="Cari ruangan / titik"
                className="luxury-input w-full pl-8 pr-2.5 py-1.5 rounded-lg text-xs"
              />
            </div>
            <SearchableSelect
              value={activeItem?.item_id || ''}
              onChange={(val) => {
                setSelectedItemId(val);
                setSelectedPointIdx(null);
              }}
              aria-label="Pilih ruangan atau titik pengecekan"
              className="luxury-input flex-1 px-3 py-1.5 rounded-lg text-xs font-medium text-[#0f172a] dark:text-[#f8fafc]"
            >
              {filteredTiles.length === 0 ? (
                <option value="">Tidak ada titik ditemukan</option>
              ) : (
                filteredTiles.map((t) => (
                  <option key={t.item.item_id} value={t.item.item_id}>
                    {t.item.name} ({t.item.code}){t.item.unit ? ` · ${t.item.unit}` : ''}
                  </option>
                ))
              )}
            </SearchableSelect>
          </div>
        </div>
      </div>

      {/* Peringatan Error Query (Anti-Silent-Failure) */}
      {allTelemetryError && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/35 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
          <span>
            Gagal memuat histori telemetri:{' '}
            {allTelemetryError instanceof Error ? allTelemetryError.message : 'Kesalahan jaringan'}
          </span>
        </div>
      )}

      {/* KURVA TELEMETRI INTERAKTIF + PANEL DETAIL TITIK TERPILIH */}
      {loadingCurve ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5">
          <div className="xl:col-span-8">
            <SkeletonCard lines={5} />
          </div>
          <div className="xl:col-span-4">
            <SkeletonCard lines={5} />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5">
          {/* Grafik Area/Line Utama */}
          <div className="xl:col-span-8 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                  Kurva Suhu: {activeItem?.name || 'Pilih Ruangan'}
                </p>
                <p className="text-[11px] text-[#475569] dark:text-slate-400 tabular-nums mt-0.5">
                  Kode {activeItem?.code || '-'} · Periode {rangeLabel} · Klik titik pada kurva atau kotak di bawah untuk inspeksi detail.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {itemPeriodStats.avg !== null && (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[11px] font-mono text-amber-800 dark:text-amber-300 tabular-nums">
                    Avg {itemPeriodStats.avg.toLocaleString('id-ID', { maximumFractionDigits: 1 })} {activeUnit}
                    {itemPeriodStats.min !== null && itemPeriodStats.max !== null
                      ? ` (${itemPeriodStats.min}..${itemPeriodStats.max})`
                      : ''}
                  </span>
                )}
                {itemPeriodStats.totalSamples > 0 && (
                  <span
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono tabular-nums ${
                      itemPeriodStats.violations > 0
                        ? 'bg-red-50 dark:bg-red-500/15 border-red-500/35 text-red-700 dark:text-red-300'
                        : 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {itemPeriodStats.violations} pelanggaran batas
                  </span>
                )}
                {activeItem && activeItem.min_val !== null && activeItem.max_val !== null && (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[11px] font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                    Batas: {activeItem.min_val} – {activeItem.max_val} {activeUnit}
                  </span>
                )}
              </div>
            </div>

            <InteractiveAreaLineChart
              series={[
                {
                  key: 'primary',
                  label: activeItem?.name || 'Pengukuran',
                  color: seriesColor,
                  unit: activeUnit,
                  points: hasNumericCurvePoints ? areaSeriesPoints : [],
                },
              ]}
              unit={activeUnit}
              height={250}
              minThreshold={activeItem?.min_val ?? null}
              maxThreshold={activeItem?.max_val ?? null}
              selectedIndex={activePointIdx}
              onSelectIndex={(idx) => setSelectedPointIdx(idx)}
              emptyMessage={
                activeTile?.status
                  ? `Status terakhir "${activeItem?.name}" tercatat ${displayStatusLabel(
                      activeTile.status,
                      activeTile.valueText
                    )} pada ${activeTile.logDate} Shift ${activeTile.shift}.`
                  : `Belum ada catatan pengukuran untuk "${activeItem?.name || 'titik ini'}" pada rentang ${rangeLabel}.`
              }
            />
          </div>

          {/* Panel Detail Titik Kurva Terpilih */}
          <div className="xl:col-span-4 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 flex flex-col justify-between gap-3">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Detail Titik Terpilih</p>
                <div className="flex items-center gap-1.5">
                  {inspectedDatum && (
                    <button
                      type="button"
                      onClick={() =>
                        void copyWhatsAppSummary(
                          formatMonitoringPointWhatsApp({
                            logId: inspectedDatum.sample.log_id,
                            itemName: inspectedDatum.sample.item_name,
                            groupName: inspectedDatum.sample.group_name,
                            valueLabel: formatMeasurement(
                              inspectedDatum.value,
                              inspectedDatum.sample.value_text,
                              inspectedDatum.status === 'OFF',
                              inspectedDatum.unit
                            ),
                            statusLabel: displayStatusLabel(
                              inspectedDatum.status,
                              inspectedDatum.sample.value_text
                            ),
                            catatan: inspectedDatum.sample.catatan,
                            picName: inspectedDatum.sample.submitted_by,
                            logDate: inspectedDatum.sample.log_date,
                            shift: inspectedDatum.sample.shift,
                          })
                        )
                      }
                      title="Salin ringkasan titik ini untuk WhatsApp"
                      className="print:hidden inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold cursor-pointer transition-colors"
                    >
                      <FlaticonIcon name="share" size="xs" />
                      <span>Copy WA</span>
                    </button>
                  )}
                  {(inspectedDatum || activeTile?.status) && (
                    <StatusBadge
                      tone={statusToTone(inspectedDatum?.status ?? activeTile?.status)}
                      label={displayStatusLabel(
                        inspectedDatum?.status ?? activeTile?.status ?? null,
                        inspectedDatum?.sample.value_text ?? activeTile?.valueText
                      )}
                    />
                  )}
                </div>
              </div>

              {inspectedDatum ? (
                <>
                  <div className="p-3 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60">
                    <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate">
                      {inspectedDatum.sample.item_name}
                    </p>
                    <p className="text-2xl font-semibold tabular-nums text-[#0f172a] dark:text-[#f8fafc] mt-0.5">
                      {formatMeasurement(
                        inspectedDatum.value,
                        inspectedDatum.sample.value_text,
                        inspectedDatum.status === 'OFF',
                        inspectedDatum.unit
                      )}
                    </p>
                    {inspectedDatum.deltaFromPrev !== null && (
                      <p className="text-[11px] font-mono text-amber-700 dark:text-amber-300 mt-1 tabular-nums">
                        Selisih vs sebelumnya:{' '}
                        {inspectedDatum.deltaFromPrev >= 0 ? '+' : ''}
                        {inspectedDatum.deltaFromPrev.toLocaleString('id-ID', {
                          maximumFractionDigits: 2,
                        })}{' '}
                        {inspectedDatum.unit}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2 py-1 border-b border-slate-200 dark:border-slate-700/60">
                      <span className="text-[#475569] dark:text-slate-400">Waktu / Shift</span>
                      <span className="font-mono text-[#0f172a] dark:text-[#f8fafc] tabular-nums">
                        {inspectedDatum.sample.log_date} · Shift {inspectedDatum.sample.shift}
                      </span>
                    </div>
                    {inspectedDatum.minVal !== null && inspectedDatum.maxVal !== null && (
                      <div className="flex items-center justify-between gap-2 py-1 border-b border-slate-200 dark:border-slate-700/60">
                        <span className="text-[#475569] dark:text-slate-400">Batas Min – Max</span>
                        <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                          {inspectedDatum.minVal} – {inspectedDatum.maxVal} {inspectedDatum.unit}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 py-1 border-b border-slate-200 dark:border-slate-700/60">
                      <span className="text-[#475569] dark:text-slate-400">Petugas</span>
                      <span className="font-medium text-[#0f172a] dark:text-[#f8fafc] truncate">
                        {inspectedDatum.sample.submitted_by}
                      </span>
                    </div>
                    {inspectedDatum.sample.catatan && (
                      <div className="pt-1">
                        <p className="text-[11px] text-[#475569] dark:text-slate-400">Catatan</p>
                        <p className="text-xs text-slate-700 dark:text-slate-200 mt-0.5">
                          {inspectedDatum.sample.catatan}
                        </p>
                      </div>
                    )}
                  </div>

                  {inspectedDatum.sample.photo_url ? (
                    <button
                      type="button"
                      onClick={() => setPhotoPreviewPoint(inspectedDatum.sample)}
                      className="group relative w-full h-28 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 bg-slate-50 dark:bg-[#0b1220] cursor-pointer block"
                    >
                      <img
                        src={inspectedDatum.sample.photo_url}
                        alt={`Bukti ${inspectedDatum.sample.item_name}`}
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-slate-900/80 text-[10px] font-medium text-amber-200 inline-flex items-center gap-1">
                        <FlaticonIcon name="eye" size="xs" /> Perbesar
                      </span>
                    </button>
                  ) : (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                      Tanpa lampiran foto pada catatan ini.
                    </p>
                  )}
                </>
              ) : (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Pilih titik pada grid kotak di bawah atau perluas rentang waktu untuk melihat detail pengukuran.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* GRID BOX KOMPAK SEMUA ITEM — DATA TERUPDATE SHIFT TERAKHIR (SUHU & ENERGI) */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3 shadow-[var(--shadow-luxury-card)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
              Semua Titik Suhu · Update Terakhir ({rangeLabel})
            </p>
            {statusCounts.latestDate && (
              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[10px] font-mono tabular-nums text-slate-700 dark:text-slate-300">
                {statusCounts.latestDate} · Shift {statusCounts.latestShift ?? '-'}
              </span>
            )}
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {filteredTiles.length} dari {liveTiles.length} titik · Klik kotak untuk tampilkan kurva
          </span>
        </div>

        {filteredTiles.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            Tidak ada titik yang cocok dengan filter status/pencarian.{' '}
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all');
                setItemSearch('');
              }}
              className="text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
            >
              Reset filter
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-2">
            {filteredTiles.map((tile) => {
              const isSelected = activeItem?.item_id === tile.item.item_id;
              const isAlert = tile.status === 'Bahaya';
              const isWarn = tile.status === 'Waspada';
              const valDisplay = formatMeasurement(
                tile.value,
                tile.valueText,
                tile.isOff,
                tile.item.unit
              );

              return (
                <button
                  key={tile.item.item_id}
                  type="button"
                  onClick={() => {
                    setSelectedItemId(tile.item.item_id);
                    setSelectedPointIdx(null);
                  }}
                  className={`text-left p-2.5 rounded-xl border transition-colors cursor-pointer flex flex-col justify-between gap-1.5 min-w-0 ${
                    isSelected
                      ? 'bg-slate-100 dark:bg-[#1e293b] border-[#D4AF37]/65'
                      : isAlert
                      ? 'bg-red-500/[0.06] border-red-500/30 hover:border-red-400/55'
                      : isWarn
                      ? 'bg-amber-500/[0.06] border-amber-500/30 hover:border-amber-400/55'
                      : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <span
                      title={tile.item.name}
                      className="text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate"
                    >
                      {tile.item.name}
                    </span>
                    <span
                      title={displayStatusLabel(tile.status, tile.valueText)}
                      className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass(
                        tile.status,
                        tile.valueText
                      )}`}
                    />
                  </div>

                  <p
                    className={`text-sm font-semibold font-mono tabular-nums truncate ${
                      isAlert
                        ? 'text-red-700 dark:text-red-300'
                        : isWarn
                        ? 'text-amber-800 dark:text-amber-300'
                        : tile.isOff || tile.valueText === 'Kosong' || tile.value === null
                        ? 'text-[#475569] dark:text-slate-400'
                        : 'text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {valDisplay}
                  </p>

                  <div className="flex items-center justify-between gap-1 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    <span className="truncate">
                      {tile.logDate ? `S${tile.shift ?? '-'} · ${formatShortDate(tile.logDate)}` : 'Belum ada'}
                    </span>
                    <span className="truncate text-right">
                      {tile.item.min_val !== null && tile.item.max_val !== null
                        ? `${tile.item.min_val}..${tile.item.max_val}`
                        : displayStatusLabel(tile.status, tile.valueText)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* RIWAYAT PER TANGGAL (KIRI) + RINCIAN DETAIL SESI TERPILIH (KANAN) — ZERO EMPTY COLUMNS */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-hidden shadow-[var(--shadow-luxury-card)]">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
              Riwayat Monitoring ({historyBatches.length} sesi · {rangeLabel})
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Pilih tanggal &amp; shift di sebelah kiri untuk membuka rincian seluruh titik di sebelah kanan.
            </p>
          </div>
        </div>

        {loadingAllTelemetry ? (
          <div className="p-4">
            <SkeletonCard lines={4} />
          </div>
        ) : historyBatches.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Belum ada riwayat pada rentang {rangeLabel} untuk filter saat ini.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-700/60">
            {/* KIRI: DAFTAR TANGGAL & SHIFT SAJA */}
            <div className="lg:col-span-4 max-h-[380px] overflow-y-auto divide-y divide-slate-200 dark:divide-slate-700/60 bg-slate-50/60 dark:bg-[#0b1220]/60">
              {historyBatches.map((batch) => {
                const isActive = activeHistoryBatch?.key === batch.key;
                const timeStr = formatWibTimeFromIso(batch.submittedAt);

                return (
                  <button
                    key={batch.key}
                    type="button"
                    onClick={() => setSelectedHistoryKey(batch.key)}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer space-y-1.5 ${
                      isActive
                        ? 'bg-slate-100 dark:bg-[#1e293b] border-l-2 border-l-[#D4AF37]'
                        : 'hover:bg-slate-100 dark:hover:bg-white/[0.08] border-l-2 border-l-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc]">
                          {batch.logDate}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                          Shift {batch.shift}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                            batch.sourceType === 'Data Grup WA'
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                              : 'bg-sky-50 dark:bg-sky-500/15 border-sky-500/35 text-sky-700 dark:text-sky-300'
                          }`}
                        >
                          {batch.sourceType}
                        </span>
                      </div>
                      {timeStr && (
                        <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {timeStr} WIB
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] tabular-nums">
                      <span className="text-[#475569] dark:text-slate-400 truncate max-w-[140px]">
                        {batch.submittedBy}
                      </span>
                      <div className="flex items-center gap-1">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100/80 dark:bg-white/[0.05] text-slate-700 dark:text-slate-300">
                          {batch.rows.length} titik
                        </span>
                        {batch.bahaya > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 font-medium">
                            {batch.bahaya} Bahaya
                          </span>
                        )}
                        {batch.waspada > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 font-medium">
                            {batch.waspada} Waspada
                          </span>
                        )}
                        {batch.off > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100/80 dark:bg-white/[0.05] text-[#475569] dark:text-slate-400">
                            {batch.off} OFF
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* KANAN: RINCIAN DETAIL TANGGAL & SHIFT TERPILIH (ADAPTIF TANPA KOLOM KOSONG) */}
            <div className="lg:col-span-8 flex flex-col min-w-0">
              {activeHistoryBatch && (
                <>
                  <div className="px-4 py-2.5 bg-slate-100/60 dark:bg-[#1e293b]/60 border-b border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc] font-mono tabular-nums">
                        {activeHistoryBatch.logDate} · Shift {activeHistoryBatch.shift}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                          activeHistoryBatch.sourceType === 'Data Grup WA'
                            ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                            : 'bg-sky-50 dark:bg-sky-500/15 border-sky-500/35 text-sky-700 dark:text-sky-300'
                        }`}
                      >
                        {activeHistoryBatch.sourceType}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">·</span>
                      <span className="text-[#475569] dark:text-slate-400">{activeHistoryBatch.submittedBy}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={detailSearch}
                        onChange={(e) => setDetailSearch(e.target.value)}
                        placeholder="Filter titik / status..."
                        className="luxury-input px-2.5 py-1 rounded-lg text-[11px] w-40"
                      />
                      <span className="text-[11px] font-mono tabular-nums text-amber-700 dark:text-amber-300">
                        {sortedHistoryRows.length}/{activeHistoryBatch.rows.length} titik tercatat
                      </span>
                      {canEditHistory && (
                        <button
                          type="button"
                          onClick={() => setAddSuhuModalOpen(true)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 hover:bg-amber-100 dark:hover:bg-[#f59e0b]/25 text-[11px] font-semibold text-amber-800 dark:text-amber-300 cursor-pointer transition-colors"
                        >
                          <FlaticonIcon name="plus-small" size="xs" />
                          Tambah Item
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-[335px] overflow-y-auto overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-[#0b1220] border-b border-slate-200 dark:border-slate-700/60 text-[11px] text-[#475569] dark:text-slate-400">
                        <tr>
                          <PmSortableTh
                            label="Titik / Area"
                            sortKey="item"
                            activeSort={detailSort}
                            onSort={handleDetailSort}
                            className="px-3.5 py-2 font-medium"
                          />
                          <PmSortableTh
                            label="Hasil Ukur"
                            sortKey="value"
                            activeSort={detailSort}
                            onSort={handleDetailSort}
                            align="right"
                            className="px-3.5 py-2 font-medium"
                          />
                          {detailHasLimits && (
                            <PmSortableTh
                              label="Batas"
                              sortKey="limits"
                              activeSort={detailSort}
                              onSort={handleDetailSort}
                              align="center"
                              className="px-3.5 py-2 font-medium"
                            />
                          )}
                          <PmSortableTh
                            label="Status"
                            sortKey="status"
                            activeSort={detailSort}
                            onSort={handleDetailSort}
                            align="center"
                            className="px-3.5 py-2 font-medium"
                          />
                          {detailHasNotesOrPhotos && (
                            <PmSortableTh
                              label="Keterangan"
                              sortKey="note"
                              activeSort={detailSort}
                              onSort={handleDetailSort}
                              className="px-3.5 py-2 font-medium"
                            />
                          )}
                          {canEditHistory && (
                            <th className="px-3.5 py-2 font-medium text-right">Aksi</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                        {sortedHistoryRows.map((r) => {
                          const isSelected = activeItem?.item_id === r.item_id;
                          return (
                            <tr
                              key={r.detail_id}
                              onClick={() => {
                                setSelectedItemId(r.item_id);
                                setSelectedPointIdx(null);
                              }}
                              className={`cursor-pointer transition-colors ${
                                isSelected ? 'bg-slate-100 dark:bg-[#1e293b]' : 'hover:bg-slate-50 dark:hover:bg-white/[0.02]'
                              }`}
                            >
                              <td className="px-3.5 py-2">
                                <p className="font-medium text-[#0f172a] dark:text-[#f8fafc] leading-snug">
                                  {r.item_name}
                                </p>
                                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {r.group_name}
                                  {r.unit ? ` · ${r.unit}` : ''}
                                  {' · '}
                                  <span className="font-mono">ID: {r.item_code}</span>
                                </p>
                              </td>

                              <td className="px-3.5 py-2 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-amber-800 dark:text-amber-300">
                                {formatMeasurement(r.value, r.value_text, r.is_off, r.unit)}
                              </td>

                              {detailHasLimits && (
                                <td className="px-3.5 py-2 text-center font-mono text-[11px] tabular-nums whitespace-nowrap text-[#475569] dark:text-slate-400">
                                  {r.min_val !== null && r.max_val !== null
                                    ? `${r.min_val} – ${r.max_val}`
                                    : '—'}
                                </td>
                              )}

                              <td className="px-3.5 py-2 text-center whitespace-nowrap">
                                <StatusBadge
                                  tone={statusToTone(r.status_isian)}
                                  label={displayStatusLabel(r.status_isian, r.value_text)}
                                />
                              </td>

                              {detailHasNotesOrPhotos && (
                                <td className="px-3.5 py-2 text-[11px] text-slate-700 dark:text-slate-300">
                                  <div className="flex items-center gap-2">
                                    {r.catatan && (
                                      <span className="truncate max-w-[160px]" title={r.catatan}>
                                        {r.catatan}
                                      </span>
                                    )}
                                    {r.photo_url && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setPhotoPreviewPoint(r);
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[10px] text-amber-700 dark:text-amber-300 cursor-pointer shrink-0"
                                      >
                                        <FlaticonIcon name="camera" size="xs" /> Foto
                                      </button>
                                    )}
                                  </div>
                                </td>
                              )}

                              {canEditHistory && (
                                <td className="px-3.5 py-2 text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setEditTarget({
                                        detailId: r.detail_id,
                                        logId: r.log_id,
                                        itemId: r.item_id,
                                        itemCode: r.item_code,
                                        itemName: r.item_name,
                                        groupName: r.group_name,
                                        category: r.category,
                                        unit: r.unit,
                                        logDate: r.log_date,
                                        shift: r.shift,
                                        currentValue: r.value,
                                        currentValueText: r.value_text,
                                        currentIsOff: r.is_off,
                                        currentStatus: r.status_isian,
                                        currentCatatan: r.catatan,
                                        minVal: r.min_val,
                                        maxVal: r.max_val,
                                        margin: r.margin,
                                        tipeInput: tipeInputByItemId.get(r.item_id) ?? 'angka',
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[11px] font-medium text-amber-800 dark:text-amber-300 cursor-pointer transition-colors"
                                  >
                                    <FlaticonIcon name="edit" size="xs" />
                                    Edit Nilai
                                  </button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Modal Preview Foto Bukti */}
      <DraggableModal
        open={Boolean(photoPreviewPoint)}
        onClose={() => setPhotoPreviewPoint(null)}
        title={photoPreviewPoint?.item_name || 'Foto Bukti Monitoring'}
        icon="camera"
        size="md"
        footer={
          <TactileButton
            variant="secondary"
            onClick={() => setPhotoPreviewPoint(null)}
            className="px-4 py-2 text-xs"
          >
            Tutup
          </TactileButton>
        }
      >
        {photoPreviewPoint && (
          <div className="space-y-4 text-xs">
            {photoPreviewPoint.photo_url && (
              <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220]">
                <img
                  src={photoPreviewPoint.photo_url}
                  alt={photoPreviewPoint.item_name}
                  className="w-full h-auto object-contain max-h-[420px]"
                />
              </div>
            )}
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2">
              <div className="flex justify-between">
                <span className="text-[#475569] dark:text-slate-400">Hasil Pengukuran</span>
                <span className="font-mono font-semibold text-amber-800 dark:text-amber-300">
                  {formatMeasurement(
                    photoPreviewPoint.value,
                    photoPreviewPoint.value_text,
                    photoPreviewPoint.is_off,
                    photoPreviewPoint.unit
                  )}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#475569] dark:text-slate-400">Status</span>
                <StatusBadge
                  tone={statusToTone(photoPreviewPoint.status_isian)}
                  label={displayStatusLabel(
                    photoPreviewPoint.status_isian,
                    photoPreviewPoint.value_text
                  )}
                />
              </div>
              {photoPreviewPoint.min_val !== null && photoPreviewPoint.max_val !== null && (
                <div className="flex justify-between">
                  <span className="text-[#475569] dark:text-slate-400">Batas Min – Max</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300">
                    {photoPreviewPoint.min_val} – {photoPreviewPoint.max_val}{' '}
                    {photoPreviewPoint.unit}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-[#475569] dark:text-slate-400">Tanggal / Shift</span>
                <span className="font-mono text-slate-700 dark:text-slate-300">
                  {photoPreviewPoint.log_date} · Shift {photoPreviewPoint.shift}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#475569] dark:text-slate-400">Petugas</span>
                <span className="text-[#0f172a] dark:text-[#f8fafc]">{photoPreviewPoint.submitted_by}</span>
              </div>
            </div>
          </div>
        )}
      </DraggableModal>

      {/* Modal Edit Hasil Nilai History (Super Admin & Admin Only) */}
      <MonitoringEditDetailModal
        open={Boolean(editTarget)}
        target={editTarget}
        onClose={() => setEditTarget(null)}
      />

      {/* Drawer Tambah Item Suhu Susulan (Super Admin & Admin Only) */}
      <MonitoringAddDetailModal
        open={addSuhuModalOpen && Boolean(activeHistoryBatch)}
        onClose={() => setAddSuhuModalOpen(false)}
        category="suhu"
        logDate={activeHistoryBatch?.logDate || selectedDate}
        shift={activeHistoryBatch?.shift || 1}
        existingItemIds={activeHistoryBatch ? activeHistoryBatch.rows.map((r) => r.item_id) : []}
      />
    </div>
  );
};
