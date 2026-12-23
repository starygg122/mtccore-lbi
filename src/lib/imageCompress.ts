import { supabase } from './supabase';
import { processImageFile } from '../utils/imageProcessor';
import { withUploadGuard } from '../stores/useUploadGuardStore';

export interface CompressedUploadResult {
  bucket: 'cmms-attachments';
  storagePath: string;
  publicUrl: string;
  sizeBytes: number;
}

/**
 * Mengompres & memberi watermark pada gambar di sisi browser (maks 1280px, WebP/JPEG ~0.75, 150-300 KB)
 * lalu mengunggah ke Supabase Storage bucket `cmms-attachments`.
 */
export async function compressAndUploadActivityPhoto(
  file: File,
  filePrefix: string
): Promise<CompressedUploadResult> {
  return withUploadGuard(async () => {
    const processed = await processImageFile(file, {
      maxDimension: 1280,
      quality: 0.75,
      targetMaxBytes: 280 * 1024,
    });

    const safePrefix = filePrefix.replace(/[^a-zA-Z0-9_-]/g, '_');
    const storagePath = `activity/${safePrefix}_${Date.now()}.${processed.ext}`;

    const { error: uploadErr } = await supabase.storage
      .from('cmms-attachments')
      .upload(storagePath, processed.blob, { contentType: processed.mimeType });

    if (uploadErr) throw uploadErr;

    const { data: urlData } = supabase.storage
      .from('cmms-attachments')
      .getPublicUrl(storagePath);

    return {
      bucket: 'cmms-attachments',
      storagePath,
      publicUrl: urlData.publicUrl,
      sizeBytes: processed.sizeBytes,
    };
  });
}
