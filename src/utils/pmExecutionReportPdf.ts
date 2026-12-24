import type { Styles } from 'jspdf-autotable';
import { supabase } from '../lib/supabase';
import { formatWibTime } from '../hooks/useServerTime';
import {
  getPmHistoryTechnicians,
  normalizePmFrequencyLabel,
  type PmChecklistAnswer,
  type PmHistoryRecord,
} from '../hooks/useMaintenanceQueries';
import type { MasterAssetFull } from '../hooks/useMasterDatabaseQueries';

export type PmPdfExportOption = 'with_photo' | 'without_photo';

export interface PmExecutionReportPayload {
  historyCode: string;
  machineName: string;
  assetCode?: string;
  areaLabel: string;
  frekuensi: string;
  tanggalIso: string; // YYYY-MM-DD
  jamPelaksanaan?: string | null; // HH:MM WIB
  submittedAtIso?: string | null; // ISO timestamp
  shift: number;
  technicians: string[];
  catatanUmum?: string;
  noWo?: string;
  isQuickMode?: boolean;
  items: PmChecklistAnswer[];
}

export interface GeneratedPmPdfResult {
  option: PmPdfExportOption;
  blob: Blob;
  fileName: string;
  temuanCount: number;
  totalItems: number;
  waText: string;
}

export interface PmWhatsAppShareResult {
  method: 'native' | 'desktop';
  copied: boolean;
  aborted: boolean;
}

const PDF_SQUARE_MAX_PX = 720;
const PDF_JPEG_QUALITY = 0.78;
const PHOTO_PRELOAD_CONCURRENCY = 5;

export function formatPmDateDDMMYYYY(isoDate: string): string {
  const clean = String(isoDate || '').slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean || '-';
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

export function formatPmTimeWib(
  isoTimestamp?: string | null,
  explicitJamHHMM?: string | null
): string {
  const cleanExplicit = String(explicitJamHHMM || '').trim().slice(0, 5);
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(cleanExplicit)) {
    return `${cleanExplicit} WIB`;
  }
  if (!isoTimestamp) return '- WIB';
  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) return '- WIB';
  return `${formatWibTime(ms, false)} WIB`;
}

export function formatPmTechniciansList(names: Array<string | null | undefined>): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out.length > 0 ? out.join(', ') : 'Teknisi MTC';
}

export function isPmItemHasTemuan(item: PmChecklistAnswer): boolean {
  if (item.ada_temuan === true) return true;
  if (String(item.status || '').trim().toUpperCase() === 'NG') return true;
  const note = String(item.catatan || '').trim();
  if (item.ada_temuan === undefined && note !== '' && note !== '-') return true;
  return false;
}

export function formatPmChecklistActualText(item: PmChecklistAnswer): string {
  const status = String(item.status || '').trim().toUpperCase();
  const rawVal = String(item.nilai ?? '').trim();
  const unit = String(item.satuan || '').trim();

  const valWithUnit = (() => {
    if (!rawVal) return '';
    if (!unit) return rawVal;
    if (rawVal.toLowerCase().endsWith(unit.toLowerCase())) return rawVal;
    return unit === '%' ? `${rawVal}%` : `${rawVal} ${unit}`;
  })();

  if (item.tipe === 'ok_ng') {
    return status || '-';
  }
  if (item.tipe === 'ok_ng_nilai') {
    if (status && valWithUnit) return `${status} (${valWithUnit})`;
    return status || valWithUnit || '-';
  }
  // 'angka' | 'teks'
  if (valWithUnit) return valWithUnit;
  return status || '-';
}

export function formatPmChecklistStandarText(item: PmChecklistAnswer): string {
  const std = String(item.parameter_standar || '').trim();
  if (std) return std;
  if (item.tipe === 'angka' || item.tipe === 'ok_ng_nilai') {
    return item.satuan
      ? `Sesuai standar operasional (${item.satuan})`
      : 'Sesuai standar operasional';
  }
  return 'Kondisi baik & berfungsi normal';
}

export function formatPmChecklistTemuanText(item: PmChecklistAnswer): string {
  const note = String(item.catatan || '').trim();
  if (item.ada_temuan === true) {
    return note && note !== '-' ? note : 'Ada Temuan';
  }
  if (note && note !== '-') {
    return note;
  }
  if (String(item.status || '').trim().toUpperCase() === 'NG') {
    return 'NG (Perlu pengecekan)';
  }
  return '-';
}

export function countPmTemuan(items: readonly PmChecklistAnswer[]): number {
  let count = 0;
  for (const it of items) {
    if (isPmItemHasTemuan(it)) count += 1;
  }
  return count;
}

export function buildPmReportPayloadFromHistory(
  h: PmHistoryRecord,
  assets?: readonly MasterAssetFull[]
): PmExecutionReportPayload {
  const matchedAsset =
    assets?.find((a) => h.asset_id && a.id === h.asset_id) ||
    assets?.find(
      (a) =>
        a.lokasi.trim().toLowerCase() === h.lokasi.trim().toLowerCase() &&
        a.asset_name.trim().toLowerCase() === h.mesin.trim().toLowerCase()
    ) ||
    null;

  const roomPart = matchedAsset
    ? [
        matchedAsset.master_rooms?.room_code ||
          (matchedAsset.room_code && matchedAsset.room_code !== 'RM00'
            ? matchedAsset.room_code
            : ''),
        matchedAsset.master_rooms?.room_name || '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  const areaLabel = [h.lokasi || matchedAsset?.lokasi || '-', roomPart]
    .filter(Boolean)
    .join(' / ');

  return {
    historyCode: h.history_code || 'PM',
    machineName: h.mesin || matchedAsset?.asset_name || 'Mesin',
    assetCode: matchedAsset?.asset_code || undefined,
    areaLabel,
    frekuensi: normalizePmFrequencyLabel(h.frekuensi, h.catatan),
    tanggalIso: h.tanggal,
    jamPelaksanaan: h.jam_pelaksanaan || null,
    submittedAtIso: h.created_at || null,
    shift: h.shift || 1,
    technicians: getPmHistoryTechnicians(h),
    catatanUmum: h.catatan || '',
    noWo: h.no_wo || '',
    isQuickMode: Boolean(h.is_quick_mode),
    items: Array.isArray(h.detail_cek) ? h.detail_cek : [],
  };
}

export function buildPmPdfFileName(
  payload: PmExecutionReportPayload,
  option: PmPdfExportOption
): string {
  const safeMachine = payload.machineName
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || 'Mesin';
  const safeFreq = payload.frekuensi
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const yyyymmdd = String(payload.tanggalIso || '').slice(0, 10).replace(/[^0-9]/g, '') || '00000000';
  const suffix = option === 'with_photo' ? 'Dengan_Foto' : 'Tanpa_Foto';
  return `Laporan_PM_${safeMachine}_${safeFreq}_${yyyymmdd}_${suffix}.pdf`;
}

export function buildPmWhatsAppSummaryText(payload: PmExecutionReportPayload): string {
  const ddmmyyyy = formatPmDateDDMMYYYY(payload.tanggalIso);
  const wibTime = formatPmTimeWib(payload.submittedAtIso, payload.jamPelaksanaan);
  const techStr = formatPmTechniciansList(payload.technicians);
  const temuanItems = payload.items
    .map((it, idx) => ({ it, no: idx + 1 }))
    .filter(({ it }) => isPmItemHasTemuan(it));
  const temuanCount = temuanItems.length;

  const lines: string[] = [
    '*LAPORAN PREVENTIVE MAINTENANCE (PM)*',
    `Kode PM : ${payload.historyCode || '-'}`,
    `Mesin / Aset : ${payload.machineName}${payload.assetCode ? ` (${payload.assetCode})` : ''}`,
    `Area : ${payload.areaLabel || '-'}`,
    `Frekuensi : ${payload.frekuensi}`,
    `Tanggal & Jam : ${ddmmyyyy} • ${wibTime}`,
    `Teknisi & Shift : ${techStr} (Shift ${payload.shift})`,
    ...(payload.isQuickMode
      ? [
          'Mode Input : Mode Cepat (Item Checklist PM Nonaktif)',
          'Status Hasil : Selesai (Normal)',
        ]
      : [
          `Jumlah Temuan : ${
            temuanCount === 0
              ? `0 Temuan (Semua ${payload.items.length} Item Normal)`
              : `${temuanCount} Temuan dari ${payload.items.length} Item`
          }`,
        ]),
  ];

  if (payload.noWo) {
    lines.push(`Auto-WO Tindak Lanjut : ${payload.noWo}`);
  }

  if (temuanCount > 0) {
    lines.push('');
    lines.push('*Rincian Temuan PM:*');
    for (const { it, no } of temuanItems) {
      lines.push(
        `${no}. ${it.pertanyaan} — Aktual: ${formatPmChecklistActualText(it)} | Ket: ${formatPmChecklistTemuanText(it)}`
      );
    }
  }

  if (payload.catatanUmum && payload.catatanUmum.trim()) {
    lines.push('');
    lines.push(`Catatan : ${payload.catatanUmum.trim()}`);
  }

  return lines.join('\n');
}

function extractStoragePathFromUrl(url: string, bucketName: string): string | null {
  const marker = `/storage/v1/object/public/${bucketName}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  try {
    return decodeURIComponent(url.slice(idx + marker.length).split('?')[0]);
  } catch {
    return url.slice(idx + marker.length).split('?')[0];
  }
}

async function fetchPmPhotoBlobCorsSafe(
  photoUrl?: string | null,
  photoPath?: string | null
): Promise<Blob | null> {
  const cleanUrl = String(photoUrl || '').trim();
  const cleanPath = String(photoPath || '').trim();

  if (cleanUrl) {
    try {
      const res = await fetch(cleanUrl, { mode: 'cors', cache: 'force-cache' });
      if (res.ok) {
        return await res.blob();
      }
    } catch {
      // Lanjut ke fallback Supabase SDK download di bawah
    }
  }

  const candidatePath =
    cleanPath || (cleanUrl ? extractStoragePathFromUrl(cleanUrl, 'cmms-attachments') : null);
  if (candidatePath) {
    try {
      const { data, error } = await supabase.storage
        .from('cmms-attachments')
        .download(candidatePath);
      if (!error && data) return data;
    } catch {
      // Ignore & return null
    }
  }

  const monPath = cleanUrl ? extractStoragePathFromUrl(cleanUrl, 'monitoring-photos') : null;
  if (monPath) {
    try {
      const { data, error } = await supabase.storage
        .from('monitoring-photos')
        .download(monPath);
      if (!error && data) return data;
    } catch {
      // Ignore
    }
  }

  return null;
}

async function convertBlobToSquareBase64(blob: Blob): Promise<string | null> {
  const objectUrl = URL.createObjectURL(blob);
  let canvas: HTMLCanvasElement | null = null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal mendekode foto'));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || img.width || PDF_SQUARE_MAX_PX;
    const natH = img.naturalHeight || img.height || PDF_SQUARE_MAX_PX;
    const minSide = Math.max(1, Math.min(natW, natH));
    const sx = Math.floor((natW - minSide) / 2);
    const sy = Math.floor((natH - minSide) / 2);
    const outSize = Math.max(1, Math.min(PDF_SQUARE_MAX_PX, minSide));

    canvas = document.createElement('canvas');
    canvas.width = outSize;
    canvas.height = outSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outSize, outSize);
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, outSize, outSize);

    return canvas.toDataURL('image/jpeg', PDF_JPEG_QUALITY);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

/**
 * Memuat dan mengonversi foto item checklist menjadi Base64 1:1 (center-crop) lokal
 * agar bebas masalah CORS / blank baik di jsPDF maupun saat Browser Print.
 */
export async function preloadPmSquarePhotosBase64(
  items: readonly PmChecklistAnswer[],
  onProgress?: (done: number, total: number) => void
): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  const targets = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => Boolean(item.foto_url || item.foto_path));

  const total = targets.length;
  let completed = 0;
  onProgress?.(0, total);
  if (total === 0) return map;

  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      const current = targets[cursor];
      cursor += 1;
      const blob = await fetchPmPhotoBlobCorsSafe(
        current.item.foto_url,
        current.item.foto_path
      );
      if (blob) {
        const b64 = await convertBlobToSquareBase64(blob);
        if (b64) {
          map.set(current.index, b64);
        }
      }
      completed += 1;
      onProgress?.(completed, total);
    }
  };

  const workers = Math.min(PHOTO_PRELOAD_CONCURRENCY, total);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return map;
}

/**
 * Generate PDF Laporan Preventive Maintenance — Format Tabel A4 Landscape Presisi:
 * - Margin 1 cm (10 mm) di keempat sisi (Atas, Bawah, Kanan, Kiri)
 * - Fit to Width 100% (277 mm lebar bersih di atas kertas A4 Landscape 297x210 mm)
 * - Opsi 1 (`with_photo`): 6 kolom (`No | Item Cek | Parameter Standar / Kriteria OK | Aktual | Temuan & Keterangan | Foto`),
 *   tinggi baris data wajib 5 cm (50 mm), foto 1:1 persegi 4.4 cm x 4.4 cm (44 mm x 44 mm) rata tengah.
 * - Opsi 2 (`without_photo`): 5 kolom tanpa Foto, tinggi baris dinamis menyesuaikan teks.
 * - `rowPageBreak: 'avoid'` & `showHead: 'everyPage'`.
 */
export async function generatePmExecutionPdf(
  payload: PmExecutionReportPayload,
  option: PmPdfExportOption,
  options?: {
    preloadedPhotoMap?: Map<number, string>;
    onPhotoProgress?: (done: number, total: number) => void;
  }
): Promise<GeneratedPmPdfResult> {
  const withPhoto = option === 'with_photo';
  const [jsPdfMod, autoTableMod, photoMap] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    withPhoto
      ? options?.preloadedPhotoMap
        ? Promise.resolve(options.preloadedPhotoMap)
        : preloadPmSquarePhotosBase64(payload.items, options?.onPhotoProgress)
      : Promise.resolve(new Map<number, string>()),
  ]);

  const { jsPDF } = jsPdfMod;
  const autoTable = autoTableMod.default;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 297 mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 210 mm
  const margin = 10; // 1 cm di semua sisi
  const usableWidth = pageWidth - margin * 2; // 277 mm

  const ddmmyyyy = formatPmDateDDMMYYYY(payload.tanggalIso);
  const wibTime = formatPmTimeWib(payload.submittedAtIso, payload.jamPelaksanaan);
  const techStr = formatPmTechniciansList(payload.technicians);
  const temuanCount = countPmTemuan(payload.items);

  // Header Dokumen (x: 10..287 mm, y: 10..33 mm)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text('LAPORAN PREVENTIVE MAINTENANCE', margin, 14.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `PT Laukita Bersama Indonesia  •  ${payload.historyCode || 'PM'}`,
    pageWidth - margin,
    14.5,
    { align: 'right' }
  );

  doc.setDrawColor(180, 142, 46);
  doc.setLineWidth(0.45);
  doc.line(margin, 16.8, pageWidth - margin, 16.8);

  // Kotak Metadata 3 Kolom Rapi
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.2);
  doc.roundedRect(margin, 18.5, usableWidth, 13.5, 1.5, 1.5, 'FD');

  const col1X = margin + 3;
  const col2X = margin + 106;
  const col3X = margin + 190;
  const row1Y = 23.3;
  const row2Y = 28.8;

  const machineLabel = payload.assetCode
    ? `${payload.machineName} (${payload.assetCode})`
    : payload.machineName;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text('Mesin / Aset :', col1X, row1Y);
  doc.text('Area / Lokasi :', col1X, row2Y);
  doc.text('Frekuensi PM :', col2X, row1Y);
  doc.text('Tanggal & Jam :', col2X, row2Y);
  doc.text('Teknisi & Shift :', col3X, row1Y);
  doc.text('Ringkasan :', col3X, row2Y);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(15, 23, 42);
  doc.text(doc.splitTextToSize(machineLabel, 78)[0] || '-', col1X + 22, row1Y);
  doc.text(doc.splitTextToSize(payload.areaLabel || '-', 78)[0] || '-', col1X + 22, row2Y);
  doc.text(payload.frekuensi || '-', col2X + 24, row1Y);
  doc.text(`${ddmmyyyy} • ${wibTime}`, col2X + 24, row2Y);
  doc.text(
    doc.splitTextToSize(`${techStr} (Shift ${payload.shift})`, 60)[0] || '-',
    col3X + 24,
    row1Y
  );

  const summaryLabel = payload.isQuickMode
    ? 'Selesai (Mode Cepat)'
    : temuanCount > 0
      ? `${temuanCount} Temuan${payload.noWo ? ` (WO: ${payload.noWo})` : ''}`
      : `0 Temuan (Semua Normal)`;

  doc.setFont('helvetica', 'bold');
  if (payload.isQuickMode) {
    doc.setTextColor(3, 105, 161);
  } else if (temuanCount > 0) {
    doc.setTextColor(185, 28, 28);
  } else {
    doc.setTextColor(21, 128, 61);
  }
  doc.text(summaryLabel, col3X + 24, row2Y);

  // Susun Baris Tabel (khusus Mode Cepat tanpa item checklist, tampilkan ringkasan pelaksanaan rapi)
  if (payload.isQuickMode && payload.items.length === 0) {
    autoTable(doc, {
      startY: 36,
      margin: { top: margin, right: margin, bottom: margin, left: margin },
      tableWidth: usableWidth,
      theme: 'grid',
      head: [['Mode Pelaksanaan', 'Shift & Pelaksana', 'Status Hasil', 'Catatan Singkat']],
      body: [
        [
          'Mode Cepat\n(Item checklist PM mesin ini sedang nonaktif)',
          `Shift ${payload.shift} • ${techStr}`,
          'Selesai (Normal)',
          payload.catatanUmum?.trim() || '-',
        ],
      ],
      styles: {
        font: 'helvetica',
        fontSize: 9,
        cellPadding: 3.5,
        valign: 'middle',
        textColor: [15, 23, 42],
        lineColor: [148, 163, 184],
        lineWidth: 0.25,
      },
      headStyles: {
        fillColor: [15, 23, 42],
        textColor: [248, 250, 252],
        fontStyle: 'bold',
        halign: 'center',
      },
      columnStyles: {
        0: { cellWidth: 74, fontStyle: 'bold', textColor: [3, 105, 161] },
        1: { cellWidth: 68 },
        2: { cellWidth: 42, halign: 'center', fontStyle: 'bold', textColor: [21, 128, 61] },
        3: { cellWidth: 93 },
      },
      didDrawPage: (pageData) => {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(100, 116, 139);
        doc.text(
          `MTCCore LBI • ${payload.historyCode || 'PM'} • ${payload.machineName} (${payload.frekuensi}) • Mode Cepat`,
          margin,
          pageHeight - 4.5
        );
        doc.text(`Hal. ${pageData.pageNumber}`, pageWidth - margin, pageHeight - 4.5, {
          align: 'right',
        });
      },
    });

    const blob = doc.output('blob');
    const fileName = buildPmPdfFileName(payload, 'without_photo');
    const waText = buildPmWhatsAppSummaryText(payload);

    return {
      option: 'without_photo',
      blob,
      fileName,
      temuanCount: 0,
      totalItems: 0,
      waText,
    };
  }

  // Susun Baris Tabel
  const tableHead = withPhoto
    ? [
        [
          'No',
          'Item Cek',
          'Parameter Standar / Kriteria OK',
          'Aktual',
          'Temuan & Keterangan',
          'Foto',
        ],
      ]
    : [
        [
          'No',
          'Item Cek',
          'Parameter Standar / Kriteria OK',
          'Aktual',
          'Temuan & Keterangan',
        ],
      ];

  const tableBody = payload.items.map((item, idx) => {
    const noStr = String(idx + 1);
    const itemCek = String(item.pertanyaan || '-').trim();
    const standar = formatPmChecklistStandarText(item);
    const aktual = formatPmChecklistActualText(item);
    const temuan = formatPmChecklistTemuanText(item);
    return withPhoto
      ? [noStr, itemCek, standar, aktual, temuan, '']
      : [noStr, itemCek, standar, aktual, temuan];
  });

  // Total lebar kolom tepat 277 mm (100% Fit to Width pada A4 Landscape dengan margin 10mm kiri-kanan)
  const columnStyles: Record<string, Partial<Styles>> = withPhoto
    ? {
        0: { cellWidth: 11, halign: 'center' },
        1: { cellWidth: 62, halign: 'left' },
        2: { cellWidth: 62, halign: 'left' },
        3: { cellWidth: 32, halign: 'center', fontStyle: 'bold' },
        4: { cellWidth: 60, halign: 'left' },
        5: { cellWidth: 50, halign: 'center' },
      }
    : {
        0: { cellWidth: 12, halign: 'center' },
        1: { cellWidth: 78, halign: 'left' },
        2: { cellWidth: 78, halign: 'left' },
        3: { cellWidth: 37, halign: 'center', fontStyle: 'bold' },
        4: { cellWidth: 72, halign: 'left' },
      };

  autoTable(doc, {
    startY: 34.5,
    margin: { top: margin, right: margin, bottom: margin, left: margin },
    tableWidth: usableWidth,
    showHead: 'everyPage',
    rowPageBreak: 'avoid',
    theme: 'grid',
    head: tableHead,
    body: tableBody,
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: 2.2,
      valign: 'middle',
      textColor: [15, 23, 42],
      lineColor: [148, 163, 184],
      lineWidth: 0.22,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [248, 250, 252],
      fontStyle: 'bold',
      fontSize: 8.5,
      halign: 'center',
      valign: 'middle',
      minCellHeight: 8.5,
    },
    bodyStyles: withPhoto
      ? {
          minCellHeight: 50, // Wajib 5 cm (50 mm) untuk opsi Dengan Foto
        }
      : {
          minCellHeight: 8, // Dinamis menyesuaikan teks untuk opsi Tanpa Foto
        },
    columnStyles,
    didParseCell: (hookData) => {
      if (hookData.section !== 'body') return;
      const item = payload.items[hookData.row.index];
      if (!item) return;

      const hasTemuan = isPmItemHasTemuan(item);
      const isNg = String(item.status || '').trim().toUpperCase() === 'NG';

      // Rata tengah tanda "-" pada kolom Temuan & Keterangan bila tidak ada temuan
      if (hookData.column.index === 4 && hookData.cell.raw === '-') {
        hookData.cell.styles.halign = 'center';
        hookData.cell.styles.textColor = [100, 116, 139];
      }

      if (hasTemuan) {
        if (hookData.column.index === 4) {
          hookData.cell.styles.fillColor = [254, 242, 242];
          hookData.cell.styles.textColor = [185, 28, 28];
          hookData.cell.styles.fontStyle = 'bold';
        }
        if (isNg && hookData.column.index === 3) {
          hookData.cell.styles.fillColor = [254, 226, 226];
          hookData.cell.styles.textColor = [185, 28, 28];
        }
      } else if (hookData.column.index === 3) {
        hookData.cell.styles.textColor = [21, 128, 61];
      }
    },
    didDrawCell: (hookData) => {
      if (!withPhoto || hookData.section !== 'body' || hookData.column.index !== 5) return;
      const { x, y, width, height } = hookData.cell;
      const photoBase64 = photoMap.get(hookData.row.index);

      if (photoBase64) {
        // Ukuran foto ~4.4 cm x 4.4 cm (44 mm x 44 mm) 1:1 rata tengah di dalam sel 50 mm
        const targetSide = Math.min(44, width - 3, height - 3);
        const dx = x + (width - targetSide) / 2;
        const dy = y + (height - targetSide) / 2;
        doc.addImage(photoBase64, 'JPEG', dx, dy, targetSide, targetSide, undefined, 'FAST');
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.15);
        doc.rect(dx, dy, targetSide, targetSide, 'S');
      } else {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text('-', x + width / 2, y + height / 2, {
          align: 'center',
          baseline: 'middle',
        });
      }
    },
    didDrawPage: (pageData) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `MTCCore LBI • ${payload.historyCode || 'PM'} • ${payload.machineName} (${payload.frekuensi})`,
        margin,
        pageHeight - 4.5
      );
      doc.text(`Hal. ${pageData.pageNumber}`, pageWidth - margin, pageHeight - 4.5, {
        align: 'right',
      });
    },
  });

  const blob = doc.output('blob');
  const fileName = buildPmPdfFileName(payload, option);
  const waText = buildPmWhatsAppSummaryText(payload);

  return {
    option,
    blob,
    fileName,
    temuanCount,
    totalItems: payload.items.length,
    waText,
  };
}

export async function copyPmTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Lanjut ke fallback textarea
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function triggerPmPdfDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Share PDF Laporan PM langsung ke WhatsApp via Web Share API (`navigator.share({ files, title, text })`)
 * dengan fallback otomatis Desktop/PC (Download PDF + buka `https://wa.me/?text=...`).
 */
export async function sharePmPdfToWhatsApp(params: {
  pdfBlob: Blob;
  fileName: string;
  title: string;
  waText: string;
}): Promise<PmWhatsAppShareResult> {
  const copied = await copyPmTextToClipboard(params.waText);
  const pdfFile = new File([params.pdfBlob], params.fileName, {
    type: 'application/pdf',
  });

  const canNativeShareFiles =
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    (() => {
      try {
        return navigator.canShare({ files: [pdfFile] });
      } catch {
        return false;
      }
    })();

  if (canNativeShareFiles) {
    try {
      await navigator.share({
        files: [pdfFile],
        title: params.title,
        text: params.waText,
      });
      return { method: 'native', copied, aborted: false };
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { method: 'native', copied, aborted: true };
      }
      // Jika native share gagal karena browser desktop / batasan OS, lanjut ke fallback desktop
    }
  }

  triggerPmPdfDownload(params.pdfBlob, params.fileName);
  const waUrl = `https://wa.me/?text=${encodeURIComponent(params.waText)}`;
  window.open(waUrl, '_blank', 'noopener,noreferrer');
  return { method: 'desktop', copied, aborted: false };
}
