import React, { useEffect, useMemo, useState } from 'react';
import {
  ToolMasterRecord,
  useDeleteToolMaster,
  useSaveToolMaster,
  useToolsMaster,
} from '../../hooks/useMasterDatabaseQueries';
import { isAdminOrSuper } from '../../lib/rbac';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { SlideOverLayer } from '../../components/layout/SlideOverLayer';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';

interface Props {
  parentTab: WorkspaceTab;
}

export const MasterToolModule: React.FC<Props> = ({ parentTab }) => {
  const { currentUser, setTabDirty } = useTabStore();
  const canEdit = isAdminOrSuper(currentUser?.role);

  const { data: tools = [], isLoading } = useToolsMaster();
  const saveTool = useSaveToolMaster();
  const deleteTool = useDeleteToolMaster();

  const [search, setSearch] = useState('');
  const [filterKondisi, setFilterKondisi] = useState<'all' | 'Baik' | 'Perlu Perbaikan' | 'Rusak'>('all');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [formState, setFormState] = useState<Partial<ToolMasterRecord>>({
    kode_alat: '',
    nama_alat: '',
    kategori: 'Alat Ukur & Diagnostik',
    lokasi_simpan: 'Workshop MTC',
    jumlah_total: 1,
    jumlah_tersedia: 1,
    kondisi: 'Baik',
    catatan: '',
    is_active: true,
  });

  useEffect(() => {
    setTabDirty(parentTab.id, formDirty);
  }, [formDirty, parentTab.id, setTabDirty]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tools.filter((t) => {
      if (filterKondisi !== 'all' && t.kondisi !== filterKondisi) return false;
      if (!q) return true;
      return (
        t.kode_alat.toLowerCase().includes(q) ||
        t.nama_alat.toLowerCase().includes(q) ||
        t.kategori.toLowerCase().includes(q) ||
        t.lokasi_simpan.toLowerCase().includes(q)
      );
    });
  }, [tools, filterKondisi, search]);

  const openNew = () => {
    if (!canEdit) return;
    setFormState({
      kode_alat: `ALT-${String(tools.length + 1).padStart(4, '0')}`,
      nama_alat: '',
      kategori: 'Alat Ukur & Diagnostik',
      lokasi_simpan: 'Workshop MTC',
      jumlah_total: 1,
      jumlah_tersedia: 1,
      kondisi: 'Baik',
      catatan: '',
      is_active: true,
    });
    setFormDirty(false);
    setDrawerOpen(true);
  };

  const openEdit = (t: ToolMasterRecord) => {
    setFormState({ ...t });
    setFormDirty(false);
    setDrawerOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    if (!formState.kode_alat?.trim() || !formState.nama_alat?.trim()) {
      alert('Kode alat dan nama alat wajib diisi.');
      return;
    }
    const total = Math.max(0, Number(formState.jumlah_total ?? 1));
    const avail = Math.max(0, Math.min(total, Number(formState.jumlah_tersedia ?? total)));
    try {
      await saveTool.mutateAsync({
        id: formState.id,
        kode_alat: formState.kode_alat.trim().toUpperCase(),
        nama_alat: formState.nama_alat.trim(),
        kategori: (formState.kategori || 'Alat Umum').trim(),
        lokasi_simpan: (formState.lokasi_simpan || 'Workshop MTC').trim(),
        jumlah_total: total,
        jumlah_tersedia: avail,
        kondisi: formState.kondisi || 'Baik',
        catatan: (formState.catatan || '').trim(),
        is_active: formState.is_active ?? true,
        created_by: formState.id ? undefined : currentUser?.id,
      });
      setFormDirty(false);
      setDrawerOpen(false);
    } catch (err: unknown) {
      alert('Gagal menyimpan alat: ' + (err instanceof Error ? err.message : 'Error'));
    }
  };

  const columns: VirtualColumn<ToolMasterRecord>[] = [
    {
      key: 'code',
      header: 'Kode Alat',
      width: '125px',
      render: (r) => <span className="font-mono font-extrabold text-[#E8C670]">{r.kode_alat}</span>,
    },
    {
      key: 'name',
      header: 'Nama Alat Kerja',
      render: (r) => (
        <div>
          <p className="font-bold text-[#F8FAFC]">{r.nama_alat}</p>
          <p className="text-[11px] text-[#A1A1AA]">{r.kategori}</p>
        </div>
      ),
    },
    {
      key: 'lokasi',
      header: 'Lokasi Simpan',
      width: '160px',
      render: (r) => <span className="text-[#E4E4E7]">{r.lokasi_simpan}</span>,
    },
    {
      key: 'qty',
      header: 'Tersedia / Total',
      width: '130px',
      align: 'center',
      render: (r) => (
        <span className="font-mono font-bold text-[#F3DC99]">
          {r.jumlah_tersedia} / {r.jumlah_total}
        </span>
      ),
    },
    {
      key: 'kondisi',
      header: 'Kondisi',
      width: '140px',
      render: (r) => (
        <StatusBadge
          tone={r.kondisi === 'Baik' ? 'normal' : r.kondisi === 'Perlu Perbaikan' ? 'waspada' : 'kritis'}
          dot
          label={r.kondisi}
        />
      ),
    },
    {
      key: 'aksi',
      header: 'Aksi',
      width: '90px',
      align: 'right',
      render: (r) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openEdit(r);
          }}
          className="luxury-tactile px-3 py-1.5 rounded-lg bg-[#141821] border border-white/[0.10] hover:border-[#D4AF37]/40 text-xs font-semibold text-[#F8FAFC] cursor-pointer"
        >
          {canEdit ? 'Edit' : 'Lihat'}
        </button>
      ),
    },
  ];

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4">
      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 sm:p-5 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[11px] font-medium text-[#E8C670]">
            Sinkron dua arah · Inventaris Alat
          </span>
          <h2 className="text-lg sm:text-xl font-semibold text-[#F8FAFC] mt-0.5">
            Master Alat Kerja Maintenance
          </h2>
          <p className="text-xs text-[#A1A1AA]">
            Katalog alat kerja (`tools_master`) yang terhubung langsung dengan modul Peminjaman Alat.
          </p>
        </div>
        {canEdit && (
          <TactileButton
            variant="gold"
            onClick={openNew}
            icon="plus"
            iconVariant="sr"
            className="px-4 py-2 text-xs"
          >
            Tambah Alat
          </TactileButton>
        )}
      </div>

      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <FlaticonIcon name="search" size="sm" className="text-[#71717A] absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari kode alat, nama, atau lokasi"
            className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
          />
        </div>
        <select
          value={filterKondisi}
          onChange={(e) =>
            setFilterKondisi(e.target.value as 'all' | 'Baik' | 'Perlu Perbaikan' | 'Rusak')
          }
          className="luxury-input px-3 py-2 rounded-xl text-xs"
        >
          <option value="all">Semua Kondisi ({tools.length})</option>
          <option value="Baik">Baik</option>
          <option value="Perlu Perbaikan">Perlu Perbaikan</option>
          <option value="Rusak">Rusak</option>
        </select>
      </div>

      <VirtualTable
        data={filtered}
        columns={columns}
        getRowKey={(r) => r.id}
        isLoading={isLoading}
        emptyIcon="tool-box"
        emptyTitle="Belum ada data alat kerja"
        onRowClick={openEdit}
      />

      <SlideOverLayer
        open={drawerOpen}
        onClose={() => {
          setFormDirty(false);
          setDrawerOpen(false);
        }}
        title={formState.id ? `Edit Alat: ${formState.kode_alat}` : 'Tambah Alat Kerja Baru'}
        icon="tool-box"
        size="md"
        isDirty={formDirty}
        footer={
          <div className="w-full flex items-center justify-between">
            <div>
              {canEdit && formState.id && (
                <TactileButton
                  variant="danger"
                  onClick={async () => {
                    if (!window.confirm(`Hapus alat "${formState.nama_alat}"?`)) return;
                    await deleteTool.mutateAsync(formState.id!);
                    setFormDirty(false);
                    setDrawerOpen(false);
                  }}
                  icon="trash"
                  className="px-3.5 py-2 text-xs"
                >
                  Hapus
                </TactileButton>
              )}
            </div>
            {canEdit && (
              <TactileButton
                variant="gold"
                disabled={saveTool.isPending}
                onClick={handleSave}
                icon="disk"
                iconVariant="sr"
                className="px-5 py-2 text-xs"
              >
                {saveTool.isPending ? 'Menyimpan...' : 'Simpan Alat'}
              </TactileButton>
            )}
          </div>
        }
      >
        <form onSubmit={handleSave} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                Kode Alat *
              </label>
              <input
                required
                disabled={!canEdit}
                type="text"
                value={formState.kode_alat || ''}
                onChange={(e) => {
                  setFormState((s) => ({ ...s, kode_alat: e.target.value.toUpperCase() }));
                  setFormDirty(true);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono font-bold"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Kondisi</label>
              <select
                disabled={!canEdit}
                value={formState.kondisi || 'Baik'}
                onChange={(e) => {
                  setFormState((s) => ({
                    ...s,
                    kondisi: e.target.value as ToolMasterRecord['kondisi'],
                  }));
                  setFormDirty(true);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
              >
                <option value="Baik">Baik</option>
                <option value="Perlu Perbaikan">Perlu Perbaikan</option>
                <option value="Rusak">Rusak</option>
              </select>
            </div>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
              Nama Alat *
            </label>
            <input
              required
              disabled={!canEdit}
              type="text"
              value={formState.nama_alat || ''}
              onChange={(e) => {
                setFormState((s) => ({ ...s, nama_alat: e.target.value }));
                setFormDirty(true);
              }}
              placeholder="Contoh: Tang Ampere Fluke 376"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Kategori</label>
              <input
                disabled={!canEdit}
                type="text"
                value={formState.kategori || ''}
                onChange={(e) => {
                  setFormState((s) => ({ ...s, kategori: e.target.value }));
                  setFormDirty(true);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                Lokasi Simpan
              </label>
              <input
                disabled={!canEdit}
                type="text"
                value={formState.lokasi_simpan || ''}
                onChange={(e) => {
                  setFormState((s) => ({ ...s, lokasi_simpan: e.target.value }));
                  setFormDirty(true);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                Jumlah Total
              </label>
              <input
                disabled={!canEdit}
                type="number"
                min={0}
                value={formState.jumlah_total ?? 1}
                onChange={(e) => {
                  setFormState((s) => ({ ...s, jumlah_total: Number(e.target.value) }));
                  setFormDirty(true);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-bold"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                Jumlah Tersedia
              </label>
              <input
                disabled={!canEdit}
                type="number"
                min={0}
                value={formState.jumlah_tersedia ?? 1}
                onChange={(e) => {
                  setFormState((s) => ({ ...s, jumlah_tersedia: Number(e.target.value) }));
                  setFormDirty(true);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-bold"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Catatan</label>
            <textarea
              disabled={!canEdit}
              rows={2}
              value={formState.catatan || ''}
              onChange={(e) => {
                setFormState((s) => ({ ...s, catatan: e.target.value }));
                setFormDirty(true);
              }}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
        </form>
      </SlideOverLayer>
    </div>
  );
};
