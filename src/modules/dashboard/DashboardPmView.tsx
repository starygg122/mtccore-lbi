import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { MasterAssetFull } from '../../hooks/useMasterDatabaseQueries';
import {
  fetchPmHistoriesByYear,
  usePmHistoriesByYear,
  type PmHistoryRecord,
  type PmPlanRecord,
  type PmScheduleRevision,
} from '../../hooks/useMaintenanceQueries';
import {
  useMasterAreas,
  useMasterBuildings,
  useMasterRooms,
} from '../../hooks/useActivityFr43Queries';
import { useInitialLoadGuard } from '../../hooks/useDelayedSkeleton';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import {
  formatBuildingDropdownLabel,
  normalizeRoomCodeNoDash,
} from '../../lib/masterAutoNumber';
import {
  PM_CANONICAL_GROUPS,
  doesAssetBelongToBuilding,
  doesAssetBelongToRoom,
  doesBuildingBelongToPmGroup,
  doesRoomBelongToBuilding,
  filterAndSortRoomsByBuilding,
  resolveAssetPmGroup,
  resolveBuildingFacility,
} from '../../lib/roomCascading';
import {
  MONTH_NAMES_ID,
  formatShortDateId,
  fromDn,
  parseIsoToDn,
} from '../../utils/pmScheduleEngine';
import {
  computePmDashboardAnalytics,
  type PmDashboardDailyWorkloadItem,
  type PmDashboardGroupFilter,
} from '../../utils/pmDashboardAnalytics';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { DashboardRekapSkeleton } from '../../components/ui/SkeletonShimmer';
import {
  InteractiveAreaLineChart,
  InteractiveBarChart,
} from '../../components/charts/TelemetryCharts';

const YEARS = [2024, 2025, 2026, 2027, 2028, 2029, 2030] as const;

export interface DashboardPmViewProps {
  assets: MasterAssetFull[];
  loadingAssets?: boolean;
  plans: PmPlanRecord[];
  loadingPlans?: boolean;
  histories: PmHistoryRecord[];
  loadingHistories?: boolean;
  revisions: PmScheduleRevision[];
  todayWibIso: string;
}

// ============================================================================
// Mini Workload Bar Chart Harian (Plan P vs Done D per tanggal dalam bulan)
// 100% Theme-aware Dark/Light SVG 60fps
// ============================================================================
const DailyWorkloadChart: React.FC<{
  items: PmDashboardDailyWorkloadItem[];
  avgDaily: number;
  denseThreshold: number;
  overloadThreshold: number;
  selectedDayIdx: number | null;
  onSelectDayIdx: (idx: number | null) => void;
}> = React.memo(
  ({
    items,
    avgDaily,
    denseThreshold,
    overloadThreshold,
    selectedDayIdx,
    onSelectDayIdx,
  }) => {
    const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
    const activeIdx = hoveredIdx ?? selectedDayIdx;

    const maxVal = useMemo(() => {
      let hi = 0;
      for (const it of items) {
        if (it.planCount > hi) hi = it.planCount;
        if (it.doneCount > hi) hi = it.doneCount;
      }
      return Math.max(4, Math.ceil(hi * 1.18));
    }, [items]);

    const yTicks = useMemo(
      () => [0, Math.round(maxVal * 0.5), maxVal],
      [maxVal]
    );

    const vw = 880;
    const vh = 195;
    const padL = 34;
    const padR = 12;
    const padT = 16;
    const padB = 34;
    const plotW = vw - padL - padR;
    const plotH = vh - padT - padB;
    const slotW = plotW / Math.max(1, items.length);
    const yFor = (v: number) => padT + plotH - (Math.max(0, v) / Math.max(1, maxVal)) * plotH;

    const activeItem = activeIdx !== null ? items[activeIdx] ?? null : null;

    const planBarColor = (tone: PmDashboardDailyWorkloadItem['tone']) => {
      if (tone === 'overload') return '#EF4444';
      if (tone === 'dense') return '#F59E0B';
      return '#0284c7';
    };

    return (
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium">
              <span className="w-2.5 h-2.5 rounded-xs bg-sky-600 dark:bg-sky-400" />
              Plan (Normal)
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" />
              Padat (≥{denseThreshold})
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium">
              <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" />
              Overload (≥{overloadThreshold})
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
              Done (D)
            </span>
          </div>

          {activeItem ? (
            <div className="inline-flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/50 dark:border-amber-500/35 tabular-nums">
              <span className="font-semibold text-amber-800 dark:text-amber-300">
                {activeItem.dayName}, {formatShortDateId(activeItem.iso)}
              </span>
              <span className="text-[#0f172a] dark:text-[#f8fafc]">
                Plan: <strong>{activeItem.planCount}</strong>
              </span>
              <span className="text-emerald-700 dark:text-emerald-300">
                Done: <strong>{activeItem.doneCount}</strong>
              </span>
              {activeItem.overdueCount > 0 && (
                <span className="text-rose-700 dark:text-rose-300">
                  Overdue: <strong>{activeItem.overdueCount}</strong>
                </span>
              )}
            </div>
          ) : (
            <span className="text-slate-500 dark:text-slate-400 tabular-nums">
              Rata-rata beban: <strong className="text-[#0f172a] dark:text-[#f8fafc]">{avgDaily.toFixed(1)}</strong> plan/hari aktif
            </span>
          )}
        </div>

        <div className="w-full rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-2 overflow-hidden">
          <svg
            viewBox={`0 0 ${vw} ${vh}`}
            className="w-full h-auto block select-none"
            role="img"
            aria-label="Grafik beban harian PM Plan versus Done"
            onMouseLeave={() => setHoveredIdx(null)}
          >
            {/* Gridlines */}
            {yTicks.map((t, idx) => {
              const y = yFor(t);
              return (
                <g key={idx}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={vw - padR}
                    y2={y}
                    stroke="var(--chart-grid)"
                    strokeDasharray="3 4"
                  />
                  <text
                    x={padL - 6}
                    y={y + 3.5}
                    textAnchor="end"
                    fill="var(--chart-axis)"
                    fontSize="9.5"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {t}
                  </text>
                </g>
              );
            })}

            {/* Garis rata-rata beban harian */}
            {avgDaily > 0 && (
              <g>
                <line
                  x1={padL}
                  y1={yFor(avgDaily)}
                  x2={vw - padR}
                  y2={yFor(avgDaily)}
                  stroke="#f59e0b"
                  strokeWidth="1"
                  strokeDasharray="4 4"
                  opacity="0.7"
                />
                <text
                  x={vw - padR - 2}
                  y={Math.max(padT + 9, yFor(avgDaily) - 4)}
                  textAnchor="end"
                  fill="var(--chart-axis-active)"
                  fontSize="9"
                  fontWeight="600"
                >
                  Avg {avgDaily.toFixed(1)}
                </text>
              </g>
            )}

            {/* Bars per hari */}
            {items.map((item, idx) => {
              const x0 = padL + idx * slotW;
              const isSel = selectedDayIdx === idx;
              const isHov = hoveredIdx === idx;
              const barGap = 1.5;
              const barW = Math.max(4, Math.min(9.5, (slotW - 6 - barGap) / 2));
              const totalBarsW = barW * 2 + barGap;
              const startX = x0 + (slotW - totalBarsW) / 2;

              const planH = Math.max(0, padT + plotH - yFor(item.planCount));
              const doneH = Math.max(0, padT + plotH - yFor(item.doneCount));

              return (
                <g
                  key={item.day}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onClick={() => onSelectDayIdx(isSel ? null : idx)}
                >
                  {item.isToday && (
                    <rect
                      x={x0 + 1}
                      y={padT}
                      width={Math.max(6, slotW - 2)}
                      height={plotH}
                      rx="3"
                      fill="rgba(245, 158, 11, 0.14)"
                      stroke="rgba(245, 158, 11, 0.55)"
                      strokeWidth="1"
                    />
                  )}
                  {(isSel || isHov) && (
                    <rect
                      x={x0 + 1}
                      y={padT}
                      width={Math.max(6, slotW - 2)}
                      height={plotH}
                      rx="3"
                      fill={isSel ? 'var(--chart-select-bg)' : 'var(--chart-hover-bg)'}
                    />
                  )}

                  {/* Batang Plan */}
                  {planH > 0 && (
                    <rect
                      x={startX}
                      y={yFor(item.planCount)}
                      width={barW}
                      height={planH}
                      rx="1.5"
                      fill={planBarColor(item.tone)}
                      opacity={isSel || isHov || activeIdx === null ? 0.92 : 0.65}
                    />
                  )}

                  {/* Batang Done */}
                  {doneH > 0 && (
                    <rect
                      x={startX + barW + barGap}
                      y={yFor(item.doneCount)}
                      width={barW}
                      height={doneH}
                      rx="1.5"
                      fill="#10B981"
                      opacity={isSel || isHov || activeIdx === null ? 0.95 : 0.7}
                    />
                  )}

                  {/* Label tanggal & inisial hari */}
                  <text
                    x={x0 + slotW / 2}
                    y={vh - 18}
                    textAnchor="middle"
                    fill={
                      item.isToday || isSel || isHov
                        ? 'var(--chart-axis-active)'
                        : item.isWeekend
                          ? '#EF4444'
                          : 'var(--chart-axis)'
                    }
                    fontSize="9.5"
                    fontWeight={item.isToday || isSel ? '700' : '500'}
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {item.day}
                  </text>
                  <text
                    x={x0 + slotW / 2}
                    y={vh - 7}
                    textAnchor="middle"
                    fill={item.isWeekend ? '#EF4444' : 'var(--chart-subtext)'}
                    fontSize="8"
                  >
                    {item.dayInitial}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    );
  }
);
DailyWorkloadChart.displayName = 'DailyWorkloadChart';

// ============================================================================
// MAIN COMPONENT: DASHBOARD PM (PERSENTASE PM)
// ============================================================================
export const DashboardPmView: React.FC<DashboardPmViewProps> = React.memo(
  ({
    assets,
    loadingAssets = false,
    plans,
    loadingPlans = false,
    histories: fallbackHistories,
    loadingHistories = false,
    revisions,
    todayWibIso,
  }) => {
    const queryClient = useQueryClient();
    const currentUser = useTabStore((s) => s.currentUser);
    const openTab = useTabStore((s) => s.openTab);
    const setPendingPmNavigation = useTabStore((s) => s.setPendingPmNavigation);
    const setPendingAssetFilter = useTabStore((s) => s.setPendingAssetFilter);
    const isAdminLevel = isAdminOrSuper(currentUser?.role);

    const todayDn = useMemo(
      () => parseIsoToDn(todayWibIso) ?? parseIsoToDn('2026-12-09')!,
      [todayWibIso]
    );
    const todayYmd = useMemo(() => fromDn(todayDn), [todayDn]);

    const [selectedYear, setSelectedYear] = useState<number>(() =>
      todayYmd.y >= 2024 && todayYmd.y <= 2030 ? todayYmd.y : 2026
    );
    const [selectedMonth, setSelectedMonth] = useState<number>(() =>
      todayYmd.m >= 1 && todayYmd.m <= 12 ? todayYmd.m : 12
    );

    const [groupFilter, setGroupFilter] = useState<PmDashboardGroupFilter>('all');
    const [filterBuildingId, setFilterBuildingId] = useState<string>('all');
    const [filterRoomId, setFilterRoomId] = useState<string>('all');

    const [breakdownMode, setBreakdownMode] = useState<'building' | 'room'>('building');
    const [breakdownSort, setBreakdownSort] = useState<'overdue' | 'code'>('overdue');
    const [selectedDayIdx, setSelectedDayIdx] = useState<number | null>(null);
    const [selectedTrendIdx, setSelectedTrendIdx] = useState<number | null>(null);
    const [selectedFreqIdx, setSelectedFreqIdx] = useState<number | null>(null);

    const { data: buildings = [] } = useMasterBuildings();
    const { data: allRooms = [] } = useMasterRooms();
    const { data: areas = [] } = useMasterAreas();

    // Riwayat per tahun aktif + tahun sebelumnya bila bulan <= 5 (untuk akurasi penuh Tren 6 Bulan lintas tahun)
    const { data: yearHistories = [], isLoading: loadingYearHist } =
      usePmHistoriesByYear(selectedYear);
    const needsPrevYear = selectedMonth <= 5 && selectedYear > YEARS[0];
    const { data: prevYearHistories = [] } = usePmHistoriesByYear(
      needsPrevYear ? selectedYear - 1 : selectedYear
    );

    // Prefetch tahun tetangga & tahun berjalan untuk navigasi stepper 0ms tanpa kedip
    useEffect(() => {
      const minY = YEARS[0];
      const maxY = YEARS[YEARS.length - 1];
      const years = new Set<number>();
      if (selectedYear - 1 >= minY) years.add(selectedYear - 1);
      if (selectedYear + 1 <= maxY) years.add(selectedYear + 1);
      if (todayYmd.y >= minY && todayYmd.y <= maxY && todayYmd.y !== selectedYear) {
        years.add(todayYmd.y);
      }
      for (const y of years) {
        void queryClient.prefetchQuery({
          queryKey: ['pm_histories', 'year', y],
          queryFn: () => fetchPmHistoriesByYear(y),
          staleTime: 5 * 60 * 1000,
        });
      }
    }, [selectedYear, todayYmd.y, queryClient]);

    // Gabungkan seluruh histories (deduplicated by id)
    const mergedHistories = useMemo(() => {
      const map = new Map<string, PmHistoryRecord>();
      for (const h of fallbackHistories) map.set(h.id, h);
      for (const h of yearHistories) map.set(h.id, h);
      if (needsPrevYear) {
        for (const h of prevYearHistories) map.set(h.id, h);
      }
      return Array.from(map.values());
    }, [fallbackHistories, yearHistories, prevYearHistories, needsPrevYear]);

    const activeBuildings = useMemo(
      () => buildings.filter((b) => b.is_active !== false),
      [buildings]
    );

    // Filter Gedung dinamis dari DB (terfilter sesuai Grup PM aktif bila dipilih)
    const relevantBuildings = useMemo(
      () =>
        groupFilter === 'all'
          ? activeBuildings
          : activeBuildings.filter((b) => doesBuildingBelongToPmGroup(b, groupFilter)),
      [activeBuildings, groupFilter]
    );

    const effectiveBuildingId = useMemo(() => {
      if (filterBuildingId === 'all') return 'all';
      if (buildings.length > 0 && !relevantBuildings.some((b) => b.id === filterBuildingId)) {
        return 'all';
      }
      return filterBuildingId;
    }, [filterBuildingId, buildings.length, relevantBuildings]);

    // Filter Ruangan strict cascading per Gedung terpilih + Natural Sort RM01..RM10
    const roomOptions = useMemo(() => {
      if (effectiveBuildingId === 'all') return [];
      return filterAndSortRoomsByBuilding(allRooms, {
        buildingId: effectiveBuildingId,
      }).map((r) => ({
        id: r.id,
        label: `${normalizeRoomCodeNoDash(r.room_code)} — ${r.room_name}`,
      }));
    }, [allRooms, effectiveBuildingId]);

    const effectiveRoomId = useMemo(() => {
      if (effectiveBuildingId === 'all' || filterRoomId === 'all') return 'all';
      if (allRooms.length > 0 && !roomOptions.some((r) => r.id === filterRoomId)) {
        return 'all';
      }
      return filterRoomId;
    }, [effectiveBuildingId, filterRoomId, allRooms.length, roomOptions]);

    // Hitung seluruh metrik dari 1 engine SSOT (sama persis dengan Jadwal Bulanan PM)
    const analytics = useMemo(
      () =>
        computePmDashboardAnalytics({
          assets,
          plans,
          histories: mergedHistories,
          revisions,
          buildings,
          rooms: allRooms,
          areas,
          year: selectedYear,
          month: selectedMonth,
          todayWibIso,
          groupFilter,
          buildingFilterId: effectiveBuildingId,
          roomFilterId: effectiveRoomId,
        }),
      [
        assets,
        plans,
        mergedHistories,
        revisions,
        buildings,
        allRooms,
        areas,
        selectedYear,
        selectedMonth,
        todayWibIso,
        groupFilter,
        effectiveBuildingId,
        effectiveRoomId,
      ]
    );

    // Delayed Skeleton Loading 150ms HANYA saat initial load tanpa cache
    const hasCoreData = assets.length > 0 || plans.length > 0 || mergedHistories.length > 0;
    const isInitialLoading =
      !hasCoreData && (loadingAssets || loadingPlans || loadingHistories || loadingYearHist);
    const { showSkeleton, isPendingInitial } = useInitialLoadGuard(
      isInitialLoading,
      hasCoreData,
      150
    );

    // Stepper Bulan & Tahun + Tombol Pintas "Bulan Ini"
    const isViewingCurrentMonth =
      selectedYear === todayYmd.y && selectedMonth === todayYmd.m;
    const canStepMonthPrev = !(selectedYear <= YEARS[0] && selectedMonth <= 1);
    const canStepMonthNext = !(
      selectedYear >= YEARS[YEARS.length - 1] && selectedMonth >= 12
    );
    const canStepYearPrev = selectedYear > YEARS[0];
    const canStepYearNext = selectedYear < YEARS[YEARS.length - 1];

    const handleStepMonth = useCallback(
      (delta: -1 | 1) => {
        let nextM = selectedMonth + delta;
        let nextY = selectedYear;
        if (nextM < 1) {
          if (selectedYear <= YEARS[0]) return;
          nextM = 12;
          nextY = selectedYear - 1;
        } else if (nextM > 12) {
          if (selectedYear >= YEARS[YEARS.length - 1]) return;
          nextM = 1;
          nextY = selectedYear + 1;
        }
        setSelectedYear(nextY);
        setSelectedMonth(nextM);
        setSelectedDayIdx(null);
      },
      [selectedMonth, selectedYear]
    );

    const handleStepYear = useCallback(
      (delta: -1 | 1) => {
        const nextY = selectedYear + delta;
        if (nextY < YEARS[0] || nextY > YEARS[YEARS.length - 1]) return;
        setSelectedYear(nextY);
        setSelectedDayIdx(null);
      },
      [selectedYear]
    );

    const handleJumpCurrentMonth = useCallback(() => {
      setSelectedYear(todayYmd.y);
      setSelectedMonth(todayYmd.m);
      setSelectedDayIdx(null);
    }, [todayYmd]);

    // Helper Drill-Down 1-Klik ke Jadwal Bulanan PM / Outstanding PM / History PM / Master Mesin
    const openPmScheduleDrillDown = useCallback(
      (opts: {
        quickFilter?: 'all' | 'pending' | 'overdue' | 'today' | 'this_week';
        groupId?: string;
        buildingId?: string;
        roomId?: string;
        year?: number;
        month?: number;
      }) => {
        const targetBuildingId = opts.buildingId ?? effectiveBuildingId;
        const targetRoomId = opts.roomId ?? effectiveRoomId;

        // Jadwal Bulanan PM menampilkan 4 tab grup terpisah; bila 'all', tentukan grup yang
        // 100% kompatibel dengan Gedung/Ruangan target (sehingga filter lokasi tidak pernah ter-reset).
        let targetGroup = opts.groupId ?? (groupFilter !== 'all' ? groupFilter : undefined);
        if (!targetGroup || targetGroup === 'all') {
          if (targetBuildingId && targetBuildingId !== 'all') {
            const matchingAssets = assets.filter((a) => {
              if (a.status === 'Disposed') return false;
              if (!doesAssetBelongToBuilding(a, targetBuildingId, buildings, allRooms, areas)) {
                return false;
              }
              if (
                targetRoomId &&
                targetRoomId !== 'all' &&
                !doesAssetBelongToRoom(a, targetRoomId, buildings, allRooms, areas)
              ) {
                return false;
              }
              return true;
            });
            if (matchingAssets.length > 0) {
              const counts = new Map<string, number>();
              for (const a of matchingAssets) {
                const grp = resolveAssetPmGroup(a, buildings, allRooms, areas);
                counts.set(grp, (counts.get(grp) || 0) + 1);
              }
              targetGroup = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
            }
            if (!targetGroup) {
              const bldgObj = buildings.find((b) => b.id === targetBuildingId);
              const fac = resolveBuildingFacility(bldgObj);
              targetGroup = fac === 'LBI 2' ? 'Mesin LBI 2' : 'Mesin LBI 1';
            }
          } else if (opts.quickFilter === 'overdue') {
            const topOverdue = [...analytics.groupBreakdown].sort(
              (a, b) => b.overdue - a.overdue || b.planned - a.planned
            )[0];
            targetGroup = topOverdue?.id || 'Mesin LBI 1';
          } else {
            const topPlanned = [...analytics.groupBreakdown].sort(
              (a, b) => b.planned - a.planned || b.machineCount - a.machineCount
            )[0];
            targetGroup = topPlanned?.id || 'Mesin LBI 1';
          }
        }
        setPendingPmNavigation({
          view: 'monthly_schedule',
          year: opts.year ?? selectedYear,
          month: opts.month ?? selectedMonth,
          groupId: targetGroup,
          buildingId: targetBuildingId,
          roomId: targetRoomId,
          scheduleQuickFilter: opts.quickFilter ?? 'all',
          nonce: Date.now(),
        });
        openTab({
          id: 'tab-pm-schedule',
          moduleKey: 'pm_schedule',
          title: 'Preventive (PM)',
          defaultSubTabTitle: 'Jadwal & Monitoring PM',
        });
      },
      [
        assets,
        buildings,
        allRooms,
        areas,
        groupFilter,
        analytics.groupBreakdown,
        selectedYear,
        selectedMonth,
        effectiveBuildingId,
        effectiveRoomId,
        setPendingPmNavigation,
        openTab,
      ]
    );

    const openPmOutstandingDrillDown = useCallback(
      (duration: 'today' | 'h2_today' | 'last_7d' | 'current_month') => {
        setPendingPmNavigation({
          view: 'outstanding',
          outstandingFilter: duration,
          groupId: groupFilter,
          buildingId: effectiveBuildingId,
          roomId: effectiveRoomId,
          nonce: Date.now(),
        });
        openTab({
          id: 'tab-pm-schedule',
          moduleKey: 'pm_schedule',
          title: 'Preventive (PM)',
          defaultSubTabTitle: 'Jadwal & Monitoring PM',
        });
      },
      [groupFilter, effectiveBuildingId, effectiveRoomId, setPendingPmNavigation, openTab]
    );

    const openPmHistoryDrillDown = useCallback(() => {
      setPendingPmNavigation({
        view: 'history',
        nonce: Date.now(),
      });
      openTab({
        id: 'tab-pm-schedule',
        moduleKey: 'pm_schedule',
        title: 'Preventive (PM)',
        defaultSubTabTitle: 'Jadwal & Monitoring PM',
      });
    }, [setPendingPmNavigation, openTab]);

    const openAssetQualityDrillDown = useCallback(
      (kind: 'incomplete_location' | 'without_plan') => {
        setPendingAssetFilter({
          buildingId: kind === 'incomplete_location' ? 'all' : effectiveBuildingId,
          roomId: kind === 'incomplete_location' ? 'all' : effectiveRoomId,
          incompleteLocationOnly: kind === 'incomplete_location',
          withoutPmPlanOnly: kind === 'without_plan',
          secView: 'all',
          nonce: Date.now(),
        });
        openTab({
          id: 'tab-master-asset',
          moduleKey: 'master_asset',
          title: '5. Alat / Mesin',
        });
      },
      [effectiveBuildingId, effectiveRoomId, setPendingAssetFilter, openTab]
    );

    // Breakdown list sesuai toggle Gedung vs Ruangan + mode sorting
    const sortedBuildingBreakdown = useMemo(() => {
      const list = [...analytics.buildingBreakdown];
      if (breakdownSort === 'overdue') {
        list.sort(
          (a, b) =>
            b.overdue - a.overdue ||
            b.pending - a.pending ||
            a.pct - b.pct ||
            a.sortOrder - b.sortOrder
        );
      }
      return list;
    }, [analytics.buildingBreakdown, breakdownSort]);

    const sortedRoomBreakdown = useMemo(() => {
      const list = [...analytics.roomBreakdown];
      if (breakdownSort === 'overdue') {
        list.sort(
          (a, b) =>
            b.overdue - a.overdue ||
            b.pending - a.pending ||
            (b.planned > 0 ? 1 : 0) - (a.planned > 0 ? 1 : 0) ||
            a.pct - b.pct
        );
      }
      return list;
    }, [analytics.roomBreakdown, breakdownSort]);

    const visibleFreqStats = useMemo(() => {
      const nonEmpty = analytics.frequencyBreakdown.filter((f) => f.planned > 0);
      return nonEmpty.length > 0 ? nonEmpty : analytics.frequencyBreakdown;
    }, [analytics.frequencyBreakdown]);

    const activeTrend =
      analytics.sixMonthTrend[
        selectedTrendIdx ?? Math.max(0, analytics.sixMonthTrend.length - 1)
      ] ?? null;
    const activeFreq =
      selectedFreqIdx !== null
        ? visibleFreqStats[selectedFreqIdx] ?? null
        : visibleFreqStats[0] ?? null;

    const totalMachinesAll4Groups = useMemo(
      () => analytics.groupBreakdown.reduce((sum, g) => sum + g.machineCount, 0),
      [analytics.groupBreakdown]
    );

    const hasLocationFilters =
      groupFilter !== 'all' || effectiveBuildingId !== 'all' || effectiveRoomId !== 'all';

    if (isPendingInitial) {
      return showSkeleton ? (
        <DashboardRekapSkeleton kpiCount={4} showCharts />
      ) : (
        <div aria-busy="true" className="min-h-[420px]" />
      );
    }

    const achTone =
      analytics.achievementPct >= 85
        ? 'emerald'
        : analytics.achievementPct >= 50
          ? 'amber'
          : 'rose';

    return (
      <div className="space-y-4">
        {/* 1. CONTROL BAR: Navigator Cepat Bulan/Tahun + Filter Dinamis 3-Level + Peringatan Kualitas Data Admin */}
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-3 shadow-[var(--shadow-luxury-card)]">
          {/* Baris 1: Stepper Bulan & Tahun + Tombol Bulan Ini + Badge Kualitas Data (Admin/Super Admin) */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Stepper Bulan: [ ◀ ] [ Bulan ▾ ] [ ▶ ] */}
              <div
                role="group"
                aria-label="Navigasi Cepat Bulan Dashboard PM"
                className="inline-flex items-center rounded-lg bg-slate-100/90 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/70 p-0.5 gap-0.5 shrink-0"
              >
                <button
                  type="button"
                  disabled={!canStepMonthPrev}
                  onClick={() => handleStepMonth(-1)}
                  title="Bulan sebelumnya"
                  aria-label="Bulan sebelumnya"
                  className="w-6 h-6 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1e293b] hover:text-amber-700 dark:hover:text-amber-300 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
                >
                  <span aria-hidden="true" className="text-[10px] leading-none">
                    ◀
                  </span>
                </button>
                <SearchableSelect
                  aria-label="Pilih Bulan Dashboard PM"
                  value={selectedMonth}
                  onChange={(val) => {
                    setSelectedMonth(Number(val));
                    setSelectedDayIdx(null);
                  }}
                  className="luxury-input px-2 py-0.5 rounded-md text-[11px] font-medium border-0 bg-white dark:bg-[#152033]"
                >
                  {MONTH_NAMES_ID.map((name, idx) => (
                    <option key={name} value={idx + 1}>
                      {name}
                    </option>
                  ))}
                </SearchableSelect>
                <button
                  type="button"
                  disabled={!canStepMonthNext}
                  onClick={() => handleStepMonth(1)}
                  title="Bulan berikutnya"
                  aria-label="Bulan berikutnya"
                  className="w-6 h-6 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1e293b] hover:text-amber-700 dark:hover:text-amber-300 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
                >
                  <span aria-hidden="true" className="text-[10px] leading-none">
                    ▶
                  </span>
                </button>
              </div>

              {/* Stepper Tahun: [ ◀ ] [ Tahun ▾ ] [ ▶ ] */}
              <div
                role="group"
                aria-label="Navigasi Cepat Tahun Dashboard PM"
                className="inline-flex items-center rounded-lg bg-slate-100/90 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/70 p-0.5 gap-0.5 shrink-0"
              >
                <button
                  type="button"
                  disabled={!canStepYearPrev}
                  onClick={() => handleStepYear(-1)}
                  title="Tahun sebelumnya"
                  aria-label="Tahun sebelumnya"
                  className="w-6 h-6 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1e293b] hover:text-amber-700 dark:hover:text-amber-300 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
                >
                  <span aria-hidden="true" className="text-[10px] leading-none">
                    ◀
                  </span>
                </button>
                <SearchableSelect
                  aria-label="Pilih Tahun Dashboard PM"
                  value={selectedYear}
                  onChange={(val) => {
                    setSelectedYear(Number(val));
                    setSelectedDayIdx(null);
                  }}
                  className="luxury-input px-2 py-0.5 rounded-md text-[11px] font-medium tabular-nums border-0 bg-white dark:bg-[#152033]"
                >
                  {YEARS.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </SearchableSelect>
                <button
                  type="button"
                  disabled={!canStepYearNext}
                  onClick={() => handleStepYear(1)}
                  title="Tahun berikutnya"
                  aria-label="Tahun berikutnya"
                  className="w-6 h-6 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1e293b] hover:text-amber-700 dark:hover:text-amber-300 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
                >
                  <span aria-hidden="true" className="text-[10px] leading-none">
                    ▶
                  </span>
                </button>
              </div>

              {/* Tombol Pintas "Bulan Ini" */}
              <button
                type="button"
                disabled={isViewingCurrentMonth}
                onClick={handleJumpCurrentMonth}
                title={`Kembali ke bulan berjalan (${MONTH_NAMES_ID[todayYmd.m - 1]} ${todayYmd.y} WIB)`}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors shrink-0 ${
                  !isViewingCurrentMonth
                    ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-400/70 dark:border-sky-500/45 text-sky-800 dark:text-sky-300 hover:border-sky-500 cursor-pointer'
                    : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-slate-400 dark:text-slate-500 cursor-default'
                }`}
              >
                <FlaticonIcon
                  name="calendar"
                  variant={!isViewingCurrentMonth ? 'sr' : 'rr'}
                  size="xs"
                />
                <span>Bulan Ini</span>
              </button>

              <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden md:inline ml-1 tabular-nums">
                Acuan WIB: <strong className="text-slate-700 dark:text-slate-200">{formatShortDateId(todayWibIso)}</strong>
              </span>
            </div>

            {/* Peringatan Cepat Kualitas Data (Khusus Admin & Super Admin) */}
            {isAdminLevel && (
              <div className="flex flex-wrap items-center gap-1.5">
                {analytics.dataQuality.incompleteLocationCount > 0 && (
                  <button
                    type="button"
                    onClick={() => openAssetQualityDrillDown('incomplete_location')}
                    title="Klik untuk langsung membuka daftar mesin aktif tanpa gedung valid, ruangan kosong, atau masih RM00 di tab 5. Alat / Mesin"
                    className="luxury-tactile inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-rose-50 dark:bg-rose-500/15 border border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/25 cursor-pointer transition-colors"
                  >
                    <FlaticonIcon name="exclamation" variant="sr" size="xs" />
                    <span className="tabular-nums">
                      {analytics.dataQuality.incompleteLocationCount} Mesin Lokasi/RM00
                    </span>
                    <FlaticonIcon name="arrow-up-right" size="xs" className="opacity-75" />
                  </button>
                )}

                {analytics.dataQuality.withoutPmPlanCount > 0 && (
                  <button
                    type="button"
                    onClick={() => openAssetQualityDrillDown('without_plan')}
                    title="Klik untuk langsung membuka daftar mesin aktif (Ikut PM) yang belum memiliki Plan PM di tab 5. Alat / Mesin"
                    className="luxury-tactile inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 dark:bg-amber-500/15 border border-amber-400/70 dark:border-amber-500/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25 cursor-pointer transition-colors"
                  >
                    <FlaticonIcon name="triangle-warning" variant="sr" size="xs" />
                    <span className="tabular-nums">
                      {analytics.dataQuality.withoutPmPlanCount} Mesin Tanpa Plan PM
                    </span>
                    <FlaticonIcon name="arrow-up-right" size="xs" className="opacity-75" />
                  </button>
                )}

                {analytics.dataQuality.incompleteLocationCount === 0 &&
                  analytics.dataQuality.withoutPmPlanCount === 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/12 border border-emerald-300/70 dark:border-emerald-500/35 text-emerald-700 dark:text-emerald-300">
                      <FlaticonIcon name="check-circle" variant="sr" size="xs" />
                      <span>Kualitas Data PM Lengkap</span>
                    </span>
                  )}
              </div>
            )}
          </div>

          {/* Baris 2: Filter 4 Grup Utama + Gedung + Ruangan (Irisan Ketat AND) */}
          <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2">
            {/* 4 Grup Utama Kanonis (Tanpa Ruang Kompresor) */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setGroupFilter('all')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  groupFilter === 'all'
                    ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 font-semibold'
                    : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                <span>Semua Grup</span>
                <span className="px-1 rounded text-[10px] tabular-nums bg-white/80 dark:bg-[#0b1220] text-slate-600 dark:text-slate-300">
                  {totalMachinesAll4Groups}
                </span>
              </button>

              {PM_CANONICAL_GROUPS.map((g) => {
                const stat = analytics.groupBreakdown.find((s) => s.id === g.id);
                const active = groupFilter === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => {
                      setGroupFilter(g.id);
                      if (filterBuildingId !== 'all') {
                        const currB = activeBuildings.find((b) => b.id === filterBuildingId);
                        if (!currB || !doesBuildingBelongToPmGroup(currB, g.id)) {
                          setFilterBuildingId('all');
                          setFilterRoomId('all');
                        }
                      }
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer inline-flex items-center gap-1 ${
                      active
                        ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 font-semibold'
                        : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                    }`}
                  >
                    <span>{g.label}</span>
                    <span className="px-1 rounded text-[10px] tabular-nums bg-white/80 dark:bg-[#0b1220] text-slate-600 dark:text-slate-300">
                      {stat?.machineCount ?? 0}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Filter Gedung & Ruangan Cascading (100% dari DB, Natural Sort RM01..RM10) */}
            <div className="flex flex-wrap items-center gap-1.5">
              <SearchableSelect
                aria-label="Filter Gedung Dashboard PM"
                value={effectiveBuildingId}
                onChange={(val) => {
                  const nextId = val || 'all';
                  setFilterBuildingId(nextId);
                  if (nextId === 'all') {
                    setFilterRoomId('all');
                  } else if (effectiveRoomId !== 'all') {
                    const currRoom = allRooms.find((r) => r.id === effectiveRoomId);
                    if (
                      !currRoom ||
                      !doesRoomBelongToBuilding(currRoom, { buildingId: nextId })
                    ) {
                      setFilterRoomId('all');
                    }
                  }
                }}
                className="luxury-input px-2.5 py-1 rounded-lg text-[11px] min-w-[180px] max-w-[230px]"
              >
                <option value="all">Semua Gedung ({relevantBuildings.length})</option>
                {relevantBuildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {formatBuildingDropdownLabel(b)}
                  </option>
                ))}
              </SearchableSelect>

              <SearchableSelect
                aria-label="Filter Ruangan Dashboard PM"
                value={effectiveBuildingId === 'all' ? 'all' : effectiveRoomId}
                disabled={effectiveBuildingId === 'all'}
                placeholder={
                  effectiveBuildingId === 'all' ? 'Pilih gedung dulu' : 'Semua Ruangan'
                }
                searchPlaceholder="Cari RMXX atau nama ruangan..."
                onChange={(val) => setFilterRoomId(val || 'all')}
                className="luxury-input px-2.5 py-1 rounded-lg text-[11px] min-w-[165px] max-w-[215px]"
              >
                {effectiveBuildingId === 'all' ? (
                  <option value="all">Pilih gedung dulu</option>
                ) : (
                  <>
                    <option value="all">Semua Ruangan ({roomOptions.length})</option>
                    {roomOptions.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </>
                )}
              </SearchableSelect>

              {hasLocationFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setGroupFilter('all');
                    setFilterBuildingId('all');
                    setFilterRoomId('all');
                  }}
                  className="px-2 py-1 rounded-lg text-[11px] font-medium bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-amber-700 dark:text-amber-300 hover:border-amber-500/60 cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 2. KARTU KPI INTERAKTIF (DRILL-DOWN 1-KLIK KE JADWAL BULANAN / OUTSTANDING / HISTORY) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
          {/* KPI 1: Pencapaian PM Bulan Terpilih */}
          <button
            type="button"
            onClick={() => openPmScheduleDrillDown({ quickFilter: 'all' })}
            title="Klik untuk membuka Jadwal Bulanan PM pada bulan & filter lokasi ini"
            className="text-left bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 hover:border-amber-400/70 dark:hover:border-amber-500/45 p-3.5 shadow-[var(--shadow-luxury-card)] transition-colors cursor-pointer group flex flex-col justify-between gap-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400">
                Pencapaian {analytics.monthLabel}
              </span>
              <FlaticonIcon
                name="arrow-up-right"
                size="xs"
                className="text-slate-400 group-hover:text-amber-600 dark:group-hover:text-amber-300 transition-colors"
              />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span
                className={`text-2xl font-semibold tabular-nums ${
                  achTone === 'emerald'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : achTone === 'amber'
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {analytics.achievementPct.toFixed(1)}%
              </span>
              <span className="text-xs font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums">
                {analytics.completedTargets}/{analytics.totalPlanTargets}
              </span>
            </div>
            <div className="space-y-1.5">
              <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700/80 overflow-hidden">
                <div
                  style={{ width: `${Math.min(100, analytics.achievementPct)}%` }}
                  className={`h-full rounded-full ${
                    achTone === 'emerald'
                      ? 'bg-emerald-500'
                      : achTone === 'amber'
                        ? 'bg-amber-500'
                        : 'bg-rose-500'
                  }`}
                />
              </div>
              <p className="text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                {analytics.completedMachines}/{analytics.scheduledMachines} mesin tuntas ·{' '}
                {analytics.pendingTargets} terjadwal
              </p>
            </div>
          </button>

          {/* KPI 2: Belum Selesai / Overdue (!) */}
          <button
            type="button"
            onClick={() => openPmScheduleDrillDown({ quickFilter: 'overdue' })}
            title="Klik untuk membuka Jadwal Bulanan PM terfilter status Belum Selesai (!)"
            className={`text-left bg-white dark:bg-[#152033] rounded-xl border p-3.5 shadow-[var(--shadow-luxury-card)] transition-colors cursor-pointer group flex flex-col justify-between gap-2 ${
              analytics.overdueTargets > 0
                ? 'border-rose-300/80 dark:border-rose-500/35 hover:border-rose-500'
                : 'border-slate-200 dark:border-slate-700/60 hover:border-emerald-400'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400">
                Belum Selesai / Overdue
              </span>
              <FlaticonIcon
                name="arrow-up-right"
                size="xs"
                className="text-slate-400 group-hover:text-rose-600 dark:group-hover:text-rose-300 transition-colors"
              />
            </div>
            <div className="flex items-baseline gap-2">
              <span
                className={`text-2xl font-semibold tabular-nums ${
                  analytics.overdueTargets > 0
                    ? 'text-rose-700 dark:text-rose-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {analytics.overdueTargets}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">jadwal (!)</span>
            </div>
            <p className="text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
              {analytics.overdueMachinesCount} mesin terdampak · Klik buka Jadwal (!)
            </p>
          </button>

          {/* KPI 3: Jadwal Hari Ini (WIB) -> Drill-Down ke Outstanding PM Hari Ini */}
          <button
            type="button"
            onClick={() => openPmOutstandingDrillDown('today')}
            title="Klik untuk membuka Outstanding PM terfilter Jadwal Hari Ini dengan grup & lokasi terpilih"
            className="text-left bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 hover:border-amber-400/70 dark:hover:border-amber-500/45 p-3.5 shadow-[var(--shadow-luxury-card)] transition-colors cursor-pointer group flex flex-col justify-between gap-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400">
                Jadwal Hari Ini (WIB)
              </span>
              <FlaticonIcon
                name="arrow-up-right"
                size="xs"
                className="text-slate-400 group-hover:text-amber-600 dark:group-hover:text-amber-300 transition-colors"
              />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                {analytics.todayPendingTargets}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                pending / {analytics.todayTotalTargets} total
              </span>
            </div>
            <p className="text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
              {analytics.todayMachinesCount} mesin · Buka Outstanding Hari Ini
            </p>
          </button>

          {/* KPI 4: Pending Minggu Ini -> Drill-Down ke Jadwal Bulanan (Minggu Ini) */}
          <button
            type="button"
            onClick={() =>
              openPmScheduleDrillDown({
                quickFilter: 'this_week',
                year: todayYmd.y,
                month: todayYmd.m,
              })
            }
            title="Klik untuk membuka Jadwal Bulanan PM terfilter Minggu Ini (Senin–Minggu WIB)"
            className="text-left bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 hover:border-sky-400/70 dark:hover:border-sky-500/45 p-3.5 shadow-[var(--shadow-luxury-card)] transition-colors cursor-pointer group flex flex-col justify-between gap-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400">
                Pending Minggu Ini
              </span>
              <FlaticonIcon
                name="arrow-up-right"
                size="xs"
                className="text-slate-400 group-hover:text-sky-600 dark:group-hover:text-sky-300 transition-colors"
              />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums text-sky-700 dark:text-sky-300">
                {analytics.thisWeekPendingTargets}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                / {analytics.thisWeekTotalTargets} target
              </span>
            </div>
            <p className="text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
              {analytics.thisWeekMachinesCount} mesin belum selesai minggu ini
            </p>
          </button>

          {/* KPI 5: Realisasi History PM (Utuh termasuk Plan Nonaktif/Soft-Delete) */}
          <button
            type="button"
            onClick={openPmHistoryDrillDown}
            title="Total realisasi History PM bulan terpilih (tetap utuh walau Plan PM lama sudah dinonaktifkan/dihapus). Klik buka History PM."
            className="text-left bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 hover:border-emerald-400/70 dark:hover:border-emerald-500/45 p-3.5 shadow-[var(--shadow-luxury-card)] transition-colors cursor-pointer group flex flex-col justify-between gap-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400">
                Realisasi History PM
              </span>
              <FlaticonIcon
                name="arrow-up-right"
                size="xs"
                className="text-slate-400 group-hover:text-emerald-600 dark:group-hover:text-emerald-300 transition-colors"
              />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums text-[#0f172a] dark:text-[#f8fafc]">
                {analytics.totalHistoryExecutions}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">eksekusi</span>
            </div>
            <p className="text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="text-emerald-700 dark:text-emerald-300 font-medium">
                {analytics.historyOkCount} OK
              </span>
              {' · '}
              <span
                className={
                  analytics.historyNgCount > 0
                    ? 'text-rose-700 dark:text-rose-300 font-semibold'
                    : ''
                }
              >
                {analytics.historyNgCount} NG
              </span>
            </p>
          </button>
        </div>

        {/* 3. MINI WORKLOAD CHART HARIAN (TREN PLAN P vs DONE D PER HARI) */}
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3 shadow-[var(--shadow-luxury-card)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Indikator Beban Harian &amp; Progres Teknisi — {analytics.monthLabel}
              </h3>
              <p className="text-[11px] text-[#475569] dark:text-slate-400">
                Perbandingan Plan (P) vs Done (D) harian dari engine Jadwal Bulanan PM (termasuk hasil geser Drag &amp; Drop).
              </p>
            </div>
            <button
              type="button"
              onClick={() => openPmScheduleDrillDown({ quickFilter: 'all' })}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-amber-800 dark:text-amber-300 hover:border-amber-500/60 cursor-pointer inline-flex items-center gap-1"
            >
              <span>Buka Matriks Jadwal</span>
              <FlaticonIcon name="arrow-up-right" size="xs" />
            </button>
          </div>
          <DailyWorkloadChart
            items={analytics.dailyWorkload}
            avgDaily={analytics.workloadThresholds.avgDaily}
            denseThreshold={analytics.workloadThresholds.denseThreshold}
            overloadThreshold={analytics.workloadThresholds.overloadThreshold}
            selectedDayIdx={selectedDayIdx}
            onSelectDayIdx={setSelectedDayIdx}
          />
        </div>

        {/* 4. BREAKDOWN PENCAPAIAN: 4 GRUP UTAMA + TOGGLE PER GEDUNG / PER RUANGAN */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Kiri: 4 Grup Utama (100% SSOT Master Mesin, tanpa Ruang Kompresor) */}
          <div className="xl:col-span-5 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3 shadow-[var(--shadow-luxury-card)]">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                  Pencapaian 4 Grup Utama PM
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Klik grup untuk menyaring dashboard atau buka jadwal langsung.
                </p>
              </div>
              <span className="text-[10.5px] font-mono text-amber-700 dark:text-amber-300 tabular-nums">
                {analytics.monthLabel}
              </span>
            </div>

            <div className="space-y-2.5">
              {analytics.groupBreakdown.map((g) => {
                const isSelected = groupFilter === g.id;
                const barTone =
                  g.planned === 0
                    ? 'bg-slate-400'
                    : g.pct >= 85
                      ? 'bg-emerald-500'
                      : g.overdue > 0
                        ? 'bg-rose-500'
                        : 'bg-amber-500';
                return (
                  <div
                    key={g.id}
                    onClick={() =>
                      setGroupFilter((prev) => (prev === g.id ? 'all' : g.id))
                    }
                    className={`rounded-xl border p-3 transition-colors cursor-pointer space-y-2 ${
                      isSelected
                        ? 'bg-amber-50/75 dark:bg-[#f59e0b]/12 border-amber-400/70 dark:border-[#f59e0b]/45'
                        : 'bg-slate-50/80 dark:bg-[#0b1220]/70 border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                          {g.label}
                        </span>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          {g.machineCount} mesin
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {g.overdue > 0 && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold tabular-nums bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300">
                            {g.overdue} overdue
                          </span>
                        )}
                        <span className="font-mono text-xs font-semibold tabular-nums text-[#0f172a] dark:text-[#f8fafc]">
                          {g.pct}%
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openPmScheduleDrillDown({
                              groupId: g.id,
                              quickFilter: g.overdue > 0 ? 'overdue' : 'all',
                            });
                          }}
                          title={`Buka Jadwal Bulanan ${g.label}`}
                          className="p-1 rounded-md bg-white dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/70 text-amber-700 dark:text-amber-300 hover:border-amber-500 cursor-pointer"
                        >
                          <FlaticonIcon name="arrow-up-right" size="xs" />
                        </button>
                      </div>
                    </div>

                    <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700/80 overflow-hidden">
                      <div
                        style={{ width: `${g.pct}%` }}
                        className={`h-full rounded-full transition-[width] duration-200 ${barTone}`}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>
                        Selesai: <strong className="text-slate-700 dark:text-slate-200">{g.done}/{g.planned}</strong> jadwal
                        {g.pending > 0 ? ` · ${g.pending} terjadwal` : ''}
                      </span>
                      <span>History: {g.historyCount}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Kanan: Breakdown Per Gedung / Per Ruangan (Toggle + Sort Tunggakan) */}
          <div className="xl:col-span-7 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3 shadow-[var(--shadow-luxury-card)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                  Breakdown Pencapaian {breakdownMode === 'building' ? 'Per Gedung' : 'Per Ruangan'}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Klik area untuk drill-down langsung ke Jadwal Bulanan PM area tersebut.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {/* Toggle Per Gedung / Per Ruangan */}
                <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/70 p-0.5 gap-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setBreakdownMode('building')}
                    className={`px-2 py-0.5 rounded-md font-medium cursor-pointer transition-colors ${
                      breakdownMode === 'building'
                        ? 'bg-white dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 font-semibold shadow-2xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                    }`}
                  >
                    Per Gedung ({sortedBuildingBreakdown.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setBreakdownMode('room')}
                    className={`px-2 py-0.5 rounded-md font-medium cursor-pointer transition-colors ${
                      breakdownMode === 'room'
                        ? 'bg-white dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 font-semibold shadow-2xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                    }`}
                  >
                    Per Ruangan ({sortedRoomBreakdown.length})
                  </button>
                </div>

                {/* Toggle Sort Tunggakan vs Urut Kode */}
                <button
                  type="button"
                  onClick={() =>
                    setBreakdownSort((s) => (s === 'overdue' ? 'code' : 'overdue'))
                  }
                  title="Ubah urutan daftar area"
                  className="px-2 py-1 rounded-lg text-[10.5px] font-medium bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/70 text-slate-600 dark:text-slate-300 hover:border-amber-400/60 cursor-pointer"
                >
                  Urut: {breakdownSort === 'overdue' ? 'Tunggakan' : 'Kode RM'}
                </button>
              </div>
            </div>

            {breakdownMode === 'building' ? (
              sortedBuildingBreakdown.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Belum ada data mesin pada filter ini.
                </div>
              ) : (
                <div className="space-y-2 max-h-[340px] overflow-y-auto lenis-scroller pr-1">
                  {sortedBuildingBreakdown.map((b) => {
                    const isUnassigned = b.buildingId === '__NO_BUILDING__';
                    const barColor =
                      b.planned === 0
                        ? 'bg-slate-400'
                        : b.pct >= 85
                          ? 'bg-emerald-500'
                          : b.overdue > 0
                            ? 'bg-rose-500'
                            : 'bg-amber-500';
                    return (
                      <button
                        key={b.buildingId}
                        type="button"
                        onClick={() => {
                          if (isUnassigned && isAdminLevel) {
                            openAssetQualityDrillDown('incomplete_location');
                            return;
                          }
                          if (!isUnassigned) {
                            openPmScheduleDrillDown({
                              buildingId: b.buildingId,
                              roomId: 'all',
                              quickFilter: b.overdue > 0 ? 'overdue' : 'all',
                            });
                          }
                        }}
                        className="w-full text-left rounded-xl bg-slate-50/80 dark:bg-[#0b1220]/70 border border-slate-200 dark:border-slate-700/60 hover:border-amber-400/65 dark:hover:border-amber-500/45 p-2.5 transition-colors cursor-pointer space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-mono text-[10px] font-bold px-1.5 py-0.2 rounded bg-white dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700 text-amber-700 dark:text-amber-300 shrink-0">
                              {b.buildingShortCode}
                            </span>
                            <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                              {b.buildingName}
                            </span>
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                              ({b.machineCount} mesin)
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 text-[11px] tabular-nums">
                            {b.overdue > 0 && (
                              <span className="px-1.5 py-0.2 rounded bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-[10px] font-semibold">
                                {b.overdue} overdue
                              </span>
                            )}
                            <span className="text-slate-600 dark:text-slate-300 font-mono">
                              {b.done}/{b.planned}
                            </span>
                            <span className="font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc] w-9 text-right">
                              {b.planned > 0 ? `${b.pct}%` : '—'}
                            </span>
                          </div>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700/80 overflow-hidden">
                          <div
                            style={{ width: `${b.planned > 0 ? b.pct : 0}%` }}
                            className={`h-full rounded-full ${barColor}`}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )
            ) : sortedRoomBreakdown.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Belum ada data ruangan pada filter ini.
              </div>
            ) : (
              <div className="space-y-2 max-h-[340px] overflow-y-auto lenis-scroller pr-1">
                {sortedRoomBreakdown.map((r) => {
                  const barColor =
                    r.planned === 0
                      ? 'bg-slate-400'
                      : r.pct >= 85
                        ? 'bg-emerald-500'
                        : r.overdue > 0
                          ? 'bg-rose-500'
                          : 'bg-amber-500';
                  return (
                    <button
                      key={r.roomKey}
                      type="button"
                      onClick={() => {
                        if (!r.hasValidRoom && isAdminLevel) {
                          openAssetQualityDrillDown('incomplete_location');
                          return;
                        }
                        if (r.hasValidRoom && r.roomId && r.buildingId) {
                          openPmScheduleDrillDown({
                            buildingId: r.buildingId,
                            roomId: r.roomId,
                            quickFilter: r.overdue > 0 ? 'overdue' : 'all',
                          });
                        }
                      }}
                      className="w-full text-left rounded-xl bg-slate-50/80 dark:bg-[#0b1220]/70 border border-slate-200 dark:border-slate-700/60 hover:border-amber-400/65 dark:hover:border-amber-500/45 p-2.5 transition-colors cursor-pointer space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono text-[10px] font-bold px-1.5 py-0.2 rounded bg-white dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700 text-amber-700 dark:text-amber-300 shrink-0">
                            {r.buildingShortCode}
                          </span>
                          <span
                            className={`text-xs font-semibold truncate ${
                              r.hasValidRoom
                                ? 'text-[#0f172a] dark:text-[#f8fafc]'
                                : 'text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {r.title}
                          </span>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                            ({r.machineCount} mesin)
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 text-[11px] tabular-nums">
                          {r.overdue > 0 && (
                            <span className="px-1.5 py-0.2 rounded bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-[10px] font-semibold">
                              {r.overdue} overdue
                            </span>
                          )}
                          <span className="text-slate-600 dark:text-slate-300 font-mono">
                            {r.done}/{r.planned}
                          </span>
                          <span className="font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc] w-9 text-right">
                            {r.planned > 0 ? `${r.pct}%` : '—'}
                          </span>
                        </div>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700/80 overflow-hidden">
                        <div
                          style={{ width: `${r.planned > 0 ? r.pct : 0}%` }}
                          className={`h-full rounded-full ${barColor}`}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* 5. TREN 6 BULAN (OK vs TEMUAN NG) + PENCAPAIAN PER FREKUENSI (SEMUA FREKUENSI TERPUSAT) */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-7 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3 shadow-[var(--shadow-luxury-card)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                  Tren Realisasi History PM 6 Bulan (OK vs Temuan NG)
                </h3>
                <p className="text-[11px] text-[#475569] dark:text-slate-400">
                  Menghitung seluruh riwayat PM secara utuh (termasuk plan lama nonaktif/dihapus).
                </p>
              </div>
              {activeTrend && (
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[11px] tabular-nums">
                  <span className="font-mono font-semibold text-amber-800 dark:text-amber-300">
                    {activeTrend.label}
                  </span>
                  <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                    {activeTrend.ok} OK
                  </span>
                  <span className="text-rose-700 dark:text-rose-300 font-semibold">
                    {activeTrend.ng} NG
                  </span>
                </div>
              )}
            </div>
            <InteractiveAreaLineChart
              series={[
                {
                  key: 'ok',
                  label: 'PM OK / Normal',
                  color: '#10B981',
                  unit: 'PM',
                  points: analytics.sixMonthTrend.map((m) => ({
                    xLabel: m.label,
                    value: m.ok,
                  })),
                },
                {
                  key: 'ng',
                  label: 'Temuan NG',
                  color: '#EF4444',
                  unit: 'NG',
                  points: analytics.sixMonthTrend.map((m) => ({
                    xLabel: m.label,
                    value: m.ng,
                  })),
                },
              ]}
              unit="PM"
              height={235}
              selectedIndex={
                selectedTrendIdx ?? Math.max(0, analytics.sixMonthTrend.length - 1)
              }
              onSelectIndex={(idx) => setSelectedTrendIdx(idx)}
            />
          </div>

          <div className="xl:col-span-5 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3 shadow-[var(--shadow-luxury-card)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                  Pencapaian per Frekuensi ({analytics.monthLabel})
                </h3>
                <p className="text-[11px] text-[#475569] dark:text-slate-400">
                  Mencakup seluruh siklus (H, M, 2M, B, 2B, 3B, 4B, 6B, T).
                </p>
              </div>
              {activeFreq && (
                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] font-mono text-amber-800 dark:text-amber-300 tabular-nums">
                  {activeFreq.label}: {activeFreq.done}/{activeFreq.planned} ({activeFreq.pct}%)
                </span>
              )}
            </div>
            <InteractiveBarChart
              categories={visibleFreqStats.map((f) => f.shortCode)}
              series={[
                {
                  key: 'planned',
                  label: 'Target',
                  color: '#D4AF37',
                  values: visibleFreqStats.map((f) => f.planned),
                },
                {
                  key: 'done',
                  label: 'Selesai',
                  color: '#10B981',
                  values: visibleFreqStats.map((f) => f.done),
                },
                {
                  key: 'overdue',
                  label: 'Overdue',
                  color: '#EF4444',
                  values: visibleFreqStats.map((f) => f.overdue),
                },
              ]}
              mode="grouped"
              height={235}
              selectedIndex={selectedFreqIdx}
              onSelectIndex={(idx) => setSelectedFreqIdx(idx)}
            />
          </div>
        </div>
      </div>
    );
  }
);

DashboardPmView.displayName = 'DashboardPmView';
