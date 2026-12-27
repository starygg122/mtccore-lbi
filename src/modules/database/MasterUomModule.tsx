import React, { useEffect, useMemo, useState } from 'react';
import {
  AssetCategory,
  AssetDivisi,
  SparepartCategory,
  UomUnit,
  fetchPreviewMasterAutoNumber,
  useAssetCategories,
  useDeleteAssetCategory,
  useDeleteSparepartCategory,
  useDeleteUomUnit,
  useSaveAssetCategory,
  useSaveSparepartCategory,
  useSaveUomUnit,
  useSparepartCategories,
  useUomUnits,
} from '../../hooks/useMasterDatabaseQueries';
import { isAdminOrSuper } from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { getErrorMessage } from '../../lib/supabase';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { SecondarySidebar, SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { AutoCodeField } from '../../components/ui/AutoCodeField';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import {
  calcNextAssetCategoryCode,
  calcNextSparepartCategoryCode,
  calcNextUomCode,
} from '../../lib/masterAutoNumber';

interface Props {
  parentTab: WorkspaceTab;
  embedded?: boolean;
}

type UomSecView = 'sparepart_cat' | 'uom' | 'asset_cat';

export const MasterUomModule: React.FC<Props> = ({ parentTab: _parentTab, embedded = false }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const [secView, setSecView] = useState<UomSecView>('sparepart_cat');
  const uomPerm = useModulePermission('master_uom', secView);
  const canEdit = isAdminOrSuper(currentUser?.role) && (uomPerm.create || uomPerm.edit);

  const { data: spCats = [], isLoading: loadingSp } = useSparepartCategories();
  const { data: uoms = [], isLoading: loadingUom } = useUomUnits();
  const { data: assetCats = [], isLoading: loadingAssetCat } = useAssetCategories();

  const saveSpCat = useSaveSparepartCategory();
  const deleteSpCat = useDeleteSparepartCategory();
  const saveUom = useSaveUomUnit();
  const deleteUom = useDeleteUomUnit();
  const saveAssetCat = useSaveAssetCategory();
  const deleteAssetCat = useDeleteAssetCategory();

  const [secCollapsed, setSecCollapsed] = useState(false);
  const [search, setSearch] = useState('');

  // Drawer states
  const [spDrawerOpen, setSpDrawerOpen] = useState(false);
  const [spForm, setSpForm] = useState<Partial<SparepartCategory>>({
    kategori: '',
    kode_prefix: '',
    lacak_stok: true,
    urut: 10,
    is_active: true,
  });

  const [uomDrawerOpen, setUomDrawerOpen] = useState(false);
  const [uomForm, setUomForm] = useState<Partial<UomUnit>>({
    kode_satuan: '',
    nama_satuan: '',
    deskripsi: '',
    is_active: true,
  });

  const [acDrawerOpen, setAcDrawerOpen] = useState(false);
  const [acForm, setAcForm] = useState<{
    id?: string;
    pekerjaan: string;
    area: string;
    divisi: AssetDivisi;
    daftarText: string;
    is_active: boolean;
  }>({
    pekerjaan: '',
    area: '',
    divisi: 'Mesin Produksi',
    daftarText: '',
    is_active: true,
  });

  const secItems: SecBarItem[] = useMemo(
    () =>
      uomPerm.filterSecItems([
        {
          id: 'sparepart_cat',
          label: 'Kategori Sparepart',
          description: 'Prefix kode & lacak stok',
          icon: 'layers',
          badge: spCats.length,
          badgeTone: 'gold',
        },
        {
          id: 'uom',
          label: 'Satuan (UOM)',
          description: 'Unit pengukuran barang',
          icon: 'tags',
          badge: uoms.length,
        },
        {
          id: 'asset_cat',
          label: 'Kategori Pekerjaan',
          description: 'Master_Kategori mesin',
          icon: 'microchip',
          badge: assetCats.length,
        },
      ]),
    [uomPerm, spCats.length, uoms.length, assetCats.length]
  );

  useEffect(() => {
    if (secItems.length > 0 && !secItems.some((it) => it.id === secView)) {
      setSecView(secItems[0].id as UomSecView);
    }
  }, [secItems, secView]);

  const filteredSpCats = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return spCats;
    return spCats.filter(
      (c) => c.kategori.toLowerCase().includes(q) || c.kode_prefix.toLowerCase().includes(q)
    );
  }, [spCats, search]);

  const filteredUoms = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return uoms;
    return uoms.filter(
      (u) =>
        u.kode_satuan.toLowerCase().includes(q) ||
        u.nama_satuan.toLowerCase().includes(q) ||
        u.deskripsi.toLowerCase().includes(q)
    );
  }, [uoms, search]);

  const filteredAssetCats = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return assetCats;
    return assetCats.filter(
      (c) =>
        c.pekerjaan.toLowerCase().includes(q) ||
        c.area.toLowerCase().includes(q) ||
        c.divisi.toLowerCase().includes(q)
    );
  }, [assetCats, search]);

   const openAdd = () => {
    if (!canEdit) return;
    if (secView === 'sparepart_cat') {
      const nextCatCode = calcNextSparepartCategoryCode(spCats);
      setSpForm({
        category_code: nextCatCode,
        kategori: '',
        kode_prefix: '',
        lacak_stok: true,
        urut: spCats.length + 1,
        is_active: true,
      });
      setSpDrawerOpen(true);
      void fetchPreviewMasterAutoNumber('sparepart_category').then((res) => {
        if (res && typeof res.category_code === 'string') {
          setSpForm((s) => (s.id ? s : { ...s, category_code: res.category_code as string }));
        }
      });
    } else if (secView === 'uom') {
      const nextUom = calcNextUomCode(uoms);
      setUomForm({
        uom_code: nextUom,
        kode_satuan: '',
        nama_satuan: '',
        deskripsi: '',
        is_active: true,
      });
      setUomDrawerOpen(true);
      void fetchPreviewMasterAutoNumber('uom').then((res) => {
        if (res && typeof res.uom_code === 'string') {
          setUomForm((s) => (s.id ? s : { ...s, uom_code: res.uom_code as string }));
        }
      });
    } else {
      setAcForm({
        pekerjaan: '',
        area: '',
        divisi: 'Mesin Produksi',
        daftarText: '',
        is_active: true,
      });
      setAcDrawerOpen(true);
    }
  };

  const duplicatePrefixCat = useMemo(() => {
    const clean = (spForm.kode_prefix || '').trim().toUpperCase();
    if (!clean) return null;
    return (
      spCats.find(
        (c) => c.id !== spForm.id && c.kode_prefix.trim().toUpperCase() === clean
      ) || null
    );
  }, [spForm.id, spForm.kode_prefix, spCats]);

  const spColumns: VirtualColumn<SparepartCategory>[] = [
    {
      key: 'cat_code',
      header: 'ID Kategori',
      width: '115px',
      sortValue: (r) => r.category_code || '',
      filterValue: (r) => r.category_code || '',
      render: (r) => (
        <span className="font-mono font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
          {r.category_code || '-'}
        </span>
      ),
    },
    {
      key: 'prefix',
      header: 'Singkatan (Prefix)',
      width: '140px',
      sortValue: (r) => r.kode_prefix || '',
      filterValue: (r) => r.kode_prefix || '',
      render: (r) => (
        <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 font-mono font-semibold text-xs text-amber-800 dark:text-amber-300">
          {r.kode_prefix || '-'}
        </span>
      ),
    },
    {
      key: 'kategori',
      header: 'Nama Kategori',
      sortValue: (r) => r.kategori || '',
      filterValue: (r) => r.kategori || '',
      render: (r) => <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{r.kategori}</span>,
    },
    {
      key: 'lacak',
      header: 'Lacak Stok',
      width: '120px',
      align: 'center',
      sortValue: (r) => (r.lacak_stok ? 'Ya' : 'Tidak'),
      filterValue: (r) => (r.lacak_stok ? 'Ya' : 'Tidak'),
      render: (r) => (
        <StatusBadge
          tone={r.lacak_stok ? 'normal' : 'neutral'}
          icon={false}
          label={r.lacak_stok ? 'Ya' : 'Tidak'}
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
      render: (r) =>
        canEdit ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setSpForm(r);
              setSpDrawerOpen(true);
            }}
            className="luxury-tactile px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer"
          >
            Edit
          </button>
        ) : null,
    },
  ];

  const uomColumns: VirtualColumn<UomUnit>[] = [
    {
      key: 'uom_code',
      header: 'ID UOM',
      width: '105px',
      sortValue: (r) => r.uom_code || '',
      filterValue: (r) => r.uom_code || '',
      render: (r) => (
        <span className="font-mono font-semibold text-[#475569] dark:text-slate-400 tabular-nums">
          {r.uom_code || '-'}
        </span>
      ),
    },
    {
      key: 'kode',
      header: 'Simbol Satuan',
      width: '130px',
      sortValue: (r) => r.kode_satuan || '',
      filterValue: (r) => r.kode_satuan || '',
      render: (r) => <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">{r.kode_satuan}</span>,
    },
    {
      key: 'nama',
      header: 'Nama Satuan',
      width: '180px',
      sortValue: (r) => r.nama_satuan || '',
      filterValue: (r) => r.nama_satuan || '',
      render: (r) => <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{r.nama_satuan}</span>,
    },
    {
      key: 'desc',
      header: 'Deskripsi',
      sortValue: (r) => r.deskripsi || '',
      filterValue: (r) => r.deskripsi || '',
      render: (r) => <span className="text-[#475569] dark:text-slate-400">{r.deskripsi || '-'}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      width: '110px',
      sortValue: (r) => (r.is_active ? 'Aktif' : 'Nonaktif'),
      filterValue: (r) => (r.is_active ? 'Aktif' : 'Nonaktif'),
      render: (r) => (
        <StatusBadge
          tone={r.is_active ? 'normal' : 'neutral'}
          dot
          label={r.is_active ? 'Aktif' : 'Nonaktif'}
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
      render: (r) =>
        canEdit ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setUomForm(r);
              setUomDrawerOpen(true);
            }}
            className="luxury-tactile px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer"
          >
            Edit
          </button>
        ) : null,
    },
  ];

  const acColumns: VirtualColumn<AssetCategory>[] = [
    {
      key: 'code',
      header: 'ID Kategori',
      width: '115px',
      sortValue: (r) => r.category_code || '',
      filterValue: (r) => r.category_code || '',
      render: (r) => (
        <span className="font-mono font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
          {r.category_code || '-'}
        </span>
      ),
    },
    {
      key: 'pekerjaan',
      header: 'Pekerjaan',
      sortValue: (r) => r.pekerjaan || '',
      filterValue: (r) => r.pekerjaan || '',
      render: (r) => <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{r.pekerjaan}</span>,
    },
    {
      key: 'divisi',
      header: 'Divisi',
      width: '150px',
      sortValue: (r) => r.divisi || '',
      filterValue: (r) => r.divisi || '',
      render: (r) => <StatusBadge tone="gold" icon={false} label={r.divisi} />,
    },
    {
      key: 'area',
      header: 'Area',
      width: '160px',
      sortValue: (r) => r.area || '',
      filterValue: (r) => r.area || '',
      render: (r) => <span className="text-[#475569] dark:text-slate-400">{r.area || '-'}</span>,
    },
    {
      key: 'mesin',
      header: 'Daftar Mesin',
      width: '130px',
      align: 'center',
      sortValue: (r) => (Array.isArray(r.daftar_mesin) ? r.daftar_mesin.length : 0),
      filterValue: (r) =>
        Array.isArray(r.daftar_mesin)
          ? `${r.daftar_mesin.length} mesin ${r.daftar_mesin.join(' ')}`
          : '0 mesin',
      render: (r) => (
        <span className="font-mono font-bold text-amber-700 dark:text-amber-300">
          {Array.isArray(r.daftar_mesin) ? r.daftar_mesin.length : 0} mesin
        </span>
      ),
    },
    {
      key: 'aksi',
      header: 'Aksi',
      width: '90px',
      align: 'right',
      sortable: false,
      filterable: false,
      render: (r) =>
        canEdit ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setAcForm({
                id: r.id,
                pekerjaan: r.pekerjaan,
                area: r.area,
                divisi: r.divisi,
                daftarText: Array.isArray(r.daftar_mesin) ? r.daftar_mesin.join(', ') : '',
                is_active: r.is_active,
              });
              setAcDrawerOpen(true);
            }}
            className="luxury-tactile px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer"
          >
            Edit
          </button>
        ) : null,
    },
  ];

  return (
    <div className={embedded ? 'w-full space-y-4' : 'w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20'}>
      <div className={embedded ? 'w-full space-y-4' : 'flex flex-col lg:flex-row gap-4 items-start'}>
        {!embedded ? (
          <SecondarySidebar
            title="Kategori & UOM"
            items={secItems}
            activeItemId={secView}
            onSelect={(id) => {
              setSecView(id as UomSecView);
              setSearch('');
            }}
            collapsed={secCollapsed}
            onToggleCollapse={() => setSecCollapsed((p) => !p)}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-1.5 bg-white dark:bg-[#152033] p-1.5 rounded-xl border border-slate-200 dark:border-slate-700/60">
            {secItems.map((it) => (
              <button
                key={it.id}
                type="button"
                onClick={() => {
                  setSecView(it.id as UomSecView);
                  setSearch('');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors ${
                  secView === it.id
                    ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                    : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] border border-transparent'
                }`}
              >
                <FlaticonIcon name={it.icon || 'layers'} size="xs" />
                <span>{it.label}</span>
                {typeof it.badge === 'number' && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-slate-100/80 dark:bg-white/[0.05] text-amber-700 dark:text-amber-300 tabular-nums">
                    {it.badge}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        <div className="flex-1 min-w-0 w-full space-y-4">
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 sm:p-5 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg sm:text-xl font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                {secView === 'sparepart_cat'
                  ? 'Kategori Sparepart & Prefix Kode Barang'
                  : secView === 'uom'
                  ? 'Master Satuan (UOM)'
                  : 'Kategori Pekerjaan & Pengelompokan Mesin'}
              </h2>
              <p className="text-xs text-[#475569] dark:text-slate-400">
                Referensi standar kategori, prefix otomatis (`FM`, `CS`, `EL`), satuan, dan kelompok mesin.
              </p>
            </div>
            {canEdit && (
              <TactileButton
                variant="gold"
                onClick={openAdd}
                icon="plus"
                iconVariant="sr"
                className="px-4 py-2 text-xs"
              >
                Tambah Data
              </TactileButton>
            )}
          </div>

          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5">
            <div className="relative w-full sm:w-80">
              <FlaticonIcon
                name="search"
                size="sm"
                className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari kategori, prefix, atau satuan"
                className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
              />
            </div>
          </div>

          {secView === 'sparepart_cat' && (
            <VirtualTable
              data={filteredSpCats}
              columns={spColumns}
              getRowKey={(r) => r.id}
              isLoading={loadingSp}
              emptyIcon="layers"
            />
          )}

          {secView === 'uom' && (
            <VirtualTable
              data={filteredUoms}
              columns={uomColumns}
              getRowKey={(r) => r.id}
              isLoading={loadingUom}
              emptyIcon="tags"
            />
          )}

          {secView === 'asset_cat' && (
            <VirtualTable
              data={filteredAssetCats}
              columns={acColumns}
              getRowKey={(r) => r.id}
              isLoading={loadingAssetCat}
              emptyIcon="microchip"
            />
          )}
        </div>
      </div>

      {/* Modal Kategori Sparepart */}
      <DraggableModal
        open={spDrawerOpen}
        onClose={() => setSpDrawerOpen(false)}
        title={spForm.id ? 'Edit Kategori Sparepart' : 'Tambah Kategori Sparepart'}
        icon="layers"
        size="sm"
        footerLeft={
          canEdit && spForm.id ? (
            <TactileButton
              variant="danger"
              onClick={async () => {
                if (!window.confirm('Hapus kategori ini?')) return;
                await deleteSpCat.mutateAsync(spForm.id!);
                setSpDrawerOpen(false);
              }}
              icon="trash"
              className="px-3 py-2 text-xs"
            >
              Hapus
            </TactileButton>
          ) : undefined
        }
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setSpDrawerOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={saveSpCat.isPending || Boolean(duplicatePrefixCat)}
              onClick={async () => {
                if (!spForm.kategori?.trim()) return alert('Nama kategori wajib diisi.');
                const cleanPrefix = (spForm.kode_prefix || '')
                  .trim()
                  .toUpperCase()
                  .replace(/[^A-Z]/g, '');
                if (!/^[A-Z]{2,4}$/.test(cleanPrefix)) {
                  return alert(
                    'Kode Singkatan Kategori wajib 2–4 huruf kapital (contoh: FM, EL, PN, UT).'
                  );
                }
                if (duplicatePrefixCat) {
                  return alert(
                    `Singkatan "${cleanPrefix}" sudah digunakan pada kategori "${duplicatePrefixCat.kategori}".`
                  );
                }
                try {
                  await saveSpCat.mutateAsync({
                    id: spForm.id,
                    kategori: spForm.kategori.trim(),
                    kode_prefix: cleanPrefix,
                    lacak_stok: spForm.lacak_stok ?? true,
                    urut: Number(spForm.urut ?? spCats.length + 1),
                    is_active: spForm.is_active ?? true,
                  });
                  setSpDrawerOpen(false);
                } catch (err: unknown) {
                  alert('Gagal menyimpan kategori: ' + getErrorMessage(err));
                }
              }}
              icon="disk"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              Simpan
            </TactileButton>
          </>
        }
      >
        <div className="space-y-3">
          <AutoCodeField
            label="ID Kategori Sistem"
            value={spForm.category_code || calcNextSparepartCategoryCode(spCats)}
            leadingIcon="layers"
            badgeText={spForm.id ? 'Terkunci' : 'Auto'}
          />
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Nama Kategori *
            </label>
            <input
              type="text"
              value={spForm.kategori || ''}
              onChange={(e) => setSpForm((s) => ({ ...s, kategori: e.target.value }))}
              placeholder="Contoh: Pneumatic & Hydraulic"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">
                Kode Singkatan Kategori (2–4 Huruf Kapital) *
              </label>
              <span className="text-[10px] text-amber-700 dark:text-amber-300">Wajib Unik</span>
            </div>
            <input
              type="text"
              maxLength={4}
              value={spForm.kode_prefix || ''}
              onChange={(e) =>
                setSpForm((s) => ({
                  ...s,
                  kode_prefix: e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4),
                }))
              }
              placeholder="FM / EL / PN / UT"
              className={`luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono font-semibold uppercase ${
                duplicatePrefixCat ? 'border-red-500/60' : ''
              }`}
            />
            {duplicatePrefixCat ? (
              <p className="text-[10px] text-red-700 dark:text-red-300 mt-1">
                Singkatan sudah dipakai oleh kategori &ldquo;{duplicatePrefixCat.kategori}&rdquo;.
              </p>
            ) : (
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                Menjadi awalan otomatis Kode Barang (contoh: {spForm.kode_prefix || 'FM'}-001)
              </p>
            )}
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={spForm.lacak_stok ?? true}
              onChange={(e) => setSpForm((s) => ({ ...s, lacak_stok: e.target.checked }))}
              className="rounded accent-amber-600 dark:accent-[#f59e0b]"
            />
            Lacak Stok Gudang
          </label>
        </div>
      </DraggableModal>

      {/* Modal UOM */}
      <DraggableModal
        open={uomDrawerOpen}
        onClose={() => setUomDrawerOpen(false)}
        title={uomForm.id ? 'Edit Satuan UOM' : 'Tambah Satuan UOM'}
        icon="tags"
        size="sm"
        footerLeft={
          canEdit && uomForm.id ? (
            <TactileButton
              variant="danger"
              onClick={async () => {
                if (!window.confirm('Hapus satuan ini?')) return;
                await deleteUom.mutateAsync(uomForm.id!);
                setUomDrawerOpen(false);
              }}
              icon="trash"
              className="px-3 py-2 text-xs"
            >
              Hapus
            </TactileButton>
          ) : undefined
        }
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setUomDrawerOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={saveUom.isPending}
              onClick={async () => {
                if (!uomForm.kode_satuan?.trim() || !uomForm.nama_satuan?.trim()) {
                  return alert('Kode satuan dan nama satuan wajib diisi.');
                }
                try {
                  await saveUom.mutateAsync({
                    id: uomForm.id,
                    kode_satuan: uomForm.kode_satuan.trim().toLowerCase(),
                    nama_satuan: uomForm.nama_satuan.trim(),
                    deskripsi: (uomForm.deskripsi || '').trim(),
                    is_active: uomForm.is_active ?? true,
                  });
                  setUomDrawerOpen(false);
                } catch (err: unknown) {
                  alert('Gagal menyimpan satuan UOM: ' + getErrorMessage(err));
                }
              }}
              icon="disk"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              Simpan
            </TactileButton>
          </>
        }
      >
        <div className="space-y-3">
          <AutoCodeField
            label="ID Satuan Sistem"
            value={uomForm.uom_code || calcNextUomCode(uoms)}
            leadingIcon="database"
            badgeText={uomForm.id ? 'Terkunci' : 'Auto'}
          />
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Simbol Satuan *
            </label>
            <input
              type="text"
              value={uomForm.kode_satuan || ''}
              onChange={(e) => setUomForm((s) => ({ ...s, kode_satuan: e.target.value }))}
              placeholder="pcs"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono font-bold"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Nama Satuan *
            </label>
            <input
              type="text"
              value={uomForm.nama_satuan || ''}
              onChange={(e) => setUomForm((s) => ({ ...s, nama_satuan: e.target.value }))}
              placeholder="Pieces"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Deskripsi</label>
            <input
              type="text"
              value={uomForm.deskripsi || ''}
              onChange={(e) => setUomForm((s) => ({ ...s, deskripsi: e.target.value }))}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
        </div>
      </DraggableModal>

      {/* Modal Kategori Pekerjaan Mesin */}
      <DraggableModal
        open={acDrawerOpen}
        onClose={() => setAcDrawerOpen(false)}
        title={acForm.id ? 'Edit Kategori Pekerjaan' : 'Tambah Kategori Pekerjaan'}
        icon="microchip"
        size="sm"
        footerLeft={
          canEdit && acForm.id ? (
            <TactileButton
              variant="danger"
              onClick={async () => {
                if (!window.confirm('Hapus kategori pekerjaan ini?')) return;
                await deleteAssetCat.mutateAsync(acForm.id!);
                setAcDrawerOpen(false);
              }}
              icon="trash"
              className="px-3 py-2 text-xs"
            >
              Hapus
            </TactileButton>
          ) : undefined
        }
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setAcDrawerOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={saveAssetCat.isPending}
              onClick={async () => {
                if (!acForm.pekerjaan.trim()) return alert('Nama pekerjaan wajib diisi.');
                try {
                  await saveAssetCat.mutateAsync({
                    id: acForm.id,
                    pekerjaan: acForm.pekerjaan.trim(),
                    area: acForm.area.trim(),
                    divisi: acForm.divisi,
                    daftar_mesin: acForm.daftarText
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                    is_active: acForm.is_active,
                  });
                  setAcDrawerOpen(false);
                } catch (err: unknown) {
                  alert('Gagal menyimpan kategori pekerjaan: ' + getErrorMessage(err));
                }
              }}
              icon="disk"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              Simpan
            </TactileButton>
          </>
        }
      >
        <div className="space-y-3">
          <AutoCodeField
            label="ID Kategori Pekerjaan"
            value={
              acForm.id
                ? assetCats.find((x) => x.id === acForm.id)?.category_code || 'KPK-01'
                : calcNextAssetCategoryCode(assetCats)
            }
            leadingIcon="microchip"
            badgeText={acForm.id ? 'Terkunci' : 'Auto'}
          />
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Nama Pekerjaan *
            </label>
            <input
              type="text"
              value={acForm.pekerjaan}
              onChange={(e) => setAcForm((s) => ({ ...s, pekerjaan: e.target.value }))}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Divisi</label>
            <SearchableSelect
              value={acForm.divisi}
              onChange={(val) => setAcForm((s) => ({ ...s, divisi: val as AssetDivisi }))}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              <option value="Mesin Produksi">Mesin Produksi</option>
              <option value="Facility">Facility</option>
              <option value="Utility">Utility</option>
            </SearchableSelect>
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Area</label>
            <input
              type="text"
              value={acForm.area}
              onChange={(e) => setAcForm((s) => ({ ...s, area: e.target.value }))}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Daftar Kode Mesin (pisahkan dengan koma)
            </label>
            <textarea
              rows={3}
              value={acForm.daftarText}
              onChange={(e) => setAcForm((s) => ({ ...s, daftarText: e.target.value }))}
              placeholder="MSN-001, MSN-002"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono"
            />
          </div>
        </div>
      </DraggableModal>
    </div>
  );
};
