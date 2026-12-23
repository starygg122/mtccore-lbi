import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { DigitalSignatureRow, WorkOrderV4 } from '../../hooks/useMaintenanceQueries';
import {
  DEFAULT_FR_PMT_13_TEMPLATE,
  WoFormTemplateSnapshot,
  WoHandoverSignaturesMap,
  WoHygieneAnswer,
  WoPhotoItem,
  WoRequestSignaturesMap,
  WoSingleSignatureData,
  formatIndonesianFullDate,
  resolveSignaturePublicUrl,
  useWoFormTemplate,
} from '../../hooks/useWoFr13Queries';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { triggerAutoLightPrint } from '../../components/ui/PrintHeader';
import {
  copyWhatsAppSummary,
  formatWorkOrderWhatsApp,
} from '../../utils/whatsappFormatter';

interface FrPmt13PrintModalProps {
  open: boolean;
  onClose: () => void;
  wo: WorkOrderV4 | null;
  signatures: DigitalSignatureRow[];
}

export const FrPmt13PrintModal: React.FC<FrPmt13PrintModalProps> = ({
  open,
  onClose,
  wo,
  signatures,
}) => {
  const { data: activeTemplate } = useWoFormTemplate('FR.PMT.13');

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('printing-qr-sheet');
    const wasDarkInitially = document.documentElement.classList.contains('dark');

    const applyLightPrintRoot = () => {
      document.documentElement.classList.remove('dark');
      document.documentElement.style.colorScheme = 'light';
      document.documentElement.style.backgroundColor = '#ffffff';
      document.body.style.backgroundColor = '#ffffff';
    };

    const restoreThemeRoot = () => {
      document.documentElement.classList.toggle('dark', wasDarkInitially);
      document.documentElement.style.colorScheme = wasDarkInitially ? 'dark' : 'light';
      document.documentElement.style.backgroundColor = '';
      document.body.style.backgroundColor = '';
    };

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };

    window.addEventListener('beforeprint', applyLightPrintRoot);
    window.addEventListener('afterprint', restoreThemeRoot);
    window.addEventListener('keydown', handleKey);

    return () => {
      document.body.classList.remove('printing-qr-sheet');
      restoreThemeRoot();
      window.removeEventListener('beforeprint', applyLightPrintRoot);
      window.removeEventListener('afterprint', restoreThemeRoot);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, onClose]);

  if (!open || !wo) return null;

  // Snapshot Versioning: prioritaskan snapshot yang tersimpan di transaksi WO
  const tpl: WoFormTemplateSnapshot =
    wo.template_snapshot || activeTemplate || DEFAULT_FR_PMT_13_TEMPLATE;

  const docNumber = tpl.doc_number || DEFAULT_FR_PMT_13_TEMPLATE.doc_number;
  const revision = tpl.revision || DEFAULT_FR_PMT_13_TEMPLATE.revision;
  const docTitle = tpl.title || DEFAULT_FR_PMT_13_TEMPLATE.title;

  const sigByJenis = new Map<string, DigitalSignatureRow>();
  signatures.forEach((s) => sigByJenis.set(s.jenis, s));

  // --- BLOK 1: PERMOHONAN DIVISI ---
  const reqDateStr = formatIndonesianFullDate(wo.request_date || wo.created_at, true);
  const reqTimeClean = wo.request_time
    ? `${wo.request_time} WIB`
    : new Date(wo.created_at).toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
      }) + ' WIB';
  const reqShiftLabel = wo.request_shift
    ? `Shift ${wo.request_shift}`
    : wo.shift_code
      ? wo.shift_code.replace('_', ' ')
      : 'Shift 1';

  const reqPhotos: WoPhotoItem[] =
    Array.isArray(wo.request_photos) && wo.request_photos.length > 0
      ? wo.request_photos.filter((p) => Boolean(p?.url))
      : wo.foto_before_url
        ? [{ slot: 'foto_1', url: wo.foto_before_url, path: wo.foto_before_path || '', caption: 'Foto 1' }]
        : [];

  const reqSigs = (wo.request_signatures || {}) as WoRequestSignaturesMap;
  const reqSlots =
    Array.isArray(tpl.request_signature_slots) && tpl.request_signature_slots.length > 0
      ? [...tpl.request_signature_slots].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      : DEFAULT_FR_PMT_13_TEMPLATE.request_signature_slots;

  // Fallback legacy digital_signatures untuk Blok 1
  const resolveReqSig = (slotKey: string): WoSingleSignatureData => {
    const direct = reqSigs[slotKey];
    if (direct && (direct.signature_url || direct.storage_path || direct.name)) {
      return direct;
    }
    const legacyKey =
      slotKey === 'pemohon' ? 'Pemohon' : slotKey === 'head_dept' ? 'HeadDept' : 'Admin';
    const legacy = sigByJenis.get(legacyKey);
    return {
      name: legacy?.signer_name || '',
      department: slotKey === 'pemohon' ? wo.departemen : '',
      signature_url: legacy?.storage_path ? resolveSignaturePublicUrl(legacy.storage_path) : '',
      storage_path: legacy?.storage_path || '',
      status: legacy ? 'Signed' : 'Pending',
    };
  };

  // --- BLOK 2: PELAKSANAAN ---
  const execDateStr = wo.execution_date
    ? formatIndonesianFullDate(wo.execution_date, false)
    : wo.completed_at
      ? formatIndonesianFullDate(wo.completed_at, false)
      : '-';
  const execTeamStr =
    wo.execution_team ||
    (wo.multi_pic.length > 0
      ? wo.multi_pic.map((p) => p.nama).join(', ')
      : wo.technician?.full_name || '-');

  const execPhotos: WoPhotoItem[] =
    Array.isArray(wo.execution_photos) && wo.execution_photos.length > 0
      ? wo.execution_photos.filter((p) => Boolean(p?.url))
      : [
          ...(wo.foto_before_url
            ? [{ slot: 'before_1' as const, url: wo.foto_before_url, path: '', caption: 'Before FOTO 1' }]
            : []),
          ...(wo.foto_after_url
            ? [{ slot: 'after_1' as const, url: wo.foto_after_url, path: '', caption: 'After Foto 1' }]
            : []),
        ];

  // --- BLOK 3: SERAH TERIMA (HYGIENE CLEARANCE CHECKLIST) ---
  const tplHygiene =
    Array.isArray(tpl.hygiene_items) && tpl.hygiene_items.length > 0
      ? [...tpl.hygiene_items].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      : DEFAULT_FR_PMT_13_TEMPLATE.hygiene_items;

  const ansMap = new Map<string, WoHygieneAnswer>();
  if (Array.isArray(wo.hygiene_checklist)) {
    wo.hygiene_checklist.forEach((a) => {
      if (a?.id) ansMap.set(a.id, a);
    });
  }

  const checklistRows = tplHygiene.map((it) => {
    const ans = ansMap.get(it.id);
    return {
      id: it.id,
      label: it.label,
      value: ans?.value || '',
      separated: Boolean(it.separated),
    };
  });

  const separatedRows = checklistRows.filter((r) => r.separated);
  const groupedRows = checklistRows.filter((r) => !r.separated);

  const handoverSigs = (wo.handover_signatures || {}) as WoHandoverSignaturesMap;
  const handoverSlots =
    Array.isArray(tpl.handover_signature_slots) && tpl.handover_signature_slots.length > 0
      ? [...tpl.handover_signature_slots].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      : DEFAULT_FR_PMT_13_TEMPLATE.handover_signature_slots;

  // Resolve Multi-Teknisi signers (support 1-3 teknisi)
  const resolveTeknisiSigners = () => {
    const direct = handoverSigs.teknisi?.signers;
    if (Array.isArray(direct) && direct.length > 0) {
      return direct.slice(0, 3);
    }
    const legacyTeks: Array<{ name: string; signature_url: string; storage_path: string }> = [];
    (['Teknisi1', 'Teknisi2', 'Teknisi3'] as const).forEach((k) => {
      const s = sigByJenis.get(k);
      if (s?.storage_path) {
        legacyTeks.push({
          name: s.signer_name || k,
          signature_url: resolveSignaturePublicUrl(s.storage_path),
          storage_path: s.storage_path,
        });
      }
    });
    return legacyTeks;
  };

  const resolveHandoverSingle = (slotKey: string): WoSingleSignatureData => {
    const direct = handoverSigs[slotKey] as WoSingleSignatureData | undefined;
    if (direct && (direct.signature_url || direct.storage_path || direct.name || direct.status)) {
      return direct;
    }
    const legacyKey = slotKey === 'qc' ? 'QC' : slotKey === 'user' ? 'User' : 'SPV';
    const legacy = sigByJenis.get(legacyKey);
    const fallbackName =
      slotKey === 'qc' ? wo.qc_name : slotKey === 'user' ? wo.user_name : wo.koor_mtc_name || '';
    const fallbackStatus =
      slotKey === 'qc'
        ? wo.qc_status
        : slotKey === 'user'
          ? wo.user_status
          : wo.koor_mtc_status || 'Pending';
    return {
      name: legacy?.signer_name || fallbackName || '',
      signature_url: legacy?.storage_path ? resolveSignaturePublicUrl(legacy.storage_path) : '',
      storage_path: legacy?.storage_path || '',
      status: legacy ? 'Signed' : fallbackStatus,
    };
  };

  const tekSigners = resolveTeknisiSigners();

  const handlePrint = () => {
    triggerAutoLightPrint();
  };

  const content = (
    <div
      className="qr-print-portal-root fixed inset-0 z-[1050] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`Export PDF ${docNumber} — ${wo.wo_number}`}
    >
      <style>{`
        .fr13-sheet {
          font-family: Arial, Helvetica, sans-serif;
          color: #000000;
          background: #ffffff;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        .fr13-double-line {
          border-bottom: 2.5px double #000000;
        }
        @media print {
          @page {
            size: A4 portrait;
            margin: 8mm;
          }
          body.printing-qr-sheet > *:not(.qr-print-portal-root) {
            display: none !important;
          }
          .qr-print-portal-root {
            position: static !important;
            inset: auto !important;
            background: #ffffff !important;
            overflow: visible !important;
            display: block !important;
          }
          .fr13-scroll-host {
            padding: 0 !important;
            overflow: visible !important;
            display: block !important;
          }
          .fr13-sheet {
            width: 100% !important;
            min-height: 0 !important;
            height: auto !important;
            margin: 0 !important;
            padding: 0 !important;
            box-shadow: none !important;
            page-break-inside: avoid;
          }
        }
      `}</style>

      {/* Toolbar (no-print) */}
      <div className="no-print bg-white dark:bg-[#152033] border-b border-slate-200 dark:border-slate-700/60 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 flex items-center justify-center">
            <FlaticonIcon name="document" variant="sr" size="md" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Preview &amp; Export PDF A4 Portrait ({docNumber}) — {wo.wo_number}
            </h3>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              Auto-collapse foto aktif • Snapshot Template v{tpl.version || 1} • Siap cetak 1 halaman A4
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <TactileButton
            variant="emerald"
            onClick={() => void copyWhatsAppSummary(formatWorkOrderWhatsApp(wo))}
            icon="share"
            className="px-3 py-2 text-xs"
          >
            Copy ke WA
          </TactileButton>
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
            onClick={handlePrint}
            icon="print"
            iconVariant="sr"
            className="px-4 py-2 text-xs"
          >
            Cetak / Simpan PDF (A4 Portrait)
          </TactileButton>
        </div>
      </div>

      {/* Lembar A4 Portrait Putih Bersih */}
      <div className="fr13-scroll-host flex-1 overflow-y-auto p-4 sm:p-6 flex justify-center">
        <div className="fr13-sheet bg-white text-black w-[194mm] min-h-[280mm] shadow-2xl">
          {/* Bingkai Luar Resmi Form */}
          <div className="border-[1.6px] border-black flex flex-col min-h-[279mm] justify-between">
            {/* ==================== A. HEADER DOKUMEN ==================== */}
            <div>
              <table className="w-full border-collapse">
                <tbody>
                  <tr>
                    <td
                      rowSpan={2}
                      className="border-r border-b-[1.5px] border-black p-1.5 w-[34mm] align-middle text-center"
                    >
                      <img
                        src="/images/logo-lbi.svg"
                        alt="Logo PT Laukita Bersama Indonesia"
                        className="h-[19mm] w-auto mx-auto object-contain"
                      />
                    </td>
                    <td className="border-r border-b border-black px-2.5 py-1 text-[8.5pt] w-[86mm]">
                      No. Dokumen: {docNumber}
                    </td>
                    <td className="border-b border-black px-2.5 py-1 text-[8.5pt]">
                      Revisi: {revision}
                    </td>
                  </tr>
                  <tr>
                    <td
                      colSpan={2}
                      className="border-b-[1.5px] border-black px-2 py-2.5 text-center font-bold text-[12.5pt] tracking-wide"
                    >
                      {docTitle}
                    </td>
                  </tr>
                </tbody>
              </table>

              {/* Garis ganda tipis bawah header seperti referensi */}
              <div className="h-[1.2mm] border-b-[1.5px] border-black" />

              {/* ==================== B. BLOK 1 — PERMOHONAN DIVISI ==================== */}
              <div className="px-3.5 pt-2.5 pb-2 border-b-[1.5px] border-black">
                <div className="font-bold text-[10.5pt] mb-1.5">PERMOHONAN DIVISI :</div>

                <table className="w-full border-collapse text-[9pt] leading-[1.35]">
                  <tbody>
                    <tr>
                      <td className="w-[38mm] py-[1px] align-top">Hari &amp; Tanggal</td>
                      <td className="w-[4mm] py-[1px] align-top">:</td>
                      <td className="py-[1px] align-top">{reqDateStr}</td>
                    </tr>
                    <tr>
                      <td className="py-[1px] align-top">Jam/Shift</td>
                      <td className="py-[1px] align-top">:</td>
                      <td className="py-[1px] align-top">
                        {reqTimeClean} / {reqShiftLabel}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-[1px] align-top">Departement</td>
                      <td className="py-[1px] align-top">:</td>
                      <td className="py-[1px] align-top">{wo.departemen || '-'}</td>
                    </tr>
                    <tr>
                      <td className="py-[1px] align-top">Uraian</td>
                      <td className="py-[1px] align-top">:</td>
                      <td className="py-[1px] align-top">{wo.problem_description || '-'}</td>
                    </tr>
                  </tbody>
                </table>

                {/* Area Foto Permohonan (Auto-Center & Auto-Expand jika hanya 1 foto) */}
                {reqPhotos.length > 0 && (
                  <div
                    className={`mt-2.5 flex items-start gap-4 ${
                      reqPhotos.length === 1 ? 'justify-center' : 'justify-start'
                    }`}
                  >
                    {reqPhotos.map((photo, idx) => (
                      <div
                        key={`${photo.slot}-${idx}`}
                        className={`flex flex-col items-center ${
                          reqPhotos.length === 1 ? 'w-[60mm]' : 'w-[44mm]'
                        }`}
                      >
                        <img
                          src={photo.url}
                          alt={photo.caption || `Foto ${idx + 1}`}
                          className={`w-full object-cover ${
                            reqPhotos.length === 1 ? 'h-[31mm]' : 'h-[26mm]'
                          }`}
                        />
                        {photo.caption && (
                          <p className="text-[7.5pt] text-center leading-tight mt-1">
                            {photo.caption}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Area TTD Permohonan (3 Kolom Sejajar Horizontal, Tanpa Kotak/Bingkai) */}
                <div
                  className="mt-3 grid gap-6 items-end"
                  style={{ gridTemplateColumns: `repeat(${reqSlots.length}, minmax(0, 1fr))` }}
                >
                  {reqSlots.map((slot) => {
                    const sig = resolveReqSig(slot.key);
                    const imgUrl = resolveSignaturePublicUrl(sig.signature_url || sig.storage_path);
                    return (
                      <div key={slot.key} className="flex flex-col items-center text-center">
                        <div className="h-[13mm] w-full flex items-end justify-center pb-0.5">
                          {imgUrl ? (
                            <img
                              src={imgUrl}
                              alt={`TTD ${slot.label}`}
                              className="max-h-[12.5mm] max-w-[36mm] object-contain"
                            />
                          ) : null}
                        </div>
                        <div className="w-[38mm] fr13-double-line pb-0.5 text-[8.5pt] leading-tight min-h-[4.5mm]">
                          {sig.name || '\u00A0'}
                        </div>
                        {slot.show_dept_sublabel && (sig.department || wo.departemen) ? (
                          <div className="text-[8pt] leading-tight mt-0.5">
                            <div>{sig.department || wo.departemen}</div>
                            <div>{slot.label}</div>
                          </div>
                        ) : (
                          <div className="text-[8.5pt] leading-tight mt-0.5">{slot.label}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* ==================== C. BLOK 2 — PELAKSANAAN ==================== */}
              <div className="px-3.5 pt-2.5 pb-2.5 border-b-[1.5px] border-black">
                <div className="font-bold text-[10.5pt] mb-1.5">PELAKSANAAN</div>

                <table className="w-full border-collapse text-[9pt] leading-[1.35]">
                  <tbody>
                    <tr>
                      <td className="w-[38mm] py-[1px] align-top">Tanggal Pelaksanaan</td>
                      <td className="w-[4mm] py-[1px] align-top">:</td>
                      <td className="py-[1px] align-top">{execDateStr}</td>
                    </tr>
                    <tr>
                      <td className="py-[1px] align-top">Pelaksanaan</td>
                      <td className="py-[1px] align-top">:</td>
                      <td className="py-[1px] align-top">{execTeamStr}</td>
                    </tr>
                    <tr>
                      <td className="py-[1px] align-top">Uraian Penyelesaian</td>
                      <td className="py-[1px] align-top">:</td>
                      <td className="py-[1px] align-top">{wo.action_taken || '-'}</td>
                    </tr>
                  </tbody>
                </table>

                {/* Area Foto Pelaksanaan (Maks 6 foto, Auto-Collapse merapat kiri tanpa celah kosong) */}
                {execPhotos.length > 0 && (
                  <div className="mt-3 flex items-start gap-2">
                    {execPhotos.map((photo, idx) => (
                      <div
                        key={`${photo.slot}-${idx}`}
                        className="flex-1 min-w-0 flex flex-col items-center"
                        style={{
                          maxWidth:
                            execPhotos.length <= 2
                              ? '48mm'
                              : execPhotos.length === 3
                                ? '58mm'
                                : undefined,
                        }}
                      >
                        <img
                          src={photo.url}
                          alt={photo.caption || `Foto ${idx + 1}`}
                          className="w-full h-[27mm] object-cover"
                        />
                        <p className="text-[7.5pt] text-center leading-tight mt-1 break-words w-full">
                          {photo.caption}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* ==================== D. BLOK 3 — SERAH TERIMA (HYGIENE CLEARANCE CHECKLIST) ==================== */}
            <div className="px-3.5 pt-2.5 pb-3 flex-1 flex flex-col justify-between">
              <div>
                {/* Baris Header Checklist + Item Terpisah (Hasil kerja) */}
                <table className="w-full border-collapse text-[8.8pt]">
                  <tbody>
                    <tr>
                      <td className="font-bold text-[10.5pt] align-bottom pb-0.5">SERAH TERIMA</td>
                      <td className="w-[18mm] border border-black text-center font-bold text-[8.2pt] py-0.5">
                        Yes/Good
                      </td>
                      <td className="w-[14mm]" />
                      <td className="w-[18mm] border border-black text-center font-bold text-[8.2pt] py-0.5">
                        No
                      </td>
                      <td className="w-[38mm]" />
                    </tr>
                    {separatedRows.map((row) => (
                      <tr key={row.id}>
                        <td className="py-1 align-middle">{row.label}</td>
                        <td className="border border-black text-center font-bold text-[10.5pt] py-0.5">
                          {row.value === 'yes' ? 'V' : ''}
                        </td>
                        <td />
                        <td className="border border-black text-center font-bold text-[10.5pt] py-0.5">
                          {row.value === 'no' ? 'X' : ''}
                        </td>
                        <td />
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* Spasi kecil lalu baris checklist utama (Kondisi alat - Tempat kerja berantakan) */}
                <table className="w-full border-collapse text-[8.5pt] mt-2">
                  <tbody>
                    {groupedRows.map((row) => (
                      <tr key={row.id}>
                        <td className="py-[1.5px] align-middle">{row.label}</td>
                        <td className="w-[18mm] border border-black text-center font-bold text-[9.5pt] py-[1px]">
                          {row.value === 'yes' ? 'V' : ''}
                        </td>
                        <td className="w-[14mm]" />
                        <td className="w-[18mm] border border-black text-center font-bold text-[9.5pt] py-[1px]">
                          {row.value === 'no' ? 'X' : ''}
                        </td>
                        <td className="w-[38mm]" />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Area TTD Serah Terima (4 Kolom Sejajar Horizontal) */}
              <div
                className="mt-4 grid gap-3 items-end"
                style={{
                  gridTemplateColumns:
                    handoverSlots.length === 4
                      ? '1.45fr 1fr 1fr 1fr'
                      : `repeat(${handoverSlots.length}, minmax(0, 1fr))`,
                }}
              >
                {handoverSlots.map((slot) => {
                  if (slot.key === 'teknisi' || slot.multi) {
                    const combinedNames = tekSigners.map((t) => t.name).filter(Boolean).join(' / ');
                    return (
                      <div key={slot.key} className="flex flex-col items-center text-center">
                        <div className="h-[13mm] w-full flex items-end justify-center gap-1.5 pb-0.5">
                          {tekSigners.map((ts, idx) => {
                            const url = resolveSignaturePublicUrl(ts.signature_url || ts.storage_path);
                            return url ? (
                              <img
                                key={`${ts.name}-${idx}`}
                                src={url}
                                alt={`TTD ${ts.name}`}
                                className="max-h-[12mm] max-w-[18mm] object-contain"
                              />
                            ) : null;
                          })}
                        </div>
                        <div className="w-full max-w-[46mm] fr13-double-line pb-0.5 text-[7.8pt] leading-tight min-h-[4.2mm]">
                          {combinedNames || '\u00A0'}
                        </div>
                        <div className="text-[8pt] leading-tight mt-0.5">{slot.label}</div>
                      </div>
                    );
                  }

                  const sig = resolveHandoverSingle(slot.key);
                  const imgUrl = resolveSignaturePublicUrl(sig.signature_url || sig.storage_path);
                  return (
                    <div key={slot.key} className="flex flex-col items-center text-center">
                      <div className="h-[13mm] w-full flex items-end justify-center pb-0.5">
                        {imgUrl ? (
                          <img
                            src={imgUrl}
                            alt={`TTD ${slot.label}`}
                            className="max-h-[12mm] max-w-[30mm] object-contain"
                          />
                        ) : sig.status === 'N/A' ? (
                          <span className="text-[8pt] font-semibold">N/A</span>
                        ) : null}
                      </div>
                      <div className="w-full max-w-[34mm] fr13-double-line pb-0.5 text-[8pt] leading-tight min-h-[4.2mm]">
                        {sig.name || '\u00A0'}
                      </div>
                      <div className="text-[8pt] leading-tight mt-0.5">{slot.label}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
