import type React from 'react';
import type { LbiCadShape, LbiLayoutItemHealth } from '../../hooks/useLayoutLbiQueries';
import type { LbiConditionStatus } from './lbiConstants';

/**
 * Pure geometry, snapping, label style, and key helpers untuk kanvas Web-CAD Layout LBI.
 * Dipisahkan dari `lbiSymbols.tsx` agar Vite React Fast Refresh optimal tanpa warning.
 */

export function doorSize(s: Pick<LbiCadShape, 'size'> | null | undefined): number {
  return Math.max(8, Math.min(240, Number(s?.size) || 24));
}

export function doorKeyPoints(s: Pick<LbiCadShape, 'x' | 'y' | 'size' | 'rotation' | 'flip'>) {
  const z = doorSize(s);
  const rad = ((Number(s.rotation) || 0) * Math.PI) / 180;
  const f = s.flip ? -1 : 1;
  const ox = Number(s.x) || 0;
  const oy = Number(s.y) || 0;
  return {
    engsel: { x: ox, y: oy },
    ujungDaun: { x: ox + z * Math.cos(rad), y: oy + z * Math.sin(rad) },
    kusen: { x: ox - z * Math.sin(rad) * f, y: oy + z * Math.cos(rad) * f },
  };
}

export function findNearestSnapEndpoint(
  x: number,
  y: number,
  shapes: LbiCadShape[],
  excludeShapeId?: string | null,
  radius = 14
): { x: number; y: number } | null {
  let best: { x: number; y: number } | null = null;
  let minDist = radius;

  for (const s of shapes) {
    if (excludeShapeId && s.id === excludeShapeId) continue;
    const pts: { x: number; y: number }[] = [];
    if (s.shape_type === 'line') {
      pts.push({ x: Number(s.x1) || 0, y: Number(s.y1) || 0 });
      pts.push({ x: Number(s.x2) || 0, y: Number(s.y2) || 0 });
    } else if (s.shape_type === 'rect') {
      const sx = Number(s.x) || 0;
      const sy = Number(s.y) || 0;
      const sw = Number(s.w) || 0;
      const sh = Number(s.h) || 0;
      pts.push(
        { x: sx, y: sy },
        { x: sx + sw, y: sy },
        { x: sx, y: sy + sh },
        { x: sx + sw, y: sy + sh }
      );
    } else if (s.shape_type === 'door') {
      const tp = doorKeyPoints(s);
      pts.push(tp.engsel, tp.kusen);
    }

    for (const p of pts) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < minDist) {
        minDist = d;
        best = { x: p.x, y: p.y };
      }
    }
  }
  return best;
}

export function normalizeRotation(deg: number | null | undefined): number {
  let v = ((Math.round(Number(deg) || 0) % 360) + 360) % 360;
  if (v > 180) v -= 360;
  return v;
}

export function getItemLabelStyle(
  condition: LbiConditionStatus,
  selected: boolean,
  printMode: boolean,
  fontFamily = "'JetBrains Mono', ui-monospace, monospace",
  fontSize = 8
): React.CSSProperties {
  if (printMode) {
    return {
      color: condition === 'broken' ? '#dc2626' : '#000000',
      background: 'transparent',
      textShadow:
        '0 0 2px #ffffff, 0 0 2px #ffffff, 1px 0 0 #ffffff, -1px 0 0 #ffffff, 0 1px 0 #ffffff, 0 -1px 0 #ffffff',
      fontFamily,
      fontSize,
    };
  }
  if (selected) {
    return {
      background: '#020617',
      color: '#7dd3fc',
      boxShadow: '0 0 0 2px #38bdf8',
      fontFamily,
      fontSize,
    };
  }
  if (condition === 'broken') {
    return { background: '#e11d48', color: '#ffffff', fontFamily, fontSize };
  }
  if (condition === 'warning') {
    return { background: '#fcd34d', color: '#020617', fontFamily, fontSize };
  }
  return {
    color: '#0891b2',
    background: 'rgba(255,255,255,0.82)',
    fontFamily,
    fontSize,
  };
}

export function getBrandWattKey(
  item: Pick<LbiLayoutItemHealth, 'brand' | 'watt' | 'model'>
): string {
  const b = (item.brand || 'Tanpa Merk').trim();
  const w = (item.watt || item.model || '').trim();
  return w ? `${b} · ${w}` : b;
}

export function normalizeRoomKey(roomName: string | null | undefined): string {
  return (roomName || '').trim() || '(Tanpa Ruangan)';
}

/**
 * Menghapus prefiks duplikat "LAYOUT " / "DENAH " / "PLANT " agar judul tidak pernah menjadi
 * "LAYOUT MULTI-LAYER PLANT LAYOUT LBI 2 - SEAWEED".
 */
export function formatCleanAreaName(areaTitle: string | null | undefined): string {
  const raw = (areaTitle || '').trim();
  if (!raw) return 'LBI';
  return raw.replace(/^(?:LAYOUT|DENAH|PLANT)\s+/i, '').trim() || raw;
}

export function buildLayoutCanvasTitle(
  areaTitle: string | null | undefined,
  singleLayerLabel?: string | null
): string {
  const cleanArea = formatCleanAreaName(areaTitle).toUpperCase();
  const layerPart = singleLayerLabel ? singleLayerLabel.toUpperCase() : 'MULTI-LAYER';
  return `LAYOUT ${layerPart} PLANT ${cleanArea}`;
}
