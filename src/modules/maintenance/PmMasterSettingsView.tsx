import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AssetLokasi, MasterAssetFull } from '../../hooks/useMasterDatabaseQueries';
import {
  useMasterAreas,
  useMasterBuildings,
  useMasterRooms,
} from '../../hooks/useActivityFr43Queries';
import { formatBuildingDropdownLabel } from '../../lib/masterAutoNumber';
import {
  PM_CANONICAL_GROUPS,
  deriveAssetGedungAreaFromBuilding,
  doesAssetBelongToBuilding,
  doesBuildingBelongToPmGroup,
  formatPmGroupDisplayLabel,
  getAssetLocationAudit,
  resolveAssetBuildingId,
  resolveAssetLocationDisplay,
  resolveAssetPmGroup,
} from '../../lib/roomCascading';
import { matchesSmartSearch } from '../../lib/smartSearch';
import {
  formatPmHistoryTechnicians,
  stripLegacyFrequencyTag,
  useDeletePmPlan,
  useSavePmPlan,
  useTogglePmItemsEnabled,
  type PmChecklistTemplate,
  type PmFrequency,
  type PmHistoryRecord,
  type PmPlanRecord,
} from '../../hooks/useMaintenanceQueries';
import { isAdminOrSuper } from '../../lib/rbac';
import { resolveEffectiveFrequency } from '../../utils/pmScheduleEngine';
import {
  PM_FREQUENCY_LIST,
  getActiveCycleMonthsPreview,
  getNearestScheduleSummary,
  isMultiMonthFrequency,
  normalizePmFrequency,
  parseAnchorYearMonth,
  resolveSmartMulaiPlanOnFreqChange,
  type PmCanonicalFrequency,
} from '../../constants/pmFrequencies';
import { PmFrequencyBadge } from '../../components/maintenance/PmFrequencyBadge';
import { PmMultiMonthCyclePreview } from '../../components/maintenance/PmMultiMonthCyclePreview';
import {
  PmPlanDeleteConfirmModal,
  type PmPlanDeleteTarget,
} from '../../components/maintenance/PmPlanDeleteConfirmModal';
import { useTabStore } from '../../stores/useTabStore';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { buildAssetOption } from '../../lib/selectOptionBuilders';
import { formatMonthYearId } from '../../lib/dateFormat';
import { InstantSearchInput } from '../../components/ui/InstantSearchInput';
import { HighlightText } from '../../components/ui/HighlightText';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { PmScheduleQrPrintModal } from './PmScheduleQrPrintModal';
import { PmMasterChecklistManager } from './PmMasterChecklistManager';
import {
  PmCopyChecklistModal,
  type PmCopyDirection,
  type PmCopyMachineRef,
} from './PmCopyChecklistModal';
import { PmSortableTh } from '../../components/maintenance/PmSortableHeader';
import { PmItemsToggleSwitch } from '../../components/maintenance/PmItemsToggleSwitch';
import { doesTemplateMatchMachine } from '../../utils/pmChecklistMatching';
import {
  applySortDirection,
  getFrequencyRank,
  naturalCompare,
  toggleSortState,
  type SortDirection,
  type TableSortState,
} from '../../utils/pmNaturalSort';

type PlanSortKey = 'kode' | 'mesin' | 'lokasi' | 'frekuensi' | 'hari' | 'pic' | 'item_pm';

interface PmMasterSettingsViewProps {
  assets: MasterAssetFull[];
  plans: PmPlanRecord[];
  histories: PmHistoryRecord[];
  templates: PmChecklistTemplate[];
  currentPeriod: string;
  canOperate: boolean;
  externalChecklistFocus?: {
    assetId: string | null;
    machineName: string;
    lokasi: string;
    frekuensi: string;
    nonce: number;
  } | null;
}

type MasterSubTab = 'plans' | 'qr_a4' | 'templates';

const FULL_FREQUENCIES: readonly PmCanonicalFrequency[] = PM_FREQUENCY_LIST;

const HARI_OPTIONS = [
  'Bebas',
  'Hari Kerja',
  'Akhir Pekan',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
  'Minggu',
];

export const PmMasterSettingsView: React.FC<PmMasterSettingsViewProps> = ({
  assets,
  plans,
  histories,
  templates,
  currentPeriod,
  canOperate,
  externalChecklistFocus = null,
}) => {
  const savePlan = useSavePmPlan();
  const deletePlan = useDeletePmPlan();
  const togglePmItems = useTogglePmItemsEnabled();
  const openPmChecklistTab = useTabStore((s) => s.openPmChecklistTab);
  const openTab = useTabStore((s) => s.openTab);
  const setPendingAssetCardId = useTabStore((s) => s.setPendingAssetCardId);
  const currentUser = useTabStore((s) => s.currentUser);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const isAdminLevel = isAdminOrSuper(currentUser?.role);
  const canManagePlans = isAdminLevel && canOperate;
  const parsedPeriod = parseAnchorYearMonth(`${currentPeriod}-01`) || {
    year: 2026,
    month: 12,
    day: 1,
  };
  const activePeriodFirstIso = `${parsedPeriod.year}-${String(parsedPeriod.month).padStart(2, '0')}-01`;

  const [subTab, setSubTab] = useState<MasterSubTab>('plans');
  const [handledFocusNonce, setHandledFocusNonce] = useState(0);
  const [checklistFocus, setChecklistFocus] = useState<{
    assetId: string | null;
    machineName: string;
    lokasi: string;
    frekuensi: string;
    nonce: number;
  } | null>(null);

  if (externalChecklistFocus && externalChecklistFocus.nonce !== handledFocusNonce) {
    setHandledFocusNonce(externalChecklistFocus.nonce);
    setChecklistFocus(externalChecklistFocus);
    setSubTab('templates');
  }

  // --- Sub-tab 1: Daftar Plan PM (Instant Search by Nama Mesin, Frekuensi, PIC/Shift) ---
  const [planSearch, setPlanSearch] = useState('');
  const [planGroupFilter, setPlanGroupFilter] = useState<'all' | AssetLokasi>('all');
  const [planFreqFilter, setPlanFreqFilter] = useState<'all' | PmFrequency>('all');
  const [planBuildingFilter, setPlanBuildingFilter] = useState<string>('all');
  const [planStatusFilter, setPlanStatusFilter] = useState<'active' | 'paused' | 'all'>('active');
  const [planItemsFilter, setPlanItemsFilter] = useState<'all' | 'on' | 'off'>('all');
  const [planIncompleteLocOnly, setPlanIncompleteLocOnly] = useState<boolean>(false);

  const { data: buildings = [] } = useMasterBuildings();
  const { data: allRooms = [] } = useMasterRooms();
  const { data: areas = [] } = useMasterAreas();
  const activeBuildings = useMemo(
    () => buildings.filter((b) => b.is_active !== false),
    [buildings]
  );
  const planRelevantBuildings = useMemo(
    () =>
      planGroupFilter === 'all'
        ? activeBuildings
        : activeBuildings.filter((b) => doesBuildingBelongToPmGroup(b, planGroupFilter)),
    [activeBuildings, planGroupFilter]
  );
  const effectivePlanBuildingFilter = useMemo(() => {
    if (planBuildingFilter === 'all') return 'all';
    if (buildings.length > 0 && !planRelevantBuildings.some((b) => b.id === planBuildingFilter)) {
      return 'all';
    }
    return planBuildingFilter;
  }, [planBuildingFilter, buildings.length, planRelevantBuildings]);
  const [deleteConfirmState, setDeleteConfirmState] = useState<{
    target: PmPlanDeleteTarget;
    closeEditModal: boolean;
  } | null>(null);
  const [togglingRows, setTogglingRows] = useState<Record<string, boolean>>({});
  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);
  const [bulkConfirmAction, setBulkConfirmAction] = useState<'on' | 'off' | null>(null);
  const [planCopyModal, setPlanCopyModal] = useState<{
    open: boolean;
    direction: PmCopyDirection;
    ref: PmCopyMachineRef | null;
    nonce: number;
  }>({ open: false, direction: 'push', ref: null, nonce: 0 });
  const bulkMenuRef = useRef<HTMLDivElement | null>(null);
  const [planSort, setPlanSort] = useState<TableSortState<PlanSortKey>>({
    key: 'kode',
    dir: 'asc',
  });
  const [planDrawerOpen, setPlanDrawerOpen] = useState(false);

  useEffect(() => {
    if (!bulkMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (bulkMenuRef.current && !bulkMenuRef.current.contains(e.target as Node)) {
        setBulkMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [bulkMenuOpen]);

  const handlePlanSort = (key: PlanSortKey, explicitDir?: SortDirection) => {
    setPlanSort((prev) => toggleSortState(prev, key, explicitDir));
  };
  const [planMulaiTouched, setPlanMulaiTouched] = useState(false);
  const [planForm, setPlanForm] = useState<Partial<PmPlanRecord>>({
    lokasi: 'Mesin LBI 1',
    mesin: '',
    asset_id: null,
    frekuensi: 'Bulanan',
    hari_pelaksanaan: 'Bebas',
    catatan: '',
    wajib_foto: true,
    is_active: true,
  });

  // --- Sub-tab 2: Cetak QR A4 (Instant Search by Nama Mesin / Kode Aset + Multi-Select) ---
  const [qrSearch, setQrSearch] = useState('');
  const [qrGroupFilter, setQrGroupFilter] = useState<'all' | AssetLokasi>('all');
  const [qrBuildingFilter, setQrBuildingFilter] = useState<string>('all');
  const qrRelevantBuildings = useMemo(
    () =>
      qrGroupFilter === 'all'
        ? activeBuildings
        : activeBuildings.filter((b) => doesBuildingBelongToPmGroup(b, qrGroupFilter)),
    [activeBuildings, qrGroupFilter]
  );
  const effectiveQrBuildingFilter = useMemo(() => {
    if (qrBuildingFilter === 'all') return 'all';
    if (buildings.length > 0 && !qrRelevantBuildings.some((b) => b.id === qrBuildingFilter)) {
      return 'all';
    }
    return qrBuildingFilter;
  }, [qrBuildingFilter, buildings.length, qrRelevantBuildings]);
  const [selectedQrPlanIds, setSelectedQrPlanIds] = useState<Record<string, boolean>>({});
  const [qrPrintModalOpen, setQrPrintModalOpen] = useState(false);
  const [planFormBuildingId, setPlanFormBuildingId] = useState<string>('');

  // Index latest PIC / Shift per machine from pm_histories (SSOT by asset_id, fallback lokasi|mesin)
  const latestPicByAssetId = useMemo(() => {
    const map = new Map<string, { pic: string; shiftLabel: string }>();
    for (const h of histories) {
      if (!h.asset_id || map.has(h.asset_id)) continue;
      const pic = formatPmHistoryTechnicians(h, '');
      const shiftLabel = h.shift ? `Shift ${h.shift}` : '';
      if (pic || shiftLabel) {
        map.set(h.asset_id, { pic, shiftLabel });
      }
    }
    return map;
  }, [histories]);

  const latestPicByKey = useMemo(() => {
    const map = new Map<string, { pic: string; shiftLabel: string }>();
    for (const h of histories) {
      const k = `${h.lokasi.trim().toLowerCase()}|${h.mesin.trim().toLowerCase()}`;
      if (map.has(k)) continue;
      const pic = formatPmHistoryTechnicians(h, '');
      const shiftLabel = h.shift ? `Shift ${h.shift}` : '';
      if (pic || shiftLabel) {
        map.set(k, { pic, shiftLabel });
      }
    }
    return map;
  }, [histories]);

  // Index asset metadata by (id) & (lokasi|asset_name)
  const assetMatcher = useMemo(() => {
    const byId = new Map<string, MasterAssetFull>();
    const byKey = new Map<string, MasterAssetFull>();
    for (const a of assets) {
      byId.set(a.id, a);
      byKey.set(`${a.lokasi.trim().toLowerCase()}|${a.asset_name.trim().toLowerCase()}`, a);
    }
    return { byId, byKey };
  }, [assets]);

  const allEnrichedPlans = useMemo(() => {
    return plans
      .filter((p) => !p.is_deleted)
      .map((p) => {
        const key = `${p.lokasi.trim().toLowerCase()}|${p.mesin.trim().toLowerCase()}`;
        const asset = (p.asset_id ? assetMatcher.byId.get(p.asset_id) : null) || assetMatcher.byKey.get(key) || null;
        const resolvedAssetId = asset?.id || p.asset_id || null;
        const picInfo = (resolvedAssetId ? latestPicByAssetId.get(resolvedAssetId) : undefined) || latestPicByKey.get(key);
        const effFreq = resolveEffectiveFrequency(p.frekuensi, p.catatan);
        const pmItemsEnabled = asset ? Boolean(asset.pm_items_enabled) : Boolean(p.pm_items_enabled);
        const displayName = asset?.asset_name || p.mesin;
        const displayLokasi = asset
          ? resolveAssetPmGroup(asset, buildings, allRooms, areas)
          : resolveAssetPmGroup({ lokasi: p.lokasi }, buildings, allRooms, areas);
        const templateCount = templates.filter(
          (t) =>
            t.is_active &&
            doesTemplateMatchMachine(t, {
              assetId: resolvedAssetId,
              assetCode: asset?.asset_code || p.plan_code,
              machineName: displayName,
              lokasi: displayLokasi,
            })
        ).length;
        const locationAudit = getAssetLocationAudit(asset, buildings, allRooms);
        const locationDisplay = asset
          ? resolveAssetLocationDisplay(asset, buildings, allRooms, areas)
          : null;
        return {
          plan: { ...p, mesin: displayName, lokasi: displayLokasi },
          asset,
          assetCode: asset?.asset_code || p.plan_code,
          effFreq,
          pmItemsEnabled,
          templateCount,
          picText: picInfo?.pic || '',
          shiftText: picInfo?.shiftLabel || '',
          locationAudit,
          locationDisplay,
        };
      });
  }, [plans, assetMatcher, latestPicByAssetId, latestPicByKey, templates, buildings, allRooms, areas]);

  const enrichedPlans = useMemo(
    () => allEnrichedPlans.filter((item) => item.plan.is_active),
    [allEnrichedPlans]
  );

  const pausedPlansCount = useMemo(
    () => allEnrichedPlans.length - enrichedPlans.length,
    [allEnrichedPlans, enrichedPlans]
  );

  const itemPmCounts = useMemo(() => {
    let on = 0;
    let off = 0;
    for (const item of enrichedPlans) {
      if (item.pmItemsEnabled) on += 1;
      else off += 1;
    }
    return { all: enrichedPlans.length, on, off };
  }, [enrichedPlans]);

  const incompleteLocationPlansCount = useMemo(() => {
    if (!isAdminLevel) return 0;
    let count = 0;
    for (const item of allEnrichedPlans) {
      if (planStatusFilter === 'active' && !item.plan.is_active) continue;
      if (planStatusFilter === 'paused' && item.plan.is_active) continue;
      if (planGroupFilter !== 'all' && item.plan.lokasi !== planGroupFilter) continue;
      if (item.locationAudit.isIncomplete) count += 1;
    }
    return count;
  }, [isAdminLevel, allEnrichedPlans, planStatusFilter, planGroupFilter]);

  const handleToggleRowPmItems = async (
    item: (typeof enrichedPlans)[number],
    nextEnabled: boolean
  ) => {
    if (!isAdminLevel) return;
    const rowKey = item.asset?.id || item.plan.id;
    if (togglingRows[rowKey]) return;
    setTogglingRows((prev) => ({ ...prev, [rowKey]: true }));
    try {
      await togglePmItems.mutateAsync({
        scope: 'single',
        enabled: nextEnabled,
        assetId: item.asset?.id || item.plan.asset_id || null,
        planId: item.plan.id,
        lokasi: item.plan.lokasi,
        mesin: item.plan.mesin,
      });
      showRealtimeToast(
        nextEnabled
          ? `Item PM ${item.plan.mesin} diaktifkan`
          : `Item PM ${item.plan.mesin} dinonaktifkan`,
        nextEnabled ? 'info' : 'warning',
        3200
      );
    } catch (err: unknown) {
      showRealtimeToast(
        err instanceof Error ? err.message : 'Gagal mengubah status Item PM mesin.',
        'danger',
        4500
      );
    } finally {
      setTogglingRows((prev) => {
        const next = { ...prev };
        delete next[rowKey];
        return next;
      });
    }
  };

  const handleConfirmBulkToggle = async () => {
    if (!isAdminLevel || !bulkConfirmAction) return;
    const enable = bulkConfirmAction === 'on';
    try {
      await togglePmItems.mutateAsync({
        scope: 'all',
        enabled: enable,
      });
      setBulkConfirmAction(null);
      showRealtimeToast(
        enable
          ? 'Item PM seluruh mesin berhasil diaktifkan.'
          : 'Item PM seluruh mesin berhasil dinonaktifkan (Mode Cepat).',
        enable ? 'info' : 'warning',
        3800
      );
    } catch (err: unknown) {
      showRealtimeToast(
        err instanceof Error ? err.message : 'Gagal memperbarui status Item PM massal.',
        'danger',
        4500
      );
    }
  };

  const handleTogglePlanPause = async (plan: PmPlanRecord, nextActive: boolean) => {
    if (!canManagePlans) return;
    const effFreq = resolveEffectiveFrequency(plan.frekuensi, plan.catatan);
    try {
      await savePlan.mutateAsync({
        id: plan.id,
        is_active: nextActive,
      });
      showRealtimeToast(
        nextActive
          ? `Plan ${plan.plan_code} (${effFreq}) diaktifkan kembali ke jadwal bulanan.`
          : `Plan ${plan.plan_code} (${effFreq}) dijeda sementara — bisa diaktifkan kembali kapan saja.`,
        nextActive ? 'success' : 'warning',
        3800
      );
    } catch (err: unknown) {
      showRealtimeToast(
        err instanceof Error ? err.message : 'Gagal mengubah status aktif/jeda plan PM.',
        'danger',
        4500
      );
    }
  };

  const handleConfirmSoftDeletePlan = async () => {
    if (!deleteConfirmState) return;
    const { target, closeEditModal } = deleteConfirmState;
    try {
      const res = await deletePlan.mutateAsync(target.id);
      setDeleteConfirmState(null);
      if (closeEditModal) setPlanDrawerOpen(false);
      const preservedInfo =
        res.preserved_history_count > 0
          ? ` Data History PM (${res.preserved_history_count} riwayat) tetap aman.`
          : ' Data History PM yang sudah ada tetap aman.';
      showRealtimeToast(
        `Plan ${target.plan_code || res.plan_code || ''} dihapus dari jadwal aktif.${preservedInfo}`,
        'success',
        4500
      );
    } catch (err: unknown) {
      showRealtimeToast(
        err instanceof Error ? err.message : 'Gagal menghapus plan PM.',
        'danger',
        4500
      );
    }
  };

  // Filtered & Sorted Daftar Plan (Strict 4-Level AND + Smart Search + Lokasi Belum Lengkap + Natural Sort Up/Down)
  const filteredPlans = useMemo(() => {
    const trimmedQuery = planSearch.trim();
    const list = allEnrichedPlans.filter((item) => {
      if (planStatusFilter === 'active' && !item.plan.is_active) return false;
      if (planStatusFilter === 'paused' && item.plan.is_active) return false;
      if (planGroupFilter !== 'all' && item.plan.lokasi !== planGroupFilter) return false;
      if (isAdminLevel && planIncompleteLocOnly && !item.locationAudit.isIncomplete) return false;
      if (effectivePlanBuildingFilter !== 'all') {
        const targetObj = item.asset || { lokasi: item.plan.lokasi };
        if (!doesAssetBelongToBuilding(targetObj, effectivePlanBuildingFilter, buildings, allRooms, areas)) {
          return false;
        }
      }
      if (planFreqFilter !== 'all' && item.effFreq !== planFreqFilter && item.plan.frekuensi !== planFreqFilter) {
        return false;
      }
      if (isAdminLevel && planItemsFilter === 'on' && !item.pmItemsEnabled) return false;
      if (isAdminLevel && planItemsFilter === 'off' && item.pmItemsEnabled) return false;
      if (!trimmedQuery) return true;
      return matchesSmartSearch(trimmedQuery, [
        item.plan.mesin,
        item.assetCode,
        item.plan.plan_code,
        item.locationDisplay?.buildingName,
        item.locationDisplay?.buildingShortCode,
        item.locationDisplay?.roomCode,
        item.locationDisplay?.roomName,
        item.locationDisplay?.fullLabel,
        item.asset?.room_code,
        item.asset?.master_rooms?.room_code,
        item.asset?.master_rooms?.room_name,
        item.plan.lokasi,
        formatPmGroupDisplayLabel(item.plan.lokasi),
        item.effFreq,
        item.plan.frekuensi,
        item.picText,
        item.shiftText,
        item.plan.hari_pelaksanaan,
        item.plan.catatan,
      ]);
    });

    return [...list].sort((a, b) => {
      let cmp = 0;
      switch (planSort.key) {
        case 'kode':
          cmp =
            naturalCompare(a.plan.plan_code, b.plan.plan_code) ||
            naturalCompare(a.assetCode, b.assetCode);
          break;
        case 'mesin':
          cmp =
            naturalCompare(a.plan.mesin, b.plan.mesin) ||
            naturalCompare(a.assetCode, b.assetCode);
          break;
        case 'lokasi':
          cmp = naturalCompare(a.plan.lokasi, b.plan.lokasi);
          break;
        case 'frekuensi':
          cmp =
            getFrequencyRank(a.effFreq) - getFrequencyRank(b.effFreq) ||
            naturalCompare(a.effFreq, b.effFreq);
          break;
        case 'hari':
          cmp = naturalCompare(
            a.plan.hari_pelaksanaan || 'Bebas',
            b.plan.hari_pelaksanaan || 'Bebas'
          );
          break;
        case 'pic':
          cmp = naturalCompare(
            `${a.picText} ${a.shiftText}`.trim(),
            `${b.picText} ${b.shiftText}`.trim()
          );
          break;
        case 'item_pm':
          cmp = Number(b.pmItemsEnabled) - Number(a.pmItemsEnabled);
          break;
      }
      if (cmp !== 0) return applySortDirection(cmp, planSort.dir);
      return naturalCompare(a.plan.mesin, b.plan.mesin);
    });
  }, [allEnrichedPlans, planStatusFilter, planGroupFilter, planIncompleteLocOnly, effectivePlanBuildingFilter, buildings, allRooms, areas, planFreqFilter, planItemsFilter, isAdminLevel, planSearch, planSort]);

  // Filtered QR A4 candidates (Strict AND: Grup PM -> Gedung -> Smart Search)
  const filteredQrItems = useMemo(() => {
    const trimmedQuery = qrSearch.trim();
    return enrichedPlans.filter((item) => {
      if (qrGroupFilter !== 'all' && item.plan.lokasi !== qrGroupFilter) return false;
      if (effectiveQrBuildingFilter !== 'all') {
        const targetObj = item.asset || { lokasi: item.plan.lokasi };
        if (!doesAssetBelongToBuilding(targetObj, effectiveQrBuildingFilter, buildings, allRooms, areas)) {
          return false;
        }
      }
      if (!trimmedQuery) return true;
      return matchesSmartSearch(trimmedQuery, [
        item.plan.mesin,
        item.assetCode,
        item.asset?.asset_name,
        item.locationDisplay?.buildingName,
        item.locationDisplay?.buildingShortCode,
        item.locationDisplay?.roomCode,
        item.locationDisplay?.roomName,
        item.locationDisplay?.fullLabel,
        item.asset?.room_code,
        item.asset?.master_rooms?.room_name,
        item.plan.plan_code,
      ]);
    });
  }, [enrichedPlans, qrGroupFilter, effectiveQrBuildingFilter, buildings, allRooms, areas, qrSearch]);

  const selectedQrPlans = useMemo(() => {
    const picked = enrichedPlans.filter((item) => selectedQrPlanIds[item.plan.id]).map((i) => i.plan);
    return picked.length > 0 ? picked : filteredQrItems.map((i) => i.plan);
  }, [enrichedPlans, selectedQrPlanIds, filteredQrItems]);

  const selectedQrCount = useMemo(
    () => Object.values(selectedQrPlanIds).filter(Boolean).length,
    [selectedQrPlanIds]
  );

  const toggleQrSelection = (planId: string) => {
    setSelectedQrPlanIds((prev) => {
      const next = { ...prev };
      if (next[planId]) delete next[planId];
      else next[planId] = true;
      return next;
    });
  };

  const handleSelectAllFilteredQr = () => {
    setSelectedQrPlanIds((prev) => {
      const next = { ...prev };
      for (const item of filteredQrItems) next[item.plan.id] = true;
      return next;
    });
  };

  return (
    <div className="space-y-4">
      {/* Sub-Navigation Pills di dalam Master & Pengaturan PM */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-2 flex flex-wrap items-center gap-1.5 shadow-[var(--shadow-luxury-card)]">
        <button
          type="button"
          onClick={() => setSubTab('plans')}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors border ${
            subTab === 'plans'
              ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
              : 'bg-transparent border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-slate-100 dark:hover:bg-white/[0.08]'
          }`}
        >
          <FlaticonIcon name="calendar-check" variant={subTab === 'plans' ? 'sr' : 'rr'} size="sm" />
          <span>Daftar Plan PM</span>
          <span className="px-1.5 py-0.5 rounded-md text-[10px] bg-slate-50 dark:bg-[#0b1220] text-[#475569] dark:text-slate-400 tabular-nums">
            {enrichedPlans.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('qr_a4')}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors border ${
            subTab === 'qr_a4'
              ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
              : 'bg-transparent border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-slate-100 dark:hover:bg-white/[0.08]'
          }`}
        >
          <FlaticonIcon name="qrcode" variant={subTab === 'qr_a4' ? 'sr' : 'rr'} size="sm" />
          <span>Cetak QR A4</span>
          {selectedQrCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-md text-[10px] bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 tabular-nums">
              {selectedQrCount} dipilih
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSubTab('templates')}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors border ${
            subTab === 'templates'
              ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
              : 'bg-transparent border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-slate-100 dark:hover:bg-white/[0.08]'
          }`}
        >
          <FlaticonIcon name="clipboard-list-check" variant={subTab === 'templates' ? 'sr' : 'rr'} size="sm" />
          <span>Master Item Checklist (Per Frekuensi)</span>
          <span className="px-1.5 py-0.5 rounded-md text-[10px] bg-slate-50 dark:bg-[#0b1220] text-[#475569] dark:text-slate-400 tabular-nums">
            {templates.length}
          </span>
        </button>
      </div>

      {/* =================================================================== */}
      {/* 1. DAFTAR PLAN PM (Search Instan: Nama Mesin, Frekuensi, PIC/Shift) */}
      {/* =================================================================== */}
      {subTab === 'plans' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                <InstantSearchInput
                  value={planSearch}
                  onChange={setPlanSearch}
                  placeholder="Cari nama mesin, frekuensi, atau PIC / Shift..."
                  className="w-full sm:w-72"
                />
                <SearchableSelect
                  value={planFreqFilter}
                  onChange={(val) => setPlanFreqFilter(val as 'all' | PmFrequency)}
                  className="luxury-input px-3 py-1.5 rounded-xl text-xs"
                >
                  <option value="all">Semua Frekuensi ({enrichedPlans.length})</option>
                  {FULL_FREQUENCIES.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </SearchableSelect>
                <SearchableSelect
                  value={planGroupFilter}
                  onChange={(val) => {
                    const nextG = (val || 'all') as 'all' | AssetLokasi;
                    setPlanGroupFilter(nextG);
                    if (planBuildingFilter !== 'all' && nextG !== 'all') {
                      const currB = activeBuildings.find((b) => b.id === planBuildingFilter);
                      if (!currB || !doesBuildingBelongToPmGroup(currB, nextG)) {
                        setPlanBuildingFilter('all');
                      }
                    }
                  }}
                  className="luxury-input px-3 py-1.5 rounded-xl text-xs min-w-[155px]"
                >
                  <option value="all">Semua Grup PM (4)</option>
                  {PM_CANONICAL_GROUPS.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </SearchableSelect>
                <SearchableSelect
                  value={effectivePlanBuildingFilter}
                  onChange={(val) => {
                    const nextB = val || 'all';
                    setPlanBuildingFilter(nextB);
                    if (nextB !== 'all') setPlanIncompleteLocOnly(false);
                  }}
                  className="luxury-input px-3 py-1.5 rounded-xl text-xs min-w-[200px]"
                >
                  <option value="all">Semua Gedung ({planRelevantBuildings.length})</option>
                  {planRelevantBuildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {formatBuildingDropdownLabel(b)}
                    </option>
                  ))}
                </SearchableSelect>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {isAdminLevel && (
                  <TactileButton
                    variant="obsidian"
                    onClick={() =>
                      setPlanCopyModal({
                        open: true,
                        direction: 'push',
                        ref: null,
                        nonce: Date.now(),
                      })
                    }
                    icon="copy"
                    className="px-3 py-2 text-xs shrink-0"
                  >
                    Salin ke Mesin Lain...
                  </TactileButton>
                )}

                {isAdminLevel && (
                  <div ref={bulkMenuRef} className="relative">
                    <button
                      type="button"
                      onClick={() => setBulkMenuOpen((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-300 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:border-slate-300 dark:hover:border-slate-600 cursor-pointer transition-colors"
                    >
                      <FlaticonIcon name="settings-sliders" size="xs" />
                      <span>Aksi Massal</span>
                      <FlaticonIcon name="angle-small-down" size="xs" />
                    </button>

                    {bulkMenuOpen && (
                      <div className="absolute right-0 mt-1.5 w-52 rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/80 shadow-[var(--shadow-luxury-popover)] py-1.5 z-30">
                        <p className="px-3 py-1 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                          Utilitas Item PM Semua Mesin
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setBulkMenuOpen(false);
                            setBulkConfirmAction('on');
                          }}
                          className="w-full text-left px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/15 flex items-center gap-2 cursor-pointer font-medium"
                        >
                          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                          <span>Aktifkan Semua</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setBulkMenuOpen(false);
                            setBulkConfirmAction('off');
                          }}
                          className="w-full text-left px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] flex items-center gap-2 cursor-pointer font-medium"
                        >
                          <span className="w-2 h-2 rounded-full bg-slate-400 shrink-0" />
                          <span>Matikan Semua</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {canManagePlans && (
                  <TactileButton
                    variant="gold"
                    onClick={() => {
                      setPlanMulaiTouched(false);
                      setPlanFormBuildingId('');
                      setPlanForm({
                        lokasi: 'Mesin LBI 1',
                        mesin: '',
                        asset_id: null,
                        frekuensi: 'Bulanan',
                        hari_pelaksanaan: 'Bebas',
                        mulai_plan: null,
                        akhir_plan: null,
                        catatan: '',
                        wajib_foto: true,
                        is_active: true,
                      });
                      setPlanDrawerOpen(true);
                    }}
                    icon="plus"
                    iconVariant="sr"
                    className="px-3.5 py-2 text-xs shrink-0"
                  >
                    Tambah Plan PM
                  </TactileButton>
                )}
              </div>
            </div>

            {isAdminLevel && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-200 dark:border-slate-700/60">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { key: 'active', label: 'Plan Aktif', count: enrichedPlans.length },
                      { key: 'paused', label: 'Dijeda', count: pausedPlansCount },
                      { key: 'all', label: 'Semua Status', count: allEnrichedPlans.length },
                    ] as const
                  ).map((st) => {
                    const active = planStatusFilter === st.key;
                    return (
                      <button
                        key={st.key}
                        type="button"
                        onClick={() => setPlanStatusFilter(st.key)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors ${
                          active
                            ? st.key === 'paused'
                              ? 'bg-slate-200 dark:bg-slate-700 border-slate-400/70 dark:border-slate-500 text-slate-900 dark:text-slate-100'
                              : 'bg-sky-50 dark:bg-sky-500/15 border-sky-400/60 dark:border-sky-500/45 text-sky-800 dark:text-sky-300'
                            : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                        }`}
                      >
                        <span>{st.label}</span>
                        <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono tabular-nums bg-white/80 dark:bg-slate-900/70">
                          {st.count}
                        </span>
                      </button>
                    );
                  })}

                  <span className="h-4 w-px bg-slate-200 dark:bg-slate-700/80 mx-1 hidden sm:inline-block" />

                  {(
                    [
                      { key: 'all', label: 'Semua Item PM', count: itemPmCounts.all },
                      { key: 'on', label: 'Item PM ON', count: itemPmCounts.on },
                      { key: 'off', label: 'Item PM OFF', count: itemPmCounts.off },
                    ] as const
                  ).map((chip) => {
                    const active = planItemsFilter === chip.key;
                    return (
                      <button
                        key={chip.key}
                        type="button"
                        onClick={() => setPlanItemsFilter(chip.key)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors ${
                          active
                            ? chip.key === 'on'
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/50 text-emerald-800 dark:text-emerald-300'
                              : chip.key === 'off'
                                ? 'bg-slate-200/80 dark:bg-slate-700/80 border-slate-400/60 dark:border-slate-500 text-slate-800 dark:text-slate-100'
                                : 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/45 text-amber-800 dark:text-amber-300'
                            : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                        }`}
                      >
                        {chip.key === 'on' && (
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                        )}
                        {chip.key === 'off' && (
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-400 shrink-0" />
                        )}
                        <span>{chip.label}</span>
                        <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono tabular-nums bg-white/80 dark:bg-slate-900/70">
                          {chip.count}
                        </span>
                      </button>
                    );
                  })}

                  <span className="h-4 w-px bg-slate-200 dark:bg-slate-700/80 mx-1 hidden sm:inline-block" />

                  <button
                    type="button"
                    onClick={() => {
                      setPlanIncompleteLocOnly((prev) => {
                        const next = !prev;
                        if (next) setPlanBuildingFilter('all');
                        return next;
                      });
                    }}
                    title="Deteksi cepat mesin di Daftar Plan PM yang belum memiliki Gedung valid, Ruangan kosong, atau masih RM00"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors ${
                      planIncompleteLocOnly
                        ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                        : incompleteLocationPlansCount > 0
                          ? 'bg-rose-50 dark:bg-rose-500/12 border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300 hover:border-rose-400'
                          : 'bg-emerald-50 dark:bg-emerald-500/12 border-emerald-300/80 dark:border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    <FlaticonIcon
                      name={incompleteLocationPlansCount > 0 ? 'exclamation' : 'check-circle'}
                      variant="sr"
                      size="xs"
                    />
                    <span>Lokasi Belum Lengkap</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono tabular-nums ${
                        planIncompleteLocOnly
                          ? 'bg-white/20 text-white'
                          : incompleteLocationPlansCount > 0
                            ? 'bg-rose-500/20 text-rose-800 dark:text-rose-200'
                            : 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-200'
                      }`}
                    >
                      {incompleteLocationPlansCount}
                    </span>
                  </button>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Switch Item PM bekerja independen per mesin (OFF = Mode Cepat)
                </span>
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-hidden shadow-[var(--shadow-luxury-card)]">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-700/60 flex items-center justify-between text-xs">
              <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                {planStatusFilter === 'paused'
                  ? `Daftar Plan PM Dijeda (${filteredPlans.length} dari ${pausedPlansCount})`
                  : planStatusFilter === 'all'
                    ? `Semua Daftar Plan PM (${filteredPlans.length} dari ${allEnrichedPlans.length})`
                    : `Daftar Plan PM Aktif (${filteredPlans.length} dari ${enrichedPlans.length})`}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Pencarian mencakup Nama Mesin, Frekuensi, &amp; PIC/Shift terakhir
              </span>
            </div>
            {filteredPlans.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Tidak ada plan PM yang cocok dengan filter pencarian ini.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[calc(100vh-250px)] min-h-[380px] lenis-scroller">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-[#1e293b]">
                    <tr className="text-[#475569] dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/60">
                      <PmSortableTh
                        label="Kode"
                        sortKey="kode"
                        activeSort={planSort}
                        onSort={handlePlanSort}
                        className="px-3 py-2"
                      />
                      <PmSortableTh
                        label="Mesin / Equipment"
                        sortKey="mesin"
                        activeSort={planSort}
                        onSort={handlePlanSort}
                        className="px-3 py-2"
                      />
                      <PmSortableTh
                        label="Lokasi"
                        sortKey="lokasi"
                        activeSort={planSort}
                        onSort={handlePlanSort}
                        className="px-3 py-2"
                      />
                      <PmSortableTh
                        label="Frekuensi"
                        sortKey="frekuensi"
                        activeSort={planSort}
                        onSort={handlePlanSort}
                        align="center"
                        className="px-3 py-2"
                      />
                      <PmSortableTh
                        label="Aturan Hari"
                        sortKey="hari"
                        activeSort={planSort}
                        onSort={handlePlanSort}
                        className="px-3 py-2"
                      />
                      <PmSortableTh
                        label="PIC / Shift Terakhir"
                        sortKey="pic"
                        activeSort={planSort}
                        onSort={handlePlanSort}
                        className="px-3 py-2"
                      />
                      {isAdminLevel && (
                        <PmSortableTh
                          label="Item PM"
                          sortKey="item_pm"
                          activeSort={planSort}
                          onSort={handlePlanSort}
                          align="center"
                          className="px-3 py-2"
                        />
                      )}
                      <th className="text-right font-semibold px-3 py-2">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                    {filteredPlans.map((item) => {
                      const { plan, asset, assetCode, effFreq, pmItemsEnabled, picText, shiftText } = item;
                      const rowKey = asset?.id || plan.id;
                      return (
                      <tr key={plan.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.025]">
                        <td className="px-3 py-2 font-mono text-amber-700 dark:text-amber-300 font-semibold whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span>{plan.plan_code}</span>
                            {!plan.is_active && (
                              <StatusBadge tone="neutral" icon={false} label="Dijeda" />
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                            <HighlightText text={plan.mesin} query={planSearch} />
                          </p>
                          <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                            <HighlightText text={assetCode} query={planSearch} />
                          </p>
                        </td>
                        <td className="px-3 py-2 text-[#475569] dark:text-slate-400">
                          <p className="whitespace-nowrap font-medium text-slate-700 dark:text-slate-200">
                            {formatPmGroupDisplayLabel(plan.lokasi)}
                          </p>
                          {item.locationDisplay && (
                            <p
                              title={item.locationDisplay.fullLabel}
                              className={`text-[10px] truncate max-w-[210px] ${
                                item.locationAudit.isIncomplete
                                  ? 'text-rose-600 dark:text-rose-300'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <HighlightText text={item.locationDisplay.fullLabel} query={planSearch} />
                            </p>
                          )}
                          {isAdminLevel && item.locationAudit.isIncomplete && (
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span
                                title={item.locationAudit.reasons.join(', ')}
                                className="inline-flex items-center px-1.5 py-0.2 rounded text-[9.5px] font-semibold bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-300/75 dark:border-rose-500/35"
                              >
                                {item.locationAudit.missingBuilding
                                  ? 'Tanpa Gedung'
                                  : item.locationAudit.missingRoom || item.locationAudit.isRm00
                                    ? 'RM00 / Kosong'
                                    : 'Beda Gedung'}
                              </span>
                              {asset?.id && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPendingAssetCardId(asset.id);
                                    openTab({
                                      id: 'tab-master-asset',
                                      moduleKey: 'master_asset',
                                      title: '5. Alat / Mesin',
                                    });
                                  }}
                                  className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                                >
                                  Lengkapi →
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center whitespace-nowrap">
                          <PmFrequencyBadge frekuensi={effFreq} showShortCode />
                        </td>
                        <td className="px-3 py-2 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                          {plan.hari_pelaksanaan || 'Bebas'}
                        </td>
                        <td className="px-3 py-2 text-slate-700 dark:text-slate-300">
                          {picText || shiftText ? (
                            <span>
                              {picText || '—'}
                              {shiftText && (
                                <span className="ml-1.5 text-[10px] text-sky-700 dark:text-[#38bdf8] font-mono">
                                  ({shiftText})
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500">—</span>
                          )}
                        </td>
                        {isAdminLevel && (
                          <td className="px-3 py-2 text-center whitespace-nowrap">
                            <PmItemsToggleSwitch
                              compact
                              enabled={pmItemsEnabled}
                              disabled={Boolean(togglingRows[rowKey])}
                              onToggle={(next) => void handleToggleRowPmItems(item, next)}
                              ariaLabel={`Item PM ${plan.mesin}`}
                            />
                          </td>
                        )}
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {canOperate && (
                              <button
                                type="button"
                                onClick={() =>
                                  openPmChecklistTab({
                                    machineId: asset?.id || plan.asset_id || plan.mesin,
                                    machineName: asset?.asset_name || plan.mesin,
                                    assetCode: asset?.asset_code || plan.plan_code,
                                    lokasi: plan.lokasi,
                                    planId: plan.id,
                                    frekuensi: effFreq,
                                  })
                                }
                                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-amber-800 dark:text-amber-300 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[11px] font-medium cursor-pointer"
                              >
                                Checklist
                              </button>
                            )}
                            {isAdminLevel && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setChecklistFocus({
                                      assetId: asset?.id || plan.asset_id || null,
                                      machineName: asset?.asset_name || plan.mesin,
                                      lokasi: plan.lokasi,
                                      frekuensi: effFreq,
                                      nonce: Date.now(),
                                    });
                                    setSubTab('templates');
                                  }}
                                  title="Atur Master Item Checklist untuk Mesin & Frekuensi ini"
                                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[11px] font-medium cursor-pointer"
                                >
                                  Master Item
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPlanCopyModal({
                                      open: true,
                                      direction: item.templateCount > 0 ? 'push' : 'pull',
                                      ref: {
                                        assetId: asset?.id || plan.asset_id || null,
                                        planId: plan.id,
                                        machineName: asset?.asset_name || plan.mesin,
                                        lokasi: asset?.lokasi || plan.lokasi,
                                        frekuensi: effFreq,
                                      },
                                      nonce: Date.now(),
                                    })
                                  }
                                  title={
                                    item.templateCount > 0
                                      ? `Salin ${item.templateCount} item PM mesin ini ke mesin lain...`
                                      : 'Salin item PM dari mesin lain ke mesin ini'
                                  }
                                  className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-amber-800 dark:hover:text-amber-300 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[11px] font-medium cursor-pointer inline-flex items-center gap-1"
                                >
                                  <FlaticonIcon name="copy" size="xs" />
                                  <span>{item.templateCount > 0 ? 'Salin ke...' : 'Tarik Item'}</span>
                                </button>
                              </>
                            )}
                            {canManagePlans && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPlanMulaiTouched(false);
                                    setPlanFormBuildingId(
                                      resolveAssetBuildingId(
                                        asset || { lokasi: plan.lokasi },
                                        buildings,
                                        allRooms,
                                        areas
                                      )
                                    );
                                    setPlanForm({
                                      ...plan,
                                      frekuensi: effFreq as PmFrequency,
                                      catatan: stripLegacyFrequencyTag(plan.catatan),
                                    });
                                    setPlanDrawerOpen(true);
                                  }}
                                  title="Edit Plan"
                                  className="p-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
                                >
                                  <FlaticonIcon name="edit" size="xs" />
                                </button>
                                <button
                                  type="button"
                                  disabled={savePlan.isPending}
                                  onClick={() => void handleTogglePlanPause(plan, !plan.is_active)}
                                  aria-label={
                                    plan.is_active
                                      ? `Nonaktifkan / jeda sementara plan ${plan.plan_code}`
                                      : `Aktifkan kembali plan ${plan.plan_code}`
                                  }
                                  title={
                                    plan.is_active
                                      ? 'Nonaktifkan / Jeda sementara — sembunyikan dari jadwal bulanan, bisa diaktifkan kembali kapan saja'
                                      : 'Aktifkan kembali program plan PM ini ke jadwal aktif'
                                  }
                                  className={`p-1.5 rounded-lg border cursor-pointer ${
                                    plan.is_active
                                      ? 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-300 hover:border-amber-500/60'
                                      : 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25'
                                  }`}
                                >
                                  <FlaticonIcon name={plan.is_active ? 'eye-crossed' : 'eye'} size="xs" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDeleteConfirmState({
                                      target: {
                                        id: plan.id,
                                        plan_code: plan.plan_code,
                                        mesin: plan.mesin,
                                        lokasi: plan.lokasi,
                                        frekuensi: effFreq,
                                        catatan: plan.catatan,
                                        is_active: plan.is_active,
                                      },
                                      closeEditModal: false,
                                    })
                                  }
                                  aria-label={`Hapus program plan ${plan.plan_code} dari jadwal aktif`}
                                  title="Hapus dari daftar plan aktif (permanen — data History PM yang sudah pernah dikerjakan tetap aman)"
                                  className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-500/25 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                                >
                                  <FlaticonIcon name="trash" size="xs" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 2. CETAK QR A4 (Search Instan: Nama Mesin atau Kode Aset + Pilih)   */}
      {/* =================================================================== */}
      {subTab === 'qr_a4' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                <InstantSearchInput
                  value={qrSearch}
                  onChange={setQrSearch}
                  placeholder="Cari nama mesin atau kode aset (EQP / PM-...)..."
                  className="w-full sm:w-80"
                />
                <SearchableSelect
                  value={qrGroupFilter}
                  onChange={(val) => {
                    const nextG = (val || 'all') as 'all' | AssetLokasi;
                    setQrGroupFilter(nextG);
                    if (qrBuildingFilter !== 'all' && nextG !== 'all') {
                      const currB = activeBuildings.find((b) => b.id === qrBuildingFilter);
                      if (!currB || !doesBuildingBelongToPmGroup(currB, nextG)) {
                        setQrBuildingFilter('all');
                      }
                    }
                  }}
                  className="luxury-input px-3 py-1.5 rounded-xl text-xs min-w-[155px]"
                >
                  <option value="all">Semua Grup PM (4)</option>
                  {PM_CANONICAL_GROUPS.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </SearchableSelect>
                <SearchableSelect
                  value={effectiveQrBuildingFilter}
                  onChange={(val) => setQrBuildingFilter(val || 'all')}
                  className="luxury-input px-3 py-1.5 rounded-xl text-xs min-w-[200px]"
                >
                  <option value="all">Semua Gedung ({qrRelevantBuildings.length})</option>
                  {qrRelevantBuildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {formatBuildingDropdownLabel(b)}
                    </option>
                  ))}
                </SearchableSelect>
              </div>

              <TactileButton
                variant="gold"
                onClick={() => setQrPrintModalOpen(true)}
                disabled={selectedQrPlans.length === 0}
                icon="qrcode"
                iconVariant="sr"
                className="px-4 py-2 text-xs shrink-0"
              >
                {selectedQrCount > 0
                  ? `Cetak QR A4 Terpilih (${selectedQrCount})`
                  : `Cetak QR A4 (${filteredQrItems.length})`}
              </TactileButton>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-700/60 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSelectAllFilteredQr}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer"
                >
                  Pilih Semua Hasil ({filteredQrItems.length})
                </button>
                {selectedQrCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedQrPlanIds({})}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-red-700 dark:text-red-300 hover:border-rose-500/40 cursor-pointer"
                  >
                    Bersihkan Pilihan ({selectedQrCount})
                  </button>
                )}
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Centang mesin yang diinginkan untuk mencetaknya dalam satu lembar QR Jadwal A4
              </span>
            </div>
          </div>

          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-hidden shadow-[var(--shadow-luxury-card)]">
            {filteredQrItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Tidak ada mesin yang cocok dengan kata kunci &ldquo;{qrSearch}&rdquo;.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 p-3.5 max-h-[60vh] overflow-y-auto lenis-scroller">
                {filteredQrItems.map(({ plan, assetCode, effFreq }) => {
                  const checked = Boolean(selectedQrPlanIds[plan.id]);
                  return (
                    <label
                      key={plan.id}
                      className={`rounded-xl border p-3 flex items-start gap-2.5 cursor-pointer transition-colors ${
                        checked
                          ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40'
                          : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleQrSelection(plan.id)}
                        className="mt-0.5 w-4 h-4 accent-amber-600 dark:accent-[#f59e0b] cursor-pointer shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300 truncate">
                            <HighlightText text={assetCode} query={qrSearch} />
                          </span>
                          <StatusBadge tone="gold" icon={false} label={effFreq} />
                        </div>
                        <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                          <HighlightText text={plan.mesin} query={qrSearch} />
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {formatPmGroupDisplayLabel(plan.lokasi)} · {plan.plan_code} · {plan.hari_pelaksanaan || 'Bebas'}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 3. MASTER ITEM CHECKLIST PM PER FREKUENSI (ADMIN & SUPER ADMIN)      */}
      {/* =================================================================== */}
      {subTab === 'templates' && (
        <PmMasterChecklistManager
          key={checklistFocus ? `focus-${checklistFocus.nonce}` : 'default-manager'}
          assets={assets}
          plans={plans}
          templates={templates}
          initialAssetId={checklistFocus?.assetId}
          initialMachineName={checklistFocus?.machineName}
          initialLokasi={checklistFocus?.lokasi}
          initialFrekuensi={checklistFocus?.frekuensi}
        />
      )}

      {/* Modal Tambah / Edit Plan PM */}
      <DraggableModal
        open={planDrawerOpen && canManagePlans}
        onClose={() => setPlanDrawerOpen(false)}
        title={planForm.id ? 'Edit Rencana PM' : 'Tambah Rencana Preventive Maintenance'}
        icon="calendar-check"
        size="md"
        footerLeft={
          planForm.id ? (
            <TactileButton
              variant="danger"
              disabled={deletePlan.isPending}
              onClick={() => {
                if (!planForm.id) return;
                setDeleteConfirmState({
                  target: {
                    id: planForm.id,
                    plan_code: planForm.plan_code,
                    mesin: planForm.mesin,
                    lokasi: planForm.lokasi,
                    frekuensi: planForm.frekuensi,
                    catatan: planForm.catatan,
                    is_active: planForm.is_active,
                  },
                  closeEditModal: true,
                });
              }}
              icon="trash"
              className="px-3.5 py-2 text-xs"
            >
              Hapus
            </TactileButton>
          ) : undefined
        }
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setPlanDrawerOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={
                savePlan.isPending ||
                Boolean(
                  planForm.mulai_plan &&
                    planForm.akhir_plan &&
                    planForm.mulai_plan > planForm.akhir_plan
                )
              }
              onClick={async () => {
                if (!planForm.mesin?.trim() || !canManagePlans) return;
                const canonicalFreq = normalizePmFrequency(planForm.frekuensi, planForm.catatan);
                const finalMulaiPlan =
                  planForm.mulai_plan ||
                  (isMultiMonthFrequency(canonicalFreq) ? activePeriodFirstIso : null);
                try {
                  const saved = await savePlan.mutateAsync({
                    ...planForm,
                    frekuensi: canonicalFreq as PmFrequency,
                    mulai_plan: finalMulaiPlan,
                  });
                  setPlanDrawerOpen(false);
                  const nearestLabel = getNearestScheduleSummary({
                    frekuensi: canonicalFreq,
                    mulaiPlanIso: finalMulaiPlan,
                    refDateIso: activePeriodFirstIso,
                  });
                  const anchorMonthNum =
                    parseAnchorYearMonth(finalMulaiPlan)?.month ?? parsedPeriod.month;
                  const cycleText = isMultiMonthFrequency(canonicalFreq)
                    ? ` · Aktif: ${getActiveCycleMonthsPreview(canonicalFreq, anchorMonthNum).formatted}`
                    : '';
                  showRealtimeToast(
                    `Plan ${saved?.plan_code || planForm.plan_code || ''} (${canonicalFreq}) tersimpan · Jadwal terdekat: ${nearestLabel}${cycleText}`,
                    'success',
                    4200
                  );
                } catch (err: unknown) {
                  showRealtimeToast(
                    err instanceof Error ? err.message : 'Gagal menyimpan plan PM.',
                    'danger',
                    4500
                  );
                }
              }}
              icon="disk"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              Simpan Plan PM
            </TactileButton>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Pilih dari Master Aset (Opsional — Sinkron Otomatis)
            </label>
            <SearchableSelect
              value={planForm.asset_id || ''}
              recentKey="mesin"
              placeholder="-- Pilih Aset Master --"
              searchPlaceholder="Cari kode, nama mesin, atau area..."
              onChange={(val) => {
                const a = assets.find((x) => x.id === val);
                if (a) {
                  setPlanForm((s) => ({
                    ...s,
                    asset_id: a.id,
                    mesin: a.asset_name,
                    lokasi: resolveAssetPmGroup(a, buildings, allRooms, areas),
                  }));
                  setPlanFormBuildingId(resolveAssetBuildingId(a, buildings, allRooms, areas));
                } else {
                  setPlanForm((s) => ({ ...s, asset_id: null }));
                }
              }}
              options={[
                { value: '', label: '-- Pilih Aset Master --' },
                ...assets
                  .filter((a) => a.status !== 'Disposed')
                  .map((a) => buildAssetOption(a)),
              ]}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Gedung (Master Gedung)
            </label>
            <SearchableSelect
              value={planFormBuildingId}
              placeholder="-- Pilih Gedung --"
              onChange={(val) => {
                setPlanFormBuildingId(val);
                const b = activeBuildings.find((item) => item.id === val);
                if (b) {
                  const gedungArea = deriveAssetGedungAreaFromBuilding(b);
                  const isLbi2 = gedungArea.startsWith('LBI 2');
                  const isFacUtl =
                    /fac|utl|util/i.test(b.building_name) ||
                    (planForm.lokasi || '').startsWith('Fac');
                  const derivedLoc = isLbi2
                    ? isFacUtl
                      ? 'Fac & Utl LBI 2'
                      : 'Mesin LBI 2'
                    : isFacUtl
                      ? 'Fac & Utl LBI 1'
                      : 'Mesin LBI 1';
                  setPlanForm((s) => ({ ...s, lokasi: derivedLoc }));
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
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Mesin *</label>
            <input
              type="text"
              value={planForm.mesin || ''}
              onChange={(e) => setPlanForm((s) => ({ ...s, mesin: e.target.value }))}
              placeholder="Nama Mesin"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Frekuensi</label>
              <SearchableSelect
                value={normalizePmFrequency(planForm.frekuensi, planForm.catatan)}
                onChange={(val) => {
                  const nextFreq = val as PmCanonicalFrequency;
                  setPlanForm((s) => ({
                    ...s,
                    frekuensi: nextFreq as PmFrequency,
                    mulai_plan:
                      resolveSmartMulaiPlanOnFreqChange({
                        nextFreq,
                        currentMulaiPlan: s.mulai_plan,
                        activeYear: parsedPeriod.year,
                        activeMonth: parsedPeriod.month,
                        isUserCustomAnchor: planMulaiTouched,
                      }) || null,
                  }));
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                {FULL_FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </SearchableSelect>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Hari Pelaksanaan
              </label>
              <SearchableSelect
                value={planForm.hari_pelaksanaan || 'Bebas'}
                onChange={(val) => setPlanForm((s) => ({ ...s, hari_pelaksanaan: val }))}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                {planForm.hari_pelaksanaan &&
                  !HARI_OPTIONS.includes(planForm.hari_pelaksanaan) && (
                    <option value={planForm.hari_pelaksanaan}>
                      {planForm.hari_pelaksanaan}
                    </option>
                  )}
                {HARI_OPTIONS.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </SearchableSelect>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                {isMultiMonthFrequency(planForm.frekuensi)
                  ? 'Bulan Mulai / Tanggal Acuan'
                  : 'Mulai Plan (Opsional)'}
              </label>
              <input
                type="date"
                value={planForm.mulai_plan || ''}
                onChange={(e) => {
                  setPlanMulaiTouched(Boolean(e.target.value));
                  setPlanForm((s) => ({ ...s, mulai_plan: e.target.value || null }));
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Akhir Plan (Opsional)
              </label>
              <input
                type="date"
                value={planForm.akhir_plan || ''}
                onChange={(e) =>
                  setPlanForm((s) => ({ ...s, akhir_plan: e.target.value || null }))
                }
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
          </div>

          <PmMultiMonthCyclePreview
            frekuensi={normalizePmFrequency(planForm.frekuensi, planForm.catatan)}
            mulaiPlanIso={planForm.mulai_plan || null}
            activeYear={parsedPeriod.year}
            activeMonth={parsedPeriod.month}
            onChangeMulaiPlan={(nextIso) => {
              setPlanMulaiTouched(true);
              setPlanForm((s) => ({ ...s, mulai_plan: nextIso }));
            }}
          />
          {planForm.mulai_plan &&
            planForm.akhir_plan &&
            planForm.mulai_plan > planForm.akhir_plan && (
              <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/15 border border-rose-500/30 rounded-lg px-2.5 py-1.5">
                Tanggal Mulai Plan tidak boleh lebih besar dari Tanggal Akhir Plan.
              </p>
            )}
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Catatan</label>
            <input
              type="text"
              value={planForm.catatan || ''}
              onChange={(e) => setPlanForm((s) => ({ ...s, catatan: e.target.value }))}
              placeholder="Catatan tambahan (opsional)"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <label className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 flex items-center justify-between gap-3 cursor-pointer">
            <div className="space-y-0.5">
              <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] block">
                Wajib Upload Foto untuk Teknisi (Jadwal Ini)
              </span>
              <span className="text-[11px] text-[#475569] dark:text-slate-400 block">
                Matikan jika jadwal PM ini tidak mewajibkan Teknisi mengunggah foto per item.
              </span>
            </div>
            <input
              type="checkbox"
              checked={planForm.wajib_foto !== false}
              onChange={(e) => setPlanForm((s) => ({ ...s, wajib_foto: e.target.checked }))}
              className="w-4 h-4 accent-amber-600 dark:accent-[#f59e0b] cursor-pointer shrink-0"
            />
          </label>
        </div>
      </DraggableModal>

      {/* Modal Konfirmasi Aksi Massal Item PM */}
      <DraggableModal
        open={bulkConfirmAction !== null && isAdminLevel}
        onClose={() => setBulkConfirmAction(null)}
        title={
          bulkConfirmAction === 'on'
            ? 'Aktifkan Item PM untuk Semua Mesin?'
            : 'Matikan Item PM untuk Semua Mesin?'
        }
        icon="triangle-warning"
        size="sm"
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setBulkConfirmAction(null)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant={bulkConfirmAction === 'on' ? 'emerald' : 'gold'}
              disabled={togglePmItems.isPending}
              onClick={() => void handleConfirmBulkToggle()}
              icon="check"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              {togglePmItems.isPending
                ? 'Memproses...'
                : bulkConfirmAction === 'on'
                  ? 'Ya, Aktifkan Semua'
                  : 'Ya, Matikan Semua'}
            </TactileButton>
          </>
        }
      >
        <div className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
          {bulkConfirmAction === 'on' ? (
            <p>
              Seluruh mesin aktif akan menampilkan form <strong>checklist item PM lengkap</strong> saat teknisi melakukan input PM.
            </p>
          ) : (
            <p>
              Seluruh mesin aktif akan diset ke <strong>OFF (Mode Cepat: Shift &amp; Pelaksana)</strong>. Daftar item checklist PM yang sudah disusun <strong>tidak akan dihapus</strong> dan tetap aman di database.
            </p>
          )}
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Status saat ini: <strong className="text-emerald-700 dark:text-emerald-300">{itemPmCounts.on} ON</strong> ·{' '}
            <strong className="text-slate-700 dark:text-slate-200">{itemPmCounts.off} OFF</strong> dari {itemPmCounts.all} plan aktif.
          </p>
        </div>
      </DraggableModal>

      {/* Modal Copy Daftar Item PM Antar Mesin (Batch / Tarik) */}
      <PmCopyChecklistModal
        key={`pm-copy-plan-${planCopyModal.nonce}`}
        open={planCopyModal.open}
        onClose={() => setPlanCopyModal((s) => ({ ...s, open: false }))}
        direction={planCopyModal.direction}
        initialSource={planCopyModal.direction === 'push' ? planCopyModal.ref : null}
        initialTarget={planCopyModal.direction === 'pull' ? planCopyModal.ref : null}
        assetsProp={assets}
        plansProp={plans}
        templatesProp={templates}
      />

      {/* Modal Konfirmasi Hapus Program Plan PM (Soft Delete — History PM Tetap Aman) */}
      <PmPlanDeleteConfirmModal
        open={Boolean(deleteConfirmState)}
        plan={deleteConfirmState?.target || null}
        isDeleting={deletePlan.isPending}
        isPausing={savePlan.isPending}
        onClose={() => setDeleteConfirmState(null)}
        onConfirmDelete={handleConfirmSoftDeletePlan}
        onPauseInstead={
          deleteConfirmState?.target && deleteConfirmState.target.is_active !== false
            ? async () => {
                const { target, closeEditModal } = deleteConfirmState;
                const matched = plans.find((p) => p.id === target.id);
                if (matched) {
                  await handleTogglePlanPause(matched, false);
                } else {
                  await savePlan.mutateAsync({ id: target.id, is_active: false });
                  showRealtimeToast(
                    `Plan ${target.plan_code || ''} dijeda sementara — bisa diaktifkan kembali kapan saja.`,
                    'warning',
                    3800
                  );
                }
                setDeleteConfirmState(null);
                if (closeEditModal) setPlanDrawerOpen(false);
              }
            : null
        }
      />

      {/* Modal Cetak QR A4 */}
      <PmScheduleQrPrintModal
        open={qrPrintModalOpen}
        onClose={() => setQrPrintModalOpen(false)}
        periodeLabel={formatMonthYearId(currentPeriod)}
        lokasiFilter={
          selectedQrCount > 0
            ? `Pilihan (${selectedQrCount} Mesin)`
            : effectiveQrBuildingFilter === 'all'
              ? 'Semua Gedung'
              : buildings.find((b) => b.id === effectiveQrBuildingFilter)?.building_name || 'Gedung Terpilih'
        }
        plans={selectedQrPlans}
      />
    </div>
  );
};
