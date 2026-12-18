import type { StockConditionStatus, StockRekapRow } from '../hooks/useGudangkuQueries';
import {
  GLOBAL_PRINT_EXPORT_STANDARD,
  applyGlobalJsPdfPageFooter,
  buildGlobalExcelPageSetup,
  formatCompactDateSlash,
  formatFullDateId,
  formatWibDateTimeFull,
  loadLbiLogoPngBase64,
  loadLbiLogoPngDataUrl,
  sanitizeSpreadsheetText,
  triggerFileDownload,
} from '../lib/globalPrintExport';

export type RekapPeriodMode = 'weekly' | 'monthly' | 'custom';
export type RekapOutputFormat = 'pdf_print' | 'excel';
export type RekapConditionFilter = 'all' | StockConditionStatus;

export interface StockRekapExportOptions {
  rows: StockRekapRow[];
  startDate: string;
  endDate: string;
  selectedCategories: string[]; // [] = Semua Kategori
  conditionFilter: RekapConditionFilter;
  dibuatOleh: string;
  docNo: string;
  revNo: string;
  revDate: string;
  judulDokumen?: string;
  fetchedAtMs?: number;
}

export const STOCK_CONDITION_OPTIONS: Array<{
  value: RekapConditionFilter;
  label: string;
  shortLabel: string;
}> = [
  { value: 'all', label: 'Semua Kondisi', shortLabel: 'Semua' },
  { value: 'Aman', label: 'Aman', shortLabel: 'Aman' },
  { value: 'Menipis', label: 'Menipis (<= Minimal)', shortLabel: 'Menipis' },
  { value: 'Habis', label: 'Habis (0)', shortLabel: 'Habis' },
  { value: 'Belum dihitung', label: 'Belum Dihitung', shortLabel: 'Belum dihitung' },
];

export function formatRekapNumber(val: number | null | undefined): string {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return '0';
  return new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatSignerDisplay(name: string): string {
  const clean = (name || '').trim();
  if (!clean) return '(..............................)';
  if (clean.startsWith('(') && clean.endsWith(')')) return clean;
  return `(${clean})`;
}

export function buildStockRekapFileName(
  startDate: string,
  endDate: string,
  ext: 'xlsx' | 'pdf'
): string {
  const s = (startDate || '').replace(/[^0-9-]/g, '') || 'awal';
  const e = (endDate || '').replace(/[^0-9-]/g, '') || 'akhir';
  return `rekapitulasi-stok-lbi-${s}_${e}.${ext}`;
}

export function buildStockRekapCategorySummary(selectedCategories: string[]): string {
  if (!selectedCategories || selectedCategories.length === 0) {
    return 'Semua Kategori';
  }
  if (selectedCategories.length <= 3) {
    return selectedCategories.join(', ');
  }
  return `${selectedCategories.slice(0, 3).join(', ')} (+${selectedCategories.length - 3} lainnya)`;
}

export function filterStockRekapRows(
  rows: StockRekapRow[],
  options: {
    selectedCategories: string[];
    conditionFilter: RekapConditionFilter;
    search?: string;
  }
): StockRekapRow[] {
  const catSet = new Set(options.selectedCategories.map((c) => c.trim().toLowerCase()));
  const hasCatFilter = catSet.size > 0;
  const q = (options.search || '').trim().toLowerCase();

  return rows.filter((r) => {
    if (hasCatFilter && !catSet.has((r.category || '').trim().toLowerCase())) {
      return false;
    }
    if (options.conditionFilter !== 'all' && r.status_stok !== options.conditionFilter) {
      return false;
    }
    if (!q) return true;
    return (
      r.part_code.toLowerCase().includes(q) ||
      r.id_item.toLowerCase().includes(q) ||
      r.kode_sku_accurate.toLowerCase().includes(q) ||
      r.part_name.toLowerCase().includes(q) ||
      r.category.toLowerCase().includes(q) ||
      r.rack_location.toLowerCase().includes(q)
    );
  });
}

export function computeStockRekapTotals(rows: StockRekapRow[]): {
  awal: number;
  masuk: number;
  keluar: number;
  akhir: number;
} {
  let awal = 0;
  let masuk = 0;
  let keluar = 0;
  let akhir = 0;
  for (const r of rows) {
    awal += Number(r.stok_awal || 0);
    masuk += Number(r.stok_masuk || 0);
    keluar += Number(r.stok_keluar || 0);
    akhir += Number(r.stok_akhir || 0);
  }
  const round2 = (n: number) => Math.round(n * 100) / 100;
  return {
    awal: round2(awal),
    masuk: round2(masuk),
    keluar: round2(keluar),
    akhir: round2(akhir),
  };
}

export function getStatusCellPalette(status: StockConditionStatus): {
  bgHex: string;
  fgHex: string;
  bgRgb: [number, number, number];
  fgRgb: [number, number, number];
  excelBgArgb: string;
  excelFgArgb: string;
} {
  switch (status) {
    case 'Aman':
      return {
        bgHex: '#DCFCE7',
        fgHex: '#166534',
        bgRgb: [220, 252, 231],
        fgRgb: [22, 101, 52],
        excelBgArgb: 'FFDCFCE7',
        excelFgArgb: 'FF166534',
      };
    case 'Menipis':
      return {
        bgHex: '#FEF3C7',
        fgHex: '#92400E',
        bgRgb: [254, 243, 199],
        fgRgb: [146, 64, 14],
        excelBgArgb: 'FFFEF3C7',
        excelFgArgb: 'FF92400E',
      };
    case 'Habis':
      return {
        bgHex: '#FEE2E2',
        fgHex: '#991B1B',
        bgRgb: [254, 226, 226],
        fgRgb: [153, 27, 27],
        excelBgArgb: 'FFFEE2E2',
        excelFgArgb: 'FF991B1B',
      };
    default:
      return {
        bgHex: '#F1F5F9',
        fgHex: '#475569',
        bgRgb: [241, 245, 249],
        fgRgb: [71, 85, 105],
        excelBgArgb: 'FFF1F5F9',
        excelFgArgb: 'FF475569',
      };
  }
}

export function buildStockRekapMetaTexts(opts: StockRekapExportOptions): {
  title: string;
  periodInfoLine: string;
  fetchedAtLabel: string;
  footnote1: string;
  footnote2: string;
} {
  const title = (opts.judulDokumen || '').trim() || 'Rekapitulasi Persediaan Sparepart Maintenance';
  const periodStr = `${formatFullDateId(opts.startDate)} - ${formatFullDateId(opts.endDate)}`;
  const catStr = buildStockRekapCategorySummary(opts.selectedCategories);
  const fetchedAtLabel = formatWibDateTimeFull(opts.fetchedAtMs ?? Date.now());
  const condMeta = STOCK_CONDITION_OPTIONS.find((c) => c.value === opts.conditionFilter);
  const condSuffix =
    opts.conditionFilter !== 'all' && condMeta ? ` | Kondisi: ${condMeta.label}` : '';

  const periodInfoLine = `Periode: ${periodStr} | Kategori: ${catStr}${condSuffix} | Data diambil: ${fetchedAtLabel}`;
  const footnote1 =
    'Awal = saldo sebelum periode, termasuk saldo awal hasil hitung yang dicatat di dalam periode. Masuk = penerimaan RO, retur, dan penyesuaian plus. Keluar = pemakaian dan penyesuaian minus.';
  const footnote2 = `Status dihitung dari stok akhir periode terhadap stok minimal. Data diambil dan dicetak pada ${fetchedAtLabel}.`;

  return { title, periodInfoLine, fetchedAtLabel, footnote1, footnote2 };
}

// ============================================================================
// 1. EKSPOR EXCEL (.xlsx) — 12 Kolom A..L Persis Dokumen Referensi
// ============================================================================
export async function exportStockRekapExcel(opts: StockRekapExportOptions): Promise<string> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'MTCCore LBI';
  wb.created = new Date();

  const { title, periodInfoLine, footnote1, footnote2 } = buildStockRekapMetaTexts(opts);
  const { pageSetup, headerFooter } = buildGlobalExcelPageSetup({
    paperSize: 'A4',
    orientation: 'landscape',
    printTitlesRow: '5:6',
    footerLeftText: 'PT Laukita Bersama Indonesia · Rekapitulasi Persediaan Sparepart Maintenance',
  });

  const ws = wb.addWorksheet('Rekapitulasi', {
    views: [{ state: 'frozen', ySplit: 6 }],
    pageSetup,
    headerFooter,
  });

  // Lebar 12 kolom (A..L) proporsional untuk A4 Landscape Fit to Width = 1
  const colWidths = [5.5, 15.5, 40, 9.5, 11, 11, 11, 11, 11, 16, 13.5, 14];
  colWidths.forEach((w, idx) => {
    ws.getColumn(idx + 1).width = w;
  });

  const thinBorder = {
    top: { style: 'thin' as const, color: { argb: 'FF334155' } },
    left: { style: 'thin' as const, color: { argb: 'FF334155' } },
    bottom: { style: 'thin' as const, color: { argb: 'FF334155' } },
    right: { style: 'thin' as const, color: { argb: 'FF334155' } },
  };

  // --- A. HEADER DOKUMEN (BARIS 1..3, FULL BORDER) ---
  ws.getRow(1).height = 20;
  ws.getRow(2).height = 20;
  ws.getRow(3).height = 20;

  for (let r = 1; r <= 3; r += 1) {
    for (let c = 1; c <= 12; c += 1) {
      const cell = ws.getCell(r, c);
      cell.border = thinBorder;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
    }
  }

  // Kiri A1:B3 -> Logo resmi PT LBI
  ws.mergeCells(1, 1, 3, 2);
  const logoCell = ws.getCell(1, 1);
  logoCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };

  const logoBase64 = await loadLbiLogoPngBase64();
  if (logoBase64) {
    const imgId = wb.addImage({ base64: logoBase64, extension: 'png' });
    ws.addImage(imgId, {
      tl: { col: 0.25, row: 0.14 },
      ext: { width: 112, height: 64 },
      editAs: 'oneCell',
    });
  } else {
    logoCell.value = 'PT Laukita Bersama Indonesia';
    logoCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFD41944' } };
  }

  // Tengah C1:J3 -> Judul dokumen tebal rata tengah
  ws.mergeCells(1, 3, 3, 10);
  const titleCell = ws.getCell(1, 3);
  titleCell.value = sanitizeSpreadsheetText(title);
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FF000000' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };

  // Kanan K1:L3 -> Doc No., Rev No., Rev.
  const metaRows: Array<{ row: number; label: string; value: string }> = [
    { row: 1, label: 'Doc No. :', value: opts.docNo },
    { row: 2, label: 'Rev No. :', value: opts.revNo },
    { row: 3, label: 'Rev. :', value: opts.revDate },
  ];
  for (const m of metaRows) {
    const lblCell = ws.getCell(m.row, 11);
    lblCell.value = m.label;
    lblCell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
    lblCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    const valCell = ws.getCell(m.row, 12);
    valCell.value = sanitizeSpreadsheetText(m.value);
    valCell.font = { name: 'Calibri', size: 9.5, color: { argb: 'FF0F172A' } };
    valCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  }

  // --- B. BARIS INFO PERIODE & PENGAMBILAN DATA (BARIS 4: A4:L4) ---
  ws.getRow(4).height = 20;
  ws.mergeCells(4, 1, 4, 12);
  for (let c = 1; c <= 12; c += 1) {
    ws.getCell(4, c).border = thinBorder;
    ws.getCell(4, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
  }
  const infoCell = ws.getCell(4, 1);
  infoCell.value = sanitizeSpreadsheetText(periodInfoLine);
  infoCell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF1E293B' } };
  infoCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };

  // --- C. HEADER TABEL 2 BARIS (BARIS 5 & 6) ---
  ws.getRow(5).height = 20;
  ws.getRow(6).height = 20;

  // Merge vertikal kolom rowspan=2 (No, Kode, Nama, Satuan, Tgl Update, Verifikasi)
  [1, 2, 3, 4, 11, 12].forEach((colIdx) => {
    ws.mergeCells(5, colIdx, 6, colIdx);
  });
  // Merge horizontal colspan=3 (Data Kartu Stok, Rekap Stok)
  ws.mergeCells(5, 5, 5, 7);
  ws.mergeCells(5, 8, 5, 10);

  const hdrRow1Labels: Array<{ col: number; text: string }> = [
    { col: 1, text: 'No.' },
    { col: 2, text: 'Kode Sparepart' },
    { col: 3, text: 'Nama Sparepart' },
    { col: 4, text: 'Satuan' },
    { col: 5, text: 'Data Kartu Stok' },
    { col: 8, text: 'Rekap Stok' },
    { col: 11, text: 'Tgl Update' },
    { col: 12, text: 'Verifikasi' },
  ];
  for (const h of hdrRow1Labels) {
    ws.getCell(5, h.col).value = h.text;
  }

  const hdrRow2Labels: Array<{ col: number; text: string }> = [
    { col: 5, text: 'Awal' },
    { col: 6, text: 'Masuk' },
    { col: 7, text: 'Keluar' },
    { col: 8, text: 'Akhir' },
    { col: 9, text: 'Minimal' },
    { col: 10, text: 'Status' },
  ];
  for (const h of hdrRow2Labels) {
    ws.getCell(6, h.col).value = h.text;
  }

  for (let r = 5; r <= 6; r += 1) {
    for (let c = 1; c <= 12; c += 1) {
      const cell = ws.getCell(r, c);
      cell.border = thinBorder;
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF000000' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      const isAkhirSub = r === 6 && c === 8;
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: isAkhirSub ? 'FFA9D08E' : 'FFD9D9D9' },
      };
    }
  }

  // --- D. ISI TABEL ---
  const dataStartRow = 7;
  const rows = opts.rows;

  rows.forEach((item, idx) => {
    const r = dataStartRow + idx;
    ws.getRow(r).height = 18;

    const palette = getStatusCellPalette(item.status_stok);
    const minVal = Number(item.min_stock || 0);

    const vals: Array<string | number> = [
      idx + 1,
      sanitizeSpreadsheetText(item.part_code),
      sanitizeSpreadsheetText(item.part_name),
      sanitizeSpreadsheetText(item.unit || 'pcs'),
      Number(item.stok_awal || 0),
      Number(item.stok_masuk || 0),
      Number(item.stok_keluar || 0),
      Number(item.stok_akhir || 0),
      minVal > 0 ? minVal : '',
      item.status_stok,
      formatCompactDateSlash(item.tgl_update),
      item.verifikasi || 'Belum',
    ];

    vals.forEach((val, cIdx) => {
      const col = cIdx + 1;
      const cell = ws.getCell(r, col);
      cell.value = val;
      cell.border = thinBorder;
      cell.font = {
        name: 'Calibri',
        size: 9.5,
        bold: col === 10 && (item.status_stok === 'Menipis' || item.status_stok === 'Habis'),
        color: { argb: col === 10 ? palette.excelFgArgb : 'FF0F172A' },
      };

      if (col === 2 || col === 3) {
        cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: col === 3 };
      } else if (col >= 5 && col <= 9) {
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
        if (typeof val === 'number') {
          cell.numFmt = '#,##0.##';
        }
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      }

      if (col === 10) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: palette.excelBgArgb },
        };
      }
    });
  });

  // --- E. BARIS TOTAL ---
  const totalRowIdx = dataStartRow + Math.max(rows.length, 0);
  const lastDataRowIdx = dataStartRow + rows.length - 1;
  const totals = computeStockRekapTotals(rows);
  ws.getRow(totalRowIdx).height = 20;

  for (let c = 1; c <= 12; c += 1) {
    const cell = ws.getCell(totalRowIdx, c);
    cell.border = thinBorder;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9D9D9' } };
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF000000' } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: c === 3 ? 'left' : c >= 5 && c <= 8 ? 'right' : 'center',
    };
  }
  ws.getCell(totalRowIdx, 3).value = 'Total';

  const sumCols: Array<{ col: number; letter: string; result: number }> = [
    { col: 5, letter: 'E', result: totals.awal },
    { col: 6, letter: 'F', result: totals.masuk },
    { col: 7, letter: 'G', result: totals.keluar },
    { col: 8, letter: 'H', result: totals.akhir },
  ];
  for (const sc of sumCols) {
    const cell = ws.getCell(totalRowIdx, sc.col);
    cell.value =
      rows.length > 0
        ? { formula: `SUM(${sc.letter}${dataStartRow}:${sc.letter}${lastDataRowIdx})`, result: sc.result }
        : 0;
    cell.numFmt = '#,##0.##';
  }

  // --- F. CATATAN KAKI (2 BARIS) ---
  const fnRow1 = totalRowIdx + 2;
  const fnRow2 = totalRowIdx + 3;
  ws.getRow(totalRowIdx + 1).height = 8;
  ws.getRow(fnRow1).height = 17;
  ws.getRow(fnRow2).height = 17;

  ws.mergeCells(fnRow1, 1, fnRow1, 12);
  const f1Cell = ws.getCell(fnRow1, 1);
  f1Cell.value = footnote1;
  f1Cell.font = { name: 'Calibri', size: 8.5, italic: true, color: { argb: 'FF334155' } };
  f1Cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };

  ws.mergeCells(fnRow2, 1, fnRow2, 12);
  const f2Cell = ws.getCell(fnRow2, 1);
  f2Cell.value = footnote2;
  f2Cell.font = { name: 'Calibri', size: 8.5, italic: true, color: { argb: 'FF334155' } };
  f2Cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };

  // --- G. AREA TANDA TANGAN (3 KOLOM SEJAJAR: A-D, E-H, I-L) ---
  const sigLabelRow = fnRow2 + 2;
  const sigNameRow = sigLabelRow + 4;
  ws.getRow(fnRow2 + 1).height = 10;
  ws.getRow(sigLabelRow).height = 18;
  ws.getRow(sigNameRow).height = 18;

  const sigBlocks = [
    { startCol: 1, endCol: 4, label: 'Dibuat oleh,', signer: formatSignerDisplay(opts.dibuatOleh) },
    { startCol: 5, endCol: 8, label: 'Diperiksa oleh,', signer: '(..............................)' },
    { startCol: 9, endCol: 12, label: 'Diketahui oleh,', signer: '(..............................)' },
  ];

  for (const sb of sigBlocks) {
    ws.mergeCells(sigLabelRow, sb.startCol, sigLabelRow, sb.endCol);
    const lCell = ws.getCell(sigLabelRow, sb.startCol);
    lCell.value = sb.label;
    lCell.font = { name: 'Calibri', size: 9.5, color: { argb: 'FF0F172A' } };
    lCell.alignment = { vertical: 'middle', horizontal: 'center' };

    ws.mergeCells(sigNameRow, sb.startCol, sigNameRow, sb.endCol);
    const nCell = ws.getCell(sigNameRow, sb.startCol);
    nCell.value = sanitizeSpreadsheetText(sb.signer);
    nCell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
    nCell.alignment = { vertical: 'middle', horizontal: 'center' };
  }

  const fileName = buildStockRekapFileName(opts.startDate, opts.endDate, 'xlsx');
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerFileDownload(blob, fileName);
  return fileName;
}

// ============================================================================
// 2. EKSPOR PDF (.pdf) — A4 Landscape, Margin 1 cm, Fit to Width, Repeat Head, Footer
// ============================================================================
export async function exportStockRekapPdf(opts: StockRekapExportOptions): Promise<string> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);

  const std = GLOBAL_PRINT_EXPORT_STANDARD;
  const margin = std.marginMm; // 10 mm = 1 cm
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 297 mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 210 mm
  const usableWidth = pageWidth - margin * 2; // 277 mm

  const { title, periodInfoLine, footnote1, footnote2 } = buildStockRekapMetaTexts(opts);
  const logoDataUrl = await loadLbiLogoPngDataUrl();

  // --- A. HEADER DOKUMEN (3 BARIS FULL BORDER, PROPORSIONAL 12 KOLOM) ---
  // Lebar kolom 1..12 = 277 mm
  // Col 1-2 = 35mm, Col 3-10 = 197mm, Col 11-12 = 45mm
  const colWidths = [10, 25, 72, 14, 17, 17, 17, 17, 17, 26, 23, 22]; // Sum = 277 mm
  const leftBoxW = colWidths[0] + colWidths[1]; // 35 mm
  const centerBoxW = colWidths.slice(2, 10).reduce((a, b) => a + b, 0); // 197 mm
  const hdrTopY = margin; // 10 mm
  const hdrRowH = 6.5;
  const hdrTotalH = hdrRowH * 3; // 19.5 mm

  doc.setDrawColor(51, 65, 85);
  doc.setLineWidth(0.25);

  // Left box (Logo A1:B3)
  doc.setFillColor(255, 255, 255);
  doc.rect(margin, hdrTopY, leftBoxW, hdrTotalH, 'FD');
  if (logoDataUrl) {
    const logoW = 28;
    const logoH = 16;
    doc.addImage(
      logoDataUrl,
      'PNG',
      margin + (leftBoxW - logoW) / 2,
      hdrTopY + (hdrTotalH - logoH) / 2,
      logoW,
      logoH,
      undefined,
      'FAST'
    );
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(212, 25, 68);
    doc.text('PT LBI', margin + leftBoxW / 2, hdrTopY + hdrTotalH / 2, {
      align: 'center',
      baseline: 'middle',
    });
  }

  // Center box (Judul C1:J3)
  const centerX = margin + leftBoxW;
  doc.setFillColor(255, 255, 255);
  doc.rect(centerX, hdrTopY, centerBoxW, hdrTotalH, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(0, 0, 0);
  doc.text(title, centerX + centerBoxW / 2, hdrTopY + hdrTotalH / 2, {
    align: 'center',
    baseline: 'middle',
  });

  // Right box (K1:L3 -> Doc No, Rev No, Rev)
  const rightX = centerX + centerBoxW;
  const metaLabels = [
    { label: 'Doc No. :', val: opts.docNo },
    { label: 'Rev No. :', val: opts.revNo },
    { label: 'Rev. :', val: opts.revDate },
  ];
  metaLabels.forEach((m, i) => {
    const y = hdrTopY + i * hdrRowH;
    doc.setFillColor(255, 255, 255);
    doc.rect(rightX, y, colWidths[10], hdrRowH, 'FD');
    doc.rect(rightX + colWidths[10], y, colWidths[11], hdrRowH, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 23, 42);
    doc.text(m.label, rightX + 1.5, y + hdrRowH / 2, { baseline: 'middle' });
    doc.setFont('helvetica', 'normal');
    doc.text(doc.splitTextToSize(m.val || '', colWidths[11] - 2.5)[0] || '', rightX + colWidths[10] + 1.5, y + hdrRowH / 2, {
      baseline: 'middle',
    });
  });

  // --- B. BARIS INFO PERIODE & PENGAMBILAN DATA (A4:L4) ---
  const infoY = hdrTopY + hdrTotalH;
  const infoH = 6.5;
  doc.setFillColor(248, 250, 252);
  doc.rect(margin, infoY, usableWidth, infoH, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(30, 41, 59);
  doc.text(
    doc.splitTextToSize(periodInfoLine, usableWidth - 4)[0] || periodInfoLine,
    margin + 2,
    infoY + infoH / 2,
    { baseline: 'middle' }
  );

  // --- C & D & E: TABEL 12 KOLOM + REPEAT HEADER 2 BARIS + TOTAL ---
  const totals = computeStockRekapTotals(opts.rows);
  const tableHead = [
    [
      { content: 'No.', rowSpan: 2, styles: { halign: 'center' as const, valign: 'middle' as const } },
      { content: 'Kode Sparepart', rowSpan: 2, styles: { halign: 'center' as const, valign: 'middle' as const } },
      { content: 'Nama Sparepart', rowSpan: 2, styles: { halign: 'center' as const, valign: 'middle' as const } },
      { content: 'Satuan', rowSpan: 2, styles: { halign: 'center' as const, valign: 'middle' as const } },
      { content: 'Data Kartu Stok', colSpan: 3, styles: { halign: 'center' as const, valign: 'middle' as const } },
      { content: 'Rekap Stok', colSpan: 3, styles: { halign: 'center' as const, valign: 'middle' as const } },
      { content: 'Tgl Update', rowSpan: 2, styles: { halign: 'center' as const, valign: 'middle' as const } },
      { content: 'Verifikasi', rowSpan: 2, styles: { halign: 'center' as const, valign: 'middle' as const } },
    ],
    [
      { content: 'Awal', styles: { halign: 'center' as const, valign: 'middle' as const } },
      { content: 'Masuk', styles: { halign: 'center' as const, valign: 'middle' as const } },
      { content: 'Keluar', styles: { halign: 'center' as const, valign: 'middle' as const } },
      {
        content: 'Akhir',
        styles: {
          halign: 'center' as const,
          valign: 'middle' as const,
          fillColor: [169, 208, 142] as [number, number, number],
        },
      },
      { content: 'Minimal', styles: { halign: 'center' as const, valign: 'middle' as const } },
      { content: 'Status', styles: { halign: 'center' as const, valign: 'middle' as const } },
    ],
  ];

  const tableBody: Array<Array<string | number>> = opts.rows.map((r, idx) => [
    idx + 1,
    r.part_code,
    r.part_name,
    r.unit || 'pcs',
    formatRekapNumber(r.stok_awal),
    formatRekapNumber(r.stok_masuk),
    formatRekapNumber(r.stok_keluar),
    formatRekapNumber(r.stok_akhir),
    Number(r.min_stock || 0) > 0 ? formatRekapNumber(r.min_stock) : '',
    r.status_stok,
    formatCompactDateSlash(r.tgl_update),
    r.verifikasi || 'Belum',
  ]);

  const totalRowIdx = tableBody.length;
  tableBody.push([
    '',
    '',
    'Total',
    '',
    formatRekapNumber(totals.awal),
    formatRekapNumber(totals.masuk),
    formatRekapNumber(totals.keluar),
    formatRekapNumber(totals.akhir),
    '',
    '',
    '',
    '',
  ]);

  const columnStyles: Record<number, Record<string, unknown>> = {};
  colWidths.forEach((w, idx) => {
    const halign =
      idx === 1 || idx === 2 ? 'left' : idx >= 4 && idx <= 8 ? 'right' : 'center';
    columnStyles[idx] = { cellWidth: w, halign };
  });

  autoTable(doc, {
    startY: infoY + infoH,
    margin: { top: margin, right: margin, bottom: margin + 2, left: margin },
    tableWidth: usableWidth,
    showHead: 'everyPage',
    rowPageBreak: 'avoid',
    theme: 'grid',
    head: tableHead,
    body: tableBody,
    styles: {
      font: 'helvetica',
      fontSize: 7.2,
      cellPadding: 1.4,
      valign: 'middle',
      textColor: [15, 23, 42],
      lineColor: [51, 65, 85],
      lineWidth: 0.2,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [217, 217, 217],
      textColor: [0, 0, 0],
      fontStyle: 'bold',
      fontSize: 7.5,
      minCellHeight: 5.5,
    },
    columnStyles,
    didParseCell: (hookData) => {
      if (hookData.section !== 'body') return;
      if (hookData.row.index === totalRowIdx) {
        hookData.cell.styles.fillColor = [217, 217, 217];
        hookData.cell.styles.fontStyle = 'bold';
        hookData.cell.styles.textColor = [0, 0, 0];
        if (hookData.column.index === 2) {
          hookData.cell.styles.halign = 'left';
        }
        return;
      }

      const item = opts.rows[hookData.row.index];
      if (!item) return;

      if (hookData.column.index === 9) {
        const pal = getStatusCellPalette(item.status_stok);
        hookData.cell.styles.fillColor = pal.bgRgb;
        hookData.cell.styles.textColor = pal.fgRgb;
        if (item.status_stok === 'Menipis' || item.status_stok === 'Habis') {
          hookData.cell.styles.fontStyle = 'bold';
        }
      }
    },
  });

  // --- F & G: CATATAN KAKI (2 BARIS) & AREA TANDA TANGAN (3 KOLOM) ---
  const finalY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ??
    infoY + infoH + 20;

  let curY = finalY + 4;
  const neededBlockHeight = 36;
  if (curY + neededBlockHeight > pageHeight - margin - 2) {
    doc.addPage();
    curY = margin + 2;
  }

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.2);
  doc.setTextColor(51, 65, 85);
  const f1Lines = doc.splitTextToSize(footnote1, usableWidth) as string[];
  doc.text(f1Lines, margin, curY);
  curY += f1Lines.length * 3.4 + 1;

  const f2Lines = doc.splitTextToSize(footnote2, usableWidth) as string[];
  doc.text(f2Lines, margin, curY);
  curY += f2Lines.length * 3.4 + 5;

  const sigColW = usableWidth / 3;
  const sigItems = [
    { x: margin + sigColW * 0.5, label: 'Dibuat oleh,', name: formatSignerDisplay(opts.dibuatOleh) },
    { x: margin + sigColW * 1.5, label: 'Diperiksa oleh,', name: '(..............................)' },
    { x: margin + sigColW * 2.5, label: 'Diketahui oleh,', name: '(..............................)' },
  ];

  sigItems.forEach((s) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(s.label, s.x, curY, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.text(s.name, s.x, curY + 15, { align: 'center' });
  });

  // Footer penomoran halaman otomatis ("Halaman 1 dari 3")
  applyGlobalJsPdfPageFooter(doc, {
    leftText: 'PT Laukita Bersama Indonesia · Rekapitulasi Persediaan Sparepart Maintenance',
    marginMm: margin,
  });

  const fileName = buildStockRekapFileName(opts.startDate, opts.endDate, 'pdf');
  const blob = doc.output('blob');
  triggerFileDownload(blob, fileName);
  return fileName;
}
