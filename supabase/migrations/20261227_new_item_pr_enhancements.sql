-- ============================================================================
-- MTCCore LBI — Penyempurnaan Form Permintaan Pembelian Barang Baru (`gdk_new_item_pr`)
-- 1. Status resmi: DRAFT, Menunggu Verifikasi, Diproses PR, Selesai, Ditolak
-- 2. Auto-Save Draft Shift (`operational_date`, `draft_payload`, `rpc_save_new_item_pr_draft`)
--    + integrasi ke `rpc_get_shift_drafts` agar tampil di `ShiftDraftBanner`
-- 3. Registrasi item ke Master Sparepart Gudang (`registered_sparepart_id`, `registered_part_code`,
--    `rpc_link_new_item_registered_sparepart`)
-- Idempoten & aman dijalankan berulang di Supabase.
-- ============================================================================

BEGIN;

-- 1. Tambah kolom operasional draft pada header & kolom link master sparepart pada item
ALTER TABLE public.new_item_purchase_requests
  ADD COLUMN IF NOT EXISTS operational_date date,
  ADD COLUMN IF NOT EXISTS draft_payload jsonb;

UPDATE public.new_item_purchase_requests
SET operational_date = COALESCE(operational_date, request_date)
WHERE operational_date IS NULL;

-- Normalisasi nilai status lama ke label baru jika ada
UPDATE public.new_item_purchase_requests
SET status = CASE status
  WHEN 'Diproses Admin' THEN 'Diproses PR'
  WHEN 'Sudah Diajukan PR' THEN 'Selesai'
  ELSE status
END
WHERE status IN ('Diproses Admin', 'Sudah Diajukan PR');

DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.new_item_purchase_requests'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.new_item_purchase_requests DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE public.new_item_purchase_requests
    ADD CONSTRAINT new_item_purchase_requests_status_check
    CHECK (status IN (
      'DRAFT',
      'Menunggu Verifikasi',
      'Diproses PR',
      'Selesai',
      'Ditolak',
      'Diproses Admin',
      'Sudah Diajukan PR'
    ));
END $$;

CREATE INDEX IF NOT EXISTS idx_new_item_pr_shift_draft
  ON public.new_item_purchase_requests (status, shift_code, operational_date DESC);

ALTER TABLE public.new_item_purchase_request_items
  ADD COLUMN IF NOT EXISTS registered_sparepart_id uuid REFERENCES public.master_spareparts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS registered_part_code text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS registered_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_new_item_pr_items_reg_sp
  ON public.new_item_purchase_request_items (registered_sparepart_id)
  WHERE registered_sparepart_id IS NOT NULL;

-- 2. Helper kode draft unik (`FPB-DRF-YYYYMM-0001`)
CREATE OR REPLACE FUNCTION public.fn_next_new_item_pr_draft_code(p_req_date date DEFAULT CURRENT_DATE)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ym text := to_char(COALESCE(p_req_date, CURRENT_DATE), 'YYYYMM');
  v_prefix text := 'FPB-DRF-' || v_ym || '-';
  v_next_seq integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('new_item_pr_draft_' || v_ym));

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

-- 3. Perbarui `rpc_create_new_item_pr` agar mendukung promosi dari `p_draft_id`
DROP FUNCTION IF EXISTS public.rpc_create_new_item_pr(date, integer, text, text, uuid, text, text, text, uuid, uuid, uuid, text, text, text, text, text, text, jsonb);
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
  p_items jsonb DEFAULT '[]'::jsonb,
  p_draft_id uuid DEFAULT NULL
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
  v_existing_draft public.new_item_purchase_requests%ROWTYPE;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: role Anda tidak memiliki izin membuat Form Permintaan Barang Baru.';
  END IF;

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

  IF p_draft_id IS NOT NULL THEN
    SELECT * INTO v_existing_draft
    FROM public.new_item_purchase_requests
    WHERE id = p_draft_id
      AND status = 'DRAFT'
      AND (v_is_admin OR created_by = v_user_id OR created_by IS NULL)
    FOR UPDATE;
  END IF;

  IF v_existing_draft.id IS NOT NULL THEN
    UPDATE public.new_item_purchase_requests
    SET
      request_code = v_req_code,
      doc_no = CASE WHEN v_is_admin THEN trim(COALESCE(p_doc_no, '')) ELSE '' END,
      rev_no = CASE WHEN v_is_admin THEN trim(COALESCE(p_rev_no, '')) ELSE '' END,
      rev_date = CASE WHEN v_is_admin THEN trim(COALESCE(p_rev_date, '')) ELSE '' END,
      request_date = v_req_date,
      operational_date = v_req_date,
      shift = CASE WHEN p_shift IN (1, 2, 3) THEN p_shift ELSE 1 END,
      shift_code = CASE WHEN p_shift_code IN ('SHIFT_1', 'SHIFT_2', 'SHIFT_3') THEN p_shift_code ELSE 'SHIFT_1' END,
      shift_label = trim(COALESCE(p_shift_label, '')),
      technician_id = p_technician_id,
      technician_name = trim(p_technician_name),
      ref_mode = CASE WHEN p_ref_mode = 'auto' THEN 'auto' ELSE 'manual' END,
      ref_type = CASE WHEN p_ref_type IN ('WO', 'PM') THEN p_ref_type ELSE '' END,
      ref_wo_id = p_ref_wo_id,
      ref_pm_plan_id = p_ref_pm_plan_id,
      ref_pm_history_id = p_ref_pm_history_id,
      wo_pm_number = trim(COALESCE(p_wo_pm_number, '')),
      status = 'Menunggu Verifikasi',
      edit_count = 0,
      draft_payload = NULL,
      tech_signature_path = trim(COALESCE(p_tech_signature_path, '')),
      tech_signature_url = trim(COALESCE(p_tech_signature_url, '')),
      tech_signed_at = now(),
      updated_at = now()
    WHERE id = v_existing_draft.id
    RETURNING id INTO v_req_id;

    DELETE FROM public.new_item_purchase_request_items WHERE request_id = v_req_id;
  ELSE
    INSERT INTO public.new_item_purchase_requests (
      request_code,
      doc_no,
      rev_no,
      rev_date,
      request_date,
      operational_date,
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
  END IF;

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

-- 4. RPC Auto-Save Draft Shift (`rpc_save_new_item_pr_draft`)
CREATE OR REPLACE FUNCTION public.rpc_save_new_item_pr_draft(
  p_operational_date date,
  p_shift integer,
  p_shift_code text,
  p_shift_label text,
  p_technician_id uuid DEFAULT NULL,
  p_technician_name text DEFAULT '',
  p_ref_mode text DEFAULT 'manual',
  p_ref_type text DEFAULT '',
  p_ref_wo_id uuid DEFAULT NULL,
  p_ref_pm_plan_id uuid DEFAULT NULL,
  p_ref_pm_history_id uuid DEFAULT NULL,
  p_wo_pm_number text DEFAULT '',
  p_draft_payload jsonb DEFAULT '{}'::jsonb,
  p_draft_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := public.get_current_app_user_id();
  v_user_name text := '';
  v_wib_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_op_date date := COALESCE(p_operational_date, v_wib_today);
  v_shift_code text := CASE WHEN p_shift_code IN ('SHIFT_1', 'SHIFT_2', 'SHIFT_3') THEN p_shift_code ELSE 'SHIFT_1' END;
  v_shift_no integer := CASE WHEN p_shift IN (1, 2, 3) THEN p_shift ELSE 1 END;
  v_existing public.new_item_purchase_requests%ROWTYPE;
  v_req_id uuid;
  v_req_code text;
  v_lines jsonb;
  v_item jsonb;
  v_idx integer := 0;
  v_nama text;
  v_qty numeric(14, 3);
  v_prio text;
  v_foto text;
  v_asset_uuid uuid;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk menyimpan draft permintaan barang baru.';
  END IF;

  SELECT COALESCE(full_name, username, '') INTO v_user_name
  FROM public.users
  WHERE id = v_user_id
  LIMIT 1;

  IF p_draft_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.new_item_purchase_requests
    WHERE id = p_draft_id
      AND status = 'DRAFT'
      AND (public.is_admin_or_super() OR created_by = v_user_id OR created_by IS NULL)
    FOR UPDATE;
  END IF;

  IF v_existing.id IS NULL THEN
    SELECT * INTO v_existing
    FROM public.new_item_purchase_requests
    WHERE status = 'DRAFT'
      AND operational_date = v_op_date
      AND shift_code = v_shift_code
      AND (created_by = v_user_id OR created_by IS NULL)
    ORDER BY updated_at DESC
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF v_existing.id IS NOT NULL THEN
    v_req_id := v_existing.id;
    v_req_code := v_existing.request_code;

    UPDATE public.new_item_purchase_requests
    SET
      request_date = v_op_date,
      operational_date = v_op_date,
      shift = v_shift_no,
      shift_code = v_shift_code,
      shift_label = COALESCE(NULLIF(trim(COALESCE(p_shift_label, '')), ''), v_existing.shift_label),
      technician_id = COALESCE(p_technician_id, v_existing.technician_id),
      technician_name = COALESCE(NULLIF(trim(COALESCE(p_technician_name, '')), ''), v_existing.technician_name, v_user_name, 'Teknisi'),
      ref_mode = CASE WHEN p_ref_mode = 'auto' THEN 'auto' ELSE 'manual' END,
      ref_type = CASE WHEN p_ref_type IN ('WO', 'PM') THEN p_ref_type ELSE '' END,
      ref_wo_id = p_ref_wo_id,
      ref_pm_plan_id = p_ref_pm_plan_id,
      ref_pm_history_id = p_ref_pm_history_id,
      wo_pm_number = trim(COALESCE(p_wo_pm_number, '')),
      draft_payload = COALESCE(p_draft_payload, '{}'::jsonb),
      updated_at = now()
    WHERE id = v_req_id;
  ELSE
    v_req_code := public.fn_next_new_item_pr_draft_code(v_op_date);

    INSERT INTO public.new_item_purchase_requests (
      request_code,
      request_date,
      operational_date,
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
      draft_payload,
      created_by,
      created_by_name
    ) VALUES (
      v_req_code,
      v_op_date,
      v_op_date,
      v_shift_no,
      v_shift_code,
      trim(COALESCE(p_shift_label, '')),
      p_technician_id,
      COALESCE(NULLIF(trim(COALESCE(p_technician_name, '')), ''), NULLIF(trim(v_user_name), ''), 'Teknisi'),
      CASE WHEN p_ref_mode = 'auto' THEN 'auto' ELSE 'manual' END,
      CASE WHEN p_ref_type IN ('WO', 'PM') THEN p_ref_type ELSE '' END,
      p_ref_wo_id,
      p_ref_pm_plan_id,
      p_ref_pm_history_id,
      trim(COALESCE(p_wo_pm_number, '')),
      'DRAFT',
      COALESCE(p_draft_payload, '{}'::jsonb),
      v_user_id,
      COALESCE(NULLIF(trim(v_user_name), ''), 'Teknisi')
    )
    RETURNING id INTO v_req_id;
  END IF;

  -- Sinkronkan baris draft ke tabel item jika ada isian agar tampil juga di History
  DELETE FROM public.new_item_purchase_request_items WHERE request_id = v_req_id;
  v_lines := COALESCE(p_draft_payload -> 'lines', '[]'::jsonb);

  IF jsonb_typeof(v_lines) = 'array' THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(v_lines)
    LOOP
      v_nama := trim(COALESCE(v_item ->> 'nama_spek', ''));
      IF v_nama = '' AND trim(COALESCE(v_item ->> 'part_no_merk', '')) = '' AND trim(COALESCE(v_item ->> 'mesin_unit', '')) = '' THEN
        CONTINUE;
      END IF;

      v_idx := v_idx + 1;
      BEGIN
        v_qty := GREATEST(0.001, COALESCE(NULLIF(trim(COALESCE(v_item ->> 'qty_diminta', '')), '')::numeric(14, 3), 1));
      EXCEPTION WHEN OTHERS THEN
        v_qty := 1;
      END;

      v_prio := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'prioritas', '')), ''), 'Normal');
      IF v_prio NOT IN ('Normal', 'Urgent', 'Emergency') THEN
        v_prio := 'Normal';
      END IF;

      v_foto := CASE WHEN lower(trim(COALESCE(v_item ->> 'foto_info_grup', ''))) = 'sudah' THEN 'Sudah' ELSE 'Belum' END;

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
        COALESCE(NULLIF(v_nama, ''), '(Draft belum lengkap)'),
        trim(COALESCE(v_item ->> 'part_no_merk', '')),
        v_asset_uuid,
        trim(COALESCE(v_item ->> 'mesin_unit', '')),
        COALESCE(NULLIF(trim(COALESCE(v_item ->> 'jenis_kebutuhan', '')), ''), 'Sparepart'),
        v_qty,
        COALESCE(NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), ''), 'Pcs'),
        v_prio,
        v_foto,
        '',
        trim(COALESCE(v_item ->> 'keterangan', ''))
      );
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'id', v_req_id,
    'request_code', v_req_code,
    'item_count', v_idx
  );
END;
$$;

-- 5. Perbarui `rpc_verify_new_item_pr` untuk status baru (`Diproses PR`, `Selesai`, dll.)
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
  v_norm_status text;
BEGIN
  IF NOT public.can_verify_new_item_pr() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin, Super Admin, atau Koordinator yang dapat memverifikasi permintaan barang baru.';
  END IF;

  v_norm_status := CASE p_status
    WHEN 'Diproses Admin' THEN 'Diproses PR'
    WHEN 'Sudah Diajukan PR' THEN 'Selesai'
    ELSE p_status
  END;

  IF v_norm_status NOT IN ('Menunggu Verifikasi', 'Diproses PR', 'Selesai', 'Ditolak') THEN
    RAISE EXCEPTION 'Status verifikasi tidak valid: %', p_status;
  END IF;

  IF COALESCE(p_coordinator_signature_path, '') LIKE '%..%' THEN
    RAISE EXCEPTION 'Path tanda tangan Koordinator tidak valid.';
  END IF;

  SELECT * INTO v_existing
  FROM public.new_item_purchase_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data permintaan barang baru tidak ditemukan.';
  END IF;

  v_final_sig_path := COALESCE(NULLIF(trim(COALESCE(p_coordinator_signature_path, '')), ''), v_existing.coordinator_signature_path);
  v_final_sig_url := COALESCE(NULLIF(trim(COALESCE(p_coordinator_signature_url, '')), ''), v_existing.coordinator_signature_url);

  UPDATE public.new_item_purchase_requests
  SET
    status = v_norm_status,
    coordinator_user_id = v_user_id,
    coordinator_name = trim(COALESCE(p_coordinator_name, '')),
    coordinator_signature_path = v_final_sig_path,
    coordinator_signature_url = v_final_sig_url,
    coordinator_signed_at = CASE
      WHEN v_final_sig_path <> '' OR v_final_sig_url <> '' THEN COALESCE(v_existing.coordinator_signed_at, now())
      ELSE v_existing.coordinator_signed_at
    END,
    verified_at = CASE
      WHEN v_norm_status IN ('Diproses PR', 'Selesai', 'Ditolak') THEN COALESCE(v_existing.verified_at, now())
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
    format('Status diperbarui menjadi "%s" oleh %s.', v_norm_status, COALESCE(NULLIF(trim(COALESCE(p_coordinator_name, '')), ''), 'Admin/Koordinator')),
    'gdk_new_item_pr',
    v_existing.request_code,
    CASE WHEN v_norm_status = 'Ditolak' THEN 'kritis' ELSE 'sukses' END,
    v_user_id
  );

  RETURN jsonb_build_object(
    'id', p_request_id,
    'request_code', v_existing.request_code,
    'status', v_norm_status
  );
END;
$$;

-- 6. RPC Link Item ke Master Sparepart Gudang setelah "+ Daftarkan ke Master Gudang"
CREATE OR REPLACE FUNCTION public.rpc_link_new_item_registered_sparepart(
  p_item_id uuid,
  p_sparepart_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.new_item_purchase_request_items%ROWTYPE;
  v_sp record;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mendaftarkan item ke Master Gudang.';
  END IF;

  SELECT * INTO v_item
  FROM public.new_item_purchase_request_items
  WHERE id = p_item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Baris item permintaan tidak ditemukan.';
  END IF;

  SELECT id, part_code, part_name INTO v_sp
  FROM public.master_spareparts
  WHERE id = p_sparepart_id;

  IF v_sp.id IS NULL THEN
    RAISE EXCEPTION 'Master sparepart hasil pendaftaran tidak ditemukan.';
  END IF;

  UPDATE public.new_item_purchase_request_items
  SET
    registered_sparepart_id = v_sp.id,
    registered_part_code = v_sp.part_code,
    registered_at = now(),
    updated_at = now()
  WHERE id = p_item_id;

  RETURN jsonb_build_object(
    'item_id', p_item_id,
    'sparepart_id', v_sp.id,
    'part_code', v_sp.part_code,
    'part_name', v_sp.part_name
  );
END;
$$;

-- 7. Perbarui `rpc_get_shift_drafts` agar menyertakan draft `new_item_pr` milik shift aktif
CREATE OR REPLACE FUNCTION public.rpc_get_shift_drafts(
  p_shift_code text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mon jsonb;
  v_act jsonb;
  v_pm jsonb;
  v_wo jsonb;
  v_new_pr jsonb;
BEGIN
  IF NOT public.is_authenticated_active() THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'module', 'monitoring',
    'title', format('Monitoring Suhu & Energi (%s)', to_char(COALESCE(operational_date, log_date), 'DD/MM/YYYY')),
    'operational_date', COALESCE(operational_date, log_date),
    'shift_code', COALESCE(shift_code, 'SHIFT_' || shift),
    'draft_payload', COALESCE(draft_payload, '{}'::jsonb),
    'updated_at', submitted_at
  ) ORDER BY COALESCE(operational_date, log_date) DESC), '[]'::jsonb)
  INTO v_mon
  FROM public.monitoring_logs
  WHERE status = 'DRAFT'
    AND COALESCE(shift_code, 'SHIFT_' || shift) = p_shift_code;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'module', 'activity',
    'title', format('Activity Log %s (%s)', COALESCE(activity_code, no_log::text), to_char(COALESCE(operational_date, tanggal), 'DD/MM/YYYY')),
    'operational_date', COALESCE(operational_date, tanggal),
    'shift_code', COALESCE(shift_code, 'SHIFT_' || shift),
    'draft_payload', COALESCE(draft_payload, '{}'::jsonb),
    'updated_at', updated_at
  ) ORDER BY COALESCE(operational_date, tanggal) DESC), '[]'::jsonb)
  INTO v_act
  FROM public.activity_logs
  WHERE status = 'DRAFT'
    AND COALESCE(shift_code, 'SHIFT_' || shift) = p_shift_code;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'module', 'pm',
    'title', format('Checksheet PM %s (%s)', mesin, to_char(COALESCE(operational_date, tanggal), 'DD/MM/YYYY')),
    'operational_date', COALESCE(operational_date, tanggal),
    'shift_code', COALESCE(shift_code, 'SHIFT_' || COALESCE(shift, 1)),
    'draft_payload', COALESCE(draft_payload, '{}'::jsonb),
    'updated_at', created_at
  ) ORDER BY COALESCE(operational_date, tanggal) DESC), '[]'::jsonb)
  INTO v_pm
  FROM public.pm_histories
  WHERE status = 'DRAFT'
    AND COALESCE(shift_code, 'SHIFT_' || COALESCE(shift, 1)) = p_shift_code;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'module', 'wo',
    'title', format('Work Order %s', wo_number),
    'operational_date', COALESCE(operational_date, (created_at AT TIME ZONE 'Asia/Jakarta')::date),
    'shift_code', COALESCE(shift_code, p_shift_code),
    'draft_payload', COALESCE(draft_payload, '{}'::jsonb),
    'updated_at', updated_at
  ) ORDER BY updated_at DESC), '[]'::jsonb)
  INTO v_wo
  FROM public.work_orders
  WHERE status = 'DRAFT'
    AND shift_code = p_shift_code;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'module', 'new_item_pr',
    'title', format('Permintaan Barang Baru %s (%s)', request_code, COALESCE(NULLIF(technician_name, ''), 'Teknisi')),
    'operational_date', COALESCE(operational_date, request_date),
    'shift_code', COALESCE(shift_code, 'SHIFT_' || shift),
    'draft_payload', COALESCE(draft_payload, '{}'::jsonb),
    'updated_at', updated_at
  ) ORDER BY updated_at DESC), '[]'::jsonb)
  INTO v_new_pr
  FROM public.new_item_purchase_requests
  WHERE status = 'DRAFT'
    AND COALESCE(shift_code, 'SHIFT_' || shift) = p_shift_code;

  RETURN COALESCE(v_mon, '[]'::jsonb)
    || COALESCE(v_act, '[]'::jsonb)
    || COALESCE(v_pm, '[]'::jsonb)
    || COALESCE(v_wo, '[]'::jsonb)
    || COALESCE(v_new_pr, '[]'::jsonb);
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_next_new_item_pr_draft_code(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_create_new_item_pr(date, integer, text, text, uuid, text, text, text, uuid, uuid, uuid, text, text, text, text, text, text, jsonb, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_save_new_item_pr_draft(date, integer, text, text, uuid, text, text, text, uuid, uuid, uuid, text, jsonb, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_link_new_item_registered_sparepart(uuid, uuid) TO authenticated;

COMMIT;
