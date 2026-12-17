import { supabase } from '../lib/supabase';

export interface PmPhotoUploadResult {
  bucket: 'cmms-attachments';
  storagePath: string;
  publicUrl: string;
  sizeBytes: number;
  width: number;
  height: number;
}

const MAX_RAW_FILE_BYTES = 25 * 1024 * 1024; // 25 MB safety guard
const MAX_SQUARE_PX = 800; // Max 800x800px
const JPEG_QUALITY = 0.75; // ~0.75 target quality

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b), 'image/jpeg', quality);
  });
}

/**
 * Client-Side 1:1 Auto-Crop & Compression untuk Foto Item Preventive Maintenance (PM).
 * - Memotong tengah (center-crop 1:1 persegi / `object-fit: cover`) tanpa distorsi/gepeng.
 * - Mengecilkan resolusi maksimal 800x800px dengan kualitas JPEG ~0.75.
 * - Membebaskan memori `URL.createObjectURL` & buffer kanvas di blok `finally` (bebas memory leak).
 * - Mengunggah ke Supabase Storage bucket `cmms-attachments`.
 */
export async function processAndUploadPmChecklistPhoto(
  file: File,
  options: {
    machineName: string;
    dateIso: string;
    itemNo: number;
  }
): Promise<PmPhotoUploadResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('File yang dipilih harus berupa gambar (JPG, PNG, WebP, atau HEIC).');
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error('Ukuran file gambar terlalu besar (maksimal 25 MB).');
  }

  const objectUrl = URL.createObjectURL(file);
  let canvas: HTMLCanvasElement | null = null;
  let blob: Blob | null = null;
  let outSize = MAX_SQUARE_PX;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca atau mendekode file foto.'));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || img.width || MAX_SQUARE_PX;
    const natH = img.naturalHeight || img.height || MAX_SQUARE_PX;
    const minSide = Math.max(1, Math.min(natW, natH));
    const sx = Math.floor((natW - minSide) / 2);
    const sy = Math.floor((natH - minSide) / 2);
    outSize = Math.max(1, Math.min(MAX_SQUARE_PX, minSide));

    canvas = document.createElement('canvas');
    canvas.width = outSize;
    canvas.height = outSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Kanvas pemroses gambar tidak tersedia pada browser ini.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outSize, outSize);
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, outSize, outSize);

    blob = await canvasToJpegBlob(canvas, JPEG_QUALITY);
  } finally {
    URL.revokeObjectURL(objectUrl);
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  if (!blob) {
    throw new Error('Gagal mengompres foto ke format JPEG 1:1.');
  }

  const safeDate = String(options.dateIso || 'pm')
    .slice(0, 10)
    .replace(/[^0-9-]/g, '') || 'pm';
  const safeMachine = String(options.machineName || 'mesin')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36) || 'mesin';
  const randSuffix = Math.random().toString(36).slice(2, 7);
  const storagePath = `pm-checklist/${safeDate}/${safeMachine}_item${options.itemNo}_${Date.now()}_${randSuffix}.jpg`;

  const { error: uploadErr } = await supabase.storage
    .from('cmms-attachments')
    .upload(storagePath, blob, {
      contentType: 'image/jpeg',
      upsert: false,
    });

  if (uploadErr) {
    throw new Error(uploadErr.message || 'Gagal mengunggah foto ke Supabase Storage.');
  }

  const { data: urlData } = supabase.storage
    .from('cmms-attachments')
    .getPublicUrl(storagePath);

  return {
    bucket: 'cmms-attachments',
    storagePath,
    publicUrl: urlData.publicUrl,
    sizeBytes: blob.size,
    width: outSize,
    height: outSize,
  };
}
