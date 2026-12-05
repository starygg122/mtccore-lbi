import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';
import {
  cleanStr,
  normalizeActivityStatus,
  normalizeAssetDivisi,
  normalizeAssetFacility,
  normalizeAssetGedung,
  normalizeAssetLokasi,
  normalizeAssetStatus,
  normalizeChecklistTipe,
  normalizeDitRitStatus,
  normalizeIssueDepartemen,
  normalizeIssueStatus,
  normalizeKritikalitas,
  normalizeMaterialReqStatus,
  normalizeNotifTipe,
  normalizePmFrekuensi,
  normalizePmHasil,
  normalizePoStatus,
  normalizePrStatus,
  normalizeShiftInt,
  normalizeSparepartJenis,
  normalizeSparepartVerifikasi,
  normalizeTxType,
  normalizeWoPriority,
  normalizeWoStatus,
  parseExcelDate,
  parseExcelTimestamp,
  sqlBool,
  sqlDate,
  sqlInt,
  sqlJson,
  sqlNonNullStr,
  sqlNullableInt,
  sqlNum,
  sqlStr,
  sqlTime,
  sqlTs,
  toBool,
  toNullableNum,
  toNum,
} from './legacy-parsers.mjs';

const ROOT = process.cwd();
const CMMS_XLSX = path.join(ROOT, 'docs', 'CMMS MTC Database.xlsx');
const GUDANG_XLSX = path.join(ROOT, 'docs', 'Gudangku', 'Gudangku - Upd merged CostCo.xlsx');
const OUT_DIR = path.join(ROOT, 'supabase', 'migrations', 'seed_phase7');

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const oldFile of fs.readdirSync(OUT_DIR)) {
  if (oldFile.endsWith('.sql')) {
    fs.unlinkSync(path.join(OUT_DIR, oldFile));
  }
}

const wbCmms = XLSX.readFile(CMMS_XLSX);
const wbGudang = XLSX.readFile(GUDANG_XLSX);

function sheetRows(wb, name) {
  const ws = wb.Sheets[name];
  if (!ws) return [];
  return XLSX.utils.sheet_to_json(ws, { defval: '' });
}

function writeSqlFile(basePrefix, title, statements, maxBytes = 320 * 1024) {
  const parts = [];
  let current = [];
  let currentBytes = 0;

  for (const stmt of statements) {
    const stmtBytes = Buffer.byteLength(stmt + '\n', 'utf8');
    if (current.length > 0 && currentBytes + stmtBytes > maxBytes) {
      parts.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(stmt);
    currentBytes += stmtBytes;
  }
  if (current.length > 0) parts.push(current);

  parts.forEach((chunk, idx) => {
    const partSuffix = parts.length > 1 ? `_part${String(idx + 1).padStart(2, '0')}` : '';
    const filename = `${basePrefix}${partSuffix}.sql`;
    const header = [
      '-- ============================================================================',
      `-- MTCCore LBI — FASE 7 Seed Data: ${title}${parts.length > 1 ? ` (Bagian ${idx + 1}/${parts.length})` : ''}`,
      '-- Dihasilkan otomatis oleh scripts/migrate/generate-phase7-sql.mjs',
      '-- 100% Idempoten (ON CONFLICT DO NOTHING / WHERE NOT EXISTS).',
      '-- ============================================================================',
      '',
      'BEGIN;',
      '',
    ];
    const footer = ['', 'COMMIT;', ''];
    const fullPath = path.join(OUT_DIR, filename);
    fs.writeFileSync(fullPath, [...header, ...chunk, ...footer].join('\n'), 'utf8');
    const sizeKb = (fs.statSync(fullPath).size / 1024).toFixed(1);
    console.log(`  Wrote ${path.relative(ROOT, fullPath)} (${sizeKb} KB, ${chunk.length} lines)`);
  });
}

// ============================================================================
// FILE 01: MASTERS (Kategori, UOM, Vendor, Teknisi, Master Mesin, Spek, Sparepart)
// ============================================================================
function build01Masters() {
  const stmts = [];

  // 1. Kategori Sparepart
  const katRows = sheetRows(wbGudang, 'Kategori');
  stmts.push('-- 1. Sparepart Categories');
  for (const r of katRows) {
    const kat = cleanStr(r['Kategori']);
    if (!kat) continue;
    stmts.push(
      `INSERT INTO public.sparepart_categories (kategori, kode_prefix, lacak_stok, urut, is_active) VALUES (${sqlStr(kat)}, ${sqlNonNullStr(r['Kode Barang'])}, ${sqlBool(r['Lacak Stok'], true)}, ${sqlInt(r['Urut'], 10)}, true) ON CONFLICT (kategori) DO NOTHING;`
    );
  }

  // 2. UOM Units (extract all unique Satuan from Master Sparepart, PR, PO, RO)
  const uomSet = new Set();
  for (const r of sheetRows(wbGudang, 'Master Sparepart')) {
    const u = cleanStr(r['Satuan']).toLowerCase();
    if (u) uomSet.add(u);
  }
  for (const r of sheetRows(wbGudang, 'PR')) {
    const u = cleanStr(r['Satuan']).toLowerCase();
    if (u) uomSet.add(u);
  }
  for (const r of sheetRows(wbGudang, 'PO')) {
    const u = cleanStr(r['Satuan']).toLowerCase();
    if (u) uomSet.add(u);
  }
  stmts.push('', '-- 2. UOM Units dari Excel');
  for (const kode of [...uomSet].sort()) {
    stmts.push(
      `INSERT INTO public.uom_units (kode_satuan, nama_satuan, deskripsi, is_active) VALUES (${sqlStr(kode)}, ${sqlStr(kode.toUpperCase())}, 'Satuan migrasi Gudangku', true) ON CONFLICT (kode_satuan) DO NOTHING;`
    );
  }

  // 3. Vendors
  const vendorRows = sheetRows(wbGudang, 'Vendor');
  stmts.push('', '-- 3. Master Vendors');
  for (const r of vendorRows) {
    const code = cleanStr(r['ID Vendor']);
    const nama = cleanStr(r['Nama Vendor']);
    if (!code || !nama) continue;
    const status = cleanStr(r['Status']).toLowerCase() === 'nonaktif' ? 'Nonaktif' : 'Aktif';
    stmts.push(
      `INSERT INTO public.vendors (vendor_code, nama_vendor, kontak, telepon, email, alamat, catatan, status) VALUES (${sqlStr(code)}, ${sqlStr(nama)}, ${sqlNonNullStr(r['Kontak'])}, ${sqlNonNullStr(r['Telepon'])}, ${sqlNonNullStr(r['Email'])}, ${sqlNonNullStr(r['Alamat'])}, ${sqlNonNullStr(r['Catatan'])}, ${sqlStr(status)}) ON CONFLICT (vendor_code) DO NOTHING;`
    );
  }

  // 4. Teknisi (gabung Master_Teknisi CMMS + Teknisi Gudangku)
  const tekMap = new Map();
  for (const r of sheetRows(wbCmms, 'Master_Teknisi')) {
    const nama = cleanStr(r['Nama']);
    if (!nama) continue;
    tekMap.set(nama.toLowerCase(), {
      legacy_tek_id: null,
      nama,
      inisial: nama.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase(),
      jabatan: cleanStr(r['Jabatan']) || 'Teknisi MTC',
      nik: cleanStr(r['NIK']),
      no_hp: cleanStr(r['HP']),
      divisi: 'Maintenance',
      shift_default: null,
      status_kepegawaian: cleanStr(r['Status']) || 'Tetap',
      tgl_awal: parseExcelDate(r['Awal']),
      tgl_akhir: parseExcelDate(r['Akhir']),
      catatan: cleanStr(r['Catatan']),
      is_active: toBool(r['Aktif'], true),
    });
  }
  for (const r of sheetRows(wbGudang, 'Teknisi')) {
    const nama = cleanStr(r['Nama Teknisi']);
    if (!nama) continue;
    const key = nama.toLowerCase();
    const existing = tekMap.get(key) || {
      nama,
      jabatan: 'Teknisi MTC',
      nik: '',
      no_hp: '',
      divisi: 'Maintenance',
      status_kepegawaian: 'Tetap',
      tgl_awal: null,
      tgl_akhir: null,
      catatan: '',
      is_active: true,
    };
    const shRaw = cleanStr(r['Shift Default']).toUpperCase();
    const shiftDef = shRaw === 'S1' ? 1 : shRaw === 'S2' ? 2 : shRaw === 'S3' ? 3 : existing.shift_default ?? null;
    tekMap.set(key, {
      ...existing,
      legacy_tek_id: cleanStr(r['ID Teknisi']) || existing.legacy_tek_id || null,
      inisial: cleanStr(r['Inisial']) || existing.inisial,
      no_hp: cleanStr(r['No. WA / Telp']) || existing.no_hp,
      divisi: cleanStr(r['Divisi / Bagian']) || existing.divisi,
      shift_default: shiftDef,
      is_active: cleanStr(r['Status']).toLowerCase() === 'nonaktif' ? false : existing.is_active,
    });
  }
  stmts.push('', '-- 4. Master Teknisi (Deduplicated, tanpa super_admin)');
  for (const t of tekMap.values()) {
    stmts.push(
      `INSERT INTO public.technicians (legacy_tek_id, nama, inisial, jabatan, nik, no_hp, divisi, shift_default, status_kepegawaian, tgl_awal, tgl_akhir, catatan, is_active) SELECT ${sqlStr(t.legacy_tek_id)}, ${sqlStr(t.nama)}, ${sqlStr(t.inisial)}, ${sqlStr(t.jabatan)}, ${sqlStr(t.nik)}, ${sqlStr(t.no_hp)}, ${sqlStr(t.divisi)}, ${t.shift_default === null ? 'NULL' : t.shift_default}, ${sqlStr(t.status_kepegawaian)}, ${t.tgl_awal ? `'${t.tgl_awal}'::date` : 'NULL'}, ${t.tgl_akhir ? `'${t.tgl_akhir}'::date` : 'NULL'}, ${sqlStr(t.catatan)}, ${t.is_active ? 'true' : 'false'} WHERE NOT EXISTS (SELECT 1 FROM public.technicians WHERE lower(nama) = lower(${sqlStr(t.nama)}));`
    );
  }

  // 5. Master Assets (271 rows)
  const assetRows = sheetRows(wbCmms, 'Master_Mesin');
  stmts.push('', '-- 5. Master Aset Mesin (271 baris)');
  for (const r of assetRows) {
    const code = cleanStr(r['ID Mesin']);
    const name = cleanStr(r['Nama Mesin']);
    if (!code || !name) continue;
    const rawLokasi = cleanStr(r['Lokasi']);
    const rawGedungArea = cleanStr(r['Gedung/Area']);
    const divisi = normalizeAssetDivisi(r['Divisi'], rawLokasi);
    const gedungArea = normalizeAssetGedung(rawGedungArea, rawLokasi);
    const lokasi = normalizeAssetLokasi(rawLokasi, divisi, gedungArea);
    const facility = normalizeAssetFacility(gedungArea);
    const department = divisi === 'Mesin Produksi' ? 'Machine' : 'Facility';
    const areaZone = rawGedungArea || gedungArea;
    const status = normalizeAssetStatus(r['Status Mesin']);
    const ikutPm = toBool(r['Ikut PM'], true);
    stmts.push(
      `INSERT INTO public.master_assets (asset_code, asset_name, facility, area_zone, category, status, legacy_machine_id, divisi, gedung_area, lokasi, area_proses, no_urut_pm, id_equipment, tgl_nonaktif_pm, catatan_pm, ikut_pm, tgl_disposan, ket_disposan, department) VALUES (${sqlStr(code)}, ${sqlStr(name)}, ${sqlStr(facility)}, ${sqlStr(areaZone)}, ${sqlStr(divisi)}, ${sqlStr(status)}, ${sqlStr(code)}, ${sqlStr(divisi)}, ${sqlStr(gedungArea)}, ${sqlStr(lokasi)}, ${sqlNonNullStr(r['Area Proses'])}, ${sqlNullableInt(r['No Urut PM'])}, ${sqlNonNullStr(r['ID Equipment'])}, ${sqlDate(r['Tgl Nonaktif PM'])}, ${sqlNonNullStr(r['Catatan PM'])}, ${ikutPm ? 'true' : 'false'}, ${sqlDate(r['Tgl Disposan'])}, ${sqlNonNullStr(r['Ket Disposan'])}, ${sqlStr(department)}) ON CONFLICT (asset_code) DO NOTHING;`
    );
  }

  // 6. Asset Specs
  const spekRows = sheetRows(wbCmms, 'Spek_Mesin');
  stmts.push('', '-- 6. Spesifikasi Mesin (Spek_Mesin)');
  for (const r of spekRows) {
    const idMesin = cleanStr(r['ID Mesin']);
    if (!idMesin) continue;
    stmts.push(
      `INSERT INTO public.asset_specs (asset_id, id_mesin, kritikalitas, merk, model, no_seri, tahun, kapasitas, daya, tegangan, vendor, tgl_instalasi, manual_url, spek_lain, catatan, komponen_utama, foto_url) SELECT a.id, ${sqlStr(idMesin)}, ${sqlStr(normalizeKritikalitas(r['Kritikalitas']))}, ${sqlNonNullStr(r['Merk'])}, ${sqlNonNullStr(r['Model'])}, ${sqlNonNullStr(r['No Seri'])}, ${sqlNonNullStr(r['Tahun'])}, ${sqlNonNullStr(r['Kapasitas'])}, ${sqlNonNullStr(r['Daya'])}, ${sqlNonNullStr(r['Tegangan'])}, ${sqlNonNullStr(r['Vendor'])}, ${sqlDate(r['Tgl Instalasi'])}, ${sqlNonNullStr(r['Manual URL'])}, ${sqlNonNullStr(r['Spek Lain'])}, ${sqlNonNullStr(r['Catatan'])}, ${sqlNonNullStr(r['Komponen Utama'])}, ${sqlNonNullStr(r['Foto URL'])} FROM public.master_assets a WHERE upper(a.asset_code) = upper(${sqlStr(idMesin)}) ON CONFLICT (asset_id) DO NOTHING;`
    );
  }

  // 7. Master Spareparts (652 rows)
  const spRows = sheetRows(wbGudang, 'Master Sparepart');
  stmts.push('', '-- 7. Master Sparepart (652 baris)');
  for (const r of spRows) {
    const partCode = cleanStr(r['Kode Barang']);
    const idItem = cleanStr(r['ID Item']);
    const partName = cleanStr(r['Nama Sparepart']);
    if (!partCode || !partName) continue;
    const unit = cleanStr(r['Satuan']).toLowerCase() || 'pcs';
    const jenis = normalizeSparepartJenis(r['Jenis']);
    const status = cleanStr(r['Status']).toLowerCase() === 'nonaktif' ? 'Nonaktif' : 'Aktif';
    const verifikasi = normalizeSparepartVerifikasi(r['Verifikasi']);
    stmts.push(
      `INSERT INTO public.master_spareparts (id_item, part_code, kode_sku_accurate, part_name, category, jenis, unit, merk_spek, rack_location, area_mesin, min_stock, stok_maksimal, unit_price, lacak_stok, status, verifikasi, tgl_verifikasi, sumber, catatan, current_stock, stok_reservasi, harga_po_terakhir, harga_valid, tgl_update_stok) VALUES (${sqlStr(idItem || null)}, ${sqlStr(partCode)}, ${sqlNonNullStr(r['Kode SKU (ID Accurate)'])}, ${sqlStr(partName)}, ${sqlNonNullStr(r['Kategori'], 'Umum')}, ${sqlStr(jenis)}, ${sqlStr(unit)}, ${sqlNonNullStr(r['Merk / Spesifikasi'])}, ${sqlNonNullStr(r['Lokasi / Rak'])}, ${sqlNonNullStr(r['Area / Mesin'])}, ${sqlNum(r['Stok Minimal'], 0)}, ${sqlNum(r['Stok Maksimal'], 0)}, ${sqlNum(r['Harga Standar'], 0)}, ${sqlBool(r['Lacak Stok'], true)}, ${sqlStr(status)}, ${sqlStr(verifikasi)}, ${sqlDate(r['Tgl Verifikasi'])}, ${sqlNonNullStr(r['Sumber'], 'Migrasi Gudangku')}, ${sqlNonNullStr(r['Catatan'])}, ${sqlNum(r['Stok Fisik'], 0)}, ${sqlNum(r['Reservasi'], 0)}, ${sqlNum(r['Harga PO Terakhir'], 0)}, ${sqlNum(r['Harga Valid'], 0)}, ${sqlTs(r['Tgl Update Stok'])}) ON CONFLICT DO NOTHING;`
    );
  }

  // Backfill base_uom_id for master_spareparts
  stmts.push(
    '',
    '-- Sinkronkan base_uom_id pada master_spareparts dengan uom_units',
    `UPDATE public.master_spareparts ms SET base_uom_id = u.id FROM public.uom_units u WHERE ms.base_uom_id IS NULL AND lower(trim(ms.unit)) = lower(trim(u.kode_satuan));`
  );

  writeSqlFile('01_masters_cmms_gudang', 'Master Data CMMS & Gudangku', stmts);
  return {
    kat: katRows.length,
    vendors: vendorRows.length,
    teknisi: tekMap.size,
    assets: assetRows.length,
    specs: spekRows.length,
    spareparts: spRows.length,
  };
}

// ============================================================================
// FILE 02: PREVENTIVE MAINTENANCE (Aliases, Checklists, Plans, Revisions, Histories)
// ============================================================================
function build02Pm() {
  const stmts = [];

  // 1. PM Aliases
  const aliasRows = sheetRows(wbCmms, 'PM_Alias');
  stmts.push('-- 1. PM Aliases');
  for (const r of aliasRows) {
    const jenis = cleanStr(r['Jenis']) || 'Mesin';
    const lama = cleanStr(r['Lama']);
    const baru = cleanStr(r['Baru']);
    if (!lama || !baru) continue;
    stmts.push(
      `INSERT INTO public.pm_aliases (jenis, nama_lama, nama_baru) SELECT ${sqlStr(jenis)}, ${sqlStr(lama)}, ${sqlStr(baru)} WHERE NOT EXISTS (SELECT 1 FROM public.pm_aliases WHERE jenis = ${sqlStr(jenis)} AND nama_lama = ${sqlStr(lama)} AND nama_baru = ${sqlStr(baru)});`
    );
  }

  // 2. PM Checklist Templates
  const chkRows = sheetRows(wbCmms, 'PM_Checklist');
  stmts.push('', '-- 2. PM Checklist Templates (294 baris)');
  for (const r of chkRows) {
    const kode = cleanStr(r['Kode']);
    const key = cleanStr(r['Mesin Kunci']);
    const pertanyaan = cleanStr(r['Pertanyaan']);
    if (!kode || !key || !pertanyaan) continue;
    stmts.push(
      `INSERT INTO public.pm_checklist_templates (kode, mesin_kunci, urutan, pertanyaan, tipe, satuan, is_active) VALUES (${sqlStr(kode)}, ${sqlStr(key)}, ${sqlInt(r['Urutan'], 1)}, ${sqlStr(pertanyaan)}, ${sqlStr(normalizeChecklistTipe(r['Tipe']))}, ${sqlNonNullStr(r['Satuan'])}, ${sqlBool(r['Aktif'], true)}) ON CONFLICT (kode) DO NOTHING;`
    );
  }

  // 3. PM Checklist Statuses
  const chkStatusRows = sheetRows(wbCmms, 'PM_Checklist_Status');
  stmts.push('', '-- 3. PM Checklist Statuses');
  for (const r of chkStatusRows) {
    const key = cleanStr(r['Mesin Kunci']);
    if (!key) continue;
    stmts.push(
      `INSERT INTO public.pm_checklist_statuses (mesin_kunci, lokasi, mesin, siap_qr, siap_form, catatan) VALUES (${sqlStr(key)}, ${sqlNonNullStr(r['Lokasi'])}, ${sqlNonNullStr(r['Mesin'])}, ${sqlBool(r['Siap QR'], false)}, ${sqlBool(r['Siap Form'], false)}, ${sqlNonNullStr(r['Catatan'])}) ON CONFLICT (mesin_kunci) DO NOTHING;`
    );
  }

  // 4. PM Checklist Logs
  const chkLogRows = sheetRows(wbCmms, 'PM_Checklist_Log');
  stmts.push('', '-- 4. PM Checklist Logs');
  for (const r of chkLogRows) {
    const key = cleanStr(r['Mesin Kunci']);
    const aksi = cleanStr(r['Aksi']);
    if (!key || !aksi) continue;
    const ts = parseExcelTimestamp(r['Waktu']);
    stmts.push(
      `INSERT INTO public.pm_checklist_logs (logged_at, username, role, mesin_kunci, lokasi, mesin, aksi, detail) SELECT COALESCE(${ts ? `'${ts}'::timestamptz` : 'NULL'}, now()), ${sqlNonNullStr(r['User'])}, ${sqlNonNullStr(r['Role'])}, ${sqlStr(key)}, ${sqlNonNullStr(r['Lokasi'])}, ${sqlNonNullStr(r['Mesin'])}, ${sqlStr(aksi)}, ${sqlNonNullStr(r['Detail'])} WHERE NOT EXISTS (SELECT 1 FROM public.pm_checklist_logs WHERE mesin_kunci = ${sqlStr(key)} AND aksi = ${sqlStr(aksi)} AND detail = ${sqlNonNullStr(r['Detail'])});`
    );
  }

  // 5. PM QR Monitors
  const qrMonRows = sheetRows(wbCmms, 'PM_QR_Monitor');
  stmts.push('', '-- 5. PM QR Monitors');
  for (const r of qrMonRows) {
    const kode = cleanStr(r['Kode']);
    const nama = cleanStr(r['Nama']);
    if (!kode || !nama) continue;
    const bulan = Math.min(12, Math.max(1, Math.round(toNum(r['Bulan'], 1))));
    const tahun = Math.round(toNum(r['Tahun'], 2026));
    stmts.push(
      `INSERT INTO public.pm_qr_monitors (kode, nama, periode, tahun, bulan, lokasi, mode, boleh_ganti_mode, is_active) VALUES (${sqlStr(kode)}, ${sqlStr(nama)}, ${sqlNonNullStr(r['Periode'], `${tahun}-${String(bulan).padStart(2, '0')}`)}, ${tahun}, ${bulan}, ${sqlNonNullStr(r['Lokasi'], 'Semua Lokasi')}, ${sqlNonNullStr(r['Mode'], 'view')}, ${sqlBool(r['Boleh Ganti Mode'], false)}, ${sqlBool(r['Aktif'], true)}) ON CONFLICT (kode) DO NOTHING;`
    );
  }

  // 6. PM Plans (271 rows)
  const planRows = sheetRows(wbCmms, 'PM_Plan');
  stmts.push('', '-- 6. PM Plans (271 baris)');
  for (const r of planRows) {
    const code = cleanStr(r['ID']);
    const mesin = cleanStr(r['Mesin']);
    if (!code || !mesin) continue;
    const rawFrek = cleanStr(r['Frekuensi']);
    const normFrek = normalizePmFrekuensi(rawFrek);
    let catatan = cleanStr(r['Catatan']);
    if (rawFrek && rawFrek !== normFrek && !catatan.includes(rawFrek)) {
      catatan = catatan ? `[Frek asli: ${rawFrek}] ${catatan}` : `[Frek asli: ${rawFrek}]`;
    }
    const lokasi = cleanStr(r['Lokasi']) || 'Mesin LBI 1';
    stmts.push(
      `INSERT INTO public.pm_plans (plan_code, asset_id, lokasi, mesin, frekuensi, hari_pelaksanaan, mulai_plan, akhir_plan, catatan, is_active) VALUES (${sqlStr(code)}, (SELECT id FROM public.master_assets WHERE lower(asset_name) = lower(${sqlStr(mesin)}) AND lokasi = ${sqlStr(lokasi)} LIMIT 1), ${sqlStr(lokasi)}, ${sqlStr(mesin)}, ${sqlStr(normFrek)}, ${sqlNonNullStr(r['Hari Pelaksanaan'])}, ${sqlDate(r['Mulai Plan'])}, ${sqlDate(r['Akhir Plan'])}, ${sqlStr(catatan)}, true) ON CONFLICT (plan_code) DO NOTHING;`
    );
  }

  // 7. PM Schedule Revisions
  const revRows = sheetRows(wbCmms, 'PM_Revisi');
  stmts.push('', '-- 7. PM Schedule Revisions');
  for (const r of revRows) {
    const code = cleanStr(r['ID']);
    const mesin = cleanStr(r['Mesin']);
    const tglJ = parseExcelDate(r['Tgl Dalam Jendela']);
    const tglR = parseExcelDate(r['Tgl Revisi']);
    if (!code || !mesin || !tglJ || !tglR) continue;
    const rawStatus = cleanStr(r['Status Manual']).toLowerCase();
    const disetujuiOleh = cleanStr(r['Disetujui Oleh']);
    const statusManual = rawStatus.includes('tolak')
      ? 'Ditolak'
      : rawStatus.includes('setuju') || disetujuiOleh
        ? 'Disetujui'
        : 'Menunggu Persetujuan';
    stmts.push(
      `INSERT INTO public.pm_schedule_revisions (revision_code, plan_id, lokasi, mesin, frekuensi, tgl_dalam_jendela, tgl_revisi, status_manual, alasan, disetujui_oleh, tgl_persetujuan, diajukan_oleh, diajukan_pada) VALUES (${sqlStr(code)}, (SELECT id FROM public.pm_plans WHERE lower(mesin) = lower(${sqlStr(mesin)}) LIMIT 1), ${sqlNonNullStr(r['Lokasi'])}, ${sqlStr(mesin)}, ${sqlStr(normalizePmFrekuensi(r['Frekuensi']))}, '${tglJ}'::date, '${tglR}'::date, ${sqlStr(statusManual)}, ${sqlNonNullStr(r['Alasan'])}, ${sqlStr(disetujuiOleh)}, ${sqlTs(r['Tgl Persetujuan'])}, ${sqlNonNullStr(r['Diajukan Oleh'], 'impor')}, COALESCE(${sqlTs(r['Diajukan Pada'])}, now())) ON CONFLICT (revision_code) DO NOTHING;`
    );
  }

  // 8. PM Histories (703 rows)
  const histRows = sheetRows(wbCmms, 'PM_History');
  stmts.push('', '-- 8. PM Histories (703 baris)');
  for (const r of histRows) {
    const code = cleanStr(r['ID']);
    const mesin = cleanStr(r['Mesin']);
    const tgl = parseExcelDate(r['Tanggal']);
    if (!code || !mesin || !tgl) continue;
    const lokasi = cleanStr(r['Lokasi']);
    const shift = normalizeShiftInt(r['Shift']);
    let detailCek = [];
    const rawDetail = cleanStr(r['Detail Cek']);
    if (rawDetail) {
      try {
        const parsed = JSON.parse(rawDetail);
        detailCek = Array.isArray(parsed) ? parsed : [parsed];
      } catch {
        detailCek = [{ catatan: rawDetail }];
      }
    }
    stmts.push(
      `INSERT INTO public.pm_histories (history_code, plan_id, asset_id, lokasi, mesin, tanggal, shift, teknisi_1, teknisi_2, teknisi_3, frekuensi, masuk_periode, catatan, hasil, detail_cek, no_wo, created_by_name, created_at) VALUES (${sqlStr(code)}, (SELECT id FROM public.pm_plans WHERE lower(mesin) = lower(${sqlStr(mesin)}) AND lokasi = ${sqlStr(lokasi)} LIMIT 1), (SELECT id FROM public.master_assets WHERE lower(asset_name) = lower(${sqlStr(mesin)}) LIMIT 1), ${sqlStr(lokasi)}, ${sqlStr(mesin)}, '${tgl}'::date, ${shift}, ${sqlNonNullStr(r['Teknisi 1'])}, ${sqlNonNullStr(r['Teknisi 2'])}, ${sqlNonNullStr(r['Teknisi 3'])}, ${sqlStr(normalizePmFrekuensi(r['Frekuensi']))}, ${sqlNonNullStr(r['Masuk Periode'])}, ${sqlNonNullStr(r['Catatan'])}, ${sqlStr(normalizePmHasil(r['Hasil']))}, ${sqlJson(detailCek)}, ${sqlNonNullStr(r['No WO'])}, ${sqlNonNullStr(r['Dibuat Oleh'], 'impor')}, COALESCE(${sqlTs(r['Dibuat Pada'])}, now())) ON CONFLICT (history_code) DO NOTHING;`
    );
  }

  writeSqlFile('02_pm_plans_checklists_histories', 'Preventive Maintenance (Plans, Checklists, Revisions, Histories)', stmts);
  return {
    aliases: aliasRows.length,
    checklists: chkRows.length,
    plans: planRows.length,
    revisions: revRows.length,
    histories: histRows.length,
  };
}

// ============================================================================
// FILE 03: WORK ORDERS, ACTIVITIES, SERAH TERIMA & SUHU/ENERGI
// ============================================================================
function build03Operations() {
  const stmts = [];

  // 1. Laporan Masalah
  const lapRows = sheetRows(wbCmms, 'Laporan_Masalah');
  stmts.push('-- 1. Machine Issue Reports (Laporan_Masalah)');
  for (const r of lapRows) {
    const code = cleanStr(r['ID']);
    if (!code) continue;
    const idMesin = cleanStr(r['Mesin']);
    const berhenti = toBool(r['Berhenti'], false);
    stmts.push(
      `INSERT INTO public.machine_issue_reports (report_code, reported_at, asset_id, id_mesin, nama_mesin, lokasi, nama_pelapor, departemen, deskripsi, is_machine_stopped, status_mesin, status, no_wo, ditindak_oleh, ditindak_pada, catatan, source_channel) VALUES (${sqlStr(code)}, COALESCE(${sqlTs(r['Waktu'])}, now()), (SELECT id FROM public.master_assets WHERE upper(asset_code) = upper(${sqlStr(idMesin)}) LIMIT 1), ${sqlStr(idMesin)}, ${sqlNonNullStr(r['Nama Mesin'])}, ${sqlNonNullStr(r['Lokasi'])}, ${sqlNonNullStr(r['Pelapor'], 'Anonim')}, ${sqlStr(normalizeIssueDepartemen(r['Departemen']))}, ${sqlNonNullStr(r['Deskripsi'])}, ${berhenti ? 'true' : 'false'}, ${sqlStr(berhenti ? 'Berhenti' : 'Beroperasi dengan Kendala')}, ${sqlStr(normalizeIssueStatus(r['Status']))}, ${sqlNonNullStr(r['No WO'])}, ${sqlNonNullStr(r['Ditindak Oleh'])}, ${sqlTs(r['Ditindak Pada'])}, ${sqlNonNullStr(r['Catatan'])}, ${sqlNonNullStr(r['Dibuat Oleh'], 'qr_scan')}) ON CONFLICT (report_code) DO NOTHING;`
    );
  }

  // 2. Work Orders
  const woRows = sheetRows(wbCmms, 'Work_Order');
  stmts.push('', '-- 2. Work Orders (19 baris)');
  for (const r of woRows) {
    const noWo = cleanStr(r['No WO']);
    if (!noWo) continue;
    const mesinCode = cleanStr(r['Mesin']);
    const picRaw = cleanStr(r['PIC']);
    const multiPic = picRaw
      ? picRaw.split(',').map((s) => s.trim()).filter(Boolean).map((nama) => ({ nama }))
      : [];
    const namaQc = cleanStr(r['Nama QC']);
    const namaUser = cleanStr(r['Nama User']);
    const laporanRef = cleanStr(r['Laporan']);
    stmts.push(
      `INSERT INTO public.work_orders (wo_number, asset_id, problem_description, action_taken, priority, status, downtime_minutes, lokasi_wo, objek_non_mesin, departemen, sumber, target_selesai, penyebab, detail_penyebab, menit_kerja, menit_tunggu, multi_pic, rca, laporan_id, qc_status, qc_name, user_status, user_name, created_at, approved_at, completed_at, verified_at) VALUES (${sqlStr(noWo)}, (SELECT id FROM public.master_assets WHERE upper(asset_code) = upper(${sqlStr(mesinCode)}) OR lower(asset_name) = lower(${sqlStr(mesinCode)}) LIMIT 1), ${sqlNonNullStr(r['Deskripsi'], '-')}, ${sqlNonNullStr(r['Tindakan'] || r['Cara Penyelesaian'])}, ${sqlStr(normalizeWoPriority(r['Prioritas']))}, ${sqlStr(normalizeWoStatus(r['Status']))}, ${sqlInt(r['Downtime Menit'], 0)}, ${sqlNonNullStr(r['Lokasi WO'] || r['Area'])}, ${sqlNonNullStr(r['Objek Non Mesin'])}, ${sqlNonNullStr(r['Departemen'], 'Produksi')}, ${sqlStr(cleanStr(r['Sumber']) || null)}, ${sqlDate(r['Target Selesai'])}, ${sqlNonNullStr(r['Penyebab'] || r['Penyebab Masalah'])}, ${sqlNonNullStr(r['Detail Penyebab'])}, ${sqlInt(r['Menit Kerja'], 0)}, ${sqlInt(r['Menit Tunggu'], 0)}, ${sqlJson(multiPic)}, ${sqlNonNullStr(r['RCA'])}, (SELECT id FROM public.machine_issue_reports WHERE report_code = ${sqlStr(laporanRef)} LIMIT 1), ${sqlStr(namaQc ? 'Signed' : 'Pending')}, ${sqlStr(namaQc)}, ${sqlStr(namaUser ? 'Signed' : 'Pending')}, ${sqlStr(namaUser)}, COALESCE(${sqlTs(r['Tanggal Dibuat'])}, now()), ${sqlTs(r['T Disetujui'])}, ${sqlTs(r['Tanggal Selesai'])}, ${sqlTs(r['T Verifikasi'] || r['T Closing'])}) ON CONFLICT (wo_number) DO NOTHING;`
    );
  }

  // 3. Activity Logs + Logbook_Ext enrichment
  const extMap = new Map();
  for (const r of sheetRows(wbCmms, 'Logbook_Ext')) {
    const noLog = String(Math.round(toNum(r['No Log'], 0)));
    if (noLog && noLog !== '0') extMap.set(noLog, r);
  }
  const actRows = sheetRows(wbCmms, 'Log_Aktivitas');
  const seqPerYm = new Map();
  stmts.push('', '-- 3. Activity Logs (16 baris + Logbook_Ext)');
  for (const r of actRows) {
    const noLog = Math.round(toNum(r['No'], 0));
    const tgl = parseExcelDate(r['Tanggal']);
    if (!noLog || !tgl) continue;
    const ext = extMap.get(String(noLog));
    const tahun = Math.round(toNum(r['Tahun'], Number(tgl.slice(0, 4))));
    const ym = tgl.slice(0, 7).replace('-', '/');
    const nextSeq = (seqPerYm.get(ym) || 0) + 1;
    seqPerYm.set(ym, nextSeq);
    const actCode = `ACT-${ym}/${String(nextSeq).padStart(4, '0')}`;
    const shift = normalizeShiftInt(r['Shift']);
    const picRaw = cleanStr(r['PIC']);
    const picArr = picRaw ? picRaw.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const katRaw = cleanStr(r['Kategori (A/M/P/O/E)']).toUpperCase();
    const kategoriAmpoe = ['A', 'M', 'P', 'O', 'E'].includes(katRaw) ? katRaw : 'M';
    const bagianRaw = cleanStr(r['Bagian']) || 'Mesin Produksi';
    const bagianDept = /fac|utl|utility/i.test(bagianRaw) ? 'Facility' : 'Machine';
    const gedungRaw = cleanStr(r['Gedung']);
    const gedung = gedungRaw.toLowerCase().includes('2') ? 'LBI 2' : 'LBI 1';
    const rawStatus = cleanStr(r['Status']).toLowerCase();
    const isTemp = rawStatus.includes('outstand') || rawStatus.includes('temp');
    const completionStatus = isTemp ? 'Temporary' : 'Final';
    const tempSub = isTemp ? 'Jalan dengan catatan' : '';
    const approvalStatus = isTemp ? 'Draft' : 'Selesai';
    const jenisKerja = cleanStr(r['Jenis Pekerjaan']) || 'Perbaikan';
    const partUsedRaw = cleanStr(r['Part Used']) || cleanStr(ext?.['Sparepart']);
    const partUsedArr = partUsedRaw ? [{ raw: partUsedRaw }] : [];
    const mesinCode = cleanStr(r['Mesin']);
    const namaMesin = cleanStr(r['Nama Mesin']);
    stmts.push(
      `INSERT INTO public.activity_logs (no_log, activity_code, tahun, tanggal, shift, pic, pic_names, waktu_mulai, waktu_akhir, durasi_menit, jenis_pekerjaan, activity_types, gedung, bagian, bagian_dept, lokasi, room_name, asset_id, id_mesin, nama_mesin, kategori_ampoe, part_problems, problems, why_root_cause, do_action, cara_penanganan, penyebab, planning_text, issue_text, detail_text, status, completion_status, temporary_sub_status, approval_status, part_used, created_by_name, created_at) VALUES (${noLog}, ${sqlStr(actCode)}, ${tahun}, '${tgl}'::date, ${shift}, ${sqlJson(picArr)}, ${sqlStr(picRaw)}, ${sqlTime(r['Waktu Mulai'])}, ${sqlTime(r['Waktu Akhir'])}, ${sqlInt(r['Durasi (menit)'], 0)}, ${sqlStr(jenisKerja)}, ${sqlJson([jenisKerja])}, ${sqlStr(gedung)}, ${sqlStr(bagianRaw)}, ${sqlStr(bagianDept)}, ${sqlNonNullStr(r['Lokasi'])}, ${sqlNonNullStr(r['Lokasi'])}, (SELECT id FROM public.master_assets WHERE upper(asset_code) = upper(${sqlStr(mesinCode)}) LIMIT 1), ${sqlStr(mesinCode)}, ${sqlStr(namaMesin)}, ${sqlStr(kategoriAmpoe)}, ${sqlNonNullStr(r['Part Problems'])}, ${sqlNonNullStr(r['Problems'])}, ${sqlNonNullStr(r['Why'])}, ${sqlNonNullStr(r['Do'])}, ${sqlNonNullStr(ext?.['Cara Penanganan'])}, ${sqlNonNullStr(ext?.['Penyebab'])}, ${sqlNonNullStr(r['Problems'])}, ${sqlNonNullStr(r['Problems'])}, ${sqlNonNullStr(ext?.['Cara Penanganan'] || r['Do'])}, ${sqlStr(normalizeActivityStatus(r['Status']))}, ${sqlStr(completionStatus)}, ${sqlStr(tempSub)}, ${sqlStr(approvalStatus)}, ${sqlJson(partUsedArr)}, ${sqlNonNullStr(r['Dibuat Oleh'], 'impor')}, COALESCE(${sqlTs(r['Timestamp'])}, now())) ON CONFLICT DO NOTHING;`
    );
  }

  // 4. Serah Terima Shift
  const stRows = sheetRows(wbCmms, 'Serah_Terima');
  stmts.push('', '-- 4. Serah Terima Shift (Serah_Terima)');
  for (const r of stRows) {
    const code = cleanStr(r['ID']);
    const tgl = parseExcelDate(r['Tanggal']);
    if (!code || !tgl) continue;
    let ringkasan = {};
    try {
      ringkasan = JSON.parse(cleanStr(r['Ringkasan']) || '{}');
    } catch {
      ringkasan = { raw: cleanStr(r['Ringkasan']) };
    }
    const diterima = cleanStr(r['Diterima Oleh']);
    stmts.push(
      `INSERT INTO public.shift_handovers (handover_code, tanggal, shift, nama_shift, dari_nama, dari_username, catatan, hal_penting, ringkasan_json, diterima_oleh, diterima_username, diterima_pada, status, created_at) VALUES (${sqlStr(code)}, '${tgl}'::date, ${normalizeShiftInt(r['Shift'])}, ${sqlNonNullStr(r['Nama Shift'])}, ${sqlNonNullStr(r['Dari'], 'Admin')}, ${sqlNonNullStr(r['Dari Username'])}, ${sqlNonNullStr(r['Catatan'])}, ${sqlNonNullStr(r['Hal Penting'])}, ${sqlJson(ringkasan)}, ${sqlStr(diterima)}, ${sqlNonNullStr(r['Diterima Username'])}, ${sqlTs(r['Diterima Pada'])}, ${sqlStr(diterima ? 'Diterima' : 'Menunggu Serah Terima')}, COALESCE(${sqlTs(r['Dibuat Pada'])}, now())) ON CONFLICT (handover_code) DO NOTHING;`
    );
  }

  // 5. Monitoring Logs (Batch_Isian) + Details (Isian_Suhu & Isian_Energi)
  const batchRows = sheetRows(wbCmms, 'Batch_Isian');
  stmts.push('', '-- 5. Monitoring Logs (Batch_Isian)');
  for (const r of batchRows) {
    const batchCode = cleanStr(r['Batch ID']);
    const tgl = parseExcelDate(r['Tanggal']);
    if (!batchCode || !tgl) continue;
    const shift = normalizeShiftInt(r['Shift']);
    const mode = cleanStr(r['Mode']).toLowerCase() === 'test' ? 'Test' : 'Normal';
    const versi = Math.max(1, Math.round(toNum(String(r['Versi Jadwal'] || '1').replace(/\D/g, ''), 1)));
    const isRevisi = toBool(r['Revisi'], false);
    stmts.push(
      `INSERT INTO public.monitoring_logs (log_date, shift, operational_date, shift_code, status, submitted_by, submitted_at, mode, batch_code, versi_jadwal, is_revisi, alasan_koreksi, catatan, source_type) SELECT '${tgl}'::date, ${shift}, '${tgl}'::date, ${sqlStr(`SHIFT_${shift}`)}, 'SUBMITTED', ${sqlNonNullStr(r['PIC'], 'admin')}, COALESCE(${sqlTs(r['Timestamp'])}, now()), ${sqlStr(mode)}, ${sqlStr(batchCode)}, ${versi}, ${isRevisi ? 'true' : 'false'}, ${sqlNonNullStr(r['Alasan Koreksi'])}, ${sqlNonNullStr(r['Catatan'])}, 'Input Monitoring Web' WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_logs WHERE batch_code = ${sqlStr(batchCode)} OR (log_date = '${tgl}'::date AND shift = ${shift} AND mode = ${sqlStr(mode)} AND ${sqlStr(mode)} = 'Normal'));`
    );
  }

  const suhuDetailRows = sheetRows(wbCmms, 'Isian_Suhu');
  stmts.push('', '-- 6. Monitoring Log Details — Suhu (Isian_Suhu)');
  for (const r of suhuDetailRows) {
    const batchCode = cleanStr(r['Batch ID']);
    const itemCode = cleanStr(r['Kode']);
    if (!batchCode || !itemCode) continue;
    const rawStatus = cleanStr(r['Status']);
    const isOff = rawStatus.toUpperCase() === 'OFF' || cleanStr(r['Nilai']).toUpperCase() === 'OFF';
    const statusIsian = isOff
      ? 'OFF'
      : ['Normal', 'Waspada', 'Bahaya'].includes(rawStatus)
        ? rawStatus
        : 'Normal';
    const valNum = isOff ? null : toNullableNum(r['Nilai']);
    stmts.push(
      `INSERT INTO public.monitoring_log_details (log_id, item_id, value, value_text, is_off, is_out_of_range, status_isian, catatan) SELECT ml.id, mi.id, ${valNum === null ? 'NULL' : valNum}, ${valNum === null ? sqlStr(cleanStr(r['Nilai']) || null) : 'NULL'}, ${isOff ? 'true' : 'false'}, ${statusIsian === 'Bahaya' ? 'true' : 'false'}, ${sqlStr(statusIsian)}, ${sqlNonNullStr(r['Catatan'])} FROM public.monitoring_logs ml JOIN public.monitoring_items mi ON upper(mi.code) = upper(${sqlStr(itemCode)}) WHERE ml.batch_code = ${sqlStr(batchCode)} AND NOT EXISTS (SELECT 1 FROM public.monitoring_log_details d WHERE d.log_id = ml.id AND d.item_id = mi.id);`
    );
  }

  const energiDetailRows = sheetRows(wbCmms, 'Isian_Energi');
  stmts.push('', '-- 7. Monitoring Log Details — Energi (Isian_Energi)');
  for (const r of energiDetailRows) {
    const batchCode = cleanStr(r['Batch ID']);
    const itemCode = cleanStr(r['Kode']);
    if (!batchCode || !itemCode) continue;
    const rawVal = cleanStr(r['Nilai']);
    const isOff = rawVal.toUpperCase() === 'OFF';
    const numVal = isOff ? null : toNullableNum(rawVal);
    stmts.push(
      `INSERT INTO public.monitoring_log_details (log_id, item_id, value, value_text, is_off, is_out_of_range, status_isian, catatan) SELECT ml.id, mi.id, ${numVal === null ? 'NULL' : numVal}, ${sqlStr(isOff ? null : rawVal || null)}, ${isOff ? 'true' : 'false'}, false, ${sqlStr(isOff ? 'OFF' : 'Normal')}, ${sqlNonNullStr(r['Catatan'])} FROM public.monitoring_logs ml JOIN public.monitoring_items mi ON upper(mi.code) = upper(${sqlStr(itemCode)}) WHERE ml.batch_code = ${sqlStr(batchCode)} AND NOT EXISTS (SELECT 1 FROM public.monitoring_log_details d WHERE d.log_id = ml.id AND d.item_id = mi.id);`
    );
  }

  writeSqlFile('03_work_orders_activities_suhu', 'Laporan Masalah, Work Orders, Activity Logs, Serah Terima & Suhu/Energi', stmts);
  return {
    reports: lapRows.length,
    workOrders: woRows.length,
    activities: actRows.length,
    handovers: stRows.length,
    batches: batchRows.length,
    suhuDetails: suhuDetailRows.length,
    energiDetails: energiDetailRows.length,
  };
}

// ============================================================================
// FILE 04: GUDANGKU (PR, PO, RO, Permintaan Barang, Pergerakan Stok)
// ============================================================================
function build04Gudangku() {
  const stmtsA = [];
  const stmtsB = [];

  // 1. PR Headers & Items
  const prRows = sheetRows(wbGudang, 'PR');
  const prHeaders = new Map();
  let prFallbackSeq = 1;
  for (const r of prRows) {
    const nomorPr = cleanStr(r['Nomor PR']);
    const idPengajuan = cleanStr(r['ID Pengajuan']);
    const key = nomorPr || idPengajuan || cleanStr(r['ID Baris PR']);
    if (!key) continue;
    const tgl = parseExcelDate(r['Tgl Pengajuan']) || '2025-01-01';
    const reqYear = Number(tgl.slice(0, 4)) || 2025;
    const batal = toBool(r['Batal'], false);
    const status = normalizePrStatus(r['Status'], batal);
    if (!prHeaders.has(key)) {
      const m = nomorPr.match(/(\d+)$/);
      const reqSeq = m ? Number(m[1]) : prFallbackSeq++;
      const reqCode =
        idPengajuan && idPengajuan.toUpperCase() !== 'IMPOR' && !/^REQ-/i.test(idPengajuan) === false
          ? idPengajuan
          : `REQ-IMP-${String(prHeaders.size + 1).padStart(5, '0')}`;
      prHeaders.set(key, {
        key,
        req_code: reqCode,
        req_seq: reqSeq,
        req_year: reqYear,
        tgl_pengajuan: tgl,
        diajukan_oleh: cleanStr(r['Diajukan Oleh']) || 'Impor Data Lama',
        nomor_pr: nomorPr,
        tgl_pr_acc: parseExcelDate(r['Tgl PR Acc']) || tgl,
        proyek: cleanStr(r['Proyek']),
        keterangan: cleanStr(r['Keterangan']),
        status,
        batal,
        alasan_batal: cleanStr(r['Alasan Batal']),
        created_at: parseExcelTimestamp(r['Dibuat']),
      });
    }
  }

  stmtsA.push(`-- 1. Purchase Requests Headers (${prHeaders.size} dokumen PR)`);
  for (const h of prHeaders.values()) {
    stmtsA.push(
      `INSERT INTO public.purchase_requests (req_code, req_seq, req_year, tgl_pengajuan, diajukan_oleh, nomor_pr, tgl_pr_acc, proyek, keterangan, status, batal, alasan_batal, created_at) SELECT ${sqlStr(h.req_code)}, ${h.req_seq}, ${h.req_year}, '${h.tgl_pengajuan}'::date, ${sqlStr(h.diajukan_oleh)}, ${sqlStr(h.nomor_pr)}, ${h.tgl_pr_acc ? `'${h.tgl_pr_acc}'::date` : 'NULL'}, ${sqlStr(h.proyek)}, ${sqlStr(h.keterangan)}, ${sqlStr(h.status)}, ${h.batal ? 'true' : 'false'}, ${sqlStr(h.alasan_batal)}, COALESCE(${h.created_at ? `'${h.created_at}'::timestamptz` : 'NULL'}, now()) WHERE NOT EXISTS (SELECT 1 FROM public.purchase_requests WHERE req_code = ${sqlStr(h.req_code)} OR (${sqlStr(h.nomor_pr)} <> '' AND nomor_pr = ${sqlStr(h.nomor_pr)}));`
    );
  }

  stmtsA.push('', `-- 2. Purchase Request Items (${prRows.length} baris)`);
  for (const r of prRows) {
    const lineCode = cleanStr(r['ID Baris PR']);
    const nomorPr = cleanStr(r['Nomor PR']);
    const hdr = prHeaders.get(nomorPr || cleanStr(r['ID Pengajuan']) || lineCode);
    if (!lineCode || !hdr) continue;
    const idItem = cleanStr(r['ID Item']);
    const partCode = cleanStr(r['Kode Barang']);
    const qty = Math.max(0.01, toNum(r['Qty'], 1));
    const batal = toBool(r['Batal'], false);
    const status = normalizePrStatus(r['Status'], batal);
    const qtyPo = status === 'Selesai PO' ? qty : 0;
    stmtsA.push(
      `INSERT INTO public.purchase_request_items (pr_id, pr_line_code, sparepart_id, id_item, part_code, kode_sku_accurate, nama_barang, jenis, tipe_item, proyek, mesin, qty, qty_po, satuan, harga_estimasi, total_estimasi, keterangan, status, batal, alasan_batal, created_at) SELECT pr.id, ${sqlStr(lineCode)}, (SELECT id FROM public.master_spareparts WHERE id_item = ${sqlStr(idItem)} OR part_code = ${sqlStr(partCode)} LIMIT 1), ${sqlStr(idItem)}, ${sqlStr(partCode)}, ${sqlNonNullStr(r['Kode SKU (ID Accurate)'])}, ${sqlNonNullStr(r['Nama Barang'], '-')}, ${sqlStr(normalizeSparepartJenis(r['Jenis']))}, ${sqlNonNullStr(r['Type'], 'Rutin')}, ${sqlNonNullStr(r['Proyek'])}, ${sqlNonNullStr(r['Mesin'])}, ${qty}, ${qtyPo}, ${sqlNonNullStr(r['Satuan'], 'pcs').toLowerCase()}, ${sqlNum(r['Harga Estimasi'], 0)}, ${sqlNum(r['Total Estimasi'], 0)}, ${sqlNonNullStr(r['Keterangan'])}, ${sqlStr(status)}, ${batal ? 'true' : 'false'}, ${sqlNonNullStr(r['Alasan Batal'])}, COALESCE(${sqlTs(r['Dibuat'])}, now()) FROM public.purchase_requests pr WHERE (pr.req_code = ${sqlStr(hdr.req_code)} OR (${sqlStr(hdr.nomor_pr)} <> '' AND pr.nomor_pr = ${sqlStr(hdr.nomor_pr)})) LIMIT 1 ON CONFLICT (pr_line_code) DO NOTHING;`
    );
  }

  // 3. PO Headers & Items
  const poRows = sheetRows(wbGudang, 'PO');
  const poHeaders = new Map();
  for (const r of poRows) {
    const nomorPo = cleanStr(r['Nomor PO']);
    if (!nomorPo) continue;
    const subtotal = toNum(r['Subtotal'], 0);
    const nilaiPpn = toNum(r['Nilai PPN'], 0);
    const total = toNum(r['Total'], 0);
    const ditutup = toBool(r['Ditutup'], false);
    const sisa = toNum(r['Sisa Qty'], 0);
    const st = normalizePoStatus(r['Status Terima'], ditutup, sisa);
    const existing = poHeaders.get(nomorPo);
    if (!existing) {
      poHeaders.set(nomorPo, {
        nomor_po: nomorPo,
        nomor_pr: cleanStr(r['Nomor PR']),
        tgl_po: parseExcelDate(r['Tgl PO']) || '2025-01-01',
        est_tiba: parseExcelDate(r['Est. Tiba']),
        penyedia: cleanStr(r['Penyedia']),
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
        created_at: parseExcelTimestamp(r['Dibuat']),
      });
    } else {
      existing.subtotal += subtotal;
      existing.nilai_ppn += nilaiPpn;
      existing.total += total;
      if (st === 'Sebagian' || (existing.status !== st && st !== 'Ditutup')) {
        existing.status = 'Sebagian';
      }
    }
  }

  stmtsA.push('', `-- 3. Purchase Orders Headers (${poHeaders.size} dokumen PO)`);
  for (const h of poHeaders.values()) {
    stmtsA.push(
      `INSERT INTO public.purchase_orders (nomor_po, pr_id, tgl_po, est_tiba, vendor_id, penyedia, ppn_enabled, ppn_pct, subtotal, nilai_ppn, total, nomor_pa, tgl_pa, status, ditutup, alasan_tutup, keterangan, created_by_name, created_at) VALUES (${sqlStr(h.nomor_po)}, (SELECT id FROM public.purchase_requests WHERE nomor_pr = ${sqlStr(h.nomor_pr)} LIMIT 1), '${h.tgl_po}'::date, ${h.est_tiba ? `'${h.est_tiba}'::date` : 'NULL'}, (SELECT id FROM public.vendors WHERE lower(nama_vendor) = lower(${sqlStr(h.penyedia)}) LIMIT 1), ${sqlStr(h.penyedia)}, ${h.ppn_enabled ? 'true' : 'false'}, ${h.ppn_pct}, ${h.subtotal.toFixed(2)}, ${h.nilai_ppn.toFixed(2)}, ${h.total.toFixed(2)}, ${sqlStr(h.nomor_pa)}, ${h.tgl_pa ? `'${h.tgl_pa}'::date` : 'NULL'}, ${sqlStr(h.status)}, ${h.ditutup ? 'true' : 'false'}, ${sqlStr(h.alasan_tutup)}, ${sqlStr(h.keterangan)}, 'impor', COALESCE(${h.created_at ? `'${h.created_at}'::timestamptz` : 'NULL'}, now())) ON CONFLICT (nomor_po) DO NOTHING;`
    );
  }

  stmtsA.push('', `-- 4. Purchase Order Items (${poRows.length} baris)`);
  for (const r of poRows) {
    const lineCode = cleanStr(r['ID Baris PO']);
    const nomorPo = cleanStr(r['Nomor PO']);
    if (!lineCode || !nomorPo) continue;
    const prItemCode = cleanStr(r['ID Baris PR']);
    const idItem = cleanStr(r['ID Item']);
    const partCode = cleanStr(r['Kode Barang']);
    const qty = Math.max(0.01, toNum(r['Qty'], 1));
    const qtyDiterima = Math.max(0, toNum(r['Qty Diterima'], 0));
    const sisaQty = Math.max(0, toNum(r['Sisa Qty'], 0));
    const ditutup = toBool(r['Ditutup'], false);
    const statusTerima = normalizePoStatus(r['Status Terima'], ditutup, sisaQty);
    stmtsA.push(
      `INSERT INTO public.purchase_order_items (po_id, po_line_code, pr_item_id, nomor_pr, sparepart_id, id_item, part_code, nama_barang, jenis, satuan, qty, harga_satuan, diskon, ppn_enabled, ppn_pct, subtotal, nilai_ppn, total, lacak_terima, ditutup, alasan_tutup, qty_diterima, sisa_qty, status_terima, durasi_pr_ke_po, durasi_po_ke_ro, created_at) SELECT po.id, ${sqlStr(lineCode)}, (SELECT id FROM public.purchase_request_items WHERE pr_line_code = ${sqlStr(prItemCode)} LIMIT 1), ${sqlNonNullStr(r['Nomor PR'])}, (SELECT id FROM public.master_spareparts WHERE id_item = ${sqlStr(idItem)} OR part_code = ${sqlStr(partCode)} LIMIT 1), ${sqlStr(idItem)}, ${sqlStr(partCode)}, ${sqlNonNullStr(r['Nama Barang'], '-')}, ${sqlStr(normalizeSparepartJenis(r['Jenis']))}, ${sqlNonNullStr(r['Satuan'], 'pcs').toLowerCase()}, ${qty}, ${Math.max(0, toNum(r['Harga Satuan'], 0))}, ${Math.max(0, toNum(r['Diskon'], 0))}, ${sqlBool(r['PPN'], false)}, ${Math.min(100, Math.max(0, toNum(r['PPN %'], 0)))}, ${toNum(r['Subtotal'], 0)}, ${toNum(r['Nilai PPN'], 0)}, ${toNum(r['Total'], 0)}, ${sqlBool(r['Lacak Terima'], true)}, ${ditutup ? 'true' : 'false'}, ${sqlNonNullStr(r['Alasan Tutup'])}, ${qtyDiterima}, ${sisaQty}, ${sqlStr(statusTerima)}, ${sqlNullableInt(r['Durasi PR ke PO (hari)'])}, ${sqlNullableInt(r['Durasi PO ke RO (hari)'])}, COALESCE(${sqlTs(r['Dibuat'])}, now()) FROM public.purchase_orders po WHERE po.nomor_po = ${sqlStr(nomorPo)} ON CONFLICT (po_line_code) DO NOTHING;`
    );
  }

  // 5. RO Headers & Items
  const roRows = sheetRows(wbGudang, 'RO');
  const roHeaders = new Map();
  for (const r of roRows) {
    const nomorRo = cleanStr(r['Nomor RO']);
    const nomorPo = cleanStr(r['Nomor PO']);
    if (!nomorRo || !nomorPo) continue;
    if (!roHeaders.has(nomorRo)) {
      roHeaders.set(nomorRo, {
        nomor_ro: nomorRo,
        nomor_po: nomorPo,
        tgl_ro: parseExcelDate(r['Tgl RO']) || '2025-01-01',
        keterangan: cleanStr(r['Keterangan']),
        created_at: parseExcelTimestamp(r['Dibuat']),
      });
    }
  }
  stmtsB.push(`-- 1. Receiving Orders Headers (${roHeaders.size} dokumen RO)`);
  for (const h of roHeaders.values()) {
    stmtsB.push(
      `INSERT INTO public.receiving_orders (nomor_ro, po_id, nomor_po, tgl_ro, keterangan, diterima_oleh_name, created_at) SELECT ${sqlStr(h.nomor_ro)}, po.id, ${sqlStr(h.nomor_po)}, '${h.tgl_ro}'::date, ${sqlStr(h.keterangan)}, 'impor', COALESCE(${h.created_at ? `'${h.created_at}'::timestamptz` : 'NULL'}, now()) FROM public.purchase_orders po WHERE po.nomor_po = ${sqlStr(h.nomor_po)} ON CONFLICT (nomor_ro) DO NOTHING;`
    );
  }

  stmtsB.push('', `-- 2. Receiving Order Items (${roRows.length} baris)`);
  for (const r of roRows) {
    const lineCode = cleanStr(r['ID Baris RO']);
    const nomorRo = cleanStr(r['Nomor RO']);
    const poLineCode = cleanStr(r['ID Baris PO']);
    if (!lineCode || !nomorRo || !poLineCode) continue;
    const idItem = cleanStr(r['ID Item']);
    const partCode = cleanStr(r['Kode Barang']);
    const qtyDiterima = Math.max(0, toNum(r['Qty Diterima'], 0));
    stmtsB.push(
      `INSERT INTO public.receiving_order_items (ro_id, ro_line_code, po_item_id, sparepart_id, id_item, part_code, nama_barang, jenis, satuan, qty_diterima, harga_satuan_efektif, nilai_ro, keterangan, created_at) SELECT ro.id, ${sqlStr(lineCode)}, poi.id, COALESCE(poi.sparepart_id, (SELECT id FROM public.master_spareparts WHERE id_item = ${sqlStr(idItem)} OR part_code = ${sqlStr(partCode)} LIMIT 1)), ${sqlStr(idItem)}, ${sqlStr(partCode)}, ${sqlNonNullStr(r['Nama Barang'], '-')}, poi.jenis, COALESCE(NULLIF(${sqlStr(cleanStr(r['Satuan']).toLowerCase())}, ''), poi.satuan), ${qtyDiterima}, poi.harga_satuan, ROUND(${qtyDiterima} * poi.harga_satuan, 2), ${sqlNonNullStr(r['Keterangan'])}, COALESCE(${sqlTs(r['Dibuat'])}, now()) FROM public.receiving_orders ro JOIN public.purchase_order_items poi ON poi.po_line_code = ${sqlStr(poLineCode)} WHERE ro.nomor_ro = ${sqlStr(nomorRo)} ON CONFLICT (ro_line_code) DO NOTHING;`
    );
  }

  // 7. Material Requests & Items
  const mrRows = sheetRows(wbGudang, 'Permintaan Barang');
  stmtsB.push('', `-- 3. Material Requests Headers (${mrRows.length} baris)`);
  for (const r of mrRows) {
    const reqCode = cleanStr(r['ID Permintaan']);
    const nomor = cleanStr(r['Nomor Permintaan']);
    if (!reqCode || !nomor) continue;
    const tgl = parseExcelDate(r['Tanggal']) || '2026-01-01';
    const prio = ['Low', 'Normal', 'High', 'Urgent'].find(
      (p) => p.toLowerCase() === cleanStr(r['Prioritas']).toLowerCase()
    ) || 'Normal';
    const shift = normalizeShiftInt(r['Shift']);
    stmtsB.push(
      `INSERT INTO public.material_requests (req_code, nomor_permintaan, tanggal, area_departemen, prioritas, nama_teknisi, akun_pemohon_name, no_wo_mesin, keterangan_tujuan, divisi_pengambil, shift, status, persetujuan_oleh_name, tgl_persetujuan, alasan_tolak_batal, diserahkan_oleh_name, tgl_diserahkan, created_at) VALUES (${sqlStr(reqCode)}, ${sqlStr(nomor)}, '${tgl}'::date, ${sqlNonNullStr(r['Area / Departemen'], 'Maintenance')}, ${sqlStr(prio)}, ${sqlNonNullStr(r['Nama Teknisi'])}, ${sqlNonNullStr(r['Akun Pemohon'])}, ${sqlNonNullStr(r['No. WO / Mesin'])}, ${sqlNonNullStr(r['Keterangan / Tujuan'])}, ${sqlNonNullStr(r['Divisi Pengambil'], 'Maintenance')}, ${shift}, ${sqlStr(normalizeMaterialReqStatus(r['Status']))}, ${sqlNonNullStr(r['Persetujuan Oleh'])}, ${sqlTs(r['Tgl Persetujuan'])}, ${sqlNonNullStr(r['Alasan Tolak / Batal'])}, ${sqlNonNullStr(r['Diserahkan Oleh'])}, ${sqlTs(r['Tgl Diserahkan'])}, COALESCE(${sqlTs(r['Dibuat'])}, now())) ON CONFLICT (req_code) DO NOTHING;`
    );
  }

  const mriRows = sheetRows(wbGudang, 'Permintaan - Barang');
  stmtsB.push('', `-- 4. Material Request Items (${mriRows.length} baris)`);
  for (const r of mriRows) {
    const lineCode = cleanStr(r['ID Baris']);
    const reqCode = cleanStr(r['ID Permintaan']);
    if (!lineCode || !reqCode) continue;
    const idItem = cleanStr(r['ID Item']);
    const partCode = cleanStr(r['Kode Barang']);
    const qty = Math.max(0.01, toNum(r['Qty'], 1));
    stmtsB.push(
      `INSERT INTO public.material_request_items (request_id, req_line_code, sparepart_id, id_item, part_code, nama_barang, satuan, qty, keterangan, barang_baru, nomor_pr_dibuat, nomor_dit, tgl_dit, nomor_rit, tgl_rit, dit_oleh, rit_oleh, status_dit_rit, created_at) SELECT mr.id, ${sqlStr(lineCode)}, (SELECT id FROM public.master_spareparts WHERE id_item = ${sqlStr(idItem)} OR part_code = ${sqlStr(partCode)} LIMIT 1), ${sqlStr(idItem)}, ${sqlStr(partCode)}, ${sqlNonNullStr(r['Nama Barang'], '-')}, ${sqlNonNullStr(r['Satuan'], 'pcs').toLowerCase()}, ${qty}, ${sqlNonNullStr(r['Keterangan'])}, ${sqlBool(r['Barang Baru'], false)}, ${sqlNonNullStr(r['Nomor PR Dibuat'])}, ${sqlNonNullStr(r['Nomor DIT'])}, ${sqlDate(r['Tgl DIT'])}, ${sqlNonNullStr(r['Nomor RIT'])}, ${sqlDate(r['Tgl RIT'])}, ${sqlNonNullStr(r['DIT Dicatat Oleh'])}, ${sqlNonNullStr(r['RIT Dicatat Oleh'])}, ${sqlStr(normalizeDitRitStatus(r['Status DIT/RIT']))}, COALESCE(${sqlTs(r['Dibuat'])}, now()) FROM public.material_requests mr WHERE mr.req_code = ${sqlStr(reqCode)} ON CONFLICT (req_line_code) DO NOTHING;`
    );
  }

  // 9. Pergerakan Stok (169 rows)
  const movRows = sheetRows(wbGudang, 'Pergerakan Stok');
  stmtsB.push('', `-- 5. Pergerakan Stok / Sparepart Transactions (${movRows.length} baris)`);
  for (const r of movRows) {
    const idMutasi = cleanStr(r['ID Mutasi']);
    if (!idMutasi) continue;
    const idItem = cleanStr(r['ID Item']);
    const partCode = cleanStr(r['Kode Barang']);
    const tgl = parseExcelDate(r['Tanggal']) || '2026-01-01';
    const masuk = Math.max(0, toNum(r['Masuk'], 0));
    const keluar = Math.max(0, toNum(r['Keluar'], 0));
    const qty = Math.max(0.01, masuk > 0 ? masuk : keluar > 0 ? keluar : 1);
    const txType = normalizeTxType(r['Tipe'], masuk, keluar);
    stmtsB.push(
      `INSERT INTO public.sparepart_transactions (id_mutasi, tanggal_transaksi, sparepart_id, tx_type, qty, masuk, keluar, doc_no, ref_id, area_mesin, oleh_penerima, notes, nomor_dit, tgl_dit, nomor_rit, tgl_rit, dit_oleh, rit_oleh, input_unit, input_qty, conversion_factor, created_at) SELECT ${sqlStr(idMutasi)}, '${tgl}'::date, sp.id, ${sqlStr(txType)}, ${qty}, ${masuk}, ${keluar}, ${sqlNonNullStr(r['No. Dokumen'])}, ${sqlNonNullStr(r['Ref ID'])}, ${sqlNonNullStr(r['Area / Mesin'])}, ${sqlNonNullStr(r['Oleh / Penerima'])}, ${sqlNonNullStr(r['Keterangan'])}, ${sqlNonNullStr(r['Nomor DIT'])}, ${sqlDate(r['Tgl DIT'])}, ${sqlNonNullStr(r['Nomor RIT'])}, ${sqlDate(r['Tgl RIT'])}, ${sqlNonNullStr(r['DIT Dicatat Oleh'])}, ${sqlNonNullStr(r['RIT Dicatat Oleh'])}, ${sqlNonNullStr(r['Satuan'], 'pcs').toLowerCase()}, ${qty}, 1, COALESCE(${sqlTs(r['Dibuat'])}, now()) FROM public.master_spareparts sp WHERE (sp.id_item = ${sqlStr(idItem)} OR sp.part_code = ${sqlStr(partCode)}) AND NOT EXISTS (SELECT 1 FROM public.sparepart_transactions t WHERE t.id_mutasi = ${sqlStr(idMutasi)}) LIMIT 1;`
    );
  }

  writeSqlFile('04a_gudangku_pr_po', 'Gudangku PR & PO (Headers + Items)', stmtsA);
  writeSqlFile('04b_gudangku_ro_mr_mutations', 'Gudangku RO, Permintaan Barang & Pergerakan Stok', stmtsB);
  return {
    prHeaders: prHeaders.size,
    prItems: prRows.length,
    poHeaders: poHeaders.size,
    poItems: poRows.length,
    roHeaders: roHeaders.size,
    roItems: roRows.length,
    materialRequests: mrRows.length,
    materialRequestItems: mriRows.length,
    movements: movRows.length,
  };
}

// ============================================================================
// FILE 05: QR PRINT LOGS, NOTIFICATIONS, AUDIT LOGS & ERROR LOGS
// ============================================================================
function build05Logs() {
  const stmts = [];

  // 1. QR Print Logs
  const qrRows = sheetRows(wbCmms, 'QR_Cetak_Mesin');
  stmts.push(`-- 1. QR Print Logs (${qrRows.length} baris)`);
  for (const r of qrRows) {
    const idMesin = cleanStr(r['ID Mesin']);
    const namaMesin = cleanStr(r['Nama Mesin']);
    const ts = parseExcelTimestamp(r['Waktu']);
    if (!idMesin || !ts) continue;
    const batch = cleanStr(r['Batch']);
    const jumlah = Math.max(1, Math.round(toNum(r['Jumlah Label'], 1)));
    stmts.push(
      `INSERT INTO public.asset_qr_print_logs (printed_at, label_type, asset_id, item_code, item_name, lokasi, printed_by_name, batch_code, jumlah_label) SELECT '${ts}'::timestamptz, 'MESIN_50MM', (SELECT id FROM public.master_assets WHERE upper(asset_code) = upper(${sqlStr(idMesin)}) LIMIT 1), ${sqlStr(idMesin)}, ${sqlStr(namaMesin)}, ${sqlNonNullStr(r['Lokasi'])}, ${sqlNonNullStr(r['Oleh'], 'admin')}, ${sqlStr(batch)}, ${jumlah} WHERE NOT EXISTS (SELECT 1 FROM public.asset_qr_print_logs WHERE printed_at = '${ts}'::timestamptz AND item_code = ${sqlStr(idMesin)} AND batch_code = ${sqlStr(batch)});`
    );
  }

  // 2. Notifications (CMMS + Gudangku)
  const notifCmms = sheetRows(wbCmms, 'Notifikasi');
  const notifGud = sheetRows(wbGudang, 'Notifikasi');
  stmts.push('', `-- 2. Notifications (${notifCmms.length + notifGud.length} baris)`);
  for (const r of notifCmms) {
    const legacyId = cleanStr(r['ID']);
    const judul = cleanStr(r['Judul']);
    if (!legacyId || !judul) continue;
    const untukRaw = cleanStr(r['Untuk']);
    const audience = untukRaw ? untukRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : ['super_admin', 'admin', 'teknisi'];
    const readRaw = cleanStr(r['Dibaca Oleh']);
    const readBy = readRaw ? readRaw.split(',').map((s) => s.trim()).filter(Boolean) : [];
    stmts.push(
      `INSERT INTO public.notifications (legacy_id, target_audience, judul, pesan, tautan_modul, ref_id, tipe, read_by, created_at) SELECT ${sqlStr(legacyId)}, ${sqlJson(audience)}, ${sqlStr(judul)}, ${sqlNonNullStr(r['Pesan'], '-')}, ${sqlNonNullStr(r['Tautan'], 'dashboard').toLowerCase()}, ${sqlStr(legacyId)}, ${sqlStr(normalizeNotifTipe(r['Tipe']))}, ${sqlJson(readBy)}, COALESCE(${sqlTs(r['Waktu'])}, now()) WHERE NOT EXISTS (SELECT 1 FROM public.notifications WHERE legacy_id = ${sqlStr(legacyId)});`
    );
  }
  for (const r of notifGud) {
    const legacyId = `GDK-${cleanStr(r['ID'])}`;
    const judul = cleanStr(r['Judul']);
    if (!cleanStr(r['ID']) || !judul) continue;
    const untukRaw = cleanStr(r['Untuk']);
    const audience = untukRaw ? untukRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : ['super_admin', 'admin', 'admin_wh'];
    const isRead = toBool(r['Dibaca'], false);
    stmts.push(
      `INSERT INTO public.notifications (legacy_id, target_audience, judul, pesan, tautan_modul, ref_id, tipe, read_by, created_at) SELECT ${sqlStr(legacyId)}, ${sqlJson(audience)}, ${sqlStr(judul)}, ${sqlNonNullStr(r['Isi'], '-')}, 'gdk_purchasing', ${sqlNonNullStr(r['Ref'])}, 'info', ${sqlJson(isRead ? ['impor'] : [])}, COALESCE(${sqlTs(r['Waktu'])}, now()) WHERE NOT EXISTS (SELECT 1 FROM public.notifications WHERE legacy_id = ${sqlStr(legacyId)});`
    );
  }

  // 3. Audit Logs (CMMS Audit_Log + Gudangku Log)
  const auditRows = sheetRows(wbCmms, 'Audit_Log');
  const gudLogRows = sheetRows(wbGudang, 'Log');
  stmts.push('', `-- 3. Audit Logs (${auditRows.length + gudLogRows.length} baris)`);
  for (const r of auditRows) {
    const ts = parseExcelTimestamp(r['Timestamp']);
    const aksi = cleanStr(r['Aksi']) || 'INFO';
    const modul = cleanStr(r['Modul']) || 'legacy';
    const username = cleanStr(r['Username']) || 'system';
    const detail = cleanStr(r['Detail']);
    if (!ts) continue;
    stmts.push(
      `INSERT INTO public.audit_logs (occurred_at, username, aksi, modul, detail, device_info) SELECT '${ts}'::timestamptz, ${sqlStr(username)}, ${sqlStr(aksi)}, ${sqlStr(modul)}, ${sqlStr(detail)}, ${sqlNonNullStr(r['Device'])} WHERE NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE occurred_at = '${ts}'::timestamptz AND username = ${sqlStr(username)} AND aksi = ${sqlStr(aksi)} AND modul = ${sqlStr(modul)});`
    );
  }
  for (const r of gudLogRows) {
    const ts = parseExcelTimestamp(r['Waktu']);
    const aksi = cleanStr(r['Aksi']) || 'INFO';
    const modul = cleanStr(r['Jenis']) || 'gudangku';
    const username = cleanStr(r['User']) || 'system';
    const detail = cleanStr(r['Detail']);
    if (!ts) continue;
    stmts.push(
      `INSERT INTO public.audit_logs (occurred_at, username, aksi, modul, detail, device_info) SELECT '${ts}'::timestamptz, ${sqlStr(username)}, ${sqlStr(aksi)}, ${sqlStr(modul)}, ${sqlStr(detail)}, 'Gudangku Legacy' WHERE NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE occurred_at = '${ts}'::timestamptz AND username = ${sqlStr(username)} AND aksi = ${sqlStr(aksi)} AND modul = ${sqlStr(modul)});`
    );
  }

  // 4. System Error Logs (_ErrorLog)
  const errRows = sheetRows(wbGudang, '_ErrorLog');
  stmts.push('', `-- 4. System Error Logs (${errRows.length} baris)`);
  for (const r of errRows) {
    const ts = parseExcelTimestamp(r['Waktu']);
    const msg = cleanStr(r['Pesan']);
    if (!ts || !msg) continue;
    const rawLvl = cleanStr(r['Level']).toLowerCase();
    const severity = ['info', 'warning', 'error', 'critical'].includes(rawLvl) ? rawLvl : 'error';
    stmts.push(
      `INSERT INTO public.system_error_logs (occurred_at, username, modul, severity, error_code, message, context, resolved) SELECT '${ts}'::timestamptz, ${sqlNonNullStr(r['User'], 'system')}, ${sqlNonNullStr(r['Sumber'], 'gudangku')}, ${sqlStr(severity)}, ${sqlNonNullStr(r['ReqId'])}, ${sqlStr(msg)}, ${sqlJson({ endpoint: cleanStr(r['Endpoint']), stack: cleanStr(r['Stack']), raw: cleanStr(r['Konteks']) })}, true WHERE NOT EXISTS (SELECT 1 FROM public.system_error_logs WHERE occurred_at = '${ts}'::timestamptz AND message = ${sqlStr(msg)});`
    );
  }

  writeSqlFile('05_logs_notifications_misc', 'QR Print Logs, Notifications, Audit Logs & Error Logs', stmts);
  return {
    qrLogs: qrRows.length,
    notifications: notifCmms.length + notifGud.length,
    auditLogs: auditRows.length + gudLogRows.length,
    errorLogs: errRows.length,
  };
}

console.log('Generating Phase 7 idempotent SQL seed files...');
const s1 = build01Masters();
const s2 = build02Pm();
const s3 = build03Operations();
const s4 = build04Gudangku();
const s5 = build05Logs();

console.log('\nSummary of generated SQL datasets:');
console.log('  01 Masters:', JSON.stringify(s1));
console.log('  02 PM     :', JSON.stringify(s2));
console.log('  03 Ops    :', JSON.stringify(s3));
console.log('  04 Gudang :', JSON.stringify(s4));
console.log('  05 Logs   :', JSON.stringify(s5));
