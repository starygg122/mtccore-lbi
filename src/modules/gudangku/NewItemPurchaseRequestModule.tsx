import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { PmSortableTh } from '../../components/maintenance/PmSortableHeader';
import {
  applySortDirection,
  naturalCompare,
  toggleSortState,
  type SortDirection,
  type TableSortState,
} from '../../utils/pmNaturalSort';
import { useTabStore, type WorkspaceTab } from '../../stores/useTabStore';
import {
  canVerifyNewItemPr,
  isAdminOrSuper,
  isOperationalRole,
} from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { useAssets, useSpareparts } from '../../hooks/useCmmsQueries';
import { useUomUnits } from '../../hooks/useMasterDatabaseQueries';
import { verifyTechnicianSecurityBeforeSave } from '../../hooks/useSecurityGuard';
import {
  guardOfflineSubmit,
  handleSubmitNetworkError,
  OFFLINE_SUBMIT_SAFE_MESSAGE,
} from '../../hooks/useNetworkStatus';
import {
  DEFAULT_SHIFT_SCHEDULES,
  useShiftExtendOverrides,
  useShiftSchedules,
} from '../../hooks/useMonitoringQueries';
import {
  evaluateShiftModuleWindow,
  resolveActiveShiftState,
  useServerTime,
} from '../../hooks/useServerTime';
import {
  shiftCodeToNumber,
  shiftNumberToCode,
  useShiftSessionStore,
} from '../../store/useShiftSessionStore';
import {
  evaluateEditPermission,
  formatWibDateTimeFromIso,
  getHighestPriority,
  normalizeDisplayStatus,
  toWibIsoDateFromIso,
  useCreateNewItemPr,
  useDeleteNewItemPr,
  useNewItemPurchaseRequests,
  usePendingNewItemPrCount,
  useSaveNewItemPrDraft,
  type NewItemFotoInfo,
  type NewItemPriority,
  type NewItemPrItemInput,
  type NewItemPrRecord,
} from '../../hooks/useNewItemPrQueries';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { ShiftTechnicianSelector } from '../../components/shift/ShiftTechnicianSelector';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import { usePersistedTabSection } from '../../hooks/usePersistedTabSection';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SkeletonTableRows } from '../../components/ui/SkeletonShimmer';
import { EquipmentHybridInput } from './new-item-pr/EquipmentHybridInput';
import {
  NewItemSignaturePad,
  type NewItemSignaturePadHandle,
} from './new-item-pr/NewItemSignaturePad';
import { WoPmPickerModal, type WoPmSelection } from './new-item-pr/WoPmPickerModal';
import {
  NewItemPrRadialActionMenu,
  type NewItemPrRadialActionKey,
} from './new-item-pr/NewItemPrRadialActionMenu';
import {
  NewItemPrDetailModal,
  NewItemPrEditModal,
  NewItemPrVerifyModal,
} from './new-item-pr/NewItemPrModals';
import {
  DEFAULT_SATUAN_OPTIONS,
  JENIS_KEBUTUHAN_OPTIONS,
  newItemPriorityTone,
  newItemStatusTone,
  PRIORITAS_OPTIONS,
} from './new-item-pr/newItemPrConstants';
import { NewItemPrPrintModal } from './new-item-pr/NewItemPrPrintModal';
import { findSimilarSpareparts } from './new-item-pr/sparepartMatchUtils';

interface Props {
  parentTab: WorkspaceTab;
}

type SectionKey = 'input' | 'history';

interface FormLineItem {
  key: string;
  nama_spek: string;
  part_no_merk: string;
  asset_id: string | null;
  mesin_unit: string;
  jenis_kebutuhan: string;
  qty_diminta: string;
  satuan: string;
  prioritas: NewItemPriority;
  foto_info_grup: NewItemFotoInfo;
  admin_pr_status: string;
  keterangan: string;
}

function createEmptyLine(): FormLineItem {
  return {
    key: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    nama_spek: '',
    part_no_merk: '',
    asset_id: null,
    mesin_unit: '',
    jenis_kebutuhan: 'Sparepart',
    qty_diminta: '1',
    satuan: 'Pcs',
    prioritas: 'Normal',
    foto_info_grup: 'Belum',
    admin_pr_status: '',
    keterangan: '',
  };
}

export const NewItemPurchaseRequestModule: React.FC<Props> = ({ parentTab }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const newPrPerm = useModulePermission('gdk_new_item_pr');
  const inputSubPerm = newPrPerm.getSubPerm('input');
  const historySubPerm = newPrPerm.getSubPerm('history');
  const isAdmin = isAdminOrSuper(currentUser?.role);
  const canCreate = isOperationalRole(currentUser?.role) && inputSubPerm.view && inputSubPerm.create;
  const canVerify = canVerifyNewItemPr(currentUser?.role) && historySubPerm.edit;

  // Server Time WIB & Shift Session Engine (interval 15s agar form input & signature canvas tidak re-render setiap detik)
  const { serverNowMs, isSynced, wibDate, wibTimeShort } = useServerTime(15_000);
  const { data: schedules = DEFAULT_SHIFT_SCHEDULES } = useShiftSchedules();
  const { data: allOverrides = [] } = useShiftExtendOverrides();
  const sessionShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const sessionOpDate = useShiftSessionStore((s) => s.operationalDate);
  const activeTechnicians = useShiftSessionStore((s) => s.activeTechnicians);
  const allMasterTechnicians = useShiftSessionStore((s) => s.allMasterTechnicians);
  const pendingDraftToResume = useShiftSessionStore((s) => s.pendingDraftToResume);
  const setPendingDraftToResume = useShiftSessionStore((s) => s.setPendingDraftToResume);
  const registerDraftSaver = useShiftSessionStore((s) => s.registerDraftSaver);
  const unregisterDraftSaver = useShiftSessionStore((s) => s.unregisterDraftSaver);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);

  const getExtendForDateShift = useCallback(
    (isoDate: string, shiftNo: number) => {
      const found = allOverrides.find((ov) => ov.tanggal === isoDate && ov.shift === shiftNo);
      return found ? found.extend_menit : 0;
    },
    [allOverrides]
  );

  const activeServerShift = useMemo(
    () => resolveActiveShiftState(schedules, serverNowMs, 'suhu', getExtendForDateShift),
    [schedules, serverNowMs, getExtendForDateShift]
  );

  // Queries
  const { data: assets = [] } = useAssets();
  const { data: spareparts = [] } = useSpareparts();
  const { data: uomUnits = [] } = useUomUnits();
  const { data: requests = [], isLoading: loadingRequests } = useNewItemPurchaseRequests(300);
  const { data: pendingVerifyCountServer = 0 } = usePendingNewItemPrCount(canVerify);

  // Mutations
  const createMut = useCreateNewItemPr();
  const deleteMut = useDeleteNewItemPr();

  // Navigation state (2 Tab Workspace: "Input Permintaan" & "History Permintaan")
  const [section, setSection] = usePersistedTabSection<SectionKey>(
    parentTab.id,
    canCreate ? 'input' : 'history',
    ['input', 'history'] as const
  );
  const [secCollapsed, setSecCollapsed] = useState(false);

  // Admin manual date/shift override; Teknisi terkunci ke shift aktif server WIB
  const [adminDateOverride, setAdminDateOverride] = useState<string | null>(null);
  const [adminShiftOverride, setAdminShiftOverride] = useState<number | null>(null);

  const effectiveDate = isAdmin
    ? adminDateOverride ?? sessionOpDate ?? activeServerShift?.operationalDate ?? wibDate
    : sessionOpDate ?? activeServerShift?.operationalDate ?? wibDate;

  const effectiveShift = isAdmin
    ? adminShiftOverride ??
      (sessionShiftCode ? shiftCodeToNumber(sessionShiftCode) : activeServerShift?.shift ?? 1)
    : sessionShiftCode
      ? shiftCodeToNumber(sessionShiftCode)
      : activeServerShift?.shift ?? 1;

  const currentSchedule = useMemo(
    () => schedules.find((s) => s.shift === effectiveShift) || DEFAULT_SHIFT_SCHEDULES[0],
    [schedules, effectiveShift]
  );

  const activeDbOverrideMin = getExtendForDateShift(effectiveDate, effectiveShift);
  const resolvedWindow = useMemo(
    () =>
      evaluateShiftModuleWindow(
        currentSchedule,
        effectiveDate,
        'suhu',
        serverNowMs,
        activeDbOverrideMin
      ),
    [currentSchedule, effectiveDate, serverNowMs, activeDbOverrideMin]
  );

  const shiftLabel = useMemo(() => {
    const start = String(currentSchedule.start_time || '07:00').slice(0, 5);
    const end = String(currentSchedule.end_time || '15:00').slice(0, 5);
    return `Shift ${effectiveShift} (${start} - ${end})`;
  }, [currentSchedule, effectiveShift]);

  // Form Header State (manual selection override; jika kosong otomatis auto-bind dari shift on-duty)
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [selectedTechId, setSelectedTechId] = useState<string | null>(null);
  const [selectedTechName, setSelectedTechName] = useState<string>('');
  const [refMode, setRefMode] = useState<'manual' | 'auto'>('manual');
  const [refType, setRefType] = useState<'' | 'WO' | 'PM'>('');
  const [refWoId, setRefWoId] = useState<string | null>(null);
  const [refPmPlanId, setRefPmPlanId] = useState<string | null>(null);
  const [refPmHistoryId, setRefPmHistoryId] = useState<string | null>(null);
  const [woPmNumber, setWoPmNumber] = useState('');
  const [woPickerOpen, setWoPickerOpen] = useState(false);

  // Dynamic Item Rows
  const [lines, setLines] = useState<FormLineItem[]>(() => [createEmptyLine()]);
  const deferredLines = useDeferredValue(lines);
  const techSigRef = useRef<NewItemSignaturePadHandle | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ text: string; createdId?: string } | null>(null);

  // History Filters & Expanded Rows
  const [historyKeyword, setHistoryKeyword] = useState('');
  const [historyDateFilter, setHistoryDateFilter] = useState('');
  const [historyShiftFilter, setHistoryShiftFilter] = useState<'all' | '1' | '2' | '3'>('all');
  const [historyTechFilter, setHistoryTechFilter] = useState('all');
  const [historyPriorityFilter, setHistoryPriorityFilter] = useState<'all' | NewItemPriority>('all');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<string>('all');
  const [historySortState, setHistorySortState] = useState<
    TableSortState<'created_at' | 'shift' | 'technician' | 'wo_pm' | 'items' | 'priority' | 'status'> | null
  >(null);
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});

  const handleHistorySort = (
    key: 'created_at' | 'shift' | 'technician' | 'wo_pm' | 'items' | 'priority' | 'status',
    dir?: SortDirection
  ) => {
    setHistorySortState((prev) => toggleSortState(prev, key, dir));
  };

  // Modals
  const [radialState, setRadialState] = useState<{
    record: NewItemPrRecord;
    centerX: number;
    centerY: number;
  } | null>(null);
  const [editTarget, setEditRecord] = useState<NewItemPrRecord | null>(null);
  const [verifyTarget, setVerifyRecord] = useState<NewItemPrRecord | null>(null);
  const [detailTarget, setDetailRecord] = useState<NewItemPrRecord | null>(null);
  const [printTarget, setPrintRecord] = useState<NewItemPrRecord | null>(null);

  const editRecord = useMemo(
    () => (editTarget ? requests.find((r) => r.id === editTarget.id) ?? editTarget : null),
    [editTarget, requests]
  );
  const verifyRecord = useMemo(
    () => (verifyTarget ? requests.find((r) => r.id === verifyTarget.id) ?? verifyTarget : null),
    [verifyTarget, requests]
  );
  const detailRecord = useMemo(
    () => (detailTarget ? requests.find((r) => r.id === detailTarget.id) ?? detailTarget : null),
    [detailTarget, requests]
  );
  const printRecord = useMemo(
    () => (printTarget ? requests.find((r) => r.id === printTarget.id) ?? printTarget : null),
    [printTarget, requests]
  );

  const handleTechSigStateChange = useCallback(
    (filled: boolean) => {
      if (filled && techSigRef.current?.isModified()) {
        setTabDirty(parentTab.id, true);
      }
    },
    [parentTab.id, setTabDirty]
  );

  const similarMatchesMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof findSimilarSpareparts>>();
    deferredLines.forEach((line) => {
      map.set(line.key, findSimilarSpareparts(spareparts, line.nama_spek, line.part_no_merk, 2));
    });
    return map;
  }, [deferredLines, spareparts]);

  // Auto-bind Nama Teknisi secara derivatif dari tim shift on-duty
  const resolvedTech = useMemo(() => {
    const pool =
      activeTechnicians.length > 0 ? activeTechnicians : isAdmin ? allMasterTechnicians : [];
    if (selectedTechId) {
      const found = pool.find((t) => t.id === selectedTechId);
      if (found) return { id: found.id, nama: found.nama };
      if (selectedTechName) return { id: selectedTechId, nama: selectedTechName };
    }
    if (pool.length === 0) return { id: '', nama: '' };

    const matchedSelf = pool.find(
      (t) =>
        (t.user_id && currentUser?.id && t.user_id === currentUser.id) ||
        (currentUser?.full_name &&
          t.nama.trim().toLowerCase() === currentUser.full_name.trim().toLowerCase())
    );
    if (matchedSelf) return { id: matchedSelf.id, nama: matchedSelf.nama };
    if (activeTechnicians.length === 1) {
      return { id: activeTechnicians[0].id, nama: activeTechnicians[0].nama };
    }
    return { id: '', nama: '' };
  }, [activeTechnicians, allMasterTechnicians, currentUser, isAdmin, selectedTechId, selectedTechName]);

  const technicianId = resolvedTech.id;
  const technicianName = resolvedTech.nama;

  const hasUnsavedContent = useMemo(() => {
    if (woPmNumber.trim()) return true;
    return lines.some(
      (l) =>
        l.nama_spek.trim() !== '' ||
        l.part_no_merk.trim() !== '' ||
        l.mesin_unit.trim() !== '' ||
        l.keterangan.trim() !== ''
    );
  }, [lines, woPmNumber]);

  const satuanList = useMemo(() => {
    const set = new Set<string>(DEFAULT_SATUAN_OPTIONS);
    uomUnits.forEach((u) => {
      if (u.is_active && u.kode_satuan) set.add(u.kode_satuan);
    });
    return Array.from(set);
  }, [uomUnits]);

  const updateLine = (key: string, patch: Partial<FormLineItem>) => {
    setTabDirty(parentTab.id, true);
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };

  const addLine = () => {
    setTabDirty(parentTab.id, true);
    setLines((prev) => [...prev, createEmptyLine()]);
  };

  const removeLine = (key: string) => {
    if (lines.length <= 1) return;
    setTabDirty(parentTab.id, true);
    setLines((prev) => prev.filter((l) => l.key !== key));
  };

  const handleSelectWoPm = (sel: WoPmSelection) => {
    setTabDirty(parentTab.id, true);
    setRefMode('auto');
    setRefType(sel.refType);
    setRefWoId(sel.refWoId);
    setRefPmPlanId(sel.refPmPlanId);
    setRefPmHistoryId(sel.refPmHistoryId);
    setWoPmNumber(sel.woPmNumber);

    if (sel.machineName && sel.machineName !== '-') {
      setLines((prev) =>
        prev.map((l, idx) =>
          idx === 0 && !l.mesin_unit.trim()
            ? { ...l, mesin_unit: sel.machineName, asset_id: sel.assetId }
            : l
        )
      );
    }
  };

  const resetForm = useCallback(() => {
    setActiveDraftId(null);
    setRefMode('manual');
    setRefType('');
    setRefWoId(null);
    setRefPmPlanId(null);
    setRefPmHistoryId(null);
    setWoPmNumber('');
    setLines([createEmptyLine()]);
    techSigRef.current?.clear();
    setFormError(null);
    setTabDirty(parentTab.id, false);
  }, [parentTab.id, setTabDirty]);

  const hydrateFromDraftPayload = useCallback(
    (
      draftId: string,
      payload: Record<string, unknown>,
      fallbackTech?: { id?: string | null; name?: string }
    ) => {
      setActiveDraftId(draftId);
      if (typeof payload.technicianId === 'string' && payload.technicianId) {
        setSelectedTechId(payload.technicianId);
      } else if (fallbackTech?.id) {
        setSelectedTechId(fallbackTech.id);
      }
      if (typeof payload.technicianName === 'string' && payload.technicianName) {
        setSelectedTechName(payload.technicianName);
      } else if (fallbackTech?.name) {
        setSelectedTechName(fallbackTech.name);
      }

      setRefMode(payload.refMode === 'auto' ? 'auto' : 'manual');
      setRefType(payload.refType === 'WO' || payload.refType === 'PM' ? payload.refType : '');
      setRefWoId(typeof payload.refWoId === 'string' ? payload.refWoId : null);
      setRefPmPlanId(typeof payload.refPmPlanId === 'string' ? payload.refPmPlanId : null);
      setRefPmHistoryId(typeof payload.refPmHistoryId === 'string' ? payload.refPmHistoryId : null);
      setWoPmNumber(typeof payload.woPmNumber === 'string' ? payload.woPmNumber : '');

      const rawLines = Array.isArray(payload.lines) ? payload.lines : [];
      if (rawLines.length > 0) {
        setLines(
          rawLines.map((raw, idx) => {
            const obj = (raw || {}) as Record<string, unknown>;
            return {
              ...createEmptyLine(),
              key: `drf-${draftId}-${idx}`,
              nama_spek: typeof obj.nama_spek === 'string' ? obj.nama_spek : '',
              part_no_merk: typeof obj.part_no_merk === 'string' ? obj.part_no_merk : '',
              asset_id: typeof obj.asset_id === 'string' ? obj.asset_id : null,
              mesin_unit: typeof obj.mesin_unit === 'string' ? obj.mesin_unit : '',
              jenis_kebutuhan:
                typeof obj.jenis_kebutuhan === 'string' ? obj.jenis_kebutuhan : 'Sparepart',
              qty_diminta:
                obj.qty_diminta !== undefined && obj.qty_diminta !== null
                  ? String(obj.qty_diminta)
                  : '1',
              satuan: typeof obj.satuan === 'string' ? obj.satuan : 'Pcs',
              prioritas:
                obj.prioritas === 'Urgent' || obj.prioritas === 'Emergency'
                  ? obj.prioritas
                  : 'Normal',
              foto_info_grup: obj.foto_info_grup === 'Sudah' ? 'Sudah' : 'Belum',
              admin_pr_status: '',
              keterangan: typeof obj.keterangan === 'string' ? obj.keterangan : '',
            };
          })
        );
      }
      setSection('input');
      setTabDirty(parentTab.id, true);
    },
    [parentTab.id, setTabDirty]
  );

  // Resume otomatis jika user klik "Lanjutkan Pengisian" pada ShiftDraftBanner
  useEffect(() => {
    if (!pendingDraftToResume || pendingDraftToResume.module !== 'new_item_pr') return;
    const draft = pendingDraftToResume;
    setPendingDraftToResume(null);
    queueMicrotask(() => {
      hydrateFromDraftPayload(
        draft.id,
        (draft.draft_payload || {}) as Record<string, unknown>
      );
    });
  }, [pendingDraftToResume, hydrateFromDraftPayload, setPendingDraftToResume]);

  const localDraftPayload = useMemo(
        () => ({
          technicianId,
          technicianName,
          refMode,
          refType,
          refWoId,
          refPmPlanId,
          refPmHistoryId,
          woPmNumber,
          lines,
        }),
        [
          technicianId,
          technicianName,
          refMode,
          refType,
          refWoId,
          refPmPlanId,
          refPmHistoryId,
          woPmNumber,
          lines,
        ]
      );

      const prLocalDraft = useLocalDraftSync({
        formKey: 'new_item_pr',
        contextId: 'new',
        data: localDraftPayload,
        enabled: canCreate,
        useIndexedDb: true,
        isDirty: (d) =>
          Boolean(
            d.woPmNumber.trim() ||
              d.lines.some(
                (ln) =>
                  Boolean(ln.nama_spek?.trim()) ||
                  Boolean(ln.part_no_merk?.trim()) ||
                  Boolean(ln.mesin_unit?.trim())
              )
          ),
        onRestore: (d) => {
          if (!d || typeof d !== 'object') return;
          if (typeof d.technicianId === 'string' && d.technicianId) {
            setSelectedTechId(d.technicianId);
          }
          if (d.refMode === 'auto' || d.refMode === 'manual') setRefMode(d.refMode);
          if (d.refType) setRefType(d.refType);
          if (d.refWoId !== undefined) setRefWoId(d.refWoId);
          if (d.refPmPlanId !== undefined) setRefPmPlanId(d.refPmPlanId);
          if (d.refPmHistoryId !== undefined) setRefPmHistoryId(d.refPmHistoryId);
          if (typeof d.woPmNumber === 'string') setWoPmNumber(d.woPmNumber);
          if (Array.isArray(d.lines) && d.lines.length > 0) setLines(d.lines);
          setTabDirty(parentTab.id, true);
        },
      });

      const handleResetPrDraft = useCallback(() => {
        if (!window.confirm('Hapus draft lokal Permintaan Barang Baru dan mulai dari kosong?')) return;
        prLocalDraft.clearDraft();
        resetForm();
      }, [prLocalDraft, resetForm]);

      const saveNewItemDraftNow = useCallback(
        async (silent = false) => {
          if (!currentUser || !canCreate) return;
          if (silent && !hasUnsavedContent) return;
          if (!silent) setSavingDraft(true);
          try {
            await prLocalDraft.saveNow();
            setTabDirty(parentTab.id, false);
            if (!silent) {
              showRealtimeToast(
                'Draft Permintaan Barang Baru tersimpan lokal di perangkat ini.',
                'info',
                2800
              );
            }
          } catch (err: unknown) {
            if (!silent) {
              alert(err instanceof Error ? err.message : 'Gagal menyimpan draft lokal.');
            }
          } finally {
            if (!silent) setSavingDraft(false);
          }
        },
        [
          canCreate,
          currentUser,
          hasUnsavedContent,
          parentTab.id,
          prLocalDraft,
          setTabDirty,
          showRealtimeToast,
        ]
      );

  // Daftarkan saver ke Shift Cutoff Engine (`useServerShiftClock`)
  useEffect(() => {
    if (!canCreate || section !== 'input' || !hasUnsavedContent) {
      unregisterDraftSaver('new-item-pr');
      return;
    }
    registerDraftSaver('new-item-pr', () => saveNewItemDraftNow(true));
    return () => unregisterDraftSaver('new-item-pr');
  }, [
    canCreate,
    hasUnsavedContent,
    registerDraftSaver,
    saveNewItemDraftNow,
    section,
    unregisterDraftSaver,
  ]);

  // Auto-save draft otomatis jika Teknisi masih mengisi melewati batas akhir jendela shift + extend_minutes
  const autoCutoffSavedRef = useRef<string | null>(null);
  useEffect(() => {
    if (isAdmin || !canCreate || section !== 'input' || !hasUnsavedContent) return;
    if (serverNowMs <= resolvedWindow.fillEndEffectiveMs) return;
    const key = `${effectiveDate}::S${effectiveShift}`;
    if (autoCutoffSavedRef.current === key) return;
    autoCutoffSavedRef.current = key;
    void saveNewItemDraftNow(true);
  }, [
    canCreate,
    effectiveDate,
    effectiveShift,
    hasUnsavedContent,
    isAdmin,
    resolvedWindow.fillEndEffectiveMs,
    saveNewItemDraftNow,
    section,
    serverNowMs,
  ]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate || submitting) return;
    setFormError(null);
    setBanner(null);

    if (!technicianName.trim()) {
      setFormError('Pilih Nama Teknisi yang bertugas pada shift aktif terlebih dahulu.');
      return;
    }

    if (!techSigRef.current?.hasSignature()) {
      setFormError('Tanda tangan digital Teknisi wajib digoreskan pada canvas sebelum submit.');
      return;
    }

    const parsedItems: NewItemPrItemInput[] = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.nama_spek.trim()) {
        setFormError(`Baris ${i + 1}: Nama Sparepart & Spesifikasi Teknis wajib diisi.`);
        return;
      }
      const qtyNum = Number(l.qty_diminta);
      if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
        setFormError(`Baris ${i + 1}: Qty Diminta harus lebih dari 0.`);
        return;
      }
      parsedItems.push({
        nama_spek: l.nama_spek.trim(),
        part_no_merk: l.part_no_merk.trim(),
        asset_id: l.asset_id,
        mesin_unit: l.mesin_unit.trim(),
        jenis_kebutuhan: l.jenis_kebutuhan.trim() || 'Sparepart',
        qty_diminta: qtyNum,
        satuan: l.satuan.trim() || 'Pcs',
        prioritas: l.prioritas,
        foto_info_grup: l.foto_info_grup,
        admin_pr_status: isAdmin ? l.admin_pr_status.trim() : '',
        keterangan: l.keterangan.trim(),
      });
    }

    setSubmitting(true);
    try {
      if (!(await guardOfflineSubmit(() => prLocalDraft.saveNow()))) {
        setFormError(OFFLINE_SUBMIT_SAFE_MESSAGE);
        return;
      }
      const secOk = await verifyTechnicianSecurityBeforeSave();
      if (!secOk) return;

      const uploadedSig = await techSigRef.current.captureAndUpload(
        `tek_${effectiveDate}_S${effectiveShift}`
      );
      if (!uploadedSig || (!uploadedSig.storagePath && !uploadedSig.publicUrl)) {
        throw new Error('Gagal mengunggah tanda tangan digital Teknisi.');
      }

      const res = await createMut.mutateAsync({
        request_date: effectiveDate,
        shift: effectiveShift,
        shift_code: shiftNumberToCode(effectiveShift),
        shift_label: shiftLabel,
        technician_id: technicianId || null,
        technician_name: technicianName.trim(),
        ref_mode: refMode,
        ref_type: refType,
        ref_wo_id: refWoId,
        ref_pm_plan_id: refPmPlanId,
        ref_pm_history_id: refPmHistoryId,
        wo_pm_number: woPmNumber.trim(),
        tech_signature_path: uploadedSig.storagePath,
        tech_signature_url: uploadedSig.publicUrl,
        items: parsedItems,
        draft_id: activeDraftId,
      });

      prLocalDraft.clearDraft();
      resetForm();
      setBanner({
        text: `Permintaan ${res.request_code} (${res.item_count} item) berhasil dikirim.`,
        createdId: res.id,
      });
    } catch (err: unknown) {
      if (await handleSubmitNetworkError(err, () => prLocalDraft.saveNow())) {
        setFormError(OFFLINE_SUBMIT_SAFE_MESSAGE);
        return;
      }
      setFormError(err instanceof Error ? err.message : 'Gagal mengirim permintaan barang baru.');
    } finally {
      setSubmitting(false);
    }
  };

  // Unique technicians for history filter dropdown
  const historyTechOptions = useMemo(() => {
    const names = new Set<string>();
    requests.forEach((r) => {
      if (r.technician_name) names.add(r.technician_name.trim());
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'id'));
  }, [requests]);

  // Filtered & sorted history list
  const filteredRequests = useMemo(() => {
    const q = historyKeyword.trim().toLowerCase();
    const list = requests.filter((rec) => {
      if (historyShiftFilter !== 'all' && String(rec.shift) !== historyShiftFilter) return false;
      if (
        historyTechFilter !== 'all' &&
        rec.technician_name.trim().toLowerCase() !== historyTechFilter.toLowerCase()
      ) {
        return false;
      }
      if (historyDateFilter) {
        const createdWibDate = toWibIsoDateFromIso(rec.created_at);
        if (rec.request_date !== historyDateFilter && createdWibDate !== historyDateFilter) {
          return false;
        }
      }

      const highestPrio = getHighestPriority(rec.items);
      if (historyPriorityFilter !== 'all' && highestPrio !== historyPriorityFilter) {
        return false;
      }

      const normStatus = normalizeDisplayStatus(rec.status);
      if (historyStatusFilter !== 'all' && normStatus !== historyStatusFilter) {
        return false;
      }

      if (!q) return true;
      const inHeader =
        rec.request_code.toLowerCase().includes(q) ||
        rec.technician_name.toLowerCase().includes(q) ||
        rec.wo_pm_number.toLowerCase().includes(q) ||
        rec.shift_label.toLowerCase().includes(q) ||
        rec.coordinator_name.toLowerCase().includes(q);
      if (inHeader) return true;
      return rec.items.some(
        (it) =>
          it.nama_spek.toLowerCase().includes(q) ||
          it.part_no_merk.toLowerCase().includes(q) ||
          it.mesin_unit.toLowerCase().includes(q) ||
          it.admin_pr_status.toLowerCase().includes(q) ||
          it.keterangan.toLowerCase().includes(q)
      );
    });

    if (!historySortState) return list;
    const prioRank = (p: NewItemPriority) => (p === 'Emergency' ? 2 : 1);
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (historySortState.key === 'created_at') {
        cmp = naturalCompare(a.created_at || a.request_code, b.created_at || b.request_code);
      } else if (historySortState.key === 'shift') {
        cmp = naturalCompare(Number(a.shift || 0), Number(b.shift || 0));
      } else if (historySortState.key === 'technician') {
        cmp = naturalCompare(a.technician_name || '', b.technician_name || '');
      } else if (historySortState.key === 'wo_pm') {
        cmp = naturalCompare(a.wo_pm_number || '', b.wo_pm_number || '');
      } else if (historySortState.key === 'items') {
        const itemsA = a.items.map((it) => it.nama_spek).join(', ');
        const itemsB = b.items.map((it) => it.nama_spek).join(', ');
        cmp = naturalCompare(itemsA, itemsB);
      } else if (historySortState.key === 'priority') {
        cmp = naturalCompare(
          prioRank(getHighestPriority(a.items)),
          prioRank(getHighestPriority(b.items))
        );
      } else if (historySortState.key === 'status') {
        cmp = naturalCompare(
          normalizeDisplayStatus(a.status),
          normalizeDisplayStatus(b.status)
        );
      }
      return applySortDirection(cmp, historySortState.dir);
    });
  }, [
    requests,
    historyKeyword,
    historyDateFilter,
    historyShiftFilter,
    historyTechFilter,
    historyPriorityFilter,
    historyStatusFilter,
    historySortState,
  ]);

  const waitingVerifyCount = useMemo(() => {
    const localCount = requests.filter((r) => r.status === 'Menunggu Verifikasi').length;
    return Math.max(localCount, pendingVerifyCountServer);
  }, [requests, pendingVerifyCountServer]);

  const toggleExpandRow = (id: string) => {
    setExpandedRows((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleResumeDraftRow = (rec: NewItemPrRecord) => {
    if (rec.draft_payload && typeof rec.draft_payload === 'object') {
      hydrateFromDraftPayload(rec.id, rec.draft_payload, {
        id: rec.technician_id,
        name: rec.technician_name,
      });
      return;
    }
    hydrateFromDraftPayload(
      rec.id,
      {
        technicianId: rec.technician_id,
        technicianName: rec.technician_name,
        refMode: rec.ref_mode,
        refType: rec.ref_type,
        refWoId: rec.ref_wo_id,
        refPmPlanId: rec.ref_pm_plan_id,
        refPmHistoryId: rec.ref_pm_history_id,
        woPmNumber: rec.wo_pm_number,
        lines: rec.items,
      },
      { id: rec.technician_id, name: rec.technician_name }
    );
  };

  const handleRadialAction = async (
    record: NewItemPrRecord,
    action: NewItemPrRadialActionKey
  ) => {
    if (action === 'pdf') {
      setPrintRecord(record);
      return;
    }
    if (action === 'view') {
      setDetailRecord(record);
      return;
    }
    if (action === 'edit') {
      if (record.status === 'DRAFT') {
        handleResumeDraftRow(record);
        return;
      }
      const perm = evaluateEditPermission(record, currentUser?.role, currentUser?.id);
      if (!perm.canEdit) {
        alert(perm.reason || 'Akses edit terkunci.');
        return;
      }
      setEditRecord(record);
      return;
    }
    if (action === 'verify') {
      if (!canVerify || record.status === 'DRAFT') return;
      setVerifyRecord(record);
      return;
    }
    if (action === 'delete') {
      if (!isAdmin) return;
      if (
        !window.confirm(
          `Hapus permanen permintaan "${record.request_code}" (${record.technician_name})?`
        )
      ) {
        return;
      }
      try {
        await deleteMut.mutateAsync(record.id);
        setBanner({ text: `Permintaan ${record.request_code} berhasil dihapus.` });
      } catch (err: unknown) {
        alert(err instanceof Error ? err.message : 'Gagal menghapus data.');
      }
    }
  };

  const secItems: SecBarItem[] = newPrPerm.filterSecItems([
    ...(canCreate
      ? [
          {
            id: 'input',
            label: 'Input Permintaan',
            icon: 'document' as const,
            badge: lines.length,
            badgeTone: 'gold' as const,
          },
        ]
      : []),
    {
      id: 'history',
      label: 'History Permintaan',
      icon: 'list',
      badge: waitingVerifyCount > 0 ? waitingVerifyCount : requests.length || undefined,
      badgeTone: waitingVerifyCount > 0 ? 'waspada' : 'normal',
    },
  ]);

  useEffect(() => {
    if (secItems.length > 0 && !secItems.some((it) => it.id === section)) {
      setSection(secItems[0].id as SectionKey);
    }
  }, [secItems, section]);

  const radialEditPerm = radialState
    ? radialState.record.status === 'DRAFT'
      ? { canEdit: canCreate, reason: '' }
      : evaluateEditPermission(radialState.record, currentUser?.role, currentUser?.id)
    : { canEdit: false, reason: '' };

  const newlyCreatedRecord = useMemo(
    () => (banner?.createdId ? requests.find((r) => r.id === banner.createdId) || null : null),
    [banner, requests]
  );

  return (
    <div className="w-full px-4 sm:px-5 py-4 pb-10">
      <div className="flex flex-col lg:flex-row items-start gap-4">
        <SecondarySidebar
          title="Barang Baru"
          items={secItems}
          activeItemId={section}
          onSelect={(id) => setSection(id as SectionKey)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((p) => !p)}
          footer={
            <div className="flex items-center justify-between">
              <span>Server WIB</span>
              <span className="font-mono font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
                {wibTimeShort}
              </span>
            </div>
          }
        />

        <div className="flex-1 min-w-0 w-full space-y-4">
          {/* Accurate Online-style 2-Tab Workspace Bar ("Input Permintaan" | "History Permintaan") */}
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 px-3 sm:px-4 flex flex-wrap items-center justify-between gap-2">
            <nav aria-label="Tab Permintaan Barang Baru" className="flex items-center gap-1">
              {canCreate && (
                <button
                  type="button"
                  onClick={() => setSection('input')}
                  className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 cursor-pointer ${
                    section === 'input'
                      ? 'border-amber-500 dark:border-[#f59e0b] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-[#f59e0b]/12'
                      : 'border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-slate-100 dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <FlaticonIcon
                    name="document"
                    variant={section === 'input' ? 'sr' : 'rr'}
                    size="xs"
                  />
                  <span>Input Permintaan</span>
                  {activeDraftId && (
                    <span className="px-1.5 py-0.5 rounded-full text-[9px] font-mono mieruka-pill-waspada">
                      DRAFT
                    </span>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => setSection('history')}
                className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 cursor-pointer ${
                  section === 'history'
                    ? 'border-amber-500 dark:border-[#f59e0b] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-[#f59e0b]/12'
                    : 'border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-slate-100 dark:hover:bg-white/[0.08]'
                }`}
              >
                <FlaticonIcon
                  name="list"
                  variant={section === 'history' ? 'sr' : 'rr'}
                  size="xs"
                />
                <span>History Permintaan</span>
                {waitingVerifyCount > 0 ? (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold tabular-nums bg-red-500 text-white">
                    {waitingVerifyCount}
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums bg-slate-100/80 dark:bg-white/[0.05] text-[#475569] dark:text-slate-400">
                    {requests.length}
                  </span>
                )}
              </button>
            </nav>

            <div className="py-1.5 flex flex-wrap items-center gap-2 text-[11px] text-[#475569] dark:text-slate-400">
              {section === 'input' && (
                <LocalDraftBadge
                  hasDraft={prLocalDraft.hasDraft}
                  lastSavedAt={prLocalDraft.lastSavedAt}
                  onResetDraft={handleResetPrDraft}
                  compact
                />
              )}
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                {isSynced ? `WIB ${wibTimeShort}` : 'Sinkronisasi...'}
              </span>
              <span className="font-mono hidden sm:inline">{shiftLabel}</span>
            </div>
          </div>

          {banner && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/35 text-xs text-emerald-700 dark:text-emerald-300 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium">
                <FlaticonIcon name="check-circle" variant="sr" size="md" />
                <span>{banner.text}</span>
              </div>
              <div className="flex items-center gap-2">
                {newlyCreatedRecord && (
                  <TactileButton
                    variant="gold"
                    icon="print"
                    iconVariant="sr"
                    onClick={() => setPrintRecord(newlyCreatedRecord)}
                    className="px-3 py-1.5 text-xs"
                  >
                    Export PDF
                  </TactileButton>
                )}
                <button
                  type="button"
                  onClick={() => setBanner(null)}
                  className="text-[11px] text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white px-2 py-1 cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* TAB 1: INPUT PERMINTAAN                                        */}
          {/* ============================================================== */}
          {section === 'input' && canCreate && (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-xl font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                  Form Permintaan Pembelian Barang Baru
                </h1>

                <div className="flex flex-wrap items-center gap-2">
                  <TactileButton
                    variant="secondary"
                    icon="clock"
                    disabled={savingDraft}
                    onClick={() => void saveNewItemDraftNow(false)}
                    className="px-3.5 py-2 text-xs"
                  >
                    {savingDraft ? 'Menyimpan Draft...' : 'Simpan Draft'}
                  </TactileButton>
                  <TactileButton
                    type="submit"
                    variant="gold"
                    disabled={submitting}
                    icon="disk"
                    iconVariant="sr"
                    className="px-4 py-2 text-xs font-semibold"
                  >
                    {submitting ? 'Mengirim...' : 'Kirim Permintaan'}
                  </TactileButton>
                </div>
              </div>

              {/* Header Form 4 Field */}
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
                <div>
                  <ShiftTechnicianSelector
                    mode="single"
                    required
                    label="Nama Teknisi"
                    value={technicianId}
                    onChange={(id, tech) => {
                      setSelectedTechId(id || null);
                      setSelectedTechName(tech?.nama || '');
                      setTabDirty(parentTab.id, true);
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block">
                    Shift / Jam
                  </label>
                  {isAdmin ? (
                    <div className="flex items-center gap-1.5">
                      {[1, 2, 3].map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setAdminShiftOverride(s)}
                          className={`flex-1 py-2 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                            effectiveShift === s
                              ? 'luxury-btn-gold border-[#F3DC99]/40'
                              : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
                          }`}
                        >
                          Shift {s}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono text-amber-800 dark:text-amber-300 flex items-center justify-between">
                      <span>{shiftLabel}</span>
                      <FlaticonIcon name="lock" size="xs" className="text-slate-500 dark:text-slate-400" />
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block">
                    Tanggal Pengajuan
                  </label>
                  {isAdmin ? (
                    <input
                      type="date"
                      value={effectiveDate}
                      onChange={(e) => setAdminDateOverride(e.target.value)}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono tabular-nums"
                    />
                  ) : (
                    <div className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc] flex items-center justify-between">
                      <span>{effectiveDate}</span>
                      <FlaticonIcon name="calendar-check" size="xs" className="text-slate-500 dark:text-slate-400" />
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">
                      No. WO / PM (jika ada)
                    </label>
                    <div className="inline-flex rounded-lg bg-slate-50 dark:bg-[#0b1220] p-0.5 border border-slate-200 dark:border-slate-700/60">
                      <button
                        type="button"
                        onClick={() => {
                          setRefMode('manual');
                          setRefType('');
                          setRefWoId(null);
                          setRefPmPlanId(null);
                          setRefPmHistoryId(null);
                        }}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold cursor-pointer ${
                          refMode === 'manual'
                            ? 'bg-[#f59e0b] text-[#0B0D12]'
                            : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
                        }`}
                      >
                        Manual
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRefMode('auto');
                          setWoPickerOpen(true);
                        }}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold cursor-pointer ${
                          refMode === 'auto'
                            ? 'bg-[#f59e0b] text-[#0B0D12]'
                            : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
                        }`}
                      >
                        Pilih WO/PM
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={woPmNumber}
                      readOnly={refMode === 'auto'}
                      onClick={() => {
                        if (refMode === 'auto') setWoPickerOpen(true);
                      }}
                      onChange={(e) => {
                        setWoPmNumber(e.target.value);
                        setTabDirty(parentTab.id, true);
                      }}
                      placeholder={
                        refMode === 'auto'
                          ? 'Klik untuk pilih dari WO / PM'
                          : 'Ketik No. WO / PM (opsional)'
                      }
                      className={`luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono ${
                        refMode === 'auto' ? 'cursor-pointer border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300' : ''
                      }`}
                    />
                    {refMode === 'auto' && (
                      <button
                        type="button"
                        onClick={() => setWoPickerOpen(true)}
                        aria-label="Buka daftar WO / PM"
                        className="luxury-tactile px-2.5 py-2 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 cursor-pointer shrink-0"
                      >
                        <FlaticonIcon name="search" size="xs" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Tabel Item Barang 11 Kolom + Cek Cepat Anti-Duplikat Master Gudang */}
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-2 bg-slate-100/60 dark:bg-[#1e293b]/60">
                  <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums">
                    Item Permintaan ({lines.length} baris)
                  </span>
                  <TactileButton
                    variant="secondary"
                    icon="plus"
                    onClick={addLine}
                    className="px-3 py-1.5 text-xs"
                  >
                    + Tambah Baris
                  </TactileButton>
                </div>

                <div className="overflow-x-auto lenis-scroller">
                  <table className="w-full min-w-[1260px] text-xs border-collapse">
                    <thead className="bg-slate-100 dark:bg-[#1e293b] text-[#475569] dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/60">
                      <tr>
                        <th className="px-2 py-2.5 text-center w-9 font-semibold">No</th>
                        <th className="px-2 py-2.5 text-left min-w-[260px] font-semibold">
                          Nama Sparepart &amp; Spesifikasi Teknis
                        </th>
                        <th className="px-2 py-2.5 text-left w-36 font-semibold">Part No. / Merek</th>
                        <th className="px-2 py-2.5 text-left w-48 font-semibold">Mesin / Unit</th>
                        <th className="px-2 py-2.5 text-left w-32 font-semibold">Jenis kebutuhan</th>
                        <th className="px-2 py-2.5 text-center w-20 font-semibold">Qty Diminta</th>
                        <th className="px-2 py-2.5 text-left w-24 font-semibold">Satuan</th>
                        <th className="px-2 py-2.5 text-left w-28 font-semibold">Prioritas</th>
                        <th className="px-2 py-2.5 text-center w-28 font-semibold">Foto info ke grup</th>
                        <th className="px-2 py-2.5 text-left w-40 font-semibold">
                          isi sudah diajukan (admin)
                        </th>
                        <th className="px-2 py-2.5 text-left w-44 font-semibold">Keterangan</th>
                        <th className="px-2 py-2.5 text-center w-10" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                      {lines.map((line, idx) => {
                        const similarMatches = similarMatchesMap.get(line.key) ?? [];
                        return (
                          <tr key={line.key} className="align-top hover:bg-slate-50 dark:hover:bg-white/[0.015]">
                            <td className="px-2 py-2.5 text-center font-mono text-[#475569] dark:text-slate-400 tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="px-1.5 py-2 space-y-1">
                              <input
                                type="text"
                                value={line.nama_spek}
                                onChange={(e) => updateLine(line.key, { nama_spek: e.target.value })}
                                placeholder="Mechanical Seal Pompa Chilled Water CHWP-02 (Dia. Shaft 45 mm, SiC/SiC/Viton)"
                                className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                              />
                              {similarMatches.map((m) => (
                                <div
                                  key={m.sparepart.id}
                                  className="text-[10px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/15 border border-amber-500/25 rounded-md px-2 py-1 flex items-start gap-1.5 leading-snug"
                                >
                                  <FlaticonIcon
                                    name="triangle-warning"
                                    variant="sr"
                                    size="xs"
                                    className="text-amber-700 dark:text-amber-400 mt-0.5 shrink-0"
                                  />
                                  <span>
                                    Item serupa sudah terdaftar di Gudang:{' '}
                                    <strong className="font-mono text-amber-800 dark:text-amber-300">
                                      {m.sparepart.part_code}
                                    </strong>{' '}
                                    - {m.sparepart.part_name}, Stok:{' '}
                                    <strong className="tabular-nums text-[#0f172a] dark:text-white">
                                      {m.sparepart.current_stock} {m.sparepart.unit}
                                    </strong>
                                  </span>
                                </div>
                              ))}
                            </td>
                            <td className="px-1.5 py-2">
                              <input
                                type="text"
                                value={line.part_no_merk}
                                onChange={(e) =>
                                  updateLine(line.key, { part_no_merk: e.target.value })
                                }
                                placeholder="Burgmann MG1-45"
                                className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                              />
                            </td>
                            <td className="px-1.5 py-2">
                              <EquipmentHybridInput
                                assets={assets}
                                value={line.mesin_unit}
                                assetId={line.asset_id}
                                onChange={(mesin_unit, asset_id) =>
                                  updateLine(line.key, { mesin_unit, asset_id })
                                }
                              />
                            </td>
                            <td className="px-1.5 py-2">
                              <SearchableSelect
                                value={line.jenis_kebutuhan}
                                onChange={(val) =>
                                  updateLine(line.key, { jenis_kebutuhan: val })
                                }
                                className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs"
                              >
                                {JENIS_KEBUTUHAN_OPTIONS.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </SearchableSelect>
                            </td>
                            <td className="px-1.5 py-2">
                              <input
                                type="number"
                                min="0.001"
                                step="any"
                                value={line.qty_diminta}
                                onChange={(e) =>
                                  updateLine(line.key, { qty_diminta: e.target.value })
                                }
                                className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs text-center font-mono tabular-nums"
                              />
                            </td>
                            <td className="px-1.5 py-2">
                              <input
                                list="fpb-main-satuan-list"
                                value={line.satuan}
                                onChange={(e) => updateLine(line.key, { satuan: e.target.value })}
                                placeholder="Pcs"
                                className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs"
                              />
                            </td>
                            <td className="px-1.5 py-2">
                              <SearchableSelect
                                value={line.prioritas}
                                onChange={(val) =>
                                  updateLine(line.key, {
                                    prioritas: val as NewItemPriority,
                                  })
                                }
                                className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs"
                              >
                                {PRIORITAS_OPTIONS.map((p) => (
                                  <option key={p} value={p}>
                                    {p}
                                  </option>
                                ))}
                              </SearchableSelect>
                            </td>
                            <td className="px-1.5 py-2">
                              <div className="flex items-center justify-center gap-1 bg-slate-50 dark:bg-[#0b1220] p-0.5 rounded-lg border border-slate-200 dark:border-slate-700/60">
                                {(['Sudah', 'Belum'] as const).map((opt) => (
                                  <button
                                    key={opt}
                                    type="button"
                                    onClick={() => updateLine(line.key, { foto_info_grup: opt })}
                                    className={`flex-1 px-1.5 py-1 rounded-md text-[10px] font-semibold cursor-pointer transition-colors ${
                                      line.foto_info_grup === opt
                                        ? opt === 'Sudah'
                                          ? 'bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40'
                                          : 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/40'
                                        : 'text-slate-500 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-slate-100'
                                    }`}
                                  >
                                    {opt}
                                  </button>
                                ))}
                              </div>
                            </td>
                            <td className="px-1.5 py-2">
                              <input
                                type="text"
                                value={line.admin_pr_status}
                                disabled={!isAdmin}
                                onChange={(e) =>
                                  updateLine(line.key, { admin_pr_status: e.target.value })
                                }
                                placeholder={isAdmin ? 'No. PR / Status' : 'Diisi Admin'}
                                className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs disabled:opacity-40 disabled:cursor-not-allowed"
                              />
                            </td>
                            <td className="px-1.5 py-2">
                              <input
                                type="text"
                                value={line.keterangan}
                                onChange={(e) =>
                                  updateLine(line.key, { keterangan: e.target.value })
                                }
                                placeholder="Unit stop, seal bocor"
                                className="luxury-input w-full px-2 py-1.5 rounded-lg text-xs"
                              />
                            </td>
                            <td className="px-1.5 py-2 text-center">
                              <button
                                type="button"
                                disabled={lines.length <= 1}
                                onClick={() => removeLine(line.key)}
                                aria-label="Hapus baris"
                                className="w-7 h-7 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] hover:bg-red-500/20 text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-300 inline-flex items-center justify-center cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                              >
                                <FlaticonIcon name="trash" size="xs" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <datalist id="fpb-main-satuan-list">
                    {satuanList.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>
              </div>

              {/* Tanda Tangan Digital Teknisi */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                <NewItemSignaturePad
                  ref={techSigRef}
                  label="Diajukan oleh — TTD Teknisi"
                  signerName={technicianName || currentUser?.full_name}
                  required
                  allowImageUpload={isAdmin}
                  height={132}
                  onStateChange={handleTechSigStateChange}
                />

                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 flex flex-col justify-between gap-3 min-h-[196px]">
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                      Diperiksa &amp; Diajukan oleh — Koordinator
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Jika belum selesai hingga batas akhir shift, pengisian tersimpan otomatis sebagai DRAFT milik shift aktif.
                    </p>
                  </div>

                  {formError && (
                    <div className="p-3 rounded-xl mieruka-pill-kritis text-xs font-medium flex items-center gap-2">
                      <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
                      <span>{formError}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700/60">
                    <TactileButton
                      variant="secondary"
                      onClick={resetForm}
                      icon="refresh"
                      className="px-3.5 py-2 text-xs"
                    >
                      Reset
                    </TactileButton>
                    <TactileButton
                      type="submit"
                      variant="gold"
                      disabled={submitting}
                      icon="check"
                      iconVariant="sr"
                      className="px-5 py-2 text-xs font-semibold"
                    >
                      {submitting ? 'Mengirim...' : 'Submit Permintaan'}
                    </TactileButton>
                  </div>
                </div>
              </div>
            </form>
          )}

          {/* ============================================================== */}
          {/* TAB 2: HISTORY PERMINTAAN (LENGKAP, EXPANDABLE & FILTER LENGKAP)*/}
          {/* ============================================================== */}
          {section === 'history' && (
            <div className="space-y-4">
              {/* Header & Multi-Filter Bar */}
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                      History Permintaan Barang Baru
                    </h2>
                    <p className="text-xs text-[#475569] dark:text-slate-400 tabular-nums">
                      Menampilkan {filteredRequests.length} dari {requests.length} dokumen ·{' '}
                      <span className="text-amber-800 dark:text-amber-300">{waitingVerifyCount} Menunggu Verifikasi</span>
                    </p>
                  </div>

                  {canCreate && (
                    <TactileButton
                      variant="gold"
                      icon="plus"
                      iconVariant="sr"
                      onClick={() => setSection('input')}
                      className="px-3.5 py-2 text-xs font-semibold"
                    >
                      Input Permintaan Baru
                    </TactileButton>
                  )}
                </div>

                {/* 6 Filter Pencarian: Kata Kunci Barang, Tanggal, Shift, Nama Teknisi, Prioritas, Status */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5">
                  <div className="relative">
                    <FlaticonIcon
                      name="search"
                      size="xs"
                      className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5 pointer-events-none"
                    />
                    <input
                      type="text"
                      value={historyKeyword}
                      onChange={(e) => setHistoryKeyword(e.target.value)}
                      placeholder="Kata kunci barang, PR, WO/PM"
                      className="luxury-input w-full pl-8 pr-3 py-2 rounded-xl text-xs"
                    />
                  </div>

                  <input
                    type="date"
                    value={historyDateFilter}
                    onChange={(e) => setHistoryDateFilter(e.target.value)}
                    aria-label="Filter Tanggal"
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                  />

                  <SearchableSelect
                    value={historyShiftFilter}
                    onChange={(val) =>
                      setHistoryShiftFilter(val as 'all' | '1' | '2' | '3')
                    }
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="all">Semua Shift</option>
                    <option value="1">Shift 1</option>
                    <option value="2">Shift 2</option>
                    <option value="3">Shift 3</option>
                  </SearchableSelect>

                  <SearchableSelect
                    value={historyTechFilter}
                    onChange={(val) => setHistoryTechFilter(val)}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="all">Semua Teknisi</option>
                    {historyTechOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </SearchableSelect>

                  <SearchableSelect
                    value={historyPriorityFilter}
                    onChange={(val) =>
                      setHistoryPriorityFilter(val as 'all' | NewItemPriority)
                    }
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="all">Semua Prioritas</option>
                    <option value="Normal">Normal</option>
                    <option value="Urgent">Urgent</option>
                    <option value="Emergency">Emergency</option>
                  </SearchableSelect>

                  <SearchableSelect
                    value={historyStatusFilter}
                    onChange={(val) => setHistoryStatusFilter(val)}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="all">Semua Status</option>
                    <option value="Menunggu Verifikasi">Menunggu Verifikasi</option>
                    <option value="Diproses PR">Diproses PR</option>
                    <option value="Selesai">Selesai</option>
                    <option value="DRAFT">DRAFT</option>
                    <option value="Ditolak">Ditolak</option>
                  </SearchableSelect>
                </div>
              </div>

              {/* Tabel History Permintaan */}
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-hidden">
                <div className="overflow-x-auto lenis-scroller">
                  <table className="w-full min-w-[1100px] text-xs text-left border-collapse">
                    <thead className="bg-slate-100 dark:bg-[#1e293b] text-[#475569] dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/60">
                      <tr>
                        <PmSortableTh
                          label="Tanggal & Jam Input"
                          sortKey="created_at"
                          activeSort={historySortState}
                          onSort={handleHistorySort}
                          className="px-3.5 py-2.5 font-semibold w-44"
                        />
                        <PmSortableTh
                          label="Shift"
                          sortKey="shift"
                          activeSort={historySortState}
                          onSort={handleHistorySort}
                          className="px-3 py-2.5 font-semibold w-24"
                        />
                        <PmSortableTh
                          label="Nama Teknisi"
                          sortKey="technician"
                          activeSort={historySortState}
                          onSort={handleHistorySort}
                          className="px-3 py-2.5 font-semibold w-40"
                        />
                        <PmSortableTh
                          label="No. WO / PM"
                          sortKey="wo_pm"
                          activeSort={historySortState}
                          onSort={handleHistorySort}
                          className="px-3 py-2.5 font-semibold w-36"
                        />
                        <PmSortableTh
                          label="Barang yang Diminta"
                          sortKey="items"
                          activeSort={historySortState}
                          onSort={handleHistorySort}
                          className="px-3 py-2.5 font-semibold min-w-[290px]"
                        />
                        <PmSortableTh
                          label="Prioritas"
                          sortKey="priority"
                          activeSort={historySortState}
                          onSort={handleHistorySort}
                          align="center"
                          className="px-3 py-2.5 font-semibold w-28"
                        />
                        <PmSortableTh
                          label="Status Pengajuan"
                          sortKey="status"
                          activeSort={historySortState}
                          onSort={handleHistorySort}
                          className="px-3 py-2.5 font-semibold w-44"
                        />
                        <th className="px-3 py-2.5 font-semibold text-center w-20">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                      {loadingRequests ? (
                        <tr>
                          <td colSpan={8} className="p-4">
                            <SkeletonTableRows rows={5} />
                          </td>
                        </tr>
                      ) : filteredRequests.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                            Tidak ada data permintaan barang baru yang sesuai filter.
                          </td>
                        </tr>
                      ) : (
                        filteredRequests.map((rec) => {
                          const isExpanded = Boolean(expandedRows[rec.id]);
                          const highestPriority = getHighestPriority(rec.items);
                          const displayStatus = normalizeDisplayStatus(rec.status);
                          const editPerm = evaluateEditPermission(
                            rec,
                            currentUser?.role,
                            currentUser?.id
                          );
                          const isRadialOpenForRow = radialState?.record.id === rec.id;

                          return (
                            <React.Fragment key={rec.id}>
                              <tr className="hover:bg-slate-50 dark:hover:bg-white/[0.02] transition-colors align-top">
                                <td className="px-3.5 py-3">
                                  <div className="font-mono font-medium text-[#0f172a] dark:text-[#f8fafc] tabular-nums">
                                    {formatWibDateTimeFromIso(rec.created_at)}
                                  </div>
                                  <div className="text-[10px] font-mono text-amber-700 dark:text-amber-300 mt-0.5">
                                    {rec.request_code}
                                  </div>
                                </td>

                                <td className="px-3 py-3">
                                  <span className="px-2 py-0.5 rounded-md bg-slate-100/80 dark:bg-white/[0.05] border border-slate-200 dark:border-slate-700/60 font-mono font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                                    Shift {rec.shift}
                                  </span>
                                </td>

                                <td className="px-3 py-3">
                                  <div className="font-medium text-[#0f172a] dark:text-[#f8fafc]">
                                    {rec.technician_name}
                                  </div>
                                  {rec.coordinator_name && (
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-[150px]">
                                      Koord: {rec.coordinator_name}
                                    </div>
                                  )}
                                </td>

                                <td className="px-3 py-3 font-mono text-slate-700 dark:text-slate-200">
                                  {rec.wo_pm_number ? (
                                    <span className="inline-flex items-center gap-1">
                                      {rec.ref_type && (
                                        <span className="px-1.5 py-0.5 rounded bg-slate-100/80 dark:bg-white/[0.05] text-[10px] text-amber-700 dark:text-amber-300">
                                          {rec.ref_type}
                                        </span>
                                      )}
                                      <span>{rec.wo_pm_number}</span>
                                    </span>
                                  ) : (
                                    <span className="text-slate-400 dark:text-slate-500">-</span>
                                  )}
                                </td>

                                {/* Kolom Barang yang Diminta (daftar ringkas per baris + Expandable Detail) */}
                                <td className="px-3 py-3">
                                  <button
                                    type="button"
                                    onClick={() => toggleExpandRow(rec.id)}
                                    className="w-full text-left group cursor-pointer space-y-1"
                                  >
                                    {rec.items.length === 0 ? (
                                      <span className="text-slate-500 dark:text-slate-400 italic">
                                        (Draft tanpa baris barang)
                                      </span>
                                    ) : (
                                      <div className="space-y-0.5">
                                        {rec.items.slice(0, 3).map((it) => (
                                          <div
                                            key={it.id}
                                            className="flex items-center justify-between gap-2 text-xs"
                                          >
                                            <span className="text-[#0f172a] dark:text-[#f8fafc] group-hover:text-amber-700 dark:group-hover:text-[#F3DC99] truncate max-w-[230px]">
                                              • {it.nama_spek}
                                            </span>
                                            <span className="font-mono tabular-nums text-[#475569] dark:text-slate-400 shrink-0">
                                              {it.qty_diminta} {it.satuan}
                                            </span>
                                          </div>
                                        ))}
                                        {rec.items.length > 3 && (
                                          <div className="text-[10px] text-amber-700 dark:text-amber-300">
                                            +{rec.items.length - 3} item lainnya...
                                          </div>
                                        )}
                                      </div>
                                    )}

                                    <div className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300 pt-0.5">
                                      <FlaticonIcon
                                        name={isExpanded ? 'angle-small-down' : 'angle-small-right'}
                                        size="xs"
                                      />
                                      <span>
                                        {isExpanded
                                          ? 'Sembunyikan detail item & No. PR'
                                          : `Lihat ${rec.items.length} detail item & No. PR`}
                                      </span>
                                    </div>
                                  </button>
                                </td>

                                <td className="px-3 py-3 text-center">
                                  <StatusBadge
                                    tone={newItemPriorityTone(highestPriority)}
                                    label={highestPriority}
                                  />
                                </td>

                                <td className="px-3 py-3 space-y-1">
                                  <StatusBadge
                                    tone={newItemStatusTone(rec.status)}
                                    label={displayStatus}
                                  />
                                  {rec.status === 'DRAFT' && canCreate && (
                                    <div>
                                      <button
                                        type="button"
                                        onClick={() => handleResumeDraftRow(rec)}
                                        className="mt-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 text-[10px] font-semibold hover:bg-[#D4AF37] hover:text-[#0B0D12] cursor-pointer transition-colors"
                                      >
                                        Lanjutkan Draft
                                      </button>
                                    </div>
                                  )}
                                  {!isAdmin && rec.status !== 'DRAFT' && (
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                      {editPerm.canEdit
                                        ? `Edit ${rec.edit_count}/1`
                                        : 'Terkunci (Read-Only)'}
                                    </div>
                                  )}
                                </td>

                                <td className="px-3 py-3 text-center">
                                  <button
                                    type="button"
                                    aria-label={`Menu aksi ${rec.request_code}`}
                                    onClick={(e) => {
                                      const rect = e.currentTarget.getBoundingClientRect();
                                      setRadialState({
                                        record: rec,
                                        centerX: rect.left + rect.width / 2,
                                        centerY: rect.top + rect.height / 2,
                                      });
                                    }}
                                    className={`luxury-tactile w-8 h-8 rounded-full border inline-flex items-center justify-center cursor-pointer transition-colors ${
                                      isRadialOpenForRow
                                        ? 'bg-[#f59e0b] border-[#F3DC99] text-[#0B0D12]'
                                        : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-amber-700 dark:text-amber-300 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55'
                                    }`}
                                  >
                                    <FlaticonIcon name="apps" size="sm" />
                                  </button>
                                </td>
                              </tr>

                              {/* Expandable Detail Row: seluruh item beserta Status Nomor PR & Master Gudang */}
                              {isExpanded && (
                                <tr className="bg-slate-50 dark:bg-[#090B0F]">
                                  <td colSpan={8} className="px-4 py-3 border-t border-slate-200 dark:border-slate-700/60">
                                    <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 overflow-x-auto bg-white dark:bg-[#152033]">
                                      <table className="w-full min-w-[900px] text-xs border-collapse">
                                        <thead className="bg-slate-100 dark:bg-[#1e293b] text-[#475569] dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/60">
                                          <tr>
                                            <th className="px-2.5 py-2 text-center w-9">No</th>
                                            <th className="px-2.5 py-2 text-left">
                                              Nama Sparepart &amp; Spesifikasi Teknis
                                            </th>
                                            <th className="px-2.5 py-2 text-left w-32">
                                              Part No. / Merek
                                            </th>
                                            <th className="px-2.5 py-2 text-left w-36">
                                              Mesin / Unit
                                            </th>
                                            <th className="px-2.5 py-2 text-center w-24">Qty</th>
                                            <th className="px-2.5 py-2 text-center w-24">Prioritas</th>
                                            <th className="px-2.5 py-2 text-center w-24">
                                              Foto Grup
                                            </th>
                                            <th className="px-2.5 py-2 text-left w-44 text-amber-800 dark:text-amber-300">
                                              Status Nomor PR (Admin)
                                            </th>
                                            <th className="px-2.5 py-2 text-left">Keterangan</th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                                          {rec.items.map((it) => (
                                            <tr key={it.id}>
                                              <td className="px-2.5 py-2 text-center font-mono text-[#475569] dark:text-slate-400">
                                                {it.line_no}
                                              </td>
                                              <td className="px-2.5 py-2 text-[#0f172a] dark:text-[#f8fafc] font-medium">
                                                <div>{it.nama_spek}</div>
                                                {it.registered_part_code && (
                                                  <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono mieruka-pill-normal">
                                                    Terdaftar di Gudang: {it.registered_part_code}
                                                  </span>
                                                )}
                                              </td>
                                              <td className="px-2.5 py-2 text-[#475569] dark:text-slate-400">
                                                {it.part_no_merk || '-'}
                                              </td>
                                              <td className="px-2.5 py-2 text-[#475569] dark:text-slate-400">
                                                {it.mesin_unit || '-'}
                                              </td>
                                              <td className="px-2.5 py-2 text-center font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc]">
                                                {it.qty_diminta} {it.satuan}
                                              </td>
                                              <td className="px-2.5 py-2 text-center">
                                                <StatusBadge
                                                  tone={newItemPriorityTone(it.prioritas)}
                                                  label={it.prioritas}
                                                />
                                              </td>
                                              <td className="px-2.5 py-2 text-center">
                                                <StatusBadge
                                                  tone={
                                                    it.foto_info_grup === 'Sudah'
                                                      ? 'normal'
                                                      : 'waspada'
                                                  }
                                                  label={it.foto_info_grup}
                                                />
                                              </td>
                                              <td className="px-2.5 py-2 font-mono font-semibold text-amber-800 dark:text-amber-300">
                                                {it.admin_pr_status || (
                                                  <span className="text-slate-400 dark:text-slate-500 font-normal">
                                                    Belum diisi
                                                  </span>
                                                )}
                                              </td>
                                              <td className="px-2.5 py-2 text-[#475569] dark:text-slate-400">
                                                {it.keterangan || '-'}
                                              </td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Picker WO / PM Mode Auto */}
      <WoPmPickerModal
        open={woPickerOpen}
        onClose={() => setWoPickerOpen(false)}
        onSelect={handleSelectWoPm}
      />

      {/* Radial Action Menu */}
      <NewItemPrRadialActionMenu
        open={Boolean(radialState)}
        anchorRect={
          radialState ? { centerX: radialState.centerX, centerY: radialState.centerY } : null
        }
        canEdit={radialEditPerm.canEdit}
        editDisabledReason={radialEditPerm.reason}
        canVerify={Boolean(canVerify && radialState?.record.status !== 'DRAFT')}
        canDelete={isAdmin}
        onClose={() => setRadialState(null)}
        onAction={(action) => {
          if (radialState) {
            void handleRadialAction(radialState.record, action);
          }
        }}
      />

      {/* Draggable Edit Modal */}
      <NewItemPrEditModal
        open={Boolean(editRecord)}
        record={editRecord}
        isAdmin={isAdmin}
        assets={assets}
        spareparts={spareparts}
        uomUnits={uomUnits}
        onClose={() => setEditRecord(null)}
        onSaved={(msg) => setBanner({ text: msg })}
      />

      {/* Draggable Verify & TTD Koordinator + "+ Daftarkan ke Master Gudang" */}
      <NewItemPrVerifyModal
        open={Boolean(verifyRecord)}
        record={verifyRecord}
        isAdmin={isAdmin}
        defaultCoordinatorName={currentUser?.full_name || ''}
        allowUploadSignature={isAdmin}
        onClose={() => setVerifyRecord(null)}
        onVerified={(msg) => setBanner({ text: msg })}
      />

      {/* Draggable Detail Modal */}
      <NewItemPrDetailModal
        open={Boolean(detailRecord)}
        record={detailRecord}
        onClose={() => setDetailRecord(null)}
        onOpenPrint={(rec) => setPrintRecord(rec)}
      />

      {/* Pixel-Perfect A4 Landscape PDF Export Modal */}
      <NewItemPrPrintModal
        open={Boolean(printRecord)}
        record={printRecord}
        onClose={() => setPrintRecord(null)}
      />
    </div>
  );
};
