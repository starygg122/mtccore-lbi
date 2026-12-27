import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityLogFr43,
  ActivityOutstandingRecord,
  BagianDept,
  useActiveShiftHandoverBanners,
  useActivityLogsFr43,
  useActivityOutstandings,
  useDeleteActivityOutstanding,
  useDeletedActivityOutstandings,
  useOverrideOutstandingShift,
  useRestoreActivityOutstanding,
  useSyncMissedOutstandings,
} from '../../hooks/useActivityFr43Queries';
import { useShiftRulesConfig } from '../../hooks/useShiftSecurityQueries';
import { useServerTime } from '../../hooks/useServerTime';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { useTabStore } from '../../stores/useTabStore';
import { isAdminOrSuper, isOperationalRole, isSuperAdmin } from '../../lib/rbac';
import { getErrorMessage } from '../../lib/supabase';
import {
  formatEscalationStatusBadge,
  formatTargetShiftLabel,
  isItemVisibleInShift,
  resolveCurrentOperationalShift,
} from '../../utils/outstandingShiftHelpers';
import { OutstandingEscalationModal } from './OutstandingEscalationModal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { EmptyState } from '../../components/ui/EmptyState';
import { CardGridSkeleton } from '../../components/ui/Skeleton';
import { TableDensityToggle } from '../../components/ui/TableDensityToggle';
import { useEffectiveTableDensity } from '../../stores/useTableDensityStore';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { PrintHeader, triggerAutoLightPrint } from '../../components/ui/PrintHeader';
import {
  copyWhatsAppSummary,
  formatOutstandingActivityWhatsApp,
} from '../../utils/whatsappFormatter';

export const OutstandingWoPlaceholder: React.FC = () => (
  <div className="w-full px-3 sm:px-5 lg:px-6 py-8">
    <EmptyState
      icon="clock"
      title="Outstanding WO — Sedang Dimuat"
      description="Antrean Work Order lintas shift."
    />
  </div>
);

interface OutstandingActivityViewProps {
  embedded?: boolean;
  onContinueInTab?: () => void;
}

export const OutstandingActivityView: React.FC<OutstandingActivityViewProps> = ({
  embedded = false,
  onContinueInTab,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const openTab = useTabStore((s) => s.openTab);
  const setPendingOutstandingContinue = useTabStore((s) => s.setPendingOutstandingContinue);
  const pendingDeepLink = useTabStore((s) => s.pendingDeepLink);
  const setPendingDeepLink = useTabStore((s) => s.setPendingDeepLink);
  const canOperate = isOperationalRole(currentUser?.role);
  const canOverride = isAdminOrSuper(currentUser?.role);
  const isSA = isSuperAdmin(currentUser?.role);
  const sessionShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const { isCompact } = useEffectiveTableDensity();

  const [showDeletedTrash, setShowDeletedTrash] = useState(false);

  const { data: rules = [] } = useShiftRulesConfig();
  const { wibDate, wibTimeShort } = useServerTime(30_000);
  const { data: outstandings = [], isLoading } = useActivityOutstandings();
  const { data: deletedOutstandings = [], isLoading: isLoadingDeleted } =
    useDeletedActivityOutstandings(isSA && showDeletedTrash);
  const { data: activities = [] } = useActivityLogsFr43();
  const { data: handoverBanners = [] } = useActiveShiftHandoverBanners();
  const overrideShift = useOverrideOutstandingShift();
  const deleteOutstanding = useDeleteActivityOutstanding();
  const restoreOutstanding = useRestoreActivityOutstanding();
  const { mutateAsync: syncMissedAsync } = useSyncMissedOutstandings();

  const activeShiftNo = useMemo(
    () => resolveCurrentOperationalShift(rules, wibTimeShort, sessionShiftCode, canOverride),
    [rules, wibTimeShort, sessionShiftCode, canOverride]
  );

  useEffect(() => {
    void syncMissedAsync(false).catch(() => {});
  }, [wibDate, activeShiftNo, syncMissedAsync]);

  const [filterBagian, setFilterBagian] = useState<'all' | BagianDept>('all');
  const [filterShift, setFilterShift] = useState<'all' | '0' | '1' | '2' | '3' | 'reschedule' | 'missed'>('all');
  const [showDone, setShowDone] = useState(false);
  const [editingTargetMap, setEditingTargetMap] = useState<Record<string, number>>({});
  const [escalationTarget, setEscalationTarget] = useState<{
    out: ActivityOutstandingRecord;
    title: string;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    out: ActivityOutstandingRecord;
    title: string;
  } | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  // Konsumsi Deep-Link (?open=outstanding&id=...)
  useEffect(() => {
    if (!pendingDeepLink || pendingDeepLink.open !== 'outstanding' || pendingDeepLink.kind === 'wo') {
      return;
    }
    if (isLoading) return;
    const targetKey = pendingDeepLink.id.trim().toLowerCase();
    const matched = outstandings.find(
      (o) =>
        o.id.toLowerCase() === targetKey ||
        o.outstanding_code.toLowerCase() === targetKey
    );
    if (matched) {
      if (matched.status !== 'Open') setShowDone(true);
      setHighlightedId(matched.id);
      window.setTimeout(() => {
        const el = document.querySelector(`[data-outstanding-act-id="${matched.id}"]`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 150);
      window.setTimeout(() => {
        setHighlightedId((cur) => (cur === matched.id ? null : cur));
      }, 6000);
    }
    setPendingDeepLink(null);
  }, [pendingDeepLink, isLoading, outstandings, setPendingDeepLink]);

  const actMap = useMemo(() => {
    const map = new Map<string, ActivityLogFr43>();
    activities.forEach((a) => map.set(a.id, a));
    return map;
  }, [activities]);

  const handoverById = useMemo(() => {
    const map = new Map<string, (typeof handoverBanners)[number]>();
    handoverBanners.forEach((h) => map.set(h.id, h));
    return map;
  }, [handoverBanners]);

  const chainCountByOut = useMemo(() => {
    const map = new Map<string, ActivityLogFr43[]>();
    activities.forEach((a) => {
      if (!a.outstanding_id) return;
      const arr = map.get(a.outstanding_id) || [];
      arr.push(a);
      map.set(a.outstanding_id, arr);
    });
    return map;
  }, [activities]);

  const allOpenCount = useMemo(
    () => outstandings.filter((o) => o.status === 'Open').length,
    [outstandings]
  );

  const visibleOpenCount = useMemo(
    () =>
      outstandings.filter(
        (o) =>
          o.status === 'Open' &&
          isItemVisibleInShift(o.target_shift, activeShiftNo, canOverride)
      ).length,
    [outstandings, activeShiftNo, canOverride]
  );

  const hiddenByShiftCount = Math.max(0, allOpenCount - visibleOpenCount);

  const filtered = useMemo(() => {
    return outstandings.filter((o) => {
      if (!showDone && o.status !== 'Open') return false;
      if (filterBagian !== 'all' && o.bagian !== filterBagian) return false;

      if (o.status === 'Open' && !isItemVisibleInShift(o.target_shift, activeShiftNo, canOverride)) {
        return false;
      }

      if (canOverride) {
        if (filterShift === '0' && Number(o.target_shift ?? 0) !== 0) return false;
        if (
          (filterShift === '1' || filterShift === '2' || filterShift === '3') &&
          Number(o.target_shift ?? 0) !== Number(filterShift)
        ) {
          return false;
        }
        if (filterShift === 'reschedule' && o.escalation_status !== 'WAITING_ADMIN_RESCHEDULE') {
          return false;
        }
        if (filterShift === 'missed' && o.escalation_status !== 'MISSED') {
          return false;
        }
      }
      return true;
    });
  }, [outstandings, showDone, filterBagian, activeShiftNo, canOverride, filterShift]);

  const handleContinue = (o: ActivityOutstandingRecord, latestAct?: ActivityLogFr43) => {
    const linkedHandover = o.source_handover_id ? handoverById.get(o.source_handover_id) : undefined;
    setPendingOutstandingContinue({
      outstanding_id: o.id,
      outstanding_code: o.outstanding_code,
      parent_activity_id: latestAct?.id || null,
      parent_activity_code:
        latestAct?.activity_code || linkedHandover?.handover_code || o.title || o.outstanding_code,
      parent_date: latestAct?.tanggal || linkedHandover?.tanggal || o.target_operational_date || wibDate,
      parent_shift:
        latestAct?.shift ||
        (Number(o.target_shift) >= 1 ? Number(o.target_shift) : activeShiftNo),
      bagian_dept: latestAct?.bagian_dept || o.bagian || 'Facility',
      area_id: latestAct?.area_id || null,
      room_id: latestAct?.room_id || null,
      room_name: latestAct?.room_name || '',
      asset_id: latestAct?.asset_id || null,
      is_non_machine: latestAct ? latestAct.is_non_machine : o.bagian === 'Facility',
    });

    if (onContinueInTab) {
      onContinueInTab();
      return;
    }

    openTab({
      id: 'tab-act-logbook',
      moduleKey: 'act_logbook',
      title: 'Activity (Logbook Shift)',
      defaultSubTabTitle: 'Input Logbook',
    });
  };

  const handleSaveTargetShift = async (o: ActivityOutstandingRecord) => {
    setNotice(null);
    const nextShift = editingTargetMap[o.id] ?? Number(o.target_shift ?? 0);
    try {
      await overrideShift.mutateAsync({
        outstanding_id: o.id,
        target_shift: nextShift,
        catatan: `Penetapan Target Shift ${formatTargetShiftLabel(nextShift)} oleh ${currentUser?.full_name || 'Admin'}`,
      });
      setNotice({
        type: 'ok',
        text: `Target Shift ${o.outstanding_code} diperbarui menjadi ${formatTargetShiftLabel(nextShift)}.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: getErrorMessage(err, 'Gagal memperbarui Target Shift Outstanding.'),
      });
    }
  };

  const handleConfirmDeleteOutstanding = async () => {
    if (!canOverride || !deleteTarget) return;
    setNotice(null);
    const deletedId = deleteTarget.out.id;
    const targetCode = deleteTarget.out.outstanding_code;
    try {
      await deleteOutstanding.mutateAsync(deletedId);
      setDeleteTarget(null);
      showRealtimeToast(`Item dihapus (${targetCode})`, 'warning', 5000, {
        showProgress: true,
        action: {
          label: 'Urungkan (Undo)',
          onClick: async () => {
            try {
              await restoreOutstanding.mutateAsync(deletedId);
              showRealtimeToast(
                `Item Outstanding ${targetCode} berhasil dikembalikan.`,
                'success',
                2600
              );
            } catch (undoErr) {
              setNotice({
                type: 'err',
                text: getErrorMessage(undoErr, `Gagal mengembalikan ${targetCode}.`),
              });
            }
          },
        },
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: getErrorMessage(err, 'Gagal menghapus item Outstanding.'),
      });
    }
  };

  const handleRestoreOutstanding = async (o: ActivityOutstandingRecord) => {
    if (!isSA) return;
    setNotice(null);
    try {
      await restoreOutstanding.mutateAsync(o.id);
      const msg = `Item Outstanding ${o.outstanding_code} berhasil dipulihkan.`;
      setNotice({ type: 'ok', text: msg });
      showRealtimeToast(msg, 'success', 3000);
    } catch (err) {
      setNotice({
        type: 'err',
        text: getErrorMessage(err, 'Gagal memulihkan item Outstanding.'),
      });
    }
  };

  return (
    <div className={embedded ? 'w-full space-y-4' : 'w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4'}>
      <PrintHeader
        title="Daftar Outstanding Activity Maintenance"
        formNo="FR.PMT.43-OUT"
        filterInfo={
          [
            filterBagian !== 'all' ? `Bagian: ${filterBagian}` : 'Semua Bagian',
            canOverride ? `Filter: ${filterShift}` : `Shift ${activeShiftNo}`,
            showDone ? 'Termasuk Done' : 'Status Open',
            `${filtered.length} item`,
          ].join(' · ')
        }
      />
      <div className="print:hidden bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-2">
            <FlaticonIcon name="triangle-warning" variant="sr" size="md" className="text-amber-700 dark:text-[#f59e0b]" />
            Outstanding: Activity Maintenance
            <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold mieruka-pill-kritis tabular-nums">
              {visibleOpenCount} Open
            </span>
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
            Daftar pekerjaan Temporary, Serah Terima Shift, serta tugas ber-target shift dengan kontrol oper shift &amp; reschedule tanpa penalti KPI.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!canOverride && (
            <div className="px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-2">
              <FlaticonIcon name="clock" size="xs" />
              <span>
                Filter Aktif: <strong>Shift {activeShiftNo}</strong> + Semua Shift
                {hiddenByShiftCount > 0 ? ` (${hiddenByShiftCount} item shift lain tersembunyi)` : ''}
              </span>
            </div>
          )}

          <SearchableSelect
            value={filterBagian}
            onChange={(val) => setFilterBagian(val as 'all' | BagianDept)}
            className="luxury-input px-3 py-1.5 rounded-xl text-xs"
          >
            <option value="all">Semua Bagian</option>
            <option value="Machine">Mesin (Machine)</option>
            <option value="Facility">Fasilitas (Facility)</option>
          </SearchableSelect>

          {canOverride && (
            <SearchableSelect
              value={filterShift}
              onChange={(val) => setFilterShift(val as typeof filterShift)}
              className="luxury-input px-3 py-1.5 rounded-xl text-xs"
            >
              <option value="all">Semua Shift ({allOpenCount})</option>
              <option value="0">Target: Semua Shift</option>
              <option value="1">Target: Shift 1</option>
              <option value="2">Target: Shift 2</option>
              <option value="3">Target: Shift 3</option>
              <option value="reschedule">Butuh Reschedule Admin</option>
              <option value="missed">Missed / Penalti KPI</option>
            </SearchableSelect>
          )}

          <label className="flex items-center gap-1.5 text-xs text-[#475569] dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={showDone}
              onChange={(e) => setShowDone(e.target.checked)}
              className="accent-amber-600 dark:accent-[#f59e0b] rounded cursor-pointer"
            />
            Tampilkan Done
          </label>

          <TableDensityToggle />

          <TactileButton
            variant="secondary"
            icon="print"
            onClick={() => triggerAutoLightPrint()}
            className="px-3 py-1.5 text-xs"
          >
            Cetak / PDF
          </TactileButton>

          {isSA && (
            <button
              type="button"
              onClick={() => setShowDeletedTrash((v) => !v)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                showDeletedTrash
                  ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-400/60 text-rose-700 dark:text-rose-300'
                  : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-rose-400/40'
              }`}
              title="Lihat arsip data yang terhapus (Khusus Super Admin)"
            >
              <FlaticonIcon name="trash" size="xs" />
              <span>Data Terhapus</span>
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs border ${
            notice.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-500/15 border-rose-500/35 text-rose-700 dark:text-rose-300'
          }`}
        >
          {notice.text}
        </div>
      )}

      {showDeletedTrash && isSA ? (
        <div className="space-y-3">
          <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-rose-800 dark:text-rose-200">
            <span className="font-medium">
              Arsip Data Terhapus — Outstanding Activity (Khusus Super Admin)
            </span>
            <button
              type="button"
              onClick={() => setShowDeletedTrash(false)}
              className="text-[11px] font-semibold underline cursor-pointer"
            >
              Kembali ke Daftar Aktif
            </button>
          </div>
          {isLoadingDeleted ? (
            <CardGridSkeleton count={4} lines={3} colsClass="grid-cols-1 lg:grid-cols-2" />
          ) : deletedOutstandings.length === 0 ? (
            <EmptyState
              icon="trash"
              title="Belum ada Data Terhapus"
              description="Item Outstanding Activity yang dihapus (soft delete) akan tampil di sini untuk kebutuhan audit & pemulihan."
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {deletedOutstandings.map((o) => (
                <div
                  key={o.id}
                  className="bg-white dark:bg-[#152033] rounded-2xl border border-rose-200 dark:border-rose-500/30 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-rose-700 dark:text-rose-300">
                          {o.outstanding_code}
                        </span>
                        <StatusBadge tone="kritis" label="Terhapus" />
                      </div>
                      <h4 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-1">
                        {o.title || o.outstanding_code}
                      </h4>
                      <p className="text-[11px] text-[#475569] dark:text-slate-400">
                        {o.bagian} · Dihapus oleh <strong>{o.deleted_by || '-'}</strong> pada{' '}
                        {o.deleted_at ? new Date(o.deleted_at).toLocaleString('id-ID') : '-'}
                      </p>
                    </div>
                    <TactileButton
                      variant="gold"
                      icon="undo"
                      disabled={restoreOutstanding.isPending}
                      onClick={() => void handleRestoreOutstanding(o)}
                      className="px-3 py-1.5 text-xs shrink-0"
                    >
                      Pulihkan
                    </TactileButton>
                  </div>
                  {o.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 rounded-xl p-2.5">
                      {o.description}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : isLoading ? (
        <CardGridSkeleton count={4} lines={3} colsClass="grid-cols-1 lg:grid-cols-2" />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon="check-circle"
          title="Tidak ada Outstanding Activity"
          description={
            !canOverride && hiddenByShiftCount > 0
              ? `Tidak ada tugas Temporary/Serah Terima untuk Shift ${activeShiftNo} saat ini (${hiddenByShiftCount} item ditugaskan ke shift lain).`
              : 'Semua pekerjaan untuk filter saat ini telah berstatus Final atau Done.'
          }
          secondaryActionLabel={
            filterBagian !== 'all' || filterShift !== 'all' ? 'Reset Filter' : undefined
          }
          onSecondaryAction={
            filterBagian !== 'all' || filterShift !== 'all'
              ? () => {
                  setFilterBagian('all');
                  setFilterShift('all');
                }
              : undefined
          }
        />
      ) : (
        <div className={`grid grid-cols-1 lg:grid-cols-2 ${isCompact ? 'gap-2.5' : 'gap-3.5'}`}>
          {filtered.map((o) => {
            const latest = o.latest_activity_id ? actMap.get(o.latest_activity_id) : undefined;
            const linkedHandover = o.source_handover_id
              ? handoverById.get(o.source_handover_id)
              : undefined;
            const chain = chainCountByOut.get(o.id) || [];
            const escBadge = formatEscalationStatusBadge(o.escalation_status);
            const curTarget = editingTargetMap[o.id] ?? Number(o.target_shift ?? 0);
            const isDirtyTarget = curTarget !== Number(o.target_shift ?? 0);

            const displayTitle =
              latest?.nama_mesin ||
              o.title ||
              linkedHandover?.handover_code ||
              o.outstanding_code;
            const displayIssue =
              latest?.issue_text ||
              o.description ||
              linkedHandover?.catatan ||
              '-';

            return (
              <div
                key={o.id}
                data-outstanding-act-id={o.id}
                className={`print-card-item bg-white dark:bg-[#152033] rounded-2xl border ${
                  isCompact ? 'p-3 space-y-2' : 'p-4 space-y-3'
                } transition-colors ${
                  highlightedId === o.id
                    ? 'border-amber-500 ring-2 ring-amber-400/50 dark:ring-[#f59e0b]/45'
                    : 'border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mono-code font-bold text-amber-800 dark:text-amber-300">
                        {o.outstanding_code}
                      </span>
                      <StatusBadge
                        tone={o.status === 'Done' ? 'normal' : 'waspada'}
                        label={o.status}
                      />
                      <StatusBadge
                        tone={o.temporary_sub_status === 'Not Done' ? 'kritis' : 'gold'}
                        icon={false}
                        label={o.temporary_sub_status}
                      />
                      <StatusBadge
                        tone={Number(o.target_shift ?? 0) === 0 ? 'neutral' : 'gold'}
                        icon={false}
                        label={formatTargetShiftLabel(o.target_shift)}
                      />
                      {escBadge && <StatusBadge tone={escBadge.tone} label={escBadge.label} />}
                    </div>
                    <h4 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-1.5">{displayTitle}</h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {o.bagian} ·{' '}
                      {latest
                        ? `${latest.activity_code} · ${latest.tanggal} (Shift ${latest.shift})`
                        : linkedHandover
                        ? `Handover ${linkedHandover.handover_code} · ${linkedHandover.tanggal}`
                        : `Dibuat ${String(o.created_at || '').slice(0, 10)}`}{' '}
                      · Rantai: {chain.length} log
                    </p>
                  </div>
                </div>

                <div className="text-xs text-slate-700 dark:text-slate-200 bg-[#f8fafc] dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 rounded-xl p-3 space-y-1.5">
                  <p>
                    <span className="text-[#475569] dark:text-slate-400">Isu / Catatan:</span> {displayIssue}
                  </p>
                  {latest?.pic_names && (
                    <p className="text-[11px] text-[#475569] dark:text-slate-400">PIC Terakhir: {latest.pic_names}</p>
                  )}
                  {o.escalation_reason && (
                    <p className="text-[11px] text-amber-800 dark:text-amber-300 border-t border-slate-200 dark:border-slate-700/60 pt-1.5">
                      <strong>Kendala / Alasan ({o.escalated_by_name || 'Tim Shift'}):</strong>{' '}
                      {o.escalation_reason}
                    </p>
                  )}
                </div>

                {canOverride && o.status === 'Open' && (
                  <div className="flex flex-wrap items-center gap-2 bg-[#f8fafc] dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 rounded-xl px-3 py-2 text-xs">
                    <span className="text-[11px] text-[#475569] dark:text-slate-400 font-medium">Target Shift:</span>
                    <SearchableSelect
                      value={curTarget}
                      onChange={(val) =>
                        setEditingTargetMap((prev) => ({
                          ...prev,
                          [o.id]: Number(val),
                        }))
                      }
                      className="luxury-input px-2.5 py-1 rounded-lg text-xs"
                    >
                      <option value={0}>Semua Shift</option>
                      <option value={1}>Shift 1</option>
                      <option value={2}>Shift 2</option>
                      <option value={3}>Shift 3</option>
                    </SearchableSelect>
                    <TactileButton
                      variant={isDirtyTarget ? 'gold' : 'secondary'}
                      disabled={!isDirtyTarget || overrideShift.isPending}
                      onClick={() => void handleSaveTargetShift(o)}
                      className="px-3 py-1 text-[11px]"
                    >
                      Simpan Target
                    </TactileButton>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-700/60">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Update: {String(o.updated_at || o.created_at).slice(0, 10)}
                  </span>

                  <div className="print:hidden flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void copyWhatsAppSummary(
                          formatOutstandingActivityWhatsApp(o, latest, linkedHandover)
                        )
                      }
                      title="Copy ringkasan ke WhatsApp"
                      aria-label={`Copy ${o.outstanding_code} ke WhatsApp`}
                      className="luxury-tactile px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 cursor-pointer inline-flex items-center gap-1 text-xs font-semibold"
                    >
                      <FlaticonIcon name="share" size="xs" />
                      <span className="hidden sm:inline">Copy WA</span>
                    </button>
                    {o.status === 'Open' && canOperate && (
                      <>
                        {o.escalation_status !== 'WAITING_ADMIN_RESCHEDULE' && (
                          <TactileButton
                            variant="obsidian"
                            icon="exchange"
                            onClick={() =>
                              setEscalationTarget({
                                out: o,
                                title: `${displayTitle} — ${displayIssue}`,
                              })
                            }
                            className="px-3 py-1.5 text-xs"
                          >
                            Kendala / Oper Shift
                          </TactileButton>
                        )}
                        <TactileButton
                          variant="gold"
                          onClick={() => handleContinue(o, latest)}
                          icon="play"
                          iconVariant="sr"
                          className="px-3.5 py-1.5 text-xs"
                        >
                          Lanjutkan
                        </TactileButton>
                      </>
                    )}
                    {canOverride && (
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteTarget({
                            out: o,
                            title: `${displayTitle} — ${displayIssue}`,
                          })
                        }
                        title="Hapus Outstanding (Admin / Super Admin)"
                        aria-label={`Hapus Outstanding ${o.outstanding_code}`}
                        className="luxury-tactile p-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/25 cursor-pointer inline-flex items-center justify-center"
                      >
                        <FlaticonIcon name="trash" size="xs" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {escalationTarget && (
        <OutstandingEscalationModal
          key={escalationTarget.out.id}
          open={Boolean(escalationTarget)}
          onClose={() => setEscalationTarget(null)}
          itemType="ACTIVITY"
          itemId={escalationTarget.out.id}
          itemCode={escalationTarget.out.outstanding_code}
          itemTitle={escalationTarget.title}
          currentTargetShift={escalationTarget.out.target_shift}
        />
      )}

      {/* Modal Konfirmasi Hapus Permanen (Admin / Super Admin only) */}
      {canOverride && (
        <DraggableModal
          open={Boolean(deleteTarget)}
          onClose={() => setDeleteTarget(null)}
          title="Konfirmasi Hapus Outstanding"
          icon="trash"
          size="sm"
          footer={
            <>
              <TactileButton
                variant="secondary"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-1.5 text-xs"
              >
                Batal
              </TactileButton>
              <TactileButton
                variant="danger"
                icon="trash"
                disabled={deleteOutstanding.isPending}
                onClick={() => void handleConfirmDeleteOutstanding()}
                className="px-3.5 py-1.5 text-xs"
              >
                {deleteOutstanding.isPending ? 'Menghapus...' : 'Hapus Item'}
              </TactileButton>
            </>
          }
        >
          <div className="space-y-2 text-xs text-[#475569] dark:text-slate-300">
            <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Yakin ingin menghapus item Outstanding ini?
            </p>
            {deleteTarget && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 p-3 space-y-1">
                <p className="font-mono font-bold text-rose-700 dark:text-rose-300">
                  {deleteTarget.out.outstanding_code}
                </p>
                <p className="text-[11px] text-[#0f172a] dark:text-slate-200 line-clamp-2">
                  {deleteTarget.title}
                </p>
              </div>
            )}
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Item akan disembunyikan dari daftar aktif (Soft Delete), tercatat otomatis di Audit Log, dan dapat dipulihkan kembali oleh Super Admin bila diperlukan.
            </p>
          </div>
        </DraggableModal>
      )}
    </div>
  );
};
