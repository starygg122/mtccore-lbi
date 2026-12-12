import React, { useState, useMemo, useCallback, useEffect } from 'react';
import {
  DEFAULT_SHIFT_SCHEDULES,
  evaluateMonitoringStatus,
  fetchMonitoringLogDetails,
  MonitoringItem,
  MonitoringLogEnhanced,
  ShiftSchedule,
  useLatestMonitoringSnapshot,
  useMonitoringItems,
  useMonitoringLogsByDate,
  useSaveExtendOverride,
  useShiftExtendOverrides,
  useShiftSchedules,
  useSubmitMonitoringBatch,
} from '../../hooks/useMonitoringQueries';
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
  shiftCodeToNumber,
  shiftNumberToCode,
  useShiftSessionStore,
} from '../../store/useShiftSessionStore';
import { ShiftTechnicianSelector } from '../../components/shift/ShiftTechnicianSelector';
import { supabase } from '../../lib/supabase';
import { useQueryClient } from '@tanstack/react-query';
import { ShiftCountdown } from './ShiftTimer';
import { MonitoringLimitsPanel } from './MonitoringLimitsPanel';
import { RiwayatSuhuPanel } from './RiwayatSuhuModule';
import { WaImportDrawer } from './WaImportDrawer';
import { MonitoringShareModal } from './MonitoringShareModal';
import { MonitoringWaSettingsModal } from './MonitoringWaSettingsModal';
import { PHOTO_CLARITY_WARNING_TEXT } from '../../config/monitoringReportConfig';
import {
  hasItemThreshold,
  resolveMonitoringAbnormalStatus,
  type MonitoringManualStatus,
  type MonitoringReportPayload,
} from '../../utils/monitoringReportGenerator';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { SecondarySidebar, SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { LiveCameraCapture } from '../../components/ui/LiveCameraCapture';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SkeletonCard } from '../../components/ui/SkeletonShimmer';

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
  Merah: 'bg-red-500/20 border-red-500/50 text-red-300',
  Kuning: 'bg-amber-500/20 border-amber-500/50 text-amber-300',
  Hijau: 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300',
  Biru: 'bg-sky-500/20 border-sky-500/50 text-sky-300',
};

const CAUTION_TEXT =
  'Wajib isi dan ambil foto sesuai nama titik dan area yang tertera. Data dianggap tidak valid jika foto dan area berbeda.';

export const MonitoringSuhuModule: React.FC<Props> = ({ parentTab, initialSection }) => {
  const qc = useQueryClient();
  const { currentUser, setTabDirty, pendingSuhuSection, setPendingSuhuSection } = useTabStore();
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

  const [secView, setSecView] = useState<SuhuSecView>(
    initialSection || (canInputField ? 'input' : 'history')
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
  const [shareModalPayload, setShareModalPayload] = useState<MonitoringReportPayload | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);

  useEffect(() => {
    if (!pendingSuhuSection) return;
    setSecView(pendingSuhuSection.view);
    if (pendingSuhuSection.view !== 'input') {
      setIsFilling(false);
      setMonitoringStartedAt(null);
    }
    setPendingSuhuSection(null);
  }, [pendingSuhuSection, setPendingSuhuSection]);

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

  // Shift 1 & 2 = 22 titik (18 suhu + 4 energi rutin 'sebagian'); Shift 3 = 48 titik (+26 energi 'penuh')
  const activeItems = useMemo(() => {
    return items.filter((item) => {
      if (!item.is_active) return false;
      if (effectiveShift === 3) return true;
      return item.category === 'suhu' || item.jenis_shift === 'sebagian';
    });
  }, [items, effectiveShift]);

  const checkAccessForSlot = (existingLog?: MonitoringLogEnhanced) => {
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

    if (!existingLog) {
      if (!resolvedWindow.isFillOpen) {
        return {
          allowed: false,
          expiredEditWindow: true,
          reason: resolvedWindow.lockReason || 'Di luar jam pengisian modul.',
        };
      }
      return { allowed: true, expiredEditWindow: false, reason: null };
    }

    if (existingLog.status === 'DRAFT') {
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

  const openFormForSlot = async (existingLog?: MonitoringLogEnhanced) => {
    if (!canInputField) {
      alert('Role Anda tidak memiliki akses input monitoring lapangan.');
      return;
    }

    const perm = checkAccessForSlot(existingLog);
    if (!perm.allowed && !practiceMode) {
      alert(perm.reason || 'Akses input terkunci.');
      return;
    }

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
      };
    });

    // Jangan catat monitoring_started_at hanya karena form dibuka
    let restoredStartedAt: string | null = null;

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
        setIsRevisiMode(false);
        setAlasanKoreksi('');
      } else {
        try {
          const details = await fetchMonitoringLogDetails(existingLog.id);
          const itemById = new Map(activeItems.map((it) => [it.id, it]));
          details.forEach((d) => {
            const matchedItem = itemById.get(d.item_id);
            const inferredManual: MonitoringManualStatus =
              d.manual_status === 'ABNORMAL'
                ? 'ABNORMAL'
                : d.manual_status === 'NORMAL'
                ? 'NORMAL'
                : matchedItem && !hasItemThreshold(matchedItem) && (d.status_isian === 'Bahaya' || d.is_out_of_range)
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
          setIsRevisiMode(true);
          setAlasanKoreksi(existingLog.alasan_koreksi || '');
          setBatchCatatan(existingLog.catatan || '');
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : 'Gagal memuat isian sebelumnya.';
          alert(msg);
          return;
        }
      }
    } else {
      setIsRevisiMode(false);
      setAlasanKoreksi('');
      setBatchCatatan('');
    }

    setMonitoringStartedAt(restoredStartedAt);
    setFormValues(initial);
    setValidationErrors({});
    setIncompleteSummary([]);
    setSubmitBanner(null);
    setSecView('input');
    setIsFilling(true);
  };

  const updateEntry = (itemId: string, patch: Partial<FormEntry>) => {
    setTabDirty(parentTab.id, true);
    // Catat waktu mulai monitoring hanya saat user mulai mengisi field input pertama atau mengambil foto pertama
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
    const perm = checkAccessForSlot(existingLog);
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

    // Validasi ketat logika AND: Nilai terisi valid DAN Foto kamera wajib ada pada tiap titik non-OFF
    const nextErrors: Record<string, string> = {};
    const summaryList: string[] = [];

    for (const it of activeItems) {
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
      if (!picSuhuId) {
        alert('Pilih 1 PIC Monitoring Suhu terlebih dahulu dari tim shift aktif.');
        return;
      }
      if (!picEnergiId) {
        alert('Pilih 1 PIC Monitoring Energi (terpisah) terlebih dahulu dari tim shift aktif.');
        return;
      }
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
        items: activeItems.map((it) => {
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

      const resolvedSubmittedAt =
        result.monitoring_submitted_at || new Date(getSyncedServerNowMs()).toISOString();
      const resolvedStartedAt = result.monitoring_started_at ?? monitoringStartedAt;
      const picList = [picSuhuName, picEnergiName].filter((s) => Boolean(s && s.trim()));
      if (picList.length === 0 && activeTechnicians.length > 0) {
        activeTechnicians.forEach((t) => {
          if (t.nama?.trim()) picList.push(t.nama.trim());
        });
      }
      if (picList.length === 0 && currentUser?.full_name) {
        picList.push(currentUser.full_name);
      }

      const reportPayload: MonitoringReportPayload = {
        logDate: effectiveDate,
        shift: effectiveShift,
        batchCode: result.batch_code,
        mode: result.mode,
        picNames: picList,
        monitoringStartedAt: resolvedStartedAt,
        monitoringSubmittedAt: resolvedSubmittedAt,
        items: activeItems.map((it) => {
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
            sortOrder: it.sort_order,
          };
        }),
      };

      const abnormalTotal = reportPayload.items.filter((i) => i.status === 'ABNORMAL').length;

      setTabDirty(parentTab.id, false);
      setIsFilling(false);
      setMonitoringStartedAt(null);
      setShareModalPayload(reportPayload);
      setShareModalOpen(true);
      setSubmitBanner(
        result.mode === 'Test'
          ? `Simulasi Mode Latihan (${result.batch_code}) tersimpan ke log Test tanpa memengaruhi data produksi.`
          : `Monitoring Shift ${effectiveShift} tersimpan (${result.batch_code}). Abnormal: ${abnormalTotal}${
              result.auto_wo_created > 0 ? `, Auto-WO dibuat: ${result.auto_wo_created}` : ''
            }.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan data monitoring.';
      alert('Error menyimpan data: ' + msg);
    }
  };

  const saveMonitoringDraftNow = useCallback(
    async (silent = false) => {
      if (!currentUser || !canInputField || practiceMode) return;
      if (!silent) setSavingDraft(true);
      try {
        await supabase.rpc('rpc_save_monitoring_draft', {
          p_log_date: effectiveDate,
          p_shift: effectiveShift,
          p_shift_code: shiftNumberToCode(effectiveShift),
          p_pic_suhu_id: picSuhuId || null,
          p_pic_suhu_name: picSuhuName || '',
          p_pic_energi_id: picEnergiId || null,
          p_pic_energi_name: picEnergiName || '',
          p_draft_payload: { formValues, batchCatatan, monitoringStartedAt },
          p_catatan: batchCatatan.trim(),
        });
        qc.invalidateQueries({ queryKey: ['monitoring_logs'] });
        qc.invalidateQueries({ queryKey: ['monitoring_logs_by_date'] });
        qc.invalidateQueries({ queryKey: ['shift_drafts_banner'] });
        setTabDirty(parentTab.id, false);
        if (!silent) {
          showRealtimeToast('Draft Monitoring Suhu & Energi berhasil disimpan sementara.', 'info', 3000);
        }
      } catch (err) {
        if (!silent) {
          alert(err instanceof Error ? err.message : 'Gagal menyimpan draft.');
        }
      } finally {
        if (!silent) setSavingDraft(false);
      }
    },
    [
      batchCatatan,
      canInputField,
      currentUser,
      effectiveDate,
      effectiveShift,
      formValues,
      monitoringStartedAt,
      parentTab.id,
      picEnergiId,
      picEnergiName,
      picSuhuId,
      picSuhuName,
      practiceMode,
      qc,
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

  const filledCompleteCount = activeItems.filter((it) => {
    const entry = formValues[it.id];
    if (!entry) return false;
    if (entry.is_off) return true;
    const hasVal =
      it.tipe_input === 'angka' ? entry.value.trim() !== '' : entry.value_text.trim() !== '';
    const hasPhoto = Boolean(entry.photo_url.trim());
    return hasVal && hasPhoto;
  }).length;

  const groupedItems = useMemo(() => {
    return activeItems.reduce((acc, item) => {
      const key = `${item.group_name}__${item.sub_group}`;
      if (!acc[key]) acc[key] = { group: item.group_name, sub: item.sub_group, list: [] };
      acc[key].list.push(item);
      return acc;
    }, {} as Record<string, { group: string; sub: string; list: MonitoringItem[] }>);
  }, [activeItems]);

  const existingCurrent = todayLogs[effectiveShift];
  const slotPerm = checkAccessForSlot(existingCurrent);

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
      label: 'Setting Master Titik',
      description: 'Nama, Grup, Batas & Urutan',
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
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20">
      <div className="flex flex-col lg:flex-row items-start gap-4 lg:gap-5">
        {/* Zona 3 — Secondary Sidebar Obsidian (Auto-Adjust) */}
        <SecondarySidebar
          title="Monitoring Suhu"
          subtitle="Input, Master & Riwayat"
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
          layoutIdPrefix="suhu-secbar"
          className="w-full"
          footer={
            <div className="flex items-center justify-between">
              <span>Server WIB</span>
              <span className="font-mono font-bold text-[#F3DC99]">{wibTimeShort}</span>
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
                    <p className="text-xs text-[#A1A1AA]">Input Monitoring Suhu • Selamat bertugas,</p>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/12 text-[#6EE7B7] border border-emerald-500/30">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      {isSynced ? 'Jam Server WIB' : 'Sinkronisasi Server...'}
                    </span>
                  </div>
                  <h2 className="text-2xl font-bold text-[#F8FAFC] mt-0.5">{currentUser?.full_name}</h2>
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

                  <label className="flex items-center gap-2 text-xs font-medium text-[#E4E4E7] bg-[#0E1117] px-3.5 py-2 rounded-xl border border-white/[0.08] hover:border-[#D4AF37]/30 cursor-pointer transition-colors">
                    <input
                      type="checkbox"
                      checked={practiceMode}
                      onChange={(e) => setPracticeMode(e.target.checked)}
                      className="rounded accent-[#D4AF37]"
                    />
                    <span>Mode Latihan (Log Test)</span>
                  </label>
                </div>
              </div>

              {submitBanner && (
                <div className="p-3.5 rounded-2xl bg-emerald-500/12 border border-emerald-500/35 text-xs text-[#6EE7B7] font-medium flex flex-wrap items-center justify-between gap-2.5">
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
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/35 text-xs text-[#FCD34D] flex items-start gap-2.5">
                <FlaticonIcon
                  name="triangle-warning"
                  variant="sr"
                  size="md"
                  className="text-amber-400 shrink-0 mt-0.5"
                />
                <p className="font-semibold leading-relaxed">{CAUTION_TEXT}</p>
              </div>

              {/* Strip Info Header: Admin vs Teknisi */}
              {isAdminLevel ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="bg-[#0E1117] p-4 rounded-2xl border border-white/[0.08] shadow-[var(--shadow-luxury-card)]">
                    <span className="text-xs text-[#71717A] block mb-1">Shift Terpilih</span>
                    <div className="flex items-baseline gap-2">
                      <span className="text-xl font-bold text-[#F3DC99]">Shift {effectiveShift}</span>
                      <span className="text-xs font-mono text-[#A1A1AA]">{shiftRangeText}</span>
                    </div>
                  </div>
                  <div className="bg-[#0E1117] p-4 rounded-2xl border border-white/[0.08] shadow-[var(--shadow-luxury-card)]">
                    <span className="text-xs text-[#71717A] block mb-1">Tanggal Monitoring</span>
                    <input
                      type="date"
                      value={effectiveDate}
                      onChange={(e) => setAdminSelectedDate(e.target.value)}
                      className="text-sm font-bold text-[#F8FAFC] bg-transparent outline-none w-full"
                    />
                  </div>
                  <div className="bg-[#0E1117] p-4 rounded-2xl border border-white/[0.08] shadow-[var(--shadow-luxury-card)]">
                    <span className="text-xs text-[#71717A] block mb-1">Jam Server (WIB)</span>
                    <span className="text-xl font-bold text-[#E8C670] font-mono">
                      {wibTimeFull}
                    </span>
                  </div>
                </div>
              ) : (
                /* TAMPILAN TEKNISI (Simpel, Terkunci Otomatis, HH:MM tanpa detik) */
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="bg-[#0E1117] px-4 py-3.5 rounded-2xl border border-[#D4AF37]/25 shadow-[var(--shadow-luxury-card)]">
                    <span className="text-[11px] text-[#71717A] block mb-0.5">
                      Shift Aktif • Jam Kerja (Terkunci)
                    </span>
                    <div className="flex items-baseline gap-2">
                      <span className="text-lg font-bold text-[#F3DC99]">Shift {effectiveShift}</span>
                      <span className="text-xs font-mono text-[#A1A1AA]">{shiftRangeText}</span>
                    </div>
                  </div>
                  <div className="bg-[#0E1117] px-4 py-3.5 rounded-2xl border border-white/[0.08] shadow-[var(--shadow-luxury-card)]">
                    <span className="text-[11px] text-[#71717A] block mb-0.5">Tanggal Monitoring</span>
                    <span className="text-base font-bold text-[#F8FAFC] font-mono">{effectiveDate}</span>
                  </div>
                  <div className="bg-[#0E1117] px-4 py-3.5 rounded-2xl border border-white/[0.08] shadow-[var(--shadow-luxury-card)]">
                    <span className="text-[11px] text-[#71717A] block mb-0.5">Jam Sekarang (WIB)</span>
                    <span className="text-lg font-bold text-[#E8C670] font-mono">{wibTimeShort}</span>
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
                          : 'bg-[#0E1117] text-[#A1A1AA] border-white/[0.08] hover:border-[#D4AF37]/35 hover:text-[#F8FAFC]'
                      }`}
                    >
                      Shift {s}
                    </button>
                  ))}
                </div>
              )}

              {/* Kartu Monitoring Shift Aktif */}
              <div className="bg-[#0E1117] p-6 rounded-2xl border border-[#D4AF37]/25 shadow-[var(--shadow-luxury-card)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-medium tabular-nums bg-[#141821] text-[#F3DC99] border border-[#D4AF37]/30">
                      {activeItems.length} Titik Pengukuran
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-medium tabular-nums bg-white/[0.06] text-[#E4E4E7] border border-white/[0.08]">
                      Jam Kerja {shiftRangeText}
                    </span>
                    {practiceMode && <StatusBadge tone="waspada" label="Mode Latihan Aktif" />}
                  </div>

                  <h3 className="text-lg font-semibold text-[#F8FAFC]">
                    Monitoring Shift {effectiveShift}
                  </h3>

                  <p className="text-xs text-[#A1A1AA]">
                    Jendela pengisian Suhu &amp; Energi:{' '}
                    <strong className="text-[#F8FAFC] font-mono tabular-nums">{fillRangeText} WIB</strong>
                    {isAdminLevel && (
                      <span className="text-[#E8C670] ml-2">· Admin akses bebas jam</span>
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
                    <p className="text-xs font-semibold text-[#FCA5A5] flex items-center gap-1.5">
                      <FlaticonIcon name="lock" variant="sr" size="sm" />
                      <span>{slotPerm.reason}</span>
                    </p>
                  )}

                  {existingCurrent && !practiceMode && (
                    <p className="text-xs text-[#6EE7B7] font-medium">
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
                      onClick={() => void openFormForSlot(existingCurrent)}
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
                          ? 'Edit / Revisi Data'
                          : 'Mulai Isi'
                        : technicianActionLabel}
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
                <div className="bg-[#0E1117] p-5 rounded-2xl border border-white/[0.08] shadow-[var(--shadow-luxury-card)] space-y-3">
                  <h4 className="font-bold text-[#F8FAFC] text-sm">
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
                        className="luxury-tactile flex items-center justify-between p-3.5 rounded-xl border border-white/[0.06] bg-[#141821]/80 hover:border-[#D4AF37]/30 hover:bg-[#141821] cursor-pointer"
                      >
                        <div className="flex items-center gap-3">
                          {log ? (
                            <FlaticonIcon
                              name="check-circle"
                              variant="sr"
                              size="lg"
                              className="text-emerald-400"
                            />
                          ) : (
                            <FlaticonIcon name="circle" size="lg" className="text-[#E8C670]/70" />
                          )}
                          <div>
                            <p className="text-sm font-bold text-[#F8FAFC]">
                              Shift {s}{' '}
                              <span className="text-xs font-mono font-normal text-[#A1A1AA]">
                                {scRange}
                              </span>
                            </p>
                            <p className="text-xs text-[#A1A1AA]">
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
              <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0E1117]/95 backdrop-blur-md p-4 rounded-2xl border border-[#D4AF37]/25 sticky top-0 z-20 shadow-[var(--shadow-luxury-card)]">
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
                    className="luxury-tactile w-9 h-9 rounded-xl bg-[#141821] border border-white/[0.10] hover:border-[#D4AF37]/40 flex items-center justify-center cursor-pointer"
                  >
                    <FlaticonIcon name="angle-small-left" size="lg" className="text-[#F8FAFC]" />
                  </button>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-bold text-[#F8FAFC] text-base">
                        Monitoring Shift {effectiveShift}
                      </h2>
                      <span className="text-xs font-mono text-[#A1A1AA]">{shiftRangeText}</span>
                      {practiceMode && <StatusBadge tone="waspada" label="Latihan" />}
                    </div>
                    <p className="text-xs text-[#A1A1AA]">
                      {effectiveDate} •{' '}
                      <strong className="text-[#E8C670]">
                        {filledCompleteCount} / {activeItems.length} lengkap (Nilai + Foto)
                      </strong>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {!practiceMode && (
                    <label className="hidden sm:flex items-center gap-1.5 text-[11px] text-[#E4E4E7] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoCreateWo}
                        onChange={(e) => setAutoCreateWo(e.target.checked)}
                        className="accent-[#D4AF37]"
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
                <div className="bg-[#0E1117] rounded-2xl border border-[#38bdf8]/30 p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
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
                <div className="p-3.5 rounded-2xl bg-red-500/12 border border-red-500/45 text-xs text-[#FECACA] flex items-start gap-2.5">
                  <FlaticonIcon
                    name="camera"
                    variant="sr"
                    size="md"
                    className="text-red-400 shrink-0 mt-0.5"
                  />
                  <p className="font-bold leading-relaxed">{PHOTO_CLARITY_WARNING_TEXT}</p>
                </div>

                <div className="p-3.5 rounded-2xl bg-amber-500/12 border border-amber-500/40 text-xs text-[#FCD34D] flex items-start gap-2.5">
                  <FlaticonIcon
                    name="triangle-warning"
                    variant="sr"
                    size="md"
                    className="text-amber-400 shrink-0 mt-0.5"
                  />
                  <p className="font-semibold leading-relaxed">{CAUTION_TEXT}</p>
                </div>
              </div>

              {/* Peringatan Validasi Logika AND (Jika Ada Titik Belum Lengkap) */}
              {incompleteSummary.length > 0 && (
                <div className="p-4 rounded-2xl bg-red-500/12 border border-red-500/45 text-xs text-[#FCA5A5] space-y-2">
                  <p className="font-bold flex items-center gap-2 text-red-300">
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
                <div className="bg-sky-500/10 border border-sky-400/30 rounded-2xl p-4 space-y-2">
                  <p className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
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
                <div className="space-y-3">
                  <SkeletonCard />
                  <SkeletonCard />
                </div>
              ) : (
                Object.values(groupedItems).map((grp) => (
                  <div key={`${grp.group}-${grp.sub}`} className="space-y-3">
                    <div className="flex items-center justify-between px-1 pt-2">
                      <span className="text-xs font-semibold text-[#E8C670]">
                        {grp.group} · {grp.sub}
                      </span>
                      <span className="text-xs font-medium tabular-nums text-[#71717A]">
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
                              : 'bg-[#0E1117] border-white/[0.08]'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h4 className="font-bold text-[#F8FAFC] text-sm">{item.name}</h4>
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

                              <p className="text-xs text-[#A1A1AA] mt-0.5">
                                Grup / Area: <strong className="text-[#E4E4E7]">{item.group_name}</strong>
                                {item.unit ? (
                                  <>
                                    {' '}• Satuan: <strong className="text-[#CBD5E1]">{item.unit}</strong>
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
                                <p className="text-xs font-bold text-[#FCA5A5] flex items-center gap-1 mt-1">
                                  <FlaticonIcon name="shield-exclamation" variant="sr" size="sm" />
                                  {validationErrors[item.id]}
                                </p>
                              )}

                              {!hasValidationErr && isAbnormal && (
                                <p className="text-xs font-semibold text-[#FCA5A5] flex items-center gap-1 mt-1">
                                  <FlaticonIcon name="shield-exclamation" variant="sr" size="sm" />
                                  {itemHasStd
                                    ? 'Nilai di luar batas standar (ABNORMAL)! Disarankan isi catatan kondisi / tindakan awal.'
                                    : 'Ditandai ABNORMAL secara manual. Disarankan isi catatan kondisi / tindakan awal.'}
                                </p>
                              )}
                              {!hasValidationErr && isWarn && (
                                <p className="text-xs font-semibold text-[#FCD34D] flex items-center gap-1 mt-1">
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
                                      'bg-[#D4AF37]/20 border-[#D4AF37]/50 text-[#F3DC99]';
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
                                            : 'bg-[#0B0D12] border-white/[0.10] text-[#A1A1AA] hover:text-[#F8FAFC]'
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
                                    className="luxury-input w-28 text-right font-bold text-base px-3 py-2 rounded-xl"
                                  />
                                  <span className="text-xs font-semibold text-[#A1A1AA] w-9">
                                    {item.unit}
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="mt-3 pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[220px]">
                              <label className="flex items-center gap-2 text-xs text-[#A1A1AA] cursor-pointer shrink-0">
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
                                  className="rounded accent-[#D4AF37]"
                                />
                                OFF / Mati
                              </label>

                              {/* Toggle Manual Normal / Abnormal khusus item tanpa batas min/max di master */}
                              {!itemHasStd && !valObj.is_off && (
                                <div
                                  className="inline-flex items-center rounded-lg border border-white/[0.10] bg-[#0B0D12] p-0.5 shrink-0"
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
                                        ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/40'
                                        : 'text-[#71717A] hover:text-[#E4E4E7]'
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
                                        ? 'bg-red-500/25 text-red-300 border border-red-500/50'
                                        : 'text-[#71717A] hover:text-[#FCA5A5]'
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
                              <div className="flex items-center gap-2">
                                {valObj.photo_url && (
                                  <a
                                    href={valObj.photo_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-xs text-[#E8C670] underline font-medium"
                                  >
                                    Lihat Foto
                                  </a>
                                )}
                                <button
                                  type="button"
                                  disabled={valObj.is_off}
                                  onClick={() => setCameraItem(item)}
                                  className={`luxury-tactile flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer disabled:opacity-40 ${
                                    !valObj.is_off && !valObj.photo_url
                                      ? 'bg-red-500/20 border-red-500/50 text-[#FCA5A5]'
                                      : 'bg-[#D4AF37]/12 border-[#D4AF37]/30 hover:bg-[#D4AF37]/20 text-[#F3DC99]'
                                  }`}
                                >
                                  <FlaticonIcon name="camera" variant="sr" size="sm" />
                                  {valObj.photo_url ? 'Ulang Foto' : 'Ambil Foto Wajib'}
                                </button>
                              </div>
                              {!valObj.is_off && !valObj.photo_url && (
                                <span className="text-[10px] text-[#FCA5A5]/90">
                                  Pastikan foto fokus &amp; angka display/gauge terbaca jelas
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))
              )}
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
        onCaptured={(res) => {
          if (!cameraItem) return;
          updateEntry(cameraItem.id, {
            photo_url: res.publicUrl,
            photo_path: res.storagePath,
          });
        }}
      />

      {/* Modal Konfirmasi Share WhatsApp + Auto-Generate PDF Rekap */}
      <MonitoringShareModal
        open={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        payload={shareModalPayload}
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
            <label className="text-xs font-semibold text-[#A1A1AA] block mb-1.5">
              Tambahan Waktu (Menit)
            </label>
            <input
              type="number"
              min={0}
              max={240}
              required
              value={extendMinInput}
              onChange={(e) => setExtendMinInput(e.target.value)}
              className="luxury-input w-full px-3 py-2.5 rounded-xl text-sm font-bold text-[#F3DC99]"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#A1A1AA] block mb-1.5">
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
