-- ============================================================================
-- MTCCore LBI — FASE 2: Database Master, RBAC Teknisi & Ekosistem Kode QR
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Perluasan Tabel public.master_assets (Master_Mesin) + public.asset_specs (Spek_Mesin)
-- ----------------------------------------------------------------------------
ALTER TABLE public.master_assets
  ADD COLUMN IF NOT EXISTS legacy_machine_id text,
  ADD COLUMN IF NOT EXISTS divisi text NOT NULL DEFAULT 'Mesin Produksi',
  ADD COLUMN IF NOT EXISTS gedung_area text NOT NULL DEFAULT 'LBI 1',
  ADD COLUMN IF NOT EXISTS lokasi text NOT NULL DEFAULT 'Mesin LBI 1',
  ADD COLUMN IF NOT EXISTS area_proses text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS no_urut_pm integer,
  ADD COLUMN IF NOT EXISTS id_equipment text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS tgl_nonaktif_pm date,
  ADD COLUMN IF NOT EXISTS catatan_pm text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS ikut_pm boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS tgl_disposan date,
  ADD COLUMN IF NOT EXISTS ket_disposan text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.master_assets'::regclass
      AND conname = 'master_assets_divisi_check'
  ) THEN
    ALTER TABLE public.master_assets
      ADD CONSTRAINT master_assets_divisi_check
      CHECK (divisi IN ('Mesin Produksi', 'Facility', 'Utility'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.master_assets'::regclass
      AND conname = 'master_assets_gedung_area_check'
  ) THEN
    ALTER TABLE public.master_assets
      ADD CONSTRAINT master_assets_gedung_area_check
      CHECK (gedung_area IN ('LBI 1', 'LBI 2 - Mandu', 'LBI 2 - Seaweed'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.master_assets'::regclass
      AND conname = 'master_assets_lokasi_check'
  ) THEN
    ALTER TABLE public.master_assets
      ADD CONSTRAINT master_assets_lokasi_check
      CHECK (lokasi IN ('Mesin LBI 1', 'Mesin LBI 2', 'Fac & Utl LBI 1', 'Fac & Utl LBI 2'));
  END IF;
END $$;

UPDATE public.master_assets
SET
  gedung_area = CASE
    WHEN facility = 'LBI 2' AND area_zone ILIKE '%seaweed%' THEN 'LBI 2 - Seaweed'
    WHEN facility = 'LBI 2' THEN 'LBI 2 - Mandu'
    ELSE 'LBI 1'
  END,
  lokasi = CASE
    WHEN facility = 'LBI 2' AND divisi IN ('Facility', 'Utility') THEN 'Fac & Utl LBI 2'
    WHEN facility = 'LBI 2' THEN 'Mesin LBI 2'
    WHEN divisi IN ('Facility', 'Utility') THEN 'Fac & Utl LBI 1'
    ELSE 'Mesin LBI 1'
  END
WHERE gedung_area = 'LBI 1' AND facility = 'LBI 2';

CREATE INDEX IF NOT EXISTS idx_master_assets_lokasi_divisi ON public.master_assets (lokasi, divisi, status);
CREATE INDEX IF NOT EXISTS idx_master_assets_code_upper ON public.master_assets (upper(asset_code));

CREATE TABLE IF NOT EXISTS public.asset_specs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL UNIQUE REFERENCES public.master_assets(id) ON DELETE CASCADE,
  id_mesin text NOT NULL DEFAULT '',
  kritikalitas text NOT NULL DEFAULT 'Medium' CHECK (kritikalitas IN ('Low', 'Medium', 'High', 'Critical')),
  merk text NOT NULL DEFAULT '',
  model text NOT NULL DEFAULT '',
  no_seri text NOT NULL DEFAULT '',
  tahun text NOT NULL DEFAULT '',
  kapasitas text NOT NULL DEFAULT '',
  daya text NOT NULL DEFAULT '',
  tegangan text NOT NULL DEFAULT '',
  vendor text NOT NULL DEFAULT '',
  tgl_instalasi date,
  manual_url text NOT NULL DEFAULT '',
  spek_lain text NOT NULL DEFAULT '',
  catatan text NOT NULL DEFAULT '',
  komponen_utama text NOT NULL DEFAULT '',
  foto_path text NOT NULL DEFAULT '',
  foto_url text NOT NULL DEFAULT '',
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 2. Log Cetak QR (Mesin 50x50 mm, Sparepart 35x35 mm, PM A4) & Kategori Mesin
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.asset_qr_print_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  printed_at timestamptz NOT NULL DEFAULT now(),
  label_type text NOT NULL DEFAULT 'MESIN_50MM' CHECK (label_type IN ('MESIN_50MM', 'SPAREPART_35MM', 'PM_A4')),
  asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL,
  sparepart_id uuid REFERENCES public.master_spareparts(id) ON DELETE SET NULL,
  item_code text NOT NULL DEFAULT '',
  item_name text NOT NULL DEFAULT '',
  lokasi text NOT NULL DEFAULT '',
  printed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  printed_by_name text NOT NULL DEFAULT '',
  batch_code text NOT NULL DEFAULT '',
  jumlah_label integer NOT NULL DEFAULT 1 CHECK (jumlah_label >= 1),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_asset_qr_print_logs_printed_at ON public.asset_qr_print_logs (printed_at DESC);

CREATE TABLE IF NOT EXISTS public.asset_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text,
  pekerjaan text NOT NULL,
  area text NOT NULL DEFAULT '',
  divisi text NOT NULL DEFAULT 'Mesin Produksi' CHECK (divisi IN ('Mesin Produksi', 'Facility', 'Utility')),
  daftar_mesin jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 3. Master Teknisi (`public.technicians`) dengan Proteksi Mutlak Anti-Super-Admin
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.technicians (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_tek_id text,
  user_id uuid UNIQUE REFERENCES public.users(id) ON DELETE SET NULL,
  nama text NOT NULL,
  inisial text NOT NULL DEFAULT '',
  jabatan text NOT NULL DEFAULT 'Teknisi MTC',
  nik text NOT NULL DEFAULT '',
  no_hp text NOT NULL DEFAULT '',
  divisi text NOT NULL DEFAULT 'Maintenance',
  shift_default integer CHECK (shift_default IS NULL OR shift_default BETWEEN 1 AND 3),
  status_kepegawaian text NOT NULL DEFAULT 'Tetap',
  tgl_awal date,
  tgl_akhir date,
  catatan text NOT NULL DEFAULT '',
  foto_path text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_technicians_active ON public.technicians (is_active, nama);

CREATE OR REPLACE FUNCTION public.fn_prevent_super_admin_technician()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_role text;
BEGIN
  IF NEW.user_id IS NOT NULL THEN
    SELECT role INTO v_role FROM public.users WHERE id = NEW.user_id LIMIT 1;
    IF v_role IN ('super_admin', 'viewer') THEN
      RAISE EXCEPTION 'Akun ber-role % tidak boleh didaftarkan sebagai teknisi lapangan.', v_role;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_super_admin_technician ON public.technicians;
CREATE TRIGGER trg_prevent_super_admin_technician
  BEFORE INSERT OR UPDATE ON public.technicians
  FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_super_admin_technician();

-- Sinkronkan teknisi aktif existing dari public.users (strictly excluding super_admin & viewer)
INSERT INTO public.technicians (user_id, nama, inisial, jabatan, divisi, is_active)
SELECT
  u.id,
  u.full_name,
  upper(left(regexp_replace(u.full_name, '[^A-Za-z]', '', 'g'), 3)),
  COALESCE(NULLIF(u.jabatan, ''), CASE WHEN u.role = 'admin' THEN 'Admin MTC' ELSE 'Teknisi MTC' END),
  COALESCE(NULLIF(u.department, ''), 'Maintenance'),
  u.is_active
FROM public.users u
WHERE u.role IN ('teknisi', 'admin')
  AND NOT EXISTS (SELECT 1 FROM public.technicians t WHERE t.user_id = u.id);

-- ----------------------------------------------------------------------------
-- 4. Perluasan Master Sparepart + Kategori Sparepart + UOM + Vendor + Alat
-- ----------------------------------------------------------------------------
ALTER TABLE public.master_spareparts
  ADD COLUMN IF NOT EXISTS id_item text,
  ADD COLUMN IF NOT EXISTS kode_sku_accurate text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS jenis text NOT NULL DEFAULT 'Sparepart',
  ADD COLUMN IF NOT EXISTS merk_spek text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS area_mesin text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS stok_maksimal numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lacak_stok boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'Aktif',
  ADD COLUMN IF NOT EXISTS verifikasi text NOT NULL DEFAULT 'Belum',
  ADD COLUMN IF NOT EXISTS tgl_verifikasi date,
  ADD COLUMN IF NOT EXISTS sumber text NOT NULL DEFAULT 'Manual',
  ADD COLUMN IF NOT EXISTS catatan text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS stok_reservasi numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS harga_po_terakhir numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS harga_valid numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tgl_update_stok timestamptz,
  ADD COLUMN IF NOT EXISTS foto_path text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.master_spareparts'::regclass
      AND conname = 'master_spareparts_jenis_check'
  ) THEN
    ALTER TABLE public.master_spareparts
      ADD CONSTRAINT master_spareparts_jenis_check
      CHECK (jenis IN ('Sparepart', 'Consumable', 'Tool', 'Jasa', 'Project'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.master_spareparts'::regclass
      AND conname = 'master_spareparts_status_check'
  ) THEN
    ALTER TABLE public.master_spareparts
      ADD CONSTRAINT master_spareparts_status_check
      CHECK (status IN ('Aktif', 'Nonaktif'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.master_spareparts'::regclass
      AND conname = 'master_spareparts_verifikasi_check'
  ) THEN
    ALTER TABLE public.master_spareparts
      ADD CONSTRAINT master_spareparts_verifikasi_check
      CHECK (verifikasi IN ('Belum', 'Terverifikasi'));
  END IF;
END $$;

WITH numbered AS (
  SELECT id, row_number() OVER (ORDER BY created_at, part_code) AS rn
  FROM public.master_spareparts
  WHERE id_item IS NULL OR trim(id_item) = ''
)
UPDATE public.master_spareparts ms
SET id_item = 'ITM-' || lpad(numbered.rn::text, 6, '0')
FROM numbered
WHERE ms.id = numbered.id;

CREATE UNIQUE INDEX IF NOT EXISTS uq_master_spareparts_id_item
  ON public.master_spareparts (id_item)
  WHERE id_item IS NOT NULL AND id_item <> '';

CREATE TABLE IF NOT EXISTS public.sparepart_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kategori text NOT NULL UNIQUE,
  kode_prefix text NOT NULL DEFAULT '',
  lacak_stok boolean NOT NULL DEFAULT true,
  urut integer NOT NULL DEFAULT 10,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.sparepart_categories (kategori, kode_prefix, lacak_stok, urut)
VALUES
  ('Sparepart Mesin', 'FM', true, 1),
  ('Consumable', 'CS', true, 2),
  ('Electrical & Panel', 'EL', true, 3),
  ('Bearing & Seal', 'BR', true, 4),
  ('Pneumatic & Hydraulic', 'PN', true, 5),
  ('Tools & Perlengkapan', 'TL', true, 6),
  ('Jasa / Fabrikasi', 'JS', false, 7),
  ('Project / Sumur', 'PJ', false, 8)
ON CONFLICT (kategori) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.uom_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kode_satuan text NOT NULL UNIQUE,
  nama_satuan text NOT NULL,
  deskripsi text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.uom_units (kode_satuan, nama_satuan, deskripsi)
VALUES
  ('pcs', 'Pieces', 'Satuan unit per buah'),
  ('unit', 'Unit', 'Satuan perangkat utuh'),
  ('set', 'Set', 'Paket rangkaian komponen'),
  ('box', 'Box / Kotak', 'Kemasan kotak'),
  ('pack', 'Pack', 'Kemasan pak'),
  ('roll', 'Roll / Gulung', 'Kabel, selang, seal tape'),
  ('meter', 'Meter', 'Panjang dalam meter'),
  ('kg', 'Kilogram', 'Berat dalam kilogram'),
  ('liter', 'Liter', 'Cairan / pelumas'),
  ('btl', 'Botol', 'Kemasan botol'),
  ('kaleng', 'Kaleng', 'Cat, semprotan, cairan'),
  ('lembar', 'Lembar', 'Plat, gasket sheet, filter'),
  ('batang', 'Batang', 'Pipa, besi, profil'),
  ('lot', 'Lot', 'Pekerjaan jasa / borongan')
ON CONFLICT (kode_satuan) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_code text NOT NULL UNIQUE,
  nama_vendor text NOT NULL,
  kontak text NOT NULL DEFAULT '',
  telepon text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  alamat text NOT NULL DEFAULT '',
  catatan text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Aktif' CHECK (status IN ('Aktif', 'Nonaktif')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tools_master (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kode_alat text NOT NULL UNIQUE,
  nama_alat text NOT NULL,
  kategori text NOT NULL DEFAULT 'Alat Umum',
  lokasi_simpan text NOT NULL DEFAULT 'Workshop MTC',
  jumlah_total integer NOT NULL DEFAULT 1 CHECK (jumlah_total >= 0),
  jumlah_tersedia integer NOT NULL DEFAULT 1 CHECK (jumlah_tersedia >= 0),
  kondisi text NOT NULL DEFAULT 'Baik' CHECK (kondisi IN ('Baik', 'Perlu Perbaikan', 'Rusak')),
  catatan text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 5. Laporan Masalah QR (`public.machine_issue_reports`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.machine_issue_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_code text NOT NULL UNIQUE,
  reported_at timestamptz NOT NULL DEFAULT now(),
  asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL,
  id_mesin text NOT NULL DEFAULT '',
  nama_mesin text NOT NULL DEFAULT '',
  lokasi text NOT NULL DEFAULT '',
  nama_pelapor text NOT NULL,
  departemen text NOT NULL DEFAULT 'Produksi' CHECK (departemen IN ('Produksi', 'Warehouse', 'QC', 'Maintenance', 'Lainnya')),
  deskripsi text NOT NULL,
  is_machine_stopped boolean NOT NULL DEFAULT false,
  status_mesin text NOT NULL DEFAULT 'Beroperasi dengan Kendala' CHECK (status_mesin IN ('Berhenti', 'Beroperasi dengan Kendala', 'Rusak')),
  status text NOT NULL DEFAULT 'Baru' CHECK (status IN ('Baru', 'Tim dikerahkan & Jadi WO', 'Ditutup')),
  work_order_id uuid REFERENCES public.work_orders(id) ON DELETE SET NULL,
  no_wo text NOT NULL DEFAULT '',
  ttd_pelapor_path text NOT NULL DEFAULT '',
  ttd_pelapor_data text NOT NULL DEFAULT '',
  ditindak_oleh text NOT NULL DEFAULT '',
  ditindak_pada timestamptz,
  catatan text NOT NULL DEFAULT '',
  source_channel text NOT NULL DEFAULT 'QR_SCAN',
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_machine_issue_reports_status ON public.machine_issue_reports (status, reported_at DESC);
CREATE INDEX IF NOT EXISTS idx_machine_issue_reports_asset ON public.machine_issue_reports (asset_id, reported_at DESC);

-- ----------------------------------------------------------------------------
-- 6. Fungsi RPC Fase 2 (SECURITY DEFINER)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_save_asset_with_spec(
  p_asset jsonb,
  p_spec jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_asset_id uuid;
  v_asset_code text;
  v_asset_name text;
  v_facility text;
  v_gedung text;
  v_divisi text;
  v_lokasi text;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menyimpan data Master Mesin.';
  END IF;

  SELECT id INTO v_user_id
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  v_asset_id := NULLIF(trim(COALESCE(p_asset ->> 'id', '')), '')::uuid;
  v_asset_code := upper(trim(COALESCE(p_asset ->> 'asset_code', '')));
  v_asset_name := trim(COALESCE(p_asset ->> 'asset_name', ''));
  v_divisi := COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'divisi', '')), ''), 'Mesin Produksi');
  v_gedung := COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'gedung_area', '')), ''), 'LBI 1');
  v_facility := CASE WHEN v_gedung LIKE 'LBI 2%' THEN 'LBI 2' ELSE 'LBI 1' END;
  v_lokasi := COALESCE(
    NULLIF(trim(COALESCE(p_asset ->> 'lokasi', '')), ''),
    CASE
      WHEN v_facility = 'LBI 2' AND v_divisi IN ('Facility', 'Utility') THEN 'Fac & Utl LBI 2'
      WHEN v_facility = 'LBI 2' THEN 'Mesin LBI 2'
      WHEN v_divisi IN ('Facility', 'Utility') THEN 'Fac & Utl LBI 1'
      ELSE 'Mesin LBI 1'
    END
  );

  IF v_asset_code = '' OR v_asset_name = '' THEN
    RAISE EXCEPTION 'Kode mesin dan nama mesin wajib diisi.';
  END IF;

  IF v_asset_id IS NULL THEN
    INSERT INTO public.master_assets (
      asset_code,
      asset_name,
      facility,
      area_zone,
      category,
      status,
      legacy_machine_id,
      divisi,
      gedung_area,
      lokasi,
      area_proses,
      no_urut_pm,
      id_equipment,
      tgl_nonaktif_pm,
      catatan_pm,
      ikut_pm,
      tgl_disposan,
      ket_disposan,
      updated_at
    ) VALUES (
      v_asset_code,
      v_asset_name,
      v_facility,
      COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'area_zone', '')), ''), v_gedung),
      COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'category', '')), ''), v_divisi),
      COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'status', '')), ''), 'Active'),
      NULLIF(trim(COALESCE(p_asset ->> 'legacy_machine_id', '')), ''),
      v_divisi,
      v_gedung,
      v_lokasi,
      trim(COALESCE(p_asset ->> 'area_proses', '')),
      NULLIF(trim(COALESCE(p_asset ->> 'no_urut_pm', '')), '')::integer,
      trim(COALESCE(p_asset ->> 'id_equipment', '')),
      NULLIF(trim(COALESCE(p_asset ->> 'tgl_nonaktif_pm', '')), '')::date,
      trim(COALESCE(p_asset ->> 'catatan_pm', '')),
      COALESCE((p_asset ->> 'ikut_pm')::boolean, true),
      NULLIF(trim(COALESCE(p_asset ->> 'tgl_disposan', '')), '')::date,
      trim(COALESCE(p_asset ->> 'ket_disposan', '')),
      now()
    )
    RETURNING id INTO v_asset_id;
  ELSE
    UPDATE public.master_assets
    SET
      asset_code = v_asset_code,
      asset_name = v_asset_name,
      facility = v_facility,
      area_zone = COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'area_zone', '')), ''), v_gedung),
      category = COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'category', '')), ''), v_divisi),
      status = COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'status', '')), ''), status),
      divisi = v_divisi,
      gedung_area = v_gedung,
      lokasi = v_lokasi,
      area_proses = trim(COALESCE(p_asset ->> 'area_proses', '')),
      no_urut_pm = NULLIF(trim(COALESCE(p_asset ->> 'no_urut_pm', '')), '')::integer,
      id_equipment = trim(COALESCE(p_asset ->> 'id_equipment', '')),
      tgl_nonaktif_pm = NULLIF(trim(COALESCE(p_asset ->> 'tgl_nonaktif_pm', '')), '')::date,
      catatan_pm = trim(COALESCE(p_asset ->> 'catatan_pm', '')),
      ikut_pm = COALESCE((p_asset ->> 'ikut_pm')::boolean, true),
      tgl_disposan = NULLIF(trim(COALESCE(p_asset ->> 'tgl_disposan', '')), '')::date,
      ket_disposan = trim(COALESCE(p_asset ->> 'ket_disposan', '')),
      updated_at = now()
    WHERE id = v_asset_id;
  END IF;

  INSERT INTO public.asset_specs (
    asset_id,
    id_mesin,
    kritikalitas,
    merk,
    model,
    no_seri,
    tahun,
    kapasitas,
    daya,
    tegangan,
    vendor,
    tgl_instalasi,
    manual_url,
    spek_lain,
    catatan,
    komponen_utama,
    foto_path,
    foto_url,
    updated_by,
    updated_at
  ) VALUES (
    v_asset_id,
    v_asset_code,
    COALESCE(NULLIF(trim(COALESCE(p_spec ->> 'kritikalitas', '')), ''), 'Medium'),
    trim(COALESCE(p_spec ->> 'merk', '')),
    trim(COALESCE(p_spec ->> 'model', '')),
    trim(COALESCE(p_spec ->> 'no_seri', '')),
    trim(COALESCE(p_spec ->> 'tahun', '')),
    trim(COALESCE(p_spec ->> 'kapasitas', '')),
    trim(COALESCE(p_spec ->> 'daya', '')),
    trim(COALESCE(p_spec ->> 'tegangan', '')),
    trim(COALESCE(p_spec ->> 'vendor', '')),
    NULLIF(trim(COALESCE(p_spec ->> 'tgl_instalasi', '')), '')::date,
    trim(COALESCE(p_spec ->> 'manual_url', '')),
    trim(COALESCE(p_spec ->> 'spek_lain', '')),
    trim(COALESCE(p_spec ->> 'catatan', '')),
    trim(COALESCE(p_spec ->> 'komponen_utama', '')),
    trim(COALESCE(p_spec ->> 'foto_path', '')),
    trim(COALESCE(p_spec ->> 'foto_url', '')),
    v_user_id,
    now()
  )
  ON CONFLICT (asset_id) DO UPDATE SET
    id_mesin = EXCLUDED.id_mesin,
    kritikalitas = EXCLUDED.kritikalitas,
    merk = EXCLUDED.merk,
    model = EXCLUDED.model,
    no_seri = EXCLUDED.no_seri,
    tahun = EXCLUDED.tahun,
    kapasitas = EXCLUDED.kapasitas,
    daya = EXCLUDED.daya,
    tegangan = EXCLUDED.tegangan,
    vendor = EXCLUDED.vendor,
    tgl_instalasi = EXCLUDED.tgl_instalasi,
    manual_url = EXCLUDED.manual_url,
    spek_lain = EXCLUDED.spek_lain,
    catatan = EXCLUDED.catatan,
    komponen_utama = EXCLUDED.komponen_utama,
    foto_path = CASE WHEN EXCLUDED.foto_path <> '' THEN EXCLUDED.foto_path ELSE public.asset_specs.foto_path END,
    foto_url = CASE WHEN EXCLUDED.foto_url <> '' THEN EXCLUDED.foto_url ELSE public.asset_specs.foto_url END,
    updated_by = v_user_id,
    updated_at = now();

  RETURN v_asset_id;
END;
$$;

-- Lookup mesin aman untuk halaman Scan QR Lapor Masalah (mendukung anon & authenticated)
CREATE OR REPLACE FUNCTION public.rpc_get_asset_for_qr_report(
  p_asset_code text
)
RETURNS TABLE (
  id uuid,
  asset_code text,
  asset_name text,
  lokasi text,
  gedung_area text,
  divisi text,
  status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    a.id,
    a.asset_code,
    a.asset_name,
    a.lokasi,
    a.gedung_area,
    a.divisi,
    a.status
  FROM public.master_assets a
  WHERE upper(trim(a.asset_code)) = upper(trim(COALESCE(p_asset_code, '')))
    AND COALESCE(a.status, 'Active') <> 'Disposed'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.rpc_list_active_assets_for_qr()
RETURNS TABLE (
  id uuid,
  asset_code text,
  asset_name text,
  lokasi text,
  gedung_area text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    a.id,
    a.asset_code,
    a.asset_name,
    a.lokasi,
    a.gedung_area
  FROM public.master_assets a
  WHERE COALESCE(a.status, 'Active') <> 'Disposed'
  ORDER BY a.lokasi, a.asset_code
  LIMIT 500;
$$;

-- Submit Laporan Masalah QR (mendukung anon pelapor lantai pabrik & user terautentikasi)
CREATE OR REPLACE FUNCTION public.rpc_submit_qr_issue_report(
  p_asset_id uuid DEFAULT NULL,
  p_asset_code text DEFAULT '',
  p_nama_pelapor text DEFAULT '',
  p_departemen text DEFAULT 'Produksi',
  p_status_mesin text DEFAULT 'Beroperasi dengan Kendala',
  p_deskripsi text DEFAULT '',
  p_ttd_storage_path text DEFAULT '',
  p_ttd_data_url text DEFAULT '',
  p_honeypot text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_asset record;
  v_user_id uuid;
  v_clean_reporter text := trim(COALESCE(p_nama_pelapor, ''));
  v_clean_desc text := trim(COALESCE(p_deskripsi, ''));
  v_ttd_path text := trim(COALESCE(p_ttd_storage_path, ''));
  v_ttd_data text := trim(COALESCE(p_ttd_data_url, ''));
  v_recent_count integer := 0;
  v_next_seq integer;
  v_report_code text;
  v_report_id uuid;
  v_notif_type text;
BEGIN
  -- 1. Anti-spam Honeypot
  IF length(trim(COALESCE(p_honeypot, ''))) > 0 THEN
    RAISE EXCEPTION 'Permintaan ditolak oleh filter keamanan.';
  END IF;

  -- 2. Validasi input wajib
  IF length(v_clean_reporter) < 2 THEN
    RAISE EXCEPTION 'Nama pelapor wajib diisi (minimal 2 karakter).';
  END IF;

  IF length(v_clean_desc) < 5 THEN
    RAISE EXCEPTION 'Deskripsi kendala wajib diisi (minimal 5 karakter).';
  END IF;

  IF p_departemen NOT IN ('Produksi', 'Warehouse', 'QC', 'Maintenance', 'Lainnya') THEN
    RAISE EXCEPTION 'Departemen tidak valid: %', p_departemen;
  END IF;

  IF p_status_mesin NOT IN ('Berhenti', 'Beroperasi dengan Kendala', 'Rusak') THEN
    RAISE EXCEPTION 'Status mesin tidak valid: %', p_status_mesin;
  END IF;

  IF v_ttd_path = '' AND v_ttd_data = '' THEN
    RAISE EXCEPTION 'Tanda tangan digital pelapor wajib digoreskan.';
  END IF;

  IF v_ttd_data <> '' THEN
    IF v_ttd_data !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' OR length(v_ttd_data) > 350000 THEN
      RAISE EXCEPTION 'Format atau ukuran tanda tangan digital tidak valid.';
    END IF;
  END IF;

  -- 3. Verifikasi mesin aktif
  SELECT id, asset_code, asset_name, lokasi, status
  INTO v_asset
  FROM public.master_assets
  WHERE (p_asset_id IS NOT NULL AND id = p_asset_id)
     OR (p_asset_id IS NULL AND upper(trim(asset_code)) = upper(trim(COALESCE(p_asset_code, ''))))
  LIMIT 1;

  IF v_asset.id IS NULL THEN
    RAISE EXCEPTION 'Mesin tidak ditemukan dalam Master Aset.';
  END IF;

  IF COALESCE(v_asset.status, 'Active') = 'Disposed' THEN
    RAISE EXCEPTION 'Mesin % berstatus Disposed dan tidak dapat dilaporkan.', v_asset.asset_code;
  END IF;

  -- 4. Rate limit anti-flooding per mesin & pelapor (maks 5 laporan / 10 menit per pelapor, maks 15 laporan / 10 menit per mesin)
  SELECT count(*)
  INTO v_recent_count
  FROM public.machine_issue_reports
  WHERE asset_id = v_asset.id
    AND lower(nama_pelapor) = lower(v_clean_reporter)
    AND reported_at >= now() - interval '10 minutes';

  IF v_recent_count >= 5 THEN
    RAISE EXCEPTION 'Terlalu banyak laporan untuk mesin ini dalam waktu singkat. Tunggu beberapa menit.';
  END IF;

  SELECT count(*)
  INTO v_recent_count
  FROM public.machine_issue_reports
  WHERE asset_id = v_asset.id
    AND reported_at >= now() - interval '10 minutes';

  IF v_recent_count >= 15 THEN
    RAISE EXCEPTION 'Batas pengamanan anti-spam mesin tercapai sementara. Tunggu beberapa menit.';
  END IF;

  IF auth.uid() IS NOT NULL THEN
    SELECT id INTO v_user_id
    FROM public.users
    WHERE auth_user_id = auth.uid() AND is_active = true
    LIMIT 1;
  END IF;

  -- 5. Generate kode laporan LP-0001 secara atomik
  PERFORM pg_advisory_xact_lock(hashtext('lp_code_gen'));

  SELECT COALESCE(MAX((regexp_match(report_code, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_next_seq
  FROM public.machine_issue_reports
  WHERE report_code ~ '^LP-\d+$';

  v_report_code := 'LP-' || lpad(v_next_seq::text, 4, '0');

  INSERT INTO public.machine_issue_reports (
    report_code,
    reported_at,
    asset_id,
    id_mesin,
    nama_mesin,
    lokasi,
    nama_pelapor,
    departemen,
    deskripsi,
    is_machine_stopped,
    status_mesin,
    status,
    ttd_pelapor_path,
    ttd_pelapor_data,
    source_channel,
    created_by
  ) VALUES (
    v_report_code,
    now(),
    v_asset.id,
    v_asset.asset_code,
    v_asset.asset_name,
    v_asset.lokasi,
    v_clean_reporter,
    p_departemen,
    v_clean_desc,
    (p_status_mesin = 'Berhenti'),
    p_status_mesin,
    'Baru',
    v_ttd_path,
    CASE WHEN v_ttd_path <> '' THEN '' ELSE v_ttd_data END,
    'QR_SCAN',
    v_user_id
  )
  RETURNING id INTO v_report_id;

  IF v_ttd_path <> '' AND v_user_id IS NOT NULL THEN
    INSERT INTO public.digital_signatures (
      modul,
      ref_code,
      ref_uuid,
      jenis,
      signer_name,
      signer_user_id,
      storage_path
    ) VALUES (
      'LAPORAN',
      v_report_code,
      v_report_id,
      'Pelapor',
      v_clean_reporter,
      v_user_id,
      v_ttd_path
    );
  END IF;

  -- 6. Pancarkan Notifikasi Real-Time ke seluruh tim MTC
  v_notif_type := CASE
    WHEN p_status_mesin IN ('Berhenti', 'Rusak') THEN 'kritis'
    ELSE 'waspada'
  END;

  INSERT INTO public.notifications (
    target_audience,
    judul,
    pesan,
    tautan_modul,
    ref_id,
    tipe,
    created_by
  ) VALUES (
    '["super_admin","admin","teknisi"]'::jsonb,
    format('Laporan QR Baru %s • %s (%s)', v_report_code, v_asset.asset_code, p_status_mesin),
    format(
      '%s (%s) melaporkan mesin %s - %s [%s]: %s',
      v_clean_reporter,
      p_departemen,
      v_asset.asset_code,
      v_asset.asset_name,
      v_asset.lokasi,
      left(v_clean_desc, 160)
    ),
    'master_asset',
    v_report_code,
    v_notif_type,
    v_user_id
  );

  RETURN jsonb_build_object(
    'id', v_report_id,
    'report_code', v_report_code,
    'asset_code', v_asset.asset_code,
    'asset_name', v_asset.asset_name,
    'status_mesin', p_status_mesin
  );
END;
$$;

-- Log Cetak Label QR
CREATE OR REPLACE FUNCTION public.rpc_log_qr_print(
  p_label_type text,
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_batch_code text;
  v_elem jsonb;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk mencatat cetak QR.';
  END IF;

  IF p_label_type NOT IN ('MESIN_50MM', 'SPAREPART_35MM', 'PM_A4') THEN
    RAISE EXCEPTION 'Tipe label QR tidak valid: %', p_label_type;
  END IF;

  SELECT id, full_name INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  v_batch_code := 'QR-' || to_char(now() AT TIME ZONE 'Asia/Jakarta', 'YYYYMMDDHH24MISS');

  FOR v_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb))
  LOOP
    INSERT INTO public.asset_qr_print_logs (
      label_type,
      asset_id,
      sparepart_id,
      item_code,
      item_name,
      lokasi,
      printed_by,
      printed_by_name,
      batch_code,
      jumlah_label
    ) VALUES (
      p_label_type,
      NULLIF(trim(COALESCE(v_elem ->> 'asset_id', '')), '')::uuid,
      NULLIF(trim(COALESCE(v_elem ->> 'sparepart_id', '')), '')::uuid,
      trim(COALESCE(v_elem ->> 'item_code', '')),
      trim(COALESCE(v_elem ->> 'item_name', '')),
      trim(COALESCE(v_elem ->> 'lokasi', '')),
      v_user.id,
      COALESCE(v_user.full_name, 'System'),
      v_batch_code,
      GREATEST(1, COALESCE((v_elem ->> 'jumlah_label')::integer, 1))
    );
  END LOOP;

  RETURN v_batch_code;
END;
$$;

-- Simpan Setting Gudangku (boleh Admin & Super Admin)
CREATE OR REPLACE FUNCTION public.rpc_save_gudangku_settings(
  p_entries jsonb DEFAULT '[]'::jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_elem jsonb;
  v_key text;
  v_count integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengubah Setting Gudangku.';
  END IF;

  SELECT id INTO v_user_id
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_entries, '[]'::jsonb))
  LOOP
    v_key := trim(COALESCE(v_elem ->> 'key', ''));
    IF v_key = '' OR v_key NOT LIKE 'GDK_%' THEN
      RAISE EXCEPTION 'Key setting Gudangku harus diawali GDK_: %', v_key;
    END IF;

    INSERT INTO public.app_settings (key, namespace, value, keterangan, updated_by, updated_at)
    VALUES (
      v_key,
      'gudangku',
      COALESCE(v_elem -> 'value', '""'::jsonb),
      trim(COALESCE(v_elem ->> 'keterangan', '')),
      v_user_id,
      now()
    )
    ON CONFLICT (key) DO UPDATE SET
      namespace = 'gudangku',
      value = EXCLUDED.value,
      keterangan = CASE WHEN EXCLUDED.keterangan <> '' THEN EXCLUDED.keterangan ELSE public.app_settings.keterangan END,
      updated_by = v_user_id,
      updated_at = now();

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_asset_with_spec(jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_get_asset_for_qr_report(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_list_active_assets_for_qr() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_submit_qr_issue_report(uuid, text, text, text, text, text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_log_qr_print(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_save_gudangku_settings(jsonb) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Kebijakan RLS Ketat & Trigger Audit Fase 2
-- ----------------------------------------------------------------------------
ALTER TABLE public.asset_specs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_qr_print_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.technicians ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sparepart_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.uom_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tools_master ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.machine_issue_reports ENABLE ROW LEVEL SECURITY;

-- Master tables: SELECT authenticated active, WRITE admin & super_admin
DO $$
DECLARE
  tbl text;
  admin_tables text[] := ARRAY[
    'asset_specs',
    'asset_categories',
    'technicians',
    'sparepart_categories',
    'uom_units',
    'vendors',
    'tools_master'
  ];
BEGIN
  FOREACH tbl IN ARRAY admin_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_select_auth', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_write_admin', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_authenticated_active())',
      tbl || '_select_auth', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_admin_or_super()) WITH CHECK (public.is_admin_or_super())',
      tbl || '_write_admin', tbl
    );
  END LOOP;
END $$;

-- asset_qr_print_logs
DROP POLICY IF EXISTS "asset_qr_print_logs_select_auth" ON public.asset_qr_print_logs;
DROP POLICY IF EXISTS "asset_qr_print_logs_insert_ops" ON public.asset_qr_print_logs;
DROP POLICY IF EXISTS "asset_qr_print_logs_delete_admin" ON public.asset_qr_print_logs;
CREATE POLICY "asset_qr_print_logs_select_auth"
  ON public.asset_qr_print_logs FOR SELECT TO authenticated
  USING (public.is_authenticated_active());
CREATE POLICY "asset_qr_print_logs_insert_ops"
  ON public.asset_qr_print_logs FOR INSERT TO authenticated
  WITH CHECK (public.is_operational_role());
CREATE POLICY "asset_qr_print_logs_delete_admin"
  ON public.asset_qr_print_logs FOR DELETE TO authenticated
  USING (public.is_admin_or_super());

-- machine_issue_reports (insert utama via rpc_submit_qr_issue_report; update/delete admin/super_admin)
DROP POLICY IF EXISTS "machine_issue_reports_select_auth" ON public.machine_issue_reports;
DROP POLICY IF EXISTS "machine_issue_reports_insert_ops" ON public.machine_issue_reports;
DROP POLICY IF EXISTS "machine_issue_reports_update_admin" ON public.machine_issue_reports;
DROP POLICY IF EXISTS "machine_issue_reports_delete_admin" ON public.machine_issue_reports;
CREATE POLICY "machine_issue_reports_select_auth"
  ON public.machine_issue_reports FOR SELECT TO authenticated
  USING (public.is_authenticated_active());
CREATE POLICY "machine_issue_reports_insert_ops"
  ON public.machine_issue_reports FOR INSERT TO authenticated
  WITH CHECK (public.is_operational_role());
CREATE POLICY "machine_issue_reports_update_admin"
  ON public.machine_issue_reports FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());
CREATE POLICY "machine_issue_reports_delete_admin"
  ON public.machine_issue_reports FOR DELETE TO authenticated
  USING (public.is_admin_or_super());

-- Audit Triggers Fase 2
DO $$
DECLARE
  tbl text;
  audited_tables text[] := ARRAY[
    'master_assets',
    'asset_specs',
    'master_spareparts',
    'vendors',
    'technicians',
    'tools_master',
    'machine_issue_reports'
  ];
BEGIN
  FOREACH tbl IN ARRAY audited_tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_audit_' || tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes()',
      'trg_audit_' || tbl, tbl
    );
  END LOOP;
END $$;

COMMIT;
