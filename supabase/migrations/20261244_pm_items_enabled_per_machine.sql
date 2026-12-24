-- ============================================================================
-- MTCCore LBI — Toggle Item Checklist PM Per-Mesin (Default Awal OFF Semua)
-- & Mode Cepat Eksekusi PM (is_quick_mode)
-- Idempoten & aman dijalankan berulang di Supabase.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Skema Kolom: master_assets.pm_items_enabled, pm_plans.pm_items_enabled,
--    dan pm_histories.is_quick_mode
-- ----------------------------------------------------------------------------
ALTER TABLE public.master_assets
  ADD COLUMN IF NOT EXISTS pm_items_enabled BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.master_assets
  ALTER COLUMN pm_items_enabled SET DEFAULT false;

-- Inisialisasi awal: seluruh mesin mulai dalam status OFF
UPDATE public.master_assets
SET pm_items_enabled = false
WHERE pm_items_enabled IS DISTINCT FROM false;

ALTER TABLE public.pm_plans
  ADD COLUMN IF NOT EXISTS pm_items_enabled BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.pm_plans
  ALTER COLUMN pm_items_enabled SET DEFAULT false;

-- Inisialisasi awal: seluruh plan PM mulai dalam status OFF
UPDATE public.pm_plans
SET pm_items_enabled = false
WHERE pm_items_enabled IS DISTINCT FROM false;

ALTER TABLE public.pm_histories
  ADD COLUMN IF NOT EXISTS is_quick_mode BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.pm_histories
  ALTER COLUMN is_quick_mode SET DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_master_assets_pm_items_enabled
  ON public.master_assets (pm_items_enabled);

CREATE INDEX IF NOT EXISTS idx_pm_plans_pm_items_enabled
  ON public.pm_plans (pm_items_enabled);

CREATE INDEX IF NOT EXISTS idx_pm_histories_is_quick_mode
  ON public.pm_histories (is_quick_mode);

-- ----------------------------------------------------------------------------
-- 2. Pengamanan RBAC & RLS Khusus Super Admin & Admin untuk pm_items_enabled
-- ----------------------------------------------------------------------------
ALTER TABLE public.master_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pm_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pm_histories ENABLE ROW LEVEL SECURITY;

-- Pastikan policy tulis pada master_assets & pm_plans tetap eksklusif admin/super_admin
DROP POLICY IF EXISTS "master_assets_write_admin" ON public.master_assets;
CREATE POLICY "master_assets_write_admin"
  ON public.master_assets FOR ALL TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

DROP POLICY IF EXISTS "pm_plans_write_admin" ON public.pm_plans;
CREATE POLICY "pm_plans_write_admin"
  ON public.pm_plans FOR ALL TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

-- Guard trigger tambahan agar perubahan kolom pm_items_enabled selalu terkunci super_admin & admin
CREATE OR REPLACE FUNCTION public.fn_guard_pm_items_enabled_admin_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.pm_items_enabled IS DISTINCT FROM OLD.pm_items_enabled
     AND auth.uid() IS NOT NULL
     AND NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin atau Admin yang dapat mengubah status Item PM mesin.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_master_assets_pm_items_enabled ON public.master_assets;
CREATE TRIGGER trg_guard_master_assets_pm_items_enabled
  BEFORE UPDATE ON public.master_assets
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_pm_items_enabled_admin_only();

DROP TRIGGER IF EXISTS trg_guard_pm_plans_pm_items_enabled ON public.pm_plans;
CREATE TRIGGER trg_guard_pm_plans_pm_items_enabled
  BEFORE UPDATE ON public.pm_plans
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_pm_items_enabled_admin_only();

-- Saat plan baru dibuat untuk mesin tertentu, ikuti status pm_items_enabled mesin tersebut (default false)
CREATE OR REPLACE FUNCTION public.fn_sync_new_pm_plan_items_enabled()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_asset_enabled boolean;
BEGIN
  IF NEW.asset_id IS NOT NULL THEN
    SELECT pm_items_enabled INTO v_asset_enabled
    FROM public.master_assets
    WHERE id = NEW.asset_id;
    IF v_asset_enabled IS NOT NULL THEN
      NEW.pm_items_enabled := v_asset_enabled;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_new_pm_plan_items_enabled ON public.pm_plans;
CREATE TRIGGER trg_sync_new_pm_plan_items_enabled
  BEFORE INSERT ON public.pm_plans
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_sync_new_pm_plan_items_enabled();

-- ----------------------------------------------------------------------------
-- 3. RPC Atomik Toggle Item PM Per-Mesin & Massal (Khusus Super Admin & Admin)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_set_pm_items_enabled(
  p_enabled boolean,
  p_asset_id uuid DEFAULT NULL,
  p_plan_id uuid DEFAULT NULL,
  p_scope text DEFAULT 'single' -- 'single' | 'all'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_enabled boolean := COALESCE(p_enabled, false);
  v_scope text := lower(btrim(COALESCE(p_scope, 'single')));
  v_target_asset_id uuid := p_asset_id;
  v_asset record;
  v_plan record;
  v_updated_assets integer := 0;
  v_updated_plans integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin atau Admin yang dapat mengubah status Item PM.';
  END IF;

  IF v_scope = 'all' THEN
    UPDATE public.master_assets
    SET pm_items_enabled = v_enabled,
        updated_at = now()
    WHERE COALESCE(status, 'Operasional') <> 'Disposed'
      AND pm_items_enabled IS DISTINCT FROM v_enabled;
    GET DIAGNOSTICS v_updated_assets = ROW_COUNT;

    UPDATE public.pm_plans
    SET pm_items_enabled = v_enabled,
        updated_at = now()
    WHERE is_active = true
      AND pm_items_enabled IS DISTINCT FROM v_enabled;
    GET DIAGNOSTICS v_updated_plans = ROW_COUNT;

    RETURN jsonb_build_object(
      'scope', 'all',
      'pm_items_enabled', v_enabled,
      'updated_assets', v_updated_assets,
      'updated_plans', v_updated_plans
    );
  END IF;

  IF v_scope <> 'single' THEN
    RAISE EXCEPTION 'Scope tidak valid: %', p_scope;
  END IF;

  IF v_target_asset_id IS NULL AND p_plan_id IS NOT NULL THEN
    SELECT id, asset_id, lokasi, mesin
    INTO v_plan
    FROM public.pm_plans
    WHERE id = p_plan_id
    FOR UPDATE;

    IF v_plan.id IS NULL THEN
      RAISE EXCEPTION 'Data Plan PM tidak ditemukan.';
    END IF;

    v_target_asset_id := v_plan.asset_id;

    -- Fallback pencocokan mesin berdasar lokasi + nama jika asset_id belum terisi
    IF v_target_asset_id IS NULL THEN
      SELECT id INTO v_target_asset_id
      FROM public.master_assets
      WHERE COALESCE(status, 'Operasional') <> 'Disposed'
        AND lower(btrim(lokasi)) = lower(btrim(v_plan.lokasi))
        AND lower(btrim(asset_name)) = lower(btrim(v_plan.mesin))
      ORDER BY COALESCE(ikut_pm, true) DESC, created_at ASC
      LIMIT 1;
    END IF;
  END IF;

  IF v_target_asset_id IS NOT NULL THEN
    SELECT id, lokasi, asset_name
    INTO v_asset
    FROM public.master_assets
    WHERE id = v_target_asset_id
    FOR UPDATE;

    IF v_asset.id IS NULL THEN
      RAISE EXCEPTION 'Data Mesin / Aset tidak ditemukan.';
    END IF;

    UPDATE public.master_assets
    SET pm_items_enabled = v_enabled,
        updated_at = now()
    WHERE id = v_asset.id;
    GET DIAGNOSTICS v_updated_assets = ROW_COUNT;

    UPDATE public.pm_plans
    SET pm_items_enabled = v_enabled,
        updated_at = now()
    WHERE asset_id = v_asset.id
       OR (
         lower(btrim(lokasi)) = lower(btrim(v_asset.lokasi))
         AND lower(btrim(mesin)) = lower(btrim(v_asset.asset_name))
       );
    GET DIAGNOSTICS v_updated_plans = ROW_COUNT;

  ELSIF p_plan_id IS NOT NULL THEN
    UPDATE public.pm_plans
    SET pm_items_enabled = v_enabled,
        updated_at = now()
    WHERE id = p_plan_id;
    GET DIAGNOSTICS v_updated_plans = ROW_COUNT;
  ELSE
    RAISE EXCEPTION 'ID Mesin atau ID Plan PM wajib disertakan.';
  END IF;

  RETURN jsonb_build_object(
    'scope', 'single',
    'asset_id', v_target_asset_id,
    'plan_id', p_plan_id,
    'pm_items_enabled', v_enabled,
    'updated_assets', v_updated_assets,
    'updated_plans', v_updated_plans
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Pembaruan RPC Eksekusi PM (`rpc_submit_pm_execution`)
--    Mendukung Mode Cepat (`is_quick_mode = true`) saat pm_items_enabled = false
--    dan tetap memaksa validasi ketat server-side saat pm_items_enabled = true.
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_submit_pm_execution(
  uuid, uuid, text, text, date, integer, text, text, text, text, text, text, jsonb, text, text, boolean
);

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
  p_auto_create_wo_on_ng boolean DEFAULT true,
  p_is_quick_mode boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_is_admin boolean := public.is_admin_or_super();
  v_resolved_asset_id uuid := p_asset_id;
  v_pm_items_enabled boolean := NULL;
  v_is_quick_mode boolean := false;
  v_asset_wajib_foto boolean := true;
  v_plan_wajib_foto boolean := true;
  v_norm_freq text := public.fn_normalize_pm_frequency(p_frekuensi, '');
  v_pelaksana_1 text := '';
  v_idx integer := 0;
  v_elem jsonb;
  v_item_name text;
  v_tipe text;
  v_status text;
  v_nilai text;
  v_ada_temuan boolean;
  v_ket_temuan text;
  v_foto_url text;
  v_foto_path text;
  v_tpl_id uuid;
  v_tpl_wajib boolean;
  v_eff_wajib_foto boolean;
  v_first_foto_url text := btrim(COALESCE(p_foto_url, ''));
  v_first_foto_path text := btrim(COALESCE(p_foto_path, ''));
  v_normalized_items jsonb := '[]'::jsonb;
  v_has_ng boolean := false;
  v_has_temuan boolean := false;
  v_temuan_count integer := 0;
  v_finding_list text[] := ARRAY[]::text[];
  v_ng_notes text := '';
  v_hasil text := 'Normal';
  v_next_seq integer;
  v_hist_code text;
  v_hist_id uuid;
  v_created_at timestamptz;
  v_wo_seq integer;
  v_wo_num text := '';
  v_wo_id uuid := NULL;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk menyimpan eksekusi PM.';
  END IF;

  IF btrim(COALESCE(p_mesin, '')) = '' THEN
    RAISE EXCEPTION 'Nama/kode mesin PM wajib diisi.';
  END IF;

  IF p_shift IS NULL OR p_shift NOT IN (1, 2, 3) THEN
    RAISE EXCEPTION 'Shift pelaksanaan PM harus 1, 2, atau 3.';
  END IF;

  SELECT id, full_name, role
  INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  v_pelaksana_1 := COALESCE(NULLIF(btrim(p_teknisi_1), ''), v_user.full_name, '');
  IF v_pelaksana_1 = '' THEN
    RAISE EXCEPTION 'Nama pelaksana PM wajib diisi.';
  END IF;

  -- Resolve asset_id & status pm_items_enabled secara otoritatif dari database
  IF v_resolved_asset_id IS NULL AND p_plan_id IS NOT NULL THEN
    SELECT asset_id, pm_items_enabled
    INTO v_resolved_asset_id, v_pm_items_enabled
    FROM public.pm_plans
    WHERE id = p_plan_id;
  END IF;

  IF v_resolved_asset_id IS NULL THEN
    SELECT id, pm_items_enabled
    INTO v_resolved_asset_id, v_pm_items_enabled
    FROM public.master_assets
    WHERE COALESCE(status, 'Operasional') <> 'Disposed'
      AND lower(btrim(lokasi)) = lower(btrim(COALESCE(p_lokasi, '')))
      AND lower(btrim(asset_name)) = lower(btrim(p_mesin))
    ORDER BY COALESCE(ikut_pm, true) DESC, created_at ASC
    LIMIT 1;
  ELSE
    SELECT pm_items_enabled, COALESCE(pm_wajib_foto, true)
    INTO v_pm_items_enabled, v_asset_wajib_foto
    FROM public.master_assets
    WHERE id = v_resolved_asset_id;
  END IF;

  IF v_pm_items_enabled IS NULL AND p_plan_id IS NOT NULL THEN
    SELECT pm_items_enabled
    INTO v_pm_items_enabled
    FROM public.pm_plans
    WHERE id = p_plan_id;
  END IF;

  -- Default OFF (false) bila mesin belum terkonfigurasi
  v_pm_items_enabled := COALESCE(v_pm_items_enabled, false);

  -- Anti-bypass server-side: Mode Cepat HANYA diperbolehkan jika pm_items_enabled = false pada mesin tersebut
  IF v_pm_items_enabled = true THEN
    v_is_quick_mode := false;
  ELSE
    v_is_quick_mode := COALESCE(p_is_quick_mode, true);
  END IF;

  IF NOT v_is_quick_mode THEN
    IF p_detail_cek IS NULL OR jsonb_typeof(p_detail_cek) <> 'array' OR jsonb_array_length(p_detail_cek) = 0 THEN
      RAISE EXCEPTION 'Daftar item checklist PM tidak boleh kosong.';
    END IF;

    v_asset_wajib_foto := COALESCE(v_asset_wajib_foto, true);

    IF p_plan_id IS NOT NULL THEN
      SELECT COALESCE(wajib_foto, true)
      INTO v_plan_wajib_foto
      FROM public.pm_plans
      WHERE id = p_plan_id;
      v_plan_wajib_foto := COALESCE(v_plan_wajib_foto, true);
    ELSIF v_resolved_asset_id IS NOT NULL THEN
      SELECT COALESCE(bool_and(COALESCE(wajib_foto, true)), true)
      INTO v_plan_wajib_foto
      FROM public.pm_plans
      WHERE is_active = true
        AND asset_id = v_resolved_asset_id
        AND public.fn_normalize_pm_frequency(frekuensi, catatan) = v_norm_freq;
      v_plan_wajib_foto := COALESCE(v_plan_wajib_foto, true);
    END IF;

    -- Validasi & normalisasi setiap item checklist
    FOR v_elem IN SELECT * FROM jsonb_array_elements(p_detail_cek)
    LOOP
      v_idx := v_idx + 1;
      v_item_name := COALESCE(NULLIF(btrim(COALESCE(v_elem->>'pertanyaan', '')), ''), 'Item #' || v_idx::text);
      v_tipe := lower(btrim(COALESCE(v_elem->>'tipe', 'ok_ng')));
      v_status := upper(btrim(COALESCE(v_elem->>'status', v_elem->>'jawaban', '')));
      v_nilai := btrim(COALESCE(v_elem->>'nilai', ''));
      v_ada_temuan := lower(btrim(COALESCE(v_elem->>'ada_temuan', 'false'))) IN ('true', 't', '1', 'yes');
      v_ket_temuan := btrim(COALESCE(v_elem->>'catatan', ''));
      v_foto_url := btrim(COALESCE(v_elem->>'foto_url', ''));
      v_foto_path := btrim(COALESCE(v_elem->>'foto_path', ''));

      -- 1. Validasi Aktual wajib diisi
      IF v_tipe = 'ok_ng' THEN
        IF v_status NOT IN ('OK', 'NG') THEN
          RAISE EXCEPTION 'Item #% (%) belum dipilih status Aktual (OK / NG).', v_idx, v_item_name;
        END IF;
      ELSIF v_tipe = 'ok_ng_nilai' THEN
        IF v_status NOT IN ('OK', 'NG') OR v_nilai = '' THEN
          RAISE EXCEPTION 'Item #% (%) wajib dipilih OK/NG dan diisi Nilai Ukur Aktual.', v_idx, v_item_name;
        END IF;
      ELSE
        IF v_nilai = '' THEN
          RAISE EXCEPTION 'Item #% (%) belum diisi nilai Aktual.', v_idx, v_item_name;
        END IF;
      END IF;

      -- 2. Validasi Temuan & Keterangan
      IF v_ada_temuan THEN
        IF v_ket_temuan = '' OR v_ket_temuan = '-' THEN
          RAISE EXCEPTION 'Item #% (%) mencentang "Ada Temuan" namun Keterangan Temuan belum diisi.', v_idx, v_item_name;
        END IF;
      ELSE
        v_ket_temuan := '-';
      END IF;

      -- 3. Validasi Wajib Foto untuk Teknisi (non-Admin/Super Admin)
      v_tpl_wajib := NULL;
      IF NULLIF(btrim(COALESCE(v_elem->>'template_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_tpl_id := (v_elem->>'template_id')::uuid;
        SELECT wajib_foto INTO v_tpl_wajib
        FROM public.pm_checklist_templates
        WHERE id = v_tpl_id;
      ELSIF btrim(COALESCE(v_elem->>'kode', '')) <> '' THEN
        SELECT wajib_foto INTO v_tpl_wajib
        FROM public.pm_checklist_templates
        WHERE kode = btrim(v_elem->>'kode')
        LIMIT 1;
      END IF;

      IF v_tpl_wajib IS NULL THEN
        v_tpl_wajib := CASE
          WHEN v_elem ? 'wajib_foto' AND v_elem->>'wajib_foto' IS NOT NULL
            THEN lower(btrim(v_elem->>'wajib_foto')) IN ('true', 't', '1', 'yes')
          ELSE true
        END;
      END IF;

      v_eff_wajib_foto := v_asset_wajib_foto AND v_plan_wajib_foto AND v_tpl_wajib;

      IF NOT v_is_admin AND v_eff_wajib_foto AND v_foto_url = '' AND v_foto_path = '' THEN
        RAISE EXCEPTION 'Item #% (%) wajib dilengkapi upload foto bukti PM.', v_idx, v_item_name;
      END IF;

      IF v_first_foto_url = '' AND v_foto_url <> '' THEN
        v_first_foto_url := v_foto_url;
        v_first_foto_path := v_foto_path;
      END IF;

      IF v_status = 'NG' THEN
        v_has_ng := true;
      END IF;

      IF v_ada_temuan OR v_status = 'NG' THEN
        v_has_temuan := true;
        v_temuan_count := v_temuan_count + 1;
        v_finding_list := array_append(
          v_finding_list,
          format('%s (%s)', v_item_name, CASE WHEN v_ket_temuan <> '-' THEN v_ket_temuan ELSE COALESCE(NULLIF(v_status, ''), 'Temuan') END)
        );
      END IF;

      v_normalized_items := v_normalized_items || jsonb_build_array(
        v_elem || jsonb_build_object(
          'urutan', v_idx,
          'ada_temuan', v_ada_temuan,
          'catatan', v_ket_temuan,
          'wajib_foto', v_eff_wajib_foto
        )
      );
    END LOOP;

    v_ng_notes := array_to_string(v_finding_list, '; ');

    IF v_has_ng THEN
      v_hasil := 'Ada Temuan NG';
    ELSIF v_has_temuan THEN
      v_hasil := 'Perlu Tindak Lanjut';
    ELSE
      v_hasil := 'Normal';
    END IF;
  ELSE
    -- Mode Cepat: tanpa checklist item, langsung Normal
    v_normalized_items := '[]'::jsonb;
    v_hasil := 'Normal';
    v_has_ng := false;
    v_has_temuan := false;
    v_temuan_count := 0;
  END IF;

  IF v_has_temuan AND p_auto_create_wo_on_ng THEN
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

  IF v_has_temuan AND p_auto_create_wo_on_ng THEN
    INSERT INTO public.work_orders (
      wo_number, asset_id, lokasi_wo, sumber, priority, status,
      problem_description, action_taken, requested_by
    ) VALUES (
      v_wo_num,
      v_resolved_asset_id,
      COALESCE(NULLIF(btrim(p_lokasi), ''), 'Mesin LBI 1'),
      'PM:' || v_hist_code,
      'High',
      'Approval',
      format('Temuan Preventive Maintenance %s (%s - %s): %s', v_hist_code, btrim(p_mesin), v_norm_freq, v_ng_notes),
      '',
      v_user.id
    )
    RETURNING id INTO v_wo_id;

    INSERT INTO public.notifications (
      target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
    ) VALUES (
      '["super_admin","admin","teknisi"]'::jsonb,
      format('Temuan PM • Auto-WO %s', v_wo_num),
      format('PM %s (%s) mencatat %s temuan: %s', v_hist_code, btrim(p_mesin), v_temuan_count, left(v_ng_notes, 140)),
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
    status, operational_date, shift_code, is_quick_mode,
    created_by, created_by_name
  ) VALUES (
    v_hist_code, p_plan_id, v_resolved_asset_id, p_lokasi, btrim(p_mesin), p_tanggal, p_shift,
    v_pelaksana_1,
    btrim(COALESCE(p_teknisi_2, '')),
    btrim(COALESCE(p_teknisi_3, '')),
    v_norm_freq,
    COALESCE(NULLIF(btrim(p_masuk_periode), ''), to_char(p_tanggal, 'YYYY-MM')),
    btrim(COALESCE(p_catatan, '')),
    v_hasil,
    v_normalized_items,
    v_first_foto_path,
    v_first_foto_url,
    v_wo_id,
    v_wo_num,
    'SUBMITTED',
    p_tanggal,
    'SHIFT_' || LEAST(3, GREATEST(1, COALESCE(p_shift, 1)))::text,
    v_is_quick_mode,
    v_user.id,
    v_user.full_name
  )
  RETURNING id, created_at INTO v_hist_id, v_created_at;

  RETURN jsonb_build_object(
    'id', v_hist_id,
    'history_code', v_hist_code,
    'hasil', v_hasil,
    'temuan_count', v_temuan_count,
    'is_quick_mode', v_is_quick_mode,
    'work_order_id', v_wo_id,
    'no_wo', v_wo_num,
    'created_at', v_created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_set_pm_items_enabled(boolean, uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_set_pm_items_enabled(boolean, uuid, uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_submit_pm_execution(uuid, uuid, text, text, date, integer, text, text, text, text, text, text, jsonb, text, text, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_submit_pm_execution(uuid, uuid, text, text, date, integer, text, text, text, text, text, text, jsonb, text, text, boolean, boolean) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
