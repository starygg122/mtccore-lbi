-- ============================================================================
-- Migrasi: Master Tanda Tangan Terpusat, Template Form WO Dinamis (FR.PMT.13),
-- Foto Auto-Collapse, Multi-Teknisi TTD, & Tracking Outstanding Pending TTD
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabel Terpusat Master Tanda Tangan (`public.master_signatures`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.master_signatures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  department text NOT NULL DEFAULT '',
  role_category text NOT NULL CHECK (
    role_category IN (
      'Pemohon',
      'Head Dept',
      'Teknisi',
      'QC',
      'User',
      'Koor Maintenance'
    )
  ),
  signature_url text NOT NULL,
  storage_path text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_master_signatures_role_active
  ON public.master_signatures (role_category, is_active);
CREATE INDEX IF NOT EXISTS idx_master_signatures_dept
  ON public.master_signatures (department);
CREATE INDEX IF NOT EXISTS idx_master_signatures_name
  ON public.master_signatures (full_name);

ALTER TABLE public.master_signatures ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS master_signatures_select_auth ON public.master_signatures;
CREATE POLICY master_signatures_select_auth
  ON public.master_signatures
  FOR SELECT
  USING (public.is_authenticated_active());

DROP POLICY IF EXISTS master_signatures_insert_admin ON public.master_signatures;
CREATE POLICY master_signatures_insert_admin
  ON public.master_signatures
  FOR INSERT
  WITH CHECK (public.is_admin_or_super());

DROP POLICY IF EXISTS master_signatures_update_admin ON public.master_signatures;
CREATE POLICY master_signatures_update_admin
  ON public.master_signatures
  FOR UPDATE
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

DROP POLICY IF EXISTS master_signatures_delete_admin ON public.master_signatures;
CREATE POLICY master_signatures_delete_admin
  ON public.master_signatures
  FOR DELETE
  USING (public.is_admin_or_super());

-- ----------------------------------------------------------------------------
-- 2. Tabel Template Form WO Dinamis (`public.wo_form_templates`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.wo_form_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_code text NOT NULL UNIQUE DEFAULT 'FR.PMT.13',
  doc_number text NOT NULL DEFAULT 'FR.PMT.13',
  revision text NOT NULL DEFAULT '01 (05-08-2025)',
  title text NOT NULL DEFAULT 'WORK ORDER & HYGIENE CLEARENCE CHECKLIST',
  hygiene_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  request_signature_slots jsonb NOT NULL DEFAULT '[]'::jsonb,
  handover_signature_slots jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.wo_form_templates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wo_form_templates_select_auth ON public.wo_form_templates;
CREATE POLICY wo_form_templates_select_auth
  ON public.wo_form_templates
  FOR SELECT
  USING (public.is_authenticated_active());

DROP POLICY IF EXISTS wo_form_templates_insert_admin ON public.wo_form_templates;
CREATE POLICY wo_form_templates_insert_admin
  ON public.wo_form_templates
  FOR INSERT
  WITH CHECK (public.is_admin_or_super());

DROP POLICY IF EXISTS wo_form_templates_update_admin ON public.wo_form_templates;
CREATE POLICY wo_form_templates_update_admin
  ON public.wo_form_templates
  FOR UPDATE
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

DROP POLICY IF EXISTS wo_form_templates_delete_admin ON public.wo_form_templates;
CREATE POLICY wo_form_templates_delete_admin
  ON public.wo_form_templates
  FOR DELETE
  USING (public.is_admin_or_super());

-- Seed Template Default FR.PMT.13
INSERT INTO public.wo_form_templates (
  template_code,
  doc_number,
  revision,
  title,
  hygiene_items,
  request_signature_slots,
  handover_signature_slots,
  is_active,
  version
)
VALUES (
  'FR.PMT.13',
  'FR.PMT.13',
  '01 (05-08-2025)',
  'WORK ORDER & HYGIENE CLEARENCE CHECKLIST',
  '[
    {"id":"hasil_kerja","label":"Hasil kerja :","default_value":"yes","order":1,"separated":true},
    {"id":"kondisi_alat","label":"Kondisi alat setelah diperbaiki :","default_value":"yes","order":2},
    {"id":"debu_tertinggal","label":"Adakah debu tertinggal","default_value":"no","order":3},
    {"id":"oli_tertinggal","label":"Adakah oli tertinggal","default_value":"no","order":4},
    {"id":"chemical_tertinggal","label":"Adakah chemical tertinggal","default_value":"no","order":5},
    {"id":"sparepart_tertinggal","label":"Adakah spare part tertinggal","default_value":"no","order":6},
    {"id":"peralatan_tertinggal","label":"Peralatan tertinggal","default_value":"no","order":7},
    {"id":"tempat_berantakan","label":"Tempat kerja berantakan","default_value":"no","order":8}
  ]'::jsonb,
  '[
    {"key":"pemohon","label":"Divisi Pemohon","role_category":"Pemohon","required":true,"allow_skip":false,"multi":false,"show_dept_sublabel":true,"order":1},
    {"key":"head_dept","label":"Head Dept","role_category":"Head Dept","required":false,"allow_skip":true,"multi":false,"order":2},
    {"key":"koor_mtc","label":"Maintenance","role_category":"Koor Maintenance","required":false,"allow_skip":true,"multi":false,"order":3}
  ]'::jsonb,
  '[
    {"key":"teknisi","label":"Teknisi","role_category":"Teknisi","required":true,"allow_skip":false,"multi":true,"max_signers":3,"order":1},
    {"key":"qc","label":"QC","role_category":"QC","required":false,"allow_skip":true,"multi":false,"order":2},
    {"key":"user","label":"User","role_category":"User","required":false,"allow_skip":true,"multi":false,"order":3},
    {"key":"koor_mtc","label":"Koor Maintenance","role_category":"Koor Maintenance","required":false,"allow_skip":true,"multi":false,"order":4}
  ]'::jsonb,
  true,
  1
)
ON CONFLICT (template_code) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. Penyesuaian Kolom `public.work_orders` untuk FR.PMT.13 & Snapshot Template
-- ----------------------------------------------------------------------------
ALTER TABLE public.work_orders
  ADD COLUMN IF NOT EXISTS request_date date,
  ADD COLUMN IF NOT EXISTS request_time text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS request_shift integer,
  ADD COLUMN IF NOT EXISTS request_photos jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS execution_date date,
  ADD COLUMN IF NOT EXISTS execution_team text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS execution_photos jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS hygiene_checklist jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS request_signatures jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS handover_signatures jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS koor_mtc_status text NOT NULL DEFAULT 'Pending',
  ADD COLUMN IF NOT EXISTS koor_mtc_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS outstanding_shift integer,
  ADD COLUMN IF NOT EXISTS template_snapshot jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.work_orders'::regclass
      AND conname = 'work_orders_koor_mtc_status_check'
  ) THEN
    ALTER TABLE public.work_orders
      ADD CONSTRAINT work_orders_koor_mtc_status_check
      CHECK (koor_mtc_status IN ('Pending', 'Signed', 'N/A'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_work_orders_outstanding_shift
  ON public.work_orders (outstanding_shift, status)
  WHERE status = 'Kurang TTD';

-- ----------------------------------------------------------------------------
-- 4. Pastikan Bucket Storage `cmms-signatures` & `cmms-attachments` Tersedia
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('cmms-signatures', 'cmms-signatures', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO storage.buckets (id, name, public)
VALUES ('cmms-attachments', 'cmms-attachments', true)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 5. RPC Atomik: Buat Work Order FR.PMT.13 Lengkap dengan Snapshot Template
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_create_work_order_fr13(
  p_asset_id uuid DEFAULT NULL,
  p_objek_non_mesin text DEFAULT '',
  p_departemen text DEFAULT 'Produksi',
  p_lokasi_wo text DEFAULT '',
  p_priority text DEFAULT 'Medium',
  p_problem_description text DEFAULT '',
  p_target_selesai date DEFAULT NULL,
  p_sumber text DEFAULT 'Manual',
  p_request_date date DEFAULT NULL,
  p_request_time text DEFAULT '',
  p_request_shift integer DEFAULT NULL,
  p_request_photos jsonb DEFAULT '[]'::jsonb,
  p_request_signatures jsonb DEFAULT '{}'::jsonb,
  p_assigned_technician_id uuid DEFAULT NULL,
  p_multi_pic jsonb DEFAULT '[]'::jsonb,
  p_template_snapshot jsonb DEFAULT NULL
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
  v_first_photo jsonb;
  v_foto_path text := '';
  v_foto_url text := '';
  v_snapshot jsonb := p_template_snapshot;
  v_tpl record;
  v_sig_key text;
  v_sig_obj jsonb;
  v_sig_jenis text;
  v_req_date date := COALESCE(p_request_date, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_req_time text := COALESCE(NULLIF(trim(p_request_time), ''), to_char(now() AT TIME ZONE 'Asia/Jakarta', 'HH24:MI'));
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: role Anda tidak memiliki izin membuat Work Order.';
  END IF;

  IF length(trim(COALESCE(p_problem_description, ''))) < 3 THEN
    RAISE EXCEPTION 'Uraian kerusakan / keluhan wajib diisi minimal 3 karakter.';
  END IF;

  IF p_priority NOT IN ('Low', 'Medium', 'High', 'Critical') THEN
    RAISE EXCEPTION 'Prioritas WO tidak valid: %', p_priority;
  END IF;

  SELECT id, full_name, role INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  IF v_user.id IS NULL THEN
    SELECT id, full_name, role INTO v_user
    FROM public.users
    WHERE id = public.get_current_app_user_id()
    LIMIT 1;
  END IF;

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
  ELSIF public.is_admin_or_super() AND jsonb_array_length(COALESCE(p_multi_pic, '[]'::jsonb)) > 0 THEN
    v_status := 'Open';
  END IF;

  -- Ambil foto pertama dari request_photos untuk kompatibilitas foto_before_url
  IF jsonb_typeof(COALESCE(p_request_photos, '[]'::jsonb)) = 'array'
     AND jsonb_array_length(COALESCE(p_request_photos, '[]'::jsonb)) > 0 THEN
    v_first_photo := p_request_photos -> 0;
    v_foto_path := COALESCE(v_first_photo ->> 'path', '');
    v_foto_url := COALESCE(v_first_photo ->> 'url', '');
  END IF;

  -- Snapshot template aktif jika belum dikirim klien
  IF v_snapshot IS NULL THEN
    SELECT doc_number, revision, title, hygiene_items, request_signature_slots, handover_signature_slots, version
    INTO v_tpl
    FROM public.wo_form_templates
    WHERE template_code = 'FR.PMT.13' AND is_active = true
    LIMIT 1;

    IF v_tpl.doc_number IS NOT NULL THEN
      v_snapshot := jsonb_build_object(
        'doc_number', v_tpl.doc_number,
        'revision', v_tpl.revision,
        'title', v_tpl.title,
        'hygiene_items', v_tpl.hygiene_items,
        'request_signature_slots', v_tpl.request_signature_slots,
        'handover_signature_slots', v_tpl.handover_signature_slots,
        'version', v_tpl.version
      );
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
    target_selesai,
    assigned_technician_id,
    multi_pic,
    foto_before_path,
    foto_before_url,
    request_date,
    request_time,
    request_shift,
    request_photos,
    request_signatures,
    template_snapshot,
    target_shift,
    created_by,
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
    p_target_selesai,
    p_assigned_technician_id,
    COALESCE(p_multi_pic, '[]'::jsonb),
    v_foto_path,
    v_foto_url,
    v_req_date,
    v_req_time,
    p_request_shift,
    COALESCE(p_request_photos, '[]'::jsonb),
    COALESCE(p_request_signatures, '{}'::jsonb),
    v_snapshot,
    COALESCE(p_request_shift, 0),
    v_user.id,
    CASE WHEN v_status = 'Open' THEN now() ELSE NULL END
  )
  RETURNING id INTO v_wo_id;

  -- Simpan juga jejak ke digital_signatures untuk kompatibilitas modul lama
  IF jsonb_typeof(COALESCE(p_request_signatures, '{}'::jsonb)) = 'object' THEN
    FOR v_sig_key, v_sig_obj IN SELECT * FROM jsonb_each(p_request_signatures)
    LOOP
      IF COALESCE(NULLIF(trim(v_sig_obj ->> 'signature_url'), ''), NULLIF(trim(v_sig_obj ->> 'storage_path'), '')) IS NOT NULL THEN
        v_sig_jenis := CASE v_sig_key
          WHEN 'pemohon' THEN 'Pemohon'
          WHEN 'head_dept' THEN 'HeadDept'
          WHEN 'koor_mtc' THEN 'Admin'
          ELSE v_sig_key
        END;
        INSERT INTO public.digital_signatures (
          modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
        ) VALUES (
          'WO',
          v_wo_num,
          v_wo_id,
          v_sig_jenis,
          COALESCE(NULLIF(trim(v_sig_obj ->> 'name'), ''), v_user.full_name),
          v_user.id,
          COALESCE(NULLIF(trim(v_sig_obj ->> 'storage_path'), ''), trim(v_sig_obj ->> 'signature_url'))
        );
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin"]'::jsonb,
    format('WO Baru %s (%s)', v_wo_num, p_priority),
    format('%s — %s', COALESCE(NULLIF(trim(p_departemen), ''), 'Produksi'), left(trim(p_problem_description), 120)),
    'wo_list',
    v_wo_num,
    CASE WHEN p_priority IN ('High', 'Critical') THEN 'kritis' ELSE 'info' END,
    v_user.id
  );

  RETURN jsonb_build_object(
    'id', v_wo_id,
    'wo_number', v_wo_num,
    'status', v_status
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. RPC Atomik: Penyelesaian WO FR.PMT.13 (6 Foto, Hygiene, Multi-TTD, Skip)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_complete_wo_fr13(
  p_wo_id uuid,
  p_action_taken text,
  p_penyebab text DEFAULT '',
  p_detail_penyebab text DEFAULT '',
  p_rca text DEFAULT '',
  p_downtime_override integer DEFAULT NULL,
  p_execution_date date DEFAULT NULL,
  p_execution_team text DEFAULT '',
  p_execution_photos jsonb DEFAULT '[]'::jsonb,
  p_hygiene_checklist jsonb DEFAULT '[]'::jsonb,
  p_parts jsonb DEFAULT '[]'::jsonb,
  p_handover_signatures jsonb DEFAULT '{}'::jsonb,
  p_outstanding_shift integer DEFAULT NULL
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
  v_uom_res record;
  v_qty numeric;
  v_qty_base numeric;
  v_tx_id uuid;
  v_first_part_id uuid := NULL;
  v_first_part_qty numeric := 0;
  v_tek_signers jsonb;
  v_tek_elem jsonb;
  v_tek_idx integer := 0;
  v_qc_obj jsonb;
  v_user_obj jsonb;
  v_koor_obj jsonb;
  v_qc_status text := 'Pending';
  v_user_status text := 'Pending';
  v_koor_status text := 'Pending';
  v_qc_done boolean := false;
  v_user_done boolean := false;
  v_koor_done boolean := false;
  v_next_status text;
  v_first_before jsonb;
  v_first_after jsonb;
  v_foto_before_path text := '';
  v_foto_before_url text := '';
  v_foto_after_path text := '';
  v_foto_after_url text := '';
  v_exec_date date := COALESCE(p_execution_date, (v_now AT TIME ZONE 'Asia/Jakarta')::date);
  v_out_shift integer := p_outstanding_shift;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk menyelesaikan WO.';
  END IF;

  IF length(trim(COALESCE(p_action_taken, ''))) < 3 THEN
    RAISE EXCEPTION 'Uraian penyelesaian wajib diisi minimal 3 karakter.';
  END IF;

  SELECT id, full_name INTO v_actor
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  IF v_actor.id IS NULL THEN
    SELECT id, full_name INTO v_actor
    FROM public.users
    WHERE id = public.get_current_app_user_id()
    LIMIT 1;
  END IF;

  SELECT * INTO v_wo
  FROM public.work_orders
  WHERE id = p_wo_id
  FOR UPDATE;

  IF v_wo.id IS NULL THEN
    RAISE EXCEPTION 'Work Order tidak ditemukan.';
  END IF;

  IF v_wo.status NOT IN ('Open', 'In Progress', 'Waiting Part', 'Kurang TTD', 'Approval') THEN
    RAISE EXCEPTION 'WO % berstatus "%", tidak bisa diselesaikan.', v_wo.wo_number, v_wo.status;
  END IF;

  -- Validasi TTD Teknisi wajib minimal 1 orang
  v_tek_signers := COALESCE(p_handover_signatures -> 'teknisi' -> 'signers', '[]'::jsonb);
  IF jsonb_typeof(v_tek_signers) <> 'array' OR jsonb_array_length(v_tek_signers) < 1 THEN
    RAISE EXCEPTION 'Tanda tangan Teknisi (minimal 1 orang) WAJIB diisi sebelum menyimpan penyelesaian WO.';
  END IF;

  -- Hitung durasi kerja & tunggu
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

  -- Potong stok sparepart secara atomik (multi-UOM)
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

    SELECT * INTO v_uom_res
    FROM public.fn_resolve_sparepart_uom_factor(
      v_sp.id,
      NULLIF(trim(COALESCE(v_part_elem ->> 'uom_id', '')), '')::uuid,
      NULLIF(trim(COALESCE(v_part_elem ->> 'satuan', v_part_elem ->> 'unit', '')), '')
    );

    v_qty_base := ROUND(v_qty * v_uom_res.conversion_factor, 4);

    v_tx_id := public.fn_deduct_sparepart_stock(
      v_sp.id,
      v_qty,
      v_wo.id,
      v_wo.wo_number,
      'WO',
      v_wo.lokasi_wo,
      v_actor.full_name,
      format('Pemakaian WO %s', v_wo.wo_number),
      v_actor.id,
      v_uom_res.kode_satuan,
      v_uom_res.uom_id
    );

    INSERT INTO public.work_order_parts (
      work_order_id, sparepart_id, part_code, part_name,
      unit, uom_id, conversion_factor, qty_base, qty, unit_price, tx_id, created_by
    ) VALUES (
      v_wo.id, v_sp.id, v_sp.part_code, v_sp.part_name,
      v_uom_res.kode_satuan, v_uom_res.uom_id, v_uom_res.conversion_factor, v_qty_base,
      v_qty, ROUND(COALESCE(v_sp.unit_price, 0) * v_uom_res.conversion_factor, 2), v_tx_id, v_actor.id
    );

    IF v_first_part_id IS NULL THEN
      v_first_part_id := v_sp.id;
      v_first_part_qty := v_qty_base;
    END IF;
  END LOOP;

  -- Sinkronisasi TTD Teknisi ke digital_signatures
  DELETE FROM public.digital_signatures
  WHERE modul = 'WO' AND ref_uuid = v_wo.id AND jenis IN ('Teknisi1', 'Teknisi2', 'Teknisi3', 'QC', 'User', 'SPV');

  FOR v_tek_elem IN SELECT * FROM jsonb_array_elements(v_tek_signers)
  LOOP
    v_tek_idx := v_tek_idx + 1;
    IF v_tek_idx > 3 THEN EXIT; END IF;
    IF COALESCE(NULLIF(trim(v_tek_elem ->> 'signature_url'), ''), NULLIF(trim(v_tek_elem ->> 'storage_path'), '')) IS NULL THEN
      RAISE EXCEPTION 'Tanda tangan Teknisi #% belum memiliki gambar TTD.', v_tek_idx;
    END IF;
    INSERT INTO public.digital_signatures (
      modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
    ) VALUES (
      'WO',
      v_wo.wo_number,
      v_wo.id,
      'Teknisi' || v_tek_idx::text,
      COALESCE(NULLIF(trim(v_tek_elem ->> 'name'), ''), v_actor.full_name),
      v_actor.id,
      COALESCE(NULLIF(trim(v_tek_elem ->> 'storage_path'), ''), trim(v_tek_elem ->> 'signature_url'))
    );
  END LOOP;

  -- Cek status QC, User, Koor Maintenance
  v_qc_obj := COALESCE(p_handover_signatures -> 'qc', '{}'::jsonb);
  v_user_obj := COALESCE(p_handover_signatures -> 'user', '{}'::jsonb);
  v_koor_obj := COALESCE(p_handover_signatures -> 'koor_mtc', '{}'::jsonb);

  IF (v_qc_obj ->> 'status') = 'N/A' THEN
    v_qc_status := 'N/A';
    v_qc_done := true;
  ELSIF COALESCE(NULLIF(trim(v_qc_obj ->> 'signature_url'), ''), NULLIF(trim(v_qc_obj ->> 'storage_path'), '')) IS NOT NULL THEN
    v_qc_status := 'Signed';
    v_qc_done := true;
    INSERT INTO public.digital_signatures (
      modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
    ) VALUES (
      'WO', v_wo.wo_number, v_wo.id, 'QC',
      COALESCE(NULLIF(trim(v_qc_obj ->> 'name'), ''), 'QC'),
      v_actor.id,
      COALESCE(NULLIF(trim(v_qc_obj ->> 'storage_path'), ''), trim(v_qc_obj ->> 'signature_url'))
    );
  END IF;

  IF (v_user_obj ->> 'status') = 'N/A' THEN
    v_user_status := 'N/A';
    v_user_done := true;
  ELSIF COALESCE(NULLIF(trim(v_user_obj ->> 'signature_url'), ''), NULLIF(trim(v_user_obj ->> 'storage_path'), '')) IS NOT NULL THEN
    v_user_status := 'Signed';
    v_user_done := true;
    INSERT INTO public.digital_signatures (
      modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
    ) VALUES (
      'WO', v_wo.wo_number, v_wo.id, 'User',
      COALESCE(NULLIF(trim(v_user_obj ->> 'name'), ''), 'User'),
      v_actor.id,
      COALESCE(NULLIF(trim(v_user_obj ->> 'storage_path'), ''), trim(v_user_obj ->> 'signature_url'))
    );
  END IF;

  IF (v_koor_obj ->> 'status') = 'N/A' THEN
    v_koor_status := 'N/A';
    v_koor_done := true;
  ELSIF COALESCE(NULLIF(trim(v_koor_obj ->> 'signature_url'), ''), NULLIF(trim(v_koor_obj ->> 'storage_path'), '')) IS NOT NULL THEN
    v_koor_status := 'Signed';
    v_koor_done := true;
    INSERT INTO public.digital_signatures (
      modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
    ) VALUES (
      'WO', v_wo.wo_number, v_wo.id, 'SPV',
      COALESCE(NULLIF(trim(v_koor_obj ->> 'name'), ''), 'Koor Maintenance'),
      v_actor.id,
      COALESCE(NULLIF(trim(v_koor_obj ->> 'storage_path'), ''), trim(v_koor_obj ->> 'signature_url'))
    );
  END IF;

  -- Jika semua TTD serah terima lengkap -> Verified (Completed / Closed); jika ada yg di-skip -> Kurang TTD (Outstanding Pending TTD)
  IF v_qc_done AND v_user_done AND v_koor_done THEN
    v_next_status := 'Verified';
    v_out_shift := NULL;
  ELSE
    v_next_status := 'Kurang TTD';
    v_out_shift := COALESCE(p_outstanding_shift, v_wo.outstanding_shift, v_wo.target_shift, v_wo.request_shift, 1);
  END IF;

  -- Ekstrak foto before_1 & after_1 untuk kompatibilitas kolom legacy
  SELECT elem INTO v_first_before
  FROM jsonb_array_elements(COALESCE(p_execution_photos, '[]'::jsonb)) elem
  WHERE (elem ->> 'slot') IN ('before_1', 'before_2') AND COALESCE(elem ->> 'url', '') <> ''
  LIMIT 1;

  SELECT elem INTO v_first_after
  FROM jsonb_array_elements(COALESCE(p_execution_photos, '[]'::jsonb)) elem
  WHERE (elem ->> 'slot') IN ('after_1', 'after_2') AND COALESCE(elem ->> 'url', '') <> ''
  LIMIT 1;

  v_foto_before_path := COALESCE(v_first_before ->> 'path', '');
  v_foto_before_url := COALESCE(v_first_before ->> 'url', '');
  v_foto_after_path := COALESCE(v_first_after ->> 'path', '');
  v_foto_after_url := COALESCE(v_first_after ->> 'url', '');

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
      execution_date = v_exec_date,
      execution_team = trim(COALESCE(p_execution_team, '')),
      execution_photos = COALESCE(p_execution_photos, '[]'::jsonb),
      hygiene_checklist = COALESCE(p_hygiene_checklist, '[]'::jsonb),
      handover_signatures = COALESCE(p_handover_signatures, '{}'::jsonb),
      foto_before_path = CASE WHEN v_foto_before_path <> '' THEN v_foto_before_path ELSE foto_before_path END,
      foto_before_url = CASE WHEN v_foto_before_url <> '' THEN v_foto_before_url ELSE foto_before_url END,
      foto_after_path = CASE WHEN v_foto_after_path <> '' THEN v_foto_after_path ELSE foto_after_path END,
      foto_after_url = CASE WHEN v_foto_after_url <> '' THEN v_foto_after_url ELSE foto_after_url END,
      qc_status = v_qc_status,
      qc_name = COALESCE(NULLIF(trim(v_qc_obj ->> 'name'), ''), qc_name),
      user_status = v_user_status,
      user_name = COALESCE(NULLIF(trim(v_user_obj ->> 'name'), ''), user_name),
      koor_mtc_status = v_koor_status,
      koor_mtc_name = COALESCE(NULLIF(trim(v_koor_obj ->> 'name'), ''), koor_mtc_name),
      outstanding_shift = v_out_shift,
      target_shift = CASE WHEN v_out_shift IS NOT NULL THEN v_out_shift ELSE target_shift END,
      sparepart_id = COALESCE(sparepart_id, v_first_part_id),
      sparepart_qty = CASE WHEN sparepart_qty > 0 THEN sparepart_qty ELSE v_first_part_qty END,
      completed_at = COALESCE(completed_at, v_now),
      verified_at = CASE WHEN v_next_status = 'Verified' THEN COALESCE(verified_at, v_now) ELSE verified_at END,
      verified_by = CASE WHEN v_next_status = 'Verified' THEN COALESCE(verified_by, v_actor.id) ELSE verified_by END,
      updated_at = v_now
  WHERE id = v_wo.id;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin"]'::jsonb,
    format('WO %s • %s', v_wo.wo_number, CASE WHEN v_next_status = 'Verified' THEN 'Completed / Closed' ELSE 'Outstanding Pending TTD' END),
    format('Diselesaikan oleh %s (%s).', v_actor.full_name, COALESCE(NULLIF(trim(p_execution_team), ''), 'Tim MTC')),
    'wo_list',
    v_wo.wo_number,
    CASE WHEN v_next_status = 'Verified' THEN 'sukses' ELSE 'waspada' END,
    v_actor.id
  );

  RETURN jsonb_build_object(
    'wo_number', v_wo.wo_number,
    'status', v_next_status,
    'outstanding_shift', v_out_shift,
    'menit_kerja', v_final_kerja,
    'menit_tunggu', v_final_tunggu
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. RPC Atomik: Lengkapi TTD Menyusul dari Outstanding WO
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_complete_wo_pending_signatures(
  p_wo_id uuid,
  p_handover_signatures jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor record;
  v_wo record;
  v_merged jsonb;
  v_qc_obj jsonb;
  v_user_obj jsonb;
  v_koor_obj jsonb;
  v_qc_status text := 'Pending';
  v_user_status text := 'Pending';
  v_koor_status text := 'Pending';
  v_qc_done boolean := false;
  v_user_done boolean := false;
  v_koor_done boolean := false;
  v_next_status text;
  v_now timestamptz := now();
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk melengkapi TTD Work Order.';
  END IF;

  SELECT id, full_name INTO v_actor
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  IF v_actor.id IS NULL THEN
    SELECT id, full_name INTO v_actor
    FROM public.users
    WHERE id = public.get_current_app_user_id()
    LIMIT 1;
  END IF;

  SELECT * INTO v_wo
  FROM public.work_orders
  WHERE id = p_wo_id
  FOR UPDATE;

  IF v_wo.id IS NULL THEN
    RAISE EXCEPTION 'Work Order tidak ditemukan.';
  END IF;

  IF v_wo.status NOT IN ('Kurang TTD', 'Done') AND NOT (v_wo.status = 'Verified' AND public.is_admin_or_super()) THEN
    RAISE EXCEPTION 'TTD menyusul hanya dapat dilengkapi untuk WO berstatus Kurang TTD / Done (saat ini: %).', v_wo.status;
  END IF;

  v_merged := COALESCE(v_wo.handover_signatures, '{}'::jsonb) || COALESCE(p_handover_signatures, '{}'::jsonb);

  v_qc_obj := COALESCE(v_merged -> 'qc', '{}'::jsonb);
  v_user_obj := COALESCE(v_merged -> 'user', '{}'::jsonb);
  v_koor_obj := COALESCE(v_merged -> 'koor_mtc', '{}'::jsonb);

  DELETE FROM public.digital_signatures
  WHERE modul = 'WO' AND ref_uuid = v_wo.id AND jenis IN ('QC', 'User', 'SPV');

  IF (v_qc_obj ->> 'status') = 'N/A' THEN
    v_qc_status := 'N/A';
    v_qc_done := true;
  ELSIF COALESCE(NULLIF(trim(v_qc_obj ->> 'signature_url'), ''), NULLIF(trim(v_qc_obj ->> 'storage_path'), '')) IS NOT NULL THEN
    v_qc_status := 'Signed';
    v_qc_done := true;
    INSERT INTO public.digital_signatures (
      modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
    ) VALUES (
      'WO', v_wo.wo_number, v_wo.id, 'QC',
      COALESCE(NULLIF(trim(v_qc_obj ->> 'name'), ''), 'QC'),
      v_actor.id,
      COALESCE(NULLIF(trim(v_qc_obj ->> 'storage_path'), ''), trim(v_qc_obj ->> 'signature_url'))
    );
  END IF;

  IF (v_user_obj ->> 'status') = 'N/A' THEN
    v_user_status := 'N/A';
    v_user_done := true;
  ELSIF COALESCE(NULLIF(trim(v_user_obj ->> 'signature_url'), ''), NULLIF(trim(v_user_obj ->> 'storage_path'), '')) IS NOT NULL THEN
    v_user_status := 'Signed';
    v_user_done := true;
    INSERT INTO public.digital_signatures (
      modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
    ) VALUES (
      'WO', v_wo.wo_number, v_wo.id, 'User',
      COALESCE(NULLIF(trim(v_user_obj ->> 'name'), ''), 'User'),
      v_actor.id,
      COALESCE(NULLIF(trim(v_user_obj ->> 'storage_path'), ''), trim(v_user_obj ->> 'signature_url'))
    );
  END IF;

  IF (v_koor_obj ->> 'status') = 'N/A' THEN
    v_koor_status := 'N/A';
    v_koor_done := true;
  ELSIF COALESCE(NULLIF(trim(v_koor_obj ->> 'signature_url'), ''), NULLIF(trim(v_koor_obj ->> 'storage_path'), '')) IS NOT NULL THEN
    v_koor_status := 'Signed';
    v_koor_done := true;
    INSERT INTO public.digital_signatures (
      modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
    ) VALUES (
      'WO', v_wo.wo_number, v_wo.id, 'SPV',
      COALESCE(NULLIF(trim(v_koor_obj ->> 'name'), ''), 'Koor Maintenance'),
      v_actor.id,
      COALESCE(NULLIF(trim(v_koor_obj ->> 'storage_path'), ''), trim(v_koor_obj ->> 'signature_url'))
    );
  END IF;

  IF v_qc_done AND v_user_done AND v_koor_done THEN
    v_next_status := 'Verified';
  ELSE
    v_next_status := 'Kurang TTD';
  END IF;

  UPDATE public.work_orders
  SET status = v_next_status,
      handover_signatures = v_merged,
      qc_status = v_qc_status,
      qc_name = COALESCE(NULLIF(trim(v_qc_obj ->> 'name'), ''), qc_name),
      user_status = v_user_status,
      user_name = COALESCE(NULLIF(trim(v_user_obj ->> 'name'), ''), user_name),
      koor_mtc_status = v_koor_status,
      koor_mtc_name = COALESCE(NULLIF(trim(v_koor_obj ->> 'name'), ''), koor_mtc_name),
      outstanding_shift = CASE WHEN v_next_status = 'Verified' THEN NULL ELSE outstanding_shift END,
      verified_at = CASE WHEN v_next_status = 'Verified' THEN COALESCE(verified_at, v_now) ELSE verified_at END,
      verified_by = CASE WHEN v_next_status = 'Verified' THEN COALESCE(verified_by, v_actor.id) ELSE verified_by END,
      updated_at = v_now
  WHERE id = v_wo.id;

  RETURN jsonb_build_object(
    'wo_number', v_wo.wo_number,
    'status', v_next_status,
    'qc_status', v_qc_status,
    'user_status', v_user_status,
    'koor_mtc_status', v_koor_status
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_create_work_order_fr13 TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_complete_wo_fr13 TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_complete_wo_pending_signatures TO authenticated;

-- Aktifkan Realtime untuk tabel baru jika publikasi tersedia
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.master_signatures;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.wo_form_templates;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
