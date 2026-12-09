import React, { useEffect, useState, useCallback, Suspense, lazy } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { SidebarPopover } from './components/workspace/SidebarPopover';
import { WorkspaceTabs } from './components/workspace/WorkspaceTabs';
import { useRealtimeSync } from './hooks/useRealtimeSync';
import { useTabStore } from './stores/useTabStore';
import { LoginScreen } from './components/auth/LoginScreen';
import { AccountMenu } from './components/auth/AccountMenu';
import { NotificationBell } from './components/notifications/NotificationBell';
import { SkeletonBlock } from './components/ui/SkeletonShimmer';
import { FlaticonIcon } from './components/ui/FlaticonIcon';
import { supabase } from './lib/supabase';
import { fetchVerifiedUserProfile } from './lib/authProfile';
import { saveAccountSessionTokens } from './lib/multiSessionVault';
import { QrIssueReportScreen } from './components/qr/QrIssueReportScreen';
import { QrScannerModal } from './components/qr/QrScannerModal';
import { TechnicianFullAccessGate } from './components/auth/TechnicianFullAccessGate';
import { SystemRealtimeToast } from './components/auth/SystemRealtimeToast';
import { ShiftGateModal } from './components/shift/ShiftGateModal';
import { ShiftDraftBanner } from './components/shift/ShiftDraftBanner';
import { useServerShiftClock } from './hooks/useServerShiftClock';
import { useShiftSessionStore } from './store/useShiftSessionStore';
import { useRealtimeNotifications } from './hooks/useRealtimeNotifications';
import { useNotificationStore } from './stores/useNotificationStore';
import { useDynamicFavicon } from './hooks/useDynamicFavicon';
import { useActiveShiftPmAlerts } from './hooks/useActiveShiftPmAlerts';
import { readInitialPmChecklistRoute } from './utils/pmChecklistLauncher';
import { readInitialPublicPmQrRoute } from './hooks/usePmQrQueries';

const PmStandaloneChecklistPage = lazy(() =>
  import('./modules/maintenance/PmStandaloneChecklistPage').then((m) => ({
    default: m.PmStandaloneChecklistPage,
  }))
);

const PmQrPublicViewPage = lazy(() =>
  import('./modules/maintenance/PmQrPublicViewPage').then((m) => ({
    default: m.PmQrPublicViewPage,
  }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      refetchOnWindowFocus: false,
    },
  },
});

const AuthenticatedWorkspace: React.FC = () => {
  useRealtimeSync();
  useRealtimeNotifications();
  useServerShiftClock();
  const {
    isAddAccountModalOpen,
    setAddAccountModalOpen,
    openTab,
    currentUser,
    setPendingPmNavigation,
  } = useTabStore();
  const unreadNotifCount = useNotificationStore((s) => s.unreadCount);
  const shiftPmAlerts = useActiveShiftPmAlerts(Boolean(currentUser));

  useDynamicFavicon(unreadNotifCount);
  const activeShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const operationalDate = useShiftSessionStore((s) => s.operationalDate);
  const serverWibTimeFull = useShiftSessionStore((s) => s.serverWibTimeFull);
  const isInOverlapWindow = useShiftSessionStore((s) => s.isInOverlapWindow);
  const activeTechnicians = useShiftSessionStore((s) => s.activeTechnicians);
  const openTeamModal = useShiftSessionStore((s) => s.openTeamModal);
  const openShiftSwitchModal = useShiftSessionStore((s) => s.openShiftSwitchModal);

  const [globalQrScannerOpen, setGlobalQrScannerOpen] = useState(false);
  const [globalQrMachineCode, setGlobalQrMachineCode] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.has('lbi_monitor')) {
      openTab({
        id: 'tab-lbi-monitoring',
        moduleKey: 'lbi_monitoring',
        title: 'Monitoring Lampu',
      });
      params.delete('lbi_monitor');
      params.delete('layer');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
    }
  }, [openTab]);

  return (
    <div className="h-dvh w-full overflow-hidden flex flex-col bg-[#07080B] text-[#F8FAFC]">
      {/* Compact Top Application Header — Dark Luxury Obsidian */}
      <header className="h-11 bg-[#080A0E]/95 backdrop-blur-md border-b border-white/[0.08] px-3 sm:px-4 flex items-center justify-between gap-2 shrink-0 z-30 min-w-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-semibold text-xs text-[#F8FAFC] truncate">
            MTCCore LBI <span className="text-[#D4AF37]">·</span>{' '}
            <span className="text-[#A1A1AA] font-normal">PT Laukita Bersama Indonesia</span>
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium text-[#A1A1AA] shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            Sinkronisasi aktif
          </span>
        </div>

        {/* Scan QR Cepat + Kontrol Shift + In-App Notification Bell + Account Switcher */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0f172a] border border-white/[0.08] text-[11px] font-mono tabular-nums text-[#cbd5e1]">
            <span className="text-[#38bdf8] font-bold">
              {activeShiftCode ? activeShiftCode.replace('_', ' ') : 'SHIFT -'}
            </span>
            <span className="text-[#64748b]">·</span>
            <span>{operationalDate || '-'}</span>
            <span className="text-[#64748b]">·</span>
            <span className="text-[#f59e0b] font-semibold">{serverWibTimeFull} WIB</span>
          </div>

          {/* Highlight & Notifikasi PM Aktif Shift (H-2 s/d Today -> Redirect Outstanding PM) */}
          <button
            type="button"
            onClick={() => {
              setPendingPmNavigation({
                view: 'outstanding',
                outstandingFilter: 'h2_today',
                nonce: Date.now(),
              });
              openTab({
                id: 'tab-pm-schedule',
                moduleKey: 'pm_schedule',
                title: 'Preventive (PM)',
                defaultSubTabTitle: 'Jadwal & Monitoring PM',
              });
            }}
            title={
              shiftPmAlerts.count > 0
                ? `${shiftPmAlerts.count} jadwal PM belum dikerjakan (${shiftPmAlerts.todayCount} hari ini, ${shiftPmAlerts.overdueH2Count} overdue H-2 s/d H-1) — klik untuk buka Outstanding PM`
                : 'Tidak ada jadwal PM tertunda (H-2 s/d Hari Ini) — klik untuk buka Outstanding PM'
            }
            className={`luxury-tactile h-8 px-2.5 rounded-lg border flex items-center gap-1.5 cursor-pointer text-[11px] font-semibold transition-colors ${
              shiftPmAlerts.count > 0
                ? 'bg-amber-500/20 border-amber-400/60 text-amber-200 hover:bg-amber-500/30'
                : 'bg-[#0E1117] border-white/[0.10] text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-[#D4AF37]/40'
            }`}
          >
            <FlaticonIcon
              name="calendar-check"
              variant={shiftPmAlerts.count > 0 ? 'sr' : 'rr'}
              size="sm"
              className={shiftPmAlerts.count > 0 ? 'text-amber-300' : 'text-[#E8C670]'}
            />
            <span>PM</span>
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold tabular-nums leading-none ${
                shiftPmAlerts.count > 0
                  ? 'bg-rose-500 text-white'
                  : 'bg-white/[0.08] text-[#A1A1AA]'
              }`}
            >
              {shiftPmAlerts.count}
            </span>
          </button>

          <button
            type="button"
            onClick={() => openTeamModal(true)}
            title="Edit Tim Teknisi Shift Aktif"
            className="luxury-tactile h-8 px-2.5 rounded-lg border bg-[#0E1117] border-[#38bdf8]/35 text-[#38bdf8] hover:bg-[#141821] flex items-center gap-1.5 cursor-pointer text-[11px] font-semibold transition-colors"
          >
            <FlaticonIcon name="users" size="sm" />
            <span className="hidden sm:inline">Edit Tim Shift</span>
            <span className="px-1.5 py-0.2 rounded bg-[#38bdf8]/15 text-[10px] font-mono tabular-nums">
              {activeTechnicians.length}
            </span>
          </button>

          {isInOverlapWindow && (
            <button
              type="button"
              onClick={openShiftSwitchModal}
              title="Zona Irisan 30 Menit: Ganti Shift"
              className="luxury-tactile h-8 px-2.5 rounded-lg border bg-[#f59e0b]/20 border-[#f59e0b]/60 text-[#f59e0b] hover:bg-[#f59e0b]/30 flex items-center gap-1.5 cursor-pointer text-[11px] font-bold transition-colors"
            >
              <FlaticonIcon name="clock" variant="sr" size="sm" />
              <span>Ganti Shift</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setGlobalQrScannerOpen(true)}
            title="Scan QR Mesin / Sparepart"
            className="luxury-tactile h-8 px-2.5 rounded-lg border bg-[#0E1117] border-white/[0.10] text-[#E8C670] hover:border-[#D4AF37]/40 hover:bg-[#141821] flex items-center gap-1.5 cursor-pointer text-[11px] font-medium transition-colors"
          >
            <FlaticonIcon name="barcode-read" size="md" />
            <span className="hidden md:inline">Scan QR</span>
          </button>
          <NotificationBell />
          <AccountMenu />
        </div>
      </header>

      {/* Top Bar Banner Draft Shift (Khusus Shift Pemilik Draft) */}
      <ShiftDraftBanner />

      {/* Modal Jam Irisan 30m, Pilih Tim Shift, & Hard Cutoff */}
      <ShiftGateModal />

      {/* Main MDI Area: Left Luxury Rail + Keep-Alive Tabs */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <SidebarPopover />
        <WorkspaceTabs />
      </div>

      {/* Modal Tambah Akun Tanpa Logout */}
      {isAddAccountModalOpen && (
        <LoginScreen
          isModalMode
          onCloseModal={() => setAddAccountModalOpen(false)}
        />
      )}

      {/* Modal Scan QR Global */}
      <QrScannerModal
        open={globalQrScannerOpen}
        onClose={() => setGlobalQrScannerOpen(false)}
        onDetected={(parsed) => {
          if (parsed.kind === 'machine') {
            setGlobalQrMachineCode(parsed.code);
          } else if (parsed.kind === 'sparepart') {
            openTab({
              id: 'tab-gdk-sparepart',
              moduleKey: 'gdk_sparepart',
              title: 'Master Sparepart',
              defaultSubTabTitle: 'Daftar Master Sparepart',
            });
          } else if (parsed.kind === 'lbi_monitor') {
            openTab({
              id: 'tab-lbi-monitoring',
              moduleKey: 'lbi_monitoring',
              title: 'Monitoring Lampu',
            });
          } else {
            alert(`Kode QR tidak dikenal: ${parsed.raw}`);
          }
        }}
      />

      {globalQrMachineCode !== null && (
        <div className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-xs overflow-y-auto p-4 flex items-start justify-center">
          <div className="max-w-2xl w-full my-4">
            <QrIssueReportScreen
              embedded
              initialMachineCode={globalQrMachineCode}
              defaultReporterName={currentUser?.full_name || ''}
              isAuthenticated
              onExitToApp={() => setGlobalQrMachineCode(null)}
              onSubmitted={() => {
                queryClient.invalidateQueries({ queryKey: ['machine_issue_reports'] });
                queryClient.invalidateQueries({ queryKey: ['notifications'] });
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};

function readInitialQrRoute(): { active: boolean; machineCode: string } {
  if (typeof window === 'undefined') return { active: false, machineCode: '' };
  const params = new URLSearchParams(window.location.search);
  const laporParam = params.get('lapor') || params.get('mesin') || '';
  const isLaporPath = window.location.pathname.toLowerCase().includes('/lapor-masalah');
  if (isLaporPath || params.has('lapor') || params.has('mesin')) {
    return { active: true, machineCode: laporParam };
  }
  return { active: false, machineCode: '' };
}

const WorkspaceShell: React.FC = () => {
  const qc = useQueryClient();
  const { currentUser, syncAuthenticatedUser, logoutCurrent } = useTabStore();
  const [authChecking, setAuthChecking] = useState(true);
  const [qrRoute, setQrRoute] = useState(() => readInitialQrRoute());
  const [publicPmQrRoute] = useState(() => readInitialPublicPmQrRoute());
  const [pmChecklistRoute] = useState(() => readInitialPmChecklistRoute());

  const forceRedirectToLogin = useCallback(async () => {
    useNotificationStore.getState().reset();
    logoutCurrent();
    qc.clear();
  }, [logoutCurrent, qc]);

  const validateSession = useCallback(async () => {
    try {
      const { data: { session }, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr || !session) {
        if (sessionErr) console.error('[Auth] getSession error:', sessionErr);
        await forceRedirectToLogin();
        return;
      }

      const { data: { user }, error: userErr } = await supabase.auth.getUser();
      if (userErr || !user) {
        console.error('[Auth] getUser error:', userErr);
        await supabase.auth.signOut();
        await forceRedirectToLogin();
        return;
      }

      const { profile, errorMessage } = await fetchVerifiedUserProfile(user.id, user.email);
      if (!profile || profile.is_active === false) {
        console.error('[Auth] Validasi profil gagal, auto-logout:', errorMessage || 'Profil tidak aktif/tidak ada');
        await supabase.auth.signOut();
        await forceRedirectToLogin();
        return;
      }

      if (session.access_token && session.refresh_token) {
        saveAccountSessionTokens(profile.username, session.access_token, session.refresh_token);
      }

      syncAuthenticatedUser({
        id: profile.id,
        auth_user_id: user.id,
        username: profile.username,
        full_name: profile.full_name,
        role: profile.role,
        department: profile.department,
      });
    } catch (err) {
      console.error('[Auth] validateSession exception:', err);
      await forceRedirectToLogin();
    } finally {
      setAuthChecking(false);
    }
  }, [forceRedirectToLogin, syncAuthenticatedUser]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return validateSession();
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'SIGNED_OUT' || !session) {
        forceRedirectToLogin();
        setAuthChecking(false);
        return;
      }
      if (event === 'TOKEN_REFRESHED') {
        void validateSession();
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [validateSession, forceRedirectToLogin]);

  // Route Publik QR Monitoring PM (`/q/pm/:qrCode`) — Read-Only Tanpa Login
  if (publicPmQrRoute.active) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen w-screen bg-[#07080B] flex items-center justify-center p-4">
            <div className="bg-[#0E1117] rounded-2xl border border-[#D4AF37]/25 px-6 py-5 w-full max-w-xs space-y-2">
              <SkeletonBlock className="h-4 w-3/4" />
              <SkeletonBlock className="h-3 w-1/2" />
            </div>
          </div>
        }
      >
        <PmQrPublicViewPage qrCode={publicPmQrRoute.qrCode} />
      </Suspense>
    );
  }

  if (qrRoute.active) {
    return (
      <QrIssueReportScreen
        initialMachineCode={qrRoute.machineCode}
        defaultReporterName={currentUser?.full_name || ''}
        isAuthenticated={Boolean(currentUser)}
        onExitToApp={() => {
          if (typeof window !== 'undefined') {
            window.history.replaceState({}, '', '/');
          }
          setQrRoute({ active: false, machineCode: '' });
        }}
        onSubmitted={() => {
          qc.invalidateQueries({ queryKey: ['machine_issue_reports'] });
          qc.invalidateQueries({ queryKey: ['notifications'] });
        }}
      />
    );
  }

  if (authChecking) {
    return (
      <div className="min-h-screen w-screen bg-[#07080B] flex items-center justify-center p-4">
        <div
          role="status"
          aria-label="Memvalidasi sesi autentikasi Supabase"
          className="bg-[#0E1117] rounded-2xl border border-[#D4AF37]/25 px-6 py-5 shadow-[var(--shadow-luxury-card)] w-full max-w-xs space-y-3"
        >
          <div className="flex items-center gap-2.5">
            <SkeletonBlock className="w-8 h-8 rounded-xl shrink-0" />
            <div className="flex-1 space-y-1.5">
              <SkeletonBlock className="h-3 w-3/4" />
              <SkeletonBlock className="h-2.5 w-1/2" />
            </div>
          </div>
          <p className="text-[11px] font-medium text-[#A1A1AA]">
            Memvalidasi sesi autentikasi Supabase...
          </p>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <>
        <SystemRealtimeToast />
        <LoginScreen />
      </>
    );
  }

  return (
    <>
      <SystemRealtimeToast />
      <TechnicianFullAccessGate>
        {pmChecklistRoute.active ? (
          <Suspense
            fallback={
              <div className="min-h-screen w-screen bg-[#07080B] flex items-center justify-center p-4">
                <div className="bg-[#0E1117] rounded-2xl border border-[#D4AF37]/25 px-6 py-5 w-full max-w-xs space-y-2">
                  <SkeletonBlock className="h-4 w-3/4" />
                  <SkeletonBlock className="h-3 w-1/2" />
                </div>
              </div>
            }
          >
            <PmStandaloneChecklistPage route={pmChecklistRoute} />
          </Suspense>
        ) : (
          <AuthenticatedWorkspace />
        )}
      </TechnicianFullAccessGate>
    </>
  );
};

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <WorkspaceShell />
      </QueryClientProvider>
    </MotionConfig>
  );
}
