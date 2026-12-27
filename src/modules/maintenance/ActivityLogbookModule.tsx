import React, { startTransition, useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { shiftNumberToCode, useShiftSessionStore } from '../../store/useShiftSessionStore';
import { isAdminOrSuper, isOperationalRole, isSuperAdmin } from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { useServerTime } from '../../hooks/useServerTime';
import { useShiftRulesConfig } from '../../hooks/useShiftSecurityQueries';
import {
  isItemVisibleInShift,
  resolveCurrentOperationalShift,
} from '../../utils/outstandingShiftHelpers';
import {
  ActivityLogFr43,
  ActivityOutstandingRecord,
  ApprovalStatus,
  BagianDept,
  CompletionStatus,
  useActiveShiftHandoverBanners,
  useActivityLogsFr43,
  useActivityOutstandings,
  useDeleteActivityLogFr43,
  useDeletedActivityLogsFr43,
  useRestoreActivityLogFr43,
  useSuperAdminEditActivity,
} from '../../hooks/useActivityFr43Queries';
import { usePersistedTabSection } from '../../hooks/usePersistedTabSection';
import { getErrorMessage } from '../../lib/supabase';
import { SecondarySidebar, SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge, MierukaStatusTone } from '../../components/ui/StatusBadge';
import { EmptyState } from '../../components/ui/EmptyState';
import { CardGridSkeleton } from '../../components/ui/Skeleton';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { PrintHeader, triggerAutoLightPrint } from '../../components/ui/PrintHeader';
import { AnnouncementsBanner } from '../../components/maintenance/AnnouncementsBanner';
import {
  copyWhatsAppSummary,
  formatActivityWhatsApp,
} from '../../utils/whatsappFormatter';
import { InputLogbookForm } from './InputLogbookForm';
import { SignaturePadModal } from './SignaturePadModal';
import { FrPmt43PdfTemplate } from './FrPmt43PdfTemplate';
import { OutstandingChainModal } from './OutstandingChainModal';
import { OutstandingActivityView } from './OutstandingActivityView';
import { SerahTerimaShift } from './SerahTerimaShift';

interface Props {
  parentTab: WorkspaceTab;
  initialSection?: ActivitySecView;
}

type ActivitySecView = 'dashboard' | 'input' | 'outstanding' | 'handover' | 'history';

function approvalTone(status: ApprovalStatus): MierukaStatusTone {
  if (status === 'Selesai') return 'normal';
  if (status === 'TTD Lengkap') return 'gold';
  if (status === 'TTD Teknisi') return 'waspada';
  return 'neutral';
}

export const ActivityLogbookModule: React.FC<Props> = ({ parentTab, initialSection }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const pendingOutstandingContinue = useTabStore((s) => s.pendingOutstandingContinue);
  const pendingActivitySection = useTabStore((s) => s.pendingActivitySection);
  const setPendingActivitySection = useTabStore((s) => s.setPendingActivitySection);
  const pendingDeepLink = useTabStore((s) => s.pendingDeepLink);
  const setPendingDeepLink = useTabStore((s) => s.setPendingDeepLink);
  const activeShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const pendingDraftToResume = useShiftSessionStore((s) => s.pendingDraftToResume);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const canOperate = isOperationalRole(currentUser?.role);
  const isAdmin = isAdminOrSuper(currentUser?.role);
  const isSA = isSuperAdmin(currentUser?.role);
  const { wibDate, wibTimeShort } = useServerTime(60_000);
  const { data: shiftRules = [] } = useShiftRulesConfig();
  const activeShiftNo = resolveCurrentOperationalShift(
    shiftRules,
    wibTimeShort,
    activeShiftCode,
    isAdmin
  );

  const [showDeletedLogs, setShowDeletedLogs] = useState(false);
  const { data: logs = [], isLoading } = useActivityLogsFr43();
  const { data: deletedLogs = [], isLoading: isLoadingDeletedLogs } = useDeletedActivityLogsFr43(
    isSA && showDeletedLogs
  );
  const { data: outstandings = [] } = useActivityOutstandings();
  const { data: handoverBanners = [] } = useActiveShiftHandoverBanners();
  const silentEdit = useSuperAdminEditActivity();
  const deleteLog = useDeleteActivityLogFr43();
  const restoreLog = useRestoreActivityLogFr43();

  const [secView, setSecView] = usePersistedTabSection<ActivitySecView>(
    parentTab.id,
    pendingOutstandingContinue
      ? 'input'
      : pendingActivitySection?.view || initialSection || 'dashboard',
    ['dashboard', 'input', 'outstanding', 'handover', 'history'] as const
  );
  const [lastPendingOutId, setLastPendingOutId] = useState<string | null>(
    () => pendingOutstandingContinue?.outstanding_id || null
  );
  const [lastSectionNonce, setLastSectionNonce] = useState<number>(
    () => pendingActivitySection?.nonce || 0
  );
  const [secCollapsed, setSecCollapsed] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const actPerm = useModulePermission('act_logbook', secView);
  const inputPerm = actPerm.getSubPerm('input');
  const historyPerm = actPerm.getSubPerm('history');

  // Switch automatically to Input Logbook when user clicks "Lanjutkan" from Outstanding Activity or Draft Banner
  if (
    pendingOutstandingContinue &&
    pendingOutstandingContinue.outstanding_id !== lastPendingOutId
  ) {
    setLastPendingOutId(pendingOutstandingContinue.outstanding_id);
    setSecView('input');
  }
  if (pendingActivitySection && pendingActivitySection.nonce !== lastSectionNonce) {
    setLastSectionNonce(pendingActivitySection.nonce);
    setSecView(pendingActivitySection.view);
    setPendingActivitySection(null);
  }
  useEffect(() => {
    if (pendingDraftToResume?.module === 'activity') {
      setSecView('input');
    }
  }, [pendingDraftToResume, setSecView]);

  // History filters
  const [search, setSearch] = useState('');
  const [filterBagian, setFilterBagian] = useState<'all' | BagianDept>('all');
  const [filterCompletion, setFilterCompletion] = useState<'all' | CompletionStatus>('all');
  const [filterApproval, setFilterApproval] = useState<'all' | ApprovalStatus>('all');

  // Modals / Drawers
  const [signTargetId, setSignTargetId] = useState<string | null>(null);
  const [pdfTarget, setPdfTarget] = useState<ActivityLogFr43 | null>(null);
  const [chainOut, setChainOut] = useState<ActivityOutstandingRecord | null>(null);

  // Silent Edit Drawer (Super Admin only)
  const [editTarget, setEditTarget] = useState<ActivityLogFr43 | null>(null);
  const [editPlanning, setEditPlanning] = useState('');
  const [editIssue, setEditIssue] = useState('');
  const [editDetail, setEditDetail] = useState('');

  // Konfirmasi Hapus History Logbook (Admin & Super Admin only)
  const [deleteLogTarget, setDeleteLogTarget] = useState<ActivityLogFr43 | null>(null);

  const handleConfirmDeleteLog = async () => {
    if (!isAdmin || !deleteLogTarget) return;
    const deletedId = deleteLogTarget.id;
    const code = deleteLogTarget.activity_code;
    try {
      await deleteLog.mutateAsync(deletedId);
      setDeleteLogTarget(null);
      showRealtimeToast(`Item dihapus (${code})`, 'warning', 5000, {
        showProgress: true,
        action: {
          label: 'Urungkan (Undo)',
          onClick: async () => {
            try {
              await restoreLog.mutateAsync(deletedId);
              showRealtimeToast(
                `History Logbook ${code} berhasil dikembalikan.`,
                'success',
                2600
              );
            } catch (undoErr) {
              showRealtimeToast(
                getErrorMessage(undoErr, `Gagal mengembalikan ${code}.`),
                'danger',
                3500
              );
            }
          },
        },
      });
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal menghapus History Logbook.'));
    }
  };

  const handleRestoreLog = async (log: ActivityLogFr43) => {
    if (!isSA) return;
    try {
      await restoreLog.mutateAsync(log.id);
      showRealtimeToast(`History Logbook ${log.activity_code} berhasil dipulihkan.`, 'success', 3000);
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal memulihkan History Logbook.'));
    }
  };

  useEffect(() => {
    setTabDirty(parentTab.id, formDirty);
  }, [formDirty, parentTab.id, setTabDirty]);

  // Konsumsi Deep-Link (?open=activity&id=...)
  useEffect(() => {
    if (!pendingDeepLink || pendingDeepLink.open !== 'activity') return;
    if (isLoading) return;
    const targetId = pendingDeepLink.id.trim().toLowerCase();
    const matched = logs.find(
      (l) =>
        l.id.toLowerCase() === targetId ||
        l.activity_code.toLowerCase() === targetId
    );
    setSecView('history');
    if (matched) {
      setSearch(matched.activity_code);
      setSignTargetId(matched.id);
    } else {
      setSearch(pendingDeepLink.id);
    }
    setPendingDeepLink(null);
  }, [pendingDeepLink, isLoading, logs, setSecView, setPendingDeepLink]);

  const signTarget = useMemo(
    () => (signTargetId ? logs.find((l) => l.id === signTargetId) || null : null),
    [logs, signTargetId]
  );

  const outById = useMemo(() => {
    const map = new Map<string, ActivityOutstandingRecord>();
    outstandings.forEach((o) => map.set(o.id, o));
    return map;
  }, [outstandings]);

  const openOutstandingCount = useMemo(
    () =>
      outstandings.filter(
        (o) =>
          o.status === 'Open' &&
          isItemVisibleInShift(o.target_shift, activeShiftNo, isAdmin)
      ).length,
    [outstandings, activeShiftNo, isAdmin]
  );

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (filterBagian !== 'all' && l.bagian_dept !== filterBagian) return false;
      if (filterCompletion !== 'all' && l.completion_status !== filterCompletion) return false;
      if (filterApproval !== 'all' && l.approval_status !== filterApproval) return false;
      if (!q) return true;
      return (
        l.activity_code.toLowerCase().includes(q) ||
        l.nama_mesin.toLowerCase().includes(q) ||
        l.id_mesin.toLowerCase().includes(q) ||
        l.issue_text.toLowerCase().includes(q) ||
        l.detail_text.toLowerCase().includes(q) ||
        l.pic_names.toLowerCase().includes(q)
      );
    });
  }, [logs, filterBagian, filterCompletion, filterApproval, search]);

  const kpi = useMemo(() => {
    const total = logs.length;
    const selesai = logs.filter((l) => l.approval_status === 'Selesai').length;
    const totalDurasi = logs.reduce((acc, l) => acc + (l.durasi_menit || 0), 0);
    return { total, selesai, totalDurasi };
  }, [logs]);

  const secItems: SecBarItem[] = useMemo(
    () =>
      actPerm.filterSecItems([
        { id: 'dashboard', label: 'Dashboard Activity', icon: 'dashboard-panel', badge: logs.length, badgeTone: 'gold' },
        { id: 'input', label: 'Input Logbook', icon: 'plus', disabled: !canOperate || !inputPerm.create },
        {
          id: 'outstanding',
          label: 'Outstanding Activity',
          icon: 'triangle-warning',
          badge: openOutstandingCount,
          badgeTone: openOutstandingCount > 0 ? 'kritis' : 'normal',
        },
        {
          id: 'handover',
          label: 'Serah Terima Shift',
          icon: 'exchange',
          badge: handoverBanners.length > 0 ? handoverBanners.length : undefined,
          badgeTone: handoverBanners.length > 0 ? 'waspada' : 'neutral',
        },
        { id: 'history', label: 'History Logbook', icon: 'list', badge: filteredLogs.length },
      ]),
    [actPerm, logs.length, canOperate, inputPerm.create, openOutstandingCount, handoverBanners.length, filteredLogs.length]
  );

  const handleSelectSecView = useCallback(
    (id: string) => {
      startTransition(() => {
        setSecView(id as ActivitySecView);
      });
    },
    [setSecView]
  );

  useEffect(() => {
    if (secItems.length > 0 && !secItems.some((it) => it.id === secView)) {
      setSecView(secItems[0].id as ActivitySecView);
    }
  }, [secItems, secView, setSecView]);

  const handleExportExcel = () => {
    const rows = filteredLogs.map((l) => ({
      'No Activity': l.activity_code,
      Tanggal: l.tanggal,
      Shift: l.shift,
      Bagian: l.bagian_dept,
      Mesin: l.is_non_machine ? 'Umum / Non-Mesin' : `${l.id_mesin} - ${l.nama_mesin}`,
      'Jenis Aktivitas': l.activity_types.join(', '),
      PIC: l.pic_names,
      'Durasi (mnt)': l.durasi_menit,
      Issue: l.issue_text,
      Rincian: l.detail_text,
      Status: l.completion_status,
      'Sub Status': l.temporary_sub_status || '-',
      Approval: l.approval_status,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Activity_FR_PMT_43');
    XLSX.writeFile(wb, `MTCCore_Activity_FR43_${wibDate}.xlsx`);
  };

  const columns: VirtualColumn<ActivityLogFr43>[] = useMemo(
    () => [
    {
      key: 'code',
      header: 'No. Activity',
      width: '145px',
      sortValue: (r) => `${r.tanggal || ''} ${r.activity_code}`,
      filterValue: (r) => `${r.activity_code} ${r.tanggal} Shift ${r.shift}`,
      render: (r) => (
        <div>
          <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">{r.activity_code}</span>
          <span className="block text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
            {r.tanggal} · Shift {r.shift} · {r.durasi_menit}m
          </span>
        </div>
      ),
    },
    {
      key: 'mesin',
      header: 'Mesin / Area & Uraian',
      sortValue: (r) => (r.is_non_machine ? 'Umum / Non-Mesin' : r.nama_mesin || r.lokasi || ''),
      filterValue: (r) =>
        `${r.is_non_machine ? 'Umum / Non-Mesin' : r.nama_mesin || ''} ${r.lokasi || ''} ${r.issue_text || ''} ${r.detail_text || ''}`,
      render: (r) => (
        <div>
          <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
            {r.is_non_machine ? 'Umum / Non-Mesin' : r.nama_mesin || r.lokasi || '-'}
          </p>
          <p className="text-[11px] text-[#475569] dark:text-slate-400 line-clamp-1">{r.issue_text || r.detail_text}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '150px',
      sortValue: (r) =>
        `${r.status === 'DRAFT' ? 'DRAFT' : ''} ${r.completion_status} ${r.approval_status}`,
      filterValue: (r) =>
        `${r.status || ''} ${r.completion_status} ${r.temporary_sub_status || ''} ${r.approval_status}`,
      render: (r) => (
        <div className="space-y-1">
          {r.status === 'DRAFT' && (
            <StatusBadge tone="waspada" dot label="DRAFT (Belum Lengkap)" />
          )}
          <StatusBadge
            tone={
              r.completion_status === 'Final'
                ? 'normal'
                : r.temporary_sub_status === 'Not Done'
                ? 'kritis'
                : 'waspada'
            }
            dot
            label={
              r.completion_status === 'Temporary' && r.temporary_sub_status
                ? r.temporary_sub_status
                : r.completion_status
            }
          />
          <StatusBadge tone={approvalTone(r.approval_status)} icon={false} label={r.approval_status} />
        </div>
      ),
    },
    {
      key: 'aksi',
      header: 'Aksi',
      width: '260px',
      align: 'right',
      render: (r) => (
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void copyWhatsAppSummary(formatActivityWhatsApp(r));
            }}
            title="Copy ringkasan ke WhatsApp"
            aria-label={`Copy ${r.activity_code} ke WhatsApp`}
            className="luxury-tactile p-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 cursor-pointer inline-flex items-center justify-center"
          >
            <FlaticonIcon name="share" size="xs" />
          </button>
          {r.outstanding_id && outById.get(r.outstanding_id) && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setChainOut(outById.get(r.outstanding_id!) || null);
              }}
              className="luxury-tactile px-2 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[11px] text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
              title="Lihat Rantai Outstanding"
            >
              Rantai
            </button>
          )}
          {!(
            !isAdmin &&
            r.status === 'DRAFT' &&
            (r.shift_code || shiftNumberToCode(r.shift)) !== activeShiftCode
          ) && historyPerm.edit ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSignTargetId(r.id);
              }}
              className="luxury-tactile px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] font-semibold text-amber-800 dark:text-amber-300 cursor-pointer"
            >
              TTD
            </button>
          ) : (
            <span className="px-2 py-1 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] text-[10px] text-[#475569] dark:text-slate-400">
              Read-Only
            </span>
          )}
          <button
            type="button"
            disabled={r.approval_status === 'Draft'}
            onClick={(e) => {
              e.stopPropagation();
              setPdfTarget(r);
            }}
            className="luxury-tactile px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[11px] text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
            title={
              r.approval_status === 'Draft'
                ? 'Export PDF aktif setelah TTD Teknisi'
                : 'Export PDF FR.PMT.43-00'
            }
          >
            PDF
          </button>
          {isSA && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setEditTarget(r);
                setEditPlanning(r.planning_text);
                setEditIssue(r.issue_text);
                setEditDetail(r.detail_text);
              }}
              className="luxury-tactile px-2 py-1 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] text-[11px] text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
              title="Edit Silent (Super Admin)"
            >
              <FlaticonIcon name="edit" size="xs" />
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDeleteLogTarget(r);
              }}
              title="Hapus History Logbook (Admin / Super Admin)"
              aria-label={`Hapus History Logbook ${r.activity_code}`}
              className="luxury-tactile p-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/25 cursor-pointer inline-flex items-center justify-center"
            >
              <FlaticonIcon name="trash" size="xs" />
            </button>
          )}
        </div>
      ),
    },
  ],
    [outById, isAdmin, activeShiftCode, historyPerm.edit, isSA]
  );

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4">
      <AnnouncementsBanner />

      {/* Banner Informatif Handover Shift Aktif */}
      {handoverBanners.length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-500/15 border border-amber-500/35 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300">
          <div className="flex items-center gap-2 min-w-0">
            <FlaticonIcon name="exchange" variant="sr" size="md" />
            <span className="truncate">
              <strong>Serah Terima Shift Aktif ({handoverBanners.length}):</strong>{' '}
              {handoverBanners[0].catatan}
            </span>
          </div>
          {actPerm.canViewSubMenu('outstanding') && (
            <TactileButton
              variant="obsidian"
              onClick={() => setSecView('outstanding')}
              icon="arrow-right"
              className="px-3 py-1 text-[11px] shrink-0"
            >
              Buka Outstanding ({openOutstandingCount})
            </TactileButton>
          )}
        </div>
      )}

      <div className="flex flex-col lg:flex-row gap-4 items-start">
        <SecondarySidebar
          title="Activity"
          items={secItems}
          activeItemId={secView}
          onSelect={handleSelectSecView}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((c) => !c)}
        />

        <div className="flex-1 min-w-0 w-full space-y-4 @container">
          {secView === 'dashboard' && (
            <div className="space-y-4">
              <PrintHeader
                title="Ringkasan Activity Logbook Maintenance"
                formNo="FR.PMT.43-00"
                filterInfo={`Total ${kpi.total} Activity · ${openOutstandingCount} Outstanding`}
              />
              <div className="grid grid-cols-2 @xl:grid-cols-4 gap-3">
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4">
                  <p className="text-[11px] text-[#475569] dark:text-slate-400">Total Activity</p>
                  <p className="text-2xl font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums mt-1">{kpi.total}</p>
                </div>
                <div
                  onClick={() => setSecView('outstanding')}
                  className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-500/35 p-4 cursor-pointer hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55"
                >
                  <p className="text-[11px] text-amber-800 dark:text-amber-300">Outstanding MTC Aktif</p>
                  <p className="text-2xl font-semibold text-red-700 dark:text-red-300 tabular-nums mt-1">
                    {openOutstandingCount}
                  </p>
                </div>
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4">
                  <p className="text-[11px] text-[#475569] dark:text-slate-400">Approval Selesai</p>
                  <p className="text-2xl font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums mt-1">{kpi.selesai}</p>
                </div>
                <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4">
                  <p className="text-[11px] text-[#475569] dark:text-slate-400">Akumulasi Durasi</p>
                  <p className="text-2xl font-semibold text-amber-700 dark:text-amber-300 tabular-nums mt-1">
                    {kpi.totalDurasi} <span className="text-xs font-normal text-[#475569] dark:text-slate-400">mnt</span>
                  </p>
                </div>
              </div>

              <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">Activity Terbaru (FR.PMT.43-00)</h3>
                  <div className="print:hidden flex items-center gap-2">
                    <TactileButton
                      variant="secondary"
                      onClick={() => triggerAutoLightPrint()}
                      icon="print"
                      className="px-3 py-1.5 text-xs"
                    >
                      Cetak
                    </TactileButton>
                    {canOperate && inputPerm.view && inputPerm.create && (
                      <TactileButton
                        variant="gold"
                        onClick={() => setSecView('input')}
                        icon="plus"
                        iconVariant="sr"
                        className="px-3.5 py-1.5 text-xs"
                      >
                        Input Activity Baru
                      </TactileButton>
                    )}
                  </div>
                </div>
                <div className="space-y-2">
                  {logs.slice(0, 6).map((l) => (
                    <div
                      key={l.id}
                      onClick={() => setSignTargetId(l.id)}
                      className="print-card-item bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 flex flex-wrap items-center justify-between gap-2 cursor-pointer hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-300">
                            {l.activity_code}
                          </span>
                          <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                            {l.is_non_machine ? 'Umum / Non-Mesin' : l.nama_mesin || l.lokasi}
                          </span>
                        </div>
                        <p className="text-xs text-[#475569] dark:text-slate-400 truncate mt-0.5">{l.detail_text || l.issue_text}</p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void copyWhatsAppSummary(formatActivityWhatsApp(l));
                          }}
                          title="Copy ke WhatsApp"
                          aria-label={`Copy ${l.activity_code} ke WhatsApp`}
                          className="print:hidden luxury-tactile p-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 cursor-pointer inline-flex items-center justify-center"
                        >
                          <FlaticonIcon name="share" size="xs" />
                        </button>
                        <StatusBadge tone={approvalTone(l.approval_status)} dot label={l.approval_status} />
                      </div>
                    </div>
                  ))}
                  {logs.length === 0 && (
                    <EmptyState
                      compact
                      icon="memo-pad"
                      title="Belum ada data Activity"
                      description="Mulai catat aktivitas perawatan atau perbaikan shift di menu Input Logbook."
                      actionLabel={canOperate && inputPerm.view && inputPerm.create ? 'Input Activity Baru' : undefined}
                      onAction={
                        canOperate && inputPerm.view && inputPerm.create
                          ? () => setSecView('input')
                          : undefined
                      }
                    />
                  )}
                </div>
              </div>
            </div>
          )}

          {secView === 'input' && inputPerm.view && inputPerm.create && (
            <InputLogbookForm
              onDirtyChange={setFormDirty}
              onSaved={(created) => {
                setSecView(historyPerm.view ? 'history' : 'dashboard');
                setSignTargetId(created.id);
              }}
            />
          )}

          {secView === 'history' && (
            <div className="space-y-3">
              <PrintHeader
                title="History Logbook Activity Maintenance"
                formNo="FR.PMT.43-00"
                filterInfo={
                  [
                    filterBagian !== 'all' ? `Bagian: ${filterBagian}` : 'Semua Bagian',
                    filterCompletion !== 'all' ? `Status: ${filterCompletion}` : '',
                    filterApproval !== 'all' ? `Approval: ${filterApproval}` : '',
                    search.trim() ? `Cari: "${search.trim()}"` : '',
                    `${filteredLogs.length} data`,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                }
              />
              <div className="print:hidden bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <div className="relative w-full sm:w-56">
                    <FlaticonIcon name="search" size="sm" className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Cari No Activity, mesin, PIC"
                      className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <SearchableSelect
                    value={filterBagian}
                    onChange={(val) => setFilterBagian(val as 'all' | BagianDept)}
                    className="luxury-input px-2.5 py-2 rounded-xl text-xs"
                  >
                    <option value="all">Semua Bagian</option>
                    <option value="Machine">Machine</option>
                    <option value="Facility">Facility</option>
                  </SearchableSelect>
                  <SearchableSelect
                    value={filterCompletion}
                    onChange={(val) => setFilterCompletion(val as 'all' | CompletionStatus)}
                    className="luxury-input px-2.5 py-2 rounded-xl text-xs"
                  >
                    <option value="all">Final &amp; Temporary</option>
                    <option value="Final">Final</option>
                    <option value="Temporary">Temporary</option>
                  </SearchableSelect>
                  <SearchableSelect
                    value={filterApproval}
                    onChange={(val) => setFilterApproval(val as 'all' | ApprovalStatus)}
                    className="luxury-input px-2.5 py-2 rounded-xl text-xs"
                  >
                    <option value="all">Semua Approval</option>
                    <option value="Draft">Draft</option>
                    <option value="TTD Teknisi">TTD Teknisi</option>
                    <option value="TTD Lengkap">TTD Lengkap</option>
                    <option value="Selesai">Selesai</option>
                  </SearchableSelect>
                </div>

                <div className="flex items-center gap-2">
                  {isSA && (
                    <button
                      type="button"
                      onClick={() => setShowDeletedLogs((v) => !v)}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold border cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                        showDeletedLogs
                          ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-400/60 text-rose-700 dark:text-rose-300'
                          : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-rose-400/40'
                      }`}
                      title="Lihat arsip History Logbook yang terhapus (Khusus Super Admin)"
                    >
                      <FlaticonIcon name="trash" size="xs" />
                      <span>Data Terhapus</span>
                    </button>
                  )}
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

              {showDeletedLogs && isSA ? (
                <div className="space-y-3">
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-rose-800 dark:text-rose-200">
                    <span className="font-medium">
                      Arsip Data Terhapus — History Logbook (Khusus Super Admin)
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowDeletedLogs(false)}
                      className="text-[11px] font-semibold underline cursor-pointer"
                    >
                      Kembali ke History Aktif
                    </button>
                  </div>
                  {isLoadingDeletedLogs ? (
                    <CardGridSkeleton count={3} lines={2} colsClass="grid-cols-1" />
                  ) : deletedLogs.length === 0 ? (
                    <EmptyState
                      compact
                      icon="trash"
                      title="Belum ada History Logbook yang terhapus"
                      description="Logbook yang dihapus secara lunak (soft delete) akan muncul di arsip ini."
                    />
                  ) : (
                    <div className="space-y-2.5">
                      {deletedLogs.map((log) => (
                        <div
                          key={log.id}
                          className="bg-white dark:bg-[#152033] rounded-2xl border border-rose-200 dark:border-rose-500/30 p-3.5 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-xs font-bold text-rose-700 dark:text-rose-300">
                                {log.activity_code}
                              </span>
                              <StatusBadge tone="kritis" label="Terhapus" />
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                {log.tanggal} · Shift {log.shift} · {log.bagian_dept}
                              </span>
                            </div>
                            <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                              {log.is_non_machine ? 'Umum / Non-Mesin' : log.nama_mesin || log.lokasi || '-'}
                            </p>
                            <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate">
                              {log.issue_text || log.detail_text || '-'}
                            </p>
                            <p className="text-[11px] text-rose-700 dark:text-rose-300">
                              Dihapus oleh <strong>{log.deleted_by || '-'}</strong> pada{' '}
                              {log.deleted_at ? new Date(log.deleted_at).toLocaleString('id-ID') : '-'}
                            </p>
                          </div>
                          <TactileButton
                            variant="gold"
                            icon="undo"
                            disabled={restoreLog.isPending}
                            onClick={() => void handleRestoreLog(log)}
                            className="px-3 py-1.5 text-xs shrink-0"
                          >
                            Pulihkan
                          </TactileButton>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <VirtualTable
                  data={filteredLogs}
                  columns={columns}
                  getRowKey={(r) => r.id}
                  isLoading={isLoading}
                  emptyIcon="memo-pad"
                  emptyTitle="Belum ada riwayat Activity FR.PMT.43-00"
                  emptyDescription={
                    search.trim() ||
                    filterBagian !== 'all' ||
                    filterCompletion !== 'all' ||
                    filterApproval !== 'all'
                      ? 'Tidak ada logbook yang cocok dengan filter aktif saat ini.'
                      : 'Data logbook shift yang tersimpan akan ditampilkan di tabel ini.'
                  }
                  emptyActionLabel={
                    search.trim() ||
                    filterBagian !== 'all' ||
                    filterCompletion !== 'all' ||
                    filterApproval !== 'all'
                      ? 'Reset Filter'
                      : undefined
                  }
                  onEmptyAction={
                    search.trim() ||
                    filterBagian !== 'all' ||
                    filterCompletion !== 'all' ||
                    filterApproval !== 'all'
                      ? () => {
                          setSearch('');
                          setFilterBagian('all');
                          setFilterCompletion('all');
                          setFilterApproval('all');
                        }
                      : undefined
                  }
                  onRowClick={(r) => setSignTargetId(r.id)}
                />
              )}
            </div>
          )}

          {secView === 'outstanding' && (
            <OutstandingActivityView
              embedded
              onContinueInTab={() => setSecView('input')}
            />
          )}

          {secView === 'handover' && (
            <SerahTerimaShift onOpenOutstanding={() => setSecView('outstanding')} />
          )}
        </div>
      </div>

      {/* Modal TTD 6 Tingkat & Checklist QC */}
      <SignaturePadModal
        open={Boolean(signTarget)}
        onClose={() => setSignTargetId(null)}
        activity={signTarget}
      />

      {/* Modal Export PDF 1 Halaman FR.PMT.43-00 */}
      <FrPmt43PdfTemplate
        open={Boolean(pdfTarget)}
        onClose={() => setPdfTarget(null)}
        activity={pdfTarget}
      />

      {/* Modal Rantai Outstanding */}
      <OutstandingChainModal
        open={Boolean(chainOut)}
        onClose={() => setChainOut(null)}
        outstanding={chainOut}
        chainActivities={chainOut ? logs.filter((l) => l.outstanding_id === chainOut.id) : []}
        onPrintPdf={(act) => setPdfTarget(act)}
        onOpenSign={(act) => setSignTargetId(act.id)}
      />

      {/* Modal Silent Edit Super Admin */}
      <DraggableModal
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={editTarget ? `Edit Activity · ${editTarget.activity_code}` : ''}
        icon="edit"
        size="md"
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setEditTarget(null)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={silentEdit.isPending}
              onClick={async () => {
                if (!editTarget) return;
                await silentEdit.mutateAsync({
                  activity_id: editTarget.id,
                  patch: {
                    planning_text: editPlanning,
                    issue_text: editIssue,
                    detail_text: editDetail,
                  },
                });
                setEditTarget(null);
              }}
              icon="disk"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              Simpan Perubahan
            </TactileButton>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Planning</label>
            <textarea
              rows={2}
              value={editPlanning}
              onChange={(e) => setEditPlanning(e.target.value)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Issue &amp; Kondisi Sebelumnya</label>
            <textarea
              rows={3}
              value={editIssue}
              onChange={(e) => setEditIssue(e.target.value)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Rincian Aktivitas &amp; Kondisi Setelahnya</label>
            <textarea
              rows={3}
              value={editDetail}
              onChange={(e) => setEditDetail(e.target.value)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
        </div>
      </DraggableModal>

      {/* Modal Konfirmasi Hapus Permanen History Logbook (Admin & Super Admin only) */}
      {isAdmin && (
        <DraggableModal
          open={Boolean(deleteLogTarget)}
          onClose={() => setDeleteLogTarget(null)}
          title="Konfirmasi Hapus History Logbook"
          icon="trash"
          size="sm"
          footer={
            <>
              <TactileButton
                variant="secondary"
                onClick={() => setDeleteLogTarget(null)}
                className="px-3.5 py-1.5 text-xs"
              >
                Batal
              </TactileButton>
              <TactileButton
                variant="danger"
                icon="trash"
                disabled={deleteLog.isPending}
                onClick={() => void handleConfirmDeleteLog()}
                className="px-3.5 py-1.5 text-xs"
              >
                {deleteLog.isPending ? 'Menghapus...' : 'Hapus Logbook'}
              </TactileButton>
            </>
          }
        >
          <div className="space-y-2 text-xs text-[#475569] dark:text-slate-300">
            <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Yakin ingin menghapus baris History Logbook ini?
            </p>
            {deleteLogTarget && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 p-3 space-y-1">
                <p className="font-mono font-bold text-rose-700 dark:text-rose-300">
                  {deleteLogTarget.activity_code} · {deleteLogTarget.tanggal} (Shift {deleteLogTarget.shift})
                </p>
                <p className="text-[11px] text-[#0f172a] dark:text-slate-200 line-clamp-2">
                  {deleteLogTarget.is_non_machine
                    ? 'Umum / Non-Mesin'
                    : deleteLogTarget.nama_mesin || deleteLogTarget.lokasi || '-'}{' '}
                  — {deleteLogTarget.issue_text || deleteLogTarget.detail_text || '-'}
                </p>
              </div>
            )}
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Data akan dipindahkan ke arsip Data Terhapus (Soft Delete), tercatat di Audit Log, dan dapat dipulihkan kembali oleh Super Admin.
            </p>
          </div>
        </DraggableModal>
      )}
    </div>
  );
};
