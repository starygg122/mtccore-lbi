import React, { useState } from 'react';
import { useTabStore, type WorkspaceTab } from '../../stores/useTabStore';
import { isAdminOrSuper, isSuperAdmin } from '../../lib/rbac';
import { usePendingDevicesCount } from '../../hooks/useShiftSecurityQueries';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { DeviceAndTokenPanel } from './settings/DeviceAndTokenPanel';
import { AccountAndDeviceAssignPanel } from './settings/AccountAndDeviceAssignPanel';
import { WifiGeofenceSecurityPanel } from './settings/WifiGeofenceSecurityPanel';
import { AccessLogsAndUtilitiesPanel } from './settings/AccessLogsAndUtilitiesPanel';

export type SystemSettingsSectionId =
  | 'devices'
  | 'accounts'
  | 'security'
  | 'logs_utils';

interface SystemAndAccountSettingsProps {
  initialSection?: SystemSettingsSectionId;
  parentTab?: WorkspaceTab;
}

export const SystemAndAccountSettings: React.FC<SystemAndAccountSettingsProps> = ({
  initialSection = 'accounts',
  parentTab,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const isAdmin = isAdminOrSuper(currentUser?.role);
  const isSA = isSuperAdmin(currentUser?.role);

  const { data: pendingCount = 0 } = usePendingDevicesCount(isSA);

  const resolvedDefault: SystemSettingsSectionId =
    !isSA && (initialSection === 'devices' || initialSection === 'security')
      ? 'accounts'
      : initialSection;

  const [activeSectionState, setActiveSectionState] = useState<{
    sourceDefault: SystemSettingsSectionId;
    section: SystemSettingsSectionId;
  }>({ sourceDefault: resolvedDefault, section: resolvedDefault });
  const activeSection =
    activeSectionState.sourceDefault === resolvedDefault
      ? activeSectionState.section
      : resolvedDefault;

  const [visitedSections, setVisitedSections] = useState<Record<SystemSettingsSectionId, boolean>>({
    devices: resolvedDefault === 'devices',
    accounts: resolvedDefault === 'accounts',
    security: resolvedDefault === 'security',
    logs_utils: resolvedDefault === 'logs_utils',
  });
  const [secCollapsed, setSecCollapsed] = useState(false);

  const handleSelectSection = (id: SystemSettingsSectionId) => {
    setActiveSectionState({ sourceDefault: resolvedDefault, section: id });
    setVisitedSections((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  };

  if (!isAdmin) {
    return (
      <div className="p-5">
        <div className="bg-white dark:bg-[#152033] rounded-xl border border-red-500/35 p-5 text-xs text-red-700 dark:text-red-300 font-medium">
          Akses ditolak. Khusus Admin dan Super Admin.
        </div>
      </div>
    );
  }

  const secItems: SecBarItem[] = [
    ...(isSA
      ? [
          {
            id: 'devices',
            label: 'Perangkat & Token Teknisi',
            icon: 'microchip' as const,
            badge: pendingCount > 0 ? pendingCount : undefined,
            badgeTone: 'kritis' as const,
          },
        ]
      : []),
    {
      id: 'accounts',
      label: 'Manajemen Akun & Device',
      icon: 'users',
    },
    ...(isSA
      ? [
          {
            id: 'security',
            label: 'WiFi Kantor & Geofencing',
            icon: 'shield-check' as const,
          },
        ]
      : []),
    {
      id: 'logs_utils',
      label: 'Log Akses & Utilitas Sistem',
      icon: 'settings-sliders',
    },
  ];

  return (
    <div className="w-full px-4 sm:px-5 py-4 pb-10">
      <div className="flex flex-col lg:flex-row items-start gap-4">
        <SecondarySidebar
          title="Sistem & Akun"
          items={secItems}
          activeItemId={activeSection}
          onSelect={(id) => handleSelectSection(id as SystemSettingsSectionId)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((p) => !p)}
        />

        <div className="flex-1 min-w-0 w-full">
          {(visitedSections.devices || activeSection === 'devices') && isSA && (
            <div className={activeSection === 'devices' ? 'block' : 'hidden'}>
              <DeviceAndTokenPanel />
            </div>
          )}
          {(visitedSections.accounts || activeSection === 'accounts') && (
            <div className={activeSection === 'accounts' ? 'block' : 'hidden'}>
              <AccountAndDeviceAssignPanel />
            </div>
          )}
          {(visitedSections.security || activeSection === 'security') && isSA && (
            <div className={activeSection === 'security' ? 'block' : 'hidden'}>
              <WifiGeofenceSecurityPanel />
            </div>
          )}
          {(visitedSections.logs_utils || activeSection === 'logs_utils') && (
            <div className={activeSection === 'logs_utils' ? 'block' : 'hidden'}>
              <AccessLogsAndUtilitiesPanel parentTab={parentTab} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
