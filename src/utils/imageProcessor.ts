import { getSyncedServerNowMs } from '../hooks/useServerTime';
import { shiftCodeToNumber, useShiftSessionStore } from '../store/useShiftSessionStore';
import { useTabStore } from '../stores/useTabStore';

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DEFAULT_MAX_RAW_BYTES = 25 * 1024 * 1024; // 25 MB safety guard
const DEFAULT_MAX_DIMENSION = 1280;
const DEFAULT_QUALITY = 0.75;
const DEFAULT_TARGET_MAX_BYTES = 290 * 1024; // Kisaran 150-300 KB

export interface ImageProcessOptions {
  /** Dimensi maksimum sisi terpanjang (default: 1280px) */
  maxDimension?: number;
  /** Kualitas awal WebP/JPEG (default: 0.75) */
  quality?: number;
  /** Batas maksimum ukuran hasil kompresi dalam bytes (default: ~290 KB) */
  targetMaxBytes?: number;
  /** Mode crop persegi 1:1 (khusus foto item PM) */
  squareCrop?: boolean;
  /** Override nama user untuk watermark */
  userName?: string;
  /** Override label shift untuk watermark */
  shiftLabel?: string;
  /** Tambahan konteks di baris badge kiri bawah (opsional, mis. nama titik Suhu) */
  contextBadgeText?: string;
  /** Timestamp UTC ms (default: jam server WIB tersinkron) */
  timestampMs?: number;
  /** Nonaktifkan watermark bila diperlukan kasus khusus */
  skipWatermark?: boolean;
}

export interface ProcessedImageResult {
  blob: Blob;
  mimeType: 'image/webp' | 'image/jpeg';
  ext: 'webp' | 'jpg';
  sizeBytes: number;
  width: number;
  height: number;
  watermarkText: string;
}

function formatWibShortWatermark(utcMs: number): string {
  const wib = new Date(utcMs + WIB_OFFSET_MS);
  const dd = String(wib.getUTCDate()).padStart(2, '0');
  const mm = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = wib.getUTCFullYear();
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  const min = String(wib.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

export function resolveWatermarkIdentity(
  explicitUserName?: string,
  explicitShiftLabel?: string
): { userName: string; shiftLabel: string } {
  const tabUser = useTabStore.getState().currentUser;
  const shiftCode = useShiftSessionStore.getState().activeShiftCode;

  const userName = (
    explicitUserName ||
    tabUser?.full_name ||
    tabUser?.username ||
    'Petugas MTC'
  ).trim();

  const shiftLabel = (
    explicitShiftLabel ||
    (shiftCode ? `Shift ${shiftCodeToNumber(shiftCode)}` : '')
  ).trim();

  return { userName, shiftLabel };
}

export function buildWatermarkText(options?: ImageProcessOptions): string {
  const tsMs = options?.timestampMs ?? getSyncedServerNowMs();
  const stamp = formatWibShortWatermark(tsMs);
  const { userName, shiftLabel } = resolveWatermarkIdentity(
    options?.userName,
    options?.shiftLabel
  );
  const identity = shiftLabel ? `${userName} / ${shiftLabel}` : userName;
  return `${stamp} • ${identity}`;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function stampCornerWatermark(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  watermarkText: string,
  contextBadgeText?: string
): void {
  const margin = Math.max(8, Math.round(Math.min(width, height) * 0.018));
  const fontSize = Math.max(10, Math.min(18, Math.round(width * 0.02)));
  const padX = Math.max(8, Math.round(fontSize * 0.7));
  const padY = Math.max(4, Math.round(fontSize * 0.36));

  ctx.save();
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textBaseline = 'middle';

  const textMetrics = ctx.measureText(watermarkText);
  const maxBoxWidth = Math.max(80, width - margin * 2);
  const rawBoxW = Math.ceil(textMetrics.width) + padX * 2;
  const boxW = Math.min(maxBoxWidth, rawBoxW);
  const boxH = fontSize + padY * 2;
  const boxX = Math.max(margin, width - margin - boxW);
  const boxY = Math.max(margin, height - margin - boxH);

  ctx.fillStyle = 'rgba(0, 0, 0, 0.56)';
  drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, 6);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 2;
  ctx.fillText(watermarkText, boxX + padX, boxY + boxH / 2 + 0.5, maxBoxWidth - padX * 2);

  if (contextBadgeText && contextBadgeText.trim()) {
    const cleanBadge = contextBadgeText.trim();
    const badgeFontSize = Math.max(10, fontSize - 1);
    ctx.font = `600 ${badgeFontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    const badgeMetrics = ctx.measureText(cleanBadge);
    const maxBadgeW = Math.max(60, boxX - margin * 2);
    if (maxBadgeW >= 72) {
      const bW = Math.min(maxBadgeW, Math.ceil(badgeMetrics.width) + padX * 2);
      const bH = badgeFontSize + padY * 2;
      const bX = margin;
      const bY = Math.max(margin, height - margin - bH);
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.56)';
      drawRoundedRectPath(ctx, bX, bY, bW, bH, 6);
      ctx.fill();

      ctx.fillStyle = '#FCD34D';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 2;
      ctx.fillText(cleanBadge, bX + padX, bY + bH / 2 + 0.5, maxBadgeW - padX * 2);
    }
  }

  ctx.restore();
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/jpeg',
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, mimeType, quality));
}

async function encodeWithinTargetSize(
  drawFn: (canvas: HTMLCanvasElement, targetW: number, targetH: number) => void,
  initialW: number,
  initialH: number,
  baseQuality: number,
  targetMaxBytes: number
): Promise<{
  blob: Blob;
  mimeType: 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
}> {
  const dimScales = [1, 0.85, 0.72];
  const qualitySteps = [
    baseQuality,
    Math.max(0.4, baseQuality - 0.12),
    Math.max(0.35, baseQuality - 0.24),
    0.38,
  ];

  let bestBlob: Blob | null = null;
  let bestMime: 'image/webp' | 'image/jpeg' = 'image/webp';
  let bestW = initialW;
  let bestH = initialH;

  for (const scale of dimScales) {
    const w = Math.max(1, Math.round(initialW * scale));
    const h = Math.max(1, Math.round(initialH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;

    try {
      drawFn(canvas, w, h);

      for (const q of qualitySteps) {
        let blob = await canvasToBlob(canvas, 'image/webp', q);
        let mime: 'image/webp' | 'image/jpeg' = 'image/webp';
        if (!blob || blob.type !== 'image/webp') {
          blob = await canvasToBlob(canvas, 'image/jpeg', q);
          mime = 'image/jpeg';
        }
        if (!blob) continue;

        if (!bestBlob || blob.size < bestBlob.size) {
          bestBlob = blob;
          bestMime = mime;
          bestW = w;
          bestH = h;
        }

        if (blob.size <= targetMaxBytes) {
          return { blob, mimeType: mime, width: w, height: h };
        }
      }
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  if (!bestBlob) {
    throw new Error('Gagal mengompres gambar di browser.');
  }

  return { blob: bestBlob, mimeType: bestMime, width: bestW, height: bestH };
}

/**
 * Utility Global Pemroses Foto Client-Side (HTML5 Canvas):
 * - Resize otomatis maks 1280px (atau squareCrop 1:1) dengan rasio terjaga.
 * - Kompresi WebP (fallback JPEG) kualitas ~0.75 hingga kisaran 150-300 KB.
 * - Watermark kecil semi-transparan di pojok kanan bawah: `DD/MM/YYYY HH:mm • [Nama User / Shift]`.
 */
export async function processImageFile(
  file: File,
  options?: ImageProcessOptions
): Promise<ProcessedImageResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('File harus berupa gambar (JPG, PNG, atau WebP).');
  }
  if (file.size > DEFAULT_MAX_RAW_BYTES) {
    throw new Error('Ukuran file gambar terlalu besar (maksimal 25 MB).');
  }

  const maxDim = options?.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const baseQuality = options?.quality ?? DEFAULT_QUALITY;
  const targetMaxBytes = options?.targetMaxBytes ?? DEFAULT_TARGET_MAX_BYTES;
  const squareCrop = Boolean(options?.squareCrop);
  const watermarkText = options?.skipWatermark ? '' : buildWatermarkText(options);

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca file gambar.'));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || img.width || maxDim;
    const natH = img.naturalHeight || img.height || maxDim;

    let initialW = natW;
    let initialH = natH;
    let sx = 0;
    let sy = 0;
    let sw = natW;
    let sh = natH;

    if (squareCrop) {
      const minSide = Math.max(1, Math.min(natW, natH));
      sx = Math.floor((natW - minSide) / 2);
      sy = Math.floor((natH - minSide) / 2);
      sw = minSide;
      sh = minSide;
      const outSide = Math.max(1, Math.min(maxDim, minSide));
      initialW = outSide;
      initialH = outSide;
    } else if (Math.max(natW, natH) > maxDim) {
      const ratio = maxDim / Math.max(natW, natH);
      initialW = Math.max(1, Math.round(natW * ratio));
      initialH = Math.max(1, Math.round(natH * ratio));
    }

    const encoded = await encodeWithinTargetSize(
      (canvas, w, h) => {
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Kanvas pemroses gambar tidak tersedia.');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
        if (watermarkText) {
          stampCornerWatermark(ctx, w, h, watermarkText, options?.contextBadgeText);
        }
      },
      initialW,
      initialH,
      baseQuality,
      targetMaxBytes
    );

    return {
      blob: encoded.blob,
      mimeType: encoded.mimeType,
      ext: encoded.mimeType === 'image/webp' ? 'webp' : 'jpg',
      sizeBytes: encoded.blob.size,
      width: encoded.width,
      height: encoded.height,
      watermarkText,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Memproses HTMLCanvasElement (misalnya hasil tangkapan LiveCameraCapture)
 * dengan resize maks 1280px, kompresi ~0.75 (150-300 KB), dan watermark pojok kanan bawah.
 */
export async function processCanvasImage(
  sourceCanvas: HTMLCanvasElement,
  options?: ImageProcessOptions
): Promise<ProcessedImageResult> {
  const maxDim = options?.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const baseQuality = options?.quality ?? DEFAULT_QUALITY;
  const targetMaxBytes = options?.targetMaxBytes ?? DEFAULT_TARGET_MAX_BYTES;
  const watermarkText = options?.skipWatermark ? '' : buildWatermarkText(options);

  const srcW = sourceCanvas.width || maxDim;
  const srcH = sourceCanvas.height || maxDim;
  let initialW = srcW;
  let initialH = srcH;
  if (Math.max(srcW, srcH) > maxDim) {
    const ratio = maxDim / Math.max(srcW, srcH);
    initialW = Math.max(1, Math.round(srcW * ratio));
    initialH = Math.max(1, Math.round(srcH * ratio));
  }

  const encoded = await encodeWithinTargetSize(
    (canvas, w, h) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Kanvas pemroses gambar tidak tersedia.');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(sourceCanvas, 0, 0, srcW, srcH, 0, 0, w, h);
      if (watermarkText) {
        stampCornerWatermark(ctx, w, h, watermarkText, options?.contextBadgeText);
      }
    },
    initialW,
    initialH,
    baseQuality,
    targetMaxBytes
  );

  return {
    blob: encoded.blob,
    mimeType: encoded.mimeType,
    ext: encoded.mimeType === 'image/webp' ? 'webp' : 'jpg',
    sizeBytes: encoded.blob.size,
    width: encoded.width,
    height: encoded.height,
    watermarkText,
  };
}
