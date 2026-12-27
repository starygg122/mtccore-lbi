import React, { useEffect, useMemo, useState } from 'react';
import { isAdminOrSuper } from '../../lib/rbac';
import { getErrorMessage } from '../../lib/supabase';
import { useTabStore } from '../../stores/useTabStore';
import {
  MasterBuildingRecord,
  useDeleteMasterBuilding,
  useMasterBuildings,
  useMasterRooms,
  useSaveMasterBuilding,
} from '../../hooks/useActivityFr43Queries';
import { fetchPreviewMasterAutoNumber } from '../../hooks/useMasterDatabaseQueries';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { AutoCodeField } from '../../components/ui/AutoCodeField';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import {
  calcNextBuildingCode,
  deriveBuildingShortCode,
  getBuildingShortCode,
} from '../../lib/masterAutoNumber';

export const MasterAreaModule: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const canEdit = isAdminOrSuper(currentUser?.role);

  const { data: buildings = [], isLoading } = useMasterBuildings();
  const { data: rooms = [] } = useMasterRooms();
  const saveBuilding = useSaveMasterBuilding();
  const deleteBuilding = useDeleteMasterBuilding();

  const [search, setSearch] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [serverBldgCode, setServerBldgCode] = useState<string | null>(null);
  const [shortCodeTouched, setShortCodeTouched] = useState(false);
  const [form, setForm] = useState<Partial<MasterBuildingRecord>>({
    building_code: '',
    kode_singkat: '',
    building_name: '',
    description: '',
    sort_order: 1,
    is_active: true,
  });

  const buildingDraft = useLocalDraftSync<Partial<MasterBuildingRecord>>({
    formKey: 'master_building',
    contextId: form.id || 'new',
    data: form,
    enabled: drawerOpen && canEdit,
    isDirty: (d) => Boolean(d.building_name?.trim() || d.description?.trim()),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      setForm((prev) => ({ ...prev, ...d }));
    },
  });

  const localNextBldgCode = useMemo(() => calcNextBuildingCode(buildings), [buildings]);

  useEffect(() => {
    if (!drawerOpen || form.id) return;
    let active = true;
    void fetchPreviewMasterAutoNumber('building').then((res) => {
      if (active && res && typeof res.building_code === 'string') {
        setServerBldgCode(res.building_code);
      }
    });
    return () => {
      active = false;
    };
  }, [drawerOpen, form.id, buildings.length]);

  const effectiveBldgCode = form.id
    ? form.building_code || localNextBldgCode
    : serverBldgCode || localNextBldgCode;

  const roomCountByBuilding = useMemo(() => {
    const map: Record<string, number> = {};
    for (const r of rooms) {
      const bid = r.parent_building_id || '';
      if (bid) map[bid] = (map[bid] || 0) + 1;
    }
    return map;
  }, [rooms]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return buildings;
    return buildings.filter(
      (b) =>
        b.building_code.toLowerCase().includes(q) ||
        getBuildingShortCode(b).toLowerCase().includes(q) ||
        b.building_name.toLowerCase().includes(q) ||
        (b.description || '').toLowerCase().includes(q)
    );
  }, [buildings, search]);

  const effectiveKodeSingkat = useMemo(() => {
    const manual = (form.kode_singkat || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '')
      .slice(0, 10);
    if (shortCodeTouched || manual) return manual;
    return form.building_name?.trim()
      ? deriveBuildingShortCode(form.building_name)
      : '';
  }, [form.kode_singkat, form.building_name, shortCodeTouched]);

  const columns: VirtualColumn<MasterBuildingRecord>[] = [
    {
      key: 'code',
      header: 'Kode Gedung',
      width: '125px',
      sortValue: (r) => r.building_code || '',
      filterValue: (r) => r.building_code || '',
      render: (r) => (
        <span className="font-mono font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
          {r.building_code}
        </span>
      ),
    },
    {
      key: 'kode_singkat',
      header: 'Kode Singkat (ID EQP)',
      width: '145px',
      sortValue: (r) => getBuildingShortCode(r),
      filterValue: (r) => getBuildingShortCode(r),
      render: (r) => (
        <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-amber-700 dark:text-amber-300">
          {getBuildingShortCode(r)}
        </span>
      ),
    },
    {
      key: 'name',
      header: 'Nama Gedung',
      sortValue: (r) => r.building_name || '',
      filterValue: (r) => `${r.building_name || ''} ${r.description || ''}`,
      render: (r) => (
        <div>
          <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{r.building_name}</p>
          {r.description && <p className="text-[11px] text-[#475569] dark:text-slate-400">{r.description}</p>}
        </div>
      ),
    },
    {
      key: 'rooms',
      header: 'Jumlah Ruangan / Area',
      width: '175px',
      align: 'center',
      sortValue: (r) => roomCountByBuilding[r.id] || 0,
      filterValue: (r) => `${roomCountByBuilding[r.id] || 0} lokasi`,
      render: (r) => (
        <span className="font-mono text-xs font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
          {roomCountByBuilding[r.id] || 0} lokasi
        </span>
      ),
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
              setShortCodeTouched(Boolean(r.kode_singkat?.trim()));
              setForm({ ...r, kode_singkat: getBuildingShortCode(r) });
              setDrawerOpen(true);
            }}
            className="luxury-tactile px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] cursor-pointer"
          >
            Edit
          </button>
        ) : null,
    },
  ];

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4">
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 shadow-[var(--shadow-luxury-card)]">
        <div>
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
            Lokasi &amp; Aset · Kode Otomatis `GDG-01`, `GDG-02`, dst.
          </span>
          <h2 className="text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-0.5">Master Gedung</h2>
          <p className="text-xs text-[#475569] dark:text-slate-400">
            Sumber data tunggal (Single Source of Truth) untuk seluruh dropdown Gedung dan segmen akhir <span className="font-mono">/GEDUNG</span> pada ID Equipment. Ruangan/Area dikelola di menu 4. Ruangan / Area.
          </p>
        </div>

        {canEdit && (
          <TactileButton
            variant="gold"
            onClick={() => {
              setServerBldgCode(null);
              setShortCodeTouched(false);
              setForm({
                building_code: '',
                kode_singkat: '',
                building_name: '',
                description: '',
                sort_order: buildings.length + 1,
                is_active: true,
              });
              setDrawerOpen(true);
            }}
            icon="plus"
            iconVariant="sr"
            className="px-4 py-2 text-xs"
          >
            Tambah Gedung
          </TactileButton>
        )}
      </div>

      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5">
        <div className="relative w-full sm:w-80">
          <FlaticonIcon name="search" size="sm" className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari kode gedung atau nama gedung"
            className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
          />
        </div>
      </div>

      <VirtualTable
        data={filtered}
        columns={columns}
        getRowKey={(r) => r.id}
        isLoading={isLoading}
        emptyIcon="building"
        emptyTitle="Belum ada Master Gedung"
        onRowClick={(r) => {
          if (!canEdit) return;
          setShortCodeTouched(Boolean(r.kode_singkat?.trim()));
          setForm({ ...r, kode_singkat: getBuildingShortCode(r) });
          setDrawerOpen(true);
        }}
      />

      <DraggableModal
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={form.id ? `Edit Gedung · ${effectiveBldgCode}` : 'Tambah Gedung Baru'}
        icon="building"
        size="sm"
        footerLeft={
          canEdit && form.id ? (
            <TactileButton
              variant="danger"
              onClick={async () => {
                if (!window.confirm(`Hapus gedung "${form.building_name}"?`)) return;
                try {
                  await deleteBuilding.mutateAsync(form.id!);
                  setDrawerOpen(false);
                } catch (err: unknown) {
                  alert('Gagal menghapus gedung: ' + getErrorMessage(err));
                }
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
              onClick={() => setDrawerOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={saveBuilding.isPending}
              onClick={async () => {
                if (!form.building_name?.trim()) {
                  return alert('Nama gedung wajib diisi.');
                }
                try {
                  await saveBuilding.mutateAsync({
                    id: form.id,
                    building_code: effectiveBldgCode,
                    kode_singkat:
                      effectiveKodeSingkat || deriveBuildingShortCode(form.building_name.trim()),
                    building_name: form.building_name.trim(),
                    description: (form.description || '').trim(),
                    sort_order: form.sort_order,
                    is_active: form.is_active ?? true,
                  });
                  buildingDraft.clearDraft();
                  setDrawerOpen(false);
                } catch (err: unknown) {
                  alert('Gagal menyimpan gedung: ' + getErrorMessage(err));
                }
              }}
              icon="disk"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              Simpan Gedung
            </TactileButton>
          </>
        }
      >
        <div className="space-y-3.5 text-xs">
          <LocalDraftBadge
            hasDraft={buildingDraft.hasDraft}
            lastSavedAt={buildingDraft.lastSavedAt}
            onResetDraft={() => {
              buildingDraft.clearDraft();
              setShortCodeTouched(false);
              setForm({
                building_code: '',
                kode_singkat: '',
                building_name: '',
                description: '',
                sort_order: 1,
                is_active: true,
              });
            }}
            compact
          />
          <AutoCodeField
            label="Kode Gedung"
            value={effectiveBldgCode}
            leadingIcon="building"
            badgeText={form.id ? 'Terkunci' : 'Auto'}
          />

          <div>
            <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
              Nama Gedung *
            </label>
            <input
              type="text"
              value={form.building_name || ''}
              onChange={(e) => {
                const nextName = e.target.value;
                setForm((s) => ({
                  ...s,
                  building_name: nextName,
                  kode_singkat: shortCodeTouched
                    ? s.kode_singkat
                    : nextName.trim()
                      ? deriveBuildingShortCode(nextName)
                      : '',
                }));
              }}
              placeholder="Contoh: LBI 1 - Utama / LBI 2 - Basement / Gudang Baru"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400">
                Kode Singkat (Segmen /GEDUNG ID Equipment) *
              </label>
              {shortCodeTouched && form.building_name?.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setShortCodeTouched(false);
                    setForm((s) => ({
                      ...s,
                      kode_singkat: deriveBuildingShortCode(s.building_name || ''),
                    }));
                  }}
                  className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                >
                  Auto dari Nama
                </button>
              )}
            </div>
            <input
              type="text"
              maxLength={10}
              value={effectiveKodeSingkat}
              onChange={(e) => {
                const clean = e.target.value
                  .toUpperCase()
                  .replace(/[^A-Z0-9]+/g, '')
                  .slice(0, 10);
                setShortCodeTouched(clean.length > 0);
                setForm((s) => ({ ...s, kode_singkat: clean }));
              }}
              placeholder="Contoh: LBI1, LBI2, LBI2B, UTL"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono font-bold uppercase tracking-wide"
            />
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-mono">
              Pratinjau ID: EQP/001/YYYYMM/RM01/AAA-01/ME/{effectiveKodeSingkat || 'GEDUNG'}
            </p>
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
              Keterangan (Opsional)
            </label>
            <input
              type="text"
              value={form.description || ''}
              onChange={(e) => setForm((s) => ({ ...s, description: e.target.value }))}
              placeholder="Catatan singkat gedung"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-[#0f172a] dark:text-[#f8fafc] pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={form.is_active ?? true}
              onChange={(e) => setForm((s) => ({ ...s, is_active: e.target.checked }))}
              className="rounded accent-amber-600 dark:accent-[#f59e0b]"
            />
            Status Gedung Aktif
          </label>
        </div>
      </DraggableModal>
    </div>
  );
};
