import React, { useEffect, useMemo, useState } from 'react';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { useRealtimeSync } from '../../hooks/useRealtimeSync';
import { useServerShiftClock } from '../../hooks/useServerShiftClock';
import { useServerTime } from '../../hooks/useServerTime';
import { useMasterAssetsWithSpecs } from '../../hooks/useMasterDatabaseQueries';
import { usePmPlans, useTogglePmItemsEnabled } from '../../hooks/useMaintenanceQueries';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import type { ParsedPmChecklistRoute } from '../../utils/pmChecklistLauncher';
import { ShiftGateModal } from '../../components/shift/ShiftGateModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { PmItemsToggleSwitch } from '../../components/maintenance/PmItemsToggleSwitch';
import { PmExecutionChecklistForm } from './PmExecutionChecklistForm';

interface PmStandaloneChecklistPageProps {
  route: ParsedPmChecklistRoute;
}

export const PmStandaloneChecklistPage: React.FC<PmStandaloneChecklistPageProps> = ({ route }) => {
  // Aktifkan Realtime Sync + Server Shift Clock + Single-Account Shift Protection di Tab Baru
  useRealtimeSync();
  useServerShiftClock();

  const activeShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const operationalDate = useShiftSessionStore((s) => s.operationalDate);
  const serverWibTimeFull = useShiftSessionStore((s) => s.serverWibTimeFull);
  const isInOverlapWindow = useShiftSessionStore((s) => s.isInOverlapWindow);
  const activeTechnicians = useShiftSessionStore((s) => s.activeTechnicians);
  const openTeamModal = useShiftSessionStore((s) => s.openTeamModal);
  const openShiftSwitchModal = useShiftSessionStore((s) => s.openShiftSwitchModal);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const currentUser = useTabStore((s) => s.currentUser);
  const isAdminLevel = isAdminOrSuper(currentUser?.role);

  const { wibDate } = useServerTime(60_000);
  const { data: assets = [] } = useMasterAssetsWithSpecs();
  const { data: plans = [] } = usePmPlans();
  const togglePmItems = useTogglePmItemsEnabled();

  const [isDirty, setIsDirty] = useState(false);

  const resolvedAsset = useMemo(() => {
    const key = route.machineId.trim().toLowerCase();
    if (!key || key === 'manual') return null;
    return (
      assets.find((a) => a.id.toLowerCase() === key) ||
      assets.find((a) => a.asset_code.toLowerCase() === key) ||
      assets.find((a) => a.asset_name.toLowerCase() === key) ||
      null
    );
  }, [assets, route.machineId]);

  const resolvedPlan = useMemo(() => {
    if (route.planId) {
      const exact = plans.find((p) => p.id === route.planId);
      if (exact) return exact;
    }
    if (!resolvedAsset) return null;
    return (
      plans.find(
        (p) =>
          p.is_active &&
          (p.asset_id === resolvedAsset.id ||
            (p.lokasi.toLowerCase() === resolvedAsset.lokasi.toLowerCase() &&
              p.mesin.toLowerCase() === resolvedAsset.asset_name.toLowerCase()))
      ) || null
    );
  }, [plans, route.planId, resolvedAsset]);

  // Dynamic browser tab title per machine
  useEffect(() => {
    const prevTitle = document.title;
    const machineLabel =
      resolvedAsset?.asset_name ||
      resolvedPlan?.mesin ||
      (route.machineId && route.machineId !== 'manual' ? route.machineId : 'Input Baru');
    document.title = `Input PM - ${machineLabel} | MTCCore LBI`;
    return () => {
      document.title = prevTitle;
    };
  }, [resolvedAsset, resolvedPlan, route.machineId]);

  // Warn before closing tab if form has unsaved edits
  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  const tabDraftKey = useMemo(
    () =>
      `pm-standalone-${route.machineId}-${route.planId || 'adhoc'}-${route.targetDate || 'today'}`,
    [route.machineId, route.planId, route.targetDate]
  );

  return (
    <div className="min-h-dvh h-dvh w-full overflow-y-auto overflow-x-hidden bg-[#f8fafc] dark:bg-[#0f172a] text-[#0f172a] dark:text-[#f8fafc] flex flex-col lenis-scroller">
      <ShiftGateModal />

      {/* Top Sticky Bar Standalone Checklist */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0b1220]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-700/60 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
            <FlaticonIcon name="clipboard-list-check" variant="sr" size="md" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                Input Preventive Maintenance · Tab Independen
              </span>
              {resolvedAsset?.asset_code && (
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300">
                  {resolvedAsset.asset_code}
                </span>
              )}
            </div>
            <h1 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
              {resolvedAsset?.asset_name || resolvedPlan?.mesin || route.machineId || 'Mesin PM'}
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isAdminLevel && (resolvedAsset || resolvedPlan) && (
            <PmItemsToggleSwitch
              compact
              prefixLabel="Item PM:"
              enabled={
                resolvedAsset
                  ? Boolean(resolvedAsset.pm_items_enabled)
                  : Boolean(resolvedPlan?.pm_items_enabled)
              }
              disabled={togglePmItems.isPending}
              onToggle={async (next) => {
                const name = resolvedAsset?.asset_name || resolvedPlan?.mesin || route.machineId;
                try {
                  await togglePmItems.mutateAsync({
                    scope: 'single',
                    enabled: next,
                    assetId: resolvedAsset?.id || resolvedPlan?.asset_id || null,
                    planId: resolvedPlan?.id || route.planId || null,
                    lokasi: resolvedAsset?.lokasi || resolvedPlan?.lokasi || null,
                    mesin: name,
                  });
                  showRealtimeToast(
                    next ? `Item PM ${name} diaktifkan` : `Item PM ${name} dinonaktifkan`,
                    next ? 'info' : 'warning',
                    3200
                  );
                } catch (err: unknown) {
                  showRealtimeToast(
                    err instanceof Error ? err.message : 'Gagal mengubah status Item PM mesin.',
                    'danger',
                    4500
                  );
                }
              }}
            />
          )}
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300">
            <span className="text-sky-700 dark:text-[#38bdf8] font-bold">
              {activeShiftCode ? activeShiftCode.replace('_', ' ') : 'SHIFT -'}
            </span>
            <span className="text-slate-500 dark:text-slate-400">·</span>
            <span>{operationalDate || wibDate}</span>
            <span className="text-slate-500 dark:text-slate-400">·</span>
            <span className="text-amber-700 dark:text-[#f59e0b] font-semibold">{serverWibTimeFull} WIB</span>
          </div>

          <button
            type="button"
            onClick={() => openTeamModal(true)}
            className="luxury-tactile h-8 px-2.5 rounded-lg border bg-white dark:bg-[#152033] border-sky-300 dark:border-[#38bdf8]/45 text-sky-700 dark:text-[#38bdf8] hover:bg-slate-100 dark:hover:bg-[#1e293b] flex items-center gap-1.5 cursor-pointer text-[11px] font-semibold"
          >
            <FlaticonIcon name="users" size="sm" />
            <span>Tim Shift ({activeTechnicians.length})</span>
          </button>

          {isInOverlapWindow && (
            <button
              type="button"
              onClick={openShiftSwitchModal}
              className="luxury-tactile h-8 px-2.5 rounded-lg border bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/70 dark:border-[#f59e0b]/50 text-amber-700 dark:text-[#f59e0b] hover:bg-[#f59e0b]/30 flex items-center gap-1.5 cursor-pointer text-[11px] font-bold"
            >
              <FlaticonIcon name="clock" variant="sr" size="sm" />
              <span>Ganti Shift</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-3 sm:px-6 py-5 pb-16">
        <PmExecutionChecklistForm
          draftScopeKey={tabDraftKey}
          machineId={route.machineId}
          planId={route.planId || null}
          targetDate={route.targetDate || undefined}
          frekuensi={route.frekuensi || undefined}
          serverDraftId={route.draftId || undefined}
          onDirtyChange={setIsDirty}
          onCloseRequest={() => window.close()}
          closeLabel="Tutup Tab Ini"
          secondaryBackAction={
            <TactileButton
              variant="obsidian"
              onClick={() => {
                window.location.href = '/';
              }}
              icon="dashboard-panel"
              className="px-4 py-2 text-xs"
            >
              Buka Workspace Utama
            </TactileButton>
          }
        />
      </main>
    </div>
  );
};
