import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../../lib/supabase';
import {
  formatWibTime,
  formatWibWatermarkStamp,
  getSyncedServerNowMs,
} from '../../hooks/useServerTime';
import { FlaticonIcon } from './FlaticonIcon';
import { TactileButton } from './MotionPrimitives';

export interface LiveCameraResult {
  bucket: string;
  storagePath: string;
  publicUrl: string;
  capturedAtIso: string;
}

interface LiveCameraCaptureProps {
  open: boolean;
  onClose: () => void;
  itemLabel: string;
  operatorName: string;
  bucket?: 'monitoring-photos' | 'cmms-attachments';
  filePrefix?: string;
  warningText?: string;
  squareCrop?: boolean;
  onCaptured: (result: LiveCameraResult) => void;
}

/**
 * Komponen Kamera Langsung Anti-Galeri khusus untuk Monitoring Suhu & Energi (Dark Luxury Obsidian).
 * - Menggunakan `navigator.mediaDevices.getUserMedia` (camera stream langsung).
 * - Membubuhkan watermark real-time WIB (`CMMS LBI • Item • Timestamp WIB • Petugas`) pada `<canvas>`.
 * - Mengunggah JPEG (quality 0.85) ke Supabase Storage `monitoring-photos`.
 */
export const LiveCameraCapture: React.FC<LiveCameraCaptureProps> = ({
  open,
  onClose,
  itemLabel,
  operatorName,
  bucket = 'cmms-attachments',
  filePrefix = 'field',
  warningText,
  squareCrop = false,
  onCaptured,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [clockText, setClockText] = useState(() => formatWibTime(getSyncedServerNowMs(), true));

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      stopStream();
      return;
    }

    let cancelled = false;

    const tick = setInterval(() => {
      setClockText(formatWibTime(getSyncedServerNowMs(), true));
    }, 1000);

    const startCamera = async () => {
      await Promise.resolve();
      if (cancelled) return;
      setErrorMsg(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setErrorMsg('Browser tidak mendukung akses kamera langsung (getUserMedia).');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Izin kamera ditolak';
        setErrorMsg(`Tidak dapat membuka kamera langsung: ${msg}`);
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      clearInterval(tick);
      stopStream();
    };
  }, [open, stopStream]);

  const handleCapture = async () => {
    if (!videoRef.current || uploading) return;
    const video = videoRef.current;

    const canvas = document.createElement('canvas');
    const vw = video.videoWidth || 800;
    const vh = video.videoHeight || 600;

    if (squareCrop) {
      const maxSide = 900;
      const srcSide = Math.min(vw, vh);
      const sx = Math.round((vw - srcSide) / 2);
      const sy = Math.round((vh - srcSide) / 2);
      const targetSide = Math.min(maxSide, srcSide);
      canvas.width = targetSide;
      canvas.height = targetSide;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.drawImage(video, sx, sy, srcSide, srcSide, 0, 0, targetSide, targetSide);

      const barHeight = Math.max(44, Math.round(canvas.height * 0.09));
      ctx.fillStyle = 'rgba(8, 10, 14, 0.88)';
      ctx.fillRect(0, canvas.height - barHeight, canvas.width, barHeight);

      const serverNow = getSyncedServerNowMs();
      const nowStr = formatWibWatermarkStamp(serverNow);
      const fontSize = Math.max(12, Math.round(canvas.width * 0.024));
      ctx.font = `bold ${fontSize}px sans-serif`;
      ctx.fillStyle = '#E8C670';
      ctx.fillText(`CMMS LBI • ${itemLabel}`, 14, canvas.height - barHeight + fontSize + 4);

      ctx.fillStyle = '#F8FAFC';
      ctx.font = `${Math.max(10, fontSize - 2)}px monospace`;
      ctx.fillText(`LIVE CAM: ${nowStr} WIB | Oleh: ${operatorName}`, 14, canvas.height - 10);
    } else {
      const maxWidth = 1024;
      const scale = vw > maxWidth ? maxWidth / vw : 1;
      canvas.width = Math.round(vw * scale);
      canvas.height = Math.round(vh * scale);

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const barHeight = Math.max(46, Math.round(canvas.height * 0.095));
      ctx.fillStyle = 'rgba(8, 10, 14, 0.88)';
      ctx.fillRect(0, canvas.height - barHeight, canvas.width, barHeight);

      const serverNow = getSyncedServerNowMs();
      const nowStr = formatWibWatermarkStamp(serverNow);
      const fontSize = Math.max(13, Math.round(canvas.width * 0.022));
      ctx.font = `bold ${fontSize}px sans-serif`;
      ctx.fillStyle = '#E8C670';
      ctx.fillText(`CMMS LBI • ${itemLabel}`, 14, canvas.height - barHeight + fontSize + 4);

      ctx.fillStyle = '#F8FAFC';
      ctx.font = `${Math.max(11, fontSize - 2)}px monospace`;
      ctx.fillText(`LIVE CAM: ${nowStr} WIB | Oleh: ${operatorName}`, 14, canvas.height - 10);
    }

    setUploading(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.85)
      );
      if (!blob) throw new Error('Gagal memproses tangkapan gambar.');

      const safePrefix = filePrefix.replace(/[^a-zA-Z0-9_-]/g, '_');
      const storagePath = `${safePrefix}_${Date.now()}.jpg`;

      const { error: uploadError } = await supabase.storage
        .from(bucket)
        .upload(storagePath, blob, { contentType: 'image/jpeg' });
      if (uploadError) throw uploadError;

      const { data: urlData } = supabase.storage.from(bucket).getPublicUrl(storagePath);

      stopStream();
      onCaptured({
        bucket,
        storagePath,
        publicUrl: urlData.publicUrl,
        capturedAtIso: new Date().toISOString(),
      });
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal upload foto';
      setErrorMsg(msg);
    } finally {
      setUploading(false);
    }
  };

  if (!open) return null;

  const modal = (
    <div
      className="fixed inset-0 bg-[#f8fafc]/95 dark:bg-[#0f172a]/95 backdrop-blur-md z-[1060] flex flex-col items-center justify-between p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Kamera langsung: ${itemLabel}`}
    >
      <div className="w-full max-w-md flex items-center justify-between text-[#0f172a] dark:text-[#f8fafc] pt-2">
        <div className="min-w-0">
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300 block">
            Kamera langsung (anti-galeri)
          </span>
          <h3 className="font-bold text-base truncate">{itemLabel}</h3>
        </div>
        <button
          type="button"
          onClick={() => {
            stopStream();
            onClose();
          }}
          className="luxury-tactile w-9 h-9 rounded-full bg-slate-200/80 hover:bg-slate-300 dark:bg-white/10 dark:hover:bg-white/20 border border-slate-300 dark:border-white/15 flex items-center justify-center text-[#0f172a] dark:text-[#f8fafc] cursor-pointer shrink-0"
        >
          <FlaticonIcon name="cross" size="md" />
        </button>
      </div>

      {errorMsg ? (
        <div className="w-full max-w-md bg-white dark:bg-[#182234] border border-red-500/40 rounded-2xl p-5 text-center text-[#0f172a] dark:text-[#f8fafc] space-y-3 shadow-[var(--shadow-luxury-popover)]">
          <FlaticonIcon name="shield-exclamation" variant="sr" size="2xl" className="text-red-600 dark:text-red-400 mx-auto" />
          <p className="text-xs text-red-700 dark:text-red-300 leading-relaxed">{errorMsg}</p>
          <TactileButton
            variant="secondary"
            onClick={() => {
              stopStream();
              onClose();
            }}
            className="px-4 py-2 text-xs"
          >
            Tutup Kamera
          </TactileButton>
        </div>
      ) : (
        <div
          className={`relative w-full max-w-md ${
            squareCrop ? 'aspect-square' : 'aspect-[3/4]'
          } bg-black rounded-2xl overflow-hidden border-2 border-amber-400/60 dark:border-[#f59e0b]/40 shadow-[var(--shadow-luxury-gold-glow)]`}
        >
          <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
          <div className="absolute bottom-3 inset-x-3 bg-white/85 dark:bg-[#0b1220]/85 border border-amber-400/60 dark:border-[#f59e0b]/40 px-3 py-1.5 rounded-lg text-[11px] text-[#0f172a] dark:text-[#f8fafc] font-mono flex justify-between gap-2">
            <span className="truncate text-amber-700 dark:text-amber-300">{itemLabel}</span>
            <span className="shrink-0">{clockText} WIB</span>
          </div>
        </div>
      )}

      <div className="w-full max-w-md pb-4 flex flex-col items-center gap-2.5">
        {warningText && (
          <div className="w-full px-3 py-2 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-300 dark:border-red-500/40 text-[11px] text-red-800 dark:text-red-200 flex items-start gap-2 leading-snug">
            <FlaticonIcon
              name="triangle-warning"
              variant="sr"
              size="sm"
              className="text-red-600 dark:text-red-400 shrink-0 mt-0.5"
            />
            <span className="font-semibold">{warningText}</span>
          </div>
        )}
        <button
          type="button"
          disabled={Boolean(errorMsg) || uploading}
          onClick={handleCapture}
          className="luxury-tactile w-16 h-16 rounded-full luxury-btn-gold border-4 border-white dark:border-[#0f172a] ring-2 ring-amber-500/60 flex items-center justify-center cursor-pointer disabled:opacity-40"
        >
          <FlaticonIcon
            name={uploading ? 'refresh' : 'aperture'}
            variant="sr"
            size="2xl"
            spin={uploading}
            className="text-[#0f172a]"
          />
        </button>
        <span className="text-xs text-[#475569] dark:text-slate-400">
          {uploading ? 'Mengunggah foto watermark...' : 'Jepret & stempel waktu otomatis'}
        </span>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modal;
  return createPortal(modal, document.body);
};
