import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, FileSpreadsheet } from 'lucide-react';
import type { PmDisplayMode } from '../../utils/pmScheduleEngine';
import {
  OFFICIAL_SIGNERS,
  buildAreaGroupedRows,
  deriveOfficialScheduleKop,
  exportMultiAreaPmScheduleExcel,
  formatOfficialDateLabel,
  formatOfficialWeekday,
  type PmExportCategorySection,
  type PrintOrientation,
  type PrintPaperSize,
} from '../../utils/pmScheduleOfficialExport';

interface PmMonthlyPrintModalProps {
  open: boolean;
  onClose: () => void;
  displayMode: PmDisplayMode;
  sections: PmExportCategorySection[];
  combinedLabel: string;
  initialPaperSize?: PrintPaperSize;
  initialOrientation?: PrintOrientation;
  separatePagesByCategory?: boolean;
  autoPrint?: boolean;
}

interface SheetDimensionSpec {
  sheetWidthCss: string;
  sheetMinHeightCss: string;
  marginMm: string;
  areaColWidth: string;
  noColWidth: string;
  mesinColWidth: string;
  baseTextClass: string;
  logoHeightClass: string;
  titleTextClass: string;
  buildingTextClass: string;
  docTextClass: string;
  signerSpaceHeightClass: string;
  signerFootHeightClass: string;
  areaHeaderTextClass: string;
  thMainTextClass: string;
  thDateHeightClass: string;
  thWeekdayTextClass: string;
  areaCellTextClass: string;
  legendTextClass: string;
}

function getSheetDimensionSpec(
  paperSize: PrintPaperSize,
  orientation: PrintOrientation
): SheetDimensionSpec {
  const isA3 = paperSize === 'A3';
  const isPortrait = orientation === 'portrait';

  if (isA3 && !isPortrait) {
    // A3 Landscape (420 x 297 mm)
    return {
      sheetWidthCss: '404mm',
      sheetMinHeightCss: '275mm',
      marginMm: '7mm',
      areaColWidth: '92px',
      noColWidth: '24px',
      mesinColWidth: '175px',
      baseTextClass: 'text-[8pt]',
      logoHeightClass: 'h-[78px]',
      titleTextClass: 'text-[16pt]',
      buildingTextClass: 'text-[15pt]',
      docTextClass: 'text-[7.5pt]',
      signerSpaceHeightClass: 'h-[40px]',
      signerFootHeightClass: 'h-[14px]',
      areaHeaderTextClass: 'text-[9pt]',
      thMainTextClass: 'text-[9pt]',
      thDateHeightClass: 'h-[56px] text-[7pt]',
      thWeekdayTextClass: 'text-[7pt]',
      areaCellTextClass: 'text-[8.5pt]',
      legendTextClass: 'text-[7.5pt]',
    };
  }

  if (isA3 && isPortrait) {
    // A3 Portrait (297 x 420 mm) — lebar setara A4 Landscape
    return {
      sheetWidthCss: '283mm',
      sheetMinHeightCss: '404mm',
      marginMm: '6mm',
      areaColWidth: '64px',
      noColWidth: '18px',
      mesinColWidth: '116px',
      baseTextClass: 'text-[6.5pt]',
      logoHeightClass: 'h-[62px]',
      titleTextClass: 'text-[12.5pt]',
      buildingTextClass: 'text-[11.5pt]',
      docTextClass: 'text-[6pt]',
      signerSpaceHeightClass: 'h-[30px]',
      signerFootHeightClass: 'h-[11px]',
      areaHeaderTextClass: 'text-[7.5pt]',
      thMainTextClass: 'text-[7.5pt]',
      thDateHeightClass: 'h-[44px] text-[5.8pt]',
      thWeekdayTextClass: 'text-[5.5pt]',
      areaCellTextClass: 'text-[7pt]',
      legendTextClass: 'text-[6pt]',
    };
  }

  if (!isA3 && isPortrait) {
    // A4 Portrait (210 x 297 mm) — skala presisi agar 31 kolom tanggal muat rapi tanpa terpotong
    return {
      sheetWidthCss: '198mm',
      sheetMinHeightCss: '285mm',
      marginMm: '5mm',
      areaColWidth: '46px',
      noColWidth: '14px',
      mesinColWidth: '84px',
      baseTextClass: 'text-[5pt]',
      logoHeightClass: 'h-[44px]',
      titleTextClass: 'text-[9.5pt]',
      buildingTextClass: 'text-[9pt]',
      docTextClass: 'text-[4.8pt]',
      signerSpaceHeightClass: 'h-[22px]',
      signerFootHeightClass: 'h-[9px]',
      areaHeaderTextClass: 'text-[6pt]',
      thMainTextClass: 'text-[5.8pt]',
      thDateHeightClass: 'h-[36px] text-[4.6pt]',
      thWeekdayTextClass: 'text-[4.4pt]',
      areaCellTextClass: 'text-[5.2pt]',
      legendTextClass: 'text-[5pt]',
    };
  }

  // Default: A4 Landscape (297 x 210 mm)
  return {
    sheetWidthCss: '285mm',
    sheetMinHeightCss: '194mm',
    marginMm: '5mm',
    areaColWidth: '64px',
    noColWidth: '18px',
    mesinColWidth: '116px',
    baseTextClass: 'text-[6.5pt]',
    logoHeightClass: 'h-[62px]',
    titleTextClass: 'text-[12.5pt]',
    buildingTextClass: 'text-[11.5pt]',
    docTextClass: 'text-[6pt]',
    signerSpaceHeightClass: 'h-[30px]',
    signerFootHeightClass: 'h-[11px]',
    areaHeaderTextClass: 'text-[7.5pt]',
    thMainTextClass: 'text-[7.5pt]',
    thDateHeightClass: 'h-[44px] text-[5.8pt]',
    thWeekdayTextClass: 'text-[5.5pt]',
    areaCellTextClass: 'text-[7pt]',
    legendTextClass: 'text-[6pt]',
  };
}

export const PmMonthlyPrintModal: React.FC<PmMonthlyPrintModalProps> = ({
  open,
  onClose,
  displayMode,
  sections,
  combinedLabel,
  initialPaperSize = 'A4',
  initialOrientation = 'landscape',
  separatePagesByCategory = false,
  autoPrint = false,
}) => {
  const [paperSize, setPaperSize] = useState<PrintPaperSize>(initialPaperSize);
  const [orientation, setOrientation] = useState<PrintOrientation>(initialOrientation);
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const autoPrintedRef = useRef(false);

  // Sinkronkan preferensi kertas & orientasi langsung saat modal dibuka ulang (tanpa cascading setState di useEffect)
  const openSyncKey = `${open ? '1' : '0'}|${initialPaperSize}|${initialOrientation}`;
  const [trackedOpenKey, setTrackedOpenKey] = useState(openSyncKey);
  if (openSyncKey !== trackedOpenKey) {
    setTrackedOpenKey(openSyncKey);
    if (open) {
      setPaperSize(initialPaperSize);
      setOrientation(initialOrientation);
    }
  }

  useEffect(() => {
    if (!open) {
      autoPrintedRef.current = false;
    }
  }, [open]);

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

  // Auto-trigger dialog cetak browser 1 kali secara instan saat diminta oleh tombol "Cetak Sekarang"
  useEffect(() => {
    if (!open || !autoPrint || autoPrintedRef.current || sections.length === 0) return;
    autoPrintedRef.current = true;
    const rafId = window.requestAnimationFrame(() => {
      window.print();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [open, autoPrint, sections.length]);

  const preparedSections = useMemo(
    () =>
      sections.map((sec) => ({
        ...sec,
        kop: deriveOfficialScheduleKop(sec.categoryLabel, sec.matrix.year),
        groupedRows: buildAreaGroupedRows(sec.matrix.rows),
      })),
    [sections]
  );

  if (!open || preparedSections.length === 0) return null;

  const isPlanOnly = displayMode === 'rencana';
  const spec = getSheetDimensionSpec(paperSize, orientation);
  const firstMatrix = preparedSections[0].matrix;
  const orientationLabel = orientation === 'landscape' ? 'Landscape' : 'Portrait';
  const printTitle = `MASTER PREVENTIVE SCHEDULE · ${combinedLabel} (${firstMatrix.monthLabel})`;

  const handleQuickExcel = async () => {
    if (exportingXlsx) return;
    setExportingXlsx(true);
    try {
      await exportMultiAreaPmScheduleExcel({
        sections,
        combinedMatrix: sections[0].matrix,
        combinedLabel,
        displayMode,
        sheetMode: separatePagesByCategory && sections.length > 1 ? 'separate' : 'combined',
        paperSize,
        orientation,
      });
    } finally {
      setExportingXlsx(false);
    }
  };

  const content = (
    <div
      className="qr-print-portal-root fixed inset-0 z-[1050] bg-slate-900/50 dark:bg-black/75 flex flex-col overflow-hidden"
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
            size: ${paperSize} ${orientation};
            margin: ${spec.marginMm};
          }
          html, body {
            background: #ffffff !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .pm-official-sheet-stack {
            display: block !important;
            gap: 0 !important;
            padding: 0 !important;
            margin: 0 !important;
          }
          .pm-official-sheet {
            width: 100% !important;
            min-height: 0 !important;
            padding: 0 !important;
            margin: 0 !important;
            box-shadow: none !important;
          }
          .pm-sheet-break-before {
            break-before: page !important;
            page-break-before: always !important;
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
      <div className="no-print bg-white dark:bg-[#152033] border-b border-slate-200 dark:border-slate-700/60 px-4 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
            <Printer className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
              MASTER PREVENTIVE SCHEDULE · {combinedLabel} ({firstMatrix.monthLabel})
            </h3>
            {separatePagesByCategory && preparedSections.length > 1 && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                {preparedSections.length} halaman terpisah per kategori
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Pilihan Ukuran Kertas A4 / A3 */}
          <div className="inline-flex items-center rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setPaperSize('A4')}
              className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition-colors ${
                paperSize === 'A4'
                  ? 'bg-[#f59e0b] text-[#0B0D12]'
                  : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
              }`}
            >
              A4
            </button>
            <button
              type="button"
              onClick={() => setPaperSize('A3')}
              className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition-colors ${
                paperSize === 'A3'
                  ? 'bg-[#f59e0b] text-[#0B0D12]'
                  : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
              }`}
            >
              A3
            </button>
          </div>

          {/* Pilihan Orientasi Landscape / Portrait */}
          <div className="inline-flex items-center rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setOrientation('landscape')}
              className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition-colors ${
                orientation === 'landscape'
                  ? 'bg-[#f59e0b] text-[#0B0D12]'
                  : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
              }`}
            >
              Landscape
            </button>
            <button
              type="button"
              onClick={() => setOrientation('portrait')}
              className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition-colors ${
                orientation === 'portrait'
                  ? 'bg-[#f59e0b] text-[#0B0D12]'
                  : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
              }`}
            >
              Portrait
            </button>
          </div>

          <button
            type="button"
            onClick={handleQuickExcel}
            disabled={exportingXlsx}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 hover:text-amber-900 dark:hover:text-amber-200 disabled:opacity-50 cursor-pointer transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            {exportingXlsx ? 'Menyiapkan...' : `Excel (${paperSize})`}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            Tutup
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-bold bg-[#f59e0b] hover:bg-[#d97706] dark:hover:bg-[#fbbf24] text-[#0B0D12] shadow-sm hover:brightness-105 active:scale-[0.98] cursor-pointer transition-colors"
          >
            <Printer className="w-3.5 h-3.5" />
            Cetak {paperSize} {orientationLabel}
          </button>
        </div>
      </div>

      {/* White Paper Sheet Stack (Single or Multi-Page per Category) */}
      <div className="qr-print-scroll-body flex-1 overflow-auto p-3 sm:p-5">
        <div className="pm-official-sheet-stack flex flex-col items-center gap-6">
          {preparedSections.map((sec, secIndex) => {
            const { kop, matrix, groupedRows } = sec;
            const applyBreakBefore = separatePagesByCategory && secIndex > 0;

            return (
              <div
                key={`${sec.categoryId}-${secIndex}`}
                style={{ width: spec.sheetWidthCss, minHeight: spec.sheetMinHeightCss }}
                className={`pm-official-sheet print-sheet-white print-sheet-fluid p-[5mm] shadow-2xl ${spec.baseTextClass} leading-tight ${
                  applyBreakBefore ? 'pm-sheet-break-before' : ''
                }`}
              >
                {/* KOP RESMI (Logo | Judul+Area | Doc Info + 5 TTD) — Tanpa teks Shift */}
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
                    <tr>
                      <td
                        rowSpan={4}
                        className="border border-black bg-white text-center align-middle p-1"
                      >
                        <div className="w-full flex items-center justify-center overflow-hidden">
                          <img
                            src="/images/logo-lbi.svg"
                            alt="LBI - PT Laukita Bersama Indonesia"
                            className={`${spec.logoHeightClass} w-auto object-contain scale-[1.35]`}
                          />
                        </div>
                      </td>

                      <td
                        rowSpan={3}
                        className="border border-black bg-white text-center align-middle px-2 py-1"
                      >
                        <div
                          className={`font-bold uppercase tracking-wide text-black leading-snug ${spec.titleTextClass}`}
                        >
                          MASTER PREVENTIVE SCHEDULE
                        </div>
                        <div
                          className={`font-bold uppercase text-black leading-tight mt-0.5 ${spec.buildingTextClass}`}
                        >
                          {kop.buildingTitle}
                        </div>
                      </td>

                      <td
                        colSpan={2}
                        className={`border border-black bg-white px-1 py-0.5 text-left font-sans ${spec.docTextClass}`}
                      >
                        No Dokumen : <strong className="font-semibold">{kop.docNo}</strong>
                      </td>
                      <td
                        colSpan={2}
                        className={`border border-black bg-white px-1 py-0.5 text-left font-sans ${spec.docTextClass}`}
                      >
                        Rev. No: {kop.revNo}
                      </td>
                      <td
                        className={`border border-black bg-white px-1 py-0.5 text-left font-sans ${spec.docTextClass}`}
                      >
                        Rev. Date: {kop.revDate}
                      </td>
                    </tr>

                    <tr>
                      {OFFICIAL_SIGNERS.map((role) => (
                        <td
                          key={role}
                          className={`border border-black bg-white text-center font-bold px-0.5 py-0.5 ${spec.docTextClass}`}
                        >
                          {role}
                        </td>
                      ))}
                    </tr>

                    <tr>
                      {OFFICIAL_SIGNERS.map((role) => (
                        <td
                          key={`${role}-space`}
                          className={`border border-black bg-white ${spec.signerSpaceHeightClass}`}
                        />
                      ))}
                    </tr>

                    <tr>
                      <td
                        className={`border border-black bg-white text-center font-bold py-0.5 px-2 uppercase ${spec.areaHeaderTextClass}`}
                      >
                        AREA &nbsp;:&nbsp; {kop.areaTitle}
                      </td>
                      {OFFICIAL_SIGNERS.map((role) => (
                        <td
                          key={`${role}-foot`}
                          className={`border border-black bg-white ${spec.signerFootHeightClass}`}
                        />
                      ))}
                    </tr>
                  </tbody>
                </table>

                {/* GRID TABEL JADWAL BULANAN (TANPA KOLOM SHIFT: Area | No | MESIN | Tgl) */}
                <table className="pm-official-table border border-black">
                  <colgroup>
                    <col style={{ width: spec.areaColWidth }} />
                    <col style={{ width: spec.noColWidth }} />
                    <col style={{ width: spec.mesinColWidth }} />
                    {matrix.days.map((d) => (
                      <col key={d.day} />
                    ))}
                  </colgroup>

                  <thead>
                    <tr>
                      <th
                        rowSpan={2}
                        className={`border border-black bg-[#EAEAEA] text-black text-center font-bold align-middle px-0.5 ${spec.thMainTextClass}`}
                      >
                        Area
                      </th>
                      <th
                        rowSpan={2}
                        className={`border border-black bg-[#EAEAEA] text-black text-center font-bold align-middle px-0.5 ${spec.thMainTextClass}`}
                      >
                        No
                      </th>
                      <th
                        rowSpan={2}
                        className={`border border-black bg-[#EAEAEA] text-black text-center font-bold align-middle px-1 ${spec.thMainTextClass}`}
                      >
                        MESIN
                      </th>
                      {matrix.days.map((d) => (
                        <th
                          key={d.day}
                          className={`border border-black text-center align-middle p-0.5 ${spec.thDateHeightClass} font-bold ${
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

                    <tr>
                      {matrix.days.map((d) => (
                        <th
                          key={`${d.day}-wd`}
                          className={`border border-black text-center align-middle py-0.5 px-0 font-bold ${spec.thWeekdayTextClass} ${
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
                                className={`border border-black bg-white text-black text-center align-middle font-bold px-0.5 break-words ${spec.areaCellTextClass}`}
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
                              className={`border border-black text-left align-middle py-0.5 px-1 truncate ${
                                allDone
                                  ? 'bg-[#D1FAE5] text-[#065F46] font-bold'
                                  : `${rowBg} text-black`
                              }`}
                            >
                              {item.row.asset.asset_name}
                            </td>

                            {matrix.days.map((d) => {
                              const code = item.row.cells[d.day]?.code || '';
                              let cellCls =
                                'border border-black text-center align-middle py-0.5 px-0 font-bold ';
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
                  className={`mt-1.5 flex flex-wrap items-center justify-between gap-2 font-sans text-slate-800 ${spec.legendTextClass}`}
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
            );
          })}
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
