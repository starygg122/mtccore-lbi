import React, { useState, useLayoutEffect, useRef, Suspense, lazy } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useTabStore, WorkspaceTab } from '../../stores/useTabStore';
import { canAccessModule } from '../../lib/rbac';
import { TabScrollContainer } from '../layout/TabScrollContainer';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { ModuleSkeleton } from '../ui/SkeletonShimmer';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';

const DashboardModule = lazy(() =>
  import('../../modules/dashboard/DashboardModule').then((m) => ({ default: m.DashboardModule }))
);
const MasterSparepartModule = lazy(() =>
  import('../../modules/gudangku/MasterSparepartModule').then((m) => ({
    default: m.MasterSparepartModule,
  }))
);
const GudangkuSummaryModule = lazy(() =>
  import('../../modules/gudangku/GudangkuSummaryModule').then((m) => ({
    default: m.GudangkuSummaryModule,
  }))
);
const GudangkuPurchasingModule = lazy(() =>
  import('../../modules/gudangku/GudangkuPurchasingModule').then((m) => ({
    default: m.GudangkuPurchasingModule,
  }))
);
const GudangkuRequestCalendarModule = lazy(() =>
  import('../../modules/gudangku/GudangkuRequestCalendarModule').then((m) => ({
    default: m.GudangkuRequestCalendarModule,
  }))
);
const NewItemPurchaseRequestModule = lazy(() =>
  import('../../modules/gudangku/NewItemPurchaseRequestModule').then((m) => ({
    default: m.NewItemPurchaseRequestModule,
  }))
);
const GudangkuInventoryModule = lazy(() =>
  import('../../modules/gudangku/GudangkuInventoryModule').then((m) => ({
    default: m.GudangkuInventoryModule,
  }))
);
const WorkOrderModule = lazy(() =>
  import('../../modules/wo/WorkOrderModule').then((m) => ({ default: m.WorkOrderModule }))
);
const ActivityLogbookModule = lazy(() =>
  import('../../modules/maintenance/ActivityLogbookModule').then((m) => ({
    default: m.ActivityLogbookModule,
  }))
);
const PreventivePmModule = lazy(() =>
  import('../../modules/maintenance/PreventivePmModule').then((m) => ({
    default: m.PreventivePmModule,
  }))
);
const PmChecklistTabView = lazy(() =>
  import('../../modules/maintenance/PmChecklistTabView').then((m) => ({
    default: m.PmChecklistTabView,
  }))
);
const ToolLoanModule = lazy(() =>
  import('../../modules/tools/ToolLoanModule').then((m) => ({
    default: m.ToolLoanModule,
  }))
);
const OutstandingActivityView = lazy(() =>
  import('../../modules/maintenance/OutstandingActivityView').then((m) => ({
    default: m.OutstandingActivityView,
  }))
);
const OutstandingWoPlaceholder = lazy(() =>
  import('../../modules/maintenance/OutstandingActivityView').then((m) => ({
    default: m.OutstandingWoPlaceholder,
  }))
);
const MasterAreaModule = lazy(() =>
  import('../../modules/database/MasterAreaModule').then((m) => ({
    default: m.MasterAreaModule,
  }))
);
const MasterRoomModule = lazy(() =>
  import('../../modules/database/MasterRoomModule').then((m) => ({
    default: m.MasterRoomModule,
  }))
);
const MonitoringSuhuModule = lazy(() =>
  import('../../modules/suhu/MonitoringSuhuModule').then((m) => ({
    default: m.MonitoringSuhuModule,
  }))
);
const RiwayatSuhuModule = lazy(() =>
  import('../../modules/suhu/RiwayatSuhuModule').then((m) => ({ default: m.RiwayatSuhuModule }))
);
const MonitoringLampuModule = lazy(() =>
  import('../../modules/lbi/MonitoringLampuModule').then((m) => ({
    default: m.MonitoringLampuModule,
  }))
);
const LayoutLbiModule = lazy(() =>
  import('../../modules/lbi/LayoutLbiModule').then((m) => ({
    default: m.LayoutLbiModule,
  }))
);
const LayoutWebCadModule = lazy(() =>
  import('../../modules/lbi/LayoutWebCadModule').then((m) => ({
    default: m.LayoutWebCadModule,
  }))
);
const AturShiftModule = lazy(() =>
  import('../../modules/database/AturShiftModule').then((m) => ({
    default: m.AturShiftModule,
  }))
);
const MasterAssetToolHubModule = lazy(() =>
  import('../../modules/database/MasterAssetToolHubModule').then((m) => ({
    default: m.MasterAssetToolHubModule,
  }))
);
const MasterInitialModule = lazy(() =>
  import('../../modules/database/MasterInitialModule').then((m) => ({
    default: m.MasterInitialModule,
  }))
);
const MasterTeknisiHubModule = lazy(() =>
  import('../../modules/database/MasterTeknisiHubModule').then((m) => ({
    default: m.MasterTeknisiHubModule,
  }))
);
const MasterSettingsHubModule = lazy(() =>
  import('../../modules/database/MasterSettingsHubModule').then((m) => ({
    default: m.MasterSettingsHubModule,
  }))
);
const MasterUomModule = lazy(() =>
  import('../../modules/database/MasterUomModule').then((m) => ({
    default: m.MasterUomModule,
  }))
);
const MasterVendorModule = lazy(() =>
  import('../../modules/database/MasterVendorModule').then((m) => ({
    default: m.MasterVendorModule,
  }))
);
const MasterToolModule = lazy(() =>
  import('../../modules/database/MasterToolModule').then((m) => ({
    default: m.MasterToolModule,
  }))
);
const GabungExcelModule = lazy(() =>
  import('../../modules/database/GabungExcelModule').then((m) => ({
    default: m.GabungExcelModule,
  }))
);
const SystemAndAccountSettings = lazy(() =>
  import('../../pages/admin/SystemAndAccountSettings').then((m) => ({
    default: m.SystemAndAccountSettings,
  }))
);
const NotificationCenterModule = lazy(() =>
  import('../../modules/notifications/NotificationCenterModule').then((m) => ({
    default: m.NotificationCenterModule,
  }))
);
const NotificationSettingsModule = lazy(() =>
  import('../../modules/notifications/NotificationSettingsModule').then((m) => ({
    default: m.NotificationSettingsModule,
  }))
);
const SystemSettingsModule = lazy(() =>
  import('../../modules/system/SystemSettingsModule').then((m) => ({
    default: m.SystemSettingsModule,
  }))
);
const AuditLogModule = lazy(() =>
  import('../../modules/system/AuditLogModule').then((m) => ({
    default: m.AuditLogModule,
  }))
);
const BackupRestoreModule = lazy(() =>
  import('../../modules/system/BackupRestoreModule').then((m) => ({
    default: m.BackupRestoreModule,
  }))
);
const LogBackupGridModule = lazy(() =>
  import('../../modules/system/LogBackupGridModule').then((m) => ({
    default: m.LogBackupGridModule,
  }))
);
const DataHealthModule = lazy(() =>
  import('../../modules/system/DataHealthModule').then((m) => ({
    default: m.DataHealthModule,
  }))
);

const TabLoadingFallback: React.FC = () => <ModuleSkeleton />;

interface CustomTabTooltipProps {
  text: string;
  anchorCenterX: number;
  anchorTop: number;
}

/**
 * Custom Hover Tooltip Popup di atas Tab Bar:
 * - Muncul instan tanpa delay (menggantikan native HTML `title`)
 * - Font size, weight & family identik dengan teks Tab Bar (`text-xs font-medium`)
 * - Otomatis clamp horizontal agar tidak terpotong di tepi layar + panah menunjuk presisi ke tab
 */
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
      className="fixed z-[90] pointer-events-none select-none bg-slate-900 text-white text-xs font-medium px-2.5 py-1 rounded shadow-lg border border-white/15 whitespace-nowrap"
    >
      <span>{text}</span>
      <span
        aria-hidden="true"
        style={{ left: `${pos.arrowLeft || 16}px` }}
        className="absolute -bottom-1 -translate-x-1/2 w-2 h-2 rotate-45 bg-slate-900 border-r border-b border-white/15"
      />
    </div>,
    document.body
  );
};

const PlaceholderModule: React.FC<{ title: string; subtitle: string; phaseBadge?: string }> = ({
  title,
  subtitle,
  phaseBadge = 'Dalam persiapan',
}) => (
  <div className="p-6 max-w-4xl mx-auto">
    <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-6 shadow-[var(--shadow-luxury-card)] space-y-2">
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E8C670]">
        <FlaticonIcon name="layers" variant="rr" size="xs" />
        {phaseBadge}
      </span>
      <h2 className="text-xl font-semibold text-[#F8FAFC] pt-0.5">{title}</h2>
      <p className="text-sm text-[#A1A1AA] leading-relaxed">{subtitle}</p>
    </div>
  </div>
);

export const WorkspaceTabs: React.FC = () => {
  const {
    currentUser,
    tabs,
    activeTabId,
    setActiveTab,
    closeTab,
    toastWarning,
    clearToast,
  } = useTabStore();

  const [pendingCloseTab, setPendingCloseTab] = useState<WorkspaceTab | null>(null);
  const [hoveredTabTooltip, setHoveredTabTooltip] = useState<{
    tabId: string;
    text: string;
    centerX: number;
    top: number;
  } | null>(null);

  const handleRequestCloseTab = (e: React.MouseEvent, tab: WorkspaceTab) => {
    e.stopPropagation();
    setHoveredTabTooltip(null);
    if (tab.pinned) return;

    if (tab.isDirty) {
      setPendingCloseTab(tab);
      return;
    }

    closeTab(tab.id);
  };

  const confirmForceClose = () => {
    if (pendingCloseTab) {
      closeTab(pendingCloseTab.id);
      setPendingCloseTab(null);
    }
  };

  const renderTabContent = (tab: WorkspaceTab) => {
    if (!canAccessModule(currentUser?.role, tab.moduleKey)) {
      return (
        <PlaceholderModule
          title="Akses Ditolak"
          phaseBadge="RBAC Guard"
          subtitle={`Role "${currentUser?.role || 'unknown'}" tidak memiliki otorisasi untuk mengakses modul "${tab.title}".`}
        />
      );
    }

    switch (tab.moduleKey) {
      case 'dashboard':
        return <DashboardModule />;
      case 'gdk_sparepart':
        return <MasterSparepartModule parentTab={tab} />;
      case 'gdk_summary':
        return <GudangkuSummaryModule parentTab={tab} />;
      case 'gdk_purchasing':
        return <GudangkuPurchasingModule parentTab={tab} />;
      case 'gdk_request':
        return <GudangkuRequestCalendarModule parentTab={tab} />;
      case 'gdk_new_item_pr':
        return <NewItemPurchaseRequestModule parentTab={tab} />;
      case 'gdk_stock':
        return <GudangkuInventoryModule parentTab={tab} initialSection="stock" />;
      case 'gdk_opname':
        return <GudangkuInventoryModule parentTab={tab} initialSection="opname" />;
      case 'act_logbook':
        return <ActivityLogbookModule parentTab={tab} />;
      case 'wo_list':
      case 'wo_new':
        return <WorkOrderModule parentTab={tab} />;
      case 'pm_schedule':
        return <PreventivePmModule parentTab={tab} />;
      case 'pm_checklist':
        return <PmChecklistTabView parentTab={tab} />;
      case 'outstanding_activity':
        return <OutstandingActivityView />;
      case 'outstanding_wo':
        return <OutstandingWoPlaceholder />;
      case 'tool_loans':
        return <ToolLoanModule parentTab={tab} />;
      case 'master_areas':
        return <MasterAreaModule />;
      case 'master_rooms':
        return <MasterRoomModule />;
      case 'suhu_input':
        return <MonitoringSuhuModule parentTab={tab} />;
      case 'suhu_history':
        return <RiwayatSuhuModule />;
      case 'suhu_shift':
        return <AturShiftModule />;
      case 'master_asset':
        return <MasterAssetToolHubModule parentTab={tab} />;
      case 'master_initials':
        return <MasterInitialModule />;
      case 'master_tech':
        return <MasterTeknisiHubModule parentTab={tab} />;
      case 'master_uom':
        return <MasterUomModule parentTab={tab} />;
      case 'master_vendor':
        return <MasterVendorModule parentTab={tab} />;
      case 'master_tool':
        return <MasterToolModule parentTab={tab} />;
      case 'gdk_setting':
        return <MasterSettingsHubModule parentTab={tab} />;
      case 'gdk_merge':
        return <GabungExcelModule parentTab={tab} />;
      case 'lbi_monitoring':
        return <MonitoringLampuModule parentTab={tab} />;
      case 'lbi_layout':
        return <LayoutLbiModule parentTab={tab} initialMode="view" />;
      case 'lbi_cad':
        return <LayoutWebCadModule parentTab={tab} />;
      case 'notif_center':
        return <NotificationCenterModule />;
      case 'notif_setting':
        return <NotificationSettingsModule />;
      case 'sys_devices':
        return <SystemAndAccountSettings initialSection="devices" parentTab={tab} />;
      case 'sys_users':
        return <SystemAndAccountSettings initialSection="accounts" parentTab={tab} />;
      case 'sys_shift_rules':
        return <SystemAndAccountSettings initialSection="shift_rules" parentTab={tab} />;
      case 'sys_security':
        return <SystemAndAccountSettings initialSection="security" parentTab={tab} />;
      case 'sys_logs_utils':
        return <SystemAndAccountSettings initialSection="logs_utils" parentTab={tab} />;
      case 'sys_settings':
        return <SystemSettingsModule />;
      case 'sys_audit':
        return <AuditLogModule />;
      case 'sys_backup':
        return <BackupRestoreModule />;
      case 'sys_logs':
        return <LogBackupGridModule />;
      case 'sys_health':
        return <DataHealthModule />;
      default:
        return (
          <PlaceholderModule
            title={tab.title}
            subtitle={`Tab "${tab.title}" aktif dalam mode Keep-Alive Dark Luxury. Ketikan form dan posisi scroll tetap terjaga saat berpindah ke tab lain.`}
          />
        );
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-[#07080B]">
      {/* Zona 2 — Top Pill Tab Bar Obsidian + Active Champagne Gold Pill & Glowing Dot */}
      <LayoutGroup id="workspace-tab-bar">
        <div
          onScroll={() => setHoveredTabTooltip(null)}
          className="bg-[#0A0C10] border-b border-white/[0.08] px-2.5 py-1.5 flex items-center gap-1.5 overflow-x-auto select-none shrink-0"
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
                className={`luxury-tactile group relative flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer max-w-[180px] shrink-0 border transition-colors ${
                  isActive
                    ? 'text-[#F8FAFC] border-[#D4AF37]/35 z-10'
                    : 'bg-transparent text-[#A1A1AA] hover:bg-white/[0.04] hover:text-[#F8FAFC] border-transparent'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="active-workspace-tab-indicator"
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="absolute inset-0 rounded-lg bg-[#141821] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] z-0"
                  />
                )}

                {isActive && (
                  <span
                    aria-hidden="true"
                    className="relative z-10 w-1.5 h-1.5 rounded-full bg-[#D4AF37] shrink-0"
                  />
                )}

                {tab.pinned && (
                  <FlaticonIcon
                    name="thumbtack"
                    variant="sr"
                    size="xs"
                    className={`relative z-10 ${isActive ? 'text-[#E8C670]' : 'text-[#71717A]'}`}
                  />
                )}

                <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap relative z-10">
                  {tab.title}
                </span>

                {tab.isDirty && (
                  <span
                    aria-label="Ada perubahan belum disimpan"
                    className="relative z-10 w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                  />
                )}

                {!tab.pinned && (
                  <button
                    type="button"
                    aria-label={`Tutup tab ${tab.title}`}
                    onClick={(e) => handleRequestCloseTab(e, tab)}
                    className={`luxury-tactile relative z-10 ml-0.5 p-0.5 rounded-md cursor-pointer inline-flex items-center justify-center shrink-0 ${
                      isActive
                        ? 'text-[#A1A1AA] hover:bg-red-500/20 hover:text-red-300'
                        : 'text-[#71717A] opacity-70 group-hover:opacity-100 hover:bg-white/[0.08] hover:text-[#F8FAFC]'
                    }`}
                  >
                    <FlaticonIcon name="cross-small" size="sm" />
                  </button>
                )}
              </div>
            );
          })}

          <div className="ml-auto px-2 hidden sm:flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-[#71717A] shrink-0">
            <FlaticonIcon name="layers" size="sm" className="text-[#71717A]" />
            <span>{tabs.length}/10</span>
          </div>
        </div>
      </LayoutGroup>

      {/* Custom Hover Tooltip Popup di Atas Tab Bar (Font Size, Weight & Family identik dengan Tab Bar: text-xs font-medium) */}
      {hoveredTabTooltip && tabs.some((t) => t.id === hoveredTabTooltip.tabId) && (
        <CustomTabTooltip
          text={hoveredTabTooltip.text}
          anchorCenterX={hoveredTabTooltip.centerX}
          anchorTop={hoveredTabTooltip.top}
        />
      )}

      {/* Toast Peringatan Jika Tab Mencapai Batas Maksimal / RBAC */}
      <AnimatePresence initial={false}>
        {toastWarning && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="bg-amber-500/12 border-b border-amber-500/30 px-4 py-2 flex items-center justify-between text-xs text-[#FCD34D]"
          >
            <div className="flex items-center gap-2 font-medium">
              <FlaticonIcon name="triangle-warning" variant="sr" size="md" className="text-amber-400" />
              <span>{toastWarning}</span>
            </div>
            <button
              type="button"
              onClick={clearToast}
              className="luxury-tactile text-[#F3DC99] hover:underline font-bold cursor-pointer px-1.5 py-0.5 rounded"
            >
              Tutup
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Keep-Alive Render Container dengan Isolated Lenis + ScrollTrigger ScrollerProxy */}
      <div className="flex-1 relative overflow-hidden bg-[#07080B]">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const isFullViewportCanvas =
            tab.moduleKey === 'lbi_layout' ||
            tab.moduleKey === 'lbi_monitoring' ||
            tab.moduleKey === 'lbi_cad';
          return (
            <TabScrollContainer
              key={tab.id}
              tabId={tab.id}
              isActive={isActive}
              disableScroll={isFullViewportCanvas}
            >
              <ErrorBoundary title={`Terjadi kendala pada tab "${tab.title}"`}>
                <Suspense fallback={<TabLoadingFallback />}>{renderTabContent(tab)}</Suspense>
              </ErrorBoundary>
            </TabScrollContainer>
          );
        })}
      </div>

      {/* Dirty State Confirmation Modal */}
      <AnimatePresence>
        {pendingCloseTab && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 z-50"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="bg-[#181C26] rounded-2xl max-w-md w-full p-5 shadow-[var(--shadow-luxury-popover)] border border-[#D4AF37]/25 space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl mieruka-pill-waspada flex items-center justify-center shrink-0">
                  <FlaticonIcon name="triangle-warning" variant="sr" size="lg" />
                </div>
                <div>
                  <h3 className="font-bold text-[#F8FAFC] text-base">
                    Perubahan belum disimpan
                  </h3>
                  <p className="text-xs text-[#A1A1AA] mt-1 leading-relaxed">
                    Tab <strong className="text-[#F3DC99]">{pendingCloseTab.title}</strong> memiliki
                    data yang sedang diisi atau diedit. Yakin ingin menutup tab ini dan membuang
                    perubahan?
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <TactileButton
                  variant="secondary"
                  onClick={() => setPendingCloseTab(null)}
                  className="px-4 py-2 text-xs"
                >
                  Batal (Lanjut Edit)
                </TactileButton>
                <TactileButton
                  variant="danger"
                  onClick={confirmForceClose}
                  className="px-4 py-2 text-xs"
                >
                  Tutup &amp; Buang Perubahan
                </TactileButton>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
