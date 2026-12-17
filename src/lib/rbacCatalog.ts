import type { FlaticonName } from '../components/ui/FlaticonIcon';
import type { ModuleKey, UserRole } from '../stores/useTabStore';
import { canAccessModule, isAdminOrSuper, isOperationalRole, isSuperAdmin } from './rbac';

export type CrudAction = 'view' | 'create' | 'edit' | 'delete';

export interface CrudPerm {
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
}

/**
 * Format JSONB fleksibel untuk `app_roles.default_menu_access` dan `users.menu_access`.
 * Mendukung format granular baru (`{ view, create, edit, delete }`) sekaligus
 * backward-compatible dengan format string legacy (`'LTEH'`, `'LT'`, `''`).
 */
export type GranularAccessMap = Record<string, CrudPerm | string>;

export interface RbacSubMenuDef {
  id: string;
  label: string;
  description?: string;
  /** Hanya Admin/Super Admin secara default (bila belum ada override granular). */
  adminOnlyDefault?: boolean;
  /** Hanya Super Admin secara default. */
  superAdminOnlyDefault?: boolean;
  /** Memerlukan role operasional (non-viewer/manager/direksi) untuk tampil secara default. */
  operationalOnlyDefault?: boolean;
}

export interface RbacModuleDef {
  key: ModuleKey;
  label: string;
  icon: FlaticonName;
  groupId: string;
  groupLabel: string;
  subMenus: RbacSubMenuDef[];
}

export interface RbacGroupDef {
  id: string;
  label: string;
  icon: FlaticonName;
  modules: RbacModuleDef[];
}

export const FULL_CRUD: CrudPerm = { view: true, create: true, edit: true, delete: true };
export const NO_CRUD: CrudPerm = { view: false, create: false, edit: false, delete: false };

export function makeSubMenuKey(moduleKey: ModuleKey, subMenuId: string): string {
  return `${moduleKey}.${subMenuId}`;
}

/**
 * Katalog Hierarki Lengkap Menu Utama & Second Sub-Menu MTCCore LBI.
 * Dipakai oleh Tree/Accordion Editor RBAC dan Enforcement di seluruh modul.
 */
export const RBAC_MENU_TREE: RbacGroupDef[] = [
  {
    id: 'grp-utama',
    label: 'Utama',
    icon: 'dashboard-panel',
    modules: [
      {
        key: 'dashboard',
        label: 'Dashboard Utama',
        icon: 'dashboard-panel',
        groupId: 'grp-utama',
        groupLabel: 'Utama',
        subMenus: [
          { id: 'home', label: 'Ringkasan KPI MTC' },
          { id: 'suhu', label: 'Monitoring Suhu & Energi' },
          { id: 'wo', label: 'Persentase WO' },
          { id: 'pm', label: 'Persentase PM' },
          { id: 'teknisi', label: 'Kinerja Teknisi' },
          { id: 'money_expense', label: 'Money Expense' },
          { id: 'gudang', label: 'Gudangku' },
          { id: 'layout', label: 'Monitoring Layout LBI' },
        ],
      },
    ],
  },
  {
    id: 'grp-maintenance',
    label: 'Maintenance Menu',
    icon: 'wrench-simple',
    modules: [
      {
        key: 'act_logbook',
        label: 'Activity (Logbook Shift)',
        icon: 'memo-pad',
        groupId: 'grp-maintenance',
        groupLabel: 'Maintenance Menu',
        subMenus: [
          { id: 'dashboard', label: 'Dashboard Activity' },
          { id: 'input', label: 'Input Logbook', operationalOnlyDefault: true },
          { id: 'outstanding', label: 'Outstanding Activity' },
          { id: 'handover', label: 'Serah Terima Shift' },
          { id: 'history', label: 'History Logbook' },
        ],
      },
      {
        key: 'wo_list',
        label: 'Work Order (WO)',
        icon: 'wrench-simple',
        groupId: 'grp-maintenance',
        groupLabel: 'Maintenance Menu',
        subMenus: [
          { id: 'dashboard', label: 'Dashboard WO' },
          { id: 'input', label: 'Input WO Baru', operationalOnlyDefault: true },
          { id: 'outstanding', label: 'Outstanding WO' },
          { id: 'execution', label: 'Eksekusi & TTD', operationalOnlyDefault: true },
          { id: 'approval', label: 'Approval & Assign', operationalOnlyDefault: true },
          { id: 'closing', label: 'Closing SPV', operationalOnlyDefault: true },
          { id: 'form_settings', label: 'Pengaturan Form WO', adminOnlyDefault: true },
          { id: 'history', label: 'History & FR.PMT.13' },
        ],
      },
      {
        key: 'pm_schedule',
        label: 'Preventive (PM)',
        icon: 'calendar-check',
        groupId: 'grp-maintenance',
        groupLabel: 'Maintenance Menu',
        subMenus: [
          { id: 'monthly_schedule', label: 'Jadwal Bulanan / Input PM' },
          { id: 'outstanding', label: 'Outstanding PM' },
          { id: 'qr_monitoring', label: 'QR Monitoring' },
          { id: 'revision', label: 'Revisi Jadwal' },
          { id: 'master_settings', label: 'Master & Pengaturan PM', adminOnlyDefault: true },
          { id: 'history', label: 'History PM' },
        ],
      },
      {
        key: 'suhu_input',
        label: 'Monitoring Suhu & Energi',
        icon: 'thermometer-half',
        groupId: 'grp-maintenance',
        groupLabel: 'Maintenance Menu',
        subMenus: [
          { id: 'input', label: 'Input Monitoring', operationalOnlyDefault: true },
          { id: 'limits', label: 'Setting Suhu & Energi', adminOnlyDefault: true },
          { id: 'history', label: 'Riwayat Suhu & Foto' },
        ],
      },
      {
        key: 'lbi_monitoring',
        label: 'Monitoring Lampu',
        icon: 'bulb',
        groupId: 'grp-maintenance',
        groupLabel: 'Maintenance Menu',
        subMenus: [
          { id: 'inspect', label: 'Inspeksi Titik Lampu' },
          { id: 'history', label: 'History Penggantian & Monitoring' },
        ],
      },
    ],
  },
  {
    id: 'grp-layout-lbi',
    label: 'Layout LBI',
    icon: 'map-marker',
    modules: [
      {
        key: 'lbi_layout',
        label: 'Layout Multi-Layer',
        icon: 'layers',
        groupId: 'grp-layout-lbi',
        groupLabel: 'Layout LBI',
        subMenus: [],
      },
      {
        key: 'lbi_cad',
        label: 'Edit Layout (Web-CAD)',
        icon: 'drafting-compass',
        groupId: 'grp-layout-lbi',
        groupLabel: 'Layout LBI',
        subMenus: [],
      },
    ],
  },
  {
    id: 'grp-gudangku',
    label: 'Gudangku',
    icon: 'boxes',
    modules: [
      {
        key: 'gdk_summary',
        label: 'Ringkasan Gudangku',
        icon: 'chart-histogram',
        groupId: 'grp-gudangku',
        groupLabel: 'Gudangku',
        subMenus: [
          { id: 'money_expense', label: 'Money Expense' },
          { id: 'gudangku', label: 'Gudangku' },
          { id: 'vendor_rating', label: 'Rating Vendor' },
        ],
      },
      {
        key: 'gdk_purchasing',
        label: 'Pembelian (PR / PO / RO)',
        icon: 'shopping-cart',
        groupId: 'grp-gudangku',
        groupLabel: 'Gudangku',
        subMenus: [
          { id: 'pr', label: 'PR (Purchase Request)' },
          { id: 'po_ro', label: 'PO & RO' },
          { id: 'history', label: 'History Pembelian' },
        ],
      },
      {
        key: 'gdk_request',
        label: 'Permintaan & Kalendar',
        icon: 'clipboard-list-check',
        groupId: 'grp-gudangku',
        groupLabel: 'Gudangku',
        subMenus: [
          { id: 'requests', label: 'Permintaan Barang' },
          { id: 'dit_rit', label: 'DIT / RIT' },
          { id: 'calendar', label: 'Kalendar Terpadu' },
        ],
      },
      {
        key: 'gdk_new_item_pr',
        label: 'Permintaan Barang Baru',
        icon: 'add-document',
        groupId: 'grp-gudangku',
        groupLabel: 'Gudangku',
        subMenus: [
          { id: 'input', label: 'Input Permintaan', operationalOnlyDefault: true },
          { id: 'history', label: 'History Permintaan' },
        ],
      },
      {
        key: 'gdk_stock',
        label: 'Inventory & Stok',
        icon: 'boxes',
        groupId: 'grp-gudangku',
        groupLabel: 'Gudangku',
        subMenus: [
          { id: 'stock', label: 'Stok & Rekapitulasi' },
          { id: 'mutations', label: 'Mutasi & Reservasi' },
          { id: 'opname', label: 'Stock Opname' },
          { id: 'accurate', label: 'Cocokkan Accurate' },
          { id: 'uom', label: 'Kategori & Satuan (UOM)' },
          { id: 'usage', label: 'Penggunaan & Pengambil' },
        ],
      },
      {
        key: 'master_uom',
        label: 'Kategori & Satuan (UOM)',
        icon: 'tags',
        groupId: 'grp-gudangku',
        groupLabel: 'Gudangku',
        subMenus: [
          { id: 'sparepart_cat', label: 'Kategori Sparepart' },
          { id: 'uom', label: 'Satuan (UOM)' },
          { id: 'asset_cat', label: 'Kategori Pekerjaan' },
        ],
      },
    ],
  },
  {
    id: 'grp-database',
    label: 'Database',
    icon: 'database',
    modules: [
      {
        key: 'gdk_sparepart',
        label: '1. Sparepart',
        icon: 'box-open',
        groupId: 'grp-database',
        groupLabel: 'Database',
        subMenus: [],
      },
      {
        key: 'master_tech',
        label: '2. Teknisi & Shift',
        icon: 'users',
        groupId: 'grp-database',
        groupLabel: 'Database',
        subMenus: [
          { id: 'list', label: 'Teknisi' },
          { id: 'shift', label: 'Jam Operasional', adminOnlyDefault: true },
        ],
      },
      {
        key: 'master_areas',
        label: '3. Gedung',
        icon: 'building',
        groupId: 'grp-database',
        groupLabel: 'Database',
        subMenus: [],
      },
      {
        key: 'master_rooms',
        label: '4. Ruangan / Area',
        icon: 'map-marker',
        groupId: 'grp-database',
        groupLabel: 'Database',
        subMenus: [],
      },
      {
        key: 'master_asset',
        label: '5. Alat / Mesin',
        icon: 'microchip',
        groupId: 'grp-database',
        groupLabel: 'Database',
        subMenus: [
          { id: 'mesin', label: 'Master Mesin' },
          { id: 'inisial', label: 'Master Inisial Mesin' },
          { id: 'alat', label: 'Master Alat Kerja MTC' },
        ],
      },
      {
        key: 'master_initials',
        label: '6. Master Inisial Mesin',
        icon: 'tags',
        groupId: 'grp-database',
        groupLabel: 'Database',
        subMenus: [],
      },
      {
        key: 'master_signatures',
        label: '7. Master Tanda Tangan',
        icon: 'pencil',
        groupId: 'grp-database',
        groupLabel: 'Database',
        subMenus: [],
      },
      {
        key: 'gdk_setting',
        label: '8. Pengaturan Data',
        icon: 'settings-sliders',
        groupId: 'grp-database',
        groupLabel: 'Database',
        subMenus: [
          { id: 'setting', label: 'Setting Gudangku & Aktivitas' },
          { id: 'excel', label: 'Gabung Excel (Activity)' },
          { id: 'vendor', label: 'Master Vendor' },
        ],
      },
    ],
  },
  {
    id: 'grp-tools',
    label: 'Inventaris Alat',
    icon: 'tool-box',
    modules: [
      {
        key: 'tool_loans',
        label: 'Peminjaman Alat',
        icon: 'tool-box',
        groupId: 'grp-tools',
        groupLabel: 'Inventaris Alat',
        subMenus: [
          { id: 'available', label: 'Daftar Alat' },
          { id: 'active_loans', label: 'Sedang Dipinjam' },
          { id: 'history', label: 'Riwayat Peminjaman' },
        ],
      },
    ],
  },
  {
    id: 'grp-notifikasi',
    label: 'Notifikasi',
    icon: 'bell',
    modules: [
      {
        key: 'notif_center',
        label: 'Pusat Notifikasi',
        icon: 'bell',
        groupId: 'grp-notifikasi',
        groupLabel: 'Notifikasi',
        subMenus: [],
      },
      {
        key: 'notif_setting',
        label: 'Setting Notifikasi',
        icon: 'settings',
        groupId: 'grp-notifikasi',
        groupLabel: 'Notifikasi',
        subMenus: [],
      },
    ],
  },
  {
    id: 'grp-sistem',
    label: 'Pengaturan Sistem & Akun',
    icon: 'shield-check',
    modules: [
      {
        key: 'sys_devices',
        label: 'Perangkat & Token Teknisi',
        icon: 'smartphone',
        groupId: 'grp-sistem',
        groupLabel: 'Pengaturan Sistem & Akun',
        subMenus: [],
      },
      {
        key: 'sys_users',
        label: 'Manajemen Akun & RBAC',
        icon: 'users',
        groupId: 'grp-sistem',
        groupLabel: 'Pengaturan Sistem & Akun',
        subMenus: [
          { id: 'accounts', label: 'Daftar Akun & Device' },
          { id: 'matrix', label: 'Matriks Hak Akses (Role)' },
        ],
      },
      {
        key: 'sys_security',
        label: 'WiFi Kantor & Geofencing',
        icon: 'shield-check',
        groupId: 'grp-sistem',
        groupLabel: 'Pengaturan Sistem & Akun',
        subMenus: [],
      },
      {
        key: 'sys_logs_utils',
        label: 'Log Akses & Utilitas Sistem',
        icon: 'document',
        groupId: 'grp-sistem',
        groupLabel: 'Pengaturan Sistem & Akun',
        subMenus: [],
      },
    ],
  },
];

export const RBAC_MODULE_MAP: ReadonlyMap<ModuleKey, RbacModuleDef> = new Map(
  RBAC_MENU_TREE.flatMap((g) => g.modules.map((m) => [m.key, m] as const))
);

/**
 * Mengurai format permission baik objek `{ view, create, edit, delete }`
 * maupun string legacy `'LTEH'` / `'LT'` / `''`.
 */
export function parseCrudPerm(raw: unknown): CrudPerm | null {
  if (raw == null) return null;

  if (typeof raw === 'string') {
    const up = raw.trim().toUpperCase();
    if (!up) return { ...NO_CRUD };
    const create = up.includes('T');
    const edit = up.includes('E');
    const del = up.includes('H');
    const view = up.includes('L') || create || edit || del;
    return { view, create, edit, delete: del };
  }

  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (
      'view' in obj ||
      'create' in obj ||
      'edit' in obj ||
      'delete' in obj
    ) {
      const create = Boolean(obj.create);
      const edit = Boolean(obj.edit);
      const del = Boolean(obj.delete);
      const view = Boolean(obj.view) || create || edit || del;
      return { view, create, edit, delete: del };
    }
  }

  return null;
}

/**
 * Memetakan moduleKey legacy/alias ke pasangan (moduleKey, subMenuId?) kanonik.
 */
export function normalizeModuleTarget(
  moduleKey: ModuleKey,
  subMenuId?: string
): { moduleKey: ModuleKey; subMenuId?: string } {
  if (subMenuId) return { moduleKey, subMenuId };
  switch (moduleKey) {
    case 'outstanding_activity':
      return { moduleKey: 'act_logbook', subMenuId: 'outstanding' };
    case 'outstanding_wo':
      return { moduleKey: 'wo_list', subMenuId: 'outstanding' };
    case 'wo_new':
      return { moduleKey: 'wo_list', subMenuId: 'input' };
    case 'suhu_history':
      return { moduleKey: 'suhu_input', subMenuId: 'history' };
    case 'suhu_limits':
      return { moduleKey: 'suhu_input', subMenuId: 'limits' };
    case 'suhu_shift':
    case 'sys_shift_rules':
      return { moduleKey: 'master_tech', subMenuId: 'shift' };
    case 'gdk_opname':
      return { moduleKey: 'gdk_stock', subMenuId: 'opname' };
    case 'pm_checklist':
      return { moduleKey: 'pm_schedule', subMenuId: 'monthly_schedule' };
    default:
      return { moduleKey, subMenuId };
  }
}

/**
 * Default permission bawaan sistem (fallback aman bila key belum dikonfigurasi di JSONB).
 * Menjamin akun existing tidak pernah kehilangan akses saat migrasi pertama kali.
 */
export function resolveDefaultCrud(
  role: UserRole | undefined | null,
  moduleKey: ModuleKey,
  subMenuId?: string
): CrudPerm {
  if (!role) return { ...NO_CRUD };
  if (isSuperAdmin(role)) return { ...FULL_CRUD };

  const norm = normalizeModuleTarget(moduleKey, subMenuId);
  if (!canAccessModule(role, norm.moduleKey)) {
    return { ...NO_CRUD };
  }

  const modDef = RBAC_MODULE_MAP.get(norm.moduleKey);
  const subDef = norm.subMenuId
    ? modDef?.subMenus.find((s) => s.id === norm.subMenuId)
    : undefined;

  if (subDef?.superAdminOnlyDefault) {
    return { ...NO_CRUD };
  }
  if (subDef?.adminOnlyDefault && !isAdminOrSuper(role)) {
    return { ...NO_CRUD };
  }
  if (subDef?.operationalOnlyDefault && !isOperationalRole(role)) {
    return { ...NO_CRUD };
  }

  if (role === 'admin') {
    return { ...FULL_CRUD };
  }

  if (role === 'viewer' || role === 'manager' || role === 'direksi') {
    return { view: true, create: false, edit: false, delete: false };
  }

  // Operational roles (teknisi, supervisor, operator, koordinator, admin_wh, dll.)
  const canDefaultDelete =
    role === 'supervisor' ||
    role === 'koordinator' ||
    role === 'head_dept' ||
    role === 'plant_manager' ||
    role === 'admin_wh';

  return {
    view: true,
    create: true,
    edit: true,
    delete: canDefaultDelete,
  };
}

const SUPER_ADMIN_HARD_LOCKED_MODULES: ReadonlySet<ModuleKey> = new Set([
  'sys_devices',
  'sys_security',
  'sys_settings',
  'sys_backup',
]);

/**
 * Resolusi hak akses efektif (Role Default + User Override + Fallback Aman).
 * Aturan permanen: `super_admin` SELALU mendapatkan Full CRUD di seluruh menu & sub-menu.
 * Modul eksklusif Super Admin (`sys_devices`, `sys_security`, `sys_settings`, `sys_backup`)
 * tidak dapat dieskalasi ke role non-super_admin melalui JSONB.
 */
export function resolveEffectiveCrud(params: {
  role: UserRole | undefined | null;
  roleAccess?: Record<string, unknown> | null;
  userAccess?: Record<string, unknown> | null;
  moduleKey: ModuleKey;
  subMenuId?: string;
}): CrudPerm {
  const { role, roleAccess, userAccess, moduleKey, subMenuId } = params;
  if (!role) return { ...NO_CRUD };
  if (isSuperAdmin(role)) return { ...FULL_CRUD };

  const norm = normalizeModuleTarget(moduleKey, subMenuId);
  if (SUPER_ADMIN_HARD_LOCKED_MODULES.has(norm.moduleKey)) {
    return { ...NO_CRUD };
  }
  const rMap = (roleAccess && typeof roleAccess === 'object' ? roleAccess : {}) as Record<
    string,
    unknown
  >;
  const uMap = (userAccess && typeof userAccess === 'object' ? userAccess : {}) as Record<
    string,
    unknown
  >;

  const defaultPerm = resolveDefaultCrud(role, norm.moduleKey, norm.subMenuId);

  if (norm.subMenuId) {
    const subKey = makeSubMenuKey(norm.moduleKey, norm.subMenuId);
    const uSub = parseCrudPerm(uMap[subKey]);
    if (uSub) return uSub;

    const uMod = parseCrudPerm(uMap[norm.moduleKey]);
    if (uMod && !uMod.view) return { ...NO_CRUD };

    const rSub = parseCrudPerm(rMap[subKey]);
    if (rSub) return rSub;

    if (uMod) {
      // User override set di level modul saja: tetap hormati default admin/operational sub-menu
      if (!defaultPerm.view) return { ...NO_CRUD };
      return uMod;
    }

    const rMod = parseCrudPerm(rMap[norm.moduleKey]);
    if (rMod) {
      if (!rMod.view) return { ...NO_CRUD };
      if (!defaultPerm.view) return { ...NO_CRUD };
      return rMod;
    }

    return defaultPerm;
  }

  // Level Menu Utama (tanpa subMenuId)
  const modDef = RBAC_MODULE_MAP.get(norm.moduleKey);
  const uMod = parseCrudPerm(uMap[norm.moduleKey]);
  const rMod = parseCrudPerm(rMap[norm.moduleKey]);

  if (modDef && modDef.subMenus.length > 0) {
    // Cek apakah minimal 1 sub-menu bisa dilihat (View)
    const subPerms = modDef.subMenus.map((s) =>
      resolveEffectiveCrud({
        role,
        roleAccess: rMap,
        userAccess: uMap,
        moduleKey: norm.moduleKey,
        subMenuId: s.id,
      })
    );
    const anyView = subPerms.some((p) => p.view);
    if (!anyView) return { ...NO_CRUD };
    return {
      view: true,
      create: uMod ? uMod.create : subPerms.some((p) => p.create),
      edit: uMod ? uMod.edit : subPerms.some((p) => p.edit),
      delete: uMod ? uMod.delete : subPerms.some((p) => p.delete),
    };
  }

  if (uMod) return uMod;
  if (rMod) return rMod;
  return defaultPerm;
}

/**
 * Membangun snapshot lengkap (semua menu & sub-menu) sebagai objek `{ view, create, edit, delete }`
 * untuk ditampilkan di UI Editor RBAC Tree/Accordion.
 */
export function buildEditableAccessSnapshot(
  role: UserRole,
  roleAccess?: Record<string, unknown> | null,
  userAccess?: Record<string, unknown> | null
): Record<string, CrudPerm> {
  const out: Record<string, CrudPerm> = {};
  for (const grp of RBAC_MENU_TREE) {
    for (const mod of grp.modules) {
      out[mod.key] = resolveEffectiveCrud({
        role,
        roleAccess,
        userAccess,
        moduleKey: mod.key,
      });
      for (const sub of mod.subMenus) {
        const subKey = makeSubMenuKey(mod.key, sub.id);
        out[subKey] = resolveEffectiveCrud({
          role,
          roleAccess,
          userAccess,
          moduleKey: mod.key,
          subMenuId: sub.id,
        });
      }
    }
  }
  return out;
}
