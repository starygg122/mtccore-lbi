import React from 'react';
import type { WorkspaceTab } from '../../stores/useTabStore';
import { LayoutLbiModule } from './LayoutLbiModule';
import type { LbiAreaKey, LbiLayerKey } from './lbiConstants';

interface LayoutWebCadModuleProps {
  parentTab: WorkspaceTab;
  initialAreaKey?: LbiAreaKey;
  initialLayerKey?: LbiLayerKey;
}

/**
 * Pintu masuk dari `Layout LBI -> Edit Layout Web-CAD`:
 * Membuka modul terpadu Layout LBI langsung dalam mode Edit Layout Web-CAD (Admin & Super Admin).
 */
export const LayoutWebCadModule: React.FC<LayoutWebCadModuleProps> = ({
  parentTab,
  initialAreaKey = 'lbi1',
  initialLayerKey = 'penerangan',
}) => {
  return (
    <LayoutLbiModule
      parentTab={parentTab}
      initialMode="cad"
      initialAreaKey={initialAreaKey}
      initialLayerKey={initialLayerKey}
    />
  );
};
