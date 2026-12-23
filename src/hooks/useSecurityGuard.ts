import { supabase } from '../lib/supabase';
import {
  fetchSecurityIpCheck,
  getOrCreateDeviceToken,
  isSecurityGateBypassedRole,
  verifyGeofenceLocation,
  type GeofenceZone,
} from '../utils/deviceAndLocationGuard';
import { useTabStore } from '../stores/useTabStore';
import { useShiftSessionStore } from '../store/useShiftSessionStore';
import {
  isDeviceOnline,
  isLikelyNetworkError,
  OFFLINE_SUBMIT_SAFE_MESSAGE,
} from './useNetworkStatus';

/**
 * Validasi runtime sebelum eksekusi request simpan data operasional untuk role `teknisi`.
 * Mengembalikan `true` jika aman, atau memicu Force Logout dan mengembalikan `false` jika melanggar.
 */
export async function verifyTechnicianSecurityBeforeSave(): Promise<boolean> {
  const { currentUser, logoutCurrent } = useTabStore.getState();
  if (!currentUser || isSecurityGateBypassedRole(currentUser.role)) {
    return true;
  }

  const { showRealtimeToast, resetShiftSession } = useShiftSessionStore.getState();

  const triggerForceLogout = async (msg: string) => {
    try {
      await supabase.auth.signOut();
    } catch {
      // ignore
    }
    resetShiftSession();
    logoutCurrent();
    showRealtimeToast(msg, 'danger', 5000);
  };

  if (!isDeviceOnline()) {
    showRealtimeToast(OFFLINE_SUBMIT_SAFE_MESSAGE, 'warning', 6000);
    return false;
  }

  try {
    const token = await getOrCreateDeviceToken();
    const [{ data: cfg, error: cfgErr }, { data: dev, error: devErr }] = await Promise.all([
      supabase.from('factory_security_config').select('*').eq('id', 1).maybeSingle(),
      supabase
        .from('registered_devices')
        .select('id, status')
        .eq('device_token', token)
        .maybeSingle(),
    ]);

    if (
      !isDeviceOnline() ||
      (cfgErr && isLikelyNetworkError(cfgErr)) ||
      (devErr && isLikelyNetworkError(devErr))
    ) {
      showRealtimeToast(OFFLINE_SUBMIT_SAFE_MESSAGE, 'warning', 6000);
      return false;
    }

    const enforceDevice = cfg ? cfg.enforce_device_lock !== false : true;
    const enforceIp = cfg ? cfg.enforce_ip_whitelist !== false : true;
    const enforceGeo = cfg ? cfg.enforce_geofencing !== false : true;
    const allowedIps: string[] = Array.isArray(cfg?.allowed_public_ips)
      ? cfg.allowed_public_ips
      : [];
    const zones: GeofenceZone[] = Array.isArray(cfg?.geofence_zones)
      ? (cfg.geofence_zones as GeofenceZone[])
      : [];

    if (enforceDevice && (!dev || dev.status !== 'APPROVED')) {
      await triggerForceLogout(
        'Akses Dihentikan: Perangkat operasional tidak berstatus APPROVED.'
      );
      return false;
    }

    if (enforceDevice && dev && currentUser.auth_user_id) {
      const { data: allowedRows } = await supabase
        .from('user_allowed_devices')
        .select('device_id')
        .eq('user_id', currentUser.auth_user_id);

      if (allowedRows && allowedRows.length > 0 && !allowedRows.some((r) => r.device_id === dev.id)) {
        await triggerForceLogout(
          'Akses Dihentikan: Perangkat ini tidak diizinkan untuk akun Anda.'
        );
        return false;
      }
    }

    if (enforceIp) {
      const ipRes = await fetchSecurityIpCheck(allowedIps);
      if (allowedIps.length === 0 || !ipRes.isIpAllowed) {
        await triggerForceLogout(
          'Akses Dihentikan: Jaringan Anda saat ini berada di luar WiFi Pabrik LBI.'
        );
        return false;
      }
    }

    if (enforceGeo) {
      const geoRes = await verifyGeofenceLocation(zones);
      if (!geoRes.allowed) {
        await triggerForceLogout(
          'Akses Dihentikan: Lokasi GPS Anda berada di luar radius area pabrik LBI.'
        );
        return false;
      }
    }

    return true;
  } catch {
    return true;
  }
}
