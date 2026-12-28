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
  outstandingFilter?: 'today' | 'h2_today' | 'last_7d' | 'current_month';
  year?: number;
  month?: number;
  groupId?: string;
  buildingId?: string;
  roomId?: string;
  scheduleQuickFilter?: 'all' | 'pending' | 'overdue' | 'today' | 'this_week';
  nonce: number;
}

export interface PendingAssetFilter {
  buildingId?: string;
  roomId?: string;
  incompleteLocationOnly?: boolean;
  withoutPmPlanOnly?: boolean;
  secView?: 'all';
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

export type DeepLinkOpenTarget = 'activity' | 'outstanding' | 'wo' | 'monitoring';

export interface PendingDeepLinkTarget {
  open: DeepLinkOpenTarget;
  id: string;
  kind?: 'activity' | 'wo' | 'pm';
  nonce: number;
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
  isPinned?: boolean;
  refreshKey?: number;
  isDirty: boolean;
  subTabs: SubTabItem[];
  activeSubTabId: string;
}

export interface ClosedTabHistoryEntry {
  tab: WorkspaceTab;
  section?: string;
  closedAt: number;
}

const MAX_CLOSED_TABS_HISTORY = 10;

export function isDashboardPermanentTab(tab: Pick<WorkspaceTab, 'id' | 'moduleKey'>): boolean {
  return tab.id === 'tab-dashboard' || tab.moduleKey === 'dashboard';
}

export function isTabPinnedEffective(
  tab: Pick<WorkspaceTab, 'id' | 'moduleKey' | 'pinned' | 'isPinned'>
): boolean {
  return isDashboardPermanentTab(tab) || Boolean(tab.isPinned || tab.pinned);
}

function orderTabsWithPinnedLeft(tabs: WorkspaceTab[]): WorkspaceTab[] {
  const dashboards: WorkspaceTab[] = [];
  const userPinned: WorkspaceTab[] = [];
  const unpinned: WorkspaceTab[] = [];

  for (const t of tabs) {
    if (isDashboardPermanentTab(t)) {
      dashboards.push({ ...t, pinned: true, isPinned: true });
    } else if (t.isPinned || t.pinned) {
      userPinned.push({ ...t, pinned: true, isPinned: true });
    } else {
      unpinned.push({ ...t, pinned: false, isPinned: false });
    }
  }

  return [...dashboards, ...userPinned, ...unpinned];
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
    const cleanTabs: WorkspaceTab[] = orderTabsWithPinnedLeft(tabs).map((t) => {
      const pinnedVal = isTabPinnedEffective(t);
      return {
        ...t,
        pinned: pinnedVal,
        isPinned: pinnedVal,
        refreshKey: 0,
        isDirty: false,
        subTabs: (t.subTabs || []).map((st) => ({ ...st, isDirty: false })),
      };
    });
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
      const effectivePinned = isPinnedDashboard
        ? true
        : Boolean(candidate.isPinned ?? candidate.pinned);
      validTabs.push({
        id: candidate.id,
        moduleKey: candidate.moduleKey,
        title: candidate.title,
        tooltipTitle: typeof candidate.tooltipTitle === 'string' ? candidate.tooltipTitle : undefined,
        pmChecklistMeta: candidate.pmChecklistMeta,
        pinned: effectivePinned,
        isPinned: effectivePinned,
        refreshKey: 0,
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

    const orderedTabs = orderTabsWithPinnedLeft(validTabs);
    const validIds = new Set(orderedTabs.map((t) => t.id));
    const restoredActiveId =
      typeof parsed.activeTabId === 'string' && validIds.has(parsed.activeTabId)
        ? parsed.activeTabId
        : orderedTabs[0].id;

    const restoredSections: Record<string, string> = {};
    if (parsed.tabSections && typeof parsed.tabSections === 'object') {
      Object.entries(parsed.tabSections).forEach(([tabId, sec]) => {
        if (validIds.has(tabId) && typeof sec === 'string' && sec.trim()) {
          restoredSections[tabId] = sec;
        }
      });
    }

    return {
      tabs: orderedTabs,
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
  isPinned: true,
  refreshKey: 0,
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
  closedTabsHistory: ClosedTabHistoryEntry[];
  activeTabId: string;
  tabSections: Record<string, string>;
  setTabSection: (tabId: string, section: string) => void;
  toastWarning: string | null;
  pendingDeepLink: PendingDeepLinkTarget | null;
  setPendingDeepLink: (target: PendingDeepLinkTarget | null) => void;
  pendingOutstandingContinue: PendingOutstandingContext | null;
  setPendingOutstandingContinue: (ctx: PendingOutstandingContext | null) => void;
  pendingAssetCardId: string | null;
  setPendingAssetCardId: (assetId: string | null) => void;
  pendingAssetFilter: PendingAssetFilter | null;
  setPendingAssetFilter: (filter: PendingAssetFilter | null) => void;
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
  syncMachineTabsMetadata: (asset: {
    id: string;
    asset_name: string;
    asset_code?: string;
    lokasi?: string;
  }) => void;
  setActiveTab: (id: string) => void;
  closeTab: (id: string) => void;
  togglePinTab: (id: string) => void;
  reloadTab: (id: string) => void;
  closeOtherTabs: (keepId: string) => void;
  closeTabsToRight: (fromId: string) => void;
  reopenLastClosedTab: () => void;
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
  closedTabsHistory: [],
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
  pendingDeepLink: null,
  setPendingDeepLink: (target) => set({ pendingDeepLink: target }),
  pendingOutstandingContinue: null,
  setPendingOutstandingContinue: (ctx) => set({ pendingOutstandingContinue: ctx }),
  pendingAssetCardId: null,
  setPendingAssetCardId: (assetId) => set({ pendingAssetCardId: assetId }),
  pendingAssetFilter: null,
  setPendingAssetFilter: (filter) => set({ pendingAssetFilter: filter }),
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
      closedTabsHistory: [],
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
          closedTabsHistory: [],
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
      closedTabsHistory: [],
      activeTabId: DEFAULT_PINNED_TAB.id,
      tabSections: {},
      toastWarning: null,
      pendingDeepLink: null,
      pendingAssetCardId: null,
      pendingAssetFilter: null,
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
    const isInitialPinned = isDashboardPermanentTab({ id, moduleKey }) ? true : Boolean(pinned);
    const newTab: WorkspaceTab = {
      id,
      moduleKey,
      title,
      tooltipTitle,
      pmChecklistMeta,
      pinned: isInitialPinned,
      isPinned: isInitialPinned,
      refreshKey: 0,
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

    const nextTabs = orderTabsWithPinnedLeft([...tabs, newTab]);
    const nextHistory = get().closedTabsHistory.filter((entry) => entry.tab.id !== id);
    savePersistedWorkspace(currentUser?.id, nextTabs, newTab.id, get().tabSections);
    set({
      tabs: nextTabs,
      closedTabsHistory: nextHistory,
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

  syncMachineTabsMetadata: (asset) => {
    const targetId = String(asset.id || '').trim().toLowerCase();
    const cleanName = String(asset.asset_name || '').trim();
    if (!targetId || !cleanName) return;

    set((state) => {
      let changed = false;
      const updateTab = (t: WorkspaceTab): WorkspaceTab => {
        if (t.moduleKey !== 'pm_checklist' || !t.pmChecklistMeta) return t;
        const metaId = String(t.pmChecklistMeta.machineId || '').trim().toLowerCase();
        if (metaId !== targetId) return t;

        const nextTitle = `PM ${cleanName}`;
        const nextCode = asset.asset_code?.trim() || t.pmChecklistMeta.assetCode;
        const nextLokasi = asset.lokasi?.trim() || t.pmChecklistMeta.lokasi;
        const extraParts = [
          nextCode && nextCode !== cleanName ? nextCode : '',
          t.pmChecklistMeta.frekuensi || '',
          t.pmChecklistMeta.targetDate || '',
        ].filter(Boolean);
        const nextTooltip =
          extraParts.length > 0 ? `${nextTitle} - ${extraParts.join(' · ')}` : nextTitle;

        if (
          t.title === nextTitle &&
          t.tooltipTitle === nextTooltip &&
          t.pmChecklistMeta.machineName === cleanName &&
          t.pmChecklistMeta.assetCode === nextCode &&
          t.pmChecklistMeta.lokasi === nextLokasi
        ) {
          return t;
        }

        changed = true;
        return {
          ...t,
          title: nextTitle,
          tooltipTitle: nextTooltip,
          pmChecklistMeta: {
            ...t.pmChecklistMeta,
            machineName: cleanName,
            assetCode: nextCode,
            lokasi: nextLokasi,
          },
          subTabs: t.subTabs.map((st, idx) => (idx === 0 ? { ...st, title: nextTitle } : st)),
        };
      };

      const nextTabs = state.tabs.map(updateTab);
      const nextHistory = state.closedTabsHistory.map((entry) => ({
        ...entry,
        tab: updateTab(entry.tab),
      }));

      if (!changed) return state;

      savePersistedWorkspace(state.currentUser?.id, nextTabs, state.activeTabId, state.tabSections);
      return { tabs: nextTabs, closedTabsHistory: nextHistory };
    });
  },

  setActiveTab: (id) =>
    set((state) => {
      if (!state.tabs.some((t) => t.id === id)) return state;
      savePersistedWorkspace(state.currentUser?.id, state.tabs, id, state.tabSections);
      return { activeTabId: id };
    }),

  closeTab: (id) => {
    const { tabs, activeTabId, currentUser, tabSections, closedTabsHistory } = get();
    const target = tabs.find((t) => t.id === id);
    if (!target || isTabPinnedEffective(target)) return;

    const idx = tabs.findIndex((t) => t.id === id);
    const nextTabs = tabs.filter((t) => t.id !== id);

    let nextActive = activeTabId;
    if (activeTabId === id) {
      const fallback = nextTabs[idx - 1] || nextTabs[0] || DEFAULT_PINNED_TAB;
      nextActive = fallback.id;
    }

    const closedEntry: ClosedTabHistoryEntry = {
      tab: {
        ...target,
        pinned: false,
        isPinned: false,
        refreshKey: 0,
        isDirty: false,
        subTabs: (target.subTabs || []).map((st) => ({ ...st, isDirty: false })),
      },
      section: tabSections[id],
      closedAt: Date.now(),
    };
    const nextHistory = [
      closedEntry,
      ...closedTabsHistory.filter((e) => e.tab.id !== id),
    ].slice(0, MAX_CLOSED_TABS_HISTORY);

    const nextSections = { ...tabSections };
    delete nextSections[id];
    savePersistedWorkspace(currentUser?.id, nextTabs, nextActive, nextSections);
    set({
      tabs: nextTabs,
      closedTabsHistory: nextHistory,
      activeTabId: nextActive,
      tabSections: nextSections,
    });
  },

  togglePinTab: (id) => {
    const { tabs, activeTabId, currentUser, tabSections } = get();
    const target = tabs.find((t) => t.id === id);
    if (!target || isDashboardPermanentTab(target)) return;

    const nextPinned = !isTabPinnedEffective(target);
    const toggled = tabs.map((t) =>
      t.id === id ? { ...t, pinned: nextPinned, isPinned: nextPinned } : t
    );
    const ordered = orderTabsWithPinnedLeft(toggled);
    savePersistedWorkspace(currentUser?.id, ordered, activeTabId, tabSections);
    set({ tabs: ordered });
  },

  reloadTab: (id) =>
    set((state) => {
      const target = state.tabs.find((t) => t.id === id);
      if (!target) return state;
      return {
        tabs: state.tabs.map((t) =>
          t.id === id
            ? {
                ...t,
                refreshKey: (t.refreshKey ?? 0) + 1,
                isDirty: false,
                subTabs: (t.subTabs || []).map((st) => ({ ...st, isDirty: false })),
              }
            : t
        ),
      };
    }),

  closeOtherTabs: (keepId) => {
    const { tabs, activeTabId, currentUser, tabSections, closedTabsHistory } = get();
    const toClose = tabs.filter((t) => t.id !== keepId && !isTabPinnedEffective(t));
    if (toClose.length === 0) return;

    const closeIdSet = new Set(toClose.map((t) => t.id));
    const nextTabs = tabs.filter((t) => !closeIdSet.has(t.id));
    const now = Date.now();
    const addedEntries: ClosedTabHistoryEntry[] = toClose.reverse().map((t, i) => ({
      tab: {
        ...t,
        pinned: false,
        isPinned: false,
        refreshKey: 0,
        isDirty: false,
        subTabs: (t.subTabs || []).map((st) => ({ ...st, isDirty: false })),
      },
      section: tabSections[t.id],
      closedAt: now + i,
    }));
    const nextHistory = [
      ...addedEntries,
      ...closedTabsHistory.filter((e) => !closeIdSet.has(e.tab.id)),
    ].slice(0, MAX_CLOSED_TABS_HISTORY);

    const nextSections = { ...tabSections };
    closeIdSet.forEach((cid) => {
      delete nextSections[cid];
    });

    const nextActive = nextTabs.some((t) => t.id === activeTabId)
      ? activeTabId
      : nextTabs.some((t) => t.id === keepId)
      ? keepId
      : nextTabs[0]?.id || DEFAULT_PINNED_TAB.id;

    savePersistedWorkspace(currentUser?.id, nextTabs, nextActive, nextSections);
    set({
      tabs: nextTabs,
      closedTabsHistory: nextHistory,
      activeTabId: nextActive,
      tabSections: nextSections,
    });
  },

  closeTabsToRight: (fromId) => {
    const { tabs, activeTabId, currentUser, tabSections, closedTabsHistory } = get();
    const fromIdx = tabs.findIndex((t) => t.id === fromId);
    if (fromIdx < 0) return;

    const toClose = tabs.slice(fromIdx + 1).filter((t) => !isTabPinnedEffective(t));
    if (toClose.length === 0) return;

    const closeIdSet = new Set(toClose.map((t) => t.id));
    const nextTabs = tabs.filter((t) => !closeIdSet.has(t.id));
    const now = Date.now();
    const addedEntries: ClosedTabHistoryEntry[] = toClose.reverse().map((t, i) => ({
      tab: {
        ...t,
        pinned: false,
        isPinned: false,
        refreshKey: 0,
        isDirty: false,
        subTabs: (t.subTabs || []).map((st) => ({ ...st, isDirty: false })),
      },
      section: tabSections[t.id],
      closedAt: now + i,
    }));
    const nextHistory = [
      ...addedEntries,
      ...closedTabsHistory.filter((e) => !closeIdSet.has(e.tab.id)),
    ].slice(0, MAX_CLOSED_TABS_HISTORY);

    const nextSections = { ...tabSections };
    closeIdSet.forEach((cid) => {
      delete nextSections[cid];
    });

    const nextActive = nextTabs.some((t) => t.id === activeTabId)
      ? activeTabId
      : fromId;

    savePersistedWorkspace(currentUser?.id, nextTabs, nextActive, nextSections);
    set({
      tabs: nextTabs,
      closedTabsHistory: nextHistory,
      activeTabId: nextActive,
      tabSections: nextSections,
    });
  },

  reopenLastClosedTab: () => {
    const {
      tabs,
      MAX_TABS,
      closedTabsHistory,
      currentUser,
      effectiveRoleAccess,
      effectiveUserAccess,
      tabSections,
    } = get();
    if (closedTabsHistory.length === 0) return;

    const openIds = new Set(tabs.map((t) => t.id));
    let targetIdx = -1;
    for (let i = 0; i < closedTabsHistory.length; i += 1) {
      const cand = closedTabsHistory[i];
      if (openIds.has(cand.tab.id)) continue;
      const canView = resolveEffectiveCrud({
        role: currentUser?.role,
        roleAccess: effectiveRoleAccess,
        userAccess: currentUser?.menu_access ?? effectiveUserAccess,
        moduleKey: cand.tab.moduleKey,
      }).view;
      if (canView) {
        targetIdx = i;
        break;
      }
    }

    if (targetIdx < 0) {
      set({ closedTabsHistory: [] });
      return;
    }

    if (tabs.length >= MAX_TABS) {
      set({
        toastWarning: `Maksimal ${MAX_TABS} tab terbuka bersamaan. Tutup tab yang tidak terpakai sebelum membuka kembali tab.`,
      });
      return;
    }

    const chosen = closedTabsHistory[targetIdx];
    const restoredTab: WorkspaceTab = {
      ...chosen.tab,
      pinned: false,
      isPinned: false,
      refreshKey: 0,
      isDirty: false,
    };
    const nextTabs = orderTabsWithPinnedLeft([...tabs, restoredTab]);
    const nextHistory = closedTabsHistory.filter((_, idx) => idx !== targetIdx);
    const nextSections = chosen.section
      ? { ...tabSections, [restoredTab.id]: chosen.section }
      : tabSections;

    savePersistedWorkspace(currentUser?.id, nextTabs, restoredTab.id, nextSections);
    set({
      tabs: nextTabs,
      closedTabsHistory: nextHistory,
      activeTabId: restoredTab.id,
      tabSections: nextSections,
      toastWarning: null,
    });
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
