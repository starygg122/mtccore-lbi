import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useTabStore, ModuleKey, UserRole } from '../../stores/useTabStore';
import { canAccessModule, isAdminOrSuper, isSuperAdmin } from '../../lib/rbac';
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
  directTab?: {
    tabId: string;
    moduleKey: ModuleKey;
    title: string;
    pinned?: boolean;
  };
  subMenus?: SubMenuOption[];
}

/**
 * 9 Grup Menu Induk Terkonfirmasi (App Shell Zona 1 — Primary Luxury Rail ala Accurate).
 * Hak akses per submenu disaring secara dinamis oleh `canAccessModule`.
 */
const NAV_GROUPS: NavGroup[] = [
  {
    id: 'grp-utama',
    label: 'Utama',
    tagline: 'Pusat komando KPI & status real-time fasilitas LBI',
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
    tagline: 'Operasional shift, Work Order v4, Preventive & FR.PMT.13',
    icon: 'wrench-simple',
    subMenus: [
      {
        tabId: 'tab-act-logbook',
        moduleKey: 'act_logbook',
        title: 'Activity (Logbook Shift)',
        description: 'Logbook shift, multi-teknisi, potong stok & serah terima',
        icon: 'memo-pad',
        defaultSubTabTitle: 'Dashboard Activity',
      },
      {
        tabId: 'tab-wo-main',
        moduleKey: 'wo_list',
        title: 'Work Order (WO)',
        description: 'Daftar WO, approval, tindakan perbaikan, TTD & FR.PMT.13',
        icon: 'wrench-simple',
        defaultSubTabTitle: 'Daftar Work Order',
      },
      {
        tabId: 'tab-pm-schedule',
        moduleKey: 'pm_schedule',
        title: 'Preventive (PM)',
        description:
          'Jadwal bulanan, Outstanding PM, History QR Monitoring, History PM, Revisi & Master Pengaturan PM',
        icon: 'calendar-check',
        defaultSubTabTitle: 'Jadwal & Monitoring PM',
      },
    ],
  },
  {
    id: 'grp-rutinitas',
    label: 'Rutinitas MTC',
    tagline: 'Monitoring suhu & energi 3 shift serta inspeksi penerangan',
    icon: 'thermometer-half',
    subMenus: [
      {
        tabId: 'tab-suhu-input',
        moduleKey: 'suhu_input',
        title: 'Monitoring Suhu & Energi',
        description: 'Input Shift 1-3 (22/48 titik), Mode Latihan & Batas Min/Max',
        icon: 'thermometer-half',
        defaultSubTabTitle: 'Input Suhu & Energi',
      },
      {
        tabId: 'tab-suhu-history',
        moduleKey: 'suhu_history',
        title: 'Riwayat Suhu & Foto',
        description: 'Log historis, alarm out-of-range, foto watermark & Excel',
        icon: 'file-excel',
      },
      {
        tabId: 'tab-lbi-monitoring',
        moduleKey: 'lbi_monitoring',
        title: 'Monitoring Lampu',
        description: 'Inspeksi titik Layout LBI, wear >80% & history monitoring',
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
        description: 'Editor partisi SVG, label ruang & titik komponen (Admin)',
        icon: 'drafting-compass',
      },
    ],
  },
  {
    id: 'grp-gudangku',
    label: 'Gudangku',
    tagline: 'Pembelian PR/PO/RO, rating vendor, DIT/RIT & Accurate',
    icon: 'boxes',
    subMenus: [
      {
        tabId: 'tab-gdk-summary',
        moduleKey: 'gdk_summary',
        title: 'Money Expense & Gudangku',
        description: 'Money Expense (Belanja MTC), Gudangku (Stok & Part MTC) & rating harga vendor',
        icon: 'chart-histogram',
      },
      {
        tabId: 'tab-gdk-purchasing',
        moduleKey: 'gdk_purchasing',
        title: 'Pembelian (PR / PO / RO)',
        description: 'Purchase Request, Purchase Order & Receiving Order atomik',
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
        description: 'Form permintaan pembelian barang jenis baru (belum terdaftar di master stok), TTD digital & cetak A4 Landscape',
        icon: 'document',
        defaultSubTabTitle: 'Form Barang Baru',
      },
      {
        tabId: 'tab-gdk-stock',
        moduleKey: 'gdk_stock',
        title: 'Inventory & Stok',
        description: 'Stok aktual, cocokkan Accurate, mutasi, opname & pemakaian',
        icon: 'package',
      },
      {
        tabId: 'tab-master-uom',
        moduleKey: 'master_uom',
        title: 'Kategori & Satuan (UOM)',
        description: 'List Kategori Sparepart, Kategori Aset & List Satuan (UOM)',
        icon: 'layers',
        defaultSubTabTitle: 'Kategori & Satuan (UOM)',
      },
    ],
  },
  {
    id: 'grp-database',
    label: 'Database',
    tagline: '1 Master Data Terpadu: Master Data, Lokasi & Aset, Pengaturan & Utilitas',
    icon: 'database',
    subMenus: [
      {
        section: 'MASTER DATA',
        tabId: 'tab-gdk-sparepart',
        moduleKey: 'gdk_sparepart',
        title: '1. Sparepart',
        description: 'List Sparepart, stok min/max & cetak QR 35x35 mm',
        icon: 'package',
        defaultSubTabTitle: 'Daftar Master Sparepart',
      },
      {
        section: 'MASTER DATA',
        tabId: 'tab-master-tech',
        moduleKey: 'master_tech',
        title: '2. Teknisi & Shift',
        description: 'Database Master Teknisi & Jam Operasional (Shift & Pengisian Menu)',
        icon: 'users',
      },
      {
        section: 'LOKASI & ASET',
        tabId: 'tab-master-areas',
        moduleKey: 'master_areas',
        title: '3. Gedung',
        description: 'Daftar Gedung induk (LBI 1, LBI 2 - Mandu, LBI 2 - Seaweed, Non-Gedung)',
        icon: 'building',
      },
      {
        section: 'LOKASI & ASET',
        tabId: 'tab-master-rooms',
        moduleKey: 'master_rooms',
        title: '5. Ruangan / Area',
        description: 'Daftar Ruangan & Area per Gedung (kode otomatis RM01, RM02 tanpa strip)',
        icon: 'apps',
      },
      {
        section: 'LOKASI & ASET',
        tabId: 'tab-master-asset',
        moduleKey: 'master_asset',
        title: '6. Alat / Mesin',
        description: 'Kartu Mesin (EQP/XXX/YYYYMM/RMXX/AAA-XX/ME/GEDUNG), QR 50x50 mm & Alat MTC',
        icon: 'microchip',
      },
      {
        section: 'LOKASI & ASET',
        tabId: 'tab-master-initials',
        moduleKey: 'master_initials',
        title: '7. Master Inisial Mesin',
        description: 'Kamus 3 huruf kapital (CMP, BOI, ACU) untuk auto-lookup ID Equipment',
        icon: 'tags',
      },
      {
        section: 'PENGATURAN & UTILITAS',
        tabId: 'tab-gdk-setting',
        moduleKey: 'gdk_setting',
        title: '8. Pengaturan Data',
        description: 'Setting Gudangku & Jenis Aktivitas, Gabung Excel & Vendor',
        icon: 'settings-sliders',
      },
    ],
  },
  {
    id: 'grp-inventaris-alat',
    label: 'Inventaris Alat',
    tagline: 'Peminjaman, pengembalian & sinkronisasi alat kerja MTC',
    icon: 'tool-box',
    subMenus: [
      {
        tabId: 'tab-tool-loans',
        moduleKey: 'tool_loans',
        title: 'Peminjaman Alat',
        description: 'Pinjam, kembalikan & tambah alat baru ke Master Alat',
        icon: 'tool-box',
      },
    ],
  },
  {
    id: 'grp-notifikasi',
    label: 'Notifikasi',
    tagline: 'Pusat peringatan real-time lintas modul & TTD penanda',
    icon: 'bell',
    subMenus: [
      {
        tabId: 'tab-notif-center',
        moduleKey: 'notif_center',
        title: 'Pusat Notifikasi',
        description: 'Notifikasi real-time WO, PM, Gudangku & Laporan QR',
        icon: 'bell',
      },
      {
        tabId: 'tab-notif-setting',
        moduleKey: 'notif_setting',
        title: 'Setting Notifikasi',
        description: 'Penerima notifikasi default & daftar TTD penanda',
        icon: 'settings-sliders',
      },
    ],
  },
  {
    id: 'grp-sistem',
    label: 'Pengaturan Sistem & Akun',
    tagline: 'Perangkat & Token, Manajemen Akun, WiFi & Geofencing, serta Log & Utilitas',
    icon: 'shield-check',
    roles: ['super_admin', 'admin'],
    subMenus: [
      {
        tabId: 'tab-sys-devices',
        moduleKey: 'sys_devices',
        title: '1. Perangkat & Token Teknisi',
        description: 'Antrean approval perangkat baru, label HP Ops & status Aktif/Suspend',
        icon: 'microchip',
      },
      {
        tabId: 'tab-sys-users',
        moduleKey: 'sys_users',
        title: '2. Manajemen Akun & Device',
        description: 'Akun, role, reset password & binding perangkat via Drag-Drop / Checklist',
        icon: 'user-add',
      },
      {
        tabId: 'tab-sys-security',
        moduleKey: 'sys_security',
        title: '3. WiFi Kantor & Geofencing',
        description: '3 saklar kunci teknisi, IP Public WiFi LBI & koordinat radius GPS',
        icon: 'map-marker',
      },
      {
        tabId: 'tab-sys-logs-utils',
        moduleKey: 'sys_logs_utils',
        title: '4. Log Akses & Utilitas Sistem',
        description: 'Audit login/IP/GPS perangkat, pengaturan umum, backup & health',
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

/**
 * Kartu Spotlight Modul (MURNI INFORMASI / NON-CLICKABLE).
 * Tidak memiliki tombol navigasi dan tidak memicu aksi saat diklik.
 */
const SpotlightInfoCard: React.FC<SpotlightInfoCardProps> = ({
  sub,
  groupTagline,
  isOpenInTab,
}) => (
  <motion.div
    key={sub.tabId}
    initial={{ opacity: 0, x: -8, scale: 0.97 }}
    animate={{ opacity: 1, x: 0, scale: 1 }}
    exit={{ opacity: 0, x: -8, scale: 0.97 }}
    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
    aria-hidden="true"
    className="pointer-events-none select-none w-[min(272px,calc(100vw-4.5rem))] bg-[#0E1117] rounded-2xl border border-white/[0.10] shadow-[var(--shadow-luxury-popover)] p-4"
  >
    <div className="flex items-center justify-between gap-2">
      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#E8C670]">
        <FlaticonIcon name={sub.icon} variant="sr" size="xs" />
        Info modul
      </span>
      {isOpenInTab && (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium mieruka-pill-normal">
          Aktif di tab
        </span>
      )}
    </div>

    <div className="mt-2.5 space-y-1.5">
      <h4 className="text-sm font-semibold text-[#F8FAFC] leading-snug">{sub.title}</h4>
      <p className="text-xs text-[#A1A1AA] leading-relaxed">{sub.description}</p>
      <p className="text-[11px] text-[#71717A] pt-2 border-t border-white/[0.06]">{groupTagline}</p>
    </div>

    <p className="mt-2.5 text-[11px] font-medium text-[#A1A1AA]">
      Klik kotak ikon untuk membuka tab
    </p>
  </motion.div>
);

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

/**
 * Panel Grid Kotak Ikon + Nama Modul ala Accurate (terbuka saat klik ikon Primary Sidebar).
 * - Hover kotak ikon di dalam grid -> pop-up Spotlight Modul (non-clickable) di sisi kanan.
 * - Klik kotak ikon di dalam grid -> langsung buka modul ke Tab Bar.
 */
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
    <motion.div
      ref={(node) => {
        cardRef.current = node;
        popoverRef.current = node;
      }}
      initial={{ opacity: 0, x: -8, scale: 0.98 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={{ opacity: 0, x: -8, scale: 0.98 }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      style={{ top: `${Math.max(48, anchorTop)}px`, transformOrigin: 'left top' }}
      className="fixed left-14 pl-2 z-[70] flex flex-col sm:flex-row items-start gap-2.5 max-w-[calc(100vw-4rem)] max-h-[calc(100vh-3.5rem)] overflow-y-auto sm:overflow-visible"
    >
      {/* Grid Kotak Ikon + Nama Menu Saja */}
      <div
        onMouseLeave={() => setHoveredSub(null)}
        className="w-[min(384px,calc(100vw-4.5rem))] max-h-[calc(100vh-4rem)] overflow-y-auto bg-[#181C26] text-[#F8FAFC] rounded-2xl shadow-[var(--shadow-luxury-popover)] border border-white/[0.10] p-3 lenis-scroller"
      >
        <div className="px-1.5 pb-2.5 mb-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[#E8C670] flex items-center gap-1.5">
            <FlaticonIcon name={group.icon} variant="sr" size="sm" />
            {group.label}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel menu"
            className="luxury-tactile w-6 h-6 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] flex items-center justify-center text-[#A1A1AA] hover:text-[#F8FAFC] cursor-pointer"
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
                onMouseEnter={() => setHoveredSub(sub)}
                onFocus={() => setHoveredSub(sub)}
                onClick={() => onSelectSub(sub)}
                className={`luxury-tactile relative rounded-xl border p-3 flex flex-col items-center justify-center text-center gap-2 min-h-24 cursor-pointer transition-[transform,background-color,border-color] duration-[180ms] group ${
                  isHovered
                    ? 'bg-[#141821] border-[#D4AF37]/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                    : isTabActive
                    ? 'bg-[#141821] border-[#D4AF37]/35'
                    : 'bg-[#141821]/80 border-white/[0.07] hover:border-[#D4AF37]/35 hover:bg-[#141821]'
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
                    title={`${pmAlertCount} jadwal PM H-2 s/d Hari Ini — klik untuk buka Outstanding PM`}
                    className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums bg-rose-500 text-white hover:bg-rose-400"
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
                    title={`${outstandingCount} Outstanding Activity aktif — klik untuk buka Outstanding Activity`}
                    className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums mieruka-pill-kritis hover:brightness-110"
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
                    title={`${outstandingWoCount} Outstanding Work Order aktif — klik untuk buka Outstanding WO`}
                    className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums mieruka-pill-waspada hover:brightness-110"
                  >
                    {outstandingWoCount}
                  </span>
                )}
                {sub.moduleKey === 'sys_devices' && pendingDevicesCount > 0 && (
                  <span
                    title={`${pendingDevicesCount} Antrean Perangkat PENDING`}
                    className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums bg-red-500 text-white"
                  >
                    {pendingDevicesCount}
                  </span>
                )}
                {sub.moduleKey === 'gdk_new_item_pr' && pendingNewItemPrCount > 0 && (
                  <span
                    title={`${pendingNewItemPrCount} Permintaan Barang Baru Menunggu Verifikasi`}
                    className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums bg-red-500 text-white"
                  >
                    {pendingNewItemPrCount}
                  </span>
                )}
                {alreadyOpen && (
                  <span
                    title="Tab sedang terbuka"
                    className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-emerald-500"
                  />
                )}

                <span
                  className={`w-9 h-9 rounded-lg flex items-center justify-center border transition-colors duration-[180ms] ${
                    isHovered || isTabActive
                      ? 'luxury-btn-gold border-[#F3DC99]/40 text-[#0B0D12]'
                      : 'bg-[#0E1117] border-white/[0.08] text-[#E8C670] group-hover:border-[#D4AF37]/35'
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
                      ? 'text-[#F3DC99]'
                      : 'text-[#F8FAFC] group-hover:text-[#F3DC99]'
                  }`}
                >
                  {sub.title}
                </span>
              </button>
            );
          };

          if (!hasSections) {
            return <div className={`grid ${gridColsClass} gap-2`}>{group.subMenus.map(renderTile)}</div>;
          }

          const sections: Array<{ name: string; items: SubMenuOption[] }> = [];
          group.subMenus.forEach((sub) => {
            const name = sub.section || 'LAINNYA';
            const existing = sections.find((sec) => sec.name === name);
            if (existing) existing.items.push(sub);
            else sections.push({ name, items: [sub] });
          });

          return (
            <div className="space-y-3">
              {sections.map((sec) => (
                <div key={sec.name} className="space-y-1.5">
                  <p className="text-[10px] font-semibold tracking-wider text-[#E8C670]/90 px-1">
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

      {/* Pop-up Spotlight Modul Samping — HANYA muncul saat hover tile, NON-CLICKABLE */}
      <AnimatePresence mode="wait">
        {hoveredSub && (
          <SpotlightInfoCard
            sub={hoveredSub}
            groupTagline={group.tagline}
            isOpenInTab={tabs.some((t) => t.id === hoveredSub.tabId)}
          />
        )}
      </AnimatePresence>
    </motion.div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};

/**
 * Zona 1 — Primary Luxury Rail & Unified Sidebar (ala Accurate):
 * 1. Hover ikon Primary Sidebar -> hanya tampil tooltip nama grup menu (panel grid tidak terbuka).
 * 2. Klik ikon Primary Sidebar -> baru membuka panel grid ikon + nama modul.
 * 3. Hover tile di dalam grid -> pop-up Spotlight Modul (murni info non-clickable). Klik tile untuk buka tab.
 */
export const SidebarPopover: React.FC = () => {
  const {
    currentUser,
    tabs,
    activeTabId,
    openTab,
    setPendingPmNavigation,
    setPendingActivitySection,
    setPendingWoSection,
  } = useTabStore();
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
  const outstandingCount = outstandings.filter(
    (o) =>
      o.status === 'Open' &&
      isItemVisibleInShift(o.target_shift, activeShiftNo, isAdmin)
  ).length;

  const { data: workOrders = [] } = useWorkOrdersV4();
  const outstandingWoCount = workOrders.filter(
    (w) =>
      WORK_ORDER_OUTSTANDING_STATUSES.has(w.status) &&
      isItemVisibleInShift(w.target_shift, activeShiftNo, isAdmin)
  ).length;
  const shiftPmAlerts = useActiveShiftPmAlerts(Boolean(currentUser));
  const pmAlertCount = shiftPmAlerts.count;
  const { data: pendingDevicesCount = 0 } = usePendingDevicesCount(
    isSuperAdmin(currentUser?.role)
  );
  const { data: pendingNewItemPrCount = 0 } = usePendingNewItemPrCount(
    isAdminOrSuper(currentUser?.role)
  );
  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const [anchorTop, setAnchorTop] = useState<number>(52);
  const [hoveredRail, setHoveredRail] = useState<{
    id: string;
    label: string;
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

  const activeTab = tabs.find((t) => t.id === activeTabId);

  const visibleGroups = NAV_GROUPS.map((grp) => {
    if (grp.roles && (!currentUser || !grp.roles.includes(currentUser.role))) {
      return null;
    }
    if (grp.directTab && !canAccessModule(currentUser?.role, grp.directTab.moduleKey)) {
      return null;
    }
    if (grp.subMenus) {
      const allowedSubMenus = grp.subMenus.filter((sm) =>
        canAccessModule(currentUser?.role, sm.moduleKey)
      );
      if (allowedSubMenus.length === 0) return null;
      return { ...grp, subMenus: allowedSubMenus };
    }
    return grp;
  }).filter((g): g is NavGroup => g !== null);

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
      className={`relative bg-[#080A0E] text-[#A1A1AA] flex flex-col py-2.5 select-none shrink-0 z-40 border-r border-white/[0.08] overflow-hidden ${
        isSidebarExpanded ? 'w-68' : 'w-14'
      }`}
    >
      {/* Brand Row */}
      <div className="px-2 mb-3 flex items-center gap-2.5 shrink-0">
        <div
          className="w-10 h-10 rounded-xl bg-[#141821] border border-[#D4AF37]/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-[#F3DC99] font-semibold text-xs flex items-center justify-center shrink-0"
          title="MTCCore LBI — PT Laukita Bersama Indonesia"
        >
          LBI
        </div>
        {isSidebarExpanded && (
          <motion.div
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="min-w-0 whitespace-nowrap"
          >
            <p className="text-xs font-semibold text-[#F8FAFC] leading-tight">
              MTCCore <span className="text-[#E8C670]">LBI</span>
            </p>
            <p className="text-[10px] text-[#71717A] leading-tight tabular-nums">
              {visibleGroups.length} grup menu
            </p>
          </motion.div>
        )}
      </div>

      {/* 9-Group Navigation */}
      <LayoutGroup id="primary-sidebar-rail">
        <nav className="flex-1 flex flex-col gap-1 w-full px-2 overflow-y-auto overflow-x-hidden py-0.5 lenis-scroller">
          {visibleGroups.map((grp) => {
            const isPopoverOpen = !isSidebarExpanded && openGroupId === grp.id;
            const isGroupActive = grp.directTab
              ? activeTab?.id === grp.directTab.tabId
              : grp.subMenus?.some((sub) => sub.tabId === activeTab?.id);
            const isAccOpen = isSidebarExpanded && expandedAccordionId === grp.id;

            return (
              <div key={grp.id} className="relative w-full shrink-0">
                <button
                  type="button"
                  onMouseEnter={(e) => {
                    if (!isSidebarExpanded) {
                      const rect = e.currentTarget.getBoundingClientRect();
                      setHoveredRail({
                        id: grp.id,
                        label: grp.label,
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
                      openTab({
                        id: grp.directTab.tabId,
                        moduleKey: grp.directTab.moduleKey,
                        title: grp.directTab.title,
                        pinned: grp.directTab.pinned,
                      });
                      setOpenGroupId(null);
                    } else if (isSidebarExpanded) {
                      setExpandedAccordionId((prev) => (prev === grp.id ? null : grp.id));
                    } else {
                      setAnchorTop(e.currentTarget.getBoundingClientRect().top);
                      setOpenGroupId((prev) => (prev === grp.id ? null : grp.id));
                    }
                  }}
                  aria-label={grp.label}
                  className={`luxury-tactile group w-full h-10 rounded-xl flex items-center cursor-pointer relative transition-[transform,background-color,border-color,color] duration-[180ms] ${
                    isSidebarExpanded ? 'pr-2.5 gap-2.5 justify-start' : 'justify-start'
                  } ${
                    isGroupActive
                      ? 'text-[#F3DC99]'
                      : isPopoverOpen || isAccOpen
                      ? 'bg-white/[0.08] text-[#F8FAFC] border border-[#D4AF37]/30'
                      : 'text-[#A1A1AA] hover:bg-white/[0.04] hover:text-[#F8FAFC] border border-transparent'
                  }`}
                >
                  {isGroupActive && (
                    <motion.span
                      layoutId="primary-sidebar-active-pill"
                      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                      className="absolute inset-0 rounded-xl bg-[#141821] border border-[#D4AF37]/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] z-0"
                    />
                  )}

                  <span className="w-10 h-10 flex items-center justify-center shrink-0 relative z-10">
                    <FlaticonIcon
                      name={grp.icon}
                      variant={isGroupActive || isPopoverOpen ? 'sr' : 'rr'}
                      size="lg"
                      className={`transition-colors duration-150 ${
                        isGroupActive || isPopoverOpen ? 'text-[#E8C670]' : ''
                      }`}
                    />
                    {!isSidebarExpanded &&
                      grp.id === 'grp-maintenance' &&
                      outstandingCount + outstandingWoCount + pmAlertCount > 0 && (
                        <span
                          title={`${outstandingCount} Outstanding Activity · ${outstandingWoCount} Outstanding WO · ${pmAlertCount} PM H-2 s/d Hari Ini`}
                          className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-mono font-bold tabular-nums flex items-center justify-center"
                        >
                          {outstandingCount + outstandingWoCount + pmAlertCount > 99
                            ? '99+'
                            : outstandingCount + outstandingWoCount + pmAlertCount}
                        </span>
                      )}
                    {!isSidebarExpanded && grp.id === 'grp-sistem' && pendingDevicesCount > 0 && (
                      <span
                        title={`${pendingDevicesCount} Antrean Perangkat PENDING`}
                        className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-mono font-bold tabular-nums flex items-center justify-center"
                      >
                        {pendingDevicesCount > 99 ? '99+' : pendingDevicesCount}
                      </span>
                    )}
                    {!isSidebarExpanded &&
                      grp.id === 'grp-gudangku' &&
                      pendingNewItemPrCount > 0 && (
                        <span
                          title={`${pendingNewItemPrCount} Permintaan Barang Baru Menunggu Verifikasi`}
                          className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-mono font-bold tabular-nums flex items-center justify-center"
                        >
                          {pendingNewItemPrCount > 99 ? '99+' : pendingNewItemPrCount}
                        </span>
                      )}
                    {!isSidebarExpanded && grp.subMenus && (
                      <span
                        className={`absolute right-1.5 bottom-1.5 w-1.5 h-1.5 rounded-full ${
                          isGroupActive || isPopoverOpen ? 'bg-[#D4AF37]' : 'bg-[#71717A]'
                        }`}
                      />
                    )}
                  </span>

                  {isSidebarExpanded && (
                    <motion.div
                      initial={{ opacity: 0, x: -6 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                      className="flex-1 min-w-0 flex items-center justify-between gap-2 relative z-10 whitespace-nowrap"
                    >
                      <span className="text-xs font-semibold truncate">{grp.label}</span>
                      {grp.subMenus && (
                        <FlaticonIcon
                          name="angle-small-down"
                          size="sm"
                          className={`transition-transform duration-200 shrink-0 ${
                            isGroupActive ? 'text-[#E8C670]' : 'text-[#71717A]'
                          } ${isAccOpen ? 'rotate-180' : ''}`}
                        />
                      )}
                    </motion.div>
                  )}
                </button>

                {/* Inline Submenu Grid Kotak Ringkas (Saat Expanded — Hover Spotlight Non-Clickable, Klik Buka Tab) */}
                <AnimatePresence initial={false}>
                  {isAccOpen && grp.subMenus && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                      onMouseLeave={() => setExpandedHoverSub(null)}
                      className="mt-1.5 mb-2 pl-2.5 pr-0.5 grid grid-cols-2 gap-1.5 border-l border-[#D4AF37]/20 ml-5"
                    >
                      {grp.subMenus.map((sub) => {
                        const isSubActive = activeTab?.id === sub.tabId;
                        const alreadyOpen = tabs.some((t) => t.id === sub.tabId);
                        return (
                          <button
                            key={sub.tabId}
                            type="button"
                            onMouseEnter={(e) => {
                              setExpandedHoverSub({
                                sub,
                                tagline: grp.tagline,
                                top: e.currentTarget.getBoundingClientRect().top,
                              });
                            }}
                            onClick={() => {
                              setExpandedHoverSub(null);
                              openTab({
                                id: sub.tabId,
                                moduleKey: sub.moduleKey,
                                title: sub.title,
                                defaultSubTabTitle: sub.defaultSubTabTitle,
                              });
                            }}
                            className={`luxury-tactile relative rounded-xl border p-2.5 flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer transition-[transform,background-color,border-color,color] duration-[180ms] ${
                              isSubActive
                                ? 'bg-[#141821] border-[#D4AF37]/45 text-[#F3DC99] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                                : 'bg-[#0E1117] border-white/[0.06] text-[#A1A1AA] hover:bg-[#141821] hover:border-[#D4AF37]/35 hover:text-[#F8FAFC]'
                            }`}
                          >
                            {alreadyOpen && (
                              <span
                                title="Tab terbuka"
                                className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-400"
                              />
                            )}
                            {sub.moduleKey === 'act_logbook' && outstandingCount > 0 && (
                              <span
                                title={`${outstandingCount} Outstanding Activity aktif`}
                                className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums mieruka-pill-kritis"
                              >
                                {outstandingCount}
                              </span>
                            )}
                            {sub.moduleKey === 'wo_list' && outstandingWoCount > 0 && (
                              <span
                                title={`${outstandingWoCount} Outstanding WO aktif`}
                                className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums mieruka-pill-waspada"
                              >
                                {outstandingWoCount}
                              </span>
                            )}
                            {sub.moduleKey === 'pm_schedule' && pmAlertCount > 0 && (
                              <span
                                title={`${pmAlertCount} jadwal PM H-2 s/d Hari Ini`}
                                className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums bg-rose-500 text-white"
                              >
                                {pmAlertCount}
                              </span>
                            )}
                            {sub.moduleKey === 'sys_devices' && pendingDevicesCount > 0 && (
                              <span
                                title={`${pendingDevicesCount} Antrean Perangkat PENDING`}
                                className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums bg-red-500 text-white"
                              >
                                {pendingDevicesCount}
                              </span>
                            )}
                            {sub.moduleKey === 'gdk_new_item_pr' && pendingNewItemPrCount > 0 && (
                              <span
                                title={`${pendingNewItemPrCount} Permintaan Barang Baru Menunggu Verifikasi`}
                                className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold tabular-nums bg-red-500 text-white"
                              >
                                {pendingNewItemPrCount}
                              </span>
                            )}
                            <span
                              className={`w-7 h-7 rounded-lg flex items-center justify-center border ${
                                isSubActive
                                  ? 'luxury-btn-gold border-[#F3DC99]/40 text-[#0B0D12]'
                                  : 'bg-[#D4AF37]/10 border-[#D4AF37]/20 text-[#E8C670]'
                              }`}
                            >
                              <FlaticonIcon
                                name={sub.icon}
                                variant={isSubActive || alreadyOpen ? 'sr' : 'rr'}
                                size="xs"
                              />
                            </span>
                            <span className="text-[10px] font-semibold leading-tight line-clamp-2">
                              {sub.title}
                            </span>
                          </button>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </nav>
      </LayoutGroup>

      {/* Portaled Tooltip Nama Grup Saja saat Hover Ikon Primary Sidebar (Tanpa Buka Panel) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {!isSidebarExpanded && hoveredRail && openGroupId !== hoveredRail.id && (
              <motion.div
                key={hoveredRail.id}
                initial={{ opacity: 0, x: -4, scale: 0.96 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: -4, scale: 0.96 }}
                transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                style={{ top: hoveredRail.top, transform: 'translateY(-50%)' }}
                className="pointer-events-none select-none fixed left-14 ml-2 z-[80] px-2.5 py-1.5 rounded-lg bg-[#181C26] border border-white/[0.10] shadow-[var(--shadow-luxury-popover)] text-xs font-medium text-[#F3DC99] whitespace-nowrap"
              >
                {hoveredRail.label}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Portaled Accurate Grid (Terbuka Saat Klik Ikon Rail) + Hover Spotlight Non-Clickable */}
      <AnimatePresence>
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
              setPendingActivitySection({ view: 'outstanding', nonce: Date.now() });
              openTab({
                id: 'tab-act-logbook',
                moduleKey: 'act_logbook',
                title: 'Activity (Logbook Shift)',
                defaultSubTabTitle: 'Outstanding Activity',
              });
              setOpenGroupId(null);
            }}
            onSelectWoOutstanding={() => {
              setPendingWoSection({ view: 'outstanding', nonce: Date.now() });
              openTab({
                id: 'tab-wo-main',
                moduleKey: 'wo_list',
                title: 'Work Order (WO)',
                defaultSubTabTitle: 'Outstanding WO',
              });
              setOpenGroupId(null);
            }}
            onSelectPmOutstanding={() => {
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
              setOpenGroupId(null);
            }}
            onSelectSub={(sub) => {
              openTab({
                id: sub.tabId,
                moduleKey: sub.moduleKey,
                title: sub.title,
                defaultSubTabTitle: sub.defaultSubTabTitle,
              });
              setOpenGroupId(null);
            }}
          />
        )}
      </AnimatePresence>

      {/* Portaled Hover Spotlight Non-Clickable untuk Mode Sidebar Expanded */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence mode="wait">
            {isSidebarExpanded && expandedHoverSub && (
              <motion.div
                key={expandedHoverSub.sub.tabId}
                initial={{ opacity: 0, x: -10, scale: 0.96 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: -10, scale: 0.96 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                style={{
                  top: `${Math.max(48, Math.min(expandedHoverSub.top, window.innerHeight - 220))}px`,
                }}
                className="fixed left-[17.5rem] z-[70] pointer-events-none"
              >
                <SpotlightInfoCard
                  sub={expandedHoverSub.sub}
                  groupTagline={expandedHoverSub.tagline}
                  isOpenInTab={tabs.some((t) => t.id === expandedHoverSub.sub.tabId)}
                />
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Expand / Collapse Toggle Button */}
      <div className="pt-2 px-2 border-t border-white/[0.08] w-full shrink-0">
        <button
          type="button"
          onClick={() => {
            setOpenGroupId(null);
            setHoveredRail(null);
            setExpandedHoverSub(null);
            setIsSidebarExpanded((prev) => !prev);
          }}
          aria-expanded={isSidebarExpanded}
          title={isSidebarExpanded ? 'Ciutkan Sidebar' : 'Tampilkan Nama Menu'}
          className={`luxury-tactile w-full h-10 rounded-xl flex items-center cursor-pointer transition-colors duration-[180ms] ${
            isSidebarExpanded ? 'pr-2.5 gap-2.5 justify-start' : 'justify-start'
          } ${
            isSidebarExpanded
              ? 'bg-[#141821] text-[#E8C670] border border-[#D4AF37]/25 hover:bg-[#181C26]'
              : 'text-[#A1A1AA] hover:bg-white/[0.05] hover:text-[#F3DC99]'
          }`}
        >
          <span className="w-10 h-10 flex items-center justify-center shrink-0">
            <FlaticonIcon
              name={isSidebarExpanded ? 'sidebar-flip' : 'sidebar'}
              variant={isSidebarExpanded ? 'sr' : 'rr'}
              size="lg"
            />
          </span>
          {isSidebarExpanded && (
            <motion.span
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="text-xs font-semibold whitespace-nowrap truncate"
            >
              Ciutkan Sidebar
            </motion.span>
          )}
        </button>
      </div>
    </aside>
  );
};
