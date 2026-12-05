import React, { useState } from 'react';
import { WorkspaceTab } from '../../stores/useTabStore';
import { MasterAssetModule } from './MasterAssetModule';
import { MasterToolModule } from './MasterToolModule';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';

interface Props {
  parentTab: WorkspaceTab;
}

/**
 * Hub Terpadu "6. Alat / Mesin": Master Mesin & Master Alat Kerja MTC dengan tab terpisah.
 */
export const MasterAssetToolHubModule: React.FC<Props> = ({ parentTab }) => {
  const [activeView, setActiveView] = useState<'mesin' | 'alat'>('mesin');

  return (
    <div className="w-full">
      <div className="px-3 sm:px-5 lg:px-6 pt-4 flex items-center gap-2 border-b border-white/[0.08] bg-[#0E1117]">
        <button
          type="button"
          onClick={() => setActiveView('mesin')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
            activeView === 'mesin'
              ? 'border-[#D4AF37] text-[#F3DC99]'
              : 'border-transparent text-[#A1A1AA] hover:text-[#F8FAFC]'
          }`}
        >
          <FlaticonIcon name="microchip" variant={activeView === 'mesin' ? 'sr' : 'rr'} size="sm" />
          Master Mesin
        </button>
        <button
          type="button"
          onClick={() => setActiveView('alat')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
            activeView === 'alat'
              ? 'border-[#D4AF37] text-[#F3DC99]'
              : 'border-transparent text-[#A1A1AA] hover:text-[#F8FAFC]'
          }`}
        >
          <FlaticonIcon name="tool-box" variant={activeView === 'alat' ? 'sr' : 'rr'} size="sm" />
          Master Alat Kerja MTC
        </button>
      </div>

      <div className={activeView === 'mesin' ? 'block' : 'hidden'}>
        <MasterAssetModule parentTab={parentTab} />
      </div>
      <div className={activeView === 'alat' ? 'block' : 'hidden'}>
        <MasterToolModule parentTab={parentTab} />
      </div>
    </div>
  );
};
