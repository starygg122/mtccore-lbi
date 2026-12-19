import { create } from 'zustand';
import { resolveEffectiveCrud } from '../lib/rbacCatalog';
import { useQueryCacheStore } from './useQueryCacheStore';

export type UserRole =
  | 'super_admin'
  | 'admin'
  | 'supervisor'
  | 'teknisi'
  | 'operator'
  | 'koordinator'
  | 'head_dept'
  | 'plant_manager'
  | 'admin_produksi'
  | 'admin_wh'
  | 'admin_qc'
  | 'manager'
  | 'direksi'
  | 'viewer';

export interface CurrentUser {
  id: string;
  auth_user_id?: string;
  username: string;
  full_name: string;
  role: UserRole;
  department?: string;
  approval_department?: 'Facility' | 'Machine' | 'Global';
  menu_access?: Record<string, unknown>;
}

export interface PmChecklistTabMeta {
  machineId: string;
  machineName: string;
  assetCode?: string;
  lokasi?: string;
  planId?: string | null;
  targetDate?: string;
  frekuensi?: string;
  draftId?: string;
}

export interface PendingPmNavigation {
  view:
    | 'monthly_schedule'
    | 'outstanding'
    | 'qr_monitoring'
    | 'history'
    | 'revision'
    | 'master_settings';
  outstandingFilter?: 'today' | 'h2_today';
  nonce: number;
}

export interface PendingOutstandingContext {
  outstanding_id: string;
  outstanding_code: string;
  parent_activity_id: string | null;
  parent_activity_code: string;
  parent_date: string;
  parent_shift: number;
  bagian_dept: 'Facility' | 'Machine';
  area_id: string | null;
  room_id: string | null;
  room_name: string;
  asset_id: string | null;
  is_non_machine: boolean;
}

export type ModuleKey =
  | 'dashboard'
  // Maintenance Menu
  | 'act_logbook'
  | 'wo_list'
  | 'wo_new'
  | 'pm_schedule'
  | 'pm_checklist'
  | 'outstanding_activity'
  | 'outstanding_wo'
  // Rutinitas MTC
  | 'suhu_input'
  | 'suhu_history'
  | 'suhu_shift'
  | 'suhu_limits'
  | 'lbi_monitoring'
  // Layout LBI
  | 'lbi_layout'
  | 'lbi_cad'
  // Gudangku
  | 'gdk_summary'
  | 'gdk_purchasing'
  | 'gdk_request'
  | 'gdk_new_item_pr'
  | 'gdk_stock'
  | 'gdk_opname'
  // Database (1 Master Data Terpadu)
  | 'master_asset'
  | 'master_initials'
  | 'master_signatures'
  | 'master_tech'
  | 'gdk_sparepart'
  | 'master_uom'
  | 'master_vendor'
  | 'master_tool'
  | 'master_areas'
  | 'master_rooms'
  | 'gdk_setting'
  | 'gdk_merge'
  // Inventaris Alat
  | 'tool_loans'
  // Notifikasi
  | 'notif_center'
  | 'notif_setting'
  // Sistem & Pengaturan Akun
  | 'sys_devices'
  | 'sys_users'
  | 'sys_shift_rules'
  | 'sys_security'
  | 'sys_logs_utils'
  | 'sys_settings'
  | 'sys_audit'
  | 'sys_backup'
  | 'sys_logs'
  | 'sys_health';

export interface SubTabItem {
  id: string;
  title: string;
  type: 'list' | 'form';
  recordId?: string;
  isDirty?: boolean;
}

export interface WorkspaceTab {
  id: string;
  moduleKey: ModuleKey;
  title: string;
  tooltipTitle?: string;
  pmChecklistMeta?: PmChecklistTabMeta;
  pinned?: boolean;
  isDirty: boolean;
  subTabs: SubTabItem[];
  activeSubTabId: string;
}

const SESSION_KEY = 'cmms_lbi_active_user_v1';
const SAVED_ACCOUNTS_KEY = 'cmms_lbi_saved_accounts_v1';

function loadSavedAccounts(): CurrentUser[] {
  try {
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
    return raw ? (JSON.parse(raw) as CurrentUser[]) : [];
  } catch {
    return [];
  }
}

const DEFAULT_PINNED_TAB: WorkspaceTab = {
  id: 'tab-dashboard',
  moduleKey: 'dashboard',
  title: 'Dashboard',
  pinned: true,
  isDirty: false,
  subTabs: [{ id: 'sub-dash-main', title: 'Overview KPI', type: 'list' }],
  activeSubTabId: 'sub-dash-main',
};

interface TabStoreState {
  MAX_TABS: number;
  currentUser: CurrentUser | null;
  savedAccounts: CurrentUser[];
  isAddAccountModalOpen: boolean;
  pendingLoginUsername: string | null;
  tabs: WorkspaceTab[];
  activeTabId: string;
  toastWarning: string | null;
  pendingOutstandingContinue: PendingOutstandingContext | null;
  setPendingOutstandingContinue: (ctx: PendingOutstandingContext | null) => void;
  pendingAssetCardId: string | null;
  setPendingAssetCardId: (assetId: string | null) => void;
  pendingPmNavigation: PendingPmNavigation | null;
  setPendingPmNavigation: (nav: PendingPmNavigation | null) => void;
  pendingActivitySection: { view: 'dashboard' | 'input' | 'outstanding' | 'handover' | 'history'; nonce: number } | null;
  setPendingActivitySection: (nav: { view: 'dashboard' | 'input' | 'outstanding' | 'handover' | 'history'; nonce: number } | null) => void;
  pendingWoSection: { view: 'dashboard' | 'input' | 'outstanding' | 'execution' | 'approval' | 'closing' | 'history'; nonce: number } | null;
  setPendingWoSection: (nav: { view: 'dashboard' | 'input' | 'outstanding' | 'execution' | 'approval' | 'closing' | 'history'; nonce: number } | null) => void;
  pendingSuhuSection: { view: 'input' | 'limits' | 'history'; nonce: number } | null;
  setPendingSuhuSection: (nav: { view: 'input' | 'limits' | 'history'; nonce: number } | null) => void;
  effectiveRoleAccess: Record<string, unknown>;
  effectiveUserAccess: Record<string, unknown>;
  setEffectivePermissions: (roleAccess: Record<string, unknown>, userAccess: Record<string, unknown>) => void;

  loginSuccess: (user: CurrentUser, rememberDevice?: boolean) => void;
  syncAuthenticatedUser: (user: CurrentUser) => void;
  logoutCurrent: () => void;
  switchAccount: (username: string) => void;
  removeSavedAccount: (username: string) => void;
  setAddAccountModalOpen: (open: boolean) => void;
  setPendingLoginUsername: (username: string | null) => void;
  clearToast: () => void;

  openTab: (params: {
    id: string;
    moduleKey: ModuleKey;
    title: string;
    tooltipTitle?: string;
    pmChecklistMeta?: PmChecklistTabMeta;
    pinned?: boolean;
    defaultSubTabTitle?: string;
  }) => void;
  openPmChecklistTab: (meta: PmChecklistTabMeta) => void;
  setActiveTab: (id: string) => void;
  closeTab: (id: string) => void;
  setTabDirty: (tabId: string, isDirty: boolean) => void;

  openSubTab: (parentTabId: string, subTab: Omit<SubTabItem, 'isDirty'>) => void;
  setActiveSubTab: (parentTabId: string, subTabId: string) => void;
  closeSubTab: (parentTabId: string, subTabId: string) => void;
  setSubTabDirty: (parentTabId: string, subTabId: string, isDirty: boolean) => void;
}

export const useTabStore = create<TabStoreState>((set, get) => ({
  MAX_TABS: 10,
  currentUser: null,
  savedAccounts: loadSavedAccounts(),
  isAddAccountModalOpen: false,
  pendingLoginUsername: null,
  tabs: [DEFAULT_PINNED_TAB],
  activeTabId: DEFAULT_PINNED_TAB.id,
  toastWarning: null,
  pendingOutstandingContinue: null,
  setPendingOutstandingContinue: (ctx) => set({ pendingOutstandingContinue: ctx }),
  pendingAssetCardId: null,
  setPendingAssetCardId: (assetId) => set({ pendingAssetCardId: assetId }),
  pendingPmNavigation: null,
  setPendingPmNavigation: (nav) => set({ pendingPmNavigation: nav }),
  pendingActivitySection: null,
  setPendingActivitySection: (nav) => set({ pendingActivitySection: nav }),
  pendingWoSection: null,
  setPendingWoSection: (nav) => set({ pendingWoSection: nav }),
  pendingSuhuSection: null,
  setPendingSuhuSection: (nav) => set({ pendingSuhuSection: nav }),
  effectiveRoleAccess: {},
  effectiveUserAccess: {},
  setEffectivePermissions: (roleAccess, userAccess) =>
    set({ effectiveRoleAccess: roleAccess, effectiveUserAccess: userAccess }),

  loginSuccess: (user, rememberDevice = true) => {
    const { savedAccounts } = get();
    localStorage.setItem(SESSION_KEY, JSON.stringify(user));

    let nextSaved = savedAccounts;
    if (rememberDevice) {
      const filtered = savedAccounts.filter((a) => a.username !== user.username);
      nextSaved = [user, ...filtered].slice(0, 6);
      localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(nextSaved));
    }

    set({
      currentUser: user,
      savedAccounts: nextSaved,
      isAddAccountModalOpen: false,
      pendingLoginUsername: null,
      tabs: [DEFAULT_PINNED_TAB],
      activeTabId: DEFAULT_PINNED_TAB.id,
      toastWarning: null,
    });
  },

  syncAuthenticatedUser: (user) => {
    localStorage.setItem(SESSION_KEY, JSON.stringify(user));
    set((state) => {
      const nextUserAccess = user.menu_access || state.effectiveUserAccess;
      const allowedTabs = state.tabs.filter(
        (t) =>
          t.pinned ||
          resolveEffectiveCrud({
            role: user.role,
            roleAccess: state.effectiveRoleAccess,
            userAccess: nextUserAccess,
            moduleKey: t.moduleKey,
          }).view
      );
      const nextTabs = allowedTabs.length > 0 ? allowedTabs : [DEFAULT_PINNED_TAB];
      const activeStillExists = nextTabs.some((t) => t.id === state.activeTabId);
      return {
        currentUser: user,
        effectiveUserAccess: nextUserAccess,
        tabs: nextTabs,
        activeTabId: activeStillExists ? state.activeTabId : nextTabs[0].id,
      };
    });
  },

  logoutCurrent: () => {
    localStorage.removeItem(SESSION_KEY);
    useQueryCacheStore.getState().clearAll();
    set({
      currentUser: null,
      effectiveRoleAccess: {},
      effectiveUserAccess: {},
      isAddAccountModalOpen: false,
      pendingLoginUsername: null,
      tabs: [DEFAULT_PINNED_TAB],
      activeTabId: DEFAULT_PINNED_TAB.id,
      toastWarning: null,
    });
  },

  switchAccount: (username) => {
    const { currentUser } = get();
    if (currentUser) {
      set({
        pendingLoginUsername: username,
        isAddAccountModalOpen: true,
      });
    } else {
      set({ pendingLoginUsername: username });
    }
  },

  removeSavedAccount: (username) => {
    const nextSaved = get().savedAccounts.filter((a) => a.username !== username);
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(nextSaved));
    set({ savedAccounts: nextSaved });
  },

  setAddAccountModalOpen: (open) =>
    set((state) => ({
      isAddAccountModalOpen: open,
      pendingLoginUsername: open ? state.pendingLoginUsername : null,
    })),

  setPendingLoginUsername: (username) => set({ pendingLoginUsername: username }),

  clearToast: () => set({ toastWarning: null }),

  openTab: ({
    id,
    moduleKey,
    title,
    tooltipTitle,
    pmChecklistMeta,
    pinned = false,
    defaultSubTabTitle,
  }) => {
    const { tabs, MAX_TABS, currentUser, effectiveRoleAccess, effectiveUserAccess } = get();
    const canView = resolveEffectiveCrud({
      role: currentUser?.role,
      roleAccess: effectiveRoleAccess,
      userAccess: currentUser?.menu_access ?? effectiveUserAccess,
      moduleKey,
    }).view;
    if (!canView) {
      set({
        toastWarning: `Akses ditolak: Akun Anda tidak memiliki izin "Lihat" untuk membuka modul "${title}".`,
      });
      return;
    }

    const existing = tabs.find((t) => t.id === id);

    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }

    if (tabs.length >= MAX_TABS) {
      set({
        toastWarning: `Maksimal ${MAX_TABS} tab terbuka bersamaan. Tutup tab yang tidak terpakai terlebih dahulu.`,
      });
      return;
    }

    const defaultSubId = `${id}-list`;
    const newTab: WorkspaceTab = {
      id,
      moduleKey,
      title,
      tooltipTitle,
      pmChecklistMeta,
      pinned,
      isDirty: false,
      subTabs: [
        {
          id: defaultSubId,
          title: defaultSubTabTitle || `Daftar ${title}`,
          type: 'list',
        },
      ],
      activeSubTabId: defaultSubId,
    };

    set({
      tabs: [...tabs, newTab],
      activeTabId: newTab.id,
      toastWarning: null,
    });
  },

  openPmChecklistTab: (meta) => {
    const cleanMachineName = meta.machineName.trim() || meta.machineId || 'Mesin';
    const safeMachineId = (meta.machineId || cleanMachineName)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-');
    const safeDate = (meta.targetDate || 'today').trim().replace(/[^0-9a-z_-]+/gi, '');
    const tabId = `pm-checklist-${safeMachineId}-${safeDate}`;
    const title = `PM ${cleanMachineName}`;
    const extraParts = [
      meta.assetCode && meta.assetCode !== cleanMachineName ? meta.assetCode : '',
      meta.frekuensi || '',
      meta.targetDate || '',
    ].filter(Boolean);
    const tooltipTitle =
      extraParts.length > 0 ? `${title} - ${extraParts.join(' · ')}` : title;

    get().openTab({
      id: tabId,
      moduleKey: 'pm_checklist',
      title,
      tooltipTitle,
      pmChecklistMeta: {
        ...meta,
        machineName: cleanMachineName,
      },
      defaultSubTabTitle: title,
    });
  },

  setActiveTab: (id) => set({ activeTabId: id }),

  closeTab: (id) => {
    const { tabs, activeTabId } = get();
    const target = tabs.find((t) => t.id === id);
    if (!target || target.pinned) return;

    const idx = tabs.findIndex((t) => t.id === id);
    const nextTabs = tabs.filter((t) => t.id !== id);

    let nextActive = activeTabId;
    if (activeTabId === id) {
      const fallback = nextTabs[idx - 1] || nextTabs[0] || DEFAULT_PINNED_TAB;
      nextActive = fallback.id;
    }

    set({ tabs: nextTabs, activeTabId: nextActive });
  },

  setTabDirty: (tabId, isDirty) =>
    set((state) => {
      const target = state.tabs.find((t) => t.id === tabId);
      if (!target || target.isDirty === isDirty) return state;
      return {
        tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, isDirty } : t)),
      };
    }),

  openSubTab: (parentTabId, subTab) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== parentTabId) return tab;
        const exists = tab.subTabs.find((st) => st.id === subTab.id);
        if (exists) {
          return {
            ...tab,
            subTabs: tab.subTabs.map((st) => (st.id === subTab.id ? { ...st, ...subTab } : st)),
            activeSubTabId: subTab.id,
          };
        }
        return {
          ...tab,
          subTabs: [...tab.subTabs, { ...subTab, isDirty: false }],
          activeSubTabId: subTab.id,
        };
      }),
    })),

  setActiveSubTab: (parentTabId, subTabId) =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.id === parentTabId ? { ...tab, activeSubTabId: subTabId } : tab
      ),
    })),

  closeSubTab: (parentTabId, subTabId) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== parentTabId) return tab;
        const filtered = tab.subTabs.filter((st) => st.id !== subTabId);
        const stillDirty = filtered.some((st) => st.isDirty);
        const nextActive =
          tab.activeSubTabId === subTabId
            ? filtered[filtered.length - 1]?.id || filtered[0]?.id || ''
            : tab.activeSubTabId;
        return {
          ...tab,
          subTabs: filtered,
          activeSubTabId: nextActive,
          isDirty: stillDirty,
        };
      }),
    })),

  setSubTabDirty: (parentTabId, subTabId, isDirty) =>
    set((state) => {
      const parent = state.tabs.find((t) => t.id === parentTabId);
      const targetSub = parent?.subTabs.find((st) => st.id === subTabId);
      if (!parent || !targetSub || targetSub.isDirty === isDirty) return state;
      return {
        tabs: state.tabs.map((tab) => {
          if (tab.id !== parentTabId) return tab;
          const updatedSubs = tab.subTabs.map((st) =>
            st.id === subTabId ? { ...st, isDirty } : st
          );
          return {
            ...tab,
            subTabs: updatedSubs,
            isDirty: updatedSubs.some((st) => st.isDirty),
          };
        }),
      };
    }),
}));
