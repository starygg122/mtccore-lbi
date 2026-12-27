import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { supabase } from '../../lib/supabase';
import { isSuperAdmin } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { withUploadGuard } from '../../stores/useUploadGuardStore';
import {
  useBackupSnapshots,
  useExecuteSystemRestore,
  useExportSystemSnapshot,
  useRecordBackupSnapshot,
  type BackupSnapshotRecord,
} from '../../hooks/useSystemAndNotifQueries';
import { VirtualTable, type VirtualColumn } from '../../components/ui/VirtualTable';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';

function downloadJsonFile(payload: unknown, filename: string): number {
  const jsonText = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  return blob.size;
}

function downloadWorkbookFromTables(tables: Record<string, unknown[]>, filename: string): void {
  const wb = XLSX.utils.book_new();
  for (const [tableName, rows] of Object.entries(tables)) {
    const safeSheet = tableName.slice(0, 31);
    const ws = XLSX.utils.json_to_sheet(
      Array.isArray(rows) && rows.length > 0 ? (rows as Record<string, unknown>[]) : [{ info: 'Kosong' }]
    );
    XLSX.utils.book_append_sheet(wb, ws, safeSheet);
  }
  XLSX.writeFile(wb, filename);
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const BackupRestoreModule: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const isAllowed = isSuperAdmin(currentUser?.role);

  const { data: snapshots = [], isLoading } = useBackupSnapshots(120);
  const exportMut = useExportSystemSnapshot();
  const recordSnapMut = useRecordBackupSnapshot();
  const restoreMut = useExecuteSystemRestore();

  const [backupNotes, setBackupNotes] = useState('');
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [backupErr, setBackupErr] = useState<string | null>(null);

  // Restore state
  const [restoreFileName, setRestoreFileName] = useState('');
  const [restorePayload, setRestorePayload] = useState<{
    meta?: Record<string, unknown>;
    tables: Record<string, unknown[]>;
  } | null>(null);
  const [restoreConfirmText, setRestoreConfirmText] = useState('');
  const [restoreNotes, setRestoreNotes] = useState('');
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);
  const [restoreErr, setRestoreErr] = useState<string | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);

  if (!isAllowed) {
    return (
      <div className="p-6">
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-red-500/35 p-6 text-xs text-red-700 dark:text-red-300 font-medium">
          Akses ditolak. Modul Backup &amp; Restore Terproteksi khusus untuk Super Admin.
        </div>
      </div>
    );
  }

  const handleCreateBackup = async (formatType: 'json' | 'xlsx') => {
    setBackupMsg(null);
    setBackupErr(null);
    try {
      const payload = await exportMut.mutateAsync('ALL');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const jsonBlob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const storagePath = `manual/MTCCore_Snapshot_${stamp}.json`;

      // Unggah salinan aman ke private bucket `cmms-backups`
      let uploadedPath = '';
      const { error: uploadErr } = await withUploadGuard(async () =>
        supabase.storage
          .from('cmms-backups')
          .upload(storagePath, jsonBlob, { contentType: 'application/json', upsert: false })
      );
      if (!uploadErr) {
        uploadedPath = storagePath;
      }

      if (formatType === 'json') {
        downloadJsonFile(payload, `MTCCore_Backup_${stamp}.json`);
      } else {
        downloadWorkbookFromTables(payload.tables || {}, `MTCCore_Backup_${stamp}.xlsx`);
      }

      const rec = await recordSnapMut.mutateAsync({
        notes: backupNotes.trim() || `Backup manual (${formatType.toUpperCase()})`,
        snapshotType: 'MANUAL',
        domain: 'ALL',
        storagePath: uploadedPath,
        fileSize: jsonBlob.size,
      });

      setBackupNotes('');
      setBackupMsg(
        `Snapshot ${rec.snapshot_code} berhasil dibuat${
          uploadedPath ? ' & diunggah ke bucket cmms-backups' : ''
        }.`
      );
    } catch (err: unknown) {
      setBackupErr(err instanceof Error ? err.message : 'Gagal membuat backup snapshot.');
    }
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setRestoreErr(null);
    setRestoreMsg(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { meta?: Record<string, unknown>; tables?: Record<string, unknown[]> };
      if (!parsed || typeof parsed !== 'object' || !parsed.tables || typeof parsed.tables !== 'object') {
        throw new Error('File JSON tidak memiliki struktur "tables" snapshot MTCCore.');
      }
      setRestoreFileName(file.name);
      setRestorePayload({ meta: parsed.meta, tables: parsed.tables });
      setRestoreConfirmText('');
    } catch (err: unknown) {
      setRestorePayload(null);
      setRestoreFileName('');
      setRestoreErr(err instanceof Error ? err.message : 'File JSON tidak valid.');
    } finally {
      e.target.value = '';
    }
  };

  const handleExecuteProtectedRestore = async () => {
    if (!restorePayload) return;
    if (restoreConfirmText.trim() !== 'RESTORE') {
      setRestoreErr('Konfirmasi belum sesuai. Wajib ketik tepat "RESTORE" (huruf kapital).');
      return;
    }

    setRestoreBusy(true);
    setRestoreErr(null);
    setRestoreMsg(null);
    try {
      // 1. Wajib buat auto-backup PRE_RESTORE ke Storage + tabel backup_snapshots
      const currentSnap = await exportMut.mutateAsync('ALL');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const preBlob = new Blob([JSON.stringify(currentSnap, null, 2)], { type: 'application/json' });
      const preStoragePath = `pre-restore/PRE_RESTORE_${stamp}.json`;

      const { error: upErr } = await withUploadGuard(async () =>
        supabase.storage
          .from('cmms-backups')
          .upload(preStoragePath, preBlob, { contentType: 'application/json', upsert: false })
      );
      if (upErr) {
        throw new Error(
          `Restore dibatalkan: gagal mengunggah snapshot wajib PRE_RESTORE ke bucket cmms-backups (${upErr.message}).`
        );
      }

      const preRec = await recordSnapMut.mutateAsync({
        notes: `Auto PRE_RESTORE sebelum memulihkan ${restoreFileName}`,
        snapshotType: 'PRE_RESTORE',
        domain: 'ALL',
        storagePath: preStoragePath,
        fileSize: preBlob.size,
      });

      // 2. Jalankan RPC Restore Terproteksi
      const res = await withUploadGuard(async () =>
        restoreMut.mutateAsync({
          confirmation: restoreConfirmText.trim(),
          snapshotPayload: restorePayload,
          preRestoreSnapshotId: preRec.id,
          notes: restoreNotes.trim() || restoreFileName,
        })
      );

      setRestoreMsg(
        `Restore selesai: ${res.total_rows} baris dipulihkan. Auto-backup PRE_RESTORE tersimpan dengan kode ${res.pre_restore_snapshot_code}.`
      );
      setRestoreConfirmText('');
      setRestorePayload(null);
      setRestoreFileName('');
      setRestoreNotes('');
    } catch (err: unknown) {
      setRestoreErr(err instanceof Error ? err.message : 'Gagal menjalankan Restore.');
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleDownloadStoredSnapshot = async (snap: BackupSnapshotRecord) => {
    if (!snap.storage_path) return;
    const { data, error } = await supabase.storage
      .from(snap.storage_bucket || 'cmms-backups')
      .createSignedUrl(snap.storage_path, 120);
    if (error || !data?.signedUrl) {
      alert('Gagal membuat tautan unduh snapshot: ' + (error?.message || 'File tidak ditemukan'));
      return;
    }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  };

  const columns: VirtualColumn<BackupSnapshotRecord>[] = [
    {
      key: 'code',
      header: 'Kode Snapshot',
      width: '190px',
      sortValue: (r) => r.snapshot_code || '',
      filterValue: (r) => r.snapshot_code || '',
      render: (r) => <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">{r.snapshot_code}</span>,
    },
    {
      key: 'type',
      header: 'Tipe',
      width: '130px',
      sortValue: (r) => r.snapshot_type || '',
      filterValue: (r) => r.snapshot_type || '',
      render: (r) => (
        <StatusBadge
          tone={
            r.snapshot_type === 'PRE_RESTORE'
              ? 'waspada'
              : r.snapshot_type === 'MANUAL'
              ? 'normal'
              : 'gold'
          }
          label={r.snapshot_type}
        />
      ),
    },
    {
      key: 'domain',
      header: 'Domain & Ukuran',
      width: '150px',
      sortValue: (r) => Number(r.file_size_bytes ?? 0),
      filterValue: (r) => `${r.domain} ${formatBytes(r.file_size_bytes)}`,
      render: (r) => (
        <span className="font-mono text-slate-700 dark:text-slate-300">
          {r.domain} · {formatBytes(r.file_size_bytes)}
        </span>
      ),
    },
    {
      key: 'notes',
      header: 'Catatan',
      sortValue: (r) => r.notes || '',
      filterValue: (r) => `${r.notes || ''} ${r.created_by_name || ''}`,
      render: (r) => (
        <div>
          <p className="text-[#0f172a] dark:text-[#f8fafc] line-clamp-1">{r.notes || '-'}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">Oleh {r.created_by_name || 'Super Admin'}</p>
        </div>
      ),
    },
    {
      key: 'time',
      header: 'Waktu',
      width: '150px',
      sortValue: (r) => r.created_at || '',
      filterValue: (r) =>
        `${r.created_at} ${new Date(r.created_at).toLocaleString('id-ID', {
          day: '2-digit',
          month: 'short',
          year: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })}`,
      render: (r) => (
        <span className="text-[11px] font-mono text-[#475569] dark:text-slate-400">
          {new Date(r.created_at).toLocaleString('id-ID', {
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
      key: 'dl',
      header: 'Storage',
      width: '110px',
      align: 'right',
      render: (r) =>
        r.storage_path ? (
          <button
            type="button"
            onClick={() => void handleDownloadStoredSnapshot(r)}
            className="luxury-tactile px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[11px] text-amber-800 dark:text-amber-300 cursor-pointer"
          >
            Unduh JSON
          </button>
        ) : (
          <span className="text-[11px] text-slate-500 dark:text-slate-400">Lokal</span>
        ),
    },
  ];

  const restoreTableSummary = restorePayload
    ? Object.entries(restorePayload.tables).map(([name, rows]) => ({
        name,
        count: Array.isArray(rows) ? rows.length : 0,
      }))
    : [];

  return (
    <div className="w-full px-4 sm:px-5 py-4 pb-10 space-y-4">
      <div className="rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 px-4 py-3">
        <h1 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
          Backup &amp; Restore
        </h1>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Panel 1: Backup Snapshot */}
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-700 dark:text-amber-300 flex items-center justify-center">
              <FlaticonIcon name="disk" variant="sr" size="md" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">Buat Backup Snapshot Penuh</h2>
              <p className="text-xs text-[#475569] dark:text-slate-400">Unduh lokal (JSON / Excel multi-sheet) &amp; simpan ke Storage.</p>
            </div>
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1.5">
              Catatan Snapshot (Opsional)
            </label>
            <input
              type="text"
              value={backupNotes}
              onChange={(e) => setBackupNotes(e.target.value)}
              placeholder="Misal: Backup sebelum penutupan bulan"
              className="luxury-input w-full px-3.5 py-2.5 rounded-xl text-xs"
            />
          </div>

          {backupMsg && <div className="p-3 rounded-xl mieruka-pill-normal text-xs">{backupMsg}</div>}
          {backupErr && <div className="p-3 rounded-xl mieruka-pill-kritis text-xs">{backupErr}</div>}

          <div className="flex flex-wrap items-center gap-2.5">
            <TactileButton
              variant="gold"
              icon="disk"
              disabled={exportMut.isPending || recordSnapMut.isPending}
              onClick={() => void handleCreateBackup('json')}
              className="px-4 py-2 text-xs"
            >
              {exportMut.isPending ? 'Mengekspor' : 'Backup Snapshot JSON'}
            </TactileButton>
            <TactileButton
              variant="secondary"
              icon="file-excel"
              disabled={exportMut.isPending || recordSnapMut.isPending}
              onClick={() => void handleCreateBackup('xlsx')}
              className="px-4 py-2 text-xs"
            >
              Ekspor Snapshot Excel (.xlsx)
            </TactileButton>
          </div>
        </div>

        {/* Panel 2: Restore Terproteksi */}
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-500/30 p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl mieruka-pill-waspada flex items-center justify-center">
              <FlaticonIcon name="triangle-warning" variant="sr" size="md" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">Restore Data Terproteksi</h2>
              <p className="text-xs text-[#475569] dark:text-slate-400">
                Wajib membuat auto-backup `PRE_RESTORE` dan mengetik kata kunci `RESTORE`.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block">
              1. Pilih File Snapshot Backup (`.json`)
            </label>
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleSelectRestoreFile(e)}
              className="block w-full text-xs text-[#475569] dark:text-slate-400 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border file:border-slate-300 dark:file:border-white/[0.10] file:bg-slate-100 dark:file:bg-[#141821] file:text-amber-800 dark:file:text-[#F3DC99] file:text-xs file:font-medium file:cursor-pointer"
            />
          </div>

          {restorePayload && (
            <div className="rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">{restoreFileName}</span>
                <span className="text-[11px] text-amber-700 dark:text-amber-300 tabular-nums">
                  {restoreTableSummary.length} tabel terbaca
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {restoreTableSummary.map((t) => (
                  <span
                    key={t.name}
                    className="px-2 py-0.5 rounded bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 font-mono text-[10px] text-slate-700 dark:text-slate-300"
                  >
                    {t.name}: {t.count}
                  </span>
                ))}
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-700/60">
                <input
                  type="text"
                  value={restoreNotes}
                  onChange={(e) => setRestoreNotes(e.target.value)}
                  placeholder="Alasan pemulihan data (tercatat di Audit Log)"
                  className="luxury-input w-full px-3 py-2 rounded-lg text-xs"
                />
                <div>
                  <label className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 block mb-1">
                    2. Ketik <span className="font-mono">RESTORE</span> untuk mengonfirmasi:
                  </label>
                  <input
                    type="text"
                    value={restoreConfirmText}
                    onChange={(e) => setRestoreConfirmText(e.target.value)}
                    placeholder="Ketik RESTORE"
                    className="luxury-input w-full px-3 py-2 rounded-lg text-xs font-mono"
                  />
                </div>
                <TactileButton
                  variant="danger"
                  icon="refresh"
                  disabled={restoreConfirmText.trim() !== 'RESTORE' || restoreBusy}
                  onClick={() => void handleExecuteProtectedRestore()}
                  className="w-full py-2.5 text-xs font-semibold"
                >
                  {restoreBusy
                    ? 'Membuat PRE_RESTORE & Memulihkan Data'
                    : 'Buat PRE_RESTORE & Jalankan Restore'}
                </TactileButton>
              </div>
            </div>
          )}

          {restoreMsg && <div className="p-3 rounded-xl mieruka-pill-normal text-xs">{restoreMsg}</div>}
          {restoreErr && <div className="p-3 rounded-xl mieruka-pill-kritis text-xs">{restoreErr}</div>}
        </div>
      </div>

      {/* Riwayat Snapshot */}
      <div className="space-y-2">
        <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
          Riwayat Snapshot &amp; PRE_RESTORE ({snapshots.length})
        </p>
        <VirtualTable
          data={snapshots}
          columns={columns}
          getRowKey={(r) => r.id}
          isLoading={isLoading}
          maxHeightClass="max-h-96"
          emptyTitle="Belum ada riwayat snapshot"
          emptyDescription="Belum ada snapshot backup"
          emptyIcon="disk"
        />
      </div>
    </div>
  );
};
