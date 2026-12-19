import React, { useEffect, useState } from 'react';
import {
  useFactorySecurityConfig,
  useSaveFactorySecurityConfig,
} from '../../../hooks/useShiftSecurityQueries';
import {
  fetchSecurityIpCheck,
  normalizeIpString,
  type GeofenceZone,
} from '../../../utils/deviceAndLocationGuard';
import { useTabStore } from '../../../stores/useTabStore';
import { isSuperAdmin } from '../../../lib/rbac';
import { getErrorMessage } from '../../../lib/supabase';
import { FlaticonIcon } from '../../../components/ui/FlaticonIcon';
import { TactileButton } from '../../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../../components/ui/StatusBadge';

export const WifiGeofenceSecurityPanel: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const allowed = isSuperAdmin(currentUser?.role);

  const { data: config, isLoading } = useFactorySecurityConfig();
  const saveMut = useSaveFactorySecurityConfig();

  const [enforceDevice, setEnforceDevice] = useState(true);
  const [enforceIp, setEnforceIp] = useState(true);
  const [enforceGeo, setEnforceGeo] = useState(true);
  const [ips, setIps] = useState<string[]>([]);
  const [zones, setZones] = useState<GeofenceZone[]>([]);
  const [newIpInput, setNewIpInput] = useState('');
  const [detectingIp, setDetectingIp] = useState(false);
  const [detectingGpsZoneId, setDetectingGpsZoneId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!config) return;
    setEnforceDevice(config.enforce_device_lock);
    setEnforceIp(config.enforce_ip_whitelist);
    setEnforceGeo(config.enforce_geofencing);
    setIps(config.allowed_public_ips);
    setZones(config.geofence_zones);
  }, [config]);

  if (!allowed) {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#152033] border border-red-500/35 p-6 text-xs text-red-700 dark:text-red-300">
        Akses ditolak. Pengaturan WiFi Kantor &amp; Peta Geofencing hanya dapat diakses oleh Super Admin.
      </div>
    );
  }

  const handleToggleSwitch = async (
    key: 'enforce_device_lock' | 'enforce_ip_whitelist' | 'enforce_geofencing',
    nextVal: boolean
  ) => {
    if (key === 'enforce_device_lock') setEnforceDevice(nextVal);
    if (key === 'enforce_ip_whitelist') setEnforceIp(nextVal);
    if (key === 'enforce_geofencing') setEnforceGeo(nextVal);
    setFeedback(null);
    try {
      await saveMut.mutateAsync({ [key]: nextVal });
      setFeedback('Status saklar keamanan diperbarui secara real-time ke seluruh sesi aktif.');
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal mengubah saklar keamanan.'));
    }
  };

  const handleGrabMyCurrentIp = async () => {
    setDetectingIp(true);
    setFeedback(null);
    try {
      const res = await fetchSecurityIpCheck(ips);
      if (!res.ip || res.ip === 'unknown') {
        alert('Gagal mendeteksi IP Public saat ini.');
        return;
      }
      const cleanIp = normalizeIpString(res.ip);
      if (ips.includes(cleanIp)) {
        setFeedback(`IP saat ini (${cleanIp}) sudah ada dalam daftar whitelist.`);
        return;
      }
      const nextIps = [...ips, cleanIp];
      setIps(nextIps);
      await saveMut.mutateAsync({ allowed_public_ips: nextIps });
      setFeedback(`IP saat ini (${cleanIp}) berhasil diambil & ditambahkan ke whitelist WiFi Pabrik.`);
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal menambahkan IP saat ini.'));
    } finally {
      setDetectingIp(false);
    }
  };

  const handleAddManualIp = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeIpString(newIpInput);
    if (!clean) return;
    if (ips.includes(clean)) {
      setNewIpInput('');
      return;
    }
    const nextIps = [...ips, clean];
    setIps(nextIps);
    setNewIpInput('');
    try {
      await saveMut.mutateAsync({ allowed_public_ips: nextIps });
      setFeedback(`IP ${clean} ditambahkan.`);
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal menyimpan IP whitelist.'));
    }
  };

  const handleRemoveIp = async (targetIp: string) => {
    const nextIps = ips.filter((x) => x !== targetIp);
    setIps(nextIps);
    try {
      await saveMut.mutateAsync({ allowed_public_ips: nextIps });
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal menghapus IP.'));
    }
  };

  const handleUpdateZoneField = (
    zoneId: string,
    patch: Partial<GeofenceZone>
  ) => {
    setZones((prev) =>
      prev.map((z) => (z.id === zoneId ? { ...z, ...patch } : z))
    );
  };

  const handleCaptureZoneGps = (zoneId: string) => {
    if (!navigator.geolocation) {
      alert('Browser tidak mendukung GPS.');
      return;
    }
    setDetectingGpsZoneId(zoneId);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        handleUpdateZoneField(zoneId, {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        setDetectingGpsZoneId(null);
      },
      (err) => {
        alert('Gagal membaca koordinat GPS: ' + err.message);
        setDetectingGpsZoneId(null);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handleSaveZones = async () => {
    setFeedback(null);
    try {
      await saveMut.mutateAsync({ geofence_zones: zones });
      setFeedback('Koordinat dan radius Geofencing LBI 1 & LBI 2 berhasil disimpan.');
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal menyimpan konfigurasi Geofencing.'));
    }
  };

  const anyLockDisabled = !enforceDevice || !enforceIp || !enforceGeo;

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-700 dark:text-[#38bdf8]">
            Sub-Menu 4 · Kontrol Jaringan &amp; Lokasi Pabrik
          </span>
          <h2 className="text-lg font-bold text-[#0f172a] dark:text-[#f8fafc] mt-0.5">
            WiFi Kantor &amp; Peta Geofencing
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
            Atur 3 saklar pengaman independen untuk Teknisi, IP Public WiFi Gateway, dan Radius Peta LBI 1 &amp; LBI 2.
          </p>
        </div>
        {isLoading && <StatusBadge tone="waspada" label="Memuat Konfigurasi..." />}
      </div>

      {anyLockDisabled && (
        <div className="rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/70 dark:border-[#f59e0b]/50 px-4 py-3 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
          <FlaticonIcon name="triangle-warning" variant="sr" size="md" className="text-amber-700 dark:text-[#f59e0b] shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-amber-700 dark:text-[#f59e0b]">
              Peringatan Mode Testing / Longgar Aktif
            </p>
            <p className="mt-0.5 text-amber-900 dark:text-amber-100/90">
              Satu atau lebih kunci keamanan teknisi sedang dimatikan. Aktifkan kembali sebelum operasi produksi penuh agar keamanan lokasi &amp; perangkat tetap terjaga.
            </p>
          </div>
        </div>
      )}

      {feedback && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/35 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="underline font-semibold cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {/* 3 SAKLAR INDEPENDEN */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          {
            key: 'enforce_device_lock' as const,
            title: 'Kunci Perangkat Teknisi',
            desc: 'Wajib terdaftar & APPROVED di Sub-Menu 1.',
            value: enforceDevice,
          },
          {
            key: 'enforce_ip_whitelist' as const,
            title: 'Kunci IP WiFi Pabrik',
            desc: 'Wajib menggunakan IP Gateway WiFi LBI 1 / LBI 2.',
            value: enforceIp,
          },
          {
            key: 'enforce_geofencing' as const,
            title: 'Kunci Radius Peta Geofencing',
            desc: 'Wajib berada di radius GPS LBI 1 / LBI 2 (+ anti-Fake GPS).',
            value: enforceGeo,
          },
        ].map((sw) => (
          <div
            key={sw.key}
            className={`rounded-2xl border p-4 flex items-start justify-between gap-3 ${
              sw.value
                ? 'bg-white dark:bg-[#152033] border-emerald-500/35'
                : 'bg-white dark:bg-[#152033] border-amber-400/70 dark:border-[#f59e0b]/50'
            }`}
          >
            <div className="space-y-1">
              <p className="text-xs font-bold text-[#0f172a] dark:text-[#f8fafc]">{sw.title}</p>
              <p className="text-[11px] text-[#475569] dark:text-slate-400">{sw.desc}</p>
              <StatusBadge
                tone={sw.value ? 'normal' : 'waspada'}
                dot
                label={sw.value ? 'ON (Aktif)' : 'OFF (Dimatikan)'}
              />
            </div>
            <button
              type="button"
              disabled={saveMut.isPending}
              onClick={() => void handleToggleSwitch(sw.key, !sw.value)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer shrink-0 border transition-colors ${
                sw.value
                  ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/30'
                  : 'bg-[#f59e0b] border-[#f59e0b] text-[#0f172a] hover:bg-amber-400'
              }`}
            >
              {sw.value ? 'Matikan' : 'Aktifkan'}
            </button>
          </div>
        ))}
      </div>

      {/* IP PUBLIC GATEWAY WIFI PABRIK */}
      <div className="rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#0f172a] dark:text-[#f8fafc]">
              Daftar IP Public Gateway WiFi Pabrik
            </h3>
            <p className="text-xs text-[#475569] dark:text-slate-400">
              Hanya koneksi dari IP Public berikut yang diizinkan jika Kunci IP WiFi Pabrik ON.
            </p>
          </div>
          <div className="flex flex-col items-start sm:items-end gap-1.5">
            <TactileButton
              variant="gold"
              disabled={detectingIp || saveMut.isPending}
              onClick={() => void handleGrabMyCurrentIp()}
              icon="plus"
              iconVariant="sr"
              className="px-4 py-2 text-xs font-bold"
            >
              {detectingIp
                ? 'Mendeteksi IP...'
                : 'Ambil & Tambahkan IP Saya Saat Ini'}
            </TactileButton>
            <p className="text-[11px] text-[#f59e0b]/90 max-w-md sm:text-right leading-snug flex items-start gap-1.5">
              <FlaticonIcon name="triangle-warning" variant="sr" size="xs" className="shrink-0 mt-0.5 text-amber-700 dark:text-[#f59e0b]" />
              <span>
                Pastikan perangkat sedang terhubung ke WiFi Pabrik LBI (bukan Data Seluler/Hotspot, karena IP Data Seluler bersifat dinamis dan selalu berubah-ubah).
              </span>
            </p>
          </div>
        </div>

        <form onSubmit={handleAddManualIp} className="flex flex-wrap gap-2">
          <input
            type="text"
            value={newIpInput}
            onChange={(e) => setNewIpInput(e.target.value)}
            placeholder="Tambah IP Public manual (mis: 103.123.45.67)"
            className="luxury-input flex-1 min-w-[220px] px-3 py-2 rounded-xl text-xs font-mono"
          />
          <TactileButton type="submit" variant="obsidian" icon="plus" className="px-4 py-2 text-xs">
            Tambah IP
          </TactileButton>
        </form>

        <div className="flex flex-wrap gap-2">
          {ips.length === 0 ? (
            <p className="text-xs text-[#475569] dark:text-slate-400">
              Belum ada IP Public WiFi Pabrik terdaftar.
            </p>
          ) : (
            ips.map((ip) => (
              <div
                key={ip}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-sky-300 dark:border-[#38bdf8]/45 text-xs font-mono text-sky-700 dark:text-[#38bdf8]"
              >
                <span>{ip}</span>
                <button
                  type="button"
                  onClick={() => void handleRemoveIp(ip)}
                  aria-label={`Hapus IP ${ip}`}
                  className="text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 cursor-pointer"
                >
                  <FlaticonIcon name="cross-small" size="xs" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* KOORDINAT & RADIUS GEOFENCING LBI 1 & LBI 2 */}
      <div className="rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#0f172a] dark:text-[#f8fafc]">
              Koordinat &amp; Radius Peta Geofencing (LBI 1 &amp; LBI 2)
            </h3>
            <p className="text-xs text-[#475569] dark:text-slate-400">
              Tentukan titik tengah koordinat pabrik dan batas radius toleransi dalam satuan meter.
            </p>
          </div>
          <TactileButton
            variant="gold"
            disabled={saveMut.isPending}
            onClick={() => void handleSaveZones()}
            icon="disk"
            iconVariant="sr"
            className="px-4 py-2 text-xs font-bold"
          >
            Simpan Zona Geofencing
          </TactileButton>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {zones.map((z) => (
            <div
              key={z.id}
              className="rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={z.name}
                  onChange={(e) => handleUpdateZoneField(z.id, { name: e.target.value })}
                  className="luxury-input px-3 py-1.5 rounded-lg text-xs font-bold flex-1"
                />
                <button
                  type="button"
                  disabled={detectingGpsZoneId === z.id}
                  onClick={() => handleCaptureZoneGps(z.id)}
                  className="px-2.5 py-1.5 rounded-lg bg-sky-50 dark:bg-[#38bdf8]/15 border border-sky-300 dark:border-[#38bdf8]/45 text-sky-700 dark:text-[#38bdf8] text-[11px] font-semibold cursor-pointer shrink-0"
                >
                  {detectingGpsZoneId === z.id ? 'Membaca GPS...' : 'Ambil GPS Saya'}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[10px] text-[#475569] dark:text-slate-400 block mb-1">Latitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    value={z.lat}
                    onChange={(e) =>
                      handleUpdateZoneField(z.id, { lat: Number(e.target.value) || 0 })
                    }
                    className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-[#475569] dark:text-slate-400 block mb-1">Longitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    value={z.lng}
                    onChange={(e) =>
                      handleUpdateZoneField(z.id, { lng: Number(e.target.value) || 0 })
                    }
                    className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-[#475569] dark:text-slate-400 block mb-1">Radius (m)</label>
                  <input
                    type="number"
                    min={20}
                    max={5000}
                    value={z.radius_meters}
                    onChange={(e) =>
                      handleUpdateZoneField(z.id, {
                        radius_meters: Math.max(20, Number(e.target.value) || 150),
                      })
                    }
                    className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs font-mono tabular-nums"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
