import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import {
  buildAssetOption,
  buildSparepartOption,
} from '../../lib/selectOptionBuilders';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { VirtualTable, type VirtualColumn } from '../../components/ui/VirtualTable';
import { SkeletonBlock } from '../../components/ui/SkeletonShimmer';
import { EmptyState } from '../../components/ui/EmptyState';
import { useTabStore, type WorkspaceTab } from '../../stores/useTabStore';
import { canEditWebCad, isOperationalRole } from '../../lib/rbac';
import { supabase } from '../../lib/supabase';
import {
  useLbiAreas,
  useLbiCadShapes,
  useLbiDeleteMasterSpec,
  useLbiImportLegacyJson,
  useLbiInspectionDetail,
  useLbiInspectionReports,
  useLbiItemsHealth,
  useLbiMasterSpecs,
  useLbiReplacementHistory,
  useLbiRoomLabels,
  useLbiSaveCadBatch,
  useLbiSubmitInspection,
  useLbiUpsertItem,
  useLbiUpsertMasterSpec,
  type LbiCadShape,
  type LbiInspectionReport,
  type LbiLayoutItemHealth,
  type LbiReplacementHistoryRow,
  type LbiRoomLabel,
  type UpsertLbiItemInput,
} from '../../hooks/useLayoutLbiQueries';
import { useAssets, useSpareparts } from '../../hooks/useCmmsQueries';
import { usePmPlans } from '../../hooks/useMaintenanceQueries';
import {
  CONDITION_META,
  LBI_LAYERS,
  LBI_LAYER_MAP,
  formatNumberId,
  getActionTypeLabel,
  getLayerLabel,
  type LbiAreaKey,
  type LbiConditionFilter,
  type LbiConditionStatus,
  type LbiLayerKey,
} from './lbiConstants';
import { LbiItemSymbol } from './lbiSymbols';
import {
  buildLayoutCanvasTitle,
  doorKeyPoints,
  doorSize,
  findNearestSnapEndpoint,
  getBrandWattKey,
  normalizeRoomKey,
  normalizeRotation,
} from './lbiGeometry';
import {
  LbiCanvasSvg,
  type CadSelectionItem,
  type CadToolMode,
  type LbiTypographyConfig,
} from './LbiCanvasSvg';
import { LbiItemDetailDrawer } from './LbiItemDetailDrawer';
import { LbiPrintModal } from './LbiPrintModal';
import {
  AddPointModal,
  AddRoomModal,
  MasterSpecPopulationModal,
  StartMonitoringModal,
  TypographyModal,
} from './LbiModals';

export type LayoutWorkspaceMode = 'view' | 'inspect' | 'cad';

interface InspectionDraftEntry {
  checked: boolean;
  condition_status: LbiConditionStatus;
  checklist_data: Record<string, unknown>;
  note: string;
}

interface CadSnapshot {
  shapes: LbiCadShape[];
  rooms: LbiRoomLabel[];
  items: LbiLayoutItemHealth[];
}

interface LayoutLbiModuleProps {
  parentTab: WorkspaceTab;
  initialMode?: LayoutWorkspaceMode;
  initialAreaKey?: LbiAreaKey;
  initialLayerKey?: LbiLayerKey;
}

const DEFAULT_TYPOGRAPHY: LbiTypographyConfig = {
  roomFontFamily: "'Inter', sans-serif",
  lampFontFamily: "'JetBrains Mono', ui-monospace, monospace",
  lampFontSize: 8,
  roomFontSize: 11,
  symbolScale: 1,
};

function getDefaultWibShift(): number {
  const wibHour = (new Date().getUTCHours() + 7) % 24;
  if (wibHour >= 7 && wibHour < 15) return 1;
  if (wibHour >= 15 && wibHour < 23) return 2;
  return 3;
}

function cloneSnapshot(snap: CadSnapshot): CadSnapshot {
  return {
    shapes: snap.shapes.map((s) => ({ ...s, points: (s.points || []).map((p) => ({ ...p })) })),
    rooms: snap.rooms.map((r) => ({ ...r })),
    items: snap.items.map((i) => ({ ...i, extra_props: { ...(i.extra_props || {}) } })),
  };
}

function snapValue(val: number, gridPx: number): number {
  if (!gridPx || gridPx <= 1) return Math.round(val);
  return Math.round(val / gridPx) * gridPx;
}

function isItemChanged(a: LbiLayoutItemHealth, b: LbiLayoutItemHealth): boolean {
  return (
    a.item_code !== b.item_code ||
    a.layer_key !== b.layer_key ||
    a.item_type !== b.item_type ||
    a.room_name !== b.room_name ||
    a.x_pct !== b.x_pct ||
    a.y_pct !== b.y_pct ||
    a.rotation !== b.rotation ||
    a.scale !== b.scale ||
    a.status !== b.status ||
    a.master_spec_id !== b.master_spec_id ||
    a.sparepart_id !== b.sparepart_id ||
    a.asset_id !== b.asset_id ||
    a.pm_plan_id !== b.pm_plan_id ||
    a.spec_name !== b.spec_name ||
    a.brand !== b.brand ||
    a.model !== b.model ||
    a.watt !== b.watt ||
    a.installed_at !== b.installed_at ||
    a.daily_hours !== b.daily_hours ||
    a.target_hours !== b.target_hours ||
    a.pcs !== b.pcs ||
    a.rusak_pcs !== b.rusak_pcs ||
    JSON.stringify(a.extra_props || {}) !== JSON.stringify(b.extra_props || {})
  );
}

export const LayoutLbiModule: React.FC<LayoutLbiModuleProps> = ({
  parentTab,
  initialMode = 'view',
  initialAreaKey = 'lbi1',
  initialLayerKey = 'penerangan',
}) => {
  const qc = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const canOpenCad = canEditWebCad(currentUser?.role);
  const canOperate = isOperationalRole(currentUser?.role);

  const [mode, setMode] = useState<LayoutWorkspaceMode>(
    initialMode === 'cad' && !canOpenCad ? 'view' : initialMode
  );
  const [selectedAreaKey, setSelectedAreaKey] = useState<LbiAreaKey>(initialAreaKey);
  const [visibleLayers, setVisibleLayers] = useState<Set<LbiLayerKey>>(
    () => new Set<LbiLayerKey>([initialLayerKey])
  );
  const [monLayers, setMonLayers] = useState<LbiLayerKey[]>([initialLayerKey]);

  // Filter & Popovers (persis LBI_App.html)
  const [conditionFilter, setConditionFilter] = useState<LbiConditionFilter>('all');
  const [roomFilter, setRoomFilter] = useState<string>('ALL');
  const [brandWattFilter, setBrandWattFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [showItemLabels, setShowItemLabels] = useState(true);
  const [showRoomLabels, setShowRoomLabels] = useState(true);
  const [hideAllPoints, setHideAllPoints] = useState(false);
  const [hiddenRoomsByArea, setHiddenRoomsByArea] = useState<Record<string, string[]>>({});
  const [openPopover, setOpenPopover] = useState<
    'merk' | 'legend' | 'label' | 'titik' | 'more' | null
  >(null);
  const [merkScopeAll, setMerkScopeAll] = useState(false);
  const [merkSearch, setMerkSearch] = useState('');
  const [titikRoomSearch, setTitikRoomSearch] = useState('');

  // Zoom & Pan (default 0.85 persis LBI_App.html)
  const [canvasZoom, setCanvasZoom] = useState(0.85);
  const [canvasPan, setCanvasPan] = useState({ x: 0, y: 0 });
  const resetCanvasView = useCallback(() => {
    setCanvasZoom(0.85);
    setCanvasPan({ x: 0, y: 0 });
  }, []);

  // Modals & Drawers
  const [detailItemId, setDetailItemId] = useState<string | null>(null);
  const [startMonModalOpen, setStartMonModalOpen] = useState(false);
  const [masterModalOpen, setMasterModalOpen] = useState(false);
  const [typoModalOpen, setTypoModalOpen] = useState(false);
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [addPointModal, setAddPointModal] = useState<{
    open: boolean;
    pos: { x_pct: number; y_pct: number } | null;
  }>({ open: false, pos: null });
  const [addRoomModalOpen, setAddRoomModalOpen] = useState(false);
  const [reportsDrawerOpen, setReportsDrawerOpen] = useState(false);
  const [reportsTab, setReportsTab] = useState<'inspections' | 'replacements'>('inspections');
  const [selectedReport, setSelectedReport] = useState<LbiInspectionReport | null>(null);

  // Toast mengambang atas (auto-dismiss)
  const [toastMsg, setToastMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  useEffect(() => {
    if (!toastMsg) return;
    const t = window.setTimeout(() => setToastMsg(null), toastMsg.type === 'ok' ? 4000 : 6000);
    return () => window.clearTimeout(t);
  }, [toastMsg]);

  // Tutup popover saat klik luar
  const popoverBarRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!openPopover) return;
    const onDocDown = (e: MouseEvent) => {
      if (popoverBarRef.current && !popoverBarRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [openPopover]);

  // State Mode Monitoring
  const [inspectShift, setInspectShift] = useState<number>(() => getDefaultWibShift());
  const [inspectNotes, setInspectNotes] = useState('');
  const [inspectDraft, setInspectDraft] = useState<Record<string, InspectionDraftEntry>>({});
  const [activeMonItemId, setActiveMonItemId] = useState<string | null>(null);

  // State Mode Web-CAD (Draft lokal + Undo/Redo + Magnet Snap + Grid Snap)
  const [cadTool, setCadTool] = useState<CadToolMode>('select');
  const [cadTargetLayer, setCadTargetLayer] = useState<LbiLayerKey>('penerangan');
  const [magnetSnap, setMagnetSnap] = useState(true);
  const [gridSnapPx, setGridSnapPx] = useState<number>(12); // default 12px (1/2 kotak grid 24px)
  const [cadSelections, setCadSelections] = useState<CadSelectionItem[]>([]);
  const [draftShapes, setDraftShapes] = useState<LbiCadShape[] | null>(null);
  const [draftRooms, setDraftRooms] = useState<LbiRoomLabel[] | null>(null);
  const [draftItems, setDraftItems] = useState<LbiLayoutItemHealth[] | null>(null);
  const [undoStack, setUndoStack] = useState<CadSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<CadSnapshot[]>([]);
  const [cadDirty, setCadDirty] = useState(false);
  const [savingCad, setSavingCad] = useState(false);
  const [savingMaster, setSavingMaster] = useState(false);
  const [groupRoomInput, setGroupRoomInput] = useState('');
  const [typographyOverride, setTypographyOverride] = useState<LbiTypographyConfig | null>(null);

  const backupRef = useRef<CadSnapshot | null>(null);
  const dragBaseRef = useRef<{ snapshot: CadSnapshot; undoPushed: boolean } | null>(null);

  // Queries & Mutations
  const { data: areas = [], isLoading: areasLoading } = useLbiAreas();
  const { data: allShapes = [], isLoading: shapesLoading } = useLbiCadShapes(null);
  const { data: allRooms = [] } = useLbiRoomLabels(null);
  const { data: allItems = [] } = useLbiItemsHealth(null);
  const { data: masterSpecs = [] } = useLbiMasterSpecs();
  const { data: inspectionReports = [], isLoading: reportsLoading } = useLbiInspectionReports(200);
  const { data: reportDetailItems = [], isLoading: reportDetailLoading } = useLbiInspectionDetail(
    selectedReport?.id
  );
  const { data: replacements = [], isLoading: replacementsLoading } = useLbiReplacementHistory(250);
  const { data: spareparts = [] } = useSpareparts();
  const { data: assets = [] } = useAssets();
  const { data: pmPlans = [] } = usePmPlans();

  const submitInspection = useLbiSubmitInspection();
  const saveCadBatch = useLbiSaveCadBatch();
  const upsertItem = useLbiUpsertItem();
  const upsertSpec = useLbiUpsertMasterSpec();
  const deleteSpec = useLbiDeleteMasterSpec();
  const importLegacyJson = useLbiImportLegacyJson();

  const activeArea = useMemo(
    () => areas.find((a) => a.area_key === selectedAreaKey) || areas[0] || null,
    [areas, selectedAreaKey]
  );

  const canvasW = activeArea?.canvas_width || 1320;
  const canvasH = activeArea?.canvas_height || 820;

  const activeTypography = useMemo<LbiTypographyConfig>(() => {
    if (typographyOverride) return typographyOverride;
    const t = activeArea?.typography || {};
    const extraScale = Number(
      (activeArea?.typography as Record<string, unknown> | undefined)?.symbolScale ?? 1
    );
    return {
      roomFontFamily: t.roomFontFamily || DEFAULT_TYPOGRAPHY.roomFontFamily,
      lampFontFamily: t.lampFontFamily || DEFAULT_TYPOGRAPHY.lampFontFamily,
      lampFontSize: Number(t.lampFontSize) || DEFAULT_TYPOGRAPHY.lampFontSize,
      roomFontSize: Number(t.roomFontSize) || DEFAULT_TYPOGRAPHY.roomFontSize,
      symbolScale: Number.isFinite(extraScale) && extraScale > 0 ? extraScale : 1,
    };
  }, [activeArea, typographyOverride]);

  const serverAreaShapes = useMemo(
    () => (activeArea ? allShapes.filter((s) => s.area_id === activeArea.id) : []),
    [allShapes, activeArea]
  );
  const serverAreaRooms = useMemo(
    () => (activeArea ? allRooms.filter((r) => r.area_id === activeArea.id) : []),
    [allRooms, activeArea]
  );
  const serverAreaItems = useMemo(
    () => (activeArea ? allItems.filter((i) => i.area_id === activeArea.id) : []),
    [allItems, activeArea]
  );

  // Active data (draft ketika Edit Layout aktif, server ketika View / Monitoring)
  const activeShapes = mode === 'cad' && draftShapes !== null ? draftShapes : serverAreaShapes;
  const activeRooms = mode === 'cad' && draftRooms !== null ? draftRooms : serverAreaRooms;
  const activeItems = mode === 'cad' && draftItems !== null ? draftItems : serverAreaItems;

  // Ref terbaru untuk akses aman di keyboard & drag handler tanpa stale closure
  const activeDataRef = useRef<CadSnapshot>({
    shapes: activeShapes,
    rooms: activeRooms,
    items: activeItems,
  });
  useEffect(() => {
    activeDataRef.current = { shapes: activeShapes, rooms: activeRooms, items: activeItems };
  }, [activeShapes, activeRooms, activeItems]);

  const hiddenRoomsSet = useMemo(() => {
    const key = activeArea?.area_key || 'lbi1';
    return new Set(hiddenRoomsByArea[key] || []);
  }, [hiddenRoomsByArea, activeArea]);

  const detailItem = useMemo(
    () => (detailItemId ? allItems.find((i) => i.id === detailItemId) || null : null),
    [allItems, detailItemId]
  );

  // Hitungan item per area (untuk badge di 3 tombol Area Row 1)
  const itemCountByAreaKey = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const ar of areas) {
      counts[ar.area_key] = allItems.filter(
        (it) => it.area_id === ar.id && visibleLayers.has(it.layer_key)
      ).length;
    }
    return counts;
  }, [areas, allItems, visibleLayers]);

  // Hitungan item per layer pada area aktif
  const itemCountByLayer = useMemo(() => {
    const counts: Record<LbiLayerKey, number> = {
      penerangan: 0,
      emg_lamp: 0,
      cctv: 0,
      panel_listrik: 0,
      ac_unit: 0,
      air_curtain: 0,
    };
    for (const it of activeItems) {
      counts[it.layer_key] = (counts[it.layer_key] || 0) + 1;
    }
    return counts;
  }, [activeItems]);

  // Daftar ruangan unik untuk dropdown filter & popover Titik
  const roomPointList = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of activeItems) {
      if (!visibleLayers.has(it.layer_key)) continue;
      const rn = normalizeRoomKey(it.room_name);
      map.set(rn, (map.get(rn) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [activeItems, visibleLayers]);

  const allRoomNames = useMemo(() => {
    const s = new Set<string>();
    for (const r of activeRooms) if (r.name) s.add(r.name);
    for (const it of activeItems) if (it.room_name) s.add(it.room_name);
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [activeRooms, activeItems]);

  // Breakdown Merk & Watt (untuk popover Row 3)
  const merkBreakdown = useMemo(() => {
    const src = merkScopeAll ? allItems : activeItems;
    const map = new Map<
      string,
      { key: string; brand: string; watt: string; layer: LbiLayerKey; count: number }
    >();
    for (const it of src) {
      if (!visibleLayers.has(it.layer_key)) continue;
      if (!merkScopeAll && hiddenRoomsSet.has(normalizeRoomKey(it.room_name))) continue;
      const key = getBrandWattKey(it);
      const cur = map.get(key) || {
        key,
        brand: (it.brand || 'Tanpa Merk').trim(),
        watt: (it.watt || it.model || '').trim(),
        layer: it.layer_key,
        count: 0,
      };
      cur.count += Math.max(1, Number(it.pcs) || 1);
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [merkScopeAll, allItems, activeItems, visibleLayers, hiddenRoomsSet]);

  const maxMerkCount = useMemo(
    () => Math.max(1, ...merkBreakdown.map((b) => b.count)),
    [merkBreakdown]
  );

  // Item terfilter untuk hitungan TOTAL / Normal / Warning / Mati-Rusak
  const baseFilteredItems = useMemo(() => {
    if (hideAllPoints) return [];
    const q = searchQuery.trim().toLowerCase();
    return activeItems.filter((it) => {
      if (!visibleLayers.has(it.layer_key)) return false;
      if (hiddenRoomsSet.has(normalizeRoomKey(it.room_name))) return false;
      if (roomFilter !== 'ALL' && normalizeRoomKey(it.room_name) !== roomFilter) return false;
      if (brandWattFilter !== 'ALL' && getBrandWattKey(it) !== brandWattFilter) return false;
      if (!q) return true;
      return (
        it.item_code.toLowerCase().includes(q) ||
        it.room_name.toLowerCase().includes(q) ||
        it.spec_name.toLowerCase().includes(q) ||
        it.brand.toLowerCase().includes(q) ||
        it.watt.toLowerCase().includes(q) ||
        (it.linked_asset_code || '').toLowerCase().includes(q)
      );
    });
  }, [
    hideAllPoints,
    activeItems,
    visibleLayers,
    hiddenRoomsSet,
    roomFilter,
    brandWattFilter,
    searchQuery,
  ]);

  const stats = useMemo(() => {
    let normal = 0;
    let warning = 0;
    let broken = 0;
    for (const it of baseFilteredItems) {
      if (it.effective_condition === 'broken') broken += 1;
      else if (it.effective_condition === 'warning') warning += 1;
      else if (it.effective_condition === 'normal') normal += 1;
    }
    return { total: baseFilteredItems.length, normal, warning, broken };
  }, [baseFilteredItems]);

  // Data Mode Monitoring (mendukung multi-layer sesuai modal Mulai Mode Monitoring)
  const monLayerSet = useMemo(() => new Set<LbiLayerKey>(monLayers), [monLayers]);

  const allMonItems = useMemo(
    () =>
      activeItems.filter(
        (it) => monLayerSet.has(it.layer_key) && !hiddenRoomsSet.has(normalizeRoomKey(it.room_name))
      ),
    [activeItems, monLayerSet, hiddenRoomsSet]
  );

  const visibleMonItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allMonItems.filter((it) => {
      if (roomFilter !== 'ALL' && normalizeRoomKey(it.room_name) !== roomFilter) return false;
      if (!q) return true;
      return (
        it.item_code.toLowerCase().includes(q) ||
        it.room_name.toLowerCase().includes(q) ||
        it.spec_name.toLowerCase().includes(q)
      );
    });
  }, [allMonItems, roomFilter, searchQuery]);

  const checkedItemIds = useMemo(() => {
    const s = new Set<string>();
    for (const [id, entry] of Object.entries(inspectDraft)) {
      if (entry.checked) s.add(id);
    }
    return s;
  }, [inspectDraft]);

  const inspectionOverrides = useMemo(() => {
    const m: Record<string, LbiConditionStatus> = {};
    for (const [id, entry] of Object.entries(inspectDraft)) {
      m[id] = entry.condition_status;
    }
    return m;
  }, [inspectDraft]);

  const monProgress = useMemo(() => {
    let checked = 0;
    for (const it of allMonItems) {
      if (inspectDraft[it.id]?.checked) checked += 1;
    }
    return { checked, total: allMonItems.length };
  }, [allMonItems, inspectDraft]);

  // Dirty guard tab Keep-Alive
  useEffect(() => {
    const dirty = cadDirty || (mode === 'inspect' && Object.keys(inspectDraft).length > 0);
    setTabDirty(parentTab.id, dirty);
  }, [cadDirty, mode, inspectDraft, parentTab.id, setTabDirty]);

  /* ==========================================================================
   * HELPERS NAVIGASI, LAYER, & MONITORING
   * ========================================================================== */
  const switchArea = (nextKey: LbiAreaKey) => {
    if (mode === 'cad' || mode === 'inspect') {
      setToastMsg({
        type: 'err',
        text: 'Selesaikan atau batalkan mode Edit Layout / Monitoring terlebih dahulu sebelum pindah area.',
      });
      return;
    }
    setRoomFilter('ALL');
    setBrandWattFilter('ALL');
    setTypographyOverride(null);
    setSelectedAreaKey(nextKey);
    resetCanvasView();
  };

  const toggleLayer = (key: LbiLayerKey) => {
    if (mode === 'inspect' && !monLayerSet.has(key)) return;
    setVisibleLayers((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        if (next.size > 1) next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const soloLayer = (key: LbiLayerKey) => {
    if (mode === 'inspect' && !monLayerSet.has(key)) return;
    setVisibleLayers(new Set([key]));
  };

  const selectAllLayers = () => {
    setVisibleLayers(new Set(LBI_LAYERS.map((l) => l.key)));
  };

  const toggleHiddenRoom = (roomName: string, hide: boolean) => {
    const ak = activeArea?.area_key || 'lbi1';
    setHiddenRoomsByArea((prev) => {
      const cur = new Set(prev[ak] || []);
      if (hide) cur.add(roomName);
      else cur.delete(roomName);
      return { ...prev, [ak]: Array.from(cur) };
    });
  };

  const setAllRoomsHidden = (hide: boolean) => {
    const ak = activeArea?.area_key || 'lbi1';
    setHiddenRoomsByArea((prev) => ({
      ...prev,
      [ak]: hide ? roomPointList.map((r) => r.name) : [],
    }));
  };

  const soloVisibleRoom = (roomName: string) => {
    const ak = activeArea?.area_key || 'lbi1';
    setHiddenRoomsByArea((prev) => ({
      ...prev,
      [ak]: roomPointList.filter((r) => r.name !== roomName).map((r) => r.name),
    }));
  };

  const handleConfirmStartMonitoring = (areaKey: LbiAreaKey, layers: LbiLayerKey[]) => {
    setStartMonModalOpen(false);
    setSelectedAreaKey(areaKey);
    setMonLayers(layers);
    setVisibleLayers(new Set(layers));
    setInspectDraft({});
    setInspectNotes('');
    setActiveMonItemId(null);
    setRoomFilter('ALL');
    setMode('inspect');
  };

  const updateInspectItem = (item: LbiLayoutItemHealth, patch: Partial<InspectionDraftEntry>) => {
    setInspectDraft((prev) => {
      const cur: InspectionDraftEntry = prev[item.id] ?? {
        checked: true,
        condition_status: item.effective_condition,
        checklist_data: {},
        note: '',
      };
      return { ...prev, [item.id]: { ...cur, ...patch } };
    });
  };

  const handleMarkAllMonVisibleNormal = () => {
    setInspectDraft((prev) => {
      const next = { ...prev };
      for (const it of visibleMonItems) {
        next[it.id] = {
          checked: true,
          condition_status: it.wear_pct >= 80 ? 'warning' : 'normal',
          checklist_data: next[it.id]?.checklist_data ?? {},
          note: next[it.id]?.note ?? '',
        };
      }
      return next;
    });
  };

  const handleSaveMonitoring = async () => {
    if (!activeArea) return;
    const payloadItems = allMonItems.map((it) => {
      const draft = inspectDraft[it.id];
      return {
        layout_item_id: it.id,
        condition_status: draft ? draft.condition_status : it.effective_condition,
        checked: Boolean(draft?.checked),
        checklist_data: draft?.checklist_data ?? {},
        wear_pct: it.wear_pct,
        note: draft?.note ?? '',
      };
    });
    if (!payloadItems.some((p) => p.checked)) {
      setToastMsg({
        type: 'err',
        text: 'Centang minimal 1 titik yang sudah diperiksa sebelum menyimpan hasil monitoring.',
      });
      return;
    }
    try {
      const res = await submitInspection.mutateAsync({
        area_id: activeArea.id,
        layer_key: monLayers.length === 1 ? monLayers[0] : 'all',
        shift: inspectShift,
        notes: inspectNotes.trim(),
        items: payloadItems,
      });
      setInspectDraft({});
      setInspectNotes('');
      setActiveMonItemId(null);
      setMode('view');
      setToastMsg({
        type: 'ok',
        text: `Laporan ${res.report_code} tersimpan (Normal: ${res.normal_count}, Warning: ${res.warning_count}, Rusak: ${res.broken_count}).`,
      });
    } catch (err) {
      setToastMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan hasil monitoring.',
      });
    }
  };

  const handleCancelMonitoring = () => {
    if (
      Object.keys(inspectDraft).length > 0 &&
      !window.confirm('Batalkan sesi monitoring? Ceklist yang belum disimpan akan dihapus.')
    ) {
      return;
    }
    setInspectDraft({});
    setInspectNotes('');
    setActiveMonItemId(null);
    setMode('view');
  };

  /* ==========================================================================
   * WEB-CAD: ENTER, UNDO/REDO, MOVE GROUP + MAGNET/GRID SNAP, SAVE & CANCEL
   * ========================================================================== */
  const pushUndoSnapshot = useCallback((snap?: CadSnapshot) => {
    const base = cloneSnapshot(snap ?? activeDataRef.current);
    if (!backupRef.current) {
      backupRef.current = cloneSnapshot(base);
    }
    setUndoStack((prev) => [...prev.slice(-79), base]);
    setRedoStack([]);
    setCadDirty(true);
  }, []);

  const enterEditLayout = () => {
    if (!canOpenCad) return;
    const snap = cloneSnapshot({
      shapes: serverAreaShapes,
      rooms: serverAreaRooms,
      items: serverAreaItems,
    });
    backupRef.current = cloneSnapshot(snap);
    setDraftShapes(snap.shapes);
    setDraftRooms(snap.rooms);
    setDraftItems(snap.items);
    setUndoStack([]);
    setRedoStack([]);
    setCadSelections([]);
    setCadTool('select');
    setCadDirty(false);
    setDetailItemId(null);
    setMode('cad');
  };

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [...r.slice(-79), cloneSnapshot(activeDataRef.current)]);
      setDraftShapes(last.shapes);
      setDraftRooms(last.rooms);
      setDraftItems(last.items);
      setCadDirty(true);
      return prev.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setUndoStack((u) => [...u.slice(-79), cloneSnapshot(activeDataRef.current)]);
      setDraftShapes(next.shapes);
      setDraftRooms(next.rooms);
      setDraftItems(next.items);
      setCadDirty(true);
      return prev.slice(0, -1);
    });
  }, []);

  const handleCancelEditLayout = () => {
    if (cadDirty && !window.confirm('Batalkan semua perubahan Web-CAD dan kembalikan denah awal?')) {
      return;
    }
    setDraftShapes(null);
    setDraftRooms(null);
    setDraftItems(null);
    setUndoStack([]);
    setRedoStack([]);
    setCadSelections([]);
    setCadDirty(false);
    setTypographyOverride(null);
    backupRef.current = null;
    setMode('view');
  };

  const handleSaveEditLayout = useCallback(async () => {
    if (!canOpenCad || !activeArea || savingCad) return;
    const cur = activeDataRef.current;

    // Pre-validasi duplikasi kode titik sebelum menyimpan batch CAD agar bebas partial save
    const seenCodes = new Set<string>();
    for (const it of cur.items) {
      const codeKey = it.item_code.trim().toUpperCase();
      if (!codeKey) {
        setToastMsg({ type: 'err', text: 'Ada titik dengan Kode / ID kosong. Lengkapi sebelum menyimpan.' });
        return;
      }
      if (seenCodes.has(codeKey)) {
        setToastMsg({
          type: 'err',
          text: `Duplikasi Kode Titik "${it.item_code}" terdeteksi di ${activeArea.title}. Gunakan kode unik sebelum menyimpan.`,
        });
        return;
      }
      seenCodes.add(codeKey);
    }

    setSavingCad(true);
    try {
      const backupItems = backupRef.current?.items || serverAreaItems;

      // 1. Simpan seluruh geometri partisi, label ruang, dan tipografi secara atomik
      const cadRes = await saveCadBatch.mutateAsync({
        area_id: activeArea.id,
        shapes: cur.shapes.map(({ id: _id, area_id: _aid, ...rest }, idx) => ({
          ...rest,
          flip: Boolean(rest.flip),
          sort_order: idx + 1,
        })),
        rooms: cur.rooms.map(({ id: _id, area_id: _aid, ...rest }, idx) => ({
          ...rest,
          sort_order: idx + 1,
        })),
        typography: typographyOverride
          ? {
              roomFontFamily: typographyOverride.roomFontFamily,
              lampFontFamily: typographyOverride.lampFontFamily,
              lampFontSize: typographyOverride.lampFontSize,
              roomFontSize: typographyOverride.roomFontSize,
              symbolScale: typographyOverride.symbolScale,
            }
          : null,
      });

      // 2. Sinkronkan diff titik komponen (tambah, ubah, hapus)
      const backupMap = new Map(backupItems.map((it) => [it.id, it]));
      const curIds = new Set(cur.items.map((it) => it.id));

      const deletedIds = backupItems
        .filter((b) => !curIds.has(b.id) && !b.id.startsWith('draft_item_'))
        .map((b) => b.id);

      const addedItems = cur.items.filter((it) => it.id.startsWith('draft_item_'));
      const modifiedItems = cur.items.filter((it) => {
        if (it.id.startsWith('draft_item_')) return false;
        const orig = backupMap.get(it.id);
        return orig ? isItemChanged(orig, it) : false;
      });

      if (deletedIds.length > 0) {
        const { error: delErr } = await supabase
          .from('lbi_layout_items')
          .delete()
          .in('id', deletedIds);
        if (delErr) throw delErr;
      }

      if (addedItems.length > 0) {
        const insertPayload = addedItems.map((it) => ({
          area_id: activeArea.id,
          layer_key: it.layer_key,
          item_code: it.item_code.trim(),
          item_type: it.item_type,
          room_name: it.room_name.trim(),
          x_pct: Math.min(100, Math.max(0, Number(it.x_pct))),
          y_pct: Math.min(100, Math.max(0, Number(it.y_pct))),
          rotation: Number(it.rotation) || 0,
          scale: Math.min(4, Math.max(0.3, Number(it.scale) || 1)),
          status: it.status || 'normal',
          master_spec_id: it.master_spec_id || null,
          sparepart_id: it.sparepart_id || null,
          asset_id: it.asset_id || null,
          pm_plan_id: it.pm_plan_id || null,
          spec_name: (it.spec_name || '').trim(),
          brand: (it.brand || '').trim(),
          model: (it.model || '').trim(),
          watt: (it.watt || '').trim(),
          installed_at: it.installed_at || new Date().toISOString().slice(0, 10),
          daily_hours: Math.min(24, Math.max(0, Number(it.daily_hours) || 16)),
          target_hours: Math.max(0, Number(it.target_hours) || 12000),
          pcs: Math.max(1, Math.round(Number(it.pcs) || 1)),
          rusak_pcs: Math.max(0, Math.round(Number(it.rusak_pcs) || 0)),
          extra_props: it.extra_props || {},
        }));
        const { error: insErr } = await supabase.from('lbi_layout_items').insert(insertPayload);
        if (insErr) throw insErr;
      }

      if (modifiedItems.length > 0) {
        await Promise.all(
          modifiedItems.map(async (it) => {
            const { error: updErr } = await supabase
              .from('lbi_layout_items')
              .update({
                layer_key: it.layer_key,
                item_code: it.item_code.trim(),
                item_type: it.item_type,
                room_name: it.room_name.trim(),
                x_pct: Math.min(100, Math.max(0, Number(it.x_pct))),
                y_pct: Math.min(100, Math.max(0, Number(it.y_pct))),
                rotation: Number(it.rotation) || 0,
                scale: Math.min(4, Math.max(0.3, Number(it.scale) || 1)),
                status: it.status || 'normal',
                master_spec_id: it.master_spec_id || null,
                sparepart_id: it.sparepart_id || null,
                asset_id: it.asset_id || null,
                pm_plan_id: it.pm_plan_id || null,
                spec_name: (it.spec_name || '').trim(),
                brand: (it.brand || '').trim(),
                model: (it.model || '').trim(),
                watt: (it.watt || '').trim(),
                installed_at: it.installed_at || new Date().toISOString().slice(0, 10),
                daily_hours: Math.min(24, Math.max(0, Number(it.daily_hours) || 16)),
                target_hours: Math.max(0, Number(it.target_hours) || 12000),
                pcs: Math.max(1, Math.round(Number(it.pcs) || 1)),
                rusak_pcs: Math.max(0, Math.round(Number(it.rusak_pcs) || 0)),
                extra_props: it.extra_props || {},
                updated_at: new Date().toISOString(),
              })
              .eq('id', it.id);
            if (updErr) throw updErr;
          })
        );
      }

      await qc.invalidateQueries({ queryKey: ['lbi_items'] });
      await qc.invalidateQueries({ queryKey: ['lbi_cad_shapes'] });
      await qc.invalidateQueries({ queryKey: ['lbi_room_labels'] });
      await qc.invalidateQueries({ queryKey: ['lbi_areas'] });

      setDraftShapes(null);
      setDraftRooms(null);
      setDraftItems(null);
      setUndoStack([]);
      setRedoStack([]);
      setCadSelections([]);
      setCadDirty(false);
      setTypographyOverride(null);
      backupRef.current = null;
      setMode('view');

      setToastMsg({
        type: 'ok',
        text: `Layout ${activeArea.title} tersimpan (${cadRes.shapes_saved} partisi, ${cadRes.rooms_saved} ruang, +${addedItems.length} / ~${modifiedItems.length} / -${deletedIds.length} titik).`,
      });
    } catch (err) {
      setToastMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan perubahan Web-CAD.',
      });
    } finally {
      setSavingCad(false);
    }
  }, [canOpenCad, activeArea, savingCad, serverAreaItems, saveCadBatch, typographyOverride, qc]);

  // Move Group handler (mendukung Grid Snap 6/12/24px + Magnet Snap dinding & pintu!)
  const handleCadMoveGroupStart = useCallback(() => {
    dragBaseRef.current = {
      snapshot: cloneSnapshot(activeDataRef.current),
      undoPushed: false,
    };
  }, []);

  const handleCadMoveGroup = useCallback(
    (
      targets: CadSelectionItem[],
      dxPx: number,
      dyPx: number,
      snapEndpoint: boolean,
      gridPx: number
    ): { snapPoint: { x: number; y: number } | null } => {
      const base = dragBaseRef.current;
      if (!base || targets.length === 0) return { snapPoint: null };

      if (!base.undoPushed) {
        base.undoPushed = true;
        pushUndoSnapshot(base.snapshot);
      }

      const targetKeySet = new Set(targets.map((t) => `${t.kind}:${t.id}`));
      let snapPoint: { x: number; y: number } | null = null;
      const single = targets.length === 1 ? targets[0] : null;

      // Untuk grup >1 objek, snap delta ke kelipatan gridPx agar jarak antar objek terjaga
      const groupDx = gridPx > 1 ? snapValue(dxPx, gridPx) : Math.round(dxPx);
      const groupDy = gridPx > 1 ? snapValue(dyPx, gridPx) : Math.round(dyPx);

      const nextShapes = base.snapshot.shapes.map((sh) => {
        if (!targetKeySet.has(`shape:${sh.id}`)) return sh;

        if (single && single.kind === 'shape' && single.id === sh.id) {
          if (sh.shape_type === 'door') {
            let nx = sh.x + dxPx;
            let ny = sh.y + dyPx;
            if (snapEndpoint) {
              const movedDoor = { ...sh, x: nx, y: ny };
              const kp = doorKeyPoints(movedDoor);
              const snEngsel = findNearestSnapEndpoint(
                kp.engsel.x,
                kp.engsel.y,
                base.snapshot.shapes,
                sh.id,
                14
              );
              const snKusen = findNearestSnapEndpoint(
                kp.kusen.x,
                kp.kusen.y,
                base.snapshot.shapes,
                sh.id,
                14
              );
              if (snEngsel) {
                nx = snEngsel.x;
                ny = snEngsel.y;
                snapPoint = snEngsel;
              } else if (snKusen) {
                nx += snKusen.x - kp.kusen.x;
                ny += snKusen.y - kp.kusen.y;
                snapPoint = snKusen;
              }
            }
            if (!snapPoint) {
              nx = snapValue(nx, gridPx);
              ny = snapValue(ny, gridPx);
            }
            return {
              ...sh,
              x: Math.min(canvasW, Math.max(0, nx)),
              y: Math.min(canvasH, Math.max(0, ny)),
            };
          }

          if (sh.shape_type === 'line') {
            let shiftX = dxPx;
            let shiftY = dyPx;
            if (snapEndpoint) {
              const sn1 = findNearestSnapEndpoint(
                sh.x1 + dxPx,
                sh.y1 + dyPx,
                base.snapshot.shapes,
                sh.id,
                14
              );
              const sn2 = findNearestSnapEndpoint(
                sh.x2 + dxPx,
                sh.y2 + dyPx,
                base.snapshot.shapes,
                sh.id,
                14
              );
              if (sn1) {
                shiftX = sn1.x - sh.x1;
                shiftY = sn1.y - sh.y1;
                snapPoint = sn1;
              } else if (sn2) {
                shiftX = sn2.x - sh.x2;
                shiftY = sn2.y - sh.y2;
                snapPoint = sn2;
              }
            }
            if (!snapPoint) {
              const nx1 = snapValue(sh.x1 + dxPx, gridPx);
              const ny1 = snapValue(sh.y1 + dyPx, gridPx);
              shiftX = nx1 - sh.x1;
              shiftY = ny1 - sh.y1;
            }
            return {
              ...sh,
              x1: sh.x1 + shiftX,
              y1: sh.y1 + shiftY,
              x2: sh.x2 + shiftX,
              y2: sh.y2 + shiftY,
            };
          }

          if (sh.shape_type === 'rect') {
            let nx = sh.x + dxPx;
            let ny = sh.y + dyPx;
            if (snapEndpoint) {
              const sn = findNearestSnapEndpoint(nx, ny, base.snapshot.shapes, sh.id, 14);
              if (sn) {
                nx = sn.x;
                ny = sn.y;
                snapPoint = sn;
              }
            }
            if (!snapPoint) {
              nx = snapValue(nx, gridPx);
              ny = snapValue(ny, gridPx);
            }
            return { ...sh, x: nx, y: ny };
          }

          return {
            ...sh,
            points: (sh.points || []).map((p) => ({ x: p.x + groupDx, y: p.y + groupDy })),
          };
        }

        // Multi-select move shape
        if (sh.shape_type === 'line') {
          return {
            ...sh,
            x1: sh.x1 + groupDx,
            y1: sh.y1 + groupDy,
            x2: sh.x2 + groupDx,
            y2: sh.y2 + groupDy,
          };
        }
        if (sh.shape_type === 'pencil') {
          return {
            ...sh,
            points: (sh.points || []).map((p) => ({ x: p.x + groupDx, y: p.y + groupDy })),
          };
        }
        return { ...sh, x: sh.x + groupDx, y: sh.y + groupDy };
      });

      const nextRooms = base.snapshot.rooms.map((rm) => {
        if (!targetKeySet.has(`room:${rm.id}`)) return rm;
        const baseX = (rm.x_pct / 100) * canvasW;
        const baseY = (rm.y_pct / 100) * canvasH;
        const nx = single ? snapValue(baseX + dxPx, gridPx) : baseX + groupDx;
        const ny = single ? snapValue(baseY + dyPx, gridPx) : baseY + groupDy;
        return {
          ...rm,
          x_pct: Number((Math.min(100, Math.max(0, (nx / canvasW) * 100))).toFixed(2)),
          y_pct: Number((Math.min(100, Math.max(0, (ny / canvasH) * 100))).toFixed(2)),
        };
      });

      const nextItems = base.snapshot.items.map((it) => {
        if (!targetKeySet.has(`item:${it.id}`)) return it;
        const baseX = (it.x_pct / 100) * canvasW;
        const baseY = (it.y_pct / 100) * canvasH;
        const nx = single ? snapValue(baseX + dxPx, gridPx) : baseX + groupDx;
        const ny = single ? snapValue(baseY + dyPx, gridPx) : baseY + groupDy;
        return {
          ...it,
          x_pct: Number((Math.min(100, Math.max(0, (nx / canvasW) * 100))).toFixed(2)),
          y_pct: Number((Math.min(100, Math.max(0, (ny / canvasH) * 100))).toFixed(2)),
        };
      });

      setDraftShapes(nextShapes);
      setDraftRooms(nextRooms);
      setDraftItems(nextItems);
      return { snapPoint };
    },
    [canvasW, canvasH, pushUndoSnapshot]
  );

  const handleCadMoveGroupEnd = useCallback(() => {
    dragBaseRef.current = null;
  }, []);

  const handleCadResizeDoor = useCallback(
    (shapeId: string, nextSize: number) => {
      const base = dragBaseRef.current;
      if (base && !base.undoPushed) {
        base.undoPushed = true;
        pushUndoSnapshot(base.snapshot);
      }
      setDraftShapes((prev) =>
        (prev ?? activeDataRef.current.shapes).map((s) =>
          s.id === shapeId ? { ...s, size: nextSize } : s
        )
      );
      setCadDirty(true);
    },
    [pushUndoSnapshot]
  );

  const handleCadCreateShape = useCallback(
    (shape: Omit<LbiCadShape, 'id' | 'area_id'>) => {
      if (!activeArea) return;
      pushUndoSnapshot();
      const created: LbiCadShape = {
        ...shape,
        id: `local_sh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        area_id: activeArea.id,
      };
      setDraftShapes((prev) => [...(prev ?? activeDataRef.current.shapes), created]);
      setCadSelections([{ kind: 'shape', id: created.id }]);
    },
    [activeArea, pushUndoSnapshot]
  );

  const handleCadDeleteShape = useCallback(
    (shapeId: string) => {
      pushUndoSnapshot();
      setDraftShapes((prev) =>
        (prev ?? activeDataRef.current.shapes).filter((s) => s.id !== shapeId)
      );
      setCadSelections((prev) => prev.filter((s) => !(s.kind === 'shape' && s.id === shapeId)));
    },
    [pushUndoSnapshot]
  );

  const deleteSelections = useCallback(
    (targets: CadSelectionItem[]) => {
      if (targets.length === 0) return;
      pushUndoSnapshot();
      const shapeIds = new Set(targets.filter((t) => t.kind === 'shape').map((t) => t.id));
      const roomIds = new Set(targets.filter((t) => t.kind === 'room').map((t) => t.id));
      const itemIds = new Set(targets.filter((t) => t.kind === 'item').map((t) => t.id));

      if (shapeIds.size > 0) {
        setDraftShapes((prev) =>
          (prev ?? activeDataRef.current.shapes).filter((s) => !shapeIds.has(s.id))
        );
      }
      if (roomIds.size > 0) {
        setDraftRooms((prev) =>
          (prev ?? activeDataRef.current.rooms).filter((r) => !roomIds.has(r.id))
        );
      }
      if (itemIds.size > 0) {
        setDraftItems((prev) =>
          (prev ?? activeDataRef.current.items).filter((i) => !itemIds.has(i.id))
        );
      }
      setCadSelections([]);
    },
    [pushUndoSnapshot]
  );

  const updateSelectedShape = (shapeId: string, patch: Partial<LbiCadShape>) => {
    pushUndoSnapshot();
    setDraftShapes((prev) =>
      (prev ?? activeDataRef.current.shapes).map((s) => (s.id === shapeId ? { ...s, ...patch } : s))
    );
  };

  const updateSelectedRoom = (roomId: string, patch: Partial<LbiRoomLabel>) => {
    pushUndoSnapshot();
    setDraftRooms((prev) =>
      (prev ?? activeDataRef.current.rooms).map((r) => (r.id === roomId ? { ...r, ...patch } : r))
    );
  };

  const updateSelectedItem = (itemId: string, patch: Partial<LbiLayoutItemHealth>) => {
    pushUndoSnapshot();
    setDraftItems((prev) =>
      (prev ?? activeDataRef.current.items).map((it) => (it.id === itemId ? { ...it, ...patch } : it))
    );
  };

  const updateManyItems = (itemIds: ReadonlySet<string>, updater: (it: LbiLayoutItemHealth) => LbiLayoutItemHealth) => {
    pushUndoSnapshot();
    setDraftItems((prev) =>
      (prev ?? activeDataRef.current.items).map((it) => (itemIds.has(it.id) ? updater(it) : it))
    );
  };

  const handleAddRoomLabel = (name: string, fontSize: number, rotation: number) => {
    if (!activeArea) return;
    pushUndoSnapshot();
    const created: LbiRoomLabel = {
      id: `local_rm_${Date.now()}`,
      area_id: activeArea.id,
      label_code: `rm_${Date.now()}`,
      name,
      x_pct: 50,
      y_pct: 50,
      custom_font_size: fontSize,
      rotation,
      sort_order: activeRooms.length + 1,
    };
    setDraftRooms((prev) => [...(prev ?? activeDataRef.current.rooms), created]);
    setCadSelections([{ kind: 'room', id: created.id }]);
    setCadTool('select');
  };

  const handleConfirmAddPoint = async (input: UpsertLbiItemInput) => {
    if (!activeArea) return;
    if (mode === 'cad') {
      pushUndoSnapshot();
      const draftId = `draft_item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const nowIso = new Date().toISOString();
      const draftItem: LbiLayoutItemHealth = {
        id: draftId,
        area_id: activeArea.id,
        area_key: activeArea.area_key,
        area_title: activeArea.title,
        area_gedung: activeArea.gedung,
        layer_key: input.layer_key,
        item_code: input.item_code,
        item_type: input.item_type,
        room_name: input.room_name,
        x_pct: input.x_pct,
        y_pct: input.y_pct,
        rotation: input.rotation ?? 0,
        scale: input.scale ?? 1,
        status: input.status ?? 'normal',
        master_spec_id: input.master_spec_id ?? null,
        master_spec_code: null,
        master_spec_name: input.spec_name ?? null,
        sparepart_id: input.sparepart_id ?? null,
        sparepart_code: null,
        sparepart_name: null,
        sparepart_stock: null,
        sparepart_unit: null,
        asset_id: input.asset_id ?? null,
        linked_asset_code: null,
        linked_asset_name: null,
        linked_asset_status: null,
        pm_plan_id: input.pm_plan_id ?? null,
        linked_pm_plan_code: null,
        linked_pm_frekuensi: null,
        spec_name: input.spec_name ?? '',
        brand: input.brand ?? '',
        model: input.model ?? '',
        watt: input.watt ?? '',
        installed_at: input.installed_at || nowIso.slice(0, 10),
        daily_hours: input.daily_hours ?? 16,
        target_hours: input.target_hours ?? 12000,
        effective_target_hours: input.target_hours ?? 12000,
        pcs: input.pcs ?? 1,
        rusak_pcs: input.rusak_pcs ?? 0,
        extra_props: input.extra_props ?? {},
        jam_terpakai: 0,
        wear_pct: 0,
        effective_condition: input.status ?? 'normal',
        created_at: nowIso,
        updated_at: nowIso,
      };
      setDraftItems((prev) => [...(prev ?? activeDataRef.current.items), draftItem]);
      setVisibleLayers((prev) => new Set(prev).add(input.layer_key));
      setCadSelections([{ kind: 'item', id: draftId }]);
      setAddPointModal({ open: false, pos: null });
      return;
    }

    try {
      await upsertItem.mutateAsync(input);
      setVisibleLayers((prev) => new Set(prev).add(input.layer_key));
      setAddPointModal({ open: false, pos: null });
      setToastMsg({ type: 'ok', text: `Titik ${input.item_code} berhasil ditambahkan ke denah.` });
    } catch (err) {
      setToastMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menambah titik komponen.',
      });
    }
  };

  // Keyboard shortcuts Web-CAD (persis LBI_App.html: Ctrl+A/Z/Y/S, Delete, Arrow, R/Shift+R, Esc)
  useEffect(() => {
    if (mode !== 'cad') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveEditLayout();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        const cur = activeDataRef.current;
        const allSel: CadSelectionItem[] = [
          ...cur.shapes.map((s) => ({ kind: 'shape' as const, id: s.id })),
          ...cur.rooms.map((r) => ({ kind: 'room' as const, id: r.id })),
          ...cur.items
            .filter(
              (it) =>
                visibleLayers.has(it.layer_key) && !hiddenRoomsSet.has(normalizeRoomKey(it.room_name))
            )
            .map((it) => ({ kind: 'item' as const, id: it.id })),
        ];
        setCadSelections(allSel);
        return;
      }
      if (e.key === 'Escape') {
        setCadSelections([]);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && cadSelections.length > 0) {
        e.preventDefault();
        deleteSelections(cadSelections);
        return;
      }
      if (
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight') &&
        cadSelections.length > 0
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : gridSnapPx > 1 ? gridSnapPx : 1;
        const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
        const dy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;
        handleCadMoveGroupStart();
        handleCadMoveGroup(cadSelections, dx, dy, false, 0);
        handleCadMoveGroupEnd();
        return;
      }
      if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey && cadSelections.length > 0) {
        e.preventDefault();
        const dir = e.shiftKey ? -1 : 1;
        const itemIds = new Set(cadSelections.filter((s) => s.kind === 'item').map((s) => s.id));
        const shapeIds = new Set(cadSelections.filter((s) => s.kind === 'shape').map((s) => s.id));
        pushUndoSnapshot();
        if (itemIds.size > 0) {
          setDraftItems((prev) =>
            (prev ?? activeDataRef.current.items).map((it) =>
              itemIds.has(it.id) ? { ...it, rotation: normalizeRotation((it.rotation || 0) + 15 * dir) } : it
            )
          );
        }
        if (shapeIds.size > 0) {
          setDraftShapes((prev) =>
            (prev ?? activeDataRef.current.shapes).map((sh) =>
              shapeIds.has(sh.id) && sh.shape_type === 'door'
                ? { ...sh, rotation: (((Number(sh.rotation) || 0) + 90 * dir) % 360 + 360) % 360 }
                : sh
            )
          );
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    mode,
    cadSelections,
    gridSnapPx,
    visibleLayers,
    hiddenRoomsSet,
    handleUndo,
    handleRedo,
    handleSaveEditLayout,
    deleteSelections,
    handleCadMoveGroupStart,
    handleCadMoveGroup,
    handleCadMoveGroupEnd,
    pushUndoSnapshot,
  ]);

  /* ==========================================================================
   * MASTER SPEC BATCH SAVE, TYPOGRAPHY PERSIST, & EXPORT JSON
   * ========================================================================== */
  const handleSaveMasterBatch = async (
    rows: {
      localId: string;
      id?: string;
      spec_code: string;
      layer_key: LbiLayerKey;
      name: string;
      brand: string;
      watt: string;
      item_type: string;
      target_hours: number;
      kode_part: string;
      sparepart_id: string | null;
    }[],
    deletedIds: string[]
  ) => {
    if (!canOpenCad) return;
    setSavingMaster(true);
    try {
      for (const delId of deletedIds) {
        await deleteSpec.mutateAsync(delId);
      }
      for (const row of rows) {
        if (!row.name.trim()) continue;
        await upsertSpec.mutateAsync({
          id: row.id,
          spec_code: row.spec_code || `SPEC_${Date.now()}`,
          layer_key: row.layer_key,
          name: row.name.trim(),
          item_type: row.item_type,
          brand: row.brand.trim(),
          watt: row.watt.trim(),
          target_hours: row.target_hours,
          sparepart_id: row.sparepart_id,
          kode_part: row.kode_part.trim(),
        });
      }
      setToastMsg({ type: 'ok', text: 'Master spesifikasi berhasil disimpan ke Supabase.' });
    } catch (err) {
      setToastMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan master spesifikasi.',
      });
    } finally {
      setSavingMaster(false);
    }
  };

  const handleImportJson = async (payload: Record<string, unknown>, replaceExisting: boolean) => {
    if (!canOpenCad) return;
    try {
      const res = await importLegacyJson.mutateAsync({ payload, replaceExisting });
      setToastMsg({
        type: 'ok',
        text: `Impor selesai: ${res.specs_imported} master, ${res.shapes_imported} partisi, ${res.rooms_imported} ruang, ${res.items_imported} titik.`,
      });
    } catch (err) {
      setToastMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengimpor JSON denah.',
      });
    }
  };

  const handlePersistTypography = async (next: LbiTypographyConfig) => {
    if (!canOpenCad || !activeArea) return;
    try {
      const { error } = await supabase
        .from('lbi_areas')
        .update({
          typography: {
            roomFontFamily: next.roomFontFamily,
            lampFontFamily: next.lampFontFamily,
            lampFontSize: next.lampFontSize,
            roomFontSize: next.roomFontSize,
            symbolScale: next.symbolScale,
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', activeArea.id);
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ['lbi_areas'] });
      setToastMsg({ type: 'ok', text: 'Tipografi global berhasil disimpan.' });
    } catch (err) {
      setToastMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan tipografi.',
      });
    }
  };

  const handleExportJson = () => {
    const areasObj: Record<string, unknown> = {};
    for (const ar of areas) {
      areasObj[ar.area_key] = {
        title: ar.title,
        gedung: ar.gedung,
        shapes: allShapes
          .filter((s) => s.area_id === ar.id)
          .map((s) => ({
            id: s.shape_code,
            type: s.shape_type,
            x: s.x,
            y: s.y,
            w: s.w,
            h: s.h,
            x1: s.x1,
            y1: s.y1,
            x2: s.x2,
            y2: s.y2,
            size: s.size,
            rotation: s.rotation,
            flip: Boolean(s.flip),
            points: s.points,
            stroke: s.stroke,
            strokeWidth: s.stroke_width,
            fill: s.fill,
            dashed: s.dashed,
          })),
        rooms: allRooms
          .filter((r) => r.area_id === ar.id)
          .map((r) => ({
            id: r.label_code,
            name: r.name,
            x: r.x_pct,
            y: r.y_pct,
            customFontSize: r.custom_font_size,
            rotation: r.rotation,
          })),
        items: allItems
          .filter((i) => i.area_id === ar.id)
          .map((i) => ({
            id: i.item_code,
            layer: i.layer_key,
            type: i.item_type,
            room: i.room_name,
            x: i.x_pct,
            y: i.y_pct,
            rotation: i.rotation,
            scale: i.scale,
            status: i.status,
            brand: i.brand,
            watt: i.watt,
            specName: i.spec_name,
            installedAt: i.installed_at,
            dailyHours: i.daily_hours,
            targetHours: i.target_hours,
            pcs: i.pcs,
            rusakPcs: i.rusak_pcs,
            extraProps: i.extra_props,
          })),
      };
    }
    const blob = new Blob(
      [
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            masterLamps: masterSpecs,
            areas: areasObj,
          },
          null,
          2
        ),
      ],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lbi_layout_lighting_db_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  /* ==========================================================================
   * DERIVED SELECTIONS UNTUK PANEL KANAN WEB-CAD
   * ========================================================================== */
  const singleSelection = cadSelections.length === 1 ? cadSelections[0] : null;
  const selectedShapeObj = useMemo(
    () =>
      singleSelection?.kind === 'shape'
        ? activeShapes.find((s) => s.id === singleSelection.id) || null
        : null,
    [singleSelection, activeShapes]
  );
  const selectedRoomObj = useMemo(
    () =>
      singleSelection?.kind === 'room'
        ? activeRooms.find((r) => r.id === singleSelection.id) || null
        : null,
    [singleSelection, activeRooms]
  );
  const selectedItemObj = useMemo(
    () =>
      singleSelection?.kind === 'item'
        ? activeItems.find((i) => i.id === singleSelection.id) || null
        : null,
    [singleSelection, activeItems]
  );

  const selectedItemsGroup = useMemo(() => {
    const ids = new Set(cadSelections.filter((s) => s.kind === 'item').map((s) => s.id));
    return activeItems.filter((i) => ids.has(i.id));
  }, [cadSelections, activeItems]);

  const groupScalePct = useMemo(() => {
    if (selectedItemsGroup.length === 0) return 100;
    return Math.round((Number(selectedItemsGroup[0].scale) || 1) * 100);
  }, [selectedItemsGroup]);

  const groupRotationDeg = useMemo(() => {
    if (selectedItemsGroup.length === 0) return 0;
    return normalizeRotation(selectedItemsGroup[0].rotation || 0);
  }, [selectedItemsGroup]);

  // Kolom VirtualTable untuk Drawer Laporan & Riwayat
  const inspectionColumns = useMemo<VirtualColumn<LbiInspectionReport>[]>(
    () => [
      {
        key: 'code',
        header: 'Kode Laporan',
        width: '130px',
        sortValue: (r) => r.report_code || '',
        filterValue: (r) => r.report_code || '',
        render: (r) => <span className="font-mono font-semibold text-amber-800 dark:text-amber-300">{r.report_code}</span>,
      },
      {
        key: 'date',
        header: 'Tanggal / Shift',
        width: '120px',
        sortValue: (r) => `${r.inspection_date} S${r.shift}`,
        filterValue: (r) => `${r.inspection_date} S${r.shift}`,
        render: (r) => (
          <span className="text-xs tabular-nums">
            {r.inspection_date} · S{r.shift}
          </span>
        ),
      },
      {
        key: 'area',
        header: 'Area & Layer',
        width: '170px',
        sortValue: (r) => `${r.lbi_areas?.title || ''} ${getLayerLabel(r.layer_key)}`,
        filterValue: (r) => `${r.lbi_areas?.title || ''} ${getLayerLabel(r.layer_key)}`,
        render: (r) => (
          <span className="text-xs">
            {r.lbi_areas?.title || '-'} · {getLayerLabel(r.layer_key)}
          </span>
        ),
      },
      {
        key: 'inspector',
        header: 'Pemeriksa',
        width: '130px',
        sortValue: (r) => r.inspector_name || '',
        filterValue: (r) => r.inspector_name || '',
        render: (r) => <span className="text-xs text-slate-700 dark:text-slate-300">{r.inspector_name}</span>,
      },
      {
        key: 'summary',
        header: 'N / W / R',
        width: '130px',
        sortValue: (r) => r.broken_count * 10000 + r.warning_count * 100 + r.normal_count,
        filterValue: (r) => `${r.normal_count} / ${r.warning_count} / ${r.broken_count}`,
        render: (r) => (
          <span className="font-mono text-xs tabular-nums">
            <span className="text-emerald-700 dark:text-emerald-400">{r.normal_count}</span> /{' '}
            <span className="text-amber-800 dark:text-amber-300">{r.warning_count}</span> /{' '}
            <span className="text-rose-600 dark:text-rose-400">{r.broken_count}</span>
          </span>
        ),
      },
    ],
    []
  );

  const replacementColumns = useMemo<VirtualColumn<LbiReplacementHistoryRow>[]>(
    () => [
      {
        key: 'date',
        header: 'Tanggal',
        width: '100px',
        sortValue: (r) => r.replaced_at || '',
        filterValue: (r) => r.replaced_at.slice(0, 10),
        render: (r) => <span className="font-mono text-xs tabular-nums">{r.replaced_at.slice(0, 10)}</span>,
      },
      {
        key: 'code',
        header: 'Kode & Aksi',
        width: '160px',
        sortValue: (r) => r.replacement_code || '',
        filterValue: (r) => `${r.replacement_code} ${getActionTypeLabel(r.action_type)}`,
        render: (r) => (
          <div>
            <p className="font-mono text-xs font-semibold text-amber-800 dark:text-amber-300">{r.replacement_code}</p>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">{getActionTypeLabel(r.action_type)}</p>
          </div>
        ),
      },
      {
        key: 'item',
        header: 'Titik & Area',
        width: '160px',
        sortValue: (r) => `${r.item_code} ${r.lbi_areas?.title || ''}`,
        filterValue: (r) => `${r.item_code} ${r.lbi_areas?.title || ''} ${r.room_name || ''}`,
        render: (r) => (
          <div className="text-xs">
            <p className="font-mono font-semibold text-blue-700 dark:text-blue-300">{r.item_code}</p>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              {r.lbi_areas?.title || '-'} · {r.room_name || '-'}
            </p>
          </div>
        ),
      },
      {
        key: 'reason',
        header: 'Alasan & Sparepart',
        width: '220px',
        sortValue: (r) => `${r.reason || ''} ${r.performed_by_name || ''}`,
        filterValue: (r) => `${r.reason || ''} ${r.sparepart_code || ''} ${r.performed_by_name || ''}`,
        render: (r) => (
          <div className="text-xs">
            <p className="text-[#0f172a] dark:text-[#f8fafc] truncate">{r.reason || '-'}</p>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              {r.sparepart_code ? `${r.sparepart_code} (${r.qty_used})` : 'Tanpa part'} ·{' '}
              {r.performed_by_name}
            </p>
          </div>
        ),
      },
    ],
    []
  );

  const loadingInitial = areasLoading || (shapesLoading && activeShapes.length === 0);

  return (
    <div className="h-full w-full overflow-hidden flex flex-col bg-[#f8fafc] dark:bg-[#0f172a] text-[#0f172a] dark:text-[#f8fafc] select-none">
      {/* Floating Toast Auto-Dismiss */}
      {createPortal(
        <AnimatePresence>
          {toastMsg && (
            <motion.div
              initial={{ opacity: 0, y: -16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              transition={{ duration: 0.2 }}
              className="fixed top-4 left-1/2 -translate-x-1/2 z-[120] max-w-[92vw]"
            >
              <div
                className={`rounded-xl px-4 py-2.5 text-xs font-medium border shadow-2xl flex items-center gap-2.5 ${
                  toastMsg.type === 'ok'
                    ? 'bg-emerald-50/95 dark:bg-[#0E1B16]/95 border-emerald-400/60 dark:border-emerald-500/40 text-emerald-800 dark:text-emerald-300'
                    : 'bg-rose-50/95 dark:bg-[#1F0F14]/95 border-rose-400/60 dark:border-rose-500/45 text-rose-800 dark:text-rose-300'
                }`}
              >
                <FlaticonIcon
                  name={toastMsg.type === 'ok' ? 'check-circle' : 'triangle-warning'}
                  variant="sr"
                  size="sm"
                />
                <span>{toastMsg.text}</span>
                <button
                  type="button"
                  onClick={() => setToastMsg(null)}
                  className="opacity-70 hover:opacity-100 cursor-pointer ml-1"
                >
                  <FlaticonIcon name="cross-small" size="xs" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* ====================================================================
       * HEADER 3-BARIS KOMPAK (Persis Layout LBI_App.html + Dark Luxury Chrome)
       * ==================================================================== */}
      <div
        ref={popoverBarRef}
        className="shrink-0 border-b border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 space-y-1.5 z-40"
      >
        {/* BARIS 1: Area Tabs + Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* 3 Area Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {areas.map((ar, idx) => {
              const isActive = ar.area_key === activeArea?.area_key;
              return (
                <React.Fragment key={ar.id}>
                  <button
                    type="button"
                    disabled={mode === 'cad' || mode === 'inspect'}
                    onClick={() => switchArea(ar.area_key)}
                    title={
                      mode === 'cad' || mode === 'inspect'
                        ? 'Selesaikan mode Edit Layout / Monitoring terlebih dahulu'
                        : `Pindah ke denah ${ar.title}`
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed ${
                      isActive
                        ? 'bg-[#2563EB] text-white border-[#3B82F6]'
                        : 'bg-slate-100 dark:bg-[#1e293b] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <FlaticonIcon name="map-marker" variant={isActive ? 'sr' : 'rr'} size="xs" />
                    <span>{ar.title}</span>
                    <span
                      className={`font-mono text-[10.5px] px-1.5 py-0.5 rounded-full tabular-nums ${
                        isActive ? 'bg-white/20 text-white' : 'bg-slate-100/80 dark:bg-white/[0.05] text-[#475569] dark:text-slate-400'
                      }`}
                    >
                      {itemCountByAreaKey[ar.area_key] ?? 0}
                    </span>
                  </button>
                  {idx < areas.length - 1 && (
                    <FlaticonIcon
                      name="angle-small-right"
                      size="xs"
                      className="text-slate-400 dark:text-slate-500"
                    />
                  )}
                </React.Fragment>
              );
            })}
            {!canOpenCad && (
              <span className="ml-1 px-2 py-0.5 rounded-md text-[10.5px] font-medium bg-amber-50 dark:bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-300">
                View-only denah
              </span>
            )}
          </div>

          {/* Right Action Toolbar */}
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Mode Monitoring */}
            {canOperate && mode !== 'cad' && (
              mode !== 'inspect' ? (
                <button
                  type="button"
                  onClick={() => setStartMonModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-semibold cursor-pointer transition-colors"
                >
                  <FlaticonIcon name="clipboard-list-check" variant="sr" size="xs" />
                  <span>Mode Monitoring</span>
                </button>
              ) : (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-violet-500/50 bg-violet-500/15">
                  <span className="text-[11px] font-semibold text-violet-800 dark:text-violet-200 tabular-nums">
                    Inspeksi aktif · {monProgress.checked}/{monProgress.total}
                  </span>
                  <button
                    type="button"
                    disabled={submitInspection.isPending}
                    onClick={() => void handleSaveMonitoring()}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {submitInspection.isPending ? 'Menyimpan...' : 'Simpan Hasil'}
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelMonitoring}
                    className="px-2 py-1 rounded-lg bg-white dark:bg-[#182234] hover:bg-slate-100 dark:hover:bg-[#222836] text-slate-700 dark:text-slate-300 text-[11px] font-medium border border-slate-200 dark:border-slate-700/60 cursor-pointer"
                  >
                    Batal
                  </button>
                </div>
              )
            )}

            {/* Edit Layout Web-CAD (Admin & Super Admin) */}
            {canOpenCad && mode !== 'inspect' && (
              mode !== 'cad' ? (
                <button
                  type="button"
                  onClick={enterEditLayout}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[#0f172a] dark:text-[#f8fafc] text-xs font-semibold cursor-pointer transition-colors"
                >
                  <FlaticonIcon name="drafting-compass" variant="sr" size="xs" className="text-amber-700 dark:text-amber-400" />
                  <span>Edit Layout</span>
                </button>
              ) : (
                <div className="inline-flex items-center gap-1 px-2 py-1 rounded-xl border border-amber-400/50 bg-amber-50 dark:bg-amber-500/15">
                  <span className="text-[11px] font-bold text-amber-800 dark:text-amber-300 mr-1">Web-CAD</span>
                  <button
                    type="button"
                    disabled={undoStack.length === 0}
                    onClick={handleUndo}
                    title="Undo (Ctrl+Z)"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-xs text-[#0f172a] dark:text-[#f8fafc] disabled:opacity-40 cursor-pointer"
                  >
                    <FlaticonIcon name="arrow-left" size="xs" />
                    {undoStack.length > 0 && (
                      <span className="font-mono text-[10px] tabular-nums">{undoStack.length}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={redoStack.length === 0}
                    onClick={handleRedo}
                    title="Redo (Ctrl+Y)"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-xs text-[#0f172a] dark:text-[#f8fafc] disabled:opacity-40 cursor-pointer"
                  >
                    <FlaticonIcon name="arrow-right" size="xs" />
                  </button>
                  <button
                    type="button"
                    disabled={savingCad}
                    onClick={() => void handleSaveEditLayout()}
                    title="Simpan semua perubahan Web-CAD (Ctrl+S)"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    <FlaticonIcon name="check" size="xs" />
                    <span>{savingCad ? 'Menyimpan...' : 'Simpan'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelEditLayout}
                    title="Batalkan semua perubahan"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    <FlaticonIcon name="cross-small" size="xs" />
                    <span>Cancel</span>
                  </button>
                </div>
              )
            )}

            {/* + Titik */}
            {canOpenCad && mode !== 'inspect' && (
              <button
                type="button"
                onClick={() => setAddPointModal({ open: true, pos: null })}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
              >
                <FlaticonIcon name="plus" size="xs" />
                <span>Titik</span>
              </button>
            )}

            {/* Master */}
            <button
              type="button"
              onClick={() => setMasterModalOpen(true)}
              title="Master Data Jenis Lampu & Rekapitulasi Populasi Stok"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer"
            >
              <FlaticonIcon name="database" variant="sr" size="xs" className="text-emerald-700 dark:text-emerald-400" />
              <span>Master</span>
            </button>

            {/* Laporan */}
            <button
              type="button"
              onClick={() => {
                setReportsTab('inspections');
                setReportsDrawerOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer"
            >
              <FlaticonIcon name="document" size="xs" className="text-[#475569] dark:text-slate-400" />
              <span>Laporan</span>
              {inspectionReports.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-violet-600 text-white text-[10px] font-mono tabular-nums">
                  {inspectionReports.length}
                </span>
              )}
            </button>

            {/* Riwayat Penggantian */}
            <button
              type="button"
              onClick={() => {
                setReportsTab('replacements');
                setReportsDrawerOpen(true);
              }}
              title="Riwayat Penggantian / Perbaikan Seluruh Area"
              className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              <FlaticonIcon name="time-past" size="xs" />
            </button>

            {/* Tipografi Global (Aa) */}
            {canOpenCad && (
              <button
                type="button"
                onClick={() => setTypoModalOpen(true)}
                title="Font & ukuran teks global"
                className="inline-flex items-center justify-center px-2.5 h-8 rounded-xl bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-xs font-bold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer"
              >
                Aa
              </button>
            )}

            {/* Print & QR */}
            <button
              type="button"
              onClick={() => setPrintModalOpen(true)}
              title="Cetak Denah Kondisi & QR Monitoring"
              className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
            >
              <FlaticonIcon name="print" variant="sr" size="xs" />
            </button>

            {/* Menu Lainnya (...) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenPopover((p) => (p === 'more' ? null : 'more'))}
                title="Menu Lainnya (Export JSON)"
                className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                <FlaticonIcon name="settings-sliders" size="xs" />
              </button>
              {openPopover === 'more' && (
                <div className="absolute right-0 mt-1.5 w-60 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 shadow-2xl py-1.5 z-50 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      handleExportJson();
                      setOpenPopover(null);
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-white/[0.08] flex items-center gap-2 font-medium text-[#0f172a] dark:text-[#f8fafc] cursor-pointer"
                  >
                    <FlaticonIcon name="disk" size="xs" className="text-amber-700 dark:text-amber-300" />
                    <span>Export lbi_layout_lighting_db.json</span>
                  </button>
                  {canOpenCad && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenPopover(null);
                        setMasterModalOpen(true);
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-white/[0.08] flex items-center gap-2 font-medium text-[#0f172a] dark:text-[#f8fafc] cursor-pointer"
                    >
                      <FlaticonIcon name="database" size="xs" className="text-emerald-700 dark:text-emerald-400" />
                      <span>Impor / Sinkron JSON Denah</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* BARIS 2: Chip 6 Layer + Search + Dropdown Ruangan + Zoom Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200 dark:border-slate-700/60">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-0.5">
              Layer
            </span>
            {LBI_LAYERS.map((ly) => {
              const isOn =
                visibleLayers.has(ly.key) && (mode !== 'inspect' || monLayerSet.has(ly.key));
              const disabled = mode === 'inspect' && !monLayerSet.has(ly.key);
              const count = itemCountByLayer[ly.key] || 0;
              return (
                <button
                  key={ly.key}
                  type="button"
                  disabled={disabled}
                  onClick={() => toggleLayer(ly.key)}
                  onDoubleClick={(e) => {
                    e.preventDefault();
                    soloLayer(ly.key);
                  }}
                  title={`${isOn ? 'Sembunyikan' : 'Tampilkan'} ${ly.label} · klik 2x = layer ini saja`}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                    isOn
                      ? ''
                      : 'bg-slate-100 dark:bg-[#152033] border-slate-200 dark:border-slate-700/70'
                  }`}
                  style={
                    isOn
                      ? { borderColor: `${ly.accentHex}99`, backgroundColor: `${ly.accentHex}1F` }
                      : undefined
                  }
                >
                  <span
                    className={`w-3.5 h-3.5 rounded-full flex items-center justify-center ${
                      isOn ? 'text-[#0f172a]' : 'bg-slate-200 dark:bg-white/[0.08] text-transparent'
                    }`}
                    style={isOn ? { backgroundColor: ly.accentHex } : undefined}
                  >
                    {isOn && <FlaticonIcon name="check" size="xs" />}
                  </span>
                  <span style={{ color: ly.accentHex }}>
                    <FlaticonIcon name={ly.icon} variant={isOn ? 'sr' : 'rr'} size="xs" />
                  </span>
                  <span
                    className={
                      isOn
                        ? 'text-[#0f172a] dark:text-[#f8fafc]'
                        : 'text-[#475569] dark:text-slate-400'
                    }
                  >
                    {ly.shortLabel}
                  </span>
                  <span className="font-mono text-[10.5px] px-1.5 rounded-full bg-slate-200/80 dark:bg-black/25 text-slate-700 dark:text-slate-200 tabular-nums">
                    {count}
                  </span>
                </button>
              );
            })}
            {visibleLayers.size < LBI_LAYERS.length && mode !== 'inspect' && (
              <button
                type="button"
                onClick={selectAllLayers}
                className="px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Semua
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Search */}
            <div className="relative">
              <FlaticonIcon
                name="search"
                size="xs"
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari ID, merk, ruangan..."
                className="luxury-input rounded-xl pl-8 pr-3 py-1 text-xs w-44 sm:w-48"
              />
            </div>

            {/* Dropdown Ruangan */}
            <SearchableSelect
              value={roomFilter}
              onChange={(val) => setRoomFilter(val)}
              className="luxury-input rounded-xl px-2.5 py-1 text-xs max-w-[165px]"
            >
              <option value="ALL">Semua Ruangan</option>
              {roomPointList.map((r) => (
                <option key={r.name} value={r.name}>
                  {r.name} ({r.count})
                </option>
              ))}
            </SearchableSelect>

            {/* Kontrol Zoom (Ctrl+Scroll | - | 85% | + | Reset) */}
            <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 px-2 py-0.5 text-xs">
              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 hidden xl:inline mr-0.5">
                Ctrl+Scroll
              </span>
              <button
                type="button"
                onClick={() => setCanvasZoom((z) => Math.max(0.35, Number((z - 0.1).toFixed(2))))}
                className="w-6 h-6 rounded-md hover:bg-slate-100 dark:hover:bg-white/[0.08] font-bold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer"
                title="Zoom out"
              >
                -
              </button>
              <span className="font-mono font-semibold w-10 text-center tabular-nums text-amber-800 dark:text-amber-300">
                {Math.round(canvasZoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setCanvasZoom((z) => Math.min(2.6, Number((z + 0.1).toFixed(2))))}
                className="w-6 h-6 rounded-md hover:bg-slate-100 dark:hover:bg-white/[0.08] font-bold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer"
                title="Zoom in"
              >
                +
              </button>
              <button
                type="button"
                onClick={resetCanvasView}
                className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-[#1e293b] text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer ml-0.5"
              >
                Reset
              </button>
            </div>
          </div>
        </div>

        {/* BARIS 3: Status Filter + Merk & Watt + Legenda + Label + Titik */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200 dark:border-slate-700/60 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Stat Pills */}
            <button
              type="button"
              onClick={() => setConditionFilter('all')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold cursor-pointer ${
                conditionFilter === 'all'
                  ? 'bg-slate-100 dark:bg-[#1e293b] border-sky-300 dark:border-[#38bdf8]/45 text-[#0f172a] dark:text-[#f8fafc]'
                  : 'bg-slate-50 dark:bg-[#182336] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
              }`}
            >
              <span className="text-[10px] uppercase">Total</span>
              <span className="font-mono tabular-nums">{stats.total}</span>
            </button>
            <button
              type="button"
              onClick={() => setConditionFilter((c) => (c === 'normal' ? 'all' : 'normal'))}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold cursor-pointer ${
                conditionFilter === 'normal'
                  ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-400 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-50 dark:bg-[#182336] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span>Normal</span>
              <span className="font-mono tabular-nums">{stats.normal}</span>
            </button>
            <button
              type="button"
              onClick={() => setConditionFilter((c) => (c === 'warning' ? 'all' : 'warning'))}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold cursor-pointer ${
                conditionFilter === 'warning'
                  ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-400 text-amber-800 dark:text-amber-300'
                  : 'bg-slate-50 dark:bg-[#182336] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              <span>Warning &gt;=80%</span>
              <span className="font-mono tabular-nums">{stats.warning}</span>
            </button>
            <button
              type="button"
              onClick={() => setConditionFilter((c) => (c === 'broken' ? 'all' : 'broken'))}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold cursor-pointer ${
                conditionFilter === 'broken'
                  ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-400 text-rose-700 dark:text-rose-300'
                  : 'bg-slate-50 dark:bg-[#182336] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-rose-500" />
              <span>Mati / Rusak</span>
              <span className="font-mono tabular-nums">{stats.broken}</span>
            </button>

            {/* Popover Merk & Watt */}
            <div className="relative">
              <div className="inline-flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setOpenPopover((p) => (p === 'merk' ? null : 'merk'))}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold cursor-pointer ${
                    brandWattFilter !== 'ALL' || openPopover === 'merk'
                      ? 'bg-slate-100 dark:bg-[#1e293b] border-sky-300 dark:border-[#38bdf8]/45 text-[#0f172a] dark:text-[#f8fafc]'
                      : 'bg-slate-50 dark:bg-[#182336] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <FlaticonIcon name="package" size="xs" className="text-[#475569] dark:text-slate-400" />
                  <span>
                    {brandWattFilter !== 'ALL' ? brandWattFilter : 'Merk & Watt'}
                  </span>
                  <span className="font-mono text-[10px] px-1.5 rounded bg-slate-100/80 dark:bg-white/[0.05] tabular-nums">
                    {merkBreakdown.length} jenis
                  </span>
                  <FlaticonIcon name="angle-small-down" size="xs" />
                </button>
                {brandWattFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setBrandWattFilter('ALL')}
                    className="w-5 h-5 rounded-full hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                    title="Hapus filter merk"
                  >
                    <FlaticonIcon name="cross-small" size="xs" />
                  </button>
                )}
              </div>

              {openPopover === 'merk' && (
                <div className="absolute left-0 mt-1.5 w-80 max-w-[92vw] rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 shadow-2xl p-2.5 z-50 text-xs">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-700/60">
                    <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                      Merk &amp; Watt · {merkScopeAll ? '3 Area' : activeArea?.title}
                    </span>
                    <button
                      type="button"
                      onClick={() => setMerkScopeAll((v) => !v)}
                      className="text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:underline cursor-pointer"
                    >
                      {merkScopeAll ? 'Area ini saja' : 'Lihat 3 area'}
                    </button>
                  </div>
                  {merkBreakdown.length > 6 && (
                    <input
                      type="text"
                      value={merkSearch}
                      onChange={(e) => setMerkSearch(e.target.value)}
                      placeholder="Cari merk / watt..."
                      className="luxury-input w-full rounded-lg px-2.5 py-1 text-xs mt-2"
                    />
                  )}
                  <div className="max-h-64 overflow-y-auto mt-1.5 space-y-0.5">
                    {merkBreakdown
                      .filter(
                        (b) =>
                          !merkSearch.trim() ||
                          b.key.toLowerCase().includes(merkSearch.trim().toLowerCase())
                      )
                      .map((b) => (
                        <button
                          key={b.key}
                          type="button"
                          disabled={merkScopeAll}
                          onClick={() => {
                            setBrandWattFilter((cur) => (cur === b.key ? 'ALL' : b.key));
                            setOpenPopover(null);
                          }}
                          className={`w-full text-left px-2 py-1.5 rounded-lg flex items-center gap-2 cursor-pointer disabled:cursor-default ${
                            brandWattFilter === b.key
                              ? 'bg-blue-100 dark:bg-[#2563EB]/25 text-blue-900 dark:text-white'
                              : 'hover:bg-slate-100 dark:hover:bg-white/[0.08]'
                          }`}
                        >
                          <span className="flex-1 min-w-0 truncate">
                            <strong className="text-[#0f172a] dark:text-[#f8fafc]">{b.brand}</strong>{' '}
                            <span className="font-mono text-blue-700 dark:text-blue-300">{b.watt}</span>
                          </span>
                          <span className="w-14 h-1.5 rounded-full bg-slate-100/80 dark:bg-white/[0.05] overflow-hidden shrink-0">
                            <span
                              className="block h-full bg-[#3B82F6]"
                              style={{
                                width: `${Math.max(5, Math.round((b.count * 100) / maxMerkCount))}%`,
                              }}
                            />
                          </span>
                          <span className="font-mono font-bold w-8 text-right tabular-nums">
                            {b.count}
                          </span>
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>

            {/* Popover Legenda (Merender Simbol Asli LbiItemSymbol!) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenPopover((p) => (p === 'legend' ? null : 'legend'))}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold cursor-pointer ${
                  openPopover === 'legend'
                    ? 'bg-slate-100 dark:bg-[#1e293b] border-sky-300 dark:border-[#38bdf8]/45 text-[#0f172a] dark:text-[#f8fafc]'
                    : 'bg-slate-50 dark:bg-[#182336] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300'
                }`}
              >
                <FlaticonIcon name="layers" size="xs" className="text-[#475569] dark:text-slate-400" />
                <span>Legenda</span>
                <FlaticonIcon name="angle-small-down" size="xs" />
              </button>

              {openPopover === 'legend' && (
                <div className="absolute left-0 mt-1.5 w-80 max-w-[92vw] rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 shadow-2xl p-3 z-50 text-xs space-y-2.5 max-h-96 overflow-y-auto">
                  {LBI_LAYERS.filter((l) => visibleLayers.has(l.key)).map((ly) => (
                    <div key={ly.key}>
                      <div
                        className="text-[10.5px] font-bold uppercase tracking-wider mb-1.5 flex items-center gap-1.5"
                        style={{ color: ly.accentHex }}
                      >
                        <FlaticonIcon name={ly.icon} variant="sr" size="xs" />
                        <span>{ly.label}</span>
                      </div>
                      <div className="grid grid-cols-1 gap-1.5">
                        {ly.itemTypes.map((t) => (
                          <div key={t.value} className="flex items-center gap-2">
                            <span className="w-10 h-6 rounded bg-white border border-slate-300 flex items-center justify-center shrink-0 overflow-hidden">
                              <LbiItemSymbol itemType={t.value} condition="normal" scale={0.78} />
                            </span>
                            <span className="text-slate-700 dark:text-slate-300 text-[11px]">{t.label}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                  <p className="pt-2 border-t border-slate-200 dark:border-slate-700/60 text-[10.5px] text-[#475569] dark:text-slate-400">
                    Warna simbol: merah/hijau/biru = Normal, kuning = Warning (&gt;=80%), hitam/merah gelap = Mati / Rusak.
                  </p>
                </div>
              )}
            </div>

            {/* Popover Label */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenPopover((p) => (p === 'label' ? null : 'label'))}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold cursor-pointer ${
                  !showItemLabels || !showRoomLabels || openPopover === 'label'
                    ? 'bg-slate-100 dark:bg-[#1e293b] border-sky-300 dark:border-[#38bdf8]/45 text-[#0f172a] dark:text-[#f8fafc]'
                    : 'bg-slate-50 dark:bg-[#182336] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300'
                }`}
              >
                <FlaticonIcon
                  name={showItemLabels && showRoomLabels ? 'eye' : 'eye-crossed'}
                  size="xs"
                />
                <span>Label</span>
                {(!showItemLabels || !showRoomLabels) && (
                  <span className="font-mono text-[10px] px-1 rounded bg-slate-100/80 dark:bg-white/[0.05]">
                    {!showItemLabels && !showRoomLabels ? 'off' : 'sebagian'}
                  </span>
                )}
                <FlaticonIcon name="angle-small-down" size="xs" />
              </button>
              {openPopover === 'label' && (
                <div className="absolute left-0 mt-1.5 w-64 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 shadow-2xl p-3 z-50 text-xs space-y-2">
                  <label className="flex items-center gap-2 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showItemLabels}
                      onChange={(e) => setShowItemLabels(e.target.checked)}
                      className="accent-[#3B82F6]"
                    />
                    <span>Nama / ID titik</span>
                  </label>
                  <label className="flex items-center gap-2 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showRoomLabels}
                      onChange={(e) => setShowRoomLabels(e.target.checked)}
                      className="accent-[#3B82F6]"
                    />
                    <span>Teks / nama ruangan</span>
                  </label>
                  <div className="flex gap-1.5 pt-1.5 border-t border-slate-200 dark:border-slate-700/60">
                    <button
                      type="button"
                      onClick={() => {
                        setShowItemLabels(false);
                        setShowRoomLabels(false);
                      }}
                      className="flex-1 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-[#1e293b] text-[11px] cursor-pointer"
                    >
                      Sembunyikan semua
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowItemLabels(true);
                        setShowRoomLabels(true);
                      }}
                      className="flex-1 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-[#1e293b] text-[11px] cursor-pointer"
                    >
                      Tampilkan semua
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Popover Titik (Show/Hide Semua atau Per Ruangan) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenPopover((p) => (p === 'titik' ? null : 'titik'))}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold cursor-pointer ${
                  hideAllPoints || hiddenRoomsSet.size > 0 || openPopover === 'titik'
                    ? 'bg-slate-100 dark:bg-[#1e293b] border-sky-300 dark:border-[#38bdf8]/45 text-[#0f172a] dark:text-[#f8fafc]'
                    : 'bg-slate-50 dark:bg-[#182336] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300'
                }`}
              >
                <FlaticonIcon name="bulb" size="xs" />
                <span>Titik</span>
                {(hideAllPoints || hiddenRoomsSet.size > 0) && (
                  <span className="font-mono text-[10px] px-1 rounded bg-slate-100/80 dark:bg-white/[0.05]">
                    {hideAllPoints ? 'off' : `${hiddenRoomsSet.size} ruang off`}
                  </span>
                )}
                <FlaticonIcon name="angle-small-down" size="xs" />
              </button>
              {openPopover === 'titik' && (
                <div className="absolute left-0 mt-1.5 w-80 max-w-[92vw] rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 shadow-2xl p-3 z-50 text-xs space-y-2">
                  <label className="flex items-center gap-2 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!hideAllPoints}
                      onChange={(e) => setHideAllPoints(!e.target.checked)}
                      className="accent-[#3B82F6]"
                    />
                    <span>Tampilkan titik di denah</span>
                  </label>
                  <div className={`border-t border-slate-200 dark:border-slate-700/60 pt-2 ${hideAllPoints ? 'opacity-50' : ''}`}>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-semibold">Per ruangan · {activeArea?.title}</span>
                      <span className="font-mono text-[#475569] dark:text-slate-400 tabular-nums">
                        {Math.max(0, roomPointList.length - hiddenRoomsSet.size)}/{roomPointList.length}
                      </span>
                    </div>
                    {roomPointList.length > 8 && (
                      <input
                        type="text"
                        value={titikRoomSearch}
                        onChange={(e) => setTitikRoomSearch(e.target.value)}
                        placeholder="Cari ruangan..."
                        className="luxury-input w-full rounded-lg px-2.5 py-1 text-xs mb-1.5"
                      />
                    )}
                    <div className="flex gap-1.5 mb-1.5">
                      <button
                        type="button"
                        disabled={hideAllPoints}
                        onClick={() => setAllRoomsHidden(false)}
                        className="flex-1 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-[#1e293b] text-[11px] cursor-pointer disabled:opacity-40"
                      >
                        Tampil semua
                      </button>
                      <button
                        type="button"
                        disabled={hideAllPoints}
                        onClick={() => setAllRoomsHidden(true)}
                        className="flex-1 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-[#1e293b] text-[11px] cursor-pointer disabled:opacity-40"
                      >
                        Sembunyi semua
                      </button>
                    </div>
                    <div className="max-h-56 overflow-y-auto space-y-0.5">
                      {roomPointList
                        .filter(
                          (r) =>
                            !titikRoomSearch.trim() ||
                            r.name.toLowerCase().includes(titikRoomSearch.trim().toLowerCase())
                        )
                        .map((r) => {
                          const isOff = hiddenRoomsSet.has(r.name);
                          return (
                            <label
                              key={r.name}
                              onDoubleClick={(e) => {
                                e.preventDefault();
                                soloVisibleRoom(r.name);
                              }}
                              title="Klik dua kali = tampilkan ruangan ini saja"
                              className="flex items-center gap-2 px-1.5 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                disabled={hideAllPoints}
                                checked={!isOff}
                                onChange={(e) => toggleHiddenRoom(r.name, !e.target.checked)}
                                className="accent-[#3B82F6]"
                              />
                              <span
                                className={`flex-1 truncate ${
                                  isOff ? 'text-slate-500 dark:text-slate-400 line-through' : 'text-[#0f172a] dark:text-[#f8fafc]'
                                }`}
                              >
                                {r.name}
                              </span>
                              <span className="font-mono text-[#475569] dark:text-slate-400 tabular-nums">{r.count}</span>
                            </label>
                          );
                        })}
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-2">
                      Klik 2x nama ruangan untuk menampilkan ruangan tersebut saja.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* BARIS 4 (KHUSUS EDIT LAYOUT): WEB-CAD TOOL BAR (Persis Screenshot 1 + Grid Snap!) */}
        {mode === 'cad' && (
          <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-400/40 text-xs">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 mr-1">
              Web-CAD Tool:
            </span>
            {(
              [
                { id: 'select', label: 'Pilih/Geser', icon: 'apps' },
                { id: 'line', label: 'Garis', icon: 'edit' },
                { id: 'rect', label: 'Kotak/Ruang', icon: 'layers' },
                { id: 'pencil', label: 'Pensil', icon: 'drafting-compass' },
                { id: 'door', label: 'Pintu', icon: 'arrow-up-right' },
              ] as const
            ).map((tool) => (
              <button
                key={tool.id}
                type="button"
                onClick={() => setCadTool(tool.id)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                  cadTool === tool.id
                    ? 'bg-sky-50 dark:bg-[#0f172a] text-sky-900 dark:text-white border-sky-500 dark:border-[#38BDF8]'
                    : 'bg-slate-100 dark:bg-[#1e293b] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <FlaticonIcon name={tool.icon} size="xs" />
                <span>{tool.label}</span>
              </button>
            ))}

            <button
              type="button"
              onClick={() => setAddRoomModalOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-400 hover:bg-amber-300 text-slate-950 cursor-pointer"
            >
              + Teks/Nama Ruang
            </button>

            <button
              type="button"
              onClick={() => setCadTool('eraser')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                cadTool === 'eraser'
                  ? 'bg-rose-600 text-white border-rose-400'
                  : 'bg-slate-100 dark:bg-[#1e293b] text-rose-600 dark:text-rose-400 border-rose-500/35 hover:bg-rose-500/15'
              }`}
            >
              <FlaticonIcon name="trash" size="xs" />
              <span>Hapus Garis</span>
            </button>

            <label className="inline-flex items-center gap-1.5 ml-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300 cursor-pointer">
              <input
                type="checkbox"
                checked={magnetSnap}
                onChange={(e) => setMagnetSnap(e.target.checked)}
                className="accent-emerald-500"
              />
              <span>Magnet Snap</span>
            </label>

            <label
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300 ml-1"
              title="Snap posisi objek sesuai grid blueprint 24px"
            >
              <span>Grid:</span>
              <SearchableSelect
                value={gridSnapPx}
                onChange={(val) => setGridSnapPx(Number(val))}
                className="luxury-input rounded-lg px-2 py-0.5 text-[11px] font-mono"
              >
                <option value={0}>Bebas (1px)</option>
                <option value={6}>6 px (¼ Grid)</option>
                <option value={12}>12 px (½ Grid)</option>
                <option value={24}>24 px (1 Grid)</option>
              </SearchableSelect>
            </label>

            <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300 ml-1">
              <span>Titik baru:</span>
              <SearchableSelect
                value={cadTargetLayer}
                onChange={(val) => setCadTargetLayer(val as LbiLayerKey)}
                className="luxury-input rounded-lg px-2 py-0.5 text-[11px]"
              >
                {LBI_LAYERS.map((ly) => (
                  <option key={ly.key} value={ly.key}>
                    {ly.label}
                  </option>
                ))}
              </SearchableSelect>
            </label>
          </div>
        )}
      </div>

      {/* ====================================================================
       * AREA KERJA UTAMA SOLID FULL-VIEWPORT (KANVAS + PANEL KANAN OPSIONAL)
       * ==================================================================== */}
      <div className="flex-1 min-h-0 flex overflow-hidden p-2.5 gap-2.5">
        {/* Kanvas Blueprint 1320 x 820 */}
        <div className="flex-1 min-w-0 h-full overflow-hidden relative">
          {loadingInitial ? (
            <div className="h-full w-full rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-6 flex flex-col items-center justify-center gap-3">
              <SkeletonBlock className="w-3/4 h-8 rounded-xl" />
              <SkeletonBlock className="w-full flex-1 rounded-xl" />
            </div>
          ) : (
            <LbiCanvasSvg
              canvasWidth={canvasW}
              canvasHeight={canvasH}
              titleHeader={
                activeArea
                  ? buildLayoutCanvasTitle(
                      activeArea.title,
                      visibleLayers.size === 1
                        ? getLayerLabel(Array.from(visibleLayers)[0])
                        : null
                    )
                  : 'LAYOUT LBI'
              }
              shapes={activeShapes}
              rooms={activeRooms}
              items={activeItems}
              visibleLayers={visibleLayers}
              conditionFilter={conditionFilter}
              roomFilter={roomFilter}
              brandWattFilter={brandWattFilter}
              hiddenRooms={hiddenRoomsSet}
              hideAllPoints={hideAllPoints}
              outOfFilterMode="dim"
              searchQuery={searchQuery}
              selectedItemId={mode === 'inspect' ? activeMonItemId : detailItemId}
              checkedItemIds={mode === 'inspect' ? checkedItemIds : undefined}
              inspectionOverrides={mode === 'inspect' ? inspectionOverrides : undefined}
              monitoringMode={mode === 'inspect'}
              showItemLabels={showItemLabels}
              showRoomLabels={showRoomLabels}
              typography={activeTypography}
              zoom={canvasZoom}
              pan={canvasPan}
              onZoomChange={setCanvasZoom}
              onPanChange={setCanvasPan}
              onSelectItem={(item) => {
                if (mode === 'inspect') {
                  setActiveMonItemId(item.id);
                  if (!inspectDraft[item.id]) {
                    updateInspectItem(item, {
                      checked: true,
                      condition_status: item.effective_condition,
                    });
                  }
                } else if (mode === 'view') {
                  setDetailItemId(item.id);
                }
              }}
              cadEditable={mode === 'cad'}
              cadTool={cadTool}
              magnetSnap={magnetSnap}
              gridSnapPx={gridSnapPx}
              cadSelections={cadSelections}
              onCadSelectionsChange={setCadSelections}
              onCadMoveGroupStart={handleCadMoveGroupStart}
              onCadMoveGroup={handleCadMoveGroup}
              onCadMoveGroupEnd={handleCadMoveGroupEnd}
              onCadResizeDoor={handleCadResizeDoor}
              onCadCreateShape={handleCadCreateShape}
              onCadDeleteShape={handleCadDeleteShape}
              onCadDblClickEmpty={(x_pct, y_pct) =>
                setAddPointModal({ open: true, pos: { x_pct, y_pct } })
              }
            />
          )}
        </div>

        {/* ==================================================================
         * PANEL KANAN — MODE WEB-CAD (Panduan / Multi-Select / Shape / Room / Point)
         * ================================================================== */}
        {mode === 'cad' && (
          <aside className="w-[300px] xl:w-[340px] shrink-0 h-full overflow-y-auto rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-4 space-y-3 text-xs">
            {/* A. MULTI-SELECT (>1 objek) */}
            {cadSelections.length > 1 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700/60 pb-2">
                  <span className="font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                    {cadSelections.length} Objek Terpilih
                  </span>
                  <button
                    type="button"
                    onClick={() => setCadSelections([])}
                    className="text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
                  >
                    <FlaticonIcon name="cross-small" size="sm" />
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {selectedItemsGroup.length > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 font-semibold">
                      {selectedItemsGroup.length} titik
                    </span>
                  )}
                  {cadSelections.filter((s) => s.kind === 'room').length > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 font-semibold">
                      {cadSelections.filter((s) => s.kind === 'room').length} teks ruang
                    </span>
                  )}
                  {cadSelections.filter((s) => s.kind === 'shape').length > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-white/10 text-slate-700 dark:text-slate-300 font-semibold">
                      {cadSelections.filter((s) => s.kind === 'shape').length} objek CAD
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-[#475569] dark:text-slate-400">
                  Seret salah satu objek terpilih untuk menggeser semuanya. Tombol panah = geser halus (Shift+panah 10 px).
                </p>

                {selectedItemsGroup.length > 0 && (
                  <div className="rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 p-3 space-y-3">
                    <div>
                      <div className="flex justify-between mb-1">
                        <span className="text-slate-700 dark:text-slate-300 font-medium">Ukuran simbol grup</span>
                        <span className="font-mono font-bold text-amber-800 dark:text-amber-300">{groupScalePct}%</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="range"
                          min={40}
                          max={250}
                          step={10}
                          value={groupScalePct}
                          onChange={(e) => {
                            const nextScale = Number(e.target.value) / 100;
                            const ids = new Set(selectedItemsGroup.map((i) => i.id));
                            updateManyItems(ids, (it) => ({ ...it, scale: nextScale }));
                          }}
                          className="flex-1 accent-amber-600 dark:accent-[#f59e0b]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const ids = new Set(selectedItemsGroup.map((i) => i.id));
                            updateManyItems(ids, (it) => ({ ...it, scale: 1 }));
                          }}
                          className="px-2 py-1 rounded bg-slate-100 dark:bg-[#1e293b] text-[10.5px] cursor-pointer"
                        >
                          Default
                        </button>
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between mb-1">
                        <span className="text-slate-700 dark:text-slate-300 font-medium">Rotasi grup</span>
                        <span className="font-mono font-bold text-amber-800 dark:text-amber-300">
                          {groupRotationDeg}°
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-180}
                        max={180}
                        step={5}
                        value={groupRotationDeg}
                        onChange={(e) => {
                          const rot = Number(e.target.value);
                          const ids = new Set(selectedItemsGroup.map((i) => i.id));
                          updateManyItems(ids, (it) => ({ ...it, rotation: rot }));
                        }}
                        className="w-full accent-amber-600 dark:accent-[#f59e0b]"
                      />
                      <div className="grid grid-cols-5 gap-1 mt-1.5">
                        {[0, 45, 90, -45, -90].map((deg) => (
                          <button
                            key={deg}
                            type="button"
                            onClick={() => {
                              const ids = new Set(selectedItemsGroup.map((i) => i.id));
                              updateManyItems(ids, (it) => ({ ...it, rotation: deg }));
                            }}
                            className={`py-1 rounded font-mono text-[10.5px] border cursor-pointer ${
                              groupRotationDeg === deg
                                ? 'bg-[#2563EB] text-white border-[#3B82F6]'
                                : 'bg-white dark:bg-[#152033] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700/60'
                            }`}
                          >
                            {deg}°
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">
                        Pindahkan ke ruangan
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          list="lbi-cad-room-list"
                          value={groupRoomInput}
                          onChange={(e) => setGroupRoomInput(e.target.value)}
                          placeholder="Nama ruangan"
                          className="luxury-input flex-1 rounded-lg px-2 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!groupRoomInput.trim()) return;
                            const ids = new Set(selectedItemsGroup.map((i) => i.id));
                            updateManyItems(ids, (it) => ({
                              ...it,
                              room_name: groupRoomInput.trim(),
                            }));
                            setGroupRoomInput('');
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold cursor-pointer"
                        >
                          Terapkan
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">
                        Terapkan master spesifikasi ke grup
                      </label>
                      <SearchableSelect
                        value=""
                        onChange={(val) => {
                          const spec = masterSpecs.find((m) => m.id === val);
                          if (!spec) return;
                          const ids = new Set(
                            selectedItemsGroup
                              .filter((i) => i.layer_key === spec.layer_key)
                              .map((i) => i.id)
                          );
                          if (ids.size === 0) return;
                          updateManyItems(ids, (it) => ({
                            ...it,
                            master_spec_id: spec.id,
                            item_type: spec.item_type,
                            spec_name: spec.name,
                            brand: spec.brand,
                            watt: spec.watt,
                            target_hours: spec.target_hours,
                            sparepart_id: spec.sparepart_id,
                          }));
                        }}
                        className="luxury-input w-full rounded-lg px-2 py-1.5 text-xs"
                      >
                        <option value="">-- pilih master --</option>
                        {masterSpecs.map((m) => (
                          <option key={m.id} value={m.id}>
                            [{getLayerLabel(m.layer_key)}] {m.brand} {m.watt} - {m.name}
                          </option>
                        ))}
                      </SearchableSelect>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => deleteSelections(cadSelections)}
                  className="w-full py-2 rounded-xl border border-rose-500/40 bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FlaticonIcon name="trash" size="xs" />
                  <span>Hapus Semua yang Terpilih</span>
                </button>
              </div>
            )}

            {/* B. SINGLE SHAPE (Garis / Kotak / Pintu / Pensil) */}
            {selectedShapeObj && (
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700/60 pb-2">
                  <span className="font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                    Properti Objek CAD ({selectedShapeObj.shape_type})
                  </span>
                  <button
                    type="button"
                    onClick={() => setCadSelections([])}
                    className="text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
                  >
                    <FlaticonIcon name="cross-small" size="sm" />
                  </button>
                </div>

                {selectedShapeObj.shape_type === 'rect' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[#475569] dark:text-slate-400 block mb-1">Lebar (W)</label>
                      <input
                        type="number"
                        value={Math.round(selectedShapeObj.w)}
                        onChange={(e) =>
                          updateSelectedShape(selectedShapeObj.id, {
                            w: Math.max(4, Number(e.target.value) || 4),
                          })
                        }
                        className="luxury-input w-full rounded-lg px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-[#475569] dark:text-slate-400 block mb-1">Tinggi (H)</label>
                      <input
                        type="number"
                        value={Math.round(selectedShapeObj.h)}
                        onChange={(e) =>
                          updateSelectedShape(selectedShapeObj.id, {
                            h: Math.max(4, Number(e.target.value) || 4),
                          })
                        }
                        className="luxury-input w-full rounded-lg px-2.5 py-1.5 font-mono"
                      />
                    </div>
                  </div>
                )}

                {selectedShapeObj.shape_type === 'door' && (
                  <div className="space-y-3 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 p-3">
                    <div>
                      <div className="flex justify-between mb-1">
                        <span className="text-slate-700 dark:text-slate-300 font-medium">Lebar pintu (px)</span>
                        <span className="font-mono font-bold text-amber-800 dark:text-amber-300">
                          {doorSize(selectedShapeObj)} px
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="range"
                          min={8}
                          max={120}
                          step={1}
                          value={doorSize(selectedShapeObj)}
                          onChange={(e) =>
                            updateSelectedShape(selectedShapeObj.id, {
                              size: Number(e.target.value),
                            })
                          }
                          className="flex-1 accent-amber-600 dark:accent-[#f59e0b]"
                        />
                        <input
                          type="number"
                          min={8}
                          max={240}
                          value={doorSize(selectedShapeObj)}
                          onChange={(e) =>
                            updateSelectedShape(selectedShapeObj.id, {
                              size: Math.max(8, Math.min(240, Number(e.target.value) || 24)),
                            })
                          }
                          className="luxury-input w-16 rounded-lg px-2 py-1 font-mono"
                        />
                      </div>
                      <div className="grid grid-cols-4 gap-1 mt-1.5">
                        {[
                          { sz: 16, lbl: 'Kecil' },
                          { sz: 24, lbl: 'Standar' },
                          { sz: 36, lbl: 'Besar' },
                          { sz: 48, lbl: 'Lebar' },
                        ].map((p) => (
                          <button
                            key={p.sz}
                            type="button"
                            onClick={() => updateSelectedShape(selectedShapeObj.id, { size: p.sz })}
                            className={`py-1 rounded text-[10.5px] font-semibold border cursor-pointer ${
                              doorSize(selectedShapeObj) === p.sz
                                ? 'bg-[#2563EB] text-white border-[#3B82F6]'
                                : 'bg-white dark:bg-[#152033] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700/60'
                            }`}
                          >
                            {p.lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <span className="text-slate-700 dark:text-slate-300 font-medium block mb-1">
                        Rotasi arah bukaan pintu
                      </span>
                      <div className="grid grid-cols-4 gap-1">
                        {[0, 90, 180, 270].map((deg) => (
                          <button
                            key={deg}
                            type="button"
                            onClick={() =>
                              updateSelectedShape(selectedShapeObj.id, { rotation: deg })
                            }
                            className={`py-1 rounded font-mono text-[10.5px] border cursor-pointer ${
                              (selectedShapeObj.rotation || 0) === deg
                                ? 'bg-[#2563EB] text-white border-[#3B82F6]'
                                : 'bg-white dark:bg-[#152033] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700/60'
                            }`}
                          >
                            {deg}°
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-2 mt-1.5">
                        <span className="text-[#475569] dark:text-slate-400">Bebas:</span>
                        <input
                          type="number"
                          min={0}
                          max={359}
                          value={selectedShapeObj.rotation || 0}
                          onChange={(e) =>
                            updateSelectedShape(selectedShapeObj.id, {
                              rotation: (((Math.round(Number(e.target.value) || 0)) % 360) + 360) % 360,
                            })
                          }
                          className="luxury-input w-20 rounded-lg px-2 py-1 font-mono"
                        />
                        <span className="text-slate-500 dark:text-slate-400">derajat</span>
                      </div>
                    </div>

                    <label className="flex items-center gap-2 font-semibold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedShapeObj.flip)}
                        onChange={(e) =>
                          updateSelectedShape(selectedShapeObj.id, { flip: e.target.checked })
                        }
                        className="accent-[#3B82F6]"
                      />
                      <span>Balik arah bukaan (cermin)</span>
                    </label>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[#475569] dark:text-slate-400 block mb-1">Warna garis</label>
                    <input
                      type="color"
                      value={selectedShapeObj.stroke || '#1e293b'}
                      onChange={(e) =>
                        updateSelectedShape(selectedShapeObj.id, { stroke: e.target.value })
                      }
                      className="w-full h-8 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 cursor-pointer"
                    />
                  </div>
                  <div>
                    <label className="text-[#475569] dark:text-slate-400 block mb-1">Tebal garis</label>
                    <input
                      type="number"
                      step={0.5}
                      min={1}
                      max={10}
                      value={selectedShapeObj.stroke_width || 2.5}
                      onChange={(e) =>
                        updateSelectedShape(selectedShapeObj.id, {
                          stroke_width: Number(e.target.value) || 2,
                        })
                      }
                      className="luxury-input w-full rounded-lg px-2.5 py-1.5 font-mono"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedShapeObj.dashed)}
                    onChange={(e) =>
                      updateSelectedShape(selectedShapeObj.id, { dashed: e.target.checked })
                    }
                    className="accent-[#3B82F6]"
                  />
                  <span>Garis putus-putus</span>
                </label>

                <button
                  type="button"
                  onClick={() => deleteSelections([{ kind: 'shape', id: selectedShapeObj.id }])}
                  className="w-full py-2 rounded-xl border border-rose-500/40 bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FlaticonIcon name="trash" size="xs" />
                  <span>Hapus Garis / Objek Ini</span>
                </button>
              </div>
            )}

            {/* C. SINGLE ROOM LABEL */}
            {selectedRoomObj && (
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700/60 pb-2">
                  <span className="font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                    Properti Teks Ruangan
                  </span>
                  <button
                    type="button"
                    onClick={() => setCadSelections([])}
                    className="text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
                  >
                    <FlaticonIcon name="cross-small" size="sm" />
                  </button>
                </div>

                <div>
                  <label className="text-[#475569] dark:text-slate-400 block mb-1">Nama Ruangan</label>
                  <input
                    type="text"
                    value={selectedRoomObj.name}
                    onChange={(e) =>
                      updateSelectedRoom(selectedRoomObj.id, { name: e.target.value })
                    }
                    className="luxury-input w-full rounded-lg px-2.5 py-1.5 font-semibold"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[#475569] dark:text-slate-400 block mb-1">Ukuran Font (px)</label>
                    <input
                      type="number"
                      min={6}
                      max={32}
                      value={selectedRoomObj.custom_font_size || activeTypography.roomFontSize}
                      onChange={(e) =>
                        updateSelectedRoom(selectedRoomObj.id, {
                          custom_font_size: Number(e.target.value) || 11,
                        })
                      }
                      className="luxury-input w-full rounded-lg px-2.5 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[#475569] dark:text-slate-400 block mb-1">Rotasi (°)</label>
                    <input
                      type="number"
                      value={selectedRoomObj.rotation || 0}
                      onChange={(e) =>
                        updateSelectedRoom(selectedRoomObj.id, {
                          rotation: Number(e.target.value) || 0,
                        })
                      }
                      className="luxury-input w-full rounded-lg px-2.5 py-1.5 font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1">
                  {[0, -90, 90].map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      onClick={() => updateSelectedRoom(selectedRoomObj.id, { rotation: deg })}
                      className={`py-1 rounded font-mono text-[10.5px] border cursor-pointer ${
                        (selectedRoomObj.rotation || 0) === deg
                          ? 'bg-[#2563EB] text-white border-[#3B82F6]'
                          : 'bg-slate-100 dark:bg-[#1e293b] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700/60'
                      }`}
                    >
                      {deg}°
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => deleteSelections([{ kind: 'room', id: selectedRoomObj.id }])}
                  className="w-full py-2 rounded-xl border border-rose-500/40 bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FlaticonIcon name="trash" size="xs" />
                  <span>Hapus Teks Ruangan</span>
                </button>
              </div>
            )}

            {/* D. SINGLE ITEM (Titik Komponen) */}
            {selectedItemObj && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700/60 pb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-9 h-7 rounded bg-white border border-slate-300 flex items-center justify-center shrink-0 overflow-hidden">
                      <LbiItemSymbol
                        itemType={selectedItemObj.item_type}
                        condition={selectedItemObj.effective_condition}
                        scale={0.78}
                      />
                    </span>
                    <span className="font-mono font-bold text-amber-800 dark:text-amber-300 truncate">
                      {selectedItemObj.item_code}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCadSelections([])}
                    className="text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
                  >
                    <FlaticonIcon name="cross-small" size="sm" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[#475569] dark:text-slate-400 block mb-0.5">Kode / ID</label>
                    <input
                      type="text"
                      value={selectedItemObj.item_code}
                      onChange={(e) =>
                        updateSelectedItem(selectedItemObj.id, { item_code: e.target.value })
                      }
                      className="luxury-input w-full rounded-lg px-2 py-1.5 font-mono font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[#475569] dark:text-slate-400 block mb-0.5">Ruangan</label>
                    <input
                      type="text"
                      list="lbi-cad-room-list"
                      value={selectedItemObj.room_name}
                      onChange={(e) =>
                        updateSelectedItem(selectedItemObj.id, { room_name: e.target.value })
                      }
                      className="luxury-input w-full rounded-lg px-2 py-1.5"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[#475569] dark:text-slate-400 block mb-0.5">Layer</label>
                    <SearchableSelect
                      value={selectedItemObj.layer_key}
                      onChange={(val) => {
                        const nextLayer = val as LbiLayerKey;
                        const defType = LBI_LAYER_MAP[nextLayer].itemTypes[0]?.value || 'tl_h';
                        updateSelectedItem(selectedItemObj.id, {
                          layer_key: nextLayer,
                          item_type: defType,
                        });
                      }}
                      className="luxury-input w-full rounded-lg px-2 py-1.5"
                    >
                      {LBI_LAYERS.map((ly) => (
                        <option key={ly.key} value={ly.key}>
                          {ly.label}
                        </option>
                      ))}
                    </SearchableSelect>
                  </div>
                  <div>
                    <label className="text-[#475569] dark:text-slate-400 block mb-0.5">Simbol</label>
                    <SearchableSelect
                      value={selectedItemObj.item_type}
                      onChange={(val) =>
                        updateSelectedItem(selectedItemObj.id, { item_type: val })
                      }
                      className="luxury-input w-full rounded-lg px-2 py-1.5"
                    >
                      {LBI_LAYER_MAP[selectedItemObj.layer_key].itemTypes.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </SearchableSelect>
                  </div>
                </div>

                <div>
                  <label className="text-[#475569] dark:text-slate-400 block mb-0.5">Master Spesifikasi</label>
                  <SearchableSelect
                    value={selectedItemObj.master_spec_id || ''}
                    onChange={(val) => {
                      const spec = masterSpecs.find((m) => m.id === val);
                      if (!spec) {
                        updateSelectedItem(selectedItemObj.id, { master_spec_id: null });
                        return;
                      }
                      updateSelectedItem(selectedItemObj.id, {
                        master_spec_id: spec.id,
                        item_type: spec.item_type,
                        spec_name: spec.name,
                        brand: spec.brand,
                        watt: spec.watt,
                        target_hours: spec.target_hours,
                        sparepart_id: spec.sparepart_id,
                      });
                    }}
                    className="luxury-input w-full rounded-lg px-2 py-1.5"
                  >
                    <option value="">-- manual --</option>
                    {masterSpecs
                      .filter((m) => m.layer_key === selectedItemObj.layer_key)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.brand} {m.watt} - {m.name}
                        </option>
                      ))}
                  </SearchableSelect>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[#475569] dark:text-slate-400 block mb-0.5">Merk</label>
                    <input
                      type="text"
                      value={selectedItemObj.brand}
                      onChange={(e) =>
                        updateSelectedItem(selectedItemObj.id, { brand: e.target.value })
                      }
                      className="luxury-input w-full rounded-lg px-2 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="text-[#475569] dark:text-slate-400 block mb-0.5">Watt / Spek</label>
                    <input
                      type="text"
                      value={selectedItemObj.watt}
                      onChange={(e) =>
                        updateSelectedItem(selectedItemObj.id, { watt: e.target.value })
                      }
                      className="luxury-input w-full rounded-lg px-2 py-1.5 font-mono"
                    />
                  </div>
                </div>

                {/* Skala & Rotasi Simbol */}
                <div className="rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 p-2.5 space-y-2.5">
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-slate-700 dark:text-slate-300">Ukuran simbol</span>
                      <span className="font-mono font-bold text-amber-800 dark:text-amber-300">
                        {Math.round((Number(selectedItemObj.scale) || 1) * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={40}
                      max={250}
                      step={10}
                      value={Math.round((Number(selectedItemObj.scale) || 1) * 100)}
                      onChange={(e) =>
                        updateSelectedItem(selectedItemObj.id, {
                          scale: Number(e.target.value) / 100,
                        })
                      }
                      className="w-full accent-amber-600 dark:accent-[#f59e0b]"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-slate-700 dark:text-slate-300">Rotasi simbol</span>
                      <span className="font-mono font-bold text-amber-800 dark:text-amber-300">
                        {normalizeRotation(selectedItemObj.rotation)}°
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={5}
                      value={normalizeRotation(selectedItemObj.rotation)}
                      onChange={(e) =>
                        updateSelectedItem(selectedItemObj.id, {
                          rotation: Number(e.target.value),
                        })
                      }
                      className="w-full accent-amber-600 dark:accent-[#f59e0b]"
                    />
                    <div className="grid grid-cols-5 gap-1 mt-1">
                      {[0, 45, 90, -45, -90].map((deg) => (
                        <button
                          key={deg}
                          type="button"
                          onClick={() =>
                            updateSelectedItem(selectedItemObj.id, { rotation: deg })
                          }
                          className={`py-0.5 rounded font-mono text-[10px] border cursor-pointer ${
                            normalizeRotation(selectedItemObj.rotation) === deg
                              ? 'bg-[#2563EB] text-white border-[#3B82F6]'
                              : 'bg-white dark:bg-[#152033] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700/60'
                          }`}
                        >
                          {deg}°
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Parameter AC Unit / Air Curtain + Kartu Mesin */}
                {(selectedItemObj.layer_key === 'ac_unit' ||
                  selectedItemObj.layer_key === 'air_curtain') && (
                  <div className="rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 p-2.5 space-y-2">
                    <p className="text-[10.5px] font-semibold text-amber-800 dark:text-amber-300 uppercase">
                      Parameter {getLayerLabel(selectedItemObj.layer_key)} &amp; Kartu Mesin
                    </p>
                    <div className="grid grid-cols-3 gap-1.5">
                      <div>
                        <label className="text-[10px] text-[#475569] dark:text-slate-400 block">Kapasitas</label>
                        <input
                          type="text"
                          value={String(selectedItemObj.extra_props?.kapasitas || '')}
                          onChange={(e) =>
                            updateSelectedItem(selectedItemObj.id, {
                              extra_props: {
                                ...(selectedItemObj.extra_props || {}),
                                kapasitas: e.target.value,
                              },
                            })
                          }
                          className="luxury-input w-full rounded px-1.5 py-1 text-[11px]"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-[#475569] dark:text-slate-400 block">Freon</label>
                        <input
                          type="text"
                          value={String(selectedItemObj.extra_props?.freon || '')}
                          onChange={(e) =>
                            updateSelectedItem(selectedItemObj.id, {
                              extra_props: {
                                ...(selectedItemObj.extra_props || {}),
                                freon: e.target.value,
                              },
                            })
                          }
                          className="luxury-input w-full rounded px-1.5 py-1 text-[11px]"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-[#475569] dark:text-slate-400 block">Jadwal PM</label>
                        <input
                          type="text"
                          value={String(selectedItemObj.extra_props?.jadwal_pm || '')}
                          onChange={(e) =>
                            updateSelectedItem(selectedItemObj.id, {
                              extra_props: {
                                ...(selectedItemObj.extra_props || {}),
                                jadwal_pm: e.target.value,
                              },
                            })
                          }
                          className="luxury-input w-full rounded px-1.5 py-1 text-[11px]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="text-[10px] text-[#475569] dark:text-slate-400 block mb-0.5">
                        Tautkan ke Master Aset (Kartu Mesin)
                      </label>
                      <SearchableSelect
                        value={selectedItemObj.asset_id || ''}
                        recentKey="mesin"
                        placeholder="-- Tidak ditautkan --"
                        searchPlaceholder="Cari kode, nama mesin, atau area..."
                        onChange={(val) =>
                          updateSelectedItem(selectedItemObj.id, {
                            asset_id: val || null,
                          })
                        }
                        options={[
                          { value: '', label: '-- Tidak ditautkan --' },
                          ...assets.map((a) => buildAssetOption(a)),
                        ]}
                        className="luxury-input w-full rounded-lg px-2 py-1 text-[11px]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-[#475569] dark:text-slate-400 block mb-0.5">
                        Tautkan ke Jadwal PM
                      </label>
                      <SearchableSelect
                        value={selectedItemObj.pm_plan_id || ''}
                        onChange={(val) =>
                          updateSelectedItem(selectedItemObj.id, {
                            pm_plan_id: val || null,
                          })
                        }
                        className="luxury-input w-full rounded-lg px-2 py-1 text-[11px]"
                      >
                        <option value="">-- Tidak ditautkan --</option>
                        {pmPlans.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.plan_code} — {p.mesin} ({p.frekuensi})
                          </option>
                        ))}
                      </SearchableSelect>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <label className="text-[10px] text-[#475569] dark:text-slate-400 block">Pasang</label>
                    <input
                      type="date"
                      value={selectedItemObj.installed_at}
                      onChange={(e) =>
                        updateSelectedItem(selectedItemObj.id, { installed_at: e.target.value })
                      }
                      className="luxury-input w-full rounded-lg px-1.5 py-1 text-[10.5px]"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-[#475569] dark:text-slate-400 block">Jam/Hari</label>
                    <input
                      type="number"
                      min={0}
                      max={24}
                      value={selectedItemObj.daily_hours}
                      onChange={(e) =>
                        updateSelectedItem(selectedItemObj.id, {
                          daily_hours: Number(e.target.value) || 0,
                        })
                      }
                      className="luxury-input w-full rounded-lg px-1.5 py-1 font-mono text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-[#475569] dark:text-slate-400 block">Target Jam</label>
                    <input
                      type="number"
                      min={0}
                      value={selectedItemObj.target_hours}
                      onChange={(e) =>
                        updateSelectedItem(selectedItemObj.id, {
                          target_hours: Number(e.target.value) || 0,
                        })
                      }
                      className="luxury-input w-full rounded-lg px-1.5 py-1 font-mono text-[11px]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <label className="text-[10px] text-[#475569] dark:text-slate-400 block">Status</label>
                    <SearchableSelect
                      value={selectedItemObj.status}
                      onChange={(val) => {
                        const st = val as LbiConditionStatus;
                        updateSelectedItem(selectedItemObj.id, {
                          status: st,
                          effective_condition: st,
                        });
                      }}
                      className="luxury-input w-full rounded-lg px-1.5 py-1 text-[11px]"
                    >
                      <option value="normal">Normal</option>
                      <option value="warning">Warning</option>
                      <option value="broken">Rusak</option>
                    </SearchableSelect>
                  </div>
                  <div>
                    <label className="text-[10px] text-[#475569] dark:text-slate-400 block">Pcs</label>
                    <input
                      type="number"
                      min={1}
                      value={selectedItemObj.pcs}
                      onChange={(e) =>
                        updateSelectedItem(selectedItemObj.id, {
                          pcs: Math.max(1, Number(e.target.value) || 1),
                        })
                      }
                      className="luxury-input w-full rounded-lg px-1.5 py-1 font-mono text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-[#475569] dark:text-slate-400 block">Rusak</label>
                    <input
                      type="number"
                      min={0}
                      max={selectedItemObj.pcs}
                      value={selectedItemObj.rusak_pcs}
                      onChange={(e) =>
                        updateSelectedItem(selectedItemObj.id, {
                          rusak_pcs: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="luxury-input w-full rounded-lg px-1.5 py-1 font-mono text-[11px]"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[10px] text-[#475569] dark:text-slate-400 block mb-0.5">
                    Sparepart Gudangku
                  </label>
                  <SearchableSelect
                    value={selectedItemObj.sparepart_id || ''}
                    recentKey="sparepart"
                    placeholder="-- Belum ditautkan --"
                    searchPlaceholder="Cari kode, nama, rak, atau SKU..."
                    onChange={(val) =>
                      updateSelectedItem(selectedItemObj.id, {
                        sparepart_id: val || null,
                      })
                    }
                    options={[
                      { value: '', label: '-- Belum ditautkan --' },
                      ...spareparts.map((sp) => buildSparepartOption(sp)),
                    ]}
                    className="luxury-input w-full rounded-lg px-2 py-1 text-[11px]"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => deleteSelections([{ kind: 'item', id: selectedItemObj.id }])}
                  className="w-full py-2 rounded-xl border border-rose-500/40 bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FlaticonIcon name="trash" size="xs" />
                  <span>Hapus Titik Ini</span>
                </button>
              </div>
            )}

            {/* E. PANDUAN WEB-CAD (Saat 0 Objek Terpilih — Persis Screenshot 1) */}
            {cadSelections.length === 0 && (
              <div className="space-y-2.5 text-slate-700 dark:text-slate-300 leading-relaxed">
                <div className="font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300 border-b border-slate-200 dark:border-slate-700/60 pb-2">
                  Panduan Web-CAD
                </div>
                <p>
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">Layer:</strong> yang bisa diedit hanya titik
                  layer yang <strong className="text-[#0f172a] dark:text-[#f8fafc]">tampil</strong>. Sembunyikan layer
                  lain lewat chip layer supaya tidak ikut terpilih / tergeser.
                </p>
                <p>
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">Pilih/Geser:</strong> tekan lalu seret titik,
                  teks ruangan, atau garis untuk memindahkan (otomatis snap mengikuti{' '}
                  <strong className="text-amber-800 dark:text-amber-300">
                    {gridSnapPx > 1 ? `Grid ${gridSnapPx}px` : 'Bebas 1px'}
                  </strong>
                  ). Klik dobel area kosong untuk menambah titik baru di layer{' '}
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">{getLayerLabel(cadTargetLayer)}</strong>.
                </p>
                <p>
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">Pilih banyak:</strong> seret kotak dari area
                  kosong denah, atau <strong className="text-[#0f172a] dark:text-[#f8fafc]">Shift+klik</strong> objek
                  satu per satu. <strong className="text-[#0f172a] dark:text-[#f8fafc]">Ctrl+A</strong> pilih semua,{' '}
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">Delete</strong> hapus,{' '}
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">panah</strong> geser halus,{' '}
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">Esc</strong> batal pilih.
                </p>
                <p>
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">Garis / Kotak:</strong> tekan di titik awal,
                  seret, lepas di titik akhir. <strong className="text-emerald-700 dark:text-emerald-400">Magnet Snap</strong>{' '}
                  menempelkan ujung ke sudut garis terdekat{' '}
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">dan ke ujung pintu</strong> (titik hijau).
                </p>
                <p>
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">Pintu:</strong> klik sekali untuk menaruh pintu.
                  Pilih pintu lalu seret <strong className="text-[#0f172a] dark:text-[#f8fafc]">kotak putih</strong> di
                  ujung daunnya untuk memperbesar / memperkecil; atur juga di panel kanan (lebar,
                  rotasi, balik arah).
                </p>
                <p>
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">Rotasi titik:</strong> pilih titik lalu atur
                  rotasi di panel kanan, atau tekan <strong className="text-[#0f172a] dark:text-[#f8fafc]">R</strong> /{' '}
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">Shift+R</strong> (15° per tekan).
                </p>
                <p>
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">Kontrol Navigasi:</strong>{' '}
                  <strong className="text-amber-800 dark:text-amber-300">Ctrl + Scroll</strong> Zoom In/Out,{' '}
                  <strong className="text-amber-800 dark:text-amber-300">Shift + Scroll</strong> geser kiri/kanan, dan{' '}
                  <strong className="text-amber-800 dark:text-amber-300">Klik &amp; Drag Scroll (Tombol Tengah)</strong>{' '}
                  murni menggeser denah tanpa memindahkan objek di bawahnya.
                </p>
                <p className="text-[#475569] dark:text-slate-400 pt-1 border-t border-slate-200 dark:border-slate-700/60">
                  Semua perubahan baru tersimpan setelah menekan{' '}
                  <strong className="text-emerald-700 dark:text-emerald-400">Simpan</strong>.{' '}
                  <strong className="text-rose-600 dark:text-rose-400">Cancel</strong> mengembalikan denah seperti
                  sebelum diedit.
                </p>
              </div>
            )}

            <datalist id="lbi-cad-room-list">
              {allRoomNames.map((rn) => (
                <option key={rn} value={rn} />
              ))}
            </datalist>
          </aside>
        )}

        {/* ==================================================================
         * PANEL KANAN — MODE MONITORING KELILING
         * ================================================================== */}
        {mode === 'inspect' && (
          <aside className="w-[310px] xl:w-[360px] shrink-0 h-full overflow-y-auto rounded-2xl bg-white dark:bg-[#152033] border border-violet-500/35 p-3.5 space-y-3 text-xs">
            <div className="space-y-2 border-b border-slate-200 dark:border-slate-700/60 pb-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-violet-700 dark:text-violet-300 uppercase tracking-wide">
                  Lembar Monitoring
                </span>
                <span className="font-mono font-bold text-amber-800 dark:text-amber-300 tabular-nums">
                  {monProgress.checked}/{monProgress.total}
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 dark:bg-[#1e293b] overflow-hidden border border-slate-200 dark:border-slate-700/60">
                <div
                  className="h-full bg-emerald-500 transition-colors"
                  style={{
                    width: `${
                      monProgress.total > 0
                        ? Math.round((monProgress.checked / monProgress.total) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <SearchableSelect
                  value={inspectShift}
                  onChange={(val) => setInspectShift(Number(val))}
                  className="luxury-input rounded-lg px-2 py-1.5 text-xs"
                >
                  <option value={1}>Shift 1</option>
                  <option value={2}>Shift 2</option>
                  <option value={3}>Shift 3</option>
                </SearchableSelect>
                <button
                  type="button"
                  onClick={handleMarkAllMonVisibleNormal}
                  className="px-2 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300 font-semibold cursor-pointer"
                >
                  Semua Tampil Normal
                </button>
              </div>

              <input
                type="text"
                value={inspectNotes}
                onChange={(e) => setInspectNotes(e.target.value)}
                placeholder="Catatan umum keliling inspeksi..."
                className="luxury-input w-full rounded-lg px-2.5 py-1.5 text-xs"
              />
            </div>

            <div className="space-y-2">
              {visibleMonItems.map((it) => {
                const entry = inspectDraft[it.id];
                const isChecked = Boolean(entry?.checked);
                const status = entry?.condition_status ?? it.effective_condition;
                const isFocused = activeMonItemId === it.id;
                const lyMeta = LBI_LAYER_MAP[it.layer_key];

                return (
                  <div
                    key={it.id}
                    onClick={() => setActiveMonItemId(it.id)}
                    className={`rounded-xl p-2.5 border transition-colors cursor-pointer space-y-2 ${
                      isFocused
                        ? 'bg-sky-50 dark:bg-[#171D2A] border-sky-400 dark:border-[#38bdf8]/45'
                        : isChecked
                        ? 'bg-emerald-500/[0.06] border-emerald-500/30'
                        : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label
                        className="flex items-center gap-2 min-w-0 cursor-pointer"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) =>
                            updateInspectItem(it, {
                              checked: e.target.checked,
                              condition_status: status,
                            })
                          }
                          className="accent-emerald-500"
                        />
                        <span className="font-mono font-bold text-[#0f172a] dark:text-[#f8fafc] truncate">
                          {it.item_code}
                        </span>
                      </label>
                      <span className="text-[10.5px] text-[#475569] dark:text-slate-400 truncate">
                        {it.room_name || '-'}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { val: 'normal', lbl: 'Normal', cls: 'bg-emerald-600 text-white' },
                          { val: 'warning', lbl: 'Warning', cls: 'bg-amber-500 text-slate-950' },
                          { val: 'broken', lbl: 'Rusak', cls: 'bg-rose-600 text-white' },
                        ] as const
                      ).map((st) => (
                        <button
                          key={st.val}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            updateInspectItem(it, {
                              checked: true,
                              condition_status: st.val,
                            });
                          }}
                          className={`py-1 rounded-lg text-[10.5px] font-semibold border cursor-pointer ${
                            status === st.val && isChecked
                              ? `${st.cls} border-transparent`
                              : 'bg-white dark:bg-[#152033] text-[#475569] dark:text-slate-400 border-slate-200 dark:border-slate-700/60'
                          }`}
                        >
                          {st.lbl}
                        </button>
                      ))}
                    </div>

                    {/* Checklist detail saat titik difokuskan */}
                    {isFocused && (
                      <div
                        className="pt-2 border-t border-slate-200 dark:border-slate-700/60 space-y-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {lyMeta.checklist.map((chk) => {
                          const curVal = entry?.checklist_data?.[chk.id];
                          if (chk.type === 'number') {
                            return (
                              <div key={chk.id} className="flex items-center justify-between gap-2">
                                <span className="text-[11px] text-slate-700 dark:text-slate-300">{chk.label}</span>
                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    value={curVal !== undefined ? String(curVal) : ''}
                                    onChange={(e) =>
                                      updateInspectItem(it, {
                                        checked: true,
                                        checklist_data: {
                                          ...(entry?.checklist_data || {}),
                                          [chk.id]: e.target.value,
                                        },
                                      })
                                    }
                                    className="luxury-input w-16 rounded px-1.5 py-0.5 font-mono text-[11px]"
                                  />
                                  <span className="text-[10px] text-slate-500 dark:text-slate-400">{chk.unit}</span>
                                </div>
                              </div>
                            );
                          }
                          return (
                            <div key={chk.id} className="flex items-center justify-between gap-2">
                              <span className="text-[11px] text-slate-700 dark:text-slate-300 leading-snug">
                                {chk.label}
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                {(['OK', 'NG'] as const).map((ans) => (
                                  <button
                                    key={ans}
                                    type="button"
                                    onClick={() =>
                                      updateInspectItem(it, {
                                        checked: true,
                                        condition_status:
                                          ans === 'NG' && status === 'normal' ? 'warning' : status,
                                        checklist_data: {
                                          ...(entry?.checklist_data || {}),
                                          [chk.id]: ans,
                                        },
                                      })
                                    }
                                    className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                                      curVal === ans
                                        ? ans === 'OK'
                                          ? 'bg-emerald-600 text-white'
                                          : 'bg-rose-600 text-white'
                                        : 'bg-white dark:bg-[#152033] text-[#475569] dark:text-slate-400 border border-slate-200 dark:border-slate-700/60'
                                    }`}
                                  >
                                    {ans}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                        <input
                          type="text"
                          value={entry?.note || ''}
                          onChange={(e) =>
                            updateInspectItem(it, { checked: true, note: e.target.value })
                          }
                          placeholder="Catatan temuan titik..."
                          className="luxury-input w-full rounded-lg px-2 py-1 text-[11px]"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>
        )}
      </div>

      {/* ====================================================================
       * BAR PETUNJUK BAWAH (Persis LBI_App.html — 1 baris tipis)
       * ==================================================================== */}
      <div className="shrink-0 border-t border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220] px-3 py-1.5 flex items-center justify-between gap-3 text-[11px] text-[#475569] dark:text-slate-400">
        <p className="truncate">
          <strong className="text-[#0f172a] dark:text-[#f8fafc]">Ctrl+Scroll</strong> zoom ·{' '}
          <strong className="text-[#0f172a] dark:text-[#f8fafc]">Shift+Scroll</strong> geser kiri/kanan ·{' '}
          <strong className="text-[#0f172a] dark:text-[#f8fafc]">Klik &amp; Drag Scroll (Tengah)</strong> murni geser denah tanpa geser objek ·{' '}
          Klik chip layer (2x = solo) · Klik titik untuk detail &amp; ganti komponen.
        </p>
        <span className="shrink-0 font-mono text-[10.5px] text-slate-500 dark:text-slate-400 hidden md:inline">
          {activeArea ? `LAYOUT ${activeArea.title.toUpperCase()}` : ''}
        </span>
      </div>

      {/* ====================================================================
       * DRAWERS & MODALS
       * ==================================================================== */}
      <LbiItemDetailDrawer
        item={detailItem}
        open={Boolean(detailItem)}
        onClose={() => setDetailItemId(null)}
      />

      <StartMonitoringModal
        open={startMonModalOpen}
        onClose={() => setStartMonModalOpen(false)}
        areas={areas}
        initialAreaKey={selectedAreaKey}
        allItems={allItems}
        initialLayers={Array.from(visibleLayers)}
        onStart={handleConfirmStartMonitoring}
      />

      <MasterSpecPopulationModal
        open={masterModalOpen}
        onClose={() => setMasterModalOpen(false)}
        canEdit={canOpenCad}
        activeArea={activeArea}
        allItems={allItems}
        masterSpecs={masterSpecs}
        spareparts={spareparts}
        onSaveBatch={handleSaveMasterBatch}
        onImportJson={canOpenCad ? handleImportJson : undefined}
        saving={savingMaster}
        importing={importLegacyJson.isPending}
      />

      <TypographyModal
        open={typoModalOpen}
        onClose={() => setTypoModalOpen(false)}
        typography={activeTypography}
        onChange={(next) => {
          setTypographyOverride(next);
          if (mode === 'cad') setCadDirty(true);
        }}
        onUniformRoomFontSizes={() => {
          if (mode === 'cad') {
            pushUndoSnapshot();
            setDraftRooms((prev) =>
              (prev ?? activeDataRef.current.rooms).map((r) => ({
                ...r,
                custom_font_size: activeTypography.roomFontSize,
              }))
            );
            setToastMsg({
              type: 'ok',
              text: `Semua teks ruangan disamakan ke ${activeTypography.roomFontSize}px (tekan Simpan untuk menyimpan).`,
            });
          } else {
            setToastMsg({
              type: 'err',
              text: 'Masuk ke Edit Layout terlebih dahulu untuk menyeragamkan ukuran font seluruh ruangan.',
            });
          }
        }}
        onPersist={canOpenCad ? handlePersistTypography : undefined}
      />

      {activeArea && (
        <AddPointModal
          open={addPointModal.open}
          onClose={() => setAddPointModal({ open: false, pos: null })}
          areaId={activeArea.id}
          initialLayer={cadTargetLayer}
          initialPos={addPointModal.pos}
          roomNames={allRoomNames}
          masterSpecs={masterSpecs}
          existingCountByLayer={itemCountByLayer}
          onConfirm={handleConfirmAddPoint}
          saving={upsertItem.isPending}
        />
      )}

      <AddRoomModal
        open={addRoomModalOpen}
        onClose={() => setAddRoomModalOpen(false)}
        defaultFontSize={activeTypography.roomFontSize}
        onConfirm={handleAddRoomLabel}
      />

      <LbiPrintModal
        open={printModalOpen}
        onClose={() => setPrintModalOpen(false)}
        areas={areas}
        activeArea={activeArea}
        allShapes={allShapes}
        allRooms={allRooms}
        allItems={allItems}
        visibleLayers={visibleLayers}
        showItemLabels={showItemLabels}
        showRoomLabels={showRoomLabels}
        hideAllPoints={hideAllPoints}
        hiddenRoomsByArea={hiddenRoomsByArea}
        typography={activeTypography}
      />

      {/* Modal Arsip Laporan Inspeksi & Riwayat Penggantian */}
      <DraggableModal
        open={reportsDrawerOpen}
        onClose={() => {
          setReportsDrawerOpen(false);
          setSelectedReport(null);
        }}
        title={
          reportsTab === 'inspections'
            ? 'Arsip Laporan Inspeksi Layout LBI'
            : 'Log Riwayat Penggantian / Perbaikan'
        }
        icon="document"
        size="xl"
        activeTabId={reportsTab}
        onTabChange={(id) => {
          setReportsTab(id as 'inspections' | 'replacements');
          setSelectedReport(null);
        }}
        footer={
          <TactileButton
            variant="secondary"
            onClick={() => {
              setReportsDrawerOpen(false);
              setSelectedReport(null);
            }}
            className="px-4 py-2 text-xs"
          >
            Tutup
          </TactileButton>
        }
        tabs={[
          {
            id: 'inspections',
            label: `Laporan Inspeksi (${inspectionReports.length})`,
            icon: 'clipboard-list-check',
            content: selectedReport ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedReport(null)}
                    className="inline-flex items-center gap-1.5 text-xs text-blue-700 dark:text-blue-300 hover:underline cursor-pointer"
                  >
                    <FlaticonIcon name="arrow-left" size="xs" />
                    <span>Kembali ke daftar laporan</span>
                  </button>
                  <span className="font-mono text-xs text-amber-800 dark:text-amber-300">
                    {selectedReport.report_code}
                  </span>
                </div>

                {reportDetailLoading ? (
                  <SkeletonBlock className="h-40 w-full rounded-xl" />
                ) : (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 overflow-hidden">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-white dark:bg-[#152033] border-b border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400">
                          <th className="px-3 py-2 text-left">Kode</th>
                          <th className="px-3 py-2 text-left">Ruangan</th>
                          <th className="px-3 py-2 text-center">Kondisi</th>
                          <th className="px-3 py-2 text-right">Wear</th>
                          <th className="px-3 py-2 text-left">Catatan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                        {reportDetailItems.map((it) => {
                          const cm = CONDITION_META[it.condition_status] ?? CONDITION_META.normal;
                          return (
                            <tr key={it.id}>
                              <td className="px-3 py-2 font-mono font-semibold">{it.item_code}</td>
                              <td className="px-3 py-2 text-slate-700 dark:text-slate-300">{it.room_name || '-'}</td>
                              <td className="px-3 py-2 text-center">
                                <StatusBadge tone={cm.tone} label={cm.label} />
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">
                                {formatNumberId(it.wear_pct, 1)}%
                              </td>
                              <td className="px-3 py-2 text-[#475569] dark:text-slate-400">{it.note || '-'}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : reportsLoading ? (
              <SkeletonBlock className="h-64 w-full rounded-xl" />
            ) : inspectionReports.length === 0 ? (
              <EmptyState
                icon="clipboard-list-check"
                title="Belum ada laporan inspeksi"
                description="Mulai Mode Monitoring untuk mencatat hasil pengecekan keliling area."
              />
            ) : (
              <VirtualTable
                data={inspectionReports}
                columns={inspectionColumns}
                getRowKey={(r) => r.id}
                maxHeightClass="max-h-[460px]"
                onRowClick={(r) => setSelectedReport(r)}
              />
            ),
          },
          {
            id: 'replacements',
            label: `Riwayat Penggantian (${replacements.length})`,
            icon: 'time-past',
            content: replacementsLoading ? (
              <SkeletonBlock className="h-64 w-full rounded-xl" />
            ) : replacements.length === 0 ? (
              <EmptyState
                icon="time-past"
                title="Belum ada riwayat penggantian"
                description="Klik salah satu titik komponen pada denah untuk mencatat penggantian atau perbaikan."
              />
            ) : (
              <VirtualTable
                data={replacements}
                columns={replacementColumns}
                getRowKey={(r) => r.id}
                maxHeightClass="max-h-[460px]"
              />
            ),
          },
        ]}
      />
    </div>
  );
};
