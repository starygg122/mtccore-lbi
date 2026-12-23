import React from 'react';
import { FlaticonIcon, type FlaticonName } from '../ui/FlaticonIcon';

export type SecBarBadgeTone = 'neutral' | 'normal' | 'waspada' | 'kritis' | 'primary' | 'gold';

export interface SecBarItem {
  id: string;
  label: string;
  description?: string;
  icon?: FlaticonName;
  badge?: string | number;
  badgeTone?: SecBarBadgeTone;
  badgeTooltip?: string;
  metaText?: string;
  disabled?: boolean;
}

interface SecondarySidebarProps {
  title: string;
  subtitle?: string;
  items: SecBarItem[];
  activeItemId: string;
  onSelect: (id: string) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  footer?: React.ReactNode;
  layoutIdPrefix?: string;
  className?: string;
}

const BADGE_TONE_CLASSES: Record<SecBarBadgeTone, string> = {
  neutral:
    'bg-slate-100 dark:bg-white/[0.06] text-[#475569] dark:text-slate-400 border border-slate-200 dark:border-slate-700/60',
  normal: 'mieruka-pill-normal',
  waspada: 'mieruka-pill-waspada',
  kritis: 'mieruka-pill-kritis',
  primary:
    'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/35',
  gold:
    'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/35',
};

const COLLAPSED_DOT_CLASSES: Record<SecBarBadgeTone, string> = {
  neutral: 'bg-slate-400',
  normal: 'bg-emerald-500',
  waspada: 'bg-amber-500',
  kritis: 'bg-red-500',
  primary: 'bg-amber-500',
  gold: 'bg-amber-500',
};

/**
 * Zona 3 — Secondary Sidebar / Docked Sub-Navigation (0ms Instant Switch, Dual-Theme).
 */
export const SecondarySidebar: React.FC<SecondarySidebarProps> = React.memo(
  ({
    title,
    subtitle,
    items,
    activeItemId,
    onSelect,
    collapsed,
    onToggleCollapse,
    footer,
    className = '',
  }) => {
    const sanitizedClassName = className
      .split(/\s+/)
      .filter((token) => token && token !== 'lg:w-auto' && token !== 'w-full')
      .join(' ');

    return (
      <aside
        aria-label={title}
        data-sec-sidebar="true"
        className={`print:hidden no-print relative shrink-0 bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 rounded-xl shadow-[var(--shadow-luxury-card)] overflow-hidden select-none w-full ${
          collapsed ? 'lg:w-14' : 'lg:w-56 xl:w-60'
        } ${sanitizedClassName}`}
      >
        {/* Header */}
        <div
          className={`h-10 border-b border-slate-200 dark:border-slate-700/60 flex items-center gap-2 relative ${
            collapsed ? 'px-2.5 lg:px-0 lg:justify-center' : 'px-3 justify-between'
          }`}
        >
          <div className={`min-w-0 flex-1 ${collapsed ? 'lg:hidden' : 'block'}`}>
            <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
              {title}
            </p>
            {subtitle && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate leading-tight">
                {subtitle}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleCollapse}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-amber-700 dark:hover:text-amber-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer shrink-0 transition-colors"
            title={collapsed ? `Perluas ${title}` : `Ciutkan ${title}`}
            aria-label={collapsed ? `Perluas ${title}` : `Ciutkan ${title}`}
            aria-expanded={!collapsed}
          >
            <FlaticonIcon name={collapsed ? 'sidebar' : 'sidebar-flip'} size="md" />
          </button>
        </div>

        {/* Item List */}
        <div className={collapsed ? 'hidden lg:block' : 'block'}>
          <nav
            className={`p-1.5 grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-col gap-0.5 ${
              collapsed ? 'lg:items-center lg:px-1.5' : ''
            }`}
          >
            {items.map((item) => {
              const isActive = item.id === activeItemId;
              const badgeClass = BADGE_TONE_CLASSES[item.badgeTone || 'neutral'];
              const showCollapsedDot =
                collapsed &&
                item.badge !== undefined &&
                (item.badgeTone === 'kritis' || item.badgeTone === 'waspada');

              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={item.disabled}
                  onClick={() => onSelect(item.id)}
                  title={
                    collapsed
                      ? `${item.label}${item.badge !== undefined ? ` (${item.badge})` : ''}`
                      : undefined
                  }
                  aria-label={item.label}
                  className={`relative h-9 rounded-lg flex items-center text-left cursor-pointer overflow-hidden disabled:opacity-40 disabled:cursor-not-allowed ${
                    collapsed
                      ? 'w-full px-2 gap-2 lg:w-10 lg:px-0 lg:gap-0 lg:justify-center'
                      : 'w-full px-2 gap-2'
                  } ${
                    isActive
                      ? 'bg-amber-50 dark:bg-[#1e293b] text-amber-900 dark:text-amber-300 border border-amber-300/80 dark:border-amber-500/35'
                      : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-slate-100/80 dark:hover:bg-white/[0.04] border border-transparent'
                  }`}
                >
                  {isActive && !collapsed && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r-full bg-amber-600 dark:bg-[#f59e0b]"
                    />
                  )}

                  {item.icon && (
                    <span className="w-5 h-5 flex items-center justify-center shrink-0">
                      <FlaticonIcon
                        name={item.icon}
                        variant={isActive ? 'sr' : 'rr'}
                        size="md"
                        className={
                          isActive
                            ? 'text-amber-700 dark:text-[#f59e0b]'
                            : 'text-slate-400 dark:text-slate-500'
                        }
                      />
                    </span>
                  )}

                  {showCollapsedDot && (
                    <span
                      aria-hidden="true"
                      className={`hidden lg:block absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
                        COLLAPSED_DOT_CLASSES[item.badgeTone || 'waspada']
                      }`}
                    />
                  )}

                  <div
                    className={`min-w-0 flex-1 flex items-center justify-between gap-2 ${
                      collapsed ? 'lg:hidden' : 'flex'
                    }`}
                  >
                    <p className="text-xs font-medium truncate leading-tight">{item.label}</p>

                    {item.metaText && (
                      <span
                        title={item.badgeTooltip}
                        className="text-[10px] text-slate-500 dark:text-slate-400 font-normal tabular-nums shrink-0"
                      >
                        {item.metaText}
                      </span>
                    )}

                    {item.badge !== undefined && (
                      <span
                        title={item.badgeTooltip}
                        className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] font-medium tabular-nums shrink-0 ${badgeClass}`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </nav>

          {footer && !collapsed && (
            <div className="border-t border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220]/80 text-[11px] text-[#475569] dark:text-slate-400 px-3 py-2 whitespace-nowrap">
              {footer}
            </div>
          )}
        </div>
      </aside>
    );
  }
);

SecondarySidebar.displayName = 'SecondarySidebar';
