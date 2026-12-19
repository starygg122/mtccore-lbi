import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { ModuleKey } from '../stores/useTabStore';
import { isChunkLoadError, triggerSafeChunkReload } from '../utils/chunkReloadGuard';

type ModuleLoader<T extends ComponentType<any> = ComponentType<any>> = () => Promise<{ default: T }>;

const loaderCache = new Map<string, Promise<{ default: ComponentType<any> }>>();

function cachedImport<T extends ComponentType<any>>(
  cacheKey: string,
  loader: () => Promise<{ default: T }>
): () => Promise<{ default: T }> {
  return () => {
    const existing = loaderCache.get(cacheKey);
    if (existing) return existing as Promise<{ default: T }>;

    const promise = loader().catch((err) => {
      loaderCache.delete(cacheKey);
      if (isChunkLoadError(err)) {
        triggerSafeChunkReload();
      }
      throw err;
    });
    loaderCache.set(cacheKey, promise);
    return promise;
  };
}

export const MODULE_LOADERS = {
  dashboard: cachedImport('dashboard', () =>
    import('../modules/dashboard/DashboardModule').then((m) => ({ default: m.DashboardModule }))
  ),
  gdk_sparepart: cachedImport('gdk_sparepart', () =>
    import('../modules/gudangku/MasterSparepartModule').then((m) => ({
      default: m.MasterSparepartModule,
    }))
  ),
  gdk_summary: cachedImport('gdk_summary', () =>
    import('../modules/gudangku/GudangkuSummaryModule').then((m) => ({
      default: m.GudangkuSummaryModule,
    }))
  ),
  gdk_purchasing: cachedImport('gdk_purchasing', () =>
    import('../modules/gudangku/GudangkuPurchasingModule').then((m) => ({
      default: m.GudangkuPurchasingModule,
    }))
  ),
  gdk_request: cachedImport('gdk_request', () =>
    import('../modules/gudangku/GudangkuRequestCalendarModule').then((m) => ({
      default: m.GudangkuRequestCalendarModule,
    }))
  ),
  gdk_new_item_pr: cachedImport('gdk_new_item_pr', () =>
    import('../modules/gudangku/NewItemPurchaseRequestModule').then((m) => ({
      default: m.NewItemPurchaseRequestModule,
    }))
  ),
  gdk_stock: cachedImport('gdk_stock', () =>
    import('../modules/gudangku/GudangkuInventoryModule').then((m) => ({
      default: m.GudangkuInventoryModule,
    }))
  ),
  wo_list: cachedImport('wo_list', () =>
    import('../modules/wo/WorkOrderModule').then((m) => ({ default: m.WorkOrderModule }))
  ),
  act_logbook: cachedImport('act_logbook', () =>
    import('../modules/maintenance/ActivityLogbookModule').then((m) => ({
      default: m.ActivityLogbookModule,
    }))
  ),
  pm_schedule: cachedImport('pm_schedule', () =>
    import('../modules/maintenance/PreventivePmModule').then((m) => ({
      default: m.PreventivePmModule,
    }))
  ),
  pm_checklist: cachedImport('pm_checklist', () =>
    import('../modules/maintenance/PmChecklistTabView').then((m) => ({
      default: m.PmChecklistTabView,
    }))
  ),
  tool_loans: cachedImport('tool_loans', () =>
    import('../modules/tools/ToolLoanModule').then((m) => ({ default: m.ToolLoanModule }))
  ),
  master_areas: cachedImport('master_areas', () =>
    import('../modules/database/MasterAreaModule').then((m) => ({ default: m.MasterAreaModule }))
  ),
  master_rooms: cachedImport('master_rooms', () =>
    import('../modules/database/MasterRoomModule').then((m) => ({ default: m.MasterRoomModule }))
  ),
  suhu_input: cachedImport('suhu_input', () =>
    import('../modules/suhu/MonitoringSuhuModule').then((m) => ({
      default: m.MonitoringSuhuModule,
    }))
  ),
  lbi_monitoring: cachedImport('lbi_monitoring', () =>
    import('../modules/lbi/MonitoringLampuModule').then((m) => ({
      default: m.MonitoringLampuModule,
    }))
  ),
  lbi_layout: cachedImport('lbi_layout', () =>
    import('../modules/lbi/LayoutLbiModule').then((m) => ({ default: m.LayoutLbiModule }))
  ),
  lbi_cad: cachedImport('lbi_cad', () =>
    import('../modules/lbi/LayoutWebCadModule').then((m) => ({ default: m.LayoutWebCadModule }))
  ),
  master_asset: cachedImport('master_asset', () =>
    import('../modules/database/MasterAssetToolHubModule').then((m) => ({
      default: m.MasterAssetToolHubModule,
    }))
  ),
  master_initials: cachedImport('master_initials', () =>
    import('../modules/database/MasterInitialModule').then((m) => ({
      default: m.MasterInitialModule,
    }))
  ),
  master_signatures: cachedImport('master_signatures', () =>
    import('../modules/database/MasterSignatureModule').then((m) => ({
      default: m.MasterSignatureModule,
    }))
  ),
  master_tech: cachedImport('master_tech', () =>
    import('../modules/database/MasterTeknisiHubModule').then((m) => ({
      default: m.MasterTeknisiHubModule,
    }))
  ),
  gdk_setting: cachedImport('gdk_setting', () =>
    import('../modules/database/MasterSettingsHubModule').then((m) => ({
      default: m.MasterSettingsHubModule,
    }))
  ),
  master_uom: cachedImport('master_uom', () =>
    import('../modules/database/MasterUomModule').then((m) => ({ default: m.MasterUomModule }))
  ),
  master_vendor: cachedImport('master_vendor', () =>
    import('../modules/database/MasterVendorModule').then((m) => ({
      default: m.MasterVendorModule,
    }))
  ),
  master_tool: cachedImport('master_tool', () =>
    import('../modules/database/MasterToolModule').then((m) => ({ default: m.MasterToolModule }))
  ),
  gdk_merge: cachedImport('gdk_merge', () =>
    import('../modules/database/GabungExcelModule').then((m) => ({ default: m.GabungExcelModule }))
  ),
  sys_account: cachedImport('sys_account', () =>
    import('../pages/admin/SystemAndAccountSettings').then((m) => ({
      default: m.SystemAndAccountSettings,
    }))
  ),
  notif_center: cachedImport('notif_center', () =>
    import('../modules/notifications/NotificationCenterModule').then((m) => ({
      default: m.NotificationCenterModule,
    }))
  ),
  notif_setting: cachedImport('notif_setting', () =>
    import('../modules/notifications/NotificationSettingsModule').then((m) => ({
      default: m.NotificationSettingsModule,
    }))
  ),
  sys_settings: cachedImport('sys_settings', () =>
    import('../modules/system/SystemSettingsModule').then((m) => ({
      default: m.SystemSettingsModule,
    }))
  ),
  sys_audit: cachedImport('sys_audit', () =>
    import('../modules/system/AuditLogModule').then((m) => ({ default: m.AuditLogModule }))
  ),
  sys_backup: cachedImport('sys_backup', () =>
    import('../modules/system/BackupRestoreModule').then((m) => ({
      default: m.BackupRestoreModule,
    }))
  ),
  sys_logs: cachedImport('sys_logs', () =>
    import('../modules/system/LogBackupGridModule').then((m) => ({
      default: m.LogBackupGridModule,
    }))
  ),
  sys_health: cachedImport('sys_health', () =>
    import('../modules/system/DataHealthModule').then((m) => ({ default: m.DataHealthModule }))
  ),
} as const;

export const LAZY_MODULES = {
  DashboardModule: lazy(MODULE_LOADERS.dashboard),
  MasterSparepartModule: lazy(MODULE_LOADERS.gdk_sparepart),
  GudangkuSummaryModule: lazy(MODULE_LOADERS.gdk_summary),
  GudangkuPurchasingModule: lazy(MODULE_LOADERS.gdk_purchasing),
  GudangkuRequestCalendarModule: lazy(MODULE_LOADERS.gdk_request),
  NewItemPurchaseRequestModule: lazy(MODULE_LOADERS.gdk_new_item_pr),
  GudangkuInventoryModule: lazy(MODULE_LOADERS.gdk_stock),
  WorkOrderModule: lazy(MODULE_LOADERS.wo_list),
  ActivityLogbookModule: lazy(MODULE_LOADERS.act_logbook),
  PreventivePmModule: lazy(MODULE_LOADERS.pm_schedule),
  PmChecklistTabView: lazy(MODULE_LOADERS.pm_checklist),
  ToolLoanModule: lazy(MODULE_LOADERS.tool_loans),
  MasterAreaModule: lazy(MODULE_LOADERS.master_areas),
  MasterRoomModule: lazy(MODULE_LOADERS.master_rooms),
  MonitoringSuhuModule: lazy(MODULE_LOADERS.suhu_input),
  MonitoringLampuModule: lazy(MODULE_LOADERS.lbi_monitoring),
  LayoutLbiModule: lazy(MODULE_LOADERS.lbi_layout),
  LayoutWebCadModule: lazy(MODULE_LOADERS.lbi_cad),
  MasterAssetToolHubModule: lazy(MODULE_LOADERS.master_asset),
  MasterInitialModule: lazy(MODULE_LOADERS.master_initials),
  MasterSignatureModule: lazy(MODULE_LOADERS.master_signatures),
  MasterTeknisiHubModule: lazy(MODULE_LOADERS.master_tech),
  MasterSettingsHubModule: lazy(MODULE_LOADERS.gdk_setting),
  MasterUomModule: lazy(MODULE_LOADERS.master_uom),
  MasterVendorModule: lazy(MODULE_LOADERS.master_vendor),
  MasterToolModule: lazy(MODULE_LOADERS.master_tool),
  GabungExcelModule: lazy(MODULE_LOADERS.gdk_merge),
  SystemAndAccountSettings: lazy(MODULE_LOADERS.sys_account),
  NotificationCenterModule: lazy(MODULE_LOADERS.notif_center),
  NotificationSettingsModule: lazy(MODULE_LOADERS.notif_setting),
  SystemSettingsModule: lazy(MODULE_LOADERS.sys_settings),
  AuditLogModule: lazy(MODULE_LOADERS.sys_audit),
  BackupRestoreModule: lazy(MODULE_LOADERS.sys_backup),
  LogBackupGridModule: lazy(MODULE_LOADERS.sys_logs),
  DataHealthModule: lazy(MODULE_LOADERS.sys_health),
} satisfies Record<string, LazyExoticComponent<ComponentType<any>>>;

const MODULE_KEY_TO_LOADER: Record<ModuleKey, ModuleLoader> = {
  dashboard: MODULE_LOADERS.dashboard,
  act_logbook: MODULE_LOADERS.act_logbook,
  outstanding_activity: MODULE_LOADERS.act_logbook,
  wo_list: MODULE_LOADERS.wo_list,
  wo_new: MODULE_LOADERS.wo_list,
  outstanding_wo: MODULE_LOADERS.wo_list,
  pm_schedule: MODULE_LOADERS.pm_schedule,
  pm_checklist: MODULE_LOADERS.pm_checklist,
  suhu_input: MODULE_LOADERS.suhu_input,
  suhu_history: MODULE_LOADERS.suhu_input,
  suhu_limits: MODULE_LOADERS.suhu_input,
  suhu_shift: MODULE_LOADERS.master_tech,
  lbi_monitoring: MODULE_LOADERS.lbi_monitoring,
  lbi_layout: MODULE_LOADERS.lbi_layout,
  lbi_cad: MODULE_LOADERS.lbi_cad,
  gdk_summary: MODULE_LOADERS.gdk_summary,
  gdk_purchasing: MODULE_LOADERS.gdk_purchasing,
  gdk_request: MODULE_LOADERS.gdk_request,
  gdk_new_item_pr: MODULE_LOADERS.gdk_new_item_pr,
  gdk_stock: MODULE_LOADERS.gdk_stock,
  gdk_opname: MODULE_LOADERS.gdk_stock,
  gdk_sparepart: MODULE_LOADERS.gdk_sparepart,
  master_asset: MODULE_LOADERS.master_asset,
  master_initials: MODULE_LOADERS.master_initials,
  master_signatures: MODULE_LOADERS.master_signatures,
  master_tech: MODULE_LOADERS.master_tech,
  master_uom: MODULE_LOADERS.master_uom,
  master_vendor: MODULE_LOADERS.master_vendor,
  master_tool: MODULE_LOADERS.master_tool,
  master_areas: MODULE_LOADERS.master_areas,
  master_rooms: MODULE_LOADERS.master_rooms,
  gdk_setting: MODULE_LOADERS.gdk_setting,
  gdk_merge: MODULE_LOADERS.gdk_merge,
  tool_loans: MODULE_LOADERS.tool_loans,
  notif_center: MODULE_LOADERS.notif_center,
  notif_setting: MODULE_LOADERS.notif_setting,
  sys_devices: MODULE_LOADERS.sys_account,
  sys_users: MODULE_LOADERS.sys_account,
  sys_shift_rules: MODULE_LOADERS.master_tech,
  sys_security: MODULE_LOADERS.sys_account,
  sys_logs_utils: MODULE_LOADERS.sys_account,
  sys_settings: MODULE_LOADERS.sys_settings,
  sys_audit: MODULE_LOADERS.sys_audit,
  sys_backup: MODULE_LOADERS.sys_backup,
  sys_logs: MODULE_LOADERS.sys_logs,
  sys_health: MODULE_LOADERS.sys_health,
};

/**
 * Memuat chunk modul lebih awal (saat hover sidebar atau idle) agar perpindahan
 * ke tab baru berlangsung 0ms tanpa layar kosong atau kedipan skeleton.
 */
export function preloadModule(moduleKey: ModuleKey): void {
  const loader = MODULE_KEY_TO_LOADER[moduleKey];
  if (!loader) return;
  void loader().catch(() => {
    // Error ditangani saat render oleh ErrorBoundary / chunkReloadGuard
  });
}

export function preloadModules(moduleKeys: ModuleKey[]): void {
  for (const key of moduleKeys) {
    preloadModule(key);
  }
}

const CORE_PRELOAD_KEYS: ModuleKey[] = [
  'dashboard',
  'act_logbook',
  'wo_list',
  'pm_schedule',
  'suhu_input',
  'gdk_stock',
  'gdk_purchasing',
  'gdk_summary',
];

let idlePreloadScheduled = false;

export function preloadCoreModulesOnIdle(): void {
  if (idlePreloadScheduled || typeof window === 'undefined') return;
  idlePreloadScheduled = true;

  const run = () => {
    preloadModules(CORE_PRELOAD_KEYS);
  };

  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 1500 });
  } else {
    window.setTimeout(run, 300);
  }
}
