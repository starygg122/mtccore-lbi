import React, { useMemo, useState } from 'react';
import { formatRupiah } from '../../lib/accurateParser';
import {
  EXPENSE_CATEGORY_META,
  NEUTRAL_MULTI_CATEGORY_COLOR,
  OUT_OF_PERIOD_BAR_COLOR,
  formatBarNominalLabel,
  formatCompactRupiah,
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

function fmtYAxis(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1).replace('.', ',')}M`;
  if (n >= 1_000_000) return `${Math.round(n / 1_000_000)}jt`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}rb`;
  return `${Math.round(n)}`;
}

/**
 * Grafik Batang Tren Belanja Gudangku yang mematuhi penuh:
 * - Master Timeline utuh (slot 0 tetap dirender, label sumbu-X tidak pernah hilang/bergeser)
 * - Aturan 1: 1 kategori filter aktif -> warna identitas kategori
 * - Aturan 2: >1 kategori filter aktif -> 1 warna netral seragam (#F59E0B)
 * - Aturan 3: Highlight dari Komposisi Kategori -> kategori disorot warna identitas (opacity 1),
 *             batang/komponen non-terpilih tetap dirender pada posisinya dengan fillOpacity 0.3
 * - Aturan 4: Tinggi batang & angka label di atasnya = nominal khusus kategori terpilih/aktif
 * - Aturan 5: Batang di luar rentang periode aktif -> abu-abu netral (#D1D5DB)
 */
export const ExpenseTrendBarChart: React.FC<ExpenseTrendBarChartProps> = ({
  buckets,
  selectedCategories,
  focusCategory,
  focusPeriodKey,
  onSelectPeriodKey,
  height = 285,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const singleFilterCategory: ExpenseCategory | null = useMemo(() => {
    if (selectedCategories.size === 1) {
      return [...selectedCategories][0] ?? null;
    }
    return null;
  }, [selectedCategories]);

  // Warna dasar batang in-period sesuai Aturan 1 & Aturan 2
  const baseInPeriodColor = singleFilterCategory
    ? EXPENSE_CATEGORY_META[singleFilterCategory].color
    : NEUTRAL_MULTI_CATEGORY_COLOR;

  const highlightColor = focusCategory ? EXPENSE_CATEGORY_META[focusCategory].color : baseInPeriodColor;

  const count = buckets.length;
  const selectedIdx = useMemo(
    () => (focusPeriodKey ? buckets.findIndex((b) => b.key === focusPeriodKey) : -1),
    [buckets, focusPeriodKey]
  );
  const activeIdx = hoveredIdx !== null ? hoveredIdx : selectedIdx >= 0 ? selectedIdx : null;
  const activeBucket = activeIdx !== null ? buckets[activeIdx] ?? null : null;

  const hasOutOfPeriod = useMemo(() => buckets.some((b) => b.isOutOfPeriod), [buckets]);

  const { maxVal, yTicks } = useMemo(() => {
    let hi = 0;
    for (const b of buckets) {
      const candidate = Math.max(b.activeTotal, b.highlightTotal);
      if (candidate > hi) hi = candidate;
    }
    const ceilMax = hi <= 0 ? 10_000_000 : hi * 1.22;
    return {
      maxVal: ceilMax,
      yTicks: [0, ceilMax * 0.25, ceilMax * 0.5, ceilMax * 0.75, ceilMax],
    };
  }, [buckets]);

  if (count === 0) {
    return (
      <div
        style={{ minHeight: `${height}px` }}
        className="w-full rounded-xl bg-[#0B0D12] border border-white/[0.06] flex items-center justify-center p-6 text-xs text-[#71717A]"
      >
        Belum ada slot periode untuk ditampilkan.
      </div>
    );
  }

  // Lebar SVG adaptif: jika bucket > 16, gunakan min-width lebih lebar dalam kontainer scroll horizontal agar label tidak bertabrakan
  const vw = Math.max(760, count > 14 ? count * 52 : 760);
  const vh = height;
  const padL = 54;
  const padR = 16;
  const padT = 26;
  const padB = 40;
  const plotW = vw - padL - padR;
  const plotH = vh - padT - padB;
  const slotW = plotW / Math.max(1, count);
  const barW = Math.min(38, Math.max(10, slotW * 0.54));

  const yFor = (v: number) => padT + plotH - (Math.max(0, v) / Math.max(1e-6, maxVal)) * plotH;

  const legendMainLabel = focusCategory
    ? `Sorotan: ${EXPENSE_CATEGORY_META[focusCategory].label}`
    : singleFilterCategory
    ? `Kategori: ${EXPENSE_CATEGORY_META[singleFilterCategory].label}`
    : `Belanja Filter Aktif (${selectedCategories.size} kategori)`;

  const legendMainColor = focusCategory ? highlightColor : baseInPeriodColor;

  return (
    <div className="space-y-2.5">
      {/* Legend & Live Active Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-[#E4E4E7] font-medium">
            <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ backgroundColor: legendMainColor }} />
            {legendMainLabel}
          </span>
          {focusCategory && (
            <span className="inline-flex items-center gap-1.5 text-[#94A3B8]">
              <span
                className="w-2.5 h-2.5 rounded-xs shrink-0 opacity-30"
                style={{ backgroundColor: baseInPeriodColor }}
              />
              Non-sorotan (dimmed 30%)
            </span>
          )}
          {hasOutOfPeriod && (
            <span className="inline-flex items-center gap-1.5 text-[#94A3B8]">
              <span
                className="w-2.5 h-2.5 rounded-xs shrink-0 opacity-45"
                style={{ backgroundColor: OUT_OF_PERIOD_BAR_COLOR }}
              />
              Di luar periode aktif
            </span>
          )}
        </div>

        {activeBucket && (
          <div className="inline-flex flex-wrap items-center gap-2.5 px-2.5 py-1 rounded-lg bg-[#141821] border border-[#D4AF37]/30 tabular-nums">
            <span className="font-semibold text-[#F3DC99]">{activeBucket.fullLabel}</span>
            {activeBucket.isOutOfPeriod && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-[#A1A1AA]">
                Konteks Historis
              </span>
            )}
            {focusCategory ? (
              <>
                <span className="text-[#F8FAFC] font-semibold">
                  <span className="text-[#A1A1AA] font-normal mr-1">{focusCategory}:</span>
                  {formatRupiah(activeBucket.highlightTotal)}
                </span>
                <span className="text-[#94A3B8]">
                  ({activeBucket.highlightPoCount} PO · {activeBucket.highlightRowCount} baris)
                </span>
                {activeBucket.activeTotal > activeBucket.highlightTotal && (
                  <span className="text-[#71717A]">
                    Total filter: {formatCompactRupiah(activeBucket.activeTotal)}
                  </span>
                )}
              </>
            ) : (
              <>
                <span className="text-[#F8FAFC] font-semibold">
                  {formatRupiah(activeBucket.activeTotal)}
                </span>
                <span className="text-[#94A3B8]">
                  ({activeBucket.poCount} PO · {activeBucket.rowCount} baris)
                </span>
              </>
            )}
          </div>
        )}
      </div>

      {/* SVG Canvas */}
      <div className="w-full rounded-xl bg-[#0B0D12] border border-white/[0.06] p-2 overflow-x-auto">
        <svg
          viewBox={`0 0 ${vw} ${vh}`}
          style={{ minWidth: count > 14 ? `${vw}px` : undefined }}
          className="w-full h-auto block select-none"
          role="img"
          aria-label="Grafik tren belanja bulanan"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          {/* Horizontal Gridlines & Y Ticks */}
          {yTicks.map((t, i) => {
            const y = yFor(t);
            return (
              <g key={i}>
                <line
                  x1={padL}
                  y1={y}
                  x2={vw - padR}
                  y2={y}
                  stroke="rgba(255,255,255,0.07)"
                  strokeDasharray="3 4"
                />
                <text
                  x={padL - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="#71717A"
                  fontSize="10"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  {fmtYAxis(t)}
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
            stroke="rgba(255,255,255,0.12)"
          />

          {/* Master Timeline Buckets (semua slot dirender berurutan, tidak pernah di-hide) */}
          {buckets.map((bucket, idx) => {
            const x0 = padL + idx * slotW;
            const bx = x0 + (slotW - barW) / 2;
            const isSel = selectedIdx === idx;
            const isHov = hoveredIdx === idx;
            const isPeriodDimmed = selectedIdx >= 0 && !isSel;

            const activeH = Math.max(0, padT + plotH - yFor(bucket.activeTotal));
            const activeY = yFor(bucket.activeTotal);
            const hlH = Math.max(0, padT + plotH - yFor(bucket.highlightTotal));
            const hlY = yFor(bucket.highlightTotal);

            // Tentukan label angka di atas batang sesuai Aturan 4
            const hasHighlightValue = Boolean(focusCategory && bucket.highlightTotal > 0);
            const displayLabelVal = focusCategory
              ? bucket.highlightTotal
              : bucket.activeTotal;
            const labelText =
              !bucket.isOutOfPeriod && displayLabelVal > 0
                ? formatBarNominalLabel(displayLabelVal)
                : '';
            const labelY = Math.max(
              padT - 6,
              (focusCategory ? hlY : activeY) - 6
            );

            // Opacity rules (Requirement 2, Aturan 3, Aturan 5, Requirement 5)
            const outOfPeriodOpacity = isHov || isSel ? 0.55 : focusCategory || isPeriodDimmed ? 0.22 : 0.38;
            const baseOpacityWhenNoHighlight = isPeriodDimmed && !isHov ? 0.3 : 1;
            const dimmedNonSelectedOpacity = isHov ? 0.45 : 0.3;
            const highlightedOpacity = isPeriodDimmed && !isHov ? 0.35 : 1;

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
                      ? 'rgba(212, 175, 55, 0.10)'
                      : isHov
                      ? 'rgba(255, 255, 255, 0.04)'
                      : 'transparent'
                  }
                  stroke={isSel ? 'rgba(212, 175, 55, 0.45)' : 'none'}
                  strokeWidth="1"
                />

                {bucket.isOutOfPeriod ? (
                  /* ATURAN 5: Batang di luar rentang periode aktif -> abu-abu netral (#D1D5DB) */
                  <rect
                    x={bx}
                    y={activeY}
                    width={barW}
                    height={activeH}
                    rx="3"
                    fill={OUT_OF_PERIOD_BAR_COLOR}
                    fillOpacity={outOfPeriodOpacity}
                    className="transition-opacity duration-200"
                  />
                ) : focusCategory ? (
                  /* ATURAN 3 & REQ 2: Mode highlight kategori dari Komposisi Kategori */
                  <>
                    {/* Latar/batang non-terpilih tetap dirender pada posisinya dengan fillOpacity 0.3 */}
                    <rect
                      x={bx}
                      y={activeY}
                      width={barW}
                      height={activeH}
                      rx="3"
                      fill={baseInPeriodColor}
                      fillOpacity={hasHighlightValue ? 0.25 : dimmedNonSelectedOpacity}
                      className="transition-opacity duration-200"
                    />
                    {/* Batang kategori yang disorot tampil penuh (opacity 1) dengan warna identitasnya */}
                    <rect
                      x={bx}
                      y={hlY}
                      width={barW}
                      height={hlH}
                      rx="3"
                      fill={highlightColor}
                      fillOpacity={hasHighlightValue ? highlightedOpacity : 0}
                      className="transition-opacity duration-200"
                    />
                  </>
                ) : (
                  /* ATURAN 1 & ATURAN 2: Filter 1 kategori = warna identitas; >1 kategori = 1 warna seragam */
                  <rect
                    x={bx}
                    y={activeY}
                    width={barW}
                    height={activeH}
                    rx="3"
                    fill={baseInPeriodColor}
                    fillOpacity={baseOpacityWhenNoHighlight}
                    className="transition-opacity duration-200"
                  />
                )}

                {/* ATURAN 4: Label nominal khusus kategori aktif/terpilih di atas batang */}
                {labelText && (count <= 16 || isHov || isSel || hasHighlightValue) && (
                  <text
                    x={x0 + slotW / 2}
                    y={labelY}
                    textAnchor="middle"
                    fill={
                      isSel || isHov
                        ? '#F8FAFC'
                        : focusCategory
                        ? '#F3DC99'
                        : '#CBD5E1'
                    }
                    fillOpacity={isPeriodDimmed && !isHov ? 0.35 : 0.95}
                    fontSize={count > 12 ? '8.5' : '9.5'}
                    fontWeight="600"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    paintOrder="stroke"
                    stroke="#0B0D12"
                    strokeWidth="3"
                    strokeLinejoin="round"
                    className="transition-opacity duration-200"
                  >
                    {labelText}
                  </text>
                )}

                {/* Label Sumbu-X (selalu dirender utuh untuk seluruh bucket masterTimeline) */}
                <text
                  x={x0 + slotW / 2}
                  y={vh - 14}
                  textAnchor="middle"
                  fill={
                    isSel || isHov
                      ? '#F3DC99'
                      : bucket.isOutOfPeriod
                      ? '#64748B'
                      : '#CBD5E1'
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
};
