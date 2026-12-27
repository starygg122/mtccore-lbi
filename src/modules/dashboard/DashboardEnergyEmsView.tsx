import React, { useMemo, useState } from 'react';
import {
  classifyEnergySubCategory,
  useEnergyBaselineBeforeDate,
  useEnergyEmsConfig,
  useMonitoringTelemetryHistory,
  type MonitoringSnapshotRow,
  type MonitoringSourceType,
  type MonitoringStatusIsian,
  type TelemetryHistoryPoint,
} from '../../hooks/useMonitoringQueries';
import { useServerTime } from '../../hooks/useServerTime';
import { DateNavigator } from '../../components/ui/DateNavigator';
import { PrintHeader, triggerAutoLightPrint } from '../../components/ui/PrintHeader';
import { PmSortableTh } from '../../components/maintenance/PmSortableHeader';
import {
  applySortDirection,
  naturalCompare,
  toggleSortState,
  type SortDirection,
  type TableSortState,
} from '../../utils/pmNaturalSort';
import {
  addDaysIso,
  isValidIsoDate,
  TELEMETRY_INTERVAL_OPTIONS,
  type TelemetryIntervalKey,
} from '../../utils/telemetryDateRange';
import {
  computeCentralizedEnergyMetrics,
  computeInclusiveIntervalDays,
  COST_INFO_TOOLTIP,
  DEFAULT_ENERGY_FORMULAS,
  DEFAULT_ENERGY_TARIFFS,
  formatCosPhi,
  formatRupiah,
  getCtFactor,
  getDisplayEnergyUnit,
  getElectricityTariffBadge,
  hasAnyCostTariff,
  isCosPhiSafe,
  isKvarhItem,
  type ReactivePowerBuildingMetrics,
} from '../../utils/energyFormulaEngine';
import {
  InteractiveAreaLineChart,
  InteractiveDonutChart,
  type AreaChartSeries,
} from '../../components/charts/TelemetryCharts';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { SkeletonCard } from '../../components/ui/SkeletonShimmer';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import {
  EnergyFormulaSettingsDrawer,
  type EnergySettingsTab,
} from './EnergyFormulaSettingsDrawer';
import {
  MonitoringAddDetailModal,
  MonitoringEditDetailModal,
  type MonitoringEditTarget,
} from './MonitoringEditDetailModal';

export type EnergyEmsTab = 'overview' | 'air' | 'gas' | 'listrik';
type EnergyDisplayMode = 'usage' | 'cost' | 'both';
type EnergyMetricBasis = 'total' | 'daily_avg';
type DensityMode = 'compact' | 'detailed';

const WATER_SUPPORT_CODES = new Set([
  'WM_AIR_SUMUR',
  'WM_SUPLY_TANKI',
  'WM_OUT_WWTP',
  'LVL_TANKI',
  'LVL_GT',
  'LVL_RO',
]);

const GAS_SUPPORT_CODES = new Set(['PRESS_GAS']);
const EMPTY_NUM_MAP: Record<string, number> = {};

interface LiveEnergyMeter {
  snap: MonitoringSnapshotRow;
  subCategory: 'listrik' | 'air' | 'gas';
  unit: string;
  isKvarh: boolean;
  ctFactor: number;
  tariffBadge: string | null;
  latestStand: number | null;
  latestRealUsage: number | null;
  periodRealUsage: number;
  avgDailyUsage: number;
  isReset: boolean;
  hasCarryForward: boolean;
  hasBaseline: boolean;
  valueText: string | null;
  status: MonitoringStatusIsian | null;
  isOff: boolean;
  logDate: string | null;
  shift: number | null;
  submittedBy: string | null;
  submittedAt: string | null;
  sourceType: MonitoringSourceType;
  catatan: string;
}

interface HistorySessionGroup {
  key: string;
  logDate: string;
  shift: number;
  submittedBy: string;
  submittedAt: string;
  sourceType: MonitoringSourceType;
  rows: TelemetryHistoryPoint[];
  bahaya: number;
  waspada: number;
  off: number;
}

function formatShortDate(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

function formatWibClock(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  });
}

function formatNum(val: number | null | undefined, digits = 1): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toLocaleString('id-ID', { maximumFractionDigits: digits });
}

function statusToTone(
  st: MonitoringStatusIsian | null | undefined
): 'kritis' | 'waspada' | 'normal' | 'neutral' {
  if (st === 'Bahaya') return 'kritis';
  if (st === 'Waspada') return 'waspada';
  if (st === 'Normal') return 'normal';
  return 'neutral';
}

function meterStatusLabel(status: MonitoringStatusIsian | null, valueText?: string | null): string {
  if (!status) return 'Belum ada';
  if (status === 'Bahaya' && valueText && /rusak/i.test(valueText)) return 'Rusak';
  if (status === 'Normal' && valueText === 'Kosong') return 'Kosong';
  return status;
}

function SourceTypeBadge({ sourceType }: { sourceType: MonitoringSourceType }) {
  const isWa = sourceType === 'Data Grup WA';
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border whitespace-nowrap ${
        isWa
          ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
          : 'bg-sky-50 dark:bg-sky-500/15 border-sky-500/35 text-sky-700 dark:text-sky-300'
      }`}
    >
      {sourceType}
    </span>
  );
}

/** Mini Sparkline SVG ringan untuk Hero KPI Card */
const MiniHeroSparkline: React.FC<{ values: number[]; color: string }> = ({ values, color }) => {
  if (values.length < 2) {
    return (
      <svg viewBox="0 0 88 28" className="w-20 h-7 shrink-0 opacity-60" aria-hidden="true">
        <line x1="4" y1="14" x2="84" y2="14" stroke={color} strokeWidth="1.6" strokeDasharray="3 3" />
        <circle cx="80" cy="14" r="2.8" fill={color} />
      </svg>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1e-6, max - min);
  const pts = values
    .map((v, i) => {
      const x = 3 + (i / (values.length - 1)) * 82;
      const y = 24 - ((v - min) / span) * 19;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const last = pts.split(' ').pop()?.split(',') || ['84', '14'];

  return (
    <svg viewBox="0 0 88 28" className="w-20 h-7 shrink-0" aria-hidden="true">
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
      <circle cx={last[0]} cy={last[1]} r="2.8" fill={color} />
    </svg>
  );
};

/** Ikon bulat kecil (i) dengan tooltip keterangan estimasi biaya Rupiah */
const CostInfoBadge: React.FC<{ onClick?: () => void }> = ({ onClick }) => (
  <button
    type="button"
    onClick={(e) => {
      e.stopPropagation();
      onClick?.();
    }}
    title={COST_INFO_TOOLTIP}
    aria-label={COST_INFO_TOOLTIP}
    className="group relative w-4 h-4 rounded-full bg-slate-100/80 dark:bg-white/[0.05] hover:bg-amber-100 dark:hover:bg-[#f59e0b]/25 border border-slate-300 dark:border-slate-600/80 text-[10px] font-bold text-slate-700 dark:text-slate-300 hover:text-amber-900 dark:hover:text-amber-200 inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
  >
    i
    <span className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity absolute z-30 bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-64 p-2 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[10px] font-normal text-slate-700 dark:text-slate-200 text-left leading-relaxed shadow-lg">
      {COST_INFO_TOOLTIP}
    </span>
  </button>
);

/** Panel Energi Reaktif (kVARh) terpisah per gedung (LBI 1 & LBI 2) lengkap dengan Batas Aman, Cos Phi & Kelebihan kVARh */
const ReactiveBuildingPanel: React.FC<{
  title: string;
  subtitle: string;
  rangeLabel?: string;
  metrics: ReactivePowerBuildingMetrics;
  avgMetrics: ReactivePowerBuildingMetrics;
  displayMode: EnergyDisplayMode;
  isDailyAvgMode: boolean;
  unitSuffix: string;
  onOpenSettings: () => void;
}> = ({
  title,
  subtitle,
  rangeLabel,
  metrics,
  avgMetrics,
  displayMode,
  isDailyAvgMode,
  unitSuffix,
  onOpenSettings,
}) => {
  const cosSafe = isCosPhiSafe(metrics.cosPhi);
  const hasCos = metrics.cosPhi !== null && Number.isFinite(metrics.cosPhi);
  const hasExcess = metrics.excessKvarh > 0;
  const factorLabel = metrics.safeLimitFactor.toLocaleString('id-ID', {
    maximumFractionDigits: 3,
  });

  return (
    <div
      className={`bg-white dark:bg-[#152033] rounded-2xl border p-3.5 space-y-2.5 ${
        hasExcess ? 'border-amber-500/40' : 'border-teal-500/25'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              hasExcess ? 'bg-amber-400' : 'bg-teal-400'
            }`}
          />
          <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">{title}</p>
          <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate hidden sm:inline">{subtitle}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {rangeLabel && (
            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums hidden md:inline">
              {rangeLabel}
            </span>
          )}
          {hasExcess ? (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 dark:bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-300">
              Kelebihan kVARh
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300">
              Bebas Denda
            </span>
          )}
          <button
            type="button"
            onClick={onOpenSettings}
            title="Ubah faktor batas aman & tarif kVARh"
            className="px-2 py-0.5 rounded-md bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[10px] font-mono text-slate-700 dark:text-slate-300 hover:text-amber-900 dark:hover:text-amber-200 cursor-pointer transition-colors"
          >
            × {factorLabel}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {/* 1) Energi Reaktif */}
        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 space-y-0.5">
          <p className="text-[10px] text-teal-700 dark:text-teal-300 font-medium">Energi Reaktif</p>
          <p className="text-base font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc] truncate">
            {displayMode === 'cost' ? (
              <span className="text-slate-500 dark:text-slate-400">-</span>
            ) : (
              <>
                {formatNum(metrics.kvarhUsed, 1)}{' '}
                <span className="text-[10px] font-normal text-[#475569] dark:text-slate-400">
                  kVARh{unitSuffix}
                </span>
              </>
            )}
          </p>
          {displayMode === 'both' ? (
            <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">—</p>
          ) : (
            <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
              {displayMode === 'cost'
                ? 'Hitung di Kelebihan'
                : isDailyAvgMode
                ? `Total kWh: ${formatNum(metrics.totalKwh, 0)}/hr`
                : `Avg ${formatNum(avgMetrics.kvarhUsed, 1)}/hr`}
            </p>
          )}
        </div>

        {/* 2) Batas Aman kVARh */}
        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 space-y-0.5">
          <p className="text-[10px] text-[#475569] dark:text-slate-400 font-medium">Batas Aman kVARh</p>
          <p className="text-base font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc] truncate">
            {displayMode === 'cost' ? (
              <span className="text-slate-500 dark:text-slate-400">-</span>
            ) : (
              <>
                {formatNum(metrics.safeLimitKvarh, 1)}{' '}
                <span className="text-[10px] font-normal text-[#475569] dark:text-slate-400">
                  kVARh{unitSuffix}
                </span>
              </>
            )}
          </p>
          {displayMode === 'both' ? (
            <p className="text-[10px] font-mono text-slate-700 dark:text-slate-300 truncate">
              × {factorLabel} kWh
            </p>
          ) : (
            <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
              {displayMode === 'cost' ? 'Standar batas aman' : `Faktor × ${factorLabel}`}
            </p>
          )}
        </div>

        {/* 3) Cos Phi */}
        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 space-y-0.5">
          <div className="flex items-center justify-between gap-1">
            <p className="text-[10px] text-[#475569] dark:text-slate-400 font-medium">Cos Phi</p>
            {displayMode !== 'cost' && hasCos && (
              <span
                className={`px-1.5 py-0.2 rounded text-[9px] font-semibold border ${
                  cosSafe
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                    : 'bg-red-50 dark:bg-red-500/15 border-red-500/40 text-red-700 dark:text-red-300'
                }`}
              >
                {cosSafe ? '≥ 0,85' : '< 0,85'}
              </span>
            )}
          </div>
          <p
            className={`text-base font-semibold font-mono tabular-nums ${
              displayMode === 'cost' || !hasCos
                ? 'text-slate-500 dark:text-slate-400'
                : cosSafe
                ? 'text-emerald-700 dark:text-emerald-300'
                : 'text-red-700 dark:text-red-300'
            }`}
          >
            {displayMode === 'cost' ? '-' : formatCosPhi(metrics.cosPhi)}
          </p>
          {displayMode === 'both' ? (
            <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">Target ≥ 0,85</p>
          ) : (
            <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono truncate">
              {displayMode === 'cost' ? 'Rasio daya aktif' : 'Standar PLN ≥ 0,85'}
            </p>
          )}
        </div>

        {/* 4) Kelebihan kVARh */}
        <div
          className={`p-2.5 rounded-xl border space-y-0.5 ${
            hasExcess
              ? 'bg-amber-500/[0.08] border-amber-500/40'
              : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60'
          }`}
        >
          <p
            className={`text-[10px] font-medium ${
              hasExcess ? 'text-amber-800 dark:text-amber-300' : 'text-[#475569] dark:text-slate-400'
            }`}
          >
            Kelebihan kVARh
          </p>
          <p
            className={`text-base font-semibold font-mono tabular-nums truncate ${
              displayMode === 'cost'
                ? hasExcess
                  ? 'text-amber-800 dark:text-amber-300'
                  : 'text-emerald-700 dark:text-emerald-300'
                : hasExcess
                ? 'text-amber-800 dark:text-amber-300'
                : 'text-[#0f172a] dark:text-[#f8fafc]'
            }`}
          >
            {displayMode === 'cost' ? (
              hasExcess ? (
                metrics.excessCost !== null ? (
                  `${formatRupiah(metrics.excessCost, true)}${unitSuffix}`
                ) : (
                  'Rp —'
                )
              ) : (
                'Rp 0'
              )
            ) : (
              <>
                {formatNum(metrics.excessKvarh, 1)}{' '}
                <span className="text-[10px] font-normal text-[#475569] dark:text-slate-400">
                  kVARh{unitSuffix}
                </span>
              </>
            )}
          </p>
          {displayMode === 'both' ? (
            <p
              className={`text-[10px] font-mono tabular-nums truncate ${
                hasExcess
                  ? metrics.excessCost !== null
                    ? 'text-amber-800 dark:text-amber-300'
                    : 'text-red-700 dark:text-red-300'
                  : 'text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {hasExcess
                ? metrics.excessCost !== null
                  ? `${formatRupiah(metrics.excessCost)}${unitSuffix}`
                  : 'Isi tarif kVARh'
                : 'Bebas Denda'}
            </p>
          ) : (
            <p
              className={`text-[10px] font-mono tabular-nums truncate ${
                hasExcess ? 'text-amber-800 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-300/80'
              }`}
            >
              {displayMode === 'cost'
                ? hasExcess
                  ? metrics.excessCost !== null
                    ? `${formatRupiah(metrics.excessCost)}${unitSuffix}`
                    : 'Isi tarif Rp/kVARh'
                  : 'Bebas Denda'
                : hasExcess
                ? 'Melebihi batas aman'
                : 'Aman (Bebas Denda)'}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

export const DashboardEnergyEmsView: React.FC<{
  snapshots: MonitoringSnapshotRow[];
  todayWib: string;
  selectedDate: string;
  onSelectedDateChange: (date: string) => void;
  intervalKey: TelemetryIntervalKey;
  onIntervalKeyChange: (key: TelemetryIntervalKey) => void;
  customStart: string;
  onCustomStartChange: (date: string) => void;
  customEnd: string;
  onCustomEndChange: (date: string) => void;
  startDate: string;
  endDate: string;
  rangeLabel: string;
  onSwitchToSuhu: () => void;
}> = ({
  snapshots,
  todayWib,
  selectedDate,
  onSelectedDateChange,
  intervalKey,
  onIntervalKeyChange,
  customStart,
  onCustomStartChange,
  customEnd,
  onCustomEndChange,
  startDate,
  endDate,
  rangeLabel,
  onSwitchToSuhu,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const canEditHistory = isAdminOrSuper(currentUser?.role);
  const { wibTimeShort } = useServerTime(15000);

  const { data: emsConfig } = useEnergyEmsConfig();
  const tariffs = emsConfig?.tariffs ?? DEFAULT_ENERGY_TARIFFS;
  const formulas = emsConfig?.formulas ?? DEFAULT_ENERGY_FORMULAS;
  const ctFactors = emsConfig?.ctFactors ?? EMPTY_NUM_MAP;
  const ctFactorsConfigured = emsConfig?.ctFactorsConfigured ?? false;
  const costActive = hasAnyCostTariff(tariffs);

  // Navigasi & Filter Global Energi (sinkron dengan parent DashboardSuhuEnergyView)
  const [activeTab, setActiveTab] = useState<EnergyEmsTab>('overview');
  const [displayMode, setDisplayMode] = useState<EnergyDisplayMode>('usage');
  const [metricBasis, setMetricBasis] = useState<EnergyMetricBasis>('total');
  const [density, setDensity] = useState<DensityMode>('compact');
  const [statusFilter, setStatusFilter] = useState<'all' | 'alert' | 'normal' | 'off'>('all');

  // Kontrol grafik
  const [trendScaleMode, setTrendScaleMode] = useState<'relative' | 'absolute'>('relative');
  const [donutUtility, setDonutUtility] = useState<'electricity' | 'water' | 'gas'>('electricity');
  const [detailChartMode, setDetailChartMode] = useState<'volume' | 'kvarh' | 'cost'>('volume');
  const [focusedMeterCode, setFocusedMeterCode] = useState<string>('');
  const [selectedHistoryKey, setSelectedHistoryKey] = useState<string | null>(null);

  // Drawer Pengaturan Tarif, CT, & Rumus Custom + Edit Nilai History (Admin/Super Admin)
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<EnergySettingsTab>('tariffs');
  const [exporting, setExporting] = useState(false);
  const [editTarget, setEditTarget] = useState<MonitoringEditTarget | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);

  const openSettings = (tab: EnergySettingsTab) => {
    setSettingsInitialTab(tab);
    setSettingsOpen(true);
  };

  // Master item kategori energi + fallback ct_factor per kode
  const energySnapshots = useMemo(
    () => snapshots.filter((s) => s.category === 'energi'),
    [snapshots]
  );

  const itemCtFallbackByCode = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of energySnapshots) {
      if (s.ct_factor && s.ct_factor > 0) map[s.code] = Number(s.ct_factor);
    }
    return map;
  }, [energySnapshots]);

  const inclusiveDays = useMemo(
    () => computeInclusiveIntervalDays(startDate, endDate),
    [startDate, endDate]
  );

  // Wajib ambil data mulai dari (startDate - 1 hari) sebagai titik baseline (T_baseline) hingga endDate (T_end)
  const queryStartDate = useMemo(() => addDaysIso(startDate, -1), [startDate]);

  // 1. Ambil histori EKSKLUSIF Shift 3 dari (startDate - 1) s/d endDate (terpaginasi aman tanpa terpotong 1000 baris)
  const {
    data: energyHistoryWithBaseline = [],
    isLoading: loadingHistoryRaw,
    error: historyError,
  } = useMonitoringTelemetryHistory({
    startDate: queryStartDate,
    endDate,
    category: 'energi',
    itemId: null,
    shiftFilter: 3,
  });

  // 2. Fallback T_baseline valid (> 0) sebelum (startDate - 1) bila hari H-1 kosong / nol / libur
  const { data: baselineStandBeforeQueryStart = EMPTY_NUM_MAP, isLoading: loadingBaseline } =
    useEnergyBaselineBeforeDate(queryStartDate, true);

  const loadingHistory = loadingHistoryRaw || loadingBaseline;

  // Histori murni di dalam rentang [startDate, endDate] (untuk daftar History & metadata sesi)
  const inRangeEnergyHistory = useMemo(
    () =>
      energyHistoryWithBaseline.filter(
        (pt) => pt.log_date >= startDate && pt.log_date <= endDate
      ),
    [energyHistoryWithBaseline, startDate, endDate]
  );

  // Timeline harian (eksklusif Shift 3, 1 titik = 1 hari) atau bulanan (6M / 1Y / Custom > 120 hari)
  const timelineGroupBy: 'day' | 'month' =
    intervalKey === '6m' ||
    intervalKey === '1y' ||
    (intervalKey === 'custom' && inclusiveDays > 120)
      ? 'month'
      : 'day';

  // SUMBER KALKULASI TUNGGAL (SINGLE SOURCE OF TRUTH) UNTUK SELURUH KARTU, DONUT, GRAFIK, & EXPORT
  const energyMetrics = useMemo(
    () =>
      computeCentralizedEnergyMetrics({
        startDate,
        endDate,
        history: energyHistoryWithBaseline,
        baselineStandBeforeStart: baselineStandBeforeQueryStart,
        formulas,
        tariffs,
        ctFactors,
        itemCtFallbackByCode,
        useItemCtFallback: !ctFactorsConfigured,
        groupBy: timelineGroupBy,
      }),
    [
      startDate,
      endDate,
      energyHistoryWithBaseline,
      baselineStandBeforeQueryStart,
      formulas,
      tariffs,
      ctFactors,
      itemCtFallbackByCode,
      ctFactorsConfigured,
      timelineGroupBy,
    ]
  );

  const dailyBuckets = energyMetrics.dailyBuckets;
  const timeline = energyMetrics.chartBuckets;
  const intervalDays = energyMetrics.intervalDays;
  const latestDayBucket = dailyBuckets.length > 0 ? dailyBuckets[dailyBuckets.length - 1] : null;
  const prevDayBucket = dailyBuckets.length >= 2 ? dailyBuckets[dailyBuckets.length - 2] : null;

  // Gabungkan status live per meter menggunakan hasil kalkulasi delta terpusat yang sama persis
  const liveMeters = useMemo<LiveEnergyMeter[]>(() => {
    const latestHistByCode = new Map<string, TelemetryHistoryPoint>();
    for (const pt of inRangeEnergyHistory) {
      if (pt.shift !== 3) continue;
      const prev = latestHistByCode.get(pt.item_code);
      if (
        !prev ||
        pt.log_date > prev.log_date ||
        (pt.log_date === prev.log_date && pt.submitted_at >= prev.submitted_at)
      ) {
        latestHistByCode.set(pt.item_code, pt);
      }
    }

    return energySnapshots.map((snap) => {
      const subCategory = classifyEnergySubCategory(snap);
      const hist = latestHistByCode.get(snap.code);
      const summary = energyMetrics.meterSummaryByCode[snap.code];

      // Ketat pada rentang [startDate, endDate]: jangan fallback ke snapshot global di luar rentang
      const useHist = Boolean(hist);
      const latestStand = useHist
        ? summary && summary.latestStand !== null
          ? summary.latestStand
          : hist!.value
        : null;

      const latestRealUsage = useHist
        ? summary && summary.latestDailyUsage !== null
          ? summary.latestDailyUsage
          : latestDayBucket && latestDayBucket.realUsageByCode[snap.code] !== undefined
          ? latestDayBucket.realUsageByCode[snap.code]
          : null
        : null;

      const periodRealUsage = useHist
        ? summary?.periodUsage ?? energyMetrics.usageByCode[snap.code] ?? 0
        : 0;
      const avgDailyUsage = useHist
        ? summary?.avgDailyUsage ?? periodRealUsage / intervalDays
        : 0;
      const isReset = useHist
        ? Boolean(summary?.isReset || energyMetrics.resetCodes.has(snap.code))
        : false;
      const hasCarryForward = useHist
        ? Boolean(summary?.hasCarryForward || energyMetrics.carriedForwardCodes.has(snap.code))
        : false;
      const hasBaseline = useHist
        ? Boolean(summary?.hasBaseline ?? energyMetrics.hasBaselineByCode[snap.code])
        : false;

      return {
        snap,
        subCategory,
        unit: getDisplayEnergyUnit(snap),
        isKvarh: isKvarhItem(snap),
        ctFactor: getCtFactor(ctFactors, snap.code, snap.ct_factor, !ctFactorsConfigured),
        tariffBadge: subCategory === 'listrik' ? getElectricityTariffBadge(snap.code) : null,
        latestStand,
        latestRealUsage,
        periodRealUsage,
        avgDailyUsage,
        isReset,
        hasCarryForward,
        hasBaseline,
        valueText: useHist ? hist!.value_text : null,
        status: useHist ? hist!.status_isian : null,
        isOff: useHist ? hist!.is_off || hist!.status_isian === 'OFF' : false,
        logDate: useHist ? hist!.log_date : null,
        shift: useHist ? hist!.shift : null,
        submittedBy: useHist ? hist!.submitted_by : null,
        submittedAt: useHist ? hist!.submitted_at : null,
        sourceType: useHist ? hist!.source_type : 'Input Monitoring Web',
        catatan: useHist ? hist!.catatan : '',
      };
    });
  }, [
    energySnapshots,
    inRangeEnergyHistory,
    energyMetrics,
    latestDayBucket,
    intervalDays,
    ctFactors,
    ctFactorsConfigured,
  ]);

  const isDailyAvgMode = metricBasis === 'daily_avg';
  const currentFormulas = energyMetrics.formulas;
  const currentFormulasPerDay = energyMetrics.formulasPerDay;
  const currentCosts = energyMetrics.costs;
  const currentCostsPerDay = energyMetrics.costsPerDay;
  const periodUsageByCode = energyMetrics.usageByCode;

  const activeFormulas = isDailyAvgMode ? currentFormulasPerDay : currentFormulas;
  const activeCosts = isDailyAvgMode ? currentCostsPerDay : currentCosts;
  const activeUsageByCode = isDailyAvgMode ? energyMetrics.usagePerDayByCode : periodUsageByCode;
  const unitSuffix = isDailyAvgMode ? '/hr' : '';

  const calcPctDelta = (curr: number, prev: number | undefined | null): number | null => {
    if (prev === undefined || prev === null || !Number.isFinite(prev) || Math.abs(prev) < 1e-6) {
      return null;
    }
    return ((curr - prev) / Math.abs(prev)) * 100;
  };

  // Status kesehatan sistem SCADA & Alarm aktif
  const systemHealth = useMemo(() => {
    const total = liveMeters.length;
    let online = 0;
    let alarms = 0;
    let offline = 0;
    let latestTs: string | null = null;
    let latestDate: string | null = null;

    for (const m of liveMeters) {
      if (m.status === 'Bahaya' || m.status === 'Waspada') alarms += 1;
      else if (m.status === 'OFF' || m.status === null) offline += 1;
      else online += 1;

      if (m.submittedAt && (!latestTs || m.submittedAt > latestTs)) {
        latestTs = m.submittedAt;
        latestDate = m.logDate;
      }
    }

    const onlinePct = total > 0 ? Math.round(((online + alarms) / total) * 100) : 0;
    const liveState: 'LIVE' | 'DELAYED' | 'OFFLINE' = !latestDate
      ? 'OFFLINE'
      : latestDate >= endDate
      ? 'LIVE'
      : 'DELAYED';

    return { total, online, alarms, offline, onlinePct, latestTs, latestDate, liveState };
  }, [liveMeters, endDate]);

  // Daftar Event & Alarm Terbaru
  const recentAlarms = (() => {
    const alarmRows = liveMeters
      .filter((m) => m.status === 'Bahaya' || m.status === 'Waspada' || m.isOff)
      .map((m) => ({
        code: m.snap.code,
        name: m.snap.name,
        subCategory: m.subCategory,
        time: formatWibClock(m.submittedAt),
        date: m.logDate ? formatShortDate(m.logDate) : '—',
        kind:
          m.status === 'Bahaya' && m.valueText && /rusak/i.test(m.valueText)
            ? 'Meter Rusak'
            : m.status === 'Bahaya'
            ? 'Bahaya'
            : m.status === 'Waspada'
            ? 'Waspada'
            : 'Offline / OFF',
        status: m.status,
      }));

    if (alarmRows.length === 0) {
      return liveMeters.slice(0, 3).map((m) => ({
        code: m.snap.code,
        name: m.snap.name,
        subCategory: m.subCategory,
        time: formatWibClock(m.submittedAt),
        date: m.logDate ? formatShortDate(m.logDate) : '—',
        kind: 'Pembacaan Normal',
        status: m.status || ('Normal' as MonitoringStatusIsian),
      }));
    }
    return alarmRows.slice(0, 6);
  })();

  // Ranking Top Konsumsi Area Listrik (sinkron dengan basis tampilan Total / Rata-rata per Hari)
  const topElectricAreas = useMemo(() => {
    const u = activeUsageByCode;
    const areas = [
      {
        key: 'seaweed',
        label: 'Seaweed (LVMDP)',
        value: (u.LVMDP_SEAWEED_T1 ?? 0) + (u.LVMDP_SEAWEED_T2 ?? 0),
        color: '#38BDF8',
      },
      {
        key: 'util',
        label: 'Utility Basement',
        value: (u.LVMDP_UTIL_T1 ?? 0) + (u.LVMDP_UTIL_T2 ?? 0),
        color: '#10B981',
      },
      {
        key: 'mandu',
        label: 'Mandu (LVMDP)',
        value: (u.LVMDP_MANDU_T1 ?? 0) + (u.LVMDP_MANDU_T2 ?? 0),
        color: '#FB923C',
      },
      {
        key: 'pp',
        label: 'PP Basement',
        value: (u.LVMDP_PP_T1 ?? 0) + (u.LVMDP_PP_T2 ?? 0),
        color: '#A78BFA',
      },
      {
        key: 'lbi1',
        label: 'Panel LBI 1',
        value: (u.LBI1_BP ?? 0) + (u.LBI1_LBP ?? 0),
        color: '#D4AF37',
      },
      {
        key: 'gcj',
        label: 'Gedung CJ (LBI 2)',
        value: (u.LBI2_BP ?? 0) + (u.LBI2_LBP ?? 0),
        color: '#2DD4BF',
      },
    ].sort((a, b) => b.value - a.value);

    const sum = areas.reduce((acc, x) => acc + x.value, 0);
    return areas.map((a) => ({
      ...a,
      pct: sum > 0 ? (a.value / sum) * 100 : 0,
    }));
  }, [activeUsageByCode]);

  const bpLbpSummary = useMemo(() => {
    const bp = activeCosts.electricityBpKwh;
    const lbp = activeCosts.electricityLbpKwh;
    const tot = bp + lbp;
    return {
      bp,
      lbp,
      bpPct: tot > 0 ? (bp / tot) * 100 : 0,
      lbpPct: tot > 0 ? (lbp / tot) * 100 : 0,
    };
  }, [activeCosts.electricityBpKwh, activeCosts.electricityLbpKwh]);

  // Mode Grafik Overview mengikuti Toggle DisplayMode (`cost` -> Kurva Cost Rp, `usage`/`both` -> Tren Pemakaian Riil)
  const overviewChartIsCost = displayMode === 'cost';

  const overviewChartSeries = useMemo<AreaChartSeries[]>(() => {
    if (timeline.length === 0) return [];
    const pickCosts = (b: (typeof timeline)[number]) => (isDailyAvgMode ? b.costsPerDay : b.costs);
    const pickFormulas = (b: (typeof timeline)[number]) =>
      isDailyAvgMode ? b.formulasPerDay : b.formulas;
    const uSfx = isDailyAvgMode ? '/hr' : '';

    if (overviewChartIsCost) {
      if (!costActive) return [];
      const series: AreaChartSeries[] = [];
      if (
        (tariffs.electricityBpPerKwh ?? 0) > 0 ||
        (tariffs.electricityLbpPerKwh ?? 0) > 0 ||
        (tariffs.electricityPerKvarh ?? 0) > 0
      ) {
        series.push({
          key: 'cost_elec',
          label: `Listrik (Rp${uSfx})`,
          color: '#10B981',
          unit: `Rp${uSfx}`,
          points: timeline.map((b) => {
            const c = pickCosts(b).electricityCost;
            return {
              xLabel: b.label,
              value: c !== null ? Math.round(c) : null,
            };
          }),
        });
      }
      if ((tariffs.gasPerM3 ?? 0) > 0) {
        series.push({
          key: 'cost_gas',
          label: `Gas (Rp${uSfx})`,
          color: '#FB923C',
          unit: `Rp${uSfx}`,
          points: timeline.map((b) => {
            const c = pickCosts(b).gasCost;
            return {
              xLabel: b.label,
              value: c !== null ? Math.round(c) : null,
            };
          }),
        });
      }
      if ((tariffs.waterPerM3 ?? 0) > 0) {
        series.push({
          key: 'cost_water',
          label: `Air (Rp${uSfx})`,
          color: '#38BDF8',
          unit: `Rp${uSfx}`,
          points: timeline.map((b) => {
            const c = pickCosts(b).waterCost;
            return {
              xLabel: b.label,
              value: c !== null ? Math.round(c) : null,
            };
          }),
        });
      }
      return series;
    }

    const waterVals = timeline.map((b) => Math.max(0, pickFormulas(b).water_total ?? 0));
    const gasVals = timeline.map((b) => Math.max(0, pickFormulas(b).gas_total ?? 0));
    const elecVals = timeline.map((b) => Math.max(0, pickFormulas(b).elec_total_kwh ?? 0));

    const maxW = Math.max(1e-6, ...waterVals);
    const maxG = Math.max(1e-6, ...gasVals);
    const maxE = Math.max(1e-6, ...elecVals);

    const toVal = (v: number, maxRef: number) =>
      trendScaleMode === 'relative' ? Number(((v / maxRef) * 100).toFixed(1)) : Number(v.toFixed(1));

    return [
      {
        key: 'elec',
        label: trendScaleMode === 'relative' ? 'Listrik (%)' : `Listrik (kWh${uSfx})`,
        color: '#10B981',
        unit: trendScaleMode === 'relative' ? '%' : `kWh${uSfx}`,
        points: timeline.map((b, i) => ({ xLabel: b.label, value: toVal(elecVals[i], maxE) })),
      },
      {
        key: 'gas',
        label: trendScaleMode === 'relative' ? 'Gas (%)' : `Gas (m³${uSfx})`,
        color: '#FB923C',
        unit: trendScaleMode === 'relative' ? '%' : `m³${uSfx}`,
        points: timeline.map((b, i) => ({ xLabel: b.label, value: toVal(gasVals[i], maxG) })),
      },
      {
        key: 'water',
        label: trendScaleMode === 'relative' ? 'Air (%)' : `Air (m³${uSfx})`,
        color: '#38BDF8',
        unit: trendScaleMode === 'relative' ? '%' : `m³${uSfx}`,
        points: timeline.map((b, i) => ({ xLabel: b.label, value: toVal(waterVals[i], maxW) })),
      },
    ];
  }, [timeline, overviewChartIsCost, costActive, tariffs, trendScaleMode, isDailyAvgMode]);

  const overviewDonut = useMemo(() => {
    const uSfx = isDailyAvgMode ? '/hr' : '';
    if (donutUtility === 'water') {
      const l1 = Math.max(0, activeFormulas.water_lbi1 ?? 0);
      const l2 = Math.max(0, activeFormulas.water_lbi2 ?? 0);
      const total = Math.max(0, activeFormulas.water_total ?? l1 + l2);
      return {
        unit: `m³${uSfx}`,
        total,
        segments: [
          { key: 'lbi1', label: 'LBI 1', value: Number(l1.toFixed(1)), color: '#38BDF8', subtitle: `m³${uSfx}` },
          { key: 'lbi2', label: 'LBI 2 (CJ)', value: Number(l2.toFixed(1)), color: '#06B6D4', subtitle: `m³${uSfx}` },
        ],
      };
    }
    if (donutUtility === 'gas') {
      const prod = Math.max(0, activeFormulas.gas_produksi ?? 0);
      const boil = Math.max(0, activeFormulas.gas_boiler ?? 0);
      const total = Math.max(0, activeFormulas.gas_total ?? prod + boil);
      return {
        unit: `m³${uSfx}`,
        total,
        segments: [
          { key: 'prod', label: 'Produksi', value: Number(prod.toFixed(1)), color: '#FB923C', subtitle: `m³${uSfx}` },
          { key: 'boil', label: 'Boiler', value: Number(boil.toFixed(1)), color: '#F59E0B', subtitle: `m³${uSfx}` },
        ],
      };
    }
    const l1 = Math.max(0, activeFormulas.elec_lbi1_kwh ?? 0);
    const l2 = Math.max(0, activeFormulas.elec_lbi2_kwh ?? 0);
    const total = Math.max(0, activeFormulas.elec_total_kwh ?? l1 + l2);
    return {
      unit: `kWh${uSfx}`,
      total,
      segments: [
        { key: 'lbi1', label: 'LBI 1', value: Number(l1.toFixed(1)), color: '#38BDF8', subtitle: `kWh${uSfx}` },
        { key: 'lbi2', label: 'LBI 2 (CJ)', value: Number(l2.toFixed(1)), color: '#10B981', subtitle: `kWh${uSfx}` },
      ],
    };
  }, [donutUtility, activeFormulas, isDailyAvgMode]);

  // Meteran sesuai tab detail + filter status
  const scopedMeters = useMemo(() => {
    if (activeTab === 'overview') return liveMeters;
    return liveMeters.filter((m) => {
      if (m.subCategory !== activeTab) return false;
      if (statusFilter === 'alert') return m.status === 'Bahaya' || m.status === 'Waspada';
      if (statusFilter === 'normal') return m.status === 'Normal';
      if (statusFilter === 'off') return m.isOff || m.status === null;
      return true;
    });
  }, [liveMeters, activeTab, statusFilter]);

  const { primaryMeters, supportMeters } = useMemo(() => {
    if (activeTab === 'air') {
      return {
        primaryMeters: scopedMeters.filter((m) => !WATER_SUPPORT_CODES.has(m.snap.code)),
        supportMeters: scopedMeters.filter((m) => WATER_SUPPORT_CODES.has(m.snap.code)),
      };
    }
    if (activeTab === 'gas') {
      return {
        primaryMeters: scopedMeters.filter((m) => !GAS_SUPPORT_CODES.has(m.snap.code)),
        supportMeters: scopedMeters.filter((m) => GAS_SUPPORT_CODES.has(m.snap.code)),
      };
    }
    return { primaryMeters: scopedMeters, supportMeters: [] as LiveEnergyMeter[] };
  }, [scopedMeters, activeTab]);

  // Seri Kurva Halaman Detail (eksklusif Shift 3, selalu dari mesin delta terpusat)
  const effectiveDetailChartMode = displayMode === 'cost' ? 'cost' : detailChartMode;

  const detailChartSeries = useMemo<AreaChartSeries[]>(() => {
    if (activeTab === 'overview' || timeline.length === 0) return [];
    const pickCosts = (b: (typeof timeline)[number]) => (isDailyAvgMode ? b.costsPerDay : b.costs);
    const pickFormulas = (b: (typeof timeline)[number]) =>
      isDailyAvgMode ? b.formulasPerDay : b.formulas;
    const uSfx = isDailyAvgMode ? '/hr' : '';

    if (focusedMeterCode && effectiveDetailChartMode !== 'cost') {
      const meter = liveMeters.find((m) => m.snap.code === focusedMeterCode);
      if (meter) {
        return [
          {
            key: meter.snap.code,
            label: `${meter.snap.name} (${isDailyAvgMode ? 'Rata-rata/Hari' : 'Pemakaian Riil'})`,
            color:
              activeTab === 'air' ? '#38BDF8' : activeTab === 'gas' ? '#FB923C' : '#10B981',
            unit: `${meter.unit}${uSfx}`,
            points: timeline.map((b) => {
              const raw = b.realUsageByCode[meter.snap.code];
              const val =
                raw !== undefined
                  ? isDailyAvgMode
                    ? raw / Math.max(1, b.daysInBucket)
                    : raw
                  : null;
              return {
                xLabel: b.label,
                value: val !== null ? Number(val.toFixed(2)) : null,
              };
            }),
          },
        ];
      }
    }

    if (effectiveDetailChartMode === 'cost') {
      if (activeTab === 'air') {
        if (!tariffs.waterPerM3) return [];
        return [
          {
            key: 'water_cost',
            label: `Estimasi Biaya Air (Rp${uSfx})`,
            color: '#38BDF8',
            unit: `Rp${uSfx}`,
            points: timeline.map((b) => {
              const c = pickCosts(b).waterCost;
              return {
                xLabel: b.label,
                value: c !== null ? Math.round(c) : null,
              };
            }),
          },
        ];
      }
      if (activeTab === 'gas') {
        if (!tariffs.gasPerM3) return [];
        return [
          {
            key: 'gas_cost',
            label: `Estimasi Biaya Gas (Rp${uSfx})`,
            color: '#FB923C',
            unit: `Rp${uSfx}`,
            points: timeline.map((b) => {
              const c = pickCosts(b).gasCost;
              return {
                xLabel: b.label,
                value: c !== null ? Math.round(c) : null,
              };
            }),
          },
        ];
      }
      if (
        !tariffs.electricityBpPerKwh &&
        !tariffs.electricityLbpPerKwh &&
        !tariffs.electricityPerKvarh
      ) {
        return [];
      }
      return [
        {
          key: 'elec_cost',
          label: `Estimasi Biaya Listrik (Rp${uSfx})`,
          color: '#10B981',
          unit: `Rp${uSfx}`,
          points: timeline.map((b) => {
            const c = pickCosts(b).electricityCost;
            return {
              xLabel: b.label,
              value: c !== null ? Math.round(c) : null,
            };
          }),
        },
      ];
    }

    if (activeTab === 'air') {
      return [
        {
          key: 'w_tot',
          label: `Total Air LBI (m³${uSfx})`,
          color: '#38BDF8',
          unit: `m³${uSfx}`,
          points: timeline.map((b) => ({
            xLabel: b.label,
            value: Number(Math.max(0, pickFormulas(b).water_total ?? 0).toFixed(1)),
          })),
        },
        {
          key: 'w_l1',
          label: `LBI 1 (m³${uSfx})`,
          color: '#10B981',
          unit: `m³${uSfx}`,
          fill: false,
          points: timeline.map((b) => ({
            xLabel: b.label,
            value: Number(Math.max(0, pickFormulas(b).water_lbi1 ?? 0).toFixed(1)),
          })),
        },
        {
          key: 'w_l2',
          label: `LBI 2 / CJ (m³${uSfx})`,
          color: '#A78BFA',
          unit: `m³${uSfx}`,
          fill: false,
          points: timeline.map((b) => ({
            xLabel: b.label,
            value: Number(Math.max(0, pickFormulas(b).water_lbi2 ?? 0).toFixed(1)),
          })),
        },
      ];
    }

    if (activeTab === 'gas') {
      return [
        {
          key: 'g_tot',
          label: `Total Gas Pusat (m³${uSfx})`,
          color: '#FB923C',
          unit: `m³${uSfx}`,
          points: timeline.map((b) => ({
            xLabel: b.label,
            value: Number(Math.max(0, pickFormulas(b).gas_total ?? 0).toFixed(1)),
          })),
        },
        {
          key: 'g_prod',
          label: `Produksi (m³${uSfx})`,
          color: '#38BDF8',
          unit: `m³${uSfx}`,
          fill: false,
          points: timeline.map((b) => ({
            xLabel: b.label,
            value: Number(Math.max(0, pickFormulas(b).gas_produksi ?? 0).toFixed(1)),
          })),
        },
        {
          key: 'g_boil',
          label: `Boiler (m³${uSfx})`,
          color: '#F59E0B',
          unit: `m³${uSfx}`,
          fill: false,
          points: timeline.map((b) => ({
            xLabel: b.label,
            value: Number(Math.max(0, pickFormulas(b).gas_boiler ?? 0).toFixed(1)),
          })),
        },
      ];
    }

    if (effectiveDetailChartMode === 'kvarh') {
      return [
        {
          key: 'kv1',
          label: `Energi Reaktif LBI 1 (kVArh${uSfx})`,
          color: '#2DD4BF',
          unit: `kVArh${uSfx}`,
          points: timeline.map((b) => ({
            xLabel: b.label,
            value: Number(Math.max(0, pickFormulas(b).elec_lbi1_kvarh ?? 0).toFixed(1)),
          })),
        },
        {
          key: 'kv2',
          label: `Energi Reaktif LBI 2 (kVArh${uSfx})`,
          color: '#38BDF8',
          unit: `kVArh${uSfx}`,
          fill: false,
          points: timeline.map((b) => ({
            xLabel: b.label,
            value: Number(Math.max(0, pickFormulas(b).elec_lbi2_kvarh ?? 0).toFixed(1)),
          })),
        },
      ];
    }

    return [
      {
        key: 'e_tot',
        label: `Total Listrik LBI (kWh${uSfx})`,
        color: '#10B981',
        unit: `kWh${uSfx}`,
        points: timeline.map((b) => ({
          xLabel: b.label,
          value: Number(Math.max(0, pickFormulas(b).elec_total_kwh ?? 0).toFixed(1)),
        })),
      },
      {
        key: 'e_l2',
        label: `Listrik LBI 2 / CJ (kWh${uSfx})`,
        color: '#F59E0B',
        unit: `kWh${uSfx}`,
        fill: false,
        points: timeline.map((b) => ({
          xLabel: b.label,
          value: Number(Math.max(0, pickFormulas(b).elec_lbi2_kwh ?? 0).toFixed(1)),
        })),
      },
      {
        key: 'e_l1',
        label: `Listrik LBI 1 (kWh${uSfx})`,
        color: '#38BDF8',
        unit: `kWh${uSfx}`,
        fill: false,
        points: timeline.map((b) => ({
          xLabel: b.label,
          value: Number(Math.max(0, pickFormulas(b).elec_lbi1_kwh ?? 0).toFixed(1)),
        })),
      },
    ];
  }, [
    activeTab,
    timeline,
    focusedMeterCode,
    effectiveDetailChartMode,
    liveMeters,
    tariffs,
    isDailyAvgMode,
  ]);

  // Tooltip kaya untuk grafik Overview (menampilkan angka riil, Cost Rp, & Rata-rata per Hari)
  const renderOverviewTooltip = (idx: number) => {
    const b = timeline[idx];
    if (!b) return null;
    const isMonthBucket = b.daysInBucket > 1;
    const eVal = Math.max(0, b.formulas.elec_total_kwh ?? 0);
    const gVal = Math.max(0, b.formulas.gas_total ?? 0);
    const wVal = Math.max(0, b.formulas.water_total ?? 0);

    return (
      <div className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] tabular-nums">
        <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">
          {b.label}
          {isMonthBucket ? ` (${b.daysInBucket} hr)` : ''}
        </span>
        {overviewChartIsCost ? (
          <>
            {b.costs.electricityCost !== null && (
              <span className="text-emerald-700 dark:text-emerald-300 font-mono">
                Listrik: {formatRupiah(isDailyAvgMode ? b.costsPerDay.electricityCost : b.costs.electricityCost, true)}
                {isDailyAvgMode ? '/hr' : ''}
              </span>
            )}
            {b.costs.gasCost !== null && (
              <span className="text-orange-700 dark:text-orange-300 font-mono">
                Gas: {formatRupiah(isDailyAvgMode ? b.costsPerDay.gasCost : b.costs.gasCost, true)}
                {isDailyAvgMode ? '/hr' : ''}
              </span>
            )}
            {b.costs.waterCost !== null && (
              <span className="text-sky-700 dark:text-sky-300 font-mono">
                Air: {formatRupiah(isDailyAvgMode ? b.costsPerDay.waterCost : b.costs.waterCost, true)}
                {isDailyAvgMode ? '/hr' : ''}
              </span>
            )}
            {currentCostsPerDay.totalCost !== null && (
              <span className="text-[#475569] dark:text-slate-400 border-l border-slate-200 dark:border-slate-700/60 pl-2 font-mono">
                Avg periode: {formatRupiah(currentCostsPerDay.totalCost, true)}/hr
              </span>
            )}
          </>
        ) : (
          <>
            <span className="text-emerald-700 dark:text-emerald-300 font-mono">
              Listrik: {formatNum(isDailyAvgMode ? b.formulasPerDay.elec_total_kwh : eVal, 1)} kWh
              {isDailyAvgMode ? '/hr' : ''}
            </span>
            <span className="text-orange-700 dark:text-orange-300 font-mono">
              Gas: {formatNum(isDailyAvgMode ? b.formulasPerDay.gas_total : gVal, 1)} m³
              {isDailyAvgMode ? '/hr' : ''}
            </span>
            <span className="text-sky-700 dark:text-sky-300 font-mono">
              Air: {formatNum(isDailyAvgMode ? b.formulasPerDay.water_total : wVal, 1)} m³
              {isDailyAvgMode ? '/hr' : ''}
            </span>
            {b.costs.totalCost !== null && (
              <span className="text-amber-800 dark:text-amber-300 font-mono">
                Cost: {formatRupiah(isDailyAvgMode ? b.costsPerDay.totalCost : b.costs.totalCost, true)}
                {isDailyAvgMode ? '/hr' : ''}
              </span>
            )}
            <span className="text-[#475569] dark:text-slate-400 border-l border-slate-200 dark:border-slate-700/60 pl-2 font-mono">
              Avg/hr ({intervalDays} hr): {formatNum(currentFormulasPerDay.elec_total_kwh ?? 0, 1)} kWh ·{' '}
              {formatNum(currentFormulasPerDay.gas_total ?? 0, 1)} m³ ·{' '}
              {formatNum(currentFormulasPerDay.water_total ?? 0, 1)} m³
            </span>
          </>
        )}
      </div>
    );
  };

  // Tooltip kaya untuk grafik Detail (Air / Gas / Listrik) lengkap dengan Rata-rata per Hari
  const renderDetailTooltip = (idx: number) => {
    const b = timeline[idx];
    if (!b) return null;
    const isMonthBucket = b.daysInBucket > 1;
    const uSfx = isDailyAvgMode ? '/hr' : '';

    if (focusedMeterCode && effectiveDetailChartMode !== 'cost') {
      const meter = liveMeters.find((m) => m.snap.code === focusedMeterCode);
      if (meter) {
        const raw = b.realUsageByCode[meter.snap.code] ?? 0;
        const val = isDailyAvgMode ? raw / Math.max(1, b.daysInBucket) : raw;
        return (
          <div className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] tabular-nums">
            <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">
              {b.label}
              {isMonthBucket ? ` (${b.daysInBucket} hr)` : ''}
            </span>
            <span className="text-[#0f172a] dark:text-[#f8fafc] font-mono font-semibold">
              {formatNum(val, 2)} {meter.unit}
              {uSfx}
            </span>
            <span className="text-[#475569] dark:text-slate-400 border-l border-slate-200 dark:border-slate-700/60 pl-2 font-mono">
              Rata-rata/hr ({intervalDays} hr): {formatNum(meter.avgDailyUsage, 2)} {meter.unit}/hr
            </span>
          </div>
        );
      }
    }

    if (effectiveDetailChartMode === 'cost') {
      const pointCost =
        activeTab === 'air'
          ? isDailyAvgMode
            ? b.costsPerDay.waterCost
            : b.costs.waterCost
          : activeTab === 'gas'
          ? isDailyAvgMode
            ? b.costsPerDay.gasCost
            : b.costs.gasCost
          : isDailyAvgMode
          ? b.costsPerDay.electricityCost
          : b.costs.electricityCost;
      const avgCost =
        activeTab === 'air'
          ? currentCostsPerDay.waterCost
          : activeTab === 'gas'
          ? currentCostsPerDay.gasCost
          : currentCostsPerDay.electricityCost;
      return (
        <div className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] tabular-nums">
          <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">
            {b.label}
            {isMonthBucket ? ` (${b.daysInBucket} hr)` : ''}
          </span>
          <span className="text-[#0f172a] dark:text-[#f8fafc] font-mono font-semibold">
            {formatRupiah(pointCost)}
            {uSfx}
          </span>
          {avgCost !== null && (
            <span className="text-[#475569] dark:text-slate-400 border-l border-slate-200 dark:border-slate-700/60 pl-2 font-mono">
              Rata-rata Cost/hr: {formatRupiah(avgCost, true)}/hr
            </span>
          )}
        </div>
      );
    }

    const bucketF = isDailyAvgMode ? b.formulasPerDay : b.formulas;
    if (activeTab === 'air') {
      return (
        <div className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] tabular-nums">
          <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">
            {b.label}
            {isMonthBucket ? ` (${b.daysInBucket} hr)` : ''}
          </span>
          <span className="text-sky-700 dark:text-sky-300 font-mono font-semibold">
            Total: {formatNum(Math.max(0, bucketF.water_total ?? 0), 1)} m³{uSfx}
          </span>
          <span className="text-slate-700 dark:text-slate-300 font-mono">
            LBI 1: {formatNum(Math.max(0, bucketF.water_lbi1 ?? 0), 1)} · LBI 2:{' '}
            {formatNum(Math.max(0, bucketF.water_lbi2 ?? 0), 1)}
          </span>
          <span className="text-[#475569] dark:text-slate-400 border-l border-slate-200 dark:border-slate-700/60 pl-2 font-mono">
            Avg/hr: {formatNum(Math.max(0, currentFormulasPerDay.water_total ?? 0), 1)} m³/hr
            {currentCostsPerDay.waterCost !== null
              ? ` · ${formatRupiah(currentCostsPerDay.waterCost, true)}/hr`
              : ''}
          </span>
        </div>
      );
    }

    if (activeTab === 'gas') {
      return (
        <div className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] tabular-nums">
          <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">
            {b.label}
            {isMonthBucket ? ` (${b.daysInBucket} hr)` : ''}
          </span>
          <span className="text-orange-700 dark:text-orange-300 font-mono font-semibold">
            Pusat: {formatNum(Math.max(0, bucketF.gas_total ?? 0), 1)} m³{uSfx}
          </span>
          <span className="text-slate-700 dark:text-slate-300 font-mono">
            Prod: {formatNum(Math.max(0, bucketF.gas_produksi ?? 0), 1)} · Boiler:{' '}
            {formatNum(Math.max(0, bucketF.gas_boiler ?? 0), 1)}
          </span>
          <span className="text-[#475569] dark:text-slate-400 border-l border-slate-200 dark:border-slate-700/60 pl-2 font-mono">
            Avg/hr: {formatNum(Math.max(0, currentFormulasPerDay.gas_total ?? 0), 1)} m³/hr
            {currentCostsPerDay.gasCost !== null
              ? ` · ${formatRupiah(currentCostsPerDay.gasCost, true)}/hr`
              : ''}
          </span>
        </div>
      );
    }

    if (effectiveDetailChartMode === 'kvarh') {
      return (
        <div className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] tabular-nums">
          <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">
            {b.label}
            {isMonthBucket ? ` (${b.daysInBucket} hr)` : ''}
          </span>
          <span className="text-teal-700 dark:text-teal-300 font-mono font-semibold">
            LBI 1: {formatNum(Math.max(0, bucketF.elec_lbi1_kvarh ?? 0), 1)} · LBI 2:{' '}
            {formatNum(Math.max(0, bucketF.elec_lbi2_kvarh ?? 0), 1)} kVArh{uSfx}
          </span>
          <span className="text-[#475569] dark:text-slate-400 border-l border-slate-200 dark:border-slate-700/60 pl-2 font-mono">
            Avg/hr: {formatNum(Math.max(0, currentFormulasPerDay.elec_total_kvarh ?? 0), 1)} kVArh/hr
          </span>
        </div>
      );
    }

    return (
      <div className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] tabular-nums">
        <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">
          {b.label}
          {isMonthBucket ? ` (${b.daysInBucket} hr)` : ''}
        </span>
        <span className="text-emerald-700 dark:text-emerald-300 font-mono font-semibold">
          Total: {formatNum(Math.max(0, bucketF.elec_total_kwh ?? 0), 1)} kWh{uSfx}
        </span>
        <span className="text-slate-700 dark:text-slate-300 font-mono">
          LBI 2: {formatNum(Math.max(0, bucketF.elec_lbi2_kwh ?? 0), 1)} · LBI 1:{' '}
          {formatNum(Math.max(0, bucketF.elec_lbi1_kwh ?? 0), 1)}
        </span>
        <span className="text-[#475569] dark:text-slate-400 border-l border-slate-200 dark:border-slate-700/60 pl-2 font-mono">
          Avg/hr: {formatNum(Math.max(0, currentFormulasPerDay.elec_total_kwh ?? 0), 1)} kWh/hr
          {currentCostsPerDay.electricityCost !== null
            ? ` · ${formatRupiah(currentCostsPerDay.electricityCost, true)}/hr`
            : ''}
        </span>
      </div>
    );
  };

  const customFormulasForTab = useMemo(() => {
    const customList = formulas.filter((f) => f.role === 'custom');
    if (activeTab === 'overview') return customList;
    if (activeTab === 'air') return customList.filter((f) => f.utility === 'water');
    if (activeTab === 'gas') return customList.filter((f) => f.utility === 'gas');
    return customList.filter(
      (f) => f.utility === 'electricity_kwh' || f.utility === 'electricity_kvarh'
    );
  }, [formulas, activeTab]);

  // History Shift 3 per Tanggal (Kiri) + Rincian Detail (Kanan) — khusus data dalam [startDate, endDate]
  const historySessions = useMemo<HistorySessionGroup[]>(() => {
    const map = new Map<string, HistorySessionGroup>();
    for (const pt of inRangeEnergyHistory) {
      if (pt.shift !== 3) continue;
      if (activeTab !== 'overview') {
        const sub = classifyEnergySubCategory({
          code: pt.item_code,
          name: pt.item_name,
          group_name: pt.group_name,
          unit: pt.unit,
        });
        if (sub !== activeTab) continue;
      }
      const key = `${pt.log_date}__S3`;
      let grp = map.get(key);
      if (!grp) {
        grp = {
          key,
          logDate: pt.log_date,
          shift: pt.shift,
          submittedBy: pt.submitted_by,
          submittedAt: pt.submitted_at,
          sourceType: pt.source_type,
          rows: [],
          bahaya: 0,
          waspada: 0,
          off: 0,
        };
        map.set(key, grp);
      }
      grp.rows.push(pt);
      if (pt.status_isian === 'Bahaya') grp.bahaya += 1;
      else if (pt.status_isian === 'Waspada') grp.waspada += 1;
      else if (pt.status_isian === 'OFF') grp.off += 1;
    }

    return Array.from(map.values())
      .map((g) => ({ ...g, rows: [...g.rows].sort((a, b) => a.sort_order - b.sort_order) }))
      .sort((a, b) => b.logDate.localeCompare(a.logDate));
  }, [inRangeEnergyHistory, activeTab]);

  const activeSession = useMemo(() => {
    if (historySessions.length === 0) return null;
    if (selectedHistoryKey) {
      const found = historySessions.find((s) => s.key === selectedHistoryKey);
      if (found) return found;
    }
    return historySessions[0];
  }, [historySessions, selectedHistoryKey]);

  const [detailSearch, setDetailSearch] = useState('');
  const [detailSort, setDetailSort] = useState<
    TableSortState<'item' | 'value' | 'status' | 'note'> | null
  >(null);

  const handleDetailSort = (
    key: 'item' | 'value' | 'status' | 'note',
    dir?: SortDirection
  ) => {
    setDetailSort((prev) => toggleSortState(prev, key, dir));
  };

  const sortedSessionRows = useMemo(() => {
    const rows = activeSession?.rows || [];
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
        cmp = naturalCompare(`${a.item_name} ${a.item_code}`, `${b.item_name} ${b.item_code}`);
      } else if (detailSort.key === 'value') {
        cmp = naturalCompare(
          a.is_off ? -999999 : a.value ?? a.value_text ?? '',
          b.is_off ? -999999 : b.value ?? b.value_text ?? ''
        );
      } else if (detailSort.key === 'status') {
        cmp = naturalCompare(a.status_isian || '', b.status_isian || '');
      } else if (detailSort.key === 'note') {
        cmp = naturalCompare(a.catatan || '', b.catatan || '');
      }
      return applySortDirection(cmp, detailSort.dir);
    });
  }, [activeSession, detailSearch, detailSort]);

  const activeSessionHasNotes = useMemo(
    () => Boolean(activeSession?.rows.some((r) => Boolean(r.catatan?.trim()))),
    [activeSession]
  );

  const allEnergyItemIdsOnActiveDate = useMemo(() => {
    if (!activeSession) return [];
    return inRangeEnergyHistory
      .filter((pt) => pt.log_date === activeSession.logDate && pt.shift === 3)
      .map((pt) => pt.item_id);
  }, [activeSession, inRangeEnergyHistory]);

  // Export Laporan Excel Rekap Pemakaian Riil + Rata-rata/Hari + Estimasi Cost + Sumber Input
  const handleExportExcel = async () => {
    setExporting(true);
    try {
      const XLSX = await import('xlsx');
      const summaryRows = dailyBuckets.map((b) => ({
        Tanggal: b.logDate,
        Shift: 'Shift 3 (Harian)',
        'Total Air LBI (m³)': Number(Math.max(0, b.formulas.water_total ?? 0).toFixed(2)),
        'Air LBI 1 (m³)': Number(Math.max(0, b.formulas.water_lbi1 ?? 0).toFixed(2)),
        'Air LBI 2 / CJ (m³)': Number(Math.max(0, b.formulas.water_lbi2 ?? 0).toFixed(2)),
        'Total Gas LBI (m³)': Number(Math.max(0, b.formulas.gas_total ?? 0).toFixed(2)),
        'Gas Produksi (m³)': Number(Math.max(0, b.formulas.gas_produksi ?? 0).toFixed(2)),
        'Gas Boiler (m³)': Number(Math.max(0, b.formulas.gas_boiler ?? 0).toFixed(2)),
        'Total Listrik LBI (kWh)': Number(Math.max(0, b.formulas.elec_total_kwh ?? 0).toFixed(2)),
        'Listrik LBI 2 / CJ (kWh)': Number(Math.max(0, b.formulas.elec_lbi2_kwh ?? 0).toFixed(2)),
        'Listrik LBI 1 (kWh)': Number(Math.max(0, b.formulas.elec_lbi1_kwh ?? 0).toFixed(2)),
        'kWh BP (kWh)': Number(b.costs.electricityBpKwh.toFixed(2)),
        'kWh LBP (kWh)': Number(b.costs.electricityLbpKwh.toFixed(2)),
        'Reaktif LBI 1 (kVArh)': Number(Math.max(0, b.formulas.elec_lbi1_kvarh ?? 0).toFixed(2)),
        'Batas Aman LBI 1 (kVArh)': Number(b.costs.reactiveLbi1.safeLimitKvarh.toFixed(2)),
        'Cos Phi LBI 1': formatCosPhi(b.costs.reactiveLbi1.cosPhi),
        'Kelebihan LBI 1 (kVArh)': Number(b.costs.reactiveLbi1.excessKvarh.toFixed(2)),
        'Reaktif LBI 2 (kVArh)': Number(Math.max(0, b.formulas.elec_lbi2_kvarh ?? 0).toFixed(2)),
        'Batas Aman LBI 2 (kVArh)': Number(b.costs.reactiveLbi2.safeLimitKvarh.toFixed(2)),
        'Cos Phi LBI 2': formatCosPhi(b.costs.reactiveLbi2.cosPhi),
        'Kelebihan LBI 2 (kVArh)': Number(b.costs.reactiveLbi2.excessKvarh.toFixed(2)),
        'Denda Kelebihan kVArh (Rp)':
          b.costs.electricityKvarhCost !== null ? Math.round(b.costs.electricityKvarhCost) : '-',
        'Est. Biaya Air (Rp)': b.costs.waterCost !== null ? Math.round(b.costs.waterCost) : '-',
        'Est. Biaya Gas (Rp)': b.costs.gasCost !== null ? Math.round(b.costs.gasCost) : '-',
        'Est. Biaya Listrik (Rp)':
          b.costs.electricityCost !== null ? Math.round(b.costs.electricityCost) : '-',
        'Total Est. Biaya (Rp)': b.costs.totalCost !== null ? Math.round(b.costs.totalCost) : '-',
      }));

      summaryRows.push({
        Tanggal: `RATA-RATA / HARI (${intervalDays} hr)`,
        Shift: `${startDate} s/d ${endDate}`,
        'Total Air LBI (m³)': Number(Math.max(0, currentFormulasPerDay.water_total ?? 0).toFixed(2)),
        'Air LBI 1 (m³)': Number(Math.max(0, currentFormulasPerDay.water_lbi1 ?? 0).toFixed(2)),
        'Air LBI 2 / CJ (m³)': Number(Math.max(0, currentFormulasPerDay.water_lbi2 ?? 0).toFixed(2)),
        'Total Gas LBI (m³)': Number(Math.max(0, currentFormulasPerDay.gas_total ?? 0).toFixed(2)),
        'Gas Produksi (m³)': Number(Math.max(0, currentFormulasPerDay.gas_produksi ?? 0).toFixed(2)),
        'Gas Boiler (m³)': Number(Math.max(0, currentFormulasPerDay.gas_boiler ?? 0).toFixed(2)),
        'Total Listrik LBI (kWh)': Number(Math.max(0, currentFormulasPerDay.elec_total_kwh ?? 0).toFixed(2)),
        'Listrik LBI 2 / CJ (kWh)': Number(Math.max(0, currentFormulasPerDay.elec_lbi2_kwh ?? 0).toFixed(2)),
        'Listrik LBI 1 (kWh)': Number(Math.max(0, currentFormulasPerDay.elec_lbi1_kwh ?? 0).toFixed(2)),
        'kWh BP (kWh)': Number(currentCostsPerDay.electricityBpKwh.toFixed(2)),
        'kWh LBP (kWh)': Number(currentCostsPerDay.electricityLbpKwh.toFixed(2)),
        'Reaktif LBI 1 (kVArh)': Number(Math.max(0, currentFormulasPerDay.elec_lbi1_kvarh ?? 0).toFixed(2)),
        'Batas Aman LBI 1 (kVArh)': Number(currentCostsPerDay.reactiveLbi1.safeLimitKvarh.toFixed(2)),
        'Cos Phi LBI 1': formatCosPhi(currentCostsPerDay.reactiveLbi1.cosPhi),
        'Kelebihan LBI 1 (kVArh)': Number(currentCostsPerDay.reactiveLbi1.excessKvarh.toFixed(2)),
        'Reaktif LBI 2 (kVArh)': Number(Math.max(0, currentFormulasPerDay.elec_lbi2_kvarh ?? 0).toFixed(2)),
        'Batas Aman LBI 2 (kVArh)': Number(currentCostsPerDay.reactiveLbi2.safeLimitKvarh.toFixed(2)),
        'Cos Phi LBI 2': formatCosPhi(currentCostsPerDay.reactiveLbi2.cosPhi),
        'Kelebihan LBI 2 (kVArh)': Number(currentCostsPerDay.reactiveLbi2.excessKvarh.toFixed(2)),
        'Denda Kelebihan kVArh (Rp)':
          currentCostsPerDay.electricityKvarhCost !== null
            ? Math.round(currentCostsPerDay.electricityKvarhCost)
            : '-',
        'Est. Biaya Air (Rp)':
          currentCostsPerDay.waterCost !== null ? Math.round(currentCostsPerDay.waterCost) : '-',
        'Est. Biaya Gas (Rp)':
          currentCostsPerDay.gasCost !== null ? Math.round(currentCostsPerDay.gasCost) : '-',
        'Est. Biaya Listrik (Rp)':
          currentCostsPerDay.electricityCost !== null
            ? Math.round(currentCostsPerDay.electricityCost)
            : '-',
        'Total Est. Biaya (Rp)':
          currentCostsPerDay.totalCost !== null ? Math.round(currentCostsPerDay.totalCost) : '-',
      });

      const meterRows = liveMeters.map((m) => ({
        Kategori: m.subCategory.toUpperCase(),
        Kode: m.snap.code,
        'Nama Meter': m.snap.name,
        Grup: m.snap.group_name,
        Tarif: m.tariffBadge || '-',
        'Faktor CT': m.ctFactor,
        'Data Terupdate (Stand)': m.isOff ? 'OFF' : m.latestStand ?? m.valueText ?? '-',
        'Penggunaan Terakhir': m.latestRealUsage !== null ? Number(m.latestRealUsage.toFixed(2)) : '-',
        [`Total Periode (${startDate}..${endDate})`]: Number(m.periodRealUsage.toFixed(2)),
        [`Rata-rata / Hari (${intervalDays} hr)`]: Number(m.avgDailyUsage.toFixed(2)),
        Satuan: m.unit,
        Status: meterStatusLabel(m.status, m.valueText),
        'Sumber Input': m.sourceType,
        'Update Terakhir': m.logDate ? `${m.logDate} S${m.shift ?? '-'}` : '-',
        Catatan: m.catatan || '',
      }));

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Pemakaian Riil & Cost');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(meterRows), 'Detail Meteran');
      XLSX.writeFile(wb, `EMS_Energi_LBI_${startDate}_sd_${endDate}.xlsx`);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal export laporan Excel.');
    } finally {
      setExporting(false);
    }
  };

  // Hitung angka & proporsi % dari sumber kalkulasi terpusat (100% sinkron antara Total & Rata-rata/Hari)
  const wTot = Math.max(0, activeFormulas.water_total ?? 0);
  const wL1 = Math.max(0, activeFormulas.water_lbi1 ?? 0);
  const wL2 = Math.max(0, activeFormulas.water_lbi2 ?? 0);
  const wL1Pct = wTot > 0 ? Math.round((wL1 / wTot) * 100) : 0;
  const wL2Pct = wTot > 0 ? 100 - wL1Pct : 0;

  const gTot = Math.max(0, activeFormulas.gas_total ?? 0);
  const gProd = Math.max(0, activeFormulas.gas_produksi ?? 0);
  const gBoil = Math.max(0, activeFormulas.gas_boiler ?? 0);
  const gProdPct = gTot > 0 ? Math.max(0, Math.min(100, Math.round((gProd / gTot) * 100))) : 0;
  const gBoilPct = gTot > 0 ? Math.max(0, 100 - gProdPct) : 0;

  const eTot = Math.max(0, activeFormulas.elec_total_kwh ?? 0);
  const eL1 = Math.max(0, activeFormulas.elec_lbi1_kwh ?? 0);
  const eL2 = Math.max(0, activeFormulas.elec_lbi2_kwh ?? 0);
  const eKvarhTot = Math.max(0, activeFormulas.elec_total_kvarh ?? 0);
  const eL1Pct = eTot > 0 ? Math.round((eL1 / eTot) * 100) : 0;
  const eL2Pct = eTot > 0 ? 100 - eL1Pct : 0;

  // Nilai pasangan (Total vs Rata-rata/Hari) untuk indikator sekunder di setiap kartu
  const wTotPeriod = Math.max(0, currentFormulas.water_total ?? 0);
  const wAvgDay = Math.max(0, currentFormulasPerDay.water_total ?? 0);
  const gTotPeriod = Math.max(0, currentFormulas.gas_total ?? 0);
  const gAvgDay = Math.max(0, currentFormulasPerDay.gas_total ?? 0);
  const eTotPeriod = Math.max(0, currentFormulas.elec_total_kwh ?? 0);
  const eAvgDay = Math.max(0, currentFormulasPerDay.elec_total_kwh ?? 0);

  const waterDeltaPct =
    latestDayBucket && prevDayBucket
      ? calcPctDelta(latestDayBucket.formulas.water_total ?? 0, prevDayBucket.formulas.water_total)
      : null;
  const gasDeltaPct =
    latestDayBucket && prevDayBucket
      ? calcPctDelta(latestDayBucket.formulas.gas_total ?? 0, prevDayBucket.formulas.gas_total)
      : null;
  const elecDeltaPct =
    latestDayBucket && prevDayBucket
      ? calcPctDelta(
          latestDayBucket.formulas.elec_total_kwh ?? 0,
          prevDayBucket.formulas.elec_total_kwh
        )
      : null;

  return (
    <div className="space-y-4">
      <PrintHeader
        title={`Dashboard Monitoring Energi (${activeTab.toUpperCase()})`}
        formNo="FR.MTC.EMS"
        filterInfo={`Periode: ${rangeLabel} · Eksklusif Shift 3 · Mode: ${displayMode}`}
      />
      {/* ====================================================================
          TIER 1: CONTROL ROOM HEADER + TOP BAR NAVIGASI (OVERVIEW | AIR | GAS | LISTRIK)
      ==================================================================== */}
      <div className="print:hidden bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-3 shadow-[var(--shadow-luxury-card)]">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-1 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60">
              <button
                type="button"
                onClick={onSwitchToSuhu}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <FlaticonIcon name="thermometer-half" size="xs" />
                Suhu
              </button>
              <button
                type="button"
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-[#1e293b] text-[#0f172a] dark:text-[#f8fafc] border border-amber-400/60 dark:border-[#f59e0b]/40 flex items-center gap-1.5"
              >
                <FlaticonIcon name="pulse" variant="sr" size="xs" className="text-amber-700 dark:text-amber-300" />
                Energi
              </button>
            </div>

            <nav
              aria-label="Navigasi Utilitas Energi"
              className="inline-flex flex-wrap items-center gap-1 pl-1.5 border-l border-slate-200 dark:border-slate-700/60"
            >
              {(
                [
                  { id: 'overview', label: 'Overview', accent: 'border-amber-400/60 dark:border-[#f59e0b]/40 text-[#0f172a] dark:text-[#f8fafc]' },
                  { id: 'air', label: 'Air', accent: 'border-sky-400/55 text-sky-700 dark:text-sky-300' },
                  { id: 'gas', label: 'Gas', accent: 'border-orange-500/60 dark:border-orange-400/55 text-orange-700 dark:text-orange-300' },
                  { id: 'listrik', label: 'Listrik', accent: 'border-emerald-400/55 text-emerald-700 dark:text-emerald-300' },
                ] as Array<{ id: EnergyEmsTab; label: string; accent: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id);
                    setFocusedMeterCode('');
                    setDetailChartMode('volume');
                    setSelectedHistoryKey(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                    activeTab === tab.id
                      ? `bg-slate-100 dark:bg-[#1e293b] ${tab.accent}`
                      : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          </div>

          {/* Status Real-Time SCADA + Penanda Eksklusif Shift 3 */}
          <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
            <button
              type="button"
              onClick={() => triggerAutoLightPrint()}
              title="Cetak / Export PDF"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-amber-500/60 hover:text-amber-800 dark:hover:text-amber-300 font-medium cursor-pointer transition-colors"
            >
              <FlaticonIcon name="print" size="xs" />
              <span>Cetak / PDF</span>
            </button>
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 font-medium">
              Eksklusif Shift 3
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-semibold border ${
                systemHealth.liveState === 'LIVE'
                  ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                  : systemHealth.liveState === 'DELAYED'
                  ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-500/35 text-amber-800 dark:text-amber-300'
                  : 'bg-slate-100/80 dark:bg-white/[0.05] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  systemHealth.liveState === 'LIVE'
                    ? 'bg-emerald-400'
                    : systemHealth.liveState === 'DELAYED'
                    ? 'bg-amber-400'
                    : 'bg-[#71717A]'
                }`}
              />
              {systemHealth.liveState}
            </span>

            <span className="px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 font-mono text-slate-700 dark:text-slate-300">
              {wibTimeShort} WIB · {todayWib}
            </span>

            <span
              className={`px-2.5 py-1 rounded-lg border font-medium ${
                systemHealth.alarms > 0
                  ? 'bg-red-50 dark:bg-red-500/15 border-red-500/35 text-red-700 dark:text-red-300'
                  : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {systemHealth.alarms > 0
                ? `${systemHealth.alarms} Meter Bermasalah`
                : `${systemHealth.online}/${systemHealth.total} Meter Normal`}
            </span>
          </div>
        </div>

        {/* Baris 2: Interval (1D..1Y + Custom) + Toggle 3 Mode (Penggunaan | Cost | Gabungan) + Tarif & CT + Export */}
        <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {TELEMETRY_INTERVAL_OPTIONS.map((iv) => (
              <button
                key={iv.key}
                type="button"
                onClick={() => {
                  onIntervalKeyChange(iv.key);
                  setSelectedHistoryKey(null);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-medium border cursor-pointer transition-colors ${
                  intervalKey === iv.key
                    ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                    : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                {iv.label}
              </button>
            ))}

            {intervalKey === 'custom' ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <DateNavigator
                  value={customStart}
                  onChange={(next) => {
                    if (isValidIsoDate(next)) onCustomStartChange(next);
                    setSelectedHistoryKey(null);
                  }}
                  ariaLabel="Tanggal mulai"
                />
                <span className="text-[10px] text-slate-500 dark:text-slate-400">s/d</span>
                <DateNavigator
                  value={customEnd}
                  onChange={(next) => {
                    if (isValidIsoDate(next)) onCustomEndChange(next);
                    setSelectedHistoryKey(null);
                  }}
                  ariaLabel="Tanggal akhir"
                />
              </div>
            ) : (
              <DateNavigator
                value={selectedDate}
                onChange={(next) => {
                  onSelectedDateChange(isValidIsoDate(next) ? next : todayWib);
                  setSelectedHistoryKey(null);
                }}
                ariaLabel="Pilih tanggal akhir monitoring energi"
              />
            )}

            {/* Toggle 3 Mode Tampilan Energi: Penggunaan (Default) | Cost (Rp) | Gabungan */}
            <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 ml-1">
              {(
                [
                  { id: 'usage', label: 'Penggunaan' },
                  { id: 'cost', label: 'Cost (Rp)' },
                  { id: 'both', label: 'Gabungan' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setDisplayMode(m.id)}
                  className={`px-2.5 py-0.5 rounded-md text-[10px] font-medium cursor-pointer transition-colors ${
                    displayMode === m.id
                      ? 'bg-white dark:bg-[#182234] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                      : 'text-slate-500 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-slate-100'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {/* Opsi Basis Tampilan: Total Periode | Rata-rata / Hari */}
            <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60">
              {(
                [
                  { id: 'total', label: `Total (${intervalDays} hr)` },
                  { id: 'daily_avg', label: 'Rata-rata / Hari' },
                ] as const
              ).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setMetricBasis(b.id)}
                  className={`px-2.5 py-0.5 rounded-md text-[10px] font-medium cursor-pointer transition-colors ${
                    metricBasis === b.id
                      ? 'bg-white dark:bg-[#182234] text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
                      : 'text-slate-500 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-slate-100'
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => openSettings('tariffs')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium border cursor-pointer transition-colors ${
                costActive
                  ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55'
              }`}
            >
              <span>Tarif BP/LBP/kVArh</span>
              <CostInfoBadge onClick={() => openSettings('tariffs')} />
            </button>

            <button
              type="button"
              onClick={() => openSettings('ct_factors')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer transition-colors"
            >
              Faktor CT
            </button>

            <button
              type="button"
              onClick={() => openSettings('formulas')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer transition-colors"
            >
              <FlaticonIcon name="settings-sliders" size="xs" />
              Custom Rumus
            </button>

            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportExcel()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 hover:border-emerald-500/45 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer transition-colors disabled:opacity-50"
            >
              <FlaticonIcon name="file-excel" size="xs" />
              {exporting ? 'Export...' : 'Export Excel'}
            </button>
          </div>
        </div>
      </div>

      {/* Info Transparan bila baru tersedia 1 hari Shift 3 (belum ada H-1 untuk dihitung selisih) */}
      {!loadingHistory && dailyBuckets.length > 0 && !energyMetrics.hasBaselineComparison && (
        <div className="px-3.5 py-2.5 rounded-xl bg-sky-50 dark:bg-sky-500/15 border border-sky-500/30 text-xs text-sky-700 dark:text-sky-300 flex flex-wrap items-center justify-between gap-2">
          <span>
            Saat ini baru tercatat <strong>1 hari Shift 3 ({dailyBuckets[0].logDate})</strong> tanpa data pembanding sebelum <strong>{startDate}</strong>. Pemakaian riil (Stand Sekarang − Stand Sebelumnya) bernilai <strong>0</strong> hingga data Shift 3 pembanding tersedia; nilai meteran aktual tetap dapat dipantau pada kolom <strong>Data Terupdate</strong> di bawah.
          </span>
        </div>
      )}

      {historyError && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/35 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
          <span>
            Gagal memuat histori energi:{' '}
            {historyError instanceof Error ? historyError.message : 'Kesalahan jaringan'}
          </span>
        </div>
      )}

      {/* ====================================================================
          HALAMAN 1: OVERVIEW UTILITAS (3 HERO KPI CARDS KLIKABLE + KURVA + RANKING + ALARM)
      ==================================================================== */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
            {/* HERO CARD 1: WATER TOTAL LBI */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => setActiveTab('air')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveTab('air');
                }
              }}
              className="group text-left bg-white dark:bg-[#152033] hover:bg-sky-50/70 dark:hover:bg-[#121722] rounded-2xl border border-sky-500/30 hover:border-sky-400/60 p-4 transition-colors cursor-pointer flex flex-col justify-between gap-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-sky-400" />
                    <span className="text-xs font-semibold text-sky-700 dark:text-sky-300">Water</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {isDailyAvgMode
                        ? `Rata-rata/Hari (${intervalDays} hr · ${rangeLabel})`
                        : `Delta (${rangeLabel})`}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5 mt-1.5">
                    <span className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc]">
                      {displayMode === 'cost'
                        ? activeCosts.waterCost !== null
                          ? formatRupiah(activeCosts.waterCost, true)
                          : 'Rp —'
                        : formatNum(wTot, 1)}
                    </span>
                    <span className="text-sm font-medium text-[#475569] dark:text-slate-400">
                      {displayMode === 'cost' ? unitSuffix : `m³${unitSuffix}`}
                    </span>
                  </div>
                  {displayMode === 'both' && (
                    <p className="text-xs font-mono font-semibold text-sky-700 dark:text-sky-300 mt-0.5 tabular-nums">
                      {activeCosts.waterCost !== null
                        ? `${formatRupiah(activeCosts.waterCost)}${unitSuffix}`
                        : 'Tarif Air belum diisi'}
                    </p>
                  )}
                  <p className="text-[11px] font-mono text-slate-700 dark:text-slate-300 mt-1 tabular-nums">
                    {isDailyAvgMode ? (
                      <>
                        Total {intervalDays} hr: <span className="text-sky-700 dark:text-sky-300">{formatNum(wTotPeriod, 1)} m³</span>
                        {currentCosts.waterCost !== null && ` · ${formatRupiah(currentCosts.waterCost, true)}`}
                      </>
                    ) : (
                      <>
                        Rata-rata/hr: <span className="text-sky-700 dark:text-sky-300">{formatNum(wAvgDay, 1)} m³/hr</span>
                        {currentCostsPerDay.waterCost !== null && ` · ${formatRupiah(currentCostsPerDay.waterCost, true)}/hr`}
                      </>
                    )}
                  </p>
                  <p className="text-[10px] mt-0.5 tabular-nums">
                    {waterDeltaPct !== null ? (
                      <span className={waterDeltaPct > 0 ? 'text-amber-800 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400'}>
                        {waterDeltaPct > 0 ? '▲ +' : '▼ '}
                        {waterDeltaPct.toFixed(1)}% vs hari lalu
                      </span>
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">Shift 3 · {dailyBuckets.length} hari tercatat</span>
                    )}
                  </p>
                </div>
                <MiniHeroSparkline
                  values={timeline.map((b) =>
                    Math.max(0, (isDailyAvgMode ? b.formulasPerDay.water_total : b.formulas.water_total) ?? 0)
                  )}
                  color="#38BDF8"
                />
              </div>

              <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 grid grid-cols-2 gap-2 text-xs tabular-nums">
                <div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">LBI 1</p>
                  <p className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                    {displayMode === 'cost'
                      ? `${formatRupiah(activeCosts.waterLbi1Cost, true)}${unitSuffix}`
                      : `${formatNum(wL1, 1)} m³${unitSuffix}`}
                    <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400 ml-1">({wL1Pct}%)</span>
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">LBI 2 (CJ)</p>
                  <p className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                    {displayMode === 'cost'
                      ? `${formatRupiah(activeCosts.waterLbi2Cost, true)}${unitSuffix}`
                      : `${formatNum(wL2, 1)} m³${unitSuffix}`}
                    <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400 ml-1">({wL2Pct}%)</span>
                  </p>
                </div>
              </div>
            </div>

            {/* HERO CARD 2: GAS TOTAL LBI */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => setActiveTab('gas')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveTab('gas');
                }
              }}
              className="group text-left bg-white dark:bg-[#152033] hover:bg-orange-50/70 dark:hover:bg-[#171412] rounded-2xl border border-orange-500/30 hover:border-orange-400/60 p-4 transition-colors cursor-pointer flex flex-col justify-between gap-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-orange-400" />
                    <span className="text-xs font-semibold text-orange-700 dark:text-orange-300">Gas</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {isDailyAvgMode
                        ? `Rata-rata/Hari (${intervalDays} hr · ${rangeLabel})`
                        : `Delta Pusat (${rangeLabel})`}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5 mt-1.5">
                    <span className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc]">
                      {displayMode === 'cost'
                        ? activeCosts.gasCost !== null
                          ? formatRupiah(activeCosts.gasCost, true)
                          : 'Rp —'
                        : formatNum(gTot, 1)}
                    </span>
                    <span className="text-sm font-medium text-[#475569] dark:text-slate-400">
                      {displayMode === 'cost' ? unitSuffix : `m³${unitSuffix}`}
                    </span>
                  </div>
                  {displayMode === 'both' && (
                    <p className="text-xs font-mono font-semibold text-orange-700 dark:text-orange-300 mt-0.5 tabular-nums">
                      {activeCosts.gasCost !== null
                        ? `${formatRupiah(activeCosts.gasCost)}${unitSuffix}`
                        : 'Tarif Gas belum diisi'}
                    </p>
                  )}
                  <p className="text-[11px] font-mono text-slate-700 dark:text-slate-300 mt-1 tabular-nums">
                    {isDailyAvgMode ? (
                      <>
                        Total {intervalDays} hr: <span className="text-orange-700 dark:text-orange-300">{formatNum(gTotPeriod, 1)} m³</span>
                        {currentCosts.gasCost !== null && ` · ${formatRupiah(currentCosts.gasCost, true)}`}
                      </>
                    ) : (
                      <>
                        Rata-rata/hr: <span className="text-orange-700 dark:text-orange-300">{formatNum(gAvgDay, 1)} m³/hr</span>
                        {currentCostsPerDay.gasCost !== null && ` · ${formatRupiah(currentCostsPerDay.gasCost, true)}/hr`}
                      </>
                    )}
                  </p>
                  <p className="text-[10px] mt-0.5 tabular-nums">
                    {gasDeltaPct !== null ? (
                      <span className={gasDeltaPct > 0 ? 'text-amber-800 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400'}>
                        {gasDeltaPct > 0 ? '▲ +' : '▼ '}
                        {gasDeltaPct.toFixed(1)}% vs hari lalu
                      </span>
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">Shift 3 · {dailyBuckets.length} hari tercatat</span>
                    )}
                  </p>
                </div>
                <MiniHeroSparkline
                  values={timeline.map((b) =>
                    Math.max(0, (isDailyAvgMode ? b.formulasPerDay.gas_total : b.formulas.gas_total) ?? 0)
                  )}
                  color="#FB923C"
                />
              </div>

              <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 grid grid-cols-2 gap-2 text-xs tabular-nums">
                <div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">Produksi</p>
                  <p className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                    {displayMode === 'cost'
                      ? `${formatRupiah(activeCosts.gasProduksiCost, true)}${unitSuffix}`
                      : `${formatNum(gProd, 1)} m³${unitSuffix}`}
                    <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400 ml-1">({gProdPct}%)</span>
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">Boiler (CJ + LBI 1)</p>
                  <p className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                    {displayMode === 'cost'
                      ? `${formatRupiah(activeCosts.gasBoilerCost, true)}${unitSuffix}`
                      : `${formatNum(gBoil, 1)} m³${unitSuffix}`}
                    <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400 ml-1">({gBoilPct}%)</span>
                  </p>
                </div>
              </div>
            </div>

            {/* HERO CARD 3: ELECTRICITY TOTAL LBI */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => setActiveTab('listrik')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveTab('listrik');
                }
              }}
              className="group text-left bg-white dark:bg-[#152033] hover:bg-emerald-50/70 dark:hover:bg-[#101A17] rounded-2xl border border-emerald-500/30 hover:border-emerald-400/60 p-4 transition-colors cursor-pointer flex flex-col justify-between gap-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                    <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">Electricity</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {isDailyAvgMode
                        ? `Rata-rata/Hari (${intervalDays} hr · ${rangeLabel})`
                        : `Delta LBI (${rangeLabel})`}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5 mt-1.5">
                    <span className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc]">
                      {displayMode === 'cost'
                        ? activeCosts.electricityCost !== null
                          ? formatRupiah(activeCosts.electricityCost, true)
                          : 'Rp —'
                        : formatNum(eTot, 0)}
                    </span>
                    <span className="text-sm font-medium text-[#475569] dark:text-slate-400">
                      {displayMode === 'cost' ? unitSuffix : `kWh${unitSuffix}`}
                    </span>
                  </div>
                  {displayMode === 'both' && (
                    <p className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-300 mt-0.5 tabular-nums">
                      {activeCosts.electricityCost !== null
                        ? `${formatRupiah(activeCosts.electricityCost)}${unitSuffix}`
                        : 'Tarif BP/LBP/kVArh belum diisi'}
                    </p>
                  )}
                  <p className="text-[11px] font-mono text-slate-700 dark:text-slate-300 mt-1 tabular-nums">
                    {isDailyAvgMode ? (
                      <>
                        Total {intervalDays} hr: <span className="text-emerald-700 dark:text-emerald-300">{formatNum(eTotPeriod, 0)} kWh</span>
                        {currentCosts.electricityCost !== null && ` · ${formatRupiah(currentCosts.electricityCost, true)}`}
                      </>
                    ) : (
                      <>
                        Rata-rata/hr: <span className="text-emerald-700 dark:text-emerald-300">{formatNum(eAvgDay, 0)} kWh/hr</span>
                        {currentCostsPerDay.electricityCost !== null && ` · ${formatRupiah(currentCostsPerDay.electricityCost, true)}/hr`}
                      </>
                    )}
                  </p>
                  <p className="text-[10px] mt-0.5 tabular-nums flex flex-wrap items-center gap-2">
                    {elecDeltaPct !== null ? (
                      <span className={elecDeltaPct > 0 ? 'text-amber-800 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400'}>
                        {elecDeltaPct > 0 ? '▲ +' : '▼ '}
                        {elecDeltaPct.toFixed(1)}% vs hari lalu
                      </span>
                    ) : (
                      <span className="text-teal-700 dark:text-teal-300 font-mono">
                        Reaktif: {formatNum(eKvarhTot, 1)} kVArh{unitSuffix}
                      </span>
                    )}
                  </p>
                </div>
                <MiniHeroSparkline
                  values={timeline.map((b) =>
                    Math.max(
                      0,
                      (isDailyAvgMode ? b.formulasPerDay.elec_total_kwh : b.formulas.elec_total_kwh) ?? 0
                    )
                  )}
                  color="#10B981"
                />
              </div>

              <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 grid grid-cols-2 gap-2 text-xs tabular-nums">
                <div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">LBI 2 (CJ)</p>
                  <p className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                    {displayMode === 'cost'
                      ? `${formatRupiah(activeCosts.electricityLbi2KwhCost, true)}${unitSuffix}`
                      : `${formatNum(eL2, 0)} kWh${unitSuffix}`}
                    <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400 ml-1">({eL2Pct}%)</span>
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">LBI 1</p>
                  <p className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                    {displayMode === 'cost'
                      ? `${formatRupiah(activeCosts.electricityLbi1KwhCost, true)}${unitSuffix}`
                      : `${formatNum(eL1, 0)} kWh${unitSuffix}`}
                    <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400 ml-1">({eL1Pct}%)</span>
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* BARIS 2: KURVA TREN / COST ESTIMASI (8 COL) + TOTAL COST & DISTRIBUSI 2-SEGMEN (4 COL) */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5">
            <div className="xl:col-span-8 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                    {overviewChartIsCost
                      ? `Kurva Cost Estimasi Utilitas (Rp) · Shift 3 (${rangeLabel})`
                      : `Trend Pemakaian Riil Utilitas · Shift 3 (${rangeLabel})`}
                  </p>
                  <CostInfoBadge onClick={() => openSettings('tariffs')} />
                </div>

                {!overviewChartIsCost && (
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setTrendScaleMode('relative')}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        trendScaleMode === 'relative'
                          ? 'bg-white dark:bg-[#182234] text-[#0f172a] dark:text-[#f8fafc]'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Relative (%)
                    </button>
                    <button
                      type="button"
                      onClick={() => setTrendScaleMode('absolute')}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        trendScaleMode === 'absolute'
                          ? 'bg-white dark:bg-[#182234] text-[#0f172a] dark:text-[#f8fafc]'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Absolute
                    </button>
                  </div>
                )}
              </div>

              {loadingHistory ? (
                <SkeletonCard lines={5} />
              ) : overviewChartIsCost && !costActive ? (
                <div className="min-h-[250px] rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-dashed border-slate-200 dark:border-slate-700/60 p-6 flex flex-col items-center justify-center text-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 flex items-center justify-center text-sm font-bold">
                    i
                  </div>
                  <div className="max-w-md space-y-1">
                    <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                      Kurva Cost Estimasi Menunggu Nilai Tarif Rupiah
                    </p>
                    <p className="text-[11px] text-[#475569] dark:text-slate-400 leading-relaxed">{COST_INFO_TOOLTIP}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openSettings('tariffs')}
                    className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 hover:border-[#D4AF37]/75 cursor-pointer transition-colors"
                  >
                    Isi Tarif BP / LBP / kVArh / Air / Gas
                  </button>
                </div>
              ) : (
                <InteractiveAreaLineChart
                  series={overviewChartSeries}
                  unit={
                    overviewChartIsCost ? `Rp${unitSuffix}` : trendScaleMode === 'relative' ? '%' : ''
                  }
                  height={250}
                  renderActiveTooltip={renderOverviewTooltip}
                  emptyMessage={`Belum ada data Shift 3 energi pada rentang ${startDate} – ${endDate}.`}
                />
              )}
            </div>

            <div className="xl:col-span-4 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 flex flex-col justify-between gap-3">
              <div className="p-3 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400 inline-flex items-center gap-1.5">
                    <span className="font-mono tabular-nums">
                      {isDailyAvgMode
                        ? `Rata-rata Cost / Hari (${intervalDays} hr · ${rangeLabel})`
                        : `Total Cost (${rangeLabel})`}
                    </span>
                    <CostInfoBadge onClick={() => openSettings('tariffs')} />
                  </span>
                  <button
                    type="button"
                    onClick={() => openSettings('tariffs')}
                    className="text-[10px] text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                  >
                    {costActive ? 'Ubah Tarif' : 'Isi Tarif'}
                  </button>
                </div>
                <p
                  className={`text-xl font-semibold font-mono tabular-nums ${
                    activeCosts.totalCost !== null ? 'text-[#0f172a] dark:text-[#f8fafc]' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {activeCosts.totalCost !== null
                    ? `${formatRupiah(activeCosts.totalCost)}${unitSuffix}`
                    : 'Rp — (Tarif belum diisi)'}
                </p>
                {currentCosts.totalCost !== null && (
                  <p className="text-[11px] font-mono tabular-nums text-amber-700 dark:text-amber-300">
                    {isDailyAvgMode
                      ? `Total ${intervalDays} hr: ${formatRupiah(currentCosts.totalCost)}`
                      : `Rata-rata/hari: ${formatRupiah(currentCostsPerDay.totalCost)}/hr`}
                  </p>
                )}
                {costActive && (
                  <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono tabular-nums text-[#475569] dark:text-slate-400">
                    {activeCosts.waterCost !== null && (
                      <span className="text-sky-700 dark:text-sky-300">
                        Air: {formatRupiah(activeCosts.waterCost, true)}{unitSuffix}
                      </span>
                    )}
                    {activeCosts.gasCost !== null && (
                      <span className="text-orange-700 dark:text-orange-300">
                        Gas: {formatRupiah(activeCosts.gasCost, true)}{unitSuffix}
                      </span>
                    )}
                    {activeCosts.electricityCost !== null && (
                      <span className="text-emerald-700 dark:text-emerald-300">
                        Listrik: {formatRupiah(activeCosts.electricityCost, true)}{unitSuffix}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                    Distribusi Penggunaan{' '}
                    <span className="text-[10px] font-mono font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                      ({rangeLabel})
                    </span>
                  </p>
                  <div className="inline-flex items-center gap-1 text-[10px]">
                    {(
                      [
                        { id: 'electricity', label: 'Listrik' },
                        { id: 'water', label: 'Air' },
                        { id: 'gas', label: 'Gas' },
                      ] as const
                    ).map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => setDonutUtility(d.id)}
                        className={`px-2 py-0.5 rounded border cursor-pointer ${
                          donutUtility === d.id
                            ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-[#0f172a] dark:text-[#f8fafc]'
                            : 'border-slate-200 dark:border-slate-700/60 text-slate-500 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-slate-100'
                        }`}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>

                <InteractiveDonutChart
                  segments={overviewDonut.segments}
                  centerValue={formatNum(overviewDonut.total, 0)}
                  centerLabel={`${isDailyAvgMode ? 'Avg' : 'Total'} ${overviewDonut.unit}`}
                  valueFormatter={(v) => `${formatNum(v, 1)} ${overviewDonut.unit}`}
                />
              </div>
            </div>
          </div>

          {/* BARIS 3: TOP KONSUMSI AREA (4 COL) + ALARM & EVENT TERBARU (5 COL) + STATUS SISTEM (3 COL) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
            <div className="lg:col-span-4 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">Top Konsumsi Area (Listrik)</p>
                <button
                  type="button"
                  onClick={() => setActiveTab('listrik')}
                  className="text-[11px] text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                >
                  Lihat Detail →
                </button>
              </div>
              <div className="space-y-2.5">
                {topElectricAreas.slice(0, 5).map((area) => (
                  <button
                    key={area.key}
                    type="button"
                    onClick={() => setActiveTab('listrik')}
                    className="w-full text-left space-y-1 cursor-pointer group"
                  >
                    <div className="flex items-center justify-between text-[11px] tabular-nums">
                      <span className="text-slate-700 dark:text-slate-300 group-hover:text-slate-900 dark:group-hover:text-[#F8FAFC] truncate">
                        {area.label}
                      </span>
                      <span className="font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                        {formatNum(area.value, 0)} kWh{unitSuffix} ({area.pct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100/80 dark:bg-white/[0.05] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.max(4, Math.min(100, area.pct))}%`,
                          backgroundColor: area.color,
                        }}
                      />
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-1.5">
                  <FlaticonIcon
                    name="bell"
                    variant="sr"
                    size="xs"
                    className={systemHealth.alarms > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}
                  />
                  Alarm &amp; Event Terbaru
                </p>
                <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {systemHealth.alarms} aktif
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="text-[10px] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/60">
                    <tr>
                      <th className="py-1.5 pr-2 font-medium">Waktu</th>
                      <th className="py-1.5 pr-2 font-medium">Titik Meteran</th>
                      <th className="py-1.5 pr-2 font-medium">Jenis</th>
                      <th className="py-1.5 text-right font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                    {recentAlarms.map((ev) => (
                      <tr
                        key={ev.code}
                        onClick={() => {
                          setActiveTab(ev.subCategory);
                          setFocusedMeterCode(ev.code);
                        }}
                        className="hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
                      >
                        <td className="py-2 pr-2 font-mono text-[11px] tabular-nums text-[#475569] dark:text-slate-400 whitespace-nowrap">
                          {ev.time}
                        </td>
                        <td className="py-2 pr-2 font-medium text-[#0f172a] dark:text-[#f8fafc] truncate max-w-[145px]">
                          {ev.name}
                        </td>
                        <td className="py-2 pr-2 text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {ev.kind}
                        </td>
                        <td className="py-2 text-right whitespace-nowrap">
                          <StatusBadge
                            tone={statusToTone(ev.status)}
                            label={ev.status === 'Bahaya' ? 'Aktif' : ev.status || 'Normal'}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-3 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-2.5">
                <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">Status Sistem</p>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] tabular-nums">
                    <span className="text-[#475569] dark:text-slate-400">Koneksi Meteran</span>
                    <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                      {systemHealth.onlinePct}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100/80 dark:bg-white/[0.05] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-400"
                      style={{ width: `${systemHealth.onlinePct}%` }}
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between text-[11px] tabular-nums">
                  <span className="text-[#475569] dark:text-slate-400">Update Shift 3 Terakhir</span>
                  <span className="font-mono text-slate-700 dark:text-slate-200">
                    {systemHealth.latestDate ? formatShortDate(systemHealth.latestDate) : '—'}
                  </span>
                </div>
              </div>

              {customFormulasForTab.length > 0 && (
                <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-medium text-[#475569] dark:text-slate-400">
                      Metrik Custom / Referensi
                    </span>
                    <button
                      type="button"
                      onClick={() => openSettings('formulas')}
                      className="text-[10px] text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                    >
                      Edit
                    </button>
                  </div>
                  {customFormulasForTab.slice(0, 3).map((cf) => (
                    <div
                      key={cf.id}
                      className="flex items-center justify-between gap-2 text-[11px] tabular-nums"
                    >
                      <span className="text-slate-700 dark:text-slate-300 truncate">{cf.name}</span>
                      <span className="font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc] shrink-0">
                        {formatNum(activeFormulas[cf.id], 1)} {cf.unit}{unitSuffix}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          HALAMAN 2–4: DETAIL AIR / GAS / LISTRIK (SCADA LAYOUT KONSISTEN)
      ==================================================================== */}
      {activeTab !== 'overview' && (
        <div className="space-y-4">
          {/* BARIS 1: HIGHLIGHT GRID BOX UTAMA */}
          {activeTab === 'air' && (
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-sky-500/30 p-3.5">
                <p className="text-[11px] text-sky-700 dark:text-sky-300 font-medium">
                  {isDailyAvgMode ? 'Rata-rata Water LBI / Hari' : 'Total Water LBI'} ·{' '}
                  <span className="font-mono text-slate-500 dark:text-slate-400">{rangeLabel}</span>
                </p>
                <p className="text-2xl font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc] mt-1">
                  {displayMode === 'cost'
                    ? `${formatRupiah(activeCosts.waterCost, true)}${unitSuffix}`
                    : `${formatNum(wTot, 1)} `}
                  {displayMode !== 'cost' && (
                    <span className="text-xs text-[#475569] dark:text-slate-400">m³{unitSuffix}</span>
                  )}
                </p>
                {displayMode === 'both' && (
                  <p className="text-[11px] font-mono text-sky-700 dark:text-sky-300 mt-0.5">
                    {formatRupiah(activeCosts.waterCost)}{unitSuffix}
                  </p>
                )}
                <p className="text-[10px] font-mono text-slate-700 dark:text-slate-300 mt-0.5 tabular-nums">
                  {isDailyAvgMode
                    ? `Total ${intervalDays} hr: ${formatNum(wTotPeriod, 1)} m³`
                    : `Rata-rata/hr: ${formatNum(wAvgDay, 1)} m³/hr`}
                </p>
              </div>
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5">
                <p className="text-[11px] text-[#475569] dark:text-slate-400">Produksi LBI 1</p>
                <p className="text-2xl font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc] mt-1">
                  {displayMode === 'cost'
                    ? `${formatRupiah(activeCosts.waterLbi1Cost, true)}${unitSuffix}`
                    : `${formatNum(wL1, 1)} `}
                  {displayMode !== 'cost' && (
                    <span className="text-xs text-[#475569] dark:text-slate-400">m³{unitSuffix}</span>
                  )}
                </p>
                {displayMode === 'both' && (
                  <p className="text-[11px] font-mono text-sky-700 dark:text-sky-300 mt-0.5">
                    {formatRupiah(activeCosts.waterLbi1Cost)}{unitSuffix}
                  </p>
                )}
                <p className="text-[10px] text-sky-700 dark:text-sky-300 mt-0.5 tabular-nums">
                  {wL1Pct}% · Avg {formatNum(Math.max(0, currentFormulasPerDay.water_lbi1 ?? 0), 1)} m³/hr
                </p>
              </div>
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5">
                <p className="text-[11px] text-[#475569] dark:text-slate-400">Produksi LBI 2 (CJ)</p>
                <p className="text-2xl font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc] mt-1">
                  {displayMode === 'cost'
                    ? `${formatRupiah(activeCosts.waterLbi2Cost, true)}${unitSuffix}`
                    : `${formatNum(wL2, 1)} `}
                  {displayMode !== 'cost' && (
                    <span className="text-xs text-[#475569] dark:text-slate-400">m³{unitSuffix}</span>
                  )}
                </p>
                {displayMode === 'both' && (
                  <p className="text-[11px] font-mono text-cyan-700 dark:text-cyan-300 mt-0.5">
                    {formatRupiah(activeCosts.waterLbi2Cost)}{unitSuffix}
                  </p>
                )}
                <p className="text-[10px] text-cyan-700 dark:text-cyan-300 mt-0.5 tabular-nums">
                  {wL2Pct}% · Avg {formatNum(Math.max(0, currentFormulasPerDay.water_lbi2 ?? 0), 1)} m³/hr
                </p>
              </div>
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5">
                <div className="flex items-center justify-between gap-1">
                  <p className="text-[11px] text-[#475569] dark:text-slate-400 inline-flex items-center gap-1.5">
                    <span>
                      {isDailyAvgMode ? 'Rata-rata Cost Air / Hari' : 'Estimasi Cost Air'} (
                      <span className="font-mono">{rangeLabel}</span>)
                    </span>
                    <CostInfoBadge onClick={() => openSettings('tariffs')} />
                  </p>
                  <button
                    type="button"
                    onClick={() => openSettings('tariffs')}
                    className="text-[10px] text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                  >
                    Tarif
                  </button>
                </div>
                <p className="text-xl font-semibold font-mono tabular-nums text-sky-700 dark:text-sky-300 mt-1 truncate">
                  {activeCosts.waterCost !== null
                    ? `${formatRupiah(activeCosts.waterCost)}${unitSuffix}`
                    : 'Rp —'}
                </p>
                <p className="text-[10px] text-slate-700 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                  {currentCosts.waterCost !== null
                    ? isDailyAvgMode
                      ? `Total ${intervalDays} hr: ${formatRupiah(currentCosts.waterCost, true)}`
                      : `Rata-rata/hr: ${formatRupiah(currentCostsPerDay.waterCost, true)}/hr`
                    : tariffs.waterPerM3
                    ? `Tarif: ${formatRupiah(tariffs.waterPerM3)} / m³`
                    : 'Masukkan tarif Rp/m³'}
                </p>
              </div>
            </div>
          )}

          {activeTab === 'gas' && (
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-orange-500/30 p-3.5">
                <p className="text-[11px] text-orange-700 dark:text-orange-300 font-medium">
                  {isDailyAvgMode ? 'Rata-rata Gas LBI / Hari' : 'Total Gas LBI (Pusat)'} ·{' '}
                  <span className="font-mono text-slate-500 dark:text-slate-400">{rangeLabel}</span>
                </p>
                <p className="text-2xl font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc] mt-1">
                  {displayMode === 'cost'
                    ? `${formatRupiah(activeCosts.gasCost, true)}${unitSuffix}`
                    : `${formatNum(gTot, 1)} `}
                  {displayMode !== 'cost' && (
                    <span className="text-xs text-[#475569] dark:text-slate-400">m³{unitSuffix}</span>
                  )}
                </p>
                {displayMode === 'both' && (
                  <p className="text-[11px] font-mono text-orange-700 dark:text-orange-300 mt-0.5">
                    {formatRupiah(activeCosts.gasCost)}{unitSuffix}
                  </p>
                )}
                <p className="text-[10px] font-mono text-slate-700 dark:text-slate-300 mt-0.5 tabular-nums">
                  {isDailyAvgMode
                    ? `Total ${intervalDays} hr: ${formatNum(gTotPeriod, 1)} m³`
                    : `Rata-rata/hr: ${formatNum(gAvgDay, 1)} m³/hr`}
                </p>
              </div>
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5">
                <p className="text-[11px] text-[#475569] dark:text-slate-400">FM Produksi</p>
                <p className="text-2xl font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc] mt-1">
                  {displayMode === 'cost'
                    ? `${formatRupiah(activeCosts.gasProduksiCost, true)}${unitSuffix}`
                    : `${formatNum(gProd, 1)} `}
                  {displayMode !== 'cost' && (
                    <span className="text-xs text-[#475569] dark:text-slate-400">m³{unitSuffix}</span>
                  )}
                </p>
                {displayMode === 'both' && (
                  <p className="text-[11px] font-mono text-sky-700 dark:text-sky-300 mt-0.5">
                    {formatRupiah(activeCosts.gasProduksiCost)}{unitSuffix}
                  </p>
                )}
                <p className="text-[10px] text-sky-700 dark:text-sky-300 mt-0.5 tabular-nums">
                  {gProdPct}% · Avg {formatNum(Math.max(0, currentFormulasPerDay.gas_produksi ?? 0), 1)} m³/hr
                </p>
              </div>
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5">
                <p className="text-[11px] text-[#475569] dark:text-slate-400">FM Gas Boiler</p>
                <p className="text-2xl font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc] mt-1">
                  {displayMode === 'cost'
                    ? `${formatRupiah(activeCosts.gasBoilerCost, true)}${unitSuffix}`
                    : `${formatNum(gBoil, 1)} `}
                  {displayMode !== 'cost' && (
                    <span className="text-xs text-[#475569] dark:text-slate-400">m³{unitSuffix}</span>
                  )}
                </p>
                {displayMode === 'both' && (
                  <p className="text-[11px] font-mono text-amber-800 dark:text-amber-300 mt-0.5">
                    {formatRupiah(activeCosts.gasBoilerCost)}{unitSuffix}
                  </p>
                )}
                <p className="text-[10px] text-amber-800 dark:text-amber-300 mt-0.5 tabular-nums">
                  {gBoilPct}% · Avg {formatNum(Math.max(0, currentFormulasPerDay.gas_boiler ?? 0), 1)} m³/hr
                </p>
              </div>
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5">
                <div className="flex items-center justify-between gap-1">
                  <p className="text-[11px] text-[#475569] dark:text-slate-400 inline-flex items-center gap-1.5">
                    <span>
                      {isDailyAvgMode ? 'Rata-rata Cost Gas / Hari' : 'Estimasi Cost Gas'} (
                      <span className="font-mono">{rangeLabel}</span>)
                    </span>
                    <CostInfoBadge onClick={() => openSettings('tariffs')} />
                  </p>
                  <button
                    type="button"
                    onClick={() => openSettings('tariffs')}
                    className="text-[10px] text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                  >
                    Tarif
                  </button>
                </div>
                <p className="text-xl font-semibold font-mono tabular-nums text-orange-700 dark:text-orange-300 mt-1 truncate">
                  {activeCosts.gasCost !== null
                    ? `${formatRupiah(activeCosts.gasCost)}${unitSuffix}`
                    : 'Rp —'}
                </p>
                <p className="text-[10px] text-slate-700 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                  {currentCosts.gasCost !== null
                    ? isDailyAvgMode
                      ? `Total ${intervalDays} hr: ${formatRupiah(currentCosts.gasCost, true)}`
                      : `Rata-rata/hr: ${formatRupiah(currentCostsPerDay.gasCost, true)}/hr`
                    : tariffs.gasPerM3
                    ? `Tarif: ${formatRupiah(tariffs.gasPerM3)} / m³`
                    : 'Masukkan tarif Rp/m³'}
                </p>
              </div>
            </div>
          )}

          {/* HIGHLIGHT MONITORING LISTRIK: ENERGI AKTIF (3 KARTU) + ENERGI REAKTIF TERPISAH LBI 1 & LBI 2 */}
          {activeTab === 'listrik' && (
            <div className="space-y-3">
              {/* Baris 1A: Energi Aktif (kWh) */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* 1. Total Listrik LBI */}
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-emerald-500/35 p-3.5">
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold">
                    {isDailyAvgMode ? 'Rata-rata Listrik LBI / Hari' : 'Total Listrik LBI'} ·{' '}
                    <span className="font-mono font-normal text-slate-500 dark:text-slate-400">{rangeLabel}</span>
                  </p>
                  <p className="text-2xl font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc] mt-1">
                    {displayMode === 'cost'
                      ? `${formatRupiah(activeCosts.electricityCost, true)}${unitSuffix}`
                      : `${formatNum(eTot, 0)} `}
                    {displayMode !== 'cost' && (
                      <span className="text-xs text-[#475569] dark:text-slate-400">kWh{unitSuffix}</span>
                    )}
                  </p>
                  {displayMode === 'both' && (
                    <p className="text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-300 mt-0.5">
                      {formatRupiah(activeCosts.electricityCost)}{unitSuffix}
                    </p>
                  )}
                  <p className="text-[10px] font-mono text-slate-700 dark:text-slate-300 mt-0.5 tabular-nums">
                    {isDailyAvgMode
                      ? `Total ${intervalDays} hr: ${formatNum(eTotPeriod, 0)} kWh`
                      : `Rata-rata/hr: ${formatNum(eAvgDay, 0)} kWh/hr`}
                  </p>
                </div>

                {/* 2. Listrik LBI 2 (CJ) */}
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5">
                  <p className="text-[11px] text-[#475569] dark:text-slate-400 font-medium">Listrik LBI 2 (CJ)</p>
                  <p className="text-xl font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc] mt-1">
                    {displayMode === 'cost'
                      ? `${formatRupiah(activeCosts.electricityLbi2KwhCost, true)}${unitSuffix}`
                      : `${formatNum(eL2, 0)} `}
                    {displayMode !== 'cost' && (
                      <span className="text-xs text-[#475569] dark:text-slate-400">kWh{unitSuffix}</span>
                    )}
                  </p>
                  {displayMode === 'both' && (
                    <p className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300 mt-0.5">
                      {formatRupiah(activeCosts.electricityLbi2KwhCost)}{unitSuffix}
                    </p>
                  )}
                  <p className="text-[10px] text-emerald-700 dark:text-emerald-300 mt-0.5 tabular-nums">
                    {eL2Pct}% · Avg {formatNum(Math.max(0, currentFormulasPerDay.elec_lbi2_kwh ?? 0), 0)} kWh/hr
                  </p>
                </div>

                {/* 3. Listrik LBI 1 */}
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5">
                  <p className="text-[11px] text-[#475569] dark:text-slate-400 font-medium">Listrik LBI 1</p>
                  <p className="text-xl font-semibold font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc] mt-1">
                    {displayMode === 'cost'
                      ? `${formatRupiah(activeCosts.electricityLbi1KwhCost, true)}${unitSuffix}`
                      : `${formatNum(eL1, 0)} `}
                    {displayMode !== 'cost' && (
                      <span className="text-xs text-[#475569] dark:text-slate-400">kWh{unitSuffix}</span>
                    )}
                  </p>
                  {displayMode === 'both' && (
                    <p className="text-[11px] font-mono text-sky-700 dark:text-sky-300 mt-0.5">
                      {formatRupiah(activeCosts.electricityLbi1KwhCost)}{unitSuffix}
                    </p>
                  )}
                  <p className="text-[10px] text-sky-700 dark:text-sky-300 mt-0.5 tabular-nums">
                    {eL1Pct}% · Avg {formatNum(Math.max(0, currentFormulasPerDay.elec_lbi1_kwh ?? 0), 0)} kWh/hr
                  </p>
                </div>
              </div>

              {/* Baris 1B: Grid Box Energi Reaktif (kVARh) Terpisah untuk LBI 1 & LBI 2 */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                <ReactiveBuildingPanel
                  title="Energi Reaktif LBI 1 (kVARh)"
                  subtitle="Panel LBI-1 (BP + LBP + kVARh)"
                  rangeLabel={rangeLabel}
                  metrics={activeCosts.reactiveLbi1}
                  avgMetrics={currentCostsPerDay.reactiveLbi1}
                  displayMode={displayMode}
                  isDailyAvgMode={isDailyAvgMode}
                  unitSuffix={unitSuffix}
                  onOpenSettings={() => openSettings('tariffs')}
                />
                <ReactiveBuildingPanel
                  title="Energi Reaktif LBI 2 (kVARh)"
                  subtitle="Gedung CJ + LVMDP + kVARh LBI-2 & Pusat"
                  rangeLabel={rangeLabel}
                  metrics={activeCosts.reactiveLbi2}
                  avgMetrics={currentCostsPerDay.reactiveLbi2}
                  displayMode={displayMode}
                  isDailyAvgMode={isDailyAvgMode}
                  unitSuffix={unitSuffix}
                  onOpenSettings={() => openSettings('tariffs')}
                />
              </div>
            </div>
          )}

          {/* BARIS METRIK CUSTOM TAMBAHAN + RINGKASAN BP/LBP/COST LISTRIK */}
          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'listrik' && (
              <div className="inline-flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 text-[11px] tabular-nums">
                <span className="text-[#475569] dark:text-slate-400">
                  LBP (T1):{' '}
                  <strong className="font-mono text-emerald-700 dark:text-emerald-300">
                    {formatNum(activeCosts.electricityLbpKwh, 1)} kWh{unitSuffix}
                  </strong>
                  {activeCosts.electricityLbpCost !== null && (
                    <span className="text-slate-500 dark:text-slate-400 ml-1">
                      ({formatRupiah(activeCosts.electricityLbpCost, true)}{unitSuffix})
                    </span>
                  )}
                </span>
                <span className="text-slate-300 dark:text-white/20">|</span>
                <span className="text-[#475569] dark:text-slate-400">
                  BP (T2):{' '}
                  <strong className="font-mono text-amber-800 dark:text-amber-300">
                    {formatNum(activeCosts.electricityBpKwh, 1)} kWh{unitSuffix}
                  </strong>
                  {activeCosts.electricityBpCost !== null && (
                    <span className="text-slate-500 dark:text-slate-400 ml-1">
                      ({formatRupiah(activeCosts.electricityBpCost, true)}{unitSuffix})
                    </span>
                  )}
                </span>
                <span className="text-slate-300 dark:text-white/20">|</span>
                <span className="text-[#475569] dark:text-slate-400">
                  Denda kVARh:{' '}
                  <strong
                    className={`font-mono ${
                      activeCosts.electricityKvarhExcessTotal > 0
                        ? 'text-amber-800 dark:text-amber-300'
                        : 'text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {activeCosts.electricityKvarhExcessTotal > 0
                      ? `${formatNum(activeCosts.electricityKvarhExcessTotal, 1)} kVARh${unitSuffix}`
                      : 'Bebas Denda'}
                  </strong>
                  {activeCosts.electricityKvarhExcessTotal > 0 &&
                    activeCosts.electricityKvarhCost !== null && (
                      <span className="text-amber-700 dark:text-amber-300/90 ml-1">
                        ({formatRupiah(activeCosts.electricityKvarhCost, true)}{unitSuffix})
                      </span>
                    )}
                </span>
                <span className="text-slate-300 dark:text-white/20">|</span>
                <span className="text-[#475569] dark:text-slate-400 inline-flex items-center gap-1">
                  {isDailyAvgMode ? 'Rata-rata Cost/Hari:' : 'Est. Cost Total:'}{' '}
                  <strong className="font-mono text-amber-800 dark:text-amber-300">
                    {activeCosts.electricityCost !== null
                      ? `${formatRupiah(activeCosts.electricityCost)}${unitSuffix}`
                      : 'Isi Tarif'}
                  </strong>
                  {!isDailyAvgMode && currentCostsPerDay.electricityCost !== null && (
                    <span className="text-slate-500 dark:text-slate-400">
                      ({formatRupiah(currentCostsPerDay.electricityCost, true)}/hr)
                    </span>
                  )}
                  <CostInfoBadge onClick={() => openSettings('tariffs')} />
                </span>
              </div>
            )}

            {customFormulasForTab.map((cf) => (
              <button
                key={cf.id}
                type="button"
                onClick={() => openSettings('formulas')}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-xs cursor-pointer transition-colors"
              >
                <span className="text-[#475569] dark:text-slate-400">{cf.name}:</span>
                <span className="font-mono font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                  {formatNum(activeFormulas[cf.id], 2)} {cf.unit}{unitSuffix}
                </span>
                <FlaticonIcon name="edit" size="xs" className="text-slate-500 dark:text-slate-400" />
              </button>
            ))}
          </div>

          {/* BARIS 2: KURVA TREN PEMAKAIAN RIIL / COST (7 COL) + RANKED BAR / BREAKDOWN (5 COL) */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5">
            <div className="xl:col-span-7 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60">
                    <button
                      type="button"
                      onClick={() => {
                        if (displayMode === 'cost') setDisplayMode('usage');
                        setDetailChartMode('volume');
                      }}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                        effectiveDetailChartMode === 'volume'
                          ? 'bg-white dark:bg-[#182234] text-[#0f172a] dark:text-[#f8fafc]'
                          : 'text-[#475569] dark:text-slate-400'
                      }`}
                    >
                      {activeTab === 'listrik' ? 'Tren Pemakaian kWh' : 'Tren Pemakaian (m³)'}
                    </button>
                    {activeTab === 'listrik' && (
                      <button
                        type="button"
                        onClick={() => {
                          if (displayMode === 'cost') setDisplayMode('usage');
                          setDetailChartMode('kvarh');
                          setFocusedMeterCode('');
                        }}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                          effectiveDetailChartMode === 'kvarh'
                            ? 'bg-white dark:bg-[#182234] text-teal-700 dark:text-teal-300'
                            : 'text-[#475569] dark:text-slate-400'
                        }`}
                      >
                        Tren kVArh
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDetailChartMode('cost')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                        effectiveDetailChartMode === 'cost'
                          ? 'bg-white dark:bg-[#182234] text-amber-800 dark:text-amber-300'
                          : 'text-[#475569] dark:text-slate-400'
                      }`}
                    >
                      Kurva Cost (Rp)
                    </button>
                  </div>
                  {effectiveDetailChartMode === 'cost' && (
                    <CostInfoBadge onClick={() => openSettings('tariffs')} />
                  )}
                  <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {rangeLabel}
                  </span>
                </div>

                {focusedMeterCode && (
                  <button
                    type="button"
                    onClick={() => setFocusedMeterCode('')}
                    className="px-2 py-0.5 rounded-md bg-slate-100/80 dark:bg-white/[0.05] text-[10px] text-amber-700 dark:text-amber-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
                  >
                    Fokus: {focusedMeterCode} × (Tampilkan Agregat)
                  </button>
                )}
              </div>

              {effectiveDetailChartMode === 'cost' && detailChartSeries.length === 0 ? (
                <div className="min-h-[240px] rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-dashed border-slate-200 dark:border-slate-700/60 p-6 flex flex-col items-center justify-center text-center gap-2.5">
                  <p className="text-xs font-medium text-[#0f172a] dark:text-[#f8fafc]">
                    Masukkan Tarif Rupiah untuk Mengaktifkan Kurva Cost
                  </p>
                  <p className="text-[11px] text-[#475569] dark:text-slate-400 max-w-sm">{COST_INFO_TOOLTIP}</p>
                  <button
                    type="button"
                    onClick={() => openSettings('tariffs')}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 cursor-pointer"
                  >
                    Isi Tarif BP / LBP / kVArh / m³
                  </button>
                </div>
              ) : (
                <InteractiveAreaLineChart
                  series={detailChartSeries}
                  unit={
                    effectiveDetailChartMode === 'cost'
                      ? `Rp${unitSuffix}`
                      : effectiveDetailChartMode === 'kvarh'
                      ? `kVArh${unitSuffix}`
                      : activeTab === 'listrik'
                      ? `kWh${unitSuffix}`
                      : `m³${unitSuffix}`
                  }
                  height={240}
                  renderActiveTooltip={renderDetailTooltip}
                  emptyMessage={`Belum ada histori Shift 3 ${activeTab} pada rentang ${startDate} – ${endDate}.`}
                />
              )}
            </div>

            <div className="xl:col-span-5 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 flex flex-col justify-between gap-3">
              {activeTab === 'listrik' && (
                <>
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                        Peringkat Pemakaian Riil per Panel / Area
                      </p>
                      <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        kWh Aktif · {rangeLabel}
                      </span>
                    </div>
                    <div className="space-y-2">
                      {topElectricAreas.map((area) => (
                        <div key={area.key} className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] tabular-nums">
                            <span className="text-slate-700 dark:text-slate-300">{area.label}</span>
                            <span className="font-mono text-[#0f172a] dark:text-[#f8fafc]">
                              {formatNum(area.value, 0)} kWh{unitSuffix}{' '}
                              <span className="text-slate-500 dark:text-slate-400">({area.pct.toFixed(1)}%)</span>
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-100/80 dark:bg-white/[0.05] overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.max(3, Math.min(100, area.pct))}%`,
                                backgroundColor: area.color,
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] tabular-nums">
                      <span className="text-[#475569] dark:text-slate-400">Komposisi Tarif (T1=LBP · T2=BP)</span>
                      <span className="font-mono text-slate-700 dark:text-slate-300">
                        LBP {bpLbpSummary.lbpPct.toFixed(0)}% · BP {bpLbpSummary.bpPct.toFixed(0)}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100/80 dark:bg-white/[0.05] overflow-hidden flex">
                      <div
                        className="h-full bg-emerald-400"
                        style={{ width: `${bpLbpSummary.lbpPct}%` }}
                      />
                      <div
                        className="h-full bg-amber-400"
                        style={{ width: `${bpLbpSummary.bpPct}%` }}
                      />
                    </div>
                  </div>
                </>
              )}

              {activeTab === 'air' && (
                <>
                  <div className="space-y-2.5">
                    <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                      Kontribusi Pemakaian Air Produksi{' '}
                      <span className="text-[10px] font-mono font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                        ({rangeLabel})
                      </span>
                    </p>
                    <div className="space-y-2">
                      {primaryMeters.map((m) => {
                        const val = activeUsageByCode[m.snap.code] ?? 0;
                        const pct = wTot > 0 ? (val / wTot) * 100 : 0;
                        return (
                          <button
                            key={m.snap.code}
                            type="button"
                            onClick={() => setFocusedMeterCode(m.snap.code)}
                            className="w-full text-left space-y-1 cursor-pointer"
                          >
                            <div className="flex items-center justify-between text-[11px] tabular-nums">
                              <span className="text-slate-700 dark:text-slate-300">{m.snap.name}</span>
                              <span className="font-mono text-[#0f172a] dark:text-[#f8fafc]">
                                {formatNum(val, 1)} m³{unitSuffix}{' '}
                                <span className="text-slate-500 dark:text-slate-400">({pct.toFixed(1)}%)</span>
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-slate-100/80 dark:bg-white/[0.05] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-sky-400"
                                style={{ width: `${Math.max(3, Math.min(100, pct))}%` }}
                              />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {supportMeters.length > 0 && (
                    <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 space-y-1.5">
                      <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                        Utilitas Pendukung Air (Data Terupdate · Di luar total produksi)
                      </p>
                      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                        {supportMeters.map((sm) => (
                          <div
                            key={sm.snap.code}
                            className={`px-2 py-1.5 rounded-lg border flex items-center justify-between gap-1 ${
                              sm.status === 'Bahaya'
                                ? 'bg-red-50 dark:bg-red-500/15 border-red-500/35 text-red-700 dark:text-red-300'
                                : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <span className="truncate text-[10px]">{sm.snap.name}</span>
                            <span className="font-mono font-semibold shrink-0 tabular-nums">
                              {sm.isOff
                                ? 'OFF'
                                : sm.latestStand !== null
                                ? `${formatNum(sm.latestStand, 0)}${sm.unit ? ` ${sm.unit}` : ''}`
                                : sm.valueText || '—'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              {activeTab === 'gas' && (
                <>
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                      Distribusi Gas: Produksi vs Boiler (m³){' '}
                      <span className="text-[10px] font-mono font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                        ({rangeLabel})
                      </span>
                    </p>
                    <InteractiveDonutChart
                      segments={[
                        {
                          key: 'prod',
                          label: 'Produksi',
                          value: Number(Math.max(0, gProd).toFixed(1)),
                          color: '#38BDF8',
                          subtitle: `m³${unitSuffix}`,
                        },
                        {
                          key: 'boil',
                          label: 'Boiler (CJ + LBI 1)',
                          value: Number(Math.max(0, gBoil).toFixed(1)),
                          color: '#FB923C',
                          subtitle: `m³${unitSuffix}`,
                        },
                      ]}
                      centerValue={formatNum(gTot, 1)}
                      centerLabel={`${isDailyAvgMode ? 'Avg' : 'Total'} m³${unitSuffix}`}
                      valueFormatter={(v) => `${formatNum(v, 1)} m³${unitSuffix}`}
                    />
                  </div>

                  <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 grid grid-cols-2 gap-2 text-xs tabular-nums">
                    <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60">
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">Gas LBI 1</p>
                      <p className="font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                        {formatNum(Math.max(0, activeFormulas.gas_lbi1 ?? 0), 1)} m³{unitSuffix}
                      </p>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60">
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">Gas LBI 2 (CJ)</p>
                      <p className="font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                        {formatNum(Math.max(0, activeFormulas.gas_lbi2 ?? 0), 1)} m³{unitSuffix}
                      </p>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* BARIS 3: SEMUA TITIK METERAN SHIFT 3 (COMPACT GRID BOX / DETAILED TABLE) */}
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                  Semua Meteran {activeTab.toUpperCase()} · Shift 3 (Data Terupdate &amp; Penggunaan Terakhir ·{' '}
                  <span className="font-mono text-slate-500 dark:text-slate-400">{rangeLabel}</span>)
                </p>
                <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[10px]">
                  {(
                    [
                      { id: 'all', label: 'Semua' },
                      { id: 'alert', label: 'Alarm' },
                      { id: 'normal', label: 'Normal' },
                      { id: 'off', label: 'OFF' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setStatusFilter(st.id)}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        statusFilter === st.id
                          ? 'bg-white dark:bg-[#182234] text-[#0f172a] dark:text-[#f8fafc]'
                          : 'text-slate-500 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-slate-100'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[10px]">
                <button
                  type="button"
                  onClick={() => setDensity('compact')}
                  className={`px-2.5 py-1 rounded cursor-pointer ${
                    density === 'compact' ? 'bg-white dark:bg-[#182234] text-[#0f172a] dark:text-[#f8fafc]' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Compact View
                </button>
                <button
                  type="button"
                  onClick={() => setDensity('detailed')}
                  className={`px-2.5 py-1 rounded cursor-pointer ${
                    density === 'detailed' ? 'bg-white dark:bg-[#182234] text-[#0f172a] dark:text-[#f8fafc]' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Detailed View
                </button>
              </div>
            </div>

            {density === 'compact' ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-2">
                {scopedMeters.map((m) => {
                  const isFocused = focusedMeterCode === m.snap.code;
                  const isAlert = m.status === 'Bahaya';
                  return (
                    <button
                      key={m.snap.code}
                      type="button"
                      onClick={() => {
                        setFocusedMeterCode(isFocused ? '' : m.snap.code);
                        if (effectiveDetailChartMode === 'cost') setDetailChartMode('volume');
                      }}
                      className={`text-left p-2.5 rounded-xl border transition-colors cursor-pointer flex flex-col justify-between gap-1.5 min-w-0 ${
                        isFocused
                          ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40'
                          : isAlert
                          ? 'bg-red-500/[0.07] border-red-500/35 hover:border-red-400/60'
                          : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 min-w-0">
                        <span title={m.snap.name} className="text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">
                          {m.snap.name}
                        </span>
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isAlert
                              ? 'bg-red-400'
                              : m.status === 'Waspada'
                              ? 'bg-amber-400'
                              : m.isOff
                              ? 'bg-[#71717A]'
                              : m.status === 'Normal'
                              ? 'bg-emerald-400'
                              : 'bg-slate-400 dark:bg-[#3F3F46]'
                          }`}
                        />
                      </div>

                      <div>
                        <p
                          className={`text-sm font-semibold font-mono tabular-nums truncate ${
                            isAlert
                              ? 'text-red-700 dark:text-red-300'
                              : m.isKvarh
                              ? 'text-teal-700 dark:text-teal-300'
                              : m.latestStand === null
                              ? 'text-slate-500 dark:text-slate-400'
                              : 'text-[#0f172a] dark:text-[#f8fafc]'
                          }`}
                        >
                          {m.isOff
                            ? 'OFF'
                            : m.latestStand !== null
                            ? `${formatNum(m.latestStand, 2)} ${m.unit}`
                            : m.valueText || '—'}
                        </p>
                        {m.isReset ? (
                          <p className="text-[10px] font-mono tabular-nums text-amber-800 dark:text-amber-300 truncate">
                            Reset / Ganti Meter (Δ=0)
                          </p>
                        ) : m.hasCarryForward && m.latestRealUsage === 0 ? (
                          <p className="text-[10px] font-mono tabular-nums text-amber-800 dark:text-amber-300 truncate">
                            Carry-Forward · Δ=0
                          </p>
                        ) : m.latestRealUsage !== null ? (
                          <p className="text-[10px] font-mono tabular-nums text-emerald-700 dark:text-emerald-300 truncate">
                            Pakai: +{formatNum(m.latestRealUsage, 1)} {m.unit}
                            {!m.hasBaseline && m.latestRealUsage === 0 ? ' (Awal)' : ''}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex items-center justify-between gap-1 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        <span>
                          {m.logDate ? `S${m.shift ?? 3} · ${formatShortDate(m.logDate)}` : 'Belum ada'}
                        </span>
                        <span className="truncate">
                          {m.ctFactor !== 1 ? `CT×${m.ctFactor}` : m.tariffBadge || meterStatusLabel(m.status, m.valueText)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-[#0b1220] border-b border-slate-200 dark:border-slate-700/60 text-[11px] text-[#475569] dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-medium">Titik Meteran</th>
                      <th className="px-3 py-2 font-medium">Grup / Tarif</th>
                      <th className="px-3 py-2 font-medium text-right">Data Terupdate</th>
                      <th className="px-3 py-2 font-medium text-right">Penggunaan Terakhir</th>
                      <th className="px-3 py-2 font-medium text-right">Total Periode</th>
                      <th className="px-3 py-2 font-medium text-right">Rata-rata / Hari</th>
                      <th className="px-3 py-2 font-medium text-center">Status</th>
                      <th className="px-3 py-2 font-medium text-right">Update</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                    {scopedMeters.map((m) => (
                      <tr
                        key={m.snap.code}
                        onClick={() => setFocusedMeterCode(m.snap.code)}
                        className={`cursor-pointer transition-colors ${
                          focusedMeterCode === m.snap.code ? 'bg-slate-100 dark:bg-[#1e293b]' : 'hover:bg-slate-50 dark:hover:bg-white/[0.02]'
                        }`}
                      >
                        <td className="px-3 py-2">
                          <p className="font-medium text-[#0f172a] dark:text-[#f8fafc]">{m.snap.name}</p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">
                            {m.snap.group_name}
                            {m.unit ? ` · ${m.unit}` : ''}
                            {' · '}
                            <span className="font-mono">ID: {m.snap.code}</span>
                            {m.ctFactor !== 1 ? ` · CT ×${m.ctFactor}` : ''}
                          </p>
                        </td>
                        <td className="px-3 py-2 text-[11px] text-[#475569] dark:text-slate-400">
                          {m.snap.group_name}
                          {m.tariffBadge && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100/80 dark:bg-white/[0.05] text-[10px] font-mono text-slate-700 dark:text-slate-200">
                              {m.tariffBadge}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-[#0f172a] dark:text-[#f8fafc]">
                          {m.isOff
                            ? 'OFF'
                            : m.latestStand !== null
                            ? `${formatNum(m.latestStand, 3)} ${m.unit}`
                            : m.valueText || '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                          {m.isReset ? (
                            <span className="text-amber-800 dark:text-amber-300">Reset / Ganti Meter (0)</span>
                          ) : m.hasCarryForward && m.latestRealUsage === 0 ? (
                            <span className="text-amber-800 dark:text-amber-300">Carry-Forward (0)</span>
                          ) : m.latestRealUsage !== null ? (
                            `+${formatNum(m.latestRealUsage, 2)} ${m.unit}`
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-800 dark:text-amber-300">
                          {formatNum(m.periodRealUsage, 2)} {m.unit}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {formatNum(m.avgDailyUsage, 2)} {m.unit}/hr
                        </td>
                        <td className="px-3 py-2 text-center">
                          <StatusBadge
                            tone={statusToTone(m.status)}
                            label={meterStatusLabel(m.status, m.valueText)}
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-[#475569] dark:text-slate-400">
                          {m.logDate ? `${m.logDate} · S${m.shift ?? 3}` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* BARIS 4: RIWAYAT SPLIT MASTER-DETAIL + SUMBER INPUT ('Data Grup WA' / 'Input Monitoring Web') */}
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Riwayat {activeTab.toUpperCase()} Shift 3 ({historySessions.length} sesi · {rangeLabel})
              </p>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Pilih tanggal di kiri untuk melihat rincian &amp; sumber input
              </span>
            </div>

            {historySessions.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Belum ada catatan Shift 3 pada rentang {rangeLabel}.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-700/60">
                <div className="lg:col-span-4 max-h-[340px] overflow-y-auto divide-y divide-slate-200 dark:divide-slate-700/60 bg-slate-50/60 dark:bg-[#0b1220]/60">
                  {historySessions.map((sess) => {
                    const isAct = activeSession?.key === sess.key;
                    return (
                      <button
                        key={sess.key}
                        type="button"
                        onClick={() => setSelectedHistoryKey(sess.key)}
                        className={`w-full text-left px-4 py-2.5 cursor-pointer transition-colors space-y-1.5 ${
                          isAct
                            ? 'bg-slate-100 dark:bg-[#1e293b] border-l-2 border-l-[#D4AF37]'
                            : 'hover:bg-slate-100 dark:hover:bg-white/[0.08] border-l-2 border-l-transparent'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                            {sess.logDate} · Shift {sess.shift}
                          </span>
                          <SourceTypeBadge sourceType={sess.sourceType} />
                        </div>
                        <div className="flex items-center justify-between text-[10px] tabular-nums">
                          <span className="text-[#475569] dark:text-slate-400 truncate">
                            {sess.submittedBy} · {formatWibClock(sess.submittedAt)} WIB
                          </span>
                          <div className="flex items-center gap-1">
                            <span className="px-1.5 py-0.5 rounded bg-slate-100/80 dark:bg-white/[0.05] text-slate-700 dark:text-slate-300">
                              {sess.rows.length} titik
                            </span>
                            {sess.bahaya > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300">
                                {sess.bahaya} Rusak/Bahaya
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="lg:col-span-8 max-h-[340px] overflow-y-auto overflow-x-auto">
                  {activeSession && (
                    <>
                      <div className="px-3.5 py-2 bg-slate-100/60 dark:bg-[#1e293b]/60 border-b border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                            {activeSession.logDate} · Shift {activeSession.shift}
                          </span>
                          <SourceTypeBadge sourceType={activeSession.sourceType} />
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={detailSearch}
                            onChange={(e) => setDetailSearch(e.target.value)}
                            placeholder="Filter meter / status..."
                            className="luxury-input px-2.5 py-1 rounded-lg text-[11px] w-40"
                          />
                          <span className="text-[11px] text-[#475569] dark:text-slate-400">
                            {activeSession.submittedBy}
                          </span>
                          {canEditHistory && (
                            <button
                              type="button"
                              onClick={() => setAddModalOpen(true)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 hover:bg-amber-100 dark:hover:bg-[#f59e0b]/25 text-[11px] font-semibold text-amber-800 dark:text-amber-300 cursor-pointer transition-colors"
                            >
                              <FlaticonIcon name="plus-small" size="xs" />
                              Tambah Item
                            </button>
                          )}
                        </div>
                      </div>
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 bg-slate-50 dark:bg-[#0b1220] border-b border-slate-200 dark:border-slate-700/60 text-[11px] text-[#475569] dark:text-slate-400">
                          <tr>
                            <PmSortableTh
                              label="Titik Meteran"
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
                            <PmSortableTh
                              label="Status"
                              sortKey="status"
                              activeSort={detailSort}
                              onSort={handleDetailSort}
                              align="center"
                              className="px-3.5 py-2 font-medium"
                            />
                            {activeSessionHasNotes && (
                              <PmSortableTh
                                label="Catatan"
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
                          {sortedSessionRows.map((r) => {
                            const unit = getDisplayEnergyUnit({
                              code: r.item_code,
                              name: r.item_name,
                              unit: r.unit,
                            });
                            return (
                              <tr
                                key={r.detail_id}
                                onClick={() => setFocusedMeterCode(r.item_code)}
                                className="hover:bg-slate-50 dark:hover:bg-white/[0.02] cursor-pointer"
                              >
                                <td className="px-3.5 py-2">
                                  <p className="font-medium text-[#0f172a] dark:text-[#f8fafc]">{r.item_name}</p>
                                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                    {r.group_name}
                                    {unit ? ` · ${unit}` : ''}
                                    {' · '}
                                    <span className="font-mono">ID: {r.item_code}</span>
                                  </p>
                                </td>
                                <td className="px-3.5 py-2 text-right font-mono font-semibold tabular-nums text-[#0f172a] dark:text-[#f8fafc] whitespace-nowrap">
                                  {r.is_off
                                    ? 'OFF'
                                    : r.value !== null
                                    ? `${formatNum(r.value, 3)} ${unit}`
                                    : r.value_text || '—'}
                                </td>
                                <td className="px-3.5 py-2 text-center whitespace-nowrap">
                                  <StatusBadge
                                    tone={statusToTone(r.status_isian)}
                                    label={meterStatusLabel(r.status_isian, r.value_text)}
                                  />
                                </td>
                                {activeSessionHasNotes && (
                                  <td className="px-3.5 py-2 text-[11px] text-slate-700 dark:text-slate-300">
                                    {r.catatan || ''}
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
                                          unit,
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
                                          tipeInput: 'angka',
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
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* DRAWER PENGATURAN TARIF (BP/LBP/kVArh), FAKTOR CT & RUMUS CUSTOM */}
      <EnergyFormulaSettingsDrawer
        open={settingsOpen}
        initialTab={settingsInitialTab}
        onClose={() => setSettingsOpen(false)}
        tariffs={tariffs}
        formulas={formulas}
        ctFactors={ctFactors}
        ctFactorsConfigured={ctFactorsConfigured}
        energyItems={energySnapshots}
        sampleValuesByCode={periodUsageByCode}
      />

      {/* DRAWER EDIT HASIL NILAI HISTORY (SUPER ADMIN & ADMIN ONLY) */}
      <MonitoringEditDetailModal
        open={Boolean(editTarget)}
        target={editTarget}
        onClose={() => setEditTarget(null)}
      />

      {/* DRAWER TAMBAH ITEM ENERGI SUSULAN (SUPER ADMIN & ADMIN ONLY) */}
      <MonitoringAddDetailModal
        open={addModalOpen && Boolean(activeSession)}
        onClose={() => setAddModalOpen(false)}
        category="energi"
        logDate={activeSession?.logDate || selectedDate}
        shift={activeSession?.shift || 3}
        existingItemIds={allEnergyItemIdsOnActiveDate}
      />
    </div>
  );
};
