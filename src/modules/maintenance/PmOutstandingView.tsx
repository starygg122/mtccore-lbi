import React, { useCallback, useMemo, useState } from 'react';
import type { AssetLokasi, MasterAssetFull } from '../../hooks/useMasterDatabaseQueries';
import {
  useMasterAreas,
  useMasterBuildings,
  useMasterRooms,
} from '../../hooks/useActivityFr43Queries';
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
  formatPmGroupDisplayLabel,
  resolveAssetPmGroup,
} from '../../lib/roomCascading';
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
import { useTabStore, type PmChecklistTabMeta } from '../../stores/useTabStore';
import { useInitialLoadGuard } from '../../hooks/useDelayedSkeleton';
import { InstantSearchInput } from '../../components/ui/InstantSearchInput';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { TableDensityToggle } from '../../components/ui/TableDensityToggle';
import {
  getDensityCellClasses,
  getDensityHeaderClasses,
  useEffectiveTableDensity,
} from '../../stores/useTableDensityStore';
import { PrintHeader, triggerAutoLightPrint } from '../../components/ui/PrintHeader';
import { PmSortableTh } from '../../components/maintenance/PmSortableHeader';
import { PmFrequencyBadge } from '../../components/maintenance/PmFrequencyBadge';
import {
  applySortDirection,
  getFrequencyRank,
  naturalCompare,
  toggleSortState,
  type SortDirection,
  type TableSortState,
} from '../../utils/pmNaturalSort';

type OutstandingSortKey = 'no' | 'tanggal' | 'mesin' | 'lokasi' | 'frekuensi' | 'status';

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
  externalNav?: {
    groupId?: string;
    buildingId?: string;
    roomId?: string;
    nonce: number;
  } | null;
}

interface OutstandingRowItem {
  planRow: GeneratedPmPlanRow;
  asset: MasterAssetFull;
  pmGroup: AssetLokasi;
  roomDisplay: string;
  areaDisplay: string;
  daysLate: number;
  isToday: boolean;
}

interface PmOutstandingRowProps {
  item: OutstandingRowItem;
  index: number;
  cellPad: string;
  canOperate: boolean;
  onOpenChecklist: (meta: PmChecklistTabMeta) => void;
}

const PmOutstandingRow: React.FC<PmOutstandingRowProps> = React.memo(
  ({ item, index, cellPad, canOperate, onOpenChecklist }) => (
    <tr className="hover:bg-slate-50 dark:hover:bg-white/[0.025] transition-colors">
      <td className={`${cellPad} text-center text-slate-500 dark:text-slate-400 tabular-nums`}>
        {index + 1}
      </td>
      <td className={`${cellPad} whitespace-nowrap`}>
        <span className="mono-code font-semibold text-[#0f172a] dark:text-[#f8fafc]">
          {formatShortDateId(item.planRow.finalDateIso)}
        </span>
        <span className="block text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
          {item.isToday ? 'Jadwal Hari Ini' : `Lewat ${item.daysLate} hari`}
        </span>
      </td>
      <td className={cellPad}>
        <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc] leading-snug">
          {item.asset.asset_name}
        </p>
        <p className="mono-code text-amber-700 dark:text-amber-300">{item.asset.asset_code}</p>
      </td>
      <td className={cellPad}>
        <p className="text-slate-700 dark:text-slate-200 leading-snug">
          {formatPmGroupDisplayLabel(item.pmGroup)}
        </p>
        <p className="text-[10px] text-slate-500 dark:text-slate-400">
          {item.roomDisplay}
          {item.areaDisplay && item.areaDisplay !== '—' ? ` · ${item.areaDisplay}` : ''}
        </p>
      </td>
      <td className={`${cellPad} text-center whitespace-nowrap`}>
        <PmFrequencyBadge frekuensi={item.planRow.frekuensi} showShortCode />
      </td>
      <td className={`${cellPad} text-center whitespace-nowrap`}>
        {item.isToday ? (
          <StatusBadge tone="info" dot label="Pending (Hari Ini)" />
        ) : (
          <StatusBadge tone="kritis" dot label={`Overdue (H-${item.daysLate})`} />
        )}
      </td>
      {canOperate && (
        <td className={`${cellPad} text-right whitespace-nowrap`}>
          <button
            type="button"
            onClick={() =>
              onOpenChecklist({
                machineId: item.asset.id,
                machineName: item.asset.asset_name,
                assetCode: item.asset.asset_code,
                lokasi: item.pmGroup,
                planId: item.planRow.planRecordId,
                targetDate: item.planRow.finalDateIso,
                frekuensi: item.planRow.frekuensi,
              })
            }
            className="luxury-tactile inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold luxury-btn-gold cursor-pointer"
          >
            <FlaticonIcon name="clipboard-list-check" variant="sr" size="xs" />
            <span>Checklist</span>
          </button>
        </td>
      )}
    </tr>
  )
);
PmOutstandingRow.displayName = 'PmOutstandingRow';

export const PmOutstandingView: React.FC<PmOutstandingViewProps> = React.memo(({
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
  externalNav = null,
}) => {
  const openPmChecklistTab = useTabStore((s) => s.openPmChecklistTab);
  const { density, isCompact } = useEffectiveTableDensity();
  const cellPad = getDensityCellClasses(density);
  const headerPad = getDensityHeaderClasses(density);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState<'all' | AssetLokasi>('all');
  const [filterBuildingId, setFilterBuildingId] = useState<string>('all');
  const [filterRoomId, setFilterRoomId] = useState<string>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [lastExternalNavNonce, setLastExternalNavNonce] = useState<number>(0);

  if (externalNav && externalNav.nonce !== lastExternalNavNonce) {
    setLastExternalNavNonce(externalNav.nonce);
    const validGroups = new Set<string>(['all', ...PM_CANONICAL_GROUPS.map((g) => g.id)]);
    const nextGroup =
      externalNav.groupId && validGroups.has(externalNav.groupId)
        ? (externalNav.groupId as 'all' | AssetLokasi)
        : 'all';
    setSelectedGroupId(nextGroup);
    setFilterBuildingId(externalNav.buildingId || 'all');
    setFilterRoomId(externalNav.roomId || 'all');
    setSearchQuery('');
  }

  const { data: buildings = [] } = useMasterBuildings();
  const { data: allRooms = [] } = useMasterRooms();
  const { data: areas = [] } = useMasterAreas();

  const activeBuildings = useMemo(
    () => buildings.filter((b) => b.is_active !== false),
    [buildings]
  );

  // Daftar gedung relevan dengan Grup PM terpilih (LBI 1 vs LBI 2, atau semua jika 'all')
  const groupRelevantBuildings = useMemo(
    () =>
      selectedGroupId === 'all'
        ? activeBuildings
        : activeBuildings.filter((b) => doesBuildingBelongToPmGroup(b, selectedGroupId)),
    [activeBuildings, selectedGroupId]
  );

  const effectiveFilterBuildingId = useMemo(() => {
    if (filterBuildingId === 'all') return 'all';
    if (
      buildings.length > 0 &&
      !groupRelevantBuildings.some((b) => b.id === filterBuildingId)
    ) {
      return 'all';
    }
    return filterBuildingId;
  }, [filterBuildingId, buildings.length, groupRelevantBuildings]);

  const filterRoomOptions = useMemo(() => {
    if (effectiveFilterBuildingId === 'all') return [];
    return filterAndSortRoomsByBuilding(allRooms, { buildingId: effectiveFilterBuildingId }).map((r) => {
      const code = normalizeRoomCodeNoDash(r.room_code);
      return { id: r.id, label: `${code} — ${r.room_name}` };
    });
  }, [allRooms, effectiveFilterBuildingId]);

  const effectiveFilterRoomId = useMemo(() => {
    if (effectiveFilterBuildingId === 'all' || filterRoomId === 'all') return 'all';
    if (allRooms.length > 0 && !filterRoomOptions.some((r) => r.id === filterRoomId)) {
      return 'all';
    }
    return filterRoomId;
  }, [effectiveFilterBuildingId, filterRoomId, allRooms.length, filterRoomOptions]);
  const [sortState, setSortState] = useState<TableSortState<OutstandingSortKey>>({
    key: 'status',
    dir: 'desc',
  });

  const handleSort = useCallback((key: OutstandingSortKey, explicitDir?: SortDirection) => {
    setSortState((prev) => toggleSortState(prev, key, explicitDir));
  }, []);

  const { showSkeleton, isPendingInitial } = useInitialLoadGuard(
    loadingAssets,
    assets.length > 0,
    150
  );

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
              pmGroup: resolveAssetPmGroup(asset, buildings, allRooms, areas),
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
        a.pmGroup.localeCompare(b.pmGroup, 'id') ||
        a.asset.asset_name.localeCompare(b.asset.asset_name, 'id')
    );

    return list;
  }, [assets, plans, histories, revisions, currentYear, todayIso, todayDn, dateWindow, buildings, allRooms, areas]);

  const groupCounts = useMemo(() => {
    const map: Record<string, number> = {
      all: outstandingItems.length,
      'Mesin LBI 1': 0,
      'Mesin LBI 2': 0,
      'Fac & Utl LBI 1': 0,
      'Fac & Utl LBI 2': 0,
    };
    for (const item of outstandingItems) {
      map[item.pmGroup] = (map[item.pmGroup] || 0) + 1;
    }
    return map;
  }, [outstandingItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base = outstandingItems.filter((item) => {
      // Level 1 (Grup PM): irisan ketat
      if (selectedGroupId !== 'all' && item.pmGroup !== selectedGroupId) {
        return false;
      }
      // Level 2 (Gedung): irisan ketat di dalam Level 1
      if (effectiveFilterBuildingId !== 'all') {
        if (!doesAssetBelongToBuilding(item.asset, effectiveFilterBuildingId, buildings, allRooms, areas)) {
          return false;
        }
      }
      // Level 3 (Ruangan): irisan ketat di dalam Level 2
      if (effectiveFilterRoomId !== 'all') {
        if (!doesAssetBelongToRoom(item.asset, effectiveFilterRoomId, buildings, allRooms, areas)) {
          return false;
        }
      }
      // Level 4 (Search Box): case-insensitive
      if (!q) return true;
      return (
        item.asset.asset_name.toLowerCase().includes(q) ||
        item.asset.asset_code.toLowerCase().includes(q) ||
        (item.asset.room_code || '').toLowerCase().includes(q) ||
        (item.asset.master_rooms?.room_code || '').toLowerCase().includes(q) ||
        (item.asset.master_rooms?.room_name || '').toLowerCase().includes(q) ||
        item.pmGroup.toLowerCase().includes(q) ||
        formatPmGroupDisplayLabel(item.pmGroup).toLowerCase().includes(q) ||
        item.roomDisplay.toLowerCase().includes(q) ||
        item.areaDisplay.toLowerCase().includes(q) ||
        item.planRow.frekuensi.toLowerCase().includes(q)
      );
    });

    const indexed = base.map((item, idx) => ({ item, baseNo: idx + 1 }));
    indexed.sort((a, b) => {
      let cmp = 0;
      switch (sortState.key) {
        case 'no':
          cmp =
            naturalCompare(
              a.item.asset.sort_order ?? a.item.asset.no_urut_pm ?? a.baseNo,
              b.item.asset.sort_order ?? b.item.asset.no_urut_pm ?? b.baseNo
            ) || naturalCompare(a.item.asset.asset_code, b.item.asset.asset_code);
          break;
        case 'tanggal':
          cmp = a.item.planRow.finalDateDn - b.item.planRow.finalDateDn;
          break;
        case 'mesin':
          cmp =
            naturalCompare(a.item.asset.asset_name, b.item.asset.asset_name) ||
            naturalCompare(a.item.asset.asset_code, b.item.asset.asset_code);
          break;
        case 'lokasi':
          cmp =
            naturalCompare(a.item.pmGroup, b.item.pmGroup) ||
            naturalCompare(a.item.roomDisplay, b.item.roomDisplay) ||
            naturalCompare(a.item.areaDisplay, b.item.areaDisplay);
          break;
        case 'frekuensi':
          cmp =
            getFrequencyRank(a.item.planRow.frekuensi) -
              getFrequencyRank(b.item.planRow.frekuensi) ||
            naturalCompare(a.item.planRow.frekuensi, b.item.planRow.frekuensi);
          break;
        case 'status':
          cmp = a.item.daysLate - b.item.daysLate;
          break;
      }
      if (cmp !== 0) return applySortDirection(cmp, sortState.dir);
      return naturalCompare(a.item.asset.asset_name, b.item.asset.asset_name);
    });

    return indexed.map((x) => x.item);
  }, [outstandingItems, selectedGroupId, effectiveFilterBuildingId, effectiveFilterRoomId, buildings, allRooms, areas, searchQuery, sortState]);

  const { todayOnlyCount, overdueCount } = useMemo(() => {
    let today = 0;
    let overdue = 0;
    for (const item of filteredItems) {
      if (item.isToday) today += 1;
      else overdue += 1;
    }
    return { todayOnlyCount: today, overdueCount: overdue };
  }, [filteredItems]);

  return (
    <div className="space-y-3.5">
      <PrintHeader
        title="Daftar Outstanding Preventive Maintenance (PM)"
        formNo="FR.PMT.PM-OUT"
        filterInfo={`${dateWindow.label} · Grup: ${
          selectedGroupId === 'all' ? 'Semua Grup' : formatPmGroupDisplayLabel(selectedGroupId)
        } · Gedung: ${
          effectiveFilterBuildingId === 'all'
            ? 'Semua Gedung'
            : buildings.find((b) => b.id === effectiveFilterBuildingId)?.building_name || 'Gedung Terpilih'
        }${
          effectiveFilterRoomId !== 'all'
            ? ` (${filterRoomOptions.find((r) => r.id === effectiveFilterRoomId)?.label || 'Ruangan'})`
            : ''
        } · ${filteredItems.length} Jadwal`}
      />
      {/* Header & Strict RBAC Duration Filter Bar */}
      <div className="print:hidden bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3 space-y-2.5 shadow-[var(--shadow-luxury-card)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">Outstanding PM</h3>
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
            <p className="text-xs text-[#475569] dark:text-slate-400">
              Cakupan aktif: <strong className="text-amber-800 dark:text-amber-300">{dateWindow.label}</strong>
              {!canManage && (
                <span className="ml-1.5 text-slate-500 dark:text-slate-400">
                  · Tampilan fokus shift (Hari Ini / H-2)
                </span>
              )}
            </p>
          </div>

          {/* RBAC Filter Durasi Waktu + Cetak */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => triggerAutoLightPrint()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-amber-500/60 hover:text-amber-800 dark:hover:text-amber-300 cursor-pointer transition-colors"
            >
              <FlaticonIcon name="print" size="xs" />
              <span>Cetak / PDF</span>
            </button>
            {canManage ? (
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400">Filter Durasi:</label>
                <SearchableSelect
                  value={effectiveFilter}
                  onChange={(val) =>
                    onDurationFilterChange(val as OutstandingDurationFilter)
                  }
                  className="luxury-input px-3 py-1.5 rounded-xl text-xs font-medium"
                >
                  <option value="today">Today (Default)</option>
                  <option value="h2_today">2 Hari Sebelumnya (H-2 s/d Today)</option>
                  <option value="last_7d">7 Hari Terakhir</option>
                  <option value="current_month">Bulan Berjalan</option>
                  <option value="all_custom">Semua / Custom Tanggal</option>
                </SearchableSelect>
              </div>
            ) : (
              <div className="inline-flex items-center rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => onDurationFilterChange('today')}
                  className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                    effectiveFilter === 'today'
                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                      : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  Hari Ini (Default)
                </button>
                <button
                  type="button"
                  onClick={() => onDurationFilterChange('h2_today')}
                  className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                    effectiveFilter === 'h2_today'
                      ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/40'
                      : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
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
          <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-[#475569] dark:text-slate-400">Dari:</span>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="luxury-input px-2.5 py-1.5 rounded-xl text-xs tabular-nums"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[#475569] dark:text-slate-400">Sampai:</span>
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
                className="text-xs text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
              >
                Reset ke Semua Tahun {currentYear}
              </button>
            )}
          </div>
        )}

        {/* Level 1: Pill 4 Grup PM Dinamis (Master Mesin) */}
        <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedGroupId('all')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer flex items-center gap-1 ${
              selectedGroupId === 'all'
                ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
            }`}
          >
            <span>Semua Grup</span>
            <span className="px-1 rounded text-[10px] tabular-nums bg-slate-50 dark:bg-[#0b1220]">
              {groupCounts.all}
            </span>
          </button>
          {PM_CANONICAL_GROUPS.map((g) => {
            const active = selectedGroupId === g.id;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => {
                  setSelectedGroupId(g.id);
                  if (filterBuildingId !== 'all') {
                    const currBldg = activeBuildings.find((b) => b.id === filterBuildingId);
                    if (!currBldg || !doesBuildingBelongToPmGroup(currBldg, g.id)) {
                      setFilterBuildingId('all');
                      setFilterRoomId('all');
                    }
                  }
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer flex items-center gap-1 ${
                  active
                    ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                    : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                <span>{g.label}</span>
                <span className="px-1 rounded text-[10px] tabular-nums bg-slate-50 dark:bg-[#0b1220]">
                  {groupCounts[g.id] || 0}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search & Gedung / Ruangan Filter */}
        <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center gap-2.5">
          <InstantSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Cari mesin, kode aset, RMXX, atau frekuensi..."
            className="w-full sm:w-72"
          />
          <SearchableSelect
            value={effectiveFilterBuildingId}
            onChange={(val) => {
              const nextId = val || 'all';
              setFilterBuildingId(nextId);
              if (nextId === 'all') {
                setFilterRoomId('all');
              } else if (effectiveFilterRoomId !== 'all') {
                const currentRoom = allRooms.find((r) => r.id === effectiveFilterRoomId);
                if (
                  !currentRoom ||
                  !doesRoomBelongToBuilding(currentRoom, { buildingId: nextId })
                ) {
                  setFilterRoomId('all');
                }
              }
            }}
            className="luxury-input px-3 py-1.5 rounded-xl text-xs min-w-[200px]"
          >
            <option value="all">Semua Gedung ({groupRelevantBuildings.length})</option>
            {groupRelevantBuildings.map((b) => (
              <option key={b.id} value={b.id}>
                {formatBuildingDropdownLabel(b)}
              </option>
            ))}
          </SearchableSelect>
          <SearchableSelect
            value={effectiveFilterBuildingId === 'all' ? 'all' : effectiveFilterRoomId}
            disabled={effectiveFilterBuildingId === 'all'}
            placeholder={
              effectiveFilterBuildingId === 'all'
                ? 'Pilih gedung terlebih dahulu'
                : 'Semua Ruangan (RMXX)'
            }
            searchPlaceholder="Cari kode RMXX atau nama ruangan..."
            onChange={(val) => setFilterRoomId(val || 'all')}
            className="luxury-input px-3 py-1.5 rounded-xl text-xs min-w-[190px]"
          >
            {effectiveFilterBuildingId === 'all' ? (
              <option value="all">Pilih gedung terlebih dahulu</option>
            ) : (
              <>
                <option value="all">Semua Ruangan ({filterRoomOptions.length})</option>
                {filterRoomOptions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </>
            )}
          </SearchableSelect>
          <div className="flex items-center gap-2 ml-auto">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden xl:inline">
              Klik <strong>Checklist</strong> untuk membuka tab kerja mesin paralel
            </span>
            <TableDensityToggle />
          </div>
        </div>
      </div>

      {/* Daftar Jadwal Outstanding PM */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-hidden shadow-[var(--shadow-luxury-card)]">
        {isPendingInitial ? (
          showSkeleton ? (
            <TableSkeleton
              rows={8}
              columns={canOperate ? 7 : 6}
              compact={isCompact}
              showToolbar={false}
              className="border-0 shadow-none rounded-none"
            />
          ) : (
            <div aria-busy="true" className="min-h-[380px]" />
          )
        ) : filteredItems.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon="check-circle"
              title={`Tidak ada tunggakan PM pada rentang ${dateWindow.label}`}
              description="Semua jadwal Preventive Maintenance pada filter ini sudah selesai atau tidak ada jadwal jatuh tempo."
              secondaryActionLabel={
                searchQuery.trim() ||
                selectedGroupId !== 'all' ||
                effectiveFilterBuildingId !== 'all' ||
                effectiveFilterRoomId !== 'all'
                  ? 'Reset Filter'
                  : undefined
              }
              onSecondaryAction={
                searchQuery.trim() ||
                selectedGroupId !== 'all' ||
                effectiveFilterBuildingId !== 'all' ||
                effectiveFilterRoomId !== 'all'
                  ? () => {
                      setSearchQuery('');
                      setSelectedGroupId('all');
                      setFilterBuildingId('all');
                      setFilterRoomId('all');
                    }
                  : undefined
              }
              className="border-0 shadow-none"
            />
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[calc(100vh-245px)] min-h-[380px] lenis-scroller">
            <table className="w-full text-xs border-collapse tabular-nums">
              <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-[#1e293b]">
                <tr className="text-[#475569] dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/60">
                  <PmSortableTh
                    label="No"
                    sortKey="no"
                    activeSort={sortState}
                    onSort={handleSort}
                    align="center"
                    className={`${headerPad} w-12`}
                  />
                  <PmSortableTh
                    label="Tanggal Rencana"
                    sortKey="tanggal"
                    activeSort={sortState}
                    onSort={handleSort}
                    className={headerPad}
                  />
                  <PmSortableTh
                    label="Mesin / Equipment"
                    sortKey="mesin"
                    activeSort={sortState}
                    onSort={handleSort}
                    className={headerPad}
                  />
                  <PmSortableTh
                    label="Lokasi & Ruangan"
                    sortKey="lokasi"
                    activeSort={sortState}
                    onSort={handleSort}
                    className={headerPad}
                  />
                  <PmSortableTh
                    label="Frekuensi"
                    sortKey="frekuensi"
                    activeSort={sortState}
                    onSort={handleSort}
                    align="center"
                    className={headerPad}
                  />
                  <PmSortableTh
                    label="Status"
                    sortKey="status"
                    activeSort={sortState}
                    onSort={handleSort}
                    align="center"
                    className={headerPad}
                  />
                  {canOperate && (
                    <th className={`text-right font-semibold ${headerPad}`}>Aksi</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                {filteredItems.map((item, idx) => (
                  <PmOutstandingRow
                    key={item.planRow.planKey}
                    item={item}
                    index={idx}
                    cellPad={cellPad}
                    canOperate={canOperate}
                    onOpenChecklist={openPmChecklistTab}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
});
PmOutstandingView.displayName = 'PmOutstandingView';
