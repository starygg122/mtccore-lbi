import React, { useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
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
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || uploading) return;

    if (!file.type.startsWith('image/')) {
      setErrorMsg('File harus berupa gambar (JPG, PNG, atau WebP).');
      return;
    }

    setUploading(true);
    setErrorMsg(null);
    try {
      const bitmapUrl = URL.createObjectURL(file);
      let canvas: HTMLCanvasElement;
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Gagal membaca file gambar.'));
          el.src = bitmapUrl;
        });

        const maxWidth = 1280;
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Kanvas kompresi gambar tidak tersedia.');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      } finally {
        URL.revokeObjectURL(bitmapUrl);
      }

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.85)
      );
      if (!blob) throw new Error('Gagal mengonversi gambar ke JPEG.');

      const safePrefix = filePrefix.replace(/[^a-zA-Z0-9_-]/g, '_');
      const storagePath = `${safePrefix}_${Date.now()}.jpg`;

      const { error: uploadErr } = await supabase.storage
        .from('cmms-attachments')
        .upload(storagePath, blob, { contentType: 'image/jpeg' });
      if (uploadErr) throw uploadErr;

      const { data: urlData } = supabase.storage
        .from('cmms-attachments')
        .getPublicUrl(storagePath);

      onUploaded({
        bucket: 'cmms-attachments',
        storagePath,
        publicUrl: urlData.publicUrl,
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengunggah gambar.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-2.5">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        disabled={disabled || uploading}
        onChange={handleFileChange}
        className="hidden"
      />

      <div className="flex flex-wrap items-center gap-2">
        {!disabled && (
          <TactileButton
            variant="obsidian"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            icon="upload"
            className="px-3.5 py-2 text-xs"
          >
            {uploading ? 'Mengunggah...' : label}
          </TactileButton>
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
