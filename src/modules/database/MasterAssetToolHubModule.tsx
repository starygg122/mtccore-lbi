import React, { useState } from 'react';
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
  const [lastNavToken, setLastNavToken] = useState<string>('');
  const pendingAssetCardId = useTabStore((s) => s.pendingAssetCardId);
  const pendingAssetFilter = useTabStore((s) => s.pendingAssetFilter);

  // Sinkronisasi instan saat render (sebelum child effect jalan) agar perpindahan ke sub-tab
  // Master Mesin permanen, bebas flicker, dan tidak pernah ter-override oleh child consumption.
  const currentNavToken = pendingAssetFilter
    ? `filter:${pendingAssetFilter.nonce}`
    : pendingAssetCardId
      ? `card:${pendingAssetCardId}`
      : '';
  if (currentNavToken && currentNavToken !== lastNavToken) {
    setLastNavToken(currentNavToken);
    if (canMesin && selectedView !== 'mesin') {
      setSelectedView('mesin');
    }
  }

  const allowed: Array<'mesin' | 'inisial' | 'alat'> = [
    ...(canMesin ? (['mesin'] as const) : []),
    ...(canInisial ? (['inisial'] as const) : []),
    ...(canAlat ? (['alat'] as const) : []),
  ];
  const activeView: 'mesin' | 'inisial' | 'alat' =
    allowed.length > 0 && !allowed.includes(selectedView) ? allowed[0] : selectedView;
  const setActiveView = setSelectedView;

  return (
    <div className="w-full">
      <div className="px-3 sm:px-5 lg:px-6 pt-4 flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#152033]">
        {canMesin && (
          <button
            type="button"
            onClick={() => setActiveView('mesin')}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
              activeView === 'mesin'
                ? 'border-amber-500 dark:border-[#f59e0b] text-amber-800 dark:text-amber-300'
                : 'border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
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
                ? 'border-amber-500 dark:border-[#f59e0b] text-amber-800 dark:text-amber-300'
                : 'border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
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
                ? 'border-amber-500 dark:border-[#f59e0b] text-amber-800 dark:text-amber-300'
                : 'border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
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
