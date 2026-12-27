-- ============================================================================
-- Migration: 20261252_pm_submit_frequency_validation.sql
-- Tujuan:
--   1. Menambahkan validasi ketat pada `public.rpc_submit_pm_execution`:
--      - `p_frekuensi` wajib terisi dan merupakan frekuensi PM valid (tidak diam-diam
--        fallback ke 'Bulanan' untuk input kosong/tidak dikenal).
--      - Resolve `v_effective_plan_id` secara konsisten terhadap `v_norm_freq`
--        dan hanya mengambil Plan PM aktif (`is_active = true AND is_deleted = false`).
--      - Untuk role non-Admin (Teknisi/Operator), cegah submit jika mesin belum
--        memiliki Plan PM aktif (0 plan) atau jika frekuensi yang dikirim tidak
--        terdaftar pada Plan PM aktif mesin tersebut.
--      - Gunakan `v_effective_plan_id` untuk resolve `wajib_foto` & `pm_items_enabled`
--        agar kebijakan foto & item checklist selalu cocok dengan frekuensi terpilih.
-- Idempoten & aman dijalankan berulang di Supabase.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fn_is_valid_pm_frequency_input(p_freq text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_low text := lower(btrim(regexp_replace(regexp_replace(COALESCE(p_freq, ''), '[_-]+', ' ', 'g'), '\s+', ' ', 'g')));
BEGIN
  IF v_low = '' THEN
    RETURN false;
  END IF;

  RETURN (
    v_low IN (
      'harian', 'daily', '1d', '1 hari', 'setiap hari', 'tiap hari',
      'mingguan', 'weekly', '1w', '1 minggu', '7 hari',
      '2 mingguan', '2 minggu', 'dua mingguan', 'biweekly', 'bi weekly', 'fortnightly', '2w', '14 hari',
      'bulanan', '1 bulan', 'monthly', '1m',
      '2 bulanan', '2 bulan', 'dua bulanan', 'bimonthly', 'bi monthly', '2m',
      '3 bulanan', '3 bulan', 'tiga bulanan', 'triwulan', 'triwulanan', 'quarterly', 'quarter', 'kuartal', '3m',
      '4 bulanan', '4 bulan', 'empat bulanan', 'caturwulan', 'quadrimonthly', '4m',
      '6 bulanan', '6 bulan', 'enam bulanan', 'semester', 'semesteran', 'semiannual', 'semi annual', '6m',
      'tahunan', 'yearly', 'annual', 'annually', '1 tahun', '12 bulan', '12 bulanan', '1y'
    )
    OR v_low LIKE '%harian%'
    OR v_low LIKE '%2 minggu%'
    OR v_low LIKE '%dua minggu%'
    OR v_low LIKE '%minggu%'
    OR v_low LIKE '%2 bulan%'
    OR v_low LIKE '%dua bulan%'
    OR v_low LIKE '%bimonth%'
    OR v_low LIKE '%3 bulan%'
    OR v_low LIKE '%triwulan%'
    OR v_low LIKE '%quarter%'
    OR v_low LIKE '%kuartal%'
    OR v_low LIKE '%4 bulan%'
    OR v_low LIKE '%empat bulan%'
    OR v_low LIKE '%caturwulan%'
    OR v_low LIKE '%6 bulan%'
    OR v_low LIKE '%enam bulan%'
    OR v_low LIKE '%semester%'
    OR v_low LIKE '%semiannual%'
    OR v_low LIKE '%tahun%'
    OR v_low LIKE '%12 bulan%'
    OR v_low LIKE '%annual%'
    OR v_low LIKE '%yearly%'
  );
END;
$$;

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
  p_frekuensi text DEFAULT '',
  p_masuk_periode text DEFAULT '',
  p_catatan text DEFAULT '',
  p_detail_cek jsonb DEFAULT '[]'::jsonb,
  p_foto_path text DEFAULT '',
  p_foto_url text DEFAULT '',
  p_auto_create_wo_on_ng boolean DEFAULT true,
  p_is_quick_mode boolean DEFAULT NULL,
  p_jam_pelaksanaan text DEFAULT '',
  p_pelaksana_names text[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_is_admin boolean := public.is_admin_or_super();
  v_shift_rule record;
  v_clean_jam text := btrim(COALESCE(p_jam_pelaksanaan, ''));
  v_pelaksana_clean text[] := ARRAY[]::text[];
  v_raw_name text;
  v_tek_1 text := '';
  v_tek_2 text := '';
  v_tek_3 text := '';
  v_resolved_asset_id uuid := p_asset_id;
  v_effective_plan_id uuid := NULL;
  v_active_plan_count integer := 0;
  v_plan_items_enabled boolean := NULL;
  v_asset_items_enabled boolean := NULL;
  v_pm_items_enabled boolean := NULL;
  v_is_quick_mode boolean := false;
  v_asset_wajib_foto boolean := true;
  v_plan_wajib_foto boolean := true;
  v_raw_freq text := btrim(COALESCE(p_frekuensi, ''));
  v_norm_freq text;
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

  IF v_raw_freq = '' THEN
    RAISE EXCEPTION 'Frekuensi Jadwal PM wajib diisi.';
  END IF;

  IF NOT public.fn_is_valid_pm_frequency_input(v_raw_freq) THEN
    RAISE EXCEPTION 'Frekuensi Jadwal PM tidak valid (%). Pilih frekuensi PM standar.', v_raw_freq;
  END IF;

  v_norm_freq := public.fn_normalize_pm_frequency(v_raw_freq, '');

  IF p_shift IS NULL OR p_shift NOT IN (1, 2, 3) THEN
    RAISE EXCEPTION 'Shift pelaksanaan PM harus 1, 2, atau 3.';
  END IF;

  SELECT id, full_name, role
  INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  -- Normalisasi & deduplikasi daftar multi-pelaksana
  IF p_pelaksana_names IS NOT NULL AND array_length(p_pelaksana_names, 1) > 0 THEN
    FOREACH v_raw_name IN ARRAY p_pelaksana_names LOOP
      v_raw_name := btrim(COALESCE(v_raw_name, ''));
      IF v_raw_name <> '' AND NOT (lower(v_raw_name) = ANY(
        SELECT lower(x) FROM unnest(v_pelaksana_clean) AS x
      )) THEN
        v_pelaksana_clean := array_append(v_pelaksana_clean, v_raw_name);
      END IF;
    END LOOP;
  END IF;

  IF array_length(v_pelaksana_clean, 1) IS NULL THEN
    FOREACH v_raw_name IN ARRAY ARRAY[p_teknisi_1, p_teknisi_2, p_teknisi_3] LOOP
      v_raw_name := btrim(COALESCE(v_raw_name, ''));
      IF v_raw_name <> '' AND NOT (lower(v_raw_name) = ANY(
        SELECT lower(x) FROM unnest(v_pelaksana_clean) AS x
      )) THEN
        v_pelaksana_clean := array_append(v_pelaksana_clean, v_raw_name);
      END IF;
    END LOOP;
  END IF;

  IF array_length(v_pelaksana_clean, 1) IS NULL THEN
    IF NULLIF(btrim(COALESCE(v_user.full_name, '')), '') IS NOT NULL THEN
      v_pelaksana_clean := ARRAY[btrim(v_user.full_name)];
    ELSE
      RAISE EXCEPTION 'Minimal 1 Nama Pelaksana / Teknisi PM wajib dipilih.';
    END IF;
  END IF;

  v_tek_1 := COALESCE(v_pelaksana_clean[1], '');
  v_tek_2 := COALESCE(v_pelaksana_clean[2], '');
  v_tek_3 := COALESCE(v_pelaksana_clean[3], '');

  -- Validasi format & rentang Jam PM berdasarkan `shift_rules_config` (khusus non-Admin)
  IF v_clean_jam <> '' THEN
    IF v_clean_jam !~ '^([01]\d|2[0-3]):[0-5]\d$' THEN
      RAISE EXCEPTION 'Format Jam PM tidak valid (%). Gunakan format HH:MM.', v_clean_jam;
    END IF;

    IF NOT v_is_admin THEN
      SELECT shift_name, work_start, work_end
      INTO v_shift_rule
      FROM public.shift_rules_config
      WHERE shift_code = ('SHIFT_' || p_shift::text)
      LIMIT 1;

      IF v_shift_rule.work_start IS NOT NULL AND v_shift_rule.work_end IS NOT NULL THEN
        IF NOT public.fn_is_time_in_shift_range(v_clean_jam, v_shift_rule.work_start, v_shift_rule.work_end) THEN
          RAISE EXCEPTION 'Jam PM (% WIB) di luar rentang kerja % (% - % WIB).',
            v_clean_jam,
            v_shift_rule.shift_name,
            to_char(v_shift_rule.work_start, 'HH24:MI'),
            to_char(v_shift_rule.work_end, 'HH24:MI');
        END IF;
      END IF;
    END IF;
  ELSE
    v_clean_jam := to_char(now() AT TIME ZONE 'Asia/Jakarta', 'HH24:MI');
  END IF;

  -- Resolve asset_id secara otoritatif dari database
  IF v_resolved_asset_id IS NULL AND p_plan_id IS NOT NULL THEN
    SELECT asset_id
    INTO v_resolved_asset_id
    FROM public.pm_plans
    WHERE id = p_plan_id;
  END IF;

  IF v_resolved_asset_id IS NULL THEN
    SELECT id, pm_items_enabled, COALESCE(pm_wajib_foto, true)
    INTO v_resolved_asset_id, v_asset_items_enabled, v_asset_wajib_foto
    FROM public.master_assets
    WHERE COALESCE(status, 'Operasional') <> 'Disposed'
      AND lower(btrim(lokasi)) = lower(btrim(COALESCE(p_lokasi, '')))
      AND lower(btrim(asset_name)) = lower(btrim(p_mesin))
    ORDER BY COALESCE(ikut_pm, true) DESC, created_at ASC
    LIMIT 1;
  ELSE
    SELECT pm_items_enabled, COALESCE(pm_wajib_foto, true)
    INTO v_asset_items_enabled, v_asset_wajib_foto
    FROM public.master_assets
    WHERE id = v_resolved_asset_id;
  END IF;

  -- Resolve Plan PM aktif yang cocok persis dengan frekuensi `v_norm_freq`
  IF p_plan_id IS NOT NULL THEN
    SELECT id, pm_items_enabled, COALESCE(wajib_foto, true)
    INTO v_effective_plan_id, v_plan_items_enabled, v_plan_wajib_foto
    FROM public.pm_plans
    WHERE id = p_plan_id
      AND is_active = true
      AND COALESCE(is_deleted, false) = false
      AND public.fn_normalize_pm_frequency(frekuensi, catatan) = v_norm_freq
      AND (v_resolved_asset_id IS NULL OR asset_id IS NULL OR asset_id = v_resolved_asset_id)
    LIMIT 1;
  END IF;

  IF v_effective_plan_id IS NULL AND v_resolved_asset_id IS NOT NULL THEN
    SELECT id, pm_items_enabled, COALESCE(wajib_foto, true)
    INTO v_effective_plan_id, v_plan_items_enabled, v_plan_wajib_foto
    FROM public.pm_plans
    WHERE is_active = true
      AND COALESCE(is_deleted, false) = false
      AND asset_id = v_resolved_asset_id
      AND public.fn_normalize_pm_frequency(frekuensi, catatan) = v_norm_freq
    ORDER BY updated_at DESC NULLS LAST, created_at ASC
    LIMIT 1;
  END IF;

  IF v_effective_plan_id IS NULL THEN
    SELECT id, pm_items_enabled, COALESCE(wajib_foto, true)
    INTO v_effective_plan_id, v_plan_items_enabled, v_plan_wajib_foto
    FROM public.pm_plans
    WHERE is_active = true
      AND COALESCE(is_deleted, false) = false
      AND asset_id IS NULL
      AND lower(btrim(lokasi)) = lower(btrim(COALESCE(p_lokasi, '')))
      AND lower(btrim(mesin)) = lower(btrim(p_mesin))
      AND public.fn_normalize_pm_frequency(frekuensi, catatan) = v_norm_freq
    ORDER BY updated_at DESC NULLS LAST, created_at ASC
    LIMIT 1;
  END IF;

  -- Validasi khusus non-Admin: mesin wajib memiliki Plan PM aktif & frekuensi wajib cocok
  IF NOT v_is_admin AND v_resolved_asset_id IS NOT NULL THEN
    SELECT count(*)
    INTO v_active_plan_count
    FROM public.pm_plans
    WHERE is_active = true
      AND COALESCE(is_deleted, false) = false
      AND (
        asset_id = v_resolved_asset_id
        OR (
          asset_id IS NULL
          AND lower(btrim(lokasi)) = lower(btrim(COALESCE(p_lokasi, '')))
          AND lower(btrim(mesin)) = lower(btrim(p_mesin))
        )
      );

    IF v_active_plan_count = 0 THEN
      RAISE EXCEPTION 'Mesin ini belum memiliki Program Plan PM aktif. Hubungi Admin atau SPV untuk mengatur Plan PM terlebih dahulu.';
    END IF;

    IF v_effective_plan_id IS NULL THEN
      RAISE EXCEPTION 'Frekuensi "%" tidak terdaftar pada Program Plan PM aktif mesin ini.', v_norm_freq;
    END IF;
  END IF;

  v_pm_items_enabled := COALESCE(v_plan_items_enabled, v_asset_items_enabled, false);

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

    IF v_effective_plan_id IS NOT NULL THEN
      v_plan_wajib_foto := COALESCE(v_plan_wajib_foto, true);
    ELSIF v_resolved_asset_id IS NOT NULL THEN
      SELECT COALESCE(bool_and(COALESCE(wajib_foto, true)), true)
      INTO v_plan_wajib_foto
      FROM public.pm_plans
      WHERE is_active = true
        AND COALESCE(is_deleted, false) = false
        AND asset_id = v_resolved_asset_id
        AND public.fn_normalize_pm_frequency(frekuensi, catatan) = v_norm_freq;
      v_plan_wajib_foto := COALESCE(v_plan_wajib_foto, true);
    ELSE
      v_plan_wajib_foto := true;
    END IF;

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

      IF v_ada_temuan THEN
        IF v_ket_temuan = '' OR v_ket_temuan = '-' THEN
          RAISE EXCEPTION 'Item #% (%) mencentang "Ada Temuan" namun Keterangan Temuan belum diisi.', v_idx, v_item_name;
        END IF;
      ELSE
        v_ket_temuan := '-';
      END IF;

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
    history_code, plan_id, asset_id, lokasi, mesin, tanggal, jam_pelaksanaan, shift,
    teknisi_1, teknisi_2, teknisi_3, pelaksana_names, frekuensi, masuk_periode, catatan,
    hasil, detail_cek, foto_path, foto_url, work_order_id, no_wo,
    status, operational_date, shift_code, is_quick_mode,
    created_by, created_by_name
  ) VALUES (
    v_hist_code, v_effective_plan_id, v_resolved_asset_id, p_lokasi, btrim(p_mesin), p_tanggal, v_clean_jam, p_shift,
    v_tek_1,
    v_tek_2,
    v_tek_3,
    v_pelaksana_clean,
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
    'plan_id', v_effective_plan_id,
    'frekuensi', v_norm_freq,
    'hasil', v_hasil,
    'temuan_count', v_temuan_count,
    'is_quick_mode', v_is_quick_mode,
    'jam_pelaksanaan', v_clean_jam,
    'pelaksana_names', to_jsonb(v_pelaksana_clean),
    'work_order_id', v_wo_id,
    'no_wo', v_wo_num,
    'created_at', v_created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_is_valid_pm_frequency_input(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_is_valid_pm_frequency_input(text) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_submit_pm_execution(uuid, uuid, text, text, date, integer, text, text, text, text, text, text, jsonb, text, text, boolean, boolean, text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_submit_pm_execution(uuid, uuid, text, text, date, integer, text, text, text, text, text, text, jsonb, text, text, boolean, boolean, text, text[]) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
