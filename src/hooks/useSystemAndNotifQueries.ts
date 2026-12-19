import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useTabStore, type ModuleKey, type UserRole } from '../stores/useTabStore';
import { useNotificationStore } from '../stores/useNotificationStore';

const DEFAULT_STALE_TIME = 1000 * 60 * 5;

export type NotificationType = 'info' | 'waspada' | 'kritis' | 'sukses';

export interface NotificationRecord {
  id: string;
  target_audience: string[];
  judul: string;
  pesan: string;
  tautan_modul: string;
  ref_id: string;
  tipe: NotificationType;
  read_by: string[];
  created_by: string | null;
  created_at: string;
}

export interface SavedSignatureRecord {
  id: string;
  user_id: string | null;
  username: string;
  nama_ttd: string;
  jabatan: string;
  storage_path: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface AppSettingRecord {
  key: string;
  namespace: 'core' | 'fitur' | 'pm' | 'wo' | 'suhu' | 'gudangku' | 'notifikasi' | 'sistem';
  value: unknown;
  keterangan: string;
  updated_by: string | null;
  updated_at: string;
}

import type { GranularAccessMap } from '../lib/rbacCatalog';

export interface AppRoleRecord {
  id: string;
  role_key: UserRole;
  nama_role: string;
  deskripsi: string;
  default_menu_access: GranularAccessMap;
  updated_at: string;
}

export interface AuditLogRecord {
  id: string;
  occurred_at: string;
  user_id: string | null;
  username: string;
  aksi: string;
  modul: string;
  table_name: string | null;
  record_id: string | null;
  detail: string;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  device_info: string;
  archived_at?: string;
}

export interface BackupSnapshotRecord {
  id: string;
  snapshot_code: string;
  snapshot_type: 'MANUAL' | 'AUTO' | 'PRE_RESTORE' | 'DOMAIN_EXPORT';
  domain: string;
  storage_bucket: string;
  storage_path: string;
  record_counts: Record<string, number>;
  file_size_bytes: number;
  notes: string;
  status: 'Completed' | 'Restored' | 'Failed';
  created_by: string | null;
  created_by_name: string;
  created_at: string;
}

export interface SystemErrorLogRecord {
  id: string;
  occurred_at: string;
  user_id: string | null;
  username: string;
  modul: string;
  severity: 'warning' | 'error' | 'critical';
  error_code: string;
  message: string;
  context: Record<string, unknown>;
  resolved: boolean;
  resolved_at: string | null;
}

export interface DataHealthIssueSample {
  id: string;
  code: string;
  info: string;
}

export interface DataHealthIssue {
  key: string;
  domain: string;
  severity: 'waspada' | 'kritis';
  title: string;
  description: string;
  count: number;
  fix_action: string | null;
  samples: DataHealthIssueSample[];
}

export interface DataHealthReport {
  checked_at: string;
  total_checks: number;
  healthy_checks: number;
  warning_count: number;
  critical_count: number;
  health_score: number;
  issues: DataHealthIssue[];
}

export interface NotificationRoutingConfig {
  wo_new: UserRole[];
  wo_assigned: UserRole[];
  qr_issue_report: UserRole[];
  suhu_alarm: UserRole[];
  pm_ng_finding: UserRole[];
  gudang_pr_po_ro: UserRole[];
  activity_handover: UserRole[];
  lbi_broken_item: UserRole[];
}

export const DEFAULT_NOTIF_ROUTING: NotificationRoutingConfig = {
  wo_new: ['super_admin', 'admin', 'koordinator'],
  wo_assigned: ['teknisi', 'admin', 'super_admin'],
  qr_issue_report: ['super_admin', 'admin', 'teknisi', 'koordinator'],
  suhu_alarm: ['super_admin', 'admin', 'teknisi', 'head_dept'],
  pm_ng_finding: ['super_admin', 'admin', 'teknisi'],
  gudang_pr_po_ro: ['super_admin', 'admin', 'admin_wh'],
  activity_handover: ['super_admin', 'admin', 'koordinator', 'teknisi'],
  lbi_broken_item: ['super_admin', 'admin', 'teknisi'],
};

export type NotificationSourceKey =
  | 'all'
  | 'wo'
  | 'pm'
  | 'gudangku'
  | 'qr'
  | 'suhu'
  | 'lbi'
  | 'activity'
  | 'other';

export function classifyNotificationSource(n: Pick<NotificationRecord, 'tautan_modul' | 'judul'>): NotificationSourceKey {
  const m = (n.tautan_modul || '').toLowerCase();
  const title = (n.judul || '').toLowerCase();
  if (title.includes('qr') || title.includes('laporan masalah') || m.includes('issue') || m.includes('laporan')) {
    return 'qr';
  }
  if (m.startsWith('wo') || title.includes('work order') || title.includes('wo ')) return 'wo';
  if (m.startsWith('pm') || title.includes('pm ') || title.includes('preventive')) return 'pm';
  if (m.startsWith('gdk') || title.includes('pr ') || title.includes('po ') || title.includes('ro ') || title.includes('stok') || title.includes('permintaan')) {
    return 'gudangku';
  }
  if (m.startsWith('suhu') || title.includes('suhu') || title.includes('energi')) return 'suhu';
  if (m.startsWith('lbi') || title.includes('layout') || title.includes('lampu') || title.includes('inspeksi')) return 'lbi';
  if (m.startsWith('act') || m.startsWith('outstanding') || title.includes('activity') || title.includes('serah terima')) {
    return 'activity';
  }
  return 'other';
}

export function resolveNotificationTargetTab(tautanModul: string): {
  id: string;
  moduleKey: ModuleKey;
  title: string;
  activitySection?: 'outstanding';
  woSection?: 'outstanding';
  suhuSection?: 'history';
} {
  const clean = (tautanModul || '').trim().toLowerCase();
  const mapping: Record<
    string,
    {
      id: string;
      moduleKey: ModuleKey;
      title: string;
      activitySection?: 'outstanding';
      woSection?: 'outstanding';
      suhuSection?: 'history';
    }
  > = {
    wo_list: { id: 'tab-wo-main', moduleKey: 'wo_list', title: 'Work Order (WO)' },
    wo_new: { id: 'tab-wo-main', moduleKey: 'wo_list', title: 'Work Order (WO)' },
    pm_schedule: { id: 'tab-pm-schedule', moduleKey: 'pm_schedule', title: 'Preventive (PM)' },
    pm_checklist: { id: 'tab-pm-schedule', moduleKey: 'pm_schedule', title: 'Preventive (PM)' },
    act_logbook: { id: 'tab-act-logbook', moduleKey: 'act_logbook', title: 'Activity (Logbook Shift)' },
    outstanding_activity: {
      id: 'tab-act-logbook',
      moduleKey: 'act_logbook',
      title: 'Activity (Logbook Shift)',
      activitySection: 'outstanding',
    },
    outstanding_wo: {
      id: 'tab-wo-main',
      moduleKey: 'wo_list',
      title: 'Work Order (WO)',
      woSection: 'outstanding',
    },
    suhu_input: { id: 'tab-suhu-input', moduleKey: 'suhu_input', title: 'Monitoring Suhu & Energi' },
    suhu_history: {
      id: 'tab-suhu-input',
      moduleKey: 'suhu_input',
      title: 'Monitoring Suhu & Energi',
      suhuSection: 'history',
    },
    suhu_limits: { id: 'tab-suhu-input', moduleKey: 'suhu_input', title: 'Monitoring Suhu & Energi' },
    lbi_layout: { id: 'tab-lbi-layout', moduleKey: 'lbi_layout', title: 'Layout Multi-Layer' },
    lbi_monitoring: { id: 'tab-lbi-monitoring', moduleKey: 'lbi_monitoring', title: 'Monitoring Lampu' },
    lbi_cad: { id: 'tab-lbi-cad', moduleKey: 'lbi_cad', title: 'Edit Layout Web-CAD' },
    gdk_purchasing: { id: 'tab-gdk-purchasing', moduleKey: 'gdk_purchasing', title: 'Pembelian (PR / PO / RO)' },
    gdk_request: { id: 'tab-gdk-request', moduleKey: 'gdk_request', title: 'Permintaan & Kalendar' },
    gdk_new_item_pr: { id: 'tab-gdk-new-item-pr', moduleKey: 'gdk_new_item_pr', title: 'Permintaan Barang Baru' },
    gdk_stock: { id: 'tab-gdk-stock', moduleKey: 'gdk_stock', title: 'Inventory & Stok' },
    gdk_sparepart: { id: 'tab-gdk-sparepart', moduleKey: 'gdk_sparepart', title: '1. Sparepart' },
    gdk_summary: { id: 'tab-gdk-summary', moduleKey: 'gdk_summary', title: 'Money Expense & Gudangku' },
    master_tech: { id: 'tab-master-tech', moduleKey: 'master_tech', title: '2. Teknisi & Shift' },
    master_areas: { id: 'tab-master-areas', moduleKey: 'master_areas', title: '3. Gedung' },
    master_rooms: { id: 'tab-master-rooms', moduleKey: 'master_rooms', title: '4. Ruangan / Area' },
    master_asset: { id: 'tab-master-asset', moduleKey: 'master_asset', title: '5. Alat / Mesin' },
    master_initials: { id: 'tab-master-initials', moduleKey: 'master_initials', title: '6. Master Inisial Mesin' },
    master_signatures: { id: 'tab-master-signatures', moduleKey: 'master_signatures', title: '7. Master Tanda Tangan' },
    master_uom: { id: 'tab-master-uom', moduleKey: 'master_uom', title: 'Kategori & Satuan (UOM)' },
    tool_loans: { id: 'tab-tool-loans', moduleKey: 'tool_loans', title: 'Peminjaman Alat' },
    notif_center: { id: 'tab-notif-center', moduleKey: 'notif_center', title: 'Pusat Notifikasi' },
    notif_setting: { id: 'tab-notif-setting', moduleKey: 'notif_setting', title: 'Setting Notifikasi' },
    sys_devices: { id: 'tab-sys-devices', moduleKey: 'sys_devices', title: '1. Perangkat & Token Teknisi' },
    sys_users: { id: 'tab-sys-users', moduleKey: 'sys_users', title: '2. Manajemen Akun & Device' },
    sys_security: { id: 'tab-sys-security', moduleKey: 'sys_security', title: '3. WiFi Kantor & Geofencing' },
    sys_logs_utils: { id: 'tab-sys-logs-utils', moduleKey: 'sys_logs_utils', title: '4. Log Akses & Utilitas Sistem' },
  };
  return mapping[clean] || { id: 'tab-dashboard', moduleKey: 'dashboard', title: 'Dashboard' };
}

export function isNotificationReadByUser(n: NotificationRecord, userId?: string | null): boolean {
  if (!userId) return false;
  return Array.isArray(n.read_by) && n.read_by.includes(userId);
}

// ============================================================================
// 1. NOTIFICATIONS
// ============================================================================
export function useNotifications(limit = 300) {
  return useQuery({
    queryKey: ['notifications', limit],
    staleTime: 1000 * 30,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('notifications')
        .select('id, target_audience, judul, pesan, tautan_modul, ref_id, tipe, read_by, created_by, created_at')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data || []).map((row) => ({
        ...row,
        target_audience: Array.isArray(row.target_audience) ? (row.target_audience as string[]) : [],
        read_by: Array.isArray(row.read_by) ? (row.read_by as string[]) : [],
        tipe: (row.tipe || 'info') as NotificationType,
      })) as NotificationRecord[];
    },
  });
}

export function useMarkNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    onMutate: (params: { ids?: string[]; markAll?: boolean }) => {
      const userId = useTabStore.getState().currentUser?.id;
      const prevNotifications = useNotificationStore.getState().notifications;
      // Update Zustand unreadCount secara instan agar badge Bell & Dynamic Favicon langsung berkurang
      useNotificationStore.getState().markReadOptimistic({
        ids: params.ids,
        markAll: params.markAll,
        userId,
      });
      return { prevNotifications };
    },
    mutationFn: async (params: { ids?: string[]; markAll?: boolean }) => {
      const { data, error } = await supabase.rpc('rpc_mark_notifications_read', {
        p_ids: params.ids ?? null,
        p_mark_all: params.markAll ?? false,
      });
      if (error) throw error;
      return Number(data ?? 0);
    },
    onError: (_err, _vars, context) => {
      const activeUser = useTabStore.getState().currentUser;
      if (context?.prevNotifications && activeUser) {
        useNotificationStore.getState().setNotifications(context.prevNotifications, activeUser);
      }
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

// ============================================================================
// 2. SAVED SIGNATURES (Daftar TTD Penanda)
// ============================================================================
export function useSavedSignatures() {
  return useQuery({
    queryKey: ['saved_signatures'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('saved_signatures')
        .select('id, user_id, username, nama_ttd, jabatan, storage_path, is_default, created_at, updated_at')
        .order('is_default', { ascending: false })
        .order('nama_ttd', { ascending: true });
      if (error) throw error;
      return (data || []) as SavedSignatureRecord[];
    },
  });
}

export function useSaveSignaturePreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      id?: string;
      user_id?: string | null;
      username: string;
      nama_ttd: string;
      jabatan: string;
      storage_path: string;
      is_default?: boolean;
    }) => {
      const row = {
        user_id: payload.user_id || null,
        username: payload.username.trim().toLowerCase(),
        nama_ttd: payload.nama_ttd.trim(),
        jabatan: payload.jabatan.trim(),
        storage_path: payload.storage_path,
        is_default: Boolean(payload.is_default),
        updated_at: new Date().toISOString(),
      };
      if (payload.id) {
        const { error } = await supabase.from('saved_signatures').update(row).eq('id', payload.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('saved_signatures').insert([row]);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['saved_signatures'] });
    },
  });
}

export function useDeleteSignaturePreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('saved_signatures').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['saved_signatures'] });
    },
  });
}

// ============================================================================
// 3. APP SETTINGS & APP ROLES
// ============================================================================
export function useAppSettings(namespace?: string) {
  return useQuery({
    queryKey: ['app_settings', namespace || 'all'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      let query = supabase
        .from('app_settings')
        .select('key, namespace, value, keterangan, updated_by, updated_at')
        .order('namespace', { ascending: true })
        .order('key', { ascending: true });
      if (namespace) {
        query = query.eq('namespace', namespace);
      }
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as AppSettingRecord[];
    },
  });
}

export function useUpsertAppSetting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      key: string;
      namespace: AppSettingRecord['namespace'];
      value: unknown;
      keterangan: string;
      updated_by?: string | null;
    }) => {
      const { error } = await supabase.from('app_settings').upsert(
        {
          key: payload.key.trim(),
          namespace: payload.namespace,
          value: payload.value,
          keterangan: payload.keterangan.trim(),
          updated_by: payload.updated_by || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['app_settings'] });
      qc.invalidateQueries({ queryKey: ['gudangku_settings'] });
    },
  });
}

export function useAppRoles() {
  return useQuery({
    queryKey: ['app_roles'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('app_roles')
        .select('id, role_key, nama_role, deskripsi, default_menu_access, updated_at')
        .order('role_key', { ascending: true });
      if (error) throw error;
      return (data || []).map((r) => ({
        ...r,
        default_menu_access:
          r.default_menu_access && typeof r.default_menu_access === 'object'
            ? (r.default_menu_access as GranularAccessMap)
            : {},
      })) as AppRoleRecord[];
    },
  });
}

export function useUpdateAppRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      id: string;
      nama_role: string;
      deskripsi: string;
      default_menu_access: GranularAccessMap;
    }) => {
      const { error } = await supabase
        .from('app_roles')
        .update({
          nama_role: payload.nama_role.trim(),
          deskripsi: payload.deskripsi.trim(),
          default_menu_access: payload.default_menu_access,
          updated_at: new Date().toISOString(),
        })
        .eq('id', payload.id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['app_roles'] });
      qc.invalidateQueries({ queryKey: ['my_effective_permissions'] });
    },
  });
}

// ============================================================================
// 4. AUDIT LOGS & ARCHIVE (> 365 HARI)
// ============================================================================
export function useAuditLogs(options: { archived?: boolean; limit?: number } = {}) {
  const archived = Boolean(options.archived);
  const limit = options.limit ?? 800;
  return useQuery({
    queryKey: ['audit_logs', archived ? 'archive' : 'active', limit],
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      const table = archived ? 'audit_logs_archive' : 'audit_logs';
      const selectCols = archived
        ? 'id, occurred_at, user_id, username, aksi, modul, table_name, record_id, detail, old_data, new_data, device_info, archived_at'
        : 'id, occurred_at, user_id, username, aksi, modul, table_name, record_id, detail, old_data, new_data, device_info';
      const { data, error } = await supabase
        .from(table)
        .select(selectCols)
        .order('occurred_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data || []) as unknown as AuditLogRecord[];
    },
  });
}

export function useArchiveOldAuditLogs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (days: number) => {
      const { data, error } = await supabase.rpc('rpc_archive_old_audit_logs', {
        p_days: days,
      });
      if (error) throw error;
      return data as { archived_count: number; days: number; cutoff_at: string };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

// ============================================================================
// 5. BACKUP SNAPSHOTS, PRE_RESTORE & SYSTEM RESTORE
// ============================================================================
export function useBackupSnapshots(limit = 100) {
  return useQuery({
    queryKey: ['backup_snapshots', limit],
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('backup_snapshots')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data || []) as BackupSnapshotRecord[];
    },
  });
}

export function useExportSystemSnapshot() {
  return useMutation({
    mutationFn: async (domain: 'ALL' | 'WO' | 'PM' | 'GUDANGKU' | 'USERS_AUDIT') => {
      const { data, error } = await supabase.rpc('rpc_export_system_snapshot', {
        p_domain: domain,
      });
      if (error) throw error;
      return data as { meta: Record<string, unknown>; tables: Record<string, unknown[]> };
    },
  });
}

export function useRecordBackupSnapshot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      notes: string;
      snapshotType: 'MANUAL' | 'AUTO' | 'PRE_RESTORE' | 'DOMAIN_EXPORT';
      domain: string;
      storagePath?: string;
      fileSize?: number;
    }) => {
      const { data, error } = await supabase.rpc('rpc_prepare_pre_restore_snapshot', {
        p_notes: params.notes,
        p_snapshot_type: params.snapshotType,
        p_domain: params.domain,
        p_storage_path: params.storagePath || '',
        p_file_size: params.fileSize || 0,
      });
      if (error) throw error;
      return data as {
        id: string;
        snapshot_code: string;
        snapshot_type: string;
        record_counts: Record<string, number>;
        created_at: string;
      };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['backup_snapshots'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useExecuteSystemRestore() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      confirmation: string;
      snapshotPayload: Record<string, unknown>;
      preRestoreSnapshotId: string;
      notes?: string;
    }) => {
      const { data, error } = await supabase.rpc('rpc_execute_restore', {
        p_confirmation: params.confirmation,
        p_snapshot_payload: params.snapshotPayload,
        p_pre_restore_snapshot_id: params.preRestoreSnapshotId,
        p_notes: params.notes || '',
      });
      if (error) throw error;
      return data as {
        pre_restore_snapshot_code: string;
        restored_tables: Record<string, number>;
        total_rows: number;
        restored_at: string;
      };
    },
    onSuccess: () => {
      qc.invalidateQueries();
    },
  });
}

// ============================================================================
// 6. DATA HEALTH CHECK & SYSTEM ERROR LOGS
// ============================================================================
export function useDataHealthCheck() {
  return useQuery({
    queryKey: ['data_health_check'],
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('rpc_run_data_health_check');
      if (error) throw error;
      return data as DataHealthReport;
    },
  });
}

export function useRepairDataHealth() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (action: string) => {
      const { data, error } = await supabase.rpc('rpc_repair_data_health_issue', {
        p_action: action,
      });
      if (error) throw error;
      return data as { action: string; fixed_count: number; message: string };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['data_health_check'] });
      qc.invalidateQueries({ queryKey: ['spareparts'] });
      qc.invalidateQueries({ queryKey: ['work_orders'] });
      qc.invalidateQueries({ queryKey: ['pm_plans'] });
      qc.invalidateQueries({ queryKey: ['technicians'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useSystemErrorLogs(limit = 200) {
  return useQuery({
    queryKey: ['system_error_logs', limit],
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('system_error_logs')
        .select('*')
        .order('occurred_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data || []) as SystemErrorLogRecord[];
    },
  });
}

export function useResolveSystemErrorLog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('system_error_logs')
        .update({ resolved: true, resolved_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['system_error_logs'] });
    },
  });
}
