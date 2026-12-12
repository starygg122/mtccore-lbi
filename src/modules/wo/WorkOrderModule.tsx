import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { useQueryClient } from '@tanstack/react-query';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import {
  shiftNumberToCode,
  useShiftSessionStore,
} from '../../store/useShiftSessionStore';
import { ShiftTechnicianSelector } from '../../components/shift/ShiftTechnicianSelector';
import { verifyTechnicianSecurityBeforeSave } from '../../hooks/useSecurityGuard';
import { supabase } from '../../lib/supabase';
import { isAdminOrSuper, isOperationalRole } from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { useAssets, useSpareparts, useTechnicians } from '../../hooks/useCmmsQueries';
import { MachineIssueReport, useMachineIssueReports } from '../../hooks/useMasterDatabaseQueries';
import {
  PicMember,
  WoPriority,
  WoStatus,
  WorkOrderV4,
  useApproveOrRejectWo,
  useAssignIssueToWo,
  useClosingWo,
  useCompleteWo,
  useCreateWorkOrderV4,
  useToggleWoTimer,
  useWoSignatures,
  useWorkOrdersV4,
} from '../../hooks/useMaintenanceQueries';
import { SecondarySidebar, SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge, MierukaStatusTone } from '../../components/ui/StatusBadge';
import { ImageFileUploader } from '../../components/ui/ImageFileUploader';
import { SignatureCanvas } from '../../components/ui/SignatureCanvas';
import { AnnouncementsBanner } from '../../components/maintenance/AnnouncementsBanner';
import { FrPmt13PrintModal } from './FrPmt13PrintModal';
import { OutstandingWoView } from '../maintenance/OutstandingWoView';
import { useShiftRulesConfig } from '../../hooks/useShiftSecurityQueries';
import { useServerTime } from '../../hooks/useServerTime';
import {
  WORK_ORDER_OUTSTANDING_STATUSES,
  isItemVisibleInShift,
  resolveCurrentOperationalShift,
} from '../../utils/outstandingShiftHelpers';
import {
  convertQtyToBase,
  formatNumberId,
  formatStockWithConversions,
  getSparepartUomOptions,
  resolveSparepartUomOption,
} from '../../lib/uomUtils';
import { isSparepartCompatibleWithContext } from '../../lib/masterAutoNumber';

interface Props {
  parentTab: WorkspaceTab;
  initialSection?: WoSecView;
}

type WoSecView =
  | 'dashboard'
  | 'input'
  | 'outstanding'
  | 'execution'
  | 'approval'
  | 'closing'
  | 'history';

function woStatusTone(status: WoStatus): MierukaStatusTone {
  switch (status) {
    case 'Verified':
    case 'Done':
      return 'normal';
    case 'In Progress':
    case 'Open':
      return 'gold';
    case 'Approval':
    case 'Waiting Part':
    case 'Kurang TTD':
    case 'DRAFT':
      return 'waspada';
    case 'Cancelled':
      return 'kritis';
    default:
      return 'neutral';
  }
}

function priorityTone(priority: WoPriority): MierukaStatusTone {
  if (priority === 'Critical' || priority === 'High') return 'kritis';
  if (priority === 'Medium') return 'waspada';
  return 'normal';
}

export const WorkOrderModule: React.FC<Props> = ({ parentTab, initialSection }) => {
  const qc = useQueryClient();
  const { currentUser, setTabDirty, pendingWoSection, setPendingWoSection } = useTabStore();
  const sessionShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const sessionOpDate = useShiftSessionStore((s) => s.operationalDate);
  const allMasterTechnicians = useShiftSessionStore((s) => s.allMasterTechnicians);
  const pendingDraftToResume = useShiftSessionStore((s) => s.pendingDraftToResume);
  const setPendingDraftToResume = useShiftSessionStore((s) => s.setPendingDraftToResume);
  const registerDraftSaver = useShiftSessionStore((s) => s.registerDraftSaver);
  const unregisterDraftSaver = useShiftSessionStore((s) => s.unregisterDraftSaver);

  const canOperate = isOperationalRole(currentUser?.role);
  const canApprove = isAdminOrSuper(currentUser?.role);

  const { data: shiftRules = [] } = useShiftRulesConfig();
  const { wibTimeShort } = useServerTime(60_000);
  const activeShiftNo = resolveCurrentOperationalShift(
    shiftRules,
    wibTimeShort,
    sessionShiftCode,
    canApprove
  );

  const { data: workOrders = [], isLoading } = useWorkOrdersV4();
  const { data: issueReports = [] } = useMachineIssueReports();
  const { data: assets = [] } = useAssets();
  const { data: technicians = [] } = useTechnicians();
  const { data: spareparts = [] } = useSpareparts();

  const createWo = useCreateWorkOrderV4();
  const assignIssue = useAssignIssueToWo();
  const approveOrReject = useApproveOrRejectWo();
  const toggleTimer = useToggleWoTimer();
  const completeWo = useCompleteWo();
  const closingWo = useClosingWo();

  const [secView, setSecView] = useState<WoSecView>(() =>
    pendingWoSection?.view ||
    initialSection ||
    (parentTab.moduleKey === 'wo_new' ? 'input' : 'dashboard')
  );
  const woPerm = useModulePermission('wo_list', secView);
  const woInputPerm = woPerm.getSubPerm('input');
  const woExecPerm = woPerm.getSubPerm('execution');
  const woApprovalPerm = woPerm.getSubPerm('approval');
  const woClosingPerm = woPerm.getSubPerm('closing');
  const [lastWoSectionNonce, setLastWoSectionNonce] = useState<number>(
    () => pendingWoSection?.nonce || 0
  );
  const [secCollapsed, setSecCollapsed] = useState(false);

  if (pendingWoSection && pendingWoSection.nonce !== lastWoSectionNonce) {
    setLastWoSectionNonce(pendingWoSection.nonce);
    setSecView(pendingWoSection.view);
    setPendingWoSection(null);
  }

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | WoStatus>('all');

  // Input WO Baru state
  const [newAssetId, setNewAssetId] = useState('');
  const [newObjekNonMesin, setNewObjekNonMesin] = useState('');
  const [newDepartemen, setNewDepartemen] = useState('Produksi');
  const [newLokasiWo, setNewLokasiWo] = useState('Mesin LBI 1');
  const [newPriority, setNewPriority] = useState<WoPriority>('Medium');
  const [newProblem, setNewProblem] = useState('');
  const [newTargetSelesai, setNewTargetSelesai] = useState('');
  const [newFotoPath, setNewFotoPath] = useState('');
  const [newFotoUrl, setNewFotoUrl] = useState('');
  const [newTtdPath, setNewTtdPath] = useState('');
  const [newAssignTechId, setNewAssignTechId] = useState('');
  const [newPicTechIds, setNewPicTechIds] = useState<string[]>([]);
  const [inputDirty, setInputDirty] = useState(false);

  // Drawer states
  const [qrAssignTarget, setQrAssignTarget] = useState<MachineIssueReport | null>(null);
  const [qrAssignPicIds, setQrAssignPicIds] = useState<string[]>([]);
  const [qrAssignPriority, setQrAssignPriority] = useState<WoPriority>('High');
  const [qrAssignTtdPath, setQrAssignTtdPath] = useState('');

  const [approvalTarget, setApprovalTarget] = useState<WorkOrderV4 | null>(null);
  const [approvalPicIds, setApprovalPicIds] = useState<string[]>([]);
  const [approvalTtdPath, setApprovalTtdPath] = useState('');
  const [rejectReason, setRejectReason] = useState('');

  const [execTarget, setExecTarget] = useState<WorkOrderV4 | null>(null);
  const [execActionTaken, setExecActionTaken] = useState('');
  const [execPenyebab, setExecPenyebab] = useState('');
  const [execDetailPenyebab, setExecDetailPenyebab] = useState('');
  const [execRca, setExecRca] = useState('');
  const [execDowntime, setExecDowntime] = useState('');
  const [execBeforePath, setExecBeforePath] = useState('');
  const [execBeforeUrl, setExecBeforeUrl] = useState('');
  const [execAfterPath, setExecAfterPath] = useState('');
  const [execAfterUrl, setExecAfterUrl] = useState('');
  const [execParts, setExecParts] = useState<
    Array<{ sparepart_id: string; qty: number; satuan: string; uom_id: string | null }>
  >([]);
  const [pickPartId, setPickPartId] = useState('');
  const [pickPartQty, setPickPartQty] = useState('1');
  const [pickPartSatuan, setPickPartSatuan] = useState('');
  const [pickPartUomId, setPickPartUomId] = useState<string | null>(null);
  const [sigTek1, setSigTek1] = useState<{ name: string; path: string } | null>(null);
  const [sigTek2, setSigTek2] = useState<{ name: string; path: string } | null>(null);
  const [sigQc, setSigQc] = useState<{ mode: 'Signed' | 'N/A' | 'Pending'; name: string; path: string }>({
    mode: 'Pending',
    name: '',
    path: '',
  });
  const [sigUser, setSigUser] = useState<{ mode: 'Signed' | 'N/A' | 'Pending'; name: string; path: string }>({
    mode: 'Pending',
    name: '',
    path: '',
  });

  const [closingTarget, setClosingTarget] = useState<WorkOrderV4 | null>(null);
  const [closingTtdPath, setClosingTtdPath] = useState('');

  const [printWo, setPrintWo] = useState<WorkOrderV4 | null>(null);
  const { data: printSignatures = [] } = useWoSignatures(printWo?.wo_number);

  useEffect(() => {
    setTabDirty(parentTab.id, inputDirty);
  }, [inputDirty, parentTab.id, setTabDirty]);

  const newQrReports = useMemo(
    () => issueReports.filter((r) => r.status === 'Baru'),
    [issueReports]
  );

  const counts = useMemo(() => {
    const approval = workOrders.filter((w) => w.status === 'Approval').length;
    const execution = workOrders.filter((w) =>
      ['Open', 'In Progress', 'Waiting Part', 'Kurang TTD'].includes(w.status)
    ).length;
    const closing = workOrders.filter((w) => w.status === 'Done').length;
    const verified = workOrders.filter((w) => w.status === 'Verified').length;
    const outstanding = workOrders.filter(
      (w) =>
        WORK_ORDER_OUTSTANDING_STATUSES.has(w.status) &&
        isItemVisibleInShift(w.target_shift, activeShiftNo, canApprove)
    ).length;
    return { approval, execution, closing, verified, outstanding };
  }, [workOrders, activeShiftNo, canApprove]);

  const secItems: SecBarItem[] = woPerm.filterSecItems([
    {
      id: 'dashboard',
      label: 'Dashboard WO',
      icon: 'dashboard-panel',
      badge: newQrReports.length > 0 ? `${newQrReports.length} QR` : workOrders.length,
      badgeTone: newQrReports.length > 0 ? 'kritis' : 'gold',
    },
    {
      id: 'input',
      label: 'Input WO Baru',
      icon: 'plus',
      disabled: !canOperate || !woInputPerm.create,
    },
    {
      id: 'outstanding',
      label: 'Outstanding WO',
      icon: 'triangle-warning',
      badge: counts.outstanding,
      badgeTone: counts.outstanding > 0 ? 'waspada' : 'normal',
    },
    {
      id: 'execution',
      label: 'Eksekusi & TTD',
      icon: 'wrench-simple',
      badge: counts.execution,
      badgeTone: counts.execution > 0 ? 'gold' : 'neutral',
      disabled: !woExecPerm.edit && !woExecPerm.create && !canOperate,
    },
    {
      id: 'approval',
      label: 'Approval & Assign',
      icon: 'shield-check',
      badge: counts.approval,
      badgeTone: counts.approval > 0 ? 'waspada' : 'neutral',
      disabled: !canApprove || !woApprovalPerm.edit,
    },
    {
      id: 'closing',
      label: 'Closing SPV',
      icon: 'check-circle',
      badge: counts.closing,
      badgeTone: counts.closing > 0 ? 'normal' : 'neutral',
      disabled: !canApprove || !woClosingPerm.edit,
    },
    {
      id: 'history',
      label: 'History & FR.PMT.13',
      icon: 'document',
      badge: workOrders.length,
      badgeTone: 'neutral',
    },
  ]);

  useEffect(() => {
    if (secItems.length > 0 && !secItems.some((it) => it.id === secView)) {
      setSecView(secItems[0].id as WoSecView);
    }
  }, [secItems, secView]);

  const filteredHistory = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workOrders.filter((w) => {
      if (statusFilter !== 'all' && w.status !== statusFilter) return false;
      if (!q) return true;
      return (
        w.wo_number.toLowerCase().includes(q) ||
        (w.master_assets?.asset_code || '').toLowerCase().includes(q) ||
        (w.master_assets?.asset_name || '').toLowerCase().includes(q) ||
        w.objek_non_mesin.toLowerCase().includes(q) ||
        w.problem_description.toLowerCase().includes(q)
      );
    });
  }, [workOrders, statusFilter, search]);

  const openExecutionDrawer = (wo: WorkOrderV4) => {
    setExecTarget(wo);
    setExecActionTaken(wo.action_taken || '');
    setExecPenyebab(wo.penyebab || '');
    setExecDetailPenyebab(wo.detail_penyebab || '');
    setExecRca(wo.rca || '');
    setExecDowntime(wo.menit_kerja > 0 ? String(wo.menit_kerja) : '');
    setExecBeforePath(wo.foto_before_path || '');
    setExecBeforeUrl(wo.foto_before_url || '');
    setExecAfterPath(wo.foto_after_path || '');
    setExecAfterUrl(wo.foto_after_url || '');
    setExecParts([]);
    setSigTek1(null);
    setSigTek2(null);
    setSigQc({ mode: wo.qc_status, name: wo.qc_name || '', path: '' });
    setSigUser({ mode: wo.user_status, name: wo.user_name || '', path: '' });
  };

  const handleCreateWo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate) return;
    if (!newAssetId && !newObjekNonMesin.trim()) {
      alert('Pilih aset mesin atau isi objek non-mesin.');
      return;
    }
    if (!(await verifyTechnicianSecurityBeforeSave())) {
      return;
    }
    const selectedAsset = assets.find((a) => a.id === newAssetId);
    const assignedTech = technicians.find((t) => t.id === newAssignTechId);
    const shiftPicMembers: PicMember[] = newPicTechIds
      .map((tid) => {
        const m = allMasterTechnicians.find((x) => x.id === tid);
        return m ? { id: m.user_id || m.id, nama: m.nama } : null;
      })
      .filter((x): x is PicMember => x !== null);
    const firstValidUserTechId =
      newPicTechIds
        .map((tid) => allMasterTechnicians.find((x) => x.id === tid)?.user_id || null)
        .find((uid): uid is string => Boolean(uid)) || null;

    const effAssignedId = canApprove
      ? newAssignTechId || firstValidUserTechId
      : null;
    const effMultiPic =
      canApprove && assignedTech
        ? [{ id: assignedTech.id, nama: assignedTech.full_name }]
        : shiftPicMembers;

    try {
      const res = await createWo.mutateAsync({
        asset_id: newAssetId || null,
        objek_non_mesin: newObjekNonMesin,
        departemen: newDepartemen,
        lokasi_wo: selectedAsset?.lokasi || newLokasiWo,
        priority: newPriority,
        problem_description: newProblem,
        target_selesai: newTargetSelesai || null,
        sumber: 'Manual',
        foto_before_path: newFotoPath,
        foto_before_url: newFotoUrl,
        ttd_pemohon_path: newTtdPath,
        assigned_technician_id: effAssignedId,
        multi_pic: effMultiPic,
      });

      if (res?.id) {
        await supabase.rpc('rpc_attach_shift_pic_metadata', {
          p_table_name: 'work_orders',
          p_record_id: res.id,
          p_operational_date: sessionOpDate || new Date().toISOString().slice(0, 10),
          p_shift_code: sessionShiftCode || shiftNumberToCode(1),
          p_pic_technician_ids: newPicTechIds,
        });
        qc.invalidateQueries({ queryKey: ['shift_drafts_banner'] });
      }

      setNewAssetId('');
      setNewObjekNonMesin('');
      setNewProblem('');
      setNewTargetSelesai('');
      setNewFotoPath('');
      setNewFotoUrl('');
      setNewTtdPath('');
      setNewAssignTechId('');
      setNewPicTechIds([]);
      setInputDirty(false);
      alert(`Work Order ${res.wo_number} berhasil dibuat (${res.status}).`);
      setSecView(res.status === 'Open' ? 'execution' : 'dashboard');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal membuat Work Order.');
    }
  };

  const saveWoDraftOnCutoff = useCallback(async () => {
    if (!canOperate || !inputDirty) return;
    if (!newProblem.trim() && !newObjekNonMesin.trim() && !newAssetId && newPicTechIds.length === 0) {
      return;
    }
    const effOpDate = sessionOpDate || new Date().toISOString().slice(0, 10);
    const effShiftCode = sessionShiftCode || shiftNumberToCode(1);
    await supabase.rpc('rpc_save_operational_draft', {
      p_modul: 'work_orders',
      p_operational_date: effOpDate,
      p_shift_code: effShiftCode,
      p_title: newProblem.trim() || newObjekNonMesin.trim() || 'Draft WO Auto-Cutoff',
      p_pic_technician_ids: newPicTechIds,
      p_draft_payload: {
        newAssetId,
        newObjekNonMesin,
        newDepartemen,
        newLokasiWo,
        newPriority,
        newProblem,
        newTargetSelesai,
        newPicTechIds,
      },
    });
    qc.invalidateQueries({ queryKey: ['work_orders'] });
    qc.invalidateQueries({ queryKey: ['shift_drafts_banner'] });
  }, [
    canOperate,
    inputDirty,
    newAssetId,
    newDepartemen,
    newLokasiWo,
    newObjekNonMesin,
    newPicTechIds,
    newPriority,
    newProblem,
    newTargetSelesai,
    qc,
    sessionOpDate,
    sessionShiftCode,
  ]);

  useEffect(() => {
    registerDraftSaver('wo-input', saveWoDraftOnCutoff);
    return () => unregisterDraftSaver('wo-input');
  }, [registerDraftSaver, saveWoDraftOnCutoff, unregisterDraftSaver]);

  useEffect(() => {
    if (pendingDraftToResume && pendingDraftToResume.module === 'wo') {
      const dp = pendingDraftToResume.draft_payload as Record<string, unknown>;
      if (typeof dp.newAssetId === 'string') setNewAssetId(dp.newAssetId);
      if (typeof dp.newObjekNonMesin === 'string') setNewObjekNonMesin(dp.newObjekNonMesin);
      if (typeof dp.newDepartemen === 'string') setNewDepartemen(dp.newDepartemen);
      if (typeof dp.newLokasiWo === 'string') setNewLokasiWo(dp.newLokasiWo);
      if (typeof dp.newPriority === 'string') setNewPriority(dp.newPriority as WoPriority);
      if (typeof dp.newProblem === 'string') setNewProblem(dp.newProblem);
      if (typeof dp.newTargetSelesai === 'string') setNewTargetSelesai(dp.newTargetSelesai);
      if (Array.isArray(dp.newPicTechIds)) setNewPicTechIds(dp.newPicTechIds as string[]);
      setSecView('input');
      setInputDirty(true);
      setPendingDraftToResume(null);
    }
  }, [pendingDraftToResume, setPendingDraftToResume]);

  const handleConfirmQrAssign = async () => {
    if (!qrAssignTarget || qrAssignPicIds.length === 0) {
      alert('Pilih minimal 1 teknisi pelaksana.');
      return;
    }
    const multiPic: PicMember[] = qrAssignPicIds
      .map((id) => {
        const t = technicians.find((x) => x.id === id);
        return t ? { id: t.id, nama: t.full_name } : null;
      })
      .filter((x): x is PicMember => x !== null);

    try {
      const res = await assignIssue.mutateAsync({
        report_id: qrAssignTarget.id,
        assigned_technician_id: multiPic[0].id,
        multi_pic: multiPic,
        priority: qrAssignPriority,
        ttd_admin_path: qrAssignTtdPath,
      });
      setQrAssignTarget(null);
      setQrAssignPicIds([]);
      setQrAssignTtdPath('');
      alert(
        `Tim dikerahkan! ${res.wo_number} & Activity Log #${res.no_log} otomatis dibuat.`
      );
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal mengerahkan tim.');
    }
  };

  const handleApproveWo = async (action: 'approve' | 'reject') => {
    if (!approvalTarget) return;
    if (action === 'approve' && (approvalPicIds.length === 0 || !approvalTtdPath)) {
      alert('Pilih minimal 1 teknisi dan goreskan TTD Admin.');
      return;
    }
    const multiPic: PicMember[] = approvalPicIds
      .map((id) => {
        const t = technicians.find((x) => x.id === id);
        return t ? { id: t.id, nama: t.full_name } : null;
      })
      .filter((x): x is PicMember => x !== null);

    try {
      await approveOrReject.mutateAsync({
        wo_id: approvalTarget.id,
        action,
        assigned_technician_id: multiPic[0]?.id || null,
        multi_pic: multiPic,
        ttd_admin_path: approvalTtdPath,
        rejected_reason: rejectReason,
      });
      setApprovalTarget(null);
      setApprovalPicIds([]);
      setApprovalTtdPath('');
      setRejectReason('');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal memproses approval WO.');
    }
  };

  const handleCompleteSubmit = async () => {
    if (!execTarget) return;
    if (execTarget.status !== 'Kurang TTD' && !sigTek1?.path) {
      alert('Tanda tangan Teknisi 1 wajib disimpan sebelum menyelesaikan WO.');
      return;
    }
    const signatures: Array<{ jenis: string; signer_name: string; storage_path: string }> = [];
    if (sigTek1?.path) {
      signatures.push({ jenis: 'Teknisi1', signer_name: sigTek1.name, storage_path: sigTek1.path });
    }
    if (sigTek2?.path) {
      signatures.push({ jenis: 'Teknisi2', signer_name: sigTek2.name, storage_path: sigTek2.path });
    }
    if (sigQc.mode === 'Signed' && sigQc.path) {
      signatures.push({ jenis: 'QC', signer_name: sigQc.name || 'QC', storage_path: sigQc.path });
    }
    if (sigUser.mode === 'Signed' && sigUser.path) {
      signatures.push({
        jenis: 'User',
        signer_name: sigUser.name || 'User',
        storage_path: sigUser.path,
      });
    }

    try {
      const res = await completeWo.mutateAsync({
        wo_id: execTarget.id,
        action_taken: execActionTaken,
        penyebab: execPenyebab,
        detail_penyebab: execDetailPenyebab,
        rca: execRca,
        downtime_override: execDowntime.trim() ? Number(execDowntime) : null,
        foto_before_path: execBeforePath,
        foto_before_url: execBeforeUrl,
        foto_after_path: execAfterPath,
        foto_after_url: execAfterUrl,
        parts: execParts,
        signatures,
        qc_status: sigQc.mode,
        qc_name: sigQc.name,
        user_status: sigUser.mode,
        user_name: sigUser.name,
      });
      setExecTarget(null);
      alert(`WO ${res.wo_number} tersimpan dengan status "${res.status}".`);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal menyelesaikan WO.');
    }
  };

  const handleExportExcel = () => {
    const rows = filteredHistory.map((w) => ({
      'No WO': w.wo_number,
      Status: w.status,
      Prioritas: w.priority,
      Mesin: w.master_assets ? `${w.master_assets.asset_code} - ${w.master_assets.asset_name}` : w.objek_non_mesin,
      Lokasi: w.lokasi_wo || w.master_assets?.lokasi || '-',
      Keluhan: w.problem_description,
      Tindakan: w.action_taken,
      Teknisi: w.multi_pic.map((p) => p.nama).join(', ') || w.technician?.full_name || '-',
      'Menit Kerja': w.menit_kerja,
      'Menit Tunggu': w.menit_tunggu,
      Tanggal: new Date(w.created_at).toLocaleString('id-ID'),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'WorkOrders');
    XLSX.writeFile(wb, `MTCCore_WO_History_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const historyColumns: VirtualColumn<WorkOrderV4>[] = [
    {
      key: 'wo_number',
      header: 'No. WO',
      width: '125px',
      render: (w) => (
        <div>
          <span className="font-mono font-semibold text-[#E8C670]">{w.wo_number}</span>
          <span className="block text-[10px] text-[#71717A]">{w.sumber || 'Manual'}</span>
        </div>
      ),
    },
    {
      key: 'asset',
      header: 'Mesin / Objek',
      render: (w) => (
        <div>
          <p className="font-semibold text-[#F8FAFC]">
            {w.master_assets
              ? `${w.master_assets.asset_code} — ${w.master_assets.asset_name}`
              : w.objek_non_mesin || '-'}
          </p>
          <p className="text-[11px] text-[#A1A1AA] truncate max-w-md">{w.problem_description}</p>
        </div>
      ),
    },
    {
      key: 'pic',
      header: 'Teknisi',
      width: '150px',
      render: (w) => (
        <span className="text-[#E4E4E7]">
          {w.multi_pic.length > 0
            ? w.multi_pic.map((p) => p.nama).join(', ')
            : w.technician?.full_name || '-'}
        </span>
      ),
    },
    {
      key: 'durasi',
      header: 'Kerja / Tunggu',
      width: '120px',
      align: 'center',
      render: (w) => (
        <span className="font-mono text-[11px] tabular-nums text-[#E8C670]">
          {w.menit_kerja}m / {w.menit_tunggu}m
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '155px',
      render: (w) => (
        <div className="space-y-1">
          <StatusBadge
            tone={woStatusTone(w.status)}
            dot
            label={w.status === 'DRAFT' ? 'DRAFT (Belum Lengkap)' : w.status}
          />
          {!canApprove && w.status === 'DRAFT' && w.shift_code && w.shift_code !== sessionShiftCode && (
            <span className="block text-[10px] text-[#94a3b8]">Read-Only (Shift Lain)</span>
          )}
        </div>
      ),
    },
    {
      key: 'aksi',
      header: 'Aksi',
      width: '120px',
      align: 'right',
      render: (w) => (
        <TactileButton
          variant="secondary"
          onClick={(e) => {
            e.stopPropagation();
            setPrintWo(w);
          }}
          icon="print"
          className="px-2.5 py-1 text-[11px]"
        >
          FR.PMT.13
        </TactileButton>
      ),
    },
  ];

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4">
      <AnnouncementsBanner />

      <div className="flex flex-col lg:flex-row gap-4 items-start">
        <SecondarySidebar
          title="Work Order v4"
          subtitle="8-Stage Lifecycle"
          items={secItems}
          activeItemId={secView}
          onSelect={(id) => setSecView(id as WoSecView)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((c) => !c)}
        />

        <div className="flex-1 min-w-0 w-full space-y-4 @container">
          {/* OUTSTANDING WO */}
          {secView === 'outstanding' && (
            <OutstandingWoView
              embedded
              onProcessWoInTab={() => setSecView('execution')}
            />
          )}

          {/* 1. DASHBOARD WO + LAPORAN QR MASUK */}
          {secView === 'dashboard' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 @xl:grid-cols-4 gap-3">
                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)]">
                  <p className="text-[11px] text-[#A1A1AA]">Menunggu Approval</p>
                  <p className="text-2xl font-semibold text-[#FCD34D] tabular-nums mt-1">
                    {counts.approval}
                  </p>
                </div>
                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)]">
                  <p className="text-[11px] text-[#A1A1AA]">Sedang Dikerjakan</p>
                  <p className="text-2xl font-semibold text-[#E8C670] tabular-nums mt-1">
                    {counts.execution}
                  </p>
                </div>
                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)]">
                  <p className="text-[11px] text-[#A1A1AA]">Siap Closing SPV</p>
                  <p className="text-2xl font-semibold text-[#6EE7B7] tabular-nums mt-1">
                    {counts.closing}
                  </p>
                </div>
                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)]">
                  <p className="text-[11px] text-[#A1A1AA]">Verified / Closed</p>
                  <p className="text-2xl font-semibold text-[#F8FAFC] tabular-nums mt-1">
                    {counts.verified}
                  </p>
                </div>
              </div>

              {/* Laporan Masalah QR Masuk */}
              <div className="bg-[#0E1117] rounded-2xl border border-[#D4AF37]/25 p-4 space-y-3 shadow-[var(--shadow-luxury-card)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                      <FlaticonIcon name="qrcode" variant="sr" size="sm" className="text-[#E8C670]" />
                      Laporan Masalah QR Masuk
                    </h3>
                    <p className="text-xs text-[#A1A1AA]">
                      Laporan dari scan QR mesin di lantai pabrik siap dikerahkan menjadi Work Order + Activity Log.
                    </p>
                  </div>
                  <StatusBadge
                    tone={newQrReports.length > 0 ? 'kritis' : 'normal'}
                    dot
                    label={`${newQrReports.length} Laporan Baru`}
                  />
                </div>

                {newQrReports.length === 0 ? (
                  <p className="text-xs text-[#71717A] py-3">
                    Tidak ada laporan masalah QR baru yang menunggu pengerahan tim.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 @2xl:grid-cols-2 gap-3">
                    {newQrReports.map((rep) => (
                      <div
                        key={rep.id}
                        className="bg-[#141821] rounded-xl border border-white/[0.08] p-3.5 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-[#E8C670]">
                            {rep.report_code} · {rep.id_mesin}
                          </span>
                          <StatusBadge
                            tone={rep.status_mesin === 'Beroperasi dengan Kendala' ? 'waspada' : 'kritis'}
                            dot
                            label={rep.status_mesin}
                          />
                        </div>
                        <p className="text-xs font-semibold text-[#F8FAFC]">{rep.nama_mesin}</p>
                        <p className="text-xs text-[#A1A1AA] line-clamp-2">{rep.deskripsi}</p>
                        <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] text-[11px] text-[#71717A]">
                          <span>
                            Pelapor: <strong className="text-[#E4E4E7]">{rep.nama_pelapor}</strong> ({rep.departemen})
                          </span>
                          <ShiftTechnicianSelector
                mode="multi"
                label="Teknisi Pelaksana WO (Tim Shift Aktif)"
                value={newPicTechIds}
                onChange={(ids) => {
                  setNewPicTechIds(ids);
                  setInputDirty(true);
                }}
              />

              {canApprove && woApprovalPerm.edit && (
                            <TactileButton
                              variant="gold"
                              onClick={() => {
                                setQrAssignTarget(rep);
                                setQrAssignPicIds([]);
                                setQrAssignPriority(
                                  rep.status_mesin === 'Berhenti' || rep.status_mesin === 'Rusak'
                                    ? 'Critical'
                                    : 'High'
                                );
                                setQrAssignTtdPath('');
                              }}
                              icon="wrench-simple"
                              iconVariant="sr"
                              className="px-3 py-1.5 text-xs"
                            >
                              Kerahkan Tim &amp; Buat WO
                            </TactileButton>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. INPUT WO BARU */}
          {secView === 'input' && woInputPerm.view && woInputPerm.create && (
            <form
              onSubmit={handleCreateWo}
              className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-4 shadow-[var(--shadow-luxury-card)]"
            >
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                <div>
                  <h3 className="text-base font-semibold text-[#F8FAFC]">Buat Work Order Baru</h3>
                  <p className="text-xs text-[#A1A1AA]">
                    Laporan masuk berstatus Approval hingga Admin MTC menetapkan tim teknisi.
                  </p>
                </div>
                <StatusBadge tone="gold" label="WO v4" />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                    Mesin / Aset (Opsional jika Non-Mesin)
                  </label>
                  <select
                    value={newAssetId}
                    onChange={(e) => {
                      setNewAssetId(e.target.value);
                      setInputDirty(true);
                    }}
                    className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
                  >
                    <option value="">-- Pilih Mesin --</option>
                    {assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        [{a.lokasi || a.facility}] {a.asset_code} — {a.asset_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                    Objek Non-Mesin (Jika bukan mesin terdaftar)
                  </label>
                  <input
                    type="text"
                    value={newObjekNonMesin}
                    onChange={(e) => {
                      setNewObjekNonMesin(e.target.value);
                      setInputDirty(true);
                    }}
                    placeholder="Contoh: Pintu Cold Storage / Lampu Area Packing"
                    className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Departemen</label>
                  <select
                    value={newDepartemen}
                    onChange={(e) => {
                      setNewDepartemen(e.target.value);
                      setInputDirty(true);
                    }}
                    className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
                  >
                    <option value="Produksi">Produksi</option>
                    <option value="Warehouse">Warehouse</option>
                    <option value="QC">QC</option>
                    <option value="Maintenance">Maintenance</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Prioritas</label>
                    <select
                      value={newPriority}
                      onChange={(e) => {
                        setNewPriority(e.target.value as WoPriority);
                        setInputDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
                    >
                      <option value="Low">Low</option>
                      <option value="Medium">Medium</option>
                      <option value="High">High</option>
                      <option value="Critical">Critical</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Target Selesai</label>
                    <input
                      type="date"
                      value={newTargetSelesai}
                      onChange={(e) => {
                        setNewTargetSelesai(e.target.value);
                        setInputDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
                    />
                  </div>
                </div>
              </div>

              {!newAssetId && (
                <div>
                  <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Lokasi WO</label>
                  <select
                    value={newLokasiWo}
                    onChange={(e) => {
                      setNewLokasiWo(e.target.value);
                      setInputDirty(true);
                    }}
                    className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
                  >
                    <option value="Mesin LBI 1">Mesin LBI 1</option>
                    <option value="Mesin LBI 2">Mesin LBI 2</option>
                    <option value="Fac & Utl LBI 1">Fac &amp; Utl LBI 1</option>
                    <option value="Fac & Utl LBI 2">Fac &amp; Utl LBI 2</option>
                  </select>
                </div>
              )}

              <div>
                <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                  Deskripsi Kerusakan / Keluhan *
                </label>
                <textarea
                  required
                  rows={3}
                  value={newProblem}
                  onChange={(e) => {
                    setNewProblem(e.target.value);
                    setInputDirty(true);
                  }}
                  placeholder="Jelaskan gejala kerusakan, bunyi abnormal, error panel, atau kebocoran..."
                  className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
                />
              </div>

              <ShiftTechnicianSelector
                mode="multi"
                label="Teknisi Pelaksana WO (Tim Shift Aktif)"
                value={newPicTechIds}
                onChange={(ids) => {
                  setNewPicTechIds(ids);
                  setInputDirty(true);
                }}
              />

              {canApprove && (
                <div>
                  <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                    Langsung Tugaskan Teknisi (Opsional, Super Admin dikecualikan)
                  </label>
                  <select
                    value={newAssignTechId}
                    onChange={(e) => {
                      setNewAssignTechId(e.target.value);
                      setInputDirty(true);
                    }}
                    className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
                  >
                    <option value="">-- Masuk Antrean Approval --</option>
                    {technicians.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name} ({t.department})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-[#141821] rounded-2xl border border-white/[0.08] p-4 space-y-2">
                  <p className="text-xs font-semibold text-[#F8FAFC]">Foto Kondisi Sebelum (Before)</p>
                  <ImageFileUploader
                    label="Unggah Foto Before"
                    filePrefix="wo_before"
                    currentUrl={newFotoUrl}
                    onUploaded={(r) => {
                      setNewFotoPath(r.storagePath);
                      setNewFotoUrl(r.publicUrl);
                      setInputDirty(true);
                    }}
                    onClear={() => {
                      setNewFotoPath('');
                      setNewFotoUrl('');
                    }}
                  />
                </div>

                <SignatureCanvas
                  label="Tanda Tangan Pemohon (Opsional)"
                  signerName={currentUser?.full_name}
                  filePrefix="wo_pemohon"
                  onSave={(r) => {
                    setNewTtdPath(r.storagePath);
                    setInputDirty(true);
                  }}
                  onClear={() => setNewTtdPath('')}
                />
              </div>

              <div className="flex justify-end pt-2">
                <TactileButton
                  type="submit"
                  variant="gold"
                  disabled={createWo.isPending}
                  icon="disk"
                  iconVariant="sr"
                  className="px-5 py-2.5 text-xs"
                >
                  {createWo.isPending ? 'Menyimpan WO...' : 'Kirim Work Order'}
                </TactileButton>
              </div>
            </form>
          )}

          {/* 3. APPROVAL & ASSIGN TEKNISI */}
          {secView === 'approval' && canApprove && (
            <div className="space-y-3">
              {workOrders
                .filter((w) => w.status === 'Approval')
                .map((wo) => (
                  <div
                    key={wo.id}
                    className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-semibold text-[#E8C670]">
                          {wo.wo_number}
                        </span>
                        <StatusBadge tone={priorityTone(wo.priority)} label={wo.priority} />
                        <span className="text-[11px] text-[#71717A]">{wo.lokasi_wo}</span>
                      </div>
                      <p className="text-xs font-semibold text-[#F8FAFC]">
                        {wo.master_assets
                          ? `${wo.master_assets.asset_code} — ${wo.master_assets.asset_name}`
                          : wo.objek_non_mesin}
                      </p>
                      <p className="text-xs text-[#A1A1AA]">{wo.problem_description}</p>
                    </div>

                    <TactileButton
                      variant="gold"
                      onClick={() => {
                        setApprovalTarget(wo);
                        setApprovalPicIds([]);
                        setApprovalTtdPath('');
                        setRejectReason('');
                      }}
                      icon="shield-check"
                      iconVariant="sr"
                      className="px-4 py-2 text-xs"
                    >
                      Tinjau &amp; Assign
                    </TactileButton>
                  </div>
                ))}
              {counts.approval === 0 && (
                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-8 text-center text-xs text-[#71717A]">
                  Tidak ada Work Order yang menunggu persetujuan.
                </div>
              )}
            </div>
          )}

          {/* 4. EKSEKUSI & PENYELESAIAN WO */}
          {secView === 'execution' && (
            <div className="space-y-3">
              {workOrders
                .filter((w) => ['Open', 'In Progress', 'Waiting Part', 'Kurang TTD'].includes(w.status))
                .map((wo) => (
                  <div
                    key={wo.id}
                    className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3 shadow-[var(--shadow-luxury-card)]"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-semibold text-[#E8C670]">
                          {wo.wo_number}
                        </span>
                        <StatusBadge tone={woStatusTone(wo.status)} dot label={wo.status} />
                        <StatusBadge tone={priorityTone(wo.priority)} label={wo.priority} />
                        <span className="text-[11px] font-mono text-[#A1A1AA] tabular-nums">
                          Kerja {wo.menit_kerja}m · Tunggu {wo.menit_tunggu}m
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-[#F8FAFC]">
                        {wo.master_assets
                          ? `${wo.master_assets.asset_code} — ${wo.master_assets.asset_name}`
                          : wo.objek_non_mesin}
                      </p>
                      <p className="text-xs text-[#A1A1AA]">{wo.problem_description}</p>
                      <p className="text-[11px] text-[#71717A]">
                        PIC:{' '}
                        {wo.multi_pic.length > 0
                          ? wo.multi_pic.map((p) => p.nama).join(', ')
                          : wo.technician?.full_name || 'Belum assign'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {wo.status !== 'Kurang TTD' && wo.status !== 'In Progress' && (
                        <TactileButton
                          variant="emerald"
                          disabled={toggleTimer.isPending}
                          onClick={() =>
                            toggleTimer.mutate({ wo_id: wo.id, target_status: 'In Progress' })
                          }
                          icon="play"
                          iconVariant="sr"
                          className="px-3 py-1.5 text-xs"
                        >
                          Mulai Kerja
                        </TactileButton>
                      )}
                      {wo.status === 'In Progress' && (
                        <TactileButton
                          variant="obsidian"
                          disabled={toggleTimer.isPending}
                          onClick={() =>
                            toggleTimer.mutate({ wo_id: wo.id, target_status: 'Waiting Part' })
                          }
                          icon="pause"
                          iconVariant="sr"
                          className="px-3 py-1.5 text-xs"
                        >
                          Tunggu Part
                        </TactileButton>
                      )}
                      <TactileButton
                        variant="gold"
                        onClick={() => openExecutionDrawer(wo)}
                        icon="check-circle"
                        iconVariant="sr"
                        className="px-3.5 py-1.5 text-xs"
                      >
                        {wo.status === 'Kurang TTD' ? 'Lengkapi TTD' : 'Selesaikan WO'}
                      </TactileButton>
                    </div>
                  </div>
                ))}
              {counts.execution === 0 && (
                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-8 text-center text-xs text-[#71717A]">
                  Semua Work Order aktif sudah selesai dikerjakan.
                </div>
              )}
            </div>
          )}

          {/* 5. CLOSING SPV */}
          {secView === 'closing' && canApprove && (
            <div className="space-y-3">
              {workOrders
                .filter((w) => w.status === 'Done')
                .map((wo) => (
                  <div
                    key={wo.id}
                    className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[#E8C670]">
                          {wo.wo_number}
                        </span>
                        <StatusBadge tone="normal" dot label="Done — Siap Verified" />
                      </div>
                      <p className="text-xs font-semibold text-[#F8FAFC]">
                        {wo.master_assets
                          ? `${wo.master_assets.asset_code} — ${wo.master_assets.asset_name}`
                          : wo.objek_non_mesin}
                      </p>
                      <p className="text-xs text-[#A1A1AA]">Tindakan: {wo.action_taken}</p>
                    </div>

                    <div className="flex items-center gap-2">
                      <TactileButton
                        variant="secondary"
                        onClick={() => setPrintWo(wo)}
                        icon="print"
                        className="px-3 py-1.5 text-xs"
                      >
                        FR.PMT.13
                      </TactileButton>
                      <TactileButton
                        variant="gold"
                        onClick={() => {
                          setClosingTarget(wo);
                          setClosingTtdPath('');
                        }}
                        icon="shield-check"
                        iconVariant="sr"
                        className="px-3.5 py-1.5 text-xs"
                      >
                        Closing &amp; TTD SPV
                      </TactileButton>
                    </div>
                  </div>
                ))}
              {counts.closing === 0 && (
                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-8 text-center text-xs text-[#71717A]">
                  Belum ada WO berstatus Done yang menunggu verifikasi SPV.
                </div>
              )}
            </div>
          )}

          {/* 6. HISTORY & CETAK FR.PMT.13 */}
          {secView === 'history' && (
            <div className="space-y-3">
              <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                  <div className="relative w-full sm:w-72">
                    <FlaticonIcon name="search" size="sm" className="text-[#71717A] absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Cari No WO, kode mesin, atau keluhan"
                      className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as 'all' | WoStatus)}
                    className="luxury-input px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="all">Semua Status ({workOrders.length})</option>
                    <option value="Approval">Approval</option>
                    <option value="Open">Open</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Waiting Part">Waiting Part</option>
                    <option value="Kurang TTD">Kurang TTD</option>
                    <option value="Done">Done</option>
                    <option value="Verified">Verified</option>
                    <option value="Cancelled">Cancelled</option>
                    <option value="DRAFT">DRAFT (Belum Lengkap)</option>
                  </select>
                </div>

                <TactileButton
                  variant="obsidian"
                  onClick={handleExportExcel}
                  icon="file-excel"
                  iconVariant="sr"
                  className="px-3.5 py-2 text-xs"
                >
                  Ekspor Excel
                </TactileButton>
              </div>

              <VirtualTable
                data={filteredHistory}
                columns={historyColumns}
                getRowKey={(w) => w.id}
                isLoading={isLoading}
                emptyIcon="wrench-simple"
                emptyTitle="Belum ada riwayat Work Order"
                onRowClick={(w) => setPrintWo(w)}
              />
            </div>
          )}
        </div>
      </div>

      {/* Modal: Kerahkan Tim dari Laporan QR */}
      <DraggableModal
        open={Boolean(qrAssignTarget)}
        onClose={() => setQrAssignTarget(null)}
        title={qrAssignTarget ? `Kerahkan Tim · ${qrAssignTarget.report_code}` : ''}
        icon="qrcode"
        size="md"
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setQrAssignTarget(null)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={assignIssue.isPending}
              onClick={handleConfirmQrAssign}
              icon="check"
              iconVariant="sr"
              className="px-5 py-2 text-xs"
            >
              {assignIssue.isPending ? 'Memproses...' : 'Buat WO & Activity Log'}
            </TactileButton>
          </>
        }
      >
        {qrAssignTarget && (
          <div className="space-y-4">
            <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 text-xs space-y-1.5">
              <p className="text-[#A1A1AA]">
                Pelapor: <strong className="text-[#F8FAFC]">{qrAssignTarget.nama_pelapor}</strong> ({qrAssignTarget.departemen})
              </p>
              <p className="text-[#F8FAFC]">{qrAssignTarget.deskripsi}</p>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Prioritas WO</label>
              <select
                value={qrAssignPriority}
                onChange={(e) => setQrAssignPriority(e.target.value as WoPriority)}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="Medium">Medium</option>
                <option value="High">High</option>
                <option value="Critical">Critical</option>
              </select>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1.5">
                Pilih Teknisi Pelaksana (1–3 orang, Super Admin dikecualikan)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1 lenis-scroller">
                {technicians.map((t) => {
                  const checked = qrAssignPicIds.includes(t.id);
                  return (
                    <label
                      key={t.id}
                      className={`p-2.5 rounded-xl border text-xs flex items-center gap-2 cursor-pointer ${
                        checked
                          ? 'bg-[#141821] border-[#D4AF37]/45 text-[#F3DC99]'
                          : 'bg-[#0E1117] border-white/[0.08] text-[#A1A1AA]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked && qrAssignPicIds.length < 3) {
                            setQrAssignPicIds((prev) => [...prev, t.id]);
                          } else if (!e.target.checked) {
                            setQrAssignPicIds((prev) => prev.filter((x) => x !== t.id));
                          }
                        }}
                      />
                      <span className="truncate">{t.full_name}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <SignatureCanvas
              label="Tanda Tangan Admin MTC"
              signerName={currentUser?.full_name}
              filePrefix="wo_admin_qr"
              onSave={(r) => setQrAssignTtdPath(r.storagePath)}
              onClear={() => setQrAssignTtdPath('')}
            />
          </div>
        )}
      </DraggableModal>

      {/* Modal: Approval & Assign WO */}
      <DraggableModal
        open={Boolean(approvalTarget)}
        onClose={() => setApprovalTarget(null)}
        title={approvalTarget ? `Approval ${approvalTarget.wo_number}` : ''}
        icon="shield-check"
        size="md"
        footerLeft={
          <TactileButton
            variant="danger"
            disabled={approveOrReject.isPending}
            onClick={() => handleApproveWo('reject')}
            icon="cross-small"
            className="px-4 py-2 text-xs"
          >
            Tolak WO
          </TactileButton>
        }
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setApprovalTarget(null)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={approveOrReject.isPending}
              onClick={() => handleApproveWo('approve')}
              icon="check"
              iconVariant="sr"
              className="px-5 py-2 text-xs"
            >
              Setujui &amp; Assign
            </TactileButton>
          </>
        }
      >
        {approvalTarget && (
          <div className="space-y-4">
            <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 text-xs space-y-1.5">
              <p className="font-semibold text-[#F8FAFC]">
                {approvalTarget.master_assets?.asset_name || approvalTarget.objek_non_mesin}
              </p>
              <p className="text-[#A1A1AA]">{approvalTarget.problem_description}</p>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1.5">
                Assign Teknisi (1–3 teknisi aktif)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto lenis-scroller">
                {technicians.map((t) => {
                  const checked = approvalPicIds.includes(t.id);
                  return (
                    <label
                      key={t.id}
                      className={`p-2.5 rounded-xl border text-xs flex items-center gap-2 cursor-pointer ${
                        checked
                          ? 'bg-[#141821] border-[#D4AF37]/45 text-[#F3DC99]'
                          : 'bg-[#0E1117] border-white/[0.08] text-[#A1A1AA]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked && approvalPicIds.length < 3) {
                            setApprovalPicIds((prev) => [...prev, t.id]);
                          } else if (!e.target.checked) {
                            setApprovalPicIds((prev) => prev.filter((x) => x !== t.id));
                          }
                        }}
                      />
                      <span className="truncate">{t.full_name}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <SignatureCanvas
              label="Tanda Tangan Admin MTC *"
              signerName={currentUser?.full_name}
              filePrefix={`wo_admin_${approvalTarget.wo_number}`}
              onSave={(r) => setApprovalTtdPath(r.storagePath)}
              onClear={() => setApprovalTtdPath('')}
            />

            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                Alasan Penolakan (Jika memilih Tolak WO)
              </label>
              <input
                type="text"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Isi alasan penolakan jika ditolak..."
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
          </div>
        )}
      </DraggableModal>

      {/* Modal: Eksekusi & Penyelesaian WO (Tab: Detail WO | Sparepart & Teknisi) */}
      <DraggableModal
        open={Boolean(execTarget)}
        onClose={() => setExecTarget(null)}
        title={execTarget ? `Penyelesaian ${execTarget.wo_number}` : ''}
        icon="wrench-simple"
        size="xl"
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setExecTarget(null)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={completeWo.isPending}
              onClick={handleCompleteSubmit}
              icon="disk"
              iconVariant="sr"
              className="px-5 py-2 text-xs"
            >
              {completeWo.isPending ? 'Menyimpan...' : 'Simpan Penyelesaian & Potong Stok'}
            </TactileButton>
          </>
        }
        tabs={
          execTarget
            ? [
                {
                  id: 'detail_wo',
                  label: 'Detail WO',
                  icon: 'wrench-simple',
                  content: (
                    <div className="space-y-4">
                      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-3.5 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[#F8FAFC]">
                            {execTarget.master_assets
                              ? `${execTarget.master_assets.asset_code} — ${execTarget.master_assets.asset_name}`
                              : execTarget.objek_non_mesin}
                          </span>
                          <StatusBadge tone={priorityTone(execTarget.priority)} label={execTarget.priority} />
                        </div>
                        <p className="text-[#A1A1AA]">{execTarget.problem_description}</p>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                            Tindakan Perbaikan *
                          </label>
                          <textarea
                            rows={4}
                            value={execActionTaken}
                            onChange={(e) => setExecActionTaken(e.target.value)}
                            placeholder="Jelaskan tindakan perbaikan yang dilakukan..."
                            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                          />
                        </div>
                        <div className="space-y-2.5">
                          <div>
                            <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                              Kategori Penyebab
                            </label>
                            <input
                              type="text"
                              value={execPenyebab}
                              onChange={(e) => setExecPenyebab(e.target.value)}
                              placeholder="Contoh: Keausan Bearing / Sensor Kotor"
                              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                                RCA / Detail
                              </label>
                              <input
                                type="text"
                                value={execRca}
                                onChange={(e) => setExecRca(e.target.value)}
                                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                              />
                            </div>
                            <div>
                              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                                Downtime (menit)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={100000}
                                value={execDowntime}
                                onChange={(e) => setExecDowntime(e.target.value)}
                                placeholder="Otomatis dari timer"
                                className="luxury-input w-full px-3 py-2 rounded-xl text-xs tabular-nums"
                              />
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Foto Before & After */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-2">
                          <p className="text-xs font-semibold text-[#F8FAFC]">Foto Before</p>
                          <ImageFileUploader
                            label="Unggah Foto Before"
                            filePrefix={`wo_before_${execTarget.wo_number}`}
                            currentUrl={execBeforeUrl}
                            onUploaded={(r) => {
                              setExecBeforePath(r.storagePath);
                              setExecBeforeUrl(r.publicUrl);
                            }}
                          />
                        </div>
                        <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-2">
                          <p className="text-xs font-semibold text-[#F8FAFC]">Foto After</p>
                          <ImageFileUploader
                            label="Unggah Foto After"
                            filePrefix={`wo_after_${execTarget.wo_number}`}
                            currentUrl={execAfterUrl}
                            onUploaded={(r) => {
                              setExecAfterPath(r.storagePath);
                              setExecAfterUrl(r.publicUrl);
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  ),
                },
                {
                  id: 'parts_tech',
                  label: 'Sparepart & Teknisi',
                  icon: 'users',
                  content: (
                    <div className="space-y-4">
                      {/* Multi-Sparepart Atomik */}
                      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3">
                        <p className="text-xs font-semibold text-[#E8C670]">
                          Pemakaian Sparepart (Potong Stok Atomik Gudangku)
                        </p>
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

                          const woCtx = {
                            assetId: execTarget?.asset_id || null,
                            assetCode: execTarget?.master_assets?.asset_code || null,
                            assetName: execTarget?.master_assets?.asset_name || null,
                            buildingName: execTarget?.lokasi_wo || null,
                          };
                          const compatParts = woCtx.assetId || woCtx.buildingName
                            ? spareparts.filter((sp) => isSparepartCompatibleWithContext(sp, woCtx))
                            : [];
                          const compatIdSet = new Set(compatParts.map((sp) => sp.id));
                          const otherParts = spareparts.filter((sp) => !compatIdSet.has(sp.id));

                          return (
                            <>
                              <div className="flex flex-wrap gap-2">
                                <select
                                  value={pickPartId}
                                  onChange={(e) => {
                                    const nextId = e.target.value;
                                    setPickPartId(nextId);
                                    const sp = spareparts.find((s) => s.id === nextId);
                                    setPickPartSatuan(sp?.unit || '');
                                    setPickPartUomId(sp?.base_uom_id || null);
                                  }}
                                  className="luxury-input flex-1 min-w-[200px] px-3 py-2 rounded-xl text-xs"
                                >
                                  <option value="">-- Pilih Sparepart --</option>
                                  {compatParts.length > 0 ? (
                                    <>
                                      <optgroup
                                        label={`Kompatibel dengan ${
                                          execTarget?.master_assets?.asset_code || 'Mesin / Lokasi Ini'
                                        } (${compatParts.length})`}
                                      >
                                        {compatParts.map((sp) => {
                                          const stockDisp = formatStockWithConversions(sp);
                                          return (
                                            <option key={sp.id} value={sp.id}>
                                              [Kompatibel] {sp.part_code} · {sp.part_name} (Stok:{' '}
                                              {stockDisp.compactSummary})
                                            </option>
                                          );
                                        })}
                                      </optgroup>
                                      <optgroup label={`Semua Sparepart Lainnya (${otherParts.length})`}>
                                        {otherParts.map((sp) => {
                                          const stockDisp = formatStockWithConversions(sp);
                                          return (
                                            <option key={sp.id} value={sp.id}>
                                              {sp.part_code} · {sp.part_name} (Stok: {stockDisp.compactSummary})
                                            </option>
                                          );
                                        })}
                                      </optgroup>
                                    </>
                                  ) : (
                                    spareparts.map((sp) => {
                                      const stockDisp = formatStockWithConversions(sp);
                                      return (
                                        <option key={sp.id} value={sp.id}>
                                          {sp.part_code} · {sp.part_name} (Stok: {stockDisp.compactSummary})
                                        </option>
                                      );
                                    })
                                  )}
                                </select>
                                <input
                                  type="number"
                                  min={0.01}
                                  step="any"
                                  value={pickPartQty}
                                  onChange={(e) => setPickPartQty(e.target.value)}
                                  className="luxury-input w-20 px-2.5 py-2 rounded-xl text-xs text-center tabular-nums"
                                />
                                <select
                                  value={activePickOpt?.kode_satuan || pickPartSatuan}
                                  disabled={!pickedSp || pickedOptions.length === 0}
                                  onChange={(e) => {
                                    const chosen = pickedOptions.find((o) => o.kode_satuan === e.target.value);
                                    setPickPartSatuan(chosen?.kode_satuan || e.target.value);
                                    setPickPartUomId(chosen?.uom_id || null);
                                  }}
                                  className="luxury-input w-24 px-2.5 py-2 rounded-xl text-xs disabled:opacity-50"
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
                                </select>
                                <TactileButton
                                  variant="obsidian"
                                  onClick={() => {
                                    const q = Number(pickPartQty);
                                    if (!pickPartId || !pickedSp || !Number.isFinite(q) || q <= 0) return;
                                    const chosenSatuan = activePickOpt?.kode_satuan || pickedSp.unit || 'pcs';
                                    const chosenUomId = activePickOpt?.uom_id || pickedSp.base_uom_id || null;
                                    setExecParts((prev) => {
                                      const exists = prev.find(
                                        (x) =>
                                          x.sparepart_id === pickPartId &&
                                          x.satuan.toLowerCase() === chosenSatuan.toLowerCase()
                                      );
                                      if (exists) {
                                        return prev.map((x) =>
                                          x.sparepart_id === pickPartId &&
                                          x.satuan.toLowerCase() === chosenSatuan.toLowerCase()
                                            ? { ...x, qty: Math.round((x.qty + q) * 10000) / 10000 }
                                            : x
                                        );
                                      }
                                      return [
                                        ...prev,
                                        {
                                          sparepart_id: pickPartId,
                                          qty: q,
                                          satuan: chosenSatuan,
                                          uom_id: chosenUomId,
                                        },
                                      ];
                                    });
                                    setPickPartId('');
                                    setPickPartQty('1');
                                    setPickPartSatuan('');
                                    setPickPartUomId(null);
                                  }}
                                  icon="plus"
                                  className="px-3 py-2 text-xs"
                                >
                                  Tambah Part
                                </TactileButton>
                              </div>
                              {pickedSp && activePickOpt && activePickOpt.conversion_factor !== 1 && previewBaseQty !== null && (
                                <p className="text-[11px] text-[#E8C670] tabular-nums">
                                  Potong stok: {formatNumberId(previewBaseQty, 2)} {pickedSp.unit}
                                </p>
                              )}
                            </>
                          );
                        })()}

                        {execParts.length > 0 && (
                          <div className="space-y-1.5">
                            {execParts.map((ep, idx) => {
                              const sp = spareparts.find((s) => s.id === ep.sparepart_id);
                              const opt = sp ? resolveSparepartUomOption(sp, ep.uom_id, ep.satuan) : null;
                              const baseDeduct =
                                sp && opt ? convertQtyToBase(ep.qty, opt.conversion_factor) : null;
                              return (
                                <div
                                  key={`${ep.sparepart_id}-${ep.satuan}-${idx}`}
                                  className="flex items-center justify-between bg-[#141821] px-3 py-2 rounded-xl text-xs"
                                >
                                  <span className="text-[#F8FAFC]">
                                    <strong className="font-mono text-[#E8C670]">{sp?.part_code}</strong> ·{' '}
                                    {sp?.part_name}
                                  </span>
                                  <div className="flex items-center gap-3">
                                    <div className="text-right font-mono tabular-nums">
                                      <span className="text-[#6EE7B7]">
                                        {formatNumberId(ep.qty, 2)} {ep.satuan || sp?.unit}
                                      </span>
                                      {sp && opt && opt.conversion_factor !== 1 && baseDeduct !== null && (
                                        <span className="block text-[10px] text-[#A1A1AA]">
                                          → -{formatNumberId(baseDeduct, 2)} {sp.unit}
                                        </span>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExecParts((prev) => prev.filter((_, i) => i !== idx))
                                      }
                                      className="text-red-400 hover:text-red-300 cursor-pointer"
                                    >
                                      <FlaticonIcon name="trash" size="xs" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Multi-TTD Teknisi, QC & User */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <SignatureCanvas
                          label="Tanda Tangan Teknisi 1 *"
                          signerName={currentUser?.full_name}
                          filePrefix={`wo_tek1_${execTarget.wo_number}`}
                          onSave={(r) =>
                            setSigTek1({ name: currentUser?.full_name || 'Teknisi 1', path: r.storagePath })
                          }
                          onClear={() => setSigTek1(null)}
                          height={120}
                        />

                        <SignatureCanvas
                          label="Tanda Tangan Teknisi 2 (Opsional)"
                          filePrefix={`wo_tek2_${execTarget.wo_number}`}
                          onSave={(r) => setSigTek2({ name: 'Teknisi 2', path: r.storagePath })}
                          onClear={() => setSigTek2(null)}
                          height={120}
                        />
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-[#A1A1AA]">Serah Terima QC</span>
                            <select
                              value={sigQc.mode}
                              onChange={(e) =>
                                setSigQc((s) => ({ ...s, mode: e.target.value as 'Pending' | 'Signed' | 'N/A' }))
                              }
                              className="luxury-input px-2.5 py-1 rounded-lg text-[11px]"
                            >
                              <option value="Pending">Tunggu TTD QC (Kurang TTD)</option>
                              <option value="Signed">TTD QC Sekarang</option>
                              <option value="N/A">N/A (Tidak Perlu QC)</option>
                            </select>
                          </div>
                          {sigQc.mode === 'Signed' && (
                            <>
                              <input
                                type="text"
                                value={sigQc.name}
                                onChange={(e) => setSigQc((s) => ({ ...s, name: e.target.value }))}
                                placeholder="Nama Petugas QC"
                                className="luxury-input w-full px-3 py-1.5 rounded-xl text-xs"
                              />
                              <SignatureCanvas
                                label="TTD QC"
                                signerName={sigQc.name}
                                filePrefix={`wo_qc_${execTarget.wo_number}`}
                                onSave={(r) => setSigQc((s) => ({ ...s, path: r.storagePath }))}
                                height={110}
                              />
                            </>
                          )}
                        </div>

                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-[#A1A1AA]">Serah Terima User</span>
                            <select
                              value={sigUser.mode}
                              onChange={(e) =>
                                setSigUser((s) => ({ ...s, mode: e.target.value as 'Pending' | 'Signed' | 'N/A' }))
                              }
                              className="luxury-input px-2.5 py-1 rounded-lg text-[11px]"
                            >
                              <option value="Pending">Tunggu TTD User (Kurang TTD)</option>
                              <option value="Signed">TTD User Sekarang</option>
                              <option value="N/A">N/A (Tidak Perlu User)</option>
                            </select>
                          </div>
                          {sigUser.mode === 'Signed' && (
                            <>
                              <input
                                type="text"
                                value={sigUser.name}
                                onChange={(e) => setSigUser((s) => ({ ...s, name: e.target.value }))}
                                placeholder="Nama User / Produksi"
                                className="luxury-input w-full px-3 py-1.5 rounded-xl text-xs"
                              />
                              <SignatureCanvas
                                label="TTD User"
                                signerName={sigUser.name}
                                filePrefix={`wo_user_${execTarget.wo_number}`}
                                onSave={(r) => setSigUser((s) => ({ ...s, path: r.storagePath }))}
                                height={110}
                              />
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  ),
                },
              ]
            : undefined
        }
      />

      {/* Modal: Closing SPV */}
      <DraggableModal
        open={Boolean(closingTarget)}
        onClose={() => setClosingTarget(null)}
        title={closingTarget ? `Closing SPV · ${closingTarget.wo_number}` : ''}
        icon="check-circle"
        size="md"
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setClosingTarget(null)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={closingWo.isPending || !closingTtdPath}
              onClick={async () => {
                if (!closingTarget || !closingTtdPath) return;
                try {
                  await closingWo.mutateAsync({
                    wo_id: closingTarget.id,
                    ttd_spv_path: closingTtdPath,
                  });
                  setClosingTarget(null);
                  setClosingTtdPath('');
                } catch (err: unknown) {
                  alert(err instanceof Error ? err.message : 'Gagal closing WO.');
                }
              }}
              icon="shield-check"
              iconVariant="sr"
              className="px-5 py-2 text-xs"
            >
              {closingWo.isPending ? 'Memverifikasi...' : 'Verifikasi & Tutup WO'}
            </TactileButton>
          </>
        }
      >
        {closingTarget && (
          <div className="space-y-4">
            <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 text-xs space-y-1.5">
              <p className="font-semibold text-[#F8FAFC]">
                {closingTarget.master_assets?.asset_name || closingTarget.objek_non_mesin}
              </p>
              <p className="text-[#A1A1AA]">Tindakan: {closingTarget.action_taken}</p>
            </div>
            <SignatureCanvas
              label="Tanda Tangan Koordinator / SPV MTC *"
              signerName={currentUser?.full_name}
              filePrefix={`wo_spv_${closingTarget.wo_number}`}
              onSave={(r) => setClosingTtdPath(r.storagePath)}
              onClear={() => setClosingTtdPath('')}
            />
          </div>
        )}
      </DraggableModal>

      {/* Print Modal FR.PMT.13 */}
      <FrPmt13PrintModal
        open={Boolean(printWo)}
        onClose={() => setPrintWo(null)}
        wo={printWo}
        signatures={printSignatures}
      />
    </div>
  );
};
