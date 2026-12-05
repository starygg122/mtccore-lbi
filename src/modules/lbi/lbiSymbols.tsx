import React from 'react';
import type { LbiConditionStatus } from './lbiConstants';
import { normalizeRotation } from './lbiGeometry';

/**
 * Replikasi 100% persis simbol & warna komponen `LBI_App.html` (CMMS MTC.json)
 * ditambah 2 layer baru (`ac_unit` dan `air_curtain`), dibangun 100% menggunakan
 * **vektor SVG murni** (`<rect>`, `<circle>`, `<line>`, `<path>`, `<text>`).
 *
 * Keunggulan mutlak vektor SVG murni:
 * - Seluruh simbol (TL garis, Square, Downlight, Bulb, EMG, CCTV, Panel, AC, Air Curtain)
 *   PASTI tercetak tajam di semua browser & PDF **meskipun opsi "Background graphics" mati**.
 * - Tidak pernah terpengaruh override CSS background saat `@media print`.
 * - Satu sumber kebenaran untuk layar interaktif (`LbiItemSymbol`) maupun kanvas cetak
 *   vektor native (`LbiItemSymbolSvgGroup`).
 */

export interface LbiSymbolBaseProps {
  itemType: string;
  condition: LbiConditionStatus;
  pcs?: number;
  rusakPcs?: number;
  mono?: boolean;
  scale?: number;
  rotation?: number;
}

interface BuiltSymbolSvg {
  width: number;
  height: number;
  nodes: React.ReactNode;
}

function buildSymbolSvgParts(
  itemType: string,
  condition: LbiConditionStatus,
  pcs = 1,
  rusakPcs = 0,
  mono = false
): BuiltSymbolSvg {
  const k = mono ? 'normal' : condition;
  const bar = mono
    ? '#000000'
    : k === 'broken'
    ? '#020617'
    : k === 'warning'
    ? '#f59e0b'
    : '#dc2626';

  const n = Math.max(1, pcs || 1);
  const rp = mono ? 0 : Math.max(0, rusakPcs || 0);
  const tubeColor = (idx: number) => {
    if (rp > 0 && rp < n && idx < rp) return mono ? '#94a3b8' : '#020617';
    if (rp > 0 && rp < n) return mono ? '#000000' : '#dc2626';
    return bar;
  };

  switch (itemType) {
    case 'tl_h':
      return {
        width: 28,
        height: 9,
        nodes: (
          <>
            <rect x={-14} y={-4} width={28} height={2.6} rx={0.4} fill={tubeColor(0)} />
            <rect x={-14} y={1.4} width={28} height={2.6} rx={0.4} fill={tubeColor(1)} />
          </>
        ),
      };
    case 'tl_v':
      return {
        width: 9,
        height: 28,
        nodes: (
          <>
            <rect x={-4} y={-14} width={2.6} height={28} rx={0.4} fill={tubeColor(0)} />
            <rect x={1.4} y={-14} width={2.6} height={28} rx={0.4} fill={tubeColor(1)} />
          </>
        ),
      };
    case 'tl1_h':
      return {
        width: 28,
        height: 5,
        nodes: <rect x={-14} y={-1.6} width={28} height={3.2} rx={0.4} fill={bar} />,
      };
    case 'tl1_v':
      return {
        width: 5,
        height: 28,
        nodes: <rect x={-1.6} y={-14} width={3.2} height={28} rx={0.4} fill={bar} />,
      };
    case 'square':
      return {
        width: 15,
        height: 15,
        nodes: (
          <rect
            x={-6}
            y={-6}
            width={12}
            height={12}
            fill={mono ? '#000000' : k === 'warning' ? '#fbbf24' : '#020617'}
            stroke={
              mono
                ? '#000000'
                : k === 'broken'
                ? '#f43f5e'
                : k === 'warning'
                ? '#020617'
                : '#22d3ee'
            }
            strokeWidth={2}
          />
        ),
      };
    case 'downlight':
      return {
        width: 15,
        height: 15,
        nodes: (
          <circle
            cx={0}
            cy={0}
            r={6}
            fill={
              mono
                ? '#000000'
                : k === 'broken'
                ? '#020617'
                : k === 'warning'
                ? '#fbbf24'
                : '#10b981'
            }
            stroke={
              mono
                ? '#000000'
                : k === 'broken'
                ? '#f43f5e'
                : k === 'warning'
                ? '#0f172a'
                : '#67e8f9'
            }
            strokeWidth={2}
          />
        ),
      };
    case 'bulb':
      return {
        width: 15,
        height: 15,
        nodes: (
          <>
            <circle
              cx={0}
              cy={0}
              r={6.2}
              fill={mono ? '#ffffff' : k === 'broken' ? '#0f172a' : '#fcd34d'}
              stroke={mono ? '#000000' : '#0f172a'}
              strokeWidth={mono ? 1.5 : 1.2}
            />
            <circle
              cx={0}
              cy={0}
              r={2.3}
              fill={mono ? '#000000' : k === 'broken' ? '#ffffff' : '#0f172a'}
            />
          </>
        ),
      };
    case 'floodlight':
      return {
        width: 17,
        height: 13,
        nodes: (
          <rect
            x={-7}
            y={-5}
            width={14}
            height={10}
            fill={mono ? '#000000' : '#0f172a'}
            stroke={mono ? '#000000' : k === 'broken' ? '#f43f5e' : '#f59e0b'}
            strokeWidth={2}
          />
        ),
      };
    case 'emg_twin':
    case 'emg_exit':
    case 'emg_bulkhead': {
      const bg = mono
        ? '#000000'
        : k === 'broken'
        ? '#020617'
        : k === 'warning'
        ? '#fbbf24'
        : '#16a34a';
      const bd = mono ? '#000000' : k === 'broken' ? '#f43f5e' : '#14532d';
      if (itemType === 'emg_exit') {
        return {
          width: 22,
          height: 12,
          nodes: (
            <>
              <rect x={-10.5} y={-5.5} width={21} height={11} rx={1} fill={bg} stroke={bd} strokeWidth={1.2} />
              <text
                x={0}
                y={0.5}
                textAnchor="middle"
                dominantBaseline="central"
                fill="#ffffff"
                fontSize={6.5}
                fontWeight={800}
                fontFamily="Arial, sans-serif"
              >
                EXIT
              </text>
            </>
          ),
        };
      }
      if (itemType === 'emg_bulkhead') {
        return {
          width: 17,
          height: 11,
          nodes: (
            <rect
              x={-7.5}
              y={-4.5}
              width={15}
              height={9}
              rx={4.5}
              fill={bg}
              stroke={bd}
              strokeWidth={1.8}
            />
          ),
        };
      }
      return {
        width: 21,
        height: 12,
        nodes: (
          <>
            <rect x={-10} y={-5.5} width={20} height={11} rx={1} fill={bg} stroke={bd} strokeWidth={1.2} />
            <circle cx={-4.8} cy={0} r={2.5} fill="#ffffff" />
            <circle cx={4.8} cy={0} r={2.5} fill="#ffffff" />
          </>
        ),
      };
    }
    case 'cctv_dome':
    case 'cctv_bullet':
    case 'cctv_ptz': {
      const led = mono
        ? '#ffffff'
        : k === 'broken'
        ? '#f43f5e'
        : k === 'warning'
        ? '#fbbf24'
        : '#22c55e';
      const body = mono ? '#000000' : '#1e293b';
      if (itemType === 'cctv_bullet') {
        return {
          width: 20,
          height: 9,
          nodes: (
            <>
              <rect x={-9.5} y={-4} width={16} height={8} rx={2} fill={body} />
              <rect x={6.5} y={-3} width={3} height={6} fill={mono ? '#000000' : '#475569'} />
              <circle cx={3} cy={0} r={2} fill={led} />
            </>
          ),
        };
      }
      if (itemType === 'cctv_ptz') {
        return {
          width: 17,
          height: 17,
          nodes: (
            <>
              <circle cx={0} cy={0} r={7.2} fill="none" stroke={body} strokeWidth={1.8} strokeDasharray="3,2" />
              <circle cx={0} cy={0} r={5} fill={body} />
              <circle cx={0} cy={0} r={2.8} fill={led} />
            </>
          ),
        };
      }
      return {
        width: 16,
        height: 16,
        nodes: (
          <>
            <circle cx={0} cy={0} r={7.2} fill={body} />
            <circle cx={0} cy={0} r={3} fill={led} />
          </>
        ),
      };
    }
    case 'pnl_mdp':
    case 'pnl_sdp':
    case 'pnl_pp':
    case 'pnl_box': {
      const lb =
        itemType === 'pnl_mdp'
          ? 'MDP'
          : itemType === 'pnl_sdp'
          ? 'SDP'
          : itemType === 'pnl_pp'
          ? 'PP'
          : 'PB';
      const bg = mono
        ? '#ffffff'
        : k === 'broken'
        ? '#ffe4e6'
        : k === 'warning'
        ? '#fef3c7'
        : '#ffffff';
      const bd = mono
        ? '#000000'
        : k === 'broken'
        ? '#e11d48'
        : k === 'warning'
        ? '#d97706'
        : '#1e293b';
      const txt = mono
        ? '#000000'
        : k === 'broken'
        ? '#9f1239'
        : k === 'warning'
        ? '#78350f'
        : '#0f172a';
      return {
        width: 23,
        height: 15,
        nodes: (
          <>
            <rect x={-10.5} y={-6.5} width={21} height={13} fill={bg} stroke={bd} strokeWidth={1.8} />
            <line x1={-10.5} y1={7.2} x2={10.5} y2={7.2} stroke={txt} strokeWidth={1.4} opacity={0.55} />
            <text
              x={0}
              y={0.4}
              textAnchor="middle"
              dominantBaseline="central"
              fill={txt}
              fontSize={7}
              fontWeight={800}
              fontFamily="Arial, sans-serif"
            >
              {lb}
            </text>
          </>
        ),
      };
    }
    case 'ac_indoor':
    case 'ac_outdoor':
    case 'ac_standing': {
      const bg = mono
        ? '#ffffff'
        : k === 'broken'
        ? '#ffe4e6'
        : k === 'warning'
        ? '#fef3c7'
        : '#e0f2fe';
      const bd = mono
        ? '#000000'
        : k === 'broken'
        ? '#e11d48'
        : k === 'warning'
        ? '#d97706'
        : '#0284c7';
      const txt = mono
        ? '#000000'
        : k === 'broken'
        ? '#9f1239'
        : k === 'warning'
        ? '#78350f'
        : '#0369a1';
      if (itemType === 'ac_outdoor') {
        return {
          width: 19,
          height: 17,
          nodes: (
            <>
              <rect x={-8.5} y={-7.5} width={17} height={15} rx={2.5} fill={bg} stroke={bd} strokeWidth={1.8} />
              <circle cx={0} cy={0} r={4.5} fill="none" stroke={txt} strokeWidth={1.4} />
              <line x1={-3} y1={0} x2={3} y2={0} stroke={txt} strokeWidth={1.1} />
              <line x1={0} y1={-3} x2={0} y2={3} stroke={txt} strokeWidth={1.1} />
            </>
          ),
        };
      }
      if (itemType === 'ac_standing') {
        return {
          width: 16,
          height: 21,
          nodes: (
            <>
              <rect x={-7} y={-9.5} width={14} height={19} rx={2.5} fill={bg} stroke={bd} strokeWidth={1.8} />
              <text
                x={0}
                y={0.5}
                textAnchor="middle"
                dominantBaseline="central"
                fill={txt}
                fontSize={6.5}
                fontWeight={800}
                fontFamily="Arial, sans-serif"
              >
                AC
              </text>
            </>
          ),
        };
      }
      return {
        width: 25,
        height: 12,
        nodes: (
          <>
            <rect x={-11.5} y={-5} width={23} height={10} rx={2.5} fill={bg} stroke={bd} strokeWidth={1.8} />
            <text
              x={0}
              y={0.4}
              textAnchor="middle"
              dominantBaseline="central"
              fill={txt}
              fontSize={6.5}
              fontWeight={800}
              fontFamily="Arial, sans-serif"
            >
              AC
            </text>
          </>
        ),
      };
    }
    case 'air_curtain': {
      const bg = mono
        ? '#ffffff'
        : k === 'broken'
        ? '#ffe4e6'
        : k === 'warning'
        ? '#fef3c7'
        : '#ede9fe';
      const bd = mono
        ? '#000000'
        : k === 'broken'
        ? '#e11d48'
        : k === 'warning'
        ? '#d97706'
        : '#7c3aed';
      const txt = mono
        ? '#000000'
        : k === 'broken'
        ? '#9f1239'
        : k === 'warning'
        ? '#78350f'
        : '#5b21b6';
      return {
        width: 27,
        height: 13,
        nodes: (
          <>
            <rect x={-12.5} y={-5.5} width={25} height={10} rx={1.5} fill={bg} stroke={bd} strokeWidth={1.8} />
            <line x1={-11} y1={6.2} x2={11} y2={6.2} stroke={bd} strokeWidth={1.4} strokeDasharray="3,2" />
            <text
              x={0}
              y={-0.3}
              textAnchor="middle"
              dominantBaseline="central"
              fill={txt}
              fontSize={6}
              fontWeight={800}
              fontFamily="Arial, sans-serif"
            >
              CUR
            </text>
          </>
        ),
      };
    }
    default:
      return {
        width: 12,
        height: 12,
        nodes: <circle cx={0} cy={0} r={5} fill={bar} />,
      };
  }
}

/**
 * Overlay tanda cetak persis `LBI_App.html` (silang merah rusak / segitiga kuning warning).
 */
function renderPrintStatusOverlay(condition: LbiConditionStatus, halfW: number, halfH: number) {
  if (condition === 'broken') {
    return (
      <g>
        <path
          d="M -7 -7 L 7 7 M 7 -7 L -7 7"
          stroke="#ffffff"
          strokeWidth={5}
          strokeLinecap="round"
        />
        <path
          d="M -7 -7 L 7 7 M 7 -7 L -7 7"
          stroke="#dc2626"
          strokeWidth={2.8}
          strokeLinecap="round"
        />
      </g>
    );
  }
  if (condition === 'warning') {
    const ox = halfW + 4;
    const oy = -halfH - 4;
    return (
      <g transform={`translate(${ox}, ${oy})`}>
        <path
          d="M 0 -7 L 7.5 6 L -7.5 6 Z"
          fill="#facc15"
          stroke="#000000"
          strokeWidth={1.4}
          strokeLinejoin="round"
        />
        <line x1={0} y1={-2.5} x2={0} y2={1.8} stroke="#000000" strokeWidth={1.8} strokeLinecap="round" />
        <circle cx={0} cy={4} r={1} fill="#000000" />
      </g>
    );
  }
  return null;
}

/**
 * Komponen simbol standalone (untuk kanvas interaktif, legenda, modal tambah titik & master).
 */
export const LbiItemSymbol: React.FC<LbiSymbolBaseProps> = ({
  itemType,
  condition,
  pcs = 1,
  rusakPcs = 0,
  mono = false,
  scale = 1,
  rotation = 0,
}) => {
  const { width, height, nodes } = buildSymbolSvgParts(itemType, condition, pcs, rusakPcs, mono);
  const clampedScale = Math.max(0.3, Math.min(3, Number(scale) || 1));
  const rot = normalizeRotation(rotation);

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        transform: `scale(${clampedScale})${rot ? ` rotate(${rot}deg)` : ''}`,
        transformOrigin: 'center center',
        lineHeight: 0,
      }}
    >
      <svg
        width={width}
        height={height}
        viewBox={`${-width / 2} ${-height / 2} ${width} ${height}`}
        style={{ overflow: 'visible', display: 'block' }}
      >
        {nodes}
        {mono && renderPrintStatusOverlay(condition, width / 2, height / 2)}
      </svg>
    </span>
  );
};

/**
 * Grup `<g>` vektor murni untuk rendering di dalam kanvas cetak SVG native (`1320 x 820`).
 * Menjamin 0% ketergantungan pada CSS background dan 100% presisi skala pada semua ukuran kertas.
 */
export const LbiItemSymbolSvgGroup: React.FC<
  LbiSymbolBaseProps & { x: number; y: number }
> = ({ x, y, itemType, condition, pcs = 1, rusakPcs = 0, mono = false, scale = 1, rotation = 0 }) => {
  const { width, height, nodes } = buildSymbolSvgParts(itemType, condition, pcs, rusakPcs, mono);
  const clampedScale = Math.max(0.3, Math.min(3, Number(scale) || 1));
  const rot = normalizeRotation(rotation);

  return (
    <g transform={`translate(${x}, ${y}) scale(${clampedScale})${rot ? ` rotate(${rot})` : ''}`}>
      {nodes}
      {mono && renderPrintStatusOverlay(condition, width / 2, height / 2)}
    </g>
  );
};
