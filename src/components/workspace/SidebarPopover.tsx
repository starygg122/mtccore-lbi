import React, { useState, useRef, useEffect } from 'react';
import {
  LayoutDashboard,
  Wrench,
  CalendarCheck,
  Package,
  Thermometer,
  MapPin,
  Cpu,
  ShieldCheck,
  ChevronRight,
} from 'lucide-react';
import { useTabStore, ModuleKey, UserRole } from '../../stores/useTabStore';

interface SubMenuOption {
  tabId: string;
  moduleKey: ModuleKey;
  title: string;
  description: string;
  defaultSubTabTitle?: string;
}

interface NavGroup {
  id: string;
  label: string;
  icon: React.ElementType;
  roles?: UserRole[];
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
    id: 'grp-dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
    directTab: {
      tabId: 'tab-dashboard',
      moduleKey: 'dashboard',
      title: 'Dashboard',
      pinned: true,
    },
  },
  {
    id: 'grp-wo',
    label: 'Work Order (WO)',
    icon: Wrench,
    subMenus: [
      {
        tabId: 'tab-wo-main',
        moduleKey: 'wo_list',
        title: 'Work Order & Activity',
        description: 'Daftar WO, approval, tindakan perbaikan & downtime',
        defaultSubTabTitle: 'Daftar Work Order',
      },
    ],
  },
  {
    id: 'grp-pm',
    label: 'Preventive Maintenance',
    icon: CalendarCheck,
    subMenus: [
      {
        tabId: 'tab-pm-schedule',
        moduleKey: 'pm_schedule',
        title: 'Jadwal & Kalendar PM',
        description: 'Jadwal PM harian, mingguan, bulanan LBI 1 & LBI 2',
      },
      {
        tabId: 'tab-pm-checklist',
        moduleKey: 'pm_checklist',
        title: 'Checksheet PM Lapangan',
        description: 'Eksekusi inspeksi visual & temuan mesin',
      },
    ],
  },
  {
    id: 'grp-gudangku',
    label: 'Gudangku / Sparepart',
    icon: Package,
    subMenus: [
      {
        tabId: 'tab-gdk-sparepart',
        moduleKey: 'gdk_sparepart',
        title: 'Master Sparepart & Stok',
        description: 'Katalog suku cadang, stok minimum & harga satuan',
        defaultSubTabTitle: 'Daftar Master Sparepart',
      },
      {
        tabId: 'tab-gdk-request',
        moduleKey: 'gdk_request',
        title: 'Permintaan Barang (DIT/RIT)',
        description: 'Pengajuan & serah terima sparepart teknisi',
      },
      {
        tabId: 'tab-gdk-opname',
        moduleKey: 'gdk_opname',
        title: 'Stock Opname',
        description: 'Penyesuaian fisik stok gudang MTC',
      },
    ],
  },
  {
    id: 'grp-suhu',
    label: 'Monitoring Suhu',
    icon: Thermometer,
    subMenus: [
      {
        tabId: 'tab-suhu-input',
        moduleKey: 'suhu_input',
        title: 'Input Suhu & Energi',
        description: 'Pencatatan rutin Shift 1, 2 & 3 (+ Energi)',
      },
      {
        tabId: 'tab-suhu-history',
        moduleKey: 'suhu_history',
        title: 'Riwayat Suhu & Foto',
        description: 'Log historis, alarm out-of-range & export Excel',
      },
    ],
  },
  {
    id: 'grp-layout',
    label: 'Layout LBI',
    icon: MapPin,
    subMenus: [
      {
        tabId: 'tab-lbi-layout',
        moduleKey: 'lbi_layout',
        title: 'Denah Fasilitas & Inspeksi',
        description: 'Penerangan, EMG Lamp, CCTV & Panel Box Listrik',
      },
      {
        tabId: 'tab-lbi-cad',
        moduleKey: 'lbi_cad',
        title: 'Editor Web-CAD Denah',
        description: 'Tambah/geser titik komponen denah LBI 1 & 2',
      },
    ],
  },
  {
    id: 'grp-assets',
    label: 'Master Aset & Mesin',
    icon: Cpu,
    subMenus: [
      {
        tabId: 'tab-master-asset',
        moduleKey: 'master_asset',
        title: 'Master Aset & QR Mesin',
        description: 'Data mesin produksi, facility, utility & cetak QR',
      },
      {
        tabId: 'tab-master-tech',
        moduleKey: 'master_tech',
        title: 'Daftar Teknisi Pelaksana',
        description: 'Tim teknisi aktif (tanpa Super Admin)',
      },
    ],
  },
  {
    id: 'grp-settings',
    label: 'Pengaturan & User',
    icon: ShieldCheck,
    roles: ['super_admin'], // Khusus Super Admin
    subMenus: [
      {
        tabId: 'tab-sys-users',
        moduleKey: 'sys_users',
        title: 'Manajemen User & Role',
        description: 'Kelola akun Super Admin, Admin & Teknisi',
      },
    ],
  },
];

export const SidebarPopover: React.FC = () => {
  const { currentUser, tabs, activeTabId, openTab } = useTabStore();
  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const closeTimeoutRef = useRef<number | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);

  const activeTab = tabs.find((t) => t.id === activeTabId);

const visibleGroups = NAV_GROUPS.filter(
    (grp) => !grp.roles || (currentUser && grp.roles.includes(currentUser.role))
  );

  const handleMouseEnter = (groupId: string) => {
    if (closeTimeoutRef.current) {
      window.clearTimeout(closeTimeoutRef.current);
      closeTimeoutRef.current = null;
    }
    setOpenGroupId(groupId);
  };

  const handleMouseLeave = () => {
    closeTimeoutRef.current = window.setTimeout(() => {
      setOpenGroupId(null);
    }, 180);
  };

  // Tutup popover saat klik di luar sidebar
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (sidebarRef.current && !sidebarRef.current.contains(e.target as Node)) {
        setOpenGroupId(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  return (
    <aside
      ref={sidebarRef}
      className="w-14 bg-slate-900 text-slate-300 flex flex-col items-center py-3 select-none shrink-0 z-40 border-r border-slate-800"
    >
      {/* Brand Badge */}
      <div
        className="w-9 h-9 rounded-xl bg-blue-600 text-white font-extrabold text-xs flex items-center justify-center shadow-md mb-4 tracking-tight"
        title="MTCCore LBI — PT Laukita Bersama Indonesia"
      >
        LBI
      </div>

      {/* Icon List */}
      <nav className="flex-1 flex flex-col gap-1.5 w-full items-center">
        {visibleGroups.map((grp) => {
          const Icon = grp.icon;
          const isPopoverOpen = openGroupId === grp.id;
          const isGroupActive = grp.directTab
            ? activeTab?.id === grp.directTab.tabId
            : grp.subMenus?.some((sub) => sub.tabId === activeTab?.id);

          return (
            <div
              key={grp.id}
              className="relative w-full flex justify-center"
              onMouseEnter={() => handleMouseEnter(grp.id)}
              onMouseLeave={handleMouseLeave}
            >
              <button
                type="button"
                onClick={() => {
                  if (grp.directTab) {
                    openTab({
                      id: grp.directTab.tabId,
                      moduleKey: grp.directTab.moduleKey,
                      title: grp.directTab.title,
                      pinned: grp.directTab.pinned,
                    });
                    setOpenGroupId(null);
                  } else {
                    setOpenGroupId((prev) => (prev === grp.id ? null : grp.id));
                  }
                }}
                className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all cursor-pointer relative ${
                  isGroupActive
                    ? 'bg-blue-600 text-white shadow-sm'
                    : isPopoverOpen
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-100'
                }`}
                title={grp.label}
              >
                <Icon className="w-5 h-5" />
                {grp.subMenus && (
                  <span className="absolute right-1 bottom-1 w-1.5 h-1.5 rounded-full bg-slate-500" />
                )}
              </button>

              {/* Floating Popover Sub-Menu (Melayang tanpa menggeser layout utama) */}
              {isPopoverOpen && grp.subMenus && (
                <div
                  onMouseEnter={() => handleMouseEnter(grp.id)}
                  onMouseLeave={handleMouseLeave}
                  className="fixed left-14 ml-1.5 w-72 bg-white text-slate-800 rounded-2xl shadow-2xl border border-slate-200 p-2.5 z-50 animate-in fade-in slide-in-from-left-1 duration-150"
                >
                  <div className="px-2.5 py-1.5 border-b border-slate-100 mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-blue-600">
                      {grp.label}
                    </span>
                    <span className="text-[10px] font-medium text-slate-400">Pilih Modul</span>
                  </div>

                  <div className="space-y-1">
                    {grp.subMenus.map((sub) => {
                      const alreadyOpen = tabs.some((t) => t.id === sub.tabId);
                      return (
                        <button
                          key={sub.tabId}
                          type="button"
                          onClick={() => {
                            openTab({
                              id: sub.tabId,
                              moduleKey: sub.moduleKey,
                              title: sub.title,
                              defaultSubTabTitle: sub.defaultSubTabTitle,
                            });
                            setOpenGroupId(null);
                          }}
                          className="w-full text-left p-2.5 rounded-xl hover:bg-blue-50/80 transition flex items-start justify-between gap-2 group cursor-pointer"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-slate-800 group-hover:text-blue-700">
                                {sub.title}
                              </span>
                              {alreadyOpen && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-700">
                                  Terbuka
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                              {sub.description}
                            </p>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-blue-600 shrink-0 mt-0.5" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </nav>
    </aside>
  );
};