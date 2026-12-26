import React, { useEffect, useMemo, useRef, useState } from 'react';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import {
  buildPmWhatsAppSummaryText,
  copyPmTextToClipboard,
  countPmTemuan,
  formatPmChecklistActualText,
  formatPmChecklistTemuanText,
  formatPmDateDDMMYYYY,
  formatPmEditedAuditLine,
  formatPmTechniciansList,
  formatPmTimeWib,
  generatePmExecutionPdf,
  isPmItemHasTemuan,
  preloadPmSquarePhotosBase64,
  printPmExecutionReportClean,
  sharePmPdfToWhatsApp,
  triggerPmPdfDownload,
  type GeneratedPmPdfResult,
  type PmExecutionReportPayload,
  type PmPdfExportOption,
} from '../../utils/pmExecutionReportPdf';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { openImageLightbox } from '../../components/ui/ImageLightbox';

export interface PmExecutionReportPanelProps {
  payload: PmExecutionReportPayload;
  headingTitle?: string;
  onCloseOrBack?: () => void;
  closeLabel?: string;
  secondaryAction?: React.ReactNode;
  /** Aksi Admin/Super Admin untuk mengedit riwayat PM ini langsung dari Detail Laporan PM */
  onEditHistory?: () => void;
  /** Aksi Admin/Super Admin untuk menghapus riwayat PM ini langsung dari Detail Laporan PM */
  onDeleteHistory?: () => void;
}

export const PmExecutionReportPanel: React.FC<PmExecutionReportPanelProps> = ({
  payload,
  headingTitle = 'Preventive Maintenance Berhasil Disimpan',
  onCloseOrBack,
  closeLabel = 'Selesai & Tutup',
  secondaryAction,
  onEditHistory,
  onDeleteHistory,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const activePic = useShiftSessionStore((s) => s.activePic);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const isAdminLevel = isAdminOrSuper(currentUser?.role);

  const resolvedPrinterName =
    (activePic?.nama && activePic.nama.trim()) ||
    (currentUser?.full_name && currentUser.full_name.trim()) ||
    currentUser?.username ||
    '-';

  // Teknisi wajib hanya share PDF Dengan Foto ke WhatsApp; Admin & Super Admin bebas memilih.
  const [adminWaOption, setAdminWaOption] = useState<PmPdfExportOption>('with_photo');
  const effectiveWaOption: PmPdfExportOption = isAdminLevel ? adminWaOption : 'with_photo';

  const [photoMap, setPhotoMap] = useState<Map<number, string>>(() => new Map());
  const [pdfCache, setPdfCache] = useState<Partial<Record<PmPdfExportOption, GeneratedPmPdfResult>>>(
    {}
  );
  const [preparingOption, setPreparingOption] = useState<PmPdfExportOption | null>(null);
  const [photoProgress, setPhotoProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showWaPreview, setShowWaPreview] = useState(false);
  const [showItemsPreview, setShowItemsPreview] = useState(false);

  const waText = useMemo(() => buildPmWhatsAppSummaryText(payload), [payload]);
  const temuanCount = useMemo(() => countPmTemuan(payload.items), [payload.items]);
  const techStr = useMemo(
    () => formatPmTechniciansList(payload.technicians),
    [payload.technicians]
  );
  const auditLine = useMemo(
    () => formatPmEditedAuditLine(payload.editedByName, payload.editedAtIso),
    [payload.editedByName, payload.editedAtIso]
  );

  const payloadRef = useRef(payload);
  useEffect(() => {
    payloadRef.current = payload;
  }, [payload]);

  const payloadSignature = useMemo(
    () =>
      JSON.stringify({
        id: payload.historyId || '',
        code: payload.historyCode,
        machine: payload.machineName,
        freq: payload.frekuensi,
        tgl: payload.tanggalIso,
        jam: payload.jamPelaksanaan || '',
        shift: payload.shift,
        techs: payload.technicians,
        note: payload.catatanUmum || '',
        quick: Boolean(payload.isQuickMode),
        editedAt: payload.editedAtIso || '',
        items: payload.items.map((it) => [
          it.kode,
          it.pertanyaan,
          it.status,
          it.nilai,
          it.ada_temuan,
          it.catatan,
          it.foto_url,
        ]),
      }),
    [payload]
  );

  // Preload foto 1:1 Base64 & pre-generate PDF di latar belakang (non-blocking agar modal terbuka 0ms)
  useEffect(() => {
    let cancelled = false;
    const snapshot = payloadRef.current;

    const prepare = async () => {
      await Promise.resolve();
      if (cancelled) return;
      setPreparingOption('with_photo');
      setErrorMsg(null);
      setFeedbackMsg(null);
      setPdfCache({});
      try {
        const loadedMap = await preloadPmSquarePhotosBase64(snapshot.items, (done, total) => {
          if (!cancelled) setPhotoProgress({ done, total });
        });
        if (cancelled) return;
        setPhotoMap(loadedMap);

        const withPhotoPdf = await generatePmExecutionPdf(snapshot, 'with_photo', {
          preloadedPhotoMap: loadedMap,
          printedBy: resolvedPrinterName,
        });
        if (cancelled) return;
        setPdfCache({ with_photo: withPhotoPdf });
      } catch (err: unknown) {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Gagal menyiapkan dokumen PDF Preventive Maintenance.'
          );
        }
      } finally {
        if (!cancelled) setPreparingOption(null);
      }
    };

    void prepare();
    return () => {
      cancelled = true;
    };
  }, [payloadSignature, resolvedPrinterName]);

  const ensurePdf = async (option: PmPdfExportOption): Promise<GeneratedPmPdfResult | null> => {
    if (pdfCache[option]) return pdfCache[option]!;
    setPreparingOption(option);
    setErrorMsg(null);
    try {
      let activePhotoMap = photoMap;
      if (option === 'with_photo' && activePhotoMap.size === 0) {
        activePhotoMap = await preloadPmSquarePhotosBase64(payload.items, (done, total) => {
          setPhotoProgress({ done, total });
        });
        setPhotoMap(activePhotoMap);
      }
      const res = await generatePmExecutionPdf(payload, option, {
        preloadedPhotoMap: activePhotoMap,
        printedBy: resolvedPrinterName,
      });
      setPdfCache((prev) => ({ ...prev, [option]: res }));
      return res;
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat file PDF.');
      return null;
    } finally {
      setPreparingOption(null);
    }
  };

  const handleShareWhatsApp = async () => {
    if (busyAction) return;
    setBusyAction('wa');
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const targetOpt = effectiveWaOption;
      const ready = await ensurePdf(targetOpt);
      if (!ready) return;

      const shareRes = await sharePmPdfToWhatsApp({
        pdfBlob: ready.blob,
        fileName: ready.fileName,
        title: `Laporan PM - ${payload.machineName} (${payload.frekuensi})`,
        waText,
      });

      if (shareRes.aborted) {
        setFeedbackMsg(
          'Share dibatalkan. Ringkasan teks laporan sudah disalin ke clipboard Anda.'
        );
        return;
      }

      if (shareRes.method === 'native') {
        const msg =
          'Menu Share terbuka. Teks ringkasan PM juga telah disalin otomatis ke clipboard.';
        setFeedbackMsg(msg);
        showRealtimeToast('Share Bukti PM ke WhatsApp siap dikirim.', 'info', 4000);
      } else {
        const msg = `File "${ready.fileName}" otomatis terunduh & WhatsApp dibuka di tab baru. Silakan lampirkan file PDF yang baru terunduh ke chat/grup tujuan.`;
        setFeedbackMsg(msg);
        showRealtimeToast(
          'PDF terunduh & WhatsApp dibuka. Tinggal lampirkan file PDF tersebut.',
          'info',
          5000
        );
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadPdf = async (option: PmPdfExportOption) => {
    if (busyAction) return;
    setBusyAction(`dl_${option}`);
    setErrorMsg(null);
    try {
      const ready = await ensurePdf(option);
      if (!ready) return;
      triggerPmPdfDownload(ready.blob, ready.fileName);
      const label = option === 'with_photo' ? 'PDF Dengan Foto' : 'PDF Tanpa Foto';
      setFeedbackMsg(`${label} ("${ready.fileName}") berhasil diunduh.`);
      showRealtimeToast(`${label} berhasil diunduh.`, 'info', 3000);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCleanPrint = async (option: PmPdfExportOption) => {
    if (busyAction) return;
    setBusyAction(`print_${option}`);
    setErrorMsg(null);
    try {
      let activePhotoMap = photoMap;
      if (option === 'with_photo' && activePhotoMap.size === 0 && payload.items.length > 0) {
        activePhotoMap = await preloadPmSquarePhotosBase64(payload.items, (done, total) => {
          setPhotoProgress({ done, total });
        });
        setPhotoMap(activePhotoMap);
      }
      await printPmExecutionReportClean({
        payload,
        option,
        photoMap: activePhotoMap,
        printedBy: resolvedPrinterName,
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuka dialog cetak laporan PM.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopySummary = async () => {
    const ok = await copyPmTextToClipboard(waText);
    if (ok) {
      showRealtimeToast('Ringkasan teks PM berhasil disalin ke clipboard.', 'info', 3000);
      setFeedbackMsg('Ringkasan teks PM disalin ke clipboard.');
    }
  };

  const isPreparing = preparingOption !== null;
  const readyWithPhoto = pdfCache.with_photo;

  return (
    <div className="bg-white dark:bg-[#152033] rounded-2xl border border-emerald-500/35 p-4 sm:p-5 space-y-4 shadow-[var(--shadow-luxury-card)]">
      {/* Banner Header Sukses & Ringkasan */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3.5 border-b border-slate-200 dark:border-slate-700/60">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <FlaticonIcon name="check-circle" variant="sr" size="lg" />
          </div>
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm sm:text-base font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                {headingTitle}
              </h2>
              <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-700 dark:text-amber-300">
                {payload.historyCode}
              </span>
            </div>
            <p className="text-xs text-[#475569] dark:text-slate-400">
              <strong className="text-[#0f172a] dark:text-[#f8fafc]">{payload.machineName}</strong>
              {payload.assetCode ? ` (${payload.assetCode})` : ''} · {payload.areaLabel} ·{' '}
              <span className="text-amber-800 dark:text-amber-300 font-medium">
                {payload.frekuensi}
              </span>
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {formatPmDateDDMMYYYY(payload.tanggalIso)} •{' '}
              {formatPmTimeWib(payload.submittedAtIso, payload.jamPelaksanaan)} · {techStr} (Shift{' '}
              {payload.shift})
            </p>
            {auditLine && (
              <p className="inline-flex items-center gap-1.5 text-[11px] text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-500/10 border border-sky-300/60 dark:border-sky-500/30 rounded-lg px-2 py-0.5 mt-1">
                <FlaticonIcon name="edit" size="xs" className="shrink-0" />
                <span>{auditLine}</span>
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {payload.isQuickMode && <StatusBadge tone="info" dot label="Mode Cepat" />}
          <StatusBadge
            tone={temuanCount > 0 ? 'kritis' : 'normal'}
            dot
            label={
              payload.isQuickMode
                ? 'Selesai (Normal)'
                : temuanCount > 0
                  ? `${temuanCount} Temuan`
                  : `0 Temuan (${payload.items.length} Normal)`
            }
          />
          {payload.noWo && <StatusBadge tone="waspada" dot label={`Auto-WO: ${payload.noWo}`} />}
        </div>
      </div>

      {/* Tombol Aksi Khusus Super Admin & Admin pada Detail Laporan PM */}
      {isAdminLevel && (onEditHistory || onDeleteHistory) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-100/90 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 px-3 py-2">
          <span className="text-[11px] font-medium text-[#475569] dark:text-slate-400 flex items-center gap-1.5">
            <FlaticonIcon name="shield-check" variant="sr" size="xs" className="text-amber-700 dark:text-amber-300" />
            <span>Aksi Admin / Super Admin untuk History PM ini</span>
          </span>
          <div className="flex items-center gap-2">
            {onEditHistory && (
              <TactileButton
                variant="secondary"
                onClick={onEditHistory}
                icon="edit"
                className="px-3 py-1.5 text-xs"
              >
                Edit History PM
              </TactileButton>
            )}
            {onDeleteHistory && (
              <TactileButton
                variant="danger"
                onClick={onDeleteHistory}
                icon="trash"
                className="px-3 py-1.5 text-xs"
              >
                Hapus
              </TactileButton>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* BAGIAN UTAMA: SHARE KE WHATSAPP (ATURAN ROLE TEKNISI VS ADMIN)      */}
      {/* =================================================================== */}
      <div className="bg-emerald-500/[0.08] rounded-2xl border border-emerald-500/35 p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1.5">
              <FlaticonIcon name="share" variant="sr" size="xs" />
              {isAdminLevel
                ? 'Share Laporan PDF ke WhatsApp (Opsional — Mode Admin / Super Admin)'
                : 'Langkah Wajib Teknisi — Bukti Sah Preventive Maintenance'}
            </span>
            <p className="text-xs text-slate-700 dark:text-slate-200">
              {isAdminLevel
                ? 'Anda bebas memilih versi PDF Dengan Foto atau Tanpa Foto untuk dibagikan ke WhatsApp, atau cukup Print/Download saja.'
                : 'Klik tombol di bawah untuk membagikan Bukti PM resmi (PDF Landscape + Foto 1:1) beserta ringkasan otomatis langsung ke WhatsApp.'}
            </p>
          </div>

          {isAdminLevel && (
            <div className="inline-flex items-center rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-0.5 text-xs shrink-0">
              <button
                type="button"
                onClick={() => setAdminWaOption('with_photo')}
                className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                  adminWaOption === 'with_photo'
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/45'
                    : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                WA: Dengan Foto
              </button>
              <button
                type="button"
                onClick={() => setAdminWaOption('without_photo')}
                className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                  adminWaOption === 'without_photo'
                    ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                    : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                WA: Tanpa Foto
              </button>
            </div>
          )}
        </div>

        {/* Status Pre-Generate PDF */}
        <div className="bg-slate-50/80 dark:bg-[#0b1220]/80 rounded-xl border border-slate-200 dark:border-slate-700/60 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-slate-700 dark:text-slate-300 flex items-center gap-2">
            <FlaticonIcon
              name={isPreparing ? 'refresh' : 'document'}
              variant="sr"
              size="xs"
              spin={isPreparing}
              className={
                isPreparing
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-emerald-700 dark:text-emerald-400'
              }
            />
            {isPreparing
              ? `Menyiapkan PDF Landscape & foto 1:1 (${photoProgress.done}/${photoProgress.total})...`
              : readyWithPhoto
                ? `Siap dibagikan: ${readyWithPhoto.fileName}`
                : 'Dokumen PDF siap dibuat'}
          </span>
          {readyWithPhoto && (
            <span className="font-mono text-[11px] text-[#475569] dark:text-slate-400 tabular-nums">
              {(readyWithPhoto.blob.size / 1024).toFixed(0)} KB
            </span>
          )}
        </div>

        <TactileButton
          variant="emerald"
          disabled={isPreparing || busyAction !== null}
          onClick={() => void handleShareWhatsApp()}
          icon="share"
          iconVariant="sr"
          className="w-full py-2.5 px-4 text-xs sm:text-sm font-semibold justify-center"
        >
          {busyAction === 'wa'
            ? 'Membuka WhatsApp Share...'
            : isPreparing
              ? 'Menyiapkan Dokumen PDF...'
              : effectiveWaOption === 'with_photo'
                ? 'Share Bukti PM (PDF + Foto) ke WhatsApp'
                : 'Share Laporan PM (PDF Tanpa Foto) ke WhatsApp'}
        </TactileButton>
      </div>

      {/* Feedback / Error Banner */}
      {feedbackMsg && (
        <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-500/15 border border-sky-400/35 text-xs text-sky-700 dark:text-sky-300 flex items-start gap-2">
          <FlaticonIcon
            name="check-circle"
            variant="sr"
            size="sm"
            className="text-sky-700 dark:text-sky-400 mt-0.5 shrink-0"
          />
          <span>{feedbackMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/40 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
          <FlaticonIcon
            name="triangle-warning"
            variant="sr"
            size="sm"
            className="text-red-600 dark:text-red-400 mt-0.5 shrink-0"
          />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* =================================================================== */}
      {/* MENU PRINT & EXPORT PDF — FORMAT TABEL LANDSCAPE (2 OPSI)           */}
      {/* =================================================================== */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-1.5">
          <FlaticonIcon name="print" variant="sr" size="xs" className="text-amber-700 dark:text-amber-300" />
          Print &amp; Export PDF — Format Tabel A4 Landscape (Margin 1 cm • Fit to Width)
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Opsi 1: PDF Dengan Foto */}
          <div className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-3 flex flex-col justify-between">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                  Opsi 1: PDF Dengan Foto
                </span>
                <StatusBadge tone="gold" icon={false} label="Tinggi Baris 5 cm" />
              </div>
              <p className="text-[11px] text-[#475569] dark:text-slate-400 leading-relaxed">
                Kolom:{' '}
                <span className="font-mono text-slate-700 dark:text-slate-200">
                  No | Item Cek | Parameter Standar | Aktual | Temuan &amp; Ket | Foto
                </span>{' '}
                (Foto 1:1 4.4×4.4 cm rata tengah di kolom paling kanan).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <TactileButton
                variant="gold"
                disabled={isPreparing || busyAction !== null}
                onClick={() => void handleDownloadPdf('with_photo')}
                icon="download"
                iconVariant="sr"
                className="flex-1 py-2 px-3 text-xs justify-center"
              >
                {busyAction === 'dl_with_photo' ? 'Mengunduh...' : 'Download PDF + Foto'}
              </TactileButton>
              <TactileButton
                variant="obsidian"
                disabled={isPreparing || busyAction !== null}
                onClick={() => void handleCleanPrint('with_photo')}
                icon="print"
                className="py-2 px-3 text-xs"
              >
                {busyAction === 'print_with_photo' ? 'Mencetak...' : 'Print'}
              </TactileButton>
            </div>
          </div>

          {/* Opsi 2: PDF Tanpa Foto */}
          <div className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-3 flex flex-col justify-between">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                  Opsi 2: PDF Tanpa Foto
                </span>
                <StatusBadge tone="neutral" icon={false} label="Hemat Kertas" />
              </div>
              <p className="text-[11px] text-[#475569] dark:text-slate-400 leading-relaxed">
                Kolom:{' '}
                <span className="font-mono text-slate-700 dark:text-slate-200">
                  No | Item Cek | Parameter Standar | Aktual | Temuan &amp; Ket
                </span>{' '}
                (tanpa kolom Foto, tinggi baris otomatis menyesuaikan teks).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <TactileButton
                variant="obsidian"
                disabled={isPreparing || busyAction !== null}
                onClick={() => void handleDownloadPdf('without_photo')}
                icon="download"
                className="flex-1 py-2 px-3 text-xs justify-center"
              >
                {busyAction === 'dl_without_photo' ? 'Mengunduh...' : 'Download PDF Tanpa Foto'}
              </TactileButton>
              <TactileButton
                variant="obsidian"
                disabled={isPreparing || busyAction !== null}
                onClick={() => void handleCleanPrint('without_photo')}
                icon="print"
                className="py-2 px-3 text-xs"
              >
                {busyAction === 'print_without_photo' ? 'Mencetak...' : 'Print'}
              </TactileButton>
            </div>
          </div>
        </div>
      </div>

      {/* Ringkasan Detail Checklist / Catatan Umum (Collapse-able, 100% Ikuti Tema) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220] overflow-hidden">
        <button
          type="button"
          onClick={() => setShowItemsPreview((v) => !v)}
          className="w-full flex items-center justify-between px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-amber-800 dark:hover:text-amber-300 cursor-pointer"
        >
          <span className="flex items-center gap-1.5">
            <FlaticonIcon
              name={showItemsPreview ? 'angle-small-down' : 'angle-small-right'}
              size="sm"
            />
            <span>
              Rincian Pemeriksaan (
              {payload.isQuickMode ? 'Mode Cepat' : `${payload.items.length} Item Checklist`})
            </span>
          </span>
          <span className="text-[11px] font-normal text-[#475569] dark:text-slate-400">
            {showItemsPreview ? 'Sembunyikan' : 'Lihat Detail'}
          </span>
        </button>

        {showItemsPreview && (
          <div className="border-t border-slate-200 dark:border-slate-700/60 p-3 space-y-2 max-h-64 overflow-y-auto lenis-scroller">
            {payload.isQuickMode && payload.items.length === 0 ? (
              <p className="text-xs text-[#475569] dark:text-slate-300">
                Diselesaikan melalui Mode Cepat (tanpa rincian item checklist).
                {payload.catatanUmum?.trim() ? ` Catatan: ${payload.catatanUmum.trim()}` : ''}
              </p>
            ) : (
              payload.items.map((item, idx) => {
                const hasTemuan = isPmItemHasTemuan(item);
                const temuanStr = formatPmChecklistTemuanText(item);
                return (
                  <div
                    key={`${item.kode}-${idx}`}
                    className="rounded-lg bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 px-3 py-2 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                        {idx + 1}. {item.pertanyaan}
                      </p>
                      <p className="text-[11px] text-[#475569] dark:text-slate-400">
                        Aktual:{' '}
                        <strong
                          className={
                            String(item.status || '').toUpperCase() === 'NG'
                              ? 'text-red-700 dark:text-red-300'
                              : 'text-emerald-700 dark:text-emerald-300'
                          }
                        >
                          {formatPmChecklistActualText(item)}
                        </strong>
                        {temuanStr !== '-' && (
                          <>
                            {' · '}
                            <span
                              className={
                                hasTemuan
                                  ? 'text-red-700 dark:text-red-300 font-medium'
                                  : 'text-slate-700 dark:text-slate-300'
                              }
                            >
                              {temuanStr}
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                    {item.foto_url && (
                      <button
                        type="button"
                        onClick={() =>
                          openImageLightbox({
                            url: item.foto_url || '',
                            alt: item.pertanyaan,
                            caption: `Item #${idx + 1} · ${item.pertanyaan}`,
                          })
                        }
                        className="w-11 h-11 rounded-md overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0 cursor-zoom-in"
                      >
                        <img
                          src={item.foto_url}
                          alt={`Foto item ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    )}
                  </div>
                );
              })
            )}
            {!payload.isQuickMode && payload.catatanUmum?.trim() && (
              <div className="text-[11px] text-[#475569] dark:text-slate-300 pt-1 border-t border-slate-200 dark:border-slate-700/60">
                <strong>Catatan Umum:</strong> {payload.catatanUmum.trim()}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Preview Teks Ringkasan WhatsApp */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220] overflow-hidden">
        <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-200 dark:border-slate-700/60">
          <button
            type="button"
            onClick={() => setShowWaPreview((v) => !v)}
            className="text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-amber-900 dark:hover:text-amber-200 flex items-center gap-1.5 cursor-pointer"
          >
            <FlaticonIcon
              name={showWaPreview ? 'angle-small-down' : 'angle-small-right'}
              size="sm"
            />
            <span>Preview Teks Ringkasan WhatsApp</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopySummary()}
            className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
          >
            Salin Ringkasan
          </button>
        </div>
        {showWaPreview && (
          <pre className="p-3.5 text-[11px] font-mono text-slate-800 dark:text-[#D4D4D8] whitespace-pre-wrap max-h-48 overflow-y-auto leading-relaxed">
            {waText}
          </pre>
        )}
      </div>

      {/* Tombol Navigasi Bawah */}
      {(onCloseOrBack || secondaryAction) && (
        <div className="pt-2 border-t border-slate-200 dark:border-slate-700/60 flex flex-wrap items-center justify-end gap-2">
          {secondaryAction}
          {onCloseOrBack && (
            <TactileButton
              variant="secondary"
              onClick={onCloseOrBack}
              icon="cross-small"
              className="px-4 py-2 text-xs"
            >
              {closeLabel}
            </TactileButton>
          )}
        </div>
      )}
    </div>
  );
};

export interface PmExecutionReportModalProps {
  open: boolean;
  onClose: () => void;
  payload: PmExecutionReportPayload | null;
  title?: string;
  onEditHistory?: () => void;
  onDeleteHistory?: () => void;
}

export const PmExecutionReportModal: React.FC<PmExecutionReportModalProps> = ({
  open,
  onClose,
  payload,
  title = 'Cetak, Export PDF & Share Laporan PM',
  onEditHistory,
  onDeleteHistory,
}) => {
  if (!open || !payload) return null;

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title={`${title} · ${payload.historyCode}`}
      icon="print"
      size="lg"
    >
      <PmExecutionReportPanel
        payload={payload}
        headingTitle={`Laporan PM · ${payload.machineName}`}
        onCloseOrBack={onClose}
        closeLabel="Tutup"
        onEditHistory={onEditHistory}
        onDeleteHistory={onDeleteHistory}
      />
    </DraggableModal>
  );
};
