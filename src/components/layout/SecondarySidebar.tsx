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
  neutral: 'bg-white/[0.06] text-[#A1A1AA] border border-white/[0.08]',
  normal: 'mieruka-pill-normal',
  waspada: 'mieruka-pill-waspada',
  kritis: 'mieruka-pill-kritis',
  primary: 'bg-[#D4AF37]/12 text-[#F3DC99] border border-[#D4AF37]/30',
  gold: 'bg-[#D4AF37]/12 text-[#F3DC99] border border-[#D4AF37]/30',
};

const COLLAPSED_DOT_CLASSES: Record<SecBarBadgeTone, string> = {
  neutral: 'bg-zinc-400',
  normal: 'bg-emerald-400',
  waspada: 'bg-amber-400',
  kritis: 'bg-red-500',
  primary: 'bg-[#D4AF37]',
  gold: 'bg-[#D4AF37]',
};

/**
 * Zona 3 — Secondary Sidebar / Docked Inspector (Sec-bar).
 * - Mode Ciutkan (`collapsed`): menyusut mulus menjadi icon-only rail (`lg:w-14`) tanpa teks terpotong
 *   atau overflow, sementara kontainer kanan (`flex-1 min-w-0`) otomatis melebar penuh.
 * - Lebar responsif diterapkan di akhir class list agar `className` pemanggil tidak menimpa mode ciut.
 */
export const SecondarySidebar: React.FC<SecondarySidebarProps> = ({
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
      className={`relative shrink-0 bg-[#0E1117] border border-white/[0.08] rounded-2xl shadow-[var(--shadow-luxury-card)] overflow-hidden select-none w-full lg:transition-[width] lg:duration-200 lg:ease-[cubic-bezier(0.22,1,0.36,1)] ${
        collapsed ? 'lg:w-14' : 'lg:w-56 xl:w-60'
      } ${sanitizedClassName}`}
    >
      {/* Header Sec-bar */}
      <div
        className={`h-11 border-b border-white/[0.08] flex items-center gap-2 relative ${
          collapsed ? 'px-2.5 lg:px-0 lg:justify-center' : 'px-3 justify-between'
        }`}
      >
        <div className={`min-w-0 flex-1 ${collapsed ? 'lg:hidden' : 'block'}`}>
          <p className="text-xs font-medium text-[#E8C670] truncate">{title}</p>
          {subtitle && (
            <p className="text-[11px] text-[#71717A] truncate leading-tight">{subtitle}</p>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          className="luxury-tactile w-8 h-8 rounded-lg flex items-center justify-center text-[#A1A1AA] hover:text-[#F3DC99] hover:bg-white/[0.06] cursor-pointer shrink-0"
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
          className={`p-2 grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-col gap-1 ${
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
                title={collapsed ? `${item.label}${item.badge !== undefined ? ` (${item.badge})` : ''}` : undefined}
                aria-label={item.label}
                className={`luxury-tactile relative h-10 rounded-lg flex items-center text-left cursor-pointer overflow-hidden disabled:opacity-40 disabled:cursor-not-allowed ${
                  collapsed
                    ? 'w-full px-2 gap-2 lg:w-10 lg:px-0 lg:gap-0 lg:justify-center'
                    : 'w-full px-2 gap-2'
                } ${
                  isActive
                    ? 'text-[#F3DC99]'
                    : 'text-[#A1A1AA] hover:text-[#F8FAFC] hover:bg-white/[0.04]'
                }`}
              >
                {/* Active Surface Step + Subtle Top Hairline */}
                <span
                  aria-hidden="true"
                  className={`absolute inset-0 rounded-lg bg-[#141821] border border-[#D4AF37]/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-opacity duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] z-0 ${
                    isActive ? 'opacity-100' : 'opacity-0'
                  }`}
                />

                {/* Active Gold Detent Bar (hanya saat expanded) */}
                <span
                  aria-hidden="true"
                  className={`absolute left-0 top-2 bottom-2 w-0.5 rounded-r-full bg-[#D4AF37] origin-center transition-[opacity,transform] duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] z-10 ${
                    isActive && !collapsed ? 'opacity-100 scale-y-100' : 'opacity-0 scale-y-0'
                  }`}
                />

                {item.icon && (
                  <span className="w-6 h-6 flex items-center justify-center shrink-0 relative z-10">
                    <FlaticonIcon
                      name={item.icon}
                      variant={isActive ? 'sr' : 'rr'}
                      size="md"
                      className={isActive ? 'text-[#E8C670]' : 'text-[#71717A]'}
                    />
                  </span>
                )}

                {showCollapsedDot && (
                  <span
                    aria-hidden="true"
                    className={`hidden lg:block absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full z-20 ${
                      COLLAPSED_DOT_CLASSES[item.badgeTone || 'waspada']
                    }`}
                  />
                )}

                <div
                  className={`min-w-0 flex-1 relative z-10 flex items-center justify-between gap-2 ${
                    collapsed ? 'lg:hidden' : 'flex'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium truncate leading-tight">{item.label}</p>
                    {item.description && (
                      <p className="text-[11px] text-[#71717A] truncate leading-tight mt-0.5">
                        {item.description}
                      </p>
                    )}
                  </div>

                  {item.metaText && (
                    <span
                      title={item.badgeTooltip}
                      className="text-[10px] text-[#71717A] font-normal tabular-nums shrink-0"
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
          <div className="border-t border-white/[0.08] bg-[#0B0D12]/80 text-[11px] text-[#A1A1AA] px-3 py-2.5 whitespace-nowrap">
            {footer}
          </div>
        )}
      </div>
    </aside>
  );
};
