import * as XLSX from 'xlsx';
import type { Sparepart } from '../hooks/useCmmsQueries';

export interface AccurateParsedRow {
  code: string;
  name: string;
  qty: number;
  unit: string;
  sourceRow: number;
}

export type ReconcileStatus =
  | 'Cocok'
  | 'Lebih di MTC'
  | 'Kurang di MTC'
  | 'Tidak di Master'
  | 'Tidak di Accurate';

export interface AccurateReconcileRow {
  key: string;
  sparepartId: string | null;
  partCode: string;
  skuAccurate: string;
  partName: string;
  rackLocation: string;
  unit: string;
  qtySistem: number;
  qtyAccurate: number;
  selisih: number; // qtySistem - qtyAccurate
  unitPrice: number;
  nilaiSelisih: number;
  status: ReconcileStatus;
}

export function formatRupiah(value: number | null | undefined): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 'Rp 0';
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(num);
}

export function formatQty(value: number | null | undefined): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '0';
  return new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatDateId(iso?: string | null): string {
  if (!iso) return '-';
  const datePart = iso.slice(0, 10);
  const match = datePart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * Mencegah CSV/Excel Formula Injection (`=`, `+`, `-`, `@`, tab/CR) saat ekspor sel teks.
 */
export function sanitizeExcelCell(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  if (/^[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

export function exportRowsToExcel(
  rows: Array<Record<string, unknown>>,
  sheetName: string,
  fileName: string
): void {
  const safeRows = rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      out[k] = sanitizeExcelCell(v);
    }
    return out;
  });
  const ws = XLSX.utils.json_to_sheet(safeRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

/**
 * Parsing angka fleksibel untuk format angka Indonesia (`1.250,50`) maupun internasional (`1,250.50`).
 */
export function parseFlexibleNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (!s) return null;
  s = s.replace(/^Rp\.?\s*/i, '').replace(/\s+/g, '');
  if (!/^-?[\d.,]+$/.test(s)) return null;

  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    // Separator terakhir dianggap desimal
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = s.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      s = `${parts[0]}.${parts[1]}`;
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasDot) {
    const parts = s.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      s = s.replace(/\./g, '');
    }
  }

  const parsed = Number(s);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeHeader(h: unknown): string {
  return String(h ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function findHeaderColumn(headers: string[], patterns: RegExp[]): number {
  for (const pat of patterns) {
    const idx = headers.findIndex((h) => pat.test(h));
    if (idx >= 0) return idx;
  }
  return -1;
}

async function parseAccurateExcel(file: File): Promise<{
  rows: AccurateParsedRow[];
  warnings: string[];
}> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) {
    return { rows: [], warnings: ['File Excel tidak memiliki sheet data.'] };
  }

  const sheet = wb.Sheets[firstSheet];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  const warnings: string[] = [];

  const codePatterns = [
    /^(kode sku|sku|id accurate|kode accurate|no barang|nomor barang|item no|item code|kode barang|kode item|part code)$/,
    /(kode sku|sku|accurate|no barang|kode barang|item no|part code)/,
  ];
  const namePatterns = [
    /^(nama barang|nama sparepart|deskripsi|description|item name|nama item)$/,
    /(nama barang|nama sparepart|deskripsi|description|nama item)/,
  ];
  const qtyPatterns = [
    /^(kuantitas|qty|quantity|stok akhir|saldo akhir|stok|jumlah|on hand|qty akhir)$/,
    /(kuantitas|qty|quantity|stok akhir|saldo akhir|stok|jumlah)/,
  ];
  const unitPatterns = [/^(satuan|unit|uom)$/, /(satuan|unit|uom)/];

  let headerRowIdx = -1;
  let colCode = -1;
  let colName = -1;
  let colQty = -1;
  let colUnit = -1;

  for (let i = 0; i < Math.min(matrix.length, 30); i++) {
    const normalized = (matrix[i] || []).map(normalizeHeader);
    const c = findHeaderColumn(normalized, codePatterns);
    const q = findHeaderColumn(normalized, qtyPatterns);
    if (c >= 0 && q >= 0) {
      headerRowIdx = i;
      colCode = c;
      colQty = q;
      colName = findHeaderColumn(normalized, namePatterns);
      colUnit = findHeaderColumn(normalized, unitPatterns);
      break;
    }
  }

  if (headerRowIdx < 0) {
    warnings.push(
      'Header standar Accurate tidak terdeteksi otomatis; memakai fallback kolom A (Kode), B (Nama), C (Qty).'
    );
    headerRowIdx = 0;
    colCode = 0;
    colName = 1;
    colQty = 2;
    colUnit = 3;
  }

  const rows: AccurateParsedRow[] = [];
  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const line = matrix[r] || [];
    const rawCode = String(line[colCode] ?? '').trim();
    const rawName = colName >= 0 ? String(line[colName] ?? '').trim() : '';
    const qtyNum = parseFlexibleNumber(line[colQty]);

    if (!rawCode || qtyNum === null) continue;
    if (/^(total|grand total|subtotal|jumlah)/i.test(rawCode)) continue;

    rows.push({
      code: rawCode,
      name: rawName,
      qty: qtyNum,
      unit: colUnit >= 0 ? String(line[colUnit] ?? '').trim() : '',
      sourceRow: r + 1,
    });
  }

  if (rows.length === 0) {
    warnings.push('Tidak ada baris stok valid yang terbaca dari file Excel.');
  }

  return { rows, warnings };
}

interface PdfTextToken {
  str: string;
  x: number;
  y: number;
}

async function parseAccuratePdf(file: File): Promise<{
  rows: AccurateParsedRow[];
  warnings: string[];
}> {
  const warnings: string[] = [];
  const rows: AccurateParsedRow[] = [];

  const pdfjs = await import('pdfjs-dist');
  const workerUrlMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrlMod.default;

  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data });
  const pdf = await loadingTask.promise;

  let globalLineIdx = 0;

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const tokens: PdfTextToken[] = [];

    for (const item of content.items) {
      if ('str' in item && item.str.trim() !== '') {
        const transform = item.transform as number[];
        tokens.push({
          str: item.str.trim(),
          x: transform[4] ?? 0,
          y: transform[5] ?? 0,
        });
      }
    }

    // Kelompokkan token berdasarkan baris Y (toleransi 3.5 pt), lalu urutkan X dari kiri ke kanan
    tokens.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: PdfTextToken[][] = [];
    for (const tok of tokens) {
      const lastLine = lines[lines.length - 1];
      if (lastLine && Math.abs(lastLine[0].y - tok.y) <= 3.5) {
        lastLine.push(tok);
      } else {
        lines.push([tok]);
      }
    }

    for (const lineTokens of lines) {
      globalLineIdx += 1;
      lineTokens.sort((a, b) => a.x - b.x);
      const parts = lineTokens.map((t) => t.str).filter(Boolean);
      if (parts.length < 2) continue;

      const fullLine = parts.join(' ');
      if (/^(kode|no\.?\s*barang|item\s*no|halaman|page|total|grand\s*total|pt\s+laukita|daftar\s+barang)/i.test(fullLine)) {
        continue;
      }

      // Cari token pertama berbentuk kode barang/SKU (kombinasi huruf/angka/strip/titik, min 3 karakter, mengandung angka)
      const codeIdx = parts.findIndex(
        (p) => /^[A-Za-z0-9][A-Za-z0-9._/-]{2,31}$/.test(p) && /\d/.test(p) && !/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(p)
      );
      if (codeIdx < 0) continue;

      // Cari angka kuantitas (biasanya token numerik setelah kode barang; jika ada angka nilai rupiah di kanan, qty biasanya angka pertama setelah nama/satuan)
      const numericIndices: number[] = [];
      for (let i = codeIdx + 1; i < parts.length; i++) {
        const n = parseFlexibleNumber(parts[i]);
        if (n !== null) {
          numericIndices.push(i);
        }
      }
      if (numericIndices.length === 0) continue;

      // Di laporan Accurate standar: [Kode] [Nama Barang] [Kuantitas] [Satuan] [Nilai] atau [Kode] [Nama Barang] [Satuan] [Kuantitas]
      const qtyTokenIdx = numericIndices[0];
      const qtyVal = parseFlexibleNumber(parts[qtyTokenIdx]);
      if (qtyVal === null) continue;

      const nameTokens = parts.slice(codeIdx + 1, qtyTokenIdx);
      let unit = '';
      if (qtyTokenIdx + 1 < parts.length && parseFlexibleNumber(parts[qtyTokenIdx + 1]) === null) {
        const candidateUnit = parts[qtyTokenIdx + 1];
        if (candidateUnit.length <= 12 && /^[A-Za-z0-9/.-]+$/.test(candidateUnit)) {
          unit = candidateUnit;
        }
      } else if (nameTokens.length > 1) {
        const tail = nameTokens[nameTokens.length - 1];
        if (/^(pcs|unit|set|box|pack|roll|meter|m|kg|liter|ltr|btl|kaleng|lembar|lbr|batang|btg|lot)$/i.test(tail)) {
          unit = nameTokens.pop() || '';
        }
      }

      rows.push({
        code: parts[codeIdx],
        name: nameTokens.join(' ').trim(),
        qty: qtyVal,
        unit,
        sourceRow: globalLineIdx,
      });
    }
  }

  if (rows.length === 0) {
    warnings.push(
      'Tidak ditemukan baris kode barang & kuantitas pada PDF. Pastikan PDF adalah ekspor teks asli dari Accurate (bukan hasil scan gambar).'
    );
  }

  return { rows, warnings };
}

const MAX_ACCURATE_FILE_BYTES = 15 * 1024 * 1024; // 15 MB

export async function parseAccurateFile(file: File): Promise<{
  rows: AccurateParsedRow[];
  warnings: string[];
  sourceType: 'xlsx' | 'pdf';
}> {
  if (file.size > MAX_ACCURATE_FILE_BYTES) {
    throw new Error('Ukuran file melebihi batas maksimal 15 MB.');
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf')) {
    const res = await parseAccuratePdf(file);
    return { ...res, sourceType: 'pdf' };
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
    const res = await parseAccurateExcel(file);
    return { ...res, sourceType: 'xlsx' };
  }
  throw new Error('Format file tidak didukung. Gunakan file .xlsx, .xls, .csv, atau .pdf dari Accurate.');
}

function normKey(s?: string | null): string {
  return String(s || '')
    .trim()
    .toUpperCase();
}

export function reconcileWithMaster(
  accurateRows: AccurateParsedRow[],
  spareparts: Sparepart[]
): AccurateReconcileRow[] {
  const activeParts = spareparts.filter((p) => (p.status || 'Aktif') === 'Aktif' && p.lacak_stok !== false);

  const bySku = new Map<string, Sparepart>();
  const byPartCode = new Map<string, Sparepart>();
  const byIdItem = new Map<string, Sparepart>();

  for (const p of activeParts) {
    if (p.kode_sku_accurate?.trim()) bySku.set(normKey(p.kode_sku_accurate), p);
    if (p.part_code?.trim()) byPartCode.set(normKey(p.part_code), p);
    if (p.id_item?.trim()) byIdItem.set(normKey(p.id_item), p);
  }

  // Agregasikan jika ada kode duplikat di file Accurate (mis. multi-gudang dalam 1 ekspor)
  const accMap = new Map<string, { code: string; name: string; unit: string; qty: number }>();
  for (const r of accurateRows) {
    const k = normKey(r.code);
    if (!k) continue;
    const prev = accMap.get(k);
    if (prev) {
      prev.qty = Math.round((prev.qty + r.qty) * 100) / 100;
      if (!prev.name && r.name) prev.name = r.name;
    } else {
      accMap.set(k, { code: r.code, name: r.name, unit: r.unit, qty: r.qty });
    }
  }

  const matchedPartIds = new Set<string>();
  const result: AccurateReconcileRow[] = [];

  for (const [key, acc] of accMap.entries()) {
    const matched = bySku.get(key) || byPartCode.get(key) || byIdItem.get(key) || null;
    if (matched) {
      matchedPartIds.add(matched.id);
      const qtySistem = Number(matched.current_stock || 0);
      const selisih = Math.round((qtySistem - acc.qty) * 100) / 100;
      const price = Number(matched.harga_valid || matched.unit_price || matched.harga_po_terakhir || 0);
      const status: ReconcileStatus =
        selisih === 0 ? 'Cocok' : selisih > 0 ? 'Lebih di MTC' : 'Kurang di MTC';

      result.push({
        key: matched.id,
        sparepartId: matched.id,
        partCode: matched.part_code,
        skuAccurate: matched.kode_sku_accurate || acc.code,
        partName: matched.part_name,
        rackLocation: matched.rack_location || '-',
        unit: matched.unit || acc.unit || 'pcs',
        qtySistem,
        qtyAccurate: acc.qty,
        selisih,
        unitPrice: price,
        nilaiSelisih: Math.round(selisih * price),
        status,
      });
    } else {
      result.push({
        key: `unmatched-${key}`,
        sparepartId: null,
        partCode: '-',
        skuAccurate: acc.code,
        partName: acc.name || '(Tidak terdaftar di Master MTC)',
        rackLocation: '-',
        unit: acc.unit || 'pcs',
        qtySistem: 0,
        qtyAccurate: acc.qty,
        selisih: Math.round(-acc.qty * 100) / 100,
        unitPrice: 0,
        nilaiSelisih: 0,
        status: 'Tidak di Master',
      });
    }
  }

  // Tambahkan item Master MTC yang punya stok > 0 atau SKU Accurate tetapi tidak muncul di file Accurate
  for (const p of activeParts) {
    if (matchedPartIds.has(p.id)) continue;
    const qtySistem = Number(p.current_stock || 0);
    if (qtySistem === 0 && !p.kode_sku_accurate?.trim()) continue;
    const price = Number(p.harga_valid || p.unit_price || p.harga_po_terakhir || 0);

    result.push({
      key: `mtc-only-${p.id}`,
      sparepartId: p.id,
      partCode: p.part_code,
      skuAccurate: p.kode_sku_accurate || '-',
      partName: p.part_name,
      rackLocation: p.rack_location || '-',
      unit: p.unit || 'pcs',
      qtySistem,
      qtyAccurate: 0,
      selisih: qtySistem,
      unitPrice: price,
      nilaiSelisih: Math.round(qtySistem * price),
      status: 'Tidak di Accurate',
    });
  }

  const orderRank: Record<ReconcileStatus, number> = {
    'Kurang di MTC': 1,
    'Lebih di MTC': 2,
    'Tidak di Master': 3,
    'Tidak di Accurate': 4,
    Cocok: 5,
  };

  result.sort((a, b) => orderRank[a.status] - orderRank[b.status] || Math.abs(b.selisih) - Math.abs(a.selisih));
  return result;
}
