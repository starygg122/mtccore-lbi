import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  PmCellDragAction,
  PmHistoryRecord,
  PmPlanRecord,
} from '../../hooks/useMaintenanceQueries';
import {
  computeSeriesRuleForTargetDate,
  formatShortDateId,
  type GeneratedPmPlanRow,
  type PmCellCode,
} from '../../utils/pmScheduleEngine';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { PmFrequencyBadge } from './PmFrequencyBadge';

export interface PmCellDropRequest {
  assetId: string;
  assetName: string;
  lokasi: string;
  sortOrder: number;
  machinesPerDay: number;
  badgeCode: Exclude<PmCellCode, ''>;
  sourceIso: string;
  targetIso: string;
  planRows: GeneratedPmPlanRow[];
  histories: PmHistoryRecord[];
  anchorRect: {
    centerX: number;
    topY: number;
    bottomY: number;
  };
}

export interface PmCellDropChoice {
  action: PmCellDragAction;
  planScope: 'single' | 'series';
  selectedPlanRow: GeneratedPmPlanRow | null;
  newHariPelaksanaan?: string;
  newMulaiPlan?: string | null;
  hasMulaiPlanChange?: boolean;
  historyIds: string[];
}

interface PmCellDropPopoverProps {
  request: PmCellDropRequest | null;
  plansById: Map<string, PmPlanRecord>;
  isSubmitting?: boolean;
  onCancel: () => void;
  onConfirm: (choice: PmCellDropChoice) => void;
}

/**
 * Popover pilihan cakupan geser jadwal tepat di dekat sel tujuan (Khusus Super Admin):
 * - Badge `P` / `!`: Hanya tanggal ini saja vs Semua jadwal seri ini (ubah aturan hari)
 * - Badge `D`: Konfirmasi update tanggal pelaksanaan di History PM
 * - Badge `PD`: Tanggal Plan (P) saja, Tanggal Done (D) saja, atau Keduanya (PD)
 */
export const PmCellDropPopover: React.FC<PmCellDropPopoverProps> = ({
  request,
  plansById,
  isSubmitting = false,
  onCancel,
  onConfirm,
}) => {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [selectedPlanIdx, setSelectedPlanIdx] = useState(0);
  const [pdPlanScope, setPdPlanScope] = useState<'single' | 'series'>('single');

  const requestKey = request
    ? `${request.assetId}|${request.sourceIso}|${request.targetIso}|${request.badgeCode}`
    : '';
  const [lastKey, setLastKey] = useState(requestKey);
  if (requestKey !== lastKey) {
    setLastKey(requestKey);
    setSelectedPlanIdx(0);
    setPdPlanScope('single');
  }

  useEffect(() => {
    if (!request) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onCancel();
      }
    };
    const onPointerDownOutside = (e: MouseEvent) => {
      if (isSubmitting) return;
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDownOutside, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDownOutside, true);
    };
  }, [request, isSubmitting, onCancel]);

  const activePlanRow = useMemo(() => {
    if (!request || request.planRows.length === 0) return null;
    return request.planRows[Math.min(selectedPlanIdx, request.planRows.length - 1)] || null;
  }, [request, selectedPlanIdx]);

  const seriesMeta = useMemo(() => {
    if (!request || !activePlanRow) return null;
    const planRec = plansById.get(activePlanRow.planRecordId) || null;
    return computeSeriesRuleForTargetDate({
      frekuensi: activePlanRow.frekuensi,
      plan: planRec,
      targetIso: request.targetIso,
      sortOrder: request.sortOrder,
      machinesPerDay: request.machinesPerDay,
    });
  }, [request, activePlanRow, plansById]);

  if (!request || typeof document === 'undefined') return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const popW = Math.min(340, vw - 24);
  const estPopH = request.badgeCode === 'PD' ? 370 : 285;
  const leftPx = Math.max(12, Math.min(request.anchorRect.centerX - popW / 2, vw - popW - 12));
  const fitsBelow = request.anchorRect.bottomY + estPopH + 16 <= vh;
  const fitsAbove = request.anchorRect.topY - estPopH - 16 >= 0;
  const placeBelow = fitsBelow || !fitsAbove;
  const topPx = placeBelow
    ? Math.max(12, Math.min(request.anchorRect.bottomY + 8, Math.max(12, vh - estPopH - 12)))
    : Math.max(estPopH + 12, Math.min(request.anchorRect.topY - 8, vh - 12));

  const historyIds = request.histories.map((h) => h.id);
  const isPlanBadge = request.badgeCode === 'P' || request.badgeCode === '!';
  const isDoneBadge = request.badgeCode === 'D';
  const isPdBadge = request.badgeCode === 'PD';

  const triggerChoice = (action: PmCellDragAction, planScope: 'single' | 'series') => {
    if (isSubmitting) return;
    onConfirm({
      action,
      planScope,
      selectedPlanRow: activePlanRow,
      newHariPelaksanaan:
        planScope === 'series' && seriesMeta?.supportsSeries
          ? seriesMeta.newHariPelaksanaan
          : undefined,
      newMulaiPlan:
        planScope === 'series' && seriesMeta?.hasMulaiPlanChange
          ? seriesMeta.newMulaiPlan
          : undefined,
      hasMulaiPlanChange: Boolean(planScope === 'series' && seriesMeta?.hasMulaiPlanChange),
      historyIds,
    });
  };

  return createPortal(
    <div className="print:hidden no-print fixed inset-0 z-[128] pointer-events-none">
      <div
        ref={popoverRef}
        role="dialog"
        aria-modal="true"
        aria-label="Konfirmasi Geser Tanggal Jadwal PM"
        style={{
          left: `${leftPx}px`,
          top: `${topPx}px`,
          width: `${popW}px`,
          transform: placeBelow ? 'none' : 'translateY(-100%)',
        }}
        className="pointer-events-auto fixed max-h-[calc(100vh-24px)] overflow-y-auto bg-white dark:bg-[#152033] border border-amber-400/70 dark:border-[#f59e0b]/45 rounded-2xl shadow-[var(--shadow-luxury-popover)] text-xs"
      >
        {/* Header Ringkas */}
        <div className="px-3.5 py-2.5 bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/60 flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-1.5">
              <span
                className={`inline-flex items-center justify-center px-1.5 h-4 rounded text-[9.5px] font-bold ${
                  isPdBadge
                    ? 'bg-emerald-600 text-white'
                    : isDoneBadge
                      ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border border-emerald-400/50'
                      : request.badgeCode === '!'
                        ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-400/60'
                        : 'bg-sky-100 dark:bg-sky-500/20 text-sky-800 dark:text-sky-300 border border-sky-400/50'
                }`}
              >
                {request.badgeCode}
              </span>
              <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 truncate">
                {isPdBadge
                  ? 'Geser Plan & Done (PD)'
                  : isDoneBadge
                    ? 'Geser Realisasi PM (D)'
                    : 'Geser Jadwal Plan (P)'}
              </span>
            </div>
            <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
              {request.assetName}
            </p>
            <p className="text-[11px] text-[#475569] dark:text-slate-300 inline-flex items-center gap-1.5 tabular-nums">
              <span>{formatShortDateId(request.sourceIso)}</span>
              <span className="text-amber-600 dark:text-amber-400 font-bold">→</span>
              <strong className="text-amber-800 dark:text-amber-300">
                {formatShortDateId(request.targetIso)}
              </strong>
            </p>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onCancel}
            aria-label="Tutup pilihan geser"
            className="w-6 h-6 rounded-lg bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-slate-500 hover:text-[#0f172a] dark:hover:text-[#f8fafc] flex items-center justify-center cursor-pointer shrink-0"
          >
            <FlaticonIcon name="cross-small" size="xs" />
          </button>
        </div>

        <div className="p-3 space-y-2.5">
          {/* Pemilih Frekuensi bila ada > 1 Plan di sel tanggal asal */}
          {(isPlanBadge || isPdBadge) && request.planRows.length > 1 && (
            <div className="space-y-1">
              <p className="text-[10.5px] font-semibold text-[#475569] dark:text-slate-400">
                Pilih frekuensi plan yang digeser:
              </p>
              <div className="flex flex-wrap gap-1">
                {request.planRows.map((pr, idx) => {
                  const active = idx === selectedPlanIdx;
                  return (
                    <button
                      key={pr.planKey}
                      type="button"
                      onClick={() => setSelectedPlanIdx(idx)}
                      className={`px-2 py-1 rounded-lg border text-[10.5px] font-semibold cursor-pointer ${
                        active
                          ? 'bg-amber-50 dark:bg-amber-500/20 border-amber-500 text-amber-900 dark:text-amber-200'
                          : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {pr.frekuensi}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Badge frekuensi aktif */}
          {(isPlanBadge || isPdBadge) && activePlanRow && request.planRows.length === 1 && (
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-500 dark:text-slate-400">Frekuensi Plan:</span>
              <PmFrequencyBadge frekuensi={activePlanRow.frekuensi} showShortCode />
            </div>
          )}

          {/* OPSI 1: BADGE P / ! */}
          {isPlanBadge && activePlanRow && (
            <div className="space-y-1.5">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => triggerChoice('plan_single', 'single')}
                className="w-full text-left px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0b1220] hover:bg-amber-50 dark:hover:bg-amber-500/15 border border-slate-200 dark:border-slate-700/70 hover:border-amber-400 dark:hover:border-amber-500/60 transition-colors cursor-pointer space-y-0.5"
              >
                <div className="font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center justify-between gap-2">
                  <span>Hanya tanggal ini saja</span>
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-500/20 text-sky-800 dark:text-sky-300">
                    1 Tanggal
                  </span>
                </div>
                <p className="text-[10.5px] text-[#475569] dark:text-slate-400 leading-snug">
                  Override tanggal ini ke {formatShortDateId(request.targetIso)}; jadwal{' '}
                  {activePlanRow.frekuensi.toLowerCase()} lainnya tetap di hari semula.
                </p>
              </button>

              {seriesMeta?.supportsSeries && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => triggerChoice('plan_series', 'series')}
                  className="w-full text-left px-3 py-2 rounded-xl bg-amber-50/75 dark:bg-amber-500/10 hover:bg-amber-100/80 dark:hover:bg-amber-500/20 border border-amber-300/80 dark:border-amber-500/40 transition-colors cursor-pointer space-y-0.5"
                >
                  <div className="font-semibold text-amber-950 dark:text-amber-200 flex items-center justify-between gap-2">
                    <span>Semua jadwal seri ini (ubah aturan hari)</span>
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-200/80 dark:bg-amber-500/25 text-amber-900 dark:text-amber-200 shrink-0">
                      {seriesMeta.newHariPelaksanaan}
                    </span>
                  </div>
                  <p className="text-[10.5px] text-amber-900/85 dark:text-amber-200/80 leading-snug">
                    {seriesMeta.summaryLabel}.
                  </p>
                </button>
              )}
            </div>
          )}

          {/* OPSI 2: BADGE D (HISTORY PM) */}
          {isDoneBadge && (
            <div className="space-y-2">
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-300/70 dark:border-emerald-500/35 px-3 py-2 space-y-1 text-[11px] text-emerald-950 dark:text-emerald-200">
                <p className="font-semibold">
                  Update Tanggal Realisasi di History PM ({request.histories.length} data)
                </p>
                <p className="opacity-90 leading-snug">
                  Tanggal pelaksanaan{' '}
                  <strong className="font-mono">
                    {request.histories.map((h) => h.history_code).join(', ')}
                  </strong>{' '}
                  akan otomatis diperbarui ke{' '}
                  <strong>{formatShortDateId(request.targetIso)}</strong>.
                </p>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => triggerChoice('done_only', 'single')}
                className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer transition-colors"
              >
                {isSubmitting
                  ? 'Memindahkan...'
                  : `Pindahkan Tanggal Done ke ${formatShortDateId(request.targetIso)}`}
              </button>
            </div>
          )}

          {/* OPSI 3: BADGE PD (PLAN + DONE) */}
          {isPdBadge && (
            <div className="space-y-2">
              {/* Opsi cakupan untuk komponen Plan (P) bila seri didukung */}
              {seriesMeta?.supportsSeries && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[10.5px]">
                  <span className="text-[#475569] dark:text-slate-400 font-medium">
                    Cakupan Plan (P):
                  </span>
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setPdPlanScope('single')}
                      className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                        pdPlanScope === 'single'
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
                      }`}
                    >
                      Tanggal Ini
                    </button>
                    <button
                      type="button"
                      onClick={() => setPdPlanScope('series')}
                      className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                        pdPlanScope === 'series'
                          ? 'bg-amber-500 text-[#0B0D12]'
                          : 'text-slate-600 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
                      }`}
                    >
                      Semua Seri ({seriesMeta.newHariPelaksanaan})
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => triggerChoice('both_pd', pdPlanScope)}
                  className="w-full text-left px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-400/70 dark:border-emerald-500/45 cursor-pointer space-y-0.5"
                >
                  <div className="font-semibold text-emerald-950 dark:text-emerald-200 flex items-center justify-between gap-2">
                    <span>Keduanya (PD) — Plan &amp; Done</span>
                    <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                      Sinkron
                    </span>
                  </div>
                  <p className="text-[10.5px] text-emerald-900/85 dark:text-emerald-200/80 leading-snug">
                    Pindahkan jadwal Plan &amp; tanggal History PM ({request.histories.map((h) => h.history_code).join(', ')}) bersamaan.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() =>
                    triggerChoice(
                      pdPlanScope === 'series' ? 'plan_series' : 'plan_single',
                      pdPlanScope
                    )
                  }
                  className="w-full text-left px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0b1220] hover:bg-sky-50 dark:hover:bg-sky-500/15 border border-slate-200 dark:border-slate-700/70 hover:border-sky-400 cursor-pointer space-y-0.5"
                >
                  <div className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                    Tanggal Plan (P) saja
                  </div>
                  <p className="text-[10.5px] text-[#475569] dark:text-slate-400 leading-snug">
                    Hanya jadwal rencana yang pindah; History PM (D) tetap di{' '}
                    {formatShortDateId(request.sourceIso)}.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => triggerChoice('done_only', 'single')}
                  className="w-full text-left px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0b1220] hover:bg-emerald-50 dark:hover:bg-emerald-500/10 border border-slate-200 dark:border-slate-700/70 hover:border-emerald-400 cursor-pointer space-y-0.5"
                >
                  <div className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                    Tanggal Done (D) saja
                  </div>
                  <p className="text-[10.5px] text-[#475569] dark:text-slate-400 leading-snug">
                    Hanya tanggal realisasi History PM yang pindah; jadwal rencana (P) tetap di{' '}
                    {formatShortDateId(request.sourceIso)}.
                  </p>
                </button>
              </div>
            </div>
          )}

          {/* Footer Batal */}
          <div className="pt-1.5 border-t border-slate-200 dark:border-slate-700/60 flex items-center justify-end">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onCancel}
              className="px-3 py-1 rounded-lg text-[11px] font-medium text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
            >
              Batal
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
