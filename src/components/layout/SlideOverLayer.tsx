import React, { useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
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
  icon?: FlaticonName;
  badge?: React.ReactNode;
  headerActions?: React.ReactNode;
  size?: SlideOverSize;
  isDirty?: boolean;
  dirtyConfirmText?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Zona 4 — Reusable Right Slide-Over Drawer (Zero-Delay, Dual-Theme, Portal z-[100]).
 */
export const SlideOverLayer: React.FC<SlideOverLayerProps> = ({
  open,
  onClose,
  title,
  icon = 'layers',
  badge,
  headerActions,
  size = 'lg',
  isDirty = false,
  dirtyConfirmText = 'Ada perubahan yang belum disimpan. Tutup panel ini?',
  footer,
  children,
}) => {
  const rootRef = React.useRef<HTMLDivElement | null>(null);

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
        // Hanya tutup drawer ini jika tidak ada dialog/modal di lapisan atasnya (mis. Lightbox / DraggableModal)
        const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
        const topmost = dialogs.length > 0 ? dialogs[dialogs.length - 1] : null;
        if (topmost && rootRef.current && topmost !== rootRef.current) {
          return;
        }
        attemptClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, attemptClose]);

  if (!open) return null;

  const content = (
    <div
      ref={rootRef}
      className="print:hidden no-print fixed inset-0 z-[100] flex justify-end overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        onClick={attemptClose}
        className="print:hidden no-print fixed inset-0 bg-slate-900/50 dark:bg-black/75"
      />

      <section
        className={`relative z-10 w-full ${SIZE_CLASSES[size]} h-full bg-white dark:bg-[#182234] border-l border-slate-200 dark:border-slate-700/70 shadow-[var(--shadow-luxury-drawer)] flex flex-col`}
      >
        <header className="px-5 py-3 border-b border-slate-200 dark:border-slate-700/70 bg-white dark:bg-[#152033] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/35 flex items-center justify-center shrink-0">
              <FlaticonIcon name={icon} variant="sr" size="md" />
            </div>
            <div className="min-w-0 flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                {title}
              </h3>
              {isDirty && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold mieruka-pill-waspada">
                  Belum Disimpan
                </span>
              )}
              {badge}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {headerActions}
            <button
              type="button"
              onClick={attemptClose}
              aria-label="Tutup panel"
              className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-[#0f172a] dark:hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <FlaticonIcon name="cross-small" size="md" />
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto overscroll-contain p-5 bg-[#f8fafc] dark:bg-[#0f172a] lenis-scroller">
          {children}
        </div>

        {footer && (
          <footer className="px-5 py-3 border-t border-slate-200 dark:border-slate-700/70 bg-white dark:bg-[#152033] flex items-center justify-end gap-2 shrink-0">
            {footer}
          </footer>
        )}
      </section>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
