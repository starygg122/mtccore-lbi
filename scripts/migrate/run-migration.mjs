import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';
import { createClient } from '@supabase/supabase-js';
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
  parseExcelTime,
  parseExcelTimestamp,
  toBool,
  toNullableNum,
  toNum,
} from './legacy-parsers.mjs';

const ROOT = process.cwd();
const ENV_PATH = path.join(ROOT, '.env.local');
const CMMS_XLSX = path.join(ROOT, 'docs', 'CMMS MTC Database.xlsx');
const GUDANG_XLSX = path.join(ROOT, 'docs', 'Gudangku', 'Gudangku - Upd merged CostCo.xlsx');
const LBI_JSON = path.join(ROOT, 'docs', 'lbi_layout_lighting_db.json');

function loadEnv() {
  if (!fs.existsSync(ENV_PATH)) {
    throw new Error('File .env.local tidak ditemukan.');
  }
  const env = {};
  for (const line of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0) {
      env[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    }
  }
  return env;
}

function sheetRows(wb, name) {
  const ws = wb.Sheets[name];
  return ws ? XLSX.utils.sheet_to_json(ws, { defval: '' }) : [];
}

async function withRetry(fn, label) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err?.message || String(err);
      if (attempt < 3 && /fetch failed|ECONNRESET|ETIMEDOUT|network/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 700 * attempt));
        continue;
      }
      throw new Error(`${label}: ${msg}`);
    }
  }
  throw lastErr;
}

async function upsertBatches(sb, table, rows, onConflict, chunkSize = 150) {
  if (!rows.length) return 0;
  let total = 0;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    await withRetry(async () => {
      const { error } = await sb.from(table).upsert(chunk, {
        onConflict,
        ignoreDuplicates: true,
      });
      if (error) throw new Error(error.message);
    }, `[${table}] batch ${i}-${i + chunk.length}`);
    total += chunk.length;
  }
  return total;
}

async function insertBatches(sb, table, rows, chunkSize = 150) {
  if (!rows.length) return 0;
  let total = 0;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    await withRetry(async () => {
      const { error } = await sb.from(table).insert(chunk);
      if (error) throw new Error(error.message);
    }, `[${table}] batch ${i}-${i + chunk.length}`);
    total += chunk.length;
  }
  return total;
}

async function main() {
  const env = loadEnv();
  if (!env.VITE_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('VITE_SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum diset di .env.local.');
  }

  const sb = createClient(env.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  const probe = await sb.from('master_assets').select('id', { count: 'exact', head: true });
  if (probe.error) {
    console.error('\n[GAGAL KONEKSI / IZIN SERVICE ROLE]', probe.error.message);
    console.error('Jalankan supabase/migrations/20261219_phase7_legacy_cleanup_and_indexes.sql terlebih dahulu.');
    process.exit(1);
  }

  const wbCmms = XLSX.readFile(CMMS_XLSX);
  const wbGudang = XLSX.readFile(GUDANG_XLSX);
  const lbiData = JSON.parse(fs.readFileSync(LBI_JSON, 'utf8'));

  console.log('=== MEMULAI RESTORE PENUH DATABASE KE SUPABASE LIVE ===');

  // --------------------------------------------------------------------------
  // DOMAIN 1: MASTERS (Kategori, UOM, Vendor, Teknisi, Assets, Specs, Sparepart)
  // --------------------------------------------------------------------------
  const katRows = sheetRows(wbGudang, 'Kategori')
    .filter((r) => cleanStr(r['Kategori']))
    .map((r) => ({
      kategori: cleanStr(r['Kategori']),
      kode_prefix: cleanStr(r['Kode Barang']),
      lacak_stok: toBool(r['Lacak Stok'], true),
      urut: Math.round(toNum(r['Urut'], 10)),
      is_active: true,
    }));
  await upsertBatches(sb, 'sparepart_categories', katRows, 'kategori');

  const uomSet = new Set();
  for (const s of ['Master Sparepart', 'PR', 'PO']) {
    for (const r of sheetRows(wbGudang, s)) {
      const u = cleanStr(r['Satuan']).toLowerCase();
      if (u) uomSet.add(u);
    }
  }
  await upsertBatches(
    sb,
    'uom_units',
    [...uomSet].map((kode) => ({
      kode_satuan: kode,
      nama_satuan: kode.toUpperCase(),
      deskripsi: 'Satuan migrasi Gudangku',
      is_active: true,
    })),
    'kode_satuan'
  );

  const vendorRows = sheetRows(wbGudang, 'Vendor')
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
  await upsertBatches(sb, 'vendors', vendorRows, 'vendor_code');

  const { data: existingTeks } = await sb.from('technicians').select('nama');
  const existingTekNames = new Set((existingTeks || []).map((t) => cleanStr(t.nama).toLowerCase()));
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
    const cur = tekMap.get(key) || {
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
    const sh = cleanStr(r['Shift Default']).toUpperCase();
    tekMap.set(key, {
      ...cur,
      legacy_tek_id: cleanStr(r['ID Teknisi']) || cur.legacy_tek_id,
      inisial: cleanStr(r['Inisial']) || cur.inisial,
      no_hp: cleanStr(r['No. WA / Telp']) || cur.no_hp,
      divisi: cleanStr(r['Divisi / Bagian']) || cur.divisi,
      shift_default: sh === 'S1' ? 1 : sh === 'S2' ? 2 : sh === 'S3' ? 3 : cur.shift_default ?? null,
      is_active: cleanStr(r['Status']).toLowerCase() === 'nonaktif' ? false : cur.is_active,
    });
  }
  const newTeks = [...tekMap.entries()].filter(([k]) => !existingTekNames.has(k)).map(([, v]) => v);
  await insertBatches(sb, 'technicians', newTeks);

  const assetPayloads = sheetRows(wbCmms, 'Master_Mesin')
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
        facility: normalizeAssetFacility(gedungArea),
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
  await upsertBatches(sb, 'master_assets', assetPayloads, 'asset_code');

  const { data: allAssets } = await sb.from('master_assets').select('id, asset_code, asset_name, lokasi');
  const assetByCode = new Map((allAssets || []).map((a) => [a.asset_code.toUpperCase(), a.id]));
  const assetByNameLokasi = new Map((allAssets || []).map((a) => [`${a.asset_name.toLowerCase()}|${a.lokasi}`, a.id]));
  const assetByName = new Map((allAssets || []).map((a) => [a.asset_name.toLowerCase(), a.id]));

  const specPayloads = sheetRows(wbCmms, 'Spek_Mesin')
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
  await upsertBatches(sb, 'asset_specs', specPayloads, 'asset_id');

  const { data: uomRows } = await sb.from('uom_units').select('id, kode_satuan');
  const uomMap = new Map((uomRows || []).map((u) => [u.kode_satuan.toLowerCase(), u.id]));
  const { data: exSp } = await sb.from('master_spareparts').select('part_code, id_item');
  const exPartCodes = new Set((exSp || []).map((s) => String(s.part_code)));
  const exIdItems = new Set((exSp || []).filter((s) => s.id_item).map((s) => String(s.id_item)));

  const spPayloads = sheetRows(wbGudang, 'Master Sparepart')
    .filter((r) => {
      const pc = cleanStr(r['Kode Barang']);
      const ii = cleanStr(r['ID Item']);
      return pc && cleanStr(r['Nama Sparepart']) && !exPartCodes.has(pc) && (!ii || !exIdItems.has(ii));
    })
    .map((r) => {
      const unit = cleanStr(r['Satuan']).toLowerCase() || 'pcs';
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
        verifikasi: normalizeSparepartVerifikasi(r['Verifikasi']),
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
  await upsertBatches(sb, 'master_spareparts', spPayloads, 'part_code');
  console.log('  [1/6] Masters selesai.');

  // --------------------------------------------------------------------------
  // DOMAIN 2: PREVENTIVE MAINTENANCE
  // --------------------------------------------------------------------------
  const { data: exAliases } = await sb.from('pm_aliases').select('jenis, nama_lama, nama_baru');
  const aliasSet = new Set((exAliases || []).map((a) => `${a.jenis}|${a.nama_lama}|${a.nama_baru}`));
  const newAliases = sheetRows(wbCmms, 'PM_Alias')
    .filter((r) => cleanStr(r['Lama']) && cleanStr(r['Baru']))
    .map((r) => ({ jenis: cleanStr(r['Jenis']) || 'Mesin', nama_lama: cleanStr(r['Lama']), nama_baru: cleanStr(r['Baru']) }))
    .filter((a) => !aliasSet.has(`${a.jenis}|${a.nama_lama}|${a.nama_baru}`));
  await insertBatches(sb, 'pm_aliases', newAliases);

  await upsertBatches(
    sb,
    'pm_checklist_templates',
    sheetRows(wbCmms, 'PM_Checklist')
      .filter((r) => cleanStr(r['Kode']) && cleanStr(r['Mesin Kunci']) && cleanStr(r['Pertanyaan']))
      .map((r) => ({
        kode: cleanStr(r['Kode']),
        mesin_kunci: cleanStr(r['Mesin Kunci']),
        urutan: Math.round(toNum(r['Urutan'], 1)),
        pertanyaan: cleanStr(r['Pertanyaan']),
        tipe: normalizeChecklistTipe(r['Tipe']),
        satuan: cleanStr(r['Satuan']),
        is_active: toBool(r['Aktif'], true),
      })),
    'kode'
  );

  await upsertBatches(
    sb,
    'pm_checklist_statuses',
    sheetRows(wbCmms, 'PM_Checklist_Status')
      .filter((r) => cleanStr(r['Mesin Kunci']))
      .map((r) => ({
        mesin_kunci: cleanStr(r['Mesin Kunci']),
        lokasi: cleanStr(r['Lokasi']),
        mesin: cleanStr(r['Mesin']),
        siap_qr: toBool(r['Siap QR'], false),
        siap_form: toBool(r['Siap Form'], false),
        catatan: cleanStr(r['Catatan']),
      })),
    'mesin_kunci'
  );

  const { data: exChkLogs } = await sb.from('pm_checklist_logs').select('mesin_kunci, aksi, detail');
  const chkLogSet = new Set((exChkLogs || []).map((c) => `${c.mesin_kunci}|${c.aksi}|${c.detail}`));
  const newChkLogs = sheetRows(wbCmms, 'PM_Checklist_Log')
    .filter((r) => cleanStr(r['Mesin Kunci']) && cleanStr(r['Aksi']))
    .map((r) => ({
      logged_at: parseExcelTimestamp(r['Waktu']) || new Date().toISOString(),
      username: cleanStr(r['User']),
      role: cleanStr(r['Role']),
      mesin_kunci: cleanStr(r['Mesin Kunci']),
      lokasi: cleanStr(r['Lokasi']),
      mesin: cleanStr(r['Mesin']),
      aksi: cleanStr(r['Aksi']),
      detail: cleanStr(r['Detail']),
    }))
    .filter((c) => !chkLogSet.has(`${c.mesin_kunci}|${c.aksi}|${c.detail}`));
  await insertBatches(sb, 'pm_checklist_logs', newChkLogs);

  await upsertBatches(
    sb,
    'pm_qr_monitors',
    sheetRows(wbCmms, 'PM_QR_Monitor')
      .filter((r) => cleanStr(r['Kode']) && cleanStr(r['Nama']))
      .map((r) => {
        const bulan = Math.min(12, Math.max(1, Math.round(toNum(r['Bulan'], 1))));
        const tahun = Math.round(toNum(r['Tahun'], 2026));
        return {
          kode: cleanStr(r['Kode']),
          nama: cleanStr(r['Nama']),
          periode: cleanStr(r['Periode']) || `${tahun}-${String(bulan).padStart(2, '0')}`,
          tahun,
          bulan,
          lokasi: cleanStr(r['Lokasi']) || 'Semua Lokasi',
          mode: cleanStr(r['Mode']) || 'view',
          boleh_ganti_mode: toBool(r['Boleh Ganti Mode'], false),
          is_active: toBool(r['Aktif'], true),
        };
      }),
    'kode'
  );

  const pmPlans = sheetRows(wbCmms, 'PM_Plan')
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
        asset_id: assetByNameLokasi.get(`${mesin.toLowerCase()}|${lokasi}`) || assetByName.get(mesin.toLowerCase()) || null,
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
  await upsertBatches(sb, 'pm_plans', pmPlans, 'plan_code');

  const { data: allPlans } = await sb.from('pm_plans').select('id, mesin, lokasi');
  const planMap = new Map((allPlans || []).map((p) => [`${p.mesin.toLowerCase()}|${p.lokasi}`, p.id]));
  const planByMesin = new Map((allPlans || []).map((p) => [p.mesin.toLowerCase(), p.id]));

  const pmRevs = sheetRows(wbCmms, 'PM_Revisi')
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
  await upsertBatches(sb, 'pm_schedule_revisions', pmRevs, 'revision_code');

  const pmHistories = sheetRows(wbCmms, 'PM_History')
    .filter((r) => cleanStr(r['ID']) && cleanStr(r['Mesin']) && parseExcelDate(r['Tanggal']))
    .map((r) => {
      const lokasi = cleanStr(r['Lokasi']);
      const mesin = cleanStr(r['Mesin']);
      let detailCek = [];
      const rawDet = cleanStr(r['Detail Cek']);
      if (rawDet) {
        try {
          const parsed = JSON.parse(rawDet);
          detailCek = Array.isArray(parsed) ? parsed : [parsed];
        } catch {
          detailCek = [{ catatan: rawDet }];
        }
      }
      return {
        history_code: cleanStr(r['ID']),
        plan_id: planMap.get(`${mesin.toLowerCase()}|${lokasi}`) || planByMesin.get(mesin.toLowerCase()) || null,
        asset_id: assetByNameLokasi.get(`${mesin.toLowerCase()}|${lokasi}`) || assetByName.get(mesin.toLowerCase()) || null,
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
  await upsertBatches(sb, 'pm_histories', pmHistories, 'history_code');
  console.log('  [2/6] Preventive Maintenance selesai.');

  // --------------------------------------------------------------------------
  // DOMAIN 3: LAPORAN MASALAH, WO, ACTIVITY, HANDOVER & SUHU/ENERGI
  // --------------------------------------------------------------------------
  const lapRows = sheetRows(wbCmms, 'Laporan_Masalah')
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
  await upsertBatches(sb, 'machine_issue_reports', lapRows, 'report_code');

  const { data: lapDb } = await sb.from('machine_issue_reports').select('id, report_code');
  const lapMap = new Map((lapDb || []).map((l) => [String(l.report_code), String(l.id)]));

  const woRows = sheetRows(wbCmms, 'Work_Order')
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
  await upsertBatches(sb, 'work_orders', woRows, 'wo_number');

  const { data: exActs } = await sb.from('activity_logs').select('no_log, activity_code');
  const exNoLogs = new Set((exActs || []).map((a) => Number(a.no_log)));
  const exActCodes = new Set((exActs || []).map((a) => String(a.activity_code || '')));
  const extMap = new Map();
  for (const r of sheetRows(wbCmms, 'Logbook_Ext')) {
    const noLog = String(Math.round(toNum(r['No Log'], 0)));
    if (noLog && noLog !== '0') extMap.set(noLog, r);
  }
  const seqPerYm = new Map();
  const actPayloads = sheetRows(wbCmms, 'Log_Aktivitas')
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
        status: normalizeActivityStatus(r['Status']),
        completion_status: isTemp ? 'Temporary' : 'Final',
        temporary_sub_status: isTemp ? 'Jalan dengan catatan' : '',
        approval_status: isTemp ? 'Draft' : 'Selesai',
        part_used: partRaw ? [{ raw: partRaw }] : [],
        created_by_name: cleanStr(r['Dibuat Oleh']) || 'impor',
        created_at: parseExcelTimestamp(r['Timestamp']) || new Date().toISOString(),
      };
    })
    .filter(Boolean);
  await upsertBatches(sb, 'activity_logs', actPayloads, 'no_log');

  const stPayloads = sheetRows(wbCmms, 'Serah_Terima')
    .filter((r) => cleanStr(r['ID']) && parseExcelDate(r['Tanggal']))
    .map((r) => {
      let ringkasan = {};
      try {
        ringkasan = JSON.parse(cleanStr(r['Ringkasan']) || '{}');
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
  await upsertBatches(sb, 'shift_handovers', stPayloads, 'handover_code');

  const { data: exLogs } = await sb.from('monitoring_logs').select('id, batch_code, log_date, shift, mode');
  const logByBatch = new Map();
  const normalSlots = new Set();
  for (const l of exLogs || []) {
    if (l.batch_code) logByBatch.set(String(l.batch_code), String(l.id));
    if (l.mode === 'Normal') normalSlots.add(`${l.log_date}|${l.shift}`);
  }
  for (const r of sheetRows(wbCmms, 'Batch_Isian')) {
    const batchCode = cleanStr(r['Batch ID']);
    const tgl = parseExcelDate(r['Tanggal']);
    if (!batchCode || !tgl || logByBatch.has(batchCode)) continue;
    const shift = normalizeShiftInt(r['Shift']);
    const mode = cleanStr(r['Mode']).toLowerCase() === 'test' ? 'Test' : 'Normal';
    if (mode === 'Normal' && normalSlots.has(`${tgl}|${shift}`)) continue;
    const { data: ins, error } = await sb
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
      .select('id')
      .single();
    if (error) throw new Error(`[monitoring_logs] ${error.message}`);
    if (ins?.id) {
      logByBatch.set(batchCode, String(ins.id));
      if (mode === 'Normal') normalSlots.add(`${tgl}|${shift}`);
    }
  }

  const { data: itemsDb } = await sb.from('monitoring_items').select('id, code');
  const itemByCode = new Map((itemsDb || []).map((i) => [String(i.code).toUpperCase(), String(i.id)]));
  const { data: exDetails } = await sb.from('monitoring_log_details').select('log_id, item_id');
  const detSet = new Set((exDetails || []).map((d) => `${d.log_id}|${d.item_id}`));
  const detPayloads = [];
  for (const r of sheetRows(wbCmms, 'Isian_Suhu')) {
    const logId = logByBatch.get(cleanStr(r['Batch ID']));
    const itemId = itemByCode.get(cleanStr(r['Kode']).toUpperCase());
    if (!logId || !itemId || detSet.has(`${logId}|${itemId}`)) continue;
    const rawSt = cleanStr(r['Status']);
    const isOff = rawSt.toUpperCase() === 'OFF' || cleanStr(r['Nilai']).toUpperCase() === 'OFF';
    const statusIsian = isOff ? 'OFF' : ['Normal', 'Waspada', 'Bahaya'].includes(rawSt) ? rawSt : 'Normal';
    const valNum = isOff ? null : toNullableNum(r['Nilai']);
    detSet.add(`${logId}|${itemId}`);
    detPayloads.push({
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
  for (const r of sheetRows(wbCmms, 'Isian_Energi')) {
    const logId = logByBatch.get(cleanStr(r['Batch ID']));
    const itemId = itemByCode.get(cleanStr(r['Kode']).toUpperCase());
    if (!logId || !itemId || detSet.has(`${logId}|${itemId}`)) continue;
    const rawVal = cleanStr(r['Nilai']);
    const isOff = rawVal.toUpperCase() === 'OFF';
    const numVal = isOff ? null : toNullableNum(rawVal);
    detSet.add(`${logId}|${itemId}`);
    detPayloads.push({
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
  await insertBatches(sb, 'monitoring_log_details', detPayloads);
  console.log('  [3/6] Operasional (WO, Activity, Laporan, Suhu/Energi) selesai.');

  // --------------------------------------------------------------------------
  // DOMAIN 4: GUDANGKU (PR, PO, RO, Material Requests, Movements)
  // --------------------------------------------------------------------------
  const { data: spDb } = await sb.from('master_spareparts').select('id, id_item, part_code');
  const spByIdItem = new Map();
  const spByCode = new Map();
  for (const s of spDb || []) {
    if (s.id_item) spByIdItem.set(String(s.id_item), String(s.id));
    if (s.part_code) spByCode.set(String(s.part_code), String(s.id));
  }
  const resolveSp = (idItem, partCode) => spByIdItem.get(idItem) || spByCode.get(partCode) || null;

  const prRows = sheetRows(wbGudang, 'PR');
  const { data: exPrs } = await sb.from('purchase_requests').select('id, req_code, nomor_pr');
  const prIdByNomor = new Map();
  const prIdByCode = new Map();
  for (const p of exPrs || []) {
    if (p.nomor_pr) prIdByNomor.set(String(p.nomor_pr), String(p.id));
    if (p.req_code) prIdByCode.set(String(p.req_code), String(p.id));
  }
  const prHdrToInsert = [];
  const seenPrKeys = new Set();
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
    prHdrToInsert.push({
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
  await upsertBatches(sb, 'purchase_requests', prHdrToInsert, 'req_code');

  const { data: allPrs } = await sb.from('purchase_requests').select('id, req_code, nomor_pr');
  for (const p of allPrs || []) {
    if (p.nomor_pr) prIdByNomor.set(String(p.nomor_pr), String(p.id));
    if (p.req_code) prIdByCode.set(String(p.req_code), String(p.id));
  }

  const prItems = prRows
    .map((r) => {
      const lineCode = cleanStr(r['ID Baris PR']);
      const prId = prIdByNomor.get(cleanStr(r['Nomor PR'])) || prIdByCode.get(cleanStr(r['ID Pengajuan']));
      if (!lineCode || !prId) return null;
      const qty = Math.max(0.01, toNum(r['Qty'], 1));
      const batal = toBool(r['Batal'], false);
      const st = normalizePrStatus(r['Status'], batal);
      return {
        pr_id: prId,
        pr_line_code: lineCode,
        sparepart_id: resolveSp(cleanStr(r['ID Item']), cleanStr(r['Kode Barang'])),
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
    .filter(Boolean);
  await upsertBatches(sb, 'purchase_request_items', prItems, 'pr_line_code');

  const { data: prItemsDb } = await sb.from('purchase_request_items').select('id, pr_line_code');
  const prItemByLine = new Map((prItemsDb || []).map((i) => [String(i.pr_line_code), String(i.id)]));

  const { data: vendorsDb } = await sb.from('vendors').select('id, nama_vendor');
  const vendorByName = new Map((vendorsDb || []).map((v) => [String(v.nama_vendor).toLowerCase(), String(v.id)]));

  const poRows = sheetRows(wbGudang, 'PO');
  const poHdrMap = new Map();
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
      ex.subtotal += subtotal;
      ex.nilai_ppn += nilaiPpn;
      ex.total += total;
      if (st === 'Sebagian' || (ex.status !== st && st !== 'Ditutup')) {
        ex.status = 'Sebagian';
      }
    }
  }
  await upsertBatches(sb, 'purchase_orders', [...poHdrMap.values()], 'nomor_po');

  const { data: posDb } = await sb.from('purchase_orders').select('id, nomor_po');
  const poByNomor = new Map((posDb || []).map((p) => [String(p.nomor_po), String(p.id)]));

  const poItems = poRows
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
        sparepart_id: resolveSp(cleanStr(r['ID Item']), cleanStr(r['Kode Barang'])),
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
    .filter(Boolean);
  await upsertBatches(sb, 'purchase_order_items', poItems, 'po_line_code');

  const { data: poItemsDb } = await sb.from('purchase_order_items').select('id, po_line_code, sparepart_id, jenis, satuan, harga_satuan');
  const poItemMap = new Map((poItemsDb || []).map((i) => [String(i.po_line_code), i]));

  const roRows = sheetRows(wbGudang, 'RO');
  const roHdrMap = new Map();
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
  await upsertBatches(sb, 'receiving_orders', [...roHdrMap.values()], 'nomor_ro');

  const { data: rosDb } = await sb.from('receiving_orders').select('id, nomor_ro');
  const roByNomor = new Map((rosDb || []).map((r) => [String(r.nomor_ro), String(r.id)]));

  const roItems = roRows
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
        sparepart_id: poItem.sparepart_id || resolveSp(cleanStr(r['ID Item']), cleanStr(r['Kode Barang'])),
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
    .filter(Boolean);
  await upsertBatches(sb, 'receiving_order_items', roItems, 'ro_line_code');

  const mrPayloads = sheetRows(wbGudang, 'Permintaan Barang')
    .filter((r) => cleanStr(r['ID Permintaan']) && cleanStr(r['Nomor Permintaan']))
    .map((r) => {
      const prioRaw = cleanStr(r['Prioritas']).toLowerCase();
      const prioritas = prioRaw === 'low' ? 'Low' : prioRaw === 'high' ? 'High' : prioRaw === 'urgent' ? 'Urgent' : 'Normal';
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
        status: normalizeMaterialReqStatus(r['Status']),
        persetujuan_oleh_name: cleanStr(r['Persetujuan Oleh']),
        tgl_persetujuan: parseExcelTimestamp(r['Tgl Persetujuan']),
        alasan_tolak_batal: cleanStr(r['Alasan Tolak / Batal']),
        diserahkan_oleh_name: cleanStr(r['Diserahkan Oleh']),
        tgl_diserahkan: parseExcelTimestamp(r['Tgl Diserahkan']),
        created_at: parseExcelTimestamp(r['Dibuat']) || new Date().toISOString(),
      };
    });
  await upsertBatches(sb, 'material_requests', mrPayloads, 'req_code');

  const { data: mrDb } = await sb.from('material_requests').select('id, req_code');
  const mrByCode = new Map((mrDb || []).map((m) => [String(m.req_code), String(m.id)]));

  const mriPayloads = sheetRows(wbGudang, 'Permintaan - Barang')
    .map((r) => {
      const lineCode = cleanStr(r['ID Baris']);
      const reqId = mrByCode.get(cleanStr(r['ID Permintaan']));
      if (!lineCode || !reqId) return null;
      return {
        request_id: reqId,
        req_line_code: lineCode,
        sparepart_id: resolveSp(cleanStr(r['ID Item']), cleanStr(r['Kode Barang'])),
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
        status_dit_rit: normalizeDitRitStatus(r['Status DIT/RIT']),
        created_at: parseExcelTimestamp(r['Dibuat']) || new Date().toISOString(),
      };
    })
    .filter(Boolean);
  await upsertBatches(sb, 'material_request_items', mriPayloads, 'req_line_code');

  const { data: exMovs } = await sb.from('sparepart_transactions').select('id_mutasi').not('id_mutasi', 'is', null);
  const movSet = new Set((exMovs || []).map((m) => String(m.id_mutasi)));
  const movPayloads = sheetRows(wbGudang, 'Pergerakan Stok')
    .map((r) => {
      const idMutasi = cleanStr(r['ID Mutasi']);
      const spId = resolveSp(cleanStr(r['ID Item']), cleanStr(r['Kode Barang']));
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
    .filter(Boolean);
  await insertBatches(sb, 'sparepart_transactions', movPayloads);
  console.log('  [4/6] Gudangku (PR, PO, RO, Permintaan, Pergerakan Stok) selesai.');

  // --------------------------------------------------------------------------
  // DOMAIN 5: LAYOUT LBI JSON (3 Area, CAD Shapes, Room Labels, Specs, Items)
  // --------------------------------------------------------------------------
  if (lbiData?.areas) {
    const areaPayloads = Object.entries(lbiData.areas).map(([areaKey, val], idx) => ({
      area_key: areaKey,
      title: cleanStr(val.title) || areaKey,
      gedung: areaKey.startsWith('lbi2') ? 'LBI 2' : 'LBI 1',
      canvas_width: 1320,
      canvas_height: 820,
      sort_order: idx + 1,
      typography: lbiData.typography || {},
    }));
    await upsertBatches(sb, 'lbi_areas', areaPayloads, 'area_key');

    const { data: areasDb } = await sb.from('lbi_areas').select('id, area_key');
    const areaIdByKey = new Map((areasDb || []).map((a) => [String(a.area_key), String(a.id)]));

    const specLbiPayloads = (lbiData.masterLamps || [])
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
    await upsertBatches(sb, 'lbi_master_specs', specLbiPayloads, 'spec_code');

    const { data: exShapes } = await sb.from('lbi_cad_shapes').select('area_id, shape_code');
    const shapeSet = new Set((exShapes || []).map((s) => `${s.area_id}|${s.shape_code}`));
    const shapePayloads = [];

    const { data: exRooms } = await sb.from('lbi_room_labels').select('area_id, label_code');
    const roomSet = new Set((exRooms || []).map((r) => `${r.area_id}|${r.label_code}`));
    const roomPayloads = [];

    for (const [areaKey, val] of Object.entries(lbiData.areas)) {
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
    await insertBatches(sb, 'lbi_cad_shapes', shapePayloads);
    await insertBatches(sb, 'lbi_room_labels', roomPayloads);

    const { data: exLbiItems } = await sb.from('lbi_layout_items').select('area_id, layer_key, item_code');
    const lbiItemSet = new Set((exLbiItems || []).map((i) => `${i.area_id}|${i.layer_key}|${i.item_code}`));
    const lbiItemPayloads = [];
    for (const [layerKey, areaMap] of Object.entries(lbiData.layers || {})) {
      for (const [areaKey, list] of Object.entries(areaMap || {})) {
        const areaId = areaIdByKey.get(areaKey);
        if (!areaId || !Array.isArray(list)) continue;
        for (const it of list) {
          const code = cleanStr(it.id);
          if (!code || lbiItemSet.has(`${areaId}|${layerKey}|${code}`)) continue;
          lbiItemSet.add(`${areaId}|${layerKey}|${code}`);
          const rawSt = cleanStr(it.status).toLowerCase();
          const status = rawSt === 'broken' || rawSt === 'rusak' ? 'broken' : rawSt === 'warning' || rawSt === 'waspada' ? 'warning' : 'normal';
          lbiItemPayloads.push({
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
    await insertBatches(sb, 'lbi_layout_items', lbiItemPayloads);
  }
  console.log('  [5/6] Layout LBI Web-CAD selesai.');

  // --------------------------------------------------------------------------
  // DOMAIN 6: LOGS & NOTIFICATIONS
  // --------------------------------------------------------------------------
  const { data: exQr } = await sb.from('asset_qr_print_logs').select('item_code, batch_code').limit(2000);
  const qrSet = new Set((exQr || []).map((q) => `${q.item_code}|${q.batch_code}`));
  const qrPayloads = sheetRows(wbCmms, 'QR_Cetak_Mesin')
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
    .filter(Boolean);
  await insertBatches(sb, 'asset_qr_print_logs', qrPayloads);

  const { data: exNotif } = await sb.from('notifications').select('legacy_id').not('legacy_id', 'is', null);
  const notifSet = new Set((exNotif || []).map((n) => String(n.legacy_id)));
  const notifPayloads = [];
  for (const r of sheetRows(wbCmms, 'Notifikasi')) {
    const legacyId = cleanStr(r['ID']);
    if (!legacyId || !cleanStr(r['Judul']) || notifSet.has(legacyId)) continue;
    notifSet.add(legacyId);
    const untukRaw = cleanStr(r['Untuk']);
    const readRaw = cleanStr(r['Dibaca Oleh']);
    notifPayloads.push({
      legacy_id: legacyId,
      target_audience: untukRaw ? untukRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : ['super_admin', 'admin', 'teknisi'],
      judul: cleanStr(r['Judul']),
      pesan: cleanStr(r['Pesan']) || '-',
      tautan_modul: (cleanStr(r['Tautan']) || 'dashboard').toLowerCase(),
      ref_id: legacyId,
      tipe: normalizeNotifTipe(r['Tipe']),
      read_by: readRaw ? readRaw.split(',').map((s) => s.trim()).filter(Boolean) : [],
      created_at: parseExcelTimestamp(r['Waktu']) || new Date().toISOString(),
    });
  }
  for (const r of sheetRows(wbGudang, 'Notifikasi')) {
    const legacyId = `GDK-${cleanStr(r['ID'])}`;
    if (!cleanStr(r['ID']) || !cleanStr(r['Judul']) || notifSet.has(legacyId)) continue;
    notifSet.add(legacyId);
    const untukRaw = cleanStr(r['Untuk']);
    notifPayloads.push({
      legacy_id: legacyId,
      target_audience: untukRaw ? untukRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : ['super_admin', 'admin', 'admin_wh'],
      judul: cleanStr(r['Judul']),
      pesan: cleanStr(r['Isi']) || '-',
      tautan_modul: 'gdk_purchasing',
      ref_id: cleanStr(r['Ref']),
      tipe: 'info',
      read_by: toBool(r['Dibaca'], false) ? ['impor'] : [],
      created_at: parseExcelTimestamp(r['Waktu']) || new Date().toISOString(),
    });
  }
  await insertBatches(sb, 'notifications', notifPayloads);

  const { data: exAudit } = await sb.from('audit_logs').select('occurred_at, username, aksi, modul').limit(4000);
  const auditSet = new Set((exAudit || []).map((a) => `${new Date(a.occurred_at).toISOString().slice(0, 19)}|${a.username}|${a.aksi}|${a.modul}`));
  const auditPayloads = [];
  for (const r of sheetRows(wbCmms, 'Audit_Log')) {
    const ts = parseExcelTimestamp(r['Timestamp']);
    if (!ts) continue;
    const username = cleanStr(r['Username']) || 'system';
    const aksi = cleanStr(r['Aksi']) || 'INFO';
    const modul = cleanStr(r['Modul']) || 'legacy';
    const key = `${new Date(ts).toISOString().slice(0, 19)}|${username}|${aksi}|${modul}`;
    if (auditSet.has(key)) continue;
    auditSet.add(key);
    auditPayloads.push({
      occurred_at: ts,
      username,
      aksi,
      modul,
      detail: cleanStr(r['Detail']),
      device_info: cleanStr(r['Device']),
    });
  }
  for (const r of sheetRows(wbGudang, 'Log')) {
    const ts = parseExcelTimestamp(r['Waktu']);
    if (!ts) continue;
    const username = cleanStr(r['User']) || 'system';
    const aksi = cleanStr(r['Aksi']) || 'INFO';
    const modul = cleanStr(r['Jenis']) || 'gudangku';
    const key = `${new Date(ts).toISOString().slice(0, 19)}|${username}|${aksi}|${modul}`;
    if (auditSet.has(key)) continue;
    auditSet.add(key);
    auditPayloads.push({
      occurred_at: ts,
      username,
      aksi,
      modul,
      detail: cleanStr(r['Detail']),
      device_info: 'Gudangku Legacy',
    });
  }
  await insertBatches(sb, 'audit_logs', auditPayloads);

  const { data: exErrs } = await sb.from('system_error_logs').select('occurred_at, message').limit(1000);
  const errSet = new Set((exErrs || []).map((e) => `${new Date(e.occurred_at).toISOString().slice(0, 19)}|${e.message}`));
  const errPayloads = [];
  for (const r of sheetRows(wbGudang, '_ErrorLog')) {
    const ts = parseExcelTimestamp(r['Waktu']);
    const msg = cleanStr(r['Pesan']);
    if (!ts || !msg) continue;
    const key = `${new Date(ts).toISOString().slice(0, 19)}|${msg}`;
    if (errSet.has(key)) continue;
    errSet.add(key);
    const lvl = cleanStr(r['Level']).toLowerCase();
    errPayloads.push({
      occurred_at: ts,
      username: cleanStr(r['User']) || 'system',
      modul: cleanStr(r['Sumber']) || 'gudangku',
      severity: ['info', 'warning', 'error', 'critical'].includes(lvl) ? lvl : 'error',
      error_code: cleanStr(r['ReqId']),
      message: msg,
      context: { endpoint: cleanStr(r['Endpoint']), stack: cleanStr(r['Stack']), raw: cleanStr(r['Konteks']) },
      resolved: true,
    });
  }
  await insertBatches(sb, 'system_error_logs', errPayloads);
  console.log('  [6/6] Logs & Notifikasi selesai.');

  // Verifikasi jumlah baris live di seluruh tabel utama
  console.log('\n=== VERIFIKASI JUMLAH BARIS LIVE DI SUPABASE ===');
  const checkTables = [
    'master_assets', 'asset_specs', 'technicians', 'master_spareparts', 'sparepart_categories', 'uom_units', 'vendors',
    'pm_aliases', 'pm_checklist_templates', 'pm_plans', 'pm_schedule_revisions', 'pm_histories',
    'machine_issue_reports', 'work_orders', 'activity_logs', 'shift_handovers', 'monitoring_logs', 'monitoring_log_details',
    'purchase_requests', 'purchase_request_items', 'purchase_orders', 'purchase_order_items', 'receiving_orders', 'receiving_order_items',
    'material_requests', 'material_request_items', 'sparepart_transactions',
    'lbi_areas', 'lbi_cad_shapes', 'lbi_room_labels', 'lbi_master_specs', 'lbi_layout_items',
    'asset_qr_print_logs', 'notifications', 'audit_logs', 'system_error_logs',
  ];
  for (const t of checkTables) {
    const { count, error } = await sb.from(t).select('id', { count: 'exact', head: true });
    console.log(`  ${t.padEnd(28)}: ${error ? 'ERR ' + error.message : count}`);
  }
}

main().catch((err) => {
  console.error('\nMigration error:', err);
  process.exit(1);
});
