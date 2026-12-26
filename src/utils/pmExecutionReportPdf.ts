import type { Styles } from 'jspdf-autotable';
import { supabase } from '../lib/supabase';
import { formatWibTime, getSyncedServerNowMs } from '../hooks/useServerTime';
import {
  applyGlobalJsPdfPageFooter,
  loadLbiLogoPngDataUrl,
} from '../lib/globalPrintExport';
import {
  getPmHistoryTechnicians,
  normalizePmFrequencyLabel,
  type PmChecklistAnswer,
  type PmHistoryRecord,
} from '../hooks/useMaintenanceQueries';
import type { MasterAssetFull } from '../hooks/useMasterDatabaseQueries';

export type PmPdfExportOption = 'with_photo' | 'without_photo';

export interface PmExecutionReportPayload {
  historyId?: string;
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
  editedByName?: string | null;
  editedAtIso?: string | null;
  editReason?: string | null;
}

export function formatPmEditedTimestampWib(isoTimestamp?: string | null): string {
  if (!isoTimestamp) return '';
  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) return '';
  const wib = new Date(ms + 7 * 60 * 60 * 1000);
  const dd = String(wib.getUTCDate()).padStart(2, '0');
  const mm = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = wib.getUTCFullYear();
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  const min = String(wib.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min} WIB`;
}

export function formatPmEditedAuditLine(
  editedByName?: string | null,
  editedAtIso?: string | null
): string | null {
  const who = String(editedByName || '').trim();
  const when = formatPmEditedTimestampWib(editedAtIso);
  if (!who || !when) return null;
  return `Terakhir diedit oleh ${who} pada ${when}`;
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
    historyId: h.id,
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
    editedByName: h.edited_by_name || null,
    editedAtIso: h.edited_at || null,
    editReason: h.edit_reason || null,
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
    printedBy?: string;
  }
): Promise<GeneratedPmPdfResult> {
  const withPhoto = option === 'with_photo';
  const [jsPdfMod, autoTableMod, photoMap, logoDataUrl] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    withPhoto
      ? options?.preloadedPhotoMap
        ? Promise.resolve(options.preloadedPhotoMap)
        : preloadPmSquarePhotosBase64(payload.items, options?.onPhotoProgress)
      : Promise.resolve(new Map<number, string>()),
    loadLbiLogoPngDataUrl(),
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
  const margin = 10; // 1 cm di semua sisi
  const usableWidth = pageWidth - margin * 2; // 277 mm

  const ddmmyyyy = formatPmDateDDMMYYYY(payload.tanggalIso);
  const wibTime = formatPmTimeWib(payload.submittedAtIso, payload.jamPelaksanaan);
  const techStr = formatPmTechniciansList(payload.technicians);
  const temuanCount = countPmTemuan(payload.items);
  const printTimestamp = formatPmEditedTimestampWib(new Date(getSyncedServerNowMs()).toISOString());
  const auditLine = formatPmEditedAuditLine(payload.editedByName, payload.editedAtIso);

  // Header Dokumen dengan Logo LBI Resmi (x: 10..287 mm, y: 9..22 mm)
  let titleStartX = margin;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', margin, 8.8, 17.5, 10, undefined, 'FAST');
      titleStartX = margin + 20;
    } catch {
      titleStartX = margin;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.setTextColor(15, 23, 42);
  doc.text('LAPORAN PREVENTIVE MAINTENANCE', titleStartX, 13.4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    'PT Laukita Bersama Indonesia  •  Departemen Maintenance & Engineering',
    titleStartX,
    17.6
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Kode: ${payload.historyCode || 'PM'}`, pageWidth - margin, 12.6, {
    align: 'right',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  doc.setTextColor(71, 85, 105);
  const printedMeta = [
    printTimestamp ? `Cetak: ${printTimestamp}` : '',
    options?.printedBy ? `Oleh: ${options.printedBy}` : '',
  ]
    .filter(Boolean)
    .join('  •  ');
  if (printedMeta) {
    doc.text(printedMeta, pageWidth - margin, 17.4, { align: 'right' });
  }

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(margin, 20.2, pageWidth - margin, 20.2);

  // Kotak Metadata 3 Kolom Rapi
  const metaBoxHeight = auditLine ? 17.2 : 13.5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.2);
  doc.roundedRect(margin, 21.8, usableWidth, metaBoxHeight, 1.5, 1.5, 'FD');

  const col1X = margin + 3;
  const col2X = margin + 106;
  const col3X = margin + 190;
  const row1Y = 26.5;
  const row2Y = 31.8;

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

  if (auditLine) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(auditLine, col1X, 36.8);
  }

  const tableStartY = 21.8 + metaBoxHeight + 2.8;

  // Susun Baris Tabel (khusus Mode Cepat tanpa item checklist, tampilkan ringkasan pelaksanaan rapi)
  if (payload.isQuickMode && payload.items.length === 0) {
    autoTable(doc, {
      startY: tableStartY,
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
    });

    applyGlobalJsPdfPageFooter(doc, {
      leftText: `MTCCore LBI • ${payload.historyCode || 'PM'} • ${payload.machineName} (${payload.frekuensi}) • Mode Cepat`,
      marginMm: margin,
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
    startY: tableStartY,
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
  });

  applyGlobalJsPdfPageFooter(doc, {
    leftText: `MTCCore LBI • ${payload.historyCode || 'PM'} • ${payload.machineName} (${payload.frekuensi})`,
    marginMm: margin,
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

function escapeHtml(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeImageSrc(raw: string | null | undefined): string {
  const clean = String(raw ?? '').trim();
  if (!clean) return '';
  if (
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(clean) ||
    clean.startsWith('https://') ||
    clean.startsWith('http://') ||
    clean === '/images/logo-lbi.svg'
  ) {
    return clean;
  }
  return '';
}

const PM_CLEAN_PRINT_IFRAME_ID = 'mtccore-pm-clean-print-iframe';

/**
 * Mencetak Laporan Preventive Maintenance dalam format bersih A4 Landscape
 * (Margin 1 cm, Fit to Width, Header Logo LBI, kertas putih murni) melalui hidden iframe terisolasi.
 * - Tidak pernah memodifikasi tema (Dark/Light) pada UI aplikasi utama.
 * - Tidak pernah mencetak modal popup, backdrop gelap, sidebar, maupun navbar.
 */
export async function printPmExecutionReportClean(params: {
  payload: PmExecutionReportPayload;
  option: PmPdfExportOption;
  photoMap?: Map<number, string>;
  printedBy?: string;
}): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const { payload, option, photoMap = new Map<number, string>(), printedBy = '-' } = params;
  const withPhoto = option === 'with_photo';
  const logoSrc = sanitizeImageSrc((await loadLbiLogoPngDataUrl()) || '/images/logo-lbi.svg');

  const ddmmyyyy = formatPmDateDDMMYYYY(payload.tanggalIso);
  const wibTime = formatPmTimeWib(payload.submittedAtIso, payload.jamPelaksanaan);
  const techStr = formatPmTechniciansList(payload.technicians);
  const temuanCount = countPmTemuan(payload.items);
  const printTimestamp = formatPmEditedTimestampWib(new Date(getSyncedServerNowMs()).toISOString());
  const auditLine = formatPmEditedAuditLine(payload.editedByName, payload.editedAtIso);
  const filterInfo = `${payload.machineName} · ${payload.frekuensi} · Shift ${payload.shift}${
    payload.isQuickMode ? ' · Mode Cepat' : ''
  }`;

  const summaryHtml = payload.isQuickMode
    ? `<span class="badge-ok">Selesai (Normal)</span> <span class="badge-quick">Mode Cepat</span>`
    : temuanCount > 0
      ? `<span class="badge-ng">${escapeHtml(
          `${temuanCount} Temuan${payload.noWo ? ` (WO: ${payload.noWo})` : ''}`
        )}</span>`
      : `<span class="badge-ok">0 Temuan (Semua Normal)</span>`;

  const bodySectionHtml =
    payload.isQuickMode && payload.items.length === 0
      ? `
        <div class="quick-box">
          <div class="quick-head">
            <span class="badge-quick">Mode Cepat</span>
            <strong>Item checklist PM mesin ini sedang nonaktif.</strong>
          </div>
          <p class="quick-desc">
            Pelaksanaan PM diselesaikan melalui konfirmasi Shift (${escapeHtml(
              String(payload.shift)
            )}) dan Pelaksana (${escapeHtml(techStr)}).
          </p>
          ${
            payload.catatanUmum?.trim()
              ? `<div class="quick-note"><strong>Catatan Singkat:</strong> ${escapeHtml(
                  payload.catatanUmum.trim()
                )}</div>`
              : ''
          }
        </div>
      `
      : `
        <table class="pm-table">
          <thead>
            <tr>
              <th style="width:${withPhoto ? '4%' : '4.5%'};text-align:center;">No</th>
              <th style="width:${withPhoto ? '22.4%' : '28.2%'};text-align:left;">Item Cek</th>
              <th style="width:${withPhoto ? '22.4%' : '28.2%'};text-align:left;">Parameter Standar / Kriteria OK</th>
              <th style="width:${withPhoto ? '11.6%' : '13.4%'};text-align:center;">Aktual</th>
              <th style="width:${withPhoto ? '21.6%' : '25.7%'};text-align:left;">Temuan &amp; Keterangan</th>
              ${withPhoto ? '<th style="width:18%;text-align:center;">Foto</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${payload.items
              .map((item, idx) => {
                const hasTemuan = isPmItemHasTemuan(item);
                const isNg = String(item.status || '').trim().toUpperCase() === 'NG';
                const temuanStr = formatPmChecklistTemuanText(item);
                const aktualStr = formatPmChecklistActualText(item);
                const standarStr = formatPmChecklistStandarText(item);
                const safePhoto = sanitizeImageSrc(photoMap.get(idx) || item.foto_url || '');
                const photoCell = withPhoto
                  ? `<td class="cell-photo">${
                      safePhoto
                        ? `<img src="${escapeHtml(safePhoto)}" alt="Foto item ${idx + 1}" class="photo-1x1" />`
                        : '<span class="muted">-</span>'
                    }</td>`
                  : '';
                return `
                  <tr class="${withPhoto ? 'row-photo' : 'row-auto'}">
                    <td class="cell-no">${idx + 1}</td>
                    <td class="cell-item">${escapeHtml(item.pertanyaan)}</td>
                    <td class="cell-std">${escapeHtml(standarStr)}</td>
                    <td class="cell-aktual ${isNg ? 'is-ng' : 'is-ok'}">${escapeHtml(aktualStr)}</td>
                    <td class="cell-temuan ${
                      temuanStr === '-' ? 'is-dash' : hasTemuan ? 'is-ng' : ''
                    }">${escapeHtml(temuanStr)}</td>
                    ${photoCell}
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      `;

  const htmlDoc = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>Laporan PM - ${escapeHtml(payload.historyCode)} - ${escapeHtml(payload.machineName)}</title>
  <style>
    @page {
      size: A4 landscape;
      margin: 10mm;
      background: #ffffff;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #0f172a;
      font-family: 'Inter', 'Segoe UI', Arial, Helvetica, sans-serif;
      font-size: 11px;
      line-height: 1.35;
    }
    .sheet {
      width: 100%;
      background: #ffffff;
    }
    .doc-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 14px;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 8px;
      margin-bottom: 10px;
    }
    .header-left {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
    }
    .header-logo {
      height: 40px;
      width: auto;
      object-fit: contain;
      display: block;
      flex-shrink: 0;
    }
    .logo-fallback {
      padding: 4px 8px;
      border: 1.5px solid #0f172a;
      font-weight: 700;
      font-size: 11px;
    }
    .doc-title-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .doc-title {
      margin: 0;
      font-size: 14px;
      font-weight: 700;
      color: #000000;
      letter-spacing: -0.01em;
    }
    .form-code {
      padding: 2px 6px;
      border: 1px solid #475569;
      border-radius: 4px;
      background: #f1f5f9;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 10.5px;
      font-weight: 700;
      color: #000000;
    }
    .doc-subtitle {
      margin: 2px 0 0;
      font-size: 9.5px;
      color: #334155;
    }
    .header-right {
      text-align: right;
      font-size: 9.5px;
      line-height: 1.4;
      color: #0f172a;
      flex-shrink: 0;
    }
    .header-right .lbl {
      color: #475569;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      border-radius: 6px;
      padding: 8px 10px;
      margin-bottom: 10px;
      font-size: 10.5px;
    }
    .meta-col > div {
      margin-bottom: 3px;
    }
    .meta-col > div:last-child {
      margin-bottom: 0;
    }
    .meta-lbl {
      font-weight: 700;
      color: #475569;
    }
    .audit-bar {
      margin: -4px 0 10px;
      padding: 4px 8px;
      border-left: 3px solid #64748b;
      background: #f8fafc;
      font-size: 9.5px;
      font-style: italic;
      color: #475569;
    }
    .badge-ok {
      font-weight: 700;
      color: #047857;
    }
    .badge-ng {
      font-weight: 700;
      color: #b91c1c;
    }
    .badge-quick {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 4px;
      background: #e0f2fe;
      border: 1px solid #7dd3fc;
      color: #075985;
      font-weight: 700;
      font-size: 9.5px;
    }
    .quick-box {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 12px;
      background: #ffffff;
    }
    .quick-head {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 6px;
    }
    .quick-desc {
      margin: 0;
      color: #334155;
    }
    .quick-note {
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px solid #e2e8f0;
    }
    .pm-table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      font-size: 10.5px;
      color: #0f172a;
    }
    .pm-table thead {
      display: table-header-group;
    }
    .pm-table th {
      background: #0f172a;
      color: #ffffff;
      border: 1px solid #64748b;
      padding: 6px;
      font-weight: 700;
      vertical-align: middle;
    }
    .pm-table tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .pm-table td {
      border: 1px solid #94a3b8;
      padding: 5px 6px;
      vertical-align: middle;
      word-wrap: break-word;
      overflow-wrap: break-word;
    }
    .row-photo {
      height: 50mm;
      min-height: 50mm;
    }
    .row-auto {
      height: auto;
    }
    .cell-no {
      text-align: center;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    .cell-item {
      font-weight: 600;
    }
    .cell-std {
      color: #334155;
    }
    .cell-aktual {
      text-align: center;
      font-weight: 700;
    }
    .cell-aktual.is-ok {
      color: #065f46;
    }
    .cell-aktual.is-ng {
      color: #b91c1c;
      background: #fef2f2;
    }
    .cell-temuan.is-dash {
      text-align: center;
      color: #64748b;
    }
    .cell-temuan.is-ng {
      color: #b91c1c;
      background: #fef2f2;
      font-weight: 600;
    }
    .cell-photo {
      padding: 3px !important;
      text-align: center;
    }
    .photo-1x1 {
      width: 44mm;
      height: 44mm;
      aspect-ratio: 1 / 1;
      object-fit: cover;
      display: block;
      margin: 0 auto;
      border: 1px solid #cbd5e1;
    }
    .muted {
      color: #94a3b8;
      font-style: italic;
    }
    .general-note {
      margin-top: 10px;
      padding: 7px 10px;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      background: #f8fafc;
      font-size: 10px;
      break-inside: avoid;
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="doc-header">
      <div class="header-left">
        ${
          logoSrc
            ? `<img src="${escapeHtml(logoSrc)}" alt="Logo PT LBI" class="header-logo" />`
            : '<div class="logo-fallback">PT LBI</div>'
        }
        <div>
          <div class="doc-title-row">
            <h1 class="doc-title">LAPORAN PREVENTIVE MAINTENANCE</h1>
            <span class="form-code">${escapeHtml(payload.historyCode || 'FR.PMT.PM')}</span>
          </div>
          <p class="doc-subtitle">PT Laukita Bersama Indonesia · Departemen Maintenance &amp; Engineering</p>
        </div>
      </div>
      <div class="header-right">
        <div><span class="lbl">Tgl &amp; Jam Cetak:</span> <strong>${escapeHtml(printTimestamp || '-')}</strong></div>
        <div><span class="lbl">Dicetak Oleh:</span> <strong>${escapeHtml(printedBy)}</strong></div>
        <div><span class="lbl">Filter / Periode:</span> <strong>${escapeHtml(filterInfo)}</strong></div>
      </div>
    </div>

    <div class="meta-grid">
      <div class="meta-col">
        <div><span class="meta-lbl">Mesin / Aset:</span> <strong>${escapeHtml(
          payload.machineName
        )}${payload.assetCode ? ` (${escapeHtml(payload.assetCode)})` : ''}</strong></div>
        <div><span class="meta-lbl">Area / Lokasi:</span> ${escapeHtml(payload.areaLabel || '-')}</div>
      </div>
      <div class="meta-col">
        <div><span class="meta-lbl">Frekuensi PM:</span> <strong>${escapeHtml(payload.frekuensi)}</strong></div>
        <div><span class="meta-lbl">Tanggal &amp; Jam:</span> ${escapeHtml(ddmmyyyy)} • ${escapeHtml(wibTime)}</div>
      </div>
      <div class="meta-col">
        <div><span class="meta-lbl">Teknisi &amp; Shift:</span> ${escapeHtml(techStr)} (Shift ${escapeHtml(
          String(payload.shift)
        )})</div>
        <div><span class="meta-lbl">Ringkasan:</span> ${summaryHtml}</div>
      </div>
    </div>

    ${auditLine ? `<div class="audit-bar">${escapeHtml(auditLine)}</div>` : ''}

    ${bodySectionHtml}

    ${
      !payload.isQuickMode && payload.catatanUmum?.trim()
        ? `<div class="general-note"><strong>Catatan Umum:</strong> ${escapeHtml(payload.catatanUmum.trim())}</div>`
        : ''
    }
  </div>
</body>
</html>`;

  // Bersihkan iframe cetak lama jika masih ada
  const prevIframe = document.getElementById(PM_CLEAN_PRINT_IFRAME_ID);
  if (prevIframe) {
    prevIframe.remove();
  }

  const iframe = document.createElement('iframe');
  iframe.id = PM_CLEAN_PRINT_IFRAME_ID;
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  iframe.style.position = 'fixed';
  iframe.style.left = '-10000px';
  iframe.style.top = '0';
  iframe.style.width = '297mm';
  iframe.style.height = '210mm';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
  const iframeWin = iframe.contentWindow;
  if (!iframeDoc || !iframeWin) {
    iframe.remove();
    throw new Error('Browser tidak mengizinkan iframe cetak.');
  }

  iframeDoc.open();
  iframeDoc.write(htmlDoc);
  iframeDoc.close();

  // Tunggu semua gambar (Logo LBI + foto 1:1) selesai didekode agar tidak blank saat print
  const imgs = Array.from(iframeDoc.images);
  if (imgs.length > 0) {
    await Promise.all(
      imgs.map(
        (img) =>
          new Promise<void>((resolve) => {
            if (img.complete) {
              resolve();
              return;
            }
            const done = () => resolve();
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
            window.setTimeout(done, 4000);
          })
      )
    );
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.setTimeout(() => {
      if (iframe.parentNode) {
        iframe.remove();
      }
    }, 500);
  };

  iframeWin.addEventListener('afterprint', cleanup, { once: true });
  window.setTimeout(cleanup, 120_000);

  iframeWin.focus();
  iframeWin.print();
}
