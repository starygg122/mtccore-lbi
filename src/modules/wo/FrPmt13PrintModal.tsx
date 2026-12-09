import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../../lib/supabase';
import { DigitalSignatureRow, WorkOrderV4 } from '../../hooks/useMaintenanceQueries';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';

interface FrPmt13PrintModalProps {
  open: boolean;
  onClose: () => void;
  wo: WorkOrderV4 | null;
  signatures: DigitalSignatureRow[];
}

function resolveSigUrl(pathOrData?: string): string {
  if (!pathOrData) return '';
  if (pathOrData.startsWith('data:image/') || pathOrData.startsWith('http')) {
    return pathOrData;
  }
  return supabase.storage.from('cmms-signatures').getPublicUrl(pathOrData).data.publicUrl;
}

const SIG_SLOTS = [
  { key: 'Pemohon', label: 'Pemohon / Pelapor' },
  { key: 'Admin', label: 'Admin MTC' },
  { key: 'Teknisi1', label: 'Teknisi Pelaksana 1' },
  { key: 'QC', label: 'Verifikasi QC' },
  { key: 'User', label: 'Penerima / User' },
  { key: 'SPV', label: 'Koordinator / SPV MTC' },
] as const;

export const FrPmt13PrintModal: React.FC<FrPmt13PrintModalProps> = ({
  open,
  onClose,
  wo,
  signatures,
}) => {
  useEffect(() => {
    if (!open) return;
    document.body.classList.add('printing-qr-sheet');
    return () => {
      document.body.classList.remove('printing-qr-sheet');
    };
  }, [open]);

  if (!open || !wo) return null;

  const sigByJenis = new Map<string, DigitalSignatureRow>();
  signatures.forEach((s) => {
    sigByJenis.set(s.jenis, s);
  });

  const content = (
    <div
      className="qr-print-portal-root fixed inset-0 z-[1050] bg-black/80 backdrop-blur-xs flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`Cetak Form FR.PMT.13 ${wo.wo_number}`}
    >
      {/* Toolbar (no-print) */}
      <div className="no-print bg-[#0E1117] border-b border-white/[0.08] px-4 sm:px-6 py-3 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/35 text-[#F3DC99] flex items-center justify-center">
            <FlaticonIcon name="document" variant="sr" size="md" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#F8FAFC]">
              Cetak Form Work Order FR.PMT.13 — {wo.wo_number}
            </h3>
            <p className="text-[11px] text-[#A1A1AA]">
              Mode White-Paper Override A4 · 6 Slot Tanda Tangan &amp; Lampiran Foto Before/After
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
            Cetak A4 (FR.PMT.13)
          </TactileButton>
        </div>
      </div>

      {/* Lembar Cetak A4 Putih Bersih */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 flex justify-center">
        <div className="print-sheet-white bg-white text-black w-[210mm] min-h-[297mm] p-[12mm] shadow-2xl text-[9.5pt] leading-snug">
          {/* Header Dokumen */}
          <table className="w-full border-collapse border border-black mb-3">
            <tbody>
              <tr>
                <td className="border border-black p-2 w-44 font-bold text-center">
                  PT LAUKITA BERSAMA INDONESIA
                  <div className="text-[7.5pt] font-normal mt-0.5">Departemen Maintenance</div>
                </td>
                <td className="border border-black p-2 text-center font-bold text-[11pt]">
                  FORMULIR PERMINTAAN &amp; PENYELESAIAN WORK ORDER
                  <div className="text-[8.5pt] font-semibold mt-0.5">Nomor WO: {wo.wo_number}</div>
                </td>
                <td className="border border-black p-2 w-44 text-[8pt]">
                  <div>No. Dok: <strong>FR.PMT.13</strong></div>
                  <div>Status: <strong>{wo.status}</strong></div>
                  <div>Prioritas: <strong>{wo.priority}</strong></div>
                </td>
              </tr>
            </tbody>
          </table>

          {/* Informasi Mesin & Pelapor */}
          <table className="w-full border-collapse border border-black mb-3 text-[8.5pt]">
            <tbody>
              <tr>
                <td className="border border-black p-1.5 w-36 font-semibold bg-slate-100">Kode / Nama Mesin</td>
                <td className="border border-black p-1.5">
                  {wo.master_assets
                    ? `${wo.master_assets.asset_code} — ${wo.master_assets.asset_name}`
                    : wo.objek_non_mesin || '-'}
                </td>
                <td className="border border-black p-1.5 w-32 font-semibold bg-slate-100">Lokasi / Area</td>
                <td className="border border-black p-1.5">{wo.lokasi_wo || wo.master_assets?.lokasi || '-'}</td>
              </tr>
              <tr>
                <td className="border border-black p-1.5 font-semibold bg-slate-100">Departemen / Sumber</td>
                <td className="border border-black p-1.5">{wo.departemen} ({wo.sumber || 'Manual'})</td>
                <td className="border border-black p-1.5 font-semibold bg-slate-100">Tanggal Lapor</td>
                <td className="border border-black p-1.5 tabular-nums">
                  {new Date(wo.created_at).toLocaleString('id-ID')}
                </td>
              </tr>
              <tr>
                <td className="border border-black p-1.5 font-semibold bg-slate-100">Teknisi Pelaksana</td>
                <td className="border border-black p-1.5">
                  {wo.multi_pic.length > 0
                    ? wo.multi_pic.map((p) => p.nama).join(', ')
                    : wo.technician?.full_name || '-'}
                </td>
                <td className="border border-black p-1.5 font-semibold bg-slate-100">Durasi Kerja / Tunggu</td>
                <td className="border border-black p-1.5 tabular-nums">
                  Kerja: {wo.menit_kerja} mnt | Tunggu Part: {wo.menit_tunggu} mnt
                </td>
              </tr>
            </tbody>
          </table>

          {/* Uraian Masalah & Tindakan */}
          <div className="border border-black mb-3">
            <div className="bg-slate-100 border-b border-black px-2 py-1 font-bold text-[8.5pt]">
              1. Deskripsi Kerusakan / Keluhan
            </div>
            <div className="p-2 min-h-[16mm]">{wo.problem_description || '-'}</div>

            <div className="bg-slate-100 border-y border-black px-2 py-1 font-bold text-[8.5pt]">
              2. Penyebab &amp; Akar Masalah (RCA)
            </div>
            <div className="p-2 min-h-[14mm]">
              {[wo.penyebab, wo.detail_penyebab, wo.rca].filter(Boolean).join(' — ') || '-'}
            </div>

            <div className="bg-slate-100 border-y border-black px-2 py-1 font-bold text-[8.5pt]">
              3. Tindakan Perbaikan
            </div>
            <div className="p-2 min-h-[18mm]">{wo.action_taken || '-'}</div>
          </div>

          {/* Pemakaian Sparepart */}
          <div className="mb-3">
            <div className="font-bold text-[8.5pt] mb-1">4. Pemakaian Suku Cadang / Sparepart</div>
            <table className="w-full border-collapse border border-black text-[8.5pt]">
              <thead>
                <tr className="bg-slate-100">
                  <th className="border border-black p-1 w-10 text-center">No</th>
                  <th className="border border-black p-1 w-32 text-left">Kode Barang</th>
                  <th className="border border-black p-1 text-left">Nama Sparepart</th>
                  <th className="border border-black p-1 w-24 text-right">Qty</th>
                </tr>
              </thead>
              <tbody>
                {wo.work_order_parts && wo.work_order_parts.length > 0 ? (
                  wo.work_order_parts.map((part, idx) => (
                    <tr key={part.id}>
                      <td className="border border-black p-1 text-center">{idx + 1}</td>
                      <td className="border border-black p-1 font-mono">{part.part_code}</td>
                      <td className="border border-black p-1">{part.part_name}</td>
                      <td className="border border-black p-1 text-right tabular-nums">
                        {part.qty} {part.unit}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="border border-black p-2 text-center text-slate-600">
                      Tidak ada pemakaian sparepart.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Foto Before & After */}
          {(wo.foto_before_url || wo.foto_after_url) && (
            <div className="grid grid-cols-2 gap-3 mb-3">
              <div className="border border-black p-2">
                <p className="font-bold text-[8pt] mb-1">Foto Kondisi Sebelum (Before)</p>
                {wo.foto_before_url ? (
                  <img src={wo.foto_before_url} alt="Foto Before" className="max-h-36 mx-auto object-contain" />
                ) : (
                  <p className="text-[8pt] text-slate-500 text-center py-6">-</p>
                )}
              </div>
              <div className="border border-black p-2">
                <p className="font-bold text-[8pt] mb-1">Foto Kondisi Sesudah (After)</p>
                {wo.foto_after_url ? (
                  <img src={wo.foto_after_url} alt="Foto After" className="max-h-36 mx-auto object-contain" />
                ) : (
                  <p className="text-[8pt] text-slate-500 text-center py-6">-</p>
                )}
              </div>
            </div>
          )}

          {/* 6 Slot Tanda Tangan */}
          <div className="font-bold text-[8.5pt] mb-1">5. Lembar Pengesahan &amp; Tanda Tangan Digital</div>
          <div className="grid grid-cols-3 gap-2">
            {SIG_SLOTS.map((slot) => {
              const sig = sigByJenis.get(slot.key);
              const sigUrl = resolveSigUrl(sig?.storage_path);
              const isNA =
                (slot.key === 'QC' && wo.qc_status === 'N/A') ||
                (slot.key === 'User' && wo.user_status === 'N/A');

              return (
                <div
                  key={slot.key}
                  className="border border-black p-2 flex flex-col items-center justify-between text-center min-h-[28mm]"
                >
                  <p className="text-[7.5pt] font-bold border-b border-slate-300 w-full pb-0.5">
                    {slot.label}
                  </p>
                  <div className="flex-1 flex items-center justify-center py-1">
                    {sigUrl ? (
                      <img src={sigUrl} alt={slot.label} className="max-h-14 object-contain" />
                    ) : isNA ? (
                      <span className="text-[8pt] font-semibold text-slate-600">N/A</span>
                    ) : (
                      <span className="text-[7.5pt] text-slate-400">Belum TTD</span>
                    )}
                  </div>
                  <p className="text-[7.5pt] font-semibold border-t border-slate-300 w-full pt-0.5 truncate">
                    {sig?.signer_name ||
                      (slot.key === 'QC' ? wo.qc_name : slot.key === 'User' ? wo.user_name : '') ||
                      '-'}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
