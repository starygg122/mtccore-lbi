import React, { useEffect, useMemo, useState } from 'react';
import { isAdminOrSuper } from '../../lib/rbac';
import { getErrorMessage } from '../../lib/supabase';
import { useTabStore } from '../../stores/useTabStore';
import {
  MasterRoomRecord,
  useDeleteMasterRoom,
  useMasterAreas,
  useMasterBuildings,
  useMasterRooms,
  useSaveMasterRoom,
} from '../../hooks/useActivityFr43Queries';
import { fetchPreviewMasterAutoNumber } from '../../hooks/useMasterDatabaseQueries';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { SlideOverLayer } from '../../components/layout/SlideOverLayer';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { AutoCodeField } from '../../components/ui/AutoCodeField';
import { calcNextRoomCode } from '../../lib/masterAutoNumber';

export const MasterRoomModule: React.FC = () => {
  const { currentUser } = useTabStore();
  const canEdit = isAdminOrSuper(currentUser?.role);

  const { data: buildings = [] } = useMasterBuildings();
  const { data: areas = [] } = useMasterAreas();
  const { data: rooms = [], isLoading } = useMasterRooms();
  const saveRoom = useSaveMasterRoom();
  const deleteRoom = useDeleteMasterRoom();

  const [filterBuildingId, setFilterBuildingId] = useState<string>('all');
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
    parent_building_id: string;
    area_id: string;
    is_active: boolean;
  }>({
    room_code: '',
    room_name: '',
    parent_building_id: '',
    area_id: '',
    is_active: true,
  });

  const selectedBuilding = useMemo(
    () => buildings.find((b) => b.id === form.parent_building_id) || null,
    [buildings, form.parent_building_id]
  );

  const areasForSelectedBuilding = useMemo(() => {
    if (!selectedBuilding) return [];
    return areas.filter(
      (a) =>
        a.building_id === selectedBuilding.id ||
        a.gedung.toLowerCase() === selectedBuilding.building_name.toLowerCase() ||
        (selectedBuilding.building_name.startsWith('LBI 2') && a.gedung === 'LBI 2') ||
        (selectedBuilding.building_name.startsWith('Non-Gedung') &&
          a.gedung.startsWith('Non-Gedung'))
    );
  }, [areas, selectedBuilding]);

  const localRoomCode = useMemo(() => {
    if (!form.parent_building_id) return '';
    return calcNextRoomCode(
      rooms,
      form.parent_building_id,
      selectedBuilding?.building_name
    );
  }, [rooms, form.parent_building_id, selectedBuilding?.building_name]);

  useEffect(() => {
    if (!drawerOpen || !form.parent_building_id || form.parent_building_id.startsWith('fallback-')) {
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
    return rooms.filter((r) => {
      if (filterBuildingId !== 'all') {
        const bMatch =
          r.parent_building_id === filterBuildingId ||
          r.master_areas?.building_id === filterBuildingId;
        if (!bMatch) return false;
      }
      if (!q) return true;
      const bName = r.master_buildings?.building_name || r.master_areas?.gedung || '';
      return (
        r.room_code.toLowerCase().includes(q) ||
        r.room_name.toLowerCase().includes(q) ||
        bName.toLowerCase().includes(q)
      );
    });
  }, [rooms, filterBuildingId, search]);

  const columns: VirtualColumn<MasterRoomRecord>[] = [
    {
      key: 'gedung',
      header: 'Gedung Induk',
      width: '185px',
      render: (r) => (
        <StatusBadge
          tone="gold"
          icon={false}
          label={r.master_buildings?.building_name || r.master_areas?.gedung || '-'}
        />
      ),
    },
    {
      key: 'code',
      header: 'Kode Ruangan',
      width: '135px',
      render: (r) => (
        <span className="font-mono font-semibold text-[#E8C670] tabular-nums">{r.room_code}</span>
      ),
    },
    {
      key: 'name',
      header: 'Nama Ruangan',
      render: (r) => (
        <div>
          <p className="font-semibold text-[#F8FAFC]">{r.room_name}</p>
          {r.master_areas?.area_name && (
            <p className="text-[11px] text-[#A1A1AA]">{r.master_areas.area_name}</p>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '110px',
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
                parent_building_id: r.parent_building_id || r.master_areas?.building_id || '',
                area_id: r.area_id || '',
                is_active: r.is_active,
              });
              setDrawerOpen(true);
            }}
            className="luxury-tactile px-3 py-1.5 rounded-lg bg-[#141821] border border-white/[0.10] hover:border-[#D4AF37]/40 text-xs font-semibold text-[#F8FAFC] cursor-pointer"
          >
            Edit
          </button>
        ) : null,
    },
  ];

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4">
      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 shadow-[var(--shadow-luxury-card)]">
        <div>
          <span className="text-[11px] font-medium text-[#E8C670]">
            Scoped Auto-Numbering per Gedung · `RM-001`, `RM-002`, dst.
          </span>
          <h2 className="text-lg font-semibold text-[#F8FAFC] mt-0.5">Master List Ruangan</h2>
          <p className="text-xs text-[#A1A1AA]">
            Penomoran `RM-001` dihitung independen untuk setiap Gedung (`LBI 1`, `LBI 2 - Mandu`, `LBI 2 - Seaweed`, `Non-Gedung / Outdoor`) dengan auto-recalculate saat dihapus.
          </p>
        </div>
        {canEdit && (
          <TactileButton
            variant="gold"
            onClick={() => {
              setServerRoomPreview(null);
              const preselectedBldg =
                filterBuildingId !== 'all' ? filterBuildingId : '';
              setForm({
                room_code: '',
                room_name: '',
                parent_building_id: preselectedBldg,
                area_id: '',
                is_active: true,
              });
              setDrawerOpen(true);
            }}
            icon="plus"
            iconVariant="sr"
            className="px-4 py-2 text-xs"
          >
            Tambah Ruangan
          </TactileButton>
        )}
      </div>

      {/* Filter Gedung & Pencarian */}
      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <FlaticonIcon name="search" size="sm" className="text-[#71717A] absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari kode RM-XXX, nama ruangan, atau gedung"
            className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
          />
        </div>

        <select
          value={filterBuildingId}
          onChange={(e) => setFilterBuildingId(e.target.value)}
          className="luxury-input px-3 py-2 rounded-xl text-xs"
        >
          <option value="all">Semua Gedung ({rooms.length})</option>
          {buildings.map((b) => (
            <option key={b.id} value={b.id}>
              {b.building_name}
            </option>
          ))}
        </select>
      </div>

      <VirtualTable
        data={filteredRooms}
        columns={columns}
        getRowKey={(r) => r.id}
        isLoading={isLoading}
        emptyIcon="apps"
        emptyTitle="Belum ada data Ruangan"
        emptyDescription="Klik Tambah Ruangan, pilih Gedung terlebih dahulu, maka Kode Ruangan (RM-001) terisi otomatis."
        onRowClick={(r) => {
          if (!canEdit) return;
          setForm({
            id: r.id,
            room_code: r.room_code,
            room_name: r.room_name,
            parent_building_id: r.parent_building_id || r.master_areas?.building_id || '',
            area_id: r.area_id || '',
            is_active: r.is_active,
          });
          setDrawerOpen(true);
        }}
      />

      <SlideOverLayer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={form.id ? `Edit Ruangan · ${effectiveRoomCode}` : 'Tambah Ruangan Baru'}
        subtitle="Pilih Gedung terlebih dahulu untuk mendapatkan nomor urut RM-XXX otomatis"
        icon="apps"
        size="sm"
        footer={
          <div className="w-full flex items-center justify-between">
            <div>
              {canEdit && form.id && (
                <TactileButton
                  variant="danger"
                  onClick={async () => {
                    if (!window.confirm(`Hapus ruangan "${form.room_name}" (${effectiveRoomCode})?`)) {
                      return;
                    }
                    try {
                      await deleteRoom.mutateAsync(form.id!);
                      setDrawerOpen(false);
                    } catch (err: unknown) {
                      alert('Gagal menghapus ruangan: ' + getErrorMessage(err));
                    }
                  }}
                  icon="trash"
                  className="px-3 py-2 text-xs"
                >
                  Hapus
                </TactileButton>
              )}
            </div>
            <TactileButton
              variant="gold"
              disabled={saveRoom.isPending || !form.parent_building_id}
              onClick={async () => {
                if (!form.parent_building_id) {
                  return alert('Pilih Gedung terlebih dahulu.');
                }
                if (!form.room_name?.trim()) {
                  return alert('Nama ruangan wajib diisi.');
                }

                let finalCode = effectiveRoomCode;
                if (!form.id && !form.parent_building_id.startsWith('fallback-')) {
                  const fresh = await fetchPreviewMasterAutoNumber('room', form.parent_building_id);
                  if (fresh && typeof fresh.room_code === 'string' && fresh.room_code) {
                    finalCode = fresh.room_code;
                  }
                }

                const resolvedAreaId =
                  form.area_id || areasForSelectedBuilding[0]?.id || null;

                try {
                  await saveRoom.mutateAsync({
                    id: form.id,
                    room_code: finalCode,
                    room_name: form.room_name.trim(),
                    parent_building_id: form.parent_building_id.startsWith('fallback-')
                      ? undefined
                      : form.parent_building_id,
                    area_id: resolvedAreaId,
                    is_active: form.is_active,
                  });
                  setDrawerOpen(false);
                } catch (err: unknown) {
                  alert('Gagal menyimpan ruangan: ' + getErrorMessage(err));
                }
              }}
              icon="disk"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              Simpan Ruangan
            </TactileButton>
          </div>
        }
      >
        <div className="space-y-3.5 text-xs">
          <div>
            <label className="text-[11px] font-medium text-[#E8C670] block mb-1">
              1. Pilih Gedung Induk *
            </label>
            <select
              required
              value={form.parent_building_id}
              onChange={(e) => {
                const nextBuildingId = e.target.value;
                setForm((s) => ({
                  ...s,
                  parent_building_id: nextBuildingId,
                  area_id: '',
                }));
              }}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
            >
              <option value="">-- Wajib Pilih Gedung Terlebih Dahulu --</option>
              {buildings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.building_code} — {b.building_name}
                </option>
              ))}
            </select>
          </div>

          <AutoCodeField
            label="2. Kode Ruangan (Otomatis per Gedung)"
            value={effectiveRoomCode}
            placeholder="Pilih Gedung di atas terlebih dahulu"
            leadingIcon="apps"
            badgeText={form.id ? 'Terkunci' : 'Auto'}
            helperText={
              selectedBuilding
                ? `Urutan independen di Gedung "${selectedBuilding.building_name}" (Gap-Filling aktif)`
                : 'Setiap gedung memiliki urutan RM-001, RM-002 sendiri secara independen'
            }
          />

          <div>
            <label className="text-[11px] font-medium text-[#A1A1AA] block mb-1">
              3. Nama Ruangan *
            </label>
            <input
              required
              disabled={!form.parent_building_id}
              type="text"
              value={form.room_name}
              onChange={(e) => setForm((s) => ({ ...s, room_name: e.target.value }))}
              placeholder={
                form.parent_building_id
                  ? 'Contoh: Ruang Packing 1 / Ruang Chiller'
                  : 'Pilih Gedung terlebih dahulu'
              }
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
            />
          </div>

          {areasForSelectedBuilding.length > 0 && (
            <div>
              <label className="text-[11px] font-medium text-[#A1A1AA] block mb-1">
                Sub-Area Gedung (Opsional)
              </label>
              <select
                value={form.area_id}
                onChange={(e) => setForm((s) => ({ ...s, area_id: e.target.value }))}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="">Otomatis ikuti area utama gedung</option>
                {areasForSelectedBuilding.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.area_name} ({a.area_code})
                  </option>
                ))}
              </select>
            </div>
          )}

          <label className="flex items-center gap-2 text-xs font-medium text-[#F8FAFC] pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm((s) => ({ ...s, is_active: e.target.checked }))}
              className="rounded accent-[#D4AF37]"
            />
            Ruangan Aktif (tampil di Form Activity &amp; Sparepart)
          </label>
        </div>
      </SlideOverLayer>
    </div>
  );
};
