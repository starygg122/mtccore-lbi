import React, { useState } from 'react';
import { isAdminOrSuper } from '../../lib/rbac';
import { getErrorMessage } from '../../lib/supabase';
import { useTabStore } from '../../stores/useTabStore';
import {
  MasterRoomRecord,
  useMasterAreas,
  useMasterRooms,
  useSaveMasterRoom,
} from '../../hooks/useActivityFr43Queries';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { SlideOverLayer } from '../../components/layout/SlideOverLayer';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';

export const MasterRoomModule: React.FC = () => {
  const { currentUser } = useTabStore();
  const canEdit = isAdminOrSuper(currentUser?.role);
  const { data: areas = [] } = useMasterAreas();
  const { data: rooms = [], isLoading } = useMasterRooms();
  const saveRoom = useSaveMasterRoom();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState<Partial<MasterRoomRecord>>({
    room_code: '',
    room_name: '',
    area_id: '',
    is_active: true,
  });

  const columns: VirtualColumn<MasterRoomRecord>[] = [
    {
      key: 'code',
      header: 'Kode Ruangan',
      width: '130px',
      render: (r) => <span className="font-mono font-semibold text-[#E8C670]">{r.room_code}</span>,
    },
    {
      key: 'name',
      header: 'Nama Ruangan',
      render: (r) => <span className="font-semibold text-[#F8FAFC]">{r.room_name}</span>,
    },
    {
      key: 'area',
      header: 'Gedung & Area',
      width: '220px',
      render: (r) => (
        <span className="text-[#A1A1AA]">
          {r.master_areas ? `${r.master_areas.gedung} — ${r.master_areas.area_name}` : '-'}
        </span>
      ),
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
          <h2 className="text-lg font-semibold text-[#F8FAFC] mt-0.5">Master List Ruangan</h2>
          <p className="text-xs text-[#A1A1AA]">
            Daftar ruangan berelasi dengan Gedung &amp; Area untuk dropdown cascading Form Activity FR.PMT.43-00.
          </p>
        </div>
        {canEdit && (
          <TactileButton
            variant="gold"
            onClick={() => {
              setForm({ room_code: `RM-${String(rooms.length + 1).padStart(3, '0')}`, room_name: '', area_id: areas[0]?.id || '', is_active: true });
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

      <VirtualTable
        data={rooms}
        columns={columns}
        getRowKey={(r) => r.id}
        isLoading={isLoading}
        emptyIcon="apps"
        emptyTitle="Belum ada data Ruangan"
        onRowClick={(r) => {
          if (!canEdit) return;
          setForm({ ...r });
          setDrawerOpen(true);
        }}
      />

      <SlideOverLayer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={form.id ? `Edit Ruangan · ${form.room_code}` : 'Tambah Ruangan Baru'}
        icon="apps"
        size="sm"
        footer={
          <TactileButton
            variant="gold"
            disabled={saveRoom.isPending}
            onClick={async () => {
              if (!form.room_code?.trim() || !form.room_name?.trim() || !form.area_id) {
                return alert('Kode ruangan, nama ruangan, dan gedung/area wajib diisi.');
              }
              try {
                await saveRoom.mutateAsync({
                  ...form,
                  room_code: form.room_code.trim().toUpperCase(),
                  room_name: form.room_name.trim(),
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
        }
      >
        <div className="space-y-3 text-xs">
          <input
            type="text"
            value={form.room_code || ''}
            onChange={(e) => setForm((s) => ({ ...s, room_code: e.target.value.toUpperCase() }))}
            placeholder="Kode Ruangan (mis. RM-001)"
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono"
          />
          <input
            type="text"
            value={form.room_name || ''}
            onChange={(e) => setForm((s) => ({ ...s, room_name: e.target.value }))}
            placeholder="Nama Ruangan (mis. Ruang Packing 1)"
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          />
          <select
            value={form.area_id || ''}
            onChange={(e) => setForm((s) => ({ ...s, area_id: e.target.value }))}
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          >
            <option value="">-- Pilih Gedung &amp; Area --</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.gedung} — {a.area_name}
              </option>
            ))}
          </select>
        </div>
      </SlideOverLayer>
    </div>
  );
};
