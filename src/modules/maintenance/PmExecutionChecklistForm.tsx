import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { isAdminOrSuper, isOperationalRole } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import {
  SearchableSelect,
  type SearchableSelectOption,
} from '../../components/ui/SearchableSelect';
import { buildAssetOption } from '../../lib/selectOptionBuilders';
import {
  PM_FREQUENCY_LIST,
  PM_FREQUENCY_SORT_ORDER,
  type PmCanonicalFrequency,
} from '../../constants/pmFrequencies';
import {
  shiftCodeToNumber,
  shiftNumberToCode,
  useShiftSessionStore,
  type ShiftDraftItem,
} from '../../store/useShiftSessionStore';
import { useServerTime } from '../../hooks/useServerTime';
import {
  guardOfflineSubmit,
  handleSubmitNetworkError,
  isLikelyNetworkError,
  OFFLINE_SUBMIT_SAFE_MESSAGE,
} from '../../hooks/useNetworkStatus';
import { verifyTechnicianSecurityBeforeSave } from '../../hooks/useSecurityGuard';
import {
  useMasterAssetsWithSpecs,
  type MasterAssetFull,
} from '../../hooks/useMasterDatabaseQueries';
import {
  normalizePmFrequencyLabel,
  usePmChecklistTemplates,
  usePmHistories,
  usePmHistoriesByYear,
  usePmPlans,
  usePmScheduleRevisions,
  useSetPmPhotoPolicy,
  useShiftActiveSessionPicIds,
  useSubmitPmExecution,
  useTogglePmItemsEnabled,
  type PmChecklistAnswer,
  type PmFrequency,
  type PmHistoryRecord,
  type PmPlanRecord,
} from '../../hooks/useMaintenanceQueries';
import {
  clampTimeToShiftRange,
  formatShiftRangeLabel,
  getShiftRuleByNumber,
  isTimeWithinShiftRange,
  matchFormToRunningShift,
  normalizeHHMM,
  resolveRunningShiftsFromServerWib,
} from '../../utils/pmShiftTimeRules';
import {
  STANDARD_PM_FREQUENCIES,
  buildCanonicalMesinKunci,
  buildDefaultStandardChecklistAnswers,
  filterChecklistTemplatesForSchedule,
  resolveEffectiveSchedulePhotoPolicy,
} from '../../utils/pmChecklistMatching';
import { processAndUploadPmChecklistPhoto } from '../../utils/pmPhotoProcessor';
import type { PmExecutionReportPayload } from '../../utils/pmExecutionReportPdf';
import {
  computePmDataset,
  formatShortDateId,
  parseIsoToDn,
  weekdayOfDn,
} from '../../utils/pmScheduleEngine';
import { useTabScroll } from '../../components/layout/tabScrollContext';
import { CustomTimePicker } from '../../components/ui/CustomTimePicker';
import {
  PmTechnicianMultiSelect,
  type PmSelectedTechnician,
  type PmTechnicianOption,
} from '../../components/maintenance/PmTechnicianMultiSelect';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import {
  LOCAL_DRAFT_RESTORED_EVENT,
  buildLocalDraftKey,
  clearLocalDraftDirect,
  deleteLocalDraftWithUndo,
  loadLocalDraftDirect,
  saveLocalDraftDirect,
} from '../../hooks/useLocalDraft';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { StickyFormFooter, type ReadinessCheckItem } from '../../components/ui/StickyFormFooter';
import { openImageLightbox } from '../../components/ui/ImageLightbox';
import { MonoCode } from '../../components/ui/MonoCode';
import { FormSkeleton } from '../../components/ui/Skeleton';
import { PmMasterChecklistManager } from './PmMasterChecklistManager';
import { PmExecutionReportPanel } from './PmExecutionReportModal';
import { PmCopyChecklistModal } from './PmCopyChecklistModal';
import { PmAssetPlanEditorModal } from './PmAssetPlanEditorModal';
import { PmItemsToggleSwitch } from '../../components/maintenance/PmItemsToggleSwitch';

interface ActiveMachinePlanGroup {
  frequency: PmCanonicalFrequency;
  plans: PmPlanRecord[];
  primaryPlan: PmPlanRecord;
  isDoneInPeriod: boolean;
  doneDateIso: string | null;
  templateCount: number;
}

function isPlanActiveAndNotDeleted(p: PmPlanRecord): boolean {
  return p.is_active === true && p.is_deleted !== true;
}

function doesPlanBelongToMachine(
  plan: PmPlanRecord,
  asset: MasterAssetFull | null,
  machineName: string,
  lokasi: string
): boolean {
  if (asset) {
    if (plan.asset_id) return plan.asset_id === asset.id;
    return (
      plan.lokasi.trim().toLowerCase() === asset.lokasi.trim().toLowerCase() &&
      plan.mesin.trim().toLowerCase() === asset.asset_name.trim().toLowerCase()
    );
  }
  const cleanName = machineName.trim().toLowerCase();
  if (!cleanName) return false;
  const cleanLok = lokasi.trim().toLowerCase();
  return (
    plan.mesin.trim().toLowerCase() === cleanName &&
    (!cleanLok || plan.lokasi.trim().toLowerCase() === cleanLok)
  );
}

function doesHistoryBelongToMachine(
  h: PmHistoryRecord,
  asset: MasterAssetFull | null,
  machineName: string,
  lokasi: string
): boolean {
  if (h.status === 'DRAFT') return false;
  if (asset) {
    if (h.asset_id) return h.asset_id === asset.id;
    return (
      h.lokasi.trim().toLowerCase() === asset.lokasi.trim().toLowerCase() &&
      h.mesin.trim().toLowerCase() === asset.asset_name.trim().toLowerCase()
    );
  }
  const cleanName = machineName.trim().toLowerCase();
  if (!cleanName) return false;
  const cleanLok = lokasi.trim().toLowerCase();
  return (
    h.mesin.trim().toLowerCase() === cleanName &&
    (!cleanLok || h.lokasi.trim().toLowerCase() === cleanLok)
  );
}

const VALID_PM_FREQ_SET = new Set<string>(PM_FREQUENCY_LIST);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PmExecutionChecklistFormProps {
  draftScopeKey: string;
  machineId?: string;
  machineName?: string;
  assetCode?: string;
  lokasi?: string;
  planId?: string | null;
  targetDate?: string;
  frekuensi?: string;
  serverDraftId?: string;
  onDirtyChange?: (dirty: boolean) => void;
  onCloseRequest?: () => void;
  closeLabel?: string;
  secondaryBackAction?: React.ReactNode;
}

interface LocalStoragePmDraftV2 {
  version: 2;
  savedAtIso: string;
  pmMeta?: {
    machineId: string;
    machineName: string;
    assetCode?: string;
    lokasi?: string;
    planId?: string | null;
    targetDate?: string;
    frekuensi?: string;
  };
  execMesin: string;
  execLokasi: string;
  execFreq: PmFrequency;
  execDate: string;
  execTime?: string;
  execShift: number;
  execSelectedTechs?: PmSelectedTechnician[];
  execPicTechIds: string[];
  execTek1: string;
  execTek2: string;
  execTek3: string;
  execCatatan: string;
  autoWoOnNg: boolean;
  answersByKey: Record<
    string,
    {
      status: 'OK' | 'NG' | '';
      nilai: string;
      ada_temuan: boolean;
      catatan: string;
      foto_path: string;
      foto_url: string;
    }
  >;
}

const LOCAL_DRAFT_PREFIX = 'mtccore_pm_input_draft_v2:';

function isAnswerActualFilled(ans: PmChecklistAnswer): boolean {
  const st = String(ans.status || '').trim().toUpperCase();
  const val = String(ans.nilai ?? '').trim();
  if (ans.tipe === 'ok_ng') {
    return st === 'OK' || st === 'NG';
  }
  if (ans.tipe === 'ok_ng_nilai') {
    return (st === 'OK' || st === 'NG') && val !== '';
  }
  return val !== '';
}

function isAnswerTemuanValid(ans: PmChecklistAnswer): boolean {
  if (!ans.ada_temuan) return true;
  const note = String(ans.catatan || '').trim();
  return note !== '' && note !== '-';
}

export const PmExecutionChecklistForm: React.FC<PmExecutionChecklistFormProps> = ({
  draftScopeKey,
  machineId,
  machineName,
  assetCode,
  lokasi,
  planId,
  targetDate,
  frekuensi,
  serverDraftId,
  onDirtyChange,
  onCloseRequest,
  closeLabel = 'Tutup Tab Ini',
  secondaryBackAction,
}) => {
  const qc = useQueryClient();
  const tabScroll = useTabScroll();
  const currentUser = useTabStore((s) => s.currentUser);
  const openTab = useTabStore((s) => s.openTab);
  const setPendingAssetCardId = useTabStore((s) => s.setPendingAssetCardId);
  const canOperate = isOperationalRole(currentUser?.role);
  const isAdminLevel = isAdminOrSuper(currentUser?.role);

  const shiftRules = useShiftSessionStore((s) => s.rules);
  const activeShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const operationalDate = useShiftSessionStore((s) => s.operationalDate);
  const serverWibDate = useShiftSessionStore((s) => s.serverWibDate);
  const serverWibTimeShort = useShiftSessionStore((s) => s.serverWibTimeShort);
  const activePic = useShiftSessionStore((s) => s.activePic);
  const activeTechnicians = useShiftSessionStore((s) => s.activeTechnicians);
  const activeTechnicianIds = useShiftSessionStore((s) => s.activeTechnicianIds);
  const allMasterTechnicians = useShiftSessionStore((s) => s.allMasterTechnicians);
  const openTeamModal = useShiftSessionStore((s) => s.openTeamModal);
  const registerDraftSaver = useShiftSessionStore((s) => s.registerDraftSaver);
  const unregisterDraftSaver = useShiftSessionStore((s) => s.unregisterDraftSaver);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);

  const { wibDate } = useServerTime(60_000);
  const { data: assets = [], isLoading: loadingAssets } = useMasterAssetsWithSpecs();
  const { data: plans = [], isLoading: loadingPlans } = usePmPlans();
  const { data: templates = [], isLoading: loadingTemplates } = usePmChecklistTemplates();
  const { data: recentHistories = [] } = usePmHistories();
  const { data: revisions = [] } = usePmScheduleRevisions();
  const submitPm = useSubmitPmExecution();
  const setPhotoPolicy = useSetPmPhotoPolicy();
  const togglePmItems = useTogglePmItemsEnabled();

  const machineIdKey = String(machineId || '').trim().toLowerCase();
  const [selectedAssetIdOverride, setSelectedAssetIdOverride] = useState<string | null>(null);
  const [mesinOverride, setMesinOverride] = useState<string | null>(null);
  const [lokasiOverride, setLokasiOverride] = useState<string | null>(null);
  const [freqOverride, setFreqOverride] = useState<PmFrequency | null>(null);
  const [dateOverride, setDateOverride] = useState<string | null>(null);
  const [timeOverride, setTimeOverride] = useState<string | null>(null);
  const [userEditsByKey, setUserEditsByKey] = useState<
    Record<string, Partial<PmChecklistAnswer>>
  >({});

  const initialAsset = useMemo(() => {
    if (machineIdKey && machineIdKey !== 'manual') {
      const matched =
        assets.find((a) => a.id.toLowerCase() === machineIdKey) ||
        assets.find((a) => a.asset_code.toLowerCase() === machineIdKey) ||
        assets.find((a) => a.asset_name.toLowerCase() === machineIdKey) ||
        null;
      if (matched) return matched;
    }
    if (planId) {
      const planMatch = plans.find((p) => p.id === planId);
      if (planMatch?.asset_id) {
        return assets.find((a) => a.id === planMatch.asset_id) || null;
      }
    }
    return null;
  }, [assets, plans, machineIdKey, planId]);

  const isMachineLockedByContext = Boolean(initialAsset);

  // Aset efektif (mendukung mode ganti mesin secara dinamis)
  const resolvedAsset = useMemo(() => {
    if (selectedAssetIdOverride) {
      return assets.find((a) => a.id === selectedAssetIdOverride) || null;
    }
    if (initialAsset) return initialAsset;
    const typed = (mesinOverride ?? machineName ?? '').trim().toLowerCase();
    if (!typed) return null;
    return (
      assets.find((a) => a.status !== 'Disposed' && a.asset_name.trim().toLowerCase() === typed) ||
      assets.find((a) => a.status !== 'Disposed' && a.asset_code.trim().toLowerCase() === typed) ||
      null
    );
  }, [selectedAssetIdOverride, initialAsset, assets, mesinOverride, machineName]);

  const defaultMesin = useMemo(
    () =>
      resolvedAsset?.asset_name ||
      machineName ||
      (machineId && machineId !== 'manual' ? machineId : ''),
    [resolvedAsset, machineName, machineId]
  );

  const defaultLokasi = useMemo(
    () => resolvedAsset?.lokasi || lokasi || 'Mesin LBI 1',
    [resolvedAsset, lokasi]
  );

  const execMesin = mesinOverride ?? defaultMesin;
  const execLokasi = lokasiOverride ?? defaultLokasi;
  const defaultDate = targetDate || operationalDate || wibDate;

  // Tanggal acuan untuk cek status "Sudah Done" pada periode/tanggal terkait
  const referenceScheduleIso = targetDate || dateOverride || defaultDate;
  const referenceScheduleYear = Number(referenceScheduleIso.slice(0, 4)) || 2026;
  const referenceScheduleMonth = Number(referenceScheduleIso.slice(5, 7)) || 12;
  const { data: yearHistories = [] } = usePmHistoriesByYear(referenceScheduleYear);

  const mergedHistories = useMemo(() => {
    const map = new Map<string, PmHistoryRecord>();
    for (const h of recentHistories) map.set(h.id, h);
    for (const h of yearHistories) map.set(h.id, h);
    return Array.from(map.values());
  }, [recentHistories, yearHistories]);

  // Daftar seluruh Plan PM AKTIF (tidak dihapus & tidak dinonaktifkan) milik mesin terpilih
  const activeMachinePlans = useMemo(() => {
    return plans.filter(
      (p) =>
        isPlanActiveAndNotDeleted(p) &&
        doesPlanBelongToMachine(p, resolvedAsset, execMesin, execLokasi)
    );
  }, [plans, resolvedAsset, execMesin, execLokasi]);

  // Kelompokkan Plan PM aktif berdasarkan frekuensi kanonik + evaluasi status "Sudah Done" di periode terkait
  const activePlanGroups = useMemo<ActiveMachinePlanGroup[]>(() => {
    if (activeMachinePlans.length === 0) return [];

    const byFreq = new Map<PmCanonicalFrequency, PmPlanRecord[]>();
    for (const p of activeMachinePlans) {
      const freq = normalizePmFrequencyLabel(p.frekuensi, p.catatan);
      const list = byFreq.get(freq) || [];
      list.push(p);
      byFreq.set(freq, list);
    }

    const refIso = referenceScheduleIso;
    const refMonth = refIso.slice(0, 7);
    const refDn = parseIsoToDn(refIso);
    const refWeekStartDn = refDn !== null ? refDn - (weekdayOfDn(refDn) - 1) : null;
    const refWeekEndDn = refWeekStartDn !== null ? refWeekStartDn + 6 : null;

    // Hitung status Done dari engine jadwal PM khusus 1 mesin (konsisten dengan Jadwal Bulanan & Outstanding)
    const generatedRowsForAsset =
      resolvedAsset !== null
        ? computePmDataset({
            assets: [resolvedAsset],
            plans: activeMachinePlans,
            histories: mergedHistories,
            revisions,
            year: referenceScheduleYear,
            refDateIso: refIso,
          }).generatedRowsByAssetId.get(resolvedAsset.id) || []
        : [];

    const machineHistories = mergedHistories.filter((h) =>
      doesHistoryBelongToMachine(h, resolvedAsset, execMesin, execLokasi)
    );

    const groups: ActiveMachinePlanGroup[] = [];
    for (const [freq, groupPlans] of byFreq.entries()) {
      const primaryPlan =
        (planId ? groupPlans.find((p) => p.id === planId) : undefined) || groupPlans[0];

      // 1) Evaluasi status "Sudah Done" dari GeneratedPmPlanRow
      const freqRows = generatedRowsForAsset.filter((r) => r.frekuensi === freq);
      let isDoneInPeriod = false;
      let doneDateIso: string | null = null;

      const exactDayRows = freqRows.filter((r) => r.finalDateIso === refIso);
      if (exactDayRows.length > 0) {
        if (exactDayRows.every((r) => r.isDone)) {
          isDoneInPeriod = true;
          doneDateIso = exactDayRows[0].actualDateIso || refIso;
        }
      } else if (freq === 'Harian') {
        const sameDayHist = machineHistories.find(
          (h) => normalizePmFrequencyLabel(h.frekuensi, h.catatan) === freq && h.tanggal === refIso
        );
        if (sameDayHist) {
          isDoneInPeriod = true;
          doneDateIso = sameDayHist.tanggal;
        }
      } else if (freq === 'Mingguan' || freq === '2 Mingguan') {
        const weekRows =
          refWeekStartDn !== null && refWeekEndDn !== null
            ? freqRows.filter(
                (r) => r.finalDateDn >= refWeekStartDn && r.finalDateDn <= refWeekEndDn
              )
            : [];
        if (weekRows.length > 0 && weekRows.every((r) => r.isDone)) {
          isDoneInPeriod = true;
          doneDateIso = weekRows[0].actualDateIso || weekRows[0].finalDateIso;
        } else if (refWeekStartDn !== null && refWeekEndDn !== null) {
          const weekHist = machineHistories.find((h) => {
            if (normalizePmFrequencyLabel(h.frekuensi, h.catatan) !== freq) return false;
            const hDn = parseIsoToDn(h.tanggal);
            return hDn !== null && hDn >= refWeekStartDn && hDn <= refWeekEndDn;
          });
          if (weekHist) {
            isDoneInPeriod = true;
            doneDateIso = weekHist.tanggal;
          }
        }
      } else {
        const monthRows = freqRows.filter((r) => r.finalDateIso.slice(0, 7) === refMonth);
        if (monthRows.length > 0 && monthRows.every((r) => r.isDone)) {
          isDoneInPeriod = true;
          doneDateIso = monthRows[0].actualDateIso || monthRows[0].finalDateIso;
        } else {
          const monthHist = machineHistories.find(
            (h) =>
              normalizePmFrequencyLabel(h.frekuensi, h.catatan) === freq &&
              String(h.tanggal || '').slice(0, 7) === refMonth
          );
          if (monthHist) {
            isDoneInPeriod = true;
            doneDateIso = monthHist.tanggal;
          }
        }
      }

      const templateCount = filterChecklistTemplatesForSchedule(templates, {
        assetId: resolvedAsset?.id || null,
        assetCode: resolvedAsset?.asset_code || assetCode || null,
        machineName: execMesin,
        lokasi: execLokasi,
        planCode: primaryPlan.plan_code || null,
        frekuensi: freq,
      }).length;

      groups.push({
        frequency: freq,
        plans: groupPlans,
        primaryPlan,
        isDoneInPeriod,
        doneDateIso,
        templateCount,
      });
    }

    groups.sort(
      (a, b) =>
        (PM_FREQUENCY_SORT_ORDER[a.frequency] ?? 99) -
        (PM_FREQUENCY_SORT_ORDER[b.frequency] ?? 99)
    );

    return groups;
  }, [
    activeMachinePlans,
    referenceScheduleIso,
    referenceScheduleYear,
    resolvedAsset,
    mergedHistories,
    revisions,
    execMesin,
    execLokasi,
    planId,
    templates,
    assetCode,
  ]);

  // Mode dinamis Field Frekuensi Jadwal PM:
  // - 'single' (Kondisi A): tepat 1 plan aktif -> auto-select & kunci statis non-interaktif
  // - 'multi'  (Kondisi B): >= 2 plan aktif -> dropdown terbatas hanya plan aktif mesin tanpa tombol clear
  // - 'none'   (Kondisi C): 0 plan aktif -> badge peringatan; Admin boleh fallback / Edit Plan PM, Teknisi diblokir
  const frequencyMode: 'single' | 'multi' | 'none' =
    activePlanGroups.length === 1
      ? 'single'
      : activePlanGroups.length >= 2
        ? 'multi'
        : 'none';

  const propNormalizedFreq = useMemo<PmCanonicalFrequency | null>(() => {
    if (frekuensi) return normalizePmFrequencyLabel(frekuensi);
    if (planId) {
      const exact = plans.find((p) => p.id === planId && isPlanActiveAndNotDeleted(p));
      if (exact) return normalizePmFrequencyLabel(exact.frekuensi, exact.catatan);
    }
    return null;
  }, [frekuensi, planId, plans]);

  const execFreq = useMemo<PmFrequency | ''>(() => {
    // Kondisi A: 1 plan aktif -> selalu auto-select frekuensi tunggal tersebut
    if (frequencyMode === 'single') {
      return activePlanGroups[0].frequency;
    }

    // Kondisi B: >= 2 plan aktif -> hanya boleh memilih dari daftar aktif mesin
    if (frequencyMode === 'multi') {
      if (freqOverride && activePlanGroups.some((g) => g.frequency === freqOverride)) {
        return freqOverride;
      }
      // Pre-select otomatis dari jadwal yang diklik di Jadwal Bulanan / Outstanding PM
      if (
        !selectedAssetIdOverride &&
        propNormalizedFreq &&
        activePlanGroups.some((g) => g.frequency === propNormalizedFreq)
      ) {
        return propNormalizedFreq;
      }
      // Jika tidak ada pre-select / ganti mesin: prioritaskan yang belum Done
      const firstNotDone = activePlanGroups.find((g) => !g.isDoneInPeriod);
      return (firstNotDone || activePlanGroups[0]).frequency;
    }

    // Kondisi C: 0 plan aktif
    if (!isAdminLevel) {
      return '';
    }
    if (freqOverride && VALID_PM_FREQ_SET.has(freqOverride)) {
      return freqOverride;
    }
    return propNormalizedFreq || 'Bulanan';
  }, [
    frequencyMode,
    activePlanGroups,
    freqOverride,
    selectedAssetIdOverride,
    propNormalizedFreq,
    isAdminLevel,
  ]);

  const activeFrequencyGroup = useMemo(
    () => (execFreq ? activePlanGroups.find((g) => g.frequency === execFreq) || null : null),
    [activePlanGroups, execFreq]
  );

  // Plan PM efektif yang SELALU sinkron 0ms dengan mesin + frekuensi yang sedang dipilih
  const resolvedPlan = activeFrequencyGroup?.primaryPlan ?? null;

  // Frekuensi fallback aman untuk query/template internal saat Teknisi membuka mesin 0 plan
  const effectiveFreqForDisplay: PmFrequency = (execFreq || 'Bulanan') as PmFrequency;

  // Status Toggle Item Checklist PM mengikuti Plan PM frekuensi aktif (fallback ke Master Mesin)
  const isPmItemsEnabled = useMemo(() => {
    if (resolvedPlan && typeof resolvedPlan.pm_items_enabled === 'boolean') {
      return resolvedPlan.pm_items_enabled;
    }
    if (resolvedAsset) return Boolean(resolvedAsset.pm_items_enabled);
    return false;
  }, [resolvedPlan, resolvedAsset]);

  const isQuickMode = !isPmItemsEnabled;
  const isBlockedNoPlanForTech = !isAdminLevel && frequencyMode === 'none';

  const selectableAssetOptions = useMemo<SearchableSelectOption[]>(
    () =>
      assets
        .filter((a) => a.status !== 'Disposed')
        .map((a) => buildAssetOption(a)),
    [assets]
  );

  // Opsi dropdown khusus Kondisi B (>= 2 Plan PM aktif milik mesin) lengkap badge "Sudah Done"
  const multiPlanFrequencyOptions = useMemo<SearchableSelectOption[]>(
    () =>
      activePlanGroups.map((grp) => {
        const metaParts = [
          grp.primaryPlan.hari_pelaksanaan && grp.primaryPlan.hari_pelaksanaan !== 'Bebas'
            ? grp.primaryPlan.hari_pelaksanaan
            : null,
          grp.primaryPlan.wajib_foto !== false ? 'Wajib Foto ON' : 'Wajib Foto OFF',
          grp.templateCount > 0 ? `${grp.templateCount} item` : null,
        ].filter(Boolean);
        return {
          value: grp.frequency,
          label: grp.frequency,
          subLabel: metaParts.join(' · ') || undefined,
          badge: grp.isDoneInPeriod
            ? { text: 'Sudah Done', variant: 'success' as const }
            : undefined,
          searchKeywords: `${grp.frequency} ${grp.primaryPlan.plan_code || ''} ${grp.primaryPlan.hari_pelaksanaan || ''}`,
        };
      }),
    [activePlanGroups]
  );

  // Opsi dropdown fallback khusus Admin pada Kondisi C (0 plan aktif)
  const fallbackAdminFrequencyOptions = useMemo<SearchableSelectOption[]>(
    () =>
      STANDARD_PM_FREQUENCIES.map((f) => ({
        value: f,
        label: f,
      })),
    []
  );

  // ============================================================================
  // LOGIKA SHIFT, TANGGAL, JAM & PIC SHIFT BERDASARKAN SERVER WIB + JAM SHIFT
  // (Jam Operasional -> SECTION 1: Jam Shift / shift_rules_config)
  // ============================================================================
  const currentServerWibDate = serverWibDate || wibDate;
  const currentServerWibTime = normalizeHHMM(serverWibTimeShort, '08:00');

  // Daftar shift yang sedang berjalan sekarang berdasarkan Server WIB (1 shift normal / 2 shift saat irisan 30 menit)
  const runningShifts = useMemo(
    () => resolveRunningShiftsFromServerWib(shiftRules, currentServerWibDate, currentServerWibTime),
    [shiftRules, currentServerWibDate, currentServerWibTime]
  );

  const runningShiftNums = useMemo(() => runningShifts.map((rs) => rs.shiftNum), [runningShifts]);
  const isOverlapForForm = runningShifts.length > 1;

  const [execShift, setExecShift] = useState<number>(1);
  const [shiftUserSelected, setShiftUserSelected] = useState(false);
  const [selectedTechsOverride, setSelectedTechsOverride] = useState<PmSelectedTechnician[] | null>(
    null
  );
  const [execCatatan, setExecCatatan] = useState('');
  const [autoWoOnNg, setAutoWoOnNg] = useState(true);
  const [timeError, setTimeError] = useState<string | null>(null);

  // Shift efektif: Teknisi terkunci pada shift berjalan (atau 2 pilihan di zona irisan); Admin bebas 1/2/3
  const effectiveShift = useMemo<1 | 2 | 3>(() => {
    const storeShiftNum = activeShiftCode ? shiftCodeToNumber(activeShiftCode) : null;
    if (isAdminLevel) {
      if (shiftUserSelected && (execShift === 1 || execShift === 2 || execShift === 3)) {
        return execShift;
      }
      if (storeShiftNum === 1 || storeShiftNum === 2 || storeShiftNum === 3) {
        return storeShiftNum;
      }
      return runningShifts[0]?.shiftNum || 1;
    }

    // Role Teknisi: hanya boleh shift yang masuk runningShifts (1 shift normal / 2 shift di zona irisan)
    if (shiftUserSelected && runningShiftNums.includes(execShift as 1 | 2 | 3)) {
      return execShift as 1 | 2 | 3;
    }
    if (storeShiftNum && runningShiftNums.includes(storeShiftNum as 1 | 2 | 3)) {
      return storeShiftNum as 1 | 2 | 3;
    }
    return runningShifts[0]?.shiftNum || 1;
  }, [isAdminLevel, shiftUserSelected, execShift, activeShiftCode, runningShifts, runningShiftNums]);

  const activeShiftRule = useMemo(
    () => getShiftRuleByNumber(shiftRules, effectiveShift),
    [shiftRules, effectiveShift]
  );
  const shiftWorkStart = useMemo(
    () => normalizeHHMM(activeShiftRule.work_start, '07:00'),
    [activeShiftRule]
  );
  const shiftWorkEnd = useMemo(
    () => normalizeHHMM(activeShiftRule.work_end, '15:30'),
    [activeShiftRule]
  );
  const shiftRangeLabel = useMemo(
    () => formatShiftRangeLabel(activeShiftRule),
    [activeShiftRule]
  );

  // Tanggal efektif: Teknisi terkunci ke operationalDate shift berjalan (termasuk Shift 3 overnight); Admin bebas
  const selectedRunningForTech = useMemo(
    () => runningShifts.find((rs) => rs.shiftNum === effectiveShift) || runningShifts[0] || null,
    [runningShifts, effectiveShift]
  );

  const execDate = useMemo(() => {
    if (!isAdminLevel) {
      return (
        selectedRunningForTech?.operationalDate ||
        operationalDate ||
        currentServerWibDate ||
        defaultDate
      );
    }
    return dateOverride ?? defaultDate;
  }, [
    isAdminLevel,
    selectedRunningForTech,
    operationalDate,
    currentServerWibDate,
    defaultDate,
    dateOverride,
  ]);

  // Jam PM efektif: Teknisi terkunci murni di [work_start, work_end] shift terpilih (tidak dibatasi now); Admin bebas 00:00-23:59
  const rawTime = useMemo(
    () => normalizeHHMM(timeOverride ?? currentServerWibTime, shiftWorkStart),
    [timeOverride, currentServerWibTime, shiftWorkStart]
  );

  const execTime = useMemo(() => {
    if (isAdminLevel) return rawTime;
    return isTimeWithinShiftRange(rawTime, shiftWorkStart, shiftWorkEnd)
      ? rawTime
      : clampTimeToShiftRange(rawTime, shiftWorkStart, shiftWorkEnd);
  }, [isAdminLevel, rawTime, shiftWorkStart, shiftWorkEnd]);

  // Cek apakah Tanggal + Shift + Jam pada form SESUAI dengan shift berjalan berdasarkan Server WIB
  const matchedRunningShift = useMemo(
    () =>
      matchFormToRunningShift({
        formDate: execDate,
        formShift: effectiveShift,
        formTime: execTime,
        runningShifts,
      }),
    [execDate, effectiveShift, execTime, runningShifts]
  );

  // Ambil PIC Shift dari `shift_active_sessions` untuk (operationalDate, shiftCode) yang cocok
  const { data: queriedShiftPicIds = [] } = useShiftActiveSessionPicIds(
    matchedRunningShift?.operationalDate || null,
    matchedRunningShift?.shiftCode || null
  );

  const resolvedPicShiftTechnicians = useMemo(() => {
    if (!matchedRunningShift) return [];
    const matchesStoreSession =
      activeShiftCode === matchedRunningShift.shiftCode &&
      operationalDate === matchedRunningShift.operationalDate;

    const picIds =
      queriedShiftPicIds.length > 0
        ? queriedShiftPicIds
        : matchesStoreSession
          ? activeTechnicianIds
          : [];

    if (picIds.length > 0) {
      const resolved = picIds
        .map((id) => allMasterTechnicians.find((t) => t.id === id))
        .filter((t): t is (typeof allMasterTechnicians)[number] => Boolean(t));
      if (resolved.length > 0) return resolved;
    }

    if (matchesStoreSession && activeTechnicians.length > 0) {
      return activeTechnicians;
    }

    return [];
  }, [
    matchedRunningShift,
    queriedShiftPicIds,
    activeShiftCode,
    operationalDate,
    activeTechnicianIds,
    allMasterTechnicians,
    activeTechnicians,
  ]);

  // Filter daftar opsi teknisi sesuai aturan Server WIB & PIC Shift (dengan fallback jika PIC kosong)
  const techFilterState = useMemo<{
    mode: 'pic_shift' | 'all_fallback' | 'all_open';
    badgeText: string;
    options: PmTechnicianOption[];
  }>(() => {
    const picIdSet = new Set(resolvedPicShiftTechnicians.map((t) => t.id));

    if (matchedRunningShift && resolvedPicShiftTechnicians.length > 0) {
      return {
        mode: 'pic_shift',
        badgeText: `Menampilkan PIC Shift ${matchedRunningShift.shiftNum} (Aktif · ${resolvedPicShiftTechnicians.length})`,
        options: resolvedPicShiftTechnicians.map((t) => ({
          id: t.id,
          nama: t.nama,
          subLabel: [t.jabatan, t.divisi].filter(Boolean).join(' · '),
          isShiftPic: true,
        })),
      };
    }

    if (matchedRunningShift && resolvedPicShiftTechnicians.length === 0) {
      return {
        mode: 'all_fallback',
        badgeText: `Menampilkan semua teknisi aktif (PIC Shift ${matchedRunningShift.shiftNum} belum diatur)`,
        options: allMasterTechnicians.map((t) => ({
          id: t.id,
          nama: t.nama,
          subLabel: [t.jabatan, t.divisi].filter(Boolean).join(' · '),
          isShiftPic: false,
        })),
      };
    }

    return {
      mode: 'all_open',
      badgeText: 'Menampilkan semua teknisi aktif',
      options: allMasterTechnicians.map((t) => ({
        id: t.id,
        nama: t.nama,
        subLabel: [t.jabatan, t.divisi].filter(Boolean).join(' · '),
        isShiftPic: picIdSet.has(t.id),
      })),
    };
  }, [matchedRunningShift, resolvedPicShiftTechnicians, allMasterTechnicians]);

  const validPicNameSet = useMemo(
    () =>
      new Set(
        resolvedPicShiftTechnicians.map((t) => t.nama.trim().toLowerCase()).filter(Boolean)
      ),
    [resolvedPicShiftTechnicians]
  );

  // Daftar teknisi terpilih efektif (prefill activePic jika valid, & auto-filter saat terkunci PIC Shift)
  const effectiveSelectedTechs = useMemo<PmSelectedTechnician[]>(() => {
    if (selectedTechsOverride !== null) {
      if (techFilterState.mode === 'pic_shift') {
        return selectedTechsOverride.filter((t) =>
          validPicNameSet.has(t.nama.trim().toLowerCase())
        );
      }
      return selectedTechsOverride;
    }

    // Default prefill dari activePic perangkat bila tersedia & valid dalam daftar opsi aktif
    if (activePic?.nama?.trim()) {
      const picKey = activePic.nama.trim().toLowerCase();
      const matchedOpt = techFilterState.options.find(
        (o) => (activePic.id && o.id === activePic.id) || o.nama.trim().toLowerCase() === picKey
      );
      if (matchedOpt) {
        return [{ id: matchedOpt.id, nama: matchedOpt.nama }];
      }
      if (techFilterState.mode !== 'pic_shift') {
        return [{ id: activePic.id || '', nama: activePic.nama.trim() }];
      }
    }

    return [];
  }, [selectedTechsOverride, techFilterState, validPicNameSet, activePic]);

  // Auto-cleanup pilihan teknisi yang tidak valid saat filter berubah dari terbuka -> terkunci PIC Shift
  useEffect(() => {
    if (techFilterState.mode !== 'pic_shift' || selectedTechsOverride === null) return;
    const pruned = selectedTechsOverride.filter((t) =>
      validPicNameSet.has(t.nama.trim().toLowerCase())
    );
    if (pruned.length !== selectedTechsOverride.length) {
      setSelectedTechsOverride(pruned);
      showRealtimeToast(
        `Pilihan teknisi disesuaikan otomatis dengan PIC Shift ${effectiveShift} yang sedang berjalan.`,
        'info',
        3400
      );
    }
  }, [
    techFilterState.mode,
    selectedTechsOverride,
    validPicNameSet,
    effectiveShift,
    showRealtimeToast,
  ]);

  const photoPolicy = useMemo(
    () =>
      resolveEffectiveSchedulePhotoPolicy({
        asset: resolvedAsset,
        plan: resolvedPlan,
        allPlans: activeMachinePlans,
        frekuensi: effectiveFreqForDisplay,
      }),
    [resolvedAsset, resolvedPlan, activeMachinePlans, effectiveFreqForDisplay]
  );

  // Filter daftar item checklist HANYA sesuai Mesin/Aset & Frekuensi jadwal yang sedang dibuka
  const matchedTemplates = useMemo(
    () =>
      filterChecklistTemplatesForSchedule(templates, {
        assetId: resolvedAsset?.id || null,
        assetCode: resolvedAsset?.asset_code || assetCode || null,
        machineName: execMesin,
        lokasi: execLokasi,
        planCode: resolvedPlan?.plan_code || null,
        frekuensi: effectiveFreqForDisplay,
      }),
    [templates, resolvedAsset, assetCode, execMesin, execLokasi, resolvedPlan, effectiveFreqForDisplay]
  );

  const baseChecklistItems = useMemo<PmChecklistAnswer[]>(() => {
    if (matchedTemplates.length > 0) {
      return matchedTemplates.map((tpl, idx) => ({
        urutan: idx + 1,
        template_id: tpl.id,
        kode: tpl.kode,
        pertanyaan: tpl.pertanyaan,
        parameter_standar: tpl.parameter_standar || 'Kondisi baik & berfungsi normal',
        tipe: tpl.tipe,
        satuan: tpl.satuan || '',
        status: '',
        nilai: '',
        ada_temuan: false,
        catatan: '-',
        wajib_foto: photoPolicy.globalWajibFoto && tpl.wajib_foto !== false,
        foto_path: '',
        foto_url: '',
      }));
    }
    return buildDefaultStandardChecklistAnswers(effectiveFreqForDisplay, photoPolicy.globalWajibFoto);
  }, [matchedTemplates, effectiveFreqForDisplay, photoPolicy.globalWajibFoto]);

  // Gabungkan master checklist sesuai frekuensi dengan isian user (tetap reaktif saat Admin ubah master)
  const answers = useMemo<PmChecklistAnswer[]>(() => {
    return baseChecklistItems.map((base, idx) => {
      const itemKey = base.template_id || `${effectiveFreqForDisplay}:${base.kode}:${idx}`;
      const legacyKodeKey = `${effectiveFreqForDisplay}:${base.kode}`;
      const patch = userEditsByKey[itemKey] || userEditsByKey[legacyKodeKey] || userEditsByKey[base.kode];
      if (!patch) return base;
      const adaTemuan = patch.ada_temuan ?? base.ada_temuan ?? false;
      const rawNote = patch.catatan ?? base.catatan ?? '-';
      return {
        ...base,
        status: patch.status ?? base.status,
        nilai: patch.nilai ?? base.nilai,
        ada_temuan: adaTemuan,
        catatan: adaTemuan ? (rawNote === '-' ? '' : rawNote) : '-',
        foto_path: patch.foto_path ?? base.foto_path,
        foto_url: patch.foto_url ?? base.foto_url,
      };
    });
  }, [baseChecklistItems, userEditsByKey, effectiveFreqForDisplay]);

  const patchItemByIndex = useCallback(
    (idx: number, updater: (current: PmChecklistAnswer) => Partial<PmChecklistAnswer>) => {
      const target = answers[idx];
      if (!target) return;
      const itemKey = target.template_id || `${effectiveFreqForDisplay}:${target.kode}:${idx}`;
      const nextPatch = updater(target);
      setUserEditsByKey((prev) => ({
        ...prev,
        [itemKey]: {
          ...(prev[itemKey] || {}),
          ...nextPatch,
        },
      }));
    },
    [answers, effectiveFreqForDisplay]
  );

  const [formDirty, setFormDirty] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);
  const [lastLocalSavedHHMM, setLastLocalSavedHHMM] = useState<string | null>(null);

  const [uploadingByIndex, setUploadingByIndex] = useState<Record<number, boolean>>({});
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [masterModalOpen, setMasterModalOpen] = useState(false);
  const [copyModalOpen, setCopyModalOpen] = useState(false);
  const [copyModalNonce, setCopyModalNonce] = useState(0);
  const [planEditorOpen, setPlanEditorOpen] = useState(false);

  // Validation & Auto-Scroll Refs
  const [techSelectorError, setTechSelectorError] = useState<string | null>(null);
  const [validationAlert, setValidationAlert] = useState<string | null>(null);
  const [submittedAttempted, setSubmittedAttempted] = useState(false);

  // Handler ganti mesin (pada mode pilih/ganti mesin): reset frekuensi & evaluasi ulang Plan PM aktif mesin baru
  const handleSelectMachineAsset = useCallback(
    (nextAssetId: string) => {
      const target = assets.find((a) => a.id === nextAssetId) || null;
      setSelectedAssetIdOverride(target ? target.id : null);
      setMesinOverride(target ? target.asset_name : '');
      setLokasiOverride(target ? target.lokasi : 'Mesin LBI 1');
      setFreqOverride(null);
      setUserEditsByKey({});
      setSubmittedAttempted(false);
      setValidationAlert(null);
      setFormDirty(true);
    },
    [assets]
  );
  const techSectionRef = useRef<HTMLDivElement | null>(null);
  const itemCardRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const cameraInputsRef = useRef<Record<number, HTMLInputElement | null>>({});
  const galleryInputsRef = useRef<Record<number, HTMLInputElement | null>>({});
  const submittingLockRef = useRef(false);

  // Post-Submit Report Payload
  const [submittedPayload, setSubmittedPayload] = useState<PmExecutionReportPayload | null>(
    null
  );

  // Unique local key per userId + schedule ID + frequency (IndexedDB backed)
  const localDraftStorageKey = useMemo(() => {
    const idPart = resolvedPlan?.id || resolvedAsset?.id || planId || machineId || defaultMesin || 'adhoc';
    const datePart = targetDate || defaultDate || 'today';
    return buildLocalDraftKey(
      currentUser?.id || currentUser?.username,
      'pm_checklist',
      `${idPart}_${effectiveFreqForDisplay}_${datePart}`
    );
  }, [
    currentUser?.id,
    currentUser?.username,
    resolvedPlan?.id,
    planId,
    resolvedAsset?.id,
    machineId,
    defaultMesin,
    effectiveFreqForDisplay,
    targetDate,
    defaultDate,
  ]);

  const localDraftHydratedKeyRef = useRef<string>('');
  const serverDraftHydratedRef = useRef(false);

  // Sync dirty flag upward to Keep-Alive Tab
  useEffect(() => {
    onDirtyChange?.(formDirty && !submittedPayload);
  }, [formDirty, submittedPayload, onDirtyChange]);

  // 1. Hydrate from Local Auto-Save Draft (IndexedDB/localStorage) per User + Schedule ID
  useEffect(() => {
    if (loadingAssets || loadingPlans || loadingTemplates) return;
    if (serverDraftId) return;
    if (localDraftHydratedKeyRef.current === localDraftStorageKey) return;
    localDraftHydratedKeyRef.current = localDraftStorageKey;

    let cancelled = false;
    void loadLocalDraftDirect<LocalStoragePmDraftV2>(localDraftStorageKey, true).then((envelope) => {
      if (cancelled || !envelope?.data) return;
      try {
        const parsed = envelope.data;
        if (!parsed || parsed.version !== 2) return;

        if (parsed.execCatatan) setExecCatatan(parsed.execCatatan);
        if (typeof parsed.autoWoOnNg === 'boolean') setAutoWoOnNg(parsed.autoWoOnNg);
        if (typeof parsed.execDate === 'string' && parsed.execDate && isAdminLevel) {
          setDateOverride(parsed.execDate);
        }
        if (typeof parsed.execTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(parsed.execTime)) {
          setTimeOverride(parsed.execTime);
        }
        if (typeof parsed.execShift === 'number') {
          setExecShift(parsed.execShift);
          setShiftUserSelected(true);
        }
        if (Array.isArray(parsed.execSelectedTechs) && parsed.execSelectedTechs.length > 0) {
          setSelectedTechsOverride(
            parsed.execSelectedTechs.filter(
              (t): t is PmSelectedTechnician =>
                Boolean(t && typeof t.nama === 'string' && t.nama.trim())
            )
          );
        } else {
          // Kompatibilitas draft lokal lama (single/triple string + execPicTechIds)
          const legacyNames = [parsed.execTek1, parsed.execTek2, parsed.execTek3]
            .map((s) => String(s || '').trim())
            .filter(Boolean);
          if (legacyNames.length > 0) {
            setSelectedTechsOverride(
              legacyNames.map((nama, idx) => ({
                id: (Array.isArray(parsed.execPicTechIds) && parsed.execPicTechIds[idx]) || '',
                nama,
              }))
            );
          }
        }
        if (parsed.answersByKey && typeof parsed.answersByKey === 'object') {
          setUserEditsByKey((prev) => ({ ...prev, ...parsed.answersByKey }));
        }
        const savedDate = new Date(parsed.savedAtIso || envelope.savedAt);
        const hhmm = Number.isFinite(savedDate.getTime())
          ? `${String(savedDate.getHours()).padStart(2, '0')}:${String(savedDate.getMinutes()).padStart(2, '0')}`
          : '';
        setLastLocalSavedHHMM(hhmm || null);
        setDraftNotice(
          `Progres draft lokal dipulihkan${hhmm ? ` (tersimpan pukul ${hhmm})` : ''}.`
        );
        setFormDirty(true);
      } catch {
        // Ignore malformed entry
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    loadingAssets,
    loadingPlans,
    loadingTemplates,
    localDraftStorageKey,
    serverDraftId,
  ]);

  // 1b. Dengarkan event pemulihan Undo Toast 5 detik untuk draft PM ini
  useEffect(() => {
    const onDraftRestored = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ key?: string; storageKey?: string; data?: unknown }>
      ).detail;
      const restoredKey = detail?.key ?? detail?.storageKey;
      if (!detail || restoredKey !== localDraftStorageKey) return;
      const parsed = detail.data as LocalStoragePmDraftV2 | undefined;
      if (!parsed || parsed.version !== 2) return;
      if (parsed.execCatatan) setExecCatatan(parsed.execCatatan);
      if (typeof parsed.autoWoOnNg === 'boolean') setAutoWoOnNg(parsed.autoWoOnNg);
      if (typeof parsed.execTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(parsed.execTime)) {
        setTimeOverride(parsed.execTime);
      }
      if (typeof parsed.execShift === 'number') {
        setExecShift(parsed.execShift);
        setShiftUserSelected(true);
      }
      if (Array.isArray(parsed.execSelectedTechs) && parsed.execSelectedTechs.length > 0) {
        setSelectedTechsOverride(parsed.execSelectedTechs);
      } else {
        const legacyNames = [parsed.execTek1, parsed.execTek2, parsed.execTek3]
          .map((s) => String(s || '').trim())
          .filter(Boolean);
        if (legacyNames.length > 0) {
          setSelectedTechsOverride(
            legacyNames.map((nama, idx) => ({
              id: (Array.isArray(parsed.execPicTechIds) && parsed.execPicTechIds[idx]) || '',
              nama,
            }))
          );
        }
      }
      if (parsed.answersByKey && typeof parsed.answersByKey === 'object') {
        setUserEditsByKey(parsed.answersByKey);
      }
      setDraftNotice('Draft lokal PM berhasil dipulihkan kembali.');
      setFormDirty(true);
    };
    window.addEventListener(LOCAL_DRAFT_RESTORED_EVENT, onDraftRestored);
    return () => window.removeEventListener(LOCAL_DRAFT_RESTORED_EVENT, onDraftRestored);
  }, [localDraftStorageKey]);

  // 2. Hydrate from Server Shift Draft if opened from ShiftDraftBanner
  useEffect(() => {
    if (!serverDraftId || !activeShiftCode || serverDraftHydratedRef.current) return;
    serverDraftHydratedRef.current = true;

    void supabase
      .rpc('rpc_get_shift_drafts', { p_shift_code: activeShiftCode })
      .then(({ data }) => {
        if (!Array.isArray(data)) return;
        const found = (data as ShiftDraftItem[]).find(
          (d) => d.module === 'pm' && d.id === serverDraftId
        );
        if (!found) return;
        const dp = (found.draft_payload || {}) as Record<string, unknown>;
        if (typeof dp.execMesin === 'string' && dp.execMesin) setMesinOverride(dp.execMesin);
        if (typeof dp.execLokasi === 'string' && dp.execLokasi) setLokasiOverride(dp.execLokasi);
        if (typeof dp.execFreq === 'string' && dp.execFreq) {
          setFreqOverride(normalizePmFrequencyLabel(dp.execFreq));
        }
        if (typeof dp.execDate === 'string' && dp.execDate) setDateOverride(dp.execDate);
        if (typeof dp.execCatatan === 'string') setExecCatatan(dp.execCatatan);
        if (Array.isArray(dp.answers) && dp.answers.length > 0) {
          const map: Record<string, Partial<PmChecklistAnswer>> = {};
          for (const item of dp.answers as PmChecklistAnswer[]) {
            const k = item.template_id || item.kode;
            if (k) map[k] = item;
          }
          setUserEditsByKey(map);
        }
        if (Array.isArray(dp.execPicTechIds)) {
          const ids = dp.execPicTechIds as string[];
          const restored: PmSelectedTechnician[] = ids
            .map((id) => {
              const found = allMasterTechnicians.find((t) => t.id === id);
              return found ? { id: found.id, nama: found.nama } : null;
            })
            .filter((t): t is PmSelectedTechnician => Boolean(t));
          if (restored.length > 0) {
            setSelectedTechsOverride(restored);
          }
        }
        setDraftNotice(`Draft shift "${found.title}" berhasil dimuat ulang.`);
        setFormDirty(true);
      });
  }, [serverDraftId, activeShiftCode, allMasterTechnicians]);

  // 3. Debounced Auto-Save Draft to localStorage
  useEffect(() => {
    if (!formDirty || submittedPayload) return;
    const timer = window.setTimeout(() => {
      try {
        const answersByKey: LocalStoragePmDraftV2['answersByKey'] = {};
        answers.forEach((ans, idx) => {
          const key = ans.template_id || `${effectiveFreqForDisplay}:${ans.kode}:${idx}`;
          answersByKey[key] = {
            status: ans.status,
            nilai: ans.nilai || '',
            ada_temuan: Boolean(ans.ada_temuan),
            catatan: ans.catatan || '-',
            foto_path: ans.foto_path || '',
            foto_url: ans.foto_url || '',
          };
        });

        const payload: LocalStoragePmDraftV2 = {
          version: 2,
          savedAtIso: new Date().toISOString(),
          pmMeta: {
            machineId: resolvedAsset?.id || machineId || execMesin || 'adhoc',
            machineName: execMesin || defaultMesin || 'Mesin',
            assetCode: resolvedAsset?.asset_code || assetCode,
            lokasi: execLokasi,
            planId: resolvedPlan?.id || null,
            targetDate: targetDate || execDate || defaultDate,
            frekuensi: effectiveFreqForDisplay,
          },
          execMesin,
          execLokasi,
          execFreq: effectiveFreqForDisplay,
          execDate,
          execTime,
          execShift: effectiveShift,
          execSelectedTechs: effectiveSelectedTechs,
          execPicTechIds: effectiveSelectedTechs.map((t) => t.id).filter(Boolean),
          execTek1: effectiveSelectedTechs[0]?.nama || '',
          execTek2: effectiveSelectedTechs[1]?.nama || '',
          execTek3: effectiveSelectedTechs[2]?.nama || '',
          execCatatan,
          autoWoOnNg,
          answersByKey,
        };
        void saveLocalDraftDirect(localDraftStorageKey, payload, true).then((ts) => {
          if (!ts) return;
          const now = new Date(ts);
          setLastLocalSavedHHMM(
            `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
          );
        });
      } catch {
        // Ignore storage quota errors
      }
    }, 300);

    return () => window.clearTimeout(timer);
  }, [
    formDirty,
    submittedPayload,
    answers,
    execMesin,
    execLokasi,
    effectiveFreqForDisplay,
    execDate,
    execTime,
    effectiveShift,
    effectiveSelectedTechs,
    execCatatan,
    autoWoOnNg,
    localDraftStorageKey,
    resolvedAsset,
    resolvedPlan,
    machineId,
    defaultMesin,
    assetCode,
    targetDate,
    defaultDate,
  ]);

  // 4. Local-Only Cutoff Draft Saver (tidak lagi disinkronkan ke DB sebelum final submit)
  const saveServerDraftInternal = useCallback(
    async (isAutoCutoff: boolean) => {
      if (!canOperate || submittedPayload) return;
      if (isAutoCutoff && !formDirty) return;
      if (!execMesin.trim() && answers.length === 0) return;

      const answersByKey: LocalStoragePmDraftV2['answersByKey'] = {};
      answers.forEach((ans, idx) => {
        const key = ans.template_id || `${effectiveFreqForDisplay}:${ans.kode}:${idx}`;
        answersByKey[key] = {
          status: ans.status,
          nilai: ans.nilai || '',
          ada_temuan: Boolean(ans.ada_temuan),
          catatan: ans.catatan || '-',
          foto_path: ans.foto_path || '',
          foto_url: ans.foto_url || '',
        };
      });

      const payload: LocalStoragePmDraftV2 = {
        version: 2,
        savedAtIso: new Date().toISOString(),
        pmMeta: {
          machineId: resolvedAsset?.id || machineId || execMesin || 'adhoc',
          machineName: execMesin || defaultMesin || 'Mesin',
          assetCode: resolvedAsset?.asset_code || assetCode,
          lokasi: execLokasi,
          planId: resolvedPlan?.id || null,
          targetDate: targetDate || execDate || defaultDate,
          frekuensi: effectiveFreqForDisplay,
        },
        execMesin,
        execLokasi,
        execFreq: effectiveFreqForDisplay,
        execDate,
        execTime,
        execShift: effectiveShift,
        execSelectedTechs: effectiveSelectedTechs,
        execPicTechIds: effectiveSelectedTechs.map((t) => t.id).filter(Boolean),
        execTek1: effectiveSelectedTechs[0]?.nama || '',
        execTek2: effectiveSelectedTechs[1]?.nama || '',
        execTek3: effectiveSelectedTechs[2]?.nama || '',
        execCatatan,
        autoWoOnNg,
        answersByKey,
      };

      const ts = await saveLocalDraftDirect(localDraftStorageKey, payload, true);
      if (ts) {
        const now = new Date(ts);
        setLastLocalSavedHHMM(
          `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
        );
      }
    },
    [
      answers,
      autoWoOnNg,
      canOperate,
      execCatatan,
      execDate,
      execTime,
      effectiveFreqForDisplay,
      execLokasi,
      execMesin,
      effectiveShift,
      effectiveSelectedTechs,
      formDirty,
      localDraftStorageKey,
      submittedPayload,
      resolvedAsset,
      resolvedPlan,
      machineId,
      defaultMesin,
      assetCode,
      targetDate,
      defaultDate,
    ]
  );

  useEffect(() => {
    registerDraftSaver(draftScopeKey, () => saveServerDraftInternal(true));
    return () => unregisterDraftSaver(draftScopeKey);
  }, [registerDraftSaver, unregisterDraftSaver, draftScopeKey, saveServerDraftInternal]);

  const handleManualSaveServerDraft = async () => {
    if (savingDraft) return;
    setSavingDraft(true);
    try {
      await saveServerDraftInternal(false);
      setDraftNotice('Draft checklist tersimpan lokal di perangkat ini.');
      showRealtimeToast('Draft lokal PM berhasil disimpan di perangkat ini.', 'info', 2800);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal menyimpan draft lokal.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleResetLocalDraft = () => {
    if (!window.confirm('Bersihkan seluruh isian draft sementara pada jadwal ini?')) return;
    void deleteLocalDraftWithUndo(localDraftStorageKey, {
      preferIndexedDb: true,
    });
    setUserEditsByKey({});
    setExecCatatan('');
    setTimeOverride(null);
    setSelectedTechsOverride(null);
    setTimeError(null);
    setTechSelectorError(null);
    setSubmittedAttempted(false);
    setValidationAlert(null);
    setDraftNotice(null);
    setLastLocalSavedHHMM(null);
    setFormDirty(false);
  };

  // Evaluasi apakah foto wajib untuk user saat ini pada item ke-i
  const isPhotoRequiredForUser = useCallback(
    (ans: PmChecklistAnswer): boolean => {
      if (isAdminLevel) return false; // Admin & Super Admin selalu bebas menyimpan dengan/tanpa foto
      return Boolean(photoPolicy.globalWajibFoto && ans.wajib_foto !== false);
    },
    [isAdminLevel, photoPolicy.globalWajibFoto]
  );

  // Perhitungan error per item (aktif secara reaktif setelah user klik Simpan agar langsung hilang begitu dilengkapi)
  const perItemErrors = useMemo(() => {
    const errMap: Record<number, string[]> = {};
    answers.forEach((ans, idx) => {
      const errs: string[] = [];
      if (!isAnswerActualFilled(ans)) {
        if (ans.tipe === 'ok_ng') {
          errs.push('Pilih status Aktual (OK atau NG)');
        } else if (ans.tipe === 'ok_ng_nilai') {
          errs.push('Pilih OK/NG dan isi Nilai Ukur Aktual');
        } else {
          errs.push('Isi nilai Aktual pemeriksaan');
        }
      }
      if (!isAnswerTemuanValid(ans)) {
        errs.push('Isi Keterangan Temuan (karena "Ada Temuan" dicentang)');
      }
      if (isPhotoRequiredForUser(ans) && !ans.foto_url) {
        errs.push('Upload foto bukti 1:1 wajib dilengkapi');
      }
      if (errs.length > 0) {
        errMap[idx] = errs;
      }
    });
    return errMap;
  }, [answers, isPhotoRequiredForUser]);

  // Statistik Progres Ringkas di Bagian Atas
  const progressStats = useMemo(() => {
    let filledItems = 0;
    let uploadedPhotos = 0;
    let requiredPhotos = 0;
    let temuanCount = 0;

    answers.forEach((ans) => {
      if (isAnswerActualFilled(ans) && isAnswerTemuanValid(ans)) {
        filledItems += 1;
      }
      if (ans.foto_url) {
        uploadedPhotos += 1;
      }
      if (isPhotoRequiredForUser(ans)) {
        requiredPhotos += 1;
      }
      if (ans.ada_temuan || ans.status === 'NG') {
        temuanCount += 1;
      }
    });

    const totalItems = answers.length;
    const totalUnits = totalItems + requiredPhotos;
    const doneUnits =
      filledItems +
      (requiredPhotos > 0
        ? answers.filter((a) => isPhotoRequiredForUser(a) && Boolean(a.foto_url)).length
        : 0);
    const pct = totalUnits > 0 ? Math.min(100, Math.round((doneUnits / totalUnits) * 100)) : 0;

    return {
      totalItems,
      filledItems,
      uploadedPhotos,
      requiredPhotos,
      temuanCount,
      pct,
    };
  }, [answers, isPhotoRequiredForUser]);

  const smoothScrollToElement = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      const tabScroller = tabScroll?.scrollerRef.current;
      if (tabScroll?.lenisRef.current && tabScroller && tabScroller.contains(el)) {
        tabScroll.lenisRef.current.scrollTo(el, { offset: -108 });
      } else {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    },
    [tabScroll]
  );

  // Upload & Client-Side 1:1 Auto-Crop Handler
  const handlePhotoSelected = async (idx: number, file: File | undefined) => {
    if (!file || uploadingByIndex[idx]) return;
    setUploadingByIndex((prev) => ({ ...prev, [idx]: true }));
    try {
      const res = await processAndUploadPmChecklistPhoto(file, {
        machineName: execMesin || 'mesin',
        dateIso: execDate || operationalDate || wibDate,
        itemNo: idx + 1,
      });
      patchItemByIndex(idx, () => ({
        foto_path: res.storagePath,
        foto_url: res.publicUrl,
      }));
      setFormDirty(true);
    } catch (err: unknown) {
      showRealtimeToast(
        isLikelyNetworkError(err)
          ? 'Koneksi terputus. Gagal mengunggah foto, progres checklist tetap aman di draft lokal.'
          : err instanceof Error
          ? err.message
          : 'Gagal memproses & mengunggah foto item.',
        isLikelyNetworkError(err) ? 'warning' : 'danger',
        4500
      );
    } finally {
      setUploadingByIndex((prev) => {
        const next = { ...prev };
        delete next[idx];
        return next;
      });
    }
  };

  const handleRemovePhoto = (idx: number) => {
    patchItemByIndex(idx, () => ({
      foto_path: '',
      foto_url: '',
    }));
    setFormDirty(true);
    if (lightboxIndex === idx) {
      setLightboxIndex(null);
    }
  };

  const handleToggleMachinePmItemsAdmin = async (nextEnabled: boolean) => {
    if (!isAdminLevel) return;
    if (!resolvedAsset && !resolvedPlan) {
      showRealtimeToast(
        'Mesin ini belum terdaftar pada Master Aset atau Plan PM sehingga status Item PM tidak dapat diubah.',
        'warning',
        3800
      );
      return;
    }
    try {
      await togglePmItems.mutateAsync({
        scope: 'single',
        enabled: nextEnabled,
        assetId: resolvedAsset?.id || resolvedPlan?.asset_id || null,
        planId: resolvedPlan?.id || null,
        lokasi: execLokasi,
        mesin: execMesin,
      });
      setSubmittedAttempted(false);
      setValidationAlert(null);
      setTechSelectorError(null);
      showRealtimeToast(
        nextEnabled
          ? `Item PM ${execMesin} diaktifkan`
          : `Item PM ${execMesin} dinonaktifkan`,
        nextEnabled ? 'info' : 'warning',
        3200
      );
    } catch (err: unknown) {
      showRealtimeToast(
        err instanceof Error ? err.message : 'Gagal mengubah status Item PM mesin.',
        'danger',
        4500
      );
    }
  };

  const handleQuickToggleSchedulePhotoAdmin = async () => {
    if (!isAdminLevel) return;
    const nextVal = !photoPolicy.globalWajibFoto;
    try {
      if (resolvedPlan || resolvedAsset) {
        await setPhotoPolicy.mutateAsync({
          scope: resolvedPlan ? 'schedule' : 'asset',
          wajib_foto: nextVal,
          plan_id: resolvedPlan?.id || null,
          asset_id: resolvedAsset?.id || null,
          frekuensi: effectiveFreqForDisplay,
        });
      } else {
        await setPhotoPolicy.mutateAsync({
          scope: 'all_items',
          wajib_foto: nextVal,
          mesin_kunci: buildCanonicalMesinKunci(execLokasi, execMesin),
          frekuensi: effectiveFreqForDisplay,
        });
      }
      showRealtimeToast(
        nextVal
          ? `Aturan Wajib Foto Teknisi DIAKTIFKAN untuk jadwal ${effectiveFreqForDisplay} ini.`
          : `Aturan Wajib Foto Teknisi DIMATIKAN untuk jadwal ${effectiveFreqForDisplay} ini.`,
        'info',
        3500
      );
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal mengubah aturan wajib foto jadwal.');
    }
  };

  const anyUploading = Object.keys(uploadingByIndex).length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate || submittingLockRef.current || submitPm.isPending || anyUploading) return;

    setSubmittedAttempted(true);
    setValidationAlert(null);
    setTechSelectorError(null);
    setTimeError(null);

    if (!execMesin.trim()) {
      setValidationAlert('Nama Mesin / Aset wajib diisi.');
      return;
    }

    if (isBlockedNoPlanForTech) {
      const msg =
        'Mesin ini belum memiliki Program Plan PM aktif. Hubungi Admin atau SPV untuk mengatur Plan PM terlebih dahulu.';
      setValidationAlert(msg);
      showRealtimeToast(msg, 'warning', 4500);
      return;
    }

    if (!execFreq || !VALID_PM_FREQ_SET.has(execFreq)) {
      const msg = 'Frekuensi Jadwal PM wajib diisi dengan frekuensi aktif yang valid.';
      setValidationAlert(msg);
      showRealtimeToast(msg, 'warning', 4000);
      return;
    }

    if (
      !isAdminLevel &&
      activePlanGroups.length > 0 &&
      !activePlanGroups.some((g) => g.frequency === execFreq)
    ) {
      const msg = `Frekuensi "${execFreq}" tidak terdaftar pada Program Plan PM aktif mesin ini.`;
      setValidationAlert(msg);
      showRealtimeToast(msg, 'danger', 4500);
      return;
    }

    if (![1, 2, 3].includes(effectiveShift)) {
      const msg = 'Pilih Shift pelaksanaan PM (Shift 1 / 2 / 3).';
      setValidationAlert(msg);
      showRealtimeToast(msg, 'warning', 3500);
      return;
    }

    // Validasi lapis kedua Jam PM terhadap rentang kerja Shift khusus role non-Admin
    if (!isAdminLevel && !isTimeWithinShiftRange(execTime, shiftWorkStart, shiftWorkEnd)) {
      const msg = `Jam PM (${execTime} WIB) berada di luar rentang kerja Shift ${effectiveShift} (${shiftRangeLabel}).`;
      setTimeError(msg);
      setValidationAlert(msg);
      showRealtimeToast(msg, 'danger', 4500);
      return;
    }

    if (effectiveSelectedTechs.length === 0) {
      const msg = 'Pilih minimal 1 Nama Pelaksana / Teknisi PM sebelum menyimpan.';
      setTechSelectorError(msg);
      setValidationAlert(msg);
      showRealtimeToast(msg, 'warning', 4000);
      smoothScrollToElement(techSectionRef.current);
      return;
    }

    if (!isQuickMode) {
      const errorIndices = Object.keys(perItemErrors)
        .map((k) => Number(k))
        .sort((a, b) => a - b);

      if (errorIndices.length > 0) {
        const firstIdx = errorIndices[0];
        const firstItem = answers[firstIdx];
        const firstReasons = perItemErrors[firstIdx].join(' & ');
        const msg = `Terdapat ${errorIndices.length} item belum lengkap. Item #${firstIdx + 1} (${firstItem?.pertanyaan || '-'}): ${firstReasons}.`;
        setValidationAlert(msg);
        showRealtimeToast(msg, 'danger', 5000);
        smoothScrollToElement(itemCardRefs.current[firstIdx] || null);
        return;
      }
    }

    submittingLockRef.current = true;
    try {
      if (!(await guardOfflineSubmit(() => saveServerDraftInternal(false)))) {
        setValidationAlert(OFFLINE_SUBMIT_SAFE_MESSAGE);
        return;
      }
      if (!(await verifyTechnicianSecurityBeforeSave())) {
        return;
      }

      const effShift = effectiveShift;
      const effOpDate = matchedRunningShift?.operationalDate || operationalDate || currentServerWibDate || wibDate;
      const effShiftCode = shiftNumberToCode(effShift);
      const submitDate = execDate || effOpDate;
      const masukPeriode = targetDate || submitDate;

      const normalizedDetailCek: PmChecklistAnswer[] = isQuickMode
        ? []
        : answers.map((ans, idx) => ({
            ...ans,
            urutan: idx + 1,
            ada_temuan: Boolean(ans.ada_temuan),
            catatan: ans.ada_temuan ? String(ans.catatan || '').trim() : '-',
          }));

      const firstPhoto = normalizedDetailCek.find((a) => Boolean(a.foto_url));
      const pelaksanaNames = effectiveSelectedTechs
        .map((t) => t.nama.trim())
        .filter(Boolean);
      const submitTek1 = pelaksanaNames[0] || currentUser?.full_name || 'Teknisi';
      const submitTek2 = pelaksanaNames[1] || '';
      const submitTek3 = pelaksanaNames[2] || '';

      const resolvedTargetAssetId =
        resolvedAsset?.id ||
        resolvedPlan?.asset_id ||
        (machineId && UUID_REGEX.test(machineId) ? machineId : null);

      const res = await submitPm.mutateAsync({
        plan_id: resolvedPlan?.id || null,
        asset_id: resolvedTargetAssetId,
        lokasi: execLokasi,
        mesin: execMesin.trim(),
        tanggal: submitDate,
        jam_pelaksanaan: execTime,
        shift: effShift,
        teknisi_1: submitTek1,
        teknisi_2: submitTek2,
        teknisi_3: submitTek3,
        pelaksana_names: pelaksanaNames,
        frekuensi: execFreq,
        masuk_periode: masukPeriode,
        catatan: execCatatan.trim(),
        detail_cek: normalizedDetailCek,
        foto_path: firstPhoto?.foto_path || '',
        foto_url: firstPhoto?.foto_url || '',
        auto_create_wo_on_ng: isQuickMode ? false : autoWoOnNg,
        is_quick_mode: isQuickMode,
      });

      if (res?.id) {
        const validPicUuids = effectiveSelectedTechs
          .map((t) => t.id)
          .filter((id) => UUID_REGEX.test(id));

        await supabase.rpc('rpc_attach_shift_pic_metadata', {
          p_table_name: 'pm_histories',
          p_record_id: res.id,
          p_operational_date: effOpDate,
          p_shift_code: effShiftCode,
          p_pic_technician_ids: validPicUuids,
        });

        if (serverDraftId && UUID_REGEX.test(serverDraftId)) {
          await supabase
            .from('pm_histories')
            .delete()
            .eq('id', serverDraftId)
            .eq('status', 'DRAFT');
        }

        qc.invalidateQueries({ queryKey: ['shift_drafts_banner'] });
        qc.invalidateQueries({ queryKey: ['pm_histories'] });
      }

      // Bersihkan auto-save draft localStorage setelah submit berhasil
      try {
        void clearLocalDraftDirect(localDraftStorageKey);
      } catch {
        // ignore
      }

      const roomPart = resolvedAsset
        ? [
            resolvedAsset.master_rooms?.room_code ||
              (resolvedAsset.room_code && resolvedAsset.room_code !== 'RM00'
                ? resolvedAsset.room_code
                : ''),
            resolvedAsset.master_rooms?.room_name || '',
          ]
            .filter(Boolean)
            .join(' · ')
        : '';

      const areaFullLabel = [execLokasi, roomPart].filter(Boolean).join(' / ');

      setFormDirty(false);
      setSubmittedPayload({
        historyId: res.id,
        historyCode: res.history_code,
        machineName: execMesin.trim(),
        assetCode: resolvedAsset?.asset_code || assetCode || undefined,
        areaLabel: areaFullLabel,
        frekuensi: execFreq,
        tanggalIso: submitDate,
        jamPelaksanaan: res.jam_pelaksanaan || execTime,
        submittedAtIso: res.created_at || new Date().toISOString(),
        shift: effShift,
        technicians: pelaksanaNames,
        catatanUmum: execCatatan.trim(),
        noWo: res.no_wo || '',
        isQuickMode: Boolean(res.is_quick_mode ?? isQuickMode),
        items: normalizedDetailCek,
      });
    } catch (err: unknown) {
      if (await handleSubmitNetworkError(err, () => saveServerDraftInternal(false))) {
        setValidationAlert(OFFLINE_SUBMIT_SAFE_MESSAGE);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan eksekusi Checklist PM.';
      setValidationAlert(msg);
      showRealtimeToast(msg, 'danger', 5000);
    } finally {
      submittingLockRef.current = false;
    }
  };

  const roomDisplay = resolvedAsset
    ? [
        resolvedAsset.master_rooms?.room_code ||
          (resolvedAsset.room_code && resolvedAsset.room_code !== 'RM00'
            ? resolvedAsset.room_code
            : ''),
        resolvedAsset.master_rooms?.room_name || '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  if (loadingAssets || loadingPlans || loadingTemplates) {
    return <FormSkeleton sections={2} fieldsPerSection={4} />;
  }

  if (!canOperate) {
    return (
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-6 text-center space-y-2">
        <h2 className="text-base font-semibold text-[#0f172a] dark:text-[#f8fafc]">Mode Hanya Baca</h2>
        <p className="text-xs text-[#475569] dark:text-slate-400">
          Role akun Anda ({currentUser?.role}) tidak memiliki izin mengisi Input Preventive Maintenance.
        </p>
      </div>
    );
  }

  // Tampilan Sukses Submit: Langsung menampilkan Share WhatsApp + Menu Print & Export PDF Landscape (2 Opsi)
  if (submittedPayload) {
    return (
      <PmExecutionReportPanel
        payload={submittedPayload}
        headingTitle="Checklist Preventive Maintenance Berhasil Disimpan"
        onCloseOrBack={onCloseRequest}
        closeLabel={closeLabel}
        secondaryAction={secondaryBackAction}
      />
    );
  }

  const lightboxItem = lightboxIndex !== null ? answers[lightboxIndex] : null;

  return (
    <>
      <form onSubmit={handleSubmit} className="space-y-3.5 w-full overflow-x-hidden pb-6">
        {/* =================================================================== */}
        {/* 1. HEADER INFORMASI MESIN, FREKUENSI TERDETEKSI & TIM TEKNISI       */}
        {/* =================================================================== */}
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 sm:p-5 space-y-3.5 shadow-[var(--shadow-luxury-card)]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                  <FlaticonIcon name="clipboard-list-check" variant="sr" size="xs" />
                  Input Preventive Maintenance (PM)
                </span>
                {(resolvedAsset?.asset_code || assetCode) && (
                  <MonoCode pill>
                    {resolvedAsset?.asset_code || assetCode}
                  </MonoCode>
                )}
                {execFreq ? (
                  <StatusBadge tone="gold" dot label={`Frekuensi: ${execFreq}`} />
                ) : (
                  <StatusBadge tone="waspada" dot label="Belum ada Plan PM aktif" />
                )}
                {activeFrequencyGroup?.isDoneInPeriod && (
                  <StatusBadge tone="normal" dot label="Sudah Done" />
                )}
                {isQuickMode && (
                  <StatusBadge tone="info" dot label="Mode Cepat" />
                )}
              </div>

              <h2 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc] break-words">
                {execMesin || 'Mesin / Equipment'}
              </h2>

              <p className="text-xs text-[#475569] dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>{execLokasi}</span>
                {roomDisplay && (
                  <>
                    <span className="text-slate-400 dark:text-slate-500">·</span>
                    <span className="text-slate-700 dark:text-slate-200">Ruangan: {roomDisplay}</span>
                  </>
                )}
                {targetDate && (
                  <>
                    <span className="text-slate-400 dark:text-slate-500">·</span>
                    <span>
                      Target Jadwal:{' '}
                      <strong className="text-amber-800 dark:text-amber-300 font-mono tabular-nums">
                        {formatShortDateId(targetDate)}
                      </strong>
                    </span>
                  </>
                )}
              </p>
            </div>

            {/* Kontrol Cepat Admin (Toggle Item PM Per-Mesin + Wajib Foto + Master Item) & Auto-WO */}
            <div className="flex flex-wrap items-center gap-2">
              {isAdminLevel && (resolvedAsset || resolvedPlan) && (
                <PmItemsToggleSwitch
                  prefixLabel="Item PM:"
                  enabled={isPmItemsEnabled}
                  disabled={togglePmItems.isPending}
                  onToggle={(next) => void handleToggleMachinePmItemsAdmin(next)}
                  ariaLabel={`Toggle Item PM ${execMesin}`}
                />
              )}

              {isAdminLevel && (
                <>
                  {!isQuickMode && (
                    <button
                      type="button"
                      disabled={setPhotoPolicy.isPending}
                      onClick={() => void handleQuickToggleSchedulePhotoAdmin()}
                      title="Toggle aturan wajib foto Teknisi untuk jadwal ini"
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                        photoPolicy.globalWajibFoto
                          ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-50 dark:bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      <FlaticonIcon name="camera" size="xs" />
                      <span>Wajib Foto Teknisi: {photoPolicy.globalWajibFoto ? 'ON' : 'OFF'}</span>
                    </button>
                  )}

                  <TactileButton
                    variant="obsidian"
                    onClick={() => setMasterModalOpen(true)}
                    icon="settings-sliders"
                    className="px-3 py-1.5 text-xs"
                  >
                    Atur Master Item ({effectiveFreqForDisplay})
                  </TactileButton>

                  <TactileButton
                    variant="secondary"
                    onClick={() => {
                      setCopyModalNonce(Date.now());
                      setCopyModalOpen(true);
                    }}
                    icon="copy"
                    className="px-3 py-1.5 text-xs"
                  >
                    Salin dari Mesin Lain
                  </TactileButton>
                </>
              )}

              {!isQuickMode && (
                <label className="flex items-center gap-2 text-xs font-medium text-amber-800 dark:text-amber-300 bg-slate-100 dark:bg-[#1e293b] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700/60 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoWoOnNg}
                    onChange={(e) => {
                      setAutoWoOnNg(e.target.checked);
                      setFormDirty(true);
                    }}
                    className="accent-amber-600 dark:accent-[#f59e0b]"
                  />
                  <span>Auto-WO jika ada Temuan</span>
                </label>
              )}
            </div>
          </div>

          {/* Info Banner Tipis saat Item Checklist PM Mesin Nonaktif (Mode Cepat) */}
          {isQuickMode && (
            <div className="rounded-xl border border-sky-300/70 dark:border-sky-500/35 bg-sky-50/90 dark:bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2">
              <FlaticonIcon
                name="info"
                variant="sr"
                size="sm"
                className="text-sky-700 dark:text-sky-400 mt-0.5 shrink-0"
              />
              <span>
                Item checklist PM mesin ini sedang nonaktif. Cukup isi Shift dan Pelaksana untuk menyelesaikan PM.
              </span>
            </div>
          )}

          {draftNotice && (
            <div className="bg-amber-50 dark:bg-amber-500/15 border border-amber-500/35 rounded-xl px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
              <span>{draftNotice}</span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleResetLocalDraft}
                  className="text-[11px] font-semibold text-red-700 dark:text-red-300 hover:underline cursor-pointer"
                >
                  Reset Draft
                </button>
                <button
                  type="button"
                  onClick={() => setDraftNotice(null)}
                  className="text-amber-800 dark:text-amber-300 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
                >
                  <FlaticonIcon name="cross-small" size="xs" />
                </button>
              </div>
            </div>
          )}

          {/* Parameter Pelaksanaan */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2.5 border-t border-slate-200 dark:border-slate-700/60">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
                Mesin / Aset *
              </label>
              {isMachineLockedByContext ? (
                <input
                  type="text"
                  required
                  value={execMesin}
                  readOnly
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs bg-slate-50/80 dark:bg-[#0f172a]/70"
                />
              ) : (
                <SearchableSelect
                  value={resolvedAsset?.id || ''}
                  onChange={handleSelectMachineAsset}
                  options={selectableAssetOptions}
                  placeholder="Pilih Mesin / Equipment..."
                  searchPlaceholder="Cari nama mesin, kode aset, atau ruangan..."
                  recentKey="mesin"
                  allowClear={false}
                  required
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                />
              )}
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400">
                  Frekuensi Jadwal PM
                </label>
                {isAdminLevel && resolvedAsset && (
                  <button
                    type="button"
                    onClick={() => setPlanEditorOpen(true)}
                    title="Buka editor Program Plan PM mesin ini"
                    className="text-[10.5px] font-semibold text-amber-700 dark:text-amber-300 hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <FlaticonIcon name="edit" size="xs" />
                    <span>{frequencyMode === 'none' ? 'Edit Plan PM' : 'Atur Plan'}</span>
                  </button>
                )}
              </div>

              {/* KONDISI A: Mesin hanya punya 1 Plan PM aktif -> terkunci statis (tanpa clear ×, tanpa panah ▾) */}
              {frequencyMode === 'single' && activeFrequencyGroup ? (
                <div>
                  <div
                    role="textbox"
                    aria-readonly="true"
                    aria-label={`Frekuensi Jadwal PM: ${activeFrequencyGroup.frequency} (otomatis mengikuti Plan PM aktif)`}
                    className="w-full px-3 py-2 rounded-xl text-xs bg-slate-100/90 dark:bg-[#0f172a]/90 border border-slate-200 dark:border-slate-700/70 text-[#0f172a] dark:text-[#f8fafc] flex items-center justify-between gap-2 select-none"
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0 font-semibold truncate">
                      <FlaticonIcon
                        name="lock"
                        size="xs"
                        className="text-slate-400 dark:text-slate-500 shrink-0"
                      />
                      <span className="truncate">{activeFrequencyGroup.frequency}</span>
                    </span>
                    {activeFrequencyGroup.isDoneInPeriod && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold border bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 shrink-0 leading-none">
                        Sudah Done
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug">
                    Otomatis mengikuti Plan PM aktif mesin ini
                  </p>
                </div>
              ) : frequencyMode === 'multi' ? (
                /* KONDISI B: Mesin punya >= 2 Plan PM aktif -> dropdown terbatas tanpa tombol clear (×) */
                <div>
                  <SearchableSelect
                    value={execFreq}
                    options={multiPlanFrequencyOptions}
                    allowClear={false}
                    required
                    searchPlaceholder="Cari frekuensi aktif..."
                    onChange={(val) => {
                      const nextF = val as PmFrequency;
                      if (!nextF || !activePlanGroups.some((g) => g.frequency === nextF)) return;
                      setFreqOverride(nextF);
                      setSubmittedAttempted(false);
                      setValidationAlert(null);
                      setFormDirty(true);
                    }}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-medium"
                  />
                  {activeFrequencyGroup?.isDoneInPeriod ? (
                    <p className="mt-1 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300 leading-snug flex items-center gap-1">
                      <FlaticonIcon name="check-circle" variant="sr" size="xs" className="shrink-0" />
                      <span>
                        Sudah Done pada periode ini
                        {activeFrequencyGroup.doneDateIso
                          ? ` (${formatShortDateId(activeFrequencyGroup.doneDateIso)})`
                          : ''}
                      </span>
                    </p>
                  ) : (
                    <p className="mt-1 text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug">
                      {activePlanGroups.length} frekuensi aktif pada Plan PM mesin ini
                    </p>
                  )}
                </div>
              ) : (
                /* KONDISI C: Mesin belum memiliki Plan PM aktif (0 plan) */
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge tone="waspada" dot label="Belum ada Plan PM aktif" />
                  </div>

                  {isAdminLevel ? (
                    <>
                      <SearchableSelect
                        value={execFreq}
                        options={fallbackAdminFrequencyOptions}
                        allowClear={false}
                        required
                        searchPlaceholder="Pilih frekuensi fallback..."
                        onChange={(val) => {
                          if (!val) return;
                          setFreqOverride(val as PmFrequency);
                          setSubmittedAttempted(false);
                          setValidationAlert(null);
                          setFormDirty(true);
                        }}
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                      <p className="text-[10.5px] text-amber-800 dark:text-amber-300 leading-snug">
                        Fallback Admin aktif · disarankan tambah jadwal via{' '}
                        {resolvedAsset ? (
                          <button
                            type="button"
                            onClick={() => setPlanEditorOpen(true)}
                            className="font-semibold underline cursor-pointer"
                          >
                            Edit Plan PM
                          </button>
                        ) : (
                          'Master & Pengaturan PM'
                        )}
                      </p>
                    </>
                  ) : (
                    <div>
                      <div
                        role="textbox"
                        aria-readonly="true"
                        className="w-full px-3 py-2 rounded-xl text-xs bg-amber-50/70 dark:bg-amber-500/10 border border-amber-300/80 dark:border-amber-500/40 text-amber-900 dark:text-amber-200 flex items-center gap-1.5 select-none"
                      >
                        <FlaticonIcon name="lock" size="xs" className="shrink-0" />
                        <span className="truncate font-medium">Belum tersedia</span>
                      </div>
                      <p className="mt-1 text-[10.5px] text-amber-800 dark:text-amber-300 leading-snug">
                        Hubungi Admin/SPV untuk mengaktifkan Plan PM mesin ini sebelum input.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
                Tanggal Pelaksanaan {!isAdminLevel ? '(Terkunci Server WIB)' : ''}
              </label>
              <input
                type="date"
                required
                disabled={!isAdminLevel}
                value={execDate}
                onChange={(e) => {
                  if (!isAdminLevel) return;
                  setDateOverride(e.target.value);
                  setFormDirty(true);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs tabular-nums disabled:opacity-75 disabled:cursor-not-allowed"
              />
            </div>
          </div>

          {/* Blok Terpadu: Shift + Jam PM (CustomTimePicker) + Multi-Select Nama Pelaksana (Berlaku untuk Item PM OFF & ON) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2.5 border-t border-slate-200 dark:border-slate-700/60">
            {/* 1. Shift Pelaksanaan (Terkunci Server WIB untuk Teknisi / 2 Opsi saat Zona Irisan; Bebas untuk Admin) */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400">
                  Shift Pelaksanaan <span className="text-red-600 dark:text-red-400">*</span>
                </label>
                {!isAdminLevel && isOverlapForForm ? (
                  <span className="text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                    Zona Irisan: pilih salah satu shift aktif
                  </span>
                ) : !isAdminLevel ? (
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    Otomatis sesuai Server WIB
                  </span>
                ) : (
                  <span className="text-[10px] text-sky-700 dark:text-[#38bdf8]">
                    Mode Admin (Bebas)
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {([1, 2, 3] as const).map((sNum) => {
                  const selected = effectiveShift === sNum;
                  const allowedForRole = isAdminLevel || runningShiftNums.includes(sNum);
                  return (
                    <button
                      key={sNum}
                      type="button"
                      disabled={!allowedForRole}
                      onClick={() => {
                        if (!allowedForRole) return;
                        setExecShift(sNum);
                        setShiftUserSelected(true);
                        setTimeError(null);
                        if (!isAdminLevel) {
                          const nextRule = getShiftRuleByNumber(shiftRules, sNum);
                          const nextStart = normalizeHHMM(nextRule.work_start, '07:00');
                          const nextEnd = normalizeHHMM(nextRule.work_end, '15:30');
                          if (!isTimeWithinShiftRange(execTime, nextStart, nextEnd)) {
                            const fallbackTime = isTimeWithinShiftRange(
                              currentServerWibTime,
                              nextStart,
                              nextEnd
                            )
                              ? currentServerWibTime
                              : clampTimeToShiftRange(execTime, nextStart, nextEnd);
                            setTimeOverride(fallbackTime);
                          }
                        }
                        setFormDirty(true);
                      }}
                      className={`luxury-tactile py-2 px-3 rounded-xl text-xs font-semibold border transition-colors ${
                        !allowedForRole
                          ? 'bg-slate-100/75 dark:bg-slate-900/50 border-slate-200/70 dark:border-slate-800 text-slate-400 dark:text-slate-600 opacity-45 cursor-not-allowed'
                          : selected
                            ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-500/70 dark:border-[#f59e0b]/55 text-amber-900 dark:text-amber-300 cursor-pointer'
                            : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer'
                      }`}
                    >
                      Shift {sNum}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Jam PM (CustomTimePicker — Jam & Menit luar shift abu-abu & disabled khusus Teknisi) */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400">
                Jam Pelaksanaan PM (WIB) <span className="text-red-600 dark:text-red-400">*</span>
              </label>
              <CustomTimePicker
                value={execTime}
                minTime={shiftWorkStart}
                maxTime={shiftWorkEnd}
                restricted={!isAdminLevel}
                helperText={
                  isAdminLevel
                    ? `Bebas pilih jam (Mode Admin) · Rentang kerja Shift ${effectiveShift}: ${shiftRangeLabel}`
                    : `Rentang kerja Shift ${effectiveShift}: ${shiftRangeLabel}`
                }
                errorText={timeError}
                onChange={(nextHHMM) => {
                  setTimeOverride(nextHHMM);
                  setTimeError(null);
                  setFormDirty(true);
                }}
              />
            </div>
          </div>

          {/* 3. Multi-Select Searchable Combobox Nama Pelaksana / Teknisi */}
          <div
            ref={techSectionRef}
            className={`pt-2.5 border-t border-slate-200 dark:border-slate-700/60 rounded-xl transition-colors ${
              techSelectorError
                ? 'p-3 bg-red-500/[0.08] border border-red-500/60 ring-2 ring-red-500/20'
                : ''
            }`}
          >
            <PmTechnicianMultiSelect
              label="Nama Pelaksana / Teknisi PM"
              required
              options={techFilterState.options}
              value={effectiveSelectedTechs}
              filterMode={techFilterState.mode}
              filterBadgeText={techFilterState.badgeText}
              onEditShiftTeam={() => openTeamModal(true)}
              errorText={techSelectorError}
              onChange={(next) => {
                setSelectedTechsOverride(next);
                if (next.length > 0) setTechSelectorError(null);
                setFormDirty(true);
              }}
            />
          </div>

          {isQuickMode && validationAlert && (
            <div className="rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/40 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300 flex items-start gap-2">
              <FlaticonIcon
                name="triangle-warning"
                variant="sr"
                size="sm"
                className="text-red-600 dark:text-red-400 mt-0.5 shrink-0"
              />
              <span>{validationAlert}</span>
            </div>
          )}
        </div>

        {/* =================================================================== */}
        {/* 2. STICKY PROGRESS INDICATOR BAR & ALERT VALIDASI (HANYA MODE ON)   */}
        {/* =================================================================== */}
        {!isQuickMode && (
          <>
        <div className="sticky top-0 z-20 bg-white/95 dark:bg-[#152033]/95 backdrop-blur-md rounded-2xl border border-slate-200 dark:border-slate-700/60 px-4 py-3 space-y-2 shadow-[var(--shadow-luxury-card)]">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums">
              <FlaticonIcon name="clipboard-list-check" variant="sr" size="xs" className="text-amber-700 dark:text-amber-300" />
              <span>
                Progres: {progressStats.filledItems}/{progressStats.totalItems} Item •{' '}
                {progressStats.uploadedPhotos}/
                {progressStats.requiredPhotos > 0
                  ? progressStats.requiredPhotos
                  : progressStats.totalItems}{' '}
                Foto
                {progressStats.requiredPhotos === 0 ? ' (Opsional)' : ''}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
              {progressStats.temuanCount > 0 && (
                <span className="px-2 py-0.5 rounded-md mieruka-pill-kritis font-semibold">
                  {progressStats.temuanCount} Temuan
                </span>
              )}
              {lastLocalSavedHHMM && (
                <span className="text-[#475569] dark:text-slate-400">
                  Draft tersimpan {lastLocalSavedHHMM}
                </span>
              )}
              <span className="font-mono font-semibold text-amber-800 dark:text-amber-300">
                {progressStats.pct}%
              </span>
            </div>
          </div>

          <div className="w-full h-1.5 rounded-full bg-slate-100/80 dark:bg-white/[0.05] overflow-hidden">
            <div
              className={`h-full transition-colors duration-200 ${
                progressStats.pct >= 100 ? 'bg-emerald-500' : 'bg-[#f59e0b]'
              }`}
              style={{ width: `${progressStats.pct}%` }}
            />
          </div>

          {validationAlert && (
            <div className="pt-1 text-xs font-medium text-red-700 dark:text-red-300 flex items-start gap-2">
              <FlaticonIcon
                name="triangle-warning"
                variant="sr"
                size="sm"
                className="text-red-600 dark:text-red-400 mt-0.5 shrink-0"
              />
              <span>{validationAlert}</span>
            </div>
          )}
        </div>

        {/* =================================================================== */}
        {/* 3. VERTICAL SCROLL LIST ITEM CHECKLIST (MOBILE & PC, NO H-SCROLL)   */}
        {/* =================================================================== */}
        <div className="space-y-3">
          {matchedTemplates.length === 0 && (
            <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-slate-400">
              <span>
                Menampilkan checklist standar untuk frekuensi{' '}
                <strong className="text-amber-800 dark:text-amber-300">{effectiveFreqForDisplay}</strong> (belum ada master item kustom pada frekuensi ini).
              </span>
              {isAdminLevel && (
                <button
                  type="button"
                  onClick={() => setMasterModalOpen(true)}
                  className="text-amber-700 dark:text-amber-300 font-semibold hover:underline cursor-pointer"
                >
                  + Buat Master Item {effectiveFreqForDisplay}
                </button>
              )}
            </div>
          )}

          {answers.map((ans, idx) => {
            const cardErrors = submittedAttempted ? perItemErrors[idx] : undefined;
            const hasError = Boolean(cardErrors && cardErrors.length > 0);
            const photoRequired = isPhotoRequiredForUser(ans);
            const isUploading = Boolean(uploadingByIndex[idx]);
            const isItemComplete =
              isAnswerActualFilled(ans) &&
              isAnswerTemuanValid(ans) &&
              (!photoRequired || Boolean(ans.foto_url));

            return (
              <div
                key={ans.template_id || `${ans.kode}-${idx}`}
                ref={(el) => {
                  itemCardRefs.current[idx] = el;
                }}
                className={`rounded-2xl border p-3.5 sm:p-4 space-y-3 transition-colors shadow-[var(--shadow-luxury-card)] ${
                  hasError
                    ? 'bg-red-500/[0.08] border-red-500/75 ring-2 ring-red-500/25'
                    : ans.ada_temuan || ans.status === 'NG'
                      ? 'bg-white dark:bg-[#152033] border-amber-500/40'
                      : isItemComplete
                        ? 'bg-white dark:bg-[#152033] border-emerald-500/30'
                        : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60'
                }`}
              >
                {/* Baris Utama Card: Kiri (Item Cek + Standar + Aktual + Checkbox Temuan) | Kanan (Foto 1:1) */}
                <div className="flex items-start justify-between gap-3">
                  {/* SISI KIRI CARD */}
                  <div className="min-w-0 flex-1 space-y-3">
                    {/* 1. Nomor & Item Cek + Parameter Standar / Kriteria OK */}
                    <div className="space-y-1">
                      <div className="flex items-start gap-2">
                        <span
                          className={`w-6 h-6 rounded-lg text-xs font-mono font-semibold tabular-nums flex items-center justify-center shrink-0 border ${
                            hasError
                              ? 'bg-red-50 dark:bg-red-500/15 border-red-500/60 text-red-700 dark:text-red-300'
                              : isItemComplete
                                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/45 text-emerald-700 dark:text-emerald-300'
                                : 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <h3 className="text-xs sm:text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] leading-snug break-words pt-0.5">
                          {ans.pertanyaan}
                        </h3>
                      </div>

                      <div className="ml-8 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 px-2.5 py-1.5 text-[11px] leading-relaxed">
                        <span className="text-slate-500 dark:text-slate-400 font-medium">
                          Standar / Kriteria OK:{' '}
                        </span>
                        <span className="text-slate-700 dark:text-slate-300">
                          {ans.parameter_standar || 'Kondisi baik & berfungsi normal'}
                        </span>
                      </div>
                    </div>

                    {/* 2. Input Aktual */}
                    <div className="ml-0 sm:ml-8 space-y-2">
                      <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400">
                        Hasil Aktual Pemeriksaan <span className="text-red-600 dark:text-red-400">*</span>
                      </label>

                      <div className="flex flex-wrap items-center gap-2">
                        {(ans.tipe === 'ok_ng' || ans.tipe === 'ok_ng_nilai') && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                patchItemByIndex(idx, () => ({ status: 'OK' }));
                                setFormDirty(true);
                              }}
                              className={`luxury-tactile px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer border inline-flex items-center gap-1.5 ${
                                ans.status === 'OK'
                                  ? 'mieruka-pill-normal'
                                  : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                              }`}
                            >
                              <FlaticonIcon
                                name="check"
                                variant={ans.status === 'OK' ? 'sr' : 'rr'}
                                size="xs"
                              />
                              <span>OK</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                patchItemByIndex(idx, (cur) => ({
                                  status: 'NG',
                                  ada_temuan: true,
                                  catatan:
                                    cur.catatan && cur.catatan !== '-' ? cur.catatan : '',
                                }));
                                setFormDirty(true);
                              }}
                              className={`luxury-tactile px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer border inline-flex items-center gap-1.5 ${
                                ans.status === 'NG'
                                  ? 'mieruka-pill-kritis'
                                  : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                              }`}
                            >
                              <FlaticonIcon
                                name="cross-small"
                                variant={ans.status === 'NG' ? 'sr' : 'rr'}
                                size="xs"
                              />
                              <span>NG</span>
                            </button>
                          </div>
                        )}

                        {(ans.tipe === 'angka' || ans.tipe === 'ok_ng_nilai') && (
                          <div className="flex items-center gap-1.5 flex-1 min-w-[130px] max-w-[230px]">
                            <input
                              type="number"
                              step="any"
                              inputMode="decimal"
                              value={ans.nilai || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                patchItemByIndex(idx, () => ({ nilai: val }));
                                setFormDirty(true);
                              }}
                              placeholder="Nilai ukur..."
                              className="luxury-input w-full px-3 py-2 rounded-xl text-xs tabular-nums"
                            />
                            {ans.satuan && (
                              <span className="px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[11px] font-mono text-amber-700 dark:text-amber-300 shrink-0">
                                {ans.satuan}
                              </span>
                            )}
                          </div>
                        )}

                        {ans.tipe === 'teks' && (
                          <input
                            type="text"
                            value={ans.nilai || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              patchItemByIndex(idx, () => ({ nilai: val }));
                              setFormDirty(true);
                            }}
                            placeholder="Isi kondisi / hasil pengecekan aktual..."
                            className="luxury-input w-full sm:max-w-md px-3 py-2 rounded-xl text-xs"
                          />
                        )}
                      </div>
                    </div>

                    {/* 3. Checkbox Temuan & Keterangan */}
                    <div className="ml-0 sm:ml-8 pt-0.5">
                      <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={Boolean(ans.ada_temuan)}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            patchItemByIndex(idx, (cur) => ({
                              ada_temuan: checked,
                              catatan: checked
                                ? cur.catatan && cur.catatan !== '-'
                                  ? cur.catatan
                                  : ''
                                : '-',
                            }));
                            setFormDirty(true);
                          }}
                          className="w-4 h-4 accent-amber-600 dark:accent-[#f59e0b] cursor-pointer"
                        />
                        <span
                          className={
                            ans.ada_temuan ? 'text-amber-800 dark:text-amber-300 font-semibold' : 'text-[#475569] dark:text-slate-400'
                          }
                        >
                          Ada Temuan
                        </span>
                        {!ans.ada_temuan && (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            (otomatis tersimpan &ldquo;-&rdquo;)
                          </span>
                        )}
                      </label>
                    </div>
                  </div>

                  {/* SISI KANAN CARD: 4. Upload & Preview Foto Rasio 1:1 (Persegi) */}
                  <div className="w-24 sm:w-28 shrink-0 flex flex-col items-center gap-1.5">
                    {/* Hidden Input Kamera HP (capture="environment") */}
                    <input
                      ref={(el) => {
                        cameraInputsRef.current[idx] = el;
                      }}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      disabled={isUploading}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        void handlePhotoSelected(idx, f);
                      }}
                      className="hidden"
                    />

                    {/* Hidden Input Pilih File / Galeri (accept="image/*") */}
                    <input
                      ref={(el) => {
                        galleryInputsRef.current[idx] = el;
                      }}
                      type="file"
                      accept="image/*"
                      disabled={isUploading}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        void handlePhotoSelected(idx, f);
                      }}
                      className="hidden"
                    />

                    {isUploading ? (
                      <div className="w-24 h-24 sm:w-28 sm:h-28 aspect-square rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 flex flex-col items-center justify-center gap-1.5 text-center p-2">
                        <FlaticonIcon
                          name="refresh"
                          variant="sr"
                          size="md"
                          spin
                          className="text-amber-700 dark:text-amber-300"
                        />
                        <span className="text-[10px] font-medium text-amber-800 dark:text-amber-300 leading-tight">
                          Kompres &amp; watermark...
                        </span>
                      </div>
                    ) : ans.foto_url ? (
                      <>
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => {
                              const gallery = answers
                                .map((item, i) =>
                                  item.foto_url
                                    ? {
                                        idx: i,
                                        url: item.foto_url,
                                        alt: `Item #${i + 1}: ${item.pertanyaan}`,
                                        caption: `Item #${i + 1} · ${item.pertanyaan}`,
                                      }
                                    : null
                                )
                                .filter((x): x is NonNullable<typeof x> => x !== null);
                              const activeIdx = gallery.findIndex((g) => g.idx === idx);
                              if (activeIdx >= 0) {
                                openImageLightbox({ items: gallery, index: activeIdx });
                              } else {
                                setLightboxIndex(idx);
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                openImageLightbox({
                                  url: ans.foto_url || '',
                                  alt: ans.pertanyaan,
                                  caption: `Item #${idx + 1} · ${ans.pertanyaan}`,
                                });
                              }
                            }}
                            title="Klik untuk memperbesar (Zoom) foto 1:1"
                            className="group relative w-24 h-24 sm:w-28 sm:h-28 aspect-square rounded-lg overflow-hidden border border-emerald-500/45 bg-slate-950 cursor-zoom-in shadow-2xs"
                          >
                            <img
                              src={ans.foto_url}
                              alt={`Foto item ${idx + 1}`}
                              className="w-full h-full object-cover aspect-square transition-transform duration-200 group-hover:scale-[1.03]"
                            />
                            <span className="pointer-events-none absolute top-1 left-1 px-1.5 py-0.5 rounded bg-slate-950/75 text-[9.5px] font-mono font-medium text-white tabular-nums">
                              #{idx + 1}
                            </span>
                            <span
                              aria-label="Foto terunggah"
                              className="pointer-events-none absolute top-1 right-1 w-4 h-4 rounded-full bg-emerald-500 text-white flex items-center justify-center shadow-xs"
                            >
                              <FlaticonIcon name="check" size="xs" />
                            </span>
                            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/85 to-transparent px-1.5 py-1 text-[9.5px] font-medium text-white flex items-center justify-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                              <FlaticonIcon name="search" size="xs" />
                              <span>Zoom</span>
                            </div>
                          </div>

                        <div className="w-full grid grid-cols-3 gap-1 text-[10px]">
                          <button
                            type="button"
                            onClick={() => cameraInputsRef.current[idx]?.click()}
                            title="Ganti via Kamera"
                            className="py-1 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer flex items-center justify-center"
                          >
                            <FlaticonIcon name="camera" size="xs" />
                          </button>
                          <button
                            type="button"
                            onClick={() => galleryInputsRef.current[idx]?.click()}
                            title="Ganti dari Galeri / File"
                            className="py-1 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer flex items-center justify-center"
                          >
                            <FlaticonIcon name="picture" size="xs" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemovePhoto(idx)}
                            title="Hapus Foto"
                            className="py-1 rounded-md bg-rose-50 dark:bg-rose-500/15 border border-rose-500/30 text-rose-700 dark:text-rose-300 hover:bg-rose-500/25 cursor-pointer flex items-center justify-center"
                          >
                            <FlaticonIcon name="trash" size="xs" />
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => cameraInputsRef.current[idx]?.click()}
                          className={`luxury-tactile w-24 h-24 sm:w-28 sm:h-28 aspect-square rounded-xl border border-dashed flex flex-col items-center justify-center gap-1 p-2 cursor-pointer text-center ${
                            hasError && photoRequired
                              ? 'bg-red-50 dark:bg-red-500/15 border-red-400 text-red-700 dark:text-red-300'
                              : photoRequired
                                ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 hover:bg-slate-200 dark:hover:bg-[#181D28]'
                                : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                          }`}
                        >
                          <FlaticonIcon name="camera" variant="sr" size="md" />
                          <span className="text-[10.5px] font-semibold leading-tight">
                            Ambil Foto
                          </span>
                          <span className="text-[9.5px] opacity-80 leading-none">
                            {photoRequired ? 'Wajib 1:1' : 'Opsional'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => galleryInputsRef.current[idx]?.click()}
                          className="w-full py-1 px-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[10px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer inline-flex items-center justify-center gap-1"
                        >
                          <FlaticonIcon name="picture" size="xs" />
                          <span>File / Galeri</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Textarea Keterangan Temuan (HANYA tampil jika checkbox "Ada Temuan" dicentang) */}
                {ans.ada_temuan && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700/60 space-y-1">
                    <label className="block text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                      Keterangan Temuan (Item #{idx + 1}) <span className="text-red-600 dark:text-red-400">*</span>
                    </label>
                    <textarea
                      rows={2}
                      value={ans.catatan === '-' ? '' : ans.catatan || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        patchItemByIndex(idx, () => ({ catatan: val }));
                        setFormDirty(true);
                      }}
                      placeholder="Jelaskan detail temuan abnormal / kerusakan & tindakan sementara..."
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                )}

                {/* Indikator Error Spesifik pada Card Item yang Kurang */}
                {hasError && cardErrors && (
                  <div className="rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/45 px-3 py-2 text-[11px] font-semibold text-red-700 dark:text-red-300 flex items-start gap-2">
                    <FlaticonIcon
                      name="triangle-warning"
                      variant="sr"
                      size="xs"
                      className="text-red-700 dark:text-red-300 mt-0.5 shrink-0"
                    />
                    <span>{cardErrors.join(' • ')}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
          </>
        )}

        {/* =================================================================== */}
        {/* 4. CATATAN UMUM & STICKY BOTTOM ACTION BAR                          */}
        {/* =================================================================== */}
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 sm:p-5 space-y-3 shadow-[var(--shadow-luxury-card)] mb-2">
          <div>
            <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
              {isQuickMode ? 'Catatan Singkat (Opsional)' : 'Catatan Umum PM (Opsional)'}
            </label>
            <textarea
              rows={2}
              value={execCatatan}
              onChange={(e) => {
                setExecCatatan(e.target.value);
                setFormDirty(true);
              }}
              placeholder={
                isQuickMode
                  ? 'Catatan singkat pelaksanaan PM (opsional)...'
                  : 'Catatan tambahan kondisi mesin secara keseluruhan...'
              }
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
        </div>

        {(() => {
          const isTimeValid =
            isAdminLevel || isTimeWithinShiftRange(execTime, shiftWorkStart, shiftWorkEnd);
          const hasTech = effectiveSelectedTechs.length > 0;

          if (isQuickMode) {
            const hasShift = [1, 2, 3].includes(effectiveShift);
            const hasValidFreq = Boolean(execFreq && VALID_PM_FREQ_SET.has(execFreq)) && !isBlockedNoPlanForTech;
            const quickChecks: ReadinessCheckItem[] = [
              ...(!hasValidFreq
                ? [
                    {
                      id: 'plan',
                      label: isBlockedNoPlanForTech
                        ? 'Belum ada Plan PM aktif'
                        : 'Frekuensi belum valid',
                      tone: 'warning' as const,
                    },
                  ]
                : []),
              {
                id: 'shift',
                label: hasShift ? `Shift ${effectiveShift} ✓` : 'Shift belum dipilih',
                tone: hasShift ? 'done' : 'warning',
              },
              {
                id: 'pelaksana',
                label: hasTech
                  ? `Teknisi (${effectiveSelectedTechs.length}) ✓`
                  : 'Teknisi belum dipilih',
                tone: hasTech ? 'done' : 'warning',
              },
              {
                id: 'jam',
                label: isTimeValid ? `Waktu ${execTime} ✓` : 'Waktu di luar shift',
                tone: isTimeValid ? 'done' : 'warning',
              },
            ];

            return (
              <StickyFormFooter
                checks={quickChecks}
                statusNote="Mode Cepat"
                actions={
                  <TactileButton
                    type="submit"
                    variant="gold"
                    disabled={submitPm.isPending || isBlockedNoPlanForTech}
                    icon="check"
                    iconVariant="sr"
                    className="px-5 py-2 text-xs font-semibold"
                  >
                    {submitPm.isPending ? 'Menyimpan PM...' : 'Simpan & Selesaikan PM'}
                  </TactileButton>
                }
              />
            );
          }

          const totalItemsCount = answers.length;
          const filledItemsCount = answers.filter((a) => isAnswerActualFilled(a)).length;
          const reqPhotoItems = answers.filter(
            (a) => photoPolicy.globalWajibFoto && a.wajib_foto !== false
          );
          const filledReqPhotoCount = reqPhotoItems.filter((a) => Boolean(a.foto_url)).length;
          const invalidTemuanCount = answers.filter((a) => !isAnswerTemuanValid(a)).length;

          const hasValidFreqFull =
            Boolean(execFreq && VALID_PM_FREQ_SET.has(execFreq)) && !isBlockedNoPlanForTech;
          const pmChecks: ReadinessCheckItem[] = [
            {
              id: 'mesin',
              label: execMesin ? 'Mesin' : 'Mesin kosong',
              tone: execMesin ? 'done' : 'warning',
            },
            ...(!hasValidFreqFull
              ? [
                  {
                    id: 'plan',
                    label: isBlockedNoPlanForTech
                      ? 'Belum ada Plan PM aktif'
                      : 'Frekuensi belum valid',
                    tone: 'warning' as const,
                  },
                ]
              : []),
            {
              id: 'shift_time',
              label: isTimeValid
                ? `Shift ${effectiveShift} · ${execTime}`
                : 'Jam di luar shift',
              tone: isTimeValid ? 'done' : 'warning',
            },
            {
              id: 'pic',
              label: hasTech
                ? `Pelaksana (${effectiveSelectedTechs.length})`
                : 'Pelaksana belum dipilih',
              tone: hasTech ? 'done' : 'warning',
            },
            {
              id: 'items',
              label: `Item ${filledItemsCount}/${totalItemsCount}`,
              tone: totalItemsCount > 0 && filledItemsCount === totalItemsCount ? 'done' : 'warning',
            },
            ...(reqPhotoItems.length > 0
              ? [
                  {
                    id: 'photos',
                    label: `Foto ${filledReqPhotoCount}/${reqPhotoItems.length}`,
                    tone: (
                      filledReqPhotoCount === reqPhotoItems.length ? 'done' : 'warning'
                    ) as ReadinessCheckItem['tone'],
                  },
                ]
              : []),
            ...(invalidTemuanCount > 0
              ? [
                  {
                    id: 'temuan',
                    label: `${invalidTemuanCount} Temuan belum dijelaskan`,
                    tone: 'warning' as const,
                  },
                ]
              : []),
          ];

          return (
            <StickyFormFooter
              checks={pmChecks}
              actions={
                <>
                  <TactileButton
                    variant="secondary"
                    disabled={savingDraft || submitPm.isPending || anyUploading}
                    onClick={() => void handleManualSaveServerDraft()}
                    icon="disk"
                    className="px-3.5 py-2 text-xs"
                  >
                    {savingDraft ? 'Menyimpan Draft...' : 'Simpan Draft Shift'}
                  </TactileButton>

                  <TactileButton
                    type="submit"
                    variant="gold"
                    disabled={submitPm.isPending || anyUploading || isBlockedNoPlanForTech}
                    icon="check"
                    iconVariant="sr"
                    className="px-5 py-2 text-xs font-semibold"
                  >
                    {anyUploading
                      ? 'Menunggu Upload Foto...'
                      : submitPm.isPending
                        ? 'Menyimpan PM...'
                        : 'Simpan & Selesaikan PM'}
                  </TactileButton>
                </>
              }
            />
          );
        })()}
      </form>

      {/* Modal Lightbox Zoom Foto 1:1 */}
      {lightboxIndex !== null &&
        lightboxItem &&
        lightboxItem.foto_url &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="print:hidden no-print fixed inset-0 z-[125] bg-slate-900/50 dark:bg-black/75 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            onClick={(e) => {
              if (e.target === e.currentTarget) setLightboxIndex(null);
            }}
          >
            <div className="bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 rounded-2xl max-w-md w-full overflow-hidden shadow-[var(--shadow-luxury-popover)]">
              <div className="px-4 py-3 bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-mono text-amber-700 dark:text-amber-300">
                    Foto Item #{lightboxIndex + 1} (Rasio 1:1)
                  </p>
                  <h4 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                    {lightboxItem.pertanyaan}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setLightboxIndex(null)}
                  className="w-7 h-7 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] flex items-center justify-center cursor-pointer"
                >
                  <FlaticonIcon name="cross-small" size="sm" />
                </button>
              </div>

              <div className="p-4 bg-black flex items-center justify-center">
                <img
                  src={lightboxItem.foto_url}
                  alt={lightboxItem.pertanyaan}
                  className="w-full max-w-[360px] aspect-square object-cover rounded-xl border border-slate-200 dark:border-slate-700/60"
                />
              </div>

              <div className="px-4 py-3 bg-slate-100 dark:bg-[#1e293b] border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <TactileButton
                    variant="obsidian"
                    onClick={() => {
                      const target = lightboxIndex;
                      setLightboxIndex(null);
                      cameraInputsRef.current[target]?.click();
                    }}
                    icon="camera"
                    className="px-3 py-1.5 text-xs"
                  >
                    Kamera
                  </TactileButton>
                  <TactileButton
                    variant="obsidian"
                    onClick={() => {
                      const target = lightboxIndex;
                      setLightboxIndex(null);
                      galleryInputsRef.current[target]?.click();
                    }}
                    icon="picture"
                    className="px-3 py-1.5 text-xs"
                  >
                    Galeri / File
                  </TactileButton>
                  <TactileButton
                    variant="danger"
                    onClick={() => handleRemovePhoto(lightboxIndex)}
                    icon="trash"
                    className="px-3 py-1.5 text-xs"
                  >
                    Hapus
                  </TactileButton>
                </div>

                <TactileButton
                  variant="secondary"
                  onClick={() => setLightboxIndex(null)}
                  className="px-3 py-1.5 text-xs"
                >
                  Tutup
                </TactileButton>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modal Cepat Pengaturan Master Item Checklist & Edit Plan PM (Khusus Admin & Super Admin) */}
      {isAdminLevel && (
        <>
          <DraggableModal
            open={masterModalOpen}
            onClose={() => setMasterModalOpen(false)}
            title={`Master Item Checklist · ${execMesin} (${effectiveFreqForDisplay})`}
            icon="settings-sliders"
            size="xl"
            footer={
              <TactileButton
                variant="gold"
                onClick={() => setMasterModalOpen(false)}
                className="px-4 py-2 text-xs"
              >
                Selesai
              </TactileButton>
            }
          >
            <PmMasterChecklistManager
              assets={assets}
              plans={plans}
              templates={templates}
              initialAssetId={resolvedAsset?.id || null}
              initialMesinKunci={buildCanonicalMesinKunci(execLokasi, execMesin)}
              initialMachineName={execMesin}
              initialLokasi={execLokasi}
              initialFrekuensi={effectiveFreqForDisplay}
              compactModalMode
            />
          </DraggableModal>

          <PmCopyChecklistModal
            key={`pm-copy-tab-${copyModalNonce}`}
            open={copyModalOpen}
            onClose={() => setCopyModalOpen(false)}
            direction="pull"
            initialTarget={{
              assetId: resolvedAsset?.id || resolvedPlan?.asset_id || null,
              planId: resolvedPlan?.id || null,
              machineName: execMesin,
              lokasi: execLokasi,
              mesinKunci: buildCanonicalMesinKunci(execLokasi, execMesin),
              frekuensi: effectiveFreqForDisplay,
            }}
            assetsProp={assets}
            plansProp={plans}
            templatesProp={templates}
          />

          <PmAssetPlanEditorModal
            open={planEditorOpen && Boolean(resolvedAsset)}
            asset={resolvedAsset}
            allPlans={plans}
            templates={templates}
            canManage={isAdminLevel}
            activeYear={referenceScheduleYear}
            activeMonth={referenceScheduleMonth}
            refDateIso={execDate}
            onClose={() => setPlanEditorOpen(false)}
            onOpenCmmsCard={(assetId) => {
              setPlanEditorOpen(false);
              setPendingAssetCardId(assetId);
              openTab({
                id: 'tab-master-asset',
                moduleKey: 'master_asset',
                title: '5. Alat / Mesin',
              });
            }}
            onOpenMasterChecklist={(target) => {
              setPlanEditorOpen(false);
              const targetFreq = normalizePmFrequencyLabel(target.frekuensi);
              if (activePlanGroups.some((g) => g.frequency === targetFreq) || frequencyMode === 'none') {
                setFreqOverride(targetFreq);
              }
              setMasterModalOpen(true);
            }}
          />
        </>
      )}
    </>
  );
};
