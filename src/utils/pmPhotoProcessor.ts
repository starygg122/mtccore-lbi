import { supabase } from '../lib/supabase';
import { processImageFile } from './imageProcessor';
import { withUploadGuard } from '../stores/useUploadGuardStore';

export interface PmPhotoUploadResult {
  bucket: 'cmms-attachments';
  storagePath: string;
  publicUrl: string;
  sizeBytes: number;
  width: number;
  height: number;
}

/**
 * Client-Side 1:1 Auto-Crop, Compression & Watermark untuk Foto Item Preventive Maintenance (PM).
 * - Memotong tengah (center-crop 1:1 persegi) tanpa distorsi.
 * - Resize maksimal 800x800px, kompresi ~0.75 (150-300 KB), & watermark `DD/MM/YYYY HH:mm • [Nama User / Shift]`.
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
  return withUploadGuard(async () => {
    const processed = await processImageFile(file, {
      maxDimension: 800,
      quality: 0.75,
      targetMaxBytes: 280 * 1024,
      squareCrop: true,
    });

    const safeDate =
      String(options.dateIso || 'pm')
        .slice(0, 10)
        .replace(/[^0-9-]/g, '') || 'pm';
    const safeMachine =
      String(options.machineName || 'mesin')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 36) || 'mesin';
    const randSuffix = Math.random().toString(36).slice(2, 7);
    const storagePath = `pm-checklist/${safeDate}/${safeMachine}_item${options.itemNo}_${Date.now()}_${randSuffix}.${processed.ext}`;

    const { error: uploadErr } = await supabase.storage
      .from('cmms-attachments')
      .upload(storagePath, processed.blob, {
        contentType: processed.mimeType,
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
      sizeBytes: processed.sizeBytes,
      width: processed.width,
      height: processed.height,
    };
  });
}
