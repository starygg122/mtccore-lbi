import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PmMachineCardData, PmPlanRowStatus } from '../../utils/pmScheduleEngine';
import { formatShortDateId } from '../../utils/pmScheduleEngine';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { useTogglePmItemsEnabled, type PmHistoryRecord } from '../../hooks/useMaintenanceQueries';
import { formatPmEditedAuditLine } from '../../utils/pmExecutionReportPdf';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { PmItemsToggleSwitch } from '../../components/maintenance/PmItemsToggleSwitch';
import { PmFrequencyBadge } from '../../components/maintenance/PmFrequencyBadge';
import { PmCopyChecklistModal } from './PmCopyChecklistModal';

interface PmMachineCardModalProps {
  open: boolean;
  data: PmMachineCardData | null;
  canOperate: boolean;
  canManage: boolean;
  onClose: () => void;
  onInputPm: (data: PmMachineCardData) => void;
  onEditMachinePlan: (data: PmMachineCardData) => void;
  onOpenCmmsCard: (assetId: string) => void;
  onOpenHistoryReport?: (record: PmHistoryRecord) => void;
  onEditHistory?: (record: PmHistoryRecord) => void;
  onDeleteHistory?: (record: PmHistoryRecord) => void;
}

function getPlanStatusTone(status: PmPlanRowStatus): 'normal' | 'kritis' | 'info' | 'neutral' {
  switch (status) {
    case 'Selesai':
      return 'normal';
    case 'Overdue':
      return 'kritis';
    case 'Terjadwal':
      return 'info';
    default:
      return 'neutral';
  }
}

function getRiskBadge(risk: PmMachineCardData['riskLevel']) {
  if (risk === 'Berisiko') {
    return <StatusBadge tone="kritis" dot label="Berisiko" />;
  }
  if (risk === 'Perhatian') {
    return <StatusBadge tone="waspada" dot label="Perhatian" />;
  }
  if (risk === 'Aman') {
    return <StatusBadge tone="normal" dot label="Aman" />;
  }
  return null;
}

export const PmMachineCardModal: React.FC<PmMachineCardModalProps> = ({
  open,
  data,
  canOperate,
  canManage,
  onClose,
  onInputPm,
  onEditMachinePlan,
  onOpenCmmsCard,
  onOpenHistoryReport,
  onEditHistory,
  onDeleteHistory,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const isAdminLevel = isAdminOrSuper(currentUser?.role);
  const togglePmItems = useTogglePmItemsEnabled();
  const [copyModalNonce, setCopyModalNonce] = useState<number>(0);
  const [copyModalOpen, setCopyModalOpen] = useState<boolean>(false);

  const [filterState, setFilterState] = useState<{
    assetId: string;
    status: 'all' | PmPlanRowStatus;
  }>({ assetId: '', status: 'all' });

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !copyModalOpen) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose, copyModalOpen]);

  if (!open || !data) return null;

  const annualFilter: 'all' | PmPlanRowStatus =
    filterState.assetId === data.asset.id ? filterState.status : 'all';

  const filteredAnnualPlans =
    annualFilter === 'all'
      ? data.annualPlans
      : data.annualPlans.filter((r) => r.status === annualFilter);

  const handleToggleMachinePmItems = async (nextEnabled: boolean) => {
    if (!isAdminLevel) return;
    try {
      await togglePmItems.mutateAsync({
        scope: 'single',
        enabled: nextEnabled,
        assetId: data.asset.id,
        lokasi: data.asset.lokasi,
        mesin: data.asset.asset_name,
      });
      showRealtimeToast(
        nextEnabled
          ? `Item PM ${data.asset.asset_name} diaktifkan`
          : `Item PM ${data.asset.asset_name} dinonaktifkan`,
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

  const modalContent = (
    <div
      className="print:hidden no-print fixed inset-0 z-[105] bg-slate-900/50 dark:bg-black/75 flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Kartu PM ${data.asset.asset_name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 rounded-2xl shadow-[var(--shadow-luxury-popover)] w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header Kartu PM */}
        <div className="px-5 py-4 bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/60 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                <FlaticonIcon name="calendar-check" variant="sr" size="xs" />
                Kartu PM
              </span>
              <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300">
                {data.asset.asset_code}
              </span>
              <StatusBadge
                tone={
                  data.statusLabel === 'Aktif'
                    ? 'normal'
                    : data.statusLabel === 'Nonaktif'
                      ? 'neutral'
                      : 'waspada'
                }
                dot
                label={data.statusLabel}
              />
              {getRiskBadge(data.riskLevel)}
            </div>
            <h2 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc] leading-snug truncate">
              {data.asset.asset_name}
            </h2>
            <p className="text-xs text-[#475569] dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>{data.asset.lokasi}</span>
              <span className="text-slate-400 dark:text-slate-500">·</span>
              <span>{data.asset.divisi}</span>
              <span className="text-slate-400 dark:text-slate-500">·</span>
              <span className="text-slate-700 dark:text-slate-200">Ruangan: {data.roomDisplay}</span>
              {data.areaDisplay && data.areaDisplay !== '—' && (
                <>
                  <span className="text-slate-400 dark:text-slate-500">·</span>
                  <span>Area: {data.areaDisplay}</span>
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isAdminLevel && (
              <PmItemsToggleSwitch
                prefixLabel="Item PM:"
                enabled={Boolean(data.asset.pm_items_enabled)}
                disabled={togglePmItems.isPending}
                onToggle={(next) => void handleToggleMachinePmItems(next)}
                ariaLabel={`Toggle Item PM ${data.asset.asset_name}`}
              />
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup Kartu PM"
              className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:border-slate-300 dark:hover:border-slate-600 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <FlaticonIcon name="cross-small" size="sm" />
            </button>
          </div>
        </div>

        {/* Body Scrollable */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 lenis-scroller">
          {/* Ringkasan KPI 3 Kartu */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-1">
              <p className="text-[11px] font-medium text-[#475569] dark:text-slate-400">PM terakhir</p>
              <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums">
                {data.lastPmDateIso ? formatShortDateId(data.lastPmDateIso) : 'Belum pernah'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {data.daysSinceLastPm !== null
                  ? `${data.daysSinceLastPm} hari lalu${
                      data.shortestIntervalDays ? ` · interval ${data.shortestIntervalDays} hr` : ''
                    }`
                  : data.shortestIntervalDays
                    ? `Interval terpendek ${data.shortestIntervalDays} hr`
                    : 'Belum ada interval aktif'}
              </p>
            </div>

            <div className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-1">
              <p className="text-[11px] font-medium text-[#475569] dark:text-slate-400">Rencana berikutnya</p>
              <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums">
                {data.nextPlan ? formatShortDateId(data.nextPlan.finalDateIso) : '—'}
              </p>
              <p className="text-[11px] text-[#475569] dark:text-slate-400">
                {data.nextPlan ? (
                  <>
                    <span className="text-amber-700 dark:text-amber-300 font-medium">{data.nextPlan.frekuensi}</span>
                    {data.nextPlan.isOverdue && (
                      <span className="ml-1.5 text-red-700 dark:text-red-300 font-medium">· Overdue</span>
                    )}
                  </>
                ) : (
                  <span className="text-slate-500 dark:text-slate-400">Tidak ada jadwal tersisa</span>
                )}
              </p>
            </div>

            <div className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-1">
              <p className="text-[11px] font-medium text-[#475569] dark:text-slate-400">Kinerja {data.year}</p>
              <div className="flex items-baseline gap-2 tabular-nums">
                <span className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                  {data.yearStats.done}/{data.yearStats.planned} selesai
                </span>
                <span
                  className={`text-xs font-semibold ${
                    data.yearStats.overdue > 0
                      ? 'text-red-700 dark:text-red-300'
                      : data.yearStats.pct >= 100 && data.yearStats.planned > 0
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-amber-700 dark:text-amber-300'
                  }`}
                >
                  ({data.yearStats.pct}%)
                </span>
              </div>
              <p className="text-[11px] tabular-nums">
                <span className={data.yearStats.overdue > 0 ? 'text-red-700 dark:text-red-300 font-medium' : 'text-slate-500 dark:text-slate-400'}>
                  Overdue: {data.yearStats.overdue}
                </span>
              </p>
            </div>
          </div>

          {/* Visualisasi 12 Bulan (J - D) */}
          <div className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Visualisasi 12 Bulan {data.year} (Selesai / Rencana)
              </h3>
              <div className="flex items-center gap-3 text-[10px] text-[#475569] dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-emerald-500" />
                  100% Terpenuhi
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-red-500" />
                  Ada Overdue
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-amber-500" />
                  Berjalan
                </span>
              </div>
            </div>

            <div className="grid grid-cols-6 sm:grid-cols-12 gap-2">
              {data.monthlyBars.map((bar) => {
                const fillHeight =
                  bar.planned > 0
                    ? Math.max(12, Math.min(100, Math.round((bar.done / bar.planned) * 100)))
                    : 0;
                const barColor =
                  bar.tone === 'ok'
                    ? 'bg-emerald-500'
                    : bar.tone === 'overdue'
                      ? 'bg-red-500'
                      : bar.tone === 'partial'
                        ? 'bg-amber-400'
                        : 'bg-white/10';
                const trackBorder =
                  bar.tone === 'overdue'
                    ? 'border-red-500/35 bg-red-50 dark:bg-red-500/15'
                    : bar.tone === 'ok'
                      ? 'border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/15'
                      : 'border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220]';

                return (
                  <div
                    key={bar.month}
                    title={`${bar.monthName} ${data.year}: ${bar.done}/${bar.planned} selesai${
                      bar.overdue > 0 ? `, ${bar.overdue} overdue` : ''
                    }`}
                    className="flex flex-col items-center gap-1"
                  >
                    <div
                      className={`w-full h-11 rounded-lg border flex items-end overflow-hidden p-0.5 ${trackBorder}`}
                    >
                      {bar.planned > 0 && (
                        <div
                          className={`w-full rounded-sm transition-transform duration-200 ${barColor}`}
                          style={{ height: `${bar.tone === 'overdue' && bar.done === 0 ? 32 : fillHeight}%` }}
                        />
                      )}
                    </div>
                    <span className="text-[11px] font-semibold text-[#0f172a] dark:text-[#f8fafc] leading-none">
                      {bar.shortLabel}
                    </span>
                    <span
                      className={`text-[10px] tabular-nums leading-none ${
                        bar.tone === 'overdue'
                          ? 'text-red-700 dark:text-red-300 font-medium'
                          : bar.tone === 'ok'
                            ? 'text-emerald-700 dark:text-emerald-300 font-medium'
                            : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {bar.planned > 0 ? `${bar.done}/${bar.planned}` : '·'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Program PM */}
          <div className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Program PM Aktif ({data.programs.length})
              </h3>
              {canManage && (
                <button
                  type="button"
                  onClick={() => onEditMachinePlan(data)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-[#0b1220] border border-amber-400/50 dark:border-[#f59e0b]/40 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:border-amber-500/80 dark:hover:border-[#f59e0b]/70 cursor-pointer transition-colors"
                >
                  <FlaticonIcon name="edit" size="xs" />
                  <span>Edit / Tambah Plan</span>
                </button>
              )}
            </div>
            {data.programs.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Belum ada program/plan PM aktif untuk mesin ini.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {data.programs.map((prog) => (
                  <div
                    key={prog.plan.id}
                    className="bg-slate-50 dark:bg-[#0b1220] rounded-lg border border-slate-200 dark:border-slate-700/60 px-3 py-2.5 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <PmFrequencyBadge frekuensi={prog.effectiveFreq} showShortCode />
                        <span className="text-[11px] text-[#475569] dark:text-slate-400">
                          · Jadwal: <strong className="text-[#0f172a] dark:text-[#f8fafc] font-medium">{prog.scheduleRule}</strong>
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">{prog.periodRange}</p>
                      {prog.plan.catatan && (
                        <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate" title={prog.plan.catatan}>
                          {prog.plan.catatan}
                        </p>
                      )}
                    </div>
                    <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                      {prog.plan.plan_code}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Tabel Riwayat (12 PM Terakhir) */}
          <div className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2.5">
            <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Riwayat (12 PM Terakhir)
            </h3>
            {data.recentHistories.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">Belum ada riwayat pelaksanaan PM untuk mesin ini.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/60">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-[#0b1220] text-[#475569] dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/60">
                      <th className="text-left font-medium px-3 py-2">Tanggal</th>
                      <th className="text-left font-medium px-3 py-2">Frek.</th>
                      <th className="text-center font-medium px-3 py-2">Shift</th>
                      <th className="text-left font-medium px-3 py-2">Teknisi</th>
                      <th className="text-center font-medium px-3 py-2">Hasil</th>
                      {(onOpenHistoryReport || (isAdminLevel && (onEditHistory || onDeleteHistory))) && (
                        <th className="text-center font-medium px-3 py-2">Aksi</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                    {data.recentHistories.map((h) => {
                      const auditLine = formatPmEditedAuditLine(h.editedByName, h.editedAt);
                      return (
                      <tr key={h.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.02]">
                        <td className="px-3 py-2 font-mono text-[#0f172a] dark:text-[#f8fafc] tabular-nums whitespace-nowrap">
                          {formatShortDateId(h.tanggal)}
                          {auditLine && (
                            <span
                              title={auditLine}
                              className="block font-sans text-[10px] text-sky-700 dark:text-sky-300 mt-0.5 truncate max-w-[140px]"
                            >
                              Diedit: {h.editedByName}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-700 dark:text-slate-200 whitespace-nowrap">{h.frekuensi}</td>
                        <td className="px-3 py-2 text-center text-[#475569] dark:text-slate-400 tabular-nums">
                          S{h.shift}
                        </td>
                        <td className="px-3 py-2 text-slate-700 dark:text-slate-200">{h.teknisi}</td>
                        <td className="px-3 py-2 text-center whitespace-nowrap">
                          <div className="inline-flex flex-wrap items-center justify-center gap-1">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                                h.hasilBadge === 'OK'
                                  ? 'mieruka-pill-normal'
                                  : 'mieruka-pill-kritis'
                              }`}
                              title={h.hasilRaw}
                            >
                              {h.hasilBadge}
                            </span>
                            {h.isQuickMode && (
                              <StatusBadge tone="info" icon={false} label="Mode Cepat" />
                            )}
                          </div>
                          {h.noWo && (
                            <span className="block font-mono text-[10px] text-amber-800 dark:text-amber-300 mt-0.5">
                              {h.noWo}
                            </span>
                          )}
                        </td>
                        {(onOpenHistoryReport || (isAdminLevel && (onEditHistory || onDeleteHistory))) && (
                          <td className="px-2.5 py-2 text-center whitespace-nowrap">
                            <div className="inline-flex items-center justify-center gap-1">
                              {onOpenHistoryReport && h.record.status !== 'DRAFT' && (
                                <button
                                  type="button"
                                  onClick={() => onOpenHistoryReport(h.record)}
                                  title="Cetak / Export PDF / Share WA"
                                  className="px-2 py-1 rounded-md bg-white dark:bg-[#0b1220] border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <FlaticonIcon name="print" variant="sr" size="xs" />
                                  <span>PDF</span>
                                </button>
                              )}
                              {isAdminLevel && onEditHistory && (
                                <button
                                  type="button"
                                  onClick={() => onEditHistory(h.record)}
                                  title={`Edit ${h.historyCode}`}
                                  className="p-1.5 rounded-md bg-white dark:bg-[#0b1220] border border-slate-300 dark:border-slate-700 text-sky-700 dark:text-sky-300 hover:border-sky-400 cursor-pointer"
                                >
                                  <FlaticonIcon name="edit" size="xs" />
                                </button>
                              )}
                              {isAdminLevel && onDeleteHistory && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteHistory(h.record)}
                                  title={`Hapus ${h.historyCode}`}
                                  className="p-1.5 rounded-md bg-rose-50 dark:bg-rose-500/15 border border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/25 cursor-pointer"
                                >
                                  <FlaticonIcon name="trash" size="xs" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Tabel Rencana Tahunan */}
          <div className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Rencana Tahunan {data.year} ({filteredAnnualPlans.length} jadwal)
              </h3>
              <div className="flex flex-wrap items-center gap-1">
                {(['all', 'Selesai', 'Overdue', 'Terjadwal', 'Tidak Dipantau'] as const).map(
                  (st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setFilterState({ assetId: data.asset.id, status: st })}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium border cursor-pointer transition-colors ${
                        annualFilter === st
                          ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                          : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                      }`}
                    >
                      {st === 'all' ? 'Semua' : st}
                    </button>
                  )
                )}
              </div>
            </div>

            {filteredAnnualPlans.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">Tidak ada jadwal rencana pada filter ini.</p>
            ) : (
              <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700/60 lenis-scroller">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-[#0b1220]">
                    <tr className="text-[#475569] dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/60">
                      <th className="text-left font-medium px-3 py-2">Tgl Rencana</th>
                      <th className="text-left font-medium px-3 py-2">Frekuensi</th>
                      <th className="text-left font-medium px-3 py-2">Jendela</th>
                      <th className="text-left font-medium px-3 py-2">Aktual</th>
                      <th className="text-center font-medium px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                    {filteredAnnualPlans.map((r) => (
                      <tr key={r.planKey} className="hover:bg-slate-50 dark:hover:bg-white/[0.02]">
                        <td className="px-3 py-2 font-mono text-[#0f172a] dark:text-[#f8fafc] tabular-nums whitespace-nowrap">
                          {formatShortDateId(r.finalDateIso)}
                          {r.revisedFromIso && (
                            <span
                              className="block text-[10px] text-amber-800 dark:text-amber-300"
                              title={r.revisionReason || 'Jadwal direvisi'}
                            >
                              Revisi dari {formatShortDateId(r.revisedFromIso)}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                          <PmFrequencyBadge frekuensi={r.frekuensi} showShortCode />
                        </td>
                        <td className="px-3 py-2 text-[#475569] dark:text-slate-400 tabular-nums whitespace-nowrap">
                          {formatShortDateId(r.windowStartIso)} – {formatShortDateId(r.windowEndIso)}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                          {r.actualDateIso ? formatShortDateId(r.actualDateIso) : '—'}
                        </td>
                        <td className="px-3 py-2 text-center whitespace-nowrap">
                          <StatusBadge
                            tone={getPlanStatusTone(r.status)}
                            dot
                            label={r.status}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Footer Tombol Aksi Bawah Modal */}
        <div className="px-5 py-3.5 bg-slate-100 dark:bg-[#1e293b] border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            {canOperate && (
              <TactileButton
                variant="gold"
                onClick={() => onInputPm(data)}
                icon="clipboard-list-check"
                iconVariant="sr"
                className="px-3.5 py-2 text-xs"
              >
                Input PM
              </TactileButton>
            )}
            {canManage && (
              <TactileButton
                variant="obsidian"
                onClick={() => onEditMachinePlan(data)}
                icon="edit"
                className="px-3.5 py-2 text-xs"
              >
                Edit mesin &amp; plan
              </TactileButton>
            )}
            {isAdminLevel && (
              <TactileButton
                variant="obsidian"
                onClick={() => {
                  setCopyModalNonce(Date.now());
                  setCopyModalOpen(true);
                }}
                icon="copy"
                className="px-3.5 py-2 text-xs"
              >
                Salin dari Mesin Lain
              </TactileButton>
            )}
            <TactileButton
              variant="secondary"
              onClick={() => onOpenCmmsCard(data.asset.id)}
              icon="microchip"
              className="px-3.5 py-2 text-xs"
            >
              Kartu Mesin CMMS
            </TactileButton>
          </div>
          <TactileButton
            variant="ghost"
            onClick={onClose}
            className="px-3 py-2 text-xs"
          >
            Tutup
          </TactileButton>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalContent;
  return (
    <>
      {createPortal(modalContent, document.body)}
      {isAdminLevel && (
        <PmCopyChecklistModal
          key={`pm-copy-card-${copyModalNonce}`}
          open={copyModalOpen}
          onClose={() => setCopyModalOpen(false)}
          direction="pull"
          initialTarget={{
            assetId: data.asset.id,
            planId: data.nextPlan?.planRecordId ?? data.programs[0]?.plan.id ?? null,
            machineName: data.asset.asset_name,
            lokasi: data.asset.lokasi,
            frekuensi: data.nextPlan?.frekuensi ?? data.programs[0]?.effectiveFreq ?? undefined,
          }}
        />
      )}
    </>
  );
};
