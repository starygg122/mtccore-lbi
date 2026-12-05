-- ============================================================================
-- MTCCore LBI — FASE 1C: Jam Server WIB Absolut, Jendela Isi per Shift & Modul,
-- serta Validasi Ketat Logika AND (Nilai + Foto) pada rpc_submit_monitoring_batch
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. RPC Jam Server WIB Absolut (Anti-Manipulasi Jam OS Perangkat)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_server_time()
RETURNS jsonb
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH ts AS (
    SELECT
      now() AS utc_now,
      now() AT TIME ZONE 'Asia/Jakarta' AS wib_now
  )
  SELECT jsonb_build_object(
    'server_utc_ms', floor(EXTRACT(EPOCH FROM utc_now) * 1000)::bigint,
    'server_iso', to_char(utc_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'wib_date', to_char(wib_now, 'YYYY-MM-DD'),
    'wib_time', to_char(wib_now, 'HH24:MI'),
    'wib_time_full', to_char(wib_now, 'HH24:MI:SS'),
    'wib_hh', EXTRACT(HOUR FROM wib_now)::integer,
    'wib_mm', EXTRACT(MINUTE FROM wib_now)::integer,
    'wib_ss', floor(EXTRACT(SECOND FROM wib_now))::integer
  )
  FROM ts;
$$;

GRANT EXECUTE ON FUNCTION public.get_server_time() TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. Kolom module_windows pada public.shift_schedules (Per Shift & Per Modul)
-- ----------------------------------------------------------------------------
ALTER TABLE public.shift_schedules
  ADD COLUMN IF NOT EXISTS connected_modules jsonb NOT NULL DEFAULT '{"wo":true,"activity":true,"pm":true,"suhu":true}'::jsonb,
  ADD COLUMN IF NOT EXISTS module_windows jsonb;

UPDATE public.shift_schedules
SET module_windows = jsonb_build_object(
  'wo', jsonb_build_object(
    'enabled', COALESCE((connected_modules ->> 'wo')::boolean, true),
    'fill_start', to_char(COALESCE(start_time::time, '07:00'::time), 'HH24:MI'),
    'fill_end', to_char(COALESCE(end_time::time, '15:00'::time), 'HH24:MI')
  ),
  'activity', jsonb_build_object(
    'enabled', COALESCE((connected_modules ->> 'activity')::boolean, true),
    'fill_start', to_char(COALESCE(start_time::time, '07:00'::time), 'HH24:MI'),
    'fill_end', to_char(COALESCE(end_time::time, '15:00'::time), 'HH24:MI')
  ),
  'pm', jsonb_build_object(
    'enabled', COALESCE((connected_modules ->> 'pm')::boolean, true),
    'fill_start', to_char(COALESCE(start_time::time, '07:00'::time), 'HH24:MI'),
    'fill_end', to_char(COALESCE(end_time::time, '15:00'::time), 'HH24:MI')
  ),
  'suhu', jsonb_build_object(
    'enabled', COALESCE((connected_modules ->> 'suhu')::boolean, true),
    'fill_start', to_char(COALESCE(start_time::time, '07:00'::time), 'HH24:MI'),
    'fill_end', to_char(COALESCE(end_time::time, '15:00'::time), 'HH24:MI')
  )
)
WHERE module_windows IS NULL;

ALTER TABLE public.shift_schedules
  ALTER COLUMN module_windows SET DEFAULT '{"wo":{"enabled":true,"fill_start":"07:00","fill_end":"15:00"},"activity":{"enabled":true,"fill_start":"07:00","fill_end":"15:00"},"pm":{"enabled":true,"fill_start":"07:00","fill_end":"15:00"},"suhu":{"enabled":true,"fill_start":"07:00","fill_end":"15:00"}}'::jsonb;

CREATE OR REPLACE FUNCTION public.fn_shift_schedule_auto_deadline()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_end_time time;
  v_edit_min integer;
  v_start_hhmm text;
  v_end_hhmm text;
BEGIN
  v_edit_min := GREATEST(0, LEAST(240, COALESCE(NEW.edit_window_minutes, 15)));
  NEW.edit_window_minutes := v_edit_min;

  v_start_hhmm := to_char(COALESCE(NEW.start_time::time, '07:00'::time), 'HH24:MI');
  v_end_hhmm := to_char(COALESCE(NEW.end_time::time, '15:00'::time), 'HH24:MI');

  BEGIN
    v_end_time := NEW.end_time::time;
    NEW.deadline_time := to_char(v_end_time + make_interval(mins => v_edit_min), 'HH24:MI');
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  IF NEW.connected_modules IS NULL THEN
    NEW.connected_modules := '{"wo":true,"activity":true,"pm":true,"suhu":true}'::jsonb;
  END IF;

  IF NEW.module_windows IS NULL THEN
    NEW.module_windows := jsonb_build_object(
      'wo', jsonb_build_object('enabled', COALESCE((NEW.connected_modules ->> 'wo')::boolean, true), 'fill_start', v_start_hhmm, 'fill_end', v_end_hhmm),
      'activity', jsonb_build_object('enabled', COALESCE((NEW.connected_modules ->> 'activity')::boolean, true), 'fill_start', v_start_hhmm, 'fill_end', v_end_hhmm),
      'pm', jsonb_build_object('enabled', COALESCE((NEW.connected_modules ->> 'pm')::boolean, true), 'fill_start', v_start_hhmm, 'fill_end', v_end_hhmm),
      'suhu', jsonb_build_object('enabled', COALESCE((NEW.connected_modules ->> 'suhu')::boolean, true), 'fill_start', v_start_hhmm, 'fill_end', v_end_hhmm)
    );
  ELSE
    -- Sinkronkan flag enabled di connected_modules agar selalu konsisten dengan module_windows
    NEW.connected_modules := jsonb_build_object(
      'wo', COALESCE((NEW.module_windows -> 'wo' ->> 'enabled')::boolean, COALESCE((NEW.connected_modules ->> 'wo')::boolean, true)),
      'activity', COALESCE((NEW.module_windows -> 'activity' ->> 'enabled')::boolean, COALESCE((NEW.connected_modules ->> 'activity')::boolean, true)),
      'pm', COALESCE((NEW.module_windows -> 'pm' ->> 'enabled')::boolean, COALESCE((NEW.connected_modules ->> 'pm')::boolean, true)),
      'suhu', COALESCE((NEW.module_windows -> 'suhu' ->> 'enabled')::boolean, COALESCE((NEW.connected_modules ->> 'suhu')::boolean, true))
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_shift_schedules_auto_deadline ON public.shift_schedules;
CREATE TRIGGER trg_shift_schedules_auto_deadline
  BEFORE INSERT OR UPDATE ON public.shift_schedules
  FOR EACH ROW EXECUTE FUNCTION public.fn_shift_schedule_auto_deadline();

-- ----------------------------------------------------------------------------
-- 3. Helper Server-Side Validasi Jendela Jam Pengisian per Shift & per Modul
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_within_shift_module_window(
  p_log_date date,
  p_shift integer,
  p_modul text DEFAULT 'suhu'
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sched record;
  v_win jsonb;
  v_enabled boolean;
  v_fill_start time;
  v_fill_end time;
  v_shift_start time;
  v_ext_min integer := 0;
  v_win_start_ts timestamp;
  v_win_end_ts timestamp;
  v_wib_now timestamp;
BEGIN
  IF public.is_admin_or_super() THEN
    RETURN true;
  END IF;

  SELECT start_time, end_time, edit_window_minutes, module_windows
  INTO v_sched
  FROM public.shift_schedules
  WHERE shift = p_shift
    AND is_active = true
  LIMIT 1;

  IF v_sched.start_time IS NULL THEN
    RETURN false;
  END IF;

  v_win := v_sched.module_windows -> p_modul;
  v_enabled := COALESCE((v_win ->> 'enabled')::boolean, true);
  IF NOT v_enabled THEN
    RETURN false;
  END IF;

  v_shift_start := COALESCE(v_sched.start_time::time, '07:00'::time);
  v_fill_start := COALESCE(NULLIF(trim(v_win ->> 'fill_start'), '')::time, v_shift_start);
  v_fill_end := COALESCE(NULLIF(trim(v_win ->> 'fill_end'), '')::time, COALESCE(v_sched.end_time::time, '15:00'::time));

  SELECT COALESCE(extend_menit, 0)
  INTO v_ext_min
  FROM public.shift_extend_overrides
  WHERE tanggal = p_log_date
    AND shift = p_shift
  LIMIT 1;

  v_win_start_ts := p_log_date::timestamp + v_fill_start + CASE WHEN v_fill_start < v_shift_start THEN interval '1 day' ELSE interval '0 day' END;
  v_win_end_ts := p_log_date::timestamp + v_fill_end + CASE WHEN (v_fill_start < v_shift_start OR v_fill_end <= v_fill_start) THEN interval '1 day' ELSE interval '0 day' END
    + make_interval(mins => COALESCE(v_ext_min, 0));

  v_wib_now := now() AT TIME ZONE 'Asia/Jakarta';
  RETURN v_wib_now >= v_win_start_ts AND v_wib_now <= v_win_end_ts;
END;
$$;

GRANT EXECUTE ON FUNCTION public.is_within_shift_module_window(date, integer, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Pembaruan RPC rpc_submit_monitoring_batch:
--    - Mematuhi jendela jam pengisian spesifik (module_windows -> 'suhu') WIB absolut
--    - Mematuhi logika AND wajib nilai + foto kamera pada setiap titik non-OFF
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
    -- Validasi jendela waktu pengisian spesifik modul Monitoring Suhu (berdasarkan jam server WIB absolut)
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
      -- Pengisian baru oleh teknisi harus berada dalam jendela (fill_start .. fill_end + extend)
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
        catatan = trim(COALESCE(p_catatan, ''))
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
      catatan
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
      trim(COALESCE(p_catatan, ''))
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
            wo_number,
            asset_id,
            sparepart_id,
            sparepart_qty,
            problem_description,
            action_taken,
            priority,
            status,
            assigned_technician_id,
            downtime_minutes,
            requested_by,
            sumber,
            lokasi_wo
          ) VALUES (
            v_wo_num,
            v_asset_id,
            NULL,
            0,
            format(
              'Alarm Suhu Out-of-Range: %s tercatat %s %s (Standar %s s/d %s %s). Batch %s Shift %s (%s). Catatan: %s',
              v_item.name,
              COALESCE(v_val_num::text, '-'),
              v_item.unit,
              COALESCE(v_item.min_val::text, '-'),
              COALESCE(v_item.max_val::text, '-'),
              v_item.unit,
              v_batch_code,
              p_shift,
              p_log_date,
              COALESCE(NULLIF(trim(v_elem ->> 'catatan'), ''), '-')
            ),
            '',
            'High',
            'Open',
            NULL,
            0,
            v_user.id,
            v_sumber,
            v_item.group_name
          );

          v_wo_created := v_wo_created + 1;
        END IF;
      END IF;
    END IF;
  END LOOP;

  IF p_mode = 'Normal' AND v_bahaya_count > 0 THEN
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
      format('Alarm Suhu Kritis • Shift %s (%s)', p_shift, p_log_date),
      format(
        '%s titik melewati batas aman: %s.%s',
        v_bahaya_count,
        array_to_string(v_bahaya_labels, '; '),
        CASE WHEN v_wo_created > 0 THEN format(' %s WO otomatis dibuat.', v_wo_created) ELSE '' END
      ),
      'suhu_history',
      v_batch_code,
      'kritis',
      v_user.id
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

COMMIT;
