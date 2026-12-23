import React from 'react';
import { FlaticonIcon } from './FlaticonIcon';
import { openImageLightbox } from './ImageLightbox';

interface PhotoSlotCardProps {
  /** Label singkat yang tampil di pill pojok kiri atas (mis. "Langkah 1", "Hasil 1") */
  slotLabel: string;
  /** URL foto jika sudah terisi */
  imageUrl?: string | null;
  /** Keterangan / caption tambahan (opsional) */
  caption?: string;
  /** Aktifkan input caption ringkas di bawah foto saat terisi */
  onCaptionChange?: (next: string) => void;
  captionPlaceholder?: string;
  /** Sedang mengompres / mengunggah */
  busy?: boolean;
  busyText?: string;
  /** Readonly / tidak bisa diubah */
  disabled?: boolean;
  /** Tanda wajib */
  required?: boolean;
  /** Aksi saat klik kotak kosong atau tombol Ganti Foto */
  onUploadClick: () => void;
  /** Aksi saat klik tombol Hapus Foto */
  onRemove?: () => void;
  /** Aksi kustom saat klik Zoom (default: buka global ImageLightbox) */
  onZoom?: () => void;
  /** Tinggi / proporsi kotak */
  sizeClass?: string;
  className?: string;
}

/**
 * Komponen Slot Foto Kompak & Full-Bleed Preview.
 * - Kosong: kompak (`h-[116px] sm:h-[124px]`), border dashed rapi, ikon kamera halus, label slot jelas.
 * - Terisi: full-bleed `object-cover`, pill label kiri atas, badge centang emerald kanan atas,
 *   overlay tombol aksi cepat (Zoom -> ImageLightbox, Ganti Foto, Hapus Foto).
 */
export const PhotoSlotCard: React.FC<PhotoSlotCardProps> = React.memo(
  ({
    slotLabel,
    imageUrl,
    caption,
    onCaptionChange,
    captionPlaceholder = 'Keterangan foto...',
    busy = false,
    busyText = 'Memproses...',
    disabled = false,
    required = false,
    onUploadClick,
    onRemove,
    onZoom,
    sizeClass = 'h-[112px] sm:h-[124px]',
    className = '',
  }) => {
    const handleZoom = (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!imageUrl) return;
      if (onZoom) {
        onZoom();
        return;
      }
      openImageLightbox({
        url: imageUrl,
        alt: caption || slotLabel,
        caption: caption || slotLabel,
      });
    };

    if (!imageUrl) {
      return (
        <div className={`flex flex-col gap-1.5 ${className}`}>
          <button
            type="button"
            disabled={disabled || busy}
            onClick={onUploadClick}
            className={`group relative w-full ${sizeClass} rounded-lg border border-dashed border-slate-300 dark:border-slate-600/80 bg-slate-50/80 dark:bg-[#0b1220]/70 hover:bg-amber-50/50 dark:hover:bg-[#1e293b]/80 hover:border-amber-500/70 dark:hover:border-amber-400/60 flex flex-col items-center justify-center gap-1.5 px-2.5 text-center transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            <span className="w-8 h-8 rounded-lg bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 group-hover:text-amber-600 dark:group-hover:text-amber-400 group-hover:border-amber-300 dark:group-hover:border-amber-500/40 flex items-center justify-center transition-colors shadow-2xs">
              <FlaticonIcon name={busy ? 'refresh' : 'camera'} spin={busy} size="md" />
            </span>
            <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 leading-tight line-clamp-1">
              {busy ? busyText : slotLabel}
            </span>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 leading-none">
              {busy ? 'Mengompres foto' : required ? 'Wajib isi' : 'Klik unggah'}
            </span>
          </button>
        </div>
      );
    }

    return (
      <div className={`flex flex-col gap-1.5 ${className}`}>
        <div
          className={`group relative w-full ${sizeClass} rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700/80 bg-slate-950 shadow-2xs`}
        >
          {/* Full-bleed preview */}
          <img
            src={imageUrl}
            alt={caption || slotLabel}
            onClick={handleZoom}
            className="w-full h-full object-cover cursor-zoom-in transition-transform duration-200 group-hover:scale-[1.02]"
          />

          {/* Top-left: Label pill gelap semi-transparan */}
          <span className="pointer-events-none absolute top-1.5 left-1.5 max-w-[calc(100%-2.5rem)] truncate px-2 py-0.5 rounded-md bg-slate-950/75 backdrop-blur-xs text-[10px] font-medium text-white border border-white/10">
            {slotLabel}
          </span>

          {/* Top-right: Badge centang emerald */}
          <span
            aria-label="Foto terunggah"
            className="pointer-events-none absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center shadow-sm ring-1 ring-white/30"
          >
            <FlaticonIcon name="check" size="xs" />
          </span>

          {/* Overlay tombol aksi cepat: hover desktop + bar bawah rapi mobile */}
          <div className="print:hidden absolute inset-x-0 bottom-0 p-1.5 bg-gradient-to-t from-slate-950/85 via-slate-950/55 to-transparent flex items-center justify-end gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity duration-150">
            <button
              type="button"
              onClick={handleZoom}
              title="Perbesar Foto"
              aria-label={`Perbesar ${slotLabel}`}
              className="h-6 px-2 rounded-md bg-white/15 hover:bg-white/25 backdrop-blur-xs text-white text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer border border-white/15"
            >
              <FlaticonIcon name="search" size="xs" />
              <span className="hidden lg:inline">Zoom</span>
            </button>

            {!disabled && (
              <button
                type="button"
                disabled={busy}
                onClick={(e) => {
                  e.stopPropagation();
                  onUploadClick();
                }}
                title="Ganti Foto"
                aria-label={`Ganti ${slotLabel}`}
                className="h-6 px-2 rounded-md bg-amber-500/90 hover:bg-amber-400 text-slate-950 text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <FlaticonIcon name={busy ? 'refresh' : 'camera'} spin={busy} size="xs" />
                <span className="hidden lg:inline">Ganti</span>
              </button>
            )}

            {!disabled && onRemove && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove();
                }}
                title="Hapus Foto"
                aria-label={`Hapus ${slotLabel}`}
                className="h-6 w-6 rounded-md bg-red-600/90 hover:bg-red-500 text-white inline-flex items-center justify-center cursor-pointer"
              >
                <FlaticonIcon name="trash" size="xs" />
              </button>
            )}
          </div>
        </div>

        {onCaptionChange && (
          <input
            type="text"
            value={caption ?? ''}
            disabled={disabled}
            onChange={(e) => onCaptionChange(e.target.value)}
            placeholder={captionPlaceholder}
            className="luxury-input w-full px-2 py-1 rounded-lg text-[11px]"
          />
        )}
      </div>
    );
  }
);

PhotoSlotCard.displayName = 'PhotoSlotCard';
