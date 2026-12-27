import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, startTransition } from 'react';
import { createPortal } from 'react-dom';
import { useTabStore, ModuleKey, UserRole } from '../../stores/useTabStore';
import { isAdminOrSuper, isSuperAdmin } from '../../lib/rbac';
import { normalizeModuleTarget } from '../../lib/rbacCatalog';
import { preloadModule, preloadModules } from '../../lib/modulePreloader';
import { useGranularRbac } from '../../hooks/useGranularRbac';
import { useActivityOutstandings } from '../../hooks/useActivityFr43Queries';
import { useWorkOrdersV4 } from '../../hooks/useMaintenanceQueries';
import { usePendingDevicesCount, useShiftRulesConfig } from '../../hooks/useShiftSecurityQueries';
import { useServerTime } from '../../hooks/useServerTime';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { useActiveShiftPmAlerts } from '../../hooks/useActiveShiftPmAlerts';
import { usePendingNewItemPrCount } from '../../hooks/useNewItemPrQueries';
import {
  WORK_ORDER_OUTSTANDING_STATUSES,
  isItemVisibleInShift,
  resolveCurrentOperationalShift,
} from '../../utils/outstandingShiftHelpers';
import { FlaticonIcon, type FlaticonName } from '../ui/FlaticonIcon';

interface SubMenuOption {
  tabId: string;
  moduleKey: ModuleKey;
  title: string;
  description: string;
  icon: FlaticonName;
  section?: string;
  defaultSubTabTitle?: string;
}

interface NavGroup {
  id: string;
  label: string;
  tagline: string;
  icon: FlaticonName;
  roles?: UserRole[];
  extraModuleKeys?: ModuleKey[];
  directTab?: {
    tabId: string;
    moduleKey: ModuleKey;
    title: string;
    pinned?: boolean;
  };
  subMenus?: SubMenuOption[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'grp-utama',
    label: 'Utama',
    tagline: 'Ringkasan KPI, suhu, energi, WO, PM, gudang & layout',
    icon: 'dashboard-panel',
    directTab: {
      tabId: 'tab-dashboard',
      moduleKey: 'dashboard',
      title: 'Dashboard',
      pinned: true,
    },
  },
  {
    id: 'grp-maintenance',
    label: 'Maintenance Menu',
    tagline: 'Activity, Work Order, Preventive PM, Monitoring Suhu & Lampu',
    icon: 'wrench-simple',
    extraModuleKeys: [
      'wo_new',
      'pm_checklist',
      'outstanding_activity',
      'outstanding_wo',
      'suhu_history',
      'suhu_limits',
    ],
    subMenus: [
      {
        tabId: 'tab-act-logbook',
        moduleKey: 'act_logbook',
        title: 'Activity (Logbook Shift)',
        description: 'Logbook shift, pemakaian part, Outstanding & serah terima',
        icon: 'memo-pad',
        defaultSubTabTitle: 'Dashboard Activity',
      },
      {
        tabId: 'tab-wo-main',
        moduleKey: 'wo_list',
        title: 'Work Order (WO)',
        description: 'Daftar WO, Outstanding WO, eksekusi, approval & FR.PMT.13',
        icon: 'wrench-simple',
        defaultSubTabTitle: 'Daftar Work Order',
      },
      {
        tabId: 'tab-pm-schedule',
        moduleKey: 'pm_schedule',
        title: 'Preventive (PM)',
        description: 'Jadwal bulanan, Outstanding PM, QR Monitoring & history PM',
        icon: 'calendar-check',
        defaultSubTabTitle: 'Jadwal & Monitoring PM',
      },
      {
        tabId: 'tab-suhu-input',
        moduleKey: 'suhu_input',
        title: 'Monitoring Suhu & Energi',
        description: 'Input Shift 1–3, batas Min/Max & riwayat foto',
        icon: 'thermometer-half',
        defaultSubTabTitle: 'Input Suhu & Energi',
      },
      {
        tabId: 'tab-lbi-monitoring',
        moduleKey: 'lbi_monitoring',
        title: 'Monitoring Lampu',
        description: 'Inspeksi titik Layout LBI & riwayat penggantian',
        icon: 'bulb',
      },
    ],
  },
  {
    id: 'grp-layout-lbi',
    label: 'Layout LBI',
    tagline: 'Denah interaktif 3 area, 6 layer & editor Web-CAD',
    icon: 'map-marker',
    subMenus: [
      {
        tabId: 'tab-lbi-layout',
        moduleKey: 'lbi_layout',
        title: 'Layout Multi-Layer',
        description: 'Penerangan, EMG, CCTV, Panel Listrik, AC Unit & Air Curtain',
        icon: 'map-marker',
      },
      {
        tabId: 'tab-lbi-cad',
        moduleKey: 'lbi_cad',
        title: 'Edit Layout Web-CAD',
        description: 'Editor partisi, label ruang & titik komponen',
        icon: 'drafting-compass',
      },
    ],
  },
  {
    id: 'grp-gudangku',
    label: 'Gudangku',
    tagline: 'Belanja MTC, pembelian PR/PO/RO, permintaan & stok',
    icon: 'boxes',
    extraModuleKeys: ['gdk_opname'],
    subMenus: [
      {
        tabId: 'tab-gdk-summary',
        moduleKey: 'gdk_summary',
        title: 'Money Expense & Gudangku',
        description: 'Belanja MTC, stok part & rating harga vendor',
        icon: 'chart-histogram',
      },
      {
        tabId: 'tab-gdk-purchasing',
        moduleKey: 'gdk_purchasing',
        title: 'Pembelian (PR / PO / RO)',
        description: 'Purchase Request, Purchase Order & Receiving Order',
        icon: 'shopping-cart',
      },
      {
        tabId: 'tab-gdk-request',
        moduleKey: 'gdk_request',
        title: 'Permintaan & Kalendar',
        description: 'Permintaan barang, DIT/RIT & kalendar terpadu',
        icon: 'clipboard-list-check',
      },
      {
        tabId: 'tab-gdk-new-item-pr',
        moduleKey: 'gdk_new_item_pr',
        title: 'Permintaan Barang Baru',
        description: 'Pengajuan barang jenis baru, TTD digital & cetak A4',
        icon: 'document',
        defaultSubTabTitle: 'Form Barang Baru',
      },
      {
        tabId: 'tab-gdk-stock',
        moduleKey: 'gdk_stock',
        title: 'Inventory & Stok',
        description: 'Stok aktual, cocokkan Accurate, mutasi & stock opname',
        icon: 'package',
      },
      {
        tabId: 'tab-master-uom',
        moduleKey: 'master_uom',
        title: 'Kategori & Satuan (UOM)',
        description: 'Kategori sparepart, kategori pekerjaan & satuan UOM',
        icon: 'layers',
        defaultSubTabTitle: 'Kategori & Satuan (UOM)',
      },
    ],
  },
  {
    id: 'grp-database',
    label: 'Database',
    tagline: 'Master sparepart, teknisi, lokasi, aset & pengaturan',
    icon: 'database',
    extraModuleKeys: ['master_tool', 'master_vendor', 'gdk_merge', 'suhu_shift', 'sys_shift_rules'],
    subMenus: [
      {
        section: 'MASTER DATA',
        tabId: 'tab-gdk-sparepart',
        moduleKey: 'gdk_sparepart',
        title: '1. Sparepart',
        description: 'Daftar sparepart, konversi satuan, stok min/max & QR 35x35 mm',
        icon: 'package',
        defaultSubTabTitle: 'Daftar Master Sparepart',
      },
      {
        section: 'MASTER DATA',
        tabId: 'tab-master-tech',
        moduleKey: 'master_tech',
        title: '2. Teknisi & Shift',
        description: 'Master teknisi & jam operasional shift',
        icon: 'users',
      },
      {
        section: 'LOKASI & ASET',
        tabId: 'tab-master-areas',
        moduleKey: 'master_areas',
        title: '3. Gedung',
        description: 'Daftar gedung induk fasilitas LBI',
        icon: 'building',
      },
      {
        section: 'LOKASI & ASET',
        tabId: 'tab-master-rooms',
        moduleKey: 'master_rooms',
        title: '4. Ruangan / Area',
        description: 'Daftar ruangan & area per gedung (kode RM01, RM02)',
        icon: 'apps',
      },
      {
        section: 'LOKASI & ASET',
        tabId: 'tab-master-asset',
        moduleKey: 'master_asset',
        title: '5. Alat / Mesin',
        description: 'Kartu mesin, QR 50x50 mm & master alat kerja MTC',
        icon: 'microchip',
      },
      {
        section: 'LOKASI & ASET',
        tabId: 'tab-master-initials',
        moduleKey: 'master_initials',
        title: '6. Master Inisial Mesin',
        description: 'Kamus inisial 3 huruf kapital untuk kode equipment',
        icon: 'tags',
      },
      {
        section: 'MASTER DATA',
        tabId: 'tab-master-signatures',
        moduleKey: 'master_signatures',
        title: '7. Master Tanda Tangan',
        description: 'Daftar TTD PNG transparan untuk dokumen MTC',
        icon: 'pencil',
      },
      {
        section: 'PENGATURAN & UTILITAS',
        tabId: 'tab-gdk-setting',
        moduleKey: 'gdk_setting',
        title: '8. Pengaturan Data',
        description: 'Setting Gudangku, jenis aktivitas, gabung Excel & vendor',
        icon: 'settings-sliders',
      },
    ],
  },
  {
    id: 'grp-inventaris-alat',
    label: 'Inventaris Alat',
    tagline: 'Peminjaman & pengembalian alat kerja MTC',
    icon: 'tool-box',
    subMenus: [
      {
        tabId: 'tab-tool-loans',
        moduleKey: 'tool_loans',
        title: 'Peminjaman Alat',
        description: 'Pinjam, kembalikan & registrasi alat ke Master Alat',
        icon: 'tool-box',
      },
    ],
  },
  {
    id: 'grp-notifikasi',
    label: 'Notifikasi',
    tagline: 'Daftar notifikasi lintas modul & pengaturan penerima',
    icon: 'bell',
    subMenus: [
      {
        tabId: 'tab-notif-center',
        moduleKey: 'notif_center',
        title: 'Pusat Notifikasi',
        description: 'Notifikasi WO, PM, Gudangku & Laporan QR',
        icon: 'bell',
      },
      {
        tabId: 'tab-notif-setting',
        moduleKey: 'notif_setting',
        title: 'Setting Notifikasi',
        description: 'Penerima default & daftar TTD penanda',
        icon: 'settings-sliders',
      },
    ],
  },
  {
    id: 'grp-sistem',
    label: 'Pengaturan Sistem & Akun',
    tagline: 'Perangkat, akun & RBAC, keamanan WiFi/GPS & log',
    icon: 'shield-check',
    roles: ['super_admin', 'admin'],
    extraModuleKeys: ['sys_settings', 'sys_audit', 'sys_backup', 'sys_logs', 'sys_health'],
    subMenus: [
      {
        tabId: 'tab-sys-devices',
        moduleKey: 'sys_devices',
        title: '1. Perangkat & Token Teknisi',
        description: 'Approval perangkat, label HP ops & status Aktif/Suspend',
        icon: 'microchip',
      },
      {
        tabId: 'tab-sys-users',
        moduleKey: 'sys_users',
        title: '2. Manajemen Akun & Device',
        description: 'Akun, role, hak akses RBAC & binding perangkat',
        icon: 'user-add',
      },
      {
        tabId: 'tab-sys-security',
        moduleKey: 'sys_security',
        title: '3. WiFi Kantor & Geofencing',
        description: 'Kunci akses teknisi, IP WiFi LBI & radius GPS',
        icon: 'map-marker',
      },
      {
        tabId: 'tab-sys-logs-utils',
        moduleKey: 'sys_logs_utils',
        title: '4. Log Akses & Utilitas Sistem',
        description: 'Audit akses, pengaturan umum, backup & kesehatan data',
        icon: 'settings-sliders',
      },
    ],
  },
];

interface SpotlightInfoCardProps {
  sub: SubMenuOption;
  groupTagline: string;
  isOpenInTab: boolean;
}

const SpotlightInfoCard: React.FC<SpotlightInfoCardProps> = React.memo(
  ({ sub, groupTagline, isOpenInTab }) => (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none w-[min(264px,calc(100vw-4.5rem))] bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/80 shadow-[var(--shadow-luxury-popover)] p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
          <FlaticonIcon name={sub.icon} variant="sr" size="xs" />
          Info modul
        </span>
        {isOpenInTab && (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium mieruka-pill-normal">
            Terbuka
          </span>
        )}
      </div>

      <div className="mt-2 space-y-1">
        <h4 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] leading-snug">
          {sub.title}
        </h4>
        <p className="text-[11px] text-[#475569] dark:text-slate-400 leading-relaxed">
          {sub.description}
        </p>
        <p className="text-[10px] text-slate-500 dark:text-slate-400 pt-1.5 border-t border-slate-200 dark:border-slate-700/60">
          {groupTagline}
        </p>
      </div>
    </div>
  )
);
SpotlightInfoCard.displayName = 'SpotlightInfoCard';

interface FloatingGroupPopoverProps {
  group: NavGroup;
  anchorTop: number;
  tabs: { id: string }[];
  activeTabId: string;
  outstandingCount: number;
  outstandingWoCount: number;
  pmAlertCount: number;
  pendingDevicesCount: number;
  pendingNewItemPrCount: number;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  onSelectSub: (sub: SubMenuOption) => void;
  onSelectActivityOutstanding: () => void;
  onSelectWoOutstanding: () => void;
  onSelectPmOutstanding: () => void;
  onClose: () => void;
}

const FloatingGroupPopover: React.FC<FloatingGroupPopoverProps> = ({
  group,
  anchorTop,
  tabs,
  activeTabId,
  outstandingCount,
  outstandingWoCount,
  pmAlertCount,
  pendingDevicesCount,
  pendingNewItemPrCount,
  popoverRef,
  onSelectSub,
  onSelectActivityOutstanding,
  onSelectWoOutstanding,
  onSelectPmOutstanding,
  onClose,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [hoveredSub, setHoveredSub] = useState<SubMenuOption | null>(null);

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const minTop = 48;
    const viewportMaxBottom = window.innerHeight - 12;
    const height = el.offsetHeight;
    const clamped = Math.max(minTop, Math.min(anchorTop, viewportMaxBottom - height));
    el.style.top = `${clamped}px`;
  }, [anchorTop, group.id, hoveredSub]);

  if (!group.subMenus || group.subMenus.length === 0) return null;

  const gridColsClass =
    group.subMenus.length >= 5
      ? 'grid-cols-2 sm:grid-cols-3'
      : group.subMenus.length === 1
        ? 'grid-cols-1'
        : 'grid-cols-2';

  const content = (
    <div
      ref={(node) => {
        cardRef.current = node;
        popoverRef.current = node;
      }}
      style={{ top: `${Math.max(48, anchorTop)}px` }}
      className="fixed left-14 pl-2 z-[70] flex flex-col sm:flex-row items-start gap-2 max-w-[calc(100vw-4rem)] max-h-[calc(100vh-3.5rem)] overflow-y-auto sm:overflow-visible"
    >
      {/* Grid Kotak Ikon + Nama Menu */}
      <div
        onMouseLeave={() => setHoveredSub(null)}
        className="w-[min(384px,calc(100vw-4.5rem))] max-h-[calc(100vh-4rem)] overflow-y-auto bg-white dark:bg-[#182234] text-[#0f172a] dark:text-[#f8fafc] rounded-xl shadow-[var(--shadow-luxury-popover)] border border-slate-200 dark:border-slate-700/80 p-3 lenis-scroller"
      >
        <div className="px-1 pb-2 mb-2 border-b border-slate-200 dark:border-slate-700/70 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
            <FlaticonIcon name={group.icon} variant="sr" size="sm" />
            {group.label}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel menu"
            className="w-6 h-6 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
          >
            <FlaticonIcon name="cross-small" size="xs" />
          </button>
        </div>

        {(() => {
          const hasSections = group.subMenus.some((s) => Boolean(s.section));
          const renderTile = (sub: SubMenuOption) => {
            const alreadyOpen = tabs.some((t) => t.id === sub.tabId);
            const isTabActive = activeTabId === sub.tabId;
            const isHovered = hoveredSub?.tabId === sub.tabId;

            return (
              <button
                key={sub.tabId}
                type="button"
                onMouseEnter={() => {
                  setHoveredSub(sub);
                  preloadModule(sub.moduleKey);
                }}
                onFocus={() => {
                  setHoveredSub(sub);
                  preloadModule(sub.moduleKey);
                }}
                onClick={() => onSelectSub(sub)}
                className={`relative rounded-xl border p-2.5 flex flex-col items-center justify-center text-center gap-1.5 min-h-22 cursor-pointer transition-colors group ${
                  isHovered || isTabActive
                    ? 'bg-amber-50/70 dark:bg-[#1e293b] border-amber-400/70 dark:border-amber-500/45'
                    : 'bg-slate-50 dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 hover:border-amber-400/60 hover:bg-amber-50/40 dark:hover:bg-[#1e293b]'
                }`}
              >
                {sub.moduleKey === 'pm_schedule' && pmAlertCount > 0 && (
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onSelectPmOutstanding();
                    }}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        ev.stopPropagation();
                        onSelectPmOutstanding();
                      }
                    }}
                    title={`${pmAlertCount} jadwal PM H-2 s/d Hari Ini`}
                    className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums bg-rose-600 text-white hover:bg-rose-500 badge-soft-pulse"
                  >
                    {pmAlertCount}
                  </span>
                )}
                {sub.moduleKey === 'act_logbook' && outstandingCount > 0 && (
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onSelectActivityOutstanding();
                    }}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        ev.stopPropagation();
                        onSelectActivityOutstanding();
                      }
                    }}
                    title={`${outstandingCount} Outstanding Activity aktif`}
                    className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums mieruka-pill-kritis badge-soft-pulse"
                  >
                    {outstandingCount}
                  </span>
                )}
                {sub.moduleKey === 'wo_list' && outstandingWoCount > 0 && (
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onSelectWoOutstanding();
                    }}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        ev.stopPropagation();
                        onSelectWoOutstanding();
                      }
                    }}
                    title={`${outstandingWoCount} Outstanding WO aktif`}
                    className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums mieruka-pill-waspada"
                  >
                    {outstandingWoCount}
                  </span>
                )}
                {sub.moduleKey === 'sys_devices' && pendingDevicesCount > 0 && (
                  <span
                    title={`${pendingDevicesCount} perangkat menunggu approval`}
                    className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums bg-red-600 text-white badge-soft-pulse"
                  >
                    {pendingDevicesCount}
                  </span>
                )}
                {sub.moduleKey === 'gdk_new_item_pr' && pendingNewItemPrCount > 0 && (
                  <span
                    title={`${pendingNewItemPrCount} permintaan barang baru`}
                    className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums bg-red-600 text-white badge-soft-pulse"
                  >
                    {pendingNewItemPrCount}
                  </span>
                )}
                {alreadyOpen && (
                  <span
                    title="Tab terbuka"
                    className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-emerald-500"
                  />
                )}

                <span
                  className={`w-8 h-8 rounded-lg flex items-center justify-center border transition-colors ${
                    isHovered || isTabActive
                      ? 'bg-[#f59e0b] border-amber-500 text-[#0f172a]'
                      : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-700 text-amber-700 dark:text-[#f59e0b] group-hover:border-amber-400'
                  }`}
                >
                  <FlaticonIcon
                    name={sub.icon}
                    variant={isHovered || isTabActive || alreadyOpen ? 'sr' : 'rr'}
                    size="md"
                  />
                </span>

                <span
                  className={`text-[11px] font-medium leading-tight line-clamp-2 ${
                    isHovered || isTabActive
                      ? 'text-amber-900 dark:text-amber-300'
                      : 'text-[#0f172a] dark:text-[#f8fafc]'
                  }`}
                >
                  {sub.title}
                </span>
              </button>
            );
          };

          if (!hasSections) {
            return (
              <div className={`grid ${gridColsClass} gap-2`}>{group.subMenus.map(renderTile)}</div>
            );
          }

          const sections: Array<{ name: string; items: SubMenuOption[] }> = [];
          group.subMenus.forEach((sub) => {
            const name = sub.section || 'Lainnya';
            const existing = sections.find((sec) => sec.name === name);
            if (existing) existing.items.push(sub);
            else sections.push({ name, items: [sub] });
          });

          return (
            <div className="space-y-2.5">
              {sections.map((sec) => (
                <div key={sec.name} className="space-y-1.5">
                  <p className="text-[10px] font-semibold text-slate-500 dark:text-amber-300/90 px-1">
                    {sec.name}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {sec.items.map(renderTile)}
                  </div>
                </div>
              ))}
            </div>
          );
        })()}
      </div>

      {/* Hover Spotlight Non-Clickable (Instant 0ms) */}
      {hoveredSub && (
        <SpotlightInfoCard
          sub={hoveredSub}
          groupTagline={group.tagline}
          isOpenInTab={tabs.some((t) => t.id === hoveredSub.tabId)}
        />
      )}
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};

export const SidebarPopover: React.FC = React.memo(() => {
  const currentUser = useTabStore((s) => s.currentUser);
  const tabs = useTabStore((s) => s.tabs);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const openTab = useTabStore((s) => s.openTab);
  const setPendingPmNavigation = useTabStore((s) => s.setPendingPmNavigation);
  const setPendingActivitySection = useTabStore((s) => s.setPendingActivitySection);
  const setPendingWoSection = useTabStore((s) => s.setPendingWoSection);

  const isAdmin = isAdminOrSuper(currentUser?.role);
  const sessionShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const { data: shiftRules = [] } = useShiftRulesConfig();
  const { wibTimeShort } = useServerTime(60_000);
  const activeShiftNo = resolveCurrentOperationalShift(
    shiftRules,
    wibTimeShort,
    sessionShiftCode,
    isAdmin
  );

  const { data: outstandings = [] } = useActivityOutstandings();
  const outstandingCount = useMemo(
    () =>
      outstandings.filter(
        (o) => o.status === 'Open' && isItemVisibleInShift(o.target_shift, activeShiftNo, isAdmin)
      ).length,
    [outstandings, activeShiftNo, isAdmin]
  );

  const { data: workOrders = [] } = useWorkOrdersV4();
  const outstandingWoCount = useMemo(
    () =>
      workOrders.filter(
        (w) =>
          WORK_ORDER_OUTSTANDING_STATUSES.has(w.status) &&
          isItemVisibleInShift(w.target_shift, activeShiftNo, isAdmin)
      ).length,
    [workOrders, activeShiftNo, isAdmin]
  );

  const shiftPmAlerts = useActiveShiftPmAlerts(Boolean(currentUser));
  const pmAlertCount = shiftPmAlerts.count;
  const { data: pendingDevicesCount = 0 } = usePendingDevicesCount(isSuperAdmin(currentUser?.role));
  const { data: pendingNewItemPrCount = 0 } = usePendingNewItemPrCount(
    isAdminOrSuper(currentUser?.role)
  );

  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const [anchorTop, setAnchorTop] = useState<number>(52);
  const [hoveredRail, setHoveredRail] = useState<{
    id: string;
    label: string;
    badgeCount: number;
    badgeTone?: 'critical' | 'amber';
    top: number;
  } | null>(null);
  const [isSidebarExpanded, setIsSidebarExpanded] = useState(false);
  const [expandedAccordionId, setExpandedAccordionId] = useState<string | null>('grp-maintenance');
  const [expandedHoverSub, setExpandedHoverSub] = useState<{
    sub: SubMenuOption;
    tagline: string;
    top: number;
  } | null>(null);

  const sidebarRef = useRef<HTMLElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const { canViewModule } = useGranularRbac();
  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId), [tabs, activeTabId]);
  const activeCanonicalModuleKey = useMemo(
    () => (activeTab ? normalizeModuleTarget(activeTab.moduleKey).moduleKey : null),
    [activeTab]
  );

  const visibleGroups = useMemo(
    () =>
      NAV_GROUPS.map((grp) => {
        if (grp.directTab && !canViewModule(grp.directTab.moduleKey)) {
          return null;
        }
        if (grp.subMenus) {
          const allowedSubMenus = grp.subMenus.filter((sm) => canViewModule(sm.moduleKey));
          if (allowedSubMenus.length === 0) return null;
          return { ...grp, subMenus: allowedSubMenus };
        }
        return grp;
      }).filter((g): g is NavGroup => g !== null),
    [canViewModule]
  );

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      const insideSidebar = sidebarRef.current?.contains(target);
      const insidePopover = popoverRef.current?.contains(target);
      if (!insideSidebar && !insidePopover) {
        setOpenGroupId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenGroupId(null);
        setHoveredRail(null);
        setExpandedHoverSub(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const activeFloatingGroup = visibleGroups.find(
    (g) => !isSidebarExpanded && openGroupId === g.id && g.subMenus
  );

  return (
    <aside
      ref={sidebarRef}
      aria-label="Primary Sidebar"
      data-app-sidebar="true"
      className={`print:hidden no-print relative bg-white dark:bg-[#0b1220] text-[#475569] dark:text-slate-400 flex flex-col py-2 select-none shrink-0 z-40 border-r border-slate-200 dark:border-slate-800 overflow-hidden ${
        isSidebarExpanded ? 'w-68' : 'w-14'
      }`}
    >
      {/* Brand Row */}
      <div className="px-2 mb-2.5 flex items-center gap-2.5 shrink-0">
        <div
          className="w-10 h-10 rounded-lg bg-amber-50 dark:bg-[#152033] border border-amber-300 dark:border-amber-500/40 text-amber-800 dark:text-amber-300 font-semibold text-xs flex items-center justify-center shrink-0"
          title="MTCCore LBI — PT Laukita Bersama Indonesia"
        >
          LBI
        </div>
        {isSidebarExpanded && (
          <div className="min-w-0 whitespace-nowrap">
            <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] leading-tight">
              MTCCore <span className="text-amber-700 dark:text-[#f59e0b]">LBI</span>
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight tabular-nums">
              {visibleGroups.length} grup menu
            </p>
          </div>
        )}
      </div>

      {/* 8-Group Navigation */}
      <nav className="flex-1 flex flex-col gap-1 w-full px-2 overflow-y-auto overflow-x-hidden py-0.5 lenis-scroller">
        {visibleGroups.map((grp) => {
          const isPopoverOpen = !isSidebarExpanded && openGroupId === grp.id;
          const isGroupActive = grp.directTab
            ? activeTab?.id === grp.directTab.tabId ||
              activeCanonicalModuleKey === grp.directTab.moduleKey
            : Boolean(
                grp.subMenus?.some(
                  (sub) =>
                    sub.tabId === activeTab?.id ||
                    sub.moduleKey === activeTab?.moduleKey ||
                    sub.moduleKey === activeCanonicalModuleKey
                ) ||
                  (activeTab && grp.extraModuleKeys?.includes(activeTab.moduleKey))
              );
          const isAccOpen = isSidebarExpanded && expandedAccordionId === grp.id;
          const groupBadgeCount =
            grp.id === 'grp-maintenance'
              ? outstandingCount + outstandingWoCount + pmAlertCount
              : grp.id === 'grp-sistem'
                ? pendingDevicesCount
                : grp.id === 'grp-gudangku'
                  ? pendingNewItemPrCount
                  : 0;
          const isGroupBadgeCritical = groupBadgeCount > 0;

          return (
            <div key={grp.id} className="relative w-full shrink-0">
              {/* Active Accent Bar menempel di sisi kiri rail untuk grup menu aktif */}
              {isGroupActive && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -left-2 top-1.5 bottom-1.5 w-1 rounded-r-full bg-amber-500 dark:bg-amber-400 z-10"
                />
              )}

              <button
                type="button"
                onMouseEnter={(e) => {
                  if (grp.directTab) {
                    preloadModule(grp.directTab.moduleKey);
                  } else if (grp.subMenus) {
                    preloadModules(grp.subMenus.map((s) => s.moduleKey));
                  }
                  if (!isSidebarExpanded) {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setHoveredRail({
                      id: grp.id,
                      label: grp.label,
                      badgeCount: groupBadgeCount,
                      badgeTone: isGroupBadgeCritical ? 'critical' : undefined,
                      top: rect.top + rect.height / 2,
                    });
                  }
                }}
                onMouseLeave={() => {
                  setHoveredRail((prev) => (prev?.id === grp.id ? null : prev));
                }}
                onClick={(e) => {
                  setHoveredRail(null);
                  if (grp.directTab) {
                    setOpenGroupId(null);
                    const direct = grp.directTab;
                    startTransition(() => {
                      openTab({
                        id: direct.tabId,
                        moduleKey: direct.moduleKey,
                        title: direct.title,
                        pinned: direct.pinned,
                      });
                    });
                  } else if (isSidebarExpanded) {
                    setExpandedAccordionId((prev) => (prev === grp.id ? null : grp.id));
                  } else {
                    setAnchorTop(e.currentTarget.getBoundingClientRect().top);
                    setOpenGroupId((prev) => (prev === grp.id ? null : grp.id));
                  }
                }}
                aria-label={grp.label}
                className={`group w-full h-10 rounded-lg flex items-center cursor-pointer relative transition-colors border ${
                  isSidebarExpanded ? 'pr-2.5 gap-2.5 justify-start' : 'justify-start'
                } ${
                  isGroupActive
                    ? 'bg-amber-50 dark:bg-[#1e293b] text-amber-900 dark:text-amber-300 border-amber-300 dark:border-amber-500/40'
                    : isPopoverOpen || isAccOpen
                      ? 'bg-slate-100 dark:bg-white/[0.08] text-[#0f172a] dark:text-[#f8fafc] border-amber-300/70 dark:border-amber-500/35'
                      : 'text-[#475569] dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.05] hover:text-[#0f172a] dark:hover:text-[#f8fafc] border-transparent'
                }`}
              >
                <span className="w-10 h-10 flex items-center justify-center shrink-0 relative">
                  <FlaticonIcon
                    name={grp.icon}
                    variant={isGroupActive || isPopoverOpen ? 'sr' : 'rr'}
                    size="lg"
                    className={
                      isGroupActive || isPopoverOpen ? 'text-amber-700 dark:text-[#f59e0b]' : ''
                    }
                  />
                  {!isSidebarExpanded &&
                    grp.id === 'grp-maintenance' &&
                    outstandingCount + outstandingWoCount + pmAlertCount > 0 && (
                      <span
                        title={`${outstandingCount} Outstanding Activity · ${outstandingWoCount} Outstanding WO · ${pmAlertCount} PM`}
                        className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-mono font-bold tabular-nums flex items-center justify-center badge-soft-pulse"
                      >
                        {outstandingCount + outstandingWoCount + pmAlertCount > 99
                          ? '99+'
                          : outstandingCount + outstandingWoCount + pmAlertCount}
                      </span>
                    )}
                  {!isSidebarExpanded && grp.id === 'grp-sistem' && pendingDevicesCount > 0 && (
                    <span
                      title={`${pendingDevicesCount} perangkat menunggu approval`}
                      className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-mono font-bold tabular-nums flex items-center justify-center badge-soft-pulse"
                    >
                      {pendingDevicesCount > 99 ? '99+' : pendingDevicesCount}
                    </span>
                  )}
                  {!isSidebarExpanded &&
                    grp.id === 'grp-gudangku' &&
                    pendingNewItemPrCount > 0 && (
                      <span
                        title={`${pendingNewItemPrCount} permintaan barang baru`}
                        className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-mono font-bold tabular-nums flex items-center justify-center badge-soft-pulse"
                      >
                        {pendingNewItemPrCount > 99 ? '99+' : pendingNewItemPrCount}
                      </span>
                    )}
                  {!isSidebarExpanded && grp.subMenus && (
                    <span
                      className={`absolute right-1.5 bottom-1.5 w-1.5 h-1.5 rounded-full ${
                        isGroupActive || isPopoverOpen
                          ? 'bg-amber-600 dark:bg-[#f59e0b]'
                          : 'bg-slate-400 dark:bg-slate-500'
                      }`}
                    />
                  )}
                </span>

                {isSidebarExpanded && (
                  <div className="flex-1 min-w-0 flex items-center justify-between gap-2 whitespace-nowrap">
                    <span className="text-xs font-semibold truncate">{grp.label}</span>
                    {grp.subMenus && (
                      <FlaticonIcon
                        name="angle-small-down"
                        size="sm"
                        className={`shrink-0 ${
                          isGroupActive
                            ? 'text-amber-700 dark:text-[#f59e0b]'
                            : 'text-slate-400 dark:text-slate-500'
                        } ${isAccOpen ? 'rotate-180' : ''}`}
                      />
                    )}
                  </div>
                )}
              </button>

              {/* Inline Submenu Grid (Expanded Mode) */}
              {isAccOpen && grp.subMenus && (
                <div
                  onMouseLeave={() => setExpandedHoverSub(null)}
                  className="mt-1.5 mb-2 pl-2.5 pr-0.5 grid grid-cols-2 gap-1.5 border-l border-amber-400/40 dark:border-amber-500/25 ml-5"
                >
                  {grp.subMenus.map((sub) => {
                    const isSubActive =
                      activeTab?.id === sub.tabId ||
                      activeCanonicalModuleKey === sub.moduleKey;
                    const alreadyOpen = tabs.some((t) => t.id === sub.tabId);
                    return (
                      <button
                        key={sub.tabId}
                        type="button"
                        onMouseEnter={(e) => {
                          preloadModule(sub.moduleKey);
                          setExpandedHoverSub({
                            sub,
                            tagline: grp.tagline,
                            top: e.currentTarget.getBoundingClientRect().top,
                          });
                        }}
                        onClick={() => {
                          setExpandedHoverSub(null);
                          startTransition(() => {
                            openTab({
                              id: sub.tabId,
                              moduleKey: sub.moduleKey,
                              title: sub.title,
                              defaultSubTabTitle: sub.defaultSubTabTitle,
                            });
                          });
                        }}
                        className={`relative rounded-lg border p-2 flex flex-col items-center justify-center text-center gap-1 cursor-pointer transition-colors ${
                          isSubActive
                            ? 'bg-amber-50 dark:bg-[#1e293b] border-amber-400 dark:border-amber-500/45 text-amber-900 dark:text-amber-300'
                            : 'bg-slate-50 dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-300 hover:bg-amber-50/50 dark:hover:bg-[#1e293b] hover:border-amber-400/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                        }`}
                      >
                        {alreadyOpen && (
                          <span
                            title="Tab terbuka"
                            className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500"
                          />
                        )}
                        {sub.moduleKey === 'act_logbook' && outstandingCount > 0 && (
                          <span
                            title={`${outstandingCount} Outstanding Activity aktif`}
                            className="absolute top-1 left-1 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums mieruka-pill-kritis"
                          >
                            {outstandingCount}
                          </span>
                        )}
                        {sub.moduleKey === 'wo_list' && outstandingWoCount > 0 && (
                          <span
                            title={`${outstandingWoCount} Outstanding WO aktif`}
                            className="absolute top-1 left-1 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums mieruka-pill-waspada"
                          >
                            {outstandingWoCount}
                          </span>
                        )}
                        {sub.moduleKey === 'pm_schedule' && pmAlertCount > 0 && (
                          <span
                            title={`${pmAlertCount} jadwal PM H-2 s/d Hari Ini`}
                            className="absolute top-1 left-1 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums bg-rose-600 text-white"
                          >
                            {pmAlertCount}
                          </span>
                        )}
                        {sub.moduleKey === 'sys_devices' && pendingDevicesCount > 0 && (
                          <span
                            title={`${pendingDevicesCount} perangkat menunggu approval`}
                            className="absolute top-1 left-1 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums bg-red-600 text-white"
                          >
                            {pendingDevicesCount}
                          </span>
                        )}
                        {sub.moduleKey === 'gdk_new_item_pr' && pendingNewItemPrCount > 0 && (
                          <span
                            title={`${pendingNewItemPrCount} permintaan barang baru`}
                            className="absolute top-1 left-1 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums bg-red-600 text-white"
                          >
                            {pendingNewItemPrCount}
                          </span>
                        )}
                        <span
                          className={`w-7 h-7 rounded-lg flex items-center justify-center border ${
                            isSubActive
                              ? 'bg-[#f59e0b] border-amber-500 text-[#0f172a]'
                              : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-700 text-amber-700 dark:text-[#f59e0b]'
                          }`}
                        >
                          <FlaticonIcon
                            name={sub.icon}
                            variant={isSubActive || alreadyOpen ? 'sr' : 'rr'}
                            size="xs"
                          />
                        </span>
                        <span className="text-[10px] font-medium leading-tight line-clamp-2">
                          {sub.title}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Portaled Rail Hover Tooltip (Instant 0ms, Zero-Clipping + Info Badge) */}
      {typeof document !== 'undefined' &&
        !isSidebarExpanded &&
        hoveredRail &&
        openGroupId !== hoveredRail.id &&
        createPortal(
          <div
            role="tooltip"
            style={{ top: hoveredRail.top, transform: 'translateY(-50%)' }}
            className="print:hidden pointer-events-none select-none fixed left-14 ml-2.5 z-[80] px-2.5 py-1.5 rounded-lg bg-[#0f172a] dark:bg-[#1e293b] border border-slate-700/90 shadow-lg text-xs font-medium text-[#f8fafc] whitespace-nowrap flex items-center gap-1.5"
          >
            <span
              aria-hidden="true"
              className="absolute -left-1 top-1/2 -translate-y-1/2 w-2 h-2 rotate-45 bg-[#0f172a] dark:bg-[#1e293b] border-l border-b border-slate-700/90"
            />
            <span>{hoveredRail.label}</span>
            {hoveredRail.badgeCount > 0 && (
              <>
                <span className="text-slate-400">•</span>
                <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold tabular-nums leading-none">
                  {hoveredRail.badgeCount > 99 ? '99+' : hoveredRail.badgeCount}
                </span>
              </>
            )}
          </div>,
          document.body
        )}

      {/* Portaled Module Grid Popover */}
      {activeFloatingGroup && (
        <FloatingGroupPopover
          key={activeFloatingGroup.id}
          group={activeFloatingGroup}
          anchorTop={anchorTop}
          tabs={tabs}
          activeTabId={activeTabId}
          outstandingCount={outstandingCount}
          outstandingWoCount={outstandingWoCount}
          pmAlertCount={pmAlertCount}
          pendingDevicesCount={pendingDevicesCount}
          pendingNewItemPrCount={pendingNewItemPrCount}
          popoverRef={popoverRef}
          onClose={() => setOpenGroupId(null)}
          onSelectActivityOutstanding={() => {
            setOpenGroupId(null);
            startTransition(() => {
              setPendingActivitySection({ view: 'outstanding', nonce: Date.now() });
              openTab({
                id: 'tab-act-logbook',
                moduleKey: 'act_logbook',
                title: 'Activity (Logbook Shift)',
                defaultSubTabTitle: 'Outstanding Activity',
              });
            });
          }}
          onSelectWoOutstanding={() => {
            setOpenGroupId(null);
            startTransition(() => {
              setPendingWoSection({ view: 'outstanding', nonce: Date.now() });
              openTab({
                id: 'tab-wo-main',
                moduleKey: 'wo_list',
                title: 'Work Order (WO)',
                defaultSubTabTitle: 'Outstanding WO',
              });
            });
          }}
          onSelectPmOutstanding={() => {
            setOpenGroupId(null);
            startTransition(() => {
              setPendingPmNavigation({
                view: 'outstanding',
                outstandingFilter: 'h2_today',
                nonce: Date.now(),
              });
              openTab({
                id: 'tab-pm-schedule',
                moduleKey: 'pm_schedule',
                title: 'Preventive (PM)',
                defaultSubTabTitle: 'Jadwal & Monitoring PM',
              });
            });
          }}
          onSelectSub={(sub) => {
            setOpenGroupId(null);
            startTransition(() => {
              openTab({
                id: sub.tabId,
                moduleKey: sub.moduleKey,
                title: sub.title,
                defaultSubTabTitle: sub.defaultSubTabTitle,
              });
            });
          }}
        />
      )}

      {/* Portaled Hover Spotlight for Expanded Mode */}
      {typeof document !== 'undefined' &&
        isSidebarExpanded &&
        expandedHoverSub &&
        createPortal(
          <div
            style={{
              top: `${Math.max(48, Math.min(expandedHoverSub.top, window.innerHeight - 200))}px`,
            }}
            className="fixed left-[17.5rem] z-[70] pointer-events-none"
          >
            <SpotlightInfoCard
              sub={expandedHoverSub.sub}
              groupTagline={expandedHoverSub.tagline}
              isOpenInTab={tabs.some((t) => t.id === expandedHoverSub.sub.tabId)}
            />
          </div>,
          document.body
        )}

      {/* Expand / Collapse Toggle */}
      <div className="pt-2 px-2 border-t border-slate-200 dark:border-slate-800 w-full shrink-0">
        <button
          type="button"
          onClick={() => {
            setOpenGroupId(null);
            setHoveredRail(null);
            setExpandedHoverSub(null);
            setIsSidebarExpanded((prev) => !prev);
          }}
          aria-expanded={isSidebarExpanded}
          title={isSidebarExpanded ? 'Ciutkan Sidebar' : 'Perluas Sidebar'}
          className={`w-full h-9 rounded-lg flex items-center cursor-pointer transition-colors border ${
            isSidebarExpanded ? 'pr-2.5 gap-2.5 justify-start' : 'justify-start'
          } ${
            isSidebarExpanded
              ? 'bg-slate-100 dark:bg-[#152033] text-amber-800 dark:text-amber-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200/70 dark:hover:bg-[#1e293b]'
              : 'border-transparent text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-[#0f172a] dark:hover:text-amber-300'
          }`}
        >
          <span className="w-10 h-9 flex items-center justify-center shrink-0">
            <FlaticonIcon
              name={isSidebarExpanded ? 'sidebar-flip' : 'sidebar'}
              variant={isSidebarExpanded ? 'sr' : 'rr'}
              size="lg"
            />
          </span>
          {isSidebarExpanded && (
            <span className="text-xs font-medium whitespace-nowrap truncate">Ciutkan Sidebar</span>
          )}
        </button>
      </div>
    </aside>
  );
});

SidebarPopover.displayName = 'SidebarPopover';
