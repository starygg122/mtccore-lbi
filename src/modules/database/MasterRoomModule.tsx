import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { isAdminOrSuper } from '../../lib/rbac';
import { getErrorMessage } from '../../lib/supabase';
import { useTabStore } from '../../stores/useTabStore';
import { useModulePermission } from '../../hooks/useGranularRbac';
import {
  MasterRoomRecord,
  RoomLocationType,
  useDeleteMasterRoom,
  useMasterAreas,
  useMasterBuildings,
  useMasterRooms,
  useSaveMasterRoom,
} from '../../hooks/useActivityFr43Queries';
import {
  fetchPreviewMasterAutoNumber,
  useMasterAssetsWithSpecs,
} from '../../hooks/useMasterDatabaseQueries';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { AutoCodeField } from '../../components/ui/AutoCodeField';
import { LocalDraftBadge } from '../../components/ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import {
  calcNextRoomCode,
  deriveBuildingShortCode,
  formatBuildingDropdownLabel,
  getBuildingShortCode,
  normalizeRoomCodeNoDash,
} from '../../lib/masterAutoNumber';
import {
  compareRoomCodesNatural,
  getRoomBuildingId,
  resolveAssetBuildingId,
} from '../../lib/roomCascading';

export const MasterRoomModule: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const openTab = useTabStore((s) => s.openTab);
  const setPendingAssetFilter = useTabStore((s) => s.setPendingAssetFilter);
  const canEdit = isAdminOrSuper(currentUser?.role);
  const canViewAssets = useModulePermission('master_asset').view;

  const { data: buildings = [] } = useMasterBuildings();
  const { data: rooms = [], isLoading } = useMasterRooms();
  const { data: areas = [] } = useMasterAreas();
  const { data: assets = [] } = useMasterAssetsWithSpecs();
  const saveRoom = useSaveMasterRoom();
  const deleteRoom = useDeleteMasterRoom();

  const [filterBuildingId, setFilterBuildingId] = useState<string>('all');
  const [filterType, setFilterType] = useState<'all' | RoomLocationType>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const [search, setSearch] = useState('');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [serverRoomPreview, setServerRoomPreview] = useState<{
    buildingId: string;
    code: string;
  } | null>(null);
  const [form, setForm] = useState<{
    id?: string;
    room_code: string;
    room_name: string;
    location_type: RoomLocationType;
    parent_building_id: string;
    is_active: boolean;
  }>({
    room_code: '',
    room_name: '',
    location_type: 'Ruangan',
    parent_building_id: '',
    is_active: true,
  });

  const roomDraft = useLocalDraftSync({
    formKey: 'master_room',
    contextId: form.id || 'new',
    data: form,
    enabled: drawerOpen && canEdit,
    isDirty: (d) => Boolean(d.room_name.trim() || d.parent_building_id),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      setForm((prev) => ({ ...prev, ...d }));
    },
  });

  const activeBuildings = useMemo(
    () => buildings.filter((b) => b.is_active !== false),
    [buildings]
  );

  const buildingByIdMap = useMemo(() => {
    const map = new Map<string, (typeof buildings)[number]>();
    for (const b of buildings) map.set(b.id, b);
    return map;
  }, [buildings]);

  const selectedBuilding = useMemo(
    () => (form.parent_building_id ? buildingByIdMap.get(form.parent_building_id) || null : null),
    [buildingByIdMap, form.parent_building_id]
  );

  const localRoomCode = useMemo(() => {
    if (!form.parent_building_id) return '';
    return calcNextRoomCode(
      rooms,
      form.parent_building_id,
      selectedBuilding?.building_name
    );
  }, [rooms, form.parent_building_id, selectedBuilding?.building_name]);

  useEffect(() => {
    if (!drawerOpen || !form.parent_building_id) {
      return;
    }
    const existingRoom = form.id ? rooms.find((r) => r.id === form.id) : null;
    if (existingRoom && existingRoom.parent_building_id === form.parent_building_id) {
      return;
    }
    const targetBldgId = form.parent_building_id;
    let active = true;
    void fetchPreviewMasterAutoNumber('room', targetBldgId).then((res) => {
      if (active && res && typeof res.room_code === 'string') {
        setServerRoomPreview({ buildingId: targetBldgId, code: res.room_code });
      }
    });
    return () => {
      active = false;
    };
  }, [drawerOpen, form.id, form.parent_building_id, rooms]);

  const effectiveRoomCode = useMemo(() => {
    if (!form.parent_building_id) return '';
    if (form.id) {
      const orig = rooms.find((r) => r.id === form.id);
      if (orig && orig.parent_building_id === form.parent_building_id) {
        return orig.room_code;
      }
    }
    const matchedServer =
      serverRoomPreview?.buildingId === form.parent_building_id ? serverRoomPreview.code : null;
    return matchedServer || localRoomCode;
  }, [form.id, form.parent_building_id, rooms, serverRoomPreview, localRoomCode]);

  const filteredRooms = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = rooms.filter((r) => {
      if (filterBuildingId !== 'all') {
        const bMatch =
          r.parent_building_id === filterBuildingId ||
          r.master_areas?.building_id === filterBuildingId;
        if (!bMatch) return false;
      }
      if (filterType !== 'all' && (r.location_type || 'Ruangan') !== filterType) {
        return false;
      }
      if (filterStatus === 'active' && !r.is_active) return false;
      if (filterStatus === 'inactive' && r.is_active) return false;
      if (!q) return true;
      const bObj = r.parent_building_id ? buildingByIdMap.get(r.parent_building_id) : null;
      const bName = bObj?.building_name || r.master_buildings?.building_name || r.master_areas?.gedung || '';
      const bCode = bObj ? getBuildingShortCode(bObj) : r.building_code || deriveBuildingShortCode(bName);
      const rmNorm = normalizeRoomCodeNoDash(r.room_code);
      return (
        r.room_code.toLowerCase().includes(q) ||
        rmNorm.toLowerCase().includes(q) ||
        r.room_name.toLowerCase().includes(q) ||
        (r.location_type || 'Ruangan').toLowerCase().includes(q) ||
        bName.toLowerCase().includes(q) ||
        bCode.toLowerCase().includes(q)
      );
    });
    return [...matched].sort((a, b) => {
      const bA = a.master_buildings?.building_name || a.master_areas?.gedung || '';
      const bB = b.master_buildings?.building_name || b.master_areas?.gedung || '';
      const bCmp = bA.localeCompare(bB, undefined, { numeric: true, sensitivity: 'base' });
      if (bCmp !== 0) return bCmp;
      return compareRoomCodesNatural(a, b);
    });
  }, [rooms, filterBuildingId, filterType, filterStatus, search, buildingByIdMap]);

  // Hitung jumlah mesin real-time per Ruangan/Area (O(N+R), 100% konsisten dengan doesAssetBelongToRoom)
  const machineCountByRoom = useMemo(() => {
    const map: Record<string, number> = {};
    const roomIds = new Set<string>();
    const roomByBldgAndCode = new Map<string, string>();
    for (const r of rooms) {
      roomIds.add(r.id);
      const bId = getRoomBuildingId(r);
      const normCode = normalizeRoomCodeNoDash(r.room_code);
      if (bId && normCode && normCode !== 'RM00') {
        roomByBldgAndCode.set(`${bId}|${normCode}`, r.id);
      }
    }
    for (const a of assets) {
      const directId =
        (a.room_id && roomIds.has(a.room_id) ? a.room_id : null) ||
        (a.master_rooms?.id && roomIds.has(a.master_rooms.id) ? a.master_rooms.id : null);
      if (directId) {
        map[directId] = (map[directId] || 0) + 1;
        continue;
      }
      const normCode = normalizeRoomCodeNoDash(a.master_rooms?.room_code || a.room_code);
      if (!normCode || normCode === 'RM00') continue;
      const bId = resolveAssetBuildingId(a, buildings, rooms, areas);
      if (!bId) continue;
      const matchedRoomId = roomByBldgAndCode.get(`${bId}|${normCode}`);
      if (matchedRoomId) {
        map[matchedRoomId] = (map[matchedRoomId] || 0) + 1;
      }
    }
    return map;
  }, [assets, buildings, rooms, areas]);

  const handleDrillDownRoom = useCallback(
    (room: MasterRoomRecord) => {
      if (!canViewAssets) return;
      const parentBldgId = getRoomBuildingId(room) || 'all';
      setPendingAssetFilter({
        buildingId: parentBldgId,
        roomId: room.id,
        incompleteLocationOnly: false,
        secView: 'all',
        nonce: Date.now(),
      });
      openTab({
        id: 'tab-master-asset',
        moduleKey: 'master_asset',
        title: '5. Alat / Mesin',
      });
    },
    [canViewAssets, setPendingAssetFilter, openTab]
  );

  const hasActiveFilters =
    filterBuildingId !== 'all' ||
    filterType !== 'all' ||
    filterStatus !== 'all' ||
    search.trim() !== '';

  const columns: VirtualColumn<MasterRoomRecord>[] = [
    {
      key: 'gedung',
      header: 'Gedung',
      width: '190px',
      sortable: true,
      filterable: true,
      sortValue: (r) => {
        const bObj = r.parent_building_id ? buildingByIdMap.get(r.parent_building_id) : null;
        const bName = bObj?.building_name || r.master_buildings?.building_name || r.master_areas?.gedung || '-';
        const bCode = bObj ? getBuildingShortCode(bObj) : r.building_code || deriveBuildingShortCode(bName);
        return `${bCode} ${bName}`;
      },
      filterValue: (r) => {
        const bObj = r.parent_building_id ? buildingByIdMap.get(r.parent_building_id) : null;
        const bName = bObj?.building_name || r.master_buildings?.building_name || r.master_areas?.gedung || '';
        const bCode = bObj ? getBuildingShortCode(bObj) : r.building_code || deriveBuildingShortCode(bName);
        return `${bCode} ${bName}`;
      },
      render: (r) => {
        const bObj = r.parent_building_id ? buildingByIdMap.get(r.parent_building_id) : null;
        const bName = bObj?.building_name || r.master_buildings?.building_name || r.master_areas?.gedung || '-';
        const bCode = bObj ? getBuildingShortCode(bObj) : r.building_code || deriveBuildingShortCode(bName);
        return (
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-amber-700 dark:text-amber-300">
              {bCode}
            </span>
            <StatusBadge tone="gold" icon={false} label={bName} />
          </div>
        );
      },
    },
    {
      key: 'code',
      header: 'Kode (RMXX)',
      width: '120px',
      sortable: true,
      filterable: true,
      sortValue: (r) => normalizeRoomCodeNoDash(r.room_code),
      filterValue: (r) => `${normalizeRoomCodeNoDash(r.room_code)} ${r.room_code}`,
      render: (r) => (
        <span className="font-mono font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
          {normalizeRoomCodeNoDash(r.room_code)}
        </span>
      ),
    },
    {
      key: 'jenis',
      header: 'Jenis',
      width: '110px',
      sortable: true,
      filterable: true,
      sortValue: (r) => (r.location_type === 'Area' ? 'Area' : 'Ruangan'),
      filterValue: (r) => (r.location_type === 'Area' ? 'Area' : 'Ruangan'),
      render: (r) => {
        const isArea = r.location_type === 'Area';
        return (
          <span
            className={`px-2 py-0.5 rounded-md text-[11px] font-medium border ${
              isArea
                ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-500/30 text-amber-800 dark:text-amber-300'
                : 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {isArea ? 'Area' : 'Ruangan'}
          </span>
        );
      },
    },
    {
      key: 'name',
      header: 'Nama Ruangan / Area',
      sortable: true,
      filterable: true,
      sortValue: (r) => r.room_name || '',
      filterValue: (r) => r.room_name || '',
      render: (r) => <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{r.room_name}</span>,
    },
    {
      key: 'machines',
      header: 'Jumlah Mesin',
      width: '140px',
      align: 'center',
      sortable: true,
      filterable: true,
      sortValue: (r) => machineCountByRoom[r.id] || 0,
      filterValue: (r) => `${machineCountByRoom[r.id] || 0} mesin`,
      render: (r) => {
        const count = machineCountByRoom[r.id] || 0;
        const rmCode = normalizeRoomCodeNoDash(r.room_code);
        if (!canViewAssets) {
          return (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-mono font-semibold tabular-nums bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-600 dark:text-slate-300">
              <FlaticonIcon name="microchip" size="xs" />
              <span>{count} mesin</span>
            </span>
          );
        }
        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleDrillDownRoom(r);
            }}
            title={`Klik untuk melihat ${count} mesin di ${rmCode} - ${r.room_name} pada tab 5. Alat / Mesin`}
            className={`luxury-tactile inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono font-semibold tabular-nums border transition-colors cursor-pointer ${
              count > 0
                ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-400/65 dark:border-amber-500/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25 hover:border-amber-500'
                : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-slate-500 dark:text-slate-400 hover:border-amber-400/60 hover:text-amber-800 dark:hover:text-amber-300'
            }`}
          >
            <FlaticonIcon name="microchip" variant={count > 0 ? 'sr' : 'rr'} size="xs" />
            <span>{count} mesin</span>
            <FlaticonIcon name="arrow-up-right" size="xs" className="opacity-70" />
          </button>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      width: '105px',
      sortable: true,
      filterable: true,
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
              setForm({
                id: r.id,
                room_code: r.room_code,
                room_name: r.room_name,
                location_type: r.location_type === 'Area' ? 'Area' : 'Ruangan',
                parent_building_id: r.parent_building_id || r.master_areas?.building_id || '',
                is_active: r.is_active,
              });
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
            Lokasi &amp; Aset · Kode Otomatis RM01 per Gedung
          </span>
          <h2 className="text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc] mt-0.5">
            Master Ruangan / Area
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400">
            Pilih Gedung dan jenis lokasi (Ruangan atau Area). Kode RM01 berurutan otomatis per Gedung dan merapat saat ada data dihapus.
          </p>
        </div>
        {canEdit && (
          <TactileButton
            variant="gold"
            onClick={() => {
              setServerRoomPreview(null);
              const preselectedBldg = filterBuildingId !== 'all' ? filterBuildingId : '';
              setForm({
                room_code: '',
                room_name: '',
                location_type: 'Ruangan',
                parent_building_id: preselectedBldg,
                is_active: true,
              });
              setDrawerOpen(true);
            }}
            icon="plus"
            iconVariant="sr"
            className="px-4 py-2 text-xs"
          >
            Tambah Ruangan / Area
          </TactileButton>
        )}
      </div>

      {/* Filter Gedung, Jenis, & Pencarian */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <FlaticonIcon name="search" size="sm" className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari kode RM01, nama ruangan/area, atau gedung"
            className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SearchableSelect
            aria-label="Filter Jenis Lokasi"
            value={filterType}
            onChange={(val) => setFilterType(val as 'all' | RoomLocationType)}
            className="luxury-input px-3 py-2 rounded-xl text-xs"
          >
            <option value="all">Semua Jenis</option>
            <option value="Ruangan">Ruangan</option>
            <option value="Area">Area</option>
          </SearchableSelect>

          <SearchableSelect
            aria-label="Filter Gedung"
            value={filterBuildingId}
            onChange={(val) => setFilterBuildingId(val)}
            className="luxury-input px-3 py-2 rounded-xl text-xs"
          >
            <option value="all">Semua Gedung ({rooms.length})</option>
            {activeBuildings.map((b) => (
              <option key={b.id} value={b.id}>
                {formatBuildingDropdownLabel(b)}
              </option>
            ))}
          </SearchableSelect>

          <SearchableSelect
            aria-label="Filter Status"
            value={filterStatus}
            onChange={(val) => setFilterStatus(val as 'all' | 'active' | 'inactive')}
            className="luxury-input px-3 py-2 rounded-xl text-xs"
          >
            <option value="all">Semua Status</option>
            <option value="active">Aktif</option>
            <option value="inactive">Nonaktif</option>
          </SearchableSelect>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setFilterType('all');
                setFilterBuildingId('all');
                setFilterStatus('all');
              }}
              className="px-2.5 py-2 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-amber-500/60 cursor-pointer"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      <VirtualTable
        data={filteredRooms}
        columns={columns}
        getRowKey={(r) => r.id}
        isLoading={isLoading}
        emptyIcon="apps"
        emptyTitle="Belum ada data Ruangan / Area"
        emptyDescription="Klik Tambah Ruangan / Area, pilih Gedung, pilih jenis Ruangan atau Area, lalu isi namanya."
        onRowClick={(r) => {
          if (!canEdit) return;
          setForm({
            id: r.id,
            room_code: r.room_code,
            room_name: r.room_name,
            location_type: r.location_type === 'Area' ? 'Area' : 'Ruangan',
            parent_building_id: r.parent_building_id || r.master_areas?.building_id || '',
            is_active: r.is_active,
          });
          setDrawerOpen(true);
        }}
      />

      <DraggableModal
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={form.id ? `Edit ${form.location_type} · ${effectiveRoomCode}` : 'Tambah Ruangan / Area Baru'}
        icon="apps"
        size="sm"
        footerLeft={
          canEdit && form.id ? (
            <TactileButton
              variant="danger"
              onClick={async () => {
                if (
                  !window.confirm(
                    `Hapus ${form.location_type.toLowerCase()} "${form.room_name}" (${effectiveRoomCode})?`
                  )
                ) {
                  return;
                }
                try {
                  await deleteRoom.mutateAsync(form.id!);
                  setDrawerOpen(false);
                } catch (err: unknown) {
                  alert('Gagal menghapus lokasi: ' + getErrorMessage(err));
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
              disabled={saveRoom.isPending || !form.parent_building_id}
              onClick={async () => {
                if (!form.parent_building_id) {
                  return alert('Pilih Gedung terlebih dahulu.');
                }
                if (!form.room_name?.trim()) {
                  return alert('Nama ruangan / area wajib diisi.');
                }

                let finalCode = effectiveRoomCode;
                if (!form.id) {
                  const fresh = await fetchPreviewMasterAutoNumber('room', form.parent_building_id);
                  if (fresh && typeof fresh.room_code === 'string' && fresh.room_code) {
                    finalCode = fresh.room_code;
                  }
                }

                try {
                  await saveRoom.mutateAsync({
                    id: form.id,
                    room_code: finalCode,
                    room_name: form.room_name.trim(),
                    location_type: form.location_type,
                    parent_building_id: form.parent_building_id,
                    is_active: form.is_active,
                  });
                  roomDraft.clearDraft();
                  setDrawerOpen(false);
                } catch (err: unknown) {
                  alert('Gagal menyimpan lokasi: ' + getErrorMessage(err));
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
        <div className="space-y-3.5 text-xs">
          <LocalDraftBadge
            hasDraft={roomDraft.hasDraft}
            lastSavedAt={roomDraft.lastSavedAt}
            onResetDraft={() => {
              roomDraft.clearDraft();
              setForm({
                room_code: '',
                room_name: '',
                location_type: 'Ruangan',
                parent_building_id: '',
                is_active: true,
              });
            }}
            compact
          />
          <div>
            <label className="text-[11px] font-medium text-amber-700 dark:text-amber-300 block mb-1">
              1. Pilih Gedung *
            </label>
            <SearchableSelect
              required
              value={form.parent_building_id}
              onChange={(val) => {
                setForm((s) => ({
                  ...s,
                  parent_building_id: val,
                }));
              }}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
            >
              <option value="">-- Wajib Pilih Gedung Terlebih Dahulu --</option>
              {selectedBuilding && selectedBuilding.is_active === false && (
                <option value={selectedBuilding.id}>
                  {formatBuildingDropdownLabel(selectedBuilding)} [Nonaktif]
                </option>
              )}
              {activeBuildings.map((b) => (
                <option key={b.id} value={b.id}>
                  {formatBuildingDropdownLabel(b)}
                </option>
              ))}
            </SearchableSelect>
          </div>

          <AutoCodeField
            label="2. Kode Ruangan / Area"
            value={effectiveRoomCode}
            placeholder="Pilih Gedung di atas terlebih dahulu"
            leadingIcon="apps"
            badgeText={form.id ? 'Terkunci' : 'Auto'}
          />

          <div>
            <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1.5">
              3. Jenis Lokasi *
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['Ruangan', 'Area'] as RoomLocationType[]).map((jenis) => {
                const active = form.location_type === jenis;
                return (
                  <button
                    key={jenis}
                    type="button"
                    onClick={() => setForm((s) => ({ ...s, location_type: jenis }))}
                    className={`py-2 px-3 rounded-xl border text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5 ${
                      active
                        ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                        : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                    }`}
                  >
                    <FlaticonIcon
                      name={jenis === 'Ruangan' ? 'apps' : 'map-marker'}
                      variant={active ? 'sr' : 'rr'}
                      size="xs"
                    />
                    <span>{jenis}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
              4. Nama {form.location_type} *
            </label>
            <input
              required
              disabled={!form.parent_building_id}
              type="text"
              value={form.room_name}
              onChange={(e) => setForm((s) => ({ ...s, room_name: e.target.value }))}
              placeholder={
                !form.parent_building_id
                  ? 'Pilih Gedung terlebih dahulu'
                  : form.location_type === 'Ruangan'
                  ? 'Contoh: HR Room / Office R&D / Meeting Room / MD Room'
                  : 'Contoh: Area Cooking / Preparasi Sayur / Preparasi Ayam'
              }
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
            />
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-[#0f172a] dark:text-[#f8fafc] pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm((s) => ({ ...s, is_active: e.target.checked }))}
              className="rounded accent-amber-600 dark:accent-[#f59e0b]"
            />
            Aktif (tampil di Form Activity &amp; Master Sparepart)
          </label>
        </div>
      </DraggableModal>
    </div>
  );
};
