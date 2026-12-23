import { useEffect, useState } from 'react';
import { create } from 'zustand';

export type TableDensity = 'comfortable' | 'compact';

const STORAGE_PREFIX = 'mtccore_table_density_';

export function getTableDensityStorageKey(userId?: string | null): string {
  const safeId = (userId || 'guest').trim() || 'guest';
  return `${STORAGE_PREFIX}${safeId}`;
}

function readStoredDensity(userId?: string | null): TableDensity {
  if (typeof window === 'undefined') return 'comfortable';
  try {
    const raw = window.localStorage.getItem(getTableDensityStorageKey(userId));
    if (raw === 'compact' || raw === 'comfortable') return raw;
  } catch {
    // Ignore storage restriction
  }
  return 'comfortable';
}

interface TableDensityState {
  userId: string;
  tableDensity: TableDensity;
  syncForUser: (userId?: string | null) => void;
  setTableDensity: (density: TableDensity) => void;
  toggleTableDensity: () => void;
}

export const useTableDensityStore = create<TableDensityState>((set, get) => ({
  userId: 'guest',
  tableDensity: readStoredDensity('guest'),

  syncForUser: (userId) => {
    const safeId = (userId || 'guest').trim() || 'guest';
    const nextDensity = readStoredDensity(safeId);
    set({ userId: safeId, tableDensity: nextDensity });
  },

  setTableDensity: (density) => {
    const { userId } = get();
    try {
      window.localStorage.setItem(getTableDensityStorageKey(userId), density);
    } catch {
      // Ignore storage quota / privacy restrictions
    }
    set({ tableDensity: density });
  },

  toggleTableDensity: () => {
    const next: TableDensity = get().tableDensity === 'compact' ? 'comfortable' : 'compact';
    get().setTableDensity(next);
  },
}));

/**
 * Mengembalikan kerapatan tabel efektif:
 * - Mobile (< 768px): selalu 'comfortable' agar area sentuh nyaman bagi teknisi.
 * - Desktop (>= 768px): mengikuti preferensi global user di Zustand/localStorage.
 */
export function useEffectiveTableDensity(): {
  density: TableDensity;
  isCompact: boolean;
  isMobileViewport: boolean;
  preferredDensity: TableDensity;
  setTableDensity: (density: TableDensity) => void;
} {
  const preferredDensity = useTableDensityStore((s) => s.tableDensity);
  const setTableDensity = useTableDensityStore((s) => s.setTableDensity);

  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(max-width: 767px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(max-width: 767px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobileViewport(e.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  const density: TableDensity = isMobileViewport ? 'comfortable' : preferredDensity;
  return {
    density,
    isCompact: density === 'compact',
    isMobileViewport,
    preferredDensity,
    setTableDensity,
  };
}

export function getDensityCellClasses(density: TableDensity): string {
  return density === 'compact' ? 'py-1.5 px-2.5 text-xs' : 'py-3 px-4 text-xs';
}

export function getDensityHeaderClasses(density: TableDensity): string {
  return density === 'compact' ? 'py-1.5 px-2.5 text-[11px]' : 'py-2.5 px-4 text-xs';
}
