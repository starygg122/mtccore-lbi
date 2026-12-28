import React, { startTransition, useCallback, useEffect, useMemo, useState } from 'react';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { usePersistedTabSection } from '../../hooks/usePersistedTabSection';
import { useInitialLoadGuard } from '../../hooks/useDelayedSkeleton';
import { useSpareparts, useTechnicians } from '../../hooks/useCmmsQueries';
import { useMasterAssetsWithSpecs } from '../../hooks/useMasterDatabaseQueries';
import {
  useWorkOrdersV4,
  usePmPlans,
  usePmHistories,
  usePmHistoriesByYear,
  usePmScheduleRevisions,
} from '../../hooks/useMaintenanceQueries';
import {
  useActivityLogsFr43,
  useMasterAreas,
  useMasterBuildings,
  useMasterRooms,
} from '../../hooks/useActivityFr43Queries';
import { resolveAssetBuildingId } from '../../lib/roomCascading';
import { useLatestMonitoringSnapshot } from '../../hooks/useMonitoringQueries';
import { useLbiItemsHealth } from '../../hooks/useLayoutLbiQueries';
import { formatWibDate, getSyncedServerNowMs, useServerTime } from '../../hooks/useServerTime';
import { computePmDashboardAnalytics } from '../../utils/pmDashboardAnalytics';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { DashboardRekapSkeleton } from '../../components/ui/SkeletonShimmer';
import { ErrorBoundary } from '../../components/ui/ErrorBoundary';
import {
  IndustrialRadialGauge,
  InteractiveAreaLineChart,
  InteractiveBarChart,
  InteractiveDonutChart,
  MiniSparklineCard,
} from '../../components/charts/TelemetryCharts';
import { DashboardSuhuEnergyView } from './DashboardSuhuEnergyView';
import { DashboardPmView } from './DashboardPmView';
import {
  DashboardWoView,
  DashboardTeknisiView,
  DashboardMoneyExpenseView,
  DashboardGudangView,
  DashboardLayoutLbiView,
} from './DashboardKpiViews';

type DashboardSecView =
  | 'home'
  | 'suhu'
  | 'wo'
  | 'pm'
  | 'teknisi'
  | 'money_expense'
  | 'gudang'
  | 'layout';

const VIEW_TITLES: Record<DashboardSecView, string> = {
  home: 'Ringkasan KPI MTC',
  suhu: 'Monitoring Suhu & Energi',
  wo: 'Work Order',
  pm: 'Preventive Maintenance',
  teknisi: 'Kinerja Teknisi',
  money_expense: 'Money Expense',
  gudang: 'Gudangku',
  layout: 'Monitoring Layout LBI',
};

export const DashboardModule: React.FC = () => {
  const { wibDate } = useServerTime(60_000);
  const [referenceNowMs] = useState(() => getSyncedServerNowMs());
  const todayWibIso = wibDate || formatWibDate(referenceNowMs);
  const todayWibYear = Number(todayWibIso.slice(0, 4)) || 2026;
  const todayWibMonth = Number(todayWibIso.slice(5, 7)) || 12;

  const { data: wos = [], isLoading: loadingWos } = useWorkOrdersV4();
  const { data: parts = [], isLoading: loadingParts } = useSpareparts();
  const { data: assets = [], isLoading: loadingAssets } = useMasterAssetsWithSpecs();
  const { data: technicians = [] } = useTechnicians();
  const { data: pmPlans = [], isLoading: loadingPmPlans } = usePmPlans();
  const { data: pmHistories = [], isLoading: loadingPmHistories } = usePmHistories();
  const { data: currentYearPmHistories = [] } = usePmHistoriesByYear(todayWibYear);
  const { data: pmRevisions = [] } = usePmScheduleRevisions();
  const { data: activities = [] } = useActivityLogsFr43();
  const { data: masterBuildings = [] } = useMasterBuildings();
  const { data: masterRooms = [] } = useMasterRooms();
  const { data: masterAreas = [] } = useMasterAreas();
  const { data: suhuSnapshots = [] } = useLatestMonitoringSnapshot();
  const { data: lbiItems = [] } = useLbiItemsHealth();

  const mergedCurrentYearPmHistories = useMemo(() => {
    const map = new Map<string, (typeof pmHistories)[number]>();
    for (const h of pmHistories) map.set(h.id, h);
    for (const h of currentYearPmHistories) map.set(h.id, h);
    return Array.from(map.values());
  }, [pmHistories, currentYearPmHistories]);

  // SSOT Rekap PM Bulan Berjalan (100% engine yang sama persis dengan Jadwal Bulanan PM & Dashboard PM)
  const pmCurrentMonthSummary = useMemo(
    () =>
      computePmDashboardAnalytics({
        assets,
        plans: pmPlans,
        histories: mergedCurrentYearPmHistories,
        revisions: pmRevisions,
        buildings: masterBuildings,
        rooms: masterRooms,
        areas: masterAreas,
        year: todayWibYear,
        month: todayWibMonth,
        todayWibIso,
      }),
    [
      assets,
      pmPlans,
      mergedCurrentYearPmHistories,
      pmRevisions,
      masterBuildings,
      masterRooms,
      masterAreas,
      todayWibYear,
      todayWibMonth,
      todayWibIso,
    ]
  );

  const [secView, setSecView] = usePersistedTabSection<DashboardSecView>(
    'tab-dashboard',
    'home',
    ['home', 'suhu', 'wo', 'pm', 'teknisi', 'money_expense', 'gudang', 'layout'] as const
  );
  const [visitedViews, setVisitedViews] = useState<Record<DashboardSecView, boolean>>(() => ({
    home: secView === 'home',
    suhu: secView === 'suhu',
    wo: secView === 'wo',
    pm: secView === 'pm',
    teknisi: secView === 'teknisi',
    money_expense: secView === 'money_expense',
    gudang: secView === 'gudang',
    layout: secView === 'layout',
  }));
  const [secCollapsed, setSecCollapsed] = useState(false);
  const dashPerm = useModulePermission('dashboard', secView);

  const [selectedRelMonthIdx, setSelectedRelMonthIdx] = useState<number | null>(null);
  const [selectedAlarmKey, setSelectedAlarmKey] = useState<string | null>(null);
  const [selectedAssetFacIdx, setSelectedAssetFacIdx] = useState<number | null>(null);

  const handleSelectView = useCallback(
    (nextView: DashboardSecView) => {
      setVisitedViews((prev) => (prev[nextView] ? prev : { ...prev, [nextView]: true }));
      startTransition(() => {
        setSecView(nextView);
      });
    },
    [setSecView]
  );

  useEffect(() => {
    setVisitedViews((prev) => (prev[secView] ? prev : { ...prev, [secView]: true }));
  }, [secView]);

  const kpi = useMemo(() => {
    const activeWos = wos.filter(
      (w) => w.status !== 'Done' && w.status !== 'Verified' && w.status !== 'Cancelled'
    );
    const doneOrVerifiedWos = wos.filter((w) => w.status === 'Done' || w.status === 'Verified');

    const repairMinutesList = doneOrVerifiedWos
      .map((w) => Math.max(0, Number(w.downtime_minutes || w.menit_kerja || 0)))
      .filter((m) => m > 0);
    const mttrMinutes =
      repairMinutesList.length > 0
        ? repairMinutesList.reduce((acc, m) => acc + m, 0) / repairMinutesList.length
        : 0;

    const thirtyDaysAgoMs = referenceNowMs - 30 * 24 * 60 * 60 * 1000;
    const recentBreakdowns = wos.filter(
      (w) => w.status !== 'Cancelled' && new Date(w.created_at).getTime() >= thirtyDaysAgoMs
    ).length;
    const operatingHoursWindow = 30 * 24;
    const mtbfHours =
      recentBreakdowns > 0 ? operatingHoursWindow / recentBreakdowns : operatingHoursWindow;
    const mttrHours = mttrMinutes / 60;
    const availabilityPct =
      mtbfHours + mttrHours > 0 ? (mtbfHours / (mtbfHours + mttrHours)) * 100 : 100;

    const pmCompliancePct = pmCurrentMonthSummary.achievementPct;

    const lowStockCount = parts.filter(
      (p) => p.lacak_stok !== false && Number(p.current_stock || 0) <= Number(p.min_stock || 0)
    ).length;

    const suhuBahaya = suhuSnapshots.filter((s) => s.latest_status === 'Bahaya').length;
    const suhuWaspada = suhuSnapshots.filter((s) => s.latest_status === 'Waspada').length;

    const lbiBroken = lbiItems.filter((i) => i.effective_condition === 'broken').length;
    const lbiWarning = lbiItems.filter((i) => i.effective_condition === 'warning').length;
    const lbiNormal = lbiItems.filter((i) => i.effective_condition === 'normal').length;
    const lbiHealthPct = lbiItems.length > 0 ? Math.round((lbiNormal / lbiItems.length) * 100) : 100;

    const now = new Date(referenceNowMs);
    const monthlySeries = [];
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('id-ID', { month: 'short', year: '2-digit' });
      const mWos = wos.filter(
        (w) => String(w.created_at || '').slice(0, 7) === ym && w.status !== 'Cancelled'
      );
      const mDoneWos = mWos.filter((w) => w.status === 'Done' || w.status === 'Verified');
      const mMins = mDoneWos
        .map((w) => Math.max(0, Number(w.downtime_minutes || w.menit_kerja || 0)))
        .filter((x) => x > 0);
      const mMttr = mMins.length > 0 ? mMins.reduce((a, b) => a + b, 0) / mMins.length : 0;
      const mMtbf = mWos.length > 0 ? 720 / mWos.length : 720;
      const mAvail = mMtbf + mMttr / 60 > 0 ? (mMtbf / (mMtbf + mMttr / 60)) * 100 : 100;
      const mPmDone = mergedCurrentYearPmHistories.filter(
        (h) => h.status !== 'DRAFT' && String(h.tanggal || '').slice(0, 7) === ym
      ).length;

      monthlySeries.push({
        ym,
        label,
        woTotal: mWos.length,
        woDone: mDoneWos.length,
        pmDone: mPmDone,
        mttr: Math.round(mMttr),
        mtbf: Number(mMtbf.toFixed(1)),
        availability: Number(mAvail.toFixed(1)),
      });
    }

    const activeBuildings = masterBuildings.filter((b) => b.is_active !== false);
    const facilityGroups = activeBuildings.map((bldg) => {
      const list = assets.filter(
        (a) =>
          resolveAssetBuildingId(a, masterBuildings, masterRooms, masterAreas) === bldg.id
      );
      let normal = 0;
      let waspada = 0;
      let kritis = 0;
      for (const a of list) {
        const s = (a.status || '').toLowerCase();
        if (s.includes('rusak') || s.includes('stop')) kritis += 1;
        else if (s.includes('kendala') || s.includes('waspada')) waspada += 1;
        else normal += 1;
      }
      return { facility: bldg.building_name, total: list.length, normal, waspada, kritis };
    });

    return {
      openWoCount: activeWos.length,
      doneWoCount: doneOrVerifiedWos.length,
      mttrMinutes,
      mtbfHours,
      availabilityPct,
      pmCompliancePct,
      lowStockCount,
      suhuBahaya,
      suhuWaspada,
      lbiBroken,
      lbiWarning,
      lbiHealthPct,
      monthlySeries,
      facilityGroups,
    };
  }, [wos, pmCurrentMonthSummary, mergedCurrentYearPmHistories, parts, suhuSnapshots, lbiItems, assets, masterBuildings, masterRooms, masterAreas, referenceNowMs]);

  const activeRelMonth =
    kpi.monthlySeries[selectedRelMonthIdx ?? Math.max(0, kpi.monthlySeries.length - 1)] ?? null;
  const activeFacGroup =
    selectedAssetFacIdx !== null ? kpi.facilityGroups[selectedAssetFacIdx] ?? null : null;

  const isInitialLoading =
    (loadingWos && wos.length === 0) ||
    (loadingParts && parts.length === 0) ||
    (loadingAssets && assets.length === 0);
  const hasCoreCache = wos.length > 0 || parts.length > 0 || assets.length > 0;
  const { showSkeleton: showDashboardSkeleton, isPendingInitial: isDashboardPendingInitial } =
    useInitialLoadGuard(isInitialLoading, hasCoreCache, 150);

  const secItems: SecBarItem[] = dashPerm.filterSecItems([
    {
      id: 'home',
      label: 'Ringkasan KPI MTC',
      icon: 'dashboard-panel',
      badge: kpi.openWoCount > 0 ? kpi.openWoCount : undefined,
      badgeTone: kpi.openWoCount > 0 ? 'waspada' : 'normal',
    },
    {
      id: 'suhu',
      label: 'Monitoring Suhu & Energi',
      icon: 'thermometer-half',
      badge: kpi.suhuBahaya > 0 ? kpi.suhuBahaya : undefined,
      badgeTone: kpi.suhuBahaya > 0 ? 'kritis' : 'normal',
    },
    {
      id: 'wo',
      label: 'Persentase WO',
      icon: 'wrench-simple',
      badge: wos.length || undefined,
      badgeTone: 'gold',
    },
    {
      id: 'pm',
      label: 'Persentase PM',
      icon: 'calendar-check',
      badge: `${Math.round(pmCurrentMonthSummary.achievementPct)}%`,
      badgeTone:
        pmCurrentMonthSummary.achievementPct >= 85
          ? 'normal'
          : pmCurrentMonthSummary.overdueTargets > 0
            ? 'kritis'
            : 'waspada',
    },
    {
      id: 'teknisi',
      label: 'Kinerja Teknisi',
      icon: 'users',
      badge: technicians.length || undefined,
      badgeTone: 'gold',
    },
    {
      id: 'money_expense',
      label: 'Money Expense',
      icon: 'shopping-cart',
    },
    {
      id: 'gudang',
      label: 'Gudangku',
      icon: 'boxes',
      badge: kpi.lowStockCount > 0 ? kpi.lowStockCount : undefined,
      badgeTone: kpi.lowStockCount > 0 ? 'kritis' : 'normal',
    },
    {
      id: 'layout',
      label: 'Monitoring Layout LBI',
      icon: 'map-marker',
      badge: kpi.lbiBroken > 0 ? kpi.lbiBroken : undefined,
      badgeTone: kpi.lbiBroken > 0 ? 'kritis' : kpi.lbiWarning > 0 ? 'waspada' : 'normal',
    },
  ]);

  useEffect(() => {
    if (secItems.length > 0 && !secItems.some((it) => it.id === secView)) {
      handleSelectView(secItems[0].id as DashboardSecView);
    }
  }, [secItems, secView, handleSelectView]);

  const totalActiveAlarms = kpi.suhuBahaya + kpi.lbiBroken + kpi.lowStockCount + kpi.openWoCount;

  return (
    <div className="w-full px-4 sm:px-5 py-4 pb-10">
      <div className="flex flex-col lg:flex-row items-start gap-4">
        <SecondarySidebar
          title="Dashboard"
          items={secItems}
          activeItemId={secView}
          onSelect={(id) => handleSelectView(id as DashboardSecView)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((prev) => !prev)}
        />

        <div className="flex-1 min-w-0 w-full space-y-4">
          {/* Header Ringkas */}
          <div className="rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 px-4 py-3 shadow-[var(--shadow-luxury-card)] flex items-center justify-between gap-3">
            <h1 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc] tracking-tight">
              {VIEW_TITLES[secView]}
            </h1>
            <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400 hidden sm:inline">
              LBI 1 · LBI 2 Mandu &amp; Seaweed
            </span>
          </div>

          {/* Ringkasan KPI (Keep-Alive visibility) */}
          <div className={secView === 'home' ? 'block' : 'hidden'}>
            {isDashboardPendingInitial ? (
              showDashboardSkeleton ? (
                <DashboardRekapSkeleton kpiCount={4} showCharts />
              ) : (
                <div aria-busy="true" className="min-h-[420px]" />
              )
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
                  <MiniSparklineCard
                    title="Work Order Aktif"
                    value={`${kpi.openWoCount} WO`}
                    subtitle={`MTTR ${Math.round(kpi.mttrMinutes)} mnt · MTBF ${kpi.mtbfHours.toFixed(1)} jam`}
                    points={kpi.monthlySeries.map((m) => m.woTotal)}
                    color="#f59e0b"
                    onClick={() => handleSelectView('wo')}
                  />
                  <MiniSparklineCard
                    title="PM Compliance Bulan Ini"
                    value={`${pmCurrentMonthSummary.achievementPct.toFixed(1)}%`}
                    subtitle={`${pmCurrentMonthSummary.completedTargets}/${pmCurrentMonthSummary.totalPlanTargets} selesai · ${pmCurrentMonthSummary.overdueTargets} overdue`}
                    points={pmCurrentMonthSummary.sixMonthTrend.map((m) => m.total)}
                    color={
                      pmCurrentMonthSummary.achievementPct >= 85
                        ? '#10B981'
                        : pmCurrentMonthSummary.overdueTargets > 0
                          ? '#EF4444'
                          : '#F59E0B'
                    }
                    onClick={() => handleSelectView('pm')}
                  />
                  <MiniSparklineCard
                    title="Stok Kritis Gudangku"
                    value={`${kpi.lowStockCount} SKU`}
                    subtitle={`Dari ${parts.length} total SKU`}
                    points={kpi.monthlySeries.map((m) => Math.max(0, m.woDone))}
                    color={kpi.lowStockCount > 0 ? '#EF4444' : '#10B981'}
                    onClick={() => handleSelectView('gudang')}
                  />
                  <MiniSparklineCard
                    title="Kesehatan Layout LBI"
                    value={`${kpi.lbiHealthPct}%`}
                    subtitle={`Rusak ${kpi.lbiBroken} · Wear ≥ 80%: ${kpi.lbiWarning}`}
                    points={kpi.monthlySeries.map((m) => m.availability)}
                    color={kpi.lbiBroken > 0 ? '#F59E0B' : '#0284c7'}
                    onClick={() => handleSelectView('layout')}
                  />
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                  <div className="xl:col-span-4 bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)] flex flex-col justify-between gap-3">
                    <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                      Availability Mesin (30 Hari)
                    </p>
                    <div className="py-1 flex justify-center">
                      <IndustrialRadialGauge
                        value={kpi.availabilityPct}
                        max={100}
                        unit="%"
                        label="Availability"
                        sublabel={`MTTR ${Math.round(kpi.mttrMinutes)} mnt · MTBF ${kpi.mtbfHours.toFixed(1)} jam`}
                        color={
                          kpi.availabilityPct >= 95
                            ? '#10B981'
                            : kpi.availabilityPct >= 85
                              ? '#f59e0b'
                              : '#EF4444'
                        }
                      />
                    </div>
                    {activeRelMonth && (
                      <div className="pt-3 border-t border-slate-200 dark:border-slate-700/60 grid grid-cols-3 gap-2 text-center text-xs tabular-nums">
                        <div className="rounded-lg bg-slate-50 dark:bg-[#1e293b] py-2">
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">Bulan</p>
                          <p className="font-mono font-semibold text-amber-700 dark:text-amber-300 mt-0.5">
                            {activeRelMonth.label}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-[#1e293b] py-2">
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">MTTR</p>
                          <p className="font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-0.5">
                            {activeRelMonth.mttr} mnt
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-[#1e293b] py-2">
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">MTBF</p>
                          <p className="font-mono font-semibold text-emerald-700 dark:text-emerald-300 mt-0.5">
                            {activeRelMonth.mtbf} jam
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="xl:col-span-8 bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)] space-y-3">
                    <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                      Tren Reliability 6 Bulan
                    </p>
                    <InteractiveAreaLineChart
                      series={[
                        {
                          key: 'avail',
                          label: 'Availability (%)',
                          color: '#10B981',
                          unit: '%',
                          points: kpi.monthlySeries.map((m) => ({
                            xLabel: m.label,
                            value: m.availability,
                          })),
                        },
                        {
                          key: 'mttr',
                          label: 'MTTR (mnt)',
                          color: '#f59e0b',
                          unit: 'mnt',
                          fill: false,
                          dashed: true,
                          points: kpi.monthlySeries.map((m) => ({
                            xLabel: m.label,
                            value: m.mttr,
                          })),
                        },
                      ]}
                      height={255}
                      selectedIndex={selectedRelMonthIdx ?? Math.max(0, kpi.monthlySeries.length - 1)}
                      onSelectIndex={(idx) => setSelectedRelMonthIdx(idx)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                  <div className="xl:col-span-5 bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)] space-y-3">
                    <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                      Peringatan &amp; Antrean Aktif
                    </p>
                    <InteractiveDonutChart
                      segments={[
                        { key: 'wo', label: 'WO Aktif', value: kpi.openWoCount, color: '#f59e0b' },
                        { key: 'gudang', label: 'Stok Kritis', value: kpi.lowStockCount, color: '#0284c7' },
                        { key: 'suhu', label: 'Alarm Suhu Bahaya', value: kpi.suhuBahaya, color: '#EF4444' },
                        { key: 'layout', label: 'Layout LBI Rusak', value: kpi.lbiBroken, color: '#8b5cf6' },
                      ]}
                      centerValue={String(totalActiveAlarms)}
                      centerLabel="Perhatian"
                      selectedKey={selectedAlarmKey}
                      onSelectKey={(k) => {
                        setSelectedAlarmKey(k);
                        if (k === 'wo' || k === 'gudang' || k === 'suhu' || k === 'layout') {
                          handleSelectView(k);
                        }
                      }}
                    />
                  </div>

                  <div className="xl:col-span-7 bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                        Kondisi Aset Mesin per Area ({assets.length} Unit)
                      </p>
                      {activeFacGroup && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-amber-800 dark:text-amber-300 tabular-nums">
                          {activeFacGroup.facility}: {activeFacGroup.normal}/{activeFacGroup.total}{' '}
                          normal
                        </span>
                      )}
                    </div>
                    <InteractiveBarChart
                      categories={kpi.facilityGroups.map((f) => f.facility)}
                      series={[
                        {
                          key: 'normal',
                          label: 'Normal',
                          color: '#10B981',
                          values: kpi.facilityGroups.map((f) => f.normal),
                        },
                        {
                          key: 'waspada',
                          label: 'Kendala',
                          color: '#F59E0B',
                          values: kpi.facilityGroups.map((f) => f.waspada),
                        },
                        {
                          key: 'kritis',
                          label: 'Rusak / Stop',
                          color: '#EF4444',
                          values: kpi.facilityGroups.map((f) => f.kritis),
                        },
                      ]}
                      mode="stacked"
                      height={230}
                      selectedIndex={selectedAssetFacIdx}
                      onSelectIndex={(idx) => setSelectedAssetFacIdx(idx)}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Keep-Alive Sub-Views: tetap ter-mount setelah pertama dibuka agar pindah sub-menu 0ms */}
          {visitedViews.suhu && (
            <div className={secView === 'suhu' ? 'block' : 'hidden'}>
              <ErrorBoundary title="Gagal memuat Monitoring Suhu & Energi">
                <DashboardSuhuEnergyView snapshots={suhuSnapshots} />
              </ErrorBoundary>
            </div>
          )}
          {visitedViews.wo && (
            <div className={secView === 'wo' ? 'block' : 'hidden'}>
              <ErrorBoundary title="Gagal memuat Work Order">
                <DashboardWoView workOrders={wos} />
              </ErrorBoundary>
            </div>
          )}
          {visitedViews.pm && (
            <div className={secView === 'pm' ? 'block' : 'hidden'}>
              <ErrorBoundary title="Gagal memuat Preventive Maintenance">
                <DashboardPmView
                  assets={assets}
                  loadingAssets={loadingAssets}
                  plans={pmPlans}
                  loadingPlans={loadingPmPlans}
                  histories={pmHistories}
                  loadingHistories={loadingPmHistories}
                  revisions={pmRevisions}
                  todayWibIso={todayWibIso}
                />
              </ErrorBoundary>
            </div>
          )}
          {visitedViews.teknisi && (
            <div className={secView === 'teknisi' ? 'block' : 'hidden'}>
              <ErrorBoundary title="Gagal memuat Kinerja Teknisi">
                <DashboardTeknisiView
                  technicians={technicians}
                  workOrders={wos}
                  pmHistories={pmHistories}
                  activities={activities}
                />
              </ErrorBoundary>
            </div>
          )}
          {visitedViews.money_expense && (
            <div className={secView === 'money_expense' ? 'block' : 'hidden'}>
              <ErrorBoundary title="Gagal memuat Money Expense">
                <DashboardMoneyExpenseView spareparts={parts} />
              </ErrorBoundary>
            </div>
          )}
          {visitedViews.gudang && (
            <div className={secView === 'gudang' ? 'block' : 'hidden'}>
              <ErrorBoundary title="Gagal memuat Gudangku">
                <DashboardGudangView spareparts={parts} />
              </ErrorBoundary>
            </div>
          )}
          {visitedViews.layout && (
            <div className={secView === 'layout' ? 'block' : 'hidden'}>
              <ErrorBoundary title="Gagal memuat Monitoring Layout LBI">
                <DashboardLayoutLbiView items={lbiItems} />
              </ErrorBoundary>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
