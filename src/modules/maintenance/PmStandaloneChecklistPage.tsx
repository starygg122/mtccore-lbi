import React, { useEffect, useMemo, useState } from 'react';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { useRealtimeSync } from '../../hooks/useRealtimeSync';
import { useServerShiftClock } from '../../hooks/useServerShiftClock';
import { useServerTime } from '../../hooks/useServerTime';
import { useMasterAssetsWithSpecs } from '../../hooks/useMasterDatabaseQueries';
import { usePmPlans } from '../../hooks/useMaintenanceQueries';
import type { ParsedPmChecklistRoute } from '../../utils/pmChecklistLauncher';
import { ShiftGateModal } from '../../components/shift/ShiftGateModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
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

  const { wibDate } = useServerTime(60_000);
  const { data: assets = [] } = useMasterAssetsWithSpecs();
  const { data: plans = [] } = usePmPlans();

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
    <div className="min-h-dvh h-dvh w-full overflow-y-auto overflow-x-hidden bg-[#07080B] text-[#F8FAFC] flex flex-col lenis-scroller">
      <ShiftGateModal />

      {/* Top Sticky Bar Standalone Checklist */}
      <header className="sticky top-0 z-30 bg-[#080A0E]/95 backdrop-blur-md border-b border-white/[0.08] px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-[#F3DC99] flex items-center justify-center shrink-0">
            <FlaticonIcon name="clipboard-list-check" variant="sr" size="md" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-[#E8C670]">
                Input Preventive Maintenance · Tab Independen
              </span>
              {resolvedAsset?.asset_code && (
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#141821] border border-white/[0.08] text-[#CBD5E1]">
                  {resolvedAsset.asset_code}
                </span>
              )}
            </div>
            <h1 className="text-sm font-semibold text-[#F8FAFC] truncate">
              {resolvedAsset?.asset_name || resolvedPlan?.mesin || route.machineId || 'Mesin PM'}
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0f172a] border border-white/[0.08] text-[11px] font-mono tabular-nums text-[#cbd5e1]">
            <span className="text-[#38bdf8] font-bold">
              {activeShiftCode ? activeShiftCode.replace('_', ' ') : 'SHIFT -'}
            </span>
            <span className="text-[#64748b]">·</span>
            <span>{operationalDate || wibDate}</span>
            <span className="text-[#64748b]">·</span>
            <span className="text-[#f59e0b] font-semibold">{serverWibTimeFull} WIB</span>
          </div>

          <button
            type="button"
            onClick={() => openTeamModal(true)}
            className="luxury-tactile h-8 px-2.5 rounded-lg border bg-[#0E1117] border-[#38bdf8]/35 text-[#38bdf8] hover:bg-[#141821] flex items-center gap-1.5 cursor-pointer text-[11px] font-semibold"
          >
            <FlaticonIcon name="users" size="sm" />
            <span>Tim Shift ({activeTechnicians.length})</span>
          </button>

          {isInOverlapWindow && (
            <button
              type="button"
              onClick={openShiftSwitchModal}
              className="luxury-tactile h-8 px-2.5 rounded-lg border bg-[#f59e0b]/20 border-[#f59e0b]/60 text-[#f59e0b] hover:bg-[#f59e0b]/30 flex items-center gap-1.5 cursor-pointer text-[11px] font-bold"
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
