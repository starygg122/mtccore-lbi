import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { FlaticonIcon } from './FlaticonIcon';

export interface LightboxImageItem {
  url: string;
  alt?: string;
  caption?: string;
}

interface ImageLightboxState {
  isOpen: boolean;
  items: LightboxImageItem[];
  index: number;
  open: (payload: LightboxImageItem | { items: LightboxImageItem[]; index?: number }) => void;
  close: () => void;
  setIndex: (idx: number) => void;
}

function sanitizeSafeImageUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('blob:') || trimmed.startsWith('data:image/')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed, typeof window !== 'undefined' ? window.location.origin : 'https://localhost');
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

export const useImageLightboxStore = create<ImageLightboxState>((set) => ({
  isOpen: false,
  items: [],
  index: 0,

  open: (payload) => {
    if ('items' in payload) {
      const valid = payload.items
        .map((it) => {
          const safeUrl = sanitizeSafeImageUrl(it.url);
          return safeUrl ? { ...it, url: safeUrl } : null;
        })
        .filter((it): it is LightboxImageItem => it !== null);
      if (valid.length === 0) return;
      const safeIdx = Math.max(0, Math.min(payload.index ?? 0, valid.length - 1));
      set({ isOpen: true, items: valid, index: safeIdx });
      return;
    }
    const safeUrl = sanitizeSafeImageUrl(payload.url);
    if (!safeUrl) return;
    set({ isOpen: true, items: [{ ...payload, url: safeUrl }], index: 0 });
  },

  close: () => set({ isOpen: false }),

  setIndex: (idx) =>
    set((state) => ({
      index: Math.max(0, Math.min(idx, Math.max(0, state.items.length - 1))),
    })),
}));

export function openImageLightbox(
  payload: LightboxImageItem | { items: LightboxImageItem[]; index?: number }
): void {
  useImageLightboxStore.getState().open(payload);
}

/**
 * Global ImageLightbox via React Portal (z-[130], print:hidden).
 * Dipasang satu kali di root App.tsx dan dapat dipanggil dari komponen mana pun lewat `openImageLightbox(...)`.
 */
export const ImageLightbox: React.FC = () => {
  const isOpen = useImageLightboxStore((s) => s.isOpen);
  const items = useImageLightboxStore((s) => s.items);
  const index = useImageLightboxStore((s) => s.index);
  const close = useImageLightboxStore((s) => s.close);
  const setIndex = useImageLightboxStore((s) => s.setIndex);

  const [zoomState, setZoomState] = useState<{ key: string; value: number }>({
    key: '',
    value: 1,
  });
  const activeZoomKey = `${isOpen ? '1' : '0'}:${index}:${items[index]?.url || ''}`;
  const zoom = zoomState.key === activeZoomKey ? zoomState.value : 1;
  const updateZoom = (updater: (z: number) => number) => {
    setZoomState((prev) => {
      const base = prev.key === activeZoomKey ? prev.value : 1;
      return { key: activeZoomKey, value: updater(base) };
    });
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      } else if (e.key === 'ArrowRight' && items.length > 1) {
        setIndex((index + 1) % items.length);
      } else if (e.key === 'ArrowLeft' && items.length > 1) {
        setIndex((index - 1 + items.length) % items.length);
      } else if (e.key === '+' || e.key === '=') {
        setZoomState((prev) => {
          const base = prev.key === activeZoomKey ? prev.value : 1;
          return { key: activeZoomKey, value: Math.min(3, Number((base + 0.25).toFixed(2))) };
        });
      } else if (e.key === '-') {
        setZoomState((prev) => {
          const base = prev.key === activeZoomKey ? prev.value : 1;
          return { key: activeZoomKey, value: Math.max(0.5, Number((base - 0.25).toFixed(2))) };
        });
      } else if (e.key === '0') {
        setZoomState({ key: activeZoomKey, value: 1 });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, items.length, index, activeZoomKey, close, setIndex]);

  if (!isOpen || items.length === 0 || typeof document === 'undefined') return null;
  const current = items[index] || items[0];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={current.caption || current.alt || 'Pratinjau Foto'}
      onClick={close}
      className="print:hidden no-print fixed inset-0 z-[130] bg-slate-950/88 backdrop-blur-sm flex flex-col p-3 sm:p-5 select-none"
    >
      {/* Top Toolbar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex items-center justify-between gap-2 pb-3 shrink-0"
      >
        <div className="min-w-0 flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-xs font-medium text-white truncate">
            {current.caption || current.alt || 'Pratinjau Foto'}
          </span>
          {items.length > 1 && (
            <span className="px-2 py-1 rounded-lg bg-white/10 text-[11px] font-mono tabular-nums text-slate-200 shrink-0">
              {index + 1}/{items.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => updateZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            title="Perkecil (-)"
            className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-mono cursor-pointer border border-white/15"
          >
            −
          </button>
          <button
            type="button"
            onClick={() => updateZoom(() => 1)}
            title="Reset Zoom (0)"
            className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-mono tabular-nums cursor-pointer border border-white/15"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => updateZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
            title="Perbesar (+)"
            className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-mono cursor-pointer border border-white/15"
          >
            +
          </button>
          {(current.url.startsWith('https://') || current.url.startsWith('http://')) && (
            <a
              href={current.url}
              target="_blank"
              rel="noopener noreferrer"
              title="Buka di tab baru"
              className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center border border-white/15"
            >
              <FlaticonIcon name="arrow-up-right" size="xs" />
            </a>
          )}
          <button
            type="button"
            onClick={close}
            aria-label="Tutup pratinjau"
            className="h-8 w-8 rounded-lg bg-red-500/80 hover:bg-red-500 text-white flex items-center justify-center cursor-pointer"
          >
            <FlaticonIcon name="cross-small" size="sm" />
          </button>
        </div>
      </div>

      {/* Main Image Stage */}
      <div className="flex-1 min-h-0 flex items-center justify-center relative overflow-auto">
        {items.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIndex((index - 1 + items.length) % items.length);
            }}
            aria-label="Foto sebelumnya"
            className="absolute left-2 sm:left-4 z-10 w-10 h-10 rounded-full bg-slate-900/75 hover:bg-slate-800 text-white border border-white/15 flex items-center justify-center cursor-pointer"
          >
            <FlaticonIcon name="angle-small-left" size="lg" />
          </button>
        )}

        <img
          src={current.url}
          alt={current.alt || current.caption || 'Pratinjau Foto'}
          onClick={(e) => {
            e.stopPropagation();
            updateZoom((z) => (z === 1 ? 1.75 : 1));
          }}
          style={{ transform: `scale(${zoom})` }}
          className="max-h-full max-w-full object-contain rounded-xl shadow-2xl transition-transform duration-150 cursor-zoom-in"
        />

        {items.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIndex((index + 1) % items.length);
            }}
            aria-label="Foto berikutnya"
            className="absolute right-2 sm:right-4 z-10 w-10 h-10 rounded-full bg-slate-900/75 hover:bg-slate-800 text-white border border-white/15 flex items-center justify-center cursor-pointer"
          >
            <FlaticonIcon name="angle-small-right" size="lg" />
          </button>
        )}
      </div>
    </div>,
    document.body
  );
};
