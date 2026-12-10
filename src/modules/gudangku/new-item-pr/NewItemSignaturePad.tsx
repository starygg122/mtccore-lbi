import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { supabase } from '../../../lib/supabase';
import { FlaticonIcon } from '../../../components/ui/FlaticonIcon';

export interface UploadedSignatureAsset {
  storagePath: string;
  publicUrl: string;
}

export interface NewItemSignaturePadHandle {
  hasSignature: () => boolean;
  isModified: () => boolean;
  captureAndUpload: (filePrefix: string) => Promise<UploadedSignatureAsset | null>;
  clear: () => void;
}

interface NewItemSignaturePadProps {
  label: string;
  signerName?: string;
  required?: boolean;
  /**
   * STRICT RBAC: Hanya boleh `true` untuk Admin / Super Admin.
   * Untuk Teknisi wajib `false` (tidak ada input/tombol unggah file di DOM).
   */
  allowImageUpload?: boolean;
  initialPreviewUrl?: string | null;
  initialStoragePath?: string | null;
  height?: number;
  disabled?: boolean;
  onStateChange?: (hasSignature: boolean) => void;
}

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export const NewItemSignaturePad = forwardRef<NewItemSignaturePadHandle, NewItemSignaturePadProps>(
  (
    {
      label,
      signerName,
      required = false,
      allowImageUpload = false,
      initialPreviewUrl = '',
      initialStoragePath = '',
      height = 132,
      disabled = false,
      onStateChange,
    },
    ref
  ) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const drawingRef = useRef(false);

    const [hasInk, setHasInk] = useState(false);
    const [uploadedFile, setUploadedFile] = useState<File | null>(null);
    const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState<string>('');
    const [savedPreviewUrl, setSavedPreviewUrl] = useState<string>(initialPreviewUrl || '');
    const [savedStoragePath, setSavedStoragePath] = useState<string>(initialStoragePath || '');
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    useEffect(() => {
      setSavedPreviewUrl(initialPreviewUrl || '');
      setSavedStoragePath(initialStoragePath || '');
    }, [initialPreviewUrl, initialStoragePath]);

    useEffect(() => {
      return () => {
        if (uploadedPreviewUrl) {
          URL.revokeObjectURL(uploadedPreviewUrl);
        }
      };
    }, [uploadedPreviewUrl]);

    const hasAnySignature = Boolean(hasInk || uploadedFile || savedPreviewUrl);

    useEffect(() => {
      onStateChange?.(hasAnySignature);
    }, [hasAnySignature, onStateChange]);

    const setupContext = useCallback(() => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(260, Math.round(rect.width * dpr));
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
      if (!savedPreviewUrl && !uploadedPreviewUrl) {
        setupContext();
      }
    }, [setupContext, savedPreviewUrl, uploadedPreviewUrl]);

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
      if (disabled) return;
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
      if (!drawingRef.current || disabled) return;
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

    const handleClear = useCallback(() => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      if (uploadedPreviewUrl) {
        URL.revokeObjectURL(uploadedPreviewUrl);
      }
      setHasInk(false);
      setUploadedFile(null);
      setUploadedPreviewUrl('');
      setSavedPreviewUrl('');
      setSavedStoragePath('');
      setErrorMsg(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }, [uploadedPreviewUrl]);

    const handleAdminFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!allowImageUpload || disabled) return;
      const file = e.target.files?.[0];
      if (!file) return;

      if (!ALLOWED_MIME_TYPES.has(file.type)) {
        setErrorMsg('Format TTD harus PNG, JPG, atau WebP.');
        e.target.value = '';
        return;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        setErrorMsg('Ukuran gambar TTD maksimal 2 MB.');
        e.target.value = '';
        return;
      }

      if (uploadedPreviewUrl) {
        URL.revokeObjectURL(uploadedPreviewUrl);
      }
      const nextPreview = URL.createObjectURL(file);
      setUploadedFile(file);
      setUploadedPreviewUrl(nextPreview);
      setHasInk(false);
      setSavedPreviewUrl('');
      setSavedStoragePath('');
      setErrorMsg(null);
    };

    useImperativeHandle(
      ref,
      () => ({
        hasSignature: () => Boolean(hasInk || uploadedFile || savedPreviewUrl),
        isModified: () => Boolean(hasInk || uploadedFile),
        clear: handleClear,
        captureAndUpload: async (filePrefix: string): Promise<UploadedSignatureAsset | null> => {
          setErrorMsg(null);
          const safePrefix = filePrefix.replace(/[^a-zA-Z0-9_-]/g, '_');

          // 1. Admin uploaded image file
          if (allowImageUpload && uploadedFile) {
            const ext =
              uploadedFile.type === 'image/jpeg'
                ? 'jpg'
                : uploadedFile.type === 'image/webp'
                  ? 'webp'
                  : 'png';
            const storagePath = `new_item_pr/${safePrefix}_${Date.now()}.${ext}`;
            const { error } = await supabase.storage
              .from('cmms-signatures')
              .upload(storagePath, uploadedFile, { contentType: uploadedFile.type });
            if (error) {
              setErrorMsg(error.message);
              throw error;
            }
            const { data: urlData } = supabase.storage
              .from('cmms-signatures')
              .getPublicUrl(storagePath);
            return { storagePath, publicUrl: urlData.publicUrl };
          }

          // 2. Live canvas stroke
          if (hasInk && canvasRef.current) {
            const blob = await new Promise<Blob | null>((resolve) =>
              canvasRef.current?.toBlob(resolve, 'image/png')
            );
            if (!blob) {
              const err = new Error('Gagal mengonversi tanda tangan menjadi PNG.');
              setErrorMsg(err.message);
              throw err;
            }
            const storagePath = `new_item_pr/${safePrefix}_${Date.now()}.png`;
            const { error } = await supabase.storage
              .from('cmms-signatures')
              .upload(storagePath, blob, { contentType: 'image/png' });
            if (error) {
              setErrorMsg(error.message);
              throw error;
            }
            const { data: urlData } = supabase.storage
              .from('cmms-signatures')
              .getPublicUrl(storagePath);
            return { storagePath, publicUrl: urlData.publicUrl };
          }

          // 3. Existing persisted signature
          if (savedPreviewUrl) {
            return {
              storagePath: savedStoragePath,
              publicUrl: savedPreviewUrl,
            };
          }

          return null;
        },
      }),
      [allowImageUpload, handleClear, hasInk, savedPreviewUrl, savedStoragePath, uploadedFile]
    );

    const showingStaticPreview = Boolean(uploadedPreviewUrl || (savedPreviewUrl && !hasInk));
    const previewSrc = uploadedPreviewUrl || savedPreviewUrl;

    return (
      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#F8FAFC] flex items-center gap-1.5">
              <span>{label}</span>
              {required && <span className="text-red-400">*</span>}
            </p>
            {signerName && (
              <p className="text-[11px] text-[#A1A1AA] truncate">Penanda tangan: {signerName}</p>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {allowImageUpload && !disabled && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleAdminFileSelect}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="luxury-tactile px-2.5 py-1 rounded-lg border border-[#D4AF37]/35 bg-[#141821] hover:border-[#D4AF37]/60 text-[11px] font-medium text-[#F3DC99] cursor-pointer flex items-center gap-1"
                >
                  <FlaticonIcon name="add-image" size="xs" /> Unggah TTD (Admin)
                </button>
              </>
            )}

            {!disabled && (
              <button
                type="button"
                onClick={handleClear}
                className="luxury-tactile px-2.5 py-1 rounded-lg border border-white/[0.10] bg-[#141821] hover:bg-white/[0.08] text-[11px] font-medium text-[#A1A1AA] hover:text-[#F8FAFC] cursor-pointer flex items-center gap-1"
              >
                <FlaticonIcon name="broom" size="xs" /> Bersihkan
              </button>
            )}
          </div>
        </div>

        {showingStaticPreview ? (
          <div className="relative rounded-xl border border-emerald-500/35 bg-[#F8FAFC] p-2 flex items-center justify-center min-h-[132px]">
            <img
              src={previewSrc}
              alt={label}
              className="max-h-28 object-contain select-none pointer-events-none"
            />
            <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-950/90 text-emerald-300 border border-emerald-500/40">
              {uploadedPreviewUrl ? 'File TTD Siap' : 'TTD Tersimpan'}
            </span>
          </div>
        ) : (
          <div className="relative rounded-xl border-2 border-dashed border-[#D4AF37]/35 bg-[#F8FAFC] overflow-hidden touch-none">
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              style={{ height: `${height}px` }}
              className={`w-full block ${disabled ? 'cursor-not-allowed opacity-70' : 'cursor-crosshair'}`}
            />
            {!hasInk && (
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-slate-500 font-medium">
                Goreskan tanda tangan langsung di area ini
              </span>
            )}
          </div>
        )}

        {errorMsg && (
          <p className="text-[11px] font-medium text-[#FCA5A5] flex items-center gap-1">
            <FlaticonIcon name="triangle-warning" variant="sr" size="xs" />
            <span>{errorMsg}</span>
          </p>
        )}
      </div>
    );
  }
);

NewItemSignaturePad.displayName = 'NewItemSignaturePad';
