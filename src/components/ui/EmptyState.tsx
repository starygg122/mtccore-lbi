import React from 'react';
import { FlaticonIcon, type FlaticonName } from './FlaticonIcon';
import { TactileButton } from './MotionPrimitives';

interface EmptyStateProps {
  icon?: FlaticonName;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  actionIcon?: FlaticonName;
  className?: string;
}

/**
 * Tampilan keadaan kosong bergaya Dark Luxury Obsidian.
 */
export const EmptyState: React.FC<EmptyStateProps> = ({
  icon = 'layers',
  title,
  description,
  actionLabel,
  onAction,
  actionIcon = 'plus',
  className = '',
}) => {
  return (
    <div
      className={`bg-[#0E1117] rounded-2xl border border-dashed border-white/[0.14] p-8 text-center flex flex-col items-center justify-center gap-2.5 shadow-[var(--shadow-luxury-card)] ${className}`}
    >
      <div className="w-11 h-11 rounded-2xl bg-[#D4AF37]/12 border border-[#D4AF37]/25 text-[#E8C670] flex items-center justify-center">
        <FlaticonIcon name={icon} variant="rr" size="xl" />
      </div>
      <div className="space-y-1 max-w-md">
        <h3 className="text-sm font-bold text-[#F8FAFC]">{title}</h3>
        {description && <p className="text-xs text-[#A1A1AA] leading-relaxed">{description}</p>}
      </div>
      {actionLabel && onAction && (
        <TactileButton
          variant="gold"
          onClick={onAction}
          icon={actionIcon}
          iconSize="xs"
          className="mt-1 px-4 py-2 text-xs"
        >
          {actionLabel}
        </TactileButton>
      )}
    </div>
  );
};
