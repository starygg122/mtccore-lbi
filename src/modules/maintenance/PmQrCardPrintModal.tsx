import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { generateQrDataUrl } from '../../lib/qrUtils';
import { buildPublicPmQrUrl, type PmQrMonitorRecord } from '../../hooks/usePmQrQueries';
import { MONTH_NAMES_ID } from '../../utils/pmScheduleEngine';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SkeletonBlock } from '../../components/ui/SkeletonShimmer';

interface PmQrCardPrintModalProps {
  record: PmQrMonitorRecord | null;
  onClose: () => void;
}

export const PmQrCardPrintModal: React.FC<PmQrCardPrintModalProps> = ({ record, onClose }) => {
  const [qrData, setQrData] = useState<{ kode: string; url: string } | null>(null);

  useEffect(() => {
    if (!record) return;
    document.body.classList.add('printing-qr-sheet');
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);

    let active = true;
    const targetKode = record.kode;
    const publicLink = buildPublicPmQrUrl(targetKode);
    void generateQrDataUrl(publicLink, 640).then((url) => {
      if (active) setQrData({ kode: targetKode, url });
    });

    return () => {
      active = false;
      document.body.classList.remove('printing-qr-sheet');
      window.removeEventListener('keydown', handleKey);
    };
  }, [record, onClose]);

  if (!record) return null;

  const qrUrl = qrData?.kode === record.kode ? qrData.url : '';

  const periodeLabel =
    record.periode_type === 'semua_bulan' || !record.bulan || !record.tahun
      ? 'Semua Bulan'
      : `${MONTH_NAMES_ID[record.bulan - 1] ?? ''} ${record.tahun}`.trim();
  const baseLocation =
    !record.lokasi || record.lokasi.toLowerCase().startsWith('semua lokasi')
      ? 'Semua lokasi'
      : record.lokasi;
  const locationText =
    record.area_label && record.area_label !== 'Semua Area / Ruangan'
      ? `${baseLocation} · ${record.area_label}`
      : baseLocation;
  const modeLabel =
    record.mode === 'rencana' ? 'Rencana saja (P)' : 'Lengkap (P / D / PD)';

  const content = (
    <div
      className="qr-print-portal-root fixed inset-0 z-[1050] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`Cetak QR ${record.nama}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <style>{`
        @media print {
          @page {
            size: auto;
            margin: 12mm;
            background: #ffffff;
          }

          .pm-qr-print-card {
            width: 100% !important;
            height: auto !important;
            min-height: 95vh !important;
            max-width: none !important;
            display: flex !important;
            flex-direction: column !important;
            justify-content: space-between !important;
            align-items: center !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
            box-sizing: border-box !important;
            padding: 8mm 10mm !important;
            margin: 0 !important;
            border: none !important;
            box-shadow: none !important;
            border-radius: 0 !important;
            background: #ffffff !important;
            color: #000000 !important;
          }

          .pm-qr-print-title {
            font-size: 20pt !important;
            line-height: 1.2 !important;
          }

          .pm-qr-print-subtitle {
            font-size: 15pt !important;
            line-height: 1.3 !important;
            margin-top: 2mm !important;
          }

          .pm-qr-print-center {
            gap: 6mm !important;
          }

          .pm-qr-print-image {
            width: min(105mm, 65vw, 46vh) !important;
            height: min(105mm, 65vw, 46vh) !important;
          }

          .pm-qr-print-meta {
            font-size: 11.5pt !important;
            line-height: 1.65 !important;
          }

          .pm-qr-print-footer-wrap {
            padding-top: 4mm !important;
          }

          .pm-qr-print-footer {
            font-size: 9.5pt !important;
            line-height: 1.4 !important;
          }
        }
      `}</style>

      {/* Toolbar Preview (No Print) */}
      <div className="no-print bg-white dark:bg-[#152033] border-b border-slate-200 dark:border-slate-700/60 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
            <FlaticonIcon name="qrcode" variant="sr" size="md" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
              Cetak Kartu QR — {record.nama}
            </h3>
            <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate">
              Monitoring Jadwal PM
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <TactileButton
            variant="secondary"
            onClick={onClose}
            icon="cross-small"
            className="px-3.5 py-2 text-xs"
          >
            Tutup
          </TactileButton>
          <TactileButton
            variant="gold"
            onClick={() => window.print()}
            icon="print"
            iconVariant="sr"
            className="px-4 py-2 text-xs"
          >
            Cetak Stiker / Kartu QR
          </TactileButton>
        </div>
      </div>

      {/* White-Paper Printable Card */}
      <div className="qr-print-scroll-body flex-1 overflow-y-auto p-4 sm:p-6 flex justify-center">
        <div className="print-sheet-white pm-qr-print-card bg-white text-black w-auto h-auto max-w-[min(92vw,460px)] rounded-xl px-7 py-7 sm:px-10 sm:py-8 shadow-2xl flex flex-col justify-between items-center text-center gap-6 my-auto">
          <div className="w-full text-center">
            <h1 className="pm-qr-print-title text-lg sm:text-xl font-bold uppercase tracking-wide text-black leading-snug">
              MONITORING JADWAL PM
            </h1>
            <h2 className="pm-qr-print-subtitle text-base sm:text-lg font-bold text-black mt-1 leading-snug break-words">
              {record.nama}
            </h2>
          </div>

          <div className="pm-qr-print-center w-full flex flex-col items-center justify-center gap-5">
            {qrUrl ? (
              <img
                src={qrUrl}
                alt={`QR Code ${record.nama}`}
                className="pm-qr-print-image w-56 h-56 sm:w-64 sm:h-64 max-w-full aspect-square object-contain block"
              />
            ) : (
              <SkeletonBlock className="pm-qr-print-image w-56 h-56 sm:w-64 sm:h-64" />
            )}

            <div className="pm-qr-print-meta text-center text-xs sm:text-sm text-black space-y-1 leading-relaxed">
              <p>
                <strong className="font-bold">Periode:</strong> {periodeLabel}
              </p>
              <p>
                <strong className="font-bold">Lokasi:</strong> {locationText}
              </p>
              <p>
                <strong className="font-bold">Tampilan:</strong> {modeLabel}
              </p>
            </div>
          </div>

          <div className="pm-qr-print-footer-wrap w-full pt-3.5 border-t border-slate-300 text-center">
            <p className="pm-qr-print-footer text-[11px] sm:text-xs text-slate-700 leading-snug">
              Scan dengan kamera HP untuk melihat jadwal PM. Hanya tampilan, tidak bisa mengubah data.
            </p>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
