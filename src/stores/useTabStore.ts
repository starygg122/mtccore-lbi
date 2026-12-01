import { create } from 'zustand';

export type UserRole = 'super_admin' | 'admin' | 'teknisi';

export interface CurrentUser {
  id: string;
  username: string;
  full_name: string;
  role: UserRole;
  department?: string;
}

export type ModuleKey =
  | 'dashboard'
  | 'wo_list'
  | 'wo_new'
  | 'pm_schedule'
  | 'pm_checklist'
  | 'gdk_stock'
  | 'gdk_sparepart'
  | 'gdk_request'
  | 'gdk_opname'
  | 'suhu_input'
  | 'suhu_history'
  | 'lbi_layout'
  | 'lbi_cad'
  | 'master_asset'
  | 'master_tech'
  | 'sys_users';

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
  pinned?: boolean;
  isDirty: boolean;
  subTabs: SubTabItem[];
  activeSubTabId: string;
}

const SESSION_KEY = 'cmms_lbi_active_user_v1';
const SAVED_ACCOUNTS_KEY = 'cmms_lbi_saved_accounts_v1';

function loadInitialUser(): CurrentUser | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as CurrentUser) : null;
  } catch {
    return null;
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
  tabs: WorkspaceTab[];
  activeTabId: string;
  toastWarning: string | null;

  loginSuccess: (user: CurrentUser, rememberDevice?: boolean) => void;
  logoutCurrent: () => void;
  switchAccount: (username: string) => void;
  removeSavedAccount: (username: string) => void;
  setAddAccountModalOpen: (open: boolean) => void;
  clearToast: () => void;

  openTab: (params: {
    id: string;
    moduleKey: ModuleKey;
    title: string;
    pinned?: boolean;
    defaultSubTabTitle?: string;
  }) => void;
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
  currentUser: loadInitialUser(),
  savedAccounts: loadSavedAccounts(),
  isAddAccountModalOpen: false,
  tabs: [DEFAULT_PINNED_TAB],
  activeTabId: DEFAULT_PINNED_TAB.id,
  toastWarning: null,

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
      tabs: [DEFAULT_PINNED_TAB],
      activeTabId: DEFAULT_PINNED_TAB.id,
      toastWarning: null,
    });
  },

  logoutCurrent: () => {
    localStorage.removeItem(SESSION_KEY);
    set({
      currentUser: null,
      tabs: [DEFAULT_PINNED_TAB],
      activeTabId: DEFAULT_PINNED_TAB.id,
    });
  },

  switchAccount: (username) => {
    const { savedAccounts } = get();
    const target = savedAccounts.find((a) => a.username === username);
    if (!target) return;
    localStorage.setItem(SESSION_KEY, JSON.stringify(target));
    set({
      currentUser: target,
      tabs: [DEFAULT_PINNED_TAB],
      activeTabId: DEFAULT_PINNED_TAB.id,
      toastWarning: null,
    });
  },

  removeSavedAccount: (username) => {
    const nextSaved = get().savedAccounts.filter((a) => a.username !== username);
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(nextSaved));
    set({ savedAccounts: nextSaved });
  },

  setAddAccountModalOpen: (open) => set({ isAddAccountModalOpen: open }),

  clearToast: () => set({ toastWarning: null }),

  openTab: ({ id, moduleKey, title, pinned = false, defaultSubTabTitle }) => {
    const { tabs, MAX_TABS } = get();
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
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, isDirty } : t)),
    })),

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
    set((state) => ({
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
    })),
}));