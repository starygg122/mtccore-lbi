import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  fetchMonitoringLogDetails,
  MonitoringLogDetailEnhanced,
  MonitoringLogEnhanced,
  MonitoringMode,
  useCreateWoFromMonitoringAlarm,
  useDeleteMonitoringLog,
  useMonitoringLogsEnhanced,
} from '../../hooks/useMonitoringQueries';
import { canDeleteMonitoringLogs, isAdminOrSuper, isOperationalRole } from '../../lib/rbac';
import { useModulePermission } from '../../hooks/useGranularRbac';
import { useTabStore } from '../../stores/useTabStore';
import { shiftNumberToCode, useShiftSessionStore } from '../../store/useShiftSessionStore';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SkeletonTableRows } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { TableDensityToggle } from '../../components/ui/TableDensityToggle';
import {
  getDensityCellClasses,
  getDensityHeaderClasses,
  useEffectiveTableDensity,
} from '../../stores/useTableDensityStore';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { DateNavigator } from '../../components/ui/DateNavigator';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { PrintHeader, triggerAutoLightPrint } from '../../components/ui/PrintHeader';
import {
  copyWhatsAppSummary,
  formatMonitoringBatchWhatsApp,
} from '../../utils/whatsappFormatter';
import { PmSortableTh } from '../../components/maintenance/PmSortableHeader';
import {
  applySortDirection,
  naturalCompare,
  toggleSortState,
  type SortDirection,
  type TableSortState,
} from '../../utils/pmNaturalSort';
import { supabase } from '../../lib/supabase';
import {
  MonitoringAddDetailModal,
  MonitoringEditDetailModal,
  type MonitoringEditTarget,
} from '../dashboard/MonitoringEditDetailModal';
import { MonitoringShareModal } from './MonitoringShareModal';
import {
  computeCombinedMonitoringTimestamps,
  formatMonitoringTimeRangeWib,
  type MonitoringAbnormalStatus,
  type MonitoringReportPayload,
} from '../../utils/monitoringReportGenerator';

interface RiwayatSuhuPanelProps {
  onRequestRevision?: (log: MonitoringLogEnhanced) => void;
}

export const RiwayatSuhuPanel: React.FC<RiwayatSuhuPanelProps> = ({ onRequestRevision }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const pendingDeepLink = useTabStore((s) => s.pendingDeepLink);
  const setPendingDeepLink = useTabStore((s) => s.setPendingDeepLink);
  const activeShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const histPerm = useModulePermission('suhu_input', 'history');
  const canDelete = canDeleteMonitoringLogs(currentUser?.role) && histPerm.delete;
  const canEditHistory = isAdminOrSuper(currentUser?.role) && histPerm.edit;
  const canAddHistory = isAdminOrSuper(currentUser?.role) && histPerm.create;
  const canCreateWo = isOperationalRole(currentUser?.role) && histPerm.create;
  const { density, isCompact } = useEffectiveTableDensity();
  const cellPad = getDensityCellClasses(density);
  const headerPad = getDensityHeaderClasses(density);

  const [filterDate, setFilterDate] = useState('');
  const [filterShift, setFilterShift] = useState<number | 'all'>('all');
  const [filterMode, setFilterMode] = useState<MonitoringMode | 'all'>('Normal');
  const [filterStatus, setFilterStatus] = useState<'all' | 'Bahaya' | 'Waspada' | 'Normal'>('all');
  const [search, setSearch] = useState('');
  const [sortState, setSortState] = useState<
    TableSortState<'date' | 'shift' | 'source' | 'status' | 'by'> | null
  >(null);

  const handleSort = (
    key: 'date' | 'shift' | 'source' | 'status' | 'by',
    dir?: SortDirection
  ) => {
    setSortState((prev) => toggleSortState(prev, key, dir));
  };

  const { data: logs = [], isLoading: loading } = useMonitoringLogsEnhanced({
    filterDate,
    filterShift,
    filterMode,
  });

  const deleteLogMutation = useDeleteMonitoringLog();
  const createWoAlarm = useCreateWoFromMonitoringAlarm();

  const [selectedBatch, setSelectedBatch] = useState<{
    log: MonitoringLogEnhanced;
    items: MonitoringLogDetailEnhanced[];
  } | null>(null);
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [zoomPhoto, setZoomPhoto] = useState<{ url: string; label: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [creatingWoDetailId, setCreatingWoDetailId] = useState<string | null>(null);
  const [woFeedback, setWoFeedback] = useState<string | null>(null);
  const [editTarget, setEditTarget] = useState<MonitoringEditTarget | null>(null);
  const [addCategory, setAddCategory] = useState<'suhu' | 'energi' | null>(null);
  const [sharePayload, setSharePayload] = useState<MonitoringReportPayload | null>(null);

  const enrichedLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = logs
      .map((log) => {
        const details = log.monitoring_log_details || [];
        let bahaya = 0;
        let waspada = 0;
        let off = 0;
        let foto = 0;
        details.forEach((d) => {
          if (d.status_isian === 'Bahaya' || d.is_out_of_range) bahaya += 1;
          else if (d.status_isian === 'Waspada') waspada += 1;
          else if (d.status_isian === 'OFF') off += 1;
          if (d.photo_url) foto += 1;
        });
        return { log, total: details.length, bahaya, waspada, off, foto };
      })
      .filter(({ log, bahaya, waspada }) => {
        if (filterStatus === 'Bahaya' && bahaya <= 0) return false;
        if (filterStatus === 'Waspada' && waspada <= 0) return false;
        if (filterStatus === 'Normal' && (bahaya > 0 || waspada > 0)) return false;
        if (!q) return true;
        return (
          (log.log_date || '').toLowerCase().includes(q) ||
          (log.batch_code || '').toLowerCase().includes(q) ||
          (log.submitted_by || '').toLowerCase().includes(q) ||
          (log.source_type || '').toLowerCase().includes(q)
        );
      });

    if (!sortState) return list;

    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortState.key === 'date') {
        cmp = naturalCompare(
          `${a.log.log_date || ''} ${a.log.batch_code || a.log.id}`,
          `${b.log.log_date || ''} ${b.log.batch_code || b.log.id}`
        );
      } else if (sortState.key === 'shift') {
        cmp = naturalCompare(Number(a.log.shift || 0), Number(b.log.shift || 0));
      } else if (sortState.key === 'source') {
        cmp = naturalCompare(
          a.log.source_type || 'Input Monitoring Web',
          b.log.source_type || 'Input Monitoring Web'
        );
      } else if (sortState.key === 'status') {
        const scoreA = a.bahaya * 10000 + a.waspada * 100 + a.total;
        const scoreB = b.bahaya * 10000 + b.waspada * 100 + b.total;
        cmp = naturalCompare(scoreA, scoreB);
      } else if (sortState.key === 'by') {
        cmp = naturalCompare(a.log.submitted_by || '', b.log.submitted_by || '');
      }
      return applySortDirection(cmp, sortState.dir);
    });
  }, [logs, filterStatus, search, sortState]);

  const handleViewDetails = useCallback(async (log: MonitoringLogEnhanced) => {
    setLoadingDetailId(log.id);
    setWoFeedback(null);
    try {
      const details = await fetchMonitoringLogDetails(log.id);
      setSelectedBatch({ log, items: details });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat detail.';
      alert('Gagal memuat detail monitoring: ' + msg);
    } finally {
      setLoadingDetailId(null);
    }
  }, []);

  // Deep-link router: /?open=monitoring&id=...
  useEffect(() => {
    if (!pendingDeepLink || pendingDeepLink.open !== 'monitoring') return;
    if (loading) return;
    const targetId = pendingDeepLink.id.trim();
    if (!targetId) {
      setPendingDeepLink(null);
      return;
    }

    const foundLocal = logs.find(
      (l) =>
        l.id === targetId ||
        (l.batch_code && l.batch_code.toLowerCase() === targetId.toLowerCase())
    );
    setPendingDeepLink(null);

    if (foundLocal) {
      void handleViewDetails(foundLocal);
      return;
    }

    // Fallback fetch by ID jika batch berada di luar slice filter aktif
    void (async () => {
      try {
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          targetId
        );
        const query = supabase.from('monitoring_logs').select('*');
        const { data } = isUuid
          ? await query.eq('id', targetId).maybeSingle()
          : await query.eq('batch_code', targetId).maybeSingle();
        if (data) {
          void handleViewDetails(data as MonitoringLogEnhanced);
        } else {
          setSearch(targetId);
        }
      } catch {
        setSearch(targetId);
      }
    })();
  }, [pendingDeepLink, loading, logs, setPendingDeepLink, handleViewDetails]);

  const handleDeleteLog = async (id: string) => {
    if (!canDelete) return;
    if (!window.confirm('Hapus seluruh riwayat batch monitoring ini?')) return;
    try {
      await deleteLogMutation.mutateAsync(id);
      if (selectedBatch?.log.id === id) setSelectedBatch(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menghapus riwayat.';
      alert('Gagal menghapus riwayat: ' + msg);
    }
  };

  const handleTriggerAlarmWo = async (detailId: string) => {
    setCreatingWoDetailId(detailId);
    setWoFeedback(null);
    try {
      const res = await createWoAlarm.mutateAsync(detailId);
      setWoFeedback(res.message);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal membuat WO alarm.';
      alert('Gagal membuat WO alarm: ' + msg);
    } finally {
      setCreatingWoDetailId(null);
    }
  };

  const handleExportExcel = async () => {
    if (enrichedLogs.length === 0) return alert('Tidak ada data riwayat untuk diexport.');
    setExporting(true);
    try {
      const logIds = enrichedLogs.map((x) => x.log.id);
      const [{ data: allDetails, error }, XLSX] = await Promise.all([
        supabase
          .from('monitoring_log_details')
          .select(
            'value, value_text, is_off, is_out_of_range, status_isian, catatan, photo_url, monitoring_logs(log_date, shift, mode, batch_code, submitted_by, source_type), monitoring_items(code, name, group_name, unit, min_val, max_val)'
          )
          .in('log_id', logIds),
        import('xlsx'),
      ]);
      if (error) throw error;

      const pick = <T,>(v: T | T[] | null | undefined): T | null =>
        !v ? null : Array.isArray(v) ? (v[0] ?? null) : v;

      const rows = (allDetails || []).map((raw) => {
        const logInfo = pick(
          raw.monitoring_logs as
            | {
                log_date: string;
                shift: number;
                mode: string;
                batch_code: string;
                submitted_by: string;
                source_type?: string;
              }
            | {
                log_date: string;
                shift: number;
                mode: string;
                batch_code: string;
                submitted_by: string;
                source_type?: string;
              }[]
            | null
        );
        const itemInfo = pick(
          raw.monitoring_items as
            | { code: string; name: string; group_name: string; unit: string; min_val: number | null; max_val: number | null }
            | { code: string; name: string; group_name: string; unit: string; min_val: number | null; max_val: number | null }[]
            | null
        );
        const sourceLabel =
          logInfo?.source_type === 'Data Grup WA' || logInfo?.batch_code?.startsWith('BWA')
            ? 'Data Grup WA'
            : 'Input Monitoring Web';
        return {
          Tanggal: logInfo?.log_date,
          Shift: `Shift ${logInfo?.shift}`,
          Mode: logInfo?.mode || 'Normal',
          'Sumber Input': sourceLabel,
          Batch: logInfo?.batch_code || '-',
          Petugas: logInfo?.submitted_by,
          Kode: itemInfo?.code,
          Grup: itemInfo?.group_name,
          'Titik / Mesin': itemInfo?.name,
          Nilai: raw.is_off ? 'OFF' : raw.value_text ?? raw.value,
          Satuan: itemInfo?.unit || '',
          'Batas Min': itemInfo?.min_val ?? '-',
          'Batas Max': itemInfo?.max_val ?? '-',
          Status: raw.status_isian || (raw.is_off ? 'OFF' : raw.is_out_of_range ? 'Bahaya' : 'Normal'),
          Catatan: raw.catatan || '',
          'Link Foto': raw.photo_url || '-',
        };
      });

      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Riwayat Suhu Energi');
      XLSX.writeFile(wb, `Rekap_Monitoring_MTC_${filterDate || 'Semua'}.xlsx`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error tidak diketahui';
      alert('Gagal export Excel: ' + msg);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="w-full space-y-5 pb-12">
      <PrintHeader
        title="Riwayat Monitoring Suhu & Energi"
        formNo="FR.MTC.MON"
        filterInfo={`Tanggal: ${filterDate || 'Semua'} · Shift: ${filterShift === 'all' ? 'Semua' : `Shift ${filterShift}`} · Status: ${filterStatus} · ${enrichedLogs.length} Batch`}
      />
      <div className="print:hidden flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#0f172a] dark:text-[#f8fafc]">Riwayat Monitoring Suhu &amp; Energi</h2>
          <p className="text-xs text-[#475569] dark:text-slate-400">
            Rekap historis 3 shift, status Mieruka, galeri foto watermark WIB, revisi &amp; pemicu WO alarm
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <TableDensityToggle />
          <TactileButton
            variant="secondary"
            onClick={() => triggerAutoLightPrint()}
            icon="print"
            iconSize="sm"
            className="px-3.5 py-2 text-xs"
          >
            Cetak / PDF
          </TactileButton>
          <TactileButton
            variant="emerald"
            onClick={handleExportExcel}
            disabled={exporting}
            icon="file-excel"
            iconSize="md"
            className="px-4 py-2 text-xs"
          >
            {exporting ? 'Menyiapkan...' : 'Export Excel (.xlsx)'}
          </TactileButton>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="print:hidden bg-white dark:bg-[#152033] p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700/60 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
        <div>
          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Cari Batch / Petugas</label>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Batch, petugas, sumber..."
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          />
        </div>
        <div>
          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Tanggal</label>
          <DateNavigator
            value={filterDate}
            onChange={setFilterDate}
            allowEmpty
            ariaLabel="Filter tanggal riwayat suhu"
            className="w-full"
          />
        </div>

        <div>
          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Shift</label>
          <SearchableSelect
            value={filterShift}
            onChange={(val) => setFilterShift(val === 'all' ? 'all' : Number(val))}
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
          >
            <option value="all">Semua Shift</option>
            <option value={1}>Shift 1 (07:00–15:00)</option>
            <option value={2}>Shift 2 (15:00–23:00)</option>
            <option value={3}>Shift 3 (23:00–07:00)</option>
          </SearchableSelect>
        </div>

        <div>
          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Status Batch</label>
          <SearchableSelect
            value={filterStatus}
            onChange={(val) =>
              setFilterStatus(val as 'all' | 'Bahaya' | 'Waspada' | 'Normal')
            }
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
          >
            <option value="all">Semua Status</option>
            <option value="Bahaya">Ada Bahaya (Out-of-Range)</option>
            <option value="Waspada">Ada Waspada</option>
            <option value="Normal">Semua Normal</option>
          </SearchableSelect>
        </div>

        <div>
          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">Mode Input</label>
          <SearchableSelect
            value={filterMode}
            onChange={(val) => setFilterMode(val as MonitoringMode | 'all')}
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
          >
            <option value="Normal">Produksi (Normal)</option>
            <option value="Test">Mode Latihan (Test)</option>
            <option value="all">Semua Mode</option>
          </SearchableSelect>
        </div>

        <div className="flex gap-2">
          <TactileButton
            variant="secondary"
            onClick={() => {
              setSearch('');
              setFilterDate('');
              setFilterShift('all');
              setFilterStatus('all');
              setFilterMode('Normal');
              setSortState(null);
            }}
            className="w-full py-2 text-xs"
          >
            Reset Filter
          </TactileButton>
        </div>
      </div>

      {/* Tabel Batch */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-x-auto shadow-[var(--shadow-luxury-card)]">
        <table className="w-full text-left border-collapse text-xs tabular-nums">
          <thead>
            <tr className="bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400">
              <PmSortableTh
                label="Tanggal & Batch"
                sortKey="date"
                activeSort={sortState}
                onSort={handleSort}
                className={headerPad}
              />
              <PmSortableTh
                label="Shift"
                sortKey="shift"
                activeSort={sortState}
                onSort={handleSort}
                className={headerPad}
              />
              <PmSortableTh
                label="Sumber Input"
                sortKey="source"
                activeSort={sortState}
                onSort={handleSort}
                className={headerPad}
              />
              <PmSortableTh
                label="Ringkasan Status"
                sortKey="status"
                activeSort={sortState}
                onSort={handleSort}
                className={headerPad}
              />
              <PmSortableTh
                label="Diinput Oleh"
                sortKey="by"
                activeSort={sortState}
                onSort={handleSort}
                className={headerPad}
              />
              <th className={`${headerPad} text-right font-semibold`}>Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
            {loading ? (
              <SkeletonTableRows rows={5} columns={6} compact={isCompact} />
            ) : enrichedLogs.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-4">
                  <EmptyState
                    compact
                    icon="thermometer-half"
                    title="Belum ada riwayat monitoring sesuai filter"
                    description="Sesuaikan tanggal, shift, atau status untuk melihat riwayat batch monitoring."
                    secondaryActionLabel="Reset Filter"
                    onSecondaryAction={() => {
                      setSearch('');
                      setFilterDate('');
                      setFilterShift('all');
                      setFilterStatus('all');
                      setFilterMode('Normal');
                      setSortState(null);
                    }}
                  />
                </td>
              </tr>
            ) : (
              enrichedLogs.map(({ log, total, bahaya, waspada, foto }) => (
                <tr key={log.id} className="hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors">
                  <td className={cellPad}>
                    <p className="font-bold text-[#0f172a] dark:text-[#f8fafc] tabular-nums">{log.log_date}</p>
                    <p className="mono-code text-slate-500 dark:text-slate-400 mt-0.5">
                      {log.batch_code || log.id.slice(0, 8)}
                    </p>
                  </td>
                  <td className={cellPad}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2.5 py-0.5 rounded-full font-semibold tabular-nums bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40">
                        Shift {log.shift}
                      </span>
                      {log.status === 'DRAFT' && (
                        <StatusBadge tone="waspada" dot label="DRAFT (Belum Lengkap)" />
                      )}
                      {log.mode === 'Test' && <StatusBadge tone="waspada" label="Latihan" dot />}
                      {log.is_revisi && <StatusBadge tone="info" label="Revisi" icon="edit" />}
                    </div>
                  </td>
                  <td className={cellPad}>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border whitespace-nowrap ${
                        log.source_type === 'Data Grup WA'
                          ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                          : 'bg-sky-50 dark:bg-sky-500/15 border-sky-500/35 text-sky-700 dark:text-sky-300'
                      }`}
                    >
                      {log.source_type || 'Input Monitoring Web'}
                    </span>
                  </td>
                  <td className={cellPad}>
                    <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                      {bahaya > 0 && (
                        <StatusBadge tone="kritis" label={`${bahaya} Bahaya`} />
                      )}
                      {waspada > 0 && (
                        <StatusBadge tone="waspada" label={`${waspada} Waspada`} />
                      )}
                      {bahaya === 0 && waspada === 0 && (
                        <StatusBadge tone="normal" label={`${total} Titik Normal`} />
                      )}
                      {foto > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold tabular-nums bg-slate-100/80 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700/60">
                          <FlaticonIcon name="camera" variant="sr" size="xs" className="text-amber-700 dark:text-amber-300" />
                          {foto}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className={cellPad}>
                    <p className="text-slate-700 dark:text-slate-200 font-medium">{log.submitted_by}</p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {new Date(log.submitted_at).toLocaleString('id-ID')}
                    </p>
                  </td>
                  <td className={`${cellPad} text-right space-x-2 whitespace-nowrap print:hidden`}>
                    <button
                      type="button"
                      onClick={() =>
                        void copyWhatsAppSummary(
                          formatMonitoringBatchWhatsApp(log, { total, bahaya, waspada })
                        )
                      }
                      title="Salin ringkasan untuk WhatsApp"
                      className="luxury-tactile inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 font-semibold text-emerald-700 dark:text-emerald-300 cursor-pointer"
                    >
                      <FlaticonIcon name="share" size="xs" />
                      <span>WA</span>
                    </button>
                    <button
                      type="button"
                      disabled={loadingDetailId === log.id}
                      onClick={() => handleViewDetails(log)}
                      className="luxury-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-slate-100 dark:bg-[#1e293b] hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 hover:text-amber-900 dark:hover:text-amber-200 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      <FlaticonIcon name="eye" size="sm" />
                      {loadingDetailId === log.id ? 'Memuat...' : 'Detail & Foto'}
                    </button>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => handleDeleteLog(log.id)}
                        title="Hapus Riwayat"
                        className="luxury-tactile inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-500/35 bg-red-50 dark:bg-red-500/15 hover:bg-red-500/20 font-semibold text-red-700 dark:text-red-300 cursor-pointer"
                      >
                        <FlaticonIcon name="trash" size="sm" />
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Modal Detail Batch, Galeri Foto Watermark & Pemicu WO Alarm */}
      <DraggableModal
        open={Boolean(selectedBatch)}
        onClose={() => {
          setSelectedBatch(null);
          setZoomPhoto(null);
        }}
        title={
          selectedBatch
            ? `Detail Shift ${selectedBatch.log.shift} (${selectedBatch.log.log_date})`
            : 'Detail Monitoring'
        }
        icon="thermometer-half"
        size="lg"
        badge={
          selectedBatch?.log.mode === 'Test' ? (
            <StatusBadge tone="waspada" label="Mode Latihan" />
          ) : selectedBatch?.log.is_revisi ? (
            <StatusBadge tone="info" label="Revisi" icon="edit" />
          ) : undefined
        }
        footerLeft={
          selectedBatch ? (
            <>
              {onRequestRevision &&
                selectedBatch.log.mode === 'Normal' &&
                !(
                  !canEditHistory &&
                  selectedBatch.log.status === 'DRAFT' &&
                  (selectedBatch.log.shift_code || shiftNumberToCode(selectedBatch.log.shift)) !==
                    activeShiftCode
                ) && (
                  <TactileButton
                    variant="obsidian"
                    icon="edit"
                    iconSize="sm"
                    onClick={() => {
                      const target = selectedBatch.log;
                      setSelectedBatch(null);
                      onRequestRevision(target);
                    }}
                    className="px-4 py-2 text-xs"
                  >
                    Revisi / Edit Batch Ini
                  </TactileButton>
                )}
              {!canEditHistory &&
                selectedBatch.log.status === 'DRAFT' &&
                (selectedBatch.log.shift_code || shiftNumberToCode(selectedBatch.log.shift)) !==
                  activeShiftCode && (
                  <span className="text-xs text-amber-700 dark:text-[#f59e0b] font-medium">
                    DRAFT milik shift lain — Mode Read-Only
                  </span>
                )}
            </>
          ) : undefined
        }
        footer={
          selectedBatch ? (
            <div className="flex flex-wrap items-center gap-2">
              <TactileButton
                variant="secondary"
                icon="share"
                iconSize="sm"
                onClick={() => {
                  const dets = selectedBatch.items;
                  const bahaya = dets.filter(
                    (d) => d.status_isian === 'Bahaya' || d.is_out_of_range
                  ).length;
                  const waspada = dets.filter((d) => d.status_isian === 'Waspada').length;
                  const off = dets.filter((d) => d.is_off || d.status_isian === 'OFF').length;
                  void copyWhatsAppSummary(
                    formatMonitoringBatchWhatsApp(selectedBatch.log, {
                      total: dets.length,
                      bahaya,
                      waspada,
                      off,
                    })
                  );
                }}
                className="px-3.5 py-2 text-xs"
              >
                Copy ke WA
              </TactileButton>
              <TactileButton
                variant="emerald"
                icon="arrow-up-right"
                iconSize="sm"
                onClick={() => {
                  const { log, items: detItems } = selectedBatch;
                  const pics = [log.pic_suhu_name, log.pic_energi_name].filter((s): s is string =>
                    Boolean(s && s.trim())
                  );
                  if (pics.length === 0 && log.submitted_by) {
                    pics.push(log.submitted_by);
                  }
                  const combinedTimes = computeCombinedMonitoringTimestamps({
                    startedCandidates: [
                      log.monitoring_started_at,
                      log.area_luar_started_at,
                      log.area_dalam_started_at,
                    ],
                    submittedCandidates: [
                      log.monitoring_submitted_at,
                      log.area_luar_completed_at,
                      log.area_dalam_completed_at,
                      log.submitted_at,
                    ],
                    fallbackSubmittedAt: log.submitted_at,
                  });
                  setSharePayload({
                    logDate: log.log_date,
                    shift: log.shift,
                    batchCode: log.batch_code,
                    mode: log.mode,
                    picNames: pics,
                    monitoringStartedAt: combinedTimes.monitoringStartedAt,
                    monitoringSubmittedAt: combinedTimes.monitoringSubmittedAt,
                    items: detItems.map((d) => {
                      const status: MonitoringAbnormalStatus = d.is_off || d.status_isian === 'OFF'
                        ? 'OFF'
                        : d.status_isian === 'Bahaya' || d.is_out_of_range || d.manual_status === 'ABNORMAL'
                        ? 'ABNORMAL'
                        : 'NORMAL';
                      return {
                        itemId: d.item_id,
                        code: d.monitoring_items?.code || '',
                        name: d.monitoring_items?.name || '-',
                        groupName: d.monitoring_items?.group_name || 'Lainnya',
                        category: d.monitoring_items?.category || 'suhu',
                        areaZone:
                          d.monitoring_items?.area_zone ||
                          (d.monitoring_items?.category === 'energi'
                            ? 'Area Luar'
                            : 'Area Dalam'),
                        unit: d.monitoring_items?.unit || '',
                        minVal: d.monitoring_items?.min_val ?? null,
                        maxVal: d.monitoring_items?.max_val ?? null,
                        value: d.value,
                        valueText: d.value_text,
                        isOff: d.is_off,
                        status,
                        manualStatus: d.manual_status ?? null,
                        catatan: d.catatan || '',
                        photoUrl: d.photo_url,
                        photoPath: d.photo_path,
                        sortOrder:
                          d.monitoring_items?.report_order ??
                          d.monitoring_items?.sort_order ??
                          0,
                      };
                    }),
                  });
                }}
                className="px-4 py-2 text-xs font-bold"
              >
                PDF &amp; Share WA
              </TactileButton>
              <TactileButton
                variant="secondary"
                icon="arrow-left"
                iconSize="sm"
                onClick={() => setSelectedBatch(null)}
                className="px-5 py-2 text-xs"
              >
                Tutup
              </TactileButton>
            </div>
          ) : undefined
        }
      >
        {selectedBatch && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-xs text-[#475569] dark:text-slate-400">
              <span>
                Waktu Monitoring:{' '}
                <strong className="font-mono text-amber-800 dark:text-amber-300">
                  {formatMonitoringTimeRangeWib(
                    selectedBatch.log.monitoring_started_at,
                    selectedBatch.log.monitoring_submitted_at || selectedBatch.log.submitted_at
                  )}
                </strong>
              </span>
              <span>
                PIC:{' '}
                <strong className="text-slate-700 dark:text-slate-200">
                  {[selectedBatch.log.pic_suhu_name, selectedBatch.log.pic_energi_name]
                    .filter((v, i, arr) => Boolean(v && v.trim()) && arr.indexOf(v) === i)
                    .join(', ') || selectedBatch.log.submitted_by}
                </strong>
              </span>
            </div>
            {selectedBatch.log.is_revisi && selectedBatch.log.alasan_koreksi && (
              <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-500/15 border border-sky-400/30 text-xs text-sky-700 dark:text-sky-300">
                <span className="font-bold block mb-0.5">Alasan Koreksi / Revisi:</span>
                <span>{selectedBatch.log.alasan_koreksi}</span>
              </div>
            )}

            {woFeedback && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/35 text-xs text-emerald-700 dark:text-emerald-300 font-medium flex items-center gap-2">
                <FlaticonIcon name="check-circle" variant="sr" size="md" />
                <span>{woFeedback}</span>
              </div>
            )}

            {canAddHistory && selectedBatch.log.mode === 'Normal' && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-xs">
                <span className="text-[#475569] dark:text-slate-400">
                  Tambah titik yang terlewat pada sesi{' '}
                  <strong className="font-mono text-[#0f172a] dark:text-[#f8fafc]">
                    {selectedBatch.log.log_date} Shift {selectedBatch.log.shift}
                  </strong>
                  :
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAddCategory('suhu')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 hover:bg-amber-100 dark:hover:bg-[#f59e0b]/25 text-[11px] font-semibold text-amber-800 dark:text-amber-300 cursor-pointer transition-colors"
                  >
                    <FlaticonIcon name="plus-small" size="xs" />
                    Tambah Item Suhu
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddCategory('energi')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/45 hover:bg-emerald-500/25 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 cursor-pointer transition-colors"
                  >
                    <FlaticonIcon name="plus-small" size="xs" />
                    Tambah Item Energi
                  </button>
                </div>
              </div>
            )}

            {zoomPhoto && (
              <div className="p-3 rounded-2xl bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-amber-800 dark:text-amber-300">{zoomPhoto.label}</span>
                  <button
                    type="button"
                    onClick={() => setZoomPhoto(null)}
                    className="text-xs text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
                  >
                    Tutup Preview
                  </button>
                </div>
                <img
                  src={zoomPhoto.url}
                  alt={zoomPhoto.label}
                  className="w-full max-h-80 object-contain rounded-xl bg-black"
                />
              </div>
            )}

            <div className="divide-y divide-slate-200 dark:divide-slate-700/60 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 px-4">
              {selectedBatch.items.map((d) => {
                const status = d.status_isian;
                const tone =
                  status === 'Bahaya'
                    ? 'kritis'
                    : status === 'Waspada'
                    ? 'waspada'
                    : status === 'OFF'
                    ? 'neutral'
                    : 'normal';

                return (
                  <div key={d.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-bold text-[#0f172a] dark:text-[#f8fafc] text-xs">
                          {d.monitoring_items?.name || '-'}
                        </p>
                        <StatusBadge tone={tone} label={status} />
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {d.monitoring_items?.min_val !== null && d.monitoring_items?.max_val !== null
                          ? `Standar: ${d.monitoring_items?.min_val} s/d ${d.monitoring_items?.max_val} ${d.monitoring_items?.unit}`
                          : d.monitoring_items?.group_name}
                      </p>
                      {d.catatan && (
                        <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-1">Catatan: {d.catatan}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      {d.photo_url && (
                        <button
                          type="button"
                          onClick={() =>
                            setZoomPhoto({
                              url: d.photo_url!,
                              label: `${d.monitoring_items?.name || 'Foto'} (${selectedBatch.log.log_date} S${selectedBatch.log.shift})`,
                            })
                          }
                          title="Perbesar foto watermark"
                          className="luxury-tactile w-11 h-11 rounded-xl overflow-hidden border border-amber-400/60 dark:border-[#f59e0b]/40 shrink-0 cursor-pointer"
                        >
                          <img
                            src={d.photo_url}
                            alt="Foto bukti"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      )}

                      <span className="px-3 py-1 rounded-xl font-bold font-mono text-xs bg-slate-100 dark:bg-[#1e293b] text-[#0f172a] dark:text-[#f8fafc] border border-slate-200 dark:border-slate-700/60">
                        {d.is_off
                          ? 'OFF'
                          : `${d.value_text ?? d.value ?? '-'} ${d.monitoring_items?.unit || ''}`}
                      </span>

                      {canEditHistory && d.monitoring_items && (
                        <button
                          type="button"
                          onClick={() =>
                            setEditTarget({
                              detailId: d.id,
                              logId: d.log_id,
                              itemId: d.item_id,
                              itemCode: d.monitoring_items!.code,
                              itemName: d.monitoring_items!.name,
                              groupName: d.monitoring_items!.group_name,
                              category: d.monitoring_items!.category,
                              unit: d.monitoring_items!.unit,
                              logDate: selectedBatch.log.log_date,
                              shift: selectedBatch.log.shift,
                              currentValue: d.value,
                              currentValueText: d.value_text,
                              currentIsOff: d.is_off,
                              currentStatus: d.status_isian,
                              currentCatatan: d.catatan,
                              minVal: d.monitoring_items!.min_val,
                              maxVal: d.monitoring_items!.max_val,
                              margin: d.monitoring_items!.margin,
                              tipeInput: d.monitoring_items!.tipe_input,
                            })
                          }
                          className="luxury-tactile inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-400/60 dark:border-[#f59e0b]/40 bg-slate-100 dark:bg-[#1e293b] hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[11px] font-semibold text-amber-800 dark:text-amber-300 cursor-pointer"
                        >
                          <FlaticonIcon name="edit" size="xs" />
                          Edit Nilai
                        </button>
                      )}

                      {canCreateWo &&
                        selectedBatch.log.mode === 'Normal' &&
                        status === 'Bahaya' && (
                          <TactileButton
                            variant="danger"
                            icon="wrench-simple"
                            iconSize="xs"
                            disabled={creatingWoDetailId === d.id}
                            onClick={() => handleTriggerAlarmWo(d.id)}
                            className="px-2.5 py-1.5 text-[11px]"
                          >
                            {creatingWoDetailId === d.id ? '...' : 'WO Alarm'}
                          </TactileButton>
                        )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </DraggableModal>

      <MonitoringEditDetailModal
        open={Boolean(editTarget)}
        target={editTarget}
        onClose={() => setEditTarget(null)}
        onSaved={() => {
          if (selectedBatch) {
            void fetchMonitoringLogDetails(selectedBatch.log.id).then((fresh) => {
              setSelectedBatch((prev) =>
                prev ? { log: { ...prev.log, is_revisi: true }, items: fresh } : null
              );
            });
          }
        }}
      />

      <MonitoringAddDetailModal
        open={Boolean(addCategory) && Boolean(selectedBatch)}
        onClose={() => setAddCategory(null)}
        category={addCategory || 'suhu'}
        logDate={selectedBatch?.log.log_date || ''}
        shift={selectedBatch?.log.shift || 1}
        existingItemIds={selectedBatch ? selectedBatch.items.map((it) => it.item_id) : []}
        onSaved={() => {
          if (selectedBatch) {
            void fetchMonitoringLogDetails(selectedBatch.log.id).then((fresh) => {
              setSelectedBatch((prev) =>
                prev ? { log: { ...prev.log, is_revisi: true }, items: fresh } : null
              );
            });
          }
        }}
      />

      <MonitoringShareModal
        open={Boolean(sharePayload)}
        onClose={() => setSharePayload(null)}
        payload={sharePayload}
        headingText="Rekap Monitoring siap diunduh (PDF) atau dibagikan ke WhatsApp."
      />
    </div>
  );
};

export const RiwayatSuhuModule: React.FC = () => (
  <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5">
    <RiwayatSuhuPanel />
  </div>
);
