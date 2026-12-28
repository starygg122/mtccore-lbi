import React from 'react';
import {
  formatShortDateId,
  getPmCellBadgeClass,
  type PmCellCode,
  type PmDayHeader,
  type PmGridCell,
  type PmMatrixMachineRow,
} from '../../utils/pmScheduleEngine';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { HighlightText } from '../../components/ui/HighlightText';
import type { AssetLocationDisplay } from '../../lib/roomCascading';

export interface PmMatrixRowDraftSummary {
  frekuensi: string;
  targetDate: string;
  savedHHMM: string;
}

export interface PmMonthlyMatrixRowProps {
  row: PmMatrixMachineRow;
  rowNo: number;
  days: PmDayHeader[];
  todayWibIso: string;
  isPlanOnly: boolean;
  showSummaryCols: boolean;
  reorderMode: boolean;
  isChecked: boolean;
  isDraggingThis: boolean;
  dropPosition: 'before' | 'after' | null;
  canDragBadges: boolean;
  locationDisplay: AssetLocationDisplay;
  isCompactScale: boolean;
  searchQuery: string;
  firstMachineDraft: PmMatrixRowDraftSummary | null;
  draftCellKeySet: Set<string>;
  onOpenCard: (assetId: string) => void;
  onToggleSelect: (assetId: string) => void;
  onDragStartRow: (e: React.DragEvent, assetId: string) => void;
  onDragOverRow: (e: React.DragEvent, assetId: string) => void;
  onDropRow: (e: React.DragEvent, assetId: string) => void;
  onDragEndRow: () => void;
  onDateCellClick: (row: PmMatrixMachineRow, cell: PmGridCell) => void;
  onCellHoverEnter: (
    e: React.MouseEvent<HTMLTableCellElement>,
    row: PmMatrixMachineRow,
    day: PmDayHeader,
    cell: PmGridCell,
    code: Exclude<PmCellCode, ''>,
    badgeDraggable: boolean
  ) => void;
  onCellHoverLeave: () => void;
  onBadgePointerDown: (
    e: React.PointerEvent<HTMLSpanElement>,
    row: PmMatrixMachineRow,
    cell: PmGridCell,
    code: Exclude<PmCellCode, ''>
  ) => void;
}

/**
 * Baris mesin ter-memoize (React.memo) untuk Matriks Jadwal Bulanan PM.
 * Mengisolasi seluruh 28-31 sel tanggal sehingga perubahan hover tooltip atau
 * interaksi pada baris lain tidak memicu re-render baris mesin lainnya.
 */
export const PmMonthlyMatrixRow: React.FC<PmMonthlyMatrixRowProps> = React.memo(
  ({
    row,
    rowNo,
    days,
    todayWibIso,
    isPlanOnly,
    showSummaryCols,
    reorderMode,
    isChecked,
    isDraggingThis,
    dropPosition,
    canDragBadges,
    locationDisplay,
    isCompactScale,
    searchQuery,
    firstMachineDraft,
    draftCellKeySet,
    onOpenCard,
    onToggleSelect,
    onDragStartRow,
    onDragOverRow,
    onDropRow,
    onDragEndRow,
    onDateCellClick,
    onCellHoverEnter,
    onCellHoverLeave,
    onBadgePointerDown,
  }) => {
    const showFullDoneHighlight = !isPlanOnly && row.allTargetsDone;
    const hasMachineDraft = Boolean(firstMachineDraft);

    const stickyNoBg = isChecked
      ? 'bg-amber-50 dark:bg-[#232018]'
      : 'bg-white dark:bg-[#152033] group-hover:bg-amber-50/95 dark:group-hover:bg-[#1e293b]';

    const stickyNameBg = isChecked
      ? 'bg-amber-50 dark:bg-[#232018]'
      : showFullDoneHighlight
        ? 'bg-emerald-50 dark:bg-[#0e241c] group-hover:bg-emerald-100 dark:group-hover:bg-[#133126]'
        : 'bg-white dark:bg-[#152033] group-hover:bg-amber-50/95 dark:group-hover:bg-[#1e293b]';

    const freqTooltip =
      row.frequencyProgress.length > 0
        ? row.frequencyProgress
            .map((fp) => `${fp.frekuensi}: ${fp.done}/${fp.planned}`)
            .join(' | ')
        : row.hasActivePlan
          ? `Plan aktif (${row.activeFrequencies.join(', ')}) — tidak jatuh pada bulan ini`
          : 'Belum ada plan PM';

    const fullNameTooltip = [
      row.asset.asset_name,
      row.asset.asset_code ? `(${row.asset.asset_code})` : '',
      locationDisplay.fullLabel ? `Lokasi: ${locationDisplay.fullLabel}` : '',
      freqTooltip,
      firstMachineDraft
        ? `Draft lokal tersimpan (${firstMachineDraft.savedHHMM || 'aktif'})`
        : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const subLabelText = isCompactScale
      ? locationDisplay.compactLabel
      : locationDisplay.fullLabel;

    return (
      <tr
        data-row-asset-id={row.asset.id}
        style={{ height: 'var(--row-h)' }}
        draggable={reorderMode}
        onDragStart={(e) => onDragStartRow(e, row.asset.id)}
        onDragOver={(e) => onDragOverRow(e, row.asset.id)}
        onDrop={(e) => onDropRow(e, row.asset.id)}
        onDragEnd={onDragEndRow}
        className={`group transition-colors hover:bg-amber-50/55 dark:hover:bg-amber-500/[0.07] ${
          isDraggingThis ? 'opacity-40' : ''
        } ${
          dropPosition === 'before'
            ? 'shadow-[inset_0_3px_0_#D4AF37]'
            : dropPosition === 'after'
              ? 'shadow-[inset_0_-3px_0_#D4AF37]'
              : ''
        }`}
      >
        {/* Sticky Left Col 1: No */}
        <td
          style={{ left: 0 }}
          className={`sticky z-20 border-r border-slate-200 dark:border-slate-700/60 px-1 py-0 text-center tabular-nums select-none ${stickyNoBg}`}
        >
          {reorderMode ? (
            <div className="flex items-center justify-center gap-1">
              <input
                type="checkbox"
                checked={isChecked}
                onChange={() => onToggleSelect(row.asset.id)}
                aria-label={`Pilih ${row.asset.asset_name}`}
                className="w-3.5 h-3.5 accent-amber-600 dark:accent-[#f59e0b] cursor-pointer"
              />
              <span
                title="Seret untuk memindah baris"
                className="inline-flex items-center justify-center w-4 h-4 rounded text-[#475569] dark:text-slate-400 hover:text-amber-900 dark:hover:text-amber-200 cursor-grab active:cursor-grabbing text-xs leading-none tracking-tighter"
              >
                ⋮⋮
              </span>
              <span className="text-[10.5px] font-semibold text-[#475569] dark:text-slate-400 min-w-[14px] text-right">
                {rowNo}
              </span>
            </div>
          ) : (
            <span className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
              {rowNo}
            </span>
          )}
        </td>

        {/* Sticky Left Col 2: Nama Mesin + Sub-Label Lokasi Aktual + Badge Progress */}
        <td
          style={{ left: 'var(--no-col-w)' }}
          className={`pm-sticky-edge sticky z-20 border-r border-slate-300/80 dark:border-slate-600/80 px-2 py-0.5 overflow-hidden ${stickyNameBg} ${
            showFullDoneHighlight
              ? 'shadow-[inset_3px_0_0_#10B981]'
              : isChecked
                ? 'shadow-[inset_3px_0_0_#D4AF37]'
                : ''
          }`}
        >
          <div className="flex flex-col justify-center min-w-0 max-w-full leading-none">
            <div className="flex items-center gap-1.5 min-w-0 max-w-full">
              <button
                type="button"
                onClick={() => onOpenCard(row.asset.id)}
                title={fullNameTooltip}
                style={{ fontSize: 'var(--table-font-size)' }}
                className={`text-left font-medium text-ellipsis overflow-hidden whitespace-nowrap min-w-0 leading-tight hover:underline cursor-pointer ${
                  showFullDoneHighlight
                    ? 'text-emerald-900 dark:text-emerald-300 font-semibold'
                    : 'text-slate-900 dark:text-[#f8fafc] hover:text-amber-800 dark:hover:text-amber-200'
                }`}
              >
                <HighlightText text={row.asset.asset_name} query={searchQuery} />
              </button>

              {!isPlanOnly && row.frequencyProgress.length > 0 && (
                <span
                  title={freqTooltip}
                  className={`shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-semibold tabular-nums leading-none border ${
                    row.allTargetsDone
                      ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-900 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/40'
                      : row.monthOverdueCount > 0
                        ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-500/35'
                        : row.partialTargetsDone
                          ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-400/50 dark:border-amber-500/35'
                          : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700/60'
                  }`}
                >
                  {row.allTargetsDone && <FlaticonIcon name="check" variant="sr" size="xs" />}
                  {row.monthPlannedCompletedCount}/{row.monthPlanTargetsCount}
                </span>
              )}

              {hasMachineDraft && firstMachineDraft && (
                <span
                  title={`Ada draft checklist tersimpan (${firstMachineDraft.frekuensi} · ${formatShortDateId(firstMachineDraft.targetDate)})`}
                  className="shrink-0 w-1.5 h-1.5 rounded-full bg-amber-500"
                />
              )}
            </div>

            {subLabelText && (
              <p
                title={locationDisplay.fullLabel}
                className={`truncate min-w-0 max-w-full mt-0.5 ${
                  isCompactScale
                    ? 'text-[8.5px] leading-[1.05] font-mono'
                    : 'text-[9.5px] leading-[1.15]'
                } ${
                  locationDisplay.isIncomplete
                    ? 'text-amber-700/80 dark:text-amber-400/75'
                    : 'text-slate-500/90 dark:text-slate-400/80'
                }`}
              >
                <HighlightText text={subLabelText} query={searchQuery} />
              </p>
            )}
          </div>
        </td>

        {/* Dynamic Date Cells */}
        {days.map((d) => {
          const cell = row.cells[d.day];
          const code = cell?.code || '';
          const clickable = Boolean(
            cell && (cell.planCount > 0 || (!isPlanOnly && cell.doneCount > 0))
          );
          const isTodayWib = d.iso === todayWibIso;
          const isCustomRef = d.isRefDate && !isTodayWib;
          const hasCellDraft = draftCellKeySet.has(`${row.asset.id}|${d.iso}`);
          const hasRevisedPlan = Boolean(cell?.planRows.some((pr) => Boolean(pr.revisedFromIso)));
          const hasSmartTooltip = Boolean(
            cell && (code === 'P' || code === 'D' || code === 'PD' || code === '!')
          );
          const badgeDraggable = Boolean(
            canDragBadges &&
              cell &&
              (code === 'P' || code === 'D' || code === 'PD' || code === '!')
          );

          return (
            <td
              key={d.day}
              data-day={d.day}
              data-asset-id={row.asset.id}
              data-iso={d.iso}
              onClick={clickable && cell ? () => onDateCellClick(row, cell) : undefined}
              onMouseEnter={
                hasSmartTooltip && cell && code
                  ? (e) =>
                      onCellHoverEnter(
                        e,
                        row,
                        d,
                        cell,
                        code as Exclude<PmCellCode, ''>,
                        badgeDraggable
                      )
                  : undefined
              }
              onMouseLeave={hasSmartTooltip ? onCellHoverLeave : undefined}
              className={`border-r p-0 text-center align-middle relative ${
                isTodayWib
                  ? 'border-x border-x-amber-500/70 dark:border-x-amber-400/55 bg-amber-50/60 dark:bg-amber-500/[0.09]'
                  : isCustomRef
                    ? 'border-x border-x-sky-500/65 bg-sky-50/50 dark:bg-sky-500/[0.06]'
                    : d.isWeekend
                      ? 'border-slate-200/85 dark:border-slate-700/55 bg-slate-100/80 dark:bg-slate-800/40'
                      : 'border-slate-200/85 dark:border-slate-700/55'
              } ${
                clickable
                  ? 'cursor-pointer hover:bg-amber-100/70 dark:hover:bg-amber-400/15'
                  : ''
              }`}
            >
              {code ? (
                <span
                  onPointerDown={
                    badgeDraggable && cell
                      ? (e) =>
                          onBadgePointerDown(e, row, cell, code as Exclude<PmCellCode, ''>)
                      : undefined
                  }
                  style={{
                    width: 'var(--cell-badge-w)',
                    height: 'var(--cell-badge-h)',
                    fontSize: 'var(--cell-badge-fs)',
                  }}
                  className={`relative inline-flex items-center justify-center rounded font-semibold leading-none select-none transition-transform active:scale-95 ${getPmCellBadgeClass(
                    code
                  )} ${
                    badgeDraggable
                      ? 'cursor-grab active:cursor-grabbing touch-none ring-1 ring-amber-400/75 dark:ring-amber-400/55 hover:ring-2 hover:ring-amber-500'
                      : ''
                  }`}
                >
                  {code}
                  {hasRevisedPlan && (
                    <span
                      aria-hidden="true"
                      className="absolute -bottom-0.5 -left-0.5 w-1.5 h-1.5 rounded-full bg-sky-500 ring-1 ring-white dark:ring-[#152033]"
                    />
                  )}
                  {hasCellDraft && (
                    <span
                      title="Draft checklist tersimpan pada tanggal ini"
                      className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-amber-500 ring-2 ring-white dark:ring-[#152033]"
                    />
                  )}
                </span>
              ) : hasCellDraft ? (
                <span
                  title="Draft checklist tersimpan pada tanggal ini"
                  className="inline-block w-2 h-2 rounded-full bg-amber-500"
                />
              ) : null}
            </td>
          );
        })}

        {/* Optional Summary Columns Right */}
        {showSummaryCols && (
          <td className="border-r border-slate-200 dark:border-slate-700/60 px-1 py-0 text-center text-[10.5px] font-semibold tabular-nums text-amber-700 dark:text-amber-300">
            {row.monthPlanCount > 0 ? row.monthPlanCount : ''}
          </td>
        )}
        {showSummaryCols && !isPlanOnly && (
          <td className="border-r border-slate-200 dark:border-slate-700/60 px-1 py-0 text-center text-[10.5px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
            {row.monthDoneCount > 0 ? row.monthDoneCount : ''}
          </td>
        )}
      </tr>
    );
  }
);

PmMonthlyMatrixRow.displayName = 'PmMonthlyMatrixRow';
