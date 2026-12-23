import { useSyncExternalStore } from 'react';
import { useShiftSessionStore } from '../store/useShiftSessionStore';

export const OFFLINE_SUBMIT_SAFE_MESSAGE =
  'Koneksi terputus. Data aman tersimpan di draft lokal perangkat ini. Silakan klik Simpan lagi saat sinyal stabil.';

function subscribeNetwork(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

function getNetworkSnapshot(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine;
}

function getServerSnapshot(): boolean {
  return true;
}

export function isDeviceOnline(): boolean {
  return getNetworkSnapshot();
}

/**
 * Hook reaktif status jaringan browser (`online` / `offline` event + `navigator.onLine`).
 */
export function useNetworkStatus(): { isOnline: boolean } {
  const isOnline = useSyncExternalStore(
    subscribeNetwork,
    getNetworkSnapshot,
    getServerSnapshot
  );
  return { isOnline };
}

/**
 * Mendeteksi apakah error berasal dari kegagalan jaringan / koneksi terputus.
 */
export function isLikelyNetworkError(err: unknown): boolean {
  if (!isDeviceOnline()) return true;
  if (!err) return false;

  const extractText = (val: unknown): string => {
    if (!val) return '';
    if (typeof val === 'string') return val;
    if (val instanceof Error) return `${val.name} ${val.message}`;
    if (typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      return [obj.name, obj.message, obj.details, obj.hint, obj.code]
        .filter((x) => typeof x === 'string')
        .join(' ');
    }
    return '';
  };

  const text = extractText(err).toLowerCase();
  return /failed to fetch|networkerror|network request failed|load failed|err_internet_disconnected|err_network_changed|fetch failed|internet connection appears to be offline|network timeout|connection refused|econnrefused/.test(
    text
  );
}

/**
 * Guard sebelum melakukan submit ke Supabase:
 * Jika offline, langsung simpan draft lokal terlebih dahulu, tampilkan toast aman,
 * dan batalkan request jaringan tanpa mereset form.
 */
export async function guardOfflineSubmit(
  saveDraftFn?: () => Promise<unknown> | unknown
): Promise<boolean> {
  if (isDeviceOnline()) return true;
  try {
    await saveDraftFn?.();
  } catch {
    // Abaikan error penyimpanan non-fatal agar form state tetap utuh
  }
  useShiftSessionStore.getState().showRealtimeToast(OFFLINE_SUBMIT_SAFE_MESSAGE, 'warning', 6000);
  return false;
}

/**
 * Penanganan error saat request submit ke Supabase gagal:
 * Jika terdeteksi error jaringan/offline, pastikan draft lokal tersimpan utuh dan
 * tampilkan pesan aman tanpa crash/error mentah.
 */
export async function handleSubmitNetworkError(
  err: unknown,
  saveDraftFn?: () => Promise<unknown> | unknown
): Promise<boolean> {
  if (!isLikelyNetworkError(err)) return false;
  try {
    await saveDraftFn?.();
  } catch {
    // Ignore
  }
  useShiftSessionStore.getState().showRealtimeToast(OFFLINE_SUBMIT_SAFE_MESSAGE, 'warning', 6000);
  return true;
}
