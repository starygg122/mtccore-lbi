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
const WORKSPACE_TABS_KEY_PREFIX = 'mtccore_tabs_';

const VALID_MODULE_KEYS = new Set<ModuleKey>([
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
  'suhu_shift',
  'suhu_limits',
  'lbi_monitoring',
  'lbi_layout',
  'lbi_cad',
  'gdk_summary',
  'gdk_purchasing',
  'gdk_request',
  'gdk_new_item_pr',
  'gdk_stock',
  'gdk_opname',
  'master_asset',
  'master_initials',
  'master_signatures',
  'master_tech',
  'gdk_sparepart',
  'master_uom',
  'master_vendor',
  'master_tool',
  'master_areas',
  'master_rooms',
  'gdk_setting',
  'gdk_merge',
  'tool_loans',
  'notif_center',
  'notif_setting',
  'sys_devices',
  'sys_users',
  'sys_shift_rules',
  'sys_security',
  'sys_logs_utils',
  'sys_settings',
  'sys_audit',
  'sys_backup',
  'sys_logs',
  'sys_health',
]);

interface PersistedWorkspaceTabs {
  tabs: WorkspaceTab[];
  activeTabId: string;
  tabSections: Record<string, string>;
  updatedAt: number;
}

function getWorkspaceTabsStorageKey(userId: string): string {
  const safeId = userId.trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || 'anon';
  return `${WORKSPACE_TABS_KEY_PREFIX}${safeId}`;
}

function savePersistedWorkspace(
  userId: string | null | undefined,
  tabs: WorkspaceTab[],
  activeTabId: string,
  tabSections: Record<string, string>
): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const cleanTabs: WorkspaceTab[] = tabs.map((t) => ({
      ...t,
      isDirty: false,
      subTabs: (t.subTabs || []).map((st) => ({ ...st, isDirty: false })),
    }));
    const validIds = new Set(cleanTabs.map((t) => t.id));
    const cleanSections: Record<string, string> = {};
    Object.entries(tabSections).forEach(([k, v]) => {
      if (validIds.has(k) && typeof v === 'string' && v.trim()) {
        cleanSections[k] = v;
      }
    });
    const payload: PersistedWorkspaceTabs = {
      tabs: cleanTabs,
      activeTabId: validIds.has(activeTabId) ? activeTabId : DEFAULT_PINNED_TAB.id,
      tabSections: cleanSections,
      updatedAt: Date.now(),
    };
    localStorage.setItem(getWorkspaceTabsStorageKey(userId), JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function loadPersistedWorkspace(
  userId: string | null | undefined,
  role: UserRole | undefined,
  roleAccess: Record<string, unknown>,
  userAccess: Record<string, unknown>,
  maxTabs: number
): { tabs: WorkspaceTab[]; activeTabId: string; tabSections: Record<string, string> } {
  const fallback = {
    tabs: [DEFAULT_PINNED_TAB],
    activeTabId: DEFAULT_PINNED_TAB.id,
    tabSections: {} as Record<string, string>,
  };
  if (typeof window === 'undefined' || !userId) return fallback;

  try {
    const raw = localStorage.getItem(getWorkspaceTabsStorageKey(userId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceTabs>;
    if (!parsed || !Array.isArray(parsed.tabs)) return fallback;

    const seenIds = new Set<string>();
    const validTabs: WorkspaceTab[] = [];

    for (const candidate of parsed.tabs) {
      if (!candidate || typeof candidate !== 'object') continue;
      if (typeof candidate.id !== 'string' || !candidate.id.trim()) continue;
      if (typeof candidate.title !== 'string' || !candidate.title.trim()) continue;
      if (!VALID_MODULE_KEYS.has(candidate.moduleKey as ModuleKey)) continue;
      if (seenIds.has(candidate.id)) continue;

      const isPinnedDashboard = candidate.id === DEFAULT_PINNED_TAB.id || candidate.moduleKey === 'dashboard';
      if (
        !isPinnedDashboard &&
        !resolveEffectiveCrud({
          role,
          roleAccess,
          userAccess,
          moduleKey: candidate.moduleKey,
        }).view
      ) {
        continue;
      }

      const safeSubTabs: SubTabItem[] =
        Array.isArray(candidate.subTabs) && candidate.subTabs.length > 0
          ? candidate.subTabs
              .filter(
                (st): st is SubTabItem =>
                  Boolean(st) &&
                  typeof st.id === 'string' &&
                  typeof st.title === 'string' &&
                  (st.type === 'list' || st.type === 'form')
              )
              .map((st) => ({ ...st, isDirty: false }))
          : [{ id: `${candidate.id}-list`, title: `Daftar ${candidate.title}`, type: 'list' }];

      const activeSubId =
        typeof candidate.activeSubTabId === 'string' &&
        safeSubTabs.some((st) => st.id === candidate.activeSubTabId)
          ? candidate.activeSubTabId
          : safeSubTabs[0].id;

      seenIds.add(candidate.id);
      validTabs.push({
        id: candidate.id,
        moduleKey: candidate.moduleKey,
        title: candidate.title,
        tooltipTitle: typeof candidate.tooltipTitle === 'string' ? candidate.tooltipTitle : undefined,
        pmChecklistMeta: candidate.pmChecklistMeta,
        pinned: isPinnedDashboard ? true : Boolean(candidate.pinned),
        isDirty: false,
        subTabs: safeSubTabs,
        activeSubTabId: activeSubId,
      });

      if (validTabs.length >= maxTabs) break;
    }

    if (!validTabs.some((t) => t.id === DEFAULT_PINNED_TAB.id)) {
      validTabs.unshift(DEFAULT_PINNED_TAB);
      if (validTabs.length > maxTabs) {
        validTabs.length = maxTabs;
      }
    }

    const validIds = new Set(validTabs.map((t) => t.id));
    const restoredActiveId =
      typeof parsed.activeTabId === 'string' && validIds.has(parsed.activeTabId)
        ? parsed.activeTabId
        : validTabs[0].id;

    const restoredSections: Record<string, string> = {};
    if (parsed.tabSections && typeof parsed.tabSections === 'object') {
      Object.entries(parsed.tabSections).forEach(([tabId, sec]) => {
        if (validIds.has(tabId) && typeof sec === 'string' && sec.trim()) {
          restoredSections[tabId] = sec;
        }
      });
    }

    return {
      tabs: validTabs,
      activeTabId: restoredActiveId,
      tabSections: restoredSections,
    };
  } catch {
    return fallback;
  }
}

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
  tabSections: Record<string, string>;
  setTabSection: (tabId: string, section: string) => void;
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
  tabSections: {},
  setTabSection: (tabId, section) =>
    set((state) => {
      if (state.tabSections[tabId] === section) return state;
      const nextSections = { ...state.tabSections, [tabId]: section };
      savePersistedWorkspace(state.currentUser?.id, state.tabs, state.activeTabId, nextSections);
      return { tabSections: nextSections };
    }),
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
    set((state) => {
      if (!state.currentUser) {
        return { effectiveRoleAccess: roleAccess, effectiveUserAccess: userAccess };
      }
      const allowedTabs = state.tabs.filter(
        (t) =>
          t.pinned ||
          resolveEffectiveCrud({
            role: state.currentUser?.role,
            roleAccess,
            userAccess,
            moduleKey: t.moduleKey,
          }).view
      );
      const nextTabs = allowedTabs.length > 0 ? allowedTabs : [DEFAULT_PINNED_TAB];
      const activeStillExists = nextTabs.some((t) => t.id === state.activeTabId);
      const nextActiveId = activeStillExists ? state.activeTabId : nextTabs[0].id;
      savePersistedWorkspace(state.currentUser.id, nextTabs, nextActiveId, state.tabSections);
      return {
        effectiveRoleAccess: roleAccess,
        effectiveUserAccess: userAccess,
        tabs: nextTabs,
        activeTabId: nextActiveId,
      };
    }),

  loginSuccess: (user, rememberDevice = true) => {
    const { savedAccounts, MAX_TABS, effectiveRoleAccess } = get();
    localStorage.setItem(SESSION_KEY, JSON.stringify(user));

    let nextSaved = savedAccounts;
    if (rememberDevice) {
      const filtered = savedAccounts.filter((a) => a.username !== user.username);
      nextSaved = [user, ...filtered].slice(0, 6);
      localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(nextSaved));
    }

    const restored = loadPersistedWorkspace(
      user.id,
      user.role,
      effectiveRoleAccess,
      user.menu_access || {},
      MAX_TABS
    );

    set({
      currentUser: user,
      savedAccounts: nextSaved,
      isAddAccountModalOpen: false,
      pendingLoginUsername: null,
      tabs: restored.tabs,
      activeTabId: restored.activeTabId,
      tabSections: restored.tabSections,
      toastWarning: null,
    });
  },

  syncAuthenticatedUser: (user) => {
    localStorage.setItem(SESSION_KEY, JSON.stringify(user));
    set((state) => {
      const nextUserAccess = user.menu_access || state.effectiveUserAccess;
      const isInitialOrUserSwitch = state.currentUser?.id !== user.id;

      if (isInitialOrUserSwitch) {
        const restored = loadPersistedWorkspace(
          user.id,
          user.role,
          state.effectiveRoleAccess,
          nextUserAccess,
          state.MAX_TABS
        );
        return {
          currentUser: user,
          effectiveUserAccess: nextUserAccess,
          tabs: restored.tabs,
          activeTabId: restored.activeTabId,
          tabSections: restored.tabSections,
        };
      }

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
      const nextActiveId = activeStillExists ? state.activeTabId : nextTabs[0].id;
      savePersistedWorkspace(user.id, nextTabs, nextActiveId, state.tabSections);
      return {
        currentUser: user,
        effectiveUserAccess: nextUserAccess,
        tabs: nextTabs,
        activeTabId: nextActiveId,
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
      tabSections: {},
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
      savePersistedWorkspace(currentUser?.id, tabs, existing.id, get().tabSections);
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

    const nextTabs = [...tabs, newTab];
    savePersistedWorkspace(currentUser?.id, nextTabs, newTab.id, get().tabSections);
    set({
      tabs: nextTabs,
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

  setActiveTab: (id) =>
    set((state) => {
      if (!state.tabs.some((t) => t.id === id)) return state;
      savePersistedWorkspace(state.currentUser?.id, state.tabs, id, state.tabSections);
      return { activeTabId: id };
    }),

  closeTab: (id) => {
    const { tabs, activeTabId, currentUser, tabSections } = get();
    const target = tabs.find((t) => t.id === id);
    if (!target || target.pinned) return;

    const idx = tabs.findIndex((t) => t.id === id);
    const nextTabs = tabs.filter((t) => t.id !== id);

    let nextActive = activeTabId;
    if (activeTabId === id) {
      const fallback = nextTabs[idx - 1] || nextTabs[0] || DEFAULT_PINNED_TAB;
      nextActive = fallback.id;
    }

    const nextSections = { ...tabSections };
    delete nextSections[id];
    savePersistedWorkspace(currentUser?.id, nextTabs, nextActive, nextSections);
    set({ tabs: nextTabs, activeTabId: nextActive, tabSections: nextSections });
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
    set((state) => {
      const nextTabs = state.tabs.map((tab) => {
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
      });
      savePersistedWorkspace(state.currentUser?.id, nextTabs, state.activeTabId, state.tabSections);
      return { tabs: nextTabs };
    }),

  setActiveSubTab: (parentTabId, subTabId) =>
    set((state) => {
      const nextTabs = state.tabs.map((tab) =>
        tab.id === parentTabId ? { ...tab, activeSubTabId: subTabId } : tab
      );
      savePersistedWorkspace(state.currentUser?.id, nextTabs, state.activeTabId, state.tabSections);
      return { tabs: nextTabs };
    }),

  closeSubTab: (parentTabId, subTabId) =>
    set((state) => {
      const nextTabs = state.tabs.map((tab) => {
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
      });
      savePersistedWorkspace(state.currentUser?.id, nextTabs, state.activeTabId, state.tabSections);
      return { tabs: nextTabs };
    }),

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
