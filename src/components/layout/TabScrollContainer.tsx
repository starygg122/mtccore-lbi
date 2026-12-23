import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import Lenis from 'lenis';
import { TabScrollContext } from './tabScrollContext';

interface TabScrollContainerProps {
  tabId: string;
  isActive: boolean;
  disableScroll?: boolean;
  children: React.ReactNode;
  className?: string;
}

/**
 * Isolated per-tab scroll container for Keep-Alive multi-tab workspaces.
 * - Zero-delay tab switching (instant visibility toggle, no fade latency).
 * - Preserves DOM state & scroll position across tab switches without unmounting.
 * - Never attaches Lenis to `window`; pauses RAF when hidden.
 */
export const TabScrollContainer: React.FC<TabScrollContainerProps> = React.memo(
  ({ tabId, isActive, disableScroll = false, children, className = '' }) => {
    const wrapperRef = useRef<HTMLElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const lenisRef = useRef<Lenis | null>(null);
    const isActiveRef = useRef(isActive);

    useLayoutEffect(() => {
      if (disableScroll) return;
      const wrapper = wrapperRef.current;
      const content = contentRef.current;
      if (!wrapper || !content) return;

      const lenis = new Lenis({
        wrapper,
        content,
        eventsTarget: wrapper,
        duration: 0.75,
        easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
        smoothWheel: true,
        allowNestedScroll: true,
        respectReducedMotion: true,
        autoRaf: false,
      });

      lenisRef.current = lenis;

      if (isActiveRef.current) {
        lenis.start();
      } else {
        lenis.stop();
      }

      return () => {
        lenis.destroy();
        lenisRef.current = null;
      };
    }, [disableScroll]);

    useEffect(() => {
      isActiveRef.current = isActive;
      const wrapper = wrapperRef.current;
      const syncScrollShadow = () => {
        if (!isActiveRef.current || typeof document === 'undefined') return;
        const root = document.querySelector('[data-workspace-root="true"]');
        if (!root) return;
        const scrolled = !disableScroll && Boolean(wrapper && wrapper.scrollTop > 4);
        root.setAttribute('data-scrolled', scrolled ? 'true' : 'false');
      };

      syncScrollShadow();

      if (disableScroll) return;
      const lenis = lenisRef.current;
      if (!lenis || !wrapper) return;

      if (!isActive) {
        lenis.stop();
        return;
      }

      wrapper.addEventListener('scroll', syncScrollShadow, { passive: true });

      lenis.start();
      lenis.resize();

      let rafId = 0;
      const tick = (time: number) => {
        lenis.raf(time);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);

      let resizeRaf = 0;
      const ro = new ResizeObserver(() => {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = requestAnimationFrame(() => {
          lenis.resize();
        });
      });
      ro.observe(wrapper);

      return () => {
        wrapper.removeEventListener('scroll', syncScrollShadow);
        ro.disconnect();
        cancelAnimationFrame(resizeRaf);
        cancelAnimationFrame(rafId);
        lenis.stop();
      };
    }, [isActive, disableScroll]);

    const scrollTo = useCallback(
      (target: number | string | HTMLElement, immediate = false) => {
        lenisRef.current?.scrollTo(target, { immediate });
      },
      []
    );

    const contextValue = useMemo(
      () => ({
        scrollerRef: wrapperRef,
        lenisRef,
        isActive,
        scrollTo,
      }),
      [isActive, scrollTo]
    );

    return (
      <TabScrollContext.Provider value={contextValue}>
        <section
          ref={wrapperRef}
          data-tab-id={tabId}
          data-tab-active={isActive ? 'true' : 'false'}
          aria-hidden={!isActive}
          className={`lenis-scroller absolute inset-0 h-full w-full ${
            disableScroll ? 'overflow-hidden' : 'overflow-y-auto overscroll-contain'
          } ${
            isActive
              ? 'opacity-100 visible pointer-events-auto z-10'
              : 'opacity-0 invisible pointer-events-none z-0'
          } ${className}`}
        >
          <div
            ref={contentRef}
            className={
              disableScroll
                ? 'h-full w-full flex flex-col overflow-hidden'
                : 'min-h-full flex flex-col'
            }
          >
            {children}
          </div>
        </section>
      </TabScrollContext.Provider>
    );
  }
);

TabScrollContainer.displayName = 'TabScrollContainer';
