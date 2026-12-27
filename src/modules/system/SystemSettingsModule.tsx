import React, { useMemo, useState } from 'react';
import { isSuperAdmin } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import {
  useAppSettings,
  useUpsertAppSetting,
  type AppSettingRecord,
} from '../../hooks/useSystemAndNotifQueries';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { LuxuryInput, TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { EmptyState } from '../../components/ui/EmptyState';
import { SearchableSelect } from '../../components/ui/SearchableSelect';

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
  const currentUser = useTabStore((s) => s.currentUser);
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
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-red-500/35 p-6 text-xs text-red-700 dark:text-red-300 font-medium">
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
    <div className="w-full px-4 sm:px-5 py-4 pb-10">
      <div className="flex flex-col lg:flex-row items-start gap-4">
        <SecondarySidebar
          title="Pengaturan Sistem"
          items={secItems}
          activeItemId={nsFilter}
          onSelect={(id) => setNsFilter(id as NsFilter)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((p) => !p)}
        />

        <div className="flex-1 min-w-0 w-full space-y-4">
          <div className="rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h1 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Pengaturan Sistem
            </h1>
            <div className="flex items-center gap-2 shrink-0">
              <div className="relative w-52">
                <FlaticonIcon
                  name="search"
                  size="sm"
                  className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5 pointer-events-none"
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
              <div className="h-28 rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60" />
              <div className="h-28 rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60" />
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
                  className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-300 truncate">
                        {item.key}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[10px] text-[#475569] dark:text-slate-400 shrink-0">
                        {item.namespace}
                      </span>
                    </div>
                    <p className="text-xs text-[#475569] dark:text-slate-400">{item.keterangan || 'Tanpa keterangan'}</p>
                    <pre className="mt-2 p-2.5 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[11px] font-mono text-slate-700 dark:text-slate-200 overflow-x-auto max-h-28">
                      {stringifyValue(item.value)}
                    </pre>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-700/60 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="tabular-nums">
                      Diperbarui: {new Date(item.updated_at).toLocaleDateString('id-ID')}
                    </span>
                    <button
                      type="button"
                      onClick={() => openEditor(item)}
                      className="luxury-tactile px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-amber-800 dark:text-amber-300 font-medium cursor-pointer"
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

      <DraggableModal
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={isNewKey ? 'Tambah Parameter Sistem' : `Ubah Parameter: ${editKey}`}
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
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1.5">Namespace</label>
            <SearchableSelect
              value={editNs}
              onChange={(val) => setEditNs(val as AppSettingRecord['namespace'])}
              className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
            >
              {(['sistem', 'core', 'fitur', 'wo', 'pm', 'suhu', 'gudangku', 'notifikasi'] as const).map(
                (ns) => (
                  <option key={ns} value={ns}>
                    {NS_LABELS[ns]}
                  </option>
                )
              )}
            </SearchableSelect>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1.5">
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
      </DraggableModal>
    </div>
  );
};
