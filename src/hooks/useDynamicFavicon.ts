import { useEffect, useRef } from 'react';

const STATIC_FAVICON_HREF = '/favicon.svg';
const DEFAULT_BASE_TITLE = 'MTCCore LBI';
const ALERT_TITLE_SUFFIX = 'MTCCORE - LBI';
const CANVAS_SIZE = 64;
const BOUNCE_INTERVAL_MS = 600;

/**
 * Pastikan hanya ada SATU elemen <link rel="icon"> otoritatif di <head>
 * dengan menghapus/menimpa seluruh tag <link rel*="icon"> lama (kecuali apple-touch-icon),
 * sehingga Chrome tidak pernah mengunci ikon statis lama.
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
  unreadCount: number,
  isGlowing: boolean
): string | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // 1. Ikon Petir Biru dengan efek bounce & glow biru terang saat fase "nyala"
  ctx.save();
  ctx.translate(CANVAS_SIZE / 2, CANVAS_SIZE / 2);
  ctx.scale(scale, scale);
  ctx.translate(-CANVAS_SIZE / 2, -CANVAS_SIZE / 2);

  // Background kotak membulat (56x56 di tengah 64x64 agar scale 1.08 tidak terpotong)
  if (isGlowing) {
    const aura = ctx.createRadialGradient(32, 32, 6, 32, 32, 30);
    aura.addColorStop(0, '#0ea5e9');
    aura.addColorStop(0.55, '#0369a1');
    aura.addColorStop(1, '#0f172a');
    ctx.fillStyle = aura;
  } else {
    ctx.fillStyle = '#0f172a';
  }

  ctx.beginPath();
  drawRoundedRectPath(ctx, 4, 4, 56, 56, 14);
  ctx.fill();

  if (isGlowing) {
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#38bdf8';
    ctx.stroke();
  }

  // Petir Biru
  const boltGrad = ctx.createLinearGradient(14, 10, 50, 54);
  if (isGlowing) {
    boltGrad.addColorStop(0, '#e0f2fe');
    boltGrad.addColorStop(0.45, '#7dd3fc');
    boltGrad.addColorStop(1, '#38bdf8');
  } else {
    boltGrad.addColorStop(0, '#38bdf8');
    boltGrad.addColorStop(1, '#0284c7');
  }

  ctx.save();
  if (isGlowing) {
    ctx.shadowColor = '#38bdf8';
    ctx.shadowBlur = 10;
  }
  ctx.fillStyle = boltGrad;
  ctx.strokeStyle = isGlowing ? '#ffffff' : '#7dd3fc';
  ctx.lineWidth = isGlowing ? 1.8 : 1.5;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(36, 10);
  ctx.lineTo(16, 35);
  ctx.lineTo(32, 35);
  ctx.lineTo(28, 54);
  ctx.lineTo(48, 29);
  ctx.lineTo(32, 29);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  ctx.restore();

  // 2. Badge lingkaran merah terang (#ef4444) di pojok kanan atas
  if (unreadCount > 0) {
    const label = unreadCount > 99 ? '99+' : String(unreadCount);
    const badgeRadius = label.length >= 3 ? 18 : 16;
    const bx = CANVAS_SIZE - badgeRadius - 1;
    const by = badgeRadius + 1;

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(bx, by, badgeRadius, 0, Math.PI * 2);
    ctx.fill();

    // Border putih kontras agar jelas di tema tab gelap maupun terang Chrome
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    const fontSize = label.length >= 3 ? 16 : label.length === 2 ? 19 : 21;
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${fontSize}px system-ui, -apple-system, sans-serif`;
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
 * - unreadCount === 0: kembali ke /favicon.svg bersih & title normal.
 * - unreadCount > 0 & tab aktif (document.hidden === false):
 *     skala statis 1.0 + badge angka merah + title normal.
 * - unreadCount > 0 & tab background (document.hidden === true):
 *     toggle step (stepRef.current = (stepRef.current + 1) % 2) tiap 600ms (tahan throttle 1Hz Chrome)
 *     bergantian antara BESAR (scale 1.08 + glow biru terang) dan KECIL (scale 0.82)
 *     + badge merah + title "(N) MTCCORE - LBI".
 */
export function useDynamicFavicon(
  unreadCount: number,
  baseTitle: string = DEFAULT_BASE_TITLE
) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stepRef = useRef<number>(0);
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

    const applyCanvasFavicon = (scale: number, isGlowing: boolean) => {
      const dataUrl = renderFaviconDataUrl(canvas, scale, safeCount, isGlowing);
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

      if (document.hidden) {
        document.title = `(${safeCount}) ${ALERT_TITLE_SUFFIX}`;

        // Mulai di fase BESAR + GLOW (step = 1), lalu setiap tick bergantian 1 <-> 0
        // sehingga saat Chrome throttle background tab menjadi 1 detik, ukuran PASTI bergantian kontras.
        stepRef.current = 1;
        applyCanvasFavicon(1.08, true);

        intervalRef.current = window.setInterval(() => {
          if (!document.hidden) {
            stopBounceLoop();
            applyCanvasFavicon(1.0, false);
            document.title = baseTitle;
            return;
          }

          stepRef.current = (stepRef.current + 1) % 2;
          const isExpanded = stepRef.current === 1;
          applyCanvasFavicon(isExpanded ? 1.08 : 0.82, isExpanded);
        }, BOUNCE_INTERVAL_MS);
      } else {
        // Tab sedang dibuka: hentikan bounce, ukuran normal 1.0, badge tetap tampil selama unreadCount > 0
        applyCanvasFavicon(1.0, false);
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

  // Saat unmount (misal logout), pastikan favicon & title kembali ke kondisi bersih
  useEffect(() => {
    return () => {
      if (typeof document !== 'undefined') {
        restoreStaticFavicon(baseTitleRef.current);
      }
    };
  }, []);
}
