import React, { useMemo, useState } from 'react';
import type { MasterAssetFull } from '../../hooks/useMasterDatabaseQueries';
import type {
  PmHistoryRecord,
  PmPlanRecord,
  PmScheduleRevision,
} from '../../hooks/useMaintenanceQueries';
import {
  computePmDataset,
  dnToIso,
  formatShortDateId,
  fromDn,
  getDaysInMonth,
  parseIsoToDn,
  toDn,
  type GeneratedPmPlanRow,
} from '../../utils/pmScheduleEngine';
import { buildPmChecklistUrl, openPmChecklistInNewTab } from '../../utils/pmChecklistLauncher';
import { InstantSearchInput } from '../../components/ui/InstantSearchInput';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SkeletonTableRows } from '../../components/ui/SkeletonShimmer';

export type OutstandingDurationFilter =
  | 'today'
  | 'h2_today'
  | 'last_7d'
  | 'current_month'
  | 'all_custom';

interface PmOutstandingViewProps {
  assets: MasterAssetFull[];
  loadingAssets: boolean;
  plans: PmPlanRecord[];
  histories: PmHistoryRecord[];
  revisions: PmScheduleRevision[];
  todayIso: string;
  canOperate: boolean;
  canManage: boolean;
  durationFilter: OutstandingDurationFilter;
  onDurationFilterChange: (next: OutstandingDurationFilter) => void;
}

interface OutstandingRowItem {
  planRow: GeneratedPmPlanRow;
  asset: MasterAssetFull;
  roomDisplay: string;
  areaDisplay: string;
  daysLate: number;
  isToday: boolean;
}

export const PmOutstandingView: React.FC<PmOutstandingViewProps> = ({
  assets,
  loadingAssets,
  plans,
  histories,
  revisions,
  todayIso,
  canOperate,
  canManage,
  durationFilter,
  onDurationFilterChange,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [lokasiFilter, setLokasiFilter] = useState('Semua Lokasi');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  // Enforce strict RBAC on filter: non-admin (teknisi/operator) hanya boleh 'today' atau 'h2_today'
  const effectiveFilter: OutstandingDurationFilter = canManage
    ? durationFilter
    : durationFilter === 'h2_today'
      ? 'h2_today'
      : 'today';

  const todayDn = parseIsoToDn(todayIso) ?? toDn(2026, 12, 9);
  const { y: currentYear, m: currentMonth } = fromDn(todayDn);

  const dateWindow = useMemo(() => {
    if (effectiveFilter === 'today') {
      return {
        startDn: todayDn,
        endDn: todayDn,
        label: `Hari Ini (${formatShortDateId(todayIso)})`,
      };
    }
    if (effectiveFilter === 'h2_today') {
      const start = todayDn - 2;
      return {
        startDn: start,
        endDn: todayDn,
        label: `H-2 s/d Hari Ini (${formatShortDateId(dnToIso(start))} – ${formatShortDateId(todayIso)})`,
      };
    }
    if (effectiveFilter === 'last_7d') {
      const start = todayDn - 7;
      return {
        startDn: start,
        endDn: todayDn,
        label: `7 Hari Terakhir (${formatShortDateId(dnToIso(start))} – ${formatShortDateId(todayIso)})`,
      };
    }
    if (effectiveFilter === 'current_month') {
      const start = toDn(currentYear, currentMonth, 1);
      const end = toDn(currentYear, currentMonth, getDaysInMonth(currentYear, currentMonth));
      return {
        startDn: start,
        endDn: Math.min(end, todayDn),
        label: `Bulan Berjalan s/d ${formatShortDateId(todayIso)}`,
      };
    }

    // all_custom (Admin & Super Admin only)
    const rawStartDn = customFrom ? (parseIsoToDn(customFrom) ?? toDn(currentYear, 1, 1)) : toDn(currentYear, 1, 1);
    const rawEndDn = customTo ? (parseIsoToDn(customTo) ?? todayDn) : todayDn;
    const startDn = Math.min(rawStartDn, rawEndDn);
    const endDn = Math.max(rawStartDn, rawEndDn);
    return {
      startDn,
      endDn,
      label:
        customFrom || customTo
          ? `Custom (${formatShortDateId(dnToIso(startDn))} – ${formatShortDateId(dnToIso(endDn))})`
          : `Semua Tunggakan ${currentYear} s/d Hari Ini`,
    };
  }, [effectiveFilter, todayDn, todayIso, currentYear, currentMonth, customFrom, customTo]);

  const outstandingItems = useMemo(() => {
    if (assets.length === 0 || plans.length === 0) return [] as OutstandingRowItem[];

    const startYear = fromDn(dateWindow.startDn).y;
    const endYear = fromDn(dateWindow.endDn).y;
    const yearsToCompute: number[] = [];
    for (let y = Math.max(2024, startYear); y <= Math.min(2030, endYear); y++) {
      yearsToCompute.push(y);
    }
    if (yearsToCompute.length === 0) yearsToCompute.push(currentYear);

    const assetById = new Map(assets.map((a) => [a.id, a]));
    const list: OutstandingRowItem[] = [];
    const seenPlanKeys = new Set<string>();

    for (const yr of yearsToCompute) {
      const dataset = computePmDataset({
        assets,
        plans,
        histories,
        revisions,
        year: yr,
        refDateIso: todayIso,
      });

      for (const [assetId, rows] of dataset.generatedRowsByAssetId.entries()) {
        const asset = assetById.get(assetId);
        if (!asset || asset.status === 'Disposed' || asset.ikut_pm === false) continue;

        const roomCode =
          asset.master_rooms?.room_code ||
          (asset.room_code && asset.room_code !== 'RM00' ? asset.room_code : '');
        const roomName = asset.master_rooms?.room_name || '';
        const roomDisplay =
          roomCode && roomName ? `${roomCode} · ${roomName}` : roomCode || roomName || '—';
        const areaDisplay = asset.area_proses || asset.area_zone || asset.gedung_area || '—';

        for (const r of rows) {
          if (!r.isMonitored || r.isDone) continue;
          if (seenPlanKeys.has(r.planKey)) continue;
          if (r.finalDateDn >= dateWindow.startDn && r.finalDateDn <= dateWindow.endDn) {
            seenPlanKeys.add(r.planKey);
            list.push({
              planRow: r,
              asset,
              roomDisplay,
              areaDisplay,
              daysLate: Math.max(0, todayDn - r.finalDateDn),
              isToday: r.finalDateDn === todayDn,
            });
          }
        }
      }
    }

    list.sort(
      (a, b) =>
        b.daysLate - a.daysLate ||
        a.asset.lokasi.localeCompare(b.asset.lokasi, 'id') ||
        a.asset.asset_name.localeCompare(b.asset.asset_name, 'id')
    );

    return list;
  }, [assets, plans, histories, revisions, currentYear, todayIso, todayDn, dateWindow]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return outstandingItems.filter((item) => {
      if (lokasiFilter !== 'Semua Lokasi' && item.asset.lokasi !== lokasiFilter) return false;
      if (!q) return true;
      return (
        item.asset.asset_name.toLowerCase().includes(q) ||
        item.asset.asset_code.toLowerCase().includes(q) ||
        item.roomDisplay.toLowerCase().includes(q) ||
        item.areaDisplay.toLowerCase().includes(q) ||
        item.planRow.frekuensi.toLowerCase().includes(q)
      );
    });
  }, [outstandingItems, lokasiFilter, searchQuery]);

  const todayOnlyCount = filteredItems.filter((i) => i.isToday).length;
  const overdueCount = filteredItems.filter((i) => !i.isToday).length;

  return (
    <div className="space-y-3.5">
      {/* Header & Strict RBAC Duration Filter Bar */}
      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3 shadow-[var(--shadow-luxury-card)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-[#F8FAFC]">Outstanding PM</h3>
              <StatusBadge
                tone={filteredItems.length > 0 ? 'waspada' : 'normal'}
                dot
                label={`${filteredItems.length} Jadwal`}
              />
              {todayOnlyCount > 0 && (
                <StatusBadge tone="info" icon={false} label={`Hari Ini: ${todayOnlyCount}`} />
              )}
              {overdueCount > 0 && (
                <StatusBadge tone="kritis" icon={false} label={`Overdue: ${overdueCount}`} />
              )}
            </div>
            <p className="text-xs text-[#A1A1AA]">
              Cakupan aktif: <strong className="text-[#F3DC99]">{dateWindow.label}</strong>
              {!canManage && (
                <span className="ml-1.5 text-[#71717A]">
                  · Tampilan fokus shift (Hari Ini / H-2)
                </span>
              )}
            </p>
          </div>

          {/* RBAC Filter Durasi Waktu */}
          <div className="flex flex-wrap items-center gap-2">
            {canManage ? (
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-[11px] font-medium text-[#A1A1AA]">Filter Durasi:</label>
                <select
                  value={effectiveFilter}
                  onChange={(e) =>
                    onDurationFilterChange(e.target.value as OutstandingDurationFilter)
                  }
                  className="luxury-input px-3 py-1.5 rounded-xl text-xs font-medium"
                >
                  <option value="today">Today (Default)</option>
                  <option value="h2_today">2 Hari Sebelumnya (H-2 s/d Today)</option>
                  <option value="last_7d">7 Hari Terakhir</option>
                  <option value="current_month">Bulan Berjalan</option>
                  <option value="all_custom">Semua / Custom Tanggal</option>
                </select>
              </div>
            ) : (
              <div className="inline-flex items-center rounded-xl bg-[#0B0D12] border border-white/[0.08] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => onDurationFilterChange('today')}
                  className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                    effectiveFilter === 'today'
                      ? 'bg-[#D4AF37]/20 text-[#F3DC99] border border-[#D4AF37]/40'
                      : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                  }`}
                >
                  Hari Ini (Default)
                </button>
                <button
                  type="button"
                  onClick={() => onDurationFilterChange('h2_today')}
                  className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                    effectiveFilter === 'h2_today'
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                      : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                  }`}
                >
                  H-2 s/d Hari Ini
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Custom Date Pickers (Admin / Super Admin only when all_custom selected) */}
        {canManage && effectiveFilter === 'all_custom' && (
          <div className="pt-2.5 border-t border-white/[0.07] flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-[#A1A1AA]">Dari:</span>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="luxury-input px-2.5 py-1.5 rounded-xl text-xs tabular-nums"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[#A1A1AA]">Sampai:</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="luxury-input px-2.5 py-1.5 rounded-xl text-xs tabular-nums"
              />
            </div>
            {(customFrom || customTo) && (
              <button
                type="button"
                onClick={() => {
                  setCustomFrom('');
                  setCustomTo('');
                }}
                className="text-xs text-[#E8C670] hover:underline cursor-pointer"
              >
                Reset ke Semua Tahun {currentYear}
              </button>
            )}
          </div>
        )}

        {/* Search & Lokasi Filter */}
        <div className="pt-2.5 border-t border-white/[0.07] flex flex-wrap items-center gap-2.5">
          <InstantSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Cari mesin, kode aset, RMXX, atau frekuensi..."
            className="w-full sm:w-72"
          />
          <select
            value={lokasiFilter}
            onChange={(e) => setLokasiFilter(e.target.value)}
            className="luxury-input px-3 py-1.5 rounded-xl text-xs"
          >
            <option value="Semua Lokasi">Semua Lokasi</option>
            <option value="Mesin LBI 1">Mesin LBI 1</option>
            <option value="Mesin LBI 2">Mesin LBI 2</option>
            <option value="Fac & Utl LBI 1">Fac &amp; Utl LBI 1</option>
            <option value="Fac & Utl LBI 2">Fac &amp; Utl LBI 2</option>
          </select>
          <span className="text-[11px] text-[#71717A] ml-auto">
            Klik <strong>Checklist</strong> untuk membuka form di tab browser baru (paralel)
          </span>
        </div>
      </div>

      {/* Daftar Jadwal Outstanding PM */}
      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] overflow-hidden shadow-[var(--shadow-luxury-card)]">
        {loadingAssets ? (
          <div className="p-4">
            <SkeletonTableRows rows={6} />
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <div className="w-11 h-11 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 flex items-center justify-center mb-2">
              <FlaticonIcon name="check-circle" variant="sr" size="lg" />
            </div>
            <p className="text-sm font-semibold text-[#F8FAFC]">
              Tidak ada tunggakan PM pada rentang {dateWindow.label}
            </p>
            <p className="text-xs text-[#71717A]">
              Semua jadwal Preventive Maintenance pada filter ini sudah selesai atau tidak ada jadwal jatuh tempo.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[64vh] lenis-scroller">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-[#141821]">
                <tr className="text-[#A1A1AA] border-b border-white/[0.08]">
                  <th className="text-center font-semibold px-3 py-2.5 w-10">No</th>
                  <th className="text-left font-semibold px-3 py-2.5">Tanggal Rencana</th>
                  <th className="text-left font-semibold px-3 py-2.5">Mesin / Equipment</th>
                  <th className="text-left font-semibold px-3 py-2.5">Lokasi &amp; Ruangan</th>
                  <th className="text-center font-semibold px-3 py-2.5">Frekuensi</th>
                  <th className="text-center font-semibold px-3 py-2.5">Status</th>
                  {canOperate && (
                    <th className="text-right font-semibold px-3 py-2.5">Aksi</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredItems.map((item, idx) => {
                  const checklistUrl = buildPmChecklistUrl({
                    machineId: item.asset.id,
                    planId: item.planRow.planRecordId,
                    date: item.planRow.finalDateIso,
                    frek: item.planRow.frekuensi,
                  });

                  return (
                    <tr
                      key={item.planRow.planKey}
                      className="hover:bg-white/[0.025] transition-colors"
                    >
                      <td className="px-3 py-2.5 text-center text-[#71717A] tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="font-mono font-semibold text-[#F8FAFC] tabular-nums">
                          {formatShortDateId(item.planRow.finalDateIso)}
                        </span>
                        <span className="block text-[10px] text-[#71717A] tabular-nums">
                          {item.isToday
                            ? 'Jadwal Hari Ini'
                            : `Lewat ${item.daysLate} hari`}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-semibold text-[#F8FAFC]">{item.asset.asset_name}</p>
                        <p className="font-mono text-[11px] text-[#E8C670]">
                          {item.asset.asset_code}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="text-[#E4E4E7]">{item.asset.lokasi}</p>
                        <p className="text-[11px] text-[#71717A]">
                          {item.roomDisplay}
                          {item.areaDisplay && item.areaDisplay !== '—'
                            ? ` · ${item.areaDisplay}`
                            : ''}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <StatusBadge tone="gold" icon={false} label={item.planRow.frekuensi} />
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        {item.isToday ? (
                          <StatusBadge tone="info" dot label="Pending (Hari Ini)" />
                        ) : (
                          <StatusBadge
                            tone="kritis"
                            dot
                            label={`Overdue (H-${item.daysLate})`}
                          />
                        )}
                      </td>
                      {canOperate && (
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <a
                            href={checklistUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => {
                              e.preventDefault();
                              openPmChecklistInNewTab({
                                machineId: item.asset.id,
                                planId: item.planRow.planRecordId,
                                date: item.planRow.finalDateIso,
                                frek: item.planRow.frekuensi,
                              });
                            }}
                            className="luxury-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold luxury-btn-gold"
                          >
                            <FlaticonIcon name="clipboard-list-check" variant="sr" size="xs" />
                            <span>Checklist</span>
                            <FlaticonIcon name="arrow-up-right" size="xs" />
                          </a>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
