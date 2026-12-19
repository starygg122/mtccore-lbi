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

export const EmptyState: React.FC<EmptyStateProps> = React.memo(
  ({
    icon = 'layers',
    title,
    description,
    actionLabel,
    onAction,
    actionIcon = 'plus',
    className = '',
  }) => (
    <div
      className={`bg-white dark:bg-[#152033] rounded-xl border border-dashed border-slate-300 dark:border-slate-700/80 p-6 text-center flex flex-col items-center justify-center gap-2 ${className}`}
    >
      <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 flex items-center justify-center">
        <FlaticonIcon name={icon} variant="rr" size="lg" />
      </div>
      <div className="space-y-0.5 max-w-sm">
        <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">{title}</h3>
        {description && (
          <p className="text-[11px] text-[#475569] dark:text-slate-400 leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {actionLabel && onAction && (
        <TactileButton
          variant="gold"
          onClick={onAction}
          icon={actionIcon}
          iconSize="xs"
          className="mt-1 px-3.5 py-1.5 text-xs"
        >
          {actionLabel}
        </TactileButton>
      )}
    </div>
  )
);

EmptyState.displayName = 'EmptyState';
