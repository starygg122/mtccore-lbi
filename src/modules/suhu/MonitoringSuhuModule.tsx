import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  DEFAULT_SHIFT_SCHEDULES,
  evaluateMonitoringStatus,
  fetchMonitoringLogDetails,
  MonitoringItem,
  MonitoringLogEnhanced,
  MonitoringZoneScope,
  ShiftSchedule,
  useLatestMonitoringSnapshot,
  useMonitoringItems,
  useMonitoringLogsByDate,
  useSaveExtendOverride,
  useShiftExtendOverrides,
  useShiftSchedules,
  useSubmitMonitoringBatch,
} from '../../hooks/useMonitoringQueries';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import { usePersistedTabSection } from '../../hooks/usePersistedTabSection';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import {
  evaluateShiftModuleWindow,
  getSyncedServerNowMs,
  resolveActiveShiftState,
  useServerTime,
} from '../../hooks/useServerTime';
import {
  isAdminOrSuper,
  isOperationalRole,
} from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { verifyTechnicianSecurityBeforeSave } from '../../hooks/useSecurityGuard';
import {
  guardOfflineSubmit,
  handleSubmitNetworkError,
  OFFLINE_SUBMIT_SAFE_MESSAGE,
} from '../../hooks/useNetworkStatus';
import {
  shiftCodeToNumber,
  shiftNumberToCode,
  useShiftSessionStore,
} from '../../store/useShiftSessionStore';
import { ShiftTechnicianSelector } from '../../components/shift/ShiftTechnicianSelector';
import { supabase } from '../../lib/supabase';
import { useQueryClient } from '@tanstack/react-query';
import { REALTIME_RESUBSCRIBE_EVENT } from '../../hooks/useRealtimeReconnect';
import { ShiftCountdown } from './ShiftTimer';
import { MonitoringLimitsPanel } from './MonitoringLimitsPanel';
import { RiwayatSuhuPanel } from './RiwayatSuhuModule';
import { WaImportDrawer } from './WaImportDrawer';
import { MonitoringShareModal } from './MonitoringShareModal';
import { MonitoringWaSettingsModal } from './MonitoringWaSettingsModal';
import { MonitoringAreaPickerModal } from './MonitoringAreaPickerModal';
import { PHOTO_CLARITY_WARNING_TEXT } from '../../config/monitoringReportConfig';
import {
  computeCombinedMonitoringTimestamps,
  hasItemThreshold,
  resolveMonitoringAbnormalStatus,
  type MonitoringManualStatus,
  type MonitoringReportItem,
  type MonitoringReportPayload,
} from '../../utils/monitoringReportGenerator';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { SecondarySidebar, SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { LiveCameraCapture } from '../../components/ui/LiveCameraCapture';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { FormSkeleton } from '../../components/ui/Skeleton';
import { StickyFormFooter, type ReadinessCheckItem } from '../../components/ui/StickyFormFooter';
import { PhotoSlotCard } from '../../components/ui/PhotoSlotCard';

interface Props {
  parentTab: WorkspaceTab;
  initialSection?: SuhuSecView;
}

type SuhuSecView = 'input' | 'limits' | 'history';

interface FormEntry {
  value: string;
  value_text: string;
  is_off: boolean;
  manual_status: MonitoringManualStatus;
  photo_url: string;
  photo_path: string;
  catatan: string;
}

const COLOR_PILL_CLASSES: Record<string, string> = {
  Merah: 'bg-red-50 dark:bg-red-500/15 border-red-500/50 text-red-700 dark:text-red-300',
  Kuning: 'bg-amber-50 dark:bg-amber-500/15 border-amber-500/50 text-amber-800 dark:text-amber-300',
  Hijau: 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/50 text-emerald-700 dark:text-emerald-300',
  Biru: 'bg-sky-50 dark:bg-sky-500/15 border-sky-500/50 text-sky-700 dark:text-sky-300',
};

const CAUTION_TEXT =
  'Wajib isi dan ambil foto sesuai nama titik dan area yang tertera. Data dianggap tidak valid jika foto dan area berbeda.';

export const MonitoringSuhuModule: React.FC<Props> = ({ parentTab, initialSection }) => {
  const qc = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const pendingSuhuSection = useTabStore((s) => s.pendingSuhuSection);
  const setPendingSuhuSection = useTabStore((s) => s.setPendingSuhuSection);
  const pendingDeepLink = useTabStore((s) => s.pendingDeepLink);
  const sessionShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const sessionOpDate = useShiftSessionStore((s) => s.operationalDate);
  const activeTechnicians = useShiftSessionStore((s) => s.activeTechnicians);
  const pendingDraftToResume = useShiftSessionStore((s) => s.pendingDraftToResume);
  const setPendingDraftToResume = useShiftSessionStore((s) => s.setPendingDraftToResume);
  const registerDraftSaver = useShiftSessionStore((s) => s.registerDraftSaver);
  const unregisterDraftSaver = useShiftSessionStore((s) => s.unregisterDraftSaver);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);

  const isAdminLevel = isAdminOrSuper(currentUser?.role);
  const canInputField = isOperationalRole(currentUser?.role);

  const { serverNowMs, isSynced, wibDate, wibTimeShort, wibTimeFull } = useServerTime(1000);
  const { data: items = [], isLoading: loadingItems } = useMonitoringItems();
  const { data: schedules = DEFAULT_SHIFT_SCHEDULES } = useShiftSchedules();
  const { data: allOverrides = [] } = useShiftExtendOverrides();
  const { data: snapshotRows = [] } = useLatestMonitoringSnapshot();

  const [secView, setSecView] = usePersistedTabSection<SuhuSecView>(
    parentTab.id,
    initialSection || (canInputField ? 'input' : 'history'),
    ['input', 'limits', 'history'] as const
  );
  const [secCollapsed, setSecCollapsed] = useState(false);
  const suhuPerm = useModulePermission('suhu_input', secView);
  const suhuInputPerm = suhuPerm.getSubPerm('input');
  const suhuLimitsPerm = suhuPerm.getSubPerm('limits');
  const suhuHistoryPerm = suhuPerm.getSubPerm('history');

  // Admin dapat memilih tanggal & shift manual; null = ikuti shift aktif jam server WIB
  const [adminSelectedDate, setAdminSelectedDate] = useState<string | null>(null);
  const [adminSelectedShift, setAdminSelectedShift] = useState<number | null>(null);

  const [isFilling, setIsFilling] = useState(false);
  const [practiceMode, setPracticeMode] = useState(false);
  const [autoCreateWo, setAutoCreateWo] = useState(true);
  const [isRevisiMode, setIsRevisiMode] = useState(false);
  const [alasanKoreksi, setAlasanKoreksi] = useState('');
  const [batchCatatan, setBatchCatatan] = useState('');
  const [picSuhuId, setPicSuhuId] = useState('');
  const [picSuhuName, setPicSuhuName] = useState('');
  const [picEnergiId, setPicEnergiId] = useState('');
  const [picEnergiName, setPicEnergiName] = useState('');
  const [savingDraft, setSavingDraft] = useState(false);
  const [formValues, setFormValues] = useState<Record<string, FormEntry>>({});
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [incompleteSummary, setIncompleteSummary] = useState<string[]>([]);
  const [cameraItem, setCameraItem] = useState<MonitoringItem | null>(null);
  const [submitBanner, setSubmitBanner] = useState<string | null>(null);
  // Anti-batal: mulai dicatat HANYA saat user benar-benar mengisi input pertama atau mengambil foto pertama
  const [monitoringStartedAt, setMonitoringStartedAt] = useState<string | null>(null);
  const [areaPickerOpen, setAreaPickerOpen] = useState(false);
  const [selectedZoneScope, setSelectedZoneScope] = useState<MonitoringZoneScope>('Semua Area');
  const [shareModalPayload, setShareModalPayload] = useState<MonitoringReportPayload | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareModalHeading, setShareModalHeading] = useState<string | undefined>(undefined);
  const [partialSaveNotice, setPartialSaveNotice] = useState<{
    savedZone: string;
    waitingZone: string;
    message: string;
  } | null>(null);
  const [loadingShareReport, setLoadingShareReport] = useState(false);

  useEffect(() => {
    if (!pendingSuhuSection) return;
    setSecView(pendingSuhuSection.view);
    if (pendingSuhuSection.view !== 'input') {
      setIsFilling(false);
      setMonitoringStartedAt(null);
    } else {
      setIsFilling(true);
    }
    setPendingSuhuSection(null);
  }, [pendingSuhuSection, setPendingSuhuSection, setSecView]);

  // Deep-link router: /?open=monitoring&id=... -> pindah ke Riwayat agar RiwayatSuhuPanel membuka detail batch
  useEffect(() => {
    if (!pendingDeepLink || pendingDeepLink.open !== 'monitoring') return;
    setSecView('history');
    setIsFilling(false);
    setMonitoringStartedAt(null);
  }, [pendingDeepLink, setSecView]);

  // Quick Extend Drawer & Paste Laporan WA Drawer (Khusus Admin / Super Admin)
  const [extendDrawerOpen, setExtendDrawerOpen] = useState(false);
  const [extendMinInput, setExtendMinInput] = useState('30');
  const [extendReasonInput, setExtendReasonInput] = useState('');
  const [waDrawerOpen, setWaDrawerOpen] = useState(false);
  const [waSettingsModalOpen, setWaSettingsModalOpen] = useState(false);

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

  // Teknisi terkunci mutlak pada shift & tanggal monitoring dari Shift Session Engine / jam server WIB
  const effectiveDate = isAdminLevel
    ? adminSelectedDate ?? sessionOpDate ?? activeServerShift?.operationalDate ?? wibDate
    : sessionOpDate ?? activeServerShift?.operationalDate ?? wibDate;

  const effectiveShift = isAdminLevel
    ? adminSelectedShift ?? (sessionShiftCode ? shiftCodeToNumber(sessionShiftCode) : activeServerShift?.shift ?? 1)
    : sessionShiftCode
    ? shiftCodeToNumber(sessionShiftCode)
    : activeServerShift?.shift ?? 1;

  const { data: logsOnDate = [] } = useMonitoringLogsByDate(effectiveDate);
  const submitBatch = useSubmitMonitoringBatch();
  const saveExtend = useSaveExtendOverride();

  // Sinkronisasi Real-Time Multi-HP (1 akun bersama) untuk status zona & item master + auto-reconnect saat HP bangun
  useEffect(() => {
    const createChannel = () =>
      supabase
        .channel(`monitoring-zone-realtime-${effectiveDate}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'monitoring_logs',
            filter: `log_date=eq.${effectiveDate}`,
          },
          () => {
            qc.invalidateQueries({ queryKey: ['monitoring_logs_by_date', effectiveDate] });
            qc.invalidateQueries({ queryKey: ['monitoring_logs'] });
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'monitoring_items' },
          () => {
            qc.invalidateQueries({ queryKey: ['monitoring_items'] });
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'monitoring_report_groups' },
          () => {
            qc.invalidateQueries({ queryKey: ['monitoring_report_groups'] });
          }
        )
        .subscribe();

    let channel = createChannel();

    const handleResubscribe = () => {
      if (channel.state === 'joined' || channel.state === 'joining') return;
      void supabase.removeChannel(channel);
      channel = createChannel();
    };

    window.addEventListener(REALTIME_RESUBSCRIBE_EVENT, handleResubscribe);

    return () => {
      window.removeEventListener(REALTIME_RESUBSCRIBE_EVENT, handleResubscribe);
      void supabase.removeChannel(channel);
    };
  }, [effectiveDate, qc]);

  const todayLogs = useMemo(() => {
    const map: Record<number, MonitoringLogEnhanced> = {};
    logsOnDate.forEach((log) => {
      map[log.shift] = log;
    });
    return map;
  }, [logsOnDate]);

  const scheduleMap = useMemo(() => {
    const map: Record<number, ShiftSchedule> = {};
    schedules.forEach((sc) => {
      map[sc.shift] = sc;
    });
    return map;
  }, [schedules]);

  const snapshotMap = useMemo(() => {
    const map: Record<string, { value: number | null; log_date: string | null; shift: number | null }> = {};
    snapshotRows.forEach((row) => {
      map[row.item_id] = {
        value: row.latest_value,
        log_date: row.latest_log_date,
        shift: row.latest_shift,
      };
    });
    return map;
  }, [snapshotRows]);

  const currentSchedule = scheduleMap[effectiveShift] || DEFAULT_SHIFT_SCHEDULES[0];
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

  // Sinkronisasi Form Input Monitoring Teknisi:
  // - Shift 1 & 2: Suhu (urut input_order) + Energi Rutin (urut input_order)
  // - Shift 3: Suhu (input_order) + Energi Rutin (input_order) + Energi Shift 3 (input_order)
  const activeItems = useMemo(() => {
    const bucketOf = (it: MonitoringItem) => {
      if (it.category === 'suhu') return 0;
      return it.jenis_shift === 'penuh' ? 2 : 1;
    };
    return items
      .filter((item) => {
        if (!item.is_active) return false;
        if (effectiveShift === 3) return true;
        return item.category === 'suhu' || item.jenis_shift === 'sebagian';
      })
      .sort((a, b) => {
        const ba = bucketOf(a);
        const bb = bucketOf(b);
        if (ba !== bb) return ba - bb;
        const ia = a.input_order ?? 0;
        const ib = b.input_order ?? 0;
        if (ia !== ib) return ia - ib;
        return a.name.localeCompare(b.name, 'id');
      });
  }, [items, effectiveShift]);

  const areaLuarItems = useMemo(
    () => activeItems.filter((it) => it.area_zone === 'Area Luar'),
    [activeItems]
  );

  const areaDalamItems = useMemo(
    () => activeItems.filter((it) => it.area_zone === 'Area Dalam'),
    [activeItems]
  );

  const displayedItems = useMemo(() => {
    if (selectedZoneScope === 'Area Luar') return areaLuarItems;
    if (selectedZoneScope === 'Area Dalam') return areaDalamItems;
    return activeItems;
  }, [activeItems, areaLuarItems, areaDalamItems, selectedZoneScope]);

  const checkAccessForSlot = (
    existingLog?: MonitoringLogEnhanced,
    targetScope: MonitoringZoneScope = 'Semua Area'
  ) => {
    if (isAdminLevel) {
      return { allowed: true, expiredEditWindow: false, reason: null as string | null };
    }

    if (!resolvedWindow.enabled) {
      return {
        allowed: false,
        expiredEditWindow: true,
        reason: resolvedWindow.lockReason || 'Modul Monitoring Suhu nonaktif pada shift ini.',
      };
    }

    if (!existingLog || existingLog.status === 'DRAFT') {
      if (!resolvedWindow.isFillOpen && !existingLog) {
        return {
          allowed: false,
          expiredEditWindow: true,
          reason: resolvedWindow.lockReason || 'Di luar jam pengisian modul.',
        };
      }
      return { allowed: true, expiredEditWindow: false, reason: null };
    }

    // Untuk Multi-HP: jika zona yang dipilih belum selesai, tetap boleh mengisi selama jam pengisian masih buka
    const luarDone = existingLog.area_luar_status === 'selesai';
    const dalamDone = existingLog.area_dalam_status === 'selesai';
    const targetAlreadyDone =
      targetScope === 'Area Luar'
        ? luarDone
        : targetScope === 'Area Dalam'
        ? dalamDone
        : luarDone && dalamDone;

    if (!targetAlreadyDone) {
      if (!resolvedWindow.isFillOpen) {
        return {
          allowed: false,
          expiredEditWindow: true,
          reason: resolvedWindow.lockReason || 'Di luar jam pengisian modul.',
        };
      }
      return { allowed: true, expiredEditWindow: false, reason: null };
    }

    const baseWindow = currentSchedule.edit_window_minutes ?? 15;
    const totalWindow = baseWindow + activeDbOverrideMin;
    const submittedAtMs = new Date(existingLog.submitted_at).getTime();
    const diffMin = (serverNowMs - submittedAtMs) / 60000;
    if (diffMin <= totalWindow) {
      return { allowed: true, expiredEditWindow: false, reason: null };
    }
    return {
      allowed: false,
      expiredEditWindow: true,
      reason: 'Batas waktu edit sudah habis. Hubungi Admin/Super Admin.',
    };
  };

  const openFormForSlot = async (
    existingLog: MonitoringLogEnhanced | undefined,
    chosenScope: MonitoringZoneScope
  ) => {
    if (!canInputField) {
      alert('Role Anda tidak memiliki akses input monitoring lapangan.');
      return;
    }

    const perm = checkAccessForSlot(existingLog, chosenScope);
    if (!perm.allowed && !practiceMode) {
      alert(perm.reason || 'Akses input terkunci.');
      return;
    }

    const scopedItems =
      chosenScope === 'Area Luar'
        ? areaLuarItems
        : chosenScope === 'Area Dalam'
        ? areaDalamItems
        : activeItems;

    const initial: Record<string, FormEntry> = {};
    scopedItems.forEach((it) => {
      initial[it.id] = {
        value: '',
        value_text: '',
        is_off: false,
        manual_status: 'NORMAL',
        photo_url: '',
        photo_path: '',
        catatan: '',
      };
    });

    // Jangan catat monitoring_started_at & jangan klaim status 'sedang_diisi' hanya karena form dibuka
    let restoredStartedAt: string | null = null;
    let nextIsRevisi = false;

    if (existingLog && !practiceMode) {
      if (existingLog.pic_suhu_id) setPicSuhuId(existingLog.pic_suhu_id);
      if (existingLog.pic_suhu_name) setPicSuhuName(existingLog.pic_suhu_name);
      if (existingLog.pic_energi_id) setPicEnergiId(existingLog.pic_energi_id);
      if (existingLog.pic_energi_name) setPicEnergiName(existingLog.pic_energi_name);

      if (existingLog.status === 'DRAFT' && existingLog.draft_payload) {
        const dp = existingLog.draft_payload as {
          formValues?: Record<string, Partial<FormEntry>>;
          batchCatatan?: string;
          monitoringStartedAt?: string | null;
        };
        if (dp.formValues && typeof dp.formValues === 'object') {
          Object.entries(dp.formValues).forEach(([k, v]) => {
            if (initial[k] && v) initial[k] = { ...initial[k], ...v };
          });
        }
        if (dp.monitoringStartedAt) {
          restoredStartedAt = dp.monitoringStartedAt;
        }
        setBatchCatatan(dp.batchCatatan || existingLog.catatan || '');
        nextIsRevisi = false;
        setAlasanKoreksi('');
      } else {
        try {
          const details = await fetchMonitoringLogDetails(existingLog.id);
          const itemById = new Map(scopedItems.map((it) => [it.id, it]));
          let hasExistingDataInScope = false;
          details.forEach((d) => {
            const matchedItem = itemById.get(d.item_id);
            if (!matchedItem) return;
            hasExistingDataInScope = true;
            const inferredManual: MonitoringManualStatus =
              d.manual_status === 'ABNORMAL'
                ? 'ABNORMAL'
                : d.manual_status === 'NORMAL'
                ? 'NORMAL'
                : !hasItemThreshold(matchedItem) && (d.status_isian === 'Bahaya' || d.is_out_of_range)
                ? 'ABNORMAL'
                : 'NORMAL';
            initial[d.item_id] = {
              value: d.value !== null ? String(d.value) : '',
              value_text: d.value_text || '',
              is_off: d.is_off,
              manual_status: inferredManual,
              photo_url: d.photo_url || '',
              photo_path: d.photo_path || '',
              catatan: d.catatan || '',
            };
          });
          nextIsRevisi = hasExistingDataInScope;
          setAlasanKoreksi(hasExistingDataInScope ? existingLog.alasan_koreksi || '' : '');
          setBatchCatatan(existingLog.catatan || '');
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : 'Gagal memuat isian sebelumnya.';
          alert(msg);
          return;
        }
      }
    } else {
      nextIsRevisi = false;
      setAlasanKoreksi('');
      setBatchCatatan('');
    }

    setSelectedZoneScope(chosenScope);
    setIsRevisiMode(nextIsRevisi);
    setMonitoringStartedAt(restoredStartedAt);
    setFormValues(initial);
    setValidationErrors({});
    setIncompleteSummary([]);
    setSubmitBanner(null);
    setAreaPickerOpen(false);
    setSecView('input');
    setIsFilling(true);
  };

  const updateEntry = (itemId: string, patch: Partial<FormEntry>) => {
    setTabDirty(parentTab.id, true);
    // Catat waktu mulai monitoring secara lokal (tanpa menulis draft ke Supabase sebelum submit final)
    setMonitoringStartedAt((prev) => prev ?? new Date(getSyncedServerNowMs()).toISOString());
    setFormValues((prev) => {
      const base = prev[itemId] ?? {
        value: '',
        value_text: '',
        is_off: false,
        manual_status: 'NORMAL' as MonitoringManualStatus,
        photo_url: '',
        photo_path: '',
        catatan: '',
      };
      return {
        ...prev,
        [itemId]: { ...base, ...patch },
      };
    });
    setValidationErrors((prev) => {
      if (!prev[itemId]) return prev;
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  };

  const handleSaveAll = async () => {
    if (!currentUser || !canInputField) return;

    const existingLog = todayLogs[effectiveShift];
    const perm = checkAccessForSlot(existingLog, selectedZoneScope);
    if (!practiceMode && !perm.allowed) {
      alert(perm.reason || 'Jendela waktu pengisian telah ditutup.');
      return;
    }

    if (!practiceMode && isRevisiMode && isAdminLevel && alasanKoreksi.trim().length < 5) {
      const submittedAtMs = existingLog ? new Date(existingLog.submitted_at).getTime() : 0;
      const totalWin = (currentSchedule.edit_window_minutes ?? 15) + activeDbOverrideMin;
      const diffMin = existingLog ? (serverNowMs - submittedAtMs) / 60000 : 0;
      if (existingLog && diffMin > totalWin) {
        alert('Jendela edit sudah lewat. Isi alasan koreksi/revisi minimal 5 karakter sebelum menyimpan.');
        return;
      }
    }

    // Validasi ketat logika AND pada item zona terpilih
    const nextErrors: Record<string, string> = {};
    const summaryList: string[] = [];

    for (const it of displayedItems) {
      const entry = formValues[it.id] || {
        value: '',
        value_text: '',
        is_off: false,
        manual_status: 'NORMAL' as MonitoringManualStatus,
        photo_url: '',
        photo_path: '',
        catatan: '',
      };

      if (entry.is_off) continue;

      let hasValidValue = false;
      if (it.tipe_input === 'angka') {
        const clean = entry.value.trim().replace(',', '.');
        if (clean !== '') {
          const num = Number(clean);
          if (!Number.isFinite(num)) {
            nextErrors[it.id] = 'Nilai angka tidak valid';
            summaryList.push(`${it.name} (nilai angka tidak valid)`);
            continue;
          }
          hasValidValue = true;
          if (!practiceMode && it.kumulatif) {
            const snap = snapshotMap[it.id];
            const sameCurrentSlot =
              snap?.log_date === effectiveDate && snap?.shift === effectiveShift;
            if (
              !sameCurrentSlot &&
              snap?.value !== null &&
              snap?.value !== undefined &&
              num < snap.value
            ) {
              nextErrors[it.id] = `Kumulatif < nilai terakhir (${snap.value} ${it.unit})`;
              summaryList.push(`${it.name} (lebih kecil dari meter terakhir ${snap.value})`);
            }
          }
        }
      } else {
        hasValidValue = entry.value_text.trim() !== '';
      }

      const hasPhoto = Boolean(entry.photo_url.trim());

      if (!hasValidValue && !hasPhoto) {
        nextErrors[it.id] = 'Nilai & foto kamera wajib diisi keduanya';
        summaryList.push(`${it.name} (nilai & foto kosong)`);
      } else if (!hasValidValue && hasPhoto) {
        nextErrors[it.id] = 'Foto sudah ada, nilai angka/pilihan belum diisi';
        summaryList.push(`${it.name} (nilai belum diisi)`);
      } else if (hasValidValue && !hasPhoto) {
        nextErrors[it.id] = 'Nilai sudah diisi, foto kamera langsung wajib diambil';
        summaryList.push(`${it.name} (foto kamera belum diambil)`);
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setValidationErrors(nextErrors);
      setIncompleteSummary(summaryList);
      return;
    }

    setIncompleteSummary([]);

    if (!practiceMode && activeTechnicians.length > 0) {
      const hasSuhuInScope = displayedItems.some((it) => it.category === 'suhu');
      const hasEnergiInScope = displayedItems.some((it) => it.category === 'energi');
      if (hasSuhuInScope && !picSuhuId) {
        alert('Pilih 1 PIC Monitoring Suhu terlebih dahulu dari tim shift aktif.');
        return;
      }
      if (hasEnergiInScope && !picEnergiId) {
        alert('Pilih 1 PIC Monitoring Energi (terpisah) terlebih dahulu dari tim shift aktif.');
        return;
      }
    }

    if (!practiceMode && !(await guardOfflineSubmit(() => localDraft.saveNow()))) {
      setSubmitBanner(OFFLINE_SUBMIT_SAFE_MESSAGE);
      return;
    }

    if (!practiceMode && !(await verifyTechnicianSecurityBeforeSave())) {
      return;
    }

    try {
      const result = await submitBatch.mutateAsync({
        logDate: effectiveDate,
        shift: effectiveShift,
        mode: practiceMode ? 'Test' : 'Normal',
        isRevisi: !practiceMode && isRevisiMode,
        alasanKoreksi: alasanKoreksi.trim(),
        catatan: batchCatatan.trim(),
        autoCreateWo: !practiceMode && autoCreateWo,
        monitoringStartedAt,
        zoneScope: selectedZoneScope,
        items: displayedItems.map((it) => {
          const entry = formValues[it.id] || {
            value: '',
            value_text: '',
            is_off: false,
            manual_status: 'NORMAL' as MonitoringManualStatus,
            photo_url: '',
            photo_path: '',
            catatan: '',
          };
          const itemHasStd = hasItemThreshold(it);
          return {
            item_id: it.id,
            value: entry.is_off ? null : entry.value.trim() || null,
            value_text: entry.is_off ? null : entry.value_text.trim() || null,
            is_off: entry.is_off,
            manual_status: entry.is_off || itemHasStd ? null : entry.manual_status || 'NORMAL',
            photo_url: entry.photo_url || null,
            photo_path: entry.photo_path || null,
            catatan: entry.catatan.trim(),
          };
        }),
      });

      if (!practiceMode && result?.log_id) {
        await supabase.rpc('rpc_attach_shift_pic_metadata', {
          p_table_name: 'monitoring_logs',
          p_record_id: result.log_id,
          p_operational_date: effectiveDate,
          p_shift_code: shiftNumberToCode(effectiveShift),
          p_pic_suhu_id: picSuhuId || null,
          p_pic_suhu_name: picSuhuName || '',
          p_pic_energi_id: picEnergiId || null,
          p_pic_energi_name: picEnergiName || '',
        });
        qc.invalidateQueries({ queryKey: ['shift_drafts_banner'] });
      }

      const fallbackNowIso =
        result.monitoring_submitted_at || new Date(getSyncedServerNowMs()).toISOString();
      const combinedTimes = computeCombinedMonitoringTimestamps({
        startedCandidates: [
          existingLog?.monitoring_started_at,
          existingLog?.area_luar_started_at,
          existingLog?.area_dalam_started_at,
          result.monitoring_started_at,
          monitoringStartedAt,
        ],
        submittedCandidates: [
          existingLog?.monitoring_submitted_at,
          existingLog?.area_luar_completed_at,
          existingLog?.area_dalam_completed_at,
          result.monitoring_submitted_at,
        ],
        fallbackSubmittedAt: fallbackNowIso,
      });

      const hasActiveLuar = areaLuarItems.length > 0;
      const hasActiveDalam = areaDalamItems.length > 0;
      const nextLuarDone =
        !hasActiveLuar ||
        result.area_luar_status === 'selesai' ||
        selectedZoneScope === 'Semua Area' ||
        selectedZoneScope === 'Area Luar';
      const nextDalamDone =
        !hasActiveDalam ||
        result.area_dalam_status === 'selesai' ||
        selectedZoneScope === 'Semua Area' ||
        selectedZoneScope === 'Area Dalam';
      const allZonesCompletedNow = nextLuarDone && nextDalamDone;

      localDraft.clearDraft();
      setTabDirty(parentTab.id, false);
      setIsFilling(false);
      setMonitoringStartedAt(null);

      if (!allZonesCompletedNow) {
        const savedZoneLabel =
          selectedZoneScope === 'Area Luar' ? 'Area Luar' : 'Area Dalam';
        const waitingZoneLabel =
          savedZoneLabel === 'Area Luar' ? 'Area Dalam' : 'Area Luar';
        const waitMsg = `Data ${savedZoneLabel} berhasil disimpan. Menunggu pengisian ${waitingZoneLabel} selesai untuk membuat rekap PDF & Share ke WhatsApp.`;
        setShareModalPayload(null);
        setShareModalOpen(false);
        setPartialSaveNotice({
          savedZone: savedZoneLabel,
          waitingZone: waitingZoneLabel,
          message: waitMsg,
        });
        setSubmitBanner(waitMsg);
        showRealtimeToast(waitMsg, 'info', 5000);
        return;
      }

      const picList = [
        picSuhuName || existingLog?.pic_suhu_name,
        picEnergiName || existingLog?.pic_energi_name,
      ].filter((s): s is string => Boolean(s && s.trim()));
      if (picList.length === 0 && activeTechnicians.length > 0) {
        activeTechnicians.forEach((t) => {
          if (t.nama?.trim()) picList.push(t.nama.trim());
        });
      }
      if (picList.length === 0 && currentUser?.full_name) {
        picList.push(currentUser.full_name);
      }

      // Ambil gabungan detail terbaru dari DB untuk batch shift ini (Area Luar + Area Dalam)
      let reportItems: MonitoringReportItem[] = displayedItems.map((it) => {
        const entry = formValues[it.id] || {
          value: '',
          value_text: '',
          is_off: false,
          manual_status: 'NORMAL' as MonitoringManualStatus,
          photo_url: '',
          photo_path: '',
          catatan: '',
        };
        const status = resolveMonitoringAbnormalStatus(
          it,
          entry.value,
          entry.is_off,
          entry.manual_status
        );
        return {
          itemId: it.id,
          code: it.code,
          name: it.name,
          groupName: it.group_name,
          subGroup: it.sub_group,
          category: it.category,
          areaZone: it.area_zone,
          unit: it.unit,
          minVal: it.min_val,
          maxVal: it.max_val,
          value: entry.is_off ? null : entry.value.trim() || null,
          valueText: entry.is_off ? null : entry.value_text.trim() || null,
          isOff: entry.is_off,
          status,
          manualStatus: hasItemThreshold(it) ? null : entry.manual_status,
          catatan: entry.catatan.trim(),
          photoUrl: entry.photo_url || null,
          photoPath: entry.photo_path || null,
          sortOrder: it.report_order ?? it.sort_order,
        };
      });

      if (!practiceMode && result?.log_id) {
        try {
          const mergedDetails = await fetchMonitoringLogDetails(result.log_id);
          if (mergedDetails.length > 0) {
            const itemMetaMap = new Map(items.map((x) => [x.id, x]));
            reportItems = mergedDetails.map((d) => {
              const meta = itemMetaMap.get(d.item_id);
              const status = d.is_off || d.status_isian === 'OFF'
                ? ('OFF' as const)
                : d.status_isian === 'Bahaya' || d.is_out_of_range || d.manual_status === 'ABNORMAL'
                ? ('ABNORMAL' as const)
                : ('NORMAL' as const);
              return {
                itemId: d.item_id,
                code: meta?.code || d.monitoring_items?.code || '',
                name: meta?.name || d.monitoring_items?.name || '-',
                groupName: meta?.group_name || d.monitoring_items?.group_name || 'Lainnya',
                subGroup: meta?.sub_group,
                category: meta?.category || d.monitoring_items?.category || 'suhu',
                areaZone:
                  meta?.area_zone ||
                  d.monitoring_items?.area_zone ||
                  ((meta?.category || d.monitoring_items?.category) === 'energi'
                    ? 'Area Luar'
                    : 'Area Dalam'),
                unit: meta?.unit || d.monitoring_items?.unit || '',
                minVal: meta?.min_val ?? d.monitoring_items?.min_val ?? null,
                maxVal: meta?.max_val ?? d.monitoring_items?.max_val ?? null,
                value: d.value,
                valueText: d.value_text,
                isOff: d.is_off,
                status,
                manualStatus: d.manual_status ?? null,
                catatan: d.catatan || '',
                photoUrl: d.photo_url,
                photoPath: d.photo_path,
                sortOrder:
                  meta?.report_order ??
                  d.monitoring_items?.report_order ??
                  meta?.sort_order ??
                  d.monitoring_items?.sort_order ??
                  0,
              };
            });
          }
        } catch {
          // Gunakan reportItems dari state lokal jika fetch gabungan gagal sesaat
        }
      }

      const reportPayload: MonitoringReportPayload = {
        logDate: effectiveDate,
        shift: effectiveShift,
        batchCode: result.batch_code,
        mode: result.mode,
        picNames: picList,
        monitoringStartedAt: combinedTimes.monitoringStartedAt,
        monitoringSubmittedAt: combinedTimes.monitoringSubmittedAt,
        items: reportItems,
      };

      const abnormalTotal = reportPayload.items.filter((i) => i.status === 'ABNORMAL').length;

      setPartialSaveNotice(null);
      setShareModalPayload(reportPayload);
      setShareModalHeading(
        `Seluruh Area Monitoring Shift ${effectiveShift} Telah Selesai! Bagikan Rekap Lengkap & PDF ke WhatsApp sekarang?`
      );
      setShareModalOpen(true);
      setSubmitBanner(
        result.mode === 'Test'
          ? `Simulasi Mode Latihan (${result.batch_code}) tersimpan ke log Test tanpa memengaruhi data produksi.`
          : `Seluruh Area Monitoring Shift ${effectiveShift} telah selesai (${result.batch_code}). Abnormal: ${abnormalTotal}${
              result.auto_wo_created > 0 ? `, Auto-WO dibuat: ${result.auto_wo_created}` : ''
            }.`
      );
    } catch (err: unknown) {
      if (await handleSubmitNetworkError(err, () => localDraft.saveNow())) {
        setSubmitBanner(OFFLINE_SUBMIT_SAFE_MESSAGE);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan data monitoring.';
      alert('Error menyimpan data: ' + msg);
    }
  };

  const localDraftPayload = useMemo(
    () => ({
      isFilling,
      selectedZoneScope,
      formValues,
      batchCatatan,
      alasanKoreksi,
      picSuhuId,
      picSuhuName,
      picEnergiId,
      picEnergiName,
      monitoringStartedAt,
      isRevisiMode,
    }),
    [
      isFilling,
      selectedZoneScope,
      formValues,
      batchCatatan,
      alasanKoreksi,
      picSuhuId,
      picSuhuName,
      picEnergiId,
      picEnergiName,
      monitoringStartedAt,
      isRevisiMode,
    ]
  );

  const localDraft = useLocalDraftSync({
    formKey: 'monitoring_suhu',
    contextId: `${effectiveDate}_S${effectiveShift}`,
    data: localDraftPayload,
    enabled: canInputField && !practiceMode,
    useIndexedDb: true,
    isDirty: (d) =>
      d.isFilling &&
      (Boolean(d.batchCatatan.trim()) ||
        Boolean(d.picSuhuId) ||
        Boolean(d.picEnergiId) ||
        Object.values(d.formValues || {}).some(
          (v) =>
            Boolean(v.value?.trim()) ||
            Boolean(v.value_text?.trim()) ||
            Boolean(v.photo_url?.trim()) ||
            Boolean(v.is_off) ||
            Boolean(v.catatan?.trim())
        )),
    onRestore: (restored) => {
      if (!restored || typeof restored !== 'object') return;
      if (restored.selectedZoneScope) setSelectedZoneScope(restored.selectedZoneScope);
      if (restored.formValues && typeof restored.formValues === 'object') {
        setFormValues(restored.formValues);
      }
      if (typeof restored.batchCatatan === 'string') setBatchCatatan(restored.batchCatatan);
      if (typeof restored.alasanKoreksi === 'string') setAlasanKoreksi(restored.alasanKoreksi);
      if (typeof restored.picSuhuId === 'string') setPicSuhuId(restored.picSuhuId);
      if (typeof restored.picSuhuName === 'string') setPicSuhuName(restored.picSuhuName);
      if (typeof restored.picEnergiId === 'string') setPicEnergiId(restored.picEnergiId);
      if (typeof restored.picEnergiName === 'string') setPicEnergiName(restored.picEnergiName);
      if (restored.monitoringStartedAt !== undefined) {
        setMonitoringStartedAt(restored.monitoringStartedAt);
      }
      if (typeof restored.isRevisiMode === 'boolean') setIsRevisiMode(restored.isRevisiMode);
      if (restored.isFilling) {
        setIsFilling(true);
        setSecView('input');
      }
    },
  });

  const handleResetLocalDraft = useCallback(() => {
    if (!window.confirm('Hapus draft lokal di perangkat ini dan reset seluruh isian form?')) {
      return;
    }
    localDraft.clearDraft();
    const emptyMap: Record<string, FormEntry> = {};
    displayedItems.forEach((it) => {
      emptyMap[it.id] = {
        value: '',
        value_text: '',
        is_off: false,
        manual_status: 'NORMAL',
        photo_url: '',
        photo_path: '',
        catatan: '',
      };
    });
    setFormValues(emptyMap);
    setBatchCatatan('');
    setAlasanKoreksi('');
    setMonitoringStartedAt(null);
    setValidationErrors({});
    setIncompleteSummary([]);
    setTabDirty(parentTab.id, false);
    showRealtimeToast('Draft lokal Monitoring Suhu & Energi telah dibersihkan.', 'info', 2500);
  }, [displayedItems, localDraft, parentTab.id, setTabDirty, showRealtimeToast]);

  // Draft dikunci lokal di browser/perangkat masing-masing (IndexedDB) — tidak disinkronkan ke DB sebelum submit final
  const saveMonitoringDraftNow = useCallback(
    async (silent = false) => {
      if (!currentUser || !canInputField || practiceMode) return;
      if (!silent) setSavingDraft(true);
      try {
        await localDraft.saveNow();
        setTabDirty(parentTab.id, false);
        if (!silent) {
          showRealtimeToast('Draft Monitoring tersimpan lokal di perangkat ini.', 'info', 2800);
        }
      } catch (err) {
        if (!silent) {
          alert(err instanceof Error ? err.message : 'Gagal menyimpan draft lokal.');
        }
      } finally {
        if (!silent) setSavingDraft(false);
      }
    },
    [
      canInputField,
      currentUser,
      localDraft,
      parentTab.id,
      practiceMode,
      setTabDirty,
      showRealtimeToast,
    ]
  );

  React.useEffect(() => {
    if (!isFilling || practiceMode) {
      unregisterDraftSaver('monitoring-suhu');
      return;
    }
    registerDraftSaver('monitoring-suhu', () => saveMonitoringDraftNow(true));
    return () => unregisterDraftSaver('monitoring-suhu');
  }, [isFilling, practiceMode, registerDraftSaver, saveMonitoringDraftNow, unregisterDraftSaver]);

  React.useEffect(() => {
    if (
      pendingDraftToResume &&
      pendingDraftToResume.module === 'monitoring' &&
      activeItems.length > 0
    ) {
      const dp = pendingDraftToResume.draft_payload as {
        formValues?: Record<string, Partial<FormEntry>>;
        batchCatatan?: string;
        monitoringStartedAt?: string | null;
      };
      const initial: Record<string, FormEntry> = {};
      activeItems.forEach((it) => {
        initial[it.id] = {
          value: '',
          value_text: '',
          is_off: false,
          manual_status: 'NORMAL',
          photo_url: '',
          photo_path: '',
          catatan: '',
          ...(dp?.formValues?.[it.id] || {}),
        };
      });
      setFormValues(initial);
      setBatchCatatan(dp?.batchCatatan || '');
      setMonitoringStartedAt(dp?.monitoringStartedAt ?? null);
      setIsRevisiMode(false);
      setIsFilling(true);
      setSecView('input');
      setPendingDraftToResume(null);
    }
  }, [activeItems, pendingDraftToResume, setPendingDraftToResume]);

  const handleSaveQuickExtend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !isAdminLevel) return;
    if (extendReasonInput.trim().length < 5) {
      alert('Isi alasan extend minimal 5 karakter.');
      return;
    }
    try {
      await saveExtend.mutateAsync({
        tanggal: effectiveDate,
        shift: effectiveShift,
        extend_menit: Number(extendMinInput) || 0,
        alasan: extendReasonInput.trim(),
        created_by: currentUser.id,
        created_by_name: currentUser.full_name,
      });
      setExtendReasonInput('');
      setExtendDrawerOpen(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan extend waktu.';
      alert(msg);
    }
  };

  const filledCompleteCount = displayedItems.filter((it) => {
    const entry = formValues[it.id];
    if (!entry) return false;
    if (entry.is_off) return true;
    const hasVal =
      it.tipe_input === 'angka' ? entry.value.trim() !== '' : entry.value_text.trim() !== '';
    const hasPhoto = Boolean(entry.photo_url.trim());
    return hasVal && hasPhoto;
  }).length;

  const groupedItems = useMemo(() => {
    const groups: Array<{ zone: string; group: string; sub: string; list: MonitoringItem[] }> = [];
    for (const item of displayedItems) {
      const last = groups[groups.length - 1];
      if (
        last &&
        last.zone === item.area_zone &&
        last.group === item.group_name &&
        last.sub === item.sub_group
      ) {
        last.list.push(item);
      } else {
        groups.push({
          zone: item.area_zone,
          group: item.group_name,
          sub: item.sub_group,
          list: [item],
        });
      }
    }
    return groups;
  }, [displayedItems]);

  const existingCurrent = todayLogs[effectiveShift];
  const slotPerm = checkAccessForSlot(existingCurrent, 'Semua Area');

  // Gatekeeping cerdas: dianggap lengkap 100% jika seluruh zona yang memiliki item aktif sudah berstatus 'selesai'
  const isCurrentShiftAllZonesComplete = useMemo(() => {
    if (activeItems.length === 0 || !existingCurrent) return false;
    const luarDone =
      areaLuarItems.length === 0 || existingCurrent.area_luar_status === 'selesai';
    const dalamDone =
      areaDalamItems.length === 0 || existingCurrent.area_dalam_status === 'selesai';
    return luarDone && dalamDone;
  }, [activeItems.length, areaLuarItems.length, areaDalamItems.length, existingCurrent]);

  const handleOpenCompleteShareFromCard = async () => {
    if (!existingCurrent || !isCurrentShiftAllZonesComplete || loadingShareReport) return;
    setLoadingShareReport(true);
    try {
      const mergedDetails = await fetchMonitoringLogDetails(existingCurrent.id);
      if (mergedDetails.length === 0) {
        alert('Detail monitoring untuk shift ini belum tersedia.');
        return;
      }

      const itemMetaMap = new Map(items.map((x) => [x.id, x]));
      const reportItems: MonitoringReportItem[] = mergedDetails.map((d) => {
        const meta = itemMetaMap.get(d.item_id);
        const status = d.is_off || d.status_isian === 'OFF'
          ? ('OFF' as const)
          : d.status_isian === 'Bahaya' || d.is_out_of_range || d.manual_status === 'ABNORMAL'
          ? ('ABNORMAL' as const)
          : ('NORMAL' as const);
        return {
          itemId: d.item_id,
          code: meta?.code || d.monitoring_items?.code || '',
          name: meta?.name || d.monitoring_items?.name || '-',
          groupName: meta?.group_name || d.monitoring_items?.group_name || 'Lainnya',
          subGroup: meta?.sub_group,
          category: meta?.category || d.monitoring_items?.category || 'suhu',
          areaZone:
            meta?.area_zone ||
            d.monitoring_items?.area_zone ||
            ((meta?.category || d.monitoring_items?.category) === 'energi'
              ? 'Area Luar'
              : 'Area Dalam'),
          unit: meta?.unit || d.monitoring_items?.unit || '',
          minVal: meta?.min_val ?? d.monitoring_items?.min_val ?? null,
          maxVal: meta?.max_val ?? d.monitoring_items?.max_val ?? null,
          value: d.value,
          valueText: d.value_text,
          isOff: d.is_off,
          status,
          manualStatus: d.manual_status ?? null,
          catatan: d.catatan || '',
          photoUrl: d.photo_url,
          photoPath: d.photo_path,
          sortOrder:
            meta?.report_order ??
            d.monitoring_items?.report_order ??
            meta?.sort_order ??
            d.monitoring_items?.sort_order ??
            0,
        };
      });

      const pics = [existingCurrent.pic_suhu_name, existingCurrent.pic_energi_name].filter(
        (s): s is string => Boolean(s && s.trim())
      );
      if (pics.length === 0 && existingCurrent.submitted_by) {
        pics.push(existingCurrent.submitted_by);
      }

      const combinedTimes = computeCombinedMonitoringTimestamps({
        startedCandidates: [
          existingCurrent.monitoring_started_at,
          existingCurrent.area_luar_started_at,
          existingCurrent.area_dalam_started_at,
        ],
        submittedCandidates: [
          existingCurrent.monitoring_submitted_at,
          existingCurrent.area_luar_completed_at,
          existingCurrent.area_dalam_completed_at,
          existingCurrent.submitted_at,
        ],
        fallbackSubmittedAt: existingCurrent.submitted_at,
      });

      setShareModalPayload({
        logDate: existingCurrent.log_date,
        shift: existingCurrent.shift,
        batchCode: existingCurrent.batch_code,
        mode: existingCurrent.mode,
        picNames: pics,
        monitoringStartedAt: combinedTimes.monitoringStartedAt,
        monitoringSubmittedAt: combinedTimes.monitoringSubmittedAt,
        items: reportItems,
      });
      setShareModalHeading(
        `Seluruh Area Monitoring Shift ${existingCurrent.shift} Telah Selesai! Bagikan Rekap Lengkap & PDF ke WhatsApp sekarang?`
      );
      setShareModalOpen(true);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal memuat rekap lengkap shift.');
    } finally {
      setLoadingShareReport(false);
    }
  };

  const secItems: SecBarItem[] = suhuPerm.filterSecItems([
    {
      id: 'input',
      label: 'Input Monitoring',
      description: `Shift ${effectiveShift} • ${activeItems.length} titik`,
      icon: 'thermometer-half' as const,
      badge: activeItems.length,
      badgeTone: 'gold' as const,
    },
    {
      id: 'limits',
      label: 'Setting Suhu & Energi',
      description: 'Zona Luar/Dalam, Batas & Urutan',
      icon: 'settings-sliders' as const,
    },
    {
      id: 'history',
      label: 'Riwayat Suhu & Foto',
      description: 'Log historis, alarm & foto',
      icon: 'file-excel' as const,
    },
  ]);

  useEffect(() => {
    if (secItems.length > 0 && !secItems.some((it) => it.id === secView)) {
      setSecView(secItems[0].id as SuhuSecView);
    }
  }, [secItems, secView]);

  const shiftRangeText = `${resolvedWindow.shiftStartStr} - ${resolvedWindow.shiftEndStr}`;
  const fillRangeText = `${resolvedWindow.fillStartStr} - ${resolvedWindow.fillEndStr}`;

  const technicianActionLabel = !slotPerm.allowed && !practiceMode
    ? `Shift ${effectiveShift} — Terkunci`
    : practiceMode
    ? `Shift ${effectiveShift} — Mulai Latihan`
    : existingCurrent
    ? `Shift ${effectiveShift} — Edit Data`
    : `Shift ${effectiveShift} — Mulai Isi`;

  return (
    <div className="w-full px-4 sm:px-5 py-4 pb-10">
      <div className="flex flex-col lg:flex-row items-start gap-4">
        <SecondarySidebar
          title="Monitoring Suhu"
          items={secItems}
          activeItemId={secView}
          onSelect={(id) => {
            setSecView(id as SuhuSecView);
            if (id !== 'input') {
              setIsFilling(false);
              setMonitoringStartedAt(null);
            }
          }}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((prev) => !prev)}
          footer={
            <div className="flex items-center justify-between">
              <span>Server WIB</span>
              <span className="font-mono font-bold text-amber-800 dark:text-amber-300">{wibTimeShort}</span>
            </div>
          }
        />

        {/* Konten Utama (Fluid Penuh Layar) */}
        <div className="flex-1 min-w-0 w-full">
          {secView === 'limits' && suhuLimitsPerm.view && <MonitoringLimitsPanel items={items} />}
          {secView === 'history' && suhuHistoryPerm.view && <RiwayatSuhuPanel />}

          {/* VIEW: INPUT MONITORING SUHU & ENERGI */}
          {suhuInputPerm.view && secView === 'input' && !isFilling && (
            <div className="@container w-full space-y-5">
              {/* Header & Toggle Latihan */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-medium text-[#475569] dark:text-slate-400">Input Monitoring Suhu</p>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      {isSynced ? 'Server WIB' : 'Sinkronisasi'}
                    </span>
                  </div>
                  <h2 className="text-2xl font-bold text-[#0f172a] dark:text-[#f8fafc] mt-0.5">{currentUser?.full_name}</h2>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {isAdminLevel && (
                    <TactileButton
                      variant="obsidian"
                      icon="bell"
                      iconSize="sm"
                      onClick={() => setWaSettingsModalOpen(true)}
                      className="px-3.5 py-2 text-xs font-semibold"
                    >
                      Pengaturan Notifikasi WA
                    </TactileButton>
                  )}

                  {isAdminLevel && (suhuInputPerm.create || suhuInputPerm.edit) && (
                    <TactileButton
                      variant="gold"
                      icon="clipboard-list-check"
                      iconVariant="sr"
                      iconSize="sm"
                      onClick={() => setWaDrawerOpen(true)}
                      className="px-3.5 py-2 text-xs font-semibold"
                    >
                      Paste Laporan WA
                    </TactileButton>
                  )}

                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#152033] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer transition-colors">
                    <input
                      type="checkbox"
                      checked={practiceMode}
                      onChange={(e) => setPracticeMode(e.target.checked)}
                      className="rounded accent-amber-600 dark:accent-[#f59e0b]"
                    />
                    <span>Mode Latihan (Log Test)</span>
                  </label>
                </div>
              </div>

              {submitBanner && (
                <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/35 text-xs text-emerald-700 dark:text-emerald-300 font-medium flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <FlaticonIcon name="check-circle" variant="sr" size="md" />
                    <span>{submitBanner}</span>
                  </div>
                  {shareModalPayload && (
                    <TactileButton
                      variant="emerald"
                      icon="arrow-up-right"
                      iconSize="sm"
                      onClick={() => setShareModalOpen(true)}
                      className="px-3 py-1.5 text-[11px] font-bold shrink-0"
                    >
                      Bagikan WA / PDF
                    </TactileButton>
                  )}
                </div>
              )}

              {/* Banner Caution Permanen Kesesuaian Titik & Area */}
              <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-500/15 border border-amber-500/35 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
                <FlaticonIcon
                  name="triangle-warning"
                  variant="sr"
                  size="md"
                  className="text-amber-700 dark:text-amber-400 shrink-0 mt-0.5"
                />
                <p className="font-semibold leading-relaxed">{CAUTION_TEXT}</p>
              </div>

              {/* Strip Info Header: Admin vs Teknisi */}
              {isAdminLevel ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="bg-white dark:bg-[#152033] p-4 rounded-2xl border border-slate-200 dark:border-slate-700/60 shadow-[var(--shadow-luxury-card)]">
                    <span className="text-xs text-slate-500 dark:text-slate-400 block mb-1">Shift Terpilih</span>
                    <div className="flex items-baseline gap-2">
                      <span className="text-xl font-bold text-amber-800 dark:text-amber-300">Shift {effectiveShift}</span>
                      <span className="text-xs font-mono text-[#475569] dark:text-slate-400">{shiftRangeText}</span>
                    </div>
                  </div>
                  <div className="bg-white dark:bg-[#152033] p-4 rounded-2xl border border-slate-200 dark:border-slate-700/60 shadow-[var(--shadow-luxury-card)]">
                    <span className="text-xs text-slate-500 dark:text-slate-400 block mb-1">Tanggal Monitoring</span>
                    <input
                      type="date"
                      value={effectiveDate}
                      onChange={(e) => setAdminSelectedDate(e.target.value)}
                      className="text-sm font-bold text-[#0f172a] dark:text-[#f8fafc] bg-transparent outline-none w-full"
                    />
                  </div>
                  <div className="bg-white dark:bg-[#152033] p-4 rounded-2xl border border-slate-200 dark:border-slate-700/60 shadow-[var(--shadow-luxury-card)]">
                    <span className="text-xs text-slate-500 dark:text-slate-400 block mb-1">Jam Server (WIB)</span>
                    <span className="text-xl font-bold text-amber-700 dark:text-amber-300 font-mono">
                      {wibTimeFull}
                    </span>
                  </div>
                </div>
              ) : (
                /* TAMPILAN TEKNISI (Simpel, Terkunci Otomatis, HH:MM tanpa detik) */
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="bg-white dark:bg-[#152033] px-4 py-3.5 rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 shadow-[var(--shadow-luxury-card)]">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block mb-0.5">
                      Shift Aktif • Jam Kerja (Terkunci)
                    </span>
                    <div className="flex items-baseline gap-2">
                      <span className="text-lg font-bold text-amber-800 dark:text-amber-300">Shift {effectiveShift}</span>
                      <span className="text-xs font-mono text-[#475569] dark:text-slate-400">{shiftRangeText}</span>
                    </div>
                  </div>
                  <div className="bg-white dark:bg-[#152033] px-4 py-3.5 rounded-2xl border border-slate-200 dark:border-slate-700/60 shadow-[var(--shadow-luxury-card)]">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block mb-0.5">Tanggal Monitoring</span>
                    <span className="text-base font-bold text-[#0f172a] dark:text-[#f8fafc] font-mono">{effectiveDate}</span>
                  </div>
                  <div className="bg-white dark:bg-[#152033] px-4 py-3.5 rounded-2xl border border-slate-200 dark:border-slate-700/60 shadow-[var(--shadow-luxury-card)]">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block mb-0.5">Jam Sekarang (WIB)</span>
                    <span className="text-lg font-bold text-amber-700 dark:text-amber-300 font-mono">{wibTimeShort}</span>
                  </div>
                </div>
              )}

              {/* Tombol Pilihan Shift — HANYA untuk Admin & Super Admin; Label "Shift 1", "Shift 2", "Shift 3" saja */}
              {isAdminLevel && (
                <div className="flex flex-wrap gap-2">
                  {[1, 2, 3].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setAdminSelectedShift(s)}
                      className={`luxury-tactile px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition cursor-pointer ${
                        effectiveShift === s
                          ? 'luxury-btn-gold border-[#F3DC99]/40 font-bold'
                          : 'bg-white dark:bg-[#152033] text-[#475569] dark:text-slate-400 border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                      }`}
                    >
                      Shift {s}
                    </button>
                  ))}
                </div>
              )}

              {/* Kartu Monitoring Shift Aktif */}
              <div className="bg-white dark:bg-[#152033] p-6 rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 shadow-[var(--shadow-luxury-card)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-medium tabular-nums bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40">
                      {activeItems.length} Titik (Luar {areaLuarItems.length} · Dalam{' '}
                      {areaDalamItems.length})
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-medium tabular-nums bg-slate-100/80 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700/60">
                      Jam Kerja {shiftRangeText}
                    </span>
                    {practiceMode && <StatusBadge tone="waspada" label="Mode Latihan Aktif" />}
                  </div>

                  {!practiceMode && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {(
                        [
                          {
                            label: 'Area Luar',
                            status: existingCurrent?.area_luar_status || 'belum',
                          },
                          {
                            label: 'Area Dalam',
                            status: existingCurrent?.area_dalam_status || 'belum',
                          },
                        ] as const
                      ).map((z) => (
                        <span
                          key={z.label}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                            z.status === 'selesai'
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                              : z.status === 'sedang_diisi'
                              ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-500/45 text-amber-800 dark:text-amber-300'
                              : 'bg-slate-100/80 dark:bg-white/[0.05] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                          }`}
                        >
                          <span>{z.label}:</span>
                          <strong>
                            {z.status === 'selesai'
                              ? 'Sudah Selesai'
                              : z.status === 'sedang_diisi'
                              ? 'Sedang Diisi'
                              : 'Belum Diisi'}
                          </strong>
                        </span>
                      ))}
                    </div>
                  )}

                  <h3 className="text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                    Monitoring Shift {effectiveShift}
                  </h3>

                  <p className="text-xs text-[#475569] dark:text-slate-400">
                    Jendela pengisian Suhu &amp; Energi:{' '}
                    <strong className="text-[#0f172a] dark:text-[#f8fafc] font-mono tabular-nums">{fillRangeText} WIB</strong>
                    {isAdminLevel && (
                      <span className="text-amber-700 dark:text-amber-300 ml-2">· Admin akses bebas jam</span>
                    )}
                  </p>

                  <ShiftCountdown
                    targetEndMs={
                      !practiceMode && resolvedWindow.isBeforeFillStart
                        ? resolvedWindow.fillStartMs
                        : resolvedWindow.fillEndEffectiveMs
                    }
                    extendMinutes={!practiceMode && resolvedWindow.isBeforeFillStart ? 0 : activeDbOverrideMin}
                    serverNowMs={serverNowMs}
                    labelPrefix={
                      !practiceMode && resolvedWindow.isBeforeFillStart
                        ? 'Jendela isi dibuka'
                        : 'Batas isi'
                    }
                  />

                  {!slotPerm.allowed && !practiceMode && slotPerm.reason && (
                    <p className="text-xs font-semibold text-red-700 dark:text-red-300 flex items-center gap-1.5">
                      <FlaticonIcon name="lock" variant="sr" size="sm" />
                      <span>{slotPerm.reason}</span>
                    </p>
                  )}

                  {existingCurrent && !practiceMode && (
                    <p className="text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                      Sudah diisi oleh {existingCurrent.submitted_by} ({existingCurrent.batch_code || 'tersimpan'})
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0 relative z-10">
                  {((existingCurrent && suhuInputPerm.edit) ||
                    (!existingCurrent && suhuInputPerm.create) ||
                    practiceMode) && (
                    <TactileButton
                      variant="gold"
                      disabled={loadingItems || (!slotPerm.allowed && !practiceMode)}
                      onClick={() => setAreaPickerOpen(true)}
                      icon={!slotPerm.allowed && !practiceMode ? 'lock' : 'edit'}
                      iconVariant="sr"
                      iconSize="md"
                      className="px-5 py-2.5 text-sm font-bold"
                    >
                      {isAdminLevel
                        ? !slotPerm.allowed && !practiceMode
                          ? 'Terkunci'
                          : practiceMode
                          ? 'Mulai Latihan'
                          : existingCurrent
                          ? 'Pilih Area / Edit Data'
                          : 'Mulai Isi'
                        : technicianActionLabel}
                    </TactileButton>
                  )}

                  {!practiceMode && (
                    <TactileButton
                      variant={isCurrentShiftAllZonesComplete ? 'emerald' : 'secondary'}
                      icon="arrow-up-right"
                      iconVariant="sr"
                      iconSize="sm"
                      disabled={!isCurrentShiftAllZonesComplete || loadingShareReport}
                      onClick={() => void handleOpenCompleteShareFromCard()}
                      title={
                        isCurrentShiftAllZonesComplete
                          ? 'Buka ulang modal Share WhatsApp & Download PDF Rekap Lengkap'
                          : 'Aktif otomatis setelah seluruh area aktif selesai diisi'
                      }
                      className="px-4 py-2.5 text-xs font-bold"
                    >
                      {loadingShareReport ? 'Memuat Rekap...' : 'Share Rekap WA & PDF'}
                    </TactileButton>
                  )}

                  {isAdminLevel && (
                    <TactileButton
                      variant="obsidian"
                      icon="clock"
                      iconSize="sm"
                      onClick={() => {
                        setExtendMinInput(String(activeDbOverrideMin || 30));
                        setExtendDrawerOpen(true);
                      }}
                      className="px-3.5 py-2.5 text-xs"
                    >
                      Extend Waktu {activeDbOverrideMin > 0 ? `(+${activeDbOverrideMin}m)` : ''}
                    </TactileButton>
                  )}
                </div>
              </div>

              {/* Panel Status Hari Ini — KHUSUS Super Admin & Admin (disembunyikan untuk Teknisi) */}
              {isAdminLevel && (
                <div className="bg-white dark:bg-[#152033] p-5 rounded-2xl border border-slate-200 dark:border-slate-700/60 shadow-[var(--shadow-luxury-card)] space-y-3">
                  <h4 className="font-bold text-[#0f172a] dark:text-[#f8fafc] text-sm">
                    Status Hari Ini ({effectiveDate})
                  </h4>
                  {[1, 2, 3].map((s) => {
                    const log = todayLogs[s];
                    const sc = scheduleMap[s];
                    const ext = getExtendForDateShift(effectiveDate, s);
                    const scRange = sc
                      ? `${String(sc.start_time).slice(0, 5)} - ${String(sc.end_time).slice(0, 5)}`
                      : '--:-- - --:--';
                    return (
                      <div
                        key={s}
                        onClick={() => setAdminSelectedShift(s)}
                        className="luxury-tactile flex items-center justify-between p-3.5 rounded-xl border border-slate-200 dark:border-slate-700/60 bg-slate-100/80 dark:bg-[#1e293b]/80 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 hover:bg-slate-100 dark:hover:bg-[#1e293b] cursor-pointer"
                      >
                        <div className="flex items-center gap-3">
                          {log ? (
                            <FlaticonIcon
                              name="check-circle"
                              variant="sr"
                              size="lg"
                              className="text-emerald-700 dark:text-emerald-400"
                            />
                          ) : (
                            <FlaticonIcon name="circle" size="lg" className="text-amber-600/80 dark:text-[#E8C670]/70" />
                          )}
                          <div>
                            <p className="text-sm font-bold text-[#0f172a] dark:text-[#f8fafc]">
                              Shift {s}{' '}
                              <span className="text-xs font-mono font-normal text-[#475569] dark:text-slate-400">
                                {scRange}
                              </span>
                            </p>
                            <p className="text-xs text-[#475569] dark:text-slate-400">
                              {log ? `Terisi • oleh ${log.submitted_by}` : 'Belum diisi'}
                              {ext > 0 ? ` • Extend +${ext} mnt` : ''}
                            </p>
                          </div>
                        </div>
                        <StatusBadge
                          tone={log ? 'normal' : 'neutral'}
                          label={log ? 'Selesai' : 'Kosong'}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* FORM PENGISIAN TITIK SUHU & ENERGI + LIVE CAMERA ANTI-GALERI */}
          {canInputField && secView === 'input' && isFilling && (
            <div className="w-full space-y-5 pb-20">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-white/95 dark:bg-[#152033]/95 backdrop-blur-md p-4 rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 sticky top-0 z-20 shadow-[var(--shadow-luxury-card)]">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        parentTab.isDirty &&
                        !window.confirm('Keluar dari form tanpa menyimpan perubahan?')
                      ) {
                        return;
                      }
                      setTabDirty(parentTab.id, false);
                      setMonitoringStartedAt(null);
                      setIsFilling(false);
                    }}
                    className="luxury-tactile w-9 h-9 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 flex items-center justify-center cursor-pointer"
                  >
                    <FlaticonIcon name="angle-small-left" size="lg" className="text-[#0f172a] dark:text-[#f8fafc]" />
                  </button>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="font-bold text-[#0f172a] dark:text-[#f8fafc] text-base">
                        Monitoring Shift {effectiveShift}
                      </h2>
                      <StatusBadge
                        tone={
                          selectedZoneScope === 'Area Luar'
                            ? 'info'
                            : selectedZoneScope === 'Area Dalam'
                            ? 'normal'
                            : 'gold'
                        }
                        label={selectedZoneScope}
                      />
                      <span className="text-xs font-mono text-[#475569] dark:text-slate-400">{shiftRangeText}</span>
                      {practiceMode && <StatusBadge tone="waspada" label="Latihan" />}
                      {!practiceMode && (
                        <LocalDraftBadge
                          hasDraft={localDraft.hasDraft}
                          lastSavedAt={localDraft.lastSavedAt}
                          onResetDraft={handleResetLocalDraft}
                          compact
                        />
                      )}
                    </div>
                    <p className="text-xs text-[#475569] dark:text-slate-400">
                      {effectiveDate} •{' '}
                      <strong className="text-amber-700 dark:text-amber-300">
                        {filledCompleteCount} / {displayedItems.length} lengkap (Nilai + Foto)
                      </strong>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {!practiceMode && (
                    <label className="hidden sm:flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoCreateWo}
                        onChange={(e) => setAutoCreateWo(e.target.checked)}
                        className="accent-amber-600 dark:accent-[#f59e0b]"
                      />
                      Auto-WO Alarm
                    </label>
                  )}

                  {!practiceMode && (
                    <TactileButton
                      variant="secondary"
                      onClick={() => void saveMonitoringDraftNow(false)}
                      disabled={savingDraft}
                      icon="clock"
                      className="px-3.5 py-2.5 text-xs"
                    >
                      {savingDraft ? 'Menyimpan Draft...' : 'Simpan Draft'}
                    </TactileButton>
                  )}

                  <TactileButton
                    variant="gold"
                    onClick={handleSaveAll}
                    disabled={submitBatch.isPending}
                    icon="disk"
                    iconVariant="sr"
                    iconSize="md"
                    className="px-4 py-2.5 text-sm font-bold"
                  >
                    {submitBatch.isPending ? 'Menyimpan...' : 'Simpan Batch'}
                  </TactileButton>
                </div>
              </div>

              {/* Smart PIC Selector: Single-Select Terpisah untuk Monitoring Suhu & Energi */}
              {!practiceMode && (
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-sky-300 dark:border-[#38bdf8]/45 p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <ShiftTechnicianSelector
                    mode="single"
                    required
                    label="PIC Monitoring Suhu (Wajib 1 Orang)"
                    value={picSuhuId}
                    onChange={(id, tech) => {
                      setPicSuhuId(id);
                      setPicSuhuName(tech?.nama || '');
                      setTabDirty(parentTab.id, true);
                    }}
                    helperText="Hanya menampilkan teknisi berjaga pada shift aktif saat ini."
                  />
                  <ShiftTechnicianSelector
                    mode="single"
                    required
                    label="PIC Monitoring Energi (Wajib 1 Orang Terpisah)"
                    value={picEnergiId}
                    onChange={(id, tech) => {
                      setPicEnergiId(id);
                      setPicEnergiName(tech?.nama || '');
                      setTabDirty(parentTab.id, true);
                    }}
                    helperText="Dapat diisi teknisi berbeda atau sesuai penanggung jawab energi shift."
                  />
                </div>
              )}

              {/* Banner Peringatan Wajib Pengambilan Foto Jelas & Kesesuaian Titik */}
              <div className="space-y-2.5">
                <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-500/15 border border-red-400/60 dark:border-red-500/45 text-xs text-red-900 dark:text-[#FECACA] flex items-start gap-2.5">
                  <FlaticonIcon
                    name="camera"
                    variant="sr"
                    size="md"
                    className="text-red-600 dark:text-red-400 shrink-0 mt-0.5"
                  />
                  <p className="font-bold leading-relaxed">{PHOTO_CLARITY_WARNING_TEXT}</p>
                </div>

                <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-500/15 border border-amber-500/40 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
                  <FlaticonIcon
                    name="triangle-warning"
                    variant="sr"
                    size="md"
                    className="text-amber-700 dark:text-amber-400 shrink-0 mt-0.5"
                  />
                  <p className="font-semibold leading-relaxed">{CAUTION_TEXT}</p>
                </div>
              </div>

              {/* Peringatan Validasi Logika AND (Jika Ada Titik Belum Lengkap) */}
              {incompleteSummary.length > 0 && (
                <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-500/15 border border-red-500/45 text-xs text-red-700 dark:text-red-300 space-y-2">
                  <p className="font-bold flex items-center gap-2 text-red-700 dark:text-red-300">
                    <FlaticonIcon name="shield-exclamation" variant="sr" size="md" />
                    Penyimpanan ditolak: {incompleteSummary.length} titik belum memenuhi syarat wajib (Nilai + Foto Kamera)!
                  </p>
                  <ul className="list-disc pl-5 space-y-0.5 max-h-40 overflow-y-auto">
                    {incompleteSummary.slice(0, 12).map((msg, i) => (
                      <li key={i}>{msg}</li>
                    ))}
                    {incompleteSummary.length > 12 && (
                      <li>...dan {incompleteSummary.length - 12} titik lainnya.</li>
                    )}
                  </ul>
                </div>
              )}

              {!practiceMode && isRevisiMode && isAdminLevel && (
                <div className="bg-sky-50 dark:bg-sky-500/15 border border-sky-400/30 rounded-2xl p-4 space-y-2">
                  <p className="text-xs font-bold text-sky-700 dark:text-sky-300 flex items-center gap-1.5">
                    <FlaticonIcon name="edit" variant="sr" size="sm" />
                    Mode Edit / Revisi Batch Terisi
                  </p>
                  <input
                    type="text"
                    value={alasanKoreksi}
                    onChange={(e) => {
                      setTabDirty(parentTab.id, true);
                      setAlasanKoreksi(e.target.value);
                    }}
                    placeholder="Alasan koreksi / pembaruan data (wajib jika di luar jendela edit)..."
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
              )}

              {loadingItems ? (
                <FormSkeleton sections={2} fieldsPerSection={4} />
              ) : (
                groupedItems.map((grp, grpIdx) => (
                  <div key={`${grp.zone}-${grp.group}-${grp.sub}-${grpIdx}`} className="space-y-3">
                    <div className="flex items-center justify-between px-1 pt-2">
                      <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                        {grp.zone} · {grp.group}
                        {grp.sub && grp.sub !== grp.group && grp.sub !== grp.zone
                          ? ` (${grp.sub})`
                          : ''}
                      </span>
                      <span className="text-xs font-medium tabular-nums text-slate-500 dark:text-slate-400">
                        {grp.list.length} titik
                      </span>
                    </div>

                    {grp.list.map((item) => {
                      const valObj = formValues[item.id] || {
                        value: '',
                        value_text: '',
                        is_off: false,
                        manual_status: 'NORMAL' as MonitoringManualStatus,
                        photo_url: '',
                        photo_path: '',
                        catatan: '',
                      };
                      const itemHasStd = hasItemThreshold(item);
                      const abnormalStatus = resolveMonitoringAbnormalStatus(
                        item,
                        valObj.value,
                        valObj.is_off,
                        valObj.manual_status
                      );
                      const liveStatus = evaluateMonitoringStatus(item, valObj.value, valObj.is_off);
                      const isAbnormal = abnormalStatus === 'ABNORMAL';
                      const isWarn = !isAbnormal && itemHasStd && liveStatus === 'Waspada';
                      const hasValidationErr = Boolean(validationErrors[item.id]);
                      const hasVal =
                        item.tipe_input === 'angka'
                          ? valObj.value.trim() !== ''
                          : valObj.value_text.trim() !== '';
                      const hasPhoto = Boolean(valObj.photo_url.trim());
                      const options = item.opsi
                        .split(',')
                        .map((o) => o.trim())
                        .filter(Boolean);
                      const prevSnap = snapshotMap[item.id];
                      const stepStr =
                        item.desimal === 0 ? '1' : item.desimal === 2 ? '0.01' : '0.1';

                      return (
                        <div
                          key={item.id}
                          className={`p-4 rounded-2xl border transition-colors duration-[180ms] ${
                            hasValidationErr || isAbnormal
                              ? 'border-red-500/65 bg-red-500/[0.09]'
                              : isWarn
                              ? 'border-amber-500/45 bg-amber-500/[0.06]'
                              : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h4 className="font-bold text-[#0f172a] dark:text-[#f8fafc] text-sm">{item.name}</h4>
                                {(valObj.is_off || hasVal || !itemHasStd) && (
                                  <StatusBadge
                                    tone={
                                      abnormalStatus === 'ABNORMAL'
                                        ? 'kritis'
                                        : abnormalStatus === 'OFF'
                                        ? 'neutral'
                                        : 'normal'
                                    }
                                    label={abnormalStatus}
                                  />
                                )}
                                {!valObj.is_off && (
                                  <StatusBadge
                                    tone={hasPhoto ? 'normal' : 'waspada'}
                                    label={hasPhoto ? 'Foto Ada' : 'Wajib Foto'}
                                    icon="camera"
                                  />
                                )}
                              </div>

                              <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
                                Grup / Area: <strong className="text-slate-700 dark:text-slate-200">{item.group_name}</strong>
                                {item.unit ? (
                                  <>
                                    {' '}• Satuan: <strong className="text-slate-700 dark:text-slate-300">{item.unit}</strong>
                                  </>
                                ) : null}{' '}
                                •{' '}
                                {item.tipe_input !== 'angka'
                                  ? `Pilih kondisi / level (${item.unit || 'opsi'}) • Status manual (default NORMAL)`
                                  : itemHasStd
                                  ? `Standar ${item.min_val ?? '-'} s/d ${item.max_val ?? '-'} ${item.unit}${
                                      item.margin > 0 ? ` (Margin ±${item.margin})` : ''
                                    }`
                                  : `Catat angka meter (${item.unit || 'angka'})${
                                      item.kumulatif &&
                                      prevSnap?.value !== null &&
                                      prevSnap?.value !== undefined
                                        ? ` • Terakhir: ${prevSnap.value} ${item.unit}`
                                        : ''
                                    } • Tanpa batas standar (pilih NORMAL/ABNORMAL)`}
                              </p>

                              {hasValidationErr && (
                                <p className="text-xs font-bold text-red-700 dark:text-red-300 flex items-center gap-1 mt-1">
                                  <FlaticonIcon name="shield-exclamation" variant="sr" size="sm" />
                                  {validationErrors[item.id]}
                                </p>
                              )}

                              {!hasValidationErr && isAbnormal && (
                                <p className="text-xs font-semibold text-red-700 dark:text-red-300 flex items-center gap-1 mt-1">
                                  <FlaticonIcon name="shield-exclamation" variant="sr" size="sm" />
                                  {itemHasStd
                                    ? 'Nilai di luar batas standar (ABNORMAL)! Disarankan isi catatan kondisi / tindakan awal.'
                                    : 'Ditandai ABNORMAL secara manual. Disarankan isi catatan kondisi / tindakan awal.'}
                                </p>
                              )}
                              {!hasValidationErr && isWarn && (
                                <p className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1 mt-1">
                                  <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
                                  Mendekati batas toleransi (Waspada).
                                </p>
                              )}
                            </div>

                            {/* Input Control Sesuai tipe_input */}
                            <div className="flex items-center gap-2 shrink-0">
                              {item.tipe_input === 'dropdown' || item.tipe_input === 'pilihan' ? (
                                <div className="flex flex-wrap gap-1.5 justify-end">
                                  {options.map((opt) => {
                                    const active = valObj.value_text === opt && !valObj.is_off;
                                    const colorCls =
                                      COLOR_PILL_CLASSES[opt] ||
                                      'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300';
                                    return (
                                      <button
                                        key={opt}
                                        type="button"
                                        disabled={valObj.is_off}
                                        onClick={() =>
                                          updateEntry(item.id, {
                                            value_text: opt,
                                            value: item.tipe_input === 'pilihan' ? opt : '',
                                          })
                                        }
                                        className={`luxury-tactile px-2.5 py-1.5 rounded-xl text-xs font-bold border cursor-pointer disabled:opacity-40 ${
                                          active
                                            ? colorCls
                                            : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                                        }`}
                                      >
                                        {opt}
                                        {item.unit ? ` ${item.unit}` : ''}
                                      </button>
                                    );
                                  })}
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="number"
                                    inputMode="decimal"
                                    step={stepStr}
                                    disabled={valObj.is_off}
                                    value={valObj.is_off ? '' : valObj.value}
                                    onChange={(e) =>
                                      updateEntry(item.id, { value: e.target.value })
                                    }
                                    placeholder={valObj.is_off ? 'OFF' : '—'}
                                    className="luxury-input w-28 text-right font-bold text-base tabular-nums px-3 py-2 rounded-xl"
                                  />
                                  <span className="text-xs font-semibold text-[#475569] dark:text-slate-400 w-9">
                                    {item.unit}
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[220px]">
                              <label className="flex items-center gap-2 text-xs text-[#475569] dark:text-slate-400 cursor-pointer shrink-0">
                                <input
                                  type="checkbox"
                                  checked={valObj.is_off}
                                  onChange={(e) =>
                                    updateEntry(item.id, {
                                      is_off: e.target.checked,
                                      value: '',
                                      value_text: '',
                                      manual_status: 'NORMAL',
                                    })
                                  }
                                  className="rounded accent-amber-600 dark:accent-[#f59e0b]"
                                />
                                OFF / Mati
                              </label>

                              {/* Toggle Manual Normal / Abnormal khusus item tanpa batas min/max di master */}
                              {!itemHasStd && !valObj.is_off && (
                                <div
                                  className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220] p-0.5 shrink-0"
                                  role="group"
                                  aria-label={`Status manual ${item.name}`}
                                >
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateEntry(item.id, { manual_status: 'NORMAL' })
                                    }
                                    className={`px-2 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                                      valObj.manual_status !== 'ABNORMAL'
                                        ? 'bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40'
                                        : 'text-slate-500 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-slate-100'
                                    }`}
                                  >
                                    Normal
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateEntry(item.id, { manual_status: 'ABNORMAL' })
                                    }
                                    className={`px-2 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                                      valObj.manual_status === 'ABNORMAL'
                                        ? 'bg-red-500/25 text-red-700 dark:text-red-300 border border-red-500/50'
                                        : 'text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-[#FCA5A5]'
                                    }`}
                                  >
                                    Abnormal
                                  </button>
                                </div>
                              )}

                              <input
                                type="text"
                                value={valObj.catatan}
                                onChange={(e) => updateEntry(item.id, { catatan: e.target.value })}
                                placeholder={
                                  isAbnormal
                                    ? 'Catatan singkat kondisi / tindakan awal (opsional)...'
                                    : 'Catatan opsional...'
                                }
                                className={`luxury-input flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg text-xs ${
                                  isAbnormal ? 'border-red-500/50 placeholder:text-red-300/60' : ''
                                }`}
                              />
                            </div>

                            <div className="flex flex-col items-end gap-1 shrink-0">
                              {valObj.photo_url ? (
                                <PhotoSlotCard
                                  slotLabel="Foto Kamera"
                                  imageUrl={valObj.photo_url}
                                  caption={`${item.name} (${item.group_name})`}
                                  disabled={valObj.is_off}
                                  sizeClass="w-36 h-[84px]"
                                  onUploadClick={() => setCameraItem(item)}
                                  onRemove={() =>
                                    updateEntry(item.id, { photo_url: '', photo_path: '' })
                                  }
                                />
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={valObj.is_off}
                                    onClick={() => setCameraItem(item)}
                                    className={`luxury-tactile flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer disabled:opacity-40 ${
                                      !valObj.is_off && !valObj.photo_url
                                        ? 'bg-red-50 dark:bg-red-500/15 border-red-500/50 text-red-700 dark:text-red-300'
                                        : 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 hover:bg-amber-100 dark:hover:bg-[#f59e0b]/25 text-amber-800 dark:text-amber-300'
                                    }`}
                                  >
                                    <FlaticonIcon name="camera" variant="sr" size="sm" />
                                    Ambil Foto Wajib
                                  </button>
                                  {!valObj.is_off && (
                                    <span className="text-[10px] text-red-700 dark:text-[#FCA5A5]/90">
                                      Pastikan foto fokus &amp; angka display/gauge terbaca jelas
                                    </span>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))
              )}

              {/* Sticky Bottom Action Bar + Indikator Kesiapan Real-Time */}
              {!loadingItems && displayedItems.length > 0 && (() => {
                const nonOffItems = displayedItems.filter((it) => !formValues[it.id]?.is_off);
                const photoFilled = nonOffItems.filter((it) =>
                  Boolean(formValues[it.id]?.photo_url?.trim())
                ).length;
                const abnormalNow = displayedItems.filter((it) => {
                  const e = formValues[it.id];
                  if (!e || e.is_off) return false;
                  return (
                    resolveMonitoringAbnormalStatus(it, e.value, e.is_off, e.manual_status) ===
                    'ABNORMAL'
                  );
                }).length;

                const suhuChecks: ReadinessCheckItem[] = [
                  ...(!practiceMode
                    ? [
                        {
                          id: 'pic-suhu',
                          label: picSuhuId ? 'PIC Suhu' : 'PIC Suhu kosong',
                          tone: (picSuhuId ? 'done' : 'warning') as ReadinessCheckItem['tone'],
                        },
                        {
                          id: 'pic-energi',
                          label: picEnergiId ? 'PIC Energi' : 'PIC Energi kosong',
                          tone: (picEnergiId ? 'done' : 'warning') as ReadinessCheckItem['tone'],
                        },
                      ]
                    : [
                        {
                          id: 'mode',
                          label: 'Mode Latihan',
                          tone: 'info' as const,
                        },
                      ]),
                  {
                    id: 'points',
                    label: `Titik ${filledCompleteCount}/${displayedItems.length}`,
                    tone: filledCompleteCount === displayedItems.length ? 'done' : 'warning',
                  },
                  {
                    id: 'photos',
                    label: `Foto ${photoFilled}/${nonOffItems.length}`,
                    tone: photoFilled === nonOffItems.length ? 'done' : 'warning',
                  },
                  ...(abnormalNow > 0
                    ? [
                        {
                          id: 'abn',
                          label: `${abnormalNow} Abnormal`,
                          tone: 'warning' as const,
                        },
                      ]
                    : []),
                ];

                return (
                  <StickyFormFooter
                    className="mt-4"
                    checks={suhuChecks}
                    actions={
                      <>
                        {!practiceMode && (
                          <TactileButton
                            variant="secondary"
                            onClick={() => void saveMonitoringDraftNow(false)}
                            disabled={savingDraft}
                            icon="clock"
                            className="px-3.5 py-2 text-xs"
                          >
                            {savingDraft ? 'Menyimpan Draft...' : 'Simpan Draft'}
                          </TactileButton>
                        )}
                        <TactileButton
                          variant="gold"
                          onClick={handleSaveAll}
                          disabled={submitBatch.isPending}
                          icon="disk"
                          iconVariant="sr"
                          className="px-5 py-2 text-xs font-bold"
                        >
                          {submitBatch.isPending ? 'Menyimpan...' : 'Simpan Batch'}
                        </TactileButton>
                      </>
                    }
                  />
                );
              })()}
            </div>
          )}
        </div>
      </div>

      {/* Kamera Langsung Lapangan (Shared LiveCameraCapture — 100% Anti-Galeri + Watermark Server WIB) */}
      <LiveCameraCapture
        open={Boolean(cameraItem)}
        onClose={() => setCameraItem(null)}
        itemLabel={`${cameraItem?.name || ''} (${cameraItem?.group_name || ''})`}
        operatorName={currentUser?.full_name || 'Petugas'}
        bucket="monitoring-photos"
        filePrefix={`${effectiveDate}_S${effectiveShift}_${cameraItem?.code || 'ITEM'}`}
        warningText={PHOTO_CLARITY_WARNING_TEXT}
        squareCrop
        onCaptured={(res) => {
          if (!cameraItem) return;
          updateEntry(cameraItem.id, {
            photo_url: res.publicUrl,
            photo_path: res.storagePath,
          });
        }}
      />

      {/* Modal Pilih Zona Pengisian (Area Luar / Area Dalam / Semua Area) + Sync Multi-HP */}
      <MonitoringAreaPickerModal
        open={areaPickerOpen}
        onClose={() => setAreaPickerOpen(false)}
        shift={effectiveShift}
        logDate={effectiveDate}
        areaLuarCount={areaLuarItems.length}
        areaDalamCount={areaDalamItems.length}
        areaLuarStatus={existingCurrent?.area_luar_status || 'belum'}
        areaDalamStatus={existingCurrent?.area_dalam_status || 'belum'}
        areaLuarStartedAt={existingCurrent?.area_luar_started_at}
        areaLuarCompletedAt={existingCurrent?.area_luar_completed_at}
        areaDalamStartedAt={existingCurrent?.area_dalam_started_at}
        areaDalamCompletedAt={existingCurrent?.area_dalam_completed_at}
        onSelectScope={(scope) => {
          void openFormForSlot(existingCurrent, scope);
        }}
      />

      {/* Modal Informasi Pengisian Parsial (Menunggu Zona Pasangan Selesai) */}
      <DraggableModal
        open={Boolean(partialSaveNotice)}
        onClose={() => setPartialSaveNotice(null)}
        title={`Data ${partialSaveNotice?.savedZone || ''} Berhasil Disimpan`}
        icon="check-circle"
        size="sm"
        footer={
          <TactileButton
            variant="gold"
            onClick={() => setPartialSaveNotice(null)}
            className="px-5 py-2 text-xs font-bold"
          >
            Mengerti
          </TactileButton>
        }
      >
        <div className="space-y-3">
          <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-400/50 dark:border-emerald-500/30 flex items-start gap-2.5 text-xs text-emerald-900 dark:text-[#D1FAE5]">
            <FlaticonIcon
              name="check-circle"
              variant="sr"
              size="md"
              className="text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5"
            />
            <p className="font-semibold leading-relaxed">{partialSaveNotice?.message}</p>
          </div>
          <p className="text-xs text-[#475569] dark:text-slate-400 leading-relaxed">
            Setelah <strong className="text-[#0f172a] dark:text-[#f8fafc]">{partialSaveNotice?.waitingZone}</strong>{' '}
            selesai disimpan, sistem otomatis menggabungkan seluruh data sesuai nomor urut master
            dan memunculkan konfirmasi <strong className="text-emerald-700 dark:text-emerald-300">Share ke WhatsApp (Teks + PDF)</strong>.
          </p>
        </div>
      </DraggableModal>

      {/* Modal Konfirmasi Share WhatsApp + Auto-Generate PDF Rekap */}
      <MonitoringShareModal
        open={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        payload={shareModalPayload}
        headingText={shareModalHeading}
      />

      {/* Modal Pengaturan Notifikasi WA (Khusus Super Admin & Admin) */}
      {isAdminLevel && (
        <MonitoringWaSettingsModal
          open={waSettingsModalOpen}
          onClose={() => setWaSettingsModalOpen(false)}
        />
      )}

      {/* Modal Paste Laporan WA (Khusus Super Admin & Admin) */}
      {isAdminLevel && (
        <WaImportDrawer
          open={waDrawerOpen}
          onClose={() => setWaDrawerOpen(false)}
          items={items}
          defaultDate={effectiveDate}
          defaultShift={effectiveShift}
          currentUserName={currentUser?.full_name || 'Admin MTC'}
          currentUserId={currentUser?.id}
          currentUserRole={currentUser?.role}
          onImportSuccess={({ result, logDate, shiftsSaved }) => {
            setAdminSelectedDate(logDate);
            if (shiftsSaved.length === 1) {
              setAdminSelectedShift(shiftsSaved[0]);
            }
            const shiftLabel = shiftsSaved.map((s) => `Shift ${s}`).join(' & ');
            setSubmitBanner(
              `Laporan WA berhasil di-UPSERT (${logDate} · ${shiftLabel}): ${result.items_upserted} titik disimpan (Bahaya: ${result.bahaya_count}, Waspada: ${result.waspada_count}, OFF: ${result.off_count}). Grafik Dashboard otomatis diperbarui.`
            );
          }}
        />
      )}

      {/* Modal Extend Waktu Shift Harian */}
      <DraggableModal
        open={extendDrawerOpen}
        onClose={() => setExtendDrawerOpen(false)}
        title={`Extend Waktu Shift ${effectiveShift}`}
        icon="clock"
        size="sm"
      >
        <form onSubmit={handleSaveQuickExtend} className="space-y-4">
          <div>
            <label className="text-xs font-semibold text-[#475569] dark:text-slate-400 block mb-1.5">
              Tambahan Waktu (Menit)
            </label>
            <input
              type="number"
              min={0}
              max={240}
              required
              value={extendMinInput}
              onChange={(e) => setExtendMinInput(e.target.value)}
              className="luxury-input w-full px-3 py-2.5 rounded-xl text-sm font-bold text-amber-800 dark:text-amber-300"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#475569] dark:text-slate-400 block mb-1.5">
              Alasan Pemberian Extend
            </label>
            <textarea
              required
              rows={3}
              value={extendReasonInput}
              onChange={(e) => setExtendReasonInput(e.target.value)}
              placeholder="Contoh: Teknisi menangani perbaikan darurat di Cold Storage..."
              className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <TactileButton
              variant="secondary"
              onClick={() => setExtendDrawerOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              type="submit"
              variant="gold"
              icon="disk"
              iconVariant="sr"
              disabled={saveExtend.isPending}
              className="px-4 py-2 text-xs font-bold"
            >
              {saveExtend.isPending ? 'Menyimpan...' : 'Simpan Extend'}
            </TactileButton>
          </div>
        </form>
      </DraggableModal>
    </div>
  );
};
