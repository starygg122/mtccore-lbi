import React, { useEffect, useMemo, useState } from 'react';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import {
  useMonitoringReportGroups,
  useMonitoringWaSettings,
} from '../../hooks/useMonitoringQueries';
import {
  buildWhatsAppMonitoringText,
  copyTextToClipboard,
  formatActualValueWithUnit,
  formatDateDDMMYYYY,
  formatMonitoringTimeRangeWib,
  formatPicList,
  formatStandardThreshold,
  generateMonitoringRekapPdf,
  shareMonitoringToWhatsApp,
  triggerPdfDownload,
  type GeneratedMonitoringPdfResult,
  type MonitoringReportPayload,
} from '../../utils/monitoringReportGenerator';

interface MonitoringShareModalProps {
  open: boolean;
  onClose: () => void;
  payload: MonitoringReportPayload | null;
  headingText?: string;
}

export const MonitoringShareModal: React.FC<MonitoringShareModalProps> = ({
  open,
  onClose,
  payload,
  headingText = 'Data Monitoring Berhasil Disimpan. Bagikan laporan & PDF ke WhatsApp sekarang?',
}) => {
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const { data: waSettings } = useMonitoringWaSettings();
  const { data: reportGroups } = useMonitoringReportGroups();

  const [pdfResult, setPdfResult] = useState<GeneratedMonitoringPdfResult | null>(null);
  const [pdfGenerating, setPdfGenerating] = useState(false);
  const [pdfProgress, setPdfProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [showTextPreview, setShowTextPreview] = useState(false);

  const waText = useMemo(() => {
    if (!payload) return '';
    return buildWhatsAppMonitoringText(payload, waSettings, reportGroups);
  }, [payload, waSettings, reportGroups]);

  const summary = useMemo(() => {
    if (!payload) {
      return {
        normalCount: 0,
        abnormalCount: 0,
        offCount: 0,
        abnormalItems: [] as MonitoringReportPayload['items'],
        picStr: '-',
        dateStr: '-',
        timeRangeStr: '-',
      };
    }
    let normalCount = 0;
    let abnormalCount = 0;
    let offCount = 0;
    const abnormalItems: MonitoringReportPayload['items'] = [];

    payload.items.forEach((it) => {
      if (it.status === 'ABNORMAL') {
        abnormalCount += 1;
        abnormalItems.push(it);
      } else if (it.status === 'OFF') {
        offCount += 1;
      } else {
        normalCount += 1;
      }
    });

    return {
      normalCount,
      abnormalCount,
      offCount,
      abnormalItems,
      picStr: formatPicList(payload.picNames),
      dateStr: formatDateDDMMYYYY(payload.logDate),
      timeRangeStr: formatMonitoringTimeRangeWib(
        payload.monitoringStartedAt,
        payload.monitoringSubmittedAt
      ),
    };
  }, [payload]);

  // Pre-generate PDF otomatis saat modal terbuka agar saat user klik Share di HP,
  // navigator.share() langsung berjalan dalam gesture klik yang masih aktif.
  useEffect(() => {
    if (!open || !payload) return;

    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;
      setPdfGenerating(true);
      setPdfError(null);
      setPdfResult(null);
      setShareFeedback(null);
      setPdfProgress({ done: 0, total: 0 });
      setShowTextPreview(false);
      try {
        const res = await generateMonitoringRekapPdf(
          payload,
          (done, total) => {
            if (!cancelled) setPdfProgress({ done, total });
          },
          waSettings,
          reportGroups
        );
        if (!cancelled) {
          setPdfResult(res);
          setPdfGenerating(false);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setPdfError(
            err instanceof Error ? err.message : 'Gagal membuat file PDF rekap monitoring.'
          );
          setPdfGenerating(false);
        }
      }
    };
    void run();

    return () => {
      cancelled = true;
    };
  }, [open, payload, waSettings, reportGroups]);

  const ensurePdfReady = async (): Promise<GeneratedMonitoringPdfResult | null> => {
    if (pdfResult) return pdfResult;
    if (!payload) return null;
    setPdfGenerating(true);
    setPdfError(null);
    try {
      const res = await generateMonitoringRekapPdf(
        payload,
        (done, total) => {
          setPdfProgress({ done, total });
        },
        waSettings,
        reportGroups
      );
      setPdfResult(res);
      return res;
    } catch (err: unknown) {
      setPdfError(err instanceof Error ? err.message : 'Gagal membuat file PDF rekap.');
      return null;
    } finally {
      setPdfGenerating(false);
    }
  };

  const handleShareWhatsApp = async () => {
    if (!payload || sharing) return;
    setSharing(true);
    setShareFeedback(null);
    try {
      const ready = await ensurePdfReady();
      if (!ready) return;

      const res = await shareMonitoringToWhatsApp({
        pdfBlob: ready.blob,
        fileName: ready.fileName,
        waText,
      });

      if (res.aborted) {
        setShareFeedback(
          'Share dibatalkan. Teks laporan sudah tersalin di clipboard jika ingin ditempel manual.'
        );
        return;
      }

      if (res.method === 'native') {
        const msg =
          'Teks laporan sudah disalin otomatis (tinggal Paste jika caption tidak muncul di WA)';
        setShareFeedback(msg);
        showRealtimeToast(msg, 'info', 4500);
      } else {
        const msg = `File "${ready.fileName}" berhasil diunduh & WhatsApp dibuka di tab baru. Silakan lampirkan file PDF yang baru ter-download ke grup/kontak tujuan.`;
        setShareFeedback(msg);
        showRealtimeToast(
          'PDF ter-download & teks laporan disalin. Lampirkan PDF di WhatsApp.',
          'info',
          5000
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal membagikan laporan ke WhatsApp.';
      setPdfError(msg);
    } finally {
      setSharing(false);
    }
  };

  const handleDownloadPdfOnly = async () => {
    const ready = await ensurePdfReady();
    if (!ready) return;
    triggerPdfDownload(ready.blob, ready.fileName);
    showRealtimeToast(`PDF "${ready.fileName}" berhasil diunduh.`, 'info', 3000);
    setShareFeedback(`PDF "${ready.fileName}" berhasil diunduh ke perangkat Anda.`);
  };

  const handleCopyTextOnly = async () => {
    if (!waText) return;
    const ok = await copyTextToClipboard(waText);
    if (ok) {
      showRealtimeToast('Teks laporan WhatsApp berhasil disalin ke clipboard.', 'info', 3000);
      setShareFeedback('Teks laporan WhatsApp berhasil disalin ke clipboard.');
    }
  };

  if (!open || !payload) return null;

  const progressPct =
    pdfProgress.total > 0 ? Math.round((pdfProgress.done / pdfProgress.total) * 100) : 100;

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title={`Rekap Monitoring Shift ${payload.shift}`}
      icon="check-circle"
      size="lg"
      badge={
        summary.abnormalCount > 0 ? (
          <StatusBadge
            tone="kritis"
            label={`${summary.abnormalCount} Abnormal`}
            icon="triangle-warning"
          />
        ) : (
          <StatusBadge tone="normal" label="Semua Normal" />
        )
      }
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2 w-full">
          <TactileButton
            variant="secondary"
            onClick={onClose}
            className="px-4 py-2.5 text-xs font-semibold"
          >
            Tutup
          </TactileButton>

          <TactileButton
            variant="obsidian"
            onClick={() => void handleDownloadPdfOnly()}
            disabled={pdfGenerating || sharing}
            icon="document"
            iconSize="sm"
            className="px-4 py-2.5 text-xs font-semibold"
          >
            {pdfGenerating ? 'Menyiapkan PDF...' : 'Download PDF Saja'}
          </TactileButton>

          <TactileButton
            variant="emerald"
            onClick={() => void handleShareWhatsApp()}
            disabled={pdfGenerating || sharing}
            icon="arrow-up-right"
            iconVariant="sr"
            iconSize="sm"
            className="px-4 py-2.5 text-xs font-bold"
          >
            {sharing
              ? 'Membuka Share...'
              : pdfGenerating
              ? 'Menyiapkan PDF...'
              : 'Share ke WhatsApp (Teks + PDF)'}
          </TactileButton>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Heading Konfirmasi Utama */}
        <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/30 flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0 mt-0.5">
            <FlaticonIcon name="check-circle" variant="sr" size="lg" className="text-emerald-700 dark:text-emerald-400" />
          </div>
          <div className="space-y-1 min-w-0">
            <p className="text-sm font-bold text-[#0f172a] dark:text-[#f8fafc] leading-snug">{headingText}</p>
            <p className="text-xs text-[#475569] dark:text-slate-400">
              Shift {payload.shift} • Tanggal{' '}
              <strong className="text-slate-700 dark:text-slate-200">{summary.dateStr}</strong> • Waktu Monitoring{' '}
              <strong className="text-amber-800 dark:text-amber-300 font-mono">{summary.timeRangeStr}</strong>
              {payload.mode === 'Test' && (
                <span className="ml-2 inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/40">
                  Mode Latihan
                </span>
              )}
            </p>
            <p className="text-xs text-[#475569] dark:text-slate-400">
              PIC: <strong className="text-slate-700 dark:text-slate-200">{summary.picStr}</strong>
            </p>
          </div>
        </div>

        {/* Badge Peringatan Merah jika ada temuan ABNORMAL */}
        {summary.abnormalCount > 0 ? (
          <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-500/15 border border-red-500/45 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-500/25 border border-red-500/60 text-xs font-bold text-red-700 dark:text-red-300">
                  <FlaticonIcon
                    name="triangle-warning"
                    variant="sr"
                    size="sm"
                    className="text-red-600 dark:text-red-400"
                  />
                  PERINGATAN: {summary.abnormalCount} Temuan ABNORMAL
                </span>
              </div>
              <span className="text-[11px] font-semibold text-red-700 dark:text-red-300">
                Auto-tag eskalasi WA aktif
              </span>
            </div>

            <ul className="space-y-1 max-h-32 overflow-y-auto pr-1 text-xs text-red-900 dark:text-[#FECACA]">
              {summary.abnormalItems.map((it) => (
                <li
                  key={it.itemId}
                  className="flex flex-wrap items-baseline justify-between gap-2 bg-red-100/80 dark:bg-red-950/40 px-2.5 py-1.5 rounded-lg border border-red-300/70 dark:border-red-500/20"
                >
                  <span className="font-semibold">
                    {it.groupName} — {it.name}
                  </span>
                  <span className="font-mono text-[11px]">
                    <strong className="text-red-700 dark:text-red-300">{formatActualValueWithUnit(it, 'OFF')}</strong>{' '}
                    <span className="text-red-700 dark:text-red-200/75">
                      (Std: {formatStandardThreshold(it.minVal, it.maxVal, it.unit)})
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="p-3 rounded-xl bg-emerald-500/[0.07] border border-emerald-500/25 flex items-center justify-between gap-2 text-xs text-emerald-700 dark:text-emerald-300">
            <span className="font-semibold flex items-center gap-1.5">
              <FlaticonIcon name="shield-check" variant="sr" size="sm" />
              Seluruh titik monitoring dalam kondisi NORMAL (tidak ada eskalasi tag WA).
            </span>
            <span className="font-mono tabular-nums text-[11px]">
              {summary.normalCount} Normal
              {summary.offCount > 0 ? ` · ${summary.offCount} OFF` : ''}
            </span>
          </div>
        )}

        {/* Status Pembuatan PDF */}
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-2">
              <FlaticonIcon
                name={pdfGenerating ? 'refresh' : pdfResult ? 'check-circle' : 'document'}
                variant="sr"
                size="sm"
                spin={pdfGenerating}
                className={
                  pdfGenerating
                    ? 'text-amber-700 dark:text-amber-300'
                    : pdfResult
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-[#475569] dark:text-slate-400'
                }
              />
              {pdfGenerating
                ? `Menyiapkan PDF & kompresi foto (${pdfProgress.done}/${pdfProgress.total})...`
                : pdfResult
                ? `PDF siap: ${pdfResult.fileName}`
                : 'Menunggu pembuatan PDF...'}
            </span>
            {pdfResult && (
              <span className="text-[11px] font-mono text-[#475569] dark:text-slate-400 shrink-0">
                {(pdfResult.blob.size / 1024 / 1024).toFixed(2)} MB
              </span>
            )}
          </div>

          {pdfGenerating && (
            <div className="w-full h-1.5 bg-slate-100/80 dark:bg-white/[0.05] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#f59e0b] transition-colors duration-200"
                style={{ width: `${Math.max(12, progressPct)}%` }}
              />
            </div>
          )}

          {pdfError && (
            <p className="text-xs font-semibold text-red-700 dark:text-red-300 flex items-center gap-1.5">
              <FlaticonIcon name="shield-exclamation" variant="sr" size="sm" />
              {pdfError}
            </p>
          )}
        </div>

        {shareFeedback && (
          <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-500/15 border border-sky-400/35 text-xs text-sky-700 dark:text-sky-300 flex items-start gap-2">
            <FlaticonIcon name="check-circle" variant="sr" size="sm" className="text-sky-700 dark:text-sky-400 mt-0.5" />
            <span>{shareFeedback}</span>
          </div>
        )}

        {/* Preview Teks WA (Opsional buka/tutup + Salin Teks) */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220] overflow-hidden">
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-700/60">
            <button
              type="button"
              onClick={() => setShowTextPreview((v) => !v)}
              className="text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-amber-900 dark:hover:text-amber-200 flex items-center gap-1.5 cursor-pointer"
            >
              <FlaticonIcon
                name={showTextPreview ? 'angle-small-down' : 'angle-small-right'}
                size="sm"
              />
              <span>Preview Teks Laporan WhatsApp</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopyTextOnly()}
              className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
            >
              Salin Teks
            </button>
          </div>
          {showTextPreview && (
            <pre className="p-3.5 text-[11px] font-mono text-slate-800 dark:text-[#D4D4D8] whitespace-pre-wrap max-h-56 overflow-y-auto leading-relaxed">
              {waText}
            </pre>
          )}
        </div>
      </div>
    </DraggableModal>
  );
};
