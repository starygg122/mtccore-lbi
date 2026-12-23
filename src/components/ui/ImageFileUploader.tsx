import React, { useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { processImageFile } from '../../utils/imageProcessor';
import { withUploadGuard } from '../../stores/useUploadGuardStore';
import { FlaticonIcon } from './FlaticonIcon';
import { TactileButton } from './MotionPrimitives';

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
    <div className="space-y-2.5">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        disabled={disabled || busy}
        onChange={handleFileChange}
        className="hidden"
      />

      <div className="flex flex-wrap items-center gap-2">
        {!disabled && (
          <TactileButton
            variant="obsidian"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            icon={busy ? 'refresh' : 'upload'}
            className="px-3.5 py-2 text-xs"
          >
            {stageLabel === 'compressing'
              ? 'Mengompres & watermark...'
              : stageLabel === 'uploading'
              ? 'Mengunggah...'
              : label}
          </TactileButton>
        )}

        {busy && (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
            <FlaticonIcon name="refresh" spin size="xs" />
            <span>{stageLabel === 'compressing' ? 'Memproses gambar...' : 'Menyimpan ke server...'}</span>
          </span>
        )}

        {!disabled && currentUrl && onClear && (
          <button
            type="button"
            onClick={onClear}
            className="luxury-tactile px-3 py-2 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/30 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-500/20 cursor-pointer flex items-center gap-1"
          >
            <FlaticonIcon name="trash" size="xs" /> Hapus Foto
          </button>
        )}
      </div>

      {errorMsg && (
        <p className="text-[11px] font-medium text-red-700 dark:text-red-300 flex items-center gap-1">
          <FlaticonIcon name="triangle-warning" variant="sr" size="xs" /> {errorMsg}
        </p>
      )}

      {currentUrl ? (
        <img
          src={currentUrl}
          alt="Lampiran gambar"
          className="max-h-52 rounded-xl border border-slate-200 dark:border-slate-700/60 object-contain bg-black"
        />
      ) : (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">Belum ada foto terlampir.</p>
      )}
    </div>
  );
};
