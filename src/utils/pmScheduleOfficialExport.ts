import type {
  PmDisplayMode,
  PmMatrixMachineRow,
  PmMonthlyMatrixResult,
} from './pmScheduleEngine';
import { MONTH_NAMES_ID } from './pmScheduleEngine';
import { getPmFrequencyMeta } from '../constants/pmFrequencies';

// ============================================================================
// Official Master Preventive Schedule Export Helper
// - Kop Resmi LBI (Logo + MASTER PREVENTIVE SCHEDULE + AREA + Doc Info + 5 TTD)
// - Tanpa kolom Shift: Area (merged vertical), No, MESIN, 01-Mmm-YY (Mon..Sun)
// - Styled Excel (.xlsx) via dynamic import('exceljs') + A4/A3 fitToWidth = 1
// ============================================================================

export type PrintPaperSize = 'A4' | 'A3';
export type PrintOrientation = 'landscape' | 'portrait';
export type ExcelSheetMode = 'combined' | 'separate';

export interface PmExportCategorySection {
  categoryId: string;
  categoryLabel: string;
  matrix: PmMonthlyMatrixResult;
}

export const ENG_MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** Index 0 = Senin ('Mon') ... 6 = Minggu ('Sun') */
export const ENG_WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export const OFFICIAL_SIGNERS = [
  'MTN.MANAGER',
  'PROD.MANAGER',
  'PPIC.MANAGER',
  'QC.MANAGER',
  'GM',
] as const;

export interface OfficialScheduleKopInfo {
  buildingTitle: string;
  areaTitle: string;
  docNo: string;
  revNo: string;
  revDate: string;
}

export interface GroupedScheduleRow {
  row: PmMatrixMachineRow;
  rowNumber: number;
  areaLabel: string;
  isAreaFirst: boolean;
  areaRowSpan: number;
}

export function formatOfficialDateLabel(year: number, month: number, day: number): string {
  const dd = String(day).padStart(2, '0');
  const mon = ENG_MONTH_SHORT[Math.max(0, Math.min(11, month - 1))] || 'Jan';
  const yy = String(year).slice(-2);
  return `${dd}-${mon}-${yy}`;
}

export function formatOfficialWeekday(weekday1To7: number): string {
  return ENG_WEEKDAY_SHORT[Math.max(0, Math.min(6, weekday1To7 - 1))] || 'Mon';
}

export function deriveOfficialScheduleKop(
  categoryLabel: string,
  year: number
): OfficialScheduleKopInfo {
  const raw = (categoryLabel || '').trim();
  const low = raw.toLowerCase();

  if (low.includes('semua area') || low.includes('semua lokasi')) {
    return {
      buildingTitle: 'LBI 1 & LBI 2',
      areaTitle: 'SEMUA AREA',
      docNo: `001/PMP/MTN/${year}`,
      revNo: '',
      revDate: '',
    };
  }

  const hasLbi1 = low.includes('lbi 1') || low.includes('kompresor');
  const hasLbi2 = low.includes('lbi 2') || low.includes('mandu') || low.includes('seaweed');
  const isMultiLabel = raw.includes(',') || raw.includes('+');

  let buildingTitle = 'LBI 1';
  let areaTitle = 'PRODUCTION';

  if (hasLbi1 && hasLbi2) {
    buildingTitle = 'LBI 1 & LBI 2';
  } else if (hasLbi2) {
    buildingTitle = 'LBI 2';
  } else if (hasLbi1) {
    buildingTitle = 'LBI 1';
  } else if (raw) {
    buildingTitle = raw.toUpperCase();
  }

  if (isMultiLabel) {
    areaTitle = raw.toUpperCase();
  } else if (low.includes('kompresor')) {
    buildingTitle = 'LBI 1';
    areaTitle = 'RUANG KOMPRESOR';
  } else if (low.includes('fac') || low.includes('util') || low.includes('utl')) {
    areaTitle = 'FACILITY & UTILITY';
  } else if (low.includes('mesin')) {
    areaTitle = 'PRODUCTION';
  } else if (raw) {
    areaTitle = raw.toUpperCase();
  }

  return {
    buildingTitle,
    areaTitle,
    docNo: `001/PMP/MTN/${year}`,
    revNo: '',
    revDate: '',
  };
}

export function resolveRowAreaLabel(row: PmMatrixMachineRow): string {
  const roomName = (row.asset.master_rooms?.room_name || '').trim();
  if (roomName) return roomName;
  const areaProses = (row.asset.area_proses || '').trim();
  if (areaProses) return areaProses;
  const areaZone = (row.asset.area_zone || '').trim();
  if (areaZone) return areaZone;
  const areaDisp = (row.areaDisplay || '').trim();
  if (areaDisp && areaDisp !== '—') return areaDisp;
  return row.asset.lokasi || 'Umum';
}

/**
 * Mengelompokkan baris berurutan yang memiliki Area sama untuk merge vertical (`rowSpan` / Excel merge).
 * Tetap mempertahankan urutan asli baris mesin (`sort_order`).
 */
export function buildAreaGroupedRows(rows: PmMatrixMachineRow[]): GroupedScheduleRow[] {
  const labels = rows.map((r) => resolveRowAreaLabel(r));
  const result: GroupedScheduleRow[] = [];

  let i = 0;
  while (i < rows.length) {
    const curLabel = labels[i];
    let span = 1;
    while (i + span < rows.length && labels[i + span].toLowerCase() === curLabel.toLowerCase()) {
      span += 1;
    }
    for (let k = 0; k < span; k++) {
      result.push({
        row: rows[i + k],
        rowNumber: i + k + 1,
        areaLabel: curLabel,
        isAreaFirst: k === 0,
        areaRowSpan: k === 0 ? span : 0,
      });
    }
    i += span;
  }

  return result;
}

/**
 * Render `/images/logo-lbi.svg` ke PNG base64 ter-crop rapi (menghilangkan margin putih berlebih
 * dari kanvas 2688x2688) untuk disematkan pada kop Excel `.xlsx`.
 */
async function loadLbiLogoPngBase64(): Promise<string | null> {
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

      // Crop tight around logo artwork inside 2688x2688 SVG (artwork spans x:490..2290, y:450..2220)
      const canvas = document.createElement('canvas');
      canvas.width = 360;
      canvas.height = 240;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const sx = 460;
      const sy = 440;
      const sw = 1860;
      const sh = 1800;
      // Maintain aspect ratio centered in 360x240
      const targetH = 220;
      const targetW = Math.round((sw / sh) * targetH);
      const dx = Math.round((canvas.width - targetW) / 2);
      const dy = Math.round((canvas.height - targetH) / 2);
      ctx.drawImage(img, sx, sy, sw, sh, dx, dy, targetW, targetH);

      const dataUrl = canvas.toDataURL('image/png');
      return dataUrl.replace(/^data:image\/png;base64,/, '');
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

export interface OfficialExcelExportParams {
  matrix: PmMonthlyMatrixResult;
  rows: PmMatrixMachineRow[];
  dailyPlanTotals: number[];
  dailyDoneTotals: number[];
  grandPlanTotal: number;
  grandDoneTotal: number;
  categoryLabel: string;
  displayMode: PmDisplayMode;
  paperSize?: PrintPaperSize;
  orientation?: PrintOrientation;
  kopOverride?: Partial<OfficialScheduleKopInfo>;
}

export interface MultiAreaExcelExportParams {
  sections: PmExportCategorySection[];
  combinedMatrix: PmMonthlyMatrixResult;
  combinedLabel: string;
  displayMode: PmDisplayMode;
  sheetMode: ExcelSheetMode;
  paperSize?: PrintPaperSize;
  orientation?: PrintOrientation;
}

export interface PmCsvExportParams {
  matrix: PmMonthlyMatrixResult;
  categoryLabel: string;
  displayMode: PmDisplayMode;
  includeCategoryColumn?: boolean;
}

function sanitizeExcelSheetName(rawName: string, usedNames: Set<string>): string {
  const cleaned = (rawName || 'Sheet')
    .replace(/[\\/*?:[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31) || 'Sheet';
  let candidate = cleaned;
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const tag = ` (${suffix})`;
    candidate = `${cleaned.slice(0, Math.max(1, 31 - tag.length))}${tag}`;
    suffix += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function sanitizeCsvCell(raw: string | number): string {
  const str = String(raw ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Ekspor file CSV Jadwal Bulanan PM (UTF-8 BOM + proteksi formula injection, tanpa kolom Shift).
 */
export function exportPmScheduleCsv(params: PmCsvExportParams): void {
  const { matrix, categoryLabel, displayMode, includeCategoryColumn = false } = params;
  const isPlanOnly = displayMode === 'rencana';

  const dayHeaders = matrix.days.map(
    (d) =>
      `${formatOfficialDateLabel(matrix.year, matrix.month, d.day)} (${formatOfficialWeekday(
        d.weekday
      )})`
  );

  const headers = includeCategoryColumn
    ? ['Kategori', 'Area', 'No', 'Nama Mesin', 'Frekuensi', ...dayHeaders]
    : ['Area', 'No', 'Nama Mesin', 'Frekuensi', ...dayHeaders];

  const bodyRows: Array<Array<string | number>> = matrix.rows.map((row, idx) => {
    const freqLabel =
      row.activeFrequencies.length > 0
        ? row.activeFrequencies.map((f) => getPmFrequencyMeta(f).label).join(' / ')
        : '-';
    const base = [
      resolveRowAreaLabel(row),
      idx + 1,
      row.asset.asset_name,
      freqLabel,
      ...matrix.days.map((d) => row.cells[d.day]?.code || ''),
    ];
    return includeCategoryColumn ? [row.asset.lokasi || 'Umum', ...base] : base;
  });

  const leadBlank = includeCategoryColumn ? ['', '', '', ''] : ['', '', ''];
  const footerPlanRow: Array<string | number> = [
    ...leadBlank,
    isPlanOnly ? 'Total Rencana (P)' : 'Total Rencana (P + PD + !)',
    ...matrix.dailyTotalPlan.map((v) => v || 0),
  ];

  const rowsOut = [...bodyRows, footerPlanRow];
  if (!isPlanOnly) {
    rowsOut.push([
      ...leadBlank,
      'Total Dikerjakan (D + PD)',
      ...matrix.dailyTotalDone.map((v) => v || 0),
    ]);
  }

  const csvLines = [
    headers.map(sanitizeCsvCell).join(','),
    ...rowsOut.map((r) => r.map(sanitizeCsvCell).join(',')),
  ];

  const safeCat = (categoryLabel || 'PM')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'PM';
  const modeTag = isPlanOnly ? 'Rencana' : 'Lengkap';
  const monthName = MONTH_NAMES_ID[matrix.month - 1] || String(matrix.month);
  const filename = `Master_Preventive_Schedule_${safeCat}_${monthName}_${matrix.year}_${modeTag}.csv`;

  const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerBlobDownload(blob, filename);
}

interface AppendWorksheetParams {
  wb: import('exceljs').Workbook;
  sheetName: string;
  matrix: PmMonthlyMatrixResult;
  rows: PmMatrixMachineRow[];
  dailyPlanTotals: number[];
  dailyDoneTotals: number[];
  categoryLabel: string;
  displayMode: PmDisplayMode;
  paperSize: PrintPaperSize;
  orientation: PrintOrientation;
  logoImageId: number | null;
  kopOverride?: Partial<OfficialScheduleKopInfo>;
}

function appendOfficialPmScheduleWorksheet(params: AppendWorksheetParams): void {
  const {
    wb,
    sheetName,
    matrix,
    rows,
    dailyPlanTotals,
    dailyDoneTotals,
    categoryLabel,
    displayMode,
    paperSize,
    orientation,
    logoImageId,
    kopOverride,
  } = params;

  const isPlanOnly = displayMode === 'rencana';
  const baseKop = deriveOfficialScheduleKop(categoryLabel, matrix.year);
  const kop: OfficialScheduleKopInfo = {
    buildingTitle: kopOverride?.buildingTitle?.trim() || baseKop.buildingTitle,
    areaTitle: kopOverride?.areaTitle?.trim() || baseKop.areaTitle,
    docNo: kopOverride?.docNo?.trim() || baseKop.docNo,
    revNo: kopOverride?.revNo ?? baseKop.revNo,
    revDate: kopOverride?.revDate ?? baseKop.revDate,
  };

  const totalCols = 3 + matrix.daysInMonth; // Col 1=Area, 2=No, 3=MESIN, 4..end=Dates
  const ws = wb.addWorksheet(sheetName, {
    views: [{ state: 'frozen', xSplit: 3, ySplit: 7 }],
    pageSetup: {
      orientation,
      paperSize: (paperSize === 'A3' ? 8 : 9) as import('exceljs').PaperSize, // OOXML: 8 = A3, 9 = A4
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      margins: {
        left: 0.25,
        right: 0.25,
        top: 0.28,
        bottom: 0.28,
        header: 0.15,
        footer: 0.15,
      },
    },
  });

  // Lebar kolom presisi (proporsional saat fitToWidth = 1)
  ws.getColumn(1).width = 16; // Area
  ws.getColumn(2).width = 4.5; // No
  ws.getColumn(3).width = 27; // MESIN
  for (let c = 4; c <= totalCols; c++) {
    ws.getColumn(c).width = 4.6; // Tanggal
  }

  const thinBorder = {
    top: { style: 'thin' as const, color: { argb: 'FF1E293B' } },
    left: { style: 'thin' as const, color: { argb: 'FF1E293B' } },
    bottom: { style: 'thin' as const, color: { argb: 'FF1E293B' } },
    right: { style: 'thin' as const, color: { argb: 'FF1E293B' } },
  };

  // ==========================================================================
  // BAGIAN 1: KOP RESMI (BARIS 1 – 4)
  // ==========================================================================
  const rightBlockCols = Math.min(15, Math.max(10, Math.floor(matrix.daysInMonth * 0.5)));
  const sigStartCol = totalCols - rightBlockCols + 1;
  const titleEndCol = sigStartCol - 1;

  ws.getRow(1).height = 17;
  ws.getRow(2).height = 17;
  ws.getRow(3).height = 42;
  ws.getRow(4).height = 17;
  ws.getRow(5).height = 6;

  for (let r = 1; r <= 4; r++) {
    for (let c = 1; c <= totalCols; c++) {
      const cell = ws.getCell(r, c);
      cell.border = thinBorder;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
    }
  }

  ws.mergeCells(1, 1, 4, 2);
  const logoCell = ws.getCell(1, 1);
  logoCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };

  if (logoImageId !== null) {
    ws.addImage(logoImageId, {
      tl: { col: 0.12, row: 0.18 },
      ext: { width: 126, height: 84 },
      editAs: 'oneCell',
    });
  } else {
    logoCell.value = 'LBI\nPT LAUKITA BERSAMA INDONESIA';
    logoCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFD41944' } };
  }

  ws.mergeCells(1, 3, 3, titleEndCol);
  const titleCell = ws.getCell(1, 3);
  titleCell.value = `MASTER PREVENTIVE SCHEDULE\n${kop.buildingTitle}`;
  titleCell.font = { name: 'Times New Roman', size: 16, bold: true, color: { argb: 'FF000000' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };

  ws.mergeCells(4, 3, 4, titleEndCol);
  const areaHdrCell = ws.getCell(4, 3);
  areaHdrCell.value = `AREA  :  ${kop.areaTitle}`;
  areaHdrCell.font = { name: 'Times New Roman', size: 10, bold: true, color: { argb: 'FF000000' } };
  areaHdrCell.alignment = { vertical: 'middle', horizontal: 'center' };

  const boxRanges: Array<{ start: number; end: number }> = [];
  const baseWidth = Math.floor(rightBlockCols / 5);
  let rem = rightBlockCols % 5;
  let curCol = sigStartCol;
  for (let b = 0; b < 5; b++) {
    const w = baseWidth + (rem > 0 ? 1 : 0);
    if (rem > 0) rem -= 1;
    boxRanges.push({ start: curCol, end: curCol + w - 1 });
    curCol += w;
  }

  ws.mergeCells(1, boxRanges[0].start, 1, boxRanges[1].end);
  const docNoCell = ws.getCell(1, boxRanges[0].start);
  docNoCell.value = `No Dokumen : ${kop.docNo}`;
  docNoCell.font = { name: 'Calibri', size: 8.5, bold: true, color: { argb: 'FF000000' } };
  docNoCell.alignment = { vertical: 'middle', horizontal: 'left' };

  ws.mergeCells(1, boxRanges[2].start, 1, boxRanges[3].end);
  const revNoCell = ws.getCell(1, boxRanges[2].start);
  revNoCell.value = `Rev. No: ${kop.revNo}`;
  revNoCell.font = { name: 'Calibri', size: 8.5, color: { argb: 'FF000000' } };
  revNoCell.alignment = { vertical: 'middle', horizontal: 'left' };

  ws.mergeCells(1, boxRanges[4].start, 1, boxRanges[4].end);
  const revDateCell = ws.getCell(1, boxRanges[4].start);
  revDateCell.value = `Rev. Date: ${kop.revDate}`;
  revDateCell.font = { name: 'Calibri', size: 8.5, color: { argb: 'FF000000' } };
  revDateCell.alignment = { vertical: 'middle', horizontal: 'left' };

  OFFICIAL_SIGNERS.forEach((roleLabel, idx) => {
    const range = boxRanges[idx];
    ws.mergeCells(2, range.start, 2, range.end);
    const hdr = ws.getCell(2, range.start);
    hdr.value = roleLabel;
    hdr.font = { name: 'Times New Roman', size: 8.5, bold: true, color: { argb: 'FF000000' } };
    hdr.alignment = { vertical: 'middle', horizontal: 'center' };

    ws.mergeCells(3, range.start, 3, range.end);
    ws.mergeCells(4, range.start, 4, range.end);
  });

  // ==========================================================================
  // BAGIAN 2: HEADER TABEL (BARIS 6 & 7) — TANPA KOLOM SHIFT
  // ==========================================================================
  const hdrTopRow = 6;
  const hdrBotRow = 7;
  ws.getRow(hdrTopRow).height = 56;
  ws.getRow(hdrBotRow).height = 17;

  ws.mergeCells(hdrTopRow, 1, hdrBotRow, 1);
  ws.mergeCells(hdrTopRow, 2, hdrBotRow, 2);
  ws.mergeCells(hdrTopRow, 3, hdrBotRow, 3);

  const leftHeaders: Array<{ col: number; text: string }> = [
    { col: 1, text: 'Area' },
    { col: 2, text: 'No' },
    { col: 3, text: 'MESIN' },
  ];
  for (const lh of leftHeaders) {
    const cell = ws.getCell(hdrTopRow, lh.col);
    cell.value = lh.text;
    cell.font = { name: 'Times New Roman', size: 10, bold: true, color: { argb: 'FF000000' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAEAEA' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getCell(hdrTopRow, lh.col).border = thinBorder;
    ws.getCell(hdrBotRow, lh.col).border = thinBorder;
  }

  matrix.days.forEach((d, idx) => {
    const col = 4 + idx;
    const dateCell = ws.getCell(hdrTopRow, col);
    const dayCell = ws.getCell(hdrBotRow, col);

    dateCell.value = formatOfficialDateLabel(matrix.year, matrix.month, d.day);
    dayCell.value = formatOfficialWeekday(d.weekday);

    const isWknd = d.isWeekend;
    const bgArgb = isWknd ? 'FFA80000' : 'FFEAEAEA';
    const fgArgb = isWknd ? 'FFFFFFFF' : 'FF000000';

    dateCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgArgb } };
    dateCell.font = { name: 'Times New Roman', size: 8, bold: true, color: { argb: fgArgb } };
    dateCell.alignment = { vertical: 'middle', horizontal: 'center', textRotation: 90 };
    dateCell.border = thinBorder;

    dayCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgArgb } };
    dayCell.font = { name: 'Times New Roman', size: 8, bold: true, color: { argb: fgArgb } };
    dayCell.alignment = { vertical: 'middle', horizontal: 'center' };
    dayCell.border = thinBorder;
  });

  // ==========================================================================
  // BAGIAN 3: ISI TABEL MESIN (AREA MERGED VERTICAL + ZEBRA + WARNA STATUS)
  // ==========================================================================
  const grouped = buildAreaGroupedRows(rows);
  const dataStartRow = 8;

  grouped.forEach((item, idx) => {
    const r = dataStartRow + idx;
    const rowObj = ws.getRow(r);
    rowObj.height = 17;
    const isEven = idx % 2 === 1;
    const baseFillArgb = isEven ? 'FFE8F1FA' : 'FFFFFFFF';

    const areaCell = ws.getCell(r, 1);
    areaCell.border = thinBorder;
    areaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
    if (item.isAreaFirst) {
      areaCell.value = item.areaLabel;
      areaCell.font = { name: 'Times New Roman', size: 9.5, bold: true, color: { argb: 'FF000000' } };
      areaCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      if (item.areaRowSpan > 1) {
        ws.mergeCells(r, 1, r + item.areaRowSpan - 1, 1);
      }
    }

    const noCell = ws.getCell(r, 2);
    noCell.value = item.rowNumber;
    noCell.font = { name: 'Times New Roman', size: 8.5, color: { argb: 'FF000000' } };
    noCell.alignment = { vertical: 'middle', horizontal: 'center' };
    noCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseFillArgb } };
    noCell.border = thinBorder;

    const nameCell = ws.getCell(r, 3);
    nameCell.value = item.row.asset.asset_name;
    nameCell.font = {
      name: 'Times New Roman',
      size: 8.5,
      bold: !isPlanOnly && item.row.allTargetsDone,
      color: { argb: !isPlanOnly && item.row.allTargetsDone ? 'FF065F46' : 'FF000000' },
    };
    nameCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 0.5 };
    nameCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: !isPlanOnly && item.row.allTargetsDone ? 'FFD1FAE5' : baseFillArgb },
    };
    nameCell.border = thinBorder;

    matrix.days.forEach((d, dIdx) => {
      const col = 4 + dIdx;
      const cell = ws.getCell(r, col);
      const code = item.row.cells[d.day]?.code || '';
      cell.value = code;
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = thinBorder;

      if (code === 'PD' || code === 'D') {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFA8D08D' } };
        cell.font = { name: 'Times New Roman', size: 8.5, bold: true, color: { argb: 'FF000000' } };
      } else if (code === 'P') {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseFillArgb } };
        cell.font = { name: 'Times New Roman', size: 8.5, bold: true, color: { argb: 'FFDC2626' } };
      } else if (code === '!') {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
        cell.font = { name: 'Times New Roman', size: 8.5, bold: true, color: { argb: 'FFDC2626' } };
      } else {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseFillArgb } };
        cell.font = { name: 'Times New Roman', size: 8.5, color: { argb: 'FF000000' } };
      }
    });
  });

  // ==========================================================================
  // BAGIAN 4: FOOTER REKAP HARIAN (TOTAL RENCANA & TOTAL DIKERJAKAN)
  // ==========================================================================
  const planFooterRow = dataStartRow + grouped.length;
  ws.getRow(planFooterRow).height = 18;
  ws.mergeCells(planFooterRow, 1, planFooterRow, 3);
  const pfLabel = ws.getCell(planFooterRow, 1);
  pfLabel.value = isPlanOnly ? 'Total Rencana (P)' : 'Total Rencana (P + PD + !)';
  pfLabel.font = { name: 'Times New Roman', size: 8.5, bold: true, color: { argb: 'FF000000' } };
  pfLabel.alignment = { vertical: 'middle', horizontal: 'left', indent: 0.5 };
  for (let c = 1; c <= 3; c++) {
    ws.getCell(planFooterRow, c).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFEAEAEA' },
    };
    ws.getCell(planFooterRow, c).border = thinBorder;
  }
  dailyPlanTotals.forEach((val, i) => {
    const cell = ws.getCell(planFooterRow, 4 + i);
    cell.value = val > 0 ? val : '';
    cell.font = { name: 'Times New Roman', size: 8.5, bold: true, color: { argb: 'FF000000' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAEAEA' } };
    cell.border = thinBorder;
  });

  if (!isPlanOnly) {
    const doneFooterRow = planFooterRow + 1;
    ws.getRow(doneFooterRow).height = 18;
    ws.mergeCells(doneFooterRow, 1, doneFooterRow, 3);
    const dfLabel = ws.getCell(doneFooterRow, 1);
    dfLabel.value = 'Total Dikerjakan (D + PD)';
    dfLabel.font = { name: 'Times New Roman', size: 8.5, bold: true, color: { argb: 'FF065F46' } };
    dfLabel.alignment = { vertical: 'middle', horizontal: 'left', indent: 0.5 };
    for (let c = 1; c <= 3; c++) {
      ws.getCell(doneFooterRow, c).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE2EFDA' },
      };
      ws.getCell(doneFooterRow, c).border = thinBorder;
    }
    dailyDoneTotals.forEach((val, i) => {
      const cell = ws.getCell(doneFooterRow, 4 + i);
      cell.value = val > 0 ? val : '';
      cell.font = { name: 'Times New Roman', size: 8.5, bold: true, color: { argb: 'FF065F46' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2EFDA' } };
      cell.border = thinBorder;
    });
  }
}

/**
 * Ekspor file Excel `.xlsx` berformat resmi (1 sheet tunggal).
 */
export async function exportOfficialPmScheduleExcel(
  params: OfficialExcelExportParams
): Promise<void> {
  const {
    matrix,
    rows,
    dailyPlanTotals,
    dailyDoneTotals,
    categoryLabel,
    displayMode,
    paperSize = 'A4',
    orientation = 'landscape',
    kopOverride,
  } = params;

  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'MTCCore LBI';
  wb.created = new Date();

  const logoPngBase64 = await loadLbiLogoPngBase64();
  const logoImageId = logoPngBase64
    ? wb.addImage({ base64: logoPngBase64, extension: 'png' })
    : null;

  appendOfficialPmScheduleWorksheet({
    wb,
    sheetName: 'Master_PM_Schedule',
    matrix,
    rows,
    dailyPlanTotals,
    dailyDoneTotals,
    categoryLabel,
    displayMode,
    paperSize,
    orientation,
    logoImageId,
    kopOverride,
  });

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const safeCat = (categoryLabel || 'PM')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'PM';
  const modeTag = displayMode === 'rencana' ? 'Rencana' : 'Lengkap';
  const monthName = MONTH_NAMES_ID[matrix.month - 1] || String(matrix.month);
  const filename = `Master_Preventive_Schedule_${safeCat}_${monthName}_${matrix.year}_${modeTag}.xlsx`;

  triggerBlobDownload(blob, filename);
}

/**
 * Ekspor Excel `.xlsx` multi-area:
 * - `sheetMode = 'combined'`: gabung seluruh area terpilih dalam 1 sheet
 * - `sheetMode = 'separate'`: 1 tab/sheet terpisah per kategori area
 */
export async function exportMultiAreaPmScheduleExcel(
  params: MultiAreaExcelExportParams
): Promise<void> {
  const {
    sections,
    combinedMatrix,
    combinedLabel,
    displayMode,
    sheetMode,
    paperSize = 'A4',
    orientation = 'landscape',
  } = params;

  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'MTCCore LBI';
  wb.created = new Date();

  const logoPngBase64 = await loadLbiLogoPngBase64();
  const logoImageId = logoPngBase64
    ? wb.addImage({ base64: logoPngBase64, extension: 'png' })
    : null;

  const usedSheetNames = new Set<string>();

  if (sheetMode === 'separate' && sections.length > 1) {
    for (const sec of sections) {
      const safeTab = sanitizeExcelSheetName(sec.categoryLabel, usedSheetNames);
      appendOfficialPmScheduleWorksheet({
        wb,
        sheetName: safeTab,
        matrix: sec.matrix,
        rows: sec.matrix.rows,
        dailyPlanTotals: sec.matrix.dailyTotalPlan,
        dailyDoneTotals: sec.matrix.dailyTotalDone,
        categoryLabel: sec.categoryLabel,
        displayMode,
        paperSize,
        orientation,
        logoImageId,
      });
    }
  } else {
    const singleTarget = sections.length === 1 ? sections[0] : null;
    const activeMatrix = singleTarget ? singleTarget.matrix : combinedMatrix;
    const activeLabel = singleTarget ? singleTarget.categoryLabel : combinedLabel;
    const safeTab = sanitizeExcelSheetName(
      singleTarget ? singleTarget.categoryLabel : 'Master_PM_Schedule',
      usedSheetNames
    );
    appendOfficialPmScheduleWorksheet({
      wb,
      sheetName: safeTab,
      matrix: activeMatrix,
      rows: activeMatrix.rows,
      dailyPlanTotals: activeMatrix.dailyTotalPlan,
      dailyDoneTotals: activeMatrix.dailyTotalDone,
      categoryLabel: activeLabel,
      displayMode,
      paperSize,
      orientation,
      logoImageId,
    });
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const safeCat = (combinedLabel || 'PM')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'PM';
  const modeTag = displayMode === 'rencana' ? 'Rencana' : 'Lengkap';
  const monthName = MONTH_NAMES_ID[combinedMatrix.month - 1] || String(combinedMatrix.month);
  const filename = `Master_Preventive_Schedule_${safeCat}_${monthName}_${combinedMatrix.year}_${modeTag}.xlsx`;

  triggerBlobDownload(blob, filename);
}
