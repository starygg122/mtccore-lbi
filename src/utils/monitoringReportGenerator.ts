import { supabase } from '../lib/supabase';
import { formatWibTime } from '../hooks/useServerTime';
import type { MonitoringItem, MonitoringReportGroup } from '../hooks/useMonitoringQueries';
import {
  DEFAULT_ESCALATION_MESSAGE,
  DEFAULT_WA_ESCALATION_CONTACTS,
  formatAbnormalWaTags,
  type MonitoringWaSettings,
} from '../config/monitoringReportConfig';

export type MonitoringAbnormalStatus = 'NORMAL' | 'ABNORMAL' | 'OFF';
export type MonitoringManualStatus = 'NORMAL' | 'ABNORMAL';

export interface MonitoringReportItem {
  itemId: string;
  code: string;
  name: string;
  groupName: string;
  subGroup?: string;
  category: 'suhu' | 'energi';
  areaZone?: 'Area Luar' | 'Area Dalam';
  unit: string;
  minVal: number | null;
  maxVal: number | null;
  value: string | number | null;
  valueText: string | null;
  isOff: boolean;
  status: MonitoringAbnormalStatus;
  manualStatus?: MonitoringManualStatus | null;
  catatan: string;
  photoUrl: string | null;
  photoPath: string | null;
  sortOrder?: number;
}

export interface MonitoringReportPayload {
  logDate: string; // YYYY-MM-DD
  shift: number;
  batchCode?: string | null;
  mode?: 'Normal' | 'Test';
  picNames: string[];
  monitoringStartedAt: string | null;
  monitoringSubmittedAt: string;
  items: MonitoringReportItem[];
}

export interface GeneratedMonitoringPdfResult {
  blob: Blob;
  fileName: string;
  waText: string;
  normalCount: number;
  abnormalCount: number;
  offCount: number;
}

export interface HybridShareResult {
  method: 'native' | 'desktop';
  copied: boolean;
  aborted: boolean;
}

interface CompressedPhotoAsset {
  dataUrl: string;
  width: number;
  height: number;
}

const MAX_PDF_PHOTO_PX = 900;
const PDF_PHOTO_JPEG_QUALITY = 0.8;
const PHOTO_PRELOAD_CONCURRENCY = 6;

/**
 * Mengecek apakah titik monitoring memiliki standar batas min/max di master data.
 */
export function hasItemThreshold(
  item: Pick<MonitoringItem, 'tipe_input' | 'min_val' | 'max_val'>
): boolean {
  return item.tipe_input === 'angka' && (item.min_val !== null || item.max_val !== null);
}

/**
 * Menentukan status NORMAL / ABNORMAL / OFF berdasarkan standar min/max di master data,
 * atau pilihan manual (default NORMAL) apabila item belum memiliki batas min/max.
 */
export function resolveMonitoringAbnormalStatus(
  item: Pick<MonitoringItem, 'tipe_input' | 'min_val' | 'max_val'>,
  rawValue: string | number | null | undefined,
  isOff: boolean,
  manualStatus?: MonitoringManualStatus | null
): MonitoringAbnormalStatus {
  if (isOff) return 'OFF';

  if (hasItemThreshold(item)) {
    const str = rawValue === null || rawValue === undefined ? '' : String(rawValue).trim();
    if (!str) return 'NORMAL';
    const num = Number(str.replace(',', '.'));
    if (!Number.isFinite(num)) return 'NORMAL';
    if (item.min_val !== null && num < Number(item.min_val)) return 'ABNORMAL';
    if (item.max_val !== null && num > Number(item.max_val)) return 'ABNORMAL';
    return 'NORMAL';
  }

  return manualStatus === 'ABNORMAL' ? 'ABNORMAL' : 'NORMAL';
}

export function formatDateDDMMYYYY(isoDate: string): string {
  const clean = String(isoDate || '').slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean || '-';
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

export function formatDateYYYYMMDD(isoDate: string): string {
  const clean = String(isoDate || '').slice(0, 10);
  return clean.replace(/[^0-9]/g, '') || '00000000';
}

export function formatIsoToWibHHMM(isoTimestamp: string): string {
  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) return '--:--';
  return formatWibTime(ms, false);
}

/**
 * Menghitung rentang waktu monitoring gabungan lintas perangkat:
 * - `monitoringStartedAt` = timestamp paling awal (`MIN(started_at)`)
 * - `monitoringSubmittedAt` = timestamp paling akhir (`MAX(submitted_at)`)
 */
export function computeCombinedMonitoringTimestamps(params: {
  startedCandidates: Array<string | null | undefined>;
  submittedCandidates: Array<string | null | undefined>;
  fallbackSubmittedAt: string;
}): { monitoringStartedAt: string | null; monitoringSubmittedAt: string } {
  let minStartMs = Number.POSITIVE_INFINITY;
  let minStartIso: string | null = null;
  for (const raw of params.startedCandidates) {
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms) && ms < minStartMs) {
      minStartMs = ms;
      minStartIso = raw;
    }
  }

  let maxEndMs = Number.NEGATIVE_INFINITY;
  let maxEndIso: string | null = null;
  for (const raw of params.submittedCandidates) {
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms) && ms > maxEndMs) {
      maxEndMs = ms;
      maxEndIso = raw;
    }
  }

  return {
    monitoringStartedAt: minStartIso,
    monitoringSubmittedAt: maxEndIso || params.fallbackSubmittedAt,
  };
}

/**
 * Format rentang waktu monitoring (WIB) untuk PDF & WhatsApp:
 * - Jika durasi >= 1 menit dan jam/menit berbeda: "07:05 - 07:18 WIB"
 * - Jika durasi < 1 menit atau start kosong: "07:18 WIB"
 */
export function formatMonitoringTimeRangeWib(
  startedAtIso: string | null | undefined,
  submittedAtIso: string
): string {
  const endMs = Date.parse(submittedAtIso);
  if (!Number.isFinite(endMs)) return '-';
  const endHHMM = formatWibTime(endMs, false);

  if (!startedAtIso) return `${endHHMM} WIB`;
  const startMs = Date.parse(startedAtIso);
  if (!Number.isFinite(startMs)) return `${endHHMM} WIB`;

  const diffMs = endMs - startMs;
  const startHHMM = formatWibTime(startMs, false);
  if (diffMs < 60_000 || startHHMM === endHHMM) {
    return `${endHHMM} WIB`;
  }
  return `${startHHMM} - ${endHHMM} WIB`;
}

export function formatPicList(
  names: Array<string | null | undefined>,
  fallback = 'Petugas MTC'
): string {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of names) {
    const val = String(raw || '').trim();
    if (!val) continue;
    const key = val.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(val);
  }
  return cleaned.length > 0 ? cleaned.join(', ') : fallback;
}

export function formatActualValueWithUnit(
  item: Pick<MonitoringReportItem, 'isOff' | 'value' | 'valueText' | 'unit'>,
  offLabel: 'off' | 'OFF' = 'off'
): string {
  if (item.isOff) return offLabel;

  const textVal =
    item.valueText !== null && item.valueText !== undefined ? String(item.valueText).trim() : '';
  const numVal =
    item.value !== null && item.value !== undefined ? String(item.value).trim() : '';
  const raw = textVal || numVal;
  if (!raw) return '-';

  const unit = String(item.unit || '').trim();
  if (!unit) return raw;
  if (raw.toLowerCase().endsWith(unit.toLowerCase())) return raw;
  if (unit === '%') return `${raw}%`;
  return `${raw} ${unit}`;
}

export function formatStandardThreshold(
  minVal: number | null,
  maxVal: number | null,
  unit: string
): string {
  const u = String(unit || '').trim();
  const suffix = u ? (u === '%' ? '%' : ` ${u}`) : '';
  if (minVal !== null && maxVal !== null) {
    return `${minVal}-${maxVal}${suffix}`;
  }
  if (minVal !== null) {
    return `>= ${minVal}${suffix}`;
  }
  if (maxVal !== null) {
    return `<= ${maxVal}${suffix}`;
  }
  return 'Manual';
}

export function buildMonitoringPdfFileName(
  payload: Pick<MonitoringReportPayload, 'shift' | 'logDate' | 'monitoringSubmittedAt'>
): string {
  const yyyymmdd = formatDateYYYYMMDD(payload.logDate);
  const hhmm = formatIsoToWibHHMM(payload.monitoringSubmittedAt).replace(':', '');
  return `Rekap_Monitoring_Shift_${payload.shift}_${yyyymmdd}_${hhmm}.pdf`;
}

export function sortMonitoringReportItems(
  items: readonly MonitoringReportItem[]
): MonitoringReportItem[] {
  return [...items].sort((a, b) => {
    const sa = Number.isFinite(a.sortOrder) ? Number(a.sortOrder) : Number.MAX_SAFE_INTEGER;
    const sb = Number.isFinite(b.sortOrder) ? Number(b.sortOrder) : Number.MAX_SAFE_INTEGER;
    if (sa !== sb) return sa - sb;
    return 0;
  });
}

export function resolveItemAreaZone(
  item: Pick<MonitoringReportItem, 'areaZone' | 'category'>
): 'Area Luar' | 'Area Dalam' {
  if (item.areaZone === 'Area Luar' || item.areaZone === 'Area Dalam') {
    return item.areaZone;
  }
  return item.category === 'energi' ? 'Area Luar' : 'Area Dalam';
}

export interface OrderedReportGroupSection {
  groupName: string;
  groupOrder: number;
  items: MonitoringReportItem[];
}

/**
 * Mengelompokkan item laporan berdasarkan Master Grup (`groupName`),
 * mengurutkan grup sesuai `Urutan Shift [X]` pada `monitoring_report_groups`
 * (grup tanpa item pada shift tersebut dilewati agar auto-numbering 1, 2, 3 rapat),
 * dan mengurutkan item di dalam tiap grup sesuai `report_order`.
 */
export function groupAndOrderReportItems(
  items: readonly MonitoringReportItem[],
  shift: number,
  reportGroups?: readonly MonitoringReportGroup[] | null
): {
  sections: OrderedReportGroupSection[];
  orderedFlatItems: MonitoringReportItem[];
} {
  const orderedByReport = sortMonitoringReportItems(items);
  const groupOrderMap = new Map<string, number>();

  if (reportGroups && reportGroups.length > 0) {
    reportGroups.forEach((g) => {
      const key = g.name.trim().toLowerCase();
      if (!key) return;
      const ord =
        shift === 1
          ? g.order_shift_1
          : shift === 2
          ? g.order_shift_2
          : g.order_shift_3;
      groupOrderMap.set(key, Number.isFinite(Number(ord)) ? Number(ord) : 999);
    });
  }

  const buckets = new Map<
    string,
    { groupName: string; minReportOrder: number; items: MonitoringReportItem[] }
  >();

  for (const item of orderedByReport) {
    const gName = (item.groupName || resolveItemAreaZone(item)).trim();
    const key = gName.toLowerCase();
    const itemOrd = Number.isFinite(item.sortOrder) ? Number(item.sortOrder) : 999999;
    const existing = buckets.get(key);
    if (existing) {
      existing.items.push(item);
      if (itemOrd < existing.minReportOrder) existing.minReportOrder = itemOrd;
    } else {
      buckets.set(key, {
        groupName: gName,
        minReportOrder: itemOrd,
        items: [item],
      });
    }
  }

  const sections: OrderedReportGroupSection[] = Array.from(buckets.entries())
    .map(([key, b]) => ({
      groupName: b.groupName,
      groupOrder: groupOrderMap.get(key) ?? 10000 + b.minReportOrder,
      items: sortMonitoringReportItems(b.items),
    }))
    .sort((a, b) => {
      if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
      return a.groupName.localeCompare(b.groupName, 'id');
    });

  const orderedFlatItems = sections.flatMap((s) => s.items);
  return { sections, orderedFlatItems };
}

/**
 * Menghasilkan teks laporan WhatsApp otomatis secara dinamis:
 * - Mengelompokkan seluruh item berdasarkan Master Grup,
 * - Mengurutkan grup sesuai `Urutan Shift [X]` di Master Grup,
 * - Mengurutkan item di dalam tiap grup sesuai `report_order` (tab Semua),
 * - Menerapkan Auto-Numbering (1, 2, 3, ...) rapat hanya untuk grup yang terisi,
 * - Menyertakan rentang waktu gabungan, penanda [ABNORMAL], dan auto-tag WA eskalasi aktif.
 */
export function buildWhatsAppMonitoringText(
  payload: MonitoringReportPayload,
  waSettings?: Pick<MonitoringWaSettings, 'escalation_message' | 'escalation_contacts'> | null,
  reportGroups?: readonly MonitoringReportGroup[] | null
): string {
  const { sections, orderedFlatItems } = groupAndOrderReportItems(
    payload.items,
    payload.shift,
    reportGroups
  );
  const ddmmyyyy = formatDateDDMMYYYY(payload.logDate);
  const timeRangeWib = formatMonitoringTimeRangeWib(
    payload.monitoringStartedAt,
    payload.monitoringSubmittedAt
  );
  const picStr = formatPicList(payload.picNames);

  const lines: string[] = [
    `Monitoring Rutin Shift ${payload.shift}`,
    `Tanggal : ${ddmmyyyy}`,
    `Jam : ${timeRangeWib}`,
    `PIC : ${picStr}`,
    '',
  ];

  // Auto-Numbering 1, 2, 3... rapat hanya untuk grup yang memiliki item terisi di Shift ini
  sections.forEach((sec, idx) => {
    lines.push(`${idx + 1}. ${sec.groupName} :`);
    sec.items.forEach((it) => {
      const valStr = formatActualValueWithUnit(it, 'off');
      const abnormalTag = it.status === 'ABNORMAL' ? ' [ABNORMAL]' : '';
      lines.push(`- ${it.name} = ${valStr}${abnormalTag}`);
    });
    lines.push('');
  });

  const abnormalItems = orderedFlatItems.filter((it) => it.status === 'ABNORMAL');

  if (abnormalItems.length > 0) {
    lines.push(`⚠️ TEMUAN ABNORMAL (${abnormalItems.length} Item):`);
    abnormalItems.forEach((it) => {
      const valStr = formatActualValueWithUnit(it, 'off');
      const stdStr = formatStandardThreshold(it.minVal, it.maxVal, it.unit);
      const noteSuffix = it.catatan.trim() ? ` | Catatan: ${it.catatan.trim()}` : '';
      const zoneLabel = resolveItemAreaZone(it);
      lines.push(
        `- [${zoneLabel}] ${it.groupName} - ${it.name} : ${valStr} (Standar: ${stdStr})${noteSuffix}`
      );
    });
    const escMsg =
      (waSettings?.escalation_message || DEFAULT_ESCALATION_MESSAGE).trim() ||
      DEFAULT_ESCALATION_MESSAGE;
    const contacts = waSettings?.escalation_contacts ?? DEFAULT_WA_ESCALATION_CONTACTS;
    const tagLine = formatAbnormalWaTags(contacts);
    lines.push(tagLine ? `${escMsg} ${tagLine}` : escMsg);
    lines.push('');
  } else {
    lines.push('Status Keseluruhan : Semua Normal');
    lines.push('');
  }

  lines.push('Notes : Foto terlampir di PDF & Di database sistem');

  return lines.join('\n');
}

async function fetchPhotoBlob(
  photoUrl: string | null,
  photoPath: string | null
): Promise<Blob | null> {
  if (photoUrl) {
    try {
      const res = await fetch(photoUrl, { mode: 'cors', cache: 'force-cache' });
      if (res.ok) {
        return await res.blob();
      }
    } catch {
      // Fallback ke Supabase Storage SDK di bawah
    }
  }

  if (photoPath) {
    try {
      const { data, error } = await supabase.storage
        .from('monitoring-photos')
        .download(photoPath);
      if (!error && data) return data;
    } catch {
      return null;
    }
  }

  return null;
}

async function loadAndCompressPhoto(
  photoUrl: string | null,
  photoPath: string | null
): Promise<CompressedPhotoAsset | null> {
  if (!photoUrl && !photoPath) return null;

  const blob = await fetchPhotoBlob(photoUrl, photoPath);
  if (!blob) return null;

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Gagal decode gambar'));
      image.src = objectUrl;
    });

    const natW = img.naturalWidth || img.width || 800;
    const natH = img.naturalHeight || img.height || 800;
    // Render foto sebagai 1:1 (persegi) agar fit sempurna dengan sel kolom Foto 40x40 mm di PDF
    const srcSide = Math.min(natW, natH);
    const sx = Math.round((natW - srcSide) / 2);
    const sy = Math.round((natH - srcSide) / 2);
    const targetSide = Math.max(1, Math.min(MAX_PDF_PHOTO_PX, srcSide));

    const canvas = document.createElement('canvas');
    canvas.width = targetSide;
    canvas.height = targetSide;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetSide, targetSide);
    ctx.drawImage(img, sx, sy, srcSide, srcSide, 0, 0, targetSide, targetSide);

    const dataUrl = canvas.toDataURL('image/jpeg', PDF_PHOTO_JPEG_QUALITY);
    return { dataUrl, width: targetSide, height: targetSide };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function preloadCompressedPhotos(
  items: MonitoringReportItem[],
  onProgress?: (done: number, total: number) => void
): Promise<Map<number, CompressedPhotoAsset>> {
  const result = new Map<number, CompressedPhotoAsset>();
  const targets = items
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => !item.isOff && Boolean(item.photoUrl || item.photoPath));

  const total = targets.length;
  let completed = 0;
  onProgress?.(0, total);
  if (total === 0) return result;

  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      const current = targets[cursor];
      cursor += 1;
      const asset = await loadAndCompressPhoto(current.item.photoUrl, current.item.photoPath);
      if (asset) {
        result.set(current.idx, asset);
      }
      completed += 1;
      onProgress?.(completed, total);
    }
  };

  const workerCount = Math.min(PHOTO_PRELOAD_CONCURRENCY, total);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return result;
}

/**
 * Generate PDF Rekap Monitoring Suhu & Energi (A4 Portrait, satuan mm,
 * margin ramping 10 mm, 5 kolom, minCellHeight 40 mm, aspect-ratio photo fit).
 */
export async function generateMonitoringRekapPdf(
  payload: MonitoringReportPayload,
  onPhotoProgress?: (done: number, total: number) => void,
  waSettings?: Pick<MonitoringWaSettings, 'escalation_message' | 'escalation_contacts'> | null,
  reportGroups?: readonly MonitoringReportGroup[] | null
): Promise<GeneratedMonitoringPdfResult> {
  const { orderedFlatItems: orderedItems } = groupAndOrderReportItems(
    payload.items,
    payload.shift,
    reportGroups
  );
  const [{ jsPDF }, { default: autoTable }, photoMap] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    preloadCompressedPhotos(orderedItems, onPhotoProgress),
  ]);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210 mm
  const marginX = 10;
  const usableWidth = pageWidth - marginX * 2; // 190 mm

  const shiftLabel = String(payload.shift).padStart(2, '0');
  const picStr = formatPicList(payload.picNames);
  const ddmmyyyy = formatDateDDMMYYYY(payload.logDate);
  const timeRangeStr = formatMonitoringTimeRangeWib(
    payload.monitoringStartedAt,
    payload.monitoringSubmittedAt
  );

  let normalCount = 0;
  let abnormalCount = 0;
  let offCount = 0;
  orderedItems.forEach((it) => {
    if (it.status === 'ABNORMAL') abnormalCount += 1;
    else if (it.status === 'OFF') offCount += 1;
    else normalCount += 1;
  });

  // Header Dokumen (Rata Tengah)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Rekap Monitoring Suhu & Energi Shift ${shiftLabel}`,
    pageWidth / 2,
    14,
    { align: 'center' }
  );

  // Garis aksen tipis di bawah judul
  doc.setDrawColor(180, 142, 46);
  doc.setLineWidth(0.45);
  doc.line(marginX, 17, pageWidth - marginX, 17);

  // Metadata Box di bawah judul
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);

  let cursorY = 22.5;
  doc.text(`PIC : ${picStr}`, marginX, cursorY);
  cursorY += 4.8;
  doc.text(`Waktu Monitoring : ${timeRangeStr} | Tanggal : ${ddmmyyyy}`, marginX, cursorY);
  cursorY += 4.8;

  const statusSummaryLine = `Ringkasan Status : ${normalCount} Normal | ${abnormalCount} Abnormal${
    offCount > 0 ? ` | ${offCount} OFF` : ''
  }${payload.mode === 'Test' ? '  [MODE LATIHAN]' : ''}`;

  if (abnormalCount > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(185, 28, 28);
  }
  doc.text(statusSummaryLine, marginX, cursorY);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(30, 41, 59);

  // Siapkan baris 5 kolom berurutan MUTLAK 1..N sesuai sort_order master data
  // Total lebar kolom: 10 + 72 + 32 + 36 + 40 = 190 mm (sel Foto tepat 40x40 mm 1:1)
  const tableBody = orderedItems.map((item, idx) => {
    const zoneLabel = resolveItemAreaZone(item);
    const groupPrefix =
      item.groupName && item.groupName.trim().toLowerCase() !== zoneLabel.toLowerCase()
        ? `[${zoneLabel}] ${item.groupName}`
        : `[${zoneLabel}]`;
    const areaText = `${groupPrefix} - ${item.name}`;
    const actualVal = formatActualValueWithUnit(item, 'OFF');
    const noteText = item.catatan.trim();
    const statusCellText = noteText ? `${item.status}\n${noteText}` : item.status;
    return [String(idx + 1), areaText, actualVal, statusCellText, ''];
  });

  autoTable(doc, {
    startY: cursorY + 4,
    margin: { left: marginX, right: marginX, top: 12, bottom: 13 },
    tableWidth: usableWidth,
    head: [['No', 'Area', 'Nilai Actual', 'Status', 'Foto']],
    body: tableBody,
    theme: 'grid',
    rowPageBreak: 'avoid',
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: 2,
      valign: 'middle',
      textColor: [15, 23, 42],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [248, 250, 252],
      fontStyle: 'bold',
      fontSize: 8.5,
      halign: 'center',
      minCellHeight: 9,
    },
    bodyStyles: {
      minCellHeight: 40, // Wajib 40 mm (4 cm) untuk baris data agar foto terbaca jelas
    },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 72, halign: 'left' },
      2: { cellWidth: 32, halign: 'center', fontStyle: 'bold' },
      3: { cellWidth: 36, halign: 'center' },
      4: { cellWidth: 40, halign: 'center' },
    },
    didParseCell: (hookData) => {
      if (hookData.section !== 'body') return;
      const item = orderedItems[hookData.row.index];
      if (!item) return;

      if (item.status === 'ABNORMAL') {
        hookData.cell.styles.fillColor =
          hookData.column.index === 3 ? [254, 215, 215] : [254, 242, 242];
        if (hookData.column.index === 3 || hookData.column.index === 2) {
          hookData.cell.styles.textColor = [185, 28, 28];
          hookData.cell.styles.fontStyle = 'bold';
        }
      } else if (item.status === 'OFF') {
        hookData.cell.styles.fillColor = [244, 244, 245];
        hookData.cell.styles.textColor = [100, 116, 139];
      } else if (hookData.column.index === 3) {
        hookData.cell.styles.textColor = [21, 128, 61];
        hookData.cell.styles.fontStyle = 'bold';
      }
    },
    didDrawCell: (hookData) => {
      if (hookData.section !== 'body' || hookData.column.index !== 4) return;
      const item = orderedItems[hookData.row.index];
      if (!item) return;

      const { x, y, width, height } = hookData.cell;
      const photo = photoMap.get(hookData.row.index);

      if (photo) {
        const pad = 2; // 2 mm padding -> kotak foto 36 x 36 mm (1:1) di dalam sel 40 x 40 mm
        const drawSize = Math.max(4, Math.min(width - pad * 2, height - pad * 2));
        const dx = x + (width - drawSize) / 2;
        const dy = y + (height - drawSize) / 2;

        doc.addImage(photo.dataUrl, 'JPEG', dx, dy, drawSize, drawSize, undefined, 'FAST');
      } else {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text(
          item.isOff ? 'Unit OFF' : 'Foto tidak tersedia',
          x + width / 2,
          y + height / 2,
          { align: 'center', baseline: 'middle' }
        );
      }
    },
    didDrawPage: (pageData) => {
      const pageHeight = doc.internal.pageSize.getHeight();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      const footerLeft = `MTCCore LBI • Batch: ${payload.batchCode || '-'} • Dicetak otomatis`;
      doc.text(footerLeft, marginX, pageHeight - 6);
      doc.text(`Halaman ${pageData.pageNumber}`, pageWidth - marginX, pageHeight - 6, {
        align: 'right',
      });
    },
  });

  const blob = doc.output('blob');
  const fileName = buildMonitoringPdfFileName(payload);
  const waText = buildWhatsAppMonitoringText(
    { ...payload, items: orderedItems },
    waSettings,
    reportGroups
  );

  return {
    blob,
    fileName,
    waText,
    normalCount,
    abnormalCount,
    offCount,
  };
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback ke execCommand di bawah
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function triggerPdfDownload(blob: Blob, fileName: string): void {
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
 * Mekanisme Share Hybrid (Mobile Web Share API Level 2 & Desktop Download + wa.me).
 */
export async function shareMonitoringToWhatsApp(params: {
  pdfBlob: Blob;
  fileName: string;
  waText: string;
}): Promise<HybridShareResult> {
  const copied = await copyTextToClipboard(params.waText);
  const pdfFile = new File([params.pdfBlob], params.fileName, {
    type: 'application/pdf',
  });

  const canUseNativeFileShare =
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    typeof navigator.share === 'function' &&
    (() => {
      try {
        return navigator.canShare({ files: [pdfFile] });
      } catch {
        return false;
      }
    })();

  if (canUseNativeFileShare) {
    try {
      await navigator.share({
        title: 'Rekap Monitoring',
        text: params.waText,
        files: [pdfFile],
      });
      return { method: 'native', copied, aborted: false };
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { method: 'native', copied, aborted: true };
      }
      // Jika native share gagal karena izin/runtime browser, jatuh ke fallback desktop
    }
  }

  triggerPdfDownload(params.pdfBlob, params.fileName);
  const waUrl = `https://wa.me/?text=${encodeURIComponent(params.waText)}`;
  window.open(waUrl, '_blank', 'noopener,noreferrer');
  return { method: 'desktop', copied, aborted: false };
}
