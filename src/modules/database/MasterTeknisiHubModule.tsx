import React, { useEffect } from 'react';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { canManageShiftSchedule } from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { usePersistedTabSection } from '../../hooks/usePersistedTabSection';
import { MasterTechnicianModule } from './MasterTechnicianModule';
import { AturShiftModule } from './AturShiftModule';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';

interface Props {
  parentTab: WorkspaceTab;
  initialSection?: 'list' | 'shift';
}

/**
 * Hub Terpadu "2. Teknisi & Shift": Manajemen Teknisi & Jam Operasional.
 */
export const MasterTeknisiHubModule: React.FC<Props> = ({
  parentTab,
  initialSection = 'list',
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const techPerm = useModulePermission('master_tech');
  const canViewList = techPerm.canViewSubMenu('list');
  const canEditShift = canManageShiftSchedule(currentUser?.role) && techPerm.canViewSubMenu('shift');
  const [activeView, setActiveView] = usePersistedTabSection<'list' | 'shift'>(
    parentTab.id,
    initialSection === 'shift' && canEditShift ? 'shift' : canViewList ? 'list' : 'shift',
    ['list', 'shift'] as const
  );

  useEffect(() => {
    if (activeView === 'list' && !canViewList && canEditShift) setActiveView('shift');
    else if (activeView === 'shift' && !canEditShift && canViewList) setActiveView('list');
  }, [activeView, canViewList, canEditShift]);

  return (
    <div className="w-full">
      <div className="px-3 sm:px-5 lg:px-6 pt-4 flex items-center gap-2 border-b border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#152033]">
        {canViewList && (
          <button
            type="button"
            onClick={() => setActiveView('list')}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
              activeView === 'list'
                ? 'border-amber-500 dark:border-[#f59e0b] text-amber-800 dark:text-amber-300'
                : 'border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
            }`}
          >
            <FlaticonIcon name="users" variant={activeView === 'list' ? 'sr' : 'rr'} size="sm" />
            Teknisi
          </button>
        )}
        {canEditShift && (
          <button
            type="button"
            onClick={() => setActiveView('shift')}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
              activeView === 'shift'
                ? 'border-amber-500 dark:border-[#f59e0b] text-amber-800 dark:text-amber-300'
                : 'border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
            }`}
          >
            <FlaticonIcon name="clock" variant={activeView === 'shift' ? 'sr' : 'rr'} size="sm" />
            Jam Operasional
          </button>
        )}
      </div>

      {canViewList && (
        <div className={activeView === 'list' ? 'block' : 'hidden'}>
          <MasterTechnicianModule parentTab={parentTab} />
        </div>
      )}
      {canEditShift && (
        <div className={activeView === 'shift' ? 'block' : 'hidden'}>
          <AturShiftModule />
        </div>
      )}
    </div>
  );
};
