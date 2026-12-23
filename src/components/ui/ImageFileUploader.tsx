import React, { useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { processImageFile } from '../../utils/imageProcessor';
import { withUploadGuard } from '../../stores/useUploadGuardStore';
import { FlaticonIcon } from './FlaticonIcon';
import { PhotoSlotCard } from './PhotoSlotCard';

export interface ImageUploadResult {
  bucket: 'cmms-attachments';
  storagePath: string;
  publicUrl: string;
}

interface ImageFileUploaderProps {
  label?: string;
  filePrefix?: string;
  currentUrl?: string;
  disabled?: boolean;
  compact?: boolean;
  required?: boolean;
  onUploaded: (result: ImageUploadResult) => void;
  onClear?: () => void;
}

/**
 * Pengunggah Foto/Gambar Umum (Mendukung Galeri & File Perangkat) ke Supabase Storage `cmms-attachments`.
 * Otomatis resize (maks 1280px), kompresi WebP/JPEG (~0.75, 150-300 KB), & watermark pojok kanan bawah.
 * Catatan aturan bisnis: Kamera langsung anti-galeri (`LiveCameraCapture`) hanya digunakan di Monitoring Suhu & Energi.
 */
export const ImageFileUploader: React.FC<ImageFileUploaderProps> = ({
  label = 'Unggah Foto (Galeri / File)',
  filePrefix = 'attachment',
  currentUrl,
  disabled = false,
  compact = true,
  required = false,
  onUploaded,
  onClear,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [stageLabel, setStageLabel] = useState<'idle' | 'compressing' | 'uploading'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const busy = stageLabel !== 'idle';

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || busy) return;

    if (!file.type.startsWith('image/')) {
      setErrorMsg('File harus berupa gambar (JPG, PNG, atau WebP).');
      return;
    }

    setStageLabel('compressing');
    setErrorMsg(null);
    try {
      const result = await withUploadGuard(async () => {
        const processed = await processImageFile(file, {
          maxDimension: 1280,
          quality: 0.75,
          targetMaxBytes: 280 * 1024,
        });

        setStageLabel('uploading');
        const safePrefix = filePrefix.replace(/[^a-zA-Z0-9_-]/g, '_');
        const storagePath = `${safePrefix}_${Date.now()}.${processed.ext}`;

        const { error: uploadErr } = await supabase.storage
          .from('cmms-attachments')
          .upload(storagePath, processed.blob, { contentType: processed.mimeType });
        if (uploadErr) throw uploadErr;

        const { data: urlData } = supabase.storage
          .from('cmms-attachments')
          .getPublicUrl(storagePath);

        return {
          bucket: 'cmms-attachments' as const,
          storagePath,
          publicUrl: urlData.publicUrl,
        };
      });

      onUploaded(result);
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : 'Gagal mengunggah gambar.';
      const isOffline =
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        /failed to fetch|network|load failed/i.test(rawMsg);
      setErrorMsg(
        isOffline
          ? 'Koneksi terputus. Gagal mengunggah foto, isian form lain tetap aman di draft lokal.'
          : rawMsg
      );
    } finally {
      setStageLabel('idle');
    }
  };

  return (
    <div className="space-y-1.5">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        disabled={disabled || busy}
        onChange={handleFileChange}
        className="hidden"
      />

      <PhotoSlotCard
        slotLabel={label}
        imageUrl={currentUrl || null}
        busy={busy}
        busyText={stageLabel === 'compressing' ? 'Mengompres...' : 'Mengunggah...'}
        disabled={disabled}
        required={required}
        sizeClass={compact ? 'h-[112px] sm:h-[124px]' : 'h-[144px] sm:h-[164px]'}
        onUploadClick={() => inputRef.current?.click()}
        onRemove={onClear}
      />

      {errorMsg && (
        <p className="text-[11px] font-medium text-red-700 dark:text-red-300 flex items-center gap-1">
          <FlaticonIcon name="triangle-warning" variant="sr" size="xs" /> {errorMsg}
        </p>
      )}
    </div>
  );
};
