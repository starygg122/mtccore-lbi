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

interface SavedScrollPos {
  top: number;
  left: number;
}

const MAX_TRACKED_NESTED_SCROLLERS = 32;

/**
 * Isolated per-tab scroll container for Keep-Alive multi-tab workspaces.
 * - Uses CSS `hidden` (`display: none`) for inactive tabs so hidden tabs consume
 *   zero layout, paint, and compositor layer cost in the browser.
 * - Continuously captures root and nested scroll positions via passive capture-phase
 *   listener while active (before `display: none` ever commits), then restores them
 *   synchronously in `useLayoutEffect` right before paint when switching back (0ms).
 * - Never attaches Lenis to `window`; pauses RAF when hidden.
 */
export const TabScrollContainer: React.FC<TabScrollContainerProps> = React.memo(
  ({ tabId, isActive, disableScroll = false, children, className = '' }) => {
    const wrapperRef = useRef<HTMLElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const lenisRef = useRef<Lenis | null>(null);
    const isActiveRef = useRef(isActive);
    const savedRootScrollRef = useRef<SavedScrollPos>({ top: 0, left: 0 });
    const savedNestedScrollsRef = useRef<Map<HTMLElement, SavedScrollPos>>(new Map());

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

    // Synchronously restore root + nested scroll positions before paint when tab becomes active.
    useLayoutEffect(() => {
      if (!isActive) return;
      const wrapper = wrapperRef.current;
      if (!wrapper) return;

      const rootPos = savedRootScrollRef.current;
      if (!disableScroll && (rootPos.top > 0 || rootPos.left > 0)) {
        wrapper.scrollTop = rootPos.top;
        wrapper.scrollLeft = rootPos.left;
        const lenis = lenisRef.current;
        if (lenis) {
          lenis.resize();
          lenis.scrollTo(rootPos.top, { immediate: true });
        }
      }

      const nestedMap = savedNestedScrollsRef.current;
      if (nestedMap.size > 0) {
        nestedMap.forEach((pos, el) => {
          if (!el.isConnected || !wrapper.contains(el)) {
            nestedMap.delete(el);
            return;
          }
          el.scrollTop = pos.top;
          el.scrollLeft = pos.left;
        });
      }
    }, [isActive, disableScroll]);

    useEffect(() => {
      isActiveRef.current = isActive;
      const wrapper = wrapperRef.current;
      if (!wrapper) return;

      const syncScrollShadow = () => {
        if (!isActiveRef.current || typeof document === 'undefined') return;
        const root = document.querySelector('[data-workspace-root="true"]');
        if (!root) return;
        const scrolled = !disableScroll && Boolean(wrapper.scrollTop > 4);
        root.setAttribute('data-scrolled', scrolled ? 'true' : 'false');
      };

      syncScrollShadow();

      if (!isActive) {
        lenisRef.current?.stop();
        return;
      }

      // Capture-phase scroll tracker: preserves scrollTop/scrollLeft of BOTH root wrapper
      // and any nested scroll containers (VirtualTable, PM schedule matrix, etc.)
      // before `display: none` is ever applied on tab switch.
      const onAnyScrollCapture = (event: Event) => {
        if (!isActiveRef.current) return;
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;

        if (target === wrapper) {
          savedRootScrollRef.current = {
            top: wrapper.scrollTop,
            left: wrapper.scrollLeft,
          };
          syncScrollShadow();
          return;
        }

        const nestedMap = savedNestedScrollsRef.current;
        if (target.scrollTop === 0 && target.scrollLeft === 0) {
          nestedMap.delete(target);
        } else {
          if (!nestedMap.has(target) && nestedMap.size >= MAX_TRACKED_NESTED_SCROLLERS) {
            const firstKey = nestedMap.keys().next().value;
            if (firstKey) nestedMap.delete(firstKey);
          }
          nestedMap.set(target, {
            top: target.scrollTop,
            left: target.scrollLeft,
          });
        }
      };

      wrapper.addEventListener('scroll', onAnyScrollCapture, { capture: true, passive: true });

      if (disableScroll) {
        return () => {
          wrapper.removeEventListener('scroll', onAnyScrollCapture, { capture: true });
        };
      }

      const lenis = lenisRef.current;
      if (!lenis) {
        return () => {
          wrapper.removeEventListener('scroll', onAnyScrollCapture, { capture: true });
        };
      }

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
          if (isActiveRef.current) {
            lenis.resize();
          }
        });
      });
      ro.observe(wrapper);

      return () => {
        wrapper.removeEventListener('scroll', onAnyScrollCapture, { capture: true });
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
          } ${isActive ? 'block z-10' : 'hidden'} ${className}`}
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
