-- ============================================================================
-- MTCCore LBI — Preventive Maintenance (PM): Master Item Checklist per Frekuensi,
-- Parameter Standar, Pengaturan Wajib Foto (Per Item + Global Mesin/Jadwal),
-- Validasi Server-Side Teknisi vs Admin, dan Eksekusi Rich Checklist + Temuan.
-- Idempoten & aman dijalankan berulang di Supabase.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Helper Normalisasi Frekuensi PM
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_normalize_pm_frequency(
  p_freq text,
  p_catatan text DEFAULT ''
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_raw text := btrim(COALESCE(p_freq, ''));
  v_note text := COALESCE(p_catatan, '');
  v_match text[];
  v_low text;
BEGIN
  v_match := regexp_match(v_note, '\[Frek asli:\s*([^\]]+)\]', 'i');
  IF v_match IS NOT NULL AND btrim(COALESCE(v_match[1], '')) <> '' THEN
    v_raw := btrim(v_match[1]);
  END IF;

  v_low := lower(v_raw);
  IF v_low IN ('harian', 'daily', '1 hari') THEN
    RETURN 'Harian';
  ELSIF v_low IN ('mingguan', 'weekly', '1 minggu') THEN
    RETURN 'Mingguan';
  ELSIF v_low IN ('2 mingguan', '2 minggu', 'dua mingguan', 'biweekly') THEN
    RETURN '2 Mingguan';
  ELSIF v_low IN ('bulanan', 'monthly', '1 bulan') THEN
    RETURN 'Bulanan';
  ELSIF v_low IN ('2 bulanan', '2 bulan', 'dua bulanan', 'bimonthly') THEN
    RETURN '2 Bulanan';
  ELSIF v_low IN ('3 bulanan', '3 bulan', 'triwulan', 'quarterly') THEN
    RETURN '3 Bulanan';
  ELSIF v_low IN ('6 bulanan', '6 bulan', 'semester', 'semiannual') THEN
    RETURN '6 Bulanan';
  ELSIF v_low IN ('tahunan', 'yearly', 'annual', '1 tahun') THEN
    RETURN 'Tahunan';
  END IF;

  RETURN 'Bulanan';
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Perluasan Skema: pm_checklist_templates, master_assets, pm_plans
-- ----------------------------------------------------------------------------
ALTER TABLE public.pm_checklist_templates
  ADD COLUMN IF NOT EXISTS frekuensi text NOT NULL DEFAULT 'Bulanan',
  ADD COLUMN IF NOT EXISTS parameter_standar text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS wajib_foto boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS frekuensi_initialized boolean NOT NULL DEFAULT false;

ALTER TABLE public.master_assets
  ADD COLUMN IF NOT EXISTS pm_wajib_foto boolean NOT NULL DEFAULT true;

ALTER TABLE public.pm_plans
  ADD COLUMN IF NOT EXISTS wajib_foto boolean NOT NULL DEFAULT true;

-- Perbarui CHECK constraint tipe & frekuensi pada public.pm_checklist_templates
DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.pm_checklist_templates'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) ILIKE '%tipe%'
        OR pg_get_constraintdef(oid) ILIKE '%frekuensi%'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.pm_checklist_templates DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE public.pm_checklist_templates
    ADD CONSTRAINT pm_checklist_templates_tipe_check
    CHECK (tipe IN ('ok_ng', 'ok_ng_nilai', 'angka', 'teks'));

  ALTER TABLE public.pm_checklist_templates
    ADD CONSTRAINT pm_checklist_templates_frekuensi_check
    CHECK (frekuensi IN (
      'Harian',
      'Mingguan',
      '2 Mingguan',
      'Bulanan',
      '2 Bulanan',
      'Triwulan',
      '3 Bulanan',
      '6 Bulanan',
      'Tahunan'
    ));
END $$;

CREATE INDEX IF NOT EXISTS idx_pm_checklist_asset_freq_urut
  ON public.pm_checklist_templates (asset_id, frekuensi, urutan);

CREATE INDEX IF NOT EXISTS idx_pm_checklist_kunci_freq_urut
  ON public.pm_checklist_templates (lower(mesin_kunci), frekuensi, urutan);

-- ----------------------------------------------------------------------------
-- 3. Backfill Non-Destruktif untuk Data Legacy (asset_id, frekuensi, parameter_standar)
-- ----------------------------------------------------------------------------

-- 3A. Sinkronkan asset_id pada pm_plans bila masih NULL
UPDATE public.pm_plans p
SET asset_id = matched.id
FROM (
  SELECT DISTINCT ON (lower(btrim(lokasi)), lower(btrim(asset_name)))
    id,
    lower(btrim(lokasi)) AS lok_key,
    lower(btrim(asset_name)) AS name_key
  FROM public.master_assets
  WHERE COALESCE(status, 'Operasional') <> 'Disposed'
  ORDER BY lower(btrim(lokasi)), lower(btrim(asset_name)), COALESCE(ikut_pm, true) DESC, created_at ASC
) AS matched
WHERE p.asset_id IS NULL
  AND lower(btrim(p.lokasi)) = matched.lok_key
  AND lower(btrim(p.mesin)) = matched.name_key;

-- 3B. Sinkronkan asset_id pada pm_checklist_templates bila masih NULL
UPDATE public.pm_checklist_templates t
SET asset_id = matched.id
FROM (
  SELECT
    id,
    lower(btrim(lokasi) || '|' || btrim(asset_name)) AS composite_key,
    lower(btrim(asset_code)) AS code_key,
    lower(btrim(asset_name)) AS name_key
  FROM public.master_assets
  WHERE COALESCE(status, 'Operasional') <> 'Disposed'
) AS matched
WHERE t.asset_id IS NULL
  AND (
    lower(btrim(t.mesin_kunci)) = matched.composite_key
    OR lower(btrim(t.mesin_kunci)) = matched.code_key
  );

-- 3C. Backfill frekuensi template legacy satu kali mengacu ke frekuensi efektif pm_plans mesin terkait
WITH primary_plan_freq AS (
  SELECT DISTINCT ON (lower(btrim(p.lokasi) || '|' || btrim(p.mesin)))
    p.asset_id,
    lower(btrim(p.lokasi) || '|' || btrim(p.mesin)) AS composite_key,
    lower(btrim(p.mesin)) AS name_key,
    public.fn_normalize_pm_frequency(p.frekuensi, p.catatan) AS eff_freq
  FROM public.pm_plans p
  WHERE p.is_active = true
  ORDER BY
    lower(btrim(p.lokasi) || '|' || btrim(p.mesin)),
    p.updated_at DESC
)
UPDATE public.pm_checklist_templates t
SET
  frekuensi = ppf.eff_freq,
  frekuensi_initialized = true
FROM primary_plan_freq ppf
WHERE t.frekuensi_initialized = false
  AND (
    (t.asset_id IS NOT NULL AND ppf.asset_id IS NOT NULL AND t.asset_id = ppf.asset_id)
    OR lower(btrim(t.mesin_kunci)) = ppf.composite_key
    OR lower(btrim(t.mesin_kunci)) = ppf.name_key
  );

UPDATE public.pm_checklist_templates
SET
  frekuensi = public.fn_normalize_pm_frequency(frekuensi, ''),
  frekuensi_initialized = true
WHERE frekuensi_initialized = false;

-- 3D. Backfill parameter_standar default pada baris yang belum terisi
UPDATE public.pm_checklist_templates
SET parameter_standar = CASE
  WHEN tipe IN ('angka', 'ok_ng_nilai') AND btrim(COALESCE(satuan, '')) <> ''
    THEN 'Sesuai standar operasional (' || btrim(satuan) || ')'
  ELSE 'Kondisi baik, bersih & berfungsi normal'
END
WHERE btrim(COALESCE(parameter_standar, '')) = '';

-- Pastikan audit trigger aktif pada pm_checklist_templates & pm_plans
DROP TRIGGER IF EXISTS trg_audit_pm_checklist_templates ON public.pm_checklist_templates;
CREATE TRIGGER trg_audit_pm_checklist_templates
  AFTER INSERT OR UPDATE OR DELETE ON public.pm_checklist_templates
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes();

DROP TRIGGER IF EXISTS trg_audit_pm_plans ON public.pm_plans;
CREATE TRIGGER trg_audit_pm_plans
  AFTER INSERT OR UPDATE OR DELETE ON public.pm_plans
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes();

-- ----------------------------------------------------------------------------
-- 4. RPC Atomik CRUD & Pengurutan Master Item Checklist PM (Admin & Super Admin)
-- ----------------------------------------------------------------------------

-- 4A. Simpan (Tambah / Edit) Item Checklist PM
CREATE OR REPLACE FUNCTION public.rpc_save_pm_checklist_template(
  p_payload jsonb
)
RETURNS public.pm_checklist_templates
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor record;
  v_id uuid := NULL;
  v_asset_id uuid := NULL;
  v_asset record;
  v_mesin_kunci text;
  v_frekuensi text;
  v_pertanyaan text;
  v_parameter_standar text;
  v_tipe text;
  v_satuan text;
  v_wajib_foto boolean;
  v_is_active boolean;
  v_urutan integer;
  v_kode text;
  v_next_seq integer;
  v_result public.pm_checklist_templates;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengelola Master Item Checklist PM.';
  END IF;

  SELECT id, COALESCE(username, 'admin') AS username
  INTO v_actor
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  IF NULLIF(btrim(COALESCE(p_payload->>'id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_id := (p_payload->>'id')::uuid;
  END IF;

  IF NULLIF(btrim(COALESCE(p_payload->>'asset_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_asset_id := (p_payload->>'asset_id')::uuid;
    SELECT id, asset_code, asset_name, lokasi
    INTO v_asset
    FROM public.master_assets
    WHERE id = v_asset_id;
  END IF;

  v_mesin_kunci := btrim(COALESCE(p_payload->>'mesin_kunci', ''));
  IF v_mesin_kunci = '' AND v_asset.id IS NOT NULL THEN
    v_mesin_kunci := lower(btrim(v_asset.lokasi) || '|' || btrim(v_asset.asset_name));
  END IF;

  IF v_mesin_kunci = '' THEN
    RAISE EXCEPTION 'Mesin / Aset wajib dipilih untuk item checklist PM.';
  END IF;

  v_frekuensi := public.fn_normalize_pm_frequency(COALESCE(p_payload->>'frekuensi', 'Bulanan'), '');
  v_pertanyaan := btrim(COALESCE(p_payload->>'pertanyaan', ''));
  IF v_pertanyaan = '' THEN
    RAISE EXCEPTION 'Nama Item Cek wajib diisi.';
  END IF;

  v_parameter_standar := COALESCE(
    NULLIF(btrim(COALESCE(p_payload->>'parameter_standar', '')), ''),
    'Kondisi baik & berfungsi normal'
  );

  v_tipe := lower(btrim(COALESCE(p_payload->>'tipe', 'ok_ng')));
  IF v_tipe NOT IN ('ok_ng', 'ok_ng_nilai', 'angka', 'teks') THEN
    RAISE EXCEPTION 'Tipe input aktual tidak valid: %', v_tipe;
  END IF;

  v_satuan := btrim(COALESCE(p_payload->>'satuan', ''));

  v_wajib_foto := CASE
    WHEN p_payload ? 'wajib_foto' AND p_payload->>'wajib_foto' IS NOT NULL
      THEN lower(btrim(p_payload->>'wajib_foto')) IN ('true', 't', '1', 'yes')
    ELSE true
  END;

  v_is_active := CASE
    WHEN p_payload ? 'is_active' AND p_payload->>'is_active' IS NOT NULL
      THEN lower(btrim(p_payload->>'is_active')) IN ('true', 't', '1', 'yes')
    ELSE true
  END;

  IF NULLIF(btrim(COALESCE(p_payload->>'urutan', '')), '') ~ '^\d+$' THEN
    v_urutan := GREATEST(1, (p_payload->>'urutan')::integer);
  ELSE
    v_urutan := NULL;
  END IF;

  IF v_id IS NOT NULL THEN
    PERFORM id FROM public.pm_checklist_templates WHERE id = v_id FOR UPDATE;

    UPDATE public.pm_checklist_templates
    SET
      asset_id = COALESCE(v_asset_id, asset_id),
      mesin_kunci = v_mesin_kunci,
      frekuensi = v_frekuensi,
      frekuensi_initialized = true,
      urutan = COALESCE(v_urutan, urutan),
      pertanyaan = v_pertanyaan,
      parameter_standar = v_parameter_standar,
      tipe = v_tipe,
      satuan = v_satuan,
      wajib_foto = v_wajib_foto,
      is_active = v_is_active,
      updated_at = now()
    WHERE id = v_id
    RETURNING * INTO v_result;

    IF v_result.id IS NULL THEN
      RAISE EXCEPTION 'Item checklist PM tidak ditemukan.';
    END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtext('pm_checklist_tpl_kode'));

    IF v_urutan IS NULL THEN
      SELECT COALESCE(MAX(urutan), 0) + 1
      INTO v_urutan
      FROM public.pm_checklist_templates
      WHERE is_active = true
        AND frekuensi = v_frekuensi
        AND (
          (v_asset_id IS NOT NULL AND asset_id = v_asset_id)
          OR lower(btrim(mesin_kunci)) = lower(v_mesin_kunci)
        );
    END IF;

    v_kode := NULLIF(btrim(COALESCE(p_payload->>'kode', '')), '');
    IF v_kode IS NULL OR EXISTS (SELECT 1 FROM public.pm_checklist_templates WHERE kode = v_kode) THEN
      SELECT COALESCE(MAX((regexp_match(kode, '(\d+)$'))[1]::integer), 0) + 1
      INTO v_next_seq
      FROM public.pm_checklist_templates
      WHERE kode ~ '^(PMC-|C)\d+$';
      v_kode := 'PMC-' || lpad(v_next_seq::text, 5, '0');
      WHILE EXISTS (SELECT 1 FROM public.pm_checklist_templates WHERE kode = v_kode) LOOP
        v_next_seq := v_next_seq + 1;
        v_kode := 'PMC-' || lpad(v_next_seq::text, 5, '0');
      END LOOP;
    END IF;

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
      v_mesin_kunci,
      v_asset_id,
      v_frekuensi,
      true,
      v_urutan,
      v_pertanyaan,
      v_parameter_standar,
      v_tipe,
      v_satuan,
      v_wajib_foto,
      v_is_active
    )
    RETURNING * INTO v_result;
  END IF;

  RETURN v_result;
END;
$$;

-- 4B. Hapus Item Checklist PM + Re-number Urutan 1..N Otomatis
CREATE OR REPLACE FUNCTION public.rpc_delete_pm_checklist_template(
  p_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target record;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menghapus item checklist PM.';
  END IF;

  SELECT id, asset_id, mesin_kunci, frekuensi, kode, pertanyaan
  INTO v_target
  FROM public.pm_checklist_templates
  WHERE id = p_id
  FOR UPDATE;

  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'Item checklist PM tidak ditemukan.';
  END IF;

  DELETE FROM public.pm_checklist_templates WHERE id = v_target.id;

  -- Rapikan ulang nomor urutan 1..N pada grup mesin + frekuensi yang sama
  WITH ordered AS (
    SELECT
      id,
      ROW_NUMBER() OVER (ORDER BY urutan ASC, created_at ASC, kode ASC) AS new_urutan
    FROM public.pm_checklist_templates
    WHERE frekuensi = v_target.frekuensi
      AND (
        (v_target.asset_id IS NOT NULL AND asset_id = v_target.asset_id)
        OR lower(btrim(mesin_kunci)) = lower(btrim(v_target.mesin_kunci))
      )
  )
  UPDATE public.pm_checklist_templates t
  SET urutan = ordered.new_urutan,
      updated_at = now()
  FROM ordered
  WHERE t.id = ordered.id
    AND t.urutan IS DISTINCT FROM ordered.new_urutan;

  RETURN jsonb_build_object('deleted_id', v_target.id, 'kode', v_target.kode);
END;
$$;

-- 4C. Reorder Urutan Item Checklist PM Secara Atomik
CREATE OR REPLACE FUNCTION public.rpc_reorder_pm_checklist_templates(
  p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_elem jsonb;
  v_id uuid;
  v_urutan integer;
  v_count integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengurutkan item checklist PM.';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('updated_count', 0);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('pm_checklist_tpl_reorder'));

  PERFORM id
  FROM public.pm_checklist_templates
  WHERE id IN (
    SELECT (el->>'id')::uuid
    FROM jsonb_array_elements(p_items) el
    WHERE (el->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
  FOR UPDATE;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF NOT ((v_elem->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
      CONTINUE;
    END IF;
    IF NOT ((v_elem->>'urutan') ~ '^\d+$') THEN
      CONTINUE;
    END IF;

    v_id := (v_elem->>'id')::uuid;
    v_urutan := GREATEST(1, (v_elem->>'urutan')::integer);

    UPDATE public.pm_checklist_templates
    SET urutan = v_urutan,
        updated_at = now()
    WHERE id = v_id;

    IF FOUND THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('updated_count', v_count);
END;
$$;

-- 4D. Pengaturan Toggle Global Wajib Foto (Per Mesin / Per Jadwal / Bulk Semua Item)
CREATE OR REPLACE FUNCTION public.rpc_set_pm_photo_policy(
  p_scope text, -- 'asset' | 'schedule' | 'all_items'
  p_wajib_foto boolean,
  p_asset_id uuid DEFAULT NULL,
  p_plan_id uuid DEFAULT NULL,
  p_mesin_kunci text DEFAULT NULL,
  p_frekuensi text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm_freq text := CASE
    WHEN NULLIF(btrim(COALESCE(p_frekuensi, '')), '') IS NOT NULL
      THEN public.fn_normalize_pm_frequency(p_frekuensi, '')
    ELSE NULL
  END;
  v_updated integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengubah aturan wajib foto PM.';
  END IF;

  IF p_scope = 'asset' THEN
    IF p_asset_id IS NULL THEN
      RAISE EXCEPTION 'ID Mesin/Aset diperlukan untuk mengubah toggle wajib foto global mesin.';
    END IF;
    UPDATE public.master_assets
    SET pm_wajib_foto = COALESCE(p_wajib_foto, true),
        updated_at = now()
    WHERE id = p_asset_id;
    GET DIAGNOSTICS v_updated = ROW_COUNT;

  ELSIF p_scope = 'schedule' THEN
    IF p_plan_id IS NOT NULL THEN
      UPDATE public.pm_plans
      SET wajib_foto = COALESCE(p_wajib_foto, true),
          updated_at = now()
      WHERE id = p_plan_id;
      GET DIAGNOSTICS v_updated = ROW_COUNT;
    ELSIF p_asset_id IS NOT NULL AND v_norm_freq IS NOT NULL THEN
      UPDATE public.pm_plans
      SET wajib_foto = COALESCE(p_wajib_foto, true),
          updated_at = now()
      WHERE asset_id = p_asset_id
        AND public.fn_normalize_pm_frequency(frekuensi, catatan) = v_norm_freq;
      GET DIAGNOSTICS v_updated = ROW_COUNT;
    END IF;

  ELSIF p_scope = 'all_items' THEN
    UPDATE public.pm_checklist_templates
    SET wajib_foto = COALESCE(p_wajib_foto, true),
        updated_at = now()
    WHERE (v_norm_freq IS NULL OR public.fn_normalize_pm_frequency(frekuensi, '') = v_norm_freq)
      AND (
        (p_asset_id IS NOT NULL AND asset_id = p_asset_id)
        OR (
          NULLIF(btrim(COALESCE(p_mesin_kunci, '')), '') IS NOT NULL
          AND lower(btrim(mesin_kunci)) = lower(btrim(p_mesin_kunci))
        )
      );
    GET DIAGNOSTICS v_updated = ROW_COUNT;
  ELSE
    RAISE EXCEPTION 'Scope aturan foto tidak dikenali: %', p_scope;
  END IF;

  RETURN jsonb_build_object(
    'scope', p_scope,
    'wajib_foto', COALESCE(p_wajib_foto, true),
    'updated_count', v_updated
  );
END;
$$;

-- 4E. Salin Massal Item Checklist antar Frekuensi / Mesin (Mempercepat Setup Admin)
CREATE OR REPLACE FUNCTION public.rpc_copy_pm_checklist_templates(
  p_source_asset_id uuid DEFAULT NULL,
  p_source_mesin_kunci text DEFAULT '',
  p_source_frekuensi text DEFAULT 'Bulanan',
  p_target_asset_id uuid DEFAULT NULL,
  p_target_mesin_kunci text DEFAULT '',
  p_target_frekuensi text DEFAULT 'Bulanan'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_src_freq text := public.fn_normalize_pm_frequency(p_source_frekuensi, '');
  v_tgt_freq text := public.fn_normalize_pm_frequency(p_target_frekuensi, '');
  v_tgt_kunci text := btrim(COALESCE(p_target_mesin_kunci, ''));
  v_tgt_asset record;
  v_base_urutan integer := 0;
  v_next_seq integer;
  v_kode text;
  v_row record;
  v_copied integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menyalin template checklist PM.';
  END IF;

  IF p_target_asset_id IS NOT NULL THEN
    SELECT id, lokasi, asset_name INTO v_tgt_asset
    FROM public.master_assets
    WHERE id = p_target_asset_id;
    IF v_tgt_kunci = '' AND v_tgt_asset.id IS NOT NULL THEN
      v_tgt_kunci := lower(btrim(v_tgt_asset.lokasi) || '|' || btrim(v_tgt_asset.asset_name));
    END IF;
  END IF;

  IF v_tgt_kunci = '' THEN
    RAISE EXCEPTION 'Target mesin tujuan wajib dipilih.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('pm_checklist_tpl_kode'));

  SELECT COALESCE(MAX(urutan), 0)
  INTO v_base_urutan
  FROM public.pm_checklist_templates
  WHERE public.fn_normalize_pm_frequency(frekuensi, '') = v_tgt_freq
    AND (
      (p_target_asset_id IS NOT NULL AND asset_id = p_target_asset_id)
      OR lower(btrim(mesin_kunci)) = lower(v_tgt_kunci)
    );

  SELECT COALESCE(MAX((regexp_match(kode, '(\d+)$'))[1]::integer), 0)
  INTO v_next_seq
  FROM public.pm_checklist_templates
  WHERE kode ~ '^(PMC-|C)\d+$';

  FOR v_row IN
    SELECT pertanyaan, parameter_standar, tipe, satuan, wajib_foto
    FROM public.pm_checklist_templates
    WHERE is_active = true
      AND public.fn_normalize_pm_frequency(frekuensi, '') = v_src_freq
      AND (
        (p_source_asset_id IS NOT NULL AND asset_id = p_source_asset_id)
        OR (
          btrim(COALESCE(p_source_mesin_kunci, '')) <> ''
          AND lower(btrim(mesin_kunci)) = lower(btrim(p_source_mesin_kunci))
        )
      )
    ORDER BY urutan ASC, created_at ASC
  LOOP
    v_base_urutan := v_base_urutan + 1;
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
      p_target_asset_id,
      v_tgt_freq,
      true,
      v_base_urutan,
      v_row.pertanyaan,
      v_row.parameter_standar,
      v_row.tipe,
      v_row.satuan,
      v_row.wajib_foto,
      true
    );

    v_copied := v_copied + 1;
  END LOOP;

  RETURN jsonb_build_object('copied_count', v_copied);
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Pembaruan RPC Eksekusi PM (`rpc_submit_pm_execution`)
--    Validasi ketat server-side: Aktual, Temuan & Keterangan, serta Wajib Foto Teknisi
-- ----------------------------------------------------------------------------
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
  v_is_admin boolean := public.is_admin_or_super();
  v_asset_wajib_foto boolean := true;
  v_plan_wajib_foto boolean := true;
  v_norm_freq text := public.fn_normalize_pm_frequency(p_frekuensi, '');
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

  IF p_detail_cek IS NULL OR jsonb_typeof(p_detail_cek) <> 'array' OR jsonb_array_length(p_detail_cek) = 0 THEN
    RAISE EXCEPTION 'Daftar item checklist PM tidak boleh kosong.';
  END IF;

  SELECT id, full_name, role
  INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  -- Evaluasi kebijakan wajib foto global per mesin & per jadwal langsung dari database
  IF p_asset_id IS NOT NULL THEN
    SELECT COALESCE(pm_wajib_foto, true)
    INTO v_asset_wajib_foto
    FROM public.master_assets
    WHERE id = p_asset_id;
    v_asset_wajib_foto := COALESCE(v_asset_wajib_foto, true);
  END IF;

  IF p_plan_id IS NOT NULL THEN
    SELECT COALESCE(wajib_foto, true)
    INTO v_plan_wajib_foto
    FROM public.pm_plans
    WHERE id = p_plan_id;
    v_plan_wajib_foto := COALESCE(v_plan_wajib_foto, true);
  ELSIF p_asset_id IS NOT NULL THEN
    SELECT COALESCE(bool_and(COALESCE(wajib_foto, true)), true)
    INTO v_plan_wajib_foto
    FROM public.pm_plans
    WHERE is_active = true
      AND asset_id = p_asset_id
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
      -- tipe 'angka' atau 'teks'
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
      p_asset_id,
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
    status, operational_date, shift_code,
    created_by, created_by_name
  ) VALUES (
    v_hist_code, p_plan_id, p_asset_id, p_lokasi, btrim(p_mesin), p_tanggal, p_shift,
    COALESCE(NULLIF(btrim(p_teknisi_1), ''), v_user.full_name),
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
    v_user.id,
    v_user.full_name
  )
  RETURNING id, created_at INTO v_hist_id, v_created_at;

  RETURN jsonb_build_object(
    'id', v_hist_id,
    'history_code', v_hist_code,
    'hasil', v_hasil,
    'temuan_count', v_temuan_count,
    'work_order_id', v_wo_id,
    'no_wo', v_wo_num,
    'created_at', v_created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_normalize_pm_frequency(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_normalize_pm_frequency(text, text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.rpc_save_pm_checklist_template(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_save_pm_checklist_template(jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_delete_pm_checklist_template(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_delete_pm_checklist_template(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_reorder_pm_checklist_templates(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_reorder_pm_checklist_templates(jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_set_pm_photo_policy(text, boolean, uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_set_pm_photo_policy(text, boolean, uuid, uuid, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_copy_pm_checklist_templates(uuid, text, text, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_copy_pm_checklist_templates(uuid, text, text, uuid, text, text) TO authenticated;

GRANT EXECUTE ON FUNCTION public.rpc_submit_pm_execution(uuid, uuid, text, text, date, integer, text, text, text, text, text, text, jsonb, text, text, boolean) TO authenticated;

COMMIT;
