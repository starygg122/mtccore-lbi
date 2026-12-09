import { useMemo } from 'react';
import { useMasterAssetsWithSpecs, type MasterAssetFull } from './useMasterDatabaseQueries';
import {
  usePmHistories,
  usePmHistoriesByYear,
  usePmPlans,
  usePmScheduleRevisions,
  type PmHistoryRecord,
} from './useMaintenanceQueries';
import { useServerTime } from './useServerTime';
import { useShiftSessionStore } from '../store/useShiftSessionStore';
import {
  computePmDataset,
  dnToIso,
  parseIsoToDn,
  type GeneratedPmPlanRow,
} from '../utils/pmScheduleEngine';

export interface ActiveShiftPmAlertItem {
  planRow: GeneratedPmPlanRow;
  asset: MasterAssetFull;
  roomDisplay: string;
  areaDisplay: string;
  /** 0 = Hari Ini (Today), 1 = H-1 (Overdue 1 hari), 2 = H-2 (Overdue 2 hari) */
  daysLate: number;
  isToday: boolean;
}

export interface ActiveShiftPmAlertsResult {
  count: number;
  todayCount: number;
  overdueH2Count: number;
  todayIso: string;
  h2StartIso: string;
  items: ActiveShiftPmAlertItem[];
  isLoading: boolean;
}

/**
 * Menghitung jumlah & daftar jadwal PM yang belum dikerjakan (Pending / Overdue)
 * khusus untuk rentang waktu Hari Ini (Today) hingga 2 hari sebelumnya (H-2).
 * Digunakan untuk badge notifikasi header shift (`PM [N]`), Sidebar, & redirect Outstanding PM.
 */
export function useActiveShiftPmAlerts(enabled = true): ActiveShiftPmAlertsResult {
  const { wibDate } = useServerTime(60_000);
  const operationalDate = useShiftSessionStore((s) => s.operationalDate);
  const todayIso = operationalDate || wibDate || '2026-12-09';
  const currentYear = Number(todayIso.slice(0, 4)) || 2026;

  const { data: assets = [], isLoading: loadingAssets } = useMasterAssetsWithSpecs();
  const { data: plans = [], isLoading: loadingPlans } = usePmPlans();
  const { data: yearHistories = [], isLoading: loadingYearHist } =
    usePmHistoriesByYear(currentYear);
  const { data: fallbackHistories = [] } = usePmHistories();
  const { data: revisions = [] } = usePmScheduleRevisions();

  return useMemo(() => {
    const todayDn = parseIsoToDn(todayIso) ?? 0;
    const h2StartDn = todayDn - 2;
    const h2StartIso = dnToIso(h2StartDn);

    if (!enabled || assets.length === 0 || plans.length === 0) {
      return {
        count: 0,
        todayCount: 0,
        overdueH2Count: 0,
        todayIso,
        h2StartIso,
        items: [],
        isLoading: loadingAssets || loadingPlans || loadingYearHist,
      };
    }

    const histMap = new Map<string, PmHistoryRecord>();
    for (const h of fallbackHistories) histMap.set(h.id, h);
    for (const h of yearHistories) histMap.set(h.id, h);

    const dataset = computePmDataset({
      assets,
      plans,
      histories: Array.from(histMap.values()),
      revisions,
      year: currentYear,
      refDateIso: todayIso,
    });

    // Tangani batas pergantian tahun (mis. 1–2 Januari -> H-2 jatuh di akhir Desember tahun sebelumnya)
    const startYear = Number(h2StartIso.slice(0, 4)) || currentYear;
    const prevYearDataset =
      startYear < currentYear
        ? computePmDataset({
            assets,
            plans,
            histories: Array.from(histMap.values()),
            revisions,
            year: currentYear - 1,
            refDateIso: todayIso,
          })
        : null;

    const assetById = new Map(assets.map((a) => [a.id, a]));
    const items: ActiveShiftPmAlertItem[] = [];
    let todayCount = 0;
    let overdueH2Count = 0;

    const collectFromDataset = (ds: ReturnType<typeof computePmDataset>) => {
      for (const [assetId, rows] of ds.generatedRowsByAssetId.entries()) {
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
          if (r.finalDateDn >= h2StartDn && r.finalDateDn <= todayDn) {
            const daysLate = Math.max(0, todayDn - r.finalDateDn);
            const isToday = r.finalDateDn === todayDn;
            if (isToday) todayCount += 1;
            else overdueH2Count += 1;
            items.push({
              planRow: r,
              asset,
              roomDisplay,
              areaDisplay,
              daysLate,
              isToday,
            });
          }
        }
      }
    };

    collectFromDataset(dataset);
    if (prevYearDataset) collectFromDataset(prevYearDataset);

    items.sort(
      (a, b) =>
        b.daysLate - a.daysLate ||
        a.asset.lokasi.localeCompare(b.asset.lokasi, 'id') ||
        a.asset.asset_name.localeCompare(b.asset.asset_name, 'id')
    );

    return {
      count: items.length,
      todayCount,
      overdueH2Count,
      todayIso,
      h2StartIso,
      items,
      isLoading: loadingAssets || loadingPlans || loadingYearHist,
    };
  }, [
    enabled,
    assets,
    plans,
    yearHistories,
    fallbackHistories,
    revisions,
    currentYear,
    todayIso,
    loadingAssets,
    loadingPlans,
    loadingYearHist,
  ]);
}
