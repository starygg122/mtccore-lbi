const CHUNK_RELOAD_STORAGE_KEY = 'mtccore_chunk_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 10_000;

const CHUNK_ERROR_PATTERNS = [
  'failed to fetch dynamically imported module',
  'importing a module script failed',
  'error loading dynamically imported module',
  'unable to preload css',
  'loading chunk',
  'failed to load module script',
];

export function isChunkLoadError(message?: unknown): boolean {
  const text =
    typeof message === 'string'
      ? message
      : message && typeof message === 'object' && 'message' in message
      ? String((message as { message?: unknown }).message || '')
      : '';
  if (!text) return false;
  const lower = text.toLowerCase();
  return CHUNK_ERROR_PATTERNS.some((pattern) => lower.includes(pattern));
}

/**
 * Memicu hard reload halaman maksimal 1x per 10 detik (guard anti infinite loop)
 * agar browser mengambil index.html & hash chunk JS terbaru setelah deploy Vercel.
 */
export function triggerSafeChunkReload(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const now = Date.now();
    const rawLast = window.sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY);
    const last = rawLast ? Number(rawLast) : 0;
    if (Number.isFinite(last) && last > 0 && now - last < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
  } catch {
    // Abaikan jika sessionStorage diblokir mode privasi
  }
  window.location.reload();
  return true;
}
