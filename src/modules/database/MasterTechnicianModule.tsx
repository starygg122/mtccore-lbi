import React, { useEffect, useMemo, useState } from 'react';
import {
  MasterTechnician,
  fetchPreviewMasterAutoNumber,
  useDeleteTechnician,
  useEligibleTechnicianUsers,
  useMasterTechnicians,
  useSaveTechnician,
} from '../../hooks/useMasterDatabaseQueries';
import { isAdminOrSuper } from '../../lib/rbac';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { SecondarySidebar, SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { AutoCodeField } from '../../components/ui/AutoCodeField';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { calcNextTechnicianCode } from '../../lib/masterAutoNumber';

interface Props {
  parentTab: WorkspaceTab;
}

type TechSecView = 'active' | 'inactive' | 'all';

interface TechFormState {
  id?: string;
  tech_code: string;
  user_id: string;
  nama: string;
  inisial: string;
  jabatan: string;
  nik: string;
  no_hp: string;
  divisi: string;
  shift_default: string;
  status_kepegawaian: string;
  tgl_awal: string;
  tgl_akhir: string;
  catatan: string;
  is_active: boolean;
}

function createEmptyTechForm(): TechFormState {
  return {
    tech_code: '',
    user_id: '',
    nama: '',
    inisial: '',
    jabatan: 'Teknisi MTC',
    nik: '',
    no_hp: '',
    divisi: 'Maintenance',
    shift_default: '',
    status_kepegawaian: 'Tetap',
    tgl_awal: '',
    tgl_akhir: '',
    catatan: '',
    is_active: true,
  };
}

export const MasterTechnicianModule: React.FC<Props> = ({ parentTab }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const canEdit = isAdminOrSuper(currentUser?.role);

  const { data: technicians = [], isLoading } = useMasterTechnicians();
  const { data: eligibleUsers = [] } = useEligibleTechnicianUsers();
  const saveTech = useSaveTechnician();
  const deleteTech = useDeleteTechnician();

  const [secView, setSecView] = useState<TechSecView>('active');
  const [secCollapsed, setSecCollapsed] = useState(false);
  const [search, setSearch] = useState('');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [formState, setFormState] = useState<TechFormState>(() => createEmptyTechForm());
  const [formDirty, setFormDirty] = useState(false);

  const techDraft = useLocalDraftSync<TechFormState>({
    formKey: 'master_technician',
    contextId: formState.id || 'new',
    data: formState,
    enabled: drawerOpen && canEdit,
    isDirty: (d) => Boolean(d.nama.trim() || d.nik.trim() || d.no_hp.trim() || d.catatan.trim()),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      setFormState((prev) => ({ ...prev, ...d }));
      setFormDirty(true);
    },
  });

  useEffect(() => {
    setTabDirty(parentTab.id, formDirty);
  }, [formDirty, parentTab.id, setTabDirty]);

  const activeCount = useMemo(() => technicians.filter((t) => t.is_active).length, [technicians]);
  const inactiveCount = useMemo(() => technicians.filter((t) => !t.is_active).length, [technicians]);

  const secItems: SecBarItem[] = useMemo(
    () => [
      {
        id: 'active',
        label: 'Teknisi Aktif',
        description: 'Siap tugas lapangan',
        icon: 'users',
        badge: activeCount,
        badgeTone: 'normal',
      },
      {
        id: 'inactive',
        label: 'Nonaktif / Arsip',
        description: 'Sudah resign / nonaktif',
        icon: 'time-past',
        badge: inactiveCount,
      },
      {
        id: 'all',
        label: 'Semua Teknisi',
        description: 'Seluruh profil teknisi',
        icon: 'apps',
        badge: technicians.length,
        badgeTone: 'gold',
      },
    ],
    [activeCount, inactiveCount, technicians.length]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return technicians.filter((t) => {
      if (secView === 'active' && !t.is_active) return false;
      if (secView === 'inactive' && t.is_active) return false;
      if (!q) return true;
      return (
        (t.tech_code || '').toLowerCase().includes(q) ||
        t.nama.toLowerCase().includes(q) ||
        t.inisial.toLowerCase().includes(q) ||
        t.jabatan.toLowerCase().includes(q) ||
        t.nik.toLowerCase().includes(q) ||
        (t.linked_user?.username || '').toLowerCase().includes(q)
      );
    });
  }, [technicians, secView, search]);

  const localNextTechCode = useMemo(() => calcNextTechnicianCode(technicians), [technicians]);

  const openNewDrawer = () => {
    if (!canEdit) return;
    const empty = createEmptyTechForm();
    empty.tech_code = localNextTechCode;
    setFormState(empty);
    setFormDirty(false);
    setDrawerOpen(true);
    void fetchPreviewMasterAutoNumber('technician').then((res) => {
      if (res && typeof res.tech_code === 'string') {
        setFormState((s) => (s.id ? s : { ...s, tech_code: res.tech_code as string }));
      }
    });
  };

  const openEditDrawer = (tech: MasterTechnician) => {
    setFormState({
      id: tech.id,
      tech_code: tech.tech_code || localNextTechCode,
      user_id: tech.user_id || '',
      nama: tech.nama,
      inisial: tech.inisial || '',
      jabatan: tech.jabatan || 'Teknisi MTC',
      nik: tech.nik || '',
      no_hp: tech.no_hp || '',
      divisi: tech.divisi || 'Maintenance',
      shift_default: tech.shift_default ? String(tech.shift_default) : '',
      status_kepegawaian: tech.status_kepegawaian || 'Tetap',
      tgl_awal: tech.tgl_awal || '',
      tgl_akhir: tech.tgl_akhir || '',
      catatan: tech.catatan || '',
      is_active: tech.is_active,
    });
    setFormDirty(false);
    setDrawerOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    if (!formState.nama.trim()) {
      alert('Nama teknisi wajib diisi.');
      return;
    }

    try {
      let finalTechCode = formState.tech_code || localNextTechCode;
      if (!formState.id) {
        const fresh = await fetchPreviewMasterAutoNumber('technician');
        if (fresh && typeof fresh.tech_code === 'string' && fresh.tech_code) {
          finalTechCode = fresh.tech_code;
        }
      }
      await saveTech.mutateAsync({
        id: formState.id,
        tech_code: finalTechCode,
        user_id: formState.user_id || null,
        nama: formState.nama.trim(),
        inisial: formState.inisial.trim().toUpperCase(),
        jabatan: formState.jabatan.trim() || 'Teknisi MTC',
        nik: formState.nik.trim(),
        no_hp: formState.no_hp.trim(),
        divisi: formState.divisi.trim() || 'Maintenance',
        shift_default: formState.shift_default ? Number(formState.shift_default) : null,
        status_kepegawaian: formState.status_kepegawaian.trim() || 'Tetap',
        tgl_awal: formState.tgl_awal || null,
        tgl_akhir: formState.tgl_akhir || null,
        catatan: formState.catatan.trim(),
        is_active: formState.is_active,
      });
      techDraft.clearDraft();
      setFormDirty(false);
      setDrawerOpen(false);
    } catch (err: unknown) {
      alert('Gagal menyimpan data teknisi: ' + (err instanceof Error ? err.message : 'Error'));
    }
  };

  const handleDelete = async () => {
    if (!canEdit || !formState.id) return;
    if (!window.confirm(`Hapus profil teknisi "${formState.nama}"?`)) return;
    try {
      await deleteTech.mutateAsync(formState.id);
      techDraft.clearDraft();
      setFormDirty(false);
      setDrawerOpen(false);
    } catch (err: unknown) {
      alert('Gagal menghapus teknisi: ' + (err instanceof Error ? err.message : 'Error'));
    }
  };

  const columns: VirtualColumn<MasterTechnician>[] = [
    {
      key: 'code',
      header: 'ID Teknisi',
      width: '115px',
      sortValue: (row) => row.tech_code || '',
      filterValue: (row) => row.tech_code || '',
      render: (row) => (
        <span className="font-mono font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
          {row.tech_code || '-'}
        </span>
      ),
    },
    {
      key: 'nama',
      header: 'Teknisi',
      sortValue: (row) => row.nama || '',
      filterValue: (row) => `${row.nama} ${row.inisial || ''} ${row.jabatan} ${row.divisi}`,
      render: (row) => (
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 font-semibold text-[11px] flex items-center justify-center shrink-0">
            {row.inisial || row.nama.slice(0, 2).toUpperCase()}
          </div>
          <div>
            <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{row.nama}</p>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              {row.jabatan} · {row.divisi}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'nik',
      header: 'NIK & Kontak',
      width: '165px',
      sortValue: (row) => row.nik || row.no_hp || '',
      filterValue: (row) => `${row.nik || ''} ${row.no_hp || ''}`,
      render: (row) => (
        <div>
          <p className="font-mono text-xs text-slate-700 dark:text-slate-200">{row.nik || '-'}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{row.no_hp || '-'}</p>
        </div>
      ),
    },
    {
      key: 'shift',
      header: 'Shift Default',
      width: '120px',
      align: 'center',
      sortValue: (row) => row.shift_default || 99,
      filterValue: (row) => (row.shift_default ? `Shift ${row.shift_default}` : 'Fleksibel'),
      render: (row) =>
        row.shift_default ? (
          <StatusBadge tone="gold" icon={false} label={`Shift ${row.shift_default}`} />
        ) : (
          <span className="text-slate-500 dark:text-slate-400">Fleksibel</span>
        ),
    },
    {
      key: 'user',
      header: 'Akun Sistem',
      width: '190px',
      sortValue: (row) => row.linked_user?.username || 'zzz',
      filterValue: (row) =>
        row.linked_user ? `${row.linked_user.username} ${row.linked_user.role}` : 'Belum tertaut',
      render: (row) =>
        row.linked_user ? (
          <div>
            <p className="font-mono text-xs font-bold text-amber-700 dark:text-amber-300">
              @{row.linked_user.username}
            </p>
            <p className="text-[10px] text-[#475569] dark:text-slate-400 uppercase">{row.linked_user.role}</p>
          </div>
        ) : (
          <span className="text-[11px] text-slate-500 dark:text-slate-400">Belum tertaut akun</span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '110px',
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
      key: 'aksi',
      header: 'Aksi',
      width: '90px',
      align: 'right',
      sortable: false,
      filterable: false,
      render: (row) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openEditDrawer(row);
          }}
          className="luxury-tactile px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer"
        >
          {canEdit ? 'Edit' : 'Lihat'}
        </button>
      ),
    },
  ];

  return (
    <div className="w-full px-4 sm:px-5 py-4 pb-10">
      <div className="flex flex-col lg:flex-row gap-4 items-start">
        <SecondarySidebar
          title="Master Teknisi"
          items={secItems}
          activeItemId={secView}
          onSelect={(id) => setSecView(id as TechSecView)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((p) => !p)}
        />

        <div className="flex-1 min-w-0 w-full space-y-4">
          <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 px-4 py-3 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Master Teknisi
            </h2>

            {canEdit && (
              <TactileButton
                variant="gold"
                onClick={openNewDrawer}
                icon="user-add"
                iconVariant="sr"
                className="px-4 py-2 text-xs"
              >
                Tambah Teknisi
              </TactileButton>
            )}
          </div>

          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 flex flex-wrap items-center justify-between gap-3">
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
                placeholder="Cari nama, inisial, NIK, atau username"
                className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
              />
            </div>
            <span className="text-xs text-[#475569] dark:text-slate-400 tabular-nums">
              Menampilkan <strong className="text-amber-800 dark:text-amber-300">{filtered.length}</strong> teknisi
            </span>
          </div>

          <VirtualTable
            data={filtered}
            columns={columns}
            getRowKey={(r) => r.id}
            isLoading={isLoading}
            emptyIcon="users"
            emptyTitle="Belum ada data teknisi"
            emptyDescription="Tambahkan profil teknisi dan tautkan ke akun login ber-role teknisi atau admin."
            onRowClick={openEditDrawer}
          />
        </div>
      </div>

      <DraggableModal
        open={drawerOpen}
        onClose={() => {
          setFormDirty(false);
          setDrawerOpen(false);
        }}
        title={formState.id ? `Profil Teknisi: ${formState.nama}` : 'Tambah Teknisi Baru'}
        icon="users"
        size="md"
        isDirty={formDirty}
        footerLeft={
          canEdit && formState.id ? (
            <TactileButton
              variant="danger"
              onClick={handleDelete}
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
                if (formDirty && !window.confirm('Buang perubahan data teknisi?')) return;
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
                disabled={saveTech.isPending}
                onClick={handleSave}
                icon="disk"
                iconVariant="sr"
                className="px-5 py-2 text-xs"
              >
                {saveTech.isPending ? 'Menyimpan...' : 'Simpan Teknisi'}
              </TactileButton>
            )}
          </>
        }
        tabs={[
          {
            id: 'profil',
            label: 'Profil & Akun',
            icon: 'user',
            content: (
              <form onSubmit={handleSave} className="space-y-3.5">
                <LocalDraftBadge
                  hasDraft={techDraft.hasDraft}
                  lastSavedAt={techDraft.lastSavedAt}
                  onResetDraft={() => {
                    techDraft.clearDraft();
                    setFormState(createEmptyTechForm());
                    setFormDirty(false);
                  }}
                  compact
                />
                <AutoCodeField
                  label="ID Teknisi"
                  value={formState.tech_code || localNextTechCode}
                  leadingIcon="users"
                  badgeText={formState.id ? 'Terkunci' : 'Auto'}
                />

                <div>
                  <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                    Tautkan ke Akun Login (Kecuali Super Admin)
                  </label>
                  <SearchableSelect
                    disabled={!canEdit}
                    value={formState.user_id}
                    onChange={(val) => {
                      const picked = eligibleUsers.find((u) => u.id === val);
                      setFormState((s) => ({
                        ...s,
                        user_id: val,
                        nama: s.nama || picked?.full_name || '',
                        inisial:
                          s.inisial ||
                          (picked?.full_name
                            ? picked.full_name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase()
                            : ''),
                      }));
                      setFormDirty(true);
                    }}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="">-- Tidak ditautkan / Pilih akun --</option>
                    {eligibleUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        @{u.username} — {u.full_name} ({u.role})
                      </option>
                    ))}
                  </SearchableSelect>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Nama Lengkap Teknisi *
                    </label>
                    <input
                      required
                      disabled={!canEdit}
                      type="text"
                      value={formState.nama}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, nama: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Inisial
                    </label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      maxLength={6}
                      value={formState.inisial}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, inisial: e.target.value.toUpperCase() }));
                        setFormDirty(true);
                      }}
                      placeholder="DMS"
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono font-bold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Jabatan</label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      value={formState.jabatan}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, jabatan: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Divisi</label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      value={formState.divisi}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, divisi: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer pt-1">
                  <input
                    disabled={!canEdit}
                    type="checkbox"
                    checked={formState.is_active}
                    onChange={(e) => {
                      setFormState((s) => ({ ...s, is_active: e.target.checked }));
                      setFormDirty(true);
                    }}
                    className="rounded accent-amber-600 dark:accent-[#f59e0b]"
                  />
                  Status Aktif (muncul di daftar penugasan WO &amp; PM)
                </label>
              </form>
            ),
          },
          {
            id: 'kepegawaian',
            label: 'Kepegawaian & Kontak',
            icon: 'document',
            content: (
              <form onSubmit={handleSave} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">NIK</label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      value={formState.nik}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, nik: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      No HP / WA
                    </label>
                    <input
                      disabled={!canEdit}
                      type="text"
                      value={formState.no_hp}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, no_hp: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Shift Default
                    </label>
                    <SearchableSelect
                      disabled={!canEdit}
                      value={formState.shift_default}
                      onChange={(val) => {
                        setFormState((s) => ({ ...s, shift_default: val }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    >
                      <option value="">Fleksibel (Semua Shift)</option>
                      <option value="1">Shift 1 (07:00 - 15:00)</option>
                      <option value="2">Shift 2 (15:00 - 23:00)</option>
                      <option value="3">Shift 3 (23:00 - 07:00)</option>
                    </SearchableSelect>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Status Kepegawaian
                    </label>
                    <SearchableSelect
                      disabled={!canEdit}
                      value={formState.status_kepegawaian}
                      onChange={(val) => {
                        setFormState((s) => ({ ...s, status_kepegawaian: val }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    >
                      <option value="Tetap">Tetap</option>
                      <option value="Kontrak">Kontrak</option>
                      <option value="Outsource">Outsource</option>
                    </SearchableSelect>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Tanggal Masuk
                    </label>
                    <input
                      disabled={!canEdit}
                      type="date"
                      value={formState.tgl_awal}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, tgl_awal: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
                      Tanggal Akhir (Opsional)
                    </label>
                    <input
                      disabled={!canEdit}
                      type="date"
                      value={formState.tgl_akhir}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, tgl_akhir: e.target.value }));
                        setFormDirty(true);
                      }}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Catatan</label>
                  <textarea
                    disabled={!canEdit}
                    rows={3}
                    value={formState.catatan}
                    onChange={(e) => {
                      setFormState((s) => ({ ...s, catatan: e.target.value }));
                      setFormDirty(true);
                    }}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
              </form>
            ),
          },
        ]}
      />
    </div>
  );
};
