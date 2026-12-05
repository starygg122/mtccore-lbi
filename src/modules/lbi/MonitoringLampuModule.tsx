import React from 'react';
import type { WorkspaceTab } from '../../stores/useTabStore';
import { LayoutLbiModule } from './LayoutLbiModule';
import type { LbiAreaKey, LbiLayerKey } from './lbiConstants';

interface MonitoringLampuModuleProps {
  parentTab: WorkspaceTab;
  initialAreaKey?: LbiAreaKey;
  initialLayerKey?: LbiLayerKey;
}

/**
 * Pintu masuk dari `Rutinitas MTC -> Monitoring Lampu`:
 * Membuka modul terpadu Layout LBI langsung dalam Mode Inspeksi Lapangan.
 */
export const MonitoringLampuModule: React.FC<MonitoringLampuModuleProps> = ({
  parentTab,
  initialAreaKey = 'lbi1',
  initialLayerKey = 'penerangan',
}) => {
  return (
    <LayoutLbiModule
      parentTab={parentTab}
      initialMode="inspect"
      initialAreaKey={initialAreaKey}
      initialLayerKey={initialLayerKey}
    />
  );
};
