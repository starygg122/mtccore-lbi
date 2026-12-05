import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import Lenis from 'lenis';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { TabScrollContext } from './tabScrollContext';

gsap.registerPlugin(ScrollTrigger);

interface TabScrollContainerProps {
  tabId: string;
  isActive: boolean;
  disableScroll?: boolean;
  children: React.ReactNode;
  className?: string;
}

/**
 * Isolated per-tab Lenis smooth scroll container for Keep-Alive multi-tab workspaces.
 * - Never attaches Lenis to `window`.
 * - Initializes Lenis + `ScrollTrigger.scrollerProxy` in `useLayoutEffect` so child
 *   GSAP `ScrollTrigger` hooks always bind to an active proxy on initial mount.
 * - Automatically calls `lenis.start()` when active and `lenis.stop()` + cancels RAF when hidden.
 * - When `disableScroll` is true (e.g. solid full-viewport canvas modules like Layout LBI),
 *   Lenis is bypassed and outer overflow is locked to `overflow-hidden`.
 */
export const TabScrollContainer: React.FC<TabScrollContainerProps> = ({
  tabId,
  isActive,
  disableScroll = false,
  children,
  className = '',
}) => {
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
      duration: 0.95,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      allowNestedScroll: true,
      respectReducedMotion: true,
      autoRaf: false,
    });

    lenisRef.current = lenis;

    const handleLenisScroll = () => {
      ScrollTrigger.update();
    };
    const unsubscribeScroll = lenis.on('scroll', handleLenisScroll);

    ScrollTrigger.scrollerProxy(wrapper, {
      scrollTop(value?: number) {
        if (arguments.length && typeof value === 'number') {
          lenis.scrollTo(value, { immediate: true });
        }
        return lenis.scroll;
      },
      getBoundingClientRect() {
        return wrapper.getBoundingClientRect();
      },
      pinType: wrapper.style.transform ? 'transform' : 'fixed',
    });

    if (isActiveRef.current) {
      lenis.start();
    } else {
      lenis.stop();
    }

    return () => {
      unsubscribeScroll();
      ScrollTrigger.getAll().forEach((trigger) => {
        if (trigger.scroller === wrapper) {
          trigger.kill();
        }
      });
      lenis.destroy();
      lenisRef.current = null;
    };
  }, [disableScroll]);

  useEffect(() => {
    isActiveRef.current = isActive;
    if (disableScroll) return;
    const lenis = lenisRef.current;
    const wrapper = wrapperRef.current;
    if (!lenis || !wrapper) return;

    if (!isActive) {
      lenis.stop();
      return;
    }

    lenis.start();
    lenis.resize();

    let rafId = 0;
    const tick = (time: number) => {
      lenis.raf(time);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    const refreshId = requestAnimationFrame(() => {
      ScrollTrigger.refresh();
    });

    let resizeRaf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        lenis.resize();
        ScrollTrigger.refresh();
      });
    });
    ro.observe(wrapper);

    return () => {
      ro.disconnect();
      cancelAnimationFrame(resizeRaf);
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(refreshId);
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
        aria-hidden={!isActive}
        className={`lenis-scroller absolute inset-0 h-full w-full ${
          disableScroll ? 'overflow-hidden' : 'overflow-y-auto overscroll-contain'
        } transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isActive
            ? 'opacity-100 visible pointer-events-auto z-10'
            : 'opacity-0 invisible pointer-events-none z-0'
        } ${className}`}
      >
        <div
          ref={contentRef}
          className={disableScroll ? 'h-full w-full flex flex-col overflow-hidden' : 'min-h-full flex flex-col'}
        >
          {children}
        </div>
      </section>
    </TabScrollContext.Provider>
  );
};
