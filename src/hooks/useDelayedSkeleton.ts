import { useEffect, useState } from 'react';

/**
 * Delay threshold ringan (~150ms) sebelum menampilkan skeleton loading.
 * Aturan wajib:
 * 1. Jika data sudah ada di cache (`hasData === true`), JANGAN pernah tampilkan skeleton (return false).
 * 2. Jika fetch initial load selesai di bawah `delayMs` (default 150ms), skeleton tidak pernah muncul (zero flicker).
 * 3. Hanya return `true` saat initial load benar-benar berlangsung > `delayMs` dan data masih kosong.
 */
export function useDelayedSkeleton(
  isLoading: boolean,
  hasData: boolean,
  delayMs = 150
): boolean {
  const shouldWait = isLoading && !hasData;
  const [prevShouldWait, setPrevShouldWait] = useState<boolean>(shouldWait);
  const [waitSeq, setWaitSeq] = useState<number>(() => (shouldWait ? 1 : 0));
  const [readySeq, setReadySeq] = useState<number>(0);

  if (shouldWait !== prevShouldWait) {
    setPrevShouldWait(shouldWait);
    if (shouldWait) {
      setWaitSeq((s) => s + 1);
    }
  }

  useEffect(() => {
    if (!shouldWait || waitSeq === 0) return;
    const seq = waitSeq;
    const timer = window.setTimeout(() => {
      setReadySeq(seq);
    }, Math.max(0, delayMs));

    return () => {
      window.clearTimeout(timer);
    };
  }, [shouldWait, waitSeq, delayMs]);

  return shouldWait && waitSeq > 0 && readySeq === waitSeq;
}

/**
 * Menyediakan status lengkap untuk halaman berdata besar:
 * - `showSkeleton`: true hanya saat initial load tanpa cache berlangsung > delayMs.
 * - `isPendingInitial`: true saat initial load tanpa cache masih berjalan (0..delayMs atau > delayMs),
 *   berguna untuk mencegah flash pesan "Tidak ada data" (EmptyState) selama jeda 0..150ms.
 */
export function useInitialLoadGuard(
  isLoading: boolean,
  hasData: boolean,
  delayMs = 150
): { showSkeleton: boolean; isPendingInitial: boolean } {
  const isPendingInitial = isLoading && !hasData;
  const showSkeleton = useDelayedSkeleton(isLoading, hasData, delayMs);
  return { showSkeleton, isPendingInitial };
}
