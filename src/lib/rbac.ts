import type { ModuleKey, UserRole } from '../stores/useTabStore';

export const AUTH_EMAIL_DOMAIN = 'mtccore.lbi';

/**
 * Mengonversi username menjadi email internal Supabase Auth jika belum berbentuk email.
 */
export function usernameToAuthEmail(usernameOrEmail: string): string {
  const clean = usernameOrEmail.trim().toLowerCase();
  return clean.includes('@') ? clean : `${clean}@${AUTH_EMAIL_DOMAIN}`;
}

export function isSuperAdmin(role?: UserRole | null): boolean {
  return role === 'super_admin';
}

export function isAdminOrSuper(role?: UserRole | null): boolean {
  return role === 'super_admin' || role === 'admin';
}

/**
 * Role yang dapat mengakses & menginput modul operasional lapangan.
 * Catatan: `viewer` hanya baca (read-only), `super_admin` memiliki akses sistem penuh
 * namun dikecualikan dari daftar teknisi lapangan (`useTechnicians`).
 */
export function isOperationalRole(role?: UserRole | null): boolean {
  return (
    role === 'super_admin' ||
    role === 'admin' ||
    role === 'supervisor' ||
    role === 'teknisi' ||
    role === 'operator' ||
    role === 'koordinator' ||
    role === 'head_dept' ||
    role === 'plant_manager' ||
    role === 'admin_produksi' ||
    role === 'admin_wh' ||
    role === 'admin_qc'
  );
}

export function canManageUsers(role?: UserRole | null): boolean {
  return role === 'super_admin' || role === 'admin';
}

/**
 * Pengaturan Shift MTC (Atur Shift & Extend Harian) boleh dikelola oleh Admin & Super Admin.
 */
export function canManageShiftSchedule(role?: UserRole | null): boolean {
  return role === 'super_admin' || role === 'admin';
}

/**
 * Input khusus konfigurasi sistem (Setting Batas Min/Max & Urutan Titik Suhu, Pengaturan Sistem, Backup/Restore).
 */
export function canManageSpecialConfig(role?: UserRole | null): boolean {
  return role === 'super_admin';
}

export function canEditWebCad(role?: UserRole | null): boolean {
  return role === 'super_admin' || role === 'admin';
}

export function canDeleteMonitoringLogs(role?: UserRole | null): boolean {
  return role === 'super_admin' || role === 'admin';
}

/**
 * Approval PR/PO/RO, Handover Permintaan Barang, Stock Opname, dan Rilis Reservasi Gudangku.
 */
export function canApproveGudang(role?: UserRole | null): boolean {
  return role === 'super_admin' || role === 'admin' || role === 'admin_wh';
}

/**
 * Verifikasi & tanda tangan Koordinator untuk Form Permintaan Pembelian Barang Baru.
 */
export function canVerifyNewItemPr(role?: UserRole | null): boolean {
  return role === 'super_admin' || role === 'admin' || role === 'koordinator';
}

const SUPER_ADMIN_ONLY_MODULES: ReadonlySet<ModuleKey> = new Set([
  'sys_devices',
  'sys_security',
  'sys_settings',
  'sys_backup',
  'suhu_limits',
]);

const ADMIN_AND_SUPER_MODULES: ReadonlySet<ModuleKey> = new Set([
  'sys_users',
  'sys_shift_rules',
  'sys_logs_utils',
  'suhu_shift',
  'lbi_cad',
  'master_signatures',
  'gdk_setting',
  'gdk_merge',
  'notif_setting',
  'sys_audit',
  'sys_logs',
  'sys_health',
]);

const OPERATIONAL_MODULES: ReadonlySet<ModuleKey> = new Set([
  'dashboard',
  'act_logbook',
  'wo_list',
  'wo_new',
  'pm_schedule',
  'pm_checklist',
  'outstanding_activity',
  'outstanding_wo',
  'suhu_input',
  'suhu_history',
  'lbi_monitoring',
  'lbi_layout',
  'gdk_summary',
  'gdk_purchasing',
  'gdk_request',
  'gdk_new_item_pr',
  'gdk_stock',
  'gdk_opname',
  'master_asset',
  'master_initials',
  'master_tech',
  'gdk_sparepart',
  'master_uom',
  'master_vendor',
  'master_tool',
  'master_areas',
  'master_rooms',
  'tool_loans',
  'notif_center',
]);

const READ_ONLY_MODULES: ReadonlySet<ModuleKey> = new Set([
  'dashboard',
  'act_logbook',
  'wo_list',
  'pm_schedule',
  'outstanding_activity',
  'outstanding_wo',
  'suhu_input',
  'suhu_history',
  'lbi_monitoring',
  'lbi_layout',
  'gdk_summary',
  'gdk_new_item_pr',
  'master_asset',
  'master_initials',
  'notif_center',
]);

export function canAccessModule(role: UserRole | undefined | null, moduleKey: ModuleKey): boolean {
  if (!role) return false;

  if (role === 'super_admin') {
    return (
      SUPER_ADMIN_ONLY_MODULES.has(moduleKey) ||
      ADMIN_AND_SUPER_MODULES.has(moduleKey) ||
      OPERATIONAL_MODULES.has(moduleKey)
    );
  }

  if (role === 'admin') {
    return ADMIN_AND_SUPER_MODULES.has(moduleKey) || OPERATIONAL_MODULES.has(moduleKey);
  }

  if (
    role === 'supervisor' ||
    role === 'teknisi' ||
    role === 'operator' ||
    role === 'koordinator' ||
    role === 'head_dept' ||
    role === 'plant_manager' ||
    role === 'admin_produksi' ||
    role === 'admin_wh' ||
    role === 'admin_qc'
  ) {
    // STRICT: teknisi & operator TIDAK bisa membuka Web-CAD maupun modul Sistem/Super Admin
    return OPERATIONAL_MODULES.has(moduleKey);
  }

  if (role === 'viewer' || role === 'manager' || role === 'direksi') {
    return READ_ONLY_MODULES.has(moduleKey);
  }

  return false;
}
