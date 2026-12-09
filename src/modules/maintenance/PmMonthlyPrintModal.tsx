import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PmDisplayMode, PmMonthlyMatrixResult } from '../../utils/pmScheduleEngine';
import {
  OFFICIAL_SIGNERS,
  buildAreaGroupedRows,
  deriveOfficialScheduleKop,
  exportOfficialPmScheduleExcel,
  formatOfficialDateLabel,
  formatOfficialWeekday,
  type PrintPaperSize,
} from '../../utils/pmScheduleOfficialExport';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';

interface PmMonthlyPrintModalProps {
  open: boolean;
  onClose: () => void;
  categoryLabel: string;
  displayMode: PmDisplayMode;
  matrix: PmMonthlyMatrixResult;
}

export const PmMonthlyPrintModal: React.FC<PmMonthlyPrintModalProps> = ({
  open,
  onClose,
  categoryLabel,
  displayMode,
  matrix,
}) => {
  const [paperSize, setPaperSize] = useState<PrintPaperSize>('A4');
  const [exportingXlsx, setExportingXlsx] = useState(false);

  const kop = useMemo(
    () => deriveOfficialScheduleKop(categoryLabel, matrix.year),
    [categoryLabel, matrix.year]
  );

  const groupedRows = useMemo(() => buildAreaGroupedRows(matrix.rows), [matrix.rows]);

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('printing-qr-sheet');
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.classList.remove('printing-qr-sheet');
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const isPlanOnly = displayMode === 'rencana';
  const isA3 = paperSize === 'A3';
  const printTitle = `MASTER PREVENTIVE SCHEDULE ${kop.buildingTitle} - ${kop.areaTitle} (${matrix.monthLabel})`;

  // Ukuran kolom proporsional agar saat ganti A4 <-> A3 struktur tetap terkunci & presisi
  const areaColWidth = isA3 ? '92px' : '64px';
  const noColWidth = isA3 ? '24px' : '18px';
  const mesinColWidth = isA3 ? '175px' : '116px';
  const sheetWidthCss = isA3 ? '404mm' : '285mm';
  const sheetMinHeightCss = isA3 ? '275mm' : '194mm';

  const handleQuickExcel = async () => {
    setExportingXlsx(true);
    try {
      await exportOfficialPmScheduleExcel({
        matrix,
        rows: matrix.rows,
        dailyPlanTotals: matrix.dailyTotalPlan,
        dailyDoneTotals: matrix.dailyTotalDone,
        grandPlanTotal: matrix.grandTotalPlan,
        grandDoneTotal: matrix.grandTotalDone,
        categoryLabel,
        displayMode,
        paperSize,
      });
    } finally {
      setExportingXlsx(false);
    }
  };

  const content = (
    <div
      className="qr-print-portal-root fixed inset-0 z-[1050] bg-black/80 backdrop-blur-xs flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={printTitle}
    >
      <style>{`
        .pm-official-sheet {
          font-family: 'Times New Roman', Georgia, serif;
          color: #000000;
          background: #ffffff;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        .pm-official-kop,
        .pm-official-table {
          width: 100%;
          table-layout: fixed;
          border-collapse: collapse;
        }
        .pm-official-date-vert {
          writing-mode: vertical-rl;
          transform: rotate(180deg);
          white-space: nowrap;
          display: inline-block;
          line-height: 1;
        }
        @media print {
          @page {
            size: ${isA3 ? 'A3 landscape' : 'A4 landscape'};
            margin: ${isA3 ? '7mm' : '5mm'};
          }
          html, body {
            background: #ffffff !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .pm-official-sheet {
            width: 100% !important;
            min-height: 0 !important;
            padding: 0 !important;
            margin: 0 !important;
            box-shadow: none !important;
          }
          .pm-official-table thead {
            display: table-header-group !important;
          }
          .pm-official-table tfoot {
            display: table-footer-group !important;
          }
          .pm-official-table tr {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
        }
      `}</style>

      {/* Toolbar Preview (No-Print) */}
      <div className="no-print bg-[#0E1117] border-b border-white/[0.08] px-4 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/35 text-[#F3DC99] flex items-center justify-center shrink-0">
            <FlaticonIcon name="print" variant="sr" size="sm" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-semibold text-[#F8FAFC] truncate">
              MASTER PREVENTIVE SCHEDULE {kop.buildingTitle} · {matrix.monthLabel}
            </h3>
            <p className="text-[11px] text-[#A1A1AA]">
              Mode: {isPlanOnly ? 'Rencana (P saja)' : 'Lengkap (P / D / PD / !)'} · {matrix.rows.length} mesin · Skala terkunci {paperSize} Landscape
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Pilihan Kertas A4 / A3 Landscape */}
          <div className="inline-flex items-center rounded-xl bg-[#0B0D12] border border-white/[0.1] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setPaperSize('A4')}
              className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition-colors ${
                paperSize === 'A4'
                  ? 'bg-[#D4AF37] text-[#0B0D12]'
                  : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
              }`}
            >
              A4 Landscape
            </button>
            <button
              type="button"
              onClick={() => setPaperSize('A3')}
              className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition-colors ${
                paperSize === 'A3'
                  ? 'bg-[#D4AF37] text-[#0B0D12]'
                  : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
              }`}
            >
              A3 Landscape
            </button>
          </div>

          <TactileButton
            variant="obsidian"
            onClick={handleQuickExcel}
            disabled={exportingXlsx}
            icon="file-excel"
            className="px-3 py-1.5 text-xs"
          >
            {exportingXlsx ? 'Menyiapkan...' : `Excel (${paperSize})`}
          </TactileButton>

          <TactileButton
            variant="secondary"
            onClick={onClose}
            icon="cross-small"
            className="px-3 py-1.5 text-xs"
          >
            Tutup
          </TactileButton>

          <TactileButton
            variant="gold"
            onClick={() => window.print()}
            icon="print"
            iconVariant="sr"
            className="px-4 py-1.5 text-xs"
          >
            Cetak {paperSize} Landscape
          </TactileButton>
        </div>
      </div>

      {/* White Paper Sheet (A4 / A3 Landscape) */}
      <div className="qr-print-scroll-body flex-1 overflow-auto p-3 sm:p-5 flex justify-center">
        <div
          style={{ width: sheetWidthCss, minHeight: sheetMinHeightCss }}
          className={`pm-official-sheet print-sheet-white print-sheet-fluid p-[5mm] shadow-2xl ${
            isA3 ? 'text-[8pt]' : 'text-[6.5pt]'
          } leading-tight`}
        >
          {/* =============================================================== */}
          {/* KOP RESMI (Sama Persis Gambar ke-3: Logo | Judul+Area | Doc+5 TTD) */}
          {/* =============================================================== */}
          <table className="pm-official-kop border border-black mb-1.5">
            <colgroup>
              <col style={{ width: '12%' }} />
              <col style={{ width: '40%' }} />
              <col style={{ width: '9.6%' }} />
              <col style={{ width: '9.6%' }} />
              <col style={{ width: '9.6%' }} />
              <col style={{ width: '9.6%' }} />
              <col style={{ width: '9.6%' }} />
            </colgroup>
            <tbody>
              {/* Baris 1: Logo (rowSpan 4) | Judul (rowSpan 3) | No Dokumen | Rev. No | Rev. Date */}
              <tr>
                <td
                  rowSpan={4}
                  className="border border-black bg-white text-center align-middle p-1"
                >
                  <div className="w-full flex items-center justify-center overflow-hidden">
                    <img
                      src="/images/logo-lbi.svg"
                      alt="LBI - PT Laukita Bersama Indonesia"
                      className={`${isA3 ? 'h-[78px]' : 'h-[62px]'} w-auto object-contain scale-[1.35]`}
                    />
                  </div>
                </td>

                <td
                  rowSpan={3}
                  className="border border-black bg-white text-center align-middle px-2 py-1"
                >
                  <div
                    className={`font-bold uppercase tracking-wide text-black leading-snug ${
                      isA3 ? 'text-[16pt]' : 'text-[12.5pt]'
                    }`}
                  >
                    MASTER PREVENTIVE SCHEDULE
                  </div>
                  <div
                    className={`font-bold uppercase text-black leading-tight mt-0.5 ${
                      isA3 ? 'text-[15pt]' : 'text-[11.5pt]'
                    }`}
                  >
                    {kop.buildingTitle}
                  </div>
                </td>

                <td
                  colSpan={2}
                  className={`border border-black bg-white px-1.5 py-0.5 text-left font-sans ${
                    isA3 ? 'text-[7.5pt]' : 'text-[6pt]'
                  }`}
                >
                  No Dokumen : <strong className="font-semibold">{kop.docNo}</strong>
                </td>
                <td
                  colSpan={2}
                  className={`border border-black bg-white px-1.5 py-0.5 text-left font-sans ${
                    isA3 ? 'text-[7.5pt]' : 'text-[6pt]'
                  }`}
                >
                  Rev. No: {kop.revNo}
                </td>
                <td
                  className={`border border-black bg-white px-1.5 py-0.5 text-left font-sans ${
                    isA3 ? 'text-[7.5pt]' : 'text-[6pt]'
                  }`}
                >
                  Rev. Date: {kop.revDate}
                </td>
              </tr>

              {/* Baris 2: Header 5 Kotak Otorisasi TTD */}
              <tr>
                {OFFICIAL_SIGNERS.map((role) => (
                  <td
                    key={role}
                    className={`border border-black bg-white text-center font-bold px-0.5 py-0.5 ${
                      isA3 ? 'text-[7.5pt]' : 'text-[6pt]'
                    }`}
                  >
                    {role}
                  </td>
                ))}
              </tr>

              {/* Baris 3: Ruang Tanda Tangan */}
              <tr>
                {OFFICIAL_SIGNERS.map((role) => (
                  <td
                    key={`${role}-space`}
                    className={`border border-black bg-white ${isA3 ? 'h-[40px]' : 'h-[30px]'}`}
                  />
                ))}
              </tr>

              {/* Baris 4: AREA : [...] | Baris Nama/Tanggal Bawah 5 TTD */}
              <tr>
                <td
                  className={`border border-black bg-white text-center font-bold py-0.5 px-2 uppercase ${
                    isA3 ? 'text-[9pt]' : 'text-[7.5pt]'
                  }`}
                >
                  AREA &nbsp;:&nbsp; {kop.areaTitle}
                </td>
                {OFFICIAL_SIGNERS.map((role) => (
                  <td
                    key={`${role}-foot`}
                    className={`border border-black bg-white ${isA3 ? 'h-[14px]' : 'h-[11px]'}`}
                  />
                ))}
              </tr>
            </tbody>
          </table>

          {/* =============================================================== */}
          {/* GRID TABEL JADWAL BULANAN (TANPA KOLOM SHIFT: Area | No | MESIN | Tgl) */}
          {/* =============================================================== */}
          <table className="pm-official-table border border-black">
            <colgroup>
              <col style={{ width: areaColWidth }} />
              <col style={{ width: noColWidth }} />
              <col style={{ width: mesinColWidth }} />
              {matrix.days.map((d) => (
                <col key={d.day} />
              ))}
            </colgroup>

            <thead>
              {/* Row 1 Header: Area, No, MESIN (rowSpan 2) + Tanggal 01-Sep-26 vertikal */}
              <tr>
                <th
                  rowSpan={2}
                  className={`border border-black bg-[#EAEAEA] text-black text-center font-bold align-middle px-1 ${
                    isA3 ? 'text-[9pt]' : 'text-[7.5pt]'
                  }`}
                >
                  Area
                </th>
                <th
                  rowSpan={2}
                  className={`border border-black bg-[#EAEAEA] text-black text-center font-bold align-middle px-0.5 ${
                    isA3 ? 'text-[8.5pt]' : 'text-[7pt]'
                  }`}
                >
                  No
                </th>
                <th
                  rowSpan={2}
                  className={`border border-black bg-[#EAEAEA] text-black text-center font-bold align-middle px-1.5 ${
                    isA3 ? 'text-[9pt]' : 'text-[7.5pt]'
                  }`}
                >
                  MESIN
                </th>
                {matrix.days.map((d) => (
                  <th
                    key={d.day}
                    className={`border border-black text-center align-middle p-0.5 ${
                      isA3 ? 'h-[56px] text-[7pt]' : 'h-[44px] text-[5.8pt]'
                    } font-bold ${
                      d.isWeekend
                        ? 'bg-[#A80000] text-white'
                        : d.isRefDate
                          ? 'bg-[#DBEAFE] text-black'
                          : 'bg-[#EAEAEA] text-black'
                    }`}
                  >
                    <span className="pm-official-date-vert">
                      {formatOfficialDateLabel(matrix.year, matrix.month, d.day)}
                    </span>
                  </th>
                ))}
              </tr>

              {/* Row 2 Header: Nama Hari Mon..Sun (Sat & Sun merah gelap teks putih) */}
              <tr>
                {matrix.days.map((d) => (
                  <th
                    key={`${d.day}-wd`}
                    className={`border border-black text-center align-middle py-0.5 px-0 font-bold ${
                      isA3 ? 'text-[7pt]' : 'text-[5.5pt]'
                    } ${
                      d.isWeekend
                        ? 'bg-[#A80000] text-white'
                        : d.isRefDate
                          ? 'bg-[#DBEAFE] text-black'
                          : 'bg-[#EAEAEA] text-black'
                    }`}
                  >
                    {formatOfficialWeekday(d.weekday)}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {groupedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={3 + matrix.daysInMonth}
                    className="border border-black p-4 text-center text-slate-600"
                  >
                    Tidak ada data mesin pada kategori ini.
                  </td>
                </tr>
              ) : (
                groupedRows.map((item, idx) => {
                  const isEven = idx % 2 === 1;
                  const rowBg = isEven ? 'bg-[#E8F1FA]' : 'bg-white';
                  const allDone = !isPlanOnly && item.row.allTargetsDone;

                  return (
                    <tr key={item.row.asset.id}>
                      {item.isAreaFirst && (
                        <td
                          rowSpan={item.areaRowSpan}
                          className={`border border-black bg-white text-black text-center align-middle font-bold px-1 break-words ${
                            isA3 ? 'text-[8.5pt]' : 'text-[7pt]'
                          }`}
                        >
                          {item.areaLabel}
                        </td>
                      )}

                      <td
                        className={`border border-black ${rowBg} text-black text-center align-middle py-0.5 px-0.5 tabular-nums`}
                      >
                        {item.rowNumber}
                      </td>

                      <td
                        className={`border border-black text-left align-middle py-0.5 px-1.5 truncate ${
                          allDone
                            ? 'bg-[#D1FAE5] text-[#065F46] font-bold'
                            : `${rowBg} text-black`
                        }`}
                      >
                        {item.row.asset.asset_name}
                      </td>

                      {matrix.days.map((d) => {
                        const code = item.row.cells[d.day]?.code || '';
                        let cellCls = `border border-black text-center align-middle py-0.5 px-0 font-bold `;
                        if (code === 'PD' || code === 'D') {
                          cellCls += 'bg-[#A8D08D] text-black';
                        } else if (code === 'P') {
                          cellCls += `${rowBg} text-[#DC2626]`;
                        } else if (code === '!') {
                          cellCls += 'bg-[#FEE2E2] text-[#DC2626]';
                        } else {
                          cellCls += `${rowBg} text-black`;
                        }
                        return (
                          <td key={d.day} className={cellCls}>
                            {code}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>

            <tfoot>
              {/* Baris Total Rencana */}
              <tr className="bg-[#EAEAEA] font-bold text-black">
                <td colSpan={3} className="border border-black py-0.5 px-1.5 text-left">
                  {isPlanOnly ? 'Total Rencana (P)' : 'Total Rencana (P + PD + !)'}
                </td>
                {matrix.dailyTotalPlan.map((val, i) => (
                  <td
                    key={i}
                    className="border border-black py-0.5 px-0 text-center tabular-nums"
                  >
                    {val > 0 ? val : ''}
                  </td>
                ))}
              </tr>

              {/* Baris Total Dikerjakan (Hanya pada mode Lengkap) */}
              {!isPlanOnly && (
                <tr className="bg-[#E2EFDA] font-bold text-[#065F46]">
                  <td colSpan={3} className="border border-black py-0.5 px-1.5 text-left">
                    Total Dikerjakan (D + PD)
                  </td>
                  {matrix.dailyTotalDone.map((val, i) => (
                    <td
                      key={i}
                      className="border border-black py-0.5 px-0 text-center tabular-nums"
                    >
                      {val > 0 ? val : ''}
                    </td>
                  ))}
                </tr>
              )}
            </tfoot>
          </table>

          {/* Legenda Ringkas Bawah */}
          <div
            className={`mt-1.5 flex flex-wrap items-center justify-between gap-2 font-sans text-slate-800 ${
              isA3 ? 'text-[7.5pt]' : 'text-[6pt]'
            }`}
          >
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span className="px-1.5 py-0.5 font-bold bg-white text-[#DC2626] border border-black">
                  P
                </span>
                Rencana / Plan
              </span>
              {!isPlanOnly && (
                <>
                  <span className="inline-flex items-center gap-1">
                    <span className="px-1.5 py-0.5 font-bold bg-[#A8D08D] text-black border border-black">
                      D
                    </span>
                    Dikerjakan di luar tgl rencana
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="px-1.5 py-0.5 font-bold bg-[#A8D08D] text-black border border-black">
                      PD
                    </span>
                    Rencana &amp; dikerjakan di hari sama
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="px-1.5 py-0.5 font-bold bg-[#FEE2E2] text-[#DC2626] border border-black">
                      !
                    </span>
                    Overdue (lewat tgl acuan)
                  </span>
                </>
              )}
            </div>
            <div className="text-slate-600">
              Periode: {matrix.monthLabel} · MTCCore LBI — PT Laukita Bersama Indonesia
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
