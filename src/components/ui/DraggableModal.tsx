import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FlaticonIcon, type FlaticonName } from './FlaticonIcon';

export type DraggableModalSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl';

const SIZE_CLASSES: Record<DraggableModalSize, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
  '2xl': 'max-w-5xl',
};

export interface DraggableModalTab {
  id: string;
  label: string;
  icon?: FlaticonName;
  badge?: React.ReactNode;
  disabled?: boolean;
  content: React.ReactNode;
}

export interface DraggableModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  icon?: FlaticonName;
  badge?: React.ReactNode;
  size?: DraggableModalSize;
  tabs?: DraggableModalTab[];
  activeTabId?: string;
  onTabChange?: (tabId: string) => void;
  isDirty?: boolean;
  dirtyConfirmText?: string;
  footerLeft?: React.ReactNode;
  footer?: React.ReactNode;
  children?: React.ReactNode;
  bodyClassName?: string;
  maxHeightClass?: string;
}

interface DragOffset {
  x: number;
  y: number;
}

const VIEWPORT_MARGIN = 8;

const DraggableModalPanel: React.FC<Omit<DraggableModalProps, 'open'>> = ({
  onClose,
  title,
  icon = 'layers',
  badge,
  size = 'lg',
  tabs,
  activeTabId,
  onTabChange,
  isDirty = false,
  dirtyConfirmText = 'Ada perubahan yang belum disimpan. Tutup modal ini?',
  footerLeft,
  footer,
  children,
  bodyClassName = '',
  maxHeightClass = 'max-h-[88vh]',
}) => {
  const modalRef = useRef<HTMLElement | null>(null);
  const backdropDownRef = useRef(false);
  const [offset, setOffset] = useState<DragOffset>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [internalTabId, setInternalTabId] = useState<string>(() => tabs?.[0]?.id || '');

  const hasMultipleTabs = Boolean(tabs && tabs.length > 1);
  const resolvedTabId =
    activeTabId && tabs?.some((t) => t.id === activeTabId)
      ? activeTabId
      : tabs?.some((t) => t.id === internalTabId)
        ? internalTabId
        : tabs?.[0]?.id || '';

  const activeTabItem = tabs?.find((t) => t.id === resolvedTabId) || tabs?.[0];

  const attemptClose = useCallback(() => {
    if (isDirty && !window.confirm(dirtyConfirmText)) {
      return;
    }
    onClose();
  }, [isDirty, dirtyConfirmText, onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        attemptClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [attemptClose]);

  const clampOffsetToViewport = useCallback(() => {
    const el = modalRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setOffset((prev) => {
      const baseLeft = rect.left - prev.x;
      const baseTop = rect.top - prev.y;
      const minX = VIEWPORT_MARGIN - baseLeft;
      const maxX = Math.max(minX, window.innerWidth - VIEWPORT_MARGIN - rect.width - baseLeft);
      const minY = VIEWPORT_MARGIN - baseTop;
      const maxY = Math.max(minY, window.innerHeight - VIEWPORT_MARGIN - rect.height - baseTop);
      const nx = Math.min(Math.max(prev.x, minX), maxX);
      const ny = Math.min(Math.max(prev.y, minY), maxY);
      if (nx === prev.x && ny === prev.y) return prev;
      return { x: nx, y: ny };
    });
  }, []);

  useEffect(() => {
    window.addEventListener('resize', clampOffsetToViewport);
    const el = modalRef.current;
    const ro = el ? new ResizeObserver(clampOffsetToViewport) : null;
    if (el && ro) ro.observe(el);
    return () => {
      window.removeEventListener('resize', clampOffsetToViewport);
      ro?.disconnect();
    };
  }, [clampOffsetToViewport]);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea, [data-no-drag="true"]')) {
      return;
    }

    const el = modalRef.current;
    if (!el) return;

    e.preventDefault();
    const rect = el.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const startOffsetX = offset.x;
    const startOffsetY = offset.y;
    const baseLeft = rect.left - startOffsetX;
    const baseTop = rect.top - startOffsetY;
    const width = rect.width;
    const height = rect.height;

    setIsDragging(true);

    const onPointerMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      const rawX = startOffsetX + dx;
      const rawY = startOffsetY + dy;

      const minX = VIEWPORT_MARGIN - baseLeft;
      const maxX = Math.max(minX, window.innerWidth - VIEWPORT_MARGIN - width - baseLeft);
      const minY = VIEWPORT_MARGIN - baseTop;
      const maxY = Math.max(minY, window.innerHeight - VIEWPORT_MARGIN - height - baseTop);

      setOffset({
        x: Math.min(Math.max(rawX, minX), maxX),
        y: Math.min(Math.max(rawY, minY), maxY),
      });
    };

    const onPointerUp = () => {
      setIsDragging(false);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const handleSelectTab = (tabId: string) => {
    setInternalTabId(tabId);
    onTabChange?.(tabId);
  };

  return (
    <div
      className="print:hidden no-print fixed inset-0 z-[999] flex items-center justify-center p-2 sm:p-4 overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      {/* Backdrop */}
      <div
        onPointerDown={(e) => {
          backdropDownRef.current = e.target === e.currentTarget;
        }}
        onPointerUp={(e) => {
          if (backdropDownRef.current && e.target === e.currentTarget) {
            attemptClose();
          }
          backdropDownRef.current = false;
        }}
        className="print:hidden no-print fixed inset-0 bg-slate-900/50 dark:bg-black/75"
      />

      {/* Draggable Floating Modal Box */}
      <div
        className={`relative z-10 w-full ${SIZE_CLASSES[size]} pointer-events-none flex justify-center`}
      >
        <section
          ref={modalRef}
          style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
          className={`pointer-events-auto w-full ${maxHeightClass} bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/80 rounded-xl shadow-[0_20px_50px_-12px_rgba(15,23,42,0.3)] dark:shadow-[0_24px_60px_-12px_rgba(2,6,23,0.85)] flex flex-col overflow-hidden will-change-transform ${
            isDragging ? 'ring-1 ring-amber-500/60' : ''
          }`}
        >
          {/* Navy Drag Handle Header */}
          <header
            onPointerDown={handleHeaderPointerDown}
            className="px-4 sm:px-5 py-2.5 bg-[#1e3a5f] text-white border-b border-white/15 flex items-center justify-between gap-3 shrink-0 cursor-move select-none touch-none"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-white/15 border border-white/20 text-white flex items-center justify-center shrink-0">
                <FlaticonIcon name={icon} variant="sr" size="sm" />
              </div>
              <div className="min-w-0 flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-semibold text-white truncate">{title}</h3>
                {isDirty && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-400/20 border border-amber-300/40 text-amber-100">
                    Belum Disimpan
                  </span>
                )}
                {badge}
              </div>
            </div>

            <button
              type="button"
              data-no-drag="true"
              onClick={attemptClose}
              aria-label="Tutup modal"
              className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-white flex items-center justify-center cursor-pointer transition-colors shrink-0"
            >
              <FlaticonIcon name="cross-small" size="md" />
            </button>
          </header>

          {/* Horizontal Tabs */}
          {hasMultipleTabs && tabs && (
            <nav
              aria-label="Tab modal"
              className="bg-white dark:bg-[#152033] border-b border-slate-200 dark:border-slate-700/70 px-3 sm:px-4 flex items-center gap-1 overflow-x-auto shrink-0"
            >
              {tabs.map((t) => {
                const isActive = t.id === resolvedTabId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    disabled={t.disabled}
                    onClick={() => handleSelectTab(t.id)}
                    className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      isActive
                        ? 'border-amber-600 dark:border-[#f59e0b] text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-500/10'
                        : 'border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-slate-100/70 dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    {t.icon && (
                      <FlaticonIcon
                        name={t.icon}
                        variant={isActive ? 'sr' : 'rr'}
                        size="xs"
                        className={isActive ? 'text-amber-700 dark:text-[#f59e0b]' : ''}
                      />
                    )}
                    <span>{t.label}</span>
                    {t.badge}
                  </button>
                );
              })}
            </nav>
          )}

          {/* Scrollable Body */}
          <div
            className={`flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 bg-[#f8fafc] dark:bg-[#0f172a] text-[#0f172a] dark:text-[#f8fafc] lenis-scroller ${bodyClassName}`}
          >
            {tabs && tabs.length > 0 ? activeTabItem?.content ?? null : children}
          </div>

          {/* Sticky Footer Slot */}
          {(footerLeft || footer) && (
            <footer className="px-4 sm:px-5 py-2.5 border-t border-slate-200 dark:border-slate-700/70 bg-white dark:bg-[#152033] flex flex-wrap items-center justify-end gap-2 shrink-0">
              {footerLeft && <div className="mr-auto flex items-center gap-2">{footerLeft}</div>}
              {footer}
            </footer>
          )}
        </section>
      </div>
    </div>
  );
};

export const DraggableModal: React.FC<DraggableModalProps> = ({ open, ...props }) => {
  if (!open) return null;
  const content = <DraggableModalPanel {...props} />;
  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
