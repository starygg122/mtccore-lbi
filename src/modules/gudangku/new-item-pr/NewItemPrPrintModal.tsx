import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  resolveSignatureImageUrl,
  type NewItemPrRecord,
} from '../../../hooks/useNewItemPrQueries';
import { FlaticonIcon } from '../../../components/ui/FlaticonIcon';
import { TactileButton } from '../../../components/ui/MotionPrimitives';

interface NewItemPrPrintModalProps {
  open: boolean;
  onClose: () => void;
  record: NewItemPrRecord | null;
}

function formatDateDdmmyyyy(iso?: string | null): string {
  if (!iso) return '-';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatQtyClean(val?: number | null): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '';
  const num = Number(val);
  return Number.isInteger(num)
    ? String(num)
    : num.toLocaleString('id-ID', { maximumFractionDigits: 3 });
}

/**
 * Print / Export PDF Pixel-Perfect A4 Landscape:
 * - @page { size: A4 landscape; margin: 1cm 0.5cm 1cm 0.5cm; }
 * - Tanpa bagian "Tujuan" dan "Ruang Lingkup"
 * - Kop 3 kolom + Logo LBI lokal (/images/logo-lbi.svg)
 * - Blok info 2 kolom + Tabel 11 kolom persis dokumen fisik + diagonal split "sudah / belum"
 * - Minimum 11 baris (otomatis lanjut jika > 11 item) + catatan kaki italic + 2 kolom TTD digital
 */
export const NewItemPrPrintModal: React.FC<NewItemPrPrintModalProps> = ({
  open,
  onClose,
  record,
}) => {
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

  const [failedImgs, setFailedImgs] = useState<Record<string, boolean>>({});
  const recordId = record?.id || '';

  if (!open || !record) return null;

  const techSigUrl = resolveSignatureImageUrl(record.tech_signature_path, record.tech_signature_url);
  const coordSigUrl = resolveSignatureImageUrl(
    record.coordinator_signature_path,
    record.coordinator_signature_url
  );
  const logoFailed = Boolean(failedImgs[`${recordId}:logo`]);
  const techFailed = Boolean(failedImgs[`${recordId}:tech`]);
  const coordFailed = Boolean(failedImgs[`${recordId}:coord`]);

  const totalRows = Math.max(11, record.items.length);
  const displayRows = Array.from({ length: totalRows }, (_, idx) => ({
    no: idx + 1,
    item: record.items[idx] || null,
  }));

  const handlePrint = () => {
    document.documentElement.classList.remove('dark');
    document.documentElement.style.colorScheme = 'light';
    document.documentElement.style.backgroundColor = '#ffffff';
    document.body.style.backgroundColor = '#ffffff';
    window.print();
  };

  const content = (
    <div
      className="qr-print-portal-root fixed inset-0 z-[1050] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`Export PDF Form Permintaan Pembelian Barang Baru ${record.request_code}`}
    >
      <style>{`
        .fpb-sheet {
          font-family: Arial, Helvetica, sans-serif;
          color: #000000;
          background: #ffffff;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        .fpb-table {
          width: 100%;
          border-collapse: collapse;
          table-layout: fixed;
        }
        .fpb-table th,
        .fpb-table td {
          border: 1px solid #8c8c8c;
        }
        .fpb-kop-table {
          width: 100%;
          border-collapse: collapse;
          table-layout: fixed;
        }
        .fpb-kop-table td {
          border: 1px solid #000000;
        }
        .fpb-diag-cell {
          position: relative;
          padding: 0 !important;
          overflow: hidden;
        }
        .fpb-diag-inner {
          position: relative;
          width: 100%;
          height: 22px;
          min-height: 22px;
        }
        @media print {
          @page {
            size: A4 landscape;
            margin: 1cm 0.5cm 1cm 0.5cm;
          }
          html, body {
            background: #ffffff !important;
            color: #000000 !important;
          }
          .fpb-sheet {
            width: 100% !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            box-shadow: none !important;
          }
          .fpb-table thead {
            display: table-header-group;
          }
          .fpb-table tr {
            break-inside: avoid;
            page-break-inside: avoid;
          }
          .fpb-sign-block {
            break-inside: avoid;
            page-break-inside: avoid;
          }
        }
      `}</style>

      {/* Toolbar Preview (no-print) */}
      <div className="no-print bg-white dark:bg-[#152033] border-b border-slate-200 dark:border-slate-700/60 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
            <FlaticonIcon name="document" variant="sr" size="md" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
              Export PDF — Form Permintaan Pembelian Barang Baru ({record.request_code})
            </h3>
            <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate">
              A4 Landscape · Margin Kiri/Kanan 0.5 cm, Atas/Bawah 1 cm
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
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
            className="px-4 py-2 text-xs font-semibold"
          >
            Cetak / Simpan PDF (A4 Landscape)
          </TactileButton>
        </div>
      </div>

      {/* Preview Lembar A4 Landscape (297mm - 10mm = 287mm lebar cetak efektif) */}
      <div className="qr-print-scroll-body flex-1 overflow-auto p-4 sm:p-6 flex justify-center">
        <div
          className="print-sheet-white fpb-sheet shadow-2xl box-border"
          style={{
            width: '287mm',
            minHeight: '190mm',
            padding: '5mm 4mm',
          }}
        >
          {/* 1. KOP SURAT (HEADER BOX 3 KOLOM) */}
          <table className="fpb-kop-table">
            <colgroup>
              <col style={{ width: '8.5%' }} />
              <col style={{ width: '75.5%' }} />
              <col style={{ width: '16%' }} />
            </colgroup>
            <tbody>
              <tr>
                <td
                  rowSpan={3}
                  className="align-middle text-center bg-white"
                  style={{ padding: '2px', overflow: 'hidden', height: '62px' }}
                >
                  {!logoFailed ? (
                    <img
                      src="/images/logo-lbi.svg"
                      alt="PT Laukita Bersama Indonesia"
                      loading="eager"
                      decoding="sync"
                      onError={() =>
                        setFailedImgs((prev) => ({ ...prev, [`${recordId}:logo`]: true }))
                      }
                      style={{
                        width: '94%',
                        height: '58px',
                        margin: '0 auto',
                        display: 'block',
                        objectFit: 'contain',
                        transform: 'scale(1.42)',
                        transformOrigin: 'center center',
                      }}
                    />
                  ) : (
                    <span style={{ fontSize: '8pt', fontWeight: 700, color: '#000000' }}>LBI</span>
                  )}
                </td>
                <td
                  rowSpan={2}
                  className="align-middle text-center bg-white"
                  style={{ padding: '4px 8px' }}
                >
                  <div
                    style={{
                      fontSize: '15pt',
                      fontWeight: 700,
                      letterSpacing: '0.2px',
                      lineHeight: 1.15,
                      color: '#000000',
                    }}
                  >
                    FORM PERMINTAAN PEMBELIAN BARANG BARU
                  </div>
                </td>
                <td
                  className="align-middle text-left bg-white"
                  style={{ fontSize: '7.5pt', padding: '2px 6px', lineHeight: 1.2 }}
                >
                  <span style={{ display: 'inline-block', width: '44px' }}>Doc No.</span>:{' '}
                  <span style={{ fontWeight: 600 }}>{record.doc_no || ''}</span>
                </td>
              </tr>
              <tr>
                <td
                  className="align-middle text-left bg-white"
                  style={{ fontSize: '7.5pt', padding: '2px 6px', lineHeight: 1.2 }}
                >
                  <span style={{ display: 'inline-block', width: '44px' }}>Rev No.</span>:{' '}
                  <span style={{ fontWeight: 600 }}>{record.rev_no || ''}</span>
                </td>
              </tr>
              <tr>
                <td
                  className="align-middle text-center bg-white"
                  style={{
                    fontSize: '8pt',
                    fontStyle: 'italic',
                    padding: '2px 6px',
                    lineHeight: 1.18,
                    color: '#222222',
                  }}
                >
                  Diisi oleh Tim Teknisi Maintenance — untuk permintaan barang jenis BARU (belum terdaftar di master stok gudang)
                </td>
                <td
                  className="align-middle text-left bg-white"
                  style={{ fontSize: '7.5pt', padding: '2px 6px', lineHeight: 1.2 }}
                >
                  <span style={{ display: 'inline-block', width: '44px' }}>Rev.</span>:{' '}
                  <span style={{ fontWeight: 600 }}>{record.rev_date || ''}</span>
                </td>
              </tr>
            </tbody>
          </table>

          {/* 2. BLOK INFO PENGAJUAN (2 KOLOM — TANPA TUJUAN & RUANG LINGKUP) */}
          <div style={{ marginTop: '8px', marginBottom: '7px', fontSize: '8.5pt' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <tbody>
                <tr>
                  <td style={{ width: '44%', padding: '2px 0', verticalAlign: 'bottom' }}>
                    <span style={{ fontWeight: 700 }}>Nama Teknisi : </span>
                    <span
                      style={{
                        display: 'inline-block',
                        minWidth: '175px',
                        borderBottom: '1px solid #000000',
                        padding: '0 4px 1px',
                        fontWeight: 600,
                      }}
                    >
                      {record.technician_name || ''}
                    </span>
                  </td>
                  <td style={{ width: '56%', padding: '2px 0', verticalAlign: 'bottom' }}>
                    <span style={{ fontWeight: 700 }}>Shift / Jam : </span>
                    <span
                      style={{
                        display: 'inline-block',
                        minWidth: '175px',
                        borderBottom: '1px solid #000000',
                        padding: '0 4px 1px',
                        fontWeight: 600,
                      }}
                    >
                      {record.shift_label || `Shift ${record.shift}`}
                    </span>
                  </td>
                </tr>
                <tr>
                  <td style={{ padding: '4px 0 2px', verticalAlign: 'bottom' }}>
                    <span style={{ fontWeight: 700 }}>Tanggal Pengajuan : </span>
                    <span
                      style={{
                        display: 'inline-block',
                        minWidth: '148px',
                        borderBottom: '1px solid #000000',
                        padding: '0 4px 1px',
                        fontWeight: 600,
                      }}
                    >
                      {formatDateDdmmyyyy(record.request_date)}
                    </span>
                  </td>
                  <td style={{ padding: '4px 0 2px', verticalAlign: 'bottom' }}>
                    <span style={{ fontWeight: 700 }}>No. WO / PM (jika ada) : </span>
                    <span
                      style={{
                        display: 'inline-block',
                        minWidth: '150px',
                        borderBottom: '1px solid #000000',
                        padding: '0 4px 1px',
                        fontWeight: 600,
                      }}
                    >
                      {record.wo_pm_number?.trim() ? record.wo_pm_number.trim() : '-'}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* 3. TABEL 11 KOLOM (PERSIS DOKUMEN FISIK, MINIMAL 11 BARIS) */}
          <table className="fpb-table">
            <colgroup>
              <col style={{ width: '3%' }} />
              <col style={{ width: '21%' }} />
              <col style={{ width: '11%' }} />
              <col style={{ width: '11%' }} />
              <col style={{ width: '8%' }} />
              <col style={{ width: '5%' }} />
              <col style={{ width: '5.5%' }} />
              <col style={{ width: '6.5%' }} />
              <col style={{ width: '7.5%' }} />
              <col style={{ width: '8.5%' }} />
              <col style={{ width: '13%' }} />
            </colgroup>
            <thead>
              <tr style={{ backgroundColor: '#ffffff', fontSize: '8pt', fontWeight: 700 }}>
                <th className="text-center align-middle" style={{ padding: '4px 2px' }}>
                  No
                </th>
                <th className="text-center align-middle" style={{ padding: '4px 4px' }}>
                  Nama Sparepart &amp; Spesifikasi Teknis
                </th>
                <th className="text-center align-middle" style={{ padding: '4px 3px' }}>
                  Part No. / Merek
                </th>
                <th className="text-center align-middle" style={{ padding: '4px 3px' }}>
                  Mesin / Unit
                </th>
                <th className="text-center align-middle" style={{ padding: '4px 3px' }}>
                  Jenis kebutuhan
                </th>
                <th className="text-center align-middle" style={{ padding: '4px 2px' }}>
                  Qty Diminta
                </th>
                <th className="text-center align-middle" style={{ padding: '4px 2px' }}>
                  Satuan
                </th>
                <th className="text-center align-middle" style={{ padding: '4px 2px' }}>
                  Prioritas
                </th>
                <th className="text-center align-middle" style={{ padding: '4px 2px' }}>
                  Foto info ke grup
                </th>
                <th
                  className="text-center align-middle"
                  style={{ padding: '4px 3px', fontSize: '7.2pt', lineHeight: 1.15 }}
                >
                  isi sudah diajukan (admin)
                </th>
                <th className="text-center align-middle" style={{ padding: '4px 4px' }}>
                  Keterangan
                </th>
              </tr>
            </thead>
            <tbody>
              {displayRows.map(({ no, item }) => {
                const isSudah = item?.foto_info_grup === 'Sudah';
                const isBelum = item?.foto_info_grup === 'Belum';
                return (
                  <tr key={no} style={{ fontSize: '7.8pt', height: '24px' }}>
                    <td className="text-center align-middle" style={{ padding: '2px 2px' }}>
                      {no}
                    </td>
                    <td
                      className="text-left align-middle"
                      style={{ padding: '2px 4px', wordBreak: 'break-word', lineHeight: 1.2 }}
                    >
                      {item?.nama_spek || ''}
                    </td>
                    <td
                      className="text-left align-middle"
                      style={{ padding: '2px 4px', wordBreak: 'break-word', lineHeight: 1.2 }}
                    >
                      {item?.part_no_merk || ''}
                    </td>
                    <td
                      className="text-left align-middle"
                      style={{ padding: '2px 4px', wordBreak: 'break-word', lineHeight: 1.2 }}
                    >
                      {item?.mesin_unit || ''}
                    </td>
                    <td className="text-center align-middle" style={{ padding: '2px 3px' }}>
                      {item?.jenis_kebutuhan || ''}
                    </td>
                    <td
                      className="text-center align-middle tabular-nums"
                      style={{ padding: '2px 2px', fontWeight: item ? 600 : 400 }}
                    >
                      {item ? formatQtyClean(item.qty_diminta) : ''}
                    </td>
                    <td className="text-center align-middle" style={{ padding: '2px 2px' }}>
                      {item?.satuan || ''}
                    </td>
                    <td
                      className="text-center align-middle"
                      style={{
                        padding: '2px 2px',
                        fontWeight: item && item.prioritas !== 'Normal' ? 700 : 400,
                      }}
                    >
                      {item?.prioritas || ''}
                    </td>
                    {/* Kolom 9: Sel Diagonal Split sudah / belum */}
                    <td className="fpb-diag-cell align-middle">
                      <div className="fpb-diag-inner">
                        <svg
                          viewBox="0 0 100 100"
                          preserveAspectRatio="none"
                          style={{
                            position: 'absolute',
                            inset: 0,
                            width: '100%',
                            height: '100%',
                            pointerEvents: 'none',
                          }}
                        >
                          <line
                            x1="0"
                            y1="100"
                            x2="100"
                            y2="0"
                            stroke="#8c8c8c"
                            strokeWidth="1"
                            vectorEffect="non-scaling-stroke"
                          />
                        </svg>
                        <span
                          style={{
                            position: 'absolute',
                            top: '1px',
                            left: '3px',
                            fontSize: '6.6pt',
                            lineHeight: 1.1,
                            fontWeight: isSudah ? 700 : 400,
                            fontStyle: item ? 'normal' : 'italic',
                            color: item ? (isSudah ? '#000000' : '#888888') : '#666666',
                            textDecoration: isBelum ? 'line-through' : 'none',
                            border: isSudah ? '1.1px solid #000000' : 'none',
                            borderRadius: isSudah ? '999px' : '0',
                            padding: isSudah ? '0 3px' : '0',
                            backgroundColor: isSudah ? '#ffffff' : 'transparent',
                          }}
                        >
                          sudah
                        </span>
                        <span
                          style={{
                            position: 'absolute',
                            bottom: '1px',
                            right: '3px',
                            fontSize: '6.6pt',
                            lineHeight: 1.1,
                            fontWeight: isBelum ? 700 : 400,
                            fontStyle: item ? 'normal' : 'italic',
                            color: item ? (isBelum ? '#000000' : '#888888') : '#666666',
                            textDecoration: isSudah ? 'line-through' : 'none',
                            border: isBelum ? '1.1px solid #000000' : 'none',
                            borderRadius: isBelum ? '999px' : '0',
                            padding: isBelum ? '0 3px' : '0',
                            backgroundColor: isBelum ? '#ffffff' : 'transparent',
                          }}
                        >
                          belum
                        </span>
                      </div>
                    </td>
                    {/* Kolom 10: isi sudah diajukan (admin) — shading abu muda seperti template fisik */}
                    <td
                      className="text-center align-middle"
                      style={{
                        padding: '2px 3px',
                        backgroundColor: '#f2f2f2',
                        wordBreak: 'break-word',
                        fontWeight: item?.admin_pr_status ? 600 : 400,
                      }}
                    >
                      {item?.admin_pr_status || ''}
                    </td>
                    <td
                      className="text-left align-middle"
                      style={{ padding: '2px 4px', wordBreak: 'break-word', lineHeight: 1.2 }}
                    >
                      {item?.keterangan || ''}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {/* 4. CATATAN KAKI ITALIC TEPAT DI BAWAH TABEL */}
          <p
            style={{
              marginTop: '5px',
              marginBottom: '8px',
              fontSize: '7pt',
              fontStyle: 'italic',
              color: '#555555',
              lineHeight: 1.25,
            }}
          >
            Keterangan: Sel kuning diisi oleh Teknisi. Kolom &quot;Stok Gudang&quot; (abu-abu) diisi oleh Petugas Gudang saat verifikasi. Baris bercetak miring adalah contoh pengisian, bukan data permintaan.
          </p>

          {/* 5. BLOK TANDA TANGAN 2 KOLOM BAWAH */}
          <div className="fpb-sign-block" style={{ marginTop: '4px', paddingTop: '2px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <tbody>
                <tr>
                  <td style={{ width: '50%', textAlign: 'center', verticalAlign: 'top' }}>
                    <div style={{ fontSize: '8.5pt', fontWeight: 700, marginBottom: '2px' }}>
                      Diajukan oleh
                    </div>
                    <div
                      style={{
                        height: '62px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        margin: '0 auto',
                      }}
                    >
                      {techSigUrl && !techFailed ? (
                        <img
                          src={techSigUrl}
                          alt="TTD Teknisi"
                          loading="eager"
                          decoding="sync"
                          onError={() =>
                            setFailedImgs((prev) => ({ ...prev, [`${recordId}:tech`]: true }))
                          }
                          style={{
                            maxHeight: '60px',
                            maxWidth: '185px',
                            width: 'auto',
                            height: 'auto',
                            display: 'block',
                            margin: '0 auto',
                            objectFit: 'contain',
                          }}
                        />
                      ) : null}
                    </div>
                    <div
                      style={{
                        textAlign: 'center',
                        fontSize: '8.5pt',
                        fontWeight: 600,
                        marginTop: '3px',
                      }}
                    >
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'baseline',
                          justifyContent: 'center',
                          gap: '4px',
                        }}
                      >
                        <span>(</span>
                        <span
                          style={{
                            display: 'inline-block',
                            minWidth: '165px',
                            borderBottom: '1px solid #000000',
                            textAlign: 'center',
                            padding: '0 8px 1px',
                            lineHeight: 1.2,
                          }}
                        >
                          {record.technician_name?.trim() || '\u00A0'}
                        </span>
                        <span>)</span>
                      </span>
                    </div>
                    <div style={{ fontSize: '8.5pt', fontWeight: 700, marginTop: '2px' }}>
                      (Teknisi)
                    </div>
                  </td>

                  <td style={{ width: '50%', textAlign: 'center', verticalAlign: 'top' }}>
                    <div style={{ fontSize: '8.5pt', fontWeight: 700, marginBottom: '2px' }}>
                      Diperiksa &amp; Diajukan oleh
                    </div>
                    <div
                      style={{
                        height: '62px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        margin: '0 auto',
                      }}
                    >
                      {coordSigUrl && !coordFailed ? (
                        <img
                          src={coordSigUrl}
                          alt="TTD Koordinator"
                          loading="eager"
                          decoding="sync"
                          onError={() =>
                            setFailedImgs((prev) => ({ ...prev, [`${recordId}:coord`]: true }))
                          }
                          style={{
                            maxHeight: '60px',
                            maxWidth: '185px',
                            width: 'auto',
                            height: 'auto',
                            display: 'block',
                            margin: '0 auto',
                            objectFit: 'contain',
                          }}
                        />
                      ) : null}
                    </div>
                    <div
                      style={{
                        textAlign: 'center',
                        fontSize: '8.5pt',
                        fontWeight: 600,
                        marginTop: '3px',
                      }}
                    >
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'baseline',
                          justifyContent: 'center',
                          gap: '4px',
                        }}
                      >
                        <span>(</span>
                        <span
                          style={{
                            display: 'inline-block',
                            minWidth: '165px',
                            borderBottom: '1px solid #000000',
                            textAlign: 'center',
                            padding: '0 8px 1px',
                            lineHeight: 1.2,
                          }}
                        >
                          {record.coordinator_name?.trim() ? record.coordinator_name.trim() : '\u00A0'}
                        </span>
                        <span>)</span>
                      </span>
                    </div>
                    <div style={{ fontSize: '8.5pt', fontWeight: 700, marginTop: '2px' }}>
                      (Koordinator)
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
