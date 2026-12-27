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
import {
  useMasterBuildings,
  useMasterRooms,
} from '../../hooks/useActivityFr43Queries';
import {
  formatBuildingDropdownLabel,
  normalizeRoomCodeNoDash,
} from '../../lib/masterAutoNumber';
import { doesRoomBelongToBuilding } from '../../lib/roomCascading';
import { RoomSearchCombobox } from '../../components/ui/RoomSearchCombobox';
import { MachineIssueReport, useMachineIssueReports } from '../../hooks/useMasterDatabaseQueries';
import {
  PicMember,
  WoPriority,
  WoStatus,
  WorkOrderV4,
  useApproveOrRejectWo,
  useAssignIssueToWo,
  useClosingWo,
  useToggleWoTimer,
  useWoSignatures,
  useWorkOrdersV4,
} from '../../hooks/useMaintenanceQueries';
import { SecondarySidebar, SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import {
  buildAssetOption,
  buildSparepartOption,
} from '../../lib/selectOptionBuilders';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import {
  guardOfflineSubmit,
  handleSubmitNetworkError,
} from '../../hooks/useNetworkStatus';
import { usePersistedTabSection } from '../../hooks/usePersistedTabSection';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge, MierukaStatusTone } from '../../components/ui/StatusBadge';
import { ImageFileUploader } from '../../components/ui/ImageFileUploader';
import { QuickSnippetChips } from '../../components/ui/QuickSnippetChips';
import { SignatureCanvas } from '../../components/ui/SignatureCanvas';
import { StickyFormFooter, type ReadinessCheckItem } from '../../components/ui/StickyFormFooter';
import { SelectionCard } from '../../components/ui/SelectionCard';
import { EmptyState } from '../../components/ui/EmptyState';
import { MonoCode } from '../../components/ui/MonoCode';
import { AnnouncementsBanner } from '../../components/maintenance/AnnouncementsBanner';
import { PrintHeader, triggerAutoLightPrint } from '../../components/ui/PrintHeader';
import {
  copyWhatsAppSummary,
  formatWorkOrderWhatsApp,
} from '../../utils/whatsappFormatter';
import { FrPmt13PrintModal } from './FrPmt13PrintModal';
import { WoFormTemplateSettings } from './WoFormTemplateSettings';
import { OutstandingWoView } from '../maintenance/OutstandingWoView';
import {
  HybridSignaturePicker,
  HybridSignatureValue,
  MultiSignerItem,
  MultiTechnicianSignaturePicker,
  toWoSingleSignatureData,
} from '../../components/ui/HybridSignaturePicker';
import {
  DEFAULT_FR_PMT_13_TEMPLATE,
  WoHygieneAnswer,
  WoPhotoItem,
  WoRequestSignaturesMap,
  detectShiftFromTime,
  useCompleteWoFr13,
  useCreateWorkOrderFr13,
  useWoFormTemplate,
} from '../../hooks/useWoFr13Queries';
import { useShiftRulesConfig } from '../../hooks/useShiftSecurityQueries';
import { useServerTime } from '../../hooks/useServerTime';
import {
  WORK_ORDER_OUTSTANDING_STATUSES,
  TargetShiftValue,
  formatTargetShiftLabel,
  isItemVisibleInShift,
  resolveCurrentOperationalShift,
} from '../../utils/outstandingShiftHelpers';
import {
  convertQtyToBase,
  evaluateSparepartStockGuard,
  formatNumberId,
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
  | 'form_settings'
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

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === 'object') {
    const obj = err as { message?: unknown; details?: unknown; hint?: unknown };
    const parts = [obj.message, obj.details, obj.hint]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
    if (parts.length > 0) return parts.join(' — ');
  }
  return fallback;
}

export const WorkOrderModule: React.FC<Props> = ({ parentTab, initialSection }) => {
  const qc = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const pendingWoSection = useTabStore((s) => s.pendingWoSection);
  const setPendingWoSection = useTabStore((s) => s.setPendingWoSection);
  const pendingDeepLink = useTabStore((s) => s.pendingDeepLink);
  const setPendingDeepLink = useTabStore((s) => s.setPendingDeepLink);
  const sessionShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const sessionOpDate = useShiftSessionStore((s) => s.operationalDate);
  const allMasterTechnicians = useShiftSessionStore((s) => s.allMasterTechnicians);
  const pendingDraftToResume = useShiftSessionStore((s) => s.pendingDraftToResume);
  const setPendingDraftToResume = useShiftSessionStore((s) => s.setPendingDraftToResume);
  const registerDraftSaver = useShiftSessionStore((s) => s.registerDraftSaver);
  const unregisterDraftSaver = useShiftSessionStore((s) => s.unregisterDraftSaver);

  const canOperate = isOperationalRole(currentUser?.role);
  const canApprove = isAdminOrSuper(currentUser?.role);
  const isSuperAdmin = currentUser?.role === 'super_admin';
  const isAdminRole = canApprove && !isSuperAdmin;

  const { data: shiftRules = [] } = useShiftRulesConfig();
  const { data: buildings = [] } = useMasterBuildings();
  const { data: allRooms = [] } = useMasterRooms();
  const activeBuildings = useMemo(
    () => buildings.filter((b) => b.is_active !== false),
    [buildings]
  );
  const { wibDate, wibTimeShort } = useServerTime(60_000);
  const activeShiftNo = resolveCurrentOperationalShift(
    shiftRules,
    wibTimeShort,
    sessionShiftCode,
    canApprove
  );
  const { data: activeTemplate } = useWoFormTemplate('FR.PMT.13');
  const createWoFr13 = useCreateWorkOrderFr13();
  const completeWoFr13 = useCompleteWoFr13();

  const { data: workOrders = [], isLoading } = useWorkOrdersV4();
  const { data: issueReports = [] } = useMachineIssueReports();
  const { data: assets = [] } = useAssets();
  const { data: technicians = [] } = useTechnicians();
  const { data: spareparts = [] } = useSpareparts();

  const assignIssue = useAssignIssueToWo();
  const approveOrReject = useApproveOrRejectWo();
  const toggleTimer = useToggleWoTimer();
  const closingWo = useClosingWo();

  const [secView, setSecView] = usePersistedTabSection<WoSecView>(
    parentTab.id,
    pendingWoSection?.view ||
      initialSection ||
      (parentTab.moduleKey === 'wo_new' ? 'input' : 'dashboard'),
    ['dashboard', 'input', 'outstanding', 'execution', 'approval', 'closing', 'history'] as const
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

  // Input WO Baru state (Blok 1 FR.PMT.13)
  const [newAssetId, setNewAssetId] = useState('');
  const [newObjekNonMesin, setNewObjekNonMesin] = useState('');
  const [newDepartemen, setNewDepartemen] = useState('Produksi');
  const [newBuildingId, setNewBuildingId] = useState('');
  const [newRoomId, setNewRoomId] = useState<string | null>(null);
  const [newRoomCode, setNewRoomCode] = useState('RM00');
  const [newRoomName, setNewRoomName] = useState('');
  const [newLokasiWo, setNewLokasiWo] = useState('');
  const [newPriority, setNewPriority] = useState<WoPriority>('Medium');
  const [newProblem, setNewProblem] = useState('');
  const [newTargetSelesai, setNewTargetSelesai] = useState('');
  const [newReqDate, setNewReqDate] = useState(() => wibDate || new Date().toISOString().slice(0, 10));
  const [newReqTime, setNewReqTime] = useState(() => wibTimeShort || '08:00');
  const [newFotoPath, setNewFotoPath] = useState('');
  const [newFotoUrl, setNewFotoUrl] = useState('');
  const [newFoto1Caption, setNewFoto1Caption] = useState('');
  const [newFoto2Path, setNewFoto2Path] = useState('');
  const [newFoto2Url, setNewFoto2Url] = useState('');
  const [newFoto2Caption, setNewFoto2Caption] = useState('');
  const [newSigPemohon, setNewSigPemohon] = useState<HybridSignatureValue>({
    name: '',
    department: 'Produksi',
    signature_url: '',
    storage_path: '',
    master_signature_id: null,
    status: 'Pending',
  });
  const [newSigHeadDept, setNewSigHeadDept] = useState<HybridSignatureValue>({
    name: '',
    department: '',
    signature_url: '',
    storage_path: '',
    master_signature_id: null,
    status: 'Pending',
  });
  const [newSigKoorMtc, setNewSigKoorMtc] = useState<HybridSignatureValue>({
    name: '',
    department: 'Maintenance',
    signature_url: '',
    storage_path: '',
    master_signature_id: null,
    status: 'Pending',
  });
  const [newAssignTechId, setNewAssignTechId] = useState('');
  const [newPicTechIds, setNewPicTechIds] = useState<string[]>([]);
  const [newTargetShift, setNewTargetShift] = useState<TargetShiftValue>(0);
  const [skipTeknisiOverride, setSkipTeknisiOverride] = useState<boolean | null>(null);
  const skipTeknisi = skipTeknisiOverride ?? !isAdminRole;
  const [inputDirty, setInputDirty] = useState(false);

  const detectedReqShift = useMemo(
    () => detectShiftFromTime(newReqTime, shiftRules),
    [newReqTime, shiftRules]
  );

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
  const [execDate, setExecDate] = useState('');
  const [execTeam, setExecTeam] = useState('');
  const [execPhotos, setExecPhotos] = useState<Record<string, { url: string; path: string; caption: string }>>({
    before_1: { url: '', path: '', caption: 'Before FOTO 1' },
    before_2: { url: '', path: '', caption: 'Before Foto 2' },
    action_1: { url: '', path: '', caption: 'Action Foto 1' },
    action_2: { url: '', path: '', caption: 'Action Foto 2' },
    after_1: { url: '', path: '', caption: 'After Foto 1' },
    after_2: { url: '', path: '', caption: 'After Foto 2' },
  });
  const [execHygiene, setExecHygiene] = useState<WoHygieneAnswer[]>([]);
  const [execParts, setExecParts] = useState<
    Array<{ sparepart_id: string; qty: number; satuan: string; uom_id: string | null }>
  >([]);
  const [pickPartId, setPickPartId] = useState('');
  const [pickPartQty, setPickPartQty] = useState('1');
  const [pickPartSatuan, setPickPartSatuan] = useState('');
  const [pickPartUomId, setPickPartUomId] = useState<string | null>(null);
  const [execTekSigners, setExecTekSigners] = useState<MultiSignerItem[]>([]);
  const [execSigQc, setExecSigQc] = useState<HybridSignatureValue>({
    name: '',
    department: 'Quality Control',
    signature_url: '',
    storage_path: '',
    master_signature_id: null,
    status: 'Pending',
  });
  const [execSigUser, setExecSigUser] = useState<HybridSignatureValue>({
    name: '',
    department: '',
    signature_url: '',
    storage_path: '',
    master_signature_id: null,
    status: 'Pending',
  });
  const [execSigKoor, setExecSigKoor] = useState<HybridSignatureValue>({
    name: '',
    department: 'Maintenance',
    signature_url: '',
    storage_path: '',
    master_signature_id: null,
    status: 'Pending',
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
    const execution = workOrders.filter(
      (w) =>
        ['Open', 'In Progress', 'Waiting Part', 'Kurang TTD'].includes(w.status) &&
        isItemVisibleInShift(w.target_shift, activeShiftNo, canApprove)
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
    ...(canApprove
      ? [
          {
            id: 'form_settings',
            label: 'Pengaturan Form WO',
            icon: 'settings-sliders' as const,
          },
        ]
      : []),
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

  // Deep-link router: /?open=wo&id=...
  useEffect(() => {
    if (!pendingDeepLink || pendingDeepLink.open !== 'wo') return;
    if (isLoading) return;
    const targetId = pendingDeepLink.id.trim();
    const matched = workOrders.find(
      (w) =>
        w.id === targetId ||
        w.wo_number.toLowerCase() === targetId.toLowerCase()
    );
    setSecView('history');
    if (matched) {
      setSearch(matched.wo_number);
      setStatusFilter('all');
      setPrintWo(matched);
    } else if (targetId) {
      setSearch(targetId);
      setStatusFilter('all');
    }
    setPendingDeepLink(null);
  }, [pendingDeepLink, isLoading, workOrders, setSecView, setPendingDeepLink]);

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
    setExecDate(wo.execution_date || wibDate || new Date().toISOString().slice(0, 10));
    setExecTeam(wo.execution_team || `Tim Maintenance Shift ${activeShiftNo}`);

    // Muat 6 slot foto pelaksanaan (fallback ke foto_before_url / foto_after_url jika legacy)
    const photoMap: Record<string, { url: string; path: string; caption: string }> = {
      before_1: { url: wo.foto_before_url || '', path: wo.foto_before_path || '', caption: 'Before FOTO 1' },
      before_2: { url: '', path: '', caption: 'Before Foto 2' },
      action_1: { url: '', path: '', caption: 'Action Foto 1' },
      action_2: { url: '', path: '', caption: 'Action Foto 2' },
      after_1: { url: wo.foto_after_url || '', path: wo.foto_after_path || '', caption: 'After Foto 1' },
      after_2: { url: '', path: '', caption: 'After Foto 2' },
    };
    if (Array.isArray(wo.execution_photos)) {
      for (const p of wo.execution_photos) {
        if (p && p.slot && photoMap[p.slot]) {
          photoMap[p.slot] = {
            url: p.url || '',
            path: p.path || '',
            caption: p.caption || photoMap[p.slot].caption,
          };
        }
      }
    }
    setExecPhotos(photoMap);

    // Muat Hygiene Clearance Checklist dari snapshot WO atau template aktif
    const tpl = wo.template_snapshot || activeTemplate || DEFAULT_FR_PMT_13_TEMPLATE;
    const tplItems = Array.isArray(tpl.hygiene_items) && tpl.hygiene_items.length > 0
      ? [...tpl.hygiene_items].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      : DEFAULT_FR_PMT_13_TEMPLATE.hygiene_items;
    const existingAnswers = new Map<string, WoHygieneAnswer>();
    if (Array.isArray(wo.hygiene_checklist)) {
      for (const a of wo.hygiene_checklist) {
        if (a?.id) existingAnswers.set(a.id, a);
      }
    }
    setExecHygiene(
      tplItems.map((it) => {
        const prev = existingAnswers.get(it.id);
        return {
          id: it.id,
          label: it.label,
          value: prev?.value || it.default_value || 'yes',
          separated: it.separated,
        };
      })
    );

    setExecParts([]);
    const hs = wo.handover_signatures || {};
    setExecTekSigners(Array.isArray(hs.teknisi?.signers) ? hs.teknisi.signers : []);
    setExecSigQc({
      name: hs.qc?.name || wo.qc_name || '',
      department: hs.qc?.department || 'Quality Control',
      signature_url: hs.qc?.signature_url || '',
      storage_path: hs.qc?.storage_path || '',
      master_signature_id: hs.qc?.master_signature_id ?? null,
      status: hs.qc?.status || wo.qc_status || 'Pending',
    });
    setExecSigUser({
      name: hs.user?.name || wo.user_name || '',
      department: hs.user?.department || wo.departemen || '',
      signature_url: hs.user?.signature_url || '',
      storage_path: hs.user?.storage_path || '',
      master_signature_id: hs.user?.master_signature_id ?? null,
      status: hs.user?.status || wo.user_status || 'Pending',
    });
    setExecSigKoor({
      name: hs.koor_mtc?.name || wo.koor_mtc_name || '',
      department: hs.koor_mtc?.department || 'Maintenance',
      signature_url: hs.koor_mtc?.signature_url || '',
      storage_path: hs.koor_mtc?.storage_path || '',
      master_signature_id: hs.koor_mtc?.master_signature_id ?? null,
      status: hs.koor_mtc?.status || wo.koor_mtc_status || 'Pending',
    });
  };

  const handleCreateWo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate) return;
    if (!newAssetId && !newObjekNonMesin.trim()) {
      alert('Pilih aset mesin atau isi objek non-mesin.');
      return;
    }
    if (!newFotoUrl) {
      alert('FOTO 1 Permohonan wajib diunggah sesuai standar FR.PMT.13.');
      return;
    }
    if (isAdminRole && !skipTeknisi && newPicTechIds.length === 0 && !newAssignTechId) {
      alert(
        'Admin wajib memilih minimal 1 Teknisi Pelaksana / Langsung Tugaskan Teknisi, atau centang "Skip Teknisi" agar WO masuk langsung ke menu WO Teknisi.'
      );
      return;
    }
    if (!(await guardOfflineSubmit(() => woLocalDraft.saveNow()))) {
      return;
    }
    if (!(await verifyTechnicianSecurityBeforeSave())) {
      return;
    }
    const selectedAsset = assets.find((a) => a.id === newAssetId);
    const assignedTech = !skipTeknisi
      ? technicians.find((t) => t.id === newAssignTechId)
      : undefined;
    const shiftPicMembers: PicMember[] = !skipTeknisi
      ? newPicTechIds
          .map((tid) => {
            const m = allMasterTechnicians.find((x) => x.id === tid);
            return m ? { id: m.user_id || m.id, nama: m.nama } : null;
          })
          .filter((x): x is PicMember => x !== null)
      : [];
    const firstValidUserTechId = !skipTeknisi
      ? newPicTechIds
          .map((tid) => allMasterTechnicians.find((x) => x.id === tid)?.user_id || null)
          .find((uid): uid is string => Boolean(uid)) || null
      : null;

    const effAssignedId =
      !skipTeknisi && canApprove ? newAssignTechId || firstValidUserTechId : null;
    const effMultiPic = !skipTeknisi
      ? canApprove && assignedTech
        ? [{ id: assignedTech.id, nama: assignedTech.full_name }]
        : shiftPicMembers
      : [];
    const effPicTechIds = !skipTeknisi ? newPicTechIds : [];

    const requestPhotos: WoPhotoItem[] = [];
    if (newFotoUrl) {
      requestPhotos.push({
        slot: 'foto_1',
        url: newFotoUrl,
        path: newFotoPath,
        caption: newFoto1Caption.trim() || 'Foto 1',
      });
    }
    if (newFoto2Url) {
      requestPhotos.push({
        slot: 'foto_2',
        url: newFoto2Url,
        path: newFoto2Path,
        caption: newFoto2Caption.trim() || 'Foto 2',
      });
    }

    const requestSignatures: WoRequestSignaturesMap = {
      pemohon: toWoSingleSignatureData({
        ...newSigPemohon,
        department: newSigPemohon.department || newDepartemen,
      }),
      head_dept: toWoSingleSignatureData(newSigHeadDept),
      koor_mtc: toWoSingleSignatureData(newSigKoorMtc),
    };

    const tpl = activeTemplate || DEFAULT_FR_PMT_13_TEMPLATE;

    const selectedNewBldg = newBuildingId
      ? buildings.find((b) => b.id === newBuildingId) || null
      : null;
    const computedNonAssetLokasi = selectedNewBldg
      ? newRoomId && newRoomName
        ? `${selectedNewBldg.building_name} · ${normalizeRoomCodeNoDash(newRoomCode)} - ${newRoomName}`
        : selectedNewBldg.building_name
      : newLokasiWo || '';

    try {
      const res = await createWoFr13.mutateAsync({
        asset_id: newAssetId || null,
        objek_non_mesin: newObjekNonMesin,
        departemen: newDepartemen,
        lokasi_wo: selectedAsset?.lokasi || computedNonAssetLokasi,
        priority: newPriority,
        problem_description: newProblem,
        target_selesai: newTargetSelesai || null,
        sumber: 'Manual',
        request_date: newReqDate || wibDate,
        request_time: newReqTime || wibTimeShort,
        request_shift: detectedReqShift,
        request_photos: requestPhotos,
        request_signatures: requestSignatures,
        assigned_technician_id: effAssignedId,
        multi_pic: effMultiPic,
        target_shift: newTargetShift,
        template_snapshot: {
          doc_number: tpl.doc_number,
          revision: tpl.revision,
          title: tpl.title,
          hygiene_items: tpl.hygiene_items,
          request_signature_slots: tpl.request_signature_slots,
          handover_signature_slots: tpl.handover_signature_slots,
          version: tpl.version,
        },
      });

      if (res?.id) {
        await supabase.rpc('rpc_attach_shift_pic_metadata', {
          p_table_name: 'work_orders',
          p_record_id: res.id,
          p_operational_date: sessionOpDate || new Date().toISOString().slice(0, 10),
          p_shift_code: sessionShiftCode || shiftNumberToCode(detectedReqShift),
          p_pic_technician_ids: effPicTechIds,
        });
        qc.invalidateQueries({ queryKey: ['shift_drafts_banner'] });
      }

      setNewAssetId('');
      setNewObjekNonMesin('');
      setNewBuildingId('');
      setNewRoomId(null);
      setNewRoomCode('RM00');
      setNewRoomName('');
      setNewLokasiWo('');
      setNewProblem('');
      setNewTargetSelesai('');
      setNewFotoPath('');
      setNewFotoUrl('');
      setNewFoto1Caption('');
      setNewFoto2Path('');
      setNewFoto2Url('');
      setNewFoto2Caption('');
      setNewSigPemohon({
        name: '',
        department: newDepartemen,
        signature_url: '',
        storage_path: '',
        master_signature_id: null,
        status: 'Pending',
      });
      setNewSigHeadDept({
        name: '',
        department: '',
        signature_url: '',
        storage_path: '',
        master_signature_id: null,
        status: 'Pending',
      });
      setNewSigKoorMtc({
        name: '',
        department: 'Maintenance',
        signature_url: '',
        storage_path: '',
        master_signature_id: null,
        status: 'Pending',
      });
      setNewAssignTechId('');
      setNewPicTechIds([]);
      setNewTargetShift(0);
      setSkipTeknisiOverride(null);
      setInputDirty(false);
      woLocalDraft.clearDraft();
      alert(`Work Order ${res.wo_number} berhasil dibuat (${res.status}).`);
      setSecView(res.status === 'Open' ? 'execution' : 'dashboard');
    } catch (err: unknown) {
      if (await handleSubmitNetworkError(err, () => woLocalDraft.saveNow())) {
        return;
      }
      alert(extractErrorMessage(err, 'Gagal membuat Work Order.'));
    }
  };

  const woDraftData = useMemo(
    () => ({
      newAssetId,
      newObjekNonMesin,
      newDepartemen,
      newBuildingId,
      newRoomId,
      newRoomCode,
      newRoomName,
      newLokasiWo,
      newPriority,
      newProblem,
      newTargetSelesai,
      newReqDate,
      newReqTime,
      newFotoPath,
      newFotoUrl,
      newFoto1Caption,
      newFoto2Path,
      newFoto2Url,
      newFoto2Caption,
      newSigPemohon,
      newSigHeadDept,
      newSigKoorMtc,
      newAssignTechId,
      newPicTechIds,
      newTargetShift,
    }),
    [
      newAssetId,
      newObjekNonMesin,
      newDepartemen,
      newBuildingId,
      newRoomId,
      newRoomCode,
      newRoomName,
      newLokasiWo,
      newPriority,
      newProblem,
      newTargetSelesai,
      newReqDate,
      newReqTime,
      newFotoPath,
      newFotoUrl,
      newFoto1Caption,
      newFoto2Path,
      newFoto2Url,
      newFoto2Caption,
      newSigPemohon,
      newSigHeadDept,
      newSigKoorMtc,
      newAssignTechId,
      newPicTechIds,
      newTargetShift,
    ]
  );

  const woLocalDraft = useLocalDraftSync({
    formKey: 'work_order_new',
    contextId: 'new',
    data: woDraftData,
    enabled: canOperate,
    useIndexedDb: true,
    isDirty: (d) =>
      Boolean(
        d.newAssetId ||
          d.newObjekNonMesin.trim() ||
          d.newProblem.trim() ||
          d.newFotoUrl ||
          d.newFoto2Url ||
          d.newPicTechIds.length > 0 ||
          d.newSigPemohon?.name?.trim()
      ),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      if (typeof d.newAssetId === 'string') setNewAssetId(d.newAssetId);
      if (typeof d.newObjekNonMesin === 'string') setNewObjekNonMesin(d.newObjekNonMesin);
      if (typeof d.newDepartemen === 'string' && d.newDepartemen) setNewDepartemen(d.newDepartemen);
      if (typeof d.newBuildingId === 'string') setNewBuildingId(d.newBuildingId);
      if (typeof d.newRoomId === 'string' || d.newRoomId === null) setNewRoomId(d.newRoomId);
      if (typeof d.newRoomCode === 'string') setNewRoomCode(d.newRoomCode);
      if (typeof d.newRoomName === 'string') setNewRoomName(d.newRoomName);
      if (typeof d.newLokasiWo === 'string' && d.newLokasiWo) setNewLokasiWo(d.newLokasiWo);
      if (typeof d.newPriority === 'string') setNewPriority(d.newPriority as WoPriority);
      if (typeof d.newProblem === 'string') setNewProblem(d.newProblem);
      if (typeof d.newTargetSelesai === 'string') setNewTargetSelesai(d.newTargetSelesai);
      if (typeof d.newReqDate === 'string' && d.newReqDate) setNewReqDate(d.newReqDate);
      if (typeof d.newReqTime === 'string' && d.newReqTime) setNewReqTime(d.newReqTime);
      if (typeof d.newFotoPath === 'string') setNewFotoPath(d.newFotoPath);
      if (typeof d.newFotoUrl === 'string') setNewFotoUrl(d.newFotoUrl);
      if (typeof d.newFoto1Caption === 'string') setNewFoto1Caption(d.newFoto1Caption);
      if (typeof d.newFoto2Path === 'string') setNewFoto2Path(d.newFoto2Path);
      if (typeof d.newFoto2Url === 'string') setNewFoto2Url(d.newFoto2Url);
      if (typeof d.newFoto2Caption === 'string') setNewFoto2Caption(d.newFoto2Caption);
      if (d.newSigPemohon && typeof d.newSigPemohon === 'object') setNewSigPemohon(d.newSigPemohon);
      if (d.newSigHeadDept && typeof d.newSigHeadDept === 'object') setNewSigHeadDept(d.newSigHeadDept);
      if (d.newSigKoorMtc && typeof d.newSigKoorMtc === 'object') setNewSigKoorMtc(d.newSigKoorMtc);
      if (typeof d.newAssignTechId === 'string') setNewAssignTechId(d.newAssignTechId);
      if (Array.isArray(d.newPicTechIds)) setNewPicTechIds(d.newPicTechIds);
      if (typeof d.newTargetShift === 'number') setNewTargetShift(d.newTargetShift);
      setInputDirty(true);
    },
  });

  const handleResetWoDraft = useCallback(() => {
    if (!window.confirm('Hapus draft lokal Work Order Baru dan mulai dari kosong?')) return;
    woLocalDraft.clearDraft();
    setNewAssetId('');
    setNewObjekNonMesin('');
    setNewDepartemen('Produksi');
    setNewBuildingId('');
    setNewRoomId(null);
    setNewRoomCode('RM00');
    setNewRoomName('');
    setNewLokasiWo('');
    setNewPriority('Medium');
    setNewProblem('');
    setNewTargetSelesai('');
    setNewFotoPath('');
    setNewFotoUrl('');
    setNewFoto1Caption('');
    setNewFoto2Path('');
    setNewFoto2Url('');
    setNewFoto2Caption('');
    setNewSigPemohon({
      name: '',
      department: 'Produksi',
      signature_url: '',
      storage_path: '',
      master_signature_id: null,
      status: 'Pending',
    });
    setNewSigHeadDept({
      name: '',
      department: '',
      signature_url: '',
      storage_path: '',
      master_signature_id: null,
      status: 'Pending',
    });
    setNewSigKoorMtc({
      name: '',
      department: 'Maintenance',
      signature_url: '',
      storage_path: '',
      master_signature_id: null,
      status: 'Pending',
    });
    setNewAssignTechId('');
    setNewPicTechIds([]);
    setNewTargetShift(0);
    setSkipTeknisiOverride(null);
    setInputDirty(false);
  }, [woLocalDraft]);

  const saveWoDraftOnCutoff = useCallback(async () => {
    if (!canOperate || !inputDirty) return;
    await woLocalDraft.saveNow();
  }, [canOperate, inputDirty, woLocalDraft]);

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
      alert(extractErrorMessage(err, 'Gagal mengerahkan tim.'));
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
      alert(extractErrorMessage(err, 'Gagal memproses approval WO.'));
    }
  };

  const handleCompleteSubmit = async () => {
    if (!execTarget) return;
    if (!execActionTaken.trim() || execActionTaken.trim().length < 3) {
      alert('Uraian penyelesaian wajib diisi minimal 3 karakter.');
      return;
    }
    if (execTekSigners.length < 1) {
      alert('Tanda tangan Teknisi (minimal 1 orang) WAJIB diisi sebelum menyimpan penyelesaian WO.');
      return;
    }
    if (!execPhotos.before_1?.url || !execPhotos.action_1?.url || !execPhotos.after_1?.url) {
      alert('Foto wajib Pelaksanaan (Before FOTO 1, Action Foto 1, dan After Foto 1) harus diunggah.');
      return;
    }

    const orderedSlots = [
      'before_1',
      'before_2',
      'action_1',
      'action_2',
      'after_1',
      'after_2',
    ] as const;
    const executionPhotos: WoPhotoItem[] = orderedSlots
      .filter((s) => Boolean(execPhotos[s]?.url))
      .map((s) => ({
        slot: s,
        url: execPhotos[s].url,
        path: execPhotos[s].path,
        caption: execPhotos[s].caption || s,
      }));

    if (!(await guardOfflineSubmit(() => woLocalDraft.saveNow()))) {
      return;
    }

    try {
      const res = await completeWoFr13.mutateAsync({
        wo_id: execTarget.id,
        action_taken: execActionTaken,
        penyebab: execPenyebab,
        detail_penyebab: execDetailPenyebab,
        rca: execRca,
        downtime_override: execDowntime.trim() ? Number(execDowntime) : null,
        execution_date: execDate || wibDate,
        execution_team: execTeam || `Tim Maintenance Shift ${activeShiftNo}`,
        execution_photos: executionPhotos,
        hygiene_checklist: execHygiene,
        parts: execParts,
        handover_signatures: {
          teknisi: {
            signers: execTekSigners,
            status: 'Signed',
          },
          qc: toWoSingleSignatureData(execSigQc),
          user: toWoSingleSignatureData(execSigUser),
          koor_mtc: toWoSingleSignatureData(execSigKoor),
        },
        outstanding_shift: activeShiftNo,
      });
      setExecTarget(null);
      alert(
        res.status === 'Verified'
          ? `WO ${res.wo_number} selesai (Completed / Closed) dan siap cetak PDF FR.PMT.13!`
          : `WO ${res.wo_number} tersimpan sebagai Outstanding (Pending TTD) Shift ${res.outstanding_shift || activeShiftNo}. Lengkapi TTD QC/User/Koor MTC melalui tab Outstanding WO.`
      );
    } catch (err: unknown) {
      if (await handleSubmitNetworkError(err)) {
        return;
      }
      alert(extractErrorMessage(err, 'Gagal menyelesaikan WO.'));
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

  const historyColumns: VirtualColumn<WorkOrderV4>[] = useMemo(
    () => [
    {
      key: 'wo_number',
      header: 'No. WO',
      width: '125px',
      sortValue: (w) => w.wo_number || '',
      filterValue: (w) => `${w.wo_number} ${w.sumber || 'Manual'}`,
      render: (w) => (
        <div>
          <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">{w.wo_number}</span>
          <span className="block text-[10px] text-slate-500 dark:text-slate-400">{w.sumber || 'Manual'}</span>
        </div>
      ),
    },
    {
      key: 'asset',
      header: 'Mesin / Objek',
      sortValue: (w) =>
        w.master_assets ? w.master_assets.asset_name : w.objek_non_mesin || '',
      filterValue: (w) =>
        `${w.master_assets ? `${w.master_assets.asset_code} ${w.master_assets.asset_name}` : w.objek_non_mesin || ''} ${w.problem_description || ''}`,
      render: (w) => (
        <div>
          <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
            {w.master_assets
              ? `${w.master_assets.asset_code} — ${w.master_assets.asset_name}`
              : w.objek_non_mesin || '-'}
          </p>
          <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate max-w-md">{w.problem_description}</p>
        </div>
      ),
    },
    {
      key: 'pic',
      header: 'Teknisi',
      width: '150px',
      sortValue: (w) =>
        w.multi_pic.length > 0
          ? w.multi_pic.map((p) => p.nama).join(', ')
          : w.technician?.full_name || '',
      filterValue: (w) =>
        w.multi_pic.length > 0
          ? w.multi_pic.map((p) => p.nama).join(', ')
          : w.technician?.full_name || '',
      render: (w) => (
        <span className="text-slate-700 dark:text-slate-200">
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
      sortValue: (w) => Number(w.menit_kerja ?? 0),
      filterValue: (w) => `${w.menit_kerja}m / ${w.menit_tunggu}m`,
      render: (w) => (
        <span className="font-mono text-[11px] tabular-nums text-amber-700 dark:text-amber-300">
          {w.menit_kerja}m / {w.menit_tunggu}m
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '155px',
      sortValue: (w) => w.status || '',
      filterValue: (w) => w.status || '',
      render: (w) => (
        <div className="space-y-1">
          <StatusBadge
            tone={woStatusTone(w.status)}
            dot
            label={w.status === 'DRAFT' ? 'DRAFT (Belum Lengkap)' : w.status}
          />
          {!canApprove && w.status === 'DRAFT' && w.shift_code && w.shift_code !== sessionShiftCode && (
            <span className="block text-[10px] text-[#475569] dark:text-slate-400">Read-Only (Shift Lain)</span>
          )}
        </div>
      ),
    },
    {
      key: 'aksi',
      header: 'Aksi',
      width: '170px',
      align: 'right',
      render: (w) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void copyWhatsAppSummary(formatWorkOrderWhatsApp(w));
            }}
            title="Salin ringkasan untuk WhatsApp"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold cursor-pointer transition-colors"
          >
            <FlaticonIcon name="share" size="xs" />
            <span>WA</span>
          </button>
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
        </div>
      ),
    },
  ],
    [canApprove, sessionShiftCode]
  );

  return (
    <div className="w-full px-4 sm:px-5 py-4 pb-10 space-y-4">
      <AnnouncementsBanner />

      <div className="flex flex-col lg:flex-row gap-4 items-start">
        <SecondarySidebar
          title="Work Order"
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
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)]">
                  <p className="text-[11px] text-[#475569] dark:text-slate-400">Menunggu Approval</p>
                  <p className="text-2xl font-semibold text-amber-800 dark:text-amber-300 tabular-nums mt-1">
                    {counts.approval}
                  </p>
                </div>
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)]">
                  <p className="text-[11px] text-[#475569] dark:text-slate-400">Sedang Dikerjakan</p>
                  <p className="text-2xl font-semibold text-amber-700 dark:text-amber-300 tabular-nums mt-1">
                    {counts.execution}
                  </p>
                </div>
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)]">
                  <p className="text-[11px] text-[#475569] dark:text-slate-400">Siap Closing SPV</p>
                  <p className="text-2xl font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums mt-1">
                    {counts.closing}
                  </p>
                </div>
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)]">
                  <p className="text-[11px] text-[#475569] dark:text-slate-400">Verified / Closed</p>
                  <p className="text-2xl font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums mt-1">
                    {counts.verified}
                  </p>
                </div>
              </div>

              {/* Laporan Masalah QR Masuk */}
              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 p-4 space-y-3 shadow-[var(--shadow-luxury-card)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-2">
                      <FlaticonIcon name="qrcode" variant="sr" size="sm" className="text-amber-700 dark:text-amber-300" />
                      Laporan Masalah QR Masuk
                    </h3>
                    <p className="text-xs text-[#475569] dark:text-slate-400">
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
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                    Tidak ada laporan masalah QR baru yang menunggu pengerahan tim.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 @2xl:grid-cols-2 gap-3">
                    {newQrReports.map((rep) => (
                      <div
                        key={rep.id}
                        className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-300">
                            {rep.report_code} · {rep.id_mesin}
                          </span>
                          <StatusBadge
                            tone={rep.status_mesin === 'Beroperasi dengan Kendala' ? 'waspada' : 'kritis'}
                            dot
                            label={rep.status_mesin}
                          />
                        </div>
                        <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">{rep.nama_mesin}</p>
                        <p className="text-xs text-[#475569] dark:text-slate-400 line-clamp-2">{rep.deskripsi}</p>
                        <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-700/60 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>
                            Pelapor: <strong className="text-slate-700 dark:text-slate-200">{rep.nama_pelapor}</strong> ({rep.departemen})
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
              className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-4 shadow-[var(--shadow-luxury-card)]"
            >
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700/60 pb-3">
                <div>
                  <h3 className="text-base font-semibold text-[#0f172a] dark:text-[#f8fafc]">Buat Work Order Baru</h3>
                  <p className="text-xs text-[#475569] dark:text-slate-400">
                    Laporan masuk berstatus Approval hingga Admin MTC menetapkan tim teknisi.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <LocalDraftBadge
                    hasDraft={woLocalDraft.hasDraft}
                    lastSavedAt={woLocalDraft.lastSavedAt}
                    onResetDraft={handleResetWoDraft}
                    compact
                  />
                  <StatusBadge tone="gold" label="WO v4" />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                    Mesin / Aset (Opsional jika Non-Mesin)
                  </label>
                  <SearchableSelect
                    value={newAssetId}
                    recentKey="mesin"
                    placeholder="-- Pilih Mesin --"
                    searchPlaceholder="Cari kode, nama mesin, atau area..."
                    onChange={(val) => {
                      setNewAssetId(val);
                      setInputDirty(true);
                    }}
                    options={[
                      { value: '', label: '-- Pilih Mesin --' },
                      ...assets.map((a) => buildAssetOption(a)),
                    ]}
                    className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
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

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 md:col-span-2">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Hari &amp; Tanggal Permohonan *
                    </label>
                    <input
                      type="date"
                      value={newReqDate}
                      onChange={(e) => {
                        setNewReqDate(e.target.value);
                        setInputDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Jam Permohonan (Auto-Detect Shift) *
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="time"
                        value={newReqTime}
                        onChange={(e) => {
                          setNewReqTime(e.target.value);
                          setInputDirty(true);
                        }}
                        className="luxury-input flex-1 px-3 py-2.5 rounded-xl text-xs"
                      />
                      <span className="px-2.5 py-2 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 text-xs font-bold whitespace-nowrap">
                        Shift {detectedReqShift}
                      </span>
                    </div>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Departement / Divisi *
                    </label>
                    <input
                      type="text"
                      list="wo-dept-suggestions"
                      value={newDepartemen}
                      onChange={(e) => {
                        setNewDepartemen(e.target.value);
                        setInputDirty(true);
                      }}
                      placeholder="Contoh: Produksi - Packaging"
                      className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
                    />
                    <datalist id="wo-dept-suggestions">
                      <option value="Produksi - Packaging" />
                      <option value="Produksi - Cooking" />
                      <option value="Produksi" />
                      <option value="Warehouse" />
                      <option value="Quality Control (QC)" />
                      <option value="Maintenance" />
                    </datalist>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 md:col-span-2">
                  <div className="md:col-span-2">
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1.5">
                      Prioritas Work Order
                    </label>
                    <div
                      className="grid grid-cols-2 sm:grid-cols-4 gap-2"
                      role="radiogroup"
                      aria-label="Prioritas Work Order"
                    >
                      {(
                        [
                          { val: 'Low', tone: 'sky' },
                          { val: 'Medium', tone: 'amber' },
                          { val: 'High', tone: 'red' },
                          { val: 'Critical', tone: 'red' },
                        ] as const
                      ).map((opt) => (
                        <SelectionCard
                          key={opt.val}
                          compact
                          selected={newPriority === opt.val}
                          tone={opt.tone}
                          title={opt.val}
                          onClick={() => {
                            setNewPriority(opt.val);
                            setInputDirty(true);
                          }}
                        />
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1.5">Target Selesai</label>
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
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Lokasi Gedung (Master Gedung)
                    </label>
                    <SearchableSelect
                      value={newBuildingId}
                      placeholder="-- Pilih Gedung --"
                      searchPlaceholder="Cari kode atau nama gedung..."
                      onChange={(val) => {
                        const nextId = val;
                        setNewBuildingId(nextId);
                        const bObj = activeBuildings.find((b) => b.id === nextId) || null;
                        setNewLokasiWo(bObj?.building_name || '');
                        if (!nextId) {
                          setNewRoomId(null);
                          setNewRoomCode('RM00');
                          setNewRoomName('');
                        } else if (newRoomId) {
                          const curRoom = allRooms.find((r) => r.id === newRoomId);
                          if (
                            !curRoom ||
                            !doesRoomBelongToBuilding(curRoom, { buildingId: nextId })
                          ) {
                            setNewRoomId(null);
                            setNewRoomCode('RM00');
                            setNewRoomName('');
                          }
                        }
                        setInputDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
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
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Ruangan / Area (Kode RMXX)
                    </label>
                    <RoomSearchCombobox
                      rooms={allRooms}
                      buildings={activeBuildings}
                      selectedBuildingId={newBuildingId}
                      selectedBuildingName={
                        activeBuildings.find((b) => b.id === newBuildingId)?.building_name || ''
                      }
                      valueRoomId={newRoomId}
                      valueRoomCode={newRoomCode}
                      allowQuickAdd={isAdminRole || isSuperAdmin}
                      showFilterHint
                      onChange={(sel) => {
                        setNewRoomId(sel.roomId);
                        setNewRoomCode(sel.roomCode);
                        setNewRoomName(sel.roomName);
                        setInputDirty(true);
                      }}
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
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

              {/* Penugasan Teknisi & Target Shift */}
              <div className="bg-slate-100 dark:bg-[#1e293b] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Target Shift Pengerjaan
                    </label>
                    <SearchableSelect
                      value={newTargetShift}
                      onChange={(val) => {
                        setNewTargetShift(Number(val) as TargetShiftValue);
                        setInputDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
                    >
                      <option value={0}>Semua Shift (Muncul di semua menu WO teknisi)</option>
                      <option value={1}>Khusus Shift 1</option>
                      <option value={2}>Khusus Shift 2</option>
                      <option value={3}>Khusus Shift 3</option>
                    </SearchableSelect>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                      Default Semua Shift agar langsung muncul di daftar WO teknisi, kecuali dibatasi ke shift tertentu.
                    </p>
                  </div>

                  <div className="pt-1 sm:pt-5">
                    <label className="flex items-start gap-2.5 cursor-pointer select-none rounded-xl border border-amber-400/60 dark:border-[#f59e0b]/40 bg-white/80 dark:bg-[#152033]/80 px-3 py-2.5 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 transition-colors">
                      <input
                        type="checkbox"
                        checked={skipTeknisi}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setSkipTeknisiOverride(checked);
                          if (checked) {
                            setNewAssignTechId('');
                            setNewPicTechIds([]);
                          }
                          setInputDirty(true);
                        }}
                        className="mt-0.5 h-4 w-4 rounded accent-amber-600 dark:accent-[#f59e0b] cursor-pointer shrink-0"
                      />
                      <span className="space-y-0.5">
                        <span className="block text-xs font-semibold text-amber-800 dark:text-amber-300">
                          {isSuperAdmin
                            ? 'Skip Penugasan & Teknisi Pelaksana (Super Admin)'
                            : isAdminRole
                            ? 'Skip Teknisi (Opsional — boleh dikosongkan dulu)'
                            : 'Skip Teknisi Pelaksana WO (Pilih nanti)'}
                        </span>
                        <span className="block text-[10px] text-[#475569] dark:text-slate-400 leading-relaxed">
                          {isSuperAdmin
                            ? 'Tercentang otomatis. WO langsung masuk daftar WO teknisi. Hilangkan centang jika ingin memilih teknisi.'
                            : isAdminRole
                            ? 'Jika tidak dicentang, Admin wajib memilih teknisi. Jika dicentang, WO langsung masuk menu WO teknisi.'
                            : 'Hilangkan centang jika ingin langsung memilih siapa teknisi pelaksananya.'}
                        </span>
                      </span>
                    </label>
                  </div>
                </div>

                {!skipTeknisi && (
                  <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-700/60">
                    <ShiftTechnicianSelector
                      mode="multi"
                      label={
                        isAdminRole
                          ? 'Teknisi Pelaksana WO (Tim Shift Aktif) *'
                          : 'Teknisi Pelaksana WO (Tim Shift Aktif)'
                      }
                      value={newPicTechIds}
                      onChange={(ids) => {
                        setNewPicTechIds(ids);
                        setInputDirty(true);
                      }}
                    />

                    {canApprove && (
                      <div>
                        <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                          Langsung Tugaskan Teknisi (Opsional, Super Admin dikecualikan)
                        </label>
                        <SearchableSelect
                          value={newAssignTechId}
                          onChange={(val) => {
                            setNewAssignTechId(val);
                            setInputDirty(true);
                          }}
                          className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
                        >
                          <option value="">-- Tanpa Penugasan Spesifik (Masuk Daftar WO Teknisi) --</option>
                          {technicians.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.full_name} ({t.department})
                            </option>
                          ))}
                        </SearchableSelect>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Area Foto Permohonan (Foto 1 Wajib, Foto 2 Opsional -> Auto-Center jika kosong) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                    <span>Area Foto Permohonan</span>
                    <MonoCode pill>FR.PMT.13</MonoCode>
                  </p>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {(newFotoUrl ? 1 : 0) + (newFoto2Url ? 1 : 0)}/2 Foto
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-slate-50 dark:bg-[#1e293b]/70 rounded-xl border border-amber-400/50 dark:border-[#f59e0b]/40 p-3 space-y-2">
                    <ImageFileUploader
                      label="Foto 1 Permohonan"
                      filePrefix="wo_req_foto1"
                      currentUrl={newFotoUrl}
                      required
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
                    <input
                      type="text"
                      value={newFoto1Caption}
                      onChange={(e) => {
                        setNewFoto1Caption(e.target.value);
                        setInputDirty(true);
                      }}
                      placeholder="Keterangan Foto 1 (mis. Motor overheat)..."
                      className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-[11px]"
                    />
                  </div>

                  <div className="bg-slate-50 dark:bg-[#1e293b]/70 rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 space-y-2">
                    <ImageFileUploader
                      label="Foto 2 (Opsional)"
                      filePrefix="wo_req_foto2"
                      currentUrl={newFoto2Url}
                      onUploaded={(r) => {
                        setNewFoto2Path(r.storagePath);
                        setNewFoto2Url(r.publicUrl);
                        setInputDirty(true);
                      }}
                      onClear={() => {
                        setNewFoto2Path('');
                        setNewFoto2Url('');
                      }}
                    />
                    <input
                      type="text"
                      value={newFoto2Caption}
                      onChange={(e) => {
                        setNewFoto2Caption(e.target.value);
                        setInputDirty(true);
                      }}
                      placeholder="Keterangan Foto 2 (opsional)..."
                      className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-[11px]"
                    />
                  </div>
                </div>
              </div>

              {/* Area TTD Permohonan (3 Kolom Hybrid Signature Picker) */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                  Tanda Tangan Permohonan Divisi (Hybrid Picker: Master / Simpan Baru / Sekali Pakai)
                </p>
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                  <HybridSignaturePicker
                    label="Pemohon"
                    roleCategory="Pemohon"
                    value={newSigPemohon}
                    onChange={(val) => {
                      setNewSigPemohon(val);
                      if (val.department && val.department.trim()) {
                        setNewDepartemen(val.department.trim());
                      }
                      setInputDirty(true);
                    }}
                    defaultDepartment={newDepartemen}
                    compact
                  />
                  <HybridSignaturePicker
                    label="Head Dept"
                    roleCategory="Head Dept"
                    value={newSigHeadDept}
                    onChange={(val) => {
                      setNewSigHeadDept(val);
                      setInputDirty(true);
                    }}
                    allowSkip
                    compact
                  />
                  <HybridSignaturePicker
                    label="Maintenance (Koor MTC)"
                    roleCategory="Koor Maintenance"
                    value={newSigKoorMtc}
                    onChange={(val) => {
                      setNewSigKoorMtc(val);
                      setInputDirty(true);
                    }}
                    allowSkip
                    defaultDepartment="Maintenance"
                    compact
                  />
                </div>
              </div>

              {(() => {
                const hasTargetObj = Boolean(newAssetId || newObjekNonMesin.trim());
                const hasProblem = Boolean(newProblem.trim());
                const hasFoto1 = Boolean(newFotoUrl);
                const hasPemohonSig = Boolean(newSigPemohon.name.trim() && newSigPemohon.signature_url);
                const woChecks: ReadinessCheckItem[] = [
                  {
                    id: 'obj',
                    label: hasTargetObj ? 'Mesin/Objek' : 'Mesin/Objek kosong',
                    tone: hasTargetObj ? 'done' : 'warning',
                  },
                  {
                    id: 'problem',
                    label: hasProblem ? 'Keluhan' : 'Keluhan kosong',
                    tone: hasProblem ? 'done' : 'warning',
                  },
                  {
                    id: 'foto',
                    label: `Foto ${(newFotoUrl ? 1 : 0) + (newFoto2Url ? 1 : 0)}/2`,
                    tone: hasFoto1 ? 'done' : 'warning',
                  },
                  {
                    id: 'sig',
                    label: hasPemohonSig ? 'TTD Pemohon' : 'TTD Pemohon',
                    tone: hasPemohonSig ? 'done' : 'pending',
                  },
                  {
                    id: 'prio',
                    label: `Prioritas: ${newPriority}`,
                    tone: newPriority === 'Critical' || newPriority === 'High' ? 'warning' : 'info',
                  },
                ];

                return (
                  <StickyFormFooter
                    checks={woChecks}
                    actions={
                      <TactileButton
                        type="submit"
                        variant="gold"
                        disabled={createWoFr13.isPending}
                        icon="disk"
                        iconVariant="sr"
                        className="px-5 py-2 text-xs"
                      >
                        {createWoFr13.isPending ? 'Menyimpan WO...' : 'Simpan WO (FR.PMT.13)'}
                      </TactileButton>
                    }
                  />
                );
              })()}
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
                    className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-300">
                          {wo.wo_number}
                        </span>
                        <StatusBadge tone={priorityTone(wo.priority)} label={wo.priority} />
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">{wo.lokasi_wo}</span>
                      </div>
                      <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                        {wo.master_assets
                          ? `${wo.master_assets.asset_code} — ${wo.master_assets.asset_name}`
                          : wo.objek_non_mesin}
                      </p>
                      <p className="text-xs text-[#475569] dark:text-slate-400">{wo.problem_description}</p>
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
                <EmptyState
                  icon="shield-check"
                  title="Tidak ada WO menunggu persetujuan"
                  description="Semua pengajuan Work Order telah ditinjau atau belum ada permohonan baru."
                />
              )}
            </div>
          )}

          {/* 4. EKSEKUSI & PENYELESAIAN WO */}
          {secView === 'execution' && (
            <div className="space-y-3">
              {workOrders
                .filter(
                  (w) =>
                    ['Open', 'In Progress', 'Waiting Part', 'Kurang TTD'].includes(w.status) &&
                    isItemVisibleInShift(w.target_shift, activeShiftNo, canApprove)
                )
                .map((wo) => (
                  <div
                    key={wo.id}
                    className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 flex flex-wrap items-center justify-between gap-3 shadow-[var(--shadow-luxury-card)]"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-300">
                          {wo.wo_number}
                        </span>
                        <StatusBadge tone={woStatusTone(wo.status)} dot label={wo.status} />
                        <StatusBadge tone={priorityTone(wo.priority)} label={wo.priority} />
                        <StatusBadge
                          tone={wo.target_shift && wo.target_shift > 0 ? 'waspada' : 'neutral'}
                          label={formatTargetShiftLabel(wo.target_shift)}
                        />
                        <span className="text-[11px] font-mono text-[#475569] dark:text-slate-400 tabular-nums">
                          Kerja {wo.menit_kerja}m · Tunggu {wo.menit_tunggu}m
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                        {wo.master_assets
                          ? `${wo.master_assets.asset_code} — ${wo.master_assets.asset_name}`
                          : wo.objek_non_mesin}
                      </p>
                      <p className="text-xs text-[#475569] dark:text-slate-400">{wo.problem_description}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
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
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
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
                    className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-300">
                          {wo.wo_number}
                        </span>
                        <StatusBadge tone="normal" dot label="Done — Siap Verified" />
                      </div>
                      <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                        {wo.master_assets
                          ? `${wo.master_assets.asset_code} — ${wo.master_assets.asset_name}`
                          : wo.objek_non_mesin}
                      </p>
                      <p className="text-xs text-[#475569] dark:text-slate-400">Tindakan: {wo.action_taken}</p>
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
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Belum ada WO berstatus Done yang menunggu verifikasi SPV.
                </div>
              )}
            </div>
          )}

          {/* 5B. PENGATURAN FORM WO DINAMIS */}
          {secView === 'form_settings' && canApprove && <WoFormTemplateSettings />}

          {/* 6. HISTORY & CETAK FR.PMT.13 */}
          {secView === 'history' && (
            <div className="space-y-3">
              <PrintHeader
                title="Riwayat Work Order Maintenance"
                formNo="FR.PMT.13"
                filterInfo={`Status: ${statusFilter === 'all' ? 'Semua' : statusFilter}${search.trim() ? ` · Cari: "${search.trim()}"` : ''} · ${filteredHistory.length} WO`}
              />
              <div className="print:hidden bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                  <div className="relative w-full sm:w-72">
                    <FlaticonIcon name="search" size="sm" className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Cari No WO, kode mesin, atau keluhan"
                      className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <SearchableSelect
                    value={statusFilter}
                    onChange={(val) => setStatusFilter(val as 'all' | WoStatus)}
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
                  </SearchableSelect>
                </div>

                <div className="flex items-center gap-2">
                  <TactileButton
                    variant="secondary"
                    onClick={() => triggerAutoLightPrint()}
                    icon="print"
                    className="px-3.5 py-2 text-xs"
                  >
                    Cetak / PDF
                  </TactileButton>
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
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 text-xs space-y-1.5">
              <p className="text-[#475569] dark:text-slate-400">
                Pelapor: <strong className="text-[#0f172a] dark:text-[#f8fafc]">{qrAssignTarget.nama_pelapor}</strong> ({qrAssignTarget.departemen})
              </p>
              <p className="text-[#0f172a] dark:text-[#f8fafc]">{qrAssignTarget.deskripsi}</p>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Prioritas WO</label>
              <SearchableSelect
                value={qrAssignPriority}
                onChange={(val) => setQrAssignPriority(val as WoPriority)}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="Medium">Medium</option>
                <option value="High">High</option>
                <option value="Critical">Critical</option>
              </SearchableSelect>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1.5">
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
                          ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                          : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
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
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 text-xs space-y-1.5">
              <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                {approvalTarget.master_assets?.asset_name || approvalTarget.objek_non_mesin}
              </p>
              <p className="text-[#475569] dark:text-slate-400">{approvalTarget.problem_description}</p>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1.5">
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
                          ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                          : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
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
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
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
              disabled={completeWoFr13.isPending}
              onClick={handleCompleteSubmit}
              icon="disk"
              iconVariant="sr"
              className="px-5 py-2 text-xs"
            >
              {completeWoFr13.isPending ? 'Menyimpan...' : 'Simpan Penyelesaian & Potong Stok'}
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
                      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                            {execTarget.master_assets
                              ? `${execTarget.master_assets.asset_code} — ${execTarget.master_assets.asset_name}`
                              : execTarget.objek_non_mesin}
                          </span>
                          <StatusBadge tone={priorityTone(execTarget.priority)} label={execTarget.priority} />
                        </div>
                        <p className="text-[#475569] dark:text-slate-400">{execTarget.problem_description}</p>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block">
                            Tindakan Perbaikan *
                          </label>
                          <QuickSnippetChips
                            value={execActionTaken}
                            onChange={(nextVal) => setExecActionTaken(nextVal)}
                          />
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
                            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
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
                              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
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
                              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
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

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                            Tanggal Pelaksanaan *
                          </label>
                          <input
                            type="date"
                            value={execDate}
                            onChange={(e) => setExecDate(e.target.value)}
                            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                            Pelaksanaan (Tim / Shift) *
                          </label>
                          <input
                            type="text"
                            value={execTeam}
                            onChange={(e) => setExecTeam(e.target.value)}
                            placeholder="Contoh: Tim Maintenance Shift 1"
                            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                          />
                        </div>
                      </div>

                      {/* 6 Slot Foto Pelaksanaan (Before 1-2, Action 1-2, After 1-2) */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                            Area Foto Pelaksanaan (Auto-Collapse di PDF jika Foto 2 opsional kosong)
                          </p>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {Object.values(execPhotos).filter((p) => Boolean(p.url)).length}/6 Foto
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                          {(
                            [
                              { slot: 'before_1', label: 'Before 1', required: true },
                              { slot: 'before_2', label: 'Before 2', required: false },
                              { slot: 'action_1', label: 'Action 1', required: true },
                              { slot: 'action_2', label: 'Action 2', required: false },
                              { slot: 'after_1', label: 'After 1', required: true },
                              { slot: 'after_2', label: 'After 2', required: false },
                            ] as const
                          ).map((cfg) => {
                            const cur = execPhotos[cfg.slot] || {
                              url: '',
                              path: '',
                              caption: cfg.label,
                            };
                            return (
                              <div
                                key={cfg.slot}
                                className={`bg-white dark:bg-[#152033] rounded-xl border ${
                                  cfg.required ? 'border-amber-400/50 dark:border-[#f59e0b]/40' : 'border-slate-200 dark:border-slate-700/60'
                                } p-2 space-y-1.5`}
                              >
                                <ImageFileUploader
                                  label={cfg.label}
                                  filePrefix={`wo_${cfg.slot}_${execTarget.wo_number}`}
                                  currentUrl={cur.url}
                                  required={cfg.required}
                                  onUploaded={(r) =>
                                    setExecPhotos((prev) => ({
                                      ...prev,
                                      [cfg.slot]: {
                                        ...cur,
                                        url: r.publicUrl,
                                        path: r.storagePath,
                                      },
                                    }))
                                  }
                                  onClear={() =>
                                    setExecPhotos((prev) => ({
                                      ...prev,
                                      [cfg.slot]: { ...cur, url: '', path: '' },
                                    }))
                                  }
                                />
                                <input
                                  type="text"
                                  value={cur.caption}
                                  onChange={(e) =>
                                    setExecPhotos((prev) => ({
                                      ...prev,
                                      [cfg.slot]: { ...cur, caption: e.target.value },
                                    }))
                                  }
                                  placeholder={`Keterangan ${cfg.label}`}
                                  className="luxury-input w-full px-2 py-1 rounded-lg text-[11px]"
                                />
                              </div>
                            );
                          })}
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
                      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
                        <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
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
                          const stockGuard = evaluateSparepartStockGuard({
                            part: pickedSp,
                            qtyInput: pickPartQty,
                            activeOption: activePickOpt,
                            existingRows: execParts,
                          });

                          const execAssetObj = execTarget?.asset_id
                            ? assets.find((a) => a.id === execTarget.asset_id) || null
                            : null;
                          const woCtx = {
                            assetId: execTarget?.asset_id || null,
                            assetCode: execTarget?.master_assets?.asset_code || null,
                            assetName: execTarget?.master_assets?.asset_name || null,
                            buildingId: execAssetObj?.building_id || null,
                            roomId: execAssetObj?.room_id || null,
                            buildingName: execTarget?.lokasi_wo || null,
                          };
                          const compatParts =
                            woCtx.assetId || woCtx.buildingId || woCtx.roomId || woCtx.buildingName
                              ? spareparts.filter((sp) => isSparepartCompatibleWithContext(sp, woCtx))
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
                                                execTarget?.master_assets?.asset_code ||
                                                'Mesin / Lokasi Ini'
                                              } (${compatParts.length})`,
                                              labelPrefix: '[Kompatibel]',
                                            })
                                          ),
                                          ...otherParts.map((sp) => buildSparepartOption(sp)),
                                        ]
                                      : spareparts.map((sp) => buildSparepartOption(sp))),
                                  ]}
                                  className="luxury-input flex-1 min-w-[200px] px-3 py-2 rounded-xl text-xs"
                                />
                                <input
                                  type="number"
                                  min={0.01}
                                  step="any"
                                  value={pickPartQty}
                                  onChange={(e) => setPickPartQty(e.target.value)}
                                  className={`luxury-input w-20 px-2.5 py-2 rounded-xl text-xs text-center tabular-nums ${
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
                                  className="flex items-center justify-between bg-slate-100 dark:bg-[#1e293b] px-3 py-2 rounded-xl text-xs"
                                >
                                  <span className="text-[#0f172a] dark:text-[#f8fafc]">
                                    <strong className="font-mono text-amber-700 dark:text-amber-300">{sp?.part_code}</strong> ·{' '}
                                    {sp?.part_name}
                                  </span>
                                  <div className="flex items-center gap-3">
                                    <div className="text-right font-mono tabular-nums">
                                      <span className="text-emerald-700 dark:text-emerald-300">
                                        {formatNumberId(ep.qty, 2)} {ep.satuan || sp?.unit}
                                      </span>
                                      {sp && opt && opt.conversion_factor !== 1 && baseDeduct !== null && (
                                        <span className="block text-[10px] text-[#475569] dark:text-slate-400">
                                          → -{formatNumberId(baseDeduct, 2)} {sp.unit}
                                        </span>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExecParts((prev) => prev.filter((_, i) => i !== idx))
                                      }
                                      className="text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 cursor-pointer"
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

                      {/* Hygiene Clearance Checklist (FR.PMT.13) */}
                      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                            Serah Terima — Hygiene Clearance Checklist
                          </p>
                          <span className="text-[10px] text-[#475569] dark:text-slate-400">
                            Yes/Good = V · No = X
                          </span>
                        </div>
                        <div className="divide-y divide-slate-200 dark:divide-slate-700/60 rounded-xl border border-slate-200 dark:border-slate-700/60 overflow-hidden">
                          {execHygiene.map((item, idx) => (
                            <div
                              key={item.id}
                              className="px-3 py-2 bg-slate-100/60 dark:bg-[#1e293b]/60 flex items-center justify-between gap-3 text-xs"
                            >
                              <span className="text-[#0f172a] dark:text-[#f8fafc]">
                                <span className="text-slate-500 dark:text-slate-400 font-mono mr-2">{idx + 1}.</span>
                                {item.label}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExecHygiene((prev) =>
                                      prev.map((x, i) =>
                                        i === idx ? { ...x, value: 'yes' } : x
                                      )
                                    )
                                  }
                                  className={`px-3 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                                    item.value === 'yes'
                                      ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-400/60 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                                  }`}
                                >
                                  Yes/Good (V)
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExecHygiene((prev) =>
                                      prev.map((x, i) =>
                                        i === idx ? { ...x, value: 'no' } : x
                                      )
                                    )
                                  }
                                  className={`px-3 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                                    item.value === 'no'
                                      ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-400/60 text-rose-700 dark:text-rose-300'
                                      : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                                  }`}
                                >
                                  No (X)
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Multi-TTD Teknisi (1-3 Wajib) + QC, User, Koor Maintenance (Boleh di-Skip -> Outstanding Shift) */}
                      <MultiTechnicianSignaturePicker
                        signers={execTekSigners}
                        onChange={setExecTekSigners}
                        maxSigners={3}
                      />

                      <div className="space-y-2">
                        <p className="text-[11px] text-[#475569] dark:text-slate-400">
                          TTD <strong className="text-[#0f172a] dark:text-[#f8fafc]">QC</strong>,{' '}
                          <strong className="text-[#0f172a] dark:text-[#f8fafc]">User</strong>, dan{' '}
                          <strong className="text-[#0f172a] dark:text-[#f8fafc]">Koor Maintenance</strong> boleh di-skip
                          sementara jika belum di lokasi — status WO akan tercatat sebagai{' '}
                          <strong className="text-amber-800 dark:text-amber-300">Outstanding (Pending TTD) Shift {activeShiftNo}</strong>.
                        </p>
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                          <HybridSignaturePicker
                            label="QC"
                            roleCategory="QC"
                            value={execSigQc}
                            onChange={setExecSigQc}
                            allowSkip
                            allowNA
                            defaultDepartment="Quality Control"
                            compact
                          />
                          <HybridSignaturePicker
                            label="User"
                            roleCategory="User"
                            value={execSigUser}
                            onChange={setExecSigUser}
                            allowSkip
                            allowNA
                            defaultDepartment={execTarget.departemen || ''}
                            compact
                          />
                          <HybridSignaturePicker
                            label="Koor Maintenance"
                            roleCategory="Koor Maintenance"
                            value={execSigKoor}
                            onChange={setExecSigKoor}
                            allowSkip
                            allowNA
                            defaultDepartment="Maintenance"
                            compact
                          />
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
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 text-xs space-y-1.5">
              <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                {closingTarget.master_assets?.asset_name || closingTarget.objek_non_mesin}
              </p>
              <p className="text-[#475569] dark:text-slate-400">Tindakan: {closingTarget.action_taken}</p>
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
