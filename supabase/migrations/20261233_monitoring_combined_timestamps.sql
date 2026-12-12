-- ============================================================================
-- MTCCore LBI — Penyempurnaan Kalkulasi Waktu Monitoring Gabungan Multi-HP:
--   - `monitoring_started_at` = MIN(monitoring_started_at, area_luar_started_at,
--       area_dalam_started_at, p_monitoring_started_at)
--   - `monitoring_submitted_at` = MAX(monitoring_submitted_at,
--       area_luar_completed_at, area_dalam_completed_at, now())
--   - Kembalikan nilai gabungan yang akurat ke client untuk PDF & WhatsApp.
-- Idempoten & aman dijalankan berulang.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_submit_monitoring_batch(
  p_log_date date,
  p_shift integer,
  p_mode text DEFAULT 'Normal',
  p_is_revisi boolean DEFAULT false,
  p_alasan_koreksi text DEFAULT '',
  p_catatan text DEFAULT '',
  p_auto_create_wo boolean DEFAULT true,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_monitoring_started_at timestamptz DEFAULT NULL,
  p_zone_scope text DEFAULT 'Semua Area'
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
  v_now timestamptz := now();
  v_wib_now timestamp;
  v_started_at timestamptz := NULL;
  v_combined_started_at timestamptz := NULL;
  v_combined_submitted_at timestamptz := NULL;
  v_ext_min integer := 0;
  v_module_ext integer := 0;
  v_existing record;
  v_is_resuming_draft boolean := false;
  v_diff_min numeric;
  v_allowed_min integer;
  v_batch_code text;
  v_log_id uuid;
  v_zone_scope text;
  v_has_luar_items boolean := false;
  v_has_dalam_items boolean := false;
  v_elem jsonb;
  v_item record;
  v_is_off boolean;
  v_raw_val text;
  v_val_num numeric;
  v_val_text text;
  v_photo_url text;
  v_status text;
  v_is_out boolean;
  v_has_threshold boolean;
  v_manual_status text;
  v_prev_val numeric;
  v_bahaya_count integer := 0;
  v_waspada_count integer := 0;
  v_bahaya_labels text[] := ARRAY[]::text[];
  v_wo_created integer := 0;
  v_wo_num text;
  v_asset_id uuid;
  v_sumber text;
  v_next_seq integer;
  v_next_luar_status text;
  v_next_dalam_status text;
  v_next_luar_start timestamptz;
  v_next_luar_end timestamptz;
  v_next_dalam_start timestamptz;
  v_next_dalam_end timestamptz;
  v_submitted_item_ids uuid[] := ARRAY[]::uuid[];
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

  v_zone_scope := trim(COALESCE(p_zone_scope, 'Semua Area'));
  IF v_zone_scope NOT IN ('Area Luar', 'Area Dalam', 'Semua Area') THEN
    v_zone_scope := 'Semua Area';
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

  v_win := v_sched.module_windows -> 'suhu';
  v_module_ext := CASE
    WHEN COALESCE(v_win ->> 'extend_minutes', '') ~ '^[0-9]+$'
      THEN LEAST(240, GREATEST(0, (v_win ->> 'extend_minutes')::integer))
    ELSE 0
  END;

  v_allowed_min := COALESCE(v_sched.edit_window_minutes, 15) + COALESCE(v_ext_min, 0);
  v_wib_now := v_now AT TIME ZONE 'Asia/Jakarta';

  IF p_monitoring_started_at IS NOT NULL THEN
    IF p_monitoring_started_at > v_now THEN
      v_started_at := v_now;
    ELSIF p_monitoring_started_at < (v_now - interval '24 hours') THEN
      v_started_at := v_now;
    ELSE
      v_started_at := p_monitoring_started_at;
    END IF;
  END IF;

  SELECT
    bool_or(mi.area_zone = 'Area Luar'),
    bool_or(mi.area_zone = 'Area Dalam')
  INTO v_has_luar_items, v_has_dalam_items
  FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) AS el
  JOIN public.monitoring_items mi ON mi.id = (el ->> 'item_id')::uuid;

  v_has_luar_items := COALESCE(v_has_luar_items, false) OR (v_zone_scope IN ('Area Luar', 'Semua Area'));
  v_has_dalam_items := COALESCE(v_has_dalam_items, false) OR (v_zone_scope IN ('Area Dalam', 'Semua Area'));
  IF v_zone_scope = 'Area Luar' THEN
    v_has_dalam_items := false;
  ELSIF v_zone_scope = 'Area Dalam' THEN
    v_has_luar_items := false;
  END IF;

  IF p_mode = 'Normal' THEN
    SELECT *
    INTO v_existing
    FROM public.monitoring_logs
    WHERE log_date = p_log_date
      AND shift = p_shift
      AND mode = 'Normal'
    FOR UPDATE;

    v_is_resuming_draft := (v_existing.id IS NOT NULL AND v_existing.status = 'DRAFT');

    IF NOT public.is_admin_or_super() AND NOT v_is_resuming_draft THEN
      v_win_enabled := COALESCE((v_win ->> 'enabled')::boolean, true);
      IF NOT v_win_enabled THEN
        RAISE EXCEPTION 'Modul Monitoring Suhu sedang dinonaktifkan pada Shift %.', p_shift;
      END IF;

      v_shift_start := COALESCE(v_sched.start_time::time, '07:00'::time);
      v_fill_start := COALESCE(NULLIF(trim(v_win ->> 'fill_start'), '')::time, v_shift_start);
      v_fill_end := COALESCE(NULLIF(trim(v_win ->> 'fill_end'), '')::time, COALESCE(v_sched.end_time::time, '15:00'::time));

      v_win_start_ts := p_log_date::timestamp + v_fill_start
        + CASE WHEN v_fill_start < v_shift_start THEN interval '1 day' ELSE interval '0 day' END;
      v_win_end_ts := p_log_date::timestamp + v_fill_end
        + CASE WHEN (v_fill_start < v_shift_start OR v_fill_end <= v_fill_start) THEN interval '1 day' ELSE interval '0 day' END
        + make_interval(mins => COALESCE(v_module_ext, 0) + COALESCE(v_ext_min, 0));

      IF v_wib_now < v_win_start_ts THEN
        RAISE EXCEPTION 'Jendela pengisian Monitoring Suhu Shift % baru dibuka pukul % WIB.', p_shift, to_char(v_fill_start, 'HH24:MI');
      END IF;
    END IF;

    IF v_existing.id IS NOT NULL AND NOT v_is_resuming_draft THEN
      IF (
        (v_zone_scope = 'Area Luar' AND COALESCE(v_existing.area_luar_status, 'belum') = 'selesai')
        OR (v_zone_scope = 'Area Dalam' AND COALESCE(v_existing.area_dalam_status, 'belum') = 'selesai')
        OR (v_zone_scope = 'Semua Area' AND COALESCE(v_existing.area_luar_status, 'belum') = 'selesai' AND COALESCE(v_existing.area_dalam_status, 'belum') = 'selesai')
      ) THEN
        v_diff_min := EXTRACT(EPOCH FROM (v_now - v_existing.submitted_at)) / 60.0;
        IF NOT public.is_admin_or_super() THEN
          IF v_diff_min > v_allowed_min THEN
            RAISE EXCEPTION 'Batas waktu edit (% menit) sudah habis. Hubungi Admin/Super Admin untuk revisi atau extend waktu.', v_allowed_min;
          END IF;
        ELSIF v_diff_min > v_allowed_min AND length(trim(COALESCE(p_alasan_koreksi, ''))) < 5 THEN
          RAISE EXCEPTION 'Alasan koreksi wajib diisi minimal 5 karakter saat melakukan revisi di luar batas waktu edit.';
        END IF;
      END IF;
    ELSIF v_existing.id IS NULL AND NOT public.is_admin_or_super() THEN
      IF v_wib_now > v_win_end_ts THEN
        RAISE EXCEPTION 'Jendela pengisian Monitoring Suhu Shift % sudah ditutup pada % WIB. Hubungi Admin/Super Admin untuk Extend.', p_shift, to_char(v_win_end_ts, 'HH24:MI');
      END IF;
    END IF;
  END IF;

  v_batch_code := 'B' || to_char(v_wib_now, 'YYYYMMDDHH24MISS') || '-' ||
                  lpad((floor(random() * 900 + 100))::int::text, 3, '0');

  IF p_mode = 'Normal' AND v_existing.id IS NOT NULL THEN
    v_next_luar_status := CASE
      WHEN v_has_luar_items THEN 'selesai'
      ELSE COALESCE(v_existing.area_luar_status, 'belum')
    END;
    v_next_dalam_status := CASE
      WHEN v_has_dalam_items THEN 'selesai'
      ELSE COALESCE(v_existing.area_dalam_status, 'belum')
    END;

    v_next_luar_start := CASE
      WHEN v_has_luar_items THEN COALESCE(
        LEAST(v_existing.area_luar_started_at, v_started_at),
        v_existing.area_luar_started_at,
        v_started_at,
        v_now
      )
      ELSE v_existing.area_luar_started_at
    END;
    v_next_luar_end := CASE
      WHEN v_has_luar_items THEN v_now
      ELSE v_existing.area_luar_completed_at
    END;

    v_next_dalam_start := CASE
      WHEN v_has_dalam_items THEN COALESCE(
        LEAST(v_existing.area_dalam_started_at, v_started_at),
        v_existing.area_dalam_started_at,
        v_started_at,
        v_now
      )
      ELSE v_existing.area_dalam_started_at
    END;
    v_next_dalam_end := CASE
      WHEN v_has_dalam_items THEN v_now
      ELSE v_existing.area_dalam_completed_at
    END;

    -- MIN(started_at) gabungan seluruh sesi
    SELECT MIN(ts) INTO v_combined_started_at
    FROM unnest(ARRAY[
      v_existing.monitoring_started_at,
      v_next_luar_start,
      v_next_dalam_start,
      v_started_at
    ]) AS ts
    WHERE ts IS NOT NULL;

    -- MAX(submitted_at) gabungan seluruh sesi
    SELECT MAX(ts) INTO v_combined_submitted_at
    FROM unnest(ARRAY[
      v_existing.monitoring_submitted_at,
      v_next_luar_end,
      v_next_dalam_end,
      v_now
    ]) AS ts
    WHERE ts IS NOT NULL;

    UPDATE public.monitoring_logs
    SET submitted_by = v_user.full_name,
        submitted_by_user_id = v_user.id,
        submitted_at = v_combined_submitted_at,
        monitoring_started_at = v_combined_started_at,
        monitoring_submitted_at = v_combined_submitted_at,
        area_luar_status = v_next_luar_status,
        area_dalam_status = v_next_dalam_status,
        area_luar_started_at = v_next_luar_start,
        area_luar_completed_at = v_next_luar_end,
        area_dalam_started_at = v_next_dalam_start,
        area_dalam_completed_at = v_next_dalam_end,
        batch_code = v_batch_code,
        versi_jadwal = COALESCE(v_sched.versi_jadwal, 1),
        is_revisi = CASE
          WHEN v_is_resuming_draft THEN false
          WHEN (v_zone_scope = 'Area Luar' AND COALESCE(v_existing.area_luar_status, 'belum') <> 'selesai') THEN COALESCE(v_existing.is_revisi, false)
          WHEN (v_zone_scope = 'Area Dalam' AND COALESCE(v_existing.area_dalam_status, 'belum') <> 'selesai') THEN COALESCE(v_existing.is_revisi, false)
          ELSE true
        END,
        alasan_koreksi = CASE
          WHEN v_is_resuming_draft THEN trim(COALESCE(p_alasan_koreksi, ''))
          ELSE COALESCE(NULLIF(trim(p_alasan_koreksi), ''), alasan_koreksi, '')
        END,
        catatan = COALESCE(NULLIF(trim(COALESCE(p_catatan, '')), ''), catatan),
        source_type = 'Input Monitoring Web',
        status = 'SUBMITTED',
        draft_payload = NULL,
        operational_date = COALESCE(operational_date, p_log_date),
        shift_code = COALESCE(shift_code, 'SHIFT_' || LEAST(3, GREATEST(1, p_shift)))
    WHERE id = v_existing.id
    RETURNING id INTO v_log_id;

    IF v_zone_scope = 'Semua Area' THEN
      DELETE FROM public.monitoring_log_details WHERE log_id = v_log_id;
    ELSE
      SELECT COALESCE(array_agg((el ->> 'item_id')::uuid), ARRAY[]::uuid[])
      INTO v_submitted_item_ids
      FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) AS el;

      DELETE FROM public.monitoring_log_details d
      USING public.monitoring_items mi
      WHERE d.log_id = v_log_id
        AND d.item_id = mi.id
        AND (mi.area_zone = v_zone_scope OR d.item_id = ANY(v_submitted_item_ids));
    END IF;
  ELSE
    v_next_luar_status := CASE WHEN v_has_luar_items THEN 'selesai' ELSE 'belum' END;
    v_next_dalam_status := CASE WHEN v_has_dalam_items THEN 'selesai' ELSE 'belum' END;
    v_combined_started_at := COALESCE(v_started_at, v_now);
    v_combined_submitted_at := v_now;

    INSERT INTO public.monitoring_logs (
      log_date,
      shift,
      operational_date,
      shift_code,
      status,
      submitted_by,
      submitted_by_user_id,
      submitted_at,
      monitoring_started_at,
      monitoring_submitted_at,
      area_luar_status,
      area_dalam_status,
      area_luar_started_at,
      area_luar_completed_at,
      area_dalam_started_at,
      area_dalam_completed_at,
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
      p_log_date,
      'SHIFT_' || LEAST(3, GREATEST(1, p_shift)),
      'SUBMITTED',
      v_user.full_name,
      v_user.id,
      v_combined_submitted_at,
      v_combined_started_at,
      v_combined_submitted_at,
      v_next_luar_status,
      v_next_dalam_status,
      CASE WHEN v_has_luar_items THEN v_combined_started_at ELSE NULL END,
      CASE WHEN v_has_luar_items THEN v_combined_submitted_at ELSE NULL END,
      CASE WHEN v_has_dalam_items THEN v_combined_started_at ELSE NULL END,
      CASE WHEN v_has_dalam_items THEN v_combined_submitted_at ELSE NULL END,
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
    v_has_threshold := (v_item.tipe_input = 'angka' AND (v_item.min_val IS NOT NULL OR v_item.max_val IS NOT NULL));
    v_manual_status := NULL;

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

      v_manual_status := upper(trim(COALESCE(v_elem ->> 'manual_status', '')));
      IF v_manual_status = 'ABNORMAL' THEN
        v_status := 'Bahaya';
        v_is_out := true;
      ELSIF v_manual_status = 'NORMAL' THEN
        v_status := 'Normal';
        v_is_out := false;
      ELSE
        v_manual_status := NULL;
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

        IF v_has_threshold THEN
          IF (v_item.min_val IS NOT NULL AND v_val_num < v_item.min_val)
            OR (v_item.max_val IS NOT NULL AND v_val_num > v_item.max_val) THEN
            v_status := 'Bahaya';
            v_is_out := true;
          ELSIF v_item.min_val IS NOT NULL
            AND v_item.max_val IS NOT NULL
            AND COALESCE(v_item.margin, 0) > 0
            AND (v_val_num < (v_item.min_val + v_item.margin) OR v_val_num > (v_item.max_val - v_item.margin)) THEN
            v_status := 'Waspada';
            v_is_out := false;
          END IF;
        ELSE
          v_manual_status := upper(trim(COALESCE(v_elem ->> 'manual_status', '')));
          IF v_manual_status = 'ABNORMAL' THEN
            v_status := 'Bahaya';
            v_is_out := true;
          ELSIF v_manual_status = 'NORMAL' THEN
            v_status := 'Normal';
            v_is_out := false;
          ELSE
            v_manual_status := NULL;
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
      manual_status,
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
      v_manual_status,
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
              'Alarm Monitoring Abnormal: %s tercatat %s %s (Standar %s s/d %s %s). Batch %s Shift %s (%s). Catatan: %s',
              v_item.name, COALESCE(v_val_num::text, v_val_text, '-'), v_item.unit,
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
      format('Alarm Monitoring Abnormal • Shift %s (%s)', p_shift, p_log_date),
      format(
        '%s titik berstatus ABNORMAL: %s.%s',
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
    'zone_scope', v_zone_scope,
    'area_luar_status', v_next_luar_status,
    'area_dalam_status', v_next_dalam_status,
    'bahaya_count', v_bahaya_count,
    'waspada_count', v_waspada_count,
    'auto_wo_created', v_wo_created,
    'monitoring_started_at', v_combined_started_at,
    'monitoring_submitted_at', v_combined_submitted_at
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_submit_monitoring_batch(
  date, integer, text, boolean, text, text, boolean, jsonb, timestamptz, text
) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
