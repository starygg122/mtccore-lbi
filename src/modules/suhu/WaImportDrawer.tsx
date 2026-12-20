import React, { useMemo, useState } from 'react';
import {
  useImportMonitoringWa,
  type MonitoringItem,
  type WaImportBatchPayload,
  type WaImportItemPayload,
  type WaImportResult,
} from '../../hooks/useMonitoringQueries';
import {
  parseWaMonitoringReport,
  remapParsedRow,
  WA_SAMPLE_REPORT,
  type WaDisplayStatus,
  type WaParsedRow,
} from '../../utils/waMonitoringParser';
import type { UserRole } from '../../stores/useTabStore';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SearchableSelect } from '../../components/ui/SearchableSelect';

interface WaImportDrawerProps {
  open: boolean;
  onClose: () => void;
  items: MonitoringItem[];
  defaultDate: string;
  defaultShift: number;
  currentUserName: string;
  currentUserId?: string;
  currentUserRole?: UserRole | null;
  onImportSuccess: (summary: {
    result: WaImportResult;
    logDate: string;
    shiftsSaved: number[];
  }) => void;
}

type PreviewFilter = 'all' | 'issues' | 'alert' | 'suhu' | 'energi';

function displayStatusToTone(
  status: WaDisplayStatus,
  hasMatch: boolean
): 'kritis' | 'waspada' | 'normal' | 'neutral' {
  if (!hasMatch) return 'waspada';
  if (status === 'Bahaya' || status === 'Rusak') return 'kritis';
  if (status === 'Waspada') return 'waspada';
  if (status === 'Normal') return 'normal';
  return 'neutral';
}

export const WaImportDrawer: React.FC<WaImportDrawerProps> = ({
  open,
  onClose,
  items,
  defaultDate,
  defaultShift,
  currentUserName,
  currentUserId,
  currentUserRole,
  onImportSuccess,
}) => {
  const importMutation = useImportMonitoringWa();

  const [rawText, setRawText] = useState('');
  const [rows, setRows] = useState<WaParsedRow[]>([]);
  const [logDateOverride, setLogDateOverride] = useState<string | null>(null);
  const [suhuShiftOverride, setSuhuShiftOverride] = useState<number | null>(null);
  const [energiShift, setEnergiShift] = useState<number>(3);
  const [detectedTime, setDetectedTime] = useState<string | null>(null);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const logDate = logDateOverride ?? defaultDate;
  const suhuShift = suhuShiftOverride ?? (defaultShift || 1);

  const activeItemsSorted = useMemo(() => {
    return [...items]
      .filter((it) => it.is_active)
      .sort((a, b) => a.sort_order - b.sort_order);
  }, [items]);

  const itemById = useMemo(() => {
    const map = new Map<string, MonitoringItem>();
    for (const it of items) {
      map.set(it.id, it);
    }
    return map;
  }, [items]);

  const groupedSelectOptions = useMemo(() => {
    const map = new Map<string, MonitoringItem[]>();
    for (const it of activeItemsSorted) {
      const grp = it.group_name || (it.category === 'suhu' ? 'Suhu' : 'Energi');
      const arr = map.get(grp) || [];
      arr.push(it);
      map.set(grp, arr);
    }
    return Array.from(map.entries());
  }, [activeItemsSorted]);

  const handleTextChange = (nextText: string) => {
    setRawText(nextText);
    setErrorBanner(null);

    if (!nextText.trim()) {
      setRows([]);
      setDetectedTime(null);
      return;
    }

    const parsed = parseWaMonitoringReport(nextText, items);
    setRows(parsed.rows);
    setDetectedTime(parsed.detectedTimeRange);

    if (parsed.detectedDate) {
      setLogDateOverride(parsed.detectedDate);
    } else {
      setLogDateOverride(null);
    }

    if (parsed.detectedShift) {
      setSuhuShiftOverride(parsed.detectedShift);
    } else {
      setSuhuShiftOverride(null);
    }

    if (parsed.hasEnergiBatch) {
      setEnergiShift(3);
    }
  };

  const handleReset = () => {
    setRawText('');
    setRows([]);
    setDetectedTime(null);
    setPreviewFilter('all');
    setErrorBanner(null);
    setLogDateOverride(null);
    setSuhuShiftOverride(null);
    setEnergiShift(3);
  };

  const handleManualRemap = (rowId: string, newItemId: string) => {
    const chosen = newItemId ? itemById.get(newItemId) ?? null : null;
    setRows((prev) =>
      prev.map((row) => (row.rowId === rowId ? remapParsedRow(row, chosen) : row))
    );
  };

  const handleNoteChange = (rowId: string, catatan: string) => {
    setRows((prev) =>
      prev.map((row) => (row.rowId === rowId ? { ...row, catatan } : row))
    );
  };

  const handleToggleIgnore = (rowId: string) => {
    setRows((prev) =>
      prev.map((row) => (row.rowId === rowId ? { ...row, ignored: !row.ignored } : row))
    );
  };

  const handleIgnoreAllUnmatched = () => {
    setRows((prev) =>
      prev.map((row) => (!row.matchedItemId ? { ...row, ignored: true } : row))
    );
  };

  const stats = useMemo(() => {
    let activeTotal = 0;
    let readyCount = 0;
    let unmatchedCount = 0;
    let warningCount = 0;
    let bahayaCount = 0;
    let waspadaCount = 0;
    let offCount = 0;
    let emptyCount = 0;
    let hasSuhu = false;
    let hasEnergi = false;

    const seenKeys = new Map<string, number>();
    const duplicateRowIds = new Set<string>();

    for (const r of rows) {
      if (r.ignored) continue;
      activeTotal += 1;
      if (r.batchGroup === 'suhu') hasSuhu = true;
      else hasEnergi = true;

      if (!r.matchedItemId) {
        unmatchedCount += 1;
      } else {
        readyCount += 1;
        const targetShift = r.batchGroup === 'energi' ? energiShift : suhuShift;
        const dupKey = `${targetShift}:${r.matchedItemId}`;
        const prevCount = seenKeys.get(dupKey) || 0;
        seenKeys.set(dupKey, prevCount + 1);
        if (prevCount >= 1) {
          duplicateRowIds.add(r.rowId);
        }
      }

      if (r.warning) warningCount += 1;
      if (r.displayStatus === 'Bahaya' || r.displayStatus === 'Rusak') bahayaCount += 1;
      else if (r.displayStatus === 'Waspada') waspadaCount += 1;
      else if (r.displayStatus === 'OFF') offCount += 1;
      else if (r.displayStatus === 'Kosong') emptyCount += 1;
    }

    return {
      activeTotal,
      readyCount,
      unmatchedCount,
      warningCount,
      bahayaCount,
      waspadaCount,
      offCount,
      emptyCount,
      hasSuhu,
      hasEnergi,
      duplicateRowIds,
    };
  }, [rows, suhuShift, energiShift]);

  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (previewFilter === 'issues') {
        return (!r.matchedItemId || Boolean(r.warning) || stats.duplicateRowIds.has(r.rowId)) && !r.ignored;
      }
      if (previewFilter === 'alert') {
        return (r.displayStatus === 'Bahaya' || r.displayStatus === 'Rusak' || r.displayStatus === 'Waspada') && !r.ignored;
      }
      if (previewFilter === 'suhu') return r.batchGroup === 'suhu';
      if (previewFilter === 'energi') return r.batchGroup === 'energi';
      return true;
    });
  }, [rows, previewFilter, stats.duplicateRowIds]);

  const handleSaveToDatabase = async () => {
    setErrorBanner(null);

    if (!logDate || !/^\d{4}-\d{2}-\d{2}$/.test(logDate)) {
      setErrorBanner('Tanggal monitoring tidak valid. Pilih tanggal terlebih dahulu.');
      return;
    }

    const readyRows = rows.filter((r) => !r.ignored && r.matchedItemId);
    if (readyRows.length === 0) {
      setErrorBanner('Belum ada titik valid yang dipetakan untuk disimpan.');
      return;
    }

    // Kelompokkan per shift target (deduplikasi per item_id dalam shift yang sama; baris terakhir menang)
    const byShift = new Map<number, Map<string, WaImportItemPayload>>();
    for (const r of readyRows) {
      const targetShift = r.batchGroup === 'energi' ? energiShift : suhuShift;
      const itemMap = byShift.get(targetShift) || new Map<string, WaImportItemPayload>();
      itemMap.set(r.matchedItemId as string, {
        item_id: r.matchedItemId as string,
        value: r.isOff ? null : r.value,
        value_text: r.isOff ? null : r.valueText,
        is_off: r.isOff,
        status_isian: r.dbStatus,
        is_out_of_range: r.isOutOfRange,
        catatan: r.catatan.trim(),
      });
      byShift.set(targetShift, itemMap);
    }

    const shiftsSaved: number[] = [];
    const batches: WaImportBatchPayload[] = [];
    for (const [shiftNo, itemMap] of Array.from(byShift.entries()).sort((a, b) => a[0] - b[0])) {
      shiftsSaved.push(shiftNo);
      const isEnergiOnly =
        stats.hasEnergi && (!stats.hasSuhu || shiftNo !== suhuShift);
      batches.push({
        log_date: logDate,
        shift: shiftNo,
        catatan: isEnergiOnly
          ? `Paste Laporan WA Energi (${detectedTime || '06:30 - 07:30'} WIB)`
          : `Paste Laporan WA Shift ${shiftNo}${detectedTime ? ` (${detectedTime} WIB)` : ''}`,
        items: Array.from(itemMap.values()),
      });
    }

    try {
      const result = await importMutation.mutateAsync({
        batches,
        submittedBy: currentUserName,
        submittedByUserId: currentUserId,
        callerRole: currentUserRole,
      });
      handleReset();
      onImportSuccess({ result, logDate, shiftsSaved });
      onClose();
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Gagal menyimpan laporan WA ke Supabase.';
      setErrorBanner(msg);
    }
  };

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title="Paste Laporan WA — Monitoring Suhu & Energi"
      icon="clipboard-list-check"
      size="xl"
      isDirty={rawText.trim().length > 0 && !importMutation.isPending}
      dirtyConfirmText="Teks laporan WA yang ditempel belum disimpan ke database. Tutup modal ini?"
      footerLeft={
        <div className="text-xs text-[#475569] dark:text-slate-400 tabular-nums">
          {stats.readyCount > 0 ? (
            <span>
              <strong className="text-[#0f172a] dark:text-[#f8fafc]">{stats.readyCount}</strong> titik siap di-UPSERT
              {stats.unmatchedCount > 0 && (
                <span className="text-amber-800 dark:text-amber-300 ml-1.5">
                  · {stats.unmatchedCount} baris belum cocok akan dilewati
                </span>
              )}
            </span>
          ) : (
            <span>Tempel teks laporan WhatsApp untuk melihat pratinjau pemetaan</span>
          )}
        </div>
      }
      footer={
        <>
          <TactileButton
            variant="obsidian"
            onClick={onClose}
            disabled={importMutation.isPending}
            className="px-4 py-2 text-xs"
          >
            Batal
          </TactileButton>
          <TactileButton
            variant="gold"
            icon="disk"
            iconVariant="sr"
            iconSize="sm"
            disabled={stats.readyCount === 0 || importMutation.isPending}
            onClick={() => void handleSaveToDatabase()}
            className="px-4 py-2 text-xs font-semibold"
          >
            {importMutation.isPending ? 'Menyimpan...' : 'Simpan & Update Database'}
          </TactileButton>
        </>
      }
    >
      <div className="space-y-4">
        {/* Input Textarea Laporan WA */}
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="wa-report-textarea"
              className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-1.5"
            >
              <FlaticonIcon name="memo-pad" size="sm" className="text-amber-700 dark:text-amber-300" />
              <span>Teks Laporan WhatsApp Mentah</span>
            </label>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleTextChange(WA_SAMPLE_REPORT)}
                className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 dark:bg-[#1e293b] text-amber-700 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 transition-colors cursor-pointer"
              >
                Muat Contoh
              </button>
              {rawText.length > 0 && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 dark:bg-[#1e293b] text-[#475569] dark:text-slate-400 border border-slate-200 dark:border-slate-700/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc] transition-colors cursor-pointer"
                >
                  Bersihkan
                </button>
              )}
            </div>
          </div>

          <textarea
            id="wa-report-textarea"
            rows={7}
            value={rawText}
            onChange={(e) => handleTextChange(e.target.value)}
            placeholder={`Tempel teks laporan WA di sini (Format Suhu Shift, Format Energi Air/Gas/kWh, atau gabungan keduanya):\n\nTgl : 4-12-2026 | Shift : 1 | Jam : 7:00\n◼ Container reefer 1 : -17.8°C\n◼ Chrm : 7°C\n◼ WM Suply Tanki : wm rusk\n◼ Kwh LBI-1 -> BP: 2424.55 | LBP: 11615.02 | Kvarh: 6258.35`}
            className="luxury-input w-full px-3.5 py-2.5 rounded-xl text-xs font-mono leading-relaxed resize-y"
          />
        </div>

        {/* Error Banner */}
        {errorBanner && (
          <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/35 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
            <FlaticonIcon name="triangle-warning" variant="sr" size="sm" className="shrink-0 mt-0.5" />
            <span>{errorBanner}</span>
          </div>
        )}

        {/* Header Terdeteksi & Pengaturan Tanggal/Shift */}
        {rows.length > 0 && (
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                Header Terdeteksi &amp; Target Penyimpanan
              </h4>
              {detectedTime && (
                <span className="text-[11px] font-mono tabular-nums text-[#475569] dark:text-slate-400 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60">
                  Jam WA: {detectedTime} WIB
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
                  Tanggal Monitoring
                </label>
                <input
                  type="date"
                  value={logDate}
                  onChange={(e) => setLogDateOverride(e.target.value)}
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono font-semibold"
                />
              </div>

              {stats.hasSuhu && (
                <div>
                  <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
                    Target Shift (Suhu &amp; Level)
                  </label>
                  <SearchableSelect
                    value={suhuShift}
                    onChange={(val) => setSuhuShiftOverride(Number(val))}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                  >
                    <option value={1}>Shift 1 (07:00 - 15:00)</option>
                    <option value={2}>Shift 2 (15:00 - 23:00)</option>
                    <option value={3}>Shift 3 (23:00 - 07:00)</option>
                  </SearchableSelect>
                </div>
              )}

              {stats.hasEnergi && (
                <div>
                  <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
                    Target Shift (Energi Air, Gas &amp; kWh)
                  </label>
                  <SearchableSelect
                    value={energiShift}
                    onChange={(val) => setEnergiShift(Number(val))}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                  >
                    <option value={3}>Shift 3 (Malam + Energi Harian)</option>
                    <option value={1}>Shift 1 (Pagi)</option>
                    <option value={2}>Shift 2 (Sore)</option>
                  </SearchableSelect>
                </div>
              )}
            </div>

            {/* Ringkasan Mieruka */}
            <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200">
                Terbaca: <strong>{rows.length}</strong>
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300">
                Cocok: <strong>{stats.readyCount}</strong>
              </span>
              {stats.bahayaCount > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-500/35 text-red-700 dark:text-red-300">
                  Bahaya / Rusak: <strong>{stats.bahayaCount}</strong>
                </span>
              )}
              {stats.waspadaCount > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-500/35 text-amber-800 dark:text-amber-300">
                  Waspada: <strong>{stats.waspadaCount}</strong>
                </span>
              )}
              {stats.offCount > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400">
                  OFF: <strong>{stats.offCount}</strong>
                </span>
              )}
              {stats.emptyCount > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400">
                  Kosong: <strong>{stats.emptyCount}</strong>
                </span>
              )}
              {stats.unmatchedCount > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-500/45 text-amber-800 dark:text-amber-300 font-semibold">
                  Belum Cocok: {stats.unmatchedCount}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Banner Poka-Yoke untuk Baris Tidak Cocok / Duplikat */}
        {(stats.unmatchedCount > 0 || stats.duplicateRowIds.size > 0) && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-500/35 text-xs text-amber-800 dark:text-amber-300 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2 min-w-0">
              <FlaticonIcon
                name="triangle-warning"
                variant="sr"
                size="sm"
                className="text-amber-700 dark:text-amber-400 shrink-0 mt-0.5"
              />
              <div className="space-y-0.5">
                {stats.unmatchedCount > 0 && (
                  <p className="font-medium">
                    Ada {stats.unmatchedCount} baris yang belum cocok dengan master titik database. Pilih titiknya secara manual pada tabel di bawah atau klik Abaikan.
                  </p>
                )}
                {stats.duplicateRowIds.size > 0 && (
                  <p className="text-amber-800 dark:text-amber-300/90">
                    Terdeteksi {stats.duplicateRowIds.size} baris duplikat pada titik &amp; shift yang sama (nilai baris terakhir yang akan dipakai saat UPSERT).
                  </p>
                )}
              </div>
            </div>

            {stats.unmatchedCount > 0 && (
              <button
                type="button"
                onClick={handleIgnoreAllUnmatched}
                className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/40 hover:bg-amber-500/30 transition-colors cursor-pointer shrink-0"
              >
                Abaikan Semua Tidak Cocok
              </button>
            )}
          </div>
        )}

        {/* Tabel Pratinjau Hasil Parsing */}
        {rows.length > 0 && (
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-hidden">
            {/* Tab Filter Pratinjau */}
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-700/60 bg-slate-100/70 dark:bg-[#1e293b]/70 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: `Semua (${rows.length})` },
                    {
                      id: 'issues',
                      label: `Perlu Cek (${stats.unmatchedCount + stats.duplicateRowIds.size})`,
                    },
                    { id: 'alert', label: `Bahaya/Waspada (${stats.bahayaCount + stats.waspadaCount})` },
                    { id: 'suhu', label: 'Suhu & Level' },
                    { id: 'energi', label: 'Energi' },
                  ] as Array<{ id: PreviewFilter; label: string }>
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setPreviewFilter(f.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer tabular-nums ${
                      previewFilter === f.id
                        ? 'bg-white dark:bg-[#182234] text-amber-800 dark:text-amber-300 border-amber-400/60 dark:border-[#f59e0b]/40'
                        : 'bg-transparent text-[#475569] dark:text-slate-400 border-slate-200 dark:border-slate-700/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                Menampilkan {filteredRows.length} baris
              </span>
            </div>

            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-[#0b1220] border-b border-slate-200 dark:border-slate-700/60 text-[11px] text-[#475569] dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Nama Asli di WA</th>
                    <th className="px-3 py-2.5 font-medium">Titik Database</th>
                    <th className="px-3 py-2.5 font-medium text-right">Nilai</th>
                    <th className="px-3 py-2.5 font-medium text-center">Status</th>
                    <th className="px-3 py-2.5 font-medium">Catatan</th>
                    <th className="px-3 py-2.5 font-medium text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                  {filteredRows.map((row) => {
                    const isUnmatched = !row.matchedItemId && !row.ignored;
                    const isDup = stats.duplicateRowIds.has(row.rowId) && !row.ignored;
                    const hasIssue = isUnmatched || Boolean(row.warning && !row.ignored) || isDup;
                    const targetShift = row.batchGroup === 'energi' ? energiShift : suhuShift;

                    return (
                      <tr
                        key={row.rowId}
                        className={`transition-colors ${
                          row.ignored
                            ? 'opacity-45 bg-slate-50/60 dark:bg-[#0b1220]/60'
                            : isUnmatched
                            ? 'bg-red-500/[0.06]'
                            : hasIssue
                            ? 'bg-amber-500/[0.05]'
                            : 'hover:bg-slate-50 dark:hover:bg-white/[0.02]'
                        }`}
                      >
                        {/* Nama Asli WA */}
                        <td className="px-3 py-2.5 align-top min-w-[175px]">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-[#0f172a] dark:text-[#f8fafc] break-words">
                              {row.rawLabel}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            <span>Brs {row.lineNumber}</span>
                            <span>·</span>
                            <span>S{targetShift}</span>
                            {row.rawValue && (
                              <>
                                <span>·</span>
                                <span className="text-[#475569] dark:text-slate-400 truncate max-w-[120px]">
                                  {row.rawValue}
                                </span>
                              </>
                            )}
                          </div>
                          {row.warning && !row.ignored && (
                            <p className="mt-1 text-[10px] text-amber-800 dark:text-amber-300 leading-snug">
                              {row.warning}
                            </p>
                          )}
                          {isDup && (
                            <p className="mt-1 text-[10px] text-amber-800 dark:text-amber-300 leading-snug">
                              Duplikat titik pada Shift {targetShift}
                            </p>
                          )}
                        </td>

                        {/* Mapping Titik Database */}
                        <td className="px-3 py-2.5 align-top min-w-[215px]">
                          <SearchableSelect
                            value={row.matchedItemId || ''}
                            disabled={row.ignored}
                            onChange={(val) => handleManualRemap(row.rowId, val)}
                            className={`w-full px-2.5 py-1.5 rounded-lg text-[11px] bg-slate-50 dark:bg-[#0b1220] border outline-none transition-colors ${
                              isUnmatched
                                ? 'border-red-500/60 text-red-700 dark:text-red-300'
                                : 'border-slate-200 dark:border-slate-700/60 text-[#0f172a] dark:text-[#f8fafc] focus:border-amber-500 dark:focus:border-[#f59e0b]'
                            }`}
                          >
                            <option value="">— Pilih Titik Database —</option>
                            {groupedSelectOptions.map(([grpName, grpItems]) => (
                              <optgroup key={grpName} label={grpName}>
                                {grpItems.map((it) => (
                                  <option key={it.id} value={it.id}>
                                    {it.name} ({it.code})
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </SearchableSelect>
                          {row.minVal !== null && row.maxVal !== null && !row.ignored && (
                            <p className="mt-1 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              Std: {row.minVal} s/d {row.maxVal} {row.unit}
                            </p>
                          )}
                        </td>

                        {/* Nilai */}
                        <td className="px-3 py-2.5 align-top text-right whitespace-nowrap font-mono tabular-nums">
                          {row.isOff ? (
                            <span className="text-[#475569] dark:text-slate-400 font-medium">OFF</span>
                          ) : row.value !== null ? (
                            <span className="font-semibold text-amber-800 dark:text-amber-300">
                              {row.value.toLocaleString('id-ID', { maximumFractionDigits: 3 })}{' '}
                              <span className="text-[10px] font-normal text-[#475569] dark:text-slate-400">
                                {row.unit}
                              </span>
                            </span>
                          ) : (
                            <span className="text-[#475569] dark:text-slate-400">{row.valueText || '—'}</span>
                          )}
                        </td>

                        {/* Status Mieruka */}
                        <td className="px-3 py-2.5 align-top text-center whitespace-nowrap">
                          <StatusBadge
                            tone={displayStatusToTone(row.displayStatus, Boolean(row.matchedItemId))}
                            label={
                              row.ignored
                                ? 'Diabaikan'
                                : !row.matchedItemId
                                ? 'Tidak Cocok'
                                : row.displayStatus
                            }
                          />
                        </td>

                        {/* Catatan */}
                        <td className="px-3 py-2.5 align-top min-w-[140px]">
                          <input
                            type="text"
                            value={row.catatan}
                            disabled={row.ignored}
                            onChange={(e) => handleNoteChange(row.rowId, e.target.value)}
                            placeholder="Catatan..."
                            className="w-full px-2 py-1 rounded-lg text-[11px] bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 placeholder:text-[#52525B] focus:border-amber-500 dark:focus:border-[#f59e0b] outline-none"
                          />
                        </td>

                        {/* Aksi */}
                        <td className="px-3 py-2.5 align-top text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleToggleIgnore(row.rowId)}
                            className={`px-2 py-1 rounded-lg text-[10px] font-medium border transition-colors cursor-pointer ${
                              row.ignored
                                ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-700 dark:text-amber-300 border-amber-400/60 dark:border-[#f59e0b]/40 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55'
                                : 'bg-slate-100/80 dark:bg-white/[0.05] text-[#475569] dark:text-slate-400 border-slate-200 dark:border-slate-700/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                            }`}
                          >
                            {row.ignored ? 'Aktifkan' : 'Abaikan'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </DraggableModal>
  );
};
