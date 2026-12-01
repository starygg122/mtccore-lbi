import React, { useEffect, useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { motion } from 'motion/react';
import Lenis from 'lenis';

gsap.registerPlugin(ScrollTrigger);

/**
 * 1. GSAP Word-by-Word Reveal saat muncul / di-scroll
 */
interface SplitHeadingProps {
  text: string;
  className?: string;
  as?: 'h1' | 'h2' | 'h3';
  scrollerSelector?: string;
}

export const SplitWordHeading: React.FC<SplitHeadingProps> = ({
  text,
  className = '',
  as: Tag = 'h1',
  scrollerSelector,
}) => {
  const containerRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const words = el.querySelectorAll('.gsap-word');
    const scrollerEl = scrollerSelector
      ? (el.closest(scrollerSelector) as HTMLElement | null)
      : undefined;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        words,
        { y: 18, opacity: 0, rotateX: -20 },
        {
          y: 0,
          opacity: 1,
          rotateX: 0,
          duration: 0.55,
          stagger: 0.055,
          ease: 'power3.out',
          scrollTrigger: scrollerEl
            ? {
                trigger: el,
                scroller: scrollerEl,
                start: 'top 92%',
                toggleActions: 'play none none none',
              }
            : {
                trigger: el,
                start: 'top 92%',
                toggleActions: 'play none none none',
              },
        }
      );
    }, el);

    return () => ctx.revert();
  }, [text, scrollerSelector]);

  return (
    <Tag ref={containerRef} className={`${className} overflow-hidden`}>
      {text.split(' ').map((word, idx) => (
        <span
          key={`${word}-${idx}`}
          className="gsap-word inline-block mr-[0.28em] will-change-transform"
        >
          {word}
        </span>
      ))}
    </Tag>
  );
};

/**
 * 2. Motion Card dengan animasi masuk bertahap (stagger) & micro-hover
 */
interface AnimatedCardProps {
  children: React.ReactNode;
  index?: number;
  onClick?: () => void;
  className?: string;
}

export const AnimatedCard: React.FC<AnimatedCardProps> = ({
  children,
  index = 0,
  onClick,
  className = '',
}) => {
  return (
    <motion.div
      initial={{ opacity: 0, y: 18, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{
        duration: 0.4,
        delay: index * 0.07,
        ease: [0.22, 1, 0.36, 1],
      }}
      whileHover={{
        y: -4,
        scale: 1.01,
        transition: { duration: 0.2, ease: 'easeOut' },
      }}
      whileTap={{ scale: 0.985 }}
      onClick={onClick}
      className={className}
    >
      {children}
    </motion.div>
  );
};

/**
 * 3. Lenis Smooth Scroll Container untuk setiap Tab Keep-Alive
 */
interface SmoothScrollTabProps {
  isActive: boolean;
  children: React.ReactNode;
}

export const SmoothScrollTab: React.FC<SmoothScrollTabProps> = ({
  isActive,
  children,
}) => {
  const wrapperRef = useRef<HTMLElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    const content = contentRef.current;
    if (!wrapper || !content || !isActive) return;

    const lenis = new Lenis({
      wrapper,
      content,
      duration: 1.05,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
    });

    lenis.on('scroll', ScrollTrigger.update);

    let rafId = 0;
    const raf = (time: number) => {
      lenis.raf(time);
      rafId = requestAnimationFrame(raf);
    };
    rafId = requestAnimationFrame(raf);

    return () => {
      cancelAnimationFrame(rafId);
      lenis.destroy();
    };
  }, [isActive]);

  return (
    <section
      ref={wrapperRef}
      aria-hidden={!isActive}
      className={`lenis-scroller h-full w-full overflow-y-auto ${
        isActive ? 'block' : 'hidden'
      }`}
    >
      <div ref={contentRef} className="min-h-full">
        {children}
      </div>
    </section>
  );
};