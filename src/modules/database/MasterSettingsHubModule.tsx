import React, { useState } from 'react';
import { WorkspaceTab } from '../../stores/useTabStore';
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
  const [activeView, setActiveView] = useState<'setting' | 'excel' | 'vendor'>('setting');

  return (
    <div className="w-full">
      <div className="px-3 sm:px-5 lg:px-6 pt-4 flex flex-wrap items-center gap-2 border-b border-white/[0.08] bg-[#0E1117]">
        <button
          type="button"
          onClick={() => setActiveView('setting')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
            activeView === 'setting'
              ? 'border-[#D4AF37] text-[#F3DC99]'
              : 'border-transparent text-[#A1A1AA] hover:text-[#F8FAFC]'
          }`}
        >
          <FlaticonIcon name="settings-sliders" variant={activeView === 'setting' ? 'sr' : 'rr'} size="sm" />
          Setting Gudangku &amp; Jenis Aktivitas
        </button>
        <button
          type="button"
          onClick={() => setActiveView('excel')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
            activeView === 'excel'
              ? 'border-[#D4AF37] text-[#F3DC99]'
              : 'border-transparent text-[#A1A1AA] hover:text-[#F8FAFC]'
          }`}
        >
          <FlaticonIcon name="file-excel" variant={activeView === 'excel' ? 'sr' : 'rr'} size="sm" />
          Gabung Excel (Excel Activity)
        </button>
        <button
          type="button"
          onClick={() => setActiveView('vendor')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
            activeView === 'vendor'
              ? 'border-[#D4AF37] text-[#F3DC99]'
              : 'border-transparent text-[#A1A1AA] hover:text-[#F8FAFC]'
          }`}
        >
          <FlaticonIcon name="document" variant={activeView === 'vendor' ? 'sr' : 'rr'} size="sm" />
          Master Vendor
        </button>
      </div>

      <div className={activeView === 'setting' ? 'block' : 'hidden'}>
        <GudangkuSettingModule parentTab={parentTab} />
      </div>
      <div className={activeView === 'excel' ? 'block' : 'hidden'}>
        <GabungExcelModule parentTab={parentTab} />
      </div>
      <div className={activeView === 'vendor' ? 'block' : 'hidden'}>
        <MasterVendorModule parentTab={parentTab} />
      </div>
    </div>
  );
};
