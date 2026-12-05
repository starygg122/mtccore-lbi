-- ============================================================================
-- MTCCore LBI — FASE 3: Maintenance Menu (Activity Logbook, Work Order v4,
-- Preventive PM, Peminjaman Alat & Papan Info)
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Perluasan Tabel public.work_orders (WO v4: 8 Status, Timer, Multi-PIC, Foto, TTD)
--    dan public.sparepart_transactions
-- ----------------------------------------------------------------------------
ALTER TABLE public.work_orders
  ADD COLUMN IF NOT EXISTS lokasi_wo text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS objek_non_mesin text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS departemen text NOT NULL DEFAULT 'Produksi',
  ADD COLUMN IF NOT EXISTS sumber text,
  ADD COLUMN IF NOT EXISTS target_selesai date,
  ADD COLUMN IF NOT EXISTS penyebab text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS detail_penyebab text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS menit_kerja integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS t_segmen timestamptz,
  ADD COLUMN IF NOT EXISTS menit_tunggu integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS t_tunggu timestamptz,
  ADD COLUMN IF NOT EXISTS mulai_isi_at timestamptz,
  ADD COLUMN IF NOT EXISTS batas_isi_menit integer NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS multi_pic jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS rca text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS laporan_id uuid REFERENCES public.machine_issue_reports(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS foto_before_path text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS foto_before_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS foto_after_path text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS foto_after_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS qc_status text NOT NULL DEFAULT 'Pending',
  ADD COLUMN IF NOT EXISTS qc_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS user_status text NOT NULL DEFAULT 'Pending',
  ADD COLUMN IF NOT EXISTS user_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejected_reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS verified_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.work_orders'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
      AND conname NOT IN ('work_orders_qc_status_check', 'work_orders_user_status_check')
  LOOP
    EXECUTE format('ALTER TABLE public.work_orders DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE public.work_orders
    ADD CONSTRAINT work_orders_status_check
    CHECK (status IN (
      'Approval',
      'Open',
      'In Progress',
      'Waiting Part',
      'Kurang TTD',
      'Done',
      'Verified',
      'Cancelled'
    ));

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.work_orders'::regclass
      AND conname = 'work_orders_qc_status_check'
  ) THEN
    ALTER TABLE public.work_orders
      ADD CONSTRAINT work_orders_qc_status_check
      CHECK (qc_status IN ('Pending', 'Signed', 'N/A'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.work_orders'::regclass
      AND conname = 'work_orders_user_status_check'
  ) THEN
    ALTER TABLE public.work_orders
      ADD CONSTRAINT work_orders_user_status_check
      CHECK (user_status IN ('Pending', 'Signed', 'N/A'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_work_orders_status_created ON public.work_orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_work_orders_asset_created ON public.work_orders (asset_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_work_orders_tech_status ON public.work_orders (assigned_technician_id, status);

ALTER TABLE public.sparepart_transactions
  ADD COLUMN IF NOT EXISTS id_mutasi text,
  ADD COLUMN IF NOT EXISTS doc_no text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS ref_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS area_mesin text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS oleh_penerima text NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_sparepart_tx_part_created ON public.sparepart_transactions (sparepart_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Tabel Child Multi-Sparepart WO (`public.work_order_parts`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.work_order_parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id uuid NOT NULL REFERENCES public.work_orders(id) ON DELETE CASCADE,
  sparepart_id uuid NOT NULL REFERENCES public.master_spareparts(id) ON DELETE RESTRICT,
  part_code text NOT NULL,
  part_name text NOT NULL DEFAULT '',
  unit text NOT NULL DEFAULT 'pcs',
  qty numeric(12,2) NOT NULL CHECK (qty > 0),
  unit_price numeric(14,2) NOT NULL DEFAULT 0,
  tx_id uuid REFERENCES public.sparepart_transactions(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_work_order_parts_wo ON public.work_order_parts (work_order_id);

-- ----------------------------------------------------------------------------
-- 3. Activity Logbook Shift & Serah Terima Shift (`activity_logs`, `shift_handovers`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  no_log integer NOT NULL UNIQUE,
  tahun integer NOT NULL DEFAULT EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Jakarta'))::integer,
  tanggal date NOT NULL,
  shift integer NOT NULL CHECK (shift BETWEEN 1 AND 3),
  pic jsonb NOT NULL DEFAULT '[]'::jsonb,
  pic_names text NOT NULL DEFAULT '',
  waktu_mulai time,
  waktu_akhir time,
  durasi_menit integer NOT NULL DEFAULT 0 CHECK (durasi_menit >= 0),
  jenis_pekerjaan text NOT NULL DEFAULT 'Corrective',
  gedung text NOT NULL DEFAULT 'LBI 1',
  bagian text NOT NULL DEFAULT 'Mesin Produksi',
  lokasi text NOT NULL DEFAULT '',
  asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL,
  id_mesin text NOT NULL DEFAULT '',
  nama_mesin text NOT NULL DEFAULT '',
  kategori_ampoe text NOT NULL DEFAULT 'M' CHECK (kategori_ampoe IN ('A', 'M', 'P', 'O', 'E')),
  part_problems text NOT NULL DEFAULT '',
  problems text NOT NULL DEFAULT '',
  why_root_cause text NOT NULL DEFAULT '',
  do_action text NOT NULL DEFAULT '',
  cara_penanganan text NOT NULL DEFAULT '',
  penyebab text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Selesai' CHECK (status IN ('Open', 'In Progress', 'Selesai', 'Pending')),
  part_used jsonb NOT NULL DEFAULT '[]'::jsonb,
  work_order_id uuid REFERENCES public.work_orders(id) ON DELETE SET NULL,
  no_wo text NOT NULL DEFAULT '',
  foto_path text NOT NULL DEFAULT '',
  foto_url text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_tanggal_shift ON public.activity_logs (tanggal DESC, shift);
CREATE INDEX IF NOT EXISTS idx_activity_logs_asset ON public.activity_logs (asset_id, tanggal DESC);

CREATE TABLE IF NOT EXISTS public.shift_handovers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handover_code text NOT NULL UNIQUE,
  tanggal date NOT NULL,
  shift integer NOT NULL CHECK (shift BETWEEN 1 AND 3),
  nama_shift text NOT NULL DEFAULT '',
  dari_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  dari_nama text NOT NULL,
  dari_username text NOT NULL DEFAULT '',
  catatan text NOT NULL DEFAULT '',
  hal_penting text NOT NULL DEFAULT '',
  ringkasan_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  diterima_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  diterima_oleh text NOT NULL DEFAULT '',
  diterima_username text NOT NULL DEFAULT '',
  diterima_pada timestamptz,
  catatan_terima text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Menunggu Serah Terima' CHECK (status IN ('Menunggu Serah Terima', 'Diterima')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_shift_handovers_tanggal ON public.shift_handovers (tanggal DESC, shift);

-- ----------------------------------------------------------------------------
-- 4. Preventive Maintenance (PM) Tables
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pm_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_code text NOT NULL UNIQUE,
  asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL,
  lokasi text NOT NULL DEFAULT 'Mesin LBI 1',
  mesin text NOT NULL,
  frekuensi text NOT NULL DEFAULT 'Bulanan' CHECK (frekuensi IN ('Harian', 'Mingguan', 'Bulanan', 'Triwulan', 'Tahunan')),
  hari_pelaksanaan text NOT NULL DEFAULT '',
  mulai_plan date,
  akhir_plan date,
  catatan text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pm_plans_frekuensi ON public.pm_plans (frekuensi, is_active);
CREATE INDEX IF NOT EXISTS idx_pm_plans_asset ON public.pm_plans (asset_id);

CREATE TABLE IF NOT EXISTS public.pm_histories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  history_code text NOT NULL UNIQUE,
  plan_id uuid REFERENCES public.pm_plans(id) ON DELETE SET NULL,
  asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL,
  lokasi text NOT NULL DEFAULT '',
  mesin text NOT NULL,
  tanggal date NOT NULL,
  shift integer NOT NULL DEFAULT 1 CHECK (shift BETWEEN 1 AND 3),
  teknisi_1 text NOT NULL DEFAULT '',
  teknisi_2 text NOT NULL DEFAULT '',
  teknisi_3 text NOT NULL DEFAULT '',
  frekuensi text NOT NULL DEFAULT 'Bulanan',
  masuk_periode text NOT NULL DEFAULT '',
  catatan text NOT NULL DEFAULT '',
  hasil text NOT NULL DEFAULT 'Normal' CHECK (hasil IN ('Normal', 'Ada Temuan NG', 'Perlu Tindak Lanjut')),
  detail_cek jsonb NOT NULL DEFAULT '[]'::jsonb,
  foto_path text NOT NULL DEFAULT '',
  foto_url text NOT NULL DEFAULT '',
  work_order_id uuid REFERENCES public.work_orders(id) ON DELETE SET NULL,
  no_wo text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pm_histories_tanggal ON public.pm_histories (tanggal DESC);
CREATE INDEX IF NOT EXISTS idx_pm_histories_mesin ON public.pm_histories (mesin, tanggal DESC);

CREATE TABLE IF NOT EXISTS public.pm_checklist_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kode text NOT NULL UNIQUE,
  mesin_kunci text NOT NULL,
  asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL,
  urutan integer NOT NULL DEFAULT 1,
  pertanyaan text NOT NULL,
  tipe text NOT NULL DEFAULT 'ok_ng' CHECK (tipe IN ('ok_ng', 'angka', 'teks')),
  satuan text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pm_checklist_mesin ON public.pm_checklist_templates (mesin_kunci, urutan);

CREATE TABLE IF NOT EXISTS public.pm_checklist_statuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mesin_kunci text NOT NULL UNIQUE,
  lokasi text NOT NULL DEFAULT '',
  mesin text NOT NULL DEFAULT '',
  siap_qr boolean NOT NULL DEFAULT false,
  siap_form boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  catatan text NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS public.pm_checklist_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  logged_at timestamptz NOT NULL DEFAULT now(),
  username text NOT NULL DEFAULT '',
  role text NOT NULL DEFAULT '',
  mesin_kunci text NOT NULL,
  lokasi text NOT NULL DEFAULT '',
  mesin text NOT NULL DEFAULT '',
  aksi text NOT NULL,
  detail text NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS public.pm_schedule_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  revision_code text NOT NULL UNIQUE,
  plan_id uuid REFERENCES public.pm_plans(id) ON DELETE SET NULL,
  lokasi text NOT NULL DEFAULT '',
  mesin text NOT NULL,
  frekuensi text NOT NULL DEFAULT 'Bulanan',
  tgl_dalam_jendela date NOT NULL,
  tgl_revisi date NOT NULL,
  status_manual text NOT NULL DEFAULT 'Menunggu Persetujuan' CHECK (status_manual IN ('Menunggu Persetujuan', 'Disetujui', 'Ditolak')),
  alasan text NOT NULL DEFAULT '',
  disetujui_oleh text NOT NULL DEFAULT '',
  tgl_persetujuan timestamptz,
  diajukan_oleh text NOT NULL DEFAULT '',
  diajukan_pada timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pm_revisions_status ON public.pm_schedule_revisions (status_manual, diajukan_pada DESC);

CREATE TABLE IF NOT EXISTS public.pm_aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  jenis text NOT NULL DEFAULT 'Mesin',
  nama_lama text NOT NULL,
  nama_baru text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pm_qr_monitors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kode text NOT NULL UNIQUE,
  nama text NOT NULL,
  periode text NOT NULL,
  tahun integer NOT NULL,
  bulan integer NOT NULL CHECK (bulan BETWEEN 1 AND 12),
  lokasi text NOT NULL DEFAULT 'Semua Lokasi',
  mode text NOT NULL DEFAULT 'view',
  boleh_ganti_mode boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 5. Inventaris Alat (`public.tool_loans`) & Papan Info (`public.announcements`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tool_loans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_code text NOT NULL UNIQUE,
  tool_id uuid NOT NULL REFERENCES public.tools_master(id) ON DELETE RESTRICT,
  kode_alat text NOT NULL,
  nama_alat text NOT NULL,
  qty integer NOT NULL DEFAULT 1 CHECK (qty > 0),
  peminjam_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  peminjam_nama text NOT NULL,
  keperluan text NOT NULL DEFAULT '',
  work_order_id uuid REFERENCES public.work_orders(id) ON DELETE SET NULL,
  no_wo text NOT NULL DEFAULT '',
  pinjam_pada timestamptz NOT NULL DEFAULT now(),
  rencana_kembali timestamptz,
  kembali_pada timestamptz,
  kondisi_kembali text NOT NULL DEFAULT '' CHECK (kondisi_kembali IN ('', 'Baik', 'Perlu Perbaikan', 'Rusak')),
  catatan text NOT NULL DEFAULT '',
  dicatat_oleh text NOT NULL DEFAULT '',
  diterima_oleh text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Dipinjam' CHECK (status IN ('Dipinjam', 'Dikembalikan', 'Terlambat')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tool_loans_status ON public.tool_loans (status, pinjam_pada DESC);
CREATE INDEX IF NOT EXISTS idx_tool_loans_tool ON public.tool_loans (tool_id, status);

CREATE TABLE IF NOT EXISTS public.announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  announcement_code text NOT NULL UNIQUE,
  judul text NOT NULL,
  isi text NOT NULL,
  level text NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'waspada', 'kritis')),
  target_audience jsonb NOT NULL DEFAULT '["super_admin","admin","teknisi","operator"]'::jsonb,
  is_pinned boolean NOT NULL DEFAULT false,
  berlaku_sampai date,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_by_name text NOT NULL DEFAULT '',
  read_by jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_announcements_active ON public.announcements (is_pinned DESC, created_at DESC);

-- ----------------------------------------------------------------------------
-- 6. Helper Internal: Potong Stok Atomik (`fn_deduct_sparepart_stock`)
--    Membaca setting `GDK_IZINKAN_MINUS` secara dinamis & memakai `FOR UPDATE` lock
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_deduct_sparepart_stock(
  p_sparepart_id uuid,
  p_qty numeric,
  p_work_order_id uuid DEFAULT NULL,
  p_doc_no text DEFAULT '',
  p_ref_id text DEFAULT '',
  p_area_mesin text DEFAULT '',
  p_oleh text DEFAULT '',
  p_notes text DEFAULT '',
  p_user_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_part record;
  v_allow_minus boolean := false;
  v_allow_raw text;
  v_avail numeric;
  v_tx_id uuid;
  v_next_seq integer;
  v_mutasi_code text;
BEGIN
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Qty pemakaian sparepart harus lebih dari 0.';
  END IF;

  SELECT value #>> '{}' INTO v_allow_raw
  FROM public.app_settings
  WHERE key = 'GDK_IZINKAN_MINUS'
  LIMIT 1;

  v_allow_minus := lower(COALESCE(v_allow_raw, 'tidak')) IN ('ya', 'true', '1');

  SELECT id, part_code, part_name, current_stock, COALESCE(stok_reservasi, 0) AS stok_reservasi, COALESCE(lacak_stok, true) AS lacak_stok
  INTO v_part
  FROM public.master_spareparts
  WHERE id = p_sparepart_id
  FOR UPDATE;

  IF v_part.id IS NULL THEN
    RAISE EXCEPTION 'Sparepart tidak ditemukan.';
  END IF;

  IF v_part.lacak_stok THEN
    v_avail := COALESCE(v_part.current_stock, 0) - COALESCE(v_part.stok_reservasi, 0);
    IF NOT v_allow_minus AND v_avail < p_qty THEN
      RAISE EXCEPTION 'Stok % (%) tidak mencukupi. Tersedia: %, diminta: %.',
        v_part.part_name, v_part.part_code, v_avail, p_qty;
    END IF;

    UPDATE public.master_spareparts
    SET current_stock = COALESCE(current_stock, 0) - p_qty,
        tgl_update_stok = now(),
        updated_at = now()
    WHERE id = v_part.id;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('mov_code_gen'));
  SELECT COALESCE(MAX((regexp_match(id_mutasi, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_next_seq
  FROM public.sparepart_transactions
  WHERE id_mutasi ~ '^MOV-\d+$';
  v_mutasi_code := 'MOV-' || lpad(v_next_seq::text, 6, '0');

  INSERT INTO public.sparepart_transactions (
    id_mutasi,
    sparepart_id,
    work_order_id,
    tx_type,
    qty,
    doc_no,
    ref_id,
    area_mesin,
    oleh_penerima,
    notes,
    created_by
  ) VALUES (
    v_mutasi_code,
    v_part.id,
    p_work_order_id,
    'OUT',
    p_qty,
    COALESCE(p_doc_no, ''),
    COALESCE(p_ref_id, ''),
    COALESCE(p_area_mesin, ''),
    COALESCE(p_oleh, ''),
    COALESCE(p_notes, ''),
    p_user_id
  )
  RETURNING id INTO v_tx_id;

  RETURN v_tx_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. Fungsi RPC Atomik Fase 3 (`SECURITY DEFINER`, `FOR UPDATE` Lock)
-- ----------------------------------------------------------------------------

-- 7A. Buat Work Order Baru (Status awal: Approval atau langsung Open jika dibuat Admin/Super Admin dgn teknisi)
CREATE OR REPLACE FUNCTION public.rpc_create_work_order(
  p_asset_id uuid DEFAULT NULL,
  p_objek_non_mesin text DEFAULT '',
  p_departemen text DEFAULT 'Produksi',
  p_lokasi_wo text DEFAULT '',
  p_priority text DEFAULT 'Medium',
  p_problem_description text DEFAULT '',
  p_target_selesai date DEFAULT NULL,
  p_sumber text DEFAULT 'Manual',
  p_foto_before_path text DEFAULT '',
  p_foto_before_url text DEFAULT '',
  p_ttd_pemohon_path text DEFAULT '',
  p_assigned_technician_id uuid DEFAULT NULL,
  p_multi_pic jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_asset record;
  v_next_seq integer;
  v_wo_num text;
  v_wo_id uuid;
  v_status text := 'Approval';
  v_lokasi text := trim(COALESCE(p_lokasi_wo, ''));
  v_tech record;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: role Anda tidak memiliki izin membuat Work Order.';
  END IF;

  IF length(trim(COALESCE(p_problem_description, ''))) < 3 THEN
    RAISE EXCEPTION 'Deskripsi kerusakan / keluhan wajib diisi minimal 3 karakter.';
  END IF;

  IF p_priority NOT IN ('Low', 'Medium', 'High', 'Critical') THEN
    RAISE EXCEPTION 'Prioritas WO tidak valid: %', p_priority;
  END IF;

  SELECT id, full_name, role INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  IF p_asset_id IS NOT NULL THEN
    SELECT id, asset_code, asset_name, lokasi INTO v_asset
    FROM public.master_assets
    WHERE id = p_asset_id;
    IF v_asset.id IS NULL THEN
      RAISE EXCEPTION 'Aset mesin tidak ditemukan.';
    END IF;
    IF v_lokasi = '' THEN
      v_lokasi := v_asset.lokasi;
    END IF;
  END IF;

  IF p_assigned_technician_id IS NOT NULL THEN
    SELECT id, role INTO v_tech
    FROM public.users
    WHERE id = p_assigned_technician_id AND is_active = true;
    IF v_tech.id IS NULL OR v_tech.role IN ('super_admin', 'viewer') THEN
      RAISE EXCEPTION 'Teknisi penugasan tidak valid (Super Admin/Viewer dikecualikan).';
    END IF;
    IF public.is_admin_or_super() THEN
      v_status := 'Open';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('wo_number_gen_main'));
  SELECT COALESCE(MAX((regexp_match(wo_number, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_next_seq
  FROM public.work_orders
  WHERE wo_number ~ '^WO-\d+$';
  v_wo_num := 'WO-' || lpad(v_next_seq::text, 4, '0');

  INSERT INTO public.work_orders (
    wo_number,
    asset_id,
    objek_non_mesin,
    departemen,
    lokasi_wo,
    sumber,
    priority,
    status,
    problem_description,
    action_taken,
    target_selesai,
    assigned_technician_id,
    multi_pic,
    foto_before_path,
    foto_before_url,
    requested_by,
    approved_by,
    approved_at
  ) VALUES (
    v_wo_num,
    p_asset_id,
    trim(COALESCE(p_objek_non_mesin, '')),
    COALESCE(NULLIF(trim(p_departemen), ''), 'Produksi'),
    v_lokasi,
    COALESCE(NULLIF(trim(p_sumber), ''), 'Manual'),
    p_priority,
    v_status,
    trim(p_problem_description),
    '',
    p_target_selesai,
    CASE WHEN v_status = 'Open' THEN p_assigned_technician_id ELSE NULL END,
    CASE WHEN v_status = 'Open' THEN COALESCE(p_multi_pic, '[]'::jsonb) ELSE '[]'::jsonb END,
    trim(COALESCE(p_foto_before_path, '')),
    trim(COALESCE(p_foto_before_url, '')),
    v_user.id,
    CASE WHEN v_status = 'Open' THEN v_user.id ELSE NULL END,
    CASE WHEN v_status = 'Open' THEN now() ELSE NULL END
  )
  RETURNING id INTO v_wo_id;

  IF trim(COALESCE(p_ttd_pemohon_path, '')) <> '' THEN
    INSERT INTO public.digital_signatures (
      modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
    ) VALUES (
      'WO', v_wo_num, v_wo_id, 'Pemohon', v_user.full_name, v_user.id, trim(p_ttd_pemohon_path)
    );
  END IF;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin","teknisi"]'::jsonb,
    format('WO Baru %s (%s)', v_wo_num, p_priority),
    format('%s • %s: %s',
      COALESCE(v_asset.asset_name, NULLIF(trim(p_objek_non_mesin), ''), 'Non-Mesin'),
      v_lokasi,
      left(trim(p_problem_description), 140)
    ),
    'wo_list',
    v_wo_num,
    CASE WHEN p_priority IN ('High', 'Critical') THEN 'kritis' ELSE 'info' END,
    v_user.id
  );

  RETURN jsonb_build_object('id', v_wo_id, 'wo_number', v_wo_num, 'status', v_status);
END;
$$;

-- 7B. Konversi Laporan Masalah QR -> Auto-WO + Activity Log Awal
CREATE OR REPLACE FUNCTION public.rpc_assign_issue_to_wo(
  p_report_id uuid,
  p_assigned_technician_id uuid,
  p_multi_pic jsonb DEFAULT '[]'::jsonb,
  p_priority text DEFAULT 'High',
  p_ttd_admin_path text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin record;
  v_report record;
  v_tech record;
  v_next_seq integer;
  v_wo_num text;
  v_wo_id uuid;
  v_next_log integer;
  v_wib_now timestamp;
  v_shift integer;
  v_pic_names text := '';
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengerahkan tim dari Laporan QR.';
  END IF;

  SELECT id, full_name INTO v_admin
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  SELECT * INTO v_report
  FROM public.machine_issue_reports
  WHERE id = p_report_id
  FOR UPDATE;

  IF v_report.id IS NULL THEN
    RAISE EXCEPTION 'Laporan masalah QR tidak ditemukan.';
  END IF;

  IF v_report.work_order_id IS NOT NULL THEN
    RAISE EXCEPTION 'Laporan % sudah terhubung ke WO %.', v_report.report_code, v_report.no_wo;
  END IF;

  SELECT id, full_name, role INTO v_tech
  FROM public.users
  WHERE id = p_assigned_technician_id AND is_active = true;

  IF v_tech.id IS NULL OR v_tech.role IN ('super_admin', 'viewer') THEN
    RAISE EXCEPTION 'Pilih teknisi pelaksana yang aktif (bukan Super Admin).';
  END IF;

  SELECT string_agg(elem ->> 'nama', ', ')
  INTO v_pic_names
  FROM jsonb_array_elements(COALESCE(p_multi_pic, '[]'::jsonb)) elem;
  IF COALESCE(v_pic_names, '') = '' THEN
    v_pic_names := v_tech.full_name;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('wo_number_gen_main'));
  SELECT COALESCE(MAX((regexp_match(wo_number, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_next_seq
  FROM public.work_orders
  WHERE wo_number ~ '^WO-\d+$';
  v_wo_num := 'WO-' || lpad(v_next_seq::text, 4, '0');

  INSERT INTO public.work_orders (
    wo_number,
    asset_id,
    departemen,
    lokasi_wo,
    sumber,
    laporan_id,
    priority,
    status,
    problem_description,
    action_taken,
    assigned_technician_id,
    multi_pic,
    approved_by,
    approved_at
  ) VALUES (
    v_wo_num,
    v_report.asset_id,
    v_report.departemen,
    v_report.lokasi,
    'QR:' || v_report.report_code,
    v_report.id,
    COALESCE(NULLIF(p_priority, ''), CASE WHEN v_report.status_mesin IN ('Berhenti', 'Rusak') THEN 'Critical' ELSE 'High' END),
    'Open',
    format('[%s • %s] %s', v_report.report_code, v_report.status_mesin, v_report.deskripsi),
    '',
    v_tech.id,
    CASE WHEN jsonb_array_length(COALESCE(p_multi_pic, '[]'::jsonb)) > 0
      THEN p_multi_pic
      ELSE jsonb_build_array(jsonb_build_object('id', v_tech.id, 'nama', v_tech.full_name))
    END,
    v_admin.id,
    now()
  )
  RETURNING id INTO v_wo_id;

  -- Teruskan TTD Pelapor ke slot Pemohon pada WO
  IF COALESCE(v_report.ttd_pelapor_path, '') <> '' OR COALESCE(v_report.ttd_pelapor_data, '') <> '' THEN
    INSERT INTO public.digital_signatures (
      modul, ref_code, ref_uuid, jenis, signer_name, storage_path
    ) VALUES (
      'WO', v_wo_num, v_wo_id, 'Pemohon', v_report.nama_pelapor,
      COALESCE(NULLIF(v_report.ttd_pelapor_path, ''), v_report.ttd_pelapor_data)
    );
  END IF;

  IF trim(COALESCE(p_ttd_admin_path, '')) <> '' THEN
    INSERT INTO public.digital_signatures (
      modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
    ) VALUES (
      'WO', v_wo_num, v_wo_id, 'Admin', v_admin.full_name, v_admin.id, trim(p_ttd_admin_path)
    );
  END IF;

  UPDATE public.machine_issue_reports
  SET status = 'Tim dikerahkan & Jadi WO',
      work_order_id = v_wo_id,
      no_wo = v_wo_num,
      ditindak_oleh = v_admin.full_name,
      ditindak_pada = now(),
      updated_at = now()
  WHERE id = v_report.id;

  -- Buat entri Activity Logbook awal otomatis
  v_wib_now := now() AT TIME ZONE 'Asia/Jakarta';
  v_shift := CASE
    WHEN EXTRACT(HOUR FROM v_wib_now) >= 7 AND EXTRACT(HOUR FROM v_wib_now) < 15 THEN 1
    WHEN EXTRACT(HOUR FROM v_wib_now) >= 15 AND EXTRACT(HOUR FROM v_wib_now) < 23 THEN 2
    ELSE 3
  END;

  PERFORM pg_advisory_xact_lock(hashtext('activity_no_log_gen'));
  SELECT COALESCE(MAX(no_log), 0) + 1 INTO v_next_log FROM public.activity_logs;

  INSERT INTO public.activity_logs (
    no_log,
    tahun,
    tanggal,
    shift,
    pic,
    pic_names,
    waktu_mulai,
    jenis_pekerjaan,
    gedung,
    lokasi,
    asset_id,
    id_mesin,
    nama_mesin,
    kategori_ampoe,
    problems,
    do_action,
    status,
    work_order_id,
    no_wo,
    created_by,
    created_by_name
  ) VALUES (
    v_next_log,
    EXTRACT(YEAR FROM v_wib_now)::integer,
    v_wib_now::date,
    v_shift,
    CASE WHEN jsonb_array_length(COALESCE(p_multi_pic, '[]'::jsonb)) > 0
      THEN p_multi_pic
      ELSE jsonb_build_array(jsonb_build_object('id', v_tech.id, 'nama', v_tech.full_name))
    END,
    v_pic_names,
    v_wib_now::time,
    'Corrective (QR)',
    CASE WHEN v_report.lokasi ILIKE '%LBI 2%' THEN 'LBI 2' ELSE 'LBI 1' END,
    v_report.lokasi,
    v_report.asset_id,
    v_report.id_mesin,
    v_report.nama_mesin,
    'M',
    v_report.deskripsi,
    format('Pengerahan tim dari %s -> %s', v_report.report_code, v_wo_num),
    'Open',
    v_wo_id,
    v_wo_num,
    v_admin.id,
    v_admin.full_name
  );

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["admin","teknisi"]'::jsonb,
    format('Penugasan %s (%s)', v_wo_num, v_report.id_mesin),
    format('Laporan %s dikonversi ke %s. PIC: %s.', v_report.report_code, v_wo_num, v_pic_names),
    'wo_list',
    v_wo_num,
    'waspada',
    v_admin.id
  );

  RETURN jsonb_build_object('work_order_id', v_wo_id, 'wo_number', v_wo_num, 'no_log', v_next_log);
END;
$$;

-- 7C. Approval / Penolakan WO + Assign Teknisi + TTD Admin
CREATE OR REPLACE FUNCTION public.rpc_approve_or_reject_wo(
  p_wo_id uuid,
  p_action text, -- 'approve' | 'reject'
  p_assigned_technician_id uuid DEFAULT NULL,
  p_multi_pic jsonb DEFAULT '[]'::jsonb,
  p_ttd_admin_path text DEFAULT '',
  p_rejected_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin record;
  v_wo record;
  v_tech record;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menyetujui/menolak WO.';
  END IF;

  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Aksi approval tidak valid: %', p_action;
  END IF;

  SELECT id, full_name INTO v_admin
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  SELECT * INTO v_wo
  FROM public.work_orders
  WHERE id = p_wo_id
  FOR UPDATE;

  IF v_wo.id IS NULL THEN
    RAISE EXCEPTION 'Work Order tidak ditemukan.';
  END IF;

  IF v_wo.status <> 'Approval' AND NOT (p_action = 'approve' AND v_wo.status = 'Open') THEN
    RAISE EXCEPTION 'WO % berstatus "%", tidak bisa diproses approval.', v_wo.wo_number, v_wo.status;
  END IF;

  IF p_action = 'reject' THEN
    IF length(trim(COALESCE(p_rejected_reason, ''))) < 3 THEN
      RAISE EXCEPTION 'Alasan penolakan WO wajib diisi minimal 3 karakter.';
    END IF;
    UPDATE public.work_orders
    SET status = 'Cancelled',
        rejected_reason = trim(p_rejected_reason),
        approved_by = v_admin.id,
        approved_at = now(),
        updated_at = now()
    WHERE id = v_wo.id;

    RETURN jsonb_build_object('wo_number', v_wo.wo_number, 'status', 'Cancelled');
  END IF;

  IF p_assigned_technician_id IS NULL THEN
    RAISE EXCEPTION 'Pilih minimal 1 teknisi pelaksana saat menyetujui WO.';
  END IF;

  SELECT id, full_name, role INTO v_tech
  FROM public.users
  WHERE id = p_assigned_technician_id AND is_active = true;

  IF v_tech.id IS NULL OR v_tech.role IN ('super_admin', 'viewer') THEN
    RAISE EXCEPTION 'Teknisi pelaksana tidak valid (Super Admin dikecualikan).';
  END IF;

  IF trim(COALESCE(p_ttd_admin_path, '')) = '' THEN
    RAISE EXCEPTION 'Tanda tangan Admin wajib dibubuhkan saat menyetujui WO.';
  END IF;

  UPDATE public.work_orders
  SET status = 'Open',
      assigned_technician_id = v_tech.id,
      multi_pic = CASE WHEN jsonb_array_length(COALESCE(p_multi_pic, '[]'::jsonb)) > 0
        THEN p_multi_pic
        ELSE jsonb_build_array(jsonb_build_object('id', v_tech.id, 'nama', v_tech.full_name))
      END,
      approved_by = v_admin.id,
      approved_at = now(),
      updated_at = now()
  WHERE id = v_wo.id;

  INSERT INTO public.digital_signatures (
    modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
  ) VALUES (
    'WO', v_wo.wo_number, v_wo.id, 'Admin', v_admin.full_name, v_admin.id, trim(p_ttd_admin_path)
  );

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["teknisi","admin"]'::jsonb,
    format('WO Disetujui • %s', v_wo.wo_number),
    format('WO %s ditugaskan ke %s.', v_wo.wo_number, v_tech.full_name),
    'wo_list',
    v_wo.wo_number,
    'info',
    v_admin.id
  );

  RETURN jsonb_build_object('wo_number', v_wo.wo_number, 'status', 'Open');
END;
$$;

-- 7D. Toggle Timer Kerja (`In Progress` t_segmen vs `Waiting Part` t_tunggu)
CREATE OR REPLACE FUNCTION public.rpc_toggle_wo_timer(
  p_wo_id uuid,
  p_target_status text -- 'In Progress' | 'Waiting Part'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_wo record;
  v_now timestamptz := now();
  v_add_kerja integer := 0;
  v_add_tunggu integer := 0;
  v_new_kerja integer;
  v_new_tunggu integer;
  v_new_segmen timestamptz;
  v_new_tunggu_ts timestamptz;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk mengubah timer WO.';
  END IF;

  IF p_target_status NOT IN ('In Progress', 'Waiting Part') THEN
    RAISE EXCEPTION 'Status timer tidak valid: %', p_target_status;
  END IF;

  SELECT * INTO v_wo
  FROM public.work_orders
  WHERE id = p_wo_id
  FOR UPDATE;

  IF v_wo.id IS NULL THEN
    RAISE EXCEPTION 'Work Order tidak ditemukan.';
  END IF;

  IF v_wo.status NOT IN ('Open', 'In Progress', 'Waiting Part') THEN
    RAISE EXCEPTION 'Timer tidak dapat diubah pada status "%".', v_wo.status;
  END IF;

  IF v_wo.status = 'In Progress' AND v_wo.t_segmen IS NOT NULL THEN
    v_add_kerja := GREATEST(0, round(EXTRACT(EPOCH FROM (v_now - v_wo.t_segmen)) / 60.0)::integer);
  END IF;

  IF v_wo.status = 'Waiting Part' AND v_wo.t_tunggu IS NOT NULL THEN
    v_add_tunggu := GREATEST(0, round(EXTRACT(EPOCH FROM (v_now - v_wo.t_tunggu)) / 60.0)::integer);
  END IF;

  v_new_kerja := LEAST(100000, COALESCE(v_wo.menit_kerja, 0) + v_add_kerja);
  v_new_tunggu := LEAST(100000, COALESCE(v_wo.menit_tunggu, 0) + v_add_tunggu);

  IF p_target_status = 'In Progress' THEN
    v_new_segmen := v_now;
    v_new_tunggu_ts := NULL;
  ELSE
    v_new_segmen := NULL;
    v_new_tunggu_ts := v_now;
  END IF;

  UPDATE public.work_orders
  SET status = p_target_status,
      menit_kerja = v_new_kerja,
      menit_tunggu = v_new_tunggu,
      t_segmen = v_new_segmen,
      t_tunggu = v_new_tunggu_ts,
      mulai_isi_at = COALESCE(mulai_isi_at, v_now),
      downtime_minutes = v_new_kerja,
      updated_at = v_now
  WHERE id = v_wo.id;

  RETURN jsonb_build_object(
    'wo_number', v_wo.wo_number,
    'status', p_target_status,
    'menit_kerja', v_new_kerja,
    'menit_tunggu', v_new_tunggu
  );
END;
$$;

-- 7E. Penyelesaian WO (`selesaikanWO`): Tutup timer, foto Before/After, multi-sparepart potong stok atomik, multi-TTD
CREATE OR REPLACE FUNCTION public.rpc_complete_wo(
  p_wo_id uuid,
  p_action_taken text,
  p_penyebab text DEFAULT '',
  p_detail_penyebab text DEFAULT '',
  p_rca text DEFAULT '',
  p_downtime_override integer DEFAULT NULL,
  p_foto_before_path text DEFAULT '',
  p_foto_before_url text DEFAULT '',
  p_foto_after_path text DEFAULT '',
  p_foto_after_url text DEFAULT '',
  p_parts jsonb DEFAULT '[]'::jsonb, -- [{ sparepart_id, qty }]
  p_signatures jsonb DEFAULT '[]'::jsonb, -- [{ jenis: 'Teknisi1'|'Teknisi2'|'Teknisi3'|'QC'|'User', signer_name, storage_path }]
  p_qc_status text DEFAULT 'Pending',
  p_qc_name text DEFAULT '',
  p_user_status text DEFAULT 'Pending',
  p_user_name text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor record;
  v_wo record;
  v_now timestamptz := now();
  v_add_kerja integer := 0;
  v_add_tunggu integer := 0;
  v_final_kerja integer;
  v_final_tunggu integer;
  v_part_elem jsonb;
  v_sp record;
  v_qty numeric;
  v_tx_id uuid;
  v_sig_elem jsonb;
  v_has_tek1 boolean := false;
  v_qc_done boolean := false;
  v_user_done boolean := false;
  v_next_status text;
  v_first_part_id uuid := NULL;
  v_first_part_qty numeric := 0;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk menyelesaikan WO.';
  END IF;

  IF length(trim(COALESCE(p_action_taken, ''))) < 3 THEN
    RAISE EXCEPTION 'Tindakan perbaikan wajib diisi minimal 3 karakter.';
  END IF;

  SELECT id, full_name INTO v_actor
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  SELECT * INTO v_wo
  FROM public.work_orders
  WHERE id = p_wo_id
  FOR UPDATE;

  IF v_wo.id IS NULL THEN
    RAISE EXCEPTION 'Work Order tidak ditemukan.';
  END IF;

  IF v_wo.status NOT IN ('Open', 'In Progress', 'Waiting Part', 'Kurang TTD') THEN
    RAISE EXCEPTION 'WO % berstatus "%", tidak bisa diselesaikan.', v_wo.wo_number, v_wo.status;
  END IF;

  IF v_wo.status = 'In Progress' AND v_wo.t_segmen IS NOT NULL THEN
    v_add_kerja := GREATEST(0, round(EXTRACT(EPOCH FROM (v_now - v_wo.t_segmen)) / 60.0)::integer);
  END IF;
  IF v_wo.status = 'Waiting Part' AND v_wo.t_tunggu IS NOT NULL THEN
    v_add_tunggu := GREATEST(0, round(EXTRACT(EPOCH FROM (v_now - v_wo.t_tunggu)) / 60.0)::integer);
  END IF;

  v_final_kerja := COALESCE(v_wo.menit_kerja, 0) + v_add_kerja;
  IF p_downtime_override IS NOT NULL AND p_downtime_override >= 0 AND p_downtime_override <= 100000 THEN
    v_final_kerja := p_downtime_override;
  END IF;
  v_final_tunggu := LEAST(100000, COALESCE(v_wo.menit_tunggu, 0) + v_add_tunggu);

  -- Potong stok multi-sparepart secara atomik
  FOR v_part_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_parts, '[]'::jsonb))
  LOOP
    v_qty := COALESCE((v_part_elem ->> 'qty')::numeric, 0);
    IF v_qty <= 0 THEN CONTINUE; END IF;

    SELECT id, part_code, part_name, unit, unit_price INTO v_sp
    FROM public.master_spareparts
    WHERE id = (v_part_elem ->> 'sparepart_id')::uuid;

    IF v_sp.id IS NULL THEN
      RAISE EXCEPTION 'Sparepart tidak ditemukan.';
    END IF;

    v_tx_id := public.fn_deduct_sparepart_stock(
      v_sp.id,
      v_qty,
      v_wo.id,
      v_wo.wo_number,
      'WO',
      v_wo.lokasi_wo,
      v_actor.full_name,
      format('Pemakaian WO %s', v_wo.wo_number),
      v_actor.id
    );

    INSERT INTO public.work_order_parts (
      work_order_id, sparepart_id, part_code, part_name, unit, qty, unit_price, tx_id, created_by
    ) VALUES (
      v_wo.id, v_sp.id, v_sp.part_code, v_sp.part_name, v_sp.unit, v_qty, COALESCE(v_sp.unit_price, 0), v_tx_id, v_actor.id
    );

    IF v_first_part_id IS NULL THEN
      v_first_part_id := v_sp.id;
      v_first_part_qty := v_qty;
    END IF;
  END LOOP;

  -- Simpan TTD baru jika dikirim
  FOR v_sig_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_signatures, '[]'::jsonb))
  LOOP
    IF trim(COALESCE(v_sig_elem ->> 'storage_path', '')) = '' THEN CONTINUE; END IF;
    INSERT INTO public.digital_signatures (
      modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
    ) VALUES (
      'WO',
      v_wo.wo_number,
      v_wo.id,
      v_sig_elem ->> 'jenis',
      COALESCE(NULLIF(trim(v_sig_elem ->> 'signer_name'), ''), v_actor.full_name),
      v_actor.id,
      trim(v_sig_elem ->> 'storage_path')
    );
  END LOOP;

  SELECT EXISTS (
    SELECT 1 FROM public.digital_signatures
    WHERE modul = 'WO' AND ref_uuid = v_wo.id AND jenis = 'Teknisi1'
  ) INTO v_has_tek1;

  IF NOT v_has_tek1 THEN
    RAISE EXCEPTION 'Tanda tangan Teknisi 1 wajib dibubuhkan untuk menyelesaikan WO.';
  END IF;

  v_qc_done := (p_qc_status = 'N/A') OR EXISTS (
    SELECT 1 FROM public.digital_signatures
    WHERE modul = 'WO' AND ref_uuid = v_wo.id AND jenis = 'QC'
  );
  v_user_done := (p_user_status = 'N/A') OR EXISTS (
    SELECT 1 FROM public.digital_signatures
    WHERE modul = 'WO' AND ref_uuid = v_wo.id AND jenis = 'User'
  );

  v_next_status := CASE WHEN v_qc_done AND v_user_done THEN 'Done' ELSE 'Kurang TTD' END;

  UPDATE public.work_orders
  SET status = v_next_status,
      action_taken = trim(p_action_taken),
      penyebab = trim(COALESCE(p_penyebab, '')),
      detail_penyebab = trim(COALESCE(p_detail_penyebab, '')),
      rca = trim(COALESCE(p_rca, '')),
      menit_kerja = LEAST(100000, v_final_kerja),
      menit_tunggu = v_final_tunggu,
      downtime_minutes = LEAST(100000, v_final_kerja),
      t_segmen = NULL,
      t_tunggu = NULL,
      foto_before_path = CASE WHEN trim(COALESCE(p_foto_before_path, '')) <> '' THEN trim(p_foto_before_path) ELSE foto_before_path END,
      foto_before_url = CASE WHEN trim(COALESCE(p_foto_before_url, '')) <> '' THEN trim(p_foto_before_url) ELSE foto_before_url END,
      foto_after_path = CASE WHEN trim(COALESCE(p_foto_after_path, '')) <> '' THEN trim(p_foto_after_path) ELSE foto_after_path END,
      foto_after_url = CASE WHEN trim(COALESCE(p_foto_after_url, '')) <> '' THEN trim(p_foto_after_url) ELSE foto_after_url END,
      qc_status = CASE WHEN p_qc_status = 'N/A' THEN 'N/A' WHEN v_qc_done THEN 'Signed' ELSE 'Pending' END,
      qc_name = COALESCE(NULLIF(trim(p_qc_name), ''), qc_name),
      user_status = CASE WHEN p_user_status = 'N/A' THEN 'N/A' WHEN v_user_done THEN 'Signed' ELSE 'Pending' END,
      user_name = COALESCE(NULLIF(trim(p_user_name), ''), user_name),
      sparepart_id = COALESCE(sparepart_id, v_first_part_id),
      sparepart_qty = CASE WHEN sparepart_qty > 0 THEN sparepart_qty ELSE v_first_part_qty END,
      completed_at = COALESCE(completed_at, v_now),
      updated_at = v_now
  WHERE id = v_wo.id;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin"]'::jsonb,
    format('WO %s • %s', v_wo.wo_number, v_next_status),
    format('Diselesaikan oleh %s (kerja %s mnt).', v_actor.full_name, v_final_kerja),
    'wo_list',
    v_wo.wo_number,
    CASE WHEN v_next_status = 'Done' THEN 'sukses' ELSE 'waspada' END,
    v_actor.id
  );

  RETURN jsonb_build_object(
    'wo_number', v_wo.wo_number,
    'status', v_next_status,
    'menit_kerja', v_final_kerja,
    'menit_tunggu', v_final_tunggu
  );
END;
$$;

-- 7F. Closing WO (`Done` -> `Verified` dengan TTD SPV; tolak jika penutup adalah teknisi pelaksana kecuali super_admin)
CREATE OR REPLACE FUNCTION public.rpc_closing_wo(
  p_wo_id uuid,
  p_ttd_spv_path text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_spv record;
  v_wo record;
  v_is_executor boolean := false;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Koordinator / Admin MTC / Super Admin yang dapat melakukan Closing WO.';
  END IF;

  IF trim(COALESCE(p_ttd_spv_path, '')) = '' THEN
    RAISE EXCEPTION 'Tanda tangan verifikasi SPV wajib dibubuhkan.';
  END IF;

  SELECT id, full_name, role INTO v_spv
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  SELECT * INTO v_wo
  FROM public.work_orders
  WHERE id = p_wo_id
  FOR UPDATE;

  IF v_wo.id IS NULL THEN
    RAISE EXCEPTION 'Work Order tidak ditemukan.';
  END IF;

  IF v_wo.status <> 'Done' THEN
    RAISE EXCEPTION 'Closing hanya dapat dilakukan untuk WO berstatus "Done" (saat ini: "%").', v_wo.status;
  END IF;

  v_is_executor := (v_wo.assigned_technician_id = v_spv.id) OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(v_wo.multi_pic, '[]'::jsonb)) elem
    WHERE (elem ->> 'id') = v_spv.id::text
  );

  IF v_is_executor AND v_spv.role <> 'super_admin' THEN
    RAISE EXCEPTION 'Pemisahan tugas: teknisi pelaksana tidak boleh memverifikasi/closing WO yang dikerjakannya sendiri.';
  END IF;

  INSERT INTO public.digital_signatures (
    modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
  ) VALUES (
    'WO', v_wo.wo_number, v_wo.id, 'SPV', v_spv.full_name, v_spv.id, trim(p_ttd_spv_path)
  );

  UPDATE public.work_orders
  SET status = 'Verified',
      verified_by = v_spv.id,
      verified_at = now(),
      updated_at = now()
  WHERE id = v_wo.id;

  IF v_wo.laporan_id IS NOT NULL THEN
    UPDATE public.machine_issue_reports
    SET status = 'Ditutup',
        updated_at = now()
    WHERE id = v_wo.laporan_id;
  END IF;

  RETURN jsonb_build_object('wo_number', v_wo.wo_number, 'status', 'Verified');
END;
$$;

-- 7G. Activity Logbook Shift + Potong Stok Atomik
CREATE OR REPLACE FUNCTION public.rpc_create_activity_with_parts(
  p_tanggal date,
  p_shift integer,
  p_pic jsonb DEFAULT '[]'::jsonb,
  p_waktu_mulai time DEFAULT NULL,
  p_waktu_akhir time DEFAULT NULL,
  p_durasi_menit integer DEFAULT 0,
  p_jenis_pekerjaan text DEFAULT 'Corrective',
  p_gedung text DEFAULT 'LBI 1',
  p_bagian text DEFAULT 'Mesin Produksi',
  p_lokasi text DEFAULT '',
  p_asset_id uuid DEFAULT NULL,
  p_kategori_ampoe text DEFAULT 'M',
  p_part_problems text DEFAULT '',
  p_problems text DEFAULT '',
  p_why_root_cause text DEFAULT '',
  p_do_action text DEFAULT '',
  p_cara_penanganan text DEFAULT '',
  p_penyebab text DEFAULT '',
  p_status text DEFAULT 'Selesai',
  p_parts jsonb DEFAULT '[]'::jsonb, -- [{ sparepart_id, qty }]
  p_work_order_id uuid DEFAULT NULL,
  p_no_wo text DEFAULT '',
  p_foto_path text DEFAULT '',
  p_foto_url text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_asset record;
  v_next_log integer;
  v_act_id uuid;
  v_pic_names text := '';
  v_part_elem jsonb;
  v_sp record;
  v_qty numeric;
  v_tx_id uuid;
  v_used_json jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk mencatat Activity Logbook.';
  END IF;

  IF p_shift < 1 OR p_shift > 3 THEN
    RAISE EXCEPTION 'Shift harus 1, 2, atau 3.';
  END IF;

  IF p_kategori_ampoe NOT IN ('A', 'M', 'P', 'O', 'E') THEN
    RAISE EXCEPTION 'Kategori AMPOE tidak valid: %', p_kategori_ampoe;
  END IF;

  IF length(trim(COALESCE(p_problems, ''))) < 2 OR length(trim(COALESCE(p_do_action, ''))) < 2 THEN
    RAISE EXCEPTION 'Uraian Problems dan Tindakan (Do) wajib diisi.';
  END IF;

  SELECT id, full_name INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  IF p_asset_id IS NOT NULL THEN
    SELECT id, asset_code, asset_name, lokasi INTO v_asset
    FROM public.master_assets
    WHERE id = p_asset_id;
  END IF;

  SELECT COALESCE(string_agg(elem ->> 'nama', ', '), v_user.full_name)
  INTO v_pic_names
  FROM jsonb_array_elements(COALESCE(p_pic, '[]'::jsonb)) elem;

  PERFORM pg_advisory_xact_lock(hashtext('activity_no_log_gen'));
  SELECT COALESCE(MAX(no_log), 0) + 1 INTO v_next_log FROM public.activity_logs;

  FOR v_part_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_parts, '[]'::jsonb))
  LOOP
    v_qty := COALESCE((v_part_elem ->> 'qty')::numeric, 0);
    IF v_qty <= 0 THEN CONTINUE; END IF;

    SELECT id, part_code, part_name, unit INTO v_sp
    FROM public.master_spareparts
    WHERE id = (v_part_elem ->> 'sparepart_id')::uuid;

    IF v_sp.id IS NULL THEN
      RAISE EXCEPTION 'Sparepart tidak ditemukan.';
    END IF;

    v_tx_id := public.fn_deduct_sparepart_stock(
      v_sp.id,
      v_qty,
      p_work_order_id,
      'ACT-' || v_next_log::text,
      'ACTIVITY',
      COALESCE(NULLIF(trim(p_lokasi), ''), v_asset.lokasi, ''),
      v_pic_names,
      format('Pemakaian Activity Logbook #%s', v_next_log),
      v_user.id
    );

    v_used_json := v_used_json || jsonb_build_object(
      'sparepart_id', v_sp.id,
      'part_code', v_sp.part_code,
      'part_name', v_sp.part_name,
      'unit', v_sp.unit,
      'qty', v_qty,
      'tx_id', v_tx_id
    );
  END LOOP;

  INSERT INTO public.activity_logs (
    no_log,
    tahun,
    tanggal,
    shift,
    pic,
    pic_names,
    waktu_mulai,
    waktu_akhir,
    durasi_menit,
    jenis_pekerjaan,
    gedung,
    bagian,
    lokasi,
    asset_id,
    id_mesin,
    nama_mesin,
    kategori_ampoe,
    part_problems,
    problems,
    why_root_cause,
    do_action,
    cara_penanganan,
    penyebab,
    status,
    part_used,
    work_order_id,
    no_wo,
    foto_path,
    foto_url,
    created_by,
    created_by_name
  ) VALUES (
    v_next_log,
    EXTRACT(YEAR FROM p_tanggal)::integer,
    p_tanggal,
    p_shift,
    COALESCE(p_pic, '[]'::jsonb),
    COALESCE(NULLIF(v_pic_names, ''), v_user.full_name),
    p_waktu_mulai,
    p_waktu_akhir,
    GREATEST(0, COALESCE(p_durasi_menit, 0)),
    COALESCE(NULLIF(trim(p_jenis_pekerjaan), ''), 'Corrective'),
    COALESCE(NULLIF(trim(p_gedung), ''), 'LBI 1'),
    COALESCE(NULLIF(trim(p_bagian), ''), 'Mesin Produksi'),
    COALESCE(NULLIF(trim(p_lokasi), ''), v_asset.lokasi, ''),
    p_asset_id,
    COALESCE(v_asset.asset_code, ''),
    COALESCE(v_asset.asset_name, ''),
    p_kategori_ampoe,
    trim(COALESCE(p_part_problems, '')),
    trim(p_problems),
    trim(COALESCE(p_why_root_cause, '')),
    trim(p_do_action),
    trim(COALESCE(p_cara_penanganan, '')),
    trim(COALESCE(p_penyebab, '')),
    COALESCE(NULLIF(p_status, ''), 'Selesai'),
    v_used_json,
    p_work_order_id,
    trim(COALESCE(p_no_wo, '')),
    trim(COALESCE(p_foto_path, '')),
    trim(COALESCE(p_foto_url, '')),
    v_user.id,
    v_user.full_name
  )
  RETURNING id INTO v_act_id;

  RETURN jsonb_build_object('id', v_act_id, 'no_log', v_next_log);
END;
$$;

-- 7H. Eksekusi Preventive Maintenance (PM) + Auto-WO jika ada Temuan NG
CREATE OR REPLACE FUNCTION public.rpc_submit_pm_execution(
  p_plan_id uuid DEFAULT NULL,
  p_asset_id uuid DEFAULT NULL,
  p_lokasi text DEFAULT 'Mesin LBI 1',
  p_mesin text DEFAULT '',
  p_tanggal date DEFAULT (now() AT TIME ZONE 'Asia/Jakarta')::date,
  p_shift integer DEFAULT 1,
  p_teknisi_1 text DEFAULT '',
  p_teknisi_2 text DEFAULT '',
  p_teknisi_3 text DEFAULT '',
  p_frekuensi text DEFAULT 'Bulanan',
  p_masuk_periode text DEFAULT '',
  p_catatan text DEFAULT '',
  p_detail_cek jsonb DEFAULT '[]'::jsonb,
  p_foto_path text DEFAULT '',
  p_foto_url text DEFAULT '',
  p_auto_create_wo_on_ng boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_next_seq integer;
  v_hist_code text;
  v_hist_id uuid;
  v_has_ng boolean := false;
  v_ng_notes text := '';
  v_hasil text := 'Normal';
  v_wo_seq integer;
  v_wo_num text := '';
  v_wo_id uuid := NULL;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk menyimpan eksekusi PM.';
  END IF;

  IF trim(COALESCE(p_mesin, '')) = '' THEN
    RAISE EXCEPTION 'Nama/kode mesin PM wajib diisi.';
  END IF;

  SELECT id, full_name INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  SELECT
    EXISTS (
      SELECT 1 FROM jsonb_array_elements(COALESCE(p_detail_cek, '[]'::jsonb)) elem
      WHERE upper(COALESCE(elem ->> 'status', elem ->> 'jawaban', '')) = 'NG'
    ),
    COALESCE(
      string_agg(
        format('%s (%s)', elem ->> 'pertanyaan', COALESCE(elem ->> 'catatan', 'NG')),
        '; '
      ) FILTER (WHERE upper(COALESCE(elem ->> 'status', elem ->> 'jawaban', '')) = 'NG'),
      ''
    )
  INTO v_has_ng, v_ng_notes
  FROM jsonb_array_elements(COALESCE(p_detail_cek, '[]'::jsonb)) elem;

  IF v_has_ng THEN
    v_hasil := 'Ada Temuan NG';
  END IF;

  IF v_has_ng AND p_auto_create_wo_on_ng THEN
    PERFORM pg_advisory_xact_lock(hashtext('wo_number_gen_main'));
    SELECT COALESCE(MAX((regexp_match(wo_number, '(\d+)$'))[1]::integer), 0) + 1
    INTO v_wo_seq
    FROM public.work_orders
    WHERE wo_number ~ '^WO-\d+$';
    v_wo_num := 'WO-' || lpad(v_wo_seq::text, 4, '0');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('pmh_code_gen'));
  SELECT COALESCE(MAX((regexp_match(history_code, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_next_seq
  FROM public.pm_histories
  WHERE history_code ~ '^PMH-\d+$';
  v_hist_code := 'PMH-' || lpad(v_next_seq::text, 4, '0');

  IF v_has_ng AND p_auto_create_wo_on_ng THEN
    INSERT INTO public.work_orders (
      wo_number, asset_id, lokasi_wo, sumber, priority, status,
      problem_description, action_taken, requested_by
    ) VALUES (
      v_wo_num,
      p_asset_id,
      COALESCE(NULLIF(trim(p_lokasi), ''), 'Mesin LBI 1'),
      'PM:' || v_hist_code,
      'High',
      'Approval',
      format('Temuan NG Preventive Maintenance %s (%s - %s): %s', v_hist_code, p_mesin, p_frekuensi, v_ng_notes),
      '',
      v_user.id
    )
    RETURNING id INTO v_wo_id;

    INSERT INTO public.notifications (
      target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
    ) VALUES (
      '["super_admin","admin","teknisi"]'::jsonb,
      format('Temuan NG PM • Auto-WO %s', v_wo_num),
      format('PM %s (%s) menemukan item NG: %s', v_hist_code, p_mesin, left(v_ng_notes, 140)),
      'wo_list',
      v_wo_num,
      'waspada',
      v_user.id
    );
  END IF;

  INSERT INTO public.pm_histories (
    history_code, plan_id, asset_id, lokasi, mesin, tanggal, shift,
    teknisi_1, teknisi_2, teknisi_3, frekuensi, masuk_periode, catatan,
    hasil, detail_cek, foto_path, foto_url, work_order_id, no_wo,
    created_by, created_by_name
  ) VALUES (
    v_hist_code, p_plan_id, p_asset_id, p_lokasi, trim(p_mesin), p_tanggal, p_shift,
    COALESCE(NULLIF(trim(p_teknisi_1), ''), v_user.full_name),
    trim(COALESCE(p_teknisi_2, '')),
    trim(COALESCE(p_teknisi_3, '')),
    p_frekuensi,
    COALESCE(NULLIF(trim(p_masuk_periode), ''), to_char(p_tanggal, 'YYYY-MM')),
    trim(COALESCE(p_catatan, '')),
    v_hasil,
    COALESCE(p_detail_cek, '[]'::jsonb),
    trim(COALESCE(p_foto_path, '')),
    trim(COALESCE(p_foto_url, '')),
    v_wo_id,
    v_wo_num,
    v_user.id,
    v_user.full_name
  )
  RETURNING id INTO v_hist_id;

  RETURN jsonb_build_object(
    'id', v_hist_id,
    'history_code', v_hist_code,
    'hasil', v_hasil,
    'work_order_id', v_wo_id,
    'no_wo', v_wo_num
  );
END;
$$;

-- 7I. Pinjam / Kembalikan Alat Kerja (Atomik dengan `tools_master.jumlah_tersedia` via FOR UPDATE)
CREATE OR REPLACE FUNCTION public.rpc_borrow_or_return_tool(
  p_action text, -- 'borrow' | 'return'
  p_tool_id uuid DEFAULT NULL,
  p_loan_id uuid DEFAULT NULL,
  p_qty integer DEFAULT 1,
  p_peminjam_user_id uuid DEFAULT NULL,
  p_peminjam_nama text DEFAULT '',
  p_keperluan text DEFAULT '',
  p_work_order_id uuid DEFAULT NULL,
  p_no_wo text DEFAULT '',
  p_rencana_kembali timestamptz DEFAULT NULL,
  p_kondisi_kembali text DEFAULT 'Baik',
  p_catatan text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor record;
  v_tool record;
  v_loan record;
  v_next_seq integer;
  v_loan_code text;
  v_new_loan_id uuid;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk peminjaman/pengembalian alat.';
  END IF;

  SELECT id, full_name INTO v_actor
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  IF p_action = 'borrow' THEN
    IF p_tool_id IS NULL OR COALESCE(p_qty, 0) <= 0 THEN
      RAISE EXCEPTION 'Pilih alat dan jumlah pinjam (> 0).';
    END IF;
    IF length(trim(COALESCE(p_peminjam_nama, ''))) < 2 THEN
      RAISE EXCEPTION 'Nama peminjam wajib diisi.';
    END IF;

    SELECT * INTO v_tool
    FROM public.tools_master
    WHERE id = p_tool_id
    FOR UPDATE;

    IF v_tool.id IS NULL OR NOT v_tool.is_active THEN
      RAISE EXCEPTION 'Alat tidak ditemukan atau tidak aktif.';
    END IF;

    IF v_tool.jumlah_tersedia < p_qty THEN
      RAISE EXCEPTION 'Stok alat % tidak mencukupi (tersedia: %, diminta: %).',
        v_tool.nama_alat, v_tool.jumlah_tersedia, p_qty;
    END IF;

    UPDATE public.tools_master
    SET jumlah_tersedia = jumlah_tersedia - p_qty,
        updated_at = now()
    WHERE id = v_tool.id;

    PERFORM pg_advisory_xact_lock(hashtext('tool_loan_code_gen'));
    SELECT COALESCE(MAX((regexp_match(loan_code, '(\d+)$'))[1]::integer), 0) + 1
    INTO v_next_seq
    FROM public.tool_loans
    WHERE loan_code ~ '^ALT-PJM-\d+$';
    v_loan_code := 'ALT-PJM-' || lpad(v_next_seq::text, 4, '0');

    INSERT INTO public.tool_loans (
      loan_code, tool_id, kode_alat, nama_alat, qty,
      peminjam_user_id, peminjam_nama, keperluan,
      work_order_id, no_wo, pinjam_pada, rencana_kembali,
      catatan, dicatat_oleh, status
    ) VALUES (
      v_loan_code, v_tool.id, v_tool.kode_alat, v_tool.nama_alat, p_qty,
      p_peminjam_user_id, trim(p_peminjam_nama), trim(COALESCE(p_keperluan, '')),
      p_work_order_id, trim(COALESCE(p_no_wo, '')), now(), p_rencana_kembali,
      trim(COALESCE(p_catatan, '')), v_actor.full_name, 'Dipinjam'
    )
    RETURNING id INTO v_new_loan_id;

    RETURN jsonb_build_object('id', v_new_loan_id, 'loan_code', v_loan_code, 'status', 'Dipinjam');
  ELSIF p_action = 'return' THEN
    IF p_loan_id IS NULL THEN
      RAISE EXCEPTION 'ID peminjaman wajib disertakan untuk pengembalian.';
    END IF;

    SELECT * INTO v_loan
    FROM public.tool_loans
    WHERE id = p_loan_id
    FOR UPDATE;

    IF v_loan.id IS NULL THEN
      RAISE EXCEPTION 'Data peminjaman alat tidak ditemukan.';
    END IF;

    IF v_loan.status = 'Dikembalikan' THEN
      RAISE EXCEPTION 'Peminjaman % sudah dikembalikan sebelumnya.', v_loan.loan_code;
    END IF;

    SELECT * INTO v_tool
    FROM public.tools_master
    WHERE id = v_loan.tool_id
    FOR UPDATE;

    UPDATE public.tools_master
    SET jumlah_tersedia = LEAST(jumlah_total, jumlah_tersedia + v_loan.qty),
        kondisi = CASE WHEN p_kondisi_kembali IN ('Perlu Perbaikan', 'Rusak') THEN p_kondisi_kembali ELSE kondisi END,
        updated_at = now()
    WHERE id = v_loan.tool_id;

    UPDATE public.tool_loans
    SET status = 'Dikembalikan',
        kembali_pada = now(),
        kondisi_kembali = COALESCE(NULLIF(p_kondisi_kembali, ''), 'Baik'),
        diterima_oleh = v_actor.full_name,
        catatan = CASE WHEN trim(COALESCE(p_catatan, '')) <> '' THEN trim(p_catatan) ELSE catatan END,
        updated_at = now()
    WHERE id = v_loan.id;

    RETURN jsonb_build_object('id', v_loan.id, 'loan_code', v_loan.loan_code, 'status', 'Dikembalikan');
  ELSE
    RAISE EXCEPTION 'Aksi peminjaman alat tidak valid: %', p_action;
  END IF;
END;
$$;

-- 7J. Tambah Alat Baru langsung dari Modul Inventaris Alat (sinkron otomatis ke Database -> Master Alat)
CREATE OR REPLACE FUNCTION public.rpc_create_tool_from_loan(
  p_kode_alat text,
  p_nama_alat text,
  p_kategori text DEFAULT 'Alat Umum',
  p_lokasi_simpan text DEFAULT 'Workshop MTC',
  p_jumlah_total integer DEFAULT 1,
  p_kondisi text DEFAULT 'Baik',
  p_catatan text DEFAULT ''
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_tool_id uuid;
  v_qty integer := GREATEST(1, COALESCE(p_jumlah_total, 1));
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk menambahkan alat baru.';
  END IF;

  IF trim(COALESCE(p_kode_alat, '')) = '' OR trim(COALESCE(p_nama_alat, '')) = '' THEN
    RAISE EXCEPTION 'Kode alat dan nama alat wajib diisi.';
  END IF;

  SELECT id INTO v_user_id
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  INSERT INTO public.tools_master (
    kode_alat, nama_alat, kategori, lokasi_simpan,
    jumlah_total, jumlah_tersedia, kondisi, catatan, is_active, created_by
  ) VALUES (
    upper(trim(p_kode_alat)),
    trim(p_nama_alat),
    COALESCE(NULLIF(trim(p_kategori), ''), 'Alat Umum'),
    COALESCE(NULLIF(trim(p_lokasi_simpan), ''), 'Workshop MTC'),
    v_qty,
    v_qty,
    CASE WHEN p_kondisi IN ('Baik', 'Perlu Perbaikan', 'Rusak') THEN p_kondisi ELSE 'Baik' END,
    trim(COALESCE(p_catatan, '')),
    true,
    v_user_id
  )
  RETURNING id INTO v_tool_id;

  RETURN v_tool_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_deduct_sparepart_stock(uuid, numeric, uuid, text, text, text, text, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_create_work_order(uuid, text, text, text, text, text, date, text, text, text, text, uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_assign_issue_to_wo(uuid, uuid, jsonb, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_approve_or_reject_wo(uuid, text, uuid, jsonb, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_toggle_wo_timer(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_complete_wo(uuid, text, text, text, text, integer, text, text, text, text, jsonb, jsonb, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_closing_wo(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_create_activity_with_parts(date, integer, jsonb, time, time, integer, text, text, text, text, uuid, text, text, text, text, text, text, text, text, jsonb, uuid, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_submit_pm_execution(uuid, uuid, text, text, date, integer, text, text, text, text, text, text, jsonb, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_borrow_or_return_tool(text, uuid, uuid, integer, uuid, text, text, uuid, text, timestamptz, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_create_tool_from_loan(text, text, text, text, integer, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Row Level Security (RLS) & Audit Triggers Fase 3
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
  ops_tables text[] := ARRAY[
    'work_order_parts',
    'activity_logs',
    'shift_handovers',
    'pm_histories',
    'pm_checklist_logs',
    'pm_schedule_revisions',
    'tool_loans'
  ];
  admin_tables text[] := ARRAY[
    'pm_plans',
    'pm_checklist_templates',
    'pm_checklist_statuses',
    'pm_aliases',
    'pm_qr_monitors',
    'announcements'
  ];
BEGIN
  FOREACH tbl IN ARRAY ops_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_select_auth', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_insert_ops', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_update_ops', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_delete_admin', tbl);

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_authenticated_active())',
      tbl || '_select_auth', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_operational_role())',
      tbl || '_insert_ops', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.is_operational_role()) WITH CHECK (public.is_operational_role())',
      tbl || '_update_ops', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.is_admin_or_super())',
      tbl || '_delete_admin', tbl
    );
  END LOOP;

  FOREACH tbl IN ARRAY admin_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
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

-- Guard: hanya Admin / Super Admin yang boleh menyetujui/menolak revisi jadwal PM
CREATE OR REPLACE FUNCTION public.fn_guard_pm_revision_approval()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status_manual IS DISTINCT FROM OLD.status_manual
     AND NEW.status_manual IN ('Disetujui', 'Ditolak')
     AND NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menyetujui/menolak revisi PM.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_pm_revision_approval ON public.pm_schedule_revisions;
CREATE TRIGGER trg_guard_pm_revision_approval
  BEFORE UPDATE ON public.pm_schedule_revisions
  FOR EACH ROW EXECUTE FUNCTION public.fn_guard_pm_revision_approval();

-- Audit Triggers untuk tabel kritikal Fase 3
DO $$
DECLARE
  tbl text;
  audited_tables text[] := ARRAY[
    'work_orders',
    'activity_logs',
    'shift_handovers',
    'pm_histories',
    'pm_schedule_revisions',
    'tool_loans',
    'announcements'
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
