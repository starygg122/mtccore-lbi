import React, { useEffect, useMemo, useState } from 'react';
import type { PmHistoryRecord, PmPlanRecord, WorkOrderV4 } from '../../hooks/useMaintenanceQueries';
import { PM_FREQUENCIES, normalizePmFrequency } from '../../constants/pmFrequencies';
import {
  useSyncMissedOutstandings,
  useTechnicianKpiEvents,
  type ActivityLogFr43,
} from '../../hooks/useActivityFr43Queries';
import type { Sparepart, TechnicianUser } from '../../hooks/useCmmsQueries';
import {
  usePurchaseOrders,
  usePurchaseRequests,
  useReceivingOrders,
} from '../../hooks/useGudangkuQueries';
import type { LbiLayoutItemHealth } from '../../hooks/useLayoutLbiQueries';
import { formatMonthYearId } from '../../lib/dateFormat';
import { formatWibDate, getSyncedServerNowMs } from '../../hooks/useServerTime';
import { GudangkuExpenseDashboard } from '../gudangku/GudangkuExpenseDashboard';
import { DashboardGudangkuStockView } from '../gudangku/DashboardGudangkuStockView';
import {
  InteractiveAreaLineChart,
  InteractiveBarChart,
  InteractiveDonutChart,
  type DonutSegment,
} from '../../components/charts/TelemetryCharts';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { VirtualTable, type VirtualColumn } from '../../components/ui/VirtualTable';

function buildLast6Months(anchorMs: number): Array<{ key: string; label: string }> {
  const now = new Date(anchorMs);
  const months: Array<{ key: string; label: string }> = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = formatMonthYearId(key);
    months.push({ key, label });
  }
  return months;
}

const WO_STATUS_COLORS: Record<string, string> = {
  Approval: '#F59E0B',
  Open: '#D4AF37',
  'In Progress': '#38BDF8',
  'Waiting Part': '#FB923C',
  'Kurang TTD': '#A78BFA',
  Done: '#10B981',
  Verified: '#059669',
  Cancelled: '#71717A',
};

// ============================================================================
// SEC-BAR 3: PERSENTASE WORK ORDER (KURVA TREN + DONUT STATUS + BAR DEPARTEMEN)
// ============================================================================
export const DashboardWoView: React.FC<{
  workOrders: WorkOrderV4[];
}> = ({ workOrders }) => {
  const [anchorNowMs] = useState(() => getSyncedServerNowMs());
  const [selectedMonthIdx, setSelectedMonthIdx] = useState<number | null>(null);
  const [selectedStatusKey, setSelectedStatusKey] = useState<string | null>(null);
  const [selectedDeptIdx, setSelectedDeptIdx] = useState<number | null>(null);

  const total = workOrders.length;

  const monthlyData = useMemo(() => {
    const months = buildLast6Months(anchorNowMs);
    return months.map((m) => {
      const list = workOrders.filter((w) => String(w.created_at || '').slice(0, 7) === m.key);
      const completed = list.filter((w) => w.status === 'Done' || w.status === 'Verified').length;
      const open = list.filter(
        (w) => w.status !== 'Done' && w.status !== 'Verified' && w.status !== 'Cancelled'
      ).length;
      const avgDowntime =
        list.length > 0
          ? Math.round(
              list.reduce((acc, w) => acc + Math.max(0, Number(w.downtime_minutes || w.menit_kerja || 0)), 0) /
                list.length
            )
          : 0;
      return {
        ...m,
        total: list.length,
        completed,
        open,
        rate: list.length > 0 ? Math.round((completed / list.length) * 100) : 100,
        avgDowntime,
      };
    });
  }, [workOrders, anchorNowMs]);

  const activeMonth =
    monthlyData[selectedMonthIdx ?? Math.max(0, monthlyData.length - 1)] ?? null;

  const statusSegments = useMemo<DonutSegment[]>(() => {
    const order = [
      'Approval',
      'Open',
      'In Progress',
      'Waiting Part',
      'Kurang TTD',
      'Done',
      'Verified',
      'Cancelled',
    ];
    return order.map((st) => ({
      key: st,
      label: st,
      value: workOrders.filter((w) => w.status === st).length,
      color: WO_STATUS_COLORS[st] || '#94A3B8',
    }));
  }, [workOrders]);

  const deptBreakdown = useMemo(() => {
    const map = new Map<string, { total: number; done: number; open: number }>();
    for (const w of workOrders) {
      const dept = (w.departemen || 'Umum').trim() || 'Umum';
      const cur = map.get(dept) || { total: 0, done: 0, open: 0 };
      cur.total += 1;
      if (w.status === 'Done' || w.status === 'Verified') cur.done += 1;
      else if (w.status !== 'Cancelled') cur.open += 1;
      map.set(dept, cur);
    }
    return Array.from(map.entries())
      .map(([dept, stats]) => ({
        dept,
        ...stats,
        pctDone: stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0,
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 8);
  }, [workOrders]);

  const activeDept =
    selectedDeptIdx !== null ? deptBreakdown[selectedDeptIdx] ?? null : deptBreakdown[0] ?? null;

  const inspectedStatusWos = useMemo(() => {
    if (!selectedStatusKey) return workOrders.slice(0, 8);
    return workOrders.filter((w) => w.status === selectedStatusKey).slice(0, 8);
  }, [workOrders, selectedStatusKey]);

  return (
    <div className="space-y-4">
      {/* Kurva Tren Bulanan WO + Detail Bulan Terpilih */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3">
          <div>
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
              Kurva Tren Work Order 6 Bulan Terakhir (Masuk vs Selesai)
            </p>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              Klik titik bulan pada grafik untuk melihat rasio penyelesaian &amp; rata-rata downtime.
            </p>
          </div>
          <InteractiveAreaLineChart
            series={[
              {
                key: 'masuk',
                label: 'WO Masuk',
                color: '#D4AF37',
                unit: 'WO',
                points: monthlyData.map((m) => ({ xLabel: m.label, value: m.total })),
              },
              {
                key: 'selesai',
                label: 'Selesai / Verified',
                color: '#10B981',
                unit: 'WO',
                points: monthlyData.map((m) => ({ xLabel: m.label, value: m.completed })),
              },
            ]}
            unit="WO"
            height={260}
            selectedIndex={selectedMonthIdx ?? Math.max(0, monthlyData.length - 1)}
            onSelectIndex={(idx) => setSelectedMonthIdx(idx)}
          />
        </div>

        <div className="xl:col-span-4 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 flex flex-col justify-between gap-3">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Detail Periode Terpilih</p>
              <span className="font-mono text-xs text-amber-800 dark:text-amber-300">{activeMonth?.label || '-'}</span>
            </div>
            {activeMonth && (
              <div className="space-y-2.5 text-xs">
                <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 flex items-baseline justify-between">
                  <span className="text-[#475569] dark:text-slate-400">Rasio Closing WO</span>
                  <span className="text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {activeMonth.rate}%
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-700/60">
                  <span className="text-[#475569] dark:text-slate-400">WO Masuk</span>
                  <span className="font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc]">{activeMonth.total}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-700/60">
                  <span className="text-[#475569] dark:text-slate-400">Selesai / Verified</span>
                  <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">{activeMonth.completed}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-700/60">
                  <span className="text-[#475569] dark:text-slate-400">Masih Aktif</span>
                  <span className="font-mono font-semibold text-amber-800 dark:text-amber-300">{activeMonth.open}</span>
                </div>
                <div className="flex justify-between py-1.5">
                  <span className="text-[#475569] dark:text-slate-400">Rata-rata Downtime</span>
                  <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">
                    {activeMonth.avgDowntime} mnt
                  </span>
                </div>
              </div>
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">Total kumulatif: {total} Work Order</p>
        </div>
      </div>

      {/* Donut Distribusi 8 Status + Bar Departemen */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-6 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Distribusi 8 Status Work Order</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Klik segmen status untuk menyaring sampel WO.</p>
            </div>
            {selectedStatusKey && (
              <button
                type="button"
                onClick={() => setSelectedStatusKey(null)}
                className="text-[11px] text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
              >
                Reset filter
              </button>
            )}
          </div>
          <InteractiveDonutChart
            segments={statusSegments}
            centerValue={String(total)}
            centerLabel="Total WO"
            selectedKey={selectedStatusKey}
            onSelectKey={(k) => setSelectedStatusKey((prev) => (prev === k ? null : k))}
          />

          {/* Sampel WO sesuai segmen klik */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-700/60 space-y-1.5">
            <p className="text-[11px] font-medium text-[#475569] dark:text-slate-400">
              {selectedStatusKey ? `Daftar WO Status "${selectedStatusKey}"` : 'Work Order Terbaru'}
            </p>
            <div className="space-y-1.5 max-h-40 overflow-y-auto lenis-scroller pr-1">
              {inspectedStatusWos.length === 0 ? (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Tidak ada WO dengan status ini.</p>
              ) : (
                inspectedStatusWos.map((w) => (
                  <div
                    key={w.id}
                    className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-mono text-amber-700 dark:text-amber-300 mr-2">{w.wo_number}</span>
                      <span className="text-[#0f172a] dark:text-[#f8fafc] truncate">
                        {w.master_assets?.asset_name || w.objek_non_mesin || 'Umum'}
                      </span>
                    </div>
                    <StatusBadge
                      tone={
                        w.status === 'Verified' || w.status === 'Done'
                          ? 'normal'
                          : w.status === 'Cancelled'
                          ? 'neutral'
                          : 'waspada'
                      }
                      label={w.status}
                    />
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="xl:col-span-6 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Perbandingan WO per Departemen</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Klik batang departemen untuk melihat detail performa.</p>
            </div>
            {activeDept && (
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] font-mono text-amber-800 dark:text-amber-300 tabular-nums">
                {activeDept.dept}: {activeDept.pctDone}% selesai
              </span>
            )}
          </div>
          <InteractiveBarChart
            categories={deptBreakdown.map((d) => d.dept)}
            series={[
              { key: 'total', label: 'Total WO', color: '#D4AF37', values: deptBreakdown.map((d) => d.total) },
              { key: 'done', label: 'Selesai', color: '#10B981', values: deptBreakdown.map((d) => d.done) },
              { key: 'open', label: 'Aktif', color: '#F59E0B', values: deptBreakdown.map((d) => d.open) },
            ]}
            mode="grouped"
            height={265}
            selectedIndex={selectedDeptIdx}
            onSelectIndex={(idx) => setSelectedDeptIdx(idx)}
          />
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// SEC-BAR 4: PERSENTASE PREVENTIVE MAINTENANCE (PM)
// ============================================================================
export const DashboardPmView: React.FC<{
  plans: PmPlanRecord[];
  histories: PmHistoryRecord[];
}> = ({ plans, histories }) => {
  const [anchorNowMs] = useState(() => getSyncedServerNowMs());
  const currentMonth = formatWibDate(anchorNowMs).slice(0, 7);

  const [selectedAreaIdx, setSelectedAreaIdx] = useState<number | null>(null);
  const [selectedFreqIdx, setSelectedFreqIdx] = useState<number | null>(null);
  const [selectedTrendIdx, setSelectedTrendIdx] = useState<number | null>(null);

  const activePlans = useMemo(() => plans.filter((p) => p.is_active), [plans]);
  const monthHistories = useMemo(
    () => histories.filter((h) => String(h.tanggal || '').slice(0, 7) === currentMonth),
    [histories, currentMonth]
  );

  const executedPlanIds = useMemo(() => {
    const set = new Set<string>();
    for (const h of monthHistories) {
      if (h.plan_id) set.add(h.plan_id);
    }
    return set;
  }, [monthHistories]);

  const byArea = useMemo(() => {
    const map = new Map<string, { total: number; done: number; overdue: PmPlanRecord[] }>();
    for (const p of activePlans) {
      const key = p.lokasi || 'Lainnya';
      const cur = map.get(key) || { total: 0, done: 0, overdue: [] };
      cur.total += 1;
      if (executedPlanIds.has(p.id)) cur.done += 1;
      else cur.overdue.push(p);
      map.set(key, cur);
    }
    return Array.from(map.entries()).map(([lokasi, v]) => ({
      lokasi,
      total: v.total,
      done: v.done,
      pending: v.overdue.length,
      overdue: v.overdue,
      pct: v.total > 0 ? Math.round((v.done / v.total) * 100) : 100,
    }));
  }, [activePlans, executedPlanIds]);

  const byFreq = useMemo(() => {
    return PM_FREQUENCIES.map((meta) => {
      const list = activePlans.filter(
        (p) => normalizePmFrequency(p.frekuensi, p.catatan) === meta.value
      );
      const done = list.filter((p) => executedPlanIds.has(p.id)).length;
      return {
        frekuensi: meta.label,
        shortCode: meta.shortCode,
        total: list.length,
        done,
        pending: list.length - done,
        pct: list.length > 0 ? Math.round((done / list.length) * 100) : 100,
      };
    });
  }, [activePlans, executedPlanIds]);

  const monthlyTrend = useMemo(() => {
    const months = buildLast6Months(anchorNowMs);
    return months.map((m) => {
      const list = histories.filter((h) => String(h.tanggal || '').slice(0, 7) === m.key);
      const ng = list.filter((h) => (h.hasil || '').toUpperCase().includes('NG')).length;
      return {
        ...m,
        total: list.length,
        ok: list.length - ng,
        ng,
      };
    });
  }, [histories, anchorNowMs]);

  const activeArea =
    selectedAreaIdx !== null ? byArea[selectedAreaIdx] ?? null : byArea[0] ?? null;
  const activeFreq =
    selectedFreqIdx !== null
      ? byFreq[selectedFreqIdx] ?? null
      : byFreq.find((f) => f.total > 0) ?? byFreq[3] ?? byFreq[0] ?? null;
  const activeTrend =
    monthlyTrend[selectedTrendIdx ?? Math.max(0, monthlyTrend.length - 1)] ?? null;

  return (
    <div className="space-y-4">
      {/* Kurva Tren Eksekusi PM 6 Bulan (OK vs Temuan NG) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3">
          <div>
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
              Kurva Eksekusi Preventive Maintenance 6 Bulan (OK vs Temuan NG)
            </p>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              Klik titik bulan untuk melihat rincian hasil eksekusi PM dan jumlah temuan NG.
            </p>
          </div>
          <InteractiveAreaLineChart
            series={[
              {
                key: 'ok',
                label: 'PM OK / Normal',
                color: '#10B981',
                unit: 'PM',
                points: monthlyTrend.map((m) => ({ xLabel: m.label, value: m.ok })),
              },
              {
                key: 'ng',
                label: 'Temuan NG',
                color: '#EF4444',
                unit: 'NG',
                points: monthlyTrend.map((m) => ({ xLabel: m.label, value: m.ng })),
              },
            ]}
            unit="PM"
            height={250}
            selectedIndex={selectedTrendIdx ?? Math.max(0, monthlyTrend.length - 1)}
            onSelectIndex={(idx) => setSelectedTrendIdx(idx)}
          />
        </div>

        <div className="xl:col-span-4 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Detail Bulan PM</p>
            <span className="font-mono text-xs text-amber-800 dark:text-amber-300">{activeTrend?.label || currentMonth}</span>
          </div>
          {activeTrend && (
            <div className="space-y-2.5 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 flex items-baseline justify-between">
                <span className="text-[#475569] dark:text-slate-400">Total Eksekusi</span>
                <span className="text-2xl font-semibold tabular-nums text-[#0f172a] dark:text-[#f8fafc]">
                  {activeTrend.total}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-700/60">
                <span className="text-[#475569] dark:text-slate-400">Hasil Normal / OK</span>
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">{activeTrend.ok}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-700/60">
                <span className="text-[#475569] dark:text-slate-400">Temuan NG (Auto-WO)</span>
                <span className="font-mono font-semibold text-red-700 dark:text-red-300">{activeTrend.ng}</span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-[#475569] dark:text-slate-400">Jadwal Aktif Bulan Ini</span>
                <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">{activePlans.length}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Grafik Batang Area & Frekuensi */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Pencapaian PM per Area ({currentMonth})</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Klik area untuk menyaring daftar PM belum terealisasi.</p>
            </div>
            {activeArea && (
              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] font-mono text-amber-800 dark:text-amber-300 tabular-nums">
                {activeArea.lokasi}: {activeArea.pct}%
              </span>
            )}
          </div>
          <InteractiveBarChart
            categories={byArea.map((a) => a.lokasi)}
            series={[
              { key: 'done', label: 'Terealisasi', color: '#10B981', values: byArea.map((a) => a.done) },
              { key: 'pending', label: 'Belum PM', color: '#F59E0B', values: byArea.map((a) => a.pending) },
            ]}
            mode="stacked"
            height={240}
            selectedIndex={selectedAreaIdx}
            onSelectIndex={(idx) => setSelectedAreaIdx(idx)}
          />
        </div>

        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Pencapaian PM per Frekuensi</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Perbandingan target vs realisasi per siklus.</p>
            </div>
            {activeFreq && (
              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] font-mono text-amber-800 dark:text-amber-300 tabular-nums">
                {activeFreq.frekuensi}: {activeFreq.done}/{activeFreq.total} ({activeFreq.pct}%)
              </span>
            )}
          </div>
          <InteractiveBarChart
            categories={byFreq.map((f) => f.shortCode)}
            series={[
              { key: 'total', label: 'Target', color: '#D4AF37', values: byFreq.map((f) => f.total) },
              { key: 'done', label: 'Terealisasi', color: '#10B981', values: byFreq.map((f) => f.done) },
            ]}
            mode="grouped"
            height={240}
            selectedIndex={selectedFreqIdx}
            onSelectIndex={(idx) => setSelectedFreqIdx(idx)}
          />
        </div>
      </div>

      {/* Daftar Ringkas Overdue pada Area Terpilih */}
      {activeArea && activeArea.overdue.length > 0 && (
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2.5">
          <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
            Antrean Belum PM — {activeArea.lokasi} ({activeArea.overdue.length} jadwal)
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 max-h-48 overflow-y-auto lenis-scroller pr-1">
            {activeArea.overdue.slice(0, 24).map((p) => (
              <div
                key={p.id}
                className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-2 text-xs"
              >
                <span className="text-[#0f172a] dark:text-[#f8fafc] truncate">{p.mesin}</span>
                <span className="text-[11px] font-mono text-[#475569] dark:text-slate-400 shrink-0">{p.frekuensi}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// SEC-BAR 5: KINERJA TEKNISI (STRICT: TANPA SUPER_ADMIN!)
// ============================================================================
interface TechnicianPerfRow {
  id: string;
  full_name: string;
  username: string;
  role: string;
  department: string;
  woAssigned: number;
  woDone: number;
  avgWoMinutes: number;
  pmDone: number;
  activityCount: number;
  missedCount: number;
  excusedCount: number;
  completionRate: number;
  kpiScore: number;
}

export const DashboardTeknisiView: React.FC<{
  technicians: TechnicianUser[];
  workOrders: WorkOrderV4[];
  pmHistories: PmHistoryRecord[];
  activities: ActivityLogFr43[];
}> = ({ technicians, workOrders, pmHistories, activities }) => {
  const [selectedTechIdx, setSelectedTechIdx] = useState<number | null>(null);
  const { data: kpiEvents = [] } = useTechnicianKpiEvents(500);
  const { mutateAsync: syncMissedAsync } = useSyncMissedOutstandings();

  useEffect(() => {
    void syncMissedAsync(false).catch(() => {});
  }, [syncMissedAsync]);

  const rows = useMemo<TechnicianPerfRow[]>(() => {
    const eligible = technicians.filter(
      (t) => (t.role as string) !== 'super_admin' && (t.role as string) !== 'viewer'
    );

    return eligible
      .map((tech) => {
        const fullName = String(tech.full_name || tech.username || '').trim();
        const lowerName = fullName.toLowerCase();
        const matchesPicEntry = (entry: unknown): boolean => {
          if (!entry) return false;
          if (typeof entry === 'string') {
            return lowerName !== '' && entry.trim().toLowerCase() === lowerName;
          }
          if (typeof entry === 'object') {
            const rec = entry as { id?: unknown; nama?: unknown; full_name?: unknown; name?: unknown };
            if (rec.id && rec.id === tech.id) return true;
            const rawNama = rec.nama ?? rec.full_name ?? rec.name ?? '';
            const picName = String(rawNama || '').trim().toLowerCase();
            return lowerName !== '' && picName === lowerName;
          }
          return false;
        };

        const myWos = workOrders.filter((w) => {
          if (w.assigned_technician_id === tech.id) return true;
          if (Array.isArray(w.multi_pic)) {
            return w.multi_pic.some(matchesPicEntry);
          }
          return false;
        });
        const woDoneList = myWos.filter((w) => w.status === 'Done' || w.status === 'Verified');
        const totalMin = woDoneList.reduce(
          (acc, w) => acc + Math.max(0, Number(w.menit_kerja || w.downtime_minutes || 0)),
          0
        );
        const pmDone =
          lowerName === ''
            ? 0
            : pmHistories.filter(
                (h) =>
                  String(h.teknisi_1 || '').trim().toLowerCase() === lowerName ||
                  String(h.teknisi_2 || '').trim().toLowerCase() === lowerName ||
                  String(h.teknisi_3 || '').trim().toLowerCase() === lowerName
              ).length;
        const activityCount = activities.filter((a) => {
          if (Array.isArray(a.pic) && a.pic.some(matchesPicEntry)) {
            return true;
          }
          return lowerName !== '' && String(a.pic_names || '').toLowerCase().includes(lowerName);
        }).length;

        const myEvents = kpiEvents.filter(
          (ev) =>
            ev.user_id === tech.id ||
            ev.technician_id === tech.id ||
            (lowerName !== '' && String(ev.technician_name || '').trim().toLowerCase() === lowerName)
        );
        const missedCount = myEvents.filter(
          (ev) => ev.event_type === 'MISSED' && ev.kpi_penalty_flag
        ).length;
        const excusedCount = myEvents.filter(
          (ev) =>
            !ev.kpi_penalty_flag &&
            (ev.event_type === 'EXCUSED_OPER' || ev.event_type === 'EXCUSED_RESCHEDULE')
        ).length;
        const completionRate =
          myWos.length > 0 ? Math.round((woDoneList.length / myWos.length) * 100) : 100;
        const kpiScore = Math.max(0, Math.min(100, completionRate - missedCount * 10));

        return {
          id: tech.id,
          full_name: fullName || '-',
          username: tech.username || '-',
          role: tech.role,
          department: tech.department || 'Maintenance',
          woAssigned: myWos.length,
          woDone: woDoneList.length,
          avgWoMinutes: woDoneList.length > 0 ? Math.round(totalMin / woDoneList.length) : 0,
          pmDone,
          activityCount,
          missedCount,
          excusedCount,
          completionRate,
          kpiScore,
        };
      })
      .sort((a, b) => b.woDone + b.pmDone + b.activityCount - (a.woDone + a.pmDone + a.activityCount));
  }, [technicians, workOrders, pmHistories, activities, kpiEvents]);

  const topChartRows = rows.slice(0, 10);
  const activeTech =
    selectedTechIdx !== null ? topChartRows[selectedTechIdx] ?? rows[0] ?? null : rows[0] ?? null;

  const columns: VirtualColumn<TechnicianPerfRow>[] = [
    {
      key: 'name',
      header: 'Teknisi',
      sortValue: (r) => r.full_name || r.username || '',
      filterValue: (r) => `${r.full_name} ${r.username} ${r.department}`,
      render: (r) => (
        <div>
          <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{r.full_name}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            @{r.username} · {r.department}
          </p>
        </div>
      ),
    },
    {
      key: 'wo',
      header: 'WO Selesai / Total',
      align: 'right',
      sortValue: (r) => r.woDone,
      filterValue: (r) => `${r.woDone} / ${r.woAssigned}`,
      render: (r) => (
        <span className="font-mono text-[#0f172a] dark:text-[#f8fafc]">
          {r.woDone} / {r.woAssigned}
        </span>
      ),
    },
    {
      key: 'rate',
      header: 'Rate WO',
      align: 'center',
      sortValue: (r) => r.completionRate,
      filterValue: (r) => `${r.completionRate}%`,
      render: (r) => (
        <StatusBadge
          tone={r.completionRate >= 80 ? 'normal' : r.completionRate >= 50 ? 'waspada' : 'kritis'}
          label={`${r.completionRate}%`}
        />
      ),
    },
    {
      key: 'avg',
      header: 'Rata-rata Kerja',
      align: 'right',
      sortValue: (r) => r.avgWoMinutes,
      filterValue: (r) => `${r.avgWoMinutes} mnt`,
      render: (r) => <span className="font-mono text-[#475569] dark:text-slate-400">{r.avgWoMinutes} mnt</span>,
    },
    {
      key: 'pm',
      header: 'Eksekusi PM',
      align: 'right',
      sortValue: (r) => r.pmDone,
      filterValue: (r) => String(r.pmDone),
      render: (r) => <span className="font-mono text-amber-700 dark:text-amber-300">{r.pmDone}</span>,
    },
    {
      key: 'act',
      header: 'Activity Shift',
      align: 'right',
      sortValue: (r) => r.activityCount,
      filterValue: (r) => String(r.activityCount),
      render: (r) => <span className="font-mono text-slate-700 dark:text-slate-300">{r.activityCount}</span>,
    },
    {
      key: 'missed',
      header: 'Missed',
      align: 'center',
      sortValue: (r) => r.missedCount,
      render: (r) =>
        r.missedCount > 0 ? (
          <StatusBadge tone="kritis" icon={false} label={`${r.missedCount} Missed`} />
        ) : (
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">0</span>
        ),
    },
    {
      key: 'excused',
      header: 'Excused',
      align: 'center',
      sortValue: (r) => r.excusedCount,
      render: (r) =>
        r.excusedCount > 0 ? (
          <StatusBadge tone="normal" icon={false} label={`${r.excusedCount} Oper/Resch`} />
        ) : (
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">0</span>
        ),
    },
    {
      key: 'kpi',
      header: 'Skor KPI',
      align: 'center',
      sortValue: (r) => r.kpiScore,
      render: (r) => (
        <StatusBadge
          tone={r.kpiScore >= 85 ? 'normal' : r.kpiScore >= 65 ? 'waspada' : 'kritis'}
          label={`${r.kpiScore}%`}
        />
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3">
          <div>
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
              Grafik Beban &amp; Produktivitas Teknisi (WO · PM · Activity)
            </p>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              Klik batang teknisi untuk menampilkan rincian metrik kinerja (Super Admin dikecualikan otomatis).
            </p>
          </div>
          <InteractiveBarChart
            categories={topChartRows.map((t) => (t.full_name || t.username || '-').split(' ')[0])}
            series={[
              { key: 'wo', label: 'WO Selesai', color: '#D4AF37', values: topChartRows.map((t) => t.woDone) },
              { key: 'pm', label: 'Eksekusi PM', color: '#10B981', values: topChartRows.map((t) => t.pmDone) },
              {
                key: 'act',
                label: 'Activity Shift',
                color: '#38BDF8',
                values: topChartRows.map((t) => t.activityCount),
              },
              {
                key: 'missed',
                label: 'Missed (Penalti)',
                color: '#EF4444',
                values: topChartRows.map((t) => t.missedCount),
              },
            ]}
            mode="stacked"
            height={260}
            selectedIndex={selectedTechIdx ?? 0}
            onSelectIndex={(idx) => setSelectedTechIdx(idx)}
          />
        </div>

        <div className="xl:col-span-4 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3">
          <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Inspektor Kinerja Teknisi</p>
          {activeTech ? (
            <div className="space-y-2.5 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60">
                <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">{activeTech.full_name}</p>
                <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-0.5">
                  @{activeTech.username} · {activeTech.department}
                </p>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-700/60">
                <span className="text-[#475569] dark:text-slate-400">WO Selesai / Ditugaskan</span>
                <span className="font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                  {activeTech.woDone} / {activeTech.woAssigned} ({activeTech.completionRate}%)
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-700/60">
                <span className="text-[#475569] dark:text-slate-400">Rata-rata Durasi WO</span>
                <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">
                  {activeTech.avgWoMinutes} menit
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-700/60">
                <span className="text-[#475569] dark:text-slate-400">Preventive PM Selesai</span>
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">{activeTech.pmDone}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-700/60">
                <span className="text-[#475569] dark:text-slate-400">Activity Logbook Shift</span>
                <span className="font-mono font-semibold text-sky-700 dark:text-sky-300">{activeTech.activityCount}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-700/60">
                <span className="text-[#475569] dark:text-slate-400">Missed / Tidak Dikerjakan</span>
                <span className="font-mono font-semibold text-red-700 dark:text-red-300">{activeTech.missedCount}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-700/60">
                <span className="text-[#475569] dark:text-slate-400">Oper Shift / Reschedule (Excused)</span>
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">{activeTech.excusedCount}</span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-[#475569] dark:text-slate-400">Skor KPI Teknisi</span>
                <span className="font-mono font-bold text-amber-800 dark:text-amber-300">{activeTech.kpiScore}%</span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">Belum ada data personel teknisi aktif.</p>
          )}
        </div>
      </div>

      <VirtualTable
        data={rows}
        columns={columns}
        getRowKey={(r) => r.id}
        maxHeightClass="max-h-72"
        onRowClick={(r) => {
          const idx = topChartRows.findIndex((t) => t.id === r.id);
          if (idx >= 0) setSelectedTechIdx(idx);
        }}
        emptyTitle="Belum ada data kinerja teknisi"
        emptyDescription="Data akan muncul otomatis saat teknisi aktif memiliki penugasan WO, PM, atau Activity."
        emptyIcon="users"
      />
    </div>
  );
};

// ============================================================================
// SEC-BAR 6: MONEY EXPENSE — SUB-MENU TUNGGAL "BELANJA MTC"
// ============================================================================
export const DashboardMoneyExpenseView: React.FC<{
  spareparts: Sparepart[];
}> = ({ spareparts }) => {
  const { data: purchaseOrders = [], isLoading: loadingPos } = usePurchaseOrders(1000);
  const { data: purchaseRequests = [], isLoading: loadingPrs } = usePurchaseRequests(1000);
  const { data: receivingOrders = [], isLoading: loadingRos } = useReceivingOrders(1000);

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-xs font-semibold text-amber-800 dark:text-amber-300">
            Belanja MTC
          </span>
          <span className="text-[11px] text-[#475569] dark:text-slate-400">
            Analitik pengeluaran pembelian MTC per kategori &amp; tren real-time
          </span>
        </div>
      </div>

      <GudangkuExpenseDashboard
        purchaseOrders={purchaseOrders}
        purchaseRequests={purchaseRequests}
        receivingOrders={receivingOrders}
        spareparts={spareparts}
        isLoading={
          (loadingPos && purchaseOrders.length === 0) ||
          (loadingPrs && purchaseRequests.length === 0) ||
          (loadingRos && receivingOrders.length === 0)
        }
      />
    </div>
  );
};

// ============================================================================
// SEC-BAR 7: GUDANGKU — STOK & PEMAKAIAN PART MTC (TERPISAH DARI MONEY EXPENSE)
// ============================================================================
export const DashboardGudangView: React.FC<{
  spareparts: Sparepart[];
}> = ({ spareparts }) => {
  return <DashboardGudangkuStockView sparepartsOverride={spareparts} />;
};

// ============================================================================
// SEC-BAR 7: MONITORING LAYOUT LBI (DONUT KONDISI + STACKED BAR 6 LAYER & 3 AREA)
// ============================================================================
const LAYER_LABELS: Record<string, string> = {
  penerangan: 'Penerangan',
  emg_lamp: 'EMG Lamp',
  cctv: 'CCTV',
  panel_listrik: 'Panel Listrik',
  ac_unit: 'AC Unit',
  air_curtain: 'Air Curtain',
};

export const DashboardLayoutLbiView: React.FC<{
  items: LbiLayoutItemHealth[];
}> = ({ items }) => {
  const [selectedCondKey, setSelectedCondKey] = useState<string | null>(null);
  const [selectedLayerIdx, setSelectedLayerIdx] = useState<number | null>(null);
  const [selectedAreaIdx, setSelectedAreaIdx] = useState<number | null>(null);

  const totals = useMemo(() => {
    const normal = items.filter((i) => i.effective_condition === 'normal').length;
    const warning = items.filter((i) => i.effective_condition === 'warning').length;
    const broken = items.filter((i) => i.effective_condition === 'broken').length;
    return { normal, warning, broken, total: items.length };
  }, [items]);

  const byLayer = useMemo(() => {
    return Object.keys(LAYER_LABELS).map((lk) => {
      const subset = items.filter((i) => i.layer_key === lk);
      const normal = subset.filter((i) => i.effective_condition === 'normal').length;
      const warning = subset.filter((i) => i.effective_condition === 'warning').length;
      const broken = subset.filter((i) => i.effective_condition === 'broken').length;
      const alerts = subset.filter((i) => i.effective_condition !== 'normal');
      return {
        layerKey: lk,
        label: LAYER_LABELS[lk],
        total: subset.length,
        normal,
        warning,
        broken,
        alerts,
        healthPct: subset.length > 0 ? Math.round((normal / subset.length) * 100) : 100,
      };
    });
  }, [items]);

  const byArea = useMemo(() => {
    const map = new Map<string, { title: string; normal: number; warning: number; broken: number; total: number }>();
    for (const item of items) {
      const key = item.area_key || 'other';
      const cur = map.get(key) || {
        title: item.area_title || key,
        normal: 0,
        warning: 0,
        broken: 0,
        total: 0,
      };
      cur.total += 1;
      if (item.effective_condition === 'broken') cur.broken += 1;
      else if (item.effective_condition === 'warning') cur.warning += 1;
      else cur.normal += 1;
      map.set(key, cur);
    }
    return Array.from(map.values());
  }, [items]);

  const activeLayer =
    selectedLayerIdx !== null ? byLayer[selectedLayerIdx] ?? null : byLayer[0] ?? null;

  const alertItemsPreview = useMemo(() => {
    if (selectedCondKey) {
      return items.filter((i) => i.effective_condition === selectedCondKey).slice(0, 12);
    }
    if (activeLayer && activeLayer.alerts.length > 0) return activeLayer.alerts.slice(0, 12);
    return items.filter((i) => i.effective_condition !== 'normal').slice(0, 12);
  }, [items, selectedCondKey, activeLayer]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-5 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3">
          <div>
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Komposisi Kondisi Layout LBI</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Klik segmen untuk memfilter daftar titik di panel inspeksi.
            </p>
          </div>
          <InteractiveDonutChart
            segments={[
              { key: 'normal', label: 'Normal', value: totals.normal, color: '#10B981' },
              { key: 'warning', label: 'Waspada (Wear ≥ 80%)', value: totals.warning, color: '#F59E0B' },
              { key: 'broken', label: 'Rusak / Broken', value: totals.broken, color: '#EF4444' },
            ]}
            centerValue={
              totals.total > 0 ? `${Math.round((totals.normal / totals.total) * 100)}%` : '100%'
            }
            centerLabel={`${totals.total} Titik Total`}
            selectedKey={selectedCondKey}
            onSelectKey={(k) => setSelectedCondKey((prev) => (prev === k ? null : k))}
          />
        </div>

        <div className="xl:col-span-7 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Kondisi 6 Layer Komponen</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Klik batang layer untuk melihat detail titik rusak / wear &ge; 80%.
              </p>
            </div>
            {activeLayer && (
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] font-mono text-amber-800 dark:text-amber-300 tabular-nums">
                {activeLayer.label}: {activeLayer.healthPct}% sehat ({activeLayer.total} titik)
              </span>
            )}
          </div>
          <InteractiveBarChart
            categories={byLayer.map((l) => l.label)}
            series={[
              { key: 'normal', label: 'Normal', color: '#10B981', values: byLayer.map((l) => l.normal) },
              { key: 'warning', label: 'Wear ≥ 80%', color: '#F59E0B', values: byLayer.map((l) => l.warning) },
              { key: 'broken', label: 'Rusak', color: '#EF4444', values: byLayer.map((l) => l.broken) },
            ]}
            mode="stacked"
            height={240}
            selectedIndex={selectedLayerIdx ?? 0}
            onSelectIndex={(idx) => {
              setSelectedLayerIdx(idx);
              setSelectedCondKey(null);
            }}
          />
        </div>
      </div>

      {/* Stacked Bar 3 Area + Daftar Titik Waspada/Rusak */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-6 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3">
          <div>
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Perbandingan Kesehatan 3 Area Fasilitas</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">LBI 1, LBI 2 - Mandu, dan LBI 2 - Seaweed.</p>
          </div>
          <InteractiveBarChart
            categories={byArea.map((a) => a.title)}
            series={[
              { key: 'normal', label: 'Normal', color: '#10B981', values: byArea.map((a) => a.normal) },
              { key: 'warning', label: 'Wear ≥ 80%', color: '#F59E0B', values: byArea.map((a) => a.warning) },
              { key: 'broken', label: 'Rusak', color: '#EF4444', values: byArea.map((a) => a.broken) },
            ]}
            mode="stacked"
            height={230}
            selectedIndex={selectedAreaIdx}
            onSelectIndex={(idx) => setSelectedAreaIdx(idx)}
          />
        </div>

        <div className="xl:col-span-6 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
              Titik Perlu Perhatian ({alertItemsPreview.length})
            </p>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {selectedCondKey ? `Filter: ${selectedCondKey}` : activeLayer?.label || 'Semua layer'}
            </span>
          </div>
          {alertItemsPreview.length === 0 ? (
            <div className="py-10 text-center text-xs text-emerald-700 dark:text-emerald-300">
              Seluruh titik pada kategori ini dalam kondisi normal.
            </div>
          ) : (
            <div className="space-y-1.5 max-h-56 overflow-y-auto lenis-scroller pr-1">
              {alertItemsPreview.map((it) => (
                <div
                  key={it.id}
                  className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono text-amber-700 dark:text-amber-300 mr-2">{it.item_code}</span>
                    <span className="text-[#0f172a] dark:text-[#f8fafc] truncate">{it.room_name || it.area_title}</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 ml-2 tabular-nums">
                      Wear {Math.round(it.wear_pct)}%
                    </span>
                  </div>
                  <StatusBadge
                    tone={
                      it.effective_condition === 'broken'
                        ? 'kritis'
                        : it.effective_condition === 'warning'
                        ? 'waspada'
                        : 'normal'
                    }
                    label={
                      it.effective_condition === 'broken'
                        ? 'Rusak'
                        : it.effective_condition === 'warning'
                        ? 'Wear ≥ 80%'
                        : 'Normal'
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
