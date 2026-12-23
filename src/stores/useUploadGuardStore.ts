import { create } from 'zustand';

interface UploadGuardState {
  activeUploadsCount: number;
  isUploading: boolean;
  startUpload: () => void;
  endUpload: () => void;
  resetUploads: () => void;
}

/**
 * Global state ringan untuk melacak proses upload foto/TTD dan submit final ke Supabase.
 * Digunakan oleh `useUploadBeforeUnloadGuard` agar browser memunculkan dialog konfirmasi
 * jika user tidak sengaja menekan Refresh/Back/Close saat upload masih berlangsung.
 */
export const useUploadGuardStore = create<UploadGuardState>((set) => ({
  activeUploadsCount: 0,
  isUploading: false,
  startUpload: () =>
    set((state) => {
      const next = state.activeUploadsCount + 1;
      return { activeUploadsCount: next, isUploading: next > 0 };
    }),
  endUpload: () =>
    set((state) => {
      const next = Math.max(0, state.activeUploadsCount - 1);
      return { activeUploadsCount: next, isUploading: next > 0 };
    }),
  resetUploads: () => set({ activeUploadsCount: 0, isUploading: false }),
}));

export function startGlobalUpload(): void {
  useUploadGuardStore.getState().startUpload();
}

export function endGlobalUpload(): void {
  useUploadGuardStore.getState().endUpload();
}

/**
 * Helper aman untuk membungkus promise upload atau submit final ke Supabase.
 * Menjamin `endUpload()` selalu terpanggil pada blok `finally` meskipun terjadi error.
 */
export async function withUploadGuard<T>(task: () => Promise<T>): Promise<T> {
  startGlobalUpload();
  try {
    return await task();
  } finally {
    endGlobalUpload();
  }
}
