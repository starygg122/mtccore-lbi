import React, { useState } from 'react';
import { isAdminOrSuper } from '../../lib/rbac';
import { getErrorMessage } from '../../lib/supabase';
import { useTabStore } from '../../stores/useTabStore';
import {
  MasterAreaRecord,
  useMasterAreas,
  useSaveMasterArea,
} from '../../hooks/useActivityFr43Queries';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { SlideOverLayer } from '../../components/layout/SlideOverLayer';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';

export const MasterAreaModule: React.FC = () => {
  const { currentUser } = useTabStore();
  const canEdit = isAdminOrSuper(currentUser?.role);
  const { data: areas = [], isLoading } = useMasterAreas();
  const saveArea = useSaveMasterArea();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState<Partial<MasterAreaRecord>>({
    area_code: '',
    gedung: 'LBI 1',
    area_name: 'Area Produksi',
    sort_order: 1,
    is_active: true,
  });

  const columns: VirtualColumn<MasterAreaRecord>[] = [
    {
      key: 'code',
      header: 'Kode Area',
      width: '130px',
      render: (r) => <span className="font-mono font-semibold text-[#E8C670]">{r.area_code}</span>,
    },
    {
      key: 'gedung',
      header: 'Gedung',
      width: '150px',
      render: (r) => <StatusBadge tone="gold" icon={false} label={r.gedung} />,
    },
    {
      key: 'name',
      header: 'Nama Area',
      render: (r) => <span className="font-semibold text-[#F8FAFC]">{r.area_name}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      width: '110px',
      render: (r) => <StatusBadge tone={r.is_active ? 'normal' : 'neutral'} dot label={r.is_active ? 'Aktif' : 'Nonaktif'} />,
    },
  ];

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4">
      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 shadow-[var(--shadow-luxury-card)]">
        <div>
          <span className="text-[11px] font-medium text-[#E8C670]">Lokasi &amp; Aset · 1 Master Data Terpadu</span>
          <h2 className="text-lg font-semibold text-[#F8FAFC] mt-0.5">Master Gedung &amp; Area</h2>
          <p className="text-xs text-[#A1A1AA]">
            LBI 1, LBI 2, dan Non-Gedung (Area Produksi, Area Facility, Area Utility).
          </p>
        </div>
        {canEdit && (
          <TactileButton
            variant="gold"
            onClick={() => {
              setForm({ area_code: '', gedung: 'LBI 1', area_name: '', sort_order: areas.length + 1, is_active: true });
              setDrawerOpen(true);
            }}
            icon="plus"
            iconVariant="sr"
            className="px-4 py-2 text-xs"
          >
            Tambah Area
          </TactileButton>
        )}
      </div>

      <VirtualTable
        data={areas}
        columns={columns}
        getRowKey={(r) => r.id}
        isLoading={isLoading}
        emptyIcon="map-marker"
        emptyTitle="Belum ada data Gedung & Area"
        onRowClick={(r) => {
          if (!canEdit) return;
          setForm({ ...r });
          setDrawerOpen(true);
        }}
      />

      <SlideOverLayer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={form.id ? `Edit Area · ${form.area_code}` : 'Tambah Gedung & Area'}
        icon="map-marker"
        size="sm"
        footer={
          <TactileButton
            variant="gold"
            disabled={saveArea.isPending}
            onClick={async () => {
              if (!form.area_code?.trim() || !form.area_name?.trim()) {
                return alert('Kode area dan nama area wajib diisi.');
              }
              try {
                await saveArea.mutateAsync({
                  ...form,
                  area_code: form.area_code.trim().toUpperCase(),
                  area_name: form.area_name.trim(),
                });
                setDrawerOpen(false);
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
        }
      >
        <div className="space-y-3 text-xs">
          <input
            type="text"
            value={form.area_code || ''}
            onChange={(e) => setForm((s) => ({ ...s, area_code: e.target.value.toUpperCase() }))}
            placeholder="Kode Area (mis. LBI1-PROD)"
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono"
          />
          <select
            value={form.gedung || 'LBI 1'}
            onChange={(e) => setForm((s) => ({ ...s, gedung: e.target.value as MasterAreaRecord['gedung'] }))}
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          >
            <option value="LBI 1">LBI 1</option>
            <option value="LBI 2">LBI 2</option>
            <option value="Non-Gedung">Non-Gedung</option>
          </select>
          <input
            type="text"
            value={form.area_name || ''}
            onChange={(e) => setForm((s) => ({ ...s, area_name: e.target.value }))}
            placeholder="Nama Area (mis. Area Produksi)"
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          />
        </div>
      </SlideOverLayer>
    </div>
  );
};
