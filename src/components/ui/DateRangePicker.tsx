import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SHORT_MONTHS_ID, formatDateIdStandard } from '../../lib/dateFormat';
import { STANDARD_YEAR_OPTIONS } from '../../utils/gudangExpenseAnalytics';
import { FlaticonIcon } from './FlaticonIcon';
import { SearchableSelect } from './SearchableSelect';

interface DateRangePickerProps {
  from: string;
  to: string;
  active: boolean;
  onApply: (from: string, to: string) => void;
  onActivate?: () => void;
  years?: readonly string[];
  className?: string;
}

const WEEKDAY_LABELS = ['Sn', 'Sl', 'Rb', 'Km', 'Jm', 'Sb', 'Mg'] as const;

function parseIsoParts(iso: string): { year: number; month: number; day: number } | null {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!Number.isFinite(year) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function toIsoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function buildCalendarDays(
  year: number,
  month: number
): Array<{ iso: string; day: number; inMonth: boolean }> {
  const firstDow = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prevMonthDate = new Date(Date.UTC(year, month - 1, 0));
  const prevYear = prevMonthDate.getUTCFullYear();
  const prevMonth = prevMonthDate.getUTCMonth() + 1;
  const prevDays = prevMonthDate.getUTCDate();

  const nextMonthDate = new Date(Date.UTC(year, month, 1));
  const nextYear = nextMonthDate.getUTCFullYear();
  const nextMonth = nextMonthDate.getUTCMonth() + 1;

  const cells: Array<{ iso: string; day: number; inMonth: boolean }> = [];

  for (let i = firstDow - 1; i >= 0; i -= 1) {
    const d = prevDays - i;
    cells.push({ iso: toIsoDate(prevYear, prevMonth, d), day: d, inMonth: false });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push({ iso: toIsoDate(year, month, d), day: d, inMonth: true });
  }
  const trailing = cells.length <= 35 ? 35 - cells.length : 42 - cells.length;
  for (let d = 1; d <= trailing; d += 1) {
    cells.push({ iso: toIsoDate(nextYear, nextMonth, d), day: d, inMonth: false });
  }
  return cells;
}

function shiftMonthTuple(
  year: number,
  month: number,
  delta: number
): { year: number; month: number } {
  const dt = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1 };
}

function formatShortCompactDate(iso: string): string {
  const p = parseIsoParts(iso);
  if (!p) return '-';
  return `${String(p.day).padStart(2, '0')} ${SHORT_MONTHS_ID[p.month - 1]} ${p.year}`;
}

export const DateRangePicker: React.FC<DateRangePickerProps> = ({
  from,
  to,
  active,
  onApply,
  onActivate,
  years = STANDARD_YEAR_OPTIONS,
  className = '',
}) => {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 600,
  });

  const initialParts = parseIsoParts(from) || parseIsoParts(to) || { year: 2026, month: 1, day: 1 };
  const [leftView, setLeftView] = useState<{ year: number; month: number }>({
    year: initialParts.year,
    month: initialParts.month,
  });
  const [rightView, setRightView] = useState<{ year: number; month: number }>(() => {
    const endParts = parseIsoParts(to);
    if (
      endParts &&
      (endParts.year !== initialParts.year || endParts.month !== initialParts.month)
    ) {
      return { year: endParts.year, month: endParts.month };
    }
    return shiftMonthTuple(initialParts.year, initialParts.month, 1);
  });

  const [draftFrom, setDraftFrom] = useState<string>(from);
  const [draftTo, setDraftTo] = useState<string>(to);
  const [pickingStage, setPickingStage] = useState<'start' | 'end'>('start');
  const [hoverIso, setHoverIso] = useState<string | null>(null);

  const yearChoices = useMemo(() => {
    const set = new Set<string>(years);
    const p1 = parseIsoParts(from);
    const p2 = parseIsoParts(to);
    if (p1) set.add(String(p1.year));
    if (p2) set.add(String(p2.year));
    return [...set].sort((a, b) => Number(a) - Number(b));
  }, [years, from, to]);

  const computePopupPosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const desiredW = Math.min(620, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - desiredW - 12));
    const spaceBelow = window.innerHeight - rect.bottom;
    const popupEstH = 410;
    const top =
      spaceBelow >= popupEstH || rect.top < popupEstH
        ? Math.min(rect.bottom + 8, window.innerHeight - 120)
        : Math.max(12, rect.top - popupEstH - 8);
    setCoords({ top, left, width: desiredW });
  };

  const handleOpenToggle = () => {
    if (!open) {
      const fParts = parseIsoParts(from);
      const tParts = parseIsoParts(to);
      setDraftFrom(from);
      setDraftTo(to);
      setPickingStage('start');
      setHoverIso(null);
      if (fParts) {
        setLeftView({ year: fParts.year, month: fParts.month });
        if (tParts && (tParts.year !== fParts.year || tParts.month !== fParts.month)) {
          setRightView({ year: tParts.year, month: tParts.month });
        } else {
          setRightView(shiftMonthTuple(fParts.year, fParts.month, 1));
        }
      }
      computePopupPosition();
      onActivate?.();
      setOpen(true);
    } else {
      setOpen(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[data-searchable-select-panel="true"]')) return;
        setOpen(false);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('[data-searchable-select-panel="true"]')) return;
      if (
        popupRef.current &&
        !popupRef.current.contains(target as Node) &&
        triggerRef.current &&
        !triggerRef.current.contains(target as Node)
      ) {
        setOpen(false);
      }
    };
    const onResize = () => computePopupPosition();
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const handleDayClick = (iso: string) => {
    if (pickingStage === 'start') {
      setDraftFrom(iso);
      setDraftTo('');
      setPickingStage('end');
    } else {
      const [s, e] = draftFrom && iso < draftFrom ? [iso, draftFrom] : [draftFrom || iso, iso];
      setDraftFrom(s);
      setDraftTo(e);
      setPickingStage('start');
    }
  };

  const previewStart = useMemo(() => {
    if (pickingStage === 'end' && draftFrom && hoverIso) {
      return hoverIso < draftFrom ? hoverIso : draftFrom;
    }
    return draftFrom;
  }, [pickingStage, draftFrom, hoverIso]);

  const previewEnd = useMemo(() => {
    if (pickingStage === 'end' && draftFrom && hoverIso) {
      return hoverIso < draftFrom ? draftFrom : hoverIso;
    }
    return draftTo || draftFrom;
  }, [pickingStage, draftFrom, draftTo, hoverIso]);

  const handleApplyRange = () => {
    if (!draftFrom) return;
    const finalEnd = draftTo || draftFrom;
    const [s, e] = draftFrom <= finalEnd ? [draftFrom, finalEnd] : [finalEnd, draftFrom];
    onApply(s, e);
    setOpen(false);
  };

  const handleQuickShortcut = (start: string, end: string) => {
    setDraftFrom(start);
    setDraftTo(end);
    setPickingStage('start');
    onApply(start, end);
    setOpen(false);
  };

  const renderMonthGrid = (
    view: { year: number; month: number },
    setView: React.Dispatch<React.SetStateAction<{ year: number; month: number }>>,
    panelLabel: string
  ) => {
    const cells = buildCalendarDays(view.year, view.month);
    return (
      <div className="flex-1 min-w-[240px] space-y-2">
        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => setView((v) => shiftMonthTuple(v.year, v.month, -1))}
            className="w-7 h-7 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-amber-700 dark:hover:text-amber-300 hover:border-amber-400/60 flex items-center justify-center cursor-pointer transition-colors"
            title="Bulan sebelumnya"
            aria-label={`Bulan sebelumnya (${panelLabel})`}
          >
            <FlaticonIcon name="angle-small-left" size="sm" />
          </button>

          <div className="flex items-center gap-1">
            <SearchableSelect
              value={view.month}
              onChange={(val) => setView((v) => ({ ...v, month: Number(val) }))}
              aria-label={`Pilih bulan (${panelLabel})`}
              className="bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-medium text-[#0f172a] dark:text-[#f8fafc] focus:outline-none focus:border-amber-500 cursor-pointer"
            >
              {SHORT_MONTHS_ID.map((m, idx) => (
                <option key={m} value={idx + 1}>
                  {m}
                </option>
              ))}
            </SearchableSelect>
            <SearchableSelect
              value={String(view.year)}
              onChange={(val) => setView((v) => ({ ...v, year: Number(val) }))}
              aria-label={`Pilih tahun (${panelLabel})`}
              className="bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-medium text-[#0f172a] dark:text-[#f8fafc] tabular-nums focus:outline-none focus:border-amber-500 cursor-pointer"
            >
              {yearChoices.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </SearchableSelect>
          </div>

          <button
            type="button"
            onClick={() => setView((v) => shiftMonthTuple(v.year, v.month, 1))}
            className="w-7 h-7 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-amber-700 dark:hover:text-amber-300 hover:border-amber-400/60 flex items-center justify-center cursor-pointer transition-colors"
            title="Bulan berikutnya"
            aria-label={`Bulan berikutnya (${panelLabel})`}
          >
            <FlaticonIcon name="angle-small-right" size="sm" />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-0.5 text-center">
          {WEEKDAY_LABELS.map((wd) => (
            <span key={wd} className="text-[10px] font-medium text-slate-500 dark:text-slate-400 py-1">
              {wd}
            </span>
          ))}
          {cells.map((cell) => {
            const isStart = Boolean(previewStart && cell.iso === previewStart);
            const isEnd = Boolean(previewEnd && cell.iso === previewEnd);
            const isInRange = Boolean(
              previewStart && previewEnd && cell.iso > previewStart && cell.iso < previewEnd
            );
            const isEdge = isStart || isEnd;

            return (
              <button
                key={cell.iso}
                type="button"
                onClick={() => handleDayClick(cell.iso)}
                onMouseEnter={() => {
                  if (pickingStage === 'end') setHoverIso(cell.iso);
                }}
                className={`h-7 text-[11px] tabular-nums cursor-pointer transition-colors ${
                  isEdge
                    ? 'bg-[#f59e0b] text-[#0f172a] font-semibold rounded-md'
                    : isInRange
                      ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-900 dark:text-amber-200 font-medium rounded-md'
                      : cell.inMonth
                        ? 'text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] rounded-md'
                        : 'text-slate-400 dark:text-slate-600 hover:bg-slate-100/60 dark:hover:bg-white/[0.04] rounded-md'
                }`}
              >
                {cell.day}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const triggerText =
    active && from && to
      ? `${formatShortCompactDate(from)} – ${formatShortCompactDate(to)}`
      : 'Rentang Tanggal';

  return (
    <div className={`inline-flex ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleOpenToggle}
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
          active || open
            ? 'bg-amber-50 dark:bg-[#1e293b] border-amber-400 dark:border-amber-500/60 text-amber-900 dark:text-amber-300'
            : 'bg-white dark:bg-[#0b1220] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600 hover:text-[#0f172a] dark:hover:text-white'
        }`}
        title="Pilih rentang tanggal"
      >
        <FlaticonIcon
          name="calendar-check"
          variant={active ? 'sr' : 'rr'}
          size="sm"
          className={
            active ? 'text-amber-700 dark:text-[#f59e0b]' : 'text-slate-500 dark:text-slate-400'
          }
        />
        <span className="tabular-nums whitespace-nowrap">{triggerText}</span>
        <FlaticonIcon
          name="angle-small-down"
          size="xs"
          className={`text-slate-400 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popupRef}
            role="dialog"
            aria-label="Pemilih rentang tanggal"
            style={{ top: coords.top, left: coords.left, width: coords.width }}
            className="fixed z-[100] max-h-[calc(100vh-24px)] overflow-y-auto rounded-xl bg-white dark:bg-[#182234] border border-slate-200 dark:border-slate-700 shadow-[var(--shadow-luxury-popover)] p-4 space-y-3 text-[#0f172a] dark:text-[#f8fafc]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-700/70">
              <div className="flex items-center gap-2 text-xs">
                <span className="px-2 py-1 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 tabular-nums">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 mr-1.5">
                    Mulai:
                  </span>
                  <span className="font-medium text-amber-800 dark:text-amber-300">
                    {draftFrom ? formatDateIdStandard(draftFrom) : 'Pilih tanggal'}
                  </span>
                </span>
                <span className="text-slate-400">→</span>
                <span className="px-2 py-1 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 tabular-nums">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 mr-1.5">
                    Akhir:
                  </span>
                  <span className="font-medium text-amber-800 dark:text-amber-300">
                    {draftTo
                      ? formatDateIdStandard(draftTo)
                      : pickingStage === 'end'
                        ? 'Pilih tanggal akhir'
                        : draftFrom
                          ? formatDateIdStandard(draftFrom)
                          : 'Pilih tanggal'}
                  </span>
                </span>
              </div>

              <button
                type="button"
                onClick={() => setOpen(false)}
                className="w-7 h-7 rounded-lg text-slate-500 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08] flex items-center justify-center cursor-pointer"
                aria-label="Tutup kalender"
              >
                <FlaticonIcon name="cross-small" size="sm" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {renderMonthGrid(leftView, setLeftView, 'Panel Kiri')}
              {renderMonthGrid(rightView, setRightView, 'Panel Kanan')}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-200 dark:border-slate-700/70">
              <div className="flex flex-wrap items-center gap-1.5">
                {(['2024', '2025', '2026'] as const).map((yr) => (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => handleQuickShortcut(`${yr}-01-01`, `${yr}-12-31`)}
                    className="px-2 py-1 rounded-md text-[11px] font-medium bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 text-[#475569] dark:text-slate-400 hover:text-amber-800 dark:hover:text-amber-300 hover:border-amber-400/60 cursor-pointer transition-colors tabular-nums"
                  >
                    Tahun {yr}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => handleQuickShortcut('2025-01-01', '2026-12-31')}
                  className="px-2 py-1 rounded-md text-[11px] font-medium bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 text-[#475569] dark:text-slate-400 hover:text-amber-800 dark:hover:text-amber-300 hover:border-amber-400/60 cursor-pointer transition-colors tabular-nums"
                >
                  2025 – 2026
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-[#475569] dark:text-slate-300 hover:text-[#0f172a] dark:hover:text-white bg-slate-100 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={!draftFrom}
                  onClick={handleApplyRange}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#f59e0b] text-[#0f172a] hover:bg-[#d97706] hover:text-white dark:hover:bg-[#fbbf24] dark:hover:text-[#0f172a] disabled:opacity-40 cursor-pointer transition-colors"
                >
                  Terapkan
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
