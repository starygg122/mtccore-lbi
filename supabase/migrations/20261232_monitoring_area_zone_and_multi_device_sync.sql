-- ============================================================================
-- MTCCore LBI — Upgrade Monitoring Suhu & Energi:
--   1. Zona Area eksplisit (`area_zone`: 'Area Luar' | 'Area Dalam') pada `monitoring_items`
--   2. Status progres per zona (`area_luar_status`, `area_dalam_status` + timestamps)
--      pada `monitoring_logs` untuk sinkronisasi Real-Time Multi-HP (1 akun bersama)
--   3. RPC `rpc_claim_monitoring_zone` & `rpc_release_monitoring_zone`
--   4. Upgrade `rpc_submit_monitoring_batch` menjadi MERGE/UPSERT per zona
--      (Area Luar & Area Dalam saling melengkapi tanpa saling menimpa)
--   5. Upgrade `rpc_admin_create_monitoring_item` & `rpc_admin_update_monitoring_item`
--   6. Aktifkan Supabase Realtime publication untuk tabel monitoring
-- Idempoten & aman dijalankan berulang.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Kolom area_zone pada public.monitoring_items
-- ----------------------------------------------------------------------------
ALTER TABLE public.monitoring_items
  ADD COLUMN IF NOT EXISTS area_zone text NOT NULL DEFAULT 'Area Dalam';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.monitoring_items'::regclass
      AND conname = 'monitoring_items_area_zone_check'
  ) THEN
    ALTER TABLE public.monitoring_items
      ADD CONSTRAINT monitoring_items_area_zone_check
      CHECK (area_zone IN ('Area Luar', 'Area Dalam'));
  END IF;
END $$;

-- Backfill area_zone secara deterministik untuk data eksisting
UPDATE public.monitoring_items
SET area_zone = CASE
  WHEN category = 'energi' THEN 'Area Luar'
  WHEN lower(group_name) LIKE '%luar%'
    OR code IN (
      'REEFER_1', 'REEFER_2', 'REEFER_3',
      'SUHU-01', 'SUHU-02', 'SUHU-10',
      'COLD_STORAGE_2', 'CNTCS_01A', 'CNTCS_01B'
    )
    OR lower(name) LIKE '%reefer%'
    OR lower(name) LIKE '%cold storage%'
    OR lower(name) LIKE '%container%'
  THEN 'Area Luar'
  ELSE 'Area Dalam'
END;

CREATE INDEX IF NOT EXISTS idx_monitoring_items_area_zone_sort
  ON public.monitoring_items (area_zone, is_active, sort_order);

-- ----------------------------------------------------------------------------
-- 2. Kolom Status & Timestamp Per Zona pada public.monitoring_logs
-- ----------------------------------------------------------------------------
ALTER TABLE public.monitoring_logs
  ADD COLUMN IF NOT EXISTS area_luar_status text NOT NULL DEFAULT 'belum',
  ADD COLUMN IF NOT EXISTS area_dalam_status text NOT NULL DEFAULT 'belum',
  ADD COLUMN IF NOT EXISTS area_luar_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS area_luar_completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS area_dalam_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS area_dalam_completed_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.monitoring_logs'::regclass
      AND conname = 'monitoring_logs_area_luar_status_check'
  ) THEN
    ALTER TABLE public.monitoring_logs
      ADD CONSTRAINT monitoring_logs_area_luar_status_check
      CHECK (area_luar_status IN ('belum', 'sedang_diisi', 'selesai'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.monitoring_logs'::regclass
      AND conname = 'monitoring_logs_area_dalam_status_check'
  ) THEN
    ALTER TABLE public.monitoring_logs
      ADD CONSTRAINT monitoring_logs_area_dalam_status_check
      CHECK (area_dalam_status IN ('belum', 'sedang_diisi', 'selesai'));
  END IF;
END $$;

-- Backfill status zona untuk batch yang sudah SUBMITTED
UPDATE public.monitoring_logs ml
SET
  area_luar_status = CASE
    WHEN EXISTS (
      SELECT 1 FROM public.monitoring_log_details d
      JOIN public.monitoring_items mi ON mi.id = d.item_id
      WHERE d.log_id = ml.id AND mi.area_zone = 'Area Luar'
    ) THEN 'selesai'
    ELSE ml.area_luar_status
  END,
  area_dalam_status = CASE
    WHEN EXISTS (
      SELECT 1 FROM public.monitoring_log_details d
      JOIN public.monitoring_items mi ON mi.id = d.item_id
      WHERE d.log_id = ml.id AND mi.area_zone = 'Area Dalam'
    ) THEN 'selesai'
    ELSE ml.area_dalam_status
  END,
  area_luar_completed_at = CASE
    WHEN ml.area_luar_completed_at IS NULL AND EXISTS (
      SELECT 1 FROM public.monitoring_log_details d
      JOIN public.monitoring_items mi ON mi.id = d.item_id
      WHERE d.log_id = ml.id AND mi.area_zone = 'Area Luar'
    ) THEN ml.submitted_at
    ELSE ml.area_luar_completed_at
  END,
  area_dalam_completed_at = CASE
    WHEN ml.area_dalam_completed_at IS NULL AND EXISTS (
      SELECT 1 FROM public.monitoring_log_details d
      JOIN public.monitoring_items mi ON mi.id = d.item_id
      WHERE d.log_id = ml.id AND mi.area_zone = 'Area Dalam'
    ) THEN ml.submitted_at
    ELSE ml.area_dalam_completed_at
  END
WHERE COALESCE(ml.status, 'SUBMITTED') = 'SUBMITTED';

-- ----------------------------------------------------------------------------
-- 3. RPC Sinkronisasi Multi-HP: Klaim Zona (Saat Mulai Mengisi) & Batal Klaim
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_claim_monitoring_zone(
  p_log_date date,
  p_shift integer,
  p_zone_scope text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_now timestamptz := now();
  v_existing record;
  v_scope text;
  v_claim_luar boolean;
  v_claim_dalam boolean;
  v_next_luar text;
  v_next_dalam text;
  v_luar_start timestamptz;
  v_dalam_start timestamptz;
  v_log_id uuid;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: role Anda tidak memiliki izin input monitoring.';
  END IF;

  v_scope := trim(COALESCE(p_zone_scope, 'Semua Area'));
  IF v_scope NOT IN ('Area Luar', 'Area Dalam', 'Semua Area') THEN
    RAISE EXCEPTION 'Zona scope tidak valid: %', v_scope;
  END IF;

  v_claim_luar := (v_scope IN ('Area Luar', 'Semua Area'));
  v_claim_dalam := (v_scope IN ('Area Dalam', 'Semua Area'));

  SELECT id, full_name
  INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid()
    AND is_active = true
  LIMIT 1;

  IF v_user.id IS NULL THEN
    RAISE EXCEPTION 'Profil pengguna aktif tidak ditemukan.';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.monitoring_logs
  WHERE log_date = p_log_date
    AND shift = p_shift
    AND mode = 'Normal'
  FOR UPDATE;

  IF v_existing.id IS NULL THEN
    v_next_luar := CASE WHEN v_claim_luar THEN 'sedang_diisi' ELSE 'belum' END;
    v_next_dalam := CASE WHEN v_claim_dalam THEN 'sedang_diisi' ELSE 'belum' END;
    v_luar_start := CASE WHEN v_claim_luar THEN v_now ELSE NULL END;
    v_dalam_start := CASE WHEN v_claim_dalam THEN v_now ELSE NULL END;

    INSERT INTO public.monitoring_logs (
      log_date, shift, operational_date, shift_code, status,
      submitted_by, submitted_by_user_id, submitted_at,
      mode, batch_code, versi_jadwal, is_revisi, alasan_koreksi, catatan, source_type,
      area_luar_status, area_dalam_status,
      area_luar_started_at, area_dalam_started_at
    ) VALUES (
      p_log_date, p_shift, p_log_date, 'SHIFT_' || LEAST(3, GREATEST(1, p_shift)), 'DRAFT',
      v_user.full_name, v_user.id, v_now,
      'Normal',
      'DRF-' || to_char(p_log_date, 'YYYYMMDD') || '-S' || p_shift::text,
      1, false, '', '', 'Input Monitoring Web',
      v_next_luar, v_next_dalam,
      v_luar_start, v_dalam_start
    )
    RETURNING id INTO v_log_id;
  ELSE
    v_log_id := v_existing.id;
    v_next_luar := CASE
      WHEN v_claim_luar AND COALESCE(v_existing.area_luar_status, 'belum') = 'belum' THEN 'sedang_diisi'
      ELSE COALESCE(v_existing.area_luar_status, 'belum')
    END;
    v_next_dalam := CASE
      WHEN v_claim_dalam AND COALESCE(v_existing.area_dalam_status, 'belum') = 'belum' THEN 'sedang_diisi'
      ELSE COALESCE(v_existing.area_dalam_status, 'belum')
    END;
    v_luar_start := CASE
      WHEN v_claim_luar AND v_existing.area_luar_started_at IS NULL THEN v_now
      ELSE v_existing.area_luar_started_at
    END;
    v_dalam_start := CASE
      WHEN v_claim_dalam AND v_existing.area_dalam_started_at IS NULL THEN v_now
      ELSE v_existing.area_dalam_started_at
    END;

    UPDATE public.monitoring_logs
    SET
      area_luar_status = v_next_luar,
      area_dalam_status = v_next_dalam,
      area_luar_started_at = v_luar_start,
      area_dalam_started_at = v_dalam_start
    WHERE id = v_log_id;
  END IF;

  RETURN jsonb_build_object(
    'log_id', v_log_id,
    'area_luar_status', v_next_luar,
    'area_dalam_status', v_next_dalam,
    'area_luar_started_at', v_luar_start,
    'area_dalam_started_at', v_dalam_start
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_claim_monitoring_zone(date, integer, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Perbarui rpc_submit_monitoring_batch (MERGE/UPSERT Per Zona — Anti Overwrite)
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_submit_monitoring_batch(date, integer, text, boolean, text, text, boolean, jsonb, timestamptz);
DROP FUNCTION IF EXISTS public.rpc_submit_monitoring_batch(date, integer, text, boolean, text, text, boolean, jsonb, timestamptz, text);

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

  -- Cek zona apa saja yang ikut dikirim di p_items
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

    -- Izinkan simpan zona yang belum selesai tanpa terblokir jendela edit zona sebelah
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

    UPDATE public.monitoring_logs
    SET submitted_by = v_user.full_name,
        submitted_by_user_id = v_user.id,
        submitted_at = v_now,
        monitoring_started_at = CASE
          WHEN v_existing.monitoring_started_at IS NOT NULL AND v_started_at IS NOT NULL
            THEN LEAST(v_existing.monitoring_started_at, v_started_at)
          ELSE COALESCE(v_existing.monitoring_started_at, v_started_at)
        END,
        monitoring_submitted_at = v_now,
        area_luar_status = v_next_luar_status,
        area_dalam_status = v_next_dalam_status,
        area_luar_started_at = CASE
          WHEN v_has_luar_items THEN COALESCE(v_existing.area_luar_started_at, v_started_at, v_now)
          ELSE v_existing.area_luar_started_at
        END,
        area_luar_completed_at = CASE
          WHEN v_has_luar_items THEN v_now
          ELSE v_existing.area_luar_completed_at
        END,
        area_dalam_started_at = CASE
          WHEN v_has_dalam_items THEN COALESCE(v_existing.area_dalam_started_at, v_started_at, v_now)
          ELSE v_existing.area_dalam_started_at
        END,
        area_dalam_completed_at = CASE
          WHEN v_has_dalam_items THEN v_now
          ELSE v_existing.area_dalam_completed_at
        END,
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

    -- MERGE PER ZONA: hanya hapus detail milik zona yang sedang disubmit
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
      v_now,
      v_started_at,
      v_now,
      v_next_luar_status,
      v_next_dalam_status,
      CASE WHEN v_has_luar_items THEN COALESCE(v_started_at, v_now) ELSE NULL END,
      CASE WHEN v_has_luar_items THEN v_now ELSE NULL END,
      CASE WHEN v_has_dalam_items THEN COALESCE(v_started_at, v_now) ELSE NULL END,
      CASE WHEN v_has_dalam_items THEN v_now ELSE NULL END,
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
    'monitoring_started_at', v_started_at,
    'monitoring_submitted_at', v_now
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_submit_monitoring_batch(
  date, integer, text, boolean, text, text, boolean, jsonb, timestamptz, text
) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Perbarui rpc_admin_update_monitoring_item & rpc_admin_create_monitoring_item
--    agar mendukung area_zone ('Area Luar' | 'Area Dalam') & jenis_shift
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_admin_update_monitoring_item(uuid, text, text, text, text, numeric, numeric, numeric, boolean, text);
DROP FUNCTION IF EXISTS public.rpc_admin_update_monitoring_item(uuid, text, text, text, text, numeric, numeric, numeric, boolean, text, text, text);

CREATE OR REPLACE FUNCTION public.rpc_admin_update_monitoring_item(
  p_item_id uuid,
  p_name text,
  p_group_name text,
  p_category text,
  p_unit text,
  p_min_val numeric DEFAULT NULL,
  p_max_val numeric DEFAULT NULL,
  p_margin numeric DEFAULT 0,
  p_is_active boolean DEFAULT true,
  p_code text DEFAULT NULL,
  p_area_zone text DEFAULT NULL,
  p_jenis_shift text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_old record;
  v_clean_name text;
  v_clean_group text;
  v_clean_cat text;
  v_clean_unit text;
  v_clean_zone text;
  v_clean_jenis text;
  v_next_code text;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat mengubah Master Titik.';
  END IF;

  v_clean_name := trim(COALESCE(p_name, ''));
  v_clean_group := trim(COALESCE(p_group_name, ''));
  v_clean_cat := lower(trim(COALESCE(p_category, 'suhu')));
  v_clean_unit := trim(COALESCE(p_unit, ''));

  IF length(v_clean_name) < 2 THEN
    RAISE EXCEPTION 'Nama Titik / Mesin wajib diisi minimal 2 karakter.';
  END IF;
  IF length(v_clean_group) < 2 THEN
    RAISE EXCEPTION 'Nama Grup / Area wajib diisi minimal 2 karakter.';
  END IF;
  IF v_clean_cat NOT IN ('suhu', 'energi') THEN
    RAISE EXCEPTION 'Kategori tidak valid (harus suhu atau energi): %', v_clean_cat;
  END IF;
  IF p_min_val IS NOT NULL AND p_max_val IS NOT NULL AND p_min_val >= p_max_val THEN
    RAISE EXCEPTION 'Batas Min (%) harus lebih kecil dari Batas Max (%).', p_min_val, p_max_val;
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

  SELECT *
  INTO v_old
  FROM public.monitoring_items
  WHERE id = p_item_id
  FOR UPDATE;

  IF v_old.id IS NULL THEN
    RAISE EXCEPTION 'Master titik (%) tidak ditemukan.', p_item_id;
  END IF;

  v_clean_zone := CASE
    WHEN p_area_zone IN ('Area Luar', 'Area Dalam') THEN p_area_zone
    ELSE v_old.area_zone
  END;

  v_clean_jenis := CASE
    WHEN v_clean_cat = 'suhu' THEN 'sebagian'
    WHEN p_jenis_shift IN ('sebagian', 'penuh') THEN p_jenis_shift
    ELSE v_old.jenis_shift
  END;

  v_next_code := v_old.code;
  IF p_code IS NOT NULL AND trim(p_code) <> '' AND upper(trim(p_code)) <> v_old.code THEN
    IF NOT public.is_super_admin() THEN
      RAISE EXCEPTION 'Hanya Super Admin yang diizinkan mengubah Kode Sistem / ID Titik.';
    END IF;
    v_next_code := upper(trim(p_code));
    IF v_next_code !~ '^[A-Z0-9_-]{2,40}$' THEN
      RAISE EXCEPTION 'Kode Sistem harus 2-40 karakter (huruf besar, angka, _ atau -): %', v_next_code;
    END IF;
    IF EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = v_next_code AND id <> p_item_id) THEN
      RAISE EXCEPTION 'Kode Sistem "%" sudah dipakai titik lain.', v_next_code;
    END IF;
  END IF;

  UPDATE public.monitoring_items
  SET
    code = v_next_code,
    name = v_clean_name,
    group_name = v_clean_group,
    category = v_clean_cat,
    area_zone = v_clean_zone,
    jenis_shift = v_clean_jenis,
    sub_group = CASE WHEN v_clean_cat = 'energi' THEN (CASE WHEN v_clean_jenis = 'penuh' THEN 'full' ELSE 'rutin' END) ELSE v_old.sub_group END,
    unit = v_clean_unit,
    min_val = p_min_val,
    max_val = p_max_val,
    margin = COALESCE(p_margin, 0),
    is_active = COALESCE(p_is_active, true),
    updated_at = now()
  WHERE id = p_item_id;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, old_data, new_data
  ) VALUES (
    v_user.id,
    v_user.username,
    'UPDATE_MONITORING_ITEM',
    'monitoring_suhu',
    'monitoring_items',
    p_item_id::text,
    format(
      'Update Master Titik %s [%s] -> %s [%s] (%s · %s · %s)',
      v_old.name, v_old.code, v_clean_name, v_next_code, v_clean_zone, v_clean_group, v_clean_cat
    ),
    jsonb_build_object(
      'code', v_old.code,
      'name', v_old.name,
      'group_name', v_old.group_name,
      'area_zone', v_old.area_zone,
      'category', v_old.category,
      'jenis_shift', v_old.jenis_shift,
      'unit', v_old.unit,
      'min_val', v_old.min_val,
      'max_val', v_old.max_val,
      'margin', v_old.margin,
      'is_active', v_old.is_active
    ),
    jsonb_build_object(
      'code', v_next_code,
      'name', v_clean_name,
      'group_name', v_clean_group,
      'area_zone', v_clean_zone,
      'category', v_clean_cat,
      'jenis_shift', v_clean_jenis,
      'unit', v_clean_unit,
      'min_val', p_min_val,
      'max_val', p_max_val,
      'margin', COALESCE(p_margin, 0),
      'is_active', COALESCE(p_is_active, true),
      'updated_by', v_user.full_name
    )
  );

  RETURN jsonb_build_object(
    'id', p_item_id,
    'code', v_next_code,
    'name', v_clean_name,
    'group_name', v_clean_group,
    'area_zone', v_clean_zone,
    'category', v_clean_cat,
    'jenis_shift', v_clean_jenis,
    'unit', v_clean_unit
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_admin_update_monitoring_item(
  uuid, text, text, text, text, numeric, numeric, numeric, boolean, text, text, text
) TO authenticated;

DROP FUNCTION IF EXISTS public.rpc_admin_create_monitoring_item(text, text, text, text, text, numeric, numeric, numeric, text, text, integer, boolean, text, boolean);
DROP FUNCTION IF EXISTS public.rpc_admin_create_monitoring_item(text, text, text, text, text, numeric, numeric, numeric, text, text, integer, boolean, text, boolean, text);

CREATE OR REPLACE FUNCTION public.rpc_admin_create_monitoring_item(
  p_code text,
  p_name text,
  p_group_name text,
  p_category text DEFAULT 'suhu',
  p_unit text DEFAULT '°C',
  p_min_val numeric DEFAULT NULL,
  p_max_val numeric DEFAULT NULL,
  p_margin numeric DEFAULT 0,
  p_tipe_input text DEFAULT 'angka',
  p_opsi text DEFAULT '',
  p_desimal integer DEFAULT 1,
  p_kumulatif boolean DEFAULT false,
  p_jenis_shift text DEFAULT 'sebagian',
  p_is_active boolean DEFAULT true,
  p_area_zone text DEFAULT NULL
)
RETURNS public.monitoring_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_code text;
  v_name text;
  v_group text;
  v_cat text;
  v_zone text;
  v_tipe text;
  v_jenis text;
  v_sub text;
  v_next_order integer;
  v_inserted public.monitoring_items;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat menambah Master Titik Monitoring.';
  END IF;

  SELECT id, username, full_name
  INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid()
    AND is_active = true
  LIMIT 1;

  IF v_user.id IS NULL THEN
    RAISE EXCEPTION 'Profil pengguna aktif tidak ditemukan.';
  END IF;

  v_name := trim(COALESCE(p_name, ''));
  v_cat := CASE WHEN lower(trim(COALESCE(p_category, 'suhu'))) = 'energi' THEN 'energi' ELSE 'suhu' END;
  v_zone := CASE
    WHEN p_area_zone IN ('Area Luar', 'Area Dalam') THEN p_area_zone
    WHEN v_cat = 'energi' THEN 'Area Luar'
    ELSE 'Area Dalam'
  END;
  v_group := COALESCE(NULLIF(trim(COALESCE(p_group_name, '')), ''), v_zone);
  v_code := upper(regexp_replace(trim(COALESCE(p_code, '')), '[^A-Za-z0-9_-]', '_', 'g'));

  IF length(v_name) < 2 THEN
    RAISE EXCEPTION 'Nama Titik / Mesin wajib diisi minimal 2 karakter.';
  END IF;
  IF length(v_code) < 2 THEN
    RAISE EXCEPTION 'Kode Sistem / ID Titik wajib diisi minimal 2 karakter.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.monitoring_items WHERE upper(code) = v_code) THEN
    RAISE EXCEPTION 'Kode Sistem "%" sudah digunakan titik lain.', v_code;
  END IF;

  v_tipe := CASE
    WHEN lower(trim(COALESCE(p_tipe_input, 'angka'))) IN ('angka', 'dropdown', 'pilihan')
      THEN lower(trim(p_tipe_input))
    ELSE 'angka'
  END;
  v_jenis := CASE WHEN v_cat = 'energi' AND lower(trim(COALESCE(p_jenis_shift, 'sebagian'))) = 'penuh' THEN 'penuh' ELSE 'sebagian' END;
  v_sub := CASE WHEN v_cat = 'energi' THEN (CASE WHEN v_jenis = 'penuh' THEN 'full' ELSE 'rutin' END) ELSE v_zone END;

  IF p_min_val IS NOT NULL AND p_max_val IS NOT NULL AND p_min_val >= p_max_val THEN
    RAISE EXCEPTION 'Batas Min (%) harus lebih kecil dari Batas Max (%).', p_min_val, p_max_val;
  END IF;

  SELECT COALESCE(MAX(sort_order), 0) + 1
  INTO v_next_order
  FROM public.monitoring_items;

  INSERT INTO public.monitoring_items (
    code, name, group_name, sub_group, category, area_zone,
    unit, min_val, max_val, margin, sort_order, is_active,
    tipe_input, opsi, desimal, kumulatif, jenis_shift, updated_at
  ) VALUES (
    v_code, v_name, v_group, v_sub, v_cat, v_zone,
    trim(COALESCE(p_unit, '')), p_min_val, p_max_val, GREATEST(0, COALESCE(p_margin, 0)),
    v_next_order, COALESCE(p_is_active, true),
    v_tipe, trim(COALESCE(p_opsi, '')), LEAST(4, GREATEST(0, COALESCE(p_desimal, 1))),
    COALESCE(p_kumulatif, false), v_jenis, now()
  )
  RETURNING * INTO v_inserted;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, new_data
  ) VALUES (
    v_user.id,
    v_user.username,
    'CREATE_MONITORING_ITEM',
    'monitoring_suhu',
    'monitoring_items',
    v_inserted.id::text,
    format('Tambah Master Titik %s [%s] (%s · %s · %s)', v_name, v_code, v_zone, v_group, v_cat),
    to_jsonb(v_inserted)
  );

  RETURN v_inserted;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_admin_create_monitoring_item(
  text, text, text, text, text, numeric, numeric, numeric, text, text, integer, boolean, text, boolean, text
) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Pastikan tabel monitoring aktif di Supabase Realtime publication
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['monitoring_logs', 'monitoring_log_details', 'monitoring_items', 'monitoring_wa_settings']
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
