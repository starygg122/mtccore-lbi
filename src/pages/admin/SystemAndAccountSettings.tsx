import React, { useEffect, useState } from 'react';
import { useTabStore, type WorkspaceTab } from '../../stores/useTabStore';
import { isAdminOrSuper, isSuperAdmin } from '../../lib/rbac';
import { usePendingDevicesCount } from '../../hooks/useShiftSecurityQueries';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { DeviceAndTokenPanel } from './settings/DeviceAndTokenPanel';
import { AccountAndDeviceAssignPanel } from './settings/AccountAndDeviceAssignPanel';
import { ShiftRulesConfigPanel } from './settings/ShiftRulesConfigPanel';
import { WifiGeofenceSecurityPanel } from './settings/WifiGeofenceSecurityPanel';
import { AccessLogsAndUtilitiesPanel } from './settings/AccessLogsAndUtilitiesPanel';

export type SystemSettingsSectionId =
  | 'devices'
  | 'accounts'
  | 'shift_rules'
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

  const [activeSection, setActiveSection] = useState<SystemSettingsSectionId>(resolvedDefault);
  const [secCollapsed, setSecCollapsed] = useState(false);

  useEffect(() => {
    setActiveSection(resolvedDefault);
  }, [resolvedDefault]);

  if (!isAdmin) {
    return (
      <div className="p-6">
        <div className="bg-[#0E1117] rounded-2xl border border-red-500/35 p-6 text-xs text-red-200 font-medium">
          Akses ditolak. Pengaturan Sistem &amp; Akun hanya dapat diakses oleh Admin &amp; Super Admin.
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
            description: 'Antrean PENDING & Device Label',
            icon: 'microchip' as const,
            badge: pendingCount > 0 ? pendingCount : undefined,
            badgeTone: 'kritis' as const,
          },
        ]
      : []),
    {
      id: 'accounts',
      label: 'Manajemen Akun & Device',
      description: 'User, Role, Password & Binding',
      icon: 'users',
    },
    {
      id: 'shift_rules',
      label: 'Operasional Shift (3 Zona)',
      description: 'Jam Kerja, Input, Extends & Slot',
      icon: 'clock',
    },
    ...(isSA
      ? [
          {
            id: 'security',
            label: 'WiFi Kantor & Geofencing',
            description: '3 Saklar Lock, IP & Radius LBI',
            icon: 'shield-check' as const,
          },
        ]
      : []),
    {
      id: 'logs_utils',
      label: 'Log Akses & Utilitas Sistem',
      description: 'Audit IP/GPS, UOM, Backup & Health',
      icon: 'settings-sliders',
    },
  ];

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20">
      <div className="flex flex-col lg:flex-row items-start gap-5">
        <SecondarySidebar
          title="Sistem & Akun"
          subtitle="5 Sub-Menu Terpusat"
          items={secItems}
          activeItemId={activeSection}
          onSelect={(id) => setActiveSection(id as SystemSettingsSectionId)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((p) => !p)}
          layoutIdPrefix="sys-account-settings-secbar"
        />

        <div className="flex-1 min-w-0 w-full">
          {activeSection === 'devices' && isSA && <DeviceAndTokenPanel />}
          {activeSection === 'accounts' && <AccountAndDeviceAssignPanel />}
          {activeSection === 'shift_rules' && <ShiftRulesConfigPanel />}
          {activeSection === 'security' && isSA && <WifiGeofenceSecurityPanel />}
          {activeSection === 'logs_utils' && (
            <AccessLogsAndUtilitiesPanel parentTab={parentTab} />
          )}
        </div>
      </div>
    </div>
  );
};
