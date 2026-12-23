import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../../lib/supabase';
import {
  ActivityLogFr43,
  DEFAULT_QC_CHECKLIST,
  SignatureEntry,
} from '../../hooks/useActivityFr43Queries';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { triggerAutoLightPrint } from '../../components/ui/PrintHeader';
import {
  copyWhatsAppSummary,
  formatActivityWhatsApp,
} from '../../utils/whatsappFormatter';

interface FrPmt43PdfTemplateProps {
  open: boolean;
  onClose: () => void;
  activity: ActivityLogFr43 | null;
}

function formatDdmmyyyy(iso: string): string {
  const [y, m, d] = (iso || '').split('-');
  return d && m && y ? `${d}/${m}/${y}` : iso || '-';
}

function resolveSigImg(entry?: SignatureEntry): string {
  if (!entry) return '';
  if (entry.url) return entry.url;
  if (!entry.path) return '';
  if (entry.path.startsWith('data:image/') || entry.path.startsWith('http')) return entry.path;
  return supabase.storage.from('cmms-signatures').getPublicUrl(entry.path).data.publicUrl;
}

const DEFAULT_TYPES = new Set(['Preventif', 'Perbaikan', 'WO', 'Audit']);

export const FrPmt43PdfTemplate: React.FC<FrPmt43PdfTemplateProps> = ({
  open,
  onClose,
  activity,
}) => {
  useEffect(() => {
    if (!open) return;
    document.body.classList.add('printing-qr-sheet');
    return () => {
      document.body.classList.remove('printing-qr-sheet');
    };
  }, [open]);

  if (!open || !activity) return null;

  const hasType = (name: string) =>
    activity.activity_types.some((t) => t.toLowerCase() === name.toLowerCase());
  const extraTypes = activity.activity_types.filter((t) => !DEFAULT_TYPES.has(t));

  const toolsOutRows = Array.from({ length: 10 }, (_, idx) => activity.tools_out[idx] || null);
  const toolsInRows = Array.from({ length: 10 }, (_, idx) => activity.tools_in[idx] || null);
  const qcRows =
    activity.qc_checklist.length >= 6 ? activity.qc_checklist.slice(0, 6) : DEFAULT_QC_CHECKLIST;

  const allAfterPhotos = [...activity.action_photos, ...activity.result_photos].slice(0, 6);
  const sigs = activity.signatures || {};
  const tekPrimary = sigs.teknisi?.[0];

  const checkBox = (checked: boolean) => (
    <span className="inline-block w-[3mm] h-[3mm] border border-black text-center leading-[2.8mm] text-[6.5pt] font-bold align-middle">
      {checked ? '✓' : ''}
    </span>
  );

  const content = (
    <div
      className="qr-print-portal-root fixed inset-0 z-[1050] bg-black/85 backdrop-blur-xs flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`Export PDF FR.PMT.43-00 ${activity.activity_code}`}
    >
      {/* Toolbar Print (no-print) */}
      <div className="no-print bg-[#0E1117] border-b border-white/[0.08] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/35 text-[#F3DC99] flex items-center justify-center">
            <FlaticonIcon name="document" variant="sr" size="md" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#F8FAFC]">
              Export PDF FR.PMT.43-00 — {activity.activity_code}
            </h3>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <TactileButton
            variant="emerald"
            onClick={() => void copyWhatsAppSummary(formatActivityWhatsApp(activity))}
            icon="share"
            className="px-3.5 py-2 text-xs"
          >
            Copy ke WA
          </TactileButton>
          <TactileButton variant="secondary" onClick={onClose} icon="cross-small" className="px-3.5 py-2 text-xs">
            Tutup
          </TactileButton>
          <TactileButton
            variant="gold"
            onClick={() => triggerAutoLightPrint()}
            icon="print"
            iconVariant="sr"
            className="px-4 py-2 text-xs"
          >
            Cetak / Simpan PDF (A4)
          </TactileButton>
        </div>
      </div>

      {/* Kanvas 1 Halaman A4 (210mm x 297mm) */}
      <div className="flex-1 overflow-y-auto p-4 flex justify-center">
        <div
          className="print-sheet-white bg-white text-black shadow-2xl box-border flex flex-col justify-between"
          style={{
            width: '210mm',
            height: '296mm',
            padding: '6mm 7mm',
            fontSize: '7pt',
            lineHeight: 1.2,
            overflow: 'hidden',
          }}
        >
          {/* 1. KOP DOKUMEN 3 KOLOM */}
          <table className="w-full border-collapse border border-black">
            <tbody>
              <tr>
                <td className="border border-black p-1 w-[40mm] text-center align-middle">
                  <img
                    src="/images/logo-lbi.svg"
                    alt="PT Laukita Bersama Indonesia"
                    className="h-[11mm] mx-auto object-contain"
                  />
                </td>
                <td className="border border-black p-0 text-center align-middle">
                  <div className="border-b border-black py-0.5 text-[8.5pt] font-semibold">Form</div>
                  <div className="py-1 text-[10.5pt] font-bold">Activity Maintenance Equipment</div>
                </td>
                <td className="border border-black p-0 w-[42mm] text-[7pt]">
                  <div className="border-b border-black px-1.5 py-0.5">No: <strong>FR.PMT.43</strong></div>
                  <div className="border-b border-black px-1.5 py-0.5">Rev : <strong>00</strong></div>
                  <div className="px-1.5 py-0.5">Tgl Doc: <strong>28-07-2026</strong></div>
                </td>
              </tr>
            </tbody>
          </table>

          <div className="h-[2mm] bg-black w-full my-[0.8mm]" />

          {/* 2. HEADER INFORMASI & JENIS AKTIVITAS */}
          <table className="w-full border-collapse border border-black text-[6.8pt]">
            <tbody>
              <tr>
                <td className="border border-black px-1.5 py-0.5 w-[45mm]">
                  Tanggal Aktifitas : <strong>{formatDdmmyyyy(activity.tanggal)}</strong> (S{activity.shift})
                </td>
                <td className="border border-black px-1.5 py-0.5 w-[45mm]">
                  Jam Mulai : <strong>{activity.waktu_mulai?.slice(0, 5) || '-'}</strong>
                </td>
                <td className="border border-black px-1.5 py-0.5 w-[48mm]">
                  Jam Selesai : <strong>{activity.waktu_akhir?.slice(0, 5) || '-'}</strong> ({activity.durasi_menit}m)
                </td>
                <td className="border border-black px-1.5 py-0.5">
                  PIC : <strong>{activity.pic_names || '-'}</strong>
                </td>
              </tr>
              <tr>
                <td colSpan={2} className="border border-black px-1.5 py-0.5 align-top">
                  Ruangan\Area\Nama mesin :{' '}
                  <strong>
                    {[activity.room_name, activity.lokasi, activity.nama_mesin].filter(Boolean).join(' / ') || '-'}
                  </strong>
                </td>
                <td colSpan={2} className="border border-black p-0 align-top" rowSpan={2}>
                  <div className="border-b border-black text-center font-semibold py-0.5 bg-slate-50">
                    Jenis Aktifitas {extraTypes.length > 0 ? `(${extraTypes.join(', ')})` : ''}
                  </div>
                  <table className="w-full border-collapse text-center text-[6.3pt]">
                    <tbody>
                      <tr>
                        <td className="border-r border-b border-black py-0.5 w-1/4">Preventif</td>
                        <td className="border-r border-b border-black py-0.5 w-1/4">Perbaikan</td>
                        <td className="border-r border-b border-black py-0.5 w-1/4">Mesin</td>
                        <td className="border-b border-black py-0.5 w-1/4">Facility/Utility</td>
                      </tr>
                      <tr>
                        <td className="border-r border-b border-black py-0.5">{checkBox(hasType('Preventif'))}</td>
                        <td className="border-r border-b border-black py-0.5">{checkBox(hasType('Perbaikan'))}</td>
                        <td className="border-r border-b border-black py-0.5">{checkBox(activity.bagian_dept === 'Machine')}</td>
                        <td className="border-b border-black py-0.5">{checkBox(activity.bagian_dept === 'Facility')}</td>
                      </tr>
                      <tr>
                        <td colSpan={2} className="border-r border-b border-black py-0.5">WO</td>
                        <td colSpan={2} className="border-b border-black py-0.5">Audit</td>
                      </tr>
                      <tr>
                        <td colSpan={2} className="border-r border-black py-0.5">{checkBox(hasType('WO'))}</td>
                        <td colSpan={2} className="py-0.5">{checkBox(hasType('Audit'))}</td>
                      </tr>
                    </tbody>
                  </table>
                </td>
              </tr>
              <tr>
                <td colSpan={2} className="border border-black px-1.5 py-0.5">
                  ID mesin : <strong className="font-mono">{activity.id_mesin || '-'}</strong> · No. Activity:{' '}
                  <strong className="font-mono">{activity.activity_code}</strong>
                </td>
              </tr>
            </tbody>
          </table>

          {/* 3. BLOK TENGAH: PLANNING + ISSUE (KIRI) & 10+10 PERALATAN (KANAN) */}
          <div className="grid grid-cols-12 border-x border-b border-black flex-1 min-h-0">
            {/* Kolom Kiri (6.5 / 12) */}
            <div className="col-span-7 border-r border-black flex flex-col">
              <div className="border-b border-black text-center font-semibold py-0.5 bg-slate-50">
                Planning / Rencana Aktivitas
              </div>
              <div className="p-1.5 h-[22mm] overflow-hidden border-b border-black text-[6.7pt]">
                {activity.planning_text || '-'}
              </div>

              <div className="border-b border-black text-center font-semibold py-0.5 bg-slate-50">
                Issue &amp; Kondisi Sebelumnya
              </div>
              <div className="p-1.5 flex-1 flex flex-col justify-between gap-1 overflow-hidden">
                <p className="text-[6.7pt] line-clamp-3">{activity.issue_text || '-'}</p>
                {activity.issue_photos.length > 0 && (
                  <div className="grid grid-cols-3 gap-1">
                    {activity.issue_photos.slice(0, 3).map((ph, i) => (
                      <div key={i} className="border border-slate-400 p-0.5 text-center">
                        <img src={ph.url} alt={ph.label} className="w-full h-[18mm] object-cover" />
                        <p className="text-[5.5pt] truncate mt-0.5">{ph.label}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Kolom Kanan (5 / 12): 10 + 10 Baris Peralatan */}
            <div className="col-span-5 flex flex-col text-[6.2pt]">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="bg-slate-50">
                    <th className="border-b border-r border-black w-[6mm] py-0.5">No</th>
                    <th className="border-b border-r border-black py-0.5 px-1">
                      List Peralatan yang dibawa/ digunakan untuk Perbaikan
                    </th>
                    <th className="border-b border-black w-[13mm] py-0.5">Jumlah</th>
                  </tr>
                </thead>
                <tbody>
                  {toolsOutRows.map((row, i) => (
                    <tr key={`out-${i}`}>
                      <td className="border-b border-r border-black text-center py-[0.5mm]">{i + 1}</td>
                      <td className="border-b border-r border-black px-1 truncate max-w-[44mm]">
                        {row ? row.nama_alat : ''}
                      </td>
                      <td className="border-b border-black text-center tabular-nums">
                        {row ? `${row.qty} ${row.uom}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <table className="w-full border-collapse flex-1">
                <thead>
                  <tr className="bg-slate-50">
                    <th className="border-b border-r border-black w-[6mm] py-0.5">No</th>
                    <th className="border-b border-r border-black py-0.5 px-1">
                      List Peralatan yang dibawa kembali setelah perbaikan
                    </th>
                    <th className="border-b border-black w-[13mm] py-0.5">Jumlah</th>
                  </tr>
                </thead>
                <tbody>
                  {toolsInRows.map((row, i) => (
                    <tr key={`in-${i}`}>
                      <td className="border-b border-r border-black text-center py-[0.5mm]">{i + 1}</td>
                      <td className="border-b border-r border-black px-1 truncate max-w-[44mm]">
                        {row ? row.nama_alat : ''}
                      </td>
                      <td className="border-b border-black text-center tabular-nums">
                        {row ? `${row.qty} ${row.uom}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="h-[2mm] bg-black w-full my-[0.8mm]" />

          {/* 4. BLOK RINCIAN AKTIVITAS (+ SPAREPART + 6 FOTO) & STATUS TEMPORARY/FINAL */}
          <div className="grid grid-cols-12 border border-black" style={{ height: '64mm' }}>
            <div className="col-span-10 border-r border-black flex flex-col overflow-hidden">
              <div className="border-b border-black text-center font-semibold py-0.5 bg-slate-50">
                Rincian Aktivitas &amp; Kondisi Setelahnya
              </div>
              <div className="p-1.5 flex-1 flex flex-col justify-between gap-1 overflow-hidden">
                {/* 4.1 Teks Deskripsi */}
                <p className="text-[6.7pt] line-clamp-3">{activity.detail_text || '-'}</p>

                {/* 4.2 Pemakaian Sparepart (Tepat di antara teks deskripsi & grid foto) */}
                {activity.part_used.length > 0 && (
                  <div className="border border-slate-400 px-1.5 py-0.5 bg-slate-50 text-[6pt]">
                    <strong>Pemakaian Sparepart:</strong>{' '}
                    {activity.part_used
                      .map((p) => `${p.part_name} (${p.qty} ${p.unit})`)
                      .join(' · ')}
                  </div>
                )}

                {/* 4.3 Grid Foto (Hingga 6 Foto + Keterangan) */}
                {allAfterPhotos.length > 0 && (
                  <div className="grid grid-cols-6 gap-1">
                    {allAfterPhotos.map((ph, i) => (
                      <div key={i} className="border border-slate-400 p-0.5 text-center">
                        <img src={ph.url} alt={ph.label} className="w-full h-[18mm] object-cover" />
                        <p className="text-[5pt] truncate mt-0.5">{ph.label}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Kolom Status: Temporary (dengan label Not Done jika Opsi B) / Final */}
            <div className="col-span-2 flex flex-col text-center">
              <div className="border-b border-black font-semibold py-0.5 bg-slate-50">Status</div>
              <div className="border-b border-black py-0.5 font-semibold text-[6.5pt]">Temporary</div>
              <div className="flex-1 border-b border-black flex flex-col items-center justify-center gap-0.5">
                {checkBox(activity.completion_status === 'Temporary')}
                {activity.completion_status === 'Temporary' &&
                  activity.temporary_sub_status === 'Not Done' && (
                    <span className="text-[6pt] font-bold uppercase tracking-tight">Not Done</span>
                  )}
              </div>
              <div className="border-b border-black py-0.5 font-semibold text-[6.5pt]">Final</div>
              <div className="flex-1 flex items-center justify-center">
                {checkBox(activity.completion_status === 'Final')}
              </div>
            </div>
          </div>

          <div className="h-[2mm] bg-black w-full my-[0.8mm]" />

          {/* 5. TABEL PENGECEKAN QC (6 ITEM BAKU) */}
          <div>
            <p className="text-[6.8pt] font-semibold mb-0.5">List dibawah diisi oleh QC yang bertugas</p>
            <table className="w-full border-collapse border border-black text-[6.3pt]">
              <thead>
                <tr className="bg-slate-50">
                  <th rowSpan={2} className="border border-black w-[7mm]">No</th>
                  <th rowSpan={2} className="border border-black text-left px-1.5">Daftar Pengecekan</th>
                  <th colSpan={2} className="border border-black w-[28mm]">Ceklist</th>
                  <th rowSpan={2} className="border border-black w-[45mm]">Keterangan</th>
                </tr>
                <tr className="bg-slate-50">
                  <th className="border border-black w-[14mm]">OK</th>
                  <th className="border border-black w-[14mm]">Not OK</th>
                </tr>
              </thead>
              <tbody>
                {qcRows.map((row) => (
                  <tr key={row.no}>
                    <td className="border border-black text-center py-[0.6mm]">{row.no}</td>
                    <td className="border border-black px-1.5">{row.label}</td>
                    <td className="border border-black text-center">{checkBox(row.status === 'OK')}</td>
                    <td className="border border-black text-center">{checkBox(row.status === 'Not OK')}</td>
                    <td className="border border-black px-1">{row.keterangan || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 6. BLOK TANDA TANGAN 6 TINGKAT (2 GRUP BAWAH PERSIS LAMPIRAN) */}
          <div className="grid grid-cols-12 gap-2 mt-1.5">
            {/* Grup Kiri (4 kolom): Teknisi, QC, User, Koordinator */}
            <div className="col-span-8 grid grid-cols-4 border border-black text-center text-[6.3pt]">
              {[
                { top: 'PIC Maintenance', bottom: 'Teknisi', sig: tekPrimary },
                { top: 'Verif By', bottom: 'QC', sig: sigs.qc },
                { top: 'Verif By', bottom: 'User', sig: sigs.user },
                { top: 'Verif By', bottom: 'Koordinator', sig: sigs.koordinator },
              ].map((box, i) => {
                const img = resolveSigImg(box.sig);
                return (
                  <div
                    key={box.bottom}
                    className={`flex flex-col justify-between h-[24mm] ${i < 3 ? 'border-r border-black' : ''}`}
                  >
                    <div className="border-b border-black py-0.5 font-semibold">{box.top}</div>
                    <div className="flex-1 flex flex-col items-center justify-center px-0.5 overflow-hidden">
                      {img && <img src={img} alt={box.bottom} className="max-h-[11mm] object-contain" />}
                      {box.sig?.name && (
                        <span className="text-[5.5pt] font-semibold truncate w-full">{box.sig.name}</span>
                      )}
                    </div>
                    <div className="border-t border-black py-0.5 font-semibold">{box.bottom}</div>
                  </div>
                );
              })}
            </div>

            {/* Grup Kanan (2 kolom): Head Dept, Plant Manager */}
            <div className="col-span-4 grid grid-cols-2 border border-black text-center text-[6.3pt]">
              {[
                { top: 'Mengetahui', bottom: 'Head Dept', sig: sigs.head_dept },
                { top: 'Mengetahui', bottom: 'Plant Manager', sig: sigs.plant_manager },
              ].map((box, i) => {
                const img = resolveSigImg(box.sig);
                return (
                  <div
                    key={box.bottom}
                    className={`flex flex-col justify-between h-[24mm] ${i === 0 ? 'border-r border-black' : ''}`}
                  >
                    <div className="border-b border-black py-0.5 font-semibold">{box.top}</div>
                    <div className="flex-1 flex flex-col items-center justify-center px-0.5 overflow-hidden">
                      {img && <img src={img} alt={box.bottom} className="max-h-[11mm] object-contain" />}
                      {box.sig?.name && (
                        <span className="text-[5.5pt] font-semibold truncate w-full">{box.sig.name}</span>
                      )}
                    </div>
                    <div className="border-t border-black py-0.5 font-semibold">{box.bottom}</div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
