import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTabStore } from '../../stores/useTabStore';
import {
  shiftCodeToNumber,
  shiftNumberToCode,
  useShiftSessionStore,
} from '../../store/useShiftSessionStore';
import { ShiftTechnicianSelector } from '../../components/shift/ShiftTechnicianSelector';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import {
  buildAssetOption,
  buildSparepartOption,
  buildToolOption,
} from '../../lib/selectOptionBuilders';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import {
  guardOfflineSubmit,
  handleSubmitNetworkError,
  OFFLINE_SUBMIT_SAFE_MESSAGE,
} from '../../hooks/useNetworkStatus';
import { verifyTechnicianSecurityBeforeSave } from '../../hooks/useSecurityGuard';
import { isAdminOrSuper, isOperationalRole } from '../../lib/rbac';
import { getErrorMessage, supabase } from '../../lib/supabase';
import { useAssets, useSpareparts } from '../../hooks/useCmmsQueries';
import { useToolsMaster } from '../../hooks/useMasterDatabaseQueries';
import {
  DEFAULT_SHIFT_SCHEDULES,
  useShiftExtendOverrides,
  useShiftSchedules,
} from '../../hooks/useMonitoringQueries';
import {
  useServerTime,
  formatWibTime,
  resolveActiveShiftState,
  wibDateTimeToUtcMs,
} from '../../hooks/useServerTime';
import { compressAndUploadActivityPhoto } from '../../lib/imageCompress';
import {
  convertQtyToBase,
  evaluateSparepartStockGuard,
  formatNumberId,
  getSparepartUomOptions,
  resolveSparepartUomOption,
} from '../../lib/uomUtils';
import { isSparepartCompatibleWithContext } from '../../lib/masterAutoNumber';
import {
  ActivityPhotoItem,
  ActivityToolRow,
  BagianDept,
  CompletionStatus,
  TemporarySubStatus,
  useMasterActivityTypes,
  useMasterAreas,
  useMasterBuildings,
  useMasterRooms,
  useSubmitActivityFr43,
} from '../../hooks/useActivityFr43Queries';
import type { PicMember } from '../../hooks/useMaintenanceQueries';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { QuickSnippetChips } from '../../components/ui/QuickSnippetChips';
import { StatusBadge } from '../../components/ui/StatusBadge';

interface InputLogbookFormProps {
  onDirtyChange: (dirty: boolean) => void;
  onSaved: (created: { id: string; activity_code: string }) => void;
}

const ISSUE_SLOT_LABELS = ['Foto Issue 1 (Wajib)', 'Foto Issue 2', 'Foto Issue 3'];
const ACTION_SLOT_LABELS = ['Langkah Pengerjaan 1', 'Langkah Pengerjaan 2', 'Langkah Pengerjaan 3'];
const RESULT_SLOT_LABELS = ['Hasil Perbaikan 1', 'Hasil Perbaikan 2', 'Hasil Perbaikan 3'];

function formatDdmmyyyy(iso: string): string {
  const [y, m, d] = iso.split('-');
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

function computeCrossMidnightMinutes(startHHMM: string, endHHMM: string): number {
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  if (![sh, sm, eh, em].every(Number.isFinite)) return 0;
  const s = sh * 60 + sm;
  let e = eh * 60 + em;
  if (e < s) e += 1440;
  return Math.max(0, e - s);
}

function isTimeWithinShiftWindow(
  hhmm: string,
  shiftStartStr: string,
  shiftEndStr: string
): boolean {
  const toMin = (v: string) => {
    const [h, m] = v.slice(0, 5).split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
  };
  const t = toMin(hhmm);
  const s = toMin(shiftStartStr);
  const e = toMin(shiftEndStr);
  if (t < 0 || s < 0 || e < 0) return false;
  if (e > s) {
    return t >= s && t <= e;
  }
  // Shift lintas tengah malam (mis. Shift 3: 23:00 - 07:00)
  return t >= s || t <= e;
}

export const InputLogbookForm: React.FC<InputLogbookFormProps> = ({
  onDirtyChange,
  onSaved,
}) => {
  const qc = useQueryClient();
  const { currentUser, pendingOutstandingContinue, setPendingOutstandingContinue } = useTabStore();
  const sessionShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const sessionOpDate = useShiftSessionStore((s) => s.operationalDate);
  const allMasterTechnicians = useShiftSessionStore((s) => s.allMasterTechnicians);
  const pendingDraftToResume = useShiftSessionStore((s) => s.pendingDraftToResume);
  const setPendingDraftToResume = useShiftSessionStore((s) => s.setPendingDraftToResume);
  const registerDraftSaver = useShiftSessionStore((s) => s.registerDraftSaver);
  const unregisterDraftSaver = useShiftSessionStore((s) => s.unregisterDraftSaver);

  const canOperate = isOperationalRole(currentUser?.role);
  const isAdmin = isAdminOrSuper(currentUser?.role);
  const { serverNowMs, wibDate } = useServerTime(30_000);
  const { data: shiftSchedules = DEFAULT_SHIFT_SCHEDULES } = useShiftSchedules();
  const { data: extendOverrides = [] } = useShiftExtendOverrides(wibDate);

  const { data: buildings = [] } = useMasterBuildings();
  const { data: areas = [] } = useMasterAreas();
  const { data: allRooms = [] } = useMasterRooms();
  const { data: assets = [] } = useAssets();
  const { data: tools = [] } = useToolsMaster();
  const { data: spareparts = [] } = useSpareparts();
  const { data: activityTypesMaster = [] } = useMasterActivityTypes();

  const submitActivity = useSubmitActivityFr43();

  // Resolusi shift aktif & jendela pengisian modul 'activity' dari Pengaturan Shift MTC + Extend
  const activeShiftWin = useMemo(
    () =>
      resolveActiveShiftState(shiftSchedules, serverNowMs, 'activity', (isoDate, sh) => {
        const match = extendOverrides.find((o) => o.tanggal === isoDate && o.shift === sh);
        return match?.extend_menit || 0;
      }),
    [shiftSchedules, serverNowMs, extendOverrides]
  );

  const autoShift = sessionShiftCode
    ? shiftCodeToNumber(sessionShiftCode)
    : activeShiftWin?.shift ?? 1;
  const shiftStartStr = activeShiftWin?.shiftStartStr ?? '07:00';
  const shiftEndStr = activeShiftWin?.shiftEndStr ?? '15:00';
  const isActivityWindowOpen = isAdmin || (activeShiftWin?.isFillOpen ?? true);

  // Header fields
  const [overrideDate, setOverrideDate] = useState(sessionOpDate || wibDate);
  const [overrideShift, setOverrideShift] = useState(autoShift);
  const [jamMulai, setJamMulai] = useState(() => formatWibTime(serverNowMs, false));
  const [jamSelesai, setJamSelesai] = useState(() => formatWibTime(serverNowMs, false));
  const [bagianDept, setBagianDept] = useState<BagianDept>(
    () => pendingOutstandingContinue?.bagian_dept || 'Machine'
  );
  const [areaId, setAreaId] = useState(() => pendingOutstandingContinue?.area_id || '');
  const [selectedBuildingId, setSelectedBuildingId] = useState('');
  const [roomId, setRoomId] = useState(() => pendingOutstandingContinue?.room_id || '');
  const [isNonMachine, setIsNonMachine] = useState(
    () => pendingOutstandingContinue?.is_non_machine || false
  );
  const [assetId, setAssetId] = useState(() => pendingOutstandingContinue?.asset_id || '');
  const [lastSyncedOutId, setLastSyncedOutId] = useState<string | null>(
    () => pendingOutstandingContinue?.outstanding_id || null
  );
  const [selectedTypes, setSelectedTypes] = useState<string[]>(['Perbaikan']);
  const [picIds, setPicIds] = useState<string[]>([]);

  // Blok a, b, c
  const [planningText, setPlanningText] = useState('');
  const [issueText, setIssueText] = useState('');
  const [issuePhotos, setIssuePhotos] = useState<Array<ActivityPhotoItem | null>>([null, null, null]);
  const [detailText, setDetailText] = useState('');
  const [actionPhotos, setActionPhotos] = useState<Array<ActivityPhotoItem | null>>([null, null, null]);
  const [resultPhotos, setResultPhotos] = useState<Array<ActivityPhotoItem | null>>([null, null, null]);
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);

  // Tools 10+10 (Auto-Fill tools_in from tools_out)
  const [toolsOut, setToolsOut] = useState<ActivityToolRow[]>([]);
  const [toolsIn, setToolsIn] = useState<ActivityToolRow[]>([]);
  const [pickToolId, setPickToolId] = useState('');
  const [pickToolQty, setPickToolQty] = useState('1');

  // Spareparts Auto-Stock Sync
  const [partsUsed, setPartsUsed] = useState<
    Array<{ sparepart_id: string; qty: number; satuan: string; uom_id: string | null }>
  >([]);
  const [pickPartId, setPickPartId] = useState('');
  const [pickPartQty, setPickPartQty] = useState('1');
  const [pickPartSatuan, setPickPartSatuan] = useState('');
  const [pickPartUomId, setPickPartUomId] = useState<string | null>(null);

  // Status Temporary / Final
  const [completionStatus, setCompletionStatus] = useState<CompletionStatus>('Final');
  const [tempSubStatus, setTempSubStatus] = useState<TemporarySubStatus>('');
  const [validationError, setValidationError] = useState<string | null>(null);

  // Sinkronisasi saat user klik "Lanjutkan" dari Outstanding > Activity tanpa useEffect
  if (
    pendingOutstandingContinue &&
    pendingOutstandingContinue.outstanding_id !== lastSyncedOutId
  ) {
    setLastSyncedOutId(pendingOutstandingContinue.outstanding_id);
    setBagianDept(pendingOutstandingContinue.bagian_dept);
    setAreaId(pendingOutstandingContinue.area_id || '');
    setRoomId(pendingOutstandingContinue.room_id || '');
    setIsNonMachine(pendingOutstandingContinue.is_non_machine);
    setAssetId(pendingOutstandingContinue.asset_id || '');
  }

  // Teknisi boleh memilih Jam Mulai & Jam Selesai selama berada di dalam rentang jam kerja shift aktif
  const isJamWithinShift =
    isAdmin ||
    (isTimeWithinShiftWindow(jamMulai, shiftStartStr, shiftEndStr) &&
      isTimeWithinShiftWindow(jamSelesai, shiftStartStr, shiftEndStr));

  const durasiMenit = useMemo(
    () => computeCrossMidnightMinutes(jamMulai, jamSelesai),
    [jamMulai, jamSelesai]
  );

  const selectedAreaObj = useMemo(
    () => areas.find((a) => a.id === areaId) || null,
    [areas, areaId]
  );

  const effectiveBuildingId = useMemo(() => {
    if (selectedBuildingId) return selectedBuildingId;
    if (selectedAreaObj?.building_id) return selectedAreaObj.building_id;
    const roomMatch = allRooms.find((r) => r.id === roomId);
    if (roomMatch?.parent_building_id) return roomMatch.parent_building_id;
    return '';
  }, [selectedBuildingId, selectedAreaObj, allRooms, roomId]);

  const selectedBuildingObj = useMemo(
    () => buildings.find((b) => b.id === effectiveBuildingId) || null,
    [buildings, effectiveBuildingId]
  );

  const filteredRooms = useMemo(
    () =>
      allRooms.filter((r) => {
        if (!r.is_active) return false;
        if (!effectiveBuildingId) return true;
        if (r.parent_building_id === effectiveBuildingId) return true;
        if (r.master_areas?.building_id === effectiveBuildingId) return true;
        return false;
      }),
    [allRooms, effectiveBuildingId]
  );

  const filteredAssets = useMemo(() => {
    if (!selectedBuildingObj) return assets;
    const bName = selectedBuildingObj.building_name;
    return assets.filter((a) => {
      if (bName.startsWith('Non-Gedung')) return true;
      if (bName.startsWith('LBI 2')) {
        return a.gedung_area === bName || a.facility === 'LBI 2';
      }
      return a.facility === 'LBI 1';
    });
  }, [assets, selectedBuildingObj]);

  const selectedAsset = assets.find((a) => a.id === assetId);
  const activeTypes = activityTypesMaster.filter((t) => t.is_active);

  const markDirty = () => {
    onDirtyChange(true);
    setValidationError(null);
  };

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingPhotoTargetRef = useRef<{ group: 'issue' | 'action' | 'result'; idx: number; label: string } | null>(null);

  const triggerPhotoUpload = (group: 'issue' | 'action' | 'result', idx: number, label: string) => {
    pendingPhotoTargetRef.current = { group, idx, label };
    fileInputRef.current?.click();
  };

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const target = pendingPhotoTargetRef.current;
    if (!file || !target) return;

    const slotKey = `${target.group}-${target.idx}`;
    setUploadingSlot(slotKey);
    try {
      const res = await compressAndUploadActivityPhoto(file, `fr43_${target.group}_${target.idx + 1}`);
      const item: ActivityPhotoItem = {
        url: res.publicUrl,
        path: res.storagePath,
        label: target.label,
      };
      if (target.group === 'issue') {
        setIssuePhotos((prev) => prev.map((x, i) => (i === target.idx ? item : x)));
      } else if (target.group === 'action') {
        setActionPhotos((prev) => prev.map((x, i) => (i === target.idx ? item : x)));
      } else {
        setResultPhotos((prev) => prev.map((x, i) => (i === target.idx ? item : x)));
      }
      markDirty();
    } catch (err: unknown) {
      setValidationError(err instanceof Error ? err.message : 'Gagal mengunggah foto.');
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleAddTool = () => {
    if (toolsOut.length >= 10) {
      setValidationError('Maksimal 10 baris peralatan kerja sesuai form FR.PMT.43-00.');
      return;
    }
    const tool = tools.find((t) => t.id === pickToolId);
    const qty = Math.max(1, Number(pickToolQty) || 1);
    if (!tool) return;
    if (qty > tool.jumlah_tersedia) {
      setValidationError(`Jumlah ${tool.nama_alat} (${qty}) melebihi stok tersedia (${tool.jumlah_tersedia}).`);
      return;
    }
    const row: ActivityToolRow = {
      tool_id: tool.id,
      kode_alat: tool.kode_alat,
      nama_alat: tool.nama_alat,
      qty,
      uom: 'pcs',
    };
    setToolsOut((prev) => [...prev, row]);
    // Auto-Fill otomatis ke tabel Alat Dibawa Kembali
    setToolsIn((prev) => [...prev, { ...row }]);
    setPickToolId('');
    setPickToolQty('1');
    markDirty();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate) return;

    const validIssuePhotos = issuePhotos.filter((p): p is ActivityPhotoItem => p !== null);
    const validActionPhotos = actionPhotos.filter((p): p is ActivityPhotoItem => p !== null);
    const validResultPhotos = resultPhotos.filter((p): p is ActivityPhotoItem => p !== null);

    if (!isActivityWindowOpen) {
      setValidationError(
        `Jendela pengisian Activity Shift ${autoShift} sedang ditutup (${activeShiftWin?.lockReason || 'di luar jam kerja + extend'}). Hubungi Admin untuk Extend.`
      );
      return;
    }
    if (!isJamWithinShift) {
      setValidationError(
        `Jam Mulai (${jamMulai}) dan Jam Selesai (${jamSelesai}) harus berada di dalam jam kerja Shift ${autoShift} (${shiftStartStr} - ${shiftEndStr} WIB).`
      );
      return;
    }
    if (validIssuePhotos.length < 1) {
      setValidationError('Blok b) Issue & Kondisi Sebelumnya wajib memiliki minimal 1 foto.');
      return;
    }
    if (validActionPhotos.length + validResultPhotos.length < 1) {
      setValidationError('Blok c) Rincian Aktivitas & Kondisi Setelahnya wajib memiliki minimal 1 foto.');
      return;
    }
    if (completionStatus === 'Temporary' && !tempSubStatus) {
      setValidationError('Pilih sub-status Temporary: "Jalan dengan catatan" atau "Not Done".');
      return;
    }

    if (picIds.length === 0) {
      setValidationError('Wajib memilih minimal 1 PIC Teknisi dari tim shift aktif.');
      return;
    }

    if (!(await guardOfflineSubmit(() => localDraft.saveNow()))) {
      setValidationError(OFFLINE_SUBMIT_SAFE_MESSAGE);
      return;
    }

    if (!(await verifyTechnicianSecurityBeforeSave())) {
      return;
    }

    const multiPic: PicMember[] = picIds
      .map((id) => {
        const t = allMasterTechnicians.find((x) => x.id === id);
        return t ? { id: t.user_id || t.id, nama: t.nama } : null;
      })
      .filter((x): x is PicMember => x !== null);

    const effDate = isAdmin ? overrideDate : sessionOpDate || activeShiftWin?.operationalDate || wibDate;
    const shiftStartMin = Number(shiftStartStr.slice(0, 2)) * 60 + Number(shiftStartStr.slice(3, 5));
    const startMin = Number(jamMulai.slice(0, 2)) * 60 + Number(jamMulai.slice(3, 5));
    const endMin = Number(jamSelesai.slice(0, 2)) * 60 + Number(jamSelesai.slice(3, 5));
    const startDayOffset = !isAdmin && startMin < shiftStartMin ? 1 : 0;
    const endDayOffset = startDayOffset + (endMin < startMin ? 1 : 0);
    const startIso = new Date(wibDateTimeToUtcMs(effDate, jamMulai, startDayOffset)).toISOString();
    const endIso = new Date(wibDateTimeToUtcMs(effDate, jamSelesai, endDayOffset)).toISOString();

    const chosenRoom = allRooms.find((r) => r.id === roomId);

    try {
      const res = await submitActivity.mutateAsync({
        bagian_dept: bagianDept,
        area_id: areaId || null,
        room_id: roomId || null,
        room_name: chosenRoom?.room_name || '',
        asset_id: isNonMachine ? null : assetId || null,
        is_non_machine: isNonMachine,
        activity_types: selectedTypes,
        pic: multiPic,
        started_at: startIso,
        finished_at: endIso,
        planning_text: planningText,
        issue_text: issueText,
        issue_photos: validIssuePhotos,
        detail_text: detailText,
        action_photos: validActionPhotos,
        result_photos: validResultPhotos,
        tools_out: toolsOut,
        tools_in: toolsIn,
        parts: partsUsed,
        completion_status: completionStatus,
        temporary_sub_status: completionStatus === 'Temporary' ? tempSubStatus : '',
        outstanding_id: pendingOutstandingContinue?.outstanding_id || null,
        parent_activity_id: pendingOutstandingContinue?.parent_activity_id || null,
        override_date: isAdmin ? overrideDate : null,
        override_shift: isAdmin ? overrideShift : null,
      });

      if (res?.id) {
        await supabase.rpc('rpc_attach_shift_pic_metadata', {
          p_table_name: 'activity_logs',
          p_record_id: res.id,
          p_operational_date: effDate,
          p_shift_code: isAdmin ? shiftNumberToCode(overrideShift) : sessionShiftCode || shiftNumberToCode(autoShift),
          p_pic_technician_ids: picIds,
        });
        qc.invalidateQueries({ queryKey: ['shift_drafts_banner'] });
      }

      localDraft.clearDraft();
      setPendingOutstandingContinue(null);
      onDirtyChange(false);
      onSaved({ id: res.id, activity_code: res.activity_code });
    } catch (err: unknown) {
      if (await handleSubmitNetworkError(err, () => localDraft.saveNow())) {
        setValidationError(OFFLINE_SUBMIT_SAFE_MESSAGE);
        return;
      }
      setValidationError(getErrorMessage(err, 'Gagal menyimpan Activity Logbook.'));
    }
  };

  const localDraftData = useMemo(
    () => ({
      overrideDate,
      overrideShift,
      jamMulai,
      jamSelesai,
      bagianDept,
      areaId,
      selectedBuildingId,
      roomId,
      isNonMachine,
      assetId,
      selectedTypes,
      picIds,
      planningText,
      issueText,
      issuePhotos,
      detailText,
      actionPhotos,
      resultPhotos,
      toolsOut,
      toolsIn,
      partsUsed,
      completionStatus,
      tempSubStatus,
    }),
    [
      overrideDate,
      overrideShift,
      jamMulai,
      jamSelesai,
      bagianDept,
      areaId,
      selectedBuildingId,
      roomId,
      isNonMachine,
      assetId,
      selectedTypes,
      picIds,
      planningText,
      issueText,
      issuePhotos,
      detailText,
      actionPhotos,
      resultPhotos,
      toolsOut,
      toolsIn,
      partsUsed,
      completionStatus,
      tempSubStatus,
    ]
  );

  const localDraft = useLocalDraftSync({
    formKey: 'activity_logbook',
    contextId: pendingOutstandingContinue?.outstanding_id || 'new',
    data: localDraftData,
    enabled: canOperate,
    useIndexedDb: true,
    isDirty: (d) =>
      Boolean(
        d.planningText.trim() ||
          d.issueText.trim() ||
          d.detailText.trim() ||
          d.assetId ||
          d.picIds.length > 0 ||
          d.toolsOut.length > 0 ||
          d.partsUsed.length > 0 ||
          d.issuePhotos.some(Boolean) ||
          d.actionPhotos.some(Boolean) ||
          d.resultPhotos.some(Boolean)
      ),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      if (typeof d.overrideDate === 'string' && d.overrideDate) setOverrideDate(d.overrideDate);
      if (typeof d.overrideShift === 'number') setOverrideShift(d.overrideShift);
      if (typeof d.jamMulai === 'string' && d.jamMulai) setJamMulai(d.jamMulai);
      if (typeof d.jamSelesai === 'string' && d.jamSelesai) setJamSelesai(d.jamSelesai);
      if (d.bagianDept === 'Facility' || d.bagianDept === 'Machine') setBagianDept(d.bagianDept);
      if (typeof d.areaId === 'string') setAreaId(d.areaId);
      if (typeof d.selectedBuildingId === 'string') setSelectedBuildingId(d.selectedBuildingId);
      if (typeof d.roomId === 'string') setRoomId(d.roomId);
      if (typeof d.isNonMachine === 'boolean') setIsNonMachine(d.isNonMachine);
      if (typeof d.assetId === 'string') setAssetId(d.assetId);
      if (Array.isArray(d.selectedTypes) && d.selectedTypes.length > 0) setSelectedTypes(d.selectedTypes);
      if (Array.isArray(d.picIds)) setPicIds(d.picIds);
      if (typeof d.planningText === 'string') setPlanningText(d.planningText);
      if (typeof d.issueText === 'string') setIssueText(d.issueText);
      if (Array.isArray(d.issuePhotos) && d.issuePhotos.length === 3) setIssuePhotos(d.issuePhotos);
      if (typeof d.detailText === 'string') setDetailText(d.detailText);
      if (Array.isArray(d.actionPhotos) && d.actionPhotos.length === 3) setActionPhotos(d.actionPhotos);
      if (Array.isArray(d.resultPhotos) && d.resultPhotos.length === 3) setResultPhotos(d.resultPhotos);
      if (Array.isArray(d.toolsOut)) setToolsOut(d.toolsOut);
      if (Array.isArray(d.toolsIn)) setToolsIn(d.toolsIn);
      if (Array.isArray(d.partsUsed)) setPartsUsed(d.partsUsed);
      if (d.completionStatus === 'Final' || d.completionStatus === 'Temporary') {
        setCompletionStatus(d.completionStatus);
      }
      if (typeof d.tempSubStatus === 'string') setTempSubStatus(d.tempSubStatus as TemporarySubStatus);
      onDirtyChange(true);
    },
  });

  const handleResetLocalDraft = useCallback(() => {
    if (!window.confirm('Hapus draft lokal Activity Logbook dan mulai dari kosong?')) return;
    localDraft.clearDraft();
    setAreaId('');
    setSelectedBuildingId('');
    setRoomId('');
    setIsNonMachine(false);
    setAssetId('');
    setSelectedTypes(['Perbaikan']);
    setPicIds([]);
    setPlanningText('');
    setIssueText('');
    setIssuePhotos([null, null, null]);
    setDetailText('');
    setActionPhotos([null, null, null]);
    setResultPhotos([null, null, null]);
    setToolsOut([]);
    setToolsIn([]);
    setPartsUsed([]);
    setCompletionStatus('Final');
    setTempSubStatus('');
    setValidationError(null);
    onDirtyChange(false);
  }, [localDraft, onDirtyChange]);

  const saveActivityDraftOnCutoff = useCallback(async () => {
    if (!canOperate) return;
    await localDraft.saveNow();
  }, [canOperate, localDraft]);

  useEffect(() => {
    registerDraftSaver('activity-logbook', saveActivityDraftOnCutoff);
    return () => unregisterDraftSaver('activity-logbook');
  }, [registerDraftSaver, saveActivityDraftOnCutoff, unregisterDraftSaver]);

  useEffect(() => {
    if (pendingDraftToResume && pendingDraftToResume.module === 'activity') {
      const dp = pendingDraftToResume.draft_payload as Record<string, unknown>;
      if (dp.bagianDept === 'Facility' || dp.bagianDept === 'Machine') {
        setBagianDept(dp.bagianDept);
      }
      if (typeof dp.areaId === 'string') setAreaId(dp.areaId);
      if (typeof dp.roomId === 'string') setRoomId(dp.roomId);
      if (typeof dp.isNonMachine === 'boolean') setIsNonMachine(dp.isNonMachine);
      if (typeof dp.assetId === 'string') setAssetId(dp.assetId);
      if (Array.isArray(dp.selectedTypes)) setSelectedTypes(dp.selectedTypes as string[]);
      if (Array.isArray(dp.picIds)) setPicIds(dp.picIds as string[]);
      if (typeof dp.planningText === 'string') setPlanningText(dp.planningText);
      if (typeof dp.issueText === 'string') setIssueText(dp.issueText);
      if (typeof dp.detailText === 'string') setDetailText(dp.detailText);
      if (typeof dp.jamMulai === 'string') setJamMulai(dp.jamMulai);
      if (typeof dp.jamSelesai === 'string') setJamSelesai(dp.jamSelesai);
      setPendingDraftToResume(null);
    }
  }, [pendingDraftToResume, setPendingDraftToResume]);

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFilePicked}
        className="hidden"
      />

      {/* Banner Melanjutkan Outstanding Activity */}
      {pendingOutstandingContinue && (
        <div className="bg-amber-50 dark:bg-amber-500/15 border border-amber-500/40 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300">
          <div className="flex items-center gap-2">
            <FlaticonIcon name="triangle-warning" variant="sr" size="md" />
            <span>
              Melanjutkan Outstanding Activity No.{' '}
              <strong className="font-mono">{pendingOutstandingContinue.parent_activity_code}</strong>,
              Tanggal: <strong>{formatDdmmyyyy(pendingOutstandingContinue.parent_date)}</strong>,
              Shift: <strong>{pendingOutstandingContinue.parent_shift}</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setPendingOutstandingContinue(null)}
            className="text-[11px] underline text-amber-800 dark:text-amber-300 cursor-pointer"
          >
            Batalkan Tautan
          </button>
        </div>
      )}

      {/* HEADER FORM (FR.PMT.43-00) */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-4 shadow-[var(--shadow-luxury-card)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700/60 pb-3">
          <div>
            <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
              Form Baku FR.PMT.43-00 · Rev 00
            </span>
            <h3 className="text-base font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Input Activity Maintenance Equipment
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <LocalDraftBadge
              hasDraft={localDraft.hasDraft}
              lastSavedAt={localDraft.lastSavedAt}
              onResetDraft={handleResetLocalDraft}
              compact
            />
            <StatusBadge tone="gold" label={`Durasi: ${durasiMenit} mnt`} />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Tanggal Aktivitas {isAdmin ? '' : '(Server WIB)'}
            </label>
            {isAdmin ? (
              <input
                type="date"
                value={overrideDate}
                onChange={(e) => {
                  setOverrideDate(e.target.value);
                  markDirty();
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            ) : (
              <div className="luxury-input px-3 py-2 rounded-xl text-xs font-mono tabular-nums text-amber-700 dark:text-amber-300">
                {formatDdmmyyyy(wibDate)}
              </div>
            )}
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Shift</label>
            {isAdmin ? (
              <SearchableSelect
                value={overrideShift}
                onChange={(val) => {
                  setOverrideShift(Number(val));
                  markDirty();
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value={1}>Shift 1</option>
                <option value={2}>Shift 2</option>
                <option value={3}>Shift 3</option>
              </SearchableSelect>
            ) : (
              <div className="luxury-input px-3 py-2 rounded-xl text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Shift {autoShift}
              </div>
            )}
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Jam Mulai ({shiftStartStr} - {shiftEndStr})
            </label>
            <input
              type="time"
              value={jamMulai}
              onChange={(e) => {
                setJamMulai(e.target.value);
                markDirty();
              }}
              className={`luxury-input w-full px-3 py-2 rounded-xl text-xs tabular-nums ${
                !isJamWithinShift ? 'border-red-500/60' : ''
              }`}
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Jam Selesai ({shiftStartStr} - {shiftEndStr})
            </label>
            <input
              type="time"
              value={jamSelesai}
              onChange={(e) => {
                setJamSelesai(e.target.value);
                markDirty();
              }}
              className={`luxury-input w-full px-3 py-2 rounded-xl text-xs tabular-nums ${
                !isJamWithinShift ? 'border-red-500/60' : ''
              }`}
            />
          </div>
        </div>

        {!isAdmin && !isActivityWindowOpen && (
          <div className="bg-red-50 dark:bg-red-500/15 border border-red-500/35 rounded-xl px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <FlaticonIcon name="lock" variant="sr" size="sm" />
            <span>
              Jendela pengisian Activity Shift {autoShift} ditutup ({activeShiftWin?.lockReason || 'di luar jam kerja + extend'}). Hubungi Admin untuk Extend di Database → Teknisi → Pengaturan Shift.
            </span>
          </div>
        )}
        {!isAdmin && !isJamWithinShift && (
          <div className="bg-amber-50 dark:bg-amber-500/15 border border-amber-500/35 rounded-xl px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
            <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
            <span>
              Jam Mulai &amp; Jam Selesai harus berada dalam jam kerja Shift {autoShift} ({shiftStartStr} - {shiftEndStr} WIB).
            </span>
          </div>
        )}

        {/* Bagian (Facility / Machine) & Cascading Lokasi */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1.5">
              Bagian (Jalur Approval) *
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['Machine', 'Facility'] as BagianDept[]).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => {
                    setBagianDept(b);
                    markDirty();
                  }}
                  className={`py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                    bagianDept === b
                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                      : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                  }`}
                >
                  {b === 'Machine' ? 'Machine (Mesin)' : 'Facility / Utility'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Gedung</label>
            <SearchableSelect
              value={effectiveBuildingId}
              onChange={(val) => {
                const nextBldgId = val;
                setSelectedBuildingId(nextBldgId);
                const matchedArea = areas.find((a) => a.building_id === nextBldgId);
                setAreaId(matchedArea?.id || '');
                setRoomId('');
                markDirty();
              }}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              <option value="">-- Pilih Gedung --</option>
              {buildings
                .filter((b) => b.is_active)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.building_code} — {b.building_name}
                  </option>
                ))}
            </SearchableSelect>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Ruangan / Area
            </label>
            <SearchableSelect
              value={roomId}
              onChange={(val) => {
                const nextRoomId = val;
                setRoomId(nextRoomId);
                const rObj = allRooms.find((r) => r.id === nextRoomId);
                if (rObj?.area_id) setAreaId(rObj.area_id);
                markDirty();
              }}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              <option value="">-- Pilih Ruangan / Area --</option>
              {filteredRooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.room_code} · [{r.location_type === 'Area' ? 'Area' : 'Ruangan'}] {r.room_name}
                </option>
              ))}
            </SearchableSelect>
          </div>
        </div>

        {/* Nama Mesin + Opsi Umum/Non-Mesin + ID Mesin Otomatis */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
          <div className="md:col-span-2">
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">Nama Mesin</label>
              <label className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isNonMachine}
                  onChange={(e) => {
                    setIsNonMachine(e.target.checked);
                    if (e.target.checked) setAssetId('');
                    markDirty();
                  }}
                />
                Umum / Non-Mesin
              </label>
            </div>
            <SearchableSelect
              disabled={isNonMachine}
              value={assetId}
              recentKey="mesin"
              placeholder={isNonMachine ? 'Umum / Non-Mesin' : '-- Pilih Mesin --'}
              searchPlaceholder="Cari kode, nama mesin, atau area..."
              onChange={(val) => {
                setAssetId(val);
                markDirty();
              }}
              options={[
                {
                  value: '',
                  label: isNonMachine ? 'Umum / Non-Mesin' : '-- Pilih Mesin --',
                },
                ...filteredAssets.map((a) => buildAssetOption(a)),
              ]}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">ID Mesin (Otomatis)</label>
            <div className="luxury-input px-3 py-2 rounded-xl text-xs font-mono text-amber-700 dark:text-amber-300">
              {isNonMachine ? 'NON-MESIN' : selectedAsset?.asset_code || '-'}
            </div>
          </div>
        </div>

        {/* Jenis Aktivitas Multi-Checkbox Besar */}
        <div>
          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1.5">
            Jenis Aktivitas (Multi-Checkbox)
          </label>
          <div className="flex flex-wrap gap-2">
            {(activeTypes.length > 0
              ? activeTypes.map((t) => t.name)
              : ['Preventif', 'Perbaikan', 'WO', 'Audit']
            ).map((name) => {
              const checked = selectedTypes.includes(name);
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    setSelectedTypes((prev) =>
                      prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]
                    );
                    markDirty();
                  }}
                  className={`px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                    checked
                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                      : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                  }`}
                >
                  <FlaticonIcon name={checked ? 'check-circle' : 'circle'} variant={checked ? 'sr' : 'rr'} size="xs" />
                  {name}
                </button>
              );
            })}
          </div>
        </div>

        {/* PIC Multi-Select dari Tim Shift Aktif */}
        <ShiftTechnicianSelector
          mode="multi"
          required
          label="PIC Teknisi (Tim Shift Aktif)"
          value={picIds}
          onChange={(ids) => {
            setPicIds(ids);
            markDirty();
          }}
        />
      </div>

      {/* BLOK A, B, C + FOTO (<200KB) */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-4 shadow-[var(--shadow-luxury-card)]">
        <div>
          <label className="text-xs font-semibold text-amber-700 dark:text-amber-300 block mb-1">
            a) Planning / Rencana Aktivitas
          </label>
          <textarea
            rows={2}
            value={planningText}
            onChange={(e) => {
              setPlanningText(e.target.value);
              markDirty();
            }}
            placeholder="Tuliskan rencana aktivitas perbaikan / preventif..."
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          />
        </div>

        {/* Blok b) Issue & Kondisi Sebelumnya (3 Slot Foto, Min 1 Wajib) */}
        <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-700/60">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-amber-700 dark:text-amber-300">
              b) Issue &amp; Kondisi Sebelumnya *
            </label>
            <StatusBadge
              tone={issuePhotos.some(Boolean) ? 'normal' : 'kritis'}
              label={`${issuePhotos.filter(Boolean).length}/3 Foto (Min 1 Wajib)`}
            />
          </div>
          <textarea
            required
            rows={2}
            value={issueText}
            onChange={(e) => {
              setIssueText(e.target.value);
              markDirty();
            }}
            placeholder="Uraikan masalah / kondisi awal sebelum pengerjaan..."
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {ISSUE_SLOT_LABELS.map((lbl, idx) => {
              const photo = issuePhotos[idx];
              const busy = uploadingSlot === `issue-${idx}`;
              return (
                <div key={lbl} className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-2.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-[#475569] dark:text-slate-400">
                    <span className="truncate">{photo?.label || lbl}</span>
                    {photo && (
                      <button
                        type="button"
                        onClick={() => setIssuePhotos((p) => p.map((x, i) => (i === idx ? null : x)))}
                        className="text-red-600 dark:text-red-400 cursor-pointer"
                      >
                        <FlaticonIcon name="trash" size="xs" />
                      </button>
                    )}
                  </div>
                  {photo ? (
                    <>
                      <img src={photo.url} alt={photo.label} className="w-full aspect-video object-cover rounded-lg bg-black" />
                      <input
                        type="text"
                        value={photo.label}
                        onChange={(e) =>
                          setIssuePhotos((p) =>
                            p.map((x, i) => (i === idx && x ? { ...x, label: e.target.value } : x))
                          )
                        }
                        placeholder="Keterangan foto..."
                        className="luxury-input w-full px-2 py-1 rounded-lg text-[11px]"
                      />
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => triggerPhotoUpload('issue', idx, lbl)}
                      className="w-full aspect-video rounded-lg border border-dashed border-slate-300 dark:border-slate-600/80 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 flex flex-col items-center justify-center gap-1 text-[11px] text-[#475569] dark:text-slate-400 cursor-pointer"
                    >
                      <FlaticonIcon name={busy ? 'refresh' : 'camera'} spin={busy} size="md" />
                      <span>{busy ? 'Mengompres & watermark...' : 'Unggah Foto'}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Blok c) Rincian Aktivitas & Kondisi Setelahnya (6 Slot Foto, Min 1 Wajib) */}
        <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-700/60">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-amber-700 dark:text-amber-300">
              c) Rincian Aktivitas &amp; Kondisi Setelahnya *
            </label>
            <StatusBadge
              tone={actionPhotos.some(Boolean) || resultPhotos.some(Boolean) ? 'normal' : 'kritis'}
              label={`${actionPhotos.filter(Boolean).length + resultPhotos.filter(Boolean).length}/6 Foto (Min 1 Wajib)`}
            />
          </div>
          <QuickSnippetChips
            value={detailText}
            onChange={(nextVal) => {
              setDetailText(nextVal);
              markDirty();
            }}
          />
          <textarea
            required
            rows={3}
            value={detailText}
            onChange={(e) => {
              setDetailText(e.target.value);
              markDirty();
            }}
            placeholder="Uraikan langkah perbaikan & kondisi mesin setelah pekerjaan selesai..."
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          />

          <p className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">3 Foto Langkah Pengerjaan / Aksi</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {ACTION_SLOT_LABELS.map((lbl, idx) => {
              const photo = actionPhotos[idx];
              const busy = uploadingSlot === `action-${idx}`;
              return (
                <div key={lbl} className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-2.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-[#475569] dark:text-slate-400">
                    <span className="truncate">{photo?.label || lbl}</span>
                    {photo && (
                      <button
                        type="button"
                        onClick={() => setActionPhotos((p) => p.map((x, i) => (i === idx ? null : x)))}
                        className="text-red-600 dark:text-red-400 cursor-pointer"
                      >
                        <FlaticonIcon name="trash" size="xs" />
                      </button>
                    )}
                  </div>
                  {photo ? (
                    <>
                      <img src={photo.url} alt={photo.label} className="w-full aspect-video object-cover rounded-lg bg-black" />
                      <input
                        type="text"
                        value={photo.label}
                        onChange={(e) =>
                          setActionPhotos((p) =>
                            p.map((x, i) => (i === idx && x ? { ...x, label: e.target.value } : x))
                          )
                        }
                        className="luxury-input w-full px-2 py-1 rounded-lg text-[11px]"
                      />
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => triggerPhotoUpload('action', idx, lbl)}
                      className="w-full aspect-video rounded-lg border border-dashed border-slate-300 dark:border-slate-600/80 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 flex flex-col items-center justify-center gap-1 text-[11px] text-[#475569] dark:text-slate-400 cursor-pointer"
                    >
                      <FlaticonIcon name={busy ? 'refresh' : 'camera'} spin={busy} size="md" />
                      <span>{busy ? 'Mengompres & watermark...' : 'Unggah Foto'}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <p className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">3 Foto Hasil Perbaikan / Aktivitas</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {RESULT_SLOT_LABELS.map((lbl, idx) => {
              const photo = resultPhotos[idx];
              const busy = uploadingSlot === `result-${idx}`;
              return (
                <div key={lbl} className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-2.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-[#475569] dark:text-slate-400">
                    <span className="truncate">{photo?.label || lbl}</span>
                    {photo && (
                      <button
                        type="button"
                        onClick={() => setResultPhotos((p) => p.map((x, i) => (i === idx ? null : x)))}
                        className="text-red-600 dark:text-red-400 cursor-pointer"
                      >
                        <FlaticonIcon name="trash" size="xs" />
                      </button>
                    )}
                  </div>
                  {photo ? (
                    <>
                      <img src={photo.url} alt={photo.label} className="w-full aspect-video object-cover rounded-lg bg-black" />
                      <input
                        type="text"
                        value={photo.label}
                        onChange={(e) =>
                          setResultPhotos((p) =>
                            p.map((x, i) => (i === idx && x ? { ...x, label: e.target.value } : x))
                          )
                        }
                        className="luxury-input w-full px-2 py-1 rounded-lg text-[11px]"
                      />
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => triggerPhotoUpload('result', idx, lbl)}
                      className="w-full aspect-video rounded-lg border border-dashed border-slate-300 dark:border-slate-600/80 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 flex flex-col items-center justify-center gap-1 text-[11px] text-[#475569] dark:text-slate-400 cursor-pointer"
                    >
                      <FlaticonIcon name={busy ? 'refresh' : 'camera'} spin={busy} size="md" />
                      <span>{busy ? 'Mengompres & watermark...' : 'Unggah Foto'}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* PERALATAN KERJA (10+10 BARIS AUTO-FILL) & SPAREPART AUTO-STOCK SYNC */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-amber-700 dark:text-amber-300">
              Peralatan Kerja (10 Baris · Auto-Fill Kembali)
            </h4>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">{toolsOut.length}/10</span>
          </div>
          <div className="flex gap-2">
            <SearchableSelect
              value={pickToolId}
              recentKey="alat_kerja"
              placeholder="-- Pilih Alat Kerja --"
              searchPlaceholder="Cari kode, nama alat, atau kategori..."
              onChange={(val) => setPickToolId(val)}
              options={[
                { value: '', label: '-- Pilih Alat Kerja --' },
                ...tools.filter((t) => t.is_active).map((t) => buildToolOption(t)),
              ]}
              className="luxury-input flex-1 px-3 py-2 rounded-xl text-xs"
            />
            <input
              type="number"
              min={1}
              value={pickToolQty}
              onChange={(e) => setPickToolQty(e.target.value)}
              className="luxury-input w-20 px-2 py-2 rounded-xl text-xs text-center tabular-nums"
            />
            <TactileButton variant="obsidian" onClick={handleAddTool} icon="plus" className="px-3 py-2 text-xs">
              Tambah
            </TactileButton>
          </div>

          {toolsOut.length > 0 && (
            <div className="space-y-1.5">
              {toolsOut.map((row, idx) => (
                <div
                  key={`${row.tool_id}-${idx}`}
                  className="bg-slate-100 dark:bg-[#1e293b] px-3 py-2 rounded-xl text-xs flex items-center justify-between gap-2"
                >
                  <span className="truncate text-[#0f172a] dark:text-[#f8fafc]">
                    <span className="font-mono text-amber-700 dark:text-amber-300 mr-1">{idx + 1}.</span>
                    {row.nama_alat}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] text-[#475569] dark:text-slate-400">Bawa: {row.qty}</span>
                    <span className="text-[11px] text-emerald-700 dark:text-emerald-300">Kembali:</span>
                    <input
                      type="number"
                      min={0}
                      max={row.qty}
                      value={toolsIn[idx]?.qty ?? row.qty}
                      onChange={(e) => {
                        const val = Math.max(0, Math.min(row.qty, Number(e.target.value) || 0));
                        setToolsIn((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, qty: val } : x))
                        );
                        markDirty();
                      }}
                      className="luxury-input w-14 px-1.5 py-1 rounded-lg text-xs text-center tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setToolsOut((p) => p.filter((_, i) => i !== idx));
                        setToolsIn((p) => p.filter((_, i) => i !== idx));
                      }}
                      className="text-red-600 dark:text-red-400 cursor-pointer"
                    >
                      <FlaticonIcon name="trash" size="xs" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-amber-700 dark:text-amber-300">Pemakaian Sparepart</h4>
            <StatusBadge tone="normal" dot label="Auto-Stock Sync" />
          </div>
          {(() => {
            const pickedSp = spareparts.find((s) => s.id === pickPartId) || null;
            const pickedOptions = pickedSp ? getSparepartUomOptions(pickedSp) : [];
            const activePickOpt = pickedSp
              ? resolveSparepartUomOption(pickedSp, pickPartUomId, pickPartSatuan)
              : null;
            const previewBaseQty =
              pickedSp && activePickOpt && Number(pickPartQty) > 0
                ? convertQtyToBase(Number(pickPartQty), activePickOpt.conversion_factor)
                : null;
            const stockGuard = evaluateSparepartStockGuard({
              part: pickedSp,
              qtyInput: pickPartQty,
              activeOption: activePickOpt,
              existingRows: partsUsed,
            });

            const selectedRoomObj = allRooms.find((r) => r.id === roomId) || null;
            const actCtx = {
              assetId: !isNonMachine ? assetId || null : null,
              assetCode: !isNonMachine ? selectedAsset?.asset_code || null : null,
              assetName: !isNonMachine ? selectedAsset?.asset_name || null : null,
              buildingId:
                selectedRoomObj?.parent_building_id || selectedAreaObj?.building_id || null,
              buildingName:
                selectedRoomObj?.master_buildings?.building_name ||
                selectedAreaObj?.gedung ||
                null,
              roomId: roomId || null,
              roomCode: selectedRoomObj?.room_code || null,
              roomName: selectedRoomObj?.room_name || null,
            };
            const hasContext = Boolean(actCtx.assetId || actCtx.roomId || actCtx.buildingName);
            const compatParts = hasContext
              ? spareparts.filter((sp) => isSparepartCompatibleWithContext(sp, actCtx))
              : [];
            const compatIdSet = new Set(compatParts.map((sp) => sp.id));
            const otherParts = spareparts.filter((sp) => !compatIdSet.has(sp.id));

            return (
              <>
                <div className="flex flex-wrap gap-2">
                  <SearchableSelect
                    value={pickPartId}
                    recentKey="sparepart"
                    placeholder="-- Pilih Sparepart --"
                    searchPlaceholder="Cari kode, nama, rak, atau SKU..."
                    onChange={(val) => {
                      const nextId = val;
                      setPickPartId(nextId);
                      const sp = spareparts.find((s) => s.id === nextId);
                      const firstOpt = sp ? getSparepartUomOptions(sp)[0] : null;
                      setPickPartSatuan(firstOpt?.kode_satuan || sp?.unit || '');
                      setPickPartUomId(firstOpt?.uom_id ?? sp?.base_uom_id ?? null);
                    }}
                    options={[
                      { value: '', label: '-- Pilih Sparepart --' },
                      ...(compatParts.length > 0
                        ? [
                            ...compatParts.map((sp) =>
                              buildSparepartOption(sp, {
                                groupOverride: `Kompatibel dengan ${
                                  selectedAsset?.asset_code ||
                                  selectedRoomObj?.room_name ||
                                  'Lokasi Ini'
                                } (${compatParts.length})`,
                                labelPrefix: '[Kompatibel]',
                              })
                            ),
                            ...otherParts.map((sp) => buildSparepartOption(sp)),
                          ]
                        : spareparts.map((sp) => buildSparepartOption(sp))),
                    ]}
                    className="luxury-input flex-1 min-w-[180px] px-3 py-2 rounded-xl text-xs"
                  />
                  <input
                    type="number"
                    min={0.01}
                    step="any"
                    value={pickPartQty}
                    onChange={(e) => setPickPartQty(e.target.value)}
                    className={`luxury-input w-20 px-2 py-2 rounded-xl text-xs text-center tabular-nums ${
                      stockGuard.warningMessage ? 'border-red-500/70 dark:border-red-500/60' : ''
                    }`}
                  />
                  <SearchableSelect
                    value={activePickOpt?.kode_satuan || pickPartSatuan}
                    disabled={!pickedSp || pickedOptions.length === 0}
                    onChange={(val) => {
                      const chosen = pickedOptions.find((o) => o.kode_satuan === val);
                      setPickPartSatuan(chosen?.kode_satuan || val);
                      setPickPartUomId(chosen?.uom_id || null);
                    }}
                    className="luxury-input w-24 px-2 py-2 rounded-xl text-xs disabled:opacity-50"
                  >
                    {pickedOptions.length === 0 ? (
                      <option value="">Satuan</option>
                    ) : (
                      pickedOptions.map((opt) => (
                        <option key={`${opt.level}-${opt.kode_satuan}`} value={opt.kode_satuan}>
                          {opt.label}
                        </option>
                      ))
                    )}
                  </SearchableSelect>
                  <TactileButton
                    variant="obsidian"
                    disabled={!stockGuard.canAdd}
                    onClick={() => {
                      if (!stockGuard.canAdd) return;
                      const q = Number(pickPartQty);
                      if (!pickPartId || !pickedSp || !Number.isFinite(q) || q <= 0) return;
                      const chosenSatuan = activePickOpt?.kode_satuan || pickedSp.unit || 'pcs';
                      const chosenUomId = activePickOpt?.uom_id || pickedSp.base_uom_id || null;
                      setPartsUsed((p) => [
                        ...p,
                        {
                          sparepart_id: pickPartId,
                          qty: q,
                          satuan: chosenSatuan,
                          uom_id: chosenUomId,
                        },
                      ]);
                      setPickPartId('');
                      setPickPartQty('1');
                      setPickPartSatuan('');
                      setPickPartUomId(null);
                      markDirty();
                    }}
                    icon="plus"
                    className="px-3 py-2 text-xs"
                  >
                    Tambah
                  </TactileButton>
                </div>
                {stockGuard.warningMessage && (
                  <p className="text-[11px] font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 border border-red-300 dark:border-red-500/40 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5 tabular-nums">
                    <FlaticonIcon name="triangle-warning" variant="sr" size="xs" className="shrink-0" />
                    <span>{stockGuard.warningMessage}</span>
                  </p>
                )}
                {pickedSp && !stockGuard.warningMessage && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#475569] dark:text-slate-400 tabular-nums">
                    <span>
                      Satuan: <strong className="text-[#0f172a] dark:text-[#f8fafc]">{activePickOpt?.kode_satuan || pickedSp.unit || 'pcs'}</strong>
                    </span>
                    <span>
                      Stok tersedia:{' '}
                      <strong className="text-emerald-700 dark:text-emerald-300">
                        {formatNumberId(stockGuard.remainingBase, 2)} {stockGuard.baseUnit}
                      </strong>
                    </span>
                    {activePickOpt && activePickOpt.conversion_factor !== 1 && previewBaseQty !== null && (
                      <span className="text-amber-700 dark:text-amber-300">
                        Potong stok: {formatNumberId(previewBaseQty, 2)} {pickedSp.unit}
                      </span>
                    )}
                  </div>
                )}
              </>
            );
          })()}
          {partsUsed.length > 0 && (
            <div className="space-y-1.5">
              {partsUsed.map((pu, idx) => {
                const sp = spareparts.find((s) => s.id === pu.sparepart_id);
                const opt = sp ? resolveSparepartUomOption(sp, pu.uom_id, pu.satuan) : null;
                const baseDeduct =
                  sp && opt ? convertQtyToBase(pu.qty, opt.conversion_factor) : null;
                return (
                  <div
                    key={`${pu.sparepart_id}-${pu.satuan}-${idx}`}
                    className="bg-slate-100 dark:bg-[#1e293b] px-3 py-2 rounded-xl text-xs flex items-center justify-between gap-2"
                  >
                    <span className="tabular-nums">
                      {sp?.part_code} · {sp?.part_name} ({formatNumberId(pu.qty, 2)}{' '}
                      {pu.satuan || sp?.unit}
                      {sp && opt && opt.conversion_factor !== 1 && baseDeduct !== null
                        ? ` → -${formatNumberId(baseDeduct, 2)} ${sp.unit}`
                        : ''}
                      )
                    </span>
                    <button
                      type="button"
                      onClick={() => setPartsUsed((p) => p.filter((_, i) => i !== idx))}
                      className="text-red-600 dark:text-red-400 cursor-pointer"
                    >
                      <FlaticonIcon name="trash" size="xs" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* STATUS TEMPORARY (2 SUB-OPSI) / FINAL */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3 shadow-[var(--shadow-luxury-card)]">
        <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Status Penyelesaian (FR.PMT.43-00)</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              setCompletionStatus('Final');
              setTempSubStatus('');
              markDirty();
            }}
            className={`p-3.5 rounded-xl border text-left cursor-pointer transition-colors ${
              completionStatus === 'Final'
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/45 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
            }`}
          >
            <p className="text-sm font-semibold">Final (Tuntas)</p>
            <p className="text-[11px] opacity-80 mt-0.5">
              Pekerjaan selesai tuntas &amp; menutup rantai Outstanding bila ada.
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setCompletionStatus('Temporary');
              if (!tempSubStatus) setTempSubStatus('Jalan dengan catatan');
              markDirty();
            }}
            className={`p-3.5 rounded-xl border text-left cursor-pointer transition-colors ${
              completionStatus === 'Temporary'
                ? 'bg-amber-500/14 border-amber-500/45 text-amber-800 dark:text-amber-300'
                : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
            }`}
          >
            <p className="text-sm font-semibold">Temporary (Otomatis ke Shift Berikutnya)</p>
            <p className="text-[11px] opacity-80 mt-0.5">
              Otomatis masuk Serah Terima Shift &amp; Outstanding Activity shift selanjutnya.
            </p>
          </button>
        </div>

        {completionStatus === 'Temporary' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            {(['Jalan dengan catatan', 'Not Done'] as const).map((sub) => (
              <button
                key={sub}
                type="button"
                onClick={() => {
                  setTempSubStatus(sub);
                  markDirty();
                }}
                className={`p-3 rounded-xl border text-left text-xs font-semibold cursor-pointer ${
                  tempSubStatus === sub
                    ? sub === 'Not Done'
                      ? 'mieruka-pill-kritis'
                      : 'mieruka-pill-waspada'
                    : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                }`}
              >
                {sub === 'Jalan dengan catatan'
                  ? 'Opsi A: Jalan dengan catatan (PDF: Temporary)'
                  : 'Opsi B: Not Done (PDF: Temporary + Not Done)'}
              </button>
            ))}
          </div>
        )}

        {validationError && (
          <p className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 border border-red-500/35 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
            <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
            {validationError}
          </p>
        )}

        <div className="flex justify-end pt-2">
          <TactileButton
            type="submit"
            variant="gold"
            disabled={submitActivity.isPending || uploadingSlot !== null}
            icon="disk"
            iconVariant="sr"
            className="px-6 py-2.5 text-xs"
          >
            {submitActivity.isPending ? 'Menyimpan Activity...' : 'Simpan Activity & Lanjut TTD'}
          </TactileButton>
        </div>
      </div>
    </form>
  );
};
