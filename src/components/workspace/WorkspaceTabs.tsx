import React, {
  useState,
  useLayoutEffect,
  useEffect,
  useRef,
  Suspense,
  useCallback,
  useTransition,
} from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  isDashboardPermanentTab,
  isTabPinnedEffective,
  useTabStore,
  type WorkspaceTab,
} from '../../stores/useTabStore';
import { useGranularRbac } from '../../hooks/useGranularRbac';
import { LAZY_MODULES } from '../../lib/modulePreloader';
import { triggerSilentTabRevalidate } from '../../lib/tabQueryKeys';
import { TabScrollContainer } from '../layout/TabScrollContainer';
import { TabErrorBoundary } from '../layout/TabErrorBoundary';
import { DelayedModuleSuspenseFallback } from '../ui/SkeletonShimmer';
import { FlaticonIcon, type FlaticonName } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';

interface CustomTabTooltipProps {
  text: string;
  anchorCenterX: number;
  anchorTop: number;
}

const CustomTabTooltip: React.FC<CustomTabTooltipProps> = ({
  text,
  anchorCenterX,
  anchorTop,
}) => {
  const tipRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; arrowLeft: number }>({
    left: anchorCenterX,
    arrowLeft: 0,
  });

  useLayoutEffect(() => {
    const el = tipRef.current;
    if (!el || typeof window === 'undefined') return;
    const width = el.offsetWidth;
    const margin = 10;
    const idealLeft = anchorCenterX - width / 2;
    const clampedLeft = Math.max(margin, Math.min(idealLeft, window.innerWidth - width - margin));
    const arrowOffset = Math.max(12, Math.min(anchorCenterX - clampedLeft, width - 12));
    setPos({ left: clampedLeft, arrowLeft: arrowOffset });
  }, [text, anchorCenterX]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={tipRef}
      role="tooltip"
      style={{
        left: `${pos.left}px`,
        top: `${anchorTop}px`,
        transform: 'translateY(-100%)',
      }}
      className="print:hidden fixed z-[90] pointer-events-none select-none bg-[#0f172a] dark:bg-[#1e293b] text-[#f8fafc] text-xs font-medium px-2.5 py-1 rounded-md shadow-lg border border-slate-700 whitespace-nowrap"
    >
      <span>{text}</span>
      <span
        aria-hidden="true"
        style={{ left: `${pos.arrowLeft || 16}px` }}
        className="absolute -bottom-1 -translate-x-1/2 w-2 h-2 rotate-45 bg-[#0f172a] dark:bg-[#1e293b] border-r border-b border-slate-700"
      />
    </div>,
    document.body
  );
};

const PlaceholderModule: React.FC<{ title: string; subtitle: string; badge?: string }> = ({
  title,
  subtitle,
  badge,
}) => (
  <div className="p-6 max-w-4xl mx-auto">
    <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/70 p-5 shadow-[var(--shadow-luxury-card)] space-y-1.5">
      {badge && (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
          <FlaticonIcon name="layers" variant="rr" size="xs" />
          {badge}
        </span>
      )}
      <h2 className="text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">{title}</h2>
      <p className="text-xs text-[#475569] dark:text-slate-400 leading-relaxed">{subtitle}</p>
    </div>
  </div>
);

interface WorkspaceTabPaneProps {
  tab: WorkspaceTab;
  isActive: boolean;
  canView: boolean;
  userRole?: string;
}

const WorkspaceTabPane: React.FC<WorkspaceTabPaneProps> = React.memo(
  ({ tab, isActive, canView, userRole }) => {
    const isFullViewportCanvas =
      tab.moduleKey === 'lbi_layout' ||
      tab.moduleKey === 'lbi_monitoring' ||
      tab.moduleKey === 'lbi_cad';

    const renderModule = () => {
      if (!canView) {
        return (
          <PlaceholderModule
            title="Akses Ditolak"
            badge="RBAC"
            subtitle={`Akun (${userRole || 'unknown'}) tidak memiliki izin Lihat untuk modul "${tab.title}".`}
          />
        );
      }

      switch (tab.moduleKey) {
        case 'dashboard':
          return <LAZY_MODULES.DashboardModule />;
        case 'gdk_sparepart':
          return <LAZY_MODULES.MasterSparepartModule parentTab={tab} />;
        case 'gdk_summary':
          return <LAZY_MODULES.GudangkuSummaryModule parentTab={tab} />;
        case 'gdk_purchasing':
          return <LAZY_MODULES.GudangkuPurchasingModule parentTab={tab} />;
        case 'gdk_request':
          return <LAZY_MODULES.GudangkuRequestCalendarModule parentTab={tab} />;
        case 'gdk_new_item_pr':
          return <LAZY_MODULES.NewItemPurchaseRequestModule parentTab={tab} />;
        case 'gdk_stock':
          return <LAZY_MODULES.GudangkuInventoryModule parentTab={tab} initialSection="stock" />;
        case 'gdk_opname':
          return <LAZY_MODULES.GudangkuInventoryModule parentTab={tab} initialSection="opname" />;
        case 'act_logbook':
          return <LAZY_MODULES.ActivityLogbookModule parentTab={tab} />;
        case 'wo_list':
        case 'wo_new':
          return <LAZY_MODULES.WorkOrderModule parentTab={tab} />;
        case 'pm_schedule':
          return <LAZY_MODULES.PreventivePmModule parentTab={tab} />;
        case 'pm_checklist':
          return <LAZY_MODULES.PmChecklistTabView parentTab={tab} />;
        case 'outstanding_activity':
          return <LAZY_MODULES.ActivityLogbookModule parentTab={tab} initialSection="outstanding" />;
        case 'outstanding_wo':
          return <LAZY_MODULES.WorkOrderModule parentTab={tab} initialSection="outstanding" />;
        case 'tool_loans':
          return <LAZY_MODULES.ToolLoanModule parentTab={tab} />;
        case 'master_areas':
          return <LAZY_MODULES.MasterAreaModule />;
        case 'master_rooms':
          return <LAZY_MODULES.MasterRoomModule />;
        case 'suhu_input':
          return <LAZY_MODULES.MonitoringSuhuModule parentTab={tab} />;
        case 'suhu_history':
          return <LAZY_MODULES.MonitoringSuhuModule parentTab={tab} initialSection="history" />;
        case 'suhu_limits':
          return <LAZY_MODULES.MonitoringSuhuModule parentTab={tab} initialSection="limits" />;
        case 'suhu_shift':
          return <LAZY_MODULES.MasterTeknisiHubModule parentTab={tab} initialSection="shift" />;
        case 'master_asset':
          return <LAZY_MODULES.MasterAssetToolHubModule parentTab={tab} />;
        case 'master_initials':
          return <LAZY_MODULES.MasterInitialModule />;
        case 'master_signatures':
          return <LAZY_MODULES.MasterSignatureModule />;
        case 'master_tech':
          return <LAZY_MODULES.MasterTeknisiHubModule parentTab={tab} />;
        case 'master_uom':
          return <LAZY_MODULES.MasterUomModule parentTab={tab} />;
        case 'master_vendor':
          return <LAZY_MODULES.MasterVendorModule parentTab={tab} />;
        case 'master_tool':
          return <LAZY_MODULES.MasterToolModule parentTab={tab} />;
        case 'gdk_setting':
          return <LAZY_MODULES.MasterSettingsHubModule parentTab={tab} />;
        case 'gdk_merge':
          return <LAZY_MODULES.GabungExcelModule parentTab={tab} />;
        case 'lbi_monitoring':
          return <LAZY_MODULES.MonitoringLampuModule parentTab={tab} />;
        case 'lbi_layout':
          return <LAZY_MODULES.LayoutLbiModule parentTab={tab} initialMode="view" />;
        case 'lbi_cad':
          return <LAZY_MODULES.LayoutWebCadModule parentTab={tab} />;
        case 'notif_center':
          return <LAZY_MODULES.NotificationCenterModule />;
        case 'notif_setting':
          return <LAZY_MODULES.NotificationSettingsModule />;
        case 'sys_devices':
          return <LAZY_MODULES.SystemAndAccountSettings initialSection="devices" parentTab={tab} />;
        case 'sys_users':
          return <LAZY_MODULES.SystemAndAccountSettings initialSection="accounts" parentTab={tab} />;
        case 'sys_shift_rules':
          return <LAZY_MODULES.MasterTeknisiHubModule parentTab={tab} initialSection="shift" />;
        case 'sys_security':
          return <LAZY_MODULES.SystemAndAccountSettings initialSection="security" parentTab={tab} />;
        case 'sys_logs_utils':
          return (
            <LAZY_MODULES.SystemAndAccountSettings initialSection="logs_utils" parentTab={tab} />
          );
        case 'sys_settings':
          return <LAZY_MODULES.SystemSettingsModule />;
        case 'sys_audit':
          return <LAZY_MODULES.AuditLogModule />;
        case 'sys_backup':
          return <LAZY_MODULES.BackupRestoreModule />;
        case 'sys_logs':
          return <LAZY_MODULES.LogBackupGridModule />;
        case 'sys_health':
          return <LAZY_MODULES.DataHealthModule />;
        default:
          return (
            <PlaceholderModule
              title={tab.title}
              subtitle={`Modul "${tab.title}" tidak ditemukan.`}
            />
          );
      }
    };

    const instanceKey = `${tab.id}::${tab.refreshKey ?? 0}`;

    return (
      <TabScrollContainer
        key={instanceKey}
        tabId={tab.id}
        isActive={isActive}
        disableScroll={isFullViewportCanvas}
      >
        <TabErrorBoundary key={instanceKey} tabId={tab.id} tabTitle={tab.title}>
          <Suspense fallback={<DelayedModuleSuspenseFallback moduleKey={tab.moduleKey} />}>
            {renderModule()}
          </Suspense>
        </TabErrorBoundary>
      </TabScrollContainer>
    );
  },
  (prev, next) => {
    // Freeze hidden tabs: saat tab tetap hidden dan identitas/refreshKey tidak berubah,
    // blokir seluruh propagasi re-render dari parent (WorkspaceTabs) ke subtree tab hidden.
    if (!prev.isActive && !next.isActive) {
      return (
        prev.tab.id === next.tab.id &&
        prev.tab.moduleKey === next.tab.moduleKey &&
        (prev.tab.refreshKey ?? 0) === (next.tab.refreshKey ?? 0)
      );
    }
    return (
      prev.isActive === next.isActive &&
      prev.canView === next.canView &&
      prev.userRole === next.userRole &&
      prev.tab.id === next.tab.id &&
      prev.tab.moduleKey === next.tab.moduleKey &&
      prev.tab.title === next.tab.title &&
      prev.tab.isDirty === next.tab.isDirty &&
      (prev.tab.refreshKey ?? 0) === (next.tab.refreshKey ?? 0) &&
      prev.tab.pmChecklistMeta === next.tab.pmChecklistMeta
    );
  }
);

WorkspaceTabPane.displayName = 'WorkspaceTabPane';

type PendingCloseAction =
  | { kind: 'single'; tab: WorkspaceTab }
  | { kind: 'others'; keepTab: WorkspaceTab; dirtyCount: number }
  | { kind: 'right'; fromTab: WorkspaceTab; dirtyCount: number };

interface TabContextMenuState {
  tabId: string;
  x: number;
  y: number;
}

export const WorkspaceTabs: React.FC = React.memo(() => {
  const queryClient = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const tabs = useTabStore((s) => s.tabs);
  const closedTabsHistory = useTabStore((s) => s.closedTabsHistory);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const setActiveTab = useTabStore((s) => s.setActiveTab);
  const closeTab = useTabStore((s) => s.closeTab);
  const togglePinTab = useTabStore((s) => s.togglePinTab);
  const reloadTab = useTabStore((s) => s.reloadTab);
  const closeOtherTabs = useTabStore((s) => s.closeOtherTabs);
  const closeTabsToRight = useTabStore((s) => s.closeTabsToRight);
  const reopenLastClosedTab = useTabStore((s) => s.reopenLastClosedTab);
  const toastWarning = useTabStore((s) => s.toastWarning);
  const clearToast = useTabStore((s) => s.clearToast);

  const [isTabTransitionPending, startTabTransition] = useTransition();
  const [pendingTabId, setPendingTabId] = useState<string | null>(null);
  const visualActiveTabId = isTabTransitionPending && pendingTabId ? pendingTabId : activeTabId;

  const handleSelectTab = useCallback(
    (tabId: string) => {
      if (tabId === activeTabId) return;
      setPendingTabId(tabId);
      startTabTransition(() => {
        setActiveTab(tabId);
      });
    },
    [activeTabId, setActiveTab]
  );

  // Silent Background Revalidate (Stale-While-Revalidate) saat berpindah kembali ke tab Keep-Alive:
  // Hanya melakukan refetch diam-diam bila query tab terkait sudah stale (> staleTime).
  const prevActiveTabIdRef = useRef<string>(activeTabId);
  const visitedTabIdsRef = useRef<Set<string>>(new Set([activeTabId]));
  useEffect(() => {
    const prevId = prevActiveTabIdRef.current;
    prevActiveTabIdRef.current = activeTabId;
    if (prevId === activeTabId) return;

    const alreadyVisited = visitedTabIdsRef.current.has(activeTabId);
    visitedTabIdsRef.current.add(activeTabId);

    // Bersihkan ID tab yang sudah ditutup dari visited set
    const openIdSet = new Set(tabs.map((t) => t.id));
    visitedTabIdsRef.current.forEach((id) => {
      if (!openIdSet.has(id)) visitedTabIdsRef.current.delete(id);
    });

    if (!alreadyVisited) return;
    const activeTab = tabs.find((t) => t.id === activeTabId);
    if (activeTab) {
      triggerSilentTabRevalidate(queryClient, activeTab.moduleKey);
    }
  }, [activeTabId, tabs, queryClient]);

  const { canViewModule } = useGranularRbac();
  const [pendingCloseAction, setPendingCloseAction] = useState<PendingCloseAction | null>(null);
  const [contextMenu, setContextMenu] = useState<TabContextMenuState | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const [hoveredTabTooltip, setHoveredTabTooltip] = useState<{
    tabId: string;
    text: string;
    centerX: number;
    top: number;
  } | null>(null);

  // Global Keyboard Shortcut: Ctrl + Shift + T (Windows/Linux) & Cmd + Shift + T (Mac)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 't') {
        if (useTabStore.getState().closedTabsHistory.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          useTabStore.getState().reopenLastClosedTab();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  // Close context menu on outside click, Escape, or window resize/scroll
  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (contextMenuRef.current && contextMenuRef.current.contains(e.target as Node)) return;
      setContextMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    const onDismiss = () => setContextMenu(null);

    document.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onDismiss);
    return () => {
      document.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onDismiss);
    };
  }, [contextMenu]);

  const handleRequestCloseTab = useCallback(
    (e: React.MouseEvent, tab: WorkspaceTab) => {
      e.stopPropagation();
      setHoveredTabTooltip(null);
      setContextMenu(null);
      if (isTabPinnedEffective(tab)) return;

      if (tab.isDirty) {
        setPendingCloseAction({ kind: 'single', tab });
        return;
      }

      closeTab(tab.id);
    },
    [closeTab]
  );

  const handleContextCloseOthers = useCallback(
    (tab: WorkspaceTab) => {
      setContextMenu(null);
      const targets = tabs.filter((t) => t.id !== tab.id && !isTabPinnedEffective(t));
      if (targets.length === 0) return;
      const dirtyCount = targets.filter((t) => t.isDirty).length;
      if (dirtyCount > 0) {
        setPendingCloseAction({ kind: 'others', keepTab: tab, dirtyCount });
        return;
      }
      closeOtherTabs(tab.id);
    },
    [tabs, closeOtherTabs]
  );

  const handleContextCloseRight = useCallback(
    (tab: WorkspaceTab) => {
      setContextMenu(null);
      const idx = tabs.findIndex((t) => t.id === tab.id);
      if (idx < 0) return;
      const targets = tabs.slice(idx + 1).filter((t) => !isTabPinnedEffective(t));
      if (targets.length === 0) return;
      const dirtyCount = targets.filter((t) => t.isDirty).length;
      if (dirtyCount > 0) {
        setPendingCloseAction({ kind: 'right', fromTab: tab, dirtyCount });
        return;
      }
      closeTabsToRight(tab.id);
    },
    [tabs, closeTabsToRight]
  );

  const confirmForceClose = useCallback(() => {
    if (!pendingCloseAction) return;
    if (pendingCloseAction.kind === 'single') {
      closeTab(pendingCloseAction.tab.id);
    } else if (pendingCloseAction.kind === 'others') {
      closeOtherTabs(pendingCloseAction.keepTab.id);
    } else if (pendingCloseAction.kind === 'right') {
      closeTabsToRight(pendingCloseAction.fromTab.id);
    }
    setPendingCloseAction(null);
  }, [pendingCloseAction, closeTab, closeOtherTabs, closeTabsToRight]);

  const contextTargetTab = contextMenu
    ? tabs.find((t) => t.id === contextMenu.tabId) || null
    : null;
  const contextTargetIdx = contextTargetTab
    ? tabs.findIndex((t) => t.id === contextTargetTab.id)
    : -1;
  const closeableOthersCount = contextTargetTab
    ? tabs.filter((t) => t.id !== contextTargetTab.id && !isTabPinnedEffective(t)).length
    : 0;
  const closeableRightCount =
    contextTargetTab && contextTargetIdx >= 0
      ? tabs.slice(contextTargetIdx + 1).filter((t) => !isTabPinnedEffective(t)).length
      : 0;

  return (
    <div
      data-workspace-main="true"
      className="flex-1 flex flex-col min-w-0 bg-[var(--theme-canvas)]"
    >
      {/* Zona 2 — Top Tab Bar (0ms Instant Switch, Glassmorphism, Dual-Theme, Hidden in Print) */}
      <div
        data-app-tabbar="true"
        onScroll={() => {
          setHoveredTabTooltip(null);
          setContextMenu(null);
        }}
        className="print:hidden no-print bg-slate-100/80 dark:bg-[#0b1220]/85 backdrop-blur-md border-b border-slate-200/90 dark:border-slate-800/90 px-2.5 py-1 flex items-center gap-1 overflow-x-auto select-none shrink-0 z-20 transition-shadow duration-150"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === visualActiveTabId;
          const isPinned = isTabPinnedEffective(tab);
          const fullTooltipText = tab.tooltipTitle || tab.title;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              onClick={() => handleSelectTab(tab.id)}
              onAuxClick={(e) => {
                // Middle-click (mouse button 1) closes unpinned tabs like a real browser
                if (e.button === 1 && !isPinned) {
                  handleRequestCloseTab(e, tab);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setHoveredTabTooltip(null);
                const menuW = 248;
                const menuH = 210;
                const clampedX =
                  typeof window !== 'undefined'
                    ? Math.max(8, Math.min(e.clientX, window.innerWidth - menuW - 8))
                    : e.clientX;
                const clampedY =
                  typeof window !== 'undefined'
                    ? Math.max(8, Math.min(e.clientY, window.innerHeight - menuH - 8))
                    : e.clientY;
                setContextMenu({
                  tabId: tab.id,
                  x: clampedX,
                  y: clampedY,
                });
              }}
              onMouseEnter={(e) => {
                if (contextMenu) return;
                const rect = e.currentTarget.getBoundingClientRect();
                setHoveredTabTooltip({
                  tabId: tab.id,
                  text: fullTooltipText,
                  centerX: rect.left + rect.width / 2,
                  top: rect.top - 6,
                });
              }}
              onMouseLeave={() => {
                setHoveredTabTooltip((prev) => (prev?.tabId === tab.id ? null : prev));
              }}
              className={`group relative flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer max-w-[180px] shrink-0 border ${
                isActive
                  ? 'bg-white dark:bg-[#1e293b] text-[#0f172a] dark:text-[#f8fafc] border-amber-400/70 dark:border-amber-500/45 shadow-2xs z-10'
                  : 'bg-transparent text-[#475569] dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/[0.05] hover:text-[#0f172a] dark:hover:text-[#f8fafc] border-transparent'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-amber-600 dark:bg-[#f59e0b] shrink-0"
                />
              )}

              {isPinned && (
                <FlaticonIcon
                  name="thumbtack"
                  variant="sr"
                  size="xs"
                  className={
                    isActive
                      ? 'text-amber-700 dark:text-[#f59e0b]'
                      : 'text-slate-400 dark:text-slate-500'
                  }
                />
              )}

              <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                {tab.title}
              </span>

              {tab.isDirty && (
                <span
                  aria-label="Perubahan belum disimpan"
                  className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
                />
              )}

              {!isPinned && (
                <button
                  type="button"
                  aria-label={`Tutup tab ${tab.title}`}
                  onClick={(e) => handleRequestCloseTab(e, tab)}
                  className={`ml-0.5 p-0.5 rounded-md cursor-pointer inline-flex items-center justify-center shrink-0 transition-colors ${
                    isActive
                      ? 'text-slate-500 dark:text-slate-400 hover:bg-red-100 dark:hover:bg-red-500/20 hover:text-red-700 dark:hover:text-red-300'
                      : 'text-slate-400 dark:text-slate-500 opacity-70 group-hover:opacity-100 hover:bg-slate-200 dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-[#f8fafc]'
                  }`}
                >
                  <FlaticonIcon name="cross-small" size="sm" />
                </button>
              )}
            </div>
          );
        })}

        <div className="ml-auto px-2 hidden sm:flex items-center gap-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
          <FlaticonIcon name="layers" size="sm" className="text-slate-400 dark:text-slate-500" />
          <span>{tabs.length}/10</span>
        </div>
      </div>

      {/* Hover Tooltip */}
      {hoveredTabTooltip &&
        !contextMenu &&
        tabs.some((t) => t.id === hoveredTabTooltip.tabId) && (
          <CustomTabTooltip
            text={hoveredTabTooltip.text}
            anchorCenterX={hoveredTabTooltip.centerX}
            anchorTop={hoveredTabTooltip.top}
          />
        )}

      {/* Floating Right-Click Context Menu via Portal (Light & Dark Mode) */}
      {contextMenu &&
        contextTargetTab &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={contextMenuRef}
            role="menu"
            aria-label={`Menu tab ${contextTargetTab.title}`}
            style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
            className="print:hidden fixed z-[120] w-62 rounded-xl bg-white dark:bg-[#182234] border border-slate-200 dark:border-slate-700 shadow-[var(--shadow-luxury-popover)] p-1.5 text-xs select-none"
          >
            <div className="px-2.5 py-1.5 mb-1 border-b border-slate-100 dark:border-slate-700/70 flex items-center justify-between gap-2">
              <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                {contextTargetTab.title}
              </span>
              {isTabPinnedEffective(contextTargetTab) && (
                <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[10px] font-medium shrink-0">
                  Pinned
                </span>
              )}
            </div>

            {(() => {
              const isPermanentDash = isDashboardPermanentTab(contextTargetTab);
              const isPinned = isTabPinnedEffective(contextTargetTab);

              const items: Array<{
                key: string;
                label: string;
                icon: FlaticonName;
                shortcut?: string;
                disabled?: boolean;
                onClick: () => void;
                dividerAfter?: boolean;
              }> = [
                {
                  key: 'pin',
                  label: isPermanentDash
                    ? 'Dashboard Terkunci (Pinned)'
                    : isPinned
                    ? 'Unpin Tab'
                    : 'Pin Tab',
                  icon: 'thumbtack',
                  disabled: isPermanentDash,
                  onClick: () => {
                    setContextMenu(null);
                    togglePinTab(contextTargetTab.id);
                  },
                },
                {
                  key: 'reload',
                  label: 'Muat Ulang Tab Ini',
                  icon: 'refresh',
                  dividerAfter: true,
                  onClick: () => {
                    setContextMenu(null);
                    reloadTab(contextTargetTab.id);
                  },
                },
                {
                  key: 'close-others',
                  label: 'Tutup Tab Lain',
                  icon: 'cross-small',
                  disabled: closeableOthersCount === 0,
                  onClick: () => handleContextCloseOthers(contextTargetTab),
                },
                {
                  key: 'close-right',
                  label: 'Tutup Tab di Kanan',
                  icon: 'arrow-right',
                  disabled: closeableRightCount === 0,
                  dividerAfter: true,
                  onClick: () => handleContextCloseRight(contextTargetTab),
                },
                {
                  key: 'reopen-closed',
                  label: 'Buka Kembali Tab Terakhir Ditutup',
                  icon: 'undo',
                  shortcut: 'Ctrl+Shift+T',
                  disabled: closedTabsHistory.length === 0,
                  onClick: () => {
                    setContextMenu(null);
                    reopenLastClosedTab();
                  },
                },
              ];

              return items.map((item) => (
                <React.Fragment key={item.key}>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    onClick={item.onClick}
                    className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left transition-colors ${
                      item.disabled
                        ? 'opacity-40 cursor-not-allowed text-slate-400 dark:text-slate-500'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-amber-50 dark:hover:bg-[#1e293b] hover:text-[#0f172a] dark:hover:text-amber-200 cursor-pointer'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <FlaticonIcon
                        name={item.icon}
                        size="xs"
                        className={
                          item.disabled
                            ? 'text-slate-400 dark:text-slate-500'
                            : 'text-amber-700 dark:text-[#f59e0b]'
                        }
                      />
                      <span className="font-medium truncate">{item.label}</span>
                    </span>
                    {item.shortcut && (
                      <kbd className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 text-[9.5px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                        {item.shortcut}
                      </kbd>
                    )}
                  </button>
                  {item.dividerAfter && (
                    <div className="my-1 border-t border-slate-100 dark:border-slate-700/70" />
                  )}
                </React.Fragment>
              ));
            })()}
          </div>,
          document.body
        )}

      {/* Toast Peringatan */}
      {toastWarning && (
        <div className="print:hidden no-print bg-amber-50 dark:bg-amber-500/15 border-b border-amber-300 dark:border-amber-500/35 px-4 py-2 flex items-center justify-between text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-2 font-medium">
            <FlaticonIcon
              name="triangle-warning"
              variant="sr"
              size="md"
              className="text-amber-600 dark:text-amber-400"
            />
            <span>{toastWarning}</span>
          </div>
          <button
            type="button"
            onClick={clearToast}
            className="text-amber-800 dark:text-amber-300 hover:underline font-semibold cursor-pointer px-1.5 py-0.5 rounded"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Keep-Alive Render Container */}
      <div
        data-keepalive-host="true"
        className="flex-1 relative overflow-hidden bg-[var(--theme-canvas)]"
      >
        {tabs.map((tab) => (
          <WorkspaceTabPane
            key={tab.id}
            tab={tab}
            isActive={tab.id === activeTabId}
            canView={canViewModule(tab.moduleKey)}
            userRole={currentUser?.role}
          />
        ))}
      </div>

      {/* Dirty State Confirmation Modal (Portaled z-[110]) */}
      {pendingCloseAction &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Konfirmasi tutup tab"
            className="print:hidden fixed inset-0 bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 z-[110]"
          >
            <div className="bg-white dark:bg-[#182234] rounded-xl max-w-md w-full p-5 shadow-[var(--shadow-luxury-popover)] border border-slate-200 dark:border-slate-700 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg mieruka-pill-waspada flex items-center justify-center shrink-0">
                  <FlaticonIcon name="triangle-warning" variant="sr" size="md" />
                </div>
                <div>
                  <h3 className="font-semibold text-[#0f172a] dark:text-[#f8fafc] text-sm">
                    Perubahan belum disimpan
                  </h3>
                  <p className="text-xs text-[#475569] dark:text-slate-400 mt-1 leading-relaxed">
                    {pendingCloseAction.kind === 'single' ? (
                      <>
                        Tab{' '}
                        <strong className="text-[#0f172a] dark:text-amber-300">
                          {pendingCloseAction.tab.title}
                        </strong>{' '}
                        memiliki perubahan yang belum disimpan. Tutup tab ini?
                      </>
                    ) : (
                      <>
                        Terdapat{' '}
                        <strong className="text-[#0f172a] dark:text-amber-300">
                          {pendingCloseAction.dirtyCount} tab
                        </strong>{' '}
                        dengan perubahan yang belum disimpan. Tetap tutup tab tersebut?
                      </>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <TactileButton
                  variant="secondary"
                  onClick={() => setPendingCloseAction(null)}
                  className="px-3.5 py-1.5 text-xs"
                >
                  Batal
                </TactileButton>
                <TactileButton
                  variant="danger"
                  onClick={confirmForceClose}
                  className="px-3.5 py-1.5 text-xs"
                >
                  Tutup Tab
                </TactileButton>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});

WorkspaceTabs.displayName = 'WorkspaceTabs';
