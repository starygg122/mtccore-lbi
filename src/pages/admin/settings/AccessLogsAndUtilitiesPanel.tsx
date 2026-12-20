import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { useDeviceAccessLogs } from '../../../hooks/useShiftSecurityQueries';
import { formatWibDateTimeLabel } from '../../../utils/deviceAndLocationGuard';
import { useTabStore, type WorkspaceTab } from '../../../stores/useTabStore';
import { isAdminOrSuper, isSuperAdmin } from '../../../lib/rbac';
import { SystemSettingsModule } from '../../../modules/system/SystemSettingsModule';
import { AuditLogModule } from '../../../modules/system/AuditLogModule';
import { BackupRestoreModule } from '../../../modules/system/BackupRestoreModule';
import { LogBackupGridModule } from '../../../modules/system/LogBackupGridModule';
import { DataHealthModule } from '../../../modules/system/DataHealthModule';
import { DatabaseMigrationModule } from '../../../modules/system/DatabaseMigrationModule';
import { FlaticonIcon } from '../../../components/ui/FlaticonIcon';
import { TactileButton } from '../../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { SearchableSelect } from '../../../components/ui/SearchableSelect';
import { SkeletonTableRows } from '../../../components/ui/SkeletonShimmer';
import { PmSortableTh } from '../../../components/maintenance/PmSortableHeader';
import {
  applySortDirection,
  naturalCompare,
  toggleSortState,
  type SortDirection,
  type TableSortState,
} from '../../../utils/pmNaturalSort';

type UtilitySubTab =
  | 'access_logs'
  | 'sys_settings'
  | 'audit'
  | 'backup'
  | 'logs_grid'
  | 'health'
  | 'migration';

interface AccessLogsAndUtilitiesPanelProps {
  parentTab?: WorkspaceTab;
}

export const AccessLogsAndUtilitiesPanel: React.FC<AccessLogsAndUtilitiesPanelProps> = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const canView = isAdminOrSuper(currentUser?.role);
  const isSA = isSuperAdmin(currentUser?.role);

  const [activeTab, setActiveTab] = useState<UtilitySubTab>('access_logs');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortState, setSortState] = useState<
    TableSortState<'time' | 'account' | 'token' | 'ip' | 'status'> | null
  >(null);

  const handleSort = (
    key: 'time' | 'account' | 'token' | 'ip' | 'status',
    dir?: SortDirection
  ) => {
    setSortState((prev) => toggleSortState(prev, key, dir));
  };

  const { data: logs = [], isLoading } = useDeviceAccessLogs(300);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = logs.filter((l) => {
      if (statusFilter !== 'all' && l.access_status !== statusFilter) return false;
      if (!q) return true;
      return (
        l.device_token.toLowerCase().includes(q) ||
        (l.user_email || '').toLowerCase().includes(q) ||
        (l.user_role || '').toLowerCase().includes(q) ||
        (l.ip_address || '').toLowerCase().includes(q) ||
        l.access_status.toLowerCase().includes(q)
      );
    });
    if (!sortState) return list;
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortState.key === 'time') {
        cmp = naturalCompare(a.created_at || '', b.created_at || '');
      } else if (sortState.key === 'account') {
        cmp = naturalCompare(
          `${a.user_email || ''} ${a.user_role || ''}`,
          `${b.user_email || ''} ${b.user_role || ''}`
        );
      } else if (sortState.key === 'token') {
        cmp = naturalCompare(a.device_token || '', b.device_token || '');
      } else if (sortState.key === 'ip') {
        cmp = naturalCompare(a.ip_address || '', b.ip_address || '');
      } else if (sortState.key === 'status') {
        cmp = naturalCompare(a.access_status || '', b.access_status || '');
      }
      return applySortDirection(cmp, sortState.dir);
    });
  }, [logs, search, statusFilter, sortState]);

  const uniqueStatuses = useMemo(
    () => Array.from(new Set(logs.map((l) => l.access_status))).sort(),
    [logs]
  );

  if (!canView) {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#152033] border border-red-500/35 p-6 text-xs text-red-700 dark:text-red-300">
        Akses ditolak. Log Akses &amp; Utilitas Sistem hanya untuk Admin &amp; Super Admin.
      </div>
    );
  }

  const handleExportLogs = () => {
    const rows = filteredLogs.map((l) => ({
      Waktu: formatWibDateTimeLabel(l.created_at),
      Token: l.device_token,
      Akun: l.user_email || '-',
      Role: l.user_role || '-',
      IP: l.ip_address || '-',
      GPS: l.gps_coords ? `${l.gps_coords.lat}, ${l.gps_coords.lng}` : '-',
      Status: l.access_status,
      Device: l.user_agent || '-',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'DeviceAccessLogs');
    XLSX.writeFile(wb, `MTCCore_Device_Access_Logs_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-5 space-y-4">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-700 dark:text-[#38bdf8]">
            Sub-Menu 4 · Audit Akses &amp; Utilitas Terintegrasi
          </span>
          <h2 className="text-lg font-bold text-[#0f172a] dark:text-[#f8fafc] mt-0.5">
            Log Akses &amp; Utilitas Sistem
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
            Pantau riwayat percobaan login/IP/GPS perangkat serta kelola parameter umum, audit log, backup, dan kesehatan data.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 border-t border-slate-200 dark:border-slate-700/60 pt-3">
          {[
            { id: 'access_logs' as const, label: 'Log Akses Perangkat', show: true },
            { id: 'sys_settings' as const, label: 'Pengaturan Umum Aplikasi', show: isSA },
            { id: 'audit' as const, label: 'Audit Log Sistem', show: true },
            { id: 'backup' as const, label: 'Backup & Restore', show: isSA },
            { id: 'logs_grid' as const, label: 'Log & Backup Grid', show: true },
            { id: 'health' as const, label: 'Kesehatan Data', show: true },
            { id: 'migration' as const, label: 'Migrasi Database', show: isSA },
          ]
            .filter((t) => t.show)
            .map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer border transition-colors ${
                  activeTab === t.id
                    ? 'bg-[#f59e0b] border-[#f59e0b] text-[#0f172a]'
                    : 'bg-slate-50 dark:bg-[#0f172a] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
        </div>
      </div>

      {activeTab === 'access_logs' && (
        <div className="rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative w-full sm:w-64">
                <FlaticonIcon
                  name="search"
                  size="sm"
                  className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5 pointer-events-none"
                />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari token, email, IP, status..."
                  className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
                />
              </div>
              <SearchableSelect
                value={statusFilter}
                onChange={(val) => setStatusFilter(val)}
                className="luxury-input px-3 py-2 rounded-xl text-xs"
              >
                <option value="all">Semua Status ({logs.length})</option>
                {uniqueStatuses.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <TactileButton
              variant="obsidian"
              onClick={handleExportLogs}
              icon="file-excel"
              iconVariant="sr"
              className="px-3.5 py-2 text-xs"
            >
              Ekspor Excel
            </TactileButton>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#0f172a] border-b border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 uppercase text-[11px]">
                  <PmSortableTh
                    label="Waktu (WIB)"
                    sortKey="time"
                    activeSort={sortState}
                    onSort={handleSort}
                    className="py-3 px-4"
                  />
                  <PmSortableTh
                    label="Akun & Role"
                    sortKey="account"
                    activeSort={sortState}
                    onSort={handleSort}
                    className="py-3 px-4"
                  />
                  <PmSortableTh
                    label="Token Perangkat"
                    sortKey="token"
                    activeSort={sortState}
                    onSort={handleSort}
                    className="py-3 px-4"
                  />
                  <PmSortableTh
                    label="IP & GPS"
                    sortKey="ip"
                    activeSort={sortState}
                    onSort={handleSort}
                    className="py-3 px-4"
                  />
                  <PmSortableTh
                    label="Status Akses"
                    sortKey="status"
                    activeSort={sortState}
                    onSort={handleSort}
                    className="py-3 px-4"
                  />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                {isLoading ? (
                  <SkeletonTableRows rows={5} columns={5} />
                ) : filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-6 text-center text-[#475569] dark:text-slate-400">
                      Belum ada catatan log akses perangkat.
                    </td>
                  </tr>
                ) : (
                  filteredLogs.map((l) => {
                    const isBlocked = l.access_status.startsWith('BLOCKED') || l.access_status.includes('FORCE');
                    const isAllowed = l.access_status === 'ALLOWED';
                    return (
                      <tr key={l.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.02]">
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                          {formatWibDateTimeLabel(l.created_at)}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{l.user_email || '-'}</p>
                          <p className="text-[10px] text-sky-700 dark:text-[#38bdf8]">{l.user_role || '-'}</p>
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {l.device_token}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-[#475569] dark:text-slate-400">
                          <p>IP: {l.ip_address || '-'}</p>
                          <p className="text-[10px]">
                            GPS:{' '}
                            {l.gps_coords
                              ? `${l.gps_coords.lat}, ${l.gps_coords.lng}`
                              : '-'}
                          </p>
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge
                            tone={isAllowed ? 'normal' : isBlocked ? 'kritis' : 'waspada'}
                            dot
                            label={l.access_status}
                          />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'sys_settings' && isSA && <SystemSettingsModule />}
      {activeTab === 'audit' && <AuditLogModule />}
      {activeTab === 'backup' && isSA && <BackupRestoreModule />}
      {activeTab === 'logs_grid' && <LogBackupGridModule />}
      {activeTab === 'health' && <DataHealthModule />}
      {activeTab === 'migration' && isSA && <DatabaseMigrationModule />}
    </div>
  );
};
