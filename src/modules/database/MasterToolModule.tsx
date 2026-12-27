import React, { useEffect, useMemo, useState } from 'react';
import {
  ToolMasterRecord,
  fetchPreviewMasterAutoNumber,
  useDeleteToolMaster,
  useSaveToolMaster,
  useSparepartCategories,
  useToolsMaster,
} from '../../hooks/useMasterDatabaseQueries';
import { isAdminOrSuper } from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { AutoCodeField } from '../../components/ui/AutoCodeField';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { calcNextToolCodes, normalizeUppercaseCode } from '../../lib/masterAutoNumber';

interface Props {
  parentTab: WorkspaceTab;
}

export const MasterToolModule: React.FC<Props> = ({ parentTab }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const toolMasterPerm = useModulePermission('master_asset', 'alat');
  const canEdit = isAdminOrSuper(currentUser?.role) && (toolMasterPerm.create || toolMasterPerm.edit);

  const { data: tools = [], isLoading } = useToolsMaster();
  const { data: categories = [] } = useSparepartCategories();
  const saveTool = useSaveToolMaster();
  const deleteTool = useDeleteToolMaster();

  const [search, setSearch] = useState('');
  const [filterKondisi, setFilterKondisi] = useState<'all' | 'Baik' | 'Perlu Perbaikan' | 'Rusak'>(
    'all'
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [serverPreview, setServerPreview] = useState<{
    scope: string;
    id_item?: string;
    kode_alat?: string;
  } | null>(null);

  const defaultToolCategory = useMemo(() => {
    const found =
      categories.find((c) => c.kode_prefix.toUpperCase() === 'ALT') ||
      categories.find((c) => c.kode_prefix.toUpperCase() === 'TL');
    return found?.kategori || 'Alat Kerja MTC';
  }, [categories]);

  const [formState, setFormState] = useState<Partial<ToolMasterRecord>>({
    id_item: '',
    kode_alat: '',
    kode_prefix: 'ALT',
    kode_sku_accurate: '',
    nama_alat: '',
    kategori: 'Alat Kerja MTC',
    lokasi_simpan: 'Workshop MTC',
    jumlah_total: 1,
    jumlah_tersedia: 1,
    kondisi: 'Baik',
    catatan: '',
    is_active: true,
  });

  const toolDraft = useLocalDraftSync<Partial<ToolMasterRecord>>({
    formKey: 'master_tool',
    contextId: formState.id || 'new',
    data: formState,
    enabled: drawerOpen && canEdit,
    isDirty: (d) => Boolean(d.nama_alat?.trim() || d.kode_sku_accurate?.trim() || d.catatan?.trim()),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      setFormState((prev) => ({ ...prev, ...d }));
      setFormDirty(true);
    },
  });

  useEffect(() => {
    setTabDirty(parentTab.id, formDirty);
  }, [formDirty, parentTab.id, setTabDirty]);

  const activeCategoryName = formState.kategori || defaultToolCategory;

  const localAuto = useMemo(
    () => calcNextToolCodes(tools, categories, activeCategoryName),
    [tools, categories, activeCategoryName]
  );

  useEffect(() => {
    if (!drawerOpen || formState.id) return;
    let active = true;
    void fetchPreviewMasterAutoNumber('tool', activeCategoryName).then((res) => {
      if (!active || !res) return;
      setServerPreview({
        scope: activeCategoryName,
        id_item: typeof res.id_item === 'string' ? res.id_item : undefined,
        kode_alat: typeof res.kode_alat === 'string' ? res.kode_alat : undefined,
      });
    });
    return () => {
      active = false;
    };
  }, [drawerOpen, formState.id, activeCategoryName, tools.length]);

  const scopedPreview = serverPreview?.scope === activeCategoryName ? serverPreview : null;

  const effectiveIdItem = formState.id
    ? formState.id_item || localAuto.idItem
    : scopedPreview?.id_item || localAuto.idItem;

  const effectiveKodeAlat = formState.id
    ? formState.kode_alat || localAuto.kodeAlat
    : scopedPreview?.kode_alat || localAuto.kodeAlat;

  const duplicateSkuTool = useMemo(() => {
    const cleanSku = normalizeUppercaseCode(formState.kode_sku_accurate);
    if (!cleanSku) return null;
    return (
      tools.find(
        (t) =>
          t.id !== formState.id &&
          normalizeUppercaseCode(t.kode_sku_accurate) === cleanSku
      ) || null
    );
  }, [formState.id, formState.kode_sku_accurate, tools]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tools.filter((t) => {
      if (filterKondisi !== 'all' && t.kondisi !== filterKondisi) return false;
      if (!q) return true;
      return (
        t.kode_alat.toLowerCase().includes(q) ||
        (t.id_item || '').toLowerCase().includes(q) ||
        (t.kode_sku_accurate || '').toLowerCase().includes(q) ||
        t.nama_alat.toLowerCase().includes(q) ||
        t.kategori.toLowerCase().includes(q) ||
        t.lokasi_simpan.toLowerCase().includes(q)
      );
    });
  }, [tools, filterKondisi, search]);

  const openNew = () => {
    if (!canEdit) return;
    setServerPreview(null);
    setFormState({
      id_item: '',
      kode_alat: '',
      kode_prefix: 'ALT',
      kode_sku_accurate: '',
      nama_alat: '',
      kategori: defaultToolCategory,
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
    setFormState({
      ...t,
      kode_sku_accurate: normalizeUppercaseCode(t.kode_sku_accurate),
    });
    setFormDirty(false);
    setDrawerOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    if (!formState.nama_alat?.trim()) {
      alert('Nama alat kerja wajib diisi.');
      return;
    }
    if (duplicateSkuTool) {
      alert(
        `Kode SKU Accurate "${normalizeUppercaseCode(formState.kode_sku_accurate)}" sudah dipakai pada Alat ${duplicateSkuTool.kode_alat}.`
      );
      return;
    }

    let finalKodeAlat = effectiveKodeAlat;
    let finalIdItem = effectiveIdItem;
    if (!formState.id) {
      const fresh = await fetchPreviewMasterAutoNumber('tool', activeCategoryName);
      if (fresh) {
        if (typeof fresh.kode_alat === 'string' && fresh.kode_alat) finalKodeAlat = fresh.kode_alat;
        if (typeof fresh.id_item === 'string' && fresh.id_item) finalIdItem = fresh.id_item;
      }
    }

    const total = Math.max(0, Number(formState.jumlah_total ?? 1));
    const avail = Math.max(0, Math.min(total, Number(formState.jumlah_tersedia ?? total)));
    try {
      await saveTool.mutateAsync({
        id: formState.id,
        id_item: finalIdItem,
        kode_alat: finalKodeAlat.trim().toUpperCase(),
        kode_prefix: localAuto.prefix,
        kode_sku_accurate: normalizeUppercaseCode(formState.kode_sku_accurate),
        nama_alat: formState.nama_alat.trim(),
        kategori: activeCategoryName.trim(),
        lokasi_simpan: (formState.lokasi_simpan || 'Workshop MTC').trim(),
        jumlah_total: total,
        jumlah_tersedia: avail,
        kondisi: formState.kondisi || 'Baik',
        catatan: (formState.catatan || '').trim(),
        is_active: formState.is_active ?? true,
        created_by: formState.id ? undefined : currentUser?.id,
      });
      toolDraft.clearDraft();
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
      width: '130px',
      sortValue: (r) => r.kode_alat,
      filterValue: (r) => `${r.kode_alat} ${r.id_item || ''}`,
      render: (r) => (
        <div>
          <p className="font-mono font-semibold text-amber-700 dark:text-amber-300">{r.kode_alat}</p>
          <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {r.id_item || '-'}
          </p>
        </div>
      ),
    },
    {
      key: 'kode_sku_accurate',
      header: 'Kode SKU',
      width: '130px',
      sortValue: (r) => r.kode_sku_accurate || '',
      filterValue: (r) => r.kode_sku_accurate || '',
      render: (r) => (
        <span className="font-mono text-xs text-slate-700 dark:text-slate-200 tabular-nums">
          {r.kode_sku_accurate || '-'}
        </span>
      ),
    },
    {
      key: 'name',
      header: 'Nama Alat Kerja',
      sortValue: (r) => r.nama_alat || '',
      filterValue: (r) => `${r.nama_alat} ${r.kategori || ''}`,
      render: (r) => (
        <div>
          <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{r.nama_alat}</p>
          <p className="text-[11px] text-[#475569] dark:text-slate-400">{r.kategori}</p>
        </div>
      ),
    },
    {
      key: 'lokasi',
      header: 'Lokasi Simpan',
      width: '160px',
      sortValue: (r) => r.lokasi_simpan || '',
      filterValue: (r) => r.lokasi_simpan || '',
      render: (r) => <span className="text-slate-700 dark:text-slate-200">{r.lokasi_simpan}</span>,
    },
    {
      key: 'qty',
      header: 'Tersedia / Total',
      width: '130px',
      align: 'center',
      sortValue: (r) => Number(r.jumlah_tersedia ?? 0),
      filterValue: (r) => `${r.jumlah_tersedia} / ${r.jumlah_total}`,
      render: (r) => (
        <span className="font-mono font-semibold tabular-nums text-amber-800 dark:text-amber-300">
          {r.jumlah_tersedia} / {r.jumlah_total}
        </span>
      ),
    },
    {
      key: 'kondisi',
      header: 'Kondisi',
      width: '140px',
      sortValue: (r) => r.kondisi || '',
      filterValue: (r) => r.kondisi || '',
      render: (r) => (
        <StatusBadge
          tone={
            r.kondisi === 'Baik' ? 'normal' : r.kondisi === 'Perlu Perbaikan' ? 'waspada' : 'kritis'
          }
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
      sortable: false,
      filterable: false,
      render: (r) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openEdit(r);
          }}
          className="luxury-tactile px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer"
        >
          {canEdit ? 'Edit' : 'Lihat'}
        </button>
      ),
    },
  ];

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4">
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 sm:p-5 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
            Indeks Mandiri Master Tools (`TLS-XXXXXX`) · Sinkron Peminjaman Alat
          </span>
          <h2 className="text-lg sm:text-xl font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-0.5">
            Master Alat Kerja Maintenance
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400">
            Katalog alat kerja (`tools_master`) terpisah dari Master Sparepart dengan penomoran otomatis anti-duplikat.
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

      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <FlaticonIcon name="search" size="sm" className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari ID alat, kode, SKU, nama, atau lokasi"
            className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
          />
        </div>
        <SearchableSelect
          value={filterKondisi}
          onChange={(val) =>
            setFilterKondisi(val as 'all' | 'Baik' | 'Perlu Perbaikan' | 'Rusak')
          }
          className="luxury-input px-3 py-2 rounded-xl text-xs"
        >
          <option value="all">Semua Kondisi ({tools.length})</option>
          <option value="Baik">Baik</option>
          <option value="Perlu Perbaikan">Perlu Perbaikan</option>
          <option value="Rusak">Rusak</option>
        </SearchableSelect>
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

      <DraggableModal
        open={drawerOpen}
        onClose={() => {
          setFormDirty(false);
          setDrawerOpen(false);
        }}
        title={formState.id ? `Edit Alat: ${effectiveKodeAlat}` : 'Tambah Alat Kerja Baru'}
        icon="tool-box"
        size="md"
        isDirty={formDirty}
        footerLeft={
          canEdit && formState.id ? (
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
          ) : undefined
        }
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => {
                if (formDirty && !window.confirm('Buang perubahan data alat?')) return;
                setFormDirty(false);
                setDrawerOpen(false);
              }}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            {canEdit && (
              <TactileButton
                variant="gold"
                disabled={saveTool.isPending || Boolean(duplicateSkuTool)}
                onClick={handleSave}
                icon="disk"
                iconVariant="sr"
                className="px-5 py-2 text-xs"
              >
                {saveTool.isPending ? 'Menyimpan' : 'Simpan Alat'}
              </TactileButton>
            )}
          </>
        }
      >
        <form onSubmit={handleSave} className="space-y-3.5">
          <LocalDraftBadge
            hasDraft={toolDraft.hasDraft}
            lastSavedAt={toolDraft.lastSavedAt}
            onResetDraft={() => {
              toolDraft.clearDraft();
              setFormState({
                id_item: '',
                kode_alat: '',
                kode_prefix: 'ALT',
                kode_sku_accurate: '',
                nama_alat: '',
                kategori: defaultToolCategory,
                lokasi_simpan: 'Workshop MTC',
                jumlah_total: 1,
                jumlah_tersedia: 1,
                kondisi: 'Baik',
                catatan: '',
                is_active: true,
              });
              setFormDirty(false);
            }}
            compact
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <AutoCodeField
              label="ID Alat (Index Tools)"
              value={effectiveIdItem}
              leadingIcon="database"
              badgeText={formState.id ? 'Terkunci' : 'Auto'}
            />
            <AutoCodeField
              label="Kode Alat (Barcode Fisik)"
              value={effectiveKodeAlat}
              leadingIcon="qrcode"
              badgeText={formState.id ? 'Terkunci' : 'Auto'}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
                Kategori Alat
              </label>
              <SearchableSelect
                disabled={!canEdit}
                value={activeCategoryName}
                onChange={(val) => {
                  const catObj = categories.find((c) => c.kategori === val);
                  setFormState((s) => ({
                    ...s,
                    kategori: val,
                    kode_prefix: catObj?.kode_prefix || 'ALT',
                  }));
                  setFormDirty(true);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                {categories.length === 0 && (
                  <option value="Alat Kerja MTC">Alat Kerja MTC (ALT)</option>
                )}
                {!categories.some((c) => c.kategori === activeCategoryName) && (
                  <option value={activeCategoryName}>{activeCategoryName}</option>
                )}
                {categories.map((c) => (
                  <option key={c.id} value={c.kategori}>
                    {c.kategori} ({c.kode_prefix})
                  </option>
                ))}
              </SearchableSelect>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400">
                  Kode SKU (ID Accurate)
                </label>
                <span className="text-[10px] text-slate-500 dark:text-slate-400">Manual · Opsional</span>
              </div>
              <input
                disabled={!canEdit}
                type="text"
                value={formState.kode_sku_accurate || ''}
                onChange={(e) => {
                  setFormState((s) => ({
                    ...s,
                    kode_sku_accurate: e.target.value.toUpperCase(),
                  }));
                  setFormDirty(true);
                }}
                onBlur={() =>
                  setFormState((s) => ({
                    ...s,
                    kode_sku_accurate: normalizeUppercaseCode(s.kode_sku_accurate),
                  }))
                }
                placeholder="SKU Accurate (jika ada)"
                className={`luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono uppercase ${
                  duplicateSkuTool ? 'border-red-500/60' : ''
                }`}
              />
              {duplicateSkuTool && (
                <p className="text-[10px] text-red-700 dark:text-red-300 mt-1">
                  SKU sudah terdaftar pada Alat {duplicateSkuTool.kode_alat}.
                </p>
              )}
            </div>
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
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
              <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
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
            <div>
              <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">Kondisi</label>
              <SearchableSelect
                disabled={!canEdit}
                value={formState.kondisi || 'Baik'}
                onChange={(val) => {
                  setFormState((s) => ({
                    ...s,
                    kondisi: val as ToolMasterRecord['kondisi'],
                  }));
                  setFormDirty(true);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
              >
                <option value="Baik">Baik</option>
                <option value="Perlu Perbaikan">Perlu Perbaikan</option>
                <option value="Rusak">Rusak</option>
              </SearchableSelect>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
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
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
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
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">Catatan</label>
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
      </DraggableModal>
    </div>
  );
};
