import React, { useEffect, useMemo, useState } from 'react';
import {
  useGudangkuSettings,
  useSaveGudangkuSettings,
} from '../../hooks/useMasterDatabaseQueries';
import {
  useMasterActivityTypes,
  useSaveMasterActivityType,
} from '../../hooks/useActivityFr43Queries';
import { isAdminOrSuper } from '../../lib/rbac';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SkeletonCard } from '../../components/ui/SkeletonShimmer';
import { SearchableSelect } from '../../components/ui/SearchableSelect';

interface Props {
  parentTab: WorkspaceTab;
}

interface SettingMeta {
  key: string;
  label: string;
  defaultVal: string;
  keterangan: string;
  type: 'text' | 'number' | 'date' | 'select';
  options?: string[];
}

const SETTING_FIELDS: SettingMeta[] = [
  {
    key: 'GDK_PERUSAHAAN',
    label: 'Nama Perusahaan (Kop Laporan)',
    defaultVal: 'PT Laukita Bersama Indonesia',
    keterangan: 'Nama perusahaan di kop rekapitulasi persediaan',
    type: 'text',
  },
  {
    key: 'GDK_JUDUL_REKAP',
    label: 'Judul Laporan Rekapitulasi',
    defaultVal: 'Rekapitulasi Persediaan Sparepart Maintenance',
    keterangan: 'Judul dokumen cetak & ekspor rekapitulasi stok',
    type: 'text',
  },
  {
    key: 'GDK_DOC_NO',
    label: 'Doc No.',
    defaultVal: '',
    keterangan: 'Nomor dokumen kontrol di kop laporan',
    type: 'text',
  },
  {
    key: 'GDK_REV_NO',
    label: 'Rev No.',
    defaultVal: '',
    keterangan: 'Nomor revisi di kop laporan',
    type: 'text',
  },
  {
    key: 'GDK_REV_TGL',
    label: 'Tanggal Revisi Dokumen',
    defaultVal: '',
    keterangan: 'Tanggal revisi dokumen di kop laporan',
    type: 'text',
  },
  {
    key: 'GDK_TGL_MULAI_STOK',
    label: 'Tanggal Mulai Hitung Stok RO',
    defaultVal: '2026-10-17',
    keterangan: 'RO bertanggal >= tanggal ini otomatis menambah stok',
    type: 'date',
  },
  {
    key: 'GDK_KUNCI_SEBELUM',
    label: 'Kunci Transaksi Sebelum Tanggal',
    defaultVal: '',
    keterangan: 'Data sebelum tanggal ini terkunci (kosong = tidak dikunci)',
    type: 'date',
  },
  {
    key: 'GDK_IZINKAN_MINUS',
    label: 'Izinkan Stok Minus',
    defaultVal: 'Tidak',
    keterangan: 'Ya = boleh mengeluarkan barang melebihi stok tersedia',
    type: 'select',
    options: ['Tidak', 'Ya'],
  },
  {
    key: 'GDK_PPN_DEFAULT',
    label: 'Tarif PPN Default (%)',
    defaultVal: '11',
    keterangan: 'Tarif PPN bawaan di form PO',
    type: 'number',
  },
  {
    key: 'GDK_SKU_PREFIX',
    label: 'Prefix Kode Barang Otomatis',
    defaultVal: '',
    keterangan: 'Awalan Kode Barang otomatis (kosong = ikuti kategori)',
    type: 'text',
  },
  {
    key: 'GDK_SKU_DIGIT',
    label: 'Digit Nomor Urut Kode Barang',
    defaultVal: '3',
    keterangan: 'Jumlah digit nomor urut Kode Barang (mis. 3 -> 001)',
    type: 'number',
  },
  {
    key: 'GDK_TAMPIL_SKU',
    label: 'Tampilkan Kolom SKU Accurate',
    defaultVal: 'Ya',
    keterangan: 'Tampilkan kolom kode SKU di tabel master & stok',
    type: 'select',
    options: ['Ya', 'Tidak'],
  },
  {
    key: 'GDK_HARGA_VALID',
    label: 'Dasar Nilai Persediaan',
    defaultVal: 'standar_lalu_po',
    keterangan: 'Prioritas harga valuasi persediaan',
    type: 'select',
    options: ['standar_lalu_po', 'po_terakhir', 'standar'],
  },
  {
    key: 'GDK_PERLU_DIT',
    label: 'Wajib Nomor DIT & RIT',
    defaultVal: 'Ya',
    keterangan: 'Pengambilan barang wajib dilengkapi nomor DIT lalu RIT',
    type: 'select',
    options: ['Ya', 'Tidak'],
  },
  {
    key: 'GDK_AREA_LIST',
    label: 'Daftar Area / Departemen Permintaan',
    defaultVal: 'Mesin LBI 1; Mesin LBI 2; Facility',
    keterangan: 'Pisahkan dengan titik koma (;)',
    type: 'text',
  },
];

export const GudangkuSettingModule: React.FC<Props> = ({ parentTab }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const canEdit = isAdminOrSuper(currentUser?.role);

  const { data: rows = [], isLoading } = useGudangkuSettings();
  const saveSettings = useSaveGudangkuSettings();
  const { data: activityTypes = [] } = useMasterActivityTypes();
  const saveActType = useSaveMasterActivityType();
  const [newTypeName, setNewTypeName] = useState('');

  const [draftValues, setDraftValues] = useState<Record<string, string> | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const serverValues = useMemo(() => {
    const initial: Record<string, string> = {};
    SETTING_FIELDS.forEach((f) => {
      const found = rows.find((r) => r.key === f.key);
      const rawVal = found ? found.value : f.defaultVal;
      initial[f.key] = typeof rawVal === 'string' ? rawVal : JSON.stringify(rawVal ?? '');
    });
    return initial;
  }, [rows]);

  const values = draftValues ?? serverValues;
  const dirty = draftValues !== null;

  useEffect(() => {
    setTabDirty(parentTab.id, dirty);
  }, [dirty, parentTab.id, setTabDirty]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setSavedMsg(null);
    try {
      const payload = SETTING_FIELDS.map((f) => ({
        key: f.key,
        value: values[f.key] ?? f.defaultVal,
        keterangan: f.keterangan,
      }));
      const count = await saveSettings.mutateAsync(payload);
      setDraftValues(null);
      setSavedMsg(`${count} parameter Setting Gudangku berhasil disimpan & disinkronkan.`);
    } catch (err: unknown) {
      alert('Gagal menyimpan Setting Gudangku: ' + (err instanceof Error ? err.message : 'Error'));
    }
  };

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4">
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 p-4 sm:p-5 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
            Konfigurasi Gudangku · Admin / Super Admin
          </span>
          <h2 className="text-lg sm:text-xl font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-0.5">
            Setting Gudangku
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400">
            Parameter tanggal mulai stok RO, izin stok minus, tarif PPN default, DIT/RIT, dan kop rekapitulasi.
          </p>
        </div>

        {canEdit && (
          <TactileButton
            variant="gold"
            disabled={saveSettings.isPending || !dirty}
            onClick={handleSave}
            icon="disk"
            iconVariant="sr"
            className="px-5 py-2.5 text-xs"
          >
            {saveSettings.isPending ? 'Menyimpan...' : 'Simpan Setting'}
          </TactileButton>
        )}
      </div>

      {savedMsg && (
        <div className="p-3 rounded-xl mieruka-pill-normal text-xs font-semibold flex items-center gap-2">
          <FlaticonIcon name="check-circle" variant="sr" size="md" />
          <span>{savedMsg}</span>
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : (
        <form
          onSubmit={handleSave}
          className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 shadow-[var(--shadow-luxury-card)] grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4"
        >
          {SETTING_FIELDS.map((field) => (
            <div
              key={field.key}
              className="p-3.5 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 space-y-1.5"
            >
              <label className="text-xs font-bold text-[#0f172a] dark:text-[#f8fafc] block">{field.label}</label>
              {field.type === 'select' ? (
                <SearchableSelect
                  disabled={!canEdit}
                  value={values[field.key] ?? field.defaultVal}
                  onChange={(val) => {
                    setDraftValues((prev) => ({ ...(prev ?? serverValues), [field.key]: val }));
                    setSavedMsg(null);
                  }}
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                >
                  {field.options?.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </SearchableSelect>
              ) : (
                <input
                  disabled={!canEdit}
                  type={field.type}
                  value={values[field.key] ?? field.defaultVal}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setDraftValues((prev) => ({ ...(prev ?? serverValues), [field.key]: nextVal }));
                    setSavedMsg(null);
                  }}
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                />
              )}
              <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug">{field.keterangan}</p>
            </div>
          ))}
        </form>
      )}

      {/* Pengaturan Master Jenis Aktivitas (FR.PMT.43-00) */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 shadow-[var(--shadow-luxury-card)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Master Jenis Aktivitas (FR.PMT.43-00)
            </h3>
            <p className="text-xs text-[#475569] dark:text-slate-400">
              Opsi bawaan (Preventif, Perbaikan, WO, Audit) dan opsi tambahan (mis. Pengecekan, Monitoring) yang tampil di Form Activity.
            </p>
          </div>
          {canEdit && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newTypeName}
                onChange={(e) => setNewTypeName(e.target.value)}
                placeholder="Tambah jenis aktivitas baru..."
                className="luxury-input px-3 py-1.5 rounded-xl text-xs w-56"
              />
              <TactileButton
                variant="gold"
                disabled={saveActType.isPending || !newTypeName.trim()}
                onClick={async () => {
                  if (!newTypeName.trim()) return;
                  await saveActType.mutateAsync({
                    name: newTypeName.trim(),
                    is_default: false,
                    sort_order: activityTypes.length + 1,
                    is_active: true,
                  });
                  setNewTypeName('');
                }}
                icon="plus"
                className="px-3.5 py-1.5 text-xs"
              >
                Tambah
              </TactileButton>
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {activityTypes.map((t) => (
            <div
              key={t.id}
              className={`px-3 py-1.5 rounded-xl border text-xs flex items-center gap-2 ${
                t.is_active
                  ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-[#0f172a] dark:text-[#f8fafc]'
                  : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-slate-500 dark:text-slate-400 line-through'
              }`}
            >
              <span>{t.name}</span>
              {canEdit && !t.is_default && (
                <button
                  type="button"
                  onClick={() => saveActType.mutate({ id: t.id, is_active: !t.is_active })}
                  className="text-[10px] text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                >
                  {t.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
