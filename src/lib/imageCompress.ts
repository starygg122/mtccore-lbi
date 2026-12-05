import { supabase } from './supabase';

export interface CompressedUploadResult {
  bucket: 'cmms-attachments';
  storagePath: string;
  publicUrl: string;
  sizeBytes: number;
}

const MAX_TARGET_BYTES = 200 * 1024; // 200KB

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, mimeType, quality));
}

/**
 * Mengompres gambar di sisi browser agar berukuran < 200KB (WebP / fallback JPEG)
 * lalu mengunggah ke Supabase Storage bucket `cmms-attachments`.
 */
export async function compressAndUploadActivityPhoto(
  file: File,
  filePrefix: string
): Promise<CompressedUploadResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('File harus berupa gambar (JPG, PNG, atau WebP).');
  }

  const bitmapUrl = URL.createObjectURL(file);
  let img: HTMLImageElement;
  try {
    img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca file gambar.'));
      el.src = bitmapUrl;
    });
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }

  const maxDims = [1280, 1024, 860, 720];
  const qualities = [0.8, 0.68, 0.55, 0.42];
  let bestBlob: Blob | null = null;
  let usedMime = 'image/webp';

  for (const maxW of maxDims) {
    const scale = img.width > maxW ? maxW / img.width : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Kanvas kompresi tidak tersedia.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    for (const q of qualities) {
      let blob = await canvasToBlob(canvas, 'image/webp', q);
      let mime = 'image/webp';
      if (!blob || blob.type !== 'image/webp') {
        blob = await canvasToBlob(canvas, 'image/jpeg', q);
        mime = 'image/jpeg';
      }
      if (!blob) continue;
      bestBlob = blob;
      usedMime = mime;
      if (blob.size <= MAX_TARGET_BYTES) {
        break;
      }
    }
    if (bestBlob && bestBlob.size <= MAX_TARGET_BYTES) break;
  }

  if (!bestBlob) {
    throw new Error('Gagal mengompres gambar.');
  }

  const ext = usedMime === 'image/webp' ? 'webp' : 'jpg';
  const safePrefix = filePrefix.replace(/[^a-zA-Z0-9_-]/g, '_');
  const storagePath = `activity/${safePrefix}_${Date.now()}.${ext}`;

  const { error: uploadErr } = await supabase.storage
    .from('cmms-attachments')
    .upload(storagePath, bestBlob, { contentType: usedMime });

  if (uploadErr) throw uploadErr;

  const { data: urlData } = supabase.storage
    .from('cmms-attachments')
    .getPublicUrl(storagePath);

  return {
    bucket: 'cmms-attachments',
    storagePath,
    publicUrl: urlData.publicUrl,
    sizeBytes: bestBlob.size,
  };
}
