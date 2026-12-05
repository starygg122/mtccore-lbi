import React from 'react';

export type FlaticonVariant = 'rr' | 'sr';

export type FlaticonSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';

export type FlaticonName =
  | 'apps'
  | 'dashboard-panel'
  | 'wrench-simple'
  | 'tool-box'
  | 'calendar-check'
  | 'boxes'
  | 'package'
  | 'thermometer-half'
  | 'map-marker'
  | 'microchip'
  | 'shield-check'
  | 'shield-exclamation'
  | 'sidebar'
  | 'sidebar-flip'
  | 'settings-sliders'
  | 'pulse'
  | 'layers'
  | 'thumbtack'
  | 'triangle-warning'
  | 'disk'
  | 'file-excel'
  | 'aperture'
  | 'camera'
  | 'clock'
  | 'user-add'
  | 'key'
  | 'lock'
  | 'unlock'
  | 'user'
  | 'users'
  | 'sign-out-alt'
  | 'eye'
  | 'eye-crossed'
  | 'plus'
  | 'plus-small'
  | 'cross'
  | 'cross-small'
  | 'check'
  | 'check-circle'
  | 'circle'
  | 'list'
  | 'edit'
  | 'search'
  | 'trash'
  | 'refresh'
  | 'bell'
  | 'bulb'
  | 'document'
  | 'chart-histogram'
  | 'shopping-cart'
  | 'database'
  | 'qrcode'
  | 'print'
  | 'clipboard-list-check'
  | 'memo-pad'
  | 'time-past'
  | 'broom'
  | 'stethoscope'
  | 'drafting-compass'
  | 'angle-small-right'
  | 'angle-small-down'
  | 'angle-small-left'
  | 'arrow-right'
  | 'arrow-left'
  | 'arrow-up-right'
  | (string & {});

const SIZE_CLASSES: Record<FlaticonSize, string> = {
  xs: 'text-[11px] w-3 h-3',
  sm: 'text-[13px] w-3.5 h-3.5',
  md: 'text-[15px] w-4 h-4',
  lg: 'text-[18px] w-5 h-5',
  xl: 'text-[22px] w-6 h-6',
  '2xl': 'text-[28px] w-8 h-8',
};

interface FlaticonIconProps {
  name: FlaticonName;
  variant?: FlaticonVariant;
  size?: FlaticonSize;
  spin?: boolean;
  className?: string;
  title?: string;
}

/**
 * Komponen standar ikon proyek berbasis Flaticon UIcons (`@flaticon/flaticon-uicons`).
 * - `rr`: Regular Rounded (outline bersih untuk state default)
 * - `sr`: Solid Rounded (isi penuh untuk state aktif & badge ikonik)
 */
export const FlaticonIcon: React.FC<FlaticonIconProps> = ({
  name,
  variant = 'rr',
  size = 'md',
  spin = false,
  className = '',
  title,
}) => {
  return (
    <i
      aria-hidden="true"
      title={title}
      className={`fi fi-${variant}-${name} inline-flex items-center justify-center leading-none shrink-0 select-none ${
        SIZE_CLASSES[size]
      } ${spin ? 'animate-spin' : ''} ${className}`}
    />
  );
};
