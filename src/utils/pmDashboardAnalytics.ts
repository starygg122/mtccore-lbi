import type { AssetLokasi, MasterAssetFull } from '../hooks/useMasterDatabaseQueries';
import type {
  MasterAreaRecord,
  MasterBuildingRecord,
  MasterRoomRecord,
} from '../hooks/useActivityFr43Queries';
import type {
  PmHistoryRecord,
  PmPlanRecord,
  PmScheduleRevision,
} from '../hooks/useMaintenanceQueries';
import {
  PM_FREQUENCIES,
  normalizePmFrequency,
  type PmCanonicalFrequency,
} from '../constants/pmFrequencies';
import {
  PM_CANONICAL_GROUPS,
  compareRoomCodesNatural,
  doesAssetBelongToBuilding,
  doesAssetBelongToRoom,
  formatPmGroupDisplayLabel,
  isAssetLocationIncomplete,
  resolveAssetLocationDisplay,
  resolveAssetPmGroup,
} from '../lib/roomCascading';
import { formatMonthYearId } from '../lib/dateFormat';
import {
  buildMonthlyPmMatrix,
  computePmDataset,
  fromDn,
  parseIsoToDn,
  weekdayOfDn,
  type ComputedPmDataset,
  type PmMonthlyMatrixResult,
} from './pmScheduleEngine';

// ============================================================================
// Single Source of Truth (SSOT) Analytics Engine untuk Dashboard PM & Widget
// Dashboard Utama — 100% menggunakan `computePmDataset` & `buildMonthlyPmMatrix`
// yang sama persis dengan halaman Jadwal Bulanan PM.
// ============================================================================

export type PmDashboardGroupFilter = 'all' | AssetLokasi;
export type PmWorkloadTone = 'empty' | 'normal' | 'dense' | 'overload';

export interface PmDashboardGroupStat {
  id: AssetLokasi;
  label: string;
  groupKind: 'Mesin' | 'Fac & Util';
  machineCount: number;
  scheduledMachines: number;
  completedMachines: number;
  planned: number;
  done: number;
  overdue: number;
  pending: number;
  historyCount: number;
  pct: number;
}

export interface PmDashboardBuildingStat {
  buildingId: string;
  buildingName: string;
  buildingShortCode: string;
  sortOrder: number;
  machineCount: number;
  planned: number;
  done: number;
  overdue: number;
  pending: number;
  pct: number;
}

export interface PmDashboardRoomStat {
  roomKey: string;
  roomId: string | null;
  buildingId: string;
  buildingName: string;
  buildingShortCode: string;
  buildingSortOrder: number;
  roomCode: string;
  roomName: string;
  title: string;
  hasValidRoom: boolean;
  machineCount: number;
  planned: number;
  done: number;
  overdue: number;
  pending: number;
  pct: number;
}

export interface PmDashboardFrequencyStat {
  frekuensi: PmCanonicalFrequency;
  label: string;
  shortCode: string;
  planned: number;
  done: number;
  overdue: number;
  pending: number;
  pct: number;
}

export interface PmDashboardDailyWorkloadItem {
  day: number;
  iso: string;
  dayInitial: string;
  dayName: string;
  isWeekend: boolean;
  isToday: boolean;
  planCount: number;
  doneCount: number;
  overdueCount: number;
  tone: PmWorkloadTone;
}

export interface PmDashboardTrendMonthItem {
  key: string; // YYYY-MM
  year: number;
  month: number;
  label: string;
  total: number;
  ok: number;
  ng: number;
  quickModeCount: number;
}

export interface PmDashboardDataQualitySummary {
  incompleteLocationCount: number;
  withoutPmPlanCount: number;
}

export interface PmDashboardAnalyticsResult {
  year: number;
  month: number;
  monthLabel: string;
  dataset: ComputedPmDataset;
  matrix: PmMonthlyMatrixResult;
  // KPI Utama (100% identik dengan Jadwal Bulanan PM)
  totalMachines: number;
  scheduledMachines: number;
  completedMachines: number;
  totalPlanTargets: number;
  completedTargets: number;
  overdueTargets: number;
  pendingTargets: number;
  uncompletedTargets: number;
  overdueMachinesCount: number;
  achievementPct: number;
  // History PM utuh (tetap menghitung realisasi walau Plan lama di-soft-delete / nonaktif)
  totalHistoryExecutions: number;
  historyOkCount: number;
  historyNgCount: number;
  // Live operational counters (berbasis todayWibIso)
  todayTotalTargets: number;
  todayPendingTargets: number;
  todayMachinesCount: number;
  thisWeekTotalTargets: number;
  thisWeekPendingTargets: number;
  thisWeekMachinesCount: number;
  // Breakdown & Charts
  groupBreakdown: PmDashboardGroupStat[];
  buildingBreakdown: PmDashboardBuildingStat[];
  roomBreakdown: PmDashboardRoomStat[];
  frequencyBreakdown: PmDashboardFrequencyStat[];
  dailyWorkload: PmDashboardDailyWorkloadItem[];
  workloadThresholds: {
    avgDaily: number;
    denseThreshold: number;
    overloadThreshold: number;
  };
  sixMonthTrend: PmDashboardTrendMonthItem[];
  dataQuality: PmDashboardDataQualitySummary;
}

export interface ComputePmDashboardAnalyticsParams {
  assets: MasterAssetFull[];
  plans: PmPlanRecord[];
  histories: PmHistoryRecord[];
  revisions: PmScheduleRevision[];
  buildings: readonly MasterBuildingRecord[];
  rooms: readonly MasterRoomRecord[];
  areas: readonly MasterAreaRecord[];
  year: number;
  month: number; // 1..12
  todayWibIso: string;
  groupFilter?: PmDashboardGroupFilter;
  buildingFilterId?: string;
  roomFilterId?: string;
}

/**
 * Resolve apakah sebuah history record masuk ke scope filter aktif (Grup PM + Gedung + Ruangan).
 * Tetap mengembalikan true untuk history dari mesin yang Plan PM-nya sudah di-soft-delete atau dinonaktifkan.
 */
function buildHistoryAssetIndex(
  assets: MasterAssetFull[],
  plans: PmPlanRecord[]
) {
  const byId = new Map<string, MasterAssetFull>();
  const byLocName = new Map<string, MasterAssetFull>();
  const byNameOnly = new Map<string, MasterAssetFull>();
  const assetIdByPlanId = new Map<string, string>();

  for (const a of assets) {
    byId.set(a.id, a);
    const nk = a.asset_name.trim().toLowerCase();
    const lk = a.lokasi.trim().toLowerCase();
    byLocName.set(`${lk}|${nk}`, a);
    if (nk && !byNameOnly.has(nk)) byNameOnly.set(nk, a);
  }
  for (const p of plans) {
    if (p.asset_id && byId.has(p.asset_id)) {
      assetIdByPlanId.set(p.id, p.asset_id);
    }
  }

  return (h: PmHistoryRecord): MasterAssetFull | null => {
    const aid = h.asset_id || (h.plan_id ? assetIdByPlanId.get(h.plan_id) || null : null);
    if (aid && byId.has(aid)) return byId.get(aid)!;
    const nk = String(h.mesin || '').trim().toLowerCase();
    const lk = String(h.lokasi || '').trim().toLowerCase();
    if (!nk) return null;
    return byLocName.get(`${lk}|${nk}`) || byNameOnly.get(nk) || null;
  };
}

export function computePmDashboardAnalytics(
  params: ComputePmDashboardAnalyticsParams
): PmDashboardAnalyticsResult {
  const {
    assets,
    plans,
    histories,
    revisions,
    buildings,
    rooms,
    areas,
    year,
    month,
    todayWibIso,
    groupFilter = 'all',
    buildingFilterId = 'all',
    roomFilterId = 'all',
  } = params;

  const activeAssets = assets.filter((a) => a.status !== 'Disposed');
  const todayDn = parseIsoToDn(todayWibIso) ?? parseIsoToDn('2026-12-09')!;
  const todayYmd = fromDn(todayDn);
  const wd = weekdayOfDn(todayDn); // 1 = Senin .. 7 = Minggu
  const weekStartDn = todayDn - (wd - 1);
  const weekEndDn = weekStartDn + 6;

  // 1. Hitung dataset tahunan memakai engine tunggal Jadwal Bulanan PM
  const dataset = computePmDataset({
    assets: activeAssets,
    plans,
    histories,
    revisions,
    year,
    refDateIso: todayWibIso,
  });

  // Dataset untuk tahun berjalan WIB (dipakai kartu "Hari Ini" & "Minggu Ini" jika user sedang melihat tahun lain)
  const todayDataset =
    todayYmd.y === year
      ? dataset
      : computePmDataset({
          assets: activeAssets,
          plans,
          histories,
          revisions,
          year: todayYmd.y,
          refDateIso: todayWibIso,
        });

  // Pre-compute grup PM & lokasi display untuk setiap aset aktif sekali saja
  const assetGroupMap = new Map<string, AssetLokasi>();
  for (const a of activeAssets) {
    assetGroupMap.set(a.id, resolveAssetPmGroup(a, buildings, rooms, areas));
  }

  // 2. Terapkan filter berjenjang 3-level ketat (AND): Grup PM -> Gedung -> Ruangan
  const scopedAssets = activeAssets.filter((a) => {
    if (groupFilter !== 'all' && assetGroupMap.get(a.id) !== groupFilter) {
      return false;
    }
    if (
      buildingFilterId !== 'all' &&
      !doesAssetBelongToBuilding(a, buildingFilterId, buildings, rooms, areas)
    ) {
      return false;
    }
    if (
      roomFilterId !== 'all' &&
      !doesAssetBelongToRoom(a, roomFilterId, buildings, rooms, areas)
    ) {
      return false;
    }
    return true;
  });

  // 3. Bangun matriks bulanan untuk scope aktif (100% sama dengan Jadwal Bulanan PM)
  const matrix = buildMonthlyPmMatrix({
    dataset,
    categoryAssets: scopedAssets,
    year,
    month,
    displayMode: 'lengkap',
  });

  // Matriks penuh untuk semua 4 grup utama (menghormati filter Gedung & Ruangan jika dipilih)
  const allGroupsMatrixAssets = activeAssets.filter((a) => {
    if (
      buildingFilterId !== 'all' &&
      !doesAssetBelongToBuilding(a, buildingFilterId, buildings, rooms, areas)
    ) {
      return false;
    }
    if (
      roomFilterId !== 'all' &&
      !doesAssetBelongToRoom(a, roomFilterId, buildings, rooms, areas)
    ) {
      return false;
    }
    return true;
  });

  const allGroupsMatrix =
    groupFilter === 'all'
      ? matrix
      : buildMonthlyPmMatrix({
          dataset,
          categoryAssets: allGroupsMatrixAssets,
          year,
          month,
          displayMode: 'lengkap',
        });

  // 4. Hitung KPI Utama & Frekuensi dari `matrix.rows`
  let scheduledMachines = 0;
  let completedMachines = 0;
  let totalPlanTargets = 0;
  let completedTargets = 0;
  let overdueTargets = 0;
  let overdueMachinesCount = 0;

  const freqMap = new Map<
    PmCanonicalFrequency,
    { planned: number; done: number; overdue: number }
  >();
  for (const f of PM_FREQUENCIES) {
    freqMap.set(f.value, { planned: 0, done: 0, overdue: 0 });
  }

  const buildingAcc = new Map<string, PmDashboardBuildingStat>();
  const roomAcc = new Map<string, PmDashboardRoomStat>();

  for (const row of matrix.rows) {
    if (row.monthPlanTargetsCount > 0) {
      scheduledMachines += 1;
      if (row.allTargetsDone) completedMachines += 1;
    }
    totalPlanTargets += row.monthPlanTargetsCount;
    completedTargets += row.monthPlannedCompletedCount;
    overdueTargets += row.monthOverdueCount;
    if (row.monthOverdueCount > 0) overdueMachinesCount += 1;

    for (const fp of row.frequencyProgress) {
      const bucket = freqMap.get(fp.frekuensi) || { planned: 0, done: 0, overdue: 0 };
      bucket.planned += fp.planned;
      bucket.done += fp.done;
      bucket.overdue += fp.overdue;
      freqMap.set(fp.frekuensi, bucket);
    }

    const loc = resolveAssetLocationDisplay(row.asset, buildings, rooms, areas);

    // Akumulasi Per Gedung
    const bKey = loc.buildingId || '__NO_BUILDING__';
    const bItem = buildingAcc.get(bKey) || {
      buildingId: loc.buildingId || '__NO_BUILDING__',
      buildingName: loc.buildingName || 'Belum Ada Gedung',
      buildingShortCode: loc.buildingShortCode || '—',
      sortOrder: loc.buildingId ? loc.buildingSortOrder : 99999,
      machineCount: 0,
      planned: 0,
      done: 0,
      overdue: 0,
      pending: 0,
      pct: 0,
    };
    bItem.machineCount += 1;
    bItem.planned += row.monthPlanTargetsCount;
    bItem.done += row.monthPlannedCompletedCount;
    bItem.overdue += row.monthOverdueCount;
    buildingAcc.set(bKey, bItem);

    // Akumulasi Per Ruangan
    const rKey = loc.roomGroupKey;
    const rItem = roomAcc.get(rKey) || {
      roomKey: rKey,
      roomId: loc.roomId,
      buildingId: loc.buildingId,
      buildingName: loc.buildingName || 'Belum Ada Gedung',
      buildingShortCode: loc.buildingShortCode || '—',
      buildingSortOrder: loc.buildingSortOrder,
      roomCode: loc.roomCode,
      roomName: loc.roomName,
      title: loc.roomGroupTitle,
      hasValidRoom: loc.hasValidRoom,
      machineCount: 0,
      planned: 0,
      done: 0,
      overdue: 0,
      pending: 0,
      pct: 0,
    };
    rItem.machineCount += 1;
    rItem.planned += row.monthPlanTargetsCount;
    rItem.done += row.monthPlannedCompletedCount;
    rItem.overdue += row.monthOverdueCount;
    roomAcc.set(rKey, rItem);
  }

  const uncompletedTargets = Math.max(0, totalPlanTargets - completedTargets);
  const pendingTargets = Math.max(0, totalPlanTargets - completedTargets - overdueTargets);

  // 5. Hitung History PM secara UTUH (meskipun Plan PM lama sudah soft-delete / dinonaktifkan)
  const resolveHistoryAsset = buildHistoryAssetIndex(assets, plans);
  const targetYm = `${year}-${String(month).padStart(2, '0')}`;
  const validNonDraftHistories = histories.filter((h) => h.status !== 'DRAFT');

  const historyMatchesScope = (
    h: PmHistoryRecord,
    overrideGroup: PmDashboardGroupFilter = groupFilter
  ): boolean => {
    const matchedAsset = resolveHistoryAsset(h);
    const pmGroup = matchedAsset
      ? resolveAssetPmGroup(matchedAsset, buildings, rooms, areas)
      : resolveAssetPmGroup({ lokasi: h.lokasi }, buildings, rooms, areas);

    if (overrideGroup !== 'all' && pmGroup !== overrideGroup) {
      return false;
    }
    if (buildingFilterId !== 'all') {
      const target = matchedAsset || { lokasi: pmGroup };
      if (!doesAssetBelongToBuilding(target, buildingFilterId, buildings, rooms, areas)) {
        return false;
      }
    }
    if (roomFilterId !== 'all') {
      const target = matchedAsset || { lokasi: pmGroup };
      if (!doesAssetBelongToRoom(target, roomFilterId, buildings, rooms, areas)) {
        return false;
      }
    }
    return true;
  };

  let totalHistoryExecutions = 0;
  let historyOkCount = 0;
  let historyNgCount = 0;
  const historyCountByGroup: Record<AssetLokasi, number> = {
    'Mesin LBI 1': 0,
    'Mesin LBI 2': 0,
    'Fac & Utl LBI 1': 0,
    'Fac & Utl LBI 2': 0,
  };
  // Track extra daily history counts for histories whose asset isn't in scoped activeAssets (or deleted plan)
  const dailyHistoryTotal = Array.from({ length: matrix.daysInMonth }, () => 0);

  for (const h of validNonDraftHistories) {
    const hYm = String(h.tanggal || '').slice(0, 7);
    if (hYm !== targetYm) continue;

    if (historyMatchesScope(h, 'all')) {
      const matchedAsset = resolveHistoryAsset(h);
      const pmGroup = matchedAsset
        ? resolveAssetPmGroup(matchedAsset, buildings, rooms, areas)
        : resolveAssetPmGroup({ lokasi: h.lokasi }, buildings, rooms, areas);
      historyCountByGroup[pmGroup] = (historyCountByGroup[pmGroup] || 0) + 1;
    }

    if (!historyMatchesScope(h)) continue;
    totalHistoryExecutions += 1;
    const isNg = (h.hasil || '').toUpperCase().includes('NG') || (h.hasil || '').toLowerCase().includes('abnormal');
    if (isNg) historyNgCount += 1;
    else historyOkCount += 1;

    const hDn = parseIsoToDn(h.tanggal);
    if (hDn !== null) {
      const d = fromDn(hDn).d;
      if (d >= 1 && d <= matrix.daysInMonth) {
        dailyHistoryTotal[d - 1] += 1;
      }
    }
  }

  const achievementPct =
    totalPlanTargets > 0
      ? Math.min(100, (completedTargets / totalPlanTargets) * 100)
      : totalHistoryExecutions > 0
        ? 100
        : 0;

  // 6. Hitung Jadwal Hari Ini & Pending Minggu Ini (selalu sinkron dengan WIB hari ini)
  let todayTotalTargets = 0;
  let todayPendingTargets = 0;
  const todayMachineSet = new Set<string>();
  let thisWeekTotalTargets = 0;
  let thisWeekPendingTargets = 0;
  const thisWeekMachineSet = new Set<string>();

  for (const a of scopedAssets) {
    const annualRows = todayDataset.generatedRowsByAssetId.get(a.id) || [];
    for (const pr of annualRows) {
      if (!pr.isMonitored) continue;
      if (pr.finalDateDn === todayDn) {
        todayTotalTargets += 1;
        if (!pr.isDone) todayPendingTargets += 1;
        todayMachineSet.add(a.id);
      }
      if (pr.finalDateDn >= weekStartDn && pr.finalDateDn <= weekEndDn) {
        thisWeekTotalTargets += 1;
        if (!pr.isDone) {
          thisWeekPendingTargets += 1;
          thisWeekMachineSet.add(a.id);
        }
      }
    }
  }

  // 7. Breakdown tepat 4 Grup Utama (ZERO Ruang Kompresor)
  const groupAccMap = new Map<AssetLokasi, PmDashboardGroupStat>();
  for (const g of PM_CANONICAL_GROUPS) {
    groupAccMap.set(g.id, {
      id: g.id,
      label: g.label,
      groupKind: g.group,
      machineCount: 0,
      scheduledMachines: 0,
      completedMachines: 0,
      planned: 0,
      done: 0,
      overdue: 0,
      pending: 0,
      historyCount: historyCountByGroup[g.id] || 0,
      pct: 0,
    });
  }
  for (const row of allGroupsMatrix.rows) {
    const gId = assetGroupMap.get(row.asset.id) || 'Mesin LBI 1';
    const stat = groupAccMap.get(gId);
    if (!stat) continue;
    stat.machineCount += 1;
    if (row.monthPlanTargetsCount > 0) {
      stat.scheduledMachines += 1;
      if (row.allTargetsDone) stat.completedMachines += 1;
    }
    stat.planned += row.monthPlanTargetsCount;
    stat.done += row.monthPlannedCompletedCount;
    stat.overdue += row.monthOverdueCount;
  }
  const groupBreakdown = PM_CANONICAL_GROUPS.map((g) => {
    const s = groupAccMap.get(g.id)!;
    s.pending = Math.max(0, s.planned - s.done - s.overdue);
    s.pct = s.planned > 0 ? Math.min(100, Math.round((s.done / s.planned) * 100)) : s.historyCount > 0 ? 100 : 0;
    return s;
  });

  // Finalize Building & Room breakdowns
  const buildingBreakdown = Array.from(buildingAcc.values())
    .map((b) => ({
      ...b,
      pending: Math.max(0, b.planned - b.done - b.overdue),
      pct: b.planned > 0 ? Math.min(100, Math.round((b.done / b.planned) * 100)) : 0,
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.buildingName.localeCompare(b.buildingName, 'id'));

  const roomBreakdown = Array.from(roomAcc.values())
    .map((r) => ({
      ...r,
      pending: Math.max(0, r.planned - r.done - r.overdue),
      pct: r.planned > 0 ? Math.min(100, Math.round((r.done / r.planned) * 100)) : 0,
    }))
    .sort((a, b) => {
      if (a.hasValidRoom !== b.hasValidRoom) return a.hasValidRoom ? -1 : 1;
      if (a.buildingSortOrder !== b.buildingSortOrder) {
        return a.buildingSortOrder - b.buildingSortOrder;
      }
      return compareRoomCodesNatural(
        { room_code: a.roomCode, room_name: a.roomName },
        { room_code: b.roomCode, room_name: b.roomName }
      );
    });

  // Finalize Frequency Breakdown (mencakup seluruh 9 frekuensi terpusat termasuk 2 Bulanan)
  const frequencyBreakdown: PmDashboardFrequencyStat[] = PM_FREQUENCIES.map((meta) => {
    const f = freqMap.get(meta.value) || { planned: 0, done: 0, overdue: 0 };
    return {
      frekuensi: meta.value,
      label: meta.label,
      shortCode: meta.shortCode,
      planned: f.planned,
      done: f.done,
      overdue: f.overdue,
      pending: Math.max(0, f.planned - f.done - f.overdue),
      pct: f.planned > 0 ? Math.min(100, Math.round((f.done / f.planned) * 100)) : 0,
    };
  });

  // 8. Daily Workload Chart (Plan P vs Done D per hari dalam bulan terpilih)
  const activePlanDays = matrix.dailyTotalPlan.filter((v) => v > 0);
  const avgDaily =
    activePlanDays.length > 0 ? matrix.grandTotalPlan / activePlanDays.length : 0;
  const denseThreshold = Math.max(4, Math.ceil(avgDaily * 1.25));
  const overloadThreshold = Math.max(denseThreshold + 2, Math.ceil(avgDaily * 1.75));

  const dailyOverdueCounts = Array.from({ length: matrix.daysInMonth }, () => 0);
  for (const row of matrix.rows) {
    for (let d = 1; d <= matrix.daysInMonth; d++) {
      const c = row.cells[d];
      if (c && c.overdueCount > 0) dailyOverdueCounts[d - 1] += 1;
    }
  }

  const dailyWorkload: PmDashboardDailyWorkloadItem[] = matrix.days.map((d, idx) => {
    const planCount = matrix.dailyTotalPlan[idx] ?? 0;
    const doneCount = Math.max(matrix.dailyTotalDone[idx] ?? 0, dailyHistoryTotal[idx] ?? 0);
    const overdueCount = dailyOverdueCounts[idx] ?? 0;
    const tone: PmWorkloadTone =
      planCount <= 0
        ? 'empty'
        : planCount >= overloadThreshold
          ? 'overload'
          : planCount >= denseThreshold
            ? 'dense'
            : 'normal';
    return {
      day: d.day,
      iso: d.iso,
      dayInitial: d.initial,
      dayName: d.dayName,
      isWeekend: d.isWeekend,
      isToday: d.iso === todayWibIso,
      planCount,
      doneCount,
      overdueCount,
      tone,
    };
  });

  // 9. Tren 6 Bulan (berakhir pada bulan & tahun terpilih, tetap utuh meski Plan soft-delete)
  const sixMonthTrend: PmDashboardTrendMonthItem[] = [];
  for (let offset = 5; offset >= 0; offset -= 1) {
    const dt = new Date(Date.UTC(year, month - 1 - offset, 1));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const ymKey = `${y}-${String(m).padStart(2, '0')}`;
    let total = 0;
    let ng = 0;
    let quickModeCount = 0;
    for (const h of validNonDraftHistories) {
      if (String(h.tanggal || '').slice(0, 7) !== ymKey) continue;
      if (!historyMatchesScope(h)) continue;
      total += 1;
      const isNg =
        (h.hasil || '').toUpperCase().includes('NG') ||
        (h.hasil || '').toLowerCase().includes('abnormal');
      if (isNg) ng += 1;
      if (h.is_quick_mode) quickModeCount += 1;
    }
    sixMonthTrend.push({
      key: ymKey,
      year: y,
      month: m,
      label: formatMonthYearId(ymKey),
      total,
      ok: total - ng,
      ng,
      quickModeCount,
    });
  }

  // 10. Kualitas Data (Khusus Admin/Super Admin) pada scope aktif
  let incompleteLocationCount = 0;
  let withoutPmPlanCount = 0;
  for (const a of scopedAssets) {
    if (isAssetLocationIncomplete(a, buildings, rooms)) {
      incompleteLocationCount += 1;
    }
    if (a.ikut_pm !== false) {
      const activeAssetPlans = dataset.plansByAssetId.get(a.id) || [];
      if (activeAssetPlans.length === 0) {
        withoutPmPlanCount += 1;
      }
    }
  }

  return {
    year,
    month,
    monthLabel: matrix.monthLabel,
    dataset,
    matrix,
    totalMachines: scopedAssets.length,
    scheduledMachines,
    completedMachines,
    totalPlanTargets,
    completedTargets,
    overdueTargets,
    pendingTargets,
    uncompletedTargets,
    overdueMachinesCount,
    achievementPct,
    totalHistoryExecutions,
    historyOkCount,
    historyNgCount,
    todayTotalTargets,
    todayPendingTargets,
    todayMachinesCount: todayMachineSet.size,
    thisWeekTotalTargets,
    thisWeekPendingTargets,
    thisWeekMachinesCount: thisWeekMachineSet.size,
    groupBreakdown,
    buildingBreakdown,
    roomBreakdown,
    frequencyBreakdown,
    dailyWorkload,
    workloadThresholds: {
      avgDaily,
      denseThreshold,
      overloadThreshold,
    },
    sixMonthTrend,
    dataQuality: {
      incompleteLocationCount,
      withoutPmPlanCount,
    },
  };
}

/**
 * Helper kecil untuk memastikan frekuensi history/plan selalu konsisten.
 */
export function normalizeDashboardFrequency(
  frekuensi: string,
  catatan?: string | null
): PmCanonicalFrequency {
  return normalizePmFrequency(frekuensi, catatan);
}

export function getPmGroupLabelSafe(groupId: PmDashboardGroupFilter): string {
  if (groupId === 'all') return 'Semua Grup PM';
  return formatPmGroupDisplayLabel(groupId);
}
