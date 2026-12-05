import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { AnimatePresence, motion, type HTMLMotionProps } from 'motion/react';
import { TabScrollContainer } from '../layout/TabScrollContainer';
import { useTabScroll } from '../layout/tabScrollContext';
import { FlaticonIcon, type FlaticonName, type FlaticonSize, type FlaticonVariant } from './FlaticonIcon';

gsap.registerPlugin(ScrollTrigger);

/**
 * 1. GSAP Word-by-Word Reveal terikat ke scroller terisolasi milik Tab Keep-Alive.
 *    Otomatis menghormati `prefers-reduced-motion` melalui `gsap.matchMedia()`.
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
  const tabScroll = useTabScroll();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const words = el.querySelectorAll('.gsap-word');
    const scrollerEl =
      tabScroll?.scrollerRef.current ??
      (scrollerSelector ? (el.closest(scrollerSelector) as HTMLElement | null) : undefined);

    const mm = gsap.matchMedia();

    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const ctx = gsap.context(() => {
        gsap.fromTo(
          words,
          { y: 14, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            duration: 0.24,
            stagger: 0.04,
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
    });

    mm.add('(prefers-reduced-motion: reduce)', () => {
      gsap.set(words, { y: 0, opacity: 1 });
    });

    return () => mm.revert();
  }, [text, scrollerSelector, tabScroll?.scrollerRef]);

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
 * 2. Motion Card Dark Luxury (GPU-only transform & opacity, hover sheen & tactile press `0.97`).
 */
interface AnimatedCardProps {
  children: React.ReactNode;
  index?: number;
  onClick?: () => void;
  interactive?: boolean;
  className?: string;
}

export const AnimatedCard: React.FC<AnimatedCardProps> = ({
  children,
  index = 0,
  onClick,
  interactive,
  className = '',
}) => {
  const isInteractive = interactive ?? Boolean(onClick);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: 0.22,
        delay: Math.min(index, 6) * 0.04,
        ease: [0.22, 1, 0.36, 1],
      }}
      whileTap={isInteractive ? { scale: 0.97 } : undefined}
      onClick={onClick}
      className={className}
    >
      {children}
    </motion.div>
  );
};

/**
 * 3. Tombol Utama Dark Luxury dengan Tactile Press GPU (`scale: 0.97`) & Flaticon UIcons.
 *    Varian `gold` & `primary` memakai gradasi Champagne Gold dengan teks gelap `#0B0D12` agar kontras tajam.
 */
type TactileVariant =
  | 'gold'
  | 'obsidian'
  | 'primary'
  | 'secondary'
  | 'danger'
  | 'ghost'
  | 'emerald';

interface TactileButtonProps extends Omit<HTMLMotionProps<'button'>, 'ref' | 'children'> {
  variant?: TactileVariant;
  icon?: FlaticonName;
  iconVariant?: FlaticonVariant;
  iconSize?: FlaticonSize;
  iconPosition?: 'left' | 'right';
  children?: React.ReactNode;
}

const BUTTON_VARIANTS: Record<TactileVariant, string> = {
  gold: 'luxury-btn-gold border border-[#F3DC99]/40',
  primary: 'luxury-btn-gold border border-[#F3DC99]/40',
  obsidian:
    'bg-[#141821] hover:bg-[#181C26] text-[#F8FAFC] border border-[#D4AF37]/30 hover:border-[#D4AF37]/55 shadow-[var(--shadow-luxury-card)]',
  secondary:
    'bg-[#141821] hover:bg-[#1C2230] text-[#E4E4E7] border border-white/[0.10] hover:border-white/[0.20] shadow-[var(--shadow-luxury-card)]',
  danger:
    'bg-red-500/18 hover:bg-red-500/28 text-[#FCA5A5] border border-red-500/40 shadow-[var(--shadow-luxury-card)]',
  emerald:
    'bg-emerald-500/18 hover:bg-emerald-500/28 text-[#6EE7B7] border border-emerald-500/40 shadow-[var(--shadow-luxury-card)]',
  ghost:
    'bg-transparent hover:bg-white/[0.06] text-[#A1A1AA] hover:text-[#F8FAFC] border border-transparent',
};

export const TactileButton: React.FC<TactileButtonProps> = ({
  variant = 'gold',
  icon,
  iconVariant = 'rr',
  iconSize = 'sm',
  iconPosition = 'left',
  className = '',
  disabled,
  type = 'button',
  children,
  ...rest
}) => {
  return (
    <motion.button
      type={type}
      disabled={disabled}
      whileTap={disabled ? undefined : { scale: 0.97 }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-[transform,background-color,border-color,color] duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${BUTTON_VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {icon && iconPosition === 'left' && (
        <FlaticonIcon name={icon} variant={iconVariant} size={iconSize} />
      )}
      {children}
      {icon && iconPosition === 'right' && (
        <FlaticonIcon name={icon} variant={iconVariant} size={iconSize} />
      )}
    </motion.button>
  );
};

/**
 * 4. Recessed Dark Input berikon leading (`#0B0D12` + focus ring Champagne Gold).
 */
interface LuxuryInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  icon?: FlaticonName;
  rightSlot?: React.ReactNode;
  containerClassName?: string;
}

export const LuxuryInput: React.FC<LuxuryInputProps> = ({
  label,
  icon,
  rightSlot,
  containerClassName = '',
  className = '',
  ...rest
}) => {
  return (
    <div className={containerClassName}>
      {label && (
        <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1.5">{label}</label>
      )}
      <div className="relative flex items-center">
        {icon && (
          <FlaticonIcon
            name={icon}
            size="md"
            className="text-[#71717A] absolute left-3.5 pointer-events-none"
          />
        )}
        <input
          className={`luxury-input w-full rounded-xl py-2.5 text-xs ${
            icon ? 'pl-10' : 'pl-3.5'
          } ${rightSlot ? 'pr-10' : 'pr-3.5'} ${className}`}
          {...rest}
        />
        {rightSlot && <div className="absolute right-2.5 flex items-center">{rightSlot}</div>}
      </div>
    </div>
  );
};

/**
 * 5. Luxury Gradient Active Accordion untuk detail PM/WO/FAQ di latar obsidian.
 */
interface LuxuryAccordionProps {
  title: string;
  subtitle?: string;
  icon?: FlaticonName;
  badge?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

export const LuxuryAccordion: React.FC<LuxuryAccordionProps> = ({
  title,
  subtitle,
  icon = 'layers',
  badge,
  defaultOpen = false,
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div
      className={`rounded-2xl border overflow-hidden transition-colors duration-200 ${
        open
          ? 'bg-[#0E1117] border-[#D4AF37]/35 shadow-[var(--shadow-luxury-card)]'
          : 'bg-[#0E1117]/80 border-white/[0.08] hover:border-white/[0.15]'
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`luxury-tactile w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer transition-[background-color,border-color,color] duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
          open
            ? 'bg-[#141821] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] border-b border-[#D4AF37]/25'
            : 'hover:bg-white/[0.03]'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border transition-colors ${
              open
                ? 'bg-[#D4AF37]/15 border-[#D4AF37]/40 text-[#F3DC99]'
                : 'bg-[#141821] border-white/[0.08] text-[#A1A1AA]'
            }`}
          >
            <FlaticonIcon name={icon} variant={open ? 'sr' : 'rr'} size="sm" />
          </div>
          <div className="min-w-0">
            <p className={`text-xs font-bold truncate ${open ? 'text-[#F3DC99]' : 'text-[#F8FAFC]'}`}>
              {title}
            </p>
            {subtitle && <p className="text-[11px] text-[#A1A1AA] truncate">{subtitle}</p>}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {badge}
          <FlaticonIcon
            name="angle-small-down"
            size="md"
            className={`transition-transform duration-[180ms] ${
              open ? 'rotate-180 text-[#E8C670]' : 'text-[#71717A]'
            }`}
          />
        </div>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="p-4 text-xs text-[#E4E4E7]"
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

/**
 * 6. Kompatibilitas mundur untuk SmoothScrollTab -> mendelegasikan ke TabScrollContainer terisolasi.
 */
interface SmoothScrollTabProps {
  tabId?: string;
  isActive: boolean;
  children: React.ReactNode;
}

export const SmoothScrollTab: React.FC<SmoothScrollTabProps> = ({
  tabId = 'tab-default',
  isActive,
  children,
}) => (
  <TabScrollContainer tabId={tabId} isActive={isActive}>
    {children}
  </TabScrollContainer>
);
