import React, { useEffect, useMemo, useState } from 'react';
import {
  fetchPreviewMasterAutoNumber,
  useDeleteVendor,
  useSaveVendor,
  useVendors,
  VendorRecord,
} from '../../hooks/useMasterDatabaseQueries';
import { isAdminOrSuper } from '../../lib/rbac';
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
import { calcNextVendorCode } from '../../lib/masterAutoNumber';

interface Props {
  parentTab: WorkspaceTab;
}

export const MasterVendorModule: React.FC<Props> = ({ parentTab }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const canEdit = isAdminOrSuper(currentUser?.role);

  const { data: vendors = [], isLoading } = useVendors();
  const saveVendor = useSaveVendor();
  const deleteVendor = useDeleteVendor();

  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'Aktif' | 'Nonaktif'>('all');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [formState, setFormState] = useState<Partial<VendorRecord>>({
    vendor_code: '',
    nama_vendor: '',
    kontak: '',
    telepon: '',
    email: '',
    alamat: '',
    catatan: '',
    status: 'Aktif',
  });

  const vendorDraft = useLocalDraftSync<Partial<VendorRecord>>({
    formKey: 'master_vendor',
    contextId: formState.id || 'new',
    data: formState,
    enabled: drawerOpen && canEdit,
    isDirty: (d) => Boolean(d.nama_vendor?.trim() || d.kontak?.trim() || d.telepon?.trim() || d.alamat?.trim()),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      setFormState((prev) => ({ ...prev, ...d }));
      setFormDirty(true);
    },
  });

  useEffect(() => {
    setTabDirty(parentTab.id, formDirty);
  }, [formDirty, parentTab.id, setTabDirty]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vendors.filter((v) => {
      if (filterStatus !== 'all' && v.status !== filterStatus) return false;
      if (!q) return true;
      return (
        v.vendor_code.toLowerCase().includes(q) ||
        v.nama_vendor.toLowerCase().includes(q) ||
        v.kontak.toLowerCase().includes(q) ||
        v.telepon.toLowerCase().includes(q)
      );
    });
  }, [vendors, filterStatus, search]);

  const openNew = () => {
    if (!canEdit) return;
    const autoCode = calcNextVendorCode(vendors);
    setFormState({
      vendor_code: autoCode,
      nama_vendor: '',
      kontak: '',
      telepon: '',
      email: '',
      alamat: '',
      catatan: '',
      status: 'Aktif',
    });
    setFormDirty(false);
    setDrawerOpen(true);
    void fetchPreviewMasterAutoNumber('vendor').then((res) => {
      if (res && typeof res.vendor_code === 'string') {
        setFormState((s) => (s.id ? s : { ...s, vendor_code: res.vendor_code as string }));
      }
    });
  };

  const openEdit = (v: VendorRecord) => {
    setFormState({ ...v });
    setFormDirty(false);
    setDrawerOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    if (!formState.vendor_code?.trim() || !formState.nama_vendor?.trim()) {
      alert('Kode vendor dan nama vendor wajib diisi.');
      return;
    }
    try {
      await saveVendor.mutateAsync({
        id: formState.id,
        vendor_code: formState.vendor_code.trim().toUpperCase(),
        nama_vendor: formState.nama_vendor.trim(),
        kontak: (formState.kontak || '').trim(),
        telepon: (formState.telepon || '').trim(),
        email: (formState.email || '').trim(),
        alamat: (formState.alamat || '').trim(),
        catatan: (formState.catatan || '').trim(),
        status: formState.status || 'Aktif',
      });
      vendorDraft.clearDraft();
      setFormDirty(false);
      setDrawerOpen(false);
    } catch (err: unknown) {
      alert('Gagal menyimpan vendor: ' + (err instanceof Error ? err.message : 'Error'));
    }
  };

  const columns: VirtualColumn<VendorRecord>[] = [
    {
      key: 'code',
      header: 'ID Vendor',
      width: '125px',
      sortValue: (r) => r.vendor_code || '',
      filterValue: (r) => r.vendor_code || '',
      render: (r) => <span className="font-mono font-extrabold text-amber-700 dark:text-amber-300">{r.vendor_code}</span>,
    },
    {
      key: 'name',
      header: 'Nama Supplier / Vendor',
      sortValue: (r) => r.nama_vendor || '',
      filterValue: (r) => `${r.nama_vendor} ${r.alamat || ''}`,
      render: (r) => (
        <div>
          <p className="font-bold text-[#0f172a] dark:text-[#f8fafc]">{r.nama_vendor}</p>
          <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate max-w-md">{r.alamat || '-'}</p>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'PIC & Telepon',
      width: '190px',
      sortValue: (r) => r.kontak || r.telepon || '',
      filterValue: (r) => `${r.kontak || ''} ${r.telepon || ''} ${r.email || ''}`,
      render: (r) => (
        <div>
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">{r.kontak || '-'}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{r.telepon || r.email || '-'}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '110px',
      sortValue: (r) => r.status || '',
      filterValue: (r) => r.status || '',
      render: (r) => (
        <StatusBadge
          tone={r.status === 'Aktif' ? 'normal' : 'neutral'}
          dot
          label={r.status}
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
            Database supplier · Gudangku
          </span>
          <h2 className="text-lg sm:text-xl font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-0.5">
            Master Vendor &amp; Supplier
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400">
            Katalog supplier sparepart, jasa fabrikasi, dan proyek (terhubung ke PO &amp; Rating Harga Vendor).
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
            Tambah Vendor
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
            placeholder="Cari ID vendor, nama supplier, atau PIC"
            className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
          />
        </div>
        <SearchableSelect
          value={filterStatus}
          onChange={(val) => setFilterStatus(val as 'all' | 'Aktif' | 'Nonaktif')}
          className="luxury-input px-3 py-2 rounded-xl text-xs"
        >
          <option value="all">Semua Status ({vendors.length})</option>
          <option value="Aktif">Aktif</option>
          <option value="Nonaktif">Nonaktif</option>
        </SearchableSelect>
      </div>

      <VirtualTable
        data={filtered}
        columns={columns}
        getRowKey={(r) => r.id}
        isLoading={isLoading}
        emptyIcon="document"
        emptyTitle="Belum ada data vendor"
        onRowClick={openEdit}
      />

      <DraggableModal
        open={drawerOpen}
        onClose={() => {
          setFormDirty(false);
          setDrawerOpen(false);
        }}
        title={formState.id ? `Edit Vendor: ${formState.vendor_code}` : 'Tambah Vendor Baru'}
        icon="document"
        size="md"
        isDirty={formDirty}
        footerLeft={
          canEdit && formState.id ? (
            <TactileButton
              variant="danger"
              onClick={async () => {
                if (!window.confirm(`Hapus vendor "${formState.nama_vendor}"?`)) return;
                await deleteVendor.mutateAsync(formState.id!);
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
                if (formDirty && !window.confirm('Buang perubahan data vendor?')) return;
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
                disabled={saveVendor.isPending}
                onClick={handleSave}
                icon="disk"
                iconVariant="sr"
                className="px-5 py-2 text-xs"
              >
                {saveVendor.isPending ? 'Menyimpan...' : 'Simpan Vendor'}
              </TactileButton>
            )}
          </>
        }
      >
        <form onSubmit={handleSave} className="space-y-3.5">
          <LocalDraftBadge
            hasDraft={vendorDraft.hasDraft}
            lastSavedAt={vendorDraft.lastSavedAt}
            onResetDraft={() => {
              vendorDraft.clearDraft();
              setFormState({
                vendor_code: calcNextVendorCode(vendors),
                nama_vendor: '',
                kontak: '',
                telepon: '',
                email: '',
                alamat: '',
                catatan: '',
                status: 'Aktif',
              });
              setFormDirty(false);
            }}
            compact
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <AutoCodeField
              label="ID Vendor"
              value={formState.vendor_code || calcNextVendorCode(vendors)}
              leadingIcon="document"
              badgeText={formState.id ? 'Terkunci' : 'Auto'}
            />
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Status</label>
              <SearchableSelect
                disabled={!canEdit}
                value={formState.status || 'Aktif'}
                onChange={(val) => {
                  setFormState((s) => ({ ...s, status: val as 'Aktif' | 'Nonaktif' }));
                  setFormDirty(true);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
              >
                <option value="Aktif">Aktif</option>
                <option value="Nonaktif">Nonaktif</option>
              </SearchableSelect>
            </div>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Nama Vendor *
            </label>
            <input
              required
              disabled={!canEdit}
              type="text"
              value={formState.nama_vendor || ''}
              onChange={(e) => {
                setFormState((s) => ({ ...s, nama_vendor: e.target.value }));
                setFormDirty(true);
              }}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Kontak / PIC
              </label>
              <input
                disabled={!canEdit}
                type="text"
                value={formState.kontak || ''}
                onChange={(e) => {
                  setFormState((s) => ({ ...s, kontak: e.target.value }));
                  setFormDirty(true);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                Telepon / WA
              </label>
              <input
                disabled={!canEdit}
                type="text"
                value={formState.telepon || ''}
                onChange={(e) => {
                  setFormState((s) => ({ ...s, telepon: e.target.value }));
                  setFormDirty(true);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Email</label>
            <input
              disabled={!canEdit}
              type="email"
              value={formState.email || ''}
              onChange={(e) => {
                setFormState((s) => ({ ...s, email: e.target.value }));
                setFormDirty(true);
              }}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Alamat</label>
            <textarea
              disabled={!canEdit}
              rows={2}
              value={formState.alamat || ''}
              onChange={(e) => {
                setFormState((s) => ({ ...s, alamat: e.target.value }));
                setFormDirty(true);
              }}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Catatan</label>
            <input
              disabled={!canEdit}
              type="text"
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
