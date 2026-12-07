import { useEffect, useRef } from 'react';

export function useDynamicFavicon(unreadCount: number) {
  const animFrameRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(Date.now());

  useEffect(() => {
    const linkEl =
      (document.querySelector("link[rel*='icon']") as HTMLLinkElement) ||
      document.createElement('link');
    linkEl.type = 'image/png';
    linkEl.rel = 'shortcut icon';
    document.getElementsByTagName('head')[0].appendChild(linkEl);

    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const drawIcon = (scale: number, showBadge: boolean) => {
      ctx.clearRect(0, 0, 64, 64);

      ctx.save();
      // Titik pusat untuk efek bounce (membesar-mengecil)
      ctx.translate(32, 32);
      ctx.scale(scale, scale);
      ctx.translate(-32, -32);

      // Background kotak membulat (Dark Industrial)
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.roundRect(4, 4, 56, 56, 14);
      ctx.fill();

      // Gambar Petir Biru
      const grad = ctx.createLinearGradient(14, 8, 50, 56);
      grad.addColorStop(0, '#38bdf8');
      grad.addColorStop(1, '#0284c7');

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(36, 10);
      ctx.lineTo(16, 36);
      ctx.lineTo(32, 36);
      ctx.lineTo(28, 54);
      ctx.lineTo(48, 28);
      ctx.lineTo(32, 28);
      ctx.closePath();
      ctx.fill();

      ctx.restore();

      // Badge angka notifikasi merah di pojok kanan atas
      if (showBadge && unreadCount > 0) {
        const text = unreadCount > 99 ? '99+' : String(unreadCount);
        const badgeRadius = text.length > 2 ? 17 : 15;
        const bx = 64 - badgeRadius;
        const by = badgeRadius;

        // Lingkaran merah + border gelap agar kontras
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(bx, by, badgeRadius, 0, Math.PI * 2);
        ctx.fill();

        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#0f172a';
        ctx.stroke();

        // Teks angka
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 19px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, bx, by + 1);
      }

      linkEl.href = canvas.toDataURL('image/png');
    };

    const updateFavicon = () => {
      const isTabHidden = document.hidden;

      if (unreadCount > 0 && isTabHidden) {
        // Efek bounce halus (membesar-mengecil dengan gelombang sinus)
        const elapsed = (Date.now() - startTimeRef.current) / 1000;
        const bounceScale = 0.88 + Math.abs(Math.sin(elapsed * 4.5)) * 0.14;
        drawIcon(bounceScale, true);

        // Update judul tab juga agar user makin sadar
        document.title = `(${unreadCount}) MTCCORE - LBI`;
      } else {
        // Tab sedang dibuka atau tidak ada notif: tampilkan statis (dengan badge jika masih unread)
        drawIcon(1, unreadCount > 0);
        document.title = 'MTCCORE - LBI';
      }
    };

    // Jalankan interval ~15 FPS saat tab hidden (hemat CPU karena Chrome throttle tab background ke min 1 detik)
    const intervalId = window.setInterval(updateFavicon, 250);
    updateFavicon();

    const handleVisibilityChange = () => updateFavicon();
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [unreadCount]);
}