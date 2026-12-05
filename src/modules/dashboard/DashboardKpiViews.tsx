import React, { useMemo, useState } from 'react';
import type { PmHistoryRecord, PmPlanRecord, WorkOrderV4 } from '../../hooks/useMaintenanceQueries';
import type { ActivityLogFr43 } from '../../hooks/useActivityFr43Queries';
import type { Sparepart, TechnicianUser } from '../../hooks/useCmmsQueries';
import type { RoSpendingByJenis } from '../../hooks/useGudangkuQueries';
import type { LbiLayoutItemHealth } from '../../hooks/useLayoutLbiQueries';
import { formatStockWithConversions } from '../../lib/uomUtils';
import { formatWibDate, getSyncedServerNowMs } from '../../hooks/useServerTime';
import {
  InteractiveAreaLineChart,
  InteractiveBarChart,
  InteractiveDonutChart,
  type DonutSegment,
} from '../../components/charts/TelemetryCharts';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { VirtualTable, type VirtualColumn } from '../../components/ui/VirtualTable';

function formatRupiah(n: number): string {
  return `Rp ${Math.round(n).toLocaleString('id-ID')}`;
}

function buildLast6Months(anchorMs: number): Array<{ key: string; label: string }> {
  const now = new Date(anchorMs);
  const months: Array<{ key: string; label: string }> = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('id-ID', { month: 'short', year: '2-digit' });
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
        <div className="xl:col-span-8 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div>
            <p className="text-xs font-semibold text-[#E8C670]">
              Kurva Tren Work Order 6 Bulan Terakhir (Masuk vs Selesai)
            </p>
            <p className="text-[11px] text-[#A1A1AA]">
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

        <div className="xl:col-span-4 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 flex flex-col justify-between gap-3">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-[#E8C670]">Detail Periode Terpilih</p>
              <span className="font-mono text-xs text-[#F3DC99]">{activeMonth?.label || '-'}</span>
            </div>
            {activeMonth && (
              <div className="space-y-2.5 text-xs">
                <div className="p-3.5 rounded-xl bg-[#141821] border border-white/[0.08] flex items-baseline justify-between">
                  <span className="text-[#A1A1AA]">Rasio Closing WO</span>
                  <span className="text-2xl font-semibold tabular-nums text-[#6EE7B7]">
                    {activeMonth.rate}%
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                  <span className="text-[#A1A1AA]">WO Masuk</span>
                  <span className="font-mono font-semibold text-[#F8FAFC]">{activeMonth.total}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                  <span className="text-[#A1A1AA]">Selesai / Verified</span>
                  <span className="font-mono font-semibold text-[#6EE7B7]">{activeMonth.completed}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                  <span className="text-[#A1A1AA]">Masih Aktif</span>
                  <span className="font-mono font-semibold text-[#FCD34D]">{activeMonth.open}</span>
                </div>
                <div className="flex justify-between py-1.5">
                  <span className="text-[#A1A1AA]">Rata-rata Downtime</span>
                  <span className="font-mono font-semibold text-[#E8C670]">
                    {activeMonth.avgDowntime} mnt
                  </span>
                </div>
              </div>
            )}
          </div>
          <p className="text-[11px] text-[#71717A] tabular-nums">Total kumulatif: {total} Work Order</p>
        </div>
      </div>

      {/* Donut Distribusi 8 Status + Bar Departemen */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-6 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#E8C670]">Distribusi 8 Status Work Order</p>
              <p className="text-[11px] text-[#71717A]">Klik segmen status untuk menyaring sampel WO.</p>
            </div>
            {selectedStatusKey && (
              <button
                type="button"
                onClick={() => setSelectedStatusKey(null)}
                className="text-[11px] text-[#E8C670] hover:underline cursor-pointer"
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
          <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
            <p className="text-[11px] font-medium text-[#A1A1AA]">
              {selectedStatusKey ? `Daftar WO Status "${selectedStatusKey}"` : 'Work Order Terbaru'}
            </p>
            <div className="space-y-1.5 max-h-40 overflow-y-auto lenis-scroller pr-1">
              {inspectedStatusWos.length === 0 ? (
                <p className="text-[11px] text-[#71717A]">Tidak ada WO dengan status ini.</p>
              ) : (
                inspectedStatusWos.map((w) => (
                  <div
                    key={w.id}
                    className="px-3 py-2 rounded-lg bg-[#141821] border border-white/[0.06] flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-mono text-[#E8C670] mr-2">{w.wo_number}</span>
                      <span className="text-[#F8FAFC] truncate">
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

        <div className="xl:col-span-6 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#E8C670]">Perbandingan WO per Departemen</p>
              <p className="text-[11px] text-[#71717A]">Klik batang departemen untuk melihat detail performa.</p>
            </div>
            {activeDept && (
              <span className="px-2.5 py-1 rounded-lg bg-[#141821] border border-[#D4AF37]/30 text-[11px] font-mono text-[#F3DC99] tabular-nums">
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
    const freqs = ['Harian', 'Mingguan', 'Bulanan', 'Triwulan', 'Tahunan'] as const;
    return freqs.map((f) => {
      const list = activePlans.filter((p) => p.frekuensi === f);
      const done = list.filter((p) => executedPlanIds.has(p.id)).length;
      return {
        frekuensi: f,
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
    selectedFreqIdx !== null ? byFreq[selectedFreqIdx] ?? null : byFreq[2] ?? null;
  const activeTrend =
    monthlyTrend[selectedTrendIdx ?? Math.max(0, monthlyTrend.length - 1)] ?? null;

  return (
    <div className="space-y-4">
      {/* Kurva Tren Eksekusi PM 6 Bulan (OK vs Temuan NG) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div>
            <p className="text-xs font-semibold text-[#E8C670]">
              Kurva Eksekusi Preventive Maintenance 6 Bulan (OK vs Temuan NG)
            </p>
            <p className="text-[11px] text-[#A1A1AA]">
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

        <div className="xl:col-span-4 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-[#E8C670]">Detail Bulan PM</p>
            <span className="font-mono text-xs text-[#F3DC99]">{activeTrend?.label || currentMonth}</span>
          </div>
          {activeTrend && (
            <div className="space-y-2.5 text-xs">
              <div className="p-3.5 rounded-xl bg-[#141821] border border-white/[0.08] flex items-baseline justify-between">
                <span className="text-[#A1A1AA]">Total Eksekusi</span>
                <span className="text-2xl font-semibold tabular-nums text-[#F8FAFC]">
                  {activeTrend.total}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                <span className="text-[#A1A1AA]">Hasil Normal / OK</span>
                <span className="font-mono font-semibold text-[#6EE7B7]">{activeTrend.ok}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                <span className="text-[#A1A1AA]">Temuan NG (Auto-WO)</span>
                <span className="font-mono font-semibold text-[#FCA5A5]">{activeTrend.ng}</span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-[#A1A1AA]">Jadwal Aktif Bulan Ini</span>
                <span className="font-mono font-semibold text-[#E8C670]">{activePlans.length}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Grafik Batang Area & Frekuensi */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#E8C670]">Pencapaian PM per Area ({currentMonth})</p>
              <p className="text-[11px] text-[#71717A]">Klik area untuk menyaring daftar PM belum terealisasi.</p>
            </div>
            {activeArea && (
              <span className="px-2 py-0.5 rounded-md bg-[#141821] border border-[#D4AF37]/30 text-[11px] font-mono text-[#F3DC99] tabular-nums">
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

        <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#E8C670]">Pencapaian PM per Frekuensi</p>
              <p className="text-[11px] text-[#71717A]">Perbandingan target vs realisasi per siklus.</p>
            </div>
            {activeFreq && (
              <span className="px-2 py-0.5 rounded-md bg-[#141821] border border-[#D4AF37]/30 text-[11px] font-mono text-[#F3DC99] tabular-nums">
                {activeFreq.frekuensi}: {activeFreq.done}/{activeFreq.total} ({activeFreq.pct}%)
              </span>
            )}
          </div>
          <InteractiveBarChart
            categories={byFreq.map((f) => f.frekuensi)}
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
        <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-2.5">
          <p className="text-xs font-semibold text-[#FCD34D]">
            Antrean Belum PM — {activeArea.lokasi} ({activeArea.overdue.length} jadwal)
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 max-h-48 overflow-y-auto lenis-scroller pr-1">
            {activeArea.overdue.slice(0, 24).map((p) => (
              <div
                key={p.id}
                className="px-3 py-2 rounded-xl bg-[#141821] border border-white/[0.06] flex items-center justify-between gap-2 text-xs"
              >
                <span className="text-[#F8FAFC] truncate">{p.mesin}</span>
                <span className="text-[11px] font-mono text-[#A1A1AA] shrink-0">{p.frekuensi}</span>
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
  completionRate: number;
}

export const DashboardTeknisiView: React.FC<{
  technicians: TechnicianUser[];
  workOrders: WorkOrderV4[];
  pmHistories: PmHistoryRecord[];
  activities: ActivityLogFr43[];
}> = ({ technicians, workOrders, pmHistories, activities }) => {
  const [selectedTechIdx, setSelectedTechIdx] = useState<number | null>(null);

  const rows = useMemo<TechnicianPerfRow[]>(() => {
    const eligible = technicians.filter(
      (t) => (t.role as string) !== 'super_admin' && (t.role as string) !== 'viewer'
    );

    return eligible
      .map((tech) => {
        const lowerName = tech.full_name.trim().toLowerCase();
        const myWos = workOrders.filter((w) => {
          if (w.assigned_technician_id === tech.id) return true;
          if (Array.isArray(w.multi_pic)) {
            return w.multi_pic.some(
              (m) => m.id === tech.id || m.nama.trim().toLowerCase() === lowerName
            );
          }
          return false;
        });
        const woDoneList = myWos.filter((w) => w.status === 'Done' || w.status === 'Verified');
        const totalMin = woDoneList.reduce(
          (acc, w) => acc + Math.max(0, Number(w.menit_kerja || w.downtime_minutes || 0)),
          0
        );
        const pmDone = pmHistories.filter(
          (h) =>
            h.teknisi_1?.trim().toLowerCase() === lowerName ||
            h.teknisi_2?.trim().toLowerCase() === lowerName ||
            h.teknisi_3?.trim().toLowerCase() === lowerName
        ).length;
        const activityCount = activities.filter((a) => {
          if (
            Array.isArray(a.pic) &&
            a.pic.some((p) => p.id === tech.id || p.nama.trim().toLowerCase() === lowerName)
          ) {
            return true;
          }
          return (a.pic_names || '').toLowerCase().includes(lowerName);
        }).length;

        return {
          id: tech.id,
          full_name: tech.full_name,
          username: tech.username,
          role: tech.role,
          department: tech.department || 'Maintenance',
          woAssigned: myWos.length,
          woDone: woDoneList.length,
          avgWoMinutes: woDoneList.length > 0 ? Math.round(totalMin / woDoneList.length) : 0,
          pmDone,
          activityCount,
          completionRate: myWos.length > 0 ? Math.round((woDoneList.length / myWos.length) * 100) : 100,
        };
      })
      .sort((a, b) => b.woDone + b.pmDone + b.activityCount - (a.woDone + a.pmDone + a.activityCount));
  }, [technicians, workOrders, pmHistories, activities]);

  const topChartRows = rows.slice(0, 10);
  const activeTech =
    selectedTechIdx !== null ? topChartRows[selectedTechIdx] ?? rows[0] ?? null : rows[0] ?? null;

  const columns: VirtualColumn<TechnicianPerfRow>[] = [
    {
      key: 'name',
      header: 'Teknisi',
      render: (r) => (
        <div>
          <p className="font-semibold text-[#F8FAFC]">{r.full_name}</p>
          <p className="text-[11px] text-[#71717A]">
            @{r.username} · {r.department}
          </p>
        </div>
      ),
    },
    {
      key: 'wo',
      header: 'WO Selesai / Total',
      align: 'right',
      render: (r) => (
        <span className="font-mono text-[#F8FAFC]">
          {r.woDone} / {r.woAssigned}
        </span>
      ),
    },
    {
      key: 'rate',
      header: 'Rate WO',
      align: 'center',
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
      render: (r) => <span className="font-mono text-[#A1A1AA]">{r.avgWoMinutes} mnt</span>,
    },
    {
      key: 'pm',
      header: 'Eksekusi PM',
      align: 'right',
      render: (r) => <span className="font-mono text-[#E8C670]">{r.pmDone}</span>,
    },
    {
      key: 'act',
      header: 'Activity Shift',
      align: 'right',
      render: (r) => <span className="font-mono text-[#CBD5E1]">{r.activityCount}</span>,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div>
            <p className="text-xs font-semibold text-[#E8C670]">
              Grafik Beban &amp; Produktivitas Teknisi (WO · PM · Activity)
            </p>
            <p className="text-[11px] text-[#A1A1AA]">
              Klik batang teknisi untuk menampilkan rincian metrik kinerja (Super Admin dikecualikan otomatis).
            </p>
          </div>
          <InteractiveBarChart
            categories={topChartRows.map((t) => t.full_name.split(' ')[0])}
            series={[
              { key: 'wo', label: 'WO Selesai', color: '#D4AF37', values: topChartRows.map((t) => t.woDone) },
              { key: 'pm', label: 'Eksekusi PM', color: '#10B981', values: topChartRows.map((t) => t.pmDone) },
              {
                key: 'act',
                label: 'Activity Shift',
                color: '#38BDF8',
                values: topChartRows.map((t) => t.activityCount),
              },
            ]}
            mode="stacked"
            height={260}
            selectedIndex={selectedTechIdx ?? 0}
            onSelectIndex={(idx) => setSelectedTechIdx(idx)}
          />
        </div>

        <div className="xl:col-span-4 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <p className="text-xs font-semibold text-[#E8C670]">Inspektor Kinerja Teknisi</p>
          {activeTech ? (
            <div className="space-y-2.5 text-xs">
              <div className="p-3.5 rounded-xl bg-[#141821] border border-white/[0.08]">
                <p className="text-sm font-semibold text-[#F8FAFC]">{activeTech.full_name}</p>
                <p className="text-[11px] text-[#A1A1AA] mt-0.5">
                  @{activeTech.username} · {activeTech.department}
                </p>
              </div>
              <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                <span className="text-[#A1A1AA]">WO Selesai / Ditugaskan</span>
                <span className="font-mono font-semibold text-[#F8FAFC]">
                  {activeTech.woDone} / {activeTech.woAssigned} ({activeTech.completionRate}%)
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                <span className="text-[#A1A1AA]">Rata-rata Durasi WO</span>
                <span className="font-mono font-semibold text-[#E8C670]">
                  {activeTech.avgWoMinutes} menit
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                <span className="text-[#A1A1AA]">Preventive PM Selesai</span>
                <span className="font-mono font-semibold text-[#6EE7B7]">{activeTech.pmDone}</span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-[#A1A1AA]">Activity Logbook Shift</span>
                <span className="font-mono font-semibold text-sky-300">{activeTech.activityCount}</span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#71717A]">Belum ada data personel teknisi aktif.</p>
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
// SEC-BAR 6: GUDANG (GUDANGKU) — KURVA BELANJA RO + DONUT JENIS + BAR STOK KRITIS
// ============================================================================
const JENIS_COLORS: Record<string, string> = {
  Sparepart: '#D4AF37',
  Consumable: '#10B981',
  Tool: '#38BDF8',
  Jasa: '#F59E0B',
  Project: '#A78BFA',
};

export const DashboardGudangView: React.FC<{
  spareparts: Sparepart[];
  roSpending: RoSpendingByJenis[];
}> = ({ spareparts, roSpending }) => {
  const [selectedSpendMonthIdx, setSelectedSpendMonthIdx] = useState<number | null>(null);
  const [selectedJenisKey, setSelectedJenisKey] = useState<string | null>(null);
  const [selectedCriticalIdx, setSelectedCriticalIdx] = useState<number | null>(null);

  const totalInventoryVal = useMemo(
    () =>
      spareparts.reduce(
        (acc, s) => acc + Math.max(0, Number(s.current_stock || 0)) * Number(s.unit_price || 0),
        0
      ),
    [spareparts]
  );

  const lowStockItems = useMemo(
    () =>
      spareparts
        .filter((s) => s.lacak_stok !== false && Number(s.current_stock || 0) <= Number(s.min_stock || 0))
        .sort((a, b) => a.current_stock - b.current_stock),
    [spareparts]
  );

  const monthlyRoTrend = useMemo(() => {
    const map = new Map<string, { label: string; total: number; docs: number; qty: number }>();
    for (const r of roSpending) {
      const key = r.periode_bulan || `${r.tahun}-01`;
      const cur = map.get(key) || { label: key, total: 0, docs: 0, qty: 0 };
      cur.total += Number(r.total_nilai_ro || 0);
      cur.docs += Number(r.jumlah_dokumen_ro || 0);
      cur.qty += Number(r.total_qty_diterima || 0);
      map.set(key, cur);
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-8)
      .map(([, v]) => v);
  }, [roSpending]);

  const spendingSegments = useMemo<DonutSegment[]>(() => {
    const map = new Map<string, { total: number; docs: number }>();
    for (const r of roSpending) {
      const cur = map.get(r.jenis) || { total: 0, docs: 0 };
      cur.total += Number(r.total_nilai_ro || 0);
      cur.docs += Number(r.jumlah_dokumen_ro || 0);
      map.set(r.jenis, cur);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1].total - a[1].total)
      .map(([jenis, v]) => ({
        key: jenis,
        label: jenis,
        value: Math.round(v.total),
        color: JENIS_COLORS[jenis] || '#94A3B8',
        subtitle: `${v.docs} RO`,
      }));
  }, [roSpending]);

  const grandRoTotal = spendingSegments.reduce((acc, s) => acc + s.value, 0);
  const topCritical = lowStockItems.slice(0, 8);
  const inspectedCritical =
    selectedCriticalIdx !== null ? topCritical[selectedCriticalIdx] ?? null : topCritical[0] ?? null;
  const activeSpendMonth =
    monthlyRoTrend[selectedSpendMonthIdx ?? Math.max(0, monthlyRoTrend.length - 1)] ?? null;

  return (
    <div className="space-y-4">
      {/* Kurva Belanja RO Bulanan + Donut per Jenis */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#E8C670]">Kurva Tren Belanja RO per Periode</p>
              <p className="text-[11px] text-[#A1A1AA]">
                Nilai estimasi persediaan aktif: <strong className="text-[#F3DC99]">{formatRupiah(totalInventoryVal)}</strong> ({spareparts.length} SKU)
              </p>
            </div>
            {activeSpendMonth && (
              <span className="px-2.5 py-1 rounded-lg bg-[#141821] border border-[#D4AF37]/30 text-[11px] font-mono text-[#F3DC99] tabular-nums">
                {activeSpendMonth.label}: {formatRupiah(activeSpendMonth.total)} ({activeSpendMonth.docs} RO)
              </span>
            )}
          </div>
          <InteractiveAreaLineChart
            series={[
              {
                key: 'belanja',
                label: 'Belanja RO (Rp)',
                color: '#D4AF37',
                unit: 'Rp',
                points: monthlyRoTrend.map((m) => ({ xLabel: m.label, value: Math.round(m.total) })),
              },
            ]}
            unit="Rp"
            height={250}
            selectedIndex={selectedSpendMonthIdx ?? Math.max(0, monthlyRoTrend.length - 1)}
            onSelectIndex={(idx) => setSelectedSpendMonthIdx(idx)}
            emptyMessage="Belum ada histori belanja Receiving Order (RO)."
          />
        </div>

        <div className="xl:col-span-5 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div>
            <p className="text-xs font-semibold text-[#E8C670]">Komposisi Belanja RO per Jenis</p>
            <p className="text-[11px] text-[#71717A]">Klik segmen untuk inspeksi porsi per kategori.</p>
          </div>
          <InteractiveDonutChart
            segments={spendingSegments}
            centerValue={grandRoTotal >= 1_000_000 ? `${(grandRoTotal / 1_000_000).toFixed(1)} Jt` : formatRupiah(grandRoTotal)}
            centerLabel="Total Belanja RO"
            selectedKey={selectedJenisKey}
            onSelectKey={(k) => setSelectedJenisKey((prev) => (prev === k ? null : k))}
            valueFormatter={(v) =>
              v >= 1_000_000 ? `Rp ${(v / 1_000_000).toFixed(1)} Jt` : formatRupiah(v)
            }
          />
        </div>
      </div>

      {/* Grafik Batang Item Stok Kritis vs Stok Minimum + Detail SKU */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#FCA5A5]">
                Grafik Item Stok Kritis vs Batas Minimum (Top {topCritical.length} dari {lowStockItems.length})
              </p>
              <p className="text-[11px] text-[#71717A]">Klik batang SKU untuk melihat lokasi rak &amp; konversi multi-satuan.</p>
            </div>
          </div>
          <InteractiveBarChart
            categories={topCritical.map((s) => s.part_code)}
            series={[
              {
                key: 'actual',
                label: 'Stok Aktual',
                color: '#EF4444',
                values: topCritical.map((s) => Math.max(0, Number(s.current_stock || 0))),
              },
              {
                key: 'min',
                label: 'Stok Min',
                color: '#F59E0B',
                values: topCritical.map((s) => Math.max(0, Number(s.min_stock || 0))),
              },
            ]}
            mode="grouped"
            height={240}
            selectedIndex={selectedCriticalIdx ?? 0}
            onSelectIndex={(idx) => setSelectedCriticalIdx(idx)}
            emptyMessage="Semua stok sparepart dalam kondisi aman di atas batas minimum."
          />
        </div>

        <div className="xl:col-span-4 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <p className="text-xs font-semibold text-[#E8C670]">Detail SKU Stok Kritis Terpilih</p>
          {inspectedCritical ? (
            (() => {
              const disp = formatStockWithConversions(inspectedCritical);
              return (
                <div className="space-y-2.5 text-xs">
                  <div className="p-3.5 rounded-xl bg-[#141821] border border-white/[0.08]">
                    <p className="font-mono text-[11px] text-[#E8C670]">{inspectedCritical.part_code}</p>
                    <p className="text-sm font-semibold text-[#F8FAFC] mt-0.5">
                      {inspectedCritical.part_name}
                    </p>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                    <span className="text-[#A1A1AA]">Stok Aktual</span>
                    <span className="font-mono font-semibold text-[#FCA5A5]" title={disp.tooltip}>
                      {disp.compactSummary}
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                    <span className="text-[#A1A1AA]">Batas Minimum</span>
                    <span className="font-mono text-[#FCD34D]">
                      {inspectedCritical.min_stock} {inspectedCritical.unit}
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-white/[0.06]">
                    <span className="text-[#A1A1AA]">Lokasi Rak</span>
                    <span className="font-mono text-[#F8FAFC]">{inspectedCritical.rack_location || '-'}</span>
                  </div>
                  <div className="flex justify-between py-1.5">
                    <span className="text-[#A1A1AA]">Jenis / Harga Satuan</span>
                    <span className="font-mono text-[#CBD5E1]">
                      {inspectedCritical.jenis || 'Sparepart'} · {formatRupiah(inspectedCritical.unit_price || 0)}
                    </span>
                  </div>
                </div>
              );
            })()
          ) : (
            <p className="text-xs text-[#6EE7B7]">Seluruh stok aman di atas batas minimum.</p>
          )}
        </div>
      </div>
    </div>
  );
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
        <div className="xl:col-span-5 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div>
            <p className="text-xs font-semibold text-[#E8C670]">Komposisi Kondisi Layout LBI</p>
            <p className="text-[11px] text-[#71717A]">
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

        <div className="xl:col-span-7 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#E8C670]">Kondisi 6 Layer Komponen</p>
              <p className="text-[11px] text-[#71717A]">
                Klik batang layer untuk melihat detail titik rusak / wear &ge; 80%.
              </p>
            </div>
            {activeLayer && (
              <span className="px-2.5 py-1 rounded-lg bg-[#141821] border border-[#D4AF37]/30 text-[11px] font-mono text-[#F3DC99] tabular-nums">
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
        <div className="xl:col-span-6 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div>
            <p className="text-xs font-semibold text-[#E8C670]">Perbandingan Kesehatan 3 Area Fasilitas</p>
            <p className="text-[11px] text-[#71717A]">LBI 1, LBI 2 - Mandu, dan LBI 2 - Seaweed.</p>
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

        <div className="xl:col-span-6 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-[#E8C670]">
              Titik Perlu Perhatian ({alertItemsPreview.length})
            </p>
            <span className="text-[11px] text-[#71717A]">
              {selectedCondKey ? `Filter: ${selectedCondKey}` : activeLayer?.label || 'Semua layer'}
            </span>
          </div>
          {alertItemsPreview.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#6EE7B7]">
              Seluruh titik pada kategori ini dalam kondisi normal.
            </div>
          ) : (
            <div className="space-y-1.5 max-h-56 overflow-y-auto lenis-scroller pr-1">
              {alertItemsPreview.map((it) => (
                <div
                  key={it.id}
                  className="px-3 py-2 rounded-xl bg-[#141821] border border-white/[0.06] flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono text-[#E8C670] mr-2">{it.item_code}</span>
                    <span className="text-[#F8FAFC] truncate">{it.room_name || it.area_title}</span>
                    <span className="text-[11px] text-[#71717A] ml-2 tabular-nums">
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
