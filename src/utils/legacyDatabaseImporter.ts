import * as XLSX from 'xlsx';
import { supabase } from '../lib/supabase';

export type LegacyFileKind = 'cmms_xlsx' | 'gudangku_xlsx' | 'lbi_json';

export interface LegacyDomainPreview {
  id: string;
  label: string;
  description: string;
  rowCount: number;
  selected: boolean;
}

export interface LbiJsonPayload {
  areas?: Record<
    string,
    {
      title?: string;
      shapes?: Array<Record<string, unknown>>;
      rooms?: Array<Record<string, unknown>>;
    }
  >;
  masterLamps?: Array<Record<string, unknown>>;
  layers?: Record<string, Record<string, Array<Record<string, unknown>>>>;
  typography?: Record<string, unknown>;
}

export interface InspectedLegacyFile {
  fileName: string;
  fileSizeBytes: number;
  kind: LegacyFileKind;
  kindLabel: string;
  domains: LegacyDomainPreview[];
  workbook?: XLSX.WorkBook;
  lbiPayload?: LbiJsonPayload;
}

export interface ImportProgressEvent {
  domainId: string;
  stepLabel: string;
  completedSteps: number;
  totalSteps: number;
  rowsProcessed: number;
}

export interface ImportDomainResult {
  domainId: string;
  label: string;
  insertedOrUpdated: number;
  status: 'ok' | 'skipped' | 'error';
  detail: string;
}

type RawRow = Record<string, unknown>;

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\0/g, '').trim();
}

function toNum(val: unknown, fallback = 0): number {
  if (val === null || val === undefined || val === '') return fallback;
  const cleaned = typeof val === 'string' ? val.replace(/,/g, '').trim() : val;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const cleaned = typeof val === 'string' ? val.replace(/,/g, '.').trim() : val;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function toBool(val: unknown, fallback = false): boolean {
  if (typeof val === 'boolean') return val;
  const s = cleanStr(val).toLowerCase();
  if (!s) return fallback;
  if (['ya', 'yes', 'true', '1', 'aktif', 'sudah'].includes(s)) return true;
  if (['tidak', 'no', 'false', '0', 'nonaktif', 'belum'].includes(s)) return false;
  return fallback;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseExcelDate(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    const ms = Math.round((val - 25569) * 86400 * 1000);
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
    }
  }
  const s = cleanStr(val);
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${pad2(Number(dmy[2]))}-${pad2(Number(dmy[1]))}`;
  }
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }
  return null;
}

function parseExcelTimestamp(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    const ms = Math.round((val - 25569) * 86400 * 1000);
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}+07:00`;
    }
  }
  const s = cleanStr(val);
  if (!s) return null;
  const dmyTime = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (dmyTime) {
    return `${dmyTime[3]}-${pad2(Number(dmyTime[2]))}-${pad2(Number(dmyTime[1]))}T${pad2(Number(dmyTime[4] || 0))}:${pad2(Number(dmyTime[5] || 0))}:${pad2(Number(dmyTime[6] || 0))}+07:00`;
  }
  const ymdTime = s.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s](\d{2}:\d{2}(?::\d{2})?))?/);
  if (ymdTime) {
    const t = ymdTime[2] ? (ymdTime[2].length === 5 ? `${ymdTime[2]}:00` : ymdTime[2]) : '00:00:00';
    return `${ymdTime[1]}T${t}+07:00`;
  }
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString();
  return null;
}

function parseExcelTime(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    const totalSec = Math.round((val % 1) * 86400);
    const hh = Math.floor(totalSec / 3600) % 24;
    const mm = Math.floor((totalSec % 3600) / 60);
    const ss = totalSec % 60;
    return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
  }
  const m = cleanStr(val).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    return `${pad2(Number(m[1]) % 24)}:${pad2(Number(m[2]) % 60)}:${pad2(Number(m[3] || 0) % 60)}`;
  }
  return null;
}

function sheetRows(wb: XLSX.WorkBook, name: string): RawRow[] {
  const ws = wb.Sheets[name];
  if (!ws) return [];
  return XLSX.utils.sheet_to_json<RawRow>(ws, { defval: '' });
}

function normalizeAssetDivisi(raw: unknown, lokasiRaw = ''): 'Mesin Produksi' | 'Facility' | 'Utility' {
  const s = cleanStr(raw).toLowerCase();
  const l = cleanStr(lokasiRaw).toLowerCase();
  if (s === 'facility' || l.includes('fac')) return 'Facility';
  if (s === 'utility' || l.includes('utl') || l.includes('kompresor')) return 'Utility';
  if (s.includes('produksi') || s.includes('mesin')) return 'Mesin Produksi';
  return l.includes('fac') ? 'Facility' : 'Mesin Produksi';
}

function normalizeAssetGedung(
  gedungOrArea: unknown,
  lokasiRaw = ''
): 'LBI 1' | 'LBI 2 - Mandu' | 'LBI 2 - Seaweed' {
  const g = cleanStr(gedungOrArea).toLowerCase();
  const l = cleanStr(lokasiRaw).toLowerCase();
  if (g.includes('seaweed') || l.includes('seaweed')) return 'LBI 2 - Seaweed';
  if (g.includes('mandu') || l.includes('lbi 2') || g.includes('lbi 2')) return 'LBI 2 - Mandu';
  return 'LBI 1';
}

function normalizeAssetLokasi(
  lokasiRaw: unknown,
  divisi: 'Mesin Produksi' | 'Facility' | 'Utility',
  gedungArea: 'LBI 1' | 'LBI 2 - Mandu' | 'LBI 2 - Seaweed'
): 'Mesin LBI 1' | 'Mesin LBI 2' | 'Fac & Utl LBI 1' | 'Fac & Utl LBI 2' {
  const l = cleanStr(lokasiRaw);
  if (
    l === 'Mesin LBI 1' ||
    l === 'Mesin LBI 2' ||
    l === 'Fac & Utl LBI 1' ||
    l === 'Fac & Utl LBI 2'
  ) {
    return l;
  }
  const isLbi2 = gedungArea.startsWith('LBI 2');
  const isFacUtl = divisi === 'Facility' || divisi === 'Utility';
  if (isLbi2 && isFacUtl) return 'Fac & Utl LBI 2';
  if (isLbi2) return 'Mesin LBI 2';
  if (isFacUtl) return 'Fac & Utl LBI 1';
  return 'Mesin LBI 1';
}

function normalizeAssetStatus(raw: unknown): string {
  const s = cleanStr(raw).toLowerCase();
  if (!s || s === 'aktif' || s === 'active' || s === 'running' || s === 'operasional') {
    return 'Operasional';
  }
  if (s.includes('maint') || s.includes('perbaik')) return 'Maintenance';
  if (s.includes('break') || s.includes('rusak') || s.includes('stop')) return 'Breakdown';
  if (s.includes('nonaktif') || s.includes('dispos') || s.includes('standby')) return 'Standby';
  return 'Operasional';
}

function normalizeIssueStatus(raw: unknown): 'Baru' | 'Tim dikerahkan & Jadi WO' | 'Ditutup' {
  const s = cleanStr(raw).toLowerCase();
  if (s === 'ditutup' || s === 'selesai') return 'Ditutup';
  if (s.includes('wo') || s === 'diproses' || s.includes('kerah')) return 'Tim dikerahkan & Jadi WO';
  return 'Baru';
}

function normalizeIssueDepartemen(raw: unknown): 'Produksi' | 'Warehouse' | 'QC' | 'Maintenance' | 'Lainnya' {
  const s = cleanStr(raw).toLowerCase();
  if (s.includes('ware') || s.includes('gudang') || s === 'wh') return 'Warehouse';
  if (s.includes('qc') || s.includes('quality')) return 'QC';
  if (s.includes('mtc') || s.includes('maint')) return 'Maintenance';
  if (s.includes('prod')) return 'Produksi';
  return 'Lainnya';
}

function normalizeKritikalitas(raw: unknown): 'Low' | 'Medium' | 'High' | 'Critical' {
  const s = cleanStr(raw).toLowerCase();
  if (s === 'a' || s === 'critical' || s === 'kritis') return 'Critical';
  if (s === 'b' || s === 'high' || s === 'tinggi') return 'High';
  if (s === 'low' || s === 'rendah' || s === 'd') return 'Low';
  return 'Medium';
}

function normalizeSparepartJenis(raw: unknown): 'Sparepart' | 'Consumable' | 'Tool' | 'Jasa' | 'Project' {
  const s = cleanStr(raw).toLowerCase();
  if (s.includes('consum')) return 'Consumable';
  if (s.includes('tool') || s.includes('alat')) return 'Tool';
  if (s.includes('jasa') || s.includes('service')) return 'Jasa';
  if (s.includes('project') || s.includes('sumur')) return 'Project';
  return 'Sparepart';
}

function normalizePmFrekuensi(raw: unknown): 'Harian' | 'Mingguan' | 'Bulanan' | 'Triwulan' | 'Tahunan' {
  const s = cleanStr(raw).toLowerCase();
  if (s.includes('hari')) return 'Harian';
  if (s.includes('minggu')) return 'Mingguan';
  if (s.includes('triwulan') || s.includes('3 bulan') || s.includes('kuartal')) return 'Triwulan';
  if (s.includes('tahun')) return 'Tahunan';
  return 'Bulanan';
}

function normalizePmHasil(raw: unknown): 'Normal' | 'Ada Temuan NG' | 'Perlu Tindak Lanjut' {
  const s = cleanStr(raw).toLowerCase();
  if (s.includes('ng') || s.includes('temuan') || s.includes('rusak')) return 'Ada Temuan NG';
  if (s.includes('tindak') || s.includes('lanjut')) return 'Perlu Tindak Lanjut';
  return 'Normal';
}

function normalizeShiftInt(raw: unknown): 1 | 2 | 3 {
  const s = cleanStr(raw).toLowerCase();
  if (s === '1' || s === 's1' || s.includes('pagi') || s.includes('shift 1')) return 1;
  if (s === '2' || s === 's2' || s.includes('siang') || s.includes('sore') || s.includes('shift 2')) return 2;
  if (s === '3' || s === 's3' || s.includes('malam') || s.includes('shift 3')) return 3;
  return 1;
}

function normalizeWoStatus(raw: unknown): string {
  const valid = ['Approval', 'Open', 'In Progress', 'Waiting Part', 'Kurang TTD', 'Done', 'Verified', 'Cancelled'];
  const s = cleanStr(raw);
  const found = valid.find((v) => v.toLowerCase() === s.toLowerCase());
  if (found) return found;
  if (s.toLowerCase().includes('verif')) return 'Verified';
  if (s.toLowerCase().includes('cancel') || s.toLowerCase().includes('batal')) return 'Cancelled';
  if (s.toLowerCase().includes('done') || s.toLowerCase().includes('selesai')) return 'Done';
  return 'Open';
}

function normalizeWoPriority(raw: unknown): 'Low' | 'Medium' | 'High' | 'Critical' {
  const s = cleanStr(raw).toLowerCase();
  if (s === 'low') return 'Low';
  if (s === 'high') return 'High';
  if (s === 'critical') return 'Critical';
  return 'Medium';
}

function normalizePrStatus(raw: unknown, batal = false): string {
  if (batal) return 'Dibatalkan';
  const s = cleanStr(raw).toLowerCase();
  if (s.includes('batal')) return 'Dibatalkan';
  if (s === 'diterima' || s === 'sudah po' || s === 'selesai po' || s === 'full po') return 'Selesai PO';
  if (s.includes('sebagian') || s.includes('partial')) return 'Sebagian PO';
  if (s.includes('acc')) return 'Menunggu acc';
  return 'Menunggu PO';
}

function normalizePoStatus(raw: unknown, ditutup = false, sisaQty = 0): string {
  if (ditutup) return 'Ditutup';
  const s = cleanStr(raw).toLowerCase();
  if (s === 'diterima' || s === 'tidak dilacak') return 'Diterima';
  if (s === 'sebagian') return 'Sebagian';
  if (s === 'ditutup') return 'Ditutup';
  if (sisaQty <= 0 && s !== 'belum diterima') return 'Diterima';
  return 'Belum diterima';
}

function normalizeTxType(raw: unknown, masuk = 0, keluar = 0): string {
  const s = cleanStr(raw).toLowerCase();
  if (s === 'saldo awal' || s === 'saldo_awal') return 'SALDO_AWAL';
  if (s === 'masuk_ro' || s.includes('ro')) return 'MASUK_RO';
  if (s === 'keluar' || s === 'out') return 'KELUAR';
  if (s === 'opn' || s.includes('opname')) return 'OPN';
  if (s === 'adj' || s === 'adjust') return 'ADJ';
  if (s === 'retur') return 'RETUR';
  if (s === 'in' || s === 'masuk') return 'IN';
  return keluar > 0 && masuk <= 0 ? 'KELUAR' : 'IN';
}

async function upsertChunks(
  table: string,
  rows: Array<Record<string, unknown>>,
  onConflict: string,
  chunkSize = 100
): Promise<number> {
  if (!rows.length) return 0;
  let total = 0;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase.from(table).upsert(chunk, {
      onConflict,
      ignoreDuplicates: true,
    });
    if (error) {
      throw new Error(`[${table}] ${error.message}`);
    }
    total += chunk.length;
  }
  return total;
}

async function insertChunks(
  table: string,
  rows: Array<Record<string, unknown>>,
  chunkSize = 100
): Promise<number> {
  if (!rows.length) return 0;
  let total = 0;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase.from(table).insert(chunk);
    if (error) {
      throw new Error(`[${table}] ${error.message}`);
    }
    total += chunk.length;
  }
  return total;
}

export async function inspectLegacyFile(file: File): Promise<InspectedLegacyFile> {
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.json')) {
    const text = await file.text();
    const parsed = JSON.parse(text) as LbiJsonPayload;
    if (!parsed || typeof parsed !== 'object' || !parsed.areas) {
      throw new Error('Format JSON tidak dikenali sebagai lbi_layout_lighting_db.json (property "areas" tidak ditemukan).');
    }
    let shapeCount = 0;
    let roomCount = 0;
    for (const a of Object.values(parsed.areas)) {
      shapeCount += Array.isArray(a.shapes) ? a.shapes.length : 0;
      roomCount += Array.isArray(a.rooms) ? a.rooms.length : 0;
    }
    let layerItems = 0;
    if (parsed.layers) {
      for (const areaMap of Object.values(parsed.layers)) {
        for (const list of Object.values(areaMap)) {
          layerItems += Array.isArray(list) ? list.length : 0;
        }
      }
    }
    const totalRows =
      Object.keys(parsed.areas).length +
      shapeCount +
      roomCount +
      (Array.isArray(parsed.masterLamps) ? parsed.masterLamps.length : 0) +
      layerItems;

    return {
      fileName: file.name,
      fileSizeBytes: file.size,
      kind: 'lbi_json',
      kindLabel: 'Layout LBI Web-CAD (JSON)',
      lbiPayload: parsed,
      domains: [
        {
          id: 'lbi_layout',
          label: 'Denah 3 Area, Partisi CAD, Room Labels & Titik Layer',
          description: `${Object.keys(parsed.areas).length} area · ${shapeCount} shapes · ${roomCount} label · ${layerItems} titik komponen`,
          rowCount: totalRows,
          selected: true,
        },
      ],
    };
  }

  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const names = new Set(wb.SheetNames);

  if (names.has('Master_Mesin') || names.has('PM_Plan')) {
    const cntMasters =
      sheetRows(wb, 'Master_Teknisi').length +
      sheetRows(wb, 'Master_Mesin').length +
      sheetRows(wb, 'Spek_Mesin').length;
    const cntPm =
      sheetRows(wb, 'PM_Alias').length +
      sheetRows(wb, 'PM_Checklist').length +
      sheetRows(wb, 'PM_Checklist_Status').length +
      sheetRows(wb, 'PM_QR_Monitor').length +
      sheetRows(wb, 'PM_Plan').length +
      sheetRows(wb, 'PM_Revisi').length +
      sheetRows(wb, 'PM_History').length;
    const cntOps =
      sheetRows(wb, 'Laporan_Masalah').length +
      sheetRows(wb, 'Work_Order').length +
      sheetRows(wb, 'Log_Aktivitas').length +
      sheetRows(wb, 'Serah_Terima').length;
    const cntSuhu =
      sheetRows(wb, 'Batch_Isian').length +
      sheetRows(wb, 'Isian_Suhu').length +
      sheetRows(wb, 'Isian_Energi').length;
    const cntLogs =
      sheetRows(wb, 'QR_Cetak_Mesin').length +
      sheetRows(wb, 'Notifikasi').length +
      sheetRows(wb, 'Audit_Log').length;

    return {
      fileName: file.name,
      fileSizeBytes: file.size,
      kind: 'cmms_xlsx',
      kindLabel: 'CMMS MTC Database (Excel 42 Sheet)',
      workbook: wb,
      domains: [
        {
          id: 'cmms_masters',
          label: 'Master Mesin, Spek & Teknisi',
          description: 'Master_Mesin, Spek_Mesin & Master_Teknisi (tanpa super_admin)',
          rowCount: cntMasters,
          selected: true,
        },
        {
          id: 'cmms_pm',
          label: 'Preventive Maintenance (Plan, Checklist, Revisi & History)',
          description: 'PM_Plan, PM_History, PM_Checklist, PM_Revisi, PM_Alias',
          rowCount: cntPm,
          selected: true,
        },
        {
          id: 'cmms_ops',
          label: 'Work Order, Activity Logbook, Laporan Masalah & Serah Terima',
          description: 'Work_Order, Log_Aktivitas (+Logbook_Ext), Laporan_Masalah, Serah_Terima',
          rowCount: cntOps,
          selected: true,
        },
        {
          id: 'cmms_suhu',
          label: 'Batch & Detail Monitoring Suhu / Energi',
          description: 'Batch_Isian, Isian_Suhu, Isian_Energi',
          rowCount: cntSuhu,
          selected: true,
        },
        {
          id: 'cmms_logs',
          label: 'Log Cetak QR, Notifikasi & Audit Log CMMS',
          description: 'QR_Cetak_Mesin, Notifikasi, Audit_Log',
          rowCount: cntLogs,
          selected: true,
        },
      ],
    };
  }

  if (names.has('Master Sparepart') || names.has('PR') || names.has('PO')) {
    const cntMasters =
      sheetRows(wb, 'Kategori').length +
      sheetRows(wb, 'Vendor').length +
      sheetRows(wb, 'Teknisi').length +
      sheetRows(wb, 'Master Sparepart').length;
    const cntPurchasing =
      sheetRows(wb, 'PR').length +
      sheetRows(wb, 'PO').length +
      sheetRows(wb, 'RO').length;
    const cntOps =
      sheetRows(wb, 'Permintaan Barang').length +
      sheetRows(wb, 'Permintaan - Barang').length +
      sheetRows(wb, 'Pergerakan Stok').length;
    const cntLogs =
      sheetRows(wb, 'Notifikasi').length +
      sheetRows(wb, 'Log').length +
      sheetRows(wb, '_ErrorLog').length;

    return {
      fileName: file.name,
      fileSizeBytes: file.size,
      kind: 'gudangku_xlsx',
      kindLabel: 'Gudangku Inventory & Purchasing (Excel 20 Sheet)',
      workbook: wb,
      domains: [
        {
          id: 'gudang_masters',
          label: 'Master Sparepart, Kategori, UOM, Vendor & Teknisi',
          description: 'Kategori, UOM otomatis, Vendor, Teknisi, Master Sparepart (+base_uom_id)',
          rowCount: cntMasters,
          selected: true,
        },
        {
          id: 'gudang_purchasing',
          label: 'Pembelian PR, PO & RO (Header + Baris)',
          description: 'PR, PO & RO terkelompok otomatis per nomor dokumen',
          rowCount: cntPurchasing,
          selected: true,
        },
        {
          id: 'gudang_ops',
          label: 'Permintaan Barang (DIT/RIT) & Pergerakan Stok',
          description: 'Permintaan Barang, Permintaan - Barang, Pergerakan Stok',
          rowCount: cntOps,
          selected: true,
        },
        {
          id: 'gudang_logs',
          label: 'Notifikasi, Log Aktivitas & Error Log Gudangku',
          description: 'Notifikasi, Log, _ErrorLog',
          rowCount: cntLogs,
          selected: true,
        },
      ],
    };
  }

  throw new Error('Struktur sheet Excel tidak dikenali sebagai CMMS MTC Database maupun Gudangku.');
}

async function importCmmsWorkbook(
  wb: XLSX.WorkBook,
  selected: Set<string>,
  onProgress: (ev: ImportProgressEvent) => void
): Promise<ImportDomainResult[]> {
  const results: ImportDomainResult[] = [];
  const selectedIds = [...selected];
  let stepIdx = 0;
  const totalSteps = Math.max(1, selectedIds.length);

  if (selected.has('cmms_masters')) {
    stepIdx += 1;
    onProgress({ domainId: 'cmms_masters', stepLabel: 'Mengimpor Master Teknisi, Mesin & Spek...', completedSteps: stepIdx - 1, totalSteps, rowsProcessed: 0 });
    let cnt = 0;

    // Technicians
    const { data: existingTeks } = await supabase.from('technicians').select('nama');
    const existingNames = new Set((existingTeks || []).map((t) => cleanStr(t.nama).toLowerCase()));
    const newTeks = sheetRows(wb, 'Master_Teknisi')
      .filter((r) => cleanStr(r['Nama']) && !existingNames.has(cleanStr(r['Nama']).toLowerCase()))
      .map((r) => {
        const nama = cleanStr(r['Nama']);
        return {
          nama,
          inisial: nama.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase(),
          jabatan: cleanStr(r['Jabatan']) || 'Teknisi MTC',
          nik: cleanStr(r['NIK']),
          no_hp: cleanStr(r['HP']),
          divisi: 'Maintenance',
          status_kepegawaian: cleanStr(r['Status']) || 'Tetap',
          tgl_awal: parseExcelDate(r['Awal']),
          tgl_akhir: parseExcelDate(r['Akhir']),
          catatan: cleanStr(r['Catatan']),
          is_active: toBool(r['Aktif'], true),
        };
      });
    cnt += await insertChunks('technicians', newTeks);

    // Master Assets
    const assetRows = sheetRows(wb, 'Master_Mesin')
      .filter((r) => cleanStr(r['ID Mesin']) && cleanStr(r['Nama Mesin']))
      .map((r) => {
        const rawLokasi = cleanStr(r['Lokasi']);
        const rawGedung = cleanStr(r['Gedung/Area']);
        const divisi = normalizeAssetDivisi(r['Divisi'], rawLokasi);
        const gedungArea = normalizeAssetGedung(rawGedung, rawLokasi);
        const lokasi = normalizeAssetLokasi(rawLokasi, divisi, gedungArea);
        return {
          asset_code: cleanStr(r['ID Mesin']),
          asset_name: cleanStr(r['Nama Mesin']),
          facility: gedungArea.startsWith('LBI 2') ? 'LBI 2' : 'LBI 1',
          area_zone: rawGedung || gedungArea,
          category: divisi,
          status: normalizeAssetStatus(r['Status Mesin']),
          legacy_machine_id: cleanStr(r['ID Mesin']),
          divisi,
          gedung_area: gedungArea,
          lokasi,
          area_proses: cleanStr(r['Area Proses']),
          no_urut_pm: toNullableNum(r['No Urut PM']) ? Math.round(toNum(r['No Urut PM'])) : null,
          id_equipment: cleanStr(r['ID Equipment']),
          tgl_nonaktif_pm: parseExcelDate(r['Tgl Nonaktif PM']),
          catatan_pm: cleanStr(r['Catatan PM']),
          ikut_pm: toBool(r['Ikut PM'], true),
          tgl_disposan: parseExcelDate(r['Tgl Disposan']),
          ket_disposan: cleanStr(r['Ket Disposan']),
          department: divisi === 'Mesin Produksi' ? 'Machine' : 'Facility',
        };
      });
    cnt += await upsertChunks('master_assets', assetRows, 'asset_code');

    // Asset Specs
    const { data: assetsDb } = await supabase.from('master_assets').select('id, asset_code');
    const assetByCode = new Map((assetsDb || []).map((a) => [String(a.asset_code).toUpperCase(), String(a.id)]));
    const specRows = sheetRows(wb, 'Spek_Mesin')
      .filter((r) => assetByCode.has(cleanStr(r['ID Mesin']).toUpperCase()))
      .map((r) => ({
        asset_id: assetByCode.get(cleanStr(r['ID Mesin']).toUpperCase()),
        id_mesin: cleanStr(r['ID Mesin']),
        kritikalitas: normalizeKritikalitas(r['Kritikalitas']),
        merk: cleanStr(r['Merk']),
        model: cleanStr(r['Model']),
        no_seri: cleanStr(r['No Seri']),
        tahun: cleanStr(r['Tahun']),
        kapasitas: cleanStr(r['Kapasitas']),
        daya: cleanStr(r['Daya']),
        tegangan: cleanStr(r['Tegangan']),
        vendor: cleanStr(r['Vendor']),
        tgl_instalasi: parseExcelDate(r['Tgl Instalasi']),
        manual_url: cleanStr(r['Manual URL']),
        spek_lain: cleanStr(r['Spek Lain']),
        catatan: cleanStr(r['Catatan']),
        komponen_utama: cleanStr(r['Komponen Utama']),
        foto_url: cleanStr(r['Foto URL']),
      }));
    cnt += await upsertChunks('asset_specs', specRows, 'asset_id');

    results.push({ domainId: 'cmms_masters', label: 'Master Mesin, Spek & Teknisi', insertedOrUpdated: cnt, status: 'ok', detail: `${assetRows.length} aset, ${specRows.length} spek, ${newTeks.length} teknisi baru` });
  }

  if (selected.has('cmms_pm')) {
    stepIdx += 1;
    onProgress({ domainId: 'cmms_pm', stepLabel: 'Mengimpor PM Plan, Checklist, Revisi & History...', completedSteps: stepIdx - 1, totalSteps, rowsProcessed: 0 });
    let cnt = 0;

    const { data: assetsDb } = await supabase.from('master_assets').select('id, asset_name, lokasi');
    const assetByNameLok = new Map((assetsDb || []).map((a) => [`${String(a.asset_name).toLowerCase()}|${a.lokasi}`, String(a.id)]));
    const assetByName = new Map((assetsDb || []).map((a) => [String(a.asset_name).toLowerCase(), String(a.id)]));

    // PM Aliases
    const { data: exAliases } = await supabase.from('pm_aliases').select('jenis, nama_lama, nama_baru');
    const aliasSet = new Set((exAliases || []).map((a) => `${a.jenis}|${a.nama_lama}|${a.nama_baru}`));
    const newAliases = sheetRows(wb, 'PM_Alias')
      .filter((r) => cleanStr(r['Lama']) && cleanStr(r['Baru']))
      .map((r) => ({ jenis: cleanStr(r['Jenis']) || 'Mesin', nama_lama: cleanStr(r['Lama']), nama_baru: cleanStr(r['Baru']) }))
      .filter((a) => !aliasSet.has(`${a.jenis}|${a.nama_lama}|${a.nama_baru}`));
    cnt += await insertChunks('pm_aliases', newAliases);

    // PM Checklist Templates
    const chkRows = sheetRows(wb, 'PM_Checklist')
      .filter((r) => cleanStr(r['Kode']) && cleanStr(r['Mesin Kunci']) && cleanStr(r['Pertanyaan']))
      .map((r) => ({
        kode: cleanStr(r['Kode']),
        mesin_kunci: cleanStr(r['Mesin Kunci']),
        urutan: Math.round(toNum(r['Urutan'], 1)),
        pertanyaan: cleanStr(r['Pertanyaan']),
        tipe: cleanStr(r['Tipe']).toLowerCase() === 'angka' ? 'angka' : cleanStr(r['Tipe']).toLowerCase() === 'teks' ? 'teks' : 'ok_ng',
        satuan: cleanStr(r['Satuan']),
        is_active: toBool(r['Aktif'], true),
      }));
    cnt += await upsertChunks('pm_checklist_templates', chkRows, 'kode');

    // PM Checklist Statuses & QR Monitors
    const chkStatuses = sheetRows(wb, 'PM_Checklist_Status')
      .filter((r) => cleanStr(r['Mesin Kunci']))
      .map((r) => ({
        mesin_kunci: cleanStr(r['Mesin Kunci']),
        lokasi: cleanStr(r['Lokasi']),
        mesin: cleanStr(r['Mesin']),
        siap_qr: toBool(r['Siap QR'], false),
        siap_form: toBool(r['Siap Form'], false),
        catatan: cleanStr(r['Catatan']),
      }));
    cnt += await upsertChunks('pm_checklist_statuses', chkStatuses, 'mesin_kunci');

    const qrMons = sheetRows(wb, 'PM_QR_Monitor')
      .filter((r) => cleanStr(r['Kode']) && cleanStr(r['Nama']))
      .map((r) => {
        const bulan = Math.min(12, Math.max(1, Math.round(toNum(r['Bulan'], 1))));
        const tahun = Math.round(toNum(r['Tahun'], 2026));
        return {
          kode: cleanStr(r['Kode']),
          nama: cleanStr(r['Nama']),
          periode: cleanStr(r['Periode']) || `${tahun}-${pad2(bulan)}`,
          tahun,
          bulan,
          lokasi: cleanStr(r['Lokasi']) || 'Semua Lokasi',
          mode: cleanStr(r['Mode']) || 'view',
          boleh_ganti_mode: toBool(r['Boleh Ganti Mode'], false),
          is_active: toBool(r['Aktif'], true),
        };
      });
    cnt += await upsertChunks('pm_qr_monitors', qrMons, 'kode');

    // PM Plans
    const planRows = sheetRows(wb, 'PM_Plan')
      .filter((r) => cleanStr(r['ID']) && cleanStr(r['Mesin']))
      .map((r) => {
        const lokasi = cleanStr(r['Lokasi']) || 'Mesin LBI 1';
        const mesin = cleanStr(r['Mesin']);
        const rawFrek = cleanStr(r['Frekuensi']);
        const normFrek = normalizePmFrekuensi(rawFrek);
        let catatan = cleanStr(r['Catatan']);
        if (rawFrek && rawFrek !== normFrek && !catatan.includes(rawFrek)) {
          catatan = catatan ? `[Frek asli: ${rawFrek}] ${catatan}` : `[Frek asli: ${rawFrek}]`;
        }
        return {
          plan_code: cleanStr(r['ID']),
          asset_id: assetByNameLok.get(`${mesin.toLowerCase()}|${lokasi}`) || assetByName.get(mesin.toLowerCase()) || null,
          lokasi,
          mesin,
          frekuensi: normFrek,
          hari_pelaksanaan: cleanStr(r['Hari Pelaksanaan']),
          mulai_plan: parseExcelDate(r['Mulai Plan']),
          akhir_plan: parseExcelDate(r['Akhir Plan']),
          catatan,
          is_active: true,
        };
      });
    cnt += await upsertChunks('pm_plans', planRows, 'plan_code');

    const { data: plansDb } = await supabase.from('pm_plans').select('id, mesin, lokasi');
    const planMap = new Map((plansDb || []).map((p) => [`${String(p.mesin).toLowerCase()}|${p.lokasi}`, String(p.id)]));
    const planByMesin = new Map((plansDb || []).map((p) => [String(p.mesin).toLowerCase(), String(p.id)]));

    // PM Revisions
    const revRows = sheetRows(wb, 'PM_Revisi')
      .filter((r) => cleanStr(r['ID']) && cleanStr(r['Mesin']) && parseExcelDate(r['Tgl Dalam Jendela']) && parseExcelDate(r['Tgl Revisi']))
      .map((r) => {
        const mesin = cleanStr(r['Mesin']);
        const disetujuiOleh = cleanStr(r['Disetujui Oleh']);
        const rawSt = cleanStr(r['Status Manual']).toLowerCase();
        const statusManual = rawSt.includes('tolak') ? 'Ditolak' : rawSt.includes('setuju') || disetujuiOleh ? 'Disetujui' : 'Menunggu Persetujuan';
        return {
          revision_code: cleanStr(r['ID']),
          plan_id: planByMesin.get(mesin.toLowerCase()) || null,
          lokasi: cleanStr(r['Lokasi']),
          mesin,
          frekuensi: normalizePmFrekuensi(r['Frekuensi']),
          tgl_dalam_jendela: parseExcelDate(r['Tgl Dalam Jendela']),
          tgl_revisi: parseExcelDate(r['Tgl Revisi']),
          status_manual: statusManual,
          alasan: cleanStr(r['Alasan']),
          disetujui_oleh: disetujuiOleh,
          tgl_persetujuan: parseExcelTimestamp(r['Tgl Persetujuan']),
          diajukan_oleh: cleanStr(r['Diajukan Oleh']) || 'impor',
          diajukan_pada: parseExcelTimestamp(r['Diajukan Pada']) || new Date().toISOString(),
        };
      });
    cnt += await upsertChunks('pm_schedule_revisions', revRows, 'revision_code');

    // PM Histories
    const histRows = sheetRows(wb, 'PM_History')
      .filter((r) => cleanStr(r['ID']) && cleanStr(r['Mesin']) && parseExcelDate(r['Tanggal']))
      .map((r) => {
        const lokasi = cleanStr(r['Lokasi']);
        const mesin = cleanStr(r['Mesin']);
        let detailCek: unknown[] = [];
        const rawDet = cleanStr(r['Detail Cek']);
        if (rawDet) {
          try {
            const p = JSON.parse(rawDet);
            detailCek = Array.isArray(p) ? p : [p];
          } catch {
            detailCek = [{ catatan: rawDet }];
          }
        }
        return {
          history_code: cleanStr(r['ID']),
          plan_id: planMap.get(`${mesin.toLowerCase()}|${lokasi}`) || planByMesin.get(mesin.toLowerCase()) || null,
          asset_id: assetByNameLok.get(`${mesin.toLowerCase()}|${lokasi}`) || assetByName.get(mesin.toLowerCase()) || null,
          lokasi,
          mesin,
          tanggal: parseExcelDate(r['Tanggal']),
          shift: normalizeShiftInt(r['Shift']),
          teknisi_1: cleanStr(r['Teknisi 1']),
          teknisi_2: cleanStr(r['Teknisi 2']),
          teknisi_3: cleanStr(r['Teknisi 3']),
          frekuensi: normalizePmFrekuensi(r['Frekuensi']),
          masuk_periode: cleanStr(r['Masuk Periode']),
          catatan: cleanStr(r['Catatan']),
          hasil: normalizePmHasil(r['Hasil']),
          detail_cek: detailCek,
          no_wo: cleanStr(r['No WO']),
          created_by_name: cleanStr(r['Dibuat Oleh']) || 'impor',
          created_at: parseExcelTimestamp(r['Dibuat Pada']) || new Date().toISOString(),
        };
      });
    cnt += await upsertChunks('pm_histories', histRows, 'history_code');

    results.push({ domainId: 'cmms_pm', label: 'Preventive Maintenance', insertedOrUpdated: cnt, status: 'ok', detail: `${planRows.length} plan, ${chkRows.length} checklist, ${histRows.length} history` });
  }

  if (selected.has('cmms_ops')) {
    stepIdx += 1;
    onProgress({ domainId: 'cmms_ops', stepLabel: 'Mengimpor Laporan Masalah, Work Order, Activity & Handover...', completedSteps: stepIdx - 1, totalSteps, rowsProcessed: 0 });
    let cnt = 0;

    const { data: assetsDb } = await supabase.from('master_assets').select('id, asset_code, asset_name');
    const assetByCode = new Map((assetsDb || []).map((a) => [String(a.asset_code).toUpperCase(), String(a.id)]));
    const assetByName = new Map((assetsDb || []).map((a) => [String(a.asset_name).toLowerCase(), String(a.id)]));

    // Machine Issue Reports
    const lapRows = sheetRows(wb, 'Laporan_Masalah')
      .filter((r) => cleanStr(r['ID']))
      .map((r) => {
        const idMesin = cleanStr(r['Mesin']);
        const berhenti = toBool(r['Berhenti'], false);
        return {
          report_code: cleanStr(r['ID']),
          reported_at: parseExcelTimestamp(r['Waktu']) || new Date().toISOString(),
          asset_id: assetByCode.get(idMesin.toUpperCase()) || null,
          id_mesin: idMesin,
          nama_mesin: cleanStr(r['Nama Mesin']),
          lokasi: cleanStr(r['Lokasi']),
          nama_pelapor: cleanStr(r['Pelapor']) || 'Anonim',
          departemen: normalizeIssueDepartemen(r['Departemen']),
          deskripsi: cleanStr(r['Deskripsi']),
          is_machine_stopped: berhenti,
          status_mesin: berhenti ? 'Berhenti' : 'Beroperasi dengan Kendala',
          status: normalizeIssueStatus(r['Status']),
          no_wo: cleanStr(r['No WO']),
          ditindak_oleh: cleanStr(r['Ditindak Oleh']),
          ditindak_pada: parseExcelTimestamp(r['Ditindak Pada']),
          catatan: cleanStr(r['Catatan']),
          source_channel: cleanStr(r['Dibuat Oleh']) || 'qr_scan',
        };
      });
    cnt += await upsertChunks('machine_issue_reports', lapRows, 'report_code');

    const { data: lapDb } = await supabase.from('machine_issue_reports').select('id, report_code');
    const lapMap = new Map((lapDb || []).map((l) => [String(l.report_code), String(l.id)]));

    // Work Orders
    const woRows = sheetRows(wb, 'Work_Order')
      .filter((r) => cleanStr(r['No WO']))
      .map((r) => {
        const mesinCode = cleanStr(r['Mesin']);
        const picRaw = cleanStr(r['PIC']);
        const multiPic = picRaw ? picRaw.split(',').map((s) => s.trim()).filter(Boolean).map((nama) => ({ nama })) : [];
        const namaQc = cleanStr(r['Nama QC']);
        const namaUser = cleanStr(r['Nama User']);
        return {
          wo_number: cleanStr(r['No WO']),
          asset_id: assetByCode.get(mesinCode.toUpperCase()) || assetByName.get(mesinCode.toLowerCase()) || null,
          problem_description: cleanStr(r['Deskripsi']) || '-',
          action_taken: cleanStr(r['Tindakan']) || cleanStr(r['Cara Penyelesaian']),
          priority: normalizeWoPriority(r['Prioritas']),
          status: normalizeWoStatus(r['Status']),
          downtime_minutes: Math.round(toNum(r['Downtime Menit'], 0)),
          lokasi_wo: cleanStr(r['Lokasi WO']) || cleanStr(r['Area']),
          objek_non_mesin: cleanStr(r['Objek Non Mesin']),
          departemen: cleanStr(r['Departemen']) || 'Produksi',
          sumber: cleanStr(r['Sumber']) || null,
          target_selesai: parseExcelDate(r['Target Selesai']),
          penyebab: cleanStr(r['Penyebab']) || cleanStr(r['Penyebab Masalah']),
          detail_penyebab: cleanStr(r['Detail Penyebab']),
          menit_kerja: Math.round(toNum(r['Menit Kerja'], 0)),
          menit_tunggu: Math.round(toNum(r['Menit Tunggu'], 0)),
          multi_pic: multiPic,
          rca: cleanStr(r['RCA']),
          laporan_id: lapMap.get(cleanStr(r['Laporan'])) || null,
          qc_status: namaQc ? 'Signed' : 'Pending',
          qc_name: namaQc,
          user_status: namaUser ? 'Signed' : 'Pending',
          user_name: namaUser,
          created_at: parseExcelTimestamp(r['Tanggal Dibuat']) || new Date().toISOString(),
          approved_at: parseExcelTimestamp(r['T Disetujui']),
          completed_at: parseExcelTimestamp(r['Tanggal Selesai']),
          verified_at: parseExcelTimestamp(r['T Verifikasi']) || parseExcelTimestamp(r['T Closing']),
        };
      });
    cnt += await upsertChunks('work_orders', woRows, 'wo_number');

    // Activity Logs + Logbook_Ext (hindari konflik no_log maupun activity_code)
    const { data: exActs } = await supabase.from('activity_logs').select('no_log, activity_code');
    const exNoLogs = new Set((exActs || []).map((a) => Number(a.no_log)));
    const exActCodes = new Set((exActs || []).map((a) => String(a.activity_code || '')));
    const extMap = new Map<string, RawRow>();
    for (const r of sheetRows(wb, 'Logbook_Ext')) {
      const noLog = String(Math.round(toNum(r['No Log'], 0)));
      if (noLog && noLog !== '0') extMap.set(noLog, r);
    }
    const seqPerYm = new Map<string, number>();
    const actRows = sheetRows(wb, 'Log_Aktivitas')
      .map((r) => {
        const noLog = Math.round(toNum(r['No'], 0));
        const tgl = parseExcelDate(r['Tanggal']);
        if (!noLog || !tgl || exNoLogs.has(noLog)) return null;
        const ext = extMap.get(String(noLog));
        const ym = tgl.slice(0, 7).replace('-', '/');
        let nextSeq = (seqPerYm.get(ym) || 0) + 1;
        let actCode = `ACT-${ym}/${String(nextSeq).padStart(4, '0')}`;
        while (exActCodes.has(actCode)) {
          nextSeq += 1;
          actCode = `ACT-${ym}/${String(nextSeq).padStart(4, '0')}`;
        }
        seqPerYm.set(ym, nextSeq);
        exActCodes.add(actCode);
        const picRaw = cleanStr(r['PIC']);
        const katRaw = cleanStr(r['Kategori (A/M/P/O/E)']).toUpperCase();
        const bagianRaw = cleanStr(r['Bagian']) || 'Mesin Produksi';
        const isTemp = cleanStr(r['Status']).toLowerCase().includes('outstand') || cleanStr(r['Status']).toLowerCase().includes('temp');
        const jenisKerja = cleanStr(r['Jenis Pekerjaan']) || 'Perbaikan';
        const partRaw = cleanStr(r['Part Used']) || cleanStr(ext?.['Sparepart']);
        const mesinCode = cleanStr(r['Mesin']);
        return {
          no_log: noLog,
          activity_code: actCode,
          tahun: Math.round(toNum(r['Tahun'], Number(tgl.slice(0, 4)))),
          tanggal: tgl,
          shift: normalizeShiftInt(r['Shift']),
          pic: picRaw ? picRaw.split(',').map((s) => s.trim()).filter(Boolean) : [],
          pic_names: picRaw,
          waktu_mulai: parseExcelTime(r['Waktu Mulai']),
          waktu_akhir: parseExcelTime(r['Waktu Akhir']),
          durasi_menit: Math.round(toNum(r['Durasi (menit)'], 0)),
          jenis_pekerjaan: jenisKerja,
          activity_types: [jenisKerja],
          gedung: cleanStr(r['Gedung']).toLowerCase().includes('2') ? 'LBI 2' : 'LBI 1',
          bagian: bagianRaw,
          bagian_dept: /fac|utl|utility/i.test(bagianRaw) ? 'Facility' : 'Machine',
          lokasi: cleanStr(r['Lokasi']),
          room_name: cleanStr(r['Lokasi']),
          asset_id: assetByCode.get(mesinCode.toUpperCase()) || null,
          id_mesin: mesinCode,
          nama_mesin: cleanStr(r['Nama Mesin']),
          kategori_ampoe: ['A', 'M', 'P', 'O', 'E'].includes(katRaw) ? katRaw : 'M',
          part_problems: cleanStr(r['Part Problems']),
          problems: cleanStr(r['Problems']),
          why_root_cause: cleanStr(r['Why']),
          do_action: cleanStr(r['Do']),
          cara_penanganan: cleanStr(ext?.['Cara Penanganan']),
          penyebab: cleanStr(ext?.['Penyebab']),
          planning_text: cleanStr(r['Problems']),
          issue_text: cleanStr(r['Problems']),
          detail_text: cleanStr(ext?.['Cara Penanganan']) || cleanStr(r['Do']),
          status: cleanStr(r['Status']).toLowerCase().includes('done') ? 'Selesai' : 'Open',
          completion_status: isTemp ? 'Temporary' : 'Final',
          temporary_sub_status: isTemp ? 'Jalan dengan catatan' : '',
          approval_status: isTemp ? 'Draft' : 'Selesai',
          part_used: partRaw ? [{ raw: partRaw }] : [],
          created_by_name: cleanStr(r['Dibuat Oleh']) || 'impor',
          created_at: parseExcelTimestamp(r['Timestamp']) || new Date().toISOString(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    cnt += await upsertChunks('activity_logs', actRows, 'no_log');

    // Serah Terima Shift
    const stRows = sheetRows(wb, 'Serah_Terima')
      .filter((r) => cleanStr(r['ID']) && parseExcelDate(r['Tanggal']))
      .map((r) => {
        let ringkasan: Record<string, unknown> = {};
        try {
          ringkasan = JSON.parse(cleanStr(r['Ringkasan']) || '{}') as Record<string, unknown>;
        } catch {
          ringkasan = { raw: cleanStr(r['Ringkasan']) };
        }
        const diterima = cleanStr(r['Diterima Oleh']);
        return {
          handover_code: cleanStr(r['ID']),
          tanggal: parseExcelDate(r['Tanggal']),
          shift: normalizeShiftInt(r['Shift']),
          nama_shift: cleanStr(r['Nama Shift']),
          dari_nama: cleanStr(r['Dari']) || 'Admin',
          dari_username: cleanStr(r['Dari Username']),
          catatan: cleanStr(r['Catatan']),
          hal_penting: cleanStr(r['Hal Penting']),
          ringkasan_json: ringkasan,
          diterima_oleh: diterima,
          diterima_username: cleanStr(r['Diterima Username']),
          diterima_pada: parseExcelTimestamp(r['Diterima Pada']),
          status: diterima ? 'Diterima' : 'Menunggu Serah Terima',
          created_at: parseExcelTimestamp(r['Dibuat Pada']) || new Date().toISOString(),
        };
      });
    cnt += await upsertChunks('shift_handovers', stRows, 'handover_code');

    results.push({ domainId: 'cmms_ops', label: 'WO, Activity, Laporan & Serah Terima', insertedOrUpdated: cnt, status: 'ok', detail: `${woRows.length} WO, ${actRows.length} activity, ${lapRows.length} laporan` });
  }

  if (selected.has('cmms_suhu')) {
    stepIdx += 1;
    onProgress({ domainId: 'cmms_suhu', stepLabel: 'Mengimpor Batch & Detail Suhu/Energi...', completedSteps: stepIdx - 1, totalSteps, rowsProcessed: 0 });
    let cnt = 0;

    const { data: exLogs } = await supabase.from('monitoring_logs').select('id, batch_code, log_date, shift, mode');
    const logByBatch = new Map<string, string>();
    const normalSlots = new Set<string>();
    for (const l of exLogs || []) {
      if (l.batch_code) logByBatch.set(String(l.batch_code), String(l.id));
      if (l.mode === 'Normal') normalSlots.add(`${l.log_date}|${l.shift}`);
    }

    for (const r of sheetRows(wb, 'Batch_Isian')) {
      const batchCode = cleanStr(r['Batch ID']);
      const tgl = parseExcelDate(r['Tanggal']);
      if (!batchCode || !tgl || logByBatch.has(batchCode)) continue;
      const shift = normalizeShiftInt(r['Shift']);
      const mode = cleanStr(r['Mode']).toLowerCase() === 'test' ? 'Test' : 'Normal';
      if (mode === 'Normal' && normalSlots.has(`${tgl}|${shift}`)) continue;
      const { data: ins, error } = await supabase
        .from('monitoring_logs')
        .insert({
          log_date: tgl,
          shift,
          operational_date: tgl,
          shift_code: `SHIFT_${shift}`,
          status: 'SUBMITTED',
          submitted_by: cleanStr(r['PIC']) || 'admin',
          submitted_at: parseExcelTimestamp(r['Timestamp']) || new Date().toISOString(),
          mode,
          batch_code: batchCode,
          versi_jadwal: Math.max(1, Math.round(toNum(String(r['Versi Jadwal'] || '1').replace(/\D/g, ''), 1))),
          is_revisi: toBool(r['Revisi'], false),
          alasan_koreksi: cleanStr(r['Alasan Koreksi']),
          catatan: cleanStr(r['Catatan']),
          source_type: 'Input Monitoring Web',
        })
        .select('id, batch_code')
        .single();
      if (error) throw new Error(`[monitoring_logs] ${error.message}`);
      if (ins?.id) {
        logByBatch.set(batchCode, String(ins.id));
        if (mode === 'Normal') normalSlots.add(`${tgl}|${shift}`);
        cnt += 1;
      }
    }

    const { data: itemsDb } = await supabase.from('monitoring_items').select('id, code');
    const itemByCode = new Map((itemsDb || []).map((i) => [String(i.code).toUpperCase(), String(i.id)]));

    const { data: exDetails } = await supabase.from('monitoring_log_details').select('log_id, item_id');
    const detSet = new Set((exDetails || []).map((d) => `${d.log_id}|${d.item_id}`));
    const detailPayloads: Array<Record<string, unknown>> = [];

    for (const r of sheetRows(wb, 'Isian_Suhu')) {
      const logId = logByBatch.get(cleanStr(r['Batch ID']));
      const itemId = itemByCode.get(cleanStr(r['Kode']).toUpperCase());
      if (!logId || !itemId || detSet.has(`${logId}|${itemId}`)) continue;
      const rawSt = cleanStr(r['Status']);
      const isOff = rawSt.toUpperCase() === 'OFF' || cleanStr(r['Nilai']).toUpperCase() === 'OFF';
      const statusIsian = isOff ? 'OFF' : ['Normal', 'Waspada', 'Bahaya'].includes(rawSt) ? rawSt : 'Normal';
      const valNum = isOff ? null : toNullableNum(r['Nilai']);
      detSet.add(`${logId}|${itemId}`);
      detailPayloads.push({
        log_id: logId,
        item_id: itemId,
        value: valNum,
        value_text: valNum === null ? cleanStr(r['Nilai']) || null : null,
        is_off: isOff,
        is_out_of_range: statusIsian === 'Bahaya',
        status_isian: statusIsian,
        catatan: cleanStr(r['Catatan']),
      });
    }

    for (const r of sheetRows(wb, 'Isian_Energi')) {
      const logId = logByBatch.get(cleanStr(r['Batch ID']));
      const itemId = itemByCode.get(cleanStr(r['Kode']).toUpperCase());
      if (!logId || !itemId || detSet.has(`${logId}|${itemId}`)) continue;
      const rawVal = cleanStr(r['Nilai']);
      const isOff = rawVal.toUpperCase() === 'OFF';
      const numVal = isOff ? null : toNullableNum(rawVal);
      detSet.add(`${logId}|${itemId}`);
      detailPayloads.push({
        log_id: logId,
        item_id: itemId,
        value: numVal,
        value_text: isOff ? null : rawVal || null,
        is_off: isOff,
        is_out_of_range: false,
        status_isian: isOff ? 'OFF' : 'Normal',
        catatan: cleanStr(r['Catatan']),
      });
    }
    cnt += await insertChunks('monitoring_log_details', detailPayloads);
    results.push({ domainId: 'cmms_suhu', label: 'Monitoring Suhu & Energi', insertedOrUpdated: cnt, status: 'ok', detail: `${detailPayloads.length} detail isian baru` });
  }

  if (selected.has('cmms_logs')) {
    stepIdx += 1;
    onProgress({ domainId: 'cmms_logs', stepLabel: 'Mengimpor Log QR, Notifikasi & Audit Log...', completedSteps: stepIdx - 1, totalSteps, rowsProcessed: 0 });
    let cnt = 0;

    const { data: assetsDb } = await supabase.from('master_assets').select('id, asset_code');
    const assetByCode = new Map((assetsDb || []).map((a) => [String(a.asset_code).toUpperCase(), String(a.id)]));

    const { data: exQr } = await supabase.from('asset_qr_print_logs').select('item_code, batch_code').limit(2000);
    const qrSet = new Set((exQr || []).map((q) => `${q.item_code}|${q.batch_code}`));
    const qrPayloads = sheetRows(wb, 'QR_Cetak_Mesin')
      .map((r) => {
        const itemCode = cleanStr(r['ID Mesin']);
        const batchCode = cleanStr(r['Batch']);
        const ts = parseExcelTimestamp(r['Waktu']);
        if (!itemCode || !ts || qrSet.has(`${itemCode}|${batchCode}`)) return null;
        qrSet.add(`${itemCode}|${batchCode}`);
        return {
          printed_at: ts,
          label_type: 'MESIN_50MM',
          asset_id: assetByCode.get(itemCode.toUpperCase()) || null,
          item_code: itemCode,
          item_name: cleanStr(r['Nama Mesin']),
          lokasi: cleanStr(r['Lokasi']),
          printed_by_name: cleanStr(r['Oleh']) || 'admin',
          batch_code: batchCode,
          jumlah_label: Math.max(1, Math.round(toNum(r['Jumlah Label'], 1))),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    cnt += await insertChunks('asset_qr_print_logs', qrPayloads);

    const { data: exNotif } = await supabase.from('notifications').select('legacy_id').not('legacy_id', 'is', null);
    const notifSet = new Set((exNotif || []).map((n) => String(n.legacy_id)));
    const notifPayloads = sheetRows(wb, 'Notifikasi')
      .filter((r) => cleanStr(r['ID']) && cleanStr(r['Judul']) && !notifSet.has(cleanStr(r['ID'])))
      .map((r) => {
        const legacyId = cleanStr(r['ID']);
        const untukRaw = cleanStr(r['Untuk']);
        const readRaw = cleanStr(r['Dibaca Oleh']);
        const tRaw = cleanStr(r['Tipe']).toLowerCase();
        const tipe = tRaw === 'darurat' ? 'kritis' : tRaw === 'closing' ? 'sukses' : tRaw === 'approval' ? 'waspada' : 'info';
        return {
          legacy_id: legacyId,
          target_audience: untukRaw ? untukRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : ['super_admin', 'admin', 'teknisi'],
          judul: cleanStr(r['Judul']),
          pesan: cleanStr(r['Pesan']) || '-',
          tautan_modul: (cleanStr(r['Tautan']) || 'dashboard').toLowerCase(),
          ref_id: legacyId,
          tipe,
          read_by: readRaw ? readRaw.split(',').map((s) => s.trim()).filter(Boolean) : [],
          created_at: parseExcelTimestamp(r['Waktu']) || new Date().toISOString(),
        };
      });
    cnt += await insertChunks('notifications', notifPayloads);

    const { data: exAudit } = await supabase.from('audit_logs').select('occurred_at, username, aksi, modul').limit(3000);
    const auditSet = new Set((exAudit || []).map((a) => `${new Date(a.occurred_at).toISOString().slice(0, 19)}|${a.username}|${a.aksi}|${a.modul}`));
    const auditPayloads = sheetRows(wb, 'Audit_Log')
      .map((r) => {
        const ts = parseExcelTimestamp(r['Timestamp']);
        if (!ts) return null;
        const username = cleanStr(r['Username']) || 'system';
        const aksi = cleanStr(r['Aksi']) || 'INFO';
        const modul = cleanStr(r['Modul']) || 'legacy';
        const key = `${new Date(ts).toISOString().slice(0, 19)}|${username}|${aksi}|${modul}`;
        if (auditSet.has(key)) return null;
        auditSet.add(key);
        return {
          occurred_at: ts,
          username,
          aksi,
          modul,
          detail: cleanStr(r['Detail']),
          device_info: cleanStr(r['Device']),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    cnt += await insertChunks('audit_logs', auditPayloads);

    results.push({ domainId: 'cmms_logs', label: 'Log QR, Notifikasi & Audit Log', insertedOrUpdated: cnt, status: 'ok', detail: `${qrPayloads.length} QR log, ${notifPayloads.length} notif, ${auditPayloads.length} audit log baru` });
  }

  return results;
}

async function importGudangkuWorkbook(
  wb: XLSX.WorkBook,
  selected: Set<string>,
  onProgress: (ev: ImportProgressEvent) => void
): Promise<ImportDomainResult[]> {
  const results: ImportDomainResult[] = [];
  const totalSteps = Math.max(1, selected.size);
  let stepIdx = 0;

  if (selected.has('gudang_masters')) {
    stepIdx += 1;
    onProgress({ domainId: 'gudang_masters', stepLabel: 'Mengimpor Kategori, UOM, Vendor, Teknisi & Master Sparepart...', completedSteps: stepIdx - 1, totalSteps, rowsProcessed: 0 });
    let cnt = 0;

    const katRows = sheetRows(wb, 'Kategori')
      .filter((r) => cleanStr(r['Kategori']))
      .map((r) => ({
        kategori: cleanStr(r['Kategori']),
        kode_prefix: cleanStr(r['Kode Barang']),
        lacak_stok: toBool(r['Lacak Stok'], true),
        urut: Math.round(toNum(r['Urut'], 10)),
        is_active: true,
      }));
    cnt += await upsertChunks('sparepart_categories', katRows, 'kategori');

    const uomSet = new Set<string>();
    for (const s of ['Master Sparepart', 'PR', 'PO']) {
      for (const r of sheetRows(wb, s)) {
        const u = cleanStr(r['Satuan']).toLowerCase();
        if (u) uomSet.add(u);
      }
    }
    const uomRows = [...uomSet].map((kode) => ({
      kode_satuan: kode,
      nama_satuan: kode.toUpperCase(),
      deskripsi: 'Satuan migrasi Gudangku',
      is_active: true,
    }));
    cnt += await upsertChunks('uom_units', uomRows, 'kode_satuan');

    const vendorRows = sheetRows(wb, 'Vendor')
      .filter((r) => cleanStr(r['ID Vendor']) && cleanStr(r['Nama Vendor']))
      .map((r) => ({
        vendor_code: cleanStr(r['ID Vendor']),
        nama_vendor: cleanStr(r['Nama Vendor']),
        kontak: cleanStr(r['Kontak']),
        telepon: cleanStr(r['Telepon']),
        email: cleanStr(r['Email']),
        alamat: cleanStr(r['Alamat']),
        catatan: cleanStr(r['Catatan']),
        status: cleanStr(r['Status']).toLowerCase() === 'nonaktif' ? 'Nonaktif' : 'Aktif',
      }));
    cnt += await upsertChunks('vendors', vendorRows, 'vendor_code');

    const { data: existingTeks } = await supabase.from('technicians').select('nama');
    const tekNames = new Set((existingTeks || []).map((t) => cleanStr(t.nama).toLowerCase()));
    const newTeks = sheetRows(wb, 'Teknisi')
      .filter((r) => cleanStr(r['Nama Teknisi']) && !tekNames.has(cleanStr(r['Nama Teknisi']).toLowerCase()))
      .map((r) => {
        const sh = cleanStr(r['Shift Default']).toUpperCase();
        return {
          legacy_tek_id: cleanStr(r['ID Teknisi']) || null,
          nama: cleanStr(r['Nama Teknisi']),
          inisial: cleanStr(r['Inisial']),
          jabatan: 'Teknisi MTC',
          no_hp: cleanStr(r['No. WA / Telp']),
          divisi: cleanStr(r['Divisi / Bagian']) || 'MTC',
          shift_default: sh === 'S1' ? 1 : sh === 'S2' ? 2 : sh === 'S3' ? 3 : null,
          is_active: cleanStr(r['Status']).toLowerCase() !== 'nonaktif',
        };
      });
    cnt += await insertChunks('technicians', newTeks);

    const { data: uomsDb } = await supabase.from('uom_units').select('id, kode_satuan');
    const uomMap = new Map((uomsDb || []).map((u) => [String(u.kode_satuan).toLowerCase(), String(u.id)]));

    const { data: exSp } = await supabase.from('master_spareparts').select('part_code, id_item');
    const exPartCodes = new Set((exSp || []).map((s) => String(s.part_code)));
    const exIdItems = new Set((exSp || []).filter((s) => s.id_item).map((s) => String(s.id_item)));

    const spRows = sheetRows(wb, 'Master Sparepart')
      .filter((r) => {
        const pc = cleanStr(r['Kode Barang']);
        const ii = cleanStr(r['ID Item']);
        return pc && cleanStr(r['Nama Sparepart']) && !exPartCodes.has(pc) && (!ii || !exIdItems.has(ii));
      })
      .map((r) => {
        const unit = cleanStr(r['Satuan']).toLowerCase() || 'pcs';
        const verRaw = cleanStr(r['Verifikasi']).toLowerCase();
        return {
          id_item: cleanStr(r['ID Item']) || null,
          part_code: cleanStr(r['Kode Barang']),
          kode_sku_accurate: cleanStr(r['Kode SKU (ID Accurate)']),
          part_name: cleanStr(r['Nama Sparepart']),
          category: cleanStr(r['Kategori']) || 'Umum',
          jenis: normalizeSparepartJenis(r['Jenis']),
          unit,
          base_uom_id: uomMap.get(unit) || null,
          merk_spek: cleanStr(r['Merk / Spesifikasi']),
          rack_location: cleanStr(r['Lokasi / Rak']),
          area_mesin: cleanStr(r['Area / Mesin']),
          min_stock: toNum(r['Stok Minimal'], 0),
          stok_maksimal: toNum(r['Stok Maksimal'], 0),
          unit_price: toNum(r['Harga Standar'], 0),
          lacak_stok: toBool(r['Lacak Stok'], true),
          status: cleanStr(r['Status']).toLowerCase() === 'nonaktif' ? 'Nonaktif' : 'Aktif',
          verifikasi: verRaw === 'sudah' || verRaw === 'terverifikasi' ? 'Terverifikasi' : 'Belum',
          tgl_verifikasi: parseExcelDate(r['Tgl Verifikasi']),
          sumber: cleanStr(r['Sumber']) || 'Migrasi Gudangku',
          catatan: cleanStr(r['Catatan']),
          current_stock: toNum(r['Stok Fisik'], 0),
          stok_reservasi: toNum(r['Reservasi'], 0),
          harga_po_terakhir: toNum(r['Harga PO Terakhir'], 0),
          harga_valid: toNum(r['Harga Valid'], 0),
          tgl_update_stok: parseExcelTimestamp(r['Tgl Update Stok']),
        };
      });
    cnt += await upsertChunks('master_spareparts', spRows, 'part_code');

    results.push({ domainId: 'gudang_masters', label: 'Master Sparepart, Vendor & UOM', insertedOrUpdated: cnt, status: 'ok', detail: `${spRows.length} sparepart, ${vendorRows.length} vendor, ${uomRows.length} UOM` });
  }

  if (selected.has('gudang_purchasing')) {
    stepIdx += 1;
    onProgress({ domainId: 'gudang_purchasing', stepLabel: 'Mengimpor PR, PO & RO Gudangku...', completedSteps: stepIdx - 1, totalSteps, rowsProcessed: 0 });
    let cnt = 0;

    const { data: spDb } = await supabase.from('master_spareparts').select('id, id_item, part_code');
    const spByIdItem = new Map<string, string>();
    const spByCode = new Map<string, string>();
    for (const s of spDb || []) {
      if (s.id_item) spByIdItem.set(String(s.id_item), String(s.id));
      if (s.part_code) spByCode.set(String(s.part_code), String(s.id));
    }
    const resolveSpId = (idItem: string, partCode: string): string | null =>
      spByIdItem.get(idItem) || spByCode.get(partCode) || null;

    // 1. PR Headers & Items
    const prRows = sheetRows(wb, 'PR');
    const { data: exPrs } = await supabase.from('purchase_requests').select('id, req_code, nomor_pr');
    const prIdByNomor = new Map<string, string>();
    const prIdByCode = new Map<string, string>();
    for (const p of exPrs || []) {
      if (p.nomor_pr) prIdByNomor.set(String(p.nomor_pr), String(p.id));
      if (p.req_code) prIdByCode.set(String(p.req_code), String(p.id));
    }

    const prHeadersToInsert: Array<Record<string, unknown>> = [];
    const seenPrKeys = new Set<string>();
    let seqFallback = 1;
    for (const r of prRows) {
      const nomorPr = cleanStr(r['Nomor PR']);
      const idPengajuan = cleanStr(r['ID Pengajuan']);
      const key = nomorPr || idPengajuan || cleanStr(r['ID Baris PR']);
      if (!key || seenPrKeys.has(key)) continue;
      seenPrKeys.add(key);
      if (nomorPr && prIdByNomor.has(nomorPr)) continue;
      const tgl = parseExcelDate(r['Tgl Pengajuan']) || '2025-01-01';
      const reqCode =
        idPengajuan && /^REQ-/i.test(idPengajuan) && !prIdByCode.has(idPengajuan)
          ? idPengajuan
          : `REQ-IMP-${String(seenPrKeys.size).padStart(5, '0')}`;
      if (prIdByCode.has(reqCode)) continue;
      const m = nomorPr.match(/(\d+)$/);
      const batal = toBool(r['Batal'], false);
      prHeadersToInsert.push({
        req_code: reqCode,
        req_seq: m ? Number(m[1]) : seqFallback++,
        req_year: Number(tgl.slice(0, 4)) || 2025,
        tgl_pengajuan: tgl,
        diajukan_oleh: cleanStr(r['Diajukan Oleh']) || 'Impor Data Lama',
        nomor_pr: nomorPr,
        tgl_pr_acc: parseExcelDate(r['Tgl PR Acc']) || tgl,
        proyek: cleanStr(r['Proyek']),
        keterangan: cleanStr(r['Keterangan']),
        status: normalizePrStatus(r['Status'], batal),
        batal,
        alasan_batal: cleanStr(r['Alasan Batal']),
        created_at: parseExcelTimestamp(r['Dibuat']) || new Date().toISOString(),
      });
    }
    cnt += await upsertChunks('purchase_requests', prHeadersToInsert, 'req_code');

    const { data: allPrs } = await supabase.from('purchase_requests').select('id, req_code, nomor_pr');
    for (const p of allPrs || []) {
      if (p.nomor_pr) prIdByNomor.set(String(p.nomor_pr), String(p.id));
      if (p.req_code) prIdByCode.set(String(p.req_code), String(p.id));
    }

    const prItemPayloads = prRows
      .map((r) => {
        const lineCode = cleanStr(r['ID Baris PR']);
        const nomorPr = cleanStr(r['Nomor PR']);
        const prId = prIdByNomor.get(nomorPr) || prIdByCode.get(cleanStr(r['ID Pengajuan']));
        if (!lineCode || !prId) return null;
        const qty = Math.max(0.01, toNum(r['Qty'], 1));
        const batal = toBool(r['Batal'], false);
        const st = normalizePrStatus(r['Status'], batal);
        return {
          pr_id: prId,
          pr_line_code: lineCode,
          sparepart_id: resolveSpId(cleanStr(r['ID Item']), cleanStr(r['Kode Barang'])),
          id_item: cleanStr(r['ID Item']),
          part_code: cleanStr(r['Kode Barang']),
          kode_sku_accurate: cleanStr(r['Kode SKU (ID Accurate)']),
          nama_barang: cleanStr(r['Nama Barang']) || '-',
          jenis: normalizeSparepartJenis(r['Jenis']),
          tipe_item: cleanStr(r['Type']) || 'Rutin',
          proyek: cleanStr(r['Proyek']),
          mesin: cleanStr(r['Mesin']),
          qty,
          qty_po: st === 'Selesai PO' ? qty : 0,
          satuan: cleanStr(r['Satuan']).toLowerCase() || 'pcs',
          harga_estimasi: Math.max(0, toNum(r['Harga Estimasi'], 0)),
          total_estimasi: Math.max(0, toNum(r['Total Estimasi'], 0)),
          keterangan: cleanStr(r['Keterangan']),
          status: st,
          batal,
          alasan_batal: cleanStr(r['Alasan Batal']),
          created_at: parseExcelTimestamp(r['Dibuat']) || new Date().toISOString(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    cnt += await upsertChunks('purchase_request_items', prItemPayloads, 'pr_line_code');

    const { data: prItemsDb } = await supabase.from('purchase_request_items').select('id, pr_line_code');
    const prItemByLine = new Map((prItemsDb || []).map((i) => [String(i.pr_line_code), String(i.id)]));

    // 2. PO Headers & Items
    const { data: vendorsDb } = await supabase.from('vendors').select('id, nama_vendor');
    const vendorByName = new Map((vendorsDb || []).map((v) => [String(v.nama_vendor).toLowerCase(), String(v.id)]));

    const poRows = sheetRows(wb, 'PO');
    const poHdrMap = new Map<string, Record<string, unknown>>();
    for (const r of poRows) {
      const nomorPo = cleanStr(r['Nomor PO']);
      if (!nomorPo) continue;
      const subtotal = toNum(r['Subtotal'], 0);
      const nilaiPpn = toNum(r['Nilai PPN'], 0);
      const total = toNum(r['Total'], 0);
      const ditutup = toBool(r['Ditutup'], false);
      const st = normalizePoStatus(r['Status Terima'], ditutup, toNum(r['Sisa Qty'], 0));
      const ex = poHdrMap.get(nomorPo);
      if (!ex) {
        const penyedia = cleanStr(r['Penyedia']);
        poHdrMap.set(nomorPo, {
          nomor_po: nomorPo,
          pr_id: prIdByNomor.get(cleanStr(r['Nomor PR'])) || null,
          tgl_po: parseExcelDate(r['Tgl PO']) || '2025-01-01',
          est_tiba: parseExcelDate(r['Est. Tiba']),
          vendor_id: vendorByName.get(penyedia.toLowerCase()) || null,
          penyedia,
          ppn_enabled: toBool(r['PPN'], false),
          ppn_pct: Math.min(100, Math.max(0, toNum(r['PPN %'], 0))),
          subtotal,
          nilai_ppn: nilaiPpn,
          total,
          nomor_pa: cleanStr(r['Nomor PA']),
          tgl_pa: parseExcelDate(r['Tgl PA']),
          status: st,
          ditutup,
          alasan_tutup: cleanStr(r['Alasan Tutup']),
          keterangan: cleanStr(r['Keterangan']),
          created_by_name: 'impor',
          created_at: parseExcelTimestamp(r['Dibuat']) || new Date().toISOString(),
        });
      } else {
        ex.subtotal = Number(ex.subtotal) + subtotal;
        ex.nilai_ppn = Number(ex.nilai_ppn) + nilaiPpn;
        ex.total = Number(ex.total) + total;
        if (st === 'Sebagian' || (ex.status !== st && st !== 'Ditutup')) {
          ex.status = 'Sebagian';
        }
      }
    }
    cnt += await upsertChunks('purchase_orders', [...poHdrMap.values()], 'nomor_po');

    const { data: posDb } = await supabase.from('purchase_orders').select('id, nomor_po');
    const poByNomor = new Map((posDb || []).map((p) => [String(p.nomor_po), String(p.id)]));

    const poItemPayloads = poRows
      .map((r) => {
        const lineCode = cleanStr(r['ID Baris PO']);
        const poId = poByNomor.get(cleanStr(r['Nomor PO']));
        if (!lineCode || !poId) return null;
        const ditutup = toBool(r['Ditutup'], false);
        const sisaQty = Math.max(0, toNum(r['Sisa Qty'], 0));
        return {
          po_id: poId,
          po_line_code: lineCode,
          pr_item_id: prItemByLine.get(cleanStr(r['ID Baris PR'])) || null,
          nomor_pr: cleanStr(r['Nomor PR']),
          sparepart_id: resolveSpId(cleanStr(r['ID Item']), cleanStr(r['Kode Barang'])),
          id_item: cleanStr(r['ID Item']),
          part_code: cleanStr(r['Kode Barang']),
          nama_barang: cleanStr(r['Nama Barang']) || '-',
          jenis: normalizeSparepartJenis(r['Jenis']),
          satuan: cleanStr(r['Satuan']).toLowerCase() || 'pcs',
          qty: Math.max(0.01, toNum(r['Qty'], 1)),
          harga_satuan: Math.max(0, toNum(r['Harga Satuan'], 0)),
          diskon: Math.max(0, toNum(r['Diskon'], 0)),
          ppn_enabled: toBool(r['PPN'], false),
          ppn_pct: Math.min(100, Math.max(0, toNum(r['PPN %'], 0))),
          subtotal: toNum(r['Subtotal'], 0),
          nilai_ppn: toNum(r['Nilai PPN'], 0),
          total: toNum(r['Total'], 0),
          lacak_terima: toBool(r['Lacak Terima'], true),
          ditutup,
          alasan_tutup: cleanStr(r['Alasan Tutup']),
          qty_diterima: Math.max(0, toNum(r['Qty Diterima'], 0)),
          sisa_qty: sisaQty,
          status_terima: normalizePoStatus(r['Status Terima'], ditutup, sisaQty),
          durasi_pr_ke_po: toNullableNum(r['Durasi PR ke PO (hari)']) !== null ? Math.round(toNum(r['Durasi PR ke PO (hari)'])) : null,
          durasi_po_ke_ro: toNullableNum(r['Durasi PO ke RO (hari)']) !== null ? Math.round(toNum(r['Durasi PO ke RO (hari)'])) : null,
          created_at: parseExcelTimestamp(r['Dibuat']) || new Date().toISOString(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    cnt += await upsertChunks('purchase_order_items', poItemPayloads, 'po_line_code');

    const { data: poItemsDb } = await supabase.from('purchase_order_items').select('id, po_line_code, sparepart_id, jenis, satuan, harga_satuan');
    const poItemMap = new Map((poItemsDb || []).map((i) => [String(i.po_line_code), i]));

    // 3. RO Headers & Items
    const roRows = sheetRows(wb, 'RO');
    const roHdrMap = new Map<string, Record<string, unknown>>();
    for (const r of roRows) {
      const nomorRo = cleanStr(r['Nomor RO']);
      const poId = poByNomor.get(cleanStr(r['Nomor PO']));
      if (!nomorRo || !poId || roHdrMap.has(nomorRo)) continue;
      roHdrMap.set(nomorRo, {
        nomor_ro: nomorRo,
        po_id: poId,
        nomor_po: cleanStr(r['Nomor PO']),
        tgl_ro: parseExcelDate(r['Tgl RO']) || '2025-01-01',
        keterangan: cleanStr(r['Keterangan']),
        diterima_oleh_name: 'impor',
        created_at: parseExcelTimestamp(r['Dibuat']) || new Date().toISOString(),
      });
    }
    cnt += await upsertChunks('receiving_orders', [...roHdrMap.values()], 'nomor_ro');

    const { data: rosDb } = await supabase.from('receiving_orders').select('id, nomor_ro');
    const roByNomor = new Map((rosDb || []).map((r) => [String(r.nomor_ro), String(r.id)]));

    const roItemPayloads = roRows
      .map((r) => {
        const lineCode = cleanStr(r['ID Baris RO']);
        const roId = roByNomor.get(cleanStr(r['Nomor RO']));
        const poItem = poItemMap.get(cleanStr(r['ID Baris PO']));
        if (!lineCode || !roId || !poItem) return null;
        const qtyDiterima = Math.max(0, toNum(r['Qty Diterima'], 0));
        const harga = Number(poItem.harga_satuan || 0);
        return {
          ro_id: roId,
          ro_line_code: lineCode,
          po_item_id: poItem.id,
          sparepart_id: poItem.sparepart_id || resolveSpId(cleanStr(r['ID Item']), cleanStr(r['Kode Barang'])),
          id_item: cleanStr(r['ID Item']),
          part_code: cleanStr(r['Kode Barang']),
          nama_barang: cleanStr(r['Nama Barang']) || '-',
          jenis: poItem.jenis || 'Sparepart',
          satuan: cleanStr(r['Satuan']).toLowerCase() || String(poItem.satuan || 'pcs'),
          qty_diterima: qtyDiterima,
          harga_satuan_efektif: harga,
          nilai_ro: Math.round(qtyDiterima * harga * 100) / 100,
          keterangan: cleanStr(r['Keterangan']),
          created_at: parseExcelTimestamp(r['Dibuat']) || new Date().toISOString(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    cnt += await upsertChunks('receiving_order_items', roItemPayloads, 'ro_line_code');

    results.push({ domainId: 'gudang_purchasing', label: 'Pembelian PR, PO & RO', insertedOrUpdated: cnt, status: 'ok', detail: `${prItemPayloads.length} PR items, ${poItemPayloads.length} PO items, ${roItemPayloads.length} RO items` });
  }

  if (selected.has('gudang_ops')) {
    stepIdx += 1;
    onProgress({ domainId: 'gudang_ops', stepLabel: 'Mengimpor Permintaan Barang & Pergerakan Stok...', completedSteps: stepIdx - 1, totalSteps, rowsProcessed: 0 });
    let cnt = 0;

    const { data: spDb } = await supabase.from('master_spareparts').select('id, id_item, part_code');
    const spByIdItem = new Map<string, string>();
    const spByCode = new Map<string, string>();
    for (const s of spDb || []) {
      if (s.id_item) spByIdItem.set(String(s.id_item), String(s.id));
      if (s.part_code) spByCode.set(String(s.part_code), String(s.id));
    }

    const mrPayloads = sheetRows(wb, 'Permintaan Barang')
      .filter((r) => cleanStr(r['ID Permintaan']) && cleanStr(r['Nomor Permintaan']))
      .map((r) => {
        const prioRaw = cleanStr(r['Prioritas']).toLowerCase();
        const prioritas = prioRaw === 'low' ? 'Low' : prioRaw === 'high' ? 'High' : prioRaw === 'urgent' ? 'Urgent' : 'Normal';
        const stRaw = cleanStr(r['Status']).toLowerCase();
        const status = stRaw === 'diserahkan' ? 'Diserahkan' : stRaw === 'disetujui' ? 'Disetujui' : stRaw === 'ditolak' ? 'Ditolak' : stRaw.includes('batal') ? 'Dibatalkan' : 'Diajukan';
        return {
          req_code: cleanStr(r['ID Permintaan']),
          nomor_permintaan: cleanStr(r['Nomor Permintaan']),
          tanggal: parseExcelDate(r['Tanggal']) || '2026-01-01',
          area_departemen: cleanStr(r['Area / Departemen']) || 'Maintenance',
          prioritas,
          nama_teknisi: cleanStr(r['Nama Teknisi']),
          akun_pemohon_name: cleanStr(r['Akun Pemohon']),
          no_wo_mesin: cleanStr(r['No. WO / Mesin']),
          keterangan_tujuan: cleanStr(r['Keterangan / Tujuan']),
          divisi_pengambil: cleanStr(r['Divisi Pengambil']) || 'Maintenance',
          shift: normalizeShiftInt(r['Shift']),
          status,
          persetujuan_oleh_name: cleanStr(r['Persetujuan Oleh']),
          tgl_persetujuan: parseExcelTimestamp(r['Tgl Persetujuan']),
          alasan_tolak_batal: cleanStr(r['Alasan Tolak / Batal']),
          diserahkan_oleh_name: cleanStr(r['Diserahkan Oleh']),
          tgl_diserahkan: parseExcelTimestamp(r['Tgl Diserahkan']),
          created_at: parseExcelTimestamp(r['Dibuat']) || new Date().toISOString(),
        };
      });
    cnt += await upsertChunks('material_requests', mrPayloads, 'req_code');

    const { data: mrDb } = await supabase.from('material_requests').select('id, req_code');
    const mrByCode = new Map((mrDb || []).map((m) => [String(m.req_code), String(m.id)]));

    const mriPayloads = sheetRows(wb, 'Permintaan - Barang')
      .map((r) => {
        const lineCode = cleanStr(r['ID Baris']);
        const reqId = mrByCode.get(cleanStr(r['ID Permintaan']));
        if (!lineCode || !reqId) return null;
        const drRaw = cleanStr(r['Status DIT/RIT']).toLowerCase();
        const statusDitRit = drRaw === 'selesai' ? 'Selesai' : drRaw === 'menunggu rit' ? 'Menunggu RIT' : drRaw === 'menunggu pr' ? 'Menunggu PR' : 'Belum DIT';
        return {
          request_id: reqId,
          req_line_code: lineCode,
          sparepart_id: spByIdItem.get(cleanStr(r['ID Item'])) || spByCode.get(cleanStr(r['Kode Barang'])) || null,
          id_item: cleanStr(r['ID Item']),
          part_code: cleanStr(r['Kode Barang']),
          nama_barang: cleanStr(r['Nama Barang']) || '-',
          satuan: cleanStr(r['Satuan']).toLowerCase() || 'pcs',
          qty: Math.max(0.01, toNum(r['Qty'], 1)),
          keterangan: cleanStr(r['Keterangan']),
          barang_baru: toBool(r['Barang Baru'], false),
          nomor_pr_dibuat: cleanStr(r['Nomor PR Dibuat']),
          nomor_dit: cleanStr(r['Nomor DIT']),
          tgl_dit: parseExcelDate(r['Tgl DIT']),
          nomor_rit: cleanStr(r['Nomor RIT']),
          tgl_rit: parseExcelDate(r['Tgl RIT']),
          dit_oleh: cleanStr(r['DIT Dicatat Oleh']),
          rit_oleh: cleanStr(r['RIT Dicatat Oleh']),
          status_dit_rit: statusDitRit,
          created_at: parseExcelTimestamp(r['Dibuat']) || new Date().toISOString(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    cnt += await upsertChunks('material_request_items', mriPayloads, 'req_line_code');

    const { data: exMovs } = await supabase.from('sparepart_transactions').select('id_mutasi').not('id_mutasi', 'is', null);
    const movSet = new Set((exMovs || []).map((m) => String(m.id_mutasi)));
    const movPayloads = sheetRows(wb, 'Pergerakan Stok')
      .map((r) => {
        const idMutasi = cleanStr(r['ID Mutasi']);
        const spId = spByIdItem.get(cleanStr(r['ID Item'])) || spByCode.get(cleanStr(r['Kode Barang']));
        if (!idMutasi || !spId || movSet.has(idMutasi)) return null;
        movSet.add(idMutasi);
        const masuk = Math.max(0, toNum(r['Masuk'], 0));
        const keluar = Math.max(0, toNum(r['Keluar'], 0));
        const qty = Math.max(0.01, masuk > 0 ? masuk : keluar > 0 ? keluar : 1);
        return {
          id_mutasi: idMutasi,
          tanggal_transaksi: parseExcelDate(r['Tanggal']) || '2026-01-01',
          sparepart_id: spId,
          tx_type: normalizeTxType(r['Tipe'], masuk, keluar),
          qty,
          masuk,
          keluar,
          doc_no: cleanStr(r['No. Dokumen']),
          ref_id: cleanStr(r['Ref ID']),
          area_mesin: cleanStr(r['Area / Mesin']),
          oleh_penerima: cleanStr(r['Oleh / Penerima']),
          notes: cleanStr(r['Keterangan']),
          nomor_dit: cleanStr(r['Nomor DIT']),
          tgl_dit: parseExcelDate(r['Tgl DIT']),
          nomor_rit: cleanStr(r['Nomor RIT']),
          tgl_rit: parseExcelDate(r['Tgl RIT']),
          dit_oleh: cleanStr(r['DIT Dicatat Oleh']),
          rit_oleh: cleanStr(r['RIT Dicatat Oleh']),
          input_unit: cleanStr(r['Satuan']).toLowerCase() || 'pcs',
          input_qty: qty,
          conversion_factor: 1,
          created_at: parseExcelTimestamp(r['Dibuat']) || new Date().toISOString(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    cnt += await insertChunks('sparepart_transactions', movPayloads);

    results.push({ domainId: 'gudang_ops', label: 'Permintaan Barang & Mutasi Stok', insertedOrUpdated: cnt, status: 'ok', detail: `${mrPayloads.length} permintaan, ${movPayloads.length} mutasi baru` });
  }

  if (selected.has('gudang_logs')) {
    stepIdx += 1;
    onProgress({ domainId: 'gudang_logs', stepLabel: 'Mengimpor Notifikasi, Log & Error Log Gudangku...', completedSteps: stepIdx - 1, totalSteps, rowsProcessed: 0 });
    let cnt = 0;

    const { data: exNotif } = await supabase.from('notifications').select('legacy_id').not('legacy_id', 'is', null);
    const notifSet = new Set((exNotif || []).map((n) => String(n.legacy_id)));
    const notifPayloads = sheetRows(wb, 'Notifikasi')
      .filter((r) => cleanStr(r['ID']) && cleanStr(r['Judul']) && !notifSet.has(`GDK-${cleanStr(r['ID'])}`))
      .map((r) => ({
        legacy_id: `GDK-${cleanStr(r['ID'])}`,
        target_audience: cleanStr(r['Untuk']) ? cleanStr(r['Untuk']).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : ['super_admin', 'admin', 'admin_wh'],
        judul: cleanStr(r['Judul']),
        pesan: cleanStr(r['Isi']) || '-',
        tautan_modul: 'gdk_purchasing',
        ref_id: cleanStr(r['Ref']),
        tipe: 'info',
        read_by: toBool(r['Dibaca'], false) ? ['impor'] : [],
        created_at: parseExcelTimestamp(r['Waktu']) || new Date().toISOString(),
      }));
    cnt += await insertChunks('notifications', notifPayloads);

    const { data: exAudit } = await supabase.from('audit_logs').select('occurred_at, username, aksi, modul').limit(3000);
    const auditSet = new Set((exAudit || []).map((a) => `${new Date(a.occurred_at).toISOString().slice(0, 19)}|${a.username}|${a.aksi}|${a.modul}`));
    const auditPayloads = sheetRows(wb, 'Log')
      .map((r) => {
        const ts = parseExcelTimestamp(r['Waktu']);
        if (!ts) return null;
        const username = cleanStr(r['User']) || 'system';
        const aksi = cleanStr(r['Aksi']) || 'INFO';
        const modul = cleanStr(r['Jenis']) || 'gudangku';
        const key = `${new Date(ts).toISOString().slice(0, 19)}|${username}|${aksi}|${modul}`;
        if (auditSet.has(key)) return null;
        auditSet.add(key);
        return {
          occurred_at: ts,
          username,
          aksi,
          modul,
          detail: cleanStr(r['Detail']),
          device_info: 'Gudangku Legacy',
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    cnt += await insertChunks('audit_logs', auditPayloads);

    const { data: exErrs } = await supabase.from('system_error_logs').select('occurred_at, message').limit(1000);
    const errSet = new Set((exErrs || []).map((e) => `${new Date(e.occurred_at).toISOString().slice(0, 19)}|${e.message}`));
    const errPayloads = sheetRows(wb, '_ErrorLog')
      .map((r) => {
        const ts = parseExcelTimestamp(r['Waktu']);
        const msg = cleanStr(r['Pesan']);
        if (!ts || !msg) return null;
        const key = `${new Date(ts).toISOString().slice(0, 19)}|${msg}`;
        if (errSet.has(key)) return null;
        errSet.add(key);
        const lvl = cleanStr(r['Level']).toLowerCase();
        return {
          occurred_at: ts,
          username: cleanStr(r['User']) || 'system',
          modul: cleanStr(r['Sumber']) || 'gudangku',
          severity: ['info', 'warning', 'error', 'critical'].includes(lvl) ? lvl : 'error',
          error_code: cleanStr(r['ReqId']),
          message: msg,
          context: { endpoint: cleanStr(r['Endpoint']), stack: cleanStr(r['Stack']), raw: cleanStr(r['Konteks']) },
          resolved: true,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    cnt += await insertChunks('system_error_logs', errPayloads);

    results.push({ domainId: 'gudang_logs', label: 'Notifikasi & Log Gudangku', insertedOrUpdated: cnt, status: 'ok', detail: `${notifPayloads.length} notif, ${auditPayloads.length} audit, ${errPayloads.length} error log` });
  }

  return results;
}

async function importLbiLayoutJson(
  payload: LbiJsonPayload,
  onProgress: (ev: ImportProgressEvent) => void
): Promise<ImportDomainResult[]> {
  onProgress({ domainId: 'lbi_layout', stepLabel: 'Mengimpor Area, CAD Shapes, Room Labels & Titik Layer LBI...', completedSteps: 0, totalSteps: 1, rowsProcessed: 0 });
  let cnt = 0;

  const areas = payload.areas || {};
  const areaPayloads = Object.entries(areas).map(([areaKey, val], idx) => ({
    area_key: areaKey,
    title: cleanStr(val.title) || areaKey,
    gedung: areaKey.startsWith('lbi2') ? 'LBI 2' : 'LBI 1',
    canvas_width: 1320,
    canvas_height: 820,
    sort_order: idx + 1,
    typography: payload.typography || {},
  }));
  cnt += await upsertChunks('lbi_areas', areaPayloads, 'area_key');

  const { data: areasDb } = await supabase.from('lbi_areas').select('id, area_key');
  const areaIdByKey = new Map((areasDb || []).map((a) => [String(a.area_key), String(a.id)]));

  // Master Specs
  const specPayloads = (payload.masterLamps || [])
    .filter((m) => cleanStr(m.id))
    .map((m) => ({
      spec_code: cleanStr(m.id),
      layer_key: cleanStr(m.layer) || 'penerangan',
      name: cleanStr(m.name) || cleanStr(m.id),
      item_type: cleanStr(m.type) || 'tl_h',
      brand: cleanStr(m.brand),
      watt: cleanStr(m.watt),
      target_hours: Math.max(100, Math.round(toNum(m.targetHours, 12000))),
      kode_part: cleanStr(m.kodePart),
      default_props: m,
      is_active: true,
    }));
  cnt += await upsertChunks('lbi_master_specs', specPayloads, 'spec_code');

  const { data: exShapes } = await supabase.from('lbi_cad_shapes').select('area_id, shape_code');
  const shapeSet = new Set((exShapes || []).map((s) => `${s.area_id}|${s.shape_code}`));
  const shapePayloads: Array<Record<string, unknown>> = [];

  const { data: exRooms } = await supabase.from('lbi_room_labels').select('area_id, label_code');
  const roomSet = new Set((exRooms || []).map((r) => `${r.area_id}|${r.label_code}`));
  const roomPayloads: Array<Record<string, unknown>> = [];

  for (const [areaKey, val] of Object.entries(areas)) {
    const areaId = areaIdByKey.get(areaKey);
    if (!areaId) continue;

    (val.shapes || []).forEach((s, idx) => {
      const code = cleanStr(s.id) || `shp_${idx}`;
      if (shapeSet.has(`${areaId}|${code}`)) return;
      shapeSet.add(`${areaId}|${code}`);
      shapePayloads.push({
        area_id: areaId,
        shape_code: code,
        shape_type: cleanStr(s.type) || 'rect',
        x: toNullableNum(s.x),
        y: toNullableNum(s.y),
        w: toNullableNum(s.w),
        h: toNullableNum(s.h),
        x1: toNullableNum(s.x1),
        y1: toNullableNum(s.y1),
        x2: toNullableNum(s.x2),
        y2: toNullableNum(s.y2),
        size: toNullableNum(s.size),
        rotation: toNum(s.rotation, 0),
        flip: Boolean(s.flip),
        points: Array.isArray(s.points) ? s.points : null,
        stroke: cleanStr(s.stroke) || '#1e293b',
        stroke_width: toNum(s.strokeWidth, 2),
        fill: cleanStr(s.fill) || 'none',
        dashed: Boolean(s.dashed),
        sort_order: idx + 1,
      });
    });

    (val.rooms || []).forEach((rm, idx) => {
      const code = cleanStr(rm.id) || `rm_${idx}`;
      if (roomSet.has(`${areaId}|${code}`)) return;
      roomSet.add(`${areaId}|${code}`);
      roomPayloads.push({
        area_id: areaId,
        label_code: code,
        name: cleanStr(rm.name) || code,
        x_pct: toNum(rm.x, 50),
        y_pct: toNum(rm.y, 50),
        custom_font_size: toNullableNum(rm.customFontSize) !== null ? Math.round(toNum(rm.customFontSize)) : null,
        rotation: toNum(rm.rotation, 0),
        sort_order: idx + 1,
      });
    });
  }
  cnt += await insertChunks('lbi_cad_shapes', shapePayloads);
  cnt += await insertChunks('lbi_room_labels', roomPayloads);

  const { data: exItems } = await supabase.from('lbi_layout_items').select('area_id, layer_key, item_code');
  const itemSet = new Set((exItems || []).map((i) => `${i.area_id}|${i.layer_key}|${i.item_code}`));
  const itemPayloads: Array<Record<string, unknown>> = [];

  for (const [layerKey, areaMap] of Object.entries(payload.layers || {})) {
    for (const [areaKey, list] of Object.entries(areaMap || {})) {
      const areaId = areaIdByKey.get(areaKey);
      if (!areaId || !Array.isArray(list)) continue;
      for (const it of list) {
        const code = cleanStr(it.id);
        if (!code || itemSet.has(`${areaId}|${layerKey}|${code}`)) continue;
        itemSet.add(`${areaId}|${layerKey}|${code}`);
        const rawSt = cleanStr(it.status).toLowerCase();
        const status = rawSt === 'broken' || rawSt === 'rusak' ? 'broken' : rawSt === 'warning' || rawSt === 'waspada' ? 'warning' : 'normal';
        itemPayloads.push({
          area_id: areaId,
          layer_key: layerKey,
          item_code: code,
          item_type: cleanStr(it.type) || 'tl_h',
          room_name: cleanStr(it.room),
          x_pct: toNum(it.x, 50),
          y_pct: toNum(it.y, 50),
          rotation: toNum(it.rotation, 0),
          scale: toNum(it.scale, 1),
          status,
          spec_name: cleanStr(it.spec),
          brand: cleanStr(it.brand),
          model: cleanStr(it.model),
          watt: cleanStr(it.watt),
          installed_at: parseExcelDate(it.installedAt) || '2026-01-01',
          daily_hours: toNum(it.dailyHours, 16),
          target_hours: Math.max(100, Math.round(toNum(it.targetHours, 12000))),
          pcs: Math.max(1, Math.round(toNum(it.pcs, 1))),
          rusak_pcs: Math.max(0, Math.round(toNum(it.rusakPcs, 0))),
          extra_props: it,
        });
      }
    }
  }
  cnt += await insertChunks('lbi_layout_items', itemPayloads);

  return [
    {
      domainId: 'lbi_layout',
      label: 'Layout LBI Multi-Layer & Web-CAD',
      insertedOrUpdated: cnt,
      status: 'ok',
      detail: `${areaPayloads.length} area, ${shapePayloads.length} shapes baru, ${roomPayloads.length} label baru, ${itemPayloads.length} titik baru`,
    },
  ];
}

export async function executeLegacyImport(
  inspected: InspectedLegacyFile,
  selectedDomainIds: string[],
  onProgress: (ev: ImportProgressEvent) => void
): Promise<ImportDomainResult[]> {
  const selected = new Set(selectedDomainIds);
  if (inspected.kind === 'cmms_xlsx' && inspected.workbook) {
    return importCmmsWorkbook(inspected.workbook, selected, onProgress);
  }
  if (inspected.kind === 'gudangku_xlsx' && inspected.workbook) {
    return importGudangkuWorkbook(inspected.workbook, selected, onProgress);
  }
  if (inspected.kind === 'lbi_json' && inspected.lbiPayload) {
    if (!selected.has('lbi_layout')) return [];
    return importLbiLayoutJson(inspected.lbiPayload, onProgress);
  }
  throw new Error('Payload file migrasi tidak lengkap.');
}
