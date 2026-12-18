// ============================================================================
// MTCCore LBI — Standar Global Konfigurasi Print / PDF & Excel Export
// Wajib digunakan sebagai patokan seragam di seluruh fitur cetak & ekspor:
// - Kertas default: A4 Landscape
// - Margin: 1 cm untuk semua sisi (atas, bawah, kiri, kanan)
// - Scaling: Fit to Width (fitToWidth = 1, fitToHeight = 0)
// - Repeat table header otomatis di setiap halaman baru
// - Penomoran halaman otomatis di footer ("Halaman X dari Y")
// ============================================================================

export type GlobalPaperSize = 'A4' | 'A3';
export type GlobalOrientation = 'landscape' | 'portrait';

export interface GlobalPrintExportStandard {
  paperSize: GlobalPaperSize;
  orientation: GlobalOrientation;
  marginCm: number;
  marginMm: number;
  marginInches: number;
  fitToPage: boolean;
  fitToWidth: number;
  fitToHeight: number;
  repeatTableHeader: boolean;
  excelFooterPattern: string;
  pageDimensionsMm: {
    width: number;
    height: number;
    usableWidth: number;
    usableHeight: number;
  };
}

const CM_TO_MM = 10;
const CM_TO_INCHES = 1 / 2.54;

export const GLOBAL_PRINT_EXPORT_STANDARD: GlobalPrintExportStandard = {
  paperSize: 'A4',
  orientation: 'landscape',
  marginCm: 1,
  marginMm: 1 * CM_TO_MM,
  marginInches: Number((1 * CM_TO_INCHES).toFixed(4)),
  fitToPage: true,
  fitToWidth: 1,
  fitToHeight: 0,
  repeatTableHeader: true,
  excelFooterPattern: '&R Halaman &P dari &N',
  pageDimensionsMm: {
    width: 297,
    height: 210,
    usableWidth: 297 - 20, // 277 mm
    usableHeight: 210 - 20, // 190 mm
  },
};

export function buildGlobalExcelPageSetup(options?: {
  paperSize?: GlobalPaperSize;
  orientation?: GlobalOrientation;
  printTitlesRow?: string;
  footerLeftText?: string;
}): {
  pageSetup: Partial<import('exceljs').PageSetup>;
  headerFooter: Partial<import('exceljs').HeaderFooter>;
} {
  const std = GLOBAL_PRINT_EXPORT_STANDARD;
  const paperSize = options?.paperSize ?? std.paperSize;
  const orientation = options?.orientation ?? std.orientation;
  const m = std.marginInches;

  return {
    pageSetup: {
      orientation,
      paperSize: (paperSize === 'A3' ? 8 : 9) as import('exceljs').PaperSize, // 9 = A4, 8 = A3
      fitToPage: std.fitToPage,
      fitToWidth: std.fitToWidth,
      fitToHeight: std.fitToHeight,
      horizontalCentered: true,
      margins: {
        left: m,
        right: m,
        top: m,
        bottom: m,
        header: 0.2,
        footer: 0.2,
      },
      ...(options?.printTitlesRow ? { printTitlesRow: options.printTitlesRow } : {}),
    },
    headerFooter: {
      oddFooter: options?.footerLeftText
        ? `&L${options.footerLeftText}&RHalaman &P dari &N`
        : '&RHalaman &P dari &N',
      evenFooter: options?.footerLeftText
        ? `&L${options.footerLeftText}&RHalaman &P dari &N`
        : '&RHalaman &P dari &N',
    },
  };
}

export function applyGlobalJsPdfPageFooter(
  doc: import('jspdf').jsPDF,
  options?: {
    leftText?: string;
    marginMm?: number;
  }
): void {
  const totalPages = doc.getNumberOfPages();
  const marginMm = options?.marginMm ?? GLOBAL_PRINT_EXPORT_STANDARD.marginMm;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const footerY = pageHeight - 5;

  for (let pageNo = 1; pageNo <= totalPages; pageNo += 1) {
    doc.setPage(pageNo);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    if (options?.leftText) {
      doc.text(options.leftText, marginMm, footerY);
    }
    doc.text(`Halaman ${pageNo} dari ${totalPages}`, pageWidth - marginMm, footerY, {
      align: 'right',
    });
  }
}

/**
 * Mengembalikan CSS @page global (A4 Landscape, margin 1 cm semua sisi, penomoran halaman & repeat header).
 */
export function buildGlobalPrintCss(pageName = 'global-a4-landscape'): string {
  return `
    @page ${pageName} {
      size: A4 landscape;
      margin: 1cm;
      @bottom-right {
        content: "Halaman " counter(page) " dari " counter(pages);
        font-family: Arial, Helvetica, sans-serif;
        font-size: 8pt;
        color: #475569;
      }
    }
    @media print {
      @page {
        size: A4 landscape;
        margin: 1cm;
      }
      .global-print-page {
        page: ${pageName};
        width: 100% !important;
        max-width: none !important;
        margin: 0 !important;
        padding: 0 !important;
        box-shadow: none !important;
      }
      .global-print-table {
        width: 100% !important;
        border-collapse: collapse !important;
        table-layout: fixed !important;
      }
      .global-print-table thead {
        display: table-header-group !important;
      }
      .global-print-table tfoot {
        display: table-row-group !important;
      }
      .global-print-table tr {
        break-inside: avoid !important;
        page-break-inside: avoid !important;
      }
      .global-print-avoid-break {
        break-inside: avoid !important;
        page-break-inside: avoid !important;
      }
    }
  `;
}

export const FULL_MONTHS_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

/**
 * Format tanggal ISO ("YYYY-MM-DD") menjadi "1 Desember 2026".
 */
export function formatFullDateId(isoDate?: string | null): string {
  if (!isoDate) return '-';
  const m = String(isoDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(isoDate);
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const monthName = FULL_MONTHS_ID[monthIdx] || m[2];
  return `${day} ${monthName} ${year}`;
}

/**
 * Format timestamp UTC ms menjadi "18 Desember 2026, 12:30 WIB".
 */
export function formatWibDateTimeFull(utcMs: number): string {
  const wib = new Date(utcMs + 7 * 60 * 60 * 1000);
  const day = wib.getUTCDate();
  const monthName = FULL_MONTHS_ID[wib.getUTCMonth()] || '';
  const year = wib.getUTCFullYear();
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  const min = String(wib.getUTCMinutes()).padStart(2, '0');
  return `${day} ${monthName} ${year}, ${hh}:${min} WIB`;
}

/**
 * Format tanggal ISO ("YYYY-MM-DD") untuk sel Tgl Update ringkas ("18/12/2026").
 */
export function formatCompactDateSlash(isoDate?: string | null): string {
  if (!isoDate) return '';
  const m = String(isoDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/**
 * Mengembalikan rentang Senin..Minggu dari tanggal ISO manapun.
 */
export function getMondaySundayRange(anchorIso: string): { startDate: string; endDate: string } {
  const m = String(anchorIso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const now = new Date();
  const base = m
    ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
    : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dayOfWeek = base.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const mon = new Date(base.getTime());
  mon.setUTCDate(base.getUTCDate() + diffToMon);
  const sun = new Date(mon.getTime());
  sun.setUTCDate(mon.getUTCDate() + 6);
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
      d.getUTCDate()
    ).padStart(2, '0')}`;
  return { startDate: fmt(mon), endDate: fmt(sun) };
}

/**
 * Mengembalikan rentang hari pertama s/d hari terakhir dari bulan & tahun tertentu.
 */
export function getMonthRange(year: number, month1To12: number): { startDate: string; endDate: string } {
  const mm = String(month1To12).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
  return {
    startDate: `${year}-${mm}-01`,
    endDate: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

let cachedLbiLogoDataUrl: string | null = null;

/**
 * Render `/images/logo-lbi.svg` ke PNG data URL ter-crop rapi untuk PDF & Excel.
 */
export async function loadLbiLogoPngDataUrl(): Promise<string | null> {
  if (cachedLbiLogoDataUrl) return cachedLbiLogoDataUrl;
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  try {
    const res = await fetch('/images/logo-lbi.svg');
    if (!res.ok) return null;
    const svgText = await res.text();
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = (err) => reject(err);
        el.src = url;
      });

      const canvas = document.createElement('canvas');
      canvas.width = 420;
      canvas.height = 240;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Artwork inside 2688x2688 SVG spans ~ x:460..2320, y:440..2240
      const sx = 460;
      const sy = 440;
      const sw = 1860;
      const sh = 1800;
      const targetH = 216;
      const targetW = Math.round((sw / sh) * targetH);
      const dx = Math.round((canvas.width - targetW) / 2);
      const dy = Math.round((canvas.height - targetH) / 2);
      ctx.drawImage(img, sx, sy, sw, sh, dx, dy, targetW, targetH);

      cachedLbiLogoDataUrl = canvas.toDataURL('image/png');
      return cachedLbiLogoDataUrl;
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

export async function loadLbiLogoPngBase64(): Promise<string | null> {
  const dataUrl = await loadLbiLogoPngDataUrl();
  if (!dataUrl) return null;
  return dataUrl.replace(/^data:image\/png;base64,/, '');
}

/**
 * Mencegah formula injection di Excel/CSV saat menulis sel string.
 */
export function sanitizeSpreadsheetText(raw: string | null | undefined): string {
  const str = String(raw ?? '');
  return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
}

export function triggerFileDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
