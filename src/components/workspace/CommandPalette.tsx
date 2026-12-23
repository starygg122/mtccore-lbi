import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useAssets } from '../../hooks/useCmmsQueries';
import { useGranularRbac } from '../../hooks/useGranularRbac';
import { isOperationalRole } from '../../lib/rbac';
import { preloadModule } from '../../lib/modulePreloader';
import { RBAC_MENU_TREE } from '../../lib/rbacCatalog';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { type ModuleKey, useTabStore } from '../../stores/useTabStore';
import { useThemeStore } from '../../stores/useThemeStore';
import { FlaticonIcon, type FlaticonName } from '../ui/FlaticonIcon';

const MODULE_TAB_META: Partial<
  Record<ModuleKey, { tabId: string; title: string; pinned?: boolean; defaultSubTabTitle?: string }>
> = {
  dashboard: { tabId: 'tab-dashboard', title: 'Dashboard', pinned: true },
  act_logbook: {
    tabId: 'tab-act-logbook',
    title: 'Activity (Logbook Shift)',
    defaultSubTabTitle: 'Dashboard Activity',
  },
  wo_list: {
    tabId: 'tab-wo-main',
    title: 'Work Order (WO)',
    defaultSubTabTitle: 'Daftar Work Order',
  },
  pm_schedule: {
    tabId: 'tab-pm-schedule',
    title: 'Preventive (PM)',
    defaultSubTabTitle: 'Jadwal & Monitoring PM',
  },
  suhu_input: {
    tabId: 'tab-suhu-input',
    title: 'Monitoring Suhu & Energi',
    defaultSubTabTitle: 'Input Suhu & Energi',
  },
  lbi_monitoring: { tabId: 'tab-lbi-monitoring', title: 'Monitoring Lampu' },
  lbi_layout: { tabId: 'tab-lbi-layout', title: 'Layout Multi-Layer' },
  lbi_cad: { tabId: 'tab-lbi-cad', title: 'Edit Layout Web-CAD' },
  gdk_summary: { tabId: 'tab-gdk-summary', title: 'Money Expense & Gudangku' },
  gdk_purchasing: { tabId: 'tab-gdk-purchasing', title: 'Pembelian (PR / PO / RO)' },
  gdk_request: { tabId: 'tab-gdk-request', title: 'Permintaan & Kalendar' },
  gdk_new_item_pr: {
    tabId: 'tab-gdk-new-item-pr',
    title: 'Permintaan Barang Baru',
    defaultSubTabTitle: 'Form Barang Baru',
  },
  gdk_stock: { tabId: 'tab-gdk-stock', title: 'Inventory & Stok' },
  master_uom: {
    tabId: 'tab-master-uom',
    title: 'Kategori & Satuan (UOM)',
    defaultSubTabTitle: 'Kategori & Satuan (UOM)',
  },
  gdk_sparepart: {
    tabId: 'tab-gdk-sparepart',
    title: '1. Sparepart',
    defaultSubTabTitle: 'Daftar Master Sparepart',
  },
  master_tech: { tabId: 'tab-master-tech', title: '2. Teknisi & Shift' },
  master_areas: { tabId: 'tab-master-areas', title: '3. Gedung' },
  master_rooms: { tabId: 'tab-master-rooms', title: '4. Ruangan / Area' },
  master_asset: { tabId: 'tab-master-asset', title: '5. Alat / Mesin' },
  master_initials: { tabId: 'tab-master-initials', title: '6. Master Inisial Mesin' },
  master_signatures: { tabId: 'tab-master-signatures', title: '7. Master Tanda Tangan' },
  gdk_setting: { tabId: 'tab-gdk-setting', title: '8. Pengaturan Data' },
  tool_loans: { tabId: 'tab-tool-loans', title: 'Peminjaman Alat' },
  notif_center: { tabId: 'tab-notif-center', title: 'Pusat Notifikasi' },
  notif_setting: { tabId: 'tab-notif-setting', title: 'Setting Notifikasi' },
  sys_devices: { tabId: 'tab-sys-devices', title: '1. Perangkat & Token Teknisi' },
  sys_users: { tabId: 'tab-sys-users', title: '2. Manajemen Akun & Device' },
  sys_security: { tabId: 'tab-sys-security', title: '3. WiFi Kantor & Geofencing' },
  sys_logs_utils: { tabId: 'tab-sys-logs-utils', title: '4. Log Akses & Utilitas Sistem' },
};

type PaletteCategory = 'aksi' | 'menu' | 'mesin';

interface PaletteEntry {
  id: string;
  category: PaletteCategory;
  title: string;
  subtitle: string;
  badge?: string;
  icon: FlaticonName;
  keywords: string;
  onExecute: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenQrScanner: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onOpenChange,
  onOpenQrScanner,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const tabs = useTabStore((s) => s.tabs);
  const openTab = useTabStore((s) => s.openTab);
  const setTabSection = useTabStore((s) => s.setTabSection);
  const setPendingAssetCardId = useTabStore((s) => s.setPendingAssetCardId);
  const setPendingActivitySection = useTabStore((s) => s.setPendingActivitySection);
  const setPendingWoSection = useTabStore((s) => s.setPendingWoSection);
  const setPendingPmNavigation = useTabStore((s) => s.setPendingPmNavigation);
  const setPendingSuhuSection = useTabStore((s) => s.setPendingSuhuSection);
  const openTeamModal = useShiftSessionStore((s) => s.openTeamModal);
  const resolvedTheme = useThemeStore((s) => s.resolvedTheme);
  const setTheme = useThemeStore((s) => s.setTheme);

  const { canViewModule, canViewSubMenu } = useGranularRbac();
  const canOperate = isOperationalRole(currentUser?.role);
  const { data: assets = [] } = useAssets();

  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const closePalette = useCallback(() => {
    setQuery('');
    setActiveIndex(0);
    onOpenChange(false);
  }, [onOpenChange]);

  // Global Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (open) {
          closePalette();
        } else {
          setQuery('');
          setActiveIndex(0);
          onOpenChange(true);
        }
      } else if (open && e.key === 'Escape') {
        e.preventDefault();
        closePalette();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange, closePalette]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, [open]);

  const navigateToModule = useCallback(
    (moduleKey: ModuleKey, subMenuId?: string) => {
      const meta = MODULE_TAB_META[moduleKey];
      if (!meta) return;
      preloadModule(moduleKey);

      if (subMenuId) {
        if (moduleKey === 'act_logbook') {
          if (
            subMenuId === 'dashboard' ||
            subMenuId === 'input' ||
            subMenuId === 'outstanding' ||
            subMenuId === 'handover' ||
            subMenuId === 'history'
          ) {
            setPendingActivitySection({ view: subMenuId, nonce: Date.now() });
          }
        } else if (moduleKey === 'wo_list') {
          if (
            subMenuId === 'dashboard' ||
            subMenuId === 'input' ||
            subMenuId === 'outstanding' ||
            subMenuId === 'execution' ||
            subMenuId === 'approval' ||
            subMenuId === 'closing' ||
            subMenuId === 'history'
          ) {
            setPendingWoSection({ view: subMenuId, nonce: Date.now() });
          }
        } else if (moduleKey === 'suhu_input') {
          if (subMenuId === 'input' || subMenuId === 'limits' || subMenuId === 'history') {
            setPendingSuhuSection({ view: subMenuId, nonce: Date.now() });
          }
        } else if (moduleKey === 'pm_schedule') {
          if (
            subMenuId === 'monthly_schedule' ||
            subMenuId === 'outstanding' ||
            subMenuId === 'qr_monitoring' ||
            subMenuId === 'revision' ||
            subMenuId === 'master_settings' ||
            subMenuId === 'history'
          ) {
            setPendingPmNavigation({ view: subMenuId, nonce: Date.now() });
          }
        } else {
          setTabSection(meta.tabId, subMenuId);
        }
      }

      openTab({
        id: meta.tabId,
        moduleKey,
        title: meta.title,
        pinned: meta.pinned,
        defaultSubTabTitle: meta.defaultSubTabTitle,
      });
      closePalette();
    },
    [
      closePalette,
      openTab,
      setPendingActivitySection,
      setPendingPmNavigation,
      setPendingSuhuSection,
      setPendingWoSection,
      setTabSection,
    ]
  );

  // 1. Aksi Cepat
  const quickActions = useMemo<PaletteEntry[]>(() => {
    const list: PaletteEntry[] = [];
    if (canOperate && canViewSubMenu('act_logbook', 'input')) {
      list.push({
        id: 'act-new-activity',
        category: 'aksi',
        title: 'Input Activity Baru',
        subtitle: 'Buka form FR.PMT.43-00 Logbook Shift',
        badge: 'Aksi Cepat',
        icon: 'memo-pad',
        keywords: 'input activity baru logbook fr.pmt.43 shift catat',
        onExecute: () => navigateToModule('act_logbook', 'input'),
      });
    }
    if (canOperate && canViewSubMenu('wo_list', 'input')) {
      list.push({
        id: 'act-new-wo',
        category: 'aksi',
        title: 'Buat Work Order',
        subtitle: 'Buka form pengajuan Work Order (FR.PMT.13)',
        badge: 'Aksi Cepat',
        icon: 'wrench-simple',
        keywords: 'buat work order baru wo kerusakan perbaikan',
        onExecute: () => navigateToModule('wo_list', 'input'),
      });
    }
    if (canViewSubMenu('suhu_input', 'input')) {
      list.push({
        id: 'act-open-suhu',
        category: 'aksi',
        title: 'Buka Monitoring Suhu & Energi',
        subtitle: 'Input titik pengecekan suhu, listrik, air & gas',
        badge: 'Aksi Cepat',
        icon: 'thermometer-half',
        keywords: 'buka monitoring suhu energi listrik air gas chiller freezer',
        onExecute: () => navigateToModule('suhu_input', 'input'),
      });
    }
    list.push({
      id: 'act-scan-qr',
      category: 'aksi',
      title: 'Scan QR Mesin / Sparepart',
      subtitle: 'Buka pemindai QR kamera untuk lapor atau cari aset',
      badge: 'Aksi Cepat',
      icon: 'barcode-read',
      keywords: 'scan qr barcode kamera mesin sparepart',
      onExecute: () => {
        closePalette();
        onOpenQrScanner();
      },
    });
    list.push({
      id: 'act-team-shift',
      category: 'aksi',
      title: 'Lihat Tim Teknisi Shift Aktif',
      subtitle: 'Buka daftar teknisi yang sedang bertugas di shift ini',
      badge: 'Aksi Cepat',
      icon: 'users',
      keywords: 'tim shift aktif teknisi jaga',
      onExecute: () => {
        closePalette();
        openTeamModal(true);
      },
    });
    list.push({
      id: 'act-toggle-theme',
      category: 'aksi',
      title: `Ganti Tema ${resolvedTheme === 'dark' ? 'Light Mode' : 'Dark Mode'}`,
      subtitle: `Saat ini aktif: ${resolvedTheme === 'dark' ? 'Dark Mode' : 'Light Mode'}`,
      badge: 'Tema',
      icon: resolvedTheme === 'dark' ? 'sun' : 'moon',
      keywords: 'ganti tema dark light mode gelap terang tampilan',
      onExecute: () => {
        setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
        closePalette();
      },
    });
    return list;
  }, [
    canOperate,
    canViewSubMenu,
    closePalette,
    navigateToModule,
    onOpenQrScanner,
    openTeamModal,
    resolvedTheme,
    setTheme,
  ]);

  // 2. Semua Menu & Sub-menu
  const menuEntries = useMemo<PaletteEntry[]>(() => {
    const openTabIds = new Set(tabs.map((t) => t.id));
    const list: PaletteEntry[] = [];

    for (const grp of RBAC_MENU_TREE) {
      for (const mod of grp.modules) {
        if (!canViewModule(mod.key)) continue;
        const tabMeta = MODULE_TAB_META[mod.key];
        if (!tabMeta) continue;
        const isOpen = openTabIds.has(tabMeta.tabId);

        list.push({
          id: `mod-${mod.key}`,
          category: 'menu',
          title: mod.label,
          subtitle: grp.label,
          badge: isOpen ? 'Tab Terbuka' : undefined,
          icon: mod.icon,
          keywords: `${mod.label} ${grp.label} ${mod.key}`,
          onExecute: () => navigateToModule(mod.key),
        });

        for (const sub of mod.subMenus) {
          if (!canViewSubMenu(mod.key, sub.id)) continue;
          list.push({
            id: `sub-${mod.key}-${sub.id}`,
            category: 'menu',
            title: `${mod.label} → ${sub.label}`,
            subtitle: `${grp.label} · Sub-menu`,
            icon: mod.icon,
            keywords: `${sub.label} ${mod.label} ${grp.label} ${sub.id}`,
            onExecute: () => navigateToModule(mod.key, sub.id),
          });
        }
      }
    }
    return list;
  }, [canViewModule, canViewSubMenu, navigateToModule, tabs]);

  // 3. Filter & Pencarian Cepat Mesin / Aset
  const filteredResults = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const matchesTokens = (haystack: string) => {
      if (tokens.length === 0) return true;
      const low = haystack.toLowerCase();
      return tokens.every((t) => low.includes(t));
    };

    const actions = quickActions.filter((it) =>
      matchesTokens(`${it.title} ${it.subtitle} ${it.keywords}`)
    );
    const menus = menuEntries
      .filter((it) => matchesTokens(`${it.title} ${it.subtitle} ${it.keywords}`))
      .slice(0, q ? 18 : 10);

    const canOpenAsset = canViewModule('master_asset');
    const machineEntries: PaletteEntry[] = canOpenAsset
      ? assets
          .filter((a) =>
            matchesTokens(
              `${a.asset_code || ''} ${a.asset_name || ''} ${a.lokasi || ''} ${a.gedung_area || ''} ${a.area_zone || ''} ${a.category || ''}`
            )
          )
          .slice(0, q ? 15 : 5)
          .map((a) => ({
            id: `asset-${a.id}`,
            category: 'mesin' as const,
            title: a.asset_name || a.asset_code,
            subtitle: `${a.asset_code} · ${a.lokasi || a.gedung_area || a.facility || 'Area'}`,
            badge: a.status || 'Mesin',
            icon: 'microchip' as FlaticonName,
            keywords: `${a.asset_code} ${a.asset_name}`,
            onExecute: () => {
              setPendingAssetCardId(a.id);
              openTab({
                id: 'tab-master-asset',
                moduleKey: 'master_asset',
                title: '5. Alat / Mesin',
              });
              closePalette();
            },
          }))
      : [];

    const flat: PaletteEntry[] = [...actions, ...menus, ...machineEntries];
    return { actions, menus, machines: machineEntries, flat };
  }, [
    assets,
    canViewModule,
    closePalette,
    deferredQuery,
    menuEntries,
    openTab,
    quickActions,
    setPendingAssetCardId,
  ]);

  useEffect(() => {
    const el = itemRefs.current[activeIndex];
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const total = filteredResults.flat.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (total > 0) setActiveIndex((prev) => (prev + 1) % total);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (total > 0) setActiveIndex((prev) => (prev - 1 + total) % total);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredResults.flat[activeIndex];
      if (target) target.onExecute();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closePalette();
    }
  };

  if (!open) return null;

  const renderSection = (label: string, items: PaletteEntry[], startIndex: number) => {
    if (items.length === 0) return null;
    return (
      <div key={label} className="py-1.5">
        <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {label}
        </p>
        <div className="space-y-0.5 px-1.5">
          {items.map((item, offset) => {
            const myIndex = startIndex + offset;
            const isSelected = myIndex === activeIndex;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  itemRefs.current[myIndex] = el;
                }}
                type="button"
                onMouseEnter={() => setActiveIndex(myIndex)}
                onClick={() => item.onExecute()}
                className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-amber-50 dark:bg-[#1e293b] border border-amber-400/60 dark:border-amber-500/45 text-[#0f172a] dark:text-[#f8fafc]'
                    : 'border border-transparent text-[#0f172a] dark:text-[#f8fafc] hover:bg-slate-50 dark:hover:bg-[#1e293b]/60'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                      isSelected
                        ? 'bg-amber-500 border-amber-500 text-[#0f172a]'
                        : 'bg-slate-100 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700 text-amber-700 dark:text-[#f59e0b]'
                    }`}
                  >
                    <FlaticonIcon
                      name={item.icon}
                      variant={isSelected ? 'sr' : 'rr'}
                      size="sm"
                    />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold truncate">{item.title}</p>
                    <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate">
                      {item.subtitle}
                    </p>
                  </div>
                </div>
                {item.badge && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                      item.badge === 'Tab Terbuka'
                        ? 'mieruka-pill-normal'
                        : item.category === 'mesin'
                        ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-500/35'
                        : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const modal = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette MTCCore LBI"
      onClick={closePalette}
      className="fixed inset-0 z-[125] bg-slate-900/45 dark:bg-black/70 backdrop-blur-sm flex items-start justify-center pt-[10vh] px-3 sm:px-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/80 rounded-2xl shadow-[var(--shadow-luxury-popover)] overflow-hidden"
      >
        {/* Search Input Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700/70 flex items-center gap-2.5 bg-slate-50/70 dark:bg-[#0b1220]/70">
          <FlaticonIcon
            name="search"
            size="md"
            className="text-amber-700 dark:text-[#f59e0b] shrink-0"
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="Cari menu, sub-menu, aksi cepat, atau nama/kode mesin..."
            className="flex-1 bg-transparent text-xs sm:text-sm text-[#0f172a] dark:text-[#f8fafc] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md bg-white dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700 text-[10px] font-mono text-slate-500 dark:text-slate-400">
            ESC
          </kbd>
        </div>

        {/* Results Body */}
        <div className="max-h-[58vh] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
          {filteredResults.flat.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-1.5">
              <FlaticonIcon
                name="search"
                size="xl"
                className="text-slate-300 dark:text-slate-600 mx-auto"
              />
              <p className="text-xs font-medium text-[#475569] dark:text-slate-400">
                Tidak ada menu, aksi, atau mesin yang cocok dengan &ldquo;{query}&rdquo;.
              </p>
            </div>
          ) : (
            <>
              {renderSection('Aksi Cepat', filteredResults.actions, 0)}
              {renderSection(
                'Menu & Sub-Menu',
                filteredResults.menus,
                filteredResults.actions.length
              )}
              {renderSection(
                'Mesin & Aset (Detail / Riwayat)',
                filteredResults.machines,
                filteredResults.actions.length + filteredResults.menus.length
              )}
            </>
          )}
        </div>

        {/* Keyboard Navigation Footer */}
        <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-700/70 bg-slate-50 dark:bg-[#0b1220] flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700 font-mono">
                ↑↓
              </kbd>{' '}
              Navigasi
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700 font-mono">
                Enter
              </kbd>{' '}
              Buka
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700 font-mono">
                Esc
              </kbd>{' '}
              Tutup
            </span>
          </div>
          <span className="font-mono tabular-nums">{filteredResults.flat.length} hasil</span>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modal;
  return createPortal(modal, document.body);
};
