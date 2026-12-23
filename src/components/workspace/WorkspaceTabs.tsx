import React, { useState, useLayoutEffect, useRef, Suspense, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useTabStore, WorkspaceTab } from '../../stores/useTabStore';
import { useGranularRbac } from '../../hooks/useGranularRbac';
import { LAZY_MODULES } from '../../lib/modulePreloader';
import { TabScrollContainer } from '../layout/TabScrollContainer';
import { TabErrorBoundary } from '../layout/TabErrorBoundary';
import { ModuleSkeleton } from '../ui/SkeletonShimmer';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';

const TabLoadingFallback: React.FC = () => <ModuleSkeleton />;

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
      className="fixed z-[90] pointer-events-none select-none bg-[#0f172a] dark:bg-[#1e293b] text-[#f8fafc] text-xs font-medium px-2.5 py-1 rounded-md shadow-lg border border-slate-700 whitespace-nowrap"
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

    return (
      <TabScrollContainer tabId={tab.id} isActive={isActive} disableScroll={isFullViewportCanvas}>
        <TabErrorBoundary key={tab.id} tabId={tab.id} tabTitle={tab.title}>
          <Suspense fallback={<TabLoadingFallback />}>{renderModule()}</Suspense>
        </TabErrorBoundary>
      </TabScrollContainer>
    );
  }
);

WorkspaceTabPane.displayName = 'WorkspaceTabPane';

export const WorkspaceTabs: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const tabs = useTabStore((s) => s.tabs);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const setActiveTab = useTabStore((s) => s.setActiveTab);
  const closeTab = useTabStore((s) => s.closeTab);
  const toastWarning = useTabStore((s) => s.toastWarning);
  const clearToast = useTabStore((s) => s.clearToast);

  const { canViewModule } = useGranularRbac();
  const [pendingCloseTab, setPendingCloseTab] = useState<WorkspaceTab | null>(null);
  const [hoveredTabTooltip, setHoveredTabTooltip] = useState<{
    tabId: string;
    text: string;
    centerX: number;
    top: number;
  } | null>(null);

  const handleRequestCloseTab = useCallback(
    (e: React.MouseEvent, tab: WorkspaceTab) => {
      e.stopPropagation();
      setHoveredTabTooltip(null);
      if (tab.pinned) return;

      if (tab.isDirty) {
        setPendingCloseTab(tab);
        return;
      }

      closeTab(tab.id);
    },
    [closeTab]
  );

  const confirmForceClose = useCallback(() => {
    if (pendingCloseTab) {
      closeTab(pendingCloseTab.id);
      setPendingCloseTab(null);
    }
  }, [pendingCloseTab, closeTab]);

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-[#f8fafc] dark:bg-[#0f172a]">
      {/* Zona 2 — Top Tab Bar (0ms Instant Switch, Dual-Theme) */}
      <div
        onScroll={() => setHoveredTabTooltip(null)}
        className="bg-slate-100/90 dark:bg-[#0b1220] border-b border-slate-200 dark:border-slate-800 px-2.5 py-1 flex items-center gap-1 overflow-x-auto select-none shrink-0"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const fullTooltipText = tab.tooltipTitle || tab.title;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              onMouseEnter={(e) => {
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

              {tab.pinned && (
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

              {!tab.pinned && (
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
      {hoveredTabTooltip && tabs.some((t) => t.id === hoveredTabTooltip.tabId) && (
        <CustomTabTooltip
          text={hoveredTabTooltip.text}
          anchorCenterX={hoveredTabTooltip.centerX}
          anchorTop={hoveredTabTooltip.top}
        />
      )}

      {/* Toast Peringatan */}
      {toastWarning && (
        <div className="bg-amber-50 dark:bg-amber-500/15 border-b border-amber-300 dark:border-amber-500/35 px-4 py-2 flex items-center justify-between text-xs text-amber-900 dark:text-amber-200">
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
      <div className="flex-1 relative overflow-hidden bg-[#f8fafc] dark:bg-[#0f172a]">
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
      {pendingCloseTab &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Konfirmasi tutup tab"
            className="fixed inset-0 bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 z-[110]"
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
                    Tab{' '}
                    <strong className="text-[#0f172a] dark:text-amber-300">
                      {pendingCloseTab.title}
                    </strong>{' '}
                    memiliki perubahan yang belum disimpan. Tutup tab ini?
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <TactileButton
                  variant="secondary"
                  onClick={() => setPendingCloseTab(null)}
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
};
