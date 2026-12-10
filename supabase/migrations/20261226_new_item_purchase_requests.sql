-- ============================================================================
-- MTCCore LBI — Form Permintaan Pembelian Barang Baru (`gdk_new_item_pr`)
-- - Tabel header `public.new_item_purchase_requests` & detail `public.new_item_purchase_request_items`
-- - Generator kode atomik `FPB-YYYYMM-0001` dengan `pg_advisory_xact_lock`
-- - RBAC ketat:
--     * Teknisi (`LT`): buat permintaan baru + edit maks. 1x (`edit_count < 1` & belum diverifikasi),
--       tidak bisa mengisi kolom admin, tidak bisa menghapus, bisa Export PDF kapan saja.
--     * Admin / Super Admin (`LTEH`): edit tanpa batas, verifikasi, isi kolom admin (`admin_pr_status`),
--       TTD Koordinator, dan hapus data.
-- - RPC atomik `SECURITY DEFINER` + `FOR UPDATE` row lock + Audit Trail + Realtime + Storage RLS
-- Idempoten & aman dijalankan berulang di Supabase.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Tabel Header: public.new_item_purchase_requests
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.new_item_purchase_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_code text NOT NULL UNIQUE,
  doc_no text NOT NULL DEFAULT '',
  rev_no text NOT NULL DEFAULT '',
  rev_date text NOT NULL DEFAULT '',
  request_date date NOT NULL DEFAULT CURRENT_DATE,
  shift integer NOT NULL DEFAULT 1 CHECK (shift IN (1, 2, 3)),
  shift_code text NOT NULL DEFAULT 'SHIFT_1',
  shift_label text NOT NULL DEFAULT '',
  technician_id uuid REFERENCES public.technicians(id) ON DELETE SET NULL,
  technician_name text NOT NULL,
  ref_mode text NOT NULL DEFAULT 'manual' CHECK (ref_mode IN ('manual', 'auto')),
  ref_type text NOT NULL DEFAULT '' CHECK (ref_type IN ('', 'WO', 'PM')),
  ref_wo_id uuid REFERENCES public.work_orders(id) ON DELETE SET NULL,
  ref_pm_plan_id uuid REFERENCES public.pm_plans(id) ON DELETE SET NULL,
  ref_pm_history_id uuid REFERENCES public.pm_histories(id) ON DELETE SET NULL,
  wo_pm_number text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Menunggu Verifikasi'
    CHECK (status IN ('Menunggu Verifikasi', 'Diproses Admin', 'Sudah Diajukan PR', 'Ditolak')),
  edit_count integer NOT NULL DEFAULT 0 CHECK (edit_count >= 0),
  last_edited_at timestamptz,
  last_edited_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  tech_signature_path text NOT NULL DEFAULT '',
  tech_signature_url text NOT NULL DEFAULT '',
  tech_signed_at timestamptz NOT NULL DEFAULT now(),
  coordinator_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  coordinator_name text NOT NULL DEFAULT '',
  coordinator_signature_path text NOT NULL DEFAULT '',
  coordinator_signature_url text NOT NULL DEFAULT '',
  coordinator_signed_at timestamptz,
  verified_at timestamptz,
  admin_notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_new_item_pr_date_desc
  ON public.new_item_purchase_requests (request_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_new_item_pr_status
  ON public.new_item_purchase_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_new_item_pr_created_by
  ON public.new_item_purchase_requests (created_by);
CREATE INDEX IF NOT EXISTS idx_new_item_pr_technician_id
  ON public.new_item_purchase_requests (technician_id);

-- ----------------------------------------------------------------------------
-- 2. Tabel Detail Item: public.new_item_purchase_request_items
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.new_item_purchase_request_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.new_item_purchase_requests(id) ON DELETE CASCADE,
  line_no integer NOT NULL CHECK (line_no >= 1),
  nama_spek text NOT NULL,
  part_no_merk text NOT NULL DEFAULT '',
  asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL,
  mesin_unit text NOT NULL DEFAULT '',
  jenis_kebutuhan text NOT NULL DEFAULT 'Sparepart',
  qty_diminta numeric(14, 3) NOT NULL CHECK (qty_diminta > 0),
  satuan text NOT NULL DEFAULT 'Pcs',
  prioritas text NOT NULL DEFAULT 'Normal' CHECK (prioritas IN ('Normal', 'Urgent', 'Emergency')),
  foto_info_grup text NOT NULL DEFAULT 'Belum' CHECK (foto_info_grup IN ('Sudah', 'Belum')),
  admin_pr_status text NOT NULL DEFAULT '',
  keterangan text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, line_no)
);

CREATE INDEX IF NOT EXISTS idx_new_item_pr_items_request_id
  ON public.new_item_purchase_request_items (request_id, line_no ASC);

-- ----------------------------------------------------------------------------
-- 3. Helper RBAC & Generator Kode Dokumen Atomik (`FPB-YYYYMM-0001`)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_verify_new_item_pr()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_app_user_role() IN ('super_admin', 'admin', 'koordinator');
$$;

CREATE OR REPLACE FUNCTION public.fn_next_new_item_pr_code(p_req_date date DEFAULT CURRENT_DATE)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ym text := to_char(COALESCE(p_req_date, CURRENT_DATE), 'YYYYMM');
  v_prefix text := 'FPB-' || v_ym || '-';
  v_next_seq integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('new_item_pr_code_' || v_ym));

  SELECT COALESCE(
    MAX((regexp_match(request_code, '(\d+)$'))[1]::integer),
    0
  ) + 1
  INTO v_next_seq
  FROM public.new_item_purchase_requests
  WHERE request_code LIKE v_prefix || '%';

  RETURN v_prefix || lpad(v_next_seq::text, 4, '0');
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. RPC Atomik: Create, Update (RBAC 1x Edit Teknisi), Verify & Delete
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_create_new_item_pr(
  p_request_date date,
  p_shift integer,
  p_shift_code text,
  p_shift_label text,
  p_technician_id uuid,
  p_technician_name text,
  p_ref_mode text,
  p_ref_type text,
  p_ref_wo_id uuid,
  p_ref_pm_plan_id uuid,
  p_ref_pm_history_id uuid,
  p_wo_pm_number text,
  p_tech_signature_path text,
  p_tech_signature_url text,
  p_doc_no text DEFAULT '',
  p_rev_no text DEFAULT '',
  p_rev_date text DEFAULT '',
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_name text := '';
  v_is_admin boolean := public.is_admin_or_super();
  v_req_code text;
  v_req_id uuid;
  v_item jsonb;
  v_idx integer := 0;
  v_nama_spek text;
  v_qty numeric(14, 3);
  v_prio text;
  v_foto text;
  v_admin_val text;
  v_asset_uuid uuid;
  v_wib_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_req_date date := COALESCE(p_request_date, v_wib_today);
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: role Anda tidak memiliki izin membuat Form Permintaan Barang Baru.';
  END IF;

  -- Non-admin tidak boleh memanipulasi tanggal pengajuan jauh di luar tanggal operasional WIB (+/- 1 hari untuk Shift 3)
  IF NOT v_is_admin AND abs(v_req_date - v_wib_today) > 1 THEN
    v_req_date := v_wib_today;
  END IF;

  v_user_id := public.get_current_app_user_id();
  SELECT COALESCE(full_name, username, '') INTO v_user_name
  FROM public.users
  WHERE id = v_user_id
  LIMIT 1;

  IF trim(COALESCE(p_technician_name, '')) = '' THEN
    RAISE EXCEPTION 'Nama Teknisi wajib diisi.';
  END IF;

  IF trim(COALESCE(p_tech_signature_path, '')) = '' AND trim(COALESCE(p_tech_signature_url, '')) = '' THEN
    RAISE EXCEPTION 'Tanda tangan digital Teknisi wajib diisi sebelum mengirim permintaan.';
  END IF;

  IF COALESCE(p_tech_signature_path, '') LIKE '%..%' THEN
    RAISE EXCEPTION 'Path tanda tangan tidak valid.';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Minimal 1 baris item barang wajib diisi.';
  END IF;

  v_req_code := public.fn_next_new_item_pr_code(v_req_date);

  INSERT INTO public.new_item_purchase_requests (
    request_code,
    doc_no,
    rev_no,
    rev_date,
    request_date,
    shift,
    shift_code,
    shift_label,
    technician_id,
    technician_name,
    ref_mode,
    ref_type,
    ref_wo_id,
    ref_pm_plan_id,
    ref_pm_history_id,
    wo_pm_number,
    status,
    edit_count,
    tech_signature_path,
    tech_signature_url,
    tech_signed_at,
    created_by,
    created_by_name
  ) VALUES (
    v_req_code,
    CASE WHEN v_is_admin THEN trim(COALESCE(p_doc_no, '')) ELSE '' END,
    CASE WHEN v_is_admin THEN trim(COALESCE(p_rev_no, '')) ELSE '' END,
    CASE WHEN v_is_admin THEN trim(COALESCE(p_rev_date, '')) ELSE '' END,
    v_req_date,
    CASE WHEN p_shift IN (1, 2, 3) THEN p_shift ELSE 1 END,
    CASE WHEN p_shift_code IN ('SHIFT_1', 'SHIFT_2', 'SHIFT_3') THEN p_shift_code ELSE 'SHIFT_1' END,
    trim(COALESCE(p_shift_label, '')),
    p_technician_id,
    trim(p_technician_name),
    CASE WHEN p_ref_mode = 'auto' THEN 'auto' ELSE 'manual' END,
    CASE WHEN p_ref_type IN ('WO', 'PM') THEN p_ref_type ELSE '' END,
    p_ref_wo_id,
    p_ref_pm_plan_id,
    p_ref_pm_history_id,
    trim(COALESCE(p_wo_pm_number, '')),
    'Menunggu Verifikasi',
    0,
    trim(COALESCE(p_tech_signature_path, '')),
    trim(COALESCE(p_tech_signature_url, '')),
    now(),
    v_user_id,
    COALESCE(NULLIF(trim(v_user_name), ''), trim(p_technician_name))
  )
  RETURNING id INTO v_req_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_idx := v_idx + 1;
    v_nama_spek := trim(COALESCE(v_item ->> 'nama_spek', ''));
    IF v_nama_spek = '' THEN
      RAISE EXCEPTION 'Baris %: Nama Sparepart & Spesifikasi Teknis wajib diisi.', v_idx;
    END IF;

    BEGIN
      v_qty := NULLIF(trim(COALESCE(v_item ->> 'qty_diminta', '')), '')::numeric(14, 3);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Baris %: Qty Diminta tidak valid.', v_idx;
    END;

    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Baris %: Qty Diminta harus lebih dari 0.', v_idx;
    END IF;

    v_prio := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'prioritas', '')), ''), 'Normal');
    IF v_prio NOT IN ('Normal', 'Urgent', 'Emergency') THEN
      v_prio := 'Normal';
    END IF;

    v_foto := CASE WHEN lower(trim(COALESCE(v_item ->> 'foto_info_grup', ''))) = 'sudah' THEN 'Sudah' ELSE 'Belum' END;
    v_admin_val := CASE WHEN v_is_admin THEN trim(COALESCE(v_item ->> 'admin_pr_status', '')) ELSE '' END;

    v_asset_uuid := NULL;
    IF NULLIF(trim(COALESCE(v_item ->> 'asset_id', '')), '') IS NOT NULL THEN
      BEGIN
        v_asset_uuid := (trim(v_item ->> 'asset_id'))::uuid;
      EXCEPTION WHEN OTHERS THEN
        v_asset_uuid := NULL;
      END;
    END IF;

    INSERT INTO public.new_item_purchase_request_items (
      request_id,
      line_no,
      nama_spek,
      part_no_merk,
      asset_id,
      mesin_unit,
      jenis_kebutuhan,
      qty_diminta,
      satuan,
      prioritas,
      foto_info_grup,
      admin_pr_status,
      keterangan
    ) VALUES (
      v_req_id,
      v_idx,
      v_nama_spek,
      trim(COALESCE(v_item ->> 'part_no_merk', '')),
      v_asset_uuid,
      trim(COALESCE(v_item ->> 'mesin_unit', '')),
      COALESCE(NULLIF(trim(COALESCE(v_item ->> 'jenis_kebutuhan', '')), ''), 'Sparepart'),
      v_qty,
      COALESCE(NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), ''), 'Pcs'),
      v_prio,
      v_foto,
      v_admin_val,
      trim(COALESCE(v_item ->> 'keterangan', ''))
    );
  END LOOP;

  -- Pancarkan notifikasi in-app ke Admin / Super Admin / Koordinator / WH
  INSERT INTO public.notifications (
    target_audience,
    judul,
    pesan,
    tautan_modul,
    ref_id,
    tipe,
    created_by
  ) VALUES (
    '["super_admin","admin","koordinator","admin_wh"]'::jsonb,
    'Permintaan Barang Baru: ' || v_req_code,
    format('%s mengajukan %s item barang baru (%s). Menunggu verifikasi Koordinator/Admin.', trim(p_technician_name), v_idx, COALESCE(NULLIF(trim(COALESCE(p_shift_label, '')), ''), 'Shift ' || p_shift)),
    'gdk_new_item_pr',
    v_req_code,
    'waspada',
    v_user_id
  );

  RETURN jsonb_build_object(
    'id', v_req_id,
    'request_code', v_req_code,
    'item_count', v_idx
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_update_new_item_pr(
  p_request_id uuid,
  p_request_date date,
  p_shift integer,
  p_shift_code text,
  p_shift_label text,
  p_technician_id uuid,
  p_technician_name text,
  p_ref_mode text,
  p_ref_type text,
  p_ref_wo_id uuid,
  p_ref_pm_plan_id uuid,
  p_ref_pm_history_id uuid,
  p_wo_pm_number text,
  p_tech_signature_path text DEFAULT NULL,
  p_tech_signature_url text DEFAULT NULL,
  p_doc_no text DEFAULT NULL,
  p_rev_no text DEFAULT NULL,
  p_rev_date text DEFAULT NULL,
  p_admin_notes text DEFAULT NULL,
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.new_item_purchase_requests%ROWTYPE;
  v_user_id uuid := public.get_current_app_user_id();
  v_is_admin boolean := public.is_admin_or_super();
  v_item jsonb;
  v_idx integer := 0;
  v_nama_spek text;
  v_qty numeric(14, 3);
  v_prio text;
  v_foto text;
  v_admin_val text;
  v_asset_uuid uuid;
  v_next_edit_count integer;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak.';
  END IF;

  SELECT * INTO v_existing
  FROM public.new_item_purchase_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data permintaan barang baru tidak ditemukan.';
  END IF;

  IF NOT v_is_admin THEN
    -- Teknisi / operasional hanya boleh edit 1x sebelum diverifikasi Admin/Koordinator
    IF v_existing.status <> 'Menunggu Verifikasi'
       OR v_existing.verified_at IS NOT NULL
       OR COALESCE(v_existing.coordinator_signature_path, '') <> '' THEN
      RAISE EXCEPTION 'Permintaan sudah diverifikasi/diproses Admin sehingga terkunci (read-only).';
    END IF;

    IF v_existing.edit_count >= 1 THEN
      RAISE EXCEPTION 'Batas edit Teknisi (maksimal 1 kali setelah submit) sudah terpakai.';
    END IF;

    IF v_existing.created_by IS NOT NULL
       AND v_existing.created_by <> v_user_id
       AND NOT EXISTS (
         SELECT 1 FROM public.technicians t
         WHERE t.id = v_existing.technician_id AND t.user_id = v_user_id
       ) THEN
      RAISE EXCEPTION 'Anda hanya dapat mengedit permintaan yang Anda ajukan sendiri.';
    END IF;

    v_next_edit_count := v_existing.edit_count + 1;
  ELSE
    -- Admin / Super Admin bebas edit tanpa batas dan tidak memblokir hitungan teknisi
    v_next_edit_count := v_existing.edit_count;
  END IF;

  IF trim(COALESCE(p_technician_name, '')) = '' THEN
    RAISE EXCEPTION 'Nama Teknisi wajib diisi.';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Minimal 1 baris item barang wajib diisi.';
  END IF;

  IF COALESCE(p_tech_signature_path, '') LIKE '%..%' THEN
    RAISE EXCEPTION 'Path tanda tangan tidak valid.';
  END IF;

  UPDATE public.new_item_purchase_requests
  SET
    request_date = CASE WHEN v_is_admin THEN COALESCE(p_request_date, v_existing.request_date) ELSE v_existing.request_date END,
    shift = CASE WHEN v_is_admin AND p_shift IN (1, 2, 3) THEN p_shift ELSE v_existing.shift END,
    shift_code = CASE WHEN v_is_admin AND p_shift_code IN ('SHIFT_1', 'SHIFT_2', 'SHIFT_3') THEN p_shift_code ELSE v_existing.shift_code END,
    shift_label = CASE WHEN v_is_admin THEN COALESCE(NULLIF(trim(COALESCE(p_shift_label, '')), ''), v_existing.shift_label) ELSE v_existing.shift_label END,
    technician_id = p_technician_id,
    technician_name = trim(p_technician_name),
    ref_mode = CASE WHEN p_ref_mode = 'auto' THEN 'auto' ELSE 'manual' END,
    ref_type = CASE WHEN p_ref_type IN ('WO', 'PM') THEN p_ref_type ELSE '' END,
    ref_wo_id = p_ref_wo_id,
    ref_pm_plan_id = p_ref_pm_plan_id,
    ref_pm_history_id = p_ref_pm_history_id,
    wo_pm_number = trim(COALESCE(p_wo_pm_number, '')),
    tech_signature_path = COALESCE(NULLIF(trim(COALESCE(p_tech_signature_path, '')), ''), v_existing.tech_signature_path),
    tech_signature_url = COALESCE(NULLIF(trim(COALESCE(p_tech_signature_url, '')), ''), v_existing.tech_signature_url),
    doc_no = CASE WHEN v_is_admin AND p_doc_no IS NOT NULL THEN trim(p_doc_no) ELSE v_existing.doc_no END,
    rev_no = CASE WHEN v_is_admin AND p_rev_no IS NOT NULL THEN trim(p_rev_no) ELSE v_existing.rev_no END,
    rev_date = CASE WHEN v_is_admin AND p_rev_date IS NOT NULL THEN trim(p_rev_date) ELSE v_existing.rev_date END,
    admin_notes = CASE WHEN v_is_admin AND p_admin_notes IS NOT NULL THEN trim(p_admin_notes) ELSE v_existing.admin_notes END,
    edit_count = v_next_edit_count,
    last_edited_at = now(),
    last_edited_by = v_user_id,
    updated_at = now()
  WHERE id = p_request_id;

  DELETE FROM public.new_item_purchase_request_items
  WHERE request_id = p_request_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_idx := v_idx + 1;
    v_nama_spek := trim(COALESCE(v_item ->> 'nama_spek', ''));
    IF v_nama_spek = '' THEN
      RAISE EXCEPTION 'Baris %: Nama Sparepart & Spesifikasi Teknis wajib diisi.', v_idx;
    END IF;

    BEGIN
      v_qty := NULLIF(trim(COALESCE(v_item ->> 'qty_diminta', '')), '')::numeric(14, 3);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Baris %: Qty Diminta tidak valid.', v_idx;
    END;

    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Baris %: Qty Diminta harus lebih dari 0.', v_idx;
    END IF;

    v_prio := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'prioritas', '')), ''), 'Normal');
    IF v_prio NOT IN ('Normal', 'Urgent', 'Emergency') THEN
      v_prio := 'Normal';
    END IF;

    v_foto := CASE WHEN lower(trim(COALESCE(v_item ->> 'foto_info_grup', ''))) = 'sudah' THEN 'Sudah' ELSE 'Belum' END;
    v_admin_val := CASE WHEN v_is_admin THEN trim(COALESCE(v_item ->> 'admin_pr_status', '')) ELSE '' END;

    v_asset_uuid := NULL;
    IF NULLIF(trim(COALESCE(v_item ->> 'asset_id', '')), '') IS NOT NULL THEN
      BEGIN
        v_asset_uuid := (trim(v_item ->> 'asset_id'))::uuid;
      EXCEPTION WHEN OTHERS THEN
        v_asset_uuid := NULL;
      END;
    END IF;

    INSERT INTO public.new_item_purchase_request_items (
      request_id,
      line_no,
      nama_spek,
      part_no_merk,
      asset_id,
      mesin_unit,
      jenis_kebutuhan,
      qty_diminta,
      satuan,
      prioritas,
      foto_info_grup,
      admin_pr_status,
      keterangan
    ) VALUES (
      p_request_id,
      v_idx,
      v_nama_spek,
      trim(COALESCE(v_item ->> 'part_no_merk', '')),
      v_asset_uuid,
      trim(COALESCE(v_item ->> 'mesin_unit', '')),
      COALESCE(NULLIF(trim(COALESCE(v_item ->> 'jenis_kebutuhan', '')), ''), 'Sparepart'),
      v_qty,
      COALESCE(NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), ''), 'Pcs'),
      v_prio,
      v_foto,
      v_admin_val,
      trim(COALESCE(v_item ->> 'keterangan', ''))
    );
  END LOOP;

  RETURN jsonb_build_object(
    'id', p_request_id,
    'request_code', v_existing.request_code,
    'edit_count', v_next_edit_count,
    'item_count', v_idx
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_verify_new_item_pr(
  p_request_id uuid,
  p_status text,
  p_coordinator_name text,
  p_coordinator_signature_path text DEFAULT NULL,
  p_coordinator_signature_url text DEFAULT NULL,
  p_admin_notes text DEFAULT '',
  p_doc_no text DEFAULT '',
  p_rev_no text DEFAULT '',
  p_rev_date text DEFAULT '',
  p_item_updates jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.new_item_purchase_requests%ROWTYPE;
  v_user_id uuid := public.get_current_app_user_id();
  v_upd jsonb;
  v_item_id uuid;
  v_final_sig_path text;
  v_final_sig_url text;
BEGIN
  IF NOT public.can_verify_new_item_pr() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin, Super Admin, atau Koordinator yang dapat memverifikasi permintaan barang baru.';
  END IF;

  IF p_status NOT IN ('Menunggu Verifikasi', 'Diproses Admin', 'Sudah Diajukan PR', 'Ditolak') THEN
    RAISE EXCEPTION 'Status verifikasi tidak valid: %', p_status;
  END IF;

  SELECT * INTO v_existing
  FROM public.new_item_purchase_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data permintaan barang baru tidak ditemukan.';
  END IF;

  IF COALESCE(p_coordinator_signature_path, '') LIKE '%..%' THEN
    RAISE EXCEPTION 'Path tanda tangan Koordinator tidak valid.';
  END IF;

  v_final_sig_path := COALESCE(NULLIF(trim(COALESCE(p_coordinator_signature_path, '')), ''), v_existing.coordinator_signature_path);
  v_final_sig_url := COALESCE(NULLIF(trim(COALESCE(p_coordinator_signature_url, '')), ''), v_existing.coordinator_signature_url);

  UPDATE public.new_item_purchase_requests
  SET
    status = p_status,
    coordinator_user_id = v_user_id,
    coordinator_name = trim(COALESCE(p_coordinator_name, '')),
    coordinator_signature_path = v_final_sig_path,
    coordinator_signature_url = v_final_sig_url,
    coordinator_signed_at = CASE
      WHEN v_final_sig_path <> '' OR v_final_sig_url <> '' THEN COALESCE(v_existing.coordinator_signed_at, now())
      ELSE v_existing.coordinator_signed_at
    END,
    verified_at = CASE
      WHEN p_status IN ('Diproses Admin', 'Sudah Diajukan PR', 'Ditolak') THEN COALESCE(v_existing.verified_at, now())
      ELSE NULL
    END,
    admin_notes = trim(COALESCE(p_admin_notes, '')),
    doc_no = trim(COALESCE(p_doc_no, '')),
    rev_no = trim(COALESCE(p_rev_no, '')),
    rev_date = trim(COALESCE(p_rev_date, '')),
    last_edited_at = now(),
    last_edited_by = v_user_id,
    updated_at = now()
  WHERE id = p_request_id;

  IF p_item_updates IS NOT NULL AND jsonb_typeof(p_item_updates) = 'array' THEN
    FOR v_upd IN SELECT * FROM jsonb_array_elements(p_item_updates)
    LOOP
      BEGIN
        v_item_id := (trim(COALESCE(v_upd ->> 'id', '')))::uuid;
      EXCEPTION WHEN OTHERS THEN
        v_item_id := NULL;
      END;

      IF v_item_id IS NOT NULL THEN
        UPDATE public.new_item_purchase_request_items
        SET
          admin_pr_status = trim(COALESCE(v_upd ->> 'admin_pr_status', '')),
          updated_at = now()
        WHERE id = v_item_id
          AND request_id = p_request_id;
      END IF;
    END LOOP;
  END IF;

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
    'Verifikasi Permintaan Barang Baru: ' || v_existing.request_code,
    format('Status diperbarui menjadi "%s" oleh %s.', p_status, COALESCE(NULLIF(trim(COALESCE(p_coordinator_name, '')), ''), 'Admin/Koordinator')),
    'gdk_new_item_pr',
    v_existing.request_code,
    CASE WHEN p_status = 'Ditolak' THEN 'kritis' ELSE 'sukses' END,
    v_user_id
  );

  RETURN jsonb_build_object(
    'id', p_request_id,
    'request_code', v_existing.request_code,
    'status', p_status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_delete_new_item_pr(p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.new_item_purchase_requests%ROWTYPE;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menghapus permintaan barang baru.';
  END IF;

  SELECT * INTO v_existing
  FROM public.new_item_purchase_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data permintaan barang baru tidak ditemukan.';
  END IF;

  DELETE FROM public.new_item_purchase_requests
  WHERE id = p_request_id;

  RETURN jsonb_build_object(
    'deleted_id', p_request_id,
    'request_code', v_existing.request_code
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.can_verify_new_item_pr() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_next_new_item_pr_code(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_create_new_item_pr(date, integer, text, text, uuid, text, text, text, uuid, uuid, uuid, text, text, text, text, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_update_new_item_pr(uuid, date, integer, text, text, uuid, text, text, text, uuid, uuid, uuid, text, text, text, text, text, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_verify_new_item_pr(uuid, text, text, text, text, text, text, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_delete_new_item_pr(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Audit Triggers (Audit Log Otomatis)
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_audit_new_item_pr ON public.new_item_purchase_requests;
CREATE TRIGGER trg_audit_new_item_pr
  AFTER INSERT OR UPDATE OR DELETE ON public.new_item_purchase_requests
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes();

DROP TRIGGER IF EXISTS trg_audit_new_item_pr_items ON public.new_item_purchase_request_items;
CREATE TRIGGER trg_audit_new_item_pr_items
  AFTER INSERT OR UPDATE OR DELETE ON public.new_item_purchase_request_items
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes();

-- ----------------------------------------------------------------------------
-- 6. Row Level Security (RLS) Ketat
--    - SELECT untuk user aktif terautentikasi
--    - Direct INSERT/UPDATE/DELETE hanya Admin/Super Admin; operasional wajib via RPC atomik
-- ----------------------------------------------------------------------------
ALTER TABLE public.new_item_purchase_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.new_item_purchase_request_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "new_item_pr_select_auth" ON public.new_item_purchase_requests;
DROP POLICY IF EXISTS "new_item_pr_write_admin" ON public.new_item_purchase_requests;
CREATE POLICY "new_item_pr_select_auth"
  ON public.new_item_purchase_requests FOR SELECT TO authenticated
  USING (public.is_authenticated_active());
CREATE POLICY "new_item_pr_write_admin"
  ON public.new_item_purchase_requests FOR ALL TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

DROP POLICY IF EXISTS "new_item_pr_items_select_auth" ON public.new_item_purchase_request_items;
DROP POLICY IF EXISTS "new_item_pr_items_write_admin" ON public.new_item_purchase_request_items;
CREATE POLICY "new_item_pr_items_select_auth"
  ON public.new_item_purchase_request_items FOR SELECT TO authenticated
  USING (public.is_authenticated_active());
CREATE POLICY "new_item_pr_items_write_admin"
  ON public.new_item_purchase_request_items FOR ALL TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

-- ----------------------------------------------------------------------------
-- 7. Pastikan Storage Bucket `cmms-signatures` & Policy Aktif
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('cmms-signatures', 'cmms-signatures', true)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 8. Registrasi MenuAccess (`gdk_new_item_pr`) pada `public.app_roles` (LTEH)
-- ----------------------------------------------------------------------------
UPDATE public.app_roles
SET default_menu_access = COALESCE(default_menu_access, '{}'::jsonb) || jsonb_build_object(
  'gdk_new_item_pr',
  CASE role_key
    WHEN 'super_admin' THEN 'LTEH'
    WHEN 'admin' THEN 'LTEH'
    WHEN 'koordinator' THEN 'LTE'
    WHEN 'admin_wh' THEN 'LTE'
    WHEN 'teknisi' THEN 'LT'
    WHEN 'operator' THEN 'LT'
    ELSE 'L'
  END
)
WHERE NOT (COALESCE(default_menu_access, '{}'::jsonb) ? 'gdk_new_item_pr');

-- ----------------------------------------------------------------------------
-- 9. Aktifkan Supabase Realtime untuk Sinkronisasi Lintas-Tab & Lintas-User
-- ----------------------------------------------------------------------------
ALTER TABLE public.new_item_purchase_requests REPLICA IDENTITY FULL;
ALTER TABLE public.new_item_purchase_request_items REPLICA IDENTITY FULL;

DO $$
DECLARE
  v_table text;
  v_tables text[] := ARRAY[
    'new_item_purchase_requests',
    'new_item_purchase_request_items'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_table IN ARRAY v_tables LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = v_table
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
      END IF;
    END LOOP;
  END IF;
END $$;

COMMIT;
