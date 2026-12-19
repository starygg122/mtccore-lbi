import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase, getErrorMessage } from '../../lib/supabase';
import { useTabStore } from '../../stores/useTabStore';
import { useQueryCacheStore } from '../../stores/useQueryCacheStore';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import {
  fetchSecurityIpCheck,
  formatWibDateTimeLabel,
  getDeviceMetadataSummary,
  getOrCreateDeviceToken,
  isSecurityGateBypassedRole,
  verifyGeofenceLocation,
  type GeofenceZone,
  type GpsCoordsPayload,
} from '../../utils/deviceAndLocationGuard';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';
import { StatusBadge } from '../ui/StatusBadge';
import { SkeletonBlock } from '../ui/SkeletonShimmer';

interface SecurityConfigRow {
  id: number;
  enforce_device_lock: boolean;
  enforce_ip_whitelist: boolean;
  enforce_geofencing: boolean;
  allowed_public_ips: string[];
  geofence_zones: GeofenceZone[];
}

interface RegisteredDeviceRow {
  id: string;
  device_token: string;
  device_label: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
  approved_at: string | null;
  rejected_at: string | null;
  suspended_at: string | null;
  requested_by_email: string | null;
}

interface GateEvalState {
  loading: boolean;
  passed: boolean;
  deviceToken: string;
  deviceRow: RegisteredDeviceRow | null;
  deviceCheckOk: boolean;
  deviceBlockReason: string;
  assignmentOk: boolean;
  ipCheckOk: boolean;
  detectedIp: string;
  ipBlockReason: string;
  gpsCheckOk: boolean;
  gpsCoords: GpsCoordsPayload | null;
  gpsBlockReason: string;
  suspectedFakeGps: boolean;
  config: SecurityConfigRow | null;
}

const DEFAULT_CONFIG: SecurityConfigRow = {
  id: 1,
  enforce_device_lock: true,
  enforce_ip_whitelist: true,
  enforce_geofencing: true,
  allowed_public_ips: [],
  geofence_zones: [],
};

export const TechnicianFullAccessGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const qc = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const logoutCurrent = useTabStore((s) => s.logoutCurrent);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const resetShiftSession = useShiftSessionStore((s) => s.resetShiftSession);

  const isBypassed = isSecurityGateBypassedRole(currentUser?.role);

  const [evalState, setEvalState] = useState<GateEvalState>({
    loading: !isBypassed,
    passed: isBypassed,
    deviceToken: '',
    deviceRow: null,
    deviceCheckOk: false,
    deviceBlockReason: '',
    assignmentOk: true,
    ipCheckOk: false,
    detectedIp: '...',
    ipBlockReason: '',
    gpsCheckOk: false,
    gpsCoords: null,
    gpsBlockReason: '',
    suspectedFakeGps: false,
    config: null,
  });

  const [requesting, setRequesting] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [approvalNotice, setApprovalNotice] = useState<string | null>(null);

  const passedRef = useRef(false);
  const deviceIdRef = useRef<string | null>(null);
  const deviceTokenRef = useRef<string>('');
  const latestNetRef = useRef<{ ip: string; gps: GpsCoordsPayload | null }>({
    ip: '',
    gps: null,
  });
  const prevStatusRef = useRef<string | null>(null);
  const prevToggleRef = useRef<{ ip: boolean; geo: boolean } | null>(null);
  const loggedKeysRef = useRef<Set<string>>(new Set());
  const lastRuntimeCheckMsRef = useRef<number>(0);
  const isCheckingRef = useRef<boolean>(false);

  const forceLogoutNow = useCallback(
    async (reasonToast?: string) => {
      try {
        await supabase.auth.signOut();
      } catch {
        // ignore signOut failure
      }
      resetShiftSession();
      useQueryCacheStore.getState().clearAll();
      logoutCurrent();
      qc.clear();
      if (reasonToast) {
        showRealtimeToast(reasonToast, 'danger', 5000);
      }
    },
    [logoutCurrent, qc, resetShiftSession, showRealtimeToast]
  );

  const writeAccessLogOnce = useCallback(
    async (
      token: string,
      ip: string,
      gps: GpsCoordsPayload | null,
      statusTag: string
    ) => {
      const logKey = `${currentUser?.auth_user_id || currentUser?.id}:${token}:${statusTag}`;
      if (loggedKeysRef.current.has(logKey)) return;
      loggedKeysRef.current.add(logKey);
      try {
        await supabase.rpc('rpc_log_device_access', {
          p_device_token: token,
          p_ip_address: ip || '',
          p_gps_coords: gps ? (gps as unknown as Record<string, unknown>) : null,
          p_user_agent: getDeviceMetadataSummary(),
          p_access_status: statusTag,
        });
      } catch {
        // Jangan gagalkan UI bila log gagal
      }
    },
    [currentUser?.auth_user_id, currentUser?.id]
  );

  const runFullSecurityCheck = useCallback(
    async (
      trigger: 'initial' | 'manual' | 'toggle_on' | 'toggle_off' | 'config_update' | 'focus_or_route' = 'initial'
    ) => {
      if (!currentUser || isSecurityGateBypassedRole(currentUser.role)) {
        passedRef.current = true;
        setEvalState((prev) => ({ ...prev, loading: false, passed: true }));
        return;
      }

      if (isCheckingRef.current && trigger === 'focus_or_route') {
        return;
      }
      isCheckingRef.current = true;

      const isInitialOrManual = trigger === 'initial' || trigger === 'manual';
      if (isInitialOrManual) {
        setEvalState((prev) => ({ ...prev, loading: true }));
      }
      setRequestError(null);

      try {
        const token = await getOrCreateDeviceToken();
        deviceTokenRef.current = token;

        const [{ data: cfgData }, { data: devData }, authResp] = await Promise.all([
          supabase.from('factory_security_config').select('*').eq('id', 1).maybeSingle(),
          supabase
            .from('registered_devices')
            .select('id, device_token, device_label, status, approved_at, rejected_at, suspended_at, requested_by_email')
            .eq('device_token', token)
            .maybeSingle(),
          supabase.auth.getUser(),
        ]);

        const cfg: SecurityConfigRow = cfgData
          ? {
              id: 1,
              enforce_device_lock: cfgData.enforce_device_lock !== false,
              enforce_ip_whitelist: cfgData.enforce_ip_whitelist !== false,
              enforce_geofencing: cfgData.enforce_geofencing !== false,
              allowed_public_ips: Array.isArray(cfgData.allowed_public_ips)
                ? cfgData.allowed_public_ips
                : [],
              geofence_zones: Array.isArray(cfgData.geofence_zones)
                ? (cfgData.geofence_zones as GeofenceZone[])
                : [],
            }
          : DEFAULT_CONFIG;

        const dev = (devData as RegisteredDeviceRow | null) || null;
        deviceIdRef.current = dev?.id || null;
        const authUserId = currentUser.auth_user_id || authResp.data.user?.id || '';

        // 1. Cek Assignment Perangkat di user_allowed_devices
        let assignmentOk = true;
        let assignmentReason = '';
        if (cfg.enforce_device_lock && dev && dev.status === 'APPROVED' && authUserId) {
          const { data: allowedRows } = await supabase
            .from('user_allowed_devices')
            .select('device_id')
            .eq('user_id', authUserId);

          if (allowedRows && allowedRows.length > 0) {
            const matched = allowedRows.some((r) => r.device_id === dev.id);
            if (!matched) {
              assignmentOk = false;
              assignmentReason =
                'Akun Anda hanya diizinkan login pada perangkat spesifik yang telah ditetapkan oleh Super Admin.';
            }
          }
        }

        // 2. Evaluasi Device Lock
        let deviceCheckOk = true;
        let deviceBlockReason = '';
        if (cfg.enforce_device_lock) {
          if (!dev) {
            deviceCheckOk = false;
            deviceBlockReason = 'Perangkat ini belum terdaftar pada sistem keamanan MTCCore LBI.';
          } else if (dev.status === 'PENDING') {
            deviceCheckOk = false;
            deviceBlockReason = 'Mohon tunggu, proses request 1x24 jam. Terima kasih.';
          } else if (dev.status === 'REJECTED') {
            deviceCheckOk = false;
            deviceBlockReason =
              'Pengajuan perangkat sebelumnya ditolak oleh Super Admin. Anda dapat mengajukan ulang pendaftaran perangkat ini.';
          } else if (dev.status === 'SUSPENDED') {
            deviceCheckOk = false;
            deviceBlockReason =
              'Perangkat ini telah dinonaktifkan (SUSPENDED) oleh Super Admin.';
          } else if (!assignmentOk) {
            deviceCheckOk = false;
            deviceBlockReason = assignmentReason;
          }
        }

        // Jika perangkat sudah masuk workspace lalu DIHAPUS, di-SUSPEND, atau dicabut assignment-nya -> Force Logout
        if (
          passedRef.current &&
          cfg.enforce_device_lock &&
          (!dev || dev.status === 'SUSPENDED' || !assignmentOk)
        ) {
          passedRef.current = false;
          const reasonTag = !dev ? 'FORCE_LOGOUT_DEVICE_DELETED' : 'FORCE_LOGOUT_SUSPENDED';
          await writeAccessLogOnce(token, '', null, reasonTag);
          await forceLogoutNow(
            !dev
              ? 'Perangkat Anda telah dihapus dari sistem oleh Super Admin. Silakan login kembali dan ajukan pendaftaran perangkat.'
              : 'Akses perangkat ini dinonaktifkan oleh Super Admin. Sesi otomatis dihentikan.'
          );
          return;
        }

        // 3. Evaluasi IP WiFi Pabrik
        const ipRes = await fetchSecurityIpCheck(cfg.allowed_public_ips);
        let ipCheckOk = true;
        let ipBlockReason = '';
        if (cfg.enforce_ip_whitelist) {
          if (cfg.allowed_public_ips.length === 0) {
            ipCheckOk = false;
            ipBlockReason =
              'Daftar IP Public WiFi Pabrik belum dikonfigurasi oleh Super Admin.';
          } else if (!ipRes.isIpAllowed) {
            ipCheckOk = false;
            ipBlockReason = `IP jaringan Anda (${ipRes.ip}) tidak terdaftar dalam WiFi Pabrik LBI 1 / LBI 2.`;
          }
        }

        // 4. Evaluasi Geofencing Maps & Anti-Fake GPS
        let gpsCheckOk = true;
        let gpsCoords: GpsCoordsPayload | null = null;
        let gpsBlockReason = '';
        let suspectedFakeGps = false;

        if (cfg.enforce_geofencing) {
          const geoRes = await verifyGeofenceLocation(cfg.geofence_zones);
          gpsCheckOk = geoRes.allowed;
          gpsCoords = geoRes.coords;
          gpsBlockReason = geoRes.reason;
          suspectedFakeGps = geoRes.suspectedFakeGps;
        }

        // Deteksi transisi PENDING -> APPROVED untuk menampilkan notifikasi konfirmasi resmi
        if (
          prevStatusRef.current === 'PENDING' &&
          dev?.status === 'APPROVED' &&
          assignmentOk
        ) {
          const registeredWhen = formatWibDateTimeLabel(dev.approved_at);
          setApprovalNotice(
            `Perangkat Terdaftar: Akun Teknisi pada perangkat ini resmi didaftarkan pada ${registeredWhen}. Sewaktu-waktu akses dapat dinonaktifkan oleh Super Admin apabila terjadi pelanggaran atau pergantian unit.`
          );
        }
        prevStatusRef.current = dev?.status || 'UNREGISTERED';
        prevToggleRef.current = {
          ip: cfg.enforce_ip_whitelist,
          geo: cfg.enforce_geofencing,
        };

        const allPassed = deviceCheckOk && ipCheckOk && gpsCheckOk;
        const wasPassed = passedRef.current;

        // KONDISI A: User sedang berada di dalam workspace, lalu validasi ulang GAGAL -> Force Logout instan!
        if (wasPassed && !allPassed) {
          passedRef.current = false;
          const failTag = !deviceCheckOk
            ? `FORCE_LOGOUT_DEVICE_${dev?.status || 'UNREGISTERED'}`
            : !ipCheckOk
            ? 'FORCE_LOGOUT_IP_WIFI'
            : suspectedFakeGps
            ? 'FORCE_LOGOUT_FAKE_GPS'
            : 'FORCE_LOGOUT_GEOFENCE';
          await writeAccessLogOnce(token, ipRes.ip, gpsCoords, failTag);
          await forceLogoutNow(
            trigger === 'focus_or_route'
              ? 'Akses Dihentikan: Jaringan atau lokasi Anda saat ini berada di luar WiFi Pabrik & Radius Peta LBI.'
              : 'Akses Dihentikan: Mode keamanan WiFi Pabrik & Radius Peta telah diaktifkan, dan posisi/jaringan Anda berada di luar area pabrik LBI.'
          );
          return;
        }

        // KONDISI B & C: User sedang di workspace dan validasi LOLOS saat toggle berubah -> Toast 3 detik
        if (wasPassed && allPassed) {
          if (trigger === 'toggle_on') {
            showRealtimeToast(
              'Info Sistem: Mode validasi WiFi Pabrik & Peta Radius telah diaktifkan kembali.',
              'info',
              3000
            );
          } else if (trigger === 'toggle_off') {
            showRealtimeToast(
              'Info Sistem: Mode validasi WiFi Pabrik & Peta Radius dimatikan oleh Super Admin.',
              'warning',
              3000
            );
          }
        }

        passedRef.current = allPassed;
        lastRuntimeCheckMsRef.current = Date.now();
        latestNetRef.current = { ip: ipRes.ip, gps: gpsCoords };

        setEvalState({
          loading: false,
          passed: allPassed,
          deviceToken: token,
          deviceRow: dev,
          deviceCheckOk,
          deviceBlockReason,
          assignmentOk,
          ipCheckOk,
          detectedIp: ipRes.ip,
          ipBlockReason,
          gpsCheckOk,
          gpsCoords,
          gpsBlockReason,
          suspectedFakeGps,
          config: cfg,
        });

        const logStatus = allPassed
          ? 'ALLOWED'
          : !deviceCheckOk
          ? `BLOCKED_DEVICE_${dev?.status || 'UNREGISTERED'}`
          : !ipCheckOk
          ? 'BLOCKED_IP_WIFI'
          : suspectedFakeGps
          ? 'BLOCKED_FAKE_GPS'
          : 'BLOCKED_GEOFENCE';

        void writeAccessLogOnce(token, ipRes.ip, gpsCoords, logStatus);
      } catch (err) {
        if (passedRef.current) {
          passedRef.current = false;
          await forceLogoutNow(
            'Akses Dihentikan: Gagal memverifikasi keamanan WiFi Pabrik & Radius Peta LBI.'
          );
          return;
        }
        setEvalState((prev) => ({
          ...prev,
          loading: false,
          passed: false,
          deviceBlockReason: getErrorMessage(err, 'Gagal memverifikasi keamanan perangkat.'),
        }));
      } finally {
        isCheckingRef.current = false;
      }
    },
    [currentUser, forceLogoutNow, showRealtimeToast, writeAccessLogOnce]
  );

  useEffect(() => {
    passedRef.current = isBypassed;
    prevStatusRef.current = null;
    prevToggleRef.current = null;
    if (!currentUser || isBypassed) return;
    void runFullSecurityCheck('initial');
  }, [currentUser, isBypassed, runFullSecurityCheck]);

  // Supabase Realtime Listeners untuk perangkat, assignment akun, dan saklar keamanan
  useEffect(() => {
    if (!currentUser || isBypassed) return;

    const channel = supabase
      .channel(`tech-gate-${currentUser.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'registered_devices' },
        (payload) => {
          const newRow = payload.new as Partial<RegisteredDeviceRow> | undefined;
          const oldRow = payload.old as Partial<RegisteredDeviceRow> | undefined;

          if (payload.eventType === 'DELETE') {
            const matchesById =
              Boolean(oldRow?.id) &&
              Boolean(deviceIdRef.current) &&
              oldRow?.id === deviceIdRef.current;
            const matchesByToken =
              Boolean(oldRow?.device_token) &&
              Boolean(deviceTokenRef.current) &&
              oldRow?.device_token === deviceTokenRef.current;
            const unknownIdentity = !oldRow?.id && !oldRow?.device_token;

            if (matchesById || matchesByToken) {
              deviceIdRef.current = null;
              prevStatusRef.current = 'UNREGISTERED';
              if (passedRef.current) {
                passedRef.current = false;
                void writeAccessLogOnce(
                  deviceTokenRef.current,
                  latestNetRef.current.ip,
                  latestNetRef.current.gps,
                  'FORCE_LOGOUT_DEVICE_DELETED'
                );
                void forceLogoutNow(
                  'Perangkat Anda telah dihapus dari sistem oleh Super Admin. Silakan login kembali dan ajukan pendaftaran perangkat.'
                );
                return;
              }

              // Reset instan ke UNREGISTERED agar tombol "Request Daftarkan Perangkat" langsung aktif
              setEvalState((prev) => ({
                ...prev,
                passed: false,
                deviceRow: null,
                deviceCheckOk: false,
                assignmentOk: true,
                deviceBlockReason:
                  'Perangkat ini belum terdaftar pada sistem keamanan MTCCore LBI.',
              }));
              void runFullSecurityCheck('config_update');
              return;
            }

            if (unknownIdentity) {
              void runFullSecurityCheck('config_update');
            }
            return;
          }

          const targetToken = newRow?.device_token || oldRow?.device_token;
          const activeToken = deviceTokenRef.current;
          if (!targetToken || targetToken === activeToken) {
            void runFullSecurityCheck('config_update');
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'user_allowed_devices' },
        () => {
          void runFullSecurityCheck('config_update');
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'factory_security_config' },
        (payload) => {
          const nextRow = payload.new as Partial<SecurityConfigRow>;
          const nextIp = nextRow.enforce_ip_whitelist !== false;
          const nextGeo = nextRow.enforce_geofencing !== false;
          const prev = prevToggleRef.current;

          let trigger: 'toggle_on' | 'toggle_off' | 'config_update' = 'config_update';
          if (prev) {
            const anyTurnedOn = (!prev.ip && nextIp) || (!prev.geo && nextGeo);
            const anyTurnedOff = (prev.ip && !nextIp) || (prev.geo && !nextGeo);
            if (anyTurnedOn) trigger = 'toggle_on';
            else if (anyTurnedOff) trigger = 'toggle_off';
          }

          // Selalu jalankan validasi ulang lengkap secara instan tanpa menunggu refresh halaman
          void runFullSecurityCheck(trigger);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [currentUser, isBypassed, forceLogoutNow, runFullSecurityCheck, writeAccessLogOnce]);

  // Guard pada visibilitychange, window.focus, online, & perpindahan tab/route
  useEffect(() => {
    if (!currentUser || isBypassed) return;

    const triggerFocusReval = () => {
      if (!passedRef.current) return;
      const now = Date.now();
      if (now - lastRuntimeCheckMsRef.current < 3000) return;
      void runFullSecurityCheck('focus_or_route');
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerFocusReval();
      }
    };

    window.addEventListener('focus', triggerFocusReval);
    window.addEventListener('online', triggerFocusReval);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.removeEventListener('focus', triggerFocusReval);
      window.removeEventListener('online', triggerFocusReval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [currentUser, isBypassed, runFullSecurityCheck]);

  useEffect(() => {
    if (!currentUser || isBypassed || !passedRef.current) return;
    const now = Date.now();
    if (now - lastRuntimeCheckMsRef.current < 3000) return;
    void runFullSecurityCheck('focus_or_route');
  }, [activeTabId, currentUser, isBypassed, runFullSecurityCheck]);

  if (!currentUser || isBypassed) {
    return <>{children}</>;
  }

  const handleRequestRegisterDevice = async () => {
    setRequestError(null);
    setRequesting(true);
    try {
      const token = evalState.deviceToken || (await getOrCreateDeviceToken());
      const { error } = await supabase.rpc('rpc_request_device_registration', {
        p_device_token: token,
        p_user_agent: getDeviceMetadataSummary(),
        p_last_ip: evalState.detectedIp !== 'unknown' ? evalState.detectedIp : '',
        p_last_gps: evalState.gpsCoords
          ? (evalState.gpsCoords as unknown as Record<string, unknown>)
          : null,
      });
      if (error) throw error;
      await runFullSecurityCheck('manual');
    } catch (err) {
      setRequestError(getErrorMessage(err, 'Gagal mengajukan pendaftaran perangkat.'));
    } finally {
      setRequesting(false);
    }
  };

  if (evalState.loading) {
    return (
      <div className="min-h-screen w-screen bg-slate-50 dark:bg-[#0f172a] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#152033] border border-amber-400/70 dark:border-[#f59e0b]/50 p-6 space-y-4 shadow-2xl">
          <div className="flex items-center gap-3">
            <SkeletonBlock className="w-10 h-10 rounded-xl shrink-0" />
            <div className="flex-1 space-y-2">
              <SkeletonBlock className="h-3.5 w-3/4" />
              <SkeletonBlock className="h-2.5 w-1/2" />
            </div>
          </div>
          <p className="text-xs text-[#475569] dark:text-slate-400">
            Memverifikasi perangkat operasional, IP gateway WiFi pabrik, dan radius GPS lokasi...
          </p>
        </div>
      </div>
    );
  }

  if (evalState.passed) {
    return (
      <>
        {approvalNotice && (
          <div className="bg-emerald-50 dark:bg-emerald-500/15 border-b border-emerald-500/40 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-emerald-700 dark:text-emerald-300 z-50">
            <div className="flex items-center gap-2">
              <FlaticonIcon name="shield-check" variant="sr" size="md" className="text-emerald-700 dark:text-emerald-400" />
              <span>{approvalNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setApprovalNotice(null)}
              className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer shrink-0"
            >
              Tutup
            </button>
          </div>
        )}
        {children}
      </>
    );
  }

  const devStatus = evalState.deviceRow?.status || 'UNREGISTERED';
  const cfg = evalState.config || DEFAULT_CONFIG;

  return (
    <div className="min-h-screen w-screen bg-slate-50 dark:bg-[#0f172a] text-[#0f172a] dark:text-[#f8fafc] flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#152033] border border-amber-400/70 dark:border-[#f59e0b]/50 shadow-2xl p-6 sm:p-7 space-y-5 my-4">
        {/* Header Gatekeeper */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-700/60 pb-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/70 dark:border-[#f59e0b]/50 flex items-center justify-center text-amber-700 dark:text-[#f59e0b] shrink-0">
              <FlaticonIcon name="lock" variant="sr" size="lg" />
            </div>
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-700 dark:text-[#38bdf8]">
                Security Gatekeeper · Role Teknisi
              </span>
              <h1 className="text-lg sm:text-xl font-bold text-white mt-0.5">
                Akses Terkunci — Verifikasi Lapangan Wajib
              </h1>
              <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
                Akun: <strong className="text-amber-700 dark:text-[#f59e0b]">{currentUser.full_name}</strong> (@
                {currentUser.username})
              </p>
            </div>
          </div>

          <TactileButton
            variant="secondary"
            onClick={() => void forceLogoutNow()}
            icon="sign-out-alt"
            className="px-3.5 py-2 text-xs"
          >
            Keluar Akun
          </TactileButton>
        </div>

        {/* 3 Status Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* 1. Device Lock */}
          <div
            className={`rounded-xl border p-3.5 space-y-2 ${
              evalState.deviceCheckOk
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35'
                : devStatus === 'PENDING'
                ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-500/40'
                : 'bg-red-50 dark:bg-red-500/15 border-red-500/35'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">1. Perangkat</span>
              <StatusBadge
                tone={
                  evalState.deviceCheckOk
                    ? 'normal'
                    : devStatus === 'PENDING'
                    ? 'waspada'
                    : 'kritis'
                }
                dot
                label={cfg.enforce_device_lock ? devStatus : 'BYPASS'}
              />
            </div>
            <p className="font-mono text-[10px] text-sky-700 dark:text-[#38bdf8] break-all">
              {evalState.deviceToken || '-'}
            </p>
            {evalState.deviceRow?.device_label && (
              <p className="text-[11px] font-semibold text-amber-700 dark:text-[#f59e0b]">
                {evalState.deviceRow.device_label}
              </p>
            )}
            <p className="text-[11px] text-[#475569] dark:text-slate-400 leading-snug">
              {evalState.deviceCheckOk
                ? 'Perangkat terdaftar & diizinkan.'
                : evalState.deviceBlockReason}
            </p>
          </div>

          {/* 2. IP WiFi Pabrik */}
          <div
            className={`rounded-xl border p-3.5 space-y-2 ${
              evalState.ipCheckOk
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35'
                : 'bg-red-50 dark:bg-red-500/15 border-red-500/35'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">2. WiFi Pabrik</span>
              <StatusBadge
                tone={evalState.ipCheckOk ? 'normal' : 'kritis'}
                dot
                label={
                  !cfg.enforce_ip_whitelist
                    ? 'NONAKTIF'
                    : evalState.ipCheckOk
                    ? 'TERHUBUNG'
                    : 'DIBLOKIR'
                }
              />
            </div>
            <p className="font-mono text-xs font-semibold text-white tabular-nums">
              {evalState.detectedIp}
            </p>
            <p className="text-[11px] text-[#475569] dark:text-slate-400 leading-snug">
              {evalState.ipCheckOk
                ? cfg.enforce_ip_whitelist
                  ? 'IP WiFi sesuai gateway Pabrik LBI.'
                  : 'Validasi IP WiFi sedang dimatikan Super Admin.'
                : evalState.ipBlockReason}
            </p>
          </div>

          {/* 3. Geofencing GPS */}
          <div
            className={`rounded-xl border p-3.5 space-y-2 ${
              evalState.gpsCheckOk
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35'
                : 'bg-red-50 dark:bg-red-500/15 border-red-500/35'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">3. Radius Peta</span>
              <StatusBadge
                tone={evalState.gpsCheckOk ? 'normal' : 'kritis'}
                dot
                label={
                  !cfg.enforce_geofencing
                    ? 'NONAKTIF'
                    : evalState.gpsCheckOk
                    ? 'DI DALAM'
                    : evalState.suspectedFakeGps
                    ? 'FAKE GPS'
                    : 'DI LUAR'
                }
              />
            </div>
            <p className="font-mono text-[11px] text-sky-700 dark:text-[#38bdf8] tabular-nums">
              {evalState.gpsCoords
                ? `${evalState.gpsCoords.lat}, ${evalState.gpsCoords.lng} (±${evalState.gpsCoords.accuracy}m)`
                : 'Koordinat belum terbaca'}
            </p>
            <p className="text-[11px] text-[#475569] dark:text-slate-400 leading-snug">
              {evalState.gpsCheckOk
                ? cfg.enforce_geofencing
                  ? `${evalState.gpsCoords?.nearest_zone || 'Area LBI'} (${evalState.gpsCoords?.distance_meters ?? 0} m)`
                  : 'Validasi Peta Geofencing sedang dimatikan Super Admin.'
                : evalState.gpsBlockReason}
            </p>
          </div>
        </div>

        {/* Siklus Pendaftaran Perangkat Operasional */}
        {cfg.enforce_device_lock && !evalState.deviceCheckOk && (
          <div className="rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
            {devStatus === 'PENDING' ? (
              <div className="flex items-center gap-3 text-amber-800 dark:text-amber-300">
                <FlaticonIcon name="clock" variant="sr" size="lg" className="shrink-0" />
                <div>
                  <p className="text-sm font-semibold">
                    Mohon tunggu, proses request 1x24 jam. Terima kasih.
                  </p>
                  <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
                    Layar ini akan terbuka otomatis secara real-time begitu Super Admin menyetujui perangkat Anda.
                  </p>
                </div>
              </div>
            ) : devStatus === 'SUSPENDED' ? (
              <div className="flex items-center gap-3 text-red-700 dark:text-red-300">
                <FlaticonIcon name="shield-exclamation" variant="sr" size="lg" className="shrink-0" />
                <div>
                  <p className="text-sm font-semibold">Perangkat Dinonaktifkan (SUSPENDED)</p>
                  <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
                    Hubungi Super Admin untuk mengaktifkan kembali perangkat ini atau gunakan perangkat operasional lain.
                  </p>
                </div>
              </div>
            ) : !evalState.assignmentOk ? (
              <div className="flex items-center gap-3 text-red-700 dark:text-red-300">
                <FlaticonIcon name="shield-exclamation" variant="sr" size="lg" className="shrink-0" />
                <div>
                  <p className="text-sm font-semibold">Perangkat Tidak Ter-Assign ke Akun Anda</p>
                  <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">{evalState.deviceBlockReason}</p>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {devStatus === 'REJECTED' && (
                  <div className="rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-500/35 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                    Catatan: Pengajuan perangkat ini sebelumnya berstatus <strong>Ditolak</strong>. Anda dapat mengajukan ulang pendaftaran perangkat di bawah ini.
                  </div>
                )}

                {requestError && (
                  <div className="rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-500/35 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                    {requestError}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-700 dark:text-slate-300">
                    Daftarkan perangkat HP/tablet operasional ini agar disetujui oleh Super Admin.
                  </p>
                  <TactileButton
                    variant="gold"
                    disabled={requesting}
                    onClick={() => void handleRequestRegisterDevice()}
                    icon="shield-check"
                    iconVariant="sr"
                    className="px-4 py-2.5 text-xs font-bold"
                  >
                    {requesting ? 'Mengirim Request...' : 'Request Daftarkan Perangkat'}
                  </TactileButton>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Footer Cek Ulang */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-200 dark:border-slate-700/60">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Pastikan terhubung WiFi Pabrik LBI 1/LBI 2 dan GPS akurasi tinggi aktif.
          </p>
          <TactileButton
            variant="obsidian"
            onClick={() => void runFullSecurityCheck('manual')}
            icon="refresh"
            className="px-4 py-2 text-xs"
          >
            Periksa Ulang Akses
          </TactileButton>
        </div>
      </div>
    </div>
  );
};
