-- ============================================================================
-- Migrasi: 20261238_fix_wo_fr13_create_and_target_shift.sql
-- Tujuan :
--   1. Memperbaiki bug kolom "created_by" -> "requested_by" pada
--      rpc_create_work_order_fr13 (tabel work_orders tidak memiliki created_by).
--   2. Memperbaiki bug CHECK constraint digital_signatures.jenis ('HeadDept' -> 'Head').
--   3. Menambahkan parameter p_target_shift (0 = Semua Shift [default], 1/2/3 = Khusus Shift)
--      agar WO muncul di menu WO semua teknisi kecuali dibatasi ke shift tertentu.
--   4. Untuk Admin & Super Admin, WO baru otomatis berstatus 'Open' (auto-approved)
--      meski penugasan teknisi di-skip, sehingga langsung muncul di daftar WO Teknisi.
-- ============================================================================

DROP FUNCTION IF EXISTS public.rpc_create_work_order_fr13(
  uuid, text, text, text, text, text, date, text, date, text, integer, jsonb, jsonb, uuid, jsonb, jsonb
);

DROP FUNCTION IF EXISTS public.rpc_create_work_order_fr13(
  uuid, text, text, text, text, text, date, text, date, text, integer, jsonb, jsonb, uuid, jsonb, jsonb, integer
);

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
  p_template_snapshot jsonb DEFAULT NULL,
  p_target_shift integer DEFAULT 0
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
  v_target_shift integer := COALESCE(p_target_shift, 0);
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

  IF v_target_shift NOT IN (0, 1, 2, 3) THEN
    RAISE EXCEPTION 'Target shift tidak valid: % (harus 0=Semua Shift, 1, 2, atau 3).', v_target_shift;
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
  END IF;

  -- Admin & Super Admin langsung auto-approve menjadi 'Open' agar langsung muncul di menu WO Teknisi
  -- (termasuk saat penugasan teknisi di-skip)
  IF public.is_admin_or_super() THEN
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
    v_target_shift,
    v_user.id,
    CASE WHEN v_status = 'Open' THEN v_user.id ELSE NULL END,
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
          WHEN 'head_dept' THEN 'Head'
          WHEN 'koor_mtc' THEN 'Admin'
          ELSE NULL
        END;
        IF v_sig_jenis IS NOT NULL THEN
          INSERT INTO public.digital_signatures (
            modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
          ) VALUES (
            'WO',
            v_wo_num,
            v_wo_id,
            v_sig_jenis,
            COALESCE(NULLIF(trim(v_sig_obj ->> 'name'), ''), COALESCE(v_user.full_name, 'User')),
            v_user.id,
            COALESCE(NULLIF(trim(v_sig_obj ->> 'storage_path'), ''), trim(v_sig_obj ->> 'signature_url'))
          );
        END IF;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    CASE
      WHEN v_status = 'Open' THEN '["super_admin","admin","teknisi"]'::jsonb
      ELSE '["super_admin","admin"]'::jsonb
    END,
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
    'status', v_status,
    'target_shift', v_target_shift
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_create_work_order_fr13(
  uuid, text, text, text, text, text, date, text, date, text, integer, jsonb, jsonb, uuid, jsonb, jsonb, integer
) TO authenticated;

NOTIFY pgrst, 'reload schema';
