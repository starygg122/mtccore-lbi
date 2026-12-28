import React, { startTransition, useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { shiftNumberToCode, useShiftSessionStore } from '../../store/useShiftSessionStore';
import { isAdminOrSuper, isOperationalRole } from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { usePersistedTabSection } from '../../hooks/usePersistedTabSection';
import {
  useMasterAssetsWithSpecs,
  type AssetLokasi,
} from '../../hooks/useMasterDatabaseQueries';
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
  deriveAssetGedungAreaFromBuilding,
  doesAssetBelongToBuilding,
  doesAssetBelongToRoom,
  doesBuildingBelongToPmGroup,
  doesRoomBelongToBuilding,
  filterAndSortRoomsByBuilding,
  formatPmGroupDisplayLabel,
  resolveAssetBuildingId,
  resolveAssetPmGroup,
} from '../../lib/roomCascading';
import { buildAssetOption } from '../../lib/selectOptionBuilders';
import { useServerTime } from '../../hooks/useServerTime';
import { formatDateIdStandard } from '../../lib/dateFormat';
import {
  formatPmHistoryTechnicians,
  usePmChecklistTemplates,
  usePmHistories,
  usePmHistoriesByYear,
  usePmPlans,
  usePmScheduleRevisions,
  useSavePmRevision,
  type PmFrequency,
  type PmHistoryRecord,
} from '../../hooks/useMaintenanceQueries';
import { useActiveShiftPmAlerts } from '../../hooks/useActiveShiftPmAlerts';
import { usePmQrMonitors } from '../../hooks/usePmQrQueries';
import { getFrequencyRank } from '../../utils/pmNaturalSort';
import {
  PM_FREQUENCY_LIST,
  normalizePmFrequency,
} from '../../constants/pmFrequencies';
import { PmFrequencyBadge } from '../../components/maintenance/PmFrequencyBadge';
import { SecondarySidebar, SecBarItem } from '../../components/layout/SecondarySidebar';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { InstantSearchInput } from '../../components/ui/InstantSearchInput';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { AnnouncementsBanner } from '../../components/maintenance/AnnouncementsBanner';
import { PrintHeader, triggerAutoLightPrint } from '../../components/ui/PrintHeader';
import { PmMonthlyScheduleView } from './PmMonthlyScheduleView';
import {
  PmOutstandingView,
  type OutstandingDurationFilter,
} from './PmOutstandingView';
import { PmMasterSettingsView } from './PmMasterSettingsView';
import { PmQrMonitoringView } from './PmQrMonitoringView';
import { PmExecutionReportModal } from './PmExecutionReportModal';
import {
  PmHistoryDeleteConfirmModal,
  PmHistoryEditModal,
} from './PmHistoryAdminModals';
import {
  buildPmReportPayloadFromHistory,
  formatPmEditedAuditLine,
} from '../../utils/pmExecutionReportPdf';

interface Props {
  parentTab: WorkspaceTab;
}

type PmSecView =
  | 'monthly_schedule'
  | 'outstanding'
  | 'qr_monitoring'
  | 'history'
  | 'revision'
  | 'master_settings';

const FREQUENCIES: readonly PmFrequency[] = PM_FREQUENCY_LIST;

export const PreventivePmModule: React.FC<Props> = ({ parentTab }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const openTab = useTabStore((s) => s.openTab);
  const setPendingAssetCardId = useTabStore((s) => s.setPendingAssetCardId);
  const pendingPmNavigation = useTabStore((s) => s.pendingPmNavigation);
  const setPendingPmNavigation = useTabStore((s) => s.setPendingPmNavigation);

  const sessionShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const sessionOpDate = useShiftSessionStore((s) => s.operationalDate);

  const canOperate = isOperationalRole(currentUser?.role);
  const canManage = isAdminOrSuper(currentUser?.role);
  const [secView, setSecView] = usePersistedTabSection<PmSecView>(
    parentTab.id,
    'monthly_schedule',
    ['monthly_schedule', 'outstanding', 'qr_monitoring', 'history', 'revision', 'master_settings'] as const
  );
  const pmPerm = useModulePermission('pm_schedule', secView);
  const { wibDate } = useServerTime(60_000);
  const todayIso = sessionOpDate || wibDate || '2026-12-09';
  const currentYear = Number(todayIso.slice(0, 4)) || 2026;
  const currentMonth = Number(todayIso.slice(5, 7)) || 12;
  const currentPeriod = todayIso.slice(0, 7);

  const { data: plans = [] } = usePmPlans();
  const { data: histories = [], isLoading: loadingHistories } = usePmHistories();
  const { data: yearHistories = [] } = usePmHistoriesByYear(currentYear);
  const { data: templates = [] } = usePmChecklistTemplates();
  const { data: revisions = [] } = usePmScheduleRevisions();
  const { data: qrMonitors = [] } = usePmQrMonitors();
  const { data: masterAssetsFull = [], isLoading: loadingMasterAssets } =
    useMasterAssetsWithSpecs();
  const { data: buildings = [] } = useMasterBuildings();
  const { data: allRooms = [] } = useMasterRooms();
  const { data: areas = [] } = useMasterAreas();
  const activeBuildings = useMemo(
    () => buildings.filter((b) => b.is_active !== false),
    [buildings]
  );
  const shiftPmAlerts = useActiveShiftPmAlerts(true);

  const saveRevision = useSavePmRevision();

  const [secCollapsed, setSecCollapsed] = useState(false);
  const [scheduleFocusHidden, setScheduleFocusHidden] = useState(false);
  const [monthlyReorderDirty, setMonthlyReorderDirty] = useState(false);
  const [outstandingFilter, setOutstandingFilter] =
    useState<OutstandingDurationFilter>('today');
  const [visitedViews, setVisitedViews] = useState<Record<PmSecView, boolean>>(() => ({
    monthly_schedule: secView === 'monthly_schedule',
    outstanding: secView === 'outstanding',
    qr_monitoring: secView === 'qr_monitoring',
    history: secView === 'history',
    revision: secView === 'revision',
    master_settings: secView === 'master_settings',
  }));

  const handleSelectSecView = useCallback(
    (next: PmSecView) => {
      setVisitedViews((prev) => (prev[next] ? prev : { ...prev, [next]: true }));
      startTransition(() => {
        setSecView(next);
      });
    },
    [setSecView]
  );

  if (!visitedViews[secView]) {
    setVisitedViews((prev) => ({ ...prev, [secView]: true }));
  }
  const [lastHandledNavNonce, setLastHandledNavNonce] = useState<number>(0);
  const [externalScheduleNav, setExternalScheduleNav] = useState<{
    year?: number;
    month?: number;
    groupId?: string;
    buildingId?: string;
    roomId?: string;
    quickFilter?: 'all' | 'pending' | 'overdue' | 'today' | 'this_week';
    nonce: number;
  } | null>(null);
  const [externalOutstandingNav, setExternalOutstandingNav] = useState<{
    groupId?: string;
    buildingId?: string;
    roomId?: string;
    nonce: number;
  } | null>(null);
  const [externalChecklistFocus, setExternalChecklistFocus] = useState<{
    assetId: string | null;
    machineName: string;
    lokasi: string;
    frekuensi: string;
    nonce: number;
  } | null>(null);

  // Revision Form (SSOT: simpan asset_id + plan_id bersama nama & lokasi)
  const [revAssetId, setRevAssetId] = useState<string>('');
  const [revMesin, setRevMesin] = useState('');
  const [revBuildingId, setRevBuildingId] = useState<string>('');
  const [revLokasi, setRevLokasi] = useState('Mesin LBI 1');
  const [revFreq, setRevFreq] = useState<PmFrequency>('Bulanan');
  const [revTglJendela, setRevTglJendela] = useState(() => todayIso);
  const [revTglBaru, setRevTglBaru] = useState(() => todayIso);
  const [revAlasan, setRevAlasan] = useState('');
  const [revModalOpen, setRevModalOpen] = useState(false);
  const [reportHistory, setReportHistory] = useState<PmHistoryRecord | null>(null);
  const [editTargetHistory, setEditTargetHistory] = useState<PmHistoryRecord | null>(null);
  const [deleteTargetHistory, setDeleteTargetHistory] = useState<PmHistoryRecord | null>(null);

  // Filter berjenjang 4-level (AND) untuk History PM
  const [histGroupFilter, setHistGroupFilter] = useState<'all' | AssetLokasi>('all');
  const [histBuildingFilter, setHistBuildingFilter] = useState<string>('all');
  const [histRoomFilter, setHistRoomFilter] = useState<string>('all');
  const [histSearch, setHistSearch] = useState<string>('');

  const histRelevantBuildings = useMemo(
    () =>
      histGroupFilter === 'all'
        ? activeBuildings
        : activeBuildings.filter((b) => doesBuildingBelongToPmGroup(b, histGroupFilter)),
    [activeBuildings, histGroupFilter]
  );

  const effectiveHistBuildingFilter = useMemo(() => {
    if (histBuildingFilter === 'all') return 'all';
    if (buildings.length > 0 && !histRelevantBuildings.some((b) => b.id === histBuildingFilter)) {
      return 'all';
    }
    return histBuildingFilter;
  }, [histBuildingFilter, buildings.length, histRelevantBuildings]);

  const histRoomOptions = useMemo(() => {
    if (effectiveHistBuildingFilter === 'all') return [];
    return filterAndSortRoomsByBuilding(allRooms, {
      buildingId: effectiveHistBuildingFilter,
    }).map((r) => ({
      id: r.id,
      label: `${normalizeRoomCodeNoDash(r.room_code)} — ${r.room_name}`,
    }));
  }, [allRooms, effectiveHistBuildingFilter]);

  const effectiveHistRoomFilter = useMemo(() => {
    if (effectiveHistBuildingFilter === 'all' || histRoomFilter === 'all') return 'all';
    if (allRooms.length > 0 && !histRoomOptions.some((r) => r.id === histRoomFilter)) {
      return 'all';
    }
    return histRoomFilter;
  }, [effectiveHistBuildingFilter, histRoomFilter, allRooms.length, histRoomOptions]);

  const assetByIdMap = useMemo(() => {
    const map = new Map<string, (typeof masterAssetsFull)[number]>();
    for (const a of masterAssetsFull) map.set(a.id, a);
    return map;
  }, [masterAssetsFull]);

  const resolveHistoryDisplay = useCallback(
    (h: PmHistoryRecord) => {
      const liveAsset = h.asset_id ? assetByIdMap.get(h.asset_id) : undefined;
      const pmGroup = liveAsset
        ? resolveAssetPmGroup(liveAsset, buildings, allRooms, areas)
        : resolveAssetPmGroup({ lokasi: h.lokasi }, buildings, allRooms, areas);
      return {
        mesin: liveAsset?.asset_name || h.mesin,
        lokasi: formatPmGroupDisplayLabel(pmGroup),
        pmGroup,
        liveAsset,
      };
    },
    [assetByIdMap, buildings, allRooms, areas]
  );

  const histGroupCounts = useMemo(() => {
    const counts: Record<string, number> = {
      all: histories.length,
      'Mesin LBI 1': 0,
      'Mesin LBI 2': 0,
      'Fac & Utl LBI 1': 0,
      'Fac & Utl LBI 2': 0,
    };
    for (const h of histories) {
      const d = resolveHistoryDisplay(h);
      counts[d.pmGroup] = (counts[d.pmGroup] || 0) + 1;
    }
    return counts;
  }, [histories, resolveHistoryDisplay]);

  const filteredHistories = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return histories.filter((h) => {
      const d = resolveHistoryDisplay(h);
      if (histGroupFilter !== 'all' && d.pmGroup !== histGroupFilter) {
        return false;
      }
      if (effectiveHistBuildingFilter !== 'all') {
        const target = d.liveAsset || { lokasi: d.pmGroup };
        if (!doesAssetBelongToBuilding(target, effectiveHistBuildingFilter, buildings, allRooms, areas)) {
          return false;
        }
      }
      if (effectiveHistRoomFilter !== 'all') {
        const target = d.liveAsset || { lokasi: d.pmGroup };
        if (!doesAssetBelongToRoom(target, effectiveHistRoomFilter, buildings, allRooms, areas)) {
          return false;
        }
      }
      if (!q) return true;
      return (
        d.mesin.toLowerCase().includes(q) ||
        (d.liveAsset?.asset_code || '').toLowerCase().includes(q) ||
        (d.liveAsset?.room_code || '').toLowerCase().includes(q) ||
        (d.liveAsset?.master_rooms?.room_name || '').toLowerCase().includes(q) ||
        d.lokasi.toLowerCase().includes(q) ||
        h.history_code.toLowerCase().includes(q) ||
        formatPmHistoryTechnicians(h, '').toLowerCase().includes(q)
      );
    });
  }, [
    histories,
    resolveHistoryDisplay,
    histGroupFilter,
    effectiveHistBuildingFilter,
    effectiveHistRoomFilter,
    buildings,
    allRooms,
    areas,
    histSearch,
  ]);

  // Tangani redirect dari notifikasi PM Shift maupun Drill-Down Dashboard PM
  if (pendingPmNavigation && pendingPmNavigation.nonce !== lastHandledNavNonce) {
    setLastHandledNavNonce(pendingPmNavigation.nonce);
    setScheduleFocusHidden(false);
    setSecView(pendingPmNavigation.view);
    if (pendingPmNavigation.outstandingFilter) {
      setOutstandingFilter(pendingPmNavigation.outstandingFilter);
    }
    if (pendingPmNavigation.view === 'monthly_schedule') {
      setExternalScheduleNav({
        year: pendingPmNavigation.year,
        month: pendingPmNavigation.month,
        groupId: pendingPmNavigation.groupId,
        buildingId: pendingPmNavigation.buildingId,
        roomId: pendingPmNavigation.roomId,
        quickFilter: pendingPmNavigation.scheduleQuickFilter,
        nonce: pendingPmNavigation.nonce,
      });
    } else if (pendingPmNavigation.view === 'outstanding') {
      setExternalOutstandingNav({
        groupId: pendingPmNavigation.groupId,
        buildingId: pendingPmNavigation.buildingId,
        roomId: pendingPmNavigation.roomId,
        nonce: pendingPmNavigation.nonce,
      });
    }
  }

  useEffect(() => {
    if (pendingPmNavigation && pendingPmNavigation.nonce === lastHandledNavNonce) {
      setPendingPmNavigation(null);
    }
  }, [pendingPmNavigation, lastHandledNavNonce, setPendingPmNavigation]);

  useEffect(() => {
    setTabDirty(parentTab.id, monthlyReorderDirty);
  }, [monthlyReorderDirty, parentTab.id, setTabDirty]);

  // Merge histories untuk Outstanding & Master Settings
  const mergedHistories = useMemo(() => {
    const map = new Map<string, PmHistoryRecord>();
    for (const h of histories) map.set(h.id, h);
    for (const h of yearHistories) map.set(h.id, h);
    return Array.from(map.values());
  }, [histories, yearHistories]);

  const pendingRevisions = useMemo(
    () => revisions.filter((r) => r.status_manual === 'Menunggu Persetujuan').length,
    [revisions]
  );

  const activeAssetsCount = useMemo(
    () => masterAssetsFull.filter((a) => a.status !== 'Disposed').length,
    [masterAssetsFull]
  );

  // Navigasi Sec-bar PM yang ringkas: Daftar Plan & QR A4 dipindahkan ke Master & Pengaturan PM,
  // dan Checklist Lapangan dibuka melalui New Tab Browser independen.
  const secItems: SecBarItem[] = useMemo(
    () =>
      pmPerm.filterSecItems([
        {
          id: 'monthly_schedule',
          label: 'Jadwal Bulanan',
          icon: 'calendar-check',
          badge: activeAssetsCount,
          badgeTone: 'gold',
        },
        {
          id: 'outstanding',
          label: 'Outstanding PM',
          icon: 'triangle-warning',
          badge: shiftPmAlerts.count,
          badgeTone: shiftPmAlerts.count > 0 ? 'kritis' : 'normal',
        },
        {
          id: 'qr_monitoring',
          label: 'QR Monitoring',
          icon: 'qrcode',
          badge: qrMonitors.length,
          badgeTone: qrMonitors.length > 0 ? 'gold' : 'neutral',
        },
        {
          id: 'revision',
          label: 'Revisi Jadwal',
          icon: 'edit',
          badge: pendingRevisions > 0 ? pendingRevisions : revisions.length,
          badgeTone: pendingRevisions > 0 ? 'waspada' : 'neutral',
        },
        {
          id: 'master_settings',
          label: 'Master & Pengaturan PM',
          icon: 'settings-sliders',
        },
        { id: 'history', label: 'History PM', icon: 'list', badge: histories.length },
      ]),
    [
      pmPerm,
      activeAssetsCount,
      shiftPmAlerts.count,
      qrMonitors.length,
      pendingRevisions,
      revisions.length,
      histories.length,
    ]
  );

  useEffect(() => {
    if (secItems.length > 0 && !secItems.some((it) => it.id === secView)) {
      setSecView(secItems[0].id as PmSecView);
    }
  }, [secItems, secView, setSecView]);

  const monthlyPerm = pmPerm.getSubPerm('monthly_schedule');
  const outstandingPerm = pmPerm.getSubPerm('outstanding');
  const qrPerm = pmPerm.getSubPerm('qr_monitoring');
  const revisionPerm = pmPerm.getSubPerm('revision');
  const masterPerm = pmPerm.getSubPerm('master_settings');
  const historyPerm = pmPerm.getSubPerm('history');
  const canEditHistory = canManage && historyPerm.edit;
  const canDeleteHistory = canManage && historyPerm.delete;

  const activeReportHistory = useMemo(() => {
    if (!reportHistory) return null;
    return histories.find((h) => h.id === reportHistory.id) || reportHistory;
  }, [reportHistory, histories]);

  const reportModalPayload = useMemo(
    () =>
      activeReportHistory
        ? buildPmReportPayloadFromHistory(activeReportHistory, masterAssetsFull)
        : null,
    [activeReportHistory, masterAssetsFull]
  );

  const handleExportPmExcel = () => {
    const rows = filteredHistories.map((h) => {
      const disp = resolveHistoryDisplay(h);
      const auditText = formatPmEditedAuditLine(h.edited_by_name, h.edited_at) || '-';
      return {
        Kode: h.history_code,
        Tanggal: h.tanggal,
        Jam: h.jam_pelaksanaan || '-',
        Periode: h.masuk_periode,
        Lokasi: disp.lokasi,
        Mesin: disp.mesin,
        Frekuensi: normalizePmFrequency(h.frekuensi, h.catatan),
        Shift: `Shift ${h.shift}`,
        Teknisi: formatPmHistoryTechnicians(h, '-'),
        Mode: h.is_quick_mode ? 'Mode Cepat' : 'Checklist Lengkap',
        Hasil: h.hasil,
        'No WO': h.no_wo || '-',
        Catatan: h.catatan,
        'Audit Edit': auditText,
      };
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'PM_History');
    XLSX.writeFile(wb, `MTCCore_PM_History_${todayIso}.xlsx`);
  };

  const historyColumns: VirtualColumn<PmHistoryRecord>[] = useMemo(
    () => [
    {
      key: 'code',
      header: 'Kode PM',
      width: '120px',
      sortable: true,
      sortValue: (h) => h.history_code,
      filterValue: (h) => h.history_code,
      render: (h) => (
        <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">{h.history_code}</span>
      ),
    },
    {
      key: 'tanggal',
      header: 'Tanggal / Jam',
      width: '140px',
      sortable: true,
      sortValue: (h) => `${h.tanggal || ''} ${h.jam_pelaksanaan || ''}`,
      filterValue: (h) => `${formatDateIdStandard(h.tanggal)} ${h.tanggal} ${h.jam_pelaksanaan || ''}`,
      render: (h) => (
        <div className="font-mono tabular-nums">
          <span className="text-[#0f172a] dark:text-[#f8fafc] block">
            {formatDateIdStandard(h.tanggal)}
          </span>
          <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
            Shift {h.shift}
            {h.jam_pelaksanaan ? ` · ${h.jam_pelaksanaan} WIB` : ''}
          </span>
        </div>
      ),
    },
    {
      key: 'frekuensi',
      header: 'Frekuensi',
      width: '125px',
      align: 'center',
      sortable: true,
      sortValue: (h) => getFrequencyRank(normalizePmFrequency(h.frekuensi, h.catatan)),
      filterValue: (h) => normalizePmFrequency(h.frekuensi, h.catatan),
      render: (h) => <PmFrequencyBadge frekuensi={h.frekuensi} catatan={h.catatan} showShortCode />,
    },
    {
      key: 'mesin',
      header: 'Mesin / Equipment',
      sortable: true,
      sortValue: (h) => resolveHistoryDisplay(h).mesin || '',
      filterValue: (h) => {
        const d = resolveHistoryDisplay(h);
        return `${d.mesin} ${d.lokasi}`;
      },
      render: (h) => {
        const d = resolveHistoryDisplay(h);
        return (
          <div>
            <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{d.mesin}</p>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">{d.lokasi}</p>
          </div>
        );
      },
    },
    {
      key: 'lokasi',
      header: 'Area / Lokasi',
      width: '130px',
      sortable: true,
      sortValue: (h) => resolveHistoryDisplay(h).lokasi || '',
      filterValue: (h) => resolveHistoryDisplay(h).lokasi || '',
      render: (h) => <span className="text-slate-700 dark:text-slate-300">{resolveHistoryDisplay(h).lokasi}</span>,
    },
    {
      key: 'tek',
      header: 'Teknisi',
      width: '175px',
      sortable: true,
      sortValue: (h) => formatPmHistoryTechnicians(h, ''),
      filterValue: (h) => formatPmHistoryTechnicians(h, ''),
      render: (h) => (
        <span className="text-slate-700 dark:text-slate-200">
          {formatPmHistoryTechnicians(h, '—')}
        </span>
      ),
    },
    {
      key: 'hasil',
      header: 'Hasil / Status',
      width: '215px',
      sortable: true,
      sortValue: (h) => `${h.status || 'SUBMITTED'} ${h.is_quick_mode ? 'Mode Cepat' : ''} ${h.hasil || ''}`,
      filterValue: (h) => `${h.hasil} ${h.status || ''} ${h.is_quick_mode ? 'Mode Cepat' : 'Checklist'} ${h.no_wo || ''} ${h.edited_by_name || ''}`,
      render: (h) => {
        const auditLine = formatPmEditedAuditLine(h.edited_by_name, h.edited_at);
        return (
          <div className="space-y-1">
            {h.status === 'DRAFT' && (
              <StatusBadge tone="waspada" dot label="DRAFT (Belum Lengkap)" />
            )}
            <div className="flex flex-wrap items-center gap-1">
              <StatusBadge
                tone={h.hasil === 'Normal' ? 'normal' : 'kritis'}
                dot
                label={h.hasil}
              />
              {h.is_quick_mode && <StatusBadge tone="info" icon={false} label="Mode Cepat" />}
            </div>
            {h.no_wo && (
              <span className="block font-mono text-[10px] text-amber-800 dark:text-amber-300">WO: {h.no_wo}</span>
            )}
            {auditLine && (
              <span
                title={auditLine}
                className="block text-[10px] text-sky-700 dark:text-sky-300 leading-tight truncate max-w-[195px]"
              >
                {auditLine}
              </span>
            )}
            {!canManage &&
              h.status === 'DRAFT' &&
              (h.shift_code || shiftNumberToCode(h.shift)) !== sessionShiftCode && (
                <span className="block text-[10px] text-[#475569] dark:text-slate-400">Read-Only (Shift Lain)</span>
              )}
          </div>
        );
      },
    },
    {
      key: 'aksi_pdf',
      header: canEditHistory || canDeleteHistory ? 'Aksi & Laporan' : 'Laporan / WA',
      width: canEditHistory || canDeleteHistory ? '215px' : '135px',
      align: 'center',
      render: (h) => (
        <div className="inline-flex items-center justify-center gap-1.5">
          {h.status === 'DRAFT' ? (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Draft</span>
          ) : (
            <button
              type="button"
              onClick={() => setReportHistory(h)}
              className="luxury-tactile inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[11px] font-semibold cursor-pointer"
            >
              <FlaticonIcon name="print" variant="sr" size="xs" />
              <span>PDF / WA</span>
            </button>
          )}
          {canEditHistory && (
            <button
              type="button"
              onClick={() => setEditTargetHistory(h)}
              title={`Edit History PM ${h.history_code}`}
              className="luxury-tactile inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-500/15 border border-sky-300 dark:border-sky-500/40 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-500/25 text-[11px] font-semibold cursor-pointer"
            >
              <FlaticonIcon name="edit" size="xs" />
              <span>Edit</span>
            </button>
          )}
          {canDeleteHistory && (
            <button
              type="button"
              onClick={() => setDeleteTargetHistory(h)}
              title={`Hapus History PM ${h.history_code}`}
              className="luxury-tactile inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/25 text-[11px] font-semibold cursor-pointer"
            >
              <FlaticonIcon name="trash" size="xs" />
              <span>Hapus</span>
            </button>
          )}
        </div>
      ),
    },
  ],
    [resolveHistoryDisplay, canManage, sessionShiftCode, canEditHistory, canDeleteHistory]
  );

  const handleToggleSidebarFocus = useCallback(() => {
    setScheduleFocusHidden((f) => !f);
  }, []);

  const handleOpenCmmsCard = useCallback(
    (assetId: string) => {
      setPendingAssetCardId(assetId);
      openTab({
        id: 'tab-master-asset',
        moduleKey: 'master_asset',
        title: '5. Alat / Mesin',
      });
    },
    [setPendingAssetCardId, openTab]
  );

  const handleOpenQrMonitoring = useCallback(() => {
    if (qrPerm.view) {
      setScheduleFocusHidden(false);
      handleSelectSecView('qr_monitoring');
    }
  }, [qrPerm.view, handleSelectSecView]);

  const handleOpenMasterChecklist = useMemo(() => {
    if (!masterPerm.view) return undefined;
    return (target: { assetId: string; machineName: string; lokasi: string; frekuensi: string }) => {
      setScheduleFocusHidden(false);
      setExternalChecklistFocus({
        ...target,
        nonce: Date.now(),
      });
      handleSelectSecView('master_settings');
    };
  }, [masterPerm.view, handleSelectSecView]);

  return (
    <div className="w-full px-2.5 sm:px-4 py-2 sm:py-2.5 pb-14 space-y-2">
      <AnnouncementsBanner />

      {/* Highlight Notifikasi PM Aktif Shift Berjalan — 1 baris tipis (Compact Alert Bar) */}
      {shiftPmAlerts.count > 0 && (
        <div className="print:hidden bg-amber-50 dark:bg-amber-500/15 border border-amber-500/40 rounded-xl px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <FlaticonIcon
              name="triangle-warning"
              variant="sr"
              size="xs"
              className="text-amber-800 dark:text-amber-300 shrink-0"
            />
            <span className="font-semibold text-amber-800 dark:text-amber-300 whitespace-nowrap">
              PM Shift Aktif:
            </span>
            <span className="font-mono font-semibold text-white px-1.5 py-0.5 rounded bg-rose-500/85 tabular-nums leading-none">
              PM [{shiftPmAlerts.count}]
            </span>
            <span className="text-amber-800 dark:text-amber-200 font-medium tabular-nums truncate">
              {shiftPmAlerts.todayCount} hari ini · {shiftPmAlerts.overdueH2Count} overdue H-2 s/d H-1
            </span>
          </div>

          {outstandingPerm.view && (
            <button
              type="button"
              onClick={() => {
                setScheduleFocusHidden(false);
                setOutstandingFilter('h2_today');
                setSecView('outstanding');
              }}
              className="luxury-tactile inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold luxury-btn-gold cursor-pointer shrink-0"
            >
              <span>Outstanding PM (H-2 s/d Today)</span>
              <FlaticonIcon name="arrow-right" variant="sr" size="xs" />
            </button>
          )}
        </div>
      )}

      <div className="flex flex-col lg:flex-row gap-3 items-start">
        {!(secView === 'monthly_schedule' && scheduleFocusHidden) && (
          <SecondarySidebar
            title="Preventive (PM)"
            items={secItems}
            activeItemId={secView}
            onSelect={(id) => {
              const next = id as PmSecView;
              if (next === 'outstanding' && secView !== 'outstanding') {
                setOutstandingFilter('today');
              }
              handleSelectSecView(next);
            }}
            collapsed={secCollapsed}
            onToggleCollapse={() => setSecCollapsed((c) => !c)}
          />
        )}

        <div className="flex-1 min-w-0 w-full space-y-4 @container">
          {/* 1. JADWAL BULANAN — Keep-Alive setelah dikunjungi agar pindah sub-menu PM 0ms */}
          {visitedViews.monthly_schedule && monthlyPerm.view && (
            <div className={secView === 'monthly_schedule' ? 'block' : 'hidden'}>
              <PmMonthlyScheduleView
                assets={masterAssetsFull}
                loadingAssets={loadingMasterAssets}
                plans={plans}
                templates={templates}
                revisions={revisions}
                fallbackHistories={histories}
                wibDate={todayIso}
                canOperate={canOperate && (monthlyPerm.create || monthlyPerm.edit)}
                canManage={canManage && monthlyPerm.edit}
                isSidebarFocusHidden={scheduleFocusHidden}
                onToggleSidebarFocus={handleToggleSidebarFocus}
                onDirtyChange={setMonthlyReorderDirty}
                externalNav={externalScheduleNav}
                onOpenCmmsCard={handleOpenCmmsCard}
                onOpenQrMonitoring={handleOpenQrMonitoring}
                onOpenMasterChecklist={handleOpenMasterChecklist}
              />
            </div>
          )}

          {/* 2. OUTSTANDING PM — Keep-Alive setelah dikunjungi */}
          {visitedViews.outstanding && outstandingPerm.view && (
            <div className={secView === 'outstanding' ? 'block' : 'hidden'}>
              <PmOutstandingView
                assets={masterAssetsFull}
                loadingAssets={loadingMasterAssets}
                plans={plans}
                histories={mergedHistories}
                revisions={revisions}
                todayIso={todayIso}
                canOperate={canOperate && (outstandingPerm.create || outstandingPerm.edit)}
                canManage={canManage && outstandingPerm.edit}
                durationFilter={outstandingFilter}
                onDurationFilterChange={setOutstandingFilter}
                externalNav={externalOutstandingNav}
              />
            </div>
          )}

          {/* 2B. QR MONITORING */}
          {visitedViews.qr_monitoring && qrPerm.view && (
            <div className={secView === 'qr_monitoring' ? 'block' : 'hidden'}>
              <PmQrMonitoringView
                canManage={canManage && (qrPerm.create || qrPerm.edit)}
                defaultYear={currentYear}
                defaultMonth={currentMonth}
                onGoToSchedule={() => {
                  if (monthlyPerm.view) handleSelectSecView('monthly_schedule');
                }}
              />
            </div>
          )}

          {/* 3. HISTORY PM — Keep-Alive setelah dikunjungi */}
          {visitedViews.history && pmPerm.canViewSubMenu('history') && (
            <div className={secView === 'history' ? 'block space-y-3' : 'hidden'}>
              <PrintHeader
                title="History Preventive Maintenance (PM)"
                formNo="FR.PMT.PM-HIST"
                filterInfo={`Periode: ${currentPeriod} · Grup: ${
                  histGroupFilter === 'all' ? 'Semua Grup' : formatPmGroupDisplayLabel(histGroupFilter)
                } · Total ${filteredHistories.length} Riwayat${
                  filteredHistories.some((h) => h.is_quick_mode)
                    ? ` (${filteredHistories.filter((h) => h.is_quick_mode).length} Mode Cepat)`
                    : ''
                }`}
              />
              <div className="print:hidden bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3 space-y-2.5 shadow-[var(--shadow-luxury-card)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setHistGroupFilter('all')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer flex items-center gap-1 ${
                        histGroupFilter === 'all'
                          ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                          : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                      }`}
                    >
                      <span>Semua Grup</span>
                      <span className="px-1 rounded text-[10px] tabular-nums bg-slate-50 dark:bg-[#0b1220]">
                        {histGroupCounts.all}
                      </span>
                    </button>
                    {PM_CANONICAL_GROUPS.map((g) => {
                      const active = histGroupFilter === g.id;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => {
                            setHistGroupFilter(g.id);
                            if (histBuildingFilter !== 'all') {
                              const currB = activeBuildings.find((b) => b.id === histBuildingFilter);
                              if (!currB || !doesBuildingBelongToPmGroup(currB, g.id)) {
                                setHistBuildingFilter('all');
                                setHistRoomFilter('all');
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
                            {histGroupCounts[g.id] || 0}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-2">
                    <TactileButton
                      variant="secondary"
                      onClick={() => triggerAutoLightPrint()}
                      icon="print"
                      className="px-3 py-1.5 text-xs"
                    >
                      Cetak / PDF
                    </TactileButton>
                    <TactileButton
                      variant="obsidian"
                      onClick={handleExportPmExcel}
                      icon="file-excel"
                      iconVariant="sr"
                      className="px-3 py-1.5 text-xs"
                    >
                      Ekspor History PM (.xlsx)
                    </TactileButton>
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center gap-2">
                  <InstantSearchInput
                    value={histSearch}
                    onChange={setHistSearch}
                    placeholder="Cari mesin, kode EQP, RMXX, kode PM, atau teknisi..."
                    className="w-full sm:w-72"
                  />
                  <SearchableSelect
                    value={effectiveHistBuildingFilter}
                    onChange={(val) => {
                      const nextId = val || 'all';
                      setHistBuildingFilter(nextId);
                      if (nextId === 'all') {
                        setHistRoomFilter('all');
                      } else if (effectiveHistRoomFilter !== 'all') {
                        const currRoom = allRooms.find((r) => r.id === effectiveHistRoomFilter);
                        if (!currRoom || !doesRoomBelongToBuilding(currRoom, { buildingId: nextId })) {
                          setHistRoomFilter('all');
                        }
                      }
                    }}
                    className="luxury-input px-3 py-1.5 rounded-xl text-xs min-w-[200px]"
                  >
                    <option value="all">Semua Gedung ({histRelevantBuildings.length})</option>
                    {histRelevantBuildings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {formatBuildingDropdownLabel(b)}
                      </option>
                    ))}
                  </SearchableSelect>
                  <SearchableSelect
                    value={effectiveHistBuildingFilter === 'all' ? 'all' : effectiveHistRoomFilter}
                    disabled={effectiveHistBuildingFilter === 'all'}
                    placeholder={
                      effectiveHistBuildingFilter === 'all'
                        ? 'Pilih gedung terlebih dahulu'
                        : 'Semua Ruangan (RMXX)'
                    }
                    searchPlaceholder="Cari RMXX atau nama ruangan..."
                    onChange={(val) => setHistRoomFilter(val || 'all')}
                    className="luxury-input px-3 py-1.5 rounded-xl text-xs min-w-[190px]"
                  >
                    {effectiveHistBuildingFilter === 'all' ? (
                      <option value="all">Pilih gedung terlebih dahulu</option>
                    ) : (
                      <>
                        <option value="all">Semua Ruangan ({histRoomOptions.length})</option>
                        {histRoomOptions.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.label}
                          </option>
                        ))}
                      </>
                    )}
                  </SearchableSelect>
                  {(histGroupFilter !== 'all' ||
                    effectiveHistBuildingFilter !== 'all' ||
                    effectiveHistRoomFilter !== 'all' ||
                    histSearch.trim()) && (
                    <button
                      type="button"
                      onClick={() => {
                        setHistGroupFilter('all');
                        setHistBuildingFilter('all');
                        setHistRoomFilter('all');
                        setHistSearch('');
                      }}
                      className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-amber-700 dark:text-amber-300 hover:border-amber-500/60 cursor-pointer"
                    >
                      Reset Filter
                    </button>
                  )}
                </div>
              </div>
              <VirtualTable
                data={filteredHistories}
                columns={historyColumns}
                getRowKey={(h) => h.id}
                isLoading={loadingHistories}
                emptyIcon="calendar-check"
                emptyTitle="Belum ada riwayat Preventive Maintenance"
              />
            </div>
          )}

          {/* 4. REVISI JADWAL PM (Full-Width + Modal Ajukan Revisi) */}
          {secView === 'revision' && revisionPerm.view && (
            <div className="space-y-3 w-full">
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                    Daftar Pengajuan Revisi Jadwal PM ({revisions.length})
                  </h3>
                  <p className="text-xs text-[#475569] dark:text-slate-400">
                    Pergeseran jadwal preventive maintenance yang diajukan teknisi maupun disetujui Admin/SPV.
                  </p>
                </div>
                {canOperate && revisionPerm.create && (
                  <TactileButton
                    variant="gold"
                    onClick={() => setRevModalOpen(true)}
                    icon="plus"
                    className="px-4 py-2 text-xs"
                  >
                    Ajukan Revisi Jadwal PM
                  </TactileButton>
                )}
              </div>

              <div className="space-y-3">
                {revisions.length === 0 ? (
                  <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    Belum ada pengajuan revisi jadwal PM.
                  </div>
                ) : (
                  revisions.map((r) => (
                    <div
                      key={r.id}
                      className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-300">
                          {r.revision_code} · {(r.asset_id ? assetByIdMap.get(r.asset_id)?.asset_name : null) || r.mesin}
                        </span>
                        <StatusBadge
                          tone={
                            r.status_manual === 'Disetujui'
                              ? 'normal'
                              : r.status_manual === 'Ditolak'
                                ? 'kritis'
                                : 'waspada'
                          }
                          dot
                          label={r.status_manual}
                        />
                      </div>
                      <p className="text-xs text-[#475569] dark:text-slate-400">
                        {r.tgl_dalam_jendela} →{' '}
                        <strong className="text-[#0f172a] dark:text-[#f8fafc]">{r.tgl_revisi}</strong> ({r.frekuensi})
                      </p>
                      <p className="text-xs text-slate-700 dark:text-slate-200">{r.alasan}</p>
                      {canManage && revisionPerm.edit && r.status_manual === 'Menunggu Persetujuan' && (
                        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700/60">
                          <TactileButton
                            variant="danger"
                            onClick={() =>
                              saveRevision.mutate({
                                id: r.id,
                                status_manual: 'Ditolak',
                                disetujui_oleh: currentUser?.full_name || 'Admin',
                              })
                            }
                            className="px-3 py-1 text-xs"
                          >
                            Tolak
                          </TactileButton>
                          <TactileButton
                            variant="emerald"
                            onClick={() =>
                              saveRevision.mutate({
                                id: r.id,
                                status_manual: 'Disetujui',
                                disetujui_oleh: currentUser?.full_name || 'Admin',
                              })
                            }
                            className="px-3 py-1 text-xs"
                          >
                            Setujui
                          </TactileButton>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              <DraggableModal
                open={revModalOpen && canOperate}
                onClose={() => setRevModalOpen(false)}
                title="Ajukan Revisi Jadwal PM"
                icon="calendar-check"
                size="md"
                footer={
                  <>
                    <TactileButton
                      variant="secondary"
                      onClick={() => setRevModalOpen(false)}
                      className="px-4 py-2 text-xs"
                    >
                      Batal
                    </TactileButton>
                    <TactileButton
                      variant="gold"
                      disabled={saveRevision.isPending}
                      onClick={async () => {
                        const selectedAsset = revAssetId ? assetByIdMap.get(revAssetId) : undefined;
                        const finalMesin = (selectedAsset?.asset_name || revMesin).trim();
                        const finalLokasi = selectedAsset
                          ? resolveAssetPmGroup(selectedAsset, buildings, allRooms, areas)
                          : revLokasi;
                        if (!finalMesin || !revAlasan.trim()) return;
                        const matchedPlan = selectedAsset
                          ? plans.find(
                              (p) =>
                                p.is_active &&
                                p.asset_id === selectedAsset.id &&
                                p.frekuensi === revFreq
                            ) || plans.find((p) => p.is_active && p.asset_id === selectedAsset.id)
                          : undefined;
                        await saveRevision.mutateAsync({
                          asset_id: selectedAsset?.id || null,
                          plan_id: matchedPlan?.id || null,
                          lokasi: finalLokasi,
                          mesin: finalMesin,
                          frekuensi: revFreq,
                          tgl_dalam_jendela: revTglJendela,
                          tgl_revisi: revTglBaru,
                          alasan: revAlasan,
                          diajukan_oleh: currentUser?.full_name || 'Teknisi',
                        });
                        setRevAssetId('');
                        setRevMesin('');
                        setRevAlasan('');
                        setRevModalOpen(false);
                      }}
                      icon="plus"
                      className="px-4 py-2 text-xs"
                    >
                      {saveRevision.isPending ? 'Mengirim...' : 'Ajukan Revisi'}
                    </TactileButton>
                  </>
                }
              >
                <div className="space-y-3 text-xs">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Pilih Mesin / Equipment *
                    </label>
                    <SearchableSelect
                      value={revAssetId}
                      recentKey="mesin"
                      placeholder="-- Pilih Mesin dari Master Aset --"
                      searchPlaceholder="Cari kode, nama mesin, atau area..."
                      onChange={(val) => {
                        setRevAssetId(val);
                        const a = assetByIdMap.get(val);
                        if (a) {
                          setRevMesin(a.asset_name);
                          setRevLokasi(resolveAssetPmGroup(a, buildings, allRooms, areas));
                          setRevBuildingId(resolveAssetBuildingId(a, buildings, allRooms, areas));
                        }
                      }}
                      options={[
                        { value: '', label: '-- Pilih Mesin dari Master Aset --' },
                        ...masterAssetsFull
                          .filter((a) => a.status !== 'Disposed')
                          .map((a) => buildAssetOption(a)),
                      ]}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                  {!revAssetId && (
                    <div>
                      <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                        Atau ketik manual (jika belum ada di Master)
                      </label>
                      <input
                        type="text"
                        value={revMesin}
                        onChange={(e) => setRevMesin(e.target.value)}
                        placeholder="Kode / Nama Mesin"
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                        Gedung (Master Gedung)
                      </label>
                      <SearchableSelect
                        value={revBuildingId}
                        placeholder="-- Pilih Gedung --"
                        onChange={(val) => {
                          setRevBuildingId(val);
                          const b = activeBuildings.find((item) => item.id === val);
                          if (b) {
                            const gedungArea = deriveAssetGedungAreaFromBuilding(b);
                            const isLbi2 = gedungArea.startsWith('LBI 2');
                            const isFacUtl = /fac|utl|util/i.test(b.building_name);
                            setRevLokasi(
                              isLbi2
                                ? isFacUtl
                                  ? 'Fac & Utl LBI 2'
                                  : 'Mesin LBI 2'
                                : isFacUtl
                                  ? 'Fac & Utl LBI 1'
                                  : 'Mesin LBI 1'
                            );
                          }
                        }}
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                      >
                        <option value="">-- Pilih Gedung --</option>
                        {activeBuildings.map((b) => (
                          <option key={b.id} value={b.id}>
                            {formatBuildingDropdownLabel(b)}
                          </option>
                        ))}
                      </SearchableSelect>
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Frekuensi</label>
                      <SearchableSelect
                        value={revFreq}
                        onChange={(val) => setRevFreq(val as PmFrequency)}
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                      >
                        {FREQUENCIES.map((f) => (
                          <option key={f} value={f}>
                            {f}
                          </option>
                        ))}
                      </SearchableSelect>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Tanggal Awal</label>
                      <input
                        type="date"
                        value={revTglJendela}
                        onChange={(e) => setRevTglJendela(e.target.value)}
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Tanggal Revisi</label>
                      <input
                        type="date"
                        value={revTglBaru}
                        onChange={(e) => setRevTglBaru(e.target.value)}
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Alasan Pergeseran Jadwal *
                    </label>
                    <textarea
                      required
                      rows={3}
                      value={revAlasan}
                      onChange={(e) => setRevAlasan(e.target.value)}
                      placeholder="Alasan pergeseran jadwal PM..."
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                </div>
              </DraggableModal>
            </div>
          )}

          {/* 5. MASTER & PENGATURAN PM (Daftar Plan PM + Cetak QR A4 + Template Checklist) */}
          {secView === 'master_settings' && masterPerm.view && (
            <PmMasterSettingsView
              assets={masterAssetsFull}
              plans={plans}
              histories={mergedHistories}
              templates={templates}
              currentPeriod={currentPeriod}
              canOperate={masterPerm.create || masterPerm.edit}
              externalChecklistFocus={externalChecklistFocus}
            />
          )}
        </div>
      </div>

      <PmExecutionReportModal
        open={Boolean(reportModalPayload)}
        onClose={() => setReportHistory(null)}
        payload={reportModalPayload}
        onEditHistory={
          canEditHistory && activeReportHistory
            ? () => setEditTargetHistory(activeReportHistory)
            : undefined
        }
        onDeleteHistory={
          canDeleteHistory && activeReportHistory
            ? () => setDeleteTargetHistory(activeReportHistory)
            : undefined
        }
      />

      {canEditHistory && (
        <PmHistoryEditModal
          open={Boolean(editTargetHistory)}
          history={editTargetHistory}
          assets={masterAssetsFull}
          plans={plans}
          templates={templates}
          onClose={() => setEditTargetHistory(null)}
          onSaved={(updated) => {
            if (reportHistory && reportHistory.id === updated.id) {
              setReportHistory(updated);
            }
          }}
        />
      )}

      {canDeleteHistory && (
        <PmHistoryDeleteConfirmModal
          open={Boolean(deleteTargetHistory)}
          history={deleteTargetHistory}
          machineDisplayName={
            deleteTargetHistory ? resolveHistoryDisplay(deleteTargetHistory).mesin : undefined
          }
          lokasiDisplayName={
            deleteTargetHistory ? resolveHistoryDisplay(deleteTargetHistory).lokasi : undefined
          }
          onClose={() => setDeleteTargetHistory(null)}
          onDeleted={(deletedId) => {
            if (reportHistory && reportHistory.id === deletedId) {
              setReportHistory(null);
            }
          }}
        />
      )}
    </div>
  );
};
