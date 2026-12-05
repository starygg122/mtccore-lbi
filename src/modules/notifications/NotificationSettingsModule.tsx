import React, { useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { isAdminOrSuper, isSuperAdmin } from '../../lib/rbac';
import { useTabStore, type UserRole } from '../../stores/useTabStore';
import {
  DEFAULT_NOTIF_ROUTING,
  useAppSettings,
  useDeleteSignaturePreset,
  useSavedSignatures,
  useSaveSignaturePreset,
  useUpsertAppSetting,
  type NotificationRoutingConfig,
} from '../../hooks/useSystemAndNotifQueries';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { SlideOverLayer } from '../../components/layout/SlideOverLayer';
import { SignatureCanvas } from '../../components/ui/SignatureCanvas';
import { LuxuryInput, TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { EmptyState } from '../../components/ui/EmptyState';

type SettingView = 'routing' | 'signatures';

const ROUTING_EVENTS: Array<{
  key: keyof NotificationRoutingConfig;
  label: string;
  desc: string;
}> = [
  { key: 'wo_new', label: 'Work Order Baru / Menunggu Approval', desc: 'Dipicu saat WO baru diajukan dan butuh persetujuan.' },
  { key: 'wo_assigned', label: 'Penugasan Work Order ke Teknisi', desc: 'Dipicu saat Admin menugaskan teknisi pada WO.' },
  { key: 'qr_issue_report', label: 'Laporan Masalah Mesin via Scan QR', desc: 'Dipicu saat pelapor produksi/QC/WH memindai QR mesin.' },
  { key: 'suhu_alarm', label: 'Alarm Suhu / Energi Out-of-Range', desc: 'Dipicu saat titik monitoring melampaui batas min/max.' },
  { key: 'pm_ng_finding', label: 'Temuan NG pada Checksheet PM', desc: 'Dipicu saat eksekusi PM menemukan item NG / auto-WO.' },
  { key: 'gudang_pr_po_ro', label: 'Pembelian & Permintaan Gudangku', desc: 'Dipicu pada alur PR, PO, RO, dan permintaan barang baru.' },
  { key: 'activity_handover', label: 'Activity Temporary & Serah Terima Shift', desc: 'Dipicu saat Activity berstatus Temporary berpindah shift.' },
  { key: 'lbi_broken_item', label: 'Titik Layout LBI Rusak / Inspeksi', desc: 'Dipicu saat inspeksi denah LBI menemukan titik broken.' },
];

const SELECTABLE_ROLES: Array<{ key: UserRole; label: string }> = [
  { key: 'super_admin', label: 'Super Admin' },
  { key: 'admin', label: 'Admin MTC' },
  { key: 'teknisi', label: 'Teknisi' },
  { key: 'koordinator', label: 'Koordinator' },
  { key: 'head_dept', label: 'Head Dept' },
  { key: 'plant_manager', label: 'Plant Manager' },
  { key: 'admin_wh', label: 'Admin WH' },
  { key: 'admin_qc', label: 'Admin QC' },
];

export const NotificationSettingsModule: React.FC = () => {
  const { currentUser } = useTabStore();
  const canEdit = isAdminOrSuper(currentUser?.role);
  const canDeleteSig = isSuperAdmin(currentUser?.role);

  const { data: settings = [] } = useAppSettings('notifikasi');
  const upsertSettingMut = useUpsertAppSetting();

  const { data: signatures = [], isLoading: loadingSigs } = useSavedSignatures();
  const saveSigMut = useSaveSignaturePreset();
  const deleteSigMut = useDeleteSignaturePreset();

  const [view, setView] = useState<SettingView>('routing');
  const [secCollapsed, setSecCollapsed] = useState(false);

  // Routing form state (null = ikuti remoteRouting terbaru)
  const [routingDraft, setRoutingDraft] = useState<NotificationRoutingConfig | null>(null);
  const [routingNotice, setRoutingNotice] = useState<string | null>(null);

  // Signature Drawer state
  const [sigDrawerOpen, setSigDrawerOpen] = useState(false);
  const [sigName, setSigName] = useState('');
  const [sigJabatan, setSigJabatan] = useState('');
  const [sigUsername, setSigUsername] = useState('');
  const [sigDefault, setSigDefault] = useState(false);
  const [sigStoragePath, setSigStoragePath] = useState('');
  const [sigPreviewUrl, setSigPreviewUrl] = useState<string | null>(null);

  const remoteRouting = useMemo(() => {
    const found = settings.find((s) => s.key === 'notif.routing');
    if (found && found.value && typeof found.value === 'object') {
      return { ...DEFAULT_NOTIF_ROUTING, ...(found.value as Partial<NotificationRoutingConfig>) };
    }
    return DEFAULT_NOTIF_ROUTING;
  }, [settings]);

  const routing = routingDraft ?? remoteRouting;

  if (!canEdit) {
    return (
      <div className="p-6">
        <div className="bg-[#0E1117] rounded-2xl border border-red-500/35 p-6 text-xs text-[#FCA5A5] font-medium">
          Akses ditolak. Setting Notifikasi &amp; TTD Penanda hanya untuk Admin dan Super Admin.
        </div>
      </div>
    );
  }

  const toggleRole = (eventKey: keyof NotificationRoutingConfig, role: UserRole) => {
    setRoutingDraft((prev) => {
      const base = prev ?? remoteRouting;
      const cur = base[eventKey] || [];
      const exists = cur.includes(role);
      return {
        ...base,
        [eventKey]: exists ? cur.filter((r) => r !== role) : [...cur, role],
      };
    });
  };

  const handleSaveRouting = async () => {
    setRoutingNotice(null);
    try {
      await upsertSettingMut.mutateAsync({
        key: 'notif.routing',
        namespace: 'notifikasi',
        value: routing,
        keterangan: 'Daftar role penerima notifikasi default per kejadian lintas modul MTC.',
        updated_by: currentUser?.id,
      });
      setRoutingDraft(null);
      setRoutingNotice('Konfigurasi penerima notifikasi berhasil disimpan.');
    } catch (err: unknown) {
      setRoutingNotice(err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi.');
    }
  };

  const handleSaveSignatureRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sigName.trim() || !sigStoragePath) {
      alert('Nama penanda tangan dan goresan tanda tangan wajib diisi.');
      return;
    }
    try {
      await saveSigMut.mutateAsync({
        user_id: currentUser?.id || null,
        username: sigUsername.trim() || currentUser?.username || 'admin',
        nama_ttd: sigName.trim(),
        jabatan: sigJabatan.trim(),
        storage_path: sigStoragePath,
        is_default: sigDefault,
      });
      setSigDrawerOpen(false);
      setSigName('');
      setSigJabatan('');
      setSigUsername('');
      setSigDefault(false);
      setSigStoragePath('');
      setSigPreviewUrl(null);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal menyimpan TTD penanda.');
    }
  };

  const secItems: SecBarItem[] = [
    {
      id: 'routing',
      label: 'Penerima Notifikasi',
      description: 'Routing role per kejadian',
      icon: 'bell',
      badge: ROUTING_EVENTS.length,
      badgeTone: 'gold',
    },
    {
      id: 'signatures',
      label: 'Daftar TTD Penanda',
      description: 'Preset tanda tangan digital',
      icon: 'edit',
      badge: signatures.length,
      badgeTone: 'normal',
    },
  ];

  return (
    <div className="w-full px-4 sm:px-6 py-5 pb-20">
      <div className="flex flex-col lg:flex-row items-start gap-5">
        <SecondarySidebar
          title="Setting Notifikasi"
          subtitle="Konfigurasi & TTD"
          items={secItems}
          activeItemId={view}
          onSelect={(id) => setView(id as SettingView)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((p) => !p)}
          layoutIdPrefix="notif-setting-secbar"
          className="w-full lg:w-auto"
        />

        <div className="flex-1 min-w-0 w-full space-y-5">
          {view === 'routing' && (
            <>
              <div className="rounded-2xl bg-[#0E1117] border border-white/[0.08] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-[#E8C670]">Notifikasi Terpusat</p>
                  <h1 className="text-xl font-semibold text-[#F8FAFC] mt-0.5">
                    Penerima Notifikasi Default per Kejadian
                  </h1>
                  <p className="text-xs text-[#A1A1AA] mt-0.5">
                    Atur role mana saja yang menerima notifikasi in-app untuk setiap pemicu operasional.
                  </p>
                </div>
                <TactileButton
                  variant="gold"
                  icon="disk"
                  disabled={upsertSettingMut.isPending}
                  onClick={() => void handleSaveRouting()}
                  className="px-4 py-2 text-xs shrink-0"
                >
                  {upsertSettingMut.isPending ? 'Menyimpan' : 'Simpan Konfigurasi'}
                </TactileButton>
              </div>

              {routingNotice && (
                <div className="px-4 py-2.5 rounded-xl mieruka-pill-normal text-xs font-medium">
                  {routingNotice}
                </div>
              )}

              <div className="space-y-3">
                {ROUTING_EVENTS.map((ev) => {
                  const activeRoles = routing[ev.key] || [];
                  return (
                    <div
                      key={ev.key}
                      className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3"
                    >
                      <div>
                        <p className="text-sm font-semibold text-[#F8FAFC]">{ev.label}</p>
                        <p className="text-xs text-[#A1A1AA]">{ev.desc}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {SELECTABLE_ROLES.map((r) => {
                          const checked = activeRoles.includes(r.key);
                          return (
                            <button
                              key={r.key}
                              type="button"
                              onClick={() => toggleRole(ev.key, r.key)}
                              className={`luxury-tactile px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors flex items-center gap-1.5 ${
                                checked
                                  ? 'bg-[#141821] border-[#D4AF37]/50 text-[#F3DC99]'
                                  : 'bg-[#0B0D12] border-white/[0.08] text-[#71717A] hover:text-[#CBD5E1]'
                              }`}
                            >
                              <FlaticonIcon
                                name={checked ? 'check-circle' : 'circle'}
                                variant={checked ? 'sr' : 'rr'}
                                size="xs"
                                className={checked ? 'text-[#E8C670]' : ''}
                              />
                              {r.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {view === 'signatures' && (
            <>
              <div className="rounded-2xl bg-[#0E1117] border border-white/[0.08] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-[#E8C670]">Tanda Tangan Digital</p>
                  <h1 className="text-xl font-semibold text-[#F8FAFC] mt-0.5">
                    Daftar TTD Penanda (`saved_signatures`)
                  </h1>
                  <p className="text-xs text-[#A1A1AA] mt-0.5">
                    Preset TTD Admin, SPV, atau Koordinator yang tersimpan di bucket `cmms-signatures` untuk approval WO &amp; dokumen.
                  </p>
                </div>
                <TactileButton
                  variant="gold"
                  icon="plus"
                  onClick={() => setSigDrawerOpen(true)}
                  className="px-4 py-2 text-xs shrink-0"
                >
                  Tambah TTD Penanda
                </TactileButton>
              </div>

              {loadingSigs ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="h-44 rounded-2xl bg-[#0E1117] border border-white/[0.08]" />
                  <div className="h-44 rounded-2xl bg-[#0E1117] border border-white/[0.08]" />
                </div>
              ) : signatures.length === 0 ? (
                <EmptyState
                  icon="edit"
                  title="Belum ada TTD penanda tersimpan"
                  description="Tambahkan tanda tangan digital penanda (Admin / SPV / Koordinator) agar dapat dipakai ulang saat approval."
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {signatures.map((sig) => {
                    const pubUrl = supabase.storage
                      .from('cmms-signatures')
                      .getPublicUrl(sig.storage_path).data.publicUrl;
                    return (
                      <div
                        key={sig.id}
                        className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#F8FAFC] truncate">{sig.nama_ttd}</p>
                            <p className="text-xs text-[#A1A1AA] truncate">
                              {sig.jabatan || '-'} · @{sig.username}
                            </p>
                          </div>
                          {sig.is_default && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium mieruka-pill-normal shrink-0">
                              Default
                            </span>
                          )}
                        </div>

                        <div className="rounded-xl bg-[#F4F4F5] border border-white/[0.10] p-2.5 h-28 flex items-center justify-center">
                          <img
                            src={pubUrl}
                            alt={`TTD ${sig.nama_ttd}`}
                            className="max-h-24 object-contain"
                          />
                        </div>

                        <div className="flex items-center justify-between pt-1 border-t border-white/[0.06] text-[11px] text-[#71717A]">
                          <span className="truncate font-mono">{sig.storage_path}</span>
                          {canDeleteSig && (
                            <button
                              type="button"
                              onClick={() => {
                                if (window.confirm(`Hapus preset TTD "${sig.nama_ttd}"?`)) {
                                  deleteSigMut.mutate(sig.id);
                                }
                              }}
                              className="luxury-tactile px-2 py-1 rounded-lg hover:bg-red-500/15 text-[#FCA5A5] cursor-pointer shrink-0"
                            >
                              Hapus
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Drawer Tambah TTD Penanda */}
      <SlideOverLayer
        open={sigDrawerOpen}
        onClose={() => setSigDrawerOpen(false)}
        title="Tambah TTD Penanda"
        subtitle="Goreskan tanda tangan untuk disimpan ke cmms-signatures"
        icon="edit"
        size="md"
      >
        <form onSubmit={handleSaveSignatureRecord} className="space-y-4">
          <LuxuryInput
            label="Nama Lengkap Penanda"
            icon="user"
            required
            value={sigName}
            onChange={(e) => setSigName(e.target.value)}
            placeholder="Misal: Budi Santoso"
          />
          <LuxuryInput
            label="Jabatan / Peran"
            icon="shield-check"
            value={sigJabatan}
            onChange={(e) => setSigJabatan(e.target.value)}
            placeholder="Misal: SPV Maintenance / Admin MTC"
          />
          <LuxuryInput
            label="Username Terkait"
            icon="user"
            value={sigUsername}
            onChange={(e) => setSigUsername(e.target.value)}
            placeholder={currentUser?.username || 'admin'}
          />

          <label className="flex items-center gap-2 text-xs text-[#A1A1AA] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={sigDefault}
              onChange={(e) => setSigDefault(e.target.checked)}
              className="rounded accent-[#D4AF37]"
            />
            Jadikan TTD default untuk username ini
          </label>

          <SignatureCanvas
            label="Area Goresan Tanda Tangan"
            signerName={sigName || currentUser?.full_name}
            filePrefix={`preset_${sigUsername || currentUser?.username || 'user'}`}
            initialPreviewUrl={sigPreviewUrl}
            onSave={(res) => {
              setSigStoragePath(res.storagePath);
              setSigPreviewUrl(res.publicUrl);
            }}
            onClear={() => {
              setSigStoragePath('');
              setSigPreviewUrl(null);
            }}
          />

          <div className="flex justify-end gap-2 pt-2">
            <TactileButton
              variant="secondary"
              onClick={() => setSigDrawerOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              type="submit"
              variant="gold"
              disabled={!sigStoragePath || saveSigMut.isPending}
              className="px-4 py-2 text-xs"
            >
              {saveSigMut.isPending ? 'Menyimpan' : 'Simpan Preset TTD'}
            </TactileButton>
          </div>
        </form>
      </SlideOverLayer>
    </div>
  );
};
