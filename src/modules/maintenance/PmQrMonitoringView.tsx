import React, { useMemo, useState } from 'react';
import {
  buildPublicPmQrUrl,
  extractSupabaseErrorMessage,
  useDeletePmQrMonitor,
  usePmQrMonitors,
  useRegeneratePmQrCode,
  type PmQrMonitorRecord,
} from '../../hooks/usePmQrQueries';
import { MONTH_NAMES_ID } from '../../utils/pmScheduleEngine';
import { InstantSearchInput } from '../../components/ui/InstantSearchInput';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { SkeletonTableRows } from '../../components/ui/SkeletonShimmer';
import { PmQrMonitorFormModal } from './PmQrMonitorFormModal';
import { PmQrCardPrintModal } from './PmQrCardPrintModal';
import {
  PmQrRadialActionMenu,
  type RadialQrActionKey,
} from './PmQrRadialActionMenu';
import { PmSortableTh } from '../../components/maintenance/PmSortableHeader';
import {
  applySortDirection,
  naturalCompare,
  toggleSortState,
  type SortDirection,
  type TableSortState,
} from '../../utils/pmNaturalSort';

type QrSortKey = 'nama' | 'periode' | 'lokasi' | 'mode' | 'status' | 'dibuat';

interface PmQrMonitoringViewProps {
  canManage: boolean;
  defaultYear: number;
  defaultMonth: number;
  onGoToSchedule?: () => void;
}

function formatCreatedAtId(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

export const PmQrMonitoringView: React.FC<PmQrMonitoringViewProps> = ({
  canManage,
  defaultYear,
  defaultMonth,
  onGoToSchedule,
}) => {
  const { data: monitors = [], isLoading } = usePmQrMonitors();
  const regenerateMutation = useRegeneratePmQrCode();
  const deleteMutation = useDeletePmQrMonitor();

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [sortState, setSortState] = useState<TableSortState<QrSortKey>>({
    key: 'dibuat',
    dir: 'desc',
  });

  const handleSort = (key: QrSortKey, explicitDir?: SortDirection) => {
    setSortState((prev) => toggleSortState(prev, key, explicitDir));
  };

  // Modal states (di sub-menu ini modal form khusus untuk mode Ubah/Edit)
  const [editingRecord, setEditingRecord] = useState<PmQrMonitorRecord | null>(null);
  const [printRecord, setPrintRecord] = useState<PmQrMonitorRecord | null>(null);

  // Active Radial Menu state
  const [radialState, setRadialState] = useState<{
    record: PmQrMonitorRecord;
    centerX: number;
    centerY: number;
  } | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3600);
  };

  const filteredMonitors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = monitors.filter((m) => {
      if (statusFilter === 'active' && !m.is_active) return false;
      if (statusFilter === 'inactive' && m.is_active) return false;
      if (!q) return true;
      return (
        m.nama.toLowerCase().includes(q) ||
        m.kode.toLowerCase().includes(q) ||
        m.lokasi.toLowerCase().includes(q) ||
        m.area_label.toLowerCase().includes(q) ||
        m.created_by_name.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      let cmp = 0;
      switch (sortState.key) {
        case 'nama':
          cmp = naturalCompare(a.nama, b.nama) || naturalCompare(a.kode, b.kode);
          break;
        case 'periode': {
          const valA =
            a.periode_type === 'semua_bulan' || !a.tahun || !a.bulan
              ? 999999
              : a.tahun * 100 + a.bulan;
          const valB =
            b.periode_type === 'semua_bulan' || !b.tahun || !b.bulan
              ? 999999
              : b.tahun * 100 + b.bulan;
          cmp = valA - valB;
          break;
        }
        case 'lokasi':
          cmp =
            naturalCompare(a.lokasi, b.lokasi) ||
            naturalCompare(a.area_label, b.area_label);
          break;
        case 'mode':
          cmp = naturalCompare(a.mode, b.mode);
          break;
        case 'status':
          cmp = Number(a.is_active) - Number(b.is_active);
          break;
        case 'dibuat':
          cmp =
            new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
          break;
      }
      if (cmp !== 0) return applySortDirection(cmp, sortState.dir);
      return naturalCompare(a.nama, b.nama);
    });
  }, [monitors, searchQuery, statusFilter, sortState]);

  const handleRadialAction = async (record: PmQrMonitorRecord, action: RadialQrActionKey) => {
    if (action === 'print') {
      setPrintRecord(record);
      return;
    }

    if (action === 'copy') {
      const url = buildPublicPmQrUrl(record.kode);
      try {
        await navigator.clipboard.writeText(url);
        showToast(`Link publik "${record.nama}" berhasil disalin ke clipboard.`);
      } catch {
        window.prompt('Salin tautan QR Monitoring berikut:', url);
      }
      return;
    }

    if (action === 'open') {
      const url = buildPublicPmQrUrl(record.kode);
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }

    if (action === 'edit') {
      if (!canManage) return;
      setEditingRecord(record);
      return;
    }

    if (action === 'regenerate') {
      if (!canManage) return;
      if (
        !window.confirm(
          `Ganti kode token QR untuk "${record.nama}"?\n\nLink dan stiker QR lama (${record.kode}) tidak akan berlaku lagi.`
        )
      ) {
        return;
      }
      try {
        const updated = await regenerateMutation.mutateAsync(record.id);
        showToast(`Kode QR "${updated.nama}" diperbarui menjadi ${updated.kode}.`);
      } catch (err: unknown) {
        alert(extractSupabaseErrorMessage(err, 'Gagal mengganti kode QR.'));
      }
      return;
    }

    if (action === 'delete') {
      if (!canManage) return;
      if (
        !window.confirm(
          `Hapus permanen QR Monitoring "${record.nama}" (${record.kode})?`
        )
      ) {
        return;
      }
      try {
        await deleteMutation.mutateAsync(record.id);
        showToast(`QR Monitoring "${record.nama}" telah dihapus.`);
      } catch (err: unknown) {
        alert(extractSupabaseErrorMessage(err, 'Gagal menghapus QR Monitoring.'));
      }
    }
  };

  const activeCount = monitors.filter((m) => m.is_active).length;

  return (
    <div className="space-y-4">
      {/* Header Info History QR Monitoring (Penambahan QR baru tetap di Jadwal Bulanan) */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3 space-y-2.5 shadow-[var(--shadow-luxury-card)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                History &amp; Daftar QR Monitoring PM
              </h3>
              <StatusBadge tone="gold" icon={false} label={`${monitors.length} QR`} />
              <StatusBadge tone="normal" dot label={`${activeCount} Aktif`} />
            </div>
            <p className="text-xs text-[#475569] dark:text-slate-400">
              Kelola &amp; edit riwayat QR Monitoring yang telah dibuat (cetak QR, salin link, buka preview, ubah konfigurasi, ganti kode, atau hapus). Untuk menambah QR baru, gunakan tombol{' '}
              <strong className="text-amber-700 dark:text-amber-300">QR Monitoring</strong> di halaman{' '}
              <strong className="text-slate-700 dark:text-slate-200">Jadwal Bulanan</strong>.
            </p>
          </div>

          {canManage && onGoToSchedule && (
            <TactileButton
              variant="obsidian"
              onClick={onGoToSchedule}
              icon="calendar-check"
              className="px-3.5 py-2 text-xs shrink-0"
            >
              Tambah QR di Jadwal Bulanan
            </TactileButton>
          )}
        </div>

        {/* Search & Status Filter */}
        <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center gap-2.5">
          <InstantSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Cari nama QR, kode, gedung, ruangan, atau pembuat..."
            className="w-full sm:w-80"
          />
          <SearchableSelect
            value={statusFilter}
            onChange={(val) => setStatusFilter(val as 'all' | 'active' | 'inactive')}
            className="luxury-input px-3 py-1.5 rounded-xl text-xs"
          >
            <option value="all">Semua Status</option>
            <option value="active">Aktif</option>
            <option value="inactive">Nonaktif</option>
          </SearchableSelect>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 ml-auto">
            Klik tombol ikon Edit di sisi kanan baris untuk membuka Radial Action Menu
          </span>
        </div>
      </div>

      {/* Toast Feedback */}
      {toastMsg && (
        <div className="bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 rounded-xl px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300">
          <span className="flex items-center gap-2">
            <FlaticonIcon name="check-circle" variant="sr" size="sm" />
            {toastMsg}
          </span>
          <button
            type="button"
            onClick={() => setToastMsg(null)}
            className="text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
          >
            <FlaticonIcon name="cross-small" size="xs" />
          </button>
        </div>
      )}

      {/* Tabel Daftar QR Monitoring */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-hidden shadow-[var(--shadow-luxury-card)]">
        {isLoading ? (
          <div className="p-4">
            <SkeletonTableRows rows={5} />
          </div>
        ) : filteredMonitors.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <div className="w-11 h-11 mx-auto rounded-2xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-amber-700 dark:text-amber-300 flex items-center justify-center">
              <FlaticonIcon name="qrcode" variant="rr" size="lg" />
            </div>
            <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              {searchQuery.trim()
                ? `Tidak ada QR Monitoring yang cocok dengan "${searchQuery}"`
                : 'Belum ada QR Monitoring yang dibuat'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Untuk membuat QR baru, buka sub-menu <strong>Jadwal Bulanan</strong> lalu klik tombol <strong>QR Monitoring</strong>. Seluruh QR yang dibuat akan tercatat di sini untuk dicetak atau diubah kapan saja.
            </p>
            {canManage && onGoToSchedule && (
              <div className="pt-2">
                <TactileButton
                  variant="gold"
                  onClick={onGoToSchedule}
                  icon="calendar-check"
                  iconVariant="sr"
                  className="px-4 py-2 text-xs"
                >
                  Ke Jadwal Bulanan
                </TactileButton>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[calc(100vh-245px)] min-h-[380px] lenis-scroller">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-[#1e293b]">
                <tr className="text-[#475569] dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/60">
                  <PmSortableTh
                    label="Nama"
                    sortKey="nama"
                    activeSort={sortState}
                    onSort={handleSort}
                    className="px-3.5 py-2"
                  />
                  <PmSortableTh
                    label="Periode"
                    sortKey="periode"
                    activeSort={sortState}
                    onSort={handleSort}
                    className="px-3 py-2"
                  />
                  <PmSortableTh
                    label="Lokasi & Area/Ruangan"
                    sortKey="lokasi"
                    activeSort={sortState}
                    onSort={handleSort}
                    className="px-3 py-2"
                  />
                  <PmSortableTh
                    label="Mode Tampilan"
                    sortKey="mode"
                    activeSort={sortState}
                    onSort={handleSort}
                    className="px-3 py-2"
                  />
                  <PmSortableTh
                    label="Status"
                    sortKey="status"
                    activeSort={sortState}
                    onSort={handleSort}
                    align="center"
                    className="px-3 py-2"
                  />
                  <PmSortableTh
                    label="Dibuat"
                    sortKey="dibuat"
                    activeSort={sortState}
                    onSort={handleSort}
                    className="px-3 py-2"
                  />
                  <th className="text-center font-semibold px-3 py-2 w-16">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                {filteredMonitors.map((m) => {
                  const isSemuaBulan = m.periode_type === 'semua_bulan' || !m.bulan || !m.tahun;
                  const periodeText = isSemuaBulan
                    ? 'Semua Bulan'
                    : `${MONTH_NAMES_ID[m.bulan! - 1]} ${m.tahun}`;
                  const hasRoom =
                    m.area_label && m.area_label !== 'Semua Area / Ruangan';
                  const isRadialOpenHere = radialState?.record.id === m.id;

                  return (
                    <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.025] transition-colors">
                      {/* 1. Nama */}
                      <td className="px-4 py-3">
                        <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{m.nama}</p>
                        <span className="font-mono text-[10px] text-amber-700 dark:text-amber-300">{m.kode}</span>
                      </td>

                      {/* 2. Periode */}
                      <td className="px-3 py-3 whitespace-nowrap">
                        {isSemuaBulan ? (
                          <StatusBadge tone="info" icon={false} label="Semua Bulan" />
                        ) : (
                          <span className="font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                            {periodeText}
                          </span>
                        )}
                      </td>

                      {/* 3. Lokasi & Area/Ruangan */}
                      <td className="px-3 py-3">
                        <p className="text-[#0f172a] dark:text-[#f8fafc] font-medium">{m.lokasi}</p>
                        <p className="text-[11px] text-[#475569] dark:text-slate-400">
                          {hasRoom ? m.area_label : 'Semua Area / Ruangan'}
                        </p>
                      </td>

                      {/* 4. Mode Tampilan */}
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className="text-slate-700 dark:text-slate-200 font-medium">
                          {m.mode === 'rencana' ? 'Rencana saja (P)' : 'Lengkap (P/D/PD)'}
                        </span>
                        {m.boleh_ganti_mode && (
                          <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                            Pengunjung boleh ganti mode
                          </span>
                        )}
                      </td>

                      {/* 5. Status */}
                      <td className="px-3 py-3 text-center whitespace-nowrap">
                        <StatusBadge
                          tone={m.is_active ? 'normal' : 'kritis'}
                          dot
                          label={m.is_active ? 'Aktif' : 'Nonaktif'}
                        />
                      </td>

                      {/* 6. Dibuat */}
                      <td className="px-3 py-3 whitespace-nowrap">
                        <p className="text-slate-700 dark:text-slate-200 font-medium">
                          {m.created_by_name || 'Admin'}
                        </p>
                        <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatCreatedAtId(m.created_at)}
                        </p>
                      </td>

                      {/* 7. Aksi — HANYA 1 tombol ikon Edit bulat (Trigger Radial Menu) */}
                      <td className="px-3 py-3 text-center">
                        <button
                          type="button"
                          aria-label={`Buka menu aksi untuk ${m.nama}`}
                          aria-expanded={isRadialOpenHere}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isRadialOpenHere) {
                              setRadialState(null);
                              return;
                            }
                            const rect = e.currentTarget.getBoundingClientRect();
                            setRadialState({
                              record: m,
                              centerX: rect.left + rect.width / 2,
                              centerY: rect.top + rect.height / 2,
                            });
                          }}
                          className={`luxury-tactile w-8 h-8 rounded-full border inline-flex items-center justify-center cursor-pointer transition-colors ${
                            isRadialOpenHere
                              ? 'bg-[#f59e0b] border-[#F3DC99] text-[#0B0D12]'
                              : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-amber-700 dark:text-amber-300 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 hover:bg-slate-200 dark:hover:bg-[#1C212E]'
                          }`}
                        >
                          <FlaticonIcon
                            name={isRadialOpenHere ? 'cross-small' : 'edit'}
                            variant={isRadialOpenHere ? 'sr' : 'rr'}
                            size="sm"
                          />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Compact Radial Action Menu (Portal) */}
      <PmQrRadialActionMenu
        open={Boolean(radialState)}
        anchorRect={
          radialState
            ? { centerX: radialState.centerX, centerY: radialState.centerY }
            : null
        }
        canManage={canManage}
        onClose={() => setRadialState(null)}
        onAction={(action) => {
          if (radialState) {
            void handleRadialAction(radialState.record, action);
          }
        }}
      />

      {/* Modal Ubah (Edit) QR Monitoring dari History */}
      <PmQrMonitorFormModal
        open={Boolean(editingRecord)}
        onClose={() => {
          setEditingRecord(null);
        }}
        editingRecord={editingRecord}
        defaultYear={defaultYear}
        defaultMonth={defaultMonth}
        onSaved={(saved) => {
          showToast(`Konfigurasi QR "${saved.nama}" berhasil diperbarui.`);
        }}
      />

      {/* Modal Cetak Kartu / Stiker QR */}
      <PmQrCardPrintModal
        record={printRecord}
        onClose={() => setPrintRecord(null)}
      />
    </div>
  );
};
