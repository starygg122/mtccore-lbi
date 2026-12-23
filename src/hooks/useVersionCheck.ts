import { useCallback, useEffect, useRef, useState } from 'react';

declare const __APP_BUILD_VERSION__: string | undefined;
declare const __APP_BUILD_TIMESTAMP__: string | undefined;

interface VersionManifest {
  version?: string;
  builtAt?: string;
}

export interface UseVersionCheckResult {
  updateAvailable: boolean;
  serverVersion: string | null;
  serverBuiltAt: string | null;
  dismissed: boolean;
  dismissUpdate: () => void;
  reloadApp: () => void;
  checkNow: () => Promise<void>;
}

const INITIAL_CHECK_DELAY_MS = 15 * 1000; // Pengecekan awal 15 detik setelah aplikasi dimuat
const POLL_INTERVAL_MS = 4 * 60 * 1000; // 4 menit
const VISIBILITY_THROTTLE_MS = 30 * 1000; // Minimal jeda 30 detik antar pengecekan saat pindah tab

const CURRENT_BUILD_VERSION =
  typeof __APP_BUILD_VERSION__ === 'string' && __APP_BUILD_VERSION__.trim() !== ''
    ? __APP_BUILD_VERSION__.trim()
    : 'dev';

export const CURRENT_APP_BUILD_TIMESTAMP =
  typeof __APP_BUILD_TIMESTAMP__ === 'string' ? __APP_BUILD_TIMESTAMP__ : '';

/**
 * Hook global untuk mendeteksi deploy versi baru MTCCore di Vercel.
 * Mengecek `/version.json?t=${Date.now()}` dengan `cache: 'no-store'` setiap 4 menit
 * serta saat user kembali membuka tab browser (`visibilitychange`).
 */
export function useVersionCheck(): UseVersionCheckResult {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [serverVersion, setServerVersion] = useState<string | null>(null);
  const [serverBuiltAt, setServerBuiltAt] = useState<string | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);

  const lastCheckAtRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);

  const checkNow = useCallback(async () => {
    if (typeof window === 'undefined') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (inFlightRef.current) return;

    inFlightRef.current = true;
    lastCheckAtRef.current = Date.now();
    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
      });
      if (!res.ok) return;

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return;

      const data = (await res.json()) as VersionManifest;
      const remoteVersion = typeof data?.version === 'string' ? data.version.trim() : '';
      if (!remoteVersion) return;

      if (remoteVersion !== CURRENT_BUILD_VERSION) {
        setServerVersion(remoteVersion);
        setServerBuiltAt(typeof data?.builtAt === 'string' ? data.builtAt : null);
        setUpdateAvailable(true);
      }
    } catch {
      // Abaikan error jaringan sementara agar tidak mengganggu pengguna
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const initialTimer = window.setTimeout(() => {
      if (document.visibilityState === 'visible') {
        void checkNow();
      }
    }, INITIAL_CHECK_DELAY_MS);

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkNow();
      }
    }, POLL_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const elapsed = Date.now() - lastCheckAtRef.current;
      if (elapsed >= VISIBILITY_THROTTLE_MS) {
        void checkNow();
      }
    };

    const handleOnline = () => {
      if (document.visibilityState === 'visible') {
        void checkNow();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [checkNow]);

  const dismissUpdate = useCallback(() => {
    setDismissedVersion(serverVersion);
  }, [serverVersion]);

  const dismissed = Boolean(serverVersion && dismissedVersion === serverVersion);

  const reloadApp = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  }, []);

  return {
    updateAvailable,
    serverVersion,
    serverBuiltAt,
    dismissed,
    dismissUpdate,
    reloadApp,
    checkNow,
  };
}
