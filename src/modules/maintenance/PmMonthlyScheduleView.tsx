import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { MasterAssetFull } from '../../hooks/useMasterDatabaseQueries';
import type {
  PmChecklistTemplate,
  PmFrequency,
  PmHistoryRecord,
  PmPlanRecord,
  PmScheduleRevision,
} from '../../hooks/useMaintenanceQueries';
import {
  fetchPmHistoriesByYear,
  formatPmHistoryTechnicians,
  usePmHistoriesByYear,
  useReorderPmAssets,
  useSuperAdminReschedulePmCell,
  useSuperAdminUndoPmReschedule,
  type SuperAdminRescheduleUndoSnapshot,
} from '../../hooks/useMaintenanceQueries';
import {
  MONTH_NAMES_ID,
  buildMonthlyPmMatrix,
  buildPmCategoryTabs,
  buildPmMachineCardData,
  computePmDataset,
  dnToIso,
  filterAssetsByCategoryTab,
  formatShortDateId,
  fromDn,
  parseIsoToDn,
  resolveEffectiveFrequency,
  sortAssetsForPm,
  weekdayOfDn,
  type GeneratedPmPlanRow,
  type PmCellCode,
  type PmDisplayMode,
  type PmGridCell,
  type PmMachineCardData,
  type PmMatrixMachineRow,
} from '../../utils/pmScheduleEngine';
import {
  LOCAL_DRAFTS_CHANGED_EVENT,
  LOCAL_DRAFT_RESTORED_EVENT,
  clearLocalDraftDirect,
  listLocalDraftsForUser,
} from '../../hooks/useLocalDraft';
import { SlideOverLayer } from '../../components/layout/SlideOverLayer';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { InstantSearchInput } from '../../components/ui/InstantSearchInput';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SkeletonTableRows } from '../../components/ui/SkeletonShimmer';
import { useTabStore } from '../../stores/useTabStore';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { PmAssetPlanEditorModal } from './PmAssetPlanEditorModal';
import { PmFrequencyBadge } from '../../components/maintenance/PmFrequencyBadge';
import {
  PmCellDropPopover,
  type PmCellDropChoice,
  type PmCellDropRequest,
} from '../../components/maintenance/PmCellDropPopover';
import { PmMachineCardModal } from './PmMachineCardModal';
import { PmMonthlyPrintModal } from './PmMonthlyPrintModal';
import { PmQrMonitorFormModal } from './PmQrMonitorFormModal';
import { PmAssetQrA4PrintModal } from './PmAssetQrA4PrintModal';
import { PmExecutionChecklistForm } from './PmExecutionChecklistForm';
import { PmExecutionReportModal } from './PmExecutionReportModal';
import {
  PmHistoryDeleteConfirmModal,
  PmHistoryEditModal,
} from './PmHistoryAdminModals';
import {
  buildPmReportPayloadFromHistory,
  formatPmEditedAuditLine,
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
  machineName: string;
  dateLabel: string;
  code: Exclude<PmCellCode, ''>;
  planItems: Array<{
    frekuensi: string;
    status: string;
    isManualMoved: boolean;
    auditNote?: string;
  }>;
  entries: Array<{
    shiftLabel: string;
    technicians: string;
    isManualMoved: boolean;
    auditNote?: string;
  }>;
  canDragHint?: boolean;
}

interface ActiveBadgeDragMeta {
  assetId: string;
  assetName: string;
  lokasi: string;
  sortOrder: number;
  badgeCode: Exclude<PmCellCode, ''>;
  sourceIso: string;
  sourceDay: number;
  planRows: GeneratedPmPlanRow[];
  histories: PmHistoryRecord[];
  hoverTargetIso: string | null;
  hoverTargetDay: number | null;
  isOutsideRow: boolean;
}

interface LastDragUndoEntry {
  label: string;
  undoSnapshot: SuperAdminRescheduleUndoSnapshot;
  prePlans: PmPlanRecord[] | undefined;
  preRevs: PmScheduleRevision[] | undefined;
  preHistEntries: Array<[readonly unknown[], PmHistoryRecord[] | undefined]>;
  consumed: boolean;
}

type WorkloadLevel = 'empty' | 'normal' | 'dense' | 'overload';

const DRAG_THRESHOLD_PX = 5;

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
  return formatPmHistoryTechnicians(h, 'Teknisi MTC');
}

interface PmMonthlyScheduleViewProps {
  assets: MasterAssetFull[];
  loadingAssets: boolean;
  plans: PmPlanRecord[];
  templates?: PmChecklistTemplate[];
  revisions: PmScheduleRevision[];
  fallbackHistories: PmHistoryRecord[];
  wibDate: string;
  canOperate: boolean;
  canManage: boolean;
  isSidebarFocusHidden?: boolean;
  onToggleSidebarFocus?: () => void;
  onOpenCmmsCard: (assetId: string) => void;
  onOpenQrMonitoring?: () => void;
  onOpenMasterChecklist?: (target: {
    assetId: string;
    machineName: string;
    lokasi: string;
    frekuensi: string;
  }) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

type PageSizeOption = '15' | '25' | '50' | 'all';
type QuickFilterMode = 'all' | 'pending' | 'overdue' | 'today' | 'this_week';
type ScheduleScaleValue = 'fit' | 85 | 100 | 115 | 130 | 140 | 155;

const SCALE_STEPS: readonly ScheduleScaleValue[] = ['fit', 85, 100, 115, 130, 140, 155];
const LS_SCALE_KEY = 'mtccore_pm_schedule_scale_v1';
const LS_HIDE_UNSCHEDULED_KEY = 'mtccore_pm_hide_unscheduled_v1';
const LS_SHOW_SUMMARY_COLS_KEY = 'mtccore_pm_schedule_sum_cols_v1';

const YEARS = [2024, 2025, 2026, 2027, 2028, 2029, 2030] as const;

interface PmSavedLocalDraftEntry {
  storageKey: string;
  machineId: string;
  machineName: string;
  assetCode?: string;
  lokasi: string;
  planId: string | null;
  targetDate: string;
  frekuensi: string;
  updatedAt: number;
  savedHHMM: string;
  filledCount: number;
}

interface ActiveChecklistDrawerTarget {
  nonce: number;
  machineId: string;
  machineName: string;
  assetCode?: string;
  lokasi: string;
  planId: string | null;
  targetDate: string;
  frekuensi: string;
  serverDraftId?: string;
}

interface PendingCellActionPrompt {
  row: PmMatrixMachineRow;
  cell: PmGridCell;
  unfinishedPlans: GeneratedPmPlanRow[];
  machineDrafts: PmSavedLocalDraftEntry[];
}

function readPersistedScale(): ScheduleScaleValue {
  if (typeof window === 'undefined') return 100;
  try {
    const raw = window.localStorage.getItem(LS_SCALE_KEY);
    if (raw === 'fit') return 'fit';
    const num = Number(raw);
    if (num === 85 || num === 100 || num === 115 || num === 130 || num === 140 || num === 155) {
      return num;
    }
  } catch {
    // Ignore storage read error
  }
  return 100;
}

function readPersistedBoolean(key: string, fallback: boolean): boolean {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
  } catch {
    // Ignore
  }
  return fallback;
}

function formatTimeHHMM(ts: number): string {
  const dt = new Date(ts);
  if (!Number.isFinite(dt.getTime())) return '';
  return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
}

export const PmMonthlyScheduleView: React.FC<PmMonthlyScheduleViewProps> = ({
  assets,
  loadingAssets,
  plans,
  templates = [],
  revisions,
  fallbackHistories,
  wibDate,
  canOperate,
  canManage,
  isSidebarFocusHidden = false,
  onToggleSidebarFocus,
  onOpenCmmsCard,
  onOpenQrMonitoring,
  onOpenMasterChecklist,
  onDirtyChange,
}) => {
  const queryClient = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const openPmChecklistTab = useTabStore((s) => s.openPmChecklistTab);
  const isSuperAdmin = currentUser?.role === 'super_admin';

  const todayWibIso = wibDate || '2026-12-09';
  const todayWibDn = useMemo(
    () => parseIsoToDn(todayWibIso) ?? parseIsoToDn('2026-12-09')!,
    [todayWibIso]
  );
  const todayWibYmd = useMemo(() => fromDn(todayWibDn), [todayWibDn]);

  // Rentang Minggu Ini (Senin..Minggu berdasarkan WIB server)
  const thisWeekRangeDn = useMemo(() => {
    const wd = weekdayOfDn(todayWibDn); // 1 = Senin .. 7 = Minggu
    const startDn = todayWibDn - (wd - 1);
    return { startDn, endDn: startDn + 6 };
  }, [todayWibDn]);

  const initialYear = useMemo(() => {
    return todayWibYmd.y >= 2024 && todayWibYmd.y <= 2030 ? todayWibYmd.y : 2026;
  }, [todayWibYmd.y]);

  const initialMonth = useMemo(() => {
    return todayWibYmd.m >= 1 && todayWibYmd.m <= 12 ? todayWibYmd.m : 1;
  }, [todayWibYmd.m]);

  const [selectedYear, setSelectedYear] = useState<number>(initialYear);
  const [selectedMonth, setSelectedMonth] = useState<number>(initialMonth);
  const [customRefDateIso, setCustomRefDateIso] = useState<string | null>(null);
  const refDateIso = customRefDateIso ?? todayWibIso;
  const [displayMode, setDisplayMode] = useState<PmDisplayMode>('lengkap');
  const [selectedTabId, setSelectedTabId] = useState<string>('Mesin LBI 1');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Quick Filters & View Preferences
  const [quickFilter, setQuickFilter] = useState<QuickFilterMode>('all');
  const [hideUnscheduled, setHideUnscheduled] = useState<boolean>(() =>
    readPersistedBoolean(LS_HIDE_UNSCHEDULED_KEY, false)
  );
  const [showSummaryCols, setShowSummaryCols] = useState<boolean>(() =>
    readPersistedBoolean(LS_SHOW_SUMMARY_COLS_KEY, false)
  );
  const [scaleMode, setScaleMode] = useState<ScheduleScaleValue>(() => readPersistedScale());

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

  // Modals & 1-Click Execution Drawer
  const [cardAssetId, setCardAssetId] = useState<string | null>(null);
  const [cellDetail, setCellDetail] = useState<{
    row: PmMatrixMachineRow;
    cell: PmGridCell;
  } | null>(null);
  const [pendingCellPrompt, setPendingCellPrompt] = useState<PendingCellActionPrompt | null>(
    null
  );
  const [checklistDrawerTarget, setChecklistDrawerTarget] =
    useState<ActiveChecklistDrawerTarget | null>(null);
  const [checklistDrawerDirty, setChecklistDrawerDirty] = useState<boolean>(false);

  const [exportModalOpen, setExportModalOpen] = useState<boolean>(false);
  const [printRequest, setPrintRequest] = useState<SchedulePrintRequestPayload | null>(null);
  const [qrA4Request, setQrA4Request] = useState<ScheduleQrPreviewRequestPayload | null>(null);
  const [qrMonitorModalOpen, setQrMonitorModalOpen] = useState<boolean>(false);
  const [cellTooltip, setCellTooltip] = useState<CellHoverTooltipState | null>(null);
  const [reportHistory, setReportHistory] = useState<PmHistoryRecord | null>(null);
  const [editTargetHistory, setEditTargetHistory] = useState<PmHistoryRecord | null>(null);
  const [deleteTargetHistory, setDeleteTargetHistory] = useState<PmHistoryRecord | null>(null);

  // Inline Edit Mesin & Plan Drawer (from Kartu PM)
  const [editPlanAsset, setEditPlanAsset] = useState<MasterAssetFull | null>(null);

  // Super Admin Mode Geser (Toggle OFF default untuk anti-misdrag) & Zero-Re-Render Drag Refs
  const [dragModeEnabled, setDragModeEnabled] = useState<boolean>(false);
  const [pendingDropRequest, setPendingDropRequest] = useState<PmCellDropRequest | null>(null);
  const dragCandidateRef = useRef<{
    startX: number;
    startY: number;
    row: PmMatrixMachineRow;
    cell: PmGridCell;
    badgeCode: Exclude<PmCellCode, ''>;
    sourceTr: HTMLElement | null;
    sourceTd: HTMLElement | null;
    active: boolean;
  } | null>(null);
  const activeBadgeDragRef = useRef<ActiveBadgeDragMeta | null>(null);
  const dragDomRefs = useRef<{
    activeRow: HTMLElement | null;
    sourceTd: HTMLElement | null;
    targetTd: HTMLElement | null;
    targetWorkloadTd: HTMLElement | null;
  }>({ activeRow: null, sourceTd: null, targetTd: null, targetWorkloadTd: null });
  const dragGhostRootRef = useRef<HTMLDivElement | null>(null);
  const dragGhostCardRef = useRef<HTMLDivElement | null>(null);
  const dragGhostBadgeRef = useRef<HTMLSpanElement | null>(null);
  const dragGhostTextRef = useRef<HTMLSpanElement | null>(null);
  const suppressNextCellClickRef = useRef<boolean>(false);
  const lastUndoEntryRef = useRef<LastDragUndoEntry | null>(null);

  // Scroll container & ResizeObserver measurement for Fit 1 Bulan + Sticky Scroll Shadows + Scroll Preservation
  const scheduleRootRef = useRef<HTMLDivElement | null>(null);
  const [tableScrollEl, setTableScrollEl] = useState<HTMLDivElement | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const pendingScrollToTodayRef = useRef<boolean>(false);
  const preservedScrollRef = useRef<{ left: number; top: number } | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(1120);
  const [isScrolledX, setIsScrolledX] = useState<boolean>(false);
  const [isScrolledY, setIsScrolledY] = useState<boolean>(false);

  // Local PM drafts index (reactive on save/restore/delete)
  const [localPmDrafts, setLocalPmDrafts] = useState<PmSavedLocalDraftEntry[]>([]);

  const { data: yearHistories = [], isLoading: loadingYearHistories } =
    usePmHistoriesByYear(selectedYear);
  const reorderMutation = useReorderPmAssets();
  const rescheduleCellMutation = useSuperAdminReschedulePmCell();
  const undoRescheduleMutation = useSuperAdminUndoPmReschedule();

  // Prefetch ringan background untuk bulan sebelum (M-1) dan sesudah (M+1) — khususnya lintas tahun
  useEffect(() => {
    const minYear = YEARS[0];
    const maxYear = YEARS[YEARS.length - 1];
    const yearsToPrefetch = new Set<number>();
    const prevMonthYear = selectedMonth === 1 ? selectedYear - 1 : selectedYear;
    const nextMonthYear = selectedMonth === 12 ? selectedYear + 1 : selectedYear;
    if (prevMonthYear >= minYear && prevMonthYear !== selectedYear) {
      yearsToPrefetch.add(prevMonthYear);
    }
    if (nextMonthYear <= maxYear && nextMonthYear !== selectedYear) {
      yearsToPrefetch.add(nextMonthYear);
    }
    if (selectedYear - 1 >= minYear) yearsToPrefetch.add(selectedYear - 1);
    if (selectedYear + 1 <= maxYear) yearsToPrefetch.add(selectedYear + 1);

    for (const y of yearsToPrefetch) {
      void queryClient.prefetchQuery({
        queryKey: ['pm_histories', 'year', y],
        queryFn: () => fetchPmHistoriesByYear(y),
        staleTime: 5 * 60 * 1000,
      });
    }
  }, [selectedYear, selectedMonth, queryClient]);

  // Helper ganti bulan/tahun sambil menjaga posisi scroll horizontal & vertikal tabel
  const changePeriodPreservingScroll = useCallback(
    (nextYear: number, nextMonth: number) => {
      const clampedYear = Math.max(YEARS[0], Math.min(YEARS[YEARS.length - 1], nextYear));
      const clampedMonth = Math.max(1, Math.min(12, nextMonth));
      if (clampedYear === selectedYear && clampedMonth === selectedMonth) return;
      if (tableScrollEl) {
        preservedScrollRef.current = {
          left: tableScrollEl.scrollLeft,
          top: tableScrollEl.scrollTop,
        };
      }
      setCellTooltip(null);
      setPendingDropRequest(null);
      setSelectedYear(clampedYear);
      setSelectedMonth(clampedMonth);
    },
    [selectedYear, selectedMonth, tableScrollEl]
  );

  const handleStepMonth = useCallback(
    (delta: -1 | 1) => {
      let nextMonth = selectedMonth + delta;
      let nextYear = selectedYear;
      if (nextMonth < 1) {
        if (selectedYear <= YEARS[0]) return;
        nextMonth = 12;
        nextYear = selectedYear - 1;
      } else if (nextMonth > 12) {
        if (selectedYear >= YEARS[YEARS.length - 1]) return;
        nextMonth = 1;
        nextYear = selectedYear + 1;
      }
      changePeriodPreservingScroll(nextYear, nextMonth);
    },
    [selectedMonth, selectedYear, changePeriodPreservingScroll]
  );

  const handleStepYear = useCallback(
    (delta: -1 | 1) => {
      const nextYear = selectedYear + delta;
      if (nextYear < YEARS[0] || nextYear > YEARS[YEARS.length - 1]) return;
      changePeriodPreservingScroll(nextYear, selectedMonth);
    },
    [selectedYear, selectedMonth, changePeriodPreservingScroll]
  );

  const handleJumpToCurrentMonth = useCallback(() => {
    if (customRefDateIso !== null) {
      setCustomRefDateIso(null);
    }
    changePeriodPreservingScroll(todayWibYmd.y, todayWibYmd.m);
  }, [customRefDateIso, changePeriodPreservingScroll, todayWibYmd]);

  const isViewingCurrentMonth =
    selectedYear === todayWibYmd.y && selectedMonth === todayWibYmd.m;
  const canStepMonthPrev = !(selectedYear <= YEARS[0] && selectedMonth <= 1);
  const canStepMonthNext = !(
    selectedYear >= YEARS[YEARS.length - 1] && selectedMonth >= 12
  );
  const canStepYearPrev = selectedYear > YEARS[0];
  const canStepYearNext = selectedYear < YEARS[YEARS.length - 1];

  // Pulihkan posisi scroll horizontal/vertikal setelah ganti bulan/tahun
  useLayoutEffect(() => {
    const saved = preservedScrollRef.current;
    const el = tableScrollEl;
    if (!saved || !el || pendingScrollToTodayRef.current) return;
    preservedScrollRef.current = null;
    const maxLeft = Math.max(0, el.scrollWidth - el.clientWidth);
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    el.scrollTo({
      left: Math.min(saved.left, maxLeft),
      top: Math.min(saved.top, maxTop),
      behavior: 'auto',
    });
  }, [selectedYear, selectedMonth, tableScrollEl]);

  // Persist user preferences in localStorage per device
  useEffect(() => {
    try {
      window.localStorage.setItem(LS_SCALE_KEY, String(scaleMode));
    } catch {
      // Ignore
    }
  }, [scaleMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_HIDE_UNSCHEDULED_KEY, hideUnscheduled ? '1' : '0');
    } catch {
      // Ignore
    }
  }, [hideUnscheduled]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_SHOW_SUMMARY_COLS_KEY, showSummaryCols ? '1' : '0');
    } catch {
      // Ignore
    }
  }, [showSummaryCols]);

  // Measure table container width accurately for "Fit 1 Bulan" mode & sidebar toggle
  useEffect(() => {
    const el = tableScrollEl;
    if (!el) return;
    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 0) setContainerWidth(w);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => updateWidth());
    ro.observe(el);
    return () => ro.disconnect();
  }, [tableScrollEl]);

  useEffect(() => {
    let cancelled = false;
    const loadDrafts = () => {
      void listLocalDraftsForUser(currentUser?.id, currentUser?.username).then((items) => {
        if (cancelled) return;
        const assetByNameLower = new Map<string, MasterAssetFull>();
        for (const a of assets) {
          assetByNameLower.set(a.asset_name.trim().toLowerCase(), a);
        }

        const parsedList: PmSavedLocalDraftEntry[] = [];
        for (const item of items) {
          if (item.formKey !== 'pm_checklist') continue;
          const raw = item.data as Record<string, unknown>;
          const meta = (raw.pmMeta as Record<string, unknown> | undefined) || {};
          const execMesin = String(meta.machineName || raw.execMesin || '').trim();
          const rawMachineId = String(meta.machineId || '').trim();
          const matchedAsset =
            assets.find((a) => a.id === rawMachineId) ||
            (execMesin ? assetByNameLower.get(execMesin.toLowerCase()) : undefined);
          const resolvedMachineId = matchedAsset?.id || rawMachineId;
          if (!resolvedMachineId && !execMesin) continue;

          const targetDate = String(meta.targetDate || raw.execDate || '').trim();
          const frekuensi = String(meta.frekuensi || raw.execFreq || 'Bulanan').trim();
          const lokasi = String(meta.lokasi || raw.execLokasi || matchedAsset?.lokasi || '').trim();
          const planId =
            typeof meta.planId === 'string' && meta.planId.trim() ? meta.planId.trim() : null;

          let filledCount = 0;
          const answersByKey = raw.answersByKey as
            | Record<string, { status?: string; nilai?: string }>
            | undefined;
          if (answersByKey && typeof answersByKey === 'object') {
            for (const ans of Object.values(answersByKey)) {
              if (!ans) continue;
              const st = String(ans.status || '').trim();
              const val = String(ans.nilai || '').trim();
              if (st === 'OK' || st === 'NG' || val !== '') {
                filledCount += 1;
              }
            }
          }

          parsedList.push({
            storageKey: item.key,
            machineId: resolvedMachineId,
            machineName: matchedAsset?.asset_name || execMesin || 'Mesin',
            assetCode:
              matchedAsset?.asset_code || (meta.assetCode ? String(meta.assetCode) : undefined),
            lokasi,
            planId,
            targetDate,
            frekuensi,
            updatedAt: item.updatedAt,
            savedHHMM: formatTimeHHMM(item.updatedAt),
            filledCount,
          });
        }

        parsedList.sort((a, b) => b.updatedAt - a.updatedAt);
        setLocalPmDrafts(parsedList);
      });
    };

    loadDrafts();
    if (typeof window === 'undefined') {
      return () => {
        cancelled = true;
      };
    }
    window.addEventListener(LOCAL_DRAFTS_CHANGED_EVENT, loadDrafts);
    window.addEventListener(LOCAL_DRAFT_RESTORED_EVENT, loadDrafts);
    return () => {
      cancelled = true;
      window.removeEventListener(LOCAL_DRAFTS_CHANGED_EVENT, loadDrafts);
      window.removeEventListener(LOCAL_DRAFT_RESTORED_EVENT, loadDrafts);
    };
  }, [currentUser?.id, currentUser?.username, assets]);

  // Merge year-scoped histories with fallback histories (deduplicated by id)
  const mergedHistories = useMemo(() => {
    const map = new Map<string, PmHistoryRecord>();
    for (const h of fallbackHistories) map.set(h.id, h);
    for (const h of yearHistories) map.set(h.id, h);
    return Array.from(map.values());
  }, [fallbackHistories, yearHistories]);

  const activeReportHistory = useMemo(() => {
    if (!reportHistory) return null;
    return mergedHistories.find((h) => h.id === reportHistory.id) || reportHistory;
  }, [reportHistory, mergedHistories]);

  const reportModalPayload = useMemo(
    () =>
      activeReportHistory
        ? buildPmReportPayloadFromHistory(activeReportHistory, assets)
        : null,
    [activeReportHistory, assets]
  );

  const deleteTargetAsset = useMemo(
    () =>
      deleteTargetHistory?.asset_id
        ? assets.find((a) => a.id === deleteTargetHistory.asset_id) || null
        : null,
    [deleteTargetHistory, assets]
  );

  // Index local drafts & server shift drafts by machineId and by (machineId|dateIso)
  const draftsByMachineId = useMemo(() => {
    const map = new Map<string, PmSavedLocalDraftEntry[]>();
    for (const d of localPmDrafts) {
      if (!d.machineId) continue;
      const list = map.get(d.machineId) || [];
      list.push(d);
      map.set(d.machineId, list);
    }
    return map;
  }, [localPmDrafts]);

  const draftCellKeySet = useMemo(() => {
    const set = new Set<string>();
    for (const d of localPmDrafts) {
      if (d.machineId && d.targetDate) {
        set.add(`${d.machineId}|${d.targetDate}`);
      }
    }
    for (const h of mergedHistories) {
      if (h.status === 'DRAFT' && h.asset_id && h.tanggal) {
        set.add(`${h.asset_id}|${h.tanggal}`);
      }
    }
    return set;
  }, [localPmDrafts, mergedHistories]);

  const serverDraftByCellMap = useMemo(() => {
    const map = new Map<string, PmHistoryRecord>();
    for (const h of mergedHistories) {
      if (h.status === 'DRAFT' && h.asset_id && h.tanggal) {
        const key = `${h.asset_id}|${h.tanggal}`;
        if (!map.has(key)) map.set(key, h);
      }
    }
    return map;
  }, [mergedHistories]);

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

  // Real WIB "Hari Ini" day number inside currently displayed month (null if viewing another month/year)
  const todayWibDayInMonth = useMemo(() => {
    if (selectedYear === todayWibYmd.y && selectedMonth === todayWibYmd.m) {
      return todayWibYmd.d;
    }
    return null;
  }, [selectedYear, selectedMonth, todayWibYmd]);

  // Days in active month that belong to "Minggu Ini" (Senin..Minggu WIB)
  const thisWeekDaysInMonth = useMemo(() => {
    return fullMatrix.days
      .filter((d) => d.dn >= thisWeekRangeDn.startDn && d.dn <= thisWeekRangeDn.endDn)
      .map((d) => d.day);
  }, [fullMatrix.days, thisWeekRangeDn]);

  // Quick Filter counters on active category tab (before search/quickFilter so badges remain informative)
  const quickFilterCounts = useMemo(() => {
    let pendingRows = 0;
    let overdueRows = 0;
    let todayRows = 0;
    let weekRows = 0;
    let unscheduledRows = 0;

    for (const r of fullMatrix.rows) {
      if (r.monthPlanCount === 0 && r.monthDoneCount === 0) {
        unscheduledRows += 1;
      }
      if (
        r.monthPlanTargetsCount > 0 &&
        (r.monthPlannedCompletedCount < r.monthPlanTargetsCount || r.monthOverdueCount > 0)
      ) {
        pendingRows += 1;
      }
      if (r.monthOverdueCount > 0) {
        overdueRows += 1;
      }
      if (todayWibDayInMonth !== null) {
        const c = r.cells[todayWibDayInMonth];
        if (c && (c.planCount > 0 || c.doneCount > 0)) {
          todayRows += 1;
        }
      }
      if (thisWeekDaysInMonth.length > 0) {
        const hasWeek = thisWeekDaysInMonth.some((dayNum) => {
          const c = r.cells[dayNum];
          return Boolean(c && (c.planCount > 0 || c.doneCount > 0));
        });
        if (hasWeek) weekRows += 1;
      }
    }

    return {
      all: fullMatrix.rows.length,
      pending: pendingRows,
      overdue: overdueRows,
      today: todayRows,
      thisWeek: weekRows,
      unscheduled: unscheduledRows,
    };
  }, [fullMatrix.rows, todayWibDayInMonth, thisWeekDaysInMonth]);

  // Monthly visual progress summary (scheduled targets done vs total scheduled targets in active category tab)
  const monthlyProgressStats = useMemo(() => {
    let plannedTargets = 0;
    let completedTargets = 0;
    let scheduledMachines = 0;
    let completedMachines = 0;

    for (const r of fullMatrix.rows) {
      plannedTargets += r.monthPlanTargetsCount;
      completedTargets += r.monthPlannedCompletedCount;
      if (r.monthPlanTargetsCount > 0) {
        scheduledMachines += 1;
        if (r.allTargetsDone) completedMachines += 1;
      }
    }

    const pct =
      plannedTargets > 0
        ? Math.min(100, Math.round((completedTargets / plannedTargets) * 100))
        : 0;

    const tone: 'low' | 'mid' | 'high' =
      pct < 40 ? 'low' : pct < 80 ? 'mid' : 'high';

    return {
      plannedTargets,
      completedTargets,
      scheduledMachines,
      completedMachines,
      pct,
      tone,
    };
  }, [fullMatrix.rows]);

  // Apply Search + Quick Filter Pills + Hide Unscheduled Toggle
  const filteredRows = useMemo(() => {
    if (reorderMode) return fullMatrix.rows;
    const q = searchQuery.trim().toLowerCase();

    return fullMatrix.rows.filter((r) => {
      if (hideUnscheduled && r.monthPlanCount === 0 && r.monthDoneCount === 0) {
        return false;
      }

      if (quickFilter === 'pending') {
        const hasPendingOrOverdue =
          r.monthPlanTargetsCount > 0 &&
          (r.monthPlannedCompletedCount < r.monthPlanTargetsCount || r.monthOverdueCount > 0);
        if (!hasPendingOrOverdue) return false;
      }
      if (quickFilter === 'overdue' && r.monthOverdueCount <= 0) {
        return false;
      }
      if (quickFilter === 'today') {
        if (todayWibDayInMonth === null) return false;
        const c = r.cells[todayWibDayInMonth];
        if (!c || (c.planCount === 0 && c.doneCount === 0)) return false;
      }
      if (quickFilter === 'this_week') {
        if (thisWeekDaysInMonth.length === 0) return false;
        const matchWeek = thisWeekDaysInMonth.some((dayNum) => {
          const c = r.cells[dayNum];
          return Boolean(c && (c.planCount > 0 || c.doneCount > 0));
        });
        if (!matchWeek) return false;
      }

      if (!q) return true;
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
  }, [
    fullMatrix.rows,
    reorderMode,
    searchQuery,
    hideUnscheduled,
    quickFilter,
    todayWibDayInMonth,
    thisWeekDaysInMonth,
  ]);

  // Pagination slice
  const isScrollAllMode = reorderMode || pageSizeOpt === 'all';
  const numericPageSize =
    pageSizeOpt === 'all' ? Math.max(1, filteredRows.length) : Number(pageSizeOpt);
  const totalPages = isScrollAllMode
    ? 1
    : Math.max(1, Math.ceil(filteredRows.length / numericPageSize));
  const safePage = Math.min(currentPage, totalPages);
  const visibleRows = useMemo(() => {
    if (isScrollAllMode) return filteredRows;
    const start = (safePage - 1) * numericPageSize;
    return filteredRows.slice(start, start + numericPageSize);
  }, [filteredRows, isScrollAllMode, safePage, numericPageSize]);

  // Recompute displayed daily totals when filter/search narrows rows
  const isRowFiltered =
    !reorderMode &&
    (Boolean(searchQuery.trim()) || hideUnscheduled || quickFilter !== 'all');

  const footerTotals = useMemo(() => {
    if (!isRowFiltered) {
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
  }, [fullMatrix, filteredRows, isRowFiltered]);

  // Indikator Beban Harian (Workload Leveling) dinamis berbasis rata-rata harian bulan aktif
  const workloadStats = useMemo(() => {
    const activeDays = footerTotals.dailyPlan.filter((v) => v > 0);
    const avgDaily = activeDays.length > 0 ? footerTotals.grandPlan / activeDays.length : 0;
    const denseThreshold = Math.max(4, Math.ceil(avgDaily * 1.25));
    const overloadThreshold = Math.max(denseThreshold + 2, Math.ceil(avgDaily * 1.75));
    return {
      avgDaily,
      denseThreshold,
      overloadThreshold,
    };
  }, [footerTotals]);

  const getWorkloadLevel = useCallback(
    (count: number): WorkloadLevel => {
      if (count <= 0) return 'empty';
      if (count >= workloadStats.overloadThreshold) return 'overload';
      if (count >= workloadStats.denseThreshold) return 'dense';
      return 'normal';
    },
    [workloadStats.denseThreshold, workloadStats.overloadThreshold]
  );

  const footerTotalsRef = useRef(footerTotals);
  const workloadStatsRef = useRef(workloadStats);
  useEffect(() => {
    footerTotalsRef.current = footerTotals;
    workloadStatsRef.current = workloadStats;
  }, [footerTotals, workloadStats]);

  const isPlanOnly = displayMode === 'rencana';
  const summaryColCount = showSummaryCols ? (isPlanOnly ? 1 : 2) : 0;

  // Compute proportional CSS variables (--date-col-w, --name-col-w, --row-h, --table-font-size)
  const scaleGeometry = useMemo(() => {
    const daysCount = fullMatrix.daysInMonth;
    if (scaleMode === 'fit') {
      const noColW = reorderMode ? 76 : 30;
      const sumColW = 34;
      const baseNameW = containerWidth >= 1320 ? 184 : containerWidth >= 1040 ? 170 : 154;
      const availableForDates =
        containerWidth - noColW - baseNameW - summaryColCount * sumColW - 1;
      const rawDateW = Math.floor(availableForDates / Math.max(28, daysCount));
      const dateColW = Math.max(20, rawDateW);
      // Absorb small sub-pixel floor remainder (0..18px) into Nama Mesin only when fitting cleanly on 1 screen
      const remainder =
        rawDateW >= 20
          ? Math.max(0, Math.min(18, availableForDates - dateColW * daysCount))
          : 0;
      const nameColW = baseNameW + remainder;
      const rowH = 26;
      const fontSizePx = 10.5;
      const badgeW = Math.max(17, Math.min(24, dateColW - 4));
      const badgeH = 17;
      const badgeFsPx = 9;
      const totalWidth =
        noColW + nameColW + daysCount * dateColW + summaryColCount * sumColW;
      return {
        noColW,
        nameColW,
        dateColW,
        sumColW,
        rowH,
        fontSizePx,
        badgeW,
        badgeH,
        badgeFsPx,
        totalWidth,
      };
    }

    const factor = scaleMode / 100;
    const noColW = reorderMode ? 84 : Math.round(36 * (0.85 + 0.15 * factor));
    const nameColW = Math.min(245, Math.max(176, Math.round(204 * (0.82 + 0.18 * factor))));
    const dateColW = Math.round(38 * factor);
    const sumColW = Math.round(40 * (0.85 + 0.15 * factor));
    const rowH = Math.round(31 * factor);
    const fontSizePx = Number((11.5 * (0.88 + 0.12 * factor)).toFixed(1));
    const badgeW = Math.max(20, Math.min(dateColW - 6, Math.round(25 * factor)));
    const badgeH = Math.max(17, Math.round(20 * factor));
    const badgeFsPx = Number((10 * (0.85 + 0.15 * factor)).toFixed(1));
    const totalWidth =
      noColW + nameColW + daysCount * dateColW + summaryColCount * sumColW;

    return {
      noColW,
      nameColW,
      dateColW,
      sumColW,
      rowH,
      fontSizePx,
      badgeW,
      badgeH,
      badgeFsPx,
      totalWidth,
    };
  }, [scaleMode, reorderMode, containerWidth, fullMatrix.daysInMonth, summaryColCount]);

  const tableCssVars = useMemo(
    () =>
      ({
        '--no-col-w': `${scaleGeometry.noColW}px`,
        '--name-col-w': `${scaleGeometry.nameColW}px`,
        '--date-col-w': `${scaleGeometry.dateColW}px`,
        '--sum-col-w': `${scaleGeometry.sumColW}px`,
        '--row-h': `${scaleGeometry.rowH}px`,
        '--table-font-size': `${scaleGeometry.fontSizePx}px`,
        '--cell-badge-w': `${scaleGeometry.badgeW}px`,
        '--cell-badge-h': `${scaleGeometry.badgeH}px`,
        '--cell-badge-fs': `${scaleGeometry.badgeFsPx}px`,
      }) as React.CSSProperties,
    [scaleGeometry]
  );

  const scaleStepIndex = SCALE_STEPS.indexOf(scaleMode);
  const canZoomOut = scaleStepIndex > 0;
  const canZoomIn = scaleStepIndex < SCALE_STEPS.length - 1;

  const handleStepZoom = (dir: -1 | 1) => {
    const idx = SCALE_STEPS.indexOf(scaleMode);
    const nextIdx = Math.max(0, Math.min(SCALE_STEPS.length - 1, idx + dir));
    setScaleMode(SCALE_STEPS[nextIdx]);
  };

  // Smooth horizontal scroll to "Hari Ini" column
  const scrollToDayColumn = useCallback(
    (dayNum: number) => {
      const el = tableScrollEl;
      if (!el) return;
      const stickyLeftW = scaleGeometry.noColW + scaleGeometry.nameColW;
      const visibleDatesViewport = Math.max(120, el.clientWidth - stickyLeftW);
      const dayCenterOffset = (dayNum - 0.5) * scaleGeometry.dateColW;
      const targetScrollLeft = Math.max(0, dayCenterOffset - visibleDatesViewport / 2);
      el.scrollTo({ left: targetScrollLeft, behavior: 'smooth' });
    },
    [tableScrollEl, scaleGeometry.noColW, scaleGeometry.nameColW, scaleGeometry.dateColW]
  );

  const handleJumpToToday = useCallback(() => {
    if (selectedYear !== todayWibYmd.y || selectedMonth !== todayWibYmd.m) {
      pendingScrollToTodayRef.current = true;
      setSelectedYear(todayWibYmd.y);
      setSelectedMonth(todayWibYmd.m);
      setCustomRefDateIso(null);
      setCurrentPage(1);
      return;
    }
    if (customRefDateIso !== null) {
      setCustomRefDateIso(null);
    }
    scrollToDayColumn(todayWibYmd.d);
  }, [selectedYear, selectedMonth, todayWibYmd, customRefDateIso, scrollToDayColumn]);

  useEffect(() => {
    if (
      pendingScrollToTodayRef.current &&
      selectedYear === todayWibYmd.y &&
      selectedMonth === todayWibYmd.m
    ) {
      pendingScrollToTodayRef.current = false;
      const raf = window.requestAnimationFrame(() => {
        scrollToDayColumn(todayWibYmd.d);
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [selectedYear, selectedMonth, todayWibYmd, scrollToDayColumn]);

  const handleSelectQuickFilter = (mode: QuickFilterMode) => {
    if (mode === quickFilter && mode !== 'all') {
      setQuickFilter('all');
      setCurrentPage(1);
      return;
    }
    if (
      (mode === 'today' || mode === 'this_week') &&
      (selectedYear !== todayWibYmd.y || selectedMonth !== todayWibYmd.m)
    ) {
      pendingScrollToTodayRef.current = mode === 'today';
      setSelectedYear(todayWibYmd.y);
      setSelectedMonth(todayWibYmd.m);
    }
    setQuickFilter(mode);
    setCurrentPage(1);
  };

  // Native non-passive wheel listener: Shift + Scroll => Smooth Horizontal Scroll
  // + Track sticky scroll shadow flags without redundant re-renders
  useEffect(() => {
    const el = tableScrollEl;
    if (!el) return;

    const syncScrollShadows = () => {
      const nextX = el.scrollLeft > 2;
      const nextY = el.scrollTop > 2;
      setIsScrolledX((prev) => (prev === nextX ? prev : nextX));
      setIsScrolledY((prev) => (prev === nextY ? prev : nextY));
    };
    syncScrollShadows();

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

    const handleScroll = () => {
      setCellTooltip(null);
      syncScrollShadows();
    };
    const handleWindowScrollDismiss = () => setCellTooltip(null);

    el.addEventListener('wheel', handleWheel, { passive: false });
    el.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('scroll', handleWindowScrollDismiss, true);
    return () => {
      el.removeEventListener('wheel', handleWheel);
      el.removeEventListener('scroll', handleScroll);
      window.removeEventListener('scroll', handleWindowScrollDismiss, true);
    };
  }, [tableScrollEl]);

  // 60fps Delegated Crosshair Hover on tbody (zero React re-renders!)
  const handleTbodyMouseOver = useCallback((e: React.MouseEvent<HTMLTableSectionElement>) => {
    const tbl = tableRef.current;
    if (!tbl) return;
    const targetTd = (e.target as HTMLElement | null)?.closest('td[data-day]') as
      | HTMLElement
      | null;
    const nextDay = targetTd?.dataset.day || '';
    if (nextDay) {
      if (tbl.dataset.hoverDay !== nextDay) {
        tbl.dataset.hoverDay = nextDay;
      }
    } else if (tbl.dataset.hoverDay) {
      delete tbl.dataset.hoverDay;
    }
  }, []);

  const handleTbodyMouseLeave = useCallback(() => {
    const tbl = tableRef.current;
    if (tbl && tbl.dataset.hoverDay) {
      delete tbl.dataset.hoverDay;
    }
  }, []);

  // Close inline portals (pendingCellPrompt / cellDetail) on Escape when topmost
  useEffect(() => {
    if (!pendingCellPrompt && !cellDetail) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pendingCellPrompt) {
        setPendingCellPrompt(null);
      } else if (cellDetail) {
        setCellDetail(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingCellPrompt, cellDetail]);

  // ============================================================================
  // 1-Click Checklist Execution Drawer & Saved Draft Continuation
  // ============================================================================

  const launchChecklistDrawer = useCallback(
    (params: Omit<ActiveChecklistDrawerTarget, 'nonce'>) => {
      setChecklistDrawerDirty(false);
      setChecklistDrawerTarget({
        ...params,
        nonce: Date.now(),
      });
    },
    []
  );

  // Index plans by id + dynamic machinesPerDay per lokasi (untuk kalkulasi paritas 2 Mingguan)
  const plansById = useMemo(() => {
    const map = new Map<string, PmPlanRecord>();
    for (const p of plans) map.set(p.id, p);
    return map;
  }, [plans]);

  const machinesPerDayByLokasi = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of assets) {
      if (a.status === 'Disposed') continue;
      counts.set(a.lokasi, (counts.get(a.lokasi) || 0) + 1);
    }
    const mphMap = new Map<string, number>();
    for (const [lok, total] of counts.entries()) {
      mphMap.set(lok, Math.max(3, Math.ceil(total / 26)));
    }
    return mphMap;
  }, [assets]);

  // Kunci Drag & Drop: HANYA Super Admin + Toggle Mode Geser ON + terkunci saat Mode Cetak / Fokus / Atur Urutan / Modal
  const isDragLocked = Boolean(
    reorderMode ||
      isSidebarFocusHidden ||
      printRequest ||
      exportModalOpen ||
      qrA4Request ||
      checklistDrawerTarget ||
      cardAssetId ||
      cellDetail ||
      pendingCellPrompt ||
      editPlanAsset ||
      reportHistory ||
      pendingDropRequest
  );
  const canDragBadges = isSuperAdmin && dragModeEnabled && !isDragLocked;

  const handleBadgePointerDown = useCallback(
    (
      e: React.PointerEvent<HTMLSpanElement>,
      row: PmMatrixMachineRow,
      cell: PmGridCell,
      badgeCode: Exclude<PmCellCode, ''>
    ) => {
      if (!canDragBadges || e.button !== 0) return;
      e.stopPropagation();
      const sourceTd = (e.currentTarget as HTMLElement).closest('td') as HTMLElement | null;
      const sourceTr = sourceTd?.closest('tr') as HTMLElement | null;
      dragCandidateRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        row,
        cell,
        badgeCode,
        sourceTr,
        sourceTd,
        active: false,
      };
    },
    [canDragBadges]
  );

  // Global 60fps Zero-React-Re-render pointer tracking (threshold 5px, DOM-level highlights + live workload ghost)
  useEffect(() => {
    if (!isSuperAdmin) return;

    const clearDomHighlights = () => {
      const refs = dragDomRefs.current;
      if (refs.activeRow) {
        refs.activeRow.removeAttribute('data-drag-active-row');
        refs.activeRow = null;
      }
      if (refs.sourceTd) {
        refs.sourceTd.removeAttribute('data-drag-src');
        refs.sourceTd = null;
      }
      if (refs.targetTd) {
        refs.targetTd.removeAttribute('data-drag-drop-target');
        refs.targetTd = null;
      }
      if (refs.targetWorkloadTd) {
        refs.targetWorkloadTd.removeAttribute('data-drag-target-col');
        refs.targetWorkloadTd = null;
      }
      tableRef.current?.classList.remove('pm-is-dragging');
      if (dragGhostRootRef.current) {
        dragGhostRootRef.current.style.display = 'none';
      }
    };

    const cleanupDrag = () => {
      dragCandidateRef.current = null;
      activeBadgeDragRef.current = null;
      clearDomHighlights();
      if (typeof document !== 'undefined') {
        document.body.style.userSelect = '';
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      const cand = dragCandidateRef.current;
      if (!cand) return;

      const dx = e.clientX - cand.startX;
      const dy = e.clientY - cand.startY;
      if (!cand.active) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        cand.active = true;
        suppressNextCellClickRef.current = true;
        setCellTooltip(null);
        document.body.style.userSelect = 'none';
        tableRef.current?.classList.add('pm-is-dragging');
        if (cand.sourceTr) {
          cand.sourceTr.setAttribute('data-drag-active-row', '1');
          dragDomRefs.current.activeRow = cand.sourceTr;
        }
        if (cand.sourceTd) {
          cand.sourceTd.setAttribute('data-drag-src', '1');
          dragDomRefs.current.sourceTd = cand.sourceTd;
        }
        if (dragGhostRootRef.current) {
          dragGhostRootRef.current.style.display = 'block';
        }
        if (dragGhostBadgeRef.current) {
          dragGhostBadgeRef.current.textContent = cand.badgeCode;
        }
      }

      // Update posisi floating ghost via GPU transform tanpa React re-render
      if (dragGhostRootRef.current) {
        dragGhostRootRef.current.style.transform = `translate3d(${e.clientX + 12}px, ${e.clientY - 14}px, 0)`;
      }

      // Edge auto-scroll horizontal saat menyeret dekat tepi kiri/kanan tabel
      const scrollEl = tableScrollEl;
      if (scrollEl) {
        const rect = scrollEl.getBoundingClientRect();
        if (e.clientX < rect.left + 56) {
          scrollEl.scrollTo({
            left: Math.max(0, scrollEl.scrollLeft - 14),
            behavior: 'auto',
          });
        } else if (e.clientX > rect.right - 56) {
          scrollEl.scrollTo({
            left: scrollEl.scrollLeft + 14,
            behavior: 'auto',
          });
        }
      }

      const elAtPoint = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const td = elAtPoint?.closest('td[data-asset-id][data-iso]') as HTMLElement | null;
      const tdAssetId = td?.dataset.assetId || null;
      const tdIso = td?.dataset.iso || null;
      const tdDay = td?.dataset.day ? Number(td.dataset.day) : null;

      let hoverTargetIso: string | null = null;
      let hoverTargetDay: number | null = null;
      let isOutsideRow = false;
      let nextTargetTd: HTMLElement | null = null;

      if (td && tdAssetId === cand.row.asset.id) {
        if (tdIso && tdIso !== cand.cell.iso) {
          hoverTargetIso = tdIso;
          hoverTargetDay = tdDay;
          nextTargetTd = td;
        }
      } else if (td) {
        isOutsideRow = true;
      }

      // Update DOM target highlight hanya jika sel tujuan berubah
      if (dragDomRefs.current.targetTd !== nextTargetTd) {
        if (dragDomRefs.current.targetTd) {
          dragDomRefs.current.targetTd.removeAttribute('data-drag-drop-target');
        }
        if (nextTargetTd) {
          nextTargetTd.setAttribute('data-drag-drop-target', '1');
        }
        dragDomRefs.current.targetTd = nextTargetTd;

        // Sorot kolom Total Rencana (Workload Leveling) di tfoot
        const nextWorkloadTd =
          hoverTargetDay && tableRef.current
            ? (tableRef.current.querySelector(
                `tfoot td[data-workload-day="${hoverTargetDay}"]`
              ) as HTMLElement | null)
            : null;
        if (dragDomRefs.current.targetWorkloadTd !== nextWorkloadTd) {
          if (dragDomRefs.current.targetWorkloadTd) {
            dragDomRefs.current.targetWorkloadTd.removeAttribute('data-drag-target-col');
          }
          if (nextWorkloadTd) {
            nextWorkloadTd.setAttribute('data-drag-target-col', '1');
          }
          dragDomRefs.current.targetWorkloadTd = nextWorkloadTd;
        }
      }

      // Update teks & warna kartu ghost (termasuk preview beban harian real-time!)
      if (dragGhostCardRef.current && dragGhostTextRef.current) {
        if (isOutsideRow) {
          dragGhostCardRef.current.dataset.tone = 'blocked';
          dragGhostTextRef.current.textContent = 'Hanya baris mesin yang sama';
        } else if (hoverTargetIso && hoverTargetDay) {
          const isPlanMove = cand.badgeCode !== 'D';
          const currLoad = footerTotalsRef.current.dailyPlan[hoverTargetDay - 1] ?? 0;
          const nextLoad = isPlanMove ? currLoad + 1 : currLoad;
          const ws = workloadStatsRef.current;
          const loadTag = !isPlanMove
            ? ''
            : nextLoad >= ws.overloadThreshold
              ? ` · Beban ${currLoad}→${nextLoad} (Overload)`
              : nextLoad >= ws.denseThreshold
                ? ` · Beban ${currLoad}→${nextLoad} (Padat)`
                : ` · Beban ${currLoad}→${nextLoad} (Normal)`;
          dragGhostCardRef.current.dataset.tone =
            isPlanMove && nextLoad >= ws.overloadThreshold ? 'overload' : 'valid';
          dragGhostTextRef.current.textContent = `→ ${formatShortDateId(hoverTargetIso)}${loadTag}`;
        } else {
          dragGhostCardRef.current.dataset.tone = 'idle';
          dragGhostTextRef.current.textContent = 'Pilih tanggal tujuan...';
        }
      }

      activeBadgeDragRef.current = {
        assetId: cand.row.asset.id,
        assetName: cand.row.asset.asset_name,
        lokasi: cand.row.asset.lokasi,
        sortOrder: cand.row.sortOrder,
        badgeCode: cand.badgeCode,
        sourceIso: cand.cell.iso,
        sourceDay: cand.cell.day,
        planRows: cand.cell.planRows,
        histories: cand.cell.histories,
        hoverTargetIso,
        hoverTargetDay,
        isOutsideRow,
      };
    };

    const handlePointerUp = (e: PointerEvent) => {
      const cand = dragCandidateRef.current;
      if (!cand) return;

      const dragState = activeBadgeDragRef.current;
      const wasActive = cand.active;
      cleanupDrag();

      if (!wasActive || !dragState) return;

      window.setTimeout(() => {
        suppressNextCellClickRef.current = false;
      }, 60);

      if (!dragState.hoverTargetIso || dragState.hoverTargetIso === dragState.sourceIso) {
        return;
      }

      const elAtPoint = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const td = elAtPoint?.closest('td[data-asset-id][data-iso]') as HTMLElement | null;
      const rect = td?.getBoundingClientRect();
      const anchorRect = rect
        ? {
            centerX: rect.left + rect.width / 2,
            topY: rect.top,
            bottomY: rect.bottom,
          }
        : {
            centerX: e.clientX,
            topY: e.clientY - 12,
            bottomY: e.clientY + 12,
          };

      setPendingDropRequest({
        assetId: dragState.assetId,
        assetName: dragState.assetName,
        lokasi: dragState.lokasi,
        sortOrder: dragState.sortOrder,
        machinesPerDay: machinesPerDayByLokasi.get(dragState.lokasi) || 3,
        badgeCode: dragState.badgeCode,
        sourceIso: dragState.sourceIso,
        targetIso: dragState.hoverTargetIso,
        planRows: dragState.planRows,
        histories: dragState.histories,
        anchorRect,
      });
    };

    const handleKeyCancel = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dragCandidateRef.current) {
        cleanupDrag();
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    window.addEventListener('keydown', handleKeyCancel);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      window.removeEventListener('keydown', handleKeyCancel);
      clearDomHighlights();
      if (typeof document !== 'undefined') {
        document.body.style.userSelect = '';
      }
    };
  }, [isSuperAdmin, tableScrollEl, machinesPerDayByLokasi]);

  // Helper Undo bersama untuk tombol Toast (5 detik) maupun shortcut Ctrl+Z
  const executeUndoEntry = useCallback(
    async (entry: LastDragUndoEntry) => {
      if (entry.consumed) return;
      entry.consumed = true;
      if (lastUndoEntryRef.current === entry) {
        lastUndoEntryRef.current = null;
      }

      if (entry.prePlans) queryClient.setQueryData(['pm_plans'], entry.prePlans);
      if (entry.preRevs) queryClient.setQueryData(['pm_schedule_revisions'], entry.preRevs);
      for (const [qKey, qData] of entry.preHistEntries) {
        queryClient.setQueryData(qKey, qData);
      }

      try {
        await undoRescheduleMutation.mutateAsync(entry.undoSnapshot);
        useShiftSessionStore
          .getState()
          .showRealtimeToast(
            `Perubahan jadwal ${entry.label} berhasil diurungkan.`,
            'info',
            3000
          );
      } catch (undoErr: unknown) {
        useShiftSessionStore
          .getState()
          .showRealtimeToast(
            undoErr instanceof Error
              ? undoErr.message
              : 'Gagal mengurungkan pergeseran jadwal PM.',
            'danger',
            4500
          );
      }
    },
    [queryClient, undoRescheduleMutation]
  );

  // Shortcut Keyboard Ringan: Alt + Panah Kiri/Kanan (Ganti Bulan) & Ctrl + Z (Undo Drag Terakhir)
  useEffect(() => {
    const hasBlockingModal = Boolean(
      pendingDropRequest ||
        cellDetail ||
        pendingCellPrompt ||
        checklistDrawerTarget ||
        cardAssetId ||
        editPlanAsset ||
        exportModalOpen ||
        printRequest ||
        qrA4Request ||
        qrMonitorModalOpen ||
        reportHistory ||
        editTargetHistory ||
        deleteTargetHistory
    );
    if (hasBlockingModal) return;

    const handleGlobalShortcut = (e: KeyboardEvent) => {
      // Hanya aktif saat halaman Jadwal Bulanan PM benar-benar terlihat (aman untuk Keep-Alive tab & sub-menu lain)
      const rootEl = scheduleRootRef.current;
      if (!rootEl) return;
      const rootRect = rootEl.getBoundingClientRect();
      if (rootRect.width === 0 || rootRect.height === 0) return;
      if (window.getComputedStyle(rootEl).visibility === 'hidden') return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase() || '';
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }

      // Alt + Panah Kiri / Kanan -> Mundur / Maju Bulan
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          handleStepMonth(-1);
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          handleStepMonth(1);
          return;
        }
      }

      // Ctrl + Z / Cmd + Z -> Undo aksi drag & drop terakhir (Khusus Super Admin)
      if (
        isSuperAdmin &&
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'z'
      ) {
        const entry = lastUndoEntryRef.current;
        if (entry && !entry.consumed) {
          e.preventDefault();
          void executeUndoEntry(entry);
        }
      }
    };

    window.addEventListener('keydown', handleGlobalShortcut);
    return () => window.removeEventListener('keydown', handleGlobalShortcut);
  }, [
    isSuperAdmin,
    handleStepMonth,
    executeUndoEntry,
    pendingDropRequest,
    cellDetail,
    pendingCellPrompt,
    checklistDrawerTarget,
    cardAssetId,
    editPlanAsset,
    exportModalOpen,
    printRequest,
    qrA4Request,
    qrMonitorModalOpen,
    reportHistory,
    editTargetHistory,
    deleteTargetHistory,
  ]);

  // Eksekusi geser jadwal + Optimistic UI + Toast Undo 5 detik + Simpan untuk Ctrl+Z
  const handleConfirmDropChoice = useCallback(
    async (choice: PmCellDropChoice) => {
      if (!pendingDropRequest || !isSuperAdmin) return;
      const req = pendingDropRequest;
      setPendingDropRequest(null);

      // Simpan snapshot cache sebelum mutasi untuk Undo 0ms instan
      const prePlans = queryClient.getQueryData<PmPlanRecord[]>(['pm_plans']);
      const preRevs = queryClient.getQueryData<PmScheduleRevision[]>(['pm_schedule_revisions']);
      const preHistEntries = queryClient.getQueriesData<PmHistoryRecord[]>({
        queryKey: ['pm_histories'],
      });

      const selectedPlan = choice.selectedPlanRow;
      const actorPreview = currentUser?.full_name || currentUser?.username || 'Super Admin';

      try {
        const res = await rescheduleCellMutation.mutateAsync({
          action: choice.action,
          plan_scope: choice.planScope,
          asset_id: req.assetId,
          asset_name: req.assetName,
          lokasi: req.lokasi,
          source_date: req.sourceIso,
          target_date: req.targetIso,
          plan_id: selectedPlan?.planRecordId ?? null,
          frekuensi: selectedPlan?.frekuensi ?? 'Bulanan',
          window_start: selectedPlan?.windowStartIso ?? req.sourceIso,
          window_end: selectedPlan?.windowEndIso ?? req.sourceIso,
          auto_date: selectedPlan ? dnToIso(selectedPlan.autoDateDn) : req.sourceIso,
          new_hari_pelaksanaan: choice.newHariPelaksanaan,
          new_mulai_plan: choice.newMulaiPlan,
          has_new_mulai_plan: choice.hasMulaiPlanChange,
          history_ids: choice.historyIds,
          actor_name_preview: actorPreview,
          active_year: selectedYear,
        });

        const scopeDesc =
          choice.action === 'plan_series'
            ? `Seri ${selectedPlan?.frekuensi || ''} → ${choice.newHariPelaksanaan || ''}`
            : choice.action === 'done_only'
              ? `Tanggal Done (D) → ${formatShortDateId(req.targetIso)}`
              : choice.action === 'both_pd'
                ? `Plan & Done (PD) → ${formatShortDateId(req.targetIso)}`
                : `Plan (P) → ${formatShortDateId(req.targetIso)}`;

        const undoEntry: LastDragUndoEntry = {
          label: req.assetName,
          undoSnapshot: res.undo_snapshot,
          prePlans,
          preRevs,
          preHistEntries,
          consumed: false,
        };
        lastUndoEntryRef.current = undoEntry;

        useShiftSessionStore.getState().showRealtimeToast(
          `${req.assetName}: ${scopeDesc} (${formatShortDateId(req.sourceIso)} → ${formatShortDateId(req.targetIso)})`,
          'success',
          5000,
          {
            showProgress: true,
            action: {
              label: 'Urungkan / Undo',
              onClick: () => void executeUndoEntry(undoEntry),
            },
          }
        );
      } catch (err: unknown) {
        useShiftSessionStore
          .getState()
          .showRealtimeToast(
            err instanceof Error ? err.message : 'Gagal memindahkan jadwal PM.',
            'danger',
            4500
          );
      }
    },
    [
      pendingDropRequest,
      isSuperAdmin,
      queryClient,
      currentUser,
      rescheduleCellMutation,
      executeUndoEntry,
      selectedYear,
    ]
  );

  const handleDateCellClick = useCallback(
    (row: PmMatrixMachineRow, cell: PmGridCell) => {
      if (suppressNextCellClickRef.current) {
        suppressNextCellClickRef.current = false;
        return;
      }
      if (reorderMode) return;
      setCellTooltip(null);
      const code = cell.code;

      // Untuk sel P atau ! pada user operasional: 1-Click langsung buka Drawer Eksekusi Checklist
      // (atau tawarkan lanjutkan draft bila mesin punya draft lokal tersimpan / multi-frekuensi)
      if (canOperate && (code === 'P' || code === '!')) {
        const unfinishedPlans = cell.planRows.filter((p) => !p.isDone);
        const candidates = unfinishedPlans.length > 0 ? unfinishedPlans : cell.planRows;
        const machineDrafts = draftsByMachineId.get(row.asset.id) || [];
        const serverDraft = serverDraftByCellMap.get(`${row.asset.id}|${cell.iso}`);

        if (machineDrafts.length > 0 || candidates.length > 1) {
          setPendingCellPrompt({
            row,
            cell,
            unfinishedPlans: candidates,
            machineDrafts,
          });
          return;
        }

        const primaryPlan = candidates[0];
        launchChecklistDrawer({
          machineId: row.asset.id,
          machineName: row.asset.asset_name,
          assetCode: row.asset.asset_code,
          lokasi: row.asset.lokasi,
          planId: primaryPlan?.planRecordId ?? null,
          targetDate: cell.iso,
          frekuensi: primaryPlan?.frekuensi ?? ('Bulanan' as PmFrequency),
          serverDraftId: serverDraft?.id,
        });
        return;
      }

      // Untuk sel selesai (D / PD) atau role read-only: buka Detail Tanggal & Realisasi
      setCellDetail({ row, cell });
    },
    [reorderMode, canOperate, draftsByMachineId, serverDraftByCellMap, launchChecklistDrawer]
  );

  // ============================================================================
  // Reorder Mode Handlers (Admin & Super Admin Only)
  // ============================================================================

  const handleEnterReorderMode = useCallback(() => {
    if (!canManage) return;
    setDragModeEnabled(false);
    const sortedIds = sortAssetsForPm(categoryAssets).map((a) => a.id);
    setDraftOrderIds(sortedIds);
    setSelectedRowIds({});
    setReorderDirty(false);
    setSearchQuery('');
    setQuickFilter('all');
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
      if (
        !window.confirm(
          'Perubahan urutan pada kategori ini belum disimpan. Pindah tab dan buang perubahan?'
        )
      ) {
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
        return [
          ...remaining.slice(0, insertAt),
          ...moving,
          ...remaining.slice(insertAt),
        ];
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

  const getCellBadgeClass = (code: PmGridCell['code']) => {
    switch (code) {
      case 'P':
        return 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-400/50 hover:border-sky-500';
      case 'D':
        return 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-400/45';
      case 'PD':
        return 'bg-emerald-600 text-white border border-emerald-400/70 shadow-xs';
      case '!':
        return 'bg-rose-500/20 dark:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-400/60 hover:border-rose-500';
      default:
        return '';
    }
  };

  const mesinTabs = categoryTabs.filter((t) => t.group === 'Mesin');
  const facTabs = categoryTabs.filter((t) => t.group === 'Fac & Util');
  const isLoading = loadingAssets || (loadingYearHistories && mergedHistories.length === 0);

  const progressColorClasses =
    monthlyProgressStats.tone === 'high'
      ? {
          bar: 'bg-emerald-500',
          text: 'text-emerald-700 dark:text-emerald-400',
          pill: 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-500/35 text-emerald-800 dark:text-emerald-300',
        }
      : monthlyProgressStats.tone === 'mid'
        ? {
            bar: 'bg-amber-500',
            text: 'text-amber-700 dark:text-amber-300',
            pill: 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/35 text-amber-800 dark:text-amber-300',
          }
        : {
            bar: 'bg-rose-500',
            text: 'text-rose-700 dark:text-rose-400',
            pill: 'bg-rose-50 dark:bg-rose-500/15 border-rose-300 dark:border-rose-500/35 text-rose-800 dark:text-rose-300',
          };

  return (
    <div ref={scheduleRootRef} className="space-y-2">
      {/* 1. Compact Unified Header: Kategori (Mesin / Fac & Util) + Filter Periode + Aksi */}
      <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 px-3 py-2 space-y-2 shadow-[var(--shadow-luxury-card)]">
        {/* Baris 1: Tab Pemisah Kategori & Gedung */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 mr-0.5">
              Mesin:
            </span>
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
                      active
                        ? 'bg-amber-100/80 dark:bg-[#f59e0b]/20 text-amber-800 dark:text-amber-300'
                        : 'bg-slate-50 dark:bg-[#0b1220] text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-white/[0.08]" />

          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 mr-0.5">
              Fac &amp; Util:
            </span>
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
                      active
                        ? 'bg-amber-100/80 dark:bg-[#f59e0b]/20 text-amber-800 dark:text-amber-300'
                        : 'bg-slate-50 dark:bg-[#0b1220] text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Baris 2: Stepper Bulan & Tahun (◀ ▶), Bulan Ini, Ke Hari Ini, Acuan, Mode, Search Instan & Aksi Kanan */}
        <div className="pt-1.5 border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Stepper Cepat Bulan: [ ◀ ] [ Desember ▾ ] [ ▶ ] */}
            <div
              role="group"
              aria-label="Navigasi Cepat Bulan"
              className="inline-flex items-center rounded-lg bg-slate-100/90 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/70 p-0.5 gap-0.5 shrink-0"
            >
              <button
                type="button"
                disabled={!canStepMonthPrev}
                onClick={() => handleStepMonth(-1)}
                title="Bulan sebelumnya (otomatis mundur tahun jika di Januari)"
                aria-label="Bulan sebelumnya"
                className="w-6 h-6 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1e293b] hover:text-amber-700 dark:hover:text-amber-300 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <span aria-hidden="true" className="text-[10px] leading-none">
                  ◀
                </span>
              </button>
              <SearchableSelect
                aria-label="Bulan"
                title="Pilih Bulan"
                value={selectedMonth}
                onChange={(val) => changePeriodPreservingScroll(selectedYear, Number(val))}
                className="luxury-input px-2 py-0.5 rounded-md text-[11px] font-medium border-0 bg-white dark:bg-[#152033]"
              >
                {MONTH_NAMES_ID.map((name, idx) => (
                  <option key={name} value={idx + 1}>
                    {name}
                  </option>
                ))}
              </SearchableSelect>
              <button
                type="button"
                disabled={!canStepMonthNext}
                onClick={() => handleStepMonth(1)}
                title="Bulan berikutnya (otomatis maju tahun jika di Desember)"
                aria-label="Bulan berikutnya"
                className="w-6 h-6 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1e293b] hover:text-amber-700 dark:hover:text-amber-300 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <span aria-hidden="true" className="text-[10px] leading-none">
                  ▶
                </span>
              </button>
            </div>

            {/* Stepper Cepat Tahun: [ ◀ ] [ 2026 ▾ ] [ ▶ ] */}
            <div
              role="group"
              aria-label="Navigasi Cepat Tahun"
              className="inline-flex items-center rounded-lg bg-slate-100/90 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/70 p-0.5 gap-0.5 shrink-0"
            >
              <button
                type="button"
                disabled={!canStepYearPrev}
                onClick={() => handleStepYear(-1)}
                title="Tahun sebelumnya (bulan tetap sama)"
                aria-label="Tahun sebelumnya"
                className="w-6 h-6 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1e293b] hover:text-amber-700 dark:hover:text-amber-300 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <span aria-hidden="true" className="text-[10px] leading-none">
                  ◀
                </span>
              </button>
              <SearchableSelect
                aria-label="Tahun"
                title="Pilih Tahun"
                value={selectedYear}
                onChange={(val) => changePeriodPreservingScroll(Number(val), selectedMonth)}
                className="luxury-input px-2 py-0.5 rounded-md text-[11px] font-medium tabular-nums border-0 bg-white dark:bg-[#152033]"
              >
                {YEARS.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </SearchableSelect>
              <button
                type="button"
                disabled={!canStepYearNext}
                onClick={() => handleStepYear(1)}
                title="Tahun berikutnya (bulan tetap sama)"
                aria-label="Tahun berikutnya"
                className="w-6 h-6 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1e293b] hover:text-amber-700 dark:hover:text-amber-300 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <span aria-hidden="true" className="text-[10px] leading-none">
                  ▶
                </span>
              </button>
            </div>

            {/* Tombol Pintas "Bulan Ini" (1-Klik kembali ke bulan & tahun WIB berjalan) */}
            <button
              type="button"
              onClick={handleJumpToCurrentMonth}
              disabled={isViewingCurrentMonth && customRefDateIso === null}
              title={`Kembali ke bulan & tahun berjalan (${MONTH_NAMES_ID[todayWibYmd.m - 1]} ${todayWibYmd.y} WIB)`}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors shrink-0 ${
                !isViewingCurrentMonth || customRefDateIso !== null
                  ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-400/70 dark:border-sky-500/45 text-sky-800 dark:text-sky-300 hover:border-sky-500 cursor-pointer'
                  : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-slate-400 dark:text-slate-500 cursor-default'
              }`}
            >
              <FlaticonIcon name="calendar" variant={!isViewingCurrentMonth ? 'sr' : 'rr'} size="xs" />
              <span>Bulan Ini</span>
            </button>

            <button
              type="button"
              onClick={handleJumpToToday}
              title={`Lompat & gulir ke kolom tanggal hari ini (${formatShortDateId(todayWibIso)} WIB)`}
              className="luxury-tactile inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-amber-50 dark:bg-amber-500/15 border border-amber-400/60 dark:border-amber-500/40 text-amber-800 dark:text-amber-300 hover:border-amber-500 cursor-pointer shrink-0"
            >
              <FlaticonIcon name="calendar-day" variant="sr" size="xs" />
              <span>Ke Hari Ini</span>
            </button>

            <div className="inline-flex items-center gap-1.5 shrink-0">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Acuan:
              </span>
              <input
                type="date"
                aria-label="Tanggal Acuan"
                title="Tanggal Acuan Perhitungan Overdue"
                value={refDateIso}
                onChange={(e) => {
                  if (e.target.value) setCustomRefDateIso(e.target.value);
                }}
                className="luxury-input px-2 py-1 rounded-lg text-[11px] tabular-nums shrink-0"
              />
            </div>

            <SearchableSelect
              aria-label="Mode Tampilan"
              title="Mode Tampilan"
              value={displayMode}
              onChange={(val) => setDisplayMode(val as PmDisplayMode)}
              className="luxury-input px-2 py-1 rounded-lg text-[11px]"
            >
              <option value="lengkap">Lengkap (P / D / PD / !)</option>
              <option value="rencana">Rencana (P saja)</option>
            </SearchableSelect>

            {!reorderMode && (
              <InstantSearchInput
                value={searchQuery}
                onChange={(val) => {
                  setSearchQuery(val);
                  setCurrentPage(1);
                }}
                placeholder="Cari mesin, RMXX, area..."
                className="w-36 sm:w-48"
              />
            )}
          </div>

          {/* Tombol Aksi Kanan (Mode Geser Super Admin + Atur Urutan + Unduh / Cetak) */}
          <div className="print:hidden no-print flex flex-wrap items-center gap-1.5">
            {isSuperAdmin && !reorderMode && (
              <button
                type="button"
                role="switch"
                aria-checked={dragModeEnabled}
                disabled={isSidebarFocusHidden}
                onClick={() => setDragModeEnabled((v) => !v)}
                title={
                  isSidebarFocusHidden
                    ? 'Mode Geser terkunci saat Mode Fokus aktif — klik "Menu PM" untuk membuka'
                    : dragModeEnabled
                      ? 'Mode Geser AKTIF: seret ikon P/D/PD pada baris mesin yang sama untuk memindahkan tanggal. Klik lagi untuk menonaktifkan.'
                      : 'Aktifkan Mode Geser (Khusus Super Admin) agar ikon P/D/PD dapat digeser tanpa risiko salah geser saat klik normal'
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-semibold border transition-colors shrink-0 ${
                  isSidebarFocusHidden
                    ? 'bg-slate-100 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                    : dragModeEnabled
                      ? 'bg-amber-500/20 dark:bg-amber-500/25 border-amber-500 text-amber-900 dark:text-amber-200 shadow-2xs cursor-pointer'
                      : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-300 hover:border-amber-400/70 hover:text-[#0f172a] dark:hover:text-white cursor-pointer'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full ${
                    dragModeEnabled && !isSidebarFocusHidden
                      ? 'bg-amber-500'
                      : 'bg-slate-400 dark:bg-slate-500'
                  }`}
                />
                <span>
                  Mode Geser:{' '}
                  <strong>{dragModeEnabled && !isSidebarFocusHidden ? 'ON' : 'OFF'}</strong>
                </span>
              </button>
            )}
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
              className="luxury-tactile inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-[11px] font-semibold bg-[#f59e0b] hover:bg-[#d97706] dark:hover:bg-[#fbbf24] text-[#0B0D12] border border-[#F3DC99]/40 shadow-xs transition-colors cursor-pointer"
            >
              <FlaticonIcon name="download" variant="sr" size="xs" />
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

            {selectedCount > 0 && nonSelectedTargetRows.length > 0 && (
              <>
                <div className="h-4 w-px bg-slate-200 dark:bg-slate-700/60 mx-1 hidden sm:block" />
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[#475569] dark:text-slate-400">Pindah grup ke:</span>
                  <SearchableSelect
                    value={movePositionMode}
                    onChange={(val) => setMovePositionMode(val as 'before' | 'after')}
                    className="luxury-input px-2 py-1 rounded-lg text-xs"
                  >
                    <option value="before">Di atas</option>
                    <option value="after">Di bawah</option>
                  </SearchableSelect>
                  <SearchableSelect
                    value={effectiveMoveTargetId}
                    onChange={(val) => setMoveTargetAssetId(val)}
                    className="luxury-input px-2 py-1 rounded-lg text-xs max-w-[220px]"
                  >
                    <option value="">-- Pilih baris target --</option>
                    {nonSelectedTargetRows.map((item) => (
                      <option key={item.id} value={item.id}>
                        #{item.idx} · {item.asset.asset_name}
                      </option>
                    ))}
                  </SearchableSelect>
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

      {/* 4. Kontainer Grid Tabel Jadwal Bulanan (Minimalis, Skala Independen & 1-Click Action) */}
      <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 overflow-hidden shadow-[var(--shadow-luxury-card)]">
        {/* Header Baris 1: Judul, Progress Bar Visual Dinamis, Skala Tabel (- / Preset / +), Baris & Toggle Fokus */}
        <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2">
          {/* Kiri: Judul + Progress Bar Visual Bulan Aktif */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0">
            <div className="flex items-center gap-1.5">
              <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Master Schedule PM · {activeCategoryTab?.label || activeTabId}
              </h3>
              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                {fullMatrix.monthLabel}
              </span>
            </div>

            {!isPlanOnly && monthlyProgressStats.plannedTargets > 0 && (
              <div
                title={`${monthlyProgressStats.completedTargets} dari ${monthlyProgressStats.plannedTargets} jadwal PM selesai (${monthlyProgressStats.completedMachines}/${monthlyProgressStats.scheduledMachines} mesin tuntas semua frekuensi)`}
                className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-[#0b1220]/90 border border-slate-200 dark:border-slate-700/70"
              >
                <div className="w-20 sm:w-28 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700/80 overflow-hidden">
                  <div
                    style={{ width: `${monthlyProgressStats.pct}%` }}
                    className={`h-full rounded-full transition-[width] duration-200 ${progressColorClasses.bar}`}
                  />
                </div>
                <span
                  className={`text-[11px] font-semibold tabular-nums leading-none ${progressColorClasses.text}`}
                >
                  {monthlyProgressStats.pct}%
                </span>
                <span className="text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums leading-none">
                  ({monthlyProgressStats.completedTargets}/{monthlyProgressStats.plannedTargets} selesai)
                </span>
              </div>
            )}
          </div>

          {/* Kanan: Kontrol Skala Independen (- / Padat / Normal / Lega / +) + Pagination Size + Fokus Sidebar */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {/* Kontrol Skala / Zoom Independen */}
            <div
              role="group"
              aria-label="Skala Tampilan Tabel"
              className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/70 p-0.5 gap-0.5"
            >
              <button
                type="button"
                disabled={!canZoomOut}
                onClick={() => handleStepZoom(-1)}
                title="Perkecil skala tabel"
                aria-label="Perkecil skala tabel"
                className="w-6 h-6 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1e293b] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              >
                <FlaticonIcon name="minus-small" size="sm" />
              </button>

              <button
                type="button"
                onClick={() => setScaleMode('fit')}
                title="Mode Padat / Fit 1 Bulan: seluruh tanggal 1–31 muat dalam satu layar"
                className={`px-2 h-6 rounded-md text-[10.5px] font-medium cursor-pointer transition-colors ${
                  scaleMode === 'fit'
                    ? 'bg-white dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 font-semibold shadow-2xs border border-amber-300/70 dark:border-amber-500/40'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                Padat
              </button>

              <button
                type="button"
                onClick={() => setScaleMode(100)}
                title="Mode Normal (100%): ukuran standar seimbang (~20–22 tanggal terlihat)"
                className={`px-2 h-6 rounded-md text-[10.5px] font-medium cursor-pointer transition-colors ${
                  scaleMode === 100
                    ? 'bg-white dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 font-semibold shadow-2xs border border-amber-300/70 dark:border-amber-500/40'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                Normal
              </button>

              <button
                type="button"
                onClick={() => setScaleMode(140)}
                title="Mode Lega / Fokus (140%): sel & tombol besar (~14–15 tanggal terlihat)"
                className={`px-2 h-6 rounded-md text-[10.5px] font-medium cursor-pointer transition-colors ${
                  scaleMode === 140
                    ? 'bg-white dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 font-semibold shadow-2xs border border-amber-300/70 dark:border-amber-500/40'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                Lega
              </button>

              {scaleMode !== 'fit' && scaleMode !== 100 && scaleMode !== 140 && (
                <span className="px-1.5 text-[10px] font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                  {scaleMode}%
                </span>
              )}

              <button
                type="button"
                disabled={!canZoomIn}
                onClick={() => handleStepZoom(1)}
                title="Perbesar skala tabel"
                aria-label="Perbesar skala tabel"
                className="w-6 h-6 rounded-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1e293b] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              >
                <FlaticonIcon name="plus-small" size="sm" />
              </button>
            </div>

            {/* Opsional Kolom Rekap Kanan (Default Disembunyikan) */}
            <button
              type="button"
              onClick={() => setShowSummaryCols((v) => !v)}
              title={
                showSummaryCols
                  ? 'Sembunyikan kolom Renc. & Done di kanan agar ruang tanggal lebih luas'
                  : 'Tampilkan kolom rekap Renc. & Done di sisi kanan tabel'
              }
              className={`px-2 h-7 rounded-lg text-[10.5px] font-medium border cursor-pointer inline-flex items-center gap-1 transition-colors ${
                showSummaryCols
                  ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-400/60 dark:border-amber-500/40 text-amber-800 dark:text-amber-300'
                  : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/70 text-slate-600 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
              }`}
            >
              <span>Rekap</span>
            </button>

            {/* Jumlah Baris */}
            <div className="inline-flex items-center gap-1">
              <span className="text-[10px] text-[#475569] dark:text-slate-400 hidden sm:inline">
                Baris:
              </span>
              <SearchableSelect
                value={reorderMode ? 'all' : pageSizeOpt}
                disabled={reorderMode}
                onChange={(val) => {
                  setPageSizeOpt(val as PageSizeOption);
                  setCurrentPage(1);
                }}
                className="luxury-input px-2 py-0.5 rounded-lg text-[11px]"
              >
                <option value="15">15</option>
                <option value="25">25</option>
                <option value="50">50</option>
                <option value="all">Semua</option>
              </SearchableSelect>
            </div>

            {/* Tombol Fokus / Ciutkan Sidebar Menu PM */}
            {onToggleSidebarFocus && (
              <button
                type="button"
                onClick={onToggleSidebarFocus}
                title={
                  isSidebarFocusHidden
                    ? 'Tampilkan kembali menu sidebar Preventive (PM) di kiri'
                    : 'Sembunyikan sementara sidebar menu kiri agar jadwal tampil Full-Width'
                }
                aria-pressed={isSidebarFocusHidden}
                className={`h-7 px-2 rounded-lg border text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  isSidebarFocusHidden
                    ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-400/70 dark:border-amber-500/45 text-amber-800 dark:text-amber-300 font-semibold'
                    : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/70 text-slate-600 dark:text-slate-300 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                <FlaticonIcon
                  name={isSidebarFocusHidden ? 'sidebar' : 'expand'}
                  variant={isSidebarFocusHidden ? 'sr' : 'rr'}
                  size="xs"
                />
                <span>{isSidebarFocusHidden ? 'Menu PM' : 'Fokus'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Header Baris 2: Quick Filter Pills & Toggle "Sembunyikan Tanpa Jadwal" */}
        {!reorderMode && (
          <div className="print:hidden no-print px-3 py-1.5 border-b border-slate-200 dark:border-slate-700/60 bg-slate-50/75 dark:bg-[#0f172a]/55 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Pill: Semua */}
              <button
                type="button"
                onClick={() => handleSelectQuickFilter('all')}
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer inline-flex items-center gap-1 transition-colors ${
                  quickFilter === 'all'
                    ? 'bg-slate-800 dark:bg-amber-500/20 text-white dark:text-amber-200 border-slate-800 dark:border-amber-500/45'
                    : 'bg-white dark:bg-[#152033] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700/70 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <span>Semua</span>
                <span className="text-[10px] opacity-80 tabular-nums">
                  {quickFilterCounts.all}
                </span>
              </button>

              {/* Pill: Hanya Pending / Belum Done */}
              <button
                type="button"
                onClick={() => handleSelectQuickFilter('pending')}
                title="Hanya tampilkan mesin yang masih memiliki jadwal P menggantung atau lewat tanggal (sembunyikan sementara mesin yang sudah PD semua)"
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer inline-flex items-center gap-1 transition-colors ${
                  quickFilter === 'pending'
                    ? 'bg-sky-700 dark:bg-sky-500 text-white dark:text-[#0B0D12] border-sky-700 dark:border-sky-400 font-semibold'
                    : quickFilterCounts.pending > 0
                      ? 'bg-sky-50 dark:bg-sky-500/12 text-sky-800 dark:text-sky-300 border-sky-300 dark:border-sky-500/35 hover:border-sky-400'
                      : 'bg-white dark:bg-[#152033] text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700/70 hover:border-slate-300'
                }`}
              >
                <span>Hanya Pending / Belum Done</span>
                <span
                  className={`px-1 rounded-full text-[10px] font-semibold tabular-nums ${
                    quickFilter === 'pending'
                      ? 'bg-white/20 text-white dark:bg-black/15 dark:text-[#0B0D12]'
                      : quickFilterCounts.pending > 0
                        ? 'bg-sky-500/20 text-sky-900 dark:text-sky-200'
                        : 'opacity-70'
                  }`}
                >
                  {quickFilterCounts.pending}
                </span>
              </button>

              {/* Pill: Belum Selesai (!) */}
              <button
                type="button"
                onClick={() => handleSelectQuickFilter('overdue')}
                title="Tampilkan mesin yang memiliki jadwal terlewat / belum selesai (!)"
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer inline-flex items-center gap-1 transition-colors ${
                  quickFilter === 'overdue'
                    ? 'bg-rose-600 text-white border-rose-600'
                    : quickFilterCounts.overdue > 0
                      ? 'bg-rose-50 dark:bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-500/35 hover:border-rose-400'
                      : 'bg-white dark:bg-[#152033] text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700/70 hover:border-slate-300'
                }`}
              >
                <span>Belum Selesai (!)</span>
                <span
                  className={`px-1 rounded-full text-[10px] font-semibold tabular-nums ${
                    quickFilter === 'overdue'
                      ? 'bg-white/20 text-white'
                      : quickFilterCounts.overdue > 0
                        ? 'bg-rose-500/20 text-rose-800 dark:text-rose-200'
                        : 'opacity-70'
                  }`}
                >
                  {quickFilterCounts.overdue}
                </span>
              </button>

              {/* Pill: Hari Ini */}
              <button
                type="button"
                onClick={() => handleSelectQuickFilter('today')}
                title={`Tampilkan mesin yang memiliki jadwal PM pada Hari Ini (${formatShortDateId(todayWibIso)} WIB)`}
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer inline-flex items-center gap-1 transition-colors ${
                  quickFilter === 'today'
                    ? 'bg-amber-600 dark:bg-amber-500 text-white dark:text-[#0B0D12] border-amber-600 dark:border-amber-400 font-semibold'
                    : 'bg-white dark:bg-[#152033] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700/70 hover:border-amber-400/60'
                }`}
              >
                <span>Hari Ini</span>
                {todayWibDayInMonth !== null && (
                  <span className="text-[10px] opacity-85 tabular-nums">
                    {quickFilterCounts.today}
                  </span>
                )}
              </button>

              {/* Pill: Minggu Ini */}
              <button
                type="button"
                onClick={() => handleSelectQuickFilter('this_week')}
                title="Tampilkan mesin yang memiliki jadwal PM pada minggu berjalan (Senin–Minggu WIB)"
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer inline-flex items-center gap-1 transition-colors ${
                  quickFilter === 'this_week'
                    ? 'bg-sky-600 dark:bg-sky-500 text-white dark:text-[#0B0D12] border-sky-600 dark:border-sky-400 font-semibold'
                    : 'bg-white dark:bg-[#152033] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700/70 hover:border-sky-400/60'
                }`}
              >
                <span>Minggu Ini</span>
                {thisWeekDaysInMonth.length > 0 && (
                  <span className="text-[10px] opacity-85 tabular-nums">
                    {quickFilterCounts.thisWeek}
                  </span>
                )}
              </button>
            </div>

            {/* Toggle: Sembunyikan Tanpa Jadwal + Info */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                role="switch"
                aria-checked={hideUnscheduled}
                onClick={() => {
                  setHideUnscheduled((v) => !v);
                  setCurrentPage(1);
                }}
                title="Sembunyikan baris mesin yang tidak memiliki jadwal maupun realisasi PM pada bulan aktif"
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer transition-colors ${
                  hideUnscheduled
                    ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-400/70 dark:border-amber-500/45 text-amber-800 dark:text-amber-300'
                    : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/70 text-slate-600 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                <FlaticonIcon
                  name={hideUnscheduled ? 'eye-crossed' : 'eye'}
                  variant={hideUnscheduled ? 'sr' : 'rr'}
                  size="xs"
                />
                <span>Sembunyikan Tanpa Jadwal</span>
                {quickFilterCounts.unscheduled > 0 && (
                  <span className="text-[10px] opacity-75 tabular-nums">
                    ({quickFilterCounts.unscheduled})
                  </span>
                )}
              </button>

              <span className="text-[10px] text-slate-500 dark:text-slate-400 hidden xl:inline">
                Shift + Scroll geser horizontal
              </span>
            </div>
          </div>
        )}

        {/* Table Scroll Container */}
        {isLoading ? (
          <div className="p-4">
            <SkeletonTableRows rows={8} />
          </div>
        ) : (
          <div
            ref={setTableScrollEl}
            style={tableCssVars}
            className={`pm-schedule-scroller max-h-[calc(100vh-230px)] min-h-[400px] overflow-auto relative lenis-scroller bg-slate-50/40 dark:bg-[#0b1220]/40 ${
              isScrolledX ? 'pm-scrolled-x' : ''
            } ${isScrolledY ? 'pm-scrolled-y' : ''}`}
          >
            <table
              ref={tableRef}
              style={{
                width: `${scaleGeometry.totalWidth}px`,
                fontSize: 'var(--table-font-size)',
              }}
              className="pm-schedule-matrix table-fixed border-collapse"
            >
              <colgroup>
                <col style={{ width: 'var(--no-col-w)' }} />
                <col style={{ width: 'var(--name-col-w)' }} />
                {fullMatrix.days.map((d) => (
                  <col key={d.day} style={{ width: 'var(--date-col-w)' }} />
                ))}
                {showSummaryCols && <col style={{ width: 'var(--sum-col-w)' }} />}
                {showSummaryCols && !isPlanOnly && (
                  <col style={{ width: 'var(--sum-col-w)' }} />
                )}
              </colgroup>

              <thead className="pm-sticky-thead sticky top-0 z-30">
                <tr className="bg-slate-100 dark:bg-[#1e293b] text-[#475569] dark:text-slate-400">
                  {/* Sticky Left Col 1: No */}
                  <th
                    style={{ left: 0 }}
                    className="sticky z-40 bg-slate-100 dark:bg-[#1e293b] border-b border-r border-slate-200 dark:border-slate-700/70 px-1 py-1.5 text-center font-semibold text-[11px]"
                  >
                    {reorderMode ? 'Urut' : 'No'}
                  </th>

                  {/* Sticky Left Col 2: Nama Mesin */}
                  <th
                    style={{ left: 'var(--no-col-w)' }}
                    className="pm-sticky-edge sticky z-40 bg-slate-100 dark:bg-[#1e293b] border-b border-r border-slate-300/80 dark:border-slate-600/80 px-2 py-1.5 text-left font-semibold text-[11px] truncate"
                  >
                    Nama Mesin ({filteredRows.length})
                  </th>

                  {/* Dynamic Date Columns 1..28/29/30/31 */}
                  {fullMatrix.days.map((d) => {
                    const isTodayWib = d.iso === todayWibIso;
                    const isCustomRef = d.isRefDate && !isTodayWib;

                    return (
                      <th
                        key={d.day}
                        data-day={d.day}
                        title={`${d.dayName}, ${formatShortDateId(d.iso)}${
                          isTodayWib ? ' · HARI INI (WIB)' : ''
                        }${isCustomRef ? ' · Tanggal Acuan' : ''}`}
                        className={`border-b border-r px-0 py-1 text-center tabular-nums select-none relative transition-colors ${
                          isTodayWib
                            ? 'bg-amber-100 dark:bg-[#312615] text-amber-950 dark:text-amber-200 border-b-amber-500 border-x border-x-amber-500/80'
                            : isCustomRef
                              ? 'bg-sky-100 dark:bg-[#13293d] text-sky-800 dark:text-sky-300 border-b-sky-500 border-x border-x-sky-500/70'
                              : d.isWeekend
                                ? 'bg-slate-200/85 dark:bg-[#171d2b] text-rose-700 dark:text-rose-400 border-slate-200 dark:border-slate-700/60'
                                : 'bg-slate-100 dark:bg-[#1e293b] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700/60'
                        }`}
                      >
                        {isTodayWib && (
                          <span
                            aria-hidden="true"
                            className="absolute top-0 inset-x-0 h-[2.5px] bg-amber-500"
                          />
                        )}
                        <div className="text-[10px] font-semibold leading-none">{d.day}</div>
                        <div
                          className={`text-[9px] leading-none mt-0.5 ${
                            isTodayWib
                              ? 'text-amber-800 dark:text-amber-300 font-bold'
                              : isCustomRef
                                ? 'text-sky-700 dark:text-sky-300 font-semibold'
                                : d.isWeekend
                                  ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                  : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {d.initial}
                        </div>
                      </th>
                    );
                  })}

                  {/* Optional Summary Columns Right */}
                  {showSummaryCols && (
                    <th className="border-b border-r border-slate-200 dark:border-slate-700/60 bg-slate-100 dark:bg-[#1e293b] px-1 py-1.5 text-center font-semibold text-[10.5px] text-amber-700 dark:text-amber-300 truncate">
                      Renc
                    </th>
                  )}
                  {showSummaryCols && !isPlanOnly && (
                    <th className="border-b border-r border-slate-200 dark:border-slate-700/60 bg-slate-100 dark:bg-[#1e293b] px-1 py-1.5 text-center font-semibold text-[10.5px] text-emerald-700 dark:text-emerald-300 truncate">
                      Done
                    </th>
                  )}
                </tr>
              </thead>

              <tbody
                onMouseOver={handleTbodyMouseOver}
                onMouseLeave={handleTbodyMouseLeave}
                className="divide-y divide-slate-200/85 dark:divide-slate-700/55 bg-white dark:bg-[#152033]"
              >
                {visibleRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={2 + fullMatrix.daysInMonth + summaryColCount}
                      className="p-10 text-center"
                    >
                      <p className="text-sm font-medium text-[#0f172a] dark:text-[#f8fafc]">
                        {searchQuery.trim()
                          ? `Tidak ditemukan mesin yang cocok dengan "${searchQuery}"`
                          : quickFilter !== 'all' || hideUnscheduled
                            ? 'Tidak ada mesin yang sesuai dengan filter cepat yang dipilih'
                            : 'Belum ada mesin pada kategori ini'}
                      </p>
                      {(quickFilter !== 'all' || hideUnscheduled || searchQuery.trim()) && (
                        <button
                          type="button"
                          onClick={() => {
                            setQuickFilter('all');
                            setHideUnscheduled(false);
                            setSearchQuery('');
                          }}
                          className="mt-2 px-3 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-400/60 text-xs font-medium text-amber-800 dark:text-amber-300 cursor-pointer"
                        >
                          Reset Filter
                        </button>
                      )}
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

                    const showFullDoneHighlight = !isPlanOnly && row.allTargetsDone;
                    const machineDrafts = draftsByMachineId.get(row.asset.id);
                    const hasMachineDraft = Boolean(machineDrafts && machineDrafts.length > 0);

                    // Solid opaque backgrounds for sticky columns (including row hover crosshair!)
                    const stickyNoBg = isChecked
                      ? 'bg-amber-50 dark:bg-[#232018]'
                      : 'bg-white dark:bg-[#152033] group-hover:bg-amber-50/95 dark:group-hover:bg-[#1e293b]';

                    const stickyNameBg = isChecked
                      ? 'bg-amber-50 dark:bg-[#232018]'
                      : showFullDoneHighlight
                        ? 'bg-emerald-50 dark:bg-[#0e241c] group-hover:bg-emerald-100 dark:group-hover:bg-[#133126]'
                        : 'bg-white dark:bg-[#152033] group-hover:bg-amber-50/95 dark:group-hover:bg-[#1e293b]';

                    const freqTooltip =
                      row.frequencyProgress.length > 0
                        ? row.frequencyProgress
                            .map((fp) => `${fp.frekuensi}: ${fp.done}/${fp.planned}`)
                            .join(' | ')
                        : row.hasActivePlan
                          ? `Plan aktif (${row.activeFrequencies.join(', ')}) — tidak jatuh pada bulan ini`
                          : 'Belum ada plan PM';

                    const fullNameTooltip = [
                      row.asset.asset_name,
                      row.asset.asset_code ? `(${row.asset.asset_code})` : '',
                      row.roomDisplay ? `Ruang: ${row.roomDisplay}` : '',
                      freqTooltip,
                      hasMachineDraft
                        ? `Draft lokal tersimpan (${machineDrafts![0].savedHHMM || 'aktif'})`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ');

                    return (
                      <tr
                        key={row.asset.id}
                        data-row-asset-id={row.asset.id}
                        style={{ height: 'var(--row-h)' }}
                        draggable={reorderMode}
                        onDragStart={(e) => handleDragStartRow(e, row.asset.id)}
                        onDragOver={(e) => handleDragOverRow(e, row.asset.id)}
                        onDrop={(e) => handleDropRow(e, row.asset.id)}
                        onDragEnd={handleDragEndRow}
                        className={`group transition-colors hover:bg-amber-50/55 dark:hover:bg-amber-500/[0.07] ${
                          isDraggingThis ? 'opacity-40' : ''
                        } ${
                          isDropTarget && dropPosition === 'before'
                            ? 'shadow-[inset_0_3px_0_#D4AF37]'
                            : isDropTarget && dropPosition === 'after'
                              ? 'shadow-[inset_0_-3px_0_#D4AF37]'
                              : ''
                        }`}
                      >
                        {/* Sticky Left Col 1: No (36px centered) */}
                        <td
                          style={{ left: 0 }}
                          className={`sticky z-20 border-r border-slate-200 dark:border-slate-700/60 px-1 py-0 text-center tabular-nums select-none ${stickyNoBg}`}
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
                                title="Seret untuk memindah baris"
                                className="inline-flex items-center justify-center w-4 h-4 rounded text-[#475569] dark:text-slate-400 hover:text-amber-900 dark:hover:text-amber-200 cursor-grab active:cursor-grabbing text-xs leading-none tracking-tighter"
                              >
                                ⋮⋮
                              </span>
                              <span className="text-[10.5px] font-semibold text-[#475569] dark:text-slate-400 min-w-[14px] text-right">
                                {rowNo}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                              {rowNo}
                            </span>
                          )}
                        </td>

                        {/* Sticky Left Col 2: Nama Mesin + Rapat Badge Progress di Sebelah Nama */}
                        <td
                          style={{ left: 'var(--no-col-w)' }}
                          className={`pm-sticky-edge sticky z-20 border-r border-slate-300/80 dark:border-slate-600/80 px-2 py-0 overflow-hidden ${stickyNameBg} ${
                            showFullDoneHighlight
                              ? 'shadow-[inset_3px_0_0_#10B981]'
                              : isChecked
                                ? 'shadow-[inset_3px_0_0_#D4AF37]'
                                : ''
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0 max-w-full">
                            <button
                              type="button"
                              onClick={() => setCardAssetId(row.asset.id)}
                              title={fullNameTooltip}
                              style={{ fontSize: 'var(--table-font-size)' }}
                              className={`text-left font-medium text-ellipsis overflow-hidden whitespace-nowrap min-w-0 leading-tight hover:underline cursor-pointer ${
                                showFullDoneHighlight
                                  ? 'text-emerald-900 dark:text-emerald-300 font-semibold'
                                  : 'text-slate-900 dark:text-[#f8fafc] hover:text-amber-800 dark:hover:text-amber-200'
                              }`}
                            >
                              {row.asset.asset_name}
                            </button>

                            {/* Badge progress menyatu rapat tepat di sebelah Nama Mesin */}
                            {!isPlanOnly && row.frequencyProgress.length > 0 && (
                              <span
                                title={freqTooltip}
                                className={`shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-semibold tabular-nums leading-none border ${
                                  row.allTargetsDone
                                    ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-900 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/40'
                                    : row.monthOverdueCount > 0
                                      ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-500/35'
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

                            {/* Indikator kecil bila mesin punya draft lokal tersimpan */}
                            {hasMachineDraft && (
                              <span
                                title={`Ada draft checklist tersimpan (${machineDrafts![0].frekuensi} · ${formatShortDateId(machineDrafts![0].targetDate)})`}
                                className="shrink-0 w-1.5 h-1.5 rounded-full bg-amber-500"
                              />
                            )}
                          </div>
                        </td>

                        {/* Dynamic Date Cells */}
                        {fullMatrix.days.map((d) => {
                          const cell = row.cells[d.day];
                          const code = cell?.code || '';
                          const clickable = Boolean(
                            cell && (cell.planCount > 0 || (!isPlanOnly && cell.doneCount > 0))
                          );
                          const isTodayWib = d.iso === todayWibIso;
                          const isCustomRef = d.isRefDate && !isTodayWib;
                          const hasCellDraft = draftCellKeySet.has(`${row.asset.id}|${d.iso}`);

                          const hasRevisedPlan = Boolean(
                            cell?.planRows.some((pr) => Boolean(pr.revisedFromIso))
                          );

                          const hasSmartTooltip = Boolean(
                            cell &&
                              (code === 'P' || code === 'D' || code === 'PD' || code === '!')
                          );

                          const badgeDraggable = Boolean(
                            canDragBadges &&
                              cell &&
                              (code === 'P' || code === 'D' || code === 'PD' || code === '!')
                          );

                          return (
                            <td
                              key={d.day}
                              data-day={d.day}
                              data-asset-id={row.asset.id}
                              data-iso={d.iso}
                              onClick={() => {
                                if (clickable && cell) {
                                  handleDateCellClick(row, cell);
                                }
                              }}
                              onMouseEnter={
                                hasSmartTooltip && cell && code
                                  ? (e) => {
                                      if (dragCandidateRef.current?.active) return;
                                      const rect = e.currentTarget.getBoundingClientRect();
                                      const planItems = cell.planRows.map((pr) => ({
                                        frekuensi: pr.frekuensi,
                                        status: pr.status,
                                        isManualMoved: Boolean(pr.revisedFromIso),
                                        auditNote: pr.revisedFromIso
                                          ? pr.revisionReason
                                            ? `${pr.revisionReason} (asal ${formatShortDateId(pr.revisedFromIso)})`
                                            : `Digeser dari ${formatShortDateId(pr.revisedFromIso)}`
                                          : pr.planRescheduleNote || undefined,
                                      }));
                                      const entries =
                                        !isPlanOnly && (code === 'D' || code === 'PD')
                                          ? cell.histories.map((h) => ({
                                              shiftLabel: formatHistoryShiftLabel(h),
                                              technicians: formatHistoryTechnicians(h),
                                              isManualMoved: Boolean(
                                                h.edit_reason &&
                                                  /digeser|drag/i.test(h.edit_reason)
                                              ),
                                              auditNote: h.edit_reason || undefined,
                                            }))
                                          : [];
                                      setCellTooltip({
                                        centerX: rect.left + rect.width / 2,
                                        topY: rect.top,
                                        bottomY: rect.bottom,
                                        machineName: row.asset.asset_name,
                                        dateLabel: `${d.dayName}, ${formatShortDateId(d.iso)}`,
                                        code: code as Exclude<PmCellCode, ''>,
                                        planItems,
                                        entries,
                                        canDragHint: badgeDraggable,
                                      });
                                    }
                                  : undefined
                              }
                              onMouseLeave={
                                hasSmartTooltip ? () => setCellTooltip(null) : undefined
                              }
                              className={`border-r p-0 text-center align-middle relative ${
                                isTodayWib
                                  ? 'border-x border-x-amber-500/70 dark:border-x-amber-400/55 bg-amber-50/60 dark:bg-amber-500/[0.09]'
                                  : isCustomRef
                                    ? 'border-x border-x-sky-500/65 bg-sky-50/50 dark:bg-sky-500/[0.06]'
                                    : d.isWeekend
                                      ? 'border-slate-200/85 dark:border-slate-700/55 bg-slate-100/80 dark:bg-slate-800/40'
                                      : 'border-slate-200/85 dark:border-slate-700/55'
                              } ${
                                clickable
                                  ? 'cursor-pointer hover:bg-amber-100/70 dark:hover:bg-amber-400/15'
                                  : ''
                              }`}
                            >
                              {code ? (
                                <span
                                  onPointerDown={
                                    badgeDraggable && cell
                                      ? (e) =>
                                          handleBadgePointerDown(
                                            e,
                                            row,
                                            cell,
                                            code as Exclude<PmCellCode, ''>
                                          )
                                      : undefined
                                  }
                                  style={{
                                    width: 'var(--cell-badge-w)',
                                    height: 'var(--cell-badge-h)',
                                    fontSize: 'var(--cell-badge-fs)',
                                  }}
                                  className={`relative inline-flex items-center justify-center rounded font-semibold leading-none select-none transition-transform active:scale-95 ${getCellBadgeClass(
                                    code
                                  )} ${
                                    badgeDraggable
                                      ? 'cursor-grab active:cursor-grabbing touch-none ring-1 ring-amber-400/75 dark:ring-amber-400/55 hover:ring-2 hover:ring-amber-500'
                                      : ''
                                  }`}
                                >
                                  {code}
                                  {hasRevisedPlan && (
                                    <span
                                      aria-hidden="true"
                                      className="absolute -bottom-0.5 -left-0.5 w-1.5 h-1.5 rounded-full bg-sky-500 ring-1 ring-white dark:ring-[#152033]"
                                    />
                                  )}
                                  {hasCellDraft && (
                                    <span
                                      title="Draft checklist tersimpan pada tanggal ini"
                                      className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-amber-500 ring-2 ring-white dark:ring-[#152033]"
                                    />
                                  )}
                                </span>
                              ) : hasCellDraft ? (
                                <span
                                  title="Draft checklist tersimpan pada tanggal ini"
                                  className="inline-block w-2 h-2 rounded-full bg-amber-500"
                                />
                              ) : null}
                            </td>
                          );
                        })}

                        {/* Optional Summary Columns Right */}
                        {showSummaryCols && (
                          <td className="border-r border-slate-200 dark:border-slate-700/60 px-1 py-0 text-center text-[10.5px] font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                            {row.monthPlanCount > 0 ? row.monthPlanCount : ''}
                          </td>
                        )}
                        {showSummaryCols && !isPlanOnly && (
                          <td className="border-r border-slate-200 dark:border-slate-700/60 px-1 py-0 text-center text-[10.5px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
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
                <tr className="bg-slate-100 dark:bg-[#1e293b] border-t-2 border-slate-200 dark:border-slate-700/70 text-[#0f172a] dark:text-[#f8fafc] font-semibold">
                  <td
                    colSpan={2}
                    style={{ left: 0 }}
                    className="pm-sticky-edge sticky z-40 bg-slate-100 dark:bg-[#1e293b] border-r border-slate-300/80 dark:border-slate-600/80 px-2 py-1 text-left text-[10.5px] text-amber-800 dark:text-amber-300"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate">Total Rencana</span>
                      <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-100/80 dark:bg-amber-500/20 text-[10px] font-bold tabular-nums">
                        {footerTotals.grandPlan}
                      </span>
                    </div>
                  </td>
                  {footerTotals.dailyPlan.map((val, i) => {
                    const dayObj = fullMatrix.days[i];
                    const isTodayWib = dayObj?.iso === todayWibIso;
                    const wl = getWorkloadLevel(val);
                    const wlLabel =
                      wl === 'overload'
                        ? 'Overload (menumpuk)'
                        : wl === 'dense'
                          ? 'Mulai Padat'
                          : wl === 'normal'
                            ? 'Beban Normal'
                            : 'Kosong (longgar)';
                    const wlCellClass =
                      wl === 'overload'
                        ? 'bg-rose-100/95 dark:bg-rose-500/25 text-rose-800 dark:text-rose-200 font-bold'
                        : wl === 'dense'
                          ? 'bg-amber-100/95 dark:bg-amber-500/20 text-amber-900 dark:text-amber-300 font-semibold'
                          : wl === 'normal'
                            ? 'bg-emerald-50/85 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 font-semibold'
                            : dayObj?.isWeekend
                              ? 'bg-slate-200/60 dark:bg-slate-800/45 text-slate-400 dark:text-slate-500'
                              : 'text-slate-400 dark:text-slate-500';
                    const wlBarClass =
                      wl === 'overload'
                        ? 'bg-rose-500'
                        : wl === 'dense'
                          ? 'bg-amber-500'
                          : wl === 'normal'
                            ? 'bg-emerald-500/75'
                            : '';
                    return (
                      <td
                        key={i}
                        data-workload-day={dayObj?.day}
                        title={
                          dayObj
                            ? `${dayObj.dayName}, ${formatShortDateId(dayObj.iso)}: ${val} rencana PM · ${wlLabel} (Rata-rata: ${workloadStats.avgDaily.toFixed(1)}/hari · Padat ≥${workloadStats.denseThreshold}, Overload ≥${workloadStats.overloadThreshold})`
                            : undefined
                        }
                        className={`relative border-r border-slate-200 dark:border-slate-700/60 px-0 py-1 text-center text-[10px] tabular-nums transition-colors ${wlCellClass} ${
                          isTodayWib
                            ? 'border-x border-x-amber-500/80'
                            : ''
                        }`}
                      >
                        {val > 0 ? val : ''}
                        {wlBarClass && (
                          <span
                            aria-hidden="true"
                            className={`print:hidden absolute bottom-0 inset-x-0.5 h-[2.5px] rounded-full ${wlBarClass}`}
                          />
                        )}
                      </td>
                    );
                  })}
                  {showSummaryCols && (
                    <td className="border-r border-slate-200 dark:border-slate-700/60 px-1 py-1 text-center text-[10.5px] tabular-nums text-amber-800 dark:text-amber-300">
                      {footerTotals.grandPlan}
                    </td>
                  )}
                  {showSummaryCols && !isPlanOnly && <td className="px-1 py-1" />}
                </tr>

                {/* Baris 2: Total Dikerjakan (D + PD) */}
                {!isPlanOnly && (
                  <tr className="bg-emerald-50 dark:bg-[#0d281f] border-t border-emerald-200 dark:border-emerald-800/80 text-emerald-800 dark:text-emerald-300 font-semibold">
                    <td
                      colSpan={2}
                      style={{ left: 0 }}
                      className="pm-sticky-edge sticky z-40 bg-emerald-50 dark:bg-[#0d281f] border-r border-emerald-300/80 dark:border-emerald-700/80 px-2 py-1 text-left text-[10.5px] text-emerald-800 dark:text-emerald-300"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate">Total Selesai</span>
                        <span className="shrink-0 px-1.5 py-0.5 rounded bg-emerald-200/70 dark:bg-emerald-500/25 text-[10px] font-bold tabular-nums">
                          {footerTotals.grandDone}
                        </span>
                      </div>
                    </td>
                    {footerTotals.dailyDone.map((val, i) => {
                      const dayObj = fullMatrix.days[i];
                      const isTodayWib = dayObj?.iso === todayWibIso;
                      return (
                        <td
                          key={i}
                          className={`border-r border-emerald-200/80 dark:border-emerald-800/70 px-0 py-1 text-center text-[10px] tabular-nums ${
                            isTodayWib
                              ? 'border-x border-x-amber-500/80 bg-amber-100/80 dark:bg-[#2a2b1a] text-amber-900 dark:text-amber-200 font-bold'
                              : val > 0
                                ? 'text-emerald-800 dark:text-emerald-300 font-semibold'
                                : 'text-emerald-700/40 dark:text-slate-500'
                          }`}
                        >
                          {val > 0 ? val : ''}
                        </td>
                      );
                    })}
                    {showSummaryCols && (
                      <td className="border-r border-emerald-200/80 dark:border-emerald-800/70 px-1 py-1" />
                    )}
                    {showSummaryCols && (
                      <td className="px-1 py-1 text-center text-[10.5px] tabular-nums text-emerald-900 dark:text-emerald-300 font-semibold">
                        {footerTotals.grandDone}
                      </td>
                    )}
                  </tr>
                )}
              </tfoot>
            </table>
          </div>
        )}

        {/* Footer Pagination + Legenda Ringkas */}
        <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220] space-y-1.5">
          {!isScrollAllMode && filteredRows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-700/60 text-xs">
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

          {/* Legenda Status & Interaksi Cepat */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#475569] dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-flex items-center justify-center w-5 h-4 rounded text-[9.5px] font-semibold bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-400/50">
                  P
                </span>
                Rencana
              </span>
              {!isPlanOnly && (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-flex items-center justify-center w-5 h-4 rounded text-[9.5px] font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-400/45">
                      D
                    </span>
                    Selesai (luar tgl)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-flex items-center justify-center w-5 h-4 rounded text-[9.5px] font-semibold bg-emerald-600 text-white border border-emerald-400/70">
                      PD
                    </span>
                    Plan &amp; Done
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-flex items-center justify-center w-5 h-4 rounded text-[9.5px] font-semibold bg-rose-500/20 dark:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-400/60">
                      !
                    </span>
                    Belum Selesai (Overdue)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" />
                    Draft tersimpan
                  </span>
                </>
              )}
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-xs border-x border-amber-500 bg-amber-100 dark:bg-amber-500/25 inline-block" />
                Hari Ini (WIB)
              </span>
              <span className="print:hidden no-print inline-flex items-center gap-1.5 pl-1 border-l border-slate-200 dark:border-slate-700/70">
                <span className="text-slate-500 dark:text-slate-400">Beban:</span>
                <span
                  title={`Normal: < ${workloadStats.denseThreshold} rencana/hari`}
                  className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 text-[10px] font-medium"
                >
                  Normal
                </span>
                <span
                  title={`Mulai Padat: ${workloadStats.denseThreshold}–${workloadStats.overloadThreshold - 1} rencana/hari`}
                  className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-900 dark:text-amber-300 text-[10px] font-medium"
                >
                  Padat (≥{workloadStats.denseThreshold})
                </span>
                <span
                  title={`Overload: ≥ ${workloadStats.overloadThreshold} rencana/hari`}
                  className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-rose-100 dark:bg-rose-500/25 text-rose-800 dark:text-rose-200 text-[10px] font-semibold"
                >
                  Overload (≥{workloadStats.overloadThreshold})
                </span>
              </span>
            </div>

            <span className="print:hidden no-print text-slate-500 dark:text-slate-400">
              Alt+◀/▶ ganti bulan
              {isSuperAdmin && (
                <>
                  {' · '}
                  Ctrl+Z Undo
                  {' · '}
                  {canDragBadges ? (
                    <strong className="text-amber-700 dark:text-amber-300">
                      Mode Geser ON (seret P/D/PD)
                    </strong>
                  ) : (
                    <span className="text-slate-500 dark:text-slate-400">
                      Mode Geser OFF (klik aman)
                    </span>
                  )}
                </>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* Prompt Cepat Lanjutkan Draft Lokal / Pilih Frekuensi (ketika mesin punya draft atau >1 frekuensi di sel yang sama) */}
      {pendingCellPrompt &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="print:hidden no-print fixed inset-0 z-[106] bg-slate-900/50 dark:bg-black/75 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Eksekusi Checklist PM"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPendingCellPrompt(null);
            }}
          >
            <div className="bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/70 rounded-2xl shadow-[var(--shadow-luxury-popover)] w-full max-w-md overflow-hidden">
              <div className="px-4 py-3 bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    {pendingCellPrompt.machineDrafts.length > 0
                      ? 'Draft Lokal Tersimpan Ditemukan'
                      : `Pilih Jadwal PM · ${formatShortDateId(pendingCellPrompt.cell.iso)}`}
                  </p>
                  <h4 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                    {pendingCellPrompt.row.asset.asset_name}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingCellPrompt(null)}
                  className="w-7 h-7 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] flex items-center justify-center cursor-pointer"
                >
                  <FlaticonIcon name="cross-small" size="sm" />
                </button>
              </div>

              <div className="p-4 space-y-3 text-xs">
                {pendingCellPrompt.machineDrafts.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">
                      Lanjutkan draft checklist yang belum diselesaikan:
                    </p>
                    {pendingCellPrompt.machineDrafts.map((dr) => (
                      <div
                        key={dr.storageKey}
                        className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-400/60 dark:border-amber-500/35 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                            {dr.frekuensi} · Target {formatShortDateId(dr.targetDate)}
                          </p>
                          <p className="text-[11px] text-amber-800 dark:text-amber-300 tabular-nums">
                            Tersimpan {dr.savedHHMM ? `pukul ${dr.savedHHMM}` : 'di perangkat ini'}
                            {dr.filledCount > 0 ? ` · ${dr.filledCount} item terisi` : ''}
                          </p>
                        </div>
                        <TactileButton
                          variant="gold"
                          onClick={() => {
                            setPendingCellPrompt(null);
                            launchChecklistDrawer({
                              machineId: pendingCellPrompt.row.asset.id,
                              machineName: pendingCellPrompt.row.asset.asset_name,
                              assetCode: pendingCellPrompt.row.asset.asset_code,
                              lokasi: pendingCellPrompt.row.asset.lokasi,
                              planId:
                                dr.planId ??
                                pendingCellPrompt.unfinishedPlans[0]?.planRecordId ??
                                null,
                              targetDate: dr.targetDate || pendingCellPrompt.cell.iso,
                              frekuensi: dr.frekuensi,
                            });
                          }}
                          icon="clipboard-list-check"
                          iconVariant="sr"
                          className="px-3 py-1.5 text-xs shrink-0"
                        >
                          Lanjutkan Draft
                        </TactileButton>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2">
                  <p className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">
                    {pendingCellPrompt.machineDrafts.length > 0
                      ? `Atau buka jadwal tanggal ${formatShortDateId(pendingCellPrompt.cell.iso)}:`
                      : 'Pilih frekuensi jadwal PM yang akan dikerjakan:'}
                  </p>
                  {pendingCellPrompt.unfinishedPlans.map((pr) => {
                    const matchingDraft = pendingCellPrompt.machineDrafts.find(
                      (dr) =>
                        dr.targetDate === pendingCellPrompt.cell.iso &&
                        dr.frekuensi === pr.frekuensi
                    );
                    return (
                      <div
                        key={pr.planKey}
                        className="p-2.5 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-2"
                      >
                        <div>
                          <PmFrequencyBadge frekuensi={pr.frekuensi} showShortCode />
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                            Jendela {formatShortDateId(pr.windowStartIso)} –{' '}
                            {formatShortDateId(pr.windowEndIso)}
                          </p>
                        </div>
                        <TactileButton
                          variant={matchingDraft ? 'secondary' : 'obsidian'}
                          onClick={async () => {
                            if (matchingDraft) {
                              if (
                                !window.confirm(
                                  'Reset isian draft lokal pada jadwal ini dan mulai dari awal?'
                                )
                              ) {
                                return;
                              }
                              await clearLocalDraftDirect(matchingDraft.storageKey);
                            }
                            const rowAsset = pendingCellPrompt.row.asset;
                            const targetIso = pendingCellPrompt.cell.iso;
                            const srvDraft = serverDraftByCellMap.get(
                              `${rowAsset.id}|${targetIso}`
                            );
                            setPendingCellPrompt(null);
                            launchChecklistDrawer({
                              machineId: rowAsset.id,
                              machineName: rowAsset.asset_name,
                              assetCode: rowAsset.asset_code,
                              lokasi: rowAsset.lokasi,
                              planId: pr.planRecordId,
                              targetDate: targetIso,
                              frekuensi: pr.frekuensi,
                              serverDraftId: srvDraft?.id,
                            });
                          }}
                          className="px-3 py-1.5 text-xs shrink-0"
                        >
                          {matchingDraft ? 'Mulai Ulang (Reset)' : 'Kerjakan Jadwal Ini'}
                        </TactileButton>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-slate-700/60 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => {
                      const snapshot = {
                        row: pendingCellPrompt.row,
                        cell: pendingCellPrompt.cell,
                      };
                      setPendingCellPrompt(null);
                      setCellDetail(snapshot);
                    }}
                    className="text-xs font-medium text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                  >
                    Lihat Rincian Tanggal
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingCellPrompt(null)}
                    className="text-xs text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
                  >
                    Batal
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Drawer Slide-Over Eksekusi Checklist PM 1-Click (Tanpa Meninggalkan Jadwal Bulanan) */}
      <SlideOverLayer
        open={Boolean(checklistDrawerTarget)}
        onClose={() => {
          setChecklistDrawerTarget(null);
          setChecklistDrawerDirty(false);
        }}
        title={
          checklistDrawerTarget
            ? `Checklist PM · ${checklistDrawerTarget.machineName}`
            : 'Checklist PM'
        }
        icon="clipboard-list-check"
        size="xl"
        isDirty={checklistDrawerDirty}
        dirtyConfirmText="Progress checklist Anda sudah tersimpan otomatis sebagai Draft Lokal. Tutup drawer checklist sekarang?"
        badge={
          checklistDrawerTarget ? (
            <StatusBadge
              tone="gold"
              icon={false}
              label={`${checklistDrawerTarget.frekuensi} · ${formatShortDateId(
                checklistDrawerTarget.targetDate
              )}`}
            />
          ) : undefined
        }
        headerActions={
          checklistDrawerTarget ? (
            <button
              type="button"
              onClick={() => {
                const target = checklistDrawerTarget;
                setChecklistDrawerDirty(false);
                setChecklistDrawerTarget(null);
                openPmChecklistTab({
                  machineId: target.machineId,
                  machineName: target.machineName,
                  assetCode: target.assetCode,
                  lokasi: target.lokasi,
                  planId: target.planId,
                  targetDate: target.targetDate,
                  frekuensi: target.frekuensi,
                  draftId: target.serverDraftId,
                });
              }}
              title="Buka form checklist ini sebagai Tab Workspace tersendiri"
              className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <FlaticonIcon name="arrow-up-right" size="xs" />
              <span className="hidden sm:inline">Buka di Tab</span>
            </button>
          ) : undefined
        }
      >
        {checklistDrawerTarget && (
          <PmExecutionChecklistForm
            key={`pm-drawer-${checklistDrawerTarget.nonce}-${checklistDrawerTarget.machineId}-${checklistDrawerTarget.targetDate}-${checklistDrawerTarget.frekuensi}`}
            draftScopeKey={`pm-drawer-${checklistDrawerTarget.machineId}-${checklistDrawerTarget.targetDate}`}
            machineId={checklistDrawerTarget.machineId}
            machineName={checklistDrawerTarget.machineName}
            assetCode={checklistDrawerTarget.assetCode}
            lokasi={checklistDrawerTarget.lokasi}
            planId={checklistDrawerTarget.planId}
            targetDate={checklistDrawerTarget.targetDate}
            frekuensi={checklistDrawerTarget.frekuensi}
            serverDraftId={checklistDrawerTarget.serverDraftId}
            onDirtyChange={setChecklistDrawerDirty}
            onCloseRequest={() => {
              setChecklistDrawerDirty(false);
              setChecklistDrawerTarget(null);
            }}
            closeLabel="Selesai & Kembali ke Jadwal Bulanan"
          />
        )}
      </SlideOverLayer>

      {/* Modal Detail Sel Tanggal (Klik Sel D / PD atau Lihat Rincian) */}
      {cellDetail &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="print:hidden no-print fixed inset-0 z-[104] bg-slate-900/50 dark:bg-black/75 flex items-center justify-center p-4"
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
                          <PmFrequencyBadge frekuensi={pr.frekuensi} showShortCode />
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                            Jendela: {formatShortDateId(pr.windowStartIso)} –{' '}
                            {formatShortDateId(pr.windowEndIso)}
                          </p>
                          {pr.actualDateIso && (
                            <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                              Aktual: {formatShortDateId(pr.actualDateIso)}
                            </p>
                          )}
                          {(pr.revisionReason || pr.revisedFromIso || pr.planRescheduleNote) && (
                            <p className="text-[10.5px] text-sky-700 dark:text-sky-300 mt-0.5">
                              {pr.revisionReason
                                ? `${pr.revisionReason}${pr.revisedFromIso ? ` (asal ${formatShortDateId(pr.revisedFromIso)})` : ''}`
                                : pr.revisedFromIso
                                  ? `Digeser dari ${formatShortDateId(pr.revisedFromIso)}`
                                  : pr.planRescheduleNote}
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
                    {cellDetail.cell.histories.map((h) => {
                      const auditLine = formatPmEditedAuditLine(h.edited_by_name, h.edited_at);
                      return (
                      <div
                        key={h.id}
                        className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-emerald-500/25 p-3 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-amber-700 dark:text-amber-300 font-semibold">
                            {h.history_code} · {resolveEffectiveFrequency(h.frekuensi, h.catatan)}
                          </span>
                          <div className="inline-flex items-center gap-1">
                            {h.is_quick_mode && (
                              <StatusBadge tone="info" icon={false} label="Mode Cepat" />
                            )}
                            <StatusBadge
                              tone={h.hasil === 'Normal' ? 'normal' : 'kritis'}
                              label={h.hasil === 'Normal' ? 'OK' : 'NG'}
                            />
                          </div>
                        </div>
                        <p className="text-[11px] text-[#475569] dark:text-slate-400">
                          Shift {h.shift}
                          {h.jam_pelaksanaan ? ` (${h.jam_pelaksanaan} WIB)` : ''} ·{' '}
                          {formatPmHistoryTechnicians(h, 'Teknisi belum tercatat')}
                        </p>
                        {h.catatan && (
                          <p className="text-[11px] text-slate-700 dark:text-slate-200">
                            {h.catatan}
                          </p>
                        )}
                        {auditLine && (
                          <p className="text-[10.5px] text-sky-700 dark:text-sky-300">
                            {auditLine}
                            {h.edit_reason ? ` · ${h.edit_reason}` : ''}
                          </p>
                        )}
                        <div className="pt-1 flex flex-wrap items-center justify-end gap-1.5">
                          {h.status !== 'DRAFT' && (
                            <button
                              type="button"
                              onClick={() => {
                                setCellDetail(null);
                                setReportHistory(h);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer"
                            >
                              <FlaticonIcon name="print" variant="sr" size="xs" />
                              <span>Print / PDF / WA</span>
                            </button>
                          )}
                          {canManage && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setCellDetail(null);
                                  setEditTargetHistory(h);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-sky-50 dark:bg-sky-500/15 border border-sky-300 dark:border-sky-500/40 text-[11px] font-semibold text-sky-700 dark:text-sky-300 cursor-pointer"
                              >
                                <FlaticonIcon name="edit" size="xs" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setCellDetail(null);
                                  setDeleteTargetHistory(h);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-300 dark:border-rose-500/40 text-[11px] font-semibold text-rose-700 dark:text-rose-300 cursor-pointer"
                              >
                                <FlaticonIcon name="trash" size="xs" />
                                <span>Hapus</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      );
                    })}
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
                          launchChecklistDrawer({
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
          launchChecklistDrawer({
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
        onOpenHistoryReport={(rec) => setReportHistory(rec)}
        onEditHistory={canManage ? (rec) => setEditTargetHistory(rec) : undefined}
        onDeleteHistory={canManage ? (rec) => setDeleteTargetHistory(rec) : undefined}
      />

      {/* Modal Edit Mesin & Plan PM (Admin / Super Admin) */}
      <PmAssetPlanEditorModal
        open={Boolean(editPlanAsset)}
        asset={editPlanAsset}
        allPlans={plans}
        templates={templates}
        canManage={canManage}
        activeYear={selectedYear}
        activeMonth={selectedMonth}
        refDateIso={refDateIso}
        onClose={() => setEditPlanAsset(null)}
        onOpenCmmsCard={onOpenCmmsCard}
        onOpenMasterChecklist={onOpenMasterChecklist}
      />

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

      {/* Modal Stiker QR A4 Mesin / Aset */}
      <PmAssetQrA4PrintModal
        open={Boolean(qrA4Request)}
        onClose={() => setQrA4Request(null)}
        assets={qrA4Request?.assets || []}
        areaSummaryLabel={qrA4Request?.areaSummaryLabel || activeCategoryTab?.label || activeTabId}
      />

      {/* Smart Floating Hover Tooltip Instan untuk seluruh ikon P / D / PD / ! */}
      {cellTooltip &&
        typeof document !== 'undefined' &&
        createPortal(
          (() => {
            const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
            const clampedX = Math.max(130, Math.min(cellTooltip.centerX, vw - 130));
            const placeBelow = cellTooltip.topY < 110;
            const yPos = placeBelow ? cellTooltip.bottomY + 8 : cellTooltip.topY - 8;
            const hasManualMove =
              cellTooltip.planItems.some((p) => p.isManualMoved) ||
              cellTooltip.entries.some((e) => e.isManualMoved);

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
                className="print:hidden no-print fixed z-[125] pointer-events-none select-none"
              >
                <div className="relative bg-white dark:bg-[#182234] text-[#0f172a] dark:text-[#f8fafc] border border-amber-400/60 dark:border-[#f59e0b]/40 rounded-xl px-3 py-2 shadow-[var(--shadow-luxury-popover)] text-[11px] leading-snug min-w-[180px] max-w-[295px] space-y-1.5">
                  {/* Header: Nama Mesin + Tanggal + Penanda (Digeser manual) */}
                  <div className="space-y-0.5">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                        {cellTooltip.machineName}
                      </span>
                      <span
                        className={`shrink-0 inline-flex items-center justify-center px-1.5 h-4 rounded text-[9.5px] font-bold ${getCellBadgeClass(
                          cellTooltip.code
                        )}`}
                      >
                        {cellTooltip.code}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#475569] dark:text-slate-400">
                      <span>{cellTooltip.dateLabel}</span>
                      {hasManualMove && (
                        <span className="px-1.5 py-0.2 rounded bg-sky-100 dark:bg-sky-500/20 text-sky-800 dark:text-sky-300 font-semibold">
                          (Digeser manual)
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Info Plan: Frekuensi & Status */}
                  {cellTooltip.planItems.length > 0 && (
                    <div className="pt-1 border-t border-slate-200 dark:border-slate-700/70 space-y-1">
                      {cellTooltip.planItems.map((pi, idx) => (
                        <div key={idx} className="space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-amber-800 dark:text-amber-300">
                              {pi.frekuensi}
                            </span>
                            <span
                              className={`text-[10px] font-semibold ${
                                pi.status === 'Selesai'
                                  ? 'text-emerald-700 dark:text-emerald-300'
                                  : pi.status === 'Overdue'
                                    ? 'text-rose-700 dark:text-rose-300'
                                    : 'text-sky-700 dark:text-sky-300'
                              }`}
                            >
                              {pi.status}
                            </span>
                          </div>
                          {pi.auditNote && (
                            <div className="text-[10px] text-sky-700 dark:text-sky-300 break-words">
                              {pi.auditNote}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Info Realisasi: Shift & Nama Teknisi (jika D / PD) */}
                  {cellTooltip.entries.length > 0 && (
                    <div className="pt-1 border-t border-slate-200 dark:border-slate-700/70 divide-y divide-slate-200/80 dark:divide-slate-700/60 space-y-1">
                      {cellTooltip.entries.map((entry, idx) => (
                        <div key={idx} className={idx > 0 ? 'pt-1' : ''}>
                          <div className="font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                            {entry.shiftLabel} · {entry.technicians}
                          </div>
                          {entry.auditNote && (
                            <div className="text-[10px] text-sky-700 dark:text-sky-300 mt-0.5 break-words">
                              {entry.auditNote}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {cellTooltip.canDragHint && (
                    <div className="pt-1 border-t border-slate-200/80 dark:border-slate-700/60 text-[9.5px] text-amber-700 dark:text-amber-300 font-medium">
                      Mode Geser ON · Seret ikon untuk pindah tanggal
                    </div>
                  )}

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

      {/* Floating GPU Drag Ghost (Zero React Re-render via DOM Ref, Khusus Super Admin) */}
      {isSuperAdmin &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={dragGhostRootRef}
            style={{ display: 'none' }}
            className="print:hidden no-print fixed top-0 left-0 z-[132] pointer-events-none select-none will-change-transform"
          >
            <div
              ref={dragGhostCardRef}
              data-tone="idle"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border shadow-[var(--shadow-luxury-popover)] text-[11px] font-semibold bg-white dark:bg-[#152033] border-amber-500 text-[#0f172a] dark:text-[#f8fafc] data-[tone=blocked]:bg-rose-50 dark:data-[tone=blocked]:bg-[#2a1419] data-[tone=blocked]:border-rose-400 data-[tone=blocked]:text-rose-700 dark:data-[tone=blocked]:text-rose-300 data-[tone=overload]:border-rose-500 data-[tone=overload]:text-rose-700 dark:data-[tone=overload]:text-rose-300"
            >
              <span
                ref={dragGhostBadgeRef}
                className="inline-flex items-center justify-center px-1.5 h-4 rounded text-[9.5px] font-bold bg-amber-500 text-[#0B0D12]"
              >
                P
              </span>
              <span ref={dragGhostTextRef} className="tabular-nums whitespace-nowrap">
                Pilih tanggal tujuan...
              </span>
            </div>
          </div>,
          document.body
        )}

      {/* Popover Pilihan Cakupan Geser Jadwal tepat di dekat sel tujuan (Khusus Super Admin) */}
      <PmCellDropPopover
        request={pendingDropRequest}
        plansById={plansById}
        isSubmitting={rescheduleCellMutation.isPending}
        onCancel={() => setPendingDropRequest(null)}
        onConfirm={handleConfirmDropChoice}
      />

      {/* Modal Buat QR Monitoring */}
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

      {/* Modal Cetak / Export PDF Landscape & Share WhatsApp Laporan PM */}
      <PmExecutionReportModal
        open={Boolean(reportModalPayload)}
        onClose={() => setReportHistory(null)}
        payload={reportModalPayload}
        onEditHistory={
          canManage && activeReportHistory
            ? () => setEditTargetHistory(activeReportHistory)
            : undefined
        }
        onDeleteHistory={
          canManage && activeReportHistory
            ? () => setDeleteTargetHistory(activeReportHistory)
            : undefined
        }
      />

      {canManage && (
        <>
          <PmHistoryEditModal
            open={Boolean(editTargetHistory)}
            history={editTargetHistory}
            assets={assets}
            plans={plans}
            templates={templates}
            onClose={() => setEditTargetHistory(null)}
            onSaved={(updated) => {
              if (reportHistory && reportHistory.id === updated.id) {
                setReportHistory(updated);
              }
            }}
          />
          <PmHistoryDeleteConfirmModal
            open={Boolean(deleteTargetHistory)}
            history={deleteTargetHistory}
            machineDisplayName={deleteTargetAsset?.asset_name || deleteTargetHistory?.mesin}
            lokasiDisplayName={deleteTargetAsset?.lokasi || deleteTargetHistory?.lokasi}
            onClose={() => setDeleteTargetHistory(null)}
            onDeleted={(deletedId) => {
              if (reportHistory && reportHistory.id === deletedId) {
                setReportHistory(null);
              }
            }}
          />
        </>
      )}
    </div>
  );
};
