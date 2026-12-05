import React, { useMemo, useState } from 'react';
import { isSuperAdmin } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import {
  useAppSettings,
  useUpsertAppSetting,
  type AppSettingRecord,
} from '../../hooks/useSystemAndNotifQueries';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { SlideOverLayer } from '../../components/layout/SlideOverLayer';
import { LuxuryInput, TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { EmptyState } from '../../components/ui/EmptyState';

type NsFilter = 'all' | AppSettingRecord['namespace'];

const NS_LABELS: Record<NsFilter, string> = {
  all: 'Semua Parameter',
  sistem: 'Sistem',
  core: 'Core',
  fitur: 'Fitur',
  wo: 'Work Order',
  pm: 'Preventive PM',
  suhu: 'Suhu & Energi',
  gudangku: 'Gudangku',
  notifikasi: 'Notifikasi',
};

function stringifyValue(val: unknown): string {
  if (typeof val === 'string') return val;
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

export const SystemSettingsModule: React.FC = () => {
  const { currentUser } = useTabStore();
  const isAllowed = isSuperAdmin(currentUser?.role);

  const { data: settings = [], isLoading } = useAppSettings();
  const upsertMut = useUpsertAppSetting();

  const [nsFilter, setNsFilter] = useState<NsFilter>('all');
  const [secCollapsed, setSecCollapsed] = useState(false);
  const [search, setSearch] = useState('');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isNewKey, setIsNewKey] = useState(false);
  const [editKey, setEditKey] = useState('');
  const [editNs, setEditNs] = useState<AppSettingRecord['namespace']>('sistem');
  const [editRawValue, setEditRawValue] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return settings.filter((s) => {
      if (nsFilter !== 'all' && s.namespace !== nsFilter) return false;
      if (q) {
        const hay = `${s.key} ${s.namespace} ${s.keterangan} ${stringifyValue(s.value)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [settings, nsFilter, search]);

  if (!isAllowed) {
    return (
      <div className="p-6">
        <div className="bg-[#0E1117] rounded-2xl border border-red-500/35 p-6 text-xs text-[#FCA5A5] font-medium">
          Akses ditolak. Pengaturan Sistem Global hanya dapat diakses oleh Super Admin.
        </div>
      </div>
    );
  }

  const openEditor = (item?: AppSettingRecord) => {
    setParseError(null);
    if (item) {
      setIsNewKey(false);
      setEditKey(item.key);
      setEditNs(item.namespace);
      setEditRawValue(stringifyValue(item.value));
      setEditDesc(item.keterangan || '');
    } else {
      setIsNewKey(true);
      setEditKey('');
      setEditNs(nsFilter === 'all' ? 'sistem' : nsFilter);
      setEditRawValue('');
      setEditDesc('');
    }
    setDrawerOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setParseError(null);
    if (!editKey.trim()) {
      setParseError('Key parameter wajib diisi.');
      return;
    }

    let parsedVal: unknown = editRawValue;
    const trimmed = editRawValue.trim();
    if (trimmed === 'true') parsedVal = true;
    else if (trimmed === 'false') parsedVal = false;
    else if (trimmed === 'null') parsedVal = null;
    else if (trimmed !== '' && !Number.isNaN(Number(trimmed)) && !/^0\d+/.test(trimmed)) {
      parsedVal = Number(trimmed);
    } else if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        parsedVal = JSON.parse(trimmed);
      } catch {
        setParseError('Format JSON tidak valid. Periksa tanda kutip atau koma.');
        return;
      }
    }

    try {
      await upsertMut.mutateAsync({
        key: editKey.trim(),
        namespace: editNs,
        value: parsedVal,
        keterangan: editDesc,
        updated_by: currentUser?.id,
      });
      setDrawerOpen(false);
    } catch (err: unknown) {
      setParseError(err instanceof Error ? err.message : 'Gagal menyimpan parameter.');
    }
  };

  const secItems: SecBarItem[] = (
    ['all', 'sistem', 'core', 'fitur', 'wo', 'pm', 'suhu', 'gudangku', 'notifikasi'] as NsFilter[]
  ).map((ns) => {
    const cnt = ns === 'all' ? settings.length : settings.filter((s) => s.namespace === ns).length;
    return {
      id: ns,
      label: NS_LABELS[ns],
      icon: ns === 'all' ? 'settings-sliders' : 'layers',
      badge: cnt || undefined,
      badgeTone: ns === 'all' ? 'gold' : 'normal',
    };
  });

  return (
    <div className="w-full px-4 sm:px-6 py-5 pb-20">
      <div className="flex flex-col lg:flex-row items-start gap-5">
        <SecondarySidebar
          title="Pengaturan Sistem"
          subtitle="Namespace app_settings"
          items={secItems}
          activeItemId={nsFilter}
          onSelect={(id) => setNsFilter(id as NsFilter)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((p) => !p)}
          layoutIdPrefix="sys-settings-secbar"
          className="w-full lg:w-auto"
        />

        <div className="flex-1 min-w-0 w-full space-y-4">
          <div className="rounded-2xl bg-[#0E1117] border border-white/[0.08] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[#E8C670]">Konfigurasi Global</p>
              <h1 className="text-xl font-semibold text-[#F8FAFC] mt-0.5">
                Pengaturan Sistem (`app_settings`)
              </h1>
              <p className="text-xs text-[#A1A1AA] mt-0.5">
                Setiap perubahan parameter otomatis tercatat pada Audit Log dan langsung disinkronkan real-time.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="relative w-52">
                <FlaticonIcon
                  name="search"
                  size="sm"
                  className="text-[#71717A] absolute left-3 top-2.5 pointer-events-none"
                />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari key / keterangan"
                  className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
                />
              </div>
              <TactileButton
                variant="gold"
                icon="plus"
                onClick={() => openEditor()}
                className="px-3.5 py-2 text-xs"
              >
                Tambah Parameter
              </TactileButton>
            </div>
          </div>

          {isLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="h-28 rounded-2xl bg-[#0E1117] border border-white/[0.08]" />
              <div className="h-28 rounded-2xl bg-[#0E1117] border border-white/[0.08]" />
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState
              icon="settings-sliders"
              title="Parameter tidak ditemukan"
              description="Tambahkan parameter baru atau ubah filter namespace."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filtered.map((item) => (
                <div
                  key={item.key}
                  className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[#E8C670] truncate">
                        {item.key}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-[#141821] border border-white/[0.08] text-[10px] text-[#A1A1AA] shrink-0">
                        {item.namespace}
                      </span>
                    </div>
                    <p className="text-xs text-[#A1A1AA]">{item.keterangan || 'Tanpa keterangan'}</p>
                    <pre className="mt-2 p-2.5 rounded-xl bg-[#0B0D12] border border-white/[0.06] text-[11px] font-mono text-[#E4E4E7] overflow-x-auto max-h-28">
                      {stringifyValue(item.value)}
                    </pre>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] text-[11px] text-[#71717A]">
                    <span className="tabular-nums">
                      Diperbarui: {new Date(item.updated_at).toLocaleDateString('id-ID')}
                    </span>
                    <button
                      type="button"
                      onClick={() => openEditor(item)}
                      className="luxury-tactile px-2.5 py-1 rounded-lg bg-[#141821] border border-white/[0.10] hover:border-[#D4AF37]/40 text-[#F3DC99] font-medium cursor-pointer"
                    >
                      Ubah Nilai
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <SlideOverLayer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={isNewKey ? 'Tambah Parameter Sistem' : `Ubah Parameter: ${editKey}`}
        subtitle="Tersimpan di public.app_settings"
        icon="settings-sliders"
        size="md"
      >
        <form onSubmit={handleSave} className="space-y-4 text-xs">
          <LuxuryInput
            label="Key Parameter"
            icon="key"
            required
            disabled={!isNewKey}
            value={editKey}
            onChange={(e) => setEditKey(e.target.value)}
            placeholder="sys.nama_parameter"
          />

          <div>
            <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1.5">Namespace</label>
            <select
              value={editNs}
              onChange={(e) => setEditNs(e.target.value as AppSettingRecord['namespace'])}
              className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
            >
              {(['sistem', 'core', 'fitur', 'wo', 'pm', 'suhu', 'gudangku', 'notifikasi'] as const).map(
                (ns) => (
                  <option key={ns} value={ns}>
                    {NS_LABELS[ns]}
                  </option>
                )
              )}
            </select>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1.5">
              Nilai (Teks, Angka, Boolean true/false, atau JSON)
            </label>
            <textarea
              rows={6}
              value={editRawValue}
              onChange={(e) => setEditRawValue(e.target.value)}
              className="luxury-input w-full p-3 rounded-xl text-xs font-mono"
              placeholder='Contoh: 365 atau true atau {"enabled": true}'
            />
          </div>

          <LuxuryInput
            label="Keterangan"
            icon="document"
            value={editDesc}
            onChange={(e) => setEditDesc(e.target.value)}
            placeholder="Fungsi parameter ini dalam operasional"
          />

          {parseError && (
            <div className="p-3 rounded-xl mieruka-pill-kritis text-xs">{parseError}</div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <TactileButton
              variant="secondary"
              onClick={() => setDrawerOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              type="submit"
              variant="gold"
              disabled={upsertMut.isPending}
              icon="disk"
              className="px-4 py-2 text-xs"
            >
              {upsertMut.isPending ? 'Menyimpan' : 'Simpan Parameter'}
            </TactileButton>
          </div>
        </form>
      </SlideOverLayer>
    </div>
  );
};
