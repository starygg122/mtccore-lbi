// ============================================================================
// MTCCore LBI — Fase 7: Legacy Excel/JSON Parsers & Normalizers
// Dipakai oleh scripts/migrate/generate-phase7-sql.mjs & run-migration.mjs
// ============================================================================

export function cleanStr(val) {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\0/g, '').trim();
}

export function toNum(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const cleaned = typeof val === 'string' ? val.replace(/,/g, '').trim() : val;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

export function toNullableNum(val) {
  if (val === null || val === undefined || val === '') return null;
  const cleaned = typeof val === 'string' ? val.replace(/,/g, '.').trim() : val;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function toBool(val, fallback = false) {
  if (typeof val === 'boolean') return val;
  const s = cleanStr(val).toLowerCase();
  if (!s) return fallback;
  if (['ya', 'yes', 'true', '1', 'aktif', 'sudah'].includes(s)) return true;
  if (['tidak', 'no', 'false', '0', 'nonaktif', 'belum'].includes(s)) return false;
  return fallback;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function parseExcelDate(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    // Excel epoch: 1899-12-30 UTC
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

export function parseExcelTimestamp(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    const ms = Math.round((val - 25569) * 86400 * 1000);
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      const y = d.getUTCFullYear();
      const mo = pad2(d.getUTCMonth() + 1);
      const da = pad2(d.getUTCDate());
      const hh = pad2(d.getUTCHours());
      const mm = pad2(d.getUTCMinutes());
      const ss = pad2(d.getUTCSeconds());
      return `${y}-${mo}-${da}T${hh}:${mm}:${ss}+07:00`;
    }
  }
  const s = cleanStr(val);
  if (!s) return null;
  const dmyTime = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (dmyTime) {
    const y = dmyTime[3];
    const mo = pad2(Number(dmyTime[2]));
    const da = pad2(Number(dmyTime[1]));
    const hh = pad2(Number(dmyTime[4] || 0));
    const mm = pad2(Number(dmyTime[5] || 0));
    const ss = pad2(Number(dmyTime[6] || 0));
    return `${y}-${mo}-${da}T${hh}:${mm}:${ss}+07:00`;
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

export function parseExcelTime(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    const totalSec = Math.round((val % 1) * 86400);
    const hh = Math.floor(totalSec / 3600) % 24;
    const mm = Math.floor((totalSec % 3600) / 60);
    const ss = totalSec % 60;
    return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
  }
  const s = cleanStr(val);
  const m = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    return `${pad2(Number(m[1]) % 24)}:${pad2(Number(m[2]) % 60)}:${pad2(Number(m[3] || 0) % 60)}`;
  }
  return null;
}

export function normalizeAssetDivisi(raw, lokasiRaw = '') {
  const s = cleanStr(raw).toLowerCase();
  const l = cleanStr(lokasiRaw).toLowerCase();
  if (s === 'facility' || l.includes('fac')) return 'Facility';
  if (s === 'utility' || l.includes('utl') || l.includes('kompresor')) return 'Utility';
  if (s.includes('produksi') || s.includes('mesin')) return 'Mesin Produksi';
  return l.includes('fac') ? 'Facility' : 'Mesin Produksi';
}

export function normalizeAssetGedung(gedungOrArea, lokasiRaw = '') {
  const g = cleanStr(gedungOrArea).toLowerCase();
  const l = cleanStr(lokasiRaw).toLowerCase();
  if (g.includes('seaweed') || l.includes('seaweed')) return 'LBI 2 - Seaweed';
  if (g.includes('mandu') || l.includes('lbi 2') || g.includes('lbi 2')) return 'LBI 2 - Mandu';
  return 'LBI 1';
}

export function normalizeAssetLokasi(lokasiRaw, divisi, gedungArea) {
  const l = cleanStr(lokasiRaw);
  if (['Mesin LBI 1', 'Mesin LBI 2', 'Fac & Utl LBI 1', 'Fac & Utl LBI 2'].includes(l)) {
    return l;
  }
  const isLbi2 = gedungArea.startsWith('LBI 2');
  const isFacUtl = divisi === 'Facility' || divisi === 'Utility';
  if (isLbi2 && isFacUtl) return 'Fac & Utl LBI 2';
  if (isLbi2) return 'Mesin LBI 2';
  if (isFacUtl) return 'Fac & Utl LBI 1';
  return 'Mesin LBI 1';
}

export function normalizeAssetFacility(gedungArea) {
  return gedungArea.startsWith('LBI 2') ? 'LBI 2' : 'LBI 1';
}

export function normalizeAssetStatus(raw) {
  const s = cleanStr(raw).toLowerCase();
  if (!s || s === 'aktif' || s === 'active' || s === 'running' || s === 'operasional') {
    return 'Operasional';
  }
  if (s.includes('maint') || s.includes('perbaik')) return 'Maintenance';
  if (s.includes('break') || s.includes('rusak') || s.includes('stop')) return 'Breakdown';
  if (s.includes('nonaktif') || s.includes('dispos') || s.includes('standby')) return 'Standby';
  return 'Operasional';
}

export function normalizeKritikalitas(raw) {
  const s = cleanStr(raw).toLowerCase();
  if (s === 'a' || s === 'critical' || s === 'kritis') return 'Critical';
  if (s === 'b' || s === 'high' || s === 'tinggi') return 'High';
  if (s === 'low' || s === 'rendah' || s === 'd') return 'Low';
  return 'Medium';
}

export function normalizeSparepartJenis(raw) {
  const s = cleanStr(raw).toLowerCase();
  if (s.includes('consum')) return 'Consumable';
  if (s.includes('tool') || s.includes('alat')) return 'Tool';
  if (s.includes('jasa') || s.includes('service')) return 'Jasa';
  if (s.includes('project') || s.includes('sumur')) return 'Project';
  return 'Sparepart';
}

export function normalizeSparepartVerifikasi(raw) {
  const s = cleanStr(raw).toLowerCase();
  return s === 'sudah' || s === 'terverifikasi' || s === 'ya' ? 'Terverifikasi' : 'Belum';
}

export function normalizePmFrekuensi(raw) {
  const s = cleanStr(raw).toLowerCase();
  if (s.includes('hari')) return 'Harian';
  if (s.includes('minggu')) return 'Mingguan';
  if (s.includes('triwulan') || s.includes('3 bulan') || s.includes('kuartal')) return 'Triwulan';
  if (s.includes('tahun')) return 'Tahunan';
  return 'Bulanan';
}

export function normalizePmHasil(raw) {
  const s = cleanStr(raw).toLowerCase();
  if (s.includes('ng') || s.includes('temuan') || s.includes('rusak')) return 'Ada Temuan NG';
  if (s.includes('tindak') || s.includes('lanjut')) return 'Perlu Tindak Lanjut';
  return 'Normal';
}

export function normalizeChecklistTipe(raw) {
  const s = cleanStr(raw).toLowerCase();
  if (s === 'angka' || s === 'number') return 'angka';
  if (s === 'teks' || s === 'text') return 'teks';
  return 'ok_ng';
}

export function normalizeWoStatus(raw) {
  const valid = ['Approval', 'Open', 'In Progress', 'Waiting Part', 'Kurang TTD', 'Done', 'Verified', 'Cancelled'];
  const s = cleanStr(raw);
  const found = valid.find((v) => v.toLowerCase() === s.toLowerCase());
  if (found) return found;
  if (s.toLowerCase().includes('verif')) return 'Verified';
  if (s.toLowerCase().includes('cancel') || s.toLowerCase().includes('batal')) return 'Cancelled';
  if (s.toLowerCase().includes('done') || s.toLowerCase().includes('selesai')) return 'Done';
  return 'Open';
}

export function normalizeWoPriority(raw) {
  const valid = ['Low', 'Medium', 'High', 'Critical'];
  const s = cleanStr(raw);
  return valid.find((v) => v.toLowerCase() === s.toLowerCase()) || 'Medium';
}

export function normalizeActivityStatus(raw) {
  const s = cleanStr(raw).toLowerCase();
  if (s === 'done' || s === 'selesai' || s === 'final') return 'Selesai';
  if (s === 'in progress') return 'In Progress';
  if (s === 'pending') return 'Pending';
  return 'Open';
}

export function normalizeShiftInt(raw) {
  const s = cleanStr(raw).toLowerCase();
  if (s === '1' || s === 's1' || s.includes('pagi') || s.includes('shift 1')) return 1;
  if (s === '2' || s === 's2' || s.includes('siang') || s.includes('sore') || s.includes('shift 2')) return 2;
  if (s === '3' || s === 's3' || s.includes('malam') || s.includes('shift 3')) return 3;
  return 1;
}

export function normalizePrStatus(raw, batal = false) {
  if (batal) return 'Dibatalkan';
  const s = cleanStr(raw).toLowerCase();
  if (s.includes('batal')) return 'Dibatalkan';
  if (s === 'diterima' || s === 'sudah po' || s === 'selesai po' || s === 'full po') return 'Selesai PO';
  if (s.includes('sebagian') || s.includes('partial')) return 'Sebagian PO';
  if (s.includes('acc')) return 'Menunggu acc';
  return 'Menunggu PO';
}

export function normalizePoStatus(raw, ditutup = false, sisaQty = 0) {
  if (ditutup) return 'Ditutup';
  const s = cleanStr(raw).toLowerCase();
  if (s === 'diterima' || s === 'tidak dilacak') return 'Diterima';
  if (s === 'sebagian') return 'Sebagian';
  if (s === 'ditutup') return 'Ditutup';
  if (sisaQty <= 0 && s !== 'belum diterima') return 'Diterima';
  return 'Belum diterima';
}

export function normalizeMaterialReqStatus(raw) {
  const s = cleanStr(raw).toLowerCase();
  if (s === 'diserahkan') return 'Diserahkan';
  if (s === 'disetujui') return 'Disetujui';
  if (s === 'ditolak') return 'Ditolak';
  if (s.includes('batal')) return 'Dibatalkan';
  return 'Diajukan';
}

export function normalizeDitRitStatus(raw) {
  const s = cleanStr(raw).toLowerCase();
  if (s === 'selesai') return 'Selesai';
  if (s === 'menunggu rit') return 'Menunggu RIT';
  if (s === 'menunggu pr') return 'Menunggu PR';
  return 'Belum DIT';
}

export function normalizeTxType(raw, masuk = 0, keluar = 0) {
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

export function normalizeNotifTipe(raw) {
  const s = cleanStr(raw).toLowerCase();
  if (s === 'kritis' || s === 'darurat') return 'kritis';
  if (s === 'waspada' || s === 'approval') return 'waspada';
  if (s === 'sukses' || s === 'closing') return 'sukses';
  return 'info';
}

export function normalizeIssueStatus(raw) {
  const s = cleanStr(raw).toLowerCase();
  if (s === 'ditutup' || s === 'selesai') return 'Ditutup';
  if (s.includes('wo') || s === 'diproses' || s.includes('kerah')) return 'Tim dikerahkan & Jadi WO';
  return 'Baru';
}

export function normalizeIssueDepartemen(raw) {
  const s = cleanStr(raw).toLowerCase();
  if (s.includes('ware') || s.includes('gudang') || s === 'wh') return 'Warehouse';
  if (s.includes('qc') || s.includes('quality')) return 'QC';
  if (s.includes('mtc') || s.includes('maint')) return 'Maintenance';
  if (s.includes('prod')) return 'Produksi';
  return 'Lainnya';
}

// SQL Literal Helpers
export function sqlStr(val) {
  if (val === null || val === undefined) return 'NULL';
  return `'${cleanStr(val).replace(/'/g, "''")}'`;
}

export function sqlNonNullStr(val, fallback = '') {
  const s = cleanStr(val);
  return sqlStr(s || fallback);
}

export function sqlNum(val, fallback = 0) {
  const n = toNum(val, fallback);
  return String(n);
}

export function sqlNullableNum(val) {
  const n = toNullableNum(val);
  return n === null ? 'NULL' : String(n);
}

export function sqlInt(val, fallback = 0) {
  const n = Math.round(toNum(val, fallback));
  return String(n);
}

export function sqlNullableInt(val) {
  const n = toNullableNum(val);
  return n === null ? 'NULL' : String(Math.round(n));
}

export function sqlBool(val, fallback = false) {
  return toBool(val, fallback) ? 'true' : 'false';
}

export function sqlDate(val) {
  const d = parseExcelDate(val);
  return d ? `'${d}'::date` : 'NULL';
}

export function sqlTs(val) {
  const t = parseExcelTimestamp(val);
  return t ? `'${t}'::timestamptz` : 'NULL';
}

export function sqlTime(val) {
  const t = parseExcelTime(val);
  return t ? `'${t}'::time` : 'NULL';
}

export function sqlJson(obj) {
  return `${sqlStr(JSON.stringify(obj))}::jsonb`;
}
