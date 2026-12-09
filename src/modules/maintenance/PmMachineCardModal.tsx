import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PmMachineCardData, PmPlanRowStatus } from '../../utils/pmScheduleEngine';
import { formatShortDateId } from '../../utils/pmScheduleEngine';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';

interface PmMachineCardModalProps {
  open: boolean;
  data: PmMachineCardData | null;
  canOperate: boolean;
  canManage: boolean;
  onClose: () => void;
  onInputPm: (data: PmMachineCardData) => void;
  onEditMachinePlan: (data: PmMachineCardData) => void;
  onOpenCmmsCard: (assetId: string) => void;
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
}) => {
  const [filterState, setFilterState] = useState<{
    assetId: string;
    status: 'all' | PmPlanRowStatus;
  }>({ assetId: '', status: 'all' });

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open || !data) return null;

  const annualFilter: 'all' | PmPlanRowStatus =
    filterState.assetId === data.asset.id ? filterState.status : 'all';

  const filteredAnnualPlans =
    annualFilter === 'all'
      ? data.annualPlans
      : data.annualPlans.filter((r) => r.status === annualFilter);

  const modalContent = (
    <div
      className="fixed inset-0 z-[105] bg-black/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Kartu PM ${data.asset.asset_name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-[#0E1117] border border-white/[0.1] rounded-2xl shadow-[var(--shadow-luxury-popover)] w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header Kartu PM */}
        <div className="px-5 py-4 bg-[#141821] border-b border-white/[0.08] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#E8C670]">
                <FlaticonIcon name="calendar-check" variant="sr" size="xs" />
                Kartu PM
              </span>
              <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-[#0B0D12] border border-white/[0.08] text-[#CBD5E1]">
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
            <h2 className="text-base sm:text-lg font-semibold text-[#F8FAFC] leading-snug truncate">
              {data.asset.asset_name}
            </h2>
            <p className="text-xs text-[#A1A1AA] flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>{data.asset.lokasi}</span>
              <span className="text-[#52525B]">·</span>
              <span>{data.asset.divisi}</span>
              <span className="text-[#52525B]">·</span>
              <span className="text-[#E4E4E7]">Ruangan: {data.roomDisplay}</span>
              {data.areaDisplay && data.areaDisplay !== '—' && (
                <>
                  <span className="text-[#52525B]">·</span>
                  <span>Area: {data.areaDisplay}</span>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Kartu PM"
            className="w-8 h-8 rounded-lg bg-[#0B0D12] border border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-white/[0.18] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <FlaticonIcon name="cross-small" size="sm" />
          </button>
        </div>

        {/* Body Scrollable */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 lenis-scroller">
          {/* Ringkasan KPI 3 Kartu */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-[#141821] rounded-xl border border-white/[0.08] p-3.5 space-y-1">
              <p className="text-[11px] font-medium text-[#A1A1AA]">PM terakhir</p>
              <p className="text-sm font-semibold text-[#F8FAFC] tabular-nums">
                {data.lastPmDateIso ? formatShortDateId(data.lastPmDateIso) : 'Belum pernah'}
              </p>
              <p className="text-[11px] text-[#71717A] tabular-nums">
                {data.daysSinceLastPm !== null
                  ? `${data.daysSinceLastPm} hari lalu${
                      data.shortestIntervalDays ? ` · interval ${data.shortestIntervalDays} hr` : ''
                    }`
                  : data.shortestIntervalDays
                    ? `Interval terpendek ${data.shortestIntervalDays} hr`
                    : 'Belum ada interval aktif'}
              </p>
            </div>

            <div className="bg-[#141821] rounded-xl border border-white/[0.08] p-3.5 space-y-1">
              <p className="text-[11px] font-medium text-[#A1A1AA]">Rencana berikutnya</p>
              <p className="text-sm font-semibold text-[#F8FAFC] tabular-nums">
                {data.nextPlan ? formatShortDateId(data.nextPlan.finalDateIso) : '—'}
              </p>
              <p className="text-[11px] text-[#A1A1AA]">
                {data.nextPlan ? (
                  <>
                    <span className="text-[#E8C670] font-medium">{data.nextPlan.frekuensi}</span>
                    {data.nextPlan.isOverdue && (
                      <span className="ml-1.5 text-[#FCA5A5] font-medium">· Overdue</span>
                    )}
                  </>
                ) : (
                  <span className="text-[#71717A]">Tidak ada jadwal tersisa</span>
                )}
              </p>
            </div>

            <div className="bg-[#141821] rounded-xl border border-white/[0.08] p-3.5 space-y-1">
              <p className="text-[11px] font-medium text-[#A1A1AA]">Kinerja {data.year}</p>
              <div className="flex items-baseline gap-2 tabular-nums">
                <span className="text-sm font-semibold text-[#F8FAFC]">
                  {data.yearStats.done}/{data.yearStats.planned} selesai
                </span>
                <span
                  className={`text-xs font-semibold ${
                    data.yearStats.overdue > 0
                      ? 'text-[#FCA5A5]'
                      : data.yearStats.pct >= 100 && data.yearStats.planned > 0
                        ? 'text-[#6EE7B7]'
                        : 'text-[#E8C670]'
                  }`}
                >
                  ({data.yearStats.pct}%)
                </span>
              </div>
              <p className="text-[11px] tabular-nums">
                <span className={data.yearStats.overdue > 0 ? 'text-[#FCA5A5] font-medium' : 'text-[#71717A]'}>
                  Overdue: {data.yearStats.overdue}
                </span>
              </p>
            </div>
          </div>

          {/* Visualisasi 12 Bulan (J - D) */}
          <div className="bg-[#141821] rounded-xl border border-white/[0.08] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#F8FAFC]">
                Visualisasi 12 Bulan {data.year} (Selesai / Rencana)
              </h3>
              <div className="flex items-center gap-3 text-[10px] text-[#A1A1AA]">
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
                    ? 'border-red-500/35 bg-red-500/10'
                    : bar.tone === 'ok'
                      ? 'border-emerald-500/35 bg-emerald-500/10'
                      : 'border-white/[0.08] bg-[#0B0D12]';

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
                    <span className="text-[11px] font-semibold text-[#F8FAFC] leading-none">
                      {bar.shortLabel}
                    </span>
                    <span
                      className={`text-[10px] tabular-nums leading-none ${
                        bar.tone === 'overdue'
                          ? 'text-[#FCA5A5] font-medium'
                          : bar.tone === 'ok'
                            ? 'text-[#6EE7B7] font-medium'
                            : 'text-[#71717A]'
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
          <div className="bg-[#141821] rounded-xl border border-white/[0.08] p-4 space-y-2.5">
            <h3 className="text-xs font-semibold text-[#F8FAFC]">
              Program PM Aktif ({data.programs.length})
            </h3>
            {data.programs.length === 0 ? (
              <p className="text-xs text-[#71717A]">
                Belum ada program/plan PM aktif untuk mesin ini.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {data.programs.map((prog) => (
                  <div
                    key={prog.plan.id}
                    className="bg-[#0B0D12] rounded-lg border border-white/[0.08] px-3 py-2.5 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-[#E8C670]">
                          {prog.effectiveFreq}
                        </span>
                        <span className="text-[11px] text-[#A1A1AA]">
                          · Jadwal: <strong className="text-[#F8FAFC] font-medium">{prog.scheduleRule}</strong>
                        </span>
                      </div>
                      <p className="text-[11px] text-[#71717A] tabular-nums">{prog.periodRange}</p>
                      {prog.plan.catatan && (
                        <p className="text-[11px] text-[#A1A1AA] truncate" title={prog.plan.catatan}>
                          {prog.plan.catatan}
                        </p>
                      )}
                    </div>
                    <span className="font-mono text-[10px] text-[#71717A] shrink-0">
                      {prog.plan.plan_code}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Tabel Riwayat (12 PM Terakhir) */}
          <div className="bg-[#141821] rounded-xl border border-white/[0.08] p-4 space-y-2.5">
            <h3 className="text-xs font-semibold text-[#F8FAFC]">
              Riwayat (12 PM Terakhir)
            </h3>
            {data.recentHistories.length === 0 ? (
              <p className="text-xs text-[#71717A]">Belum ada riwayat pelaksanaan PM untuk mesin ini.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-white/[0.08]">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#0B0D12] text-[#A1A1AA] border-b border-white/[0.08]">
                      <th className="text-left font-medium px-3 py-2">Tanggal</th>
                      <th className="text-left font-medium px-3 py-2">Frek.</th>
                      <th className="text-center font-medium px-3 py-2">Shift</th>
                      <th className="text-left font-medium px-3 py-2">Teknisi</th>
                      <th className="text-center font-medium px-3 py-2">Hasil</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {data.recentHistories.map((h) => (
                      <tr key={h.id} className="hover:bg-white/[0.02]">
                        <td className="px-3 py-2 font-mono text-[#F8FAFC] tabular-nums whitespace-nowrap">
                          {formatShortDateId(h.tanggal)}
                        </td>
                        <td className="px-3 py-2 text-[#E4E4E7] whitespace-nowrap">{h.frekuensi}</td>
                        <td className="px-3 py-2 text-center text-[#A1A1AA] tabular-nums">
                          S{h.shift}
                        </td>
                        <td className="px-3 py-2 text-[#E4E4E7]">{h.teknisi}</td>
                        <td className="px-3 py-2 text-center whitespace-nowrap">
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
                          {h.noWo && (
                            <span className="block font-mono text-[10px] text-[#FCD34D] mt-0.5">
                              {h.noWo}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Tabel Rencana Tahunan */}
          <div className="bg-[#141821] rounded-xl border border-white/[0.08] p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#F8FAFC]">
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
                          ? 'bg-[#D4AF37]/15 border-[#D4AF37]/40 text-[#F3DC99]'
                          : 'bg-[#0B0D12] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {st === 'all' ? 'Semua' : st}
                    </button>
                  )
                )}
              </div>
            </div>

            {filteredAnnualPlans.length === 0 ? (
              <p className="text-xs text-[#71717A]">Tidak ada jadwal rencana pada filter ini.</p>
            ) : (
              <div className="max-h-64 overflow-y-auto rounded-lg border border-white/[0.08] lenis-scroller">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-[#0B0D12]">
                    <tr className="text-[#A1A1AA] border-b border-white/[0.08]">
                      <th className="text-left font-medium px-3 py-2">Tgl Rencana</th>
                      <th className="text-left font-medium px-3 py-2">Frekuensi</th>
                      <th className="text-left font-medium px-3 py-2">Jendela</th>
                      <th className="text-left font-medium px-3 py-2">Aktual</th>
                      <th className="text-center font-medium px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {filteredAnnualPlans.map((r) => (
                      <tr key={r.planKey} className="hover:bg-white/[0.02]">
                        <td className="px-3 py-2 font-mono text-[#F8FAFC] tabular-nums whitespace-nowrap">
                          {formatShortDateId(r.finalDateIso)}
                          {r.revisedFromIso && (
                            <span
                              className="block text-[10px] text-[#FCD34D]"
                              title={r.revisionReason || 'Jadwal direvisi'}
                            >
                              Revisi dari {formatShortDateId(r.revisedFromIso)}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-[#E4E4E7] whitespace-nowrap">{r.frekuensi}</td>
                        <td className="px-3 py-2 text-[#A1A1AA] tabular-nums whitespace-nowrap">
                          {formatShortDateId(r.windowStartIso)} – {formatShortDateId(r.windowEndIso)}
                        </td>
                        <td className="px-3 py-2 font-mono text-[#CBD5E1] tabular-nums whitespace-nowrap">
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
        <div className="px-5 py-3.5 bg-[#141821] border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2 shrink-0">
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
  return createPortal(modalContent, document.body);
};
