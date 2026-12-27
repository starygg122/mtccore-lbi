import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { isAdminOrSuper, isSuperAdmin } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import {
  useAuditLogs,
  useArchiveOldAuditLogs,
  type AuditLogRecord,
} from '../../hooks/useSystemAndNotifQueries';
import { VirtualTable, type VirtualColumn } from '../../components/ui/VirtualTable';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';

function buildFieldDiff(
  oldData: Record<string, unknown> | null,
  newData: Record<string, unknown> | null
): Array<{ field: string; before: string; after: string; kind: 'added' | 'changed' | 'removed' | 'same' }> {
  const keys = new Set<string>([
    ...Object.keys(oldData || {}),
    ...Object.keys(newData || {}),
  ]);
  const rows: Array<{
    field: string;
    before: string;
    after: string;
    kind: 'added' | 'changed' | 'removed' | 'same';
  }> = [];

  for (const k of Array.from(keys).sort()) {
    const hasOld = oldData !== null && k in oldData;
    const hasNew = newData !== null && k in newData;
    const bStr = hasOld ? JSON.stringify(oldData?.[k]) : '—';
    const aStr = hasNew ? JSON.stringify(newData?.[k]) : '—';
    let kind: 'added' | 'changed' | 'removed' | 'same' = 'same';
    if (!hasOld && hasNew) kind = 'added';
    else if (hasOld && !hasNew) kind = 'removed';
    else if (bStr !== aStr) kind = 'changed';
    rows.push({ field: k, before: bStr, after: aStr, kind });
  }
  return rows;
}

export const AuditLogModule: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const canView = isAdminOrSuper(currentUser?.role);
  const canArchive = isSuperAdmin(currentUser?.role);

  const [showArchive, setShowArchive] = useState(false);
  const [actionFilter, setActionFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [archiveDays, setArchiveDays] = useState<number>(365);
  const [archiveNotice, setArchiveNotice] = useState<string | null>(null);
  const [selectedLog, setSelectedLog] = useState<AuditLogRecord | null>(null);

  const { data: logs = [], isLoading, refetch, isFetching } = useAuditLogs({
    archived: showArchive,
    limit: 1000,
  });
  const archiveMut = useArchiveOldAuditLogs();

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((r) => {
      if (actionFilter !== 'ALL' && r.aksi.toUpperCase() !== actionFilter) return false;
      if (q) {
        const hay = `${r.username} ${r.aksi} ${r.modul} ${r.table_name || ''} ${r.record_id || ''} ${r.detail}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, actionFilter, search]);

  const diffRows = useMemo(
    () => (selectedLog ? buildFieldDiff(selectedLog.old_data, selectedLog.new_data) : []),
    [selectedLog]
  );

  if (!canView) {
    return (
      <div className="p-6">
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-red-500/35 p-6 text-xs text-red-700 dark:text-red-300 font-medium">
          Akses ditolak. Audit Log hanya dapat diakses oleh Admin dan Super Admin.
        </div>
      </div>
    );
  }

  const handleRunArchive = async () => {
    if (!canArchive) return;
    if (
      !window.confirm(
        `Pindahkan seluruh Audit Log yang lebih lama dari ${archiveDays} hari ke tabel arsip audit_logs_archive?`
      )
    ) {
      return;
    }
    setArchiveNotice(null);
    try {
      const res = await archiveMut.mutateAsync(archiveDays);
      setArchiveNotice(
        `Arsip selesai: ${res.archived_count} baris lebih lama dari ${res.days} hari dipindahkan ke audit_logs_archive.`
      );
    } catch (err: unknown) {
      setArchiveNotice(err instanceof Error ? err.message : 'Gagal menjalankan pengarsipan.');
    }
  };

  const handleExportExcel = () => {
    const rows = filtered.map((r) => ({
      Waktu: new Date(r.occurred_at).toLocaleString('id-ID'),
      Username: r.username,
      Aksi: r.aksi,
      Modul: r.modul,
      Tabel: r.table_name || '',
      Record_ID: r.record_id || '',
      Detail: r.detail,
    }));
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, showArchive ? 'Audit_Archive' : 'Audit_Log');
    XLSX.writeFile(
      wb,
      `MTCCore_AuditLog_${showArchive ? 'Archive' : 'Aktif'}_${new Date().toISOString().slice(0, 10)}.xlsx`
    );
  };

  const columns: VirtualColumn<AuditLogRecord>[] = [
    {
      key: 'time',
      header: 'Waktu',
      width: '155px',
      sortValue: (r) => r.occurred_at || '',
      filterValue: (r) =>
        `${r.occurred_at} ${new Date(r.occurred_at).toLocaleString('id-ID', {
          day: '2-digit',
          month: 'short',
          year: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })}`,
      render: (r) => (
        <span className="text-[11px] font-mono text-[#475569] dark:text-slate-400 whitespace-nowrap">
          {new Date(r.occurred_at).toLocaleString('id-ID', {
            day: '2-digit',
            month: 'short',
            year: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          })}
        </span>
      ),
    },
    {
      key: 'user',
      header: 'Pengguna',
      width: '130px',
      sortValue: (r) => r.username || '',
      filterValue: (r) => r.username || '',
      render: (r) => <span className="font-mono text-amber-700 dark:text-amber-300 font-medium">@{r.username}</span>,
    },
    {
      key: 'aksi',
      header: 'Aksi',
      width: '105px',
      sortable: true,
      filterable: true,
      sortValue: (r) => r.aksi.toUpperCase(),
      filterValue: (r) => r.aksi.toUpperCase(),
      render: (r) => {
        const a = r.aksi.toUpperCase();
        const tone =
          a === 'DELETE' || a === 'RESTORE'
            ? 'kritis'
            : a === 'UPDATE' || a === 'ARCHIVE' || a === 'REPAIR'
            ? 'waspada'
            : 'normal';
        return <StatusBadge tone={tone} label={a} />;
      },
    },
    {
      key: 'modul',
      header: 'Modul / Tabel',
      width: '165px',
      sortValue: (r) => r.modul || '',
      filterValue: (r) => `${r.modul} ${r.record_id || ''}`,
      render: (r) => (
        <div className="min-w-0">
          <p className="font-medium text-[#0f172a] dark:text-[#f8fafc] truncate">{r.modul}</p>
          {r.record_id && (
            <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">{r.record_id}</p>
          )}
        </div>
      ),
    },
    {
      key: 'detail',
      header: 'Ringkasan Perubahan',
      sortValue: (r) => r.detail || '',
      filterValue: (r) => r.detail || '',
      render: (r) => <span className="text-slate-700 dark:text-slate-300 line-clamp-1">{r.detail || '-'}</span>,
    },
    {
      key: 'diff',
      header: 'Diff',
      width: '90px',
      align: 'right',
      render: (r) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setSelectedLog(r);
          }}
          className="luxury-tactile px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[11px] text-amber-800 dark:text-amber-300 cursor-pointer"
        >
          Detail
        </button>
      ),
    },
  ];

  return (
    <div className="w-full px-4 sm:px-5 py-4 pb-10 space-y-4">
      <div className="rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <h1 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
          Audit Log &amp; Arsip
        </h1>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canArchive && !showArchive && (
            <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 rounded-xl px-2.5 py-1">
              <span className="text-[11px] text-[#475569] dark:text-slate-400">Arsip &gt;</span>
              <input
                type="number"
                min={1}
                max={3650}
                value={archiveDays}
                onChange={(e) => setArchiveDays(Math.max(1, Number(e.target.value) || 365))}
                className="w-14 bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 rounded-lg px-2 py-1 text-xs font-mono text-[#0f172a] dark:text-[#f8fafc] text-center"
              />
              <span className="text-[11px] text-[#475569] dark:text-slate-400">hari</span>
              <TactileButton
                variant="obsidian"
                icon="time-past"
                disabled={archiveMut.isPending}
                onClick={() => void handleRunArchive()}
                className="px-2.5 py-1 text-[11px]"
              >
                {archiveMut.isPending ? 'Proses' : 'Arsipkan'}
              </TactileButton>
            </div>
          )}
          <TactileButton
            variant="secondary"
            icon="file-excel"
            onClick={handleExportExcel}
            className="px-3 py-2 text-xs"
          >
            Ekspor Excel
          </TactileButton>
          <TactileButton
            variant="secondary"
            icon="refresh"
            disabled={isFetching}
            onClick={() => void refetch()}
            className="px-3 py-2 text-xs"
          >
            Segarkan
          </TactileButton>
        </div>
      </div>

      {archiveNotice && (
        <div className="px-4 py-2.5 rounded-xl mieruka-pill-normal text-xs font-medium">
          {archiveNotice}
        </div>
      )}

      {/* Filter & Toggle Aktif vs Arsip */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowArchive(false)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
              !showArchive
                ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
            }`}
          >
            Audit Aktif
          </button>
          <button
            type="button"
            onClick={() => setShowArchive(true)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
              showArchive
                ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
            }`}
          >
            Arsip (&gt; 365 Hari)
          </button>

          <span className="h-4 w-px bg-slate-100/80 dark:bg-white/[0.05] mx-1 hidden sm:inline-block" />

          {(['ALL', 'INSERT', 'UPDATE', 'DELETE', 'BACKUP', 'RESTORE', 'ARCHIVE'] as const).map((act) => (
            <button
              key={act}
              type="button"
              onClick={() => setActionFilter(act)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer ${
                actionFilter === act
                  ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-[#0f172a] dark:text-[#f8fafc]'
                  : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
              }`}
            >
              {act}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <FlaticonIcon
            name="search"
            size="sm"
            className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5 pointer-events-none"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari username, tabel, record ID"
            className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
          />
        </div>
      </div>

      <VirtualTable
        data={filtered}
        columns={columns}
        getRowKey={(r) => r.id}
        isLoading={isLoading}
        maxHeightClass="max-h-[580px]"
        onRowClick={(r) => setSelectedLog(r)}
        emptyTitle={showArchive ? 'Belum ada data arsip' : 'Belum ada Audit Log'}
        emptyDescription="Belum ada aktivitas tercatat"
        emptyIcon="time-past"
      />

      {/* Modal Diff old_data vs new_data */}
      <DraggableModal
        open={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
        title={`Detail Audit · ${selectedLog?.aksi || ''}`}
        icon="time-past"
        size="lg"
        footer={
          <TactileButton variant="secondary" onClick={() => setSelectedLog(null)} className="px-4 py-2 text-xs">
            Tutup
          </TactileButton>
        }
      >
        {selectedLog && (
          <div className="space-y-4 text-xs">
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2">
              <div className="flex justify-between gap-2">
                <span className="text-[#475569] dark:text-slate-400">Tabel / Modul</span>
                <span className="font-mono text-[#0f172a] dark:text-[#f8fafc]">{selectedLog.table_name || selectedLog.modul}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#475569] dark:text-slate-400">Record ID</span>
                <span className="font-mono text-amber-700 dark:text-amber-300">{selectedLog.record_id || '-'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#475569] dark:text-slate-400">Ringkasan</span>
                <span className="text-slate-700 dark:text-slate-200 text-right">{selectedLog.detail || '-'}</span>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                Perbandingan Field (`old_data` vs `new_data`)
              </p>
              {diffRows.length === 0 ? (
                <p className="text-slate-500 dark:text-slate-400">Tidak ada payload JSON pada entri audit ini.</p>
              ) : (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-hidden bg-white dark:bg-[#152033]">
                  <table className="w-full text-left text-[11px] font-mono">
                    <thead className="bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400">
                      <tr>
                        <th className="py-2 px-3">Field</th>
                        <th className="py-2 px-3">Sebelum</th>
                        <th className="py-2 px-3">Sesudah</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                      {diffRows
                        .filter((d) => d.kind !== 'same')
                        .concat(diffRows.filter((d) => d.kind === 'same'))
                        .map((d) => (
                          <tr
                            key={d.field}
                            className={
                              d.kind === 'changed'
                                ? 'bg-amber-500/8'
                                : d.kind === 'added'
                                ? 'bg-emerald-500/8'
                                : d.kind === 'removed'
                                ? 'bg-red-500/8'
                                : ''
                            }
                          >
                            <td className="py-2 px-3 font-semibold text-[#0f172a] dark:text-[#f8fafc] whitespace-nowrap">
                              {d.field}
                            </td>
                            <td className="py-2 px-3 text-red-700 dark:text-red-300 break-all">{d.before}</td>
                            <td className="py-2 px-3 text-emerald-700 dark:text-emerald-300 break-all">{d.after}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </DraggableModal>
    </div>
  );
};
