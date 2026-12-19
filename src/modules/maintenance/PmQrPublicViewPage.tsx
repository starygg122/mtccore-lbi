import React, { useEffect, useMemo, useState } from 'react';
import { usePublicPmQrSchedule } from '../../hooks/usePmQrQueries';
import {
  MONTH_NAMES_ID,
  buildMonthlyPmMatrix,
  buildPmCategoryTabs,
  computePmDataset,
  filterAssetsByCategoryTab,
  formatShortDateId,
  type PmDisplayMode,
  type PmGridCell,
} from '../../utils/pmScheduleEngine';
import { InstantSearchInput } from '../../components/ui/InstantSearchInput';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SkeletonCard, SkeletonTableRows } from '../../components/ui/SkeletonShimmer';

interface PmQrPublicViewPageProps {
  qrCode: string;
}

const YEARS = [2024, 2025, 2026, 2027, 2028, 2029, 2030] as const;

export const PmQrPublicViewPage: React.FC<PmQrPublicViewPageProps> = ({ qrCode }) => {
  const [visitorYear, setVisitorYear] = useState<number | null>(null);
  const [visitorMonth, setVisitorMonth] = useState<number | null>(null);
  const [visitorMode, setVisitorMode] = useState<PmDisplayMode | null>(null);
  const [selectedTabId, setSelectedTabId] = useState<string>('ALL_FILTERED');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [tableScrollEl, setTableScrollEl] = useState<HTMLDivElement | null>(null);

  const { data, isLoading, isError, error } = usePublicPmQrSchedule(qrCode, visitorYear);

  const monitor = data?.monitor;
  const serverWibDate = data?.server_wib_date || '2026-12-09';
  const serverYear = Number(serverWibDate.slice(0, 4)) || 2026;
  const serverMonth = Number(serverWibDate.slice(5, 7)) || 12;

  const isAllMonths = monitor?.periode_type === 'semua_bulan';
  const activeYear = isAllMonths
    ? (visitorYear ?? data?.effective_year ?? serverYear)
    : (monitor?.tahun ?? data?.effective_year ?? serverYear);
  const activeMonth = isAllMonths
    ? (visitorMonth ?? serverMonth)
    : (monitor?.bulan ?? serverMonth);
  const activeMode: PmDisplayMode = monitor?.boleh_ganti_mode
    ? (visitorMode ?? monitor.mode)
    : (monitor?.mode ?? 'lengkap');

  // Dynamic document title
  useEffect(() => {
    const prev = document.title;
    if (monitor?.nama) {
      document.title = `${monitor.nama} — Jadwal PM | MTCCore LBI`;
    } else {
      document.title = 'QR Monitoring Jadwal PM | MTCCore LBI';
    }
    return () => {
      document.title = prev;
    };
  }, [monitor?.nama]);

  // Native non-passive wheel listener: Shift + Scroll => horizontal scroll
  useEffect(() => {
    const el = tableScrollEl;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      if (e.shiftKey) {
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (delta !== 0) {
          e.preventDefault();
          e.stopPropagation();
          el.scrollLeft += delta;
        }
      }
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [tableScrollEl]);

  const assets = useMemo(() => data?.assets || [], [data?.assets]);
  const plans = useMemo(() => data?.plans || [], [data?.plans]);
  const histories = useMemo(() => data?.histories || [], [data?.histories]);
  const revisions = useMemo(() => data?.revisions || [], [data?.revisions]);

  const isUnrestrictedLocation =
    !monitor?.building_id &&
    !monitor?.room_id &&
    (monitor?.lokasi || '').toLowerCase().startsWith('semua lokasi');

  const categoryTabs = useMemo(() => {
    const raw = buildPmCategoryTabs(assets);
    return raw.filter((t) => t.count > 0);
  }, [assets]);

  const effectiveTabId = useMemo(() => {
    if (!isUnrestrictedLocation) {
      if (selectedTabId === 'ALL_FILTERED') return 'ALL_FILTERED';
      return categoryTabs.some((t) => t.id === selectedTabId) ? selectedTabId : 'ALL_FILTERED';
    }
    if (categoryTabs.length === 0) return 'ALL_FILTERED';
    return categoryTabs.some((t) => t.id === selectedTabId) ? selectedTabId : categoryTabs[0].id;
  }, [isUnrestrictedLocation, categoryTabs, selectedTabId]);

  const tabAssets = useMemo(() => {
    if (effectiveTabId === 'ALL_FILTERED') return assets;
    return filterAssetsByCategoryTab(assets, effectiveTabId);
  }, [assets, effectiveTabId]);

  const dataset = useMemo(
    () =>
      computePmDataset({
        assets,
        plans,
        histories,
        revisions,
        year: activeYear,
        refDateIso: serverWibDate,
      }),
    [assets, plans, histories, revisions, activeYear, serverWibDate]
  );

  const matrix = useMemo(
    () =>
      buildMonthlyPmMatrix({
        dataset,
        categoryAssets: tabAssets,
        year: activeYear,
        month: activeMonth,
        displayMode: activeMode,
      }),
    [dataset, tabAssets, activeYear, activeMonth, activeMode]
  );

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return matrix.rows;
    return matrix.rows.filter(
      (r) =>
        r.asset.asset_name.toLowerCase().includes(q) ||
        r.asset.asset_code.toLowerCase().includes(q) ||
        r.roomDisplay.toLowerCase().includes(q) ||
        r.areaDisplay.toLowerCase().includes(q)
    );
  }, [matrix.rows, searchQuery]);

  const footerTotals = useMemo(() => {
    if (!searchQuery.trim()) {
      return {
        dailyPlan: matrix.dailyTotalPlan,
        dailyDone: matrix.dailyTotalDone,
        grandPlan: matrix.grandTotalPlan,
        grandDone: matrix.grandTotalDone,
      };
    }
    const dailyPlan = Array.from({ length: matrix.daysInMonth }, () => 0);
    const dailyDone = Array.from({ length: matrix.daysInMonth }, () => 0);
    let grandPlan = 0;
    let grandDone = 0;
    for (const row of filteredRows) {
      for (let d = 1; d <= matrix.daysInMonth; d++) {
        const c = row.cells[d];
        if (!c) continue;
        if (c.planCount > 0) {
          dailyPlan[d - 1] += 1;
          grandPlan += 1;
        }
        if (c.doneCount > 0) {
          dailyDone[d - 1] += 1;
          grandDone += 1;
        }
      }
    }
    return { dailyPlan, dailyDone, grandPlan, grandDone };
  }, [matrix, filteredRows, searchQuery]);

  const isPlanOnly = activeMode === 'rencana';

  const getCellBadgeClass = (code: PmGridCell['code']) => {
    switch (code) {
      case 'P':
        return 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-400/40';
      case 'D':
        return 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-400/40';
      case 'PD':
        return 'bg-emerald-600 text-white border border-emerald-400/70';
      case '!':
        return 'bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-400/50';
      default:
        return '';
    }
  };

  return (
    <div className="min-h-dvh h-dvh w-full overflow-y-auto bg-[#f8fafc] dark:bg-[#0f172a] text-[#0f172a] dark:text-[#f8fafc] flex flex-col lenis-scroller">
      {/* Header Publik Read-Only */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0b1220]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-700/60 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
            <FlaticonIcon name="qrcode" variant="sr" size="md" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                PT Laukita Bersama Indonesia · Monitoring PM
              </span>
              <StatusBadge tone="info" icon={false} label="Read-Only (Publik)" />
            </div>
            <h1 className="text-sm sm:text-base font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
              {monitor?.nama || `QR Monitoring (${qrCode})`}
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#475569] dark:text-slate-400 tabular-nums">
          <span>
            Acuan WIB: <strong className="text-[#0f172a] dark:text-[#f8fafc]">{formatShortDateId(serverWibDate)}</strong>
          </span>
          {monitor && (
            <span className="font-mono px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-amber-700 dark:text-amber-300">
              {monitor.kode}
            </span>
          )}
        </div>
      </header>

      <main className="flex-1 w-full px-3 sm:px-5 lg:px-6 py-4 pb-12 space-y-4">
        {isLoading ? (
          <div className="space-y-3 max-w-6xl mx-auto">
            <SkeletonCard />
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4">
              <SkeletonTableRows rows={8} />
            </div>
          </div>
        ) : isError ? (
          <div className="max-w-lg mx-auto mt-10 bg-white dark:bg-[#152033] rounded-2xl border border-rose-500/35 p-6 text-center space-y-2">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-50 dark:bg-rose-500/15 border border-rose-500/35 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <FlaticonIcon name="triangle-warning" variant="sr" size="lg" />
            </div>
            <h2 className="text-base font-semibold text-[#0f172a] dark:text-[#f8fafc]">Gagal Memuat QR Monitoring</h2>
            <p className="text-xs text-[#475569] dark:text-slate-400">
              {error instanceof Error ? error.message : 'Terjadi kesalahan saat mengambil data.'}
            </p>
          </div>
        ) : !data?.found ? (
          <div className="max-w-lg mx-auto mt-10 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-6 text-center space-y-2.5">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-amber-700 dark:text-amber-300 flex items-center justify-center">
              <FlaticonIcon name="qrcode" size="lg" />
            </div>
            <h2 className="text-base font-semibold text-[#0f172a] dark:text-[#f8fafc]">QR Monitoring Tidak Ditemukan</h2>
            <p className="text-xs text-[#475569] dark:text-slate-400 leading-relaxed">
              Kode QR <span className="font-mono text-amber-800 dark:text-amber-300">{qrCode}</span> tidak terdaftar atau telah diganti dengan kode baru oleh Admin Maintenance.
            </p>
          </div>
        ) : !data.is_active ? (
          <div className="max-w-lg mx-auto mt-10 bg-white dark:bg-[#152033] rounded-2xl border border-amber-500/40 p-6 text-center space-y-2.5">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-50 dark:bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-300 flex items-center justify-center">
              <FlaticonIcon name="lock" variant="sr" size="lg" />
            </div>
            <h2 className="text-base font-semibold text-[#0f172a] dark:text-[#f8fafc]">Akses QR Sedang Dinonaktifkan</h2>
            <p className="text-xs text-[#475569] dark:text-slate-400 leading-relaxed">
              Akses QR Monitoring <strong className="text-[#0f172a] dark:text-[#f8fafc]">{monitor?.nama}</strong> saat ini berstatus <span className="text-rose-700 dark:text-rose-300 font-semibold">Nonaktif</span>. Hubungi tim Maintenance LBI untuk mengaktifkannya kembali.
            </p>
          </div>
        ) : (
          <>
            {/* Filter & Info Bar (Read-Only sesuai konfigurasi QR) */}
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3 shadow-[var(--shadow-luxury-card)]">
              {/* Lokasi & Area/Ruangan Info + Category Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <StatusBadge tone="gold" dot label={monitor?.lokasi || 'Semua Lokasi'} />
                  {monitor?.area_label && monitor.area_label !== 'Semua Area / Ruangan' && (
                    <StatusBadge tone="info" icon={false} label={monitor.area_label} />
                  )}
                  <StatusBadge
                    tone="neutral"
                    icon={false}
                    label={
                      isAllMonths
                        ? 'Semua Bulan'
                        : `${MONTH_NAMES_ID[activeMonth - 1]} ${activeYear}`
                    }
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Jika Semua Bulan -> Pengunjung bebas pilih Bulan & Tahun */}
                  {isAllMonths && (
                    <>
                      <select
                        value={activeMonth}
                        onChange={(e) => setVisitorMonth(Number(e.target.value))}
                        className="luxury-input px-2.5 py-1.5 rounded-xl text-xs"
                      >
                        {MONTH_NAMES_ID.map((mName, idx) => (
                          <option key={mName} value={idx + 1}>
                            {mName}
                          </option>
                        ))}
                      </select>
                      <select
                        value={activeYear}
                        onChange={(e) => setVisitorYear(Number(e.target.value))}
                        className="luxury-input px-2.5 py-1.5 rounded-xl text-xs tabular-nums"
                      >
                        {YEARS.map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                    </>
                  )}

                  {/* Jika boleh_ganti_mode -> Pengunjung boleh ganti mode tampilan */}
                  {monitor?.boleh_ganti_mode ? (
                    <select
                      value={activeMode}
                      onChange={(e) => setVisitorMode(e.target.value as PmDisplayMode)}
                      className="luxury-input px-2.5 py-1.5 rounded-xl text-xs"
                    >
                      <option value="lengkap">Lengkap (P / D / PD / !)</option>
                      <option value="rencana">Rencana saja (P)</option>
                    </select>
                  ) : (
                    <span className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-xs text-[#475569] dark:text-slate-400">
                      Mode: <strong className="text-[#0f172a] dark:text-[#f8fafc]">{isPlanOnly ? 'Rencana saja (P)' : 'Lengkap (P/D/PD/!)'}</strong>
                    </span>
                  )}

                  <InstantSearchInput
                    value={searchQuery}
                    onChange={setSearchQuery}
                    placeholder="Cari nama mesin, kode, RMXX..."
                    className="w-52 sm:w-64"
                  />
                </div>
              </div>

              {/* Category Tabs jika ada > 1 grup */}
              {categoryTabs.length > 0 && (
                <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center gap-1.5">
                  {!isUnrestrictedLocation && (
                    <button
                      type="button"
                      onClick={() => setSelectedTabId('ALL_FILTERED')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium border cursor-pointer transition-colors ${
                        effectiveTabId === 'ALL_FILTERED'
                          ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                          : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                      }`}
                    >
                      Semua Mesin ({assets.length})
                    </button>
                  )}
                  {categoryTabs.map((tab) => {
                    const active = effectiveTabId === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSelectedTabId(tab.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-medium border cursor-pointer transition-colors flex items-center gap-1.5 ${
                          active
                            ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                            : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span className="px-1.5 py-0.5 rounded-md text-[10px] bg-slate-50 dark:bg-[#0b1220] text-slate-500 dark:text-slate-400 tabular-nums">
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Grid Tabel Jadwal Bulanan (Read-Only) */}
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-hidden shadow-[var(--shadow-luxury-card)]">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                    Master Schedule PM · {matrix.monthLabel}
                  </h2>
                  <span className="text-[11px] text-[#475569] dark:text-slate-400 tabular-nums">
                    ({filteredRows.length} mesin · {matrix.completedMachinesCount} selesai semua frek.)
                  </span>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Shift + Scroll untuk geser tanggal ke kanan / kiri
                </span>
              </div>

              <div
                ref={setTableScrollEl}
                className="max-h-[70vh] overflow-auto relative lenis-scroller"
              >
                <table className="w-max min-w-full border-collapse text-xs">
                  <thead className="sticky top-0 z-30">
                    <tr className="bg-slate-100 dark:bg-[#1e293b] text-[#475569] dark:text-slate-400">
                      <th className="sticky left-0 z-40 bg-slate-100 dark:bg-[#1e293b] border-b border-r border-slate-200 dark:border-slate-700/60 px-2 py-2 text-center font-semibold w-[42px] min-w-[42px]">
                        No
                      </th>
                      <th className="sticky left-[42px] z-40 bg-slate-100 dark:bg-[#1e293b] border-b border-r border-slate-200 dark:border-slate-700/60 px-3 py-2 text-left font-semibold min-w-[230px] max-w-[280px]">
                        Nama Mesin ({filteredRows.length})
                      </th>
                      {matrix.days.map((d) => (
                        <th
                          key={d.day}
                          className={`border-b border-r border-slate-200 dark:border-slate-700/60 px-0.5 py-1.5 text-center w-[34px] min-w-[34px] tabular-nums select-none ${
                            d.isRefDate
                              ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-x-2 border-x-sky-500'
                              : d.isWeekend
                                ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400'
                                : 'bg-slate-100 dark:bg-[#1e293b] text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <div className="text-[11px] font-semibold leading-tight">{d.day}</div>
                          <div
                            className={`text-[10px] leading-tight mt-0.5 ${
                              d.isRefDate
                                ? 'text-sky-700 dark:text-sky-300 font-semibold'
                                : d.isWeekend
                                  ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                  : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {d.initial}
                          </div>
                        </th>
                      ))}
                      <th className="border-b border-r border-slate-200 dark:border-slate-700/60 bg-slate-100 dark:bg-[#1e293b] px-2 py-2 text-center font-semibold w-[46px] min-w-[46px] text-amber-700 dark:text-amber-300">
                        Renc.
                      </th>
                      {!isPlanOnly && (
                        <th className="border-b border-slate-200 dark:border-slate-700/60 bg-slate-100 dark:bg-[#1e293b] px-2 py-2 text-center font-semibold w-[46px] min-w-[46px] text-emerald-700 dark:text-emerald-300">
                          Done
                        </th>
                      )}
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                    {filteredRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={matrix.daysInMonth + (isPlanOnly ? 3 : 4)}
                          className="p-10 text-center text-xs text-slate-500 dark:text-slate-400"
                        >
                          Tidak ada mesin pada filter ini.
                        </td>
                      </tr>
                    ) : (
                      filteredRows.map((row, idx) => {
                        const showFullDone = !isPlanOnly && row.allTargetsDone;
                        const showOverdue = !isPlanOnly && !showFullDone && row.monthOverdueCount > 0;
                        const stickyBg = showFullDone
                          ? 'bg-emerald-50 dark:bg-emerald-950/50'
                          : showOverdue
                            ? 'bg-rose-50/70 dark:bg-rose-950/40'
                            : 'bg-white dark:bg-[#152033]';

                        return (
                          <tr
                            key={row.asset.id}
                            className={
                              showFullDone
                                ? 'bg-emerald-50/45 dark:bg-emerald-950/25'
                                : showOverdue
                                  ? 'bg-rose-50/35 dark:bg-rose-950/20'
                                  : ''
                            }
                          >
                            <td
                              className={`sticky left-0 z-20 border-r border-slate-200 dark:border-slate-700/60 px-2 py-1.5 text-center text-[11px] tabular-nums ${stickyBg} ${
                                showFullDone
                                  ? 'text-emerald-900 dark:text-emerald-300 font-semibold'
                                  : showOverdue
                                    ? 'text-rose-700 dark:text-rose-400 font-semibold'
                                    : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {idx + 1}
                            </td>
                            <td
                              className={`sticky left-[42px] z-20 border-r border-slate-200 dark:border-slate-700/60 px-3 py-1.5 min-w-[230px] max-w-[280px] ${stickyBg} ${
                                showFullDone
                                  ? 'shadow-[inset_3px_0_0_#10B981]'
                                  : showOverdue
                                    ? 'shadow-[inset_3px_0_0_#F43F5E]'
                                    : ''
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <p
                                  className={`text-[11.5px] truncate min-w-0 flex-1 ${
                                    showFullDone
                                      ? 'text-emerald-900 dark:text-emerald-300 font-semibold'
                                      : 'text-slate-900 dark:text-slate-100 font-medium'
                                  }`}
                                >
                                  {row.asset.asset_name}
                                </p>
                                {!isPlanOnly && row.frequencyProgress.length > 0 && (
                                  <span
                                    className={`shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-semibold tabular-nums border ${
                                      row.allTargetsDone
                                        ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-900 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/40'
                                        : row.monthOverdueCount > 0
                                          ? 'bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-500/40'
                                          : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700/60'
                                    }`}
                                  >
                                    {row.monthPlannedCompletedCount}/{row.monthPlanTargetsCount}
                                  </span>
                                )}
                              </div>
                            </td>

                            {matrix.days.map((d) => {
                              const cell = row.cells[d.day];
                              const code = cell?.code || '';
                              return (
                                <td
                                  key={d.day}
                                  className={`border-r border-slate-200 dark:border-slate-700/60 p-0.5 text-center align-middle w-[34px] min-w-[34px] h-[34px] ${
                                    d.isRefDate
                                      ? 'border-x-2 border-x-sky-500/85 bg-sky-50/70 dark:bg-sky-500/[0.08]'
                                      : d.isWeekend
                                        ? 'bg-rose-50/45 dark:bg-rose-950/20'
                                        : ''
                                  }`}
                                >
                                  {code && (
                                    <span
                                      className={`inline-flex items-center justify-center w-[26px] h-[22px] rounded-md text-[10px] font-semibold leading-none select-none ${getCellBadgeClass(
                                        code
                                      )}`}
                                    >
                                      {code}
                                    </span>
                                  )}
                                </td>
                              );
                            })}

                            <td className="border-r border-slate-200 dark:border-slate-700/60 px-1.5 py-1.5 text-center font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                              {row.monthPlanCount > 0 ? row.monthPlanCount : ''}
                            </td>
                            {!isPlanOnly && (
                              <td className="px-1.5 py-1.5 text-center font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                                {row.monthDoneCount > 0 ? row.monthDoneCount : ''}
                              </td>
                            )}
                          </tr>
                        );
                      })
                    )}
                  </tbody>

                  <tfoot className="sticky bottom-0 z-30">
                    <tr className="bg-slate-100 dark:bg-[#1e293b] border-t-2 border-slate-200 dark:border-slate-700/60 font-semibold">
                      <td
                        colSpan={2}
                        className="sticky left-0 z-40 bg-slate-100 dark:bg-[#1e293b] border-r border-slate-200 dark:border-slate-700/60 px-3 py-2 text-left text-xs text-amber-800 dark:text-amber-300"
                      >
                        Total Rencana (P + PD + !)
                      </td>
                      {footerTotals.dailyPlan.map((val, i) => (
                        <td
                          key={i}
                          className={`border-r border-slate-200 dark:border-slate-700/60 px-0.5 py-2 text-center text-[11px] tabular-nums ${
                            matrix.days[i]?.isRefDate
                              ? 'border-x-2 border-x-sky-500 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                              : val > 0
                                ? 'text-amber-700 dark:text-amber-300'
                                : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {val > 0 ? val : ''}
                        </td>
                      ))}
                      <td className="border-r border-slate-200 dark:border-slate-700/60 px-1.5 py-2 text-center text-xs tabular-nums text-amber-800 dark:text-amber-300">
                        {footerTotals.grandPlan}
                      </td>
                      {!isPlanOnly && <td className="px-1.5 py-2" />}
                    </tr>
                    {!isPlanOnly && (
                      <tr className="bg-emerald-50 dark:bg-emerald-950/60 border-t border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-semibold">
                        <td
                          colSpan={2}
                          className="sticky left-0 z-40 bg-emerald-50 dark:bg-emerald-950/60 border-r border-emerald-200 dark:border-emerald-800 px-3 py-2 text-left text-xs text-emerald-800 dark:text-emerald-300 font-semibold"
                        >
                          Total Dikerjakan (D + PD)
                        </td>
                        {footerTotals.dailyDone.map((val, i) => (
                          <td
                            key={i}
                            className={`border-r border-emerald-200/80 dark:border-emerald-800/70 px-0.5 py-2 text-center text-[11px] tabular-nums ${
                              matrix.days[i]?.isRefDate
                                ? 'border-x-2 border-x-sky-500 bg-sky-50 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300 font-semibold'
                                : val > 0
                                  ? 'text-emerald-800 dark:text-emerald-300 font-semibold'
                                  : 'text-emerald-700/40 dark:text-slate-500'
                            }`}
                          >
                            {val > 0 ? val : ''}
                          </td>
                        ))}
                        <td className="border-r border-emerald-200/80 dark:border-emerald-800/70 px-1.5 py-2" />
                        <td className="px-1.5 py-2 text-center text-xs tabular-nums text-emerald-900 dark:text-emerald-300 font-semibold">
                          {footerTotals.grandDone}
                        </td>
                      </tr>
                    )}
                  </tfoot>
                </table>
              </div>

              {/* Legenda */}
              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220] flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-[#475569] dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-flex items-center justify-center w-6 h-5 rounded-md text-[10px] font-semibold bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-400/40">
                    P
                  </span>
                  Rencana / Plan
                </span>
                {!isPlanOnly && (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="inline-flex items-center justify-center w-6 h-5 rounded-md text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-400/40">
                        D
                      </span>
                      Dikerjakan di luar tgl rencana
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="inline-flex items-center justify-center w-6 h-5 rounded-md text-[10px] font-semibold bg-emerald-600 text-white border border-emerald-400/70">
                        PD
                      </span>
                      Plan &amp; Done di hari sama
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="inline-flex items-center justify-center w-6 h-5 rounded-md text-[10px] font-semibold bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-400/50">
                        !
                      </span>
                      Overdue (lewat tgl acuan)
                    </span>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
};
