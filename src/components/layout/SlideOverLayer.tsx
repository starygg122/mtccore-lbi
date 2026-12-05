import React, { useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { FlaticonIcon, type FlaticonName } from '../ui/FlaticonIcon';

export type SlideOverSize = 'sm' | 'md' | 'lg' | 'xl';

const SIZE_CLASSES: Record<SlideOverSize, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

interface SlideOverLayerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  icon?: FlaticonName;
  badge?: React.ReactNode;
  size?: SlideOverSize;
  isDirty?: boolean;
  dirtyConfirmText?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Zona 4 — Reusable Slide-Over Layer / Right Drawer (Dark Luxury Obsidian + Gold Hairline).
 * - GPU-only transition (`transform: translateX` + `opacity` backdrop, 240ms luxury curve).
 * - Mendukung guard dirty-state (poka-yoke) dan penutupan via ESC atau klik backdrop.
 */
export const SlideOverLayer: React.FC<SlideOverLayerProps> = ({
  open,
  onClose,
  title,
  subtitle,
  icon = 'layers',
  badge,
  size = 'lg',
  isDirty = false,
  dirtyConfirmText = 'Ada perubahan yang belum disimpan. Yakin ingin menutup panel ini?',
  footer,
  children,
}) => {
  const attemptClose = useCallback(() => {
    if (isDirty && !window.confirm(dirtyConfirmText)) {
      return;
    }
    onClose();
  }, [isDirty, dirtyConfirmText, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        attemptClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, attemptClose]);

  const content = (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[100] flex justify-end overflow-hidden"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          {/* Obsidian Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            onClick={attemptClose}
            className="fixed inset-0 bg-black/70 backdrop-blur-[3px]"
          />

          {/* Right Slide-Over Panel (GPU translateX) */}
          <motion.section
            initial={{ opacity: 0.4, x: '100%' }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0.4, x: '100%' }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className={`relative z-10 w-full ${SIZE_CLASSES[size]} h-full bg-[#181C26] border-l border-[#D4AF37]/25 shadow-[var(--shadow-luxury-drawer)] flex flex-col will-change-transform`}
          >
            {/* Sticky Header */}
            <header className="px-5 py-3.5 border-b border-white/[0.08] bg-[#0E1117] flex items-start justify-between gap-3 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#D4AF37]/12 text-[#E8C670] border border-[#D4AF37]/30 flex items-center justify-center shrink-0 mt-0.5">
                  <FlaticonIcon name={icon} variant="sr" size="md" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-bold text-[#F8FAFC] truncate">{title}</h3>
                    {isDirty && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold mieruka-pill-waspada">
                        Belum Disimpan
                      </span>
                    )}
                    {badge}
                  </div>
                  {subtitle && (
                    <p className="text-xs text-[#A1A1AA] mt-0.5 truncate">{subtitle}</p>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={attemptClose}
                aria-label="Tutup panel"
                className="luxury-tactile w-8 h-8 rounded-xl bg-white/[0.05] hover:bg-white/[0.10] border border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC] flex items-center justify-center shrink-0 cursor-pointer"
              >
                <FlaticonIcon name="cross-small" size="md" />
              </button>
            </header>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-5 bg-[#0B0D12]/90 lenis-scroller">
              {children}
            </div>

            {/* Optional Sticky Footer */}
            {footer && (
              <footer className="px-5 py-3 border-t border-white/[0.08] bg-[#0E1117] flex items-center justify-end gap-2 shrink-0">
                {footer}
              </footer>
            )}
          </motion.section>
        </div>
      )}
    </AnimatePresence>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
