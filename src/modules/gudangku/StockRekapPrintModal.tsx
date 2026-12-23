import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { triggerAutoLightPrint } from '../../components/ui/PrintHeader';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { useTabStore } from '../../stores/useTabStore';
import {
  buildGlobalPrintCss,
  formatCompactDateSlash,
} from '../../lib/globalPrintExport';
import {
  buildStockRekapMetaTexts,
  computeStockRekapTotals,
  exportStockRekapExcel,
  exportStockRekapPdf,
  formatRekapNumber,
  formatSignerDisplay,
  getStatusCellPalette,
  type StockRekapExportOptions,
} from '../../utils/stockRekapExport';

interface StockRekapPrintModalProps {
  open: boolean;
  onClose: () => void;
  options: StockRekapExportOptions | null;
}

const COL_WIDTHS_PCT = [
  '3.6%', // 1. No.
  '9.0%', // 2. Kode Sparepart
  '26.0%', // 3. Nama Sparepart
  '5.1%', // 4. Satuan
  '6.1%', // 5. Awal
  '6.1%', // 6. Masuk
  '6.1%', // 7. Keluar
  '6.1%', // 8. Akhir
  '6.1%', // 9. Minimal
  '9.4%', // 10. Status
  '8.3%', // 11. Tgl Update
  '8.1%', // 12. Verifikasi
] as const;

export const StockRekapPrintModal: React.FC<StockRekapPrintModalProps> = ({
  open,
  onClose,
  options,
}) => {
  const [busyPdf, setBusyPdf] = useState(false);
  const [busyXlsx, setBusyXlsx] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const activePic = useShiftSessionStore((s) => s.activePic);
  const currentUser = useTabStore((s) => s.currentUser);
  const printerName =
    activePic?.nama?.trim() ||
    currentUser?.full_name?.trim() ||
    currentUser?.username?.trim() ||
    '-';
  const printedAtWib = new Date().toLocaleString('id-ID', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  });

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

  if (!open || !options) return null;

  const { title, periodInfoLine, footnote1, footnote2 } = buildStockRekapMetaTexts(options);
  const totals = computeStockRekapTotals(options.rows);
  const printCss = buildGlobalPrintCss('rekap-stok-a4-landscape');

  const handlePrint = () => {
    triggerAutoLightPrint();
  };

  const handleDownloadPdf = async () => {
    if (busyPdf) return;
    setBusyPdf(true);
    try {
      await exportStockRekapPdf(options);
    } finally {
      setBusyPdf(false);
    }
  };

  const handleDownloadExcel = async () => {
    if (busyXlsx) return;
    setBusyXlsx(true);
    try {
      await exportStockRekapExcel(options);
    } finally {
      setBusyXlsx(false);
    }
  };

  const renderColGroup = () => (
    <colgroup>
      {COL_WIDTHS_PCT.map((w, idx) => (
        <col key={idx} style={{ width: w }} />
      ))}
    </colgroup>
  );

  const content = (
    <div
      className="qr-print-portal-root fixed inset-0 z-[1050] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Pratinjau Cetak Rekapitulasi Persediaan Sparepart Maintenance"
    >
      <style>{`
        ${printCss}
        .rekap-sheet {
          font-family: Arial, Helvetica, sans-serif;
          color: #000000;
          background: #ffffff;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        .rekap-table {
          width: 100%;
          border-collapse: collapse;
          table-layout: fixed;
          font-size: 7.8pt;
        }
        .rekap-table th,
        .rekap-table td {
          border: 1px solid #334155;
          padding: 3px 5px;
          vertical-align: middle;
          word-wrap: break-word;
          overflow-wrap: break-word;
        }
        .rekap-hdr-table {
          width: 100%;
          border-collapse: collapse;
          table-layout: fixed;
        }
        .rekap-hdr-table td {
          border: 1px solid #334155;
          padding: 3px 6px;
          vertical-align: middle;
        }
      `}</style>

      {/* Toolbar Preview (Non-Print) */}
      <div className="no-print shrink-0 bg-white dark:bg-[#152033] border-b border-slate-200 dark:border-slate-700/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 flex items-center justify-center text-amber-700 dark:text-amber-300">
            <FlaticonIcon name="print" variant="sr" size="sm" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Pratinjau Cetak — Rekapitulasi Persediaan Sparepart
            </h2>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              A4 Landscape · Margin 1 cm semua sisi · Fit to Width · Repeat Header ·{' '}
              <strong className="text-amber-800 dark:text-amber-300">{options.rows.length} item</strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <TactileButton
            variant="secondary"
            icon="file-excel"
            disabled={busyXlsx}
            onClick={handleDownloadExcel}
            className="px-3 py-1.5 text-xs"
          >
            {busyXlsx ? 'Menyiapkan...' : 'Unduh Excel (.xlsx)'}
          </TactileButton>
          <TactileButton
            variant="secondary"
            icon="document"
            disabled={busyPdf}
            onClick={handleDownloadPdf}
            className="px-3 py-1.5 text-xs"
          >
            {busyPdf ? 'Membuat PDF...' : 'Unduh PDF (.pdf)'}
          </TactileButton>
          <TactileButton
            variant="gold"
            icon="print"
            onClick={handlePrint}
            className="px-4 py-1.5 text-xs"
          >
            Cetak (Print)
          </TactileButton>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-100/80 dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.08] text-slate-700 dark:text-slate-200 cursor-pointer transition-colors"
            aria-label="Tutup Pratinjau"
          >
            <FlaticonIcon name="cross-small" size="md" />
          </button>
        </div>
      </div>

      {/* Canvas Area */}
      <div className="qr-print-scroll-body flex-1 overflow-y-auto p-4 sm:p-6 bg-white dark:bg-[#182234]">
        <div
          className="rekap-sheet print-sheet-white print-sheet-fluid global-print-page mx-auto shadow-2xl"
          style={{
            width: '297mm',
            minHeight: '210mm',
            padding: '10mm',
            boxSizing: 'border-box',
          }}
        >
          {/* A & B: Header Dokumen (3 Baris) + Info Periode (Baris 4) */}
          <table className="rekap-hdr-table">
            {renderColGroup()}
            <tbody>
              <tr style={{ height: '21px' }}>
                <td colSpan={2} rowSpan={3} className="text-center bg-white">
                  {!logoError ? (
                    <img
                      src="/images/logo-lbi.svg"
                      alt="Logo PT Laukita Bersama Indonesia"
                      onError={() => setLogoError(true)}
                      className="mx-auto object-contain"
                      style={{ maxHeight: '54px', maxWidth: '100%' }}
                    />
                  ) : (
                    <span className="font-bold text-[9pt] text-[#D41944]">
                      PT Laukita Bersama Indonesia
                    </span>
                  )}
                </td>
                <td
                  colSpan={8}
                  rowSpan={3}
                  className="text-center font-bold bg-white"
                  style={{ fontSize: '13.5pt' }}
                >
                  {title}
                </td>
                <td className="font-bold bg-white text-[8pt]">Doc No. :</td>
                <td className="bg-white text-[8pt]">{options.docNo || ''}</td>
              </tr>
              <tr style={{ height: '21px' }}>
                <td className="font-bold bg-white text-[8pt]">Rev No. :</td>
                <td className="bg-white text-[8pt]">{options.revNo || ''}</td>
              </tr>
              <tr style={{ height: '21px' }}>
                <td className="font-bold bg-white text-[8pt]">Rev. :</td>
                <td className="bg-white text-[8pt]">{options.revDate || ''}</td>
              </tr>
              <tr>
                <td
                  colSpan={12}
                  className="font-semibold text-[8pt]"
                  style={{ backgroundColor: '#F8FAFC', color: '#1E293B' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>{periodInfoLine}</span>
                    <span className="font-normal text-[7.5pt] text-slate-600 tabular-nums">
                      Dicetak: {printedAtWib} WIB · Pencetak: {printerName}
                    </span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          {/* C, D, E: Tabel 12 Kolom (Repeat Header 2 Baris Otomatis + Isi + Total) */}
          <table className="rekap-table global-print-table" style={{ marginTop: '-1px' }}>
            {renderColGroup()}
            <thead>
              <tr style={{ backgroundColor: '#D9D9D9' }}>
                <th rowSpan={2} className="text-center font-bold">
                  No.
                </th>
                <th rowSpan={2} className="text-center font-bold">
                  Kode Sparepart
                </th>
                <th rowSpan={2} className="text-center font-bold">
                  Nama Sparepart
                </th>
                <th rowSpan={2} className="text-center font-bold">
                  Satuan
                </th>
                <th colSpan={3} className="text-center font-bold">
                  Data Kartu Stok
                </th>
                <th colSpan={3} className="text-center font-bold">
                  Rekap Stok
                </th>
                <th rowSpan={2} className="text-center font-bold">
                  Tgl Update
                </th>
                <th rowSpan={2} className="text-center font-bold">
                  Verifikasi
                </th>
              </tr>
              <tr style={{ backgroundColor: '#D9D9D9' }}>
                <th className="text-center font-bold">Awal</th>
                <th className="text-center font-bold">Masuk</th>
                <th className="text-center font-bold">Keluar</th>
                <th className="text-center font-bold" style={{ backgroundColor: '#A9D08E' }}>
                  Akhir
                </th>
                <th className="text-center font-bold">Minimal</th>
                <th className="text-center font-bold">Status</th>
              </tr>
            </thead>
            <tbody>
              {options.rows.length === 0 ? (
                <tr>
                  <td colSpan={12} className="text-center py-4 italic text-slate-500">
                    Tidak ada item sparepart yang sesuai dengan filter periode, kategori, dan kondisi stok.
                  </td>
                </tr>
              ) : (
                options.rows.map((item, idx) => {
                  const pal = getStatusCellPalette(item.status_stok);
                  const minNum = Number(item.min_stock || 0);
                  const isAlert = item.status_stok === 'Menipis' || item.status_stok === 'Habis';
                  return (
                    <tr key={item.sparepart_id}>
                      <td className="text-center tabular-nums">{idx + 1}</td>
                      <td className="text-left font-mono text-[7.3pt]">{item.part_code}</td>
                      <td className="text-left">{item.part_name}</td>
                      <td className="text-center">{item.unit || 'pcs'}</td>
                      <td className="text-right tabular-nums">
                        {formatRekapNumber(item.stok_awal)}
                      </td>
                      <td className="text-right tabular-nums">
                        {formatRekapNumber(item.stok_masuk)}
                      </td>
                      <td className="text-right tabular-nums">
                        {formatRekapNumber(item.stok_keluar)}
                      </td>
                      <td className="text-right tabular-nums font-semibold">
                        {formatRekapNumber(item.stok_akhir)}
                      </td>
                      <td className="text-right tabular-nums">
                        {minNum > 0 ? formatRekapNumber(minNum) : ''}
                      </td>
                      <td
                        className="text-center"
                        style={{
                          backgroundColor: pal.bgHex,
                          color: pal.fgHex,
                          fontWeight: isAlert ? 700 : 600,
                        }}
                      >
                        {item.status_stok}
                      </td>
                      <td className="text-center tabular-nums">
                        {formatCompactDateSlash(item.tgl_update)}
                      </td>
                      <td className="text-center">{item.verifikasi || 'Belum'}</td>
                    </tr>
                  );
                })
              )}
              {/* E. Baris Total */}
              <tr style={{ backgroundColor: '#D9D9D9', fontWeight: 700 }}>
                <td />
                <td />
                <td className="text-left font-bold">Total</td>
                <td />
                <td className="text-right tabular-nums">{formatRekapNumber(totals.awal)}</td>
                <td className="text-right tabular-nums">{formatRekapNumber(totals.masuk)}</td>
                <td className="text-right tabular-nums">{formatRekapNumber(totals.keluar)}</td>
                <td className="text-right tabular-nums">{formatRekapNumber(totals.akhir)}</td>
                <td />
                <td />
                <td />
                <td />
              </tr>
            </tbody>
          </table>

          {/* F. Catatan Kaki (2 Baris) + G. Area Tanda Tangan (3 Kolom Sejajar) */}
          <div className="global-print-avoid-break mt-3 space-y-1 text-[7.5pt] text-slate-700 italic">
            <p>{footnote1}</p>
            <p>{footnote2}</p>
          </div>

          <div className="global-print-avoid-break mt-5 grid grid-cols-3 text-center text-[8.5pt] text-black">
            <div>
              <p>Dibuat oleh,</p>
              <div style={{ height: '48px' }} />
              <p className="font-bold">{formatSignerDisplay(options.dibuatOleh)}</p>
            </div>
            <div>
              <p>Diperiksa oleh,</p>
              <div style={{ height: '48px' }} />
              <p className="font-bold">(..............................)</p>
            </div>
            <div>
              <p>Diketahui oleh,</p>
              <div style={{ height: '48px' }} />
              <p className="font-bold">(..............................)</p>
            </div>
          </div>

          {/* Info Penomoran Halaman saat Preview Layar (Saat print diganti counter @page otomatis) */}
          <div className="no-print mt-6 pt-2 border-t border-slate-200 flex items-center justify-between text-[7.5pt] text-slate-500">
            <span>PT Laukita Bersama Indonesia · Rekapitulasi Persediaan Sparepart Maintenance</span>
            <span>Penomoran otomatis di footer cetak: Halaman 1 dari N</span>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(content, document.body);
};
