import React, { useId, useMemo, useState } from 'react';

export type PointStatusTone = 'Normal' | 'Waspada' | 'Bahaya' | 'OFF' | 'neutral';

export interface AreaSeriesPoint {
  xLabel: string;
  value: number | null;
  status?: PointStatusTone;
}

export interface AreaChartSeries {
  key: string;
  label: string;
  color: string;
  unit?: string;
  fill?: boolean;
  dashed?: boolean;
  points: AreaSeriesPoint[];
}

function fmtAxisNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  if (abs >= 100) return Math.round(n).toLocaleString('id-ID');
  return Number(n.toFixed(1)).toLocaleString('id-ID');
}

function buildSmoothPath(coords: Array<{ x: number; y: number }>): string {
  if (coords.length === 0) return '';
  if (coords.length === 1) return `M ${coords[0].x} ${coords[0].y}`;
  if (coords.length === 2) {
    return `M ${coords[0].x} ${coords[0].y} L ${coords[1].x} ${coords[1].y}`;
  }
  let d = `M ${coords[0].x} ${coords[0].y}`;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p2.x} ${p2.y}`;
  }
  return d;
}

function statusDotColor(status: PointStatusTone | undefined, fallback: string): string {
  if (status === 'Bahaya') return '#EF4444';
  if (status === 'Waspada') return '#F59E0B';
  if (status === 'Normal') return '#10B981';
  if (status === 'OFF') return '#71717A';
  return fallback;
}

// ============================================================================
// 1. INTERACTIVE AREA / LINE CHART (DENGAN THRESHOLD MIN/MAX & CLICK INSPECTOR)
// ============================================================================
export interface InteractiveAreaLineChartProps {
  series: AreaChartSeries[];
  height?: number;
  unit?: string;
  minThreshold?: number | null;
  maxThreshold?: number | null;
  selectedIndex?: number | null;
  onSelectIndex?: (index: number) => void;
  renderActiveTooltip?: (activeIndex: number) => React.ReactNode;
  yTickFormatter?: (value: number) => string;
  valueFormatter?: (value: number) => string;
  emptyMessage?: string;
}

export const InteractiveAreaLineChart: React.FC<InteractiveAreaLineChartProps> = React.memo(({
  series,
  height = 280,
  unit = '',
  minThreshold = null,
  maxThreshold = null,
  selectedIndex = null,
  onSelectIndex,
  renderActiveTooltip,
  yTickFormatter,
  valueFormatter,
  emptyMessage = 'Belum ada data pada rentang waktu ini',
}) => {
  const uid = useId().replace(/:/g, '');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const primaryPoints = series[0]?.points || [];
  const count = primaryPoints.length;

  const activeIdx = hoveredIdx ?? selectedIndex;

  const { minVal, maxVal, yTicks } = useMemo(() => {
    const vals: number[] = [];
    for (const s of series) {
      for (const p of s.points) {
        if (p.value !== null && Number.isFinite(p.value)) vals.push(p.value);
      }
    }
    if (minThreshold !== null && Number.isFinite(minThreshold)) vals.push(minThreshold);
    if (maxThreshold !== null && Number.isFinite(maxThreshold)) vals.push(maxThreshold);

    if (vals.length === 0) {
      return { minVal: 0, maxVal: 100, yTicks: [0, 25, 50, 75, 100] };
    }
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    if (lo === hi) {
      const pad = Math.max(1, Math.abs(lo) * 0.15);
      lo -= pad;
      hi += pad;
    } else {
      const span = hi - lo;
      lo -= span * 0.12;
      hi += span * 0.14;
    }
    const ticks: number[] = [];
    const steps = 4;
    for (let i = 0; i <= steps; i += 1) {
      ticks.push(lo + ((hi - lo) * i) / steps);
    }
    return { minVal: lo, maxVal: hi, yTicks: ticks };
  }, [series, minThreshold, maxThreshold]);

  if (count === 0) {
    return (
      <div
        style={{ minHeight: `${height}px` }}
        className="w-full rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 flex flex-col items-center justify-center p-6 text-center"
      >
        <p className="text-xs font-medium text-[#475569] dark:text-slate-400">{emptyMessage}</p>
      </div>
    );
  }

  const vw = 820;
  const vh = height;
  const padL = 58;
  const padR = 22;
  const padT = 18;
  const padB = 34;
  const plotW = vw - padL - padR;
  const plotH = vh - padT - padB;

  const xFor = (i: number) => (count === 1 ? padL + plotW / 2 : padL + (i / (count - 1)) * plotW);
  const yFor = (v: number) => {
    const ratio = (v - minVal) / Math.max(1e-6, maxVal - minVal);
    return padT + plotH - ratio * plotH;
  };

  const maxXLabels = 8;
  const xStep = Math.max(1, Math.ceil(count / maxXLabels));

  const activeXLabel = activeIdx !== null && primaryPoints[activeIdx] ? primaryPoints[activeIdx].xLabel : null;

  return (
    <div className="space-y-2">
      {/* Legend + Live Active Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3">
          {series.map((s) => (
            <span
              key={s.key}
              className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium"
            >
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: s.color }}
              />
              {s.label}
            </span>
          ))}
          {maxThreshold !== null && (
            <span className="inline-flex items-center gap-1.5 text-red-700 dark:text-red-300">
              <span className="w-3 border-t border-dashed border-red-500 dark:border-red-400" />
              Max {maxThreshold} {unit}
            </span>
          )}
          {minThreshold !== null && (
            <span className="inline-flex items-center gap-1.5 text-sky-700 dark:text-sky-300">
              <span className="w-3 border-t border-dashed border-sky-600 dark:border-sky-400" />
              Min {minThreshold} {unit}
            </span>
          )}
        </div>

        {activeIdx !== null && activeXLabel && (
          renderActiveTooltip ? (
            renderActiveTooltip(activeIdx)
          ) : (
            <div className="inline-flex flex-wrap items-center gap-2.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/50 dark:border-amber-500/35 text-[11px] tabular-nums">
              <span className="font-mono text-amber-800 dark:text-amber-300">{activeXLabel}</span>
              {series.map((s) => {
                const pt = s.points[activeIdx];
                const valStr =
                  pt && pt.value !== null && Number.isFinite(pt.value)
                    ? valueFormatter
                      ? valueFormatter(pt.value)
                      : `${pt.value.toLocaleString('id-ID', { maximumFractionDigits: 2 })}${
                          s.unit ?? unit ? ` ${s.unit ?? unit}` : ''
                        }`
                    : pt?.status === 'OFF'
                      ? 'OFF'
                      : '—';
                return (
                  <span key={s.key} className="text-[#0f172a] dark:text-[#f8fafc] font-semibold">
                    <span className="text-[#475569] dark:text-slate-400 font-normal mr-1">
                      {s.label}:
                    </span>
                    {valStr}
                  </span>
                );
              })}
            </div>
          )
        )}
      </div>

      {/* SVG Canvas */}
      <div className="w-full rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-2 overflow-hidden">
        <svg
          viewBox={`0 0 ${vw} ${vh}`}
          className="w-full h-auto block select-none"
          role="img"
          aria-label="Grafik kurva telemetri interaktif"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          <defs>
            {series.map((s) => (
              <linearGradient key={s.key} id={`grad-${uid}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity="0.28" />
                <stop offset="100%" stopColor={s.color} stopOpacity="0.01" />
              </linearGradient>
            ))}
          </defs>

          {/* Zona Batas Aman (Min–Max Band) */}
          {minThreshold !== null && maxThreshold !== null && (
            <rect
              x={padL}
              y={Math.min(yFor(maxThreshold), yFor(minThreshold))}
              width={plotW}
              height={Math.max(2, Math.abs(yFor(minThreshold) - yFor(maxThreshold)))}
              fill="rgba(16, 185, 129, 0.06)"
            />
          )}

          {/* Horizontal Gridlines & Y Ticks */}
          {yTicks.map((tick, i) => {
            const y = yFor(tick);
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
                  {yTickFormatter ? yTickFormatter(tick) : fmtAxisNum(tick)}
                </text>
              </g>
            );
          })}

          {/* Threshold Reference Lines */}
          {maxThreshold !== null && (
            <g>
              <line
                x1={padL}
                y1={yFor(maxThreshold)}
                x2={vw - padR}
                y2={yFor(maxThreshold)}
                stroke="#EF4444"
                strokeWidth="1.25"
                strokeDasharray="6 4"
                opacity="0.85"
              />
              <text
                x={vw - padR - 4}
                y={yFor(maxThreshold) - 4}
                textAnchor="end"
                fill="var(--chart-max-text)"
                fontSize="9.5"
                fontWeight="600"
              >
                MAX {maxThreshold}
              </text>
            </g>
          )}
          {minThreshold !== null && (
            <g>
              <line
                x1={padL}
                y1={yFor(minThreshold)}
                x2={vw - padR}
                y2={yFor(minThreshold)}
                stroke="#0284c7"
                strokeWidth="1.25"
                strokeDasharray="6 4"
                opacity="0.85"
              />
              <text
                x={vw - padR - 4}
                y={yFor(minThreshold) + 11}
                textAnchor="end"
                fill="var(--chart-min-text)"
                fontSize="9.5"
                fontWeight="600"
              >
                MIN {minThreshold}
              </text>
            </g>
          )}

          {/* Active Vertical Crosshair */}
          {activeIdx !== null && activeIdx >= 0 && activeIdx < count && (
            <line
              x1={xFor(activeIdx)}
              y1={padT}
              x2={xFor(activeIdx)}
              y2={padT + plotH}
              stroke="var(--chart-crosshair)"
              strokeWidth="1.2"
              strokeDasharray="3 3"
            />
          )}

          {/* Series Area + Smooth Line + Dots */}
          {series.map((s) => {
            const validCoords: Array<{ x: number; y: number; idx: number; status?: PointStatusTone }> = [];
            s.points.forEach((pt, idx) => {
              if (pt.value !== null && Number.isFinite(pt.value)) {
                validCoords.push({ x: xFor(idx), y: yFor(pt.value), idx, status: pt.status });
              }
            });
            const linePath = buildSmoothPath(validCoords);
            const areaPath =
              validCoords.length >= 2 && s.fill !== false
                ? `${linePath} L ${validCoords[validCoords.length - 1].x} ${padT + plotH} L ${
                    validCoords[0].x
                  } ${padT + plotH} Z`
                : '';

            return (
              <g key={s.key}>
                {areaPath && <path d={areaPath} fill={`url(#grad-${uid}-${s.key})`} />}
                {linePath && (
                  <path
                    d={linePath}
                    fill="none"
                    stroke={s.color}
                    strokeWidth="2.2"
                    strokeDasharray={s.dashed ? '5 4' : undefined}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {validCoords.map((pt) => {
                  const isSel = selectedIndex === pt.idx;
                  const isHov = hoveredIdx === pt.idx;
                  const dotFill = statusDotColor(pt.status, s.color);
                  return (
                    <g key={pt.idx}>
                      {(isSel || isHov) && (
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={isSel ? 8 : 6.5}
                          fill="var(--chart-select-bg)"
                          stroke="#f59e0b"
                          strokeWidth="1.25"
                        />
                      )}
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={isSel || isHov ? 4.2 : count > 40 ? 2.4 : 3.2}
                        fill={dotFill}
                        stroke="var(--chart-dot-stroke)"
                        strokeWidth="1.4"
                      />
                    </g>
                  );
                })}
              </g>
            );
          })}

          {/* X Axis Labels */}
          {primaryPoints.map((pt, idx) => {
            if (idx % xStep !== 0 && idx !== count - 1) return null;
            return (
              <text
                key={idx}
                x={xFor(idx)}
                y={vh - 10}
                textAnchor={idx === 0 ? 'start' : idx === count - 1 ? 'end' : 'middle'}
                fill={activeIdx === idx ? 'var(--chart-axis-active)' : 'var(--chart-axis)'}
                fontSize="10"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {pt.xLabel}
              </text>
            );
          })}

          {/* Interactive Click / Hover Hit Columns */}
          {primaryPoints.map((_, idx) => {
            const cx = xFor(idx);
            const colW = count === 1 ? plotW : plotW / Math.max(1, count - 1);
            const rx = Math.max(padL, cx - colW / 2);
            const rw = Math.min(vw - padR - rx, colW);
            return (
              <rect
                key={idx}
                x={rx}
                y={padT}
                width={Math.max(8, rw)}
                height={plotH}
                fill="transparent"
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIdx(idx)}
                onClick={() => onSelectIndex?.(idx)}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
});
InteractiveAreaLineChart.displayName = 'InteractiveAreaLineChart';

// ============================================================================
// 2. INTERACTIVE BAR CHART (GROUPED & STACKED)
// ============================================================================
export interface BarChartSeries {
  key: string;
  label: string;
  color: string;
  values: number[];
}

export interface InteractiveBarChartProps {
  categories: string[];
  series: BarChartSeries[];
  mode?: 'grouped' | 'stacked';
  height?: number;
  unit?: string;
  selectedIndex?: number | null;
  onSelectIndex?: (index: number) => void;
  emptyMessage?: string;
}

export const InteractiveBarChart: React.FC<InteractiveBarChartProps> = React.memo(({
  categories,
  series,
  mode = 'grouped',
  height = 250,
  unit = '',
  selectedIndex = null,
  onSelectIndex,
  emptyMessage = 'Belum ada data',
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const count = categories.length;
  const activeIdx = hoveredIdx ?? selectedIndex;

  const { maxVal, yTicks } = useMemo(() => {
    let hi = 0;
    for (let i = 0; i < count; i += 1) {
      if (mode === 'stacked') {
        const sum = series.reduce((acc, s) => acc + Math.max(0, s.values[i] || 0), 0);
        if (sum > hi) hi = sum;
      } else {
        for (const s of series) {
          const v = Math.max(0, s.values[i] || 0);
          if (v > hi) hi = v;
        }
      }
    }
    const ceilMax = hi <= 0 ? 10 : hi * 1.15;
    return {
      maxVal: ceilMax,
      yTicks: [0, ceilMax * 0.25, ceilMax * 0.5, ceilMax * 0.75, ceilMax],
    };
  }, [series, mode, count]);

  if (count === 0) {
    return (
      <div
        style={{ minHeight: `${height}px` }}
        className="w-full rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 flex items-center justify-center p-6 text-xs text-slate-500 dark:text-slate-400"
      >
        {emptyMessage}
      </div>
    );
  }

  const vw = 760;
  const vh = height;
  const padL = 50;
  const padR = 16;
  const padT = 16;
  const padB = 38;
  const plotW = vw - padL - padR;
  const plotH = vh - padT - padB;
  const slotW = plotW / Math.max(1, count);

  const yFor = (v: number) => padT + plotH - (Math.max(0, v) / Math.max(1e-6, maxVal)) * plotH;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3">
          {series.map((s) => (
            <span
              key={s.key}
              className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium"
            >
              <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
        {activeIdx !== null && categories[activeIdx] && (
          <div className="inline-flex flex-wrap items-center gap-2.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/50 dark:border-amber-500/35 tabular-nums">
            <span className="font-semibold text-amber-800 dark:text-amber-300">
              {categories[activeIdx]}
            </span>
            {series.map((s) => (
              <span key={s.key} className="text-[#0f172a] dark:text-[#f8fafc]">
                <span className="text-[#475569] dark:text-slate-400 mr-1">{s.label}:</span>
                {fmtAxisNum(s.values[activeIdx] || 0)}
                {unit ? ` ${unit}` : ''}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="w-full rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-2 overflow-hidden">
        <svg
          viewBox={`0 0 ${vw} ${vh}`}
          className="w-full h-auto block select-none"
          onMouseLeave={() => setHoveredIdx(null)}
        >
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
                  {fmtAxisNum(t)}
                </text>
              </g>
            );
          })}

          {categories.map((cat, idx) => {
            const x0 = padL + idx * slotW;
            const isSel = selectedIndex === idx;
            const isHov = hoveredIdx === idx;
            const groupPad = Math.min(18, slotW * 0.22);
            const innerW = Math.max(12, slotW - groupPad * 2);

            return (
              <g
                key={`${cat}-${idx}`}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIdx(idx)}
                onClick={() => onSelectIndex?.(idx)}
              >
                {(isSel || isHov) && (
                  <rect
                    x={x0 + 3}
                    y={padT}
                    width={Math.max(8, slotW - 6)}
                    height={plotH}
                    rx="6"
                    fill={isSel ? 'var(--chart-select-bg)' : 'var(--chart-hover-bg)'}
                    stroke={isSel ? 'var(--chart-select-border)' : 'none'}
                    strokeWidth="1"
                  />
                )}

                {mode === 'stacked'
                  ? (() => {
                      let accum = 0;
                      const barW = Math.min(44, innerW);
                      const bx = x0 + (slotW - barW) / 2;
                      return series.map((s) => {
                        const v = Math.max(0, s.values[idx] || 0);
                        const yTop = yFor(accum + v);
                        const yBot = yFor(accum);
                        accum += v;
                        const bh = Math.max(0, yBot - yTop);
                        if (bh <= 0) return null;
                        return (
                          <rect
                            key={s.key}
                            x={bx}
                            y={yTop}
                            width={barW}
                            height={bh}
                            rx="2"
                            fill={s.color}
                            opacity={isSel || isHov || activeIdx === null ? 0.95 : 0.72}
                          />
                        );
                      });
                    })()
                  : (() => {
                      const gap = 3;
                      const singleW = Math.min(
                        28,
                        Math.max(5, (innerW - gap * (series.length - 1)) / Math.max(1, series.length))
                      );
                      const totalBarsW = singleW * series.length + gap * (series.length - 1);
                      const startX = x0 + (slotW - totalBarsW) / 2;
                      return series.map((s, sIdx) => {
                        const v = Math.max(0, s.values[idx] || 0);
                        const yTop = yFor(v);
                        const bh = Math.max(0, padT + plotH - yTop);
                        return (
                          <rect
                            key={s.key}
                            x={startX + sIdx * (singleW + gap)}
                            y={yTop}
                            width={singleW}
                            height={bh}
                            rx="3"
                            fill={s.color}
                            opacity={isSel || isHov || activeIdx === null ? 0.95 : 0.72}
                          />
                        );
                      });
                    })()}

                <text
                  x={x0 + slotW / 2}
                  y={vh - 12}
                  textAnchor="middle"
                  fill={isSel || isHov ? 'var(--chart-axis-active)' : 'var(--chart-subtext)'}
                  fontSize="10"
                >
                  {cat.length > 13 ? `${cat.slice(0, 12)}…` : cat}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
});
InteractiveBarChart.displayName = 'InteractiveBarChart';

// ============================================================================
// 3. INTERACTIVE DONUT / RING CHART (ADAPTASI AI ENERGY DASHBOARD)
// ============================================================================
export interface DonutSegment {
  key: string;
  label: string;
  value: number;
  color: string;
  subtitle?: string;
}

export interface InteractiveDonutChartProps {
  segments: DonutSegment[];
  centerValue: string;
  centerLabel: string;
  size?: number;
  selectedKey?: string | null;
  onSelectKey?: (key: string) => void;
  valueFormatter?: (v: number) => string;
}

export const InteractiveDonutChart: React.FC<InteractiveDonutChartProps> = React.memo(({
  segments,
  centerValue,
  centerLabel,
  size = 164,
  selectedKey = null,
  onSelectKey,
  valueFormatter = (v: number) => v.toLocaleString('id-ID'),
}) => {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const activeKey = hoveredKey ?? selectedKey;

  const total = segments.reduce((acc, s) => acc + Math.max(0, s.value), 0);
  const strokeW = 18;
  const radius = (size - strokeW) / 2 - 4;
  const circumference = 2 * Math.PI * radius;

  const arcs = useMemo(() => {
    const computed: Array<DonutSegment & { pct: number; dashArray: string; dashOffset: number }> = [];
    let offset = 0;
    for (const seg of segments) {
      const val = Math.max(0, seg.value);
      const pct = total > 0 ? val / total : 0;
      const len = pct * circumference;
      const gap = segments.filter((x) => x.value > 0).length > 1 ? 3 : 0;
      computed.push({
        ...seg,
        pct: pct * 100,
        dashArray: `${Math.max(0, len - gap)} ${circumference}`,
        dashOffset: -offset,
      });
      offset += len;
    }
    return computed;
  }, [segments, total, circumference]);

  const activeSeg = arcs.find((a) => a.key === activeKey);

  return (
    <div className="flex flex-col sm:flex-row items-center gap-5">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--chart-track)"
            strokeWidth={strokeW}
          />
          {arcs.map((arc) => {
            if (arc.value <= 0) return null;
            const isAct = activeKey === arc.key;
            return (
              <circle
                key={arc.key}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={arc.color}
                strokeWidth={isAct ? strokeW + 3 : strokeW}
                strokeDasharray={arc.dashArray}
                strokeDashoffset={arc.dashOffset}
                strokeLinecap="butt"
                opacity={activeKey && !isAct ? 0.45 : 1}
                className="cursor-pointer transition-[opacity,stroke-width] duration-150"
                onMouseEnter={() => setHoveredKey(arc.key)}
                onMouseLeave={() => setHoveredKey(null)}
                onClick={() => onSelectKey?.(arc.key)}
              />
            );
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-3">
          <span className="text-lg font-semibold tabular-nums text-[#0f172a] dark:text-[#f8fafc] leading-tight">
            {activeSeg ? valueFormatter(activeSeg.value) : centerValue}
          </span>
          <span className="text-[10px] text-[#475569] dark:text-slate-400 mt-0.5 truncate max-w-full">
            {activeSeg ? activeSeg.label : centerLabel}
          </span>
        </div>
      </div>

      {/* Legend Interaktif */}
      <div className="flex-1 w-full space-y-1.5 min-w-0">
        {arcs.map((arc) => {
          const isAct = activeKey === arc.key;
          return (
            <button
              key={arc.key}
              type="button"
              onMouseEnter={() => setHoveredKey(arc.key)}
              onMouseLeave={() => setHoveredKey(null)}
              onClick={() => onSelectKey?.(arc.key)}
              className={`w-full px-2.5 py-1.5 rounded-lg border text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                isAct
                  ? 'bg-amber-50 dark:bg-[#1e293b] border-amber-400 dark:border-amber-500/45 text-[#0f172a] dark:text-[#f8fafc]'
                  : 'bg-slate-50 dark:bg-[#0b1220]/70 border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
              }`}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: arc.color }}
                />
                <span className="truncate font-medium">{arc.label}</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] text-[#475569] dark:text-slate-400 shrink-0">
                <strong className="text-[#0f172a] dark:text-[#f8fafc]">
                  {valueFormatter(arc.value)}
                </strong>{' '}
                ({arc.pct.toFixed(0)}%)
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
});
InteractiveDonutChart.displayName = 'InteractiveDonutChart';

// ============================================================================
// 4. INDUSTRIAL RADIAL GAUGE (ADAPTASI AI ENERGY / SYNTEK TELEMETRY)
// ============================================================================
export interface IndustrialRadialGaugeProps {
  value: number;
  max?: number;
  label: string;
  unit?: string;
  sublabel?: string;
  color?: string;
  size?: number;
}

export const IndustrialRadialGauge: React.FC<IndustrialRadialGaugeProps> = React.memo(({
  value,
  max = 100,
  label,
  unit = '%',
  sublabel,
  color = '#10B981',
  size = 200,
}) => {
  const safeMax = Math.max(1e-6, max);
  const clamped = Math.max(0, Math.min(safeMax, value));
  const ratio = clamped / safeMax;

  const cx = size / 2;
  const cy = size * 0.56;
  const r = size * 0.39;
  const arcLen = Math.PI * r;
  const dash = `${ratio * arcLen} ${arcLen}`;

  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="flex flex-col items-center">
      <svg width={size} height={size * 0.66} viewBox={`0 0 ${size} ${size * 0.66}`}>
        {/* Track Arc */}
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke="var(--chart-track)"
          strokeWidth="12"
          strokeLinecap="round"
        />
        {/* Active Progress Arc */}
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke={color}
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={dash}
        />
        {/* Industrial Tick Marks */}
        {ticks.map((t, i) => {
          const angle = Math.PI + t * Math.PI;
          const x1 = cx + (r - 12) * Math.cos(angle);
          const y1 = cy + (r - 12) * Math.sin(angle);
          const x2 = cx + (r - 18) * Math.cos(angle);
          const y2 = cy + (r - 18) * Math.sin(angle);
          return (
            <line
              key={i}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="var(--chart-tick)"
              strokeWidth="1.5"
            />
          );
        })}

        <text
          x={cx}
          y={cy - 14}
          textAnchor="middle"
          fill="var(--chart-text)"
          fontSize="22"
          fontWeight="600"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          {clamped.toLocaleString('id-ID', { maximumFractionDigits: 1 })}
          {unit}
        </text>
        <text x={cx} y={cy + 6} textAnchor="middle" fill="var(--chart-subtext)" fontSize="11">
          {label}
        </text>
      </svg>
      {sublabel && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 -mt-1 tabular-nums text-center">
          {sublabel}
        </p>
      )}
    </div>
  );
});
IndustrialRadialGauge.displayName = 'IndustrialRadialGauge';

// ============================================================================
// 5. MINI SPARKLINE METRIC CARD (ADAPTASI TODAY / MONTH / YEAR TELEMETRY)
// ============================================================================
export interface MiniSparklineCardProps {
  title: string;
  value: string;
  subtitle?: string;
  points: number[];
  color?: string;
  onClick?: () => void;
}

export const MiniSparklineCard: React.FC<MiniSparklineCardProps> = React.memo(({
  title,
  value,
  subtitle,
  points,
  color = '#D4AF37',
  onClick,
}) => {
  const w = 110;
  const h = 38;
  const valid = points.length >= 2 ? points : [0, ...points, 0];
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  const span = Math.max(1e-6, max - min);
  const coords = valid.map((v, i) => ({
    x: 4 + (i / (valid.length - 1)) * (w - 8),
    y: h - 5 - ((v - min) / span) * (h - 10),
  }));
  const path = buildSmoothPath(coords);

  return (
    <div
      onClick={onClick}
      className={`bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 shadow-[var(--shadow-luxury-card)] flex items-center justify-between gap-3 ${
        onClick ? 'cursor-pointer hover:border-amber-400/70 dark:hover:border-amber-500/45 transition-colors' : ''
      }`}
    >
      <div className="min-w-0">
        <p className="text-[11px] font-medium text-[#475569] dark:text-slate-400 truncate">
          {title}
        </p>
        <p className="text-xl font-semibold tabular-nums text-[#0f172a] dark:text-[#f8fafc] mt-1 truncate">
          {value}
        </p>
        {subtitle && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            {subtitle}
          </p>
        )}
      </div>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="shrink-0">
        <path
          d={path}
          fill="none"
          stroke={color}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
});
MiniSparklineCard.displayName = 'MiniSparklineCard';
