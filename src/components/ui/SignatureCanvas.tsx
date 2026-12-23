import React, { useRef, useState, useEffect, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { withUploadGuard } from '../../stores/useUploadGuardStore';
import { FlaticonIcon } from './FlaticonIcon';
import { TactileButton } from './MotionPrimitives';

export interface SignatureUploadResult {
  bucket: 'cmms-signatures';
  storagePath: string;
  publicUrl: string;
  dataUrl: string;
}

interface SignatureCanvasProps {
  label: string;
  signerName?: string;
  filePrefix?: string;
  uploadToStorage?: boolean;
  initialPreviewUrl?: string | null;
  onSave: (result: SignatureUploadResult) => void;
  onClear?: () => void;
  height?: number;
}

/**
 * Kanvas Tanda Tangan Digital langsung (mouse / touch / stylus via Pointer Events).
 * Mengekspor PNG transparan tinta gelap ke bucket `cmms-signatures` dengan pad kontras tinggi
 * agar tetap tajam saat dicetak pada mode `@media print` White-Paper (FR.PMT.13).
 */
export const SignatureCanvas: React.FC<SignatureCanvasProps> = ({
  label,
  signerName,
  filePrefix = 'ttd',
  uploadToStorage = true,
  initialPreviewUrl,
  onSave,
  onClear,
  height = 150,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [hasInk, setHasInk] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const setupContext = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(280, Math.round(rect.width * dpr));
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2.4 * dpr;
    }
    return ctx;
  }, [height]);

  useEffect(() => {
    setupContext();
  }, [setupContext]);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const ctx = setupContext();
    if (!ctx) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getPoint(e);
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    drawingRef.current = true;
    setHasInk(true);
    setErrorMsg(null);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pt = getPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
  };

  const handleClearCanvas = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasInk(false);
    setErrorMsg(null);
    onClear?.();
  };

  const handleConfirmSave = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !hasInk || saving) return;

    setSaving(true);
    setErrorMsg(null);
    try {
      const dataUrl = canvas.toDataURL('image/png');
      if (!uploadToStorage) {
        onSave({
          bucket: 'cmms-signatures',
          storagePath: '',
          publicUrl: dataUrl,
          dataUrl,
        });
        return;
      }

      const uploaded = await withUploadGuard(async () => {
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('Gagal mengonversi tanda tangan menjadi PNG.');

        const safePrefix = filePrefix.replace(/[^a-zA-Z0-9_-]/g, '_');
        const storagePath = `${safePrefix}_${Date.now()}.png`;
        const { error: uploadErr } = await supabase.storage
          .from('cmms-signatures')
          .upload(storagePath, blob, { contentType: 'image/png' });
        if (uploadErr) throw uploadErr;

        const { data: urlData } = supabase.storage.from('cmms-signatures').getPublicUrl(storagePath);
        return { storagePath, publicUrl: urlData.publicUrl };
      });

      onSave({
        bucket: 'cmms-signatures',
        storagePath: uploaded.storagePath,
        publicUrl: uploaded.publicUrl,
        dataUrl,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan tanda tangan.';
      setErrorMsg(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-2.5 shadow-[var(--shadow-luxury-card)]">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">{label}</p>
          {signerName && (
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              Penanda tangan: {signerName}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={handleClearCanvas}
          className="luxury-tactile px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-200 dark:hover:bg-white/[0.08] text-[11px] font-medium text-[#475569] dark:text-slate-300 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer flex items-center gap-1"
        >
          <FlaticonIcon name="broom" size="xs" /> Bersihkan
        </button>
      </div>

      {initialPreviewUrl && !hasInk ? (
        <div className="relative rounded-xl border border-emerald-500/35 bg-[#F4F4F5] p-2 flex items-center justify-center">
          <img
            src={initialPreviewUrl}
            alt={`TTD ${label}`}
            className="max-h-28 object-contain"
          />
          <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 dark:bg-emerald-950/90 text-emerald-800 dark:text-emerald-300 border border-emerald-400/60 dark:border-emerald-500/40">
            TTD Tersimpan
          </span>
        </div>
      ) : (
        <div className="relative rounded-xl border-2 border-dashed border-amber-400/60 dark:border-[#f59e0b]/40 bg-[#F4F4F5] overflow-hidden touch-none">
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={{ height: `${height}px` }}
            className="w-full block cursor-crosshair"
          />
          {!hasInk && (
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-slate-500 font-medium">
              Goreskan tanda tangan di area ini
            </span>
          )}
        </div>
      )}

      {errorMsg && (
        <p className="text-[11px] font-medium text-red-700 dark:text-red-300 flex items-center gap-1">
          <FlaticonIcon name="triangle-warning" variant="sr" size="xs" /> {errorMsg}
        </p>
      )}

      <div className="flex justify-end">
        <TactileButton
          variant="gold"
          disabled={!hasInk || saving}
          onClick={handleConfirmSave}
          icon={saving ? 'refresh' : 'check'}
          iconVariant="sr"
          iconSize="xs"
          className="px-3.5 py-1.5 text-xs"
        >
          {saving ? 'Menyimpan TTD...' : 'Simpan Tanda Tangan'}
        </TactileButton>
      </div>
    </div>
  );
};
