import React, {
  useEffect,
  useState,
  useCallback,
  useRef,
  Suspense,
  lazy,
  startTransition,
} from 'react';
import {
  QueryClient,
  QueryClientProvider,
  keepPreviousData,
  useQueryClient,
} from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { CommandPalette } from './components/workspace/CommandPalette';
import { SidebarPopover } from './components/workspace/SidebarPopover';
import { WorkspaceTabs } from './components/workspace/WorkspaceTabs';
import { useRealtimeSync } from './hooks/useRealtimeSync';
import { useRealtimeReconnect } from './hooks/useRealtimeReconnect';
import { useNetworkStatus } from './hooks/useNetworkStatus';
import { cleanupExpiredDrafts } from './hooks/useLocalDraft';
import {
  capturePendingDeepLinkIfPresent,
  useDeepLinkRouter,
} from './hooks/useDeepLinkRouter';
import { useTabStore } from './stores/useTabStore';
import { useThemeSystemListener } from './stores/useThemeStore';
import { useTableDensityStore } from './stores/useTableDensityStore';
import { attachZustandQueryCacheBridge, useQueryCacheStore } from './stores/useQueryCacheStore';
import { useMasterLocationStore } from './stores/useMasterLocationStore';
import { preloadCoreModulesOnIdle } from './lib/modulePreloader';
import { ThemeSwitcher } from './components/ui/ThemeSwitcher';
import { ImageLightbox } from './components/ui/ImageLightbox';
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
import { VersionUpdateToast } from './components/ui/VersionUpdateToast';
import { useUploadBeforeUnloadGuard } from './hooks/useUploadBeforeUnloadGuard';
import { ShiftGateModal } from './components/shift/ShiftGateModal';
import { ShiftDraftBanner } from './components/shift/ShiftDraftBanner';
import { ActivePicShiftPrompt } from './components/shift/ActivePicShiftPrompt';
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
      staleTime: 1000 * 45,
      gcTime: 1000 * 60 * 30,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchOnMount: true,
      placeholderData: keepPreviousData,
    },
  },
});

attachZustandQueryCacheBridge(queryClient);

/**
 * Widget jam WIB terisolasi agar tick setiap 1 detik (`serverWibTimeFull`)
 * TIDAK memicu re-render pada `AuthenticatedWorkspace` maupun `WorkspaceTabs`.
 */
const HeaderShiftClock: React.FC = React.memo(() => {
  const activeShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const operationalDate = useShiftSessionStore((s) => s.operationalDate);
  const serverWibTimeFull = useShiftSessionStore((s) => s.serverWibTimeFull);

  return (
    <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#152033] border border-slate-200 dark:border-slate-700/70 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300">
      <span className="text-sky-700 dark:text-[#38bdf8] font-semibold">
        {activeShiftCode ? activeShiftCode.replace('_', ' ') : 'SHIFT -'}
      </span>
      <span className="text-slate-400 dark:text-slate-500">·</span>
      <span>{operationalDate || '-'}</span>
      <span className="text-slate-400 dark:text-slate-500">·</span>
      <span className="text-amber-700 dark:text-[#f59e0b] font-semibold">
        {serverWibTimeFull} WIB
      </span>
    </div>
  );
});
HeaderShiftClock.displayName = 'HeaderShiftClock';

const AuthenticatedWorkspace: React.FC = () => {
  useRealtimeSync();
  useRealtimeNotifications();
  useRealtimeReconnect();
  useServerShiftClock();
  useDeepLinkRouter();

  const isAddAccountModalOpen = useTabStore((s) => s.isAddAccountModalOpen);
  const setAddAccountModalOpen = useTabStore((s) => s.setAddAccountModalOpen);
  const openTab = useTabStore((s) => s.openTab);
  const currentUser = useTabStore((s) => s.currentUser);
  const setPendingPmNavigation = useTabStore((s) => s.setPendingPmNavigation);

  const unreadNotifCount = useNotificationStore((s) => s.unreadCount);
  const shiftPmAlerts = useActiveShiftPmAlerts(Boolean(currentUser));

  useDynamicFavicon(unreadNotifCount);
  const isInOverlapWindow = useShiftSessionStore((s) => s.isInOverlapWindow);
  const activeTechnicians = useShiftSessionStore((s) => s.activeTechnicians);
  const openTeamModal = useShiftSessionStore((s) => s.openTeamModal);
  const openShiftSwitchModal = useShiftSessionStore((s) => s.openShiftSwitchModal);

  const [globalQrScannerOpen, setGlobalQrScannerOpen] = useState(false);
  const [globalQrMachineCode, setGlobalQrMachineCode] = useState<string | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  const { isOnline } = useNetworkStatus();
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const wasOfflineRef = useRef(false);
  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true;
    } else if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      showRealtimeToast('Koneksi internet kembali terhubung.', 'success', 3000);
    }
  }, [isOnline, showRealtimeToast]);

  useEffect(() => {
    preloadCoreModulesOnIdle();
    void useMasterLocationStore.getState().syncFromServer(queryClient);
  }, []);

  useEffect(() => {
    useTableDensityStore.getState().syncForUser(currentUser?.id);
  }, [currentUser?.id]);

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
    <div
      data-workspace-root="true"
      data-scrolled="false"
      className="h-dvh w-full overflow-hidden flex flex-col bg-[var(--theme-canvas)] text-[#0f172a] dark:text-[#f8fafc]"
    >
      {/* Compact Top Application Header (Sticky Glassmorphism) */}
      <header
        data-app-navbar="true"
        className="print:hidden no-print h-11 bg-white/85 dark:bg-[#0b1220]/85 backdrop-blur-md border-b border-slate-200/90 dark:border-slate-800/90 px-3 sm:px-4 flex items-center justify-between gap-2 shrink-0 z-30 min-w-0 transition-shadow duration-150"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-semibold text-xs text-[#0f172a] dark:text-[#f8fafc] truncate">
            MTCCore LBI <span className="text-amber-600 dark:text-[#f59e0b]">·</span>{' '}
            <span className="text-[#475569] dark:text-slate-400 font-normal">
              PT Laukita Bersama Indonesia
            </span>
          </span>
        </div>

        {/* Offline Badge + Command Palette + Jam Shift + PM + Tim Shift + Theme Switcher + Scan QR + Notifikasi + Akun */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {!isOnline && (
            <span
              role="status"
              aria-live="polite"
              title="Koneksi internet terputus. Isian form otomatis tersimpan di draft lokal perangkat ini."
              className="h-7 px-2.5 rounded-full bg-red-600 dark:bg-red-500/90 text-white border border-red-400/60 flex items-center gap-1.5 text-[11px] font-semibold shadow-sm shrink-0"
            >
              <span className="w-2 h-2 rounded-full bg-amber-300 animate-pulse shrink-0" />
              <span>Offline • Mode Draft Lokal</span>
            </span>
          )}

          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            title="Cari cepat menu, aksi, atau mesin (Ctrl+K / Cmd+K)"
            className="luxury-tactile h-8 px-2.5 rounded-lg border bg-slate-50 dark:bg-[#152033] border-slate-200 dark:border-slate-700/70 text-[#475569] dark:text-slate-300 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:border-amber-400/60 flex items-center gap-1.5 cursor-pointer text-[11px] font-medium"
          >
            <FlaticonIcon name="search" size="sm" className="text-amber-700 dark:text-[#f59e0b]" />
            <span className="hidden lg:inline text-slate-500 dark:text-slate-400">Cari...</span>
            <kbd className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 text-[10px] font-mono text-slate-500 dark:text-slate-400 leading-none">
              Ctrl K
            </kbd>
          </button>

          <HeaderShiftClock />

          <button
            type="button"
            onClick={() => {
              startTransition(() => {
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
              });
            }}
            title={
              shiftPmAlerts.count > 0
                ? `${shiftPmAlerts.count} jadwal PM belum dikerjakan (${shiftPmAlerts.todayCount} hari ini, ${shiftPmAlerts.overdueH2Count} overdue H-2 s/d H-1)`
                : 'Outstanding PM (H-2 s/d Hari Ini)'
            }
            className={`luxury-tactile h-8 px-2.5 rounded-lg border flex items-center gap-1.5 cursor-pointer text-[11px] font-medium ${
              shiftPmAlerts.count > 0
                ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/45 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-500/25'
                : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/70 text-[#475569] dark:text-slate-300 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:border-amber-400/60'
            }`}
          >
            <FlaticonIcon
              name="calendar-check"
              variant={shiftPmAlerts.count > 0 ? 'sr' : 'rr'}
              size="sm"
              className={
                shiftPmAlerts.count > 0
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-amber-700 dark:text-[#f59e0b]'
              }
            />
            <span>PM</span>
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold tabular-nums leading-none ${
                shiftPmAlerts.count > 0
                  ? 'bg-rose-600 text-white badge-soft-pulse'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              {shiftPmAlerts.count}
            </span>
          </button>

          <button
            type="button"
            onClick={() => openTeamModal(true)}
            title="Tim Teknisi Shift Aktif"
            className="luxury-tactile h-8 px-2.5 rounded-lg border bg-sky-50 dark:bg-[#152033] border-sky-200 dark:border-[#38bdf8]/35 text-sky-700 dark:text-[#38bdf8] hover:bg-sky-100 dark:hover:bg-[#1e293b] flex items-center gap-1.5 cursor-pointer text-[11px] font-medium"
          >
            <FlaticonIcon name="users" size="sm" />
            <span className="hidden sm:inline">Tim Shift</span>
            <span className="px-1.5 py-0.5 rounded bg-sky-600/10 dark:bg-[#38bdf8]/15 text-[10px] font-mono tabular-nums leading-none">
              {activeTechnicians.length}
            </span>
          </button>

          {isInOverlapWindow && (
            <button
              type="button"
              onClick={openShiftSwitchModal}
              title="Zona Irisan 30 Menit: Ganti Shift"
              className="luxury-tactile h-8 px-2.5 rounded-lg border bg-amber-100 dark:bg-[#f59e0b]/20 border-amber-400 dark:border-[#f59e0b]/60 text-amber-800 dark:text-[#f59e0b] hover:bg-amber-200 dark:hover:bg-[#f59e0b]/30 flex items-center gap-1.5 cursor-pointer text-[11px] font-semibold"
            >
              <FlaticonIcon name="clock" variant="sr" size="sm" />
              <span>Ganti Shift</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setGlobalQrScannerOpen(true)}
            title="Scan QR Mesin / Sparepart"
            className="luxury-tactile h-8 px-2.5 rounded-lg border bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/70 text-amber-700 dark:text-[#f59e0b] hover:border-amber-400/60 hover:bg-slate-50 dark:hover:bg-[#1e293b] flex items-center gap-1.5 cursor-pointer text-[11px] font-medium"
          >
            <FlaticonIcon name="barcode-read" size="md" />
            <span className="hidden md:inline">Scan QR</span>
          </button>

          <ThemeSwitcher />
          <NotificationBell />
          <AccountMenu />
        </div>
      </header>

      {/* Auto-Prompt Konfirmasi / Ganti Active PIC Saat Masuk Shift Baru */}
      <ActivePicShiftPrompt />

      {/* Top Bar Banner Draft Shift */}
      <ShiftDraftBanner />

      {/* Modal Jam Irisan 30m, Pilih Tim Shift, & Hard Cutoff */}
      <ShiftGateModal />

      {/* Main MDI Area */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <SidebarPopover />
        <WorkspaceTabs />
      </div>

      {/* Modal Tambah Akun Tanpa Logout */}
      {isAddAccountModalOpen && (
        <LoginScreen isModalMode onCloseModal={() => setAddAccountModalOpen(false)} />
      )}

      {/* Command Palette Global (Ctrl+K / Cmd+K) */}
      <CommandPalette
        open={commandPaletteOpen}
        onOpenChange={setCommandPaletteOpen}
        onOpenQrScanner={() => setGlobalQrScannerOpen(true)}
      />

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
              title: '1. Sparepart',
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
        <div className="fixed inset-0 z-[110] bg-slate-900/50 dark:bg-black/80 backdrop-blur-xs overflow-y-auto p-4 flex items-start justify-center">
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
  useThemeSystemListener();
  useUploadBeforeUnloadGuard();
  const qc = useQueryClient();

  // Auto-cleanup draft lokal & foto IndexedDB berumur > 14 hari + tangkap deep-link pra-login sekali saat start
  useEffect(() => {
    capturePendingDeepLinkIfPresent();
    void cleanupExpiredDrafts(14);
  }, []);
  const currentUser = useTabStore((s) => s.currentUser);
  const syncAuthenticatedUser = useTabStore((s) => s.syncAuthenticatedUser);
  const logoutCurrent = useTabStore((s) => s.logoutCurrent);

  const [authChecking, setAuthChecking] = useState(true);
  const [qrRoute, setQrRoute] = useState(() => readInitialQrRoute());
  const [publicPmQrRoute] = useState(() => readInitialPublicPmQrRoute());
  const [pmChecklistRoute] = useState(() => readInitialPmChecklistRoute());

  const forceRedirectToLogin = useCallback(async () => {
    useNotificationStore.getState().reset();
    useQueryCacheStore.getState().clearAll();
    logoutCurrent();
    qc.clear();
  }, [logoutCurrent, qc]);

  const validateSession = useCallback(async () => {
    try {
      const {
        data: { session },
        error: sessionErr,
      } = await supabase.auth.getSession();
      if (sessionErr || !session) {
        if (sessionErr) console.error('[Auth] getSession error:', sessionErr);
        await forceRedirectToLogin();
        return;
      }

      const {
        data: { user },
        error: userErr,
      } = await supabase.auth.getUser();
      if (userErr || !user) {
        console.error('[Auth] getUser error:', userErr);
        await supabase.auth.signOut();
        await forceRedirectToLogin();
        return;
      }

      const { profile, errorMessage } = await fetchVerifiedUserProfile(user.id, user.email);
      if (!profile || profile.is_active === false) {
        console.error(
          '[Auth] Validasi profil gagal, auto-logout:',
          errorMessage || 'Profil tidak aktif/tidak ada'
        );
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

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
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

  if (publicPmQrRoute.active) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen w-screen bg-[#f8fafc] dark:bg-[#0f172a] flex items-center justify-center p-4">
            <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/70 px-6 py-5 w-full max-w-xs space-y-2">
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
      <div className="min-h-screen w-screen bg-[#f8fafc] dark:bg-[#0f172a] flex items-center justify-center p-4">
        <div
          role="status"
          aria-label="Memvalidasi sesi"
          className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/70 px-6 py-5 shadow-xs w-full max-w-xs space-y-3"
        >
          <div className="flex items-center gap-2.5">
            <SkeletonBlock className="w-8 h-8 rounded-lg shrink-0" />
            <div className="flex-1 space-y-1.5">
              <SkeletonBlock className="h-3 w-3/4" />
              <SkeletonBlock className="h-2.5 w-1/2" />
            </div>
          </div>
          <p className="text-[11px] font-medium text-[#475569] dark:text-slate-400">
            Memvalidasi sesi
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
              <div className="min-h-screen w-screen bg-[#f8fafc] dark:bg-[#0f172a] flex items-center justify-center p-4">
                <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/70 px-6 py-5 w-full max-w-xs space-y-2">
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
        <VersionUpdateToast />
        <ImageLightbox />
        <WorkspaceShell />
      </QueryClientProvider>
    </MotionConfig>
  );
}
