import { useEffect, useRef } from 'react';

/**
 * Mengikat state modal/sub-halaman ke tombol Back browser & HP (Android/iOS).
 * Saat state aktif (isOpen = true), menekan Back akan otomatis memanggil onClose().
 */
export function useBackHandler(isOpen, onClose, stateKey = 'modal') {
  const closedByBackRef = useRef(false);
  const pushedRef = useRef(false);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) {
      // Jika ditutup lewat tombol UI (bukan tombol Back browser), bersihkan entry history
      if (pushedRef.current && !closedByBackRef.current) {
        pushedRef.current = false;
        window.history.back();
      }
      closedByBackRef.current = false;
      return;
    }

    // Daftarkan state baru ke riwayat browser saat modal/form terbuka
    window.history.pushState({ cmmsLayer: stateKey, t: Date.now() }, '');
    pushedRef.current = true;
    closedByBackRef.current = false;

    const handlePopState = () => {
      if (pushedRef.current) {
        pushedRef.current = false;
        closedByBackRef.current = true;
        onCloseRef.current();
      }
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
      }
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, stateKey]);
}