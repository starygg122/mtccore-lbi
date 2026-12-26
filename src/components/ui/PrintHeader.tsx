import React, { useState } from 'react';
import { getSyncedServerNowMs } from '../../hooks/useServerTime';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { useTabStore } from '../../stores/useTabStore';

export interface PrintHeaderProps {
  /** Judul utama dokumen cetak */
  title: string;
  /** Nomor formulir standar ISO / MTC (misal: FR.PMT.43-00, FR.PMT.13) */
  formNo?: string;
  /** Sub-judul atau keterangan unit/departemen opsional */
  subtitle?: string;
  /** Ringkasan filter / periode aktif saat dokumen dicetak */
  filterInfo?: string;
  /** Override nama pencetak opsional (default: activePic -> currentUser.full_name) */
  printedBy?: string;
  /** Tampilkan juga saat mode pratinjau layar putih (default: false -> `hidden print:flex`) */
  showInPreview?: boolean;
  className?: string;
}

function formatPrintTimestampWib(utcMs: number): string {
  const wib = new Date(utcMs + 7 * 60 * 60 * 1000);
  const dd = String(wib.getUTCDate()).padStart(2, '0');
  const mm = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = wib.getUTCFullYear();
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  const min = String(wib.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min} WIB`;
}

/**
 * Memicu `window.print()` secara langsung tanpa memanipulasi class `.dark` pada `<html>`.
 * Tampilan kertas putih saat cetak ditangani murni oleh aturan `@media print`,
 * sehingga tema UI aplikasi (Dark / Light) di layar user tidak pernah berkedip atau dipaksa putih.
 */
export function triggerAutoLightPrint(): void {
  if (typeof window === 'undefined') return;
  window.print();
}

/**
 * Deprecated no-op: dipertahankan sementara untuk kompatibilitas impor lama.
 * Tema dokumen cetak ditangani sepenuhnya oleh CSS `@media print` tanpa memodifikasi DOM `<html>`.
 */
export function useGlobalPrintLightModeGuard(): void {
  // Intentionally empty — never mutate documentElement.classList('.dark') on screen.
}

export const PrintHeader: React.FC<PrintHeaderProps> = ({
  title,
  formNo,
  subtitle = 'PT Laukita Bersama Indonesia · Departemen Maintenance & Engineering',
  filterInfo,
  printedBy,
  showInPreview = false,
  className = '',
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const activePic = useShiftSessionStore((s) => s.activePic);
  const serverWibNowMs = useShiftSessionStore((s) => s.serverWibNowMs);
  const [logoError, setLogoError] = useState(false);

  const resolvedPrinterName =
    (printedBy && printedBy.trim()) ||
    (activePic?.nama && activePic.nama.trim()) ||
    (currentUser?.full_name && currentUser.full_name.trim()) ||
    currentUser?.username ||
    '-';

  const printTimestamp = formatPrintTimestampWib(serverWibNowMs || getSyncedServerNowMs());

  return (
    <div
      data-print-header="true"
      className={`${
        showInPreview ? 'flex' : 'hidden print:flex'
      } w-full items-start justify-between gap-4 border-b-2 border-slate-800 bg-white text-black pb-2.5 mb-3 box-border ${className}`}
    >
      {/* Kiri Atas: Logo LBI + Judul Dokumen + Nomor Form */}
      <div className="flex items-center gap-3 min-w-0">
        {!logoError ? (
          <img
            src="/images/logo-lbi.svg"
            alt="Logo PT Laukita Bersama Indonesia"
            onError={() => setLogoError(true)}
            className="h-11 w-auto object-contain shrink-0"
          />
        ) : (
          <div className="px-2 py-1 border border-slate-800 font-bold text-xs text-black shrink-0">
            PT LBI
          </div>
        )}

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-sm font-bold text-black leading-tight tracking-tight">
              {title}
            </h1>
            {formNo && (
              <span className="px-1.5 py-0.5 rounded border border-slate-600 bg-slate-100 text-[9.5pt] font-mono font-bold text-black leading-none">
                {formNo}
              </span>
            )}
          </div>
          {subtitle && (
            <p className="text-[8.5pt] text-slate-700 mt-0.5 leading-snug">{subtitle}</p>
          )}
        </div>
      </div>

      {/* Kanan Atas: Metadata Cetak (Tanggal & Jam Cetak, Pencetak [activePic -> login], Filter/Periode) */}
      <div className="text-right text-[8pt] leading-snug text-black shrink-0 font-sans">
        <div className="tabular-nums">
          <span className="text-slate-600">Tgl &amp; Jam Cetak:</span>{' '}
          <strong className="font-semibold text-black">{printTimestamp}</strong>
        </div>
        <div>
          <span className="text-slate-600">Dicetak Oleh:</span>{' '}
          <strong className="font-semibold text-black">{resolvedPrinterName}</strong>
        </div>
        {filterInfo && filterInfo.trim() && (
          <div className="max-w-[78mm] truncate ml-auto">
            <span className="text-slate-600">Filter / Periode:</span>{' '}
            <strong className="font-semibold text-black">{filterInfo}</strong>
          </div>
        )}
      </div>
    </div>
  );
};
