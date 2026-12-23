import { useEffect } from 'react';
import { useUploadGuardStore } from '../stores/useUploadGuardStore';

function handleGlobalBeforeUnload(e: BeforeUnloadEvent): string {
  if (useUploadGuardStore.getState().activeUploadsCount <= 0) {
    return '';
  }
  e.preventDefault();
  e.returnValue = '';
  return '';
}

/**
 * Memasang event listener `beforeunload` secara global dan sinkron (`0ms` gap)
 * HANYA ketika `activeUploadsCount > 0`. Begitu seluruh upload/submit selesai
 * (`activeUploadsCount === 0`), listener langsung dilepas agar navigasi & reload
 * kembali normal tanpa gangguan.
 */
export function useUploadBeforeUnloadGuard(): void {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let attached = false;

    const syncListener = (count: number) => {
      if (count > 0 && !attached) {
        window.addEventListener('beforeunload', handleGlobalBeforeUnload);
        attached = true;
      } else if (count <= 0 && attached) {
        window.removeEventListener('beforeunload', handleGlobalBeforeUnload);
        attached = false;
      }
    };

    syncListener(useUploadGuardStore.getState().activeUploadsCount);

    const unsubscribe = useUploadGuardStore.subscribe((state) => {
      syncListener(state.activeUploadsCount);
    });

    return () => {
      unsubscribe();
      if (attached) {
        window.removeEventListener('beforeunload', handleGlobalBeforeUnload);
        attached = false;
      }
    };
  }, []);
}
