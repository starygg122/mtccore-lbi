-- ============================================================================
-- MTCCore LBI — Penyempurnaan Monitoring Energi (Shift 3 Eksklusif, Pemakaian
-- Riil + Faktor CT, Tarif BP/LBP/kVArh/Air/Gas, & Sumber Input WA vs Web)
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Kolom source_type pada public.monitoring_logs
--    ('Data Grup WA' vs 'Input Monitoring Web')
-- ----------------------------------------------------------------------------
ALTER TABLE public.monitoring_logs
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'Input Monitoring Web';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.monitoring_logs'::regclass
      AND conname = 'monitoring_logs_source_type_check'
  ) THEN
    ALTER TABLE public.monitoring_logs
      ADD CONSTRAINT monitoring_logs_source_type_check
      CHECK (source_type IN ('Data Grup WA', 'Input Monitoring Web'));
  END IF;
END $$;

-- Backfill historis batch yang masuk dari Paste Laporan WA
UPDATE public.monitoring_logs
SET source_type = 'Data Grup WA'
WHERE source_type = 'Input Monitoring Web'
  AND (
    batch_code LIKE 'BWA%'
    OR alasan_koreksi ILIKE '%Paste Laporan WA%'
    OR catatan ILIKE '%Paste Laporan WA%'
  );

-- ----------------------------------------------------------------------------
-- 2. Kolom faktor pengali rasio CT/PT pada public.monitoring_items
-- ----------------------------------------------------------------------------
ALTER TABLE public.monitoring_items
  ADD COLUMN IF NOT EXISTS ct_factor numeric NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.monitoring_items'::regclass
      AND conname = 'monitoring_items_ct_factor_check'
  ) THEN
    ALTER TABLE public.monitoring_items
      ADD CONSTRAINT monitoring_items_ct_factor_check
      CHECK (ct_factor > 0);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Seed/Migrasi App Settings Energi:
--    - ENERGY_COST_TARIFFS (pisahkan BP, LBP, kVArh, Air m³, Gas m³)
--    - ENERGY_CT_FACTORS (faktor pengali CT per kode meteran)
-- ----------------------------------------------------------------------------
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES (
  'ENERGY_COST_TARIFFS',
  'suhu',
  '{"waterPerM3":null,"gasPerM3":null,"electricityBpPerKwh":null,"electricityLbpPerKwh":null,"electricityPerKvarh":null}'::jsonb,
  'Tarif estimasi biaya energi Rupiah per satuan (Air Rp/m³, Gas Rp/m³, Listrik Rp/kWh BP, Rp/kWh LBP & Rp/kVArh)'
)
ON CONFLICT (key) DO UPDATE
SET value = CASE
  WHEN public.app_settings.value ? 'electricityBpPerKwh' THEN public.app_settings.value
  ELSE jsonb_build_object(
    'waterPerM3', public.app_settings.value -> 'waterPerM3',
    'gasPerM3', public.app_settings.value -> 'gasPerM3',
    'electricityBpPerKwh', public.app_settings.value -> 'electricityPerKwh',
    'electricityLbpPerKwh', public.app_settings.value -> 'electricityPerKwh',
    'electricityPerKvarh', public.app_settings.value -> 'electricityPerKvarh'
  )
END,
updated_at = now();

INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES (
  'ENERGY_CT_FACTORS',
  'suhu',
  '{}'::jsonb,
  'Faktor pengali rasio CT/PT per kode meteran energi (default 1)'
)
ON CONFLICT (key) DO NOTHING;

DROP POLICY IF EXISTS "app_settings_write_energy_admin" ON public.app_settings;
CREATE POLICY "app_settings_write_energy_admin"
  ON public.app_settings FOR ALL TO authenticated
  USING (public.is_admin_or_super() AND key IN ('ENERGY_COST_TARIFFS', 'ENERGY_FORMULA_CONFIG', 'ENERGY_CT_FACTORS'))
  WITH CHECK (public.is_admin_or_super() AND key IN ('ENERGY_COST_TARIFFS', 'ENERGY_FORMULA_CONFIG', 'ENERGY_CT_FACTORS'));

-- ----------------------------------------------------------------------------
-- 4. RPC Atomik Sinkronisasi Faktor CT dari Admin/Super Admin ke monitoring_items
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_save_energy_ct_factors(
  p_factors jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_kv record;
  v_num numeric;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin dan Super Admin yang dapat mengatur faktor CT meteran.';
  END IF;

  INSERT INTO public.app_settings (key, namespace, value, keterangan, updated_at)
  VALUES (
    'ENERGY_CT_FACTORS',
    'suhu',
    COALESCE(p_factors, '{}'::jsonb),
    'Faktor pengali rasio CT/PT per kode meteran energi (default 1)',
    now()
  )
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value,
      updated_at = now();

  IF p_factors IS NOT NULL AND jsonb_typeof(p_factors) = 'object' THEN
    FOR v_kv IN SELECT key, value FROM jsonb_each_text(p_factors)
    LOOP
      IF trim(v_kv.value) ~ '^[0-9]+(\.[0-9]+)?$' THEN
        v_num := v_kv.value::numeric;
        IF v_num > 0 THEN
          UPDATE public.monitoring_items
          SET ct_factor = v_num,
              updated_at = now()
          WHERE code = v_kv.key;
        END IF;
      END IF;
    END LOOP;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_energy_ct_factors(jsonb) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Perbarui rpc_submit_monitoring_batch -> source_type = 'Input Monitoring Web'
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_submit_monitoring_batch(
  p_log_date date,
  p_shift integer,
  p_mode text DEFAULT 'Normal',
  p_is_revisi boolean DEFAULT false,
  p_alasan_koreksi text DEFAULT '',
  p_catatan text DEFAULT '',
  p_auto_create_wo boolean DEFAULT true,
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_sched record;
  v_win jsonb;
  v_win_enabled boolean;
  v_fill_start time;
  v_fill_end time;
  v_shift_start time;
  v_win_start_ts timestamp;
  v_win_end_ts timestamp;
  v_wib_now timestamp;
  v_ext_min integer := 0;
  v_existing record;
  v_diff_min numeric;
  v_allowed_min integer;
  v_batch_code text;
  v_log_id uuid;
  v_elem jsonb;
  v_item record;
  v_is_off boolean;
  v_raw_val text;
  v_val_num numeric;
  v_val_text text;
  v_photo_url text;
  v_status text;
  v_is_out boolean;
  v_prev_val numeric;
  v_bahaya_count integer := 0;
  v_waspada_count integer := 0;
  v_bahaya_labels text[] := ARRAY[]::text[];
  v_wo_created integer := 0;
  v_wo_num text;
  v_asset_id uuid;
  v_sumber text;
  v_next_seq integer;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: role Anda tidak memiliki izin input monitoring.';
  END IF;

  IF p_mode NOT IN ('Normal', 'Test') THEN
    RAISE EXCEPTION 'Mode monitoring tidak valid: %', p_mode;
  END IF;

  IF p_shift < 1 OR p_shift > 9 THEN
    RAISE EXCEPTION 'Nomor shift tidak valid: %', p_shift;
  END IF;

  SELECT id, username, full_name, role
  INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid()
    AND is_active = true
  LIMIT 1;

  IF v_user.id IS NULL THEN
    RAISE EXCEPTION 'Profil pengguna aktif tidak ditemukan.';
  END IF;

  SELECT shift, start_time, end_time, edit_window_minutes, versi_jadwal, module_windows
  INTO v_sched
  FROM public.shift_schedules
  WHERE shift = p_shift
  LIMIT 1;

  SELECT COALESCE(extend_menit, 0)
  INTO v_ext_min
  FROM public.shift_extend_overrides
  WHERE tanggal = p_log_date
    AND shift = p_shift
  LIMIT 1;

  v_allowed_min := COALESCE(v_sched.edit_window_minutes, 15) + COALESCE(v_ext_min, 0);
  v_wib_now := now() AT TIME ZONE 'Asia/Jakarta';

  IF p_mode = 'Normal' THEN
    IF NOT public.is_admin_or_super() THEN
      v_win := v_sched.module_windows -> 'suhu';
      v_win_enabled := COALESCE((v_win ->> 'enabled')::boolean, true);
      IF NOT v_win_enabled THEN
        RAISE EXCEPTION 'Modul Monitoring Suhu sedang dinonaktifkan pada Shift %.', p_shift;
      END IF;

      v_shift_start := COALESCE(v_sched.start_time::time, '07:00'::time);
      v_fill_start := COALESCE(NULLIF(trim(v_win ->> 'fill_start'), '')::time, v_shift_start);
      v_fill_end := COALESCE(NULLIF(trim(v_win ->> 'fill_end'), '')::time, COALESCE(v_sched.end_time::time, '15:00'::time));

      v_win_start_ts := p_log_date::timestamp + v_fill_start + CASE WHEN v_fill_start < v_shift_start THEN interval '1 day' ELSE interval '0 day' END;
      v_win_end_ts := p_log_date::timestamp + v_fill_end + CASE WHEN (v_fill_start < v_shift_start OR v_fill_end <= v_fill_start) THEN interval '1 day' ELSE interval '0 day' END
        + make_interval(mins => COALESCE(v_ext_min, 0));

      IF v_wib_now < v_win_start_ts THEN
        RAISE EXCEPTION 'Jendela pengisian Monitoring Suhu Shift % baru dibuka pukul % WIB.', p_shift, to_char(v_fill_start, 'HH24:MI');
      END IF;
    END IF;

    SELECT id, submitted_at, batch_code
    INTO v_existing
    FROM public.monitoring_logs
    WHERE log_date = p_log_date
      AND shift = p_shift
      AND mode = 'Normal'
    FOR UPDATE;

    IF v_existing.id IS NOT NULL THEN
      v_diff_min := EXTRACT(EPOCH FROM (now() - v_existing.submitted_at)) / 60.0;
      IF NOT public.is_admin_or_super() THEN
        IF v_diff_min > v_allowed_min THEN
          RAISE EXCEPTION 'Batas waktu edit (% menit) sudah habis. Hubungi Admin/Super Admin untuk revisi atau extend waktu.', v_allowed_min;
        END IF;
      ELSIF v_diff_min > v_allowed_min AND length(trim(COALESCE(p_alasan_koreksi, ''))) < 5 THEN
        RAISE EXCEPTION 'Alasan koreksi wajib diisi minimal 5 karakter saat melakukan revisi di luar batas waktu edit.';
      END IF;
    ELSIF NOT public.is_admin_or_super() THEN
      IF v_wib_now > v_win_end_ts THEN
        RAISE EXCEPTION 'Jendela pengisian Monitoring Suhu Shift % sudah ditutup pada % WIB. Hubungi Admin/Super Admin untuk Extend.', p_shift, to_char(v_win_end_ts, 'HH24:MI');
      END IF;
    END IF;
  END IF;

  v_batch_code := 'B' || to_char(v_wib_now, 'YYYYMMDDHH24MISS') || '-' ||
                  lpad((floor(random() * 900 + 100))::int::text, 3, '0');

  IF p_mode = 'Normal' AND v_existing.id IS NOT NULL THEN
    UPDATE public.monitoring_logs
    SET submitted_by = v_user.full_name,
        submitted_by_user_id = v_user.id,
        submitted_at = now(),
        batch_code = v_batch_code,
        versi_jadwal = COALESCE(v_sched.versi_jadwal, 1),
        is_revisi = true,
        alasan_koreksi = COALESCE(NULLIF(trim(p_alasan_koreksi), ''), alasan_koreksi, 'Pembaruan dalam jendela edit'),
        catatan = trim(COALESCE(p_catatan, '')),
        source_type = 'Input Monitoring Web'
    WHERE id = v_existing.id
    RETURNING id INTO v_log_id;

    DELETE FROM public.monitoring_log_details WHERE log_id = v_log_id;
  ELSE
    INSERT INTO public.monitoring_logs (
      log_date,
      shift,
      submitted_by,
      submitted_by_user_id,
      submitted_at,
      mode,
      batch_code,
      versi_jadwal,
      is_revisi,
      alasan_koreksi,
      catatan,
      source_type
    ) VALUES (
      p_log_date,
      p_shift,
      v_user.full_name,
      v_user.id,
      now(),
      p_mode,
      v_batch_code,
      COALESCE(v_sched.versi_jadwal, 1),
      false,
      trim(COALESCE(p_alasan_koreksi, '')),
      trim(COALESCE(p_catatan, '')),
      'Input Monitoring Web'
    )
    RETURNING id INTO v_log_id;
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb))
  LOOP
    SELECT *
    INTO v_item
    FROM public.monitoring_items
    WHERE id = (v_elem ->> 'item_id')::uuid;

    IF v_item.id IS NULL THEN
      CONTINUE;
    END IF;

    v_is_off := COALESCE((v_elem ->> 'is_off')::boolean, false);
    v_val_num := NULL;
    v_val_text := NULL;
    v_photo_url := NULLIF(trim(COALESCE(v_elem ->> 'photo_url', '')), '');
    v_status := 'Normal';
    v_is_out := false;

    IF v_is_off THEN
      v_status := 'OFF';
    ELSIF v_item.tipe_input IN ('dropdown', 'pilihan') THEN
      v_raw_val := trim(COALESCE(v_elem ->> 'value_text', v_elem ->> 'value', ''));
      IF v_raw_val <> '' THEN
        IF COALESCE(v_item.opsi, '') <> '' AND NOT EXISTS (
          SELECT 1
          FROM unnest(string_to_array(v_item.opsi, ',')) AS opt
          WHERE trim(opt) = v_raw_val
        ) THEN
          RAISE EXCEPTION 'Pilihan "%" tidak valid untuk % (opsi: %).', v_raw_val, v_item.name, v_item.opsi;
        END IF;
        v_val_text := v_raw_val;
        IF v_raw_val ~ '^-?[0-9]+(\.[0-9]+)?$' THEN
          v_val_num := v_raw_val::numeric;
        END IF;
      END IF;

      IF p_mode = 'Normal' AND (v_val_text IS NULL OR v_photo_url IS NULL) THEN
        RAISE EXCEPTION 'Validasi gagal pada titik "%": nilai pilihan dan foto kamera langsung wajib diisi keduanya.', v_item.name;
      END IF;
    ELSE
      v_raw_val := replace(trim(COALESCE(v_elem ->> 'value', '')), ',', '.');
      IF v_raw_val <> '' THEN
        IF v_raw_val !~ '^-?[0-9]+(\.[0-9]+)?$' THEN
          RAISE EXCEPTION 'Nilai angka tidak valid untuk %: %', v_item.name, v_raw_val;
        END IF;
        v_val_num := v_raw_val::numeric;

        IF p_mode = 'Normal' AND v_item.kumulatif THEN
          SELECT d.value
          INTO v_prev_val
          FROM public.monitoring_log_details d
          JOIN public.monitoring_logs l ON l.id = d.log_id
          WHERE d.item_id = v_item.id
            AND l.mode = 'Normal'
            AND d.status_isian <> 'OFF'
            AND d.value IS NOT NULL
            AND (l.log_date < p_log_date OR (l.log_date = p_log_date AND l.shift < p_shift))
          ORDER BY l.log_date DESC, l.shift DESC, l.submitted_at DESC
          LIMIT 1;

          IF v_prev_val IS NOT NULL AND v_val_num < v_prev_val THEN
            RAISE EXCEPTION 'Nilai kumulatif % (%) tidak boleh lebih kecil dari pembacaan sebelumnya (%).', v_item.name, v_val_num, v_prev_val;
          END IF;
        END IF;

        IF v_item.min_val IS NOT NULL AND v_item.max_val IS NOT NULL THEN
          IF v_val_num < v_item.min_val OR v_val_num > v_item.max_val THEN
            v_status := 'Bahaya';
            v_is_out := true;
          ELSIF COALESCE(v_item.margin, 0) > 0
            AND (v_val_num < (v_item.min_val + v_item.margin) OR v_val_num > (v_item.max_val - v_item.margin)) THEN
            v_status := 'Waspada';
            v_is_out := false;
          END IF;
        END IF;
      END IF;

      IF p_mode = 'Normal' AND (v_val_num IS NULL OR v_photo_url IS NULL) THEN
        RAISE EXCEPTION 'Validasi gagal pada titik "%": nilai angka dan foto kamera langsung wajib diisi keduanya.', v_item.name;
      END IF;
    END IF;

    INSERT INTO public.monitoring_log_details (
      log_id,
      item_id,
      value,
      value_text,
      is_off,
      photo_url,
      photo_path,
      is_out_of_range,
      status_isian,
      catatan
    ) VALUES (
      v_log_id,
      v_item.id,
      v_val_num,
      v_val_text,
      v_is_off,
      v_photo_url,
      NULLIF(trim(COALESCE(v_elem ->> 'photo_path', '')), ''),
      v_is_out,
      v_status,
      trim(COALESCE(v_elem ->> 'catatan', ''))
    );

    IF v_status = 'Waspada' THEN
      v_waspada_count := v_waspada_count + 1;
    ELSIF v_status = 'Bahaya' THEN
      v_bahaya_count := v_bahaya_count + 1;
      v_bahaya_labels := array_append(
        v_bahaya_labels,
        format('%s (%s %s)', v_item.name, COALESCE(v_val_num::text, v_val_text, '-'), v_item.unit)
      );

      IF p_mode = 'Normal' AND p_auto_create_wo THEN
        v_sumber := 'Suhu:' || v_item.code;
        IF NOT EXISTS (
          SELECT 1
          FROM public.work_orders
          WHERE sumber = v_sumber
            AND status NOT IN ('Done', 'Verified', 'Cancelled')
        ) THEN
          SELECT id INTO v_asset_id
          FROM public.master_assets
          WHERE upper(asset_code) = upper(v_item.code)
          LIMIT 1;

          PERFORM pg_advisory_xact_lock(hashtext('wo_number_gen_suhu'));

          SELECT COALESCE(MAX((regexp_match(wo_number, '(\d+)$'))[1]::integer), 0) + 1
          INTO v_next_seq
          FROM public.work_orders
          WHERE wo_number LIKE 'WO-SUHU-%';

          v_wo_num := 'WO-SUHU-' || lpad(v_next_seq::text, 4, '0');

          INSERT INTO public.work_orders (
            wo_number, asset_id, sparepart_id, sparepart_qty,
            problem_description, action_taken, priority, status,
            assigned_technician_id, downtime_minutes, requested_by, sumber, lokasi_wo
          ) VALUES (
            v_wo_num, v_asset_id, NULL, 0,
            format(
              'Alarm Suhu Out-of-Range: %s tercatat %s %s (Standar %s s/d %s %s). Batch %s Shift %s (%s). Catatan: %s',
              v_item.name, COALESCE(v_val_num::text, '-'), v_item.unit,
              COALESCE(v_item.min_val::text, '-'), COALESCE(v_item.max_val::text, '-'), v_item.unit,
              v_batch_code, p_shift, p_log_date, COALESCE(NULLIF(trim(v_elem ->> 'catatan'), ''), '-')
            ),
            '', 'High', 'Open', NULL, 0, v_user.id, v_sumber, v_item.group_name
          );

          v_wo_created := v_wo_created + 1;
        END IF;
      END IF;
    END IF;
  END LOOP;

  IF p_mode = 'Normal' AND v_bahaya_count > 0 THEN
    INSERT INTO public.notifications (
      target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
    ) VALUES (
      '["super_admin","admin","teknisi"]'::jsonb,
      format('Alarm Suhu Kritis • Shift %s (%s)', p_shift, p_log_date),
      format(
        '%s titik melewati batas aman: %s.%s',
        v_bahaya_count,
        array_to_string(v_bahaya_labels, '; '),
        CASE WHEN v_wo_created > 0 THEN format(' %s WO otomatis dibuat.', v_wo_created) ELSE '' END
      ),
      'suhu_history', v_batch_code, 'kritis', v_user.id
    );
  END IF;

  RETURN jsonb_build_object(
    'log_id', v_log_id,
    'batch_code', v_batch_code,
    'mode', p_mode,
    'bahaya_count', v_bahaya_count,
    'waspada_count', v_waspada_count,
    'auto_wo_created', v_wo_created
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_submit_monitoring_batch(date, integer, text, boolean, text, text, boolean, jsonb) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Perbarui rpc_upsert_monitoring_wa_import -> source_type = 'Data Grup WA'
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_upsert_monitoring_wa_import(
  p_batches jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_batch jsonb;
  v_log_date date;
  v_shift integer;
  v_batch_note text;
  v_batch_code text;
  v_log_id uuid;
  v_elem jsonb;
  v_item record;
  v_existing_detail_id uuid;
  v_val_num numeric;
  v_val_text text;
  v_is_off boolean;
  v_req_status text;
  v_req_out boolean;
  v_status text;
  v_is_out boolean;
  v_note text;
  v_batches_saved integer := 0;
  v_items_upserted integer := 0;
  v_bahaya_count integer := 0;
  v_waspada_count integer := 0;
  v_off_count integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: fitur Paste Laporan WA hanya tersedia untuk Admin dan Super Admin.';
  END IF;

  IF p_batches IS NULL OR jsonb_typeof(p_batches) <> 'array' OR jsonb_array_length(p_batches) = 0 THEN
    RAISE EXCEPTION 'Payload batch laporan WA tidak boleh kosong.';
  END IF;

  SELECT id, username, full_name, role
  INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid()
    AND is_active = true
  LIMIT 1;

  IF v_user.id IS NULL THEN
    RAISE EXCEPTION 'Profil pengguna aktif tidak ditemukan.';
  END IF;

  FOR v_batch IN SELECT * FROM jsonb_array_elements(p_batches)
  LOOP
    v_log_date := NULLIF(trim(COALESCE(v_batch ->> 'log_date', '')), '')::date;
    v_shift := COALESCE((v_batch ->> 'shift')::integer, 0);
    v_batch_note := trim(COALESCE(v_batch ->> 'catatan', 'Import Laporan WA'));

    IF v_log_date IS NULL THEN
      RAISE EXCEPTION 'Tanggal monitoring pada salah satu batch tidak valid.';
    END IF;

    IF v_shift < 1 OR v_shift > 9 THEN
      RAISE EXCEPTION 'Nomor shift tidak valid: %', v_shift;
    END IF;

    IF v_batch -> 'items' IS NULL
      OR jsonb_typeof(v_batch -> 'items') <> 'array'
      OR jsonb_array_length(v_batch -> 'items') = 0 THEN
      CONTINUE;
    END IF;

    v_batch_code := 'BWA' || to_char(v_log_date, 'YYYYMMDD') || '-S' || v_shift::text || '-' ||
                    lpad((floor(random() * 900 + 100))::int::text, 3, '0');

    INSERT INTO public.monitoring_logs (
      log_date, shift, submitted_by, submitted_by_user_id, submitted_at,
      mode, batch_code, versi_jadwal, is_revisi, alasan_koreksi, catatan, source_type
    ) VALUES (
      v_log_date, v_shift, v_user.full_name, v_user.id, now(),
      'Normal', v_batch_code, 1, false, '', v_batch_note, 'Data Grup WA'
    )
    ON CONFLICT (log_date, shift) WHERE mode = 'Normal'
    DO UPDATE SET
      submitted_by         = EXCLUDED.submitted_by,
      submitted_by_user_id = EXCLUDED.submitted_by_user_id,
      submitted_at         = now(),
      batch_code           = EXCLUDED.batch_code,
      is_revisi            = true,
      alasan_koreksi       = 'Pembaruan melalui Paste Laporan WA',
      catatan              = COALESCE(NULLIF(EXCLUDED.catatan, ''), public.monitoring_logs.catatan),
      source_type          = 'Data Grup WA'
    RETURNING id INTO v_log_id;

    PERFORM 1
    FROM public.monitoring_log_details
    WHERE log_id = v_log_id
    FOR UPDATE;

    v_batches_saved := v_batches_saved + 1;

    FOR v_elem IN SELECT * FROM jsonb_array_elements(v_batch -> 'items')
    LOOP
      IF COALESCE(trim(v_elem ->> 'item_id'), '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        CONTINUE;
      END IF;

      SELECT *
      INTO v_item
      FROM public.monitoring_items
      WHERE id = trim(v_elem ->> 'item_id')::uuid;

      IF v_item.id IS NULL THEN
        CONTINUE;
      END IF;

      v_is_off := COALESCE((v_elem ->> 'is_off')::boolean, false);
      v_val_num := CASE
        WHEN v_elem ? 'value' AND jsonb_typeof(v_elem -> 'value') IN ('number', 'string')
             AND trim(COALESCE(v_elem ->> 'value', '')) ~ '^-?[0-9]+(\.[0-9]+)?$'
        THEN (v_elem ->> 'value')::numeric
        ELSE NULL
      END;
      v_val_text := NULLIF(trim(COALESCE(v_elem ->> 'value_text', '')), '');
      v_req_status := NULLIF(trim(COALESCE(v_elem ->> 'status_isian', '')), '');
      v_req_out := COALESCE((v_elem ->> 'is_out_of_range')::boolean, false);
      v_note := trim(COALESCE(v_elem ->> 'catatan', ''));

      IF v_is_off THEN
        v_val_num := NULL;
        v_val_text := NULL;
        v_status := 'OFF';
        v_is_out := false;
      ELSIF v_req_status = 'Bahaya' AND v_val_num IS NULL THEN
        v_status := 'Bahaya';
        v_is_out := true;
      ELSIF v_val_num IS NOT NULL AND v_item.min_val IS NOT NULL AND v_item.max_val IS NOT NULL THEN
        IF v_val_num < v_item.min_val OR v_val_num > v_item.max_val THEN
          v_status := 'Bahaya';
          v_is_out := true;
        ELSIF COALESCE(v_item.margin, 0) > 0
          AND (v_val_num < (v_item.min_val + v_item.margin) OR v_val_num > (v_item.max_val - v_item.margin)) THEN
          v_status := 'Waspada';
          v_is_out := false;
        ELSE
          v_status := 'Normal';
          v_is_out := false;
        END IF;
      ELSE
        v_status := CASE
          WHEN v_req_status IN ('Normal', 'Waspada', 'Bahaya', 'OFF') THEN v_req_status
          ELSE 'Normal'
        END;
        v_is_out := v_req_out OR (v_status = 'Bahaya');
      END IF;

      SELECT id
      INTO v_existing_detail_id
      FROM public.monitoring_log_details
      WHERE log_id = v_log_id
        AND item_id = v_item.id
      ORDER BY id DESC
      LIMIT 1;

      IF v_existing_detail_id IS NOT NULL THEN
        UPDATE public.monitoring_log_details
        SET
          value           = v_val_num,
          value_text      = v_val_text,
          is_off          = v_is_off,
          is_out_of_range = v_is_out,
          status_isian    = v_status,
          catatan         = v_note
        WHERE id = v_existing_detail_id;
      ELSE
        INSERT INTO public.monitoring_log_details (
          log_id, item_id, value, value_text, is_off,
          photo_url, photo_path, is_out_of_range, status_isian, catatan
        ) VALUES (
          v_log_id, v_item.id, v_val_num, v_val_text, v_is_off,
          NULL, NULL, v_is_out, v_status, v_note
        );
      END IF;

      v_items_upserted := v_items_upserted + 1;
      IF v_status = 'Bahaya' THEN
        v_bahaya_count := v_bahaya_count + 1;
      ELSIF v_status = 'Waspada' THEN
        v_waspada_count := v_waspada_count + 1;
      ELSIF v_status = 'OFF' THEN
        v_off_count := v_off_count + 1;
      END IF;
    END LOOP;
  END LOOP;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, new_data
  ) VALUES (
    v_user.id, v_user.username, 'WA_IMPORT', 'monitoring_suhu', 'monitoring_logs', '',
    format('Paste Laporan WA: %s batch, %s titik (Bahaya: %s, Waspada: %s, OFF: %s)', v_batches_saved, v_items_upserted, v_bahaya_count, v_waspada_count, v_off_count),
    jsonb_build_object(
      'batches_saved', v_batches_saved,
      'items_upserted', v_items_upserted,
      'bahaya_count', v_bahaya_count,
      'waspada_count', v_waspada_count,
      'off_count', v_off_count,
      'source_type', 'Data Grup WA'
    )
  );

  RETURN jsonb_build_object(
    'batches_saved', v_batches_saved,
    'items_upserted', v_items_upserted,
    'bahaya_count', v_bahaya_count,
    'waspada_count', v_waspada_count,
    'off_count', v_off_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_upsert_monitoring_wa_import(jsonb) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Perbarui view v_latest_monitoring_snapshot (tambah ct_factor & source_type di akhir)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_latest_monitoring_snapshot
WITH (security_invoker = true) AS
SELECT
  mi.id AS item_id,
  mi.code,
  mi.name,
  mi.group_name,
  mi.sub_group,
  mi.category,
  mi.tipe_input,
  mi.unit,
  mi.min_val,
  mi.max_val,
  mi.margin,
  mi.kumulatif,
  mi.jenis_shift,
  mi.sort_order,
  mld.value AS latest_value,
  mld.value_text AS latest_value_text,
  mld.status_isian AS latest_status,
  mld.photo_url AS latest_photo_url,
  mld.log_date AS latest_log_date,
  mld.shift AS latest_shift,
  mld.submitted_by AS latest_submitted_by,
  mld.submitted_at AS latest_submitted_at,
  mi.ct_factor,
  mld.source_type AS latest_source_type
FROM public.monitoring_items mi
LEFT JOIN LATERAL (
  SELECT d.value, d.value_text, d.status_isian, d.photo_url, l.log_date, l.shift, l.submitted_by, l.submitted_at, l.source_type
  FROM public.monitoring_log_details d
  JOIN public.monitoring_logs l ON l.id = d.log_id
  WHERE d.item_id = mi.id
    AND l.mode = 'Normal'
  ORDER BY l.log_date DESC, l.shift DESC, l.submitted_at DESC
  LIMIT 1
) mld ON true
WHERE mi.is_active = true
ORDER BY mi.sort_order ASC;

GRANT SELECT ON public.v_latest_monitoring_snapshot TO authenticated;

COMMIT;
