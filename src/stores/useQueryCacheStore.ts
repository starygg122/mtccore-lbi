import { create } from 'zustand';
import { hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { useMasterLocationStore } from './useMasterLocationStore';

interface CachedQueryEntry {
  data: unknown;
  updatedAt: number;
}

interface QueryCacheState {
  entries: Record<string, CachedQueryEntry>;
  setEntry: (keyHash: string, data: unknown, updatedAt?: number) => void;
  getEntry: <T = unknown>(queryKey: QueryKey) => { data: T; updatedAt: number } | undefined;
  removeEntry: (keyHash: string) => void;
  clearAll: () => void;
}

const MAX_CACHED_KEYS = 250;

/**
 * In-memory Zustand snapshot cache untuk data operasional lintas tab/menu.
 * Menyimpan hasil query terakhir di memori sehingga perpindahan tab, sub-menu,
 * atau mount ulang komponen langsung menampilkan data terakhir tanpa spinner,
 * sementara pembaruan berjalan diam-diam di background via TanStack Query / Realtime.
 */
export const useQueryCacheStore = create<QueryCacheState>((set, get) => ({
  entries: {},

  setEntry: (keyHash, data, updatedAt = Date.now()) => {
    if (data === undefined) return;
    set((state) => {
      const next = { ...state.entries, [keyHash]: { data, updatedAt } };
      const keys = Object.keys(next);
      if (keys.length > MAX_CACHED_KEYS) {
        let oldestKey = keys[0];
        let oldestTime = next[oldestKey]?.updatedAt ?? Infinity;
        for (let i = 1; i < keys.length; i += 1) {
          const k = keys[i];
          const t = next[k]?.updatedAt ?? Infinity;
          if (t < oldestTime) {
            oldestTime = t;
            oldestKey = k;
          }
        }
        delete next[oldestKey];
      }
      return { entries: next };
    });
  },

  getEntry: <T = unknown>(queryKey: QueryKey) => {
    const keyHash = hashKey(queryKey);
    const entry = get().entries[keyHash];
    if (!entry) return undefined;
    return entry as { data: T; updatedAt: number };
  },

  removeEntry: (keyHash) =>
    set((state) => {
      if (!(keyHash in state.entries)) return state;
      const next = { ...state.entries };
      delete next[keyHash];
      return { entries: next };
    }),

  clearAll: () => {
    set({ entries: {} });
    useMasterLocationStore.getState().clear();
  },
}));

/**
 * Menghubungkan TanStack QueryCache dengan Zustand `useQueryCacheStore`:
 * - Setiap query yang sukses otomatis tersimpan di Zustand cache.
 * - Setiap query baru yang ditambahkan tanpa data awal langsung dihidrasi dari
 *   snapshot Zustand bila tersedia (menghilangkan loading spinner saat berpindah menu).
 */
export function attachZustandQueryCacheBridge(queryClient: QueryClient): () => void {
  const cache = queryClient.getQueryCache();

  return cache.subscribe((event) => {
    const query = event.query;
    if (!query) return;

    if (event.type === 'added') {
      if (query.state.data === undefined) {
        const snap = useQueryCacheStore.getState().entries[query.queryHash];
        if (snap && snap.data !== undefined) {
          queryClient.setQueryData(query.queryKey, snap.data, {
            updatedAt: snap.updatedAt,
          });
        }
      }
      return;
    }

    if (
      (event.type === 'updated' && event.action.type === 'success') ||
      (event.type === 'updated' && query.state.status === 'success' && query.state.data !== undefined)
    ) {
      const store = useQueryCacheStore.getState();
      const existing = store.entries[query.queryHash];
      if (!existing || existing.data !== query.state.data) {
        store.setEntry(query.queryHash, query.state.data, query.state.dataUpdatedAt || Date.now());
      }
    }
  });
}
