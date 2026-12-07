import { useEffect, useRef } from 'react';

const STATIC_FAVICON_HREF = '/favicon.svg';
const DEFAULT_BASE_TITLE = 'MTCCore LBI';
const ALERT_TITLE_SUFFIX = 'MTCCORE - LBI';
const CANVAS_SIZE = 64;

/**
 * Pastikan hanya ada satu elemen <link rel="icon"> otoritatif di <head>
 * agar Chrome tidak memprioritaskan tag <link rel="icon"> / <link rel="shortcut icon"> lama.
 */
function getCanonicalFaviconLink(): HTMLLinkElement {
  const existingLinks = Array.from(
    document.querySelectorAll<HTMLLinkElement>("link[rel*='icon']:not([rel*='apple-touch-icon'])")
  );

  let primaryLink = existingLinks[0];
  if (!primaryLink) {
    primaryLink = document.createElement('link');
    document.head.appendChild(primaryLink);
  }

  // Hapus duplikat agar tidak ada tag lama yang menimpa data URL dari canvas
  for (let i = 1; i < existingLinks.length; i += 1) {
    existingLinks[i].remove();
  }

  primaryLink.rel = 'icon';
  return primaryLink;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  const radius = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function renderFaviconDataUrl(
  canvas: HTMLCanvasElement,
  scale: number,
  unreadCount: number
): string | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // 1. Ikon Petir Biru (identik dengan public/favicon.svg)
  ctx.save();
  ctx.translate(CANVAS_SIZE / 2, CANVAS_SIZE / 2);
  ctx.scale(scale, scale);
  ctx.translate(-CANVAS_SIZE / 2, -CANVAS_SIZE / 2);

  // Background kotak membulat (Dark Slate #0f172a)
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  drawRoundedRectPath(ctx, 2, 2, 60, 60, 15);
  ctx.fill();

  // Petir Biru bergradien + stroke tajam (#7dd3fc)
  const grad = ctx.createLinearGradient(14, 8, 50, 56);
  grad.addColorStop(0, '#38bdf8');
  grad.addColorStop(1, '#0284c7');

  ctx.fillStyle = grad;
  ctx.strokeStyle = '#7dd3fc';
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(36, 8);
  ctx.lineTo(14, 36);
  ctx.lineTo(32, 36);
  ctx.lineTo(28, 56);
  ctx.lineTo(50, 28);
  ctx.lineTo(32, 28);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.restore();

  // 2. Badge lingkaran merah dengan angka notifikasi di pojok kanan atas
  if (unreadCount > 0) {
    const label = unreadCount > 99 ? '99+' : String(unreadCount);
    const badgeRadius = label.length >= 3 ? 18 : 16;
    const bx = CANVAS_SIZE - badgeRadius - 1;
    const by = badgeRadius + 1;

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(bx, by, badgeRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();

    const fontSize = label.length >= 3 ? 16 : label.length === 2 ? 19 : 21;
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx, by + 1);
  }

  return canvas.toDataURL('image/png');
}

function restoreStaticFavicon(baseTitle: string) {
  const linkEl = getCanonicalFaviconLink();
  linkEl.type = 'image/svg+xml';
  linkEl.href = STATIC_FAVICON_HREF;
  document.title = baseTitle;
}

/**
 * Dynamic Favicon & Tab Title Notification Hook:
 * - unreadCount === 0: kembalikan ke /favicon.svg bersih & title normal.
 * - unreadCount > 0 & tab aktif (visible): tampilkan badge angka merah statis (skala 1.0) & title normal.
 * - unreadCount > 0 & tab background (hidden): animasi bounce kontras (besar <-> kecil tiap tick,
 *   tahan throttle 1Hz Chrome background tab) + badge merah + title "(N) MTCCORE - LBI".
 */
export function useDynamicFavicon(
  unreadCount: number,
  baseTitle: string = DEFAULT_BASE_TITLE
) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bounceExpandedRef = useRef<boolean>(true);
  const intervalRef = useRef<number | null>(null);
  const baseTitleRef = useRef<string>(baseTitle);

  useEffect(() => {
    baseTitleRef.current = baseTitle;
    if (typeof document === 'undefined') return;

    const safeCount = Math.max(0, Math.floor(Number.isFinite(unreadCount) ? unreadCount : 0));

    if (!canvasRef.current) {
      const canvas = document.createElement('canvas');
      canvas.width = CANVAS_SIZE;
      canvas.height = CANVAS_SIZE;
      canvasRef.current = canvas;
    }

    const canvas = canvasRef.current;

    const stopBounceLoop = () => {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };

    const applyCanvasFavicon = (scale: number) => {
      const dataUrl = renderFaviconDataUrl(canvas, scale, safeCount);
      if (!dataUrl) return;
      const linkEl = getCanonicalFaviconLink();
      linkEl.type = 'image/png';
      linkEl.href = dataUrl;
    };

    const syncState = () => {
      stopBounceLoop();

      if (safeCount === 0) {
        restoreStaticFavicon(baseTitle);
        return;
      }

      const isHidden = document.hidden;
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (isHidden) {
        document.title = `(${safeCount}) ${ALERT_TITLE_SUFFIX}`;

        if (prefersReducedMotion) {
          applyCanvasFavicon(1.0);
          return;
        }

        // Mulai fase awal langsung, lalu setiap tick (termasuk saat di-throttle Chrome ke 1 detik)
        // selalu bergantian fase kontras: 1.0 (besar) <-> 0.78 (kecil)
        bounceExpandedRef.current = true;
        applyCanvasFavicon(1.0);

        intervalRef.current = window.setInterval(() => {
          if (!document.hidden) {
            stopBounceLoop();
            applyCanvasFavicon(1.0);
            document.title = baseTitle;
            return;
          }
          bounceExpandedRef.current = !bounceExpandedRef.current;
          const nextScale = bounceExpandedRef.current ? 1.0 : 0.78;
          applyCanvasFavicon(nextScale);
        }, 900);
      } else {
        // Tab aktif: hentikan bounce, tampilkan ikon statis 1.0 dengan badge angka merah
        applyCanvasFavicon(1.0);
        document.title = baseTitle;
      }
    };

    syncState();

    const handleVisibilityChange = () => {
      syncState();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      stopBounceLoop();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [unreadCount, baseTitle]);

  // Saat unmount (misal logout), pastikan favicon & judul kembali bersih
  useEffect(() => {
    return () => {
      if (typeof document !== 'undefined') {
        restoreStaticFavicon(baseTitleRef.current);
      }
    };
  }, []);
}
