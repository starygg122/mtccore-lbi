import React, { useState, Suspense, lazy } from 'react';
import { X, Pin, AlertTriangle, Layers } from 'lucide-react';
import { useTabStore, WorkspaceTab } from '../../stores/useTabStore';
import { SmoothScrollTab } from '../ui/MotionPrimitives';

const DashboardModule = lazy(() =>
  import('../../modules/dashboard/DashboardModule').then((m) => ({ default: m.DashboardModule }))
);
const MasterSparepartModule = lazy(() =>
  import('../../modules/gudangku/MasterSparepartModule').then((m) => ({
    default: m.MasterSparepartModule,
  }))
);
const WorkOrderModule = lazy(() =>
  import('../../modules/wo/WorkOrderModule').then((m) => ({ default: m.WorkOrderModule }))
);
const MonitoringSuhuModule = lazy(() =>
  import('../../modules/suhu/MonitoringSuhuModule').then((m) => ({
    default: m.MonitoringSuhuModule,
  }))
);
const RiwayatSuhuModule = lazy(() =>
  import('../../modules/suhu/RiwayatSuhuModule').then((m) => ({ default: m.RiwayatSuhuModule }))
);
const UserManagementModule = lazy(() =>
  import('../../modules/system/UserManagementModule').then((m) => ({
    default: m.UserManagementModule,
  }))
);

const TabLoadingFallback: React.FC = () => (
  <div className="p-6 max-w-4xl mx-auto">
    <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs text-xs text-slate-500">
      Memuat modul...
    </div>
  </div>
);

const PlaceholderModule: React.FC<{ title: string; subtitle: string }> = ({ title, subtitle }) => (
  <div className="p-6 max-w-4xl mx-auto">
    <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-2">
      <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700">
        Keep-Alive Workspace Ready
      </span>
      <h2 className="text-xl font-bold text-slate-900 pt-1">{title}</h2>
      <p className="text-sm text-slate-500">{subtitle}</p>
    </div>
  </div>
);

export const WorkspaceTabs: React.FC = () => {
  const {
    tabs,
    activeTabId,
    setActiveTab,
    closeTab,
    toastWarning,
    clearToast,
  } = useTabStore();

  const [pendingCloseTab, setPendingCloseTab] = useState<WorkspaceTab | null>(null);

  const handleRequestCloseTab = (e: React.MouseEvent, tab: WorkspaceTab) => {
    e.stopPropagation();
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
    switch (tab.moduleKey) {
      case 'dashboard':
        return <DashboardModule />;
      case 'gdk_sparepart':
        return <MasterSparepartModule parentTab={tab} />;
      case 'wo_list':
      case 'wo_new':
        return <WorkOrderModule parentTab={tab} />;
      case 'suhu_input':
        return <MonitoringSuhuModule parentTab={tab} />;
      case 'suhu_history':
        return <RiwayatSuhuModule />;
      case 'sys_users':
        return <UserManagementModule />;
      default:
        return (
          <PlaceholderModule
            title={tab.title}
            subtitle={`Tab "${tab.title}" aktif dalam mode Keep-Alive. Ketikan dan posisi scroll tetap terjaga saat berpindah ke tab lain.`}
          />
        );
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-slate-100">
      {/* Primary Top Tab Bar (Chrome-Style) */}
      <div className="bg-slate-200/90 border-b border-slate-300 px-2 pt-1.5 flex items-end gap-1 overflow-x-auto select-none shrink-0">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`group relative flex items-center gap-2 px-3.5 py-2 rounded-t-xl text-xs font-semibold cursor-pointer transition-all max-w-[220px] shrink-0 ${
                isActive
                  ? 'bg-slate-50 text-blue-700 shadow-xs border-t border-x border-slate-300 -mb-px z-10'
                  : 'bg-slate-200/70 text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 border border-transparent'
              }`}
            >
              {tab.pinned && <Pin className="w-3.5 h-3.5 text-blue-600 shrink-0" />}

              <span className="truncate">{tab.title}</span>

              {tab.isDirty && (
                <span
                  className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                  title="Ada perubahan belum disimpan"
                />
              )}

              {!tab.pinned && (
                <button
                  type="button"
                  onClick={(e) => handleRequestCloseTab(e, tab)}
                  className={`ml-1 p-0.5 rounded-md transition cursor-pointer ${
                    isActive
                      ? 'text-slate-400 hover:bg-red-100 hover:text-red-600'
                      : 'text-slate-400 opacity-70 group-hover:opacity-100 hover:bg-slate-300 hover:text-slate-800'
                  }`}
                  title="Tutup Tab"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          );
        })}

        <div className="ml-auto px-2 pb-1.5 hidden sm:flex items-center gap-1.5 text-[11px] text-slate-500">
          <Layers className="w-3.5 h-3.5 text-slate-400" />
          <span>{tabs.length} / 10 Tab</span>
        </div>
      </div>

      {/* Toast Peringatan Jika Tab Mencapai Batas Maksimal */}
      {toastWarning && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 flex items-center justify-between text-xs text-amber-800">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{toastWarning}</span>
          </div>
          <button
            type="button"
            onClick={clearToast}
            className="text-amber-700 hover:underline font-bold cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Keep-Alive Render Container dengan Lenis Smooth Scroll */}
      <div className="flex-1 relative overflow-hidden bg-slate-50">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          return (
            <SmoothScrollTab key={tab.id} isActive={isActive}>
              <Suspense fallback={<TabLoadingFallback />}>{renderTabContent(tab)}</Suspense>
            </SmoothScrollTab>
          );
        })}
      </div>

      {/* Dirty State Confirmation Modal */}
      {pendingCloseTab && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-base">
                  Perubahan belum disimpan
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Tab <strong>{pendingCloseTab.title}</strong> memiliki data yang sedang diisi atau
                  diedit. Yakin ingin menutup tab ini dan membuang perubahan?
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingCloseTab(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Batal (Lanjut Edit)
              </button>
              <button
                type="button"
                onClick={confirmForceClose}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
              >
                Tutup &amp; Buang Perubahan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};