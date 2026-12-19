import { useEffect } from 'react';
import { create } from 'zustand';

export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'mtccore_theme_v1';

function readStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'system';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // Ignore restricted storage environments
  }
  return 'system';
}

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolveThemeMode(mode: ThemeMode): ResolvedTheme {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  return getSystemPrefersDark() ? 'dark' : 'light';
}

export function applyThemeToDom(mode: ThemeMode): ResolvedTheme {
  const resolved = resolveThemeMode(mode);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.toggle('dark', resolved === 'dark');
    root.style.colorScheme = resolved;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', resolved === 'dark' ? '#0f172a' : '#f8fafc');
    }
  }
  return resolved;
}

interface ThemeStoreState {
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setTheme: (mode: ThemeMode) => void;
  syncFromSystem: () => void;
}

const initialTheme = readStoredTheme();

export const useThemeStore = create<ThemeStoreState>((set, get) => ({
  theme: initialTheme,
  resolvedTheme: resolveThemeMode(initialTheme),

  setTheme: (mode) => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Ignore storage quota / privacy restrictions
    }
    const resolved = applyThemeToDom(mode);
    set({ theme: mode, resolvedTheme: resolved });
  },

  syncFromSystem: () => {
    const current = get().theme;
    const resolved = applyThemeToDom(current);
    if (resolved !== get().resolvedTheme) {
      set({ resolvedTheme: resolved });
    }
  },
}));

/**
 * Sinkronisasi tema real-time dengan OS (`prefers-color-scheme`) dan lintas tab browser.
 * Dipasang satu kali pada root aplikasi (`App.tsx`).
 */
export function useThemeSystemListener(): void {
  const theme = useThemeStore((s) => s.theme);
  const syncFromSystem = useThemeStore((s) => s.syncFromSystem);
  const setTheme = useThemeStore((s) => s.setTheme);

  useEffect(() => {
    applyThemeToDom(theme);
  }, [theme]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;

    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handleMediaChange = () => {
      if (useThemeStore.getState().theme === 'system') {
        syncFromSystem();
      }
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key !== THEME_STORAGE_KEY) return;
      const next = e.newValue;
      if (next === 'light' || next === 'dark' || next === 'system') {
        setTheme(next);
      }
    };

    mql.addEventListener('change', handleMediaChange);
    window.addEventListener('storage', handleStorage);
    return () => {
      mql.removeEventListener('change', handleMediaChange);
      window.removeEventListener('storage', handleStorage);
    };
  }, [syncFromSystem, setTheme]);
}
