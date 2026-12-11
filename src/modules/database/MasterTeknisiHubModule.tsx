import React, { useState } from 'react';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { canManageShiftSchedule } from '../../lib/rbac';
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
  const { currentUser } = useTabStore();
  const canEditShift = canManageShiftSchedule(currentUser?.role);
  const [activeView, setActiveView] = useState<'list' | 'shift'>(
    initialSection === 'shift' && canEditShift ? 'shift' : 'list'
  );

  return (
    <div className="w-full">
      <div className="px-3 sm:px-5 lg:px-6 pt-4 flex items-center gap-2 border-b border-white/[0.08] bg-[#0E1117]">
        <button
          type="button"
          onClick={() => setActiveView('list')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
            activeView === 'list'
              ? 'border-[#D4AF37] text-[#F3DC99]'
              : 'border-transparent text-[#A1A1AA] hover:text-[#F8FAFC]'
          }`}
        >
          <FlaticonIcon name="users" variant={activeView === 'list' ? 'sr' : 'rr'} size="sm" />
          Teknisi
        </button>
        {canEditShift && (
          <button
            type="button"
            onClick={() => setActiveView('shift')}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
              activeView === 'shift'
                ? 'border-[#D4AF37] text-[#F3DC99]'
                : 'border-transparent text-[#A1A1AA] hover:text-[#F8FAFC]'
            }`}
          >
            <FlaticonIcon name="clock" variant={activeView === 'shift' ? 'sr' : 'rr'} size="sm" />
            Jam Operasional
          </button>
        )}
      </div>

      <div className={activeView === 'list' ? 'block' : 'hidden'}>
        <MasterTechnicianModule parentTab={parentTab} />
      </div>
      {canEditShift && (
        <div className={activeView === 'shift' ? 'block' : 'hidden'}>
          <AturShiftModule />
        </div>
      )}
    </div>
  );
};
