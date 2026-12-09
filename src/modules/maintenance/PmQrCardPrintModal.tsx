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
    void generateQrDataUrl(publicLink, 340).then((url) => {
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

  const publicLink = buildPublicPmQrUrl(record.kode);
  const periodeLabel =
    record.periode_type === 'semua_bulan' || !record.bulan || !record.tahun
      ? 'Semua Bulan (Interaktif)'
      : `${MONTH_NAMES_ID[record.bulan - 1]} ${record.tahun}`;
  const locationText =
    record.area_label && record.area_label !== 'Semua Area / Ruangan'
      ? `${record.lokasi} · ${record.area_label}`
      : record.lokasi;

  const content = (
    <div
      className="qr-print-portal-root fixed inset-0 z-[120] bg-black/80 backdrop-blur-xs flex flex-col overflow-hidden"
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
            size: A5 portrait;
            margin: 10mm;
          }
        }
      `}</style>

      {/* Toolbar Preview (No Print) */}
      <div className="no-print bg-[#0E1117] border-b border-white/[0.08] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/35 text-[#F3DC99] flex items-center justify-center shrink-0">
            <FlaticonIcon name="qrcode" variant="sr" size="md" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[#F8FAFC] truncate">
              Cetak Kartu QR — {record.nama}
            </h3>
            <p className="text-[11px] text-[#A1A1AA] font-mono truncate">{publicLink}</p>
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
      <div className="qr-print-scroll-body flex-1 overflow-y-auto p-6 flex items-center justify-center">
        <div className="print-sheet-white bg-white text-black w-full max-w-[115mm] border-2 border-black rounded-xl p-6 text-center space-y-4 shadow-2xl">
          <div className="border-b-2 border-black pb-3 space-y-0.5">
            <p className="text-[8pt] font-bold uppercase tracking-wider text-slate-700">
              PT LAUKITA BERSAMA INDONESIA — MAINTENANCE
            </p>
            <h1 className="text-[13pt] font-bold text-black leading-snug">
              QR MONITORING JADWAL PM
            </h1>
          </div>

          <div className="space-y-1">
            <h2 className="text-[12pt] font-bold text-black">{record.nama}</h2>
            <p className="text-[9pt] text-slate-700 font-medium">{locationText}</p>
            <p className="text-[8.5pt] text-slate-600">
              Periode: <strong className="text-black">{periodeLabel}</strong> · Mode:{' '}
              <strong className="text-black">
                {record.mode === 'rencana' ? 'Rencana (P)' : 'Lengkap (P/D/PD/!)'}
              </strong>
            </p>
          </div>

          <div className="inline-flex flex-col items-center border-2 border-black rounded-xl p-3 bg-white">
            {qrUrl ? (
              <img
                src={qrUrl}
                alt={`QR Code ${record.nama}`}
                className="w-[56mm] h-[56mm] object-contain"
              />
            ) : (
              <SkeletonBlock className="w-52 h-52" />
            )}
            <span className="mt-2 font-mono text-[9pt] font-bold tracking-wider text-black">
              {record.kode}
            </span>
          </div>

          <div className="pt-2 border-t border-slate-300 space-y-1">
            <p className="text-[8.5pt] font-semibold text-black">
              Scan kamera HP untuk memantau Jadwal Bulanan PM (Read-Only)
            </p>
            <p className="text-[7pt] font-mono text-slate-600 break-all">{publicLink}</p>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
