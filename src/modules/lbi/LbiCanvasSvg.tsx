import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  LbiCadShape,
  LbiLayoutItemHealth,
  LbiRoomLabel,
} from '../../hooks/useLayoutLbiQueries';
import {
  CONDITION_META,
  LBI_LAYER_MAP,
  type LbiConditionFilter,
  type LbiConditionStatus,
  type LbiLayerKey,
} from './lbiConstants';
import { LbiItemSymbol, LbiItemSymbolSvgGroup } from './lbiSymbols';
import {
  doorKeyPoints,
  doorSize,
  findNearestSnapEndpoint,
  getBrandWattKey,
  getItemLabelStyle,
  normalizeRoomKey,
} from './lbiGeometry';

export type CadToolMode = 'select' | 'line' | 'rect' | 'pencil' | 'door' | 'eraser';

export interface CadSelectionItem {
  kind: 'shape' | 'room' | 'item';
  id: string;
}

export interface LbiTypographyConfig {
  roomFontFamily: string;
  lampFontFamily: string;
  lampFontSize: number;
  roomFontSize: number;
  symbolScale: number;
}

interface LbiCanvasSvgProps {
  canvasWidth?: number;
  canvasHeight?: number;
  titleHeader?: string;
  shapes: LbiCadShape[];
  rooms: LbiRoomLabel[];
  items: LbiLayoutItemHealth[];
  visibleLayers: ReadonlySet<LbiLayerKey>;
  conditionFilter?: LbiConditionFilter;
  roomFilter?: string;
  brandWattFilter?: string;
  hiddenRooms?: ReadonlySet<string>;
  hideAllPoints?: boolean;
  outOfFilterMode?: 'hide' | 'dim';
  searchQuery?: string;
  selectedItemId?: string | null;
  checkedItemIds?: ReadonlySet<string>;
  inspectionOverrides?: Record<string, LbiConditionStatus>;
  monitoringMode?: boolean;
  showItemLabels?: boolean;
  showRoomLabels?: boolean;
  typography?: LbiTypographyConfig;
  printMode?: boolean;
  printColorMode?: 'color' | 'mono';
  showGridInPrint?: boolean;
  // Controlled zoom & pan
  zoom?: number;
  pan?: { x: number; y: number };
  onZoomChange?: (nextZoom: number) => void;
  onPanChange?: (nextPan: { x: number; y: number }) => void;
  onSelectItem?: (item: LbiLayoutItemHealth) => void;
  // Web-CAD Editor props (persis LBI_App.html)
  cadEditable?: boolean;
  cadTool?: CadToolMode;
  magnetSnap?: boolean;
  gridSnapPx?: number; // 0/1 = bebas, 6 / 12 / 24 = snap sesuai grid 24px
  cadSelections?: CadSelectionItem[];
  onCadSelectionsChange?: (next: CadSelectionItem[]) => void;
  onCadMoveGroupStart?: () => void;
  onCadMoveGroup?: (
    targets: CadSelectionItem[],
    dxPx: number,
    dyPx: number,
    snapEndpoint: boolean,
    gridPx: number
  ) => { snapPoint: { x: number; y: number } | null };
  onCadMoveGroupEnd?: () => void;
  onCadResizeDoor?: (shapeId: string, nextSize: number) => void;
  onCadCreateShape?: (shape: Omit<LbiCadShape, 'id' | 'area_id'>) => void;
  onCadDeleteShape?: (shapeId: string) => void;
  onCadDblClickEmpty?: (xPct: number, yPct: number) => void;
  className?: string;
}

const DEFAULT_W = 1320;
const DEFAULT_H = 820;
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 2.6;
const PAN_STEP_PX = 48;

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(z.toFixed(2))));
}

function snapToGrid(val: number, gridPx: number): number {
  if (!gridPx || gridPx <= 1) return Math.round(val);
  return Math.round(val / gridPx) * gridPx;
}

function parsePoints(points: { x: number; y: number }[] | string | undefined): { x: number; y: number }[] {
  if (Array.isArray(points)) return points;
  if (typeof points === 'string' && points.trim()) {
    return points
      .trim()
      .split(/\s+/)
      .map((pair) => {
        const [x, y] = pair.split(',');
        return { x: Number(x) || 0, y: Number(y) || 0 };
      });
  }
  return [];
}

/**
 * Kanvas Blueprint 1320 x 820 persis `LBI_App.html` (CMMS MTC.json):
 * - Kertas blueprint putih bergaris grid 24x24px (.blueprint-grid) dengan bingkai #0f172a
 * - Simbol warna asli per tipe (TL garis merah, Square hitam-cyan, Downlight hijau-cyan, Bulb kuning, EMG, CCTV, Panel, AC, Air Curtain)
 * - Kontrol persis asli:
 *   - Ctrl + Scroll Up/Down: Zoom In / Zoom Out
 *   - Shift + Scroll Up / Down: Geser Kiri / Geser Kanan
 *   - Scroll biasa: Geser Atas / Bawah (terisolasi, anti-scroll halaman luar)
 *   - Klik Tengah (Scroll Wheel Click & Drag): MURNI menggeser denah (di-intercept pada capture phase sehingga TIDAK PERNAH menggeser objek!)
 *   - Web-CAD: Pilih/Geser, Marquee Multi-Select, Shift+Klik, Garis, Kotak/Ruang, Pensil, Pintu (2 titik magnet hijau + kotak putih resize), Hapus Garis, Magnet Snap, Grid Snap (24px/12px/6px), Double-click tambah titik.
 */
export const LbiCanvasSvg: React.FC<LbiCanvasSvgProps> = ({
  canvasWidth = DEFAULT_W,
  canvasHeight = DEFAULT_H,
  titleHeader,
  shapes,
  rooms,
  items,
  visibleLayers,
  conditionFilter = 'all',
  roomFilter = 'ALL',
  brandWattFilter = 'ALL',
  hiddenRooms,
  hideAllPoints = false,
  outOfFilterMode = 'hide',
  searchQuery = '',
  selectedItemId = null,
  checkedItemIds,
  inspectionOverrides,
  monitoringMode = false,
  showItemLabels = true,
  showRoomLabels = true,
  typography = {
    roomFontFamily: "'Inter', sans-serif",
    lampFontFamily: "'JetBrains Mono', ui-monospace, monospace",
    lampFontSize: 8,
    roomFontSize: 11,
    symbolScale: 1,
  },
  printMode = false,
  printColorMode = 'color',
  showGridInPrint = true,
  zoom: controlledZoom,
  pan: controlledPan,
  onZoomChange,
  onPanChange,
  onSelectItem,
  cadEditable = false,
  cadTool = 'select',
  magnetSnap = true,
  gridSnapPx = 0,
  cadSelections = [],
  onCadSelectionsChange,
  onCadMoveGroupStart,
  onCadMoveGroup,
  onCadMoveGroupEnd,
  onCadResizeDoor,
  onCadCreateShape,
  onCadDeleteShape,
  onCadDblClickEmpty,
  className = '',
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasBoxRef = useRef<HTMLDivElement | null>(null);
  const reactUid = useId();

  const [internalZoom, setInternalZoom] = useState(0.85);
  const [internalPan, setInternalPan] = useState({ x: 0, y: 0 });
  const zoom = controlledZoom ?? internalZoom;
  const pan = controlledPan ?? internalPan;

  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  useEffect(() => {
    zoomRef.current = zoom;
    panRef.current = pan;
  }, [zoom, pan]);

  const setZoom = useCallback(
    (updater: number | ((prev: number) => number)) => {
      const next = typeof updater === 'function' ? updater(zoomRef.current) : updater;
      const clamped = clampZoom(next);
      zoomRef.current = clamped;
      if (onZoomChange) onZoomChange(clamped);
      else setInternalZoom(clamped);
    },
    [onZoomChange]
  );

  const setPan = useCallback(
    (
      updater:
        | { x: number; y: number }
        | ((prev: { x: number; y: number }) => { x: number; y: number })
    ) => {
      const next = typeof updater === 'function' ? updater(panRef.current) : updater;
      panRef.current = next;
      if (onPanChange) onPanChange(next);
      else setInternalPan(next);
    },
    [onPanChange]
  );

  // Interactive gesture states
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0, didDrag: false });
  const touchRef = useRef<{
    mode: 'none' | 'pan' | 'pinch';
    lastX: number;
    lastY: number;
    startDist: number;
    startZoom: number;
    startPan: { x: number; y: number };
  }>({
    mode: 'none',
    lastX: 0,
    lastY: 0,
    startDist: 1,
    startZoom: 0.85,
    startPan: { x: 0, y: 0 },
  });

  // Web-CAD states
  const [snapIndicator, setSnapIndicator] = useState<{ x: number; y: number } | null>(null);
  const [marquee, setMarquee] = useState<{
    x0: number;
    y0: number;
    x: number;
    y: number;
    additive: boolean;
  } | null>(null);
  const [draftDraw, setDraftDraw] = useState<{
    tool: 'line' | 'rect' | 'pencil';
    startX: number;
    startY: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    x: number;
    y: number;
    w: number;
    h: number;
    points: { x: number; y: number }[];
  } | null>(null);

  const groupDragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    moved: boolean;
    clickedTarget: CadSelectionItem | null;
    targets: CadSelectionItem[];
  } | null>(null);

  const doorResizeRef = useRef<LbiCadShape | null>(null);

  const selectionKeySet = useMemo(() => {
    const s = new Set<string>();
    for (const sel of cadSelections) {
      s.add(`${sel.kind}:${sel.id}`);
    }
    return s;
  }, [cadSelections]);

  const isSelected = useCallback(
    (kind: CadSelectionItem['kind'], id: string) => selectionKeySet.has(`${kind}:${id}`),
    [selectionKeySet]
  );

  // Konversi koordinat mouse ke koordinat kertas 1320 x 820 eksak
  const getRawCanvasPoint = useCallback(
    (clientX: number, clientY: number) => {
      const box = canvasBoxRef.current;
      if (!box) return { x: 0, y: 0 };
      const r = box.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return { x: 0, y: 0 };
      const x = ((clientX - r.left) / r.width) * canvasWidth;
      const y = ((clientY - r.top) / r.height) * canvasHeight;
      return {
        x: Math.min(canvasWidth, Math.max(0, x)),
        y: Math.min(canvasHeight, Math.max(0, y)),
      };
    },
    [canvasWidth, canvasHeight]
  );

  const getSnappedCanvasPoint = useCallback(
    (clientX: number, clientY: number, allowEndpointSnap: boolean) => {
      const raw = getRawCanvasPoint(clientX, clientY);
      if (allowEndpointSnap && magnetSnap) {
        const ep = findNearestSnapEndpoint(raw.x, raw.y, shapes, null, 14);
        if (ep) {
          setSnapIndicator(ep);
          return ep;
        }
      }
      setSnapIndicator(null);
      return {
        x: snapToGrid(raw.x, gridSnapPx),
        y: snapToGrid(raw.y, gridSnapPx),
      };
    },
    [getRawCanvasPoint, magnetSnap, shapes, gridSnapPx]
  );

  // Isolasi Penuh Wheel & Touch (Non-Passive Listener) — PERSIS LBI_App.html:
  // - Ctrl + Scroll Up/Down = Zoom In / Out
  // - Shift + Scroll Up = Geser Kiri, Shift + Scroll Down = Geser Kanan
  // - Scroll biasa = Geser Atas / Bawah (tidak pernah meng-scroll halaman luar!)
  useEffect(() => {
    if (printMode) return;
    const vp = viewportRef.current;
    if (!vp) return;

    const handleNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const d = e.deltaY !== 0 ? e.deltaY : e.deltaX;
      if (e.ctrlKey || e.metaKey) {
        const oldZoom = zoomRef.current;
        const step = d < 0 ? 0.1 : -0.1;
        const nextZoom = clampZoom(oldZoom + step);
        if (nextZoom === oldZoom) return;
        const rect = vp.getBoundingClientRect();
        const cx = e.clientX - (rect.left + rect.width / 2);
        const cy = e.clientY - (rect.top + rect.height / 2);
        const ratio = nextZoom / oldZoom;
        setZoom(nextZoom);
        setPan({
          x: Math.round(cx - (cx - panRef.current.x) * ratio),
          y: Math.round(cy - (cy - panRef.current.y) * ratio),
        });
      } else if (e.shiftKey) {
        // Shift + Scroll Up (d < 0) -> Geser Kiri (+PAN_STEP_PX), Shift + Scroll Down (d > 0) -> Geser Kanan (-PAN_STEP_PX)
        setPan((prev) => ({
          x: prev.x + (d < 0 ? PAN_STEP_PX : -PAN_STEP_PX),
          y: prev.y,
        }));
      } else {
        // Scroll biasa: geser vertikal / horizontal di dalam viewport kanvas
        const stepX = Math.abs(e.deltaX) > 2 ? (e.deltaX < 0 ? PAN_STEP_PX : -PAN_STEP_PX) : 0;
        const stepY = Math.abs(e.deltaY) > 2 ? (e.deltaY < 0 ? PAN_STEP_PX : -PAN_STEP_PX) : 0;
        setPan((prev) => ({ x: prev.x + stepX, y: prev.y + stepY }));
      }
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        const t = e.touches[0];
        touchRef.current = {
          mode: 'pan',
          lastX: t.clientX,
          lastY: t.clientY,
          startDist: 1,
          startZoom: zoomRef.current,
          startPan: { ...panRef.current },
        };
      } else if (e.touches.length === 2) {
        e.preventDefault();
        e.stopPropagation();
        const [a, b] = [e.touches[0], e.touches[1]];
        touchRef.current = {
          mode: 'pinch',
          lastX: (a.clientX + b.clientX) / 2,
          lastY: (a.clientY + b.clientY) / 2,
          startDist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
          startZoom: zoomRef.current,
          startPan: { ...panRef.current },
        };
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      const g = touchRef.current;
      if (g.mode === 'none') return;
      e.preventDefault();
      e.stopPropagation();

      if (e.touches.length === 1 && g.mode === 'pan') {
        const t = e.touches[0];
        const dx = t.clientX - g.lastX;
        const dy = t.clientY - g.lastY;
        g.lastX = t.clientX;
        g.lastY = t.clientY;
        setPan((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
      } else if (e.touches.length === 2) {
        const [a, b] = [e.touches[0], e.touches[1]];
        const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
        if (g.mode !== 'pinch') {
          g.mode = 'pinch';
          g.startDist = d;
          g.startZoom = zoomRef.current;
          return;
        }
        setZoom(clampZoom((g.startZoom * d) / g.startDist));
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 0) touchRef.current.mode = 'none';
      else if (e.touches.length === 1) {
        touchRef.current.mode = 'pan';
        touchRef.current.lastX = e.touches[0].clientX;
        touchRef.current.lastY = e.touches[0].clientY;
      }
    };

    const preventAux = (e: MouseEvent) => {
      if (e.button === 1) e.preventDefault();
    };

    vp.addEventListener('wheel', handleNativeWheel, { passive: false });
    vp.addEventListener('touchstart', handleTouchStart, { passive: false });
    vp.addEventListener('touchmove', handleTouchMove, { passive: false });
    vp.addEventListener('touchend', handleTouchEnd, { passive: false });
    vp.addEventListener('touchcancel', handleTouchEnd, { passive: false });
    vp.addEventListener('auxclick', preventAux);

    return () => {
      vp.removeEventListener('wheel', handleNativeWheel);
      vp.removeEventListener('touchstart', handleTouchStart);
      vp.removeEventListener('touchmove', handleTouchMove);
      vp.removeEventListener('touchend', handleTouchEnd);
      vp.removeEventListener('touchcancel', handleTouchEnd);
      vp.removeEventListener('auxclick', preventAux);
    };
  }, [printMode, setZoom, setPan]);

  // CAPTURE-PHASE MIDDLE-CLICK PAN:
  // Menjamin klik scroll wheel (e.button === 1) DI MANA SAJA (termasuk tepat di atas lampu/ruang/garis)
  // HANYA menggeser layout dan TIDAK PERNAH memilih/menggeser objek!
  const handleViewportMouseDownCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (printMode) return;
    if (e.button === 1) {
      e.preventDefault();
      e.stopPropagation();
      setIsPanning(true);
      panStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        panX: panRef.current.x,
        panY: panRef.current.y,
        didDrag: false,
      };
    }
  };

  // Klik kiri di luar objek pada viewport (mode non-edit) = geser bebas
  const handleViewportMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (printMode) return;
    if (e.button === 0 && !cadEditable) {
      setIsPanning(true);
      panStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        panX: panRef.current.x,
        panY: panRef.current.y,
        didDrag: false,
      };
    }
  };

  // Klik pada objek (Lamp, Room, Shape) di mode Edit Layout (`Pilih/Geser`)
  const handleObjectSelectAndDrag = (
    kind: CadSelectionItem['kind'],
    id: string,
    e: React.MouseEvent
  ) => {
    if (e.button !== 0) return; // hanya klik kiri; klik tengah sudah ditangkap capture pan!
    if (!cadEditable) return;
    if (cadTool !== 'select') return;

    e.stopPropagation();
    e.preventDefault();

    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      const exists = isSelected(kind, id);
      const next = exists
        ? cadSelections.filter((s) => !(s.kind === kind && s.id === id))
        : [...cadSelections, { kind, id }];
      onCadSelectionsChange?.(next);
      return;
    }

    let targets = cadSelections;
    if (!isSelected(kind, id)) {
      targets = [{ kind, id }];
      onCadSelectionsChange?.(targets);
    }

    const pt = getRawCanvasPoint(e.clientX, e.clientY);
    onCadMoveGroupStart?.();
    groupDragRef.current = {
      active: true,
      startX: pt.x,
      startY: pt.y,
      moved: false,
      clickedTarget: { kind, id },
      targets,
    };
  };

  // Klik pada kertas kanvas kosong di mode Edit Layout
  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (printMode || e.button !== 0 || !cadEditable) return;
    e.stopPropagation();

    const allowSnap = cadTool === 'line' || cadTool === 'rect' || cadTool === 'door';
    const pt = getSnappedCanvasPoint(e.clientX, e.clientY, allowSnap);

    if (cadTool === 'door' && onCadCreateShape) {
      onCadCreateShape({
        shape_code: `door_${Date.now()}`,
        shape_type: 'door',
        x: pt.x,
        y: pt.y,
        w: 0,
        h: 0,
        x1: 0,
        y1: 0,
        x2: 0,
        y2: 0,
        size: 24,
        rotation: 0,
        flip: false,
        points: [],
        stroke: '#475569',
        stroke_width: 2,
        fill: 'none',
        dashed: false,
        sort_order: shapes.length + 1,
      });
      return;
    }

    if (cadTool === 'line') {
      setDraftDraw({
        tool: 'line',
        startX: pt.x,
        startY: pt.y,
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        points: [],
      });
      return;
    }

    if (cadTool === 'rect') {
      setDraftDraw({
        tool: 'rect',
        startX: pt.x,
        startY: pt.y,
        x1: 0,
        y1: 0,
        x2: 0,
        y2: 0,
        x: pt.x,
        y: pt.y,
        w: 1,
        h: 1,
        points: [],
      });
      return;
    }

    if (cadTool === 'pencil') {
      setDraftDraw({
        tool: 'pencil',
        startX: pt.x,
        startY: pt.y,
        x1: 0,
        y1: 0,
        x2: 0,
        y2: 0,
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        points: [{ x: pt.x, y: pt.y }],
      });
      return;
    }

    if (cadTool === 'select') {
      const raw = getRawCanvasPoint(e.clientX, e.clientY);
      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      if (!additive) onCadSelectionsChange?.([]);
      setMarquee({ x0: raw.x, y0: raw.y, x: raw.x, y: raw.y, additive });
    }
  };

  const handleCanvasDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!cadEditable || cadTool !== 'select' || !onCadDblClickEmpty) return;
    const raw = getRawCanvasPoint(e.clientX, e.clientY);
    const sx = snapToGrid(raw.x, gridSnapPx);
    const sy = snapToGrid(raw.y, gridSnapPx);
    onCadDblClickEmpty(
      Number(((sx / canvasWidth) * 100).toFixed(2)),
      Number(((sy / canvasHeight) * 100).toFixed(2))
    );
  };

  const normalizedSearch = searchQuery.trim().toLowerCase();

  const evaluatedItems = useMemo(() => {
    if (hideAllPoints) return [];
    return items
      .filter((item) => visibleLayers.has(item.layer_key))
      .filter((item) => !(hiddenRooms && hiddenRooms.has(normalizeRoomKey(item.room_name))))
      .map((item) => {
        const effCond: LbiConditionStatus =
          inspectionOverrides?.[item.id] ?? item.effective_condition;
        const matchesCond = conditionFilter === 'all' || effCond === conditionFilter;
        const matchesRoom = roomFilter === 'ALL' || normalizeRoomKey(item.room_name) === roomFilter;
        const matchesBw =
          brandWattFilter === 'ALL' || getBrandWattKey(item) === brandWattFilter;
        const matchesSearch =
          !normalizedSearch ||
          item.item_code.toLowerCase().includes(normalizedSearch) ||
          item.room_name.toLowerCase().includes(normalizedSearch) ||
          item.spec_name.toLowerCase().includes(normalizedSearch) ||
          item.brand.toLowerCase().includes(normalizedSearch) ||
          item.watt.toLowerCase().includes(normalizedSearch) ||
          (item.linked_asset_code || '').toLowerCase().includes(normalizedSearch);
        const matches = matchesCond && matchesRoom && matchesBw && matchesSearch;
        return { item, effCond, matches };
      })
      .filter(({ matches }) => matches || outOfFilterMode === 'dim');
  }, [
    hideAllPoints,
    items,
    visibleLayers,
    hiddenRooms,
    inspectionOverrides,
    conditionFilter,
    roomFilter,
    brandWattFilter,
    normalizedSearch,
    outOfFilterMode,
  ]);

  // Global mouse move / up untuk Pan, Group Drag, Door Resize, Marquee, dan Drawing
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (isPanning) {
        const dx = e.clientX - panStartRef.current.x;
        const dy = e.clientY - panStartRef.current.y;
        if (Math.hypot(dx, dy) > 3) panStartRef.current.didDrag = true;
        setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
        return;
      }

      if (doorResizeRef.current && onCadResizeDoor) {
        const d = doorResizeRef.current;
        const mp = getRawCanvasPoint(e.clientX, e.clientY);
        const tp = doorKeyPoints(d);
        let nextSize = Math.max(8, Math.min(240, Math.round(Math.hypot(mp.x - tp.engsel.x, mp.y - tp.engsel.y))));
        if (magnetSnap) {
          const updatedDoor = { ...d, size: nextSize };
          const k = doorKeyPoints(updatedDoor).kusen;
          const sn = findNearestSnapEndpoint(k.x, k.y, shapes, d.id, 10);
          if (sn) {
            const rad = ((Number(d.rotation) || 0) * Math.PI) / 180;
            const f = d.flip ? -1 : 1;
            const proj =
              ((sn.x - tp.engsel.x) * -Math.sin(rad) + (sn.y - tp.engsel.y) * Math.cos(rad)) * f;
            if (proj >= 8 && proj <= 240) {
              nextSize = Math.round(proj * 10) / 10;
              setSnapIndicator(sn);
            } else {
              setSnapIndicator(null);
            }
          } else {
            setSnapIndicator(null);
          }
        }
        onCadResizeDoor(d.id, nextSize);
        return;
      }

      if (groupDragRef.current?.active && onCadMoveGroup) {
        const g = groupDragRef.current;
        const mp = getRawCanvasPoint(e.clientX, e.clientY);
        const dx = mp.x - g.startX;
        const dy = mp.y - g.startY;
        if (!g.moved && Math.hypot(dx, dy) < 2) return;
        g.moved = true;
        const res = onCadMoveGroup(g.targets, dx, dy, magnetSnap, gridSnapPx);
        setSnapIndicator(res?.snapPoint ?? null);
        return;
      }

      if (marquee) {
        const mp = getRawCanvasPoint(e.clientX, e.clientY);
        setMarquee((prev) => (prev ? { ...prev, x: mp.x, y: mp.y } : null));
        return;
      }

      if (draftDraw) {
        const allowSnap = draftDraw.tool === 'line' || draftDraw.tool === 'rect';
        const q = getSnappedCanvasPoint(e.clientX, e.clientY, allowSnap);
        setDraftDraw((prev) => {
          if (!prev) return null;
          if (prev.tool === 'line') {
            let x2 = q.x;
            let y2 = q.y;
            if (Math.abs(x2 - prev.x1) < 8) x2 = prev.x1;
            if (Math.abs(y2 - prev.y1) < 8) y2 = prev.y1;
            return { ...prev, x2, y2 };
          }
          if (prev.tool === 'rect') {
            return {
              ...prev,
              x: Math.min(prev.startX, q.x),
              y: Math.min(prev.startY, q.y),
              w: Math.max(2, Math.abs(q.x - prev.startX)),
              h: Math.max(2, Math.abs(q.y - prev.startY)),
            };
          }
          const last = prev.points[prev.points.length - 1];
          if (!last || Math.hypot(q.x - last.x, q.y - last.y) >= 4) {
            return { ...prev, points: [...prev.points, { x: q.x, y: q.y }] };
          }
          return prev;
        });
        return;
      }

      // Hover magnet snap indicator saat menggambar garis / kotak / pintu
      if (
        cadEditable &&
        magnetSnap &&
        (cadTool === 'line' || cadTool === 'rect' || cadTool === 'door') &&
        canvasBoxRef.current
      ) {
        const rr = canvasBoxRef.current.getBoundingClientRect();
        if (
          e.clientX >= rr.left &&
          e.clientX <= rr.right &&
          e.clientY >= rr.top &&
          e.clientY <= rr.bottom
        ) {
          const raw = getRawCanvasPoint(e.clientX, e.clientY);
          setSnapIndicator(findNearestSnapEndpoint(raw.x, raw.y, shapes, null, 14));
        } else {
          setSnapIndicator(null);
        }
      }
    };

    const handleMouseUp = () => {
      if (doorResizeRef.current) {
        doorResizeRef.current = null;
        setSnapIndicator(null);
        onCadMoveGroupEnd?.();
      }

      if (groupDragRef.current) {
        const g = groupDragRef.current;
        groupDragRef.current = null;
        setSnapIndicator(null);
        if (!g.moved && g.clickedTarget && cadSelections.length > 1) {
          onCadSelectionsChange?.([g.clickedTarget]);
        }
        if (g.moved) {
          onCadMoveGroupEnd?.();
        }
      }

      if (marquee) {
        const mq = marquee;
        setMarquee(null);
        if (Math.abs(mq.x - mq.x0) > 4 || Math.abs(mq.y - mq.y0) > 4) {
          const x1 = Math.min(mq.x0, mq.x);
          const x2 = Math.max(mq.x0, mq.x);
          const y1 = Math.min(mq.y0, mq.y);
          const y2 = Math.max(mq.y0, mq.y);
          const inside: CadSelectionItem[] = [];

          for (const { item } of evaluatedItems) {
            const ix = (item.x_pct / 100) * canvasWidth;
            const iy = (item.y_pct / 100) * canvasHeight;
            if (ix >= x1 && ix <= x2 && iy >= y1 && iy <= y2) {
              inside.push({ kind: 'item', id: item.id });
            }
          }
          for (const rm of rooms) {
            const rx = (rm.x_pct / 100) * canvasWidth;
            const ry = (rm.y_pct / 100) * canvasHeight;
            if (rx >= x1 && rx <= x2 && ry >= y1 && ry <= y2) {
              inside.push({ kind: 'room', id: rm.id });
            }
          }
          for (const sh of shapes) {
            let bx1 = 0;
            let by1 = 0;
            let bx2 = 0;
            let by2 = 0;
            if (sh.shape_type === 'rect') {
              bx1 = sh.x;
              by1 = sh.y;
              bx2 = sh.x + sh.w;
              by2 = sh.y + sh.h;
            } else if (sh.shape_type === 'line') {
              bx1 = Math.min(sh.x1, sh.x2);
              by1 = Math.min(sh.y1, sh.y2);
              bx2 = Math.max(sh.x1, sh.x2);
              by2 = Math.max(sh.y1, sh.y2);
            } else if (sh.shape_type === 'door') {
              const z = doorSize(sh);
              bx1 = sh.x - z;
              by1 = sh.y - z;
              bx2 = sh.x + z;
              by2 = sh.y + z;
            } else {
              const pts = parsePoints(sh.points);
              if (pts.length === 0) continue;
              bx1 = Math.min(...pts.map((p) => p.x));
              by1 = Math.min(...pts.map((p) => p.y));
              bx2 = Math.max(...pts.map((p) => p.x));
              by2 = Math.max(...pts.map((p) => p.y));
            }
            if (bx1 >= x1 && bx2 <= x2 && by1 >= y1 && by2 <= y2) {
              inside.push({ kind: 'shape', id: sh.id });
            }
          }

          if (mq.additive) {
            const merged = [...cadSelections];
            for (const s of inside) {
              if (!merged.some((m) => m.kind === s.kind && m.id === s.id)) {
                merged.push(s);
              }
            }
            onCadSelectionsChange?.(merged);
          } else {
            onCadSelectionsChange?.(inside);
          }
        }
      }

      if (draftDraw && onCadCreateShape) {
        const p = draftDraw;
        setDraftDraw(null);
        setSnapIndicator(null);
        if (p.tool === 'line' && Math.hypot(p.x2 - p.x1, p.y2 - p.y1) > 5) {
          onCadCreateShape({
            shape_code: `ln_${Date.now()}`,
            shape_type: 'line',
            x: 0,
            y: 0,
            w: 0,
            h: 0,
            x1: p.x1,
            y1: p.y1,
            x2: p.x2,
            y2: p.y2,
            size: 24,
            rotation: 0,
            flip: false,
            points: [],
            stroke: '#1e293b',
            stroke_width: 2.5,
            fill: 'none',
            dashed: false,
            sort_order: shapes.length + 1,
          });
        } else if (p.tool === 'rect' && p.w > 6 && p.h > 6) {
          onCadCreateShape({
            shape_code: `rc_${Date.now()}`,
            shape_type: 'rect',
            x: p.x,
            y: p.y,
            w: p.w,
            h: p.h,
            x1: 0,
            y1: 0,
            x2: 0,
            y2: 0,
            size: 24,
            rotation: 0,
            flip: false,
            points: [],
            stroke: '#1e293b',
            stroke_width: 2.5,
            fill: 'none',
            dashed: false,
            sort_order: shapes.length + 1,
          });
        } else if (p.tool === 'pencil' && p.points.length >= 2) {
          onCadCreateShape({
            shape_code: `pc_${Date.now()}`,
            shape_type: 'pencil',
            x: 0,
            y: 0,
            w: 0,
            h: 0,
            x1: 0,
            y1: 0,
            x2: 0,
            y2: 0,
            size: 24,
            rotation: 0,
            flip: false,
            points: p.points,
            stroke: '#1e293b',
            stroke_width: 2,
            fill: 'none',
            dashed: false,
            sort_order: shapes.length + 1,
          });
        }
      }

      setIsPanning(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [
    isPanning,
    marquee,
    draftDraw,
    cadEditable,
    cadTool,
    magnetSnap,
    gridSnapPx,
    shapes,
    rooms,
    evaluatedItems,
    cadSelections,
    canvasWidth,
    canvasHeight,
    setPan,
    getRawCanvasPoint,
    getSnappedCanvasPoint,
    onCadMoveGroup,
    onCadMoveGroupEnd,
    onCadResizeDoor,
    onCadSelectionsChange,
    onCadCreateShape,
  ]);

  // Area monitor green overlay boxes (persis `areaMonitorSvg` di LBI_App.html)
  const roomMonitorBoxes = useMemo(() => {
    if (!monitoringMode || !checkedItemIds || checkedItemIds.size === 0) return [];
    const byRoom = new Map<
      string,
      { total: number; checked: number; x1: number; y1: number; x2: number; y2: number }
    >();
    for (const { item } of evaluatedItems) {
      const rm = (item.room_name || '').trim();
      if (!rm) continue;
      const cur = byRoom.get(rm) || {
        total: 0,
        checked: 0,
        x1: item.x_pct,
        y1: item.y_pct,
        x2: item.x_pct,
        y2: item.y_pct,
      };
      cur.total += 1;
      if (checkedItemIds.has(item.id)) cur.checked += 1;
      cur.x1 = Math.min(cur.x1, item.x_pct);
      cur.y1 = Math.min(cur.y1, item.y_pct);
      cur.x2 = Math.max(cur.x2, item.x_pct);
      cur.y2 = Math.max(cur.y2, item.y_pct);
      byRoom.set(rm, cur);
    }

    const smallRects = shapes.filter(
      (s) => s.shape_type === 'rect' && s.w * s.h < canvasWidth * canvasHeight * 0.3
    );

    const boxes: {
      room: string;
      x: number;
      y: number;
      w: number;
      h: number;
      checked: number;
      total: number;
      full: boolean;
    }[] = [];

    for (const [roomName, st] of byRoom.entries()) {
      if (st.checked === 0) continue;
      const cx = ((st.x1 + st.x2) / 2 / 100) * canvasWidth;
      const cy = ((st.y1 + st.y2) / 2 / 100) * canvasHeight;
      let box: { x: number; y: number; w: number; h: number } | null = null;
      const nmUpper = roomName.toUpperCase();
      for (const rm of rooms) {
        if ((rm.name || '').trim().toUpperCase() !== nmUpper) continue;
        const lx = (rm.x_pct / 100) * canvasWidth;
        const ly = (rm.y_pct / 100) * canvasHeight;
        for (const q of smallRects) {
          if (lx < q.x || lx > q.x + q.w || ly < q.y || ly > q.y + q.h) continue;
          if (cx < q.x || cx > q.x + q.w || cy < q.y || cy > q.y + q.h) continue;
          if (!box || q.w * q.h < box.w * box.h) {
            box = { x: q.x, y: q.y, w: q.w, h: q.h };
          }
        }
      }
      if (!box) {
        const bx1 = (st.x1 / 100) * canvasWidth - 18;
        const bx2 = (st.x2 / 100) * canvasWidth + 18;
        const by1 = (st.y1 / 100) * canvasHeight - 22;
        const by2 = (st.y2 / 100) * canvasHeight + 14;
        const bw = bx2 - bx1;
        const bh = by2 - by1;
        if (bw * bh > canvasWidth * canvasHeight * 0.3) continue;
        box = { x: bx1, y: by1, w: bw, h: bh };
      }
      boxes.push({
        room: roomName,
        ...box,
        checked: st.checked,
        total: st.total,
        full: st.checked === st.total,
      });
    }
    return boxes;
  }, [monitoringMode, checkedItemIds, evaluatedItems, shapes, rooms, canvasWidth, canvasHeight]);

  const shapeInteractive = !printMode && cadEditable && (cadTool === 'select' || cadTool === 'eraser');

  const blueprintStyle: React.CSSProperties = {
    width: canvasWidth,
    height: canvasHeight,
    backgroundColor: '#ffffff',
    backgroundImage:
      'linear-gradient(to right, rgba(203, 213, 225, 0.72) 1px, transparent 1px), linear-gradient(to bottom, rgba(203, 213, 225, 0.72) 1px, transparent 1px)',
    backgroundSize: '24px 24px',
    border: '3px solid #0f172a',
    position: 'relative',
  };

  const sheetContent = (
    <div
      id="lbi-kanvas"
      ref={canvasBoxRef}
      onMouseDown={handleCanvasMouseDown}
      onDoubleClick={handleCanvasDoubleClick}
      className="shadow-2xl select-none"
      style={{
        ...blueprintStyle,
        cursor: printMode
          ? 'default'
          : isPanning
          ? 'grabbing'
          : cadEditable
          ? cadTool !== 'select'
            ? 'crosshair'
            : 'default'
          : 'grab',
      }}
    >
      {/* Judul Kertas Denah Atas Tengah (persis referensi) */}
      {titleHeader && (
        <div className="absolute top-2 left-1/2 -translate-x-1/2 z-10 pointer-events-none">
          <div className="bg-white/95 border-2 border-slate-900 px-4 py-0.5 whitespace-nowrap">
            <span className="font-bold text-sm tracking-wider uppercase text-slate-950">
              {titleHeader}
            </span>
          </div>
        </div>
      )}

      {/* LAYER 0: Overlay Ruangan Selesai Dicek (Mode Monitoring) */}
      {roomMonitorBoxes.length > 0 && (
        <svg
          viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
          className="absolute inset-0 w-full h-full overflow-visible pointer-events-none"
        >
          {roomMonitorBoxes.map((b) => (
            <g key={b.room}>
              <rect
                x={b.x}
                y={b.y}
                width={b.w}
                height={b.h}
                rx={4}
                fill={b.full ? 'rgba(16,185,129,0.22)' : 'rgba(16,185,129,0.08)'}
                stroke="#10b981"
                strokeWidth={b.full ? 2 : 1.2}
                strokeDasharray={b.full ? undefined : '5,3'}
              />
              <text
                x={b.x + b.w - 4}
                y={b.y + 11}
                textAnchor="end"
                fontSize={9.5}
                fontWeight={800}
                fill={b.full ? '#047857' : '#059669'}
                stroke="#ffffff"
                strokeWidth={3}
                paintOrder="stroke"
              >
                {b.full ? `✓ ${b.checked}/${b.total}` : `${b.checked}/${b.total}`}
              </text>
            </g>
          ))}
        </svg>
      )}

      {/* LAYER 1: Geometri Partisi Web-CAD */}
      <svg
        viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
        className="absolute inset-0 w-full h-full overflow-visible"
        style={{ pointerEvents: 'none' }}
      >
        {shapes.map((s) => {
          const sel = !printMode && isSelected('shape', s.id);
          const stroke = sel ? '#0284c7' : s.stroke || '#1e293b';
          const sw = Number(s.stroke_width) || 2.5;
          const dash = s.dashed ? '6,4' : undefined;
          const singleDoorSelected =
            sel &&
            shapeInteractive &&
            cadTool === 'select' &&
            cadSelections.length === 1 &&
            cadSelections[0].kind === 'shape' &&
            cadSelections[0].id === s.id;

          const onShapeDown = (e: React.MouseEvent) => {
            if (!shapeInteractive || e.button !== 0) return;
            e.stopPropagation();
            if (cadTool === 'eraser') {
              onCadDeleteShape?.(s.id);
              return;
            }
            handleObjectSelectAndDrag('shape', s.id, e);
          };

          if (s.shape_type === 'rect') {
            return (
              <g key={s.id}>
                <rect
                  x={s.x}
                  y={s.y}
                  width={Math.max(1, s.w)}
                  height={Math.max(1, s.h)}
                  stroke={stroke}
                  strokeWidth={sw}
                  fill={s.fill || 'none'}
                  strokeDasharray={dash}
                  style={{ pointerEvents: 'none' }}
                />
                {shapeInteractive && (
                  <rect
                    x={s.x}
                    y={s.y}
                    width={Math.max(1, s.w)}
                    height={Math.max(1, s.h)}
                    stroke="transparent"
                    strokeWidth={14}
                    fill="none"
                    onMouseDown={onShapeDown}
                    style={{ cursor: cadTool === 'eraser' ? 'not-allowed' : 'pointer', pointerEvents: 'stroke' }}
                  />
                )}
              </g>
            );
          }

          if (s.shape_type === 'line') {
            return (
              <g key={s.id}>
                <line
                  x1={s.x1}
                  y1={s.y1}
                  x2={s.x2}
                  y2={s.y2}
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeDasharray={dash}
                  style={{ pointerEvents: 'none' }}
                />
                {shapeInteractive && (
                  <line
                    x1={s.x1}
                    y1={s.y1}
                    x2={s.x2}
                    y2={s.y2}
                    stroke="transparent"
                    strokeWidth={14}
                    onMouseDown={onShapeDown}
                    style={{ cursor: cadTool === 'eraser' ? 'not-allowed' : 'pointer', pointerEvents: 'stroke' }}
                  />
                )}
              </g>
            );
          }

          if (s.shape_type === 'pencil') {
            const pts = parsePoints(s.points);
            if (pts.length < 2) return null;
            const ptStr = pts.map((p) => `${p.x},${p.y}`).join(' ');
            return (
              <g key={s.id}>
                <polyline
                  points={ptStr}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={Number(s.stroke_width) || 2}
                  strokeDasharray={dash}
                  style={{ pointerEvents: 'none' }}
                />
                {shapeInteractive && (
                  <polyline
                    points={ptStr}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                    onMouseDown={onShapeDown}
                    style={{ cursor: cadTool === 'eraser' ? 'not-allowed' : 'pointer', pointerEvents: 'stroke' }}
                  />
                )}
              </g>
            );
          }

          if (s.shape_type === 'door') {
            const z = doorSize(s);
            const dst = sel ? '#0284c7' : s.stroke || '#475569';
            const arcStroke = sel ? '#0284c7' : s.stroke || '#64748b';
            const tf = `translate(${s.x}, ${s.y}) rotate(${s.rotation || 0})${s.flip ? ' scale(1,-1)' : ''}`;
            return (
              <g
                key={s.id}
                transform={tf}
                onMouseDown={onShapeDown}
                style={{
                  cursor: shapeInteractive ? (cadTool === 'eraser' ? 'not-allowed' : 'pointer') : 'default',
                  pointerEvents: shapeInteractive ? 'all' : 'none',
                }}
              >
                <rect x={-3} y={-3} width={z + 6} height={z + 6} fill="transparent" />
                <line x1={0} y1={0} x2={z} y2={0} stroke={dst} strokeWidth={Number(s.stroke_width) || 2} />
                <path
                  d={`M 0,${z} A ${z},${z} 0 0,0 ${z},0`}
                  fill="none"
                  stroke={arcStroke}
                  strokeWidth={1.2}
                  strokeDasharray="3,2"
                />
                {/* 2 titik magnet hijau pada engsel & ujung bukaan saat Edit Layout */}
                {!printMode && cadEditable && (
                  <>
                    <circle cx={0} cy={0} r={2.6} fill="#10b981" stroke="#ffffff" strokeWidth={1} style={{ pointerEvents: 'none' }} />
                    <circle cx={0} cy={z} r={2.6} fill="#10b981" stroke="#ffffff" strokeWidth={1} style={{ pointerEvents: 'none' }} />
                  </>
                )}
                {/* Kotak putih resize handle pada ujung daun pintu saat dipilih */}
                {singleDoorSelected && (
                  <rect
                    x={z - 4.5}
                    y={-4.5}
                    width={9}
                    height={9}
                    rx={2}
                    fill="#ffffff"
                    stroke="#0284c7"
                    strokeWidth={2}
                    onMouseDown={(e) => {
                      if (e.button !== 0) return;
                      e.stopPropagation();
                      e.preventDefault();
                      onCadMoveGroupStart?.();
                      doorResizeRef.current = s;
                    }}
                    style={{ cursor: 'nwse-resize', pointerEvents: 'all' }}
                  >
                    <title>Seret untuk memperbesar / memperkecil pintu</title>
                  </rect>
                )}
              </g>
            );
          }

          return null;
        })}
      </svg>

      {/* LAYER 1B: Preview Drawing, Marquee Box, & Snap Indicator */}
      {!printMode && (draftDraw || marquee || snapIndicator) && (
        <svg
          viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
          className="absolute inset-0 w-full h-full overflow-visible pointer-events-none z-30"
        >
          {draftDraw?.tool === 'rect' && (
            <rect
              x={draftDraw.x}
              y={draftDraw.y}
              width={draftDraw.w}
              height={draftDraw.h}
              stroke="#0284c7"
              strokeWidth={2}
              fill="rgba(14,165,233,0.08)"
              strokeDasharray="5,3"
            />
          )}
          {draftDraw?.tool === 'line' && (
            <line
              x1={draftDraw.x1}
              y1={draftDraw.y1}
              x2={draftDraw.x2}
              y2={draftDraw.y2}
              stroke="#0284c7"
              strokeWidth={2.5}
              strokeDasharray="5,3"
            />
          )}
          {draftDraw?.tool === 'pencil' && draftDraw.points.length >= 2 && (
            <polyline
              points={draftDraw.points.map((p) => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke="#0284c7"
              strokeWidth={2}
            />
          )}
          {marquee && (
            <rect
              x={Math.min(marquee.x0, marquee.x)}
              y={Math.min(marquee.y0, marquee.y)}
              width={Math.abs(marquee.x - marquee.x0)}
              height={Math.abs(marquee.y - marquee.y0)}
              fill="rgba(14,165,233,0.09)"
              stroke="#0284c7"
              strokeWidth={1.5}
              strokeDasharray="5,3"
            />
          )}
          {snapIndicator && (
            <circle
              cx={snapIndicator.x}
              cy={snapIndicator.y}
              r={6}
              fill="none"
              stroke="#10b981"
              strokeWidth={2.5}
            />
          )}
        </svg>
      )}

      {/* LAYER 2: Teks / Label Ruangan */}
      {rooms.map((rm) => {
        const sel = !printMode && isSelected('room', rm.id);
        if (!showRoomLabels && !cadEditable) return null;
        return (
          <div
            key={rm.id}
            onMouseDown={(e) => handleObjectSelectAndDrag('room', rm.id, e)}
            onDoubleClick={(e) => e.stopPropagation()}
            className={`absolute z-10 px-1 rounded ${
              cadEditable && cadTool === 'select' ? 'cursor-pointer' : 'pointer-events-none'
            } ${sel ? 'ring-2 ring-amber-500 bg-amber-100/80' : cadEditable ? 'hover:bg-amber-50/70' : ''}`}
            style={{
              left: `${rm.x_pct}%`,
              top: `${rm.y_pct}%`,
              transform: `translate(-50%, -50%) rotate(${rm.rotation || 0}deg)`,
              fontFamily: typography.roomFontFamily,
              fontSize: rm.custom_font_size || typography.roomFontSize,
              color: '#1e293b',
              fontWeight: 700,
              whiteSpace: 'nowrap',
              opacity: showRoomLabels ? 1 : 0.3,
            }}
          >
            {rm.name}
          </div>
        );
      })}

      {/* LAYER 3: Titik Komponen (Simbol & Warna 100% Persis LBI_App.html) */}
      {evaluatedItems.map(({ item, effCond, matches }) => {
        const sel =
          !printMode && (selectedItemId === item.id || isSelected('item', item.id));
        const isChecked = !printMode && monitoringMode && (checkedItemIds?.has(item.id) ?? false);
        const layerMeta = LBI_LAYER_MAP[item.layer_key];
        const condMeta = CONDITION_META[effCond] ?? CONDITION_META.normal;
        const effectiveScale = item.scale && item.scale !== 1 ? item.scale : typography.symbolScale;

        return (
          <div
            key={item.id}
            data-item-id={item.id}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              if (cadEditable && cadTool === 'select') {
                handleObjectSelectAndDrag('item', item.id, e);
              } else if (!cadEditable) {
                panStartRef.current.didDrag = false;
                e.stopPropagation();
              }
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              if (cadEditable && cadTool === 'select') return;
              if (!panStartRef.current.didDrag) {
                onSelectItem?.(item);
              }
            }}
            title={`${item.item_code} · ${layerMeta.label}${item.room_name ? ` · ${item.room_name}` : ''} | ${condMeta.label} (${item.wear_pct}%)`}
            className="absolute z-20 flex flex-col items-center group cursor-pointer"
            style={{
              left: `${item.x_pct}%`,
              top: `${item.y_pct}%`,
              transform: 'translate(-50%, -50%)',
              opacity: matches ? 1 : 0.22,
            }}
          >
            {showItemLabels && (
              <span
                className="leading-none mb-0.5 px-0.5 rounded font-bold tracking-tight whitespace-nowrap"
                style={getItemLabelStyle(
                  effCond,
                  sel,
                  printMode,
                  typography.lampFontFamily,
                  typography.lampFontSize
                )}
              >
                {item.item_code}
              </span>
            )}
            <div
              className={`relative flex items-center justify-center ${
                sel
                  ? 'scale-125 ring-2 ring-sky-400 rounded p-0.5 bg-sky-50/70'
                  : isChecked
                  ? 'rounded p-0.5'
                  : printMode
                  ? ''
                  : 'group-hover:scale-110 transition-transform duration-150'
              }`}
              style={
                isChecked && !sel
                  ? {
                      boxShadow: '0 0 0 2px #10b981, 0 0 0 5px rgba(16,185,129,0.22)',
                      background: 'rgba(16,185,129,0.16)',
                    }
                  : undefined
              }
            >
              <LbiItemSymbol
                itemType={item.item_type}
                condition={effCond}
                pcs={item.pcs}
                rusakPcs={item.rusak_pcs}
                mono={printMode}
                scale={effectiveScale}
                rotation={item.rotation}
              />
            </div>
          </div>
        );
      })}
    </div>
  );

  // =========================================================================
  // PRINT MODE: 100% NATIVE VECTOR SVG (viewBox="0 0 1320 820")
  // - Auto-skala presisi ke SEMUA ukuran kertas (A4 Landscape/Portrait/A3/PDF)
  //   tanpa terpotong dan tanpa ketergantungan ResizeObserver saat window.print()
  // - Seluruh simbol 22 tipe & garis grid ter-render sebagai vektor murni (tahan
  //   bahkan jika "Background graphics" dimatikan di dialog print browser!)
  // - Label ID memakai SVG stroke halo tipis (tanpa kotak putih blok), sehingga
  //   TIDAK PERNAH memotong atau menutupi nama ruangan di bawahnya!
  // =========================================================================
  if (printMode) {
    const isMono = printColorMode === 'mono';
    const gridPatternId = `lbi-print-grid-${reactUid.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const titleText = (titleHeader || '').trim();
    const titleBoxW = Math.min(canvasWidth - 60, Math.max(280, titleText.length * 9.2 + 44));

    return (
      <div className={`w-full h-full overflow-hidden flex items-center justify-center ${className}`}>
        <svg
          viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
          preserveAspectRatio="xMidYMid meet"
          className="w-full h-auto max-h-full block"
          style={{ backgroundColor: '#ffffff' }}
        >
          <defs>
            <pattern
              id={gridPatternId}
              width={24}
              height={24}
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 24 0 L 0 0 0 24"
                fill="none"
                stroke="#e2e8f0"
                strokeWidth={0.85}
              />
            </pattern>
          </defs>

          {/* Kertas Putih Bersih Tanpa Garis Bingkai Hitam di Pinggiran */}
          <rect x={0} y={0} width={canvasWidth} height={canvasHeight} fill="#ffffff" />
          {showGridInPrint && (
            <rect
              x={0}
              y={0}
              width={canvasWidth}
              height={canvasHeight}
              fill={`url(#${gridPatternId})`}
            />
          )}

          {/* LAYER 1: Geometri Partisi & Pintu */}
          <g>
            {shapes.map((s) => {
              const stroke = isMono ? '#0f172a' : s.stroke || '#1e293b';
              const sw = Number(s.stroke_width) || 2.5;
              const dash = s.dashed ? '6,4' : undefined;

              if (s.shape_type === 'rect') {
                return (
                  <rect
                    key={s.id}
                    x={s.x}
                    y={s.y}
                    width={Math.max(1, s.w)}
                    height={Math.max(1, s.h)}
                    stroke={stroke}
                    strokeWidth={sw}
                    fill={s.fill && s.fill !== 'none' ? s.fill : 'none'}
                    strokeDasharray={dash}
                  />
                );
              }
              if (s.shape_type === 'line') {
                return (
                  <line
                    key={s.id}
                    x1={s.x1}
                    y1={s.y1}
                    x2={s.x2}
                    y2={s.y2}
                    stroke={stroke}
                    strokeWidth={sw}
                    strokeDasharray={dash}
                  />
                );
              }
              if (s.shape_type === 'pencil') {
                const pts = parsePoints(s.points);
                if (pts.length < 2) return null;
                return (
                  <polyline
                    key={s.id}
                    points={pts.map((p) => `${p.x},${p.y}`).join(' ')}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={Number(s.stroke_width) || 2}
                    strokeDasharray={dash}
                  />
                );
              }
              if (s.shape_type === 'door') {
                const z = doorSize(s);
                const tf = `translate(${s.x}, ${s.y}) rotate(${s.rotation || 0})${
                  s.flip ? ' scale(1,-1)' : ''
                }`;
                return (
                  <g key={s.id} transform={tf}>
                    <line
                      x1={0}
                      y1={0}
                      x2={z}
                      y2={0}
                      stroke={isMono ? '#0f172a' : s.stroke || '#475569'}
                      strokeWidth={Number(s.stroke_width) || 2}
                    />
                    <path
                      d={`M 0,${z} A ${z},${z} 0 0,0 ${z},0`}
                      fill="none"
                      stroke={isMono ? '#475569' : s.stroke || '#64748b'}
                      strokeWidth={1.2}
                      strokeDasharray="3,2"
                    />
                  </g>
                );
              }
              return null;
            })}
          </g>

          {/* LAYER 2: Teks / Nama Ruangan (Vektor dengan halo putih tipis, tidak pernah terpotong!) */}
          {showRoomLabels && (
            <g>
              {rooms.map((rm) => {
                const rx = (rm.x_pct / 100) * canvasWidth;
                const ry = (rm.y_pct / 100) * canvasHeight;
                const fontSize = rm.custom_font_size || typography.roomFontSize;
                return (
                  <text
                    key={rm.id}
                    x={0}
                    y={0}
                    transform={`translate(${rx}, ${ry})${rm.rotation ? ` rotate(${rm.rotation})` : ''}`}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontFamily={typography.roomFontFamily}
                    fontSize={fontSize}
                    fontWeight={700}
                    fill="#1e293b"
                    stroke="#ffffff"
                    strokeWidth={2.2}
                    paintOrder="stroke"
                    strokeLinejoin="round"
                  >
                    {rm.name}
                  </text>
                );
              })}
            </g>
          )}

          {/* LAYER 3: Titik Komponen & Label ID (100% Vektor SVG + Halo Tipis Anti-Menutupi Teks!) */}
          <g>
            {evaluatedItems.map(({ item, effCond, matches }) => {
              const ix = (item.x_pct / 100) * canvasWidth;
              const iy = (item.y_pct / 100) * canvasHeight;
              const effectiveScale =
                item.scale && item.scale !== 1 ? item.scale : typography.symbolScale;
              const rad = ((Number(item.rotation) || 0) * Math.PI) / 180;
              const baseHalfW =
                item.item_type === 'tl_h' || item.item_type === 'tl1_h'
                  ? 14
                  : item.item_type === 'tl_v' || item.item_type === 'tl1_v'
                  ? 4.5
                  : item.item_type === 'air_curtain'
                  ? 13
                  : item.item_type === 'ac_indoor'
                  ? 12
                  : 10;
              const baseHalfH =
                item.item_type === 'tl_v' || item.item_type === 'tl1_v'
                  ? 14
                  : item.item_type === 'tl_h' || item.item_type === 'tl1_h'
                  ? 4.5
                  : item.item_type === 'ac_standing'
                  ? 10.5
                  : 8;
              const rotatedHalfH =
                Math.abs(baseHalfW * Math.sin(rad)) + Math.abs(baseHalfH * Math.cos(rad));
              const labelOffsetY =
                (rotatedHalfH + 2.2) * Math.max(0.7, Math.min(2.2, effectiveScale));
              const labelFill = isMono
                ? effCond === 'broken'
                  ? '#dc2626'
                  : '#000000'
                : effCond === 'broken'
                ? '#be123c'
                : effCond === 'warning'
                ? '#b45309'
                : '#0369a1';

              return (
                <g key={item.id} opacity={matches ? 1 : 0.22}>
                  <LbiItemSymbolSvgGroup
                    x={ix}
                    y={iy}
                    itemType={item.item_type}
                    condition={effCond}
                    pcs={item.pcs}
                    rusakPcs={item.rusak_pcs}
                    mono={isMono}
                    scale={effectiveScale}
                    rotation={item.rotation}
                  />
                  {showItemLabels && (
                    <text
                      x={ix}
                      y={iy - labelOffsetY}
                      textAnchor="middle"
                      dominantBaseline="auto"
                      fontFamily={typography.lampFontFamily}
                      fontSize={typography.lampFontSize}
                      fontWeight={700}
                      fill={labelFill}
                      stroke="#ffffff"
                      strokeWidth={1.8}
                      paintOrder="stroke"
                      strokeLinejoin="round"
                    >
                      {item.item_code}
                    </text>
                  )}
                </g>
              );
            })}
          </g>

          {/* Judul Header Atas Tengah (paling atas agar tajam & bebas tertutup) */}
          {titleText && (
            <g transform={`translate(${canvasWidth / 2}, 22)`}>
              <rect
                x={-titleBoxW / 2}
                y={-12}
                width={titleBoxW}
                height={24}
                rx={3}
                fill="#ffffff"
                stroke="#334155"
                strokeWidth={1.5}
              />
              <text
                x={0}
                y={0.5}
                textAnchor="middle"
                dominantBaseline="central"
                fontFamily="'Inter', Arial, sans-serif"
                fontSize={12.5}
                fontWeight={800}
                letterSpacing="0.7"
                fill="#0f172a"
              >
                {titleText}
              </text>
            </g>
          )}
        </svg>
      </div>
    );
  }

  return (
    <div
      ref={viewportRef}
      onMouseDownCapture={handleViewportMouseDownCapture}
      onMouseDown={handleViewportMouseDown}
      className={`relative h-full w-full overflow-hidden flex items-center justify-center touch-none overscroll-none rounded-2xl border border-white/[0.10] bg-[#131822] ${className}`}
      style={{
        cursor: isPanning ? 'grabbing' : !cadEditable ? 'grab' : 'default',
      }}
    >
      {/* Wrapper Transform GPU (Translate3d + Scale) */}
      <div
        className="shrink-0 origin-center will-change-transform"
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          transition:
            isPanning || marquee || draftDraw
              ? 'none'
              : 'transform 75ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {sheetContent}
      </div>
    </div>
  );
};
