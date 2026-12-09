import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { generateQrDataUrl } from '../../lib/qrUtils';
import { useLogQrPrint } from '../../hooks/useMasterDatabaseQueries';
import { PmPlanRecord } from '../../hooks/useMaintenanceQueries';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SkeletonBlock } from '../../components/ui/SkeletonShimmer';

interface PmScheduleQrPrintModalProps {
  open: boolean;
  onClose: () => void;
  periodeLabel: string;
  lokasiFilter: string;
  plans: PmPlanRecord[];
}

export const PmScheduleQrPrintModal: React.FC<PmScheduleQrPrintModalProps> = ({
  open,
  onClose,
  periodeLabel,
  lokasiFilter,
  plans,
}) => {
  const logPrint = useLogQrPrint();
  const [qrUrl, setQrUrl] = useState<string>('');
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('printing-qr-sheet');
    return () => {
      document.body.classList.remove('printing-qr-sheet');
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://mtccore.lbi';
    const payload = `${origin}/?pm=${encodeURIComponent(periodeLabel)}&lokasi=${encodeURIComponent(lokasiFilter)}`;
    void generateQrDataUrl(payload, 220).then((url) => {
      if (active) setQrUrl(url);
    });
    return () => {
      active = false;
    };
  }, [open, periodeLabel, lokasiFilter]);

  if (!open) return null;

  const handlePrint = async () => {
    if (printing) return;
    setPrinting(true);
    try {
      await logPrint.mutateAsync({
        labelType: 'PM_A4',
        items: [
          {
            item_code: `PM-${periodeLabel}`,
            item_name: `Jadwal Bulanan PM (${periodeLabel})`,
            lokasi: lokasiFilter,
            jumlah_label: 1,
          },
        ],
      });
    } catch (err) {
      console.warn('[PM QR Print] Gagal mencatat log cetak:', err);
    } finally {
      setPrinting(false);
      setTimeout(() => window.print(), 60);
    }
  };

  const content = (
    <div
      className="qr-print-portal-root fixed inset-0 z-[1050] bg-black/80 backdrop-blur-xs flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Cetak QR Jadwal Bulanan PM A4"
    >
      <div className="no-print bg-[#0E1117] border-b border-white/[0.08] px-4 sm:px-6 py-3 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/35 text-[#F3DC99] flex items-center justify-center">
            <FlaticonIcon name="qrcode" variant="sr" size="md" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#F8FAFC]">
              Cetak QR Jadwal Bulanan PM (A4) — {periodeLabel}
            </h3>
            <p className="text-[11px] text-[#A1A1AA]">
              {plans.length} rencana PM · Lokasi: {lokasiFilter} · White-Paper Override A4
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <TactileButton variant="secondary" onClick={onClose} icon="cross-small" className="px-3.5 py-2 text-xs">
            Tutup
          </TactileButton>
          <TactileButton
            variant="gold"
            onClick={handlePrint}
            disabled={printing}
            icon="print"
            iconVariant="sr"
            className="px-4 py-2 text-xs"
          >
            {printing ? 'Menyiapkan...' : 'Cetak Jadwal PM (A4)'}
          </TactileButton>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 flex justify-center">
        <div className="print-sheet-white bg-white text-black w-[210mm] min-h-[297mm] p-[12mm] shadow-2xl text-[8.5pt]">
          <div className="border-2 border-black p-3 mb-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-[8pt] font-bold uppercase tracking-wider">
                PT LAUKITA BERSAMA INDONESIA — MAINTENANCE
              </p>
              <h1 className="text-[13pt] font-bold mt-0.5">
                JADWAL PREVENTIVE MAINTENANCE (PM)
              </h1>
              <p className="text-[9pt] mt-0.5">
                Periode: <strong>{periodeLabel}</strong> · Area: <strong>{lokasiFilter}</strong> · Total Plan:{' '}
                <strong>{plans.length}</strong>
              </p>
            </div>
            <div className="flex flex-col items-center border border-black p-1.5 shrink-0">
              {qrUrl ? (
                <img src={qrUrl} alt="QR Jadwal PM" className="w-[24mm] h-[24mm] object-contain" />
              ) : (
                <SkeletonBlock className="w-24 h-24" />
              )}
              <span className="text-[6.5pt] font-bold mt-0.5">SCAN MONITOR PM</span>
            </div>
          </div>

          <table className="w-full border-collapse border border-black text-[8pt]">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-black p-1.5 w-8 text-center">No</th>
                <th className="border border-black p-1.5 w-24 text-left">Kode Plan</th>
                <th className="border border-black p-1.5 w-28 text-left">Lokasi</th>
                <th className="border border-black p-1.5 text-left">Mesin / Equipment</th>
                <th className="border border-black p-1.5 w-20 text-center">Frekuensi</th>
                <th className="border border-black p-1.5 w-28 text-center">Hari / Jadwal</th>
                <th className="border border-black p-1.5 w-20 text-center">Paraf</th>
              </tr>
            </thead>
            <tbody>
              {plans.length === 0 ? (
                <tr>
                  <td colSpan={7} className="border border-black p-4 text-center text-slate-600">
                    Tidak ada rencana PM aktif pada filter ini.
                  </td>
                </tr>
              ) : (
                plans.map((p, idx) => (
                  <tr key={p.id}>
                    <td className="border border-black p-1.5 text-center tabular-nums">{idx + 1}</td>
                    <td className="border border-black p-1.5 font-mono font-bold">{p.plan_code}</td>
                    <td className="border border-black p-1.5">{p.lokasi}</td>
                    <td className="border border-black p-1.5 font-semibold">{p.mesin}</td>
                    <td className="border border-black p-1.5 text-center">{p.frekuensi}</td>
                    <td className="border border-black p-1.5 text-center">{p.hari_pelaksanaan || '-'}</td>
                    <td className="border border-black p-1.5" />
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
