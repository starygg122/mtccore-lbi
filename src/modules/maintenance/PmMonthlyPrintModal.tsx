import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { PmDisplayMode, PmMonthlyMatrixResult } from '../../utils/pmScheduleEngine';
import { formatShortDateId } from '../../utils/pmScheduleEngine';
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
  const printTitle = `Master Schedule PM - ${categoryLabel} - ${matrix.monthLabel}`;

  const getPrintCellStyle = (code: string, isWeekend: boolean, isRefDate: boolean) => {
    let cls = 'border border-slate-400 text-center font-bold align-middle ';
    if (isRefDate) cls += 'border-x-2 border-x-blue-600 ';
    if (code === 'PD') return cls + 'bg-emerald-700 text-white';
    if (code === 'D') return cls + 'bg-emerald-100 text-emerald-900';
    if (code === 'P') return cls + 'bg-sky-100 text-sky-900';
    if (code === '!') return cls + 'bg-rose-100 text-rose-800';
    if (isWeekend) return cls + 'bg-slate-100 text-slate-400';
    return cls + 'bg-white text-slate-400';
  };

  const content = (
    <div
      className="qr-print-portal-root fixed inset-0 z-[120] bg-black/80 backdrop-blur-xs flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={printTitle}
    >
      <style>{`
        @media print {
          @page {
            size: A4 landscape;
            margin: 8mm;
          }
          .pm-print-landscape-table {
            width: 100% !important;
            table-layout: fixed !important;
            border-collapse: collapse !important;
          }
          .pm-print-landscape-table thead {
            display: table-header-group !important;
          }
          .pm-print-landscape-table tfoot {
            display: table-footer-group !important;
          }
          .pm-print-landscape-table tr {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
        }
      `}</style>

      {/* Toolbar Preview (No-Print) */}
      <div className="no-print bg-[#0E1117] border-b border-white/[0.08] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/35 text-[#F3DC99] flex items-center justify-center shrink-0">
            <FlaticonIcon name="print" variant="sr" size="md" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[#F8FAFC] truncate">{printTitle}</h3>
            <p className="text-[11px] text-[#A1A1AA]">
              A4 Landscape · Mode: {isPlanOnly ? 'Rencana (Planning - P saja)' : 'Lengkap (P / D / PD / !)'} · {matrix.rows.length} mesin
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
            Cetak Landscape A4
          </TactileButton>
        </div>
      </div>

      {/* White Paper Landscape A4 Sheet */}
      <div className="qr-print-scroll-body flex-1 overflow-auto p-4 sm:p-6 flex justify-center">
        <div className="print-sheet-white print-sheet-fluid bg-white text-black w-[281mm] min-h-[190mm] p-[6mm] shadow-2xl text-[7pt] leading-tight">
          {/* Kop Judul */}
          <div className="border-b-2 border-slate-900 pb-2 mb-2.5 flex items-end justify-between gap-4">
            <div>
              <p className="text-[7pt] font-bold uppercase tracking-wider text-slate-600">
                PT LAUKITA BERSAMA INDONESIA — PREVENTIVE MAINTENANCE
              </p>
              <h1 className="text-[12pt] font-bold text-slate-950 mt-0.5">{printTitle}</h1>
            </div>
            <div className="text-right text-[7pt] text-slate-700 tabular-nums shrink-0">
              <p>
                Mode Tampilan:{' '}
                <strong className="text-slate-950">
                  {isPlanOnly ? 'Rencana (P saja)' : 'Lengkap (P / D / PD / !)'}
                </strong>
              </p>
              <p>
                Tanggal Acuan: <strong className="text-slate-950">{formatShortDateId(matrix.refDateIso)}</strong> · Total Mesin:{' '}
                <strong className="text-slate-950">{matrix.rows.length}</strong>
              </p>
            </div>
          </div>

          {/* Grid Tabel Jadwal Bulanan */}
          <table className="pm-print-landscape-table w-full border-collapse border border-slate-500 text-[6.5pt]">
            <thead>
              <tr className="bg-slate-100 text-slate-900">
                <th className="border border-slate-500 py-1 px-1 w-[18px] text-center">No</th>
                <th className="border border-slate-500 py-1 px-1.5 w-[135px] text-left">
                  Nama Mesin / Equipment
                </th>
                {matrix.days.map((d) => (
                  <th
                    key={d.day}
                    className={`border border-slate-400 py-0.5 px-0 text-center tabular-nums ${
                      d.isRefDate
                        ? 'bg-blue-100 text-blue-950 border-x-2 border-x-blue-600'
                        : d.isWeekend
                          ? 'bg-slate-200 text-slate-700'
                          : ''
                    }`}
                  >
                    <div className="font-bold">{d.day}</div>
                    <div className="text-[5.5pt] font-normal">{d.initial}</div>
                  </th>
                ))}
                <th className="border border-slate-500 py-1 px-0.5 w-[24px] text-center">Renc</th>
                {!isPlanOnly && (
                  <th className="border border-slate-500 py-1 px-0.5 w-[24px] text-center">Done</th>
                )}
              </tr>
            </thead>
            <tbody>
              {matrix.rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={matrix.daysInMonth + (isPlanOnly ? 3 : 4)}
                    className="border border-slate-400 p-4 text-center text-slate-500"
                  >
                    Tidak ada data mesin pada kategori ini.
                  </td>
                </tr>
              ) : (
                matrix.rows.map((row, idx) => (
                  <tr key={row.asset.id}>
                    <td className="border border-slate-400 py-0.5 px-1 text-center tabular-nums">
                      {idx + 1}
                    </td>
                    <td
                      className={`border border-slate-400 py-0.5 px-1.5 truncate max-w-[135px] font-medium ${
                        !isPlanOnly && row.allTargetsDone ? 'bg-emerald-50 text-emerald-950 font-semibold' : ''
                      }`}
                    >
                      {row.asset.asset_name}
                    </td>
                    {matrix.days.map((d) => {
                      const cell = row.cells[d.day];
                      const code = cell?.code || '';
                      return (
                        <td
                          key={d.day}
                          className={getPrintCellStyle(code, d.isWeekend, d.isRefDate)}
                        >
                          {code}
                        </td>
                      );
                    })}
                    <td className="border border-slate-400 py-0.5 px-0.5 text-center font-bold tabular-nums">
                      {row.monthPlanCount || ''}
                    </td>
                    {!isPlanOnly && (
                      <td className="border border-slate-400 py-0.5 px-0.5 text-center font-bold tabular-nums">
                        {row.monthDoneCount || ''}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100 font-bold text-slate-900">
                <td colSpan={2} className="border border-slate-500 py-1 px-1.5 text-left">
                  Total Rencana
                </td>
                {matrix.dailyTotalPlan.map((val, i) => (
                  <td
                    key={i}
                    className={`border border-slate-400 py-1 px-0 text-center tabular-nums ${
                      matrix.days[i]?.isRefDate ? 'border-x-2 border-x-blue-600 bg-blue-50' : ''
                    }`}
                  >
                    {val || ''}
                  </td>
                ))}
                <td className="border border-slate-500 py-1 px-0.5 text-center tabular-nums">
                  {matrix.grandTotalPlan}
                </td>
                {!isPlanOnly && <td className="border border-slate-500 py-1 px-0.5" />}
              </tr>
              {!isPlanOnly && (
                <tr className="bg-emerald-50 font-bold text-emerald-950">
                  <td colSpan={2} className="border border-slate-500 py-1 px-1.5 text-left">
                    Total Dikerjakan
                  </td>
                  {matrix.dailyTotalDone.map((val, i) => (
                    <td
                      key={i}
                      className={`border border-slate-400 py-1 px-0 text-center tabular-nums ${
                        matrix.days[i]?.isRefDate ? 'border-x-2 border-x-blue-600' : ''
                      }`}
                    >
                      {val || ''}
                    </td>
                  ))}
                  <td className="border border-slate-500 py-1 px-0.5" />
                  <td className="border border-slate-500 py-1 px-0.5 text-center tabular-nums">
                    {matrix.grandTotalDone}
                  </td>
                </tr>
              )}
            </tfoot>
          </table>

          {/* Legenda Bawah */}
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[6.5pt] text-slate-700">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span className="px-1.5 py-0.5 font-bold bg-sky-100 text-sky-900 border border-sky-300">P</span>
                Rencana / Plan
              </span>
              {!isPlanOnly && (
                <>
                  <span className="inline-flex items-center gap-1">
                    <span className="px-1.5 py-0.5 font-bold bg-emerald-100 text-emerald-900 border border-emerald-300">D</span>
                    Dikerjakan di luar tgl rencana
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="px-1.5 py-0.5 font-bold bg-emerald-700 text-white border border-emerald-800">PD</span>
                    Rencana &amp; dikerjakan di hari sama
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="px-1.5 py-0.5 font-bold bg-rose-100 text-rose-800 border border-rose-300">!</span>
                    Overdue (lewat tgl acuan)
                  </span>
                </>
              )}
            </div>
            <div className="text-slate-500">
              Dicetak dari MTCCore LBI — PT Laukita Bersama Indonesia
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
