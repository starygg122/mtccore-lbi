import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { supabase } from '../../../lib/supabase';
import { withUploadGuard } from '../../../stores/useUploadGuardStore';
import { ErrorBoundary } from '../../../components/ui/ErrorBoundary';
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

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const parts = dataUrl.split(',');
    if (parts.length < 2) return null;
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/png';
    const binary = atob(parts[1]);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

const NewItemSignaturePadInner = forwardRef<NewItemSignaturePadHandle, NewItemSignaturePadProps>(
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
    const containerRef = useRef<HTMLDivElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const drawingRef = useRef(false);
    const hasInkRef = useRef(false);

    // Stabilkan callback agar tidak pernah memicu infinite re-render loop
    const onStateChangeRef = useRef(onStateChange);
    useEffect(() => {
      onStateChangeRef.current = onStateChange;
    }, [onStateChange]);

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
    const prevNotifiedRef = useRef<boolean | null>(null);

    useEffect(() => {
      if (prevNotifiedRef.current === hasAnySignature) return;
      prevNotifiedRef.current = hasAnySignature;
      onStateChangeRef.current?.(hasAnySignature);
    }, [hasAnySignature]);

    /**
     * Inisialisasi ukuran backing buffer canvas secara aman tanpa menghapus goresan yang sudah ada.
     */
    const ensureCanvasInitialized = useCallback(
      (allowResizePreserve = false): CanvasRenderingContext2D | null => {
        const canvas = canvasRef.current;
        if (!canvas) return null;

        const rect = canvas.getBoundingClientRect();
        const fallbackWidth = containerRef.current?.clientWidth || 320;
        const cssWidth = rect.width > 10 ? rect.width : fallbackWidth;
        const cssHeight = rect.height > 10 ? rect.height : height;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        const targetW = Math.max(260, Math.round(cssWidth * dpr));
        const targetH = Math.max(80, Math.round(cssHeight * dpr));

        const needsInit = canvas.width === 0 || canvas.height === 0;
        const significantSizeChange =
          allowResizePreserve &&
          Math.abs(canvas.width - targetW) > 12 &&
          !drawingRef.current;

        if (needsInit || significantSizeChange) {
          let snapshot: HTMLCanvasElement | null = null;
          if (hasInkRef.current && canvas.width > 0 && canvas.height > 0) {
            snapshot = document.createElement('canvas');
            snapshot.width = canvas.width;
            snapshot.height = canvas.height;
            const snapCtx = snapshot.getContext('2d');
            if (snapCtx) {
              snapCtx.drawImage(canvas, 0, 0);
            }
          }

          canvas.width = targetW;
          canvas.height = targetH;

          const ctx = canvas.getContext('2d');
          if (ctx) {
            if (snapshot) {
              ctx.drawImage(snapshot, 0, 0, targetW, targetH);
            }
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.strokeStyle = '#0F172A';
            ctx.lineWidth = 2.4 * dpr;
          }
          return ctx;
        }

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = '#0F172A';
          ctx.lineWidth = 2.4 * dpr;
        }
        return ctx;
      },
      [height]
    );

    useEffect(() => {
      if (savedPreviewUrl || uploadedPreviewUrl) return;
      ensureCanvasInitialized(false);

      const el = containerRef.current;
      if (!el || typeof ResizeObserver === 'undefined') return;

      const observer = new ResizeObserver(() => {
        ensureCanvasInitialized(true);
      });
      observer.observe(el);
      return () => observer.disconnect();
    }, [ensureCanvasInitialized, savedPreviewUrl, uploadedPreviewUrl]);

    const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      const safeW = Math.max(1, rect.width);
      const safeH = Math.max(1, rect.height);
      return {
        x: ((e.clientX - rect.left) * canvas.width) / safeW,
        y: ((e.clientY - rect.top) * canvas.height) / safeH,
      };
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
      e.stopPropagation();
      if (disabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();

      const ctx = ensureCanvasInitialized(false);
      if (!ctx) return;

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if pointer capture is unsupported or already captured
      }

      const pt = getPoint(e);
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      // Gambar titik awal langsung agar klik tunggal (dot/paraf singkat) juga terlihat
      ctx.lineTo(pt.x + 0.01, pt.y + 0.01);
      ctx.stroke();

      drawingRef.current = true;
      if (!hasInkRef.current) {
        hasInkRef.current = true;
        setHasInk(true);
      }
      setErrorMsg(null);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!drawingRef.current || disabled) return;
      e.stopPropagation();
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx) return;
      const pt = getPoint(e);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
      e.stopPropagation();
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
      drawingRef.current = false;
      hasInkRef.current = false;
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
      drawingRef.current = false;
      hasInkRef.current = false;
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
        hasSignature: () => Boolean(hasInkRef.current || hasInk || uploadedFile || savedPreviewUrl),
        isModified: () => Boolean(hasInkRef.current || hasInk || uploadedFile),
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
            return withUploadGuard(async () => {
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
            });
          }

          // 2. Live canvas stroke (pakai toDataURL('image/png') yang aman di semua bundler Vite tanpa trim-canvas)
          if ((hasInkRef.current || hasInk) && canvasRef.current) {
            const canvas = canvasRef.current;
            const dataUrl = canvas.toDataURL('image/png');
            let blob = await new Promise<Blob | null>((resolve) => {
              try {
                canvas.toBlob(resolve, 'image/png');
              } catch {
                resolve(null);
              }
            });
            if (!blob) {
              blob = dataUrlToBlob(dataUrl);
            }

            if (blob) {
              const validBlob = blob;
              const storagePath = `new_item_pr/${safePrefix}_${Date.now()}.png`;
              return withUploadGuard(async () => {
                const { error } = await supabase.storage
                  .from('cmms-signatures')
                  .upload(storagePath, validBlob, { contentType: 'image/png' });

                if (!error) {
                  const { data: urlData } = supabase.storage
                    .from('cmms-signatures')
                    .getPublicUrl(storagePath);
                  return { storagePath, publicUrl: urlData.publicUrl };
                }

                // Fallback aman jika storage bucket sementara gagal diakses namun PNG raster valid
                if (dataUrl.startsWith('data:image/png;base64,')) {
                  return { storagePath: '', publicUrl: dataUrl };
                }
                setErrorMsg(error.message);
                throw error;
              });
            }

            if (dataUrl.startsWith('data:image/png;base64,')) {
              return { storagePath: '', publicUrl: dataUrl };
            }
            const err = new Error('Gagal mengonversi tanda tangan menjadi PNG.');
            setErrorMsg(err.message);
            throw err;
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
      <div
        data-no-drag="true"
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-1.5">
              <span>{label}</span>
              {required && <span className="text-red-600 dark:text-red-400">*</span>}
            </p>
            {signerName && (
              <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate">Penanda tangan: {signerName}</p>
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
                  className="luxury-tactile px-2.5 py-1 rounded-lg border border-amber-400/60 dark:border-[#f59e0b]/40 bg-slate-100 dark:bg-[#1e293b] hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[11px] font-medium text-amber-800 dark:text-amber-300 cursor-pointer flex items-center gap-1"
                >
                  <FlaticonIcon name="add-image" size="xs" /> Unggah TTD (Admin)
                </button>
              </>
            )}

            {!disabled && (
              <button
                type="button"
                onClick={handleClear}
                className="luxury-tactile px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-white/[0.08] text-[11px] font-medium text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer flex items-center gap-1"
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
            <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 dark:bg-emerald-950/90 text-emerald-800 dark:text-emerald-300 border border-emerald-400/60 dark:border-emerald-500/40">
              {uploadedPreviewUrl ? 'File TTD Siap' : 'TTD Tersimpan'}
            </span>
          </div>
        ) : (
          <div
            ref={containerRef}
            data-no-drag="true"
            className="relative rounded-xl border-2 border-dashed border-amber-400/60 dark:border-[#f59e0b]/40 bg-[#F8FAFC] overflow-hidden touch-none"
          >
            <canvas
              ref={canvasRef}
              data-no-drag="true"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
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
          <p className="text-[11px] font-medium text-red-700 dark:text-red-300 flex items-center gap-1">
            <FlaticonIcon name="triangle-warning" variant="sr" size="xs" />
            <span>{errorMsg}</span>
          </p>
        )}
      </div>
    );
  }
);

NewItemSignaturePadInner.displayName = 'NewItemSignaturePadInner';

export const NewItemSignaturePad = forwardRef<NewItemSignaturePadHandle, NewItemSignaturePadProps>(
  (props, ref) => (
    <ErrorBoundary title="Komponen Tanda Tangan mengalami kendala">
      <NewItemSignaturePadInner {...props} ref={ref} />
    </ErrorBoundary>
  )
);

NewItemSignaturePad.displayName = 'NewItemSignaturePad';
