import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download } from 'lucide-react';
import type { MasterAssetFull } from '../../hooks/useMasterDatabaseQueries';
import type {
  PmFrequency,
  PmHistoryRecord,
  PmPlanRecord,
  PmScheduleRevision,
} from '../../hooks/useMaintenanceQueries';
import {
  useDeletePmPlan,
  usePmHistoriesByYear,
  useReorderPmAssets,
  useSavePmPlan,
} from '../../hooks/useMaintenanceQueries';
import {
  MONTH_NAMES_ID,
  buildMonthlyPmMatrix,
  buildPmCategoryTabs,
  buildPmMachineCardData,
  computePmDataset,
  filterAssetsByCategoryTab,
  formatShortDateId,
  resolveEffectiveFrequency,
  sortAssetsForPm,
  type PmDisplayMode,
  type PmGridCell,
  type PmMachineCardData,
  type PmMatrixMachineRow,
} from '../../utils/pmScheduleEngine';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { InstantSearchInput } from '../../components/ui/InstantSearchInput';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SkeletonTableRows } from '../../components/ui/SkeletonShimmer';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { useTabStore } from '../../stores/useTabStore';
import { PmMachineCardModal } from './PmMachineCardModal';
import { PmMonthlyPrintModal } from './PmMonthlyPrintModal';
import { PmQrMonitorFormModal } from './PmQrMonitorFormModal';
import { PmAssetQrA4PrintModal } from './PmAssetQrA4PrintModal';
import { PmExecutionReportModal } from './PmExecutionReportModal';
import {
  buildPmReportPayloadFromHistory,
  type PmExecutionReportPayload,
} from '../../utils/pmExecutionReportPdf';
import {
  ScheduleExportModal,
  type SchedulePrintRequestPayload,
  type ScheduleQrPreviewRequestPayload,
} from './ScheduleExportModal';

interface CellHoverTooltipState {
  centerX: number;
  topY: number;
  bottomY: number;
  entries: Array<{
    shiftLabel: string;
    technicians: string;
  }>;
}

function formatHistoryShiftLabel(h: PmHistoryRecord): string {
  const code = (h.shift_code || '').trim().toUpperCase();
  if (code === 'S1' || code === 'SHIFT 1') return 'Shift 1';
  if (code === 'S2' || code === 'SHIFT 2') return 'Shift 2';
  if (code === 'S3' || code === 'SHIFT 3') return 'Shift 3';
  if (h.shift === 1 || h.shift === 2 || h.shift === 3) return `Shift ${h.shift}`;
  if (code) return code;
  return 'Shift -';
}

function formatHistoryTechnicians(h: PmHistoryRecord): string {
  const names = [h.teknisi_1, h.teknisi_2, h.teknisi_3]
    .map((s) => (s || '').trim())
    .filter(Boolean);
  if (names.length > 0) return names.join(', ');
  if (h.created_by_name && h.created_by_name.trim()) return h.created_by_name.trim();
  return 'Teknisi MTC';
}

interface PmMonthlyScheduleViewProps {
  assets: MasterAssetFull[];
  loadingAssets: boolean;
  plans: PmPlanRecord[];
  revisions: PmScheduleRevision[];
  fallbackHistories: PmHistoryRecord[];
  wibDate: string;
  canOperate: boolean;
  canManage: boolean;
  onOpenCmmsCard: (assetId: string) => void;
  onOpenQrMonitoring?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

type PageSizeOption = '15' | '25' | '50' | 'all';

const YEARS = [2024, 2025, 2026, 2027, 2028, 2029, 2030] as const;

const FULL_FREQUENCIES: PmFrequency[] = [
  'Harian',
  'Mingguan',
  '2 Mingguan',
  'Bulanan',
  '2 Bulanan',
  '3 Bulanan',
  '6 Bulanan',
  'Tahunan',
];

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

export const PmMonthlyScheduleView: React.FC<PmMonthlyScheduleViewProps> = ({
  assets,
  loadingAssets,
  plans,
  revisions,
  fallbackHistories,
  wibDate,
  canOperate,
  canManage,
  onOpenCmmsCard,
  onOpenQrMonitoring,
  onDirtyChange,
}) => {
  const initialYear = useMemo(() => {
    const y = Number((wibDate || '2026-01-01').slice(0, 4));
    return y >= 2024 && y <= 2030 ? y : 2026;
  }, [wibDate]);

  const initialMonth = useMemo(() => {
    const m = Number((wibDate || '2026-01-01').slice(5, 7));
    return m >= 1 && m <= 12 ? m : 1;
  }, [wibDate]);

  const [selectedYear, setSelectedYear] = useState<number>(initialYear);
  const [selectedMonth, setSelectedMonth] = useState<number>(initialMonth);
  const [customRefDateIso, setCustomRefDateIso] = useState<string | null>(null);
  const refDateIso = customRefDateIso ?? (wibDate || '2026-12-09');
  const [displayMode, setDisplayMode] = useState<PmDisplayMode>('lengkap');
  const [selectedTabId, setSelectedTabId] = useState<string>('Mesin LBI 1');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Pagination controls
  const [pageSizeOpt, setPageSizeOpt] = useState<PageSizeOption>('25');
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Reorder mode (Super Admin & Admin only)
  const [reorderMode, setReorderMode] = useState<boolean>(false);
  const [draftOrderIds, setDraftOrderIds] = useState<string[]>([]);
  const [selectedRowIds, setSelectedRowIds] = useState<Record<string, boolean>>({});
  const [reorderDirty, setReorderDirty] = useState<boolean>(false);
  const [draggedIds, setDraggedIds] = useState<string[]>([]);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [dropPosition, setDropPosition] = useState<'before' | 'after'>('before');
  const [movePositionMode, setMovePositionMode] = useState<'before' | 'after'>('before');
  const [moveTargetAssetId, setMoveTargetAssetId] = useState<string>('');
  const [reorderFeedback, setReorderFeedback] = useState<string | null>(null);
  const [lastCreatedQrCode, setLastCreatedQrCode] = useState<string | null>(null);

  // Modals & Drawers
  const [cardAssetId, setCardAssetId] = useState<string | null>(null);
  const [cellDetail, setCellDetail] = useState<{
    row: PmMatrixMachineRow;
    cell: PmGridCell;
  } | null>(null);
  const [exportModalOpen, setExportModalOpen] = useState<boolean>(false);
  const [printRequest, setPrintRequest] = useState<SchedulePrintRequestPayload | null>(null);
  const [qrA4Request, setQrA4Request] = useState<ScheduleQrPreviewRequestPayload | null>(null);
  const [qrMonitorModalOpen, setQrMonitorModalOpen] = useState<boolean>(false);
  const [cellTooltip, setCellTooltip] = useState<CellHoverTooltipState | null>(null);
  const [reportModalPayload, setReportModalPayload] =
    useState<PmExecutionReportPayload | null>(null);

  // Inline Edit Mesin & Plan Drawer (from Kartu PM)
  const [editPlanAsset, setEditPlanAsset] = useState<MasterAssetFull | null>(null);
  const [newPlanFreq, setNewPlanFreq] = useState<PmFrequency>('Bulanan');
  const [newPlanHari, setNewPlanHari] = useState<string>('Bebas');
  const [newPlanMulai, setNewPlanMulai] = useState<string>('');
  const [newPlanAkhir, setNewPlanAkhir] = useState<string>('');
  const [newPlanCatatan, setNewPlanCatatan] = useState<string>('');

  const [tableScrollEl, setTableScrollEl] = useState<HTMLDivElement | null>(null);

  const { data: yearHistories = [], isLoading: loadingYearHistories } =
    usePmHistoriesByYear(selectedYear);
  const openPmChecklistTab = useTabStore((s) => s.openPmChecklistTab);
  const reorderMutation = useReorderPmAssets();
  const savePlanMutation = useSavePmPlan();
  const deletePlanMutation = useDeletePmPlan();

  // Merge year-scoped histories with fallback histories (deduplicated by id)
  const mergedHistories = useMemo(() => {
    const map = new Map<string, PmHistoryRecord>();
    for (const h of fallbackHistories) map.set(h.id, h);
    for (const h of yearHistories) map.set(h.id, h);
    return Array.from(map.values());
  }, [fallbackHistories, yearHistories]);

  // Report dirty state to parent Keep-Alive tab
  useEffect(() => {
    onDirtyChange?.(reorderMode && reorderDirty);
  }, [reorderMode, reorderDirty, onDirtyChange]);

  // Category & Building tabs auto-synced from master_assets
  const categoryTabs = useMemo(() => buildPmCategoryTabs(assets), [assets]);

  const activeTabId = useMemo(() => {
    if (categoryTabs.length === 0) return selectedTabId;
    return categoryTabs.some((t) => t.id === selectedTabId)
      ? selectedTabId
      : categoryTabs[0].id;
  }, [categoryTabs, selectedTabId]);

  const activeCategoryTab = useMemo(
    () => categoryTabs.find((t) => t.id === activeTabId) || categoryTabs[0],
    [categoryTabs, activeTabId]
  );

  // Full dataset calculation for selected year + Tanggal Acuan
  const dataset = useMemo(
    () =>
      computePmDataset({
        assets,
        plans,
        histories: mergedHistories,
        revisions,
        year: selectedYear,
        refDateIso,
      }),
    [assets, plans, mergedHistories, revisions, selectedYear, refDateIso]
  );

  // Assets in active tab
  const categoryAssets = useMemo(
    () => filterAssetsByCategoryTab(assets, activeTabId),
    [assets, activeTabId]
  );

  // Build monthly matrix
  const fullMatrix = useMemo(
    () =>
      buildMonthlyPmMatrix({
        dataset,
        categoryAssets,
        year: selectedYear,
        month: selectedMonth,
        displayMode,
        customOrderIds: reorderMode ? draftOrderIds : null,
      }),
    [dataset, categoryAssets, selectedYear, selectedMonth, displayMode, reorderMode, draftOrderIds]
  );

  // Apply instant search filter (Nama Mesin, Kode Ruangan RMXX, Kategori/Area, Kode Aset)
  // Tanpa mereset posisi scroll horizontal tanggal!
  const filteredRows = useMemo(() => {
    if (reorderMode || !searchQuery.trim()) return fullMatrix.rows;
    const q = searchQuery.trim().toLowerCase();
    return fullMatrix.rows.filter((r) => {
      return (
        r.asset.asset_name.toLowerCase().includes(q) ||
        r.asset.asset_code.toLowerCase().includes(q) ||
        (r.asset.room_code || '').toLowerCase().includes(q) ||
        (r.asset.master_rooms?.room_code || '').toLowerCase().includes(q) ||
        (r.asset.master_rooms?.room_name || '').toLowerCase().includes(q) ||
        (r.asset.category || '').toLowerCase().includes(q) ||
        (r.asset.divisi || '').toLowerCase().includes(q) ||
        (r.asset.lokasi || '').toLowerCase().includes(q) ||
        r.roomDisplay.toLowerCase().includes(q) ||
        r.areaDisplay.toLowerCase().includes(q)
      );
    });
  }, [fullMatrix.rows, reorderMode, searchQuery]);

  // Pagination slice (clamped safely without cascading setState-in-effect)
  const isScrollAllMode = reorderMode || pageSizeOpt === 'all';
  const numericPageSize = pageSizeOpt === 'all' ? Math.max(1, filteredRows.length) : Number(pageSizeOpt);
  const totalPages = isScrollAllMode ? 1 : Math.max(1, Math.ceil(filteredRows.length / numericPageSize));
  const safePage = Math.min(currentPage, totalPages);
  const visibleRows = useMemo(() => {
    if (isScrollAllMode) return filteredRows;
    const start = (safePage - 1) * numericPageSize;
    return filteredRows.slice(start, start + numericPageSize);
  }, [filteredRows, isScrollAllMode, safePage, numericPageSize]);

  // Recompute displayed daily totals when search filter narrows rows (or use fullMatrix totals)
  const footerTotals = useMemo(() => {
    if (!searchQuery.trim() || reorderMode) {
      return {
        dailyPlan: fullMatrix.dailyTotalPlan,
        dailyDone: fullMatrix.dailyTotalDone,
        grandPlan: fullMatrix.grandTotalPlan,
        grandDone: fullMatrix.grandTotalDone,
      };
    }
    const dailyPlan = Array.from({ length: fullMatrix.daysInMonth }, () => 0);
    const dailyDone = Array.from({ length: fullMatrix.daysInMonth }, () => 0);
    let grandPlan = 0;
    let grandDone = 0;
    for (const row of filteredRows) {
      for (let d = 1; d <= fullMatrix.daysInMonth; d++) {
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
  }, [fullMatrix, filteredRows, searchQuery, reorderMode]);

  // Native non-passive wheel listener: Shift + Scroll => Smooth Horizontal Scroll
  // Re-attaches automatically via stateful callback ref whenever the table mounts after async loading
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
        return;
      }

      // Standard vertical scroll inside table: prevent parent Lenis stealing scroll while table can scroll vertically
      const canScrollVertically = el.scrollHeight > el.clientHeight + 1;
      if (canScrollVertically && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const atTop = el.scrollTop <= 0 && e.deltaY < 0;
        const atBottom =
          el.scrollTop + el.clientHeight >= el.scrollHeight - 1 && e.deltaY > 0;
        if (!atTop && !atBottom) {
          e.stopPropagation();
        }
      }
    };

    const handleScrollDismissTooltip = () => setCellTooltip(null);
    el.addEventListener('wheel', handleWheel, { passive: false });
    el.addEventListener('scroll', handleScrollDismissTooltip, { passive: true });
    window.addEventListener('scroll', handleScrollDismissTooltip, true);
    return () => {
      el.removeEventListener('wheel', handleWheel);
      el.removeEventListener('scroll', handleScrollDismissTooltip);
      window.removeEventListener('scroll', handleScrollDismissTooltip, true);
    };
  }, [tableScrollEl]);

  // ============================================================================
  // Reorder Mode Handlers (Admin & Super Admin Only)
  // ============================================================================

  const handleEnterReorderMode = useCallback(() => {
    if (!canManage) return;
    const sortedIds = sortAssetsForPm(categoryAssets).map((a) => a.id);
    setDraftOrderIds(sortedIds);
    setSelectedRowIds({});
    setReorderDirty(false);
    setSearchQuery('');
    setMoveTargetAssetId(sortedIds[0] || '');
    setReorderFeedback(null);
    setReorderMode(true);
  }, [canManage, categoryAssets]);

  const handleExitReorderMode = useCallback(
    (force = false) => {
      if (!force && reorderDirty) {
        if (!window.confirm('Perubahan urutan mesin belum disimpan. Buang perubahan?')) {
          return;
        }
      }
      setReorderMode(false);
      setDraftOrderIds([]);
      setSelectedRowIds({});
      setReorderDirty(false);
      setDraggedIds([]);
      setDropTargetId(null);
    },
    [reorderDirty]
  );

  const handleSwitchCategoryTab = (nextTabId: string) => {
    if (nextTabId === activeTabId) return;
    if (reorderMode && reorderDirty) {
      if (!window.confirm('Perubahan urutan pada kategori ini belum disimpan. Pindah tab dan buang perubahan?')) {
        return;
      }
    }
    if (reorderMode) {
      setReorderMode(false);
      setDraftOrderIds([]);
      setSelectedRowIds({});
      setReorderDirty(false);
    }
    setSelectedTabId(nextTabId);
    setCurrentPage(1);
  };

  const selectedIdsOrdered = useMemo(
    () => draftOrderIds.filter((id) => selectedRowIds[id]),
    [draftOrderIds, selectedRowIds]
  );

  const selectedCount = selectedIdsOrdered.length;

  const toggleRowSelection = (assetId: string) => {
    setSelectedRowIds((prev) => {
      const next = { ...prev };
      if (next[assetId]) delete next[assetId];
      else next[assetId] = true;
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedCount === draftOrderIds.length && draftOrderIds.length > 0) {
      setSelectedRowIds({});
    } else {
      const all: Record<string, boolean> = {};
      for (const id of draftOrderIds) all[id] = true;
      setSelectedRowIds(all);
    }
  };

  const moveIdsToRelativePosition = useCallback(
    (idsToMove: string[], targetId: string, position: 'before' | 'after') => {
      if (idsToMove.length === 0) return;
      const moveSet = new Set(idsToMove);
      if (moveSet.has(targetId)) return;

      setDraftOrderIds((prev) => {
        const moving = prev.filter((id) => moveSet.has(id));
        const remaining = prev.filter((id) => !moveSet.has(id));
        const targetIdx = remaining.indexOf(targetId);
        if (targetIdx === -1) return prev;
        const insertAt = position === 'before' ? targetIdx : targetIdx + 1;
        const next = [
          ...remaining.slice(0, insertAt),
          ...moving,
          ...remaining.slice(insertAt),
        ];
        return next;
      });
      setReorderDirty(true);
    },
    []
  );

  const handleBulkMoveDirection = (dir: 'top' | 'up' | 'down' | 'bottom') => {
    if (selectedCount === 0) return;
    setDraftOrderIds((prev) => {
      const next = [...prev];
      if (dir === 'top') {
        const moving = next.filter((id) => selectedRowIds[id]);
        const rest = next.filter((id) => !selectedRowIds[id]);
        return [...moving, ...rest];
      }
      if (dir === 'bottom') {
        const moving = next.filter((id) => selectedRowIds[id]);
        const rest = next.filter((id) => !selectedRowIds[id]);
        return [...rest, ...moving];
      }
      if (dir === 'up') {
        for (let i = 1; i < next.length; i++) {
          if (selectedRowIds[next[i]] && !selectedRowIds[next[i - 1]]) {
            const tmp = next[i - 1];
            next[i - 1] = next[i];
            next[i] = tmp;
          }
        }
        return next;
      }
      for (let i = next.length - 2; i >= 0; i--) {
        if (selectedRowIds[next[i]] && !selectedRowIds[next[i + 1]]) {
          const tmp = next[i + 1];
          next[i + 1] = next[i];
          next[i] = tmp;
        }
      }
      return next;
    });
    setReorderDirty(true);
  };

  const nonSelectedTargetRows = useMemo(() => {
    if (!reorderMode) return [];
    const byId = new Map(categoryAssets.map((a) => [a.id, a]));
    return draftOrderIds
      .map((id, idx) => ({ id, idx: idx + 1, asset: byId.get(id) }))
      .filter((item): item is { id: string; idx: number; asset: MasterAssetFull } =>
        Boolean(item.asset && !selectedRowIds[item.id])
      );
  }, [reorderMode, draftOrderIds, categoryAssets, selectedRowIds]);

  const effectiveMoveTargetId = useMemo(() => {
    if (nonSelectedTargetRows.length === 0) return '';
    return nonSelectedTargetRows.some((r) => r.id === moveTargetAssetId)
      ? moveTargetAssetId
      : nonSelectedTargetRows[0].id;
  }, [nonSelectedTargetRows, moveTargetAssetId]);

  const handleMoveToSelectedTarget = () => {
    if (selectedCount === 0 || !effectiveMoveTargetId) return;
    if (selectedRowIds[effectiveMoveTargetId]) {
      setLastCreatedQrCode(null);
      setReorderFeedback('Pilih baris target yang tidak sedang dicentang.');
      return;
    }
    setLastCreatedQrCode(null);
    setReorderFeedback(null);
    moveIdsToRelativePosition(selectedIdsOrdered, effectiveMoveTargetId, movePositionMode);
  };

  const handleSaveOrder = async () => {
    if (!canManage || draftOrderIds.length === 0) return;
    try {
      const payload = draftOrderIds.map((id, idx) => ({
        id,
        sort_order: idx + 1,
      }));
      const res = await reorderMutation.mutateAsync(payload);
      setReorderDirty(false);
      setReorderMode(false);
      setSelectedRowIds({});
      setLastCreatedQrCode(null);
      setReorderFeedback(`Urutan ${res.updated_count} mesin berhasil disimpan permanen.`);
    } catch (err: unknown) {
      setLastCreatedQrCode(null);
      setReorderFeedback(
        err instanceof Error ? err.message : 'Gagal menyimpan urutan mesin ke database.'
      );
    }
  };

  // Drag & Drop Row Handlers
  const handleDragStartRow = (e: React.DragEvent, assetId: string) => {
    if (!reorderMode) return;
    const group = selectedRowIds[assetId] ? selectedIdsOrdered : [assetId];
    setDraggedIds(group);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', group.join(','));
  };

  const handleDragOverRow = (e: React.DragEvent, targetAssetId: string) => {
    if (!reorderMode || draggedIds.length === 0) return;
    if (draggedIds.includes(targetAssetId)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const pos: 'before' | 'after' =
      e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    setDropTargetId(targetAssetId);
    setDropPosition(pos);
  };

  const handleDropRow = (e: React.DragEvent, targetAssetId: string) => {
    e.preventDefault();
    if (!reorderMode || draggedIds.length === 0) return;
    if (!draggedIds.includes(targetAssetId)) {
      moveIdsToRelativePosition(draggedIds, targetAssetId, dropPosition);
    }
    setDraggedIds([]);
    setDropTargetId(null);
  };

  const handleDragEndRow = () => {
    setDraggedIds([]);
    setDropTargetId(null);
  };

  // ============================================================================
  // Kartu PM & Plan Editor Helpers
  // ============================================================================

  const activeCardData: PmMachineCardData | null = useMemo(() => {
    if (!cardAssetId) return null;
    const asset = assets.find((a) => a.id === cardAssetId);
    if (!asset) return null;
    return buildPmMachineCardData(asset, dataset);
  }, [cardAssetId, assets, dataset]);

  const editAssetPlans = useMemo(() => {
    if (!editPlanAsset) return [];
    return dataset.plansByAssetId.get(editPlanAsset.id) || [];
  }, [editPlanAsset, dataset]);

  const handleAddPlanForAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPlanAsset || !canManage) return;
    try {
      await savePlanMutation.mutateAsync({
        asset_id: editPlanAsset.id,
        lokasi: editPlanAsset.lokasi,
        mesin: editPlanAsset.asset_name,
        frekuensi: newPlanFreq,
        hari_pelaksanaan: newPlanHari || 'Bebas',
        mulai_plan: newPlanMulai || null,
        akhir_plan: newPlanAkhir || null,
        catatan: newPlanCatatan.trim(),
        is_active: true,
      });
      setNewPlanCatatan('');
      setNewPlanMulai('');
      setNewPlanAkhir('');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal menambah plan PM.');
    }
  };

  const handleDeletePlan = async (planId: string) => {
    if (!canManage) return;
    if (!window.confirm('Hapus program/plan PM ini?')) return;
    try {
      await deletePlanMutation.mutateAsync(planId);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal menghapus plan PM.');
    }
  };

  // Cell badge visual classes
  const getCellBadgeClass = (code: PmGridCell['code']) => {
    switch (code) {
      case 'P':
        return 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-400/40';
      case 'D':
        return 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-400/40';
      case 'PD':
        return 'bg-emerald-600 text-white border border-emerald-400/70 shadow-xs';
      case '!':
        return 'bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-400/50';
      default:
        return '';
    }
  };

  const mesinTabs = categoryTabs.filter((t) => t.group === 'Mesin');
  const facTabs = categoryTabs.filter((t) => t.group === 'Fac & Util');
  const isPlanOnly = displayMode === 'rencana';
  const isLoading = loadingAssets || loadingYearHistories;

  return (
    <div className="space-y-2">
      {/* 1. Compact Unified Header: Kategori (Mesin / Fac & Util) + Filter Periode + Aksi */}
      <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 px-3 py-2 space-y-2 shadow-[var(--shadow-luxury-card)]">
        {/* Baris 1: Tab Pemisah Kategori & Gedung (Ramping) */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 mr-0.5">Mesin:</span>
            {mesinTabs.map((tab) => {
              const active = activeTabId === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSwitchCategoryTab(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer flex items-center gap-1 ${
                    active
                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                      : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1 py-0 rounded text-[10px] tabular-nums ${
                      active ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300' : 'bg-slate-50 dark:bg-[#0b1220] text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="hidden sm:block h-4 w-px bg-slate-100/80 dark:bg-white/[0.05]" />

          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 mr-0.5">Fac &amp; Util:</span>
            {facTabs.map((tab) => {
              const active = activeTabId === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSwitchCategoryTab(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer flex items-center gap-1 ${
                    active
                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                      : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1 py-0 rounded text-[10px] tabular-nums ${
                      active ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300' : 'bg-slate-50 dark:bg-[#0b1220] text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Baris 2: Filter Periode, Acuan, Mode, Search Instan & Aksi Kanan (Compact Single-Row) */}
        <div className="pt-1.5 border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label="Tahun"
              title="Tahun"
              value={selectedYear}
              onChange={(e) => {
                setSelectedYear(Number(e.target.value));
                setCurrentPage(1);
              }}
              className="luxury-input px-2 py-1 rounded-lg text-[11px] tabular-nums"
            >
              {YEARS.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            <select
              aria-label="Bulan"
              title="Bulan"
              value={selectedMonth}
              onChange={(e) => {
                setSelectedMonth(Number(e.target.value));
                setCurrentPage(1);
              }}
              className="luxury-input px-2 py-1 rounded-lg text-[11px]"
            >
              {MONTH_NAMES_ID.map((name, idx) => (
                <option key={name} value={idx + 1}>
                  {name}
                </option>
              ))}
            </select>

            <div className="inline-flex items-center gap-2 shrink-0">
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap shrink-0">
                Acuan:
              </span>
              <input
                type="date"
                aria-label="Tanggal Acuan"
                title="Tanggal Acuan"
                value={refDateIso}
                onChange={(e) => {
                  if (e.target.value) setCustomRefDateIso(e.target.value);
                }}
                className="luxury-input px-2.5 py-1 rounded-lg text-[11px] tabular-nums shrink-0"
              />
            </div>

            <select
              aria-label="Mode Tampilan"
              title="Mode Tampilan"
              value={displayMode}
              onChange={(e) => setDisplayMode(e.target.value as PmDisplayMode)}
              className="luxury-input px-2 py-1 rounded-lg text-[11px]"
            >
              <option value="lengkap">Lengkap (P / D / PD / !)</option>
              <option value="rencana">Rencana (P saja)</option>
            </select>

            {!reorderMode && (
              <InstantSearchInput
                value={searchQuery}
                onChange={(val) => {
                  setSearchQuery(val);
                  setCurrentPage(1);
                }}
                placeholder="Cari mesin, RMXX, area..."
                className="w-40 sm:w-52"
              />
            )}
          </div>

          {/* Tombol Aksi Kanan (Unified Unduh / Cetak + Atur Urutan) */}
          <div className="flex flex-wrap items-center gap-1.5">
            {canManage && !reorderMode && fullMatrix.rows.length > 1 && (
              <TactileButton
                variant="obsidian"
                onClick={handleEnterReorderMode}
                icon="list"
                className="px-2.5 py-1 text-[11px]"
              >
                Atur Urutan
              </TactileButton>
            )}
            <button
              type="button"
              onClick={() => setExportModalOpen(true)}
              className="luxury-tactile inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-[11px] font-bold bg-[#f59e0b] hover:bg-[#d97706] dark:hover:bg-[#fbbf24] text-[#0B0D12] border border-[#F3DC99]/40 shadow-xs hover:brightness-105 active:scale-[0.97] transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 stroke-[2.3]" />
              <span>Unduh / Cetak</span>
            </button>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {reorderFeedback && (
        <div className="bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-300">
          <span className="flex items-center gap-2">
            <FlaticonIcon name="check-circle" variant="sr" size="sm" />
            {reorderFeedback}
          </span>
          <div className="flex items-center gap-2">
            {lastCreatedQrCode && onOpenQrMonitoring && (
              <TactileButton
                variant="gold"
                onClick={() => {
                  setReorderFeedback(null);
                  setLastCreatedQrCode(null);
                  onOpenQrMonitoring();
                }}
                icon="qrcode"
                iconVariant="sr"
                className="px-3 py-1 text-[11px]"
              >
                Buka Sub-Menu QR Monitoring
              </TactileButton>
            )}
            <button
              type="button"
              onClick={() => {
                setReorderFeedback(null);
                setLastCreatedQrCode(null);
              }}
              className="text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
            >
              <FlaticonIcon name="cross-small" size="sm" />
            </button>
          </div>
        </div>
      )}

      {/* 3. Toolbar Mode Atur Urutan (Super Admin & Admin Only) */}
      {reorderMode && canManage && (
        <div className="bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 rounded-2xl p-3.5 space-y-3 shadow-[var(--shadow-luxury-card)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <StatusBadge tone="gold" dot label="Mode Atur Urutan Aktif" />
              <span className="text-xs text-slate-700 dark:text-slate-200">
                Seret handle <strong className="font-mono text-amber-700 dark:text-amber-300">⋮⋮</strong> pada baris (atau centang beberapa mesin lalu seret / pindahkan grup bersama).
              </span>
              {reorderDirty && (
                <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  · Perubahan belum disimpan
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <TactileButton
                variant="secondary"
                onClick={() => handleExitReorderMode(false)}
                className="px-3 py-1.5 text-xs"
              >
                Batal
              </TactileButton>
              <TactileButton
                variant="gold"
                onClick={handleSaveOrder}
                disabled={reorderMutation.isPending || !reorderDirty}
                icon="disk"
                iconVariant="sr"
                className="px-4 py-1.5 text-xs"
              >
                {reorderMutation.isPending ? 'Menyimpan...' : 'Simpan Urutan'}
              </TactileButton>
            </div>
          </div>

          <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={toggleSelectAll}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer"
            >
              {selectedCount === draftOrderIds.length && draftOrderIds.length > 0
                ? 'Batal Pilih Semua'
                : 'Pilih Semua'}
            </button>
            <span className="text-[#475569] dark:text-slate-400 tabular-nums">
              Terpilih: <strong className="text-[#0f172a] dark:text-[#f8fafc]">{selectedCount}</strong> mesin
            </span>

            <div className="h-4 w-px bg-slate-200 dark:bg-slate-700/60 mx-1 hidden sm:block" />

            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={() => handleBulkMoveDirection('top')}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[#0f172a] dark:text-[#f8fafc] disabled:opacity-40 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer disabled:cursor-not-allowed"
            >
              ⤒ Paling Atas
            </button>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={() => handleBulkMoveDirection('up')}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[#0f172a] dark:text-[#f8fafc] disabled:opacity-40 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer disabled:cursor-not-allowed"
            >
              ▲ Naik
            </button>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={() => handleBulkMoveDirection('down')}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[#0f172a] dark:text-[#f8fafc] disabled:opacity-40 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer disabled:cursor-not-allowed"
            >
              ▼ Turun
            </button>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={() => handleBulkMoveDirection('bottom')}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[#0f172a] dark:text-[#f8fafc] disabled:opacity-40 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer disabled:cursor-not-allowed"
            >
              ⤓ Paling Bawah
            </button>

            {/* Pindah Grup ke Posisi Target Baris X */}
            {selectedCount > 0 && nonSelectedTargetRows.length > 0 && (
              <>
                <div className="h-4 w-px bg-slate-200 dark:bg-slate-700/60 mx-1 hidden sm:block" />
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[#475569] dark:text-slate-400">Pindah grup ke:</span>
                  <select
                    value={movePositionMode}
                    onChange={(e) => setMovePositionMode(e.target.value as 'before' | 'after')}
                    className="luxury-input px-2 py-1 rounded-lg text-xs"
                  >
                    <option value="before">Di atas</option>
                    <option value="after">Di bawah</option>
                  </select>
                  <select
                    value={effectiveMoveTargetId}
                    onChange={(e) => setMoveTargetAssetId(e.target.value)}
                    className="luxury-input px-2 py-1 rounded-lg text-xs max-w-[220px]"
                  >
                    <option value="">-- Pilih baris target --</option>
                    {nonSelectedTargetRows.map((item) => (
                      <option key={item.id} value={item.id}>
                        #{item.idx} · {item.asset.asset_name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!effectiveMoveTargetId}
                    onClick={handleMoveToSelectedTarget}
                    className="px-2.5 py-1.5 rounded-lg bg-[#f59e0b] text-[#0B0D12] font-semibold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                  >
                    Pindahkan ({selectedCount})
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* 4. Kontainer Grid Tabel Jadwal Bulanan (Minimalis 100% Zoom: 15+ baris langsung terlihat) */}
      <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 overflow-hidden shadow-[var(--shadow-luxury-card)]">
        {/* Header Ringkas Tabel + Kontrol Pagination */}
        <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Master Schedule PM · {activeCategoryTab?.label || activeTabId}
            </h3>
            <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">{fullMatrix.monthLabel}</span>
            <span className="text-[11px] text-[#475569] dark:text-slate-400 tabular-nums">
              ({filteredRows.length} mesin · {fullMatrix.completedMachinesCount} selesai semua frek.)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="text-[10px] text-slate-500 dark:text-slate-400 hidden md:inline">
              Shift + Scroll geser horizontal
            </span>
            <div className="flex items-center gap-1">
              <span className="text-[10px] text-[#475569] dark:text-slate-400">Baris:</span>
              <select
                value={reorderMode ? 'all' : pageSizeOpt}
                disabled={reorderMode}
                onChange={(e) => {
                  setPageSizeOpt(e.target.value as PageSizeOption);
                  setCurrentPage(1);
                }}
                className="luxury-input px-2 py-0.5 rounded-lg text-[11px]"
              >
                <option value="15">15</option>
                <option value="25">25</option>
                <option value="50">50</option>
                <option value="all">Semua</option>
              </select>
            </div>
          </div>
        </div>

        {/* Table Scroll Container — tetap mounted saat hasil search 0 agar posisi scroll horizontal tanggal tidak reset */}
        {isLoading ? (
          <div className="p-4">
            <SkeletonTableRows rows={8} />
          </div>
        ) : (
          <div
            ref={setTableScrollEl}
            className="max-h-[calc(100vh-215px)] min-h-[420px] overflow-auto relative lenis-scroller"
          >
            <table className="w-max min-w-full border-collapse text-xs">
              <thead className="sticky top-0 z-30">
                <tr className="bg-slate-100 dark:bg-[#1e293b] text-[#475569] dark:text-slate-400">
                  {/* Sticky Left: No */}
                  <th
                    className={`sticky left-0 z-40 bg-slate-100 dark:bg-[#1e293b] border-b border-r border-slate-200 dark:border-slate-700/60 px-1.5 py-1.5 text-center font-semibold text-[11px] ${
                      reorderMode ? 'w-[84px] min-w-[84px]' : 'w-[36px] min-w-[36px]'
                    }`}
                  >
                    {reorderMode ? 'Urut' : 'No'}
                  </th>

                  {/* Sticky Left: Nama Mesin */}
                  <th
                    className={`sticky z-40 bg-slate-100 dark:bg-[#1e293b] border-b border-r border-slate-200 dark:border-slate-700/60 px-2.5 py-1.5 text-left font-semibold text-[11px] min-w-[205px] max-w-[250px] ${
                      reorderMode ? 'left-[84px]' : 'left-[36px]'
                    }`}
                  >
                    Nama Mesin ({filteredRows.length})
                  </th>

                  {/* Dynamic Date Columns 1..28/29/30/31 */}
                  {fullMatrix.days.map((d) => (
                    <th
                      key={d.day}
                      title={`${d.dayName}, ${formatShortDateId(d.iso)}${
                        d.isRefDate ? ' (Tanggal Acuan)' : ''
                      }`}
                      className={`border-b border-r border-slate-200 dark:border-slate-700/60 px-0.5 py-1 text-center w-[31px] min-w-[31px] tabular-nums select-none ${
                        d.isRefDate
                          ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-x-2 border-x-sky-500'
                          : d.isWeekend
                            ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400'
                            : 'bg-slate-100 dark:bg-[#1e293b] text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <div className="text-[10px] font-semibold leading-none">{d.day}</div>
                      <div
                        className={`text-[9px] leading-none mt-0.5 ${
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

                  {/* Summary Columns Right */}
                  <th className="border-b border-r border-slate-200 dark:border-slate-700/60 bg-slate-100 dark:bg-[#1e293b] px-1.5 py-1.5 text-center font-semibold text-[11px] w-[42px] min-w-[42px] text-amber-700 dark:text-amber-300">
                    Renc.
                  </th>
                  {!isPlanOnly && (
                    <th className="border-b border-slate-200 dark:border-slate-700/60 bg-slate-100 dark:bg-[#1e293b] px-1.5 py-1.5 text-center font-semibold text-[11px] w-[42px] min-w-[42px] text-emerald-700 dark:text-emerald-300">
                      Done
                    </th>
                  )}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                {visibleRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={fullMatrix.daysInMonth + (isPlanOnly ? 3 : 4)}
                      className="p-10 text-center"
                    >
                      <p className="text-sm font-medium text-[#0f172a] dark:text-[#f8fafc]">
                        {searchQuery.trim()
                          ? `Tidak ditemukan mesin yang cocok dengan "${searchQuery}"`
                          : 'Belum ada mesin pada kategori & filter ini'}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Data mesin tersinkron otomatis dari Master Aset (`Database &gt; 6. Alat / Mesin`).
                      </p>
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((row, idxInPage) => {
                  const rowNo = isScrollAllMode
                    ? idxInPage + 1
                    : (safePage - 1) * numericPageSize + idxInPage + 1;
                  const isChecked = reorderMode && Boolean(selectedRowIds[row.asset.id]);
                  const isDraggingThis = reorderMode && draggedIds.includes(row.asset.id);
                  const isDropTarget = reorderMode && dropTargetId === row.asset.id;

                  // Multi-frequency green highlight ONLY when ALL frequency targets in month are Done
                  const showFullDoneHighlight = !isPlanOnly && row.allTargetsDone;
                  const showOverdueHighlight = !isPlanOnly && !showFullDoneHighlight && row.monthOverdueCount > 0;

                  const rowBg = isChecked
                    ? 'bg-amber-50 dark:bg-slate-800'
                    : showFullDoneHighlight
                      ? 'bg-emerald-50/45 dark:bg-emerald-950/25 hover:bg-emerald-100/60 dark:hover:bg-emerald-950/45'
                      : showOverdueHighlight
                        ? 'bg-rose-50/35 dark:bg-rose-950/20 hover:bg-rose-50/80 dark:hover:bg-rose-950/40'
                        : 'hover:bg-slate-100/80 dark:hover:bg-slate-800/70';

                  const stickyBg = isChecked
                    ? 'bg-amber-50 dark:bg-slate-800'
                    : showFullDoneHighlight
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 group-hover:bg-emerald-100/80 dark:group-hover:bg-emerald-950/70'
                      : showOverdueHighlight
                        ? 'bg-rose-50/70 dark:bg-rose-950/40 group-hover:bg-rose-100/80 dark:group-hover:bg-rose-950/60'
                        : 'bg-white dark:bg-[#152033] group-hover:bg-slate-100 dark:group-hover:bg-slate-800';

                  const freqTooltip =
                    row.frequencyProgress.length > 0
                      ? row.frequencyProgress
                          .map((fp) => `${fp.frekuensi}: ${fp.done}/${fp.planned}`)
                          .join(' | ')
                      : row.hasActivePlan
                        ? 'Tidak ada jadwal jatuh pada bulan ini'
                        : 'Belum ada plan PM';

                  return (
                    <tr
                      key={row.asset.id}
                      draggable={reorderMode}
                      onDragStart={(e) => handleDragStartRow(e, row.asset.id)}
                      onDragOver={(e) => handleDragOverRow(e, row.asset.id)}
                      onDrop={(e) => handleDropRow(e, row.asset.id)}
                      onDragEnd={handleDragEndRow}
                      className={`group transition-colors ${rowBg} ${
                        isDraggingThis ? 'opacity-40' : ''
                      } ${
                        isDropTarget && dropPosition === 'before'
                          ? 'shadow-[inset_0_3px_0_#D4AF37]'
                          : isDropTarget && dropPosition === 'after'
                            ? 'shadow-[inset_0_-3px_0_#D4AF37]'
                            : ''
                      }`}
                    >
                      {/* Sticky Left Col 1: No (+ Checkbox & Drag Handle in Reorder Mode) */}
                      <td
                        className={`sticky left-0 z-20 border-r border-slate-200 dark:border-slate-700/60 px-1.5 py-1 text-center tabular-nums select-none ${stickyBg}`}
                      >
                        {reorderMode ? (
                          <div className="flex items-center justify-center gap-1">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleRowSelection(row.asset.id)}
                              aria-label={`Pilih ${row.asset.asset_name}`}
                              className="w-3.5 h-3.5 accent-amber-600 dark:accent-[#f59e0b] cursor-pointer"
                            />
                            <span
                              title="Seret untuk memindah baris (semua baris dicentang ikut berpindah)"
                              className="inline-flex items-center justify-center w-5 h-5 rounded-md text-[#475569] dark:text-slate-400 hover:text-amber-900 dark:hover:text-amber-200 hover:bg-slate-200/70 dark:hover:bg-white/[0.08] cursor-grab active:cursor-grabbing text-sm leading-none tracking-tighter"
                            >
                              ⋮⋮
                            </span>
                            <span className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 min-w-[16px] text-right">
                              {rowNo}
                            </span>
                          </div>
                        ) : (
                          <span
                            className={`text-[11px] font-medium ${
                              showFullDoneHighlight
                                ? 'text-emerald-900 dark:text-emerald-300 font-semibold'
                                : showOverdueHighlight
                                  ? 'text-rose-700 dark:text-rose-400 font-semibold'
                                  : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {rowNo}
                          </span>
                        )}
                      </td>

                      {/* Sticky Left Col 2: Nama Mesin saja (1 baris ramping tanpa sub-kode PM-001) */}
                      <td
                        className={`sticky z-20 border-r border-slate-200 dark:border-slate-700/60 px-2.5 py-1 min-w-[205px] max-w-[250px] ${
                          reorderMode ? 'left-[84px]' : 'left-[36px]'
                        } ${stickyBg} ${
                          showFullDoneHighlight
                            ? 'shadow-[inset_3px_0_0_#10B981]'
                            : isChecked
                              ? 'shadow-[inset_3px_0_0_#D4AF37]'
                              : showOverdueHighlight
                                ? 'shadow-[inset_3px_0_0_#F43F5E]'
                                : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <button
                            type="button"
                            onClick={() => setCardAssetId(row.asset.id)}
                            title={`Klik untuk membuka Kartu PM · ${freqTooltip}`}
                            className={`text-left text-[11.5px] font-medium truncate flex-1 min-w-0 leading-tight hover:underline cursor-pointer ${
                              showFullDoneHighlight
                                ? 'text-emerald-900 dark:text-emerald-300 font-semibold'
                                : showOverdueHighlight
                                  ? 'text-slate-900 dark:text-slate-100 hover:text-rose-700 dark:hover:text-rose-300'
                                  : 'text-slate-900 dark:text-slate-100 hover:text-amber-800 dark:hover:text-amber-200'
                            }`}
                          >
                            {row.asset.asset_name}
                          </button>

                          {/* Multi-Frequency Done Status Indicator */}
                          {!isPlanOnly && row.frequencyProgress.length > 0 && (
                            <span
                              title={freqTooltip}
                              className={`shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-semibold tabular-nums leading-none border ${
                                row.allTargetsDone
                                  ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-900 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/40'
                                  : row.monthOverdueCount > 0
                                    ? 'bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-500/40'
                                    : row.partialTargetsDone
                                      ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-400/50 dark:border-amber-500/35'
                                      : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700/60'
                              }`}
                            >
                              {row.allTargetsDone && (
                                <FlaticonIcon name="check" variant="sr" size="xs" />
                              )}
                              {row.monthPlannedCompletedCount}/{row.monthPlanTargetsCount}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Dynamic Date Cells (Custom Floating Hover Tooltip untuk D & PD) */}
                      {fullMatrix.days.map((d) => {
                        const cell = row.cells[d.day];
                        const code = cell?.code || '';
                        const clickable = Boolean(
                          cell && (cell.planCount > 0 || (!isPlanOnly && cell.doneCount > 0))
                        );
                        const hasDoneTooltip =
                          !isPlanOnly &&
                          (code === 'D' || code === 'PD') &&
                          Boolean(cell && cell.histories.length > 0);

                        return (
                          <td
                            key={d.day}
                            onClick={() => {
                              if (clickable && cell) {
                                setCellTooltip(null);
                                setCellDetail({ row, cell });
                              }
                            }}
                            onMouseEnter={
                              hasDoneTooltip && cell
                                ? (e) => {
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    const entries = cell.histories.map((h) => ({
                                      shiftLabel: formatHistoryShiftLabel(h),
                                      technicians: formatHistoryTechnicians(h),
                                    }));
                                    setCellTooltip({
                                      centerX: rect.left + rect.width / 2,
                                      topY: rect.top,
                                      bottomY: rect.bottom,
                                      entries,
                                    });
                                  }
                                : undefined
                            }
                            onMouseLeave={
                              hasDoneTooltip ? () => setCellTooltip(null) : undefined
                            }
                            title={
                              hasDoneTooltip
                                ? undefined
                                : clickable && cell
                                  ? `${row.asset.asset_name} (${formatShortDateId(d.iso)}): ${
                                      cell.planRows
                                        .map((p) => `${p.frekuensi} [${p.status}]`)
                                        .join(', ') || 'Jadwal PM'
                                    }`
                                  : undefined
                            }
                            className={`border-r border-slate-200 dark:border-slate-700/60 p-0.5 text-center align-middle w-[31px] min-w-[31px] h-[30px] ${
                              d.isRefDate
                                ? 'border-x-2 border-x-sky-500/85 bg-sky-50/70 dark:bg-sky-500/[0.08]'
                                : d.isWeekend
                                  ? 'bg-rose-50/45 dark:bg-rose-950/20'
                                  : ''
                            } ${clickable ? 'cursor-pointer hover:bg-slate-200/70 dark:hover:bg-white/[0.08]' : ''}`}
                          >
                            {code && (
                              <span
                                className={`inline-flex items-center justify-center w-[24px] h-[20px] rounded text-[10px] font-semibold leading-none select-none ${getCellBadgeClass(
                                  code
                                )}`}
                              >
                                {code}
                              </span>
                            )}
                          </td>
                        );
                      })}

                      {/* Row Total Rencana */}
                      <td className="border-r border-slate-200 dark:border-slate-700/60 px-1 py-1 text-center text-[11px] font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                        {row.monthPlanCount > 0 ? row.monthPlanCount : ''}
                      </td>

                      {/* Row Total Done */}
                      {!isPlanOnly && (
                        <td className="px-1 py-1 text-center text-[11px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                          {row.monthDoneCount > 0 ? row.monthDoneCount : ''}
                        </td>
                      )}
                    </tr>
                  );
                })
                )}
              </tbody>

              {/* Sticky Footer Rekap Harian */}
              <tfoot className="sticky bottom-0 z-30">
                {/* Baris 1: Total Rencana (P + PD + !) */}
                <tr className="bg-slate-100 dark:bg-[#1e293b] border-t-2 border-slate-200 dark:border-slate-700/60 text-[#0f172a] dark:text-[#f8fafc] font-semibold">
                  <td
                    colSpan={2}
                    className="sticky left-0 z-40 bg-slate-100 dark:bg-[#1e293b] border-r border-slate-200 dark:border-slate-700/60 px-2.5 py-1 text-left text-[11px] text-amber-800 dark:text-amber-300"
                  >
                    Total Rencana (P + PD + !)
                  </td>
                  {footerTotals.dailyPlan.map((val, i) => (
                    <td
                      key={i}
                      className={`border-r border-slate-200 dark:border-slate-700/60 px-0.5 py-1 text-center text-[10px] tabular-nums ${
                        fullMatrix.days[i]?.isRefDate
                          ? 'border-x-2 border-x-sky-500 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          : val > 0
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {val > 0 ? val : ''}
                    </td>
                  ))}
                  <td className="border-r border-slate-200 dark:border-slate-700/60 px-1 py-1 text-center text-[11px] tabular-nums text-amber-800 dark:text-amber-300">
                    {footerTotals.grandPlan}
                  </td>
                  {!isPlanOnly && <td className="px-1 py-1" />}
                </tr>

                {/* Baris 2: Total Dikerjakan (D + PD) */}
                {!isPlanOnly && (
                  <tr className="bg-emerald-50 dark:bg-emerald-950/60 border-t border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-semibold">
                    <td
                      colSpan={2}
                      className="sticky left-0 z-40 bg-emerald-50 dark:bg-emerald-950/60 border-r border-emerald-200 dark:border-emerald-800 px-2.5 py-1 text-left text-[11px] text-emerald-800 dark:text-emerald-300 font-semibold"
                    >
                      Total Dikerjakan (D + PD)
                    </td>
                    {footerTotals.dailyDone.map((val, i) => (
                      <td
                        key={i}
                        className={`border-r border-emerald-200/80 dark:border-emerald-800/70 px-0.5 py-1 text-center text-[10px] tabular-nums ${
                          fullMatrix.days[i]?.isRefDate
                            ? 'border-x-2 border-x-sky-500 bg-sky-50 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300 font-semibold'
                            : val > 0
                              ? 'text-emerald-800 dark:text-emerald-300 font-semibold'
                              : 'text-emerald-700/40 dark:text-slate-500'
                        }`}
                      >
                        {val > 0 ? val : ''}
                      </td>
                    ))}
                    <td className="border-r border-emerald-200/80 dark:border-emerald-800/70 px-1 py-1" />
                    <td className="px-1 py-1 text-center text-[11px] tabular-nums text-emerald-900 dark:text-emerald-300 font-semibold">
                      {footerTotals.grandDone}
                    </td>
                  </tr>
                )}
              </tfoot>
            </table>
          </div>
        )}

        {/* Footer Pagination + Legenda Lengkap (Compact) */}
        <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220] space-y-1.5">
          {/* Pagination Bar */}
          {!isScrollAllMode && filteredRows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-700/60 text-xs">
              <span className="text-[#475569] dark:text-slate-400 tabular-nums">
                Menampilkan{' '}
                <strong className="text-[#0f172a] dark:text-[#f8fafc]">
                  {(safePage - 1) * numericPageSize + 1}–
                  {Math.min(safePage * numericPageSize, filteredRows.length)}
                </strong>{' '}
                dari <strong className="text-[#0f172a] dark:text-[#f8fafc]">{filteredRows.length}</strong> mesin
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer disabled:cursor-not-allowed"
                >
                  ‹ Sebelumnya
                </button>
                <span className="px-2.5 py-1 text-[#475569] dark:text-slate-400 tabular-nums">
                  Hal {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer disabled:cursor-not-allowed"
                >
                  Berikutnya ›
                </button>
              </div>
            </div>
          )}

          {/* Legenda Status & Catatan Interaksi */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#475569] dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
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
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-xs bg-emerald-500/25 border-l-2 border-emerald-400 inline-block" />
                    Nama hijau = semua frekuensi bulan ini selesai
                  </span>
                </>
              )}
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-xs border-x-2 border-sky-500 bg-sky-50 dark:bg-sky-500/15 inline-block" />
                Tanggal Acuan
              </span>
            </div>

            <span className="text-slate-500 dark:text-slate-400">
              Klik nama mesin untuk buka Kartu PM · Klik sel tanggal untuk lihat rincian
            </span>
          </div>
        </div>
      </div>

      {/* Modal Detail Sel Tanggal (Klik Sel) */}
      {cellDetail &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[104] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            onClick={(e) => {
              if (e.target === e.currentTarget) setCellDetail(null);
            }}
          >
            <div className="bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 rounded-2xl shadow-[var(--shadow-luxury-popover)] w-full max-w-md overflow-hidden">
              <div className="px-4 py-3 bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                    Detail Tanggal · {formatShortDateId(cellDetail.cell.iso)}
                  </p>
                  <h4 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                    {cellDetail.row.asset.asset_name}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setCellDetail(null)}
                  className="w-7 h-7 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] flex items-center justify-center cursor-pointer"
                >
                  <FlaticonIcon name="cross-small" size="sm" />
                </button>
              </div>

              <div className="p-4 space-y-3 text-xs">
                {cellDetail.cell.planRows.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">
                      Rencana PM pada tanggal ini ({cellDetail.cell.planRows.length})
                    </p>
                    {cellDetail.cell.planRows.map((pr) => (
                      <div
                        key={pr.planKey}
                        className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 flex items-center justify-between gap-2"
                      >
                        <div>
                          <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{pr.frekuensi}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Jendela: {formatShortDateId(pr.windowStartIso)} –{' '}
                            {formatShortDateId(pr.windowEndIso)}
                          </p>
                          {pr.actualDateIso && (
                            <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                              Aktual: {formatShortDateId(pr.actualDateIso)}
                            </p>
                          )}
                        </div>
                        <StatusBadge
                          tone={
                            pr.status === 'Selesai'
                              ? 'normal'
                              : pr.status === 'Overdue'
                                ? 'kritis'
                                : 'info'
                          }
                          dot
                          label={pr.status}
                        />
                      </div>
                    ))}
                  </div>
                )}

                {!isPlanOnly && cellDetail.cell.histories.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">
                      Realisasi PM tercatat ({cellDetail.cell.histories.length})
                    </p>
                    {cellDetail.cell.histories.map((h) => (
                      <div
                        key={h.id}
                        className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-emerald-500/25 p-3 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-amber-700 dark:text-amber-300 font-semibold">
                            {h.history_code} · {resolveEffectiveFrequency(h.frekuensi, h.catatan)}
                          </span>
                          <StatusBadge
                            tone={h.hasil === 'Normal' ? 'normal' : 'kritis'}
                            label={h.hasil === 'Normal' ? 'OK' : 'NG'}
                          />
                        </div>
                        <p className="text-[11px] text-[#475569] dark:text-slate-400">
                          Shift {h.shift} ·{' '}
                          {[h.teknisi_1, h.teknisi_2, h.teknisi_3].filter(Boolean).join(', ') ||
                            'Teknisi belum tercatat'}
                        </p>
                        {h.catatan && <p className="text-[11px] text-slate-700 dark:text-slate-200">{h.catatan}</p>}
                        {h.status !== 'DRAFT' && (
                          <div className="pt-1 flex justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                setCellDetail(null);
                                setReportModalPayload(buildPmReportPayloadFromHistory(h, assets));
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer"
                            >
                              <FlaticonIcon name="print" variant="sr" size="xs" />
                              <span>Print / PDF / Share WA</span>
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {canOperate && (
                      <TactileButton
                        variant="gold"
                        onClick={() => {
                          const targetRow = cellDetail.row;
                          const firstPlan = cellDetail.cell.planRows[0];
                          const targetIso = cellDetail.cell.iso;
                          setCellDetail(null);
                          openPmChecklistTab({
                            machineId: targetRow.asset.id,
                            machineName: targetRow.asset.asset_name,
                            assetCode: targetRow.asset.asset_code,
                            lokasi: targetRow.asset.lokasi,
                            planId: firstPlan?.planRecordId ?? null,
                            targetDate: targetIso,
                            frekuensi: firstPlan?.frekuensi ?? 'Bulanan',
                          });
                        }}
                        icon="clipboard-list-check"
                        iconVariant="sr"
                        className="px-3 py-1.5 text-xs"
                      >
                        Input PM
                      </TactileButton>
                    )}
                    <TactileButton
                      variant="obsidian"
                      onClick={() => {
                        const aid = cellDetail.row.asset.id;
                        setCellDetail(null);
                        setCardAssetId(aid);
                      }}
                      icon="calendar-check"
                      className="px-3 py-1.5 text-xs"
                    >
                      Buka Kartu PM
                    </TactileButton>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCellDetail(null)}
                    className="text-xs text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
                  >
                    Tutup
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modal Kartu PM (Klik Nama Mesin) */}
      <PmMachineCardModal
        open={Boolean(activeCardData)}
        data={activeCardData}
        canOperate={canOperate}
        canManage={canManage}
        onClose={() => setCardAssetId(null)}
        onInputPm={(card) => {
          setCardAssetId(null);
          const firstProg = card.programs[0];
          openPmChecklistTab({
            machineId: card.asset.id,
            machineName: card.asset.asset_name,
            assetCode: card.asset.asset_code,
            lokasi: card.asset.lokasi,
            planId: card.nextPlan?.planRecordId ?? firstProg?.plan.id ?? null,
            targetDate: card.nextPlan?.finalDateIso ?? refDateIso,
            frekuensi: card.nextPlan?.frekuensi ?? firstProg?.effectiveFreq ?? 'Bulanan',
          });
        }}
        onEditMachinePlan={(card) => {
          setCardAssetId(null);
          setEditPlanAsset(card.asset);
        }}
        onOpenCmmsCard={(assetId) => {
          setCardAssetId(null);
          onOpenCmmsCard(assetId);
        }}
      />

      {/* Modal Edit Mesin & Plan PM (Admin / Super Admin) */}
      <DraggableModal
        open={Boolean(editPlanAsset)}
        onClose={() => setEditPlanAsset(null)}
        title={editPlanAsset ? `Edit Plan PM · ${editPlanAsset.asset_name}` : 'Edit Plan PM'}
        icon="calendar-check"
        size="md"
        footerLeft={
          editPlanAsset ? (
            <TactileButton
              variant="secondary"
              onClick={() => {
                const id = editPlanAsset.id;
                setEditPlanAsset(null);
                onOpenCmmsCard(id);
              }}
              icon="microchip"
              className="px-3 py-1.5 text-xs"
            >
              Buka Kartu Mesin CMMS
            </TactileButton>
          ) : undefined
        }
        footer={
          editPlanAsset ? (
            <TactileButton
              variant="obsidian"
              onClick={() => setEditPlanAsset(null)}
              className="px-3.5 py-1.5 text-xs"
            >
              Selesai
            </TactileButton>
          ) : undefined
        }
      >
        {editPlanAsset && (
          <div className="space-y-4 text-xs">
            {/* Daftar Plan Aktif Mesin Ini */}
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Program Plan PM Aktif ({editAssetPlans.length})
              </h4>
              {editAssetPlans.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3">
                  Belum ada program PM aktif untuk mesin ini. Tambahkan plan di bawah.
                </p>
              ) : (
                <div className="space-y-2">
                  {editAssetPlans.map((p) => (
                    <div
                      key={p.id}
                      className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 flex items-start justify-between gap-2"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-amber-700 dark:text-amber-300">
                            {resolveEffectiveFrequency(p.frekuensi, p.catatan)}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                            {p.plan_code}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#475569] dark:text-slate-400">
                          Hari: {p.hari_pelaksanaan || 'Bebas'} ·{' '}
                          {p.mulai_plan ? formatShortDateId(p.mulai_plan) : 'Sejak awal'} –{' '}
                          {p.akhir_plan ? formatShortDateId(p.akhir_plan) : 'Berjalan'}
                        </p>
                        {p.catatan && (
                          <p className="text-[11px] text-slate-700 dark:text-slate-300">{p.catatan}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeletePlan(p.id)}
                        disabled={deletePlanMutation.isPending}
                        title="Hapus plan ini"
                        className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-500/25 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer shrink-0"
                      >
                        <FlaticonIcon name="trash" size="xs" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Form Tambah Plan PM Baru untuk Mesin Ini */}
            <form
              onSubmit={handleAddPlanForAsset}
              className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-3"
            >
              <h4 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">+ Tambah Frekuensi Plan PM</h4>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#475569] dark:text-slate-400 mb-1">Frekuensi</label>
                  <select
                    value={newPlanFreq}
                    onChange={(e) => setNewPlanFreq(e.target.value as PmFrequency)}
                    className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
                  >
                    {FULL_FREQUENCIES.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#475569] dark:text-slate-400 mb-1">
                    Aturan Hari Pelaksanaan
                  </label>
                  <select
                    value={newPlanHari}
                    onChange={(e) => setNewPlanHari(e.target.value)}
                    className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
                  >
                    {HARI_OPTIONS.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#475569] dark:text-slate-400 mb-1">
                    Mulai Plan (Opsional)
                  </label>
                  <input
                    type="date"
                    value={newPlanMulai}
                    onChange={(e) => setNewPlanMulai(e.target.value)}
                    className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#475569] dark:text-slate-400 mb-1">
                    Akhir Plan (Opsional)
                  </label>
                  <input
                    type="date"
                    value={newPlanAkhir}
                    onChange={(e) => setNewPlanAkhir(e.target.value)}
                    className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-[#475569] dark:text-slate-400 mb-1">Catatan (Opsional)</label>
                <input
                  type="text"
                  value={newPlanCatatan}
                  onChange={(e) => setNewPlanCatatan(e.target.value)}
                  placeholder="Catatan tambahan program PM..."
                  className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
                />
              </div>
              <TactileButton
                type="submit"
                variant="gold"
                disabled={savePlanMutation.isPending}
                icon="plus"
                className="w-full py-2 text-xs"
              >
                {savePlanMutation.isPending ? 'Menyimpan...' : 'Tambahkan Plan PM'}
              </TactileButton>
            </form>
          </div>
        )}
      </DraggableModal>

      {/* Modal Terpusat 2 Langkah: Unduh / Cetak (Cetak, QR, CSV, Excel) */}
      <ScheduleExportModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        assets={assets}
        categoryTabs={categoryTabs}
        activeTabId={activeTabId}
        dataset={dataset}
        selectedYear={selectedYear}
        selectedMonth={selectedMonth}
        refDateIso={refDateIso}
        displayMode={displayMode}
        canManage={canManage}
        onLaunchPrint={(payload) => setPrintRequest(payload)}
        onLaunchQrPreview={(payload) => setQrA4Request(payload)}
        onOpenQrMonitoringForm={() => setQrMonitorModalOpen(true)}
      />

      {/* Modal Cetak Resmi A4 / A3 (Landscape / Portrait + Multi-Kategori) */}
      <PmMonthlyPrintModal
        open={Boolean(printRequest)}
        onClose={() => setPrintRequest(null)}
        displayMode={displayMode}
        sections={printRequest?.sections || []}
        combinedLabel={printRequest?.combinedLabel || activeCategoryTab?.label || activeTabId}
        initialPaperSize={printRequest?.paperSize || 'A4'}
        initialOrientation={printRequest?.orientation || 'landscape'}
        separatePagesByCategory={Boolean(printRequest?.separatePagesByCategory)}
        autoPrint={Boolean(printRequest)}
      />

      {/* Modal Stiker QR A4 Mesin / Aset (Bersih tanpa Hex ID & Footer URL Browser) */}
      <PmAssetQrA4PrintModal
        open={Boolean(qrA4Request)}
        onClose={() => setQrA4Request(null)}
        assets={qrA4Request?.assets || []}
        areaSummaryLabel={qrA4Request?.areaSummaryLabel || activeCategoryTab?.label || activeTabId}
      />

      {/* Custom Floating Hover Tooltip untuk Sel D & PD (Shift + Nama Teknisi) */}
      {cellTooltip &&
        typeof document !== 'undefined' &&
        createPortal(
          (() => {
            const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
            const clampedX = Math.max(96, Math.min(cellTooltip.centerX, vw - 96));
            const placeBelow = cellTooltip.topY < 72;
            const yPos = placeBelow ? cellTooltip.bottomY + 8 : cellTooltip.topY - 8;
            return (
              <div
                role="tooltip"
                style={{
                  left: `${clampedX}px`,
                  top: `${yPos}px`,
                  transform: placeBelow
                    ? 'translate(-50%, 0)'
                    : 'translate(-50%, -100%)',
                }}
                className="fixed z-[125] pointer-events-none select-none"
              >
                <div className="relative bg-white dark:bg-[#182234] text-[#0f172a] dark:text-[#f8fafc] border border-amber-400/60 dark:border-[#f59e0b]/40 rounded-lg px-2.5 py-1.5 shadow-[var(--shadow-luxury-popover)] text-[11px] leading-snug min-w-[110px] max-w-[240px]">
                  <div className="divide-y divide-slate-200 dark:divide-slate-700/70 space-y-1">
                    {cellTooltip.entries.map((entry, idx) => (
                      <div key={idx} className={idx > 0 ? 'pt-1' : ''}>
                        <div className="font-semibold text-amber-800 dark:text-amber-300 whitespace-nowrap">
                          {entry.shiftLabel}
                        </div>
                        <div className="text-[#0f172a] dark:text-[#f8fafc] break-words">
                          {entry.technicians}
                        </div>
                      </div>
                    ))}
                  </div>
                  <span
                    className={`absolute left-1/2 -translate-x-1/2 w-2 h-2 rotate-45 bg-white dark:bg-[#182234] border-amber-400/60 dark:border-[#f59e0b]/40 ${
                      placeBelow
                        ? '-top-[5px] border-t border-l'
                        : '-bottom-[5px] border-b border-r'
                    }`}
                  />
                </div>
              </div>
            );
          })(),
          document.body
        )}

      {/* Modal Buat QR Monitoring (terhubung langsung dari Jadwal Bulanan) */}
      <PmQrMonitorFormModal
        open={qrMonitorModalOpen}
        onClose={() => setQrMonitorModalOpen(false)}
        defaultYear={selectedYear}
        defaultMonth={selectedMonth}
        defaultMode={displayMode}
        onSaved={(saved) => {
          setLastCreatedQrCode(saved.kode);
          setReorderFeedback(
            `QR Monitoring "${saved.nama}" (${saved.kode}) berhasil dibuat dan masuk ke History QR Monitoring.`
          );
        }}
      />

      {/* Modal Cetak / Export PDF Landscape (2 Opsi) & Share WhatsApp Laporan PM */}
      <PmExecutionReportModal
        open={Boolean(reportModalPayload)}
        onClose={() => setReportModalPayload(null)}
        payload={reportModalPayload}
      />
    </div>
  );
};
