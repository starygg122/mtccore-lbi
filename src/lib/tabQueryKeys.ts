import type { QueryClient } from '@tanstack/react-query';
import type { ModuleKey } from '../stores/useTabStore';

/**
 * Pemetaan query key utama per ModuleKey untuk:
 * 1. Silent Background Revalidate saat user berpindah kembali ke tab Keep-Alive yang datanya sudah stale.
 * 2. Active-aware invalidation di `useRealtimeSync` agar tab hidden tidak melakukan fetch berat di background.
 */
export const MODULE_QUERY_KEYS: Partial<Record<ModuleKey, readonly string[]>> = {
  dashboard: [
    'work_orders',
    'spareparts',
    'assets',
    'master_assets_full',
    'technicians',
    'pm_plans',
    'pm_histories',
    'pm_schedule_revisions',
    'activity_logs',
    'monitoring_snapshot',
    'lbi_items',
    'gudang_po',
    'gudang_pr',
    'gudang_ro',
    'gudang_tx',
    'tools_master',
    'technician_kpi_events',
    'master_buildings',
    'master_rooms',
  ],
  act_logbook: [
    'activity_logs',
    'activity_outstandings',
    'shift_handovers',
    'shift_handovers_banners',
    'master_activity_types',
    'master_buildings',
    'master_rooms',
  ],
  outstanding_activity: [
    'activity_outstandings',
    'activity_logs',
    'shift_handovers_banners',
  ],
  wo_list: ['work_orders', 'machine_issue_reports', 'wo_signatures', 'assets', 'spareparts', 'master_buildings', 'master_rooms'],
  wo_new: ['work_orders', 'assets', 'spareparts', 'technicians', 'master_buildings', 'master_rooms'],
  outstanding_wo: ['work_orders', 'machine_issue_reports'],
  pm_schedule: [
    'pm_plans',
    'pm_histories',
    'pm_checklist_templates',
    'pm_schedule_revisions',
    'pm_qr_monitors',
    'master_assets_full',
    'master_buildings',
    'master_rooms',
  ],
  pm_checklist: ['pm_plans', 'pm_histories', 'pm_checklist_templates', 'master_assets_full', 'master_buildings', 'master_rooms'],
  suhu_input: ['monitoring_items', 'monitoring_logs', 'monitoring_logs_by_date', 'monitoring_snapshot'],
  suhu_history: ['monitoring_logs', 'monitoring_items', 'monitoring_telemetry_history'],
  suhu_limits: ['monitoring_items'],
  suhu_shift: ['shift_schedules', 'shift_extend_overrides', 'shift_rules_config', 'master_technicians'],
  lbi_monitoring: ['lbi_areas', 'lbi_items', 'lbi_inspections', 'lbi_replacements', 'lbi_master_specs'],
  lbi_layout: ['lbi_areas', 'lbi_cad_shapes', 'lbi_room_labels', 'lbi_items', 'lbi_master_specs'],
  lbi_cad: ['lbi_areas', 'lbi_cad_shapes', 'lbi_room_labels', 'lbi_items', 'lbi_master_specs'],
  gdk_summary: [
    'spareparts',
    'gudang_po',
    'gudang_pr',
    'gudang_ro',
    'gudang_ro_spending',
    'gudang_tx',
    'gudang_vendor_ratings',
    'gudang_vendor_matrix',
    'tools_master',
  ],
  gdk_purchasing: ['gudang_pr', 'gudang_po', 'gudang_ro', 'spareparts', 'vendors'],
  gdk_request: ['gudang_requests', 'gudang_pr', 'gudang_po', 'gudang_ro', 'spareparts'],
  gdk_new_item_pr: ['new_item_purchase_requests', 'spareparts', 'vendors'],
  gdk_stock: [
    'spareparts',
    'gudang_stock_rekap',
    'gudang_tx',
    'gudang_reservations',
    'gudang_opnames',
    'sparepart_categories',
    'uom_units',
  ],
  gdk_opname: ['spareparts', 'gudang_opnames', 'gudang_tx'],
  gdk_sparepart: ['spareparts', 'sparepart_categories', 'uom_units', 'master_assets_full', 'master_buildings', 'master_rooms'],
  master_asset: ['master_assets_full', 'assets', 'asset_categories', 'tools_master', 'qr_print_logs', 'master_buildings', 'master_rooms'],
  master_initials: ['master_machine_initials'],
  master_signatures: ['saved_signatures'],
  master_tech: [
    'master_technicians',
    'technicians',
    'eligible_technician_users',
    'shift_rules_config',
    'shift_schedules',
    'shift_extend_overrides',
  ],
  master_uom: ['uom_units', 'sparepart_categories', 'asset_categories'],
  master_vendor: ['vendors'],
  master_tool: ['tools_master'],
  master_areas: ['master_buildings', 'master_areas', 'master_rooms', 'master_assets_full'],
  master_rooms: ['master_rooms', 'master_buildings', 'master_assets_full'],
  gdk_setting: ['gudangku_settings', 'master_activity_types', 'vendors'],
  tool_loans: ['tool_loans', 'tools_master'],
  notif_center: ['notifications', 'machine_issue_reports'],
  notif_setting: ['app_settings', 'saved_signatures'],
  sys_devices: ['registered_devices', 'user_allowed_devices'],
  sys_users: ['app_roles', 'registered_devices', 'user_allowed_devices', 'my_effective_permissions'],
  sys_shift_rules: ['shift_rules_config', 'shift_schedules', 'shift_extend_overrides'],
  sys_security: ['factory_security_config'],
  sys_logs_utils: ['device_access_logs', 'audit_logs', 'backup_snapshots', 'system_error_logs'],
  sys_settings: ['app_settings'],
  sys_audit: ['audit_logs'],
  sys_backup: ['backup_snapshots'],
  sys_logs: ['system_error_logs', 'backup_snapshots'],
  sys_health: ['master_assets_full', 'spareparts'],
};

/**
 * Query keys yang dibutuhkan secara global oleh Header / Primary Sidebar / Security Gate
 * sehingga selalu di-refetch aktif saat event realtime masuk.
 */
export const ALWAYS_ACTIVE_REALTIME_KEYS = new Set<string>([
  'notifications',
  'my_effective_permissions',
  'app_roles',
  'work_orders',
  'activity_outstandings',
  'pm_plans',
  'pm_histories',
  'pm_schedule_revisions',
  'master_assets_full',
  'registered_devices',
  'user_allowed_devices',
  'new_item_purchase_requests',
  'shift_active_sessions',
  'shift_rules_config',
  'factory_security_config',
  'announcements',
  'master_buildings',
  'master_rooms',
]);

/**
 * Daftar modul yang memuat data bervolume besar dari database sehingga berhak
 * menampilkan layout-matched Skeleton Loading saat initial load (> 150ms).
 * Halaman ringan/form/pengaturan tidak menampilkan skeleton penuh.
 */
export const HEAVY_DATA_MODULES = new Set<ModuleKey>([
  'dashboard',
  'pm_schedule',
  'act_logbook',
  'outstanding_activity',
  'wo_list',
  'outstanding_wo',
  'gdk_stock',
  'gdk_opname',
  'gdk_sparepart',
  'gdk_summary',
  'gdk_purchasing',
  'gdk_request',
  'suhu_history',
  'master_asset',
]);

/**
 * Memicu silent background revalidate (Stale-While-Revalidate) saat user berpindah kembali
 * ke tab Keep-Alive.
 * - Jika data masih fresh (< staleTime): 0 network request.
 * - Jika data sudah stale (> staleTime): refetch diam-diam di background tanpa menghapus
 *   data cache yang tampil (0ms instant view, zero flicker).
 */
export function triggerSilentTabRevalidate(
  queryClient: QueryClient,
  moduleKey: ModuleKey
): void {
  const keys = MODULE_QUERY_KEYS[moduleKey];
  if (!keys || keys.length === 0) return;

  const run = () => {
    for (const rootKey of keys) {
      const matchingQueries = queryClient.getQueryCache().findAll({
        queryKey: [rootKey],
        type: 'active',
      });
      for (const q of matchingQueries) {
        if (q.state.data !== undefined && q.isStale() && q.state.fetchStatus !== 'fetching') {
          void queryClient.refetchQueries({
            queryKey: q.queryKey,
            exact: true,
            type: 'active',
          });
        }
      }
    }
  };

  // Jadwalkan setelah frame render perpindahan tab selesai agar switch benar-benar 0ms
  if (typeof window !== 'undefined') {
    window.setTimeout(run, 0);
  } else {
    run();
  }
}
