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
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  secondaryActionIcon?: FlaticonName;
  compact?: boolean;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = React.memo(
  ({
    icon = 'layers',
    title,
    description,
    actionLabel,
    onAction,
    actionIcon = 'plus',
    secondaryActionLabel,
    onSecondaryAction,
    secondaryActionIcon = 'refresh',
    compact = false,
    className = '',
  }) => (
    <div
      className={`bg-white dark:bg-[#152033] rounded-xl border border-dashed border-slate-300 dark:border-slate-700/80 ${
        compact ? 'p-5' : 'px-6 py-8'
      } text-center flex flex-col items-center justify-center gap-2.5 shadow-[var(--shadow-luxury-card)] ${className}`}
    >
      <div className="w-11 h-11 rounded-xl bg-slate-100/90 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/80 text-slate-500 dark:text-slate-400 flex items-center justify-center shadow-2xs">
        <FlaticonIcon name={icon} variant="rr" size="lg" />
      </div>
      <div className="space-y-1 max-w-md">
        <h3 className="text-xs sm:text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
          {title}
        </h3>
        {description && (
          <p className="text-[11px] sm:text-xs text-[#475569] dark:text-slate-400 leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {(actionLabel && onAction) || (secondaryActionLabel && onSecondaryAction) ? (
        <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
          {secondaryActionLabel && onSecondaryAction && (
            <TactileButton
              variant="secondary"
              onClick={onSecondaryAction}
              icon={secondaryActionIcon}
              iconSize="xs"
              className="px-3.5 py-1.5 text-xs"
            >
              {secondaryActionLabel}
            </TactileButton>
          )}
          {actionLabel && onAction && (
            <TactileButton
              variant="gold"
              onClick={onAction}
              icon={actionIcon}
              iconSize="xs"
              className="px-3.5 py-1.5 text-xs"
            >
              {actionLabel}
            </TactileButton>
          )}
        </div>
      ) : null}
    </div>
  )
);

EmptyState.displayName = 'EmptyState';
