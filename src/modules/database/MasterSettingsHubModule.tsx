import React, { useEffect } from 'react';
import { WorkspaceTab } from '../../stores/useTabStore';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { usePersistedTabSection } from '../../hooks/usePersistedTabSection';
import { GudangkuSettingModule } from './GudangkuSettingModule';
import { GabungExcelModule } from './GabungExcelModule';
import { MasterVendorModule } from './MasterVendorModule';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';

interface Props {
  parentTab: WorkspaceTab;
}

/**
 * Hub Terpadu "7. Pengaturan Data": Setting Gudangku & Aktivitas, Gabung Excel, & Master Vendor.
 */
export const MasterSettingsHubModule: React.FC<Props> = ({ parentTab }) => {
  const setPerm = useModulePermission('gdk_setting');
  const canSetting = setPerm.canViewSubMenu('setting');
  const canExcel = setPerm.canViewSubMenu('excel');
  const canVendor = setPerm.canViewSubMenu('vendor');

  const [activeView, setActiveView] = usePersistedTabSection<'setting' | 'excel' | 'vendor'>(
    parentTab.id,
    'setting',
    ['setting', 'excel', 'vendor'] as const
  );

  useEffect(() => {
    const allowed: Array<'setting' | 'excel' | 'vendor'> = [
      ...(canSetting ? (['setting'] as const) : []),
      ...(canExcel ? (['excel'] as const) : []),
      ...(canVendor ? (['vendor'] as const) : []),
    ];
    if (allowed.length > 0 && !allowed.includes(activeView)) {
      setActiveView(allowed[0]);
    }
  }, [canSetting, canExcel, canVendor, activeView]);

  return (
    <div className="w-full">
      <div className="px-3 sm:px-5 lg:px-6 pt-4 flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#152033]">
        {canSetting && (
          <button
            type="button"
            onClick={() => setActiveView('setting')}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
              activeView === 'setting'
                ? 'border-amber-500 dark:border-[#f59e0b] text-amber-800 dark:text-amber-300'
                : 'border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
            }`}
          >
            <FlaticonIcon name="settings-sliders" variant={activeView === 'setting' ? 'sr' : 'rr'} size="sm" />
            Setting Gudangku &amp; Jenis Aktivitas
          </button>
        )}
        {canExcel && (
          <button
            type="button"
            onClick={() => setActiveView('excel')}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
              activeView === 'excel'
                ? 'border-amber-500 dark:border-[#f59e0b] text-amber-800 dark:text-amber-300'
                : 'border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
            }`}
          >
            <FlaticonIcon name="file-excel" variant={activeView === 'excel' ? 'sr' : 'rr'} size="sm" />
            Gabung Excel (Excel Activity)
          </button>
        )}
        {canVendor && (
          <button
            type="button"
            onClick={() => setActiveView('vendor')}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
              activeView === 'vendor'
                ? 'border-amber-500 dark:border-[#f59e0b] text-amber-800 dark:text-amber-300'
                : 'border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
            }`}
          >
            <FlaticonIcon name="document" variant={activeView === 'vendor' ? 'sr' : 'rr'} size="sm" />
            Master Vendor
          </button>
        )}
      </div>

      {canSetting && (
        <div className={activeView === 'setting' ? 'block' : 'hidden'}>
          <GudangkuSettingModule parentTab={parentTab} />
        </div>
      )}
      {canExcel && (
        <div className={activeView === 'excel' ? 'block' : 'hidden'}>
          <GabungExcelModule parentTab={parentTab} />
        </div>
      )}
      {canVendor && (
        <div className={activeView === 'vendor' ? 'block' : 'hidden'}>
          <MasterVendorModule parentTab={parentTab} />
        </div>
      )}
    </div>
  );
};
