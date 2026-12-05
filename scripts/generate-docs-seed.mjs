import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';

const ROOT = process.cwd();
const CMMS_XLSX = path.join(ROOT, 'docs', 'CMMS MTC Database.xlsx');
const GUDANG_XLSX = path.join(ROOT, 'docs', 'Gudangku', 'Gudangku - Upd merged CostCo.xlsx');
const LBI_JSON = path.join(ROOT, 'docs', 'lbi_layout_lighting_db.json');
const OUT_SQL = path.join(ROOT, 'supabase', 'migrations', '20261202_phase0_seed_docs_reference.sql');

function sqlStr(val) {
  if (val === null || val === undefined) return 'NULL';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function sqlNum(val) {
  if (val === null || val === undefined || val === '') return 'NULL';
  const n = Number(val);
  return Number.isFinite(n) ? String(n) : 'NULL';
}

function sqlJson(obj) {
  return `${sqlStr(JSON.stringify(obj))}::jsonb`;
}

function excelSerialToTime(val) {
  if (typeof val === 'string' && /^\d{1,2}:\d{2}/.test(val)) return val.slice(0, 5);
  const num = Number(val);
  if (!Number.isFinite(num)) return '07:00';
  const totalMinutes = Math.round((num % 1) * 24 * 60);
  const hh = String(Math.floor(totalMinutes / 60) % 24).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function parseMenuAccessString(raw) {
  const result = {};
  if (!raw) return result;
  for (const pair of String(raw).split(',')) {
    const [k, v] = pair.split(':').map((s) => s.trim());
    if (k) result[k] = v || '-';
  }
  return result;
}

const wbCmms = XLSX.readFile(CMMS_XLSX);
const wbGudang = XLSX.readFile(GUDANG_XLSX);
const lbiData = JSON.parse(fs.readFileSync(LBI_JSON, 'utf8'));

const rolesRows = XLSX.utils.sheet_to_json(wbCmms.Sheets['Roles'], { defval: '' });
const settingsRows = XLSX.utils.sheet_to_json(wbCmms.Sheets['Settings'], { defval: '' });
const fiturRows = XLSX.utils.sheet_to_json(wbCmms.Sheets['Fitur_Setting'], { defval: '' });
const gudangSettingsRows = XLSX.utils.sheet_to_json(wbGudang.Sheets['Pengaturan'], { defval: '' });
const suhuRows = XLSX.utils.sheet_to_json(wbCmms.Sheets['Titik_Suhu'], { defval: '' });
const energiRows = XLSX.utils.sheet_to_json(wbCmms.Sheets['Item_Energi'], { defval: '' });
const shiftRows = XLSX.utils.sheet_to_json(wbCmms.Sheets['Jadwal_Shift'], { defval: '' });

const lines = [
  '-- ============================================================================',
  '-- MTCCore LBI — FASE 0: Seed Referensi Aman dari Folder docs/',
  '-- Dihasilkan otomatis oleh scripts/generate-docs-seed.mjs',
  '-- Prinsip aman: memakai ON CONFLICT DO NOTHING / WHERE NOT EXISTS agar',
  '-- TIDAK PERNAH menimpa data produksi yang sudah berjalan di Supabase.',
  '-- ============================================================================',
  '',
  'BEGIN;',
  '',
  '-- 1. Seed app_roles (dari sheet Roles + role operator standar)',
];

const roleKeyMap = {
  'Super Admin': 'super_admin',
  Admin: 'admin',
  Teknisi: 'teknisi',
  Viewer: 'viewer',
};

for (const r of rolesRows) {
  const namaRole = String(r['Nama Role'] || '').trim();
  const roleKey = roleKeyMap[namaRole] || namaRole.toLowerCase().replace(/\s+/g, '_');
  const desc = String(r['Deskripsi'] || '').trim();
  const menuAccess = parseMenuAccessString(r['Default MenuAccess']);
  lines.push(
    `INSERT INTO public.app_roles (role_key, nama_role, deskripsi, default_menu_access)`,
    `VALUES (${sqlStr(roleKey)}, ${sqlStr(namaRole)}, ${sqlStr(desc)}, ${sqlJson(menuAccess)})`,
    `ON CONFLICT (role_key) DO NOTHING;`
  );
}

lines.push(
  `INSERT INTO public.app_roles (role_key, nama_role, deskripsi, default_menu_access)`,
  `VALUES ('operator', 'Operator', 'Input laporan masalah, monitoring suhu & peminjaman alat', '{"dashboard":"L","wo":"LT","suhu":"LTE"}'::jsonb)`,
  `ON CONFLICT (role_key) DO NOTHING;`,
  ''
);

lines.push('-- 2. Seed app_settings (Settings + Fitur_Setting + Gudangku Pengaturan)');
for (const s of settingsRows) {
  const key = String(s['Key'] || '').trim();
  if (!key) continue;
  let val = s['Value'];
  if (key === 'NAMA_PERUSAHAAN') {
    val = 'PT Laukita Bersama Indonesia';
  }
  lines.push(
    `INSERT INTO public.app_settings (key, namespace, value, keterangan)`,
    `VALUES (${sqlStr(key)}, 'core', ${sqlJson(val)}, ${sqlStr(s['Keterangan'] || '')})`,
    `ON CONFLICT (key) DO NOTHING;`
  );
}

for (const f of fiturRows) {
  const key = String(f['Key'] || '').trim();
  if (!key) continue;
  lines.push(
    `INSERT INTO public.app_settings (key, namespace, value, keterangan)`,
    `VALUES (${sqlStr('FITUR_' + key)}, 'fitur', ${sqlJson(f['Value'])}, ${sqlStr(f['Keterangan'] || '')})`,
    `ON CONFLICT (key) DO NOTHING;`
  );
}

for (const g of gudangSettingsRows) {
  const key = String(g['Kunci'] || '').trim();
  if (!key) continue;
  lines.push(
    `INSERT INTO public.app_settings (key, namespace, value, keterangan)`,
    `VALUES (${sqlStr('GDK_' + key.toUpperCase())}, 'gudangku', ${sqlJson(g['Nilai'])}, ${sqlStr(g['Keterangan'] || '')})`,
    `ON CONFLICT (key) DO NOTHING;`
  );
}
lines.push('');

lines.push('-- 3. Backfill aman shift_schedules (hanya jika shift belum terdaftar)');
const latestShifts = new Map();
for (const sh of shiftRows) {
  const sNum = Number(sh['Shift']);
  if (!Number.isFinite(sNum)) continue;
  latestShifts.set(sNum, sh);
}
for (const [sNum, sh] of [...latestShifts.entries()].sort((a, b) => a[0] - b[0])) {
  const startStr = excelSerialToTime(sh['Jam Mulai']);
  const endStr = excelSerialToTime(sh['Jam Selesai']);
  const [eh, em] = endStr.split(':').map(Number);
  const totalDeadlineMin = (eh * 60 + em + 40) % (24 * 60);
  const deadlineStr = `${String(Math.floor(totalDeadlineMin / 60)).padStart(2, '0')}:${String(totalDeadlineMin % 60).padStart(2, '0')}`;
  const label = sNum === 3 ? 'Shift 3 (Malam + Energi)' : String(sh['Nama Shift'] || `Shift ${sNum}`);
  const editWin = Number(sh['Extend Menit']) > 0 ? Number(sh['Extend Menit']) : 15;

  lines.push(
    `INSERT INTO public.shift_schedules (shift, label, start_time, end_time, deadline_time, edit_window_minutes)`,
    `SELECT ${sNum}, ${sqlStr(label)}, ${sqlStr(startStr)}, ${sqlStr(endStr)}, ${sqlStr(deadlineStr)}, ${editWin}`,
    `WHERE NOT EXISTS (SELECT 1 FROM public.shift_schedules WHERE shift = ${sNum});`
  );
}
lines.push('');

lines.push('-- 4. Backfill aman monitoring_items (18 Titik_Suhu + 30 Item_Energi dari Excel)');
for (const t of suhuRows) {
  const code = String(t['Kode'] || '').trim();
  if (!code) continue;
  const active = String(t['Aktif'] || 'Ya').toLowerCase() === 'ya';
  lines.push(
    `INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)`,
    `SELECT ${sqlStr(code)}, ${sqlStr(t['Nama'])}, ${sqlStr(t['Grup'])}, ${sqlStr(t['Area'])}, 'suhu', '°C', ${sqlNum(t['Batas Min'])}, ${sqlNum(t['Batas Max'])}, ${sqlNum(t['Margin Waspada'] || 0.5)}, ${sqlNum(t['Urutan'] || 0)}, ${active ? 'true' : 'false'}`,
    `WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = ${sqlStr(code)});`
  );
}

for (const e of energiRows) {
  const code = String(e['Kode'] || '').trim();
  if (!code) continue;
  const active = String(e['Aktif'] || 'Ya').toLowerCase() === 'ya';
  const sortOrder = 100 + Number(e['Urutan'] || 0);
  const subGroup = String(e['Jenis'] || 'full').trim();
  lines.push(
    `INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)`,
    `SELECT ${sqlStr(code)}, ${sqlStr(e['Nama'])}, ${sqlStr(e['Grup'])}, ${sqlStr(subGroup)}, 'energi', ${sqlStr(e['Satuan'] || '')}, NULL, NULL, 0, ${sortOrder}, ${active ? 'true' : 'false'}`,
    `WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = ${sqlStr(code)});`
  );
}

lines.push('', 'COMMIT;', '');

fs.writeFileSync(OUT_SQL, lines.join('\n'), 'utf8');

console.log('Generated:', OUT_SQL);
console.log('Summary of docs/ reference counts:');
console.log('  CMMS Roles:', rolesRows.length, '| Settings:', settingsRows.length, '| Fitur_Setting:', fiturRows.length);
console.log('  CMMS Titik_Suhu:', suhuRows.length, '| Item_Energi:', energiRows.length, '| Jadwal_Shift:', shiftRows.length);
console.log('  CMMS Master_Mesin:', XLSX.utils.sheet_to_json(wbCmms.Sheets['Master_Mesin']).length);
console.log('  CMMS Master_Teknisi:', XLSX.utils.sheet_to_json(wbCmms.Sheets['Master_Teknisi']).length);
console.log('  Gudangku Master Sparepart:', XLSX.utils.sheet_to_json(wbGudang.Sheets['Master Sparepart']).length);
console.log('  Gudangku Vendor:', XLSX.utils.sheet_to_json(wbGudang.Sheets['Vendor']).length);
console.log('  LBI JSON areas:', Object.keys(lbiData.areas || {}).join(', '), '| masterLamps:', (lbiData.masterLamps || []).length);
