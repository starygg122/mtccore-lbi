import React, { useMemo, useState } from 'react';
import { isAdminOrSuper } from '../../lib/rbac';
import { getErrorMessage } from '../../lib/supabase';
import { useTabStore } from '../../stores/useTabStore';
import {
  MachineInitialRecord,
  useDeleteMachineInitial,
  useMachineInitials,
  useSaveMachineInitial,
} from '../../hooks/useMasterDatabaseQueries';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { SearchableSelect } from '../../components/ui/SearchableSelect';

interface InitialFormState {
  id?: string;
  keyword_nama_mesin: string;
  inisial: string;
  keterangan: string;
  is_active: boolean;
}

const EMPTY_FORM: InitialFormState = {
  keyword_nama_mesin: '',
  inisial: '',
  keterangan: '',
  is_active: true,
};

export const MasterInitialModule: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const canEdit = isAdminOrSuper(currentUser?.role);

  const { data: initials = [], isLoading } = useMachineInitials();
  const saveInitial = useSaveMachineInitial();
  const deleteInitial = useDeleteMachineInitial();

  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState<InitialFormState>(EMPTY_FORM);

  const initialDraft = useLocalDraftSync<InitialFormState>({
    formKey: 'master_machine_initial',
    contextId: form.id || 'new',
    data: form,
    enabled: drawerOpen && canEdit,
    isDirty: (d) => Boolean(d.keyword_nama_mesin.trim() || d.inisial.trim() || d.keterangan.trim()),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      setForm((prev) => ({ ...prev, ...d }));
    },
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return initials.filter((item) => {
      if (filterStatus === 'active' && !item.is_active) return false;
      if (filterStatus === 'inactive' && item.is_active) return false;
      if (!q) return true;
      return (
        item.keyword_nama_mesin.toLowerCase().includes(q) ||
        item.inisial.toLowerCase().includes(q) ||
        (item.keterangan || '').toLowerCase().includes(q)
      );
    });
  }, [initials, search, filterStatus]);

  const openNew = () => {
    if (!canEdit) return;
    setForm(EMPTY_FORM);
    setDrawerOpen(true);
  };

  const openEdit = (item: MachineInitialRecord) => {
    setForm({
      id: item.id,
      keyword_nama_mesin: item.keyword_nama_mesin,
      inisial: item.inisial,
      keterangan: item.keterangan || '',
      is_active: item.is_active !== false,
    });
    setDrawerOpen(true);
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canEdit) return;
    const keyword = form.keyword_nama_mesin.trim();
    const cleanInit = form.inisial.trim().toUpperCase().replace(/[^A-Z]/g, '');
    if (!keyword) {
      alert('Kata kunci nama mesin wajib diisi.');
      return;
    }
    if (!/^[A-Z]{3}$/.test(cleanInit)) {
      alert('Inisial wajib tepat 3 huruf kapital (contoh: CMP, BOI, ACU, CHL).');
      return;
    }
    try {
      await saveInitial.mutateAsync({
        id: form.id,
        keyword_nama_mesin: keyword,
        inisial: cleanInit,
        keterangan: form.keterangan.trim(),
        is_active: form.is_active,
      });
      initialDraft.clearDraft();
      setDrawerOpen(false);
    } catch (err: unknown) {
      alert('Gagal menyimpan Master Inisial: ' + getErrorMessage(err));
    }
  };

  const handleDelete = async (item: MachineInitialRecord) => {
    if (!canEdit) return;
    if (
      !window.confirm(
        `Hapus inisial "${item.inisial}" untuk kata kunci "${item.keyword_nama_mesin}"?`
      )
    ) {
      return;
    }
    try {
      await deleteInitial.mutateAsync(item.id);
    } catch (err: unknown) {
      alert('Gagal menghapus Master Inisial: ' + getErrorMessage(err));
    }
  };

  const columns: VirtualColumn<MachineInitialRecord>[] = [
    {
      key: 'inisial',
      header: 'Inisial (3 Huruf)',
      width: '130px',
      align: 'center',
      sortValue: (row) => row.inisial || '',
      filterValue: (row) => row.inisial || '',
      render: (row) => (
        <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 font-mono text-xs font-bold text-amber-800 dark:text-amber-300 tracking-wider">
          {row.inisial}
        </span>
      ),
    },
    {
      key: 'keyword',
      header: 'Kata Kunci Nama Mesin',
      width: '240px',
      sortValue: (row) => row.keyword_nama_mesin || '',
      filterValue: (row) => row.keyword_nama_mesin || '',
      render: (row) => (
        <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{row.keyword_nama_mesin}</span>
      ),
    },
    {
      key: 'keterangan',
      header: 'Keterangan',
      sortValue: (row) => row.keterangan || '',
      filterValue: (row) => row.keterangan || '',
      render: (row) => (
        <span className="text-xs text-[#475569] dark:text-slate-400">{row.keterangan || '-'}</span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '105px',
      align: 'center',
      sortValue: (row) => (row.is_active ? 'Aktif' : 'Nonaktif'),
      filterValue: (row) => (row.is_active ? 'Aktif' : 'Nonaktif'),
      render: (row) => (
        <StatusBadge
          tone={row.is_active ? 'normal' : 'neutral'}
          dot
          label={row.is_active ? 'Aktif' : 'Nonaktif'}
        />
      ),
    },
    {
      key: 'actions',
      header: 'Aksi',
      width: '130px',
      align: 'right',
      sortable: false,
      filterable: false,
      render: (row) =>
        canEdit ? (
          <div
            className="flex items-center justify-end gap-1.5"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => openEdit(row)}
              className="luxury-tactile px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[#0f172a] dark:text-[#f8fafc] text-[11px] font-semibold cursor-pointer"
            >
              Edit
            </button>
            <button
              type="button"
              onClick={() => void handleDelete(row)}
              title="Hapus inisial"
              className="luxury-tactile px-2 py-1.5 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-500/30 hover:bg-red-500/20 text-red-700 dark:text-red-300 cursor-pointer"
            >
              <FlaticonIcon name="trash" size="xs" />
            </button>
          </div>
        ) : (
          <span className="text-[11px] text-slate-500 dark:text-slate-400">Read-only</span>
        ),
    },
  ];

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4">
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 sm:p-5 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
            Standar ID Equipment · Segmen AAA-XX
          </span>
          <h2 className="text-lg sm:text-xl font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-1">
            Master Inisial Mesin (3 Huruf Kapital)
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
            Daftar kata kunci nama mesin untuk auto-lookup kode 3 huruf (mis. Kompresor → CMP, Boiler → BOI, AC Indoor → ACU).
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
            Tambah Inisial
          </TactileButton>
        )}
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-center">
        <div className="relative sm:col-span-2">
          <FlaticonIcon
            name="search"
            size="sm"
            className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari kata kunci nama mesin, inisial 3 huruf (CMP, BOI), atau keterangan..."
            className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
          />
        </div>
        <SearchableSelect
          value={filterStatus}
          onChange={(val) => setFilterStatus(val as 'all' | 'active' | 'inactive')}
          className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
        >
          <option value="all">Semua Status ({initials.length})</option>
          <option value="active">Aktif</option>
          <option value="inactive">Nonaktif</option>
        </SearchableSelect>
      </div>

      <VirtualTable
        data={filtered}
        columns={columns}
        getRowKey={(r) => r.id}
        isLoading={isLoading}
        emptyIcon="tags"
        emptyTitle="Belum ada Master Inisial Mesin"
        emptyDescription="Tambahkan kata kunci nama mesin dan inisial 3 huruf kapital (contoh: Kompresor → CMP)."
        onRowClick={(row) => {
          if (canEdit) openEdit(row);
        }}
      />

      <DraggableModal
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={form.id ? `Edit Inisial: ${form.inisial}` : 'Tambah Master Inisial Mesin'}
        icon="tags"
        size="md"
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setDrawerOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            {canEdit && (
              <TactileButton
                variant="gold"
                disabled={saveInitial.isPending}
                onClick={() => void handleSave()}
                icon="disk"
                iconVariant="sr"
                className="px-5 py-2 text-xs"
              >
                {saveInitial.isPending ? 'Menyimpan...' : 'Simpan Inisial'}
              </TactileButton>
            )}
          </>
        }
      >
        <form onSubmit={(e) => void handleSave(e)} className="space-y-4 text-xs">
          <LocalDraftBadge
            hasDraft={initialDraft.hasDraft}
            lastSavedAt={initialDraft.lastSavedAt}
            onResetDraft={() => {
              initialDraft.clearDraft();
              setForm(EMPTY_FORM);
            }}
            compact
          />
          <div>
            <label className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 block mb-1">
              Kata Kunci Nama Mesin *
            </label>
            <input
              required
              disabled={!canEdit}
              type="text"
              value={form.keyword_nama_mesin}
              onChange={(e) => setForm((s) => ({ ...s, keyword_nama_mesin: e.target.value }))}
              placeholder="Contoh: Kompresor, Boiler, AC Indoor, Air Blast Chiller"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 block mb-1">
              Inisial (Wajib 3 Huruf Kapital) *
            </label>
            <input
              required
              disabled={!canEdit}
              type="text"
              maxLength={3}
              value={form.inisial}
              onChange={(e) =>
                setForm((s) => ({
                  ...s,
                  inisial: e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3),
                }))
              }
              placeholder="CMP"
              className="luxury-input w-full px-3 py-2 rounded-xl text-sm font-mono font-bold uppercase tracking-widest"
            />
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
              Contoh hasil ID: <span className="font-mono text-amber-700 dark:text-amber-300">EQP/001/202707/RM01/{(form.inisial || 'CMP').padEnd(3, 'X')}-01/ME/LBI1</span>
            </p>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Keterangan (Opsional)
            </label>
            <textarea
              disabled={!canEdit}
              rows={3}
              value={form.keterangan}
              onChange={(e) => setForm((s) => ({ ...s, keterangan: e.target.value }))}
              placeholder="Deskripsi singkat jenis mesin / peralatan..."
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-[#0f172a] dark:text-[#f8fafc] cursor-pointer">
            <input
              disabled={!canEdit}
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm((s) => ({ ...s, is_active: e.target.checked }))}
              className="rounded accent-amber-600 dark:accent-[#f59e0b]"
            />
            Aktif (dipakai untuk auto-lookup saat membuat Kartu Mesin)
          </label>
        </form>
      </DraggableModal>
    </div>
  );
};
