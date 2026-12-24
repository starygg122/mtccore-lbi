import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import {
  buildPmWhatsAppSummaryText,
  copyPmTextToClipboard,
  countPmTemuan,
  formatPmChecklistActualText,
  formatPmChecklistStandarText,
  formatPmChecklistTemuanText,
  formatPmDateDDMMYYYY,
  formatPmTechniciansList,
  formatPmTimeWib,
  generatePmExecutionPdf,
  isPmItemHasTemuan,
  preloadPmSquarePhotosBase64,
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
import { PrintHeader, triggerAutoLightPrint } from '../../components/ui/PrintHeader';

interface PmLandscapeBrowserPrintSheetProps {
  open: boolean;
  option: PmPdfExportOption;
  payload: PmExecutionReportPayload;
  photoMap: Map<number, string>;
  onClose: () => void;
}

const PmLandscapeBrowserPrintSheet: React.FC<PmLandscapeBrowserPrintSheetProps> = ({
  open,
  option,
  payload,
  photoMap,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    document.body.classList.add('printing-qr-sheet');
    const timer = window.setTimeout(() => {
      triggerAutoLightPrint();
    }, 220);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.clearTimeout(timer);
      document.body.classList.remove('printing-qr-sheet');
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const withPhoto = option === 'with_photo';
  const ddmmyyyy = formatPmDateDDMMYYYY(payload.tanggalIso);
  const wibTime = formatPmTimeWib(payload.submittedAtIso, payload.jamPelaksanaan);
  const techStr = formatPmTechniciansList(payload.technicians);
  const temuanCount = countPmTemuan(payload.items);

  return createPortal(
    <div className="qr-print-portal-root fixed inset-0 z-[130] bg-slate-900/45 dark:bg-black/75 overflow-y-auto p-3 sm:p-6">
      <style>{`
        @media print {
          @page {
            size: A4 landscape;
            margin: 10mm;
          }
          .pm-print-table {
            width: 100% !important;
            table-layout: fixed !important;
            border-collapse: collapse !important;
          }
          .pm-print-table thead {
            display: table-header-group !important;
          }
          .pm-print-table tr {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          .pm-print-row-photo {
            height: 50mm !important;
            min-height: 50mm !important;
          }
          .pm-print-row-nophoto {
            height: auto !important;
          }
          .pm-print-photo-img {
            width: 44mm !important;
            height: 44mm !important;
            aspect-ratio: 1 / 1 !important;
            object-fit: cover !important;
            display: block !important;
            margin: 0 auto !important;
          }
        }
      `}</style>

      {/* Toolbar Preview (tidak ikut tercetak) */}
      <div className="no-print max-w-[285mm] mx-auto mb-3 bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#0f172a] dark:text-[#f8fafc]">
        <div className="flex items-center gap-2">
          <FlaticonIcon name="print" variant="sr" size="sm" className="text-amber-700 dark:text-amber-300" />
          <span className="font-semibold">
            Preview Cetak A4 Landscape ({withPhoto ? 'Dengan Foto • Tinggi Baris 5 cm' : 'Tanpa Foto • Tinggi Otomatis'})
          </span>
        </div>
        <div className="flex items-center gap-2">
          <TactileButton
            variant="gold"
            onClick={() => triggerAutoLightPrint()}
            icon="print"
            iconVariant="sr"
            className="px-3.5 py-1.5 text-xs"
          >
            Cetak Sekarang
          </TactileButton>
          <TactileButton
            variant="secondary"
            onClick={onClose}
            icon="cross-small"
            className="px-3 py-1.5 text-xs"
          >
            Tutup Preview
          </TactileButton>
        </div>
      </div>

      {/* Lembar Kertas Putih A4 Landscape (Lebar bersih 277mm di atas A4 297mm margin 10mm) */}
      <div className="qr-print-scroll-body">
        <div className="print-sheet-white print-sheet-fluid bg-white text-slate-900 max-w-[277mm] mx-auto p-4 sm:p-5 rounded-lg shadow-xl">
          {/* Header Dokumen Standar */}
          <PrintHeader
            showInPreview
            title="LAPORAN PREVENTIVE MAINTENANCE"
            formNo={payload.historyCode || 'FR.PMT.PM'}
            filterInfo={`${payload.machineName} · ${payload.frekuensi} · Shift ${payload.shift}${payload.isQuickMode ? ' · Mode Cepat' : ''}`}
          />

          <div className="grid grid-cols-3 gap-3 border border-slate-300 bg-slate-50 rounded-md px-3 py-2 mb-3 text-[11px] text-slate-800">
            <div className="space-y-0.5">
              <div>
                <strong className="text-slate-600">Mesin / Aset:</strong>{' '}
                <span className="font-semibold text-slate-950">
                  {payload.machineName}
                  {payload.assetCode ? ` (${payload.assetCode})` : ''}
                </span>
              </div>
              <div>
                <strong className="text-slate-600">Area / Lokasi:</strong>{' '}
                <span>{payload.areaLabel || '-'}</span>
              </div>
            </div>

            <div className="space-y-0.5">
              <div>
                <strong className="text-slate-600">Frekuensi PM:</strong>{' '}
                <span className="font-semibold">{payload.frekuensi}</span>
              </div>
              <div>
                <strong className="text-slate-600">Tanggal &amp; Jam:</strong>{' '}
                <span className="tabular-nums">
                  {ddmmyyyy} • {wibTime}
                </span>
              </div>
            </div>

            <div className="space-y-0.5">
              <div>
                <strong className="text-slate-600">Teknisi &amp; Shift:</strong>{' '}
                <span>
                  {techStr} (Shift {payload.shift})
                </span>
              </div>
              <div>
                <strong className="text-slate-600">Ringkasan:</strong>{' '}
                {payload.isQuickMode ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="font-bold text-emerald-700">Selesai (Normal)</span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-100 border border-sky-300 text-sky-800 font-bold text-[10px]">
                      Mode Cepat
                    </span>
                  </span>
                ) : (
                  <span
                    className={
                      temuanCount > 0 ? 'font-bold text-red-700' : 'font-bold text-emerald-700'
                    }
                  >
                    {temuanCount > 0
                      ? `${temuanCount} Temuan${payload.noWo ? ` (WO: ${payload.noWo})` : ''}`
                      : '0 Temuan (Semua Normal)'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {payload.isQuickMode && payload.items.length === 0 ? (
            <div className="border border-slate-300 rounded-md p-4 bg-white space-y-2 text-[11px] text-slate-800">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-sky-100 border border-sky-300 text-sky-900 font-bold">
                  Mode Cepat
                </span>
                <span className="font-semibold text-slate-900">
                  Item checklist PM mesin ini sedang nonaktif.
                </span>
              </div>
              <p className="text-slate-700">
                Pelaksanaan PM diselesaikan melalui konfirmasi Shift ({payload.shift}) dan Pelaksana ({techStr}).
              </p>
              {payload.catatanUmum?.trim() && (
                <div className="pt-2 border-t border-slate-200">
                  <strong className="text-slate-600">Catatan Singkat:</strong>{' '}
                  <span className="text-slate-900">{payload.catatanUmum.trim()}</span>
                </div>
              )}
            </div>
          ) : (
          /* Tabel Laporan Landscape Fit-to-Width */
          <table className="pm-print-table w-full table-fixed border-collapse text-[11px] text-slate-900">
            <thead>
              <tr className="bg-slate-900 text-white">
                <th
                  style={{ width: withPhoto ? '4%' : '4.5%' }}
                  className="border border-slate-400 px-1.5 py-2 text-center font-bold"
                >
                  No
                </th>
                <th
                  style={{ width: withPhoto ? '22.4%' : '28.2%' }}
                  className="border border-slate-400 px-2 py-2 text-left font-bold"
                >
                  Item Cek
                </th>
                <th
                  style={{ width: withPhoto ? '22.4%' : '28.2%' }}
                  className="border border-slate-400 px-2 py-2 text-left font-bold"
                >
                  Parameter Standar / Kriteria OK
                </th>
                <th
                  style={{ width: withPhoto ? '11.6%' : '13.4%' }}
                  className="border border-slate-400 px-2 py-2 text-center font-bold"
                >
                  Aktual
                </th>
                <th
                  style={{ width: withPhoto ? '21.6%' : '25.7%' }}
                  className="border border-slate-400 px-2 py-2 text-left font-bold"
                >
                  Temuan &amp; Keterangan
                </th>
                {withPhoto && (
                  <th
                    style={{ width: '18%' }}
                    className="border border-slate-400 px-1.5 py-2 text-center font-bold"
                  >
                    Foto
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {payload.items.map((item, idx) => {
                const hasTemuan = isPmItemHasTemuan(item);
                const temuanStr = formatPmChecklistTemuanText(item);
                const aktualStr = formatPmChecklistActualText(item);
                const standarStr = formatPmChecklistStandarText(item);
                const photoSrc = photoMap.get(idx) || item.foto_url || '';

                return (
                  <tr
                    key={`${item.kode}-${idx}`}
                    className={withPhoto ? 'pm-print-row-photo' : 'pm-print-row-nophoto'}
                    style={withPhoto ? { height: '50mm', minHeight: '50mm' } : undefined}
                  >
                    <td className="border border-slate-300 px-1.5 py-1.5 text-center align-middle tabular-nums font-medium">
                      {idx + 1}
                    </td>
                    <td className="border border-slate-300 px-2 py-1.5 align-middle break-words font-medium">
                      {item.pertanyaan}
                    </td>
                    <td className="border border-slate-300 px-2 py-1.5 align-middle break-words text-slate-700">
                      {standarStr}
                    </td>
                    <td
                      className={`border border-slate-300 px-2 py-1.5 text-center align-middle font-bold break-words ${
                        String(item.status || '').toUpperCase() === 'NG'
                          ? 'text-red-700 bg-red-50'
                          : 'text-emerald-800'
                      }`}
                    >
                      {aktualStr}
                    </td>
                    <td
                      className={`border border-slate-300 px-2 py-1.5 align-middle break-words ${
                        temuanStr === '-'
                          ? 'text-center text-slate-500'
                          : hasTemuan
                            ? 'text-red-700 bg-red-50 font-semibold'
                            : 'text-slate-800'
                      }`}
                    >
                      {temuanStr}
                    </td>
                    {withPhoto && (
                      <td className="border border-slate-300 p-1 text-center align-middle">
                        {photoSrc ? (
                          <img
                            src={photoSrc}
                            alt={`Foto item ${idx + 1}`}
                            className="pm-print-photo-img mx-auto border border-slate-300"
                            style={{
                              width: '44mm',
                              height: '44mm',
                              objectFit: 'cover',
                              aspectRatio: '1 / 1',
                            }}
                          />
                        ) : (
                          <span className="text-slate-400 italic text-[10px]">-</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export interface PmExecutionReportPanelProps {
  payload: PmExecutionReportPayload;
  headingTitle?: string;
  onCloseOrBack?: () => void;
  closeLabel?: string;
  secondaryAction?: React.ReactNode;
}

export const PmExecutionReportPanel: React.FC<PmExecutionReportPanelProps> = ({
  payload,
  headingTitle = 'Preventive Maintenance Berhasil Disimpan',
  onCloseOrBack,
  closeLabel = 'Selesai & Tutup',
  secondaryAction,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const isAdminLevel = isAdminOrSuper(currentUser?.role);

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
  const [browserPrintOption, setBrowserPrintOption] = useState<PmPdfExportOption | null>(null);

  const waText = useMemo(() => buildPmWhatsAppSummaryText(payload), [payload]);
  const temuanCount = useMemo(() => countPmTemuan(payload.items), [payload.items]);
  const techStr = useMemo(
    () => formatPmTechniciansList(payload.technicians),
    [payload.technicians]
  );

  // Preload foto 1:1 Base64 & pre-generate PDF Dengan Foto saat panel tampil agar klik Share WA di HP langsung tereksekusi dalam user gesture aktif
  useEffect(() => {
    let cancelled = false;

    const prepare = async () => {
      await Promise.resolve();
      if (cancelled) return;
      setPreparingOption('with_photo');
      setErrorMsg(null);
      setFeedbackMsg(null);
      setPdfCache({});
      try {
        const loadedMap = await preloadPmSquarePhotosBase64(payload.items, (done, total) => {
          if (!cancelled) setPhotoProgress({ done, total });
        });
        if (cancelled) return;
        setPhotoMap(loadedMap);

        const withPhotoPdf = await generatePmExecutionPdf(payload, 'with_photo', {
          preloadedPhotoMap: loadedMap,
        });
        if (cancelled) return;
        setPdfCache({ with_photo: withPhotoPdf });
      } catch (err: unknown) {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Gagal menyiapkan dokumen PDF Preventive Maintenance.'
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
  }, [payload]);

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

  const handleOpenBrowserPrint = async (option: PmPdfExportOption) => {
    if (busyAction) return;
    if (option === 'with_photo' && photoMap.size === 0) {
      setBusyAction('print_prep');
      try {
        const loaded = await preloadPmSquarePhotosBase64(payload.items, (done, total) => {
          setPhotoProgress({ done, total });
        });
        setPhotoMap(loaded);
      } finally {
        setBusyAction(null);
      }
    }
    setBrowserPrintOption(option);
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
    <div className="bg-white dark:bg-[#152033] rounded-2xl border border-emerald-500/35 p-4 sm:p-6 space-y-5 shadow-[var(--shadow-luxury-card)]">
      {/* Banner Header Sukses & Ringkasan */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-700/60">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <FlaticonIcon name="check-circle" variant="sr" size="xl" />
          </div>
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                {headingTitle}
              </h2>
              <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-700 dark:text-amber-300">
                {payload.historyCode}
              </span>
            </div>
            <p className="text-xs text-[#475569] dark:text-slate-400">
              <strong className="text-[#0f172a] dark:text-[#f8fafc]">{payload.machineName}</strong>
              {payload.assetCode ? ` (${payload.assetCode})` : ''} · {payload.areaLabel} ·{' '}
              <span className="text-amber-800 dark:text-amber-300 font-medium">{payload.frekuensi}</span>
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {formatPmDateDDMMYYYY(payload.tanggalIso)} •{' '}
              {formatPmTimeWib(payload.submittedAtIso, payload.jamPelaksanaan)} · {techStr} (Shift{' '}
              {payload.shift})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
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

          {/* Pilihan Versi Share WA Khusus Admin & Super Admin */}
          {isAdminLevel && (
            <div className="inline-flex items-center rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-0.5 text-xs shrink-0">
              <button
                type="button"
                onClick={() => setAdminWaOption('with_photo')}
                className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer transition-colors ${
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
                className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer transition-colors ${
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
              className={isPreparing ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400'}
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
          className="w-full py-3 px-4 text-xs sm:text-sm font-semibold justify-center"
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
          <FlaticonIcon name="check-circle" variant="sr" size="sm" className="text-sky-700 dark:text-sky-400 mt-0.5 shrink-0" />
          <span>{feedbackMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/40 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
          <FlaticonIcon name="triangle-warning" variant="sr" size="sm" className="text-red-600 dark:text-red-400 mt-0.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* =================================================================== */}
      {/* MENU PRINT & EXPORT PDF — FORMAT TABEL LANDSCAPE (2 OPSI)           */}
      {/* =================================================================== */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-1.5">
            <FlaticonIcon name="print" variant="sr" size="xs" className="text-amber-700 dark:text-amber-300" />
            Print &amp; Export PDF — Format Tabel A4 Landscape (Margin 1 cm • Fit to Width)
          </h3>
        </div>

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
                Kolom: <span className="font-mono text-slate-700 dark:text-slate-200">No | Item Cek | Parameter Standar | Aktual | Temuan &amp; Ket | Foto</span> (Foto 1:1 4.4×4.4 cm rata tengah di kolom paling kanan).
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
                onClick={() => void handleOpenBrowserPrint('with_photo')}
                icon="print"
                className="py-2 px-3 text-xs"
              >
                Print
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
                Kolom: <span className="font-mono text-slate-700 dark:text-slate-200">No | Item Cek | Parameter Standar | Aktual | Temuan &amp; Ket</span> (tanpa kolom Foto, tinggi baris otomatis menyesuaikan teks).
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
                onClick={() => void handleOpenBrowserPrint('without_photo')}
                icon="print"
                className="py-2 px-3 text-xs"
              >
                Print
              </TactileButton>
            </div>
          </div>
        </div>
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
              name={showWaPreview ? 'angle-small-down' : 'angle-small-up'}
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

      {/* Portal Print Sheet A4 Landscape */}
      <PmLandscapeBrowserPrintSheet
        open={browserPrintOption !== null}
        option={browserPrintOption || 'with_photo'}
        payload={payload}
        photoMap={photoMap}
        onClose={() => setBrowserPrintOption(null)}
      />
    </div>
  );
};

export interface PmExecutionReportModalProps {
  open: boolean;
  onClose: () => void;
  payload: PmExecutionReportPayload | null;
  title?: string;
}

export const PmExecutionReportModal: React.FC<PmExecutionReportModalProps> = ({
  open,
  onClose,
  payload,
  title = 'Cetak, Export PDF & Share Laporan PM',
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
      />
    </DraggableModal>
  );
};
