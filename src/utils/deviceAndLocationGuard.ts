export interface GeofenceZone {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radius_meters: number;
}

export interface GpsCoordsPayload {
  lat: number;
  lng: number;
  accuracy: number;
  timestamp: number;
  nearest_zone?: string;
  distance_meters?: number;
  anti_fake_ok?: boolean;
}

export interface IpSecurityCheckResult {
  ip: string;
  source: string;
  configChecked: boolean;
  enforceIpWhitelist: boolean | null;
  isIpAllowed: boolean;
  serverTimeIso: string;
}

export interface GeofenceCheckResult {
  allowed: boolean;
  coords: GpsCoordsPayload | null;
  nearestZone: GeofenceZone | null;
  distanceMeters: number | null;
  reason: string;
  suspectedFakeGps: boolean;
}

const LOCAL_DEVICE_TOKEN_KEY = 'mtccore_lbi_device_token_v1';
const IDB_NAME = 'mtccore_lbi_security_db';
const IDB_STORE = 'device_meta';
const IDB_TOKEN_KEY = 'device_token';
const LAST_GPS_SAMPLE_KEY = 'mtccore_lbi_last_gps_sample';

const INDONESIAN_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

const BYPASSED_ROLES = new Set([
  'super_admin',
  'admin',
  'supervisor',
  'manager',
  'direksi',
]);

/**
 * Role selain 'teknisi' (secara eksplisit super_admin, admin, supervisor, manager, direksi)
 * melewati seluruh gatekeeper perangkat, IP WiFi, dan Geofencing.
 */
export function isSecurityGateBypassedRole(role?: string | null): boolean {
  if (!role) return false;
  if (BYPASSED_ROLES.has(role)) return true;
  return role !== 'teknisi';
}

export function formatWibDateTimeLabel(isoStr?: string | null): string {
  const dt = isoStr ? new Date(isoStr) : new Date();
  if (Number.isNaN(dt.getTime())) return '-';
  const wib = new Date(dt.getTime() + 7 * 60 * 60 * 1000);
  const dd = String(wib.getUTCDate()).padStart(2, '0');
  const mon = INDONESIAN_MONTHS[wib.getUTCMonth()] || 'Jan';
  const yyyy = wib.getUTCFullYear();
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  const mm = String(wib.getUTCMinutes()).padStart(2, '0');
  return `${dd} ${mon} ${yyyy} ${hh}:${mm} WIB`;
}

function generateUuidToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `DEV-${crypto.randomUUID().toUpperCase()}`;
  }
  const rnd = Math.random().toString(36).slice(2, 10).toUpperCase();
  const ts = Date.now().toString(36).toUpperCase();
  return `DEV-${ts}-${rnd}`;
}

function readIdbToken(): Promise<string | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const store = tx.objectStore(IDB_STORE);
          const getReq = store.get(IDB_TOKEN_KEY);
          getReq.onsuccess = () => {
            const val = typeof getReq.result === 'string' ? getReq.result : null;
            db.close();
            resolve(val);
          };
          getReq.onerror = () => {
            db.close();
            resolve(null);
          };
        } catch {
          db.close();
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function writeIdbToken(token: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(token, IDB_TOKEN_KEY);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        } catch {
          db.close();
          resolve();
        }
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Menghasilkan dan mempertahankan token perangkat persisten di localStorage + IndexedDB.
 */
export async function getOrCreateDeviceToken(): Promise<string> {
  let lsToken: string | null = null;
  try {
    lsToken = localStorage.getItem(LOCAL_DEVICE_TOKEN_KEY);
  } catch {
    lsToken = null;
  }

  const idbToken = await readIdbToken();
  const chosen = (lsToken && lsToken.length >= 8 ? lsToken : null) || (idbToken && idbToken.length >= 8 ? idbToken : null);

  if (chosen) {
    try {
      if (lsToken !== chosen) localStorage.setItem(LOCAL_DEVICE_TOKEN_KEY, chosen);
    } catch {
      // ignore storage quota errors
    }
    if (idbToken !== chosen) {
      await writeIdbToken(chosen);
    }
    return chosen;
  }

  const fresh = generateUuidToken();
  try {
    localStorage.setItem(LOCAL_DEVICE_TOKEN_KEY, fresh);
  } catch {
    // ignore
  }
  await writeIdbToken(fresh);
  return fresh;
}

export function getDeviceMetadataSummary(): string {
  if (typeof navigator === 'undefined') return 'Unknown Device';
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const screenInfo =
    typeof window !== 'undefined' && window.screen
      ? `${window.screen.width}x${window.screen.height}`
      : '';
  return `${ua} | ${platform} | ${screenInfo}`.trim();
}

export function normalizeIpString(ip: string): string {
  const clean = ip.trim();
  if (clean.startsWith('::ffff:')) return clean.slice(7);
  if (clean === '::1') return '127.0.0.1';
  return clean;
}

export async function fetchSecurityIpCheck(
  allowedPublicIps: string[] = []
): Promise<IpSecurityCheckResult> {
  const normalizedAllowed = allowedPublicIps.map(normalizeIpString).filter(Boolean);

  try {
    const resp = await fetch('/api/security-check', {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    const contentType = resp.headers.get('content-type') || '';
    if (resp.ok && contentType.includes('application/json')) {
      const json = (await resp.json()) as {
        ip?: string;
        source?: string;
        configChecked?: boolean;
        enforceIpWhitelist?: boolean | null;
        isIpAllowed?: boolean | null;
        serverTimeIso?: string;
      };
      const ip = normalizeIpString(json.ip || 'unknown');
      const clientCheckAllowed =
        normalizedAllowed.length === 0 ? false : normalizedAllowed.includes(ip);
      const isIpAllowed =
        typeof json.isIpAllowed === 'boolean' ? json.isIpAllowed : clientCheckAllowed;

      return {
        ip,
        source: json.source || 'vercel-api',
        configChecked: Boolean(json.configChecked),
        enforceIpWhitelist: json.enforceIpWhitelist ?? null,
        isIpAllowed,
        serverTimeIso: json.serverTimeIso || new Date().toISOString(),
      };
    }
  } catch {
    // Fallback untuk Vite dev lokal tanpa Vercel serverless function
  }

  try {
    const fallbackResp = await fetch('https://api.ipify.org?format=json', {
      cache: 'no-store',
    });
    if (fallbackResp.ok) {
      const data = (await fallbackResp.json()) as { ip?: string };
      const ip = normalizeIpString(data.ip || 'unknown');
      return {
        ip,
        source: 'ipify-fallback',
        configChecked: false,
        enforceIpWhitelist: null,
        isIpAllowed: normalizedAllowed.length > 0 && normalizedAllowed.includes(ip),
        serverTimeIso: new Date().toISOString(),
      };
    }
  } catch {
    // ignore network failure
  }

  return {
    ip: 'unknown',
    source: 'unavailable',
    configChecked: false,
    enforceIpWhitelist: null,
    isIpAllowed: false,
    serverTimeIso: new Date().toISOString(),
  };
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export async function verifyGeofenceLocation(
  zones: GeofenceZone[]
): Promise<GeofenceCheckResult> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      allowed: false,
      coords: null,
      nearestZone: null,
      distanceMeters: null,
      reason: 'Browser atau perangkat tidak mendukung GPS Geolocation.',
      suspectedFakeGps: false,
    };
  }

  if (!zones || zones.length === 0) {
    return {
      allowed: false,
      coords: null,
      nearestZone: null,
      distanceMeters: null,
      reason: 'Zona geofence pabrik belum dikonfigurasi oleh Super Admin.',
      suspectedFakeGps: false,
    };
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        const ts = pos.timestamp || Date.now();
        const now = Date.now();

        // Anti-Fake GPS heuristic checks
        if (Math.abs(latitude) < 0.0001 && Math.abs(longitude) < 0.0001) {
          resolve({
            allowed: false,
            coords: { lat: latitude, lng: longitude, accuracy, timestamp: ts, anti_fake_ok: false },
            nearestZone: null,
            distanceMeters: null,
            reason: 'Koordinat GPS tidak valid (0,0) — terindikasi lokasi palsu / sensor belum siap.',
            suspectedFakeGps: true,
          });
          return;
        }

        if (accuracy === 0) {
          resolve({
            allowed: false,
            coords: { lat: latitude, lng: longitude, accuracy, timestamp: ts, anti_fake_ok: false },
            nearestZone: null,
            distanceMeters: null,
            reason: 'Akurasi GPS tepat 0 meter (indikasi Mock Location / Fake GPS). Matikan aplikasi Fake GPS.',
            suspectedFakeGps: true,
          });
          return;
        }

        if (Math.abs(now - ts) > 120_000) {
          resolve({
            allowed: false,
            coords: { lat: latitude, lng: longitude, accuracy, timestamp: ts, anti_fake_ok: false },
            nearestZone: null,
            distanceMeters: null,
            reason: 'Timestamp GPS kadaluarsa / tidak sinkron (>120 detik). Muat ulang izin lokasi.',
            suspectedFakeGps: true,
          });
          return;
        }

        if (accuracy > 500) {
          resolve({
            allowed: false,
            coords: { lat: latitude, lng: longitude, accuracy, timestamp: ts, anti_fake_ok: false },
            nearestZone: null,
            distanceMeters: null,
            reason: `Akurasi GPS terlalu rendah (${Math.round(accuracy)} m). Aktifkan High Accuracy GPS & pindah ke area terbuka.`,
            suspectedFakeGps: false,
          });
          return;
        }

        // Cek lompatan koordinat ekstrem (> 500m dalam < 2 detik) sebagai deteksi teleport Mock GPS
        try {
          const prevRaw = sessionStorage.getItem(LAST_GPS_SAMPLE_KEY);
          if (prevRaw) {
            const prev = JSON.parse(prevRaw) as { lat: number; lng: number; time: number };
            const dtSec = (now - prev.time) / 1000;
            const jumpDist = haversineDistanceMeters(prev.lat, prev.lng, latitude, longitude);
            if (dtSec > 0 && dtSec < 2 && jumpDist > 500) {
              resolve({
                allowed: false,
                coords: { lat: latitude, lng: longitude, accuracy, timestamp: ts, anti_fake_ok: false },
                nearestZone: null,
                distanceMeters: null,
                reason: `Terdeteksi lompatan lokasi ekstrem (${jumpDist} m dalam ${dtSec.toFixed(1)} dtk) — indikasi Fake GPS.`,
                suspectedFakeGps: true,
              });
              return;
            }
          }
          sessionStorage.setItem(
            LAST_GPS_SAMPLE_KEY,
            JSON.stringify({ lat: latitude, lng: longitude, time: now })
          );
        } catch {
          // ignore sessionStorage error
        }

        let nearestZone: GeofenceZone | null = null;
        let minDistance = Number.POSITIVE_INFINITY;

        for (const z of zones) {
          const d = haversineDistanceMeters(latitude, longitude, Number(z.lat), Number(z.lng));
          if (d < minDistance) {
            minDistance = d;
            nearestZone = z;
          }
        }

        const withinRadius =
          nearestZone !== null && minDistance <= Math.max(10, Number(nearestZone.radius_meters) || 150);

        const payload: GpsCoordsPayload = {
          lat: Number(latitude.toFixed(6)),
          lng: Number(longitude.toFixed(6)),
          accuracy: Math.round(accuracy),
          timestamp: ts,
          nearest_zone: nearestZone?.name,
          distance_meters: Number.isFinite(minDistance) ? minDistance : undefined,
          anti_fake_ok: true,
        };

        if (!withinRadius) {
          resolve({
            allowed: false,
            coords: payload,
            nearestZone,
            distanceMeters: Number.isFinite(minDistance) ? minDistance : null,
            reason: nearestZone
              ? `Posisi Anda berjarak ${minDistance} m dari ${nearestZone.name} (batas radius ${nearestZone.radius_meters} m).`
              : 'Posisi Anda berada di luar radius pabrik LBI 1 & LBI 2.',
            suspectedFakeGps: false,
          });
          return;
        }

        resolve({
          allowed: true,
          coords: payload,
          nearestZone,
          distanceMeters: minDistance,
          reason: `Terverifikasi di dalam radius ${nearestZone?.name} (${minDistance} m).`,
          suspectedFakeGps: false,
        });
      },
      (err) => {
        let reason = 'Gagal membaca lokasi GPS perangkat.';
        if (err.code === err.PERMISSION_DENIED) {
          reason = 'Izin akses lokasi (GPS) ditolak. Wajib aktifkan izin Lokasi pada browser Anda.';
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          reason = 'Sinyal GPS tidak tersedia. Pastikan layanan Lokasi HP aktif.';
        } else if (err.code === err.TIMEOUT) {
          reason = 'Permintaan sinyal GPS timeout. Silakan coba muat ulang validasi lokasi.';
        }
        resolve({
          allowed: false,
          coords: null,
          nearestZone: null,
          distanceMeters: null,
          reason,
          suspectedFakeGps: false,
        });
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 0,
      }
    );
  });
}
