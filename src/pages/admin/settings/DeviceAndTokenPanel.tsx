import React, { useMemo, useState } from 'react';
import {
  useDeleteRegisteredDevice,
  useRegisteredDevices,
  useUpdateDeviceStatus,
  type RegisteredDeviceRecord,
} from '../../../hooks/useShiftSecurityQueries';
import { formatWibDateTimeLabel } from '../../../utils/deviceAndLocationGuard';
import { getErrorMessage } from '../../../lib/supabase';
import { useTabStore } from '../../../stores/useTabStore';
import { isSuperAdmin } from '../../../lib/rbac';
import { FlaticonIcon } from '../../../components/ui/FlaticonIcon';
import { TactileButton } from '../../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { SearchableSelect } from '../../../components/ui/SearchableSelect';
import { SkeletonTableRows } from '../../../components/ui/SkeletonShimmer';
import { PmSortableTh } from '../../../components/maintenance/PmSortableHeader';
import {
  applySortDirection,
  naturalCompare,
  toggleSortState,
  type SortDirection,
  type TableSortState,
} from '../../../utils/pmNaturalSort';

export const DeviceAndTokenPanel: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const allowed = isSuperAdmin(currentUser?.role);

  const { data: devices = [], isLoading } = useRegisteredDevices(allowed);
  const updateMut = useUpdateDeviceStatus();
  const deleteMut = useDeleteRegisteredDevice();

  const [pendingLabels, setPendingLabels] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabelVal, setEditLabelVal] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'APPROVED' | 'REJECTED' | 'SUSPENDED'>('all');
  const [sortState, setSortState] = useState<
    TableSortState<'label' | 'ip' | 'date' | 'status'> | null
  >(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleSort = (
    key: 'label' | 'ip' | 'date' | 'status',
    dir?: SortDirection
  ) => {
    setSortState((prev) => toggleSortState(prev, key, dir));
  };

  const pendingDevices = useMemo(
    () => devices.filter((d) => d.status === 'PENDING'),
    [devices]
  );

  const savedDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = devices.filter((d) => {
      if (d.status === 'PENDING') return false;
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (!q) return true;
      return (
        d.device_token.toLowerCase().includes(q) ||
        (d.device_label || '').toLowerCase().includes(q) ||
        (d.requested_by_email || '').toLowerCase().includes(q) ||
        (d.last_ip || '').toLowerCase().includes(q)
      );
    });
    if (!sortState) return list;
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortState.key === 'label') {
        cmp = naturalCompare(
          a.device_label || a.device_token,
          b.device_label || b.device_token
        );
      } else if (sortState.key === 'ip') {
        cmp = naturalCompare(
          `${a.last_ip || ''} ${a.requested_by_email || ''}`,
          `${b.last_ip || ''} ${b.requested_by_email || ''}`
        );
      } else if (sortState.key === 'date') {
        cmp = naturalCompare(a.created_at || '', b.created_at || '');
      } else if (sortState.key === 'status') {
        cmp = naturalCompare(a.status || '', b.status || '');
      }
      return applySortDirection(cmp, sortState.dir);
    });
  }, [devices, search, statusFilter, sortState]);

  if (!allowed) {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#152033] border border-red-500/35 p-6 text-xs text-red-700 dark:text-red-300">
        Akses ditolak. Pengelolaan Perangkat &amp; Token Teknisi hanya dapat diakses oleh Super Admin.
      </div>
    );
  }

  const handleApprove = async (dev: RegisteredDeviceRecord) => {
    const customLabel = (pendingLabels[dev.id] ?? dev.device_label ?? '').trim();
    if (!customLabel) {
      alert('Berikan Nama Label Perangkat terlebih dahulu (misal: HP Ops LBI 1).');
      return;
    }
    setFeedback(null);
    try {
      await updateMut.mutateAsync({
        device_id: dev.id,
        status: 'APPROVED',
        device_label: customLabel,
      });
      setFeedback(`Perangkat "${customLabel}" resmi disetujui & disimpan.`);
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal menyetujui perangkat.'));
    }
  };

  const handleReject = async (dev: RegisteredDeviceRecord) => {
    if (
      !window.confirm(
        `Tolak pengajuan perangkat ${dev.device_token}? Perangkat tidak masuk blacklist permanen dan dapat diajukan ulang.`
      )
    ) {
      return;
    }
    setFeedback(null);
    try {
      await updateMut.mutateAsync({
        device_id: dev.id,
        status: 'REJECTED',
      });
      setFeedback(`Pengajuan ${dev.device_token} ditolak (dapat request ulang).`);
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal menolak perangkat.'));
    }
  };

  const handleToggleActive = async (dev: RegisteredDeviceRecord) => {
    const nextStatus = dev.status === 'APPROVED' ? 'SUSPENDED' : 'APPROVED';
    const actionLabel = nextStatus === 'SUSPENDED' ? 'Nonaktifkan' : 'Aktifkan kembali';
    if (
      nextStatus === 'SUSPENDED' &&
      !window.confirm(
        `Nonaktifkan (SUSPEND) perangkat "${dev.device_label || dev.device_token}"? Teknisi aktif di perangkat ini akan langsung ter-logout.`
      )
    ) {
      return;
    }
    setFeedback(null);
    try {
      await updateMut.mutateAsync({
        device_id: dev.id,
        status: nextStatus,
      });
      setFeedback(`Berhasil ${actionLabel} perangkat ${dev.device_label || dev.device_token}.`);
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal mengubah status perangkat.'));
    }
  };

  const handleSaveEditedLabel = async (dev: RegisteredDeviceRecord) => {
    const clean = editLabelVal.trim();
    if (!clean) return;
    try {
      await updateMut.mutateAsync({
        device_id: dev.id,
        status: dev.status,
        device_label: clean,
      });
      setEditingId(null);
      setFeedback(`Label perangkat diperbarui menjadi "${clean}".`);
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal menyimpan label perangkat.'));
    }
  };

  const handleDeleteDevice = async (dev: RegisteredDeviceRecord) => {
    const label = dev.device_label || dev.device_token;
    if (
      !window.confirm(
        `Hapus permanen perangkat "${label}"?\n\nRelasi akun terkait akan ikut terhapus, sesi teknisi aktif di perangkat ini akan langsung Force Logout, dan perangkat dapat diajukan ulang dari awal.`
      )
    ) {
      return;
    }
    setFeedback(null);
    try {
      await deleteMut.mutateAsync(dev.id);
      setFeedback(`Perangkat "${label}" berhasil dihapus dari daftar.`);
    } catch (err) {
      alert(getErrorMessage(err, 'Gagal menghapus perangkat.'));
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-700 dark:text-[#38bdf8]">
            Sub-Menu 1 · Keamanan Perangkat Lapangan
          </span>
          <h2 className="text-lg font-bold text-[#0f172a] dark:text-[#f8fafc] mt-0.5">
            Perangkat &amp; Token Teknisi
          </h2>
          <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
            Setujui permintaan perangkat HP/Tablet baru, beri nama label operasional, dan kelola status aktif sewaktu-waktu.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge
            tone={pendingDevices.length > 0 ? 'kritis' : 'normal'}
            dot
            label={`${pendingDevices.length} Antrean PENDING`}
          />
          <StatusBadge
            tone="gold"
            label={`${devices.filter((d) => d.status === 'APPROVED').length} Aktif`}
          />
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/40 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="underline font-semibold cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {/* BAGIAN A: ANTREAN REQUEST PERANGKAT BARU (PENDING) */}
      <div className="rounded-2xl bg-white dark:bg-[#152033] border border-amber-400/70 dark:border-[#f59e0b]/50 p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-amber-700 dark:text-[#f59e0b] flex items-center gap-2">
              <FlaticonIcon name="clock" variant="sr" size="sm" />
              Bagian A — Antrean Request Perangkat Baru (PENDING)
            </h3>
            <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">
              Beri nama label perangkat secara inline sebelum klik Approve &amp; Simpan.
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-red-50 dark:bg-red-500/15 border border-red-500/40 text-red-700 dark:text-red-300 text-xs font-mono font-bold tabular-nums">
            {pendingDevices.length}
          </span>
        </div>

        {pendingDevices.length === 0 ? (
          <div className="rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 p-6 text-center text-xs text-[#475569] dark:text-slate-400">
            Tidak ada antrean permintaan perangkat baru saat ini.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {pendingDevices.map((dev) => (
              <div
                key={dev.id}
                className="rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-amber-400/70 dark:border-[#f59e0b]/50 p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-sky-700 dark:text-[#38bdf8]">
                      {dev.device_token}
                    </span>
                    <StatusBadge tone="waspada" dot label="PENDING" />
                    <span className="text-[11px] text-[#475569] dark:text-slate-400 tabular-nums">
                      {formatWibDateTimeLabel(dev.created_at)}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] text-slate-700 dark:text-slate-300">
                    <p className="truncate">
                      <span className="text-slate-500 dark:text-slate-400">Email:</span>{' '}
                      <strong>{dev.requested_by_email || '-'}</strong>
                    </p>
                    <p className="font-mono truncate">
                      <span className="text-slate-500 dark:text-slate-400">IP Public:</span> {dev.last_ip || '-'}
                    </p>
                    <p className="font-mono truncate">
                      <span className="text-slate-500 dark:text-slate-400">GPS:</span>{' '}
                      {dev.last_gps
                        ? `${dev.last_gps.lat}, ${dev.last_gps.lng}`
                        : 'Tidak tersedia'}
                    </p>
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate">
                    Perangkat/Browser: {dev.user_agent || '-'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <input
                    type="text"
                    value={pendingLabels[dev.id] ?? dev.device_label ?? ''}
                    onChange={(e) =>
                      setPendingLabels((prev) => ({ ...prev, [dev.id]: e.target.value }))
                    }
                    placeholder="Label Perangkat (mis: HP Ops LBI 1)"
                    className="luxury-input px-3 py-2 rounded-xl text-xs w-56"
                  />
                  <TactileButton
                    variant="gold"
                    disabled={updateMut.isPending}
                    onClick={() => void handleApprove(dev)}
                    icon="check-circle"
                    iconVariant="sr"
                    className="px-3.5 py-2 text-xs font-bold"
                  >
                    Approve &amp; Simpan
                  </TactileButton>
                  <TactileButton
                    variant="danger"
                    disabled={updateMut.isPending}
                    onClick={() => void handleReject(dev)}
                    icon="cross-small"
                    className="px-3 py-2 text-xs"
                  >
                    Tolak
                  </TactileButton>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* BAGIAN B: DAFTAR PERANGKAT & TOKEN TERSIMPAN */}
      <div className="rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#0f172a] dark:text-[#f8fafc]">
              Bagian B — Daftar Perangkat &amp; Token Tersimpan
            </h3>
            <p className="text-xs text-[#475569] dark:text-slate-400">
              Edit label perangkat kapan saja atau ubah status Aktif / Nonaktifkan (SUSPENDED).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative w-full sm:w-64">
              <FlaticonIcon
                name="search"
                size="sm"
                className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5 pointer-events-none"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari label, token, email, IP..."
                className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
              />
            </div>
            <SearchableSelect
              value={statusFilter}
              onChange={(val) =>
                setStatusFilter(val as 'all' | 'APPROVED' | 'REJECTED' | 'SUSPENDED')
              }
              className="luxury-input px-3 py-2 rounded-xl text-xs"
            >
              <option value="all">Semua Status</option>
              <option value="APPROVED">APPROVED</option>
              <option value="SUSPENDED">SUSPENDED</option>
              <option value="REJECTED">REJECTED</option>
            </SearchableSelect>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-[#0f172a] border-b border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 uppercase text-[11px]">
                <PmSortableTh
                  label="Label & Token Perangkat"
                  sortKey="label"
                  activeSort={sortState}
                  onSort={handleSort}
                  className="py-3 px-4"
                />
                <PmSortableTh
                  label="Request Terakhir / IP"
                  sortKey="ip"
                  activeSort={sortState}
                  onSort={handleSort}
                  className="py-3 px-4"
                />
                <PmSortableTh
                  label="Tanggal Terdaftar"
                  sortKey="date"
                  activeSort={sortState}
                  onSort={handleSort}
                  className="py-3 px-4"
                />
                <PmSortableTh
                  label="Status"
                  sortKey="status"
                  activeSort={sortState}
                  onSort={handleSort}
                  className="py-3 px-4"
                />
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
              {isLoading ? (
                <SkeletonTableRows rows={4} columns={5} />
              ) : savedDevices.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-[#475569] dark:text-slate-400">
                    Belum ada perangkat tersimpan.
                  </td>
                </tr>
              ) : (
                savedDevices.map((dev) => {
                  const isEditing = editingId === dev.id;
                  return (
                    <tr key={dev.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.02]">
                      <td className="py-3 px-4">
                        {isEditing ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={editLabelVal}
                              onChange={(e) => setEditLabelVal(e.target.value)}
                              className="luxury-input px-2.5 py-1 rounded-lg text-xs w-44"
                            />
                            <button
                              type="button"
                              onClick={() => void handleSaveEditedLabel(dev)}
                              className="px-2 py-1 rounded-lg bg-[#f59e0b] text-[#0f172a] font-bold text-[11px] cursor-pointer"
                            >
                              Simpan
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="px-2 py-1 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] text-slate-700 dark:text-slate-300 text-[11px] cursor-pointer"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <div>
                              <p className="font-bold text-[#0f172a] dark:text-[#f8fafc]">
                                {dev.device_label || '(Tanpa Label)'}
                              </p>
                              <p className="font-mono text-[10px] text-sky-700 dark:text-[#38bdf8]">
                                {dev.device_token}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(dev.id);
                                setEditLabelVal(dev.device_label || '');
                              }}
                              title="Edit Nama Label"
                              className="p-1.5 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.08] text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
                            >
                              <FlaticonIcon name="edit" size="xs" />
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-slate-700 dark:text-slate-300">{dev.requested_by_email || '-'}</p>
                        <p className="font-mono text-[10px] text-[#475569] dark:text-slate-400">
                          IP: {dev.last_ip || '-'}
                        </p>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums">
                        {dev.approved_at ? formatWibDateTimeLabel(dev.approved_at) : '-'}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge
                          tone={
                            dev.status === 'APPROVED'
                              ? 'normal'
                              : dev.status === 'SUSPENDED'
                              ? 'kritis'
                              : 'waspada'
                          }
                          dot
                          label={dev.status}
                        />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {dev.status === 'APPROVED' ? (
                            <TactileButton
                              variant="danger"
                              disabled={updateMut.isPending || deleteMut.isPending}
                              onClick={() => void handleToggleActive(dev)}
                              icon="lock"
                              className="px-3 py-1.5 text-[11px]"
                            >
                              Nonaktifkan
                            </TactileButton>
                          ) : (
                            <TactileButton
                              variant="emerald"
                              disabled={updateMut.isPending || deleteMut.isPending}
                              onClick={() => void handleToggleActive(dev)}
                              icon="unlock"
                              className="px-3 py-1.5 text-[11px]"
                            >
                              Aktifkan
                            </TactileButton>
                          )}
                          <TactileButton
                            variant="secondary"
                            disabled={updateMut.isPending || deleteMut.isPending}
                            onClick={() => void handleDeleteDevice(dev)}
                            icon="trash"
                            title="Hapus Perangkat Permanen"
                            className="px-2.5 py-1.5 text-[11px] border-red-500/35 text-red-700 dark:text-red-300 hover:bg-red-500/20"
                          >
                            Hapus
                          </TactileButton>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
