import React, { useEffect, useMemo, useState } from 'react';
import {
  useDeleteWorkOrder,
  useDeletedWorkOrders,
  useRestoreWorkOrder,
  useUpdateWoTargetShift,
  useWorkOrdersV4,
  type WorkOrderV4,
} from '../../hooks/useMaintenanceQueries';
import { useSyncMissedOutstandings } from '../../hooks/useActivityFr43Queries';
import { useShiftRulesConfig } from '../../hooks/useShiftSecurityQueries';
import { useServerTime } from '../../hooks/useServerTime';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { useTabStore } from '../../stores/useTabStore';
import { isAdminOrSuper, isOperationalRole, isSuperAdmin } from '../../lib/rbac';
import { getErrorMessage } from '../../lib/supabase';
import {
  WORK_ORDER_OUTSTANDING_STATUSES,
  formatEscalationStatusBadge,
  formatTargetShiftLabel,
  isItemVisibleInShift,
  resolveCurrentOperationalShift,
} from '../../utils/outstandingShiftHelpers';
import { OutstandingEscalationModal } from './OutstandingEscalationModal';
import { WoPendingSignatureModal } from '../wo/WoPendingSignatureModal';
import { getWoPendingSignatureLabels } from '../../hooks/useWoFr13Queries';
import { EmptyState } from '../../components/ui/EmptyState';
import { CardGridSkeleton } from '../../components/ui/Skeleton';
import { TableDensityToggle } from '../../components/ui/TableDensityToggle';
import { useEffectiveTableDensity } from '../../stores/useTableDensityStore';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { StatusBadge, type MierukaStatusTone } from '../../components/ui/StatusBadge';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { PrintHeader, triggerAutoLightPrint } from '../../components/ui/PrintHeader';
import {
  copyWhatsAppSummary,
  formatOutstandingWoWhatsApp,
} from '../../utils/whatsappFormatter';

function woStatusTone(status: string): MierukaStatusTone {
  switch (status) {
    case 'Approval':
      return 'gold';
    case 'Waiting Part':
      return 'waspada';
    case 'Kurang TTD':
      return 'kritis';
    case 'In Progress':
      return 'normal';
    default:
      return 'neutral';
  }
}

interface OutstandingWoViewProps {
  embedded?: boolean;
  onProcessWoInTab?: () => void;
}

export const OutstandingWoView: React.FC<OutstandingWoViewProps> = ({
  embedded = false,
  onProcessWoInTab,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const openTab = useTabStore((s) => s.openTab);
  const pendingDeepLink = useTabStore((s) => s.pendingDeepLink);
  const setPendingDeepLink = useTabStore((s) => s.setPendingDeepLink);
  const canOperate = isOperationalRole(currentUser?.role);
  const canAdmin = isAdminOrSuper(currentUser?.role);
  const isSA = isSuperAdmin(currentUser?.role);
  const sessionShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const { isCompact } = useEffectiveTableDensity();

  const [showDeletedWos, setShowDeletedWos] = useState(false);

  const { data: rules = [] } = useShiftRulesConfig();
  const { wibDate, wibTimeShort } = useServerTime(30_000);
  const { data: workOrders = [], isLoading } = useWorkOrdersV4();
  const { data: deletedWos = [], isLoading: isLoadingDeletedWos } = useDeletedWorkOrders(
    isSA && showDeletedWos
  );
  const updateTargetShift = useUpdateWoTargetShift();
  const deleteWorkOrder = useDeleteWorkOrder();
  const restoreWorkOrder = useRestoreWorkOrder();
  const { mutateAsync: syncMissedAsync } = useSyncMissedOutstandings();

  const activeShiftNo = useMemo(
    () => resolveCurrentOperationalShift(rules, wibTimeShort, sessionShiftCode, canAdmin),
    [rules, wibTimeShort, sessionShiftCode, canAdmin]
  );

  useEffect(() => {
    void syncMissedAsync(false).catch(() => {});
  }, [wibDate, activeShiftNo, syncMissedAsync]);

  const [search, setSearch] = useState('');
  const [filterShift, setFilterShift] = useState<
    'all' | 'pending_ttd' | '0' | '1' | '2' | '3' | 'reschedule' | 'missed'
  >('all');
  const [editingTargetMap, setEditingTargetMap] = useState<Record<string, number>>({});
  const [escalationTarget, setEscalationTarget] = useState<WorkOrderV4 | null>(null);
  const [pendingSigTarget, setPendingSigTarget] = useState<WorkOrderV4 | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorkOrderV4 | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  // Konsumsi Deep-Link (?open=outstanding&kind=wo&id=...)
  useEffect(() => {
    if (!pendingDeepLink || pendingDeepLink.open !== 'outstanding' || pendingDeepLink.kind !== 'wo') {
      return;
    }
    if (isLoading) return;
    const targetKey = pendingDeepLink.id.trim().toLowerCase();
    const matched = workOrders.find(
      (w) =>
        w.id.toLowerCase() === targetKey ||
        w.wo_number.toLowerCase() === targetKey
    );
    if (matched) {
      setSearch(matched.wo_number);
      setHighlightedId(matched.id);
      window.setTimeout(() => {
        const el = document.querySelector(`[data-outstanding-wo-id="${matched.id}"]`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 150);
      window.setTimeout(() => {
        setHighlightedId((cur) => (cur === matched.id ? null : cur));
      }, 6000);
    } else {
      setSearch(pendingDeepLink.id);
    }
    setPendingDeepLink(null);
  }, [pendingDeepLink, isLoading, workOrders, setPendingDeepLink]);

  const allOutstandingWos = useMemo(
    () => workOrders.filter((w) => WORK_ORDER_OUTSTANDING_STATUSES.has(w.status)),
    [workOrders]
  );

  const visibleShiftWos = useMemo(
    () =>
      allOutstandingWos.filter((w) =>
        isItemVisibleInShift(w.target_shift, activeShiftNo, canAdmin)
      ),
    [allOutstandingWos, activeShiftNo, canAdmin]
  );

  const hiddenByShiftCount = Math.max(0, allOutstandingWos.length - visibleShiftWos.length);

  const pendingTtdCount = useMemo(
    () => visibleShiftWos.filter((w) => w.status === 'Kurang TTD').length,
    [visibleShiftWos]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleShiftWos.filter((w) => {
      if (filterShift === 'pending_ttd' && w.status !== 'Kurang TTD') return false;
      if (canAdmin) {
        if (filterShift === '0' && Number(w.target_shift ?? 0) !== 0) return false;
        if (
          (filterShift === '1' || filterShift === '2' || filterShift === '3') &&
          Number(w.outstanding_shift ?? w.target_shift ?? 0) !== Number(filterShift)
        ) {
          return false;
        }
        if (filterShift === 'reschedule' && w.escalation_status !== 'WAITING_ADMIN_RESCHEDULE') {
          return false;
        }
        if (filterShift === 'missed' && w.escalation_status !== 'MISSED') {
          return false;
        }
      }
      if (!q) return true;
      return (
        w.wo_number.toLowerCase().includes(q) ||
        w.problem_description.toLowerCase().includes(q) ||
        w.departemen.toLowerCase().includes(q) ||
        w.lokasi_wo.toLowerCase().includes(q) ||
        (w.master_assets?.asset_name || '').toLowerCase().includes(q) ||
        (w.master_assets?.asset_code || '').toLowerCase().includes(q)
      );
    });
  }, [visibleShiftWos, canAdmin, filterShift, search]);

  const waitingRescheduleCount = useMemo(
    () => allOutstandingWos.filter((w) => w.escalation_status === 'WAITING_ADMIN_RESCHEDULE').length,
    [allOutstandingWos]
  );
  const missedCount = useMemo(
    () => allOutstandingWos.filter((w) => w.escalation_status === 'MISSED').length,
    [allOutstandingWos]
  );

  const handleSaveTargetShift = async (w: WorkOrderV4) => {
    setNotice(null);
    const nextShift = editingTargetMap[w.id] ?? Number(w.target_shift ?? 0);
    try {
      await updateTargetShift.mutateAsync({
        wo_id: w.id,
        target_shift: nextShift,
        target_date: nextShift === 0 ? null : wibDate,
      });
      setNotice({
        type: 'ok',
        text: `Target Shift ${w.wo_number} diperbarui ke ${formatTargetShiftLabel(nextShift)}.`,
      });
    } catch (err) {
      setNotice({ type: 'err', text: getErrorMessage(err, 'Gagal memperbarui Target Shift WO.') });
    }
  };

  const handleConfirmDeleteWo = async () => {
    if (!canAdmin || !deleteTarget) return;
    setNotice(null);
    const deletedId = deleteTarget.id;
    const woNo = deleteTarget.wo_number;
    try {
      await deleteWorkOrder.mutateAsync(deletedId);
      setDeleteTarget(null);
      showRealtimeToast(`Item dihapus (${woNo})`, 'warning', 5000, {
        showProgress: true,
        action: {
          label: 'Urungkan (Undo)',
          onClick: async () => {
            try {
              await restoreWorkOrder.mutateAsync(deletedId);
              showRealtimeToast(
                `Work Order ${woNo} berhasil dikembalikan.`,
                'success',
                2600
              );
            } catch (undoErr) {
              setNotice({
                type: 'err',
                text: getErrorMessage(undoErr, `Gagal mengembalikan ${woNo}.`),
              });
            }
          },
        },
      });
    } catch (err) {
      setNotice({ type: 'err', text: getErrorMessage(err, 'Gagal menghapus Work Order.') });
    }
  };

  const handleRestoreWo = async (wo: { id: string; wo_number: string }) => {
    if (!isSA) return;
    setNotice(null);
    try {
      await restoreWorkOrder.mutateAsync(wo.id);
      const msg = `Work Order ${wo.wo_number} berhasil dipulihkan.`;
      setNotice({ type: 'ok', text: msg });
      showRealtimeToast(msg, 'success', 3000);
    } catch (err) {
      setNotice({ type: 'err', text: getErrorMessage(err, 'Gagal memulihkan Work Order.') });
    }
  };

  return (
    <div className={embedded ? 'w-full space-y-4' : 'w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4'}>
      <PrintHeader
        title="Daftar Outstanding Work Order (WO)"
        formNo="FR.PMT.13-OUT"
        filterInfo={
          [
            canAdmin ? `Filter: ${filterShift}` : `Shift ${activeShiftNo}`,
            search.trim() ? `Cari: "${search.trim()}"` : '',
            `${filtered.length} WO aktif`,
          ]
            .filter(Boolean)
            .join(' · ')
        }
      />
      <div className="print:hidden bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-2">
            <FlaticonIcon name="wrench" size="md" className="text-amber-700 dark:text-amber-300" />
            Outstanding: Work Order (WO)
            <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold mieruka-pill-kritis tabular-nums">
              {visibleShiftWos.length} Aktif
            </span>
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
            Antrean Work Order aktif (Approval, Open, In Progress, Waiting Part, Kurang TTD) dengan filter Target Shift &amp; eskalasi kendala tanpa penalti KPI.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!canAdmin && (
            <div className="px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-2">
              <FlaticonIcon name="clock" size="xs" />
              <span>
                Filter Aktif: <strong>Shift {activeShiftNo}</strong> + Semua Shift
                {hiddenByShiftCount > 0 ? ` (${hiddenByShiftCount} item shift lain tersembunyi)` : ''}
              </span>
            </div>
          )}
          <div className="relative">
            <FlaticonIcon name="search" size="xs" className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari no. WO, mesin, kendala..."
              className="luxury-input pl-8 pr-3 py-1.5 rounded-xl text-xs w-56"
            />
          </div>
          <button
            type="button"
            onClick={() =>
              setFilterShift((cur) => (cur === 'pending_ttd' ? 'all' : 'pending_ttd'))
            }
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
              filterShift === 'pending_ttd'
                ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-400/50 text-rose-700 dark:text-rose-300'
                : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-rose-400/40'
            }`}
          >
            Pending TTD ({pendingTtdCount})
          </button>
          {canAdmin && (
            <SearchableSelect
              value={filterShift}
              onChange={(val) => setFilterShift(val as typeof filterShift)}
              className="luxury-input px-3 py-1.5 rounded-xl text-xs"
            >
              <option value="all">Semua WO ({allOutstandingWos.length})</option>
              <option value="pending_ttd">Outstanding Pending TTD ({pendingTtdCount})</option>
              <option value="0">Target: Semua Shift</option>
              <option value="1">Outstanding / Target: Shift 1</option>
              <option value="2">Outstanding / Target: Shift 2</option>
              <option value="3">Outstanding / Target: Shift 3</option>
              <option value="reschedule">Butuh Reschedule Admin ({waitingRescheduleCount})</option>
              <option value="missed">Missed / Penalti KPI ({missedCount})</option>
            </SearchableSelect>
          )}
          <TactileButton
            variant="secondary"
            icon="print"
            onClick={() => triggerAutoLightPrint()}
            className="px-3 py-1.5 text-xs"
          >
            Cetak / PDF
          </TactileButton>
          <TableDensityToggle />
          {isSA && (
            <button
              type="button"
              onClick={() => setShowDeletedWos((v) => !v)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                showDeletedWos
                  ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-400/60 text-rose-700 dark:text-rose-300'
                  : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-rose-400/40'
              }`}
              title="Lihat arsip Work Order yang terhapus (Khusus Super Admin)"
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

      {showDeletedWos && isSA ? (
        <div className="space-y-3">
          <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-rose-800 dark:text-rose-200">
            <span className="font-medium">
              Arsip Data Terhapus — Work Order (Khusus Super Admin)
            </span>
            <button
              type="button"
              onClick={() => setShowDeletedWos(false)}
              className="text-[11px] font-semibold underline cursor-pointer"
            >
              Kembali ke Daftar Aktif
            </button>
          </div>
          {isLoadingDeletedWos ? (
            <CardGridSkeleton count={4} lines={3} colsClass="grid-cols-1 lg:grid-cols-2" />
          ) : deletedWos.length === 0 ? (
            <EmptyState
              icon="trash"
              title="Belum ada Work Order Terhapus"
              description="Work Order yang dihapus (soft delete) akan tampil di sini untuk kebutuhan audit & pemulihan."
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {deletedWos.map((w) => (
                <div
                  key={w.id}
                  className="bg-white dark:bg-[#152033] rounded-2xl border border-rose-200 dark:border-rose-500/30 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-rose-700 dark:text-rose-300">
                          {w.wo_number}
                        </span>
                        <StatusBadge tone="kritis" label="Terhapus" />
                        <StatusBadge tone="neutral" label={w.status} />
                      </div>
                      <h4 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-1 truncate">
                        {w.master_assets?.asset_name || w.objek_non_mesin || w.wo_number}
                      </h4>
                      <p className="text-[11px] text-[#475569] dark:text-slate-400">
                        Dihapus oleh <strong>{w.deleted_by || '-'}</strong> pada{' '}
                        {w.deleted_at ? new Date(w.deleted_at).toLocaleString('id-ID') : '-'}
                      </p>
                    </div>
                    <TactileButton
                      variant="gold"
                      icon="undo"
                      disabled={restoreWorkOrder.isPending}
                      onClick={() => void handleRestoreWo(w)}
                      className="px-3 py-1.5 text-xs shrink-0"
                    >
                      Pulihkan
                    </TactileButton>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 rounded-xl p-2.5 line-clamp-2">
                    {w.problem_description || '-'}
                  </p>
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
          title="Tidak ada Outstanding Work Order"
          description={
            !canAdmin && hiddenByShiftCount > 0
              ? `Tidak ada WO untuk Shift ${activeShiftNo} saat ini (${hiddenByShiftCount} WO ditugaskan ke shift lain).`
              : 'Seluruh Work Order aktif untuk filter ini sudah selesai atau dijadwalkan.'
          }
          secondaryActionLabel={
            search.trim() || filterShift !== 'all' ? 'Reset Filter' : undefined
          }
          onSecondaryAction={
            search.trim() || filterShift !== 'all'
              ? () => {
                  setSearch('');
                  setFilterShift('all');
                }
              : undefined
          }
        />
      ) : (
        <div className={`grid grid-cols-1 lg:grid-cols-2 ${isCompact ? 'gap-2.5' : 'gap-3.5'}`}>
          {filtered.map((w) => {
            const escBadge = formatEscalationStatusBadge(w.escalation_status);
            const curTarget = editingTargetMap[w.id] ?? Number(w.target_shift ?? 0);
            const isDirtyTarget = curTarget !== Number(w.target_shift ?? 0);

            return (
              <div
                key={w.id}
                data-outstanding-wo-id={w.id}
                className={`print-card-item bg-white dark:bg-[#152033] rounded-2xl border ${
                  isCompact ? 'p-3 space-y-2' : 'p-4 space-y-3'
                } transition-colors ${
                  highlightedId === w.id
                    ? 'border-amber-500 ring-2 ring-amber-400/50 dark:ring-[#f59e0b]/45'
                    : 'border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mono-code font-bold text-amber-800 dark:text-amber-300">
                        {w.wo_number}
                      </span>
                      <StatusBadge tone={woStatusTone(w.status)} label={w.status === 'Kurang TTD' ? 'Outstanding (Pending TTD)' : w.status} />
                      {w.outstanding_shift ? (
                        <StatusBadge
                          tone="waspada"
                          icon={false}
                          label={`Outstanding Shift ${w.outstanding_shift}`}
                        />
                      ) : (
                        <StatusBadge
                          tone={Number(w.target_shift ?? 0) === 0 ? 'neutral' : 'gold'}
                          icon={false}
                          label={formatTargetShiftLabel(w.target_shift)}
                        />
                      )}
                      {w.status === 'Kurang TTD' &&
                        getWoPendingSignatureLabels(w).map((lbl) => (
                          <span
                            key={lbl}
                            className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35"
                          >
                            {lbl}
                          </span>
                        ))}
                      {escBadge && <StatusBadge tone={escBadge.tone} label={escBadge.label} />}
                    </div>
                    <h4 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-1.5">
                      {w.master_assets?.asset_name || w.objek_non_mesin || w.lokasi_wo || w.departemen}
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {w.departemen} · {w.lokasi_wo || '-'} · Prioritas: {w.priority}
                      {w.technician?.full_name ? ` · PIC: ${w.technician.full_name}` : ''}
                    </p>
                  </div>
                </div>

                <div className="text-xs text-slate-700 dark:text-slate-200 bg-[#f8fafc] dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 rounded-xl p-3 space-y-1.5">
                  <p className="leading-relaxed">
                    <span className="text-[#475569] dark:text-slate-400">Masalah:</span>{' '}
                    {w.problem_description || '-'}
                  </p>
                  {w.escalation_reason && (
                    <p className="text-[11px] text-amber-800 dark:text-amber-300 border-t border-slate-200 dark:border-slate-700/60 pt-1.5">
                      <strong>Catatan Kendala ({w.escalated_by_name || 'Tim Shift'}):</strong>{' '}
                      {w.escalation_reason}
                    </p>
                  )}
                </div>

                {canAdmin && (
                  <div className="flex flex-wrap items-center gap-2 bg-[#f8fafc] dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 rounded-xl px-3 py-2 text-xs">
                    <span className="text-[11px] text-[#475569] dark:text-slate-400 font-medium">Target Shift:</span>
                    <SearchableSelect
                      value={curTarget}
                      onChange={(val) =>
                        setEditingTargetMap((prev) => ({
                          ...prev,
                          [w.id]: Number(val),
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
                      disabled={!isDirtyTarget || updateTargetShift.isPending}
                      onClick={() => void handleSaveTargetShift(w)}
                      className="px-3 py-1 text-[11px]"
                    >
                      Simpan Target
                    </TactileButton>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-700/60">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Dibuat: {String(w.created_at || '').slice(0, 10)}
                  </span>

                  <div className="print:hidden flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void copyWhatsAppSummary(formatOutstandingWoWhatsApp(w))}
                      title="Copy ringkasan ke WhatsApp"
                      aria-label={`Copy ${w.wo_number} ke WhatsApp`}
                      className="luxury-tactile px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 cursor-pointer inline-flex items-center gap-1 text-xs font-semibold"
                    >
                      <FlaticonIcon name="share" size="xs" />
                      <span className="hidden sm:inline">Copy WA</span>
                    </button>
                    {canOperate && w.status === 'Kurang TTD' && (
                      <TactileButton
                        variant="gold"
                        icon="pencil"
                        onClick={() => setPendingSigTarget(w)}
                        className="px-3 py-1.5 text-xs"
                      >
                        Lengkapi TTD
                      </TactileButton>
                    )}
                    {canOperate && w.escalation_status !== 'WAITING_ADMIN_RESCHEDULE' && (
                      <TactileButton
                        variant="obsidian"
                        icon="exchange"
                        onClick={() => setEscalationTarget(w)}
                        className="px-3 py-1.5 text-xs"
                      >
                        Kendala / Oper Shift
                      </TactileButton>
                    )}
                    <TactileButton
                      variant="gold"
                      icon="wrench"
                      onClick={() => {
                        if (onProcessWoInTab) {
                          onProcessWoInTab();
                          return;
                        }
                        openTab({
                          id: 'tab-wo-main',
                          moduleKey: 'wo_list',
                          title: 'Work Order (WO)',
                          defaultSubTabTitle: 'Dashboard WO',
                        });
                      }}
                      className="px-3.5 py-1.5 text-xs"
                    >
                      Proses di Work Order
                    </TactileButton>
                    {canAdmin && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(w)}
                        title="Hapus Outstanding WO (Admin / Super Admin)"
                        aria-label={`Hapus Work Order ${w.wo_number}`}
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

      {pendingSigTarget && (
        <WoPendingSignatureModal
          key={pendingSigTarget.id}
          open={Boolean(pendingSigTarget)}
          onClose={() => setPendingSigTarget(null)}
          wo={pendingSigTarget}
          onCompleted={(res) =>
            setNotice({
              type: 'ok',
              text:
                res.status === 'Verified'
                  ? `TTD ${res.wo_number} lengkap! Status otomatis berubah menjadi Completed / Closed dan siap cetak PDF.`
                  : `TTD ${res.wo_number} diperbarui (masih ada slot Pending TTD).`,
            })
          }
        />
      )}

      {escalationTarget && (
        <OutstandingEscalationModal
          key={escalationTarget.id}
          open={Boolean(escalationTarget)}
          onClose={() => setEscalationTarget(null)}
          itemType="WO"
          itemId={escalationTarget.id}
          itemCode={escalationTarget.wo_number}
          itemTitle={
            escalationTarget.master_assets?.asset_name ||
            escalationTarget.objek_non_mesin ||
            escalationTarget.problem_description
          }
          currentTargetShift={escalationTarget.target_shift}
        />
      )}

      {/* Modal Konfirmasi Hapus Permanen WO (Admin / Super Admin only) */}
      {canAdmin && (
        <DraggableModal
          open={Boolean(deleteTarget)}
          onClose={() => setDeleteTarget(null)}
          title="Konfirmasi Hapus Outstanding WO"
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
                disabled={deleteWorkOrder.isPending}
                onClick={() => void handleConfirmDeleteWo()}
                className="px-3.5 py-1.5 text-xs"
              >
                {deleteWorkOrder.isPending ? 'Menghapus...' : 'Hapus WO'}
              </TactileButton>
            </>
          }
        >
          <div className="space-y-2 text-xs text-[#475569] dark:text-slate-300">
            <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Yakin ingin menghapus Work Order ini?
            </p>
            {deleteTarget && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 p-3 space-y-1">
                <p className="font-mono font-bold text-rose-700 dark:text-rose-300">
                  {deleteTarget.wo_number}
                </p>
                <p className="text-[11px] text-[#0f172a] dark:text-slate-200 line-clamp-2">
                  {deleteTarget.master_assets?.asset_name ||
                    deleteTarget.objek_non_mesin ||
                    deleteTarget.problem_description}
                </p>
              </div>
            )}
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Work Order akan dipindahkan ke arsip Data Terhapus (Soft Delete), tercatat otomatis di Audit Log, dan dapat dipulihkan kembali oleh Super Admin.
            </p>
          </div>
        </DraggableModal>
      )}
    </div>
  );
};
