import React, { useState } from 'react';
import { TabScrollContainer } from '../layout/TabScrollContainer';
import {
  FlaticonIcon,
  type FlaticonName,
  type FlaticonSize,
  type FlaticonVariant,
} from './FlaticonIcon';

interface SplitHeadingProps {
  text: string;
  className?: string;
  as?: 'h1' | 'h2' | 'h3';
  scrollerSelector?: string;
}

/**
 * Heading standar zero-delay (tanpa animasi word-by-word GSAP agar perpindahan halaman 0ms).
 */
export const SplitWordHeading: React.FC<SplitHeadingProps> = React.memo(
  ({ text, className = '', as: Tag = 'h1' }) => <Tag className={className}>{text}</Tag>
);
SplitWordHeading.displayName = 'SplitWordHeading';

interface AnimatedCardProps {
  children: React.ReactNode;
  index?: number;
  onClick?: () => void;
  interactive?: boolean;
  className?: string;
}

/**
 * Kontainer kartu instan tanpa delay stagger masuk.
 */
export const AnimatedCard: React.FC<AnimatedCardProps> = React.memo(
  ({ children, onClick, className = '' }) => (
    <div onClick={onClick} className={className}>
      {children}
    </div>
  )
);
AnimatedCard.displayName = 'AnimatedCard';

type TactileVariant =
  | 'gold'
  | 'obsidian'
  | 'primary'
  | 'secondary'
  | 'danger'
  | 'ghost'
  | 'emerald';

interface TactileButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: TactileVariant;
  icon?: FlaticonName;
  iconVariant?: FlaticonVariant;
  iconSize?: FlaticonSize;
  iconPosition?: 'left' | 'right';
  children?: React.ReactNode;
}

const BUTTON_VARIANTS: Record<TactileVariant, string> = {
  gold: 'luxury-btn-gold border border-amber-500/40 dark:border-amber-400/35',
  primary: 'luxury-btn-gold border border-amber-500/40 dark:border-amber-400/35',
  obsidian:
    'bg-slate-900 hover:bg-slate-800 dark:bg-[#1e293b] dark:hover:bg-[#273549] text-white dark:text-[#f8fafc] border border-slate-800 dark:border-amber-500/35 shadow-xs',
  secondary:
    'bg-white hover:bg-slate-50 dark:bg-[#1e293b] dark:hover:bg-[#273549] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 shadow-xs',
  danger:
    'bg-red-50 hover:bg-red-100 dark:bg-red-500/15 dark:hover:bg-red-500/25 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-500/40',
  emerald:
    'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/40',
  ghost:
    'bg-transparent hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-[#f8fafc] border border-transparent',
};

export const TactileButton: React.FC<TactileButtonProps> = React.memo(
  ({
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
  }) => (
    <button
      type={type}
      disabled={disabled}
      className={`luxury-tactile inline-flex items-center justify-center gap-1.5 rounded-lg font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${BUTTON_VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {icon && iconPosition === 'left' && (
        <FlaticonIcon name={icon} variant={iconVariant} size={iconSize} />
      )}
      {children}
      {icon && iconPosition === 'right' && (
        <FlaticonIcon name={icon} variant={iconVariant} size={iconSize} />
      )}
    </button>
  )
);
TactileButton.displayName = 'TactileButton';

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
}) => (
  <div className={containerClassName}>
    {label && (
      <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1.5">
        {label}
      </label>
    )}
    <div className="relative flex items-center">
      {icon && (
        <FlaticonIcon
          name={icon}
          size="md"
          className="text-slate-400 dark:text-slate-500 absolute left-3.5 pointer-events-none"
        />
      )}
      <input
        className={`luxury-input w-full rounded-lg py-2 text-xs ${
          icon ? 'pl-10' : 'pl-3'
        } ${rightSlot ? 'pr-10' : 'pr-3'} ${className}`}
        {...rest}
      />
      {rightSlot && <div className="absolute right-2.5 flex items-center">{rightSlot}</div>}
    </div>
  </div>
);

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
      className={`rounded-xl border overflow-hidden ${
        open
          ? 'bg-white dark:bg-[#152033] border-amber-400/60 dark:border-amber-500/35 shadow-xs'
          : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors ${
          open
            ? 'bg-slate-50 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/60'
            : 'hover:bg-slate-50 dark:hover:bg-white/[0.03]'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
              open
                ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/40 text-amber-700 dark:text-amber-300'
                : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-slate-500 dark:text-slate-400'
            }`}
          >
            <FlaticonIcon name={icon} variant={open ? 'sr' : 'rr'} size="sm" />
          </div>
          <div className="min-w-0">
            <p
              className={`text-xs font-semibold truncate ${
                open ? 'text-amber-800 dark:text-amber-300' : 'text-[#0f172a] dark:text-[#f8fafc]'
              }`}
            >
              {title}
            </p>
            {subtitle && (
              <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate">{subtitle}</p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {badge}
          <FlaticonIcon
            name="angle-small-down"
            size="md"
            className={`${
              open ? 'rotate-180 text-amber-700 dark:text-amber-300' : 'text-slate-400 dark:text-slate-500'
            }`}
          />
        </div>
      </button>

      {open && <div className="p-4 text-xs text-slate-700 dark:text-slate-200">{children}</div>}
    </div>
  );
};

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
