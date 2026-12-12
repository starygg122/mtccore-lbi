import React, { useEffect, useMemo, useState } from 'react';
import { useModulePermission } from '../../hooks/useGranularRbac';
import {
  useSpareparts,
  useAssets,
  useTechnicians,
} from '../../hooks/useCmmsQueries';
import {
  useWorkOrdersV4,
  usePmPlans,
  usePmHistories,
} from '../../hooks/useMaintenanceQueries';
import { useActivityLogsFr43 } from '../../hooks/useActivityFr43Queries';
import { useLatestMonitoringSnapshot } from '../../hooks/useMonitoringQueries';
import { useLbiItemsHealth } from '../../hooks/useLayoutLbiQueries';
import { formatWibDate, getSyncedServerNowMs } from '../../hooks/useServerTime';
import { SplitWordHeading } from '../../components/ui/MotionPrimitives';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { SkeletonCard } from '../../components/ui/SkeletonShimmer';
import { ErrorBoundary } from '../../components/ui/ErrorBoundary';
import {
  IndustrialRadialGauge,
  InteractiveAreaLineChart,
  InteractiveBarChart,
  InteractiveDonutChart,
  MiniSparklineCard,
} from '../../components/charts/TelemetryCharts';
import { DashboardSuhuEnergyView } from './DashboardSuhuEnergyView';
import {
  DashboardWoView,
  DashboardPmView,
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

const VIEW_META: Record<DashboardSecView, { title: string; subtitle: string }> = {
  home: {
    title: 'Ringkasan KPI & Reliability MTC',
    subtitle: 'Kurva tren Availability, MTTR, MTBF, alarm aktif, dan perbandingan operasional lintas fasilitas.',
  },
  suhu: {
    title: 'Monitoring Suhu & Energi Telemetry',
    subtitle: 'Visualisasi kurva suhu dengan batas Min–Max, telemetri energi Listrik/Air/Gas, dan riwayat foto bukti.',
  },
  wo: {
    title: 'Analitik & Persentase Work Order',
    subtitle: 'Tren bulanan WO masuk vs selesai, distribusi 8 status, dan perbandingan beban per departemen.',
  },
  pm: {
    title: 'Analitik & Persentase Preventive PM',
    subtitle: 'Kurva eksekusi PM (OK vs NG) dan pencapaian realisasi berdasarkan area serta frekuensi.',
  },
  teknisi: {
    title: 'Kurva Kinerja Teknisi Lapangan',
    subtitle: 'Perbandingan penyelesaian WO, eksekusi PM, dan Activity Shift per personel (tanpa Super Admin).',
  },
  money_expense: {
    title: 'Money Expense — Belanja MTC',
    subtitle: 'Pengeluaran pembelian MTC per kategori (Stacked Bar), komposisi biaya, dan ranking dinamis real-time.',
  },
  gudang: {
    title: 'Gudangku — Stok & Pemakaian Part MTC',
    subtitle: 'Ringkasan angka stok gudang, Top 5 Consumable kritis perlu order, kesehatan stok tipis, dan tren pemakaian part.',
  },
  layout: {
    title: 'Monitoring Kesehatan Layout LBI',
    subtitle: 'Distribusi kondisi Normal, Wear ≥ 80%, dan Rusak lintas 6 layer dan 3 area fasilitas.',
  },
};

export const DashboardModule: React.FC = () => {
  const { data: wos = [], isLoading: loadingWos } = useWorkOrdersV4();
  const { data: parts = [], isLoading: loadingParts } = useSpareparts();
  const { data: assets = [], isLoading: loadingAssets } = useAssets();
  const { data: technicians = [] } = useTechnicians();
  const { data: pmPlans = [] } = usePmPlans();
  const { data: pmHistories = [] } = usePmHistories();
  const { data: activities = [] } = useActivityLogsFr43();
  const { data: suhuSnapshots = [] } = useLatestMonitoringSnapshot();
  const { data: lbiItems = [] } = useLbiItemsHealth();

  const [secView, setSecView] = useState<DashboardSecView>('home');
  const [secCollapsed, setSecCollapsed] = useState(false);
  const dashPerm = useModulePermission('dashboard', secView);
  const [referenceNowMs] = useState(() => getSyncedServerNowMs());

  // State interaktif grafik pada Ringkasan KPI MTC (`home`)
  const [selectedRelMonthIdx, setSelectedRelMonthIdx] = useState<number | null>(null);
  const [selectedAlarmKey, setSelectedAlarmKey] = useState<string | null>(null);
  const [selectedAssetFacIdx, setSelectedAssetFacIdx] = useState<number | null>(null);

  // Kalkulasi KPI MTC & Tren 6 Bulan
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
    const mtbfHours = recentBreakdowns > 0 ? operatingHoursWindow / recentBreakdowns : operatingHoursWindow;
    const mttrHours = mttrMinutes / 60;
    const availabilityPct =
      mtbfHours + mttrHours > 0 ? (mtbfHours / (mtbfHours + mttrHours)) * 100 : 100;

    const currentMonth = formatWibDate(referenceNowMs).slice(0, 7);
    const activePmPlans = pmPlans.filter((p) => p.is_active);
    const donePmPlanIds = new Set(
      pmHistories
        .filter((h) => String(h.tanggal || '').slice(0, 7) === currentMonth && h.plan_id)
        .map((h) => h.plan_id as string)
    );
    const pmCompliancePct =
      activePmPlans.length > 0 ? (donePmPlanIds.size / activePmPlans.length) * 100 : 100;

    const lowStockCount = parts.filter(
      (p) => p.lacak_stok !== false && Number(p.current_stock || 0) <= Number(p.min_stock || 0)
    ).length;

    const suhuBahaya = suhuSnapshots.filter((s) => s.latest_status === 'Bahaya').length;
    const suhuWaspada = suhuSnapshots.filter((s) => s.latest_status === 'Waspada').length;

    const lbiBroken = lbiItems.filter((i) => i.effective_condition === 'broken').length;
    const lbiWarning = lbiItems.filter((i) => i.effective_condition === 'warning').length;
    const lbiNormal = lbiItems.filter((i) => i.effective_condition === 'normal').length;
    const lbiHealthPct = lbiItems.length > 0 ? Math.round((lbiNormal / lbiItems.length) * 100) : 100;

    // Tren 6 bulan untuk Kurva Reliability (Availability %, MTTR mnt, MTBF jam, WO, PM)
    const now = new Date(referenceNowMs);
    const monthlySeries = [];
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('id-ID', { month: 'short', year: '2-digit' });
      const mWos = wos.filter((w) => String(w.created_at || '').slice(0, 7) === ym && w.status !== 'Cancelled');
      const mDoneWos = mWos.filter((w) => w.status === 'Done' || w.status === 'Verified');
      const mMins = mDoneWos
        .map((w) => Math.max(0, Number(w.downtime_minutes || w.menit_kerja || 0)))
        .filter((x) => x > 0);
      const mMttr = mMins.length > 0 ? mMins.reduce((a, b) => a + b, 0) / mMins.length : 0;
      const mMtbf = mWos.length > 0 ? 720 / mWos.length : 720;
      const mAvail = mMtbf + mMttr / 60 > 0 ? (mMtbf / (mMtbf + mMttr / 60)) * 100 : 100;
      const mPmDone = pmHistories.filter((h) => String(h.tanggal || '').slice(0, 7) === ym).length;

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

    // Kondisi aset per fasilitas
    const facilityGroups = ['LBI 1', 'LBI 2 - Mandu', 'LBI 2 - Seaweed'].map((fac) => {
      const list = assets.filter((a) => {
        if (a.gedung_area) return a.gedung_area === fac;
        if (fac === 'LBI 1') return a.facility === 'LBI 1';
        return a.facility === 'LBI 2' && fac === 'LBI 2 - Mandu';
      });
      let normal = 0;
      let waspada = 0;
      let kritis = 0;
      for (const a of list) {
        const s = (a.status || '').toLowerCase();
        if (s.includes('rusak') || s.includes('stop')) kritis += 1;
        else if (s.includes('kendala') || s.includes('waspada')) waspada += 1;
        else normal += 1;
      }
      return { facility: fac, total: list.length, normal, waspada, kritis };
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
  }, [wos, pmPlans, pmHistories, parts, suhuSnapshots, lbiItems, assets, referenceNowMs]);

  const activeRelMonth =
    kpi.monthlySeries[selectedRelMonthIdx ?? Math.max(0, kpi.monthlySeries.length - 1)] ?? null;
  const activeFacGroup =
    selectedAssetFacIdx !== null ? kpi.facilityGroups[selectedAssetFacIdx] ?? null : null;

  const isInitialLoading = loadingWos || loadingParts || loadingAssets;

  // 8 Sec-bar Utama (tersaring otomatis oleh RBAC granular sub-menu)
  const secItems: SecBarItem[] = dashPerm.filterSecItems([
    {
      id: 'home',
      label: 'Ringkasan KPI MTC',
      description: 'MTTR, MTBF & Availability',
      icon: 'dashboard-panel',
      badge: kpi.openWoCount > 0 ? kpi.openWoCount : undefined,
      badgeTone: kpi.openWoCount > 0 ? 'waspada' : 'normal',
    },
    {
      id: 'suhu',
      label: 'Monitoring Suhu & Energi',
      description: 'Kurva suhu & telemetri',
      icon: 'thermometer-half',
      badge: kpi.suhuBahaya > 0 ? kpi.suhuBahaya : undefined,
      badgeTone: kpi.suhuBahaya > 0 ? 'kritis' : 'normal',
    },
    {
      id: 'wo',
      label: 'Persentase WO',
      description: 'Kurva, status & dept',
      icon: 'wrench-simple',
      badge: wos.length || undefined,
      badgeTone: 'gold',
    },
    {
      id: 'pm',
      label: 'Persentase PM',
      description: 'Pencapaian & tren NG',
      icon: 'calendar-check',
      badge: `${Math.round(kpi.pmCompliancePct)}%`,
      badgeTone: kpi.pmCompliancePct >= 85 ? 'normal' : 'waspada',
    },
    {
      id: 'teknisi',
      label: 'Kinerja Teknisi',
      description: 'Beban WO, PM & Activity',
      icon: 'users',
      badge: technicians.length || undefined,
      badgeTone: 'gold',
    },
    {
      id: 'money_expense',
      label: 'Money Expense',
      description: 'Belanja MTC',
      icon: 'shopping-cart',
    },
    {
      id: 'gudang',
      label: 'Gudangku',
      description: 'Stok & pemakaian part MTC',
      icon: 'boxes',
      badge: kpi.lowStockCount > 0 ? kpi.lowStockCount : undefined,
      badgeTone: kpi.lowStockCount > 0 ? 'kritis' : 'normal',
    },
    {
      id: 'layout',
      label: 'Monitoring Layout LBI',
      description: '6 layer · 3 area',
      icon: 'map-marker',
      badge: kpi.lbiBroken > 0 ? kpi.lbiBroken : undefined,
      badgeTone: kpi.lbiBroken > 0 ? 'kritis' : kpi.lbiWarning > 0 ? 'waspada' : 'normal',
    },
  ]);

  useEffect(() => {
    if (secItems.length > 0 && !secItems.some((it) => it.id === secView)) {
      setSecView(secItems[0].id as DashboardSecView);
    }
  }, [secItems, secView]);

  const totalActiveAlarms = kpi.suhuBahaya + kpi.lbiBroken + kpi.lowStockCount + kpi.openWoCount;

  return (
    <div className="w-full px-4 sm:px-6 py-5 pb-20">
      <div className="flex flex-col lg:flex-row items-start gap-4">
        {/* Zona 3 — Secondary Sidebar (Tanpa footer Status Pabrik & tanpa lg:w-auto agar collapse mulus) */}
        <SecondarySidebar
          title="Sec-bar Utama"
          subtitle="Komando KPI 8 dimensi"
          items={secItems}
          activeItemId={secView}
          onSelect={(id) => setSecView(id as DashboardSecView)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((prev) => !prev)}
          layoutIdPrefix="dashboard-secbar"
        />

        {/* Kontainer Grafik & Data Visual (otomatis melebar penuh saat Sec-bar diciutkan) */}
        <div className="flex-1 min-w-0 w-full space-y-5">
          {/* Header Bersih Tanpa Tombol Shortcut */}
          <div className="rounded-2xl bg-[#0E1117] border border-white/[0.08] px-5 py-4 shadow-[var(--shadow-luxury-card)]">
            <p className="text-[11px] font-medium text-[#E8C670]">
              PT Laukita Bersama Indonesia · LBI 1, LBI 2 Mandu &amp; Seaweed
            </p>
            <SplitWordHeading
              as="h1"
              text={VIEW_META[secView].title}
              className="text-xl sm:text-2xl font-semibold text-[#F8FAFC] tracking-tight mt-0.5"
            />
            <p className="text-xs text-[#A1A1AA] mt-0.5">{VIEW_META[secView].subtitle}</p>
          </div>

          {secView === 'home' && (
            <>
              {isInitialLoading ? (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <SkeletonCard lines={4} />
                  <SkeletonCard lines={4} />
                  <SkeletonCard lines={4} />
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Baris 1: Mini Sparkline KPI Strip (Adaptasi AI Energy Management Dashboard) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
                    <MiniSparklineCard
                      title="Work Order Aktif"
                      value={`${kpi.openWoCount} WO`}
                      subtitle={`MTTR ${Math.round(kpi.mttrMinutes)} mnt · MTBF ${kpi.mtbfHours.toFixed(1)} jam`}
                      points={kpi.monthlySeries.map((m) => m.woTotal)}
                      color="#D4AF37"
                      onClick={() => setSecView('wo')}
                    />
                    <MiniSparklineCard
                      title="PM Compliance Bulan Ini"
                      value={`${kpi.pmCompliancePct.toFixed(1)}%`}
                      subtitle={`${pmPlans.filter((p) => p.is_active).length} jadwal PM aktif`}
                      points={kpi.monthlySeries.map((m) => m.pmDone)}
                      color="#10B981"
                      onClick={() => setSecView('pm')}
                    />
                    <MiniSparklineCard
                      title="Stok Kritis Gudangku"
                      value={`${kpi.lowStockCount} SKU`}
                      subtitle={`Dari ${parts.length} total master SKU`}
                      points={kpi.monthlySeries.map((m) => Math.max(0, m.woDone))}
                      color={kpi.lowStockCount > 0 ? '#EF4444' : '#10B981'}
                      onClick={() => setSecView('gudang')}
                    />
                    <MiniSparklineCard
                      title="Kesehatan Layout LBI"
                      value={`${kpi.lbiHealthPct}%`}
                      subtitle={`Rusak ${kpi.lbiBroken} · Wear ≥ 80%: ${kpi.lbiWarning}`}
                      points={kpi.monthlySeries.map((m) => m.availability)}
                      color={kpi.lbiBroken > 0 ? '#F59E0B' : '#38BDF8'}
                      onClick={() => setSecView('layout')}
                    />
                  </div>

                  {/* Baris 2: Radial Gauge Availability + Kurva Reliability 6 Bulan */}
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                    <div className="xl:col-span-4 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 flex flex-col justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold text-[#E8C670]">Availability Mesin Global</p>
                        <p className="text-[11px] text-[#71717A] mt-0.5">
                          Kalkulasi real-time rasio MTBF / (MTBF + MTTR) 30 hari.
                        </p>
                      </div>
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
                              ? '#D4AF37'
                              : '#EF4444'
                          }
                        />
                      </div>
                      {activeRelMonth && (
                        <div className="pt-3 border-t border-white/[0.06] grid grid-cols-3 gap-2 text-center text-xs tabular-nums">
                          <div className="rounded-lg bg-[#141821] py-2">
                            <p className="text-[10px] text-[#71717A]">Bulan</p>
                            <p className="font-mono font-semibold text-[#F3DC99] mt-0.5">
                              {activeRelMonth.label}
                            </p>
                          </div>
                          <div className="rounded-lg bg-[#141821] py-2">
                            <p className="text-[10px] text-[#71717A]">MTTR</p>
                            <p className="font-mono font-semibold text-[#F8FAFC] mt-0.5">
                              {activeRelMonth.mttr} mnt
                            </p>
                          </div>
                          <div className="rounded-lg bg-[#141821] py-2">
                            <p className="text-[10px] text-[#71717A]">MTBF</p>
                            <p className="font-mono font-semibold text-[#6EE7B7] mt-0.5">
                              {activeRelMonth.mtbf} jam
                            </p>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="xl:col-span-8 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
                      <div>
                        <p className="text-xs font-semibold text-[#E8C670]">
                          Kurva Tren Reliability &amp; Beban Operasional (6 Bulan)
                        </p>
                        <p className="text-[11px] text-[#A1A1AA]">
                          Klik titik bulan untuk menyinkronkan angka MTTR, MTBF, dan Availability di panel kiri.
                        </p>
                      </div>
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
                            color: '#D4AF37',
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

                  {/* Baris 3: Donut Active Alarms + Stacked Bar Kondisi Aset per Fasilitas */}
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                    <div className="xl:col-span-5 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
                      <div>
                        <p className="text-xs font-semibold text-[#E8C670]">
                          Distribusi Peringatan &amp; Antrean Aktif
                        </p>
                        <p className="text-[11px] text-[#71717A]">
                          Klik segmen untuk berpindah langsung ke sub-menu terkait.
                        </p>
                      </div>
                      <InteractiveDonutChart
                        segments={[
                          { key: 'wo', label: 'WO Aktif', value: kpi.openWoCount, color: '#D4AF37' },
                          { key: 'gudang', label: 'Stok Kritis', value: kpi.lowStockCount, color: '#F59E0B' },
                          { key: 'suhu', label: 'Alarm Suhu Bahaya', value: kpi.suhuBahaya, color: '#EF4444' },
                          { key: 'layout', label: 'Layout LBI Rusak', value: kpi.lbiBroken, color: '#A78BFA' },
                        ]}
                        centerValue={String(totalActiveAlarms)}
                        centerLabel="Total Perhatian"
                        selectedKey={selectedAlarmKey}
                        onSelectKey={(k) => {
                          setSelectedAlarmKey(k);
                          if (k === 'wo' || k === 'gudang' || k === 'suhu' || k === 'layout') {
                            setSecView(k);
                          }
                        }}
                      />
                    </div>

                    <div className="xl:col-span-7 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold text-[#E8C670]">
                            Perbandingan Kondisi Aset Mesin per Area ({assets.length} Unit)
                          </p>
                          <p className="text-[11px] text-[#71717A]">
                            Klik batang area untuk melihat komposisi Normal, Kendala, dan Rusak.
                          </p>
                        </div>
                        {activeFacGroup && (
                          <span className="px-2.5 py-1 rounded-lg bg-[#141821] border border-[#D4AF37]/30 text-[11px] font-mono text-[#F3DC99] tabular-nums">
                            {activeFacGroup.facility}: {activeFacGroup.normal}/{activeFacGroup.total} normal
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
            </>
          )}

          <ErrorBoundary key={secView} title={`Gagal memuat ${VIEW_META[secView].title}`}>
            {secView === 'suhu' && <DashboardSuhuEnergyView snapshots={suhuSnapshots} />}

            {secView === 'wo' && <DashboardWoView workOrders={wos} />}

            {secView === 'pm' && <DashboardPmView plans={pmPlans} histories={pmHistories} />}

            {secView === 'teknisi' && (
              <DashboardTeknisiView
                technicians={technicians}
                workOrders={wos}
                pmHistories={pmHistories}
                activities={activities}
              />
            )}

            {secView === 'money_expense' && <DashboardMoneyExpenseView spareparts={parts} />}

            {secView === 'gudang' && <DashboardGudangView spareparts={parts} />}

            {secView === 'layout' && <DashboardLayoutLbiView items={lbiItems} />}
          </ErrorBoundary>
        </div>
      </div>
    </div>
  );
};
