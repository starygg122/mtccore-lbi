import React, { useEffect, useMemo, useState } from 'react';
import { isAdminOrSuper } from '../../lib/rbac';
import { getErrorMessage } from '../../lib/supabase';
import { useTabStore } from '../../stores/useTabStore';
import {
  MasterAreaRecord,
  MasterBuildingRecord,
  useDeleteMasterArea,
  useDeleteMasterBuilding,
  useMasterAreas,
  useMasterBuildings,
  useSaveMasterArea,
  useSaveMasterBuilding,
} from '../../hooks/useActivityFr43Queries';
import { fetchPreviewMasterAutoNumber } from '../../hooks/useMasterDatabaseQueries';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { SlideOverLayer } from '../../components/layout/SlideOverLayer';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { AutoCodeField } from '../../components/ui/AutoCodeField';
import { calcNextAreaCode, calcNextBuildingCode } from '../../lib/masterAutoNumber';

export const MasterAreaModule: React.FC = () => {
  const { currentUser } = useTabStore();
  const canEdit = isAdminOrSuper(currentUser?.role);

  const { data: buildings = [], isLoading: loadingBuildings } = useMasterBuildings();
  const { data: areas = [], isLoading: loadingAreas } = useMasterAreas();

  const saveBuilding = useSaveMasterBuilding();
  const deleteBuilding = useDeleteMasterBuilding();
  const saveArea = useSaveMasterArea();
  const deleteArea = useDeleteMasterArea();

  const [activeTab, setActiveTab] = useState<'buildings' | 'areas'>('buildings');

  // Building Drawer
  const [bldgDrawerOpen, setBldgDrawerOpen] = useState(false);
  const [bldgServerCode, setBldgServerCode] = useState<string | null>(null);
  const [bldgForm, setBldgForm] = useState<Partial<MasterBuildingRecord>>({
    building_code: '',
    building_name: '',
    facility_group: 'LBI 1',
    description: '',
    sort_order: 1,
    is_active: true,
  });

  // Area Drawer
  const [areaDrawerOpen, setAreaDrawerOpen] = useState(false);
  const [areaServerCode, setAreaServerCode] = useState<string | null>(null);
  const [areaForm, setAreaForm] = useState<Partial<MasterAreaRecord>>({
    area_code: '',
    building_id: '',
    gedung: 'LBI 1',
    area_name: '',
    sort_order: 1,
    is_active: true,
  });

  const localNextBldgCode = useMemo(() => calcNextBuildingCode(buildings), [buildings]);
  const localNextAreaCode = useMemo(() => calcNextAreaCode(areas), [areas]);

  useEffect(() => {
    if (!bldgDrawerOpen || bldgForm.id) return;
    let active = true;
    void fetchPreviewMasterAutoNumber('building').then((res) => {
      if (active && res && typeof res.building_code === 'string') {
        setBldgServerCode(res.building_code);
      }
    });
    return () => {
      active = false;
    };
  }, [bldgDrawerOpen, bldgForm.id, buildings.length]);

  useEffect(() => {
    if (!areaDrawerOpen || areaForm.id) return;
    let active = true;
    void fetchPreviewMasterAutoNumber('area').then((res) => {
      if (active && res && typeof res.area_code === 'string') {
        setAreaServerCode(res.area_code);
      }
    });
    return () => {
      active = false;
    };
  }, [areaDrawerOpen, areaForm.id, areas.length]);

  const effectiveBldgCode = bldgForm.id
    ? bldgForm.building_code || localNextBldgCode
    : bldgServerCode || localNextBldgCode;

  const effectiveAreaCode = areaForm.id
    ? areaForm.area_code || localNextAreaCode
    : areaServerCode || localNextAreaCode;

  const buildingColumns: VirtualColumn<MasterBuildingRecord>[] = [
    {
      key: 'code',
      header: 'Kode Gedung',
      width: '130px',
      render: (r) => (
        <span className="font-mono font-semibold text-[#E8C670] tabular-nums">
          {r.building_code}
        </span>
      ),
    },
    {
      key: 'name',
      header: 'Nama Gedung / Zona Induk',
      render: (r) => (
        <div>
          <p className="font-semibold text-[#F8FAFC]">{r.building_name}</p>
          {r.description && <p className="text-[11px] text-[#A1A1AA]">{r.description}</p>}
        </div>
      ),
    },
    {
      key: 'group',
      header: 'Kelompok Fasilitas',
      width: '160px',
      render: (r) => <StatusBadge tone="gold" icon={false} label={r.facility_group} />,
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
  ];

  const areaColumns: VirtualColumn<MasterAreaRecord>[] = [
    {
      key: 'code',
      header: 'Kode Area',
      width: '140px',
      render: (r) => (
        <div>
          <p className="font-mono font-semibold text-[#E8C670] tabular-nums">{r.area_code}</p>
          {r.system_code && r.system_code !== r.area_code && (
            <p className="text-[10px] font-mono text-[#71717A] tabular-nums">{r.system_code}</p>
          )}
        </div>
      ),
    },
    {
      key: 'gedung',
      header: 'Gedung Induk',
      width: '180px',
      render: (r) => <StatusBadge tone="gold" icon={false} label={r.gedung} />,
    },
    {
      key: 'name',
      header: 'Nama Sub-Area',
      render: (r) => <span className="font-semibold text-[#F8FAFC]">{r.area_name}</span>,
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
  ];

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4">
      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 shadow-[var(--shadow-luxury-card)]">
        <div>
          <span className="text-[11px] font-medium text-[#E8C670]">
            Lokasi &amp; Aset · Induk Penomoran Ruangan (`GDG-XX` &amp; `ARE-XX`)
          </span>
          <h2 className="text-lg font-semibold text-[#F8FAFC] mt-0.5">
            Master Gedung &amp; Area Pabrik
          </h2>
          <p className="text-xs text-[#A1A1AA]">
            Setiap Gedung menjadi scope penomoran independen `RM-001` pada Master Ruangan (`LBI 1`, `LBI 2 - Mandu`, `LBI 2 - Seaweed`, `Non-Gedung / Outdoor`).
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canEdit && activeTab === 'buildings' && (
            <TactileButton
              variant="gold"
              onClick={() => {
                setBldgServerCode(null);
                setBldgForm({
                  building_code: '',
                  building_name: '',
                  facility_group: 'LBI 1',
                  description: '',
                  sort_order: buildings.length + 1,
                  is_active: true,
                });
                setBldgDrawerOpen(true);
              }}
              icon="plus"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              Tambah Gedung
            </TactileButton>
          )}
          {canEdit && activeTab === 'areas' && (
            <TactileButton
              variant="gold"
              onClick={() => {
                setAreaServerCode(null);
                const defBldg = buildings[0];
                setAreaForm({
                  area_code: '',
                  building_id: defBldg?.id || '',
                  gedung: defBldg?.building_name || 'LBI 1',
                  area_name: '',
                  sort_order: areas.length + 1,
                  is_active: true,
                });
                setAreaDrawerOpen(true);
              }}
              icon="plus"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              Tambah Sub-Area
            </TactileButton>
          )}
        </div>
      </div>

      {/* Sub-Tab Selector: Gedung vs Sub-Area */}
      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] px-3 pt-2 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('buildings')}
          className={`px-4 py-2 text-xs font-semibold border-b-2 cursor-pointer flex items-center gap-2 ${
            activeTab === 'buildings'
              ? 'border-[#D4AF37] text-[#F3DC99]'
              : 'border-transparent text-[#A1A1AA] hover:text-[#F8FAFC]'
          }`}
        >
          <FlaticonIcon
            name="building"
            variant={activeTab === 'buildings' ? 'sr' : 'rr'}
            size="sm"
          />
          <span>Master Gedung ({buildings.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('areas')}
          className={`px-4 py-2 text-xs font-semibold border-b-2 cursor-pointer flex items-center gap-2 ${
            activeTab === 'areas'
              ? 'border-[#D4AF37] text-[#F3DC99]'
              : 'border-transparent text-[#A1A1AA] hover:text-[#F8FAFC]'
          }`}
        >
          <FlaticonIcon
            name="map-marker"
            variant={activeTab === 'areas' ? 'sr' : 'rr'}
            size="sm"
          />
          <span>Sub-Area Gedung ({areas.length})</span>
        </button>
      </div>

      {activeTab === 'buildings' ? (
        <VirtualTable
          data={buildings}
          columns={buildingColumns}
          getRowKey={(r) => r.id}
          isLoading={loadingBuildings}
          emptyIcon="building"
          emptyTitle="Belum ada Master Gedung"
          onRowClick={(r) => {
            if (!canEdit || r.id.startsWith('fallback-')) return;
            setBldgForm({ ...r });
            setBldgDrawerOpen(true);
          }}
        />
      ) : (
        <VirtualTable
          data={areas}
          columns={areaColumns}
          getRowKey={(r) => r.id}
          isLoading={loadingAreas}
          emptyIcon="map-marker"
          emptyTitle="Belum ada Sub-Area"
          onRowClick={(r) => {
            if (!canEdit) return;
            setAreaForm({ ...r });
            setAreaDrawerOpen(true);
          }}
        />
      )}

      {/* Drawer Master Gedung */}
      <SlideOverLayer
        open={bldgDrawerOpen}
        onClose={() => setBldgDrawerOpen(false)}
        title={bldgForm.id ? `Edit Gedung · ${effectiveBldgCode}` : 'Tambah Master Gedung'}
        subtitle="Kode Gedung terisi otomatis dengan Gap-Filling (GDG-XX)"
        icon="building"
        size="sm"
        footer={
          <div className="w-full flex items-center justify-between">
            <div>
              {canEdit && bldgForm.id && (
                <TactileButton
                  variant="danger"
                  onClick={async () => {
                    if (!window.confirm(`Hapus gedung "${bldgForm.building_name}"?`)) return;
                    try {
                      await deleteBuilding.mutateAsync(bldgForm.id!);
                      setBldgDrawerOpen(false);
                    } catch (err: unknown) {
                      alert('Gagal menghapus gedung: ' + getErrorMessage(err));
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
              disabled={saveBuilding.isPending}
              onClick={async () => {
                if (!bldgForm.building_name?.trim()) {
                  return alert('Nama gedung wajib diisi.');
                }
                try {
                  await saveBuilding.mutateAsync({
                    ...bldgForm,
                    building_code: effectiveBldgCode,
                    building_name: bldgForm.building_name.trim(),
                    description: (bldgForm.description || '').trim(),
                  });
                  setBldgDrawerOpen(false);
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
          </div>
        }
      >
        <div className="space-y-3 text-xs">
          <AutoCodeField
            label="Kode Gedung"
            value={effectiveBldgCode}
            leadingIcon="building"
            badgeText={bldgForm.id ? 'Terkunci' : 'Auto'}
            helperText="Otomatis berurutan & mengisi celah nomor kosong (GDG-01, GDG-02, ...)"
          />

          <div>
            <label className="text-[11px] font-medium text-[#A1A1AA] block mb-1">
              Nama Gedung / Zona *
            </label>
            <input
              type="text"
              value={bldgForm.building_name || ''}
              onChange={(e) => setBldgForm((s) => ({ ...s, building_name: e.target.value }))}
              placeholder="Mis. LBI 2 - Cold Storage"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
            />
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#A1A1AA] block mb-1">
              Kelompok Fasilitas
            </label>
            <select
              value={bldgForm.facility_group || 'LBI 1'}
              onChange={(e) =>
                setBldgForm((s) => ({
                  ...s,
                  facility_group: e.target.value as MasterBuildingRecord['facility_group'],
                }))
              }
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              <option value="LBI 1">LBI 1</option>
              <option value="LBI 2">LBI 2</option>
              <option value="Non-Gedung">Non-Gedung / Outdoor</option>
            </select>
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#A1A1AA] block mb-1">Keterangan</label>
            <input
              type="text"
              value={bldgForm.description || ''}
              onChange={(e) => setBldgForm((s) => ({ ...s, description: e.target.value }))}
              placeholder="Deskripsi singkat gedung/area"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-[#F8FAFC] pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={bldgForm.is_active ?? true}
              onChange={(e) => setBldgForm((s) => ({ ...s, is_active: e.target.checked }))}
              className="rounded accent-[#D4AF37]"
            />
            Status Gedung Aktif
          </label>
        </div>
      </SlideOverLayer>

      {/* Drawer Sub-Area */}
      <SlideOverLayer
        open={areaDrawerOpen}
        onClose={() => setAreaDrawerOpen(false)}
        title={areaForm.id ? `Edit Sub-Area · ${effectiveAreaCode}` : 'Tambah Sub-Area Gedung'}
        subtitle="Kode Area dikelola otomatis oleh sistem (ARE-XX)"
        icon="map-marker"
        size="sm"
        footer={
          <div className="w-full flex items-center justify-between">
            <div>
              {canEdit && areaForm.id && (
                <TactileButton
                  variant="danger"
                  onClick={async () => {
                    if (!window.confirm(`Hapus sub-area "${areaForm.area_name}"?`)) return;
                    try {
                      await deleteArea.mutateAsync(areaForm.id!);
                      setAreaDrawerOpen(false);
                    } catch (err: unknown) {
                      alert('Gagal menghapus area: ' + getErrorMessage(err));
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
              disabled={saveArea.isPending}
              onClick={async () => {
                if (!areaForm.area_name?.trim()) {
                  return alert('Nama sub-area wajib diisi.');
                }
                const pickedBldg = buildings.find(
                  (b) => b.id === areaForm.building_id || b.building_name === areaForm.gedung
                );
                try {
                  await saveArea.mutateAsync({
                    ...areaForm,
                    area_code: effectiveAreaCode,
                    building_id:
                      pickedBldg && !pickedBldg.id.startsWith('fallback-')
                        ? pickedBldg.id
                        : undefined,
                    gedung: pickedBldg?.building_name || areaForm.gedung || 'LBI 1',
                    area_name: areaForm.area_name.trim(),
                  });
                  setAreaDrawerOpen(false);
                } catch (err: unknown) {
                  alert('Gagal menyimpan area: ' + getErrorMessage(err));
                }
              }}
              icon="disk"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              Simpan Area
            </TactileButton>
          </div>
        }
      >
        <div className="space-y-3 text-xs">
          <AutoCodeField
            label="Kode Sub-Area"
            value={effectiveAreaCode}
            leadingIcon="map-marker"
            badgeText={areaForm.id ? 'Terkunci' : 'Auto'}
            helperText="Nomor urut otomatis Sub-Area (ARE-01, ARE-02, ...)"
          />

          <div>
            <label className="text-[11px] font-medium text-[#A1A1AA] block mb-1">
              Pilih Gedung Induk *
            </label>
            <select
              value={areaForm.building_id || ''}
              onChange={(e) => {
                const bid = e.target.value;
                const b = buildings.find((x) => x.id === bid);
                setAreaForm((s) => ({
                  ...s,
                  building_id: bid,
                  gedung: b?.building_name || s.gedung || 'LBI 1',
                }));
              }}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              {buildings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.building_code} — {b.building_name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#A1A1AA] block mb-1">
              Nama Sub-Area *
            </label>
            <input
              type="text"
              value={areaForm.area_name || ''}
              onChange={(e) => setAreaForm((s) => ({ ...s, area_name: e.target.value }))}
              placeholder="Mis. Area Produksi / Area Utility"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
            />
          </div>
        </div>
      </SlideOverLayer>
    </div>
  );
};
