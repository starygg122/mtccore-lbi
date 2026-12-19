import React, { useMemo, useState } from 'react';
import { formatRupiah } from '../../lib/accurateParser';
import {
  EXPENSE_CATEGORY_META,
  OUT_OF_PERIOD_BAR_COLOR,
  STACKED_CATEGORY_ORDER,
  formatBarNominalLabel,
  formatCompactRupiah,
  formatRupiahAxisTick,
  type ExpenseCategory,
  type MasterTimelineBucket,
} from '../../utils/gudangExpenseAnalytics';

interface ExpenseTrendBarChartProps {
  buckets: MasterTimelineBucket[];
  selectedCategories: Set<ExpenseCategory>;
  focusCategory: ExpenseCategory | null;
  focusPeriodKey: string | null;
  onSelectPeriodKey: (key: string) => void;
  height?: number;
}

/**
 * Stacked Bar Chart Tren Belanja MTC (Money Expense):
 * - Kondisi default: Stacked Bar warna-warni sesuai warna identitas masing-masing kategori
 *   (CAPEX = Biru, Boiler = Oranye/Merah Bata, Sparepart = Hijau, Consumable = Kuning/Amber,
 *   Tool = Pink, Jasa = Hijau Tua, Sumur = Ungu).
 * - Kondisi highlight kategori (klik di Komposisi Kategori): segmen kategori terpilih menyala
 *   terang (`fillOpacity = 1`), sementara seluruh segmen kategori lain tetap dirender di posisinya
 *   dengan `fillOpacity = 0.28` (tidak di-hide dan label sumbu-X tidak bergeser).
 * - Menggunakan `masterTimeline` utuh sehingga bucket Rp0 tetap tampil penuh di sumbu-X.
 * - Sumbu-Y & label atas batang memakai formatter auto-scaling presisi (`rb`, `jt`, `M`, `T`).
 */
export const ExpenseTrendBarChart: React.FC<ExpenseTrendBarChartProps> = React.memo(({
  buckets,
  selectedCategories,
  focusCategory,
  focusPeriodKey,
  onSelectPeriodKey,
  height = 295,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const activeCategoryOrder = useMemo(
    () => STACKED_CATEGORY_ORDER.filter((cat) => selectedCategories.has(cat)),
    [selectedCategories]
  );

  const count = buckets.length;
  const selectedIdx = useMemo(
    () => (focusPeriodKey ? buckets.findIndex((b) => b.key === focusPeriodKey) : -1),
    [buckets, focusPeriodKey]
  );
  const activeIdx = hoveredIdx !== null ? hoveredIdx : selectedIdx >= 0 ? selectedIdx : null;
  const activeBucket = activeIdx !== null ? buckets[activeIdx] ?? null : null;

  const hasOutOfPeriod = useMemo(() => buckets.some((b) => b.isOutOfPeriod), [buckets]);

  // Kategori yang benar-benar punya kontribusi > 0 di periode saat ini untuk legenda ringkas
  const legendCategories = useMemo(() => {
    const present = activeCategoryOrder.filter((cat) =>
      buckets.some((b) => !b.isOutOfPeriod && (b.categoryTotals[cat] || 0) > 0)
    );
    return present.length > 0 ? present : activeCategoryOrder;
  }, [activeCategoryOrder, buckets]);

  const { maxVal, yTicks } = useMemo(() => {
    let hi = 0;
    for (const b of buckets) {
      if (b.activeTotal > hi) hi = b.activeTotal;
    }
    const ceilMax = hi <= 0 ? 10_000_000 : hi * 1.22;
    return {
      maxVal: ceilMax,
      yTicks: [0, ceilMax * 0.25, ceilMax * 0.5, ceilMax * 0.75, ceilMax],
    };
  }, [buckets]);

  // Rincian top 3 kategori pada bucket yang sedang di-hover/dipilih (dipanggil sebelum early return)
  const activeBucketBreakdown = useMemo(() => {
    if (!activeBucket || activeBucket.isOutOfPeriod) return [];
    return activeCategoryOrder
      .map((cat) => ({ cat, val: activeBucket.categoryTotals[cat] || 0 }))
      .filter((x) => x.val > 0)
      .sort((a, b) => b.val - a.val)
      .slice(0, 3);
  }, [activeBucket, activeCategoryOrder]);

  if (count === 0) {
    return (
      <div
        style={{ minHeight: `${height}px` }}
        className="w-full rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 flex items-center justify-center p-6 text-xs text-slate-500 dark:text-slate-400"
      >
        Belum ada data periode
      </div>
    );
  }

  const vw = Math.max(760, count > 14 ? count * 52 : 760);
  const vh = height;
  const padL = 62;
  const padR = 16;
  const padT = 28;
  const padB = 40;
  const plotW = vw - padL - padR;
  const plotH = vh - padT - padB;
  const slotW = plotW / Math.max(1, count);
  const barW = Math.min(38, Math.max(10, slotW * 0.54));

  const yFor = (v: number) => padT + plotH - (Math.max(0, v) / Math.max(1e-6, maxVal)) * plotH;

  return (
    <div className="space-y-2.5">
      {/* Legend Kategori Stacked Bar & Live Active Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2.5">
          {legendCategories.map((cat) => {
            const meta = EXPENSE_CATEGORY_META[cat];
            const isDim = focusCategory !== null && focusCategory !== cat;
            return (
              <span
                key={cat}
                className={`inline-flex items-center gap-1.5 font-medium transition-opacity duration-150 ${
                  isDim
                    ? 'text-slate-400 dark:text-slate-500 opacity-40'
                    : 'text-slate-700 dark:text-slate-200 opacity-100'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: meta.color }}
                />
                {meta.label}
              </span>
            );
          })}
          {hasOutOfPeriod && (
            <span className="inline-flex items-center gap-1.5 text-[#94A3B8]">
              <span
                className="w-2.5 h-2.5 rounded-xs shrink-0 opacity-40"
                style={{ backgroundColor: OUT_OF_PERIOD_BAR_COLOR }}
              />
              Di luar periode
            </span>
          )}
        </div>

        {activeBucket && (
          <div className="inline-flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/50 dark:border-amber-500/35 tabular-nums">
            <span className="font-semibold text-amber-800 dark:text-amber-300">
              {activeBucket.fullLabel}
            </span>
            {activeBucket.isOutOfPeriod && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-white/[0.06] text-slate-600 dark:text-slate-400">
                Historis
              </span>
            )}
            {focusCategory ? (
              <>
                <span
                  className="text-[#0f172a] dark:text-[#f8fafc] font-semibold"
                  title={formatRupiah(activeBucket.highlightTotal)}
                >
                  <span className="text-[#475569] dark:text-slate-400 font-normal mr-1">
                    {focusCategory}:
                  </span>
                  {formatCompactRupiah(activeBucket.highlightTotal)}
                </span>
                <span className="text-[#475569] dark:text-slate-400">
                  ({activeBucket.highlightPoCount} PO · {activeBucket.highlightRowCount} baris)
                </span>
                {activeBucket.activeTotal > activeBucket.highlightTotal && (
                  <span className="text-slate-500 dark:text-slate-400">
                    Total: {formatCompactRupiah(activeBucket.activeTotal)}
                  </span>
                )}
              </>
            ) : (
              <>
                <span
                  className="text-[#0f172a] dark:text-[#f8fafc] font-semibold"
                  title={formatRupiah(activeBucket.activeTotal)}
                >
                  {formatCompactRupiah(activeBucket.activeTotal)}
                </span>
                <span className="text-[#475569] dark:text-slate-400">
                  ({activeBucket.poCount} PO · {activeBucket.rowCount} baris)
                </span>
                {activeBucketBreakdown.length > 1 && (
                  <span className="hidden sm:inline-flex items-center gap-1.5 text-[10px] text-[#475569] dark:text-slate-400 border-l border-slate-300 dark:border-slate-700 pl-2">
                    {activeBucketBreakdown.map((item) => (
                      <span key={item.cat} className="inline-flex items-center gap-1">
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: EXPENSE_CATEGORY_META[item.cat].color }}
                        />
                        {item.cat} {formatCompactRupiah(item.val, true)}
                      </span>
                    ))}
                  </span>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* SVG Canvas */}
      <div className="w-full rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-2 overflow-x-auto">
        <svg
          viewBox={`0 0 ${vw} ${vh}`}
          style={{ minWidth: count > 14 ? `${vw}px` : undefined }}
          className="w-full h-auto block select-none"
          role="img"
          aria-label="Grafik stacked bar tren belanja MTC per kategori"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          {/* Horizontal Gridlines & Y Ticks (Auto-scaled rb / jt / M / T) */}
          {yTicks.map((t, i) => {
            const y = yFor(t);
            return (
              <g key={i}>
                <line
                  x1={padL}
                  y1={y}
                  x2={vw - padR}
                  y2={y}
                  stroke="var(--chart-grid)"
                  strokeDasharray="3 4"
                />
                <text
                  x={padL - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="var(--chart-axis)"
                  fontSize="10"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  {formatRupiahAxisTick(t)}
                </text>
              </g>
            );
          })}

          {/* Baseline X-axis */}
          <line
            x1={padL}
            y1={padT + plotH}
            x2={vw - padR}
            y2={padT + plotH}
            stroke="var(--chart-baseline)"
          />

          {/* Master Timeline Buckets (semua slot dirender berurutan, tidak pernah di-hide) */}
          {buckets.map((bucket, idx) => {
            const x0 = padL + idx * slotW;
            const bx = x0 + (slotW - barW) / 2;
            const isSel = selectedIdx === idx;
            const isHov = hoveredIdx === idx;
            const isPeriodDimmed = selectedIdx >= 0 && !isSel;

            const activeTotalY = yFor(bucket.activeTotal);
            const activeTotalH = Math.max(0, padT + plotH - activeTotalY);

            const hasHighlightValue = Boolean(focusCategory && bucket.highlightTotal > 0);
            const displayLabelVal = focusCategory ? bucket.highlightTotal : bucket.activeTotal;
            const labelText =
              !bucket.isOutOfPeriod && displayLabelVal > 0
                ? formatBarNominalLabel(displayLabelVal)
                : '';

            // Hitung segmen Stacked Bar per kategori (hanya kategori terpilih di FILTER dengan nilai > 0)
            let accum = 0;
            const segments: Array<{
              cat: ExpenseCategory;
              y: number;
              h: number;
              color: string;
              isHighlightedSeg: boolean;
            }> = [];

            if (!bucket.isOutOfPeriod) {
              for (const cat of activeCategoryOrder) {
                const v = Math.max(0, bucket.categoryTotals[cat] || 0);
                if (v <= 0) continue;
                const yTop = yFor(accum + v);
                const yBot = yFor(accum);
                accum += v;
                const segH = Math.max(1.5, yBot - yTop);
                segments.push({
                  cat,
                  y: yTop,
                  h: segH,
                  color: EXPENSE_CATEGORY_META[cat].color,
                  isHighlightedSeg: focusCategory === cat,
                });
              }
            }

            const labelY = Math.max(padT - 8, activeTotalY - 6);
            const outOfPeriodOpacity = isHov || isSel ? 0.5 : focusCategory || isPeriodDimmed ? 0.2 : 0.34;

            return (
              <g
                key={bucket.key}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIdx(idx)}
                onClick={() => onSelectPeriodKey(bucket.key)}
              >
                {/* Invisible hit-area full height agar slot bernilai 0 tetap bisa di-hover & diklik */}
                <rect
                  x={x0 + 2}
                  y={padT}
                  width={Math.max(8, slotW - 4)}
                  height={plotH + padB - 6}
                  rx="6"
                  fill={
                    isSel
                      ? 'var(--chart-select-bg)'
                      : isHov
                        ? 'var(--chart-hover-bg)'
                        : 'transparent'
                  }
                  stroke={isSel ? 'var(--chart-select-border)' : 'none'}
                  strokeWidth="1"
                />

                {bucket.isOutOfPeriod ? (
                  /* Batang historis di luar rentang periode aktif -> abu-abu netral */
                  <rect
                    x={bx}
                    y={activeTotalY}
                    width={barW}
                    height={activeTotalH}
                    rx="3"
                    fill={OUT_OF_PERIOD_BAR_COLOR}
                    fillOpacity={outOfPeriodOpacity}
                    className="transition-opacity duration-200"
                  />
                ) : (
                  /* Stacked Bar berwarna identitas per kategori; highlight kategori menyala (1), lainnya dimmed (0.28) */
                  segments.map((seg, sIdx) => {
                    const isTop = sIdx === segments.length - 1;
                    let segOpacity = 0.96;
                    if (focusCategory) {
                      segOpacity = seg.isHighlightedSeg
                        ? isPeriodDimmed && !isHov
                          ? 0.4
                          : 1
                        : isHov
                        ? 0.35
                        : 0.28;
                    } else if (isPeriodDimmed && !isHov) {
                      segOpacity = 0.28;
                    }

                    return (
                      <rect
                        key={seg.cat}
                        x={bx}
                        y={seg.y}
                        width={barW}
                        height={seg.h}
                        rx={isTop ? 2.5 : 0.5}
                        fill={seg.color}
                        fillOpacity={segOpacity}
                        stroke={seg.isHighlightedSeg ? 'var(--chart-bar-highlight-stroke)' : 'none'}
                        strokeWidth={seg.isHighlightedSeg ? 0.75 : 0}
                        className="transition-opacity duration-200"
                      />
                    );
                  })
                )}

                {/* Label nominal auto-scaled di atas batang */}
                {labelText && (count <= 16 || isHov || isSel || hasHighlightValue) && (
                  <text
                    x={x0 + slotW / 2}
                    y={labelY}
                    textAnchor="middle"
                    fill={
                      isSel || isHov
                        ? 'var(--chart-text)'
                        : focusCategory
                          ? 'var(--chart-axis-active)'
                          : 'var(--chart-subtext)'
                    }
                    fillOpacity={isPeriodDimmed && !isHov ? 0.35 : 0.96}
                    fontSize={count > 12 ? '8.5' : '9.5'}
                    fontWeight="600"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    paintOrder="stroke"
                    stroke="var(--chart-halo)"
                    strokeWidth="3"
                    strokeLinejoin="round"
                    className="transition-opacity duration-150"
                  >
                    {labelText}
                  </text>
                )}

                {/* Label Sumbu-X */}
                <text
                  x={x0 + slotW / 2}
                  y={vh - 14}
                  textAnchor="middle"
                  fill={
                    isSel || isHov
                      ? 'var(--chart-axis-active)'
                      : bucket.isOutOfPeriod
                        ? 'var(--chart-axis)'
                        : 'var(--chart-subtext)'
                  }
                  fontSize={count > 16 ? '9' : '10'}
                  fontWeight={isSel || (!bucket.isOutOfPeriod && hasHighlightValue) ? '600' : '400'}
                >
                  {bucket.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
});
ExpenseTrendBarChart.displayName = 'ExpenseTrendBarChart';
