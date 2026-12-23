import React, { useEffect, useState } from 'react';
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
 * Memicu `window.print()` dengan paksaan sementara Light Mode pada `<html>`
 * dan memulihkan tema asli (Light / Dark) secara presisi setelah dialog print ditutup.
 */
export function triggerAutoLightPrint(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const root = document.documentElement;
  const wasDark = root.classList.contains('dark');
  const prevColorScheme = root.style.colorScheme;

  if (wasDark) {
    root.classList.remove('dark');
  }
  root.style.colorScheme = 'light';

  const restore = () => {
    if (wasDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.style.colorScheme = prevColorScheme || (wasDark ? 'dark' : 'light');
    window.removeEventListener('afterprint', restore);
  };

  window.addEventListener('afterprint', restore);
  window.print();
}

/**
 * Hook global di root aplikasi agar bahkan ketika user menekan `Ctrl + P` langsung dari browser,
 * dokumen otomatis masuk ke Light Mode sebelum render print dan kembali ke tema semula sesudahnya.
 */
export function useGlobalPrintLightModeGuard(): void {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    let wasDarkBeforePrint: boolean | null = null;
    let prevScheme = '';

    const handleBeforePrint = () => {
      const root = document.documentElement;
      if (wasDarkBeforePrint === null) {
        wasDarkBeforePrint = root.classList.contains('dark');
        prevScheme = root.style.colorScheme;
      }
      root.classList.remove('dark');
      root.style.colorScheme = 'light';
    };

    const handleAfterPrint = () => {
      if (wasDarkBeforePrint === null) return;
      const root = document.documentElement;
      if (wasDarkBeforePrint) {
        root.classList.add('dark');
      } else {
        root.classList.remove('dark');
      }
      root.style.colorScheme = prevScheme || (wasDarkBeforePrint ? 'dark' : 'light');
      wasDarkBeforePrint = null;
    };

    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, []);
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
