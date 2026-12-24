-- ============================================================================
-- MTCCore LBI — Upgrade Fitur Copy Daftar Item PM Antar Mesin (Single & Batch)
-- Mendukung:
--   - Tarik dari 1 mesin sumber ke 1 mesin tujuan (Pull)
--   - Salin dari 1 mesin sumber ke banyak mesin kembar sekaligus (Batch Push)
--   - Seleksi item parsial (source_item_ids)
--   - Mode 'merge' (append di bawah urutan lama) & 'replace' (timpa item lama)
--   - Opsi opsional aktifkan `pm_items_enabled = true` pada mesin tujuan
--   - UUID baru + kode PMC baru + urutan 1..N rapi (tidak merusak History PM)
-- Idempoten & aman dijalankan berulang di Supabase.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_copy_pm_checklist_items_batch(
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_src_asset_id uuid := NULL;
  v_src_kunci text := '';
  v_src_freq_raw text := 'ALL';
  v_src_freq_norm text := NULL;
  v_tgt_freq_raw text := 'SAME';
  v_tgt_freq_norm text := NULL;
  v_mode text := 'merge';
  v_enable_targets boolean := false;
  v_selected_ids uuid[] := NULL;
  v_targets jsonb;
  v_target jsonb;
  v_tgt_asset_id uuid;
  v_tgt_plan_id uuid;
  v_tgt_kunci text;
  v_tgt_asset record;
  v_tgt_plan record;
  v_src_items jsonb := '[]'::jsonb;
  v_src_item jsonb;
  v_src_count integer := 0;
  v_dest_freq text;
  v_affected_freqs text[];
  v_base_urutan integer;
  v_next_seq integer;
  v_kode text;
  v_inserted_total integer := 0;
  v_deleted_total integer := 0;
  v_deleted_step integer := 0;
  v_targets_processed integer := 0;
  v_targets_enabled integer := 0;
  v_is_same_machine boolean;
  v_row record;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin atau Admin yang dapat menyalin daftar item PM.';
  END IF;

  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Payload penyalinan item PM tidak valid.';
  END IF;

  -- Parse source identity
  IF NULLIF(btrim(COALESCE(p_payload->>'source_asset_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_src_asset_id := (p_payload->>'source_asset_id')::uuid;
  END IF;

  v_src_kunci := btrim(COALESCE(p_payload->>'source_mesin_kunci', ''));
  IF v_src_kunci = '' AND v_src_asset_id IS NOT NULL THEN
    SELECT lower(btrim(lokasi) || '|' || btrim(asset_name))
    INTO v_src_kunci
    FROM public.master_assets
    WHERE id = v_src_asset_id;
    v_src_kunci := COALESCE(v_src_kunci, '');
  END IF;

  IF v_src_asset_id IS NULL AND v_src_kunci = '' THEN
    RAISE EXCEPTION 'Mesin sumber wajib dipilih.';
  END IF;

  -- Parse frequency options
  v_src_freq_raw := upper(btrim(COALESCE(p_payload->>'source_frekuensi', 'ALL')));
  IF v_src_freq_raw <> '' AND v_src_freq_raw <> 'ALL' THEN
    v_src_freq_norm := public.fn_normalize_pm_frequency(p_payload->>'source_frekuensi', '');
  END IF;

  v_tgt_freq_raw := upper(btrim(COALESCE(p_payload->>'target_frekuensi', 'SAME')));
  IF v_tgt_freq_raw <> '' AND v_tgt_freq_raw <> 'SAME' THEN
    v_tgt_freq_norm := public.fn_normalize_pm_frequency(p_payload->>'target_frekuensi', '');
  END IF;

  -- Parse copy mode ('merge' | 'replace')
  v_mode := lower(btrim(COALESCE(p_payload->>'mode', 'merge')));
  IF v_mode NOT IN ('merge', 'replace') THEN
    RAISE EXCEPTION 'Mode penyalinan tidak valid: %. Gunakan merge atau replace.', v_mode;
  END IF;

  -- Parse optional enable pm_items_enabled on targets
  v_enable_targets := CASE
    WHEN p_payload ? 'enable_pm_items_on_targets' AND p_payload->>'enable_pm_items_on_targets' IS NOT NULL
      THEN lower(btrim(p_payload->>'enable_pm_items_on_targets')) IN ('true', 't', '1', 'yes')
    ELSE false
  END;

  -- Parse optional explicit item IDs subset
  IF p_payload ? 'source_item_ids' AND jsonb_typeof(p_payload->'source_item_ids') = 'array' THEN
    SELECT array_agg((el #>> '{}')::uuid)
    INTO v_selected_ids
    FROM jsonb_array_elements(p_payload->'source_item_ids') el
    WHERE (el #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

    IF v_selected_ids IS NULL OR array_length(v_selected_ids, 1) IS NULL THEN
      RAISE EXCEPTION 'Pilih minimal 1 item checklist PM untuk disalin.';
    END IF;
  END IF;

  -- Validate targets array
  v_targets := p_payload->'targets';
  IF v_targets IS NULL OR jsonb_typeof(v_targets) <> 'array' OR jsonb_array_length(v_targets) = 0 THEN
    RAISE EXCEPTION 'Pilih minimal 1 mesin tujuan.';
  END IF;

  -- Collect source items snapshot (diurutkan per frekuensi & urutan)
  FOR v_row IN
    SELECT
      id,
      public.fn_normalize_pm_frequency(frekuensi, '') AS norm_freq,
      urutan,
      pertanyaan,
      parameter_standar,
      tipe,
      satuan,
      wajib_foto
    FROM public.pm_checklist_templates
    WHERE is_active = true
      AND (
        (v_src_asset_id IS NOT NULL AND asset_id = v_src_asset_id)
        OR (v_src_kunci <> '' AND lower(btrim(mesin_kunci)) = lower(v_src_kunci))
      )
      AND (
        v_src_freq_norm IS NULL
        OR public.fn_normalize_pm_frequency(frekuensi, '') = v_src_freq_norm
      )
      AND (
        v_selected_ids IS NULL
        OR id = ANY(v_selected_ids)
      )
    ORDER BY public.fn_normalize_pm_frequency(frekuensi, '') ASC, urutan ASC, created_at ASC
  LOOP
    v_src_items := v_src_items || jsonb_build_array(
      jsonb_build_object(
        'frekuensi', COALESCE(v_tgt_freq_norm, v_row.norm_freq),
        'pertanyaan', v_row.pertanyaan,
        'parameter_standar', v_row.parameter_standar,
        'tipe', v_row.tipe,
        'satuan', v_row.satuan,
        'wajib_foto', v_row.wajib_foto
      )
    );
    v_src_count := v_src_count + 1;
  END LOOP;

  IF v_src_count = 0 THEN
    RAISE EXCEPTION 'Tidak ditemukan item checklist PM aktif pada mesin sumber sesuai pilihan Anda.';
  END IF;

  -- Lock code sequence generator
  PERFORM pg_advisory_xact_lock(hashtext('pm_checklist_tpl_kode'));

  SELECT COALESCE(MAX((regexp_match(kode, '(\d+)$'))[1]::integer), 0)
  INTO v_next_seq
  FROM public.pm_checklist_templates
  WHERE kode ~ '^(PMC-|C)\d+$';

  -- Loop each target machine
  FOR v_target IN SELECT * FROM jsonb_array_elements(v_targets)
  LOOP
    v_tgt_asset_id := NULL;
    v_tgt_plan_id := NULL;
    v_tgt_kunci := btrim(COALESCE(v_target->>'mesin_kunci', ''));
    v_tgt_asset := NULL;
    v_tgt_plan := NULL;

    IF NULLIF(btrim(COALESCE(v_target->>'asset_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_tgt_asset_id := (v_target->>'asset_id')::uuid;
    END IF;

    IF NULLIF(btrim(COALESCE(v_target->>'plan_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_tgt_plan_id := (v_target->>'plan_id')::uuid;
    END IF;

    IF v_tgt_asset_id IS NULL AND v_tgt_plan_id IS NOT NULL THEN
      SELECT id, asset_id, lokasi, mesin
      INTO v_tgt_plan
      FROM public.pm_plans
      WHERE id = v_tgt_plan_id;
      IF v_tgt_plan.id IS NOT NULL THEN
        v_tgt_asset_id := v_tgt_plan.asset_id;
        IF v_tgt_kunci = '' THEN
          v_tgt_kunci := lower(btrim(v_tgt_plan.lokasi) || '|' || btrim(v_tgt_plan.mesin));
        END IF;
      END IF;
    END IF;

    IF v_tgt_asset_id IS NOT NULL THEN
      SELECT id, lokasi, asset_name
      INTO v_tgt_asset
      FROM public.master_assets
      WHERE id = v_tgt_asset_id
      FOR UPDATE;

      IF v_tgt_asset.id IS NOT NULL AND v_tgt_kunci = '' THEN
        v_tgt_kunci := lower(btrim(v_tgt_asset.lokasi) || '|' || btrim(v_tgt_asset.asset_name));
      END IF;
    END IF;

    IF v_tgt_kunci = '' THEN
      CONTINUE;
    END IF;

    -- Hindari self-overwrite pada mesin & frekuensi identik
    v_is_same_machine :=
      (v_src_asset_id IS NOT NULL AND v_tgt_asset_id IS NOT NULL AND v_src_asset_id = v_tgt_asset_id)
      OR (v_src_kunci <> '' AND lower(v_src_kunci) = lower(v_tgt_kunci));

    IF v_is_same_machine AND (v_tgt_freq_norm IS NULL OR v_tgt_freq_norm = v_src_freq_norm) THEN
      CONTINUE;
    END IF;

    -- Mode Replace: hapus item eksisting pada mesin tujuan sesuai cakupan frekuensi
    IF v_mode = 'replace' THEN
      IF v_src_freq_norm IS NULL AND v_tgt_freq_norm IS NULL THEN
        -- Salin semua frekuensi + replace => ganti seluruh item mesin tujuan
        DELETE FROM public.pm_checklist_templates
        WHERE (v_tgt_asset_id IS NOT NULL AND asset_id = v_tgt_asset_id)
           OR lower(btrim(mesin_kunci)) = lower(v_tgt_kunci);
        GET DIAGNOSTICS v_deleted_step = ROW_COUNT;
      ELSE
        -- Ganti hanya frekuensi tujuan yang tersentuh
        SELECT array_agg(DISTINCT (it->>'frekuensi'))
        INTO v_affected_freqs
        FROM jsonb_array_elements(v_src_items) it;

        DELETE FROM public.pm_checklist_templates
        WHERE public.fn_normalize_pm_frequency(frekuensi, '') = ANY(COALESCE(v_affected_freqs, ARRAY[]::text[]))
          AND (
            (v_tgt_asset_id IS NOT NULL AND asset_id = v_tgt_asset_id)
            OR lower(btrim(mesin_kunci)) = lower(v_tgt_kunci)
          );
        GET DIAGNOSTICS v_deleted_step = ROW_COUNT;
      END IF;
      v_deleted_total := v_deleted_total + v_deleted_step;
    END IF;

    -- Insert item baru satu per satu dengan UUID baru & urutan rapi per frekuensi
    FOR v_src_item IN SELECT * FROM jsonb_array_elements(v_src_items)
    LOOP
      v_dest_freq := v_src_item->>'frekuensi';

      SELECT COALESCE(MAX(urutan), 0) + 1
      INTO v_base_urutan
      FROM public.pm_checklist_templates
      WHERE is_active = true
        AND public.fn_normalize_pm_frequency(frekuensi, '') = v_dest_freq
        AND (
          (v_tgt_asset_id IS NOT NULL AND asset_id = v_tgt_asset_id)
          OR lower(btrim(mesin_kunci)) = lower(v_tgt_kunci)
        );

      LOOP
        v_next_seq := v_next_seq + 1;
        v_kode := 'PMC-' || lpad(v_next_seq::text, 5, '0');
        EXIT WHEN NOT EXISTS (SELECT 1 FROM public.pm_checklist_templates WHERE kode = v_kode);
      END LOOP;

      INSERT INTO public.pm_checklist_templates (
        kode,
        mesin_kunci,
        asset_id,
        frekuensi,
        frekuensi_initialized,
        urutan,
        pertanyaan,
        parameter_standar,
        tipe,
        satuan,
        wajib_foto,
        is_active
      ) VALUES (
        v_kode,
        v_tgt_kunci,
        v_tgt_asset_id,
        v_dest_freq,
        true,
        v_base_urutan,
        COALESCE(v_src_item->>'pertanyaan', ''),
        COALESCE(v_src_item->>'parameter_standar', 'Kondisi baik & berfungsi normal'),
        COALESCE(v_src_item->>'tipe', 'ok_ng'),
        COALESCE(v_src_item->>'satuan', ''),
        COALESCE((v_src_item->>'wajib_foto')::boolean, true),
        true
      );

      v_inserted_total := v_inserted_total + 1;
    END LOOP;

    -- Opsional: sekalian aktifkan (ON) Item PM pada mesin tujuan
    IF v_enable_targets THEN
      IF v_tgt_asset_id IS NOT NULL THEN
        UPDATE public.master_assets
        SET pm_items_enabled = true,
            updated_at = now()
        WHERE id = v_tgt_asset_id;

        UPDATE public.pm_plans
        SET pm_items_enabled = true,
            updated_at = now()
        WHERE asset_id = v_tgt_asset_id
           OR (
             v_tgt_asset.id IS NOT NULL
             AND lower(btrim(lokasi)) = lower(btrim(v_tgt_asset.lokasi))
             AND lower(btrim(mesin)) = lower(btrim(v_tgt_asset.asset_name))
           );
        v_targets_enabled := v_targets_enabled + 1;
      ELSIF v_tgt_plan_id IS NOT NULL THEN
        UPDATE public.pm_plans
        SET pm_items_enabled = true,
            updated_at = now()
        WHERE id = v_tgt_plan_id;
        v_targets_enabled := v_targets_enabled + 1;
      END IF;
    END IF;

    v_targets_processed := v_targets_processed + 1;
  END LOOP;

  IF v_targets_processed = 0 THEN
    RAISE EXCEPTION 'Tidak ada mesin tujuan valid yang dapat disalin (pastikan mesin tujuan berbeda dengan mesin sumber).';
  END IF;

  RETURN jsonb_build_object(
    'mode', v_mode,
    'source_items_count', v_src_count,
    'target_machines_count', v_targets_processed,
    'total_inserted_items', v_inserted_total,
    'replaced_deleted_items', v_deleted_total,
    'enabled_targets_count', v_targets_enabled
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_copy_pm_checklist_items_batch(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_copy_pm_checklist_items_batch(jsonb) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
