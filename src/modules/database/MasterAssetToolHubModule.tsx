import React, { useEffect, useState } from 'react';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { MasterAssetModule } from './MasterAssetModule';
import { MasterToolModule } from './MasterToolModule';
import { MasterInitialModule } from './MasterInitialModule';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';

interface Props {
  parentTab: WorkspaceTab;
}

/**
 * Hub Terpadu "5. Alat / Mesin": Master Mesin, Master Inisial Mesin, & Master Alat Kerja MTC.
 */
export const MasterAssetToolHubModule: React.FC<Props> = ({ parentTab }) => {
  const assetPerm = useModulePermission('master_asset');
  const canMesin = assetPerm.canViewSubMenu('mesin');
  const canInisial = assetPerm.canViewSubMenu('inisial');
  const canAlat = assetPerm.canViewSubMenu('alat');

  const [selectedView, setSelectedView] = useState<'mesin' | 'inisial' | 'alat'>('mesin');
  const pendingAssetCardId = useTabStore((s) => s.pendingAssetCardId);
  const activeView = pendingAssetCardId && canMesin ? 'mesin' : selectedView;
  const setActiveView = setSelectedView;

  useEffect(() => {
    const allowed: Array<'mesin' | 'inisial' | 'alat'> = [
      ...(canMesin ? (['mesin'] as const) : []),
      ...(canInisial ? (['inisial'] as const) : []),
      ...(canAlat ? (['alat'] as const) : []),
    ];
    if (allowed.length > 0 && !allowed.includes(selectedView)) {
      setSelectedView(allowed[0]);
    }
  }, [canMesin, canInisial, canAlat, selectedView]);

  return (
    <div className="w-full">
      <div className="px-3 sm:px-5 lg:px-6 pt-4 flex flex-wrap items-center gap-2 border-b border-white/[0.08] bg-[#0E1117]">
        {canMesin && (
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
        )}
        {canInisial && (
          <button
            type="button"
            onClick={() => setActiveView('inisial')}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
              activeView === 'inisial'
                ? 'border-[#D4AF37] text-[#F3DC99]'
                : 'border-transparent text-[#A1A1AA] hover:text-[#F8FAFC]'
            }`}
          >
            <FlaticonIcon name="tags" variant={activeView === 'inisial' ? 'sr' : 'rr'} size="sm" />
            Master Inisial Mesin
          </button>
        )}
        {canAlat && (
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
        )}
      </div>

      {canMesin && (
        <div className={activeView === 'mesin' ? 'block' : 'hidden'}>
          <MasterAssetModule parentTab={parentTab} />
        </div>
      )}
      {canInisial && (
        <div className={activeView === 'inisial' ? 'block' : 'hidden'}>
          <MasterInitialModule />
        </div>
      )}
      {canAlat && (
        <div className={activeView === 'alat' ? 'block' : 'hidden'}>
          <MasterToolModule parentTab={parentTab} />
        </div>
      )}
    </div>
  );
};
