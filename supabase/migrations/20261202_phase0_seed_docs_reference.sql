-- ============================================================================
-- MTCCore LBI — FASE 0: Seed Referensi Aman dari Folder docs/
-- Dihasilkan otomatis oleh scripts/generate-docs-seed.mjs
-- Prinsip aman: memakai ON CONFLICT DO NOTHING / WHERE NOT EXISTS agar
-- TIDAK PERNAH menimpa data produksi yang sudah berjalan di Supabase.
-- ============================================================================

BEGIN;

-- 1. Seed app_roles (dari sheet Roles + role operator standar)
INSERT INTO public.app_roles (role_key, nama_role, deskripsi, default_menu_access)
VALUES ('super_admin', 'Super Admin', 'Akses penuh termasuk restore dan kelola user', '{"dashboard":"LTEH","log":"LTEH","pm":"LTEH","wo":"LTEH","master":"LTEH","kpi":"LTEH","user":"LTEH","settings":"LTEH","audit":"LTEH","backup":"LTEH","suhu":"LTEH"}'::jsonb)
ON CONFLICT (role_key) DO NOTHING;
INSERT INTO public.app_roles (role_key, nama_role, deskripsi, default_menu_access)
VALUES ('admin', 'Admin', 'Kelola data master, user, dan backup (tanpa restore)', '{"dashboard":"L","log":"LTEH","pm":"LTEH","wo":"LTEH","master":"LTEH","kpi":"L","user":"LTEH","settings":"LE","audit":"L","backup":"LT","suhu":"LTEH"}'::jsonb)
ON CONFLICT (role_key) DO NOTHING;
INSERT INTO public.app_roles (role_key, nama_role, deskripsi, default_menu_access)
VALUES ('teknisi', 'Teknisi', 'Input log aktivitas, PM, dan work order', '{"dashboard":"L","log":"LTE","pm":"LE","wo":"LTE","kpi":"L","suhu":"LTE"}'::jsonb)
ON CONFLICT (role_key) DO NOTHING;
INSERT INTO public.app_roles (role_key, nama_role, deskripsi, default_menu_access)
VALUES ('viewer', 'Viewer', 'Hanya melihat data', '{"dashboard":"L","log":"L","pm":"L","wo":"L","kpi":"L","suhu":"L"}'::jsonb)
ON CONFLICT (role_key) DO NOTHING;
INSERT INTO public.app_roles (role_key, nama_role, deskripsi, default_menu_access)
VALUES ('operator', 'Operator', 'Input laporan masalah, monitoring suhu & peminjaman alat', '{"dashboard":"L","wo":"LT","suhu":"LTE"}'::jsonb)
ON CONFLICT (role_key) DO NOTHING;

-- 2. Seed app_settings (Settings + Fitur_Setting + Gudangku Pengaturan)
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('NAMA_PERUSAHAAN', 'core', '"PT Laukita Bersama Indonesia"'::jsonb, 'Nama perusahaan')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('ALAMAT_PERUSAHAAN', 'core', '""'::jsonb, 'Alamat perusahaan')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('LOGO_URL', 'core', '""'::jsonb, 'URL logo')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('TIMEZONE', 'core', '"Asia/Jakarta"'::jsonb, 'Zona waktu')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('FORMAT_TANGGAL', 'core', '"dd/MM/yyyy"'::jsonb, 'Format tanggal')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('DURASI_SESI_MENIT', 'core', '480'::jsonb, 'Durasi sesi login (menit)')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('AUTO_BACKUP_HARI', 'core', '1'::jsonb, 'Interval auto-backup (hari)')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('RETENSI_BACKUP', 'core', '14'::jsonb, 'Jumlah backup yang disimpan')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('ALERT_STOK_AKTIF', 'core', 'true'::jsonb, 'Tampilkan alert stok di bawah minimum')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('DAFTAR_SHIFT', 'core', '"Pagi,Siang,Malam"'::jsonb, 'Daftar shift, dipisah koma')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('TEMA', 'core', '"terang"'::jsonb, 'terang / gelap')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('PM_JATUH_TEMPO_HARI', 'core', '7'::jsonb, 'Banner PM yang jatuh tempo dalam N hari')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('MODE_TEST_TEKNISI', 'core', 'true'::jsonb, 'TRUE = teknisi boleh latihan di Monitoring Suhu')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('FOTO_AKTIF', 'core', 'true'::jsonb, 'TRUE = upload foto per item di Monitoring Suhu')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('FITUR_LATIHAN_AKTIF', 'fitur', 'true'::jsonb, 'Mode latihan tersedia di Monitoring Suhu')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('FITUR_FOTO_AKTIF', 'fitur', 'true'::jsonb, 'Foto di Monitoring Suhu')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('FITUR_FOTO_WO', 'fitur', 'true'::jsonb, 'Foto di Work Order')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('FITUR_FOTO_LOGBOOK', 'fitur', 'true'::jsonb, 'Foto di Logbook Shift')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('FITUR_LATIHAN_HARI', 'fitur', '7'::jsonb, 'Hapus otomatis data latihan setelah (hari)')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('FITUR_FOTO_HARI', 'fitur', '0'::jsonb, 'Hapus otomatis foto setelah (hari)')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('FITUR_WO_BATAS_ISI_MENIT', 'fitur', '15'::jsonb, 'Batas waktu pengisian penyelesaian WO (menit)')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_PERUSAHAAN', 'gudangku', '"PT Laukita Bersama Indonesia"'::jsonb, 'Nama perusahaan di kop laporan')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_JUDUL_REKAP', 'gudangku', '"Rekapitulasi Persediaan Sparepart Maintenance"'::jsonb, 'Judul laporan rekapitulasi')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_DOC_NO', 'gudangku', '""'::jsonb, 'Doc No. di kop rekapitulasi')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_REV_NO', 'gudangku', '""'::jsonb, 'Rev No. di kop rekapitulasi')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_REV_TGL', 'gudangku', '""'::jsonb, 'Rev. di kop rekapitulasi')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_SKU_PREFIX', 'gudangku', '""'::jsonb, 'Awalan Kode Barang otomatis (kosong = FM-001, CS-026, ...)')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_SKU_DIGIT', 'gudangku', '"3"'::jsonb, 'Jumlah digit nomor urut Kode Barang otomatis')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_TGL_MULAI_STOK', 'gudangku', '"2026-10-17"'::jsonb, 'RO bertanggal sama atau setelah ini otomatis menambah stok')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_IZINKAN_MINUS', 'gudangku', '"Tidak"'::jsonb, 'Ya = boleh mengeluarkan barang melebihi stok tersedia')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_PPN_DEFAULT', 'gudangku', '"11"'::jsonb, 'Tarif PPN bawaan (%) di form PO')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_KUNCI_SEBELUM', 'gudangku', '""'::jsonb, 'Data bertanggal sebelum tanggal ini tidak bisa diubah. Kosong = semua bisa diubah.')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_TAMPIL_SKU', 'gudangku', '"Ya"'::jsonb, 'Tampilkan kolom kode SKU di tabel (Ya/Tidak)')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_HARGA_VALID', 'gudangku', '"standar_lalu_po"'::jsonb, 'Dasar nilai persediaan: standar_lalu_po, po_terakhir, atau standar')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_AREA_LIST', 'gudangku', '"Mesin LBI 1; Mesin LBI 2; Facility"'::jsonb, 'Pilihan Area / Departemen di form permintaan (pisahkan dengan ;)')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_WA_NOMOR', 'gudangku', '""'::jsonb, 'Nomor WhatsApp tujuan kirim form permintaan (mis. 62812xxxx). Kosong = pilih kontak di WA.')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES ('GDK_PERLU_DIT', 'gudangku', '"Ya"'::jsonb, 'Pengambilan barang wajib dilengkapi nomor DIT lalu RIT (Ya/Tidak)')
ON CONFLICT (key) DO NOTHING;

-- 3. Backfill aman shift_schedules (hanya jika shift belum terdaftar)
INSERT INTO public.shift_schedules (shift, label, start_time, end_time, deadline_time, edit_window_minutes)
SELECT 1, 'Shift 1', '07:00', '15:30', '16:10', 10
WHERE NOT EXISTS (SELECT 1 FROM public.shift_schedules WHERE shift = 1);
INSERT INTO public.shift_schedules (shift, label, start_time, end_time, deadline_time, edit_window_minutes)
SELECT 2, 'Shift 2', '15:00', '23:30', '00:10', 10
WHERE NOT EXISTS (SELECT 1 FROM public.shift_schedules WHERE shift = 2);
INSERT INTO public.shift_schedules (shift, label, start_time, end_time, deadline_time, edit_window_minutes)
SELECT 3, 'Shift 3 (Malam + Energi)', '23:00', '07:30', '08:10', 10
WHERE NOT EXISTS (SELECT 1 FROM public.shift_schedules WHERE shift = 3);

-- 4. Backfill aman monitoring_items (18 Titik_Suhu + 30 Item_Energi dari Excel)
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'REEFER_1', 'Container reefer 1', 'Container & cold storage', 'Container', 'suhu', '°C', -22, -18, 0.5, 1, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'REEFER_1');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'REEFER_2', 'Container reefer 2', 'Container & cold storage', 'Container', 'suhu', '°C', -22, -18, 0.5, 2, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'REEFER_2');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'REEFER_3', 'Container reefer 3', 'Container & cold storage', 'Container', 'suhu', '°C', -22, -18, 0.5, 3, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'REEFER_3');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'CS_KIRI', 'Container CS 1 (kiri)', 'Container & cold storage', 'Container', 'suhu', '°C', -23, -18, 0.5, 4, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'CS_KIRI');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'CS_KANAN', 'Container CS 1 (kanan)', 'Container & cold storage', 'Container', 'suhu', '°C', -23, -18, 0.5, 5, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'CS_KANAN');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'COLD_STORAGE_2', 'Cold storage 2', 'Container & cold storage', 'Cold storage', 'suhu', '°C', -25, -18, 0.5, 6, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'COLD_STORAGE_2');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'CHRM', 'CHRM', 'Chiller & blast', 'Chiller', 'suhu', '°C', 0, 5, 0.5, 7, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'CHRM');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'CHD', 'CHD', 'Chiller & blast', 'Chiller', 'suhu', '°C', 0, 5, 0.5, 8, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'CHD');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'CHP', 'CHP', 'Chiller & blast', 'Chiller', 'suhu', '°C', 0, 5, 0.5, 9, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'CHP');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'ABC_1A', 'Air blast chiller 1A', 'Chiller & blast', 'Blast', 'suhu', '°C', 0, 5, 0.5, 10, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'ABC_1A');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'ABF_1B', 'Air blast freezer 1B', 'Chiller & blast', 'Blast', 'suhu', '°C', -40, -30, 0.5, 11, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'ABF_1B');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'ANTEROOM', 'Anteroom', 'Area produksi & gudang', 'Produksi', 'suhu', '°C', 8, 25, 0.5, 12, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'ANTEROOM');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'MEAT_PREP', 'R. meat preparasi', 'Area produksi & gudang', 'Produksi', 'suhu', '°C', 5, 10, 0.5, 13, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'MEAT_PREP');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'CHICKEN', 'R. chicken', 'Area produksi & gudang', 'Produksi', 'suhu', '°C', 5, 10, 0.5, 14, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'CHICKEN');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'PREP_SAYUR', 'R. preparasi sayur', 'Area produksi & gudang', 'Produksi', 'suhu', '°C', 10, 16, 0.5, 15, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'PREP_SAYUR');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'FILLING', 'R. filling & sealing', 'Area produksi & gudang', 'Produksi', 'suhu', '°C', 18, 25, 0.5, 16, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'FILLING');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'CARTONING', 'R. cartoning', 'Area produksi & gudang', 'Produksi', 'suhu', '°C', 18, 25, 0.5, 17, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'CARTONING');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'GUDANG_DRY', 'Gudang dry storage', 'Area produksi & gudang', 'Gudang', 'suhu', '°C', 20, 30, 0.5, 18, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'GUDANG_DRY');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LVL_TANKI', 'Level tanki stainless', 'Energy - Rutin', 'sebagian', 'energi', '', NULL, NULL, 0, 101, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LVL_TANKI');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LVL_GT', 'Level GT', 'Energy - Rutin', 'sebagian', 'energi', '', NULL, NULL, 0, 102, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LVL_GT');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LVL_RO', 'Level RO', 'Energy - Rutin', 'sebagian', 'energi', '%', NULL, NULL, 0, 103, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LVL_RO');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'PRESS_GAS', 'Pressure gauge gas', 'Energy - Rutin', 'sebagian', 'energi', 'PSI', NULL, NULL, 0, 104, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'PRESS_GAS');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'WM_AIR_SUMUR', 'WM Air sumur', 'Energy - Air', 'full', 'energi', 'm³', NULL, NULL, 0, 105, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'WM_AIR_SUMUR');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'WM_AIR_BERSIH_LBI', 'WM Air Bersih LBI', 'Energy - Air', 'full', 'energi', 'm³', NULL, NULL, 0, 106, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'WM_AIR_BERSIH_LBI');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'WM_AIR_BERSIH_CJ', 'WM Air bersih CJ', 'Energy - Air', 'full', 'energi', 'm³', NULL, NULL, 0, 107, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'WM_AIR_BERSIH_CJ');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'WM_AIR_MINUM_LBI', 'WM Air Minum LBI', 'Energy - Air', 'full', 'energi', 'm³', NULL, NULL, 0, 108, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'WM_AIR_MINUM_LBI');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'WM_AIR_MINUM_CJ', 'WM Air Minum CJ', 'Energy - Air', 'full', 'energi', 'm³', NULL, NULL, 0, 109, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'WM_AIR_MINUM_CJ');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'WM_SUPLY_TANKI', 'WM Suply Tanki', 'Energy - Air', 'full', 'energi', 'm³', NULL, NULL, 0, 110, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'WM_SUPLY_TANKI');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'WM_OUT_WWTP', 'WM Out WWTP', 'Energy - Gas', 'full', 'energi', 'm³', NULL, NULL, 0, 111, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'WM_OUT_WWTP');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'FM_GAS_PUSAT', 'FM Gas Pusat', 'Energy - Gas', 'full', 'energi', 'm³', NULL, NULL, 0, 112, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'FM_GAS_PUSAT');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'FM_GAS_BOILER_CJ', 'FM Gas Boiler CJ', 'Energy - Gas', 'full', 'energi', 'm³', NULL, NULL, 0, 113, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'FM_GAS_BOILER_CJ');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'PLN_BP', 'Kwh BP', 'kWh PLN pusat', 'full', 'energi', 'kWh', NULL, NULL, 0, 114, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'PLN_BP');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'PLN_LBP', 'Kwh LBP', 'kWh PLN pusat', 'full', 'energi', 'kWh', NULL, NULL, 0, 115, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'PLN_LBP');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'PLN_KVARH', 'Kwh Kvarh', 'kWh PLN pusat', 'full', 'energi', 'kWh', NULL, NULL, 0, 116, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'PLN_KVARH');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LBI1_BP', 'Kwh BP', 'kWh LBI-1', 'full', 'energi', 'kWh', NULL, NULL, 0, 117, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LBI1_BP');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LBI1_LBP', 'Kwh LBP', 'kWh LBI-1', 'full', 'energi', 'kWh', NULL, NULL, 0, 118, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LBI1_LBP');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LBI1_KVARH', 'Kwh Kvarh', 'kWh LBI-1', 'full', 'energi', 'kWh', NULL, NULL, 0, 119, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LBI1_KVARH');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LBI2_BP', 'Kwh BP', 'kWh LBI-2 (G.CJ)', 'full', 'energi', 'kWh', NULL, NULL, 0, 120, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LBI2_BP');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LBI2_LBP', 'Kwh LBP', 'kWh LBI-2 (G.CJ)', 'full', 'energi', 'kWh', NULL, NULL, 0, 121, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LBI2_LBP');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LBI2_KVARH', 'Kwh Kvarh', 'kWh LBI-2 (G.CJ)', 'full', 'energi', 'kWh', NULL, NULL, 0, 122, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LBI2_KVARH');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LVMDP_SEAWEED_T1', 'Kwh Seaweed T1', 'kWh Meter LVMDP 2 CJ', 'full', 'energi', 'kWh', NULL, NULL, 0, 123, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LVMDP_SEAWEED_T1');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LVMDP_SEAWEED_T2', 'Kwh Seaweed T2', 'kWh Meter LVMDP 2 CJ', 'full', 'energi', 'kWh', NULL, NULL, 0, 124, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LVMDP_SEAWEED_T2');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LVMDP_MANDU_T1', 'Kwh Mandu T1', 'kWh Meter LVMDP 2 CJ', 'full', 'energi', 'kWh', NULL, NULL, 0, 125, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LVMDP_MANDU_T1');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LVMDP_MANDU_T2', 'Kwh Mandu T2', 'kWh Meter LVMDP 2 CJ', 'full', 'energi', 'kWh', NULL, NULL, 0, 126, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LVMDP_MANDU_T2');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LVMDP_UTIL_T1', 'Kwh Utility (Basement) T1', 'kWh Meter LVMDP 2 CJ', 'full', 'energi', 'kWh', NULL, NULL, 0, 127, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LVMDP_UTIL_T1');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LVMDP_UTIL_T2', 'Kwh Utility (Basement) T2', 'kWh Meter LVMDP 2 CJ', 'full', 'energi', 'kWh', NULL, NULL, 0, 128, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LVMDP_UTIL_T2');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LVMDP_PP_T1', 'Kwh PP (basement) T1', 'kWh Meter LVMDP 2 CJ', 'full', 'energi', 'kWh', NULL, NULL, 0, 129, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LVMDP_PP_T1');
INSERT INTO public.monitoring_items (code, name, group_name, sub_group, category, unit, min_val, max_val, margin, sort_order, is_active)
SELECT 'LVMDP_PP_T2', 'Kwh PP (basement) T2', 'kWh Meter LVMDP 2 CJ', 'full', 'energi', 'kWh', NULL, NULL, 0, 130, true
WHERE NOT EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = 'LVMDP_PP_T2');

COMMIT;
